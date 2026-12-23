// Claude refuses because of the key or the bill (22 Dec 2026): every company uses the owner's one Claude account, so one
// revoked key or unpaid bill stops Claude for all of them at once, and each Worker isolate saw only its own failures.
// One row a service here, for every isolate: since when and why, never a key, a company or a word of the provider's
// answer. src/lib/aiChain.ts decides what a refusal is and tells it (`told`); GET /v1/health reads the row, and the
// uptime monitor turns it into one alarm (src/ops/uptime.ts, target "claude"). A call that works again closes the row,
// whichever isolate made it.
//
// A refusal over the balance can also come as a plain 400 with only a sentence, which nothing here reads: it is counted.
// REQUESTS of them in a row, about at least two different invoices or requests, with no call that worked between them,
// open the row as `requests`. One bad invoice, however often it is tried, is that invoice's fault and opens nothing.
// A company that switched Claude off sends no call, so it never opens one.
import { createHash } from "node:crypto";
import { refusalWords, type AiFetchOptions, type AiHop, type AiOutageWhy, type AiRefusal, type AiRefuses } from "../../src/lib/aiChain.js";
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

export const AI_OUTAGE_SCHEMA = "CREATE TABLE IF NOT EXISTS ai_outages (hop TEXT PRIMARY KEY, why TEXT NOT NULL CHECK (why IN ('key', 'bill', 'requests')), since TEXT NOT NULL, last_at TEXT NOT NULL, cleared_at TEXT)";
/** The plain 400s in a row since the last call that worked: how many, a hash of what the first was about, whether another differed. */
export const AI_BAD_REQUESTS_SCHEMA = "CREATE TABLE IF NOT EXISTS ai_bad_requests (hop TEXT PRIMARY KEY, n INTEGER NOT NULL, about_sha256 TEXT NOT NULL, different INTEGER NOT NULL)";
const table = oncePerDb([AI_OUTAGE_SCHEMA, AI_BAD_REQUESTS_SCHEMA]);
export const REQUESTS = 3;

export type AiOutage = AiRefuses;

/** What refuses now. A row that cannot be read is no refusal: the health answer says the database is down by itself. */
export async function aiOutages(sql: Sql): Promise<AiOutage[]> {
  try {
    await table(sql);
    const rows = await sql.all<{ hop: AiHop; why: AiOutageWhy; since: string }>("SELECT hop, why, since FROM ai_outages WHERE cleared_at IS NULL ORDER BY hop");
    return rows.map((r) => ({ hop: r.hop, why: r.why, since: r.since, words: refusalWords(r.hop, r.why) }));
  } catch { return []; }
}

/** At most one write a minute a service while nothing changes, from each isolate. */
const AGAIN_MS = 60_000;

/** The chain's `told`: opens the row at the first refusal, keeps it while refusals go on, closes it when a call works. */
export function aiTeller(sql: Sql, o: { now?: () => number; log?: typeof logEvent } = {}): NonNullable<AiFetchOptions["told"]> {
  const now = o.now ?? Date.now, log = o.log ?? logEvent;
  const last = new Map<AiHop, { refused: AiRefusal | null; at: number }>();
  const open = async (hop: AiHop, why: AiOutageWhy, iso: string): Promise<void> => {
    const was = await sql.first<{ why: string }>("SELECT why FROM ai_outages WHERE hop = ? AND cleared_at IS NULL", [hop]);
    // A plain 400 never takes the place of a reason that is known.
    if (why === "requests" && was) return;
    await sql.run(`INSERT INTO ai_outages (hop, why, since, last_at, cleared_at) VALUES (?, ?, ?, ?, NULL)
      ON CONFLICT(hop) DO UPDATE SET since = CASE WHEN ai_outages.cleared_at IS NULL THEN ai_outages.since ELSE excluded.since END, why = excluded.why, last_at = excluded.last_at, cleared_at = NULL`, [hop, why, iso, iso]);
    if (was?.why !== why) log("error", "ai.refuses", { hop, why });
  };
  return async (e) => {
    const { hop, refused } = e;
    const at = now(), was = last.get(hop);
    await table(sql);
    if (refused === "request") {
      const sha = createHash("sha256").update(`purser/ai-bad-request/v1\0${e.about}`).digest("hex");
      await sql.run(`INSERT INTO ai_bad_requests (hop, n, about_sha256, different) VALUES (?, 1, ?, 0)
        ON CONFLICT(hop) DO UPDATE SET n = n + 1, different = CASE WHEN ai_bad_requests.about_sha256 <> excluded.about_sha256 THEN 1 ELSE ai_bad_requests.different END`, [hop, sha]);
      const c = await sql.first<{ n: number; different: number }>("SELECT n, different FROM ai_bad_requests WHERE hop = ?", [hop]);
      if (!c || c.n < REQUESTS || !c.different) return;
      await open(hop, "requests", new Date(at).toISOString());
      last.delete(hop);
      return;
    }
    // Every call that works ends the count, also within the minute: what follows must be in a row again.
    if (refused === null) await sql.run("DELETE FROM ai_bad_requests WHERE hop = ?", [hop]);
    // While nothing changes a refusal is written once a minute; the first call that works always closes the row.
    if (refused !== null && was && was.refused === refused && at - was.at < AGAIN_MS) return;
    const iso = new Date(at).toISOString();
    if (refused === null) {
      const closed = await sql.run("UPDATE ai_outages SET cleared_at = ? WHERE hop = ? AND cleared_at IS NULL", [iso, hop]);
      if (closed.changes) log("info", "ai.answers_again", { hop });
    } else {
      await open(hop, refused, iso);
    }
    last.set(hop, { refused, at });
  };
}
