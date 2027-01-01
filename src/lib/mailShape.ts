// The shape of one real e-mail's header, for the public record of how the mail servers on the way really write it (1 Jan 2027;
// scripts/mail-record.ts): which fields stand where, which server says what of the sender, and whether it names the domain it
// says it for. Everything else of the mail is left out, and what is kept is kept by a list of words that may stay, not by a list of
// what has to go: a word that is not on it becomes a placeholder.
//
//   kept       the fields below, in their order; names of the providers' own servers and signing domains; the words of the
//              standards (RFC 8601, 8617, 7208, 6376) and Microsoft's own
//   replaced   every other domain (d1, d2, ... the same one each time), every mailbox (a1, a2, ...), IP address, date, number, and
//              every signature, hash and id
//   left out   the body, the subject, every address line but the shape of From, and the name of any field that is not below
import { exchangeSays, type ExchangeSays } from "./exchangeSays.js";
import { envelopeShown, fieldMethods, headersOf, senderAuthOf, TRUSTED_AUTHSERV } from "./mailAuth.js";

/** The providers' own names: they say nothing of who wrote or got the mail. Only the part under these stays; what stands before it is a server's number. */
const PROVIDERS = ["mx.cloudflare.net", "mx.google.com", "cloudflare.net", "cloudflare-email.net", "cloudflare-email.com", "protection.outlook.com", "prod.outlook.com", "mx.microsoft.com", "arcselector10001", "microsoft.com", "google.com", "1e100.net", "icloud.com", "apple.com", "me.com"];
/** Of these anybody can have a mailbox, so the domain says nothing of a person; what stands before the @ goes all the same. */
const FOR_ALL = ["outlook.com", "hotmail.com", "live.com", "gmail.com", "googlemail.com", "icloud.com"];
const FIELDS = new Set(["received", "authentication-results", "authentication-results-original", "arc-seal", "arc-message-signature", "arc-authentication-results", "received-spf", "dkim-signature", "return-path", "resent-from", "from", "sender", "reply-to",
  "x-forwarded-to", "x-forwarded-for", "delivered-to", "x-ms-exchange-organization-authas", "x-ms-exchange-crosstenant-authas", "x-ms-exchange-organization-authsource", "x-ms-exchange-forwardingloop", "auto-submitted"]);
const WORDS = new Set(`from by with for id via tls esmtp esmtps esmtpsa smtp https http mapi lmtp local microsoft server cloudflare-email cloudflare unknown
  spf dkim dmarc arc pass fail softfail neutral none temperror permerror policy bestguesspass hardfail action reject quarantine oreject compauth reason signature was verified did not verify body hash key no sender ip is
  smtp.mailfrom smtp.helo smtp.rcpttodomain smtp.remote-ip header.from header.d header.i header.s header.b header.a policy.dmarc policy.arc dis sp pct p oda ltdi dara domain of designates does as permitted records found postmaster
  client-ip envelope-from helo receiver pr c a cv i s d t v q x h b bh l z ed25519-sha256 rsa-sha256 relaxed simple to subject date message-id mime-version content-type x-ms-exchange-senderadcheck in-reply-to references cc
  anonymous internal partner yes auto-forwarded auto-generated version cipher bits tls1_2 tls1_3 tls1.2 tls1.3`.split(/\s+/));

export interface MailShape {
  /** The fields, top first, each as its shape; `other`: how many more stood there, by no name. */ fields: { name: string; shape: string }[]; other: number;
  /** What Purser makes of it. */
  purser: { sender: "pass" | "fail" | "none"; spf: string | null; dkim: string | null; dmarc: string | null; why: string | null; /** Who the envelope shows handed it on. */ envelope: "srs" | "caf" | "mailbox" | "domain" | null; microsoft: ExchangeSays };
  /** What the strict reader asked to be seen on real mail. */
  asked: { /** Cloudflare's own fields, in their order. */ cloudflare: string[]; /** Whether its DMARC result names the From line's domain (header.from). */ dmarc_names_from: boolean | null; /** How many SPF results it writes, and how many of those are for the envelope. */ spf_results: number; spf_for_envelope: number; /** Lines named Authentication-Results in all. */ results_in_all: number };
}

/** One mail's own placeholders: the same domain or mailbox gets the same one everywhere in it. */
function placeholders(): (word: string, inComment?: boolean) => string {
  const seen = new Map<string, string>(), count = { d: 0, a: 0 };
  const as = (kind: "d" | "a", v: string): string => { const k = `${kind} ${v}`; let p = seen.get(k); if (!p) seen.set(k, p = `${kind}${++count[kind]}`); return p; };
  const domain = (d: string): string => {
    if (FOR_ALL.includes(d)) return d;
    const own = PROVIDERS.find((p) => d === p || d.endsWith(`.${p}`));
    return own ? (d === own ? d : `*.${own}`) : `${as("d", d)}.example`;
  };
  const mailbox = (m: string): string => { const w = /^([^+]*)\+(srs|caf_)$/.exec(m); return w ? `${as("a", w[1]!)}+${w[2]!}` : as("a", m); };
  return (raw, inComment = false) => {
    const w = raw.toLowerCase();
    if (WORDS.has(w)) return w;
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(w) || (/^[0-9a-f:]{3,}$/.test(w) && w.includes(":"))) return "IP";
    if (/^\d+$/.test(w)) return inComment || w.length > 2 ? "N" : w;
    const at = w.lastIndexOf("@");
    if (at >= 0) return `${at ? mailbox(w.slice(0, at)) : ""}@${/^[a-z0-9_.-]+\.[a-z][a-z0-9-]+$/.test(w.slice(at + 1)) ? domain(w.slice(at + 1)) : "*"}`;
    return /^(?:[a-z0-9_-]+\.)+[a-z][a-z0-9-]+$/.test(w) ? domain(w) : "*";
  };
}

/** A field's text with every word that may not stay replaced. What stands in quotes is a name, or a server's id: only an id of letters and dots is looked at. */
function shapeOf(name: string, value: string, put: (w: string, inComment?: boolean) => string): string {
  if (name === "from" || name === "sender" || name === "reply-to") {
    const one = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(value)?.[1] ?? (/^\S+@\S+$/.test(value.trim()) ? value.trim() : null);
    return one ? `${/</.test(value) && value.trim().startsWith("<") === false ? "NAME " : ""}<${put(one)}>` : "not one plain address";
  }
  // A signature, a hash and a key's own text run over blanks: the whole tag goes at once.
  const text = value.replace(/(^|;)\s*(b|bh|x-[a-z-]+)\s*=[^;]*/gi, "$1 $2=*").replace(/\b(header\.b)=[^\s;]+/gi, "$1=*").replace(/\+(srs|caf_)=[^@\s]*@/gi, "+$1@").replace(/;\s*[A-Z][a-z]{2}, [^;]*$/, "; DATE").replace(/\bid\s+\S+/gi, "id *");
  // A server writes what it likes in a comment: no number in one stays, however short.
  let depth = 0;
  return text.replace(/"[^"]*"/g, (q) => (/^"[a-z0-9.@_-]+"$/i.test(q) ? `"${put(q.slice(1, -1))}"` : '"*"')).split(/([\s;()<>=,"[\]]+)/).map((w, i) => { if (i % 2) for (const c of w) depth = Math.max(0, depth + (c === "(" ? 1 : c === ")" ? -1 : 0)); const note = depth > 0; return i % 2 || !w ? w.replace(/\s+/g, " ") : /^[^a-z0-9@]+$/i.test(w) ? w.replace(/[^/*:.-]/g, "*") : w.split(/(\/)/).map((x) => (x === "/" ? x : x === "" ? "" : put(x.replace(/[.:]+$/, ""), note))).join(""); }).join("").trim().slice(0, 2_000);
}

export function mailShape(raw: Uint8Array): MailShape {
  const hs = headersOf(raw), put = placeholders(), auth = senderAuthOf(raw), by = envelopeShown(raw);
  const cf = hs.filter((h) => (h.name === "authentication-results" || h.name === "arc-authentication-results") && fieldMethods(h).by === TRUSTED_AUTHSERV), own = hs.find((h) => h.name === "authentication-results"), says = own && fieldMethods(own).by === TRUSTED_AUTHSERV ? fieldMethods(own).methods ?? [] : null;
  const spf = says?.filter((m) => m.name === "spf") ?? [], dmarc = says?.find((m) => m.name === "dmarc");
  return {
    fields: hs.filter((h) => FIELDS.has(h.name)).map((h) => ({ name: h.name, shape: shapeOf(h.name, h.value, put) })), other: hs.filter((h) => !FIELDS.has(h.name)).length,
    purser: { sender: auth.verdict, spf: auth.spf, dkim: auth.dkim, dmarc: auth.dmarc, why: auth.why ?? null, envelope: by === null ? null : /\+srs=/.test(by) ? "srs" : /\+caf_=/.test(by) ? "caf" : by.startsWith("@") ? "domain" : "mailbox", microsoft: exchangeSays(raw, [TRUSTED_AUTHSERV]) },
    asked: { cloudflare: cf.map((h) => h.name), dmarc_names_from: dmarc ? /\sheader\.from\s*=/i.test(dmarc.text) : null, spf_results: spf.length, spf_for_envelope: spf.filter((m) => /\ssmtp\.mailfrom\s*=/i.test(m.text)).length, results_in_all: hs.filter((h) => h.name === "authentication-results").length },
  };
}
