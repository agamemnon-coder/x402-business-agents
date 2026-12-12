/**
 * How old a sealed key is, from its credential file's time (~/.config/credstore.encrypted/<name>.cred is written once,
 * when the owner seals it in Settings), and whether it is due for rotation: older than ROTATE_DAYS. A key that is not
 * sealed has no age and is never "due"; a file the desk cannot stat is "unknown", never "in date".
 */
import { statSync } from "node:fs";
import { join } from "node:path";

export const ROTATE_DAYS = 90;
export interface KeyAge { sealed: boolean; days: number | null; due: boolean; label: string }
export function keyAge(mtimeMs: number | null, nowMs: number, exists: boolean): KeyAge {
  if (!exists) return { sealed: false, days: null, due: false, label: "Not set" };
  if (mtimeMs === null || !Number.isFinite(mtimeMs)) return { sealed: true, days: null, due: false, label: "Sealed, age unknown" };
  const days = Math.max(0, Math.floor((nowMs - mtimeMs) / 86_400_000));
  return { sealed: true, days, due: days > ROTATE_DAYS, label: days > ROTATE_DAYS ? `Sealed ${days} days ago: rotate` : `Sealed ${days === 0 ? "today" : `${days} day${days === 1 ? "" : "s"} ago`}` };
}
export function sealedKeyAge(dir: string, name: string, present: boolean, nowMs = Date.now()): KeyAge {
  let m: number | null;
  try { m = statSync(join(dir, `${name}.cred`)).mtimeMs; } catch { m = null; }
  return keyAge(m, nowMs, present);
}
