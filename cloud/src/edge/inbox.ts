// Inbound invoices by e-mail, through a Cloudflare Queue (developers.cloudflare.com/queues): where the cloud runs the
// company's engine, a supplier's e-mail to <slug>@<MAIL_DOMAIN> is filed into that engine without anyone waiting on it.
//
//   e-mail ──► the Worker's email handler: stored as it always was (cloud/src/mail.ts, inbound_mail 'queued'),
//              then one message { tenant_id, mail_id } on INBOX_QUEUE; the sender's delivery never waits on the engine
//   INBOX_QUEUE ──► the Worker's queue handler (fileMail): the stored e-mail through the engine's own inbox (each
//              PDF attached is filed, read and checked), and the inbound_mail row marked done or refused, with a note
//
// Never twice: only a row still 'queued' is filed and it is marked once (the update takes it from 'queued'); and should
// a message come again after the engine took the e-mail but before the row was marked, the engine's inbox answers
// duplicate_document for each PDF it already holds (by its SHA-256), so nothing is filed twice.
//
// Retries: a failure that is not the inbox's own refusal (the engine did not answer, the store was away) is retried
// by the queue, later each time, MAIL_ATTEMPTS times in all; then the row is marked refused with the reason, which is
// the dead-letter state a person sees (GET /v1/mail lists queued mail; the row keeps its note). The queue's own
// dead-letter queue (cloud/wrangler.jsonc) only holds what this code could not even mark.
//
// Off unless bound: without INBOX_QUEUE, or without the engine, mail waits for the company's runner as before.
// Test money only, like the engine. A hands-on visitor's company (t_try_) takes no mail.
import { logEvent, redact } from "../log.js";
import { SealError } from "../sealed.js";
import type { Blobs, Sql } from "../store.js";
import type { EngineApi } from "../engine/api.js";
import { inboxRefusal } from "../engine/inboxRefusal.js";
import { slugOf } from "../mail.js";
import { senderAddressOf, senderAuthOf, senderAuthWords } from "../mailAuth.js";
import { TenantDb } from "../tenant.js";
import { NEW_SENDER_MAIL_NOTE, PilotRefused, QUOTA_MAIL_NOTE, reserveIntake } from "../pilot.js";
import { isGateRefusal, ownInvoicesRefusal, requireOwnInvoicesOpen } from "../pilotAgreement.js";
import { requireOpenPilot } from "../pilotWindow.js";
import { afterFiled } from "../selfPayRun.js";
import { newSender, nextOfWaiting, type NewSender } from "./newSenders.js";

export interface MailJob { tenant_id: string; mail_id: string }
/** The Queue binding's producer side, as used here. */
export interface MailQueue { send(body: MailJob): Promise<unknown> }
/** One message as the queue handler gets it. */
export interface QueuedMessage { body: unknown; attempts: number; ack(): void; retry(o?: { delaySeconds?: number }): void }

/** Attempts in all before the row is marked refused (the consumer's max_retries in cloud/wrangler.jsonc is higher). */
export const MAIL_ATTEMPTS = 5;
const ID = /^[A-Za-z0-9_-]{1,120}$/;

/** After the e-mail handler stored a message: one message on the queue for the company it was for. */
export async function enqueueMail(sql: Sql, queue: MailQueue, a: { to: string; domain: string; mailId: string }): Promise<boolean> {
  const slug = slugOf(a.to, a.domain);
  const tenant = slug ? await sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = ? AND closed_at IS NULL", [slug]) : null;
  if (!tenant || tenant.id.startsWith("t_try_")) return false;
  await queue.send({ tenant_id: tenant.id, mail_id: a.mailId });
  return true;
}

/**
 * The daily job: e-mail still queued an hour after it came is put on the queue again (a send that failed after the
 * e-mail was stored, a message the queue lost, or e-mail that waited for the company's agreement to be recorded). Safe:
 * a row that is no longer queued is left alone by fileMail. A company whose own invoices are still refused
 * (../pilotAgreement.ts) is passed over, so its waiting e-mail never takes another company's place in the day's `max`. One
 * whose record cannot be read, or whose message the queue does not take, waits for the next day; the others go on.
 * E-mail that waits for a place of the new senders' (./newSenders.ts) comes after all of that and has a `max` of its own,
 * shared out between the companies whose e-mail can be filed now, ten each at least: junk sent to one company never takes
 * another's place, and that of a pilot that stands still (../pilotWindow.ts) stays where it is and takes no share.
 */
export async function requeueWaitingMail(sql: Sql, queue: MailQueue, now: Date, max = 200): Promise<number> {
  const before = new Date(now.getTime() - 3_600_000).toISOString();
  const OF_NEW = `substr(COALESCE(m.note, ''), 1, ${NEW_SENDER_MAIL_NOTE.length}) = ?`;
  const waitingAt = async (which: string): Promise<string[]> => (await sql.all<{ tenant_id: string }>(
    `SELECT m.tenant_id FROM inbound_mail m JOIN tenants t ON t.id = m.tenant_id
     WHERE m.status = 'queued' AND m.received_at < ? AND ${which} AND t.closed_at IS NULL AND m.tenant_id NOT LIKE 't\\_try\\_%' ESCAPE '\\'
     GROUP BY m.tenant_id ORDER BY MIN(m.received_at)`, [before, NEW_SENDER_MAIL_NOTE])).map((r) => r.tenant_id);
  const each = async (tenants: readonly string[], run: (tenantId: string) => Promise<void>): Promise<void> => {
    for (const t of tenants) {
      try { await run(t); } catch (e) {
        logEvent("error", "inbox_requeue_company_failed", { tenant: t, error: redact(e instanceof Error ? e.message : String(e)).slice(0, 200) }, now);
      }
    }
  };
  let sent = 0;
  const send = async (tenant_id: string, ids: readonly string[]): Promise<void> => { for (const mail_id of ids) { await queue.send({ tenant_id, mail_id }); sent += 1; } };
  await each(await waitingAt(`NOT ${OF_NEW}`), async (t) => {
    if (sent >= max || (await ownInvoicesRefusal(sql, t, now))) return;
    await send(t, (await sql.all<{ id: string }>(`SELECT m.id FROM inbound_mail m WHERE m.tenant_id = ? AND m.status = 'queued' AND m.received_at < ? AND NOT ${OF_NEW} ORDER BY m.received_at, m.id LIMIT ?`, [t, before, NEW_SENDER_MAIL_NOTE, max - sent])).map((r) => r.id));
  });
  // Who takes part is known before the `max` is shared: a pilot that ended keeps its waiting e-mail for as long as it stands
  // still, so a few of those would else leave the others the least there is, every day. Whoever has fewest comes first, and
  // what one does not need goes to the rest.
  const lists = new Map<string, string[]>();
  await each(await waitingAt(OF_NEW), async (t) => {
    if (await ownInvoicesRefusal(sql, t, now)) return;
    try { await requireOpenPilot(sql, t, now, "intake"); } catch (e) { if (e instanceof PilotRefused) return; throw e; }
    lists.set(t, await nextOfWaiting(sql, t, before));
  });
  let left = max, companies = lists.size;
  await each([...lists.keys()].sort((a, b) => lists.get(a)!.length - lists.get(b)!.length), async (t) => {
    const ids = lists.get(t)!.slice(0, Math.max(Math.min(10, max), Math.floor(left / companies)));
    companies -= 1;
    left -= ids.length;
    await send(t, ids);
  });
  return sent;
}

/** "waiting": not taken in yet, and the row still waits: the company's agreement is not recorded (../pilotAgreement.ts), the day's places for new senders are used (./newSenders.ts), or the pilot stands still and its sender was told it waits (../pilotWindow.ts). */
export type Filed = { outcome: "filed" | "refused" | "skipped" | "waiting"; note: string; /** Of a filed one: its new invoices, or the one its document has already (`here`). */ invoices?: string[]; here?: boolean } | { outcome: "retry"; note: string };

/** One queued e-mail into the company's engine; the answer says whether the queue should try it again. */
/** The most attachments one e-mail files (src/ap/inbox.ts MAX_EMAIL_ATTACHMENTS; test/pilot-sandbox.test.ts keeps them equal). */
export const MAIL_ATTACHMENTS_FILED = 20;

export async function fileMail(env: { sql: Sql; blobs: Blobs; engine: (tenantId: string) => EngineApi }, body: unknown, attempts: number): Promise<Filed> {
  const job = body as Partial<MailJob> | null;
  if (!job || typeof job.tenant_id !== "string" || typeof job.mail_id !== "string" || !ID.test(job.tenant_id) || !ID.test(job.mail_id)) return { outcome: "skipped", note: "not a message of this queue" };
  if (job.tenant_id.startsWith("t_try_")) return { outcome: "skipped", note: "a hands-on company takes no mail" };
  const db = new TenantDb(env.sql, job.tenant_id);
  const row = await db.one<{ status: string; blob_key: string; note: string | null; received_at: string }>("inbound_mail", { id: job.mail_id });
  if (!row || row.status !== "queued") return { outcome: "skipped", note: row ? `already ${row.status}` : "no such e-mail" };
  const mark = async (status: "done" | "refused", note: string, more: { filed?: number; left_json?: string } = {}): Promise<void> => {
    await db.change(db.update("inbound_mail", { id: job.mail_id!, status: "queued" }, { status, note: note.slice(0, 500), ...more }));
  };
  try {
    const bytes = await env.blobs.get(row.blob_key);
    if (!bytes) {
      await mark("refused", "the stored e-mail is gone; nothing was filed");
      return { outcome: "refused", note: "the stored e-mail is gone" };
    }
    const auth = senderAuthOf(bytes), waited = !!row.note?.startsWith(NEW_SENDER_MAIL_NOTE);
    // Whose it is comes first (24 Dec 2026, security review). Mail not shown to be the company's own never counts against
    // its invoices, so no quota refuses it: it has the day's places instead (./newSenders.ts), and past them it waits. The
    // company's own counts one invoice before it is filed (../pilot.ts reserveIntake); past the quota or the pilot's
    // window it is refused for good, with the reason, and nothing is filed.
    let fresh: NewSender | null = null, intake: () => Promise<void> = async () => {};
    const waits = async (note: string): Promise<Filed> => {
      if (fresh) await db.change(db.update("inbound_mail", { id: job.mail_id!, status: "queued" }, { note }));
      return { outcome: "waiting", note };
    };
    try {
      await requireOwnInvoicesOpen(env.sql, job.tenant_id, new Date());
      fresh = await newSender(env, job.tenant_id, bytes, auth, row.note, new Date());
      if (fresh) await requireOpenPilot(env.sql, job.tenant_id, new Date(), "intake");
      else intake = await reserveIntake(env.sql, job.tenant_id, "mail", new Date());
    } catch (q) {
      if (!(q instanceof PilotRefused)) throw q;
      // The sender was told this e-mail arrived, and what is missing is a record of Purser's: it stays waiting, off the
      // queue, until the daily job finds the record made (requeueWaitingMail).
      if (isGateRefusal(q)) return { outcome: "waiting", note: q.message };
      // The pilot stands still: a new sender's mail, and any that was told it waits, stays for when it is extended.
      if (fresh || waited) return await waits(fresh ? fresh.waits(`${q.message} This e-mail waits, nothing of it was filed, and Purser files it once the pilot is extended`) : row.note!);
      // Marked as the quota's (../pilot.ts QUOTA_MAIL_NOTE), the pilot's window included: its pages count these.
      await mark("refused", `${QUOTA_MAIL_NOTE}${q.message}`);
      return { outcome: "refused", note: q.message };
    }
    let out: { kind: string; invoice: unknown; filed_ids?: string[]; mail?: { brought: number; left: { n: number; why: string }[]; beside?: number; had?: string[] } };
    try {
      if (fresh && !(await fresh.take())) return await waits(fresh.waits());
      // Who sent it, as Cloudflare Email Routing checked on arrival (../mailAuth.ts): anything but a pass holds its invoices.
      out = await env.engine(job.tenant_id).upload({ bytes, filename: `${job.mail_id}.eml`, mime: "message/rfc822", sender_auth: senderAuthWords(auth), arrived_at: row.received_at });
    } catch (x) {
      await intake().catch(() => undefined);
      await fresh?.filed(0).catch(() => undefined);
      throw x;
    }
    const filed = Math.min(Number((out as { filed?: unknown }).filed ?? 1), MAIL_ATTACHMENTS_FILED);
    // Nothing new filed (the same file again, or an e-mail whose PDFs were all filed before): given back to the quota.
    if (out.kind === "duplicate_document" || !out.invoice) {
      await intake().catch(() => undefined);
      await fresh?.filed(0).catch(() => undefined);
    }
    // A sender the company does not know yet, or whose checks failed, is filed and shown as any other, and never counts
    // against the company's own invoices, so nobody can use up a pilot by mailing its address: ./newSenders.ts bounds it.
    else if (fresh) await fresh.filed(filed);
    // 18 Dec 2026 (red team: one e-mail with 20 invoice PDFs counted as one, so a pilot's 100 became 2,000 by mail):
    // each further invoice the e-mail filed takes its own count. They are filed already; at the limit the rest are not
    // counted past it, and from then on nothing new is taken in (../pilotWindow.ts), so one e-mail overshoots by its
    // attachments at most (20).
    else {
      for (let i = 0; i < filed - 1; i++) {
        try { await reserveIntake(env.sql, job.tenant_id, "mail", new Date()); } catch (q) { if (q instanceof PilotRefused) break; throw q; }
      }
    }
    const note = `filed by the cloud's engine (${out.kind})`;
    // 24 Dec 2026: what it brought, in counts and codes, so a mail without an invoice, or with a file left out, waits for a
    // person (../mailLeft.ts) and is not simply done.
    await mark("done", note, out.mail ? { filed: out.mail.brought, ...(out.mail.left.length ? { left_json: JSON.stringify(out.mail.left) } : {}) } : {});
    // 1 Jan 2027: and where the CFO's own signed rule allows it, its invoice is paid now, with nobody pressing anything
    // (../selfPayRun.ts). After the row is done, so a mail handed over again never comes here twice; and it never throws: the mail is filed either way.
    if (out.filed_ids?.length) await afterFiled(env, job.tenant_id, out.filed_ids, "mail", { more: !out.mail || out.mail.brought !== 1 || out.mail.left.length > 0 || !!out.mail.beside, sender: senderAddressOf(bytes) });
    const had = [...new Set(out.mail?.had ?? [])];
    return { outcome: "filed", note, ...(out.filed_ids?.length ? { invoices: out.filed_ids } : had.length ? { invoices: had, here: true } : {}) };
  } catch (e) {
    const whole = redact(e instanceof Error ? e.message : String(e)), said = whole.slice(0, 400);
    // Kept encrypted and it does not open now, or its engine has no key to keep it with (../sealedFiles.ts): the e-mail is
    // not lost to that. It stays waiting, says why, and the daily job puts it on the queue again.
    if (e instanceof SealError && attempts >= MAIL_ATTEMPTS) {
      await db.change(db.update("inbound_mail", { id: job.mail_id, status: "queued" }, { note: `waiting: ${said}`.slice(0, 500) }));
      logEvent("error", "inbox_mail_waits_for_key", { tenant: job.tenant_id, mail: job.mail_id });
      return { outcome: "skipped", note: said };
    }
    // The inbox's own refusal does not change on a retry, except while the virus check does not answer (503).
    const refused = inboxRefusal(e);
    if ((refused && refused.status !== 503) || attempts >= MAIL_ATTEMPTS) {
      const note = refused ? redact(refused.message).slice(0, 400) : `not filed after ${attempts} attempts: ${said}`;
      try { await mark("refused", note); } catch { return { outcome: "retry", note: said }; }
      logEvent("warn", "inbox_mail_refused", { tenant: job.tenant_id, mail: job.mail_id, attempts });
      return { outcome: "refused", note };
    }
    return { outcome: "retry", note: said };
  }
}

/** The Worker's queue handler: each message filed, acknowledged, or retried later (30 s, then 60 s, ...). */
export async function consumeMail(env: { sql: Sql; blobs: Blobs; engine: (tenantId: string) => EngineApi }, messages: readonly QueuedMessage[]): Promise<void> {
  for (const m of messages) {
    let out: Filed;
    try { out = await fileMail(env, m.body, m.attempts); } catch (e) { out = { outcome: "retry", note: e instanceof Error ? e.message : String(e) }; }
    if (out.outcome === "retry") m.retry({ delaySeconds: Math.min(30 * Math.max(1, m.attempts), 600) });
    else m.ack();
  }
}
