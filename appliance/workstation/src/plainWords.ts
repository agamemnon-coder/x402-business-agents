// The battery and the start in plain words (Purser Devices, and Settings, Power). Pure: devices.ts reads the numbers
// from /sys/class/power_supply and systemd-analyze, this says what they mean, and a number that did not come is said as
// "could not read", never as 0. The time left is a range: it is today's draw carried forward, not a promise.
// test/purser-os-ws-plain-words.test.ts.
import type { Battery } from "./devices.js";

export interface PowerWords { title: string; line: string; health: string | null; level: "ok" | "look" | "unread" }
export const LOW = 20;

/** "about 40 minutes", "about 5 hours": rounded the way a person says it. */
export function spanWords(hours: number): string {
  if (hours < 1.5) { const m = Math.max(5, Math.round((hours * 60) / 5) * 5); return m >= 60 ? `about ${m < 75 ? "an hour" : "an hour and a half"}` : `about ${m} minutes`; }
  const h = Math.round(hours * 2) / 2;
  return `about ${Number.isInteger(h) ? h : `${Math.floor(h)} and a half`} hours`;
}
/** The time left as a range: what is in the battery at a quarter more and a quarter less than the draw now. */
function range(wh: number, watts: number): string {
  const lo = wh / (watts * 1.25), hi = wh / (watts * 0.75);
  if (hi < 1.5) return spanWords(wh / watts);
  const a = Math.max(1, Math.floor(lo)), b = Math.max(a + 1, Math.round(hi));
  return `${a} to ${b} hours`;
}

export function powerWords(p: { batteries: Battery[]; ac: boolean | null }): PowerWords {
  const b = p.batteries[0];
  if (!b) return p.ac === null ? { title: "Power: could not read", line: "This laptop did not say whether it is plugged in or has a battery.", health: null, level: "unread" } : { title: "Plugged in", line: "There is no battery to report on.", health: null, level: "ok" };
  if (!b.read) return { title: "Battery: could not read", line: p.ac ? "It is plugged in; the charge did not come." : "The charge did not come. Plug in to be sure.", health: null, level: "unread" };
  const st = b.status.toLowerCase(), limit = b.limit !== null && b.limit > 0 && b.limit < 100 ? b.limit : null;
  const health = b.wear === null ? null : `${b.wear < 15 ? "In good health" : b.wear < 35 ? "Holds less than when new" : "Worn: think of a new battery"}: it holds ${100 - b.wear}% of what it held when new${b.cycles ? `, after ${b.cycles} full charges` : ""}.`;
  const draw = b.watts !== null && b.watts >= 0.5 ? b.watts : null;
  if (st === "discharging") {
    const low = b.percent < LOW;
    return { title: low ? `Battery low: ${b.percent}%` : `On battery, ${b.percent}%`, line: `${b.nowWh !== null && draw ? `Lasts ${range(b.nowWh, draw)} at what it uses now (${draw} W).` : "How long it lasts could not be read."}${low ? " Plug in soon; updates wait until you do." : ""}`, health, level: low ? "look" : "ok" };
  }
  if (st === "charging") {
    const target = b.fullWh !== null ? (b.fullWh * (limit ?? 100)) / 100 : null, left = target !== null && b.nowWh !== null ? target - b.nowWh : null;
    return { title: `Charging, ${b.percent}%`, line: left !== null && left > 0 && draw ? `At ${limit ? `its limit of ${limit}%` : "100%"} in ${spanWords(left / draw)}.` : limit ? `It stops at ${limit}% to spare the battery.` : "How long it takes could not be read.", health, level: "ok" };
  }
  if (st === "not charging" || st === "full") return { title: `Plugged in, ${b.percent}%`, line: limit ? `It stays near ${limit}% on purpose: that spares the battery.` : st === "full" ? "The battery is full." : "It is plugged in and does not charge now.", health, level: "ok" };
  return { title: `Battery ${b.percent}%`, line: "Whether it charges could not be read.", health, level: "unread" };
}

/** The goal for the start: the part Purser OS decides, from the kernel to the sign-in screen. The BIOS is the laptop
 *  maker's part, and the time you take to type the disk's PIN falls in the initrd's part: both are shown, neither is
 *  counted against the goal. */
export const BOOT_GOAL_MS = 20_000;
export interface BootWords { title: string; line: string; goalMs: number; oursMs: number | null; met: boolean | null; slowest: { unit: string; ms: number } | null; excluded: string | null }
const s1 = (ms: number) => `${(ms / 1000).toFixed(1).replace(/\.0$/, "")} seconds`;
export function bootWords(b: { phases: { phase: string; ms: number }[]; totalMs: number | null; blame: { unit: string; ms: number }[]; graphicalMs?: number | null }): BootWords {
  const ph = (n: string) => b.phases.find((p) => p.phase === n)?.ms ?? null;
  const kernel = ph("kernel"), user = b.graphicalMs ?? ph("userspace"), slowest = b.blame[0] ?? null;
  const none = { goalMs: BOOT_GOAL_MS, oursMs: null, met: null, slowest: null, excluded: null };
  if (kernel === null || user === null) return { ...none, title: "Start time: could not read", line: "systemd has no time for this start yet. It comes when the start is finished." };
  const ours = kernel + user, met = ours <= BOOT_GOAL_MS;
  const parts = [ph("firmware") !== null ? `the BIOS ${s1(ph("firmware")! + (ph("loader") ?? 0))}` : "", ph("initrd") !== null ? `opening the disk, with your PIN, ${s1(ph("initrd")!)}` : ""].filter(Boolean);
  return {
    goalMs: BOOT_GOAL_MS, oursMs: ours, met, slowest,
    title: `Started in ${s1(ours)}`,
    line: met ? `Within the goal of ${s1(BOOT_GOAL_MS)}.` : `${s1(ours - BOOT_GOAL_MS)} over the goal of ${s1(BOOT_GOAL_MS)}.${slowest ? ` The slowest part was ${slowest.unit} (${s1(slowest.ms)}).` : ""}`,
    excluded: parts.length ? `Not counted: ${parts.join(" and ")}.` : null,
  };
}
