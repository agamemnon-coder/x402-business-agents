// The film's and the tour's ten example invoices (cloud/src/consoleExamples.ts), and the one invoice at a time of the first steps
// (src/sandbox/generator.ts onePack). 28 Dec 2026, the owner: "we need to start slowly, people want to try for themselves".
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { EXAMPLES_JS } from "../cloud/src/consoleExamples.js";
import { MAKER_PHOTO } from "../cloud/src/makerPhoto.js";
import { PRACTICE_ALONE_LIMIT, PRACTICE_NOW_MAX_CENTS } from "../src/config/practice.js";
import { onePack, SUPPLIERS, totalOf } from "../src/sandbox/generator.js";

const page = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
interface Item { id: string; example: boolean; vendor: string; currency: string; total: string; status: string; issue_date: string; due_date: string }

describe("the example invoices", () => {
  const items = runInNewContext(`${EXAMPLES_JS};pxItems()`) as Item[];

  it("are ten, of the made-up suppliers, and none could be taken for one on record", () => {
    expect(items).toHaveLength(10);
    for (const i of items) {
      expect(i.id).toMatch(/^example-\d+$/); expect(i.example).toBe(true);
      expect(SUPPLIERS.some((s) => s.name === i.vendor && s.currency === i.currency), i.vendor).toBe(true);
      expect(Date.parse(i.due_date) - Date.parse(i.issue_date), i.id).toBe(30 * 86_400_000);
    }
    // The page never sends one anywhere, and never asks for one by its id.
    expect(EXAMPLES_JS).not.toMatch(/api\(|fetch\(|#\/invoices/);
  });

  it("go where the page's own rule puts a real one: three stopped, four small, three to sign", () => {
    const line = (from: string) => page.slice(page.indexOf(from), page.indexOf("\n", page.indexOf(from)));
    const lane = runInNewContext(`const WL_MAX=50000,isCn=()=>false,checkAsks=()=>false,ownPay=()=>false,toCents=(v)=>Math.round(Number(v)*100);
      ${line("const wlSize=")}${line("const wlSmall=")}${line("const wlBig=")}${line("const newSup=")}${line("const wlHeld=")}${line("function wlLane(i,by)")};(i)=>wlLane(i,{})`) as (i: object) => string;
    const n: Record<string, number> = {}; for (const i of items) n[lane(i)] = (n[lane(i)] ?? 0) + 1;
    // A supplier that is only new is not stopped: it waits for a person's passkey (28 Dec 2026, cloud/src/consoleToday.ts newSup).
    expect(n).toEqual({ stop: 3, pays: 4, sign: 3 });
    // The tour's example of "you sign" is one where the size alone gives it away.
    expect(items.filter((i) => lane(i) === "sign" && i.status === "ready").map((i) => i.vendor)).toHaveLength(2);
    expect(page).toContain("['sign',L.sign.find((i)=>i.status==='ready'),'sign']");
  });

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
