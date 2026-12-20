// The Observability console's machine views (ROADMAP-AGENTS P4; ROADMAP P3 Developer): Purser's systemd units with
// their restarts, memory and CPU time; the machine's resources (CPU, memory, GPU, battery) and purser-desk's own; and
// `purser doctor`'s history. Read-only: `systemctl show` and files under /proc and /sys, parsed and bounded; what a
// command or file says is data, never run. Pure parsers below, so a test stands in for the machine.
import { z } from "zod";
import { type Check, type doctorView, parseShow, SYSTEM_UNITS, USER_UNITS } from "../doctor.js";
import type { Pulse } from "../pulse.js";

// ---------------------------------------------------------------------------------------------------------------
// Services

export const SHOW_PROPS = ["Id", "LoadState", "ActiveState", "SubState", "Result", "NRestarts", "ActiveEnterTimestamp", "MainPID", "MemoryCurrent", "CPUUsageNSec"] as const;
export interface ServiceRow { unit: string; scope: "system" | "user"; load: string; active: string; sub: string; result: string; restarts: number | null; since: string | null; pid: number | null; memory_mb: number | null; cpu_s: number | null; level: "ok" | "warn" | "bad" }

const num = (s: string | undefined) => { if (!s || !/^\d{1,20}$/.test(s)) return null; const n = Number(s); return Number.isSafeInteger(n) ? n : null; };
const word = (s: string | undefined) => (s ?? "").replace(/[^\w.@:+ -]/g, "").slice(0, 40);
/** systemd says "not set" with this for a 64-bit counter. */
const UNSET = "18446744073709551615";

/** One row per unit from `systemctl show -p …` output; a unit that is not there is said, not invented. */
export function serviceRows(stdout: string, units: readonly string[], scope: "system" | "user"): ServiceRow[] {
  const m = parseShow(String(stdout).slice(0, 1 << 20));
  return units.map((unit) => {
    const s = m.get(unit) ?? {};
    const load = word(s.LoadState) || "not-found", active = word(s.ActiveState) || "unknown", restarts = num(s.NRestarts);
    const oneShot = unit.endsWith(".service") && active === "inactive" && word(s.Result) === "success";
    const level: ServiceRow["level"] = load !== "loaded" || active === "failed" ? "bad" : active === "active" || oneShot ? (restarts && restarts > 2 ? "warn" : "ok") : "warn";
    const mem = s.MemoryCurrent && s.MemoryCurrent !== UNSET ? num(s.MemoryCurrent) : null, cpu = s.CPUUsageNSec && s.CPUUsageNSec !== UNSET ? num(s.CPUUsageNSec) : null, pid = num(s.MainPID);
    const since = s.ActiveEnterTimestamp && s.ActiveEnterTimestamp !== "n/a" ? word(s.ActiveEnterTimestamp) || null : null;
    return { unit, scope, load, active, sub: word(s.SubState), result: word(s.Result), restarts, since, pid: pid ? pid : null, memory_mb: mem === null ? null : Math.round(mem / 1048576), cpu_s: cpu === null ? null : Math.round(cpu / 1e7) / 100, level };
  });
}

/** Both scopes, read with `systemctl show` only (it starts, stops and writes nothing). */
export function readServices(run: (cmd: string, args: string[]) => { status: number | null; stdout: string }): ServiceRow[] {
  const p = ["-p", SHOW_PROPS.join(",")];
  const sys = run("systemctl", ["show", ...p, "--", ...SYSTEM_UNITS]), usr = run("systemctl", ["--user", "show", ...p, "--", ...USER_UNITS]);
  return [...serviceRows(sys.stdout, SYSTEM_UNITS, "system"), ...serviceRows(usr.stdout, USER_UNITS, "user")];
}

// ---------------------------------------------------------------------------------------------------------------
// Resources

export interface Gpu { card: string; vendor: string; busy_percent: number | null; vram_used_mb: number | null; vram_total_mb: number | null; freq_mhz: number | null; max_freq_mhz: number | null }
export interface Battery { name: string; percent: number | null; status: string; power_w: number | null; health_percent: number | null }
export interface Resources { at: string; cpu: number; cores: number[]; load: [number, number, number]; mem: Pulse["mem"]; temps: Pulse["temps"]; gpu: Gpu[]; battery: Battery | null; desk: { rss_mb: number; heap_mb: number; cpu_ms: number; uptime_s: number }; sample?: boolean }

const VENDORS: Record<string, string> = { "0x8086": "Intel", "0x1002": "AMD", "0x10de": "NVIDIA" };
export interface SysFs { read: (p: string) => string; list: (p: string) => string[] }
const n = (s: string) => { const t = s.trim(); return /^\d{1,15}$/.test(t) ? Number(t) : null; };

/** The GPUs under /sys/class/drm: busy share (AMD), VRAM (AMD), frequency (Intel); what a driver does not say is null. */
export function readGpus(fs: SysFs): Gpu[] {
  return fs.list("sys/class/drm").filter((c) => /^card\d{1,2}$/.test(c)).slice(0, 8).map((card) => {
    const d = `sys/class/drm/${card}/device`, vram = (f: string) => { const v = n(fs.read(`${d}/${f}`)); return v === null ? null : Math.round(v / 1048576); };
    return { card, vendor: VENDORS[fs.read(`${d}/vendor`).trim()] ?? "other", busy_percent: n(fs.read(`${d}/gpu_busy_percent`)), vram_used_mb: vram("mem_info_vram_used"), vram_total_mb: vram("mem_info_vram_total"), freq_mhz: n(fs.read(`sys/class/drm/${card}/gt_cur_freq_mhz`)), max_freq_mhz: n(fs.read(`sys/class/drm/${card}/gt_max_freq_mhz`)) };
  });
}

/** The first battery: charge, status, power draw (power_now, or current × voltage) and health (full / design). */
export function readBattery(fs: SysFs): Battery | null {
  const b = fs.list("sys/class/power_supply").find((x) => /^BAT\d{0,2}$/.test(x));
  if (!b) return null;
  const r = (f: string) => n(fs.read(`sys/class/power_supply/${b}/${f}`));
  const pw = r("power_now") ?? ((r("current_now") ?? 0) * (r("voltage_now") ?? 0)) / 1e6;
  const full = r("energy_full") ?? r("charge_full"), design = r("energy_full_design") ?? r("charge_full_design");
  return { name: b, percent: r("capacity"), status: word(fs.read(`sys/class/power_supply/${b}/status`)) || "Unknown", power_w: pw ? Math.round(pw / 1e4) / 100 : null, health_percent: full && design ? Math.round((1000 * full) / design) / 10 : null };
}

export function resourcesOf(p: Pulse, fs: SysFs, desk: Resources["desk"]): Resources {
  return { at: p.at, cpu: p.cpu, cores: p.cores, load: p.load, mem: p.mem, temps: p.temps, gpu: readGpus(fs), battery: readBattery(fs), desk, ...(p.sample ? { sample: true } : {}) };
}

export function deskProcess(startedAt: number, now = Date.now()): Resources["desk"] {
  const m = process.memoryUsage(), c = process.cpuUsage();
  return { rss_mb: Math.round(m.rss / 1048576), heap_mb: Math.round(m.heapUsed / 1048576), cpu_ms: Math.round((c.user + c.system) / 1000), uptime_s: Math.max(0, Math.round((now - startedAt) / 1000)) };
}

// ---------------------------------------------------------------------------------------------------------------
// Doctor history

export const DoctorEntry = z.strictObject({
  at: z.string().max(40),
  as: z.string().max(10),
  overall: z.enum(["ok", "warn", "bad"]),
  summary: z.strictObject({ ok: z.number().int().nonnegative(), warn: z.number().int().nonnegative(), bad: z.number().int().nonnegative() }),
  problems: z.array(z.strictObject({ id: z.string().max(81), level: z.enum(["ok", "warn", "bad"]), label: z.string().max(120) })).max(30),
});
export type DoctorEntry = z.infer<typeof DoctorEntry>;
export const HISTORY_CAP = 200;

export const entryOf = (v: NonNullable<ReturnType<typeof doctorView>>): DoctorEntry => DoctorEntry.parse({ at: v.at, as: v.as, overall: v.overall, summary: v.summary, problems: v.problems.slice(0, 30).map((c: Check) => ({ id: c.id, level: c.level, label: c.label })) });

/** The history file's lines (newest last), each parsed strictly; the latest result appended when it is new. */
export function doctorHistory(o: { lines: () => string[]; append: (line: string) => void; latest: ReturnType<typeof doctorView> }): DoctorEntry[] {
  const all = o.lines().slice(-HISTORY_CAP * 2).flatMap((l) => { try { const p = DoctorEntry.safeParse(JSON.parse(l)); return p.success ? [p.data] : []; } catch { return []; } });
  if (o.latest && !all.some((e) => e.at === o.latest!.at)) { const e = entryOf(o.latest); all.push(e); o.append(JSON.stringify(e)); }
  return all.sort((a, b) => b.at.localeCompare(a.at)).slice(0, HISTORY_CAP);
}
