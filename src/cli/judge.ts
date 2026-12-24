// npm run judge: the recorded demo and the simulated month, on this computer, with no keys and no network.
// A fresh clone needs only `npm ci` first. It serves:
//   /       Home, as on the hosted relay (with a query, such as ?autonomy, the CFO dashboard's page)
//   /demo   the recorded live run, step by step (docs/demo/story.json)
//   /month  a month in 90 seconds (simulated, seeded)
//   /?autonomy  the main run's CFO dashboard (docs/demo/main-run.json, the run every page plays)
//   /?recorded  the CFO's dashboard at the end of the 30 October run, an earlier recording (docs/demo/snapshot.json)
//   /try    the hands-on demo, as hosted: pick an invoice, the agent pays within its limit, above it you approve with your
//           own passkey, one changed cent is refused, and the proof downloads (./judgeTry.ts: Purser Cloud in this
//           process, code reads the invoice, the simulated bank pays)
//   /tasks  the earlier offline task demo (give an agent a task; code reads it)
// and opens the browser. `--no-open` only serves; `--check` serves, fetches each page once and exits.

import { PILOT_CHALLENGE_PATH, PILOT_FUNNEL_PATH, PILOT_SIGNIN_PATH } from "../business/pilotRequest.js";
import { agentCard } from "../redesign/forAgents.js";
import { mcpCard } from "../redesign/agentDiscovery.js";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import type { Server } from "node:http";
import express from "express";
import { T0_READBACK_PATH } from "../accounting/t0Readback.js";
import { checkWorkerSource, checkXmlSource } from "../check/bundle.js";
import { CHECK_WORKER_PATH, CHECK_XML_PATH, PDFJS_PATH, checkWorkerCsp } from "../check/bundlePaths.js";
import { CHECK_PATHS as INVOICE_CHECK_PATHS } from "../lib/seo.js";
import { servedCheckPage, CONNECTIONS_CSP, CONNECTIONS_PAGE, T0_READBACK_TEXT, PARTNERS_AWX_CSP, PARTNERS_AWX_PAGE, AWX_CALLS_CSP, AWX_CALLS_PAGE, AIRWALLEX_CSP, AIRWALLEX_PAGE, CLAUDE_CSP, CLAUDE_PAGE, HOME_CSP, HOME_PAGE, NOT_FOUND_CSP, NOT_FOUND_PAGE, PROOF_CSP, PROOF_PAGE, VERIFY_BUNDLE_CSP, VERIFY_BUNDLE_PAGE, PROOF_SAMPLE_TEXT, REDIRECTS, TRACE_CSP, TRACE_PAGE, RUNS_CSP, RUNS_PAGE, AGENT_PAGES, AGENT_CSPS, WATCH_CSP, WATCH_PAGE, FILM_WATCH_CSP, FILM_WATCH_PAGE, CSP, DEMO_CSP, FILM_CSP, FONT, LAB_CSP, LIVE_CSP, LOGOS, FILM_STILLS, DOWNLOADS, METAL_CSP, METAL_PAGE, METAL_REPORT, METAL_REPORT_CSP, MONTH_CSP, VISA_CSP, VISA_PAGE, PAGE, TRY_CSP, TRY_PAGE_OFFLINE, demoPage, filmPage, labPage, livePage, monthPage, BOOKS_CSP, BOOKS_PAGE, sendInspector, sendAltaTx, ALTA_TX_ROUTE,  SECURITY_CSP, SECURITY_PAGE, DOCS_CSP, DOCS_PAGE, PRIVACY_CSP, PRIVACY_PAGE, BUSINESS_CSP, BUSINESS_PAGE, ONE_PAGER_CSP, ONE_PAGER_PAGE, PRESS_CSP, PRESS_PAGE, TRUST_CSP, TRUST_PAGE, PILOT_SCOPE_CSP, PILOT_SCOPE_PAGE, FOR_AGENTS_CSP, FOR_AGENTS_PAGE, MOVED, STATUS_OFFLINE_CSP, STATUS_PAGE_OFFLINE, LEGAL_PAGES } from "../servers/dashboard.js";
import { SECURITY_TXT } from "../lib/securityTxt.js";
import { LEGAL_ROUTES } from "../lib/legalEntity.js";
import { homeAddress, isHomeQuery } from "../lib/siteIndex.js";
import { readFileSync } from "node:fs";
import { loadRecord } from "../redesign/run.js";
import { localTryAnswer } from "../try/local.js";
import { METAL_INSPECTOR_PATH } from "../../worker/src/metalInspector.js";
import { AGENT_CARDS_PATH } from "../../worker/src/agentCardsLive.js";
import { offlineAwxLive } from "../relay/awxLiveOffline.js";
import { TRY_FULL_PATH, tryRedirect } from "../lib/tryRedirect.js";
import { PQ_WORKER_PATH } from "../../cloud/src/pqHybridUi.js";
import { offlineTry, type OfflineTry } from "./judgeTry.js";
import { rateLimit } from "express-rate-limit";

export async function startJudge(port: number): Promise<{ server: Server; url: string }> {
  const app = express();
  app.disable("x-powered-by");
  // Bound to 127.0.0.1 only; a cap all the same (CodeQL js/missing-rate-limiting), well above what a judge or the
  // browser checks send: 3,000 requests a minute, one bucket (every caller is this computer).
  app.use(rateLimit({ windowMs: 60_000, limit: 3000, standardHeaders: "draft-8", legacyHeaders: false, keyGenerator: () => "loopback", message: { error: "too many requests; wait a minute" } }));
  // On every answer, as the hosted relay sends them (worker/src/core.ts COMMON_HEADERS): the 404 page, the font, the
  // icons and the downloads too, not only the pages (red team v2: headers-pages, headers-files). A route may add more.
  app.use((_req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Referrer-Policy", "no-referrer"); next(); });
  const page = (csp: string, html: () => string) => (_req: express.Request, res: express.Response) => {
    res.setHeader("Content-Security-Policy", csp);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.type("html").send(html());
  };
  const demo = demoPage();
  const month = monthPage();
  // "/" as the relay answers it (worker/src/core.ts): Home itself, and with a query (?recorded, ?autonomy, ?signin…) the
  // CFO dashboard's page.
  const dashboard = page(CSP, () => PAGE);
  // Home holds the live demo (21 Dec 2026), and its passkey belongs to localhost: opened as 127.0.0.1, Home goes to the
  // same address under localhost, as the full demo does (./judgeTry.ts).
  const homeHere = page(HOME_CSP, () => HOME_PAGE);
  const home = (req: express.Request, res: express.Response) => { if (/^127\.0\.0\.1(:\d{1,5})?$/.test(req.headers.host ?? "")) res.redirect(302, `http://localhost:${req.socket.localPort}${req.originalUrl.replace(/^\/+/, "/")}`); else homeHere(req, res); };
  app.get("/", (req, res) => (isHomeQuery(new URL(req.originalUrl, "http://judge.local").search) ? home : dashboard)(req, res));
  app.get("/home", (req, res) => { res.redirect(301, homeAddress(new URL(req.originalUrl, "http://judge.local").search)); });
  // The free invoice check, which every page's footer links to: its two pages, its worker and the PDF reader, all from this computer.
  for (const lang of ["nl", "en"] as const) { const c = servedCheckPage(lang); app.get(INVOICE_CHECK_PATHS[lang], page(c.csp, () => c.page)); }
  app.get(CHECK_WORKER_PATH, (req, res) => { res.setHeader("Content-Security-Policy", checkWorkerCsp(`${req.protocol}://${req.get("host") ?? "localhost"}`)); res.type("text/javascript").send(checkWorkerSource()); });
  app.get(CHECK_XML_PATH, (_req, res) => { res.type("text/javascript").send(checkXmlSource()); });
  app.get(PDFJS_PATH, (_req, res) => { res.type("text/javascript").send(readFileSync(new URL(import.meta.resolve("unpdf/pdfjs")))); });
  app.get("/watch", page(FILM_WATCH_CSP, () => FILM_WATCH_PAGE));
  app.get("/replay", page(WATCH_CSP, () => WATCH_PAGE));
  app.get("/proof", page(PROOF_CSP, () => PROOF_PAGE));
  app.get("/verify", page(VERIFY_BUNDLE_CSP, () => VERIFY_BUNDLE_PAGE));
  for (const [file, text] of Object.entries(PROOF_SAMPLE_TEXT)) app.get(`/verify/samples/${file}`, (_req, res) => { res.type("json").setHeader("Content-Disposition", `attachment; filename="${file}"`); res.send(text); });
  app.get("/trace", page(TRACE_CSP, () => TRACE_PAGE));
  app.get("/runs", page(RUNS_CSP, () => RUNS_PAGE));
  for (const id of Object.keys(AGENT_PAGES)) app.get(`/agents/${id}`, page(AGENT_CSPS[id]!, () => AGENT_PAGES[id]!));
  for (const [from, to] of Object.entries(REDIRECTS)) app.get(from, (_req, res) => { res.redirect(302, to); });
  for (const [from, to] of Object.entries(MOVED)) app.get(from, (_req, res) => { res.redirect(301, to); });
  app.get("/demo", page(DEMO_CSP, () => demo));
  app.get("/month", page(MONTH_CSP, () => month));
  const live = livePage();
  app.get("/live", page(LIVE_CSP, () => live));
  const film = filmPage();
  app.get("/film", page(FILM_CSP, () => film));
  // /try: the hands-on demo, answered by Purser Cloud in this process (./judgeTry.ts), with its API under /v1 and the
  // pages and files it asks for. Made once the port is known, since its passkeys belong to http://localhost:<port>.
  let tryCloud: OfflineTry | null = null;
  const cloud = (req: express.Request, res: express.Response, next: express.NextFunction) => { if (tryCloud) tryCloud.express(req, res); else next(); };
  app.get("/try", (req, res) => { res.redirect(302, tryRedirect(new URL(req.originalUrl, "http://judge.local").search)); });
  // The full demo, the negotiation, and the worker that makes the post-quantum signature (cloud/src/pqHybridUi.ts).
  app.get([TRY_FULL_PATH, "/try/negotiate", "/pdfview", PQ_WORKER_PATH], cloud);
  app.all(/^\/v1\//, cloud);
  // The earlier offline task demo (give an agent a task; code reads it), at its own address: one level down from the
  // root, as /try was, since its links are relative (href="proof").
  app.get("/tasks", page(TRY_CSP, () => TRY_PAGE_OFFLINE));
  // Try Purser without keys: code reads the request; the hosted relay page asks Claude.
  app.post("/api/try", express.json({ limit: "2kb" }), async (req, res) => {
    const a = await localTryAnswer(req.body, "this offline copy asks no model; the hosted page does");
    res.status(a.status).json(a.json);
  });
  const lab = labPage();
  app.get("/lab", page(LAB_CSP, () => lab));
  app.get("/alta", page(METAL_CSP, () => METAL_PAGE)); // /metal: 301 to /alta (MOVED, above)
  // /metal's read-only inspector, as a local copy answers it: the record's read of 12 November, no chain call, no secret.
  app.get(METAL_INSPECTOR_PATH, (_req, res) => { void sendInspector(res); });
  // /proof's "Check it on chain": a local copy reads no chain and says so (worker/src/altaTx.ts); the site's Worker reads it.
  app.get(ALTA_TX_ROUTE, (req, res) => { void sendAltaTx(req.path, res); });
  // /airwallex's live cards: the offline copy holds no sandbox key, and says so (worker/src/agentCardsLive.ts).
  app.get(AGENT_CARDS_PATH, (_req, res) => { res.json({ source: "unavailable", reason: "this offline copy reads no sandbox", checked_at: new Date().toISOString() }); });
  // Live with Airwallex (/proof's block, Home's badge): this copy holds no Airwallex key and receives no webhook, so the
  // badge says "Airwallex unavailable" and the feed holds no event (src/relay/awxLiveOffline.ts). Nothing is made up.
  const awxLive = offlineAwxLive();
  app.get(awxLive.paths, (req, res) => { void awxLive.fetch(new Request(`http://judge.local${req.path}`)).then(async (r) => { res.status(r.status); r.headers.forEach((v, k) => res.setHeader(k, v)); res.send(Buffer.from(await r.arrayBuffer())); }); });
  app.get("/visa", page(VISA_CSP, () => VISA_PAGE));
  app.get("/airwallex", page(AIRWALLEX_CSP, () => AIRWALLEX_PAGE));
  app.get("/claude", page(CLAUDE_CSP, () => CLAUDE_PAGE));
  app.get("/security", page(SECURITY_CSP, () => SECURITY_PAGE));
  app.get("/docs", page(DOCS_CSP, () => DOCS_PAGE));
  app.get("/privacy", page(PRIVACY_CSP, () => PRIVACY_PAGE));
  app.get("/business", page(BUSINESS_CSP, () => BUSINESS_PAGE));
  app.get("/connections", page(CONNECTIONS_CSP, () => CONNECTIONS_PAGE));
  // The pilot form's counter (15 Dec 2026, worker/src/pilotDesk.ts): this server has no pilot desk, so it only says
  // "counted" and keeps nothing, and the page's own call is not a 404 in the console.
  app.post(PILOT_FUNNEL_PATH, (_req, res) => { res.status(204).end(); });
  // The bot check (worker/src/pilotPow.ts) is the Worker's; here it is off: no challenge, and nothing to solve.
  app.get(PILOT_CHALLENGE_PATH, (_req, res) => { res.json({ challenge: null }); });
  // Sign-in for the pilot form (worker/src/pilotSignin.ts) is the Worker's; here no provider is set and nobody is signed in.
  app.get(PILOT_SIGNIN_PATH, (_req, res) => { res.json({ providers: [], profile: null }); });
  // 12 Dec 2026: Home's and /try's "Agent to agent" link to the guide for agents (src/redesign/agentToAgent.ts).
  app.get("/for-agents", page(FOR_AGENTS_CSP, () => FOR_AGENTS_PAGE));
  // 13 Dec 2026: every page's head links llms.txt and the agent card (src/redesign/agentDiscovery.ts); answered here as
  // the relay answers them (src/relay/assets.ts, worker/src/core.ts): read-only files, nothing stored.
  app.get("/llms.txt", (_req, res) => { res.type("text/plain").send(readFileSync(new URL("../../llms.txt", import.meta.url), "utf8")); });
  app.get(["/.well-known/agent-card.json", "/.well-known/agent.json"], (_req, res) => { res.type("json").send(JSON.stringify(agentCard(), null, 2)); });
  app.get("/.well-known/mcp.json", (_req, res) => { res.type("json").send(JSON.stringify(mcpCard(), null, 2)); });
  app.get("/one-pager", page(ONE_PAGER_CSP, () => ONE_PAGER_PAGE));
  app.get("/pilot-scope", page(PILOT_SCOPE_CSP, () => PILOT_SCOPE_PAGE));
  app.get("/press", page(PRESS_CSP, () => PRESS_PAGE));
  app.get("/trust", page(TRUST_CSP, () => TRUST_PAGE));
  // 21 Dec 2026: the legal pages every footer links (src/redesign/legal.ts, src/lib/legalEntity.ts LEGAL_ROUTES); the
  // agreements are not served here (no legal entity offline), and security.txt as the relay answers it.
  for (const r of LEGAL_ROUTES.filter((x) => !x.gated)) { const e = LEGAL_PAGES[r.key]!; app.get(r.path, page(e.csp, () => e.page)); }
  app.get("/.well-known/security.txt", (_req, res) => { res.type("text/plain").send(SECURITY_TXT); });
  // /status, the offline copy: this server has no /health and no runner, so the page says so (no script, no request).
  app.get("/status", page(STATUS_OFFLINE_CSP, () => STATUS_PAGE_OFFLINE));
  app.get("/airwallex/calls", page(AWX_CALLS_CSP, () => AWX_CALLS_PAGE));
  app.get("/partners/airwallex", page(PARTNERS_AWX_CSP, () => PARTNERS_AWX_PAGE));
  // The read-back /books' close check fetches (the Worker serves the same bytes).
  app.get(T0_READBACK_PATH, (_req, res) => { res.type("json").setHeader("Content-Disposition", 'attachment; filename="t0-readback.json"'); res.send(T0_READBACK_TEXT); });
  app.get("/books", page(BOOKS_CSP, () => BOOKS_PAGE));
  const report = METAL_REPORT;
  if (report) app.get("/metal/report", page(METAL_REPORT_CSP, () => report));
  app.get("/assets/inter.woff2", (_req, res) => { res.type("font/woff2").send(FONT); });
  for (const [name, logo] of Object.entries({ ...LOGOS, ...FILM_STILLS, ...DOWNLOADS })) app.get(`/assets/${name}`, (_req, res) => { res.type(logo.type).send(logo.body); });
  // As on the relay: /favicon.ico is Purser's mark, so a page with no icon link asks for nothing missing.
  for (const name of ["favicon.ico", "favicon.svg", "apple-touch-icon.png", "icon.png"]) app.get(`/${name}`, (_req, res) => { res.type(LOGOS[name]!.type).send(LOGOS[name]!.body); });
  // The CFO's own pages (policy, approvals, passkey enrolment) need the runner and a passkey. Offline they say so and
  // point at the recording, so a juror who follows the emergency stop's link (policy?freeze=on) never meets a 404.
  const liveOnly = (_req: express.Request, res: express.Response) => {
    res.setHeader("Content-Security-Policy", LIVE_ONLY_CSP);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.type("html").send(LIVE_ONLY_PAGE);
  };
  app.get(["/policy", "/enrol", "/approve", "/approve/:id"], liveOnly);
  // The hands-on page's own files (the partners' logos on its start screen) that the judge's pages do not serve.
  app.get(/^\/assets\//, cloud);
  // Nothing live here: anything else is the clean 404 page, with the four tabs.
  app.use((_req, res) => { res.status(404).setHeader("Content-Security-Policy", NOT_FOUND_CSP); res.type("html").send(NOT_FOUND_PAGE); });
  const server = await new Promise<Server>((resolve, reject) => {
    const s = app.listen(port, "127.0.0.1", () => resolve(s));
    s.once("error", reject);
  });
  const addr = server.address();
  const url = `http://localhost:${typeof addr === "object" && addr ? addr.port : port}`;
  try {
    tryCloud = await offlineTry(url);
  } catch (e) {
    server.close();
    throw e;
  }
  return { server, url };
}

const LIVE_ONLY_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Purser · live only</title><style>
body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f6f7f9;color:#14171f}
main{max-width:34rem;margin:12vh auto;padding:0 16px}
.card{background:#fff;border:1px solid #e3e6eb;border-radius:12px;padding:24px}
h1{font-size:1.25rem;font-weight:600;margin:0 0 8px}p{margin:0 0 12px;color:#4a5160}
a{display:inline-block;margin-top:4px;padding:10px 16px;border-radius:8px;background:#14171f;color:#fff;text-decoration:none;font-weight:600}
@media (prefers-color-scheme:dark){body{background:#0e1015;color:#eef0f4}.card{background:#171a21;border-color:#2a2f3a}p{color:#a9b0bf}a{background:#eef0f4;color:#0e1015}}
</style></head><body><main><div class="card">
<h1>Live only: the CFO's phone page</h1>
<p>This page is where the CFO reviews exact terms and signs them with Face ID (a passkey). It needs the live runner and the CFO's passkey, so this offline copy does not serve it.</p>
<p>The recorded run shows every decision the CFO signed, with its proof.</p>
<a href="/?recorded">Open the recorded run</a>
</div></main></body></html>`;
/** Its one inline style by hash, not 'unsafe-inline' (A3). */
const LIVE_ONLY_CSP = `default-src 'none'; style-src 'sha256-${createHash("sha256").update(/<style>([\s\S]*?)<\/style>/.exec(LIVE_ONLY_PAGE)![1]!, "utf8").digest("base64")}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** The pages `--check` fetches once each: every page a juror reaches, both CFO dashboards included. */
export const CHECK_PATHS = ["/", "/check", "/nl/factuur-check", "/watch", "/replay", "/proof", "/verify", "/trace", "/runs", "/agents/sourcing", "/agents/support", "/agents/treasury", "/alta", "/metal/report", "/visa", "/airwallex", "/airwallex/calls", "/claude", "/security", "/docs", "/privacy", "/business", "/connections", "/one-pager", "/status", "/books", "/?autonomy", "/?recorded", "/demo", "/live", "/film", "/try", "/tasks", "/month", "/lab"];

/**
 * The menu printed at start. The main run's CFO dashboard comes first, and each dashboard is named by its own run, its
 * day read from its record (final review, 4 Nov: /?recorded was offered as "the CFO dashboard at the end of the recorded
 * run", which is the 30 October run, not the main run).
 */
export function judgeMenu(url: string): string[] {
  const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(iso));
  const main = day(loadRecord().record.recorded_at);
  const earlier = day((JSON.parse(readFileSync(new URL("../../docs/demo/snapshot.json", import.meta.url), "utf8")) as { recorded_at: string }).recorded_at);
  return [
    `Purser, the recorded runs, offline (no keys, nothing live). Start here: ${url}/`,
    `  ${url}/?autonomy     the main run's CFO dashboard (${main})`,
    `  ${url}/trace         any payment of the main run, step by step`,
    `  ${url}/runs          every live run, newest first, with its ids and records`,
    `  ${url}/alta          how Purser uses Alta (formerly Metal), every proof linked to the explorer`,
    `  ${url}/live          the working day on two rails, Airwallex and Metal`,
    `  ${url}/try           the hands-on demo: the agent pays EUR 120 alone, EUR 1,850 needs your passkey, one cent more is refused; download the proof`,
    `  ${url}/tasks         the earlier offline task demo: give an agent a task`,
    `  ${url}/airwallex     how Purser uses Airwallex, with this week's proof`,
    `  ${url}/claude        how Purser uses Claude: each agent's model, cost and decisions`,
    `  ${url}/books         the books: balance sheet, P&L, PDF, every payment booked in T:0 and reconciled, the one-cent demo`,
    `  ${url}/visa          agent recognition, then the agent's own Airwallex Visa card`,
    `  ${url}/demo          the run, step by step`,
    `  ${url}/month         a simulated month in 90 seconds`,
    `  ${url}/lab           the Scenario Lab, 18 stories`,
    `  ${url}/?recorded     the CFO dashboard of the ${earlier} run (an earlier recording)`,
    "Stop with Ctrl+C.",
  ];
}

function openBrowser(url: string): void {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try {
    spawn(cmd, args as string[], { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
  } catch {
    // No browser here (a server, CI): the address is printed below.
  }
}

if (process.argv[1] && /judge\.ts$/.test(process.argv[1])) {
  const args = process.argv.slice(2);
  // The hands-on /try logs each API request as Purser Cloud does (one JSON line, cloud/src/log.ts); in this terminal only
  // its warnings and errors are shown, so the menu below stays readable.
  const log = console.log.bind(console);
  console.log = (...a: unknown[]) => { if (typeof a[0] === "string" && a[0].startsWith('{"ts":') && a[0].includes('"level":"info"')) return; log(...a); };
  const { server, url } = await startJudge(Number(process.env.PORT ?? 4311));
  if (args.includes("--check")) {
    let ok = true;
    for (const path of CHECK_PATHS) {
      const res = await fetch(`${url}${path}`);
      const body = await res.text();
      const good = res.status === 200 && body.length > 1000;
      ok &&= good;
      console.log(`${good ? "ok  " : "FAIL"}  ${path}  ${res.status}  ${body.length} bytes`);
    }
    server.close();
    process.exit(ok ? 0 : 1);
  }
  console.log(judgeMenu(url).join("\n"));
  if (!args.includes("--no-open")) openBrowser(`${url}/`);
}
