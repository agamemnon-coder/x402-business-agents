// purser-fetchd: everything Purser OS reads from outside, in one unprivileged program (user purser-fetch, a timer
// every 5 minutes; no capabilities, no devices, no writes but its state directory). Its only way out is the fetch proxy
// (purser-egress --fetch, 127.0.0.1:8452), whose allowlist settingsd writes from Settings: api.github.com and
// release-assets.githubusercontent.com (Repository, Updates), the Purser Cloud host (Guard), the SIEM endpoint. Its
// tokens are systemd credentials sealed to the TPM (LoadCredentialEncrypted=); it never logs a header, a token or an
// answer's body, only what it fetched and whether it worked.
//
//   job        on when (fetch.conf)        writes
//   repo       GITHUB=yes + a token        /var/lib/purser/fetch/repo.json       (github.ts)
//   updates    UPDATES_GITHUB=yes          /var/lib/purser/fetch/updates.json    (updates.ts; the token is optional)
//   cloud      CLOUD_GUARD=yes + a token   /var/lib/purser/fetch/cloud.json      (cloudguard.ts)
//   siem       SIEM=otlp|syslog-tls        the endpoint; a cursor in the state directory (admin.ts formats)
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect as tlsConnect } from "node:tls";
import { parsePublicKey } from "../../../src/crypto/lms/signer.js";
import { otlpBody, syslogBody } from "./admin.js";
import { outgoing, peopleOf, type RawEvent } from "./outgoing.js";
import { cloudGuard, type CloudGuard } from "./cloudguard.js";
import { readCloudHost } from "./egress.js";
import { repoSnapshot } from "./github.js";
import { proxiedDownload, proxiedRequest, tunnel, type Get } from "./net.js";
import { HOSTNAME } from "./settings.js";
import { API_HOST, ASSET_HOST, githubCheck, KEYS, REPO } from "./updates.js";

export const STATE_DIR = "/var/lib/purser/fetch";
export const PROXY = { host: "127.0.0.1", port: 8452 };
const read = (p: string) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
const conf = (text: string, k: string) => new RegExp(`^${k}=(.*)$`, "m").exec(text)?.[1]?.trim() ?? "";

export interface FetchConf { github: boolean; cloudGuard: boolean; updatesGithub: boolean; siem: "" | "otlp" | "syslog-tls"; siemEndpoint: { host: string; port: number } | null }
export function parseFetchConf(text: string): FetchConf {
  const ep = /^([a-z0-9.-]+):([0-9]{1,5})$/.exec(conf(text, "SIEM_ENDPOINT"));
  const siem = conf(text, "SIEM");
  return {
    github: conf(text, "GITHUB") === "yes", cloudGuard: conf(text, "CLOUD_GUARD") === "yes", updatesGithub: conf(text, "UPDATES_GITHUB") === "yes",
    siem: siem === "otlp" || siem === "syslog-tls" ? siem : "",
    siemEndpoint: ep && HOSTNAME.test(ep[1]!) ? { host: ep[1]!, port: Number(ep[2]) } : null,
  };
}

function save(dir: string, name: string, v: unknown): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.part`), `${JSON.stringify(v)}\n`, { mode: 0o644 });
  renameSync(join(dir, `${name}.part`), join(dir, name));
}

export interface FetchEnv { dir: string; cred: (name: string) => string; get: Get; now: () => Date; log: (e: Record<string, unknown>) => void; journal: (cursor: string) => { events: RawEvent[]; cursor: string }; send: (c: FetchConf, payload: string) => Promise<boolean> }

export async function runJobs(c: FetchConf, env: FetchEnv, o: { cloudHost: string; current: string; floor: string; channel: "stable" | "candidate"; host: string }): Promise<void> {
  const net = { proxy: PROXY };
  if (c.github) {
    const token = env.cred("purser-fetch.github-token");
    const snap = token ? await repoSnapshot(env.get, net, { token, running: o.current, now: env.now }) : { checked_at: env.now().toISOString(), ok: false, detail: "No GitHub token is sealed on this machine (Settings, Integrations)." };
    save(env.dir, "repo.json", snap);
    env.log({ event: "fetch.repo", ok: snap.ok });
  }
  if (c.updatesGithub) {
    let trust = null; try { trust = JSON.parse(read(KEYS.sigstore)); } catch { /* none in this image */ }
    let hssPub: Buffer | null = null; try { hssPub = Buffer.from(parsePublicKey(read(KEYS.hss))); } catch { /* none pinned in this image */ }
    const r = await githubCheck(env.get, net, { token: env.cred("purser-fetch.github-token") || undefined, current: o.current, floor: o.floor, channel: o.channel, now: env.now,
      keys: { slhPub: read(KEYS.slh) || null, hssPub, trust } });
    save(env.dir, "updates.json", r);
    env.log({ event: "fetch.updates", verified: r.verified, release: r.release?.version ?? "" });
  }
  if (c.cloudGuard) {
    let previous: CloudGuard | null = null; try { previous = JSON.parse(read(join(env.dir, "cloud.json"))) as CloudGuard; } catch { /* first */ }
    const g = await cloudGuard(env.get, net, { host: o.cloudHost, token: env.cred("purser-fetch.cloud-token"), now: env.now, previous });
    save(env.dir, "cloud.json", g);
    env.log({ event: "fetch.cloud", ok: g.ok, guard: g.guard.deployed });
  }
  if (c.siem && c.siemEndpoint) {
    const cursor = read(join(env.dir, "siem.cursor")).trim();
    const { events, cursor: next } = env.journal(cursor);
    if (events.length) {
      const people = peopleOf(read("/etc/passwd"));
      const payload = c.siem === "otlp" ? otlpBody(events, o.host, people) : syslogBody(events, o.host, people);
      const ok = await env.send(c, payload);
      if (ok) { mkdirSync(env.dir, { recursive: true }); writeFileSync(join(env.dir, "siem.cursor"), next); }
      save(env.dir, "siem.json", { at: env.now().toISOString(), ok, sent: ok ? events.length : 0, endpoint: `${c.siemEndpoint.host}:${c.siemEndpoint.port}`, protocol: c.siem });
      env.log({ event: "fetch.siem", ok, events: events.length });
    }
  }
}

/** The SIEM transport: OTLP/HTTP (POST /v1/logs) or syslog over TLS, both through the fetch proxy, TLS verified. */
export const sendSiem = async (c: FetchConf, payload: string): Promise<boolean> => {
  if (!c.siemEndpoint) return false;
  const { host, port } = c.siemEndpoint;
  try {
    if (c.siem === "otlp") {
      const r = await proxiedRequest(`https://${host}:${port}/v1/logs`, { proxy: PROXY, method: "POST", body: payload, headers: { "Content-Type": "application/json" } });
      return r.status >= 200 && r.status < 300;
    }
    const raw = await tunnel(PROXY, host, port);
    return await new Promise<boolean>((resolve) => {
      const s = tlsConnect({ socket: raw, servername: host, minVersion: "TLSv1.2", rejectUnauthorized: true }, () => s.end(payload, () => resolve(true)));
      s.on("error", () => resolve(false));
    });
  } catch { return false; }
};

const SIEM_UNITS = ["-u", "purser-*", "-u", "usbguard.service", "-u", "nftables.service"];
export function journalSince(cursor: string, which: readonly string[] = SIEM_UNITS): { events: RawEvent[]; cursor: string } {
  const args = ["-o", "json", "--no-pager", "-n", "500", ...which, "--show-cursor"];
  if (/^[A-Za-z0-9=;_-]{8,400}$/.test(cursor)) args.push(`--after-cursor=${cursor}`);
  const r = spawnSync("journalctl", args, { encoding: "utf8", timeout: 20_000, maxBuffer: 8 << 20 });
  let next = cursor;
  const events: RawEvent[] = [];
  for (const l of (r.stdout ?? "").split("\n")) {
    if (l.startsWith("-- cursor: ")) { next = l.slice(11).trim(); continue; }
    try { const e = JSON.parse(l) as Record<string, unknown>; events.push({ ts: Number(e.__REALTIME_TIMESTAMP ?? 0) / 1000, unit: String(e._SYSTEMD_UNIT ?? e.SYSLOG_IDENTIFIER ?? ""), priority: Number(e.PRIORITY ?? 6), message: e.MESSAGE }); } catch { /* not an entry */ }
  }
  return { events, cursor: next };
}

/** purser-update-install@<version>: every file SHA256SUMS lists, downloaded and checked against it, for purser-update. */
export async function download(version: string, token: string): Promise<void> {
  if (!/^[0-9]+(\.[0-9]+){1,4}$/.test(version)) throw new Error("not a version");
  const verified = JSON.parse(read(join(STATE_DIR, "updates.json")) || "{}") as { verified?: boolean; release?: { version?: string; tag?: string } };
  if (!verified.verified || verified.release?.version !== version) throw new Error(`${version} is not the release the Updates centre verified`);
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const rel = JSON.parse((await proxiedRequest(`https://${API_HOST}/repos/${REPO}/releases/tags/${encodeURIComponent(verified.release.tag ?? "")}`, { proxy: PROXY, headers })).body.toString("utf8")) as { assets: { id: number; name: string }[] };
  const dir = join(STATE_DIR, "release", version);
  mkdirSync(dir, { recursive: true });
  const get = async (name: string) => {
    const a = rel.assets.find((x) => x.name === name);
    if (!a || !/^[A-Za-z0-9._+-]{1,200}$/.test(name)) throw new Error(`the release has no ${name}`);
    return proxiedDownload(`https://${API_HOST}/repos/${REPO}/releases/assets/${a.id}`, { proxy: PROXY, headers: { ...headers, Accept: "application/octet-stream" }, allow: [ASSET_HOST] }, join(dir, name));
  };
  for (const n of ["SHA256SUMS", "SHA256SUMS.slh-dsa.sig", "timestamp.json", "snapshot.json", "targets.json"]) await get(n);
  // Only a release that has them: purser-update-verify refuses one that lacks what this image pins a key for.
  for (const a of rel.assets) if (a.name === "SHA256SUMS.hss.sig" || /^[A-Za-z0-9._-]{1,100}\.purser-attestation$/.test(a.name)) await get(a.name);
  for (const m of read(join(dir, "SHA256SUMS")).matchAll(/^([0-9a-f]{64}) {2}(\S+)$/gm)) {
    const r = await get(m[2]!);
    if (r.sha256 !== m[1]) throw new Error(`${m[2]} does not match SHA256SUMS: refused`);
  }
  process.stdout.write(`PURSER_FETCH_EVENT=${JSON.stringify({ event: "fetch.release", version, ok: true })}\n`);
}

/**
 * P06-032: the journal for the Security agent on N1. systemd-journal-upload sends what it reads as it is, so it reads
 * only the journal's namespace "outgoing", and only this writes there: each new line of the whole journal, cleaned
 * (./outgoing.ts), as one line of JSON. The cursor moves only once the lines were taken. `write`: systemd-cat.
 */
export function outgoingLog(o: { dir: string; journal: (cursor: string) => { events: RawEvent[]; cursor: string }; write: (text: string) => boolean; names: readonly string[]; rounds?: number }): { sent: number; ok: boolean } {
  let sent = 0;
  for (let n = 0; n < (o.rounds ?? 20); n++) {
    const at = read(join(o.dir, "outgoing.cursor")).trim(), { events, cursor } = o.journal(at);
    if (!events.length || cursor === at) break;
    if (!o.write(outgoing(events, { names: o.names }).map((e) => `${JSON.stringify({ at: new Date(e.ts).toISOString(), unit: e.unit, priority: e.priority, message: e.message.slice(0, 4000) })}\n`).join(""))) return { sent, ok: false };
    mkdirSync(o.dir, { recursive: true });
    writeFileSync(join(o.dir, "outgoing.cursor"), cursor);
    sent += events.length;
  }
  return { sent, ok: true };
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  if (argv[0] === "--download") { const d = process.env.CREDENTIALS_DIRECTORY ?? ""; await download(argv[1] ?? "", d ? read(join(d, "purser-fetch.github-token")).trim() : ""); return; }
  if (argv[0] === "--outgoing-log") {
    const r = outgoingLog({ dir: process.env.STATE_DIRECTORY ?? "/var/lib/purser/outgoing", journal: (at) => journalSince(at, []), names: peopleOf(read("/etc/passwd")),
      write: (text) => spawnSync("systemd-cat", ["--namespace=outgoing", "--identifier=purser-outgoing"], { input: text, timeout: 20_000 }).status === 0 });
    if (!r.ok) { process.stderr.write("purser-outgoing-log: the lines were not taken; they are tried again\n"); process.exitCode = 1; }
    return;
  }
  const c = parseFetchConf(read("/etc/purser/fetch.conf"));
  const credDir = process.env.CREDENTIALS_DIRECTORY ?? "";
  const osr = read("/usr/lib/os-release");
  const upd = read("/etc/purser/update.conf");
  await runJobs(c, {
    dir: STATE_DIR, get: proxiedRequest, now: () => new Date(),
    cred: (n) => (credDir ? read(join(credDir, n)).trim() : ""),
    log: (e) => process.stdout.write(`PURSER_FETCH_EVENT=${JSON.stringify(e)}\n`),
    journal: journalSince, send: sendSiem,
  }, {
    cloudHost: readCloudHost(), current: /^IMAGE_VERSION=(.*)$/m.exec(osr)?.[1]?.replace(/"/g, "") ?? "",
    floor: read("/var/lib/purser/update/version-floor").trim(), channel: /^CHANNEL=candidate$/m.test(upd) ? "candidate" : "stable",
    host: read("/etc/hostname").trim() || "purser-security",
  });
}
