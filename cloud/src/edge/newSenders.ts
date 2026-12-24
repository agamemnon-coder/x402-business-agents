// Invoices mailed by a sender a pilot company does not know yet (24 Dec 2026, security review). Anyone may write to
// <slug>@<MAIL_DOMAIN>, and passing SPF, DKIM and DMARC says only that a mail really is from its own domain, so a
// stranger's free mailbox could file a hundred invoices and use up the pilot's hundred. Now the company's own quota
// (../pilot.ts) counts only mail that is shown to be its own:
//
//   its own    the sender checks passed, and the address is a member's of the company, at the company's own domain (its
//              identity check, ../pilotKyb.ts), or one whose earlier e-mail brought an invoice the company has paid
//              (src/engine/host.ts knownMailSender)
//   any other  filed, read, checked and shown as before, not counted against the quota but within a day's bound
//              (NEW_SENDERS_A_DAY), which three parts have each to themselves:
//                strangers  who nobody can vouch for, a real new supplier's first invoice too
//                known      mail a trusted server shows came through the company's own mailbox (its invoice mailbox
//                           forwards, which keeps the supplier in the From line), or from a supplier on file at its
//                           account on file: junk sent straight to the address never takes these places
//                waited     e-mails of the first two that found their day full
//              In each, one sender's domain gets a part. Where the checks did not pass, the domain is only what the From
//              line says, so it is counted apart from the same domain when it is shown.
//
// The places are taken before anything is read, as many as the e-mail can file at most, and what it did not file is given
// back: many e-mails at once cannot pass the bound together. So 50 invoices a day in each part and 150 in all, at worst.
// Past it an e-mail is never refused, since its sender was told that it arrived: it stays in the inbox with the reason,
// the company's pages count it, and the daily job (./inbox.ts requeueWaitingMail) files it on a later day, one of every
// sender before a second of any. An ordinary company, which has no quota, is not limited here: as before.
import { domainMatches } from "../../../src/compliance/kyb.js";
import { sha256Hex } from "../crypto.js";
import type { EngineApi } from "../engine/api.js";
import { envelopeShown, fromAddressOf, type SenderAuth } from "../mailAuth.js";
import { companyMode, NEW_SENDER_MAIL_NOTE } from "../pilot.js";
import { kybOf } from "../pilotKyb.js";
import type { Sql } from "../store.js";

/** Invoices a UTC day in each of the three parts, all together and from one domain (as many as one e-mail files, ./inbox.ts). */
export const NEW_SENDERS_A_DAY = { invoices: 50, one_sender: 20 } as const;
const WAITS = `today's invoices by e-mail from senders this company has not paid before are used (${NEW_SENDERS_A_DAY.invoices}, ${NEW_SENDERS_A_DAY.one_sender} from one sender). This e-mail waits, nothing of it was filed yet, and Purser files it on a later day by itself. To have it now, upload the invoice, or forward the e-mail from your own address`;

/**
 * The most invoices an e-mail can file, without reading it (the Worker carries no e-mail parser): each PDF or photo that
 * the engine takes (src/ap/eml.ts) says so in the header before it, and a header ends at a blank line, so there are never
 * more of them than pieces between blank lines that name one. The words of an e-mail can name one too: then it is one more.
 */
export function mostInvoices(raw: Uint8Array): number {
  // A piece is looked through a window at a time: an e-mail is 25 MB at most, and is never copied whole for this.
  const WINDOW = 65_536, OVERLAP = 32, words = new TextDecoder("latin1");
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
  let n = 0, from = 0;
  for (let i = raw.indexOf(10); i >= 0 && n < NEW_SENDERS_A_DAY.one_sender; i = raw.indexOf(10, i + 1)) {
    if (raw[i + 1] !== 10 && !(raw[i + 1] === 13 && raw[i + 2] === 10)) continue;
    if (names(from, i)) n += 1;
    from = i + 1;
  }
  if (n < NEW_SENDERS_A_DAY.one_sender && names(from, raw.length)) n += 1;
  return Math.max(1, n);
}

/** The day's places, for one e-mail of a sender that is not shown to be the company's own. */
export interface NewSender {
  /** The places it can need at most; false when the day's have no room for them, and then none is taken. */
  take(): Promise<boolean>;
  /** The invoices it filed, once it is filed: the other places are given back (all of them for 0). */
  filed(invoices: number): Promise<void>;
  /** The reason it waits, for its row in the inbox. */
  waits: string;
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

  // One owner's subdomains share his part: the last two labels, so a.co.uk and b.co.uk share one too.
  const who = `${shown ? "" : "?"}${(from ?? "@unclear").split("@")[1]!.split(".").slice(-2).join(".")}`;
  const part = note?.startsWith(NEW_SENDER_MAIL_NOTE) ? ":waited" : known ? ":known" : "";
  const most = mostInvoices(raw), day = Math.floor(now.getTime() / 86_400_000) * 86_400;
  const all = `mailnew${part}:${tenantId}`, one = `${all}:${(await sha256Hex(who)).slice(0, 24)}`;
  const count = async (bucket: string, n: number, max?: number): Promise<boolean> => {
    await env.sql.run("INSERT OR IGNORE INTO rate_hits (bucket, window_start, count) VALUES (?, ?, 0)", [bucket, day]);
    // Checked and counted in one statement, so many at once never see the same room, and one that finds none takes none.
    return (await env.sql.run(`UPDATE rate_hits SET count = MAX(0, count + ?) WHERE bucket = ? AND window_start = ?${max === undefined ? "" : " AND count + ? <= ?"}`, [n, bucket, day, ...(max === undefined ? [] : [n, max])])).changes === 1;
  };
  let taken = 0;
  return {
    waits: `${NEW_SENDER_MAIL_NOTE}${most}:${who}: ${WAITS}`.slice(0, 500),
    async take() {
      if (!(await count(one, most, NEW_SENDERS_A_DAY.one_sender))) return false;
      if (!(await count(all, most, NEW_SENDERS_A_DAY.invoices))) { await count(one, -most); return false; }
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

/**
 * Which of the e-mails that wait (oldest first) are filed now: as many as the day's part for them holds. The oldest
 * always, so every one has its turn; then one of every sender before a second of any, and small ones before large ones, so
 * a pile of junk never keeps a supplier's one invoice waiting.
 */
export function nextOfWaiting(rows: readonly { id: string; note: string }[]): string[] {
  const seen = new Map<string, number>();
  const all = rows.map((r, age) => {
    const m = /^(\d{1,2}):([^:]*):/.exec(r.note.slice(NEW_SENDER_MAIL_NOTE.length)), who = m?.[2] ?? "", turn = seen.get(who) ?? 0;
    seen.set(who, turn + 1);
    return { id: r.id, who, size: Math.max(1, Number(m?.[1] ?? NEW_SENDERS_A_DAY.one_sender)), turn, age };
  }).sort((a, b) => Number(b.age === 0) - Number(a.age === 0) || a.turn - b.turn || a.size - b.size || a.age - b.age);
  const out: string[] = [], of = new Map<string, number>();
  let total = 0;
  for (const r of all) {
    const his = (of.get(r.who) ?? 0) + r.size;
    if (his > NEW_SENDERS_A_DAY.one_sender || total + r.size > NEW_SENDERS_A_DAY.invoices) continue;
    of.set(r.who, his); total += r.size; out.push(r.id);
  }
  return out;
}
