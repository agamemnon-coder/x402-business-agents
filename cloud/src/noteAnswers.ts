// The owner of the platform answers a pilot's note (28 Dec 2026, the owner: "how can I answer somebody's question?"). A note
// comes in through the Pilot desk (POST /v1/feedback); the owner reads it on the page Companies and types an answer under it.
//
//   the answer    text only: checked, bounded, kept beside the note (note_answers) and shown as text, never as HTML. At most
//                 ANSWERS_PER_NOTE under one note. The company reads it under its own note (GET /v1/feedback).
//   the mail      one to whoever sent the note, where Purser has their address and they still have access: that there is an
//                 answer, and the way to it. Never a word of the note or of the answer. What became of it is kept with the
//                 answer, so the owner reads why somebody got none.
//   the request   a note that waited for an answer (./pilotNext.ts deskAsk) no longer waits: this is that answer.
//   the mark      GET /v1/home says when this person's own notes were last answered; whether they opened it is kept in
//                 their browser, as for What's new (./consoleNews.ts), so nobody at Purser is told who read what, or when.
//
// A platform admin with their passkey only: a code by e-mail reads the notes and does not answer them (./adminMail.ts), as
// it does not close a request either. Every query names its company.
import { z } from "zod";
import type { AlertProviders } from "./alerts.js";
import { isDemoTenant } from "./guest/guest.js";
import { companyMode } from "./pilot.js";
import { holderOf } from "./platformActs.js";
import { logEvent } from "./log.js";
import { OWN_FEEDBACK, ownFeedback } from "./privacy.js";
import type { Sql } from "./store.js";

export const ANSWER_MAX = 2000, ANSWERS_PER_NOTE = 3;
/** A person's words on more lines: line ends made one kind, no other control or invisible character. */
export const NoteAnswer = z.object({ text: z.string().max(ANSWER_MAX * 2).transform((s) => s.replace(/\r\n?/g, "\n").replace(/[\p{Cc}\p{Cf}]/gu, (x) => ("\n\t\u200d".includes(x) ? x : "")).trim()).pipe(z.string().min(1).max(ANSWER_MAX)) }).strict();

/** What became of the mail: taken by the mail service; no address; no access any more; this cloud mails nothing; not taken. Null: it was never written down. */
export type NoteMail = "sent" | "no_address" | "no_access" | "no_provider" | "not_sent";
/** A yes, a maybe or a choice about being counted, or that they saw enough, filed among the notes (POST /v1/feedback, kind answer, count or enough): a press, not a note. */
const PRESSED = "(f.text LIKE '[answer]%' OR f.text LIKE '[answer · %' OR f.text LIKE '[count]%' OR f.text LIKE '[count · %' OR f.text LIKE '[enough]%' OR f.text LIKE '[enough · %')";
export class NoteAnswerRefused extends Error {
  constructor(readonly status: 404 | 409, readonly code: string, message: string) { super(message); }
}
interface Row { tenant_id: string; note_id: string; n: number; text: string; by_admin: string; at: string; mail: NoteMail | null }

/** The one who sent a note: the person themselves, or the maker of the key it came with. Null: a key that is nobody's. */
async function senderOf(sql: Sql, tenantId: string, actor: string): Promise<{ id: string; email: string | null; language: string | null; gone: boolean } | null> {
  const u = await sql.first<{ id: string; email: string | null; language: string | null; erased_at: string | null; deactivated_at: string | null }>(`SELECT u.id, u.email, u.language, u.erased_at, a.deactivated_at FROM users u LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id
    WHERE u.tenant_id = ? AND u.id = COALESCE((SELECT created_by_user FROM api_keys WHERE tenant_id = ? AND id = ? AND purpose IS NULL), ?)`, [tenantId, tenantId, actor, actor]);
  return u && { id: u.id, email: u.email, language: u.language, gone: !!(u.erased_at || u.deactivated_at) };
}

/** The mail: that there is an answer, and one link. The words themselves are read after logging in. */
export const answerMail = (nl: boolean, link: string): { subject: string; text: string } => nl
  ? { subject: "[Purser] Er is een antwoord op je bericht", text: `Hoi,\n\nMax heeft geantwoord op een bericht dat je in Purser stuurde.\n\nLees het hier: ${link}\n\nJe logt eerst in. Het antwoord zelf staat niet in deze mail.` }
  : { subject: "[Purser] There is an answer to your note", text: `Hi,\n\nMax answered a note that you sent in Purser.\n\nRead it here: ${link}\n\nYou log in first. The answer itself is not in this mail.` };

export interface NoteAnswerEnv { sql: Sql; origin: string; alerts?: AlertProviders | undefined }
/** Keeps one answer under one note of one company, and tells its sender. The write itself decides: the note is this company's, the company is open, there is room. */
export async function answerNote(env: NoteAnswerEnv, a: { tenantId: string; noteId: string; text: string; admin: string }, now: Date): Promise<{ n: number; at: string; by: string; text: string; mail: NoteMail }> {
  const { sql } = env, { tenantId: t, noteId } = a, at = now.toISOString();
  if (isDemoTenant(t)) throw new NoteAnswerRefused(409, "demo_company", "the demo company's visitors are strangers to each other: none of them reads a note there, so none would read an answer");
  const put = await sql.run(`INSERT INTO note_answers (tenant_id, note_id, n, text, by_admin, at)
    SELECT f.tenant_id, f.id, (SELECT COUNT(*) + 1 FROM note_answers WHERE tenant_id = ? AND note_id = ?), ?, ?, ? FROM pilot_feedback f JOIN tenants t ON t.id = f.tenant_id
    WHERE f.tenant_id = ? AND f.id = ? AND t.closed_at IS NULL AND NOT ${PRESSED}
      AND (SELECT COUNT(*) FROM note_answers WHERE tenant_id = ? AND note_id = ?) < ? AND NOT EXISTS (SELECT 1 FROM note_answers WHERE tenant_id = ? AND note_id = ? AND text = ?)`,
  [t, noteId, a.text, a.admin, at, t, noteId, t, noteId, ANSWERS_PER_NOTE, t, noteId, a.text]);
  const note = await sql.first<{ by_actor: string; text: string; closed_at: string | null; language: string | null }>("SELECT f.by_actor, f.text, t.closed_at, t.language FROM pilot_feedback f JOIN tenants t ON t.id = f.tenant_id WHERE f.tenant_id = ? AND f.id = ?", [t, noteId]);
  const mine = await sql.all<{ n: number; text: string }>("SELECT n, text FROM note_answers WHERE tenant_id = ? AND note_id = ? ORDER BY n", [t, noteId]);
  if (put.changes !== 1) {
    if (!note) throw new NoteAnswerRefused(404, "not_found", "this company has no such note: it was never there, or the person who sent it was erased");
    if (note.closed_at) throw new NoteAnswerRefused(409, "company_closed", "this company is closed: nobody there can read an answer");
    if (mine.some((x) => x.text === a.text)) throw new NoteAnswerRefused(409, "same_answer", "this answer stands under the note already");
    if (mine.length >= ANSWERS_PER_NOTE) throw new NoteAnswerRefused(409, "answers_full", `a note takes at most ${ANSWERS_PER_NOTE} answers: go on by mail or phone`);
    throw new NoteAnswerRefused(409, "not_a_note", "that is a choice somebody pressed, not a note: there is nothing to answer");
  }
  const n = mine.find((x) => x.text === a.text)!.n;
  await sql.run("UPDATE pilot_next SET handled_at = ?, handled_by = ? WHERE tenant_id = ? AND id = ? AND handled_at IS NULL", [at, `platform:${a.admin}`, t, noteId]);
  const mail = await tellSender(env, t, note!, `${noteId}:${n}`);
  await sql.run("UPDATE note_answers SET mail = ? WHERE tenant_id = ? AND note_id = ? AND n = ?", [mail, t, noteId, n]);
  logEvent(mail === "not_sent" ? "warn" : "info", "note_answered", { tenant: t, note: noteId, n, mail }, now);
  return { n, at, by: holderOf(a.admin), text: a.text, mail };
}

async function tellSender(env: NoteAnswerEnv, tenantId: string, note: { by_actor: string; language: string | null }, key: string): Promise<NoteMail> {
  const who = await senderOf(env.sql, tenantId, note.by_actor), email = env.alerts?.email;
  if (who?.gone) return "no_access";
  if (!who?.email) return "no_address";
  if (!email) return "no_provider";
  // Your pilot is a test company's page; any other company reads it from Home.
  const link = `${env.origin.replace(/\/$/, "")}/#/${(await companyMode(env.sql, tenantId))?.sandbox ? "pilot" : "overview"}`;
  try { return (await email.send({ to: who.email, ...answerMail((who.language ?? note.language) === "nl", link), idempotencyKey: `note-answer:${tenantId}:${key}`, tenant: tenantId, about: "note.answered" })).ok ? "sent" : "not_sent"; } catch { return "not_sent"; }
}

/** One note as the platform's owner reads it, of whichever company (./app.ts GET /v1/admin/feedback, a platform admin only). */
export interface OwnerNote { tenant_id: string; company: string | null; closed: number; id: string; by_actor: string; text: string; at: string }
/** Those notes, each with its answers; `open`: somebody there can still read one. */
export async function withAnswers(sql: Sql, notes: OwnerNote[]) {
  const said = await sql.all<Row>("SELECT tenant_id, note_id, n, text, by_admin, at, mail FROM note_answers WHERE tenant_id IN (SELECT value FROM json_each(?)) ORDER BY n", [JSON.stringify([...new Set(notes.map((x) => x.tenant_id))])]);
  return notes.map(({ closed, ...x }) => ({ ...x, open: closed === 0 && x.company !== null && !isDemoTenant(x.tenant_id), answers: said.filter((s) => s.tenant_id === x.tenant_id && s.note_id === x.id).map((s) => ({ n: s.n, text: s.text, by: holderOf(s.by_admin), at: s.at, mail: s.mail })) }));
}

/** A company's own notes, the newest first, each with what was answered; one that was answered stays in the list, however old. */
export async function notesOf(sql: Sql, tenantId: string): Promise<{ id: string; text: string; at: string; answers: { text: string; at: string }[] }[]> {
  const said = await sql.all<Pick<Row, "note_id" | "text" | "at">>("SELECT note_id, text, at FROM note_answers WHERE tenant_id = ? ORDER BY n", [tenantId]);
  const notes = await sql.all<{ id: string; text: string; at: string }>(`SELECT id, text, at FROM pilot_feedback WHERE tenant_id = ? AND (id IN (SELECT id FROM pilot_feedback WHERE tenant_id = ? ORDER BY at DESC LIMIT 50)
    OR id IN (SELECT note_id FROM note_answers WHERE tenant_id = ?)) ORDER BY at DESC LIMIT 200`, [tenantId, tenantId, tenantId]);
  return notes.map((x) => ({ ...x, answers: said.filter((s) => s.note_id === x.id).map((s) => ({ text: s.text, at: s.at })) }));
}

/** When a note of this person was last answered; null: never, or nobody is logged in (a key). */
export async function answeredAt(sql: Sql, tenantId: string, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  return (await sql.first<{ at: string | null }>(`SELECT MAX(at) AS at FROM note_answers WHERE tenant_id = ? AND note_id IN (SELECT id FROM pilot_feedback WHERE tenant_id = ? AND ${OWN_FEEDBACK})`, [tenantId, tenantId, ...ownFeedback(tenantId, userId)]))?.at ?? null;
}
