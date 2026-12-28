// Pilot requests from /business (30 Nov, the owner: "a pilot request that arrives"), in their own instance of the
// relay's Durable Object ("pilot"), on its own tables: no new class, binding or migration.
//
//   POST /api/pilot-request   the form: JSON from the page's script, or a plain form post without script. Only from
//                             this site's own pages (Origin), at most RATE_MAX a window per network address and
//                             PER_EMAIL_DAY a day per e-mail address, ADDRESS_DAY a day per address and NETWORK_DAY per IPv6
//                             /48; past DAY_CAP a day in all stored without a mail (the owner is told once), past DAY_CEILING refused. Checked by
//                             src/business/pilotRequest.ts (zod, strict: since 10 Dec only the name and the work e-mail
//                             address); stored with those two, the time and a reference.
//                             The same form sent again within IDEM_WINDOW_MS (a double click, a resubmit) is the same
//                             request: its own key (the page's), or the same fields, return the first one's reference.
//                             A filled honeypot field (HONEYPOT_FIELD) is only noted (see submit).
//   GET  /api/pilot-requests  the owner's read, with the relay token or the inbox key (Authorization: Bearer); never
//                             public. Failed tokens count per address and are refused after FAILS_MAX in the window.
//   POST /api/pilot-requests  the owner's status for one request (new, replied, done, spam), same key; zod, strict.
//   POST /api/pilot-requests/test  one test notice to every channel set, and what each answered (STATUS: no person's
//                             data in it); at most TEST_MAX a window.
//
// The owner is told at once (10 Dec, the owner: "boom, sent to me"): each stored request, and only a stored one (not a
// repeat, a refusal or the honeypot's), sends one notice with its reference and the link to /inbox, nothing of the person
// (24 Dec 2026: the e-mail too; its words and the invoice stay sealed on this desk), to the owner's own channel, PILOT_NTFY_URL (an ntfy topic's https URL, with PILOT_NTFY_TOKEN when the topic needs one):
// Worker secrets the owner sets with wrangler secret put; nothing in this repository sets them. Unset, the request is
// still stored and answered "Received", and the owner reads it at GET /api/pilot-requests. The notice goes through the
// uptime monitor's delivery (src/ops/uptime.ts deliver); the log line says only the reference and whether it went, never
// the name or the e-mail address.
//
// Retention: 12 months (PILOT_RETENTION_DAYS), enforced by deletion on every request here and by the hourly job
// (worker/src/index.ts scheduled → prune). The idempotency keys and the rate window go after ten minutes; what counts a
// stored request toward its sender's share of the day (a key for the address, one for an IPv6 /48) after one day.

import { escapeHtml as escHtml } from "../../src/lib/escapeHtml.js";
import { cappedText } from "../../src/lib/cappedBody.js";
import { ADDRESS, pilotMail, type PilotConfirmSend } from "./pilotMail.js";
import { PILOT_CHALLENGE_PATH, PILOT_FUNNEL_DAYS, PILOT_FUNNEL_PATH, PILOT_INVOICE_KEEP_DAYS, PILOT_INVOICE_PATH, PilotFunnelBody, invoiceName } from "../../src/business/pilotRequest.js";
import { POW_TTL_MS, checkPow, makeChallenge, powBits, powKey } from "./pilotPow.js";
import { TERMS_FIELD, type LegalTermsStamp } from "../../src/lib/legalEntity.js";
import { CONFIRM_ASKED, PILOT_ASKS_URL, PILOT_CONFIRM_PATH, PILOT_UNCONFIRMED_DAYS, PILOT_TERMS_CHANGED, PILOT_TERMS_REQUIRED } from "../../src/business/pilotRequest.js";
import { HONEYPOT_FIELD, IDEMPOTENCY_KEY, isHoneypotFilled, PILOT_REPLY_WORKING_DAYS, PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH, PILOT_RETENTION_DAYS, PILOT_TEST_NOTICE_PATH, PilotConfirmBody, PilotDeliveryBody, PilotStatusBody, checkPilotRequest, newReference, pilotPing, CONFIRMATION_NOT_SENT, CONFIRMATION_SENT, CONFIRMATION_UNKNOWN, receivedLine, type PilotRequest, PILOT_SUBJECT_PATH, PilotSubjectBody } from "../../src/business/pilotRequest.js";
import { alertingFrom, deliver, type Alerting, type Channel, type ChannelKind, type Delivery, type Notice } from "../../src/ops/uptime.js";
import type { FetchLike } from "../../src/ops/syntheticChecks.js";
import type { PilotCheck, PilotCorrection, PilotStatus, SigninProvider } from "../../src/business/pilotRequest.js";
import { GROWTH_PATH } from "../../src/growth/api.js";
import { COMPANY_PATH } from "../../src/company/api.js";
import { CRM_FILE_PATH, CRM_PATH } from "../../src/company/crm.js";
import { oldKey, type OldKey } from "../../src/company/setup.js";
import { CrmDesk } from "./crmDesk.js";
import { CompanyDesk, type CompanyOptions } from "./companyDesk.js";
import { mondayOf } from "../../src/growth/content.js";
import { GrowthDesk, type GrowthOptions } from "./growthDesk.js";
import { COMMON_HEADERS, PAGE_HEADERS, isJsonType, rateKey, sameSecret, type Sql } from "./core.js";
import { NETWORK_HEADER, prefix48 } from "./edgeLimit.js";
import { PilotSealer, SEALED_TEXT_HEAD, SEALED_TEXT_PREFIX, SealKeyMissing, SealRefused, sealedFileHead, storedUnsealed, textKeyId, type SealPlace } from "./pilotSeal.js";
import { SupportDesk } from "./supportDesk.js";

/** The owner's channel for pilot requests: Worker secrets by these names (never a value in code or config). */
export const PILOT_CHANNEL_ENV: Partial<Record<ChannelKind, { url: string; token: string | null }>> = { ntfy: { url: "PILOT_NTFY_URL", token: "PILOT_NTFY_TOKEN" } };
/** How long the desk waits for the owner's channel before it answers the visitor all the same. */
export const NOTIFY_TIMEOUT_MS = 4_000;
/** How long the confirmation may take: it carries a picture, so longer than a notice; and how often one is sent or tried in all. */
export const CONFIRM_TIMEOUT_MS = 10_000, CONFIRM_TRIES = 5;
/** Sends one notice to the owner, the same words to every channel, the e-mail too; what each channel answered. */
export type PilotNotifier = (n: Notice) => Promise<Delivery[]>;
/** The owner's channel as the environment sets it (names only in its problems, never a value). */
/** The owner's ops topic, used when no pilot topic is set (10 Dec, the owner: "the same ntfy topic"). */
export const PILOT_FALLBACK_ENV: Partial<Record<ChannelKind, { url: string; token: string | null }>> = { ntfy: { url: "UPTIME_NTFY_URL", token: "UPTIME_NTFY_TOKEN" } };
export const pilotAlerting = (env: Record<string, unknown>): Alerting =>
  typeof env.PILOT_NTFY_URL === "string" && env.PILOT_NTFY_URL !== "" ? alertingFrom(env, PILOT_CHANNEL_ENV) : alertingFrom(env, PILOT_FALLBACK_ENV);
/**
 * The owner's messengers (14 Dec 2026, the owner: "connect to WhatsApp"), each from its own Worker secrets:
 *   Telegram (the Bot API): PILOT_TELEGRAM_BOT_TOKEN (from @BotFather) and PILOT_TELEGRAM_CHAT_ID (the owner's chat).
 *   WhatsApp (CallMeBot, to the owner's own number only): PILOT_WHATSAPP_PHONE (+ and digits) and PILOT_WHATSAPP_APIKEY.
 * A pair is used only when both halves are set and well formed; otherwise its problem is named (never a value).
 */
export const PILOT_MESSENGER_ENV = { telegram: ["PILOT_TELEGRAM_BOT_TOKEN", "PILOT_TELEGRAM_CHAT_ID"], whatsapp: ["PILOT_WHATSAPP_PHONE", "PILOT_WHATSAPP_APIKEY"], discord: ["PILOT_DISCORD_WEBHOOK_URL"] } as const;
/** A Discord channel webhook: Discord's own host, the webhook's id and token, nothing else (no query, no other host). */
const DISCORD_HOOKS = "https://discord.com/api/webhooks/";
const isDiscordWebhook = (u: string): boolean => u.startsWith(DISCORD_HOOKS) && /^\d{5,25}\/[A-Za-z0-9_-]{20,100}$/.test(u.slice(DISCORD_HOOKS.length));
export function pilotMessengers(env: Record<string, unknown>): { list: Channel[]; problems: string[] } {
  const v = (k: string) => (typeof env[k] === "string" ? (env[k] as string).trim() : "");
  const list: Channel[] = [], problems: string[] = [];
  const [tk, tc] = PILOT_MESSENGER_ENV.telegram, bot = v(tk), chat = v(tc);
  if (bot || chat) {
    if (!/^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(bot)) problems.push(`${tk} is not a bot token`);
    else if (!/^-?\d{3,20}$/.test(chat)) problems.push(`${tc} is not a chat id`);
    else list.push({ kind: "telegram", url: `https://api.telegram.org/bot${bot}/sendMessage`, token: chat });
  }
  const [wp, wk] = PILOT_MESSENGER_ENV.whatsapp, phone = v(wp).replace(/[\s-]/g, ""), key = v(wk);
  if (phone || key) {
    if (!/^\+?\d{8,15}$/.test(phone)) problems.push(`${wp} is not a phone number`);
    else if (!/^[A-Za-z0-9]{4,64}$/.test(key)) problems.push(`${wk} is not an API key`);
    else list.push({ kind: "whatsapp", url: `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(phone)}`, token: key });
  }
  const [dk] = PILOT_MESSENGER_ENV.discord, hook = v(dk);
  if (hook) {
    if (!isDiscordWebhook(hook)) problems.push(`${dk} is not a Discord webhook URL`);
    else list.push({ kind: "discord", url: hook, token: null });
  }
  return { list, problems };
}
/** Every URL channel the environment sets: the ntfy list, then the messengers (the e-mail is pilotMail's, ./pilotMail.ts). */
export const pilotChannelList = (env: Record<string, unknown>): Channel[] => [...pilotAlerting(env).list, ...pilotMessengers(env).list];
/** The channels set, by kind, and what is wrong with the rest (names only, never a value): what /inbox shows the owner. */
export function pilotChannelReport(env: Record<string, unknown>): { channels: ChannelKind[]; problems: string[] } {
  const a = pilotAlerting(env), m = pilotMessengers(env), e = pilotMail(env, NOTIFY_TIMEOUT_MS);
  return { channels: [...[...a.list, ...m.list].map((c) => c.kind), ...(e.send ? ["email" as const] : [])], problems: [...a.problems.filter((p) => !p.startsWith("no alert channel")), ...m.problems, ...e.problems] };
}
/** The notifier for the environment, or null when no channel is set (the request is then stored, and nobody is told). */
export function pilotNotifier(env: Record<string, unknown>, fetchFn: FetchLike, timeoutMs = NOTIFY_TIMEOUT_MS): PilotNotifier | null {
  const list = pilotChannelList(env), mail = pilotMail(env, timeoutMs).send;
  if (!list.length && !mail) return null;
  return async (n) => {
    const [sent, mailed] = await Promise.all([list.length ? deliver(n, list, fetchFn, timeoutMs) : Promise.resolve([]), mail ? mail(n) : Promise.resolve(null)]);
    return mailed ? [...sent, mailed] : sent;
  };
}

export const RATE_WINDOW_MS = 10 * 60 * 1000;
/** Requests a network address may send in the window (a refused one counts too). */
export const RATE_MAX = 5;
/** Requests one e-mail address may store in a day. */
export const PER_EMAIL_DAY = 3;
/**
 * The same for the owner's own address (28 Dec 2026, the owner: "so that I can always request things"), which may also ask
 * again while a request of theirs stands. Not without end: whoever knows the address could fill the mailbox from here.
 */
export const OWNER_EMAIL_DAY = 20;
/** Notices a day to the owner about a request whose confirmation could not be mailed: an address that cannot be mailed is no way to fill their mailbox. */
export const UNMAILED_NOTICES = 3;
/** Requests one network address may store in a day (an office behind one address too), and one IPv6 /48 together. */
export const ADDRESS_DAY = 10;
export const NETWORK_DAY = 30;
/** Of those, how many with a sample invoice. */
export const ADDRESS_FILES_DAY = 3;
export const NETWORK_FILES_DAY = 6;
/**
 * Requests stored in a day with a mail, a notice and room for a PDF. After it a request is still stored and answered
 * (24 Dec 2026: a flood turned real visitors away), and the owner reads it at /inbox, told once that the day is full
 * (tellFull); past the ceiling nothing is.
 */
export const DAY_CAP = 200;
export const DAY_CEILING = 1_000;
/** That the owner was told the day is full (kept a day, see prune), or that the notice failed (kept ten minutes). */
const FULL_TOLD = "day-full", FULL_FAILED = "full-failed";
export const IDEM_WINDOW_MS = 10 * 60 * 1000;
export const FAILS_MAX = 20;
/** The longest one form may take: its mail is waited for ten seconds (CONFIRM_TIMEOUT_MS). */
const TURN_MS = 20_000;
/** Presses and openings of the link in the mail, for one network address in the rate window. */
export const CONFIRMS_MAX = 30;
/** Where the link in the mail leads: the site itself, never the address a request came in on. */
const PILOT_SITE = "https://purseragent.com";
/** Test notices the owner may send in the rate window (each reaches every channel). */
export const TEST_MAX = 5;
/** Counts one network address may add to the form's counter in the rate window (a page load sends at most two). */
export const FUNNEL_MAX = 20;
/** Bot-check challenges one network address may fetch in the rate window. */
export const CHALLENGE_MAX = 20;
/** The words when the bot check did not pass: what a person can do. */
export const POW_REFUSED = "The page's check that you are a person did not finish. Please reload the page and send it again.";
/** The shortest inbox key that opens the inbox (PILOT_INBOX_KEY). */
export const INBOX_KEY_MIN = 32;
/** A request with its sample invoice: 2 MB of PDF as base64 and the fields (src/business/pilotRequest.ts). */
const MAX_BODY_BYTES = 3_000_000;
/** Sample invoices stored in a day, in all: the desk's storage stays bounded whatever comes. */
export const INVOICE_DAY_CAP = 20;
const DAY_MS = 86_400_000;

export const isPilotPath = (path: string): boolean => path === PILOT_REQUEST_PATH || path === PILOT_CONFIRM_PATH || path === PILOT_REQUESTS_ADMIN_PATH || path === PILOT_TEST_NOTICE_PATH || path === PILOT_FUNNEL_PATH || path === PILOT_CHALLENGE_PATH || path === PILOT_INVOICE_PATH || path === PILOT_SUBJECT_PATH || path === GROWTH_PATH || path === COMPANY_PATH || path === CRM_PATH || path === CRM_FILE_PATH;

/** A stored request as the owner reads it; `company` and `message` only on a request stored before 10 December. */
export interface PilotRow { reference: string; name: string; email: string; signed_in_with?: SigninProvider; phone?: string; residence?: string; comments?: string; invoice?: { name: string; size: number }; company?: string; message?: string; received_at: string; status: PilotStatus; status_at?: string; /** Whether the confirmation e-mail went out, and the service's code when it did not. */ unconfirmed?: boolean; confirmation?: { sent: boolean; at: string; error?: string; plain?: boolean; outcome?: string; why?: string }; terms_accepted?: { version: string; sha256: string; at: string } }
export interface PilotOptions {
  adminToken: string;
  /**
   * The owner's inbox key (14 Dec 2026, the owner: "our own platform to receive these requests on the website"): the
   * Worker secret PILOT_INBOX_KEY, read by /inbox. It reads the requests only. At least INBOX_KEY_MIN
   * characters, else it opens nothing; with one, the relay token no longer reads them.
   */
  inboxKey?: string;
  now?: () => Date;
  reference?: () => string;
  /** The owner's channel (pilotNotifier); null or missing: nobody is told, the request is stored all the same. */
  notify?: PilotNotifier | null;
  /** The channels set and what is wrong with the rest (pilotChannelReport): shown in /inbox, names only. */
  channels?: { channels: ChannelKind[]; problems: string[] };
  /**
   * The bot check (15 Dec 2026, ./pilotPow.ts): on, every request must carry a solved challenge before it is stored.
   * The Worker turns it on (worker/src/index.ts); off, as in the local relay, nothing changes.
   */
  botCheck?: boolean;
  /** The confirmation to the visitor (./pilotMail.ts pilotConfirm); missing or null: none is sent. */
  confirm?: PilotConfirmSend | null;
  /** The owner's own address (the secret PILOT_EMAIL_TO): it may ask as often as it likes (OWNER_EMAIL_DAY). */
  owner?: string;
  /** Whether a domain takes mail (./mailDomain.ts): false only when it surely does not. Unset: not asked. */
  takesMail?: (domain: string) => Promise<boolean | null>;
  /**
   * The sign-in's ticket check (./pilotSignin.ts signinTicketCheck, 20 Dec 2026): the provider whose sign-in gave the
   * e-mail sent, or null. Only the provider's name is kept (pilot_signin), never the ticket; missing: none is read.
   */
  signin?: (ticket: unknown, email: string, now: number) => Promise<SigninProvider | null>;
  /**
   * The terms a request must accept (21 Dec 2026, Art. 6:234 BW): set by the Worker only while PURSER_LEGAL_ENTITY parses
   * (worker/src/index.ts), from the bundle's stamp (src/redesign/legal.ts legalTermsStamp). Then a request is refused
   * unless its TERMS_FIELD is exactly the stamp's SHA-256, and stored with the version, that hash and the time
   * (pilot_terms); nothing else of the person. Missing or null, as before: no acceptance asked, none stored.
   */
  terms?: LegalTermsStamp | null;
  /**
   * The Growth desk (21 Dec 2026, ./growthDesk.ts): its agents, its page reader and who sends. Its tables are this
   * instance's, its one path is behind this desk's own key check. Missing (the local relay): the path answers 404.
   */
  growth?: GrowthOptions;
  /** The company desk (22 Dec 2026, ./companyDesk.ts): Today, Watch and Deadlines, on the same terms as the Growth desk. */
  company?: CompanyOptions;
  /** Where the desk's one log line per stored request goes (the reference and whether the owner was told; no personal data). */
  log?: (line: Record<string, unknown>) => void;
  /**
   * PILOT_SEAL_KEY (21 Dec 2026, ./pilotSeal.ts): the Worker secret the sample invoices and the optional fields are sealed
   * under at rest when it is set (AES-256-GCM, a key per row by HKDF). Missing or shorter than SEAL_KEY_MIN: nothing is
   * sealed or rewritten, and the owner's read of the desk says so (sealing, channel_problems).
   */
  sealKey?: string;
  /** PILOT_SEAL_KEY_PREVIOUS: the key before a rotation; it opens what it sealed, and the hourly sweep re-seals that under PILOT_SEAL_KEY. */
  sealKeyPrevious?: string;
}

/** Rows the hourly sweep (re)seals per table in one run: a few, so a run stays short whatever is pending. */
export const SEAL_BATCH = 10;

/** The optional fields sealed at rest (pilot_extra), each under its own key. */
const EXTRA_COLUMNS = ["phone", "residence", "comments"] as const;
/**
 * Who sent a request, sealed as one value in pilot_who (22 Dec 2026). `file`, on a row of that day only: their sample
 * invoice's file name, which now goes with the file (pilot_files.name, sealed on its own); the sweep moves it.
 */
interface Who { name: string; email: string; company: string; message: string; file?: string }
/** What the owner reads in place of a sealed field that does not open: never the stored bytes. */
export const UNREADABLE = "[unreadable: failed its integrity check]";
/** A field, or a file, sealed under a key that is not set now: not changed by anyone, and readable again with that key. */
export const UNREADABLE_KEY = "[unreadable: sealed with an earlier PILOT_SEAL_KEY]";
export const INVOICE_KEY_MISSING = "this sample invoice was sealed with an earlier PILOT_SEAL_KEY: set that key as PILOT_SEAL_KEY_PREVIOUS and it opens again";
const namePlace = (ref: string): SealPlace => ({ table: "pilot_files", column: "name", ref });
const addressOf = (email: string): string => email.trim().toLowerCase();
/** The mailbox an address ends up in, for the day's count only: "name+anything@" is name's, and Gmail reads past dots. */
export const mailboxOf = (email: string): string => {
  const a = addressOf(email), at = a.lastIndexOf("@"), host = a.slice(at + 1) === "googlemail.com" ? "gmail.com" : a.slice(at + 1), name = a.slice(0, at).split("+")[0] || a.slice(0, at);
  return `${host === "gmail.com" ? name.replaceAll(".", "") : name}@${host}`;
};
/** A request whose plain columns still say who sent it. */
const PLAIN_WHO = "(name <> '' OR email <> '' OR company <> '' OR message <> '')";
/** A sample invoice stored unsealed: its bytes ("%PDF-" in hex) or its file name. */
const PLAIN_FILE = `(hex(substr(data, 1, 5)) = '255044462D' OR (name <> '' AND name NOT LIKE '${SEALED_TEXT_PREFIX}%'))`;
/** The download's name when the stored one does not open. */
const NO_FILE_NAME = "sample.pdf";
/** Where a request's rows are, and how an erasure counts them. */
const REQUEST_TABLES = [["pilot_idem", "idem"], ["pilot_files", "files"], ["pilot_signin", "signin"], ["pilot_extra", "extra"], ["pilot_status", "status"], ["pilot_terms", "terms"], ["pilot_confirmed", "confirmation"], ["pilot_mail_way", "delivery"], ["pilot_verify", "verify"], ["pilot_who", "who"], ["pilot_requests", "requests"]] as const;
/** Whether a confirmation went: yes, no, not known (no answer in time), or null where no mail can be sent. */
type Mailed = boolean | "unknown" | null;
/** The answer for a sample invoice whose sealed bytes do not open or do not match their SHA-256. */
export const INVOICE_REFUSED = "the stored sample invoice failed its integrity check and is not served";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8" } });
/** The answer to a form posted without script: a plain page, nothing loaded, nothing run. */
function htmlAnswer(status: number, title: string, lines: string[]): Response {
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(title)} · Purser</title></head><body><main id="main"><h1>${escHtml(title)}</h1>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("")}<p><a href="/business#pilot">Back to the pilot</a></p></main></body></html>`;
  return new Response(body, { status, headers: { ...PAGE_HEADERS, "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } });
}

/** The pages behind the button in the mail: one heading, a few words, one button. No script, nothing loaded. */
function confirmPage(status: number, title: string, lines: string[], post: { r: string; t: string } | null = null, go: { href: string; words: string } | null = null): Response {
  const nonce = crypto.randomUUID(), button = post
    ? `<form method="post" action="${PILOT_CONFIRM_PATH}"><input type="hidden" name="r" value="${escHtml(post.r)}"><input type="hidden" name="t" value="${escHtml(post.t)}"><button>Yes, confirm it</button></form>`
    : go ? `<p><a class="b" href="${escHtml(go.href)}">${escHtml(go.words)}</a></p>` : "";
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="light dark"><title>${escHtml(title)} · Purser</title><style nonce="${nonce}">:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:17px/1.5 "Mona Sans",Inter,system-ui,sans-serif;background:light-dark(#eef4f4,#0a141e);color:light-dark(#0b1c2c,#f2f6f8)}main{box-sizing:border-box;width:min(520px,100%);padding:32px 24px}h1{font-size:32px;line-height:1.15;letter-spacing:-.03em;margin:0 0 14px}p{margin:0 0 14px;text-wrap:pretty}header{font-weight:700;letter-spacing:-.02em;margin:0 0 28px}button,.b{display:inline-block;margin-top:12px;padding:15px 26px;border:0;border-radius:12px;font:inherit;font-weight:640;background:light-dark(#0b1c2c,#f2f6f8);color:light-dark(#fff,#0b1c2c);text-decoration:none;cursor:pointer}:focus-visible{outline:3px solid light-dark(#007f78,#3fd0bf);outline-offset:3px}</style></head><body><main id="main"><header>Purser</header><h1>${escHtml(title)}</h1>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("")}${button}</main></body></html>`;
  return new Response(body, { status, headers: { ...PAGE_HEADERS, "cache-control": "no-store", "referrer-policy": "no-referrer", "content-security-policy": `default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` } });
}

async function sha256Hex(of: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", typeof of === "string" ? new TextEncoder().encode(of) : of);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class PilotDesk {
  private readonly now: () => Date;
  private readonly reference: () => string;
  private readonly growth: GrowthDesk | null;
  private readonly company: CompanyDesk | null;
  private readonly crm: CrmDesk | null;
  private readonly sealer: PilotSealer;

  constructor(private readonly sql: Sql, private readonly o: PilotOptions) {
    this.now = o.now ?? (() => new Date());
    this.reference = o.reference ?? (() => newReference());
    this.sealer = new PilotSealer({ seal: o.sealKey, previous: o.sealKeyPrevious });
    // The table keeps its columns of 30 Nov, so a Durable Object that already holds it needs no migration: since 10 Dec a
    // request stores the empty string in company and message (nothing of the visitor), and older rows keep theirs until
    // their 12 months are up.
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_requests (ref TEXT PRIMARY KEY, name TEXT NOT NULL, company TEXT NOT NULL, email TEXT NOT NULL, message TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("CREATE INDEX IF NOT EXISTS pilot_requests_at ON pilot_requests (at)");
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_idem (idem_key TEXT PRIMARY KEY, ref TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS hits (ip TEXT NOT NULL, at INTEGER NOT NULL)");
    // The owner's status per request (14 Dec 2026): its own table, so the requests' table keeps its columns.
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_status (ref TEXT PRIMARY KEY, status TEXT NOT NULL, at INTEGER NOT NULL)");
    // The optional fields (15 Dec 2026): a phone number, where the person is based, a comment; a row only when one is given,
    // deleted with its request.
    // The form's counter (15 Dec 2026): counts per UTC day and event, nothing of the person; kept PILOT_FUNNEL_DAYS days.
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_funnel (day TEXT NOT NULL, event TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, event))");
    // The bot check's used challenges (15 Dec 2026): each one's random part, for POW_TTL_MS, so one answer sends once.
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_pow_used (rand TEXT PRIMARY KEY, at INTEGER NOT NULL)");
    // The sample invoices (15 Dec 2026): one PDF per request at most, kept PILOT_INVOICE_KEEP_DAYS days or as long as
    // its request, whichever is shorter; the owner reads it, nothing here opens it.
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_files (ref TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL)");
    // The AI's guess of 15 Dec 2026 is gone (the owner, the same day: "the ai read guess is pretty bad and should be
    // removed"): its table and every guess in it are deleted.
    sql.exec("DROP TABLE IF EXISTS pilot_ai");
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_extra (ref TEXT PRIMARY KEY, phone TEXT, residence TEXT, comments TEXT)");
    // Who sent it (22 Dec 2026, the owner: "encrypt and secure all"): with PILOT_SEAL_KEY set, the name, the e-mail address
    // and an older row's company and message are stored here, sealed as one value, and the plain columns hold the empty
    // string. The address is found again by its keyed fingerprint. Without the key: as before. file_inside: the row may
    // still hold the file's name, as the first ones did; the sweep moves that to the file's own row, which goes sooner.
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_who (ref TEXT PRIMARY KEY, sealed TEXT NOT NULL, email_fp TEXT NOT NULL, file_inside INTEGER NOT NULL DEFAULT 1)");
    try { sql.exec("ALTER TABLE pilot_who ADD COLUMN file_inside INTEGER NOT NULL DEFAULT 1"); } catch { /* it has it */ }
    sql.exec("CREATE INDEX IF NOT EXISTS pilot_who_email ON pilot_who (email_fp)");
    // Sign-in to fill in the form (20 Dec 2026, ./pilotSignin.ts): which provider gave the e-mail, by its name only.
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_signin (ref TEXT PRIMARY KEY, provider TEXT NOT NULL)");
    // The terms accepted with a request (21 Dec 2026): their version, the SHA-256 of the accepted set and the time; a row
    // only while the terms are live, deleted with its request.
    // Whether the confirmation went out (27 Dec 2026): it stood in the log only, where nobody saw that one never left.
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_confirmed (ref TEXT PRIMARY KEY, ok INTEGER NOT NULL, error TEXT, at INTEGER NOT NULL, tries INTEGER NOT NULL)");
    // Whether the address was confirmed by its owner (28 Dec 2026): a row for each request that waits or waited for it. None:
    // it came in before that day, or the person signed in with a provider that knows the address.
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_verify (ref TEXT PRIMARY KEY, confirmed_at INTEGER)");
    // How the last one went out (the pass, or plain words only) and what the mail service said became of it (28 Dec 2026).
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_mail_way (ref TEXT PRIMARY KEY, plain INTEGER NOT NULL, outcome TEXT, why TEXT, at INTEGER NOT NULL, told_at INTEGER)");
    sql.exec("CREATE TABLE IF NOT EXISTS pilot_terms (ref TEXT PRIMARY KEY, version TEXT NOT NULL, sha256 TEXT NOT NULL, at INTEGER NOT NULL)");
    this.growth = o.growth ? new GrowthDesk(sql, { ...o.growth, now: this.now, log: o.log ?? ((l) => console.log(JSON.stringify(l))), requests: () => this.waiting(), sealer: this.sealer }) : null;
    const support = o.growth && o.company ? new SupportDesk(sql, { now: this.now, sealer: this.sealer, sender: o.growth.sender }) : null;
    // The records link this desk's requests and the Growth desk's leads, so they need both.
    this.crm = this.growth && support && o.growth ? new CrmDesk(sql, {
      sealer: this.sealer, now: this.now, log: (l) => this.logLine(l), growth: this.growth,
      requests: async () => { const rows = await this.requests(); return { rows, unreadable: new Set(rows.filter((r) => r.email === UNREADABLE).map((r) => r.reference)) }; },
      setRequest: (ref, status) => { sql.exec("INSERT OR REPLACE INTO pilot_status (ref, status, at) SELECT ref, ?, ? FROM pilot_requests WHERE ref = ?", status, this.now().getTime(), ref); },
      eraseRequest: (ref) => { this.eraseRequest(ref); }, support, sender: o.growth.sender,
    }) : null;
    this.company = o.company ? new CompanyDesk(sql, { ...o.company, now: this.now, log: (l) => this.logLine(l), more: async () => (await this.crm?.items()) ?? [], support, names: async () => (await this.crm?.names()) ?? [], growthSpend: () => this.growth?.spent() ?? { days: null, cap: 0 }, seal: () => this.sealStatus(),
      push: o.notify ? async (subject, text, id) => (await o.notify!({ id, key: "company", kind: "info", at: this.now().toISOString(), subject, text })).some((d) => d.ok) : null }) : null;
  }

  /** For the Growth desk's Monday brief: the pilot requests not answered yet, and this week's. Counts only. */
  private waiting(): { new: number; this_week: number } {
    const n = (q: string, ...b: (string | number)[]) => (this.sql.exec(q, ...b).toArray()[0] as { n: number }).n;
    return {
      new: n("SELECT COUNT(*) AS n FROM pilot_requests r LEFT JOIN pilot_status s ON s.ref = r.ref WHERE COALESCE(s.status, 'new') = 'new' AND r.ref NOT IN (SELECT ref FROM pilot_verify WHERE confirmed_at IS NULL)"),
      this_week: n("SELECT COUNT(*) AS n FROM pilot_requests WHERE at >= ? AND ref NOT IN (SELECT ref FROM pilot_verify WHERE confirmed_at IS NULL)", Date.parse(`${mondayOf(this.now().getTime())}T00:00:00Z`)),
    };
  }

  /** Deletes what is past its time: requests after 12 months, keys and the rate window after ten minutes, a sender's share of the day after one day. */
  prune(): { requests: number } {
    const t = this.now().getTime();
    const old = this.sql.exec("SELECT COUNT(*) AS n FROM pilot_requests WHERE at < ?", t - PILOT_RETENTION_DAYS * DAY_MS).toArray()[0] as { n: number };
    this.sql.exec("DELETE FROM pilot_requests WHERE at < ?", t - PILOT_RETENTION_DAYS * DAY_MS);
    // Never confirmed, and nobody here did anything with it: gone after two weeks.
    this.sql.exec("DELETE FROM pilot_requests WHERE at < ? AND ref IN (SELECT ref FROM pilot_verify WHERE confirmed_at IS NULL) AND ref NOT IN (SELECT ref FROM pilot_status WHERE status <> 'new')", t - PILOT_UNCONFIRMED_DAYS * DAY_MS);
    this.sql.exec("DELETE FROM pilot_verify WHERE ref NOT IN (SELECT ref FROM pilot_requests)");
    this.sql.exec("DELETE FROM pilot_who WHERE ref NOT IN (SELECT ref FROM pilot_requests)");
    this.sql.exec("DELETE FROM pilot_status WHERE ref NOT IN (SELECT ref FROM pilot_requests)");
    this.sql.exec("DELETE FROM pilot_extra WHERE ref NOT IN (SELECT ref FROM pilot_requests)");
    this.sql.exec("DELETE FROM pilot_signin WHERE ref NOT IN (SELECT ref FROM pilot_requests)");
    this.sql.exec("DELETE FROM pilot_confirmed WHERE ref NOT IN (SELECT ref FROM pilot_requests)");
    this.sql.exec("DELETE FROM pilot_mail_way WHERE ref NOT IN (SELECT ref FROM pilot_requests)");
    this.sql.exec("DELETE FROM pilot_terms WHERE ref NOT IN (SELECT ref FROM pilot_requests)");
    this.sql.exec("DELETE FROM pilot_files WHERE ref NOT IN (SELECT ref FROM pilot_requests) OR at < ?", t - PILOT_INVOICE_KEEP_DAYS * DAY_MS);
    this.sql.exec("DELETE FROM pilot_idem WHERE at <= ?", t - IDEM_WINDOW_MS);
    // What an address stored today is counted for a day; every other count for the window.
    this.sql.exec("DELETE FROM hits WHERE at <= ? OR (at <= ? AND ip NOT LIKE 'day-%')", t - DAY_MS, t - RATE_WINDOW_MS);
    this.sql.exec("DELETE FROM pilot_pow_used WHERE at <= ?", t - POW_TTL_MS);
    this.sql.exec("DELETE FROM pilot_funnel WHERE day < ?", new Date(t - PILOT_FUNNEL_DAYS * DAY_MS).toISOString().slice(0, 10));
    // The Growth desk's own deletions: a fault there never stops a pilot request.
    try { this.growth?.prune(); } catch { (this.o.log ?? ((l) => console.error(JSON.stringify(l))))({ level: "error", event: "growth_desk", action: "prune", ok: false, status: 500 }); }
    try { this.company?.prune(); } catch { this.logLine({ level: "error", event: "company_desk", action: "prune" }); }
    return { requests: old.n };
  }

  /**
   * The hourly sweep (21 Dec 2026; review: never on a visitor's request): with PILOT_SEAL_KEY set, seals up to SEAL_BATCH
   * sample invoices and SEAL_BATCH optional-field rows still stored unsealed or under PILOT_SEAL_KEY_PREVIOUS, in place.
   * Each value is opened (an unsealed file checked against its SHA-256), sealed, opened again and compared before the
   * stored value is replaced, and only while it is still the one read. A row that fails is left as it was and logged by
   * its reference and column, never its contents; the rest go on. Without a usable key it does nothing at all. The
   * Growth desk's rows go along (./growthDesk.ts resealPending), counted as `growth`.
   */
  async sealPending(limit = SEAL_BATCH): Promise<{ files: number; fields: number; who: number; failed: number; growth?: number; records?: number }> {
    const done = { files: 0, fields: 0, who: 0, failed: 0 };
    if (!this.sealer.on) return done;
    const { current, previous } = await this.sealer.ids();
    const fail = (ref: string, column: string, e: unknown) => { done.failed++; this.logLine({ level: "warn", event: "pilot_seal_sweep_failed", reference: ref, column, error: e instanceof SealRefused ? "SealRefused" : (e as Error)?.name ?? "Error" }); };
    // An unsealed PDF starts "%PDF-" (hex 255044462D); one under the previous key starts "PSL2" and that key's id.
    const prevFile = previous ? sealedFileHead(previous) : "-";
    const prevText = previous ? `${SEALED_TEXT_PREFIX}${previous}:%` : "-";
    const files = this.sql.exec(`SELECT ref, name, sha256, data, (hex(substr(data, 1, 5)) = '255044462D' OR hex(substr(data, 1, 8)) = ?) AS bytes_due FROM pilot_files WHERE ${PLAIN_FILE} OR hex(substr(data, 1, 8)) = ? OR name LIKE ? ORDER BY random() LIMIT ?`, prevFile, prevFile, prevText, limit).toArray() as { ref: string; name: string; sha256: string; data: ArrayBuffer | Uint8Array; bytes_due: number }[];
    for (const r of files) {
      const place = { table: "pilot_files", column: "data", ref: r.ref, sha256: r.sha256 } as const;
      // Its name on its own, so a file whose bytes are refused does not leave its name unsealed.
      if (r.name && (textKeyId(r.name) === null || textKeyId(r.name) === previous)) {
        try { await this.keepFileName(r.ref, (await this.sealer.openText(r.name, namePlace(r.ref)))!, r.name); } catch (e) { fail(r.ref, "name", e); continue; }
      }
      if (!r.bytes_due) { done.files++; continue; }
      try {
        const old = r.data instanceof Uint8Array ? new Uint8Array(r.data) : new Uint8Array(r.data);
        const plain = await this.sealer.openFile(old, place);
        const sealed = await this.sealer.sealFile(plain, place);
        if (!sameBytes(await this.sealer.openFile(sealed, place), plain)) throw new SealRefused("the sealed file did not open to the same bytes");
        this.sql.exec("UPDATE pilot_files SET data = ? WHERE ref = ? AND data = ?", sealed, r.ref, old.slice().buffer);
        done.files++;
      } catch (e) { fail(r.ref, "data", e); }
    }
    const fresh = `${SEALED_TEXT_PREFIX}%`;
    const due = (c: string) => `(${c} IS NOT NULL AND (${c} NOT LIKE ? OR ${c} LIKE ?))`;
    const rows = this.sql.exec(`SELECT ref, phone, residence, comments FROM pilot_extra WHERE ${EXTRA_COLUMNS.map(due).join(" OR ")} ORDER BY random() LIMIT ?`, ...EXTRA_COLUMNS.flatMap(() => [fresh, prevText]), limit).toArray() as ({ ref: string } & Record<(typeof EXTRA_COLUMNS)[number], string | null>)[];
    for (const r of rows) {
      for (const c of EXTRA_COLUMNS) {
        const v = r[c];
        if (v === null || (v.startsWith(SEALED_TEXT_PREFIX) && textKeyId(v) !== previous)) continue;
        const place = { table: "pilot_extra", column: c, ref: r.ref } as const;
        try {
          const plain = await this.sealer.openText(v, place);
          const sealed = await this.sealer.sealText(plain, place);
          if (plain === null || sealed === null || (await this.sealer.openText(sealed, place)) !== plain) throw new SealRefused("the sealed field did not open to the same text");
          this.sql.exec(`UPDATE pilot_extra SET ${c} = ? WHERE ref = ? AND ${c} = ?`, sealed, r.ref, v);
          done.fields++;
        } catch (e) { fail(r.ref, c, e); }
      }
    }
    // Who sent it. A row still plain: sealed, stored, read back from the store and compared; only then are the plain columns
    // emptied, and only while they still say what was sealed. One under the previous key is sealed again the same way.
    for (const { ref } of this.sql.exec(`SELECT ref FROM pilot_requests WHERE ${PLAIN_WHO} ORDER BY random() LIMIT ?`, limit).toArray() as { ref: string }[]) {
      try {
        const was = this.plainWho(ref);
        if (!was) continue;
        await this.keepWho(ref, was, null);
        const now = await this.sealedWho(ref);
        if (JSON.stringify(now) !== JSON.stringify(was)) throw new SealRefused("the sealed request did not read back the same");
        if (JSON.stringify(this.plainWho(ref)) !== JSON.stringify(was)) continue;
        this.sql.exec("UPDATE pilot_requests SET name = '', company = '', email = '', message = '' WHERE ref = ?", ref);
        done.who++;
      } catch (e) { fail(ref, "who", e); }
    }
    // The first sealed rows also held the file's name: it moves to the file's row, if that is still there, and is gone here.
    for (const r of this.sql.exec("SELECT ref, sealed FROM pilot_who WHERE (file_inside = 1 AND sealed LIKE ?) OR sealed LIKE ? ORDER BY random() LIMIT ?", `${SEALED_TEXT_PREFIX}${current}:%`, prevText, limit).toArray() as { ref: string; sealed: string }[]) {
      try {
        const was = await this.sealedWho(r.ref);
        if (!was) continue;
        if (was.file) await this.keepFileName(r.ref, was.file, "");
        await this.keepWho(r.ref, was, r.sealed); done.who++;
      } catch (e) { fail(r.ref, "who", e); }
    }
    if (this.growth) {
      const g = await this.growth.resealPending(limit), c = await this.crm?.resealPending(limit);
      return { ...done, failed: done.failed + g.failed + (c?.failed ?? 0), growth: g.rows, ...(c ? { records: c.rows } : {}) };
    }
    return done;
  }

  /**
   * Whether what the desk stores is sealed, for the owner (GET /api/pilot-requests: `sealing`, and its problem among
   * channel_problems, shown in /inbox): the key's state, and how many values wait for the sweep, unsealed or under the
   * previous key. `previous_key` is the one answer to "may the old key be deleted": every count at 0, whatever it counts.
   * And how many neither key opens (under_missing_key, there only above 0). Counts only, never a value.
   */
  async sealStatus(): Promise<{ on: boolean; problem: string | null; unsealed: { files: number; fields: number; who: number }; under_previous_key: { files: number; fields: number; who: number; growth?: number; records?: number } | null; previous_key: OldKey | null; under_missing_key?: { files: number; fields: number; who: number; growth?: number; records?: number } }> {
    const ids = await this.sealer.ids(), { previous } = ids;
    const n = (q: string, ...b: (string | number)[]) => (this.sql.exec(q, ...b).toArray()[0] as { n: number }).n;
    const fieldsWhere = (op: string) => EXTRA_COLUMNS.map((c) => `(CASE WHEN ${c} IS NOT NULL AND ${c} ${op} ? THEN 1 ELSE 0 END)`).join(" + ");
    const unsealed = { files: n(`SELECT COUNT(*) AS n FROM pilot_files WHERE ${PLAIN_FILE}`), fields: n(`SELECT COALESCE(SUM(${fieldsWhere("NOT LIKE")}), 0) AS n FROM pilot_extra`, ...EXTRA_COLUMNS.map(() => `${SEALED_TEXT_PREFIX}%`)), who: n(`SELECT COUNT(*) AS n FROM pilot_requests WHERE ${PLAIN_WHO}`) };
    // Counted in SQL by the key id after the magic, as the sweep finds them (re-review: no file is read into memory).
    const underPrevious = previous ? {
      files: n("SELECT COUNT(*) AS n FROM pilot_files WHERE hex(substr(data, 1, 8)) = ? OR name LIKE ?", sealedFileHead(previous), `${SEALED_TEXT_PREFIX}${previous}:%`),
      fields: n(`SELECT COALESCE(SUM(${fieldsWhere("LIKE")}), 0) AS n FROM pilot_extra`, ...EXTRA_COLUMNS.map(() => `${SEALED_TEXT_PREFIX}${previous}:%`)),
      who: n("SELECT COUNT(*) AS n FROM pilot_who WHERE sealed LIKE ?", `${SEALED_TEXT_PREFIX}${previous}:%`),
      ...(this.growth ? { growth: this.growth.countUnderPrevious(previous) } : {}), ...(this.crm ? { records: this.crm.countUnderPrevious(previous) } : {}),
    } : null;
    // Every count, so one added above is never forgotten here; the optional fields by the row they are in, not by value.
    const fieldRows = previous ? n(`SELECT COUNT(*) AS n FROM pilot_extra WHERE ${fieldsWhere("LIKE")} > 0`, ...EXTRA_COLUMNS.map(() => `${SEALED_TEXT_PREFIX}${previous}:%`)) : 0;
    // Under any other key: PILOT_SEAL_KEY replaced without its previous one, or replaced twice before the sweep was done.
    const heads = [ids.current, previous].map((id) => `${SEALED_TEXT_PREFIX}${id ?? ""}:`);
    const missing = {
      files: n("SELECT COUNT(*) AS n FROM pilot_files WHERE (hex(substr(data, 1, 4)) = ? AND hex(substr(data, 1, 8)) NOT IN (?, ?)) OR (name LIKE ? AND substr(name, 1, ?) NOT IN (?, ?))",
        sealedFileHead(""), sealedFileHead(ids.current ?? ""), sealedFileHead(previous ?? ""), `${SEALED_TEXT_PREFIX}%`, SEALED_TEXT_HEAD, ...heads),
      fields: n(`SELECT COALESCE(SUM(${EXTRA_COLUMNS.map((c) => `(CASE WHEN ${c} LIKE '${SEALED_TEXT_PREFIX}%' AND substr(${c}, 1, ${SEALED_TEXT_HEAD}) NOT IN (?, ?) THEN 1 ELSE 0 END)`).join(" + ")}), 0) AS n FROM pilot_extra`, ...EXTRA_COLUMNS.flatMap(() => heads)),
      who: n("SELECT COUNT(*) AS n FROM pilot_who WHERE sealed LIKE ? AND substr(sealed, 1, ?) NOT IN (?, ?)", `${SEALED_TEXT_PREFIX}%`, SEALED_TEXT_HEAD, ...heads),
      ...(this.growth ? { growth: this.growth.countUnderMissing(ids) } : {}), ...(this.crm ? { records: this.crm.countUnderMissing(ids) } : {}),
    };
    const lost = Object.values(missing).reduce((a, b) => a + b, 0);
    return { on: this.sealer.on, problem: this.sealer.problem, unsealed, under_previous_key: underPrevious, previous_key: underPrevious && oldKey(Object.values({ ...underPrevious, fields: fieldRows }).reduce((a, b) => a + b, 0)), ...(lost ? { under_missing_key: missing } : {}) };
  }

  // ── Who sent a request ──

  /** What the plain columns still say of a request; null once they are empty (sealed), or the request is gone. */
  private plainWho(ref: string): Who | null {
    const r = this.sql.exec(`SELECT name, email, company, message FROM pilot_requests WHERE ref = ? AND ${PLAIN_WHO}`, ref).toArray()[0] as unknown as Who | undefined;
    return r ? { name: r.name, email: r.email, company: r.company, message: r.message } : null;
  }
  /** The sealed row, opened; null when there is none. Throws SealRefused when it does not open. */
  private async sealedWho(ref: string): Promise<Who | null> {
    const r = this.sql.exec("SELECT sealed FROM pilot_who WHERE ref = ?", ref).toArray()[0] as { sealed: string } | undefined;
    if (!r) return null;
    if (textKeyId(r.sealed) === null) throw new SealRefused(`the pilot_who.sealed of ${ref} is not sealed`);
    return JSON.parse((await this.sealer.openText(r.sealed, { table: "pilot_who", column: "sealed", ref }))!) as Who;
  }
  /** Stores a request's sealed row with its address's fingerprint, while the request is there and, for a row sealed before (`over`), still the one read. */
  private async keepWho(ref: string, { name, email, company, message }: Who, over: string | null): Promise<void> {
    const sealed = await this.sealer.sealText(JSON.stringify({ name, email, company, message }), { table: "pilot_who", column: "sealed", ref }), [fp] = await this.sealer.fingerprints(addressOf(email), "email");
    if (over !== null) this.sql.exec("UPDATE pilot_who SET sealed = ?, email_fp = ?, file_inside = 0 WHERE ref = ? AND sealed = ?", sealed, fp!, ref, over);
    else this.sql.exec("INSERT OR REPLACE INTO pilot_who (ref, sealed, email_fp, file_inside) SELECT ref, ?, ?, 0 FROM pilot_requests WHERE ref = ?", sealed, fp!, ref);
  }
  /** Seals a sample invoice's file name on the file's own row while it still says `over`; opened again and compared before it is stored. */
  private async keepFileName(ref: string, name: string, over: string): Promise<void> {
    const sealed = (await this.sealer.sealText(name, namePlace(ref)))!;
    if ((await this.sealer.openText(sealed, namePlace(ref))) !== name) throw new SealRefused("the sealed file name did not open to the same text");
    this.sql.exec("UPDATE pilot_files SET name = ? WHERE ref = ? AND name = ?", sealed, ref, over);
  }
  /** The file's name as the owner reads it; "" when there is no file (any more). */
  private async fileName(ref: string): Promise<string> {
    const r = this.sql.exec("SELECT name FROM pilot_files WHERE ref = ?", ref).toArray()[0] as { name: string } | undefined;
    if (!r) return "";
    try { return (r.name ? await this.sealer.openText(r.name, namePlace(ref)) : (await this.sealedWho(ref))?.file) || NO_FILE_NAME; } catch (e) {
      if (!(e instanceof SealRefused)) throw e;
      this.logLine({ level: "warn", event: "pilot_seal_refused", reference: ref, column: "name" });
      return NO_FILE_NAME;
    }
  }
  /** Who sent it, as the owner reads it: UNREADABLE in each place when the sealed row does not open. */
  private async whoOf(ref: string): Promise<Who> {
    const plain = this.plainWho(ref);
    if (plain) return plain;
    try { return (await this.sealedWho(ref)) ?? { name: "", email: "", company: "", message: "" }; } catch (e) {
      if (!(e instanceof SealRefused)) throw e;
      this.logLine({ level: "warn", event: "pilot_seal_refused", reference: ref, column: "who" });
      return { name: UNREADABLE, email: UNREADABLE, company: "", message: "" };
    }
  }
  /** The requests of one e-mail address, oldest first: by its fingerprint, and by the plain column where a row still has one. */
  private async refsOf(email: string, since = 0): Promise<string[]> {
    const fps = await this.sealer.fingerprints(addressOf(email), "email"), marks = fps.map(() => "?").join(", ") || "NULL";
    return (this.sql.exec(`SELECT r.ref FROM pilot_requests r LEFT JOIN pilot_who w ON w.ref = r.ref WHERE r.at > ? AND (lower(r.email) = ? OR w.email_fp IN (${marks})) ORDER BY r.at`, since, addressOf(email), ...fps).toArray() as { ref: string }[]).map((r) => r.ref);
  }
  /** How many requests were sealed under a key this Worker does not have: an answer about one address says so. */
  private async unreadableWho(): Promise<number> {
    const { current, previous } = await this.sealer.ids();
    return (this.sql.exec("SELECT COUNT(*) AS n FROM pilot_who WHERE sealed NOT LIKE ? AND sealed NOT LIKE ?", `${SEALED_TEXT_PREFIX}${current ?? "-"}:%`, `${SEALED_TEXT_PREFIX}${previous ?? "-"}:%`).toArray()[0] as { n: number }).n;
  }

  /** One optional field as the owner reads it: opened, or UNREADABLE when its seal does not hold. */
  private async extraField(ref: string, column: (typeof EXTRA_COLUMNS)[number], stored: string | null): Promise<string | null> {
    try { return await this.sealer.openText(stored, { table: "pilot_extra", column, ref }); } catch (e) {
      if (!(e instanceof SealRefused)) throw e;
      this.logLine({ level: "warn", event: "pilot_seal_refused", reference: ref, column });
      return e instanceof SealKeyMissing ? UNREADABLE_KEY : UNREADABLE;
    }
  }

  /** The company desk's hourly look (the cron's, ./index.ts pilotPrune). */
  async watchRun(): Promise<void> {
    await this.crm?.tidy().catch((e: unknown) => this.logLine({ level: "error", event: "crm_tidy_failed", error: e instanceof Error ? e.name : "Error" }));
    await this.company?.look();
    await this.company?.morningRun().catch((e: unknown) => this.logLine({ level: "error", event: "company_morning_failed", error: e instanceof Error ? e.name : "Error" }));
  }

  private logLine(l: Record<string, unknown>): void { (this.o.log ?? ((x: Record<string, unknown>) => console.log(JSON.stringify(x))))(l); }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    this.prune();
    if (url.pathname === PILOT_REQUESTS_ADMIN_PATH) {
      if (req.method === "GET" || req.method === "HEAD") return this.list(req);
      return req.method === "POST" ? this.setStatus(req) : json(405, { error: "method not allowed: GET, POST" });
    }
    if (url.pathname === PILOT_INVOICE_PATH) return req.method === "GET" ? this.invoice(req, url) : json(405, { error: "method not allowed: GET" });
    if (url.pathname === PILOT_TEST_NOTICE_PATH) return req.method === "POST" ? this.testNotice(req) : json(405, { error: "method not allowed: POST" });
    if (url.pathname === PILOT_SUBJECT_PATH) return req.method === "POST" ? this.subject(req) : json(405, { error: "method not allowed: POST" });
    if (url.pathname === GROWTH_PATH) return this.growth ? (await this.refuseUnlessKeyed(req)) ?? this.growth.fetch(req) : json(404, { error: "not found" });
    if (url.pathname === COMPANY_PATH) return this.company ? (await this.refuseUnlessKeyed(req)) ?? this.company.fetch(req) : json(404, { error: "not found" });
    if (url.pathname === CRM_PATH || url.pathname === CRM_FILE_PATH) return this.crm ? (await this.refuseUnlessKeyed(req)) ?? this.crm.fetch(req) : json(404, { error: "not found" });
    if (url.pathname === PILOT_CHALLENGE_PATH) return req.method === "GET" ? this.challenge(req) : json(405, { error: "method not allowed: GET" });
    if (url.pathname === PILOT_FUNNEL_PATH) return req.method === "POST" ? this.funnel(req, url) : json(405, { error: "method not allowed: POST" });
    if (url.pathname === PILOT_CONFIRM_PATH) return ["GET", "HEAD", "POST"].includes(req.method) ? this.confirmAddress(req, url) : json(405, { error: "method not allowed: GET, POST" });
    if (url.pathname !== PILOT_REQUEST_PATH) return json(404, { error: "not found" });
    if (req.method !== "POST") return json(405, { error: "method not allowed: POST" });
    return this.submit(req, url);
  }

  private addr(req: Request): string {
    return rateKey(req.headers.get("cf-connecting-ip") ?? "unknown");
  }
  private count(key: string): number {
    return (this.sql.exec("SELECT COUNT(*) AS n FROM hits WHERE ip = ?", key).toArray()[0] as { n: number }).n;
  }

  /**
   * This sender's own share of the day: its address, and its IPv6 /48 (the Worker's key for it, or read from the address
   * where the desk is asked directly). Null while there is room; else what is full.
   */
  private shares(req: Request, file: boolean): { full: "requests" | "files" | null; take: () => void } {
    const network = req.headers.get(NETWORK_HEADER) ?? prefix48(req.headers.get("cf-connecting-ip") ?? "");
    const who: [string, number, number][] = [[this.addr(req), ADDRESS_DAY, ADDRESS_FILES_DAY], ...(network ? [[network, NETWORK_DAY, NETWORK_FILES_DAY] as [string, number, number]] : [])];
    const full = who.some(([k, max]) => this.count(`day-sent:${k}`) >= max) ? "requests" : file && who.some(([k, , max]) => this.count(`day-file:${k}`) >= max) ? "files" : null;
    const at = this.now().getTime();
    return { full, take: () => { for (const [k] of who) for (const kind of file ? ["sent", "file"] : ["sent"]) this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", `day-${kind}:${k}`, at); } };
  }

  private async submit(req: Request, url: URL): Promise<Response> {
    const type = req.headers.get("content-type");
    const form = /^application\/x-www-form-urlencoded\s*(?:;|$)/i.test((type ?? "").trim());
    const refuse = (status: number, error: string, extra: Record<string, unknown> = {}) =>
      form ? htmlAnswer(status, "Not sent", [error, "You can also e-mail us: the address is on the pilot page."]) : json(status, { error, ...extra });
    // Only this site's own pages may send it: a browser always says where a POST comes from.
    if (req.headers.get("origin") !== url.origin) return refuse(403, "requests must come from this site's own pages");
    if (!form && !isJsonType(type)) return json(415, { error: "send the request as JSON (application/json) or as a form" });
    const raw = await cappedText(req, MAX_BODY_BYTES);
    if (raw === null) return refuse(413, "the request is too large");
    let body: Record<string, unknown>;
    if (form) body = Object.fromEntries(new URLSearchParams(raw));
    else {
      try { const v = JSON.parse(raw) as unknown; body = typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; } catch { return json(400, { error: "the body is not JSON" }); }
    }
    // The honeypot (28 Dec 2026): a browser that fills in forms by itself filled it for a person, the request was thrown
    // away and the page said that a mail was sent. So it is only noted: the bot check and the button in the mail decide.
    if (isHoneypotFilled(body)) this.logLine({ level: "info", event: "pilot_trap_filled" });
    delete body[HONEYPOT_FIELD];
    delete body["website"]; // its name until that day, still sent by a page that was open then
    const checked = checkPilotRequest(body);
    // One at a time for one mailbox, as the day's mails to it are counted: a double click, or two forms at the same moment, never
    // become two requests, and many ways to write one address at once are no more mails than one after another.
    return this.oneAtATime(checked.ok ? mailboxOf(checked.value.email) : crypto.randomUUID(), () => this.take(req, body, checked, form, refuse));
  }

  /** Which addresses are being handled now, and since when: a time, never a promise of another request, which would hang here when that visitor left. */
  private readonly turns = new Map<string, number>();
  private async oneAtATime<T>(key: string, run: () => Promise<T>): Promise<T> {
    // A turn that was never given back (the visitor closed the page) is over after TURN_MS.
    while (Date.now() - (this.turns.get(key) ?? 0) < TURN_MS) await new Promise((r) => setTimeout(r, 50));
    const mine = Date.now();
    this.turns.set(key, mine);
    try { return await run(); } finally { if (this.turns.get(key) === mine) this.turns.delete(key); }
  }

  /** A form that came in whole: the limits, the bot check, the address, and then stored or not. */
  private async take(req: Request, body: Record<string, unknown>, checked: PilotCheck, form: boolean, refuse: (status: number, error: string, extra?: Record<string, unknown>) => Response): Promise<Response> {
    const at = this.now().getTime();
    // The same request again within the window: its own key, or everything the person sent, give the first one's answer.
    // Everything, not the name and e-mail alone (22 Dec 2026): one sent again with an invoice, a number or a comment
    // is a new request, or what was added would be dropped while the page says it was received.
    // Sent again signed in is a new one too: the first may have been let go because nobody vouched for the address.
    const signed = typeof body.signin === "string" && body.signin ? "signed" : "";
    const given = typeof body.idempotency_key === "string" && IDEMPOTENCY_KEY.test(body.idempotency_key) ? `k:${body.idempotency_key}${signed}` : null;
    // Everything the visitor filled in: the same request sent again with more in it is a new one.
    const sent = checked.ok ? checked.value : null;
    const fields = sent ? JSON.stringify([sent.email, sent.name, sent.phone ?? "", sent.residence ?? "", sent.comments ?? "", sent.invoice ? [sent.invoice.name, await sha256Hex(sent.invoice.bytes)] : null, ...(signed ? [signed] : [])]) : null;
    // Ten minutes in the store: a keyed fingerprint where there is a key, so a copy cannot be tested against a guess.
    const same = fields === null ? null : `h:${(await this.sealer.fingerprints(fields, "same request"))[0] ?? await sha256Hex(fields)}`;
    // The page's own key stands only for what cannot be compared: sent again under it with more filled in is new too.
    const own = !!sent && this.isOwner(sent.email), seen = same ?? given;
    if (seen) {
      const hit = this.sql.exec("SELECT ref FROM pilot_idem WHERE idem_key = ? AND at > ?", seen, at - IDEM_WINDOW_MS).toArray()[0] as { ref: string } | undefined;
      if (hit && (this.sql.exec("SELECT 1 FROM pilot_requests WHERE ref = ?", hit.ref).toArray().length || this.count(`said:${hit.ref}`))) return this.received(hit.ref, 200, form);
    }
    // What is not stored is answered as if it were, the second time too (the same keys, a reference that stands for nothing).
    const asStored = (): Response => {
      const ref = this.reference();
      this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", `said:${ref}`, at);
      for (const key of [given, same]) if (key) this.sql.exec("INSERT OR REPLACE INTO pilot_idem (idem_key, ref, at) VALUES (?, ?, ?)", key, ref, at);
      return this.received(ref, 201, form, true, true);
    };
    // Per network address: every new attempt counts, a refused one too.
    const ip = `pilot:${this.addr(req)}`;
    if (this.count(ip) >= RATE_MAX) return refuse(429, "too many requests from this address; wait ten minutes");
    this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", ip, at);
    if (!checked.ok) return refuse(400, `please check: ${Object.entries(checked.errors).map(([f, e]) => `${f} (${e})`).join(", ")}`, { fields: checked.errors });
    // The terms, once live: the box ticked for exactly the set this Worker publishes, or nothing is stored (Art. 6:234 BW).
    const terms = this.o.terms ?? null;
    if (terms) {
      const accepted = body[TERMS_FIELD];
      if (typeof accepted !== "string" || accepted === "") return refuse(400, PILOT_TERMS_REQUIRED, { code: "terms", fields: { terms: "required" } });
      if (accepted !== terms.sha256) return refuse(409, PILOT_TERMS_CHANGED, { code: "terms_changed" });
    }
    const v: PilotRequest = checked.value;
    const today = (this.sql.exec("SELECT COUNT(*) AS n FROM pilot_requests WHERE at > ?", at - DAY_MS).toArray()[0] as { n: number }).n;
    if (today >= DAY_CEILING) return refuse(503, "the day's pilot requests are full; please e-mail us instead");
    // Past the day's number: stored, with no mail, no notice and no PDF.
    const quiet = today >= DAY_CAP;
    const SENT = "this network has sent its requests for today; please e-mail us instead", NO_FILE = "the day's sample invoices are full; please send the request without the PDF, or try tomorrow";
    const early = this.shares(req, !!v.invoice).full;
    if (early) return refuse(429, early === "files" ? NO_FILE : SENT);
    // Mails to one address in a day, whoever asks: a stranger's address cannot be filled from here.
    const box = mailboxOf(v.email), mine = `day-mail:${(await this.sealer.fingerprints(box, "mailbox"))[0] ?? await sha256Hex(box)}`;
    // Where a mail answers, the page says the same for every address and the mail alone knows: so nobody learns here which
    // address asked before, or that one may ask more often. Past the number no mail goes and nothing is stored.
    const full = (this.o.confirm ? this.count(mine) : (await this.refsOf(v.email, at - DAY_MS)).length) >= (own ? OWNER_EMAIL_DAY : PER_EMAIL_DAY);
    if (full && !this.o.confirm) return refuse(429, "this e-mail address has sent its requests for today; we will answer those");
    // The bot check (./pilotPow.ts): a solved, signed, fresh challenge, used once; before anything is stored.
    if (this.o.botCheck) {
      const v = await checkPow(await this.powKey(), body.pow, at);
      if (!v.ok || this.sql.exec("SELECT 1 FROM pilot_pow_used WHERE rand = ?", v.rand).toArray().length) return refuse(403, POW_REFUSED, { code: "botcheck" });
      this.sql.exec("INSERT INTO pilot_pow_used (rand, at) VALUES (?, ?)", v.rand, at);
    }
    // A domain that takes no mail is no address: said at once, so a typing mistake is seen while the form is open.
    if (this.o.takesMail && (await this.o.takesMail(v.email.slice(v.email.lastIndexOf("@") + 1)).catch(() => null)) === false) return refuse(400, "please check: email (this address cannot get e-mail)", { fields: { email: "this address cannot get e-mail; is it typed right?" } });
    // Signed in with a provider (./pilotSignin.ts): its name, when its ticket is good and names the e-mail sent.
    if (this.o.signin && signed && typeof body.signin === "string") {
      const via = await this.o.signin(body.signin, v.email, at).catch(() => null);
      if (via) v.signedInWith = via;
    }
    // Whoever a provider vouches for needs no mail from here: what others asked for with their address does not hold them back.
    const vouched = !!v.signedInWith && v.signedInWith !== "microsoft";
    if (full && !vouched) { this.logLine({ level: "info", event: "pilot_mails_full" }); return asStored(); }
    if (v.invoice && (quiet || (this.sql.exec("SELECT COUNT(*) AS n FROM pilot_files WHERE at > ?", at - DAY_MS).toArray()[0] as { n: number }).n >= INVOICE_DAY_CAP)) return refuse(429, NO_FILE);
    // Asked again and taken in one step, after the last wait: two sent at the same moment cannot share a place.
    const share = this.shares(req, !!v.invoice);
    if (share.full) return refuse(429, share.full === "files" ? NO_FILE : SENT);
    share.take();
    // One request for each address. One that stands is not stored again: its owner gets a mail that says so, and whoever
    // typed the address here learns nothing, since the answer is the same. Those never confirmed stay beside each other until one is (confirmAddress): only the
    // person who reads that mailbox decides which was theirs.
    const had = await this.refsOf(v.email), stands = own ? undefined : had.find((x) => !this.waits(x));
    if (stands && full) return asStored();
    if (stands && this.o.confirm && !quiet) {
      this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", mine, at);
      const d = await this.o.confirm(v.email, stands, PILOT_REPLY_WORKING_DAYS, undefined, { again: true }).catch(() => ({ ok: false, error: "send failed" }));
      this.logLine({ level: d.ok ? "info" : "warn", event: "pilot_request_again", reference: stands, sent: d.ok, ...(d.ok ? {} : { error: d.error }) });
      // The real reference stands in the mail alone; how the sending went is in the log.
      return asStored();
    }
    let ref = this.reference();
    for (let i = 0; i < 5 && this.sql.exec("SELECT 1 FROM pilot_requests WHERE ref = ?", ref).toArray().length; i++) ref = this.reference();
    const fileSha = v.invoice ? await sha256Hex(v.invoice.bytes) : "";
    await this.store(ref, v, at, fileSha);
    // Signed in at a provider that vouches for the address, it is known to be theirs; else its owner confirms it from the
    // mail. Microsoft's answer names an address its own tenant's admin filled in, so it is confirmed like a typed one.
    const wait = !vouched && !!this.o.confirm;
    if (wait) this.sql.exec("INSERT OR REPLACE INTO pilot_verify (ref, confirmed_at) VALUES (?, NULL)", ref);
    if (terms) this.sql.exec("INSERT OR REPLACE INTO pilot_terms (ref, version, sha256, at) VALUES (?, ?, ?, ?)", ref, terms.version, terms.sha256, at);
    for (const key of [given, same]) if (key) this.sql.exec("INSERT OR REPLACE INTO pilot_idem (idem_key, ref, at) VALUES (?, ?, ?)", key, ref, at);
    // The visitor's confirmation; the owner is told once the address is confirmed (confirmAddress), or now where there is
    // nothing to wait for: signed in, or no mail could be sent. Whatever that channel answers, the visitor's answer is the same.
    if (quiet) await this.tellFull(at);
    if (quiet) this.logLine({ level: "warn", event: "pilot_request_stored", reference: ref, notified: false, reason: `more than ${DAY_CAP} requests in a day: stored without a mail or a notice` });
    if (!quiet && !full && this.o.confirm) this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", mine, at);
    const [mailed] = quiet ? [null] : await Promise.all([full ? null : this.confirmTo(ref, v.email, { name: v.name, show: body.pass_name === true }), wait ? null : this.tellOwner(ref, at)]);
    // No mail could be sent: the owner is told, a few times a day; the rest stands in the admin under "Not confirmed yet".
    if (wait && !quiet && mailed !== true && this.count("day-unmailed") < UNMAILED_NOTICES) { this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", "day-unmailed", at); await this.tellOwner(ref, at); }
    return this.received(ref, 201, form, mailed, wait);
  }

  /** Whether this is the owner's own address, from the secret their notices go to: never written in the code. */
  private isOwner(email: string): boolean { return !!this.o.owner && addressOf(email) === addressOf(this.o.owner); }
  /** Whether this request still waits for its address to be confirmed. */
  private waits(ref: string): boolean { return this.sql.exec("SELECT 1 FROM pilot_verify WHERE ref = ? AND confirmed_at IS NULL", ref).toArray().length > 0; }
  /** What the button in the mail carries: made from the request and its address with this desk's own secret, stored nowhere. */
  private async proofOf(ref: string, email: string): Promise<string> {
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(`purser/pilot-confirm/v1:${this.o.adminToken}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${ref}|${addressOf(email)}`)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  /**
   * The link in the mail. Opening it (GET) only shows the button, since mail scanners open every link by themselves; the
   * press (POST) confirms, tells the owner once, and says the same when pressed again.
   */
  private async confirmAddress(req: Request, url: URL): Promise<Response> {
    const press = req.method === "POST", ip = `pilot-confirm:${this.addr(req)}`;
    if (this.count(ip) >= CONFIRMS_MAX) return confirmPage(429, "Too many tries", ["Please wait ten minutes and open the link again."]);
    this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", ip, this.now().getTime());
    const given = press ? new URLSearchParams((await cappedText(req, 2_000)) ?? "") : url.searchParams, ref = given.get("r") ?? "", t = given.get("t") ?? "";
    const dead = () => confirmPage(404, "This link does not work any more", ["You confirmed another request with this address, or this one was deleted.", "You can ask for a pilot again."], null, { href: "/business", words: "Ask for a pilot" });
    if (!/^PR-[A-Z0-9]{10}$/.test(ref) || !/^[0-9a-f]{64}$/.test(t) || !this.sql.exec("SELECT 1 FROM pilot_requests WHERE ref = ?", ref).toArray().length) return dead();
    if (!(await sameSecret(t, await this.proofOf(ref, (await this.whoOf(ref)).email)))) return dead();
    if (!press && this.waits(ref)) {
      // What was sent, before it is confirmed: somebody else may have typed this address, with words of their own.
      const w = await this.whoOf(ref), x = this.sql.exec("SELECT comments FROM pilot_extra WHERE ref = ?", ref).toArray()[0] as { comments: string | null } | undefined, words = await this.extraField(ref, "comments", x?.comments ?? null);
      const said = [`Name: ${w.name.slice(0, 80)}`, ...(words ? [`Comment: ${words.replace(/\s+/g, " ").slice(0, 240)}`] : [])];
      return confirmPage(200, "Did you send this?", [...said, "Press the button, and this request for a pilot of Purser is in. Not yours? Close this page: nothing happens, and it is deleted by itself."], { r: ref, t });
    }
    // The others that waited for this address go in the same step as this one is confirmed: whoever reads the mailbox chose
    // it. Read before that step, and this one looked for again in it, so two links pressed at once leave one request.
    const others = await this.refsOf((await this.whoOf(ref)).email), now = this.now().getTime(), first = this.waits(ref);
    if (!this.sql.exec("SELECT 1 FROM pilot_requests WHERE ref = ?", ref).toArray().length) return dead();
    if (first) {
      for (const x of others) if (x !== ref && this.waits(x)) this.eraseRequest(x);
      this.sql.exec("UPDATE pilot_verify SET confirmed_at = ? WHERE ref = ? AND confirmed_at IS NULL", now, ref);
      this.logLine({ level: "info", event: "pilot_address_confirmed", reference: ref });
      await this.tellOwner(ref, now);
    }
    return confirmPage(200, "Confirmed. Thank you", [`A person from Purser answers within ${PILOT_REPLY_WORKING_DAYS} working days. Your reference: ${ref}.`], null, { href: "/try", words: "Try Purser while you wait" });
  }

  private key: Promise<CryptoKey> | null = null;
  private powKey(): Promise<CryptoKey> { return (this.key ??= powKey(this.o.adminToken)); }

  /** A bot-check challenge for the page: harder as requests come in faster; nothing of the visitor in it. */
  private async challenge(req: Request): Promise<Response> {
    if (!this.o.botCheck) return json(200, { challenge: null });
    const ip = `pow:${this.addr(req)}`;
    if (this.count(ip) >= CHALLENGE_MAX) return json(429, { error: "too many" });
    const at = this.now().getTime();
    this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", ip, at);
    const recent = (this.sql.exec("SELECT COUNT(*) AS n FROM pilot_requests WHERE at > ?", at - RATE_WINDOW_MS).toArray()[0] as { n: number }).n;
    return json(200, await makeChallenge(await this.powKey(), at, powBits(recent)));
  }

  /** One count of the form's counter: this site's own pages only, JSON, one known event, within the address's limit. */
  private async funnel(req: Request, url: URL): Promise<Response> {
    if (req.headers.get("origin") !== url.origin) return json(403, { error: "requests must come from this site's own pages" });
    if (!isJsonType(req.headers.get("content-type"))) return json(415, { error: "send JSON" });
    const raw = await cappedText(req, 800);
    if (raw === null || raw.length > 200) return json(413, { error: "the request is too large" });
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return json(400, { error: "the body is not JSON" }); }
    const parsed = PilotFunnelBody.safeParse(body);
    if (!parsed.success) return json(400, { error: "event: open or start, or view with the page: home or pilot" });
    // A page view has a count of its own: many reads from one office neither use up the form's own steps nor show as an
    // error in the reader's browser; past the limit a view is simply not counted.
    const view = parsed.data.event === "view";
    const ip = `${view ? "view" : "funnel"}:${this.addr(req)}`;
    if (this.count(ip) >= FUNNEL_MAX) return view ? new Response(null, { status: 204, headers: COMMON_HEADERS }) : json(429, { error: "too many" });
    const at = this.now().getTime();
    this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", ip, at);
    this.sql.exec("INSERT INTO pilot_funnel (day, event, n) VALUES (?, ?, 1) ON CONFLICT (day, event) DO UPDATE SET n = n + 1", new Date(at).toISOString().slice(0, 10), parsed.data.event === "view" ? `view:${parsed.data.page}` : parsed.data.event);
    return new Response(null, { status: 204, headers: COMMON_HEADERS });
  }

  /** The counter for the owner: per UTC day, the views of Home and /pilot, the opens, the starts and the stored requests, the newest day first. */
  private funnelDays(): { day: string; home: number; pilot: number; open: number; start: number; sent: number }[] {
    const t = this.now().getTime();
    const days = Array.from({ length: PILOT_FUNNEL_DAYS }, (_, i) => new Date(t - i * DAY_MS).toISOString().slice(0, 10));
    const counts = this.sql.exec("SELECT day, event, n FROM pilot_funnel WHERE day >= ?", days.at(-1)!).toArray() as { day: string; event: string; n: number }[];
    const sent = this.sql.exec("SELECT at FROM pilot_requests WHERE at >= ?", Date.parse(`${days.at(-1)!}T00:00:00Z`)).toArray() as { at: number }[];
    return days.map((day) => ({
      day,
      home: counts.find((c) => c.day === day && c.event === "view:home")?.n ?? 0,
      pilot: counts.find((c) => c.day === day && c.event === "view:pilot")?.n ?? 0,
      open: counts.find((c) => c.day === day && c.event === "open")?.n ?? 0,
      start: counts.find((c) => c.day === day && c.event === "start")?.n ?? 0,
      sent: sent.filter((r) => new Date(r.at).toISOString().slice(0, 10) === day).length,
    }));
  }

  /** The visitor's confirmation, once per stored request; its outcome in the log by the reference only, never the address. */
  private async confirmTo(ref: string, email: string, pass?: { name: string; show: boolean }): Promise<Mailed> {
    if (!this.o.confirm) return null;
    // Counted before it is sent, so no two at once can pass the limit together.
    this.sql.exec("INSERT INTO pilot_confirmed (ref, ok, error, at, tries) VALUES (?, 0, 'timeout', ?, 1) ON CONFLICT (ref) DO UPDATE SET tries = tries + 1", ref, this.now().getTime());
    this.sql.exec("INSERT OR REPLACE INTO pilot_mail_way (ref, plain, outcome, why, at) VALUES (?, ?, NULL, NULL, ?)", ref, pass ? 0 : 1, this.now().getTime());
    const log = this.o.log ?? ((l: Record<string, unknown>) => console.log(JSON.stringify(l)));
    const link = this.waits(ref) ? `${PILOT_SITE}${PILOT_CONFIRM_PATH}?r=${ref}&t=${await this.proofOf(ref, email)}` : undefined;
    const d = await this.o.confirm(email, ref, PILOT_REPLY_WORKING_DAYS, pass, link ? { link } : undefined).catch(() => ({ ok: false, error: "send failed" }));
    log({ level: d.ok ? "info" : "warn", event: "pilot_request_confirmed", reference: ref, sent: d.ok, ...(d.ok ? {} : { error: d.error }) });
    this.sql.exec("UPDATE pilot_confirmed SET ok = ?, error = ?, at = ? WHERE ref = ?", d.ok ? 1 : 0, d.ok ? null : d.error ?? "send failed", this.now().getTime(), ref);
    // No answer in time says nothing about the mail: it may well have gone.
    return d.ok ? true : d.error === "timeout" ? "unknown" : false;
  }

  /**
   * Stores a request. With PILOT_SEAL_KEY set, the sample invoice and the optional fields are sealed before they are
   * written (./pilotSeal.ts); without it they are stored as they came, as before sealing, a warning logged by the
   * reference only, and the owner's read of the desk says so.
   */
  private async store(ref: string, v: PilotRequest, at: number, fileSha = ""): Promise<void> {
    const seal = this.sealer.on;
    const place = (column: string): SealPlace => ({ table: "pilot_extra", column, ref });
    const text = (x: string | undefined, column: string) => (seal ? this.sealer.sealText(x, place(column)) : Promise.resolve(storedUnsealed(x)));
    const file = v.invoice ? (seal ? await this.sealer.sealFile(v.invoice.bytes, { table: "pilot_files", column: "data", ref, sha256: fileSha }) : v.invoice.bytes.slice().buffer) : null;
    const extra = v.phone || v.residence || v.comments ? [await text(v.phone, "phone"), await text(v.residence, "residence"), await text(v.comments, "comments")] : null;
    if (!seal) this.logLine({ level: "warn", event: "pilot_stored_unsealed", reference: ref, why: "PILOT_SEAL_KEY" });
    const who: Who = { name: v.name, email: v.email, company: "", message: "" }, fileName = v.invoice ? (seal ? await this.sealer.sealText(v.invoice.name, namePlace(ref)) : storedUnsealed(v.invoice.name)) : null;
    const sealedWho = seal ? await this.sealer.sealText(JSON.stringify(who), { table: "pilot_who", column: "sealed", ref }) : null, [fp] = seal ? await this.sealer.fingerprints(addressOf(v.email), "email") : [];
    // From here on nothing waits: the request and its rows are written together or not at all.
    this.sql.exec("INSERT INTO pilot_requests (ref, name, company, email, message, at) VALUES (?, ?, '', ?, '', ?)", ref, seal ? "" : v.name, seal ? "" : v.email, at);
    if (sealedWho) this.sql.exec("INSERT OR REPLACE INTO pilot_who (ref, sealed, email_fp, file_inside) VALUES (?, ?, ?, 0)", ref, sealedWho, fp!);
    if (v.invoice && file) this.sql.exec("INSERT OR REPLACE INTO pilot_files (ref, name, size, sha256, data, at) VALUES (?, ?, ?, ?, ?, ?)", ref, fileName!, v.invoice.bytes.length, fileSha, file, at);
    if (v.signedInWith) this.sql.exec("INSERT OR REPLACE INTO pilot_signin (ref, provider) VALUES (?, ?)", ref, v.signedInWith);
    if (extra) this.sql.exec("INSERT OR REPLACE INTO pilot_extra (ref, phone, residence, comments) VALUES (?, ?, ?, ?)", ref, ...extra);
  }

  /** One notice to the owner's channel, if one is set; one log line with the reference and the outcome, never the person. */
  private async tellOwner(ref: string, at: number): Promise<void> {
    const log = this.o.log ?? ((l: Record<string, unknown>) => console.log(JSON.stringify(l)));
    const base = { event: "pilot_request_stored", reference: ref };
    if (!this.o.notify) { log({ level: "info", ...base, notified: false, reason: "no channel set (PILOT_NTFY_URL, PILOT_TELEGRAM_*, PILOT_WHATSAPP_*, PILOT_EMAIL_TO)" }); return; }
    const iso = new Date(at).toISOString();
    try {
      const sent = await this.o.notify(pilotPing(ref, iso));
      const ok = sent.some((d) => d.ok);
      log({ level: ok ? "info" : "warn", ...base, notified: ok, deliveries: sent.map((d) => ({ channel: d.channel, status: d.status, error: d.error })) });
    } catch (e) {
      log({ level: "warn", ...base, notified: false, error: (e as Error)?.name ?? "Error" });
    }
  }

  /**
   * The day's number is passed: one notice to the owner in a day, with nobody's data in it, since from here on requests
   * are only stored. One that did not go is tried again after ten minutes, not with every request of a flood.
   */
  private async tellFull(at: number): Promise<void> {
    if (!this.o.notify || this.count(FULL_TOLD) || this.count(FULL_FAILED)) return;
    // Noted before the wait, so two requests at the same moment send one.
    this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", FULL_TOLD, at);
    const iso = new Date(at).toISOString();
    const ok = await this.o.notify({
      id: `pilot-full:${iso.slice(0, 10)}`, key: "pilot-full", kind: "info", at: iso, subject: `Pilot form: more than ${DAY_CAP} requests in a day`,
      text: `The requests that come in now are stored, but not sent to you one by one, and their senders get no confirmation e-mail. Past ${DAY_CEILING} in 24 hours the form is closed.\nRead them: ${PILOT_ASKS_URL}`,
    }).then((sent) => sent.some((d) => d.ok), () => false);
    if (!ok) this.sql.exec("UPDATE hits SET ip = ? WHERE ip = ?", FULL_FAILED, FULL_TOLD);
    this.logLine({ level: "warn", event: "pilot_day_full", notified: ok });
  }

  /** `mailed`: whether the confirmation went out; null: none was to go, or it is not known here. */
  private received(reference: string, status: number, form: boolean, mailed: Mailed = null, press = false): Response {
    const message = receivedLine(reference) + (mailed === null ? "" : ` ${mailed === true ? (press ? CONFIRM_ASKED : CONFIRMATION_SENT) : mailed ? CONFIRMATION_UNKNOWN : CONFIRMATION_NOT_SENT}`);
    return form ? htmlAnswer(status, "Received", [message]) : json(status, { received: true, reference, reply_within_working_days: PILOT_REPLY_WORKING_DAYS, message, ...(mailed === null ? {} : { confirmation_sent: mailed === "unknown" ? null : mailed, ...(mailed === true && press ? { confirm_address: true } : {}) }) });
  }

  /** The owner's key (the inbox key; the relay token only while there is none), or the refusal; a wrong key counts toward FAILS_MAX. */
  private refuseUnlessOwner(req: Request): Promise<Response | null> { return this.refuse(req, false); }
  /**
   * For Growth, Today and the records: the inbox key and nothing else. The relay token sits on the runner's machine, and
   * a desk that was set up without a key of its own must not hand it a list of companies and people.
   */
  private refuseUnlessKeyed(req: Request): Promise<Response | null> { return this.refuse(req, true); }
  private inboxKey(): string | null { const key = this.o.inboxKey?.trim() ?? ""; return key.length >= INBOX_KEY_MIN ? key : null; }
  private async refuse(req: Request, keyed: boolean): Promise<Response | null> {
    const fail = `fail:${this.addr(req)}`;
    if (this.count(fail) >= FAILS_MAX) return json(429, { error: "too many failed attempts from this address; wait ten minutes" });
    const auth = req.headers.get("authorization") ?? "";
    const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    // Trimmed first (14 Dec 2026): a secret piped in from Windows PowerShell can end in "\r\n", which no typed key matches;
    // the minimum length counts the key itself, never the whitespace around it.
    const inbox = this.inboxKey();
    // 21 Dec 2026 (security audit): once there is an inbox key, only it reads people's requests; the relay token, which
    // sits on the runner's machine, does so only on a deployment without one.
    if (!given || !(await sameSecret(given, inbox ?? this.o.adminToken))) {
      // None given: nothing was guessed (28 Dec 2026), and a stranger's page could shut the owner out from their own browser.
      if (given) this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", fail, this.now().getTime());
      return json(401, { error: "the key is missing or wrong" });
    }
    return keyed && inbox === null ? json(403, { error: "Set PILOT_INBOX_KEY first, 32 characters or more. The relay token does not open this part.", code: "inbox_key_missing" }) : null;
  }

  private async list(req: Request): Promise<Response> {
    const refused = await this.refuseUnlessOwner(req);
    if (refused) return refused;
    const requests = await this.requests();
    const counts = { new: 0, replied: 0, done: 0, spam: 0 } as Record<PilotStatus, number>;
    for (const r of requests) counts[r.status]++;
    const sealing = await this.sealStatus();
    const m = sealing.under_missing_key, lost = m ? Object.values(m).reduce((a, b) => a + b, 0) : 0;
    const lostLine = lost ? `${lost} stored value${lost === 1 ? " needs" : "s need"} an earlier PILOT_SEAL_KEY: set that key as PILOT_SEAL_KEY_PREVIOUS, and keep it until this line is gone` : null;
    return json(200, { requests, counts, funnel: this.funnelDays(), kept_days: PILOT_RETENTION_DAYS, channels: this.o.channels?.channels ?? [], channel_problems: [...(this.o.channels?.problems ?? []), ...(sealing.problem ? [sealing.problem] : []), ...(lostLine ? [lostLine] : [])], sealing });
  }
  /** Every request as the owner reads it, the newest first: each sealed part opened. */
  private async requests(): Promise<PilotRow[]> {
    const rows = (this.sql.exec("SELECT r.ref, r.at, s.status, s.at AS status_at, x.phone, x.residence, x.comments, g.provider, f.size AS file_size, t.version AS terms_version, t.sha256 AS terms_sha256, t.at AS terms_at, c.ok AS mail_ok, c.error AS mail_error, c.at AS mail_at, w.plain AS mail_plain, w.outcome AS mail_outcome, w.why AS mail_why, y.ref AS waits_ref FROM pilot_requests r LEFT JOIN pilot_confirmed c ON c.ref = r.ref LEFT JOIN pilot_mail_way w ON w.ref = r.ref LEFT JOIN pilot_verify y ON y.ref = r.ref AND y.confirmed_at IS NULL LEFT JOIN pilot_status s ON s.ref = r.ref LEFT JOIN pilot_extra x ON x.ref = r.ref LEFT JOIN pilot_signin g ON g.ref = r.ref LEFT JOIN pilot_files f ON f.ref = r.ref LEFT JOIN pilot_terms t ON t.ref = r.ref ORDER BY r.at DESC").toArray() as { terms_version: string | null; terms_sha256: string | null; terms_at: number | null; file_size: number | null; phone: string | null; residence: string | null; comments: string | null; provider: SigninProvider | null; ref: string; at: number; status: string | null; status_at: number | null; mail_ok: number | null; mail_error: string | null; mail_at: number | null; mail_plain: number | null; mail_outcome: string | null; mail_why: string | null; waits_ref: string | null }[]);
    return Promise.all(rows.map(async (r): Promise<PilotRow> => {
      const who = await this.whoOf(r.ref);
      for (const c of EXTRA_COLUMNS) r[c] = await this.extraField(r.ref, c, r[c]);
      return {
        reference: r.ref, name: who.name, email: who.email, ...(r.provider ? { signed_in_with: r.provider } : {}), ...(r.phone ? { phone: r.phone } : {}), ...(r.residence ? { residence: r.residence } : {}), ...(r.comments ? { comments: r.comments } : {}),
        ...(r.file_size ? { invoice: { name: await this.fileName(r.ref), size: r.file_size } } : {}),
        ...(r.terms_version && r.terms_sha256 && r.terms_at ? { terms_accepted: { version: r.terms_version, sha256: r.terms_sha256, at: new Date(r.terms_at).toISOString() } } : {}),
        ...(who.company ? { company: who.company } : {}), ...(who.message ? { message: who.message } : {}), received_at: new Date(r.at).toISOString(),
        ...(r.mail_at ? { confirmation: { sent: !!r.mail_ok, at: new Date(r.mail_at).toISOString(), ...(r.mail_error ? { error: r.mail_error } : {}), ...(r.mail_plain ? { plain: true } : {}), ...(r.mail_outcome ? { outcome: r.mail_outcome, why: r.mail_why ?? "" } : {}) } } : {}),
        ...(r.waits_ref ? { unconfirmed: true } : {}), status: (r.status as PilotStatus | null) ?? "new", ...(r.status_at ? { status_at: new Date(r.status_at).toISOString() } : {}),
      };
    }));
  }

  /** A request's sample invoice for the owner: the PDF as a download, never shown inline, or a 404. */
  private async invoice(req: Request, url: URL): Promise<Response> {
    const refused = await this.refuseUnlessOwner(req);
    if (refused) return refused;
    const ref = url.searchParams.get("ref") ?? "";
    if (!/^PR-[A-Z0-9]{10}$/.test(ref)) return json(400, { error: "ref: a reference such as PR-ABCDEFGHJK" });
    const row = this.sql.exec("SELECT sha256, data FROM pilot_files WHERE ref = ?", ref).toArray()[0] as { sha256: string; data: ArrayBuffer | Uint8Array } | undefined;
    if (!row) return json(404, { error: "no sample invoice for this request" });
    let pdf: Uint8Array;
    try { pdf = await this.sealer.openFile(row.data, { table: "pilot_files", column: "data", ref, sha256: row.sha256 }); } catch (e) {
      if (!(e instanceof SealRefused)) throw e;
      this.logLine({ level: "warn", event: "pilot_seal_refused", reference: ref, column: "data" });
      return e instanceof SealKeyMissing ? json(500, { error: INVOICE_KEY_MISSING, code: "key_missing" }) : json(500, { error: INVOICE_REFUSED, code: "integrity" });
    }
    return new Response(pdf.slice().buffer, { headers: { ...COMMON_HEADERS, "content-type": "application/pdf", "content-disposition": `attachment; filename="${invoiceName(await this.fileName(ref))}"`, "content-security-policy": "default-src 'none'; sandbox", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }

  /**
   * What the mail service says became of a confirmation it took. One that was stopped or sent back, unless the address does
   * not exist, goes once more as plain words, by itself: a mailbox that would not have the pass often takes a letter. An
   * event from before the last sending is about an older mail and says nothing now.
   */
  private async delivered(ref: string, e: { outcome: string; why: string; at: number }): Promise<Response> {
    const was = this.sql.exec("SELECT w.plain, w.at, w.told_at, c.tries FROM pilot_mail_way w JOIN pilot_confirmed c ON c.ref = w.ref WHERE w.ref = ?", ref).toArray()[0] as { plain: number; at: number; told_at: number | null; tries: number } | undefined;
    if (!was) return json(404, { error: "no such request" });
    // The service's clock and this one may differ by some seconds.
    // Two events can come in the other order than they happened: the later one stands.
    if (e.at < was.at - 5_000 || e.at < (was.told_at ?? 0)) return json(200, { reference: ref, noted: false });
    this.sql.exec("UPDATE pilot_mail_way SET outcome = ?, why = ?, told_at = ? WHERE ref = ?", e.outcome, e.why, e.at, ref);
    this.logLine({ level: e.outcome === "delivered" ? "info" : "warn", event: "pilot_confirmation_outcome", reference: ref, outcome: e.outcome, why: e.why, plain: was.plain === 1 });
    const again = ["bounced", "failed", "rejected"].includes(e.outcome) && !was.plain && was.tries < CONFIRM_TRIES && !/\b5\.1\.\d|suppress|recipient|limit/i.test(e.why);
    if (again) { const who = await this.whoOf(ref); if (ADDRESS.test(who.email)) await this.confirmTo(ref, who.email); }
    return json(200, { reference: ref, noted: true, sent_again: again });
  }

  /** The owner sends one confirmation again, in plain words (at most CONFIRM_TRIES in all): the answer says whether it went, and why not. */
  private async confirmAgain(ref: string): Promise<Response> {
    if (!this.sql.exec("SELECT 1 FROM pilot_requests WHERE ref = ?", ref).toArray().length) return json(404, { error: "no such request" });
    const was = this.sql.exec("SELECT tries FROM pilot_confirmed WHERE ref = ?", ref).toArray()[0] as { tries: number } | undefined;
    if ((was?.tries ?? 0) >= CONFIRM_TRIES) return json(429, { error: `this confirmation was sent or tried ${CONFIRM_TRIES} times: write to the person yourself` });
    const who = await this.whoOf(ref), sent = await this.confirmTo(ref, who.email);
    if (sent === null) return json(503, { error: "no mail can be sent here: the send_email binding PILOT_EMAIL is missing" });
    const now = this.sql.exec("SELECT ok, error, at FROM pilot_confirmed WHERE ref = ?", ref).toArray()[0] as { ok: number; error: string | null; at: number };
    return json(200, { reference: ref, confirmation: { sent: sent === true, at: new Date(now.at).toISOString(), ...(now.error ? { error: now.error } : {}) } });
  }

  /** The owner's status for one stored request; a reference that is not stored is 404, never created. */
  private async setStatus(req: Request): Promise<Response> {
    const refused = await this.refuseUnlessOwner(req);
    if (refused) return refused;
    if (!isJsonType(req.headers.get("content-type"))) return json(415, { error: "send application/json" });
    const text = await cappedText(req, 4_096);
    if (text === null || text.length > 1024) return json(413, { error: "too large" });
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return json(400, { error: "not JSON" }); }
    // The confirmation once more, to the address the request came with and to no other: { reference, confirm: true }.
    const again = PilotConfirmBody.safeParse(raw);
    if (again.success) return this.confirmAgain(again.data.reference);
    const event = PilotDeliveryBody.safeParse(raw);
    if (event.success) return this.delivered(event.data.reference, event.data.delivery);
    const parsed = PilotStatusBody.safeParse(raw);
    if (!parsed.success) return json(400, { error: "send {reference, status}; status is new, replied, done or spam" });
    const { reference, status } = parsed.data;
    if (!this.sql.exec("SELECT 1 FROM pilot_requests WHERE ref = ?", reference).toArray().length) return json(404, { error: "no such request" });
    const at = this.now().getTime();
    this.sql.exec("INSERT OR REPLACE INTO pilot_status (ref, status, at) VALUES (?, ?, ?)", reference, status, at);
    (this.o.log ?? ((l: Record<string, unknown>) => console.log(JSON.stringify(l))))({ level: "info", event: "pilot_request_status", reference, status });
    return json(200, { reference, status, status_at: new Date(at).toISOString() });
  }

  /**
   * A person's rights over their pilot request (21 Dec 2026, GDPR Arts. 15, 17 and 20; docs/privacy/data-subject-requests.md):
   * the owner, with the inbox key, asks for everything held for one e-mail address (compared without case) or one
   * reference, as a copy (`export`, JSON: the person's portable copy) or to be erased (`erase`: the request, its status,
   * its optional fields, its sign-in provider, its sample invoice and its key against duplicates, in one go, before the
   * 12 months). By e-mail address the Growth desk's outreach to it (./growthDesk.ts) and the company's record (./crmDesk.ts)
   * go with it, so that takes the inbox key and never the relay token; half an answer would say "nothing held" of what it
   * could not look at. By reference the relay token of a desk without a key still reaches the request, and nothing of the
   * record. Nothing of another person is read or touched. The log line names the action and how many requests,
   * never the address. Copies outside this desk (the notices already sent to the owner's own channels and mailbox) are
   * listed in the answer for the owner to delete by hand. `correct` (Art. 16) is correct() below.
   */
  private async subject(req: Request): Promise<Response> {
    const refused = await this.refuseUnlessOwner(req);
    if (refused) return refused;
    if (!isJsonType(req.headers.get("content-type"))) return json(415, { error: "send application/json" });
    const text = await cappedText(req, 4_096);
    if (text === null || text.length > 1024) return json(413, { error: "too large" });
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return json(400, { error: "not JSON" }); }
    const parsed = PilotSubjectBody.safeParse(raw);
    if (!parsed.success) return json(400, { error: "send {action: export or erase, and email or reference (exactly one)}, or {action: correct, reference, correct: the fields that were wrong}" });
    const ask = parsed.data;
    if (ask.action === "correct") return (await this.refuseUnlessKeyed(req)) ?? this.correct(ask.reference!, ask.correct!);
    if (ask.email !== undefined && (this.growth || this.crm)) { const shut = await this.refuseUnlessKeyed(req); if (shut) return shut; }
    const keyed = this.inboxKey() !== null;
    const refs = ask.email !== undefined ? (await this.refsOf(ask.email)).map((ref) => ({ ref })) : this.sql.exec("SELECT ref FROM pilot_requests WHERE ref = ?", ask.reference!).toArray() as { ref: string }[];
    // Never "nothing held" when a row could not be read: the answer counts those apart.
    const hidden = ask.email !== undefined ? await this.unreadableWho() : 0, unreadable = hidden ? { requests_unreadable: hidden } : {};
    const at = this.now().toISOString();
    const elsewhere = "Copies outside this desk: the owner's e-mail copy of a request from before 24 December 2026 (a newer one holds the reference only) and the confirmation e-mail, and every older notice in ntfy, Telegram, WhatsApp or Discord that names the person (a newer one holds the reference only); delete those by hand in each place. Cloudflare can restore this desk's store to a moment in the past 30 days; what is erased here is gone from that after 30 days.";
    const log = this.o.log ?? ((l: Record<string, unknown>) => console.log(JSON.stringify(l)));
    if (ask.action === "export") {
      const requests = await Promise.all(refs.map(async ({ ref }) => {
        const r = { ...(this.sql.exec("SELECT ref, at FROM pilot_requests WHERE ref = ?", ref).toArray()[0] as { ref: string; at: number }), ...(await this.whoOf(ref)) };
        const st = this.sql.exec("SELECT status, at FROM pilot_status WHERE ref = ?", ref).toArray()[0] as { status: string; at: number } | undefined;
        const x = this.sql.exec("SELECT phone, residence, comments FROM pilot_extra WHERE ref = ?", ref).toArray()[0] as { phone: string | null; residence: string | null; comments: string | null } | undefined;
        if (x) for (const c of EXTRA_COLUMNS) x[c] = await this.extraField(ref, c, x[c]);
        const g = this.sql.exec("SELECT provider FROM pilot_signin WHERE ref = ?", ref).toArray()[0] as { provider: string } | undefined;
        const f = this.sql.exec("SELECT size, sha256, at FROM pilot_files WHERE ref = ?", ref).toArray()[0] as { size: number; sha256: string; at: number } | undefined;
        const tm = this.sql.exec("SELECT version, sha256, at FROM pilot_terms WHERE ref = ?", ref).toArray()[0] as { version: string; sha256: string; at: number } | undefined;
        return {
          reference: r.ref, name: r.name, email: r.email, received_at: new Date(r.at).toISOString(),
          ...(r.company ? { company: r.company } : {}), ...(r.message ? { message: r.message } : {}),
          phone: x?.phone ?? null, residence: x?.residence ?? null, comments: x?.comments ?? null, signed_in_with: g?.provider ?? null,
          status: st?.status ?? "new", status_at: st ? new Date(st.at).toISOString() : null,
          terms_accepted: tm ? { version: tm.version, sha256: tm.sha256, at: new Date(tm.at).toISOString() } : null,
          invoice: f ? { name: await this.fileName(ref), size: f.size, sha256: f.sha256, received_at: new Date(f.at).toISOString(), download: `${PILOT_INVOICE_PATH}?ref=${r.ref}` } : null,
          deleted_after: new Date(r.at + PILOT_RETENTION_DAYS * DAY_MS).toISOString(),
        };
      }));
      log({ level: "info", event: "pilot_subject_request", action: "export", requests: requests.length });
      return json(200, { action: "export", format: "purser-pilot-subject/v1", generated_at: at, purpose: "answering a pilot request (GDPR Art. 6(1)(b))", kept_days: PILOT_RETENTION_DAYS, requests, ...unreadable, ...(this.growth && ask.email !== undefined ? await this.growth.exportFor(ask.email) : {}), ...(this.crm ? ask.email !== undefined ? await this.crm.exportFor(ask.email) : await this.crm.outlives(this.crm.recordsOf(refs.map((r) => r.ref)), keyed) : {}), elsewhere });
    }
    // Counted, then deleted: the Sql interface answers rows, not how many a statement changed.
    const counts = { requests: 0, status: 0, extra: 0, signin: 0, files: 0, idem: 0, terms: 0, who: 0, confirmation: 0, delivery: 0, verify: 0 };
    for (const { ref } of refs) for (const [table, key] of REQUEST_TABLES) counts[key] += (this.sql.exec(`SELECT COUNT(*) AS n FROM ${table} WHERE ref = ?`, ref).toArray()[0] as { n: number }).n;
    // The company's records first, for what only they hold: they find the person by the request and the lead that still stand.
    const records = this.crm && ask.email !== undefined ? await this.crm.eraseFor(ask.email) : null, of = this.crm?.recordsOf(refs.map((r) => r.ref)) ?? [];
    for (const { ref } of refs) this.eraseRequest(ref);
    const outreach = this.growth && ask.email !== undefined ? await this.growth.eraseFor(ask.email) : {};
    const stay = this.crm ? records ? await this.crm.staysIn(records.ids) : await this.crm.outlives(of, keyed) : {};
    log({ level: "info", event: "pilot_subject_request", action: "erase", requests: counts.requests });
    return json(200, { action: "erase", erased_at: at, erased: refs.map((r) => r.ref), counts, ...unreadable, ...outreach, ...records?.answer, ...stay, elsewhere });
  }

  /**
   * A correction (24 Dec 2026, GDPR Art. 16): the fields named, on one request, and nothing else of it. The inbox key
   * only: the answer to a request goes to its address. A field that does not open is never written over (409): it may
   * open again with its key. The answer and the log line name the fields, never what they say.
   */
  private async correct(ref: string, c: PilotCorrection): Promise<Response> {
    const not = (why: string) => json(409, { error: why, corrected: [] });
    if (!this.sql.exec("SELECT ref FROM pilot_requests WHERE ref = ?", ref).toArray().length) return json(404, { error: "no request with that reference" });
    const row = this.sql.exec("SELECT sealed FROM pilot_who WHERE ref = ?", ref).toArray()[0] as { sealed: string } | undefined;
    const plain = this.plainWho(ref), was = await this.whoOf(ref);
    const old = this.sql.exec("SELECT phone, residence, comments FROM pilot_extra WHERE ref = ?", ref).toArray()[0] as Record<(typeof EXTRA_COLUMNS)[number], string | null> | undefined;
    const extra = { phone: old?.phone ?? null, residence: old?.residence ?? null, comments: old?.comments ?? null };
    const shut = (v: string | null) => v === UNREADABLE || v === UNREADABLE_KEY;
    for (const f of EXTRA_COLUMNS) if (c[f] !== undefined && shut(await this.extraField(ref, f, extra[f]))) return not("a field does not open with the keys set now; nothing was changed");
    const who = { ...was, ...(c.name !== undefined ? { name: c.name } : {}), ...(c.email !== undefined ? { email: c.email } : {}) };
    const changesWho = c.name !== undefined || c.email !== undefined;
    // The first sealed rows also hold the file's name; the hourly sweep moves it, and until then the row is left alone.
    if (changesWho && (shut(was.email) || was.file)) return not("who sent it does not open with the keys set now, or is being moved by the hourly job; nothing was changed");
    for (const f of EXTRA_COLUMNS) {
      const v = c[f];
      if (v !== undefined) extra[f] = v === null ? null : this.sealer.on ? await this.sealer.sealText(v, { table: "pilot_extra", column: f, ref }) : storedUnsealed(v);
    }
    if (changesWho) {
      if (plain) this.sql.exec(`UPDATE pilot_requests SET name = ?, email = ? WHERE ref = ? AND name = ? AND email = ?`, who.name, who.email, ref, plain.name, plain.email);
      else await this.keepWho(ref, who, row?.sealed ?? null);
      // Changed or erased by another call meanwhile: said so, never answered as done.
      const now = await this.whoOf(ref);
      if (now.name !== who.name || now.email !== who.email) return not("the request changed meanwhile; look again");
    }
    if (EXTRA_COLUMNS.some((f) => c[f] !== undefined)) this.sql.exec("INSERT OR REPLACE INTO pilot_extra (ref, phone, residence, comments) SELECT ref, ?, ?, ? FROM pilot_requests WHERE ref = ?", extra.phone, extra.residence, extra.comments, ref);
    const corrected = Object.entries(c).filter(([, v]) => v !== undefined).map(([k]) => k);
    this.logLine({ level: "info", event: "pilot_subject_request", action: "correct", reference: ref, requests: 1, fields: corrected.length });
    return json(200, { action: "correct", reference: ref, corrected, corrected_at: this.now().toISOString(),
      elsewhere: "Not corrected by this: the company's record and the Growth desk, if the person is there too (correct them there), and the e-mail and notices already sent." });
  }

  /** Every row of one request, in one go. */
  private eraseRequest(ref: string): void { for (const [table] of REQUEST_TABLES) this.sql.exec(`DELETE FROM ${table} WHERE ref = ?`, ref); }

  /** One test notice to every channel set (no person's data in it), and what each answered; TEST_MAX a window. */
  private async testNotice(req: Request): Promise<Response> {
    const refused = await this.refuseUnlessOwner(req);
    if (refused) return refused;
    const key = `test:${this.addr(req)}`;
    if (this.count(key) >= TEST_MAX) return json(429, { error: "test notices are full for ten minutes" });
    this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", key, this.now().getTime());
    if (!this.o.notify) return json(200, { sent: false, deliveries: [], channels: [], channel_problems: this.o.channels?.problems ?? [], reason: "no channel set" });
    const iso = this.now().toISOString();
    const sent = await this.o.notify({ id: `pilot-test:${iso}`, key: "pilot", kind: "info", at: iso, subject: "Purser pilot inbox: test notice", text: `This is a test from /inbox, sent ${iso}. New pilot requests arrive here.` });
    return json(200, { sent: sent.some((d) => d.ok), deliveries: sent.map((d) => ({ channel: d.channel, ok: d.ok, status: d.status, error: d.error })), channels: this.o.channels?.channels ?? [], channel_problems: this.o.channels?.problems ?? [] });
  }
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
