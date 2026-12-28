// The files made for a company's own bank, kept outside its engine (22 Dec 2026, money-path review): a restore of the
// engine (point-in-time recovery of its Durable Object) must not make a payment that was already filed look unpaid.
// Each file's request id is written to D1 (filed_payouts, by tenant id) before the file is made, as every revoked
// approval key is (../keylog/revocations.ts), and both routes ask it before they plan and before they pay
// (src/payouts/outside.ts). A read that fails is a no. It holds ids, a hash and times: no account number, no amount.
//
// The table also carries what the review's list did not ask for, and why: terms_sha256, so the payment that wrote a row can
// finish its own file after a crash while any other is refused; and made_at, set once the file stands in the ledger
// and before it is handed out, so a restored copy of that same payment makes no second file.
//
// A restore of D1 takes these rows back with everything else, so they are filled again (24 Dec 2026): each engine writes
// every file its ledger holds back to D1 when it opens (the hourly run opens every engine), and plans and pays nothing
// before it could. Only an engine whose company key was accepted (./companyKeyKept.ts) writes here at all: what a wrong
// engine holds is no proof that this company paid, and may be another company's. And npm run cloud:time-travel carries the table over a restore it makes (cloud/scripts/d1TimeTravel.ts).
// Not covered: D1 restored by hand, past that command, and the engine restored too before it opened in between
// (docs/ops/backup-and-restore.md).
import type { DB } from "../../../src/db/open.js";
import type { FiledPayout, OutsidePayouts } from "../../../src/payouts/outside.js";
import { logEvent } from "../log.js";
import { PILOT_KINDS, SPEND_TABLE } from "../pilot.js";
import type { Sql } from "../store.js";

export const FILED_TABLE = "CREATE TABLE IF NOT EXISTS filed_payouts (tenant_id TEXT NOT NULL, request_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, bill_id TEXT NOT NULL, filed_at TEXT NOT NULL, made_at TEXT, PRIMARY KEY (tenant_id, request_id))";

export type FiledRegister = Pick<OutsidePayouts, "filed" | "sentToAirwallex" | "keep" | "made" | "drop" | "over" | "otherLedger"> & Required<Pick<OutsidePayouts, "sentInBatch">>;

/**
 * One company's register. Every statement names the company. `engine.db`: the engine's ledger, whose own files are written
 * back to D1 before the first answer (refill); without it nothing is, and the register is D1's alone. `engine.accepted`:
 * throws unless this engine may write for the company (./companyKeyKept.ts), asked before every write.
 */
export function filedRegister(sql: Sql, tenantId: string, engine?: { db: DB; accepted: () => Promise<void> }): FiledRegister & { refill(): Promise<void> } {
  const marks = (n: number) => Array.from({ length: n }, () => "?").join(", ");
  const rowOf = (id: string) => sql.first<FiledPayout>("SELECT request_id, terms_sha256, bill_id, filed_at, made_at FROM filed_payouts WHERE tenant_id = ? AND request_id = ?", [tenantId, id]);
  const other = () => new Error("a file for this bill was already made for your own bank under other terms; nothing is filed again");
  const accepted = async (): Promise<void> => { await engine?.accepted(); };
  let filled = !engine;
  /** Every file this ledger holds, written to D1 where D1 does not hold it as made. Throws when D1 refuses, or this engine is not accepted. */
  const refill = async (): Promise<void> => {
    if (filled) return;
    await accepted();
    await sql.exec(FILED_TABLE);
    const mine = engine!.db.prepare(`SELECT f.request_id, f.terms_sha256, f.filed_at, COALESCE((SELECT i.id FROM ap_invoices i WHERE i.proposal_id = f.proposal_id LIMIT 1), '') AS bill_id
      FROM bank_files f ORDER BY f.filed_at, f.request_id`).all() as { request_id: string; terms_sha256: string; filed_at: string; bill_id: string }[];
    const made = mine.length ? new Set((await sql.all<{ id: string }>("SELECT request_id AS id FROM filed_payouts WHERE tenant_id = ? AND made_at IS NOT NULL", [tenantId])).map((r) => r.id)) : new Set<string>();
    const missing = mine.filter((f) => !made.has(f.request_id));
    // A row under other terms stays as it is: the bill is refused by it either way.
    for (const f of missing) {
      await sql.run(`INSERT INTO filed_payouts (tenant_id, request_id, terms_sha256, bill_id, filed_at, made_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, request_id) DO UPDATE SET made_at = COALESCE(filed_payouts.made_at, excluded.made_at) WHERE filed_payouts.terms_sha256 = excluded.terms_sha256`, [tenantId, f.request_id, f.terms_sha256, f.bill_id, f.filed_at, f.filed_at]);
    }
    filled = true;
    if (missing.length) logEvent("warn", "filed_payouts_refilled", { tenant: tenantId, files: missing.length });
  };
  return {
    refill,
    async filed(ids) {
      await sql.exec(FILED_TABLE);
      await refill();
      return ids.length ? sql.all<FiledPayout>(`SELECT request_id, terms_sha256, bill_id, filed_at, made_at FROM filed_payouts WHERE tenant_id = ? AND request_id IN (${marks(ids.length)})`, [tenantId, ...ids]) : [];
    },
    async sentToAirwallex(ids) {
      await sql.exec(SPEND_TABLE);
      if (!ids.length) return [];
      // The guard's own rows (./awxGuard.ts): one per request id whose amount went to Airwallex, gone when it refused it outright.
      const rows = await sql.all<{ key: string }>(`SELECT key FROM awx_act_spend WHERE tenant = ? AND kind IN (${marks(PILOT_KINDS.length)}) AND key IN (${marks(ids.length)})`, [tenantId, ...PILOT_KINDS, ...ids.map((id) => `${tenantId}:${id}`)]);
      return rows.map((r) => r.key.slice(tenantId.length + 1));
    },
    async sentInBatch(ids) {
      await sql.exec(SPEND_TABLE);
      if (!ids.length) return [];
      const rows = await sql.all<{ key: string }>(`SELECT key FROM awx_act_spend WHERE tenant = ? AND kind = 'batch_item' AND key IN (${marks(ids.length)})`, [tenantId, ...ids.map((id) => `${tenantId}:${id}`)]);
      return rows.map((r) => r.key.slice(tenantId.length + 1));
    },
    async keep(f) {
      await accepted();
      await sql.exec(FILED_TABLE);
      const wrote = await sql.run("INSERT INTO filed_payouts (tenant_id, request_id, terms_sha256, bill_id, filed_at, made_at) VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT(tenant_id, request_id) DO NOTHING", [tenantId, f.requestId, f.termsSha256, f.billId, f.at.toISOString()]);
      if (wrote.changes === 1) return true;
      const row = await rowOf(f.requestId);
      if (row?.terms_sha256 !== f.termsSha256 || row.made_at !== null) throw other();
      return false;
    },
    async made(f) {
      await accepted();
      await sql.exec(FILED_TABLE);
      // A file from before this register (or one whose note was lost) is written down here, when it is first read.
      await sql.run(`INSERT INTO filed_payouts (tenant_id, request_id, terms_sha256, bill_id, filed_at, made_at) VALUES (?, ?, ?, '', ?, ?)
        ON CONFLICT(tenant_id, request_id) DO UPDATE SET made_at = COALESCE(filed_payouts.made_at, excluded.made_at) WHERE filed_payouts.terms_sha256 = excluded.terms_sha256`, [tenantId, f.requestId, f.termsSha256, f.at.toISOString(), f.at.toISOString()]);
      if ((await rowOf(f.requestId))?.terms_sha256 !== f.termsSha256) throw other();
    },
    async drop(f) {
      await accepted();
      await sql.run("DELETE FROM filed_payouts WHERE tenant_id = ? AND request_id = ? AND terms_sha256 = ? AND made_at IS NULL", [tenantId, f.requestId, f.termsSha256]);
    },
  };
}
