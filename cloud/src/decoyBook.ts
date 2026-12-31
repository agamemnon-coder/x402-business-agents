// Purser Cloud's side of the decoys (../../src/decoys/door.ts): the count, in the counters that every rate limit here is kept
// in (rate_hits), and one row in the security log for a network in an hour: which path it asked first and how many pages it
// was given. Written after the answer, for the first page of an address in an hour and then each ten, so a page itself
// waits for no database. A login phrase from a page that is tried is a row too. No alarm comes of either, and no push: anybody can
// fetch a page and try what is in it, and what a stranger can set off at will is for the log alone (./alarmPush.ts).
import type { Book, Decoys } from "../../src/decoys/door.js";
import { linesOf, TRIED_A_DAY } from "../../src/decoys/hours.js";
import { truncatedIp, windowStart } from "../../src/lib/securityEvents.js";
import { bump } from "./auth.js";
import { logEvent } from "./log.js";
import { recordSecurityEvent } from "./securityLog.js";
import type { Sql } from "./store.js";

const HOUR_SEC = 3600, DAY_SEC = 86_400;
/** "decoy:<network> <path>" by the hour, until it is told; "decoy-day:<counter>" and "decoy-day:all" by the day. */
const HOURLY = "decoy:", DAILY = "decoy-day:", TRIED = "decoy-tried:";

export const decoyBook = (sql: Sql, ready: (sql: Sql) => Promise<void>): Book => async (g) => {
  await ready(sql);
  const day = windowStart(g.at, DAY_SEC);
  await bump(sql, `${HOURLY}${g.network} ${g.path}`, windowStart(g.at, HOUR_SEC), g.pages);
  return { address: await bump(sql, `${DAILY}${g.counter}`, day, g.pages), all: await bump(sql, `${DAILY}all`, day, g.pages) };
};

/** Writes the hours that are over into the security log, each once: the counters are taken out by the statement that reads them. */
export async function tellDecoys(sql: Sql, now: Date): Promise<{ rows: number; pages: number }> {
  const over = await sql.all<{ bucket: string; window_start: number; count: number }>("DELETE FROM rate_hits WHERE bucket >= ? AND bucket < 'decoy;' AND window_start < ? RETURNING bucket, window_start, count", [HOURLY, windowStart(now, HOUR_SEC)]);
  const lines = linesOf(over.map((r) => ({ counter: r.bucket.slice(HOURLY.length), startSec: r.window_start, pages: r.count })));
  for (const l of lines) await recordSecurityEvent(sql, { kind: "decoy.followed", ip: l.network, route: "decoy", detail: l.detail }, now);
  return { rows: lines.length, pages: lines.reduce((n, l) => n + l.pages, 0) };
}

/** A request that tries a phrase from a page: a row beside whatever else is noted of that request, so a phrase sent along hides nothing. One
 * for a network in an hour and TRIED_A_DAY for everybody; not of the kinds whose used-up rows are an alarm (./securityLog.ts), for whoever read a page could set that off. */
export async function noteTried(sql: Sql, decoys: Decoys, req: Request, route: string, status: number, now: Date): Promise<void> {
  const phrase = await decoys.phraseIn(req), ip = req.headers.get("cf-connecting-ip");
  if (!phrase) return;
  try {
    if ((await bump(sql, `${TRIED}${truncatedIp(ip)}`, windowStart(now, HOUR_SEC), 1)) !== 1 || (await bump(sql, `${TRIED}all`, windowStart(now, DAY_SEC), 1)) > TRIED_A_DAY) return;
    await recordSecurityEvent(sql, { kind: "decoy.tried", ip, route, status, detail: { phrase_id: phrase } }, now);
  } catch (e) { logEvent("warn", "decoy_not_counted", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now); } // The request has its answer all the same.
}
