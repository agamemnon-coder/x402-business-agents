// The settings of the ledger nobody can rewrite (./evidence.ts), read and checked at the start. Without any of them the part is
// off. With one of the two, or a wrong or misspelled one, it refuses the start and says which, never a value.
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SettingsRefusedHere } from "../settings.js";
import { LEDGER_AUDIENCE, LEDGER_NAME } from "./evidenceLedger.js";

const NAMES = { ledger: "AZURE_EVIDENCE_LEDGER", identity: "AZURE_EVIDENCE_IDENTITY" } as const;
export interface EvidenceSettings {
  /** The ledger's name in Azure: https://<name>.confidential-ledger.azure.com. */
  ledger: string;
  /** The client id of the managed identity that may write in it. */
  identity: string;
}

export function readEvidenceSettings(env: Record<string, string | undefined>): EvidenceSettings | null {
  const at = (n: string): string => env[n]?.trim() ?? "", problems: string[] = [];
  const known: readonly string[] = Object.values(NAMES);
  for (const n of Object.keys(env).sort()) if (n.startsWith("AZURE_EVIDENCE_") && at(n) && !known.includes(n)) problems.push(`${n} is no setting of this server`);
  const ledger = at(NAMES.ledger), identity = at(NAMES.identity);
  if (ledger || identity || problems.length) {
    if (!ledger) problems.push(`${NAMES.ledger} is not set (the name of the ledger)`);
    else if (!LEDGER_NAME.test(ledger)) problems.push(`${NAMES.ledger} is not the name of a ledger alone, in small letters (no address)`);
    if (!identity) problems.push(`${NAMES.identity} is not set (the client id of the server's managed identity)`);
    else if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(identity)) problems.push(`${NAMES.identity} is not the client id of a managed identity`);
  }
  if (problems.length) throw new SettingsRefusedHere(problems);
  return ledger ? { ledger, identity } : null;
}

/** Its token: made before the environment is emptied (../settings.ts keepOnly), since what the identity is asked with is in it. */
export const evidenceToken = (s: EvidenceSettings): TokenSource => managedIdentity({ resource: LEDGER_AUDIENCE, clientId: s.identity });
