// The FIDO Metadata Service on a schedule (P08-007, 25 Dec 2026): the runner fetches the BLOB and the revocation lists
// of its signing chain once a day and applies them (./pqSecurityKeyLeg.ts refreshMds), so a key model that is reported
// revoked or compromised stops for new approvals within a day, and the owner is told at once.
//
//   what is asked   https://mds3.fidoalliance.org/ (a public file; nothing about the company is sent; it sends its reader
//                   on to https://mds.fidoalliance.org/), then the CRL
//                   each certificate of the BLOB's chain names. The chain and the signature are checked to the pinned
//                   root BEFORE those addresses are read, and only GlobalSign's CRL host is asked
//                   (https://crl.globalsign.com/; the certificates name it over HTTP, it serves the same files over both).
//   when            daily, and only while a key in use names a model (an AAGUID): otherwise there is nothing to check.
//                   After a failure it asks again within hours, never in a loop.
//   late            a feed that cannot be reached, is past its next update, or does not verify changes nothing: every
//                   key keeps approving as before and the models already stopped stay stopped. Never a lock-out. After
//                   LATE_DAYS without a good answer /health says so (./modelStatus.ts feedAlerts) and the owner is told once.
//
// Everything outside is handed in (fetch, clock, roots, the owner's channels), so test/mds-feed.test.ts runs it whole.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import type { OwnerNotice, OwnerNotify } from "../ops/alarmNotice.js";
import type { FetchLike } from "../ops/syntheticChecks.js";
import { verifyMdsBlob } from "./mds.js";
import { crlFetchUrl, MDS_CRL_HOST, MDS_URL } from "./mdsWhere.js";
import { ensureFeed, feedLate, feedState, namesAModel, untold, type FeedState } from "./modelStatus.js";
import { refreshMds, type MdsRefresh } from "./pqSecurityKeyLeg.js";

export { crlFetchUrl, MDS_CRL_HOST, MDS_URL };
export const MDS_EVERY_MS = 24 * 3_600_000;
/** The pause after a failed try: an hour, then two, four, at most eight. */
const retryMs = (failures: number): number => Math.min(8, 2 ** Math.max(0, failures - 1)) * 3_600_000;
const BLOB_MAX = 48 * 1024 * 1024, CRL_MAX = 8 * 1024 * 1024, TIMEOUT_MS = 120_000;
/** Whether the feed is to be asked now. */
export function feedDue(db: DB, now: Date): boolean {
  if (!namesAModel(db)) return false;
  const s = feedState(db);
  if (!s) return true;
  const since = now.getTime() - Date.parse(s.last_try);
  // A last try in the future: the clock was put back since. Asked now, or it would wait until then.
  return since < 0 || since >= (s.failures ? retryMs(s.failures) : MDS_EVERY_MS);
}

async function read(fetchFn: FetchLike, url: string, max: number): Promise<Uint8Array> {
  const host = new URL(url).host;
  const res = await fetchFn(url, { method: "GET", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok || !res.body) { await res.body?.cancel().catch(() => undefined); throw new Error(`${host} answered ${res.status}`); }
  const parts: Uint8Array[] = [];
  let n = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel().catch(() => undefined); throw new Error(`${host} sent more than ${max} bytes`); }
    parts.push(value);
  }
  return new Uint8Array(Buffer.concat(parts));
}

export interface FeedDeps { fetchFn: FetchLike; now: Date; roots?: readonly string[]; crlHost?: string }

/** Fetches the BLOB and its chain's CRLs. The chain and signature are verified before any address in them is asked. */
export async function fetchMds(d: FeedDeps): Promise<{ jws: string; crls: Uint8Array[] }> {
  const jws = Buffer.from(await read(d.fetchFn, MDS_URL, BLOB_MAX)).toString("utf8");
  const blob = verifyMdsBlob(jws, { now: d.now, ...(d.roots ? { roots: d.roots } : {}) });
  const crls: Uint8Array[] = [];
  for (const [i, uris] of (blob.crlUris ?? []).entries()) {
    if (!uris[0]) throw new Error(`certificate ${i} of the BLOB's signing chain names no revocation list`);
    crls.push(await read(d.fetchFn, crlFetchUrl(uris[0], d.crlHost), CRL_MAX));
  }
  return { jws, crls };
}

/** What the owner reads when keys of theirs stopped. */
export function stoppedNotice(r: { no: number; names: string[] }): OwnerNotice {
  return {
    key: `mds:${r.no}:stopped`, kind: "alert", subject: "Purser: an approval key was stopped, its maker's model is reported unsafe",
    text: [`The FIDO Alliance reports this kind of key as unsafe (list no ${r.no}). It approves nothing new from now on: ${r.names.join("; ")}.`,
      "What was approved before stands. Approve with another key, or add a new one (npm run passkey); npm run mds:refresh shows the current list."].join("\n"),
  };
}
const lateNotice = (s: FeedState): OwnerNotice => ({
  key: `mds:late:${s.last_ok ?? s.first_try}`, kind: "alert", subject: "Purser: the list of unsafe security keys could not be renewed",
  text: `The FIDO Alliance's list was last read well ${s.last_ok ? `on ${s.last_ok}` : "never"}. Every key keeps working; a key model reported unsafe since then would not be stopped. Last error: ${s.error ?? "none"}. Try npm run mds:refresh.`,
});

/** Sends one notice and audits which channels took it (never a URL). Never throws. Whether it is done: a channel took it, or none is set (/health says it). */
async function tell(db: DB, notify: OwnerNotify, n: OwnerNotice, now: Date): Promise<boolean> {
  let delivered: { channel: string; ok: boolean }[] = [], note: string | null = null;
  try { delivered = (await notify(n, now)).map((x) => ({ channel: x.channel, ok: x.ok })); } catch (e) { note = `could not send (${(e as Error)?.name ?? "Error"})`; }
  audit(db, "system", "mds.owner_told", null, { notice: n.key, delivered, note: note ?? (delivered.length ? null : "no alert channel is set; /health says it") }, now);
  return note === null && (!delivered.length || delivered.some((x) => x.ok));
}

/** Tells the owner of keys that stopped, until a channel took it: again an hour after a try that failed, also after a restart. */
async function tellStopped(db: DB, notify: OwnerNotify | undefined, now: Date): Promise<void> {
  const s = notify ? feedState(db) : null;
  if (!notify || !s?.untold) return;
  const since = s.told_try === null ? Infinity : now.getTime() - Date.parse(s.told_try);
  if (since >= 0 && since < 3_600_000) return;
  db.prepare("UPDATE mds_feed SET told_try = ? WHERE id = 1").run(now.toISOString());
  if (await tell(db, notify, stoppedNotice(untold(db)!), now)) db.prepare("UPDATE mds_feed SET untold = NULL, told_try = NULL WHERE id = 1 AND untold = ?").run(s.untold);
}

export type FeedOutcome = { ran: false } | { ran: true; ok: true; applied: MdsRefresh } | { ran: true; ok: false; error: string };

/** One look at the feed: nothing while it is not due (unless `force`); never throws; a failure changes no key. */
export async function mdsFeedTick(db: DB, d: FeedDeps & { notify?: OwnerNotify; force?: boolean }): Promise<FeedOutcome> {
  if (!d.force && !feedDue(db, d.now)) { await tellStopped(db, d.notify, d.now); return { ran: false }; }
  ensureFeed(db);
  const at = d.now.toISOString();
  // Written before the fetch: a process that dies in it does not ask again in a loop.
  db.prepare(`INSERT INTO mds_feed (id, first_try, last_try, last_ok, failures, error, next_update, told_late) VALUES (1, ?, ?, NULL, 1, 'not finished', NULL, NULL)
    ON CONFLICT (id) DO UPDATE SET last_try = excluded.last_try, failures = mds_feed.failures + 1, error = 'not finished'`).run(at, at);
  try {
    const got = await fetchMds(d);
    const applied = refreshMds(db, { ...got, now: d.now, ...(d.roots ? { roots: d.roots } : {}) });
    await tellStopped(db, d.notify, d.now);
    return { ran: true, ok: true, applied };
  } catch (e) {
    const error = String((e as Error)?.message ?? e).slice(0, 300);
    db.prepare("UPDATE mds_feed SET error = ? WHERE id = 1").run(error);
    const s = feedState(db)!;
    await tellStopped(db, d.notify, d.now);
    if (d.notify && feedLate(s, d.now) && !s.told_late && await tell(db, d.notify, lateNotice(s), d.now)) db.prepare("UPDATE mds_feed SET told_late = ? WHERE id = 1").run(at);
    return { ran: true, ok: false, error };
  }
}
