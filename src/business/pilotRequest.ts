// A pilot request from /business (30 Nov, the owner: "a pilot request that arrives"): what the form sends, how it is
// checked, and the words of the answer. One module for the page (src/redesign/business.ts), the kit11 Worker that
// stores it (worker/src/pilotDesk.ts), the record of processing (src/compliance/gdpr.ts R10) and the privacy docs, so
// they cannot drift apart. It holds no I/O: the Worker imports it as it is.
//
// Only these four fields are kept, with the time it came in and its reference (data minimisation, GDPR Art. 5(1)(c)):
// the name, the company, the work e-mail address and an optional message. Kept 12 months, then deleted.

/** Where the form posts (same origin; /business's CSP allows it: connect-src 'self', form-action 'self'). */
export const PILOT_REQUEST_PATH = "/api/pilot-request";
/** The owner's read of the stored requests (GET, behind the relay token, as the runner's sync is); never public. */
export const PILOT_REQUESTS_ADMIN_PATH = "/api/pilot-requests";
/** How soon the team answers, in working days (the owner may change it here: every surface reads this one). */
export const PILOT_REPLY_WORKING_DAYS = 3;
/** How long a request is kept: 12 months, then deleted by the hourly job (worker/src/index.ts scheduled). */
export const PILOT_RETENTION_DAYS = 365;
export const PILOT_RETENTION_WORDS = "12 months";
/** The most each field may hold, in characters. */
export const PILOT_LIMITS = { name: 200, company: 200, email: 254, message: 2000 } as const;
/**
 * The honeypot (30 Nov, the owner): a field a person never sees or reaches (visually hidden, aria-hidden, out of the tab
 * order), named like one a form-filling bot fills. Filled, the request is answered exactly as a stored one would be, a
 * reference and all, but nothing is stored and nothing counts toward anyone's limits. Its value is never kept.
 */
export const HONEYPOT_FIELD = "website";
export const isHoneypotFilled = (body: Record<string, unknown>): boolean => typeof body[HONEYPOT_FIELD] === "string" && (body[HONEYPOT_FIELD] as string).trim() !== "";
/** A form's own key, so a double click or a resubmit within the window is one request (the page makes one at random). */
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,64}$/;

/** What is kept of a request, and why: said on /privacy and in the record of processing. */
export const PILOT_PURPOSE = "Answering a pilot request";
export const PILOT_BASIS = "Art. 6(1)(b) steps taken at the person's request prior to entering into a contract";
export const PILOT_FIELDS_WORDS = "name, company, work e-mail address and an optional message, with the time it came in";

export type PilotField = keyof typeof PILOT_LIMITS;
export interface PilotRequest { name: string; company: string; email: string; message: string }
export type PilotCheck = { ok: true; value: PilotRequest } | { ok: false; errors: Partial<Record<PilotField, string>> };

/**
 * An e-mail address's shape: one "@", a local part without spaces or the characters that would make it a list or a
 * header, and a domain of dotted labels ending in letters. Not a proof the address exists: the reply is.
 */
export const EMAIL_SHAPE = /^[^\s@<>()[\]\\,;:"]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

/** Each control character (U+0000 to U+001F, U+007F) as a space; a line feed kept when `keepLf`. */
const noControls = (s: string, keepLf: boolean) => [...s].map((c) => { const n = c.charCodeAt(0); return (n < 32 && !(keepLf && n === 10)) || n === 127 ? " " : c; }).join("");
/** One line: control characters and line breaks become one space, trimmed. */
const line = (v: unknown) => (typeof v === "string" ? noControls(v, false).replace(/\s+/g, " ").trim() : "");
/** The message keeps its line breaks (at most two in a row) and loses every other control character. */
const text = (v: unknown) => (typeof v === "string" ? noControls(v.replace(/\r\n?/g, "\n"), true).replace(/\n{3,}/g, "\n\n").trim() : "");

/** Checks a request as it came (a parsed JSON body or a form's fields); the first fault per field. */
export function checkPilotRequest(raw: unknown): PilotCheck {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const value: PilotRequest = { name: line(r.name), company: line(r.company), email: line(r.email).toLowerCase(), message: text(r.message) };
  const errors: Partial<Record<PilotField, string>> = {};
  for (const f of ["name", "company", "email"] as const) if (!value[f]) errors[f] = "required";
  for (const f of Object.keys(PILOT_LIMITS) as PilotField[]) if (!errors[f] && [...value[f]].length > PILOT_LIMITS[f]) errors[f] = `at most ${PILOT_LIMITS[f]} characters`;
  if (!errors.email && !EMAIL_SHAPE.test(value.email)) errors.email = "not an e-mail address";
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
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
