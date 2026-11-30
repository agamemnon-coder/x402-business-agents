// The restore drill (30 Nov): the backup the runbook describes (docs/runbook.md, "Backups"; the runner's ledger is one
// SQLite file, copied with its -wal while the runner is stopped, here with its signed checkpoint file) taken of a demo
// company with payments, then the company destroyed and restored from it, and checked:
//   - the restored ledger's hash chain is whole, and it matches its signed checkpoints (npm run verify-audit's check);
//   - a copy of the checkpoints kept outside the ledger since (the webhook's audit.checkpoint, the evidence sink) shows
//     the restored ledger is older than the latest checkpoint, as it must (truncated): a restore is never silent;
//   - an invoice planned and approved before the backup and paid after it is not paid twice: its payout's request id is
//     derived (src/payouts/requestId.ts), Airwallex (the stand-in, answering a repeat as the live sandbox did on 20 Nov:
//     400 duplicate_request_id) names the transfer, and the restored ledger adopts it;
//   - an invoice planned and paid entirely after the backup, planned again from its document, gets the same id and is
//     adopted too; the ledger and Airwallex agree, transfer for transfer;
//   - how long each part took: the backup, the restore (recovery time, RTO: from the files gone to a verified ledger
//     ready to pay, and to every payment settled with Airwallex).
// npm run drill:restore [-- record]. No network: nothing reaches Airwallex, a phone or an ERP; no money moves, test money
// included. The checkpoint key is made in a temporary directory and deleted with it.
import { generateKeyPairSync, createPrivateKey } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { proposeInvoicePayment, seedTreasury } from "../agents/euroBill.js";
import { parseInvoiceFallback } from "../agents/invoice.js";
import { AirwallexError } from "../airwallex/client.js";
import type { NewTransfer, Transfer } from "../airwallex/port.js";
import { keyIdOf, rawPublicKey, verifyCheckpointedLedger } from "../audit/checkpoint.js";
import { CHECKPOINT_ENV, resetCheckpointMemory } from "../audit/checkpointer.js";
import { verifyAuditChain, type AuditRowStored } from "../audit/log.js";
import { openDb, type DB } from "../db/open.js";
import { executeInvoicePayment } from "../executors/invoicePayment.js";
import { fromCents, toCents } from "../lib/money.js";
import { decide } from "../policy/approvals.js";
import { FakeAirwallex } from "../redteam/airwallex.js";
import { setSetting } from "../world/settings.js";

export const RESTORE_DRILL_SIMULATED = [
  "Airwallex is the repository's stand-in (src/redteam/airwallex.ts), answering a repeated request id as the live sandbox did on 20 November (400 duplicate_request_id, docs/runs/2026-11-20-airwallex-replay.md). It lives outside the company's files, as Airwallex does: the disaster does not touch it.",
  "The customer's payment that comes in after the backup raises the stand-in's EUR balance directly (its own deposits are in USD).",
  "The CFO's approvals are the runner's CLI approval (typed prefix of the terms hash), not a passkey; the drill is about the ledger, not the signature.",
  "The backup is the runbook's: the ledger file with its -wal and the signed checkpoint file beside it, copied while the runner is stopped (the database closed). The disaster deletes all three. A fresh runner process opens the restored files (the checkpointer's memory of the old process is cleared, as a restart clears it).",
  "The checkpoint key is a fresh Ed25519 key made in a temporary directory outside the repository and deleted at the end with every file of the drill; only its key id is in this record.",
];

/** Airwallex as the live sandbox answered a repeated create on 20 Nov: 400 duplicate_request_id, naming the transfer. */
class LiveLikeAirwallex extends FakeAirwallex {
  override async createTransfer(t: NewTransfer): Promise<Transfer> {
    const held = this.transfers.find((x) => x.requestId === t.requestId);
    if (held) throw new AirwallexError(400, "duplicate_request_id", { code: "duplicate_request_id", details: { id: held.id } }, "/transfers/create");
    return super.createTransfer(t);
  }
}

export interface RestoreStep { id: string; what: string; pass: boolean; detail: string; ms?: number }
export interface RestoreDrillResult {
  started_at: string; ended_at: string;
  signer: { id: string };
  company: { invoices: string[]; audit_rows_at_backup: number; audit_rows_at_disaster: number; audit_rows_after_restore: number; checkpoints_at_backup: number; checkpoints_at_disaster: number };
  backup: { files: { name: string; bytes: number }[]; bytes: number; ms: number };
  timings: { restore_files_ms: number; open_ms: number; verify_ms: number; ready_to_pay_ms: number; settle_ms: number; rto_ms: number };
  airwallex: { transfers_before_disaster: number; transfers_after_restore: number; created_after_restore: number; adopted_after_restore: number };
  steps: RestoreStep[];
}
export interface RestoreDrillRecord extends RestoreDrillResult {
  run: "restore-drill"; date: string; command: string; commit: string | null; node: string; platform: string; simulated: string[];
  summary: { steps: number; passed: number; failed: number; pass: boolean };
}

const repo = resolve(import.meta.dirname, "../..");
const fixture = (name: string) => readFileSync(resolve(repo, "fixtures", name), "utf8");
const r2 = (x: number) => Math.round(x * 100) / 100;
const rows = (db: DB) => db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];
const events = (db: DB, e: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(e) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);
const lines = (text: string) => text.split("\n").filter((l) => l.trim()).length;

/** Runs the drill in a fresh temporary directory, removed afterwards. */
export async function runRestoreDrill(o: { log?: (l: string) => void } = {}): Promise<RestoreDrillResult> {
  const log = o.log ?? (() => {});
  const saved = Object.fromEntries(Object.values(CHECKPOINT_ENV).map((k) => [k, process.env[k]]));
  const dir = mkdtempSync(join(tmpdir(), "purser-restore-drill-"));
  const steps: RestoreStep[] = [];
  const step = (id: string, what: string, pass: boolean, detail: string, ms?: number) => {
    steps.push({ id, what, pass, detail, ...(ms === undefined ? {} : { ms: r2(ms) }) });
    log(`${pass ? "PASS" : "FAIL"}  ${id}  ${detail}`);
  };
  const started = new Date();
  try {
    // The company's runner, as the runbook switches it on: a ledger file, signed checkpoints beside it.
    const { privateKey } = generateKeyPairSync("ed25519");
    const keyFile = join(dir, "audit-checkpoint.pem");
    writeFileSync(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    const publicKey = rawPublicKey(createPrivateKey(readFileSync(keyFile)));
    for (const k of Object.values(CHECKPOINT_ENV)) delete process.env[k];
    process.env[CHECKPOINT_ENV.keyFile] = keyFile;
    resetCheckpointMemory();
    const live = join(dir, "live");
    mkdirSync(live);
    const ledger = join(live, "ledger.sqlite");
    const files = [ledger, `${ledger}-wal`, `${ledger}-shm`, `${ledger}.checkpoints.jsonl`];
    const awx = new LiveLikeAirwallex();
    let db = openDb(ledger);
    await seedTreasury(db, awx, awx);
    // A company whose euros are free (no commitments booked against them): its bills are paid from EUR, no conversion.
    // (Why: "Found by this drill" in the record; a plan that converts is not re-run here.)
    setSetting(db, "treasury", "eur_obligations", "0.00");

    const plan = async (d: DB, file: string) => {
      const text = fixture(file);
      const out = await proposeInvoicePayment(d, awx, parseInvoiceFallback(text), text);
      if (out.kind !== "proposed") throw new Error(`${file}: ${out.reason}`);
      return out;
    };
    const approve = (d: DB, p: Awaited<ReturnType<typeof plan>>) => decide(d, { proposalId: p.proposal.proposal_id, decision: "APPROVED", typedPrefix: p.proposal.terms_sha256.slice(0, 8), approver: "cfo (drill)", method: "cli" });
    const pay = (d: DB, p: Awaited<ReturnType<typeof plan>>) => executeInvoicePayment(d, awx, awx, p.proposal.proposal_id, undefined, { delaysMs: [], sleep: async () => {} });

    // 1. Before the backup: the licence fee planned, approved and paid; Bergtex's November invoice planned and approved.
    const a = await plan(db, "stockline-licence-SLL-2026-11.txt");
    approve(db, a);
    await pay(db, a);
    const b = await plan(db, "bergtex-invoice-BTX-2026-11.txt");
    approve(db, b);
    step("company.before_backup", "a demo company with a payment made and one planned and approved", awx.transfers.length === 1, `${a.terms.invoice_no} paid (transfer ${awx.transfers[0]?.id}); ${b.terms.invoice_no} approved, not yet paid, request id ${b.terms.transfer_request_id}`);

    // 2. The backup, as the runbook says: the runner stopped (the database closed), the files copied.
    const backupDir = join(dir, "backup");
    mkdirSync(backupDir);
    const atBackup = rows(db).length;
    db.close();
    let t0 = performance.now();
    const copied = files.filter((f) => existsSync(f)).map((f) => { copyFileSync(f, join(backupDir, basename(f))); return { name: basename(f), bytes: statSync(f).size }; });
    const backupMs = performance.now() - t0;
    const cpAtBackup = lines(readFileSync(join(backupDir, "ledger.sqlite.checkpoints.jsonl"), "utf8"));
    step("backup.taken", "the ledger and its checkpoint file copied while the runner is stopped", copied.some((f) => f.name === "ledger.sqlite") && copied.some((f) => f.name.endsWith(".checkpoints.jsonl")), `${copied.map((f) => `${f.name} (${f.bytes} bytes)`).join(", ")} in ${r2(backupMs)} ms`, backupMs);

    // 3. After the backup: the runner runs on. Bergtex's November invoice is paid; its December invoice planned and paid.
    db = openDb(ledger);
    await pay(db, b);
    const c = await plan(db, "bergtex-invoice-BTX-2026-12.txt");
    approve(db, c);
    await pay(db, c);
    // A customer's payment comes in, in EUR, as the bills go out: the money the two bills took is back on the balance, so
    // what the restored ledger runs again meets the reserve floor and reaches Airwallex (otherwise it stops earlier, at
    // the floor, which also pays nothing twice but shows less).
    const paidOut = toCents(b.terms.amount) + toCents(c.terms.amount);
    awx.bal.EUR.availableCents += paidOut;
    const atDisaster = rows(db).length;
    const transfersBefore = awx.transfers.length;
    db.close();
    // The copy kept outside the ledger since (the webhook's audit.checkpoint events, the evidence sink): here, the file as it stood.
    const outside = readFileSync(`${ledger}.checkpoints.jsonl`, "utf8");
    step("company.after_backup", "the runner ran on after the backup: one payment made from the plan in the backup, one planned and paid; a customer paid in", transfersBefore === 3, `${b.terms.invoice_no} and ${c.terms.invoice_no} paid; EUR ${fromCents(paidOut)} came in from a customer; Airwallex holds ${transfersBefore} transfers; the ledger has ${atDisaster} audit rows (${atDisaster - atBackup} since the backup), ${lines(outside)} checkpoint lines`);

    // 4. The disaster: the company's files are gone.
    for (const f of files) rmSync(f, { force: true });
    step("disaster", "the ledger, its -wal and its checkpoint file deleted", files.every((f) => !existsSync(f)), "nothing of the company is left on the runner");

    // 5. The restore: the backup's files copied back, opened by a fresh runner process, checked.
    const tDisaster = performance.now();
    t0 = performance.now();
    for (const f of copied) copyFileSync(join(backupDir, f.name), join(live, f.name));
    const restoreMs = performance.now() - t0;
    resetCheckpointMemory();
    t0 = performance.now();
    db = openDb(ledger);
    const openMs = performance.now() - t0;
    t0 = performance.now();
    const chain = verifyAuditChain(db);
    const cpText = readFileSync(`${ledger}.checkpoints.jsonl`, "utf8");
    const verified = verifyCheckpointedLedger({ rows: rows(db), checkpoints: cpText, trusted: [publicKey] });
    const verifyMs = performance.now() - t0;
    const ready = performance.now() - tDisaster;
    step("restore.chain", "the restored ledger's hash chain is whole from its genesis", chain.ok, chain.ok ? `${chain.rows} audit rows, head ${chain.head.slice(0, 16)}…` : `broken at ${chain.seq}: ${chain.reason}`);
    step("restore.checkpoints", "the restored ledger matches its signed checkpoints (npm run verify-audit's check, the key pinned)", verified.ok, verified.ok ? `${verified.checkpoints} checkpoint(s); latest ${verified.latest?.n} covers ${verified.latest?.entries} rows, key ${keyIdOf(publicKey)}` : verified.problems.map((p) => `${p.code}: ${p.detail}`).join("; "));
    const behind = verifyCheckpointedLedger({ rows: rows(db), checkpoints: cpText, trusted: [publicKey], known: outside });
    step("restore.seen_from_outside", "against the checkpoints kept outside since, the restored ledger shows as older than the latest one: a restore is never silent", !behind.ok, behind.ok ? "not seen" : `${behind.problems.map((p) => p.code).join(", ")}: the ledger is behind what was signed after the backup, as it must be; a person accepts the restore (docs/runbook.md, "The audit log does not match its checkpoint")`);

    // 6. The payments: the approved plan in the backup runs again; the one planned after the backup is planned again.
    t0 = performance.now();
    const adoptedBefore = events(db, "transfer.adopted").length;
    const createdBefore = events(db, "transfer.created").length;
    const bAgain = await pay(db, b);
    const cAgain = await plan(db, "bergtex-invoice-BTX-2026-12.txt");
    approve(db, cAgain);
    const cPaid = await pay(db, cAgain);
    const settleMs = performance.now() - t0;
    const adopted = events(db, "transfer.adopted").length - adoptedBefore;
    const created = events(db, "transfer.created").length - createdBefore;
    step("pay.planned_before_backup", `${b.terms.invoice_no}, planned and approved before the backup and paid after it, is not paid twice`, awx.transfers.length === transfersBefore && bAgain.transfer.id === awx.transfers[1]!.id,
      `the restored ledger ran its approved plan under the same request id ${b.terms.transfer_request_id}; Airwallex answered duplicate_request_id and the ledger adopted transfer ${bAgain.transfer.id}; Airwallex still holds ${awx.transfers.length} transfers`);
    step("pay.planned_after_backup", `${c.terms.invoice_no}, planned and paid after the backup, planned again from its document, is not paid twice`, cAgain.terms.transfer_request_id === c.terms.transfer_request_id && cPaid.transfer.id === awx.transfers[2]!.id && awx.transfers.length === transfersBefore,
      `planned again under the same request id ${cAgain.terms.transfer_request_id}; adopted transfer ${cPaid.transfer.id}`);
    const ledgerIds = (db.prepare("SELECT transfer_id FROM transfers WHERE status = 'PAID' ORDER BY transfer_id").all() as { transfer_id: string }[]).map((r) => r.transfer_id);
    const awxIds = awx.transfers.filter((t) => t.status === "PAID").map((t) => t.id).sort();
    step("pay.reconciled", "the restored ledger and Airwallex agree, transfer for transfer", JSON.stringify(ledgerIds) === JSON.stringify(awxIds) && created === 0 && adopted === 2, `${ledgerIds.length} paid in the ledger, ${awxIds.length} at Airwallex; ${created} transfers created, ${adopted} adopted after the restore`);
    const chainAfter = verifyAuditChain(db);
    step("restore.chain_after", "the hash chain is whole after the payments settled", chainAfter.ok, chainAfter.ok ? `${chainAfter.rows} audit rows` : `broken at ${chainAfter.seq}`);
    const rto = performance.now() - tDisaster;
    step("rto", "recovery time measured: from the files gone to a verified ledger, and to every payment settled with Airwallex", true, `ready to pay after ${r2(ready)} ms (restore ${r2(restoreMs)}, open ${r2(openMs)}, verify ${r2(verifyMs)}); every payment settled after ${r2(rto)} ms`, rto);
    const after = rows(db).length;
    db.close();
    return {
      started_at: started.toISOString(), ended_at: new Date().toISOString(), signer: { id: keyIdOf(publicKey) },
      company: { invoices: [a.terms.invoice_no, b.terms.invoice_no, c.terms.invoice_no], audit_rows_at_backup: atBackup, audit_rows_at_disaster: atDisaster, audit_rows_after_restore: after, checkpoints_at_backup: cpAtBackup, checkpoints_at_disaster: lines(outside) },
      backup: { files: copied, bytes: copied.reduce((s, f) => s + f.bytes, 0), ms: r2(backupMs) },
      timings: { restore_files_ms: r2(restoreMs), open_ms: r2(openMs), verify_ms: r2(verifyMs), ready_to_pay_ms: r2(ready), settle_ms: r2(settleMs), rto_ms: r2(rto) },
      airwallex: { transfers_before_disaster: transfersBefore, transfers_after_restore: awx.transfers.length, created_after_restore: created, adopted_after_restore: adopted },
      steps,
    };
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    resetCheckpointMemory();
    rmSync(dir, { recursive: true, force: true });
  }
}

export function restoreDrillRecord(r: RestoreDrillResult, o: { date: string; commit: string | null; node: string; platform: string }): RestoreDrillRecord {
  const passed = r.steps.filter((s) => s.pass).length;
  return { run: "restore-drill", date: o.date, command: "npm run drill:restore -- record", commit: o.commit, node: o.node, platform: o.platform, simulated: RESTORE_DRILL_SIMULATED,
    summary: { steps: r.steps.length, passed, failed: r.steps.length - passed, pass: passed === r.steps.length }, ...r };
}

/** The keys a record has, in order: what test/restore-drill.test.ts holds the committed record to. */
export const RESTORE_RECORD_KEYS = ["run", "date", "command", "commit", "node", "platform", "simulated", "summary", "started_at", "ended_at", "signer", "company", "backup", "timings", "airwallex", "steps"] as const;
export const RESTORE_STEP_IDS = ["company.before_backup", "backup.taken", "company.after_backup", "disaster", "restore.chain", "restore.checkpoints", "restore.seen_from_outside", "pay.planned_before_backup", "pay.planned_after_backup", "pay.reconciled", "restore.chain_after", "rto"] as const;

export function renderRestoreDrill(rec: RestoreDrillRecord): string {
  const t = rec.timings;
  return [
    `# Restore drill: ${rec.date}`,
    "",
    `\`${rec.command}\`, run on ${rec.started_at.slice(0, 16).replace("T", " ")} UTC. Code \`${(rec.commit ?? "unknown").slice(0, 12)}\`; Node ${rec.node} on ${rec.platform}. The machine-readable record is [restore-drill.json](restore-drill.json); the procedure is in [runbook.md](../runbook.md#restore-drill).`,
    "",
    `**${rec.summary.pass ? "PASS" : "FAIL"}: ${rec.summary.passed} of ${rec.summary.steps} steps passed.**`,
    "",
    "## Measured",
    "",
    "| | |",
    "|---|---|",
    `| Backup (ledger, -wal and checkpoint file copied, runner stopped) | ${rec.backup.ms} ms, ${rec.backup.bytes} bytes in ${rec.backup.files.length} files |`,
    `| Files copied back | ${t.restore_files_ms} ms |`,
    `| Ledger opened by a fresh process | ${t.open_ms} ms |`,
    `| Hash chain and signed checkpoints verified | ${t.verify_ms} ms |`,
    `| **Ready to pay** (files gone to a verified ledger) | **${t.ready_to_pay_ms} ms** |`,
    `| Payments settled with Airwallex (one re-run, one re-planned, both adopted) | ${t.settle_ms} ms |`,
    `| **RTO** (files gone to every payment settled) | **${t.rto_ms} ms** |`,
    `| Recovery point | the backup: ${rec.company.audit_rows_at_disaster - rec.company.audit_rows_at_backup} audit rows written after it were lost; the money they recorded was recovered from Airwallex by the derived request ids (${rec.airwallex.adopted_after_restore} adopted, ${rec.airwallex.created_after_restore} created) |`,
    "",
    "These are a small demo company's numbers on one machine: they measure the procedure, not a large ledger. The person's time (noticing, deciding to restore, accepting the restore against the outside checkpoints) is not in them.",
    "",
    "## Steps",
    "",
    "| Step | What | Result | Detail |",
    "|---|---|---|---|",
    ...rec.steps.map((s) => `| \`${s.id}\` | ${s.what} | ${s.pass ? "pass" : "**FAIL**"} | ${s.detail.replace(/\\/g, "\\\\").replace(/\|/g, "\\|")} |`),
    "",
    "## Simulated, and how",
    "",
    ...rec.simulated.map((s) => `- ${s}`),
    "",
    "## Found by this drill",
    "",
    "- An approved plan that **converts currency** (USD to EUR before the payout), restored from a backup taken before it ran and run again, stops at the conversion: its conversion request id is in the signed terms, Airwallex refuses the repeat, and the executor looks a conversion up by its request id only when its own saga step was recorded as begun (`src/executors/invoicePayment.ts`, step 1), which a ledger from before the run does not hold. Nothing is paid or converted twice (it fails closed), but the payout does not adopt its transfer by itself: a person reconciles it (`npm run reconcile`). The drill's company pays from free euros so that the payout path, which does adopt, is what is measured. Left for the executor's owners: looking the conversion up by its request id on the first attempt too.",
    "",
    "## Not in this drill",
    "",
    "- Purser Cloud's D1 database: a company's export and `importTenant` are tested on SQLite and local D1 (`test/cloud-restore.test.ts`, `npm run test:d1`), and D1 Time Travel is not rehearsed (no Cloudflare account was used).",
    "- A live Airwallex account: the duplicate answer is the one the live sandbox gave on 20 November.",
    "",
  ].join("\n");
}
