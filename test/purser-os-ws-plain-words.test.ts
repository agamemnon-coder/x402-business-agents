// The battery and the start in plain words (appliance/workstation/src/plainWords.ts): a range, never a promise; a
// number that did not come is "could not read", never 0; the boot goal is measured, and says what it does not count.
import { describe, expect, it } from "vitest";
import { parseBootTime, parsePower, sampleDevices } from "../appliance/workstation/src/devices.js";
import { BOOT_GOAL_MS, bootWords, powerWords, spanWords } from "../appliance/workstation/src/plainWords.js";

const bat = (f: Record<string, string>, ac = "0") => parsePower({ AC: { type: "Mains", online: ac }, BAT0: { type: "Battery", capacity: "72", status: "Discharging", energy_now: "36000000", energy_full: "50000000", energy_full_design: "57000000", power_now: "7200000", cycle_count: "212", charge_control_end_threshold: "80", ...f } });

describe("the battery", () => {
  it("on battery: the charge and a range of hours", () => {
    expect(powerWords(bat({}))).toMatchObject({ title: "On battery, 72%", line: "Lasts 4 to 7 hours at what it uses now (7.2 W).", level: "ok", health: "In good health: it holds 88% of what it held when new, after 212 full charges." });
  });
  it("low, charging to the limit, held at the limit", () => {
    expect(powerWords(bat({ capacity: "11", energy_now: "5500000" }))).toMatchObject({ title: "Battery low: 11%", level: "look", line: expect.stringMatching(/about 45 minutes.*Plug in soon/) });
    expect(powerWords(bat({ status: "Charging", power_now: "20000000", energy_now: "30000000" }, "1")).line).toBe("At its limit of 80% in about 30 minutes.");
    expect(powerWords(bat({ status: "Not charging", capacity: "80" }, "1"))).toMatchObject({ title: "Plugged in, 80%", line: "It stays near 80% on purpose: that spares the battery." });
  });
  it("numbers that did not come are said, never shown as 0", () => {
    expect(powerWords(bat({ capacity: "" }))).toMatchObject({ title: "Battery: could not read", level: "unread" });
    expect(powerWords(bat({ energy_now: "", power_now: "" })).line).toBe("How long it lasts could not be read.");
    expect(powerWords(bat({ status: "Unknown" })).level).toBe("unread");
    expect(powerWords(parsePower({})).title).toBe("Power: could not read");
    expect(powerWords(parsePower({ AC: { type: "Mains", online: "1" } })).title).toBe("Plugged in");
  });
  it("time as a person says it", () => { expect([0.02, 0.5, 1.1, 1.4, 2.4, 5.1].map(spanWords)).toEqual(["about 5 minutes", "about 30 minutes", "about an hour", "about an hour and a half", "about 2 and a half hours", "about 5 hours"]); });
});

describe("the start and its goal", () => {
  const T = "Startup finished in 6.1s (firmware) + 1.2s (loader) + 1.5s (kernel) + 9.4s (initrd) + 31.2s (userspace) = 49.4s\ngraphical.target reached after 12.3s in userspace.\n";
  it("counts the kernel and the way to the sign-in screen; the BIOS and the PIN are shown and not counted", () => {
    const w = bootWords({ ...parseBootTime(T), blame: [{ unit: "fwupd.service", ms: 2210 }] });
    expect(w).toMatchObject({ oursMs: 13_800, goalMs: BOOT_GOAL_MS, met: true, title: "Started in 13.8 seconds", excluded: "Not counted: the BIOS 7.3 seconds and opening the disk, with your PIN, 9.4 seconds." });
  });
  it("over the goal it names the slowest part, and a start that is not finished has no number", () => {
    const w = bootWords({ ...parseBootTime(T.replace("12.3s in", "25.5s in")), blame: [{ unit: "NetworkManager-wait-online.service", ms: 9000 }] });
    expect(w.met).toBe(false);
    expect(w.line).toBe("7 seconds over the goal of 20 seconds. The slowest part was NetworkManager-wait-online.service (9 seconds).");
    expect(bootWords({ ...parseBootTime("Bootup is not yet finished"), blame: [] })).toMatchObject({ oursMs: null, met: null, title: "Start time: could not read" });
    expect(sampleDevices(0).words.boot.met).toBe(true);
  });
});
