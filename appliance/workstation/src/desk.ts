// purser-desk: the local service behind Purser OS Workstation's apps (the Security Center, Approvals, Purser Cloud,
// Ask Purser, the agents hub, the release centre, Knowledge, Socials, Settings, Welcome, Move from Windows, the audit
// log). The desktop user's own service (systemd --user), on 127.0.0.1:8470 only (the firewall lets only that user
// connect: workstation.nft). The apps are its pages in a WebKitGTK window (purser-app): the same strict Content
// Security Policy as the Purser OS shell, byte for byte, nothing loaded from anywhere else.
//
// The API: GET /api/actions (the registry, for the caller's role), GET /api/read/<what>, POST /api/call {id, body,
// pin?}, POST /api/task {task, pin?}. Only from its own page (Host, Origin, the X-Purser-Desk header, JSON); every body
// parsed with zod; the handlers decide again. A role that may not take an action is refused here and in the handler.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { CSP, SECURITY_HEADERS } from "../../shell/src/server.js";
import { markSvg } from "../../shell/src/brand.js";
import { globeScript } from "../../../src/ui/globe.js";
import { netScript } from "../../../src/ui/netGlobe.js";
import { SEAL_JS } from "../../../src/ui/seal.js";
import { flatten } from "../../../cloud/src/consoleLook.js";
import { type Action, actionById, actionsFor, CALL_IDS, type CallId } from "./actions.js";
import { shortcutsView } from "./shortcuts.js";
import { checkPrograms, checkUi, type BundleCheck } from "./bundleCheck.js";
import { type Backend, healthz, imageVersion } from "./health.js";
import type { Role } from "./config.js";
import type { TaskResult } from "./hub.js";
import { DESK_REQUESTS, noteCall, type RequestLog } from "./observe/requestLog.js";

export const PORT = 8470;

/** The Security Center's globe (the 2D trust globe of src/ui/globe.ts) as an operations console: this ThinkPad with its
 *  vault and N2, and N1, each green only when the page's live answer says so (data-live); around it, the machine's live
 *  connections from net.read as arcs to a ring of endpoints placed by scope and service (never geolocated), and the
 *  firewall's refusals as pulses (data-orbit, written by the page). Wrapped so the page can draw it once the Home view
 *  exists (the CSP allows no inline script). */
const PLACES: [number, number, string, boolean][] = [[4.9, 52.37, "ThinkPad · N2", true], [2.35, 48.86, "N1 · France", false]];
export const DESK_GLOBE_JS = `window.__purserGlobe = function () {${globeScript({ selector: "#globe", places: PLACES, view: [8, 40, 5], lift: 0.16, maxR: 240, live: "#globe", console: "#globe" })}};\n`
  // The opening screen's ground: the site's network over a dotted Earth (src/ui/netGlobe.ts), the same look as purseragent.com.
  + `window.__purserHomeNet = function () {${netScript({ selector: "#home-net", placement: "hero", intensity: 1 })}};\n`
  // Every page's ground (ui/look.js mounts it on #desk-ground): the same network, fainter, fixed behind the page; it
  // pauses off screen and in a hidden window, one still frame under reduced motion, and the canvas never takes a click.
  + `window.__purserPageNet = function () {${netScript({ selector: "#desk-ground", placement: "page", intensity: 0.7 })}};\n`;
export { CSP };
/** The calls that take a file, and how large a request for them may be (a 25 MB file, as base64, in JSON). */
export const UPLOAD_CALLS = ["files.add", "office.import"] as const;
export const UPLOAD_CAP = 36 * 1024 * 1024;

export const READS = ["state", "security", "status", "approvals", "cloud", "agents", "releases", "kb", "brain", "socials", "settings", "welcome", "migrate", "audit"] as const;
export type ReadId = (typeof READS)[number];

export type Reply = { ok: true; data?: unknown; message?: string; open?: string } | { ok: false; code: string; message: string };
export interface Ctx { role: Role; pin?: string }
export type CallHandlers = { [K in CallId]: (body: unknown, ctx: Ctx) => Promise<Reply> };

export interface DeskBackend {
  role: () => Role;
  reads: { [K in ReadId]: () => Promise<unknown> };
  calls: CallHandlers;
  task: (raw: unknown, pin?: unknown) => Promise<TaskResult>;
  /** "Sample data": only the renderer's backend says so (and the top bar then shows it). */
  sample?: boolean;
}

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
/** Mona Sans (SIL OFL 1.1), the site's face: the image's system copy, or the repository's in a checkout. Served as
 *  /mona-sans.woff2 for paper.css's @font-face (the CSP allows same-origin fonts only). */
export const FONT_FILES = ["/usr/share/fonts/mona-sans/MonaSans.woff2", join(import.meta.dirname, "../../../src/ui/mona-sans.woff2")];

/** The files purser-desk serves: these, and nothing else. */
export function loadDeskAssets(uiDir: string, globeJs?: Buffer): Map<string, { type: string; body: Buffer }> {
  const m = new Map<string, { type: string; body: Buffer }>();
  for (const f of ["index.html", "perf.js", "motion.css", "desk.js", "desk.css", "graph.js", "gestures.js", "brain-graph.js", "brain-flow.js", "brain-space.js", "brain.js", "office.js", "files.js", "vps.js", "print.js", "brain-command.js", "pilot.js", "cockpit.js", "safe.js", "cockpit.css", "passwords.js", "pulse.js", "forge.js", "net.js", "journal.js", "devices.js", "key.js", "pqc.js", "sentinel.js", "redteam.js", "scan.js", "stack.js", "ai.js", "agents-board.js", "taskman.js", "vpn.js", "meet.js", "system.js", "your-key.js", "your-key.css", "look.js", "look.css", "observe.js", "observe.css", "askpurser.js", "ask.css", "terminal.js", "hq.js", "paydemo.js", "paper.css"]) { let body: Buffer; try { body = readFileSync(join(uiDir, f)); } catch { continue; /* named by checkUi (./bundleCheck.ts) on / and in /healthz, not a crash at start */ } m.set(f === "index.html" ? "/" : `/${f}`, { type: TYPES[f.slice(f.lastIndexOf("."))]!, body: f.endsWith(".css") && f !== "paper.css" ? Buffer.from(flatten(body.toString("utf8"))) : body }); }
  m.set("/mark.svg", { type: TYPES[".svg"]!, body: Buffer.from(markSvg(30)) });
  for (const f of FONT_FILES) { try { m.set("/mona-sans.woff2", { type: TYPES[".woff2"]!, body: readFileSync(f) }); break; } catch { /* the next; without one, the page's font list falls back */ } }
  if (globeJs) m.set("/globe.js", { type: TYPES[".js"]!, body: globeJs });
  // The seal (src/ui/seal.ts, the site's and the portal's one module): drawn from the SHA-256 of a payment's exact terms.
  m.set("/seal.js", { type: TYPES[".js"]!, body: Buffer.from(SEAL_JS) });
  return m;
}

const CallBody = z.strictObject({ id: z.enum(CALL_IDS), body: z.unknown().optional(), pin: z.string().max(64).optional() });
const TaskBody = z.strictObject({ task: z.unknown(), pin: z.string().max(64).optional() });

/** The page / shows when the apps' own files are not all installed: each missing file by name, in Dutch and English,
 *  with its fix. No script; its one inline style is allowed by its hash alone. */
export function missingFilesPage(missing: string[]): { html: string; csp: string } {
  const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const style = "body{margin:0;min-height:100vh;display:grid;place-items:center;background:#05070d;color:#e6ebf5;font:15px/1.5 Inter,system-ui,sans-serif}main{max-width:640px;padding:32px}h1{font-size:24px;margin:0 0 4px}.en{color:#8b95aa}code{font:13px 'JetBrains Mono',monospace;color:#f5b544}li{margin:4px 0}";
  const html = `<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Purser</title><style>${style}</style></head><body><main><h1>Er ontbreken bestanden van Purser</h1><p class="en">Purser's app files are missing</p><ul>${missing.slice(0, 40).map((f) => `<li><code>${esc(f)}</code></li>`).join("")}</ul><p>Herstel / fix: <code>purser doctor</code>, then <code>run0 bootc rollback</code> or install the next image (<code>purser update --stage</code>).</p></main></body></html>`;
  return { html, csp: `default-src 'none'; style-src 'sha256-${createHash("sha256").update(style).digest("base64")}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'` };
}

export function createDesk(o: { uiDir: string; backend: DeskBackend; port?: number; globeJs?: Buffer; distDir?: string; backends?: () => Backend[]; osRelease?: () => string | null; requestLog?: RequestLog }): Server {
  o = { ...o, globeJs: o.globeJs ?? Buffer.from(DESK_GLOBE_JS) };
  const port = o.port ?? PORT;
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;
  const assets = loadDeskAssets(o.uiDir, o.globeJs);
  // The bundle, checked once at start (ROADMAP P0 14): a missing file is named on / and in /healthz.
  const ui = checkUi(o.uiDir), programs: BundleCheck = o.distDir ? checkPrograms(o.distDir) : { ok: true, missing: [], notes: [] };
  const startedAt = Date.now(), image = imageVersion((o.osRelease ?? (() => { try { return readFileSync("/usr/lib/os-release", "utf8"); } catch { return null; } }))());
  if (!ui.ok || !programs.ok) console.error(`purser-desk: bundle incomplete: ${[...ui.missing, ...programs.missing, ...programs.notes].join("; ")}`);
  const send = (res: ServerResponse, code: number, type: string, body: string | Buffer) => { res.writeHead(code, { ...SECURITY_HEADERS, "Content-Type": type, "Content-Length": Buffer.byteLength(body) }); res.end(body); };
  const json = (res: ServerResponse, code: number, v: unknown) => send(res, code, "application/json; charset=utf-8", JSON.stringify(v));
  // Over 64 KiB the body is refused at once with 413 (red team, 11 Dec 2026: destroying the request left the reader's
  // promise waiting forever, one per oversized request, and the caller got no answer); the rest is never read.
  const TOO_LARGE = Symbol("too large");
  const readBody = (req: IncomingMessage, cap = 64 * 1024) => new Promise<string | null | typeof TOO_LARGE>((resolve) => {
    let b = ""; let done = false;
    const finish = (v: string | null | typeof TOO_LARGE) => { if (!done) { done = true; resolve(v); } };
    req.on("data", (c: Buffer) => { if (done) return; b += c.toString("utf8"); if (b.length > cap) { req.pause(); finish(TOO_LARGE); } });
    req.on("end", () => finish(b));
    req.on("error", () => finish(null));
    req.on("close", () => finish(null));
  });
  const may = (a: Action | null, role: Role) => a !== null && a.roles.includes(role);

  return createServer({ maxHeaderSize: 8192, requestTimeout: 130_000 }, async (req, res) => {
    // The Observability console's request log (./observe/requestLog.ts): method, route shape, status, duration; no body.
    (o.requestLog ?? DESK_REQUESTS).watch(req.method, req.url, res);
    if (req.headers.host !== host) return json(res, 421, { ok: false, code: "wrong_host", message: "Not this host." });
    const url = new URL(req.url ?? "/", origin);
    // GET /healthz: versions, the bundle and which back ends listen; no secret (./health.ts). Same host check as all.
    if (req.method === "GET" && url.pathname === "/healthz") return json(res, 200, healthz({ ui, programs, backends: o.backends ? o.backends() : [], image, startedAt, now: Date.now() }));
    if (req.method === "GET" && url.pathname === "/" && !ui.ok) { const p = missingFilesPage(ui.missing); res.writeHead(503, { ...SECURITY_HEADERS, "Content-Security-Policy": p.csp, "Content-Type": "text/html; charset=utf-8", "Content-Length": Buffer.byteLength(p.html) }); res.end(p.html); return; }
    if (req.method === "GET" && !url.pathname.startsWith("/api/")) {
      const a = assets.get(url.pathname);
      return a ? send(res, 200, a.type, a.body) : json(res, 404, { ok: false, code: "not_found", message: "No such page." });
    }
    const site = req.headers["sec-fetch-site"];
    if (req.headers["x-purser-desk"] !== "1" || (site !== undefined && site !== "same-origin")) return json(res, 403, { ok: false, code: "not_this_page", message: "Only Purser's own apps ask." });
    const role = o.backend.role();
    if (req.method === "GET" && url.pathname === "/api/actions") return json(res, 200, { ok: true, data: { role, sample: !!o.backend.sample, actions: actionsFor(role), shortcuts: shortcutsView() } });
    if (req.method === "GET" && url.pathname.startsWith("/api/read/")) {
      const what = url.pathname.slice("/api/read/".length) as ReadId;
      if (!(READS as readonly string[]).includes(what)) return json(res, 404, { ok: false, code: "not_found", message: "Nothing to read there." });
      try { return json(res, 200, { ok: true, data: await o.backend.reads[what]() }); } catch (e) { return json(res, 200, { ok: false, code: "unavailable", message: (e as Error).message.slice(0, 200) }); }
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, code: "method", message: "Not allowed." });
    if (req.headers.origin !== origin || !/^application\/json\b/.test(req.headers["content-type"] ?? "")) return json(res, 403, { ok: false, code: "not_this_page", message: "Only Purser's own apps ask." });
    // An upload (/api/upload) may be larger, and only for the calls that take a file (UPLOAD_CALLS); everything else
    // keeps the 64 KiB cap.
    const text = await readBody(req, url.pathname === "/api/upload" ? UPLOAD_CAP : 64 * 1024);
    if (text === TOO_LARGE) { res.setHeader("Connection", "close"); json(res, 413, { ok: false, code: "too_large", message: "Too large." }); req.destroy(); return; }
    let parsed: unknown;
    try { parsed = JSON.parse(text ?? ""); } catch { return json(res, 400, { ok: false, code: "bad_request", message: "Not JSON." }); }
    if (url.pathname === "/api/call" || url.pathname === "/api/upload") {
      const c = CallBody.safeParse(parsed);
      if (c.success && url.pathname === "/api/upload" && !(UPLOAD_CALLS as readonly string[]).includes(c.data.id)) return json(res, 400, { ok: false, code: "not_an_upload", message: "Only a file goes there." });
      if (!c.success) return json(res, 400, { ok: false, code: "not_an_action", message: "Not an action of the registry." });
      noteCall(res, c.data.id);
      if (!may(actionById(`call.${c.data.id}`), role)) return json(res, 403, { ok: false, code: "role", message: `The ${role} role may not do that.` });
      try { return json(res, 200, await o.backend.calls[c.data.id](c.data.body ?? null, { role, pin: c.data.pin })); } catch (e) { return json(res, 200, { ok: false, code: "failed", message: (e as Error).message.slice(0, 200) }); }
    }
    if (url.pathname === "/api/task") {
      const t = TaskBody.safeParse(parsed);
      if (!t.success) return json(res, 400, { ok: false, code: "not_in_catalogue", message: "Not a task." });
      return json(res, 200, await o.backend.task(t.data.task, t.data.pin));
    }
    return json(res, 404, { ok: false, code: "not_found", message: "No such call." });
  });
}

/** Loopback only: the socket systemd passes, or 127.0.0.1. */
export function listenLocal(server: Server, port = PORT): Server {
  if (process.env.LISTEN_FDS === "1") return server.listen({ fd: 3 });
  return server.listen(port, "127.0.0.1");
}
