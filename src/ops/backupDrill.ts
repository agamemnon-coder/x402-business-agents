// The off-site backup and restore drill (5 Dec; controls B2 and B3), on test data, fully local: no network, no money,
// no Cloudflare account. It makes the owner's X-Wing key pair in memory, then for each store:
//   - the runner's ledger: a test ledger with audit rows, sealed text beside the chain (one erased) and an interrupted
//     money step; sealed and pushed to a second location (a directory standing for it), read back; the original
//     deleted; fetched, opened with the owner's secret key, restored into a scratch database, every table's rows and the
//     audit chain checked against the sealed manifest; then the restart plan's checks (B2) on it;
//   - Purser Cloud's D1: a test database on the cloud's schema (cloud/migrations/0001_init.sql), two companies with both
//     hash chains, exported as SQL (the shape of wrangler d1 export), sealed, pushed, restored into a scratch database and
//     each company's two chains and every table's rows checked;
//   - the refusals: a changed byte, another backup's manifest, another key, a broken chain, no second location, a
//     destination inside the repository, a scratch file that exists.
// D1 Time Travel itself needs the Cloudflare account: cloud/scripts/d1TimeTravel.ts rehearses it there (`drill`).

import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { auditRowHash, GENESIS, ledgerEntryHash, type LedgerEntryIn } from "../../cloud/src/chains.js";
import { eraseAuditText } from "../audit/erasable.js";
import { audit } from "../audit/log.js";
import { generateRecipient } from "../crypto/pqenc/keys.js";
import { openDb } from "../db/open.js";
import { backupSigner, BackupRefused, destinationFrom, dirDestination, fetchBackup, makeBackup, openBackup, pushBackup, restoreInto, sqlDump, type Manifest } from "./offsiteBackup.js";
import { restartCheck } from "./restartCheck.js";

export interface DrillStep { id: string; what: string; pass: boolean; detail: string }
export interface DrillResult { steps: DrillStep[]; timings: Record<string, number> }

const NOW = new Date("2026-12-05T09:00:00Z");

/** The test ledger: audit rows, sealed text (one erased), an interrupted money step. */
function testLedger(path: string): void {
  const db = openDb(path);
  for (let i = 0; i < 12; i++) audit(db, "system", "reconcile.done", null, { checked: String(i) }, new Date(NOW.getTime() + i * 60_000));
  audit(db, "claude", "agent.note", "AP-0001", { note: "the supplier's invoice, read (test data)" }, NOW, { offChain: ["note"] });
  const erased = audit(db, "human", "human.message", "AP-0002", { message: "a person's words, to be erased (test data)" }, NOW, { offChain: ["message"] });
  const ref = (JSON.parse(erased.payload_json) as { message: { erasable: string } }).message.erasable;
  eraseAuditText(db, { blob: ref }, { by: "the drill", reason: "a test erasure before the backup" }, NOW);
  db.prepare("INSERT INTO money_steps (action_id, n, step, key, status, detail_json, updated_at) VALUES (?, ?, ?, ?, 'STARTED', NULL, ?)").run("drill-action-1", 1, "payout", "drill-key-1", NOW.toISOString());
  db.close();
}

/** The test D1 database: the cloud's schema, two companies, each with an audit chain and a ledger chain. */
async function testD1(): Promise<Database.Database> {
  const db = new Database(":memory:");
  db.exec(readFileSync(resolve(import.meta.dirname, "../../cloud/migrations/0001_init.sql"), "utf8"));
  for (const [t, slug] of [["t-drill-a", "drill-a"], ["t-drill-b", "drill-b"]] as const) {
    db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES (?, ?, ?, ?)").run(t, slug, `Drill company ${slug.slice(-1).toUpperCase()} (test data)`, NOW.toISOString());
    let prev = GENESIS;
    for (let seq = 1; seq <= 5; seq++) {
      const r = { seq, ts: new Date(NOW.getTime() + seq * 1000).toISOString(), actor: "system", event: "drill.row", subject: null, payload_json: JSON.stringify({ n: seq }), prev_hash: prev, row_hash: "" };
      r.row_hash = await auditRowHash(r);
      db.prepare("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(t, r.seq, r.ts, r.actor, r.event, r.subject, r.payload_json, r.prev_hash, r.row_hash);
      prev = r.row_hash;
    }
    prev = GENESIS;
    for (let id = 1; id <= 3; id++) {
      const e: LedgerEntryIn = { entry_id: id, posting_date: "2026-12-05", doc_date: "2026-12-05", description: `drill entry ${id} (test data)`, source_key: null, doc_ref: null, doc_sha256: null, created_by: "drill", reverses: null, created_at: NOW.toISOString(), prev_hash: prev, entry_hash: "",
        lines: [{ line_no: 1, account: "1000", debit_cents: 1000 * id, credit_cents: 0, currency: "EUR", cost_centre: null, vat_code: null, vat_cents: null, party: null, due_date: null, doc_ref: null, memo: null }, { line_no: 2, account: "1600", debit_cents: 0, credit_cents: 1000 * id, currency: "EUR", cost_centre: null, vat_code: null, vat_cents: null, party: null, due_date: null, doc_ref: null, memo: null }] };
      e.entry_hash = await ledgerEntryHash(e);
      db.prepare("INSERT INTO ledger_entries (tenant_id, entry_id, posting_date, doc_date, description, entry_json, prev_hash, entry_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(t, id, e.posting_date, e.doc_date, e.description, JSON.stringify(e), e.prev_hash, e.entry_hash);
      prev = e.entry_hash;
    }
  }
  return db;
}

const refused = async (f: () => Promise<unknown> | unknown): Promise<string | null> => { try { await f(); return null; } catch (e) { return e instanceof BackupRefused || (e as Error).name === "Refusal" ? (e as Error).message : `not a refusal: ${(e as Error).message}`; } };

export async function runBackupDrill(log: (l: string) => void = () => {}): Promise<DrillResult> {
  const dir = mkdtempSync(join(tmpdir(), "purser-backup-drill-"));
  const steps: DrillStep[] = [];
  const timings: Record<string, number> = {};
  const step = (id: string, what: string, pass: boolean, raw: string) => { const detail = raw.split(dir).join("<drill dir>").split(resolve(import.meta.dirname, "../..")).join("<repository>"); steps.push({ id, what, pass, detail }); log(`${pass ? "PASS" : "FAIL"}  ${id}  ${detail}`); };
  const time = async <T>(k: string, f: () => Promise<T> | T): Promise<T> => { const t = performance.now(); const r = await f(); timings[k] = Math.round((performance.now() - t) * 100) / 100; return r; };
  try {
    const owner = generateRecipient();
    const other = generateRecipient();
    // The owner's backup-signing key (Ed25519 + ML-DSA-65), made in memory; restores pin its public half.
    const signer = backupSigner(new Uint8Array(randomBytes(32)));
    const offsite = dirDestination(join(dir, "second-location"));
    step("keys", "the owner's X-Wing key pair, made in memory (the secret never written)", owner.suite.includes("x-wing"), `suite ${owner.suite}, key id ${owner.kid.slice(0, 16)}…`);

    // ── The runner's ledger ──
    const ledgerPath = join(dir, "runner", "ledger.sqlite");
    testLedger(ledgerPath);
    const snap = (() => { const d = new Database(ledgerPath, { readonly: true }); try { return new Uint8Array(d.serialize()); } finally { d.close(); } })();
    const { backup: lb, manifest: lm } = await time("ledger_seal_ms", () => makeBackup("runner-ledger", "runner", snap, owner, signer, NOW));
    await time("ledger_push_ms", () => pushBackup(offsite, lb));
    const lc = lm.chains as Extract<Manifest["chains"], { audit_log: unknown }>;
    step("ledger.pushed", "the ledger sealed to the owner's key and pushed to the second location, read back byte for byte", true, `${lb.name}: ${snap.length} bytes, ${Object.keys(lm.tables).length} tables, ${lc.audit_log.rows} audit rows, ${lc.erasables.intact} sealed text intact and ${lc.erasables.erased} erased`);
    const idx = readFileSync(join(dir, "second-location", `${lb.name}.index.json`), "utf8");
    step("ledger.index_plain_only", "the destination can read the index only: no row count, chain head or table name", !/audit_log|tables|head|reconcile/.test(idx), `index fields: ${Object.keys(JSON.parse(idx) as object).join(", ")}`);
    rmSync(join(dir, "runner"), { recursive: true, force: true });
    step("ledger.disaster", "the runner's ledger deleted with its -wal and -shm", !existsSync(ledgerPath), "nothing of the ledger left where it ran");
    const scratch = join(dir, "restored", "ledger.sqlite");
    rmSync(join(dir, "restored"), { recursive: true, force: true });
    mkdirSync(join(dir, "restored"), { recursive: true });
    const lf = await time("ledger_restore_ms", async () => {
      const files = await fetchBackup(offsite, lb.name);
      const { plaintext, manifest } = openBackup(files, owner, { kind: "runner-ledger", source: "runner", signer });
      return restoreInto("runner-ledger", plaintext, manifest, scratch);
    });
    const lfc = lf.chains as typeof lc;
    step("ledger.restored", "fetched, opened with the owner's secret key, restored into a scratch database: every table's rows and the audit chain as the manifest says", lfc.audit_log.head === lc.audit_log.head, `${Object.values(lf.tables).reduce((a, b) => a + b, 0)} rows in ${Object.keys(lf.tables).length} tables; chain of ${lfc.audit_log.rows} rows, head ${lfc.audit_log.head.slice(0, 16)}…`);
    const rdb = openDb(scratch);
    const rc = restartCheck(rdb, NOW);
    rdb.close();
    step("ledger.restart_check", "the restart plan's checks on the restored ledger (B2): chain whole, the last step, interrupted steps to resume by key", rc.ready && rc.interrupted.length === 1, `ready; last step row ${rc.last_step?.seq} (${rc.last_step?.event}); ${rc.interrupted.length} interrupted step to resume by its key (${rc.interrupted[0]?.action_id}/${rc.interrupted[0]?.step}); ${rc.to_propose_again.length} proposals to propose again`);

    // ── Purser Cloud's D1 ──
    const d1 = await testD1();
    const sql = sqlDump(d1);
    d1.close();
    const { backup: db1, manifest: dm } = await time("d1_seal_ms", () => makeBackup("d1", "purser-drill", new TextEncoder().encode(sql), owner, signer, NOW));
    await time("d1_push_ms", () => pushBackup(offsite, db1));
    step("d1.pushed", "a test D1 database (the cloud's schema, two companies) exported as SQL, sealed and pushed", Object.keys(dm.chains).length === 2, `${db1.name}: ${sql.length} bytes of SQL, ${Object.keys(dm.tables).length} tables, companies ${Object.keys(dm.chains).join(", ")}`);
    const dscratch = join(dir, "restored", "d1.sqlite");
    const df = await time("d1_restore_ms", async () => {
      const { plaintext, manifest } = openBackup(await fetchBackup(offsite, db1.name), owner, { kind: "d1", source: "purser-drill", signer });
      return restoreInto("d1", plaintext, manifest, dscratch);
    });
    step("d1.restored", "restored into a scratch database: each company's audit and ledger chains verify, every table's rows as the manifest says", JSON.stringify(df.chains) === JSON.stringify(dm.chains), Object.entries(df.chains as Record<string, { audit_rows: number; ledger_entries: number }>).map(([t, c]) => `${t}: ${c.audit_rows} audit rows, ${c.ledger_entries} ledger entries`).join("; "));

    // ── Refusals ──
    const files = await fetchBackup(offsite, lb.name);
    const flipped = new Uint8Array(files.data); flipped[flipped.length - 5]! ^= 1;
    let r = await refused(() => openBackup({ ...files, data: flipped }, owner, { kind: "runner-ledger", source: "runner", signer }));
    step("refuse.changed_byte", "one byte changed in the sealed ledger: refused", !!r && !r.startsWith("not a refusal"), r ?? "accepted");
    const dfiles = await fetchBackup(offsite, db1.name);
    r = await refused(() => openBackup({ ...files, manifest: dfiles.manifest }, owner, { kind: "runner-ledger", source: "runner", signer }));
    step("refuse.other_manifest", "another backup's manifest beside the ledger: refused", !!r && !r.startsWith("not a refusal"), r ?? "accepted");
    r = await refused(() => openBackup(files, { ...other }, { kind: "runner-ledger", source: "runner", signer }));
    step("refuse.other_key", "a secret key the backup was not sealed to: refused", !!r && !r.startsWith("not a refusal"), r ?? "accepted");
    const broken = sql.replace(/"drill\.row",NULL,'\{"n":3\}'/, `"drill.row",NULL,'{"n":33}'`).replace(`'{"n":3}'`, `'{"n":33}'`);
    r = await refused(() => makeBackup("d1", "purser-drill", new TextEncoder().encode(broken), owner, signer, NOW));
    step("refuse.broken_chain", "a D1 export whose audit row was changed: not backed up as if whole", !!r && !r.startsWith("not a refusal"), r ?? "accepted");
    const forger = backupSigner(new Uint8Array(randomBytes(32)));
    const { backup: forged } = await makeBackup("runner-ledger", "runner", snap, owner, forger, NOW);
    r = await refused(() => openBackup({ index: new TextEncoder().encode(JSON.stringify(forged.index)), data: forged.data, manifest: forged.manifest }, owner, { kind: "runner-ledger", source: "runner", signer }));
    step("refuse.forged", "a self-consistent backup sealed to the owner's public key but signed by another key: refused", !!r && !r.startsWith("not a refusal"), r ?? "accepted");
    r = await refused(() => makeBackup("d1", "purser-drill", new TextEncoder().encode(`${sql}INSERT INTO tenants VALUES('x','x','x','nl','2026-12-05',NULL,NULL);ATTACH DATABASE '/tmp/x.sqlite' AS live;`), owner, signer, NOW));
    step("refuse.attach", "SQL with an ATTACH on the same line as an INSERT: refused before anything runs", !!r && !r.startsWith("not a refusal"), r ?? "accepted");
    r = await refused(() => destinationFrom(undefined, {}, async () => new Response()));
    step("refuse.no_second_location", "no second location set: refused", !!r && !r.startsWith("not a refusal"), r ?? "accepted");
    r = await refused(() => dirDestination(resolve(import.meta.dirname, "../../docs")));
    step("refuse.inside_repository", "a destination inside the repository: refused", !!r && !r.startsWith("not a refusal"), r ?? "accepted");
    writeFileSync(join(dir, "restored", "taken.sqlite"), "x");
    r = await refused(async () => { const { plaintext, manifest } = openBackup(files, owner, { kind: "runner-ledger", source: "runner", signer }); await restoreInto("runner-ledger", plaintext, manifest, join(dir, "restored", "taken.sqlite")); });
    step("refuse.overwrite", "a restore onto a database file that exists: refused", !!r && !r.startsWith("not a refusal"), r ?? "accepted");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { steps, timings };
}

export interface DrillRecord extends DrillResult { format: "purser-backup-drill/v1"; date: string; commit: string | null; node: string; platform: string; pass: boolean; simulated: string[]; not_in_this_drill: string[] }

export const SIMULATED = [
  "The second location is a directory standing for it; the same code pushes to an https destination (PURSER_BACKUP_DEST), whose PUT and GET are tested against a stand-in (test/offsite-backup.test.ts).",
  "The data is test data made by the drill: a runner ledger with audit rows, sealed text beside the chain and an interrupted money step; a D1 database on the cloud's schema with two test companies. No real company, no money.",
  "The owner's X-Wing key pair is made in memory for the drill and dropped with it; only its key id prefix is recorded.",
];
export const NOT_IN_THIS_DRILL = [
  "D1 Time Travel (point-in-time restore in place) needs the Cloudflare account: npm run cloud:time-travel -- drill --database purser-drill rehearses it on a scratch database; not run here.",
  "A backup of the production D1 (purser-cloud has no production deployment) or of purser-try's D1: the nightly offsite-backup workflow does it once the owner sets its secrets; no run is recorded yet.",
];

export function drillRecord(res: DrillResult, meta: { date: string; commit: string | null; node: string; platform: string }): DrillRecord {
  return { format: "purser-backup-drill/v1", ...meta, pass: res.steps.every((s) => s.pass), ...res, simulated: SIMULATED, not_in_this_drill: NOT_IN_THIS_DRILL };
}

/** A Markdown table cell: backslashes first, then pipes, then line breaks (CodeQL js/incomplete-sanitization). */
export const cell = (t: string): string => t.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export function renderDrill(r: DrillRecord): string {
  return `# Off-site backup and restore drill: ${r.date}

\`npm run drill:backup -- record\` (src/ops/backupDrill.ts), run on ${r.date}. Code \`${r.commit?.slice(0, 12) ?? "unknown"}\`; Node ${r.node} on ${r.platform}. The machine-readable record is [backup-drill.json](backup-drill.json); the procedure is in [backup-and-restore.md](../ops/backup-and-restore.md#off-site-sealed-backups).

**${r.pass ? "PASS" : "FAIL"}: ${r.steps.filter((s) => s.pass).length} of ${r.steps.length} steps passed.** On test data, fully local: no network, no money.

## Steps

| Step | What | Result | Detail |
|---|---|---|---|
${r.steps.map((s) => `| \`${s.id}\` | ${cell(s.what)} | ${s.pass ? "pass" : "FAIL"} | ${cell(s.detail)} |`).join("\n")}

## Measured

| | ms |
|---|---|
${Object.entries(r.timings).map(([k, v]) => `| ${k.replace(/_ms$/, "").replace(/_/g, " ")} | ${v} |`).join("\n")}

A small test ledger's and database's numbers on one machine: they measure the procedure, not a large store.

## Simulated, and how

${r.simulated.map((s) => `- ${s}`).join("\n")}

## Not in this drill

${r.not_in_this_drill.map((s) => `- ${s}`).join("\n")}
`;
}
