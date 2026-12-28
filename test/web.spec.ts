/** web.spec.ts — the parts of the pages that can be wrong without looking wrong. */

import { describe, it, expect } from "vitest";
// @ts-expect-error plain JavaScript module
import { vibrationOf } from "../web/vibration.js";
// @ts-expect-error plain JavaScript module
import { strings } from "../web/i18n.js";
// @ts-expect-error raw text import
import index from "../web/index.html?raw";
// @ts-expect-error raw text import
import sensor from "../web/sensor.html?raw";

describe("vibration from raw samples", () => {
  const flat = Array.from({ length: 60 }, () => [0, 0, 9.81]);

  it("is zero for a phone lying still, gravity and all", () => {
    expect(vibrationOf(flat)).toEqual({ rms: 0, peak: 0 });
    expect(vibrationOf(flat.map(() => [5.6, 5.6, 5.6]))).toEqual({ rms: 0, peak: 0 });
  });

  it("shows one knock as a peak far above the rms", () => {
    const knock = flat.map((s, i) => (i === 30 ? [0, 0, 14.81] : s));
    const { rms, peak } = vibrationOf(knock);
    expect(peak).toBeCloseTo(4.917, 2);
    expect(rms).toBeLessThan(1);
  });

  it("reports nothing when there are too few samples to mean anything", () => {
    expect(vibrationOf([])).toBeNull();
    expect(vibrationOf(flat.slice(0, 4))).toBeNull();
  });
});

describe("both languages are complete", () => {
  it("every text in the HTML has a Turkish version, and none is left over", () => {
    const keys = new Set([...(index + sensor).matchAll(/data-t="(\w+)"/g)].map((m) => m[1]));
    expect(Object.keys(strings.TR).sort()).toEqual([...keys].sort());
  });

  it("text from code exists in both", () => {
    expect(Object.keys(strings.LIVE.tr)).toEqual(Object.keys(strings.LIVE.en));
  });
});
