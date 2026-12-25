// Day and night on the desktop (appliance/workstation/src/dayNight.ts): the sun over the time zone's own city, the two
// times on the clock, the owner's own choice left alone until the next change, and off. gsettings is a stand-in here;
// what GNOME does with the setting is the ThinkPad's to confirm.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyDayNight, DAY_NIGHT_DEFAULT, dayNightStatus, nextChange, phaseAt, placeOf, setDayNight, type DayNightDeps, type DayNightSetting } from "../appliance/workstation/src/dayNight.js";
import { CONTROLS, planSet, SystemSet } from "../appliance/workstation/src/systemSettings.js";

const TAB = "# comment\nNL\t+5222+00454\tEurope/Amsterdam\nUS\t+404251-0740023\tAmerica/New_York\tEastern (most areas)\nNO\t+6939+01857\tEurope/Tromso\n";
const AMS = placeOf("Europe/Amsterdam", TAB)!, sun: DayNightSetting = DAY_NIGHT_DEFAULT;
const WS = "appliance/workstation/rootfs";

function machine(at: string, o: { zone?: string; fail?: boolean } = {}) {
  const files = new Map([["/usr/share/zoneinfo/zone.tab", TAB]]), sets: string[] = [];
  let scheme = "'prefer-dark'";
  const d: DayNightDeps = {
    home: "/h", zone: o.zone ?? "Europe/Amsterdam", now: Date.parse(at), readText: (p) => files.get(p) ?? null, write: (p, t) => void files.set(p, t),
    gsettings: (a) => { if (a[0] === "get") return { status: 0, stdout: `${scheme}\n` }; if (o.fail) return { status: 1, stdout: "" }; scheme = `'${a[3]}'`; sets.push(a[3]!); return { status: 0, stdout: "" }; },
  };
  return { d, sets, files, by: (h: string) => { scheme = h; } };
}

describe("the sun", () => {
  it("reads the time zone's city out of zone.tab, and nothing for a zone that names none", () => {
    expect(AMS).toMatchObject({ city: "Amsterdam", lat: 52 + 22 / 60, lon: 4 + 54 / 60 });
    expect(placeOf("America/New_York", TAB)).toMatchObject({ city: "New York", lon: -(74 + 23 / 3600) });
    expect(placeOf("UTC", TAB)).toBeNull();
    expect(placeOf("Europe/Amsterdam", null)).toBeNull();
  });
  it("is up over Amsterdam when the almanac says so, to a few minutes (24 Dec 2026: 08:48 to 16:31)", () => {
    const at = (s: string) => Date.parse(`2026-12-24T${s}+01:00`);
    const up = nextChange(sun, AMS, at("03:00"))!, down = nextChange(sun, AMS, at("12:00"))!;
    expect(Math.abs(up - at("08:48:00")) / 60_000).toBeLessThan(5);
    expect(Math.abs(down - at("16:31:00")) / 60_000).toBeLessThan(5);
    expect([phaseAt(sun, AMS, at("12:00")), phaseAt(sun, AMS, at("20:00"))]).toEqual(["day", "night"]);
  });
  it("has no next change under the midnight sun, and does not loop for one", () => expect(nextChange(sun, placeOf("Europe/Tromso", TAB), Date.parse("2026-06-21T12:00:00Z"))).toBeNull());
});

describe("the clock", () => {
  const local = (h: number) => new Date(2026, 11, 24, h, 0).getTime();
  it("goes by the two times, also when the day crosses midnight; and is what counts when the zone has no city", () => {
    const c: DayNightSetting = { mode: "clock", day: "07:00", night: "19:00" };
    expect([6, 7, 18, 19].map((h) => phaseAt(c, AMS, local(h)))).toEqual(["night", "day", "day", "night"]);
    expect([23, 1, 5].map((h) => phaseAt({ mode: "clock", day: "22:00", night: "04:00" }, null, local(h)))).toEqual(["day", "day", "night"]);
    expect(phaseAt(sun, null, local(12))).toBe("day");
  });
});

describe("applying it", () => {
  it("changes the look when day turns into night, and leaves the owner's own choice alone in between", () => {
    const m = machine("2026-12-24T11:00:00Z");
    expect(applyDayNight(m.d)).toBe("changed");
    m.by("'prefer-dark'"); // the owner wants it dark at noon
    expect(applyDayNight({ ...m.d, now: m.d.now + 3_600_000 })).toBe("kept");
    expect(dayNightStatus(m.d)).toMatchObject({ phase: "day", look: "night" });
    expect(applyDayNight({ ...m.d, now: Date.parse("2026-12-24T18:00:00Z") })).toBe("changed");
    expect(applyDayNight({ ...m.d, now: Date.parse("2026-12-25T11:00:00Z") })).toBe("changed");
    expect(m.sets).toEqual(["prefer-light", "prefer-dark", "prefer-light"]);
  });
  it("off touches nothing; on again starts from that moment", () => {
    const m = machine("2026-12-24T11:00:00Z");
    expect(setDayNight(m.d, { ...sun, mode: "off" }).ok).toBe(true);
    expect(applyDayNight(m.d)).toBe("off");
    expect(m.sets).toEqual([]);
    setDayNight(m.d, sun);
    expect(m.sets).toEqual(["prefer-light"]);
  });
  it("a refused gsettings is not written down as done, a broken setting file means the default, a wrong setting is refused", () => {
    const m = machine("2026-12-24T11:00:00Z", { fail: true });
    expect(applyDayNight(m.d)).toBe("failed");
    expect(m.files.has("/h/.local/state/purser/day-night.json")).toBe(false);
    m.files.set("/h/.config/purser/day-night.json", '{"mode":"moon"}');
    expect(dayNightStatus(m.d)).toMatchObject(sun);
    for (const bad of [{ ...sun, day: "25:00" }, { ...sun, day: "19:00" }, { ...sun, extra: 1 }, null]) expect(setDayNight(m.d, bad).ok).toBe(false);
  });
});

describe("in Settings and in the image", () => {
  it("runs one fixed command per control, and none for two equal times", () => {
    const set = (x: unknown) => planSet(SystemSet.parse(x), {}, "max");
    expect(set({ control: "display.day_night", mode: "clock", day: "06:30", night: "20:00" })).toMatchObject({ ok: true, cmd: "purser", args: ["daynight", "set", "clock", "06:30", "20:00"] });
    expect(set({ control: "display.day_night", mode: "sun", day: "07:00", night: "07:00" })).toMatchObject({ ok: false, code: "same_time" });
    expect(set({ control: "display.look", look: "night" })).toMatchObject({ ok: true, cmd: "gsettings", args: ["set", "org.gnome.desktop.interface", "color-scheme", "prefer-dark"] });
    expect(SystemSet.safeParse({ control: "display.day_night", mode: "clock", day: "06:30; reboot", night: "20:00" }).success).toBe(false);
    expect(CONTROLS.filter((c) => /day_night|look/.test(c.id)).map((c) => c.loosens)).toEqual([false, false]);
  });
  it("a user timer applies it, enabled in the image, and says how to stop it", () => {
    const t = readFileSync(`${WS}/usr/lib/systemd/user/purser-daynight.timer`, "utf8");
    expect(t).toContain("systemctl --user disable --now purser-daynight.timer");
    expect(readFileSync(`${WS}/usr/lib/systemd/user/purser-daynight.service`, "utf8")).toContain("ExecStart=/usr/bin/purser daynight apply");
    expect(readFileSync("appliance/workstation/Containerfile", "utf8")).toMatch(/systemctl --global enable [^;]*purser-daynight\.timer/);
  });
  it("the desktop has a day and a night picture, and both exist", () => {
    const d = readFileSync(`${WS}/etc/dconf/db/local.d/00-purser`, "utf8");
    for (const [key, file] of [["picture-uri", "purser-globe-day.jpg"], ["picture-uri-dark", "purser-globe-night.jpg"]] as const) {
      expect(d).toContain(`${key}='file:///usr/share/backgrounds/purser/${file}'`);
      expect(existsSync(`${WS}/usr/share/backgrounds/purser/${file}`)).toBe(true);
    }
    const xml = readFileSync(`${WS}/usr/share/backgrounds/purser/purser-globe.xml`, "utf8") + readFileSync(`${WS}/usr/share/gnome-background-properties/purser.xml`, "utf8");
    for (const f of xml.match(/\/usr\/share\/backgrounds\/purser\/[\w.-]+/g)!) expect(existsSync(`${WS}${f}`), f).toBe(true);
  });
});
