// Regular backups of the runner's ledger, each tested by restoring it (ASVS 4.0.3 V8.1.5 and V8.1.6, Level 3;
// 5 December 2026). While `npm run up` runs, with PURSER_BACKUP_DIR set, it seals an encrypted backup of the ledger at
// its start and then every PURSER_BACKUP_HOURS (24 by default) with `npm run ledger-backup` (src/cli/ledgerBackup.ts:
// a consistent snapshot, sealed under the owner's key or to their recipient key, never a plain copy on disk), then
// opens that backup again and checks it is a whole SQLite database (verify: the restore, in memory, with PRAGMA
// integrity_check). A backup that does not verify is a failure, said loudly and kept for inspection. The newest
// PURSER_BACKUP_KEEP (14) verified backups are kept; older ones are deleted. Without PURSER_BACKUP_DIR the supervisor
// says at start that no backup is scheduled.
import { readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { run as ledgerBackup } from "../cli/ledgerBackup.js";

export type Env = Record<string, string | undefined>;
export interface BackupPlan { dir: string; everyMs: number; keep: number; to: string | null }

/** The plan the environment gives, or why there is none (a sentence for the log). */
export function backupPlan(env: Env): BackupPlan | { off: string } {
  const dir = env.PURSER_BACKUP_DIR?.trim();
  if (!dir) return { off: "no scheduled ledger backup: set PURSER_BACKUP_DIR (and PURSER_LEDGER_KEY_FILE or PURSER_BACKUP_TO) to have one taken and tested every day (ASVS V8.1.5)" };
  const hours = Number(env.PURSER_BACKUP_HOURS ?? "24"), keep = Number(env.PURSER_BACKUP_KEEP ?? "14");
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) return { off: "PURSER_BACKUP_HOURS must be a whole number of hours from 1 to 168; no backup is scheduled" };
  if (!Number.isInteger(keep) || keep < 1 || keep > 365) return { off: "PURSER_BACKUP_KEEP must be from 1 to 365; no backup is scheduled" };
  return { dir, everyMs: hours * 3_600_000, keep, to: env.PURSER_BACKUP_TO?.trim() || null };
}

export interface BackupResult { ok: boolean; file: string; lines: string[]; deleted: string[] }

/** One backup: sealed, verified (opened again and checked whole), and the old ones beyond `keep` deleted. */
export function backupOnce(plan: BackupPlan, ledger: string, now: Date, env: Env, runner: typeof ledgerBackup = ledgerBackup): BackupResult {
  const file = join(plan.dir, `ledger-${now.toISOString().replace(/[:.]/g, "-")}.sealed`);
  const lines: string[] = [];
  const say = (l: string) => lines.push(l);
  const sealed = runner(["seal", "--out", file, "--db", ledger, ...(plan.to ? ["--to", plan.to] : [])], say, say, env);
  if (sealed !== 0) return { ok: false, file, lines, deleted: [] };
  // The test restoration: the backup opened with the key that opens it, and checked to be the whole database.
  const verified = runner(["verify", "--in", file, ...(env.PURSER_BACKUP_VERIFY_KEY_FILE ? ["--key", env.PURSER_BACKUP_VERIFY_KEY_FILE] : [])], say, say, env);
  if (verified !== 0) return { ok: false, file, lines, deleted: [] };
  const all = readdirSync(plan.dir).filter((f) => /^ledger-.*\.sealed$/.test(f)).sort();
  const deleted = all.slice(0, Math.max(0, all.length - plan.keep));
  for (const f of deleted) unlinkSync(join(plan.dir, f));
  return { ok: true, file, lines, deleted };
}
