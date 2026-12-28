// The workstation's I/O, shared by purser-desk, purser-gated and the purser CLI: one line over a Unix socket (the
// vault broker, the gate), HTTPS through the Purser OS fetch proxy (purser-egress --fetch on 127.0.0.1:8452, which
// allows exactly the switched-on integrations' hosts), credentials from systemd (ImportCredential=), atomic writes.
import { readFileSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { connect as netConnect } from "node:net";
import { dirname, join } from "node:path";
import { connect as tlsConnect } from "node:tls";
import { tunnel } from "../../shell/src/net.js";
import type { Http } from "./claude.js";

/** Send one JSON line on a Unix socket, read one line back. */
export function askSocket(path: string, msg: unknown, timeoutMs = 130_000): Promise<unknown> {
  return new Promise((resolve) => {
    const s = netConnect(path);
    let buf = "";
    const done = (v: unknown) => { s.destroy(); resolve(v); };
    s.setTimeout(timeoutMs, () => done({ ok: false, code: "timeout", message: `${path} did not answer` }));
    s.on("connect", () => s.write(`${JSON.stringify(msg)}\n`));
    s.on("data", (c) => { buf += c.toString("utf8"); const nl = buf.indexOf("\n"); if (nl >= 0) { try { done(JSON.parse(buf.slice(0, nl))); } catch { done({ ok: false, code: "bad_reply", message: "not JSON" }); } } else if (buf.length > 1 << 20) done({ ok: false, code: "too_large", message: "reply too large" }); });
    s.on("error", () => done({ ok: false, code: "unavailable", message: `${path} is not running` }));
  });
}

export const FETCH_PROXY = { host: "127.0.0.1", port: 8452 };

/** HTTPS through the fetch proxy: CONNECT host:443, then TLS with the system's trust store, end to end. */
export const proxiedHttp: Http = (req) => new Promise((resolve, reject) => {
  const u = new URL(req.url);
  if (u.protocol !== "https:") { reject(new Error("HTTPS only")); return; }
  const port = Number(u.port || 443);
  tunnel(FETCH_PROXY, u.hostname, port).then((raw) => {
    const sock = tlsConnect({ socket: raw, servername: u.hostname, minVersion: "TLSv1.2", rejectUnauthorized: true });
    const r = httpsRequest({ host: u.hostname, port, path: `${u.pathname}${u.search}`, method: req.method, headers: { ...req.headers, ...(req.body ? { "content-length": Buffer.byteLength(req.body) } : {}) }, createConnection: () => sock, timeout: 120_000 }, (res) => {
      const chunks: Buffer[] = []; let n = 0;
      res.on("data", (c: Buffer) => { n += c.length; if (n > 4 << 20) r.destroy(new Error("answer too large")); else chunks.push(c); });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    r.on("timeout", () => r.destroy(new Error("no answer in time")));
    r.on("error", reject);
    r.end(req.body);
  }, reject);
});

/** One anonymous GET over HTTPS through a CONNECT proxy (purser-uptime: its own, 127.0.0.1:8453), the certificate
 *  checked against the system's trust store for that exact host; only the status and the time are kept, never the
 *  body (read up to 256 KiB, then dropped). */
export function proxiedGet(proxy: { host: string; port: number }, host: string, path: string, timeoutMs: number): Promise<{ status: number; ms: number }> {
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
    tunnel(proxy, host, 443).then((raw) => {
      const sock = tlsConnect({ socket: raw, servername: host, minVersion: "TLSv1.2", rejectUnauthorized: true });
      const r = httpsRequest({ host, port: 443, path, method: "GET", headers: { "user-agent": "purser-uptime/1 (owner's monitor)", accept: "*/*" }, createConnection: () => sock, timeout: timeoutMs }, (res) => {
        let n = 0;
        res.on("data", (c: Buffer) => { n += c.length; if (n > 256 * 1024) res.destroy(); });
        const done = () => { clearTimeout(timer); resolve({ status: res.statusCode ?? 0, ms: performance.now() - t0 }); };
        res.on("end", done); res.on("close", done);
      });
      r.on("timeout", () => r.destroy(new Error("timeout")));
      r.on("error", (e) => { clearTimeout(timer); reject(e); });
      r.end();
    }, (e: unknown) => { clearTimeout(timer); reject(e); });
  });
}

/** A credential systemd passed this service (ImportCredential= / LoadCredentialEncrypted=), or null. Never logged. */
export function credential(name: string): string | null {
  const dir = process.env.CREDENTIALS_DIRECTORY;
  if (!dir || !/^purser-[a-z0-9-]{2,40}$/.test(name)) return null;
  try { const v = readFileSync(join(dir, name), "utf8").trim(); return v || null; } catch { return null; }
}

export function readJson<T>(path: string, fallback: T): T { try { return JSON.parse(readFileSync(path, "utf8")) as T; } catch { return fallback; } }
export function writeAtomic(path: string, text: string, mode = 0o600): void { mkdirSync(dirname(path), { recursive: true }); writeFileSync(`${path}.part`, text, { mode }); renameSync(`${path}.part`, path); }
