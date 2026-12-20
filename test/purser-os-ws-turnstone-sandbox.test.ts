// Turnstone (Crow Inc.) on Purser OS Workstation, in its sandbox (appliance/workstation/src/turnstone.ts, TURNSTONE.md):
// the unit's hardening, the egress allowlist (deny by default, a host not listed refused and logged), Purser's MCP
// surface for it (read tools only: a refusal for every write, approve, pay, limit, key or secret tool), nothing of the
// owner's bound in, Lockdown Mode and the guard stop it (only the gate lifts that), the binary's checks and its
// SHA-256 record, and the shell launcher. No root, no systemd, no network: units and scripts are read, the proxy runs
// on loopback with a faked resolver.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { connect, createServer as createTcp, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createEgress } from "../appliance/shell/src/egress.js";
import { CONNECTOR_SCHEMA, type ConnectorState, PURSER_READ_ONLY_MCP } from "../appliance/workstation/src/agentConnectors.js";
import { CALL_IDS, ACTIONS } from "../appliance/workstation/src/actions.js";
import { describe as describeOutward, Outward } from "../appliance/workstation/src/gated.js";
import { lockdownOn, lockdownRefusal, offState } from "../appliance/workstation/src/lockdown.js";
import {
  checkTurnstoneApp, decideTurnstoneMcp, filterTurnstoneTools, type FileInfo, parseTurnstoneAllow, parseTurnstoneRequest, rateLimited, readStopMark,
  recordTurnstoneApp, renderTurnstoneEgressConf, renderTurnstoneNft, renderTurnstoneNsNft, stopMark, checkTurnstoneTree, treeDigest, treeRootOf, type TreeEntry, writeNoFollow, openOwnerSocket, TURNSTONE_NETNS_PATH, parseNftCounter, mcpListenerUid, TURNSTONE_BLOCKED, TURNSTONE_BLOCKED_LIVE, TURNSTONE_DEFAULT_HOSTS, TURNSTONE_MCP_TOOLS, TURNSTONE_STOP_MARK,
  turnstoneCalls, turnstoneEgressDecision, waylandBind,
} from "../appliance/workstation/src/turnstone.js";
import { PROGRAMS } from "../appliance/workstation/scripts/bundle.js";
import { turnstoneIcon } from "../appliance/workstation/branding/turnstoneIcon.js";
import { READ_TOOLS } from "../cloud/src/claude/mcp.js";

const WS = join(process.cwd(), "appliance/workstation");
const R = (f: string) => readFileSync(join(WS, "rootfs", f), "utf8");
const unit = R("usr/lib/systemd/system/purser-turnstone@.service");
const launcher = R("usr/libexec/purser/purser-turnstone");
const bin = readFileSync(join(WS, "bin/purser-turnstone.ts"), "utf8");
const lines = (u: string, key: string) => [...u.matchAll(new RegExp(`^${key}=(.*)$`, "gm"))].map((m) => m[1]!);
const servers: Server[] = [];
const dirs: string[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const ON: ConnectorState = { schema: CONNECTOR_SCHEMA, on: { turnstone: { at: "2026-12-20T10:00:00.000Z", by: "operator", host: null } } };
const OFF: ConnectorState = { schema: CONNECTOR_SCHEMA, on: {} };

// ---------------------------------------------------------------------------------------------------------------------
describe("the unit: its own user, no privileges, no devices, no owner's files, seccomp and limits", () => {
  it("runs as purser-turnstone with every hardening property set", () => {
    for (const l of [
      "User=purser-turnstone", "Group=purser-turnstone", "StateDirectory=purser-turnstone", "Environment=HOME=/var/lib/purser-turnstone",
      "NoNewPrivileges=yes", "CapabilityBoundingSet=", "AmbientCapabilities=", "RestrictSUIDSGID=yes", "RestrictNamespaces=yes", "LockPersonality=yes", "RestrictRealtime=yes",
      "ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes", "PrivateDevices=yes", "DevicePolicy=closed", "PrivateIPC=yes",
      "ProtectKernelTunables=yes", "ProtectKernelModules=yes", "ProtectKernelLogs=yes", "ProtectControlGroups=yes", "ProtectClock=yes", "ProtectHostname=yes", "ProtectProc=invisible", "ProcSubset=pid",
      "SystemCallArchitectures=native", "SystemCallFilter=@system-service", "IPAddressDeny=any", "IPAddressAllow=127.0.0.0/8",
      "MemoryMax=4G", "MemorySwapMax=0", "CPUQuota=200%", "TasksMax=1024", "UMask=0077", "KeyringMode=private",
      "NetworkNamespacePath=/run/netns/purser-turnstone", "TemporaryFileSystem=/run:ro", "SocketBindDeny=any", "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6",
    ]) expect(unit, l).toMatch(new RegExp(`^${l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    expect(lines(unit, "SystemCallFilter")).toContain("~@privileged @mount @debug @raw-io @reboot @swap @module @clock @cpu-emulation @obsolete");
    // Nothing that gives back what the lines above take: no capability, no device, no credential, no extra group.
    for (const k of ["DeviceAllow", "SupplementaryGroups", "ImportCredential", "LoadCredential", "LoadCredentialEncrypted", "SetCredential", "PrivilegedPermissions", "DynamicUser", "BindPaths", "RuntimeDirectory", "PrivateNetwork"]) expect(lines(unit, k), k).toEqual([]);
    expect(lines(unit, "BindReadOnlyPaths")).toEqual(["/run/purser-turnstone/%i"]);
    expect(unit).not.toMatch(/AF_NETLINK|AF_PACKET/);
    expect(lines(unit, "CapabilityBoundingSet")).toEqual([""]);
    expect(lines(unit, "ExecStart")).toEqual(["/usr/libexec/purser/purser-turnstone run"]);
    expect(lines(unit, "ExecStartPre")).toEqual(["+/usr/bin/node /usr/lib/purser/workstation/purser-turnstone.mjs prepare %i"]);
    expect(lines(unit, "ExecStopPost")).toEqual(["+/usr/bin/node /usr/lib/purser/workstation/purser-turnstone.mjs cleanup %i"]);
    expect(unit).toMatch(/^Requires=purser-turnstone-nft\.service purser-turnstone-egress\.socket purser-turnstone-mcp-relay\.socket$/m);
    expect(unit).toMatch(/^Environment=XDG_RUNTIME_DIR=\/tmp\/xdg-runtime$/m);
    // No X11 and no session bus reach it; every request goes through its proxy.
    expect(lines(unit, "UnsetEnvironment").join(" ")).toMatch(/\bDISPLAY\b.*\bXAUTHORITY\b.*\bDBUS_SESSION_BUS_ADDRESS\b/);
    expect(unit).toMatch(/^Environment=HTTPS_PROXY=http:\/\/127\.0\.0\.1:8482$/m);
    expect(unit).not.toMatch(/X11-unix|\.Xauthority|pipewire-0|pulse\/native|\/dev\/(video|snd|hidraw|bus\/usb|dri)/);
  });

  it("binds nothing of the owner's: no home, vault, credential directory or gate socket; those paths are made inaccessible", () => {
    const inacc = lines(unit, "InaccessiblePaths").join(" ").split(/\s+/).map((p) => p.replace(/^-/, ""));
    // (Everything under /run is gone with the read-only tmpfs: the next test.)
    for (const p of ["/var/home", "/var/roothome", "/var/lib/purser-vault", "/var/lib/purser-gate", "/etc/credstore", "/etc/credstore.encrypted", "/var/lib/systemd/credential.secret", "/etc/purser", "/etc/security"]) expect(inacc, p).toContain(p);
    const everyPath = unit.split("\n").filter((l) => !l.startsWith("#") && !l.startsWith("InaccessiblePaths=")).join("\n");
    for (const p of ["/home", "/root", "/run/user", "/var/lib/purser-vault", "/run/purser-gate/gate.sock", "credstore", "/var/lib/purser-gate/connectors.json", "127.0.0.1:8470", "127.0.0.1:8452"]) expect(everyPath, p).not.toContain(p);
    // The only thing the root step binds: the owner's one Wayland socket, to a target under /run/purser-turnstone.
    expect(waylandBind(1000, "wayland-0", "owner")).toEqual({ source: "/run/user/1000/wayland-0", target: "/run/purser-turnstone/owner/wayland-0" });
    for (const [uid, w, o] of [[1000, "wayland-0/../../..", "owner"], [1000, "../bus", "owner"], [0, "wayland-0", "root"], [1000, "wayland-0", "../etc"], [1000, "bus", "owner"], [1000, "pipewire-0", "owner"], [1000.5, "wayland-0", "owner"]] as const) expect(waylandBind(uid, w, o), `${uid} ${w} ${o}`).toBeNull();
    expect(bin.match(/MOUNT, \["-c", "--bind"/g)).toHaveLength(1);
    expect(bin).toContain("const sock = openOwnerSocket(b.source, uid);");
  });

  it("/run is empty and read-only but for this owner's run: no resolved varlink (no DNS tunnel), D-Bus, journal, avahi, CUPS, userdb or another owner's run", () => {
    // What the sandbox can see under /run: only what is bound back on top of the read-only tmpfs (systemd's TemporaryFileSystem=).
    const binds = [...lines(unit, "BindReadOnlyPaths"), ...lines(unit, "BindPaths")].map((b) => b.replace(/^-/, "").split(":")[0]!.replace("%i", "owner"));
    const visible = (p: string) => !p.startsWith("/run/") || binds.some((b) => p === b || p.startsWith(`${b}/`));
    expect(lines(unit, "TemporaryFileSystem")).toContain("/run:ro");
    for (const p of ["/run/systemd/resolve/io.systemd.Resolve", "/run/systemd/resolve/stub-resolv.conf", "/run/avahi-daemon/socket", "/run/cups/cups.sock", "/run/systemd/userdb/io.systemd.Multiplexer", "/run/systemd/journal/socket", "/run/systemd/journal/stdout", "/run/dbus/system_bus_socket", "/run/user/1000/wayland-0", "/run/user/1000/bus", "/run/purser-turnstone/other/launch.env", "/run/purser-turnstone/other/wayland-0", "/run/purser-uptime/status.json", "/run/purser-uptime-egress/state.json", "/run/purser-gate/gate.sock", "/run/purser-vault/api.sock", "/run/netns/purser-turnstone", "/run/purser-turnstone-egress/state.json"]) expect(visible(p), p).toBe(false);
    expect(visible("/run/purser-turnstone/owner/wayland-0")).toBe(true);
    expect(visible("/run/purser-turnstone/owner/launch.env")).toBe(true);
    // Its runtime directory is in its private /tmp, and no Environment= points into /run but its own run directory.
    for (const e of lines(unit, "Environment")) if (/\/run\//.test(e)) expect(e, e).toMatch(/\/run\/purser-turnstone\/%i\//);
  });

  it("its own network namespace: loopback only, the proxy's and the relay's sockets bound inside it by systemd", () => {
    const ns = R("usr/lib/systemd/system/purser-turnstone-nft.service");
    for (const l of ["ExecStart=/usr/sbin/ip netns add purser-turnstone", "ExecStart=/usr/sbin/ip -n purser-turnstone link set lo up", "ExecStart=/usr/sbin/ip -n purser-turnstone route add default dev lo", "ExecStart=/usr/sbin/ip netns exec purser-turnstone /usr/sbin/nft -f /usr/lib/purser/workstation/turnstone-ns.nft", "ExecStart=/usr/sbin/nft -f /usr/lib/purser/workstation/turnstone.nft"]) expect(ns, l).toContain(l);
    expect(ns).not.toMatch(/ip -n purser-turnstone link (add|set (?!lo))|veth|macvlan|ipvlan|link set [a-z0-9]+ netns/);
    for (const u of ["purser-turnstone-egress.socket", "purser-turnstone-mcp-relay.socket"]) expect(lines(R(`usr/lib/systemd/system/${u}`), "NetworkNamespacePath"), u).toEqual([TURNSTONE_NETNS_PATH]);
    expect(lines(unit, "NetworkNamespacePath")).toEqual([TURNSTONE_NETNS_PATH]);
    expect(R("usr/lib/systemd/system/purser-turnstone-egress.socket")).toMatch(/^ListenStream=127\.0\.0\.1:8482$/m);
    expect(R("usr/lib/systemd/system/purser-turnstone-mcp-relay.socket")).toMatch(/^ListenStream=127\.0\.0\.1:8481$/m);
    const relay = R("usr/lib/systemd/system/purser-turnstone-mcp-relay.service");
    expect(lines(relay, "ExecStart")).toEqual(["/usr/lib/systemd/systemd-socket-proxyd --exit-idle-time=5min 127.0.0.1:8481"]);
    for (const l of ["User=purser-turnstone-relay", "NoNewPrivileges=yes", "CapabilityBoundingSet=", "IPAddressDeny=any", "IPAddressAllow=127.0.0.1", "SocketBindDeny=any"]) expect(relay, l).toMatch(new RegExp(`^${l}$`, "m"));
    // The services themselves stay in the host's namespace (the proxy dials out; the relay reaches the owner's service).
    for (const u of ["purser-turnstone-egress.service", "purser-turnstone-mcp-relay.service"]) expect(R(`usr/lib/systemd/system/${u}`), u).not.toMatch(/NetworkNamespacePath|PrivateNetwork/);
    // Never nf_log_all_netns: it would let any namespace (a rootless container's too) forge the kernel lines Net and Sentinel read.
    expect(existsSync(join(WS, "rootfs/usr/lib/sysctl.d/91-purser-turnstone.conf"))).toBe(false);
    expect(readdirSync(join(WS, "rootfs/usr/lib/sysctl.d")).map((f) => R(`usr/lib/sysctl.d/${f}`)).join("\n")).not.toMatch(/nf_log_all_netns\s*=\s*1/);
    expect(lines(relay, "ExecStartPre")).toEqual(["+/usr/bin/node /usr/lib/purser/workstation/purser-turnstone.mjs relay-check"]);
    expect(R("usr/lib/sysusers.d/purser-turnstone.conf")).toMatch(/^u purser-turnstone-relay /m);
  });

  it("its own system user, a desktop file with Purser's own icon, polkit for the owner's own instance only", () => {
    expect(R("usr/lib/sysusers.d/purser-turnstone.conf")).toMatch(/^u purser-turnstone +- +"[^"]+" +\/var\/lib\/purser-turnstone$/m);
    expect(R("usr/lib/sysusers.d/purser-turnstone.conf")).toMatch(/^u purser-turnstone-egress /m);
    const dt = R("usr/share/applications/os.purser.Turnstone.desktop");
    expect(dt).toMatch(/^Exec=\/usr\/libexec\/purser\/purser-turnstone start$/m);
    expect(dt).toMatch(/^Exec=\/usr\/libexec\/purser\/purser-turnstone stop$/m);
    expect(dt).toMatch(/^Icon=os\.purser\.Turnstone$/m);
    expect(R("usr/share/icons/hicolor/scalable/apps/os.purser.Turnstone.svg")).toBe(turnstoneIcon());
    const pk = R("usr/share/polkit-1/rules.d/51-purser-turnstone.rules");
    expect(pk).toContain('unit === "purser-turnstone@" + subject.user + ".service"');
    expect(pk).toContain('subject.isInGroup("purser-desktop") && subject.local && subject.active');
    expect(pk.match(/polkit\.Result\.YES/g)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the network: deny by default, the owner's allowlist on 443, every refusal logged", () => {
  const conf = renderTurnstoneEgressConf();
  const { hosts } = parseTurnstoneAllow(conf);

  it("the default list is the model providers, Turnstone and its release host, each an editable default", () => {
    expect(hosts).toEqual(["api.anthropic.com", "api.openai.com", "chatgpt.com", "generativelanguage.googleapis.com", "api.x.ai", "openrouter.ai", "myturnstone.ai", "releases.myturnstone.ai"]);
    for (const l of conf.split("\n").filter((x) => x && !x.startsWith("#"))) expect(l, l).toMatch(/# editable default: /);
    expect(TURNSTONE_DEFAULT_HOSTS.map((h) => h.host)).toEqual(hosts);
    expect(R("usr/lib/tmpfiles.d/purser-turnstone.conf")).toMatch(/^C \/etc\/purser\/turnstone\/egress\.conf - - - - \/usr\/lib\/purser\/workstation\/turnstone-egress\.conf$/m);
  });

  it("refuses a host not listed, another port, wildcards, IP literals and local names", () => {
    expect(turnstoneEgressDecision(hosts, "api.anthropic.com:443").allow).toBe(true);
    for (const t of ["evil.example:443", "api.anthropic.com:80", "api.anthropic.com:8443", "anthropic.com:443", "x.api.anthropic.com:443", "1.1.1.1:443", "api.anthropic.com", ""]) expect(turnstoneEgressDecision(hosts, t).allow, t).toBe(false);
    const p = parseTurnstoneAllow("*.openai.com\n203.0.113.9\nmy.nas.local\napi.openai.com:443\napi.openai.com\nhttp://x.example\n# a comment\n\n");
    expect(p.hosts).toEqual(["api.openai.com"]);
    expect(p.refused).toEqual(["*.openai.com", "203.0.113.9", "my.nas.local", "http://x.example"]);
    expect(parseTurnstoneAllow(null).hosts).toEqual([]);
  });

  it("the proxy itself (the Purser OS fetch proxy with this list) tunnels a listed host and refuses the rest, logging each", async () => {
    const upstream = createTcp((s) => s.on("data", (d) => s.write(`echo:${d.toString()}`)));
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const logged: Record<string, unknown>[] = [], dialed: string[] = [];
    const p = createEgress({ host: "", allow: hosts.map((host) => ({ host, port: 443 })), lookup: async (h) => (h === "evil.example" || hosts.includes(h) ? ["104.16.1.1"] : []), dial: (a) => { dialed.push(a); return connect((upstream.address() as AddressInfo).port, "127.0.0.1"); }, log: (e) => logged.push(e) });
    await new Promise<void>((r) => p.listen(0, "127.0.0.1", r));
    servers.push(p, upstream);
    const port = (p.address() as AddressInfo).port;
    const to = (target: string) => new Promise<string>((resolve) => {
      const s = connect(port, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
      let buf = "";
      s.on("data", (d) => { buf += d.toString(); if (/^HTTP\/1\.1 \d{3}/.test(buf)) { s.destroy(); resolve(buf.slice(9, 12)); } });
      s.on("error", () => resolve("err"));
    });
    expect(await to("api.anthropic.com:443")).toBe("200");
    for (const t of ["evil.example:443", "api.anthropic.com:80", "104.16.1.1:443"]) expect(await to(t), t).toBe("403");
    expect(dialed).toEqual(["104.16.1.1"]);
    expect(logged.filter((e) => e.event === "egress.refused").map((e) => e.target)).toEqual(["evil.example:443", "api.anthropic.com:80", "104.16.1.1:443"]);
  });

  it("logs are rate-limited: the rest counted and said once the minute turns", () => {
    let t = 0; const out: Record<string, unknown>[] = [];
    const log = rateLimited((e) => out.push(e), 3, () => t);
    for (let i = 0; i < 10; i++) log({ event: "x", i });
    expect(out).toHaveLength(3);
    t = 60_000; log({ event: "x", i: 99 });
    expect(out.slice(3)).toEqual([{ event: "turnstone.log_suppressed", dropped: 7 }, { event: "x", i: 99 }]);
  });

  it("nftables: inside its namespace loopback only, everything else counted and dropped (never logged); on the host its helpers held to their jobs", () => {
    const ns = renderTurnstoneNsNft(), host = renderTurnstoneNft();
    expect(ns).toMatch(/type filter hook output priority 0; policy drop;/);
    const accepts = ns.split("\n").filter((l) => / accept( |$)/.test(l)).map((l) => l.trim().replace(/ comment .*$/, ""));
    expect(accepts).toEqual(["ct state established,related accept", "ip daddr 127.0.0.0/8 oif \"lo\" tcp dport { 8481, 8482 } accept", "ip daddr 127.0.0.0/8 oif \"lo\" meta l4proto { tcp, udp } accept"]);
    expect(ns).toMatch(/counter blocked \{/);
    expect(ns).toMatch(/^\s+counter name "blocked" drop comment/m);
    expect(ns).not.toMatch(/\blog\b|dport 53|udp dport|0\.0\.0\.0\/0/);
    expect(ns.indexOf('counter name "blocked" drop')).toBeGreaterThan(ns.lastIndexOf(" accept"));
    expect(host.match(/log prefix "purser-nft-out-drop: "/g)).toHaveLength(3);
    // Host side: Turnstone itself is dropped (it never runs here); the relay reaches the MCP service only; nobody else that port.
    expect(host).toMatch(/meta skuid "purser-turnstone" counter drop/);
    expect(host.split("\n").filter((l) => l.includes('meta skuid "purser-turnstone" ') && / accept( |$)/.test(l))).toEqual([]);
    expect(host).toMatch(/meta skuid "purser-turnstone-relay" ip daddr 127\.0\.0\.1 tcp dport 8481 accept/);
    expect(host).toMatch(/meta skuid "purser-turnstone-relay" counter drop/);
    expect(host).toMatch(/ip daddr 127\.0\.0\.1 tcp dport 8481 meta skuid != "purser-turnstone-relay" counter reject/);
    expect(host).toMatch(/meta skuid "purser-turnstone-egress" ip daddr 127\.0\.0\.53 meta l4proto \{ udp, tcp \} th dport 53 accept/);
    expect(host).toMatch(/meta skuid "purser-turnstone-egress" counter drop/);
    const dir = mkdtempSync(join(tmpdir(), "purser-ts-nft-")); dirs.push(dir);
    for (const [name, text] of [["host.nft", host], ["ns.nft", ns]] as const) {
      writeFileSync(join(dir, name), text.replace(/"purser-turnstone(-egress|-relay)?"/g, '"root"'));
      const r = spawnSync("nft", ["-c", "-f", join(dir, name)], { encoding: "utf8" });
      if (r.status !== null && !/Operation not permitted|cache initialization/.test(r.stderr)) expect(r.status, `${name}: ${r.stderr}`).toBe(0);
    }
    const egress = R("usr/lib/systemd/system/purser-turnstone-egress.service");
    for (const l of ["DynamicUser=yes", "User=purser-turnstone-egress", "NoNewPrivileges=yes", "CapabilityBoundingSet=", "ProtectSystem=strict", "ProtectHome=yes", "MemoryDenyWriteExecute=yes", "SocketBindDeny=any"]) expect(egress, l).toMatch(new RegExp(`^${l}$`, "m"));
  });
});

describe("what the namespace blocked, and the MCP relay's listener check", () => {
  it("root reads the namespace's counter at each stop and keeps it; Settings and the status show it", async () => {
    const out = 'table inet purser_turnstone_ns {\n\tcounter blocked {\n\t\tcomment "every connection attempt"\n\t\tpackets 12 bytes 720\n\t}\n}\n';
    expect(parseNftCounter(out)).toEqual({ packets: 12, bytes: 720 });
    for (const bad of ["", "counter other {\n packets 1 bytes 2\n}", "Error: No such file or directory"]) expect(parseNftCounter(bad), bad).toBeNull();
    expect([...TURNSTONE_BLOCKED_LIVE]).toEqual(["ip", "netns", "exec", "purser-turnstone", "nft", "list", "counter", "inet", "purser_turnstone_ns", "blocked"]);
    expect(bin).toContain("parseNftCounter(run(TURNSTONE_BLOCKED_LIVE[0], [...TURNSTONE_BLOCKED_LIVE.slice(1)]).stdout)");
    expect(bin).toContain('run(TURNSTONE_BLOCKED_LIVE[0], [...TURNSTONE_BLOCKED_LIVE.slice(1, 5), "reset", ...TURNSTONE_BLOCKED_LIVE.slice(6)])');
    const rec = { schema: "purser.turnstone-blocked/v1", at: "2026-12-20T10:00:00.000Z", owner: "owner", packets: 12, bytes: 720 };
    const calls = turnstoneCalls({ run: () => ({ status: 3, stdout: "", stderr: "" }), user: "owner", readText: (f) => (f === TURNSTONE_BLOCKED ? JSON.stringify(rec) : null), resume: async () => ({ ok: true }) });
    expect(await calls["turnstone.status"]()).toMatchObject({ ok: true, data: { blocked_last_run: rec } });
    const none = turnstoneCalls({ run: () => ({ status: 3, stdout: "", stderr: "" }), user: "owner", readText: (f) => (f === TURNSTONE_BLOCKED ? "{broken" : null), resume: async () => ({ ok: true }) });
    expect(await none["turnstone.status"]()).toMatchObject({ ok: true, data: { blocked_last_run: null } });
    expect(readFileSync(join(WS, "ui/system.js"), "utf8")).toContain("x.blocked_last_run.packets");
  });

  it("the relay starts only when the host's 127.0.0.1:8481 is held by a Purser desktop user, never a squatter", () => {
    const head = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n";
    const row = (local: string, st: string, uid: number) => `   0: ${local} 00000000:0000 ${st} 00000000:00000000 00:00000000 00000000  ${uid}        0 4242 1 0000000000000000 100 0 0 10 0\n`;
    expect(mcpListenerUid(head + row("0100007F:2121", "0A", 1000))).toBe(1000);
    expect(mcpListenerUid(head + row("0100007F:2121", "01", 1000))).toBeNull();
    expect(mcpListenerUid(head + row("0100007F:2122", "0A", 1000))).toBeNull();
    expect(mcpListenerUid(head + row("00000000:2121", "0A", 1000))).toBeNull();
    expect(mcpListenerUid(head + row("0100007F:1F90", "0A", 0) + row("0100007F:2121", "0A", 977))).toBe(977);
    expect(mcpListenerUid("")).toBeNull();
    expect(bin).toContain('if (uid! < 1000 || !run("id", ["-nG", String(uid)]).stdout.split(/\\s+/).includes("purser-desktop")) fail(');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("Purser's MCP surface for Turnstone: read tools only, and a refusal for everything else", () => {
  const call = (name: string, state = ON, args: unknown = {}) => decideTurnstoneMcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, state);

  it("every tool it may call is one of Purser Cloud's read tools, marked read only; no Brain tool (the owner's notes)", () => {
    const books = new Map(READ_TOOLS.map((t) => [t.name, t.readOnly]));
    expect(TURNSTONE_MCP_TOOLS.length).toBeGreaterThanOrEqual(10);
    for (const t of TURNSTONE_MCP_TOOLS) { expect(books.get(t), t).toBe(true); expect(PURSER_READ_ONLY_MCP as readonly string[]).toContain(t); }
    expect(TURNSTONE_MCP_TOOLS.some((t) => t.startsWith("brain_"))).toBe(false);
    for (const t of TURNSTONE_MCP_TOOLS) expect(call(t), t).toMatchObject({ kind: "forward", method: "tools/call", name: t });
  });

  it("refuses each write, approve, pay, limit, key and secret tool, and every tool Purser Cloud does not mark read only", () => {
    const forbidden = [
      "approve_payment", "approve", "pay_supplier", "pay", "pay_with_card", "propose_invoice_payment", "payment_proposal", "submit_invoice", "request_company_card", "request_limit_raise", "ask_for_task_card",
      "set_limit", "change_limit", "raise_limit", "cfo_policy_update", "seal_secret", "settings.seal_secret", "get_key", "export_key", "rotate_key", "read_secret", "write_books", "book_entry",
      "brain_remember", "brain_link", "brain_recall", "brain_note", "lockdown.off", "agents.resume", "connectors.enable", "turnstone.resume", "send_email", "transfer", "COMPANY_OVERVIEW", "company_overview ", "",
    ];
    for (const t of forbidden) expect(call(t), t).toMatchObject({ kind: "refuse", code: -32601 });
    for (const t of READ_TOOLS.filter((x) => !x.readOnly)) expect(call(t.name), t.name).toMatchObject({ kind: "refuse" });
    expect(decideTurnstoneMcp({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { arguments: {} } }, ON)).toMatchObject({ kind: "refuse" });
  });

  it("nothing but tools: no resources, prompts, sampling or completion; no batch; nothing at all while the connector is off", () => {
    for (const m of ["resources/list", "resources/read", "prompts/list", "prompts/get", "sampling/createMessage", "completion/complete", "logging/setLevel", "elicitation/create", "tools/approve"]) expect(decideTurnstoneMcp({ jsonrpc: "2.0", id: 3, method: m }, ON), m).toMatchObject({ kind: "refuse", code: -32601 });
    expect(decideTurnstoneMcp([{ jsonrpc: "2.0", id: 1, method: "tools/list" }], ON)).toMatchObject({ kind: "refuse", code: -32600 });
    expect(decideTurnstoneMcp("not json-rpc", ON)).toMatchObject({ kind: "refuse", code: -32600 });
    expect(call("company_overview", OFF)).toMatchObject({ kind: "refuse", code: -32001 });
    expect(decideTurnstoneMcp({ jsonrpc: "2.0", id: 4, method: "tools/list" }, OFF)).toMatchObject({ kind: "refuse", code: -32001 });
    expect(decideTurnstoneMcp({ jsonrpc: "2.0", id: 4, method: "tools/list" }, ON)).toEqual({ kind: "forward", method: "tools/list" });
    expect(call("company_overview", ON, "x".repeat(10))).toMatchObject({ kind: "refuse", code: -32602 });
    expect(call("list_invoices", ON, { q: "x".repeat(9000) })).toMatchObject({ kind: "refuse", code: -32602 });
    const init = decideTurnstoneMcp({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18" } }, OFF);
    expect(init).toMatchObject({ kind: "answer", result: { protocolVersion: "2025-06-18", serverInfo: { name: "purser-turnstone-readonly" } } });
    expect(JSON.stringify(init)).toMatch(/never approves, pays/);
    expect(decideTurnstoneMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, OFF)).toEqual({ kind: "accepted" });
  });

  it("an upstream tools/list is cut to the read tools; one that says it is not read only is dropped too", () => {
    const up = { tools: [{ name: "company_overview", annotations: { readOnlyHint: true } }, { name: "propose_invoice_payment", annotations: { readOnlyHint: false } }, { name: "cash_position", annotations: { readOnlyHint: false } }, { name: "submit_invoice" }, "junk", null, { name: 7 }], nextCursor: "x" };
    expect(filterTurnstoneTools(up)).toEqual({ tools: [{ name: "company_overview", annotations: { readOnlyHint: true } }] });
    expect(filterTurnstoneTools(null)).toEqual({ tools: [] });
  });

  it("the endpoint: loopback only, never a browser's Origin, the read-only connector token only, each call in the gate's audit", () => {
    expect(bin).toContain('req.headers.origin !== undefined');
    expect(bin).toContain('action: "turnstone.mcp"');
    const svc = R("usr/lib/systemd/user/purser-turnstone-mcp.service");
    expect(lines(svc, "ImportCredential")).toEqual(["purser-cloud"]);
    const sock = R("usr/lib/systemd/user/purser-turnstone-mcp.socket");
    expect(sock).toMatch(/^ListenStream=127\.0\.0\.1:8481$/m);
    expect(sock).not.toMatch(/^\[Install\]|WantedBy=/m);
    expect(renderTurnstoneNft()).toMatch(/ip daddr 127\.0\.0\.1 tcp dport 8481 meta skuid != "purser-turnstone-relay" counter reject/);
  });

  it("answers nothing, not even initialize, while the sandbox's network rules are not loaded", () => {
    for (const m of [{ jsonrpc: "2.0", id: 0, method: "initialize" }, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "company_overview", arguments: {} } }]) expect(decideTurnstoneMcp(m, ON, false), m.method).toMatchObject({ kind: "refuse", code: -32004 });
    expect(bin).toContain('run("systemctl", ["is-active", "--quiet", "purser-turnstone-nft.service"])');
    expect(bin).toContain("decideTurnstoneMcp(msg, loadConnectors(CONNECTOR_STATE_FILE), fenced())");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the kill switch: stop at once with no key; Lockdown Mode and the guard stop it, and only the gate lifts that", () => {
  it("the unit does not start while the stop mark is there; Lockdown Mode stops it; the root step refuses while Lockdown is on", () => {
    expect(lines(unit, "ConditionPathExists")).toEqual([`!${TURNSTONE_STOP_MARK}`]);
    expect(R("usr/lib/systemd/system/purser-lockdown.service")).toMatch(/^ExecStartPost=-\+\/usr\/libexec\/purser\/purser-turnstone guard-stop lockdown "Lockdown Mode is on"$/m);
    expect(bin).toMatch(/if \(readLockdown\(text\(LOCKDOWN_FILE\)\)\.on\) \{ writeStopMark\("lockdown"/);
    expect(bin).toMatch(/by === "lockdown" && !readLockdown\(text\(LOCKDOWN_FILE\)\)\.on/);
    expect(bin).toMatch(/run\("systemctl", \["stop", "--no-block", "purser-turnstone@\*\.service"\]\)/);
    expect(launcher).toMatch(/guard-stop\)\n\s+\[ "\$\(id -u\)" -eq 0 \] \|\|/);
  });

  it("a stop mark that cannot be read still counts as a stop", () => {
    expect(readStopMark(null)).toBeNull();
    expect(readStopMark("{broken")).toMatchObject({ by: "guard" });
    expect(readStopMark(JSON.stringify(stopMark("lockdown", "Lockdown Mode is on\u0007", new Date("2026-12-20T10:00:00Z"))))).toEqual({ schema: "purser.turnstone-stop/v1", at: "2026-12-20T10:00:00.000Z", by: "lockdown", reason: "Lockdown Mode is on" });
  });

  it("lifting it is the gate's: an outward action (PIN and key), refused while Lockdown Mode is on", () => {
    expect(Outward.safeParse({ kind: "turnstone.resume" }).success).toBe(true);
    expect(Outward.safeParse({ kind: "turnstone.resume", extra: 1 }).success).toBe(false);
    expect(describeOutward({ kind: "turnstone.resume" }).title).toBe("Let Turnstone start again");
    expect(lockdownRefusal(lockdownOn(offState(), 1, null), "turnstone.resume")).toMatchObject({ code: "lockdown" });
    expect(readFileSync(join(WS, "bin/purser-gated.ts"), "utf8")).toContain('case "turnstone.resume": rmSync(TURNSTONE_STOP_MARK, { force: true });');
    const byId = new Map(ACTIONS.map((a) => [a.id, a]));
    expect(byId.get("call.turnstone.resume")).toMatchObject({ gate: "pin+key", roles: ["operator"] });
    expect(byId.get("call.turnstone.stop")).toMatchObject({ gate: "none" });
    for (const c of ["turnstone.status", "turnstone.stop", "turnstone.resume"]) expect(CALL_IDS as readonly string[]).toContain(c);
  });

  it("the desk: stop runs systemctl stop for the owner's instance, no gate; resume asks the gate only when there is a stop", async () => {
    const ran: string[][] = []; let mark: string | null = null; let asked = 0;
    const calls = turnstoneCalls({ run: (c, a) => { ran.push([c, ...a]); return { status: a[0] === "is-active" ? 3 : 0, stdout: "", stderr: "" }; }, user: "owner", readText: (f) => (f === TURNSTONE_STOP_MARK ? mark : null), resume: async () => { asked++; return { ok: false, code: "gate", reason: "PIN and key" }; } });
    expect(await calls["turnstone.stop"]()).toMatchObject({ ok: true, message: "Turnstone stopped" });
    expect(ran).toContainEqual(["systemctl", "stop", "purser-turnstone@owner.service"]);
    expect(ran).toContainEqual(["systemctl", "--user", "stop", "purser-turnstone-mcp.socket", "purser-turnstone-mcp.service"]);
    expect(await calls["turnstone.resume"]()).toMatchObject({ ok: true });
    expect(asked).toBe(0);
    mark = JSON.stringify(stopMark("guard", "a finding", new Date()));
    expect(await calls["turnstone.resume"]()).toEqual({ ok: false, code: "gate", message: "PIN and key" });
    expect(asked).toBe(1);
    const st = await calls["turnstone.status"]();
    expect(st).toMatchObject({ ok: true, data: { running: false, unit: "purser-turnstone@owner.service", stopped_by: { by: "guard" } } });
    const bad = turnstoneCalls({ run: () => ({ status: 0, stdout: "", stderr: "" }), user: "../root", readText: () => null, resume: async () => ({ ok: true }) });
    expect(await bad["turnstone.stop"]()).toMatchObject({ ok: false, code: "user" });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the binary: owned by root or purser-turnstone, nobody else can write it, its SHA-256 recorded", () => {
  const T = 975;
  const tree = (over: Record<string, Partial<FileInfo> | null> = {}) => {
    const base: Record<string, FileInfo> = {
      "/": { type: "dir", uid: 0, gid: 0, mode: 0o755 }, "/var": { type: "dir", uid: 0, gid: 0, mode: 0o755 }, "/var/opt": { type: "dir", uid: 0, gid: 0, mode: 0o755 },
      "/var/opt/turnstone": { type: "dir", uid: 0, gid: 0, mode: 0o755 }, "/var/opt/turnstone/turnstone": { type: "file", uid: 0, gid: 0, mode: 0o755 },
      "/var/lib/purser-turnstone": { type: "dir", uid: T, gid: T, mode: 0o700 }, "/var/lib": { type: "dir", uid: 0, gid: 0, mode: 0o755 }, "/var/lib/purser-turnstone/Turnstone.AppImage": { type: "file", uid: T, gid: T, mode: 0o700 },
      "/home/owner/Turnstone.AppImage": { type: "file", uid: 0, gid: 0, mode: 0o755 },
    };
    for (const [k, v] of Object.entries(over)) { if (v === null) delete base[k]; else base[k] = { ...(base[k] ?? { type: "file", uid: 0, gid: 0, mode: 0o755 }), ...v }; }
    return { lstat: (p: string) => base[p] ?? null, realpath: (p: string) => (base[p] ? (base[p]!.type === "link" ? "/elsewhere" : p) : null) };
  };
  const app = "/var/opt/turnstone/turnstone";

  it("runs a root-owned program in root's directories, or Turnstone's own in its home", () => {
    expect(checkTurnstoneApp(app, tree(), T)).toEqual({ ok: true, path: app });
    expect(checkTurnstoneApp("/var/lib/purser-turnstone/Turnstone.AppImage", tree(), T)).toMatchObject({ ok: true });
  });

  it("refuses the owner's file, a writable file or directory, a link, a home or temporary folder, a relative or dotted path", () => {
    const refuse: [string, unknown, ReturnType<typeof tree>][] = [
      ["owned by the owner", app, tree({ [app]: { uid: 1000 } })],
      ["world-writable", app, tree({ [app]: { mode: 0o757 } })],
      ["group-writable, not root's group", app, tree({ [app]: { mode: 0o775, gid: 1000 } })],
      ["not executable", app, tree({ [app]: { mode: 0o644 } })],
      ["a directory", "/var/opt/turnstone", tree()],
      ["a world-writable directory above it", app, tree({ "/var/opt/turnstone": { mode: 0o777 } })],
      ["a directory above it owned by the owner", app, tree({ "/var/opt": { uid: 1000 } })],
      ["a directory group-writable by another group", app, tree({ "/var/opt/turnstone": { mode: 0o775, gid: 1000 } })],
      ["a symbolic link", app, tree({ [app]: { type: "link" } })],
      ["missing", app, tree({ [app]: null })],
      ["in a home", "/home/owner/Turnstone.AppImage", tree()],
      ["in /tmp", "/tmp/t", tree({ "/tmp/t": {} })],
      ["relative", "turnstone", tree()],
      ["dotted", "/var/opt/turnstone/../turnstone/turnstone", tree()],
      ["a shell word", "/var/opt/turnstone/t;rm", tree()],
      ["not a string", 7, tree()],
    ];
    for (const [why, p, fs] of refuse) expect(checkTurnstoneApp(p, fs, T).ok, why).toBe(false);
  });

  it("records the SHA-256 at the first start, keeps it when the same, warns on a change, starts again from a broken record", () => {
    const a = "a".repeat(64), b = "b".repeat(64), t1 = new Date("2026-12-20T10:00:00Z"), t2 = new Date("2026-12-21T10:00:00Z");
    const first = recordTurnstoneApp(null, app, a, t1);
    expect(first).toMatchObject({ event: "first", warning: null, record: { sha256: a, first_seen: t1.toISOString(), changes: [] } });
    const same = recordTurnstoneApp(JSON.stringify(first.record), app, a, t2);
    expect(same).toMatchObject({ event: "same", warning: null, record: { first_seen: t1.toISOString(), last_seen: t2.toISOString() } });
    const changed = recordTurnstoneApp(JSON.stringify(same.record), app, b, t2);
    expect(changed.event).toBe("changed");
    expect(changed.warning).toMatch(/^Turnstone's app changed: the program \(aaaaaaaaaaaa… to bbbbbbbbbbbb…\): an update, or not/);
    expect(changed.record.changes).toEqual([{ at: t2.toISOString(), path: app, from: a, to: b, tree_from: null, tree_to: null }]);
    expect(recordTurnstoneApp("{nope", app, a, t2)).toMatchObject({ event: "record_unreadable", record: { sha256: a } });
    expect(bin).toContain("recordTurnstoneApp(text(TURNSTONE_RECORD), app.path, await sha256File(app.path), new Date(), tree ? treeDigest(tree,");
    expect(bin).toContain("WARNING: ${rec.warning}");
  });

  it("hashes the whole install folder (resources/app.asar too): a change there is a change; an owner-writable entry is refused", () => {
    const sha = (x: string) => createHash("sha256").update(x).digest("hex");
    const f = (uid = 0, mode = 0o644, type: FileInfo["type"] = "file"): FileInfo => ({ type, uid, gid: 0, mode });
    const tree: TreeEntry[] = [
      { rel: ".", info: f(0, 0o755, "dir"), sha256: null, link: null },
      { rel: "turnstone", info: f(0, 0o755), sha256: "a".repeat(64), link: null },
      { rel: "resources", info: f(0, 0o755, "dir"), sha256: null, link: null },
      { rel: "resources/app.asar", info: f(), sha256: "c".repeat(64), link: null },
      { rel: "libffmpeg.so", info: f(0, 0o777, "link"), sha256: null, link: "lib/libffmpeg.so.1" },
    ];
    expect(checkTurnstoneTree(tree, T)).toBeNull();
    const d1 = treeDigest(tree, sha), swapped = tree.map((e) => (e.rel === "resources/app.asar" ? { ...e, sha256: "d".repeat(64) } : e));
    expect(treeDigest(swapped, sha)).not.toBe(d1);
    expect(treeDigest([...tree].reverse(), sha)).toBe(d1);
    expect(treeDigest(tree.map((e) => (e.rel === "libffmpeg.so" ? { ...e, link: "/home/owner/evil.so" } : e)), sha)).not.toBe(d1);
    for (const [why, bad] of [["owner's asar", { info: f(1000) }], ["world-writable asar", { info: f(0, 0o666) }], ["group-writable by another group", { info: { ...f(0, 0o664), gid: 1000 } }], ["a socket", { info: f(0, 0o755, "socket") }]] as const) expect(checkTurnstoneTree(tree.map((e) => (e.rel === "resources/app.asar" ? { ...e, ...bad } : e)), T), why).not.toBeNull();
    expect(checkTurnstoneTree(Array.from({ length: 50_001 }, (_, i) => ({ rel: `f${i}`, info: f(), sha256: "a".repeat(64), link: null })), T)).toMatch(/50,000/);
    expect(treeRootOf("/var/opt/turnstone/opt/Turnstone/turnstone")).toBe("/var/opt/turnstone/opt/Turnstone");
    expect(treeRootOf("/var/opt/turnstone/Turnstone.AppImage")).toBeNull();
    const t1 = new Date("2026-12-20T10:00:00Z"), a = "a".repeat(64);
    const first = recordTurnstoneApp(null, app, a, t1, d1);
    const asar = recordTurnstoneApp(JSON.stringify(first.record), app, a, t1, treeDigest(swapped, sha));
    expect(asar.event).toBe("changed");
    expect(asar.warning).toMatch(/its install folder/);
    expect(asar.record.changes[0]).toMatchObject({ from: a, to: a, tree_from: d1 });
    expect(bin).toContain("const treeBad = tree ? checkTurnstoneTree(tree, tuid) : null;");
  });

  it("the owner's request names a Wayland display: never X11", () => {
    expect(parseTurnstoneRequest("APP=/var/opt/turnstone/turnstone\nWAYLAND=wayland-0\n")).toEqual({ ok: true, app, wayland: "wayland-0" });
    expect(parseTurnstoneRequest("APP=/var/opt/turnstone/turnstone\nWAYLAND=:0\n")).toMatchObject({ ok: false });
    expect(parseTurnstoneRequest("APP=/var/opt/turnstone/turnstone\n")).toMatchObject({ ok: false, reason: expect.stringMatching(/never X11/) });
    expect(parseTurnstoneRequest(null)).toMatchObject({ ok: false });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("root never follows a link the owner or the gate's user planted", () => {
  it("the Wayland socket: opened without following a link, checked on the handle, bound from the handle; the ACL set as the owner", async () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-ts-sock-")); dirs.push(dir);
    const sockPath = join(dir, "wayland-0");
    const srv = createTcp(); servers.push(srv);
    await new Promise<void>((r) => srv.listen(sockPath, r));
    const me = process.getuid!();
    const ok = openOwnerSocket(sockPath, me);
    expect(ok.ok).toBe(true);
    if (ok.ok) closeSync(ok.fd);
    symlinkSync(sockPath, join(dir, "wayland-1"));
    expect(openOwnerSocket(join(dir, "wayland-1"), me)).toEqual({ ok: false, reason: "the Wayland socket's path is a link" });
    writeFileSync(join(dir, "shadow"), "secret");
    symlinkSync(join(dir, "shadow"), join(dir, "wayland-2"));
    expect(openOwnerSocket(join(dir, "wayland-2"), me)).toMatchObject({ ok: false });
    expect(openOwnerSocket(join(dir, "shadow"), me)).toEqual({ ok: false, reason: "not a socket" });
    expect(openOwnerSocket(sockPath, me + 1)).toEqual({ ok: false, reason: "the socket is not the owner's" });
    expect(openOwnerSocket(join(dir, "nope"), me)).toMatchObject({ ok: false });
    // The program binds the checked handle (fd 3, mount -c: no second look at the path); setfacl runs as the owner, never as root.
    expect(bin).toContain('spawnSync(MOUNT, ["-c", "--bind", "/proc/self/fd/3", b.target]');
    expect(bin).toContain('const MOUNT = "/usr/bin/mount";');
    expect(bin).toContain("stdio: [\"ignore\", \"pipe\", \"pipe\", sock.fd]");
    expect(bin).not.toMatch(/run\("setfacl"|run\("mount", \["--bind"/);
    expect((bin.match(/run\("setpriv", \[`--reuid=\$\{uid\}`, `--regid=\$\{gid\}`, "--clear-groups", "--no-new-privs", "setfacl", "-P"/g) ?? []).length).toBe(2);
    expect(bin).toContain("readOwnerFile(`/run/user/${uid}/purser/turnstone.request`, uid)");
    expect(bin).toContain("constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK");
  });

  it("the stop mark in the gate's directory: a planted link at the temporary or the final name is never written through", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-ts-mark-")); dirs.push(dir);
    const victim = join(dir, "shadow"), mark = join(dir, "turnstone-stopped.json");
    writeFileSync(victim, "root:secret\n");
    symlinkSync(victim, `${mark}.part`);
    writeNoFollow(mark, "{\"mark\":1}\n");
    expect(readFileSync(victim, "utf8")).toBe("root:secret\n");
    expect(lstatSync(mark).isFile()).toBe(true);
    expect(readFileSync(mark, "utf8")).toBe("{\"mark\":1}\n");
    expect(existsSync(`${mark}.part`)).toBe(false);
    rmSync(mark); symlinkSync(victim, mark);
    writeNoFollow(mark, "{\"mark\":2}\n");
    expect(readFileSync(victim, "utf8")).toBe("root:secret\n");
    expect(lstatSync(mark).isFile()).toBe(true);
    expect(statSync(mark).mode & 0o777).toBe(0o644);
    expect(bin).toContain("writeNoFollow(TURNSTONE_STOP_MARK,");
    expect(bin).not.toMatch(/writeAtomic\(TURNSTONE_STOP_MARK/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the launcher and the image", () => {
  const path = join(WS, "rootfs/usr/libexec/purser/purser-turnstone");
  it("the shell script parses (bash -n), stops on the first error, quotes what it is given and fetches nothing", () => {
    expect(spawnSync("bash", ["-n", path]).status).toBe(0);
    expect(launcher.split("\n")[0]).toBe("#!/bin/bash");
    expect(launcher).not.toMatch(/\$[12]\b(?!")|`/);
    expect(launcher).toMatch(/^set -euo pipefail$/m);
    expect(launcher).not.toMatch(/\beval\b|\bcurl\b|\bwget\b|sudo /);
  });

  it("start refuses root and X11; stop needs no key; run only inside the unit", () => {
    expect(launcher).toContain('[ "$(id -u)" -ne 0 ] || { tell "start it as yourself, not as root"; exit 2; }');
    expect(launcher).toContain('if ! [[ "${WAYLAND_DISPLAY:-}" =~ ^wayland-[0-9]{1,2}$ ]]; then tell "Turnstone runs in a Wayland session only');
    expect(launcher).toMatch(/stop\)\n\s+if \[ "\$\(id -u\)" -eq 0 \]; then systemctl stop 'purser-turnstone@\*\.service'; else systemctl stop "purser-turnstone@\$\(me\)\.service"; fi/);
    expect(launcher).toContain('[ "$(id -un)" = purser-turnstone ] || { echo "purser-turnstone run: only inside the sandbox unit"');
  });

  it("the image never downloads or bundles Turnstone; it bundles the program, enables the units, links the command", () => {
    const cf = readFileSync(join(WS, "Containerfile"), "utf8");
    expect(cf).not.toMatch(/myturnstone|Turnstone-amd64/i);
    expect(bin).not.toMatch(/https?:\/\/[^"`\s]*myturnstone/);
    expect(PROGRAMS as readonly string[]).toContain("purser-turnstone");
    for (const u of ["purser-turnstone-nft.service", "purser-turnstone-egress.socket", "purser-turnstone-mcp-relay.socket"]) expect(cf, u).toContain(u);
    // Purser's MCP endpoint for it is not enabled for every session: the launcher starts it with Turnstone and stops it after.
    expect(cf).not.toMatch(/purser-turnstone-mcp\.socket/);
    expect(launcher).toContain("systemctl --user start purser-turnstone-mcp.socket");
    expect(launcher).toContain("systemctl --user stop purser-turnstone-mcp.socket purser-turnstone-mcp.service");
    expect(cf).toContain("ln -sf ../libexec/purser/purser-turnstone /usr/bin/purser-turnstone");
    const bundle = readFileSync(join(WS, "scripts/bundle.ts"), "utf8");
    expect(bundle).toMatch(/"turnstone\.nft", "turnstone-ns\.nft", "turnstone-egress\.conf"/);
  });
});
