// X-PLAN-043, Subresource Integrity everywhere (11 Dec 2026): no page of the site or of Purser Cloud loads a script or a
// stylesheet by address without an integrity hash. Today none loads one by address at all: every script and style is
// inline, under the page's CSP hash or nonce, which pins its exact bytes as SRI would. This test holds that: a page that
// ever adds a <script src> or a stylesheet <link> must carry integrity="sha384-..." with crossorigin, or it fails here.
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { consolePage } from "../cloud/src/console.js";
import { tryPage } from "../cloud/src/tryPage.js";
import { WEB_ANALYTICS_SCRIPT, beaconTag, withWebAnalytics } from "../worker/src/webAnalytics.js";

const site = buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv) as unknown as Record<string, unknown>;
const pages: [string, string][] = [
  ...(Object.entries(site).filter(([, v]) => typeof v === "string" && /<html\b/.test(v)) as [string, string][]),
  ["cloud console", consolePage("n0nce", { origin: "https://x.test", rpId: "x.test", mailDomain: "" })],
  ["cloud /try", tryPage("n0nce", { origin: "https://x.test", rpId: "x.test" })],
];
const byAddress = (html: string) => [...html.matchAll(/<script\b[^>]*\bsrc=[^>]*>|<link\b[^>]*\brel="(?:stylesheet|modulepreload|preload)"[^>]*>/gi)].map((m) => m[0]);

describe("Subresource Integrity everywhere (X-PLAN-043)", () => {
  it("covers every page: the site's and Purser Cloud's console and /try", () => {
    expect(pages.length).toBeGreaterThan(20);
    for (const k of ["home", "security", "business", "proof"]) expect(pages.map(([n]) => n)).toContain(k);
  });

  it("loads no script or stylesheet by address without integrity and crossorigin", () => {
    for (const [name, html] of pages) {
      const bad = byAddress(html).filter((t) => !/\bintegrity="sha(?:256|384|512)-[A-Za-z0-9+/=]+"/.test(t) || !/\bcrossorigin=/.test(t));
      expect({ name, bad }).toEqual({ name, bad: [] });
    }
  });

  // 20 Dec 2026 (the owner): the one exception, never in a built page. Only when the site's Worker has WEB_ANALYTICS_TOKEN
  // does it add Cloudflare Web Analytics' beacon to the public pages (worker/src/webAnalytics.ts, test/web-analytics.test.ts).
  // Cloudflare changes that file in place and publishes no hash, so it cannot carry integrity; each counted page's CSP
  // names its one host instead. Held here so that no other script by address can ride on it.
  it("has one runtime exception: Cloudflare's beacon, added by the Worker only with its token, its host pinned by the CSP", () => {
    const home = site.trust as string; // 21 Dec 2026: a counted page; Home has the signing demo and is never counted (test/web-analytics.test.ts)
    expect(byAddress(home)).toEqual([]);
    const counted = withWebAnalytics(home, "default-src 'none'; script-src 'sha256-x'", "0123456789abcdef0123456789abcdef")!;
    expect(byAddress(counted.html)).toEqual([beaconTag("0123456789abcdef0123456789abcdef").replace("</script>", "")]);
    expect(byAddress(counted.html)[0]).toContain(`src="${WEB_ANALYTICS_SCRIPT}"`);
    expect(counted.csp).toBe("default-src 'none'; connect-src https://cloudflareinsights.com; script-src 'sha256-x' https://static.cloudflareinsights.com");
  });

  it("refuses a tag without integrity: the check itself catches one", () => {
    const html = `<html><head><script src="https://cdn.example/x.js"></script><link rel="stylesheet" href="/a.css"></head></html>`;
    expect(byAddress(html)).toHaveLength(2);
    expect(byAddress(html).filter((t) => !/\bintegrity=/.test(t))).toHaveLength(2);
  });
});
