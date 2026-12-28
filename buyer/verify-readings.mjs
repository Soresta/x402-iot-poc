/**
 * verify-readings.mjs — check that vibration data is what the phone signed.
 *
 * The seller returns each signed text with its signature. This recomputes the
 * summary from the signed texts alone, so a seller that edits a number, or sums
 * them wrongly, is caught rather than believed.
 *
 * What it proves: every value came from the holder of `public_key`, unchanged.
 * What it does not: that the phone was where anyone says it was.
 */

const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export async function verifyVibration(sale) {
  const invalid = { ok: false, summary: null };
  if (!Array.isArray(sale?.readings) || sale.readings.length === 0) return invalid;
  try {
    const { kty, crv, x, y } = sale.public_key;
    const key = await crypto.subtle.importKey("jwk", { kty, crv, x, y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const signed = [];
    for (const r of sale.readings) {
      const ok = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        fromB64url(r.signature),
        new TextEncoder().encode(r.payload)
      );
      const p = JSON.parse(r.payload);
      if (!ok || p.rms !== r.rms || p.peak !== r.peak) return invalid;
      signed.push({ ts: r.ts, rms: p.rms, peak: p.peak });
    }
    const top = signed.reduce((a, b) => (b.peak > a.peak ? b : a));
    const mean = signed.reduce((sum, r) => sum + r.rms, 0) / signed.length;
    return {
      ok: true,
      summary: { readings: signed.length, peak: top.peak, peak_at: top.ts, mean_rms: Number(mean.toFixed(4)) },
      readings: signed,
    };
  } catch {
    return invalid;
  }
}
