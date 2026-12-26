// Trusted Types on every page Purser serves (P11-007, X-PLAN-042), read from the bytes a browser gets: Purser Cloud's
// pages with the portal's late files, /try and the pilot, and the pages of this machine (dashboard, payables, approvals,
// books, vault, npm run judge); the site's own are walked in test/surface-hardening.test.ts. Each has the directive with
// a list of its own, no raw DOM sink and no inline handler. Then the other headers, on errors, files and refusals too.
// Breaks if a page goes out without them, if a script starts writing HTML, or if Express's own error page is shown.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { INERT_CSP, REPORT_TO, withBaseline } from "../cloud/src/baseHeaders.js";
import { consolePage } from "../cloud/src/console.js";
import { cutPage } from "../cloud/src/parts/page.js";
import { missingFilesPage } from "../appliance/workstation/src/desk.js";
import { parserOnly } from "../src/e2e/setup.js";
import { startJudge } from "../src/cli/judge.js";
import { openDb } from "../src/db/open.js";
import { PREMIERE_CSP } from "../src/film/premiere.js";
import { ledgerApp } from "../src/ledger/serve.js";
import { approvalsApp } from "../src/servers/approvals.js";
import { dashboardApp } from "../src/servers/dashboard.js";
import { payablesApp } from "../src/servers/payables.js";
import { ICON_SET } from "../src/ui/payablesKit.js";
import { ICONS } from "../src/ui/icons.js";
import { isIconHtml, TT_NONE_CSP, withTrustedTypes } from "../src/ui/trustedTypes.js";
import { vaultApp } from "../src/vault/page.js";
import { withSiteBaseline } from "../worker/src/core.js";
import { ORIGIN, testCloud, type TestCloud } from "./support/cloud.js";
import { directive, pageFaults, rawSinks, scriptsOf, writesIcons } from "./support/domSinks.js";

const TT = "default-src 'none'; require-trusted-types-for 'script'; trusted-types default";

describe("what counts as a fault", () => {
  it("finds each raw sink, and lets an icon of the page's own set through", () => {
    for (const [js, name] of [
      ["x.innerHTML = memo", "innerHTML"], ["x.innerHTML=IC[name]+memo;", "innerHTML"], ["x.innerHTML += IC[n];", "innerHTML"], ["x['innerHTML']=m", "innerHTML"], ["x.outerHTML = m", "outerHTML"], ["x.insertAdjacentHTML('beforeend', m)", "insertAdjacentHTML"],
      ["document.write(m)", "document.write"], ["document.writeln(m)", "document.write"], ["eval(m)", "eval"], ["window.f = new Function(m)", "new Function"], ["b.setAttribute('onclick', m)", "setAttribute on…"],
      ["f.setAttribute('srcdoc', m)", "srcdoc"], ["r.createContextualFragment(m)", "createContextualFragment"], ["new DOMParser().parseFromString(m,'text/html')", "DOMParser"], ["setTimeout('go()', 1)", "a string to a timer"], ["d.setHTMLUnsafe(m)", "setHTMLUnsafe"],
    ] as const) expect({ js, sinks: rawSinks(js) }).toEqual({ js, sinks: [name] });
    for (const js of ["s.innerHTML=IC[name]||'';return s", "s.innerHTML = D.icons[name]; return s", "m.innerHTML=SI_MARK[p];", "retrieval(x)", "b.setAttribute('role','status')", "setTimeout(go, 1)", "typeof f === 'function'"]) expect({ js, sinks: rawSinks(js) }).toEqual({ js, sinks: [] });
  });

  it("finds a page without the directive, with an open list, with a handler, or writing icons without the policy", () => {
    expect(pageFaults("<p>x</p>", TT)).toEqual([]);
    expect(pageFaults("<p>x</p>", "default-src 'none'")).toHaveLength(2);
    for (const list of ["*", "default 'allow-duplicates'", ""]) expect(pageFaults("<p>x</p>", `require-trusted-types-for 'script'; trusted-types ${list}`), list).toHaveLength(1);
    expect(pageFaults('<img src="/x" onerror="go()">', TT)).toHaveLength(1);
    expect(pageFaults("<script>s.innerHTML=IC[n];</script>", TT)).toEqual(["writes icons without the default policy"]);
    expect(pageFaults("<script>go()</script>", TT)).toEqual(["names the default policy and never makes it"]);
    expect(pageFaults("<script>go()</script>", `default-src 'none'; ${TT_NONE_CSP}`)).toEqual([]);
    expect(scriptsOf('<script type="application/ld+json">{}</script><script src="/a.js?v=1&amp;w=2"></script><script nonce="n">go()</script>')).toEqual({ inline: ["go()"], src: ["/a.js?v=1&w=2"] });
  });

  it("adds the closed list to a policy that says nothing, and never touches one that does", () => {
    expect(withTrustedTypes("default-src 'none';")).toBe(`default-src 'none'; ${TT_NONE_CSP}`);
    expect(withTrustedTypes(TT)).toBe(TT);
  });
});

describe("Purser Cloud's pages", () => {
  let c: TestCloud;
  beforeAll(() => { c = testCloud({ engine: true, tryIt: { pilotShareKey: "k".repeat(48) } }); });
  afterAll(() => c.close());
  const PAGES = ["/", "/ask", "/ask?embed=1", "/ask?lang=nl", "/try/full", "/try/stage", "/try/negotiate", "/pilot", "/pilot?lang=nl", "/v1/try/ops", "/tools/breach-desk", "/tools/breach-card", "/tools/admin-passkey",
    "/offline", "/pdfview", "/v1/agents/verify", "/connect-ai", "/mcp", "/api", "/approve/AP-1"];

  it("each page: the directive, a list of its own, no raw sink, no handler; every script it loads too", async () => {
    const faults: string[] = [], files = new Set<string>();
    for (const p of PAGES) {
      const r = await c.fetch(`${ORIGIN}${p}`, { headers: { accept: "text/html" } }), html = await r.text();
      expect({ p, status: r.status, type: r.headers.get("content-type") }).toEqual({ p, status: 200, type: "text/html; charset=utf-8" });
      for (const x of pageFaults(html, r.headers.get("content-security-policy") ?? "")) faults.push(`${p}: ${x}`);
      for (const s of scriptsOf(html).src) files.add(s);
    }
    for (const f of [...files, "/sw.js", "/ask/button.js", "/assets/pq-approval-worker.mjs"]) {
      const r = await c.fetch(`${ORIGIN}${f}`);
      expect({ f, status: r.status }).toEqual({ f, status: 200 });
      for (const x of rawSinks(await r.text())) faults.push(`${f}: ${x}`);
    }
    expect(faults).toEqual([]);
  }, 60_000);

  it("the portal's shell and every late file: no raw sink, and the page's policy lets exactly these addresses through", async () => {
    const portal = await cutPage(consolePage("PORTAL-NONCE", { origin: ORIGIN, rpId: "cloud.test", mailDomain: "in.test", engine: true }));
    const scripts = [...portal.files.values()].filter((f) => f.type.startsWith("text/javascript"));
    expect(scripts.length).toBeGreaterThan(4);
    for (const f of scripts) expect({ f: f.path, sinks: rawSinks(String(f.body)) }).toEqual({ f: f.path, sinks: [] });
    // The icons are written there: the scan reads real code, not nothing.
    expect(scripts.some((f) => writesIcons(String(f.body)))).toBe(true);
    const html = await (await c.fetch(`${ORIGIN}/`)).text();
    for (const f of scripts) expect(html).toContain(f.path.replaceAll("/", "\\u002f"));
  }, 60_000);

  it("the PDF frame's one policy is its own name and lets one address through: the worker it made", async () => {
    const r = await c.fetch(`${ORIGIN}/pdfview`), js = scriptsOf(await r.text()).inline[0]!;
    expect(directive(r.headers.get("content-security-policy")!, "trusted-types")).toBe("purser-pdf");
    expect(js.match(/createPolicy\(/g)).toHaveLength(1);
    expect(js).toContain("createPolicy('purser-pdf',{createScriptURL:(u)=>u===made?u:null})");
  });

  it("an answer of any kind has every baseline header; a page never seen before has the directive", async () => {
    for (const p of ["/", "/no/such", "/v1/nowhere", "/try", "/v1/health", "/openapi.json", "/assets/inter.woff2", "/assets/pdfjs.mjs", "/favicon.svg", "/sw.js", "/card/%ZZ", "/pilot/r/gone", "/.well-known/security.txt"]) {
      const h = (await c.fetch(`${ORIGIN}${p}`)).headers;
      for (const k of ["strict-transport-security", "x-content-type-options", "x-frame-options", "referrer-policy", "cross-origin-opener-policy", "permissions-policy", "cross-origin-resource-policy"]) expect({ p, k, has: h.has(k) }).toEqual({ p, k, has: true });
    }
    const page = withBaseline(new Response("<p>x</p>", { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": INERT_CSP } }));
    expect(page.headers.get("content-security-policy")).toBe(`${INERT_CSP}; ${TT_NONE_CSP}; ${REPORT_TO}`);
    expect(withBaseline(new Response("{}", { headers: { "content-type": "application/json" } })).headers.get("content-security-policy")).toBe(INERT_CSP);
  });

  it("another site may load only a picture or a file any origin may read, and an answer's own word wins", () => {
    const corp = (h: Record<string, string>) => withBaseline(new Response("x", { headers: h })).headers.get("cross-origin-resource-policy");
    expect(corp({ "content-type": "application/json" })).toBe("same-origin");
    expect(corp({ "content-type": "application/pdf" })).toBe("same-origin");
    expect(corp({ "content-type": "text/csv", "access-control-allow-origin": "https://claude.ai" })).toBe("same-origin");
    expect(corp({ "content-type": "application/json", "access-control-allow-origin": "*" })).toBe("cross-origin");
    expect(corp({ "content-type": "image/svg+xml" })).toBe("cross-origin");
    expect(corp({ "content-type": "image/png", "cross-origin-resource-policy": "same-site" })).toBe("same-site");
    // A browser checks each step of a load: an icon asked for over http must not stop at its own redirect, which holds nothing.
    for (const add of [withBaseline, withSiteBaseline]) {
      const go = (status: number) => add(new Response(null, { status, headers: { location: "https://purseragent.com/icon.png" } })).headers.get("cross-origin-resource-policy");
      expect([go(301), go(302), go(404)]).toEqual(["cross-origin", "cross-origin", "same-origin"]);
    }
  });
});

describe("the pages on this machine", () => {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "tt-local-"));
  const servers: Server[] = [];
  const listen = async (app: { listen(p: number, h: string): Server }): Promise<string> => {
    const s = app.listen(0, "127.0.0.1");
    servers.push(s);
    await new Promise<void>((r) => s.once("listening", () => r()));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };
  const at: Record<string, string> = {};
  beforeAll(async () => {
    mkdirSync(join(dir, "vault/2026"), { recursive: true });
    writeFileSync(join(dir, "vault/2026/a.json"), "{}");
    at.dashboard = await listen(dashboardApp(openDb(":memory:"), { approvalsUrl: "http://127.0.0.1:4200/" }));
    at.approvals = await listen(approvalsApp(openDb(":memory:"), { approver: "test" }));
    at.books = await listen(ledgerApp(openDb(":memory:")));
    at.vault = await listen(vaultApp(join(dir, "vault")));
    at.payables = await listen(payablesApp(openDb(":memory:"), { inbox: { dir, reader: parserOnly }, rail: null, payeeNames: null, notify: () => undefined }));
    const j = await startJudge(0);
    servers.push(j.server);
    at.judge = j.url;
  }, 120_000);
  afterAll(async () => {
    await Promise.all(servers.map((s) => new Promise<void>((r) => { s.close(() => r()); s.closeAllConnections(); })));
    rmSync(dir, { recursive: true, force: true });
  });

  const PAGES: Record<string, string[]> = {
    dashboard: ["/", "/demo", "/tasks", "/alta", "/visa", "/airwallex", "/airwallex/calls", "/trace", "/runs", "/claude", "/security", "/docs", "/privacy", "/business", "/connections", "/faq", "/status", "/books", "/film", "/live", "/month", "/lab", "/system-health"],
    approvals: ["/"], books: ["/"], vault: ["/browse/"], payables: ["/", "/transactions", "/?lang=nl"], judge: ["/", "/home", "/policy", "/enrol", "/try/full", "/no/such/page", "/metal/report"],
  };

  it("each page: the directive, a list of its own, no raw sink, no handler", async () => {
    const faults: string[] = [];
    for (const [s, paths] of Object.entries(PAGES)) for (const p of paths) {
      const r = await fetch(`${at[s]}${p}`);
      expect({ s, p, type: r.headers.get("content-type") }).toEqual({ s, p, type: "text/html; charset=utf-8" });
      for (const x of pageFaults(await r.text(), r.headers.get("content-security-policy") ?? "")) faults.push(`${s} ${p}: ${x}`);
    }
    expect(faults).toEqual([]);
    expect(pageFaults("", missingFilesPage(["ui/desk.js"]).csp)).toEqual([]);
    expect(pageFaults("", PREMIERE_CSP)).toEqual([]);
  }, 60_000);

  it("the payables pages' icons all pass the policy, so none disappears", () => {
    for (const [name, html] of Object.entries(JSON.parse(ICON_SET(Object.keys(ICONS))) as Record<string, string>)) expect({ name, ok: isIconHtml(html) }).toEqual({ name, ok: true });
  });

  it("every other answer has the baseline: an unknown address, a file, JSON, a body that is not JSON, a refused host", async () => {
    const want = (h: Headers) => [h.get("x-content-type-options"), h.get("referrer-policy"), h.get("x-frame-options"), h.get("cross-origin-opener-policy"), h.get("cross-origin-resource-policy"), /frame-ancestors 'none'|sandbox/.test(h.get("content-security-policy") ?? ""), /camera=\(\)/.test(h.get("permissions-policy") ?? ""), h.get("x-powered-by")];
    const all = ["nosniff", "no-referrer", "DENY", "same-origin", "same-origin", true, true, null];
    const asked: [string, string, number][] = [["dashboard", "/no/such", 404], ["dashboard", "/assets/inter.woff2", 200], ["dashboard", "/api/system-health", 200], ["dashboard", "/approve/x", 400], ["approvals", "/no/such", 404], ["books", "/no/such", 404],
      ["vault", "/file/2026/a.json", 200], ["vault", "/file/../../etc/passwd", 404], ["vault", "/browse/nothing", 404], ["payables", "/no/such", 404], ["payables", "/invoices/AP-9", 404], ["payables", "/api/payables/invoices", 200], ["payables", "/assets/pdfjs.mjs", 200], ["judge", "/assets/inter.woff2", 200]];
    for (const [s, p, status] of asked) {
      const r = await fetch(`${at[s]}${p}`);
      expect({ s, p, status: r.status, h: want(r.headers) }).toEqual({ s, p, status, h: all });
    }
    // Not JSON: express's own error page would drop the headers and show the stack.
    const bad = await fetch(`${at.dashboard}/api/try`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    expect([bad.status, bad.headers.get("content-type"), want(bad.headers)]).toEqual([400, "text/plain; charset=utf-8", all]);
    expect(await bad.text()).not.toMatch(/\n\s+at |node_modules/);
    for (const s of ["dashboard", "approvals", "books", "vault", "payables"]) {
      const h = await new Promise<Headers>((ok, no) => {
        const r = request(`${at[s]}/`, { headers: { host: "evil.example" } }, (res) => { res.resume(); expect(res.statusCode).toBe(403); ok(new Headers(Object.entries(res.headers).map(([k, v]): [string, string] => [k, String(v)]))); });
        r.once("error", no); r.end();
      });
      expect({ s, h: want(h) }).toEqual({ s, h: all });
    }
  }, 60_000);
});
