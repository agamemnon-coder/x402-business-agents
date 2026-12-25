// The quarantine of a file the malware scan refused (P11-029, src/ap/fileQuarantine.ts): kept apart, never filed or
// read, reviewed by a person (deleted, or kept as evidence), purged on time, bounded in number. Breaks if a refused
// file is filed or dropped unseen, if it lands anywhere but the 0700 quarantine folder under a name no viewer opens, if
// a decision can be made twice or without who and why, if anything releases it, or if its bytes outlive their time.
import { existsSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decideQuarantined, HELD_DAYS, KEPT_DAYS, MAX_HELD, purgeQuarantine, quarantinedFiles, quarantineFile } from "../src/ap/fileQuarantine.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { openDb } from "../src/db/open.js";
import { eicarForTests } from "../src/lib/fileScan.js";

const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const NOW = new Date("2026-12-12T09:00:00Z");
const DAY = 86_400_000;
const evil = () => Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog /OpenAction << /S /JavaScript /JS (x) >> >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`, "latin1");

describe("the quarantine of refused files", () => {
  it("keeps a refused file apart, unread and unfiled, under a name no viewer opens, 0600 in a 0700 folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "quar-"));
    const db = openDb(":memory:");
    const deps: InboxDeps = { dir, reader: parserOnly, avEnv: {}, now: () => NOW };
    await expect(ingestDocument(db, deps, { bytes: evil(), filename: "invoice.pdf", source: "email", meta: { from: "Mallory <m@example.invalid>" } })).rejects.toThrow(/refused by the malware scan.*kept apart for review as Q-/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_documents").get()).toEqual({ n: 0 });
    const [q] = quarantinedFiles(db);
    expect(q).toMatchObject({ status: "HELD", filename: "invoice.pdf", sender: "Mallory <m@example.invalid>", source: "email", finding: "a PDF with active content (/JavaScript)", purged_at: null });
    expect(Date.parse(q!.purge_after) - NOW.getTime()).toBe(HELD_DAYS * DAY);
    expect(readdirSync(join(dir, "quarantine"))).toEqual([`${q!.sha256}.quarantined`]);
    expect(statSync(join(dir, "quarantine")).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, "quarantine", `${q!.sha256}.quarantined`)).mode & 0o777).toBe(0o600);
    expect(db.prepare("SELECT event FROM audit_log WHERE event = 'ap.file_quarantined'").all()).toHaveLength(1);
  });

  it("refuses a decision without who and why, a release, a second decision, or an unknown id; delete removes the bytes now", () => {
    const dir = mkdtempSync(join(tmpdir(), "quar-"));
    const db = openDb(":memory:");
    const id = quarantineFile(db, dir, { bytes: Buffer.from(eicarForTests()), filename: "x.pdf", source: "upload", finding: "the EICAR anti-malware test signature" }, NOW);
    const sha = quarantinedFiles(db)[0]!.sha256;
    expect(() => decideQuarantined(db, dir, id, { decision: "delete", by: "", note: "checked" }, NOW)).toThrow();
    expect(() => decideQuarantined(db, dir, id, { decision: "delete", by: "Anna", note: "" }, NOW)).toThrow();
    expect(() => decideQuarantined(db, dir, id, { decision: "release", by: "Anna", note: "looks fine to me" }, NOW)).toThrow();
    expect(() => decideQuarantined(db, dir, "Q-nope", { decision: "delete", by: "Anna", note: "checked it" }, NOW)).toThrow(/no quarantined file/);
    expect(decideQuarantined(db, dir, id, { decision: "delete", by: "Anna", note: "the test file, not a supplier's" }, NOW)).toMatchObject({ status: "DELETED", decided_by: "Anna", purged_at: NOW.toISOString() });
    expect(existsSync(join(dir, "quarantine", `${sha}.quarantined`))).toBe(false);
    expect(() => decideQuarantined(db, dir, id, { decision: "keep", by: "Bob", note: "keep it after all" }, NOW)).toThrow(/deleted already/);
  });

  it("keeps one as evidence for its longer time, then purges every file past its time; the row stays", () => {
    const dir = mkdtempSync(join(tmpdir(), "quar-"));
    const db = openDb(":memory:");
    const kept = quarantineFile(db, dir, { bytes: Buffer.from("a"), filename: "a.pdf", source: "email", finding: "f" }, NOW);
    const held = quarantineFile(db, dir, { bytes: Buffer.from("b"), filename: "b.pdf", source: "email", finding: "f" }, NOW);
    decideQuarantined(db, dir, kept, { decision: "keep", by: "Anna", note: "the supplier's mailbox was taken over: evidence" }, NOW);
    expect(purgeQuarantine(db, dir, new Date(NOW.getTime() + HELD_DAYS * DAY - 1))).toBe(0);
    expect(purgeQuarantine(db, dir, new Date(NOW.getTime() + HELD_DAYS * DAY))).toBe(1);
    const rows = new Map(quarantinedFiles(db).map((r) => [r.id, r]));
    expect(rows.get(held)!.purged_at).not.toBeNull();
    expect(rows.get(kept)!.purged_at).toBeNull();
    expect(purgeQuarantine(db, dir, new Date(NOW.getTime() + KEPT_DAYS * DAY))).toBe(1);
    expect(readdirSync(join(dir, "quarantine"))).toEqual([]);
    expect(quarantinedFiles(db)).toHaveLength(2);
  });

  it("holds at most MAX_HELD files: a flood purges the oldest first; one file refused twice is kept until its last row goes", () => {
    const dir = mkdtempSync(join(tmpdir(), "quar-"));
    const db = openDb(":memory:");
    for (let i = 0; i < MAX_HELD + 5; i++) quarantineFile(db, dir, { bytes: Buffer.from(`file ${i}`), filename: `${i}.pdf`, source: "email", finding: "f" }, new Date(NOW.getTime() + i));
    expect(readdirSync(join(dir, "quarantine"))).toHaveLength(MAX_HELD);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ap_file_quarantine WHERE purged_at IS NULL").get()).toEqual({ n: MAX_HELD });
    const e = mkdtempSync(join(tmpdir(), "quar-"));
    const db2 = openDb(":memory:");
    const a = quarantineFile(db2, e, { bytes: Buffer.from("same"), filename: "1.pdf", source: "email", finding: "f" }, NOW);
    quarantineFile(db2, e, { bytes: Buffer.from("same"), filename: "2.pdf", source: "email", finding: "f" }, NOW);
    decideQuarantined(db2, e, a, { decision: "delete", by: "Anna", note: "the first copy" }, NOW);
    expect(readdirSync(join(e, "quarantine"))).toHaveLength(1);
  });

  // An e-mail stays queued while the virus check is away (src/cloudsync/client.ts): 200 retries pushed every other held file out.
  it("the same file tried again and again is one row, and pushes no other held file out; once decided on, it is a new one", () => {
    const dir = mkdtempSync(join(tmpdir(), "quar-")), db = openDb(":memory:");
    const other = quarantineFile(db, dir, { bytes: evil(), filename: "evil.pdf", source: "email", sender: "Mallory", finding: "f" }, NOW);
    const again = (i: number) => quarantineFile(db, dir, { bytes: Buffer.from("bill"), filename: "bill.pdf", source: "email", sender: "Anna", finding: "the virus scanner did not answer; the file is not filed" }, new Date(NOW.getTime() + i));
    const id = again(1);
    for (let i = 2; i < MAX_HELD + 5; i++) expect(again(i)).toBe(id);
    expect(quarantinedFiles(db).map((q) => [q.id, q.purged_at])).toEqual([[id, null], [other, null]]);
    decideQuarantined(db, dir, id, { decision: "delete", by: "Anna", note: "looked at it" }, NOW);
    expect(again(999)).not.toBe(id);
  });
});
