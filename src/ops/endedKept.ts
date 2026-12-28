// What was ended on a company's own runner, kept outside its ledger (P07-023, 25 Dec 2026): an older copy of the ledger
// put back in place (a backup, a snapshot of the machine) still holds a removed passkey, a revoked agent, a replaced
// agent key and a payment that was taken back as they were, and knows nothing of a bill a person refused later. Each is written to a file beside the runner's keys, once the
// ledger ended it, and read when the runner starts, before anything runs: what the file says is over is ended again in
// that ledger. The file is not in the ledger's backup, and it only grows.
//
// By ledger (the hash of its first audit row, the same in every copy of it), so another world's ledger beside the same keys
// is left alone; ids, hashes and times, never a key. A file that does not read stops the start: without it nobody can
// say who was removed. A machine lost with its keys folder: with Purser Cloud connected the same lines are kept there and
// read back on the new machine (src/cloudsync/ended.ts). Not covered: what a runner that never ran again after the
// removal had not written yet. In Purser Cloud the same is kept in D1 (cloud/src/keylog/revocations.ts,
// cloud/src/engine/approvalsKept.ts).
import { appendFileSync, existsSync, readFileSync, truncateSync } from "node:fs";
import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { ENDED_KINDS, type EndedKind } from "../lib/endedLine.js";
import { revokeLegRow } from "../passkey/pqLegRevoke.js";
import { principal } from "../policy/principals.js";
import { refusedBills, refusedElsewhere } from "../policy/refusedBefore.js";
import { sendBackEnded, signedAndEnded } from "../policy/sendBack.js";

export const ENDED_FILE = "ended-access.jsonl";
type Kind = EndedKind;
const Line = z.object({ v: z.literal(1), ledger: z.string().regex(/^[0-9a-f]{64}$/), kind: z.enum(ENDED_KINDS), ref: z.string().min(1).max(400), at: z.string().max(40) }).strict();

const has = (db: DB, t: string) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t) !== undefined;
const col = (db: DB, table: string, sql: string): string[] => (has(db, table) ? (db.prepare(sql).all() as { r: string }[]).map((x) => x.r) : []);
/** Which ledger this is: the hash of its first audit row, the same in every copy of it. */
export const endedLedger = (db: DB): string | null => (db.prepare("SELECT row_hash FROM audit_log WHERE seq = 1").get() as { row_hash: string } | undefined)?.row_hash ?? null;

/** What this ledger holds as over, by kind. For an agent's key, the number of the one in use: every lower one is over. */
function endedIn(db: DB): { kind: Kind; ref: string }[] {
  const of = (kind: Kind, refs: string[]) => refs.map((ref) => ({ kind, ref }));
  return [
    ...of("passkey", col(db, "passkeys", "SELECT credential_id AS r FROM passkeys WHERE status = 'REVOKED'")),
    ...of("security_key", col(db, "security_keys", "SELECT credential_id AS r FROM security_keys WHERE status = 'REVOKED'")),
    ...of("pq_leg", col(db, "pq_legs", "SELECT credential_id AS r FROM pq_legs WHERE status = 'REVOKED'")),
    ...of("agent", col(db, "principals", "SELECT principal_id AS r FROM principals WHERE status = 'REVOKED'")),
    ...of("agent_key", col(db, "principals", "SELECT principal_id || ' ' || key_version AS r FROM principals WHERE key_sha256 IS NOT NULL AND key_version > 0")),
    ...of("agent_token", col(db, "agent_tokens", "SELECT token_id AS r FROM agent_tokens WHERE status = 'revoked'")),
    ...of("approval", signedAndEnded(db)),
    ...of("bill", refusedBills(db)),
  ];
}

/** Ends one thing again in an older copy; false when that copy does not hold it, or holds it as over. */
function endAgain(db: DB, kind: Kind, ref: string, now: Date): boolean {
  const why = "ended before this ledger was put back from an earlier copy";
  const set = (table: string, sql: string, ...v: string[]) => has(db, table) && db.prepare(sql).run(...v).changes === 1;
  if (kind === "passkey" || kind === "security_key") {
    const table = kind === "passkey" ? "passkeys" : "security_keys";
    if (!set(table, `UPDATE ${table} SET status = 'REVOKED' WHERE credential_id = ? AND status = 'ACTIVE'`, ref)) return false;
    audit(db, "system", "passkey.revoked", ref, { reason: why, mode: "restore", ...(kind === "security_key" ? { kind } : {}) }, now);
    return true;
  }
  if (kind === "pq_leg") {
    if (!has(db, "pq_legs") || (db.prepare("SELECT status FROM pq_legs WHERE credential_id = ?").get(ref) as { status: string } | undefined)?.status !== "ACTIVE") return false;
    revokeLegRow(db, ref, "recovery", now, { by: "ended before a restore", audited: { actor: "system", payload: { reason: why, mode: "restore" } } });
    return true;
  }
  if (kind === "agent") {
    // An agent the copy does not know yet is made on its first use, active: it is made here, and ended.
    principal(db, ref, now);
    if (!set("principals", "UPDATE principals SET status = 'REVOKED', reason = ?, updated_at = ? WHERE principal_id = ? AND status = 'ACTIVE'", why, now.toISOString(), ref)) return false;
    audit(db, "system", "principal.revoked", ref, { by: "purser", reason: why }, now);
    return true;
  }
  if (kind === "agent_key") {
    // The key in this copy was replaced since, perhaps because it leaked: the agent has none that works until a person makes a new one.
    const at = ref.lastIndexOf(" "), id = ref.slice(0, at), version = Number(ref.slice(at + 1));
    if (has(db, "principals")) principal(db, id, now);
    if (!Number.isSafeInteger(version) || !has(db, "principals") || db.prepare("UPDATE principals SET key_sha256 = ?, key_version = ?, updated_at = ? WHERE principal_id = ? AND key_version < ?").run("0".repeat(64), version, now.toISOString(), id, version).changes !== 1) return false;
    audit(db, "system", "principal.key_ended", id, { reason: why, next: "npm run principals -- rotate gives the agent a new key" }, now);
    return true;
  }
  if (kind === "agent_token") {
    if (!set("agent_tokens", "UPDATE agent_tokens SET status = 'revoked', revoked_at = ?, revoked_why = ? WHERE token_id = ? AND status = 'active'", now.toISOString(), why, ref)) return false;
    audit(db, "system", "agent_token.revoked", null, { token_id: ref, why, by: "purser" }, now);
    return true;
  }
  if (kind === "bill") return refusedElsewhere(db, [ref], now) > 0;
  return sendBackEnded(db, new Set([ref]), `${why}; a new proposal and a new signature are needed`, now).length > 0;
}

/** Every line of the file. A line cut off by a crash while it was written is taken out; anything else that does not read throws. */
export function readEnded(path: string): z.infer<typeof Line>[] {
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  const lines = text.split("\n"), last = lines.pop();
  if (last) {
    let whole = true;
    try { JSON.parse(last); } catch { whole = false; }
    if (whole) { lines.push(last); appendFileSync(path, "\n"); } else truncateSync(path, Buffer.byteLength(text) - Buffer.byteLength(last));
  }
  return lines.filter(Boolean).map((l, i) => {
    const p = ((): ReturnType<typeof Line.safeParse> | null => { try { return Line.safeParse(JSON.parse(l)); } catch { return null; } })();
    if (!p?.success) throw new Error(`${path} does not read (line ${i + 1}): it says who and what was removed from this runner. Put back a whole copy of it before the runner starts`);
    return p.data;
  });
}

export class EndedKept {
  private readonly known = new Set<string>();
  private seq = -1;

  constructor(private readonly db: DB, private readonly path: string) {}

  /** When the runner starts, before anything runs: the file applied to this ledger. Answers what was live again and is over now. */
  open(now = new Date()): { kind: Kind; ref: string }[] {
    const ledger = endedLedger(this.db), again: { kind: Kind; ref: string }[] = [];
    const kept = readEnded(this.path).filter((l) => l.ledger === ledger);
    this.db.transaction(() => {
      for (const l of kept) {
        this.known.add(`${l.kind} ${l.ref}`);
        if (endAgain(this.db, l.kind, l.ref, now)) again.push({ kind: l.kind, ref: l.ref });
      }
    }).immediate();
    this.keep(now);
    return again;
  }

  /** After anything changed: what the ledger ended since is in the file. Throws when it cannot be written. */
  keep(now = new Date()): number {
    const ledger = endedLedger(this.db), seq = (this.db.prepare("SELECT MAX(seq) AS s FROM audit_log").get() as { s: number | null }).s ?? 0;
    if (ledger === null || seq === this.seq) return 0;
    const fresh = endedIn(this.db).filter((o) => !this.known.has(`${o.kind} ${o.ref}`));
    if (fresh.length) appendFileSync(this.path, fresh.map((o) => `${JSON.stringify({ v: 1, ledger, ...o, at: now.toISOString() })}\n`).join(""), { mode: 0o600, flush: true });
    for (const o of fresh) this.known.add(`${o.kind} ${o.ref}`);
    this.seq = seq;
    return fresh.length;
  }
}
