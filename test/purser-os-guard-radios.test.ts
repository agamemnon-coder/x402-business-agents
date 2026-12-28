// X-591-134: a radio turned on outside the gate. The guard compares this minute's radios (rfkill --json) with the last
// pass; one that came on with no grant from purser-gated in the ten minutes before is turned off again at once (every
// radio, rfkill block all) and raised. With the gate's grant it stands; the first pass and an unknown reading are quiet.
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";
import { collect, detect, emptyState, guardPass, plan, RADIO_GRANT, radioPass, type Signals } from "../appliance/shell/src/guard.js";

const at = "2026-12-12T10:00:00.000Z", now = Date.parse(at);
const base = (x: Partial<Signals>): Signals => ({ at, usb_blocked: 0, pin_failures: 0, pin_locked: false, journal_ok: true, selftest: null, fw_drops: 0, link: "", defense: [], ...x });
const last = (radios: string[] | null) => ({ ...emptyState().last, radios });

describe("a radio turned on outside the gate", () => {
  it("is found, and every radio goes off at once with an alert", () => {
    const f = detect(base({ radios: ["bluetooth", "wlan"] }), last(["wlan"]));
    expect(f).toMatchObject([{ kind: "radio-unblocked", severity: "high", summary: "bluetooth turned on without the owner's PIN and key" }]);
    const p = plan(f);
    expect(p.auto.map((x) => x.action).sort()).toEqual(["alert", "block_radios"]);
    expect(p.proposals).toEqual([]);
  });
  it("with the gate's grant in the ten minutes before, it stands; an older grant does not count", () => {
    expect(detect(base({ radios: ["wlan"], radio_grant_at: now - 60_000 }), last([]))).toEqual([]);
    expect(detect(base({ radios: ["wlan"], radio_grant_at: now - 11 * 60_000 }), last([])).map((x) => x.kind)).toEqual(["radio-unblocked"]);
    expect(detect(base({ radios: ["wlan"], radio_grant_at: now + 60_000 }), last([])).map((x) => x.kind)).toEqual(["radio-unblocked"]);
  });
  it("the first pass, an unknown reading and a radio turned off are quiet", () => {
    expect(detect(base({ radios: ["wlan"] }), last(null))).toEqual([]);
    expect(detect(base({ radios: null }), last([]))).toEqual([]);
    expect(detect(base({ radios: [] }), last(["wlan", "bluetooth"]))).toEqual([]);
  });
  it("collect reads rfkill and the gate's grant; a pass turns the radios off and remembers none", () => {
    const root = mkdtempSync(join(tmpdir(), "guard-radios-")), ran: string[] = [];
    mkdirSync(dirname(join(root, RADIO_GRANT)), { recursive: true });
    writeFileSync(join(root, RADIO_GRANT), JSON.stringify({ at: now - 30 * 60_000, radio: "wlan" }));
    const rfkill = JSON.stringify({ rfkilldevices: [{ id: 0, type: "wlan", device: "phy0", soft: "unblocked", hard: "unblocked" }, { id: 1, type: "bluetooth", device: "hci0", soft: "blocked", hard: "unblocked" }] });
    const env = { root, now: () => now, log: () => undefined, run: (c: string[]) => { ran.push(c.join(" ")); return c[0] === "rfkill" && c[1] === "--json" ? { status: 0, stdout: rfkill } : { status: 0, stdout: "" }; } };
    const s = collect(env);
    expect(s.radios).toEqual(["wlan"]); expect(s.radio_grant_at).toBe(now - 30 * 60_000);
    mkdirSync(join(root, "var/lib/purser/guard"), { recursive: true });
    writeFileSync(join(root, "var/lib/purser/guard/state.json"), JSON.stringify({ ...emptyState(), last: last([]) }));
    const st = guardPass(env, s);
    expect(ran).toContain("rfkill block all");
    expect(st.last.radios).toEqual([]);
    expect(JSON.parse(readFileSync(join(root, "var/lib/purser/guard/state.json"), "utf8")).findings.map((f: { kind: string }) => f.kind)).toContain("radio-unblocked");
  });
});

describe("X-591-134: at once, not at the next minute", () => {
  const RF = (on: string[]) => JSON.stringify({ rfkilldevices: ["wlan", "bluetooth"].map((type, id) => ({ id, type, soft: on.includes(type) ? "unblocked" : "blocked", hard: "unblocked" })) });
  const machine = (o: { on: string[]; last: string[] | null; grant?: number }) => {
    const root = mkdtempSync(join(tmpdir(), "guard-radio-now-")), ran: string[] = [], logged: Record<string, unknown>[] = [];
    mkdirSync(join(root, "var/lib/purser/guard"), { recursive: true });
    writeFileSync(join(root, "var/lib/purser/guard/state.json"), JSON.stringify({ ...emptyState(), at: "2026-12-12T09:00:00.000Z", last: last(o.last) }));
    if (o.grant !== undefined) { mkdirSync(dirname(join(root, RADIO_GRANT)), { recursive: true }); writeFileSync(join(root, RADIO_GRANT), JSON.stringify({ at: o.grant, radio: "wlan" })); }
    const env = { root, now: () => now, log: (e: Record<string, unknown>) => { logged.push(e); }, run: (c: string[]) => { ran.push(c.join(" ")); return { status: 0, stdout: c.join(" ") === "rfkill --json" ? RF(o.on) : "" }; } };
    return { env, ran, logged, state: () => JSON.parse(readFileSync(join(root, "var/lib/purser/guard/state.json"), "utf8")) as ReturnType<typeof emptyState> };
  };
  it("a radio nobody allowed goes off in the same moment, is told, and asks the machine for nothing else", () => {
    const m = machine({ on: ["bluetooth", "wlan"], last: ["wlan"] });
    expect(radioPass(m.env).map((f) => f.kind)).toEqual(["radio-unblocked"]);
    expect(m.ran).toEqual(["rfkill --json", "rfkill block all"]);
    expect(m.logged).toMatchObject([{ action: "alert" }, { action: "block_radios", ok: true }]);
    const st = m.state();
    expect(st.last.radios).toEqual([]);
    expect(st.findings).toHaveLength(1); expect(st.actions.map((a) => a.action)).toEqual(["alert", "block_radios"]);
    // The guard's own time stays: this check must not make a guard that stopped look alive.
    expect(st.at).toBe("2026-12-12T09:00:00.000Z");
  });
  it("the owner's own radio stands: with the gate's grant nothing is run or written", () => {
    const m = machine({ on: ["wlan"], last: [], grant: now - 2_000 });
    expect(radioPass(m.env)).toEqual([]);
    expect(m.ran).toEqual(["rfkill --json"]);
    expect(m.state().last.radios).toEqual([]);
  });
  it("a grant is for the radio the owner turned on: another one that comes on in the same minutes goes off", () => {
    const m = machine({ on: ["bluetooth", "wlan"], last: [], grant: now - 2_000 });
    expect(radioPass(m.env)).toMatchObject([{ kind: "radio-unblocked", summary: "bluetooth turned on without the owner's PIN and key" }]);
    expect(m.ran).toEqual(["rfkill --json", "rfkill block all"]);
    // Airplane mode off is a grant for all of them.
    writeFileSync(join(m.env.root, RADIO_GRANT), JSON.stringify({ at: now - 2_000, radio: "all" }));
    expect(detect(collect(m.env), last([])).filter((f) => f.kind === "radio-unblocked")).toEqual([]);
  });
  it("nothing to compare with yet, or an answer it cannot read: no radio is touched", () => {
    expect(radioPass(machine({ on: ["wlan"], last: null }).env)).toEqual([]);
    const m = machine({ on: ["wlan"], last: [] });
    expect(radioPass({ ...m.env, run: (c) => { m.ran.push(c.join(" ")); return { status: 1, stdout: "" }; } })).toEqual([]);
    expect(m.ran).toEqual(["rfkill --json"]);
  });
  it("udev starts it only when a radio came on, and the unit can do no more than the guard", () => {
    const R = join(import.meta.dirname, "../appliance/workstation/rootfs/usr/lib");
    const rule = readFileSync(join(R, "udev/rules.d/91-purser-radio-watch.rules"), "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
    expect(rule).toEqual(['ACTION=="change", SUBSYSTEM=="rfkill", ENV{RFKILL_STATE}=="1", RUN+="/usr/bin/systemctl start --no-block purser-radio-watch.service"']);
    const unit = readFileSync(join(R, "systemd/system/purser-radio-watch.service"), "utf8");
    for (const w of ["ExecStart=/usr/bin/node /usr/lib/purser/workstation/purser-guard.mjs --radios", "StartLimitIntervalSec=0", "ProtectSystem=strict", "ReadWritePaths=/var/lib/purser/guard", "PrivateNetwork=yes"]) expect(unit).toContain(w);
  });
});

describe("X-591-134: NetworkManager is not a way around the gate", () => {
  // The rule file run as polkit runs it: addRule collects, the first answer that is not NOT_HANDLED wins.
  const ask = (id: string, user: string) => {
    const rules: ((a: unknown, s: unknown) => string | null)[] = [];
    const Result = { YES: "yes", NO: "no", NOT_HANDLED: null };
    runInNewContext(readFileSync(join(import.meta.dirname, "../appliance/workstation/rootfs/usr/share/polkit-1/rules.d/52-purser-radios.rules"), "utf8"), { polkit: { addRule: (f: (a: unknown, s: unknown) => string | null) => rules.push(f), Result } });
    const subject = { user, local: true, active: true, isInGroup: (g: string) => ["purser-desktop", "wheel"].includes(g) };
    return rules.map((r) => r({ id, lookup: () => undefined }, subject)).find((x) => x !== null) ?? null;
  };
  it("no one at the seat, an administrator included, may switch a radio through it; root and every other action are as before", () => {
    for (const w of ["wifi", "wwan", "wimax"]) {
      for (const u of ["owner", "purser-gate", "gdm"]) expect(ask(`org.freedesktop.NetworkManager.enable-disable-${w}`, u)).toBe("no");
      expect(ask(`org.freedesktop.NetworkManager.enable-disable-${w}`, "root")).toBeNull();
    }
    for (const a of ["org.freedesktop.NetworkManager.network-control", "org.freedesktop.NetworkManager.enable-disable-network", "org.freedesktop.NetworkManager.settings.modify.own", "org.freedesktop.login1.reboot"]) expect(ask(a, "owner")).toBeNull();
  });
});
