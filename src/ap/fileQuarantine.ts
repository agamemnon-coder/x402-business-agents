// The quarantine of a file the malware scan refused (P11-029; src/lib/fileScan.ts, src/ap/avScanner.ts). Before, a
// refused file was dropped with an error and nothing was kept for a person to look at; now its bytes are kept apart,
// never parsed, read or served, and a person reviews it: deletes it, or keeps it as evidence (an incident, a supplier
// whose mailbox was taken over). The supplier sends a clean copy, which goes through the scan like any file.
//
// 25 Dec 2026: a file that only could not be checked in full (another file inside it, a lock, a part that does not open:
// RELEASABLE) may be let in by a signed-in person of Purser Cloud (toRelease below, src/engine/host.ts letFileIn), and on a
// runner by a passkey over its SHA-256 (./letInSigned.ts). It is
// then filed as any document and always held: the finding released_file stays on its invoice through every check, and
// ends only with an owner's passkey over exactly that hold (./holdClearance.ts). What runs by itself, a virus, or a
// file that is two things at once is never let in by anybody.
//
// Safe keeping: a ledger with its own document store (./docStore.ts: a company's engine in Purser Cloud) keeps the bytes
// there, encrypted under the company's own key as its documents are; else they are written under <payables
// dir>/quarantine/, one file per SHA-256 named <sha>.quarantined (no extension a viewer opens), the folder 0700 and the
// file 0600. Nothing in Purser opens them except this module, to delete or to release. The row holds only what the scan
// found and where the file came from (its name and sender are text anyone could write: clipped and stored as data, shown
// as data). A held file is purged after HELD_DAYS, a kept one after KEPT_DAYS; the row stays (what was refused, when, and
// who decided), its bytes gone. At most MAX_HELD files and MAX_HELD_BYTES are held: past that the oldest held one is
// purged first, so a flood of bad mail cannot fill the disk.
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { audit } from "../audit/log.js";
import { DocUnopenable } from "../db/ledgerSeal.js";
import type { DB } from "../db/open.js";
import { refusalOf, type FileRefusal } from "../lib/fileRefusal.js";
import { docStoreOf } from "./docStore.js";
import type { IncomingDocument } from "./inbox.js";

export const HELD_DAYS = 30;
export const KEPT_DAYS = 365;
export const MAX_HELD = 200;
export const MAX_HELD_BYTES = 200 * 1024 * 1024;
/** The refusals a person may let a file in after: it could not be checked in full, and nothing bad was found in it. */
export const RELEASABLE: ReadonlySet<FileRefusal> = new Set(["inside", "locked", "unchecked"]);
const DAY = 86_400_000;

const TABLE = "CREATE TABLE IF NOT EXISTS ap_file_quarantine (id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, filename TEXT NOT NULL, source TEXT NOT NULL, sender TEXT, finding TEXT NOT NULL, bytes INTEGER NOT NULL, received_at TEXT NOT NULL, status TEXT NOT NULL, purge_after TEXT NOT NULL, decided_by TEXT, decided_at TEXT, note TEXT, purged_at TEXT, path TEXT, carry_json TEXT, invoice_id TEXT)";
/** The table, with the columns a ledger from before 25 Dec 2026 lacks. */
function ready(db: DB): void {
  db.exec(TABLE);
  const has = new Set((db.prepare("PRAGMA table_info(ap_file_quarantine)").all() as { name: string }[]).map((c) => c.name));
  for (const c of ["path", "carry_json", "invoice_id", "let_in_json"]) if (!has.has(c)) db.exec(`ALTER TABLE ap_file_quarantine ADD COLUMN ${c} TEXT`);
}

export interface QuarantinedFile { id: string; sha256: string; filename: string; source: string; sender: string | null; finding: string; bytes: number; received_at: string; status: "HELD" | "KEPT" | "DELETED" | "RELEASED"; purge_after: string; decided_by: string | null; decided_at: string | null; note: string | null; purged_at: string | null; path: string | null; carry_json: string | null; invoice_id: string | null }

/** What the inbox knew of the file besides its bytes: who sent its mail and what that said. Kept so that letting it in forgets no reason to hold it. */
export type Carry = Partial<Pick<IncomingDocument, "mime" | "meta" | "mail" | "message" | "collects">>;

// eslint-disable-next-line no-control-regex
const clip = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n);
const dirOf = (payablesDir: string) => join(payablesDir, "quarantine");
const pathOf = (payablesDir: string, sha: string) => join(dirOf(payablesDir), `${sha}.quarantined`);

function removeBytes(db: DB, payablesDir: string, row: Pick<QuarantinedFile, "id" | "sha256" | "path">, now: Date): void {
  // Another row may hold the same bytes (the same file refused twice): the file goes with the last of them.
  const others = (db.prepare("SELECT COUNT(*) AS n FROM ap_file_quarantine WHERE sha256 = ? AND id <> ? AND purged_at IS NULL").get(row.sha256, row.id) as { n: number }).n;
  if (others === 0) {
    const store = docStoreOf(db);
    if (!store) rmSync(pathOf(payablesDir, row.sha256), { force: true });
    // The same bytes may be a filed document too (one let in): that one is a document's now, and stays.
    else if (!db.prepare("SELECT 1 FROM ap_documents WHERE sha256 = ?").get(row.sha256)) { if (row.path) store.drop?.(row.path); }
  }
  db.prepare("UPDATE ap_file_quarantine SET purged_at = ?, carry_json = NULL WHERE id = ?").run(now.toISOString(), row.id);
}

/**
 * Keeps a refused file apart for a person to review. A full disk keeps the row; a store that has no key now throws, with
 * nothing recorded: its e-mail is taken again later, and a row whose file is lost would say it was looked after. The same
 * file from the same mail again (that mail was tried twice) is the one held already. `rowOnly`: nobody there can look at
 * it (a visitor's test company), so its bytes are not kept.
 */
export function quarantineFile(db: DB, payablesDir: string, f: { bytes: Uint8Array; filename: string; source: string; sender?: string | null; finding: string; carry?: Carry; rowOnly?: boolean }, now: Date): string {
  purgeQuarantine(db, payablesDir, now);
  const sha = createHash("sha256").update(f.bytes).digest("hex");
  const name = clip(f.filename, 200), from = clip(f.source, 20), sender = f.sender ? clip(f.sender, 200) : null, finding = clip(f.finding, 300), carry = f.rowOnly ? null : JSON.stringify(f.carry ?? {});
  // An e-mail that waits for the virus check is tried again and again (./inbox.ts ingestEmail): the same file, refused
  // for the same reason and still held, is one row, so its retries never push another held file out.
  const was = db.prepare("SELECT id FROM ap_file_quarantine WHERE sha256 = ? AND filename = ? AND source = ? AND sender IS ? AND finding = ? AND carry_json IS ? AND status = 'HELD' AND purged_at IS " + (f.rowOnly ? "received_at" : "NULL")).get(sha, name, from, sender, finding, carry) as { id: string } | undefined;
  if (was) return was.id;
  const id = `Q-${randomBytes(16).toString("base64url")}`, store = docStoreOf(db);
  if (!f.rowOnly) db.transaction(() => {
    // Bounded, in number and in bytes: the oldest held files go first.
    const held = db.prepare("SELECT id, sha256, path, bytes FROM ap_file_quarantine WHERE status = 'HELD' AND purged_at IS NULL ORDER BY received_at, id").all() as Pick<QuarantinedFile, "id" | "sha256" | "path" | "bytes">[];
    let n = held.length + 1, size = held.reduce((sum, r) => sum + r.bytes, f.bytes.length);
    for (const r of held) {
      if (n <= MAX_HELD && size <= MAX_HELD_BYTES) break;
      removeBytes(db, payablesDir, r, now);
      n--; size -= r.bytes;
    }
  })();
  // Outside of any transaction, as the inbox does: a store may open one of its own.
  let path: string | null = null, lost = f.rowOnly ? now.toISOString() : null;
  if (store && !f.rowOnly) try { path = store.put(sha, f.bytes); } catch (e) { if (e instanceof DocUnopenable) throw e; lost = now.toISOString(); }
  db.transaction(() => {
    db.prepare("INSERT INTO ap_file_quarantine (id, sha256, filename, source, sender, finding, bytes, received_at, status, purge_after, carry_json, path, purged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'HELD', ?, ?, ?, ?)")
      .run(id, sha, name, from, sender, finding, f.bytes.length, now.toISOString(), new Date(now.getTime() + HELD_DAYS * DAY).toISOString(), carry, path, lost);
    audit(db, "system", "ap.file_quarantined", id, { sha256: sha, finding, source: from, bytes: f.bytes.length }, now);
  })();
  if (store || f.rowOnly) return id;
  try {
    mkdirSync(dirOf(payablesDir), { recursive: true, mode: 0o700 });
    chmodSync(dirOf(payablesDir), 0o700);
    const p = pathOf(payablesDir, sha);
    if (!existsSync(p)) writeFileSync(p, f.bytes, { mode: 0o600, flag: "wx" });
  } catch {
    // The row says what was refused; without the bytes there is nothing to review but nothing unsafe either.
    db.prepare("UPDATE ap_file_quarantine SET purged_at = ? WHERE id = ?").run(now.toISOString(), id);
  }
  return id;
}

/** The quarantine, newest first: what a person reviews. */
export function quarantinedFiles(db: DB): QuarantinedFile[] {
  ready(db);
  return db.prepare("SELECT * FROM ap_file_quarantine ORDER BY received_at DESC, id").all() as QuarantinedFile[];
}

export const QuarantineDecision = z.strictObject({
  decision: z.enum(["delete", "keep"]),
  by: z.string().trim().min(1).max(80),
  note: z.string().trim().min(3).max(300),
});

/**
 * A person's decision on a held file: delete it (its bytes now), or keep it as evidence for KEPT_DAYS. Letting one in is
 * no decision of this kind: that goes through the inbox and its checks (toRelease, released).
 */
export function decideQuarantined(db: DB, payablesDir: string, id: string, input: unknown, now: Date): QuarantinedFile {
  const d = QuarantineDecision.parse(input);
  ready(db);
  return db.transaction(() => {
    const row = db.prepare("SELECT * FROM ap_file_quarantine WHERE id = ?").get(id) as QuarantinedFile | undefined;
    if (!row) throw new Error(`no quarantined file ${id}`);
    if (row.status !== "HELD") throw new Error(`${id} is ${row.status.toLowerCase()} already`);
    if (d.decision === "delete") {
      db.prepare("UPDATE ap_file_quarantine SET status = 'DELETED', decided_by = ?, decided_at = ?, note = ? WHERE id = ?").run(d.by, now.toISOString(), d.note, id);
      if (!row.purged_at) removeBytes(db, payablesDir, row, now);
    } else {
      db.prepare("UPDATE ap_file_quarantine SET status = 'KEPT', decided_by = ?, decided_at = ?, note = ?, purge_after = ? WHERE id = ?").run(d.by, now.toISOString(), d.note, new Date(now.getTime() + KEPT_DAYS * DAY).toISOString(), id);
    }
    audit(db, "human", d.decision === "delete" ? "ap.quarantine_deleted" : "ap.quarantine_kept", id, { by: d.by, note: d.note, sha256: row.sha256 }, now);
    return db.prepare("SELECT * FROM ap_file_quarantine WHERE id = ?").get(id) as QuarantinedFile;
  })();
}

/** Purges the bytes of every file past its time (held or kept). Returns how many. The engine calls it with every sync, the runner with its autopilot and with every file it refuses. */
export function purgeQuarantine(db: DB, payablesDir: string, now: Date): number {
  ready(db);
  const due = db.prepare("SELECT id, sha256, path FROM ap_file_quarantine WHERE purged_at IS NULL AND purge_after <= ?").all(now.toISOString()) as Pick<QuarantinedFile, "id" | "sha256" | "path">[];
  db.transaction(() => { for (const r of due) removeBytes(db, payablesDir, r, now); })();
  return due.length;
}

/** Whether a person may let this file in: held, its bytes still there, and refused only because it could not be checked. */
export const mayRelease = (q: Pick<QuarantinedFile, "status" | "purged_at" | "finding">): boolean =>
  q.status === "HELD" && !q.purged_at && RELEASABLE.has(refusalOf(q.finding));

export const ReleaseAsked = z.strictObject({ by: z.string().trim().min(1).max(100), note: z.string().trim().min(10).max(300), actor: z.literal("human") });

/** The file a person asked to let in, with its bytes checked against their hash. Refused: anything mayRelease refuses. */
export function toRelease(db: DB, payablesDir: string, id: string, input: unknown, now: Date): { file: QuarantinedFile; bytes: Buffer; carry: Carry; by: string; note: string } {
  const a = ReleaseAsked.parse(input);
  purgeQuarantine(db, payablesDir, now);
  const file = db.prepare("SELECT * FROM ap_file_quarantine WHERE id = ?").get(id) as QuarantinedFile | undefined;
  if (!file) throw new Error(`no quarantined file ${id}`);
  if (file.status !== "HELD") throw new Error(`${id} is ${file.status.toLowerCase()} already`);
  if (file.purged_at) throw new Error(`the bytes of ${id} are gone: ask the supplier to send the file again`);
  if (!mayRelease(file)) throw new Error(`${id} is never let in (${file.finding}): ask the supplier for a plain PDF`);
  const store = docStoreOf(db), bytes = store ? store.get(file.path ?? "") : readFileSync(pathOf(payablesDir, file.sha256));
  if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) throw new Error(`the bytes kept for ${id} are not the file that was refused; it is not let in`);
  return { file, bytes, carry: JSON.parse(file.carry_json ?? "{}") as Carry, by: a.by, note: a.note };
}

/** After the inbox filed it: the row says who let it in and as which invoice. Its bytes are the filed document's now. */
export function released(db: DB, id: string, a: { by: string; note: string; invoiceId: string | null }, now: Date): void {
  const done = db.prepare("UPDATE ap_file_quarantine SET status = 'RELEASED', decided_by = ?, decided_at = ?, note = ?, invoice_id = ?, purged_at = ?, carry_json = NULL WHERE id = ? AND status = 'HELD'").run(a.by, now.toISOString(), a.note, a.invoiceId, now.toISOString(), id);
  if (done.changes) audit(db, "human", "ap.quarantine_released", id, { by: a.by, note: a.note, invoice_id: a.invoiceId }, now);
}
