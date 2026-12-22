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
// Not covered: a D1 Time Travel restore takes these rows back with everything else (docs/ops/backup-and-restore.md).
import type { FiledPayout, OutsidePayouts } from "../../../src/payouts/outside.js";
import { PILOT_KINDS, SPEND_TABLE } from "../pilot.js";
import type { Sql } from "../store.js";

export const FILED_TABLE = "CREATE TABLE IF NOT EXISTS filed_payouts (tenant_id TEXT NOT NULL, request_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, bill_id TEXT NOT NULL, filed_at TEXT NOT NULL, made_at TEXT, PRIMARY KEY (tenant_id, request_id))";

export type FiledRegister = Pick<OutsidePayouts, "filed" | "sentToAirwallex" | "keep" | "made" | "drop" | "over">;

/** One company's register. Every statement names the company. */
export function filedRegister(sql: Sql, tenantId: string): FiledRegister {
  const marks = (n: number) => Array.from({ length: n }, () => "?").join(", ");
  const rowOf = (id: string) => sql.first<FiledPayout>("SELECT request_id, terms_sha256, bill_id, filed_at, made_at FROM filed_payouts WHERE tenant_id = ? AND request_id = ?", [tenantId, id]);
  const other = () => new Error("a file for this bill was already made for your own bank under other terms; nothing is filed again");
  return {
    async filed(ids) {
      await sql.exec(FILED_TABLE);
      return ids.length ? sql.all<FiledPayout>(`SELECT request_id, terms_sha256, bill_id, filed_at, made_at FROM filed_payouts WHERE tenant_id = ? AND request_id IN (${marks(ids.length)})`, [tenantId, ...ids]) : [];
    },
    async sentToAirwallex(ids) {
      await sql.exec(SPEND_TABLE);
      if (!ids.length) return [];
      // The guard's own rows (./awxGuard.ts): one per request id whose amount went to Airwallex, gone when it refused it outright.
      const rows = await sql.all<{ key: string }>(`SELECT key FROM awx_act_spend WHERE tenant = ? AND kind IN (${marks(PILOT_KINDS.length)}) AND key IN (${marks(ids.length)})`, [tenantId, ...PILOT_KINDS, ...ids.map((id) => `${tenantId}:${id}`)]);
      return rows.map((r) => r.key.slice(tenantId.length + 1));
    },
    async keep(f) {
      await sql.exec(FILED_TABLE);
      const wrote = await sql.run("INSERT INTO filed_payouts (tenant_id, request_id, terms_sha256, bill_id, filed_at, made_at) VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT(tenant_id, request_id) DO NOTHING", [tenantId, f.requestId, f.termsSha256, f.billId, f.at.toISOString()]);
      if (wrote.changes === 1) return true;
      const row = await rowOf(f.requestId);
      if (row?.terms_sha256 !== f.termsSha256 || row.made_at !== null) throw other();
      return false;
    },
    async made(f) {
      await sql.exec(FILED_TABLE);
      // A file from before this register (or one whose note was lost) is written down here, when it is first read.
      await sql.run(`INSERT INTO filed_payouts (tenant_id, request_id, terms_sha256, bill_id, filed_at, made_at) VALUES (?, ?, ?, '', ?, ?)
        ON CONFLICT(tenant_id, request_id) DO UPDATE SET made_at = COALESCE(filed_payouts.made_at, excluded.made_at) WHERE filed_payouts.terms_sha256 = excluded.terms_sha256`, [tenantId, f.requestId, f.termsSha256, f.at.toISOString(), f.at.toISOString()]);
      if ((await rowOf(f.requestId))?.terms_sha256 !== f.termsSha256) throw other();
    },
    async drop(f) {
      await sql.run("DELETE FROM filed_payouts WHERE tenant_id = ? AND request_id = ? AND terms_sha256 = ? AND made_at IS NULL", [tenantId, f.requestId, f.termsSha256]);
    },
  };
}
