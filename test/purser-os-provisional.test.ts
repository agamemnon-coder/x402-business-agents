// The provisional second factor on Purser OS (appliance/shell/src/provisional.ts, settingsd.ts): first boot finishes
// without a FIDO2 key, with the operator's PIN plus a TOTP code from the owner's phone, and fails closed. Refusals
// first: no code, a replayed code, loosening with only the PIN, a remote session enrolling the first key, and what
// needs the key itself while provisional. Then the success paths and the switch-off when the first key is enrolled.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hashPin, type OperatorKey, SETTINGS_RP, type Touch } from "../appliance/shell/src/auth.js";
import { checkTotp, type ConsoleState, KEY_ONLY, localConsole, peelTotp, PROVISIONAL_BANNER, verifySettingsAudit } from "../appliance/shell/src/provisional.js";
import { consoleEnrolment, type Env, settingsd } from "../appliance/shell/src/settingsd.js";
import { totp } from "../appliance/hardening/src/totp.js";

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });
const SECRET = Buffer.from("3132333435363738393031323334353637383930", "hex"); // RFC 6238's SHA-1 test secret
const PIN = "24681357";
const T0 = Date.parse("2026-12-05T10:00:00Z");
const KEY: OperatorKey = { rp_id: SETTINGS_RP, credential_id: "c29sbzItY3JlZGVudGlhbC0wMDE=", public_key_pem: "-----BEGIN PUBLIC KEY-----\nMFkw\n-----END PUBLIC KEY-----\n", type: "es256" };
const LOOSEN = { op: "change", key: "lock.idle_minutes", value: 30 } as const;
const codeAt = (ms: number) => totp(SECRET, Math.floor(ms / 1000));

function device(o: { provisional?: boolean; key?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "purser-provisional-"));
  roots.push(root);
  mkdirSync(join(root, "etc/purser/settings"), { recursive: true });
  writeFileSync(join(root, "etc/purser/settings/operator-pin"), hashPin(PIN, 1 << 10));
  if (o.key) writeFileSync(join(root, "etc/purser/settings/operator-key.json"), JSON.stringify(KEY));
  if (o.provisional ?? true) { mkdirSync(join(root, "etc/credstore.encrypted"), { recursive: true }); writeFileSync(join(root, "etc/credstore.encrypted/purser-settings-totp.cred"), "SEALED"); }
  let now = T0;
  const logs: Record<string, unknown>[] = [], ran: string[][] = [], touches: Buffer[] = [];
  const touch: Touch = (c) => { touches.push(c); return { ok: true }; };
  const env: Env = { root, run: (cmd) => { ran.push(cmd); return { status: 0, stdout: "", stderr: "" }; }, touch, now: () => now, log: (e) => logs.push(e), hostname: () => "purser-security", totpSecret: () => SECRET };
  const d = settingsd(env);
  return { root, d, logs, ran, touches, at: (ms: number) => { now = ms; }, now: () => now, audit: () => readFileSync(join(root, "var/lib/purser/settings/audit.jsonl"), "utf8") };
}
const TTY2: ConsoleState = { activeVt: "tty2", session: { type: "tty", tty: "tty2", remote: false } };
const local = { console: TTY2, echoed: true, env: {} as Record<string, string | undefined> };

describe("refusals first: provisional fails closed", () => {
  it("loosening with the PIN but no code is refused, and says the phone's code is needed", () => {
    const m = device();
    const asked = m.d.handle(LOOSEN);
    expect(asked).toMatchObject({ ok: false, code: "pin_required", second_factor: "totp" });
    expect(m.d.handle({ ...LOOSEN, pin: PIN })).toMatchObject({ ok: false, code: "totp_required" });
    expect(m.logs.some((l) => l.reason === "totp_required")).toBe(true);
    expect(m.touches).toEqual([]); // no key is asked: there is none
  });
  it("a code used once is refused the second time (replay), even within its window", () => {
    const m = device();
    const code = codeAt(T0);
    expect(m.d.handle({ ...LOOSEN, pin: PIN, totp: code })).toMatchObject({ ok: true });
    m.at(T0 + 5_000);
    expect(m.d.handle({ op: "change", key: "radios.microphone", value: true, pin: PIN, totp: code })).toMatchObject({ ok: false, code: "totp_replayed" });
    // An older code (the previous step) is refused too once a later one was used.
    expect(m.d.handle({ op: "change", key: "radios.microphone", value: true, pin: PIN, totp: codeAt(T0 - 30_000) })).toMatchObject({ ok: false });
  });
  it("a wrong code or a wrong PIN counts toward the same lockout", () => {
    const m = device();
    for (let i = 0; i < 4; i++) expect(m.d.handle({ ...LOOSEN, pin: PIN, totp: "000000" }).ok).toBe(false);
    const last = m.d.handle({ ...LOOSEN, pin: "99999999", totp: codeAt(T0) });
    expect(last).toMatchObject({ ok: false, code: "locked" });
    expect(m.d.handle({ ...LOOSEN, pin: PIN, totp: codeAt(T0) })).toMatchObject({ ok: false, code: "locked" });
  });
  it("what needs the hardware key itself stays refused while provisional, with a good PIN and code", () => {
    const m = device();
    expect([...KEY_ONLY].sort()).toEqual(["backup.restore", "bundle.apply", "duress.clear", "duress.set", "factory_reset", "firmware.install", "secret.set", "update.install"]);
    expect(m.d.handle({ op: "action", action: "duress.clear", pin: PIN, totp: codeAt(T0) })).toMatchObject({ ok: false, code: "needs_security_key" });
    expect(m.d.handle({ op: "action", action: "factory_reset", confirm: "purser-security", pin: PIN, totp: codeAt(T0) })).toMatchObject({ ok: false, code: "needs_security_key" });
    expect(m.d.handle({ op: "action", action: "duress.set", duress_pin: "11223344", scope: "vault", pin: PIN, totp: codeAt(T0) })).toMatchObject({ ok: false, code: "needs_security_key" });
  });
  it("a malformed code is a bad request, never passed on", () => {
    const m = device();
    expect(m.d.handle({ ...LOOSEN, pin: PIN, totp: "12345" })).toMatchObject({ ok: false, code: "bad_request" });
    expect(peelTotp({ a: 1, totp: "abc123" }).bad).toBe(true);
    expect(peelTotp({ a: 1 })).toEqual({ rest: { a: 1 }, totp: undefined, bad: false });
  });
  it("the first key is enrolled at tty2 only, tied to tty2's input: remote, tty1 (the kiosk), tty2 not active are refused", () => {
    const m = device();
    const tryEnrol = (o: { console?: ConsoleState; echoed?: boolean; env?: Record<string, string> }) => m.d.enrolFirstKey({ pin: PIN, code: codeAt(T0), console: o.console ?? TTY2, echoed: o.echoed ?? true, env: o.env ?? {}, makeKey: () => KEY });
    // A remote caller while the owner's local tty2 session is in front: it never sees the word shown on tty2.
    expect(tryEnrol({ echoed: false })).toMatchObject({ ok: false, code: "not_local_console", message: expect.stringMatching(/word shown on tty2/) });
    expect(tryEnrol({ env: { SSH_CONNECTION: "203.0.113.5 50000 10.0.0.2 22" } })).toMatchObject({ ok: false, code: "not_local_console" });
    // tty1 (the kiosk), another VT, a remote or graphical session in front: refused.
    expect(tryEnrol({ console: { activeVt: "tty1", session: { type: "tty", tty: "tty1", remote: false } } })).toMatchObject({ ok: false, code: "not_local_console" });
    expect(tryEnrol({ console: { activeVt: "tty2", session: { type: "wayland", tty: "tty2", remote: false } } })).toMatchObject({ ok: false, code: "not_local_console" });
    expect(tryEnrol({ console: { activeVt: "tty2", session: { type: "tty", tty: "tty2", remote: true } } })).toMatchObject({ ok: false, code: "not_local_console" });
    expect(tryEnrol({ console: { activeVt: "tty2", session: null } })).toMatchObject({ ok: false, code: "not_local_console" });
    // tty2 not the active VT.
    expect(tryEnrol({ console: { activeVt: "tty3", session: { type: "tty", tty: "tty2", remote: false } } })).toMatchObject({ ok: false, code: "not_local_console" });
    expect(existsSync(join(m.root, "etc/purser/settings/operator-key.json"))).toBe(false);
    expect(localConsole({ console: TTY2, env: {}, echoed: true })).toEqual({ ok: true });
    expect(verifySettingsAudit(m.audit())).toEqual({ ok: true, count: 7 });
  });
  it("its input comes from tty2 itself (a fake /sys and a fake tty): the active VT, the word, the PIN and the code", () => {
    const d = mkdtempSync(join(tmpdir(), "purser-console-"));
    roots.push(d);
    mkdirSync(join(d, "sys/class/tty/tty0"), { recursive: true });
    const tty = join(d, "tty2");
    writeFileSync(tty, `${PIN}\n${codeAt(T0)}\n`);
    const logind = (type: string, ttyName: string, remote: string) => (cmd: string[]) => ({ status: 0, stdout: cmd.includes("show-seat") ? "c3\n" : cmd.at(-1) === "Type" ? `${type}\n` : cmd.at(-1) === "TTY" ? `${ttyName}\n` : `${remote}\n` });
    const read = (active: string, typed: string, l = logind("tty", "tty2", "no")) => { writeFileSync(join(d, "sys/class/tty/tty0/active"), `${active}\n`); return consoleEnrolment({ tty, sysRoot: join(d, "sys"), run: l, callerLine: () => typed, word: "a1b2c3" }); };
    const ok = read("tty2", "a1b2c3");
    expect(ok).toEqual({ console: TTY2, echoed: true, pin: PIN, code: codeAt(T0) });
    expect(readFileSync(tty, "utf8")).toContain("Type this word where you started it: a1b2c3"); // shown on tty2, not to the caller
    expect(localConsole({ ...ok, env: {} })).toEqual({ ok: true });
    expect(localConsole({ ...read("tty2", "000000"), env: {} }).ok).toBe(false); // the caller did not see tty2
    expect(localConsole({ ...read("tty1", "a1b2c3"), env: {} }).ok).toBe(false);
    expect(localConsole({ ...read("tty2", "a1b2c3", logind("tty", "tty1", "no")), env: {} }).ok).toBe(false);
    expect(consoleEnrolment({ tty: join(d, "none"), sysRoot: join(d, "sys"), run: logind("tty", "tty2", "no"), callerLine: () => "a1b2c3" })).toMatchObject({ echoed: false, pin: "" });
  });
  it("the first key needs the PIN and a fresh code too, even at the console", () => {
    const m = device();
    expect(m.d.enrolFirstKey({ pin: PIN, code: "", ...local, makeKey: () => KEY })).toMatchObject({ ok: false, code: "totp_required" });
    expect(m.d.enrolFirstKey({ pin: "11111111", code: codeAt(T0), ...local, makeKey: () => KEY })).toMatchObject({ ok: false, code: "pin_wrong" });
    expect(existsSync(join(m.root, "etc/purser/settings/operator-key.json"))).toBe(false);
  });
  it("without a PIN and a sealed code (nothing enrolled), loosening is refused as before", () => {
    const m = device({ provisional: false });
    expect(m.d.secondFactor()).toBe("none");
    expect(m.d.handle({ ...LOOSEN, pin: PIN, totp: codeAt(T0) })).toMatchObject({ ok: false, code: "not_enrolled" });
  });
  it("TOTP itself: RFC 6238's vector, one step either side, nothing further", () => {
    expect(totp(SECRET, 59, { digits: 8 })).toBe("94287082"); // RFC 6238 Appendix B, SHA-1
    expect(checkTotp(SECRET, codeAt(T0), T0, 0).ok).toBe(true);
    expect(checkTotp(SECRET, codeAt(T0 - 30_000), T0, 0).ok).toBe(true);
    expect(checkTotp(SECRET, codeAt(T0 - 60_000), T0, 0)).toMatchObject({ ok: false, code: "totp_wrong" });
    expect(checkTotp(SECRET, undefined, T0, 0)).toMatchObject({ ok: false, code: "totp_required" });
  });
});

describe("provisional, working", () => {
  it("PIN + a fresh code loosens a setting; the status and keys reads say PROVISIONAL (amber in the panel)", () => {
    const m = device();
    expect(m.d.secondFactor()).toBe("provisional");
    expect(m.d.handle({ ...LOOSEN, pin: PIN, totp: codeAt(T0) })).toMatchObject({ ok: true });
    expect(m.logs.some((l) => l.via === "pin+totp")).toBe(true);
    m.at(T0 + 30_000);
    expect(m.d.handle({ op: "change", key: "radios.microphone", value: true, pin: PIN, totp: codeAt(T0 + 30_000) })).toMatchObject({ ok: true });
    expect(m.d.handle({ op: "read", what: "keys" })).toMatchObject({ ok: true, second_factor: "provisional", banner: PROVISIONAL_BANNER });
    expect(PROVISIONAL_BANNER).toBe("PROVISIONAL: no security key");
    const ui = readFileSync(join(process.cwd(), "appliance/shell/ui/app.js"), "utf8");
    expect(ui).toMatch(/st\.second_factor === "provisional" \? h\("div", \{ class: "note warn"/);
    // The code, as the PIN, is typed on the secure screen, never in the page (P06-026, purser-os-secure-screen.test.ts).
    expect(ui).not.toMatch(/b\.totp|b\.pin/); expect(ui).toMatch(/totp \? t\("codeStep"\)/);
  });
  it("enrolling the first key at the console switches the TOTP fallback off for good, in the hash-chained audit", () => {
    const m = device();
    const r = m.d.enrolFirstKey({ pin: PIN, code: codeAt(T0), ...local, makeKey: () => KEY });
    expect(r).toMatchObject({ ok: true, second_factor: "key" });
    expect(m.d.secondFactor()).toBe("key");
    expect(existsSync(join(m.root, "etc/credstore.encrypted/purser-settings-totp.cred"))).toBe(false);
    const audit = m.audit();
    expect(verifySettingsAudit(audit)).toEqual({ ok: true, count: 1 });
    expect(JSON.parse(audit.trim())).toMatchObject({ event: "second_factor.key_enrolled", detail: { totp_fallback: "off", mode: "pin+key" } });
    expect(audit).not.toContain(PIN);
    // From now on a code is worth nothing: loosening asks the key's touch, and the TOTP cannot be added back.
    m.at(T0 + 60_000);
    expect(m.d.handle({ ...LOOSEN, pin: PIN, totp: codeAt(T0 + 60_000) })).toMatchObject({ ok: true });
    expect(m.touches).toHaveLength(1);
    expect(m.d.enrolTotp(SECRET, codeAt(T0 + 60_000))).toMatchObject({ ok: false, code: "key_enrolled" });
    // A changed audit line is found.
    const lines = audit.trim().split("\n");
    const tampered = JSON.stringify({ ...JSON.parse(lines[0]!), detail: { mode: "pin+totp" } });
    writeFileSync(join(m.root, "x"), "");
    expect(verifySettingsAudit(`${tampered}\n${JSON.stringify({ ...JSON.parse(lines[0]!), seq: 2 })}\n`).ok).toBe(false);
  });
  it("a sealed provisional code is replaced only with the PIN and a current code of the one in force", () => {
    const m = device();
    const other = Buffer.alloc(20, 7);
    const otherCode = totp(other, Math.floor(T0 / 1000));
    expect(m.d.enrolTotp(other, otherCode)).toMatchObject({ ok: false, code: "totp_exists" });
    expect(m.d.enrolTotp(other, otherCode, { pin: "11111111", code: codeAt(T0) })).toMatchObject({ ok: false, code: "pin_wrong" });
    expect(m.d.enrolTotp(other, otherCode, { pin: PIN, code: "000000" })).toMatchObject({ ok: false });
    expect(m.ran.some((c) => c[1] === "encrypt")).toBe(false);
    expect(m.d.enrolTotp(other, otherCode, { pin: PIN, code: codeAt(T0) })).toMatchObject({ ok: true });
  });
  it("first boot's TOTP enrolment: a current code seals the secret with systemd-creds (on stdin, never a command line)", () => {
    const m = device({ provisional: false });
    expect(m.d.enrolTotp(SECRET, "123456")).toMatchObject({ ok: false });
    const r = m.d.enrolTotp(SECRET, codeAt(T0));
    expect(r).toMatchObject({ ok: true, second_factor: "provisional" });
    const seal = m.ran.find((c) => c[0] === "systemd-creds")!;
    expect(seal).toEqual(["systemd-creds", "encrypt", "--with-key=host+tpm2", "--name=purser-settings-totp", "-", join(m.root, "etc/credstore.encrypted/purser-settings-totp.cred")]);
    expect(seal.join(" ")).not.toContain(SECRET.toString("hex"));
    expect(JSON.parse(m.audit().trim())).toMatchObject({ event: "second_factor.provisional" });
  });
  it("purser-firstboot finishes without a key: it sets the provisional factor instead of stopping, and skips what is done", () => {
    const fb = readFileSync(join(process.cwd(), "appliance/mkosi.extra/usr/libexec/purser/purser-firstboot"), "utf8");
    expect(fb).toMatch(/purser-settingsd --enrol-totp \|\| die/);
    expect(fb).toMatch(/elif ask_yes "Is the operator's FIDO2 security key .* plugged in now\?"; then/);
    expect(fb).toMatch(/if \[ -s \/etc\/purser\/settings\/operator-key\.json \]; then/);
  });
});
