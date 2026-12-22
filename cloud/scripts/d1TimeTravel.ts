// npm run cloud:time-travel: Purser Cloud's D1 point-in-time restore with D1 Time Travel (5 Dec; control B3;
// docs/ops/backup-and-restore.md). Time Travel restores a database IN PLACE to any minute of its window (30 days on
// Workers Paid, 7 on Free), so this script refuses what would be hard to undo:
//   - a production database (purser-cloud, purser-try) is restored only with --confirm repeating its name;
//   - a time in the future or outside the window, or a malformed bookmark, is refused before wrangler runs;
//   - before any restore it reads the database's current bookmark and prints it: the one command that undoes it;
//   - the keys to the companies' files (KEY_TABLES, each wrapped: no use without the Worker's secrets) do not go back with a
//     production database: they are copied to --keys-file before, no restore without that copy, and put back after;
//   - `drill` refuses every production database: it rehearses on a scratch one only.
// It runs wrangler (no shell; the Cloudflare token is wrangler's own, CLOUDFLARE_API_TOKEN, never passed here).
//
//   npm run cloud:time-travel -- info --database <name> [--timestamp <ISO>]
//   npm run cloud:time-travel -- restore --database <name> (--timestamp <ISO> | --bookmark <b>) [--confirm <name> --keys-file <new file outside the repository>] [--window-days 30]
//   npm run cloud:time-travel -- drill --database <scratch name> [--record <file.json>]
// Exit codes: 0 done, 1 refused or wrangler failed, 2 usage.

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";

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

export interface RestoreRecord { database: string; restored_to: { flag: string; value: string }; undo_bookmark: string; at: string; after: string[]; keys?: { file: string; put_back: boolean } }

/** The only keys to the companies' files (docs/security/key-management.md): a database put back in time has none for a file stored since. */
export const KEY_TABLES = ["tenant_deks", "sealed_files", "engine_file_keys"] as const;

/** Where the copy goes: a new file, never in the repository. */
function checkKeysFile(file: string | undefined): string {
  if (!file) throw new TimeTravelRefused("--keys-file <new file>: where the keys to the companies' files are copied before a production database goes back");
  const f = resolve(file), r = relative(resolve(import.meta.dirname, "../.."), f);
  if (!r.startsWith("..") && !isAbsolute(r)) throw new TimeTravelRefused("--keys-file must be outside the repository");
  if (existsSync(f)) throw new TimeTravelRefused("--keys-file exists: give a new one");
  return f;
}

/** The three tables' rows as they are now, as SQL that puts them back over older ones. Nothing but their rows is taken from wrangler's export. */
async function copyKeys(exec: Exec, db: string, file: string, now: Date): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "purser-keys-"));
  try {
    // The older active data keys are retired first (kept: older values may name them), so each row of now can take its place.
    const out = [`UPDATE tenant_deks SET state = 'retired', retired_at = COALESCE(retired_at, '${now.toISOString()}') WHERE state = 'active';`];
    for (const t of KEY_TABLES) {
      const f = join(dir, `${t}.sql`);
      await must(exec, ["d1", "export", db, "--remote", "--no-schema", "--table", t, "--output", f, ...configOf(db)]);
      const row = new RegExp(`^INSERT INTO "?${t}"? ?(\\([a-z_", ]+\\))? ?VALUES ?\\((?:'[^']*'|[^';])*\\);$`);
      for (const line of readFileSync(f, "utf8").split("\n").map((l) => l.trim())) {
        if (!line || /^PRAGMA defer_foreign_keys ?= ?TRUE;$/i.test(line)) continue;
        if (!row.test(line)) throw new TimeTravelRefused(`the export of ${t} was not read (a line that is not one of its rows): nothing was restored`);
        out.push(line.replace(/^INSERT INTO/, "INSERT OR REPLACE INTO"));
      }
    }
    writeFileSync(file, `${out.join("\n")}\n`, { mode: 0o600, flag: "wx" });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const putBackCommand = (db: string, file: string) => ["d1", "execute", db, "--remote", "--file", file, ...configOf(db)];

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
  "Payouts: awx_act and awx_act_try were written off right after the restore and read back off (the restore had brought back the switches of the restore point); leave them off. Each company's runner syncs again (its ledger is ahead); reconcile with Airwallex (npm run reconcile, on each runner) so every payout made after the restore point is adopted by its request id (src/payouts/requestId.ts), never sent again.",
  "Revocations: re-apply every revocation made after the restore point (API keys, sessions, passkeys, lost devices): the security log at the sink (LOG_SINK_URL) lists them (key.revoked, passkey.removed, access.change); revoke each again.",
  "Spent nonces and one-time links: the sync channel's nonces (sync_channel_nonces) and used export links (export_links_used) went back in time; rotate each runner's sync key and let open export links expire (15 minutes) before switching payouts on.",
  "Then check GET /v1/health, each company's chains (npm run backup:offsite -- d1 on a fresh export), and only then switch awx_act on again.",
];

/** Reads the undo bookmark, then restores. A production database needs --confirm with its name. */
export async function restore(exec: Exec, o: { database: string; timestamp?: string; bookmark?: string; confirm?: string; keysFile?: string; windowDays?: number; now?: Date }): Promise<RestoreRecord> {
  const db = checkName(o.database);
  const now = o.now ?? new Date();
  const point = checkPoint(o, now, o.windowDays);
  if (PRODUCTION.has(db) && o.confirm !== db) throw new TimeTravelRefused(`${db} is a production database: restoring it overwrites it in place. Repeat its name with --confirm ${db} to go on`);
  const keysFile = PRODUCTION.has(db) ? checkKeysFile(o.keysFile) : null;
  if (PRODUCTION.has(db)) {
    // Money-path review, 5 Dec: never move a production database back while payouts can run on it.
    const p = await payoutsPaused(exec, db);
    if (!p.paused) throw new TimeTravelRefused(`payouts are on (${p.on.join(", ")}): switch them off in the platform's switches first, then restore`);
  }
  const undo = await info(exec, db);
  if (keysFile) await copyKeys(exec, db, keysFile, now);
  await must(exec, ["d1", "time-travel", "restore", db, point.flag, point.value, "--json", ...configOf(db)]);
  // Re-review, 5 Dec: try_switches lives in the same database, so the restore brought back the switches as they stood
  // at the restore point; one that was on then is on again. Switch both off at once, then read them back.
  let putBack = false;
  if (keysFile) {
    try { await forcePayoutsOff(exec, db, now); } finally { putBack = (await exec(putBackCommand(db, keysFile)).catch(() => ({ code: 1 }))).code === 0; }
  }
  const after = keysFile && !putBack
    ? [`THE KEYS TO THE COMPANIES' FILES ARE NOT PUT BACK: files stored after the restore point do not open until they are. If the restore point is from before the tables existed, apply the migrations first (wrangler d1 migrations apply); then: wrangler ${putBackCommand(db, keysFile).join(" ")}`, ...AFTER_RESTORE]
    : AFTER_RESTORE;
  return { database: db, restored_to: point, undo_bookmark: undo, at: now.toISOString(), after, ...(keysFile ? { keys: { file: keysFile, put_back: putBack } } : {}) };
}

export interface DrillRecord { database: string; at: string; bookmark_before: string; marker: string; marker_seen_after_write: boolean; marker_gone_after_restore: boolean; undo_bookmark: string; ms: number; pass: boolean }

const countMarker = async (exec: Exec, db: string, marker: string) => {
  const out = await must(exec, ["d1", "execute", db, "--remote", "--json", "--command", `SELECT COUNT(*) AS n FROM purser_drill_marker WHERE marker = '${marker}'`, ...configOf(db)]);
  const m = /"n"\s*:\s*(\d+)/.exec(out);
  return m ? Number(m[1]) : 0;
};

/** The rehearsal, on a scratch database only: bookmark, write a marker, restore to the bookmark, the marker is gone. */
export async function drill(exec: Exec, database: string, now: () => Date = () => new Date()): Promise<DrillRecord> {
  const db = checkName(database);
  if (PRODUCTION.has(db)) throw new TimeTravelRefused(`${db} is a production database: the drill runs on a scratch database only (wrangler d1 create purser-drill --location weur)`);
  const start = now();
  const before = await info(exec, db);
  const marker = `drill-${start.toISOString().replace(/[^0-9]/g, "")}`;
  await must(exec, ["d1", "execute", db, "--remote", "--command", `CREATE TABLE IF NOT EXISTS purser_drill_marker (marker TEXT NOT NULL); INSERT INTO purser_drill_marker (marker) VALUES ('${marker}')`, ...configOf(db)]);
  const seen = (await countMarker(exec, db, marker)) === 1;
  const r = await restore(exec, { database: db, bookmark: before, now: now() });
  // The table itself was created after the bookmark, so after the restore it is gone too: a failed count reads 0.
  let gone: boolean;
  try { gone = (await countMarker(exec, db, marker)) === 0; } catch { gone = true; }
  return { database: db, at: start.toISOString(), bookmark_before: before, marker, marker_seen_after_write: seen, marker_gone_after_restore: gone, undo_bookmark: r.undo_bookmark, ms: now().getTime() - start.getTime(), pass: seen && gone };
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
      console.log(`UNDO: npm run cloud:time-travel -- restore --database ${r.database} --bookmark ${r.undo_bookmark}${PRODUCTION.has(r.database) ? ` --confirm ${r.database} --keys-file <another new file>` : ""}`);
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
