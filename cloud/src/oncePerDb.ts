// What a module sets up once per database in an isolate: its tables (CREATE ... IF NOT EXISTS).
// Only that it is done is remembered, never the pending promise. A Worker's promise belongs to the request that made
// it: when that request ends first (its visitor left), the promise never settles, and every later request waiting on it
// failed until the isolate was gone (21 December 2026, production). Two requests at once may both run the statements,
// which changes nothing the second time.
import type { Sql } from "./store.js";

/** Runs the statements in one round trip the first time each database is seen; a failure is thrown and tried again. */
export function oncePerDb(statements: readonly string[]): (sql: Sql) => Promise<void> {
  const done = new WeakSet<Sql>();
  return async (sql) => {
    if (done.has(sql)) return;
    await sql.batch(statements.map((s) => ({ sql: s })));
    done.add(sql);
  };
}
