// purser-turnstone.mjs: the root and service halves of Turnstone's sandbox (../src/turnstone.ts, ../TURNSTONE.md).
//   prepare <owner>     root, purser-turnstone@<owner>.service's ExecStartPre=+: refuses while stopped by Lockdown Mode
//                       or by root; checks the app the owner's launcher named (owner, mode, every directory above),
//                       records its and its folder's SHA-256 (a change is warned about), binds the owner's Wayland socket
//                       and writes the run's environment file.
//   cleanup <owner>     root, ExecStopPost=+: the bind and the socket's ACL taken away again.
//   guard-stop <by> <why>  root (Lockdown Mode, or an administrator; Purser's guard does not call it yet): leaves the stop mark, stops every instance now.
//   relay-check         root, purser-turnstone-mcp-relay.service's ExecStartPre=+: 127.0.0.1:8481 is the owner's listener.
//   egress              purser-turnstone-egress.service: the HTTPS proxy, the owner's allowlist on 443 only.
//   mcp                 purser-turnstone-mcp.service (the desktop user's): Purser's read tools for Turnstone, logged.
//   unpack <deb> <dir>  root (run0): the Linux build's .deb unpacked root-owned into <dir> (never downloaded here).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, chownSync, closeSync, constants, createReadStream, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { createEgress } from "../../shell/src/egress.js";
import { CONNECTOR_STATE_FILE, loadConnectors } from "../src/agentConnectors.js";
import { defaults, Settings } from "../src/config.js";
import { askSocket, credential, proxiedHttp, readJson, writeAtomic } from "../src/io.js";
import { LOCKDOWN_FILE, readLockdown } from "../src/lockdown.js";
import {
  checkTurnstoneApp, checkTurnstoneTree, decideTurnstoneMcp, filterTurnstoneTools, type FileInfo, openOwnerSocket, OWNER_NAME, parseTurnstoneAllow,
  parseTurnstoneRequest, rateLimited, readStopMark, recordTurnstoneApp, stopMark, type TreeEntry, treeDigest, treeRootOf, TURNSTONE_ALLOW_DEFAULT,
  TURNSTONE_ALLOW_FILE, TURNSTONE_EGRESS_PORT, TURNSTONE_MCP_PORT, TURNSTONE_RECORD, TURNSTONE_RUN, TURNSTONE_STOP_MARK, TURNSTONE_USER, waylandBind,
  writeNoFollow, mcpListenerUid, parseNftCounter, TURNSTONE_BLOCKED, TURNSTONE_BLOCKED_LIVE, type BlockedRecord,
} from "../src/turnstone.js";

const say = (e: Record<string, unknown>) => process.stdout.write(`PURSER_TURNSTONE_EVENT=${JSON.stringify({ ...e, at: new Date().toISOString() })}\n`);
const fail = (why: string): never => { process.stderr.write(`purser-turnstone: ${why}\n`); say({ event: "turnstone.refused", why }); process.exit(1); };
/** util-linux mount, given the checked handle as fd 3 (spawnSync stdio), never the path. */
const MOUNT = "/usr/bin/mount";
const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: "utf8", timeout: 20_000 });
const text = (p: string): string | null => { try { return readFileSync(p, "utf8"); } catch { return null; } };
const idOf = (name: string, flag: "-u" | "-g" = "-u"): number => { const r = run("id", [flag, name]); const n = Number(r.stdout.trim()); return r.status === 0 && Number.isInteger(n) ? n : fail(`no user ${name}`); };
const info = (p: string): FileInfo | null => {
  try { const s = lstatSync(p); return { type: s.isSymbolicLink() ? "link" : s.isFile() ? "file" : s.isDirectory() ? "dir" : s.isSocket() ? "socket" : "other", uid: s.uid, gid: s.gid, mode: s.mode & 0o7777 }; } catch { return null; }
};
const sha256File = (p: string) => new Promise<string>((resolve, reject) => { const h = createHash("sha256"); createReadStream(p).on("data", (c) => h.update(c)).on("end", () => resolve(h.digest("hex"))).on("error", reject); });
/** A small file of the owner's, read without following a link or blocking on a FIFO, checked on the handle. */
const readOwnerFile = (p: string, uid: number): string | null => {
  let fd: number;
  try { fd = openSync(p, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch { return null; }
  try { const st = fstatSync(fd); if (!st.isFile() || st.uid !== uid || st.size > 4096) return null; const b = Buffer.alloc(st.size); readSync(fd, b, 0, st.size, 0); return b.toString("utf8"); } finally { closeSync(fd); }
};
/** The program's own folder, walked without following a link: each entry checked and hashed (resources/app.asar too). */
const walkTree = (root: string): TreeEntry[] => {
  const out: TreeEntry[] = [];
  const go = (rel: string) => {
    if (out.length > 50_000) return;
    const full = rel ? `${root}/${rel}` : root, i = info(full);
    if (!i) return;
    out.push({ rel: rel || ".", info: i, sha256: i.type === "file" ? createHash("sha256").update(readFileSync(full)).digest("hex") : null, link: i.type === "link" ? readlinkSync(full) : null });
    if (i.type === "dir") for (const n of readdirSync(full).sort()) go(rel ? `${rel}/${n}` : n);
  };
  go("");
  return out;
};
const ownerOf = (a: string | undefined): string => (a && OWNER_NAME.test(a) ? a : fail("usage: purser-turnstone.mjs prepare|cleanup <owner's user name>"));

async function prepare(owner: string): Promise<void> {
  if (readStopMark(text(TURNSTONE_STOP_MARK))) fail("stopped by Lockdown Mode or by root: lift the stop in Settings, Privacy (PIN and key)");
  if (readLockdown(text(LOCKDOWN_FILE)).on) { writeStopMark("lockdown", "Lockdown Mode is on"); fail("Lockdown Mode is on"); }
  const uid = idOf(owner);
  if (!run("id", ["-nG", owner]).stdout.split(/\s+/).includes("purser-desktop")) fail(`${owner} is not a Purser desktop user`);
  // The owner's request, in the owner's own runtime directory: a file of the owner's, never a link.
  const reqText = readOwnerFile(`/run/user/${uid}/purser/turnstone.request`, uid);
  if (reqText === null) fail("no request from the owner's launcher: start it with purser-turnstone start");
  const req = parseTurnstoneRequest(reqText);
  if (!req.ok) return fail(req.reason);
  const tuid = idOf(TURNSTONE_USER), tgid = idOf(TURNSTONE_USER, "-g");
  const app = checkTurnstoneApp(req.app, { lstat: info, realpath: (p) => { try { return realpathSync(p); } catch { return null; } } }, tuid);
  if (!app.ok) return fail(`${req.app}: ${app.reason}`);
  // The program's folder (resources/app.asar and the libraries beside it): root's or Turnstone's, nobody else can write it.
  const root = treeRootOf(app.path), tree = root ? walkTree(root) : null;
  const treeBad = tree ? checkTurnstoneTree(tree, tuid) : null;
  if (treeBad) return fail(`${root}: ${treeBad}`);
  // Their SHA-256, against the record: the first start records them, a change is warned about (an update, or not).
  const rec = recordTurnstoneApp(text(TURNSTONE_RECORD), app.path, await sha256File(app.path), new Date(), tree ? treeDigest(tree, (x) => createHash("sha256").update(x).digest("hex")) : null);
  mkdirSync("/var/lib/purser/turnstone", { recursive: true, mode: 0o755 });
  writeAtomic(TURNSTONE_RECORD, `${JSON.stringify(rec.record, null, 2)}\n`, 0o644);
  say({ event: `turnstone.app_${rec.event}`, path: app.path, sha256: rec.record.sha256 });
  if (rec.warning) process.stderr.write(`purser-turnstone: WARNING: ${rec.warning}\n`);
  // The owner's one Wayland socket, bound for this run. Opened once without following a link and checked on that handle
  // (a socket, the owner's); the bind is of that handle (/proc/self/fd/3, mount -c: no second look at the path). The ACL
  // that lets purser-turnstone connect is set AS THE OWNER, so a path swapped for a link reaches only the owner's files.
  const b = waylandBind(uid, req.wayland, owner);
  if (!b) return fail("the owner's Wayland socket is not there: Turnstone runs in a Wayland session only");
  const sock = openOwnerSocket(b.source, uid);
  if (!sock.ok) return fail(`the owner's Wayland socket: ${sock.reason}`);
  const gid = idOf(owner, "-g");
  try {
    const dir = join(TURNSTONE_RUN, owner);
    mkdirSync(dir, { recursive: true, mode: 0o750 }); chownSync(dir, 0, tgid); chmodSync(dir, 0o750);
    run("umount", [b.target]);
    closeSync(openSync(b.target, "a", 0o600));
    if (run("setpriv", [`--reuid=${uid}`, `--regid=${gid}`, "--clear-groups", "--no-new-privs", "setfacl", "-P", "-m", `u:${TURNSTONE_USER}:rw`, b.source]).status !== 0) fail("setfacl failed: the window cannot be given to the sandbox");
    const m = spawnSync(MOUNT, ["-c", "--bind", "/proc/self/fd/3", b.target], { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe", sock.fd] });
    if (m.status !== 0) fail("the Wayland socket could not be bound for the sandbox");
  } finally { closeSync(sock.fd); }
  const dir = join(TURNSTONE_RUN, owner);
  run(TURNSTONE_BLOCKED_LIVE[0], [...TURNSTONE_BLOCKED_LIVE.slice(1, 5), "reset", ...TURNSTONE_BLOCKED_LIVE.slice(6)]);
  writeFileSync(join(dir, "launch.env"), `PURSER_TURNSTONE_APP=${app.path}\nWAYLAND_DISPLAY=${b.target}\n`, { mode: 0o644 });
  say({ event: "turnstone.prepared", owner });
}

function cleanup(owner: string): void {
  const dir = join(TURNSTONE_RUN, owner);
  run("umount", [join(dir, "wayland-0")]);
  rmSync(join(dir, "launch.env"), { force: true });
  // What its namespace blocked this run (counted there, never logged: see renderTurnstoneNsNft), kept for Settings.
  const c = parseNftCounter(run(TURNSTONE_BLOCKED_LIVE[0], [...TURNSTONE_BLOCKED_LIVE.slice(1)]).stdout);
  if (c) {
    const rec: BlockedRecord = { schema: "purser.turnstone-blocked/v1", at: new Date().toISOString(), owner, ...c };
    mkdirSync("/var/lib/purser/turnstone", { recursive: true, mode: 0o755 });
    writeAtomic(TURNSTONE_BLOCKED, `${JSON.stringify(rec)}\n`, 0o644);
    say({ event: "turnstone.blocked_this_run", ...c });
  }
  const uid = Number(run("id", ["-u", owner]).stdout.trim());
  if (Number.isInteger(uid) && uid >= 1000) {
    let names: string[] = [];
    try { names = readdirSync(`/run/user/${uid}`).filter((n) => /^wayland-[0-9]{1,2}$/.test(n)); } catch { /* the session is gone */ }
    const gid = Number(run("id", ["-g", owner]).stdout.trim());
    // As the owner, never as root: a name swapped for a link reaches only the owner's own files.
    if (Number.isInteger(gid)) for (const n of names) run("setpriv", [`--reuid=${uid}`, `--regid=${gid}`, "--clear-groups", "--no-new-privs", "setfacl", "-P", "-x", `u:${TURNSTONE_USER}`, `/run/user/${uid}/${n}`]);
  }
  say({ event: "turnstone.cleaned", owner });
}

/** The mark lives in the gate's directory (purser-gate owns it, so only the gate can lift it): written by root without
 *  following a link the gate's user could plant there (writeNoFollow). */
/** purser-turnstone-mcp-relay.service's ExecStartPre=+: the relay carries Turnstone's MCP traffic only to a listener on
 *  the host's 127.0.0.1:8481 that is a Purser desktop user's (the owner's purser-turnstone-mcp), never to a squatter. */
function relayCheck(): void {
  const uid = mcpListenerUid(text("/proc/net/tcp") ?? "");
  if (uid === null) fail("nothing listens on 127.0.0.1:8481: start Turnstone with purser-turnstone start");
  if (uid! < 1000 || !run("id", ["-nG", String(uid)]).stdout.split(/\s+/).includes("purser-desktop")) fail(`127.0.0.1:8481 is held by uid ${uid}, not a Purser desktop user: the MCP relay refuses`);
}

function writeStopMark(by: "guard" | "lockdown", why: string): void {
  try { writeNoFollow(TURNSTONE_STOP_MARK, `${JSON.stringify(stopMark(by, why, new Date()))}\n`, 0o644); } catch (e) { process.stderr.write(`purser-turnstone: the stop mark could not be written safely (${(e as Error).message.slice(0, 120)})\n`); }
}

function guardStop(by: string | undefined, why: string): void {
  if (process.getuid?.() !== 0) fail("guard-stop is root's (Lockdown Mode, an administrator); to stop it yourself: purser-turnstone stop");
  // From purser-lockdown.service, which also runs at boot while the state file says off: only a Lockdown Mode that is on stops it.
  if (by === "lockdown" && !readLockdown(text(LOCKDOWN_FILE)).on) { say({ event: "turnstone.lockdown_off_nothing_stopped" }); return; }
  writeStopMark(by === "lockdown" ? "lockdown" : "guard", why || "stopped by root");
  run("systemctl", ["stop", "--no-block", "purser-turnstone@*.service"]);
  say({ event: "turnstone.guard_stopped", by, why: why.slice(0, 200) });
}

function egress(): void {
  const { hosts, refused } = parseTurnstoneAllow(text(TURNSTONE_ALLOW_FILE) ?? text(TURNSTONE_ALLOW_DEFAULT));
  for (const l of refused) say({ event: "turnstone.allowlist_line_ignored", line: l });
  const log = rateLimited((e) => say({ ...e, event: e.event === "egress.refused" ? "turnstone.egress_refused" : e.event }), 30);
  const server = createEgress({ host: "", allow: hosts.map((host) => ({ host, port: 443 })), state: "/run/purser-turnstone-egress/state.json", log });
  if (process.env.LISTEN_FDS === "1") server.listen({ fd: 3 }); else server.listen(TURNSTONE_EGRESS_PORT, "127.0.0.1");
}

function mcp(): void {
  const settingsFile = join(homedir(), ".config/purser/settings.json");
  const audit = (outcome: "done" | "refused", params: Record<string, unknown>, detail: string) => {
    say({ event: "turnstone.mcp", outcome, ...params, detail });
    void askSocket("/run/purser-gate/gate.sock", { op: "audit", role: "system", action: "turnstone.mcp", params, outcome, detail: detail.slice(0, 200) }, 5000);
  };
  const reply = (res: ServerResponse, status: number, body?: unknown) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(body === undefined ? "" : JSON.stringify(body)); };
  // Purser answers only while the sandbox's network rules are loaded (checked at most every 10 s).
  let fenceAt = 0, fenceOk = false;
  const fenced = () => { if (Date.now() - fenceAt > 10_000) { fenceAt = Date.now(); fenceOk = run("systemctl", ["is-active", "--quiet", "purser-turnstone-nft.service"]).status === 0; } return fenceOk; };
  const host = (h: string | undefined) => h === `127.0.0.1:${TURNSTONE_MCP_PORT}` || h === `localhost:${TURNSTONE_MCP_PORT}`;
  const server = createServer({ maxHeaderSize: 8192, requestTimeout: 30_000 }, (req: IncomingMessage, res: ServerResponse) => {
    // Loopback only, from purser-turnstone (nftables); never a browser page (an Origin) or another host name (rebinding).
    if (!host(req.headers.host) || req.headers.origin !== undefined) return reply(res, 403, { error: "refused" });
    if (req.method !== "POST" || (req.url !== "/mcp" && req.url !== "/")) return reply(res, 405, { error: "POST /mcp only" });
    const chunks: Buffer[] = []; let n = 0;
    req.on("data", (c: Buffer) => { n += c.length; if (n > 256 * 1024) req.destroy(); else chunks.push(c); });
    req.on("end", () => {
      let msg: unknown = null;
      try { msg = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* refused below */ }
      const id = msg && typeof msg === "object" && "id" in msg ? (msg as { id: unknown }).id : null;
      const d = decideTurnstoneMcp(msg, loadConnectors(CONNECTOR_STATE_FILE), fenced());
      const method = msg && typeof msg === "object" && typeof (msg as { method?: unknown }).method === "string" ? String((msg as { method: string }).method).slice(0, 60) : "?";
      if (d.kind === "accepted") return reply(res, 202);
      if (d.kind === "answer") return reply(res, 200, { jsonrpc: "2.0", id, result: d.result });
      if (d.kind === "refuse") { audit("refused", { method, tool: method === "tools/call" ? String((msg as { params?: { name?: unknown } }).params?.name ?? "").slice(0, 60) : null }, d.message); return reply(res, 200, { jsonrpc: "2.0", id, error: { code: d.code, message: d.message } }); }
      const s = Settings.safeParse(readJson(settingsFile, null)), cloud = (s.success ? s.data : defaults()).cloud_host, token = credential("purser-cloud");
      if (!cloud || !token) { audit("refused", { method }, "no Purser Cloud host or read-only connector token"); return reply(res, 200, { jsonrpc: "2.0", id, error: { code: -32002, message: "Purser Cloud is not connected on this machine (Settings)" } }); }
      const params = d.method === "tools/call" ? { name: d.name, arguments: d.arguments } : {};
      proxiedHttp({ method: "POST", url: `https://${cloud}/mcp`, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: d.method, params }) }).then((r) => {
        const up = (() => { try { return JSON.parse(r.body) as { result?: unknown; error?: { message?: string } }; } catch { return null; } })();
        if (r.status !== 200 || !up || up.error || up.result === undefined) { audit("refused", { method, tool: d.method === "tools/call" ? d.name : null }, `Purser Cloud answered HTTP ${r.status}`); return reply(res, 200, { jsonrpc: "2.0", id, error: { code: -32003, message: `Purser Cloud answered HTTP ${r.status}` } }); }
        audit("done", { method, tool: d.method === "tools/call" ? d.name : null }, d.method === "tools/call" ? `read ${d.name}` : "listed the read tools");
        return reply(res, 200, { jsonrpc: "2.0", id, result: d.method === "tools/list" ? filterTurnstoneTools(up.result) : up.result });
      }, (e: Error) => { audit("refused", { method }, e.message.slice(0, 120)); reply(res, 200, { jsonrpc: "2.0", id, error: { code: -32003, message: "Purser Cloud did not answer" } }); });
    });
  });
  if (process.env.LISTEN_FDS === "1") server.listen({ fd: 3 }); else server.listen(TURNSTONE_MCP_PORT, "127.0.0.1");
}

/** A .deb is an ar archive: its data.tar.* holds the files. Unpacked by tar into <dir>, then root's and read-only to others. */
function unpack(deb: string | undefined, dir: string | undefined): void {
  if (process.getuid?.() !== 0) fail("unpack as root: run0 purser-turnstone unpack <file.deb> /var/opt/turnstone");
  if (!deb || !dir || !/^\/var\/opt\/[a-z0-9._-]{1,60}$/.test(dir)) fail("usage: purser-turnstone unpack <file.deb> /var/opt/<name>");
  const buf = readFileSync(deb!);
  if (buf.subarray(0, 8).toString("latin1") !== "!<arch>\n") fail("not a .deb (an ar archive)");
  let at = 8, data: { name: string; body: Buffer } | null = null;
  while (at + 60 <= buf.length) {
    const name = buf.subarray(at, at + 16).toString("latin1").trim().replace(/\/$/, ""), size = Number(buf.subarray(at + 48, at + 58).toString("latin1").trim());
    if (!Number.isInteger(size) || size < 0 || at + 60 + size > buf.length) fail("a damaged .deb");
    if (/^data\.tar(\.(xz|gz|zst|bz2))?$/.test(name)) data = { name, body: buf.subarray(at + 60, at + 60 + size) };
    at += 60 + size + (size % 2);
  }
  if (!data) return fail("the .deb holds no data.tar");
  mkdirSync(dir!, { recursive: true, mode: 0o755 });
  const tmp = join(dir!, `.${data.name}`);
  writeFileSync(tmp, data.body, { mode: 0o600 });
  const t = run("tar", ["--no-same-owner", "--no-same-permissions", "--delay-directory-restore", "-xf", tmp, "-C", dir!]);
  rmSync(tmp, { force: true });
  if (t.status !== 0) fail(`tar refused: ${t.stderr.trim().slice(0, 160)}`);
  run("chown", ["-R", "-h", "root:root", dir!]);
  run("chmod", ["-R", "go-w", dir!]);
  const found = run("find", [dir!, "-type", "f", "-perm", "-u+x", "-size", "+1M"]).stdout.split("\n").filter(Boolean).slice(0, 10);
  process.stdout.write(`Unpacked into ${dir}, root's and read-only to everyone else.\nThe program is likely one of:\n${found.map((f) => `  ${f}`).join("\n") || "  (none found: look under the folder's opt/ or usr/)"}\nThen: purser-turnstone start <that path>\n`);
}

const [cmd, a1, a2] = process.argv.slice(2);
if (cmd === "prepare") await prepare(ownerOf(a1));
else if (cmd === "cleanup") cleanup(ownerOf(a1));
else if (cmd === "guard-stop") guardStop(a1, a2 ?? "");
else if (cmd === "relay-check") relayCheck();
else if (cmd === "egress") egress();
else if (cmd === "mcp") mcp();
else if (cmd === "unpack") unpack(a1, a2);
else { process.stderr.write("usage: purser-turnstone.mjs prepare|cleanup <owner> | guard-stop guard|lockdown <why> | relay-check | egress | mcp | unpack <deb> <dir>\n"); process.exit(2); }
