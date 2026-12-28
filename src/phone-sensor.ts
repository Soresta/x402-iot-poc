/**
 * phone-sensor.ts — PhoneSensor Durable Object: a phone as a real sensor.
 *
 * The phone page (/sensor) measures vibration once a second, signs each reading
 * with a P-256 key that never leaves the phone, and posts it. This object holds
 * the paired key, the last minute of readings and which of them were sold.
 *
 * Like DeviceTwin it moves no money. Unlike DeviceTwin it invents nothing: when
 * the phone stops, there is no reading to sell.
 */

import { DurableObject } from "cloudflare:workers";
import type { Env } from "./types";

export const PHONE_DEVICE_ID = "phone-sensor-01";
/** Readings older than this mean the phone is gone, and nothing is for sale. */
export const PHONE_FRESH_MS = 10_000;
/** What one payment buys. */
export const SALE_WINDOW_MS = 30_000;
const RING_MAX = 60;
const PURCHASES_MAX = 10;
const MIN_INTERVAL_MS = 400;
const MAX_PAYLOAD_CHARS = 512;

export interface PhonePayload {
  /** Given out at pairing, so a reading signed for one pairing is no good for the next. */
  session: string;
  /** Strictly increasing. This is what stops a captured reading being sent again. */
  n: number;
  /** Root mean square acceleration over the second, m/s², gravity removed. */
  rms: number;
  /** Largest acceleration in the second, m/s². */
  peak: number;
}

export interface PublicKeyJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}

export interface VibrationReading {
  seq: number;
  /** When the seller received it. The phone's clock is not trusted. */
  ts: string;
  rms: number;
  peak: number;
  /** The exact text the phone signed, and its signature, so a buyer can check both. */
  payload: string;
  signature: string;
}

export interface Purchase {
  ts: string;
  tx: string;
  amount: string;
  payer: string | null;
  buyer: "claude" | "own" | "external";
  daily_cap: number | null;
  readings: number;
  peak: number;
}

type StoredReading = VibrationReading & { sold?: boolean };

interface PhoneState {
  key: PublicKeyJwk | null;
  session: string | null;
  lastN: number;
  seq: number;
  readings: StoredReading[];
  purchases: Purchase[];
}

const EMPTY: PhoneState = { key: null, session: null, lastN: 0, seq: 0, readings: [], purchases: [] };

/** Strict parse: exactly the numbers we sell, inside physical bounds, or nothing. */
export function parsePhonePayload(raw: unknown): PhonePayload | null {
  if (typeof raw !== "string" || raw.length > MAX_PAYLOAD_CHARS) return null;
  let p: any;
  try {
    p = JSON.parse(raw);
  } catch {
    return null;
  }
  const measure = (v: unknown): v is number =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1000;
  if (!p || typeof p.session !== "string" || !Number.isSafeInteger(p.n) || p.n <= 0) return null;
  if (!measure(p.rms) || !measure(p.peak)) return null;
  return { session: p.session, n: p.n, rms: p.rms, peak: p.peak };
}

/** Keep the four public fields only. Null if this is not a usable P-256 public key. */
export async function normalisePublicKey(jwk: any): Promise<PublicKeyJwk | null> {
  if (jwk?.kty !== "EC" || jwk?.crv !== "P-256" || typeof jwk.x !== "string" || typeof jwk.y !== "string") {
    return null;
  }
  const key: PublicKeyJwk = { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y };
  try {
    await importKey(key);
    return key;
  } catch {
    return null;
  }
}

function importKey(key: PublicKeyJwk) {
  return crypto.subtle.importKey("jwk", key, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
}

export async function verifyReading(key: PublicKeyJwk, payload: string, signature: unknown): Promise<boolean> {
  if (typeof signature !== "string" || signature.length > 128) return false;
  try {
    const bytes = Uint8Array.from(atob(signature.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      await importKey(key),
      bytes,
      new TextEncoder().encode(payload)
    );
  } catch {
    return false;
  }
}

/** The free view: every reading has a time, only a sold one has a value. */
export function publicReading(r: StoredReading) {
  return r.sold
    ? { seq: r.seq, ts: r.ts, sold: true, rms: r.rms, peak: r.peak }
    : { seq: r.seq, ts: r.ts, sold: false };
}

export class PhoneSensor extends DurableObject<Env> {
  private state: PhoneState | null = null;

  private async load(): Promise<PhoneState> {
    this.state ??= (await this.ctx.storage.get<PhoneState>("state")) ?? structuredClone(EMPTY);
    return this.state;
  }

  // One key, one row. A phone writes once a second, and the free plan counts rows.
  private async save(state: PhoneState): Promise<void> {
    this.state = state;
    await this.ctx.storage.put("state", state);
  }

  /** The newest pairing wins, and starts with an empty buffer. */
  async pair(key: PublicKeyJwk): Promise<{ session: string }> {
    const old = await this.load();
    const session = crypto.randomUUID();
    await this.save({ ...structuredClone(EMPTY), key, session, seq: old.seq, purchases: old.purchases });
    return { session };
  }

  async ingest(payload: unknown, signature: unknown): Promise<{ ok: true; seq: number } | { ok: false; status: 400 | 401 | 409 | 429; error: string }> {
    const parsed = parsePhonePayload(payload);
    if (!parsed) return { ok: false, status: 400, error: "phone_reading_malformed" };

    const { key } = await this.load();
    if (!key || !(await verifyReading(key, payload as string, signature))) {
      return { ok: false, status: 401, error: "phone_signature_invalid" };
    }

    // Read the state again: a pairing may have landed while the signature was checked.
    // From here to save() nothing awaits, so two readings cannot interleave.
    const state = await this.load();
    if (parsed.session !== state.session) return { ok: false, status: 401, error: "phone_session_ended" };
    if (parsed.n <= state.lastN) return { ok: false, status: 409, error: "phone_reading_replayed" };
    const now = Date.now();
    const newest = state.readings.at(-1);
    if (newest && now - Date.parse(newest.ts) < MIN_INTERVAL_MS) {
      return { ok: false, status: 429, error: "phone_too_fast" };
    }

    const reading: StoredReading = {
      seq: state.seq + 1,
      ts: new Date(now).toISOString(),
      rms: parsed.rms,
      peak: parsed.peak,
      payload: payload as string,
      signature: signature as string,
    };
    await this.save({
      ...state,
      lastN: parsed.n,
      seq: reading.seq,
      readings: [...state.readings, reading].slice(-RING_MAX),
    });
    return { ok: true, seq: reading.seq };
  }

  async isOnline(): Promise<boolean> {
    const newest = (await this.load()).readings.at(-1);
    return newest !== undefined && Date.now() - Date.parse(newest.ts) <= PHONE_FRESH_MS;
  }

  /** The last 30 seconds, or null when the phone is not live. */
  async windowForSale(): Promise<{ key: PublicKeyJwk; readings: VibrationReading[] } | null> {
    const state = await this.load();
    if (!state.key || !(await this.isOnline())) return null;
    const from = Date.now() - SALE_WINDOW_MS;
    return {
      key: state.key,
      readings: state.readings.filter((r) => Date.parse(r.ts) >= from).map(({ sold, ...r }) => r),
    };
  }

  /** Called only after the payment settled. This is what makes a value public. */
  async markSold(seqs: number[], purchase: Purchase): Promise<void> {
    const state = await this.load();
    const sold = new Set(seqs);
    await this.save({
      ...state,
      readings: state.readings.map((r) => (sold.has(r.seq) ? { ...r, sold: true } : r)),
      purchases: [purchase, ...state.purchases].slice(0, PURCHASES_MAX),
    });
  }

  async feed() {
    const state = await this.load();
    return {
      device_id: PHONE_DEVICE_ID,
      online: await this.isOnline(),
      now: new Date().toISOString(),
      window_s: SALE_WINDOW_MS / 1000,
      readings: state.readings.map(publicReading),
      purchases: state.purchases,
    };
  }
}
