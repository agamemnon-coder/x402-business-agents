// Purser OS's shell, settings, boot splash and defences (appliance/shell/, appliance/mkosi.extra/), checked without
// root, hardware or network:
//   - the shell binds only locally (its socket units, listenLocal), and its Content-Security-Policy is exact; requests
//     from another host name, another origin or without the shell's header are refused;
//   - every setting maps to the exact configuration it writes, the defaults loosen nothing, and every loosening is
//     refused without the operator's PIN AND a touch of the enrolled key (one test per loosening), with the lockout;
//   - the USBGuard default policy; the sysctl and kernel command line sets; the Plymouth theme's files and references;
//   - the firewall: one test per rule of the read-only view, held to nftables.conf both ways, and nft -c on the file;
//   - the kiosk's egress proxy (only the Purser Cloud host on 443, DNS rebinding refused), the address sets;
//   - purser-status's new lines and purser-boot-splash's states, with stub commands;
//   - check-components.sh names each new piece when it is missing.
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request, type IncomingHttpHeaders } from "node:http";
import { connect, createServer as createTcp, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { challengeFor, fidoTouch, hashPin, type OperatorKey, type Touch, verifyPin } from "../appliance/shell/src/auth.js";
import { createEgress, isPublicIPv4 } from "../appliance/shell/src/egress.js";
import { RULES } from "../appliance/shell/src/firewall.js";
import { CSP, createShell, listenLocal, type Backend } from "../appliance/shell/src/server.js";
import { defaults, DEFS, PATHS, render, type Settings } from "../appliance/shell/src/settings.js";
import { type Env, settingsd } from "../appliance/shell/src/settingsd.js";

const ROOT = process.cwd();
const A = (p: string) => join(ROOT, "appliance", p);
const X = (p: string) => join(ROOT, "appliance/mkosi.extra", p);
const read = (p: string) => readFileSync(p, "utf8");
const made: string[] = [];
const temp = (p = "purser-os-shell-") => { const d = mkdtempSync(join(tmpdir(), p)); made.push(d); return d; };
const servers: { close: () => unknown }[] = [];
afterEach(() => { for (const s of servers.splice(0)) s.close(); for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const exe = (path: string, text: string) => { writeFileSync(path, text); chmodSync(path, 0o755); };
const run = (cmd: string, args: string[], env: Record<string, string> = {}) => spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env } });
const directives = (text: string) => text.split("\n").filter((l) => /^[A-Z]\w+=/.test(l));

// ---------------------------------------------------------------------------------------------------------------------
describe("the shell binds only locally", () => {
  it("its socket units listen on 127.0.0.1 only; the shell itself cannot bind, has no network and no writes", () => {
    const sock = directives(read(X("usr/lib/systemd/system/purser-shell.socket")));
    expect(sock.filter((l) => l.startsWith("Listen"))).toEqual(["ListenStream=127.0.0.1:8450"]);
    expect(sock).toContain("IPAddressDeny=any");
    expect(sock).toContain("IPAddressAllow=localhost");
    const svc = directives(read(X("usr/lib/systemd/system/purser-shell.service")));
    for (const want of ["User=purser-shell", "PrivateNetwork=yes", "IPAddressDeny=any", "SocketBindDeny=any", "RestrictAddressFamilies=AF_UNIX", "ProtectSystem=strict", "NoNewPrivileges=yes", "CapabilityBoundingSet=", "MemoryDenyWriteExecute=yes"]) expect(svc, want).toContain(want);
    expect(svc.filter((l) => /^(ReadWritePaths|SocketBindAllow)=/.test(l))).toEqual([]);
    const egress = directives(read(X("usr/lib/systemd/system/purser-egress.socket")));
    expect(egress.filter((l) => l.startsWith("Listen"))).toEqual(["ListenStream=127.0.0.1:8451"]);
    const sd = read(X("usr/lib/systemd/system/purser-settingsd.socket"));
    expect(sd).toMatch(/^ListenStream=\/run\/purser\/settingsd\.sock$/m);
    expect(sd).toMatch(/^SocketGroup=purser-shell$/m);
    expect(sd).toMatch(/^SocketMode=0660$/m);
    expect(read(X("usr/lib/systemd/system/purser-settingsd.service"))).toMatch(/^PrivateNetwork=yes$/m);
  });

  it("listenLocal refuses any address but loopback, and a started shell is on 127.0.0.1", async () => {
    const backend: Backend = { ask: async () => ({ ok: true }) };
    for (const host of ["0.0.0.0", "::", "192.168.1.20", "10.73.0.2"]) expect(() => listenLocal(createShell({ uiDir: A("shell/ui"), backend }), host, 0)).toThrow(/loopback only/);
    const s = listenLocal(createShell({ uiDir: A("shell/ui"), backend }), "127.0.0.1", 0);
    servers.push(s);
    await new Promise((r) => s.once("listening", r));
    expect((s.address() as AddressInfo).address).toBe("127.0.0.1");
  });

  it.skipIf(spawnSync("systemd-analyze", ["security", "--help"], { encoding: "utf8" }).stdout.indexOf("--offline") < 0)("the shell's and the proxy's units score 2.0 or less in systemd-analyze security", () => {
    for (const u of ["purser-shell.service", "purser-egress.service"]) {
      const r = run("systemd-analyze", ["security", "--offline=true", X(`usr/lib/systemd/system/${u}`)]);
      const score = Number(/Overall exposure level for .*: ([0-9.]+)/.exec(r.stdout)?.[1]);
      expect(score, u).toBeLessThanOrEqual(2.0);
    }
  });
});

/** A running shell on a free port, with a backend that records what reached it. */
async function shell(backend?: Backend) {
  const asked: unknown[] = [];
  const b: Backend = backend ?? { ask: async (r) => { asked.push(r); return { ok: true, echo: r } as never; } };
  const probe = createTcp(); await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r)); const port = (probe.address() as AddressInfo).port; probe.close();
  const s = createShell({ uiDir: A("shell/ui"), backend: b, port });
  await new Promise<void>((r) => s.listen(port, "127.0.0.1", r));
  servers.push(s);
  const call = (method: string, path: string, headers: Record<string, string> = {}, body?: string) => new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let d = ""; res.on("data", (c) => (d += c)); res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: d }));
    });
    req.on("error", reject); if (body) req.write(body); req.end();
  });
  return { port, call, asked, origin: `http://127.0.0.1:${port}` };
}

describe("the shell's Content Security Policy and request checks", () => {
  const EXACT = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; font-src 'self'; media-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; manifest-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types 'none'";

  it("every response carries exactly this CSP, and the other isolation headers", async () => {
    expect(CSP).toBe(EXACT);
    const s = await shell();
    for (const path of ["/", "/app.js", "/app.css", "/globe.js", "/mark.svg", "/nothing"]) {
      const r = await s.call("GET", path);
      expect(r.headers["content-security-policy"], path).toBe(EXACT);
      expect(r.headers["x-frame-options"]).toBe("DENY");
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
      expect(r.headers["cross-origin-opener-policy"]).toBe("same-origin");
      expect(r.headers["referrer-policy"]).toBe("no-referrer");
    }
  });

  it("the UI has no inline script or style, loads nothing from elsewhere and never turns a string into HTML", () => {
    const html = read(A("shell/ui/index.html"));
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/);
    expect(html).not.toMatch(/\sstyle=|<style|\son[a-z]+=/i);
    for (const f of ["index.html", "app.js", "app.css"]) expect(read(A(`shell/ui/${f}`)), f).not.toMatch(/(https?:)?\/\/(?!127\.0\.0\.1|www\.w3\.org\/2000\/svg)[a-z0-9.-]+\.[a-z]{2,}\//i);
    const js = read(A("shell/ui/app.js"));
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    expect(js).not.toMatch(/setAttribute\(\s*"style"/);
  });

  it("refuses another host name (DNS rebinding), a call without the shell's header, another origin, a cross-site fetch", async () => {
    const s = await shell();
    expect((await s.call("GET", "/", { host: "evil.example:8450" })).status).toBe(421);
    expect((await s.call("GET", "/", { host: "localhost" })).status).toBe(421);
    expect((await s.call("GET", "/api/read/status")).status).toBe(403);
    expect((await s.call("GET", "/api/read/status", { "x-purser-shell": "1", "sec-fetch-site": "cross-site" })).status).toBe(403);
    const body = JSON.stringify({ key: "lock.idle_minutes", value: 30 });
    expect((await s.call("POST", "/api/change", { "x-purser-shell": "1", "content-type": "application/json", origin: "https://cloud.purser.example" }, body)).status).toBe(403);
    expect((await s.call("POST", "/api/change", { "x-purser-shell": "1", "content-type": "text/plain", origin: s.origin }, body)).status).toBe(403);
    expect((await s.call("OPTIONS", "/api/change", { "x-purser-shell": "1" })).status).toBe(405);
    expect(s.asked).toEqual([]);
    const ok = await s.call("POST", "/api/change", { "x-purser-shell": "1", "content-type": "application/json", origin: s.origin, "sec-fetch-site": "same-origin" }, body);
    expect(ok.status).toBe(200);
    expect(s.asked).toEqual([{ op: "change", key: "lock.idle_minutes", value: 30 }]);
    expect((await s.call("POST", "/api/action", { "x-purser-shell": "1", "content-type": "application/json", origin: s.origin }, JSON.stringify({ action: "rm -rf /" }))).status).toBe(400);
    expect((await s.call("GET", "/api/read/..%2f..%2fetc%2fshadow", { "x-purser-shell": "1" })).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("every setting maps to the exact configuration it writes", () => {
  const byPath = (s: Settings) => new Map(render(s).map((f) => [f.path, f]));
  const EXPECT: Record<string, { value: unknown; lines: Record<string, RegExp> }> = {
    "lock.idle_minutes": { value: 15, lines: { [PATHS.chromium]: /"IdleTimeout": 15,/, [PATHS.logind]: /^StopIdleSessionSec=900$/m } },
    "lock.on_key_removal": { value: false, lines: { [PATHS.keyRemoval]: /lock on key removal is OFF/ } },
    "lock.lid": { value: "suspend", lines: { [PATHS.logind]: /^HandleLidSwitch=suspend\nHandleLidSwitchExternalPower=suspend\nHandleLidSwitchDocked=suspend$/m } },
    "usb.enrolled": { value: [{ vendor: "1050", product: "0407", serial: "ABC123", name: "YubiKey 5C", kind: "security-key" }], lines: { [PATHS.usbguard]: /^allow id 1050:0407 serial "ABC123" name "YubiKey 5C" with-connect-type "hotplug"$/m } },
    "radios.wifi": { value: false, lines: { [PATHS.wifi]: /^block$/m } },
    "radios.microphone": { value: true, lines: { [PATHS.microphone]: /microphone is ON/ } },
    "network.cloud_host": { value: "other.purser.example", lines: { [PATHS.egress]: /^CLOUD_HOST=other\.purser\.example$/m, [PATHS.chromium]: /"https:\/\/other\.purser\.example"/ } },
    "time.min_sources": { value: 3, lines: { [PATHS.chrony]: /^minsources 3$/m } },
    "updates.channel": { value: "candidate", lines: { [PATHS.update]: /^CHANNEL=candidate$/m } },
    "updates.auto_check": { value: false, lines: { [PATHS.update]: /^AUTO_CHECK=no$/m } },
    "updates.auto_security": { value: true, lines: { [PATHS.update]: /^AUTO_SECURITY=yes$/m } },
    "updates.restart_hour": { value: 20, lines: { [PATHS.update]: /^RESTART_HOUR=20$/m } },
    "updates.release_host": { value: "releases.purser.example", lines: { [PATHS.update]: /^RELEASE_HOST=releases\.purser\.example$/m } },
    "privacy.journal_days": { value: 730, lines: { [PATHS.journald]: /^MaxRetentionSec=730day$/m } },
    // Purser OS v2 (test/purser-os-v2.test.ts has the rest): each off by default, each switched on writes its file.
    "features.defense": { value: true, lines: { [PATHS.claude]: /^DEFENSE=yes$/m } },
    "features.assistant": { value: true, lines: { [PATHS.claude]: /^ASSISTANT=yes$/m } },
    "features.browser": { value: true, lines: { [PATHS.browser]: /^ENABLED=yes$/m } },
    "claude.model": { value: "claude-model-of-the-owners-choice", lines: { [PATHS.claude]: /^MODEL=claude-model-of-the-owners-choice$/m } },
    "integrations.github": { value: true, lines: { [PATHS.fetch]: /^GITHUB=yes$/m, [PATHS.egressFetch]: /^ALLOW=api\.github\.com:443$/m } },
    "integrations.cloud_guard": { value: true, lines: { [PATHS.fetch]: /^CLOUD_GUARD=yes$/m, [PATHS.egressFetch]: /^ALLOW=cloud\.purser\.example:443$/m } },
    "integrations.updates_github": { value: true, lines: { [PATHS.fetch]: /^UPDATES_GITHUB=yes$/m, [PATHS.egressFetch]: /^ALLOW=release-assets\.githubusercontent\.com:443$/m } },
    "siem.endpoint": { value: "syslog-tls://siem.purser.example:6514", lines: { [PATHS.fetch]: /^SIEM=syslog-tls\nSIEM_ENDPOINT=siem\.purser\.example:6514$/m, [PATHS.egressFetch]: /^ALLOW=siem\.purser\.example:6514$/m } },
  };

  it("covers every setting", () => expect(Object.keys(EXPECT).sort()).toEqual(DEFS.map((d) => d.key).sort()));

  it.each(DEFS.map((d) => d.key))("%s: writes exactly its own files, with exactly this content", (key) => {
    const d = DEFS.find((x) => x.key === key)!;
    const base = defaults("cloud.purser.example");
    const next = d.set(base, EXPECT[key]!.value);
    const before = byPath(base), after = byPath(next);
    const changed = [...after.keys()].filter((p) => after.get(p)!.content !== before.get(p)!.content).sort();
    expect(changed).toEqual([...d.writes].sort());
    for (const [path, re] of Object.entries(EXPECT[key]!.lines)) expect(after.get(path)!.content ?? "", path).toMatch(re);
  });

  it("the strict defaults loosen nothing: no override of /usr's microphone ban or key-removal lock, the kiosk sees one host", () => {
    const f = byPath(defaults("cloud.purser.example"));
    expect(f.get(PATHS.microphone)!.content).toBeNull();
    expect(f.get(PATHS.keyRemoval)!.content).toBeNull();
    expect(JSON.parse(f.get(PATHS.chromium)!.content!).URLAllowlist).toEqual(["http://127.0.0.1:8450", "https://cloud.purser.example"]);
    expect(f.get(PATHS.usbguard)!.mode).toBe(0o600);
    expect(JSON.parse(byPath(defaults(""))!.get(PATHS.chromium)!.content!).URLAllowlist).toEqual(["http://127.0.0.1:8450"]);
    expect(defaults("not a host; rm -rf /").network.cloud_host).toBe("");
  });

  it("the base Chromium policy blocks everything but what the settings file allows, and sends everything through the proxy", () => {
    const pol = JSON.parse(read(A("chromium/purser-policy.json.in")).replace(/@EXTENSION_ID@/g, "a".repeat(32))) as Record<string, unknown>;
    expect(pol.URLBlocklist).toEqual(["*"]);
    expect(pol.URLAllowlist).toBeUndefined(); // only zz-purser-settings.json sets it: without that file, nothing opens
    expect(pol.ProxySettings).toEqual({ ProxyMode: "fixed_servers", ProxyServer: "127.0.0.1:8451" });
    expect(pol.DnsOverHttpsMode).toBe("off");
    expect(read(X("usr/lib/purser/greetd/config.toml"))).toMatch(/--app=http:\/\/127\.0\.0\.1:8450\//);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
/** A device root for settingsd, an operator PIN (small scrypt N for speed) and an enrolled key; a touch that can fail. */
function machine(o: { enrolled?: boolean; touch?: "ok" | "fail" } = {}) {
  const root = temp("purser-os-settingsd-");
  const PIN = "48151623";
  const key: OperatorKey = { rp_id: "purser-os.settings", credential_id: "Q3JlZGVudGlhbElkMTIzNDU2", public_key_pem: generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" }).toString(), type: "es256" };
  if (o.enrolled ?? true) {
    mkdirSync(join(root, "etc/purser/settings"), { recursive: true });
    writeFileSync(join(root, "etc/purser/settings/operator-pin"), hashPin(PIN, 1 << 10));
    writeFileSync(join(root, "etc/purser/settings/operator-key.json"), JSON.stringify(key));
  }
  mkdirSync(join(root, "etc/purser"), { recursive: true });
  writeFileSync(join(root, "etc/purser/pq-key-host.json"), JSON.stringify({ relyingParties: [{ rpId: "cloud.purser.example" }] }));
  const touches: Buffer[] = [], logs: Record<string, unknown>[] = [], ran: string[][] = [];
  let now = Date.parse("2026-12-04T12:00:00Z");
  const touch: Touch = (challenge, k) => { touches.push(challenge); expect(k).toEqual(key); return (o.touch ?? "ok") === "ok" ? { ok: true } : { ok: false, reason: "the security key was not touched (or refused)" }; };
  const env: Env = { root, run: (cmd) => { ran.push(cmd); return { status: 0, stdout: "", stderr: "" }; }, touch, now: () => now, log: (e) => logs.push(e), hostname: () => "purser-security" };
  const d = settingsd(env);
  // Every file under the machine but settingsd's own folder, with its SHA-256, read without a shell.
  const files = () => readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name))).filter((f) => !f.startsWith("var/lib/purser/settings/")).sort()
    .map((f) => `${createHash("sha256").update(readFileSync(join(root, f))).digest("hex")}  ${f}`).join("\n");
  return { root, PIN, d, touches, logs, ran, files, tick: (ms: number) => { now += ms; } };
}

/** Every change that LOOSENS, from the defaults: one per setting, and the two loosening actions. */
const LOOSEN: [string, Record<string, unknown>][] = [
  ["screen lock after 30 min", { op: "change", key: "lock.idle_minutes", value: 30 }],
  ["no lock on key removal", { op: "change", key: "lock.on_key_removal", value: false }],
  ["enrol a USB device", { op: "change", key: "usb.enrolled", value: [{ vendor: "1050", product: "0407", serial: "ABC123", name: "YubiKey 5C", kind: "security-key" }] }],
  ["microphone on", { op: "change", key: "radios.microphone", value: true }],
  ["another Purser Cloud host", { op: "change", key: "network.cloud_host", value: "other.purser.example" }],
  ["one time source is enough", { op: "change", key: "time.min_sources", value: 1 }],
  ["candidate releases", { op: "change", key: "updates.channel", value: "candidate" }],
  ["no automatic update check", { op: "change", key: "updates.auto_check", value: false }],
  ["security updates by themselves", { op: "change", key: "updates.auto_security", value: true }],
  ["other hours to restart in", { op: "change", key: "updates.restart_hour", value: 12 }],
  ["a release host on the network", { op: "change", key: "updates.release_host", value: "releases.purser.example" }],
  ["journal kept 90 days", { op: "change", key: "privacy.journal_days", value: 90 }],
  ["security research on", { op: "change", key: "features.defense", value: true }],
  ["the assistant on", { op: "change", key: "features.assistant", value: true }],
  ["the secure browser on", { op: "change", key: "features.browser", value: true }],
  ["a model id", { op: "change", key: "claude.model", value: "claude-model-of-the-owners-choice" }],
  ["the repository integration on", { op: "change", key: "integrations.github", value: true }],
  ["Purser Cloud's guard on", { op: "change", key: "integrations.cloud_guard", value: true }],
  ["GitHub updates on", { op: "change", key: "integrations.updates_github", value: true }],
  ["a SIEM endpoint", { op: "change", key: "siem.endpoint", value: "otlp://siem.purser.example:4318" }],
  ["allow a blocked USB device once", { op: "action", action: "usb.allow_once", device: 7 }],
  ["factory reset", { op: "action", action: "factory_reset", confirm: "purser-security" }],
];

describe("a loosening without the operator's PIN and security key is refused", () => {
  it("lists one loosening per setting; Wi-Fi's and the lid's defaults are their looser value, so their loosening starts from the stricter", () => {
    const keys = LOOSEN.filter(([, r]) => r.op === "change").map(([, r]) => r.key);
    expect(new Set(keys)).toEqual(new Set(DEFS.map((d) => d.key).filter((k) => k !== "radios.wifi" && k !== "lock.lid")));
  });

  it.each(LOOSEN)("%s: refused with no PIN, a wrong PIN, or no touch; nothing is written; with both it is applied and logged", (_, req) => {
    const m = machine();
    const before = m.files();
    expect(m.d.handle(req)).toMatchObject({ ok: false, code: "pin_required" });
    expect(m.d.handle({ ...req, pin: "00000000" })).toMatchObject({ ok: false, code: "pin_wrong", tries_left: 4 });
    expect(m.touches).toEqual([]); // a wrong PIN never even asks the key
    expect(m.files()).toBe(before);
    const noTouch = machine({ touch: "fail" });
    const before2 = noTouch.files();
    expect(noTouch.d.handle({ ...req, pin: noTouch.PIN })).toMatchObject({ ok: false, code: "key_not_touched" });
    expect(noTouch.files()).toBe(before2);
    expect(noTouch.ran).toEqual([]);
    const r = m.d.handle({ ...req, pin: m.PIN });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(m.touches).toHaveLength(1);
    const subject = req.op === "change"
      ? { setting: req.key, from: m.d.load() && (DEFS.find((d) => d.key === req.key)!.get(defaults("cloud.purser.example"))), to: req.value }
      : req.action === "usb.allow_once" ? { action: "usb.allow_once", device: req.device } : { action: "factory_reset", confirm: req.confirm };
    expect(m.touches[0]).toEqual(challengeFor(subject));
    const logged = JSON.stringify(m.logs);
    expect(logged).toMatch(/"authorized":"pin\+key(\+typed)?"|"event":"settings.factory_reset"/);
    expect(logged).not.toContain(m.PIN);
    expect(JSON.stringify(m.logs.filter((l) => l.event === "settings.refused"))).not.toContain(m.PIN);
  });

  it("without an enrolled PIN and key, every loosening is refused (and the PIN is never even checked)", () => {
    const m = machine({ enrolled: false });
    for (const [, req] of LOOSEN) expect(m.d.handle({ ...req, pin: "48151623" })).toMatchObject({ ok: false, code: "not_enrolled" });
  });

  it("Wi-Fi back on and the lid back to suspend loosen: refused without the PIN and key once they were tightened", () => {
    const m = machine();
    expect(m.d.handle({ op: "change", key: "radios.wifi", value: false }).ok).toBe(true);
    expect(m.d.handle({ op: "change", key: "lock.lid", value: "poweroff" }).ok).toBe(true);
    expect(m.d.handle({ op: "change", key: "radios.wifi", value: true })).toMatchObject({ ok: false, code: "pin_required" });
    expect(m.d.handle({ op: "change", key: "lock.lid", value: "suspend", pin: "00000000" })).toMatchObject({ ok: false, code: "pin_wrong" });
    expect(read(join(m.root, PATHS.logind.slice(1)))).toMatch(/^HandleLidSwitch=poweroff$/m);
    expect(m.d.handle({ op: "change", key: "lock.lid", value: "suspend", pin: m.PIN })).toMatchObject({ ok: true, direction: "loosen" });
  });

  it("tightening is one click: no PIN, no key, applied and logged", () => {
    const m = machine();
    for (const [key, value] of [["lock.idle_minutes", 1], ["radios.wifi", false], ["time.min_sources", 3], ["privacy.journal_days", 730]] as const) {
      expect(m.d.handle({ op: "change", key, value })).toMatchObject({ ok: true, direction: "tighten", applied: true });
    }
    expect(m.touches).toEqual([]);
    expect(read(join(m.root, PATHS.logind.slice(1)))).toMatch(/StopIdleSessionSec=60/);
    expect(m.ran).toContainEqual(["rfkill", "block", "wlan"]);
    expect(m.logs.filter((l) => l.event === "settings.changed").map((l) => l.direction)).toEqual(["tighten", "tighten", "tighten", "tighten"]);
    // Removing an enrolled device is stricter; the device must have been enrolled (with the PIN and key) first.
    expect(m.d.handle({ op: "change", key: "usb.enrolled", value: [{ vendor: "1050", product: "0407", serial: "ABC123", name: "YubiKey 5C", kind: "security-key" }], pin: m.PIN }).ok).toBe(true);
    expect(m.d.handle({ op: "change", key: "usb.enrolled", value: [] })).toMatchObject({ ok: true, direction: "tighten" });
    expect(m.d.handle({ op: "action", action: "wifi.forget", network: "Home.psk" })).toMatchObject({ ok: true, direction: "tighten" });
  });

  it("five wrong PINs lock it for 15 minutes, the next lockout lasts twice as long, and a right PIN in a lockout is refused", () => {
    const m = machine();
    const req = { op: "change", key: "lock.idle_minutes", value: 30 };
    for (let i = 0; i < 4; i++) expect(m.d.handle({ ...req, pin: "11111111" })).toMatchObject({ code: "pin_wrong" });
    expect(m.d.handle({ ...req, pin: "11111111" })).toMatchObject({ code: "locked", until: "2026-12-04T12:15:00.000Z" });
    expect(m.d.handle({ ...req, pin: m.PIN })).toMatchObject({ code: "locked" });
    m.tick(15 * 60_000 + 1);
    for (let i = 0; i < 5; i++) m.d.handle({ ...req, pin: "11111111" });
    expect(m.d.handle({ ...req, pin: m.PIN })).toMatchObject({ code: "locked", until: new Date(Date.parse("2026-12-04T12:15:00.001Z") + 30 * 60_000).toISOString() });
    expect(m.touches).toEqual([]);
  });

  it("factory reset also needs the machine's name typed exactly, before the PIN is even looked at", () => {
    const m = machine();
    expect(m.d.handle({ op: "action", action: "factory_reset", confirm: "purser", pin: m.PIN })).toMatchObject({ code: "confirm_mismatch" });
    expect(m.touches).toEqual([]);
    expect(m.d.handle({ op: "action", action: "factory_reset", confirm: "purser-security", pin: m.PIN })).toMatchObject({ ok: true, rebooting: true });
    expect(m.ran).toEqual([["systemctl", "start", "factory-reset.target"], ["systemctl", "--no-block", "reboot"]]);
  });

  it("settingsd refuses what it does not know, and --apply writes the strict defaults when there is no settings file", () => {
    const m = machine();
    for (const bad of [{ op: "change", key: "kernel.lockdown", value: "none" }, { op: "change", key: "lock.idle_minutes", value: 7 }, { op: "change", key: "network.cloud_host", value: "evil.example/x" }, { op: "shell", cmd: "id" }, { op: "read", what: "../../etc/shadow" }]) {
      expect(m.d.handle(bad).ok, JSON.stringify(bad)).toBe(false);
    }
    m.d.applyAll();
    expect(read(join(m.root, PATHS.egress.slice(1)))).toMatch(/^CLOUD_HOST=cloud\.purser\.example$/m);
    expect(existsSync(join(m.root, PATHS.microphone.slice(1)))).toBe(false);
    expect(statSync(join(m.root, PATHS.usbguard.slice(1))).mode & 0o777).toBe(0o600);
    // A tampered settings file is not used: the strict defaults are.
    writeFileSync(join(m.root, "etc/purser/settings/settings.json"), JSON.stringify({ ...defaults("x.example"), radios: { wifi: true, microphone: "yes please" } }));
    m.d.applyAll();
    expect(existsSync(join(m.root, PATHS.microphone.slice(1)))).toBe(false);
    expect(m.logs.some((l) => l.event === "settings.unreadable")).toBe(true);
  });

  it("the PIN record is scrypt, salted, and checks only the right PIN; PINs shorter than 8 digits are refused", () => {
    const rec = hashPin("12345678", 1 << 10);
    expect(rec).toMatch(/^scrypt\$1024\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(rec).not.toContain("12345678");
    expect(verifyPin(rec, "12345678")).toBe(true);
    expect(verifyPin(rec, "12345679")).toBe(false);
    expect(hashPin("12345678", 1 << 10)).not.toBe(rec);
    expect(() => hashPin("1234567", 1 << 10)).toThrow();
  });

  it("the key's touch is libfido2's assertion with user presence, verified against the enrolled key; a failed check is a refusal", () => {
    const bin = temp("purser-os-fido-");
    const log = join(bin, "calls");
    exe(join(bin, "fido2-token"), `#!/bin/sh\necho "/dev/hidraw3: vendor=0x1050, product=0x0407 (Yubico YubiKey OTP+FIDO+CCID)"\n`);
    exe(join(bin, "fido2-assert"), `#!/bin/bash\necho "$*" >>${log}\nif [ "$1" = -G ]; then read -r cdh; read -r rp; read -r cred; printf '%s\\n%s\\nYXV0aGRhdGE=\\nc2lnbmF0dXJl\\n' "$cdh" "$rp"; exit 0; fi\ncat >>${log}\nexit \${VERIFY_STATUS:-0}\n`);
    const key: OperatorKey = { rp_id: "purser-os.settings", credential_id: "Q3JlZGVudGlhbElkMTIzNDU2", public_key_pem: "-----BEGIN PUBLIC KEY-----\nMFkw\n-----END PUBLIC KEY-----\n", type: "es256" };
    const ch = challengeFor({ setting: "lock.idle_minutes", from: 5, to: 30 });
    const path = process.env.PATH;
    try {
      process.env.PATH = `${bin}:${path}`;
      expect(fidoTouch(ch, key)).toEqual({ ok: true });
      const calls = read(log);
      expect(calls).toContain("-G -t up=true /dev/hidraw3");
      expect(calls).toMatch(/-V -p \S+key\.pem es256/);
      expect(calls).toContain(`${ch.toString("base64")}\npurser-os.settings\nYXV0aGRhdGE=\nc2lnbmF0dXJl`);
      process.env.VERIFY_STATUS = "1";
      expect(fidoTouch(ch, key)).toMatchObject({ ok: false, reason: /did not verify/ });
    } finally {
      process.env.PATH = path;
      delete process.env.VERIFY_STATUS;
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("USBGuard: the default policy", () => {
  it("rejects cameras, wireless and BadUSB shapes first, allows only internal devices, blocks the rest", () => {
    const rules = read(X("usr/lib/purser/usbguard/rules.conf")).split("\n").filter((l) => l && !l.startsWith("#"));
    expect(rules).toEqual([
      "reject with-interface one-of { 0e:*:* e0:*:* }",
      "reject with-interface all-of { 08:*:* 03:*:* }",
      "reject with-interface all-of { 03:*:* e0:*:* }",
      "reject with-interface one-of { 02:*:* 0a:*:* }",
      'allow with-connect-type "hardwired"',
    ]);
    const conf = read(X("usr/lib/purser/usbguard/usbguard-daemon.conf"));
    for (const want of ["ImplicitPolicyTarget=block", "PresentDevicePolicy=apply-policy", "InsertedDevicePolicy=apply-policy", "AuthorizedDefault=none", "RestoreControllerDeviceState=false", "IPCAllowedUsers=root", "RuleFolder=/etc/usbguard/rules.d/"]) expect(conf.split("\n"), want).toContain(want);
    // usbguard-daemon refuses files anyone else can read: 0600 in the image, and both linked from /etc.
    expect(read(A("mkosi.postinst.chroot"))).toMatch(/chmod 0600 \/usr\/lib\/purser\/usbguard\/rules\.conf \/usr\/lib\/purser\/usbguard\/usbguard-daemon\.conf/);
    const tmp = read(X("usr/lib/tmpfiles.d/purser.conf"));
    expect(tmp).toMatch(/^L\+ \/etc\/usbguard\/rules\.conf +- - - - \/usr\/lib\/purser\/usbguard\/rules\.conf$/m);
    expect(tmp).toMatch(/^L\+ \/etc\/usbguard\/usbguard-daemon\.conf +- - - - \/usr\/lib\/purser\/usbguard\/usbguard-daemon\.conf$/m);
    expect(read(X("usr/lib/systemd/system-preset/10-purser.preset"))).toMatch(/^enable usbguard\.service$/m);
  });
});

describe("the sysctl and kernel command line sets are in the image", () => {
  const SYSCTL: Record<string, string> = {
    "kernel.kptr_restrict": "2", "kernel.dmesg_restrict": "1", "kernel.unprivileged_bpf_disabled": "1", "net.core.bpf_jit_harden": "2", "kernel.yama.ptrace_scope": "2",
    "kernel.kexec_load_disabled": "1", "kernel.perf_event_paranoid": "3", "kernel.sysrq": "0", "fs.suid_dumpable": "0", "fs.protected_symlinks": "1", "fs.protected_hardlinks": "1",
    "fs.protected_fifos": "2", "fs.protected_regular": "2", "kernel.io_uring_disabled": "2", "dev.tty.legacy_tiocsti": "0", "dev.tty.ldisc_autoload": "0", "vm.unprivileged_userfaultfd": "0",
    "vm.mmap_min_addr": "65536", "kernel.randomize_va_space": "2", "net.ipv4.conf.all.rp_filter": "1", "net.ipv4.conf.all.accept_redirects": "0", "net.ipv4.conf.all.log_martians": "1",
    "net.ipv4.tcp_syncookies": "1", "net.ipv4.ip_forward": "0",
  };
  const CMDLINE = ["lockdown=confidentiality", "module.sig_enforce=1", "init_on_alloc=1", "init_on_free=1", "slab_nomerge", "page_alloc.shuffle=1", "randomize_kstack_offset=on", "vsyscall=none", "debugfs=off", "ia32_emulation=0", "iommu=force", "iommu.strict=1", "intel_iommu=on", "efi=disable_early_pci_dma", "mitigations=auto,nosmt", "audit=1"];
  const conf = read(X("usr/lib/sysctl.d/90-purser.conf"));
  const lines = conf.split("\n");

  it.each(Object.entries(SYSCTL))("sysctl %s = %s", (k, v) => expect(lines).toContain(`${k} = ${v}`));

  it("every sysctl has its reason on a comment line above it, and none is set twice", () => {
    const keys: string[] = [];
    lines.forEach((l, i) => {
      if (!/^[a-z]/.test(l)) return;
      keys.push(l.split(" = ")[0]!);
      let j = i - 1; while (j >= 0 && /^[a-z]/.test(lines[j]!)) j--;
      expect(lines[j], l).toMatch(/^# \S/);
    });
    expect(new Set(keys).size).toBe(keys.length);
    expect(conf).not.toMatch(/user\.max_user_namespaces|kernel\.unprivileged_userns_clone/); // Chromium's sandbox needs user namespaces
  });

  const kcl = (file: string) => { const t = read(file); const m = /^(KernelCommandLine|Cmdline)=\n((?:[ \t]+.*\n)+)/m.exec(t)!; return m[2]!.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")); };
  it.each(CMDLINE)("kernel command line: %s (image and factory-reset profile)", (opt) => {
    expect(kcl(A("mkosi.conf"))).toContain(opt);
    if (opt !== "audit=1") expect(kcl(A("mkosi.uki-profiles/90-factory-reset.conf"))).toContain(opt);
  });

  it("a quiet, branded boot that weakens nothing: splash and loglevel 3, no shell, and purser-status checks the same list", () => {
    const k = kcl(A("mkosi.conf"));
    for (const want of ["quiet", "splash", "loglevel=3", "rd.shell=0", "rd.emergency=reboot", "systemd.debug_shell=0", "vt.global_cursor_default=0"]) expect(k, want).toContain(want);
    expect(k.join(" ")).not.toMatch(/init=|rd\.break|systemd\.unit=|lockdown=integrity|module\.sig_enforce=0|selinux=0|enforcing=0|nokaslr|mitigations=off/);
    const hardening = /^HARDENING="([^"]+)"$/m.exec(read(X("usr/bin/purser-status")))![1]!.split(" ");
    for (const opt of hardening) expect(k, opt).toContain(opt);
    expect(read(A("mkosi.conf"))).toMatch(/^InitrdProfiles=plymouth$/m);
  });

  it("no SSH server in the base image; time by NTS only; DNS by DNSSEC and DNS over TLS; MAC addresses random on Wi-Fi", () => {
    const packages = /^Packages=\n((?:[ \t]+.*\n)+)/m.exec(read(A("mkosi.conf")))![1]!;
    expect(packages).not.toMatch(/openssh-server/);
    expect(read(X("usr/lib/systemd/system-preset/10-purser.preset"))).toMatch(/^disable sshd\.service$/m);
    const chrony = read(X("usr/lib/purser/chrony.conf"));
    expect(chrony.split("\n").filter((l) => l.startsWith("server ")).every((l) => / nts$/.test(l))).toBe(true);
    expect(chrony).toMatch(/^authselectmode require$/m);
    expect(chrony).toMatch(/^cmdport 0$/m);
    const resolved = read(X("usr/lib/systemd/resolved.conf.d/50-purser.conf"));
    for (const want of ["DNSSEC=yes", "DNSOverTLS=yes", "FallbackDNS=", "LLMNR=no", "MulticastDNS=no"]) expect(resolved.split("\n"), want).toContain(want);
    // Every server named for its TLS certificate (address#name), read by splitting the line, not by one regular expression.
    const dns = resolved.split("\n").filter((l) => l.startsWith("DNS="));
    expect(dns).toHaveLength(1);
    const servers = dns[0]!.slice("DNS=".length).split(" ");
    expect(servers.length).toBeGreaterThan(0);
    for (const sv of servers) expect({ sv, named: /^[^\s#]+#[^\s#]+$/.test(sv) }).toEqual({ sv, named: true });
    const iwd = read(X("usr/lib/purser/iwd/main.conf"));
    expect(iwd).toMatch(/^AddressRandomization=network$/m);
    expect(read(X("usr/lib/tmpfiles.d/purser.conf"))).toMatch(/^L\+ \/etc\/iwd\/main\.conf/m);
    expect(read(X("usr/lib/tmpfiles.d/purser.conf"))).toMatch(/^L\+ \/etc\/resolv\.conf +- - - - \.\.\/run\/systemd\/resolve\/stub-resolv\.conf$/m);
    expect(read(X("usr/lib/systemd/journald.conf.d/50-purser.conf"))).toMatch(/^Seal=yes$/m);
    const audit = read(X("usr/lib/purser/audit/purser.rules"));
    for (const want of ["-w /etc/purser/pq-key-host.json -p rwa -k purser-keyhost", "-w /etc/credstore.encrypted/purser-notary-n2-ed25519.pem.cred -p rwa -k purser-notary-key", "-w /var/lib/purser/notary/ -p wa -k purser-notary-log", "-w /etc/purser/settings/ -p rwa -k purser-settings", "-e 2"]) expect(audit.split("\n"), want).toContain(want);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the Plymouth theme", () => {
  const T = X("usr/share/plymouth/themes/purser");
  const script = read(join(T, "purser.script"));

  it("is the default theme, a script theme, its files present and every image it names there", () => {
    const desc = read(join(T, "purser.plymouth"));
    expect(desc).toMatch(/^ModuleName=script$/m);
    expect(desc).toMatch(/^ImageDir=\/usr\/share\/plymouth\/themes\/purser$/m);
    expect(desc).toMatch(/^ScriptFile=\/usr\/share\/plymouth\/themes\/purser\/purser\.script$/m);
    expect(read(X("usr/share/plymouth/plymouthd.defaults"))).toMatch(/^Theme=purser$/m);
    const named = [...script.matchAll(/"([a-z0-9-]+\.png)"/g)].map((m) => m[1]!);
    expect(named.length).toBeGreaterThan(15);
    for (const f of new Set(named)) {
      expect(existsSync(join(T, f)), f).toBe(true);
      expect(readFileSync(join(T, f)).subarray(1, 4).toString(), f).toBe("PNG");
    }
    // Every picture the renderer makes is one the script uses, and the other way round.
    const rendered = [...read(A("branding/render.ts")).matchAll(/^ {2}"([a-z0-9-]+\.png)":/gm)].map((m) => m[1]!).sort();
    expect(rendered).toEqual([...new Set(named)].sort());
    expect(readdirSync(T).filter((f) => f.endsWith(".png")).sort()).toEqual(rendered);
  });

  it("is in the initrd too (the PIN prompt), with the script and label plugins and the font, from the same files", () => {
    const initrd = read(A("mkosi.initrd.conf/mkosi.conf"));
    for (const p of ["plymouth-plugin-script", "plymouth-plugin-label", "rsms-inter-fonts"]) expect(initrd).toMatch(new RegExp(`^\\s+${p}$`, "m"));
    expect(initrd).toMatch(/^ExtraTrees=\.\.\/mkosi\.extra\/usr\/share\/plymouth:\/usr\/share\/plymouth$/m);
    expect(spawnSync("readlink", [A("mkosi.initrd.conf/mkosi.extra/usr/share/fonts/Plymouth.ttf")], { encoding: "utf8" }).stdout.trim()).toBe("rsms-inter-fonts/Inter-Regular.ttf");
    expect(read(A("mkosi.postinst.chroot"))).toMatch(/grep -qx 'Theme=purser' \/usr\/share\/plymouth\/plymouthd\.defaults/);
  });

  it("styles the PIN prompt from systemd-cryptsetup's own words, and the TPM, integrity and update states", () => {
    expect(script).toMatch(/Plymouth\.SetDisplayPasswordFunction/);
    for (const words of ['"recovery key"', '"PIN"', '"security token"']) expect(script).toContain(`contains(prompt, ${words})`);
    for (const state of ["tpm-unseal", "tpm-ok", "integrity-ok", "integrity-fail", "update-trial", "update-fallback", "shutdown", "reboot"]) expect(script).toContain(`STATE["${state}"]`);
    // Messages are data: only "purser:<state>" picks a picture; anything else is shown as text, cut short.
    expect(script).toMatch(/text\.SubString\(0, 96\)/);
    expect(script).not.toMatch(/Plymouth\.(SetQuitFunction|SetKeyboardInputFunction)/);
  });

  it("purser-boot-splash shows the platform check, an update on trial and a fallback, and only asks Plymouth to show them", () => {
    const d = temp();
    for (const s of ["bin", "efi", "esp"]) mkdirSync(join(d, s));
    const log = join(d, "plymouth.log");
    exe(join(d, "bin/plymouth"), `#!/bin/sh\n[ "$1" = --ping ] && exit 0\necho "$*" >>${log}\n`);
    exe(join(d, "bin/systemctl"), `#!/bin/sh\n[ "$FAILED" = 1 ] && exit 0\nexit 1\n`);
    exe(join(d, "bin/sleep"), "#!/bin/sh\nexit 0\n");
    writeFileSync(join(d, "os-release"), "IMAGE_VERSION=2026.12.04.1\n");
    const env = { PATH: `${join(d, "bin")}:${process.env.PATH}`, PURSER_EFIVARS: join(d, "efi"), PURSER_ESP_LINUX: join(d, "esp"), PURSER_OS_RELEASE: join(d, "os-release") };
    const splash = (extra: Record<string, string> = {}) => { rmSync(log, { force: true }); expect(run(X("usr/libexec/purser/purser-boot-splash"), [], { ...env, ...extra }).status).toBe(0); return read(log).trim().split("\n"); };
    expect(splash()).toEqual(["display-message --text=purser:integrity-ok"]);
    writeFileSync(join(d, "efi/LoaderBootCountPath-4a67b082-0a4c-41cf-b6c7-440b29bb8c4f"), "x");
    expect(splash()).toEqual(["display-message --text=purser:integrity-ok", "display-message --text=purser:update-trial"]);
    rmSync(join(d, "efi/LoaderBootCountPath-4a67b082-0a4c-41cf-b6c7-440b29bb8c4f"));
    writeFileSync(join(d, "esp/purser-appliance_2026.12.18.1+0-3.efi"), "");
    expect(splash()).toEqual(["display-message --text=purser:integrity-ok", "display-message --text=purser:update-fallback"]);
    expect(splash({ FAILED: "1" })).toEqual(["display-message --text=purser:integrity-fail", "display-message --text=purser:update-fallback", "display-message --text=purser:integrity-fail"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the kiosk and the side doors are locked", () => {
  const pol = JSON.parse(read(A("chromium/purser-policy.json.in")).replace(/@EXTENSION_ID@/g, "a".repeat(32))) as Record<string, unknown>;
  const WANT: Record<string, unknown> = {
    DeveloperToolsAvailability: 2, DownloadRestrictions: 3, PrintingEnabled: false, AllowFileSelectionDialogs: false, IncognitoModeAvailability: 1,
    BrowserGuestModeEnabled: false, BrowserAddPersonEnabled: false, URLBlocklist: ["*"], ExtensionInstallBlocklist: ["*"], ExtensionInstallAllowlist: ["a".repeat(32)],
    NativeMessagingBlocklist: ["*"], NativeMessagingAllowlist: ["com.purser.pq_key_host"], DefaultPopupsSetting: 2, PopupsAllowedForUrls: ["http://127.0.0.1:8450"],
    DefaultClipboardSetting: 2, SharedClipboardEnabled: false, ScreenCaptureAllowed: false, VideoCaptureAllowed: false, AudioCaptureAllowed: false,
    DefaultWebUsbGuardSetting: 2, DefaultWebHidGuardSetting: 2, DefaultSerialGuardSetting: 2, DefaultWebBluetoothGuardSetting: 2, DefaultFileSystemReadGuardSetting: 2, DefaultFileSystemWriteGuardSetting: 2,
    WebRtcIPHandling: "disable_non_proxied_udp", QuicAllowed: false, DnsOverHttpsMode: "off", NetworkPredictionOptions: 2, ForceEphemeralProfiles: true, TaskManagerEndProcessEnabled: false,
    RemoteDebuggingAllowed: false, PasswordManagerEnabled: false, SyncDisabled: true, MetricsReportingEnabled: false, BrowserSignin: 0,
  };
  it.each(Object.entries(WANT))("Chromium policy %s", (k, v) => expect(pol[k]).toEqual(v));

  it("the kiosk cannot switch VTs; Ctrl+Alt+Del does nothing; the boot menu has no editor; there is no shell without a credential", () => {
    const greetd = read(X("usr/lib/purser/greetd/config.toml"));
    expect(greetd).toMatch(/\/usr\/bin\/cage -d -- \/usr\/bin\/chromium-browser/);
    expect(/^command = .*$/m.exec(greetd)![0]).not.toMatch(/cage[^']*\s-s\b/);
    expect(spawnSync("readlink", [X("usr/lib/systemd/system/ctrl-alt-del.target")], { encoding: "utf8" }).stdout.trim()).toBe("/dev/null");
    expect(read(X("usr/lib/systemd/system.conf.d/50-purser.conf"))).toMatch(/^CtrlAltDelBurstAction=none$/m);
    const loader = read(X("efi/loader/loader.conf"));
    for (const want of ["editor no", "timeout 0", "auto-entries no"]) expect(loader.split("\n")).toContain(want);
    const conf = read(A("mkosi.conf"));
    expect(conf).toMatch(/^RootPassword=hashed:!$/m); // sulogin in emergency/rescue then refuses: no root shell without a credential
    for (const want of ["rd.shell=0", "rd.emergency=reboot", "systemd.debug_shell=0"]) expect(conf).toMatch(new RegExp(`^\\s+${want.replace(".", "\\.")}$`, "m"));
    for (const f of [A("mkosi.conf"), A("mkosi.uki-profiles/90-factory-reset.conf")]) expect(read(f)).not.toMatch(/SYSTEMD_SULOGIN_FORCE|systemd\.debug_shell=1|rd\.shell=1|rd\.break/);
  });

  it("P05-021: closing the lid powers off by default (the disk key leaves RAM, no cold-boot window); suspend is a loosening", () => {
    expect(defaults("cloud.purser.example").lock.lid).toBe("poweroff");
  });

  it("closing the lid or suspending ends the kiosk session first; Thunderbolt has no authorisation daemon", () => {
    const logind = read(X("usr/lib/systemd/logind.conf.d/50-purser.conf"));
    for (const want of ["HandleLidSwitch=poweroff", "HandleLidSwitchExternalPower=poweroff", "HandleLidSwitchDocked=poweroff", "HandleHibernateKey=ignore", "StopIdleSessionSec=300"]) expect(logind.split("\n"), want).toContain(want);
    const sleep = read(X("usr/lib/systemd/system/purser-lock-sleep.service"));
    expect(sleep).toMatch(/^Before=sleep\.target$/m);
    expect(sleep).toMatch(/^WantedBy=sleep\.target$/m);
    expect(sleep).toMatch(/^ExecStart=-\/usr\/bin\/loginctl terminate-user approver$/m);
    const preset = read(X("usr/lib/systemd/system-preset/10-purser.preset"));
    expect(preset).toMatch(/^enable purser-lock-sleep\.service$/m);
    expect(preset).toMatch(/^disable bolt\.service$/m);
    expect(preset).not.toMatch(/^enable bolt/m);
    expect(/^Packages=\n((?:[ \t]+.*\n)+)/m.exec(read(A("mkosi.conf")))![1]).not.toMatch(/^\s+bolt$/m);
  });

  it("--raise-floor records the last verified boot for the Updates screen", () => {
    const d = temp();
    writeFileSync(join(d, "os-release"), "IMAGE_VERSION=2026.12.18.1\n");
    const r = run(X("usr/libexec/purser/purser-update-verify"), ["--raise-floor"], { PURSER_OS_RELEASE: join(d, "os-release"), PURSER_VERSION_FLOOR: join(d, "floor") });
    expect(r.status, r.stderr).toBe(0);
    expect(read(join(d, "last-verified-boot"))).toMatch(/^2026\.12\.18\.1 \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\n$/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the firewall: one test per rule of Settings, Network's read-only view", () => {
  const nft = read(X("usr/lib/purser/nftables.conf"));
  const chain = (name: string) => { const at = nft.indexOf(`chain ${name} {`); return nft.slice(at, nft.indexOf("\n    }\n", at)); };
  const ruleLines = (name: string) => chain(name).split("\n").map((l) => l.trim()).filter((l) => /\b(accept|drop)\b/.test(l) && !l.startsWith("type ") && l !== "ct state invalid drop").map((l) => l.replace(/ comment "[^"]*"$/, ""));

  it.each(RULES.map((r) => [r.id, r] as const))("%s: in nftables.conf exactly, in its chain, and explained in Dutch and English", (_, r) => {
    expect(ruleLines(r.chain)).toContain(r.nft);
    expect(r.why.nl.length).toBeGreaterThan(5);
    expect(r.why.en.length).toBeGreaterThan(5);
    if (r.chain === "output" && r.verdict === "accept" && /tcp dport (443|853|4460|19532)|udp dport 123/.test(r.nft)) {
      // Every outbound service rule names its user and goes through the tunnel.
      expect(r.nft).toMatch(/oifname "wg0" meta skuid "[a-z-]+"/);
    }
  });

  it("the view has every rule of the file: nothing is accepted or dropped that the view does not show", () => {
    for (const c of ["input", "forward", "output"]) expect(ruleLines(c).sort(), c).toEqual(RULES.filter((r) => r.chain === c).map((r) => r.nft).sort());
  });

  it("default deny everywhere; nothing in; no one but the resolver speaks DNS; no general HTTPS rule", () => {
    for (const c of ["input", "forward", "output"]) expect(chain(c)).toMatch(/policy drop;/);
    expect(chain("input")).not.toMatch(/dport/);
    expect(nft).not.toMatch(/dport \{?\s*53\b/);
    expect(nft).not.toMatch(/^\s*(oifname "wg0" )?tcp dport [{ ]*(53, )?443[ }]* accept/m);
    for (const s of ["cloud_host", "nts_servers", "release_host"]) expect(nft).toMatch(new RegExp(`set ${s} \\{\\n\\s+type ipv4_addr\\n\\s+flags timeout\\n\\s+timeout 1d`));
    expect(chain("input")).toMatch(/log prefix "purser-nft-in-drop: " level info limit rate 10\/minute/);
  });

  it.skipIf(spawnSync("sh", ["-c", "command -v nft && unshare -rn true"]).status !== 0)("nft -c accepts the ruleset (users as numbers, in a private network namespace)", () => {
    const d = temp();
    writeFileSync(join(d, "n.conf"), nft.replace(/skuid (!= )?"[a-z0-9-]+"/g, "skuid $10").replace(/^include .*$/m, ""));
    const r = run("unshare", ["-rn", "nft", "-c", "-f", join(d, "n.conf")]);
    expect(r.status, r.stderr).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the kiosk's egress proxy: the Purser Cloud host on 443, nothing else", () => {
  async function proxy(answers: Record<string, string[]>) {
    const upstream = createTcp((s) => s.on("data", (d) => s.write(`echo:${d.toString()}`)));
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const dialed: string[] = [];
    const p = createEgress({ host: "cloud.purser.example", lookup: async (h) => answers[h] ?? [], dial: (addr) => { dialed.push(addr); return connect((upstream.address() as AddressInfo).port, "127.0.0.1"); }, log: () => {} });
    await new Promise<void>((r) => p.listen(0, "127.0.0.1", r));
    servers.push(p, upstream);
    const port = (p.address() as AddressInfo).port;
    const connectTo = (target: string) => new Promise<{ status: string; echo: string }>((resolve) => {
      const s = connect(port, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
      let buf = "";
      s.on("data", (d) => { buf += d.toString(); if (/^HTTP\/1\.1 200/.test(buf) && !buf.includes("echo:")) s.write("hello"); if (buf.includes("echo:") || /^HTTP\/1\.1 [45]/.test(buf)) { s.destroy(); resolve({ status: buf.slice(9, 12), echo: buf.includes("echo:hello") ? "yes" : "no" }); } });
      s.on("error", () => resolve({ status: "err", echo: "no" }));
    });
    return { port, dialed, connectTo };
  }

  it("tunnels to the configured host on 443, to the address the local resolver gave", async () => {
    const p = await proxy({ "cloud.purser.example": ["104.16.1.1"] });
    expect(await p.connectTo("cloud.purser.example:443")).toEqual({ status: "200", echo: "yes" });
    expect(p.dialed).toEqual(["104.16.1.1"]);
  });

  it("refuses another host, another port, an IP literal, a look-alike name, and a plain HTTP request", async () => {
    const p = await proxy({ "cloud.purser.example": ["104.16.1.1"], "evil.example": ["104.16.1.1"] });
    for (const t of ["evil.example:443", "cloud.purser.example:80", "cloud.purser.example:8443", "104.16.1.1:443", "cloud.purser.example.evil.example:443", "xcloud.purser.example:443"]) expect((await p.connectTo(t)).status, t).toBe("403");
    expect(p.dialed).toEqual([]);
    const plain = await new Promise<number>((resolve) => { const req = request({ host: "127.0.0.1", port: p.port, path: "http://cloud.purser.example/", method: "GET" }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }); req.end(); });
    expect(plain).toBe(405);
  });

  it("refuses a name that answers a private, loopback, link-local, CGNAT or tunnel address (DNS rebinding)", async () => {
    for (const bad of ["127.0.0.1", "10.73.0.1", "192.168.1.1", "172.16.0.5", "169.254.169.254", "100.64.0.1", "0.0.0.0"]) {
      const p = await proxy({ "cloud.purser.example": ["104.16.1.1", bad] });
      expect((await p.connectTo("cloud.purser.example:443")).status, bad).toBe("403");
      expect(p.dialed).toEqual([]);
    }
    expect(["8.8.8.8", "104.16.1.1", "1.1.1.1"].every(isPublicIPv4)).toBe(true);
    expect(["::1", "not an ip", "203.0.113.5", "198.51.100.7", "224.0.0.1", "255.255.255.255"].some(isPublicIPv4)).toBe(false);
  });

  it("purser-egress-sets fills the per-service sets from names, skipping private answers, and asks only nft to add", () => {
    const d = temp();
    mkdirSync(join(d, "bin"));
    const log = join(d, "nft.log");
    exe(join(d, "bin/getent"), `#!/bin/bash\ncase "$2" in\n cloud.purser.example) printf '104.16.1.1 STREAM cloud.purser.example\\n104.16.1.1 DGRAM\\n104.16.2.2 STREAM\\n' ;;\n time.cloudflare.com) printf '162.159.200.1 STREAM time.cloudflare.com\\n' ;;\n nts.netnod.se) printf '10.0.0.9 STREAM nts.netnod.se\\n' ;;\n releases.purser.example) printf '192.168.1.5 STREAM\\n' ;;\nesac\n`);
    exe(join(d, "bin/nft"), `#!/bin/sh\necho "$*" >>${log}\n`);
    writeFileSync(join(d, "egress.conf"), "CLOUD_HOST=cloud.purser.example\n");
    writeFileSync(join(d, "update.conf"), "RELEASE_HOST=releases.purser.example\n");
    const r = run(X("usr/libexec/purser/purser-egress-sets"), [], { PATH: `${join(d, "bin")}:${process.env.PATH}`, PURSER_EGRESS_CONF: join(d, "egress.conf"), PURSER_UPDATE_CONF: join(d, "update.conf"), PURSER_CHRONY_CONF: X("usr/lib/purser/chrony.conf") });
    expect(r.status).toBe(0);
    expect(read(log).trim().split("\n")).toEqual(["add element inet purser cloud_host { 104.16.1.1,104.16.2.2 }", "add element inet purser nts_servers { 162.159.200.1 }"]);
    expect(r.stderr).toMatch(/REFUSED: nts\.netnod\.se answered 10\.0\.0\.9/);
    expect(r.stderr).toMatch(/REFUSED: releases\.purser\.example answered 192\.168\.1\.5/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("purser-status: the new defences and one boot-integrity line", () => {
  const STATUS = X("usr/bin/purser-status");
  function box(o: { cmdline?: string; lockdown?: string; sysctlWrong?: boolean; devtools?: number; tbSecurity?: string } = {}, args = ["--json"], extraEnv: Record<string, string> = {}) {
    const d = temp();
    for (const s of ["bin", "efi", "proc/sys/kernel", "sys/kernel/security", "root/usr/lib/purser/usbguard", "root/var/log/journal/abc"]) mkdirSync(join(d, s), { recursive: true });
    const efi = (n: string, v: number) => writeFileSync(join(d, "efi", `${n}-8be4df61-93ca-11d2-aa0d-00e098032b8c`), Buffer.from([7, 0, 0, 0, v]));
    efi("SecureBoot", 1); efi("SetupMode", 0);
    writeFileSync(join(d, "os-release"), 'PRETTY_NAME="Purser OS 2026.12.04.1"\nIMAGE_VERSION=2026.12.04.1\n');
    const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
    writeFileSync(join(d, "pcr.pem"), key.export({ type: "spki", format: "pem" }));
    const fp = createHash("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex");
    writeFileSync(join(d, "sig.json"), JSON.stringify({ sha256: [{ pcrs: [11], pkfp: fp, pol: "ab", sig: "AA" }] }));
    const all = "lockdown=confidentiality module.sig_enforce=1 init_on_alloc=1 init_on_free=1 slab_nomerge page_alloc.shuffle=1 randomize_kstack_offset=on vsyscall=none debugfs=off ia32_emulation=0 iommu=force iommu.strict=1 intel_iommu=on efi=disable_early_pci_dma mitigations=auto,nosmt quiet splash";
    writeFileSync(join(d, "proc/cmdline"), `${o.cmdline ?? all}\n`);
    writeFileSync(join(d, "sys/kernel/security/lockdown"), o.lockdown ?? "none integrity [confidentiality]\n");
    writeFileSync(join(d, "sysctl.conf"), "# reason\nkernel.kptr_restrict = 2\n# reason\nkernel.yama.ptrace_scope = 2\n");
    writeFileSync(join(d, "proc/sys/kernel/kptr_restrict"), "2\n");
    mkdirSync(join(d, "proc/sys/kernel/yama"));
    writeFileSync(join(d, "proc/sys/kernel/yama/ptrace_scope"), o.sysctlWrong ? "0\n" : "2\n");
    writeFileSync(join(d, "root/usr/lib/purser/usbguard/usbguard-daemon.conf"), "ImplicitPolicyTarget=block\n");
    writeFileSync(join(d, "root/var/log/journal/abc/fss"), "");
    exe(join(d, "bin/systemctl"), "#!/bin/sh\necho active\n");
    exe(join(d, "bin/nft"), `#!/bin/sh\n[ "$1 $2 $3 $4" = "list chain inet purser" ] || exit 2\necho "chain $5 { type filter hook $5 priority filter; policy \${NFT_POLICY:-drop}; }"\n`);
    mkdirSync(join(d, "root/usr/lib/purser/chromium/policies/managed"), { recursive: true });
    mkdirSync(join(d, "root/etc/chromium/policies/managed"), { recursive: true });
    const pol = JSON.parse(read(A("chromium/purser-policy.json.in")).replace(/@EXTENSION_ID@/g, "a".repeat(32))) as Record<string, unknown>;
    if (o.devtools !== undefined) pol.DeveloperToolsAvailability = o.devtools;
    writeFileSync(join(d, "root/usr/lib/purser/chromium/policies/managed/purser.json"), JSON.stringify(pol));
    writeFileSync(join(d, "root/etc/chromium/policies/managed/zz-purser-settings.json"), render(defaults("cloud.purser.example")).find((f) => f.path === PATHS.chromium)!.content!);
    mkdirSync(join(d, "sys/bus/thunderbolt/devices/domain0"), { recursive: true });
    writeFileSync(join(d, "sys/bus/thunderbolt/devices/domain0/security"), `${o.tbSecurity ?? "user"}\n`);
    writeFileSync(join(d, "sys/bus/thunderbolt/devices/domain0/iommu_dma_protection"), "1\n");
    exe(join(d, "bin/auditctl"), "#!/bin/sh\necho 'enabled 2'\n");
    exe(join(d, "bin/chronyc"), "#!/bin/sh\necho '50A2C8B1,time.cloudflare.com,2,1764849000.0,0.000012,0.0,0.0,0.0,0.0,0.0,0.0,64.0,Normal'\n");
    exe(join(d, "bin/tpm2_getcap"), "#!/bin/sh\nexit 1\n");
    exe(join(d, "bin/tpm2_pcrread"), "#!/bin/sh\nexit 1\n");
    const env = { PATH: `${join(d, "bin")}:${process.env.PATH}`, PURSER_OS_RELEASE: join(d, "os-release"), PURSER_EFIVARS: join(d, "efi"), PURSER_PCR_PUBLIC_KEY: join(d, "pcr.pem"), PURSER_PCR_SIGNATURE: join(d, "sig.json"), PURSER_CREDSTORE: join(d, "cred"), PURSER_N2_SEALED: join(d, "sealed.json"), PURSER_N2_STATE: join(d, "state"), PURSER_RUN: join(d, "run"), PURSER_VERSION_FLOOR: join(d, "floor"), PURSER_ETC: join(d, "etc"), PURSER_PROC: join(d, "proc"), PURSER_SYS: join(d, "sys"), PURSER_SYSCTL_CONF: join(d, "sysctl.conf"), PURSER_ROOT: join(d, "root") };
    const r = run(STATUS, [...args], { ...env, ...extraEnv });
    if (args.includes("--self-test")) return { status: r.status, out: r.stdout } as unknown as Record<string, string>;
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(r.stdout) as Record<string, string>;
  }
  const NEED = spawnSync("sh", ["-c", "command -v jq && command -v openssl"]).status !== 0;

  it.skipIf(NEED)("the firewall, the kiosk's policies and Thunderbolt: each line says what holds", () => {
    const s = box();
    expect(s.firewall).toBe("loaded: default deny in, out and forward");
    expect(s.kiosk).toBe("locked down: no devtools, downloads, printing, file dialogs, popups or clipboard reads; one host");
    expect(s.thunderbolt).toBe("domain0 user, IOMMU DMA protection on, 0 device(s) authorised");
    expect(box({ devtools: 1 }).kiosk).toBe("NOT locked down: .DeveloperToolsAvailability");
    expect(box({ tbSecurity: "none" }).thunderbolt).toBe("NOT protected: domain0 security none");
    expect(box({}, ["--json"], { NFT_POLICY: "accept" }).firewall).toBe("NOT default deny: input forward output");
  }, 60_000);

  it.skipIf(NEED)("--self-test: PASS or FAIL per check, the fix for each failure, exit 1 if any fails; the shell reads the same", () => {
    const ok = box({}, ["--self-test", "--json"]) as unknown as { status: number; out: string };
    const checks = JSON.parse(ok.out) as { id: string; ok: boolean; fix: string }[];
    expect(checks.map((c) => c.id)).toEqual(["secure_boot", "pcr11_policy", "lockdown", "kernel_cmdline", "sysctl", "firewall", "usbguard", "kiosk", "time", "notary_key", "thunderbolt", "ssh", "audit", "journal_seal", "boot_integrity"]);
    expect(checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(["notary_key"]); // the stand-in has no sealed N2 key
    expect(ok.status).toBe(1);
    const bad = box({ devtools: 1, tbSecurity: "none" }, ["--self-test"]) as unknown as { status: number; out: string };
    expect(bad.out).toMatch(/^FAIL {2}Kiosk policies +NOT locked down: \.DeveloperToolsAvailability\n {6}fix: The managed Chromium policy is missing or changed/m);
    expect(bad.out).toMatch(/^FAIL {2}Thunderbolt DMA .*\n {6}fix: Firmware: Thunderbolt Security Level User Authorization/m);
    expect(bad.out).toMatch(/^PASS {2}Firewall +loaded: default deny/m);
    // The sample the screenshots use carries exactly these checks, with these fixes (it must not drift from the real list).
    const sample = read(A("branding/sample.ts"));
    for (const c of checks) expect(sample, c.id).toContain(`"${c.id}"`);
    for (const c of checks) expect(sample, c.id).toContain(c.fix.replace(/\\/g, ""));
  }, 60_000);

  it.skipIf(spawnSync("sh", ["-c", "command -v jq && command -v openssl"]).status !== 0)("a hardened, verified boot: every line says so", () => {
    const s = box();
    expect(s.lockdown).toBe("confidentiality");
    expect(s.kernel_cmdline).toBe("hardened: all 15 options");
    expect(s.sysctl).toBe("hardened: all 2 settings as set");
    expect(s.usbguard).toBe("active: new devices blocked");
    expect(s.ssh).toBe("no SSH server in this image");
    expect(s.audit).toBe("rules loaded and locked until reboot");
    expect(s.autolock).toBe("after 0 min idle; on security-key removal: on");
    expect(s.journal_seal).toBe("sealed (Forward Secure Sealing)");
    expect(s.time).toBe("synchronised over NTS (Normal)");
    expect(s.boot_integrity).toBe("verified: Secure Boot, signed PCR 11 policy, lockdown, hardened kernel");
  });

  it.skipIf(spawnSync("sh", ["-c", "command -v jq && command -v openssl"]).status !== 0)("names what is missing: a weakened command line, lockdown off, a sysctl changed", () => {
    const s = box({ cmdline: "quiet splash module.sig_enforce=1", lockdown: "[none] integrity confidentiality\n", sysctlWrong: true });
    expect(s.kernel_cmdline).toMatch(/^MISSING: lockdown=confidentiality init_on_alloc=1 /);
    expect(s.lockdown).toBe("OFF");
    expect(s.sysctl).toBe("DIFFERENT: kernel.yama.ptrace_scope=0 (want 2)");
    expect(s.boot_integrity).toBe("NOT verified: lockdown, kernel cmdline");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("check-components.sh names each new piece when it is missing", () => {
  it("passes on this tree, and names every §9 piece once it is gone", () => {
    expect(run(A("scripts/check-components.sh"), []).status).toBe(0);
    const repo = temp("purser-os-shell-repo-");
    cpSync(A(""), join(repo, "appliance"), { recursive: true, filter: (src) => !src.includes(`${"appliance"}/.inputs`) && !src.includes("mkosi.output") && !src.includes("branding/screens") });
    for (const f of ["node-linux/install.sh", "node-linux/check.sh", "node-linux/pq-key-host/Cargo.toml", "node-linux/pq-key-host/Cargo.lock", "node-linux/systemd/purser-notary-n2.service", "node-linux/systemd/purser-witness.service", "pq-authenticator/package.json"]) {
      mkdirSync(join(repo, f, ".."), { recursive: true });
      cpSync(join(ROOT, f), join(repo, f));
    }
    const check = () => run(join(repo, "appliance/scripts/check-components.sh"), []);
    expect(check().status, check().stderr).toBe(0);
    const text = read(A("scripts/check-components.sh"));
    const pieces = [...text.matchAll(/^want ("?)(\$[ET]|appliance)([^"\s]*)\1\s+"§9"/gm)].map((m) => (m[2] === "$E" ? "appliance/mkosi.extra" : m[2] === "$T" ? "appliance/mkosi.extra/usr/share/plymouth/themes/purser" : "appliance") + m[3]).filter((p) => !p.includes("$"));
    expect(pieces.length).toBeGreaterThan(20);
    for (const p of pieces) rmSync(join(repo, p), { recursive: true, force: true });
    for (const f of ["index.html", "app.js", "app.css"]) rmSync(join(repo, "appliance/shell/ui", f), { force: true });
    rmSync(join(repo, "appliance/mkosi.extra/usr/share/plymouth/themes/purser/mark.png"), { force: true });
    writeFileSync(join(repo, "appliance/mkosi.conf"), read(A("mkosi.conf")).replace(/^\s+lockdown=confidentiality\n/m, "").replace(/^(\s+)acl\n/m, "$1acl\n$1openssh-server\n"));
    const r = check();
    expect(r.status).toBe(1);
    for (const p of pieces) expect(r.stderr, p).toContain(`MISSING ${p}`);
    expect(r.stderr).toMatch(/MISSING appliance\/shell\/ui\/app\.js .*§9/);
    expect(r.stderr).toMatch(/MISSING appliance\/mkosi\.extra\/usr\/share\/plymouth\/themes\/purser\/mark\.png .*§9/);
    expect(r.stderr).toMatch(/kernel command line option lockdown=confidentiality .*§9/);
    expect(r.stderr).toMatch(/REFUSED appliance\/mkosi\.conf .*SSH server/);
  });
});
