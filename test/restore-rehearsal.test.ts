// The whole rehearsal of a restore (P15-023; src/ops/restoreRehearsal.ts): 5,000 paid bills back from a night's copy, held to
// the bank bill by bill. And what must fail it: a lost paid bill, a changed amount, a bill paid twice, a changed byte of the
// copy; and a production database's name, before anything runs. No network, no money.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { TimeTravelRefused } from "../cloud/scripts/d1TimeTravel.js";
import { openDb } from "../src/db/open.js";
import { comparePaid, GOALS, runRehearsal } from "../src/ops/restoreRehearsal.js";

vi.setConfig({ testTimeout: 180_000 });
const failed = (r: Awaited<ReturnType<typeof runRehearsal>>) => r.steps.filter((s) => !s.pass).map((s) => s.id);

describe("the whole rehearsal", () => {
  it("5,000 paid bills come back, each the bank's; what was paid after the copy is named; no second transfer; the times stand beside the goals", async () => {
    const r = await runRehearsal({ commit: "abc", copyAgeHours: 14 });
    expect(failed(r)).toEqual([]);
    expect(r).toMatchObject({ pass: true, bills: 5_000, copy_age_hours: 14, versions: { commit: "abc", node: process.version }, goals: { rpo_met: false, rto_met: true } });
    expect(r.steps.map((s) => s.id)).toEqual(["copy", "restore", "chain", "bank", "access", "payout"]);
    expect(r.steps.find((s) => s.id === "bank")!.detail).toMatch(/^5000 the same, 0 lost, 0 different, 0 unknown at the bank; 5 paid after the copy/);
    expect(r.restored_ms).toBeGreaterThan(0);
    expect(r.simulated.length).toBeGreaterThan(2);
  });

  it("a restore that loses one paid bill, changes an amount, or holds a payment the bank does not know fails", async () => {
    // Taken out of the restored ledger behind its back, as a restore that went wrong would: the bank still says it paid.
    const lost = await runRehearsal({ bills: 40, harm: { ledger: (db) => { db.prepare("DELETE FROM transfers WHERE request_id = 'rehearsal-000017'").run(); } } });
    expect(failed(lost)).toEqual(["bank"]);
    expect(lost.steps.find((s) => s.id === "bank")!.detail).toContain("1 lost");
    const cent = await runRehearsal({ bills: 40, harm: { ledger: (db) => { db.prepare("UPDATE transfers SET amount = '1.00' WHERE request_id = 'rehearsal-000017'").run(); } } });
    expect(failed(cent)).toEqual(["bank"]);
    const extra = await runRehearsal({ bills: 40, harm: { ledger: (db) => { db.prepare("UPDATE transfers SET request_id = 'nobody-knows' WHERE request_id = 'rehearsal-000017'").run(); } } });
    expect(extra.steps.find((s) => s.id === "bank")!.detail).toMatch(/1 lost, 0 different, 1 unknown/);
  });

  it("a changed byte of the copy is not restored, and the rehearsal goes on to say so", async () => {
    const r = await runRehearsal({ bills: 40, harm: { files: (f) => { const k = [...f.keys()].find((n) => n.endsWith(".data.pqenc"))!, b = Uint8Array.from(f.get(k)!); b[b.length >> 1]! ^= 1; f.set(k, b); } } });
    expect(r.pass).toBe(false);
    expect(failed(r)).toEqual(["restore"]);
  });

  it("a production database's name is refused before anything runs; a scratch one gets the platform's own restore", async () => {
    const said: string[] = [], exec = vi.fn();
    for (const database of ["purser-cloud", "purser-try"]) await expect(runRehearsal({ bills: 40, database, exec, log: (l) => said.push(l) })).rejects.toThrow(TimeTravelRefused);
    expect(said).toEqual([]);
    expect(exec).not.toHaveBeenCalled();
    const asked: string[][] = [];
    const r = await runRehearsal({ bills: 40, database: "purser-drill", exec: async (a) => { asked.push([...a]); return { code: 1, stdout: "", stderr: "not signed in" }; } });
    expect(asked[0]).toContain("purser-drill");
    expect(failed(r)).toEqual(["platform"]);
  });

  it("the comparison names a payment the bank made twice, and one the ledger holds as not finished", () => {
    const db = openDb(":memory:"); db.pragma("foreign_keys = OFF");
    const put = (id: string, status: string) => db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, '10.00', 'EUR', 'SEPA', '0', ?, 'x', '2026-01-01')").run(`t-${id}`, id, id, status);
    put("a", "PAID"); put("b", "SUBMITTING");
    const bank = (request_id: string, paid_at = "2026-01-01") => ({ request_id, amount: "10.00", currency: "EUR", paid_at });
    expect(comparePaid(db, [bank("a"), bank("a"), bank("b"), bank("c", "2026-02-02")], "2026-01-15")).toEqual({ same: 1, lost: [], different: ["a", "b"], unknown_at_bank: [], after_copy: ["c"] });
  });

  it("the goals are the page's", () => {
    const doc = readFileSync("docs/ops/backup-and-restore.md", "utf8");
    expect(doc).toContain(`**${GOALS.rpo_hours} hour** for the database and the engines`);
    expect(doc).toContain(`**${GOALS.rto_hours} hours** for Purser Cloud to answer`);
  });
});
