// Microsoft 365 on the Node host (./m365.ts): its own settings, read and checked at the start. Without any of them the part is
// off and nothing of it is there. With some of them it refuses the start and names what is missing, never a value.

export const M365_NAMES = {
  tenant: "PURSER_AZURE_M365_TENANT",
  client: "PURSER_AZURE_M365_CLIENT_ID",
  secret: "PURSER_AZURE_M365_CLIENT_SECRET",
  identity: "PURSER_AZURE_M365_IDENTITY",
} as const;

export interface M365Settings {
  /** The directory whose people may connect: one directory's id, or "organizations" (any work account; the registration is then multitenant). */
  tenant: string;
  clientId: string;
  /** How Purser shows Microsoft that it is this registration: a client secret, or the token of a managed identity it trusts (no secret). */
  proof: { secret: string } | { identity: string };
}

export class M365SettingsRefused extends Error {
  constructor(readonly problems: string[]) {
    super(`Microsoft 365 is half set up: ${problems.join("; ")}`);
    this.name = "M365SettingsRefused";
  }
}

export const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The settings; null when none of them is there. */
export function readM365Settings(env: Record<string, string | undefined>): M365Settings | null {
  const at = (n: string): string => env[n]?.trim() ?? "";
  const { tenant, client, secret, identity } = M365_NAMES;
  if (![tenant, client, secret, identity].some(at)) return null;
  const problems: string[] = [];
  // "common" and "consumers" would let a private Microsoft account in: a company's mail is not there.
  if (!at(tenant)) problems.push(`${tenant} is not set (the directory's id, or organizations)`);
  else if (at(tenant) !== "organizations" && !GUID.test(at(tenant))) problems.push(`${tenant} is not a directory's id, and not organizations`);
  if (!at(client)) problems.push(`${client} is not set (the application's id in Microsoft Entra)`);
  else if (!GUID.test(at(client))) problems.push(`${client} is not an application's id`);
  if (at(secret) && at(identity)) problems.push(`${secret} and ${identity} are both set: one of the two`);
  else if (!at(secret) && !at(identity)) problems.push(`${secret} or ${identity} is not set: Microsoft gives no token without one of the two`);
  else if (at(identity) && !GUID.test(at(identity))) problems.push(`${identity} is not a managed identity's client id`);
  // The secret's own id stands beside its value in Entra and is easily taken for it.
  else if (at(secret) && (at(secret).length < 16 || GUID.test(at(secret)))) problems.push(`${secret} is not a client secret's value (its id is not the secret)`);
  if (problems.length) throw new M365SettingsRefused(problems);
  return { tenant: at(tenant).toLowerCase(), clientId: at(client).toLowerCase(), proof: at(secret) ? { secret: at(secret) } : { identity: at(identity).toLowerCase() } };
}
