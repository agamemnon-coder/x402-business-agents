// A pilot request from /business (30 Nov, the owner: "a pilot request that arrives"): what the form sends, how it is
// checked, and the words of the answer. One module for the page (src/redesign/business.ts), the kit11 Worker that
// stores it (worker/src/pilotDesk.ts), the record of processing (src/compliance/gdpr.ts R10) and the privacy docs, so
// they cannot drift apart. It holds no I/O: the Worker imports it as it is.
//
// 10 Dec (the owner: "rather people just fill in their e-mail and name and then boom, sent to me"): only two fields are
// asked for and kept, the name and the work e-mail address, with the time it came in and its reference (data
// minimisation, GDPR Art. 5(1)(c)). The body is parsed with zod, strict: any other field (the company and the message of
// 30 Nov included) is refused, not dropped. Kept 12 months, then deleted.
//
// 15 Dec (the owner: "also let people fill in their number, residence, and comments"): three more fields, each optional,
// so the name and the work e-mail stay all a person must give: a phone number, where they are based, and a comment. Each
// is checked here (a phone's characters, one line for the place, a bounded comment) and kept only when given.

import { z } from "zod";
import { TERMS_FIELD } from "../lib/legalEntity.js";

/** Where the form posts (same origin; /business's CSP allows it: connect-src 'self', form-action 'self'). */
export const PILOT_REQUEST_PATH = "/api/pilot-request";
/** The owner's read of the stored requests (GET, behind the relay token, as the runner's sync is); never public. */
export const PILOT_REQUESTS_ADMIN_PATH = "/api/pilot-requests";
/** The owner's test notice from /inbox (POST, behind the inbox key): one notice to every channel set, and what each answered. */
export const PILOT_TEST_NOTICE_PATH = "/api/pilot-requests/test";
/** The owner's download of a request's sample invoice (GET ?ref=, behind the inbox key, as the list is). */
export const PILOT_INVOICE_PATH = "/api/pilot-requests/invoice";
/**
 * A person's rights over their pilot request (21 Dec 2026, GDPR Arts. 15, 17 and 20): the owner, behind the inbox key,
 * exports everything held for one e-mail address or one reference, or erases it, when that person asks
 * (docs/privacy/data-subject-requests.md). POST, a JSON body: the address never travels in a URL.
 */
export const PILOT_SUBJECT_PATH = "/api/pilot-requests/subject";
/**
 * The pilot form's own counter (15 Dec 2026, the owner: "a pilot funnel counter"): the page says when the form is opened
 * and when a person starts filling it in, once per page load each; the Worker counts them per UTC day, with nothing of
 * the person (no cookie, no id, no address kept past the ten-minute rate limit). The sends are the stored requests.
 */
export const PILOT_FUNNEL_PATH = "/api/pilot-funnel";
/** The form's bot check (15 Dec 2026): a proof-of-work challenge for the page (worker/src/pilotPow.ts). */
export const PILOT_CHALLENGE_PATH = "/api/pilot-challenge";
export const PILOT_FUNNEL_EVENTS = ["open", "start"] as const;
/**
 * The pages whose views the site counts itself (21 Dec 2026): the ones where a person signs with a passkey, which carry
 * no script of another host, as no page does (src/lib/pageAsMade.ts). The page's name and the UTC day, nothing
 * else: no cookie, no id, no address kept past the ten-minute rate limit.
 */
export const PILOT_VIEW_PAGES = ["home", "pilot"] as const;
/** The mark in a visitor's own browser that says: do not count my visits. Set and taken away on /cookies (src/redesign/legal.ts); never sent. */
export const NO_COUNT_KEY = "purser.count.no";
/** The line a page adds to its own script to be counted once per load, unless the visitor or their browser says no; a failure is nothing to the visitor. */
export const pageViewJs = (page: (typeof PILOT_VIEW_PAGES)[number]): string => `try { if (!(navigator.globalPrivacyControl || navigator.doNotTrack === "1" || localStorage.getItem(${JSON.stringify(NO_COUNT_KEY)}))) fetch(${JSON.stringify("/api/pilot-funnel")}, { method: "POST", credentials: "omit", keepalive: true, headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify({ event: "view", page }))} }).catch(function () {}); } catch (e) {}`;
/**
 * Sign-in to fill in the form (20 Dec 2026, the owner: "let people sign in with GitHub, Google and Microsoft so we have
 * their details right away"): worker/src/pilotSignin.ts. Only to prefill the name and the work e-mail; the provider's
 * name is kept with the request when the e-mail sent is the one it gave. No token of the provider is stored or logged.
 * GET PILOT_SIGNIN_PATH says which providers are set (the page shows only those) and, once, who signed in.
 */
export const PILOT_SIGNIN_PATH = "/api/pilot-signin";
export const SIGNIN_PROVIDERS = ["github", "google", "microsoft"] as const;
export type SigninProvider = (typeof SIGNIN_PROVIDERS)[number];
export const SIGNIN_LABEL: Record<SigninProvider, string> = { github: "GitHub", google: "Google", microsoft: "Microsoft" };
/** Purser Cloud's own address: the one sibling host whose Sign up may start the form's sign-in (worker/src/pilotSignin.ts startedInPortal). */
export const PORTAL_ORIGIN = "https://app.purseragent.com";
/** Where a provider's sign-in starts, and where the provider sends the person back (the redirect URI to register). */
export const signinStartPath = (p: SigninProvider): string => `/auth/pilot/${p}/start`;
export const signinCallbackPath = (p: SigninProvider): string => `/auth/pilot/${p}/callback`;
export const PilotFunnelBody = z.union([z.object({ event: z.enum(PILOT_FUNNEL_EVENTS) }).strict(), z.object({ event: z.literal("view"), page: z.enum(PILOT_VIEW_PAGES) }).strict()]);
/** The days the owner's read of the counter covers. */
export const PILOT_FUNNEL_DAYS = 14;
/** Where the owner keeps a request in /inbox: new until handled; spam hides it from the default view. */
export const PILOT_STATUSES = ["new", "replied", "done", "spam"] as const;
export type PilotStatus = (typeof PILOT_STATUSES)[number];
/** The owner's status change (POST /api/pilot-requests, behind the inbox key): zod, strict; a reference as newReference makes. */
export const PilotStatusBody = z.object({ reference: z.string().regex(/^[A-Z0-9-]{4,40}$/), status: z.enum(PILOT_STATUSES) }).strict();
/** The owner asks for the confirmation e-mail of one request once more. */
export const PilotConfirmBody = z.object({ reference: z.string().regex(/^[A-Z0-9-]{4,40}$/), confirm: z.literal(true) }).strict();
/**
 * What became of a confirmation after the mail service took it (28 Dec 2026): its own event, brought by Purser Cloud's
 * queue (cloud/src/mailEvents.ts). `why`: the receiving server's codes or the service's one word, never a sentence of theirs.
 */
export const MAIL_OUTCOMES = ["delivered", "deferred", "bounced", "failed", "rejected", "complained"] as const;
export const PilotDeliveryBody = z.object({ reference: z.string().regex(/^PR-[A-Z0-9]{10}$/), delivery: z.object({ outcome: z.enum(MAIL_OUTCOMES), why: z.string().regex(/^[A-Za-z0-9 ._-]{0,80}$/), at: z.number().int().positive() }).strict() }).strict();
/** The confirmation's subject; {ref} is the reference. The mail's own events are known by it. */
export const PILOT_CONFIRM_SUBJECT = "Your Purser pilot request {ref}";
/** What the person reads about their confirmation e-mail on the page itself. */
export const CONFIRMATION_SENT = "We have just sent a confirmation to your e-mail address. Not there? Look in your spam folder.";
/**
 * An address counts once its owner pressed the button in the mail (28 Dec 2026, the owner: "emails should be real, else
 * someone can spam us with fake emails"). Until then nobody is told of the request, and after these days it is deleted.
 */
export const PILOT_CONFIRM_PATH = "/api/pilot-confirm", PILOT_UNCONFIRMED_DAYS = 14;
export const CONFIRM_HEAD = "Now check your e-mail", CONFIRM_FIRST = "Press the button in our e-mail.";
export const CONFIRM_ASKED = "We sent you an e-mail with one button. Press it to confirm your address, and your request is in. Not there within a few minutes? Look in your spam folder. One address gets three of these a day at most: is there none at all, then e-mail us.";
export const CONFIRMATION_UNKNOWN = "We could not see in time whether the confirmation e-mail went out. Your request is safe with us: keep this reference.";
export const CONFIRMATION_NOT_SENT = "The confirmation e-mail did not go out. Your request is safe with us: keep this reference.";
/** What the owner does for a person who asked (PILOT_SUBJECT_PATH): a copy of their data, or its erasure. */
export const PILOT_SUBJECT_ACTIONS = ["export", "erase", "correct"] as const;
/** How soon the team answers, in working days (the owner may change it here: every surface reads this one). */
export const PILOT_REPLY_WORKING_DAYS = 3;
/** How long a request is kept: 12 months, then deleted by the hourly job (worker/src/index.ts scheduled). */
export const PILOT_RETENTION_DAYS = 365;
export const PILOT_RETENTION_WORDS = "12 months";
/** The most each field may hold, in characters. */
export const PILOT_LIMITS = { name: 200, email: 254, phone: 32, residence: 100, comments: 1000 } as const;
/**
 * The honeypot (30 Nov, the owner): a field a person never sees or reaches (visually hidden, aria-hidden, out of the tab
 * order). Until 28 Dec 2026 it was called "website", which a browser's own form filling knows: it filled the field for
 * people, and their requests were thrown away. Now no browser knows its name, password managers are told to leave it,
 * and a filled one throws nothing away (worker/src/pilotDesk.ts submit). Its value is never kept.
 */
export const HONEYPOT_FIELD = "leave_this_blank";
export const isHoneypotFilled = (body: Record<string, unknown>): boolean => typeof body[HONEYPOT_FIELD] === "string" && (body[HONEYPOT_FIELD] as string).trim() !== "";
/** A form's own key, so a double click or a resubmit within the window is one request (the page makes one at random). */
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,64}$/;

/** What is kept of a request, and why: said on /privacy and in the record of processing. */
export const PILOT_PURPOSE = "Answering a pilot request";
export const PILOT_BASIS = "Art. 6(1)(b) steps taken at the person's request prior to entering into a contract";
export const PILOT_FIELDS_WORDS = "name and work e-mail address, any phone, place, comment, invoice or sign-in provider you add, and its time";

export type PilotField = keyof typeof PILOT_LIMITS;
/** A fault's place: one of the fields, or "fields" for a field that is not asked for (or a hidden one of the wrong kind). */
export type PilotFault = PilotField | "invoice" | "fields";
export interface PilotRequest { name: string; email: string; phone?: string; residence?: string; comments?: string; invoice?: PilotInvoice; signedInWith?: SigninProvider }
export type PilotCheck = { ok: true; value: PilotRequest } | { ok: false; errors: Partial<Record<PilotFault, string>> };
/**
 * A sample invoice with the request (15 Dec 2026, the owner: "upload an invoice in the pilot form"): one PDF, at most
 * PILOT_INVOICE_MAX_BYTES, sent as base64 in the JSON body; a PDF by its first bytes ("%PDF-"), not by its name. Kept
 * PILOT_INVOICE_KEEP_DAYS days in the desk's own storage, shown to the owner only, never read by the AI or opened here.
 */
export const PILOT_INVOICE_MAX_BYTES = 2 * 1024 * 1024;
export const PILOT_INVOICE_KEEP_DAYS = 90;
export interface PilotInvoice { name: string; bytes: Uint8Array<ArrayBuffer> }
/** A file name as the owner sees it: letters, digits, spaces, dots, dashes and underscores, ending in .pdf. */
export const invoiceName = (raw: string): string => {
  const base = raw.replace(/\.pdf$/i, "").replace(/[^A-Za-z0-9 ._-]+/g, "_").replace(/^[._ ]+/, "").slice(0, 80).trim();
  return `${base || "invoice"}.pdf`;
};
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;
const PilotInvoiceBody = z.strictObject({ name: z.string().max(400), data: z.string().max(Math.ceil(PILOT_INVOICE_MAX_BYTES / 3) * 4 + 4) })
  .transform((v, ctx): PilotInvoice => {
    let bytes: Uint8Array<ArrayBuffer> | null = null;
    if (B64.test(v.data) && v.data.length % 4 === 0) {
      try { bytes = Uint8Array.from(atob(v.data), (c) => c.charCodeAt(0)); } catch { bytes = null; }
    }
    if (!bytes || !bytes.length) { ctx.addIssue({ code: "custom", message: "not a file" }); return z.NEVER; }
    if (bytes.length > PILOT_INVOICE_MAX_BYTES) { ctx.addIssue({ code: "custom", message: "at most 2 MB" }); return z.NEVER; }
    if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") { ctx.addIssue({ code: "custom", message: "a PDF only" }); return z.NEVER; }
    return { name: invoiceName(v.name), bytes };
  });

/** Every field the form sends: the five a person may fill in, the honeypot and the form's own key. Nothing else is taken. */
export const PILOT_FORM_FIELDS = ["name", "email", "phone", "residence", "comments", "invoice", HONEYPOT_FIELD, "idempotency_key", "pow", "signin", "pass_name"] as const;
export const UNASKED = "only the name, the work e-mail address, a phone number, where you are based and a comment are asked for";
/** A phone number as a person writes one: an optional +, then digits with spaces, dots, dashes or brackets; 6 to 15 digits. */
export const PHONE_SHAPE = /^\+?[0-9 ().-]{6,32}$/;

/**
 * An e-mail address's shape: one "@", a local part of the characters our own mail can be sent to (worker/src/pilotMail.ts
 * ADDRESS: no address is taken that could never be answered), and a domain of dotted labels ending in letters. Not a proof the address exists: the reply is.
 */
export const EMAIL_SHAPE = /^[A-Za-z0-9._%+'-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.){1,8}[A-Za-z]{2,24}$/;

/** Each control character (U+0000 to U+001F, U+007F) as a space. */
const noControls = (s: string) => [...s].map((c) => { const n = c.charCodeAt(0); return n < 32 || n === 127 ? " " : c; }).join("");
/** One line: control characters and line breaks become one space, trimmed. */
const line = (v: string) => noControls(v).replace(/\s+/g, " ").trim();

/** A comment: control characters but the line break become spaces, at most two blank lines in a row, trimmed. */
const comment = (v: string) => [...v.replace(/\r\n?/g, "\n")].map((c) => { const n = c.charCodeAt(0); return (n < 32 && n !== 10) || n === 127 ? " " : c; }).join("").replace(/\n{3,}/g, "\n\n").trim();
/** An optional field: missing or empty (after cleaning) is not given; else held to its length. */
const optional = (clean: (v: string) => string, max: number) => z.string().max(max * 4, { error: `at most ${max} characters` }).optional()
  .transform((v) => (v === undefined ? undefined : clean(v) || undefined))
  .pipe(z.string().refine((v) => [...v].length <= max, { error: `at most ${max} characters` }).optional());

/** One field a person fills in: a string, made one line, then required and held to its length (in characters). */
const oneLine = (max: number, lower = false) => z.string({ error: "required" })
  .transform((v) => (lower ? line(v).toLowerCase() : line(v)))
  .pipe(z.string().min(1, { error: "required" }).refine((v) => [...v].length <= max, { error: `at most ${max} characters` }));

/**
 * The request as the form sends it (a parsed JSON body or a form's fields), strict: a field it does not name is refused.
 * The honeypot and the form's key are allowed here only so the form's own post passes; the desk reads them before this
 * check, and neither is kept. Each is length-capped, so nothing unbounded passes.
 */
export const PilotRequestBody = z.strictObject({
  name: oneLine(PILOT_LIMITS.name),
  email: oneLine(PILOT_LIMITS.email, true).pipe(z.string().regex(EMAIL_SHAPE, { error: "not an e-mail address" })),
  phone: optional(line, PILOT_LIMITS.phone).pipe(z.string().regex(PHONE_SHAPE, { error: "not a phone number" }).refine((v) => { const d = v.replace(/\D/g, "").length; return d >= 6 && d <= 15; }, { error: "not a phone number" }).optional()),
  residence: optional(line, PILOT_LIMITS.residence),
  comments: optional(comment, PILOT_LIMITS.comments),
  invoice: PilotInvoiceBody.optional(),
  [HONEYPOT_FIELD]: z.string().max(2000).optional(),
  idempotency_key: z.string().max(128).optional(),
  // The bot check's answer (worker/src/pilotPow.ts): checked by the desk before anything is stored, never kept.
  pow: z.string().max(300).optional(),
  // The sign-in's ticket (worker/src/pilotSignin.ts): checked by the desk, never kept; only the provider's name is.
  signin: z.string().max(2000).optional(),
  // "Show my name on the pass" was ticked (27 Dec 2026): then the pass in the confirmation mail carries it too. Never kept.
  pass_name: z.boolean().optional(),
  // The terms' acceptance (21 Dec 2026, src/lib/legalEntity.ts TERMS_FIELD): the SHA-256 of the accepted set, sent only
  // once the terms are live; the desk checks it against the set it publishes and keeps it with the version and the time.
  [TERMS_FIELD]: z.string().max(128).optional(),
});

/**
 * The owner's request for one person (PILOT_SUBJECT_PATH): by the e-mail address on the request (compared without case)
 * or by its reference, exactly one of the two. A correction (Art. 16, 24 Dec 2026) names one request by its reference and
 * the fields that were wrong, each held to the form's own rules; an optional field is taken out with null.
 */
export const PilotSubjectBody = z.strictObject({
  action: z.enum(PILOT_SUBJECT_ACTIONS),
  email: z.string().trim().max(254).regex(/^[^\s@]+@[^\s@]+$/).optional(),
  reference: z.string().regex(/^PR-[A-Z0-9]{10}$/).optional(),
  correct: z.strictObject({
    name: PilotRequestBody.shape.name.optional(),
    email: PilotRequestBody.shape.email.optional(),
    phone: PilotRequestBody.shape.phone.nullable(),
    residence: PilotRequestBody.shape.residence.nullable(),
    comments: PilotRequestBody.shape.comments.nullable(),
  }).partial().refine((c) => Object.values(c).some((v) => v !== undefined), "name at least one field").optional(),
}).refine((b) => (b.email === undefined) !== (b.reference === undefined), "send an email or a reference, exactly one")
  .refine((b) => (b.action === "correct") === (b.correct !== undefined), "correct goes with the action correct, and only with it")
  .refine((b) => b.action !== "correct" || b.reference !== undefined, "a correction names one request by its reference");
export type PilotCorrection = NonNullable<z.infer<typeof PilotSubjectBody>["correct"]>;

/**
 * The terms' acceptance (21 Dec 2026, Art. 6:234 BW): once the site's Worker has PURSER_LEGAL_ENTITY, a request is
 * stored only with the box ticked for exactly the terms it publishes; while it has not, nothing here changes.
 */
export const PILOT_TERMS_REQUIRED = "please accept the terms of service and the acceptable use policy (tick the box) before you send the request";
export const PILOT_TERMS_CHANGED = "the terms changed since this page was opened; please reload the page, read them and accept them again";

/** Checks a request as it came; the first fault per field. Anything but a plain object is checked as an empty one. */
export function checkPilotRequest(raw: unknown): PilotCheck {
  const r = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {};
  const parsed = PilotRequestBody.safeParse(r);
  if (parsed.success) {
    const d = parsed.data;
    return { ok: true, value: { name: d.name, email: d.email, ...(d.phone ? { phone: d.phone } : {}), ...(d.residence ? { residence: d.residence } : {}), ...(d.comments ? { comments: d.comments } : {}), ...(d.invoice ? { invoice: d.invoice } : {}) } };
  }
  const errors: Partial<Record<PilotFault, string>> = {};
  for (const i of parsed.error.issues) {
    const at = i.path[0];
    const key: PilotFault = at === "name" || at === "email" || at === "phone" || at === "residence" || at === "comments" || at === "invoice" ? at : "fields";
    errors[key] ??= i.code === "unrecognized_keys" ? UNASKED : i.message;
  }
  return { ok: false, errors };
}

/**
 * What a messenger is told of a stored request (22 Dec 2026): that there is one, its reference and where to read it. ntfy,
 * Telegram, WhatsApp and Discord are other companies' servers, so nothing of the person goes there.
 */
/** Where the owner reads and answers the requests: the Requests tab of Purser Cloud's own page (cloud/src/pilotAsks.ts), 28 Dec 2026; /inbox before. */
export const PILOT_ASKS_URL = "https://app.purseragent.com/#/platform?tab=asks";
export function pilotPing(reference: string, atIso: string): { id: string; key: string; kind: "info"; at: string; subject: string; text: string } {
  return { id: `pilot:${reference}`, key: "pilot", kind: "info", at: atIso, subject: `New pilot request ${reference}`, text: `Reference: ${reference}\nRead it: ${PILOT_ASKS_URL}` };
}
/**
 * The owner's answer to a request (15 Dec 2026, the owner: "a fast reply kit"): what /inbox's Reply opens in the mail
 * program, and what its Copy reply copies. {first}, {ref} and {place} are filled in on the page, from the request, as
 * text; {place} is the line about the time zone, left out when the person gave no place.
 */
export const PILOT_REPLY_SUBJECT = "Your Purser pilot request ({ref})";
export const PILOT_REPLY_BODY = [
  "Hi {first},",
  "",
  "Thanks for asking about the Purser pilot (reference {ref}).",
  "",
  "What you get: 30 days free on a sandbox company, test money only, no real payments. Purser's agents read your supplier invoices, Purser's code checks every payment, and above your limit your CFO approves the exact terms with Face ID.",
  "",
  "Next step: a 20-minute call to agree the scope: which invoices, which limits, who approves. Which two times this week suit you?{place}",
  "",
  "You can already try it yourself: https://purseragent.com/try",
  "",
  "Best,",
  "Max",
  "Purser · purseragent.com",
].join("\n");
export const PILOT_REPLY_PLACE = " I see you are based in {residence}; I will match your time zone.";
/** The answer for one request, as /inbox fills it in (the same steps, here for the tests). */
export function pilotReply(r: { name: string; reference: string; residence?: string }): { subject: string; body: string } {
  const first = r.name.trim().split(/\s+/)[0] ?? "";
  const place = r.residence ? PILOT_REPLY_PLACE.split("{residence}").join(r.residence) : "";
  const fill = (t: string) => t.split("{first}").join(first).split("{ref}").join(r.reference).split("{place}").join(place);
  return { subject: fill(PILOT_REPLY_SUBJECT), body: fill(PILOT_REPLY_BODY) };
}

/** The words the page shows once a request is stored; the same in the Worker's answer. */
export function receivedLine(reference: string, days = PILOT_REPLY_WORKING_DAYS): string {
  return `Received — we'll reply within ${days} working days. Your reference: ${reference}.`;
}
/** A reference: "PR-" and ten characters a person can read out (no 0/O, 1/I/L). */
export const REFERENCE = /^PR-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}$/;
export function newReference(bytes: Uint8Array = crypto.getRandomValues(new Uint8Array(10))): string {
  const abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return `PR-${[...bytes.slice(0, 10)].map((b) => abc[b % abc.length]).join("")}`;
}
