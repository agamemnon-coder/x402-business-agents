// What a drill writes down (./backupDrill.ts), one small file for each, and how the server reads the newest (./backup.ts).
import { z } from "zod";
import type { BackupStore } from "./backupStore.js";
import { SET } from "./backupSet.js";

/** Why a drill did not pass. infra/azure/services/backup.md has a sentence for each. */
export const WHYS = ["no_set", "too_old", "manifest_unreadable", "too_large", "file_missing", "file_changed", "file_not_named", "database_damaged", "log_broken", "log_end_differs", "not_finished"] as const;
export type Why = (typeof WHYS)[number];

export const DrillRecord = z.object({
  v: z.literal(1), at: z.string().datetime(),
  /** The set that was tried, and the moment it is of. Null: there was none. */
  set: z.string().regex(SET).nullable(), taken_at: z.string().datetime().nullable(),
  /** What was fetched and checked, and from the first question to the last check in how many seconds. */
  files: z.number().int().min(0), bytes: z.number().int().min(0), seconds: z.number().min(0),
  passed: z.boolean(), why: z.enum(WHYS).nullable(),
  /** The file it is about, by its place in the data folder. */
  file: z.string().max(1_000).nullable(),
  /** Newer ones that have no manifest, so are no backup. */
  unfinished: z.number().int().min(0),
}).strict().refine((r) => r.passed === (r.why === null) && (!r.passed || (r.set !== null && r.files > 0)), "passed or not, and then why");
export type DrillRecord = z.infer<typeof DrillRecord>;

const NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/;
export const recordName = (at: string): string => `${at.replace(/[:.]/g, "-")}.json`;

/** The newest one; null: there was no drill yet. A record that cannot be read is a throw. */
export async function newestDrill(store: BackupStore): Promise<DrillRecord | null> {
  const name = (await store.top()).filter((n) => NAME.test(n)).sort().at(-1), text = name === undefined ? null : await store.text(name, 64 * 1024);
  if (text === null) return null;
  let r: ReturnType<typeof DrillRecord.safeParse> | null = null;
  try { r = DrillRecord.safeParse(JSON.parse(text)); } catch { /* said below, not in JSON's words: those repeat a part of it */ }
  if (!r?.success) throw new Error("the newest drill's record is not what a drill writes");
  return r.data;
}
