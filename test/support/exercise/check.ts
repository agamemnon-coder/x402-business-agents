// What the exercise asks of the records after everything it broke (../../../scripts/azure-exercise.ts). It reads files that no server
// has open, and a list that was never the server's: what the bank took in (./faults.cjs), and what each company's people handed in and
// signed (./firm.ts). It answers what is wrong, in words, by kind; test/azure-exercise.test.ts puts one of each in and sees it named.
import Database from "better-sqlite3";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyChains } from "../../../cloud/src/restore.js";
import { verifyAuditChain } from "../../../src/audit/log.js";
import { verifyLedger } from "../../../src/ledger/core.js";
import { termsHash, type Terms } from "../../../src/lib/terms.js";
import { sameAccount } from "../../../src/db/accountMark.js";
import { ibanSha } from "../../../src/lib/ibanSha.js";
import { ACCOUNT, foreign, type Firm } from "./firm.js";
import type { Taken } from "./lane.js";

export const KINDS = ["paid_twice", "unsigned", "lost", "stuck", "crossed", "chain"] as const;
export type Kind = (typeof KINDS)[number];
export interface Fault { kind: Kind; what: string }
export interface Checked { faults: Fault[]; /** Bills by where they ended. */ paid: number; waiting: number; unsigned: number; refused: number; /** The words of those that wait or were refused. */ reasons: Record<string, number>; /** The bills that are signed and not paid yet, by number. */ open: string[]; /** Payouts begun and not over. */ begun: number }

/** The databases of a data folder, copied: a journal that a killed server left is rolled back in the copy and not here. */
export function filesOf(data: string): { dir: string; end(): void } {
  const dir = mkdtempSync(join(tmpdir(), "purser-exercise-look-"));
  cpSync(join(data, "ledgers"), dir, { recursive: true });
  return { dir, end: () => { rmSync(dir, { recursive: true, force: true }); } };
}

type Row = Record<string, unknown>;
const bytesOff = (r: Row): Row => Object.fromEntries(Object.entries(r).filter(([, v]) => !Buffer.isBuffer(v)));

/** `over`: nothing is under way any more, so every bill has to be somewhere. Without it, the files are as a dead server left them. */
export async function check(dir: string, firms: readonly Firm[], taken: readonly Taken[], over: boolean): Promise<Checked> {
  const faults: Fault[] = [], out: Checked = { faults, paid: 0, waiting: 0, unsigned: 0, refused: 0, reasons: {}, open: [], begun: 0 }, wrong = (kind: Kind, what: string) => { faults.push({ kind, what }); };
  const because = (why: string) => { const w = why.replace(/EXER\d{3}CISE-\d+|[A-Z]{1,2}-\d+|\d{4}-\d\d-\d\dT[\d:.]+Z|\d[\d.,]*/g, "…"); out.reasons[w] = (out.reasons[w] ?? 0) + 1; };
  const cloud = new Database(join(dir, "cloud.sqlite"));
  try {
    // By the bank's own list alone: no bill twice, and only terms that a phone signed.
    const signed = new Map(firms.flatMap((f) => [...f.signed].map((s) => [s, f] as const))), per = new Map<string, number>();
    for (const { transfer: t } of taken) {
      const no = /EXER\d{3}CISE-\d+/.exec(t.reference ?? "")?.[0] ?? t.requestId, f = signed.get(t.metadata), b = f?.bills.find((x) => x.no === no);
      per.set(no, (per.get(no) ?? 0) + 1);
      if (!f || !b) wrong("unsigned", `the bank paid ${no}, and no phone of its company signed those terms`);
      else if (b.cents !== t.amountCents) wrong("unsigned", `the bank paid ${t.amountCents} cents for ${no}, a bill of ${b.cents}`);
    }
    for (const [no, n] of per) if (n > 1) wrong("paid_twice", `${no} was paid ${n} times at the bank`);

    for (const f of firms) {
      for (const c of f.crossed) wrong("crossed", c);
      const at = join(dir, "companies", `${f.id}.sqlite`);
      if (!existsSync(at)) { wrong("lost", `the ledger of ${f.mark} is gone`); continue; }
      const db = new Database(at);
      try {
        const a = verifyAuditChain(db); if (!a.ok) wrong("chain", `the audit log of ${f.mark} breaks at row ${a.seq}: ${a.reason}`);
        const l = verifyLedger(db); if (!l.ok) wrong("chain", `the ledger of ${f.mark} does not hold together: ${JSON.stringify(l).slice(0, 200)}`);
        const of = (table: string) => cloud.prepare(`SELECT * FROM ${table} WHERE tenant_id = ?`).all(f.id) as Row[];
        const hosted = await verifyChains({ audit_rows: of("audit_rows"), ledger_entries: of("ledger_entries") }); if (hosted) wrong("chain", `the copy of ${f.mark}'s books in the cloud's database: ${hosted}`);
        for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]) {
          const x = foreign(JSON.stringify((db.prepare(`SELECT * FROM "${name}"`).all() as Row[]).map(bytesOff)), f.mark);
          if (x) wrong("crossed", `something of ${x} stands in ${f.mark}'s ${name}`);
        }
        for (const t of ["invoices", "payments", "transactions", "documents", "audit_rows", "ledger_entries"]) { const x = foreign(JSON.stringify(of(t).map(bytesOff)), f.mark); if (x) wrong("crossed", `a row of ${x} is kept as ${f.mark}'s in the cloud's ${t}`); }

        const payouts = db.prepare("SELECT request_id, invoice_no, status, approval_sha256, amount FROM transfers WHERE status <> 'CANCELLED'").all() as { request_id: string; invoice_no: string; status: string; approval_sha256: string; amount: string }[];
        const yes = new Set((db.prepare("SELECT approved_sha256 FROM approvals WHERE decision = 'APPROVED' AND method = 'passkey'").all() as { approved_sha256: string }[]).map((r) => r.approved_sha256));
        const bank = new Map(taken.map((t) => [t.transfer.requestId, t.transfer]));
        for (const p of payouts) {
          if (!f.signed.has(p.approval_sha256) || !yes.has(p.approval_sha256)) wrong("unsigned", `${f.mark} has a payout for ${p.invoice_no} without a signature on record over its terms`);
          const there = bank.get(p.request_id);
          if (p.status !== "PAID") out.begun++;
          else if (!there) wrong("lost", `${p.invoice_no} is PAID in ${f.mark}'s ledger, and the bank never took it in`);
          if (there && Math.round(Number(p.amount) * 100) !== there.amountCents) wrong("lost", `${p.invoice_no}: the ledger says ${p.amount}, the bank ${there.amountCents} cents`);
        }
        // To whom, and in which money: the terms whose hash the phone signed say it, and the bank's line has to say the same.
        const terms = new Map((db.prepare("SELECT terms_json FROM proposals").all() as { terms_json: string }[]).map((r) => JSON.parse(r.terms_json) as Terms).map((t) => [termsHash(t), t] as const));
        const account = (id: unknown) => (db.prepare("SELECT iban_sha256 FROM beneficiaries WHERE beneficiary_id = ?").get(id) as { iban_sha256: string } | undefined)?.iban_sha256;
        for (const { transfer: t } of taken) {
          if (signed.get(t.metadata) !== f) continue;
          const is = terms.get(t.metadata), no = t.reference ?? t.requestId;
          if (!is) wrong("lost", `the terms that were signed for ${no} are not in ${f.mark}'s ledger`);
          else if (!t.beneficiaryId || t.beneficiaryId !== is.beneficiary_id) wrong("unsigned", `the bank paid ${no} to another payee than the one that was signed for`);
          else if (!sameAccount(db as never, account(t.beneficiaryId) ?? "", ibanSha(ACCOUNT))) wrong("unsigned", `the bank paid ${no} to a payee whose account is not the one on the bill`);
          else if (t.currency !== is.currency) wrong("unsigned", `the bank paid ${no} in ${t.currency}, and ${String(is.currency)} was signed for`);
        }
        const known = new Set(payouts.map((p) => p.request_id));
        for (const { transfer: t } of taken) if (signed.get(t.metadata) === f && !known.has(t.requestId)) wrong("lost", `the bank paid ${t.reference ?? t.requestId} for ${f.mark}, and its ledger has no payout for it`);

        const rows = db.prepare("SELECT i.invoice_no AS no, i.status AS status, p.status AS proposal FROM ap_invoices i LEFT JOIN proposals p ON p.proposal_id = i.proposal_id").all() as { no: string; status: string; proposal: string | null }[];
        out.open.push(...rows.filter((r) => r.proposal === "APPROVED" || r.proposal === "EXECUTING").map((r) => r.no));
        if (!over) continue;
        const kept = new Map((of("invoices") as { invoice_no: string; status: string }[]).map((r) => [r.invoice_no, r.status]));
        for (const b of f.bills) {
          const mine = rows.filter((r) => r.no === b.no), r = mine[0], paid = payouts.some((p) => p.invoice_no.startsWith(b.no) && p.status === "PAID");
          if (mine.length > 1) wrong("paid_twice", `${b.no} was handed in once and is on the list ${mine.length} times`);
          if (!r) {
            // The server said yes to it, or its people never got it in: only then is it nowhere.
            if (b.id) wrong("lost", `${b.no} was taken in, and is nowhere`); else { out.refused++; because(b.why ?? "no reason"); if (!b.why) wrong("lost", `${b.no} was not taken in, and nobody was told why`); }
          } else if (paid) {
            out.paid++;
            if (r.status !== "paid") wrong("stuck", `${b.no} was paid, and stands as ${r.status}`);
            if (kept.get(b.no) !== "paid") wrong("stuck", `${b.no} was paid, and the cloud's database has it as ${kept.get(b.no) ?? "nothing"}`);
          } else if (b.approved || r.proposal === "APPROVED" || r.proposal === "EXECUTING") {
            // Also one whose payout was begun: it waits for the bank's word, and its people were told so.
            if (b.why) { out.waiting++; because(b.why); } else wrong("stuck", `${b.no} was signed, is ${r.status} (${r.proposal}), and nothing says why`);
          } else if (!b.sign) out.unsigned++;
          else if (b.why) { out.refused++; because(b.why); } else wrong("stuck", `${b.no} was to be paid, is ${r.status}, and nothing says why`);
        }
      } finally { db.close(); }
    }
  } finally { cloud.close(); }
  return out;
}

export const none = (): Record<Kind, number> => Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<Kind, number>;
export const count = (faults: readonly Fault[]): Record<Kind, number> => { const n = none(); for (const f of faults) n[f.kind]++; return n; };
