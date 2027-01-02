// Who sent an inbound invoice e-mail (security review item 6, 30 Nov; on the runner's intake too since v1.7.0). Anyone
// can send mail to a company's payables address, and the From line is whatever the sender typed: an invoice "from" a
// known supplier proves nothing by itself. The receiving server checks SPF, DKIM and DMARC on arrival and writes its
// results into the message: Authentication-Results (RFC 8601) and, when it forwards, an ARC set (ARC-Authentication-
// Results, RFC 8617). Cloudflare Email Routing writes them as authserv-id mx.cloudflare.net (developers.cloudflare.com/
// email-routing). Purser never looks anything up in DNS itself: it reads what the receiving server wrote.
//
// Only a trusted server's result counts as a pass, and its place says whose it is, never its number (24 Dec 2026): each
// server writes its fields on top, so the topmost result is the receiving server's and any below it may be the sender's,
// also one with a higher ARC instance (i=). It counts only when its authserv-id is a trusted one (Cloudflare's, and those
// PURSER_MAIL_AUTHSERV names). A result of any other server, or none at all, is "none". Where the topmost ARC result and
// the topmost Authentication-Results are both a trusted server's and differ, the worse one counts.
//
// SPF and DKIM pass for whatever domain the sender owns. A mail is shown to come from its From line only when DMARC
// passed (the receiving server's own comparison), or, for a domain without DMARC, when SPF and DKIM passed and one of them
// for the From line's own domain (alignedDomains below). Anything unclear is a fail, which a person looks at.
//
// The verdict is a signal for the payables checker (src/ap/inbox.ts, finding sender_unverified), never a decision: a
// message that fails holds its invoice for a person, who checks with the supplier on a number on file; one that passes is
// checked as every invoice is (a pass lowers no other check). The cloud's Worker reads the same functions
// (cloud/src/mailAuth.ts). Not verified against live mail yet (no live invoice mail is on record): the header names and the
// authserv-id are from Cloudflare's documentation and RFC 8601 / RFC 8617. Test money only.

import { FREE_MAIL } from "../compliance/freeMail.js";

/** Cloudflare Email Routing's authserv-id in the results it writes. */
export const TRUSTED_AUTHSERV = "mx.cloudflare.net";

export interface SenderAuth {
  /** pass: DMARC passed, or SPF and DKIM both passed, one of them for the From line's own domain, where the domain publishes no DMARC policy. fail: anything else a trusted server said. none: no trusted server said anything. */
  verdict: "pass" | "fail" | "none";
  spf: string | null;
  dkim: string | null;
  dmarc: string | null;
  /** The server whose result this is (a trusted one), or null. */
  by: string | null;
  /** Why SPF, DKIM or DMARC passed and the mail still did not: a few fixed words, never the mail's. */
  why?: string;
}

/**
 * The message's header fields in order, top first, each unfolded (RFC 5322 2.2.3); the body is never read. Anyone may
 * write 256 kB of them, and this runs for every company's mail (24 Dec 2026, security review), so it is one pass from left
 * to right and no pattern: one of these took 0.3 s for 16 kB of spaces, and its time grew with their square.
 */
export function headersOf(raw: Uint8Array, most = 256 * 1024): { name: string; value: string }[] {
  const text = new TextDecoder("latin1").decode(raw.subarray(0, most));
  const out: { name: string; value: string }[] = [];
  const blank = (i: number): boolean => text[i] === " " || text[i] === "\t";
  for (let at = 0, next: number; at < text.length; at = next) {
    const lf = text.indexOf("\n", at);
    next = lf < 0 ? text.length : lf + 1;
    const end = lf < 0 ? text.length : lf > at && text[lf - 1] === "\r" ? lf - 1 : lf;
    // The empty line after the last field: the body begins.
    if (end === at && at > 0) break;
    if (blank(at) && out.length) { out[out.length - 1]!.value += ` ${text.slice(at, end).trim()}`; continue; }
    // A name is of visible characters without a colon; blanks may stand on either side of the colon.
    let i = at;
    while (i < end && text[i]! > " " && text[i]! <= "~" && text[i] !== ":") i++;
    const name = text.slice(at, i);
    while (i < end && blank(i)) i++;
    if (!name || i >= end || text[i] !== ":") continue;
    do i++; while (i < end && blank(i));
    const value = text.slice(i, end);
    // A line with a bare carriage return in it is no field.
    if (!value.includes("\r")) out.push({ name: name.toLowerCase(), value });
  }
  return out;
}

/**
 * A field without its comments, and a quoted text only as far as it can be part of an address (a sender chooses the name
 * before the @ of his own address, and a server repeats it in quotes). Null when it cannot be told where one ends: a
 * quote inside a comment, or one left open.
 */
function plainField(value: string): string | null {
  let out = "", quoted = "", depth = 0, inQuote = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (inQuote) {
      if (c === "\\") quoted += value[++i] ?? "";
      else if (c === '"') { inQuote = false; if (/^[A-Za-z0-9.@_-]*$/.test(quoted)) out += quoted; } else quoted += c;
    } else if (depth) {
      if (c === "\\") i++;
      else if (c === '"') return null;
      else if (c === "(") depth++;
      else if (c === ")" && --depth === 0) out += " ";
    } else if (c === '"') { inQuote = true; quoted = ""; } else if (c === "(") depth = 1;
    else {
      // All up to the next quote or comment at once.
      const rest = value.slice(i).search(/["(]/), to = rest < 0 ? value.length : i + rest;
      out += value.slice(i, to);
      i = to - 1;
    }
  }
  return inQuote || depth ? null : out;
}

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
/** The domain of an address, of "@domain" or of a bare domain; null when it is not plainly one. */
function domainOf(s: string | undefined): string | null {
  const d = (s ?? "").replace(/^<|>$/g, "").split("@").at(-1)!.toLowerCase().replace(/\.$/, "");
  return DOMAIN.test(d) ? d : null;
}

/** The longest From line that is read: one address and its name are far shorter, also with the name encoded and folded. */
const MOST_FROM = 2_000;
/**
 * The one address a From line names, as it stands there; null when it names none, or more than one, or is longer than
 * MOST_FROM: whoever writes it chooses its length, so no pattern sees a longer one, and none here looks at the rest of the
 * line again for each character (one that did needed 0.3 s for 16,000 commas).
 */
function oneAddress(value: string): string | null {
  const line = value.length > MOST_FROM ? null : plainField(value);
  if (line === null) return null;
  const m = /^([^<>]*)<([^<>\s,;]*@[^<>@\s,;]+)>\s*$/.exec(line);
  if (m) return m[1]!.includes(",") && m[1]!.includes("@") ? null : m[2]!;
  return /^[^\s@,;<>]*@[^\s@,;<>]+$/.test(line.trim()) ? line.trim() : null;
}
/** The domain of the From line: exactly one From field with exactly one address, else null. */
function fromDomain(hs: readonly { name: string; value: string }[]): string | null {
  const froms = hs.filter((h) => h.name === "from");
  return froms.length === 1 ? domainOf(oneAddress(froms[0]!.value) ?? undefined) : null;
}
/** A From line's address in lower case, to compare one mail's sender with another's; null when it is not plainly one. */
export function addressOf(fromLine: string): string | null {
  const a = oneAddress(fromLine)?.toLowerCase() ?? "";
  return /^[a-z0-9._%+'=-]{1,64}@[^@]+$/.test(a) && domainOf(a) ? a : null;
}
/** The address in the message's one From line (it proves nothing: read it only beside a passing verdict). */
export function fromAddressOf(raw: Uint8Array): string | null {
  const froms = headersOf(raw).filter((h) => h.name === "from");
  return froms.length === 1 ? addressOf(froms[0]!.value) : null;
}

/** One encoded word of a name (RFC 2047) as the words it stands for; null when it cannot be read. */
function encodedWord(set: string, how: string, text: string): string | null {
  try {
    const raw = how.toLowerCase() === "b" ? atob(text) : text.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
    return new TextDecoder(set.split("*")[0]!, { fatal: true }).decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
  } catch { return null; }
}

/**
 * The address a mail is kept under, to know its sender by again (1 Jan 2027): read from the whole From line, the very line the
 * sender check judged, before anything of it is cut off for show. "" where the line is not plainly one address: the name
 * beside it is the sender's to choose, so one that holds another address, or cannot be read, makes it nobody's. So do a
 * comment, a group, a second address, a second From line and a line past MOST_FROM. The name may repeat the address itself.
 */
export function senderAddressOf(raw: Uint8Array): string {
  const froms = headersOf(raw).filter((h) => h.name === "from"), line = froms.length === 1 ? froms[0]!.value : "", address = addressOf(line);
  if (!address) return "";
  // What stands outside quotes: the address itself has to, and a comment, a group or a list shows there.
  const quoted: string[] = [], bare = line.replace(/"((?:[^"\\]|\\.)*)"/g, (_m, q: string) => { quoted.push(q.replace(/\\(.)/g, "$1")); return " "; });
  const at = bare.toLowerCase().lastIndexOf(address);
  if (at < 0 || /[():;,]/.test(bare)) return "";
  let read = true;
  const says = [...quoted, bare.slice(0, at).replace(/<$/, "")].map((name) => {
    // The header's bytes were read one by one: a name sent as it is stands in UTF-8.
    let n = name;
    try { n = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(name, (c) => c.charCodeAt(0))); } catch { /* in no set that is named: as it was read */ }
    n = n.replace(/=\?([^?\s]{1,40})\?([bq])\?([^?\s]*)\?=/gi, (_m, set: string, how: string, text: string) => { const w = encodedWord(set, how, text); if (w === null) read = false; return w ?? ""; });
    return n.normalize("NFKC").trim().toLowerCase();
  });
  return read && says.every((n) => n === address || !/[@<>]/.test(n)) ? address : "";
}
/** The address of a document's mail as the ledger keeps it. One from before it was kept is read from the line, unless that was cut at its most and may have lost the address itself. */
export const keptSender = (k: { address: string | null; line: string | null }): string => k.address ?? (k.line && k.line.length !== KEPT_LINE ? addressOf(k.line) ?? "" : "");
/** How much of a From line is kept to show. */
export const KEPT_LINE = 200;

/** Names under which others register their own (a hosting company's, a second level sold as a suffix): never one owner's domain. */
const SHARED = new Set(["amazonaws.com", "appspot.com", "asso.fr", "azurewebsites.net", "blogspot.com", "br.com", "business.site", "cloudapp.net", "cloudfront.net", "cn.com", "de.com", "duckdns.org", "eu.com", "eu.org", "firebaseapp.com", "fly.dev",
  "gappssmtp.com", "gb.net", "github.io", "gitlab.io", "gouv.fr", "gr.com", "herokuapp.com", "hubspotemail.net", "jpn.com", "mailgun.org", "myshopify.com", "netlify.app", "ngrok.io", "onmicrosoft.com", "onrender.com", "pages.dev", "police.uk", "ru.com",
  "sa.com", "se.net", "sendgrid.net", "sharepoint.com", "square.site", "uk.com", "uk.net", "us.com", "vercel.app", "web.app", "webflow.io", "weebly.com", "wixsite.com", "wordpress.com", "workers.dev", "za.com"]);
/**
 * Whether a name may be one owner's, so that a name under it is the same owner's. The public suffix list itself is not
 * carried here: a short second level under a country (co.uk, com.au, or.at, gov.pl) is taken for a suffix, also where it
 * is a company's (abc.nl), because an unsure answer only makes a person look.
 */
const oneOwner = (d: string): boolean => !SHARED.has(d) && !/^(?:[a-z0-9-]{1,4}|info|name|store|commune)\.[a-z]{2}$/.test(d);
/** Second levels under a country that registries sell names below: co.uk, com.au, or.at. */
const SECOND_LEVEL = /^(?:ac|asn|asso|co|com|edu|firm|gen|go|gob|gouv|gov|gv|id|ind|info|ltd|me|mil|ne|net|nhs|nom|or|org|plc|police|priv|sch|web)\.[a-z]{2}$/;
/**
 * The part of a domain that one owner most likely holds, to count mail by who sends it and never to trust it: the last two
 * labels, or three under a name that others register below. Two owners under a suffix not known here count as one.
 */
export function ownedDomain(domain: string): string {
  const labels = domain.split("."), two = labels.slice(-2).join(".");
  return SHARED.has(two) || SECOND_LEVEL.test(two) ? labels.slice(-3).join(".") : two;
}
/**
 * DMARC's relaxed alignment, on the careful side: the same domain, or one a subdomain of the other where the upper one is
 * one owner's. Two different subdomains of one company do not count as aligned: that needs the public suffix list.
 */
export function alignedDomains(a: string, b: string): boolean {
  if (a === b) return true;
  const [upper, lower] = a.length < b.length ? [a, b] : [b, a];
  return lower.endsWith(`.${upper}`) && oneOwner(upper);
}

interface Method { name: string; result: string; text: string }
/** One result field: whose it is, and the methods in it, each read only where a result begins (RFC 8601 2.2). */
interface ResultField { arc: boolean; by: string; methods: Method[] | null }
function readField(h: { name: string; value: string }): ResultField {
  const arc = h.name.startsWith("arc-"), text = plainField(h.value);
  const parts = (text ?? h.value).split(";").map((p) => p.trim());
  if (arc) parts.shift();
  const methods = parts.flatMap((p) => { const m = p && /^(spf|dkim|dmarc)\s*(?:\/\s*\d+\s*)?=\s*([a-z]+)/i.exec(p); return m ? [{ name: m[1]!.toLowerCase(), result: m[2]!.toLowerCase(), text: p }] : []; });
  // A server writes its name in one piece, bare or in quotes: one put together from pieces around quotes is nobody's.
  const by = (parts[0] ?? "").split(/\s/)[0]!.toLowerCase();
  return { arc, by: h.value.toLowerCase().includes(by) ? by : "", methods: text === null ? null : methods };
}
/** The properties read of a result: each pattern made once, since a sender can write tens of thousands of results. */
const PROPS = { "smtp.mailfrom": /\ssmtp\.mailfrom\s*=\s*(\S*)/gi, "header.from": /\sheader\.from\s*=\s*(\S*)/gi, "header.d": /\sheader\.d\s*=\s*(\S*)/gi, "header.i": /\sheader\.i\s*=\s*(\S*)/gi } as const;
/** A property of a result (header.d, smtp.mailfrom): its domain; null when it is not there, or there twice. */
function propDomain(m: Method, ...props: (keyof typeof PROPS)[]): string | null {
  for (const p of props) {
    const all = [...m.text.matchAll(PROPS[p])];
    if (all.length) return all.length === 1 ? domainOf(all[0]![1]) : null;
  }
  return null;
}

/** One result field for a reader that judges it otherwise (./exchangeSays.ts): `by` is the server it names, `named` whether it names one at all. */
export function fieldMethods(h: { name: string; value: string }): { by: string; named: boolean; methods: { name: string; result: string; text: string }[] | null } {
  const f = readField(h), first = (plainField(h.value) ?? "").trim().split(/[\s;]/)[0]!;
  return { by: f.by.includes("=") ? "" : f.by, named: !first.includes("="), methods: f.methods };
}
/** Whether a DMARC result names exactly this domain in header.from, once. */
export const alignedOnce = (m: { name: string; result: string; text: string }, domain: string): boolean => propDomain(m, "header.from") === domain;

/** The topmost result field of the message, and the topmost of the other kind (ARC or plain). */
function topResults(hs: readonly { name: string; value: string }[]): { top: ResultField; other: ResultField | null; broken: boolean } | null {
  const all = hs.filter((h) => h.name === "arc-authentication-results" || h.name === "authentication-results");
  if (!all.length) return null;
  const top = readField(all[0]!), other = all.find((h) => h.name !== all[0]!.name);
  // RFC 8617: instances 1, 2, 3 ... each once, the newest on top, 50 at most. A chain that is not so, or is full (no
  // server could add its own), was not written by the server that received this mail.
  const chain = all.filter((h) => h.name.startsWith("arc-")).map((h) => Number(/^\s*i\s*=\s*(\d{1,4})\s*;/i.exec(h.value)?.[1] ?? 0));
  return { top, other: other ? readField(other) : null, broken: top.arc && (chain.length >= 50 || chain.some((i, k) => i !== chain.length - k)) };
}

/** What one field's results add up to for this From line. */
function judge(f: ResultField, from: string | null): SenderAuth {
  const of = (name: string): Method[] => (f.methods ?? []).filter((m) => m.name === name);
  // SPF of the envelope's sender where it is said; the server's greeting (smtp.helo) says nothing about who wrote.
  const named = of("spf").filter((m) => /\ssmtp\.mailfrom\s*=/i.test(m.text)), spfs = named.length ? named : of("spf"), dkims = of("dkim"), dmarcs = of("dmarc");
  const best = (ms: Method[]): string | null => (ms.some((m) => m.result === "pass") ? "pass" : ms[0]?.result ?? null);
  // DMARC is said once; said twice, the worse one counts.
  const dmarc = (dmarcs.find((m) => FAILED.has(m.result)) ?? dmarcs.find((m) => m.result !== "pass") ?? dmarcs[0])?.result ?? null;
  const said = { spf: best(spfs), dkim: best(dkims), dmarc, by: f.by };
  const ok = (m: Method, ...props: (keyof typeof PROPS)[]): boolean => { const d = propDomain(m, ...props); return d !== null && from !== null && alignedDomains(d, from); };
  const pass = dmarc === "pass" || ((dmarc === null || dmarc === "none") && said.spf === "pass" && said.dkim === "pass");
  const why = f.methods === null ? "the result could not be read"
    : !pass ? null
      : from === null ? "not one From line with one address"
        : dmarc === "pass" ? (dmarcs.every((m) => !/\sheader\.from\s*=/i.test(m.text) || ok(m, "header.from")) ? null : "not for the From line's domain")
          : spfs.filter((m) => m.result === "pass").every((m) => ok(m, "smtp.mailfrom")) || dkims.some((m) => m.result === "pass" && ok(m, "header.d", "header.i")) ? null : "not for the From line's domain";
  return { verdict: pass && !why ? "pass" : "fail", ...said, ...(why ? { why } : {}) };
}

/** Said where what passed may speak for the mailbox in between alone (onlyHandedOn). */
export const HANDED_ON = "handed on by a mailbox at the sender's own mail service";
/** One mail service under several names: a mailbox at one of them is handed on, and signed for, by the same servers. */
const SERVICE_OF: readonly (readonly [string, RegExp])[] = [
  ["microsoft", /^(?:outlook|hotmail|live|msn|passport|windowslive)\.[a-z]{2,3}(?:\.[a-z]{2})?$/], ["google", /^(?:gmail|googlemail)\.com$/], ["apple", /^(?:icloud|me|mac)\.com$/],
  ["yahoo", /^(?:(?:yahoo|ymail|rocketmail|aol)\.[a-z]{2,3}(?:\.[a-z]{2})?)$/], ["proton", /^(?:proton\.me|protonmail\.com|protonmail\.ch|pm\.me)$/], ["gmx", /^(?:gmx\.[a-z]{2,3}|web\.de|mail\.com)$/],
  ["kpn", /^(?:kpnmail|kpnplanet|hetnet|planet|telfort|xs4all)\.nl$/], ["ziggo", /^(?:ziggo|home|upcmail|casema|chello|quicknet|multiweb)\.nl$/], ["yandex", /^(?:yandex\.[a-z]{2,3}|ya\.ru)$/],
];
const serviceOf = (domain: string): string | null => SERVICE_OF.find(([, r]) => r.test(domain))?.[0] ?? (FREE_MAIL.has(domain) ? domain : null);
/** A mailbox as its service reads it: "+" parts are the same one, and so are a Gmail address's dots. */
function mailboxOf(address: string): { box: string; domain: string } | null {
  const a = address.replace(/^<|>$/g, "").toLowerCase(), at = a.lastIndexOf("@"), domain = domainOf(a);
  if (at < 1 || !domain) return null;
  const local = a.slice(0, at).split("+")[0]!;
  return { box: serviceOf(domain) === "google" ? local.replace(/\./g, "") : local, domain };
}
/** Fields in which the mailbox that handed a mail on names itself. A sender can write them too: then his mail waits for a person. */
const HANDED_BY = new Set(["resent-from", "resent-sender", "x-forwarded-for", "x-forwarded-to", "delivered-to", "x-original-to"]);

/**
 * Whether what passed may only speak for a mailbox that handed the mail on, and not for who wrote it (1 Jan 2027, the strict reader).
 * Such a mailbox puts itself on the envelope (Microsoft's +SRS=, Gmail's +caf_=, or plainly its own address), and its servers may
 * sign what they send. Where it is at the From line's own domain or mail service, SPF, the signature and so DMARC pass for a
 * forged original just as for an honest one. Nothing of that service's tells the two apart, so it is not shown.
 *
 * A supplier with a domain of his own is not touched: the mailbox's envelope is at another domain, and his own signature speaks for
 * him. A mail straight from a mailbox at a service for everybody has that very mailbox on its envelope. At an owned domain
 * another address there is usual (bounces): then the envelope alone is not enough, and his signature is asked for.
 */
function onlyHandedOn(hs: readonly { name: string; value: string }[], fields: readonly ResultField[]): boolean {
  const froms = hs.filter((h) => h.name === "from"), from = mailboxOf((froms.length === 1 ? oneAddress(froms[0]!.value) : null) ?? "");
  if (!from) return true;
  const service = serviceOf(from.domain), theirs = (d: string): boolean => alignedDomains(d, from.domain) || (service !== null && serviceOf(d) === service);
  const other = (m: { box: string; domain: string }): boolean => theirs(m.domain) && (m.box !== from.box || !(m.domain === from.domain || service !== null));
  const said = fields.flatMap((f) => (f.methods ?? []).flatMap((m) => (m.name === "spf" ? [...m.text.matchAll(PROPS["smtp.mailfrom"])].map((x) => x[1]!.replace(/^<|>$/g, "")) : [])));
  let handed = false, unsigned = false;
  for (const e of said) {
    const d = domainOf(e), marked = /\+(?:srs|caf_)=/i.test(e) || /^srs[01][=+-]/i.test(e);
    handed ||= marked;
    if (!d || !theirs(d)) continue;
    const m = mailboxOf(e);
    if (marked || (service !== null && (!m || other(m)))) return true;
    if (!m || other(m)) unsigned = true;
  }
  // Nobody said whose mailbox it came from, and anybody has one there.
  if (!said.length && service !== null) return true;
  // The mailbox before the last one: it was at the sender's service, and its signature may be all that is left.
  for (const h of hs) if (HANDED_BY.has(h.name)) for (const word of h.value.slice(0, MOST_FROM).split(/[\s<>,;"]+/)) { const m = word.includes("@") ? mailboxOf(word) : null; if (m && other(m)) return true; }
  if (!unsigned) return false;
  const signed = (fields[0]!.methods ?? []).some((m) => m.name === "dkim" && m.result === "pass" && alignedDomains(propDomain(m, "header.d", "header.i") ?? "", from.domain));
  return handed || !signed;
}

/** The receiving server's result (the topmost), judged; `trusted` says whether that server is one of `ok`. Null: no result at all. */
function received(raw: Uint8Array, ok: ReadonlySet<string>): { auth: SenderAuth; trusted: boolean } | null {
  const hs = headersOf(raw), r = topResults(hs);
  if (!r) return null;
  const from = fromDomain(hs), auth = judge(r.top, from), trusted = ok.has(r.top.by);
  // The other kind's topmost, when a trusted server is named on it and it failed: the worse of the two. A forged one only adds care.
  const second = r.other && ok.has(r.other.by) && (r.other.methods === null || r.other.methods.length > 0) ? judge(r.other, from) : null;
  if (second?.verdict === "fail" && (!trusted || auth.verdict === "pass")) return { auth: second, trusted: true };
  if (trusted && auth.verdict === "pass" && r.broken) return { auth: { ...auth, verdict: "fail", why: "the chain of results is not whole" }, trusted };
  if (trusted && auth.verdict === "pass" && onlyHandedOn(hs, [r.top, ...(r.other && ok.has(r.other.by) ? [r.other] : [])])) return { auth: { ...auth, verdict: "fail", why: HANDED_ON }, trusted };
  return { auth, trusted };
}

/** A trusted server's SPF, DKIM and DMARC results for this raw message, and what they add up to. */
export function senderAuthOf(raw: Uint8Array, trusted: string | readonly string[] = TRUSTED_AUTHSERV): SenderAuth {
  const none: SenderAuth = { verdict: "none", spf: null, dkim: null, dmarc: null, by: null };
  const ok = new Set((typeof trusted === "string" ? [trusted] : trusted).map((s) => s.toLowerCase()));
  const r = received(raw, ok);
  return r?.trusted ? r.auth : none;
}

/**
 * The address on the envelope (the server that passed the mail on names itself there), when a trusted server says that this
 * server may send for it (SPF); "@domain" where only the domain is said. Null otherwise. It shows who handed the mail on,
 * a mailbox that forwards for one, and never who wrote it.
 */
export function envelopeShown(raw: Uint8Array, trusted: string = TRUSTED_AUTHSERV): string | null {
  const r = topResults(headersOf(raw));
  if (!r || r.broken || r.top.by !== trusted) return null;
  const spf = [r.top, ...(r.other?.by === trusted ? [r.other] : [])].map((f) => (f.methods ?? []).filter((m) => m.name === "spf"));
  // Cloudflare says SPF twice, as its own documentation shows: once for the server's greeting (smtp.helo), which names no
  // mailbox, and once for the envelope. Only the second is about who handed the mail on; a result that names neither is unsure.
  for (const s of spf) for (let i = s.length - 1; i >= 0; i--) if (/\ssmtp\.helo\s*=/i.test(s[i]!.text) && !/\ssmtp\.mailfrom\s*=/i.test(s[i]!.text)) s.splice(i, 1);
  if (!spf[0]!.length) return null;
  let at = "";
  for (const m of spf.flat()) {
    const said = m.result === "pass" && propDomain(m, "smtp.mailfrom") ? /\ssmtp\.mailfrom\s*=\s*(\S*)/i.exec(m.text)![1]!.replace(/^<|>$/g, "").toLowerCase() : "";
    // Each says the same address, or it is not told.
    if (!said || (at && said !== at)) return null;
    at = said;
  }
  return at.split("@").length > 2 ? null : at.includes("@") ? at : `@${at}`;
}

/** The verdict in a few words, as the invoice's document keeps it and its finding says: "fail (spf=fail, dkim=none, dmarc=fail)". */
export function senderAuthWords(a: SenderAuth): string {
  if (a.verdict === "none") return "none (no SPF, DKIM or DMARC result from Cloudflare Email Routing)";
  return `${a.verdict} (spf=${a.spf ?? "none"}, dkim=${a.dkim ?? "none"}, dmarc=${a.dmarc ?? "none"}${a.why ? `; ${a.why}` : ""})`;
}

/** How the runner's intake reads a mail's results: which receiving servers it trusts, and whether a mail without one's result is held. */
export interface MailAuthOptions { trusted: readonly string[]; required: boolean }

/**
 * The options from the environment: Cloudflare Email Routing's server always, plus the receiving servers the company
 * names in PURSER_MAIL_AUTHSERV (comma separated authserv-ids, e.g. its own MTA, or mx.google.com for a Gmail mailbox);
 * PURSER_MAIL_AUTH=required holds every invoice mail without a trusted server's result, as Purser Cloud does.
 */
export function mailAuthOptions(env: Record<string, string | undefined> = process.env): MailAuthOptions {
  const named = (env.PURSER_MAIL_AUTHSERV ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z0-9.-]{1,253}$/.test(s));
  return { trusted: [...new Set([TRUSTED_AUTHSERV, ...named])], required: env.PURSER_MAIL_AUTH === "required" };
}

/** Results that say the sender could not be shown: a fail of any of the three only ever adds care. */
const FAILED = new Set(["fail", "softfail", "permerror"]);

/**
 * What the intake records on the document (ap_documents.meta_json) for one raw mail, as strings:
 *   mail_auth            the result in words, always;
 *   mail_auth_by, mail_spf, mail_dkim, mail_dmarc, mail_auth_trusted  when the mail carries a result;
 *   sender_auth          only when it is judged (src/ap/inbox.ts senderFinding: anything but a pass holds the invoice):
 *                        a trusted server's result; any server's explicit fail (a fail only adds care, whoever wrote it);
 *                        no trusted result at all when `required`.
 * An untrusted server's pass is kept as written and judged by nothing: it neither holds nor lowers anything.
 */
export function mailAuthRecord(raw: Uint8Array, o: MailAuthOptions): Record<string, string> {
  const r = received(raw, new Set(o.trusted.map((s) => s.toLowerCase())));
  if (!r) {
    const words = "none (no SPF, DKIM or DMARC result in the message)";
    return { mail_auth: words, ...(o.required ? { sender_auth: words } : {}) };
  }
  const { auth: a, trusted } = r;
  const by = (a.by ?? "").slice(0, 120);
  const fields = { mail_auth_by: by, mail_spf: a.spf ?? "none", mail_dkim: a.dkim ?? "none", mail_dmarc: a.dmarc ?? "none", mail_auth_trusted: trusted ? "yes" : "no" };
  const said = `(spf=${fields.mail_spf}, dkim=${fields.mail_dkim}, dmarc=${fields.mail_dmarc})`;
  if (trusted) {
    const words = senderAuthWords(a);
    return { mail_auth: words, ...fields, sender_auth: words };
  }
  const failed = [a.spf, a.dkim, a.dmarc].some((x) => x !== null && FAILED.has(x));
  const words = `${failed ? "fail" : "not judged"} ${said}, reported by ${by}, not a trusted receiving server`;
  return { mail_auth: words, ...fields, ...(failed ? { sender_auth: words } : o.required ? { sender_auth: `none ${said}: no result of a trusted receiving server (reported by ${by})` } : {}) };
}
