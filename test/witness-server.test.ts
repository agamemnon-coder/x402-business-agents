// The owner's witness service (witness-server/; docs/security/witness-vps.md), run on 127.0.0.1 only: its key made at
// the first start (0600, never printed, never in an answer or a log line), its public key printed for pinning, the
// add-checkpoint endpoint Purser's publisher talks to, the monitoring and health endpoints, its rate limit and body
// limit, and the optional DPAPI protection (with a stand-in protector: there is no Windows here). And the deployment
// files: the Windows installer's pins, ACLs, service account and firewall; the optional Dockerfile's pinned base.
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { addCheckpointBody, checkpointText, consistencyProof, formatVkey, httpWitness, leafHashOf, logSignatureLine, parseNote, parseVkey, readCheckpointText, treeHash, verifyNoteSig } from "../src/witness/tlog.js";
import { logVkey } from "../src/witness/keys.js";
import { loadOrCreateKey, startWitness } from "../witness-server/server.mjs";
import { originHash } from "../witness-server/witness.mjs";

const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "witness-server-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const ORIGIN = "purser.test/heads";
const logKey = generateKeyPairSync("ed25519").privateKey;
const LOG_VKEY = formatVkey(logVkey(ORIGIN, logKey));
const leaves = (n: number) => Array.from({ length: n }, (_, i) => leafHashOf(Buffer.from(`batch ${i}`)));
const note = (all: Buffer[]) => { const t = checkpointText(ORIGIN, all.length, treeHash(all)); return `${t}\n${logSignatureLine(ORIGIN, logKey, t)}`; };

async function service(dir: string, o: { ratePerMinute?: number; maxBody?: number; trustProxy?: boolean } = {}) {
  const lines: Record<string, unknown>[] = [];
  const w = await startWitness({ name: "witness.example.fr/purser", logs: LOG_VKEY, dataDir: dir, port: 0, log: (l) => lines.push(l), ...o });
  return { ...w, lines };
}

describe("the witness service", () => {
  it("makes its key at the first start (0600), keeps it across restarts, and answers add-checkpoint with a cosignature Purser verifies", async () => {
    const dir = join(tmp, "a");
    const s = await service(dir);
    try {
      expect(s.created).toBe(true);
      const keyFile = join(dir, "witness.key");
      if (process.platform !== "win32") expect(statSync(keyFile).mode & 0o077).toBe(0);
      expect(readFileSync(join(dir, "witness.vkey"), "utf8").trim()).toBe(s.vkey);
      const seed = readFileSync(keyFile, "utf8").trim();
      expect(seed).toMatch(/^[0-9a-f]{64}$/);
      const client = httpWitness("witness.example.fr/purser", s.url);
      const all = leaves(3);
      const res = await client.addCheckpoint(addCheckpointBody(0, [], note(all)));
      expect(res.status).toBe(200);
      const cp = readCheckpointText(checkpointText(ORIGIN, 3, treeHash(all)))!;
      expect(verifyNoteSig(cp, parseNote(`x\n\n${res.body}`)!.sigs[0]!, parseVkey(s.vkey)).ok).toBe(true);
      const more = leaves(5);
      expect((await client.addCheckpoint(addCheckpointBody(3, consistencyProof(3, more), note(more)))).status).toBe(200);
      const stale = await client.addCheckpoint(addCheckpointBody(3, consistencyProof(3, more), note(more)));
      expect(stale).toEqual({ status: 409, body: "5\n" });
      const mon = await fetch(`${s.url}/${originHash(ORIGIN)}/checkpoint`);
      expect(mon.status).toBe(200);
      expect(await mon.text()).toContain(`${ORIGIN}\n5\n`);
      expect((await fetch(`${s.url}/${"0".repeat(64)}/checkpoint`)).status).toBe(404);
      // Nothing it answers or logs holds the key; every log line is method, path, status, time.
      const health = (await (await fetch(`${s.url}/healthz`)).json()) as Record<string, unknown>;
      expect(health).toEqual({ status: "ok", name: "witness.example.fr/purser", vkey: s.vkey, logs: 1 });
      const said = JSON.stringify(s.lines) + JSON.stringify(health) + res.body;
      expect(said).not.toContain(seed);
      for (const l of s.lines) expect(Object.keys(l).every((k) => ["t", "method", "path", "status", "ms", "origin"].includes(k))).toBe(true);
    } finally { await s.close(); }
    const again = await service(dir);
    try {
      expect(again.created).toBe(false);
      expect(again.vkey).toBe(s.vkey);
      // Its state was kept: it still holds size 5.
      const all = leaves(5);
      expect((await httpWitness("w", again.url).addCheckpoint(addCheckpointBody(0, [], note(all)))).status).toBe(409);
    } finally { await again.close(); }
  });

  it("strangers from many networks do not keep the log's publisher waiting; its old checkpoint makes nobody a publisher", async () => {
    const s = await service(join(tmp, "strangers"), { ratePerMinute: 6, trustProxy: true });
    const from = async (ip: string, path: string, body?: string) => (await fetch(`${s.url}${path}`, { headers: { "x-forwarded-for": ip }, ...(body === undefined ? {} : { method: "POST", body }) })).status;
    try {
      const three = leaves(3), five = leaves(5);
      expect(await from("192.0.2.10", "/add-checkpoint", addCheckpointBody(0, [], note(three)))).toBe(200);
      expect(await from("203.0.113.9", "/add-checkpoint", addCheckpointBody(3, [], note(three)))).toBe(200); // sent again by a stranger
      // One machine's whole /64 is one client.
      const v6: number[] = [];
      for (let i = 1; i <= 9; i++) v6.push(await from(`2001:db8:0:1::${i}`, "/vkey"));
      expect(v6).toEqual([200, 200, 200, 200, 200, 200, 429, 429, 429]);
      for (let a = 1; a <= 12; a++) for (let i = 0; i < 6; i++) await from(`198.51.100.${a}`, "/vkey");
      expect(await from("192.0.2.77", "/vkey")).toBe(429); // the strangers' total is used up
      expect(await from("203.0.113.9", "/vkey")).toBe(429);
      expect(await from("192.0.2.10", "/add-checkpoint", addCheckpointBody(3, consistencyProof(3, five), note(five)))).toBe(200);
    } finally { await s.close(); }
  });

  it("limits each client's rate (429 with Retry-After) and the size of a body (413); health is never limited", async () => {
    const s = await service(join(tmp, "b"), { ratePerMinute: 3, maxBody: 2048 });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await fetch(`${s.url}/vkey`)).status);
      expect(codes).toEqual([200, 200, 200, 429, 429]);
      const r = await fetch(`${s.url}/vkey`);
      expect(r.headers.get("retry-after")).toMatch(/^\d+$/);
      expect((await fetch(`${s.url}/healthz`)).status).toBe(200);
    } finally { await s.close(); }
    const t = await service(join(tmp, "c"), { maxBody: 512 });
    try {
      const big = await fetch(`${t.url}/add-checkpoint`, { method: "POST", body: "x".repeat(4096) }).then((r) => r.status, () => 413);
      expect(big).toBe(413);
      expect((await fetch(`${t.url}/add-checkpoint`)).status).toBe(405);
      expect((await fetch(`${t.url}/nothing`)).status).toBe(404);
    } finally { await t.close(); }
  });

  it("refuses to start without a log to witness, and keeps a DPAPI-protected key as a blob (Windows; a stand-in here)", async () => {
    await expect(startWitness({ name: "w.example/x", logs: "", dataDir: join(tmp, "d"), port: 0 })).rejects.toThrow(/names no log/);
    const calls: string[] = [];
    const protector = { protect: async (b: Buffer) => { calls.push("protect"); return Buffer.concat([Buffer.from("BLOB"), Buffer.from(b).reverse()]); }, unprotect: async (b: Buffer) => { calls.push("unprotect"); return Buffer.from(b.subarray(4)).reverse(); } };
    const dir = join(tmp, "e");
    mkdirSync(dir, { recursive: true });
    const first = await loadOrCreateKey(dir, "ml-dsa-44", protector);
    expect(first.file).toMatch(/witness\.key\.dpapi$/);
    const second = await loadOrCreateKey(dir, "ml-dsa-44", protector);
    expect(second.created).toBe(false);
    expect(second.key).toEqual(first.key);
    expect(calls).toEqual(["protect", "unprotect"]);
    expect(Buffer.from(readFileSync(first.file, "utf8").trim(), "base64").subarray(0, 4).toString()).toBe("BLOB");
  });
});

describe("the deployment files", () => {
  const ps1 = readFileSync("witness-server/windows/install-witness.ps1", "utf8");
  it("the Windows installer pins each download by SHA-256 and refuses a mismatch", () => {
    const pins = [...ps1.matchAll(/Url = '(https:\/\/[^']+)'; Sha256 = '([0-9a-f]{64})'/g)].map((m) => m[1]);
    expect(pins).toEqual([
      "https://nodejs.org/dist/v24.23.0/node-v24.23.0-win-x64.zip",
      "https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe",
      "https://github.com/caddyserver/caddy/releases/download/v2.11.2/caddy_2.11.2_windows_amd64.zip",
    ]);
    expect(ps1).toMatch(/Get-FileHash -Algorithm SHA256/);
    expect(ps1).toMatch(/SHA-256 mismatch .*: refused/);
    expect(ps1).toMatch(/npm\.cmd'\) ci --omit=dev --ignore-scripts/);
  });

  it("runs the service as its own virtual account, ACLs the data directory (no inheritance), opens only 443", () => {
    expect(ps1).toMatch(/\$Account = "NT SERVICE\\\$Service"/);
    expect(ps1).toMatch(/sc\.exe config \$Id obj= \$Who/);
    expect(ps1).toMatch(/sc\.exe privs \$Id SeChangeNotifyPrivilege/);
    expect(ps1).toMatch(/icacls\.exe \$Path \/inheritance:r \/grant:r "\$\{Who\}:\(OI\)\(CI\)M" "\*S-1-5-18:\(OI\)\(CI\)F"/);
    const opened = [...ps1.matchAll(/New-NetFirewallRule[^\n]*-Action Allow[^\n]*/g)].map((m) => m[0]);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/-LocalPort 443 -Program/);
    expect(ps1).toMatch(/-LocalPort \$Port -Action Block/);
    expect(ps1).toMatch(/WITNESS_HOST" value="127\.0\.0\.1"/);
    // No secret is ever typed, stored or printed by the installer.
    expect(ps1).not.toMatch(/ConvertTo-SecureString|Read-Host|-Credential|-Password|witness\.key/i);
  });

  it("Caddy proxies /witness/* to the local port with a body limit, over 443 alone; the Dockerfile's base is pinned by digest, non-root", () => {
    const block = readFileSync("witness-server/windows/Caddyfile.witness", "utf8");
    expect(block).toMatch(/handle_path \/witness\/\* \{[\s\S]*max_size 64KB[\s\S]*reverse_proxy 127\.0\.0\.1:8441/);
    const caddy = readFileSync("witness-server/windows/Caddyfile", "utf8");
    expect(caddy).toMatch(/auto_https disable_redirects/);
    expect(caddy).toMatch(/disable_http_challenge/);
    const docker = readFileSync("witness-server/Dockerfile", "utf8");
    expect(docker).toMatch(/^FROM node:[\d.]+-alpine[\d.]+@sha256:[0-9a-f]{64}$/m);
    expect(docker).toMatch(/^USER node$/m);
    expect(docker).toMatch(/--read-only/);
    const pkg = JSON.parse(readFileSync("witness-server/package.json", "utf8")) as { dependencies: Record<string, string> };
    const root = JSON.parse(readFileSync("package.json", "utf8")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies).toEqual({ "@noble/post-quantum": root.dependencies["@noble/post-quantum"] });
  });
});
