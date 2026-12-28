// The fingerprint of the company's payout key, kept outside its engine (24 Dec 2026; docs/ops/backup-and-restore.md).
// The request id a bank sees comes from the ledger's own company_key and the bill (src/payouts/requestId.ts): "never pay
// twice" after a restore leans on that key being the same one. An engine that comes back with another key (an empty
// store, another company's copy, a rebuild from an export) derives other ids for the same bills, so neither Airwallex nor
// the register of files (./filedPayouts.ts) recognises one already paid. So D1 keeps SHA-256 of the key, and an engine
// whose key has another one plans, files and sends nothing, on either route, until a person has compared its ledger with
// the bank and accepted the new key (docs/runbook.md, "An engine that came back with another key").
//
// A company with no fingerprint yet (made before this, or its row went back with a restore of D1) gets one when nothing
// it ever paid is on record, or when this ledger is the one that paid: its audit log starts as the copy in D1 does, or it
// holds one of the request ids kept there. Otherwise it is refused, never learned. A read that fails is a no. That proof
// must come from before: an engine not accepted writes neither its files (./filedPayouts.ts) nor its audit rows (the read
// model's feed) to D1 (acceptedOnly), or its second look would find its own rows there and take them for this company's.
// Nor does it file documents in the company's archive (./vaultR2.ts): they may be another company's.
import { createHash } from "node:crypto";
import type { DB } from "../../../src/db/open.js";
import { companyKey } from "../../../src/payouts/requestId.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { logEvent } from "../log.js";
import { PILOT_KINDS, SPEND_TABLE } from "../pilot.js";
import { recordFinding } from "../securityLog.js";
import type { Sql } from "../store.js";
import { raisesEvents } from "./events.js";
import { FILED_TABLE } from "./filedPayouts.js";

export const KEY_PRINTS_TABLE = "CREATE TABLE IF NOT EXISTS engine_key_prints (tenant_id TEXT PRIMARY KEY, print TEXT NOT NULL, kept_at TEXT NOT NULL)";
export const OTHER_KEY_WORDS = "this company's engine came back with another company key, so Purser cannot tell which bills it already paid. Nothing is planned or paid until a person has compared the records with the bank and Purser has accepted the new key";
export const KEY_UNREAD_WORDS = "Purser could not check that this company's engine still has its own key. Nothing is planned or paid until it can; try again in a few minutes";

/** What a person writes in place of the fingerprint once they have compared the ledger with the bank: the next look keeps this engine's key, once. */
export const KEY_COMPARED = "compared";

/** What is kept of the key: a hash of 32 random bytes, which gives nothing of them away. */
export const keyPrint = (db: DB): string => createHash("sha256").update(`purser/company-key-print/v1\n${companyKey(db)}`).digest("hex");

/** Whether something this company paid is on record in D1, and whether this ledger is the one that paid it. */
async function paidBefore(db: DB, sql: Sql, tenantId: string): Promise<{ any: boolean; here: boolean }> {
  await sql.exec(FILED_TABLE);
  await sql.exec(SPEND_TABLE);
  const filed = await sql.all<{ id: string }>("SELECT request_id AS id FROM filed_payouts WHERE tenant_id = ? LIMIT 500", [tenantId]);
  const sent = await sql.all<{ key: string }>(`SELECT key FROM awx_act_spend WHERE tenant = ? AND kind IN (${PILOT_KINDS.map(() => "?").join(", ")}) LIMIT 500`, [tenantId, ...PILOT_KINDS]);
  const ids = [...filed.map((r) => r.id), ...sent.map((r) => r.key.slice(tenantId.length + 1))];
  const paid = await sql.first("SELECT 1 AS one FROM payments WHERE tenant_id = ? LIMIT 1", [tenantId]);
  if (!ids.length && !paid) return { any: false, here: false };
  const first = await sql.first<{ seq: number; row_hash: string }>("SELECT seq, row_hash FROM audit_rows WHERE tenant_id = ? ORDER BY seq LIMIT 1", [tenantId]);
  const mine = first ? db.prepare("SELECT row_hash FROM audit_log WHERE seq = ?").get(first.seq) as { row_hash: string } | undefined : undefined;
  if (first && mine?.row_hash === first.row_hash) return { any: true, here: true };
  const known = db.prepare("SELECT 1 FROM transfers WHERE request_id = ?");
  return { any: true, here: ids.some((id) => !!known.get(id)) };
}

/** Asked before an engine writes its files, its read model or its archive under the company's name: throws, in the same words, unless its key is accepted. */
export const acceptedOnly = (otherLedger: () => Promise<string | null>) => async (): Promise<void> => {
  const why = await otherLedger();
  if (why) throw new Error(why);
};

/**
 * Why this engine may not plan or pay as far as its key goes, or null. Asked when it opens (so a new company's
 * fingerprint is kept from the start), before every plan and payment, and after every action before anything is written
 * for the company (../keylog/setup.ts); never throws. Once it said yes it reads one row: the table is made once per open,
 * and again after a read that failed.
 */
export function companyKeyKept(o: { db: DB; sql: Sql; tenantId: string; now?: () => Date }): () => Promise<string | null> {
  let told = false, made = false;
  // A finding that stands (28 Dec 2026): it rings when it first appears and once a day after, not each time the engine opens
  // (the demo company, which nobody can use on the live site, rang 99 times in a day). The refusal itself is every time.
  const refuse = async (why: "another_key" | "not_the_ledger_that_paid", print: string): Promise<string> => {
    if (told) return OTHER_KEY_WORDS;
    told = true;
    logEvent("error", "engine_key_changed", { tenant: o.tenantId, why });
    if (!raisesEvents(o.tenantId)) return OTHER_KEY_WORDS; // the demo's and a visitor's made-up companies: nobody's money
    try { await recordFinding(o.sql, { tenant: o.tenantId, what: "engine_key_changed", key: { why, print },
      event: { kind: "integrity.alarm", tenant: o.tenantId, actor: "purser", detail: { what: "engine_key_changed", why } } }, (o.now ?? (() => new Date()))(), alarmRules(undefined)); } catch { /* it pays nothing all the same */ }
    return OTHER_KEY_WORDS;
  };
  const row = () => o.sql.first<{ print: string }>("SELECT print FROM engine_key_prints WHERE tenant_id = ?", [o.tenantId]);
  return async () => {
    try {
      const mine = keyPrint(o.db);
      if (!made) await o.sql.exec(KEY_PRINTS_TABLE);
      made = true;
      let kept = await row();
      if (!kept) {
        const before = await paidBefore(o.db, o.sql, o.tenantId);
        if (before.any && !before.here) return await refuse("not_the_ledger_that_paid", mine);
        await o.sql.run("INSERT INTO engine_key_prints (tenant_id, print, kept_at) VALUES (?, ?, ?) ON CONFLICT(tenant_id) DO NOTHING", [o.tenantId, mine, (o.now ?? (() => new Date()))().toISOString()]);
        kept = await row();
      }
      if (kept?.print === KEY_COMPARED) {
        await o.sql.run("UPDATE engine_key_prints SET print = ?, kept_at = ? WHERE tenant_id = ? AND print = ?", [mine, (o.now ?? (() => new Date()))().toISOString(), o.tenantId, KEY_COMPARED]);
        logEvent("warn", "engine_key_accepted", { tenant: o.tenantId });
        kept = await row();
      }
      return kept?.print === mine ? null : await refuse("another_key", mine);
    } catch (e) {
      made = false;
      logEvent("error", "engine_key_unread", { tenant: o.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
      return KEY_UNREAD_WORDS;
    }
  };
}
