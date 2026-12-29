// The Teams app on the Node host (./teams.ts): its own settings, read and checked at the start. Without any of them the part is
// off and nothing of it is there. With some of them it refuses the start and names what is missing, never a value.
// A registration of its own in Entra, apart from Microsoft 365's (./m365Settings.ts): this one has no right at Microsoft Graph at
// all, so its secret opens nobody's mail or files.
import { GUID } from "./m365Settings.js";

export const TEAMS_NAMES = {
  tenant: "PURSER_AZURE_TEAMS_TENANT",
  client: "PURSER_AZURE_TEAMS_CLIENT_ID",
  secret: "PURSER_AZURE_TEAMS_CLIENT_SECRET",
  identity: "PURSER_AZURE_TEAMS_IDENTITY",
  notices: "PURSER_AZURE_TEAMS_NOTICES",
} as const;

export interface TeamsSettings {
  /** The one directory whose people may use it. Never "organizations": a token of another directory is not looked at. */
  tenant: string;
  clientId: string;
  /** How Purser shows Microsoft that it is this registration: a client secret, or the token of a managed identity it trusts. */
  proof: { secret: string } | { identity: string };
  /** Whether there is an Azure Bot behind it, so messages can be sent (infra/azure/services/teams.bicep). */
  notices: boolean;
}

export class TeamsSettingsRefused extends Error {
  constructor(readonly problems: string[]) {
    super(`the Teams app is half set up: ${problems.join("; ")}`);
    this.name = "TeamsSettingsRefused";
  }
}

/** The settings; null when none of them is there. */
export function readTeamsSettings(env: Record<string, string | undefined>): TeamsSettings | null {
  const at = (n: string): string => env[n]?.trim() ?? "";
  const { tenant, client, secret, identity, notices } = TEAMS_NAMES;
  if (!Object.values(TEAMS_NAMES).some(at)) return null;
  const problems: string[] = [];
  for (const [n, what] of [[tenant, "directory's id"], [client, "application's id in Microsoft Entra"]] as const) {
    if (!at(n)) problems.push(`${n} is not set (the ${what})`); else if (!GUID.test(at(n))) problems.push(`${n} is not a ${what}`);
  }
  if (at(secret) && at(identity)) problems.push(`${secret} and ${identity} are both set: one of the two`);
  else if (!at(secret) && !at(identity)) problems.push(`${secret} or ${identity} is not set: Microsoft gives no token without one of the two`);
  else if (at(identity) && !GUID.test(at(identity))) problems.push(`${identity} is not a managed identity's client id`);
  // The secret's own id stands beside its value in Entra and is easily taken for it.
  else if (at(secret) && (at(secret).length < 16 || GUID.test(at(secret)))) problems.push(`${secret} is not a client secret's value (its id is not the secret)`);
  if (at(notices) && at(notices) !== "bot") problems.push(`${notices} is bot, or left out`);
  if (problems.length) throw new TeamsSettingsRefused(problems);
  return { tenant: at(tenant).toLowerCase(), clientId: at(client).toLowerCase(), proof: at(secret) ? { secret: at(secret) } : { identity: at(identity).toLowerCase() }, notices: at(notices) === "bot" };
}
