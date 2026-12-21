// A web address a person typed in, before Purser fetches it (the Growth desk's Fit agent, 21 Dec 2026): Purser's
// outbound rules (./outboundPolicy.ts: TLS only, no credentials in a URL, http(s) only) and, because the address comes
// from outside, the server-side request forgery rules on top of them (CWE-918; OWASP SSRF prevention):
//
//   - https on its own port; a typed http:// is asked for as https://;
//   - a public name only: no address literal of any kind (the URL parser has already turned decimal, hexadecimal and
//     octal IPv4 into dotted form), no single-label name, no reserved or internal suffix;
//   - not Purser's own hosts, so the desk never calls itself;
//   - not a social network: LinkedIn's terms forbid automated reading, and a profile is a person, not a company's page
//     (docs/compliance/marketing-outreach.md, Don't 2).
//
// Each redirect is held to the same rules by the caller (src/growth/readPage.ts), hop by hop. A public name that
// resolves to a private address is stopped by the platform: the site's Worker runs with global_fetch_strictly_public
// (worker/wrangler.jsonc), so its fetch only ever goes over the public internet.
import { outboundUrlRefusal } from "./outboundPolicy.js";

const INTERNAL_SUFFIX = /\.(?:localhost|local|internal|intranet|lan|corp|home|private|test|invalid|onion|arpa)$/;
const OWN = /(?:^|\.)(?:purseragent\.com|workers\.dev)$/;
const SOCIAL = /(?:^|\.)(?:linkedin\.com|lnkd\.in|facebook\.com|instagram\.com|x\.com|twitter\.com|tiktok\.com|xing\.com)$/;

export type PublicUrl = { ok: true; url: string; host: string } | { ok: false; why: string };

/** The address as Purser may fetch it (https, no query, no fragment), or why not. */
export function publicPageUrl(raw: string): PublicUrl {
  const typed = raw.trim();
  if (!typed || typed.length > 500 || /\s/.test(typed)) return { ok: false, why: "that is not one web address" };
  const no = (why: string): PublicUrl => ({ ok: false, why });
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(typed) && !/^[a-z0-9.-]+:\d+(?:\/|$)/i.test(typed) ? typed : `https://${typed}`); } catch { return no("that is not a web address"); }
  if (u.protocol === "http:") u.protocol = "https:";
  const rule = outboundUrlRefusal(u);
  if (rule) return no(rule);
  if (u.protocol !== "https:") return no("only a website (https) is read");
  if (u.port) return no("only a website on its ordinary port is read");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[") || /^[\d.]+$/.test(host)) return no("an address made of numbers is not read: give the company's website by name");
  if (!host.includes(".") || INTERNAL_SUFFIX.test(host)) return no("that is not a public website");
  if (OWN.test(host)) return no("that is Purser's own website");
  if (SOCIAL.test(host)) return no("social networks are not read: give the company's own website");
  return { ok: true, url: `https://${host}${u.pathname}`, host: host.replace(/^www\./, "") };
}
