// The founder's photo (cloud/src/consoleFounder.ts), and the one practice invoice at a time (src/sandbox/generator.ts onePack). 28 Dec 2026, the owner: "we need to start slowly, people want to try for themselves".
import { describe, expect, it } from "vitest";
import { MAKER_PHOTO } from "../cloud/src/makerPhoto.js";
import { PRACTICE_ALONE_LIMIT, PRACTICE_NOW_MAX_CENTS } from "../src/config/practice.js";
import { onePack, totalOf } from "../src/sandbox/generator.js";

describe("the founder's card", () => {
  it("the photo is small and holds no data of the camera", () => {
    const b = Buffer.from(MAKER_PHOTO.split(",")[1]!, "base64");
    expect(b.subarray(8, 12).toString()).toBe("WEBP"); expect(b.length).toBeLessThan(12_000);
    expect(b.includes("EXIF") || b.includes("Exif") || b.includes("XMP ")).toBe(false);
  });
});

describe("one practice invoice at a time", () => {
  const today = "2026-12-28", caps = { small: PRACTICE_ALONE_LIMIT.cents };
  it("small is what Purser may pay alone, big is what a person signs; nothing is wrong with either, and the seed decides", () => {
    for (let k = 0; k < 200; k++) {
      const [s, ...more] = onePack({ seed: `s-${k}`, one: "small", today }, caps), [b] = onePack({ seed: `s-${k}`, one: "big", today }, caps);
      expect(more).toHaveLength(0);
      expect(totalOf(s!)).toBeLessThanOrEqual(caps.small); expect(totalOf(s!)).toBeGreaterThan(10_000);
      expect(totalOf(b!)).toBeGreaterThan(caps.small); expect(totalOf(b!)).toBeLessThanOrEqual(PRACTICE_NOW_MAX_CENTS);
      for (const i of [s!, b!]) { expect(i.fraud).toBe(false); expect(i.expect.held).toBe(false); expect(i.currency).toBe("EUR"); }
      expect(onePack({ seed: `s-${k}`, one: "big", today }, caps)).toEqual([b]);
    }
  });
  it("refuses a limit it cannot keep, rather than make one on the wrong side of it", () => {
    expect(() => onePack({ seed: "x", one: "small", today }, { small: 100 })).toThrow(/no small practice invoice/);
    expect(() => onePack({ seed: "x", one: "big", today }, { small: 10_000_000 })).toThrow(/no big practice invoice/);
  });
});
