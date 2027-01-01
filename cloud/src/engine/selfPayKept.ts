// Which rule pays invoices by themselves, kept outside the company's engine (1 Jan 2027): a restore of the engine to an
// earlier point must not bring back a rule the CFO took back or made stricter since. As a person's stop is (./stopsKept.ts),
// but simpler, since "off" is always safe: what D1 holds is one mark of what the rule stands on (src/policy/selfPayInForce.ts
// selfPayMark), written after the action that changed it. When the engine opens the two are compared:
//
//   the same                     nothing to do
//   anything else                off, in the ledger and in D1. The CFO signs the rule again
//
// So a rule whose mark could not be written counts until the engine opens again, and is off then. A D1 that cannot be read
// fails the open, like the stops. An engine whose company key is not accepted writes nothing here, and its rule is off.
import { audit } from "../../../src/audit/log.js";
import type { DB } from "../../../src/db/open.js";
import { selfPayMark, TIGHTENED } from "../../../src/policy/selfPayInForce.js";
import { SELF_PAY_KEY, SELF_PAY_LABEL } from "../../../src/policy/selfPayRule.js";
import { logEvent } from "../log.js";
import type { Sql } from "../store.js";
import type { OtherLedger } from "./heldAtOpen.js";

export const SELF_PAY_KEPT_TABLE = "CREATE TABLE IF NOT EXISTS self_pay_kept (tenant_id TEXT PRIMARY KEY, mark TEXT NOT NULL, at TEXT NOT NULL)";

/** Switched off in the ledger, as a person's own "off" is written: no signature, and nothing brings it back but a new one. */
export function switchSelfPayOff(db: DB, by: string, now: Date): void {
  db.transaction(() => {
    const from = (db.prepare("SELECT value FROM settings WHERE key = ?").get(SELF_PAY_KEY) as { value: string } | undefined)?.value ?? "";
    if (from === "") return;
    db.prepare("UPDATE settings SET value = '', updated_at = ? WHERE key = ?").run(now.toISOString(), SELF_PAY_KEY);
    audit(db, "system", "policy.changed", SELF_PAY_KEY, { key: SELF_PAY_KEY, label: SELF_PAY_LABEL, from, to: "", method: TIGHTENED, by }, now);
  }).immediate();
}

export function keptSelfPay(a: { sql: Sql; tenantId: string; otherLedger: OtherLedger | null }): { keep(mark: string): Promise<void>; reapply(db: DB, now: Date): Promise<"same" | "off"> } {
  const keep = async (mark: string, now = new Date()): Promise<void> => {
    // Not this company's ledger, as far as anybody knows: nothing of it is written, and nobody is told that it was.
    if (await a.otherLedger?.()) throw new Error("this engine's key is not accepted, so its rule is not kept");
    await a.sql.exec(SELF_PAY_KEPT_TABLE);
    await a.sql.run("INSERT INTO self_pay_kept (tenant_id, mark, at) VALUES (?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET mark = excluded.mark, at = excluded.at", [a.tenantId, mark, now.toISOString()]);
  };
  return {
    async keep(mark) {
      try { await keep(mark); } catch (e) { logEvent("error", "self_pay_not_kept", { tenant: a.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); throw e; }
    },
    async reapply(db, now) {
      await a.sql.exec(SELF_PAY_KEPT_TABLE);
      const kept = (await a.sql.first<{ mark: string }>("SELECT mark FROM self_pay_kept WHERE tenant_id = ?", [a.tenantId]))?.mark ?? "", mark = selfPayMark(db);
      if (kept === mark) return "same";
      switchSelfPayOff(db, "Purser: this ledger's rule is not the one that was kept outside it, as after a restore", now);
      // An engine whose key is not accepted leaves the row as it is: it stays another one, and the rule stays off.
      if (kept !== "") await keep("", now).catch(async (e: unknown) => { if (!(await a.otherLedger?.())) throw e; });
      if (mark !== "") logEvent("warn", "self_pay_off_at_open", { tenant: a.tenantId });
      return "off";
    },
  };
}
