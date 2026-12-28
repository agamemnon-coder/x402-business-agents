// The dated evidence on /trust (src/redesign/evidenceSummary.ts, P24-045): each number and day is its record's; a record
// that did not pass is said, not left out; one that is gone or malformed stops the page; and the page overclaims nothing.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { htmlToMarkdown } from "../src/lib/htmlMarkdown.js";
import { EVIDENCE, evidenceHtml, evidenceRows } from "../src/redesign/evidenceSummary.js";
import { trustPage } from "../src/redesign/trust.js";

const load = (f: string) => JSON.parse(readFileSync(f, "utf8")) as Record<string, unknown>;
const plain = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the evidence on the trust page", () => {
  it("each row is of a committed record, with that record's own day, the newest first, and what it does not show", () => {
    const rows = evidenceRows();
    expect(rows.length).toBe(EVIDENCE.length);
    expect(rows.length).toBeGreaterThanOrEqual(8);
    for (const r of rows) {
      expect(existsSync(r.file), r.file).toBe(true);
      expect(r.day, r.file).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(readFileSync(r.file, "utf8"), r.file).toContain(r.day);
      expect(r.not.length, r.file).toBeGreaterThan(10);
      expect(r.ok, `${r.file} did not pass: renew it, or say so on purpose`).toBe(true);
    }
    expect(rows.map((r) => r.day)).toEqual(rows.map((r) => r.day).sort().reverse());
    const api = load("docs/evidence/redteam-api.json").totals as { attacks: number; pass: number };
    expect(rows.find((r) => r.file.endsWith("redteam-api.json"))!.result).toBe(`${api.pass === api.attacks ? `All ${api.pass}` : `${api.pass} of ${api.attacks}`} refused`);
  });

  it("a renewed record changes the row by itself; nothing is typed", () => {
    const rows = evidenceRows((f) => (f.endsWith("chaos-money.json") ? { ...load(f), checked: "2027-01-09", totals: { scenarios: 400, passed: 400, failed: 0 } } : load(f)));
    expect(rows[0]).toMatchObject({ day: "2027-01-09", result: "All 400 cases ended right: nothing paid twice" });
    expect(plain(evidenceHtml(rows))).toContain("the newest is of 9 January 2027");
  });

  it("a record that did not pass stands there as one that did not pass", () => {
    const rows = evidenceRows((f) => (f.endsWith("deletion-drill.json") ? { ...load(f), pass: false } : f.endsWith("redteam-api.json") ? { ...load(f), totals: { attacks: 127, pass: 126, fail: 1, error: 0 } } : load(f)));
    expect(rows.filter((r) => !r.ok).map((r) => r.file).sort()).toEqual(["docs/evidence/deletion-drill.json", "docs/evidence/redteam-api.json"]);
    expect(plain(evidenceHtml(rows)).match(/Did not pass\. /g)).toHaveLength(2);
    // "Nothing paid twice" is said of a run in which every case ended right, never of another one.
    const bank = evidenceRows((f) => (f.endsWith("chaos-money.json") ? { ...load(f), totals: { scenarios: 400, passed: 399, failed: 1 } } : load(f))).find((r) => r.file.endsWith("chaos-money.json"))!;
    expect(bank).toMatchObject({ ok: false, result: "399 of 400 cases ended right" });
  });

  it("a record that is gone, empty or without its day stops the page", () => {
    expect(() => evidenceRows((f) => { if (f.endsWith("fuzzing.json")) throw new Error("ENOENT"); return load(f); })).toThrow(/cannot read docs\/evidence\/fuzzing\.json/);
    expect(() => evidenceRows((f) => (f.endsWith("formal-proofs.json") ? { ...load(f), date: undefined } : load(f)))).toThrow(/formal-proofs\.json/);
    expect(() => evidenceRows((f) => (f.endsWith("key-drill.json") ? { ...load(f), steps: [] } : load(f)))).toThrow(/key-drill\.json/);
  });

  it("the page carries it and claims no more than Purser's own testing; the text version to keep has it too", () => {
    const page = plain(trustPage());
    for (const r of evidenceRows()) { expect(page).toContain(r.what); expect(page).toContain(r.result.replace(/&/g, "&amp;")); }
    expect(page).toContain("own testing, on test money.");
    expect(page).not.toMatch(/\bcertified\b|independent(?:ly)? (?:tested|audited)|quantum-proof|end-to-end/i);
    const md = htmlToMarkdown(trustPage(), { url: "https://purseragent.com/trust" });
    expect(md).toContain("The evidence, by day");
    for (const r of evidenceRows()) { expect(md).toContain(r.result); expect(md).toContain(r.file.split("/").at(-1)!); }
  });
});
