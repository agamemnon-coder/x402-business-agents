// The settings of `defence` (infra/azure/services/defence.md). The server is given two: where the looks are written down, and with
// which identity it reads them. The look's own job (./defenceLook.ts) has two more. None set, and the part is off; half set, wrong or
// misspelled, and the server does not start.
//
//   AZURE_DEFENCE_RECORDS    the container of the looks: https://<account>.blob.core.windows.net/<container>
//   AZURE_DEFENCE_IDENTITY   the client id of the managed identity of the program that reads this
//   AZURE_DEFENCE_GROUP      the job's alone: the resource group it asks about, as Azure writes it
//   AZURE_DEFENCE_LOGS       the job's alone: the workspace that Microsoft Sentinel is on, by its name
import { SettingsRefusedHere } from "../settings.js";
import { CONTAINER } from "./mailDrop.js";

export interface DefenceSettings { records: string; identity: string }
export interface LookSettings extends DefenceSettings { group: string; logs: string }

const BOTH = {
  AZURE_DEFENCE_RECORDS: ["records", "a container of Azure's (https://<account>.blob.core.windows.net/<container>)", CONTAINER],
  AZURE_DEFENCE_IDENTITY: ["identity", "the client id of a managed identity", /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i],
} as const;
const JOB = {
  ...BOTH,
  AZURE_DEFENCE_GROUP: ["group", "a resource group (/subscriptions/<id>/resourceGroups/<name>)", /^\/subscriptions\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/resourceGroups\/[\w.()-]{1,90}$/i],
  AZURE_DEFENCE_LOGS: ["logs", "the name of a workspace", /^[A-Za-z0-9][A-Za-z0-9-]{2,61}[A-Za-z0-9]$/],
} as const;

function read<T>(env: Record<string, string | undefined>, settings: Record<string, readonly [string, string, RegExp]>): T | null {
  const at = (name: string): string => env[name]?.trim() ?? "", problems: string[] = [], out: Record<string, string> = {};
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_DEFENCE_") && at(n)).sort();
  if (!set.length) return null;
  for (const name of set) if (!Object.hasOwn(settings, name)) problems.push(`${name} is no setting of the look at Microsoft's findings`);
  for (const [name, [key, what, right]] of Object.entries(settings)) {
    if (!at(name)) problems.push(`${name} is not set, and another setting of the look at Microsoft's findings is (${what})`);
    else if (!right.test(at(name))) problems.push(`${name} is not ${what}`);
    else out[key] = at(name);
  }
  if (problems.length) throw new SettingsRefusedHere(problems);
  return out as T;
}

/** The server's. Null: this part is off. Wrong: a SettingsRefusedHere with every problem at once, by name and never by value. */
export const readDefenceSettings = (env: Record<string, string | undefined>): DefenceSettings | null => read<DefenceSettings>(env, BOTH);
/** The job's: there is no "off" for it. */
export function readLookSettings(env: Record<string, string | undefined>): LookSettings {
  const s = read<LookSettings>(env, JOB);
  if (!s) throw new SettingsRefusedHere([`${Object.keys(JOB).join(", ")} are not set`]);
  return s;
}
