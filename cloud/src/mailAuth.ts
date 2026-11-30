// Who sent an inbound invoice e-mail (security review item 6, 30 Nov). Anyone can send mail to a company's Purser
// address, and the From line is whatever the sender typed: an invoice "from" a known supplier proves nothing by itself.
// Cloudflare Email Routing checks SPF, DKIM and DMARC on arrival and writes its results into the message it hands the
// Worker, as an ARC set (ARC-Authentication-Results, authserv-id mx.cloudflare.net; developers.cloudflare.com/email-routing).
//
// Only Cloudflare's own result counts: the ARC-Authentication-Results with the highest instance (i=), which is the newest
// (a sender's forged i=1 in Cloudflare's name sits under Cloudflare's i=2), else the topmost Authentication-Results; and
// only when its authserv-id is Cloudflare's. A result of any other server, or none at all, is "none".
//
// The verdict is a signal for the payables checker (src/ap/inbox.ts, finding sender_unverified), never a decision: a
// message that fails or carries no result holds its invoice for a person, who checks with the supplier on a number on
// file; one that passes is checked as every invoice is. Not verified against live Cloudflare mail yet (no mail domain
// is routed): the header names and authserv-id are from Cloudflare's documentation and RFC 8601 / RFC 8617.

/** Cloudflare Email Routing's authserv-id in the results it writes. */
export const TRUSTED_AUTHSERV = "mx.cloudflare.net";

export interface SenderAuth {
  /** pass: DMARC passed, or SPF and DKIM both passed where the domain publishes no DMARC policy. fail: anything else Cloudflare said. none: Cloudflare said nothing. */
  verdict: "pass" | "fail" | "none";
  spf: string | null;
  dkim: string | null;
  dmarc: string | null;
  /** The server whose result this is (Cloudflare's), or null. */
  by: string | null;
}

/** The message's header fields in order, top first, each unfolded (RFC 5322 2.2.3); the body is never read. */
function headersOf(raw: Uint8Array): { name: string; value: string }[] {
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

/** The authserv-id of a result (its first token, after i=N; for ARC), lower case. */
const servOf = (value: string, arc: boolean): string => (arc ? value.replace(/^\s*i\s*=\s*\d+\s*;/i, "") : value).trim().split(/[;\s]/)[0]!.toLowerCase();
/** A method's result: "pass" if any instance of it passed (several DKIM signatures), else its first result. */
function resultOf(value: string, method: string): string | null {
  const all = [...value.matchAll(new RegExp(`(?:^|[;\\s])${method}\\s*=\\s*([a-z]+)`, "gi"))].map((m) => m[1]!.toLowerCase());
  return all.length ? (all.includes("pass") ? "pass" : all[0]!) : null;
}

/** Cloudflare's SPF, DKIM and DMARC results for this raw message, and what they add up to. */
export function senderAuthOf(raw: Uint8Array, trusted: string = TRUSTED_AUTHSERV): SenderAuth {
  const none: SenderAuth = { verdict: "none", spf: null, dkim: null, dmarc: null, by: null };
  const hs = headersOf(raw);
  const arcs = hs.filter((h) => h.name === "arc-authentication-results").map((h) => ({ i: Number(/^\s*i\s*=\s*(\d+)/i.exec(h.value)?.[1] ?? 0), value: h.value }));
  const newest = arcs.sort((a, b) => b.i - a.i)[0];
  const top = hs.find((h) => h.name === "authentication-results");
  const chosen = newest && servOf(newest.value, true) === trusted.toLowerCase() ? newest.value
    : !newest && top && servOf(top.value, false) === trusted.toLowerCase() ? top.value : null;
  if (!chosen) return none;
  const spf = resultOf(chosen, "spf"), dkim = resultOf(chosen, "dkim"), dmarc = resultOf(chosen, "dmarc");
  const pass = dmarc === "pass" || ((dmarc === null || dmarc === "none") && spf === "pass" && dkim === "pass");
  return { verdict: pass ? "pass" : "fail", spf, dkim, dmarc, by: trusted };
}

/** The verdict in a few words, as the invoice's document keeps it and its finding says: "fail (spf=fail, dkim=none, dmarc=fail)". */
export function senderAuthWords(a: SenderAuth): string {
  if (a.verdict === "none") return "none (no SPF, DKIM or DMARC result from Cloudflare Email Routing)";
  return `${a.verdict} (spf=${a.spf ?? "none"}, dkim=${a.dkim ?? "none"}, dmarc=${a.dmarc ?? "none"})`;
}
