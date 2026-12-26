// X-PLAN-050: an agent whose access was taken away and that keeps trying leaves a trace. Every such try is refused where
// it always was; this writes down that it happened, in the audit log, so that the guard can say it (./detectors.ts).
//
// It cannot flood the log: per agent, reason and hour the first try is a row, and then only the 10th, the 100th and the
// 1,000th, each with how many there were. Tries under a key that belongs to nobody are counted as one, "unknown": a
// stranger who makes up a new name each time makes no new row each time. Nothing a caller sent is in a row.
//
// Called where an outside agent's call is refused (src/platform/mcpServer.ts) and where an agent's token is
// (src/policy/agentTokens.ts): for access that was taken back and for a key nobody knows. A pause, the emergency stop and
// a token whose time is over are no such try: an honest agent meets those, and must not be paused for it.
//
// Purser's own agents run by a clock and ask again each time, so for them one row a day says it (noteOwnRefusedTry, from
// src/policy/principals.ts authorize): the owners hear of it, and nothing is paused, for it is revoked already.
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";

export const REFUSED_TRY = "agent.refused_try";
/** Why it was refused: its access or key was taken back, or nobody knows the key. */
export type RefusedWhy = "revoked" | "unknown_key";
/** `hour`: an hour (UTC), or for one of Purser's own agents a day. */
const TABLE = "CREATE TABLE IF NOT EXISTS guard_refused_tries (agent TEXT NOT NULL, why TEXT NOT NULL, hour TEXT NOT NULL, tries INTEGER NOT NULL, PRIMARY KEY (agent, why, hour))";
const TOLD_AT: ReadonlySet<number> = new Set([1, 10, 100, 1_000]);

/** Counts one refused try; true when it became a row. Never throws for what was tried: a refusal must stay a refusal. */
export function noteRefusedTry(db: DB, t: { agent: string | null; why: RefusedWhy }, now: Date): boolean {
  const agent = t.why !== "unknown_key" && t.agent && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,79}$/.test(t.agent) ? t.agent : "unknown";
  const why: RefusedWhy = agent === "unknown" ? "unknown_key" : t.why, hour = now.toISOString().slice(0, 13);
  return db.transaction(() => {
    db.exec(TABLE);
    db.prepare("DELETE FROM guard_refused_tries WHERE hour < ?").run(new Date(now.getTime() - 48 * 3_600_000).toISOString().slice(0, 13));
    db.prepare("INSERT INTO guard_refused_tries (agent, why, hour, tries) VALUES (?, ?, ?, 1) ON CONFLICT(agent, why, hour) DO UPDATE SET tries = tries + 1").run(agent, why, hour);
    const { tries } = db.prepare("SELECT tries FROM guard_refused_tries WHERE agent = ? AND why = ? AND hour = ?").get(agent, why, hour) as { tries: number };
    if (!TOLD_AT.has(tries)) return false;
    audit(db, "system", REFUSED_TRY, agent, { agent, code: why, tries }, now);
    return true;
  })();
}

/** One of Purser's own agents tried after it was revoked: one row for each agent and day (UTC). Where nothing can be written, nothing is: the refusal is the caller's. */
export function noteOwnRefusedTry(db: DB, agent: string, now: Date): boolean {
  const day = now.toISOString().slice(0, 10);
  try {
    return db.transaction(() => {
      db.exec(TABLE);
      if (db.prepare("INSERT OR IGNORE INTO guard_refused_tries (agent, why, hour, tries) VALUES (?, 'revoked', ?, 1)").run(agent, day).changes === 0) return false;
      audit(db, "system", REFUSED_TRY, agent, { agent, code: "revoked", tries: 1 }, now);
      return true;
    })();
  } catch { return false; }
}
