// A document read from a company's Durable Object storage as its engine reads it (cloud/src/engine/fileKey.ts), for tests
// that spoiled something in it: the engine's own answers say less about why.
import { engineFiles } from "../../cloud/src/engine/fileKey.js";
import type { Sql } from "../../cloud/src/store.js";
import type { DoStorage } from "../../src/db/doSql.js";

export async function openAsStored(storage: DoStorage, sql: Sql, tenantId: string, sha256: string): Promise<Buffer> {
  const state = {
    get: (k: string) => (storage.sql.exec("SELECT value FROM do_state WHERE key = ?", k).toArray()[0]?.value as string | undefined) ?? null,
    set: (k: string, v: string) => { storage.sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", k, v); },
  };
  const files = engineFiles({ storage, sql, tenantId, state });
  await files.enter();
  try { return files.docs.get(`do:${sha256}`); } finally { await files.leave(); }
}
