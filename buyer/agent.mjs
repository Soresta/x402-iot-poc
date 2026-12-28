/**
 * agent.mjs — Autonomous buyer agent
 *
 * Loop: discover → verify mandate → check budget → pay → append ledger
 *
 * Hard constraints (from internship brief §1):
 *   C4: Every autonomous spender has a hard budget cap AND a kill switch.
 *   C6: No private key material in any log line.
 *
 * Kill switch: set BUYER_ENABLED=false in environment.
 * Budget cap: DAILY_CAP env var (USDC); enforced BEFORE payment attempt.
 * Ledger: append-only JSONL file at buyer/ledger.jsonl (gitignored).
 *
 * Run: node buyer/agent.mjs
 * Stop: Ctrl+C (clean exit) or set BUYER_ENABLED=false
 */

import "dotenv/config";
import { privateKeyToAccount } from "viem/accounts";
import { createMandate, verifyMandate, checkPriceInScope } from "./mandate.mjs";
import { discoverOffers, purchase } from "./purchase.mjs";
import { fileLedger } from "./ledger.mjs";
import { readBuyerPrivateKey } from "./buyer-key.mjs";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";

// ---------------------------------------------------------------------------
// Config from environment
// ---------------------------------------------------------------------------

const BUYER_PRIVATE_KEY = readBuyerPrivateKey("[agent] ");
const SELLER_URL = process.env.SELLER_URL || "http://127.0.0.1:8787";
const LOOP_INTERVAL_MS = Number(process.env.LOOP_INTERVAL_MS) || 30_000;
const DAILY_CAP = parseFloat(process.env.DAILY_CAP || "0.05");    // USDC, over any rolling 24 h
const MAX_PER_CALL = parseFloat(process.env.MAX_PER_CALL || "0.002"); // USDC
const MANDATE_EXPIRY_HOURS = Number(process.env.MANDATE_EXPIRY_HOURS) || 24;

// Optional pinned public key for the seller's signed Agent Card (JSON JWK).
// Set → a card that is unsigned or fails verification is refused and nothing is
// bought. Unset → the card is trusted on TLS alone, and the agent says so.
let SELLER_CARD_PUBLIC_JWK = null;
if (process.env.SELLER_CARD_PUBLIC_JWK) {
  try {
    SELLER_CARD_PUBLIC_JWK = JSON.parse(process.env.SELLER_CARD_PUBLIC_JWK);
  } catch {
    console.error("[agent] FATAL: SELLER_CARD_PUBLIC_JWK is set but is not valid JSON. Exiting.");
    process.exit(1);
  }
  // Valid JSON is not a valid key. A mistyped coordinate would otherwise throw on
  // every discovery and be retried as a network blip forever; it is a config error.
  const { kty, crv, x, y } = SELLER_CARD_PUBLIC_JWK;
  try {
    await crypto.subtle.importKey("jwk", { kty, crv, x, y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  } catch {
    console.error("[agent] FATAL: SELLER_CARD_PUBLIC_JWK is not a valid P-256 public key. Exiting.");
    process.exit(1);
  }
}

if (isNaN(DAILY_CAP) || DAILY_CAP <= 0) {
  console.error("[agent] FATAL: DAILY_CAP must be a positive number. Exiting.");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const LEDGER_PATH = join(__dirname, "ledger.jsonl");

const account = privateKeyToAccount(BUYER_PRIVATE_KEY);
console.log(`[agent] Buyer address: ${account.address}`);
console.log(`[agent] Seller URL: ${SELLER_URL}`);
console.log(`[agent] Daily cap: $${DAILY_CAP} USDC | Max per call: $${MAX_PER_CALL} USDC`);
console.log(`[agent] Loop interval: ${LOOP_INTERVAL_MS}ms`);
console.log(`[agent] Kill switch: set BUYER_ENABLED=false to stop`);

const ledger = fileLedger(LEDGER_PATH);
const appendLedger = ledger.append;

// ---------------------------------------------------------------------------
// Mandate (created once at startup, re-verified every iteration)
// ---------------------------------------------------------------------------

const mandateExpiry = new Date(Date.now() + MANDATE_EXPIRY_HOURS * 3600_000).toISOString();
const mandateBody = {
  buyer: account.address,
  seller: SELLER_URL,
  max_per_call: MAX_PER_CALL,
  daily_cap: DAILY_CAP,
  currency: "USDC",
  expiry: mandateExpiry,
  nonce: crypto.randomUUID(),
};
const mandate = await createMandate(account, mandateBody);
console.log(`[agent] Mandate created. Expiry: ${mandateExpiry}`);

// The seller verifies this too (identity 401 / authorization 403). Week 3
// checked the mandate on the buyer only, which is an honour system.

// ---------------------------------------------------------------------------
// Backoff state
// ---------------------------------------------------------------------------

let consecutiveErrors = 0;
const MAX_RETRIES = 5;

function backoffMs(errors) {
  const base = 1000 * Math.pow(2, errors);
  const capped = Math.min(base, 30_000);
  const jitter = capped * (0.8 + Math.random() * 0.4); // ±20%
  return Math.floor(jitter);
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

let cardTrustWarned = false;

async function discoverSeller() {
  // With a pinned key, the card is verified before any price in it is believed. A
  // failure is not a transient error to retry: someone is serving a card this
  // seller did not sign.
  if (!SELLER_CARD_PUBLIC_JWK && !cardTrustWarned) {
    console.warn("[agent] Agent Card NOT verified — no SELLER_CARD_PUBLIC_JWK pinned. Trusting TLS alone.");
    cardTrustWarned = true;
  }
  return discoverOffers(SELLER_URL, { cardKey: SELLER_CARD_PUBLIC_JWK });
}

// Rotates across resources so a long run exercises every one of them.
let resourceCursor = 0;

// ---------------------------------------------------------------------------
// Single purchase iteration
// ---------------------------------------------------------------------------

async function onePurchase() {
  // 0. Kill switch — checked at the very top of every iteration
  if (process.env.BUYER_ENABLED === "false") {
    console.log("[agent] Kill switch active (BUYER_ENABLED=false). Stopping.");
    return "killed";
  }

  // 1. Verify mandate (every iteration — catches expiry mid-run)
  const { valid, reason } = await verifyMandate(mandate);
  if (!valid) {
    console.error(`[agent] MANDATE INVALID: ${reason}. No payment attempted.`);
    appendLedger({ ts: new Date().toISOString(), result: "mandate_invalid", reason });
    return "mandate_invalid";
  }

  // 2. Discover seller (agent card) — may advertise several resources
  let offers;
  try {
    offers = await discoverSeller();
  } catch (err) {
    if (err.code === "card_unsigned" || err.code === "card_signature_invalid") {
      console.error(`[agent] ${err.message}. No payment attempted.`);
      appendLedger({ ts: new Date().toISOString(), result: "card_rejected", reason: err.code });
      return "card_rejected";
    }
    console.error(`[agent] Discovery failed: ${err.message}`);
    return "discovery_error";
  }

  // 3. Pick the next resource this mandate can afford. Rotating means a long
  // run buys every advertised product, not just the cheapest one.
  let affordable = offers.filter((o) => checkPriceInScope(mandateBody, o.price).allowed);

  // A2A price negotiation: for anything we cannot afford at list price, counter
  // at our per-call limit and let the seller decide. A decline is a normal
  // answer, not an error — we simply do not buy that resource this round.
  const tooExpensive = offers.filter((o) => !checkPriceInScope(mandateBody, o.price).allowed);
  for (const offer of tooExpensive) {
    const counter = mandateBody.max_per_call;
    try {
      const res = await fetch(
        `${SELLER_URL}/api/negotiate?resource=${encodeURIComponent(offer.id.replace(/^sell-/, "").replace("iot-reading", "readings"))}&offer=${counter}`
      );
      if (!res.ok) continue;
      const quote = await res.json();
      if (quote.accepted) {
        console.log(`[agent] Counter-offer accepted for ${offer.id} at $${counter}`);
        affordable.push({ ...offer, price: counter, priceStr: `$${counter}` });
      } else {
        console.log(
          `[agent] Counter-offer declined for ${offer.id}: offered $${counter}, they want $${quote.counter_usdc}`
        );
      }
    } catch {
      // Negotiation is optional. A seller without it is not a broken seller.
    }
  }

  if (affordable.length === 0) {
    const cheapest = offers.reduce((a, b) => (a.price <= b.price ? a : b));
    const { reason: scopeReason } = checkPriceInScope(mandateBody, cheapest.price);
    console.error(`[agent] Nothing on offer fits the mandate: ${scopeReason}. No payment attempted.`);
    appendLedger({ ts: new Date().toISOString(), result: "scope_rejected", reason: scopeReason });
    return "scope_rejected";
  }

  const offer = affordable[resourceCursor % affordable.length];
  resourceCursor++;
  const { priceStr, id: skillId, takesText } = offer;

  // 4 and 5. Cap, payment and ledger, in the same code Claude buys through.
  console.log(`[agent] Paying ${priceStr} for ${skillId}`);
  const bought = await purchase({
    offer,
    query: takesText ? `?text=${encodeURIComponent("machine payments, observed from the inside")}` : "",
    account,
    mandate,
    ledger,
    isStopped: () => process.env.BUYER_ENABLED === "false",
  });

  if (bought.result !== "success") {
    console.error(`[agent] ${bought.result}: ${bought.detail ?? ""}`);
    // A lost response backs off like any other network trouble; it is already
    // counted against the cap.
    return bought.result === "payment_unconfirmed" ? "network_error" : bought.result;
  }

  const { data, txHash, spent } = bought;
  console.log(
    `[agent] ✅ Purchased ${skillId}${data.seq !== undefined ? ` seq=${data.seq}` : ` (${data.label ?? "ok"})`} | tx=${txHash ? txHash.slice(0, 12) + "…" : "null"} | total=$${spent.toFixed(4)}`
  );
  if (txHash) {
    console.log(`[agent]    Explorer: https://sepolia.basescan.org/tx/${txHash}`);
  }

  consecutiveErrors = 0;
  return "success";
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------

let running = true;

function gracefulExit(signal) {
  console.log(`\n[agent] ${signal} received. Flushing and exiting cleanly.`);
  running = false;
  appendLedger({ ts: new Date().toISOString(), result: "agent_stopped", signal });
  process.exit(0);
}

process.on("SIGINT", () => gracefulExit("SIGINT"));
process.on("SIGTERM", () => gracefulExit("SIGTERM"));

console.log(`[agent] Starting autonomous loop. Press Ctrl+C to stop.`);

while (running) {
  const result = await onePurchase();

  if (
    result === "killed" ||
    result === "cap_reached" ||
    result === "mandate_invalid" ||
    result === "scope_rejected" ||
    result === "mandate_refused" ||
    result === "terms_refused" ||
    result === "card_rejected"
  ) {
    console.log(`[agent] Stopping loop: ${result}`);
    break;
  }

  // Exponential backoff on errors
  if (["network_error", "seller_503", "rate_limited", "discovery_error"].includes(result)) {
    consecutiveErrors++;
    if (consecutiveErrors >= MAX_RETRIES) {
      console.error(`[agent] ${MAX_RETRIES} consecutive errors. Pausing loop for 5 minutes.`);
      appendLedger({ ts: new Date().toISOString(), result: "loop_paused", consecutiveErrors });
      await new Promise((r) => setTimeout(r, 5 * 60_000));
      consecutiveErrors = 0;
    } else {
      const delay = backoffMs(consecutiveErrors);
      console.log(`[agent] Backing off ${delay}ms (error #${consecutiveErrors})`);
      await new Promise((r) => setTimeout(r, delay));
    }
    continue;
  }

  // Normal interval
  if (running && process.env.BUYER_ENABLED !== "false") {
    await new Promise((r) => setTimeout(r, LOOP_INTERVAL_MS));
  }
}

console.log("[agent] Loop ended. Bye.");
