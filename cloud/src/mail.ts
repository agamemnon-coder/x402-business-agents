// Inbound e-mail: Cloudflare Email Routing hands every message for <tenant-slug>@<domain> to the Worker. The cloud
// stores the raw message (R2) and queues it; the company's Purser runner pulls it, files its PDF attachments through
// the inbox (src/ap/inbox.ts, ingestEmail) and marks it done. An unknown address is refused at the door.

import { scanUntrusted } from "../../src/lib/fileScan.js";
import { isDemoTenant } from "./guest/guest.js";
import { bump } from "./auth.js";
import { randomToken, sha256Hex } from "./crypto.js";
import { logEvent } from "./log.js";
import { senderAuthOf } from "./mailAuth.js";
import { isGateRefusal, requireOwnInvoicesOpen } from "./pilotAgreement.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { mailRoom, type PlatformStorage, type StorageQuota } from "./storageQuota.js";
import type { Blobs, Sql } from "./store.js";
import { TenantDb, WriteConflict } from "./tenant.js";

/** The parts of Cloudflare's ForwardableEmailMessage used here. */
export interface InboundEmail {
  readonly from: string;
  readonly to: string;
  readonly raw: ReadableStream<Uint8Array> | Uint8Array;
  readonly rawSize: number;
  setReject(reason: string): void;
}

export const MAX_MAIL_BYTES = 25 * 1024 * 1024;
/** What one company's address takes in a day (UTC): anyone on the internet can send mail to it. */
export const MAIL_QUOTA = { messagesPerDay: 500, bytesPerDay: 500 * 1024 * 1024 };

export function mailBlobKey(tenantId: string, sha: string): string { return `t/${tenantId}/mail/${sha}.eml`; }

async function bytesOf(raw: InboundEmail["raw"]): Promise<Uint8Array> {
  if (raw instanceof Uint8Array) return raw;
  return new Uint8Array(await new Response(raw).arrayBuffer());
}

/** The tenant an address belongs to: <slug>@<domain>, or <slug>+anything@<domain> (plus-addressing). */
export function slugOf(address: string, domain: string): string | null {
  const m = /^([a-z0-9][a-z0-9-]{1,40})(?:\+[^@]*)?@(.+)$/i.exec(address.trim());
  if (!m || m[2]!.toLowerCase() !== domain.toLowerCase()) return null;
  return m[1]!.toLowerCase();
}

export async function receiveEmail(sql: Sql, blobs: Blobs, msg: InboundEmail, opts: { domain: string; now: Date; quota?: { messagesPerDay: number; bytesPerDay: number }; storage?: { company?: StorageQuota; platform?: PlatformStorage }; /** How the owners are told by e-mail and webhook; without it their security events still say it. */ tell?: OwnerNoticeEnv }): Promise<{ queued: boolean; reason?: string; id?: string }> {
  const refuse = (reason: string) => { msg.setReject(reason); return { queued: false, reason }; };
  if (!opts.domain) return refuse("this address does not take mail");
  const slug = slugOf(msg.to, opts.domain);
  if (!slug) return refuse("unknown address");
  const tenant = await sql.first<{ id: string; closed_at: string | null }>("SELECT id, closed_at FROM tenants WHERE slug = ?", [slug]);
  // The demo company (Try as guest) takes no mail: it holds its seed and nothing else.
  if (tenant && isDemoTenant(tenant.id)) return refuse("unknown address");
  if (!tenant || tenant.closed_at) return refuse("unknown address");
  if (msg.rawSize > MAX_MAIL_BYTES) return refuse("message too large (25 MB at most)");
  // 22 Dec 2026: before the company's signed agreement is recorded (./pilotAgreement.ts) nothing of its mail is kept. The
  // sender is a supplier, so the bounce says that the mailbox is closed, not why; Gmail's forwarding code, which an
  // owner needs to set up the mailbox, still reaches them, and that message is not stored either. Anyone can write that
  // address on an envelope, so each new code counts against the same daily quota as stored mail does below.
  try { await requireOwnInvoicesOpen(sql, tenant.id, opts.now); } catch (e) {
    if (!isGateRefusal(e)) throw e;
    const confirmation = await bytesOf(msg.raw);
    if (confirmation.length <= MAX_MAIL_BYTES && forwardingConfirmation(confirmation, msg.from)) {
      const db = new TenantDb(sql, tenant.id);
      if (!(await newForwardingCode(db, confirmation, msg.from, opts.now))) return { queued: false, reason: "nothing new in it was kept" };
      const today = Math.floor(opts.now.getTime() / 86_400_000) * 86_400;
      if ((await bump(sql, `mail:${tenant.id}`, today, 1)) > (opts.quota ?? MAIL_QUOTA).messagesPerDay) {
        await bump(sql, `mail:${tenant.id}`, today, -1);
        return refuse("this address's daily quota is used up; try again tomorrow");
      }
      await noteForwardingConfirmation(db, confirmation, msg.from, opts.now);
      return { queued: false, reason: "only the forwarding code was kept" };
    }
    logEvent("warn", "mail_refused_gate", { tenant: tenant.id, code: e.code }, opts.now);
    return refuse("this mailbox does not take invoices yet; nothing was kept");
  }
  const bytes = await bytesOf(msg.raw);
  if (bytes.length > MAX_MAIL_BYTES) return refuse("message too large (25 MB at most)");
  // ASVS V12.4.2: the raw message scanned before it is stored (src/lib/fileScan.ts); its attachments are scanned again,
  // each as what it is, when the runner files them (src/ap/inbox.ts).
  const scan = await scanUntrusted(bytes, "email");
  if (!scan.ok) return refuse(`refused by the malware scan: ${scan.finding}`);
  const sha = await sha256Hex(bytes);
  const db = new TenantDb(sql, tenant.id);
  const id = `m_${sha.slice(0, 24)}`;
  // The same message twice (a resend, a retry) is queued once.
  if (await db.one("inbound_mail", { id })) return { queued: false, reason: "already received", id };
  // The company's daily quota, in messages and bytes: past it, mail is refused until the next day.
  const quota = opts.quota ?? MAIL_QUOTA;
  const day = Math.floor(opts.now.getTime() / 86_400_000) * 86_400;
  // Counted first, then checked (red team round 4: checked first and counted after, sixty deliveries at once all saw
  // the same "used" and got in); a delivery that is refused or turns out to be a duplicate gives its count back.
  // The message count is checked before the bytes are counted (16 Nov: with sixty at once, deliveries already past the
  // message quota still counted their bytes, so the first ten could all see the byte quota used and none got in).
  const giveBack = async () => { await bump(sql, `mail:${tenant.id}`, day, -1); await bump(sql, `mailbytes:${tenant.id}`, day, -bytes.length); };
  const n = await bump(sql, `mail:${tenant.id}`, day, 1);
  if (n > quota.messagesPerDay) {
    await bump(sql, `mail:${tenant.id}`, day, -1);
    return refuse("this address's daily quota is used up; try again tomorrow");
  }
  const b = await bump(sql, `mailbytes:${tenant.id}`, day, bytes.length);
  if (b > quota.bytesPerDay) {
    await giveBack();
    return refuse("this address's daily quota is used up; try again tomorrow");
  }
  // Kept mail counts toward the company's storage and every company's together (./storageQuota.ts): a daily quota alone
  // let strangers fill the database in weeks. The sender hears only that it was not taken.
  if (!(await mailRoom(sql, tenant.id, bytes.length, opts.now, opts.storage?.company, opts.storage?.platform))) {
    await giveBack();
    logEvent("error", "mail.no_room", { tenant: tenant.id, bytes: bytes.length }, opts.now);
    // An invoice that bounces is one nobody here sees: the owners hear it, once a day.
    try {
      if ((await bump(sql, `mail-no-room:${tenant.id}`, day, 1)) === 1) await tellEveryOwner(opts.tell ?? { sql }, tenant.id, { kind: "mail.no_room", actor: "purser", hook: "security.mail_no_room", detail: {} }, opts.now);
    } catch (e) { logEvent("error", "mail.no_room_untold", { tenant: tenant.id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, opts.now); }
    return refuse("this address cannot take mail right now; try again later");
  }
  const key = mailBlobKey(tenant.id, sha);
  // The bytes first (same message, same key: a second delivery writes the same bytes), then the row. Two deliveries
  // of one message at once both pass the check above; the row's primary key lets one of them in, and the other is
  // "already received", not an error the sender would retry. The quota counts the one that was queued.
  try {
    await blobs.put(key, bytes, { kind: "email" });
    await db.apply([db.insert("inbound_mail", { id, blob_key: key, sha256: sha, size: bytes.length, received_at: opts.now.toISOString(), status: "queued", note: null })]);
  } catch (e) {
    await giveBack();
    if (e instanceof WriteConflict) return { queued: false, reason: "already received", id };
    throw e;
  }
  await noteForwardingConfirmation(db, bytes, msg.from, opts.now);
  return { queued: true, id };
}

/**
 * Gmail's "Forwarding Confirmation" (20 Nov, docs/integrations/email-forwarding.md): before Gmail forwards a mailbox to
 * the company's Purser address, it sends a confirmation code TO that address, where no person reads it (the runner
 * files PDFs only). Its subject carries the code: "(#123456789) Gmail Forwarding Confirmation - Receive Mail from
 * x@gmail.com". The code (digits only) and the Gmail address go to the company's security events, so an owner sees them
 * in Settings and types the code into Gmail. Nothing else of the message is read; no link in it is ever shown (a spoofed
 * message can only show a wrong number, which Gmail refuses).
 */
export function forwardingConfirmation(raw: Uint8Array, from: string): { code: string; gmail: string } | null {
  if (!/^forwarding-noreply@google\.com$/i.test(from.trim())) return null;
  const head = new TextDecoder().decode(raw.subarray(0, 32_768)).split(/\r?\n\r?\n/)[0] ?? "";
  const subject = /^subject:[ \t]*(.*(?:\r?\n[ \t].*)*)/im.exec(head)?.[1]?.replace(/\r?\n[ \t]+/g, " ") ?? "";
  const m = /^\(#(\d{6,12})\) Gmail Forwarding Confirmation - Receive Mail from ([A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190})\s*$/.exec(subject.trim());
  return m ? { code: m[1]!, gmail: m[2]!.toLowerCase() } : null;
}

/**
 * The code a message brings, when it is worth noting: not one the owner's page already shows, and not from a message that
 * a trusted server says Google did not send (./mailAuth.ts). A code that newer ones pushed off the page is noted again.
 */
async function newForwardingCode(db: TenantDb, raw: Uint8Array, from: string, now: Date): Promise<{ code: string; gmail: string } | null> {
  const c = forwardingConfirmation(raw, from);
  if (!c || senderAuthOf(raw).verdict === "fail") return null;
  return (await forwardingConfirmations(db, now)).some((x) => x.code === c.code && x.gmail === c.gmail) ? null : c;
}

async function noteForwardingConfirmation(db: TenantDb, raw: Uint8Array, from: string, now: Date): Promise<void> {
  const c = await newForwardingCode(db, raw, from, now);
  if (!c) return;
  await db.apply([db.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: now.toISOString(), kind: "mail.forwarding_confirmation", actor: "mail", detail_json: JSON.stringify({ code: c.code, gmail: c.gmail }) })]);
}

/** The Gmail forwarding confirmations of the last seven days, newest first, for the company's owners. */
export async function forwardingConfirmations(db: TenantDb, now: Date): Promise<{ code: string; gmail: string; at: string }[]> {
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const rows = await db.select<{ at: string; detail_json: string }>("security_events", { kind: "mail.forwarding_confirmation", at: { op: ">=", v: since } }, { order: ["at"], desc: true, limit: 5 });
  return rows.map((r) => ({ ...(JSON.parse(r.detail_json) as { code: string; gmail: string }), at: r.at }));
}
