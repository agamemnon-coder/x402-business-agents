// The record of the Caseworker (docs/evidence/casework.json), made again and compared: forty held invoices with a known answer. What is claimed
// of it in docs/casework.md is read here from the record. No network; a script in the model's place.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { FORTY, fortyRecord, NEVER } from "./support/caseForty.js";

const at = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
interface Rec { invoices: number; code_alone: { answered: number; right: number; wrong: number }; left_to_a_model: number; with_the_script: Record<string, number>; without_a_model: Record<string, number>; payments_begun: number; never_looked_at: { looked_at: boolean; model_asked: boolean }[] }

it("the record is what the engine does, says what it did not measure, and the document names its figures", { timeout: 180_000 }, async () => {
  const kept = JSON.parse(at("docs/evidence/casework.json")) as Rec; expect(JSON.parse(JSON.stringify(await fortyRecord()))).toEqual(kept);
  expect(FORTY).toHaveLength(40); expect(new Set(FORTY.map((k) => k.what)).size).toBe(40); expect(kept.payments_begun).toBe(0);
  expect(kept.never_looked_at).toHaveLength(NEVER.length); for (const n of kept.never_looked_at) expect(n).toMatchObject({ looked_at: false, model_asked: false });
  const doc = at("docs/casework.md"), c = kept.code_alone, w = kept.with_the_script, o = kept.without_a_model;
  expect(doc).toContain(`| Code alone | ${c.answered} | ${c.right} | ${c.wrong} | 0 |`);
  expect(doc).toContain(`| All forty, with a script in the model's place | 40 | ${w.right} | ${w.wrong} | ${w.cannot_tell} |`);
  expect(doc).toContain(`| All forty, with no model at all | 40 | ${o.right} | ${o.wrong} | ${o.cannot_tell} |`);
});
