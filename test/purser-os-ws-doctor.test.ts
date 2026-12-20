// Purser OS Workstation's self-repair (ROADMAP P0 12 to 18, 23), checked without systemd, GNOME or the network:
// `purser doctor` on a stand-in machine (healthy, the service down, a file missing, a credential absent; never a
// credential's value read), purser-desk's bundle check and GET /healthz, the apps' local "starting" screen and its
// fixes, the desk's restart policy, first boot's self-test, and Settings' read-only view of the lock.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkPrograms, checkUi, pageRefs } from "../appliance/workstation/src/bundleCheck.js";
import { createDesk, missingFilesPage, type DeskBackend } from "../appliance/workstation/src/desk.js";
import { CREDENTIALS, DoctorReport, doctorView, formatDoctor, lastDoctor, parseShow, PATHS, runDoctor, signedFrom, SYSTEM_UNITS, systemUnits, USER_UNITS, type Probe } from "../appliance/workstation/src/doctor.js";
import { Healthz, imageVersion, listeningIn, probeBackends } from "../appliance/workstation/src/health.js";
import { durationText, lockView, parseVariant } from "../appliance/workstation/src/lockView.js";
import { PROGRAMS } from "../appliance/workstation/scripts/bundle.js";

const ROOT = join(import.meta.dirname, "..");
const WS = join(ROOT, "appliance/workstation");
const R = (f: string) => readFileSync(join(WS, f), "utf8");
const HOME = "/home/owner";
const NOW = new Date("2026-12-19T09:00:00Z");
const temps: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "purser-doctor-")); temps.push(d); return d; };
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

// ---------------------------------------------------------------------------------------------------------------
// A stand-in machine: files that exist, commands' answers, the desk's /healthz.
interface Machine { files: Set<string>; reads: Map<string, string>; units: Map<string, Record<string, string>>; userUnits: Map<string, Record<string, string>>; healthz: unknown; cmds: Record<string, { status: number | null; stdout: string }>; root?: boolean; wants?: Record<string, string[]> }
const show = (m: Map<string, Record<string, string>>, units: string[]) => units.map((u) => { const s = m.get(u) ?? { LoadState: "not-found", ActiveState: "inactive" }; return [`Id=${u}`, ...Object.entries(s).map(([k, v]) => `${k}=${v}`)].join("\n"); }).join("\n\n");
function probe(m: Machine, log: string[] = []): Probe {
  return {
    root: !!m.root, home: HOME, runtimeDir: "/run/user/1000", now: () => NOW,
    exists: (p) => { log.push(`exists ${p}`); return m.files.has(p); },
    executable: (p) => m.files.has(p),
    read: (p) => { log.push(`read ${p}`); return m.reads.get(p) ?? null; },
    list: (d) => m.wants?.[d] ?? [],
    run: (cmd, args) => {
      log.push(`run ${cmd} ${args.join(" ")}`);
      if (cmd === "systemctl" && args[0] === "show") return { status: 0, stdout: show(m.units, args.slice(args.indexOf("--") + 1)) };
      if (cmd === "systemctl" && args[0] === "--user" && args[1] === "show") return { status: 0, stdout: show(m.userUnits, args.slice(args.indexOf("--") + 1)) };
      return m.cmds[`${cmd} ${args.join(" ")}`] ?? { status: 1, stdout: "" };
    },
    healthz: async () => m.healthz,
  };
}
const MANIFEST = JSON.stringify({ v: 1, programs: ["purser-desk", "purser", "purser-doctor"], files: ["workstation.nft"] });
function healthy(): Machine {
  const files = new Set<string>([PATHS.node, ...PATHS.wrappers, ...["purser-desk.mjs", "purser.mjs", "purser-doctor.mjs", "workstation.nft", "manifest.json"].map((f) => join(PATHS.dist, f)),
    ...["index.html", "desk.js", "desk.css", "graph.js"].map((f) => join(PATHS.ui, f)), ...["metadata.json", "extension.js", "stylesheet.css"].map((f) => join(PATHS.extension, f)),
    "/run/user/1000/purser/state.json", PATHS.dconfSource, PATHS.dconfLocks, PATHS.dconfDb, PATHS.dconfProfile, join(PATHS.iconTheme, "index.theme"), join(PATHS.iconTheme, "icon-theme.cache"), PATHS.firstbootDone, PATHS.stateDir, PATHS.auditKey,
    ...CREDENTIALS.map((c) => join(HOME, ".config/credstore.encrypted", `${c.id}.cred`))]);
  const reads = new Map([[join(PATHS.dist, "manifest.json"), MANIFEST], [join(PATHS.ui, "index.html"), '<link rel="stylesheet" href="/desk.css"><script src="/desk.js" defer></script><script src="/graph.js" defer></script>']]);
  const units = new Map(SYSTEM_UNITS.map((u) => [u, { LoadState: "loaded", ActiveState: u.endsWith(".service") && /seed|firstboot|seal|honey|tpm|efi/.test(u) ? "inactive" : "active", SubState: "running", Result: "success" }]));
  const userUnits = new Map(USER_UNITS.map((u) => [u, { LoadState: "loaded", ActiveState: "active", SubState: u.endsWith(".socket") ? "listening" : "running", Result: "success" }]));
  const hz = { ok: true, service: "purser-desk", versions: { image: "45.20261219.0", node: "v24.11.0", api: 1 }, uptime_s: 120, bundle: { ok: true, missing: [], notes: [] }, backends: [{ id: "vault", label: "Vault broker", state: "up" }], at: NOW.toISOString() };
  const cmds = {
    "systemctl is-active usbguard.service": { status: 0, stdout: "active\n" },
    "firewall-cmd --get-default-zone": { status: 0, stdout: "purser\n" },
    "gnome-extensions info purser@purser.os": { status: 0, stdout: "purser@purser.os\n  Name: Purser\n  State: ACTIVE\n" },
    "gsettings get org.gnome.desktop.interface icon-theme": { status: 0, stdout: "'Purser'\n" },
    "rpm-ostree status --json": { status: 0, stdout: JSON.stringify({ deployments: [{ booted: true, "container-image-reference": "ostree-image-signed:docker://ghcr.io/agamemnon-coder/purser-os-workstation:latest" }] }) },
    "systemctl --global is-enabled -- purser-desk.socket purser-fetch.socket": { status: 0, stdout: "enabled\nenabled\n" },
    "bootc status --json": { status: 0, stdout: JSON.stringify({ status: { booted: { image: { image: { image: "ghcr.io/agamemnon-coder/purser-os-workstation:latest", signature: { ostreeRemote: "purser" } } } } } }) },
  };
  return { files, reads, units, userUnits, healthz: hz, cmds };
}
const byId = (r: DoctorReport, id: string) => r.checks.find((c) => c.id === id)!;

describe("purser doctor", () => {
  it("a healthy machine: every line green, the report valid against its own schema, nothing broken", async () => {
    const r = await runDoctor(probe(healthy()));
    expect(r.checks.filter((c) => c.level !== "ok").map((c) => `${c.id}: ${c.detail}`)).toEqual([]);
    expect(r.overall).toBe("ok");
    expect(DoctorReport.parse(JSON.parse(JSON.stringify(r)))).toEqual(r);
    for (const id of ["runtime.node", "bundle.programs", "bundle.ui", "user.purser-desk.socket", "apps.healthz", "desktop.extension", "desktop.dconf", "desktop.icons", "security.usbguard", "security.firewall", "image.signed", "cred.purser-claude"]) expect(byId(r, id).level, id).toBe("ok");
    const text = formatDoctor(r, false);
    expect(text).toMatch(/Everything checks out/);
    expect(text.includes("\u001b[")).toBe(false);
    expect(formatDoctor(r, true).includes("\u001b[38;2;52;211;153m")).toBe(true);
  });

  it("the service down: the apps' socket stopped after too many restarts and no answer on 8470 are red, each with its fix", async () => {
    const m = healthy();
    m.userUnits.set("purser-desk.service", { LoadState: "loaded", ActiveState: "failed", SubState: "failed", Result: "start-limit-hit" });
    m.userUnits.set("purser-desk.socket", { LoadState: "loaded", ActiveState: "failed", SubState: "failed", Result: "service-start-limit-hit" });
    m.healthz = null;
    const r = await runDoctor(probe(m));
    expect(r.overall).toBe("bad");
    const svc = byId(r, "user.purser-desk.service");
    expect(svc.level).toBe("bad");
    expect(svc.detail).toMatch(/restarted too often/);
    expect(svc.fix).toMatch(/systemctl --user reset-failed purser-desk\.service && systemctl --user restart purser-desk\.service/);
    expect(byId(r, "user.purser-desk.socket").level).toBe("bad");
    const hz = byId(r, "apps.healthz");
    expect(hz.level).toBe("bad");
    expect(hz.detail).toMatch(/No answer on 127\.0\.0\.1:8470/);
    expect(hz.fix).toMatch(/reset-failed/);
    expect(formatDoctor(r, false)).toMatch(/✗ purser-desk\.service[\s\S]*fix: systemctl --user reset-failed/);
  });

  it("an answer that is not the desk's health is not taken for one", async () => {
    const m = healthy();
    m.healthz = { ok: true, service: "something-else" };
    expect(byId(await runDoctor(probe(m)), "apps.healthz")).toMatchObject({ level: "bad", detail: expect.stringMatching(/not with its health/) });
  });

  it("a file missing: no /usr/bin/node, a program, a page file and the compiled dconf are named, red", async () => {
    const m = healthy();
    for (const f of [PATHS.node, join(PATHS.dist, "purser-doctor.mjs"), join(PATHS.ui, "graph.js"), PATHS.dconfDb]) m.files.delete(f);
    const r = await runDoctor(probe(m));
    expect(byId(r, "runtime.node")).toMatchObject({ level: "bad", detail: expect.stringMatching(/no Purser program can start/) });
    expect(byId(r, "bundle.programs")).toMatchObject({ level: "bad", detail: expect.stringMatching(/purser-doctor\.mjs/) });
    expect(byId(r, "bundle.ui")).toMatchObject({ level: "bad", detail: expect.stringMatching(/graph\.js/) });
    expect(byId(r, "desktop.dconf")).toMatchObject({ level: "bad", fix: "run0 dconf update" });
    // Without a manifest the core programs are still looked for, and the gap is said.
    m.reads.delete(join(PATHS.dist, "manifest.json"));
    expect(byId(await runDoctor(probe(m)), "bundle.programs").detail).toMatch(/manifest\.json is missing/);
  });

  it("a credential absent is amber with where to seal it; a credential file is never opened, only looked for", async () => {
    const m = healthy();
    m.files.delete(join(HOME, ".config/credstore.encrypted/purser-contabo.cred"));
    const log: string[] = [];
    const r = await runDoctor(probe(m, log));
    expect(byId(r, "cred.purser-contabo")).toMatchObject({ level: "warn", detail: expect.stringMatching(/Not sealed yet/), fix: expect.stringMatching(/Purser Settings/) });
    expect(byId(r, "cred.purser-claude").level).toBe("ok");
    expect(r.overall).toBe("warn");
    expect(log.filter((l) => l.startsWith("read ") && /credstore|\.cred$/.test(l))).toEqual([]);
    expect(log.some((l) => l === `exists ${join(HOME, ".config/credstore.encrypted/purser-claude.cred")}`)).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/BEGIN|sk-ant|ghp_|token=/);
  });

  it("security: USBGuard stopped, the wrong firewall zone and an unsigned image are said in plain words", async () => {
    const m = healthy();
    m.cmds["systemctl is-active usbguard.service"] = { status: 3, stdout: "inactive\n" };
    m.cmds["firewall-cmd --get-default-zone"] = { status: 0, stdout: "public\n" };
    m.cmds["rpm-ostree status --json"] = { status: 0, stdout: JSON.stringify({ deployments: [{ booted: true, "container-image-reference": "ostree-unverified-registry:ghcr.io/x/y:latest" }] }) };
    const r = await runDoctor(probe(m));
    expect(byId(r, "security.usbguard")).toMatchObject({ level: "bad", fix: "run0 systemctl enable --now usbguard.service" });
    expect(byId(r, "security.firewall")).toMatchObject({ level: "bad", detail: expect.stringMatching(/public, not purser/) });
    expect(byId(r, "image.signed")).toMatchObject({ level: "warn", fix: expect.stringMatching(/--enforce-container-sigpolicy/) });
    // firewalld not answering: its configuration file is read instead.
    m.cmds["firewall-cmd --get-default-zone"] = { status: 252, stdout: "" };
    m.reads.set(PATHS.firewalldConf, "DefaultZone=purser\n");
    expect(byId(await runDoctor(probe(m)), "security.firewall").level).toBe("ok");
  });

  it("as root at first boot: the users' sockets by --global, the audit key, bootc's own status; first boot itself not checked", async () => {
    const m = { ...healthy(), root: true };
    const r = await runDoctor(probe(m), { firstboot: true });
    expect(r.as).toBe("root");
    expect(byId(r, "user.purser-desk.socket").level).toBe("ok");
    expect(byId(r, "cred.purser-audit-key").level).toBe("ok");
    expect(r.checks.some((c) => c.id === "security.firstboot" || c.id === "apps.healthz" || c.id.startsWith("cred.purser-claude"))).toBe(false);
    expect(byId(r, "image.signed").level).toBe("ok");
    m.cmds["systemctl --global is-enabled -- purser-desk.socket purser-fetch.socket"] = { status: 1, stdout: "disabled\nenabled\n" };
    m.files.delete(PATHS.auditKey);
    const r2 = await runDoctor(probe(m));
    expect(byId(r2, "user.purser-desk.socket")).toMatchObject({ level: "bad", fix: "systemctl --global enable purser-desk.socket" });
    expect(byId(r2, "cred.purser-audit-key").level).toBe("bad");
  });

  it("a unit the image lacks is red; a socket not listening is amber, the gate's red", async () => {
    const m = healthy();
    m.units.delete("purser-guard.timer");
    m.units.set("purser-uptime-egress.socket", { LoadState: "loaded", ActiveState: "inactive", SubState: "dead" });
    m.units.set("purser-gated.socket", { LoadState: "loaded", ActiveState: "inactive", SubState: "dead" });
    const r = await runDoctor(probe(m));
    expect(byId(r, "unit.purser-guard.timer")).toMatchObject({ level: "bad", detail: expect.stringMatching(/Not installed/) });
    expect(byId(r, "unit.purser-uptime-egress.socket")).toMatchObject({ level: "warn", fix: "run0 systemctl enable --now purser-uptime-egress.socket" });
    expect(byId(r, "unit.purser-gated.socket").level).toBe("bad");
  });

  it("parses systemctl show and the image's signature without trusting their shape", () => {
    const m = parseShow("Id=a.socket\nLoadState=loaded\nActiveState=active\n\nId=b.service\nLoadState=not-found\n\nnonsense");
    expect(m.get("a.socket")).toMatchObject({ ActiveState: "active" });
    expect(m.get("b.service")).toMatchObject({ LoadState: "not-found" });
    expect(signedFrom("not json", null)).toBeNull();
    expect(signedFrom(null, "{\"deployments\":\"x\"}")).toBeNull();
    expect(signedFrom(JSON.stringify({ status: { booted: { image: { image: { image: "x", signature: "insecure" } } } } }), null)).toBe(false);
  });

  it("the saved result: the newest of first boot's and the user's, a malformed or foreign file refused", async () => {
    const r = await runDoctor(probe(healthy()));
    const older = { ...r, at: "2026-12-18T08:00:00.000Z", as: "root" as const };
    const files = new Map([[PATHS.rootResult, JSON.stringify(older)], [join(HOME, PATHS.userResult), JSON.stringify(r)]]);
    expect(lastDoctor(HOME, (p) => files.get(p) ?? null)?.at).toBe(r.at);
    files.set(join(HOME, PATHS.userResult), JSON.stringify({ ...r, checks: [{ id: "x", group: "units", level: "ok", label: "x", detail: "x", extra: "<script>" }] }));
    expect(lastDoctor(HOME, (p) => files.get(p) ?? null)?.at).toBe(older.at);
    files.set(PATHS.rootResult, "{not json");
    expect(lastDoctor(HOME, (p) => files.get(p) ?? null)).toBeNull();
    const m = healthy(); m.files.delete(PATHS.node); m.files.delete(join(HOME, ".config/credstore.encrypted/purser-cloud.cred"));
    const v = doctorView(await runDoctor(probe(m)))!;
    expect(v.problems[0]!.level).toBe("bad");
    expect(v.problems.map((p) => p.id)).toEqual(["runtime.node", "cred.purser-cloud"]);
    expect(doctorView(null)).toBeNull();
  });

  it("is a bundled program with a wrapper, `purser doctor` runs it, and first boot runs it once and keeps the result", () => {
    expect(PROGRAMS).toContain("purser-doctor");
    expect(R("rootfs/usr/bin/purser-doctor")).toBe('#!/bin/sh\nexec /usr/bin/node /usr/lib/purser/workstation/purser-doctor.mjs "$@"\n');
    expect(R("src/cli.ts")).toMatch(/case "doctor": \{ const r = spawnSync\("\/usr\/bin\/purser-doctor", rest/);
    const fb = R("rootfs/usr/libexec/purser/purser-ws-firstboot");
    expect(fb).toMatch(/purser-doctor\.mjs --firstboot --save --json >\/dev\/null \|\| echo/);
    expect(fb.indexOf("purser-doctor.mjs")).toBeLessThan(fb.indexOf("touch /var/lib/purser/firstboot.done"));
    expect(R("bin/purser-doctor.ts")).toMatch(/0o644/);
  });

  it("checks every unit the image enables, and only units the image has", () => {
    const enabled = [...R("Containerfile").matchAll(/systemctl enable ([^;]+);/g)].flatMap((m) => m[1]!.replace(/\\\n/g, " ").split(/\s+/)).filter((u) => /^(purser-|usbguard|auditd)[\w@.-]*\.(service|socket|timer)$/.test(u));
    expect(enabled.length).toBeGreaterThan(15);
    // Each name the doctor knows is one the image enables; a unit enabled later is found by its link in /etc.
    for (const u of SYSTEM_UNITS.filter((x) => x !== "purser-vault-prompt.service")) expect(enabled, u).toContain(u);
    for (const u of enabled) expect(u.startsWith("purser-") || SYSTEM_UNITS.includes(u), u).toBe(true);
    expect(systemUnits({ list: (d) => (d.endsWith("multi-user.target.wants") ? ["purser-lockdown.service", "sshd.service", "purser-x;rm.service"] : []) })).toEqual([...SYSTEM_UNITS, "purser-lockdown.service"]);
    const global = /systemctl --global enable ([^;]+);/.exec(R("Containerfile"))![1]!.trim().split(/\s+/);
    for (const u of global) expect(USER_UNITS, u).toContain(u);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("purser-desk's bundle check and GET /healthz", () => {
  it("names a missing page file and a missing program; reads index.html for what the page needs", () => {
    const ui = temp(), dist = temp();
    writeFileSync(join(ui, "index.html"), '<link rel="stylesheet" href="/desk.css"><script src="/desk.js"></script><script src="/extra.js"></script><a href="https://example.org/x.js">');
    writeFileSync(join(ui, "desk.css"), "");
    expect(pageRefs(readFileSync(join(ui, "index.html"), "utf8")).sort()).toEqual(["desk.css", "desk.js", "extra.js"]);
    expect(checkUi(ui)).toMatchObject({ ok: false, missing: [join(ui, "desk.js"), join(ui, "extra.js")] });
    // A file purser-desk serves from memory (the globe's script) is never "missing"; one that must be on disk is.
    writeFileSync(join(ui, "index.html"), '<link rel="stylesheet" href="/desk.css"><script src="/globe.js"></script><script src="/desk.js"></script>');
    writeFileSync(join(ui, "desk.js"), "");
    expect(checkUi(ui)).toEqual({ ok: true, missing: [], notes: [] });
    rmSync(join(ui, "desk.css"));
    expect(checkUi(ui)).toEqual({ ok: false, missing: [join(ui, "desk.css")], notes: [] });
    writeFileSync(join(ui, "desk.css"), "");
    rmSync(join(ui, "desk.js"));
    expect(checkPrograms(dist)).toMatchObject({ ok: false, notes: [expect.stringMatching(/manifest\.json is missing/)] });
    writeFileSync(join(dist, "manifest.json"), MANIFEST);
    for (const f of ["purser-desk.mjs", "purser.mjs", "workstation.nft"]) writeFileSync(join(dist, f), "");
    expect(checkPrograms(dist)).toEqual({ ok: false, missing: [join(dist, "purser-doctor.mjs")], notes: [] });
    writeFileSync(join(dist, "manifest.json"), JSON.stringify({ v: 1, programs: ["../../etc/passwd"], files: [] }));
    expect(checkPrograms(dist).notes[0]).toMatch(/not a valid manifest/);
  });

  const get = (port: number, path: string, host = `127.0.0.1:${port}`) => new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
    const r = request({ host: "127.0.0.1", port, path, method: "GET", headers: { host } }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: b })); });
    r.on("error", reject); r.end();
  });
  const backend = { role: () => "operator", reads: {}, calls: {}, task: async () => ({}) } as unknown as DeskBackend;
  const serve = async (uiDir: string, extra: Partial<Parameters<typeof createDesk>[0]> = {}) => {
    const probeServer = createDesk({ uiDir, backend, port: 0 });
    await new Promise<void>((r) => probeServer.listen(0, "127.0.0.1", r));
    const port = (probeServer.address() as AddressInfo).port;
    await new Promise<void>((r) => probeServer.close(() => r()));
    const s = createDesk({ uiDir, backend, port, ...extra });
    await new Promise<void>((r) => s.listen(port, "127.0.0.1", r));
    return { port, close: () => new Promise<void>((r) => s.close(() => r())) };
  };

  it("/healthz answers versions, the bundle and the back ends, with no secret; another Host is refused", async () => {
    const dist = temp();
    writeFileSync(join(dist, "manifest.json"), MANIFEST);
    const d = await serve(join(WS, "ui"), { distDir: dist, backends: () => [{ id: "vault", label: "Vault broker", state: "down" }], osRelease: () => 'NAME="Purser OS Workstation"\nIMAGE_VERSION="45.20261219.0"\n' });
    try {
      const r = await get(d.port, "/healthz");
      expect(r.status).toBe(200);
      const h = Healthz.parse(JSON.parse(r.body));
      expect(h).toMatchObject({ ok: false, service: "purser-desk", versions: { image: "45.20261219.0", api: 1 }, backends: [{ id: "vault", state: "down" }] });
      expect(h.bundle.missing.map((f) => f.slice(f.lastIndexOf("/") + 1)).sort()).toEqual(["purser-desk.mjs", "purser-doctor.mjs", "purser.mjs", "workstation.nft"]);
      expect(r.body).not.toMatch(/credstore|\/home\/|token|secret|key_sealed/i);
      expect(String(r.headers["content-security-policy"])).toMatch(/default-src 'none'/);
      expect((await get(d.port, "/healthz", "evil.example:8470")).status).toBe(421);
      expect((await get(d.port, "/")).status).toBe(200);
    } finally { await d.close(); }
  });

  it("a page file missing: the desk still starts, / names the file (503) under a hash-only style policy", async () => {
    const ui = temp();
    cpSync(join(WS, "ui"), ui, { recursive: true });
    rmSync(join(ui, "desk.js"));
    const d = await serve(ui);
    try {
      const r = await get(d.port, "/");
      expect(r.status).toBe(503);
      expect(r.body).toContain(join(ui, "desk.js"));
      expect(r.body).toMatch(/Er ontbreken bestanden van Purser[\s\S]*app files are missing/);
      expect(r.body).not.toMatch(/<script/);
      const csp = String(r.headers["content-security-policy"]);
      expect(csp).toMatch(/style-src 'sha256-[A-Za-z0-9+/]+=*'/);
      expect(csp).not.toMatch(/unsafe-inline|script-src/);
      expect(JSON.parse((await get(d.port, "/healthz")).body)).toMatchObject({ ok: false, bundle: { missing: [join(ui, "desk.js")] } });
    } finally { await d.close(); }
    expect(missingFilesPage(["<img src=x onerror=1>"]).html).toContain("&#60;img src=x onerror=1&#62;");
  });

  it("the back ends are seen listening without being spoken to: a socket file, a LISTEN row in /proc/net/tcp", () => {
    const tcp = "  sl  local_address rem_address   st\n   0: 0100007F:2104 00000000:0000 0A 0\n   1: 0100007F:2105 0100007F:9000 01 0\n";
    expect(listeningIn(tcp, 0x2104)).toBe(true);
    expect(listeningIn(tcp, 0x2105)).toBe(false);
    const b = probeBackends({ exists: (p) => p === "/run/purser-vault/api.sock", procNetTcp: () => tcp.replace("2104", (8452).toString(16).toUpperCase()) });
    expect(Object.fromEntries(b.map((x) => [x.id, x.state]))).toEqual({ vault: "up", gate: "down", fetch: "up", uptime: "down" });
    expect(imageVersion('VERSION_ID=45\n')).toBe("45");
    expect(imageVersion('IMAGE_VERSION="$(rm -rf)"\n')).toBe("unknown");
    expect(imageVersion(null)).toBe("unknown");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("the apps' starting screen, its fixes, and the restart policy", () => {
  type Starting = {
    FIX_AFTER_S: number; FIXES: Record<string, { label: string; steps: string[][] }>; fixFor: (u: string) => string | null; backoffMs: (n: number) => number;
    startingPage: (o: { title: string; seconds: number; mark?: string | null; output?: { title: string; text: string; note: string | null } | null }) => string;
  };
  const load = async () => (await import(join(WS, "rootfs/usr/share/purser/app/starting.js"))) as Starting;

  it("a local page: navy, the mark, Dutch and English, the seconds so far; no script, its own policy; fixes after a few seconds", async () => {
    const s = await load();
    const early = s.startingPage({ title: "Purser Status", seconds: 2, mark: "data:image/svg+xml;base64,PHN2Zy8+" });
    expect(early).toMatch(/Purser Status start op[\s\S]*Purser Status is starting/);
    expect(early).toMatch(/· 2 s</);
    expect(early).toMatch(/#05070d/);
    expect(early).toContain('src="data:image/svg+xml;base64,PHN2Zy8+"');
    expect(early).toMatch(/http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:/);
    expect(early).not.toMatch(/<script|purser-fix:/);
    expect(early).toMatch(/prefers-reduced-motion/);
    const late = s.startingPage({ title: "Purser Status", seconds: s.FIX_AFTER_S });
    for (const k of ["restart", "doctor", "journal", "copy", "retry", "logs"]) expect(late).toContain(`href="purser-fix:${k}"`);
  });

  it("everything from outside is escaped: the title, a command's output, a mark that is not an SVG data URI", async () => {
    const s = await load();
    const p = s.startingPage({ title: "<b>x</b>", seconds: 9, mark: "javascript:alert(1)", output: { title: "doctor", text: "</pre><script>alert(1)</script>", note: "\"q\"" } });
    expect(p).not.toMatch(/<script|<b>x<\/b>|javascript:/i);
    expect(p).toContain("&#60;/pre&#62;&#60;script&#62;");
  });

  it("a fix is one of the named argv lists, and nothing else a link can say", async () => {
    const s = await load();
    expect(s.fixFor("purser-fix:restart")).toBe("restart");
    for (const bad of ["purser-fix:__proto__", "purser-fix:constructor", "purser-fix:restart;rm", "purser-fix:", "https://purser-fix:restart", "purser-fix:RESTART"]) expect(s.fixFor(bad), bad).toBeNull();
    expect(s.FIXES.restart!.steps).toEqual([["systemctl", "--user", "reset-failed", "purser-desk.service", "purser-desk.socket"], ["systemctl", "--user", "start", "purser-desk.socket"], ["systemctl", "--user", "restart", "purser-desk.service"]]);
    expect(s.FIXES.copy!.steps).toEqual([["/usr/bin/purser-doctor", "--json"]]);
    for (const f of Object.values(s.FIXES)) for (const st of f.steps) expect(st.every((a) => typeof a === "string" && !/[;&|`$]/.test(a))).toBe(true);
    expect([0, 1, 2, 3, 4, 9, -1].map((n) => s.backoffMs(n))).toEqual([500, 1000, 2000, 4000, 8000, 8000, 500]);
  });

  it("purser-app shows it on no answer instead of WebKit's error, retries, and runs a fix only by name", () => {
    const a = R("rootfs/usr/libexec/purser/purser-app");
    expect(a).toMatch(/import \{ FIXES, LOAD_TIMEOUT_MS, backoffMs, fixFor, startingPage \} from "file:\/\/\/usr\/share\/purser\/app\/starting\.js"/);
    expect(a).toMatch(/view\.connect\("load-failed"[\s\S]*noAnswer\(\);\s*return true;/);
    expect(a).toMatch(/view\.load_html\(startingPage\(/);
    expect(a).toMatch(/if \(uri\.startsWith\("purser-fix:"\)\) \{ decision\.ignore\(\); const f = fixFor\(uri\); if \(f\) runFix\(f\); return true; \}/);
    expect(a).toMatch(/if \(uri === "about:blank" && local\)/);
    expect(a).toMatch(/Gio\.Subprocess\.new\(steps\[0\]/);
    expect(a).not.toMatch(/load_uri\(uri\)|spawn_command_line/);
  });

  it("purser-desk restarts on failure within a start limit, and its socket keeps listening", () => {
    const svc = R("rootfs/usr/lib/systemd/user/purser-desk.service");
    const unit = svc.slice(0, svc.indexOf("[Service]")), service = svc.slice(svc.indexOf("[Service]"));
    expect(unit).toMatch(/^StartLimitIntervalSec=\d+$/m);
    expect(unit).toMatch(/^StartLimitBurst=[1-9]$/m);
    expect(service).toMatch(/^Restart=on-failure$/m);
    expect(service).toMatch(/^RestartSec=\d+$/m);
    expect(svc).toMatch(/^Requires=purser-desk\.socket$/m);
    expect(R("rootfs/usr/lib/systemd/user/purser-desk.socket")).toMatch(/^ListenStream=127\.0\.0\.1:8470$/m);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("Settings, Privacy and lock (read-only)", () => {
  it("shows the timers in words, which ones policy locks, and why only for those", () => {
    const vals: Record<string, string> = { "idle-delay": "uint32 600", "lock-delay": "uint32 0", "lock-enabled": "true", "disable-lock-screen": "false", "show-in-lock-screen": "false", "sleep-inactive-ac-timeout": "uint32 3600" };
    const locked = new Set(["idle-delay", "lock-delay", "lock-enabled"]);
    const v = lockView((_s, k) => vals[k] ?? null, (_s, k) => (k === "sleep-inactive-battery-timeout" ? null : !locked.has(k)));
    const row = (id: string) => v.rows.find((r) => r.id === id)!;
    expect(row("idle")).toMatchObject({ value: "10 min", locked: true, why: expect.stringMatching(/never be switched off/) });
    expect(row("lock-delay")).toMatchObject({ value: "at once", locked: true });
    expect(row("lock-enabled")).toMatchObject({ value: "on", locked: true });
    expect(row("notifications")).toMatchObject({ value: "no", locked: false, why: null });
    expect(row("sleep-ac")).toMatchObject({ value: "1 h", locked: false });
    expect(row("sleep-battery")).toMatchObject({ value: "not known", locked: null });
    expect(v.instant).toContain("Removing the security key");
    expect(parseVariant("uint32 abc")).toBeNull();
    expect(parseVariant("'; rm -rf /'")).toBeNull();
    expect(durationText(0)).toBe("never (off)");
    expect(durationText(5400)).toBe("1 h 30 min");
  });

  it("the image's own locks are the ones the view explains, and the pages show the lock and the doctor's result", () => {
    const locks = R("rootfs/etc/dconf/db/local.d/locks/purser");
    for (const k of ["/org/gnome/desktop/session/idle-delay", "/org/gnome/desktop/screensaver/lock-delay", "/org/gnome/desktop/screensaver/lock-enabled"]) expect(locks).toContain(k);
    const desk = R("ui/desk.js");
    expect(desk).toMatch(/lockCard\(d\.lock\)/);
    expect(desk).toMatch(/doctorCard\(d\.doctor, false\)/);
    expect(desk).toMatch(/doctorCard\(r\.data\.doctor, true\)/);
    const live = R("src/live.ts");
    expect(live).toMatch(/run\("gsettings", \["writable", schema, key\]\)/);
    expect(live).toMatch(/doctor: doctorView\(lastDoctor\(HOME\)\)/);
  });
});
