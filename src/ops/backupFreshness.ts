// How old the last good copy off this machine is (P15-024): every off-site backup that was read back whole writes the time
// here, and the runner's health raises an alarm when that is longer ago than planned, or was never. One small file beside
// the runner's keys; times and names only.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";

type Env = Record<string, string | undefined>;
const Status = z.object({ v: z.literal(1), last: z.record(z.string(), z.object({ at: z.iso.datetime(), name: z.string().max(200), locked: z.boolean() })) });
export type BackupStatus = z.infer<typeof Status>;

export const statusFile = (env: Env = process.env): string => env.PURSER_BACKUP_STATUS?.trim() || join(env.KIT11_KEYS_DIR?.trim() || resolve(import.meta.dirname, "../../../x402-business-agents-keys/testnet"), "offsite-backup-status.json");

function readStatus(file: string): BackupStatus | null {
  if (!existsSync(file)) return null;
  try { return Status.parse(JSON.parse(readFileSync(file, "utf8"))); } catch { return null; }
}

/** After a copy was read back whole, where a second location is set (one made by hand to another place is no planned copy). A status that does not read is begun again. */
export function noteCopy(what: string, c: { at: string; name: string; locked: boolean }, env: Env = process.env): void {
  if (!env.PURSER_BACKUP_DEST?.trim()) return;
  const file = statusFile(env), s = readStatus(file) ?? { v: 1 as const, last: {} };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, JSON.stringify({ ...s, last: { ...s.last, [what]: c } }), { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

/** Why the ledger's copy off this machine is not as fresh as planned, or null; also null where no second location is set. PURSER_BACKUP_MAX_AGE_HOURS: 48 by default. */
export function copyTooOld(now: Date, env: Env = process.env, what = "runner-ledger"): { since: string | null; words: string } | null {
  if (!env.PURSER_BACKUP_DEST?.trim()) return null;
  const set = Number(env.PURSER_BACKUP_MAX_AGE_HOURS ?? 48), hours = Number.isFinite(set) && set >= 1 && set <= 720 ? set : 48;
  const last = readStatus(statusFile(env))?.last[what];
  if (!last) return { since: null, words: `No copy of the ledger off this machine is known here: run npm run backup:offsite -- ledger, and plan it at least every ${hours} hours.` };
  return now.getTime() - Date.parse(last.at) > hours * 3_600_000 ? { since: last.at, words: `The last good copy of the ledger off this machine is of ${last.at.slice(0, 16).replace("T", " ")} UTC, more than ${hours} hours ago: run npm run backup:offsite -- ledger and look why the planned one did not.` } : null;
}
