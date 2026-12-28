// A ledger as it was before 24 December 2026, when a payment was first weighed with the earlier ones to its payee
// (src/policy/fourEyes.ts approvedBeforeParts): for tests that the rule never judges an approval made before it.
import { jcs } from "@metalntwx/metal-pay/mandates";
import { verifyAuditChain } from "../../src/audit/log.js";
import type { DB } from "../../src/db/open.js";
import { sha256Hex } from "../../src/lib/terms.js";

/** The ledger as the code before the rule wrote it: no approval says that earlier payments were counted; the chain verifies. */
export function asBefore(db: DB): void {
  const guards = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_log'").all() as { name: string; sql: string }[];
  for (const g of guards) db.exec(`DROP TRIGGER ${g.name}`);
  let prev = "0".repeat(64);
  for (const r of db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string }[]) {
    const payload = JSON.parse(r.payload_json) as Record<string, unknown>;
    delete payload.earlier_payments_counted;
    const h = sha256Hex(prev + jcs({ seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, subject: r.subject, payload } as never));
    db.prepare("UPDATE audit_log SET payload_json = ?, prev_hash = ?, row_hash = ? WHERE seq = ?").run(jcs(payload as never), prev, h, r.seq);
    prev = h;
  }
  for (const g of guards) db.exec(g.sql);
  if (!verifyAuditChain(db).ok) throw new Error("the rewritten chain does not verify");
}
