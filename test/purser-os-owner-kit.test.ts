// What the owner has today (December 2026): the ThinkPad's TPM, an iPhone, an M5Stack Cardputer; the Solo 2 later.
// The iPhone's passkey inside the kiosk (Bluetooth LE for FIDO hybrid only, a short window, off otherwise), the
// laptop's tamper seal (a photo of the screws with a nonce, the PCRs checked at boot), and the Cardputer target's
// files. No root, no TPM, no radio: commands are faked on PATH.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ACTIONS, type Env, settingsd } from "../appliance/shell/src/settingsd.js";
import { hashPin, SETTINGS_RP } from "../appliance/shell/src/auth.js";

const ROOT = process.cwd();
const dirs: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "purser-kit-")); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const exe = (f: string, body: string) => { writeFileSync(f, body); chmodSync(f, 0o755); };
const P = (f: string) => join(ROOT, "appliance/mkosi.profiles/phone-passkey", f);

describe("the iPhone's passkey in the kiosk: Bluetooth for FIDO hybrid only, only for a short window", () => {
  it("the policy file: off by default, 120 s at most, LE only, never pairable or discoverable, no profiles", () => {
    const pol = JSON.parse(readFileSync(P("mkosi.extra/usr/lib/purser/bluetooth/hybrid-policy.json"), "utf8")) as Record<string, unknown> & { radio: Record<string, unknown> };
    expect(pol).toMatchObject({ schema: "purser.bluetooth-hybrid-policy/v1", default: "off", window_seconds: 120, radio: { mode: "le", pairable: false, discoverable: false, profiles: [] } });
    const conf = readFileSync(P("mkosi.extra/usr/lib/purser/bluetooth/main.conf"), "utf8");
    for (const l of ["ControllerMode = le", "Discoverable = false", "Pairable = false", "AlwaysPairable = false", "JustWorksRepairing = never", "AutoEnable = false"]) expect(conf).toContain(l);
    const dropin = readFileSync(P("mkosi.extra/usr/lib/systemd/system/bluetooth.service.d/50-purser-hybrid.conf"), "utf8");
    expect(dropin).toMatch(/^ConditionPathExists=\/run\/purser\/bt-hybrid\.open$/m);
    expect(dropin).toMatch(/-f \/usr\/lib\/purser\/bluetooth\/main\.conf/);
    expect(readFileSync(P("mkosi.extra/usr/lib/systemd/system-preset/20-purser-bt-hybrid.preset"), "utf8")).toMatch(/^disable bluetooth\.service$/m);
    expect(readFileSync(P("mkosi.extra/usr/lib/systemd/system/purser-lock.service.d/50-purser-bt-hybrid.conf"), "utf8")).toMatch(/purser-bt-hybrid close/);
    // The base image still has no Bluetooth; only this profile puts the modules back, and modprobe.d still refuses them.
    expect(readFileSync(join(ROOT, "appliance/mkosi.conf"), "utf8")).toMatch(/-\/drivers\/bluetooth\//);
    expect(readFileSync(P("mkosi.conf"), "utf8")).toMatch(/KernelModules=\n\s+\/drivers\/bluetooth\//);
    expect(readFileSync(join(ROOT, "appliance/mkosi.extra/usr/lib/modprobe.d/purser-blacklist.conf"), "utf8")).toMatch(/^install bluetooth \/bin\/false$/m);
  });
  it("the window opens for at most 120 s and closes on its own, and close always blocks the radio again", () => {
    const d = temp(), bin = join(d, "bin"), log = join(d, "log");
    mkdirSync(bin);
    for (const c of ["modprobe", "rfkill", "systemctl", "systemd-run"]) exe(join(bin, c), `#!/bin/bash\necho "${c} $*" >> "${log}"\n`);
    const run = (...a: string[]) => spawnSync(P("mkosi.extra/usr/libexec/purser/purser-bt-hybrid"), a, { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PURSER_RUN: join(d, "run") } });
    expect(run("open", "900").stdout).toMatch(/open for 120s/); // more than the policy allows: clamped
    const calls = readFileSync(log, "utf8");
    expect(calls).toMatch(/modprobe --ignore-install btusb/);
    expect(calls).toMatch(/rfkill unblock bluetooth/);
    expect(calls).toMatch(/systemd-run --unit=purser-bt-hybrid-close --on-active=120s .* close/);
    expect(run("status").stdout.trim()).toBe("open");
    expect(run("close").stdout.trim()).toBe("closed");
    expect(readFileSync(log, "utf8")).toMatch(/systemctl stop bluetooth\.service[\s\S]*rfkill block bluetooth/);
    expect(run("status").stdout.trim()).toBe("closed");
    expect(run("open", "x").status).toBe(2);
  });
  it("opening needs the operator's factor and is rate-limited; closing always works; only on an image with the profile", () => {
    const root = temp();
    const ran: string[][] = [];
    let now = Date.parse("2026-12-05T12:00:00Z"), touched = 0;
    const env: Env = { root, run: (cmd) => { ran.push(cmd); return { status: 0, stdout: "", stderr: "" }; }, touch: () => { touched++; return { ok: true }; }, now: () => now, log: () => undefined, hostname: () => "purser-security" };
    const open = (pin?: string) => settingsd(env).handle({ op: "action", action: "bluetooth.hybrid", state: "open", ...(pin ? { pin } : {}) });
    expect(open()).toMatchObject({ ok: false, code: "not_installed" });
    mkdirSync(join(root, "usr/libexec/purser"), { recursive: true });
    writeFileSync(join(root, "usr/libexec/purser/purser-bt-hybrid"), "");
    // Refusals first: nothing enrolled, then no PIN, then a wrong PIN; the radio script never runs.
    expect(open("12345678")).toMatchObject({ ok: false, code: "not_enrolled" });
    mkdirSync(join(root, "etc/purser/settings"), { recursive: true });
    writeFileSync(join(root, "etc/purser/settings/operator-pin"), hashPin("12345678", 1 << 10));
    writeFileSync(join(root, "etc/purser/settings/operator-key.json"), JSON.stringify({ rp_id: SETTINGS_RP, credential_id: "c29sbzItY3JlZGVudGlhbC0wMDE=", public_key_pem: "-----BEGIN PUBLIC KEY-----\nMFkw\n-----END PUBLIC KEY-----\n", type: "es256" }));
    expect(open()).toMatchObject({ ok: false, code: "pin_required" });
    expect(open("87654321")).toMatchObject({ ok: false, code: "pin_wrong" });
    expect(ran.filter((c) => c[1] === "open")).toEqual([]);
    // Closing never asks.
    expect(settingsd(env).handle({ op: "action", action: "bluetooth.hybrid", state: "close" })).toMatchObject({ ok: true, state: "close" });
    expect(open("12345678")).toMatchObject({ ok: true, window_seconds: 120 });
    expect(touched).toBe(1);
    expect(ran.at(-1)).toEqual(["/usr/libexec/purser/purser-bt-hybrid", "open", "120"]);
    // Not again while a window is open, and at most 6 an hour.
    expect(open("12345678")).toMatchObject({ ok: false, code: "rate_limited" });
    for (let i = 0; i < 5; i++) { now += 121_000; expect(open("12345678").ok).toBe(true); }
    now += 121_000;
    expect(open("12345678")).toMatchObject({ ok: false, code: "rate_limited" });
    now += 3_600_000;
    expect(open("12345678").ok).toBe(true);
    expect(settingsd(env).handle({ op: "action", action: "bluetooth.hybrid", state: "on-forever" })).toMatchObject({ ok: false, code: "bad_request" });
    expect(ACTIONS).toContain("bluetooth.hybrid");
    expect(readFileSync(join(ROOT, "appliance/shell/ui/app.js"), "utf8")).toMatch(/act\(\{ action: "bluetooth\.hybrid", state: "open" \}/);
  });
});

describe("the tamper seal: a photo of the screws with a nonce, and the PCRs checked at boot", () => {
  const SEAL = join(ROOT, "appliance/hardening/mkosi.extra/usr/libexec/purser/purser-seal");
  function machine() {
    const d = temp(), bin = join(d, "bin");
    mkdirSync(bin);
    const pcrs = join(d, "pcrs");
    const set = (v: Record<string, string>) => writeFileSync(pcrs, `sha256:\n${Object.entries(v).map(([n, h]) => `  ${n} : 0x${h.toUpperCase()}`).join("\n")}\n`);
    exe(join(bin, "tpm2_pcrread"), `#!/bin/bash\ncat "${pcrs}"\n`);
    const run = (...a: string[]) => spawnSync(SEAL, a, { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PURSER_SEAL_DIR: join(d, "seal") } });
    return { d, set, run };
  }
  const good = { 0: "a".repeat(64), 2: "b".repeat(64), 4: "c".repeat(64), 7: "d".repeat(64) };
  it("new: a fresh nonce for the photo and the PCRs recorded; check passes while they match", () => {
    const m = machine();
    m.set(good);
    const r = m.run("new");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/nonce {2}[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}/);
    const rec = JSON.parse(readFileSync(join(m.d, "seal/seal.json"), "utf8")) as { pcrs: Record<string, string>; nonce: string };
    expect(rec.pcrs).toEqual({ 0: "a".repeat(64), 2: "b".repeat(64), 4: "c".repeat(64), 7: "d".repeat(64) });
    const other = machine(); other.set(good); other.run("new");
    expect(JSON.parse(readFileSync(join(other.d, "seal/seal.json"), "utf8")).nonce).not.toBe(rec.nonce);
    expect(m.run("check").status).toBe(0);
    expect(JSON.parse(readFileSync(join(m.d, "seal/last.json"), "utf8"))).toMatchObject({ state: "ok", changed: [] });
  });
  it("check: a changed PCR is named and the check fails; no record, or a TPM that gives no PCRs, fails too", () => {
    const m = machine();
    m.set(good);
    m.run("new");
    m.set({ ...good, 7: "e".repeat(64) });
    const r = m.run("check");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/CHANGED since the seal: PCR 7/);
    expect(JSON.parse(readFileSync(join(m.d, "seal/last.json"), "utf8"))).toMatchObject({ state: "changed", changed: ["7"] });
    m.set({});
    expect(m.run("check").status).toBe(1);
    const none = machine();
    none.set(good);
    expect(none.run("check").status).toBe(2);
    expect(JSON.parse(readFileSync(join(none.d, "seal/last.json"), "utf8"))).toMatchObject({ state: "no_seal" });
    expect(none.run("new").status).toBe(0);
    none.set({ 0: "a".repeat(64) });
    expect(machine().run("new").status).not.toBe(0);
  });
  it("it runs at every boot, and the procedure is written down", () => {
    const unit = readFileSync(join(ROOT, "appliance/hardening/mkosi.extra/usr/lib/systemd/system/purser-seal-check.service"), "utf8");
    expect(unit).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-seal check$/m);
    expect(unit).toMatch(/^PrivateNetwork=yes$/m);
    expect(readFileSync(join(ROOT, "appliance/hardening/mkosi.extra/usr/lib/systemd/system-preset/05-purser-secureblue.preset"), "utf8")).toMatch(/^enable purser-seal-check\.service$/m);
    const doc = readFileSync(join(ROOT, "docs/security/purser-os-hardening.md"), "utf8");
    expect(doc).toMatch(/## 15\. The tamper seal/);
    expect(doc).toMatch(/purser-seal new/);
  });
});

describe("the Cardputer as a USB FIDO2 dev key", () => {
  const T = join(ROOT, "hardware/purser-key/firmware/targets/cardputer");
  it("the target says what it is (dev kit, no secure element), reuses the AAGUID Purser labels, and has its host tests", () => {
    const readme = readFileSync(join(T, "README.md"), "utf8");
    expect(readme).toMatch(/dev kit, no secure element/i);
    expect(readme).toMatch(/espflash flash/);
    const lib = readFileSync(join(T, "purser-cardputer/src/lib.rs"), "utf8");
    expect(lib).toMatch(/0x6b, 0x02, 0x5f, 0x82, 0x4b, 0x65, 0x42, 0xc3, 0x97, 0x80, 0x77, 0x55, 0x78, 0xea, 0xf1, 0xe6/);
    expect(readFileSync(join(ROOT, "src/passkey/pqLegGuard.ts"), "utf8")).toMatch(/6b025f82-4b65-42c3-9780-775578eaf1e6/);
    for (const m of ["ctaphid", "button", "keys", "panel"]) expect(readFileSync(join(T, `purser-cardputer/src/${m}.rs`), "utf8"), m).toMatch(/#\[cfg\(test\)\]/);
    expect(existsSync(join(T, "purser-cardputer/Cargo.toml"))).toBe(true);
  });
  it.skipIf(spawnSync("cargo", ["--version"]).status !== 0)("its host tests pass (cargo test, no dependencies)", () => {
    const target = temp();
    const r = spawnSync("cargo", ["test", "--offline", "--quiet"], { cwd: join(T, "purser-cardputer"), encoding: "utf8", env: { ...process.env, CARGO_TARGET_DIR: target } });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/9 passed/);
  }, 300_000);
});
