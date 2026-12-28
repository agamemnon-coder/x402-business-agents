// One rehearsal of a whole restore (P15-023; docs/ops/backup-and-restore.md, "The whole rehearsal"), on made-up data and in
// one command: a company with thousands of paid bills copies itself as it does at night, is lost, and is put back from that
// copy. Then what a person must know before anything is paid again:
//   1. the copy opens with the owner's key alone, and every row and the whole audit chain are as they were sealed;
//   2. bill by bill, what the ledger says is paid is what the bank paid: one bill lost, changed or doubled fails it. What was
//      paid after the copy is named, each one: those are the bills somebody must look at, and never pay again unseen;
//   3. who lost access after the copy gets none back (cloud/src/accessKept.ts, as cloud:time-travel does it);
//   4. a payment that was cut off is finished with one transfer, never two (src/e2e/restoreDrill.ts, the real executor);
//   5. how old the copy was and how long it all took, beside the goals of the page above, with the commit and the versions.
// With a scratch database's name it ends with the platform's own point-in-time restore on that one. A production database's
// name is refused before anything runs. No network otherwise, no money; the bank is the repository's stand-in or a list.
import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { ACCESS_KINDS, ACCESS_READS, endAgainSql, type AccessRow } from "../../cloud/src/accessKept.js";
import { copyEngine } from "../../cloud/src/engine/nightlyCopy.js";
import { drill as platformDrill, checkName, PRODUCTION, TimeTravelRefused, type Exec } from "../../cloud/scripts/d1TimeTravel.js";
import { audit, verifyAuditChain } from "../audit/log.js";
import { generateRecipient, publicKeyFile } from "../crypto/pqenc/keys.js";
import type { DoCursor, DoStorage } from "../db/doSql.js";
import { openDb, type DB } from "../db/open.js";
import { runRestoreDrill } from "../e2e/restoreDrill.js";
import { fromCents, toCents } from "../lib/money.js";
import { BACKUP_FORMAT, backupSigner, BackupRefused, type Destination } from "./offsiteBackup.js";
import { openNightly } from "./platformCopy.js";

/** The goals of docs/ops/backup-and-restore.md, "Targets": test/restore-rehearsal.test.ts holds the two together. */
export const GOALS = { rpo_hours: 1, rto_hours: 4 } as const;
export interface BankPayment { request_id: string; amount: string; currency: string; paid_at: string }
export interface Compared {
  same: number;
  /** Paid at the bank before the copy, and not in the restored ledger: a paid bill the restore lost. */
  lost: string[];
  /** Another amount or currency, or not paid in the ledger. */
  different: string[];
  /** Paid in the ledger and unknown to the bank. */
  unknown_at_bank: string[];
  /** Paid after the copy: not in it, and to be looked at before anything is paid. */
  after_copy: string[];
}

/** Every payment of the bank beside the restored ledger, by the request id both know it by. */
export function comparePaid(db: Pick<DB, "prepare">, bank: readonly BankPayment[], takenAt: string): Compared {
  const rows = new Map((db.prepare("SELECT request_id, amount, currency, status FROM transfers").all() as { request_id: string; amount: string; currency: string; status: string }[]).map((r) => [r.request_id, r]));
  const out: Compared = { same: 0, lost: [], different: [], unknown_at_bank: [], after_copy: [] }, seen = new Set<string>();
  for (const b of bank) {
    const r = rows.get(b.request_id);
    if (seen.has(b.request_id)) { out.different.push(b.request_id); continue; }
    seen.add(b.request_id);
    if (!r) { (b.paid_at > takenAt ? out.after_copy : out.lost).push(b.request_id); continue; }
    if (r.status !== "PAID" || r.currency !== b.currency || toCents(r.amount) !== toCents(b.amount)) { (b.paid_at > takenAt && r.status !== "PAID" ? out.after_copy : out.different).push(b.request_id); continue; }
    out.same++;
  }
  for (const r of rows.values()) if (r.status === "PAID" && !seen.has(r.request_id)) out.unknown_at_bank.push(r.request_id);
  return out;
}

export interface RehearsalStep { id: string; what: string; pass: boolean; detail: string; ms: number }
export interface Rehearsal {
  run: "restore-rehearsal"; at: string; bills: number; pass: boolean; steps: RehearsalStep[];
  copy_age_hours: number; restored_ms: number; whole_ms: number;
  goals: { rpo_hours: number; rto_hours: number; rpo_met: boolean; rto_met: boolean };
  versions: { commit: string | null; node: string; sqlite: string; copy_format: string };
  simulated: string[];
}
export interface RehearsalOptions {
  bills?: number; commit?: string | null; now?: Date; copyAgeHours?: number; log?: (l: string) => void;
  /** The platform's own restore too, on this scratch database, with these commands. */
  database?: string; exec?: Exec;
  /** Tests: harm done to the bucket's files, or to the restored ledger, that the rehearsal must see. */
  harm?: { files?: (files: Map<string, Uint8Array>) => void; ledger?: (db: DB) => void };
}
export const SIMULATED = [
  "The company, its bills and its people are made up; the bank it is compared with is the list of what this rehearsal paid.",
  "The bucket is memory in this process. The engine's own code makes the copy, over a stand-in of a Durable Object's storage.",
  "The time of a real restore also holds what a person does: finding the keys, reading the runbook, asking the bank for its list.",
  "The payment that was cut off runs through the real executor on the repository's stand-in of Airwallex (npm run drill:restore).",
];

/** An object's storage over this ledger, for the copy: reads and its own notes. */
function storageOf(db: DB): DoStorage {
  const cursor = (columns: string[], rows: unknown[][]): DoCursor => {
    const objects = () => rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]])));
    return { columnNames: columns, rowsRead: rows.length, rowsWritten: 0, toArray: objects, raw: () => rows, [Symbol.iterator]: () => objects()[Symbol.iterator]() } as unknown as DoCursor;
  };
  return { transactionSync: (f) => db.transaction(f)(), sql: { exec: (q, ...v) => {
    const st = db.prepare(q);
    if (!st.reader) { st.run(...v); return cursor([], []); }
    return cursor(st.columns().map((c) => c.name), (st.raw().all(...v) as unknown[][]).map((r) => r.map((x) => (Buffer.isBuffer(x) ? new Uint8Array(x).buffer : x))));
  } } };
}

const COMPANY = "t_rehearsal01", HOUR = 3_600_000;

/** Thousands of paid bills, one a minute up to the copy, and a few after it: the ledger, and the bank's own list of them. */
function books(db: DB, bills: number, taken: Date): { bank: BankPayment[]; pay: (n: number, at: Date) => void } {
  const bank: BankPayment[] = [];
  const inv = db.prepare("INSERT INTO invoices (invoice_no, vendor, iban_sha256, bic, amount, currency, due_date, doc_sha256, status) VALUES (?, ?, ?, '', ?, 'EUR', '2026-12-31', ?, 'PAID')");
  const tr = db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, ?, 'EUR', 'SEPA', '0.00', 'PAID', ?, ?)");
  const pay = (n: number, at: Date) => {
    const id = `rehearsal-${String(n).padStart(6, "0")}`, amount = fromCents(100_00 + ((n * 7919) % 900_000)), iso = at.toISOString();
    inv.run(id, `Supplier ${n % 40} (made up)`, "0".repeat(64), amount, "0".repeat(64));
    tr.run(`tr-${id}`, id, id, amount, "0".repeat(64), iso);
    audit(db, "system", "transfer.paid", `tr-${id}`, { invoice_no: id, amount, currency: "EUR" }, at);
    bank.push({ request_id: id, amount, currency: "EUR", paid_at: iso });
  };
  db.transaction(() => { for (let n = 1; n <= bills; n++) pay(n, new Date(taken.getTime() - (bills - n + 1) * 60_000)); })();
  return { bank, pay };
}

/** Who has access before the copy and who still has it after: the database put back, then the removals done again. */
function accessPart(): { back: number; ended: number; kept: number } {
  const db = new Database(":memory:");
  try {
    db.exec(readFileSync(resolve(import.meta.dirname, "../../cloud/migrations/0001_init.sql"), "utf8"));
    const at = "2026-12-01T00:00:00.000Z";
    db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES (?, 'rehearsal', 'Rehearsal Co (made up)', ?)").run(COMPANY, at);
    for (const [id, role] of [["u_owner", "owner"], ["u_left", "clerk"]]) db.prepare("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)").run(COMPANY, id, "Somebody (made up)", role, at);
    for (const id of ["k_kept", "k_revoked"]) db.prepare("INSERT INTO api_keys (tenant_id, id, name, secret_sha256, scopes, created_at, created_by) VALUES (?, ?, 'made up', ?, 'read', ?, 'u_owner')").run(COMPANY, id, id.padEnd(64, "0"), at);
    const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name));
    const read = (): AccessRow[] => ACCESS_KINDS.filter((k) => tables.has(ACCESS_READS[k].table)).flatMap((k) => { try { return (db.prepare(ACCESS_READS[k].sql).all() as Omit<AccessRow, "kind">[]).map((r) => ({ kind: k, ...r })); } catch { return []; } });
    const copy = db.serialize();
    // After the copy: a person left and a key was revoked. That is who has access now.
    db.prepare("UPDATE users SET erased_at = ? WHERE id = 'u_left'").run(at);
    db.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = 'k_revoked'").run(at);
    const now = read(), restored = new Database(copy);
    try {
      const who = () => ACCESS_KINDS.filter((k) => ["person", "api_key"].includes(k)).flatMap((k) => (restored.prepare(ACCESS_READS[k].sql).all() as { ref: string }[]).map((r) => r.ref));
      const back = who().filter((r) => ["u_left", "k_revoked"].includes(r)).length;
      for (const s of endAgainSql(now, { at: "2026-12-02T00:00:00.000Z", tables })) restored.exec(s);
      return { back, ended: 2 - who().filter((r) => ["u_left", "k_revoked"].includes(r)).length, kept: who().filter((r) => ["u_owner", "k_kept"].includes(r)).length };
    } finally { restored.close(); }
  } finally { db.close(); }
}

export async function runRehearsal(o: RehearsalOptions = {}): Promise<Rehearsal> {
  // Before anything else: never a production database, whatever the rest is.
  if (o.database !== undefined && PRODUCTION.has(checkName(o.database))) throw new TimeTravelRefused(`${o.database} is a production database: a rehearsal runs on a scratch one only`);
  const bills = o.bills ?? 5_000, log = o.log ?? (() => undefined), steps: RehearsalStep[] = [], t0 = performance.now();
  if (!Number.isInteger(bills) || bills < 10 || bills > 50_000) throw new BackupRefused("--bills is a whole number from 10 to 50000");
  const now = o.now ?? new Date(), age = o.copyAgeHours ?? 14, taken = new Date(now.getTime() - age * HOUR);
  const step = async (id: string, what: string, f: () => Promise<{ pass: boolean; detail: string }>): Promise<boolean> => {
    const t = performance.now();
    let r: { pass: boolean; detail: string };
    try { r = await f(); } catch (e) { r = { pass: false, detail: e instanceof Error ? e.message : String(e) }; }
    steps.push({ id, what, ...r, ms: Math.round(performance.now() - t) });
    log(`${r.pass ? "PASS" : "FAIL"}  ${id}: ${what}. ${r.detail}`);
    return r.pass;
  };
  const dir = mkdtempSync(join(tmpdir(), "purser-rehearsal-")), files = new Map<string, Uint8Array>();
  const owner = generateRecipient(), seed = new Uint8Array(randomBytes(32)), signer = backupSigner(seed);
  let db: DB | null = openDb(join(dir, "engine.sqlite")), back: DB | null = null, restored_ms: number;
  try {
    db.exec("CREATE TABLE do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
    db.prepare("INSERT INTO do_state (key, value) VALUES ('tenant', ?)").run(COMPANY);
    const { bank, pay } = books(db, bills, taken), live = db, before = bank.length;
    await step("copy", `the engine with ${bills} paid bills copies itself, sealed to the owner's key`, async () => {
      const setting = JSON.stringify({ worker: "purser-cloud", to: publicKeyFile(owner), signing_seed: Buffer.from(seed).toString("base64url"), endpoint: "https://rehearsal.invalid.example", bucket: "rehearsal", region: "eu-central-1", access_key_id: "none", secret_access_key: "none" });
      await copyEngine(storageOf(live), COMPANY, setting, async (url, init) => { files.set(new URL(url).pathname.split("/").at(-1)!, new Uint8Array(init.body as unknown as Uint8Array)); return new Response("", { status: 200 }); }, taken);
      return { pass: files.size === 3, detail: `${files.size} files, ${[...files.values()].reduce((n, b) => n + b.length, 0)} bytes` };
    });
    for (let n = 1; n <= 5; n++) pay(bills + n, new Date(taken.getTime() + n * 60_000));
    db.close(); db = null;
    o.harm?.files?.(files);
    const t = performance.now(), dest = { describe: "the rehearsal's bucket", list: async () => [...files.keys()], get: async (n: string) => { const b = files.get(n); if (!b) throw new BackupRefused(`no ${n}`); return b; } } as unknown as Destination;
    const opened = await step("restore", "the company is gone; the copy opens with the owner's key, every row and the audit chain as they were sealed", async () => {
      const r = await openNightly({ dest, secret: owner, signer, database: "purser-cloud", now }, COMPANY);
      back = r.db as unknown as DB;
      return { pass: r.rows >= bills * 3, detail: `${r.rows} rows of ${r.taken_at}` };
    });
    if (opened && back) {
      const ledger = back as DB;
      o.harm?.ledger?.(ledger);
      await step("chain", "the restored audit chain is whole from its first row", async () => { const c = verifyAuditChain(ledger); return { pass: c.ok, detail: c.ok ? `${c.rows} rows` : `breaks at row ${c.seq}` }; });
      await step("bank", "every bill the ledger says is paid is paid at the bank, once and for that amount", async () => {
        const c = comparePaid(ledger, bank, taken.toISOString());
        const wrong = c.lost.length + c.different.length + c.unknown_at_bank.length;
        return { pass: wrong === 0 && c.same === before && c.after_copy.length === bank.length - before,
          detail: `${c.same} the same, ${c.lost.length} lost, ${c.different.length} different, ${c.unknown_at_bank.length} unknown at the bank; ${c.after_copy.length} paid after the copy, to look at first: ${c.after_copy.slice(0, 5).join(", ")}` };
      });
    }
    restored_ms = Math.round(performance.now() - t);
    await step("access", "who lost access after the copy gets none back, and who has it keeps it", async () => { const a = accessPart(); return { pass: a.back === 2 && a.ended === 2 && a.kept === 2, detail: `${a.back} came back with the copy, ${a.ended} ended again, ${a.kept} kept` }; });
    await step("payout", "a payment that was cut off is finished with one transfer, on the restored ledger", async () => {
      const r = await runRestoreDrill(), bad = r.steps.filter((s) => !s.pass);
      return { pass: bad.length === 0, detail: bad.length ? `failed: ${bad.map((s) => s.id).join(", ")}` : `${r.steps.length} steps of npm run drill:restore, no second transfer` };
    });
    if (o.database !== undefined) await step("platform", `the platform's own restore to a minute, on the scratch database ${o.database}`, async () => {
      if (!o.exec) throw new TimeTravelRefused("no commands of the platform were given");
      const r = await platformDrill(o.exec, o.database!);
      return { pass: r.pass, detail: `back to ${r.bookmark_before}` };
    });
  } finally {
    db?.close(); (back as DB | null)?.close();
    rmSync(dir, { recursive: true, force: true });
  }
  const whole_ms = Math.round(performance.now() - t0), sqlite = (() => { const d = new Database(":memory:"); try { return (d.prepare("SELECT sqlite_version() AS v").get() as { v: string }).v; } finally { d.close(); } })();
  return {
    run: "restore-rehearsal", at: now.toISOString(), bills, pass: steps.every((s) => s.pass), steps, copy_age_hours: age, restored_ms, whole_ms,
    goals: { ...GOALS, rpo_met: age <= GOALS.rpo_hours, rto_met: whole_ms <= GOALS.rto_hours * HOUR },
    versions: { commit: o.commit ?? null, node: process.version, sqlite, copy_format: BACKUP_FORMAT }, simulated: SIMULATED,
  };
}
