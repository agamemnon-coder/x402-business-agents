// The quarantine of a file the malware scan refused (P11-029; src/lib/fileScan.ts, src/ap/avScanner.ts). Before, a
// refused file was dropped with an error and nothing was kept for a person to look at; now its bytes are kept apart,
// never parsed, read or served, and a person reviews it: deletes it, or keeps it as evidence (an incident, a supplier
// whose mailbox was taken over). There is no way to release a quarantined file into the payables: the supplier sends a
// clean copy, which goes through the scan like any file.
//
// Safe keeping: the bytes are written under <payables dir>/quarantine/, one file per SHA-256 named <sha>.quarantined
// (no extension a viewer opens), the folder 0700 and the file 0600; nothing in Purser opens that folder except this
// module, to delete. The row holds only what the scan found and where the file came from (its name and sender are
// text anyone could write: clipped and stored as data, shown as data). A held file is purged after HELD_DAYS, a kept one
// after KEPT_DAYS; the row stays (what was refused, when, and who decided), its bytes gone. At most MAX_HELD files are
// held: past that the oldest held one is purged first, so a flood of bad mail cannot fill the disk.
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";

export const HELD_DAYS = 30;
export const KEPT_DAYS = 365;
export const MAX_HELD = 200;
const DAY = 86_400_000;

const TABLE = "CREATE TABLE IF NOT EXISTS ap_file_quarantine (id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, filename TEXT NOT NULL, source TEXT NOT NULL, sender TEXT, finding TEXT NOT NULL, bytes INTEGER NOT NULL, received_at TEXT NOT NULL, status TEXT NOT NULL, purge_after TEXT NOT NULL, decided_by TEXT, decided_at TEXT, note TEXT, purged_at TEXT)";

export interface QuarantinedFile { id: string; sha256: string; filename: string; source: string; sender: string | null; finding: string; bytes: number; received_at: string; status: "HELD" | "KEPT" | "DELETED"; purge_after: string; decided_by: string | null; decided_at: string | null; note: string | null; purged_at: string | null }

// eslint-disable-next-line no-control-regex
const clip = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n);
const dirOf = (payablesDir: string) => join(payablesDir, "quarantine");
const pathOf = (payablesDir: string, sha: string) => join(dirOf(payablesDir), `${sha}.quarantined`);

function removeBytes(db: DB, payablesDir: string, row: { id: string; sha256: string }, now: Date): void {
  // Another row may hold the same bytes (the same file refused twice): the file goes with the last of them.
  const others = (db.prepare("SELECT COUNT(*) AS n FROM ap_file_quarantine WHERE sha256 = ? AND id <> ? AND purged_at IS NULL").get(row.sha256, row.id) as { n: number }).n;
  if (others === 0) rmSync(pathOf(payablesDir, row.sha256), { force: true });
  db.prepare("UPDATE ap_file_quarantine SET purged_at = ? WHERE id = ?").run(now.toISOString(), row.id);
}

/** Keeps a refused file apart for a person to review. Never throws past the refusal it records: a full disk keeps the row. */
export function quarantineFile(db: DB, payablesDir: string, f: { bytes: Uint8Array; filename: string; source: string; sender?: string | null; finding: string }, now: Date): string {
  purgeQuarantine(db, payablesDir, now);
  const sha = createHash("sha256").update(f.bytes).digest("hex");
  // An e-mail that waits for the virus check is tried again and again (./inbox.ts ingestEmail): the same file, refused
  // for the same reason and still held, is one row, so its retries never push another held file out.
  const same = db.prepare("SELECT id FROM ap_file_quarantine WHERE sha256 = ? AND filename = ? AND source = ? AND sender IS ? AND finding = ? AND status = 'HELD' AND purged_at IS NULL LIMIT 1")
    .get(sha, clip(f.filename, 200), clip(f.source, 20), f.sender ? clip(f.sender, 200) : null, clip(f.finding, 300)) as { id: string } | undefined;
  if (same) return same.id;
  const id = `Q-${randomBytes(16).toString("base64url")}`;
  db.transaction(() => {
    // Bounded: the oldest held files go first.
    const held = db.prepare("SELECT id, sha256 FROM ap_file_quarantine WHERE status = 'HELD' AND purged_at IS NULL ORDER BY received_at, id").all() as { id: string; sha256: string }[];
    for (const r of held.slice(0, Math.max(0, held.length - MAX_HELD + 1))) removeBytes(db, payablesDir, r, now);
    db.prepare("INSERT INTO ap_file_quarantine (id, sha256, filename, source, sender, finding, bytes, received_at, status, purge_after) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'HELD', ?)")
      .run(id, sha, clip(f.filename, 200), clip(f.source, 20), f.sender ? clip(f.sender, 200) : null, clip(f.finding, 300), f.bytes.length, now.toISOString(), new Date(now.getTime() + HELD_DAYS * DAY).toISOString());
    audit(db, "system", "ap.file_quarantined", id, { sha256: sha, finding: clip(f.finding, 300), source: clip(f.source, 20), bytes: f.bytes.length }, now);
  })();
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
  db.exec(TABLE);
  return db.prepare("SELECT * FROM ap_file_quarantine ORDER BY received_at DESC, id").all() as QuarantinedFile[];
}

export const QuarantineDecision = z.strictObject({
  decision: z.enum(["delete", "keep"]),
  by: z.string().trim().min(1).max(80),
  note: z.string().trim().min(3).max(300),
});

/**
 * A person's decision on a held file: delete it (its bytes now), or keep it as evidence for KEPT_DAYS. Release is not
 * a decision: a quarantined file never reaches the payables.
 */
export function decideQuarantined(db: DB, payablesDir: string, id: string, input: unknown, now: Date): QuarantinedFile {
  const d = QuarantineDecision.parse(input);
  db.exec(TABLE);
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

/** Purges the bytes of every file past its time (held or kept). Returns how many. The runner calls it on its loop. */
export function purgeQuarantine(db: DB, payablesDir: string, now: Date): number {
  db.exec(TABLE);
  const due = db.prepare("SELECT id, sha256 FROM ap_file_quarantine WHERE purged_at IS NULL AND purge_after <= ?").all(now.toISOString()) as { id: string; sha256: string }[];
  db.transaction(() => { for (const r of due) removeBytes(db, payablesDir, r, now); })();
  return due.length;
}
