/**
 * phone-routes.ts — HTTP around the PhoneSensor object.
 *
 * Pairing and readings come from the phone, the feed goes to the public page,
 * and vibrationHandler is what a buyer gets after paying.
 */

import { DOCS_URL, rejectReplay, type Settlement } from "./paid-route";
import { ownWallets } from "./payers";
import {
  PHONE_DEVICE_ID,
  SALE_WINDOW_MS,
  normalisePublicKey,
  type PhoneSensor,
  type VibrationReading,
} from "./phone-sensor";

const PAIR_ATTEMPTS = 10;
const PAIR_WINDOW_MS = 600_000;

export function phoneStub(env: any): DurableObjectStub<PhoneSensor> {
  return env.PHONE_SENSOR.get(env.PHONE_SENSOR.idFromName(PHONE_DEVICE_ID));
}

const fail = (c: any, status: number, error: string, headers: Record<string, string> = {}) =>
  c.json({ error, docs_url: DOCS_URL }, status, headers);

/** People type codes with spaces, dashes and lower case. */
const normaliseCode = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();

/** Compare digests, so the time taken says nothing about how much of the code was right. */
async function sameCode(a: string, b: string): Promise<boolean> {
  const digest = async (s: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normaliseCode(s))));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

async function readJson(c: any): Promise<any> {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
}

/** POST /api/phone/pair — { code, public_key } → { session } */
export async function pairHandler(c: any) {
  // Fail closed: with no code configured, anyone could become the sensor.
  if (!c.env.PHONE_PAIR_CODE) return fail(c, 503, "phone_pairing_not_configured");

  const ip = c.req.header("cf-connecting-ip") || "unknown";
  const limiter = c.env.RATE_LIMITER.get(c.env.RATE_LIMITER.idFromName(`pair:${ip}`));
  const { allowed, retryAfter } = await limiter.hit(PAIR_WINDOW_MS, PAIR_ATTEMPTS);
  if (!allowed) return fail(c, 429, "rate_limit_exceeded", { "Retry-After": String(retryAfter) });

  const body = await readJson(c);
  if (typeof body?.code !== "string" || !(await sameCode(body.code, c.env.PHONE_PAIR_CODE))) {
    return fail(c, 401, "phone_pair_code_invalid");
  }
  const key = await normalisePublicKey(body.public_key);
  if (!key) return fail(c, 400, "phone_key_invalid");

  return c.json({ ...(await phoneStub(c.env).pair(key)), device_id: PHONE_DEVICE_ID });
}

/** POST /api/phone/readings — { payload, signature } */
export async function phoneReadingHandler(c: any) {
  const body = await readJson(c);
  const result = await phoneStub(c.env).ingest(body?.payload, body?.signature);
  return result.ok ? c.json({ ok: true, seq: result.seq }) : fail(c, result.status, result.error);
}

/** GET /api/phone/feed — free. Unsold readings carry no value. */
export async function phoneFeedHandler(c: any) {
  return c.json(await phoneStub(c.env).feed(), 200, { "Cache-Control": "no-store" });
}

const offline = (c: any) => fail(c, 503, "phone_offline", { "Retry-After": "5" });

/** Runs before the payment gate, so nobody is asked to sign for a sensor that is not there. */
export async function requirePhoneOnline(c: any, next: () => Promise<void>) {
  if (!(await phoneStub(c.env).isOnline())) return offline(c);
  await next();
}

function summarise(readings: VibrationReading[]) {
  const top = readings.reduce((a, b) => (b.peak > a.peak ? b : a));
  const mean = readings.reduce((sum, r) => sum + r.rms, 0) / readings.length;
  return { readings: readings.length, peak: top.peak, peak_at: top.ts, mean_rms: Number(mean.toFixed(4)) };
}

/** GET /api/vibration, behind the payment gate. */
export async function vibrationHandler(c: any) {
  // Fetch first: if the phone left since the gate checked, answer 503 without
  // using up the buyer's payment proof. The middleware does not settle a 503.
  const sale = await phoneStub(c.env).windowForSale();
  if (!sale) return offline(c);

  const replay = await rejectReplay(c);
  if (replay) return replay;

  const summary = summarise(sale.readings);
  c.set("sale", { seqs: sale.readings.map((r) => r.seq), summary });
  return c.json({
    device_id: PHONE_DEVICE_ID,
    unit: "m/s²",
    window_s: SALE_WINDOW_MS / 1000,
    summary,
    readings: sale.readings,
    public_key: sale.key,
    note: "TESTNET — no real value. Uncalibrated phone accelerometer.",
  });
}

/** After settlement: open the values that were paid for on the public page. */
export async function recordVibrationSale(c: any, s: Settlement): Promise<void> {
  const sale = c.get("sale");
  if (!sale) return;
  const own = s.payer !== null && ownWallets(c.env).has(s.payer.toLowerCase());
  await phoneStub(c.env).markSold(sale.seqs, {
    ts: s.timestamp,
    tx: s.txHash,
    amount: s.amount,
    payer: s.payer,
    // A mandate can say anything about who wrote it. The page repeats the claim
    // only for a wallet we control, and never prints text a stranger chose.
    buyer: !own ? "external" : s.mandate?.agent === "claude-mcp" ? "claude" : "own",
    daily_cap: s.mandate?.daily_cap ?? null,
    readings: sale.summary.readings,
    peak: sale.summary.peak,
  });
}
