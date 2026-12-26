// Purser Settings for the whole machine (appliance/workstation/src/systemSettings.ts, ui/system.js): each page's reader
// parses the commands' real output with zod and refuses what does not parse; every control on a page names a registry
// action with a handler; nothing loosens the machine without the gate (a radio on, Lockdown Mode off: PIN and key), and
// a change runs only a fixed argv built from what the machine lists now. No GNOME, no D-Bus, no network: the commands
// are the sample machine's (branding/sampleSystem.ts) or fakes here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTIONS, CALL_IDS } from "../appliance/workstation/src/actions.js";
import {
  CONTROLS, PAGES, pageOf, panelArgv, parseBootcStatus, parseBtBattery, parseBtDevices, parseBtShow, parseDisplayState, parseFlatpakApps, parseFlatpakRemotes, parseFprintdList, parseGVariant,
  parseHardware, parseInputSources, parseLocalectl, parseOsRelease, parsePowerProfiles, parseSavedConnections, parseSinks, parseUpower, parseWifiScan, parseWpctlVolume, planSet, readPage,
  type Run, type SystemDeps, systemCalls, SystemSet,
} from "../appliance/workstation/src/systemSettings.js";
import { displayStateJson, SAMPLE_OUT, sampleSystem } from "../appliance/workstation/branding/sampleSystem.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";

const WS = join(__dirname, "../appliance/workstation");
const NOW = Date.parse("2026-12-20T09:41:00Z");
const RF_ON = JSON.stringify({ rfkilldevices: [{ type: "wlan", soft: "unblocked", hard: "unblocked" }, { type: "bluetooth", soft: "unblocked", hard: "unblocked" }] });
const RF_OFF = JSON.stringify({ rfkilldevices: [{ type: "wlan", soft: "blocked", hard: "unblocked" }, { type: "bluetooth", soft: "blocked", hard: "unblocked" }] });
const byId = new Map(ACTIONS.map((a) => [a.id, a]));

// ---------------------------------------------------------------------------------------------------------------
describe("each page's reader parses the real output and refuses what does not parse", () => {
  it("Wi-Fi: nmcli's terse scan (escaped colons, open networks marked) and the saved connections", () => {
    const n = parseWifiScan(SAMPLE_OUT.wifiScan)!;
    expect(n.map((x) => x.ssid)).toEqual(["Purser HQ", "Purser HQ", "Cafe Centraal", "Ziggo-5G:Home", "DIRECT-7f-HP M283"]);
    expect(n[0]).toEqual({ inUse: true, ssid: "Purser HQ", security: "WPA3", open: false, signal: 82, channel: 36 });
    expect(n[2]).toMatchObject({ open: true, security: "open" });
    for (const bad of ["*:x:WPA2:lots:1", "*:x:WPA2:80", "?:x:WPA2:80:1", "*:x:WPA2:80:1:extra"]) expect(parseWifiScan(bad), bad).toBeNull();
    // A neighbour's name that is not plain text is left out, never shown, and does not hide the rest.
    expect(parseWifiScan(" :evil\u001b[2J:WPA2:50:6\n :Home:WPA2:60:1\n")!.map((x) => x.ssid)).toEqual(["Home"]);
    const s = parseSavedConnections(SAMPLE_OUT.wifiSaved)!;
    expect(s.map((x) => [x.name, x.active])).toEqual([["Purser HQ", true], ["Phone hotspot", false]]);
    expect(parseSavedConnections("Home:not-a-uuid:802-11-wireless:yes:no")).toBeNull();
    expect(parseSavedConnections("Home:3f6a2c1e-8b0d-4c55-9a1e-2d7b9e0c4f11:802-11-wireless:maybe:no")).toBeNull();
  });
  it("Bluetooth: bluetoothctl's controller, paired devices and battery", () => {
    expect(parseBtShow(SAMPLE_OUT.btShow)).toEqual({ present: true, name: "purser-x1", powered: true, discoverable: false });
    expect(parseBtShow("No default controller available\n")).toEqual({ present: false, name: null, powered: false, discoverable: false });
    expect(parseBtShow("Waiting to connect to bluetoothd...")).toBeNull();
    expect(parseBtShow("Controller 3C:21:9C:4E:7A:10 (public)\n\tName: x\n")).toBeNull(); // no Powered line: not trusted
    expect(parseBtDevices(SAMPLE_OUT.btPaired)!.map((d) => d.name)).toEqual(["WH-1000XM5", "MX Keys Mini"]);
    expect(parseBtDevices("Device 88:c9:e8:1a:2b:3c lower\n")).toBeNull();
    expect(parseBtDevices("Something else\n")).toBeNull();
    expect(parseBtBattery(SAMPLE_OUT.btInfo)).toBe(70);
    expect(parseBtBattery("\tBattery Percentage: 0xff (255)\n")).toBeNull();
  });
  it("Display: Mutter's GetCurrentState as busctl's JSON, and gsettings values", () => {
    const d = parseDisplayState(displayStateJson("2880x1800@120.000", 1.75))!;
    expect(d.monitors).toHaveLength(1);
    expect(d.monitors[0]).toMatchObject({ connector: "eDP-1", name: "Built-in display", builtin: true, current: { id: "2880x1800@120.000", refresh: 120, vrr: false } });
    expect(d.logical[0]).toMatchObject({ scale: 1.75, connectors: ["eDP-1"] });
    expect(parseDisplayState("not json")).toBeNull();
    expect(parseDisplayState(JSON.stringify({ type: "x", data: [1, [], []] }))).toBeNull();
    const broken = JSON.parse(displayStateJson("2880x1800@120.000", 1.75)) as { data: unknown[][] }; (broken.data[2]![0] as unknown[])[2] = "1.75";
    expect(parseDisplayState(JSON.stringify(broken))).toBeNull();
    expect([parseGVariant("true"), parseGVariant("uint32 2700"), parseGVariant("1.25"), parseGVariant("'24h'"), parseGVariant("@as []"), parseGVariant(null)]).toEqual([true, 2700, 1.25, "24h", null, null]);
  });
  it("Sound: wpctl's levels and pactl's outputs", () => {
    expect(parseWpctlVolume(SAMPLE_OUT.wpOut)).toEqual({ volume: 45, muted: false });
    expect(parseWpctlVolume(SAMPLE_OUT.wpIn)).toEqual({ volume: 60, muted: true });
    for (const bad of ["Volume: loud", "Volume: 9.00", "volume 0.4", ""]) expect(parseWpctlVolume(bad), bad).toBeNull();
    expect(parseSinks(SAMPLE_OUT.sinks)!.map((s) => s.description)).toEqual(["Speakers", "WH-1000XM5"]);
    expect(parseSinks(JSON.stringify([{ name: "a; reboot", description: "x" }]))).toBeNull();
    expect(parseSinks("{}")).toBeNull();
  });
  it("Power: powerprofilesctl's profiles and UPower's battery", () => {
    expect(parsePowerProfiles(SAMPLE_OUT.profiles)).toEqual({ active: "balanced", profiles: ["performance", "balanced", "power-saver"] });
    expect(parsePowerProfiles("* turbo:\n")).toBeNull();
    expect(parsePowerProfiles("  balanced:\n")).toBeNull(); // none active: not trusted
    expect(parseUpower(SAMPLE_OUT.upower)).toEqual({ present: true, percent: 79, state: "discharging", timeLeft: "6.4 hours" });
    expect(parseUpower("percentage 79\n")).toBeNull();
    expect(parseUpower("    state:  discharging\n")).toBeNull(); // no "present": not trusted
  });
  it("Keyboard and language: localectl and the input sources", () => {
    expect(parseLocalectl(SAMPLE_OUT.localectl)).toEqual({ lang: "nl_NL.UTF-8", keymap: "us", layout: "us" });
    expect(parseLocalectl("Locale is fine")).toBeNull();
    expect(parseInputSources(SAMPLE_OUT.sources)).toEqual([{ type: "xkb", id: "us+altgr-intl" }, { type: "xkb", id: "nl" }]);
    expect(parseInputSources("@a(ss) []")).toEqual([]);
    expect(parseInputSources("[('xkb', 'us'), garbage]")).toBeNull();
    expect(parseInputSources("('xkb', 'us')")).toBeNull();
  });
  it("Users and sign-in: fprintd-list, enrolled, none enrolled, no reader", () => {
    expect(parseFprintdList(SAMPLE_OUT.fprintd)).toEqual({ reader: "Synaptics Sensors", fingers: ["right-index-finger"] });
    expect(parseFprintdList("found 1 devices\nDevice at /net/reactivated/Fprint/Device/0\nUsing device /net/reactivated/Fprint/Device/0\nUser owner has no fingers enrolled for Synaptics Sensors.\n")).toEqual({ reader: "Synaptics Sensors", fingers: [] });
    expect(parseFprintdList("No devices available\n")).toEqual({ reader: null, fingers: [] });
    expect(parseFprintdList("Fingerprints for user owner on Synaptics Sensors (press):\n - #0: sixth-finger\n")).toBeNull();
    expect(parseFprintdList("Impossible to enroll\n")).toBeNull();
  });
  it("Updates and About: bootc's status, os-release and the hardware (never the serial)", () => {
    const b = parseBootcStatus(SAMPLE_OUT.bootc)!;
    expect(b.booted).toMatchObject({ version: "45.20261203.0", signed: "ostree-remote", ref: "ghcr.io/agamemnon-coder/purser-os-workstation:stable" });
    expect(b.staged).toBeNull();
    expect(b.rollback?.version).toBe("45.20261126.0");
    expect(parseBootcStatus(SAMPLE_OUT.bootc.replace(/sha256:5f1d/, "sha256:zz1d"))).toBeNull();
    expect(parseBootcStatus("{}")).toBeNull();
    expect(parseBootcStatus("error: not booted via bootc")).toBeNull();
    expect(parseOsRelease(SAMPLE_OUT.osRelease)).toEqual({ name: "Purser OS Workstation 45", version: "45.20261203.0" });
    const reads: string[] = [];
    const hw = parseHardware((p) => { reads.push(p); return sampleSystem(() => RF_ON).readText(p); });
    expect(hw).toEqual({ vendor: "LENOVO", model: "ThinkPad X1 Carbon Gen 12 · 21KC0045MH", firmware: "N3YET62W (1.27 )", cpu: "Intel(R) Core(TM) Ultra 7 155U", memoryGb: 31 });
    expect(reads.some((p) => /serial|uuid/.test(p))).toBe(false);
  });
  it("Apps: Flatpak's remotes (verified subset) and installed apps", () => {
    expect(parseFlatpakRemotes(SAMPLE_OUT.remotes)).toEqual([{ name: "flathub", url: "https://dl.flathub.org/repo/", subset: "verified" }]);
    expect(parseFlatpakRemotes("fedora\thttp://insecure.example/\n")).toBeNull();
    expect(parseFlatpakApps(SAMPLE_OUT.apps)!.map((a) => a.id)).toEqual(["org.mozilla.Thunderbird", "org.signal.Signal", "org.libreoffice.LibreOffice"]);
    expect(parseFlatpakApps("firefox\tFirefox\t1\tflathub\n")).toBeNull();
  });
  it("every page reads on the sample machine; on a machine whose every answer is garbage, every field is 'not known'", async () => {
    const good = sampleSystem(() => RF_ON);
    const garbage: SystemDeps = { run: () => ({ status: 0, stdout: "\u0000garbage{", stderr: "" }), readText: () => null, user: "owner" };
    const failing: SystemDeps = { run: () => ({ status: 1, stdout: "", stderr: "no" }), readText: () => null, user: "owner" };
    for (const p of PAGES) {
      const r = await readPage(p, good);
      expect(r.page).toBe(p);
      const nulls = Object.entries(r).filter(([k, v]) => k !== "page" && v === null).map(([k]) => k);
      expect(nulls, p).toEqual([]);
      for (const bad of [garbage, failing]) {
        const g = await readPage(p, bad);
        expect(g.page).toBe(p);
        for (const [k, v] of Object.entries(g)) {
          if (["page", "user", "auto", "lock", "hardware", "radio", "airplane"].includes(k)) continue;
          expect(v, `${p}.${k}`).toBeNull();
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("a change is a fixed argv from what the machine lists now, and nothing loosens without the gate", () => {
  const EXAMPLE: Record<string, unknown> = {
    "wifi.connect": { control: "wifi.connect", uuid: "3f6a2c1e-8b0d-4c55-9a1e-2d7b9e0c4f11" },
    "wifi.disconnect": { control: "wifi.disconnect", uuid: "3f6a2c1e-8b0d-4c55-9a1e-2d7b9e0c4f11" },
    "wifi.forget": { control: "wifi.forget", uuid: "9b2e7d40-1c3a-4e8f-a6b5-0d9c8e7f6a51" },
    "bluetooth.connect": { control: "bluetooth.connect", mac: "D0:3A:7C:11:22:33" },
    "bluetooth.disconnect": { control: "bluetooth.disconnect", mac: "88:C9:E8:1A:2B:3C" },
    "bluetooth.remove": { control: "bluetooth.remove", mac: "D0:3A:7C:11:22:33" },
    "bluetooth.hide": { control: "bluetooth.discoverable", on: false },
    "display.apply": { control: "display.apply", connector: "eDP-1", mode: "2880x1800@60.000", scale: 2 },
    "display.night_light": { control: "display.night_light", on: false },
    "display.day_night": { control: "display.day_night", mode: "clock", day: "07:30", night: "19:00" },
    "display.look": { control: "display.look", look: "day" },
    "sound.volume": { control: "sound.volume", level: 55 },
    "sound.mute": { control: "sound.mute", muted: true },
    "sound.output": { control: "sound.output", name: "bluez_output.88_C9_E8_1A_2B_3C.1" },
    "mic.mute": { control: "mic.mute", muted: true },
    "power.profile": { control: "power.profile", profile: "power-saver" },
    "keyboard.clock": { control: "keyboard.clock", format: "12h" },
    "users.fingerprints_delete": { control: "users.fingerprints_delete" },
  };
  const LOOSENING = /\b(unblock|discoverable on|pairable on|scan on|radio (wifi|all) on|trust)\b|power on/;
  it("every control that changes through system.set has a plan, and runs one program with fixed arguments", async () => {
    const d = sampleSystem(() => RF_ON);
    const viaSet = CONTROLS.filter((c) => c.action === "call.system.set");
    expect(viaSet.map((c) => c.id).sort()).toEqual(Object.keys(EXAMPLE).sort());
    for (const c of viaSet) {
      const body = SystemSet.parse(EXAMPLE[c.id]);
      const plan = planSet(body, await readPage(pageOf(body.control), d), d.user);
      expect(plan.ok, `${c.id}: ${JSON.stringify(plan)}`).toBe(true);
      if (!plan.ok) continue;
      expect(plan.cmd).toMatch(/^(nmcli|bluetoothctl|busctl|gsettings|wpctl|pactl|powerprofilesctl|fprintd-delete|purser)$/);
      expect(`${plan.cmd} ${plan.args.join(" ")}`, c.id).not.toMatch(LOOSENING);
      expect(plan.args.join(" ")).not.toMatch(/[;&|`$]/);
    }
  });
  it("refuses a radio on, discoverable on and the microphone on, naming the gate; runs nothing", async () => {
    const ran: string[] = [];
    const base = sampleSystem(() => RF_ON), d: SystemDeps = { ...base, run: (c, a) => { ran.push(`${c} ${a.join(" ")}`); return base.run(c, a); } };
    const set = systemCalls(d, () => true)["system.set"];
    for (const b of [{ control: "radio.on", radio: "wlan" }, { control: "radio.on", radio: "all" }, { control: "bluetooth.discoverable", on: true }, { control: "mic.mute", muted: false }]) {
      ran.length = 0;
      const r = await set(b);
      expect(r, JSON.stringify(b)).toMatchObject({ ok: false, code: "gate" });
      expect(ran.filter((x) => !/^(rfkill --json|nmcli -t|bluetoothctl (show|devices|info)|wpctl get-volume|pactl (--format|get-default)|gsettings get)/.test(x)), JSON.stringify(b)).toEqual([]);
    }
    // The only way on is the gated action: radios.on and lockdown.off ask for PIN and key on the secure screen.
    expect(byId.get("call.radios.on")!.gate).toBe("pin+key");
    expect(byId.get("call.lockdown.off")!.gate).toBe("pin+key");
  });
  it("refuses a saved network or paired device while its radio is off: turn it on through the gate first", async () => {
    const off = sampleSystem(() => RF_OFF);
    const w = planSet(EXAMPLE["wifi.connect"], await readPage("wifi", off), "owner");
    expect(w).toMatchObject({ ok: false, code: "radio_off" });
    const b = planSet(EXAMPLE["bluetooth.connect"], await readPage("bluetooth", off), "owner");
    expect(b).toMatchObject({ ok: false, code: "radio_off" });
    // Taking away still works with the radio off.
    expect(planSet(EXAMPLE["wifi.forget"], await readPage("wifi", off), "owner").ok).toBe(true);
    expect(planSet(EXAMPLE["bluetooth.remove"], await readPage("bluetooth", off), "owner").ok).toBe(true);
  });
  it("refuses what the machine does not list: an unknown network, device, output, profile, mode or scale", async () => {
    const d = sampleSystem(() => RF_ON);
    const page = async (c: string) => readPage(pageOf(c as SystemSet["control"]), d);
    expect(planSet({ control: "wifi.connect", uuid: "00000000-0000-4000-8000-000000000000" }, await page("wifi.connect"), "owner")).toMatchObject({ code: "not_saved" });
    expect(planSet({ control: "wifi.connect", uuid: "1d2c3b4a-5e6f-4a7b-8c9d-0e1f2a3b4c5d" }, await page("wifi.connect"), "owner")).toMatchObject({ code: "not_saved" }); // a WireGuard profile is not Wi-Fi
    expect(planSet({ control: "bluetooth.connect", mac: "00:11:22:33:44:55" }, await page("bluetooth.connect"), "owner")).toMatchObject({ code: "not_paired" });
    expect(planSet({ control: "sound.output", name: "alsa_output.evil" }, await page("sound.output"), "owner")).toMatchObject({ code: "not_listed" });
    expect(planSet({ control: "display.apply", connector: "eDP-1", mode: "3840x2400@240.000", scale: 2 }, await page("display.apply"), "owner")).toMatchObject({ code: "not_listed" });
    expect(planSet({ control: "display.apply", connector: "eDP-1", mode: "2880x1800@120.000", scale: 3 }, await page("display.apply"), "owner")).toMatchObject({ code: "not_listed" });
    expect(planSet({ control: "display.apply", connector: "HDMI-1", mode: "2880x1800@120.000", scale: 2 }, await page("display.apply"), "owner")).toMatchObject({ code: "not_panel" });
    const noBalanced = { profiles: { active: "balanced", profiles: ["balanced", "power-saver"] } };
    expect(planSet({ control: "power.profile", profile: "performance" }, noBalanced, "owner")).toMatchObject({ code: "not_listed" });
    expect(planSet({ control: "power.profile", profile: "balanced" }, { profiles: null }, "owner")).toMatchObject({ code: "not_known" });
  });
  it("with a second screen attached, the panel's mode is left alone (GNOME's Displays panel arranges them)", () => {
    const one = JSON.parse(displayStateJson("2880x1800@120.000", 1.75)) as { data: unknown[][] };
    const mon = (one.data[1] as unknown[])[0] as unknown[];
    one.data[1] = [mon, [["DP-1", "DEL", "U2723QE", "X"], [["3840x2160@60.000", 3840, 2160, 60, 1.5, [1, 1.5, 2], { "is-current": { type: "b", data: true } }]], {}]];
    const state = parseDisplayState(JSON.stringify(one))!;
    expect(state.monitors).toHaveLength(2);
    expect(planSet({ control: "display.apply", connector: "eDP-1", mode: "2880x1800@60.000", scale: 2 }, { state }, "owner")).toMatchObject({ ok: false, code: "arrangement" });
  });
  it("refuses a malformed request before reading anything: extra keys, a path or a command in a value", async () => {
    let ran = 0;
    const d: SystemDeps = { run: () => { ran++; return { status: 0, stdout: "", stderr: "" }; }, readText: () => null, user: "owner" };
    const set = systemCalls(d, () => true)["system.set"];
    for (const b of [null, {}, { control: "shell", cmd: "id" }, { control: "wifi.connect", uuid: "x; reboot" }, { control: "sound.volume", level: 101 }, { control: "sound.volume", level: 50, extra: 1 }, { control: "bluetooth.remove", mac: "../../etc" }, { control: "sound.output", name: "$(id)" }, { control: "keyboard.clock", format: "'24h'; rm -rf /" }]) {
      expect(await set(b), JSON.stringify(b)).toMatchObject({ ok: false, code: "bad_setting" });
    }
    expect(ran).toBe(0);
  });
  it("a change answers with the page read again; a refused command says so", async () => {
    const d = sampleSystem(() => RF_ON), calls = systemCalls(d, () => true);
    const r = await calls["system.set"]({ control: "sound.volume", level: 55 });
    expect(r).toMatchObject({ ok: true, message: "Volume 55%", data: { page: "sound", output: { volume: 55, muted: false } } });
    const p = await calls["system.set"]({ control: "power.profile", profile: "power-saver" });
    expect(p).toMatchObject({ ok: true, data: { profiles: { active: "power-saver" } } });
    const a = await calls["system.set"]({ control: "display.apply", connector: "eDP-1", mode: "2880x1800@60.000", scale: 2 });
    expect(a).toMatchObject({ ok: true, data: { state: { monitors: [{ current: { id: "2880x1800@60.000" } }], logical: [{ scale: 2 }] } } });
    const refusing = systemCalls({ ...d, run: (c, args) => (c === "nmcli" && args[0] === "connection" ? { status: 4, stdout: "", stderr: "Error: Connection activation failed: Secrets were required" } : d.run(c, args)) }, () => true);
    expect(await refusing["system.set"]({ control: "wifi.connect", uuid: "3f6a2c1e-8b0d-4c55-9a1e-2d7b9e0c4f11" })).toMatchObject({ ok: false, code: "failed" });
  });
  it("GNOME's panels: only the named ones, by a fixed argv", async () => {
    expect(panelArgv({ panel: "wifi" })).toEqual({ cmd: "gnome-control-center", args: ["wifi"] });
    expect(panelArgv({ panel: "apps" })).toEqual({ cmd: "gnome-control-center", args: ["applications"] });
    expect(panelArgv({ panel: "software" })).toEqual({ cmd: "gnome-software", args: [] });
    expect(panelArgv({ panel: "all" })).toEqual({ cmd: "gnome-control-center", args: [] });
    expect(panelArgv({ panel: "wifi --exec /bin/sh" })).toBeNull();
    expect(panelArgv({ panel: "constructor" })).toBeNull();
    const opened: string[] = [];
    const calls = systemCalls(sampleSystem(() => RF_ON), (c, a) => { opened.push([c, ...a].join(" ")); return true; });
    expect(await calls["system.panel"]({ panel: "bluetooth" })).toMatchObject({ ok: true });
    expect(await calls["system.panel"]({ panel: "../../bin/sh" })).toMatchObject({ ok: false, code: "bad_panel" });
    expect(opened).toEqual(["gnome-control-center bluetooth"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("no control without a handler: the page's buttons, the table of controls and the registry agree", () => {
  const js = readFileSync(join(WS, "ui/system.js"), "utf8");
  const pairs = [...js.matchAll(/ctl\(k, "([a-z_.]+)", "([a-z_.]+)"/g)].map((m) => [m[1]!, m[2]!] as const);
  const panels = [...js.matchAll(/panel\(k, "([a-z_.]+)", "([a-z]+)"/g)].map((m) => [m[1]!, m[2]!] as const);
  it("every control on the pages is in CONTROLS with the same action, and every CONTROLS entry is on a page", () => {
    const onPage = new Map<string, string>([...pairs, ...panels.map(([id]) => [id, "call.system.panel"] as const)]);
    for (const [id, action] of pairs) expect(CONTROLS.find((c) => c.id === id)?.action, id).toBe(action);
    for (const [id, name] of panels) { expect(CONTROLS.find((c) => c.id === id)?.action, id).toBe("call.system.panel"); expect(panelArgv({ panel: name }), name).not.toBeNull(); }
    expect([...onPage.keys()].sort()).toEqual(CONTROLS.map((c) => c.id).sort());
  });
  it("every control's action is in the registry, as a call with a handler; system.* are calls", () => {
    for (const c of CONTROLS) { expect(byId.get(c.action), c.id).toBeDefined(); expect((CALL_IDS as readonly string[]).includes(c.action.slice(5)), c.id).toBe(true); }
    for (const id of ["system.read", "system.set", "system.panel"]) expect(CALL_IDS as readonly string[]).toContain(id);
    for (const [, action] of pairs) expect(js, action).toMatch(new RegExp(`k\\.call\\("${action.slice(5).replace(".", "\\.")}"`));
  });
  it("every loosening control goes through the gate (PIN and key); nothing on these pages loosens otherwise", () => {
    const loose = CONTROLS.filter((c) => c.loosens);
    expect(loose.map((c) => c.id).sort()).toEqual(["bluetooth.on", "privacy.lockdown_off", "privacy.turnstone_resume", "wifi.on"]);
    for (const c of loose) expect(byId.get(c.action)!.gate, c.id).toBe("pin+key");
    for (const id of ["call.system.read", "call.system.set", "call.system.panel"]) expect(byId.get(id)!.gate).toBe("none");
    expect(byId.get("call.system.set")!.roles).not.toContain("auditor");
    expect(byId.get("call.system.panel")!.roles).not.toContain("auditor");
    // The page never builds a request that turns a radio on, makes the machine discoverable or the microphone live.
    expect(js).not.toMatch(/control: "radio\.on"|discoverable", on: true|muted: false/);
  });
  it("the page's list of pages is the module's; it builds no markup and uses known local controls only", () => {
    const listed = [...js.matchAll(/^\s+\["([a-z]+)", "[^"]+", "[^"]+", \[/gm)].map((m) => m[1]!);
    expect(listed).toEqual([...PAGES]);
    for (const p of PAGES) { expect(js).toMatch(new RegExp(`\\n    ${p}: function \\(d, body, k`)); expect(js).toMatch(new RegExp(`\\n    ${p}: "`)); }
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    const desk = readFileSync(join(WS, "ui/desk.js"), "utf8"), known = (/var LOCAL = \{([^}]+)\}/.exec(desk)![1]!).split(",").map((x) => x.split(":")[0]!.trim());
    for (const kind of [...js.matchAll(/k\.ui\("([a-z]+)"/g)].map((m) => m[1]!)) expect(known).toContain(kind);
    expect(readFileSync(join(WS, "ui/index.html"), "utf8")).toContain('<script src="/system.js" defer></script>');
    expect(readFileSync(join(WS, "src/desk.ts"), "utf8")).toContain('"system.js"');
    expect(desk).toMatch(/sys\.has\(sub\)/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("through the sample backend: the pages answer, loosening is refused with the gate's code", () => {
  const b = sampleBackend(NOW);
  it("system.read answers every page; system.set refuses a radio on with code gate; radios.on is the gated way", async () => {
    for (const page of PAGES) expect((await b.calls["system.read"]({ page }, { role: "operator" })).ok, page).toBe(true);
    expect(await b.calls["system.set"]({ control: "radio.on", radio: "bluetooth" }, { role: "operator" })).toMatchObject({ ok: false, code: "gate" });
    await b.calls["radios.off"]({ radio: "wlan" }, { role: "operator" });
    expect(await b.calls["system.set"]({ control: "wifi.connect", uuid: "3f6a2c1e-8b0d-4c55-9a1e-2d7b9e0c4f11" }, { role: "operator" })).toMatchObject({ ok: false, code: "radio_off" });
    const w = await b.calls["system.read"]({ page: "wifi" }, { role: "operator" });
    expect(w).toMatchObject({ ok: true, data: { radio: { radio: "wlan", on: false } } });
  });
  it("pressed bare (no body), each system call answers as the registry test asks: a page, nothing changed, the overview", async () => {
    for (const id of ["system.read", "system.set", "system.panel"] as const) expect((await b.calls[id]({}, { role: "operator" })).ok, id).toBe(true);
  });
  it("the fake commands are only the sample's: an unknown one fails, it is never run", () => {
    const run: Run = sampleSystem(() => RF_ON).run;
    expect(run("rm", ["-rf", "/"]).status).toBe(1);
  });
});
