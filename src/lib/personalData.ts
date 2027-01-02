// The shapes of personal data that must not leave the runner in free text (GDPR Art. 5(1)(c)): an IBAN, however it is
// written, an e-mail address, and the names the runner knows. The runner takes them out of a payer's text before it goes
// (src/receivables/ar.ts referenceForCloud), and Purser Cloud refuses a snapshot that still holds an account or an
// address (cloud/src/moneyLoop.ts): the same detection on both sides.
// The audit log keeps an account as its last four (accountsMaskedJson, applied by src/audit/log.ts to every payload it
// writes) and an inbox sender as the domain only (senderDomain): its rows go to Purser Cloud too.

import { ACCOUNT_SIGNS, ibanValid, isAccount, runsIn, standsAlone, type Run } from "./iban.js";

/** A passkey's fingerprint (src/passkey/ledger.ts): 16 hex digits in four groups of four. One that starts with "BE" and two
 *  digits has a Belgian IBAN's length; it is an account only when it passes the mod-97 check (1 Dec, CI on main). */
const FINGERPRINT = /^[0-9A-Fa-f]{4}(?:-[0-9A-Fa-f]{4}){3}$/;

const BLANK_OR_SIGN = new RegExp(`[\\s\\p{Cf}${ACCOUNT_SIGNS}]`, "u");
/** The text as it is read, also where it is JSON or quotes some: a tab, an end of a line, a blank or a sign that is written as an escape is that many blanks, and so is a sign without a width; a full-width letter or figure is a plain one. The text keeps its length. Behind
 *  two backslashes (JSON in JSON, or a path) an n, t, r or f that can be the beginning of an account is a letter. */
const asRead = (s: string): string => {
  const plain = /[\p{Cf}\uff10-\uff5a]/u.test(s) ? s.replace(/\p{Cf}/gu, (c) => " ".repeat(c.length)).replace(/[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)) : s;
  return !plain.includes("\\") ? plain : plain.replace(/\\+(?:u[\da-fA-F]{4}|.)/g, (e, at: number) => ((/^\\+[tnrf/]$/.test(e) && (e.length === 2 || !/^[a-z]\d\d/i.test(plain.slice(at + e.length, at + e.length + 3)))) || (/u.{4}$/.test(e) && BLANK_OR_SIGN.test(String.fromCharCode(parseInt(e.slice(-4), 16)))) ? " ".repeat(e.length) : e));
};

/** Which runs are taken: an account that checks out always; and "capitals": also one in capitals with a wrong check number; "any": also in lower case. */
export type Taken = "accounts" | "capitals" | "any";
/** An id of 8, 4, 4, 4 and 12 signs (a payout's, src/payouts/requestId.ts) is never an account, whatever it begins with (5 Dec, CI on #576). */
const ID = /(?<![\p{L}\p{N}])[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}(?![\p{L}\p{N}])/giu;
/** How many figures and letters a to f a digest has: in one of those a few signs can be an account's by chance. */
const DIGESTS = new Set([32, 40, 64, 96, 128]);
function inDigest(s: string, r: Run): boolean {
  const hex = (c: string | undefined): boolean => c !== undefined && /[\da-f]/.test(c);
  let a = r.start, b = r.start;
  while (r.start - a < 129 && hex(s[a - 1])) a--;
  while (b - r.start < 129 && hex(s[b])) b++;
  return DIGESTS.has(b - a) && /[a-f]/.test(s.slice(a, r.start) + s.slice(r.end, b));
}
/** Where the text has what is hidden, for hiding: rather a word too many than an account. The runs are src/lib/iban.ts's; they may overlap. */
function hidden(s: string, which: Taken): Run[] {
  // No account has fewer figures than six, and each begins with two letters and two figures.
  if (!/(?:\d\D*){6}/.test(s) || !/[a-z][\W_]*[a-z][\W_]*\d[\W_]*\d/i.test(s)) return [];
  const ids = s.includes("-") ? [...s.matchAll(ID)] : [];
  let id = 0;
  return runsIn(s, "wide").filter((r) => {
    while (id < ids.length && ids[id]!.index + 36 <= r.start) id++;
    if (id < ids.length && ids[id]!.index <= r.start) return false;
    if (isAccount(r)) return !inDigest(s, r);
    if (which === "accounts" || !standsAlone(s, r) || !/(?:\D*\d){6}/.test(r.flat)) return false;
    const written = s.slice(r.start, r.end);
    return ibanValid(r.flat) || (!FINGERPRINT.test(written) && (which === "any" || !/[a-z]/.test(written)));
  });
}
/** A place where a text has something to hide. */
export interface Place { start: number; end: number }
/** What a place hides beside the accounts: a pattern of its own (with the flag g), or where it finds something itself. */
export type Own = RegExp | ((s: string) => Place[]);
const placesOf = (f: Own, s: string): Place[] => (typeof f === "function" ? f(s) : [...s.matchAll(f)].map((m) => ({ start: m.index, end: m.index + m[0].length })));
/** As an account was first looked for to hide it: on its own, with a blank, a dot, a dash, an underscore or a stroke between its groups, and none inside another. */
function asFirst(s: string, runs: readonly Run[]): Place[] {
  const out: Place[] = [];
  for (const r of runs) if (r.start >= (out.at(-1)?.end ?? 0) && standsAlone(s, r) && !/[^\sA-Za-z\d._/-]/.test(s.slice(r.start, r.end))) out.push(r);
  return out;
}
/** That, as one of a place's own, where the place had it before another of them. */
export const ACCOUNTS: Own = (s) => asFirst(s, hidden(s, "capitals"));
/**
 * Where a text has what these find one after the other, each in what the one before left: what stands there instead can be the beginning of the next. The
 * places are those in the text as it was: one that begins in what stands instead takes all of what that stands for.
 */
function inTurn(s: string, all: readonly Own[], to: (written: string) => string): Place[] {
  const out: Place[] = [];
  let from: number[] | null = null, upTo: number[] | null = null;
  for (const f of all) {
    const got = placesOf(f, s).map((x) => ({ ...x, first: from ? from[x.start]! : x.start, last: upTo ? upTo[x.end - 1]! : x.end }));
    if (!got.length) continue;
    let text = "", at = 0;
    const a: number[] = [], b: number[] = [], keep = (end: number): void => { text += s.slice(at, end); for (; at < end; at++) { a.push(from ? from[at]! : at); b.push(upTo ? upTo[at]! : at + 1); } };
    for (const x of got) { out.push({ start: x.first, end: x.last }); keep(x.start); const by = to(s.slice(x.start, x.end)); text += by; for (let i = 0; i < by.length; i++) { a.push(x.first); b.push(x.last); } at = x.end; }
    keep(s.length); s = text; from = a; upTo = b;
  }
  return out;
}
/**
 * The text with every account in it replaced by what `to` makes of it. Where accounts, or an account and what a place's own patterns take, overlap, they go
 * as one: `written` is all of it, and ends as the last account does. `read`: an account of the one reader is in it. `own`: looked for in turn, and
 * an account as it was first looked for after them, so whatever a place hid it hides. `later`: what the place hides after this (a telephone number); what only may be an account takes no half of one along.
 */
export function hideAccounts(s: string, to: (written: string, read: boolean) => string, own: readonly Own[] = [], which: Taken = "capitals", later?: RegExp): string {
  // A place's own patterns look at the text as it is read, and as it is written: an end of a line that is an escape is no blank to those.
  const text = asRead(s), found = hidden(text, which), next = later && found.length ? placesOf(later, text) : [], read: Own = (t) => asFirst(t, t === text ? found : hidden(t, which)), turns = own.includes(ACCOUNTS) ? own.map((f) => (f === ACCOUNTS ? read : f)) : [...own, read];
  let n = 0, out = "", at = 0;
  const all = [...found.map((r) => {
    while (n < next.length && next[n]!.end <= r.start) n++;
    const cut = isAccount(r) ? undefined : next.slice(n, n + 34).find((x) => x.start > r.start && x.start < r.end && x.end > r.end);
    return { start: r.start, end: cut ? r.start + text.slice(r.start, cut.start).replace(/[^A-Za-z\d]+$/, "").length : r.end, read: true };
  }), ...[...new Set([s, text])].flatMap((t) => inTurn(t, turns, (w) => to(w, false))).map((x) => ({ ...x, read: false }))].sort((a, b) => a.start - b.start);
  for (let i = 0; i < all.length;) {
    const { start } = all[i]!;
    let end = start, read = false;
    for (; i < all.length && (all[i]!.start < end || end === start); i++) { end = Math.max(end, all[i]!.end); read ||= all[i]!.read; }
    out += s.slice(at, start) + to(text.slice(start, end), read); at = end;
  }
  return out + s.slice(at);
}
/** Whether the one reader finds an account in the text. */
export const holdsAccounts = (s: string, which: Taken = "capitals"): boolean => hidden(asRead(s), which).length > 0;

/** An e-mail address: its @ also written with spaces round it, or as (at) or [at]. It is begun only where a word begins, so a long word is read once. */
const AT = String.raw`(?:\s*@\s*|\s*\(\s*at\s*\)\s*|\s*\[\s*at\s*\]\s*)`;
const ADDRESS_PART = String.raw`[^\s@()\[\]<>,;]`;
export const EMAIL = new RegExp(String.raw`(?<!${ADDRESS_PART})${ADDRESS_PART}+${AT}${ADDRESS_PART}+\.${ADDRESS_PART}+`, "giu");

/** The text with every IBAN and every e-mail address replaced by a placeholder. */
export const withoutAccountsOrAddresses = (s: string): string => hideAccounts(s, (written, read) => (read ? "[account]" : "[e-mail]"), [EMAIL], "any");

/** Whether the text holds an IBAN or an e-mail address. */
export const holdsAccountOrAddress = (s: string): boolean => new RegExp(EMAIL.source, "iu").test(s) || holdsAccounts(s, "any");

/**
 * The text with each of these names taken out, whole words only, in any case. Letters outside ASCII count as letters
 * ("Ørsted" next to "É"), and a name is matched in the same Unicode form as the text.
 */
export function withoutNames(s: string, names: readonly string[]): string {
  let out = s.normalize("NFC");
  for (const n of [...new Set(names.map((x) => x.normalize("NFC").trim()).filter(Boolean))].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu"), "[name]");
  }
  return out;
}

/** The last four letters and digits of an account, as Purser shows it everywhere ("…3000"). */
const lastFour = (account: string) => `…${account.replace(/[^A-Za-z0-9]/g, "").slice(-4)}`;

/**
 * The text with every IBAN in it replaced by its last four ("…3000"), however it is written (hideAccounts): written in
 * capitals, as IBANs are printed, or passing the mod-97 check (in lower case). A hash, an id or a VAT number is left as
 * it is.
 */
export const accountsMasked = (s: string): string => hideAccounts(s, lastFour);

/** A field that names an account (iban, new_iban, old_iban): its value as the last four, whatever its shape. */
const ACCOUNT_KEY = /(?:^|_)iban$/i;

/**
 * A signature, a public key or what a passkey signed, by the name of its field. Random signs look like an account now and then: of the
 * ML-DSA-65 signatures one in some 120 held a run that reads as one, and with that run taken out a genuine record no longer verifies (found
 * on 2 January 2027).
 */
const SEALED_KEY = /(?:^|_|[a-z])(?:sigs?|signatures?|public_?keys?|credential_?ids?|authenticator_?data|client_?data(?:_?json)?|attestation(?:_?object)?|jws|spki|proof|protected)$|^[xy]$/i;
/** Its value: one unbroken run, longer than any account is (an IBAN has at most 34 signs), of base64, base64url or hex. Anything else is read as text. */
const SEALED = /^[A-Za-z0-9_+/-]{43,}={0,2}$/;

/** The same over every string inside a JSON value, and every account field by its name. A signature and a key stay as they were made. */
export function accountsMaskedJson<T>(value: T): T {
  return maskedUnder("", value) as T;
}
function maskedUnder(key: string, value: unknown): unknown {
  if (typeof value === "string") {
    if (ACCOUNT_KEY.test(key) && value.replace(/[^A-Za-z0-9]/g, "").length > 4) return lastFour(value);
    return SEALED_KEY.test(key) && SEALED.test(value) ? value : accountsMasked(value);
  }
  // A list of signatures or keys carries the name of its field; an account field's list is text, as it was.
  if (Array.isArray(value)) return value.map((v) => maskedUnder(ACCOUNT_KEY.test(key) ? "" : key, v));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskedUnder(k, v)]));
  return value;
}

/** An e-mail sender ("Anna Bakker <anna@example.com>") as its domain only ("@example.com"); null when it names no address. */
export function senderDomain(from: string): string | null {
  const domain = /@([A-Za-z0-9.-]+\.[A-Za-z0-9-]+)/.exec(from)?.[1];
  return domain ? `@${domain.toLowerCase()}` : null;
}
