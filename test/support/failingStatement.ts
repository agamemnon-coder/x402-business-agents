// Makes statements of one SQLite file fail as a disk does, for the Node host's tests (test/node-host-*.test.ts):
// better-sqlite3 throws an error with SQLite's code, and nothing of the statement was done.
import Database from "better-sqlite3";
import { vi } from "vitest";

/** `file`: how its path ends. `times`: how often, before it works again. `failed()`: how often it did. End it with vi.restoreAllMocks(). */
export function failingStatement(file: string, sql: RegExp, code: string, times = 1): { failed(): number; heal(): void } {
  const real = Database.prototype.prepare;
  let left = times, failed = 0;
  vi.spyOn(Database.prototype, "prepare").mockImplementation(function (this: Database.Database, text: string) {
    if (left > 0 && this.name.endsWith(file) && sql.test(text)) {
      left--; failed++;
      throw Object.assign(new Error(code === "SQLITE_FULL" ? "database or disk is full" : "disk I/O error"), { code });
    }
    return real.call(this, text);
  } as typeof real);
  return { failed: () => failed, heal: () => { left = 0; } };
}
