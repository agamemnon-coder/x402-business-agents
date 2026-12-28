// Purser Cloud's own e-mail out (26 Dec 2026): Cloudflare's Email Sending through the Worker's send_email binding
// ALERT_EMAIL (cloud/wrangler.jsonc), as the site's Worker sends (worker/src/pilotMail.ts): no key, and the binding lets
// the Worker send as ALERT_EMAIL_SENDER only. Resend (./alerts.ts resendEmail) stays where RESEND_API_KEY and
// ALERT_EMAIL_FROM are both set, and then goes first. Both go out through the same limits (withLimits).
//
// What an answer means: Cloudflare took the mail, or refused it with a code (E_...). "Sent" is no more than "taken": a
// mail that bounces later is not known here, so nothing in Purser may call it delivered. An address that bounced before
// is refused by code (E_RECIPIENT_SUPPRESSED), and then counts as not sent.
//
// Not twice: Cloudflare keeps no idempotency key, so Purser keeps its own mark per notice and address (a hash, in
// rate_hits). A mail that was taken goes out no second time. One whose answer was lost (a time-out, a broken line) may
// have gone: it counts as not sent, and is not tried again that day, for any mail. Late is better than twice within the
// same minute; and the few that a daily job asks for again until they went (an announced change, the end of a pilot,
// ./announcedTold.ts and ./pilotEnd.ts) are tried once more the next day, because there twice is better than never.
import type { SendEmailBinding } from "../../worker/src/pilotMail.js";
import { dlpJson } from "../../src/lib/dlp.js";
import { resendEmail, type EmailProvider, type SendResult } from "./alerts.js";
import { bump } from "./auth.js";
import { sha256Hex } from "./crypto.js";
import { logEvent } from "./log.js";
import type { Outbound } from "./monitor.js";
import { d1Sql, type D1Like, type Sql } from "./store.js";

/** The name the mails come from; the address is ALERT_EMAIL_SENDER. */
export const MAIL_NAME = "Purser";
/** How long an answer is waited for. */
export const MAIL_WAIT_MS = 8_000;
/** After two mails in a row without an answer the next are not handed over for a minute: a service that hangs holds up no job and no engine for long. */
const HANGS = 2, REST_MS = 60_000;
/** One plain address: no name, space, comma, angle bracket or line break, so nothing a header or a second recipient could be built from. */
export const PLAIN_ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z0-9-]{2,63}$/;
/** A subject on one line, without control characters. */
const oneLine = (s: string): string => s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").trim();

/** Cloudflare's codes that may pass within seconds (developers.cloudflare.com/email-service/api/send-emails/workers-api, read 26 Dec 2026), with the status they stand for. */
const PASSES: Readonly<Record<string, number>> = { E_RATE_LIMIT_EXCEEDED: 429, E_INTERNAL_SERVER_ERROR: 503 };
/** Refused for now, but not within seconds: today's quota, a domain not ready. Every other code is a refusal of this mail: 400. */
const LATER: Readonly<Record<string, number>> = { E_DAILY_LIMIT_EXCEEDED: 429, E_EMAIL_SENDING_NOT_READY: 503, E_ACCOUNT_SUSPENDED: 403 };

/** What a thrown error means: refused with a code, never sent (a malformed call), or lost. Only the code is ever logged: a message may hold an address. */
function refusalOf(e: unknown): { code: string; r: SendResult } {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^E_[A-Z_]{1,60}$/.test(code)) return { code, r: { ok: false, status: PASSES[code] ?? LATER[code] ?? 400, retryable: code in PASSES } };
  if (e instanceof TypeError) return { code: "malformed", r: { ok: false, status: 400, retryable: false } };
  return { code: code === "timeout" ? "timeout" : "no_answer", r: { ok: false, status: 0, retryable: false, lost: true } };
}

/** Cloudflare's Email Sending. `waitMs`: for tests. */
export function cloudflareEmail(cfg: { binding: SendEmailBinding; from: string }, waitMs = MAIL_WAIT_MS): EmailProvider {
  let hung = 0, last = 0;
  return {
    name: "cloudflare",
    async send(m) {
      const no = (code: string, r: SendResult): SendResult => { logEvent("warn", "email_refused", { provider: "cloudflare", code }); return r; };
      if (!PLAIN_ADDRESS.test(m.to)) return no("address", { ok: false, status: 400, retryable: false });
      if (hung >= HANGS && Date.now() - last < REST_MS) return no("resting", { ok: false, status: 503, retryable: false });
      // The same rule for what may leave as Resend's (../../src/lib/dlp.ts), and cut only after it, so half a number never passes.
      const said = dlpJson("message", { subject: oneLine(m.subject), text: m.text, ...(m.html ? { html: m.html } : {}) });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const r = await Promise.race([
          cfg.binding.send({ to: m.to, from: { email: cfg.from, name: MAIL_NAME }, ...said, subject: [...said.subject].slice(0, 200).join(""), ...(m.replyTo ? { replyTo: m.replyTo } : {}) }),
          new Promise<never>((_, late) => { timer = setTimeout(() => late(Object.assign(new Error("timeout"), { code: "timeout" })), waitMs); }),
        ]);
        hung = 0;
        // Its id without the domain, or a log line with it would read as an address.
        const id = typeof r?.messageId === "string" ? /^<?([A-Za-z0-9._+=-]{1,80})/.exec(r.messageId)?.[1] : undefined;
        return { ok: true, status: 200, retryable: false, ...(id ? { providerRef: id } : {}) };
      } catch (e) {
        const { code, r } = refusalOf(e);
        if (code === "timeout") { hung++; last = Date.now(); } else hung = 0;
        return no(code, r);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
  };
}

/**
 * The most mails a day (UTC), so nobody floods an address through Purser: to one address for one company, for one
 * company, and in all. Three kinds are counted apart, so a flood of one never silences another: alerts (a payment waits,
 * what was signed, the guard's), notices (who may sign in, approve or end something), and `waits`: the notices of what
 * starts by itself unless somebody stops it, and of a data breach (./ownerNotice.ts COUNTED_APART, ./cfoGone.ts tellCfo).
 * An address is counted per company, so
 * one company cannot silence another's; for alerts, which go to any address an owner fills in, also over all companies.
 */
export const MAILS_PER_DAY = {
  alert: { address: 200, everywhere: 300, company: 600, all: 3_000 },
  notice: { address: 150, company: 600, all: 3_000 },
  waits: { address: 150, company: 600, all: 3_000 },
} as const;
/**
 * Of those, the most about one thing (`about`: a notice's kind, and for a rule made less strict which one) to one address
 * (28 Dec 2026): somebody who can sign in could make forty small notices, and the owner heard of nothing else that day. The
 * last one says that no more of its kind follow. And a company's first few of a day go out whatever the others sent.
 */
export const MAILS_OF_ONE_KIND = 12;
/** What starts by itself unless somebody stops it: its mail may be all that stands before it, so more of them. */
export const MAILS_OF_ONE_WAIT = 40;
export const MAILS_ALWAYS = 15;
const LAST_ONE = "\n\nThis is the last mail of this kind today, because there were many. What follows stands in Purser Cloud: Settings, Security events. / Dit is vandaag de laatste mail van deze soort, omdat het er veel waren. Wat volgt staat in Purser Cloud: Instellingen, Beveiligingsgebeurtenissen.";
/** How long the mark of a mail that was taken is kept. */
export const SENT_MARK_DAYS = 31;
const DAY = 86_400;

/** The limits, and with `marks` Purser's own mark against a second mail (for a provider that keeps no idempotency key). */
export function withLimits(p: EmailProvider, sql: Sql, o: { marks: boolean; clock?: () => Date; pauseMs?: number }): EmailProvider {
  const clock = o.clock ?? (() => new Date());
  return {
    name: p.name,
    async send(m) {
      const now = Math.floor(clock().getTime() / 1000), today = now - (now % DAY), to = m.to.trim().toLowerCase();
      const key = o.marks ? await sha256Hex(`${m.idempotencyKey}|${to}`) : "", undo: string[] = [];
      const back = async () => { for (const b of undo) await bump(sql, b, today, -1).catch(() => 0); };
      if (key) {
        if (await sql.first("SELECT 1 AS x FROM rate_hits WHERE bucket = ?", [`mail-sent:${key}`])) return { ok: true, status: 200, retryable: false };
        // On its way, or its answer was lost today: not a second time.
        if ((await bump(sql, `mail-try:${key}`, today, 1)) > 1) { await bump(sql, `mail-try:${key}`, today, -1); return { ok: false, status: 0, retryable: false }; }
        undo.push(`mail-try:${key}`);
      }
      const kind = m.alert ? "alert" : m.waits ? "waits" : "notice", max = MAILS_PER_DAY[kind], who = await sha256Hex(to);
      const counts: [bucket: string, max: number][] = [[`mail-${kind}:${m.tenant}:${who}`, max.address], ...("everywhere" in max ? [[`mail-${kind}-to:${who}`, max.everywhere] as [string, number]] : []), [`mail-${kind}:${m.tenant}`, max.company], [`mail-${kind}`, max.all]];
      let own = 0, last = false;
      const ofOne = m.waits ? MAILS_OF_ONE_WAIT : MAILS_OF_ONE_KIND, one = m.about && kind !== "alert" ? `mail-${kind}:${m.tenant}:${who}:${(await sha256Hex(m.about)).slice(0, 16)}` : "";
      if (one) counts.unshift([one, ofOne]);
      for (const [bucket, most] of counts) {
        undo.push(bucket);
        const n = await bump(sql, bucket, today, 1);
        if (bucket === one && n === most) last = true;
        if (bucket === `mail-${kind}:${m.tenant}`) own = n;
        if (n <= most || (bucket === `mail-${kind}` && kind !== "alert" && own <= MAILS_ALWAYS && n <= most * 3)) continue;
        await back();
        logEvent("error", "email_limit", { tenant: m.tenant, kind, limit: bucket === `mail-${kind}` ? "all" : bucket === `mail-${kind}:${m.tenant}` ? "company" : "address", max: most });
        return { ok: false, status: 429, retryable: false, capped: true };
      }
      const said = last ? { ...m, text: m.text + LAST_ONE } : m;
      let r = await p.send(said);
      // A notice has no retry of its own (an alert has, ./alerts.ts): two more tries where the service answered that it was busy.
      for (let n = 1; n <= 2 && r.retryable && r.status !== 0 && !m.alert; n++) { await new Promise((ok) => setTimeout(ok, (o.pauseMs ?? 400) * n)); r = await p.send(said); }
      if (!r.ok && !r.lost) await back();
      // The mail is gone whether or not this is written: without it only a second try of the same notice, another day, sends it again.
      if (r.ok && key) await bump(sql, `mail-sent:${key}`, today + SENT_MARK_DAYS * DAY, 1).catch((e: unknown) => { logEvent("error", "email_mark_failed", { tenant: m.tenant, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); });
      return r;
    },
  };
}

/** The settings mail is sent with: the Worker's and the engine object's (./worker.ts, ./engine/hostWorker.ts). */
export interface MailEnv {
  DB: D1Like;
  RESEND_API_KEY?: string;
  ALERT_EMAIL_FROM?: string;
  /** Cloudflare's Email Sending (wrangler "send_email"): no key. */
  ALERT_EMAIL?: SendEmailBinding;
  /** Who those mails come from, an address of the domain set up for it: a plain var, never a secret. */
  ALERT_EMAIL_SENDER?: string;
}

const isBinding = (b: unknown): b is SendEmailBinding => typeof b === "object" && b !== null && typeof (b as { send?: unknown }).send === "function";

/** What this deployment mails with: Resend with its two settings, else Cloudflare with its binding and sender, else nothing. */
export function mailOf(b: MailEnv, out: Outbound): EmailProvider | undefined {
  if (b.RESEND_API_KEY && b.ALERT_EMAIL_FROM) return withLimits(resendEmail({ apiKey: b.RESEND_API_KEY, from: b.ALERT_EMAIL_FROM }, out), d1Sql(b.DB), { marks: false });
  if (isBinding(b.ALERT_EMAIL) && PLAIN_ADDRESS.test(b.ALERT_EMAIL_SENDER ?? "")) return withLimits(cloudflareEmail({ binding: b.ALERT_EMAIL, from: b.ALERT_EMAIL_SENDER! }), d1Sql(b.DB), { marks: true });
  return undefined;
}
