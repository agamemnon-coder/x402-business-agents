/**
 * Purser Task Manager: every process from /proc (name, user, CPU over the last interval as a share of the whole
 * machine, memory, threads, command line), like Windows' Task Manager, read as the desktop user. Ending a process:
 * only your own, never Purser's own programs or the session's (the shell, systemd, the display), and only by its pid
 * after the page asked you. Nothing else is changed here.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface Proc { pid: number; name: string; uid: number; mine: boolean; endable: boolean; cpu: number; memMb: number; threads: number; cmd: string; state: string }
const PROTECTED = /^(purser-|systemd|gnome-shell|gnome-session|gdm|Xwayland|dbus|pipewire|wireplumber|at-spi|xdg-|gvfs|polkit|usbguard|NetworkManager)/;
/** May the desktop user end this process from the page? */
export const mayEnd = (p: { pid: number; uid: number; name: string }, myUid: number) => p.pid > 1 && p.uid === myUid && !PROTECTED.test(p.name);

export function processTable(root = "/", myUid = process.getuid?.() ?? -1) {
  const rd = (p: string) => { try { return readFileSync(join(root, p), "utf8"); } catch { return ""; } };
  const total = () => (rd("proc/stat").split("\n")[0] ?? "").trim().split(/\s+/).slice(1).reduce((a, b) => a + (Number(b) || 0), 0);
  const memKb = Number(/MemTotal:\s+(\d+)/.exec(rd("proc/meminfo"))?.[1] ?? 0);
  const sample = () => {
    const m = new Map<number, { ticks: number; p: Omit<Proc, "cpu"> }>();
    let pids: string[] = []; try { pids = readdirSync(join(root, "proc")).filter((x) => /^\d+$/.test(x)).slice(0, 5000); } catch { /* none */ }
    for (const id of pids) {
      const st = rd(`proc/${id}/stat`), close = st.lastIndexOf(")"); if (close < 0) continue;
      const name = st.slice(st.indexOf("(") + 1, close).slice(0, 40), f = st.slice(close + 2).split(" ");
      const uid = Number(/^Uid:\s+(\d+)/m.exec(rd(`proc/${id}/status`))?.[1] ?? -1);
      const cmd = rd(`proc/${id}/cmdline`).split("\0").filter(Boolean).join(" ").slice(0, 300) || `[${name}]`;
      m.set(Number(id), { ticks: (Number(f[11]) || 0) + (Number(f[12]) || 0), p: { pid: Number(id), name, uid, mine: uid === myUid, endable: mayEnd({ pid: Number(id), uid, name }, myUid), memMb: Math.round(((Number(f[21]) || 0) * 4096) / 1048576), threads: Number(f[17]) || 1, cmd, state: f[0] ?? "?" } });
    }
    return { t: total(), m };
  };
  let prev = sample();
  return {
    read() {
      const now = sample(), dt = Math.max(1, now.t - prev.t);
      const processes = [...now.m.values()].map(({ ticks, p }) => ({ ...p, cpu: Math.max(0, Math.round(((ticks - (prev.m.get(p.pid)?.ticks ?? ticks)) / dt) * 1000) / 10) }));
      prev = now;
      processes.sort((a, b) => b.cpu - a.cpu || b.memMb - a.memMb);
      return { at: new Date().toISOString(), memTotalMb: Math.round(memKb / 1024), processes: processes.slice(0, 400), count: processes.length };
    },
  };
}
