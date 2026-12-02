// Why the nightly evidence run failed on 9 of its 12 nights (20 Nov - 1 Dec), and why that stays fixed. The fuzz step
// (npm run fuzz -- --scale 5) found two verifier gaps that the suite's 300 runs per property never reached:
// - bundle-context, 20-28 Nov: docs/film/under-the-hood/record.json with ledger.entries replaced by [] still verified
//   (fixed 30 Nov, src/proof/bundle.ts: a refusal of an invoice already paid cannot drop the payment's entries);
// - receipt-mutations, 21 Nov - 1 Dec: receipt-P-0002 with public_key.y's last base64url character changed (the same
//   bytes, another spelling) still verified (fixed 1 Dec, src/try/receipt.ts: base64url in its one spelling).
// Each night's counterexample is now an example its property runs first, on every run: the suite's, CI's and the
// nightly's, so a finding the nightly made is checked on every pull request from then on.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BUNDLE_CONTEXT, pathsOf, pathText, PROPERTIES, type FuzzContext, type FuzzProperty } from "../src/fuzz/properties.js";
import { fuzzContext, runProperty } from "../src/fuzz/run.js";

const byId = (id: string) => PROPERTIES.find((p) => p.id === id)!;

describe("the nightly fuzz findings, replayed first on every run", () => {
  it("keeps each night's counterexample as an example of its property", () => {
    expect(byId("bundle-context").examples).toContainEqual([0, { pick: 9, op: "replace", at: 0, ch: "x", junk: [] }]);
    expect(byId("receipt-mutations").examples).toContainEqual([0, { pick: 2147483618, op: "edit", at: 2035216788, ch: "Z", junk: false }, undefined]);
    expect(byId("receipt-mutations").examples).toContainEqual([0, { pick: 1712017334, op: "edit", at: 1685126053, ch: "Z", junk: {} }, 0]);
  });

  it("runs the examples before any generated value, so one run is enough to fail on a finding", async () => {
    const EMPTY: FuzzContext = { bundles: [], receipts: [] };
    const p: FuzzProperty = { id: "with-example", target: "src/x.ts", what: "n is small", runs: 1, timeLimitMs: 5_000, examples: [[1_000_000]], make: () => fc.property(fc.integer({ min: 0, max: 9 }), (n) => n < 10) };
    expect(await runProperty(p, EMPTY, { runs: 1 })).toMatchObject({ status: "FAIL", counterexample: "[1000000]" });
  });

  // 2 Dec, a run of tonight's seed (20261202, --scale 5) before it ran: bundle-context failed on
  // docs/runs/2026-11-19-mega-run/precheck-firefox-d.json, "delete at ledger.entries[0] and it still verifies". Not a
  // verifier gap: that one file holds two bundles (the paid one and the refused one), and the property remembered the
  // entries the signed terms name per file, so the refused bundle's dropped entry #8 was judged by the paid bundle's
  // names (#8, #9, #10, #12). Which bundle came first depended on the seed. The names are per bundle now.
  it("judges a dropped ledger entry by its own bundle's named entries, when two bundles share one file", { timeout: 120_000 }, async () => {
    const all = fuzzContext().bundles.filter((b) => b.file === "docs/runs/2026-11-19-mega-run/precheck-firefox-d.json");
    expect(all.map((b) => (b.value as { decision: { outcome: string } }).decision.outcome)).toEqual(["paid", "refused"]);
    const ctx: FuzzContext = { bundles: all, receipts: [] };
    const pick = (b: unknown, path: string) => pathsOf(b).filter((p) => BUNDLE_CONTEXT.test(pathText(p))).findIndex((p) => pathText(p) === path);
    // First the paid bundle with an entry its terms do not name dropped (#11, VALID: /verify says it is not in the file),
    // then the refused bundle with its first entry (#8) dropped, which its own terms do not name either.
    const examples = [[0, { pick: pick(all[0]!.value, "ledger.entries[3]"), op: "delete", at: 0, ch: "x", junk: 0 }], [1, { pick: pick(all[1]!.value, "ledger.entries[0]"), op: "delete", at: 0, ch: "x", junk: 0 }]];
    const r = await runProperty({ ...byId("bundle-context"), examples }, ctx, { runs: 0 });
    expect({ status: r.status, error: r.error ?? null }).toEqual({ status: "PASS", error: null });
  });

  it("the two findings hold now, from their examples alone", { timeout: 120_000 }, async () => {
    const ctx = fuzzContext();
    for (const id of ["bundle-context", "receipt-mutations"]) {
      const r = await runProperty(byId(id), ctx, { runs: 1 });
      expect({ id, status: r.status, error: r.error ?? null }).toEqual({ id, status: "PASS", error: null });
      expect(r.runs_done + r.skipped, id).toBeGreaterThanOrEqual(byId(id).examples!.length);
    }
  });
});
