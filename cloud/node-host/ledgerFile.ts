// Opens one SQLite file that money depends on, or refuses. Not as src/db/open.ts opens the runner's: better-sqlite3 is
// built so that in WAL mode a power loss can drop the last commit, and that commit can be the payout row written
// SUBMITTING just before the bank is called. So here, for every file:
//   journal_mode = DELETE     a rollback journal: a commit is in the file itself, not in a second one beside it
//   synchronous = EXTRA       a commit has reached the disk, the end of its journal too, before the next line runs
//   locking_mode = EXCLUSIVE  taken at the open and kept until the close: no other process reads or writes the file
//   temp_store = MEMORY       nothing is set aside in another file
//   timeout 0                 a file someone else holds is refused at once, never waited for
// A file that is not ours, is damaged, or was here before and is gone or empty now is refused: a new, empty ledger in its
// place would know nothing of what was paid.
import Database from "better-sqlite3";
import { lstatSync } from "node:fs";
import { oneNameOnly } from "../../src/db/fileId.js";
import { logEvent } from "../src/log.js";

/** "PURS", in the file's own header: written when this host makes a file, and asked of every file it opens. */
const APPLICATION_ID = 0x50555253;

export class LedgerRefused extends Error {
  /** Only that another process holds the file now: that passes. Every other reason is for a person to judge. */
  readonly held: boolean;
  constructor(file: string, why: string, cause?: unknown) {
    super(`${file} is not opened: ${why}; nothing is paid from it`, cause === undefined ? undefined : { cause });
    this.name = "LedgerRefused";
    this.held = (cause as { code?: unknown } | null | undefined)?.code === "SQLITE_BUSY";
  }
}

/** `known`: this host made the file before, so it must be there. `name`: what the file is called in a refusal. */
export function openLedgerFile(path: string, o: { name: string; known: boolean }): Database.Database {
  const there = lstatSync(path, { throwIfNoEntry: false });
  const fresh = !there || (there.isFile() && there.size === 0);
  if (there && !there.isFile()) throw new LedgerRefused(o.name, "it is not a plain file");
  if (fresh && o.known) throw new LedgerRefused(o.name, there ? "it is empty, and it was not before" : "it is gone, and it was here before");
  let db: Database.Database | null = null;
  try {
    oneNameOnly(path);
    db = new Database(path, { timeout: 0 });
    const one = (pragma: string) => db!.pragma(pragma, { simple: true });
    one("locking_mode = EXCLUSIVE");
    // The lock itself; a journal that a killed process left is rolled back here.
    db.exec("BEGIN EXCLUSIVE");
    db.exec("COMMIT");
    if (one("journal_mode = DELETE") !== "delete") throw new Error("its journal could not be set");
    one("synchronous = EXTRA");
    one("foreign_keys = ON");
    // What is deleted is overwritten, and no journal keeps a copy of it.
    one("secure_delete = ON");
    // What SQLite sets aside for a large sort or a change of many rows: no file of its own, in a container that has no folder for it.
    one("temp_store = MEMORY");
    one("journal_size_limit = 0");
    if (one("synchronous") !== 3 || one("locking_mode") !== "exclusive" || one("foreign_keys") !== 1 || one("temp_store") !== 2) throw new Error("its safety settings did not hold");
    if (fresh) one(`application_id = ${APPLICATION_ID}`);
    if (one("application_id") !== APPLICATION_ID) throw new Error("it is not a file of this host");
    const found = one("integrity_check(1)");
    if (found !== "ok") throw new Error(`it is damaged (${String(found).slice(0, 200)})`);
    return db;
  } catch (e) {
    db?.close();
    const code = (e as { code?: unknown }).code;
    const why = code === "SQLITE_BUSY" ? "another process holds it" : code === "SQLITE_NOTADB" || code === "SQLITE_CORRUPT" ? "it is damaged" : e instanceof Error ? e.message : String(e);
    throw new LedgerRefused(o.name, why, e);
  }
}

/** An SQLite error in the words Cloudflare gives it, which the engine and the cloud's code read: "<message>: SQLITE_X (extended: SQLITE_X_Y)". */
export function cloudflareWords(e: unknown): unknown {
  const code = (e as { code?: unknown } | null)?.code;
  if (!(e instanceof Error) || typeof code !== "string" || !code.startsWith("SQLITE_")) return e;
  const primary = code.split("_").slice(0, 2).join("_");
  return new Error(`${e.message}: ${primary}${primary === code ? "" : ` (extended: ${code})`}`, { cause: e });
}

/** After one of these the file, or this handle on it, is not to be trusted any more. */
const BROKEN = /^SQLITE_(IOERR|CORRUPT|NOTADB|READONLY|CANTOPEN|PROTOCOL)/;

/** Closed for good by the first error of the disk or the file itself: what reached the disk is known again only at the next open. */
export class FileLatch {
  private why: string | null = null;
  /** `failed`: told once, with the name of the file, when it was an error that shut it and not the host itself. */
  constructor(private readonly name: string, private readonly failed: (file: string) => void = () => undefined) {}
  get shut(): boolean { return this.why !== null; }
  /** Throws once the file failed. */
  check(): void { if (this.why) throw new Error(`${this.name} is closed (${this.why}); nothing was done`); }
  /** Looks at an error of SQLite's. */
  see(e: unknown): void { if (BROKEN.test(String((e as { code?: unknown } | null)?.code ?? ""))) this.shutFor("its file failed, and a restart has to look at it first", e); }
  shutFor(why: string, e?: unknown): void {
    if (this.why) return;
    this.why = why;
    if (e === undefined) return;
    logEvent("error", "node_host_file_failed", { file: this.name, error: e });
    this.failed(this.name);
  }
}
