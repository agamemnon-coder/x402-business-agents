// P20-008 on the Workstation: at each guard pass the protections' own files are compared with the image's copy
// (/usr/etc), and the protections must run. Refusals first: a changed, re-moded, replaced or missing file, a masked or
// overridden unit, a protection that stays off (every agent pauses). And the quiet cases, so the guard is worth
// listening to: an image as it was made, the owner's own steps, a restart, an answer that is missing.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detect, emptyState, plan, guardPass, type GuardEnv, type Signals, type State } from "../appliance/shell/src/guard.js";
import { type ControlState, onlyTightens, OPEN, pause } from "../appliance/workstation/src/agentControl.js";
import { REQUIRED_UNITS } from "../appliance/workstation/src/bootHealth.js";
import { driftOf, type DriftReader, type FileFacts, filesDrift, pauseForProtection, pauseStep, protectionsOff, WATCHED } from "../appliance/workstation/src/drift.js";
import { TIGHTEN } from "../appliance/workstation/src/guardMap.js";

const at = (min: number) => new Date(Date.parse("2026-12-25T10:00:00.000Z") + min * 60_000).toISOString();
const quiet = (x: Partial<Signals> = {}, min = 0): Signals => ({ at: at(min), usb_blocked: 0, pin_failures: 0, pin_locked: false, journal_ok: true, selftest: null, fw_drops: 0, link: "", defense: [], ...x });
const facts = (s: string, mode = 0o644, uid = 0): FileFacts => ({ sha256: s.repeat(64).slice(0, 64), mode, uid });
/** A machine as the image made it, then changed: files by path, folders by name. */
function reader(changes: Record<string, FileFacts | "gone" | null> = {}, dirs: Record<string, string[]> = {}): DriftReader {
  const f = new Map<string, FileFacts | "gone" | null>();
  for (const p of WATCHED) { f.set(p, facts("a")); f.set(`/usr${p}`, facts("a")); }
  for (const [k, v] of Object.entries(changes)) f.set(k, v);
  return { file: (p) => (f.has(p) ? f.get(p)! : "gone"), names: (d) => dirs[d] ?? [] };
}
const show = (over: Record<string, string> = {}) => REQUIRED_UNITS.map((u) => `Id=${u}\nActiveState=${over[u] ?? "active"}`).join("\n\n");

describe("P20-008: a protection's file that is not as the image made it", () => {
  it("is found when its content, mode or owner changed, when it is gone, and when it was replaced", () => {
    expect(filesDrift(reader({ "/etc/sudoers.d/50-purser": facts("b") }))).toEqual(["/etc/sudoers.d/50-purser"]);
    expect(filesDrift(reader({ "/etc/usbguard/usbguard-daemon.conf": facts("a", 0o666) }))).toEqual(["/etc/usbguard/usbguard-daemon.conf"]);
    expect(filesDrift(reader({ "/etc/selinux/config": facts("a", 0o644, 1000) }))).toEqual(["/etc/selinux/config"]);
    expect(filesDrift(reader({ "/etc/audit/rules.d/99-purser-finalize.rules": "gone" }))).toEqual(["/etc/audit/rules.d/99-purser-finalize.rules"]);
  });
  it("so is a mask, a drop-in or a copy of a Purser or protection unit, also one that lasts until the restart", () => {
    const d = filesDrift(reader({}, { "/etc/systemd/system": ["purser-guard.service", "auditd.service.d", "multi-user.target.wants", "cups.service"], "/run/systemd/system": ["usbguard.service", "run-r1.service"], "/usr/etc/systemd/system": [] }));
    expect(d).toEqual(["/etc/systemd/system/auditd.service.d", "/etc/systemd/system/purser-guard.service", "/run/systemd/system/usbguard.service"]);
    // Drop-ins for every purser- unit or for every service, and the places systemd reads before the image's own /usr/lib.
    expect(filesDrift(reader({}, { "/etc/systemd/system": ["purser-.service.d", "service.d"], "/etc/systemd/system.control": ["purser-guard.service.d"], "/run/systemd/system.control": ["firewalld.service.d"], "/run/systemd/transient": ["purser-guard.timer.d"], "/usr/local/lib/systemd/system": ["purser-guard.timer"] })))
      .toEqual(["/etc/systemd/system.control/purser-guard.service.d", "/etc/systemd/system/purser-.service.d", "/etc/systemd/system/service.d", "/run/systemd/system.control/firewalld.service.d", "/run/systemd/transient/purser-guard.timer.d", "/usr/local/lib/systemd/system/purser-guard.timer"]);
    // One the image itself ships is the image's.
    expect(filesDrift(reader({}, { "/etc/systemd/system": ["gdm.service.d"], "/usr/etc/systemd/system": ["gdm.service.d"] }))).toEqual([]);
  });
  it("an image as it was made is clean; one that cannot be compared is unknown, never clean", () => {
    expect(filesDrift(reader())).toEqual([]);
    expect(filesDrift({ file: () => "gone", names: () => ["purser-guard.service"] })).toBeNull();
    expect(filesDrift(reader({ "/etc/sudoers.d/50-purser": null }))).toBeNull();
    // A file this image does not ship is not asked for.
    expect(filesDrift(reader({ "/usr/etc/dconf/profile/user": "gone", "/etc/dconf/profile/user": "gone" }))).toEqual([]);
  });
  it("watches files the image really ships, and none that the owner's own steps write", () => {
    const built = ["/etc/crypto-policies/config", "/etc/pam.d/gdm-password", "/etc/selinux/config"]; // set in the Containerfile, checked there
    for (const p of WATCHED.filter((x) => !built.includes(x))) expect(existsSync(join("appliance/workstation/rootfs", p)), p).toBe(true);
    for (const p of ["/etc/usbguard/rules.d/50-purser-enrolled.conf", "/etc/security/purser-u2f-keys", "/etc/fapolicyd/trust.d/purser-owner", "/etc/fapolicyd/rules.d/31-purser-home.rules", "/etc/purser/workstation/workstation.nft"]) expect(WATCHED as readonly string[]).not.toContain(p);
  });
});

describe("P20-008: a protection that does not run", () => {
  it("is off when its unit stopped or failed, or SELinux does not enforce; on its way up it is not", () => {
    expect(protectionsOff(show(), "1")).toEqual([]);
    expect(protectionsOff(show({ "usbguard.service": "failed", "firewalld.service": "inactive" }), "1")).toEqual(["usbguard.service", "firewalld.service"]);
    expect(protectionsOff(show({ "firewalld.service": "activating" }), "1")).toEqual([]);
    expect(protectionsOff(show(), "0")).toEqual(["SELinux"]); expect(protectionsOff(show(), null)).toEqual(["SELinux"]);
    expect(protectionsOff("", "1")).toBeNull();
  });
  it("is told at the second pass, once, and every agent pauses; back on and off again is told again", () => {
    const root = mkdtempSync(join(tmpdir(), "ws-drift-")), env: GuardEnv = { root, now: () => 0, log: () => undefined, run: () => ({ status: 0, stdout: "" }) };
    const pass = (off: string[] | null, min: number) => { const st = guardPass(env, quiet({ off }, min)); return st.findings.filter((f) => f.at === at(min)); };
    expect(pass(["usbguard.service"], 0)).toEqual([]); // a restart takes a moment
    const found = pass(["usbguard.service"], 1);
    expect(found).toMatchObject([{ kind: "protection-off", severity: "critical", summary: "not running: usbguard.service" }]);
    expect(plan(found)).toMatchObject({ auto: [{ action: "alert" }], proposals: [] });
    expect(pass(["usbguard.service"], 2)).toEqual([]);
    expect(pass(null, 3)).toEqual([]); expect(pass(["usbguard.service"], 4)).toEqual([]); // an unknown answer forgets nothing
    expect(pass([], 5)).toEqual([]); expect(pass(["usbguard.service"], 6)).toEqual([]); expect(pass(["usbguard.service"], 7)).toHaveLength(1);

    const next = pauseForProtection(found, OPEN, new Date(at(1)))!;
    expect(next.global).toMatchObject({ by: "system", reason: "a protection of this laptop stopped (not running: usbguard.service)" });
    expect(onlyTightens(OPEN, next)).toBe(true); // the gate takes it without a PIN, and only a PIN and key lift it
    const paused: ControlState = pause(OPEN, "all", "operator", "my own reason", new Date(at(0)));
    expect(pauseForProtection(found, paused, new Date(at(1)))).toBeNull();
    expect(pauseForProtection([{ kind: "config-drift", summary: "x" }], OPEN, new Date(at(1)))).toBeNull();
  });
});

describe("P20-008: the pause is owed until the gate took it", () => {
  const machine = () => {
    const dir = mkdtempSync(join(tmpdir(), "ws-pause-")), asked: ControlState[] = [];
    let control = OPEN, up = false;
    return { dir, asked, up: (v: boolean) => { up = v; }, set: (c: ControlState) => { control = c; }, step: (told: string[]) => pauseStep({ dir, told, control: () => control, ask: (s) => { asked.push(s); if (up) control = s; return Promise.resolve(up); }, now: new Date(at(1)) }) };
  };
  it("a gate that is down or does not answer is asked again at the next pass, until every agent is paused", async () => {
    const m = machine();
    expect(await m.step(["purser-gated.socket"])).toBe(false); expect(await m.step(["purser-gated.socket"])).toBe(false);
    m.up(true); expect(await m.step(["purser-gated.socket"])).toBe(true);
    expect(m.asked).toHaveLength(3); expect(m.asked[2]!.global).toMatchObject({ by: "system" });
    // Taken: never asked again for the same stop, so the owner's resume (PIN and key) stands while it is still off.
    m.set(OPEN); expect(await m.step(["purser-gated.socket"])).toBeNull(); expect(m.asked).toHaveLength(3);
    // Another protection, or this one off again after it ran, is a new reason.
    expect(await m.step(["purser-gated.socket", "SELinux"])).toBe(true); m.set(OPEN);
    expect(await m.step([])).toBeNull(); expect(await m.step(["SELinux"])).toBe(true);
  });
  it("nothing off asks nothing; the owner's own pause counts as taken; the program list's daemon is told, not paused for", async () => {
    const m = machine(); m.up(true);
    expect(await m.step([])).toBeNull(); expect(await m.step(["fapolicyd.service"])).toBeNull();
    m.set(pause(OPEN, "all", "operator", "mine", new Date(at(0)))); expect(await m.step(["SELinux"])).toBeNull();
    m.set(OPEN); expect(await m.step(["SELinux"])).toBeNull(); expect(m.asked).toEqual([]);
  });
  it("a program list whose daemon failed is told; one the owner switched off is not", () => {
    const f = (s: string) => `${show()}\n\nId=fapolicyd.service\nActiveState=${s}`;
    expect(protectionsOff(f("failed"), "1")).toEqual(["fapolicyd.service"]);
    expect(protectionsOff(f("inactive"), "1")).toEqual([]); expect(protectionsOff(f("active"), "1")).toEqual([]);
    expect(readFileSync("appliance/workstation/bin/purser-guard.ts", "utf8")).toContain("...SHOWN_UNITS]");
  });
});

describe("P20-008: told once, and shown while it lasts", () => {
  it("a file that stays changed is one finding; a second file, or the same one again later, is a new one", () => {
    const last = (drift: string[] | null): State["last"] => ({ ...emptyState().last, drift });
    expect(detect(quiet({ drift: ["/a"] }), last(null))).toMatchObject([{ kind: "config-drift", severity: "high" }]);
    expect(detect(quiet({ drift: ["/a"] }), last(["/a"]))).toEqual([]);
    expect(detect(quiet({ drift: ["/a", "/b"] }), last(["/a"]))[0]!.summary).toMatch(/^2 managed.*: \/b$/);
    expect(detect(quiet({ drift: ["/a"] }), last([]))).toHaveLength(1);
  });
  it("Status reads the guard's last pass, and says unknown when that is old, missing or something else", () => {
    const now = Date.parse(at(1)), st = { at: at(0), last: { drift: ["/etc/x"] } };
    expect(driftOf(st, now)).toEqual(["/etc/x"]);
    expect(driftOf(st, now + 60 * 60_000)).toBeNull(); expect(driftOf(null, now)).toBeNull(); expect(driftOf({ ...st, last: { drift: "all fine" } }, now)).toBeNull();
  });
  it("a pass that could not compare is unknown in Status, never the last clean answer; what was told stays told", () => {
    const root = mkdtempSync(join(tmpdir(), "ws-drift-unknown-")), env: GuardEnv = { root, now: () => 0, log: () => undefined, run: () => ({ status: 0, stdout: "" }) };
    expect(driftOf(guardPass(env, quiet({ drift: [] }, 0)), Date.parse(at(0)))).toEqual([]);
    expect(driftOf(guardPass(env, quiet({ drift: ["/etc/x"] }, 1)), Date.parse(at(1)))).toEqual(["/etc/x"]);
    expect(driftOf(guardPass(env, quiet({ drift: null }, 2)), Date.parse(at(2)))).toBeNull();
    const st = guardPass(env, quiet({ drift: ["/etc/x"] }, 3));
    expect(st.findings.filter((f) => f.kind === "config-drift")).toHaveLength(1); expect(driftOf(st, Date.parse(at(3)))).toEqual(["/etc/x"]);
  });
  it("the workstation's guard asks its own program, which only reads", () => {
    expect(TIGHTEN(["/usr/libexec/purser/purser-settingsd", "--drift"])).toEqual(["/usr/bin/node", "/usr/lib/purser/workstation/purser-integrity.mjs", "drift"]);
    const src = readFileSync("appliance/workstation/bin/purser-integrity.ts", "utf8"), part = src.slice(src.indexOf('cmd === "drift"'), src.indexOf('cmd === "fsck"'));
    expect(part).not.toMatch(/writeAtomic|writeFile|rename|spawn/); expect(part).toContain("process.exit(3)");
  });
});
