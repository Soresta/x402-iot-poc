/**
 * buyer.spec.ts — what the buyer refuses to pay for, whoever is choosing.
 *
 * Both the looping agent and Claude buy through buyer/purchase.mjs. These tests
 * run it against sellers that misbehave. The wallet is random and empty, and no
 * request leaves the process.
 */

import { describe, it, expect } from "vitest";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
// @ts-expect-error plain JavaScript module
import { purchase, discoverOffers, USDC } from "../buyer/purchase.mjs";
// @ts-expect-error plain JavaScript module
import { createMandate } from "../buyer/mandate.mjs";
// @ts-expect-error plain JavaScript module
import { verifyVibration } from "../buyer/verify-readings.mjs";

const SELLER = "https://seller.example";
const account = privateKeyToAccount(generatePrivateKey());
const TX = "0x" + "cd".repeat(32);

const OFFER = { id: "sell-vibration", priceStr: "$0.001", price: 0.001, resource: `${SELLER}/api/vibration` };

function memoryLedger(entries: any[] = []) {
  return { entries, read: () => entries, append: (e: any) => void entries.push(e) };
}

/** A seller that asks for `amount` atomic units, then behaves as `paid` says. */
function seller({ amount = "1000", asset = USDC, network = "eip155:84532", paid = () => ok() as Response | Promise<Response> } = {}) {
  const signed: string[] = [];
  const fetchImpl = async (input: any, init?: any) => {
    const proof = new Request(input, init).headers.get("payment-signature");
    if (proof) {
      signed.push(JSON.parse(atob(proof)).payload.authorization.value);
      return paid();
    }
    const terms = {
      x402Version: 2,
      resource: { url: OFFER.resource, description: "", mimeType: "application/json" },
      accepts: [{ scheme: "exact", network, amount, asset, payTo: "0x" + "12".repeat(20), maxTimeoutSeconds: 60, extra: { name: "USDC", version: "2" } }],
    };
    return new Response("{}", { status: 402, headers: { "payment-required": btoa(JSON.stringify(terms)) } });
  };
  return { fetchImpl, signed };
}
const ok = () =>
  new Response(JSON.stringify({ seq: 7 }), {
    headers: { "payment-response": btoa(JSON.stringify({ success: true, transaction: TX, network: "eip155:84532" })) },
  });

async function buy(over: any = {}, limits: any = {}) {
  const mandate = await createMandate(account, {
    buyer: account.address, seller: SELLER, max_per_call: 0.002, daily_cap: 0.05, currency: "USDC",
    expiry: new Date(Date.now() + 60_000).toISOString(), nonce: crypto.randomUUID(), ...limits,
  });
  const ledger = over.ledger ?? memoryLedger();
  const result = await purchase({ offer: OFFER, account, mandate, ledger, isStopped: () => false, ...over });
  return { ...result, ledger };
}

describe("an honest purchase", () => {
  it("pays the advertised price once and records it", async () => {
    const s = seller();
    const r = await buy({ fetchImpl: s.fetchImpl });
    expect(r).toMatchObject({ result: "success", txHash: TX, spent: 0.001, data: { seq: 7 } });
    expect(s.signed).toEqual(["1000"]);
    expect(r.ledger.entries).toHaveLength(1);
  });
});

describe("the limit applies to what is signed, not to what was advertised", () => {
  it("signs nothing when the 402 asks for more than the advertised price", async () => {
    const s = seller({ amount: "5000000" });
    const r = await buy({ fetchImpl: s.fetchImpl });
    expect(r.result).toBe("terms_refused");
    expect(s.signed).toEqual([]);
  });

  it("refuses even one unit above the advertised price, though it is under the per-call limit", async () => {
    const s = seller({ amount: "1001" });
    expect((await buy({ fetchImpl: s.fetchImpl })).result).toBe("terms_refused");
    expect(s.signed).toEqual([]);
  });

  it("refuses another token and another network", async () => {
    for (const terms of [{ asset: "0x" + "99".repeat(20) }, { network: "eip155:8453" }]) {
      const s = seller(terms);
      expect((await buy({ fetchImpl: s.fetchImpl })).result).toBe("terms_refused");
      expect(s.signed).toEqual([]);
    }
  });

  it("refuses a card that sends the money to another site", async () => {
    const s = seller();
    const r = await buy({ fetchImpl: s.fetchImpl, offer: { ...OFFER, resource: "https://elsewhere.example/x" } });
    expect(r.result).toBe("scope_rejected");
    expect(s.signed).toEqual([]);
  });

  it("refuses a price it cannot read", async () => {
    expect((await buy({ offer: { ...OFFER, priceStr: "free", price: NaN } })).result).toBe("scope_rejected");
  });
});

describe("cap and stop switch", () => {
  it("buys nothing once stopped", async () => {
    const s = seller();
    expect((await buy({ fetchImpl: s.fetchImpl, isStopped: () => true })).result).toBe("killed");
    expect(s.signed).toEqual([]);
  });

  it("spends the cap exactly, and not a unit more", async () => {
    const s = seller();
    const ledger = memoryLedger();
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await buy({ fetchImpl: s.fetchImpl, ledger }, { daily_cap: 0.003 })).result);
    expect(results).toEqual(["success", "success", "success", "cap_reached"]);
  });

  it("holds the cap when purchases are asked for at the same moment", async () => {
    const s = seller();
    const ledger = memoryLedger();
    const all = await Promise.all(Array.from({ length: 5 }, () => buy({ fetchImpl: s.fetchImpl, ledger }, { daily_cap: 0.002 })));
    expect(all.filter((r) => r.result === "success")).toHaveLength(2);
    expect(s.signed).toHaveLength(2);
  });
});

describe("when the network fails", () => {
  it("counts a payment whose answer was lost", async () => {
    const s = seller({ paid: () => Promise.reject(new Error("socket hang up")) });
    const r = await buy({ fetchImpl: s.fetchImpl });
    expect(r).toMatchObject({ result: "payment_unconfirmed", spent: 0.001 });
  });

  it("does not count a request that failed before anything was signed", async () => {
    const r = await buy({ fetchImpl: () => Promise.reject(new Error("refused")) });
    expect(r).toMatchObject({ result: "network_error", spent: 0 });
    expect(r.ledger.entries).toHaveLength(0);
  });

  it("does not charge for a 503 after signing", async () => {
    const s = seller({ paid: () => new Response("{}", { status: 503 }) });
    expect(await buy({ fetchImpl: s.fetchImpl })).toMatchObject({ result: "seller_503", spent: 0 });
  });
});

describe("discovery", () => {
  it("reads products, prices and which ones need text", async () => {
    const card = { skills: [{ id: "a", payment: { price: "$0.002", resource: `${SELLER}/a` }, inputModes: ["text/plain"] }] };
    const offers = await discoverOffers(SELLER, { fetchImpl: async () => new Response(JSON.stringify(card)) });
    expect(offers[0]).toMatchObject({ id: "a", price: 0.002, takesText: true });
  });
});

describe("vibration data is checked against the phone's signatures", () => {
  async function sale() {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const readings = [];
    for (const [i, peak] of [0.2, 4.8].entries()) {
      const payload = JSON.stringify({ session: "s", n: i + 1, rms: 0.1, peak });
      const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(payload));
      readings.push({ seq: i, ts: `2026-12-28T10:00:0${i}.000Z`, rms: 0.1, peak, payload, signature: btoa(String.fromCharCode(...new Uint8Array(sig))) });
    }
    return { readings, public_key: await crypto.subtle.exportKey("jwk", pair.publicKey) };
  }

  it("accepts genuine readings and finds the peak itself", async () => {
    expect(await verifyVibration(await sale())).toMatchObject({ ok: true, summary: { peak: 4.8, readings: 2 } });
  });

  it("rejects a value the seller changed", async () => {
    const s = await sale();
    s.readings[1].peak = 0.1;
    expect((await verifyVibration(s)).ok).toBe(false);
  });

  it("rejects missing or empty data instead of throwing", async () => {
    for (const bad of [undefined, {}, { readings: [] }, { readings: [{}] }]) expect((await verifyVibration(bad)).ok).toBe(false);
  });
});
