// The look into every connected folder and mailbox, on the five-minute cron (../worker.ts): what is new since the folder
// was chosen is fetched and filed, each file once. A file from a folder goes the way of an upload and a message the way
// of an e-mail: the agreement gate, the pilot's count, the storage quota, the inbox's malware scan and every check
// (src/ap/inbox.ts). Its name and its content are data. Nothing at the provider is moved, changed or deleted.
//
// Once: a file is marked "taking" (bill_source_files) in the same statement that checks the connection still stands,
// before it is fetched; only what became of it closes the mark. A crash in between leaves "taking", the next look takes
// it up again, and the inbox's own check on the document's SHA-256 answers "duplicate" when it had been filed already.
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
import type { ListedFile } from "../../../src/workplace/listing.js";
import type { AlertProviders } from "../alerts.js";
import { sha256Hex } from "../crypto.js";
import type { EngineApi } from "../engine/api.js";
import { logEvent, redact } from "../log.js";
import type { Outbound } from "../monitor.js";
import { tellEveryOwner } from "../ownerNotice.js";
import { PilotRefused, reserveIntake } from "../pilot.js";
import { isGateRefusal, requireOwnInvoicesOpen } from "../pilotAgreement.js";
import { QuotaExceeded, reserveStorage, type StorageQuota } from "../storageQuota.js";
import type { Sql } from "../store.js";
import { TenantDb } from "../tenant.js";
import { SOURCES, type SourcesEnv } from "./providers.js";
import { fileId, SourcesRefused, sourceRow, withToken, type Problem, type SourceRow } from "./store.js";

export interface LookEnv {
  sql: Sql; sources?: SourcesEnv; engine?: (tenantId: string) => EngineApi; storageQuota?: StorageQuota;
  outbound?: Outbound; alerts?: AlertProviders; retryDelayMs?: number;
  /** Counts the time a run takes (tests set it); the clock otherwise. */
  elapsed?: () => number;
}

export const LOOK = {
  /** Folders one run looks into, how many at a time, and how long it starts new files. */
  sources: 20, together: 4, budgetMs: 60_000,
  /** Files one company's folder gets filed in one run, and how many it only refuses. */
  files: 5, refusals: 50,
  /** Tries before a file that fails each time is refused. */
  attempts: 5,
  everyMs: 4 * 60_000, lockMs: 10 * 60_000, waitMs: 60 * 60_000, backoffMs: 5 * 60_000, backoffMaxMs: 6 * 60 * 60_000,
  maxBytes: 15 * 1024 * 1024,
} as const;
/** An e-mail's sender as the inbox is told it (never a pass, see above). */
export const SENDER_WORDS = "none (read from the mailbox over the provider's API: who sent it was not checked on arrival by Purser)";
/** The further invoices one e-mail may count for, as ../edge/inbox.ts. */
const MAIL_ATTACHMENTS = 20;

/** Why this look stops; the files not reached wait for the next. */
class Stop extends Error { constructor(readonly problem: Problem | null) { super(problem ?? "gone"); } }

interface Taken { taken: number; refused: number; more: boolean }

/** One run: the folders that are due, longest waiting first. One that fails is logged and keeps no other from its turn. */
export async function lookIntoSources(env: LookEnv, now: Date): Promise<{ looked: number; taken: number; refused: number; failed: number }> {
  const out = { looked: 0, taken: 0, refused: 0, failed: 0 };
  const on = Object.keys(env.sources?.apps ?? {});
  if (!env.engine || !on.length) return out;
  const started = Date.now(), elapsed = env.elapsed ?? (() => Date.now() - started);
  const due = await env.sql.all<SourceRow>(`SELECT s.* FROM bill_sources s JOIN tenants t ON t.id = s.tenant_id
    WHERE t.closed_at IS NULL AND s.status = 'connected' AND s.folder_ref IS NOT NULL AND s.next_look_at <= ? AND s.looking_until < ? AND s.provider IN (${on.map(() => "?").join(", ")})
    ORDER BY s.next_look_at, s.tenant_id LIMIT ?`, [now.getTime(), now.getTime(), ...on, LOOK.sources]);
  const next = async (): Promise<void> => {
    for (let r = due.shift(); r; r = due.shift()) {
      if (elapsed() > LOOK.budgetMs) return;
      try {
        const one = await lookInto(env, r, now, () => elapsed() > LOOK.budgetMs);
        if (one) { out.looked++; out.taken += one.taken; out.refused += one.refused; if (one.failed) out.failed++; }
      } catch (e) {
        out.failed++;
        logEvent("error", "bill_source_look_failed", { tenant: r.tenant_id, provider: r.provider, error: redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }, now);
      }
    }
  };
  await Promise.all(Array.from({ length: LOOK.together }, next));
  return out;
}

/** Looks into one folder, under a lock that is this look's own. Null: another look has it, or it is gone. */
async function lookInto(env: LookEnv, r: SourceRow, now: Date, late: () => boolean): Promise<(Taken & { failed: boolean }) | null> {
  const { sql } = env, lock = now.getTime() + LOOK.lockMs, where = [r.tenant_id, r.provider, r.id];
  const claimed = await sql.run("UPDATE bill_sources SET looking_until = ? WHERE tenant_id = ? AND provider = ? AND id = ? AND status = 'connected' AND looking_until < ?", [lock, ...where, now.getTime()]);
  if (claimed.changes !== 1) return null;
  const did: Taken = { taken: 0, refused: 0, more: false };
  let problem: Problem | null = null, gone = false, settled: string | null = r.settled;
  try {
    settled = await takeNew(env, r, lock, now, late, did);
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
    [now.toISOString(), now.getTime() + wait, failures, problem, settled, did.taken, did.refused, ...where, lock]);
  await tellOnce(env, r, problem, now);
  return { ...did, failed: !!problem };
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
async function takeNew(env: LookEnv, r: SourceRow, lock: number, now: Date, late: () => boolean, did: Taken): Promise<string | null> {
  // Before anything is asked of the provider: a company whose own invoices are not open yet takes none in.
  try { await requireOwnInvoicesOpen(env.sql, r.tenant_id, now); } catch (e) { if (isGateRefusal(e)) throw new Stop("agreement"); throw e; }
  const src = SOURCES[r.provider], t = new TenantDb(env.sql, r.tenant_id);
  const listed = await withToken(env.sql, env.sources!, r, now, (o) => src.list(o, r.folder_ref!));
  const all = await Promise.all(listed.map(async (f) => ({ f, id: await fileId(r.provider, f) })));
  const sum = await sha256Hex(all.map((x) => x.id).sort().join("\n"));
  if (sum === r.settled) return sum;
  const baseline = new Set<string>(baselineOf(r.baseline_json));
  const fresh = all.filter((x) => !baseline.has(x.id.slice(0, 16)));
  const seen = new Map<string, string>();
  for (let i = 0; i < fresh.length; i += 90) for (const s of await t.select<{ id: string; state: string }>("bill_source_files", { id: { in: fresh.slice(i, i + 90).map((x) => x.id) } })) seen.set(s.id, s.state);
  const todo = [...new Map(fresh.filter((x) => (seen.get(x.id) ?? "taking") === "taking").map((x) => [x.id, x])).values()];
  let files = 0, refusals = 0, left = false;
  for (const { f, id } of todo) {
    const no = isMailSource(r.provider) ? null : refusedUnread(f);
    if (late() || (no ? refusals >= LOOK.refusals : files >= LOOK.files)) { did.more = true; left = true; if (late()) break; continue; }
    if (no) refusals++; else files++;
    const how = await takeOne(env, r, lock, f, id, no, now);
    if (how === "taken") did.taken++;
    else if (how === "refused") did.refused++;
    else if (how === "later") left = true;
  }
  return left ? null : sum;
}
function baselineOf(json: string): string[] { try { const v = JSON.parse(json) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { throw new Stop("filing"); } }

/** Refused by its name and size alone, never fetched. */
function refusedUnread(f: ListedFile): string | null {
  if (/\.(eml|msg)$/i.test(f.name) || /^message\//i.test(f.mime)) return "an e-mail in a folder: forward it to your Purser address instead";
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

type Outcome = "taken" | "refused" | "duplicate" | "later";

async function takeOne(env: LookEnv, r: SourceRow, lock: number, f: ListedFile, id: string, no: string | null, now: Date): Promise<Outcome> {
  const { sql } = env, mail = isMailSource(r.provider), t = new TenantDb(sql, r.tenant_id);
  const stands = [r.tenant_id, r.provider, r.id, lock];
  // Marked only while this connection and this look stand: one disconnected, closed or taken over meanwhile takes no more.
  const marked = await sql.run(`INSERT INTO bill_source_files (tenant_id, id, provider, name, state, attempts, seen_at)
    SELECT ?, ?, ?, ?, 'taking', 1, ? WHERE EXISTS (SELECT 1 FROM bill_sources WHERE tenant_id = ? AND provider = ? AND id = ? AND looking_until = ? AND status = 'connected')
    ON CONFLICT (tenant_id, id) DO UPDATE SET attempts = attempts + 1 WHERE state = 'taking'`, [r.tenant_id, id, r.provider, f.name || "(e-mail)", now.toISOString(), ...stands]);
  if (marked.changes !== 1) throw new Stop(null);
  const end = async (state: "filed" | "duplicate" | "refused", more: { note?: string; name?: string; doc_sha256?: string; invoice_id?: string | null } = {}) => {
    await t.change(t.update("bill_source_files", { id, state: "taking" }, { state, note: more.note ? redact(more.note).slice(0, 300) : null, ...(more.name ? { name: more.name } : {}), ...(more.doc_sha256 ? { doc_sha256: more.doc_sha256 } : {}), ...(more.invoice_id ? { invoice_id: more.invoice_id } : {}) }));
  };
  /** Waits, and this try does not count: the reason was not the file's. */
  const wait = async (problem: Problem): Promise<never> => { await sql.run("UPDATE bill_source_files SET attempts = MAX(0, attempts - 1) WHERE tenant_id = ? AND id = ? AND state = 'taking'", [r.tenant_id, id]); throw new Stop(problem); };
  if (no) { await end("refused", { note: no }); return "refused"; }
  const tries = (await t.one<{ attempts: number }>("bill_source_files", { id }))?.attempts ?? 1;
  const failed = async (e: unknown, words: string): Promise<Outcome> => {
    if (tries < LOOK.attempts) throw e;
    await end("refused", { note: `${words} after ${tries} tries` });
    return "refused";
  };

  let bytes: Uint8Array;
  try { bytes = await withToken(sql, env.sources!, r, now, (o) => SOURCES[r.provider].fetch(o, r.folder_ref!, f.id, LOOK.maxBytes)); } catch (e) {
    if (!(e instanceof WorkplaceError)) throw e;
    if (e.kind === "too_large") { await end("refused", { note: "larger than 15 MB" }); return "refused"; }
    if (e.kind === "refused") { await end("refused", { note: "its download leads to an address Purser does not follow" }); return "refused"; }
    // Gone between the list and the fetch: it is no longer in the folder either.
    if (e.kind === "not_found") return "later";
    if (e.kind === "auth" || e.kind === "rate_limited") return wait(problemOf(e) ?? "provider");
    return failed(e, "could not be fetched");
  }
  if (!bytes.length) { await end("refused", { note: "the file is empty" }); return "refused"; }

  let doc: { filename: string; mime: string }, shown: string | undefined;
  if (mail) {
    shown = subjectOf(bytes);
    const scan = await scanUntrusted(bytes, "email");
    if (!scan.ok) { await end("refused", { note: `held back by the malware scan: ${scan.finding}`, name: shown }); return "refused"; }
    doc = { filename: `${id.slice(0, 24)}.eml`, mime: "message/rfc822" };
  } else {
    const named = safeName(f.name, bytes);
    if (!named) { await end("refused", { note: "not a PDF, photo or e-invoice, whatever its name says" }); return "refused"; }
    doc = named;
  }

  const channel = mail ? "mail" : "upload";
  let intake: (() => Promise<void>) | null = null, release: (() => Promise<void>) | null = null;
  try {
    intake = await reserveIntake(sql, r.tenant_id, channel, now);
    release = await reserveStorage(sql, r.tenant_id, bytes.length, 1, now, env.storageQuota);
  } catch (e) {
    if (intake) await intake().catch(() => undefined);
    if (isGateRefusal(e)) return wait("agreement");
    if (e instanceof PilotRefused) return wait("quota");
    if (e instanceof QuotaExceeded) return wait("storage");
    throw e;
  }
  const back = async () => { await release!().catch(() => undefined); await intake!().catch(() => undefined); };
  // The connection may have gone while the file came in: then it is not filed.
  const still = await sourceRow(sql, r.tenant_id, r.provider);
  if (!still || still.id !== r.id || still.looking_until !== lock) { await back(); throw new Stop(null); }
  const file = () => env.engine!(r.tenant_id).upload({ bytes, ...doc, ...(mail ? { sender_auth: SENDER_WORDS } : {}), origin: { via: r.provider, ref: id, folder: clean(r.folder_name) } });
  let out: Awaited<ReturnType<typeof file>>;
  try {
    out = await file();
  } catch (e) {
    await back();
    const words = e instanceof Error ? e.message : String(e);
    if (/nothing was filed/.test(words)) { await end("refused", { note: words.split(/[;,.]? ?nothing was filed/)[0]!, ...(shown ? { name: shown } : {}) }); return "refused"; }
    return failed(new Stop("filing"), "could not be filed");
  }
  const invoice = (out.invoice as { id?: unknown } | null)?.id, done = { ...(shown ? { name: shown } : {}), doc_sha256: out.sha256, invoice_id: typeof invoice === "string" ? invoice : null };
  if (out.kind === "duplicate_document" || (mail && !out.invoice)) {
    await back();
    // A second try after a crash finds its own first: that one is filed, and counted then.
    if (out.kind === "duplicate_document" && tries > 1) { await end("filed", done); return "taken"; }
    if (out.kind === "duplicate_document") { await end("duplicate", { ...done, note: "Purser had this file already" }); return "duplicate"; }
    await end("refused", { ...done, note: "no invoice in this e-mail" });
    return "refused";
  }
  await end("filed", done);
  const extra = mail ? Math.max(0, Math.min(Number((out as { filed?: unknown }).filed ?? 1), MAIL_ATTACHMENTS) - 1) : 0;
  for (let i = 0; i < extra; i++) { try { await reserveIntake(sql, r.tenant_id, channel, now); } catch (e) { if (e instanceof PilotRefused) break; throw e; } }
  return "taken";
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
