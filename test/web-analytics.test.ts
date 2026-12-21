// Cloudflare Web Analytics on the public site (worker/src/webAnalytics.ts, 20 Dec 2026): off unless WEB_ANALYTICS_TOKEN
// holds a token's shape, and then only on the counted public pages, each with its own CSP extended by the beacon's two
// hosts and nothing else. Unset, empty or malformed: every answer is byte for byte what it was. Never on the CFO's
// dashboard, the phone pages, /inbox, the owner's tools, the pages that promise to send nothing, or any JSON.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { INDEXABLE_PATHS } from "../src/lib/siteIndex.js";
import { NON_PAGE_CSP, pageResponse, type Pages } from "../worker/src/core.js";
import {
  NOT_COUNTED, WEB_ANALYTICS_REPORT_HOST, WEB_ANALYTICS_SCRIPT, WEB_ANALYTICS_SCRIPT_HOST,
  beaconTag, countsPageView, webAnalyticsToken, withBeaconCsp, withWebAnalytics,
} from "../worker/src/webAnalytics.js";

const BASE = "https://purseragent.com";
const TOKEN = "ab".repeat(16); // a fake, low-entropy token built at run time, so no secret scanner reads it as a key
const pages = buildPages() as unknown as Pages;
const at = (path: string, token?: string | null) => pageResponse(new Request(`${BASE}${path}`), pages, token === undefined ? {} : { webAnalyticsToken: token });
const answer = async (res: Response | null) => res ? { status: res.status, csp: res.headers.get("content-security-policy"), type: res.headers.get("content-type"), body: await res.text() } : null;
const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.split(" ")[0] === name);
/** The paths routed here that are public pages and counted (/try's page is normally Purser Cloud's, via the binding). */
const COUNTED = INDEXABLE_PATHS.filter((p) => !NOT_COUNTED.has(p));
const NOT_PAGES = ["/facts.json", "/proof.json", "/pilot.json", "/.well-known/agent-card.json", "/robots.txt", "/sitemap.xml", "/llms.txt", "/assets/approve.js", "/assets/approve.css", "/.well-known/security.txt"];
const PRIVATE = ["/?dashboard", "/?recorded", "/inbox", "/tools/admin-key", "/approve/P-0001", "/enrol", "/policy", "/month", "/lab", "/film", "/app", "/offline", ...NOT_COUNTED];

describe("the token", () => {
  it("is taken only in a Web Analytics token's shape: 32 hex characters, trimmed and lowercased", () => {
    expect(webAnalyticsToken(TOKEN)).toBe(TOKEN);
    expect(webAnalyticsToken(`  ${TOKEN.toUpperCase()}\n`)).toBe(TOKEN);
    for (const bad of [undefined, null, 42, {}, "", "   ", TOKEN.slice(1), `${TOKEN}0`, `${TOKEN.slice(0, 31)}g`, `${TOKEN.slice(0, 16)} ${TOKEN.slice(16)}`,
      `${TOKEN.slice(0, 28)}'}'>`, `"><script>alert(1)</script>`, `${TOKEN}"`, `${TOKEN.slice(0, 30)}<>`, `'${TOKEN}'`]) {
      expect(webAnalyticsToken(bad), String(bad)).toBeNull();
    }
    expect(() => beaconTag(`${TOKEN.slice(0, 30)}'>`)).toThrow();
    expect(withWebAnalytics("<body></body>", "default-src 'none'", "x'><script>")).toBeNull();
  });

  it("makes Cloudflare's snippet, deferred, the token in its JSON attribute", () => {
    expect(beaconTag(TOKEN)).toBe(`<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${TOKEN}"}'></script>`);
    expect(WEB_ANALYTICS_SCRIPT.startsWith(`${WEB_ANALYTICS_SCRIPT_HOST}/`)).toBe(true);
  });
});

describe("the CSP, extended by the beacon's two hosts only", () => {
  it("adds the script host to script-src and the report host to connect-src, keeping every other source", () => {
    const csp = "default-src 'none'; script-src 'sha256-abc='; style-src 'sha256-def='; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types default";
    expect(withBeaconCsp(csp)).toBe(`default-src 'none'; script-src 'sha256-abc=' ${WEB_ANALYTICS_SCRIPT_HOST}; style-src 'sha256-def='; connect-src 'self' ${WEB_ANALYTICS_REPORT_HOST}; img-src 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types default`);
  });

  it("replaces 'none' rather than sitting beside it, and makes a missing directive from default-src", () => {
    expect(withBeaconCsp("default-src 'none'; style-src 'self'; connect-src 'none'")).toBe(`default-src 'none'; script-src ${WEB_ANALYTICS_SCRIPT_HOST}; style-src 'self'; connect-src ${WEB_ANALYTICS_REPORT_HOST}`);
    // A fallback with sources keeps them: the page loses nothing it was allowed.
    expect(withBeaconCsp("default-src 'self'")).toBe(`default-src 'self'; connect-src 'self' ${WEB_ANALYTICS_REPORT_HOST}; script-src 'self' ${WEB_ANALYTICS_SCRIPT_HOST}`);
    // Already there: not added twice.
    expect(withBeaconCsp(`script-src ${WEB_ANALYTICS_SCRIPT_HOST}; connect-src ${WEB_ANALYTICS_REPORT_HOST}`)).toBe(`script-src ${WEB_ANALYTICS_SCRIPT_HOST}; connect-src ${WEB_ANALYTICS_REPORT_HOST}`);
  });

  it("refuses a policy whose host list a browser would ignore, or one with script-src-elem: the page is sent as it was", () => {
    expect(withBeaconCsp("default-src 'none'; script-src 'nonce-x' 'strict-dynamic'")).toBeNull();
    expect(withBeaconCsp("default-src 'none'; script-src-elem 'self'")).toBeNull();
    expect(withWebAnalytics("<html><body>x</body></html>", "script-src 'strict-dynamic'", TOKEN)).toBeNull();
    expect(withWebAnalytics("<p>no body tag</p>", "default-src 'none'", TOKEN)).toBeNull();
  });
});

describe("unset, empty or malformed: nothing changes", () => {
  it("serves every page, JSON and private path exactly as without the variable", async () => {
    for (const path of [...COUNTED, ...PRIVATE, ...NOT_PAGES]) {
      const before = await answer(at(path));
      for (const token of [null, "", "   ", "not-a-token", `${TOKEN.slice(0, 30)}">`, `${TOKEN}0`]) {
        expect(await answer(at(path, token)), `${path} ${JSON.stringify(token)}`).toEqual(before);
      }
      if (before?.body) expect(before.body, path).not.toContain("cloudflareinsights");
      if (before?.csp) expect(before.csp, path).not.toContain("cloudflareinsights");
    }
  }, 60_000);
});

describe("with a token: the beacon on each counted public page, nowhere else", () => {
  it("counts the public pages only, '/' only without a query, never /verify or /pilot-scope", () => {
    for (const p of COUNTED) expect(countsPageView(p), p).toBe(true);
    expect(countsPageView("/", "?dashboard")).toBe(false);
    for (const p of ["/verify", "/pilot-scope", "/inbox", "/approve/P-0001", "/enrol", "/policy", "/tools/admin-key", "/try/sign", "/api/state", "/facts.json"]) expect(countsPageView(p), p).toBe(false);
  });

  it("adds the snippet once, before </body>, and extends that page's CSP by the two hosts and nothing else", async () => {
    let served = 0;
    for (const path of COUNTED) {
      const plain = await answer(at(path)), with_ = await answer(at(path, TOKEN));
      if (!plain || plain.status !== 200) continue;
      served++;
      expect(with_!.status, path).toBe(200);
      expect(with_!.type, path).toBe("text/html; charset=utf-8");
      expect(with_!.body.split(WEB_ANALYTICS_SCRIPT).length - 1, path).toBe(1);
      expect(with_!.body, path).toContain(`${beaconTag(TOKEN)}</body>`);
      expect(with_!.body.replace(beaconTag(TOKEN), ""), path).toBe(plain.body);
      const csp = with_!.csp!;
      expect(directive(csp, "script-src"), path).toContain(WEB_ANALYTICS_SCRIPT_HOST);
      expect(directive(csp, "connect-src"), path).toContain(WEB_ANALYTICS_REPORT_HOST);
      // Still strict: no inline by keyword, no eval, no wildcard, no host but the two; framing and base still refused.
      expect(csp, path).not.toMatch(/'unsafe-inline'|'unsafe-eval'|\*/);
      const hosts = new Set(csp.match(/https:\/\/[^\s;]+/g));
      for (const h of hosts) expect([WEB_ANALYTICS_SCRIPT_HOST, WEB_ANALYTICS_REPORT_HOST, "https://www.youtube-nocookie.com"], `${path}: ${h}`).toContain(h);
      for (const kept of ["default-src 'none'", "frame-ancestors 'none'", "base-uri 'none'"]) expect(csp, path).toContain(kept);
      // Every directive the page had is still there, each with its own sources first.
      for (const d of plain.csp!.split("; ")) {
        const name = d.split(" ")[0]!, sources = d.split(" ").slice(1).filter((s) => s !== "'none'");
        expect(directive(csp, name)!.split(" ").slice(1, 1 + sources.length), `${path} ${name}`).toEqual(sources);
      }
    }
    expect(served).toBeGreaterThanOrEqual(20);
    // Home's own script and Trusted Types are untouched: its hash still in script-src, the policy still required.
    const home = at("/", TOKEN)!.headers.get("content-security-policy")!;
    expect(home).toContain("require-trusted-types-for 'script'");
    expect(directive(home, "script-src")).toMatch(/^script-src 'sha256-[A-Za-z0-9+/=]+' https:\/\/static\.cloudflareinsights\.com$/);
  }, 60_000);

  it("leaves the CFO's dashboard, the phone pages, /inbox, the owner's tools and the pages that send nothing as they were", async () => {
    for (const path of PRIVATE) {
      const plain = await answer(at(path)), with_ = await answer(at(path, TOKEN));
      expect(with_, path).toEqual(plain);
      if (with_?.body) expect(with_.body, path).not.toContain("cloudflareinsights");
    }
  }, 60_000);

  it("adds nothing to JSON, text, scripts or stylesheets: their CSP stays the non-page one", async () => {
    for (const path of NOT_PAGES) {
      const res = at(path, TOKEN);
      if (!res) continue;
      expect(res.headers.get("content-security-policy"), path).toBe(res.headers.get("content-type")?.startsWith("text/html") ? expect.anything() : NON_PAGE_CSP);
      expect(await res.text(), path).not.toContain("cloudflareinsights");
    }
  });

  it("is read from WEB_ANALYTICS_TOKEN by the Worker for both of its page answers", () => {
    const entry = readFileSync("worker/src/index.ts", "utf8");
    expect(entry).toMatch(/^\s+WEB_ANALYTICS_TOKEN\?: string;$/m);
    // 21 Dec 2026: the legal entity rides in the same options (src/lib/legalEntity.ts).
    expect(entry.match(/pageResponse\(req, [^\n]*webAnalyticsToken: env\.WEB_ANALYTICS_TOKEN \?\? null(?:, legalEntity: env\.PURSER_LEGAL_ENTITY \?\? null, now: new Date\(\))? \}\)/g)).toHaveLength(2);
    expect(entry.match(/pageResponse\(/g)).toHaveLength(2);
  });
});
