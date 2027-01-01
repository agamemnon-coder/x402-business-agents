// What went out, kept outside the company's engine: a restore of the engine (point-in-time recovery of its Durable Object)
// must not call a payment "not started" that Airwallex may have paid, nor one whose file for the own bank was made.
// D1 is not restored with it: awx_act_spend (./awxGuard.ts, written right before each create) and filed_payouts
// (./filedPayouts.ts). Read when the engine opens, before it acts, as the stops are (./stopsKept.ts). A D1 that cannot be
// read fails the open. Nothing is sent, and the simulated bank needs none of this: its state is restored with the engine.
import type { DB } from "../../../src/db/open.js";
import { alarmRules } from "../../../src/lib/securityEvents.js";
import { FILED_WORDS, SENT_WORDS } from "../../../src/payouts/outside.js";
import { keepSent, noteOutBefore, paymentsWithoutPayout } from "../../../src/payouts/sentBeforeRestore.js";
import { BANK_FILE_KIND } from "../../../src/payouts/bankFile.js";
import { recordBlocked } from "../../../src/policy/blocked.js";
import { logEvent } from "../log.js";
import { recordSecurityEvent } from "../securityLog.js";
import type { Sql } from "../store.js";
import { filedRegister } from "./filedPayouts.js";

/** D1 takes at most 100 bound values in one statement. */
const CHUNK = 50;

/** `atAirwallex`: notes that a request id is Airwallex's, as the restored routes may have forgotten it with the rest. */
export async function reapplyKeptPayouts(a: { db: DB; sql: Sql; tenantId: string; atAirwallex: (requestId: string) => void; now?: () => Date }): Promise<string[]> {
  const open = paymentsWithoutPayout(a.db);
  if (!open.length) return [];
  const reg = filedRegister(a.sql, a.tenantId), sent = new Set<string>(), batched = new Set<string>(), filed = new Map<string, { terms: string; made: boolean }>();
  for (let i = 0; i < open.length; i += CHUNK) {
    const ids = open.slice(i, i + CHUNK).map((p) => p.request_id);
    for (const id of await reg.sentToAirwallex(ids)) sent.add(id);
    for (const id of await reg.sentInBatch(ids)) batched.add(id);
    for (const f of await reg.filed(ids)) filed.set(f.request_id, { terms: f.terms_sha256, made: f.made_at !== null });
  }
  const now = (a.now ?? (() => new Date()))();
  // A file for the own bank: the payment is stopped now, not only when somebody tries it. Its own unfinished file may be finished. One that waits
  // for a signature has nothing to stop yet, and says that it may have been paid.
  for (const p of open) {
    const f = filed.get(p.request_id), inFile = !!f && (f.made || f.terms !== p.terms_sha256), byFile = p.kind === BANK_FILE_KIND;
    if (p.status === "PENDING_APPROVAL" && (inFile || byFile && sent.has(p.request_id))) noteOutBefore(a.db, p, inFile ? "own_bank_file" : "airwallex", now);
    else if (inFile && p.status === "APPROVED") recordBlocked(a.db, p.proposal_id, FILED_WORDS, now, "filed_at_own_bank");
    else if (sent.has(p.request_id) && byFile) recordBlocked(a.db, p.proposal_id, SENT_WORDS, now, "paid_before_restore");
  }
  // A file is no transfer to look up: a bill already sent to Airwallex only stops it (above).
  const out = open.filter((p) => sent.has(p.request_id) && p.kind !== BANK_FILE_KIND).map((p) => ({ ...p, in_batch: batched.has(p.request_id) }));
  for (const p of out) a.atAirwallex(p.request_id);
  const kept = keepSent(a.db, out, now);
  if (kept.length) {
    logEvent("warn", "payouts_kept", { tenant: a.tenantId, payments: kept.length });
    try { await recordSecurityEvent(a.sql, { kind: "integrity.alarm", tenant: a.tenantId, actor: "purser", detail: { what: "payouts_kept", detail: "the engine was restored to a point before payments went to the bank; they are looked up there" } }, now, alarmRules(undefined)); } catch { /* the rows stand */ }
  }
  return kept;
}
