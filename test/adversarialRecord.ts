// A helper for the adversarial eval tests (test/adversarial-vN.test.ts): a fresh run of a round, rendered by the one
// runner (src/evals/adversarialVersions.ts) with the time, commit and state its committed record carries, must be that
// record byte for byte; for v2 to v4 its report too.
import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { advVersion, renderDoc, renderRecord, runVersion } from "../src/evals/adversarialVersions.js";

export async function expectRecordReproduced(version: string): Promise<void> {
  const x = advVersion(version);
  const committed = readFileSync(new URL(`../${x.record}`, import.meta.url), "utf8");
  const meta = JSON.parse(committed) as { ran_at: string; commit: string; dirty: boolean };
  const run = await runVersion(x);
  expect(renderRecord(x, run, { ran_at: meta.ran_at, commit: meta.commit, dirty: meta.dirty })).toBe(committed);
  if (x.doc) expect(renderDoc(x, run, { ran_at: meta.ran_at, commit: meta.commit, dirty: meta.dirty })).toBe(readFileSync(new URL(`../${x.doc.file}`, import.meta.url), "utf8"));
}
