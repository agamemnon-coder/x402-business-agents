// npm run awx-payee-facts: before the check of the payee at the bank (src/policy/payeeAtBank.ts) is relied on, what the
// Airwallex sandbox really answers to it (src/airwallex/payeeFacts.ts). Uses the sandbox keys in your environment, reads
// only (GET), makes nothing, writes no file (but Purser's own call count, where AIRWALLEX_CALL_LOG names one), and prints fixed words and field names: never a name, number, id or key.

import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { Airwallex, fromEnv } from "../airwallex/client.js";
import { sandboxFacts, sandboxOnly } from "../airwallex/payeeFacts.js";
import type { DB } from "../db/open.js";
import { oneNameOnly } from "../db/fileId.js";

try { sandboxOnly(process.env); } catch (e) { console.error((e as Error).message); process.exit(2); }
let db: DB | null = null;
try {
  const cfg = fromEnv();
  if (!cfg) { console.error("needs the Airwallex sandbox keys (AIRWALLEX_CLIENT_ID and AIRWALLEX_API_KEY); nothing was read"); process.exit(2); }
  // The client itself refuses any address but the sandbox's.
  const api = new Airwallex(cfg);
  const path = process.env.KIT11_DB ?? "data/kit11.sqlite";
  if (existsSync(path)) { oneNameOnly(path); db = new Database(path, { readonly: true, fileMustExist: true }) as unknown as DB; }
  for (const line of await sandboxFacts((p, q) => api.call("GET", p, undefined, q), db)) console.log(line);
} catch { console.error("stopped: the keys, the ledger on this computer or an answer of Airwallex could not be used"); process.exitCode = 1; } finally { db?.close(); }
