// npm run cloud:time-travel: Purser Cloud's D1 point-in-time restore with D1 Time Travel (5 Dec; control B3;
// docs/ops/backup-and-restore.md). Time Travel restores a database IN PLACE to any minute of its window (30 days on
// Workers Paid, 7 on Free), so this script refuses what would be hard to undo:
//   - a production database (purser-cloud, purser-try) is restored only with --confirm repeating its name;
//   - a time in the future or outside the window, or a malformed bookmark, is refused before wrangler runs;
//   - before any restore it reads the database's current bookmark and prints it: the one command that undoes it;
//   - the keys to the companies' files (KEY_TABLES, each wrapped: no use without the Worker's secrets) do not go back with a
//     production database: they are copied to --keys-file before, no restore without that copy, and put back after. A key made
//     after the restore is never deleted by it: it is kept, and named where a person must look;
//   - the people erased and the companies closed after the restore point are read first and printed, by id, with the
//     undo command, before the restore runs: it takes the record of them back, and may fail half way;
//   - nor does what the database keeps of payments (PAYMENT_TABLES: which bills were paid, who stopped them, which approval
//     key is revoked, each company's key fingerprint): copied beside the keys to <keys-file>.payments, put back after;
//   - nor does anybody get back in (../src/accessKept.ts): who and what has access is read right before the restore, ids and
//     roles only, and written to <keys-file>.access as the statements that end, after it, all access that was not there;
//   - `drill` refuses every production database: it rehearses on a scratch one only, the copy and the put-back too.
// It runs wrangler (no shell; the Cloudflare token is wrangler's own, CLOUDFLARE_API_TOKEN, never passed here).
//
//   npm run cloud:time-travel -- info --database <name> [--timestamp <ISO>]
//   npm run cloud:time-travel -- restore --database <name> (--timestamp <ISO> | --bookmark <b>) [--confirm <name> --keys-file <new file outside any repository>] [--window-days 30]
//   npm run cloud:time-travel -- drill --database <scratch name> [--record <file.json>]
// Exit codes: 0 done, 1 refused or wrangler failed, 2 usage.

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { gitTreeOf } from "../../src/cli/sealedFiles.js";
import { KEY_PRINTS_TABLE } from "../src/engine/companyKeyKept.js";
import { FILED_TABLE } from "../src/engine/filedPayouts.js";
import { STOPS_TABLE } from "../src/engine/stopsKept.js";
import { REVOCATIONS_TABLE } from "../src/keylog/revocations.js";
import { SPEND_TABLE } from "../src/pilot.js";
import { ENDED_TABLE } from "../src/engine/approvalsKept.js";
import { SELF_PAY_KEPT_TABLE } from "../src/engine/selfPayKept.js";
import { SELF_PAY_RUNS_TABLE } from "../src/selfPayRun.js";
import { ACCESS_KINDS, ACCESS_READS, endAgainSql, type AccessKind, type AccessRow } from "../src/accessKept.js";

export const PRODUCTION = new Set(["purser-cloud", "purser-try"]);
export const DEFAULT_WINDOW_DAYS = 30;
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const BOOKMARK = /^[0-9a-f]{8}(?:-[0-9a-f]{4,}){2,}$/;
const CONFIG: Record<string, string> = { "purser-try": "cloud/wrangler.try.jsonc" };

export class TimeTravelRefused extends Error {}
export type Exec = (args: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

/** The Worker's pinned wrangler (worker/package.json; npm --prefix worker ci), run from the repository root. */
export const wranglerExec: Exec = (args) => new Promise((ok) => {
  const root = resolve(import.meta.dirname, "../..");
  execFile(resolve(root, "worker/node_modules/.bin/wrangler"), [...args], { cwd: root, maxBuffer: 8 << 20 }, (e, stdout, stderr) => ok({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, stdout: String(stdout), stderr: String(stderr) }));
});

const configOf = (db: string) => ["-c", CONFIG[db] ?? "cloud/wrangler.jsonc"];

export function checkName(db: string | undefined): string {
  if (!db || !NAME.test(db)) throw new TimeTravelRefused("--database: a D1 database name (lower case, digits, dashes)");
  return db;
}

/** A restore point: a bookmark, or a past time inside the window. */
export function checkPoint(p: { timestamp?: string; bookmark?: string }, now: Date, windowDays: number = DEFAULT_WINDOW_DAYS): { flag: string; value: string } {
  if (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > 30) throw new TimeTravelRefused("--window-days is a whole number of days from 1 to 30");
  if (!!p.timestamp === !!p.bookmark) throw new TimeTravelRefused("give exactly one of --timestamp <ISO time> or --bookmark <bookmark>");
  if (p.bookmark) {
    if (!BOOKMARK.test(p.bookmark)) throw new TimeTravelRefused("--bookmark is not a D1 bookmark");
    return { flag: "--bookmark", value: p.bookmark };
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/.test(p.timestamp!)) throw new TimeTravelRefused("--timestamp is an ISO time in UTC, e.g. 2026-12-05T09:30:00Z");
  const t = Date.parse(p.timestamp!);
  if (t > now.getTime()) throw new TimeTravelRefused("--timestamp is in the future");
  if (t < now.getTime() - windowDays * 86_400_000) throw new TimeTravelRefused(`--timestamp is older than the ${windowDays}-day Time Travel window`);
  return { flag: "--timestamp", value: new Date(t).toISOString() };
}

const InfoJson = z.object({ bookmark: z.string().regex(BOOKMARK) }).passthrough();

/** The bookmark wrangler names, from its JSON (--json) or, failing that, its text. */
export function bookmarkOf(stdout: string): string {
  try { return InfoJson.parse(JSON.parse(stdout)).bookmark; } catch { /* text output */ }
  const m = /bookmark[^0-9a-f]*([0-9a-f]{8}(?:-[0-9a-f]{4,}){2,})/i.exec(stdout);
  if (!m) throw new TimeTravelRefused("wrangler named no bookmark");
  return m[1]!;
}

async function must(exec: Exec, args: readonly string[]): Promise<string> {
  const r = await exec(args);
  if (r.code !== 0) throw new TimeTravelRefused(`wrangler ${args.slice(0, 3).join(" ")} failed (exit ${r.code}): ${r.stderr.trim().split("\n").slice(-2).join(" ").slice(0, 300)}`);
  return r.stdout;
}

export async function info(exec: Exec, db: string, timestamp?: string): Promise<string> {
  return bookmarkOf(await must(exec, ["d1", "time-travel", "info", db, ...(timestamp ? ["--timestamp", timestamp] : []), "--json", ...configOf(db)]));
}

export interface RestoreRecord { database: string; restored_to: { flag: string; value: string }; undo_bookmark: string; at: string; after: string[]; repeat?: Repeat | null; access?: { file: string; live: number; ended_again: boolean }; keys?: { file: string; put_back: boolean; missing: string[]; left: string[] }; payments?: { file: string; tables: string[]; put_back: boolean } }

/** The only keys to the companies' files (docs/security/key-management.md): a database put back in time has none for a file stored since. */
export const KEY_TABLES = ["tenant_deks", "sealed_files", "engine_file_keys"] as const;

type KeyTable = (typeof KEY_TABLES)[number];
const PRIMARY: Record<KeyTable, readonly string[]> = { tenant_deks: ["tenant_id", "id"], sealed_files: ["tenant_id", "blob_key", "fid"], engine_file_keys: ["tenant_id", "id"] };

/**
 * What D1 keeps of each company's payments because an engine that comes back older has forgotten it (24 Dec 2026): the
 * files made for the own bank, which invoices were paid by themselves and by which rule, what went to Airwallex, the stops, the revoked approval keys, the fingerprint of the
 * company's key. A database put back in time forgets it too, and with an engine from the same moment a bill is paid twice.
 * Of a row that is in both, the one of now wins; a row made after the restore stays. The signed anchors of the audit log
 * (engine_checkpoint_anchors) are not carried: an anchor and its signature are two rows that must be of one moment.
 */
export const PAYMENT_TABLES = ["filed_payouts", "awx_act_spend", "payment_stops", "approval_key_revocations", "approvals_ended", "engine_key_prints", "self_pay_runs", "self_pay_kept"] as const;
type PaymentTable = (typeof PAYMENT_TABLES)[number];
const PAYMENT_KEYS: Record<PaymentTable, readonly string[]> = { filed_payouts: ["tenant_id", "request_id"], awx_act_spend: ["key"], payment_stops: ["tenant_id", "stop_id"], approval_key_revocations: ["tenant_id", "credential_id"], approvals_ended: ["tenant_id", "terms_sha256"], engine_key_prints: ["tenant_id"], self_pay_runs: ["tenant_id", "invoice_id"], self_pay_kept: ["tenant_id"] };
/** Made again where the restore point is from before the table (each module makes its own on first use). */
const PAYMENT_DDL: Record<PaymentTable, string> = { filed_payouts: FILED_TABLE, awx_act_spend: SPEND_TABLE, payment_stops: STOPS_TABLE, approval_key_revocations: REVOCATIONS_TABLE, approvals_ended: ENDED_TABLE, engine_key_prints: KEY_PRINTS_TABLE, self_pay_runs: SELF_PAY_RUNS_TABLE, self_pay_kept: SELF_PAY_KEPT_TABLE };

/** Where the copy goes: a new file, never in a repository (this one, its main checkout seen from a worktree, or another). */
function checkKeysFile(file: string | undefined): string {
  if (!file) throw new TimeTravelRefused("--keys-file <new file>: where the keys to the companies' files are copied before a production database goes back");
  const f = resolve(file), tree = gitTreeOf(dirname(f));
  if (tree) throw new TimeTravelRefused(`--keys-file must be outside any repository (${tree} is one)`);
  if ([f, `${f}.payments`, `${f}.access`].some((x) => existsSync(x))) throw new TimeTravelRefused("--keys-file exists: give a new one");
  return f;
}

const query = (exec: Exec, db: string, sql: string) => must(exec, ["d1", "execute", db, "--remote", "--json", "--command", sql, ...configOf(db)]);
function rowsOf<T extends z.ZodType>(row: T, out: string, what: string): z.infer<T>[] {
  try { return z.array(z.object({ results: z.array(row) })).parse(JSON.parse(out)).flatMap((p) => p.results) as z.infer<T>[]; } catch { throw new TimeTravelRefused(`${what} could not be read: refused (fail closed)`); }
}

interface KeysCopy { file: string; at: string; missing: KeyTable[]; lines: Record<KeyTable, string[]>; payments: { file: string; tables: PaymentTable[] } | null }

/** One table's rows from wrangler's export, each as its columns and its VALUES clause; a line that is not a row stops. */
async function exportRows(exec: Exec, db: string, dir: string, from: string): Promise<{ cols: string[]; values: string }[]> {
  const f = join(dir, `${from}.sql`);
  await must(exec, ["d1", "export", db, "--remote", "--no-schema", "--table", from, "--output", f, ...configOf(db)]);
  const row = new RegExp(`^INSERT INTO "?${from}"? ?\\(([a-z0-9_", ]+)\\) ?(VALUES ?\\((?:'[^']*'|[^';])*\\));$`);
  return readFileSync(f, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !/^PRAGMA defer_foreign_keys ?= ?TRUE;$/i.test(l)).map((line) => {
    const m = row.exec(line);
    if (!m) throw new TimeTravelRefused(`the export of ${from} was not read (a line that is not one of its rows): nothing was restored`);
    return { cols: m[1]!.replaceAll('"', "").split(",").map((c) => c.trim()), values: m[2]! };
  });
}
const upsert = (t: string, key: readonly string[], x: { cols: string[]; values: string }) => `INSERT INTO ${t} (${x.cols.join(", ")}) ${x.values} ON CONFLICT(${key.join(", ")}) DO UPDATE SET ${x.cols.filter((c) => !key.includes(c)).map((c) => `${c} = excluded.${c}`).join(", ")}`;

/**
 * The three tables' rows as they are now, as SQL that puts them back. A row of now takes the place of its own older one; no
 * other row is touched, but that an older active data key is retired first (it still opens what it sealed). One engine has
 * one key: a key made after the restore stays, and restore() names it. A table the database says it does not have is
 * empty (a database from before migration 0045, or one a migration broke); any other failure stops. Nothing but rows is
 * taken from wrangler's export.
 */
async function copyKeys(exec: Exec, db: string, file: string, now: Date): Promise<KeysCopy> {
  const at = now.toISOString(), copy: KeysCopy = { file, at, missing: [], lines: { tenant_deks: [], sealed_files: [], engine_file_keys: [] }, payments: null };
  // tenant_deks_0045: the data keys, where migration 0045 stopped between its two last steps.
  const answer = rowsOf(z.object({ name: z.string() }), await query(exec, db, `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${[...KEY_TABLES, "tenant_deks_0045", ...PAYMENT_TABLES].map((t) => `'${t}'`).join(", ")})`), "the tables with the companies' keys and payments");
  const there = new Set(answer.map((r) => r.name));
  const dir = mkdtempSync(join(tmpdir(), "purser-keys-"));
  try {
    for (const t of KEY_TABLES) {
      const from = there.has(t) ? t : t === "tenant_deks" && there.has("tenant_deks_0045") ? "tenant_deks_0045" : null;
      if (!from) { copy.missing.push(t); continue; }
      for (const x of await exportRows(exec, db, dir, from)) copy.lines[t].push(`${upsert(t, PRIMARY[t], x)}${t === "engine_file_keys" ? ` WHERE engine_file_keys.created_at <= '${at}'` : ""};`);
    }
    if (copy.lines.tenant_deks.length) copy.lines.tenant_deks.unshift(`UPDATE tenant_deks SET state = 'retired', retired_at = COALESCE(retired_at, '${at}') WHERE state = 'active';`);
    writeFileSync(file, KEY_TABLES.flatMap((t) => copy.lines[t]).map((l) => `${l}\n`).join(""), { mode: 0o600, flag: "wx" });
    const kept: string[] = [], tables = PAYMENT_TABLES.filter((t) => there.has(t));
    for (const t of tables) kept.push(`${PAYMENT_DDL[t].replace(/\s*\n\s*/g, " ")};`, ...(await exportRows(exec, db, dir, t)).map((x) => `${upsert(t, PAYMENT_KEYS[t], x)};`));
    if (tables.length) {
      copy.payments = { file: `${file}.payments`, tables };
      writeFileSync(copy.payments.file, kept.map((l) => `${l}\n`).join(""), { mode: 0o600, flag: "wx" });
    }
    return copy;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Puts what the database keeps of payments back, on its own: a key in the way of the other file never stops it. The problem, or null. */
async function putPaymentsBack(exec: Exec, db: string, p: NonNullable<KeysCopy["payments"]>): Promise<string | null> {
  const args = ["d1", "execute", db, "--remote", "--file", p.file, ...configOf(db)];
  const r = await exec(args).catch((e: unknown) => ({ code: 1, stdout: "", stderr: e instanceof Error ? e.message : "wrangler did not run" }));
  return r.code === 0 ? null : `WHAT THE DATABASE KEEPS OF PAYMENTS IS NOT PUT BACK (${r.stderr.trim().split("\n").slice(-2).join(" ").slice(0, 300)}): it has forgotten the bills paid, the stops and the approval keys revoked after the restore point. Let no company pay or make a bank file until it is: keep ${p.file}, then: wrangler ${args.join(" ")}`;
}

interface AccessCopy { file: string; rows: AccessRow[] }

/** Who and what gets in now, read whole or not at all: a restore without it would let a removed person or key back in unseen. */
async function readAccess(exec: Exec, db: string, file: string): Promise<AccessCopy> {
  const tables = await tablesOf(exec, db), kinds = ACCESS_KINDS.filter((k) => tables.has(ACCESS_READS[k].table) && (k !== "person" || (tables.has("people_access") && tables.has("tenants"))));
  const row = z.object({ kind: z.enum(ACCESS_KINDS as [AccessKind, ...AccessKind[]]), t: z.string(), ref: z.string(), v: z.string() });
  // One command of several reads: a wrangler run each would leave seconds in which access changes unseen.
  const rows = kinds.length ? rowsOf(row, await query(exec, db, kinds.map((k) => `SELECT '${k}' AS kind, a.* FROM (${ACCESS_READS[k].sql}) a`).join("; ")), "who has access now") : [];
  return { file, rows };
}
const ACCESS_TABLES = [...new Set([...Object.values(ACCESS_READS).map((r) => r.table as string), "people_access", "tenants", "sessions", "security_events", "cfo_old_passkeys"])];
const tablesOf = async (exec: Exec, db: string): Promise<Set<string>> =>
  new Set(rowsOf(z.object({ name: z.string() }), await query(exec, db, `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${ACCESS_TABLES.map((t) => `'${t}'`).join(", ")})`), "the tables that say who has access").map((r) => r.name));

/** Ends, on the restored database, all access that was not there right before the restore. The problem, or null. */
async function endOldAccess(exec: Exec, db: string, a: AccessCopy, now: Date): Promise<string | null> {
  const by = `Until it is, whoever was removed after the restore point can sign in again: keep Purser Cloud closed (the platform freeze), then run this command again on the same point, or end each by hand (key.revoked, passkey.removed and access.change in the security log at the sink)`;
  let r: { code: number; stderr: string };
  try {
    const tables = await tablesOf(exec, db);
    if (!tables.has("users")) return null;
    writeFileSync(a.file, endAgainSql(a.rows, { at: now.toISOString(), tables }).map((l) => `${l};\n`).join(""), { mode: 0o600, flag: "wx" });
    r = await exec(["d1", "execute", db, "--remote", "--file", a.file, ...configOf(db)]);
  } catch (e) { return `WHO WAS REMOVED SINCE THE RESTORE POINT MAY HAVE ACCESS AGAIN (${e instanceof Error ? e.message.slice(0, 300) : "unknown"}). ${by}`; }
  return r.code === 0 ? null : `WHO WAS REMOVED SINCE THE RESTORE POINT MAY HAVE ACCESS AGAIN (${r.stderr.trim().split("\n").slice(-2).join(" ").slice(0, 300)}). ${by}, or: wrangler d1 execute ${db} --remote --file ${a.file} ${configOf(db).join(" ")}`;
}

/** Puts the copy back. left: rows made after the restore that a person looks at. problem: what the operator must read, or null. */
async function putKeysBack(exec: Exec, db: string, copy: KeysCopy): Promise<{ put_back: boolean; left: string[]; problem: string | null }> {
  if (!KEY_TABLES.some((t) => copy.lines[t].length)) return { put_back: true, left: [], problem: null };
  const args = ["d1", "execute", db, "--remote", "--file", copy.file, ...configOf(db)];
  const r = await exec(args).catch((e: unknown) => ({ code: 1, stdout: "", stderr: e instanceof Error ? e.message : "wrangler did not run" }));
  // Rows made since that are not in the copy: after a failure, the data keys that may be in its way; after a success, an
  // engine's key where the copy has another one for it.
  const t: KeyTable = r.code === 0 ? "engine_file_keys" : "tenant_deks";
  let left: string[] = [], unread = "";
  if (copy.lines[t].length) {
    try {
      const made = rowsOf(z.object({ tenant_id: z.string(), id: z.string(), wrapped: z.string() }), await query(exec, db, `SELECT tenant_id, id, wrapped, created_at AS made FROM ${t} WHERE created_at > '${copy.at}'`), "what was made after the restore");
      const has = (tenant: string, v: string) => copy.lines[t].some((l) => l.includes(`'${tenant}'`) && l.includes(`'${v}'`));
      left = t === "tenant_deks"
        ? made.filter((x) => !has(x.tenant_id, x.id)).map((x) => `${t} ${x.tenant_id} ${x.id}`)
        : made.filter((x) => has(x.tenant_id, "main") && !has(x.tenant_id, x.wrapped)).map((x) => `${t} ${x.tenant_id}`);
    } catch (e) { unread = ` Rows made after the restore could not be listed (${e instanceof Error ? e.message : "unknown"}): look for them (created_at after ${copy.at}).`; }
  }
  if (r.code !== 0) {
    return { put_back: false, left, problem: `THE KEYS TO THE COMPANIES' FILES ARE NOT PUT BACK (${r.stderr.trim().split("\n").slice(-2).join(" ").slice(0, 300)}): files stored after the restore point do not open until they are. Keep ${copy.file}. If the restore point is from before the tables existed, apply the migrations first (wrangler d1 migrations apply); then: wrangler ${args.join(" ")}.${left.length ? ` Made after the restore, and maybe in the way: ${left.join(", ")}. Never delete them: something may be sealed under them.` : ""}${unread}` };
  }
  if (left.length || unread) return { put_back: true, left, problem: `Keys made after the restore were left as they are where the copy has another one: ${left.join(", ") || "unknown"}.${unread} Such an engine's documents may not open: compare its row with the one in ${copy.file} before anything else, and keep both.` };
  return { put_back: true, left, problem: null };
}

const undoCommand = (db: string, bookmark: string, keys: boolean) => `UNDO: npm run cloud:time-travel -- restore --database ${db} --bookmark ${bookmark}${PRODUCTION.has(db) ? ` --confirm ${db}` : ""}${keys ? " --keys-file <another new file>" : ""}`;

/** Payouts must be paused before a production database moves back in time: both Airwallex action switches off. */
export const PAYOUT_SWITCHES = ["awx_act", "awx_act_try"] as const;

/** The switches as the database holds them (cloud/src/try/switches.ts: only "on" is on). A failed read refuses. */
export async function payoutsPaused(exec: Exec, db: string): Promise<{ paused: boolean; on: string[] }> {
  const out = await must(exec, ["d1", "execute", db, "--remote", "--json", "--command", `SELECT key, value FROM try_switches WHERE key IN (${PAYOUT_SWITCHES.map((k) => `'${k}'`).join(", ")})`, ...configOf(db)]);
  let rows: { key: string; value: string }[];
  try {
    const parsed = z.array(z.object({ results: z.array(z.object({ key: z.string(), value: z.string() })) })).parse(JSON.parse(out));
    rows = parsed.flatMap((p) => p.results);
  } catch { throw new TimeTravelRefused("the payout switches could not be read: refused (fail closed)"); }
  const on = rows.filter((r) => r.value === "on").map((r) => r.key);
  return { paused: on.length === 0, on };
}

export class PayoutsStillOn extends TimeTravelRefused {}

/** Writes "off" to both payout switches, then reads them back; anything but off is a loud failure (the restore is done). */
export async function forcePayoutsOff(exec: Exec, db: string, now: Date): Promise<void> {
  const iso = now.toISOString();
  const values = PAYOUT_SWITCHES.map((k) => `('${k}', 'off', '${iso}')`).join(", ");
  const write = await exec(["d1", "execute", db, "--remote", "--json", "--command", `INSERT INTO try_switches (key, value, updated_at) VALUES ${values} ON CONFLICT(key) DO UPDATE SET value = 'off', updated_at = excluded.updated_at`, ...configOf(db)]);
  let p: { paused: boolean; on: string[] } | null;
  try { p = await payoutsPaused(exec, db); } catch { p = null; }
  if (write.code !== 0 || !p?.paused) {
    throw new PayoutsStillOn(`THE RESTORE IS DONE, BUT THE PAYOUT SWITCHES ARE NOT CONFIRMED OFF (${p ? `on: ${p.on.join(", ")}` : "they could not be read back"}). Switch awx_act and awx_act_try off in the platform's switches NOW, before anything else, and check them; the restore brought back the switches of the restore point`);
  }
}

/** What the owner does after a restore: what the restored database has forgotten is put back, nothing re-sent. */
export const AFTER_RESTORE = [
  "The platform freeze: switch it on again now (the restore brought back the one of the restore point). What a company wrote while this command ran, between the copy and the restore (a bank file, a stop, a revoked key), is in neither. Deploy the Worker again, so every engine opens anew and writes its files, stops and revocations back, and only then lift the freeze.",
  "Payouts: awx_act and awx_act_try were written off right after the restore and read back off (the restore had brought back the switches of the restore point); leave them off. Each company's runner syncs again (its ledger is ahead); reconcile with Airwallex (npm run reconcile, on each runner) so every payout made after the restore point is adopted by its request id (src/payouts/requestId.ts), never sent again.",
  "Access, and every revocation: whoever and whatever was removed or revoked after the restore point was ended again right after the restore (people, passkeys, API keys, invites, linked sign-ins, passports, deputies, auditors' links, alerts and webhooks), and every session ended. A CFO whose passkey is younger than the restore point has none now, and one who is no longer the CFO stands deactivated: nobody approves in their place, so the company's owner invites a CFO again. Compare with the security log at the sink (key.revoked, passkey.removed, access.change), and look at what was ended while this command ran.",
  "The UNDO is a restore too, and follows the same rule: who got access after the restore point is not in the database as it is now, so an undo ends their access as well. After an undo, compare the people and passkeys with the .access file of this restore (it lists who had access before it) and invite again whoever should be there.",
  "Closings, purges and erasures: repeat every closing, purge and personal erasure made after the restore point (company.offboarded and the erasures in the security log at the sink, and the requests themselves): the restore brought those people and companies back.",
  "Own KMS keys: a company that set its own KMS key after the restore point sets the same key again (Settings, Security); until then its files stored since do not open.",
  "Spent nonces and one-time links: the sync channel's nonces (sync_channel_nonces) and used export links (export_links_used) went back in time; rotate each runner's sync key and let open export links expire (15 minutes) before switching payouts on.",
  "Then check GET /v1/health, each company's chains (npm run backup:offsite -- d1 on a fresh export), and only then switch awx_act on again.",
];

/** What a restore brings back that was asked to be gone: the people erased and the companies closed after the restore point, by id. */
export interface Repeat { since: string; erased: { company: string; person: string; at: string }[]; closed: { company: string; at: string }[]; /** Every company purged so far: when is not recorded, so each is looked at. Null: could not be read. */ purged: string[] | null }

/**
 * Read BEFORE the restore, since it takes the record of the erasures back with everything else (24 Dec 2026: until then
 * the operator was told to look them up in the log sink, which nobody has to have set). Ids and times, no name. A bookmark says no
 * time: then everything in the window. Null when it cannot be read: said loudly, never a reason to stop a restore.
 */
async function toRepeat(exec: Exec, db: string, since: string): Promise<Repeat | null> {
  try {
    const erased = rowsOf(z.object({ tenant_id: z.string(), subject: z.string(), done_at: z.string() }), await query(exec, db, `SELECT tenant_id, subject, done_at FROM erasures WHERE done_at >= '${since}' ORDER BY done_at`), "the erasures");
    const closed = rowsOf(z.object({ id: z.string(), closed_at: z.string() }), await query(exec, db, `SELECT id, closed_at FROM tenants WHERE closed_at >= '${since}' ORDER BY closed_at`), "the closed companies");
    // On its own: when this read fails, the two lists already in hand are not lost with it.
    let purged: string[] | null = null;
    try { purged = rowsOf(z.object({ id: z.string() }), await query(exec, db, "SELECT id FROM tenants WHERE name = '[purged]' ORDER BY id"), "the purged companies").map((r) => r.id); } catch { /* said in repeatLine */ }
    return { since, erased: erased.map((r) => ({ company: r.tenant_id, person: r.subject, at: r.done_at })), closed: closed.map((r) => ({ company: r.id, at: r.closed_at })), purged };
  } catch { return null; }
}
const repeatLine = (r: Repeat | null): string => !r
  ? "ERASURES: those made after the restore point could not be read before the restore. Look them up in the security log at the sink and in the register of requests, and do each again."
  : [!r.erased.length && !r.closed.length ? `Erasures: nobody was erased and no company closed since ${r.since}, as the database had it.`
    : `ERASURES, do each again after the restore (it brings them back): ${[...r.erased.map((e) => `person ${e.person} of company ${e.company} (${e.at})`), ...r.closed.map((x) => `company ${x.company}, closed ${x.at}`)].join("; ")}.`,
  ...(r.purged === null ? ["PURGED companies could not be read: after the restore, look for closed companies whose rows are back."] : r.purged.length ? [`PURGED companies, look at each: one purged after the restore point has its rows again until the daily job purges it once more: ${r.purged.join(", ")}.`] : [])].join(" ");

/** Reads the undo bookmark and what to erase again, shows both (`say`), and only then restores: a failure half way loses neither. A production database needs --confirm with its name. */
export async function restore(exec: Exec, o: { database: string; timestamp?: string; bookmark?: string; confirm?: string; keysFile?: string; windowDays?: number; now?: Date; say?: (line: string) => void }): Promise<RestoreRecord> {
  const db = checkName(o.database);
  const now = o.now ?? new Date();
  const point = checkPoint(o, now, o.windowDays);
  if (PRODUCTION.has(db) && o.confirm !== db) throw new TimeTravelRefused(`${db} is a production database: restoring it overwrites it in place. Repeat its name with --confirm ${db} to go on`);
  const keysFile = PRODUCTION.has(db) || o.keysFile ? checkKeysFile(o.keysFile) : null;
  if (PRODUCTION.has(db)) {
    // Money-path review, 5 Dec: never move a production database back while payouts can run on it.
    const p = await payoutsPaused(exec, db);
    if (!p.paused) throw new TimeTravelRefused(`payouts are on (${p.on.join(", ")}): switch them off in the platform's switches first, then restore`);
  }
  const undo = await info(exec, db);
  const copy = keysFile ? await copyKeys(exec, db, keysFile, now) : null;
  const access = keysFile ? await readAccess(exec, db, `${keysFile}.access`) : null;
  const again = PRODUCTION.has(db) ? await toRepeat(exec, db, point.flag === "--timestamp" ? point.value : new Date(now.getTime() - DEFAULT_WINDOW_DAYS * 86_400_000).toISOString()) : undefined;
  // stderr: seen at once, and never in the middle of the JSON this prints when it is done.
  const say = o.say ?? ((line: string) => console.error(line));
  say(undoCommand(db, undo, !!copy));
  if (again !== undefined) say(repeatLine(again));
  await must(exec, ["d1", "time-travel", "restore", db, point.flag, point.value, "--json", ...configOf(db)]);
  // Re-review, 5 Dec: try_switches lives in the same database, so the restore brought back the switches as they stood
  // at the restore point; one that was on then is on again. Switch both off at once, then read them back.
  let payouts: unknown = null;
  if (PRODUCTION.has(db)) try { await forcePayoutsOff(exec, db, now); } catch (e) { payouts = e; }
  // Then, whatever became of the switches: nobody who was removed since signs in on the older database.
  const open = access ? await endOldAccess(exec, db, access, now) : null;
  // The keys next, whatever became of the switches; a failure of both is told as both.
  const lost = copy?.payments ? await putPaymentsBack(exec, db, copy.payments) : null;
  const back = copy ? await putKeysBack(exec, db, copy) : null;
  if (payouts) {
    throw new PayoutsStillOn([payouts instanceof PayoutsStillOn ? payouts.message : `THE RESTORE IS DONE, BUT THE PAYOUT SWITCHES ARE NOT CONFIRMED OFF (${payouts instanceof Error ? payouts.message : "unknown"}). Switch awx_act and awx_act_try off in the platform's switches NOW`,
      ...(open ? [open] : []), ...(lost ? [lost] : []), back?.problem ?? "The keys to the companies' files were put back.", ...(again === undefined ? [] : [repeatLine(again)]), undoCommand(db, undo, true)].join("\n"));
  }
  return { database: db, restored_to: point, undo_bookmark: undo, at: now.toISOString(), after: [...(open ? [open] : []), ...(lost ? [lost] : []), ...(back?.problem ? [back.problem] : []), ...(again === undefined ? [] : [repeatLine(again)]), ...AFTER_RESTORE],
    ...(access ? { access: { file: access.file, live: access.rows.filter((r) => r.kind !== "session_gen").length, ended_again: !open } } : {}),
    ...(copy?.payments ? { payments: { file: copy.payments.file, tables: copy.payments.tables, put_back: !lost } } : {}), ...(again === undefined ? {} : { repeat: again }),
    ...(copy && back ? { keys: { file: copy.file, put_back: back.put_back, missing: copy.missing, left: back.left } } : {}) };
}

export interface DrillRecord { database: string; at: string; bookmark_before: string; marker: string; marker_seen_after_write: boolean; marker_gone_after_restore: boolean; key_row_put_back: boolean; undo_bookmark: string; ms: number; pass: boolean }

const countMarker = async (exec: Exec, db: string, marker: string, where: "purser_drill_marker WHERE marker" | "engine_file_keys WHERE wrapped" = "purser_drill_marker WHERE marker") => {
  const out = await query(exec, db, `SELECT COUNT(*) AS n FROM ${where} = '${marker}'`);
  const m = /"n"\s*:\s*(\d+)/.exec(out);
  return m ? Number(m[1]) : 0;
};

/** The rehearsal, on a scratch database only: bookmark, write a marker and a made-up engine key, restore to the bookmark: the marker is gone, the key put back. */
export async function drill(exec: Exec, database: string, now: () => Date = () => new Date()): Promise<DrillRecord> {
  const db = checkName(database);
  if (PRODUCTION.has(db)) throw new TimeTravelRefused(`${db} is a production database: the drill runs on a scratch database only (wrangler d1 create purser-drill --location weur)`);
  const start = now();
  const run = (sql: string) => must(exec, ["d1", "execute", db, "--remote", "--command", sql, ...configOf(db)]);
  await run("CREATE TABLE IF NOT EXISTS engine_file_keys (tenant_id TEXT NOT NULL, id TEXT NOT NULL CHECK (id = 'main'), wrapped TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (tenant_id, id)); DELETE FROM engine_file_keys WHERE tenant_id = 't_drill'");
  const before = await info(exec, db);
  const marker = `drill-${start.toISOString().replace(/[^0-9]/g, "")}`;
  await run(`CREATE TABLE IF NOT EXISTS purser_drill_marker (marker TEXT NOT NULL); INSERT INTO purser_drill_marker (marker) VALUES ('${marker}'); INSERT INTO engine_file_keys (tenant_id, id, wrapped, created_at) VALUES ('t_drill', 'main', '${marker}', '${start.toISOString()}')`);
  const seen = (await countMarker(exec, db, marker)) === 1;
  const dir = mkdtempSync(join(tmpdir(), "purser-drill-"));
  let r: RestoreRecord;
  try { r = await restore(exec, { database: db, bookmark: before, keysFile: join(dir, "keys.sql"), now: now() }); } finally { rmSync(dir, { recursive: true, force: true }); }
  const back = (await countMarker(exec, db, marker, "engine_file_keys WHERE wrapped")) === 1;
  // The table itself was created after the bookmark, so after the restore it is gone too: a failed count reads 0.
  let gone: boolean;
  try { gone = (await countMarker(exec, db, marker)) === 0; } catch { gone = true; }
  return { database: db, at: start.toISOString(), bookmark_before: before, marker, marker_seen_after_write: seen, marker_gone_after_restore: gone, key_row_put_back: back, undo_bookmark: r.undo_bookmark, ms: now().getTime() - start.getTime(), pass: seen && gone && back };
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const opt = (n: string) => { const i = rest.indexOf(n); return i >= 0 ? rest[i + 1] : undefined; };
  try {
    if (cmd === "info") { console.log(await info(wranglerExec, checkName(opt("--database")), opt("--timestamp"))); return 0; }
    if (cmd === "restore") {
      const w = opt("--window-days");
      if (w !== undefined && !/^\d+$/.test(w)) throw new TimeTravelRefused("--window-days is a whole number of days from 1 to 30");
      const r = await restore(wranglerExec, { database: opt("--database") ?? "", timestamp: opt("--timestamp"), bookmark: opt("--bookmark"), confirm: opt("--confirm"), keysFile: opt("--keys-file"), windowDays: w ? Number(w) : undefined });
      console.log(JSON.stringify(r, null, 2));
      console.log("NOW, before payouts run again:");
      for (const [n, step] of r.after.entries()) console.log(`  ${n + 1}. ${step}`);
      console.log(undoCommand(r.database, r.undo_bookmark, !!r.keys));
      if (r.keys) console.log(r.keys.put_back && !r.keys.left.length ? `LAST: once a file stored after the restore point opens, delete ${r.keys.file} (it holds the companies' wrapped keys)` : `KEEP ${r.keys.file} until its keys are back; then delete it`);
      if (r.access) console.log(r.access.ended_again ? `Delete ${r.access.file} too, once you are sure you do not undo this: nobody removed since has access again` : `KEEP ${r.access.file} until it has run; then delete it`);
      if (r.payments) console.log(r.payments.put_back ? `Delete ${r.payments.file} too: what the database keeps of payments is back` : `KEEP ${r.payments.file} until it is put back; then delete it`);
      return 0;
    }
    if (cmd === "drill") {
      const r = await drill(wranglerExec, opt("--database") ?? "");
      const out = opt("--record");
      if (out) writeFileSync(out, `${JSON.stringify(r, null, 2)}\n`);
      console.log(JSON.stringify(r, null, 2));
      return r.pass ? 0 : 1;
    }
    console.error("usage: npm run cloud:time-travel -- info|restore|drill --database <name> …");
    return 2;
  } catch (e) {
    if (e instanceof TimeTravelRefused) { console.error(`refused: ${e.message}`); return 1; }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv.slice(2)));
