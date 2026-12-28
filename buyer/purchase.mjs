/**
 * purchase.mjs — one purchase, with every check before the money.
 *
 * Used by the looping agent (agent.mjs) and by Claude (mcp-server.mjs), so the
 * two cannot drift apart. Whoever chooses the product, this file decides whether
 * it may be paid for.
 *
 * THE BUG THIS FIXES (found 2026-12-28). The agent compared its limits with the
 * price in the Agent Card, then handed the request to the x402 client, which
 * signs whatever amount the 402 asks for. A seller advertising $0.001 and
 * answering with a 402 for $5.00 got a signature for $5.00. The limit is now
 * applied to the terms being signed, not to the advertisement.
 *
 * Reads no files and no environment: the ledger, fetch and stop switch are passed
 * in, which is what makes it testable without a wallet or a network.
 */

import { wrapFetchWithPayment, decodePaymentResponseHeader } from "@x402/fetch";
import { x402Client } from "@x402/core/client";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { verifyMandate, checkPriceInScope } from "./mandate.mjs";
import { spentInWindow } from "./budget.mjs";
import { verifyCard } from "./card-verify.mjs";

/** The only money this buyer can spend: test USDC on Base Sepolia. */
export const NETWORK = "eip155:84532";
export const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const REQUEST_TIMEOUT_MS = 60_000;
const DISCOVERY_TIMEOUT_MS = 15_000;

const toAtomic = (usdc) => Math.round(usdc * 1_000_000);
const origin = (url) => new URL(url).origin;

/**
 * A fetch that pays, but never more than `maxUsdc` and only in test USDC.
 * `state.signed` tells a lost response (money may have moved) from a request that
 * failed before anything was signed.
 */
export function payingFetch(account, maxUsdc, fetchImpl = fetch) {
  const state = { refused: false, signed: false };
  const client = new x402Client();
  registerExactEvmScheme(client, { signer: account });
  client.registerPolicy((_version, terms) => {
    const allowed = terms.filter(
      (t) =>
        t.network === NETWORK &&
        String(t.asset).toLowerCase() === USDC.toLowerCase() &&
        Number(t.amount ?? t.maxAmountRequired) <= toAtomic(maxUsdc)
    );
    state.refused = allowed.length === 0;
    return allowed;
  });
  const watched = (input, init) => {
    const headers = new Request(input, init).headers;
    if (headers.has("payment-signature") || headers.has("x-payment")) state.signed = true;
    return fetchImpl(input, init);
  };
  return { fetch: wrapFetchWithPayment(watched, client), state };
}

/** Read the seller's card. Throws with a `code` when a pinned key rejects it. */
export async function discoverOffers(sellerUrl, { cardKey = null, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(`${sellerUrl}/.well-known/agent-card.json`, { signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`agent-card fetch failed: ${res.status}`);
  const card = await res.json();

  if (cardKey) {
    const verdict = await verifyCard(card, cardKey);
    if (!verdict.ok) {
      throw Object.assign(new Error(`Agent Card rejected: ${verdict.reason}`), { code: verdict.reason });
    }
  }

  const skills = card.skills ?? [];
  if (skills.length === 0) throw new Error("agent-card has no skills");
  return skills.map((skill) => {
    const priceStr = skill.payment?.price || "$0.001";
    return {
      id: skill.id,
      name: skill.name ?? skill.id,
      description: skill.description ?? "",
      priceStr,
      price: parseFloat(priceStr.replace(/[^0-9.]/g, "")),
      resource: skill.payment?.resource || `${sellerUrl}/api/readings`,
      takesText: Boolean(skill.inputModes?.includes("text/plain")),
    };
  });
}

// One purchase at a time. Two at once would both read the ledger before either
// wrote to it, and both would fit under a cap with room for one.
let queue = Promise.resolve();

/**
 * @param {object} p
 * @param {object} p.offer      from discoverOffers
 * @param {string} [p.query]    e.g. "?text=…"
 * @param {object} p.account    viem account
 * @param {object} p.mandate    signed mandate; its body holds the limits
 * @param {{read: () => object[], append: (entry: object) => void}} p.ledger
 * @param {() => boolean} p.isStopped
 * @param {typeof fetch} [p.fetchImpl]
 * @returns {Promise<{result: string, detail?: string, data?: any, txHash?: string|null, price?: number, spent: number}>}
 */
export function purchase(p) {
  const run = queue.then(() => buy(p));
  queue = run.catch(() => {});
  return run;
}

async function buy({ offer, query = "", account, mandate, ledger, isStopped, fetchImpl = fetch }) {
  const limits = mandate.body;
  const spent = spentInWindow(ledger.read(), Date.now());
  const record = (entry) => ledger.append({ ts: new Date().toISOString(), ...entry });
  const refuse = (result, detail, extra = {}) => {
    record({ result, reason: detail, ...extra });
    return { result, detail, spent };
  };

  if (isStopped()) return { result: "killed", detail: "The stop switch is on.", spent };

  const { valid, reason } = await verifyMandate(mandate);
  if (!valid) return refuse("mandate_invalid", reason);

  const { price } = offer;
  if (!(price > 0)) return refuse("scope_rejected", `price_unreadable: ${offer.priceStr}`);
  const scope = checkPriceInScope(limits, price);
  if (!scope.allowed) return refuse("scope_rejected", scope.reason);
  // The mandate names a seller. A card may not send the money somewhere else.
  if (origin(offer.resource) !== origin(limits.seller)) {
    return refuse("scope_rejected", `resource_on_another_site: ${origin(offer.resource)}`);
  }
  if (toAtomic(spent) + toAtomic(price) > toAtomic(limits.daily_cap)) {
    record({ result: "cap_reached", runningTotal: spent, price, daily_cap: limits.daily_cap });
    return { result: "cap_reached", detail: `spent ${spent} + ${price} > cap ${limits.daily_cap}`, spent };
  }

  const { fetch: paidFetch, state } = payingFetch(account, price, fetchImpl);
  let res;
  try {
    res = await paidFetch(`${offer.resource}${query}`, {
      headers: { "X-Agent-Mandate": btoa(JSON.stringify(mandate)) },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    if (state.refused) {
      return refuse("terms_refused", `the 402 asked for more than the advertised ${offer.priceStr}, or for another currency`, { skill: offer.id });
    }
    if (!state.signed) return { result: "network_error", detail: err.message, spent };
    // The payment may have gone through with only the response lost. Observed on
    // 2026-09-11: the laptop slept mid-request, the seller settled, and the buyer
    // recorded nothing, so its cap undercounted. Count it as spent: overcounting
    // a cap is the safe way to be wrong. The tx, if any, is in /api/receipts.
    record({ skill: offer.id, price, result: "payment_unconfirmed", reason: err.message });
    return { result: "payment_unconfirmed", detail: err.message, price, spent: Number((spent + price).toFixed(6)) };
  }

  if (res.status !== 200) {
    const detail = `${res.status} ${(await res.text()).slice(0, 300)}`;
    if (res.status === 401 || res.status === 403) return refuse("mandate_refused", detail, { status: res.status });
    if (res.status === 429) return { result: "rate_limited", detail, spent };
    if (res.status === 503) return { result: "seller_503", detail, spent };
    return { result: "unexpected_status", detail, spent };
  }

  // A 200 means the seller settled. A body that does not parse must not stop the
  // payment from being recorded.
  let data = {};
  try {
    data = await res.json();
  } catch {}
  let txHash = null;
  try {
    txHash = decodePaymentResponseHeader(res.headers.get("payment-response"))?.transaction || null;
  } catch {}

  const total = Number((spent + price).toFixed(6));
  record({ skill: offer.id, seq: data?.seq ?? null, price, txHash, runningTotal: total, result: "success" });
  return { result: "success", data, txHash, price, spent: total };
}
