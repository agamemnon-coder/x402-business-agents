// Whose ledger a handle is (P14-002, ../lib/ledgerTag.ts): the host says it once, before anything is written.

import type { DB } from "../db/open.js";
import { sha256Hex } from "../lib/terms.js";
import { tagText } from "../lib/ledgerTag.js";

/** What a row carries for the company with this tenant id. */
export const tenantTag = (tenantId: string): string => sha256Hex(tagText(tenantId)).slice(0, 32);

const ledgers = new WeakMap<DB, string>();

/** Says whose ledger this is: every new audit row then names it, and no row of the log may name another. */
export function useLedgerTenant(db: DB, tenantId: string): void {
  ledgers.set(db, tenantTag(tenantId));
}

/** The tag this ledger's rows carry, or null where no host named a company. */
export const ledgerTag = (db: DB): string | null => ledgers.get(db) ?? null;
