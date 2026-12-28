// Does a page where a person signs carry a script that Purser did not write? (24 Dec 2026)
//
//   npx tsx scripts/signing-pages-check.ts
//
// Cloudflare's automatic Web Analytics setup writes its own script (static.cloudflareinsights.com) into pages on their
// way to a browser: not in this repository, not in the Worker's answer, and only when the request looks like a browser's.
// /privacy says it is on no page where a person signs. This asks each of those pages as a browser does and fails when the
// script is there, or when a page could not be read: an answer nobody saw is not a pass. It reads and changes nothing.
// Since 27 December 2026 a page is marked no-transform (src/lib/pageAsMade.ts), which keeps it out whatever the switch says; the
// switch itself is the owner's: Cloudflare, Web Analytics, Manage site, "Disable".
import { pathToFileURL } from "node:url";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { LOGIN_URL } from "../src/ui/more.js";

/** The pages where a person signs or checks a signature, and Home, where the demo of it is. */
export const SIGNING_PAGES: readonly string[] = [LOGIN_URL, `${SITE_URL}/pilot`, `${SITE_URL}/try/full`, `${SITE_URL}/verify`, `${SITE_URL}/home`];
/** A plain fetch is not given the script, so a check without this name passes when it should not. */
export const BROWSER = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const FOREIGN = /cloudflareinsights|\/cdn-cgi\/(?:rum|scripts?|challenge-platform)/i;

export interface PageResult { url: string; ok: boolean; why: string }
export type Get = (url: string, init: RequestInit) => Promise<Response>;

export async function checkSigningPages(get: Get, urls: readonly string[] = SIGNING_PAGES): Promise<PageResult[]> {
  const out: PageResult[] = [];
  for (const url of urls) {
    try {
      const r = await get(url, { headers: { "user-agent": BROWSER, accept: "text/html,application/xhtml+xml" }, signal: AbortSignal.timeout(20_000) });
      const html = await r.text(), found = FOREIGN.exec(html)?.[0];
      out.push(r.status !== 200 || !/<html/i.test(html) ? { url, ok: false, why: `not read: status ${r.status}` }
        : found ? { url, ok: false, why: `a script from Cloudflare is in the page (${found})` } : { url, ok: true, why: "no script from Cloudflare" });
    } catch (e) {
      out.push({ url, ok: false, why: `not read: ${e instanceof Error ? e.name : "error"}` });
    }
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void checkSigningPages(fetch).then((rows) => {
    for (const r of rows) console.log(`${r.ok ? "ok  " : "FAIL"}  ${r.url}  ${r.why}`);
    process.exitCode = rows.every((r) => r.ok) ? 0 : 1;
  });
}
