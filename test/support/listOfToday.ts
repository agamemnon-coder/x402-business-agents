// The committed sanctions list as if it was fetched an hour ago, with the record that goes with it. A server checks no company against a list of
// more than seven days old and holds what is above the limit (cloud/src/pilotKyb.ts, src/compliance/sanctions/), which is right, and would make
// a test on the real clock hold for a week after each fetch. Only for such a test; one with a clock of its own needs none of this.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const from = (f: string): string => readFileSync(new URL(`../../docs/evidence/sanctions/${f}`, import.meta.url), "utf8");
export function listOfToday(now = Date.now()): { built_at: string; text: string; record: string } {
  const was = JSON.parse(from("record.json")) as { built_at: string }, built_at = new Date(now - 3_600_000).toISOString(), mark = (at: string) => `"built_at":"${at}"`, old = from("sanctions-list.json");
  if (old.split(mark(was.built_at)).length !== 2) throw new Error("the list does not say once when it was built");
  const text = old.replace(mark(was.built_at), mark(built_at));
  return { built_at, text, record: JSON.stringify({ ...was, built_at, dataset_sha256: createHash("sha256").update(text).digest("hex"), dataset_bytes: Buffer.byteLength(text) }) };
}
