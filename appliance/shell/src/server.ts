// The Purser OS shell: the home screen the approver's kiosk (Chromium in cage) shows. A small HTTP server on
// 127.0.0.1:8450 only (socket-activated: purser-shell.socket binds it, this process cannot bind anything,
// SocketBindDeny=any), user purser-shell, no network of its own (PrivateNetwork=yes), no writes. It serves a fixed set
// of files with a strict Content Security Policy (no inline script or style, nothing from anywhere but itself) and
// forwards the screens' questions to purser-settingsd, which decides everything again (settingsd.ts).
//
// Who may ask: only the approver's processes reach the port (nftables.conf, output chain, skuid). Requests are checked
// anyway: the Host header must be this address (DNS rebinding), a change must come from this origin with
// application/json and the X-Purser-Shell header (a page elsewhere, Purser Cloud's included, cannot send one without a
// CORS preflight, which is refused), and every body is parsed with zod before it is forwarded.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { join, relative } from "node:path";
import { z } from "zod";
import { peelTotp, TotpCode } from "./provisional.js";
import { globeScript } from "../../../src/ui/globe.js";
import { markSvg } from "./brand.js";
import { type Reply, Request } from "./settingsd.js";

export const PORT = 8450;

/** The exact Content-Security-Policy every response carries (test/purser-os-shell.test.ts checks it byte for byte). */
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
  // Same-origin fonts only (22 Dec 2026): the site's face, Mona Sans, served by the page's own server, as the site and
  // Purser Cloud do; nothing from anywhere else.
  "font-src 'self'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "manifest-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join("; ");

export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), usb=(), hid=(), serial=(), payment=(), clipboard-read=()",
  "Cache-Control": "no-store",
};

/** The Home globe: this ThinkPad (N2, the Netherlands) and N1 (France) on the sphere, their state live from the page. */
export const GLOBE_JS = globeScript({
  selector: "#globe",
  places: [[4.9, 52.37, "Purser OS · N2", true], [2.35, 48.86, "N1", false]],
  avoid: ".gnode",
  view: [5, 48, 4],
  lift: 0.12,
  maxR: 340,
  live: "#globe",
  links: ".gnode .dot",
  stars: [140, ".gnode"],
});

export interface Backend { ask: (request: unknown) => Promise<Reply> }

/** The production backend: purser-settingsd's socket, one request per connection. */
export const socketBackend = (path: string): Backend => ({
  ask: (request) => new Promise((resolve) => {
    const s = connect(path);
    let buf = "";
    const done = (r: Reply) => { s.destroy(); resolve(r); };
    // Long enough for the secure screen: two minutes for the PIN, two for the code, half a one for the key.
    s.setTimeout(300_000, () => done({ ok: false, code: "timeout", message: "settingsd did not answer" }));
    s.on("connect", () => s.write(`${JSON.stringify(request)}\n`));
    s.on("data", (c) => { buf += c.toString("utf8"); const nl = buf.indexOf("\n"); if (nl >= 0) { try { done(JSON.parse(buf.slice(0, nl)) as Reply); } catch { done({ ok: false, code: "bad_reply", message: "settingsd answered nonsense" }); } } });
    s.on("error", () => done({ ok: false, code: "unavailable", message: "settingsd is not running" }));
  }),
});

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

/** The addons' one bare import, made the same-origin path of the vendored three.js (no import map: the CSP allows no inline script). */
export const THREE_IMPORT = { from: "} from 'three';", to: "} from '/vendor/three/three.module.min.js';" } as const;

/** three.js r170 as vendored (appliance/pins/three.json), served at /vendor/three/: each .js file, unchanged but for THREE_IMPORT. */
export function vendorAssets(vendorDir: string): Map<string, Buffer> {
  const m = new Map<string, Buffer>();
  const walk = (d: string) => { for (const n of readdirSync(d)) { const f = join(d, n); if (statSync(f).isDirectory()) walk(f); else if (n.endsWith(".js")) m.set(`/vendor/three/${relative(vendorDir, f).split("\\").join("/")}`, Buffer.from(readFileSync(f, "utf8").split(THREE_IMPORT.from).join(THREE_IMPORT.to))); } };
  walk(vendorDir);
  return m;
}

/** The files the shell serves: these, and nothing else (no directory, no path from the request reaches the disk). */
export function loadAssets(uiDir: string, vendorDir = join(uiDir, "..", "vendor", "three-0.170.0")): Map<string, { type: string; body: Buffer }> {
  const m = new Map<string, { type: string; body: Buffer }>();
  for (const [route, file] of [["/", "index.html"], ["/app.js", "app.js"], ["/app.css", "app.css"], ["/globe3d.js", "globe3d.js"], ["/security.js", "security.js"]] as const) {
    m.set(route, { type: TYPES[file.slice(file.lastIndexOf("."))]!, body: readFileSync(join(uiDir, file)) });
  }
  m.set("/globe.js", { type: TYPES[".js"]!, body: Buffer.from(GLOBE_JS) });
  m.set("/mark.svg", { type: TYPES[".svg"]!, body: Buffer.from(markSvg(30)) });
  // The Natural Earth land mask (public domain) as an ES module for the WebGL globe.
  const mask = JSON.parse(readFileSync(join(uiDir, "land-mask.json"), "utf8")) as { grid: { cols: number; rows: number; step_deg: number }; rle: string; source: string };
  m.set("/globe-data.js", { type: TYPES[".js"]!, body: Buffer.from(`// ${mask.source}\nexport const LAND = ${JSON.stringify({ cols: mask.grid.cols, rows: mask.grid.rows, step: mask.grid.step_deg, rle: mask.rle })};\n`) });
  for (const [route, body] of vendorAssets(vendorDir)) m.set(route, { type: TYPES[".js"]!, body });
  return m;
}

// totp: the provisional second factor (provisional.ts), six digits, passed through to settingsd, which checks it.
const ChangeBody = z.object({ key: z.string().max(64), value: z.unknown(), pin: z.string().max(64).optional(), totp: TotpCode.optional(), on_screen: z.literal(true).optional() }).strict();

/** secureScreen: this server never carries a PIN or a code (P06-026): settingsd asks for them on its own console. */
export function createShell(o: { uiDir: string; backend: Backend; port?: number; secureScreen?: boolean }): Server {
  const port = o.port ?? PORT;
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;
  const assets = loadAssets(o.uiDir);
  const send = (res: ServerResponse, code: number, type: string, body: string | Buffer) => {
    res.writeHead(code, { ...SECURITY_HEADERS, "Content-Type": type, "Content-Length": Buffer.byteLength(body) });
    res.end(body);
  };
  const json = (res: ServerResponse, code: number, v: unknown) => send(res, code, "application/json; charset=utf-8", JSON.stringify(v));
  const body = (req: IncomingMessage) => new Promise<string | null>((resolve) => {
    let b = ""; let over = false;
    req.on("data", (c: Buffer) => { b += c.toString("utf8"); if (b.length > 4096) { over = true; req.destroy(); } });
    req.on("end", () => resolve(over ? null : b));
    req.on("error", () => resolve(null));
  });

  return createServer({ maxHeaderSize: 8192, requestTimeout: 70_000 }, async (req, res) => {
    // DNS rebinding: a name that resolves to 127.0.0.1 is still not this origin.
    if (req.headers.host !== host) return json(res, 421, { ok: false, code: "wrong_host", message: "Not this host." });
    const url = new URL(req.url ?? "/", origin);
    if (req.method === "GET" && !url.pathname.startsWith("/api/")) {
      const a = assets.get(url.pathname);
      return a ? send(res, 200, a.type, a.body) : json(res, 404, { ok: false, code: "not_found", message: "No such page." });
    }
    // The API: only from this page (a custom header forces a preflight on any other origin; OPTIONS is refused).
    const site = req.headers["sec-fetch-site"];
    if (req.headers["x-purser-shell"] !== "1" || (site !== undefined && site !== "same-origin")) return json(res, 403, { ok: false, code: "not_this_page", message: "Only the shell asks." });
    if (req.method === "GET" && url.pathname.startsWith("/api/read/")) {
      const r = Request.safeParse({ op: "read", what: url.pathname.slice("/api/read/".length) });
      return r.success ? json(res, 200, await o.backend.ask(r.data)) : json(res, 404, { ok: false, code: "not_found", message: "Nothing to read there." });
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, code: "method", message: "Not allowed." });
    if (req.headers.origin !== origin || !/^application\/json\b/.test(req.headers["content-type"] ?? "")) return json(res, 403, { ok: false, code: "not_this_page", message: "Only the shell asks." });
    const text = await body(req);
    let parsed: unknown;
    try { parsed = JSON.parse(text ?? ""); } catch { return json(res, 400, { ok: false, code: "bad_request", message: "Not JSON." }); }
    if (o.secureScreen && typeof parsed === "object" && parsed !== null && ("pin" in parsed || "totp" in parsed)) return json(res, 400, { ok: false, code: "pin_not_here", message: "The PIN is typed on the secure screen only, never in this window." });
    if (url.pathname === "/api/change") {
      const c = ChangeBody.safeParse(parsed);
      return c.success ? json(res, 200, await o.backend.ask({ op: "change", ...c.data })) : json(res, 400, { ok: false, code: "bad_request", message: "Not a change." });
    }
    if (url.pathname === "/api/action") {
      const peeled = peelTotp(parsed);
      const { on_screen, ...rest } = (peeled.rest ?? {}) as Record<string, unknown>;
      const a = Request.safeParse({ ...rest, op: "action" });
      return a.success && !peeled.bad && (on_screen === undefined || on_screen === true) ? json(res, 200, await o.backend.ask({ ...a.data, ...(peeled.totp ? { totp: peeled.totp } : {}), ...(on_screen ? { on_screen } : {}) } as typeof a.data)) : json(res, 400, { ok: false, code: "bad_request", message: "Not an action." });
    }
    return json(res, 404, { ok: false, code: "not_found", message: "No such call." });
  });
}

/** Listen on loopback only: the socket systemd passes, or 127.0.0.1 for a local try. Anything else is refused. */
export function listenLocal(server: Server, host = "127.0.0.1", port = PORT): Server {
  if (process.env.LISTEN_FDS === "1") return server.listen({ fd: 3 });
  if (host !== "127.0.0.1" && host !== "::1") throw new Error(`the shell listens on loopback only, not ${host}`);
  return server.listen(port, host);
}

export function main(): void {
  // Production: settingsd's socket, always. Sample answers exist only in appliance/branding/sample.ts, which only the
  // screenshot renderer imports (test/purser-os-v2.test.ts holds every program's bundle to that).
  const server = createShell({ uiDir: process.env.PURSER_SHELL_UI ?? "/usr/lib/purser/shell/ui", backend: socketBackend("/run/purser/settingsd.sock"), secureScreen: true });
  listenLocal(server);
}
