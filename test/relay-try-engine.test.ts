import { createHash } from "node:crypto";
// The hands-on demo on the site's own address (worker/src/tryEngine.ts): with the TRY_ENGINE service binding, the site
// passes /try and exactly the paths its page calls to purser-try, the request unchanged; everything else stays the
// site's (/try/sign and under it above all), and without the binding the site answers as before.
import { readFileSync } from "node:fs";
import { LOGO_FILES } from "../cloud/src/try/logos.gen.js";
import { AIRWALLEX_LOGO_DATA_URL } from "../cloud/src/awxLogo.gen.js";
import { AIRWALLEX_LOGO_PATH } from "../src/ui/builtOn.js";
import { LOGOS } from "../src/servers/dashboard.js";
import { describe, expect, it } from "vitest";
import { pilotPage } from "../cloud/src/try/pilotFivePage.js";
import { parseLegalEntity } from "../src/lib/legalEntity.js";
import { isTryEngineRequest, tryEngineResponse, TRY_ENGINE_PATHS, withLegalFooter, type TryEngine } from "../worker/src/tryEngine.js";
import { tryPage } from "../cloud/src/tryPage.js";
import { INTER_WOFF2_SHA256 } from "../cloud/src/font.gen.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { isTrySignPath } from "../worker/src/trySign.js";
import { X402_PATH } from "../worker/src/x402.js";
import { METAL_INSPECTOR_PATH } from "../worker/src/metalInspector.js";
import { stripJsonComments } from "./support/wranglerConfig.js";

const SITE = "https://kit11.max-31b.workers.dev";
const req = (method: string, path: string) => new Request(`${SITE}${path}`, { method, ...(method === "POST" ? { body: "{}", headers: { origin: SITE, "content-type": "application/json" } } : {}) });

/** Every request the demo's page makes, with a sample id where the path has one. */
const PAGE_CALLS: [string, string][] = [
  ["GET", "/try/full"], ["HEAD", "/try/full"], // 21 Dec 2026: /try itself leads to Home's demo
  ["POST", "/v1/try/start"], ["POST", "/v1/try/session"],
  ["GET", "/v1/engine"], ["GET", "/v1/engine/events?after=0&limit=200"], ["GET", "/v1/engine/samples"], ["POST", "/v1/engine/samples/clean"],
  ["GET", "/v1/engine/suppliers"], ["POST", "/v1/engine/compose"], ["GET", "/v1/engine/invoices"], ["POST", "/v1/engine/invoices/AP-0001/pay"], ["POST", "/v1/engine/invoices/AP-0001/clear"], ["POST", "/v1/engine/invoices/AP-0001/reject"],
  ["GET", "/v1/engine/proposals/P-0001"], ["GET", "/v1/engine/proposals/P-0001/terms"], ["POST", "/v1/engine/proposals/P-0001/approve"],
  ["POST", "/v1/engine/proposals/P-0001/pay"], ["POST", "/v1/engine/proposals/P-0001/retry"], ["POST", "/v1/engine/passkey/start"],
  ["POST", "/v1/engine/passkey/finish"],
  // 21 Dec 2026: the approval's post-quantum half (cloud/src/pqHybridUi.ts): its binding, its wrapped seed, the worker that signs.
  ["POST", "/v1/engine/passkey/pq/start"], ["POST", "/v1/engine/passkey/pq/finish"], ["GET", "/v1/engine/passkey/pq/wraps"], ["GET", "/assets/pq-approval-worker.mjs"],
  ["GET", "/v1/engine/vault"], ["GET", "/v1/engine/vault/file?path=a.pdf"], ["GET", "/v1/engine/export"], ["GET", "/v1/engine/export.pdf"],
  ["GET", "/v1/payments?cursor=x"], ["GET", "/v1/transactions"], ["GET", "/v1/ledger/entries"],
  // 12 Dec 2026: agent to agent (cloud/src/try/agentsDemo.ts), in the visitor's own test company.
  ["GET", "/v1/try/agents"], ["POST", "/v1/try/agents/passport/draft"], ["POST", "/v1/try/agents/passport"], ["POST", "/v1/try/agents/pay"], ["POST", "/v1/try/agents/pay/again"],
  ["POST", `/v1/try/agents/asks/ask_${"0".repeat(32)}/approve`],
  // 13 Dec 2026: the second approver in another browser session (its invite, its own screen's calls) and the CFO-alone rule.
  ["POST", `/v1/try/agents/asks/ask_${"0".repeat(32)}/invite`], ["POST", "/v1/try/agents/rule"], ["POST", "/v1/try/second/open"], ["POST", "/v1/try/second/approve"],
  // 15 Nov: /try/negotiate, linked from /try's finish, its route, and the start's bot check it may need.
  ["GET", "/try/negotiate"], ["HEAD", "/try/negotiate"], ["POST", "/v1/try/negotiate"], ["POST", "/v1/try/challenge"], ["GET", "/v1/try/negotiate/recorded?why=limit"], ["POST", "/v1/try/negotiate/agreed"],
  // 21 Dec 2026: the pilot in 5 minutes (cloud/src/try/pilotFive.ts): its page, a shared report, its routes and the
  // upload of the visitor's own invoices (the gate lets only a trial company's session upload).
  ["GET", "/pilot"], ["HEAD", "/pilot"], ["GET", `/pilot/r/${"a".repeat(32)}.1800000000.${"B".repeat(43)}`], ["GET", "/v1/pilot/state"],
  ["POST", "/v1/pilot/start"], ["POST", "/v1/pilot/reader"], ["POST", "/v1/pilot/standin"], ["POST", "/v1/pilot/share"], ["POST", "/v1/pilot/delete"], ["POST", "/v1/engine/documents"],
  ["POST", "/v1/engine/passkey/pq/start"], ["POST", "/v1/engine/passkey/pq/finish"], ["GET", "/v1/engine/passkey/pq/wraps"], ["GET", "/assets/pq-approval-worker.mjs?v=abc"],
];

/** The site's own: never passed on, bound or not. */
const SITE_OWN: [string, string][] = [
  ["GET", "/"], ["GET", "/home"], ["GET", "/proof"], ["GET", "/runs"], ["GET", "/try/"], ["GET", "/try"], ["POST", "/try"], ["POST", "/try/full"], ["POST", "/v1/engine/passkey/pq/remove"], ["GET", "/try/sign"], ["GET", "/try/sign/x"], ["GET", "/try/verify"],
  ["POST", "/api/try-sign/sign"], ["POST", "/api/try-sign/passkey"], ["POST", "/api/try"], ["GET", "/api/state"], ["POST", "/hooks/airwallex"], ["GET", "/health"], ["GET", "/health/live"],
  ["GET", "/go"], ["POST", X402_PATH], ["GET", METAL_INSPECTOR_PATH], ["GET", "/assets/inter.woff2"], ["GET", "/assets/approve.js"], ["GET", "/favicon.ico"],
  // The cloud's other routes: not the demo page's, so not on the site's address.
  ["GET", "/v1/me"], ["POST", "/v1/admin/tenants"], ["POST", "/v1/try/admin"], ["GET", "/v1/try/ops"], ["POST", "/v1/engine/sync"],
  // The trial's sign-in is the site's own (worker/src/pilotSignin.ts), and so are /pilot's neighbours.
  ["GET", "/api/pilot-signin"], ["GET", "/auth/pilot/google/start"], ["GET", "/auth/pilot/google/callback"], ["GET", "/pilot/"], ["GET", "/pilot-scope"], ["GET", "/pilot.json"], ["POST", "/pilot"], ["GET", "/pilot/r/short"],
  ["GET", "/v1/openapi.json"], ["GET", "/v1/engine/proposals/P-0001/terms/x"], ["GET", "/v1/engine/invoices/AP-0001/pay"], ["DELETE", "/v1/engine"],
];

describe("the paths the site passes to purser-try", () => {
  it("are every call of the demo's page, and nothing else", () => {
    for (const [m, p] of PAGE_CALLS) expect(isTryEngineRequest(m, new URL(p, SITE).pathname), `${m} ${p}`).toBe(true);
    for (const [m, p] of SITE_OWN) expect(isTryEngineRequest(m, p), `${m} ${p}`).toBe(false);
    // An explicit list, each pattern anchored at both ends: no catch-all.
    for (const [, re] of TRY_ENGINE_PATHS) expect(re.source).toMatch(/^\^.*\$$/);
  });

  it("follows the page: every path it names is in the list above (a new call fails here until it is passed on)", () => {
    const html = tryPage("n", { origin: "https://x.test", rpId: "x.test" });
    const named = [...new Set([...html.matchAll(/['"`(](\/(?:v1|try|assets)\/?[A-Za-z0-9_./-]*)/g)].map((m) => m[1]!))].sort();
    expect(named).toEqual([
      "/assets/mona-sans.woff2", "/assets/pq-approval-worker.mjs", "/try/negotiate", "/v1/engine", "/v1/engine/compose", "/v1/engine/events", "/v1/engine/export", "/v1/engine/export.pdf", "/v1/engine/invoices", "/v1/engine/invoices/",
      "/v1/engine/passkey/finish", "/v1/engine/passkey/pq/finish", "/v1/engine/passkey/pq/start", "/v1/engine/passkey/pq/wraps", "/v1/engine/passkey/start", "/v1/engine/proposals/", "/v1/engine/samples", "/v1/engine/samples/", "/v1/engine/suppliers",
      "/v1/engine/vault", "/v1/engine/vault/file", "/v1/ledger/entries", "/v1/payments", "/v1/transactions", "/v1/try/agents", "/v1/try/agents/asks/", "/v1/try/agents/passport", "/v1/try/agents/passport/draft", "/v1/try/agents/pay", "/v1/try/agents/pay/again", "/v1/try/agents/rule", "/v1/try/negotiate", "/v1/try/negotiate/agreed", "/v1/try/negotiate/recorded", "/v1/try/second/approve", "/v1/try/second/open", "/v1/try/session", "/v1/try/start",
    ]);
    // The start's partner logos (14 Nov) are the site's own files too, the same bytes purser-try serves (logos.gen.ts).
    // The header's Airwallex badge (17 Nov) is the site's own file as well, the same bytes purser-try serves (awxLogo.gen.ts).
    for (const p of named.filter((x) => x.startsWith("/assets/logo-"))) {
      expect(isTryEngineRequest("GET", p), p).toBe(false);
      const ours = p === AIRWALLEX_LOGO_PATH ? Buffer.from(AIRWALLEX_LOGO_DATA_URL.slice(AIRWALLEX_LOGO_DATA_URL.indexOf(",") + 1), "base64") : Buffer.from(LOGO_FILES[p]!.b64, "base64");
      const site = LOGOS[p.slice("/assets/".length)]!.body;
      expect(ours.equals(site), p).toBe(true);
    }
    for (const p of named) if (!p.endsWith("/") && !p.startsWith("/assets/") && p !== "/try") expect(PAGE_CALLS.some(([, c]) => new URL(c, SITE).pathname === p), p).toBe(true);
  });

  it("leaves /try/sign and everything under it to the site", () => {
    for (const p of ["/try/sign", "/api/try-sign", "/api/try-sign/sign"]) {
      expect(isTryEngineRequest("GET", p)).toBe(false);
      expect(isTryEngineRequest("POST", p)).toBe(false);
    }
    for (const [m, p] of PAGE_CALLS) expect(isTrySignPath(new URL(p, SITE).pathname), `${m} ${p}`).toBe(false);
  });

  it("collides with none of the site's pages (21 Dec 2026: /try is the site's own redirect); the page's font is the site's own file, the same bytes", () => {
    const pages = { csp: {}, images: {}, font: "", try: "the site's /try", client: "", css: "" } as unknown as Pages;
    const hits = PAGE_CALLS.filter(([m, p]) => pageResponse(req(m, p), pages) !== null).map(([m, p]) => `${m} ${p}`);
    expect(hits).toEqual([]);
    expect(INTER_WOFF2_SHA256).toBe(createHash("sha256").update(readFileSync(new URL("../src/ui/inter.woff2", import.meta.url))).digest("hex"));
  });
});

describe("tryEngineResponse", () => {
  /** A stand-in for the service binding: records what it was handed. */
  const standIn = () => {
    const seen: Request[] = [];
    const engine: TryEngine = { fetch: async (r) => { seen.push(r); return new Response(`purser-try ${new URL(r.url).pathname}`, { status: 200 }); } };
    return { engine, seen };
  };

  it("passes the request itself, unchanged (URL, method, headers, body), and answers with purser-try's response", async () => {
    const { engine, seen } = standIn();
    const r = req("POST", "/v1/engine/passkey/start");
    const res = await tryEngineResponse(r, engine)!;
    expect(seen).toEqual([r]);
    expect(seen[0]).toBe(r);
    expect(seen[0]!.url).toBe(`${SITE}/v1/engine/passkey/start`);
    expect(seen[0]!.headers.get("origin")).toBe(SITE);
    expect(await res.text()).toBe("purser-try /v1/engine/passkey/start");
    expect(await (await tryEngineResponse(req("GET", "/try/full"), engine)!).text()).toBe("purser-try /try/full");
  });

  it("is null for the site's own paths, and for every path without the binding (the site answers as today)", () => {
    const { engine, seen } = standIn();
    for (const [m, p] of SITE_OWN) expect(tryEngineResponse(req(m, p), engine), `${m} ${p}`).toBeNull();
    for (const [m, p] of PAGE_CALLS) expect(tryEngineResponse(req(m, p), undefined), `${m} ${p}`).toBeNull();
    expect(seen).toEqual([]);
  });

  it("fills who runs Purser and the terms' links in the footer of the trial's page, and leaves every other answer as it came", async () => {
    const setting = (JSON.parse(stripJsonComments(readFileSync(new URL("../worker/wrangler.jsonc", import.meta.url), "utf8"))) as { vars: { PURSER_LEGAL_ENTITY: string } }).vars.PURSER_LEGAL_ENTITY;
    const entity = parseLegalEntity(setting), html = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-length": "5" };
    for (const lang of ["en", "nl"] as const) {
      const made = pilotPage("n", { rpId: "purseragent.com", open: true }, lang);
      expect(made).not.toContain(entity!.kvk);
      const res = await withLegalFooter(new Response(made, { headers: html }), entity), said = await res.text();
      expect(said).toContain(entity!.kvk);
      expect(said).toContain('href="/terms"');
      expect([res.status, res.headers.get("cache-control"), res.headers.get("content-length")]).toEqual([200, "no-store", null]);
      expect(await (await withLegalFooter(new Response(made, { headers: html }), null)).text()).toBe(made);
    }
    for (const same of [Response.json({ a: "<!--purser:legal:footer--><!--/purser:legal:footer-->" }), new Response(null, { status: 304, headers: html })]) expect(await withLegalFooter(same, entity)).toBe(same);
    expect(readFileSync(new URL("../worker/src/index.ts", import.meta.url), "utf8")).toContain("return withLegalFooter(await tryEngine, parseLegalEntity(env.PURSER_LEGAL_ENTITY))");
  });

  it("is wired into the Worker after /go and before the pages, with the binding in wrangler.jsonc naming purser-try", () => {
    const index = readFileSync(new URL("../worker/src/index.ts", import.meta.url), "utf8");
    expect(index).toMatch(/TRY_ENGINE\?: Fetcher;/);
    expect(index).toMatch(/tryEngineResponse\(req, env\.TRY_ENGINE\)/);
    expect(index.indexOf("goResponse(req")).toBeLessThan(index.indexOf("tryEngineResponse(req"));
    expect(index.indexOf("tryEngineResponse(req")).toBeLessThan(index.indexOf("pageResponse(req"));
    const strip = (s: string) => JSON.parse(stripJsonComments(s)) as { name: string; services?: { binding: string; service: string }[] };
    const relay = strip(readFileSync(new URL("../worker/wrangler.jsonc", import.meta.url), "utf8"));
    const engine = strip(readFileSync(new URL("../cloud/wrangler.try.jsonc", import.meta.url), "utf8"));
    expect(relay.services).toEqual([{ binding: "TRY_ENGINE", service: engine.name }]);
    expect(engine.name).toBe("purser-try");
  });
});
