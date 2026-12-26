// Cloudflare Web Analytics on the public site (20 Dec 2026, the owner: how many real people visit; Cloudflare's own
// "unique visitors" counts every address, crawlers included). Manual snippet mode, off unless the Worker variable
// WEB_ANALYTICS_TOKEN holds the site's token: then each public page (src/lib/siteIndex.ts INDEXABLE_PATHS, minus
// NOT_COUNTED below, the pages where a person signs among them) gets Cloudflare's beacon, and that one answer's CSP names its two hosts. Unset, empty or malformed: no
// script and the CSP unchanged, byte for byte. The token is public by design (it is in every counted page); it is set
// as a Worker secret only so that a deploy keeps it (wrangler.jsonc has no keep_vars). It is still checked against its
// shape before it goes into a page, so nothing else can.
//
// What the beacon is (static.cloudflareinsights.com/beacon.min.js, read on 20 Dec 2026, version 2026.10.1): no cookie,
// no localStorage or sessionStorage, no DOM sink (Trusted Types, which most pages require, holds), one POST of the page
// view and its load timings to cloudflareinsights.com/cdn-cgi/rum by sendBeacon. It sends the page's address and the
// referrer with the query, the fragment and any user name or password removed: the CFO's viewer key after "#" on "/"
// never goes (and since 21 Dec 2026 Home carries no beacon at all).
// No Subresource Integrity: Cloudflare changes the file in place and publishes no hash, so its host is what the CSP
// trusts. A page whose policy this cannot extend safely (one with 'strict-dynamic', which makes a browser ignore host
// lists, or with a script-src-elem) or that has no </body> is sent as it was, without the beacon.
// docs/privacy/data-inventory.md and /privacy say this; test/web-analytics.test.ts holds it.

import { isIndexable } from "../../src/lib/siteIndex.js";

/** The beacon's script and the host it reports to: the only two hosts this adds to a page's CSP. */
export const WEB_ANALYTICS_SCRIPT = "https://static.cloudflareinsights.com/beacon.min.js";
export const WEB_ANALYTICS_SCRIPT_HOST = "https://static.cloudflareinsights.com";
export const WEB_ANALYTICS_REPORT_HOST = "https://cloudflareinsights.com";

/** A Web Analytics site token: 32 lowercase hex characters, as the dashboard shows it. */
const TOKEN = /^[0-9a-f]{32}$/;

/**
 * Public pages that never carry the beacon. /verify checks a visitor's own proof bundle in the browser and /pilot-scope
 * drafts a company's pilot terms in it; /rob (24 Dec 2026) checks what a visitor types on a bill; all promise to send nothing (connect-src 'none'), and keep that promise. Home
 * ("/", "/home"), the trial (/pilot) and the full demo (/try/full) are pages where a person signs with a passkey: they
 * load no script from another host, since one that Cloudflare can change in place could change what is signed
 * (21 Dec 2026). Their views are counted by the site itself, the page's name and the day only (worker/src/pilotDesk.ts).
 */
export const NOT_COUNTED: ReadonlySet<string> = new Set(["/verify", "/rob", "/pilot-scope", "/", "/home", "/pilot", "/try/full"]);

/** A page whose script asks for a passkey, whatever its address: the beacon is refused there too (withWebAnalytics). */
export const signsWithPasskey = (html: string): boolean => /navigator\.credentials\b/.test(html);

/** The token from WEB_ANALYTICS_TOKEN when it has a token's shape (trimmed, lowercased), else null: off. */
export function webAnalyticsToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim().toLowerCase();
  return TOKEN.test(t) ? t : null;
}

/** Whether a page view at this path is counted: a public page (and "/" only without a query), not one of NOT_COUNTED. */
export function countsPageView(path: string, search = ""): boolean {
  return isIndexable(path, search) && !NOT_COUNTED.has(path);
}

/** Cloudflare's snippet for a checked token (it is hex only, so it cannot leave the attribute). */
export function beaconTag(token: string): string {
  if (!TOKEN.test(token)) throw new Error("not a Web Analytics token");
  return `<script defer src="${WEB_ANALYTICS_SCRIPT}" data-cf-beacon='{"token":"${token}"}'></script>`;
}

/**
 * The page's CSP with the beacon allowed: its host in script-src, the report host in connect-src. A directive that is
 * missing falls back to default-src, so it is made from default-src's sources plus the host (nothing the page allowed
 * is lost, nothing else is added); with no default-src either, the browser allows it already. Null (do not add the
 * beacon) for a policy whose host list a browser would ignore ('strict-dynamic') or with a script-src-elem to keep.
 */
export function withBeaconCsp(csp: string): string | null {
  const dirs = csp.split(";").map((d) => d.trim()).filter(Boolean).map((d) => d.split(/\s+/));
  const find = (name: string) => dirs.find((d) => d[0]!.toLowerCase() === name);
  if (find("script-src-elem") || find("script-src")?.includes("'strict-dynamic'")) return null;
  const allow = (name: string, host: string) => {
    const own = find(name), fallback = find("default-src");
    if (own) {
      const kept = own.slice(1).filter((s) => s !== "'none'");
      own.splice(1, own.length - 1, ...kept, ...(kept.includes(host) ? [] : [host]));
    } else if (fallback) {
      dirs.splice(dirs.indexOf(fallback) + 1, 0, [name, ...fallback.slice(1).filter((s) => s !== "'none'"), host]);
    }
  };
  allow("script-src", WEB_ANALYTICS_SCRIPT_HOST);
  allow("connect-src", WEB_ANALYTICS_REPORT_HOST);
  return dirs.map((d) => d.join(" ")).join("; ");
}

/** The page with the beacon before its last </body>, and its CSP to match; null when either cannot be done (sent as it was). */
export function withWebAnalytics(html: string, csp: string, token: string): { html: string; csp: string } | null {
  if (!TOKEN.test(token) || signsWithPasskey(html)) return null;
  const at = html.lastIndexOf("</body>");
  const extended = withBeaconCsp(csp);
  if (at < 0 || !extended) return null;
  return { html: `${html.slice(0, at)}${beaconTag(token)}${html.slice(at)}`, csp: extended };
}
