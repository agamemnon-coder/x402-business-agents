/**
 * Purser Journal (IDEAS.md): the system's log as `journalctl` gives it to the desktop user (its own units, and the
 * system's when the user is in the systemd-journal or wheel group), filtered by priority, unit and words. Read only:
 * the command is run without a shell, its arguments checked first; a message is text, never parsed as anything else.
 */
import { spawnSync } from "node:child_process";
import { z } from "zod";

export const Query = z.strictObject({ priority: z.number().int().min(0).max(7).default(6), unit: z.string().regex(/^[A-Za-z0-9@._:-]{1,80}$/).optional(), grep: z.string().max(80).optional(), lines: z.number().int().min(10).max(1000).default(300) });
export interface Line { at: string; priority: number; unit: string; pid: number | null; message: string }

/** journalctl -o json lines; a message given as bytes (journald's array form) is decoded as UTF-8. */
export function parseJournal(text: string): Line[] {
  const out: Line[] = [];
  for (const l of text.split("\n")) {
    if (!l.trim()) continue; let j: Record<string, unknown>; try { j = JSON.parse(l) as Record<string, unknown>; } catch { continue; }
    const m = j.MESSAGE, msg = typeof m === "string" ? m : Array.isArray(m) ? Buffer.from(m.filter((x): x is number => typeof x === "number")).toString("utf8") : "";
    const us = Number(j.__REALTIME_TIMESTAMP ?? 0);
    out.push({ at: new Date(us / 1000).toISOString(), priority: Math.max(0, Math.min(7, Number(j.PRIORITY ?? 6))), unit: String(j._SYSTEMD_UNIT ?? j._SYSTEMD_USER_UNIT ?? j.SYSLOG_IDENTIFIER ?? "kernel").slice(0, 80), pid: j._PID ? Number(j._PID) : null, message: msg.slice(0, 2000) });
  }
  return out;
}
export function journalArgs(body: unknown): string[] {
  const q = Query.parse(body ?? {});
  return ["-o", "json", "--no-pager", "-n", String(q.lines), "-p", `0..${q.priority}`, ...(q.unit ? ["-u", q.unit] : []), ...(q.grep ? ["-g", q.grep.replace(/[^\w .:@/-]/g, "")] : [])];
}
export function readJournal(body: unknown, run: (args: string[]) => { status: number | null; stdout: string } = (a) => { const r = spawnSync("journalctl", a, { encoding: "utf8", timeout: 8000, maxBuffer: 16 * 1024 * 1024 }); return { status: r.status, stdout: r.stdout ?? "" }; }) {
  const r = run(journalArgs(body));
  const lines = parseJournal(r.stdout).reverse();
  return { lines, counts: [0, 1, 2, 3, 4, 5, 6, 7].map((p) => lines.filter((l) => l.priority === p).length), note: r.status === 0 ? null : "journalctl did not answer in full (the system journal needs the systemd-journal group)" };
}

/** The sample journal (renders and tests only). */
export function sampleJournal(now: number) {
  const L = (min: number, priority: number, unit: string, message: string): Line => ({ at: new Date(now - min * 60_000).toISOString(), priority, unit, pid: 600 + min, message });
  const lines = [L(0, 6, "purser-guard.service", "guard pass: 0 findings, 0 actions"), L(1, 6, "purser-desk.service", "GET /api/read/state 200"), L(2, 4, "usbguard.service", "Device blocked: 1d6b:0003 (sample)"), L(3, 6, "NetworkManager.service", "wlan0: connected to Home-5G (sample)"), L(5, 3, "purser-uptime.service", "probe purseragent.com: timeout after 10 s (sample)"), L(7, 6, "systemd", "Started purser-guard.service."), L(9, 5, "kernel", "purser-nft-in-drop: IN=wlan0 SRC=198.51.100.7 DPT=23 (sample)"), L(12, 6, "fwupd.service", "No updates for 2 devices"), L(15, 2, "purser-integrity.service", "AIDE: 0 changed, 0 added, 0 removed"), L(20, 6, "gdm", "session opened for user owner")];
  return { lines, counts: [0, 1, 2, 3, 4, 5, 6, 7].map((p) => lines.filter((l) => l.priority === p).length), note: null, sample: true };
}
