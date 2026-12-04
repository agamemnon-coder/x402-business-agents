// A local Purser Cloud for the post-quantum passkey checks (test/browser/pq-authenticator.check.ts, pq-virtual.check.ts):
// the real cloud and a real engine in this process (test money on the stand-in bank, no network beyond localhost), as
// test/browser/try-passkey.check.ts starts it, and a visitor's test company with one invoice waiting.
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handle, type CloudEnv } from "../../../cloud/src/app.js";
import { nodeEngines } from "../../../cloud/src/engine/node.js";
import { dirBlobs, sqliteSql } from "../../../cloud/src/node.js";
import { TEST_CLOUD_DEFAULTS } from "../../support/cloud.js";

export interface PqCloud { origin: string; port: number; session: string; invoice: string; call: (method: string, path: string, body?: unknown) => Promise<{ status: number; json: Record<string, unknown> }>; close: () => Promise<void> }

export async function pqCloud(): Promise<PqCloud> {
  const port = 9100 + Math.floor(Math.random() * 400);
  const origin = `http://localhost:${port}`;
  const admin = "pq-authenticator-check-admin-token-not-a-secret";
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "pq-cloud-"));
  const env: CloudEnv = {
    sql: sqliteSql(":memory:"), blobs: dirBlobs(join(dir, "blobs")), sessionSecret: "q".repeat(48), adminTokenSha256: createHash("sha256").update(admin).digest("hex"),
    rpId: "localhost", origin, rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 }, tryIt: { claude: false },
  };
  env.engine = nodeEngines({ companyDefaults: TEST_CLOUD_DEFAULTS, sql: env.sql, blobs: env.blobs, rpId: "localhost", origin });
  const call = async (method: string, path: string, body?: unknown, key?: string) => {
    const headers: Record<string, string> = { origin, "cf-connecting-ip": "203.0.113.64" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (key) headers.authorization = `Bearer ${key}`;
    const r = await handle(new Request(`${origin}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), env);
    return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  };
  for (const [k, value] of [["starts", "on"], ["starts_per_address_hour", 50]] as const) {
    const r = await call("POST", "/v1/try/admin", { op: "set", key: k, value }, admin);
    if (r.status !== 200) throw new Error(`admin ${k}: ${r.status}`);
  }
  const session = (await call("POST", "/v1/try/start", {})).json.session as string;
  const invoice = ((await call("POST", "/v1/engine/samples/clean", undefined, session)).json.invoice as { id: string }).id;
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) chunks.push(ch as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const r = await handle(new Request(`${origin}${req.url}`, { method: req.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
    const h: Record<string, string> = {};
    r.headers.forEach((v, k) => { h[k] = v; });
    res.writeHead(r.status, h);
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(port, r));
  return { origin, port, session, invoice, call: (m, p, b) => call(m, p, b, session), close: () => new Promise((r) => server.close(() => r())) };
}

/** The page's fetch with the visitor's session, defined on window as __api (what PurserPqLeg's functions take). */
export const pageApi = (session: string) => `window.__api = async (method, path, body) => {
  const r = await fetch(path, { method, headers: { authorization: "Bearer ${session}", ...(body !== undefined ? { "content-type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};`;

/** In the page: the hardware passkey (ES256 only, as platforms make today) enrolled as the company's approval key. */
export const ENROL_HARDWARE = `(async () => {
  const b64u = (b) => { const u = new Uint8Array(b); let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""); };
  const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const s = (await window.__api("POST", "/v1/engine/passkey/start")).json;
  const c = await navigator.credentials.create({ publicKey: { rp: s.rp, user: { id: new TextEncoder().encode(s.user.id), name: s.user.name, displayName: s.user.displayName }, challenge: unb64u(s.challenge),
    pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { userVerification: "required", residentKey: "discouraged" }, attestation: "none" } });
  const credential = { id: c.id, rawId: b64u(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults(), response: { clientDataJSON: b64u(c.response.clientDataJSON), attestationObject: b64u(c.response.attestationObject), transports: c.response.getTransports() } };
  const f = await window.__api("POST", "/v1/engine/passkey/finish", { code: s.code, credential });
  return { status: f.status, json: f.json, alg: c.response.getPublicKeyAlgorithm() };
})()`;
