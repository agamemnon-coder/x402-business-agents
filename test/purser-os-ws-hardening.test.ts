// Purser OS Workstation, the upgrade: the owner's own uptime monitor (src/uptime.ts) and its Status app, the security
// panel (src/posture.ts), and more hardening (bootc kernel arguments, sysctls, USBGuard's base policy, auditd rules
// for the vault and the keys, the screen lock with the key, AIDE and ostree integrity). Checked without root, a TPM,
// GNOME or the network: probes and commands are faked; units are read and, where systemd-analyze runs, scored.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createBroker, passedFds } from "../appliance/workstation/src/broker.js";
import { defaults, renderNft, renderUptimeEgressConf, uptimeEgress, UPTIME_HOSTS, egressRules } from "../appliance/workstation/src/config.js";
import { aideBits, parseAide, summarise, unexpected } from "../appliance/workstation/src/integrity.js";
import { lockdownMode, posture, type PostureInputs } from "../appliance/workstation/src/posture.js";
import { DOWN_AFTER, probeOnce, PROBES, prune, readHistory, type Round, type Sources, status, StatusFile } from "../appliance/workstation/src/uptime.js";
import { readAllow } from "../appliance/shell/src/egress.js";
import { indicatorView, notifications } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/state.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";

const ROOT = process.cwd();
const WS = join(ROOT, "appliance/workstation");
const R = (f: string) => readFileSync(join(WS, "rootfs", f), "utf8");
const NOW = Date.parse("2026-12-05T12:00:00Z");
const dirs: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "purser-wsh-")); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const exe = (f: string, body: string) => { writeFileSync(f, body); chmodSync(f, 0o755); };

// ---------------------------------------------------------------------------------------------------------------------
describe("the uptime monitor: what it probes and how it decides", () => {
  const src = (o: Partial<Sources> = {}): Sources => ({
    https: async () => ({ status: 200, ms: 84 }),
    vault: async () => ({ vault: "ready", n2: "authenticated" }),
    n2Link: () => null,
    witness: async () => ({ configured: false, answer: null }),
    now: () => NOW,
    ...o,
  });
  it("probes exactly kit11 and purser-try at /, /security and /health, the link, N2, the witness and the vault", () => {
    expect(PROBES.filter((p) => p.kind === "https").map((p) => `${p.host}${p.path}`)).toEqual(UPTIME_HOSTS.flatMap((h) => ["/", "/security", "/health"].map((p) => `${h}${p}`)));
    expect(UPTIME_HOSTS).toEqual(["kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev"]);
    expect(PROBES.filter((p) => p.kind !== "https").map((p) => p.id)).toEqual(["link:n1-n2", "local:n2", "local:witness", "local:vault"]);
  });
  it("all up; an HTTP error or no answer is down; the link, N2 and the vault from their own reports; no witness is 'off'", async () => {
    const ok = await probeOnce(src());
    expect(ok.results.every((r) => r.state === "up" || (r.id === "local:witness" && r.state === "off"))).toBe(true);
    const bad = await probeOnce(src({
      https: async (host, path) => { if (path === "/health") throw new Error("ECONNRESET"); return { status: host.startsWith("kit11") ? 503 : 200, ms: 90 }; },
      vault: async () => ({ vault: "sealed", n2: "connecting" }),
      witness: async () => ({ configured: true, answer: null }),
    }));
    const by = Object.fromEntries(bad.results.map((r) => [r.id, r]));
    expect(by["kit11:root"]).toMatchObject({ state: "down", detail: "HTTP 503" });
    expect(by["purser-try:health"]).toMatchObject({ state: "down", ms: null });
    expect(by["purser-try:security"]!.state).toBe("up");
    expect(by["link:n1-n2"]!.state).toBe("degraded");
    expect(by["local:vault"]!.state).toBe("degraded");
    expect(by["local:witness"]).toMatchObject({ state: "down", detail: "no answer on 127.0.0.1:8441" });
    // On the appliance N2's own link.json is the source, with its round-trip time.
    const appl = await probeOnce(src({ vault: async () => null, n2Link: () => ({ state: "authenticated", rtt_ms: 37.4 }) }));
    expect(appl.results.find((r) => r.id === "link:n1-n2")).toMatchObject({ state: "up", ms: 37 });
    expect(appl.results.find((r) => r.id === "local:vault")!.state).toBe("down");
    // A made-up link state is no report, never "up".
    expect((await probeOnce(src({ vault: async () => ({ vault: "ready", n2: "fine, trust me" }) }))).results.find((r) => r.id === "link:n1-n2")!.state).toBe("down");
  });
  const round = (minAgo: number, over: Record<string, "up" | "down" | "degraded" | "off"> = {}): Round => ({ at: new Date(NOW - minAgo * 60_000).toISOString(), results: PROBES.map((p) => ({ id: p.id, state: over[p.id] ?? "up", ms: 50, detail: over[p.id] ?? "up" })) });
  it("one failed round is a flap, not an incident; two in a row are, with their start, end and length", () => {
    const flap = [round(5), round(4, { "kit11:health": "down" }), round(3), round(2), round(1)];
    expect(status(flap, NOW).incidents).toEqual([]);
    expect(DOWN_AFTER).toBe(2);
    const outage = [round(6), round(5, { "kit11:health": "down" }), round(4, { "kit11:health": "down" }), round(3, { "kit11:health": "down" }), round(2), round(1)];
    const s = status(outage, NOW);
    expect(s.incidents).toEqual([{ id: "kit11:health", label: "kit11 /health", from: new Date(NOW - 4 * 60_000).toISOString(), to: new Date(NOW - 2 * 60_000).toISOString(), minutes: 2, detail: "down" }]);
    const p = s.probes.find((x) => x.id === "kit11:health")!;
    expect(p.state).toBe("up");
    expect(p.uptime_24h).toBe(66.67);
    const open = status([round(3), round(2, { "local:vault": "down" }), round(1, { "local:vault": "down" })], NOW);
    expect(open.down).toEqual(["local:vault"]);
    expect(open.incidents[0]).toMatchObject({ id: "local:vault", to: null, minutes: null });
  });
  it("nothing is up without a live answer: an old history is 'unknown'; 'off' never counts against uptime", () => {
    const s = status([round(30)], NOW);
    expect(s.probes.every((p) => p.state === "unknown")).toBe(true);
    const w = status([round(2, { "local:witness": "off" }), round(1, { "local:witness": "off" })], NOW).probes.find((p) => p.id === "local:witness")!;
    expect([w.state, w.uptime_24h]).toEqual(["off", null]);
  });
  it("keeps 7 days, skips lines that do not parse, and its status parses as purser-desk reads it", () => {
    const text = [JSON.stringify(round(8 * 24 * 60)), "not json", JSON.stringify({ at: "x", results: [] }), JSON.stringify(round(1))].join("\n");
    const h = readHistory(text);
    expect(h.skipped).toBe(2);
    expect(prune(h.rounds, NOW)).toHaveLength(1);
    expect(StatusFile.safeParse(JSON.parse(JSON.stringify(status(h.rounds, NOW)))).success).toBe(true);
    expect(StatusFile.safeParse({ ...status(h.rounds, NOW), extra: 1 }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the monitor's sandbox and egress: loopback only, its proxy reaches the two hosts only", () => {
  const unit = (u: string) => R(`usr/lib/systemd/system/${u}`);
  it("purser-uptime: DynamicUser, no new privileges, AF_UNIX and AF_INET only, loopback only, read-only system, binds nothing", () => {
    const u = unit("purser-uptime.service");
    for (const l of ["DynamicUser=yes", "User=purser-uptime", "NoNewPrivileges=yes", "CapabilityBoundingSet=", "ProtectSystem=strict", "ProtectHome=yes", "PrivateDevices=yes", "RestrictAddressFamilies=AF_UNIX AF_INET", "IPAddressDeny=any", "IPAddressAllow=localhost", "SocketBindDeny=any", "MemoryDenyWriteExecute=yes", "RuntimeDirectoryMode=0755", "StateDirectoryMode=0700"]) expect(u, l).toMatch(new RegExp(`^${l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    expect(u).toMatch(/node --jitless/);
    const e = unit("purser-uptime-egress.service");
    for (const l of ["DynamicUser=yes", "User=purser-uptime-egress", "NoNewPrivileges=yes", "ProtectSystem=strict", "RestrictAddressFamilies=AF_UNIX AF_INET", "SocketBindDeny=any"]) expect(e, l).toContain(`\n${l}\n`);
    expect(e).toMatch(/^IPAddressDeny=10\.0\.0\.0\/8 172\.16\.0\.0\/12 192\.168\.0\.0\/16 100\.64\.0\.0\/10 169\.254\.0\.0\/16 multicast$/m);
    expect(unit("purser-uptime-egress.socket")).toMatch(/^ListenStream=127\.0\.0\.1:8453$/m);
    expect(R("usr/lib/sysusers.d/purser-workstation.conf")).toMatch(/^u purser-uptime +- /m);
  });
  it.skipIf(spawnSync("systemd-analyze", ["security", "--help"], { encoding: "utf8" }).stdout.indexOf("--offline") < 0)("both units score 2.0 or less in systemd-analyze security", () => {
    for (const u of ["purser-uptime.service", "purser-uptime-egress.service"]) {
      const r = spawnSync("systemd-analyze", ["security", "--offline=true", join(WS, "rootfs/usr/lib/systemd/system", u)], { encoding: "utf8" });
      const m = /Overall exposure level for .*: ([0-9.]+)/.exec(r.stdout + r.stderr);
      expect(m, r.stdout + r.stderr).not.toBeNull();
      expect(Number(m![1]), u).toBeLessThanOrEqual(2.0);
    }
  });
  it("the proxy's allowlist is exactly the two hosts on 443; the firewall holds both users; the table shows it", () => {
    const d = temp();
    writeFileSync(join(d, "uptime-egress.conf"), renderUptimeEgressConf());
    expect(readAllow(join(d, "uptime-egress.conf"))).toEqual(UPTIME_HOSTS.map((host) => ({ host, port: 443 })));
    const nft = renderNft({ ...defaults(), n1: { host: "203.0.113.10", port: 7443 } });
    expect(nft).toMatch(/ip daddr 127\.0\.0\.1 tcp dport 8453 meta skuid != "purser-uptime" counter reject/);
    expect(nft).toMatch(/meta skuid "purser-uptime" ip daddr != 127\.0\.0\.0\/8 counter drop/);
    expect(nft).toMatch(/meta skuid "purser-uptime-egress" ip daddr != 127\.0\.0\.0\/8 tcp dport 443 accept/);
    expect(nft).toMatch(/meta skuid "purser-uptime-egress" ip daddr != 127\.0\.0\.0\/8 counter drop/);
    expect(nft).toMatch(/meta skuid "purser-uptime-egress" meta nfproto ipv6 counter drop/);
    writeFileSync(join(d, "w.nft"), nft.replace(/"@DESKTOP_USER@"/g, '"root"').replace(/"purser-[a-z-]+"/g, '"root"'));
    const r = spawnSync("nft", ["-c", "-f", join(d, "w.nft")], { encoding: "utf8" });
    if (r.status !== null && !/Operation not permitted|cache initialization/.test(r.stderr)) expect(r.status, r.stderr).toBe(0);
    expect(uptimeEgress().map((x) => [x.host, x.port, x.via, x.on])).toEqual(UPTIME_HOSTS.map((h) => [h, 443, "uptime-proxy", true]));
    // The owner's integrations stay off by default: the monitor's table is its own.
    expect(egressRules(defaults()).some((x) => x.via === "uptime-proxy")).toBe(false);
  });
  it("the vault's status-only socket answers status and refuses anything else, an approval above all", async () => {
    const forwarded: string[] = [];
    const b = createBroker({ forward: async (line) => { forwarded.push(line); const id = (JSON.parse(line) as { id: string }).id; return JSON.stringify({ ok: true, id, status: { vault: "ready", key_host: "ready", n2: "authenticated", pending: 0, fido2: "enrolled", measured: true, image: "0123456789abcdef" } }); }, statusOnly: true });
    const sock = join(temp(), "s.sock");
    await new Promise<void>((r) => b.listen(sock, r));
    const ask = (msg: unknown) => new Promise<Record<string, unknown>>((resolve) => { const c = connect(sock); let buf = ""; c.on("connect", () => c.write(`${JSON.stringify(msg)}\n`)); c.on("data", (x: Buffer) => { buf += x; if (buf.includes("\n")) { c.destroy(); resolve(JSON.parse(buf)); } }); });
    expect(await ask({ op: "status", id: "uptime-0001" })).toMatchObject({ ok: true, status: { vault: "ready" } });
    const terms = { schema: "kit11.approval-terms/v1", kind: "supplier_payment", proposal_id: "P-1", expires_at: "2026-12-05T13:00:00Z", payee: "Demo Supplier", amount: "10.00", currency: "EUR" };
    expect(await ask({ op: "approval.request", id: "uptime-0002", terms, expect_terms_sha256: "a".repeat(64) })).toMatchObject({ ok: false, code: "not_in_api", message: "this socket answers status only" });
    expect(forwarded).toHaveLength(1);
    b.close();
    expect(passedFds({ LISTEN_FDS: "2", LISTEN_FDNAMES: "api:status" })).toEqual({ api: 3, status: 4 });
    expect(passedFds({})).toEqual({});
    expect(R("usr/lib/systemd/system/purser-vault-status.socket")).toMatch(/SocketGroup=purser-uptime\nSocketMode=0660/);
    expect(R("usr/lib/systemd/system/purser-vault-broker.service")).toMatch(/^Sockets=purser-vault-broker\.socket purser-vault-status\.socket$/m);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the Status app and the top-bar indicator: down and recover notifications", () => {
  const live = (over: Record<string, unknown> = {}) => ({ at: new Date(NOW).toISOString(), guard: { state: "ok", incidents: 0, proposals: 0 }, vault: { state: "ready", pending: 0 }, n1: "authenticated", approvals: { waiting: 0 }, update: { state: "current", due: false }, keys: { rotation_due: false }, ...over });
  const down = (...ids: string[]) => ({ uptime: { down: ids.map((id) => ({ id, label: id.replace(":", " /") })) } });
  it("notifies a probe going down and recovering, once each; nothing when the monitor did not answer", () => {
    expect(notifications(live(down()), live(down("kit11:health")), NOW).map((n) => n.id)).toEqual(["uptime-down:kit11:health"]);
    expect(notifications(live(down("kit11:health")), live(down("kit11:health")), NOW)).toEqual([]);
    const rec = notifications(live(down("kit11:health")), live(down()), NOW);
    expect(rec).toEqual([expect.objectContaining({ id: "uptime-up:kit11:health", urgency: "normal", open: "status" })]);
    expect(notifications(live(down("kit11:health")), live({ uptime: { down: null } }), NOW)).toEqual([]);
    expect(notifications(live(), live({ integrity: { state: "changed" } }), NOW).map((n) => n.id)).toEqual(["integrity"]);
  });
  it("a probe down or a changed file turns the indicator red; no monitor answer adds no row", () => {
    expect(indicatorView(live(down("local:vault")), NOW).level).toBe("alert");
    expect(indicatorView(live(down()), NOW).rows.find((r) => r.id === "uptime")).toMatchObject({ value: "All up", level: "ok" });
    expect(indicatorView(live(), NOW).rows.some((r) => r.id === "uptime")).toBe(false);
    expect(indicatorView(live({ integrity: { state: "changed" } }), NOW).level).toBe("alert");
  });
  it("the Status app is an app of the registry, with its window, its read, and the view in desk.js", async () => {
    const desk = readFileSync(join(WS, "ui/desk.js"), "utf8");
    expect(desk).toMatch(/\["status", viewStatus\]/);
    expect(existsSync(join(WS, "rootfs/usr/share/applications/os.purser.Status.desktop"))).toBe(true);
    expect(existsSync(join(WS, "rootfs/usr/share/icons/hicolor/scalable/apps/os.purser.Status.svg"))).toBe(true);
    const s = (await sampleBackend(NOW).reads.status()) as { uptime: { probes: { id: string; state: string }[]; incidents: unknown[] }; posture: { rows: { id: string }[] } };
    expect(s.uptime.probes).toHaveLength(PROBES.length);
    expect(s.uptime.incidents.length).toBeGreaterThan(0);
    expect(s.posture.rows.map((r) => r.id)).toEqual(["monitor", "firewall", "secure_boot", "tpm", "lockdown", "updates", "vault", "usbguard", "auditd", "selinux", "integrity", "seal", "unlock"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the security panel: what each command's answer means", () => {
  const base = (): PostureInputs => ({
    uptime: null,
    firewall: { state: "running\n", zone: "purser\n", perService: "active\n" },
    boot: { bootctl: "System:\n      Firmware: UEFI 2.80\n  Secure Boot: enabled (user)\n TPM2 Support: yes\n", lockdown: "none [integrity] confidentiality\n", cmdline: "BOOT_IMAGE=x lockdown=integrity" },
    updates: { booted: { version: "45.1", signed: true }, staged: null, timer: "active\n", lastCheck: "10:00", available: null },
    vault: { vault: "ready", n2: "authenticated", measured: true, fido2: "enrolled" },
    usbguard: "active\n", auditd: "active\n", selinux: "Enforcing\n",
    integrity: null, seal: { state: "ok", changed: [] }, unlockKeys: 1,
  });
  const row = (i: PostureInputs, id: string) => posture(i, NOW).rows.find((r) => r.id === id)!;
  it("reads Secure Boot and the TPM from bootctl status, and the lockdown mode in brackets", () => {
    expect(row(base(), "secure_boot")).toMatchObject({ value: "enabled (user)", level: "ok" });
    expect(row(base(), "tpm")).toMatchObject({ value: "yes", level: "ok" });
    expect(row({ ...base(), boot: { ...base().boot, bootctl: "  Secure Boot: disabled\n" } }, "secure_boot").level).toBe("bad");
    expect(row({ ...base(), boot: { ...base().boot, bootctl: "" } }, "tpm").level).toBe("off");
    expect(lockdownMode("[none] integrity confidentiality")).toBe("none");
    expect(row({ ...base(), boot: { ...base().boot, lockdown: "[none] integrity confidentiality" } }, "lockdown").level).toBe("bad");
  });
  it("red when a protection is off or something changed; grey with no answer; the monitor stale is grey, not green", () => {
    expect(row({ ...base(), firewall: { state: "not running", zone: "", perService: "inactive" } }, "firewall").level).toBe("bad");
    expect(row({ ...base(), firewall: { ...base().firewall, perService: "inactive" } }, "firewall").level).toBe("warn");
    expect(row({ ...base(), updates: { ...base().updates, booted: { version: "x", signed: false } } }, "updates").level).toBe("bad");
    expect(row({ ...base(), vault: null }, "vault").level).toBe("bad");
    expect(row({ ...base(), seal: { state: "changed", changed: ["7"] } }, "seal")).toMatchObject({ level: "bad", detail: expect.stringMatching(/PCR 7/) });
    expect(row({ ...base(), unlockKeys: 0 }, "unlock").level).toBe("warn");
    expect(row(base(), "monitor").level).toBe("off");
    expect(posture(base(), NOW).overall).toBe("ok");
    expect(posture({ ...base(), usbguard: "inactive" }, NOW).overall).toBe("alert");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("more hardening, each a file in the image", () => {
  it("kernel arguments (bootc kargs.d): every one the appliance already boots with; lockdown=integrity", () => {
    const toml = R("usr/lib/bootc/kargs.d/10-purser-hardening.toml");
    const kargs = JSON.parse(/^kargs = (\[.*\])$/m.exec(toml)![1]!) as string[];
    expect(toml).toMatch(/^match-architectures = \["x86_64"\]$/m);
    const appliance = readFileSync(join(ROOT, "appliance/mkosi.conf"), "utf8");
    for (const k of kargs.filter((x) => x !== "lockdown=integrity")) expect(appliance, k).toMatch(new RegExp(`^\\s+${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
    expect(kargs).toContain("lockdown=integrity");
    expect(appliance).toMatch(/^\s+lockdown=confidentiality$/m);
  });
  it("sysctls: every key the appliance's, each with its reason; the same value but the two desktop exceptions", () => {
    const parse = (t: string) => new Map(t.split("\n").filter((l) => /^-?[a-z]/.test(l)).map((l) => l.split("=").map((x) => x.trim()) as [string, string]));
    const ws = R("usr/lib/sysctl.d/90-purser-workstation.conf");
    const app = parse(readFileSync(join(ROOT, "appliance/mkosi.extra/usr/lib/sysctl.d/90-purser.conf"), "utf8"));
    const mine = parse(ws);
    const exceptions = { "kernel.yama.ptrace_scope": "1", "kernel.io_uring_disabled": "1" };
    for (const [k, v] of mine) { expect(app.has(k), k).toBe(true); expect(v, k).toBe((exceptions as Record<string, string>)[k] ?? app.get(k)); }
    const lines = ws.split("\n");
    for (let i = 0; i < lines.length; i++) if (/^[a-z]/.test(lines[i]!) && !/^[a-z]/.test(lines[i - 1] ?? "")) expect(lines[i - 1], lines[i]).toMatch(/^# /);
    expect(mine.get("kernel.core_pattern")).toBe("|/bin/false");
    expect(mine.has("user.max_user_namespaces")).toBe(false); // Flatpak's sandbox needs user namespaces
  });
  it("USBGuard: BadUSB shapes refused first, then internal devices, then the Solo 2 and YubiKeys without a keyboard; nothing by Espressif's vendor id", () => {
    const rules = R("etc/usbguard/rules.d/10-purser-base.conf").split("\n").filter((l) => l && !l.startsWith("#"));
    expect(rules.slice(0, 3).every((l) => l.startsWith("reject "))).toBe(true);
    expect(rules[3]).toBe('allow with-connect-type "hardwired"');
    expect(rules).toContain("allow id 1209:beee with-interface none-of { 03:01:* 03:02:* 08:*:* 02:*:* 0a:*:* 01:*:* 0e:*:* e0:*:* }");
    expect(rules.some((l) => /1050:\*/.test(l) && /none-of \{ 03:01:\*/.test(l))).toBe(true);
    expect(rules.some((l) => /303a/.test(l))).toBe(false);
    const udev = R("usr/lib/udev/rules.d/72-purser-security-keys.rules");
    expect(udev).toMatch(/1209.*beee/);
    const d = R("etc/usbguard/usbguard-daemon.conf");
    for (const l of ["ImplicitPolicyTarget=block", "PresentDevicePolicy=apply-policy", "InsertedDevicePolicy=apply-policy", "AuthorizedDefault=none", "IPCAllowedUsers=root", "RuleFolder=/etc/usbguard/rules.d/"]) expect(d).toMatch(new RegExp(`^${l}$`, "m"));
    const fb = R("usr/libexec/purser/purser-ws-firstboot");
    expect(fb).not.toMatch(/generate-policy/);
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toMatch(/chmod 0600 \/etc\/usbguard\/usbguard-daemon\.conf \/etc\/usbguard\/rules\.d\/10-purser-base\.conf/);
  });
  it("purser-usb-enrol enrols one blocked device by USBGuard's own description, after a yes, and nothing without an id and hash", () => {
    const d = temp(), bin = join(d, "bin"), log = join(d, "log");
    mkdirSync(bin);
    exe(join(bin, "usbguard"), `#!/bin/bash\necho "usbguard $*" >> "${log}"\nif [ "$1" = list-devices ]; then echo '7: block id 0781:5583 serial "4C53" name "Ultra Fit" hash "abc=" parent-hash "def=" via-port "1-2" with-interface 08:06:50 with-connect-type "hotplug"'; echo '9: block name "odd"'; fi\n`);
    const run = (n: string, input: string) => spawnSync(join(WS, "rootfs/usr/libexec/purser/purser-usb-enrol"), [n], { encoding: "utf8", input, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PURSER_USB_RULES: join(d, "rules.d/50.conf") } });
    expect(run("7", "no\n").status).toBe(1);
    expect(existsSync(join(d, "rules.d/50.conf"))).toBe(false);
    expect(run("7", "yes\n").status).toBe(0);
    expect(readFileSync(join(d, "rules.d/50.conf"), "utf8")).toBe('allow id 0781:5583 serial "4C53" name "Ultra Fit" hash "abc="\n');
    expect(readFileSync(log, "utf8")).toMatch(/usbguard allow-device 7/);
    expect(run("9", "yes\n").stderr).toMatch(/no id or hash/);
    expect(run("7; rm -rf /", "yes\n").status).toBe(2);
  });
  it("auditd: the vault, the keys and ptrace are watched, every path one the image makes, the rules locked last", () => {
    const rules = R("etc/audit/rules.d/50-purser-workstation.rules");
    expect(R("etc/audit/rules.d/99-purser-finalize.rules")).toMatch(/^-e 2$/m);
    const watched = [...rules.matchAll(/^-w (\S+) /gm)].map((m) => m[1]!);
    const corpus = [readFileSync(join(WS, "Containerfile"), "utf8"), ...walk(join(WS, "rootfs")).filter((f) => !f.includes("/audit/")).map((f) => readFileSync(f, "utf8")), readFileSync(join(WS, "src/config.ts"), "utf8")].join("\n");
    const system = ["/etc/passwd", "/etc/shadow", "/etc/group", "/etc/pam.d/", "/usr/bin/systemd-creds", "/usr/bin/systemd-cryptenroll", "/usr/sbin/cryptsetup", "/etc/usbguard/"];
    for (const w of watched) if (!system.includes(w)) expect(corpus.includes(w.replace(/\/$/, "")) || existsSync(join(WS, "rootfs", w)), w).toBe(true);
    for (const k of ["purser-vault-seed", "purser-ptrace", "purser-credentials", "purser-unlock-keys", "purser-kernel"]) expect(rules).toContain(`-k ${k}`);
    expect(rules).toMatch(/-S process_vm_readv,process_vm_writev/);
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toMatch(/audit aide pam-u2f pamu2fcfg/);
  });
  it("the screen locks by itself and cannot be turned off; removing the key locks; unlocking needs the key once enrolled", () => {
    const dconf = R("etc/dconf/db/local.d/00-purser"), locks = R("etc/dconf/db/local.d/locks/purser");
    expect(dconf).toMatch(/\[org\/gnome\/desktop\/screensaver\][^[]*lock-enabled=true[^[]*lock-delay=uint32 0/);
    expect(dconf).toMatch(/\[org\/gnome\/desktop\/session\]\nidle-delay=uint32 600/);
    for (const k of ["/org/gnome/desktop/screensaver/lock-enabled", "/org/gnome/desktop/screensaver/lock-delay", "/org/gnome/desktop/session/idle-delay", "/org/gnome/desktop/lockdown/disable-lock-screen"]) expect(locks).toContain(k);
    expect(R("usr/lib/udev/rules.d/90-purser-lock-on-key-removal.rules")).toMatch(/^ACTION=="remove", SUBSYSTEM=="hidraw", ENV\{ID_SECURITY_TOKEN\}=="1", RUN\+="\/usr\/bin\/loginctl lock-sessions"$/m);
    const cf = readFileSync(join(WS, "Containerfile"), "utf8");
    expect(cf).toMatch(/pam_u2f\.so authfile=\/etc\/security\/purser-u2f-keys origin=pam:\/\/purser-workstation appid=pam:\/\/purser-workstation cue nouserok/);
    expect(cf).toMatch(/gdm-password changed shape: the unlock key cannot be added/);
  });
  it("the image is not built with a pam_u2f older than 1.3.2, nor with a list of login keys in it: either could lock the owner out", () => {
    const cf = readFileSync(join(WS, "Containerfile"), "utf8"), bin = temp(), check = /^ *(u2f=\$\(rpm .*exit 1; \};) \\$/m.exec(cf)![1]!;
    const build = (version: string) => { exe(join(bin, "rpm"), `#!/bin/bash\n${version ? `printf '%s' ${version}` : "echo 'package pam-u2f is not installed'; exit 1"}\n`); return spawnSync("bash", ["-euc", check], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } }); };
    expect(["1.3.2", "1.3.10", "1.4.0", "2.0.0"].map((v) => build(v).status)).toEqual([0, 0, 0, 0]);
    for (const v of ["1.3.1", "1.3.0", "1.2.9", ""]) expect(build(v).status, v || "not installed").not.toBe(0);
    expect(build("1.3.1").stderr).toMatch(/pam-u2f 1\.3\.1 is older than 1\.3\.2/);
    expect(cf).toMatch(/^ *\[ ! -e \/etc\/security\/purser-u2f-keys \] \|\| \{ .*exit 1; \};/m);
    expect(existsSync(join(WS, "rootfs/etc/security/purser-u2f-keys"))).toBe(false);
  });
  it("purser-unlock-enrol adds no key by itself: it starts the checked step, for the desktop's owner only", () => {
    const d = temp(), bin = join(d, "bin"), log = join(d, "log"); mkdirSync(bin); writeFileSync(log, "");
    exe(join(bin, "getent"), "#!/bin/bash\ncase \"$2\" in owner|guest) echo \"$2:x:1000:1000::/home/$2:/bin/bash\";; *) exit 2;; esac\n");
    exe(join(bin, "id"), "#!/bin/bash\n[ \"$2\" = owner ] && echo 'owner purser-desktop' || echo \"$2\"\n");
    exe(join(bin, "systemctl"), `#!/bin/bash\necho "$*" >>${log}\n`); exe(join(bin, "pamu2fcfg"), `#!/bin/bash\necho pamu2fcfg >>${log}\n`);
    const run = (u: string) => spawnSync(join(WS, "rootfs/usr/libexec/purser/purser-unlock-enrol"), [u], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } }).status;
    expect([run("../root"), run("nobody-here"), run("guest")]).toEqual([2, 1, 1]); expect(readFileSync(log, "utf8")).toBe("");
    expect(run("owner")).toBe(0); expect(readFileSync(log, "utf8")).toBe("start purser-key-setup@login.service\n");
  });
  it("AIDE: its exit bits, its report's paths, and an update's own /etc defaults are not incidents", () => {
    expect(aideBits(0)).toEqual({ added: false, removed: false, changed: false, error: false });
    expect(aideBits(5)).toEqual({ added: true, removed: false, changed: true, error: false });
    expect(aideBits(17).error).toBe(true);
    const out = "Start timestamp: 2026-12-05 10:00:00 +0000 (AIDE 0.18.6)\nAIDE found differences between database and filesystem!!\n\nSummary:\n  Total number of entries:\t3112\n  Added entries:\t\t1\n  Removed entries:\t\t0\n  Changed entries:\t\t2\n\n---------------------------------------------------\nAdded entries:\n---------------------------------------------------\n\nf++++++++++++++++: /etc/sudoers.d/backdoor\n\n---------------------------------------------------\nChanged entries:\n---------------------------------------------------\n\nf   ...    .C... : /etc/ssh/sshd_config\nf   ...    .C... : /etc/hosts\n\n---------------------------------------------------\nDetailed information about changes:\n---------------------------------------------------\n\nFile: /etc/hosts\n SHA512    : abc | def\n";
    expect(parseAide(out)).toEqual({ added: ["/etc/sudoers.d/backdoor"], removed: [], changed: ["/etc/ssh/sshd_config", "/etc/hosts"] });
    expect(unexpected(["/etc/ssh/sshd_config", "/etc/hosts"], (p) => p === "/etc/hosts")).toEqual(["/etc/ssh/sshd_config"]);
    const s = summarise({ at: new Date(NOW).toISOString(), aideCode: 5, aideOut: out, same: (p) => p === "/etc/hosts", ostree: { at: null, ok: null, detail: "" }, baseline: true });
    expect(s).toMatchObject({ state: "changed", aide: { added: ["/etc/sudoers.d/backdoor"], changed: ["/etc/ssh/sshd_config"], expected: 1 } });
    expect(summarise({ at: new Date(NOW).toISOString(), aideCode: 4, aideOut: "Changed entries:\nf .C. : /etc/hosts\n", same: () => true, ostree: { at: null, ok: true, detail: "" }, baseline: true }).state).toBe("ok");
    expect(summarise({ at: new Date(NOW).toISOString(), aideCode: 0, aideOut: "", same: () => true, ostree: { at: null, ok: false, detail: "corrupted object" }, baseline: true }).state).toBe("changed");
    expect(summarise({ at: new Date(NOW).toISOString(), aideCode: 0, aideOut: "", same: () => true, ostree: { at: null, ok: null, detail: "" }, baseline: false }).state).toBe("no_baseline");
    const conf = R("usr/lib/purser/workstation/aide.conf");
    for (const p of ["/etc PURSER", "/var/lib/purser-vault PURSER", "/var/lib/purser-gate PURSER", "/etc/credstore.encrypted PURSER"]) expect(conf).toContain(p);
    expect(R("usr/lib/systemd/system/purser-integrity.service")).toMatch(/^PrivateNetwork=yes$/m);
    expect(R("usr/lib/systemd/system/purser-integrity-fsck.timer")).toMatch(/^OnCalendar=weekly$/m);
  });
  it("every new unit is enabled in the image, and every new program is bundled", () => {
    const cf = readFileSync(join(WS, "Containerfile"), "utf8");
    for (const u of ["purser-uptime.service", "purser-uptime-egress.socket", "purser-vault-status.socket", "purser-integrity.timer", "purser-integrity-fsck.timer", "purser-seal-check.service", "auditd.service", "usbguard.service"]) expect(cf, u).toContain(u);
    const bundle = readFileSync(join(WS, "scripts/bundle.ts"), "utf8");
    for (const p of ["purser-uptime", "purser-uptime-egress", "purser-integrity"]) expect(bundle).toContain(`"${p}"`);
    expect(bundle).toMatch(/uptime-egress\.conf/);
  });
});

function walk(d: string): string[] {
  return readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : e.isFile() && !/\.(png|jpg|svg)$/.test(e.name) ? [join(d, e.name)] : []);
}
