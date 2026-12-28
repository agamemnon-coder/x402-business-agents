import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileId, oneNameOnly } from "./fileId.js";
import { prepareDb } from "./migrate.js";
import { handleOfFile } from "./sameLedger.js";
import { DEFAULT_LEDGER_PATH } from "../ops/ledgerPath.js";
// Every ledger the runner opens is governed by the full task-mandate gate (src/policy/aloneGate.ts): loading this module
// installs it. The cloud engine opens its ledgers elsewhere and carries the gate that fails closed instead.
import "../policy/taskMandates.js";
// Know your agent: on the runner, each principal gets its signing key pair when it is made (src/policy/agentIdentity.ts
// installs itself). The cloud engine does not load it, so the Worker carries none of the signing code.
import "../policy/agentIdentity.js";
// AP2 mandate chains (src/ap2/ledger.ts): the execution guard's check and the filing hook register themselves.
import "../ap2/ledger.js";
// What a card charge really cost, read from Airwallex's own events: the reader registers itself (src/airwallex/cardReader.ts).
import "../airwallex/cardEvents.js";
// AI provenance (docs/security/ai-provenance.md): the recorder registers itself on src/provenance/aiHook.ts.
import "../provenance/ai.js";

// The schema and its migrations live in ./migrate.ts, which imports nothing from Node: a Durable Object runs the same
// steps over its own SQLite (src/db/doSql.ts).
export { settlementsTable } from "./migrate.js";

export type DB = Database.Database;

const SCHEMA = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
/** Purser's own books: the stored general ledger (src/ledger/core.ts). */
const LEDGER = readFileSync(new URL("./ledger.sql", import.meta.url), "utf8");

/** Where the ledger is when KIT11_DB names no other file. */
export const DEFAULT_LEDGER = DEFAULT_LEDGER_PATH;

/** Opens (and creates) the ledger; a file with a second name (a hard link) is refused. Use ":memory:" in tests. */
export function openDb(path = process.env.KIT11_DB ?? DEFAULT_LEDGER): DB {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
    oneNameOnly(path);
  }
  const db = new Database(path);
  if (!db.memory) handleOfFile(db, fileId(path));
  // The runner, the agent API and the CLIs share one ledger: a writer waits for another instead of failing at once.
  // Set first, so that switching a new ledger to WAL, which needs a lock too, also waits for another opener.
  db.pragma("busy_timeout = 5000");
  walWithRetry(db);
  db.pragma("foreign_keys = ON");
  prepareDb(db, SCHEMA, LEDGER);
  return db;
}

/**
 * Switching a new ledger to WAL can return SQLITE_BUSY at once, without the busy handler, while another process is
 * switching the same file (CI run 41586612679: 1 of 4 concurrent openers failed). Retry for up to 5 s; any other error,
 * or still busy after that, is thrown.
 */
function walWithRetry(db: DB): void {
  const until = Date.now() + 5000;
  for (;;) {
    try { db.pragma("journal_mode = WAL"); return; } catch (e) {
      if ((e as { code?: string }).code !== "SQLITE_BUSY" || Date.now() >= until) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 + Math.floor(Math.random() * 50));
    }
  }
}
