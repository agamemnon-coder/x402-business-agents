// "Is this laptop safe?" (appliance/workstation/src/laptopSafe.ts): never "Yes" with an answer missing, one thing to
// do, and the way back wherever that thing could shut the owner out.
import { readdirSync, readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { KERNEL_SAMPLE, SAMPLE_VERSIONS, sampleLaptop, sampleLaptopInputs } from "../appliance/workstation/branding/sampleLaptop.js";
import { readBattery } from "../appliance/workstation/src/observe/system.js";
import { SAMPLE_SYSFS } from "../appliance/workstation/branding/sampleObserve.js";
import { SAMPLE_OUT } from "../appliance/workstation/branding/sampleSystem.js";
import { sampleUpdates } from "../appliance/workstation/branding/sampleUpdates.js";
import { sampleDevices } from "../appliance/workstation/src/devices.js";
import { biosSettings, THINK_LMI } from "../appliance/hardening/src/biosSettings.js";
import { kernelReport } from "../appliance/workstation/src/bootHealth.js";
import { cockpitView, sampleCockpitInput } from "../appliance/workstation/src/cockpit.js";
import { guardForScan, guardNow } from "../appliance/workstation/src/guardAge.js";
import { bootRows, posture } from "../appliance/workstation/src/posture.js";
import { sentinelView } from "../appliance/workstation/src/sentinel.js";
import { indicatorView, lockStatus } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/state.js";
import { diskEncrypted, laptopSafe, type LaptopExtras } from "../appliance/workstation/src/laptopSafe.js";
import type { PostureInputs } from "../appliance/workstation/src/posture.js";

const NOW = Date.parse("2026-12-24T09:00:00Z");
const good = () => sampleLaptopInputs(NOW);
const judge = (p: Partial<PostureInputs> = {}, x: Partial<LaptopExtras> = {}) => { const g = good(); return laptopSafe({ ...g.posture, ...p }, { ...g.extras, ...x }, NOW); };
const line = (r: ReturnType<typeof judge>, id: string) => r.lines.find((l) => l.id === id)!;

describe("the verdict", () => {
  it("says yes only when every line is on, and then asks nothing", () => {
    const r = judge();
    expect(r.lines.filter((l) => l.state !== "on")).toEqual([]);
    expect(r).toMatchObject({ verdict: "yes", todo: null });
    expect(r.lines.length).toBe(18);
  });
  it("each answer that does not come says 'could not read' and takes the yes away", () => {
    const g = good().posture, cases: [string, Partial<PostureInputs>, Partial<LaptopExtras>][] = [
      ["image", { updates: { ...g.updates, booted: null } }, {}], ["disk", {}, { diskEncrypted: null }], ["secure_boot", { boot: { ...g.boot, bootctl: "" } }, {}],
      ["lock", {}, { lock: { enabled: null, idleSeconds: null, delaySeconds: null } }], ["lock", {}, { lock: { enabled: true, idleSeconds: null, delaySeconds: 0 } }], ["lock", {}, { lock: { enabled: true, idleSeconds: 300, delaySeconds: null } }], ["guard", {}, { guard: null }], ["guard", {}, { guard: { at: "", findings: [] } }], ["guard", {}, { guard: { at: "2026-12-24T08:00:00Z", findings: [] } }], ["audit", { auditd: "" }, {}], ["firewall", { firewall: { ...g.firewall, zone: "\n" } }, {}], ["key", {}, { unlockKeys: null }], ["firewall", {}, { firewalld: "" }], ["firewall", { firewall: { ...g.firewall, perService: "" } }, {}],
      ["usb", { usbguard: "" }, {}], ["selinux", { selinux: "" }, {}], ["kernel", { boot: { ...g.boot, lockdown: null } }, {}], ["health", { bootHealth: { state: null, bootId: null } }, {}], ["health", { bootHealth: undefined }, {}],
      ["bios", { bootHealth: { ...g.bootHealth!, state: { ...g.bootHealth!.state!, firmware: null } } }, {}], ["files", { integrity: null }, {}], ["seal", { seal: null }, {}], ["seal", { seal: { state: "odd", changed: [] } }, {}], ["vault", { vault: null }, {}], ["updates", { updates: { ...g.updates, lastCheck: "never" } }, {}], ["updates", { updates: { ...g.updates, timer: "" } }, {}],
    ];
    for (const [id, p, x] of cases) {
      const r = judge(p, x), l = line(r, id);
      expect(l.state, id).toBe("unread");
      expect(l.says, id).toMatch(/^could not read/);
      expect(r.verdict, id).toBe("unsure");
      expect(r.title, id).toMatch(/^Not sure/);
      expect(r.todo, id).not.toBeNull();
    }
  });
  it("nothing answered at all: not sure, and no line is on", () => {
    const r = laptopSafe({ uptime: null, firewall: { state: "", zone: "", perService: "" }, boot: { bootctl: "", lockdown: null, cmdline: "" }, updates: { booted: null, staged: null, timer: "", lastCheck: "never", available: null }, vault: null, usbguard: "", auditd: "", selinux: "", integrity: null, seal: null, unlockKeys: 0 }, { firewalld: "", diskEncrypted: null, lock: { enabled: null, idleSeconds: null, delaySeconds: null }, unlockKeys: null, guard: null }, NOW);
    expect(r.counts).toEqual({ on: 0, look: 0, off: 0, unread: 18 });
    expect(r.verdict).toBe("unsure");
  });
  it("a protection that is off makes it 'Not safe yet', whatever else holds", () => {
    const g = good().posture, cases: [string, Partial<PostureInputs>, Partial<LaptopExtras>][] = [
      ["image", { updates: { ...g.updates, booted: { version: "45.1", signed: false } } }, {}], ["disk", {}, { diskEncrypted: false }], ["secure_boot", { boot: { ...g.boot, bootctl: "  Secure Boot: disabled (setup)\n" } }, {}],
      ["lock", {}, { lock: { enabled: false, idleSeconds: 300, delaySeconds: 0 } }], ["lock", {}, { lock: { enabled: true, idleSeconds: 0, delaySeconds: 0 } }], ["firewall", {}, { firewalld: "inactive\n" }], ["usb", { usbguard: "failed\n" }, {}], ["selinux", { selinux: "Permissive\n" }, {}],
      ["kernel", { boot: { ...g.boot, lockdown: "[none] integrity confidentiality" } }, {}], ["health", { bootHealth: { ...g.bootHealth!, state: { ...g.bootHealth!.state!, healthy: false, action: "known_good_failing" } } }, {}], ["seal", { seal: { state: "changed", changed: ["7"] } }, {}],
      ["vault", { vault: { ...g.vault!, measured: false } }, {}], ["updates", { updates: { ...g.updates, timer: "inactive\n" } }, {}],
      ["audit", { auditd: "failed\n" }, {}], ["guard", {}, { guard: { at: new Date(NOW - 60_000).toISOString(), findings: [{ severity: "high" }] } }],
    ];
    for (const [id, p, x] of cases) { const r = judge(p, x); expect(line(r, id).state, id).toBe("off"); expect(r.verdict, id).toBe("no"); expect(r.todo?.id, id).toBe(id); expect(r.lines[0]!.id, id).toBe(id); }
  });
  it("one thing to do: off before to-look-at before unread, the disk before the firewall", () => {
    const r = judge({ selinux: "" }, { unlockKeys: 0, firewalld: "inactive", diskEncrypted: false });
    expect(r.todo?.id).toBe("disk");
    expect(r.lines.slice(0, 4).map((l) => l.state)).toEqual(["off", "off", "look", "unread"]);
    expect(judge({}, { unlockKeys: 0 })).toMatchObject({ verdict: "nearly", todo: { id: "key" } });
  });
  it("another boot's health answer says nothing about this one", () => {
    const g = good().posture;
    expect(line(judge({ bootHealth: { state: g.bootHealth!.state, bootId: "99999999-2222-3333-4444-555555555555" } }), "health").state).toBe("unread");
  });
});

describe("what was read, and no more", () => {
  const lmi = (admin: string | null, attrs: Record<string, string>) => biosSettings((d) => (d === `${THINK_LMI}/attributes` ? Object.keys(attrs) : admin === null ? [] : ["Admin"]), (p) => (p.endsWith("/is_enabled") ? admin : attrs[/\/attributes\/([^/]+)\//.exec(p)![1]!] ?? null));
  const all = { BootOrderLock: "Enable", SecureRollBackPrevention: "Enable", BottomCoverTamperDetected: "Enable" };
  const boot = (o: object) => { const b = good().posture.bootHealth!; return { bootHealth: { ...b, state: { ...b.state!, ...o } } }; };
  it("the BIOS: a supervisor password that was not read is never 'locked', whatever else is on", () => {
    for (const f of [lmi(null, all), lmi("", all)]) {
      const r = judge(boot({ firmware: f })), l = line(r, "bios");
      expect(l).toMatchObject({ state: "unread", says: expect.stringMatching(/^could not read: the BIOS \(supervisor password/) });
      expect(r.verdict).toBe("unsure");
      expect(f!.level).not.toBe("ok");
      expect(bootRows({ ...good().posture.bootHealth!.state!, firmware: f }, good().posture.bootHealth!.bootId)[2]).toMatchObject({ value: "Partly read", level: "off" });
    }
  });
  it("the BIOS: one attribute that gave no answer takes the yes away and is named, also beside one that is off", () => {
    const r = judge(boot({ firmware: lmi("1", { ...all, SecureRollBackPrevention: "?" }) }));
    expect(line(r, "bios")).toMatchObject({ state: "unread", says: expect.stringMatching(/BIOS rollback prevention/) });
    expect(line(judge(boot({ firmware: lmi("1", { BootOrderLock: "Disable", SecureRollBackPrevention: "?" }) })), "bios").says).toMatch(/BIOS rollback prevention.*off: boot order lock/i);
    expect(line(judge(boot({ firmware: { level: "ok", rows: [], summary: "9 of 9 settings" } })), "bios").state).toBe("unread");
  });
  it("the BIOS: a setting this model does not offer stays out of the verdict and is named in the line", () => {
    const l = line(judge(boot({ firmware: lmi("1", { BootOrderLock: "Enable", SecureRollBackPrevention: "Enable" }) })), "bios");
    expect(l).toMatchObject({ state: "on", says: expect.stringMatching(/not offered by this BIOS: bottom cover tamper switch/) });
    expect(line(judge(boot({ firmware: lmi("0", all) })), "bios").state).toBe("off");
    expect(line(judge(boot({ firmware: lmi("1", { ...all, BootOrderLock: "Disable" }) })), "bios").state).toBe("look");
  });
  it("the kernel's hardening: weakened is off, partly checked is a look, not read or of another start is not known", () => {
    const k = (o: object) => kernelReport({ ...KERNEL_SAMPLE, ...o });
    expect(line(judge(), "hardening")).toMatchObject({ state: "on", says: expect.stringMatching(/IOMMU on/) });
    for (const o of [{ iommu: 0 }, { loaded: new Set([KERNEL_SAMPLE.blocked[0]!]) }]) { const r = judge(boot({ kernel: k(o) })); expect(line(r, "hardening").state).toBe("off"); expect(r.verdict).toBe("no"); }
    expect(judge(boot({ kernel: k({ iommu: null }) }))).toMatchObject({ verdict: "nearly" });
    expect(line(judge(boot({ kernel: null })), "hardening").state).toBe("unread");
    expect(judge(boot({ kernel: null })).verdict).toBe("unsure");
    expect(line(judge({ bootHealth: { ...good().posture.bootHealth!, bootId: "99999999-2222-3333-4444-555555555555" } }), "hardening").state).toBe("unread");
  });
  it("the guard's findings are on the page: high is off, anything smaller a look, an old pass is not an answer", () => {
    const at = new Date(NOW - 60_000).toISOString(), g = (...s: string[]) => judge({}, { guard: { at, findings: s.map((severity) => ({ severity })) } });
    expect(line(g(), "guard").state).toBe("on");
    expect(line(g("medium"), "guard")).toMatchObject({ state: "look", says: "1 open finding", open: { app: "security", sub: "guard" } });
    expect(line(g("low", "critical"), "guard")).toMatchObject({ state: "off", says: "2 open findings" });
    expect(line(g("made-up"), "guard").state).toBe("off");
  });
  it("the lock: the delay counts, and the lid is not claimed (nothing here reads it)", () => {
    const l = (o: object) => line(judge({}, { lock: { enabled: true, idleSeconds: 600, delaySeconds: 0, ...o } }), "lock");
    expect(l({})).toMatchObject({ state: "on", says: "after 10 minutes without use" });
    expect(l({ delaySeconds: 1800 })).toMatchObject({ state: "look", says: "after 40 minutes without use" });
    for (const x of judge().lines) expect(x.says).not.toMatch(/\blid\b/);
  });
  it("the firewall: only Purser's own zone is 'nothing comes in'; another one is named", () => {
    const f = (zone: string) => line(judge({ firewall: { ...good().posture.firewall, zone } }), "firewall");
    expect(f("purser\n")).toMatchObject({ state: "on" });
    expect(f("trusted\n")).toMatchObject({ state: "look", says: expect.stringMatching(/zone is trusted, not purser/) });
    expect(f("trusted\n").says).not.toMatch(/nothing comes in/);
  });
  it("the key is the one of who is signed in: live.ts counts this user's keys, never everybody's", () => {
    const live = readFileSync("appliance/workstation/src/live.ts", "utf8");
    expect(live).toContain("signinKeys(");
    expect(live).not.toContain("countUnlockKeys");
    expect(line(judge({}, { unlockKeys: 1 }), "key").says).toBe("you have 1 key set up");
  });
});

/** A page small enough to hold what safe.js and cockpit.js draw: tags, attributes, text. No browser. */
class El {
  kids: (El | string)[] = []; attrs: Record<string, string> = {}; style = {}; parent: El | null = null; isConnected = true;
  constructor(readonly tag: string) {}
  set textContent(t: string) { this.kids = t ? [t] : []; }
  get textContent(): string { return this.kids.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  get firstChild(): El | string | null { return this.kids[0] ?? null; } get lastChild(): El | string | null { return this.kids.at(-1) ?? null; }
  appendChild(c: El) { c.parent = this; this.kids.push(c); return c; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; } removeAttribute(k: string) { delete this.attrs[k]; }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((c) => c !== this); }
  all(cls: string): El[] { return this.kids.flatMap((c) => (typeof c === "string" ? [] : [...((c.attrs.cls ?? "").split(" ").includes(cls) ? [c] : []), ...c.all(cls)])); }
}
const h = (tag: string, a?: Record<string, string> | null, ...kids: unknown[]): El => {
  const e = new El(tag); for (const [k, v] of Object.entries(a ?? {})) if (k === "text") e.textContent = v; else e.attrs[k] = v;
  for (const c of (kids as unknown[]).flat(3)) if (c instanceof El) e.appendChild(c); else if (typeof c === "string") e.kids.push(c);
  return e;
};
const w: Record<string, unknown> = {}; for (const f of ["safe.js", "cockpit.js"]) runInNewContext(readFileSync(`appliance/workstation/ui/${f}`, "utf8"), { window: w, document: {}, setTimeout, setInterval: () => 0 });
type Words = (u: unknown) => { text: string; level: string };
type Ui = { mount: (box: El, k: unknown) => void; updateWords: Words; guardWords: Words; waitingWords: Words; post: (el: El, r: unknown, sample: boolean) => void };
const safe = w.PurserSafe as Ui;
describe("how many payments wait, in words (X-591-069)", () => {
  it("a count that was not read is never green and never a number; none waiting is", () => {
    for (const n of [null, undefined, "3", NaN]) expect({ ...safe.waitingWords(n) }).toEqual({ text: "not read", level: "off" });
    expect({ ...safe.waitingWords(0) }).toEqual({ text: "0", level: "ok" });
    expect({ ...safe.waitingWords(2) }).toEqual({ text: "2", level: "info" });
  });
  it("the status line and the command centre both use them", () => {
    const js = readFileSync("appliance/workstation/ui/desk.js", "utf8");
    expect(js.match(/PurserSafe\.waitingWords\(d\.approvals\.waiting\)/g)).toHaveLength(2);
    expect(js).not.toMatch(/d\.approvals\.waiting \+ " waiting"\)/);
  });
});
describe("this laptop's last proof on the page (X-591-053)", () => {
  it("a page left open asks again when the proof's time is over, and draws the new answer in its place", () => {
    const later: (() => void)[] = [], waits: number[] = [], win: Record<string, unknown> = {};
    runInNewContext(readFileSync("appliance/workstation/ui/safe.js", "utf8"), { window: win, document: {}, Date, setTimeout: (f: () => void, ms: number) => { later.push(f); waits.push(ms); }, setInterval: () => 0 });
    const at = new Date().toISOString(), until = new Date(Date.now() + 600_000).toISOString(), box = new El("div");
    const views = [{ state: "proved", level: "ok", title: "Proved unchanged", line: "good", at, until }, { state: "old", level: "warn", title: "The last proof is too old", line: "old", at, until }];
    (win.PurserSafe as Ui).mount(box, { h, ui: () => h("button"), can: () => false, sample: false, call: (id: string, _b: unknown, done: (r: unknown) => void) => { if (id === "attestation.read") done({ ok: true, data: views.shift() }); } });
    expect(box.all("sf-proof")[0]!.textContent).toContain("Proved unchanged");
    expect(waits).toHaveLength(1); expect(waits[0]).toBeGreaterThan(590_000); expect(waits[0]).toBeLessThan(610_000);
    later[0]!();
    const proof = box.all("sf-proof")[0]!;
    expect(proof.attrs["data-proof"]).toBe("old");
    expect(proof.textContent).toContain("too old"); expect(proof.textContent).not.toContain("Proved unchanged");
    expect(waits).toHaveLength(1);
  });
});
describe("the pictures: one battery, one clock, one set of sample figures", () => {
  const ui = (f: string) => readFileSync(`appliance/workstation/ui/${f}`, "utf8");
  it("Devices has one battery block; the draw is drawn only with enough points", () => {
    expect(ui("devices.js")).not.toMatch(/dv-ring|dv-meter|card\("Battery"/);
    expect(ui("devices.js")).toMatch(/watts\.length >= POINTS \? spark : null/);
  });
  it("times are 24-hour everywhere: no field and no text that follows the browser's language", () => {
    for (const f of readdirSync("appliance/workstation/ui").filter((x) => x.endsWith(".js"))) expect(ui(f), f).not.toMatch(/type: "time"|toLocale(Time)?String\(\[\]|toLocaleTimeString\(\)/);
  });
  it("the battery, the versions and the keys are the same on every sample page", async () => {
    const d = sampleDevices(NOW).words.power, up = sampleUpdates().view();
    expect(d.title).toBe("On battery, 79%");
    expect(SAMPLE_OUT.upower).toMatch(/percentage: +79%/);
    expect(readBattery(SAMPLE_SYSFS)).toMatchObject({ percent: 79, power_w: 6.4 });
    if (!up.ok) throw new Error("no sample");
    expect(up.data.power.why).toMatch(/79%/);
    expect([up.data.booted.version, up.data.staged!.version, up.data.rollback!.version]).toEqual([SAMPLE_VERSIONS.booted, SAMPLE_VERSIONS.staged, SAMPLE_VERSIONS.rollback]);
    expect(line(sampleLaptop(NOW), "updates").says).toBe(`${SAMPLE_VERSIONS.staged} is ready for the next restart`);
  });
});

describe("the file line judges both parts: AIDE's daily check and ostree's weekly one", () => {
  const ig = good().posture.integrity!, day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
  const files = (o: Partial<typeof ig.ostree>, x: Partial<typeof ig> = {}) => { const integrity = { ...ig, ...x, ostree: { ...ig.ostree, ...o } }; return { r: judge({ integrity }), row: posture({ ...good().posture, integrity }, NOW).rows.find((q) => q.id === "integrity")! }; };
  it("not run yet: could not read, never Yes, and the Status row is not green either", () => {
    for (const o of [{ at: null, ok: null, detail: "not run" }, { at: day(1), ok: null }, { at: null, ok: true }, { at: "2027-01-09T00:00:00Z", ok: true }]) {
      const { r, row } = files(o);
      expect(line(r, "files"), JSON.stringify(o)).toMatchObject({ state: "unread", says: expect.stringMatching(/^could not read: the check of the system's own files has not run yet \(it runs weekly\)/) });
      expect(line(r, "files").says).toContain("settings were checked on 2026-12-24");
      expect(r).toMatchObject({ verdict: "unsure", title: expect.stringMatching(/^Not sure/) });
      expect(row).toMatchObject({ value: "Partly checked", level: "off" });
    }
  });
  it("older than two weeks: a look, with that date; also when the daily check is fresh", () => {
    const { r, row } = files({ at: day(60) });
    expect(line(r, "files")).toMatchObject({ state: "look", says: expect.stringContaining("the system's own files were last checked on 2026-10-25") });
    expect(r.verdict).toBe("nearly");
    expect(row).toMatchObject({ value: "Partly checked", level: "warn" });
    expect(line(files({}, { at: day(9) }).r, "files")).toMatchObject({ state: "look", says: expect.stringContaining("2026-12-15") });
  });
  it("good: on, with both dates; and a failed one is wrong, in words that name it", () => {
    const { r, row } = files({ at: day(5) });
    expect(line(r, "files")).toMatchObject({ state: "on", says: expect.stringMatching(/2026-12-24.*2026-12-19/) });
    expect(row).toMatchObject({ value: "No change", level: "ok" });
    const bad = files({ at: day(1), ok: false, detail: "corrupted" }, { state: "changed" });
    expect(line(bad.r, "files")).toMatchObject({ state: "off", says: expect.stringMatching(/the system's own files are not as they were delivered/) });
    expect(line(bad.r, "files").says).not.toMatch(/^0 files/);
    expect(line(files({ at: day(1), ok: false }).r, "files").state).toBe("off");
  });
});

describe("the guard's answer has an age, the same one everywhere", () => {
  const at = (min: number) => new Date(NOW - min * 60_000).toISOString(), days3 = at(3 * 24 * 60);
  const state = (guard: unknown) => ({ at: new Date(NOW).toISOString(), guard: guardNow(guard, NOW), vault: { state: "ready", pending: 0 }, n1: "authenticated", approvals: { waiting: 0 }, update: { state: "current", due: false, version: null }, keys: { rotation_due: false } });
  it("a pass of three days ago, one without a date and none at all are 'not checked': bar, lock screen, top bar, Cockpit, safe page", () => {
    for (const g of [{ at: days3, findings: [] }, { findings: [] }, { at: "", findings: [] }, { at: at(-60), findings: [] }, null, "x"]) {
      const st = state(g), k = JSON.stringify(g);
      expect(st.guard.state, k).toBe("unknown");
      expect(safe.guardWords(st.guard), k).toEqual({ text: "not checked", level: "off" });
      expect(lockStatus(st, NOW).items[0], k).toMatchObject({ value: "Not checked", level: "off" });
      const v = indicatorView(st, NOW);
      expect(v.rows[0], k).toMatchObject({ value: "Not checked", level: "off" });
      expect(v.level, k).toBe("unknown");
      const tile = cockpitView({ ...sampleCockpitInput(new Date(NOW)), sample: false, guard: { raw: g, why: null } }).tiles.find((t) => t.id === "guard")!;
      expect(tile.state, k).toBe("not_read"); expect(tile.brief, k).not.toMatch(/no open incident/);
      expect(line(judge({}, { guard: g as LaptopExtras["guard"] }), "guard").state, k).toBe("unread");
      expect(sentinelView({ guard: g, lockdown: { on: false, history: [] } as never, redteam: [], now: NOW }).guard.stale, k).toBe(true);
    }
  });
  it("a fresh pass holds; the limit is one number for all of them", () => {
    expect(guardNow({ at: at(1), findings: [] }, NOW)).toMatchObject({ state: "ok", incidents: 0, proposals: 0 });
    expect(guardNow({ at: at(4), findings: [], proposals: [{}] }, NOW)).toMatchObject({ state: "ok", proposals: 1 });
    expect(guardNow({ at: at(6), findings: [] }, NOW).state).toBe("unknown");
    expect(line(judge({}, { guard: { at: at(6), findings: [] } }), "guard").state).toBe("unread");
    expect(safe.guardWords({ state: "ok" })).toEqual({ text: "holds", level: "ok" });
  });
  it("an open finding stays open when the guard goes silent: stopping the guard never quiets it", () => {
    const g = { at: days3, findings: [{ severity: "high" }] };
    expect(guardNow(g, NOW)).toMatchObject({ state: "incident", incidents: 1 });
    expect(lockStatus(state(g), NOW).items[0]).toMatchObject({ value: "Needs attention", level: "bad" });
    expect(line(judge({}, { guard: g }), "guard")).toMatchObject({ state: "off", says: expect.stringMatching(/^1 open finding; its last pass was at 2026-12-21 09:00 UTC/) });
    expect(safe.guardWords(guardNow(g, NOW))).toEqual({ text: "1 open incident", level: "bad" });
  });
  it("live.ts and the scan ask the shared function, and the scan of a silent guard says it could not be read", async () => {
    const live = readFileSync("appliance/workstation/src/live.ts", "utf8");
    expect(live).toContain("guard: guardNow(");
    expect(live).not.toMatch(/state: \(g\.findings/);
    expect(live).toContain("guard: async () => guardForScan(");
    expect(guardForScan({ at: days3, findings: [] }, NOW)).toMatchObject({ findings: [], unread: expect.stringMatching(/2026-12-21 09:00 UTC/) });
    expect(guardForScan({ at: at(1), findings: [{ kind: "usb-burst", severity: "high" }] }, NOW)).toEqual({ findings: [{ kind: "usb-burst", severity: "high" }], unread: null });
  });
});

describe("the opening screen says the safe page's own answer, never one of its own", () => {
  const post = (r: unknown, sample = false) => { const el = new El("span"); safe.post(el, r, sample); return { text: el.textContent, level: el.attrs["data-verdict"], cls: (el as unknown as { className: string }).className }; };
  it("the disk off, Secure Boot off: not safe yet, in the page's words; no answer is not sure", () => {
    const g = good().posture, r = judge({ boot: { ...g.boot, bootctl: "  Secure Boot: disabled (setup)\n" } }, { diskEncrypted: false });
    expect(post({ ok: true, data: r })).toEqual({ text: r.title, level: "no", cls: "cc-post bad" });
    expect(r.title).toBe("Not safe yet. 2 things are off or wrong.");
    expect(post({ ok: true, data: judge({ auditd: "" }) })).toMatchObject({ text: "Not sure. 1 answer could not be read.", cls: "cc-post warn" });
    expect(post({ ok: true, data: judge({}, { unlockKeys: 0 }) })).toMatchObject({ level: "nearly", cls: "cc-post warn" });
    expect(post({ ok: true, data: judge() })).toEqual({ text: "Yes. Everything this screen checks is on.", level: "yes", cls: "cc-post ok" });
    for (const none of [null, { ok: false }, { ok: true, data: { lines: [] } }]) expect(post(none)).toEqual({ text: "Not sure. This laptop did not answer.", level: "unsure", cls: "cc-post warn" });
    expect(post({ ok: true, data: judge() }, true).cls).toBe("cc-post"); // sample data is never green
  });
  it("desk.js claims nothing itself", () => {
    const desk = readFileSync("appliance/workstation/ui/desk.js", "utf8");
    expect(desk).not.toMatch(/PROTECTIONS HOLD|guard\.state ===? "ok"|guard\.state !==? "ok"/);
    // The paper look drops the first look's colours; the opening screen then needs its own ground, clock and answer colours.
    const paper = readFileSync("appliance/workstation/ui/paper.css", "utf8");
    expect(paper).toContain(".overlay.home-on { background: var(--bg); }");
    expect(paper).toMatch(/\.cc-post\.ok \{ color: var\(--ok\); \} \.cc-post\.warn \{ color: var\(--text\); \} \.cc-post\.bad \{ color: var\(--bad\); \}/);
    expect(desk).toMatch(/peek\("laptop\.read", \{\}, function \(r\) \{ window\.PurserSafe\.post\(post, r, SAMPLE\); \}\)/);
  });
});

describe("one answer: the Cockpit's card and the safe page say the same for the same laptop", () => {
  const both = (r: unknown) => {
    const page = new El("main"), box = new El("main"), k = { h, ui: (_: string, t: string) => h("button", { text: t }), go: () => undefined, can: () => true, sample: false };
    const view = { at: new Date(NOW).toISOString(), source: "x", tiles: [], brief: { speech: "", lines: [], text: "" }, answers: { sign: { ready: 0, items: [], line: "", unreadableLine: null }, guard: { line: "" }, agents: { items: [], count: 0, line: "" }, day: [] } };
    safe.mount(page, { ...k, call: (_: string, __: unknown, done: (x: unknown) => void) => done(r) });
    (w.PurserCockpit as Ui).mount(box, { ...k, act: () => null, call: (_: string, __: unknown, done: (x: unknown) => void) => done({ ok: true, data: view }), safe: (done: (x: unknown) => void) => done(r) });
    const top = page.all("sf-top")[0]!, card = box.all("ck3-safe")[0]!;
    return { top, card, page };
  };
  const one = (p: Partial<PostureInputs> = {}, x: Partial<LaptopExtras> = {}) => ({ ok: true, data: judge(p, x) });
  it("the same title, line and verdict, whatever was read; 'Safe' is never a word of the card's own", () => {
    const g = good().posture;
    const answers: [string, unknown][] = [
      ["yes", one()], ["nearly", one({}, { unlockKeys: 0 })], ["no", one({}, { guard: { at: new Date(NOW).toISOString(), findings: [{ severity: "high" }] } })], ["unsure", one({ auditd: "" })], ["no", one({ firewall: { ...g.firewall, state: "not running" } }, { firewalld: "inactive\n" })],
      ["unsure", { ok: false, message: "no answer" }], ["unsure", null], ["unsure", { ok: true, data: { lines: [] } }],
    ];
    for (const [verdict, r] of answers) {
      const { top, card } = both(r);
      expect(card.attrs["data-verdict"]).toBe(verdict); expect(top.attrs["data-verdict"]).toBe(verdict);
      expect(card.all("ck3-word").map((x) => x.textContent)).toEqual([top.all("sf-title")[0]!.textContent]);
      expect(card.all("ck3-line")[0]!.textContent).toBe(top.all("sf-line")[0]!.textContent);
      expect(card.textContent).not.toMatch(/Checking|\bSafe\b/);
      if (verdict !== "yes") expect(card.textContent).not.toMatch(/Yes\./);
    }
  });
  it("the card's lines are the page's, with the same word; what is not on comes first", () => {
    const { card, page } = both(one({ auditd: "inactive\n" }, { unlockKeys: 0 })), rows = card.all("ck3-lines")[0]!.kids as El[];
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => r.attrs["data-state"]).slice(0, 2).sort()).toEqual(["look", "off"]);
    for (const r of rows) expect(page.all("sf-row").map((x) => x.textContent).some((t) => t.startsWith(r.all("ck3-who")[0]!.textContent) && t.endsWith(r.all("ck3-amt")[0]!.textContent))).toBe(true);
    expect(card.textContent).toContain("and 12 more, on the page");
  });
  it("the status bar's word for updates: staged is the next restart's, and nothing read is not checked", () => {
    expect(["staged", "waiting", "rolled_back", "current", "not_checked"].map((state) => safe.updateWords({ state }).text)).toEqual(["ready for the next restart", "ready to install", "the newest one was rolled back", "none waiting", "not checked"]);
    for (const u of [null, {}, { due: false }]) expect(safe.updateWords(u)).toEqual({ text: "not checked", level: "off" });
    expect(readFileSync("appliance/workstation/ui/desk.js", "utf8")).not.toMatch(/"up to date"|"current"/);
  });
});

describe("what it asks never shuts the owner out", () => {
  it("names the recovery key before Secure Boot or the BIOS, the second key before the lock, and restarts nothing", () => {
    const g = good().posture;
    expect(judge({ boot: { ...g.boot, bootctl: "Secure Boot: disabled\n" } }).todo!.text).toMatch(/recovery key at hand.*then turn Secure Boot on/);
    expect(line(judge({ bootHealth: { ...g.bootHealth!, state: { ...g.bootHealth!.state!, firmware: { ...g.bootHealth!.state!.firmware!, rows: g.bootHealth!.state!.firmware!.rows.map((x) => (x.id === "supervisor" ? { ...x, value: "NOT set", level: "bad" as const } : x)), level: "bad" as const } } } }), "bios").todo).toMatch(/recovery key and the BIOS password at hand/);
    const key = line(judge({}, { unlockKeys: 0 }), "key");
    expect(key.todo).toMatch(/both your security keys.*recovery key on paper first.*the second is the way in when the first is lost/);
    expect(key.open).toEqual({ app: "settings", sub: "yourkey" });
    const all = readFileSync("appliance/workstation/src/laptopSafe.ts", "utf8");
    expect(all).not.toMatch(/spawn|execFile|writeFile|node:child_process|systemctl", \["(re)?start/);
    expect(all).not.toMatch(/end-to-end|quantum/i);
  });
  it("a version rolled back here is not offered again: the next one comes by itself", () => {
    const g = good().posture, bad = `sha256:${"e".repeat(64)}`, rolledBack = [{ digest: bad }];
    const u = (o: object) => judge({ updates: { ...g.updates, ...o } });
    expect(line(u({ available: "45.300", digest: bad, rolledBack }), "updates")).toMatchObject({ state: "look", says: expect.stringMatching(/^45\.300 .*was rolled back/), todo: "Nothing to do: the next version comes by itself." });
    // bootc answers "No changes in" for it, because the laptop still holds it as the previous image: the same words.
    expect(line(u({ available: null, digest: null, newer: false, rolledBack, previous: { version: "45.300", image: bad } }), "updates")).toMatchObject({ state: "look", says: expect.stringMatching(/^45\.300 .*was rolled back/) });
  });
  it("an update without a version is waiting, never 'up to date'; also in the Status row", () => {
    const g = good().posture;
    for (const o of [{ digest: `sha256:${"d".repeat(64)}` }, { newer: true }]) {
      const p = { ...g, updates: { ...g.updates, available: null, ...o } };
      expect(line(judge(p), "updates"), JSON.stringify(o)).toMatchObject({ state: "look", says: "a newer version is waiting" });
      expect(posture(p, NOW).rows.find((r) => r.id === "updates")).toMatchObject({ value: "A newer version available", level: "warn" });
    }
    expect(posture({ ...g, updates: { ...g.updates, lastCheck: "never" } }, NOW).rows.find((r) => r.id === "updates")).toMatchObject({ value: "Not checked", level: "off" });
  });
});

describe("is the disk encrypted, from the kernel's own tables", () => {
  const mi = (src: string, at = "/sysroot") => `36 1 0:32 / / ro - overlay composefs ro\n40 36 0:35 / ${at} rw - btrfs ${src} rw\n`;
  it("LUKS under /sysroot is yes, a bare partition no, anything it cannot follow is not known", () => {
    expect(diskEncrypted(mi("/dev/mapper/luks-1"), [{ name: "luks-1", uuid: "CRYPT-LUKS2-abc-luks-1" }])).toBe(true);
    expect(diskEncrypted(mi("/dev/nvme0n1p3"), [])).toBe(false);
    expect(diskEncrypted(mi("/dev/mapper/vg-root"), [{ name: "vg-root", uuid: "LVM-abc" }])).toBeNull();
    expect(diskEncrypted(mi("/dev/mapper/luks-1"), [])).toBeNull();
    expect(diskEncrypted(mi("/dev/mapper/swap"), [{ name: "swap", uuid: "CRYPT-PLAIN-swap" }])).toBeNull();
    expect(diskEncrypted(null, [])).toBeNull();
    expect(diskEncrypted("rubbish", [])).toBeNull();
  });
});

describe("the page", () => {
  it("draws the answer as text, says when none came, and is reached from the Cockpit and the Security Center", () => {
    const ui = readFileSync("appliance/workstation/ui/safe.js", "utf8"), desk = readFileSync("appliance/workstation/ui/desk.js", "utf8");
    expect(ui).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/);
    expect(ui).toContain("Not sure. This laptop did not answer.");
    expect(desk).toContain('["safe", "Is it safe?"]');
    expect(readFileSync("appliance/workstation/ui/cockpit.js", "utf8")).toContain('k.go("security", "safe")');
    expect(sampleLaptop(NOW).verdict).toBe("nearly");
  });
});
