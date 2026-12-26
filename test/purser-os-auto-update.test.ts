// P07-015: security updates by themselves, asked of the owner once (appliance/hardening/src/autoUpdate.ts, Settings).
// Refusals first: off by default; the permission needs the PIN and the security key itself; not a security update, not
// verified, a candidate, an old check: nothing is installed; never a restart while somebody is there, on battery or
// outside the owner's hours; a version that fell back or could not be installed is not tried again. Then what it does,
// and that the image carries the keys the checks read.
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { onMains } from "../appliance/hardening/bin/purser-hardening.js";
import { autoUpdate, AutoState, EMPTY, Found, installRuns, inWindow, slotsOf, type AutoInput } from "../appliance/hardening/src/autoUpdate.js";
import { TPATHS } from "../appliance/hardening/src/tuf.js";
import { hashPin } from "../appliance/shell/src/auth.js";
import { keyOnly } from "../appliance/shell/src/provisional.js";
import { commands, defaults, PATHS, render, RESTART_HOURS, Settings } from "../appliance/shell/src/settings.js";
import { settingsd } from "../appliance/shell/src/settingsd.js";
import { checkRelease, KEYS, securityVersionOf } from "../appliance/shell/src/updates.js";
import { formatPublicKey, formatSignatureFile, generateHssKey, HSS_CONTEXTS, parsePublicKey, signAtReservedIndex } from "../src/crypto/lms/signer.js";

const A = (p: string) => join(import.meta.dirname, "..", "appliance", p);
const read = (p: string) => readFileSync(p, "utf8");
const dirs: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "purser-os-auto-")); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const OLD = "2026.12.4.1", NEW = "2026.12.25.1";
const at = (h: number) => { const d = new Date("2026-12-25T00:00:00Z"); d.setHours(h, 10, 0, 0); return d; };
const found = (o: Partial<Found["release"]> & { verified?: boolean; checked_at?: string } = {}): Found =>
  ({ verified: o.verified ?? true, checked_at: o.checked_at ?? at(1).toISOString(), release: { version: o.version ?? NEW, prerelease: o.prerelease ?? false, security_version: o.security_version === undefined ? 4 : o.security_version } });
const go = (o: Partial<AutoInput> = {}) => autoUpdate({ on: true, restartHour: 2, now: at(3), running: { version: OLD, securityVersion: 3 }, found: found(), slots: slotsOf([`purser-appliance_${OLD}.efi`]), state: EMPTY, installing: false, onMains: true, lockedLongEnough: true, ...o });
const installed = (tries = "+3"): Partial<AutoInput> => ({ slots: slotsOf([`purser-appliance_${OLD}.efi`, `purser-appliance_${NEW}${tries}.efi`]), state: { ...EMPTY, version: NEW, installs: 1 } });

describe("automatic security updates: what it refuses", () => {
  it("does nothing while it is off, which is the default", () => {
    expect(defaults().updates.auto_security).toBe(false);
    expect(render(defaults()).find((f) => f.path === PATHS.update)!.content).toMatch(/^AUTO_SECURITY=no$/m);
    expect(go({ on: false })).toMatchObject({ do: "nothing", what: "off" });
    expect(read(A("mkosi.extra/usr/lib/systemd/system-preset/10-purser.preset"))).toMatch(/^disable purser-update-auto\.timer$/m);
  });
  it.each<[string, Partial<AutoInput>, RegExp]>([
    ["not a security update", { found: found({ security_version: 3 }) }, /not a security update/],
    ["a release that does not say its security version", { found: found({ security_version: null }) }, /not a security update/],
    ["a release some check refused", { found: found({ verified: false }) }, /every check verified/],
    ["no release check at all", { found: null }, /every check verified/],
    ["a check of three days ago", { found: found({ checked_at: "2026-12-22T00:00:00Z" }) }, /too old/],
    ["a check with a date that is none", { found: found({ checked_at: "soon" }) }, /too old/],
    ["a candidate", { found: found({ prerelease: true }) }, /candidate/],
    ["an older release", { found: found({ version: "2026.11.1.1" }) }, /newest version/],
    ["on battery", { onMains: false }, /mains power/],
    ["while another install runs", { installing: true }, /being installed/],
  ])("does not install: %s", (_, o, why) => {
    const v = go(o);
    expect(v.do).toBe("nothing");
    expect(v.why).toMatch(why);
  });
  it("never restarts while somebody is there, on battery or outside the owner's hours: the update waits for the next start", () => {
    expect(go({ ...installed(), lockedLongEnough: false })).toMatchObject({ do: "nothing", what: "wait", why: expect.stringMatching(/somebody is using/) as string });
    expect(go({ ...installed(), onMains: false })).toMatchObject({ do: "nothing", what: "wait" });
    for (const h of [0, 1, 5, 12, 23]) expect(go({ ...installed(), now: at(h) })).toMatchObject({ do: "nothing", what: "wait" });
  });
  it("a version that fell back after three failed health checks is remembered and never tried again by itself", () => {
    const back = go(installed("+0-3"));
    expect(back).toMatchObject({ do: "nothing", what: "hold", state: { failed: [NEW] } });
    // Also when its slot is gone later.
    expect(go({ state: back.state })).toMatchObject({ do: "nothing", what: "hold" });
    // A newer security release is a new chance.
    expect(go({ state: back.state, found: found({ version: "2026.12.26.1", security_version: 5 }) })).toMatchObject({ do: "install", version: "2026.12.26.1", state: { installs: 1, failed: [NEW] } });
  });
  it("an install that fails is tried three times, then a person must look", () => {
    let state = EMPTY;
    for (let n = 1; n <= 3; n++) { const v = go({ state }); expect(v).toMatchObject({ do: "install", state: { installs: n } }); state = v.state; }
    expect(go({ state })).toMatchObject({ do: "nothing", what: "hold", why: expect.stringMatching(/could not be installed 3 times/) as string });
  });
  it("what purser-fetchd wrote is data: another shape is no release", () => {
    for (const bad of [null, {}, { ...found(), release: null }, { ...found(), release: { version: "1; reboot", prerelease: false, security_version: 4 } }, { ...found(), release: { version: NEW, prerelease: false, security_version: "4" } }]) expect(Found.safeParse(bad).success).toBe(false);
    expect(securityVersionOf(Buffer.from("{}"))).toBeNull();
    expect(securityVersionOf(Buffer.from("not json"))).toBeNull();
    expect(securityVersionOf(undefined)).toBeNull();
    expect(securityVersionOf(Buffer.from('{"security_version":4}'))).toBe(4);
  });
});

describe("automatic security updates: what it does", () => {
  it("installs a verified security update into the other slot, then restarts in the owner's hours when nobody is there", () => {
    expect(go()).toMatchObject({ do: "install", version: NEW, state: { version: NEW, installs: 1 } });
    expect(go(installed())).toMatchObject({ do: "restart" });
    // Running it is the end of it: on trial or kept, nothing more happens.
    expect(go({ ...installed("+2-1"), running: { version: NEW, securityVersion: 4 } })).toMatchObject({ do: "nothing", what: "none" });
    // One the operator installed by hand is not restarted into by itself.
    expect(go({ ...installed(), state: EMPTY })).toMatchObject({ do: "nothing", what: "wait" });
    expect(AutoState.safeParse(go().state).success).toBe(true);
  });
  it("an install that is under way is seen as one: systemd calls a running oneshot unit activating, not active", () => {
    // `systemctl is-active` prints one line per unit and exits 3 for "activating": the exit status alone says "not running",
    // and a long download would count as three failed tries, or be cut off by a restart.
    for (const busy of ["activating\n", "inactive\nactivating\n", "active\n", "reloading\n"]) expect(installRuns(busy), busy).toBe(true);
    for (const idle of ["", "inactive\n", "failed\n", "inactive\nfailed\n", "deactivating\n"]) expect(installRuns(idle), idle).toBe(false);
    expect(read(A("mkosi.extra/usr/lib/systemd/system/purser-update-install@.service"))).toMatch(/^Type=oneshot$/m);
    const cli = read(A("hardening/bin/purser-hardening.ts"));
    expect(cli.match(/const installing = installRuns\(run\(\["systemctl", "is-active", "purser-update-install@\*\.service"\]\)\.stdout\);/g)).toHaveLength(2);
    expect(cli).not.toMatch(/"--quiet", "purser-update-install/);
  });
  it("once the new version runs, the screen no longer says restarting or waiting; a stop stays until it is solved", () => {
    const last = (what: "restart" | "wait" | "hold") => ({ at: at(3).toISOString(), what, why: "x" });
    for (const what of ["restart", "wait"] as const) expect(go({ ...installed(""), running: { version: NEW, securityVersion: 4 }, state: { ...EMPTY, version: NEW, installs: 1, last: last(what) } }).state.last).toBeNull();
    // Installed by hand while this one waited for the charger.
    expect(go({ running: { version: NEW, securityVersion: 4 }, state: { ...EMPTY, last: last("wait") } }).state.last).toBeNull();
    // While its install runs the screen keeps saying "Installing", not "Waiting: it needs the charger".
    const busy = { ...EMPTY, version: NEW, installs: 1, last: { at: at(3).toISOString(), what: "install" as const, why: "x" } };
    expect(go({ installing: true, state: busy })).toMatchObject({ do: "nothing", what: "none", state: busy });
    // While it still waits, the same line stays, so the journal says it once.
    expect(go({ onMains: false, state: { ...EMPTY, last: last("wait") } }).state.last).toEqual(last("wait"));
    const held = { ...EMPTY, version: NEW, installs: 3, last: last("hold") };
    expect(go({ state: held, found: null }).state.last).toEqual(held.last);
  });
  it("the hours may cross midnight", () => {
    expect([22, 23, 0].every((h) => inWindow(h, 22))).toBe(true);
    expect([1, 21, 12].some((h) => inWindow(h, 22))).toBe(false);
    for (const h of RESTART_HOURS) expect(read(A("shell/ui/app.js"))).toMatch(new RegExp(`seg\\("updates\\.restart_hour", \\[[^\\]]*\\b${h}\\b`));
  });
  it("knows mains from battery, and a computer without a battery", () => {
    const d = temp();
    const supply = (n: string, o: Record<string, string>) => { mkdirSync(join(d, n), { recursive: true }); for (const [k, v] of Object.entries(o)) writeFileSync(join(d, n, k), `${v}\n`); };
    expect(onMains(d)).toBe(true);
    // A wireless mouse's own battery is not the computer's.
    supply("hidpp_battery_0", { type: "Battery", scope: "Device" });
    expect(onMains(d)).toBe(true);
    supply("BAT0", { type: "Battery" });
    expect(onMains(d)).toBe(false);
    supply("AC", { type: "Mains", online: "0" });
    expect(onMains(d)).toBe(false);
    supply("AC", { type: "Mains", online: "1" });
    expect(onMains(d)).toBe(true);
  });
});

describe("asked of the owner once", () => {
  it("on needs the PIN and the key's touch, and starts the timer; off is one click and stops it", () => {
    const root = temp(), ran: string[][] = [], PIN = "48151623";
    mkdirSync(join(root, "etc/purser/settings"), { recursive: true });
    writeFileSync(join(root, "etc/purser/settings/operator-pin"), hashPin(PIN, 1 << 10));
    writeFileSync(join(root, "etc/purser/settings/operator-key.json"), JSON.stringify({ rp_id: "purser-os.settings", credential_id: "Q3JlZGVudGlhbElkMTIzNDU2", public_key_pem: generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" }).toString(), type: "es256" }));
    let touched = 0;
    const d = settingsd({ root, run: (cmd) => { ran.push(cmd); return { status: 0, stdout: "", stderr: "" }; }, touch: () => { touched++; return { ok: true }; }, now: () => Date.now(), log: () => undefined, hostname: () => "purser-security" });
    const on = { op: "change", key: "updates.auto_security", value: true };
    expect(d.handle(on)).toMatchObject({ ok: false, code: "pin_required" });
    expect(ran).toEqual([]);
    expect(d.handle({ ...on, pin: PIN })).toMatchObject({ ok: true });
    expect(touched).toBe(1);
    expect(ran).toContainEqual(["systemctl", "enable", "--now", "purser-update-auto.timer"]);
    expect(read(join(root, PATHS.update))).toMatch(/^AUTO_SECURITY=yes\nRESTART_HOUR=2$/m);
    expect(d.handle({ op: "change", key: "updates.auto_security", value: false })).toMatchObject({ ok: true, direction: "tighten" });
    expect(touched).toBe(1);
    expect(commands("updates.auto_security", defaults())).toEqual([["systemctl", "disable", "--now", "purser-update-auto.timer"]]);
  });
  it("needs the hardware key itself: refused while the phone's code stands in for it", () => {
    expect(keyOnly({ setting: "updates.auto_security", from: false, to: true })).toBe(true);
    expect(keyOnly({ setting: "updates.auto_security", from: true, to: false })).toBe(false);
    expect(keyOnly({ setting: "updates.channel", from: "stable", to: "candidate" })).toBe(false);
  });
  it("a settings file from before this setting still reads, with it off", () => {
    const { auto_security: _a, restart_hour: _r, ...before } = defaults().updates;
    expect(Settings.parse({ ...defaults(), updates: before }).updates).toEqual(defaults().updates);
  });
  it("it only starts the verified install or a restart: the unit writes no image, and every pass is limited", () => {
    const u = read(A("hardening/mkosi.extra/usr/lib/systemd/system/purser-update-auto.service"));
    expect(u).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-hardening auto-update$/m);
    for (const l of ["PrivateNetwork=yes", "ProtectSystem=strict", "ReadWritePaths=/run/purser-hardening /var/lib/purser/update"]) expect(u).toContain(`\n${l}\n`);
    const cli = /case "auto-update": \{[\s\S]*?\n {4}\}/.exec(read(A("hardening/bin/purser-hardening.ts")))![0];
    expect([...cli.matchAll(/run\(\["systemctl", "(start|reboot|is-active)"/g)].map((m) => m[1])).toEqual(["is-active", "start", "reboot"]);
    expect(cli).toMatch(/`purser-update-install@\$\{v\.version\}\.service`/);
  });
});

describe("the keys the update checks read are in the image, in the format they are signed in", () => {
  it("the release key and the HSS key are installed where the Updates centre and the timestamp check look", () => {
    const post = read(A("mkosi.postinst.chroot"));
    expect(KEYS.slh).toBe(TPATHS.releaseKey);
    expect(post).toContain(`install -D -m 0644 "$inputs/appliance-release-key.pub" ${KEYS.slh}`);
    expect(post).toContain(`install -D -m 0644 "$inputs/appliance-hss-key.pub" ${KEYS.hss}`);
    expect(read(A("scripts/build.sh"))).toContain('cp "$release_pub" "$INPUTS_DIR/appliance-release-key.pub"');
  });
  it("the HSS check takes the signature file the owner's signing step makes, and refuses it for another file, key or context", () => {
    const k = generateHssKey(new Uint8Array(48).fill(5));
    const sums = Buffer.from("sums\n");
    const file = (context: string, message = sums) => Buffer.from(formatSignatureFile({ context, publicKey: k.publicKey, index: 0, message, signature: signAtReservedIndex(k.secret, 0, context, message) }));
    const pub = Buffer.from(parsePublicKey(formatPublicKey(k.publicKey)));
    const hss = (sig: Buffer, key = pub) => checkRelease({ SHA256SUMS: sums, "SHA256SUMS.hss.sig": sig }, { version: NEW, current: OLD, floor: "", channel: "stable", prerelease: false, keys: { slhPub: null, hssPub: key, trust: null } }).find((c) => c.id === "hss")!.ok;
    expect(hss(file(HSS_CONTEXTS.applianceImage))).toBe(true);
    expect(hss(file(HSS_CONTEXTS.applianceImage, Buffer.from("other\n")))).toBe(false);
    expect(hss(file(Object.values(HSS_CONTEXTS).find((c) => c !== HSS_CONTEXTS.applianceImage)!))).toBe(false);
    const other = Buffer.from(pub); other[other.length - 1] = other[other.length - 1]! ^ 1;
    expect(hss(file(HSS_CONTEXTS.applianceImage), other)).toBe(false);
  }, 120_000);
});
