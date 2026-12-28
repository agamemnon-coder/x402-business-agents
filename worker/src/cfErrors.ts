// Purser's own pages for Cloudflare's error screens (21 Dec 2026, the owner: "branded pages for Cloudflare's own error
// screens"). In the purseragent.com zone's Error Pages (Rules, Custom error pages), each kind of error is pointed at one
// URL below; Cloudflare fetches that page when it is published, inlines what it loads (these load nothing), keeps the
// copy, and shows it in place of its grey page, with its own box put where the page's token stands. So a 5xx page is
// shown even while this Worker is down. A change here reaches visitors only after the page is published again there.
//
// The tokens each kind requires (Cloudflare's docs, "Error tokens", modified 16 Apr 2026, read 21 Dec 2026):
// ::CLOUDFLARE_ERROR_500S_BOX:: for 5XX errors, ::CLOUDFLARE_ERROR_1000S_BOX:: for 1XXX errors, ::CAPTCHA_BOX:: for the
// interactive and managed challenges (and I'm Under Attack's interstitial), ::IM_UNDER_ATTACK_BOX:: for the
// non-interactive challenge. The block pages (WAF block, IP or country block) require no token; that page carries
// ::RAY_ID:: so a person who is blocked can quote it. Every page shows ::RAY_ID::, which Cloudflare fills in.
// The visitor's address (::CLIENT_IP::) is never shown: it is not ours to print.
//
// Each page is self-contained: no script, no image, no font, no request; the mark is inline SVG; one <style>, which the
// page's CSP on our own host allows by its hash. noindex in the page itself too (Cloudflare serves the body without our
// headers), never in the sitemap (src/lib/siteIndex.ts lists only the public pages), and served on every host the same
// (no workers.dev redirect: worker/src/canonicalHost.ts redirects only the public pages).

import { SITE_URL } from "../../src/ui/siteUrl.js";
import { markSvg } from "../../src/ui/brand/mark.js";
import { TT_NONE_CSP } from "../../src/ui/trustedTypes.js";
import { PAGE_HEADERS } from "./core.js";

/** Where the error pages are served; one path per kind of Cloudflare error page. */
export const CF_ERRORS_PREFIX = "/cf-errors/";

export interface CfErrorPage {
  /** The kind of Cloudflare error page to point at this URL (as the dashboard names it). */
  kind: string;
  /** The token Cloudflare requires on this kind of page; null where it requires none. */
  token: string | null;
  title: string;
  lead: string;
  next: string;
}

/** The Cloudflare tokens that are boxes (each page carries its own and no other). */
export const CF_BOX_TOKENS = ["::CLOUDFLARE_ERROR_500S_BOX::", "::CLOUDFLARE_ERROR_1000S_BOX::", "::CAPTCHA_BOX::", "::IM_UNDER_ATTACK_BOX::"] as const;

export const CF_ERROR_PAGES: Readonly<Record<string, CfErrorPage>> = {
  "5xx": {
    kind: "5XX errors",
    token: "::CLOUDFLARE_ERROR_500S_BOX::",
    title: "Purser is not answering just now",
    lead: "Cloudflare, which sits in front of purseragent.com, asked the site for this page and got an error or no answer in time. Nothing you did caused it.",
    next: "Try again in a minute. The status page shows the site's own checks.",
  },
  "1xxx": {
    kind: "1XXX errors",
    token: "::CLOUDFLARE_ERROR_1000S_BOX::",
    title: "This request could not be routed",
    lead: "Cloudflare, which sits in front of purseragent.com, could not pass this request on to the site. A 1xxx error is a setting on our side (DNS or the zone), not something you did.",
    next: "Try again in a few minutes. If it stays, the status page says whether the site itself is up.",
  },
  block: {
    kind: "WAF block, IP/Country block",
    token: null,
    title: "This request was blocked",
    lead: "The firewall in front of purseragent.com stopped this request because it matched one of the site's security rules: for example many pilot requests from one address in a few seconds, or an address that scanners look for.",
    next: "Wait a minute and try again. If you think the block is wrong, write to pilot@purseragent.com with the Ray ID below.",
  },
  challenge: {
    kind: "Interactive Challenge, Managed Challenge, Country Challenge",
    token: "::CAPTCHA_BOX::",
    title: "A quick check before you go on",
    lead: "Cloudflare, which sits in front of purseragent.com, asks for a short check that a person is at this browser. It keeps automated abuse away from the pilot form.",
    next: "Complete the check below and the page you asked for opens.",
  },
  "under-attack": {
    kind: "Non-Interactive Challenge (JS Challenge)",
    token: "::IM_UNDER_ATTACK_BOX::",
    title: "Checking your browser",
    lead: "Cloudflare, which sits in front of purseragent.com, checks this browser for a few seconds before it passes the request on. You do not need to do anything.",
    next: "The page you asked for opens by itself when the check is done.",
  },
};

const STYLE = [
  ":root{--bg:#ffffff;--text:#0b1220;--muted:#4b5466;--accent:#2469db;--line:#e3e7ef;color-scheme:light dark}",
  "@media (prefers-color-scheme:dark){:root{--bg:#020814;--text:#edf3ff;--muted:#a8b7d4;--accent:#7cc4ff;--line:#1c2a44}}",
  "*{box-sizing:border-box}",
  "body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}",
  "main{max-width:640px;margin:0 auto;padding:48px 16px}",
  "header{display:flex;align-items:center;gap:12px;margin-bottom:32px;font-weight:600;font-size:18px}",
  "header svg{width:36px;height:36px;flex:none}",
  "h1{font-size:26px;line-height:1.25;margin:0 0 12px}",
  "p{margin:0 0 14px}",
  ".muted{color:var(--muted);font-size:14px}",
  ".box{margin:24px 0;padding:16px;border:1px solid var(--line);border-radius:12px;overflow-wrap:anywhere}",
  ".test{border-left:3px solid var(--accent);padding-left:12px}",
  "nav{display:flex;gap:20px;margin-top:28px;padding-top:16px;border-top:1px solid var(--line)}",
  "a{color:var(--accent)}",
].join("");

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** One error page's HTML, the template Cloudflare fills in. */
export function cfErrorHtml(p: CfErrorPage): string {
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    `<title>${esc(p.title)} · Purser</title>`,
    `<style>${STYLE}</style></head><body><main>`,
    `<header>${markSvg().replace("<svg ", '<svg aria-hidden="true" focusable="false" ')}<span>Purser</span></header>`,
    `<h1>${esc(p.title)}</h1>`,
    `<p>${esc(p.lead)}</p>`,
    `<p>${esc(p.next)}</p>`,
    p.token ? `<div class="box">${p.token}</div>` : "",
    '<p class="test">Purser is a demo on test money only: no real payment, account or bank is affected by this page.</p>',
    '<p class="muted">Ray ID: ::RAY_ID::</p>',
    `<nav><a href="${SITE_URL}/">Home</a><a href="${SITE_URL}/status">Status</a></nav>`,
    "</main></body></html>",
  ].join("");
}

/** The CSP once it is known: the words, never the promise of them (cloud/src/oncePerDb.ts). */
let cspKept: string | undefined;
/** The pages' CSP: nothing loads, nothing runs, nothing frames them; the one style allowed by its SHA-256. */
export async function cfErrorCsp(): Promise<string> {
  if (cspKept) return cspKept;
  const b64 = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(STYLE)))));
  return (cspKept = `default-src 'none'; style-src 'sha256-${b64}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; ${TT_NONE_CSP}`);
}

/** GET or HEAD on /cf-errors/<kind>: the page, 200, noindex; null for any other request. */
export async function cfErrorResponse(req: Request): Promise<Response | null> {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const path = new URL(req.url).pathname;
  if (!path.startsWith(CF_ERRORS_PREFIX)) return null;
  const key = path.slice(CF_ERRORS_PREFIX.length);
  const page = Object.hasOwn(CF_ERROR_PAGES, key) ? CF_ERROR_PAGES[key]! : null;
  if (!page) return null;
  return new Response(req.method === "HEAD" ? null : cfErrorHtml(page), { headers: { ...PAGE_HEADERS, "content-security-policy": await cfErrorCsp() } });
}
