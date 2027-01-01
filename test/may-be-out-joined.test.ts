// "A payment of it may be out" was two rules until 1 January 2027: one under the payment day and the questions to suppliers, one under every
// other page. They are one now (cloud/src/stands.ts mayBeOut), and it is never looser than either was: over records nobody wrote by hand
// (test/support/madeLife.ts), as the push itself brings them, whatever one of the two older rules called in doubt the joined one does too,
// but where the record proves that the bank has nothing. And where the bank holds money it is always in doubt. MAY_BE_OUT_RUNS for a longer look:
// 150 of them on 1 January 2027 were 1,225 records, 299 with money at the bank, and three that the older payment day alone had called in doubt: the bank had nothing of them.
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mayBeOut, unsure } from "../cloud/src/stands.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { ledgerOf, MadeLife } from "./support/madeLife.js";
import { paydayRule, provenRule } from "./support/olderRules.js";
import { push } from "./support/pushed.js";

const RUNS = Number(process.env.MAY_BE_OUT_RUNS || 50);
let c: TestCloud, t: TestTenant;
beforeAll(async () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-30T09:00:00Z")); c = testCloud(); t = await c.tenant("one-rule"); });
afterAll(() => { c.close(); vi.useRealTimers(); });
const TABLES = ["audit_rows", "payments", "transactions", "invoices", "object_history", "ledger_entries", "ledger_lines"];

describe("one rule for a payment that may be out", () => {
  it("is never looser than the two that it took the place of, and has the last word where the bank holds money", async () => {
    const seen = { lives: 0, ready: 0, held: 0, both: 0, paydayAlone: 0, provenAlone: 0, neither: 0, proved: 0 };
    await fc.assert(fc.asyncProperty(fc.array(fc.tuple(fc.nat(9_999), fc.nat(9_999)), { minLength: 4, maxLength: 26, size: "max" }), async (ops) => {
      const m = new MadeLife();
      for (const [k, x] of ops) {
        m.step(k, x); if (["paid", "waiting_cfo", "bank_file", "paid_elsewhere"].includes(m.r.status)) continue;
        for (const table of TABLES) await c.env.sql.run(`DELETE FROM ${table} WHERE tenant_id = ?`, [t.id]);
        const { db, bill } = await ledgerOf(m); try { await push(c, db, t); } finally { db.close(); }
        await new Promise<void>((go) => { setImmediate(go); });
        const tdb = new TenantDb(c.env.sql, t.id), row = (await tdb.one<{ id: string; status: string; body_json: string }>("invoices", { id: bill }))!, proposal_id = (JSON.parse(row.body_json) as { proposal_id?: string | null }).proposal_id ?? null, one = [{ id: bill, status: row.status, proposal_id }];
        const now = row.status === "ready" ? (await mayBeOut(tdb, [{ id: bill, status: row.status, proposal: proposal_id ? { id: proposal_id } : null }])).has(bill) : (await unsure(tdb, one)).has(bill);
        const payday = (await paydayRule(tdb, one)).has(bill), proven = (await provenRule(tdb, one)).has(bill), money = m.held().length > 0, say = `${row.status}, the payment day ${payday}, the record ${proven}, now ${now}, the bank ${m.held().join()}; after ${m.did.join("; ")}`;
        seen.lives++; if (row.status === "ready") seen.ready++; if (money) seen.held++; seen[payday && proven ? "both" : payday ? "paydayAlone" : proven ? "provenAlone" : "neither"]++;
        if (money) expect(now, say).toBe(true); if (proven) expect(now, say).toBe(true);
        // In doubt by the older payment day alone: only where the bank has nothing of it, and the record proves that.
        if (payday && !now) { seen.proved++; expect(money, say).toBe(false); }
      }
    }), { numRuns: RUNS });
    console.log(`M ${JSON.stringify(seen)}`); expect(seen.held).toBeGreaterThan(20); expect(seen.ready).toBeGreaterThan(20); expect(seen.both).toBeGreaterThan(20);
  }, 7_200_000);
});
