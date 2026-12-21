// Home's live demo (src/redesign/homeDemo.ts, 21 Dec 2026): a page where someone signs with a passkey loads only this
// site's own scripts, opens nothing before the visitor presses the button, keeps the CFO's viewer key to itself, and
// says only what the engine and the records show. The full flow in a real browser: test/browser/support/homeDemo.ts.
import { describe, expect, it } from "vitest";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import { TRY_ALONE_LIMIT } from "../src/config/policy.js";
import { tryRedirect } from "../src/lib/tryRedirect.js";
import { buildPages } from "../src/relay/assets.js";
import { builtOnRows } from "../src/redesign/builtOnRows.js";
import { CFO_FORWARD_JS, homePage } from "../src/redesign/home.js";
import { DEMO_COPY, DEMO_INVOICES, DEMO_JS, DEMO_LIMIT, SIGNED } from "../src/redesign/homeDemo.js";
import { redTeamRun } from "../src/redesign/redTeamRecord.js";
import { vic3Run } from "../src/redesign/vic3Run.js";
import { MOTION_JS } from "../src/ui/sealMotion.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { NOT_COUNTED, signsWithPasskey } from "../worker/src/webAnalytics.js";

const BASE = "https://purseragent.com", TOKEN = "ab".repeat(16), pages = buildPages() as unknown as Pages;
const get = async (path: string) => { const r = pageResponse(new Request(`${BASE}${path}`), pages, { webAnalyticsToken: TOKEN })!; return { status: r.status, csp: r.headers.get("content-security-policy") ?? "", html: await r.text() }; };
const home = await get("/home"), text = home.html.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const scripts = (html: string) => [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]!);

describe("a page where someone signs loads no third party's script", () => {
  it.each(["/", "/home"])("%s: its own scripts only, even with web analytics on", async (path) => {
    const p = await get(path); expect(p.status).toBe(200); expect(NOT_COUNTED.has(path)).toBe(true); expect(signsWithPasskey(p.html)).toBe(true);
    for (const s of scripts(p.html)) expect(s).toMatch(/^\/assets\/[a-z-]+\.js\?v=[0-9a-f]{12}$/);
    expect(p.html).not.toContain("cloudflareinsights"); expect(p.csp).not.toMatch(/cloudflareinsights|https?:|\*|unsafe|strict-dynamic/);
    expect(/connect-src ([^;]+)/.exec(p.csp)![1]).toBe("'self'"); expect(p.csp).toContain("require-trusted-types-for 'script'");
  });
  it("so does every other page of the site that asks for a passkey", async () => {
    let n = 0;
    for (const [name, html] of Object.entries(pages as unknown as Record<string, unknown>)) {
      if (typeof html !== "string" || !/^<!doctype html/i.test(html) || !signsWithPasskey(html)) continue;
      n++; for (const s of scripts(html)) expect(s, name).not.toMatch(/^(https?:)?\/\//); expect(html, name).not.toContain("cloudflareinsights");
    }
    expect(n).toBeGreaterThan(0);
  });
});

describe("the demo asks before it does anything", () => {
  it("hands the CFO's own link on before any other line of the page runs", () => {
    const js = /<script>([\s\S]*?)<\/script>/.exec(home.html)![1]!, at = js.indexOf(CFO_FORWARD_JS.trim()); expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThan(js.search(/\bfetch\(|sendBeacon\(/)); expect(/\blocation\.|\bhistory\b|document\.URL/.test(MOTION_JS)).toBe(false);
  });
  it("reaches the engine through one function, started by the button alone, and never reads a viewer or runner key", () => {
    expect(DEMO_JS.match(/\bfetch\(/g)).toHaveLength(1); expect(DEMO_JS).not.toMatch(/view=|runner=|innerHTML|insertAdjacentHTML/);
    expect(DEMO_JS.match(/\bbegin\b/g)!.length).toBe(2); expect(DEMO_JS).not.toMatch(/\bbegin\(\);/);
  });
  it("shows the engine's own samples, under the engine's own limit", () => {
    expect(DEMO_LIMIT.start).toBe(Number(TRY_ALONE_LIMIT.amount));
    for (const i of DEMO_INVOICES) { const row = SAMPLES.find((s) => s.key === i.key)!.row!; expect([i.vendor, i.no, i.cents]).toEqual([row.vendor, row.invoice_no, Math.round(Number(row.amount) * 100)]); }
    expect(SIGNED.cents).toBeGreaterThan(DEMO_LIMIT.start * 100);
  });
  it("says a payment is not signed until it is", () => { expect(DEMO_COPY.seal.waiting).toContain("not signed yet"); expect(home.html).toContain(`aria-label="${DEMO_COPY.seal.waiting}"`); });
});

describe("old /try links", () => {
  it.each([["", "/home?from=try"], ["?from=x", "/home?from=try"], ["?e=1", "/home?from=try&e=1"], ["?v=1", "/try/full?v=1"], ["?present=1", "/try/full?present=1"], ["?tour=1&e=2", "/try/full?tour=1&e=2"]])("%s goes to %s", (q, to) => expect(tryRedirect(q)).toBe(to));
  it("never leave the site", () => { for (const q of ["?from=//evil.example", "?v=//evil.example", "?x=https://evil.example/", "?present=%0d%0aSet-Cookie:a"]) expect(tryRedirect(q)).toMatch(/^\/(home|try\/full)\?[^\r\n]*$/); });
});

describe("Home says only what a record shows", () => {
  const r = redTeamRun();
  it("the attacks are the newest run's, each by name, with who has not tested it", () => {
    expect(text).toContain(`${r.run} attacks.`); expect(text).toContain("No outside firm has tested Purser yet."); expect(r.run).toBeGreaterThan(0);
  });
  it("built on, each name with its record, and no name without one", () => {
    const rows = builtOnRows(); expect(rows.map((x) => x.name)).toEqual(["Airwallex", "Alta", "Visa", "Claude"]);
    for (const x of rows) { expect(text).toContain(x.what); expect(`${x.what} ${x.proof} ${x.award}`).not.toMatch(/partner|endors|certif/i); }
    expect(builtOnRows(undefined, null).map((x) => x.name)).not.toContain("Visa"); expect(vic3Run()).not.toBeNull();
  });
  it("makes no claim it would have to take back", () => { expect(text).not.toMatch(/quantum[- ]proof|EU[- ]only|\bcertified\b|unhackable|bank[- ]grade/i); expect(text).toMatch(/test money only/i); });
  it("carries no company form or registration number", () => { expect(home.html).not.toMatch(/\bKvK\b|eenmanszaak|sole proprietor/i); });
  it("leads agents to their page from the footer", () => { expect(/<footer[\s\S]*<\/footer>/.exec(homePage())![0]).toMatch(/<a [^>]*href="[^"]*for-agents"[^>]*>For AI agents<\/a>/); });
});

describe("Home as Markdown, for agents", () => {
  const md = (pages as unknown as { markdown: Record<string, string> }).markdown["/home"]!;
  it("is short, whole and says who can run the demo", () => {
    expect(md.length).toBeLessThan(10_000); expect((md.match(/\*\*/g) ?? []).length % 2).toBe(0); expect(md).toContain("a person with a passkey"); expect(md).toMatch(/^# /m);
  });
  it("names what it is built on and how each country is paid, in readable lines", () => {
    for (const x of builtOnRows()) expect(md).toContain(x.name); expect(md).toMatch(/\*\*Euros by SEPA\*\*: .*Austria/);
    for (const m of md.matchAll(/\[([^\]]*)\]\(/g)) expect(m[1]!.length).toBeLessThan(80);
  });
});
