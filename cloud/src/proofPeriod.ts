// One file with all proof of a period (24 Dec 2026; Records, Monthly): a month, a quarter or a year in one zip. In it: a
// page to start with, the payments with each one's dossier and what its approval stands on (a passkey's signature on the
// payment, or over its batch or the limit code kept to, whose dossier is then in signed/), the rules that changed, what was
// held or refused, the access reviews, the monthly reports, the data breaches, what the Cloud recorded about access and
// settings, the period's own run of the audit log, and the SHA-256 of every file; signed by the company's export key when
// this cloud has one (./pqSigning.ts), else hashes alone, and the page says which.
//
// Built in parts, as the staged export (./exports.ts), whose table, store, day's life and one-use links it uses: the
// owner's page asks for the next part until it is ready. How large a period may be is set below (MAX_PAYMENTS, MAX_ROWS);
// one near that size has not been tried. A build stands as long as parts keep coming, for a day at most. Its rows are "xp_…" in `exports`: no
// export of the company's data, so it never lets a company offboard and never holds up the staged export.
//
// Who: a signed-in owner with a fresh passkey assertion; only the one who started it goes on with it. The file becomes
// ready in the same write as the security event that every owner reads, so there is no link to a file nobody could know of.
// No file is made over an audit log that does not verify: the answer names the row. It holds names and bank details, and it
// is no audit opinion: it says what the records say. Every query carries the tenant id.
import { z } from "zod";
import { signManifest } from "../../src/crypto/cloudExportManifest.js";
import type { ProofOutline } from "../../src/audit/proofPeriod.js";
import type { PackEvent } from "../../src/audit/pack.js";
import type { PaymentDossier } from "../../src/dossier/dossier.js";
import { csvCell } from "../../src/lib/csv.js";
import { dlpExportRow } from "../../src/lib/dlp.js";
import { zipEnd, zipPart, type ZipEntry } from "../../src/lib/zip.js";
import { SIGNED_KIND } from "./accessReviewSign.js";
import { randomToken, sha256Hex } from "./crypto.js";
import type { EngineApi } from "./engine/api.js";
import { EXPORT_KEEP_HOURS, signedLink, sweepExports } from "./exports.js";
import { incidentsOf } from "./incidents.js";
import { logEvent } from "./log.js";
import { buildDigest, keptDigest, monthOf } from "./monthlyDigest.js";
import { noticeEvent, tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { companySigner } from "./pqSigning.js";
import { HOW_APPROVED, HOW_TO_CHECK, START_HERE, type Kind, type ProofFacts } from "./proofWords.js";
import type { Blobs, Sql } from "./store.js";
import { TenantDb, WriteConflict } from "./tenant.js";

export const PROOF_FORMAT = "purser-proof-of-a-period/v1";
export const ProofBody = z.object({ period: z.string().max(10), lang: z.enum(["en", "nl"]).optional() }).strict();
/** One part: this many rows of the log, or this many payments. */
export const ROWS_A_PART = 2000, PAYMENTS_A_PART = 20;
/** More than this is asked for by the quarter or the month. */
export const MAX_PAYMENTS = 1000, MAX_ROWS = 100_000, MAX_EVENTS = 20_000;

export class ProofRefused extends Error {
  constructor(readonly status: 400 | 404 | 409 | 413 | 503, readonly code: string, message: string) { super(message); }
}

/** "2026-11", "2026-Q4" or "2026" as its first and last day, and its months; null: no period, or one that has not begun. */
export function periodOf(text: string, now: Date): { from: string; to: string; months: string[] } | null {
  const m = /^(20\d\d)(?:-(0[1-9]|1[0-2])|-Q([1-4]))?$/.exec(text);
  if (!m) return null;
  const y = m[1]!, first = m[2] ? Number(m[2]) : m[3] ? Number(m[3]) * 3 - 2 : 1, n = m[2] ? 1 : m[3] ? 3 : 12;
  const months = Array.from({ length: n }, (_, i) => `${y}-${String(first + i).padStart(2, "0")}`);
  if (months[0]! > monthOf(now)) return null;
  const last = months.at(-1)!, days = new Date(Date.UTC(Number(y), Number(last.slice(5)), 0)).getUTCDate();
  return { from: `${months[0]}-01`, to: `${last}-${days}`, months: months.filter((x) => x <= monthOf(now)) };
}

interface State {
  proof: 1; period: string; from: string; to: string; months: string[]; lang: "en" | "nl"; at: string;
  /** When the last part was finished (or it was started): ./exports.ts sweeps a build that stands still. */
  last: string;
  outline: Omit<ProofOutline, "payments">; payments: number;
  /** Where the log and the payments stand, and the zip so far: its parts' names, its size and its number of files. */
  seq: number; head: string; paid: number; parts: string[]; offset: number; files: number;
  /** The batches and signed limits whose dossiers are in the zip already (signed/<id>/): each once. */
  signed: string[];
}
interface Row { id: string; status: string; created_by: string; parts_json: string; created_at: string }
/** What a part leaves for the last one: its files' hashes and directory lines, and the lines of the lists. */
interface Left { sums: [string, string][]; directory: string; payments: string[]; rules: string[]; held: string[]; kinds: Kind[]; unsigned: number }

const key = (tenantId: string, id: string, name: string) => `exports/${tenantId}/${id}/${name}.json`;
const enc = new TextEncoder(), dec = new TextDecoder();
const line = (cells: (string | number | null | undefined)[]) => cells.map(csvCell).join(",");
const csv = (head: string, lines: string[]) => [head, ...lines, ""].join("\r\n");
const jsonFile = (v: unknown) => JSON.stringify(v, null, 2) + "\n";

async function drop(blobs: Blobs, tenantId: string, id: string): Promise<void> {
  for (const k of await blobs.list(`exports/${tenantId}/${id}/`)) await blobs.delete(k);
}

/** What is left to do, as parts: for the page's line. */
const total = (s: State) => Math.ceil(s.outline.rows / ROWS_A_PART) + Math.ceil(s.payments / PAYMENTS_A_PART) + 1;

/** Starts one: the period checked, the whole audit log verified. An owner's earlier one in the making or ready ends. */
export async function startProof(sql: Sql, blobs: Blobs, engine: EngineApi | null, a: { tenantId: string; by: string; period: string; lang: "en" | "nl"; now: Date }): Promise<{ id: string; period: string; done: number; of: number }> {
  const p = periodOf(a.period, a.now);
  if (!p) throw new ProofRefused(400, "no_period", "period is a month (2026-11), a quarter (2026-Q4) or a year (2026) that has begun");
  if (!engine) throw new ProofRefused(404, "no_engine", "this company has no payments in Purser yet");
  const large = () => new ProofRefused(413, "too_large", "this period holds too much for one file: ask for it by the quarter or the month");
  const r = await engine.proofOutline({ from: p.from, to: p.to }, MAX_ROWS);
  if (!r.ok && r.rows !== undefined) throw large();
  if (!r.ok) throw new ProofRefused(409, "chain_broken", `no file was made: ${r.reason}`);
  const { payments, ...outline } = r.outline;
  if (payments.length > MAX_PAYMENTS || outline.rows > MAX_ROWS) throw large();
  await sweepExports(sql, blobs, a.now, a.tenantId);
  const t = new TenantDb(sql, a.tenantId), iso = a.now.toISOString(), id = `xp_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`;
  for (const old of (await t.select<Row>("exports", { status: { in: ["ready", "building"] } })).filter((x) => x.id.startsWith("xp_"))) {
    await t.apply([t.update("exports", { id: old.id }, { status: "expired" })]);
    await drop(blobs, a.tenantId, old.id);
  }
  const s: State = { proof: 1, period: a.period, from: p.from, to: p.to, months: p.months, lang: a.lang, at: iso, last: iso, outline, payments: payments.length,
    seq: outline.first_seq - 1, head: outline.before_head, paid: 0, parts: [], offset: 0, files: 0, signed: [] };
  await blobs.put(key(a.tenantId, id, "payments"), enc.encode(JSON.stringify(payments)), { kind: "export" });
  await t.apply([t.insert("exports", { id, status: "building", created_at: iso, expires_at: new Date(a.now.getTime() + EXPORT_KEEP_HOURS * 3_600_000).toISOString(), created_by: a.by, parts_json: JSON.stringify(s), bytes: 0, downloaded_at: null })]);
  return { id, period: a.period, done: 0, of: total(s) };
}

const PAID_HEAD = "payment,invoice,payee,amount,currency,status,filed_at,decided_by,method,decided_at,approved_how,signature_in,terms_sha256";
const EVENT_HEAD = "row,at,what,about,by,details";
const eventLine = (e: PackEvent) => line([e.seq, e.ts, e.event, e.subject, e.actor, JSON.stringify(e.payload)]);
/** What the payment stands on: never "signed" for one no person signed. */
const kindOf = (d: PaymentDossier): Kind => d.signature.verifies && d.signature.by ? d.signature.by : d.approvals.some((x) => x.decision === "APPROVED") ? "broken" : "none";
/** Whether a dossier holds a passkey's approval that can be checked from the file alone. */
const holdsSignature = (d: PaymentDossier | null): boolean => !!d && d.signature.by === "passkey" && d.approvals.some((x) => x.passkeys.some((k) => k.outcome === "APPROVED" && k.receipt));
const folder = (id: string) => id.replace(/[^A-Za-z0-9._-]+/g, "_");
function paidLine(id: string, d: PaymentDossier, how: string, where: string): string {
  const a = d.approvals.at(-1);
  return line([id, d.checks.invoices.map((i) => i.id).join(" "), d.payment.payee, d.payment.amount, d.payment.currency, d.payment.status, d.payment.created_at, a?.approver, a?.method, a?.at, how, where, d.terms.sha256]);
}

type Made = { status: "building"; done: number; of: number } | { status: "ready"; url: string; link_expires_at: string; files: number; bytes: number; signed: boolean };

/** Makes the next part, for the owner who started it. The last one closes the zip and answers its link, good once. */
export async function nextPart(env: { sql: Sql; blobs: Blobs; origin: string; sessionSecret: string } & OwnerNoticeEnv, engine: EngineApi | null, a: { tenantId: string; by: string; id: string; now: Date }): Promise<Made> {
  const { sql, blobs } = env, t = new TenantDb(sql, a.tenantId);
  await sweepExports(sql, blobs, a.now, a.tenantId);
  const row = a.id.startsWith("xp_") ? await t.one<Row>("exports", { id: a.id }) : null;
  if (!row || row.created_by !== a.by || !engine) throw new ProofRefused(404, "not_found", "no such file in the making");
  if (row.status !== "building") throw new ProofRefused(409, "ended", "this file is no longer in the making: start again");
  const s = JSON.parse(row.parts_json) as State;
  s.last = a.now.toISOString();
  const end = async (e: ProofRefused): Promise<never> => { await t.apply([t.update("exports", { id: a.id }, { status: "failed" })]); await drop(blobs, a.tenantId, a.id); throw e; };
  const files: ZipEntry[] = [];
  const left: Left = { sums: [], directory: "", payments: [], rules: [], held: [], kinds: [], unsigned: 0 };
  const lastRow = s.outline.first_seq + s.outline.rows - 1;
  let closing: { signed: boolean } | null = null;
  if (s.seq < lastRow) {
    const r = await engine.proofRows({ from: { seq: s.seq, head: s.head }, to: lastRow, limit: ROWS_A_PART });
    if (!r.ok) return end(new ProofRefused(409, "chain_broken", `no file was made: ${r.reason}`));
    // A row missing is a log that changed since the outline: no file either.
    if (r.rows.length !== Math.min(ROWS_A_PART, lastRow - s.seq)) return end(new ProofRefused(409, "chain_broken", `no file was made: the audit log misses rows after row ${s.seq}`));
    files.push({ path: `audit/log-${String(s.parts.length + 1).padStart(4, "0")}.jsonl`, content: r.rows.map((x) => JSON.stringify(x)).join("\n") + "\n" });
    left.rules = r.rules.map(eventLine); left.held = r.held.map(eventLine);
    s.seq = r.rows.at(-1)!.seq; s.head = r.rows.at(-1)!.row_hash;
  } else if (s.paid < s.payments) {
    const ids = JSON.parse(dec.decode((await blobs.get(key(a.tenantId, a.id, "payments")))!)) as string[];
    for (const id of ids.slice(s.paid, s.paid + PAYMENTS_A_PART)) {
      const [d, pdf] = [await engine.dossier(id), await engine.dossierPdf(id)];
      if (!d || !pdf) return end(new ProofRefused(409, "changed", `no file was made: payment ${id} could not be read`));
      const at = `payments/${folder(id)}`;
      files.push({ path: `${at}/dossier.json`, content: jsonFile(d) }, { path: `${at}/dossier.pdf`, content: pdf });
      // Its signature may be over a batch, or over the limit code kept to: that dossier goes along, from whatever day it is.
      const on = d.signature.verifies ? d.signature.signed_in : null, signed = on ? await engine.dossier(on) : d;
      if (on && !signed) return end(new ProofRefused(409, "changed", `no file was made: ${on}, which payment ${id} stands on, could not be read`));
      const over = on ? `signed/${folder(on)}/dossier.json` : `${at}/dossier.json`;
      if (on && !s.signed.includes(on)) { files.push({ path: over, content: jsonFile(signed) }); s.signed.push(on); }
      const kind = kindOf(d), where = holdsSignature(signed) ? over : "";
      left.payments.push(paidLine(id, d, HOW_APPROVED[s.lang][kind], where));
      left.kinds.push(kind);
      if (!where && (kind === "passkey" || kind === "batch" || kind === "limit")) left.unsigned++;
    }
    s.paid += PAYMENTS_A_PART;
  } else closing = await lastFiles(env, a, s, files);

  const part = zipPart(files, s.at, s.offset, new Set()), name = `z${s.parts.length + 1}-${randomToken(6).replace(/[^A-Za-z0-9]/g, "x")}`;
  s.offset += part.bytes.length; s.files += files.length; s.parts.push(name);
  let bytes: Uint8Array = part.bytes;
  if (closing) {
    const dirs = await Promise.all(s.parts.slice(0, -1).map(async (p) => Buffer.from((await leftOf(blobs, a.tenantId, a.id, p)).directory, "base64")));
    bytes = Buffer.concat([part.bytes, zipEnd([...dirs, part.directory], s.files, s.offset)]);
  } else {
    for (const f of files) left.sums.push([f.path, await sha256Hex(typeof f.content === "string" ? enc.encode(f.content) : f.content)]);
    left.directory = part.directory.toString("base64");
    await blobs.put(key(a.tenantId, a.id, `${name}-left`), enc.encode(JSON.stringify(left)), { kind: "export" });
  }
  await blobs.put(key(a.tenantId, a.id, name), bytes, { kind: "export" });
  // Two pages asking at once: the second one's part is not kept, and the state is as the first left it.
  const size = closing ? s.offset + bytes.length - part.bytes.length : s.offset;
  const next = t.update("exports", { id: a.id, status: "building", parts_json: row.parts_json }, { status: closing ? "ready" : "building", parts_json: JSON.stringify(s), bytes: size });
  const undo = async (e: ProofRefused): Promise<never> => { await blobs.delete(key(a.tenantId, a.id, name)); if (!closing) await blobs.delete(key(a.tenantId, a.id, `${name}-left`)); throw e; };
  const moved = () => new ProofRefused(409, "ended", "this file changed meanwhile: go on from where it stands, or start again");
  if (!closing) return (await t.change(next)) === 1 ? { status: "building", done: s.parts.length, of: total(s) } : undo(moved());
  // The event every owner reads and the file being ready are one write: the event's time is empty, which the table
  // refuses, once the row is not the one this part was made from. No event, no file and no link: it can be asked again.
  const notice = { kind: "records.proof_made", actor: a.by, detail: { period: s.period, files: String(s.files), payments: String(s.payments) } };
  let event: Awaited<ReturnType<typeof noticeEvent>>;
  try {
    event = await noticeEvent(sql, a.tenantId, notice, a.now);
    await t.apply([{ sql: `INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, (SELECT ? WHERE EXISTS (SELECT 1 FROM exports WHERE tenant_id = ? AND id = ? AND status = 'building' AND parts_json = ?)), ?, ?, ?)`,
      params: [a.tenantId, event.id, event.at, a.tenantId, a.id, row.parts_json, event.kind, event.actor, event.detail_json] }, next]);
  } catch (e) {
    if (e instanceof WriteConflict) return undo(moved());
    logEvent("error", "proof_not_told", { tenant: a.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, a.now);
    return undo(new ProofRefused(503, "not_told", "the other owners could not be told of this file, so there is no link yet: try again in a moment"));
  }
  await tellEveryOwner(env, a.tenantId, { ...notice, hook: "security.records_proof_made", event: false, mail: { key: event.id } }, a.now);
  const l = await signedLink(env.origin, env.sessionSecret, a.tenantId, a.id, "zip", a.now);
  return { status: "ready", url: l.url, link_expires_at: l.expires_at, files: s.files, bytes: size, signed: closing.signed };
}

/** An event's details; what the redaction left as no JSON stays its text. */
const detailOf = (text: string): object => { try { return JSON.parse(text) as object; } catch { return { details: text }; } };

const leftOf = async (blobs: Blobs, tenantId: string, id: string, part: string): Promise<Left> => JSON.parse(dec.decode((await blobs.get(key(tenantId, id, `${part}-left`)))!)) as Left;

/** The last part: the lists, what the Cloud itself holds of the period, the two pages, the hashes and their signature. */
async function lastFiles(env: { sql: Sql; blobs: Blobs }, a: { tenantId: string; by: string; id: string; now: Date }, s: State, files: ZipEntry[]): Promise<{ signed: boolean }> {
  const { sql, blobs } = env, t = new TenantDb(sql, a.tenantId);
  const lefts: Left[] = [];
  for (const p of s.parts) lefts.push(await leftOf(blobs, a.tenantId, a.id, p));
  const from = `${s.from}T00:00:00.000Z`, to = `${s.to}T23:59:59.999Z`;
  const names = new Map((await t.select<{ id: string; display_name: string; erased_at: string | null }>("users", {})).map((u) => [u.id, u.erased_at ? "[erased]" : u.display_name]));
  // As the company's own export has them (../../src/lib/dlp.ts): no credential of a known form and no card number leaves.
  const events = (await sql.all<{ at: string; kind: string; actor: string; detail_json: string }>("SELECT at, kind, actor, detail_json FROM security_events WHERE tenant_id = ? AND at >= ? AND at <= ? ORDER BY at, id LIMIT ?", [a.tenantId, from, to, MAX_EVENTS + 1])).map((e) => dlpExportRow("security_events", { ...e }) as typeof e);
  const cut = events.length > MAX_EVENTS;
  const reviews = events.filter((e) => e.kind === SIGNED_KIND).map((e) => ({ at: e.at, by: e.actor, name: names.get(e.actor) ?? null, ...detailOf(e.detail_json) }));
  const incidents = (await incidentsOf(sql, a.tenantId, a.now)).filter((i) => i.lines.some((l) => l.at >= from && l.at <= to));
  for (const month of s.months) {
    const kept = await keptDigest(sql, a.tenantId, month);
    files.push({ path: `monthly/${month}.json`, content: jsonFile(kept ?? { made_now: a.now.toISOString(), digest: await buildDigest(sql, a.tenantId, month) }) });
  }
  const pick = (k: "payments" | "rules" | "held") => lefts.flatMap((l) => l[k]);
  const paid = pick("payments"), rules = pick("rules"), held = pick("held");
  const signer = companySigner(a.tenantId, "exportManifest");
  const company = (await sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [a.tenantId]))?.name ?? "";
  const facts: ProofFacts = { company, period: s.period, from: s.from, to: s.to, running: s.months.includes(monthOf(a.now)), made_at: s.at, by: names.get(a.by) ?? a.by, payments: paid.length, kinds: lefts.flatMap((l) => l.kinds), unsigned: lefts.reduce((n, l) => n + l.unsigned, 0), signed: s.signed.length,
    rules: rules.length, held: held.length, reviews: reviews.length, incidents: incidents.length, months: s.months.length, events: Math.min(events.length, MAX_EVENTS), cut,
    first_row: s.outline.first_seq, rows: s.outline.rows, before: s.outline.before_head, head: s.outline.head, log_rows: s.outline.log_rows, log_head: s.outline.log_head, key_id: signer?.key_id ?? null };
  files.push(
    { path: "payments.csv", content: csv(PAID_HEAD, paid) }, { path: "rules.csv", content: csv(EVENT_HEAD, rules) }, { path: "held-and-refused.csv", content: csv(EVENT_HEAD, held) },
    { path: "access-reviews.json", content: jsonFile(reviews) }, { path: "incidents.json", content: jsonFile(incidents) },
    { path: "cloud-events.csv", content: csv("at,what,by,name,details", events.slice(0, MAX_EVENTS).map((e) => line([e.at, e.kind, e.actor, names.get(e.actor), e.detail_json]))) },
    { path: "START-HERE.txt", content: START_HERE[s.lang](facts) }, { path: "HOW-TO-CHECK.txt", content: HOW_TO_CHECK[s.lang](facts) });
  const sums = lefts.flatMap((l) => l.sums);
  for (const f of files) sums.push([f.path, await sha256Hex(typeof f.content === "string" ? enc.encode(f.content) : f.content)]);
  if (signer) {
    const m = jsonFile(signManifest({ format: PROOF_FORMAT, tenant: { id: a.tenantId, name: company }, period: s.period, from: s.from, to: s.to, made_at: s.at, parts: sums.map(([path, sha256]) => ({ path, sha256 })) }, signer));
    files.push({ path: "signature.json", content: m });
    sums.push(["signature.json", await sha256Hex(enc.encode(m))]);
  }
  files.push({ path: "SHA256SUMS.txt", content: sums.map(([path, sha]) => `${sha}  ${path}\n`).join("") });
  return { signed: !!signer };
}
