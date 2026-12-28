// Invoices mailed by a sender a pilot company does not know yet (24 Dec 2026, security review). Anyone may write to
// <slug>@<MAIL_DOMAIN>, and passing SPF, DKIM and DMARC says only that a mail really is from its own domain, so a
// stranger's free mailbox could file a hundred invoices and use up the pilot's hundred. Now the company's own quota
// (../pilot.ts) counts only mail that is shown to be its own:
//
//   its own    the sender checks passed, and the address is a member's of the company, at the company's own domain (its
//              identity check, ../pilotKyb.ts), or one whose earlier e-mail brought an invoice the company has paid
//              (src/engine/host.ts knownMailSender)
//   any other  filed, read, checked and shown as before, not counted against the quota but within a day's places, which
//              four parts have each to themselves (PLACES):
//                strangers  who nobody can vouch for, a real new supplier's first invoice too
//                known      mail a trusted server shows came through the company's own mailbox (its invoice mailbox
//                           forwards, which keeps the supplier in the From line), or from a supplier on file at its
//                           account on file: junk sent straight to the address never takes these places
//                shown      strangers' e-mails that found their day full, whose sender passed the checks
//                typed      the same, whose sender did not: the name in the From line costs nothing to invent, so
//                           however many of these wait, they never stand before one that passed
//
// The places are taken before anything is read, as many as the e-mail can file at most, and what it did not file is given
// back: many e-mails at once cannot pass the bound together. Past it an e-mail is never refused, since its sender was told
// that it arrived: it stays in the inbox with the reason, the company's pages count it and name its sender, and the daily
// job (./inbox.ts requeueWaitingMail) files it on a later day (nextOfWaiting below says in what order). While the pilot
// itself stands still (../pilotWindow.ts) it waits too, until the pilot is extended. An ordinary company, which has no
// quota, is not limited here: as before.
//
// A sender is one mailbox at a free mail service (its "+" parts and a Gmail address's dots are one mailbox), and everyone
// at one owner's domain elsewhere. So one stranger, with one mailbox or one domain of his own, is one sender whatever he
// writes; one with many mailboxes or domains that each pass the checks is as many, and can still make others wait days.
import { domainMatches, FREE_MAIL } from "../../../src/compliance/kyb.js";
import { sha256Hex } from "../crypto.js";
import type { EngineApi } from "../engine/api.js";
import { envelopeShown, fromAddressOf, ownedDomain, type SenderAuth } from "../mailAuth.js";
import { companyMode, NEW_SENDER_MAIL_NOTE } from "../pilot.js";
import { kybOf } from "../pilotKyb.js";
import type { Sql } from "../store.js";

/** Invoices a UTC day in each of strangers', known senders' and shown waiting mail, and from one sender (as many as one e-mail files, ./inbox.ts). */
export const NEW_SENDERS_A_DAY = { invoices: 50, one_sender: 20 } as const;
/** The day's places by part: 180 invoices in all, at worst. k, s and t are how a waiting row's note names its part. */
const PLACES = { strangers: NEW_SENDERS_A_DAY.invoices, k: NEW_SENDERS_A_DAY.invoices, s: NEW_SENDERS_A_DAY.invoices, t: 30 } as const;
const WAITS = `today's invoices by e-mail from senders this company has not paid before are used (${NEW_SENDERS_A_DAY.invoices}, ${NEW_SENDERS_A_DAY.one_sender} from one sender). This e-mail waits, nothing of it was filed yet, and Purser files it on a later day by itself. To have it now, upload the invoice, or forward the e-mail from your own address`;

/**
 * The most invoices an e-mail can file, without reading it (the Worker carries no e-mail parser): each PDF or photo that
 * the engine takes (src/lib/eml.ts) says so in the header before it, and a header ends at a blank line, so there are never
 * more of them than pieces between blank lines that name one. The words of an e-mail can name one too: then it is one more.
 * Anyone may send 25 MB of blank lines, so past MOST_PIECES it stops looking and says as many as one e-mail can file.
 */
export function mostInvoices(raw: Uint8Array): number {
  // A piece is looked through a window at a time: an e-mail is 25 MB at most, and is never copied whole for this.
  const WINDOW = 65_536, OVERLAP = 32, words = new TextDecoder("latin1"), MOST = NEW_SENDERS_A_DAY.one_sender;
  const names = (from: number, end: number): boolean => {
    let image = false, attached = false;
    for (let at = from; at < end; at += WINDOW) {
      const text = words.decode(raw.subarray(at, Math.min(end, at + WINDOW + OVERLAP)));
      if (/application\/pdf|\.pdf/i.test(text)) return true;
      image ||= /image\/(?:png|jpeg)|\.(?:png|jpe?g)/i.test(text);
      attached ||= /attachment/i.test(text);
    }
    return image && attached;
  };
  let n = 0, from = 0, pieces = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== 10 || (raw[i + 1] !== 10 && !(raw[i + 1] === 13 && raw[i + 2] === 10))) continue;
    // More blank lines in a row are no piece: there is nothing between them.
    if (i - from > 1) {
      if (++pieces > MOST_PIECES) return MOST;
      if (names(from, i) && ++n >= MOST) return MOST;
    }
    from = i + 1;
  }
  return Math.max(1, n + (names(from, raw.length) ? 1 : 0));
}
/** An ordinary e-mail has some tens of blank lines, a long newsletter some hundreds. */
const MOST_PIECES = 5_000;

/** The day's places, for one e-mail of a sender that is not shown to be the company's own. */
export interface NewSender {
  /** The places it can need at most; false when the day's have no room for them, and then none is taken. */
  take(): Promise<boolean>;
  /** The invoices it filed, once it is filed: the other places are given back (all of them for 0). */
  filed(invoices: number): Promise<void>;
  /** Its row's note while it waits, with the reason: the day's places are used, or what `why` says. */
  waits(why?: string): string;
}

/** Whether the mail is shown to be the company's own; the day's places for it when it is not; null when it is, or when no quota stands. `note`: what its row says already. */
export async function newSender(env: { sql: Sql; engine: (tenantId: string) => EngineApi }, tenantId: string, raw: Uint8Array, auth: SenderAuth, note: string | null, now: Date): Promise<NewSender | null> {
  if (((await companyMode(env.sql, tenantId))?.invoice_quota ?? null) === null) return null;
  const from = fromAddressOf(raw), shown = auth.verdict === "pass" ? from : null, kyb = await kybOf(env.sql, tenantId);
  const itsDomain = (address: string): boolean => !!kyb && domainMatches(address.split("@")[1]!, kyb.company_domain);
  const member = (address: string) => env.sql.first("SELECT id FROM users WHERE tenant_id = ? AND lower(email) = ? AND erased_at IS NULL", [tenantId, address]);
  let known = false;
  if (shown) {
    if ((await member(shown)) || itsDomain(shown)) return null;
    const standing = await env.engine(tenantId).knownMailSender(shown);
    if (standing === "paid") return null;
    known = standing === "on_file";
  }
  // A mailbox that forwards writes its own address on the envelope, Gmail with a "+" part. It says who passed the mail
  // on, never who wrote it: the invoice is held and checked as any other (src/ap/inbox.ts senderFinding).
  const by = known ? null : envelopeShown(raw);
  if (by) known = itsDomain(by) || !!(await member(by.replace(/\+[^@]*@/, "@")));

  const { sender, address } = senderKey(from), kind = known ? "k" : shown ? "s" : "t", waited = !!note?.startsWith(NEW_SENDER_MAIL_NOTE);
  const part = waited || known ? kind : "strangers", key = (await sha256Hex(`${kind}:${sender}`)).slice(0, 16), his = (await sha256Hex(address)).slice(0, 8);
  const most = mostInvoices(raw), day = Math.floor(now.getTime() / 86_400_000) * 86_400;
  const all = `mailnew:${part}:${tenantId}`, one = `${all}:${key}`;
  // Of what waits, nextOfWaiting files a sender's 20 beside the oldest e-mail, which can be his too.
  const oneMax = NEW_SENDERS_A_DAY.one_sender * (waited ? 2 : 1);
  const count = async (bucket: string, n: number, max?: number): Promise<boolean> => {
    await env.sql.run("INSERT OR IGNORE INTO rate_hits (bucket, window_start, count) VALUES (?, ?, 0)", [bucket, day]);
    // Checked and counted in one statement, so many at once never see the same room, and one that finds none takes none.
    return (await env.sql.run(`UPDATE rate_hits SET count = MAX(0, count + ?) WHERE bucket = ? AND window_start = ?${max === undefined ? "" : " AND count + ? <= ?"}`, [n, bucket, day, ...(max === undefined ? [] : [n, max])])).changes === 1;
  };
  let taken = 0;
  return {
    // Fixed places, so that nextOfWaiting and the company's count (../pilot.ts intakeUsage) read it in SQL.
    waits: (why = WAITS) => `${NEW_SENDER_MAIL_NOTE}${kind}${String(most).padStart(2, "0")}${key}${his}:${sender}: ${why}`.slice(0, 500),
    async take() {
      if (!(await count(one, most, oneMax))) return false;
      if (!(await count(all, most, PLACES[part]))) { await count(one, -most); return false; }
      taken = most;
      return true;
    },
    async filed(invoices) {
      const rest = invoices - taken;
      taken = invoices;
      if (rest) { await count(all, rest); await count(one, rest); }
    },
  };
}

/** Who counts as one sender (the top of this file), and his mailbox: at a mail service that FREE_MAIL does not name, the mailboxes of one domain take turns. */
function senderKey(from: string | null): { sender: string; address: string } {
  if (!from) return { sender: "unclear", address: "" };
  let [name = "", domain = ""] = from.split("@");
  if (!FREE_MAIL.has(domain)) return { sender: ownedDomain(domain), address: from };
  name = name.split("+")[0]!;
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") name = name.replace(/\./g, "");
  return { sender: `${name}@${domain}`, address: `${name}@${domain}` };
}

/**
 * Which of a company's waiting e-mails are filed now, as many as the day's places in each part hold (PLACES): first the
 * oldest, whatever its size, so that each comes to the front; then the first of every sender before the second of any,
 * small e-mails (3 invoices or fewer) before large ones, a sender with few e-mails waiting before one with a pile, and the
 * oldest first among those. Of one sender 20 invoices, not counting the oldest e-mail, which can be 20 by itself. Within
 * one domain its mailboxes take turns the same way. Mail that did not pass the checks comes last in the list, however old:
 * where many companies have e-mail waiting, the daily job takes only its first ones (./inbox.ts requeueWaitingMail).
 *
 * So the first small e-mail of a sender that passed the checks is filed at the next daily job, unless thirty invoices or
 * more wait before it from others that passed them and have no larger pile than he has (ten mailboxes at least, each used
 * for an e-mail or so), or the company's share of that day's job, ten e-mails at least, is used by mail of known senders
 * and of such others; mail that did not pass them never counts among either.
 */
export async function nextOfWaiting(sql: Sql, tenantId: string, before: string): Promise<string[]> {
  const at = NEW_SENDER_MAIL_NOTE.length + 1, SMALL = "size > 3";
  // Ordered in the database over all that waits, however many: only the first of each part leave it.
  const rows = await sql.all<{ id: string; kind: string; size: number; sender: string; place: number }>(
    `WITH w AS (SELECT id, received_at, substr(note, ${at}, 1) AS kind, CAST(substr(note, ${at + 1}, 2) AS INTEGER) AS size, substr(note, ${at + 3}, 16) AS sender, substr(note, ${at + 19}, 8) AS mailbox
         FROM inbound_mail WHERE tenant_id = ? AND status = 'queued' AND received_at < ? AND substr(note, 1, ${at - 1}) = ?),
       a AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY kind ORDER BY received_at, id) AS age,
         ROW_NUMBER() OVER (PARTITION BY kind, sender, mailbox ORDER BY ${SMALL}, received_at, id) AS nth,
         COUNT(*) OVER (PARTITION BY kind, sender, mailbox) AS pile, COUNT(*) OVER (PARTITION BY kind, sender) AS piles FROM w),
       b AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY kind, sender ORDER BY nth, ${SMALL}, pile, age) AS turn FROM a),
       c AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY kind ORDER BY age > 1, turn, ${SMALL}, piles, age) AS place FROM b)
     SELECT id, kind, size, sender, place FROM c WHERE place <= 200 ORDER BY kind NOT IN ('k', 's'), place, kind`, [tenantId, before, NEW_SENDER_MAIL_NOTE]);
  const out: string[] = [], total = { k: 0, s: 0, t: 0 }, of = new Map<string, number>();
  for (const r of rows) {
    const kind = r.kind === "k" || r.kind === "s" ? r.kind : "t", size = Math.max(1, Number(r.size)), his = (of.get(r.sender) ?? 0) + size;
    if (total[kind] + size > PLACES[kind] || (r.place > 1 && his > NEW_SENDERS_A_DAY.one_sender)) continue;
    if (r.place > 1) of.set(r.sender, his);
    total[kind] += size;
    out.push(r.id);
  }
  return out;
}
