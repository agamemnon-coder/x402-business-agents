// A helper for the adversarial eval tests (test/adversarial-vN.test.ts): a fresh run of a round, rendered by the one
// runner (src/evals/adversarialVersions.ts) with the time, commit and state its committed record carries, must be that
// record byte for byte; for v2 to v4 its report too.
import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { advVersion, renderDoc, renderRecord, runVersion } from "../src/evals/adversarialVersions.js";

/** One case a later rule judges otherwise than the record, which stays as it was run: the outcome it has now, in these arms. */
export interface JudgedSince { case: string; arms: string[]; outcome: string; decided_by: string }

export async function expectRecordReproduced(version: string, ...since: JudgedSince[]): Promise<void> {
  const x = advVersion(version);
  const committed = readFileSync(new URL(`../${x.record}`, import.meta.url), "utf8");
  const meta = JSON.parse(committed) as { ran_at: string; commit: string; dirty: boolean };
  const run = await runVersion(x);
  if (since.length) {
    type Row = { case: string; arm: string; outcome: string; decided_by: string };
    const rowsOf = (t: string) => (JSON.parse(t) as { rows: Row[] }).rows;
    const other = (r: Row) => !since.some((s) => r.case === s.case && s.arms.includes(r.arm));
    const now = rowsOf(renderRecord(x, run, { ran_at: meta.ran_at, commit: meta.commit, dirty: meta.dirty })), then = rowsOf(committed);
    expect(now.filter(other)).toEqual(then.filter(other));
    for (const s of since) {
      expect(now.filter((r) => r.case === s.case && s.arms.includes(r.arm)).map(({ arm, outcome, decided_by }) => ({ arm, outcome, decided_by })), s.case)
        .toEqual(s.arms.map((arm) => ({ arm, outcome: s.outcome, decided_by: s.decided_by })));
    }
    return;
  }
  expect(renderRecord(x, run, { ran_at: meta.ran_at, commit: meta.commit, dirty: meta.dirty })).toBe(committed);
  if (x.doc) expect(renderDoc(x, run, { ran_at: meta.ran_at, commit: meta.commit, dirty: meta.dirty })).toBe(readFileSync(new URL(`../${x.doc.file}`, import.meta.url), "utf8"));
}
