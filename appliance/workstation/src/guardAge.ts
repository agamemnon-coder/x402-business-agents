// The guard's answer and its age, one judge for all who show it: the state file (the desk's status bar, the opening
// screen, the lock screen, the top bar, the terminal's prompt), "Is this laptop safe?", the Cockpit, Sentinel and the
// scan. The guard passes every minute (purser-guard.timer), so an old "nothing found" says nothing about now: it is
// "unknown" (shown as "not checked"), as is a record without a date or none at all. An open finding is different: it
// stays open until a later pass clears it, so a guard that was stopped never makes its last alarm go away.
// test/purser-os-ws-laptop-safe.test.ts.
import { z } from "zod";

/** A pass older than this is not an answer about now. */
export const GUARD_FRESH = 5 * 60_000;
const Record = z.object({ at: z.string().max(40).catch(""), findings: z.array(z.unknown()).max(10_000), proposals: z.array(z.unknown()).catch([]) });

/** Is this time (ISO) an answer about now? No date, an old one, or one from the future is not. */
export const guardFresh = (at: string, nowMs: number): boolean => { const t = Date.parse(at); return Number.isFinite(t) && nowMs - t <= GUARD_FRESH && t - nowMs <= 60_000; };

export interface GuardNow { state: "ok" | "incident" | "unknown"; incidents: number; proposals: number; /** The last pass, or null when the record names none. */ last: string | null; fresh: boolean }
export function guardNow(raw: unknown, nowMs: number): GuardNow {
  const p = Record.safeParse(raw);
  if (!p.success) return { state: "unknown", incidents: 0, proposals: 0, last: null, fresh: false };
  const g = p.data, fresh = guardFresh(g.at, nowMs), incidents = g.findings.length;
  return { state: incidents ? "incident" : fresh ? "ok" : "unknown", incidents, proposals: g.proposals.length, last: Number.isFinite(Date.parse(g.at)) ? g.at : null, fresh };
}
/** "its last pass was at 2026-12-21 09:00 UTC", for a pass that is no answer about now; "" when there is no date. */
export const lastPass = (g: GuardNow): string => (g.last ? `its last pass was at ${new Date(g.last).toISOString().slice(0, 16).replace("T", " ")} UTC` : "");

/** The scan's reading: the findings, and why the guard itself could not be read now (null: it could). */
export function guardForScan(raw: unknown, nowMs: number): { findings: { kind?: string; severity?: string; summary?: string }[]; unread: string | null } {
  const g = guardNow(raw, nowMs), f = (raw as { findings?: unknown } | null)?.findings;
  return { findings: Array.isArray(f) ? (f as unknown[]).filter((x): x is { kind?: string; severity?: string; summary?: string } => !!x && typeof x === "object") : [], unread: g.fresh ? null : lastPass(g) || "the guard has no record on this machine" };
}
