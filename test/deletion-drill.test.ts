// The deletion drill (src/ops/deletionDrill.ts) and its committed record (docs/evidence/deletion-drill.json and .md):
// it passes as it runs now, with the same counts as the record; a purge that skips something makes it fail. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { purgeExpired } from "../cloud/src/privacy.js";
import { deletionMarkdown, NOT_SHOWN, runDeletionDrill, type DeletionRecord } from "../src/ops/deletionDrill.js";

const committed = JSON.parse(readFileSync("docs/evidence/deletion-drill.json", "utf8")) as DeletionRecord;
const failed = (r: { steps: { id: string; pass: boolean }[] }) => r.steps.filter((s) => !s.pass).map((s) => s.id);

describe("the deletion drill", () => {
  it("passes now, on every step the record names, and the company that left has nothing", async () => {
    const r = await runDeletionDrill();
    expect(failed(r)).toEqual([]);
    expect(r.steps.map((s) => s.id)).toEqual(committed.steps.map((s) => s.id));
    expect(r.counts.leaves).toMatchObject({ rows_after: 0, files_after: 0 });
    expect(r.counts.leaves.rows_before).toBeGreaterThan(10);
  }, 60_000);

  it("fails when the job purges nothing, and when it leaves rows behind", async () => {
    expect(failed(await runDeletionDrill(async () => []))).toEqual(["day32", "gone", "shredded"]);
    const leavesRows: typeof purgeExpired = async (sql, blobs, now, engine) => {
      const out = await purgeExpired(sql, blobs, now, engine);
      for (const id of out) await sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'left', 'email', 'x', 'x', 'x')", [id]);
      return out;
    };
    expect(failed(await runDeletionDrill(leavesRows))).toEqual(["gone"]);
  }, 90_000);

  it("the committed record passed, holds counts only, says what it does not show, and its page is made from it", () => {
    expect(committed.pass).toBe(true);
    expect(failed(committed)).toEqual([]);
    expect(committed.not_shown).toEqual(NOT_SHOWN);
    expect(JSON.stringify(committed)).not.toMatch(/@|\bt_[a-z0-9]{6,}/);
    expect(readFileSync("docs/evidence/deletion-drill.md", "utf8")).toBe(deletionMarkdown(committed));
  });
});
