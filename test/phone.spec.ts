/**
 * phone.spec.ts — a phone as a sensor: pairing, signed readings, and what the
 * public can and cannot see before paying.
 *
 * The "phone" here signs with WebCrypto exactly as web/sensor.js does. Nothing
 * reaches the facilitator: the sale itself is driven through the handler and the
 * onSettled hook, with the settlement supplied by the test.
 */

import { SELF, env, runInDurableObject } from "cloudflare:test";
import { describe, it, expect, vi, afterEach } from "vitest";
import { phoneStub, recordVibrationSale, vibrationHandler } from "../src/phone-routes";
import { parsePhonePayload } from "../src/phone-sensor";

const BASE = "https://seller.test";
const OWN = "0x936F147d5489Fa2236827bd5bc98C6b104718945";
const stub = () => phoneStub(env);

const get = (path: string) => SELF.fetch(`${BASE}${path}`);
const post = (path: string, body: unknown, ip = "203.0.113.1") =>
  SELF.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function newKey() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  return { pair, jwk: (await crypto.subtle.exportKey("jwk", pair.publicKey)) as any };
}

async function sign(pair: CryptoKeyPair, payload: string) {
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function connectPhone(code = "TEST-CODE") {
  const { pair, jwk } = await newKey();
  const res = await post("/api/phone/pair", { code, public_key: jwk });
  const { session } = (await res.json()) as any;
  let n = 0;
  const signed = async (rms: number, peak: number, over: Record<string, unknown> = {}) => {
    const payload = JSON.stringify({ session, n: ++n, rms, peak, ...over });
    return { payload, signature: await sign(pair, payload) };
  };
  return { status: res.status, session, pair, signed };
}

/** Move stored readings into the past, so tests need not wait for real seconds. */
const age = (ms: number) =>
  runInDurableObject(stub(), async (o: any) => {
    const s = await o.load();
    await o.save({ ...s, readings: s.readings.map((r: any) => ({ ...r, ts: new Date(Date.parse(r.ts) - ms).toISOString() })) });
  });

async function sendReadings(phone: Awaited<ReturnType<typeof connectPhone>>, values: Array<[number, number]>) {
  for (const [rms, peak] of values) {
    await age(1000);
    const res = await post("/api/phone/readings", await phone.signed(rms, peak));
    expect(res.status).toBe(200);
    await res.arrayBuffer();
  }
}

afterEach(() => vi.restoreAllMocks());

describe("pairing", () => {
  it("accepts the code however it was typed", async () => {
    expect((await connectPhone("test code")).status).toBe(200);
  });

  it("refuses a wrong code, and stops guessing after ten tries", async () => {
    const { jwk } = await newKey();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await post("/api/phone/pair", { code: `WRONG-${i}`, public_key: jwk }, "203.0.113.9");
      statuses.push(res.status);
      await res.arrayBuffer();
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("refuses something that is not a P-256 public key", async () => {
    const res = await post("/api/phone/pair", { code: "TEST-CODE", public_key: { kty: "EC", crv: "P-256", x: "AA", y: "AA" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "phone_key_invalid" });
  });

  it("a new pairing ends the previous phone's session", async () => {
    const first = await connectPhone();
    await connectPhone();
    const res = await post("/api/phone/readings", await first.signed(0.1, 0.2));
    expect(res.status).toBe(401);
    await res.arrayBuffer();
  });
});

describe("only signed, fresh, in-order readings are stored", () => {
  it("refuses a value changed after signing", async () => {
    const phone = await connectPhone();
    const good = await phone.signed(0.1, 0.2);
    const res = await post("/api/phone/readings", { ...good, payload: good.payload.replace("0.2", "9.9") });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "phone_signature_invalid" });
  });

  it("refuses the same reading twice", async () => {
    const phone = await connectPhone();
    const reading = await phone.signed(0.1, 0.2);
    await (await post("/api/phone/readings", reading)).arrayBuffer();
    await age(1000);
    const res = await post("/api/phone/readings", reading);
    expect(res.status).toBe(409);
    await res.arrayBuffer();
  });

  it("refuses readings that arrive faster than the phone can measure", async () => {
    const phone = await connectPhone();
    await (await post("/api/phone/readings", await phone.signed(0.1, 0.2))).arrayBuffer();
    const res = await post("/api/phone/readings", await phone.signed(0.1, 0.2));
    expect(res.status).toBe(429);
    await res.arrayBuffer();
  });

  it("answers 400, not 500, to a body that is not JSON", async () => {
    const res = await post("/api/phone/readings", "not json");
    expect(res.status).toBe(400);
    await res.arrayBuffer();
  });

  it("parses only numbers inside physical bounds", () => {
    const ok = { session: "s", n: 1, rms: 0, peak: 0 };
    expect(parsePhonePayload(JSON.stringify(ok))).toEqual(ok);
    for (const bad of [{ rms: -1 }, { rms: "1" }, { peak: 1e9 }, { peak: null }, { n: 0 }, { n: 1.5 }, { session: 1 }]) {
      expect(parsePhonePayload(JSON.stringify({ ...ok, ...bad }))).toBeNull();
    }
    expect(parsePhonePayload("null")).toBeNull();
    expect(parsePhonePayload(JSON.stringify({ ...ok, pad: "x".repeat(600) }))).toBeNull();
  });
});

describe("nothing is sold while the phone is away", () => {
  it("GET /api/vibration → 503 phone_offline, with no payment terms", async () => {
    const res = await get("/api/vibration");
    expect(res.status).toBe(503);
    expect(res.headers.get("payment-required")).toBeNull();
    expect(await res.json()).toMatchObject({ error: "phone_offline" });
  });

  it("goes offline ten seconds after the last reading", async () => {
    const phone = await connectPhone();
    await sendReadings(phone, [[0.1, 0.2]]);
    const live = await get("/api/vibration");
    expect(live.status).toBe(402);
    await live.arrayBuffer();
    await age(10_001);
    const gone = await get("/api/vibration");
    expect(gone.status).toBe(503);
    await gone.arrayBuffer();
  });

  it("the Agent Card lists the product only while the phone is live", async () => {
    const ids = async () => ((await (await get("/.well-known/agent-card.json")).json()) as any).skills.map((s: any) => s.id);
    expect(await ids()).not.toContain("sell-vibration");
    await sendReadings(await connectPhone(), [[0.1, 0.2]]);
    expect(await ids()).toContain("sell-vibration");
  });
});

describe("a value becomes public only after its payment settled", () => {
  const fakeContext = () => {
    const vars = new Map<string, unknown>();
    return {
      env,
      req: { header: () => undefined },
      set: (k: string, v: unknown) => void vars.set(k, v),
      get: (k: string) => vars.get(k),
      json: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }),
    };
  };
  const settlement = (over: object = {}) => ({
    txHash: "0x" + "ab".repeat(32),
    payer: OWN,
    amount: "$0.001",
    timestamp: new Date().toISOString(),
    mandate: { agent: "claude-mcp", daily_cap: 0.05 } as any,
    ...over,
  });

  it("the free feed never carries an unsold value", async () => {
    await sendReadings(await connectPhone(), [[0.1234, 4.5678]]);
    const text = await (await get("/api/phone/feed")).text();
    expect(JSON.parse(text).readings).toHaveLength(1);
    expect(text).not.toContain("0.1234");
    expect(text).not.toContain("4.5678");
    expect(text).not.toContain("signature");
  });

  it("serving the data does not open it; settlement does, and only what was sold", async () => {
    const phone = await connectPhone();
    await sendReadings(phone, [[0.1, 0.2], [2, 4.8]]);
    const c = fakeContext();
    const body: any = await (await vibrationHandler(c)).json();
    expect(body.summary).toMatchObject({ readings: 2, peak: 4.8 });

    let feed = await stub().feed();
    expect(feed.readings.some((r: any) => r.sold)).toBe(false);

    await recordVibrationSale(c, settlement());
    await sendReadings(phone, [[3, 7.7]]);
    feed = await stub().feed();
    expect(feed.readings.map((r: any) => r.peak)).toEqual([0.2, 4.8, undefined]);
    expect(feed.purchases[0]).toMatchObject({ buyer: "claude", peak: 4.8, readings: 2, daily_cap: 0.05 });
  });

  it("sells thirty seconds, not the whole buffer", async () => {
    const phone = await connectPhone();
    await sendReadings(phone, [[1, 1]]);
    await age(31_000);
    await sendReadings(phone, [[2, 2]]);
    const body: any = await (await vibrationHandler(fakeContext())).json();
    expect(body.readings.map((r: any) => r.peak)).toEqual([2]);
  });

  it("does not repeat a stranger's claim to be Claude", async () => {
    await sendReadings(await connectPhone(), [[0.1, 0.2]]);
    const c = fakeContext();
    await vibrationHandler(c);
    await recordVibrationSale(c, settlement({ payer: "0x" + "12".repeat(20) }));
    expect((await stub().feed()).purchases[0].buyer).toBe("external");
  });
});
