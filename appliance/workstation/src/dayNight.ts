// Day and night on the desktop: the light look by day, the dark one by night, by the sun or by two times on the clock.
// The place is the time zone's own city out of the image's zone.tab (no location service, no network, nothing asked),
// so the sun is right to a few minutes, not to the street. `purser daynight apply` runs from a user timer every ten
// minutes and changes the look only when day turns into night or back: what the owner sets by hand in between (GNOME's
// Dark Style, or Settings) stays until the next change. "off" leaves the look alone altogether. The lock screen is
// always the night one (rootfs/.../lockscreen.js). Nothing here is a guard: when a file cannot be read, the look stays.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { sunAltitude } from "../../../src/ui/globe.js";

export const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const DayNightSetting = z.strictObject({ mode: z.enum(["sun", "clock", "off"]), day: HHMM, night: HHMM }).refine((s) => s.day !== s.night, "day and night start at the same time");
export type DayNightSetting = z.infer<typeof DayNightSetting>;
export const DAY_NIGHT_DEFAULT: DayNightSetting = { mode: "sun", day: "07:00", night: "19:00" };
export type Phase = "day" | "night";
export const SCHEME: Record<Phase, string> = { day: "prefer-light", night: "prefer-dark" };
/** The middle of the sun's disc at sunrise and sunset, with the air's bending (the almanac's -0.833 degrees). */
const HORIZON = -0.833;

export interface Place { zone: string; city: string; lat: number; lon: number }
/** The city a time zone is named after, from zone.tab ("NL  +5222+00454  Europe/Amsterdam"); null for UTC and the like. */
export function placeOf(zone: string, tab: string | null): Place | null {
  for (const line of (tab ?? "").split("\n")) {
    const f = line.split("\t");
    if (line.startsWith("#") || f[2] !== zone) continue;
    const m = /^([+-])(\d{2})(\d{2})(\d{2})?([+-])(\d{3})(\d{2})(\d{2})?$/.exec(f[1] ?? "");
    if (!m) return null;
    const deg = (sign: string, d: string, min: string, s = "0") => (sign === "-" ? -1 : 1) * (Number(d) + Number(min) / 60 + Number(s) / 3600);
    return { zone, city: zone.split("/").pop()!.replaceAll("_", " "), lat: deg(m[1]!, m[2]!, m[3]!, m[4]), lon: deg(m[5]!, m[6]!, m[7]!, m[8]) };
  }
  return null;
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
function clockPhase(s: DayNightSetting, ms: number): Phase {
  const d = new Date(ms), n = d.getHours() * 60 + d.getMinutes(), a = minutes(s.day), b = minutes(s.night);
  return (a < b ? n >= a && n < b : n >= a || n < b) ? "day" : "night";
}
/** Day or night at a moment; "sun" without a place goes by the two times. */
export function phaseAt(s: DayNightSetting, place: Place | null, ms: number): Phase {
  return s.mode === "sun" && place ? (sunAltitude(place.lat, place.lon, ms) > HORIZON ? "day" : "night") : clockPhase(s, ms);
}
/** The next change, to the minute; null when there is none in two days (the far north in summer). */
export function nextChange(s: DayNightSetting, place: Place | null, ms: number): number | null {
  const now = phaseAt(s, place, ms), min = 60_000, from = Math.floor(ms / min) * min;
  for (let t = from; t <= from + 48 * 60 * min; t += 10 * min) {
    if (phaseAt(s, place, t + 10 * min) === now) continue;
    for (let u = t + min; ; u += min) if (phaseAt(s, place, u) !== now) return u;
  }
  return null;
}

export interface DayNightDeps {
  home: string; zone: string; now: number;
  readText(path: string): string | null;
  write?(path: string, text: string): void;
  /** gsettings; status 0 when it worked. */
  gsettings(args: string[]): { status: number | null; stdout: string };
}
const SETTING = (home: string) => join(home, ".config/purser/day-night.json"), APPLIED = (home: string) => join(home, ".local/state/purser/day-night.json");
const json = (raw: string | null): unknown => { try { return JSON.parse(raw ?? ""); } catch { return null; } };
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); writeFileSync(`${path}.new`, text, { mode: 0o600 }); renameSync(`${path}.new`, path); };
export function readSetting(d: DayNightDeps): DayNightSetting { const p = DayNightSetting.safeParse(json(d.readText(SETTING(d.home)))); return p.success ? p.data : DAY_NIGHT_DEFAULT; }
const KEY = ["org.gnome.desktop.interface", "color-scheme"] as const;

export const DayNightStatus = z.object({ mode: z.enum(["sun", "clock", "off"]), day: HHMM, night: HHMM, phase: z.enum(["day", "night"]), look: z.enum(["day", "night"]).nullable(), next: z.number().nullable(), city: z.string().max(60).nullable() });
export type DayNightStatus = z.infer<typeof DayNightStatus>;
export function dayNightStatus(d: DayNightDeps): DayNightStatus {
  const s = readSetting(d), place = placeOf(d.zone, d.readText("/usr/share/zoneinfo/zone.tab") ?? d.readText("/usr/share/zoneinfo/zone1970.tab"));
  const r = d.gsettings(["get", ...KEY]), scheme = r.status === 0 ? r.stdout.trim() : "";
  return { ...s, phase: phaseAt(s, place, d.now), look: scheme === "'prefer-dark'" ? "night" : /^'(default|prefer-light)'$/.test(scheme) ? "day" : null, next: s.mode === "off" ? null : nextChange(s, place, d.now), city: place?.city ?? null };
}

/** Sets the look when day has turned into night or back since the last time; `force` after the setting itself changed. */
export function applyDayNight(d: DayNightDeps, force = false): "changed" | "kept" | "off" | "failed" {
  const s = readSetting(d), write = d.write ?? put;
  // Off forgets what was applied, so that switching it on again starts from the phase of that moment.
  if (s.mode === "off") { if (d.readText(APPLIED(d.home)) !== null) write(APPLIED(d.home), "{}\n"); return "off"; }
  const st = dayNightStatus(d), last = (json(d.readText(APPLIED(d.home))) as { applied?: unknown } | null)?.applied;
  if (!force && last === st.phase) return "kept";
  if (d.gsettings(["set", ...KEY, SCHEME[st.phase]]).status !== 0) return "failed"; // not written down: tried again
  write(APPLIED(d.home), `${JSON.stringify({ applied: st.phase })}\n`);
  return "changed";
}
export function setDayNight(d: DayNightDeps, raw: unknown): { ok: boolean; message: string } {
  const p = DayNightSetting.safeParse(raw);
  if (!p.success) return { ok: false, message: "usage: purser daynight set sun|clock|off [<day hh:mm> <night hh:mm>] (two different times)" };
  (d.write ?? put)(SETTING(d.home), `${JSON.stringify(p.data)}\n`);
  return applyDayNight(d, true) === "failed" ? { ok: false, message: "saved, but gsettings did not take the look; it is tried again within ten minutes" } : { ok: true, message: p.data.mode === "off" ? "The look stays as you set it" : `Day and night by the ${p.data.mode}` };
}
export const readFileOrNull = (p: string): string | null => { try { return readFileSync(p, "utf8"); } catch { return null; } };
