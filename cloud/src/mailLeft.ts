// E-mails that became no invoice (24 Dec 2026): a mail whose file was refused, that had none, or of which one file was
// left out. The queue calls such a mail done; a person still has to look at it, so it stays in this list until one does.
//
// The database holds codes and counts only (inbound_mail.filed, left_json). Who sent it, its subject, its file names and
// its links are read from the stored e-mail, which is encrypted, each time a person opens it, and kept nowhere else.
import { headerWords, parseEml } from "../../src/lib/eml.js";
import type { LeftOut, LeftWhy } from "../../src/ap/inbox.js";
import { QUOTA_MAIL_NOTE } from "./pilot.js";
import type { Blobs, Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** The note of mail that a person's own reset of the test company set aside (./sandboxRoutes.ts): their doing, not listed. */
export const RESET_MAIL_NOTE = "set aside by the sandbox reset; not filed";
export type MailState = "no_invoice" | "partly" | "refused" | "waiting";
export type MailWhy = LeftWhy | "no_file" | "quota" | "gone" | "failed";
interface Row { id: string; received_at: string; status: string; note: string | null; filed: number | null; left_json: string | null; settled_at: string | null; settled_as: string | null; blob_key: string }
export interface MailLeft { id: string; received_at: string; state: MailState; why: MailWhy | null; files_left: number }
export interface MailSummary extends MailLeft { from: string; subject: string; files: { name: string; filed: boolean; why: MailWhy | null }[]; links: string[] }

/** A mail that is still on its way this long after it came is shown as waiting. */
const WAITING_MS = 3_600_000;
const MOST = 100;
const leftOf = (r: Row): LeftOut[] => { try { const x = JSON.parse(r.left_json ?? "[]") as unknown; return Array.isArray(x) ? x as LeftOut[] : []; } catch { return []; } };

function stateOf(r: Row, now: Date): MailLeft | null {
  if (r.settled_at || (r.status === "refused" && r.note === RESET_MAIL_NOTE)) return null;
  const left = leftOf(r), of = (state: MailState, why: MailWhy | null): MailLeft => ({ id: r.id, received_at: r.received_at, state, why, files_left: left.length });
  if (r.status === "queued") return Date.parse(r.received_at) < now.getTime() - WAITING_MS ? of("waiting", null) : null;
  if (r.status === "refused") return of("refused", r.note?.startsWith(QUOTA_MAIL_NOTE) ? "quota" : r.note?.startsWith("the stored e-mail is gone") ? "gone" : "failed");
  // Filed before these counts were kept, or by a runner that does not say: nothing is claimed about it.
  if (r.filed === null) return null;
  return r.filed === 0 ? of("no_invoice", left[0]?.why ?? "no_file") : left.length ? of("partly", left[0]!.why) : null;
}

/** The company's mails a person still has to look at, the newest first. */
export async function mailsLeft(sql: Sql, tenantId: string, now: Date): Promise<MailLeft[]> {
  const rows = await sql.all<Row>(
    `SELECT id, received_at, status, note, filed, left_json, settled_at, settled_as, blob_key FROM inbound_mail
     WHERE tenant_id = ? AND settled_at IS NULL AND (status = 'refused' OR (status = 'queued' AND received_at < ?) OR (status = 'done' AND (filed = 0 OR left_json IS NOT NULL)))
     ORDER BY received_at DESC, id LIMIT ?`, [tenantId, new Date(now.getTime() - WAITING_MS).toISOString(), MOST]);
  return rows.map((r) => stateOf(r, now)).filter((x): x is MailLeft => x !== null);
}

/** One of those mails as its sender wrote it; "none": not this company's, or nothing to look at; "gone": its bytes are not there. */
export async function mailSummary(sql: Sql, blobs: Blobs, tenantId: string, id: string, now: Date): Promise<MailSummary | "none" | "gone"> {
  const r = await new TenantDb(sql, tenantId).one<Row>("inbound_mail", { id });
  const at = r && stateOf(r, now);
  if (!r || !at) return "none";
  const bytes = await blobs.get(r.blob_key);
  if (!bytes) return "gone";
  const mail = parseEml(Buffer.from(bytes)), left = new Map(leftOf(r).map((x) => [x.n, x.why]));
  const files = mail.attachments.map((a, i) => ({ name: headerWords(a.filename, 120), filed: r.status === "done" && !left.has(i + 1), why: left.get(i + 1) ?? null }));
  // An e-invoice that was not filed has its place after the PDFs (src/ap/inbox.ts ingestEmail).
  const xml = [...left].flatMap(([n, why]) => { const f = mail.xml[n - mail.attachments.length - 1]; return f ? [{ name: headerWords(f.filename, 120), filed: false, why }] : []; });
  files.push(...xml);
  // An e-invoice's XML or the terms beside a PDF that was filed is nothing to look at; without one it is all there is.
  if (!r.filed) files.push(...mail.other.map((n) => ({ name: headerWords(n, 120), filed: false, why: "not_pdf" as const })).filter((f) => !xml.some((x) => x.name === f.name)));
  const why = at.why === "no_file" && files.length ? "not_pdf" : at.why;
  const bill = /invoice|factu|rechnung|bill|pdf|download/i;
  const links = [...mail.links].sort((a, b) => Number(bill.test(b)) - Number(bill.test(a))).slice(0, 5);
  return { ...at, why, from: headerWords(mail.from), subject: headerWords(mail.subject), files, links };
}

export const SETTLED_AS = ["uploaded", "not_invoice"] as const;
/** A person looked at it: `as` what they did. The first answer stands; "open": it is still on its way. */
export async function settleMail(sql: Sql, tenantId: string, id: string, a: { as: (typeof SETTLED_AS)[number]; by: string; now: Date }): Promise<{ as: string } | "none" | "open"> {
  const db = new TenantDb(sql, tenantId), read = () => db.one<Row>("inbound_mail", { id });
  const r = await read();
  if (!r) return "none";
  if (r.settled_as) return { as: r.settled_as };
  if (r.status === "queued") return "open";
  if (!stateOf(r, a.now)) return "none";
  await db.change(db.update("inbound_mail", { id, settled_at: null }, { settled_at: a.now.toISOString(), settled_by: a.by, settled_as: a.as }));
  return { as: (await read())?.settled_as ?? a.as };
}
