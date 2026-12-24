// Who sent an inbound invoice e-mail (security review item 6, 30 Nov; on the runner's intake too since v1.7.0). Anyone
// can send mail to a company's payables address, and the From line is whatever the sender typed: an invoice "from" a
// known supplier proves nothing by itself. The receiving server checks SPF, DKIM and DMARC on arrival and writes its
// results into the message: Authentication-Results (RFC 8601) and, when it forwards, an ARC set (ARC-Authentication-
// Results, RFC 8617). Cloudflare Email Routing writes them as authserv-id mx.cloudflare.net (developers.cloudflare.com/
// email-routing). Purser never looks anything up in DNS itself: it reads what the receiving server wrote.
//
// Only a trusted server's result counts as a pass: the ARC-Authentication-Results with the highest instance (i=), which
// is the newest (a sender's forged i=1 in a trusted server's name sits under the server's own i=2), else the topmost
// Authentication-Results; and only when its authserv-id is a trusted one (Cloudflare's, and those PURSER_MAIL_AUTHSERV
// names). A result of any other server, or none at all, is "none".
//
// The verdict is a signal for the payables checker (src/ap/inbox.ts, finding sender_unverified), never a decision: a
// message that fails holds its invoice for a person, who checks with the supplier on a number on file; one that passes is
// checked as every invoice is (a pass lowers no other check). The cloud's Worker reads the same functions
// (cloud/src/mailAuth.ts). Not verified against live mail yet (no mail domain is routed): the header names and the
// authserv-id are from Cloudflare's documentation and RFC 8601 / RFC 8617. Test money only.

/** Cloudflare Email Routing's authserv-id in the results it writes. */
export const TRUSTED_AUTHSERV = "mx.cloudflare.net";

export interface SenderAuth {
  /** pass: DMARC passed, or SPF and DKIM both passed where the domain publishes no DMARC policy. fail: anything else a trusted server said. none: no trusted server said anything. */
  verdict: "pass" | "fail" | "none";
  spf: string | null;
  dkim: string | null;
  dmarc: string | null;
  /** The server whose result this is (a trusted one), or null. */
  by: string | null;
}

/** The message's header fields in order, top first, each unfolded (RFC 5322 2.2.3); the body is never read. */
export function headersOf(raw: Uint8Array): { name: string; value: string }[] {
  const text = new TextDecoder("latin1").decode(raw.subarray(0, 256 * 1024));
  const end = text.search(/\r?\n\r?\n/);
  const head = end < 0 ? text : text.slice(0, end);
  const out: { name: string; value: string }[] = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && out.length) out[out.length - 1]!.value += ` ${line.trim()}`;
    else {
      const m = /^([!-9;-~]+):[ \t]*(.*)$/.exec(line);
      if (m) out.push({ name: m[1]!.toLowerCase(), value: m[2]! });
    }
  }
  return out;
}

/** The longest From line read: a stranger writes it, and nested comments cost their square to take out. */
const MAX_FROM = 2_000;
/**
 * The one address of a From line, lower case, or null when it is not plainly one. The name in quotes and the comments
 * are the writer's own words: '"Ann <ann@firm.example>" <eve@evil.example>' is eve's, whatever the quotes hold (DMARC is
 * judged on eve's domain too). A second address, or a quote or bracket left open, is not guessed at.
 */
export function fromAddress(line: string): string | null {
  if (line.length > MAX_FROM) return null;
  let s = line.replace(/"(?:[^"\\]|\\.)*"/g, " ");
  for (let was = ""; was !== s;) { was = s; s = s.replace(/\((?:[^()\\]|\\.)*\)/g, " "); }
  if (/["()]/.test(s)) return null;
  // Some programs write the address as its own name: the same one twice is still one.
  const twice = /^\s*([^<>\s@,;:]+@[^<>\s@,;:]+)\s*<([^<>\s]+)>\s*$/.exec(s);
  if (twice) return twice[1]!.toLowerCase() === twice[2]!.toLowerCase() ? twice[1]!.toLowerCase() : null;
  const m = /^[^<>@]*<([^<>\s@,;:]+@[^<>\s@,;:]+)>\s*$/.exec(s) ?? /^\s*([^<>\s@,;:]+@[^<>\s@,;:]+)\s*$/.exec(s);
  return m ? m[1]!.toLowerCase() : null;
}

/** The authserv-id of a result (its first token, after i=N; for ARC), lower case. */
const servOf = (value: string, arc: boolean): string => (arc ? value.replace(/^\s*i\s*=\s*\d+\s*;/i, "") : value).trim().split(/[;\s]/)[0]!.toLowerCase();
/** A method's result: "pass" if any instance of it passed (several DKIM signatures), else its first result. */
function resultOf(value: string, method: string): string | null {
  const all = [...value.matchAll(new RegExp(`(?:^|[;\\s])${method}\\s*=\\s*([a-z]+)`, "gi"))].map((m) => m[1]!.toLowerCase());
  return all.length ? (all.includes("pass") ? "pass" : all[0]!) : null;
}

/** The newest result in the message, whoever wrote it: the highest ARC instance, else the topmost Authentication-Results. */
function newestResult(raw: Uint8Array): { value: string; by: string; arc: boolean } | null {
  const hs = headersOf(raw);
  const arcs = hs.filter((h) => h.name === "arc-authentication-results").map((h) => ({ i: Number(/^\s*i\s*=\s*(\d+)/i.exec(h.value)?.[1] ?? 0), value: h.value }));
  const newest = arcs.sort((a, b) => b.i - a.i)[0];
  if (newest) return { value: newest.value, by: servOf(newest.value, true), arc: true };
  const top = hs.find((h) => h.name === "authentication-results");
  return top ? { value: top.value, by: servOf(top.value, false), arc: false } : null;
}

const judge = (value: string, by: string): SenderAuth => {
  const spf = resultOf(value, "spf"), dkim = resultOf(value, "dkim"), dmarc = resultOf(value, "dmarc");
  const pass = dmarc === "pass" || ((dmarc === null || dmarc === "none") && spf === "pass" && dkim === "pass");
  return { verdict: pass ? "pass" : "fail", spf, dkim, dmarc, by };
};

/** A trusted server's SPF, DKIM and DMARC results for this raw message, and what they add up to. */
export function senderAuthOf(raw: Uint8Array, trusted: string | readonly string[] = TRUSTED_AUTHSERV): SenderAuth {
  const none: SenderAuth = { verdict: "none", spf: null, dkim: null, dmarc: null, by: null };
  const ok = new Set((typeof trusted === "string" ? [trusted] : trusted).map((s) => s.toLowerCase()));
  const r = newestResult(raw);
  return r && ok.has(r.by) ? judge(r.value, r.by) : none;
}

/** The verdict in a few words, as the invoice's document keeps it and its finding says: "fail (spf=fail, dkim=none, dmarc=fail)". */
export function senderAuthWords(a: SenderAuth): string {
  if (a.verdict === "none") return "none (no SPF, DKIM or DMARC result from Cloudflare Email Routing)";
  return `${a.verdict} (spf=${a.spf ?? "none"}, dkim=${a.dkim ?? "none"}, dmarc=${a.dmarc ?? "none"})`;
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
  const r = newestResult(raw);
  if (!r) {
    const words = "none (no SPF, DKIM or DMARC result in the message)";
    return { mail_auth: words, ...(o.required ? { sender_auth: words } : {}) };
  }
  const trusted = o.trusted.some((s) => s.toLowerCase() === r.by);
  const a = judge(r.value, r.by);
  const by = r.by.slice(0, 120);
  const fields = { mail_auth_by: by, mail_spf: a.spf ?? "none", mail_dkim: a.dkim ?? "none", mail_dmarc: a.dmarc ?? "none", mail_auth_trusted: trusted ? "yes" : "no" };
  const said = `(spf=${fields.mail_spf}, dkim=${fields.mail_dkim}, dmarc=${fields.mail_dmarc})`;
  if (trusted) {
    const words = `${a.verdict} ${said}`;
    return { mail_auth: words, ...fields, sender_auth: words };
  }
  const failed = [a.spf, a.dkim, a.dmarc].some((x) => x !== null && FAILED.has(x));
  const words = `${failed ? "fail" : "not judged"} ${said}, reported by ${by}, not a trusted receiving server`;
  return { mail_auth: words, ...fields, ...(failed ? { sender_auth: words } : o.required ? { sender_auth: `none ${said}: no result of a trusted receiving server (reported by ${by})` } : {}) };
}
