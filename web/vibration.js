/**
 * vibration.js — one second of raw motion samples → how much it shook.
 *
 * Subtracting the average vector removes gravity whichever way the phone lies,
 * and works for phones that report acceleration with gravity and without it.
 */

export const MIN_SAMPLES = 5;

export function vibrationOf(samples) {
  if (samples.length < MIN_SAMPLES) return null;
  const n = samples.length;
  const mean = [0, 1, 2].map((axis) => samples.reduce((sum, s) => sum + s[axis], 0) / n);
  let squares = 0;
  let peak = 0;
  for (const s of samples) {
    const size = Math.hypot(s[0] - mean[0], s[1] - mean[1], s[2] - mean[2]);
    squares += size * size;
    if (size > peak) peak = size;
  }
  const round = (v) => Math.round(v * 1000) / 1000;
  return { rms: round(Math.sqrt(squares / n)), peak: round(peak) };
}
