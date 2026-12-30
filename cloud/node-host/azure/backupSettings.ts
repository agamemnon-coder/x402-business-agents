// The settings of the nightly backup (./backup.ts) and of the weekly drill (./backupDrill.ts), which take the same three. In the
// server: none set, and the part is off; half set, wrong or misspelled, and the server does not start. The drill's job has no "off".
//
//   AZURE_BACKUP_SETS       the container the backups are in: https://<account>.blob.core.windows.net/<container>
//   AZURE_BACKUP_DRILLS     the container the drills write their record in, another one
//   AZURE_BACKUP_IDENTITY   the client id of the managed identity of the program that reads this
import { SettingsRefusedHere } from "../settings.js";
import { CONTAINER } from "./mailDrop.js";

export interface BackupSettings { sets: string; drills: string; identity: string }

const SETTINGS = {
  AZURE_BACKUP_SETS: ["sets", "a container of Azure's (https://<account>.blob.core.windows.net/<container>)", CONTAINER],
  AZURE_BACKUP_DRILLS: ["drills", "a container of Azure's (https://<account>.blob.core.windows.net/<container>)", CONTAINER],
  AZURE_BACKUP_IDENTITY: ["identity", "the client id of a managed identity", /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i],
} as const satisfies Record<string, readonly [keyof BackupSettings, string, RegExp]>;

/** Null: this part is off. Half set, or wrong: a SettingsRefusedHere with every problem at once, by name and never by value. */
export function readBackupSettings(env: Record<string, string | undefined>): BackupSettings | null {
  const at = (name: string): string => env[name]?.trim() ?? "", problems: string[] = [], out: Partial<BackupSettings> = {};
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_BACKUP_") && at(n)).sort();
  if (!set.length) return null;
  for (const name of set) if (!Object.hasOwn(SETTINGS, name)) problems.push(`${name} is no setting of the backup`);
  for (const [name, [key, what, right]] of Object.entries(SETTINGS)) {
    if (!at(name)) problems.push(`${name} is not set, and another setting of the backup is (${what})`);
    else if (!right.test(at(name))) problems.push(`${name} is not ${what}`);
    else out[key] = at(name);
  }
  if (out.sets !== undefined && out.sets === out.drills) problems.push("AZURE_BACKUP_DRILLS is the container of the backups themselves");
  if (problems.length) throw new SettingsRefusedHere(problems);
  return out as BackupSettings;
}
