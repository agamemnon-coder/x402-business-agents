// The Workstation's daily budget of model calls (X-591-018): Ask Purser and the social draft each take one call before
// anything is sent to the API. Past the cap the call is refused; at 80% of it the owner is warned once that day. The
// count lives in a small JSON file (day, count, warned) and starts again each UTC day. A file that cannot be read counts
// as a fresh day: the cap still holds.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Model calls a day the Workstation makes at most, Ask and drafts together. */
export const MODEL_CALLS_PER_DAY = 200;

export type Take = { ok: true; used: number; warn: boolean } | { ok: false; reason: string };

export function takeModelCall(file: string, now: Date, cap = MODEL_CALLS_PER_DAY): Take {
  const day = now.toISOString().slice(0, 10);
  let s = { day, count: 0, warned: false };
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as { day?: unknown; count?: unknown; warned?: unknown };
    if (r.day === day && Number.isInteger(r.count) && (r.count as number) >= 0) s = { day, count: r.count as number, warned: r.warned === true };
  } catch { /* no file yet, or unreadable: a fresh day */ }
  if (s.count >= cap) return { ok: false, reason: `the Workstation made its ${cap} model calls today; Ask and drafts wait until tomorrow (UTC)` };
  s.count += 1;
  const warn = !s.warned && s.count >= Math.ceil(cap * 0.8);
  if (warn) s.warned = true;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.part`, JSON.stringify(s), { mode: 0o600 });
  renameSync(`${file}.part`, file);
  return { ok: true, used: s.count, warn };
}
