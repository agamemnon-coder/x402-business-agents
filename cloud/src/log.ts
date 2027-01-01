// The cloud's logs: one JSON object per line (Workers Logs indexes the fields), and nothing in them that is a secret or
// personal: fields named like a secret are dropped to "[redacted]", account numbers keep their last four characters,
// API keys and session tokens in free text are cut, and e-mail addresses are reduced to their domain. Since 21 Dec 2026
// also: phone numbers (international, and Dutch ones written from 0) become "[phone]", a field named like a phone
// number too whatever its value; an IBAN in lower case or with dots, dashes or slashes keeps its last four as one in
// capitals does (../../src/lib/personalData.ts accountsMasked); an address written "name (at) domain" loses its name;
// and the credentials of a known form (../../src/lib/secretForms.ts: an Anthropic, GitHub, AWS, Slack, Stripe key, a
// private key) are cut. Every log line of the cloud goes through here: test/cloud-log-redaction.test.ts reads the code
// for any other console call.
import { ungrouped } from "../../src/lib/iban.js";
import { ACCOUNTS, hideAccounts } from "../../src/lib/personalData.js";
import { withoutSecretForms } from "../../src/lib/secretForms.js";

type Level = "info" | "warn" | "error";

const SECRET_NAME = /(secret|token|authorization|password|cookie|api_key|^key$|signature)/i;
const ACCOUNT_NAME = /^(iban|account|account_number|bank_account)$/i;
/** Beside the one reader: what has the shape of an IBAN, with or without its groups of four (two letters, two digits, 11–30 more letters, digits and spaces). */
const IBAN = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/g;
/** Purser's own keys (pck_…, pcs_…), its signed tokens (pcs., pca., pcc., pcf., pcu.: payload.signature), whsec_ webhook secrets, and a Bearer value. */
const TOKEN = /\b(?:pck|pcs|whsec)_[A-Za-z0-9_-]{6,}|\bpc[a-z]\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]+)?|Bearer\s+\S+/g;
/** An address, with its domain; or a word without one, whole, so it is read once. */
const EMAIL = /\b[A-Za-z0-9._%+-]+(?:@|\s*[([]\s*at\s*[)\]]\s*)([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b|\b[A-Za-z0-9._%+-]+/gi;
const mailsIn = (s: string): RegExpExecArray[] => [...s.matchAll(EMAIL)].filter((m) => m[1] !== undefined);
/** A phone number: international (a + and 8 to 15 digits), or Dutch from 0 (ten digits, spaces or dashes between). */
const PHONE = /(?<![\w+])\+\d(?:[\s().-]{0,2}\d){7,14}(?!\d)|(?<![\w.,/-])0\d(?:[\s-]?\d){8}(?![\w.,])/g;
const PHONE_NAME = /^(phone|phone_number|mobile|tel|telephone|msisdn|whatsapp)$/i;

const last4 = (s: string) => `…${ungrouped(s).slice(-4)}`;

/** A text with every account number, key, token and e-mail address taken out. */
export function redact(s: string): string {
  const cut = withoutSecretForms(s.replace(TOKEN, "[redacted]"));
  // Only where there may be an address.
  const mails = /@|[([]\s*at\s*[)\]]/i.test(cut), shown = (w: string): string => { const mail = mails ? mailsIn(w).at(-1) : undefined; return mail && w.endsWith(mail[0]) ? `…@${mail[1]!}` : last4(w); };
  const out = hideAccounts(cut, shown, [IBAN, ACCOUNTS, ...(mails ? [(t: string) => mailsIn(t).map((m) => ({ start: m.index, end: m.index + m[0].length }))] : [])], "capitals", PHONE);
  return (mails ? out.replace(EMAIL, (m, domain?: string) => (domain === undefined ? m : `…@${domain}`)) : out).replace(PHONE, "[phone]");
}

function clean(v: unknown, name: string, depth: number): unknown {
  if (SECRET_NAME.test(name) && !/_id$/i.test(name)) return "[redacted]";
  if (PHONE_NAME.test(name) && (typeof v === "string" || typeof v === "number")) return "[phone]";
  if (typeof v === "string") return ACCOUNT_NAME.test(name) ? last4(v) : redact(v);
  if (v === null || typeof v !== "object") return v;
  if (depth > 4) return "[nested]";
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => clean(x, name, depth + 1));
  if (v instanceof Error) return redact(v.message).slice(0, 300);
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, clean(x, k, depth + 1)]));
}

/** One log line: { ts, level, event, ...fields }, every field cleaned. */
export function logEvent(level: Level, event: string, fields: Record<string, unknown> = {}, now = new Date()): void {
  const line = JSON.stringify({ ts: now.toISOString(), level, event, ...(clean(fields, "", 0) as Record<string, unknown>) });
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}
