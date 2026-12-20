/**
 * Purser Pulse (IDEAS.md, "Seeing the machine"): this machine's own numbers, read from /proc and /sys as the desktop
 * user (no root, no command run): CPU per core, memory and swap, load, uptime, network and disk throughput, the
 * temperature sensors, the battery, the heaviest processes. Each read is compared with the one before (kept in this
 * process only) to turn counters into rates. Pure parsers below; `pulseSampler` does the reading.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface CpuTimes { idle: number; total: number }
/** /proc/stat: the "cpu" line and each "cpuN" line as idle and total jiffies. */
export function parseStat(text: string): { all: CpuTimes; cores: CpuTimes[] } {
  const rows = text.split("\n").filter((l) => /^cpu\d*\s/.test(l)).map((l) => {
    const n = l.trim().split(/\s+/).slice(1).map(Number);
    const idle = (n[3] ?? 0) + (n[4] ?? 0), total = n.slice(0, 8).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
    return { idle, total };
  });
  return { all: rows[0] ?? { idle: 0, total: 0 }, cores: rows.slice(1) };
}
/** The share busy between two readings, 0 to 100. */
export const busy = (a: CpuTimes, b: CpuTimes) => { const dt = b.total - a.total, di = b.idle - a.idle; return dt > 0 ? Math.max(0, Math.min(100, Math.round(1000 * (1 - di / dt)) / 10)) : 0; };

/** /proc/meminfo in MiB: total, available, used, swap total and used. */
export function parseMem(text: string) {
  const kb = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(text)?.[1] ?? 0);
  const total = kb("MemTotal"), avail = kb("MemAvailable"), st = kb("SwapTotal"), sf = kb("SwapFree");
  const mib = (x: number) => Math.round(x / 1024);
  return { total: mib(total), available: mib(avail), used: mib(total - avail), swapTotal: mib(st), swapUsed: mib(st - sf) };
}
/** /proc/net/dev: bytes in and out per interface (the loopback left out). */
export function parseNet(text: string): Record<string, { rx: number; tx: number }> {
  const out: Record<string, { rx: number; tx: number }> = {};
  for (const l of text.split("\n").slice(2)) { const m = /^\s*([^:\s]+):\s*(.*)$/.exec(l); if (!m || m[1] === "lo") continue; const n = m[2]!.trim().split(/\s+/).map(Number); out[m[1]!.slice(0, 20)] = { rx: n[0] ?? 0, tx: n[8] ?? 0 }; }
  return out;
}
/** /proc/diskstats: sectors read and written per whole disk (partitions and loop devices left out), in bytes. */
export function parseDisk(text: string): Record<string, { read: number; write: number }> {
  const out: Record<string, { read: number; write: number }> = {};
  for (const l of text.split("\n")) { const f = l.trim().split(/\s+/); const name = f[2]; if (!name || !/^(nvme\d+n\d+|sd[a-z]+|vd[a-z]+|mmcblk\d+)$/.test(name)) continue; out[name] = { read: Number(f[5] ?? 0) * 512, write: Number(f[9] ?? 0) * 512 }; }
  return out;
}
/** /proc/<pid>/stat: the name and the CPU ticks used; the name sits in parentheses and may hold spaces. */
export function parseProc(text: string): { name: string; ticks: number; rssPages: number } | null {
  const a = text.indexOf("("), b = text.lastIndexOf(")"); if (a < 0 || b < a) return null;
  const rest = text.slice(b + 2).split(" ");
  return { name: text.slice(a + 1, b).slice(0, 40), ticks: Number(rest[11] ?? 0) + Number(rest[12] ?? 0), rssPages: Number(rest[21] ?? 0) };
}

export interface Pulse {
  at: string; cpu: number; cores: number[]; load: [number, number, number]; uptime: number;
  mem: ReturnType<typeof parseMem>; net: { rx: number; tx: number }; disk: { read: number; write: number };
  temps: { label: string; c: number }[]; battery: { percent: number; status: string } | null;
  procs: { pid: number; name: string; cpu: number; memMb: number }[]; sample?: boolean;
}

/** Reads /proc and /sys and turns counters into rates against the previous read. `root` lets tests use a fake tree. */
export function pulseSampler(o: { root?: string; now?: () => number } = {}) {
  const root = o.root ?? "/", now = o.now ?? Date.now, rd = (p: string) => { try { return readFileSync(join(root, p), "utf8"); } catch { return ""; } };
  let prev: { t: number; stat: ReturnType<typeof parseStat>; net: number[]; disk: number[]; procs: Map<number, number> } | null = null;
  const sum = (xs: Record<string, Record<string, number>>, k: string) => Object.values(xs).reduce((a, x) => a + (x[k] ?? 0), 0);
  return {
    read(): Pulse {
      const t = now(), stat = parseStat(rd("proc/stat")), mem = parseMem(rd("proc/meminfo")), net = parseNet(rd("proc/net/dev")), disk = parseDisk(rd("proc/diskstats"));
      const la = rd("proc/loadavg").split(" ").slice(0, 3).map(Number) as [number, number, number];
      const procs = new Map<number, { name: string; ticks: number; rss: number }>();
      let pids: string[] = []; try { pids = readdirSync(join(root, "proc")).filter((x) => /^\d+$/.test(x)).slice(0, 4000); } catch { /* none */ }
      for (const p of pids) { const s = parseProc(rd(`proc/${p}/stat`)); if (s) procs.set(Number(p), { name: s.name, ticks: s.ticks, rss: s.rssPages }); }
      const dt = prev ? (t - prev.t) / 1000 : 0, rate = (a: number, b: number) => (dt > 0 ? Math.max(0, Math.round((b - a) / dt)) : 0);
      const netNow = [sum(net, "rx"), sum(net, "tx")], diskNow = [sum(disk, "read"), sum(disk, "write")], cores = stat.cores.length || 1;
      const top = [...procs].map(([pid, x]) => ({ pid, name: x.name, cpu: prev && dt > 0 ? Math.round(1000 * Math.max(0, x.ticks - (prev.procs.get(pid) ?? x.ticks)) / 100 / dt / cores) / 10 : 0, memMb: Math.round((x.rss * 4096) / 1048576) }))
        .sort((a, b) => b.cpu - a.cpu || b.memMb - a.memMb).slice(0, 8);
      const temps: Pulse["temps"] = [];
      try { for (const z of readdirSync(join(root, "sys/class/thermal")).filter((x) => x.startsWith("thermal_zone")).slice(0, 12)) { const c = Number(rd(`sys/class/thermal/${z}/temp`)) / 1000; if (c > 0 && c < 150) temps.push({ label: rd(`sys/class/thermal/${z}/type`).trim().slice(0, 24) || z, c: Math.round(c) }); } } catch { /* none */ }
      let battery: Pulse["battery"] = null;
      try { const b = readdirSync(join(root, "sys/class/power_supply")).find((x) => x.startsWith("BAT")); if (b) battery = { percent: Number(rd(`sys/class/power_supply/${b}/capacity`)) || 0, status: rd(`sys/class/power_supply/${b}/status`).trim().slice(0, 20) || "Unknown" }; } catch { /* none */ }
      const out: Pulse = {
        at: new Date(t).toISOString(), cpu: prev ? busy(prev.stat.all, stat.all) : 0, cores: prev ? stat.cores.map((c, i) => busy(prev!.stat.cores[i] ?? c, c)) : stat.cores.map(() => 0),
        load: la.map((x) => (Number.isFinite(x) ? x : 0)) as [number, number, number], uptime: Math.round(Number(rd("proc/uptime").split(" ")[0]) || 0), mem,
        net: { rx: prev ? rate(prev.net[0]!, netNow[0]!) : 0, tx: prev ? rate(prev.net[1]!, netNow[1]!) : 0 }, disk: { read: prev ? rate(prev.disk[0]!, diskNow[0]!) : 0, write: prev ? rate(prev.disk[1]!, diskNow[1]!) : 0 },
        temps, battery, procs: top,
      };
      prev = { t, stat, net: netNow, disk: diskNow, procs: new Map([...procs].map(([pid, x]) => [pid, x.ticks])) };
      return out;
    },
  };
}

/** The sample machine (renders and tests only): smooth numbers from the clock, labelled as a sample. */
export function samplePulse(t: number): Pulse {
  const w = (p: number, a: number, b: number) => a + (b - a) * (0.5 + 0.5 * Math.sin(t / p));
  const cores = Array.from({ length: 8 }, (_, i) => Math.round(w(3000 + i * 700, 4, 38 + i * 6)));
  return { at: new Date(t).toISOString(), cpu: Math.round(cores.reduce((a, b) => a + b, 0) / cores.length), cores, load: [w(9000, 0.6, 2.4), w(20000, 0.8, 1.9), w(40000, 0.9, 1.4)].map((x) => Math.round(x * 100) / 100) as [number, number, number],
    uptime: 3 * 3600 + Math.floor(t / 1000) % 3600, mem: { total: 31800, available: Math.round(w(15000, 16000, 21000)), used: Math.round(31800 - w(15000, 16000, 21000)), swapTotal: 8192, swapUsed: 0 },
    net: { rx: Math.round(w(2500, 20_000, 2_400_000)), tx: Math.round(w(3300, 8_000, 600_000)) }, disk: { read: Math.round(w(4100, 0, 18_000_000)), write: Math.round(w(5200, 0, 9_000_000)) },
    temps: [{ label: "x86_pkg_temp", c: Math.round(w(7000, 44, 71)) }, { label: "acpitz", c: Math.round(w(9000, 40, 52)) }], battery: { percent: 82, status: "Discharging" },
    procs: [["purser-desk", 6.2, 180], ["gnome-shell", 4.1, 420], ["chromium", 3.4, 1290], ["purser-vault-broker", 0.6, 42], ["purser-terminal", 0.4, 96], ["purser-gated", 0.1, 38]].map(([name, cpu, memMb], i) => ({ pid: 1200 + i * 37, name: String(name), cpu: Math.round(w(2000 + i * 400, 0, Number(cpu) * 2) * 10) / 10, memMb: Number(memMb) })),
    sample: true };
}
