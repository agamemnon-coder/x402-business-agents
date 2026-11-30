// The restore drill (src/e2e/restoreDrill.ts, npm run drill:restore) and its committed record
// (docs/evidence/restore-drill.json and .md). It holds: the drill passes as it runs now; the committed record has the
// shape the drill writes today (the same keys, the same steps, the same types), says it passed, and its page is the one
// the record renders. A drill changed without running `npm run drill:restore -- record` fails here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderRestoreDrill, RESTORE_RECORD_KEYS, RESTORE_STEP_IDS, restoreDrillRecord, runRestoreDrill, type RestoreDrillRecord } from "../src/e2e/restoreDrill.js";

const committed = JSON.parse(readFileSync("docs/evidence/restore-drill.json", "utf8")) as RestoreDrillRecord;

/** A value's shape: its keys and their types, arrays by their first element; numbers and strings by type only. */
function shape(v: unknown): unknown {
  if (Array.isArray(v)) return v.length ? [shape(v[0])] : [];
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]));
  return v === null ? "null" : typeof v;
}

describe("the restore drill", () => {
  it("passes as it runs now, and the committed record has the shape it writes", async () => {
    const res = await runRestoreDrill();
    const rec = restoreDrillRecord(res, { date: committed.date, commit: committed.commit, node: committed.node, platform: committed.platform });
    expect(res.steps.filter((s) => !s.pass)).toEqual([]);
    expect(res.steps.map((s) => s.id)).toEqual([...RESTORE_STEP_IDS]);
    expect(Object.keys(rec)).toEqual(Object.keys(committed));
    expect(shape({ ...rec, steps: rec.steps.map((s) => ({ ...s, ms: 0 })) })).toEqual(shape({ ...committed, steps: committed.steps.map((s) => ({ ...s, ms: 0 })) }));
    expect(res.airwallex).toEqual(committed.airwallex);
    expect(rec.simulated).toEqual(committed.simulated);
  }, 60_000);

  it("the committed record passed, step for step, and measured its times", () => {
    expect(Object.keys(committed)).toEqual([...RESTORE_RECORD_KEYS]);
    expect(committed.steps.map((s) => s.id)).toEqual([...RESTORE_STEP_IDS]);
    expect(committed.summary).toEqual({ steps: RESTORE_STEP_IDS.length, passed: RESTORE_STEP_IDS.length, failed: 0, pass: true });
    expect(committed.steps.every((s) => s.pass)).toBe(true);
    for (const [k, v] of Object.entries(committed.timings)) expect(v, k).toBeGreaterThan(0);
    expect(committed.timings.rto_ms).toBeGreaterThanOrEqual(committed.timings.ready_to_pay_ms);
    expect(committed.airwallex).toMatchObject({ created_after_restore: 0, adopted_after_restore: 2 });
    expect(committed.airwallex.transfers_after_restore).toBe(committed.airwallex.transfers_before_disaster);
    expect(committed.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("its page is the one the record renders", () => {
    expect(readFileSync("docs/evidence/restore-drill.md", "utf8")).toBe(renderRestoreDrill(committed));
  });
});
