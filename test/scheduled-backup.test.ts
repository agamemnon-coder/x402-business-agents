// ASVS V8.1.5 and V8.1.6 (Level 3): while npm run up runs, the runner's ledger is backed up regularly, encrypted, and
// each backup is tested by opening it again and checking it is the whole database (src/ops/scheduledBackup.ts).
// Refusals first: no key, a backup that does not verify, a plan the environment gets wrong.
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { backupOnce, backupPlan, type BackupPlan } from "../src/ops/scheduledBackup.js";

function world() {
  const dir = mkdtempSync(join(tmpdir(), "bk-"));
  const ledger = join(dir, "kit11.sqlite");
  const db = openDb(ledger);
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_1', 'Bergtex', '3000', 'x', 'COBADEFFXXX', 'EUR', 'SWIFT')").run();
  db.close();
  const out = join(dir, "backups");
  mkdirSync(out);
  const plan: BackupPlan = { dir: out, everyMs: 3_600_000, keep: 2, to: null };
  return { dir, ledger, out, plan, env: { PURSER_LEDGER_KEY: randomBytes(32).toString("hex") } };
}

describe("regular, encrypted, tested backups of the runner's ledger", () => {
  it("refuses without a key: nothing in the clear is written", () => {
    const w = world();
    const r = backupOnce(w.plan, w.ledger, new Date("2026-12-05T10:00:00Z"), {});
    expect(r.ok).toBe(false);
    expect(readdirSync(w.out)).toEqual([]);
  });

  it("a backup that does not verify is a failure, kept for inspection", () => {
    const w = world();
    const fake = (argv: string[]) => (argv[0] === "seal" ? (writeFileSync(argv[2]!, "garbage"), 0) : 1);
    const r = backupOnce(w.plan, w.ledger, new Date("2026-12-05T10:00:00Z"), w.env, fake);
    expect(r).toMatchObject({ ok: false, deleted: [] });
    expect(readdirSync(w.out)).toHaveLength(1);
  });

  it("seals, verifies by opening it again, is not the ledger in the clear, and keeps the newest `keep`", () => {
    const w = world();
    const at = (h: number) => new Date(Date.UTC(2026, 11, 5, h));
    for (const h of [1, 2, 3]) expect(backupOnce(w.plan, w.ledger, at(h), w.env).ok).toBe(true);
    const files = readdirSync(w.out).sort();
    expect(files).toEqual(["ledger-2026-12-05T02-00-00-000Z.sealed", "ledger-2026-12-05T03-00-00-000Z.sealed"]);
    const bytes = readFileSync(join(w.out, files[1]!));
    expect(bytes.includes(Buffer.from("SQLite format 3"))).toBe(false);
    expect(bytes.includes(Buffer.from("Bergtex"))).toBe(false);
  });

  it("the plan: off without PURSER_BACKUP_DIR (said at start), refused for odd hours or counts", () => {
    expect(backupPlan({})).toMatchObject({ off: expect.stringMatching(/no scheduled ledger backup/) });
    expect(backupPlan({ PURSER_BACKUP_DIR: "/b", PURSER_BACKUP_HOURS: "0" })).toMatchObject({ off: expect.stringMatching(/PURSER_BACKUP_HOURS/) });
    expect(backupPlan({ PURSER_BACKUP_DIR: "/b", PURSER_BACKUP_KEEP: "x" })).toMatchObject({ off: expect.stringMatching(/PURSER_BACKUP_KEEP/) });
    expect(backupPlan({ PURSER_BACKUP_DIR: "/b" })).toEqual({ dir: "/b", everyMs: 86_400_000, keep: 14, to: null });
    expect(readFileSync(new URL("../src/cli/up.ts", import.meta.url), "utf8")).toMatch(/setInterval\(take, plan\.everyMs\)/);
  });
});
