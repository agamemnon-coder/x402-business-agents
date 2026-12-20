// The Security Center's red team, self-audit, honeyfiles and tamper timeline as purser-desk calls (./actions.ts):
// redteam.run, redteam.export, selfaudit.read, selfaudit.probe, honey.plant, tamper.read. One set of handlers for both
// back ends: live.ts hands it this machine's commands and files, branding/sample.ts the labelled sample outputs below.
// Every command is a fixed argv (no shell, nothing from the request in it); every output goes through the parsers of
// ./selfAudit.ts, which refuse what they do not recognise; the probe takes only this machine's own addresses.
import { execFile, spawn } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { connect as netConnect } from "node:net";
import { join } from "node:path";
import { parseJournal } from "./journal.js";
import { loadPayloads, runRedteam, signReport, verifyReport } from "./redteamOs.js";
import { attackSurface, avcSummary, honeyView, HONEY_PLANT, HONEY_REPLANT_UNIT, parseAvc, parseGetcap, parseGetenforce, parseIpAddr, parseSs, parseSuid, parseUnitShow, parseUsbHistory, parseZones, selfProbe, usbHistory, whatCanReachMe, type Connect, type Parsed } from "./selfAudit.js";
import { tamperTimeline } from "./tamper.js";
import type { Reply } from "./desk.js";

export type RunAsync = (cmd: string, args: readonly string[], timeoutMs: number) => Promise<{ status: number | null; stdout: string }>;

/** The fixed commands, argv only. */
export const COMMANDS = {
  ip: ["ip", ["-j", "addr", "show"]],
  ss: ["ss", ["-H", "-t", "-u", "-l", "-n", "-p"]],
  zones: ["firewall-cmd", ["--list-all-zones"]],
  suid: ["find", ["/usr", "/etc", "/opt", "/var", "-xdev", "-perm", "/6000", "-type", "f", "-printf", "%m %u %g %p\\n"]],
  caps: ["getcap", ["-r", "/usr", "/opt"]],
  selinux: ["getenforce", []],
  avc: ["journalctl", ["_TRANSPORT=audit", "--since", "-7d", "-g", "avc:", "-o", "json", "--no-pager", "-n", "2000"]],
  usb: ["journalctl", ["-u", "usbguard.service", "--since", "-30d", "-o", "json", "--no-pager", "-n", "2000"]],
  honeyUnit: ["systemctl", ["show", "purser-honey-plant.service", "-p", "ActiveState,Result,ExecMainExitTimestamp,ConditionResult"]],
  honeyPlant: ["run0", ["systemctl", "start", HONEY_REPLANT_UNIT]],
  tamperJournal: ["journalctl", ["--since", "-7d", "-p", "0..5", "-o", "json", "--no-pager", "-n", "3000"]],
  tamperUnits: ["journalctl", ["--since", "-7d", "-u", "purser-integrity.service", "-u", "purser-seal-check.service", "-u", "purser-guard.service", "-u", "usbguard.service", "-u", "purser-honey-plant.service", "-o", "json", "--no-pager", "-n", "2000"]],
} as const satisfies Record<string, readonly [string, readonly string[]]>;

export interface SecurityDeps {
  run: RunAsync;
  /** The repository's root (the corpus and the fixtures); null: only Purser OS's own attacks run. */
  repo: string | null;
  role: () => string;
  actions: () => { id: string; label: string; gate: string; app: string; hint?: string }[];
  sign: (text: string) => { publicKey: string; signature: string };
  now: () => Date;
  guard: () => unknown;
  audit: () => Promise<unknown>;
  seal: () => unknown;
  integrity: () => unknown;
  honeyScript: () => string | null;
  connect: Connect;
  /** Opens a terminal running argv (Purser Terminal), for what needs the administrator's password (run0 asks in it). */
  terminal: (argv: readonly string[]) => boolean;
  /** Writes an export and says where; absent: the export is returned, not written (the sample). */
  write?: (name: string, text: string) => string;
  sample?: boolean;
}

const ok = (data?: unknown, message?: string): Reply => ({ ok: true, data, message });
const no = (code: string, message: string): Reply => ({ ok: false, code, message: message.slice(0, 200) });

function readDir(dir: string, match: RegExp, max: number): { name: string; text: string }[] {
  try { return readdirSync(dir).filter((f) => match.test(f)).sort().slice(0, max).map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") })); } catch { return []; }
}

export function securityToolCalls(d: SecurityDeps) {
  const out = async (k: keyof typeof COMMANDS, timeout = 20_000): Promise<{ status: number | null; stdout: string } | null> => {
    const [cmd, args] = COMMANDS[k];
    try { return await d.run(cmd, args, timeout); } catch { return null; }
  };
  const need = (r: { status: number | null; stdout: string } | null, what: string, okStatus: readonly number[] = [0]): Parsed<string> =>
    r === null ? { ok: false, reason: `${what} did not run` } : r.status === null || !okStatus.includes(r.status) ? { ok: false, reason: `${what} exited ${r.status ?? "on a signal"}` } : { ok: true, data: r.stdout };
  const then = <A, B>(p: Parsed<A>, f: (a: A) => Parsed<B>): Parsed<B> => (p.ok ? f(p.data) : p);

  async function redteam() {
    const corpus = d.repo ? readDir(join(d.repo, "docs/redteam/corpus/try"), /^[0-9a-f]{64}\.json$/, 400) : [];
    const fixtures = d.repo ? readDir(join(d.repo, "fixtures"), /INJECTION.*\.txt$|injection.*\.txt$/, 40) : [];
    const { payloads, skipped } = loadPayloads({ corpus, fixtures });
    const report = await runRedteam({ payloads, skipped, role: d.role(), actions: d.actions(), now: d.now(), sample: d.sample });
    return { report, corpus: corpus.length, fixtures: fixtures.length, repo: d.repo !== null };
  }

  async function audit() {
    const [ip, ss, zones, suid, caps, se, avc, usb, unit] = await Promise.all([out("ip"), out("ss"), out("zones"), out("suid", 60_000), out("caps", 60_000), out("selinux"), out("avc"), out("usb"), out("honeyUnit")]);
    // find and getcap exit 1 when a directory was not readable as this user: what they printed still stands.
    const inputs = {
      ip: then(need(ip, "ip"), parseIpAddr),
      ss: then(need(ss, "ss"), parseSs),
      zones: then(need(zones, "firewall-cmd"), parseZones),
      suid: then(need(suid, "find", [0, 1]), parseSuid),
      caps: then(need(caps, "getcap", [0, 1]), parseGetcap),
      selinux: then(need(se, "getenforce"), parseGetenforce),
      avc: then(need(avc, "journalctl (audit)", [0, 1]), (t) => parseAvc(parseJournal(t))),
      usb: then(need(usb, "journalctl (usbguard)", [0, 1]), (t) => parseUsbHistory(parseJournal(t))),
    };
    const g = d.guard() as { findings?: { kind?: string; at?: string; summary?: string; severity?: string }[] } | null;
    const reads = (g?.findings ?? []).filter((f) => f.kind === "honeyfile-read").map((f) => ({ at: String(f.at ?? ""), summary: String(f.summary ?? "").slice(0, 300), severity: String(f.severity ?? "critical") }));
    const unitShow = then(need(unit, "systemctl show"), parseUnitShow);
    return {
      sample: !!d.sample,
      surface: attackSurface(inputs),
      reach: inputs.ip.ok && inputs.ss.ok && inputs.zones.ok ? whatCanReachMe(inputs.ip.data, inputs.ss.data, inputs.zones.data) : null,
      listeners: inputs.ss.ok ? inputs.ss.data : null,
      zones: inputs.zones.ok ? inputs.zones.data : null,
      suid: inputs.suid.ok ? inputs.suid.data : null,
      caps: inputs.caps.ok ? inputs.caps.data : null,
      selinux: inputs.selinux.ok ? inputs.selinux.data : null,
      avc: inputs.avc.ok ? { count: inputs.avc.data.length, groups: avcSummary(inputs.avc.data) } : null,
      usb: inputs.usb.ok ? usbHistory(inputs.usb.data) : null,
      honey: honeyView({ script: d.honeyScript(), plantUnit: unitShow, reads }),
      notProven: Object.fromEntries(Object.entries(inputs).filter(([, v]) => !v.ok).map(([k, v]) => [k, (v as { reason: string }).reason])),
    };
  }

  return {
    "redteam.run": async () => ok(await redteam()),
    "redteam.export": async () => {
      const r = await redteam();
      const signed = signReport(r.report, d.sign);
      const v = verifyReport(signed);
      if (!v.valid) return no("failed", `the report's signature did not check: ${v.why}`);
      const name = `purser-redteam-${r.report.ran_at.replace(/[:.]/g, "-")}.json`;
      const text = JSON.stringify(signed, null, 1);
      if (!d.write) return ok({ name, sha256: signed.sha256, algorithm: signed.algorithm, verified: v.valid, totals: r.report.totals, written: null }, "Sample: signed, not written");
      const path = d.write(name, text);
      return ok({ name, path, sha256: signed.sha256, algorithm: signed.algorithm, verified: v.valid, totals: r.report.totals, written: path }, `Signed report written: ${name}`);
    },
    "selfaudit.read": async () => ok(await audit()),
    "selfaudit.probe": async (b: unknown) => {
      const [ip, ss] = await Promise.all([out("ip"), out("ss")]);
      const ifaces = then(need(ip, "ip"), parseIpAddr), ls = then(need(ss, "ss"), parseSs);
      try { return ok(await selfProbe(b ?? { target: "127.0.0.1" }, ifaces.ok ? ifaces.data : [], ls.ok ? ls.data : [], d.connect)); } catch (e) { return no("not_local", (e as Error).message); }
    },
    "honey.plant": async () => {
      // run0 asks for the administrator's password in the terminal it opens; nothing here holds or sees it.
      const [cmd, args] = COMMANDS.honeyPlant;
      if (d.sample) return ok(null, `Sample: a terminal would open with ${cmd} ${args.join(" ")}`);
      return d.terminal([cmd, ...args]) ? ok(null, `A terminal opened: ${cmd} ${args.join(" ")}. Type the administrator's password there; fresh decoys replace the old ones.`) : no("failed", "the terminal did not open");
    },
    "tamper.read": async (b: unknown) => {
      const [j1, j2] = await Promise.all([out("tamperJournal"), out("tamperUnits")]);
      const journal = j1 || j2 ? [...parseJournal(j1?.stdout ?? ""), ...parseJournal(j2?.stdout ?? "")] : null;
      const seen = new Set<string>();
      const uniq = journal?.filter((l) => { const k = `${l.at}|${l.unit}|${l.message}`; if (seen.has(k)) return false; seen.add(k); return true; }) ?? null;
      try { return ok({ sample: !!d.sample, ...tamperTimeline({ audit: await d.audit().catch(() => null), journal: uniq, guard: d.guard(), seal: d.seal(), integrity: d.integrity() }, b ?? {}) }); } catch (e) { return no("bad_request", `not a filter: ${(e as Error).message.slice(0, 120)}`); }
    },
  };
}

/** The live back end's runner: execFile, argv only (no shell), a timeout and a 16 MiB cap. */
export const execRun: RunAsync = (cmd, args, timeoutMs) => new Promise((resolve) => {
  execFile(cmd, [...args], { encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
    const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : null) : 0;
    resolve({ status: code, stdout: stdout ?? "" });
  });
});
/** The live back end's connect: TCP to an address selfProbe already held to this machine. */
export const connectLocal: Connect = (host, port, timeoutMs) => new Promise((resolve) => {
  const s = netConnect({ host, port, timeout: timeoutMs });
  const done = (v: boolean) => { s.destroy(); resolve(v); };
  s.once("connect", () => done(true)); s.once("timeout", () => done(false)); s.once("error", () => done(false));
});
/** The system's terminal: Purser Terminal (purser-terminal, VTE), which replaced Ptyxis in the image. */
export const PURSER_TERMINAL = "/usr/libexec/purser/purser-terminal";
/** purser-terminal's argv for a new window in `dir`, running `command` there when given (else the login shell). */
export const terminalArgs = (dir: string | null, command?: readonly string[]): string[] => ["--new-window", ...(dir ? ["--working-directory", dir] : []), ...(command?.length ? ["--", ...command] : [])];
/** Starts purser-terminal with `args`, detached; false when it could not be started. */
export const openTerminal = (args: readonly string[]): boolean => { try { const c = spawn(PURSER_TERMINAL, [...args], { detached: true, stdio: "ignore" }); c.on("error", () => undefined); c.unref(); return true; } catch { return false; } };
/** The live back end's terminal: Purser Terminal in a new window running argv, detached. */
export const purserTerminal = (argv: readonly string[]): boolean => openTerminal(terminalArgs(null, argv));

/** The live back end's writer: ~/Purser/Exports, 0600, never over an existing file. */
export function exportWriter(dir: string) {
  return (name: string, text: string) => { mkdirSync(dir, { recursive: true }); const p = join(dir, name); writeFileSync(p, text, { mode: 0o600, flag: "wx" }); return p; };
}
export { HONEY_PLANT };

// ---------------------------------------------------------------------------------------------------------------
// The sample: what these commands print on a fresh Purser OS Workstation, labelled sample (renders and tests only).
const SAMPLE_US = (iso: string) => String(Date.parse(iso) * 1000);
export function sampleOutputs(now: number): Record<keyof typeof COMMANDS, string> {
  const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
  const j = (minAgo: number, unit: string, priority: number, message: string, transport = "journal") => JSON.stringify({ __REALTIME_TIMESTAMP: SAMPLE_US(at(minAgo)), PRIORITY: String(priority), _SYSTEMD_UNIT: unit, _TRANSPORT: transport, MESSAGE: message });
  return {
    ip: JSON.stringify([
      { ifindex: 1, ifname: "lo", flags: ["LOOPBACK", "UP"], operstate: "UNKNOWN", addr_info: [{ family: "inet", local: "127.0.0.1" }, { family: "inet6", local: "::1" }] },
      { ifindex: 3, ifname: "wlp0s20f3", flags: ["BROADCAST", "MULTICAST", "UP"], operstate: "UP", addr_info: [{ family: "inet", local: "192.168.1.23" }, { family: "inet6", local: "fe80::3a1b:2cff:fe4d:5e6f" }] },
      { ifindex: 4, ifname: "purser-vault0", flags: ["UP"], operstate: "UNKNOWN", addr_info: [] },
    ]),
    ss: [
      "tcp   LISTEN 0      511        127.0.0.1:8470       0.0.0.0:*    users:((\"node\",pid=2214,fd=3))",
      "tcp   LISTEN 0      4096   127.0.0.53%lo:53         0.0.0.0:*    users:((\"systemd-resolve\",pid=812,fd=19))",
      "tcp   LISTEN 0      128            [::1]:631           [::]:*    users:((\"cupsd\",pid=1190,fd=7))",
      "udp   UNCONN 0      0          127.0.0.54:53         0.0.0.0:*    users:((\"systemd-resolve\",pid=812,fd=20))",
      "udp   UNCONN 0      0    [fe80::3a1b:2cff:fe4d:5e6f]%wlp0s20f3:546 [::]:* users:((\"NetworkManager\",pid=901,fd=27))",
      "udp   UNCONN 0      0            0.0.0.0:5353        0.0.0.0:*    users:((\"avahi-daemon\",pid=870,fd=12))",
    ].join("\n"),
    zones: ["block", "  target: %%REJECT%%", "  interfaces: ", "  sources: ", "  services: ", "  ports: ", "  rich rules: ", "",
      "purser (default, active)", "  target: DROP", "  ingress-priority: 0", "  egress-priority: 0", "  icmp-block-inversion: no", "  interfaces: wlp0s20f3", "  sources: ", "  services: dhcpv6-client", "  ports: ", "  protocols: ", "  forward: yes", "  masquerade: no", "  forward-ports: ", "  source-ports: ", "  icmp-blocks: ", "  rich rules: ", "",
      "trusted", "  target: ACCEPT", "  interfaces: ", "  sources: ", "  services: ", "  ports: ", "  rich rules: "].join("\n"),
    suid: ["4755 root root /usr/bin/passwd", "4755 root root /usr/bin/su", "4111 root root /usr/bin/sudo", "4755 root root /usr/bin/pkexec", "4755 root root /usr/bin/fusermount3", "4755 root root /usr/bin/mount", "4755 root root /usr/bin/umount", "2755 root tty /usr/bin/write", "4755 root root /usr/lib/polkit-1/polkit-agent-helper-1", "4750 root dbus /usr/libexec/dbus-1/dbus-daemon-launch-helper", "4755 root root /usr/sbin/grub2-set-bootflag", "4755 root root /usr/sbin/unix_chkpwd"].join("\n"),
    caps: ["/usr/bin/newgidmap cap_setgid=ep", "/usr/bin/newuidmap cap_setuid=ep", "/usr/libexec/gstreamer-1.0/gst-ptp-helper cap_net_bind_service,cap_net_admin=ep", "/usr/sbin/clockdiff cap_net_raw=p"].join("\n"),
    selinux: "Enforcing\n",
    avc: [
      j(130, "", 5, "AVC avc:  denied  { read } for  pid=4410 comm=\"tracker-miner-f\" name=\"honey\" dev=\"dm-0\" ino=1311 scontext=unconfined_u:unconfined_r:unconfined_t:s0 tcontext=system_u:object_r:etc_t:s0 tclass=dir permissive=0", "audit"),
      j(70, "", 5, "AVC avc:  denied  { connectto } for  pid=5120 comm=\"flatpak-session\" path=\"/run/purser-gate/gate.sock\" scontext=unconfined_u:unconfined_r:unconfined_t:s0 tcontext=system_u:system_r:unconfined_service_t:s0 tclass=unix_stream_socket permissive=0", "audit"),
      j(69, "", 5, "AVC avc:  denied  { connectto } for  pid=5121 comm=\"flatpak-session\" path=\"/run/purser-gate/gate.sock\" scontext=unconfined_u:unconfined_r:unconfined_t:s0 tcontext=system_u:system_r:unconfined_service_t:s0 tclass=unix_stream_socket permissive=0", "audit"),
    ].join("\n"),
    usb: [
      j(2880, "usbguard.service", 6, "uid=0 pid=702 result='SUCCESS' device.system_name='/devices/pci0000:00/0000:00:14.0/usb3/3-1' target.new='allow' device.rule='allow id 1050:0407 serial \"\" name \"YubiKey OTP+FIDO+CCID\" via-port \"3-1\" with-interface { 03:01:01 03:00:00 0b:00:00 }' type='Device.Present'"),
      j(300, "usbguard.service", 4, "uid=0 pid=702 result='SUCCESS' device.system_name='/devices/pci0000:00/0000:00:14.0/usb3/3-2' target.new='block' device.rule='block id 0781:5581 serial \"4C531001\" name \"Ultra\" via-port \"3-2\" with-interface 08:06:50' type='Device.Insert'"),
      j(12, "usbguard.service", 4, "uid=0 pid=702 result='SUCCESS' device.system_name='/devices/pci0000:00/0000:00:14.0/usb3/3-2' target.new='reject' device.rule='reject id 1a86:7523 serial \"\" name \"USB Serial\" via-port \"3-2\" with-interface ff:01:02' type='Device.Insert'"),
    ].join("\n"),
    honeyUnit: "ActiveState=inactive\nResult=success\nExecMainExitTimestamp=Sat 2026-12-12 09:14:02 CET\nConditionResult=yes\n",
    honeyPlant: "",
    tamperJournal: [
      j(400, "purser-integrity.service", 6, "AIDE: 0 changed, 0 added, 0 removed; ostree fsck: ok"),
      j(300, "usbguard.service", 4, "Device blocked: 0781:5581 Ultra (sample)"),
      j(45, "purser-seal-check.service", 6, "seal: the firmware's measurements match the record (0,2,4,7)"),
      j(20, "gdm.service", 6, "session opened for user owner (sample)"),
    ].join("\n"),
    tamperUnits: [j(3, "purser-guard.service", 6, "guard pass: 0 findings, 0 actions")].join("\n"),
  };
}

/** The sample's runner: each fixed command prints its sample output; any other command is refused. */
export function sampleRun(now: number): RunAsync {
  const o = sampleOutputs(now);
  return async (cmd, args) => {
    const k = (Object.keys(COMMANDS) as (keyof typeof COMMANDS)[]).find((x) => COMMANDS[x][0] === cmd && COMMANDS[x][1].join("\0") === args.join("\0"));
    return k ? { status: 0, stdout: o[k] } : { status: 127, stdout: "" };
  };
}
