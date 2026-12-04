// Events that happen where no company's ledger is: the deploy gate and the post-deploy code check
// (scripts/deploy.ts, src/codeTransparency/gate.ts transparencyGuardEvents). They are appended, one JSON line each, to a
// local file (PURSER_GUARD_EVENTS, default data/guard/events.jsonl, outside git), which the runner's guard pass reads as
// source "record". A line holds a kind, a code, a target name and a time: never a path's contents, a key or a message.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { toGuardEvent, type GuardEvent } from "./types.js";

export const guardRecordsPath = (): string => process.env.PURSER_GUARD_EVENTS || "data/guard/events.jsonl";

export interface GuardRecord { kind: string; code: string; target: string | null }

const KIND = /^[a-z0-9_.:-]{1,80}$/, CODE = /^[a-z0-9_.-]{1,60}$/, TARGET = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,79}$/;

/** Appends one event; refuses anything that is not a kind, a code and a plain target. */
export function appendGuardRecord(r: GuardRecord, at: Date, path = guardRecordsPath()): void {
  if (!KIND.test(r.kind) || !CODE.test(r.code) || (r.target !== null && !TARGET.test(r.target))) throw new Error("a guard record is a kind, a code and a plain target only");
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${JSON.stringify({ at: at.toISOString(), kind: r.kind, code: r.code, target: r.target })}\n`);
}

/** The records since `since`, as one company's guard events (the runner is one company); unreadable lines dropped. */
export function readGuardRecords(tenant: string, since: Date, path = guardRecordsPath()): GuardEvent[] {
  if (!existsSync(path)) return [];
  const out: GuardEvent[] = [];
  readFileSync(path, "utf8").split("\n").forEach((line, i) => {
    if (!line.trim()) return;
    let j: { at?: unknown; kind?: unknown; code?: unknown; target?: unknown };
    try { j = JSON.parse(line) as typeof j; } catch { return; }
    if (typeof j.at !== "string" || Date.parse(j.at) < since.getTime()) return;
    const e = toGuardEvent({ id: `record:${i + 1}`, tenant, at: j.at, source: "record", kind: j.kind, reason: j.code, severity: "critical" });
    if (e) out.push(e);
  });
  return out;
}
