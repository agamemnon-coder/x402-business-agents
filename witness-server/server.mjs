// Purser's checkpoint-head witness, as a service for the owner's VPS (docs/security/witness-vps.md): the C2SP
// tlog-witness add-checkpoint endpoint over HTTP on 127.0.0.1, behind Caddy (HTTPS), with its own key, generated here at
// the first start and never leaving the data directory. Purser publishes its head log's checkpoints to it (src/witness/)
// and keeps the cosignatures; whoever verifies pins this witness's public key (the vkey it prints).
//
//   POST /add-checkpoint          c2sp.org/tlog-witness (witness.mjs)
//   GET  /<sha256(origin)>/checkpoint   the latest checkpoint it cosigned for that log (tlog-witness "Monitor Retrieval")
//   GET  /vkey                    its public key, as a C2SP vkey
//   GET  /healthz                 {"status":"ok", name, vkey, logs}: no secret, no state
//
// Configuration, all from the environment (none of it secret; the key is a file in WITNESS_DATA_DIR):
//   WITNESS_NAME             the cosigner name, a schema-less URL you control, e.g. witness.example.fr/purser (required)
//   WITNESS_LOG_VKEYS        the logs it witnesses: their vkeys, comma-separated (required; Purser's head-log vkey)
//   WITNESS_DATA_DIR         key, public key and state (required; ACL'd to the service account alone)
//   WITNESS_KEY_ALG          ml-dsa-44 (default: post-quantum, as tlog-cosignature recommends) or ed25519
//   WITNESS_KEY_PROTECTION   file (default) or dpapi (Windows: the key file is a DPAPI blob; see protectWithDpapi)
//   WITNESS_DPAPI_SCOPE      CurrentUser (default) or LocalMachine
//   WITNESS_HOST / WITNESS_PORT   127.0.0.1 / 8441 by default: only Caddy reaches it
//   WITNESS_RATE_PER_MINUTE  requests a client may make per minute (default 30); WITNESS_MAX_BODY_BYTES (default 65536)
//   WITNESS_TRUST_PROXY      1: take the client's address from X-Forwarded-For when the request comes from 127.0.0.1
//                            (Caddy on the same host); otherwise the socket's address.
// Logs: one JSON line per request (method, path, status, milliseconds, the log origin): never a body, a key or an address.

import { spawn } from "node:child_process";
import { createPrivateKey, generateKeyPairSync, getRandomValues } from "node:crypto";
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { addCheckpoint, loadKey, originHash, parseLogVkey } from "./witness.mjs";

const POSIX = process.platform !== "win32";

/** Writes a file atomically: a temporary file, flushed to disk, renamed over the old one. */
function writeAtomic(path, text, mode = 0o600) {
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, "w", mode);
  try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, path);
  if (POSIX) chmodSync(path, mode);
}

/** DPAPI through Windows PowerShell: the data goes in on stdin and comes back on stdout, base64; never on a command line. */
export function protectWithDpapi(scope = "CurrentUser") {
  if (!["CurrentUser", "LocalMachine"].includes(scope)) throw new Error("WITNESS_DPAPI_SCOPE is CurrentUser or LocalMachine");
  const run = (fn, input) => new Promise((resolve, reject) => {
    const script = `Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $o=[System.Security.Cryptography.ProtectedData]::${fn}($b,$null,'${scope}'); [Console]::Out.Write([Convert]::ToBase64String($o))`;
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.on("error", () => reject(new Error("DPAPI: powershell.exe could not be started")));
    p.on("close", (code) => (code === 0 && out ? resolve(Buffer.from(out.trim(), "base64")) : reject(new Error(`DPAPI ${fn} failed (exit ${code})`))));
    p.stdin.end(input.toString("base64"));
  });
  return { protect: (b) => run("Protect", b), unprotect: (b) => run("Unprotect", b) };
}

/**
 * The witness's key, from the data directory, or made now (first start): 32 random bytes for ML-DSA-44 (its seed), a
 * new Ed25519 key otherwise. Created exclusively (never over an existing file), mode 0600 on POSIX; on Windows the data
 * directory's ACL (install-witness.ps1) is what guards it, and with `protector` the file holds a DPAPI blob.
 */
export async function loadOrCreateKey(dataDir, alg, protector) {
  const file = join(dataDir, protector ? "witness.key.dpapi" : "witness.key");
  const raw = () => (alg === "ml-dsa-44" ? Buffer.from(getRandomValues(new Uint8Array(32))) : Buffer.from(generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" })));
  let secret, created = false;
  if (existsSync(file)) {
    const stored = readFileSync(file, "utf8").trim();
    secret = protector ? await protector.unprotect(Buffer.from(stored, "base64")) : alg === "ml-dsa-44" ? Buffer.from(stored, "hex") : Buffer.from(`${stored}\n`);
  } else {
    secret = raw();
    const text = protector ? (await protector.protect(secret)).toString("base64") : alg === "ml-dsa-44" ? secret.toString("hex") : secret.toString("utf8").trim();
    writeFileSync(file, `${text}\n`, { mode: 0o600, flag: "wx" });
    if (POSIX) chmodSync(file, 0o600);
    created = true;
  }
  if (alg === "ml-dsa-44" && secret.length !== 32) throw new Error(`${file} does not hold a 32-byte seed`);
  return { key: alg === "ml-dsa-44" ? { alg, seed: secret } : { alg, pem: createPrivateKey(secret).export({ type: "pkcs8", format: "pem" }) }, created, file };
}

function bucket(perMinute) {
  const seen = new Map();
  return (id, now) => {
    const b = seen.get(id) ?? { tokens: perMinute, at: now };
    b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
    b.at = now;
    if (seen.size > 10_000) seen.clear();
    seen.set(id, b);
    if (b.tokens < 1) return Math.ceil(((1 - b.tokens) / perMinute) * 60);
    b.tokens -= 1;
    return 0;
  };
}

/** Who a client is for a limit: an IPv4 address, or an IPv6 address's /64 (one machine holds all of those). */
export function networkOf(client) {
  if (!client.includes(":") || /^::ffff:\d/i.test(client)) return client;
  const head = client.toLowerCase().split("%")[0].split("::")[0].split(":").filter(Boolean);
  return `${[0, 1, 2, 3].map((i) => (head[i] ?? "0").replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** Starts the witness. Returns the server, its vkey and its address. */
export async function startWitness(cfg) {
  const logs = String(cfg.logs ?? "").split(",").map((s) => s.trim()).filter(Boolean).map(parseLogVkey);
  if (!logs.length) throw new Error("WITNESS_LOG_VKEYS names no log");
  if (!cfg.dataDir) throw new Error("WITNESS_DATA_DIR is not set");
  mkdirSync(cfg.dataDir, { recursive: true, mode: 0o700 });
  const alg = cfg.alg ?? "ml-dsa-44";
  const k = await loadOrCreateKey(cfg.dataDir, alg, cfg.protector);
  const signer = loadKey(cfg.name, k.key);
  writeAtomic(join(cfg.dataDir, "witness.vkey"), `${signer.vkey}\n`, 0o644);
  const statePath = join(cfg.dataDir, "state.json");
  let state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
  const now = cfg.now ?? (() => new Date());
  const log = cfg.log ?? ((o) => process.stdout.write(`${JSON.stringify(o)}\n`));
  const perClient = bucket(cfg.ratePerMinute ?? 30);
  const overall = bucket((cfg.ratePerMinute ?? 30) * 10);
  // The networks that sent a checkpoint a log signed have a total of their own, so strangers cannot keep a log's publisher waiting.
  const publishers = new Set();
  const maxBody = cfg.maxBody ?? 65_536;
  let queue = Promise.resolve();

  const server = createServer((req, res) => {
    const t0 = Date.now();
    const path = (req.url ?? "/").split("?")[0];
    const done = (status, body, type = "text/plain; charset=utf-8", extra = {}, origin) => {
      res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra }).end(body);
      log({ t: new Date().toISOString(), method: req.method, path: path.length > 80 ? `${path.slice(0, 80)}…` : path, status, ms: Date.now() - t0, ...(origin ? { origin } : {}) });
    };
    const fromProxy = cfg.trustProxy && ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
    const client = (fromProxy && String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim()) || req.socket.remoteAddress || "?";
    if (path === "/healthz" && req.method === "GET") return done(200, JSON.stringify({ status: "ok", name: cfg.name, vkey: signer.vkey, logs: logs.length }), "application/json");
    const who = networkOf(client);
    const wait = perClient(who, Date.now()) || overall(publishers.has(who) ? "publishers" : "strangers", Date.now());
    if (wait) return done(429, "slow down\n", undefined, { "retry-after": String(wait) });
    if (path === "/vkey" && req.method === "GET") return done(200, `${signer.vkey}\n`);
    const mon = /^\/([0-9a-f]{64})\/checkpoint$/.exec(path);
    if (mon && req.method === "GET") {
      const origin = Object.keys(state).find((o) => originHash(o) === mon[1]);
      return origin && state[origin].note ? done(200, state[origin].note) : done(404, "never cosigned a checkpoint for that log\n");
    }
    if (path !== "/add-checkpoint") return done(404, "not found\n");
    if (req.method !== "POST") return done(405, "POST only\n", undefined, { allow: "POST" });
    const chunks = [];
    let size = 0, over = false;
    req.on("data", (c) => { size += c.length; if (size > maxBody) { over = true; req.destroy(); } else chunks.push(c); });
    req.on("end", () => {
      if (over) return;
      // One request at a time: checking the old size and keeping the new state are one step (tlog-witness's race).
      queue = queue.then(() => {
        const body = Buffer.concat(chunks).toString("utf8");
        const a = addCheckpoint(state, body, { logs, signer, now: now() });
        if (a.status === 200) {
          // Only one that moves its log forward: an old checkpoint is public, and anyone may send it again.
          const held = (s) => Object.values(s).reduce((n, l) => n + l.size, 0);
          if (held(a.state) > held(state)) { if (publishers.size >= 1_000) publishers.clear(); publishers.add(who); }
          writeAtomic(statePath, `${JSON.stringify(a.state, null, 2)}\n`); state = a.state; }
        done(a.status, a.body, a.contentType, {}, logs.find((l) => body.includes(`\n\n${l.origin}\n`))?.origin);
      }).catch(() => done(500, "the witness could not keep its state\n"));
    });
    req.on("close", () => { if (over && !res.headersSent) done(413, "too large\n"); });
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  await new Promise((r) => server.listen(cfg.port ?? 8441, cfg.host ?? "127.0.0.1", r));
  const addr = server.address();
  return { server, vkey: signer.vkey, created: k.created, url: `http://${addr.address}:${addr.port}`, close: () => new Promise((r) => server.close(() => r())) };
}

async function main() {
  const env = process.env;
  const protection = env.WITNESS_KEY_PROTECTION ?? "file";
  if (!["file", "dpapi"].includes(protection)) throw new Error("WITNESS_KEY_PROTECTION is file or dpapi");
  if (protection === "dpapi" && process.platform !== "win32") throw new Error("WITNESS_KEY_PROTECTION=dpapi is for Windows");
  const w = await startWitness({
    name: env.WITNESS_NAME, logs: env.WITNESS_LOG_VKEYS, dataDir: env.WITNESS_DATA_DIR, alg: env.WITNESS_KEY_ALG ?? "ml-dsa-44",
    protector: protection === "dpapi" ? protectWithDpapi(env.WITNESS_DPAPI_SCOPE ?? "CurrentUser") : undefined,
    host: env.WITNESS_HOST ?? "127.0.0.1", port: Number(env.WITNESS_PORT ?? 8441),
    ratePerMinute: Number(env.WITNESS_RATE_PER_MINUTE ?? 30), maxBody: Number(env.WITNESS_MAX_BODY_BYTES ?? 65_536), trustProxy: env.WITNESS_TRUST_PROXY === "1",
  });
  process.stdout.write(`${JSON.stringify({ t: new Date().toISOString(), event: w.created ? "key_created" : "started", listening: w.url, vkey: w.vkey, pin: "give this vkey to Purser's verifier (it is public)" })}\n`);
  const stop = () => { w.close().then(() => process.exit(0)); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { process.stderr.write(`${JSON.stringify({ t: new Date().toISOString(), event: "failed", error: String(e?.message ?? e) })}\n`); process.exit(1); });
}
