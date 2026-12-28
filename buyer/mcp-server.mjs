/**
 * mcp-server.mjs — lets Claude buy from this seller.
 *
 * Claude decides WHETHER to buy and WHAT. This process holds the wallet and
 * decides whether it MAY: per-call limit, rolling 24 h cap and stop switch are
 * enforced in purchase.mjs, and no tool can change them. The private key is read
 * here and never appears in a tool result or a log line.
 *
 * Connect it to Claude Code, from the repository folder:
 *   claude mcp add x402-buyer -- node <full path>/buyer/mcp-server.mjs
 *
 * Settings come from .env, the same ones agent.mjs uses.
 * Stop all buying at once: create a file named STOP in buyer/.
 *
 * stdout carries the protocol. Anything else printed there breaks it, so logs go
 * to stderr.
 */

import { config } from "dotenv";
import { McpServer, fromJsonSchema } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { privateKeyToAccount } from "viem/accounts";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readBuyerPrivateKey } from "./buyer-key.mjs";
import { spentInWindow } from "./budget.mjs";
import { fileLedger } from "./ledger.mjs";
import { createMandate } from "./mandate.mjs";
import { discoverOffers, purchase } from "./purchase.mjs";
import { verifyVibration } from "./verify-readings.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
config({ path: process.env.DOTENV_CONFIG_PATH || join(HERE, "..", ".env"), quiet: true });

const log = (msg) => console.error(`[mcp] ${msg}`);
const positive = (name, fallback) => {
  const n = Number(process.env[name] || fallback);
  if (!(n > 0)) {
    log(`FATAL: ${name} must be a positive number.`);
    process.exit(1);
  }
  return n;
};

const account = privateKeyToAccount(readBuyerPrivateKey("[mcp] "));
const SELLER_URL = (process.env.SELLER_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
const DAILY_CAP = positive("DAILY_CAP", "0.05");
const MAX_PER_CALL = positive("MAX_PER_CALL", "0.002");
const cardKey = process.env.SELLER_CARD_PUBLIC_JWK ? JSON.parse(process.env.SELLER_CARD_PUBLIC_JWK) : null;
const ledger = fileLedger(process.env.LEDGER_PATH || join(HERE, "ledger.jsonl"));
const isStopped = () => process.env.BUYER_ENABLED === "false" || existsSync(join(HERE, "STOP"));

const json = (value) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
const failure = (text) => ({ isError: true, content: [{ type: "text", text }] });

const spending = () => {
  const spent = spentInWindow(ledger.read(), Date.now());
  return {
    spent_last_24h_usdc: spent,
    cap_24h_usdc: DAILY_CAP,
    left_usdc: Number(Math.max(0, DAILY_CAP - spent).toFixed(6)),
    max_per_purchase_usdc: MAX_PER_CALL,
    stopped: isStopped(),
    money: "Testnet USDC on Base Sepolia. No real value.",
  };
};

/** Why nothing was bought, in words Claude can pass on. */
const EXPLAIN = {
  killed: "Nothing was bought: the owner has switched buying off.",
  cap_reached: "Nothing was bought: this would go over the 24-hour spending cap. The cap is set by the owner and cannot be raised from here.",
  scope_rejected: "Nothing was bought: the price or address is outside what the owner allowed.",
  terms_refused: "Nothing was bought and nothing was signed: at payment time the seller asked for different terms than it advertised.",
  mandate_invalid: "Nothing was bought: the spending authorization is not valid.",
  mandate_refused: "Nothing was bought: the seller refused the spending authorization.",
  rate_limited: "Nothing was bought: the seller is limiting requests. Wait a minute.",
  seller_503: "Nothing was bought and nothing was charged: the seller has no data to sell right now. For vibration this means the phone is not connected.",
  network_error: "Nothing was bought: the seller could not be reached.",
  payment_unconfirmed: "The payment was sent but the answer was lost. It is counted as spent. Do not retry automatically: check the seller's receipts first.",
  unexpected_status: "The seller gave an unexpected answer.",
};

function buildServer() {
  const server = new McpServer({ name: "x402-buyer", version: "1.0.0" });

  server.registerTool(
    "list_products",
    {
      title: "List what is for sale",
      description:
        "Lists the live data and services this seller offers right now, with prices. Free. " +
        "Use it when a question needs a live measurement, such as whether a table or machine is vibrating. " +
        "The vibration sensor is a phone and is listed only while it is connected.",
      inputSchema: fromJsonSchema({ type: "object", properties: {}, additionalProperties: false }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      try {
        const offers = await discoverOffers(SELLER_URL, { cardKey });
        return json({
          seller: SELLER_URL,
          card_signature: cardKey ? "verified" : "not checked (no key pinned)",
          vibration_sensor_connected: offers.some((o) => o.id === "sell-vibration"),
          products: offers.map((o) => ({
            product_id: o.id,
            name: String(o.name).slice(0, 80),
            description: String(o.description).slice(0, 300),
            price_usdc: o.price,
            within_limit: o.price <= MAX_PER_CALL,
            needs_text: o.takesText,
          })),
        });
      } catch (err) {
        return failure(`Could not read the seller's catalogue: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "buy_product",
    {
      title: "Buy one product",
      description:
        "Pays for one product from list_products and returns its data. Spends testnet money within limits the owner set. " +
        "Each call is a new purchase, so call it once per question, and again only if newer data is needed. " +
        "Vibration returns the last 30 seconds. As a rough guide, a phone lying still stays under about 0.1 m/s², " +
        "and a knock on the table shows as a peak well above the mean.",
      inputSchema: fromJsonSchema({
        type: "object",
        properties: {
          product_id: { type: "string", maxLength: 64, description: "product_id from list_products" },
          text: { type: "string", maxLength: 512, description: "Only for products with needs_text: the text to classify" },
        },
        required: ["product_id"],
        additionalProperties: false,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ product_id, text }) => {
      let offer;
      try {
        offer = (await discoverOffers(SELLER_URL, { cardKey })).find((o) => o.id === product_id);
      } catch (err) {
        return failure(`Nothing was bought. Could not read the seller's catalogue: ${err.message}`);
      }
      if (!offer) return failure(`Nothing was bought: "${product_id}" is not for sale right now. Call list_products.`);
      if (offer.takesText && !text?.trim()) return failure("Nothing was bought: this product needs text.");

      // Short-lived and made for this purchase, so there is nothing worth stealing.
      const mandate = await createMandate(account, {
        buyer: account.address,
        seller: SELLER_URL,
        max_per_call: MAX_PER_CALL,
        daily_cap: DAILY_CAP,
        currency: "USDC",
        expiry: new Date(Date.now() + 600_000).toISOString(),
        nonce: crypto.randomUUID(),
        agent: "claude-mcp",
      });

      const bought = await purchase({
        offer,
        query: offer.takesText ? `?text=${encodeURIComponent(text.trim())}` : "",
        account,
        mandate,
        ledger,
        isStopped,
      });
      log(`${offer.id}: ${bought.result}${bought.txHash ? ` ${bought.txHash}` : ""}`);
      if (bought.result !== "success") {
        return failure(`${EXPLAIN[bought.result] ?? "Nothing was bought."} (${bought.result}: ${bought.detail ?? ""})`);
      }

      let data = bought.data;
      if (offer.id === "sell-vibration") {
        const checked = await verifyVibration(data);
        data = checked.ok
          ? { unit: "m/s²", signatures: "every reading verified against the phone's key", summary: checked.summary, readings: checked.readings }
          : { signatures: "FAILED. The values do not match what the phone signed. Do not rely on them.", unverified: data?.summary ?? null };
      }
      return json({
        paid_usdc: bought.price,
        transaction: bought.txHash ? `https://sepolia.basescan.org/tx/${bought.txHash}` : null,
        spent_last_24h_usdc: bought.spent,
        cap_24h_usdc: DAILY_CAP,
        data,
      });
    }
  );

  server.registerTool(
    "check_spending",
    {
      title: "Check spending",
      description: "Shows what was spent in the last 24 hours and what is left under the owner's cap. Free.",
      inputSchema: fromJsonSchema({ type: "object", properties: {}, additionalProperties: false }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => json(spending())
  );

  return server;
}

serveStdio(buildServer, { onerror: (err) => log(`protocol error: ${err.message}`) });
log(`ready. Seller ${SELLER_URL}, wallet ${account.address}, cap $${DAILY_CAP} per 24 h.`);
