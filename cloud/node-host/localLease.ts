// The lease in a file on this machine's own disk (./lease.ts LeaseStore): one row in a small SQLite file, changed in one
// transaction, so of two processes that ask at the same moment one gets it. A host that was killed leaves its row behind:
// the next one waits until its time is over. For hosts on one machine only: file locks of a network share are not relied on.
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type { LeaseStore } from "./lease.js";

export function localLease(path: string, now: () => number = Date.now): LeaseStore {
  const db = new Database(path);
  db.pragma("synchronous = FULL");
  // The journal stays and is written over: after the first time neither file asks the disk for room. On a full one the lease
  // is still renewed, given back and taken, so the host goes on, and a restart finds it, as with one kept elsewhere (./blobLease.ts).
  db.pragma("journal_mode = PERSIST");
  db.exec("CREATE TABLE IF NOT EXISTS lease (id INTEGER PRIMARY KEY CHECK (id = 1), token TEXT NOT NULL, until_ms INTEGER NOT NULL)");
  const take = db.transaction((ttlMs: number): string | null => {
    const row = db.prepare("SELECT until_ms FROM lease WHERE id = 1").get() as { until_ms: number } | undefined;
    if (row && row.until_ms > now()) return null;
    const token = randomUUID();
    db.prepare("INSERT INTO lease (id, token, until_ms) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET token = excluded.token, until_ms = excluded.until_ms").run(token, now() + ttlMs);
    return token;
  });
  return {
    acquire: async (ttlMs) => take.immediate(ttlMs),
    renew: async (token, ttlMs) => db.prepare("UPDATE lease SET until_ms = ? WHERE id = 1 AND token = ? AND until_ms > ?").run(now() + ttlMs, token, now()).changes === 1,
    release: async (token) => { db.prepare("DELETE FROM lease WHERE id = 1 AND token = ?").run(token); },
  };
}
