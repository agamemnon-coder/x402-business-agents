// The look into every connected folder and mailbox, on the five-minute cron (../worker.ts): what is new since the folder
// was chosen is fetched and filed, each file once. A file from a folder goes the way of an upload and a message the way
// of an e-mail: the agreement gate, the pilot's count, the storage quota, the inbox's malware scan and every check
// (src/ap/inbox.ts). Its name and its content are data. Nothing at the provider is moved, changed or deleted.
//
// Once: a file is marked "taking" (bill_source_files) in the same statement that checks the connection still stands,
// before it is fetched; only what became of it closes the mark. A crash in between leaves "taking", the next look takes
// it up again, and the inbox's own check on the document's SHA-256 answers "duplicate" when it had been filed already.
//
// One file never stops the others (the review of 24 Dec). Its tries are counted before it is fetched, so one that ends
// the Worker each time is given up unread; a folder whose last look never ended is looked at alone, after all others;
// a file that fails waits its own time while the next one goes on. What nobody answered (the network, a 5xx, the engine
// away) is not the file's fault and is tried for days. A file given up is told to the owners once, who may try it again.
//
// A mail with several bills may stop halfway (24 Dec). What came in stays in and is named, what did not is brought again,
// and the row says how many of each (partWords in ./store.ts). It never says that nothing came in when something did.
//
// Mail is never "verified" here. What Purser trusts about a sender is the check of the server that received the mail
// for Purser (src/lib/mailAuth.ts). Over a provider's API only the message's own headers come back, Exchange writes
// Authentication-Results without naming the server that did, and a message can be put into a mailbox by an app or by
// moving a file, without having been received at all. So its invoices wait for a person (finding sender_unverified).

import { headersOf } from "../../../src/lib/mailAuth.js";
import { isMailSource } from "../../../src/lib/billOrigin.js";
import { scanUntrusted } from "../../../src/lib/fileScan.js";
import { invoiceLike } from "../../../src/workplace/fileTypes.js";
import { clean, WorkplaceError } from "../../../src/workplace/http.js";
import type { ListedFile, ReadCall } from "../../../src/workplace/listing.js";
import type { AlertProviders } from "../alerts.js";
import { bump } from "../auth.js";
import { sha256Hex } from "../crypto.js";
import type { EngineApi } from "../engine/api.js";
import { logEvent, redact } from "../log.js";
import type { Outbound } from "../monitor.js";
import { tellEveryOwner } from "../ownerNotice.js";
import { countIntake, dropIntake, holdIntake, PilotRefused, type IntakeFile } from "../pilot.js";
import { isGateRefusal, requireOwnInvoicesOpen } from "../pilotAgreement.js";
import { QuotaExceeded, reserveStorage, type StorageQuota } from "../storageQuota.js";
import type { Sql, SqlValue } from "../store.js";
import { TenantDb } from "../tenant.js";
import { SOURCES, type SourcesEnv } from "./providers.js";
import { fileId, idsOf, partWords, SourcesRefused, sourceRow, withToken, type Problem, type SourceRow } from "./store.js";

export interface LookEnv {
  sql: Sql; sources?: SourcesEnv; engine?: (tenantId: string) => EngineApi; storageQuota?: StorageQuota;
  outbound?: Outbound; alerts?: AlertProviders; retryDelayMs?: number;
  /** Counts the time a run takes (tests set it); the clock otherwise. */
  elapsed?: () => number;
  /** Shorter waits, for a test. */
  limits?: { lookMs: number; totalMs: number };
}

export const LOOK = {
  /** Folders one run looks into, how many at a time, and how long it starts new files. */
  sources: 20, together: 4, budgetMs: 60_000,
  /** Files one company's folder gets filed in one run, and how many it only refuses. */
  files: 5, refusals: 50,
  /** Tries before a file that fails by itself is given up, and tries nobody answered (with the waits below: over three days). */
  attempts: 5, misses: 20,
  /** What one folder may bring in a day: files, bytes, and files refused by their name alone. */
  perDay: { files: 500, bytes: 500 * 1024 * 1024, unread: 2000 },
  /** The longest one look and one whole run are waited for. */
  lookMs: 90_000, totalMs: 120_000,
  everyMs: 4 * 60_000, lockMs: 10 * 60_000, waitMs: 60 * 60_000, backoffMs: 5 * 60_000, backoffMaxMs: 6 * 60 * 60_000,
  /** The largest file; the largest message (it comes in as text, held several times over while it is read); above `large`, or of unknown size, one at a time. */
  maxBytes: 15 * 1024 * 1024, maxMailBytes: 10 * 1024 * 1024, large: 4 * 1024 * 1024,
} as const;
/** Answers that pass by themselves: too slow, a conflict, locked by another program, too early. */
const PASSING = new Set([408, 409, 423, 425]);
/** An e-mail's sender as the inbox is told it (never a pass, see above). */
export const SENDER_WORDS = "none (read from the mailbox over the provider's API: who sent it was not checked on arrival by Purser)";

/** Why this look stops; the files not reached wait for the next. */
class Stop extends Error { constructor(readonly problem: Problem | null) { super(problem ?? "gone"); } }

interface Taken { /** Bills that came in, a mail's each. */ taken: number; refused: number; more: boolean; /** Files Purser gave up on in this look. */ gaveUp: number; /** Of those, the ones some bills of which are in: how many bills are, and how many are not (null: not known). */ partly: { files: number; in: number; not: number | null }; /** What kept a file from coming in, though the folder itself answers. */ stuck: Problem | null }
/** One run's own: whether it must stop starting files, the signal that ends its calls, and the turn of the large files. */
interface Run { late(): boolean; signal: AbortSignal; alone<T>(work: () => Promise<T>): Promise<T> }

/** Waits for `work` at most `ms`. Late: it is left to end by itself, under its own lock. */
async function within<T>(ms: number, work: Promise<T>): Promise<T | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([work, new Promise<"late">((ok) => { timer = setTimeout(() => ok("late"), ms); })]); } finally { clearTimeout(timer); }
}

/** One run: the folders that are due, longest waiting first. One that fails is logged and keeps no other from its turn. */
export async function lookIntoSources(env: LookEnv, now: Date): Promise<{ looked: number; taken: number; refused: number; failed: number }> {
  const out = { looked: 0, taken: 0, refused: 0, failed: 0 };
  const on = Object.keys(env.sources?.apps ?? {});
  if (!env.engine || !on.length) return out;
  const started = Date.now(), elapsed = env.elapsed ?? (() => Date.now() - started);
  const due = await env.sql.all<SourceRow>(`SELECT s.* FROM bill_sources s JOIN tenants t ON t.id = s.tenant_id
    WHERE t.closed_at IS NULL AND s.status = 'connected' AND s.folder_ref IS NOT NULL AND s.next_look_at <= ? AND s.looking_until < ? AND s.provider IN (${on.map(() => "?").join(", ")})
    ORDER BY s.next_look_at, s.tenant_id LIMIT ?`, [now.getTime(), now.getTime(), ...on, LOOK.sources]);
  const limits = env.limits ?? LOOK;
  let turn: Promise<unknown> = Promise.resolve();
  const alone = <T>(work: () => Promise<T>): Promise<T> => { const mine = turn.then(work); turn = mine.catch(() => undefined); return mine; };
  const end = new AbortController();
  const next = async (from: SourceRow[]): Promise<void> => {
    for (let r = from.shift(); r; r = from.shift()) {
      if (elapsed() > LOOK.budgetMs || end.signal.aborted) return;
      const stop = new AbortController(), signal = AbortSignal.any([stop.signal, end.signal]);
      try {
        const one = await within(limits.lookMs, lookInto(env, r, now, { alone, signal, late: () => signal.aborted || elapsed() > LOOK.budgetMs }));
        if (one === "late") { stop.abort(); out.failed++; logEvent("warn", "bill_source_look_late", { tenant: r.tenant_id, provider: r.provider }, now); }
        else if (one) { out.looked++; out.taken += one.taken; out.refused += one.refused; if (one.failed) out.failed++; }
      } catch (e) {
        out.failed++;
        logEvent("error", "bill_source_look_failed", { tenant: r.tenant_id, provider: r.provider, error: redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }, now);
      }
    }
  };
  // A look that never ended leaves its lock standing: something in that folder may have ended the Worker, so it goes
  // alone and last, where it can take no other company's look down with it.
  const cut = due.filter((r) => r.looking_until > 0), steady = due.filter((r) => r.looking_until === 0);
  const all = async () => { await Promise.all(Array.from({ length: LOOK.together }, () => next(steady))); await next(cut); };
  if ((await within(limits.totalMs, all())) === "late") { end.abort(); logEvent("warn", "bill_source_run_late", { left: steady.length + cut.length }, now); }
  return out;
}

/** Looks into one folder, under a lock that is this look's own. Null: another look has it, or it is gone. */
async function lookInto(env: LookEnv, r: SourceRow, now: Date, run: Run): Promise<(Taken & { failed: boolean }) | null> {
  const { sql } = env, lock = now.getTime() + LOOK.lockMs, where = [r.tenant_id, r.provider, r.id];
  // Its next turn moves on with the claim: a look that never ends comes back behind the folders that wait.
  const claimed = await sql.run("UPDATE bill_sources SET looking_until = ?, next_look_at = ? WHERE tenant_id = ? AND provider = ? AND id = ? AND status = 'connected' AND looking_until < ?", [lock, lock, ...where, now.getTime()]);
  if (claimed.changes !== 1) return null;
  const did: Taken = { taken: 0, refused: 0, more: false, gaveUp: 0, partly: { files: 0, in: 0, not: 0 }, stuck: null };
  let problem: Problem | null = null, gone = false, settled: string | null = r.settled;
  try {
    settled = await takeNew(env, r, lock, now, run, did);
  } catch (e) {
    problem = problemOf(e);
    gone = problem === null;
    if (problem === "filing" || problem === "provider") logEvent("warn", "bill_source_look_stopped", { tenant: r.tenant_id, provider: r.provider, problem, error: redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }, now);
  }
  if (gone) return { ...did, failed: false };
  // What waits for a person is looked at again in an hour; a fault backs off, five minutes doubled up to six hours.
  const fault = problem === "provider" || problem === "filing", failures = fault ? r.failures + 1 : 0;
  const wait = !problem ? (did.more ? 0 : LOOK.everyMs) : fault ? Math.min(LOOK.backoffMs * 2 ** Math.min(r.failures, 10), LOOK.backoffMaxMs) : LOOK.waitMs;
  await sql.run("UPDATE bill_sources SET looking_until = 0, last_look_at = ?, next_look_at = ?, failures = ?, problem = ?, settled = ?, taken = taken + ?, refused = refused + ? WHERE tenant_id = ? AND provider = ? AND id = ? AND looking_until = ?",
    [now.toISOString(), now.getTime() + wait, failures, problem ?? did.stuck, settled, did.taken, did.refused, ...where, lock]);
  await tellOnce(env, r, problem, now);
  // Each file is given up once, so this is said once. How many, never their names: those are other people's text.
  if (did.gaveUp) await tellEveryOwner(env, r.tenant_id, { kind: "source.file_refused", actor: "purser", detail: { source: SOURCES[r.provider].name, folder: r.folder_name, files: String(did.gaveUp), ...(did.partly.files ? { files_partly_in: String(did.partly.files), bills_in: String(did.partly.in), bills_not_in: did.partly.not === null ? "not known" : String(did.partly.not) } : {}) }, hook: "security.bill_source_stopped" }, now);
  return { ...did, failed: !!problem || !!did.stuck };
}

/** A problem only a person can end is told to the owners once, and again only after it ended and came back. */
async function tellOnce(env: LookEnv, r: SourceRow, problem: Problem | null, now: Date): Promise<void> {
  const tell = problem === "sign_in" || problem === "access" || problem === "folder_gone" || problem === "folder_full" ? problem : null;
  if (!tell) { if (!problem && r.told) await env.sql.run("UPDATE bill_sources SET told = NULL WHERE tenant_id = ? AND provider = ? AND id = ?", [r.tenant_id, r.provider, r.id]); return; }
  const first = await env.sql.run("UPDATE bill_sources SET told = ? WHERE tenant_id = ? AND provider = ? AND id = ? AND (told IS NULL OR told <> ?)", [tell, r.tenant_id, r.provider, r.id, tell]);
  if (first.changes !== 1) return;
  await tellEveryOwner(env, r.tenant_id, { kind: tell === "sign_in" ? "source.sign_in" : "source.stopped", actor: "purser", detail: { source: SOURCES[r.provider].name, folder: r.folder_name, reason: REASONS[tell] }, hook: "security.bill_source_stopped" }, now);
}
const REASONS = { sign_in: "sign in again", access: "the provider refuses to let Purser read it", folder_gone: "the folder is not there any more", folder_full: "the folder holds too many files" } as const;

function problemOf(e: unknown): Problem | null {
  if (e instanceof Stop) return e.problem;
  if (e instanceof SourcesRefused) return e.code === "changed" || e.code === "not_connected" ? null : "provider";
  if (!(e instanceof WorkplaceError)) return "filing";
  // Google answers a limit reached as 403 too.
  if (e.kind === "auth") return e.status === 403 ? (/rate|quota|limit/i.test(e.message) ? "provider" : "access") : "sign_in";
  return e.kind === "not_found" ? "folder_gone" : e.kind === "too_large" ? "folder_full" : "provider";
}

/** The new files of one folder. Answers the hash of the listing when nothing in it is left to do, so an unchanged folder costs one call. */
async function takeNew(env: LookEnv, r: SourceRow, lock: number, now: Date, run: Run, did: Taken): Promise<string | null> {
  // Before anything is asked of the provider: a company whose own invoices are not open yet takes none in.
  try { await requireOwnInvoicesOpen(env.sql, r.tenant_id, now); } catch (e) { if (isGateRefusal(e)) throw new Stop("agreement"); throw e; }
  const src = SOURCES[r.provider], t = new TenantDb(env.sql, r.tenant_id);
  const listed = await withToken(env.sql, env.sources!, r, now, (o) => src.list(limited(o, run.signal), r.folder_ref!));
  const all = await Promise.all(listed.map(async (f) => ({ f, id: await fileId(r.provider, f) })));
  // A file under way that is no longer there is forgotten: back in the folder, it is a new one.
  const there = new Set(all.map((x) => x.id));
  // One of which some bills are in is not forgotten: they stay counted, once, and the owners hear that the rest is not in.
  for (const x of await t.select<{ id: string; invoice_ids_json: string; not_in: number | null; counted: number }>("bill_source_files", { provider: r.provider, state: "taking" })) {
    if (there.has(x.id)) continue;
    await dropIntake(env.sql, r.tenant_id, { id: x.id, channel: isMailSource(r.provider) ? "mail" : "upload" }, now);
    const ids = idsOf(x.invoice_ids_json);
    if (!ids.length && !x.counted) { await env.sql.run("DELETE FROM bill_source_files WHERE tenant_id = ? AND id = ? AND state = 'taking'", [r.tenant_id, x.id]); continue; }
    await t.change(t.update("bill_source_files", { id: x.id, state: "taking" }, { state: "refused", again: 1, note: partWords(ids.length, x.not_in, false) }));
    did.refused++; did.gaveUp++; partly(did, ids.length, x.not_in);
  }
  const sum = await sha256Hex([...there].sort().join("\n"));
  if (sum === r.settled) return sum;
  const baseline = new Set<string>(baselineOf(r.baseline_json));
  const fresh = [...new Map(all.filter((x) => !baseline.has(x.id.slice(0, 16))).map((x) => [x.id, x])).values()];
  const seen = new Map<string, { state: string; attempts: number; misses: number; retry_at: number }>();
  for (let i = 0; i < fresh.length; i += 90) for (const s of await t.select<{ id: string; state: string; attempts: number; misses: number; retry_at: number }>("bill_source_files", { id: { in: fresh.slice(i, i + 90).map((x) => x.id) } })) seen.set(s.id, s);
  const open = fresh.filter((x) => (seen.get(x.id)?.state ?? "taking") === "taking"), before = (id: string) => { const s = seen.get(id); return s ? s.attempts + s.misses : 0; };
  // The ones never tried first: a file that failed before keeps no new bill waiting.
  const todo = open.filter((x) => (seen.get(x.id)?.retry_at ?? 0) <= now.getTime()).sort((a, b) => before(a.id) - before(b.id));
  let files = 0, refusals = 0, left = open.length > todo.length, unanswered = 0;
  for (const { f, id } of todo) {
    const mail = isMailSource(r.provider), no = mail ? null : refusedUnread(f);
    if (run.late() || (no ? refusals >= LOOK.refusals : files >= LOOK.files)) { did.more = true; left = true; if (run.late()) break; continue; }
    if (no) refusals++; else files++;
    const take = () => takeOne(env, r, lock, f, id, no, now, run, did);
    const how = !no && (mail || f.size === null || f.size > LOOK.large) ? await run.alone(take) : await take();
    if (how === "refused") did.refused++;
    else if (how === "gave_up") { did.refused++; did.gaveUp++; }
    else if (how !== "taken" && how !== "duplicate") left = true;
    if (how === "late") { did.more = true; break; }
    if (how === "provider" || how === "filing") { did.stuck = how; if (++unanswered >= 2) break; } else unanswered = 0;
  }
  return left ? null : sum;
}
function partly(did: Taken, bills: number, not: number | null): void { const p = did.partly; p.files++; p.in += bills; p.not = p.not === null || not === null ? null : p.not + not; }
/** The provider's calls of one look end with the look. */
const limited = (o: ReadCall, signal: AbortSignal): ReadCall => ({ ...o, fetch: (u, i) => o.fetch!(u, { ...i, signal: i?.signal ? AbortSignal.any([i.signal, signal]) : signal }) });
function baselineOf(json: string): string[] { try { const v = JSON.parse(json) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { throw new Stop("filing"); } }

/** Refused by its name and size alone, never fetched. */
function refusedUnread(f: ListedFile): string | null {
  if (/\.(eml|msg)$/i.test(f.name) || /^message\//i.test(f.mime)) return "an e-mail in a folder: forward it to your Purser address instead";
  // Google Docs, Sheets and shortcuts are no files: Drive has nothing to download for them, whatever they are called.
  if (/^application\/vnd\.google-apps\./i.test(f.mime)) return "a Google document, not a file: save it as a PDF in the folder";
  if (!invoiceLike(f.name, f.mime)) return "not a PDF, photo or e-invoice";
  if (f.size !== null && f.size > LOOK.maxBytes) return "larger than 15 MB";
  if (f.size === 0) return "the file is empty";
  return null;
}

/** A name for the inbox: one line, no path, and the ending its bytes have, so a name never decides what a file is. */
export function safeName(name: string, bytes: Uint8Array): { filename: string; mime: string } | null {
  const at = (...b: number[]) => b.every((x, i) => bytes[i] === x);
  const text = new TextDecoder("latin1").decode(bytes.subarray(0, 200)).replace(/^\xef\xbb\xbf/, "").trimStart();
  const kind = at(0x25, 0x50, 0x44, 0x46, 0x2d) ? ["pdf", "application/pdf"] : at(0xff, 0xd8, 0xff) ? ["jpg", "image/jpeg"] : at(0x89, 0x50, 0x4e, 0x47) ? ["png", "image/png"] : /^<(\?xml|[A-Za-z][\w.-]*:?(Invoice|CreditNote|StandardBusinessDocument)\b|Invoice\b|CreditNote\b)/.test(text) ? ["xml", "application/xml"] : null;
  if (!kind) return null;
  const base = clean(name).replace(/^.*[/\\]/, "").replace(/\.(pdf|jpe?g|png|xml)$/i, "").replace(/[^\p{L}\p{N} ._()&+,#-]/gu, "_").replace(/^[. ]+/, "").slice(0, 150);
  return { filename: `${base || "file"}.${kind[0]}`, mime: kind[1]! };
}

/** "provider", "filing": nobody answered, so it is tried later; "failed": the file's own fault, tried later; "gave_up": no more. */
type Outcome = "taken" | "refused" | "duplicate" | "failed" | "gave_up" | "provider" | "filing" | "late";

async function takeOne(env: LookEnv, r: SourceRow, lock: number, f: ListedFile, id: string, no: string | null, now: Date, run: Run, did: Taken): Promise<Outcome> {
  // Its turn may have come after the time was up.
  if (run.late()) return "late";
  const { sql } = env, mail = isMailSource(r.provider), t = new TenantDb(sql, r.tenant_id);
  const stands = [r.tenant_id, r.provider, r.id, lock], day = Math.floor(now.getTime() / 86_400_000) * 86_400, max = mail ? LOOK.maxMailBytes : LOOK.maxBytes;
  const bucket = (what: string) => `sources:${what}:${r.tenant_id}:${r.provider}`;
  // Marked only while this connection and this look stand: one disconnected, closed or taken over meanwhile takes no more.
  // The try is counted here, before anything is fetched, so one that never ends counts too.
  const mark = await sql.first<{ attempts: number; misses: number; invoice_ids_json: string; not_in: number | null; counted: number }>(`INSERT INTO bill_source_files (tenant_id, id, provider, name, state, attempts, seen_at)
    SELECT ?, ?, ?, ?, 'taking', 1, ? WHERE EXISTS (SELECT 1 FROM bill_sources WHERE tenant_id = ? AND provider = ? AND id = ? AND looking_until = ? AND status = 'connected')
    ON CONFLICT (tenant_id, id) DO UPDATE SET attempts = attempts + 1 WHERE state = 'taking' RETURNING attempts, misses, invoice_ids_json, not_in, counted`, [r.tenant_id, id, r.provider, f.name || "(e-mail)", now.toISOString(), ...stands]);
  if (!mark) throw new Stop(null);
  const { attempts, misses: missesBefore } = mark, place: IntakeFile = { id, channel: mail ? "mail" : "upload" };
  /** Its bills that are in, and how many are not: of an earlier try, then of this one. */
  let bills = idsOf(mark.invoice_ids_json), notIn = mark.not_in;
  const end = async (state: "filed" | "duplicate" | "refused", more: { note?: string; name?: string; doc_sha256?: string; invoice_id?: string | null; invoice_ids_json?: string; again?: number } = {}) => {
    await dropIntake(sql, r.tenant_id, place, now);
    await t.change(t.update("bill_source_files", { id, state: "taking" }, { state, note: more.note ? redact(more.note).slice(0, 300) : null, again: more.again ?? 0, ...(more.name ? { name: more.name } : {}), ...(more.doc_sha256 ? { doc_sha256: more.doc_sha256 } : {}), ...(more.invoice_id ? { invoice_id: more.invoice_id, invoice_ids_json: more.invoice_ids_json ?? "[]", not_in: 0 } : {}) }));
  };
  const refuse = async (note: string, name?: string): Promise<Outcome> => { await end("refused", { note: bills.length ? `${partWords(bills.length, notIn, false)}: ${note}` : note, ...(name ? { name } : {}) }); return "refused"; };
  /** The whole folder waits, and this try does not count: the reason was not the file's. */
  const wait = async (problem: Problem): Promise<never> => { await sql.run("UPDATE bill_source_files SET attempts = MAX(0, attempts - 1) WHERE tenant_id = ? AND id = ? AND state = 'taking'", [r.tenant_id, id]); throw new Stop(problem); };
  const giveUp = async (note: string): Promise<Outcome> => {
    await end("refused", { note: bills.length ? partWords(bills.length, notIn, false) : note, again: 1 });
    if (bills.length) partly(did, bills.length, notIn);
    return "gave_up";
  };
  const later = (ms: number, n: number) => now.getTime() + Math.min(ms * 2 ** Math.min(n, 10), LOOK.backoffMaxMs);
  /** The file's own fault: five tries, an hour apart and more. */
  const failed = async (words: string): Promise<Outcome> => {
    if (attempts >= LOOK.attempts) return giveUp(`${words} after ${attempts} tries`);
    await sql.run("UPDATE bill_source_files SET retry_at = ? WHERE tenant_id = ? AND id = ? AND state = 'taking'", [later(LOOK.waitMs, attempts - 1), r.tenant_id, id]);
    return "failed";
  };
  /** Nobody answered: it counts as no try of the file, and is asked again for days. */
  const missed = async (problem: "provider" | "filing"): Promise<Outcome> => {
    const misses = missesBefore + 1;
    if (misses >= LOOK.misses) return giveUp(problem === "provider" ? "the service did not hand it over for three days" : "Purser could not finish it for three days");
    await sql.run("UPDATE bill_source_files SET attempts = MAX(0, attempts - 1), misses = ?, retry_at = ? WHERE tenant_id = ? AND id = ? AND state = 'taking'", [misses, later(LOOK.backoffMs, misses - 1), r.tenant_id, id]);
    return problem;
  };
  if (no) {
    if (await bump(sql, bucket("unread"), day, 1) > LOOK.perDay.unread) return wait("daily");
    return refuse(no);
  }
  if (attempts > LOOK.attempts) return giveUp(`Purser stopped each time it took this file in, ${attempts - 1} times`);
  if (await bump(sql, bucket("bytes"), day, 0) >= LOOK.perDay.bytes) return wait("daily");
  if (await bump(sql, bucket("files"), day, 1) > LOOK.perDay.files) { await bump(sql, bucket("files"), day, -1); return wait("daily"); }
  try { return await fetchAndFile(); } catch (e) {
    if (e instanceof Stop || e instanceof SourcesRefused) throw e;
    // Something in it that Purser's own code did not expect.
    logEvent("warn", "bill_source_file_failed", { tenant: r.tenant_id, provider: r.provider, error: redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }, now);
    return failed("could not be read");
  }

  async function fetchAndFile(): Promise<Outcome> {
    let bytes: Uint8Array;
    try { bytes = await withToken(sql, env.sources!, r, now, (o) => SOURCES[r.provider].fetch(limited(o, run.signal), r.folder_ref!, f.id, max)); } catch (e) {
      if (!(e instanceof WorkplaceError)) throw e;
      if (e.kind === "too_large") return refuse(mail ? "larger than 10 MB" : "larger than 15 MB");
      if (e.kind === "redirect") return refuse("its download leads to an address Purser does not follow");
      const problem = problemOf(e) ?? "provider";
      // The sign-in, or a limit reached at the provider: true of every file, so the folder waits.
      if (e.kind === "rate_limited" || (e.kind === "auth" && problem !== "access")) return wait(problem);
      // The folder was listed just now, so a 403 or 404 here is this one file's.
      if (e.kind === "auth") return failed("the service does not let Purser read this file");
      if (e.kind === "not_found") return failed("the service did not find this file");
      if (e.kind === "server" || e.kind === "network" || (e.kind === "refused" && PASSING.has(e.status ?? 0))) return missed("provider");
      return failed("the service did not hand it over");
    }
    await bump(sql, bucket("bytes"), day, bytes.length);
    if (!bytes.length) return refuse("the file is empty");

    let doc: { filename: string; mime: string }, shown: string | undefined;
    if (mail) {
      shown = subjectOf(bytes);
      const scan = await scanUntrusted(bytes, "email");
      if (!scan.ok) return refuse(`held back by the malware scan: ${scan.finding}`, shown);
      doc = { filename: `${id.slice(0, 24)}.eml`, mime: "message/rfc822" };
    } else {
      const named = safeName(f.name, bytes);
      if (!named) return refuse("not a PDF, photo or e-invoice, whatever its name says");
      doc = named;
    }

    let release: (() => Promise<void>) | null = null;
    try {
      await holdIntake(sql, r.tenant_id, place, now);
      release = await reserveStorage(sql, r.tenant_id, bytes.length, 1, now, env.storageQuota);
    } catch (e) {
      await dropIntake(sql, r.tenant_id, place, now).catch(() => undefined);
      if (isGateRefusal(e)) return wait("agreement");
      if (e instanceof PilotRefused) return wait("quota");
      if (e instanceof QuotaExceeded) return wait("storage");
      throw e;
    }
    const back = async () => { await release!().catch(() => undefined); await dropIntake(sql, r.tenant_id, place, now).catch(() => undefined); };
    // The connection may have gone while the file came in: then it is not filed.
    const still = await sourceRow(sql, r.tenant_id, r.provider);
    if (!still || still.id !== r.id || still.looking_until !== lock) { await back(); throw new Stop(null); }
    const file = () => env.engine!(r.tenant_id).upload({ bytes, ...doc, ...(mail ? { sender_auth: SENDER_WORDS } : {}), origin: { via: r.provider, ref: id, folder: clean(r.folder_name) } });
    let out: Awaited<ReturnType<typeof file>>;
    // From here until the engine answers, more of it may be in than this row knows.
    await sql.run("UPDATE bill_source_files SET not_in = NULL WHERE tenant_id = ? AND id = ? AND state = 'taking'", [r.tenant_id, id]);
    const knew = notIn;
    notIn = null;
    try {
      out = await file();
    } catch (e) {
      await back();
      const words = e instanceof Error ? e.message : String(e);
      if (/nothing was filed/.test(words)) { notIn = knew; return refuse(words.split(/[;,.]? ?nothing was filed/)[0]!, shown); }
      logEvent("warn", "bill_source_not_filed", { tenant: r.tenant_id, provider: r.provider, error: redact(words).slice(0, 200) }, now);
      return missed("filing");
    }
    const own = (out.invoice as { id?: unknown } | null)?.id, first = typeof own === "string" ? [own] : [];
    bills = [...new Set(out.bills ?? [...first, ...(out.already ?? [])])];
    // Its own bills are the ones this file or mail brought in, in this try or an earlier one: only those count for it.
    const mine = out.mine ?? (out.kind === "duplicate_document" ? [] : first);
    notIn = out.unread ?? (out.kind === "duplicate_document" && !bills.length ? 1 : 0);
    const ids = JSON.stringify(bills), named = shown ?? null;
    /** Writes what is in and counts it, in one transaction. Its bytes are kept once, with its first bill. */
    const count = async (set: string, params: SqlValue[]) => {
      const fresh = await countIntake(sql, r.tenant_id, place, mine.length, { sql: `invoice_id = ?, invoice_ids_json = ?, not_in = ?, name = COALESCE(?, name), ${set}`, params: [bills[0] ?? null, ids, notIn, named, ...params] }, now);
      did.taken += fresh;
      if (!fresh || mark!.counted > 0) await release!().catch(() => undefined);
    };
    if (notIn > 0) {
      // Known, but not read yet: the engine reads such a document when it is brought again, so it is no bill yet.
      logEvent("warn", "bill_source_partly_filed", { tenant: r.tenant_id, provider: r.provider, in: bills.length, not_in: notIn, ...(out.why ? { error: redact(out.why).slice(0, 200) } : {}) }, now);
      await count("note = NULL", []);
      return missed("filing");
    }
    if (!bills.length) {
      await back();
      if (!mail) return missed("filing");
      await end("refused", { ...(shown ? { name: shown } : {}), doc_sha256: out.sha256, note: "no invoice in this e-mail" });
      return "refused";
    }
    if (!mine.length) {
      await back();
      await end("duplicate", { ...(shown ? { name: shown } : {}), doc_sha256: out.sha256, invoice_id: bills[0]!, invoice_ids_json: ids, note: "Purser had this file already" });
      return "duplicate";
    }
    await count("state = 'filed', note = NULL, again = 0, doc_sha256 = ?", [out.sha256]);
    return "taken";
  }
}

/** An e-mail's subject, for the list of what came in: one line, its encoded words read, nothing more. */
export function subjectOf(raw: Uint8Array): string {
  const v = headersOf(raw).find((h) => h.name === "subject")?.value ?? "";
  const text = v.replace(/(\?=)\s+(=\?)/g, "$1$2").replace(/=\?([A-Za-z0-9._-]{1,40})\?([BbQq])\?([^?\s]*)\?=/g, (all, cs: string, enc: string, body: string) => {
    try {
      const bin = /b/i.test(enc) ? atob(body) : body.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
      return new TextDecoder(cs).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    } catch { return all; }
  });
  return clean(text) || "(e-mail)";
}
