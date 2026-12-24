// "The ERP is the master" (30 Nov): a mode per company in which Purser does not keep the bills itself but takes them
// from the company's ERP, where its bookkeeper already approved them. Purser pulls each approved bill, runs its own checks
// on it (the supplier and bank account on the allowlist, the fraud checks, the duplicate guard, the reserve floors),
// plans the payment and files it for approval, as it does for an invoice from its own inbox: the CFO still signs it with
// the passkey, unless it is within the limit the CFO signed for paying alone (src/policy/approvals.ts approveWithinLimit).
// It pays the approved ones and writes each payment back to the bill in the ERP. Spec: docs/erp.md, "ERP is the master".
//
// The rules, each held by test/erp-master.test.ts against the Moneybird stand-in (test/fakes/moneybird.ts):
// - On only where the company chose it: the setting erp.master names the connector (setErpMaster, audited); otherwise
//   nothing is pulled.
// - Never a bill the ERP does not hold as approved and unpaid: a draft (unapproved), a bill with a payment on it or in a
//   payment run (paid, pending_payment), one deleted (void), or a state Purser does not know is skipped and recorded, never
//   planned. Before paying, the bill is read again and the same holds.
// - Idempotent on the ERP's bill id: erp_master_bills keeps one row per (connector, bill id), so a second pull plans
//   nothing again; the payout's request id is derived from the bill (src/payouts/requestId.ts), so not even a lost row
//   pays it twice; the write-back finds the payment by its transaction identifier (the Airwallex transfer's id).
// - What was signed is what is paid: the bill as Purser read it is a fixed text (billText) whose SHA-256 is in the terms
//   the CFO signs (evidence, type invoice). Before paying, the bill is read from the ERP again; a different amount, bank
//   account, supplier, due date or reference no longer hashes to what was signed, and the approval is cancelled
//   (cancelApproved: a new plan and a new signature are needed). The executor's own guard still checks the stored terms
//   against the signed hash.

import { createHash } from "node:crypto";
import { proposeInvoicePayment, type InvoiceOutcome } from "../agents/euroBill.js";
import type { Invoice } from "../agents/invoice.js";
import type { AirwallexRail, SandboxSim } from "../airwallex/port.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { executeInvoicePayment } from "../executors/invoicePayment.js";
import { limitRule } from "../ap/checkerCore.js";
import { fromCents, toCents } from "../lib/money.js";
import { approveWithinLimit, cancelApproved } from "../policy/approvals.js";
import { aloneLimit, getSetting, setSetting } from "../world/settings.js";
import { ErpError, type ConnectorName } from "./connector.js";
import type { MoneybirdBill, MoneybirdConnector } from "./moneybird.js";
import { busy, startRun, type ErpRun } from "./sync.js";

/** How the ERP holds a bill, in Purser's words; only `approved` is ever planned or paid. */
export type ErpBillStatus = "approved" | "unapproved" | "pending_payment" | "paid" | "void" | "unknown";

/** A bill as the ERP holds it: the supplier's bank account as the ERP pays it, amounts in whole cents. */
export interface ErpBill {
  erpId: string;
  number: string;
  vendor: string;
  /** The account holder's name as the ERP has it (Moneybird: sepa_iban_account_name), or the supplier's. */
  accountName: string;
  iban: string;
  bic: string;
  amountCents: number;
  currency: string;
  dueDate: string;
  reference: string;
  status: ErpBillStatus;
  /** The ERP's own word for it (Moneybird: new, saved, open, late, pending_payment, paid). */
  erpState: string;
}

/** What an ERP must offer for this mode: its approved bills, one bill as it is now, and a payment written back once. */
export interface ErpBillSource {
  readonly name: ConnectorName;
  approvedBills(): Promise<ErpBill[]>;
  /** null: the ERP no longer holds it (deleted). */
  bill(erpId: string): Promise<ErpBill | null>;
  /** Idempotent on transactionId: a payment already written with it is answered, never written again. */
  recordPayment(erpId: string, p: { transactionId: string; date: string; amountCents: number; currency: string }): Promise<string>;
}

/** Moneybird's states (its OpenAPI file, purchase invoices): open and late are booked and unpaid, so approved. */
export function moneybirdStatus(b: Pick<MoneybirdBill, "state" | "payments" | "paidCents">): ErpBillStatus {
  if (b.state === "paid") return "paid";
  if (b.state === "pending_payment") return "pending_payment";
  if (b.state === "new" || b.state === "saved") return "unapproved";
  // A payment on it already (in part): the ERP's books say money went; a person settles the rest, never Purser alone.
  if ((b.state === "open" || b.state === "late") && (b.payments > 0 || b.paidCents > 0)) return "paid";
  if (b.state === "open" || b.state === "late") return "approved";
  return "unknown";
}

/** The Moneybird connector as a bill source (live-tested connector; its reads here are GETs, its one write a payment). */
export function moneybirdBills(c: MoneybirdConnector): ErpBillSource {
  const of = (b: MoneybirdBill): ErpBill => ({
    erpId: b.id, number: b.reference ?? `MB-${b.id}`, vendor: b.supplier, accountName: b.accountName || b.supplier, iban: b.iban, bic: b.bic,
    amountCents: b.grossCents ?? -1, currency: b.currency ?? "", dueDate: b.dueDate ?? b.date ?? "", reference: b.reference ?? `MB-${b.id}`,
    status: b.grossCents === null || b.grossCents <= 0 ? "unknown" : moneybirdStatus(b), erpState: b.state,
  });
  return {
    name: "moneybird",
    approvedBills: async () => (await c.approvedPurchaseInvoices()).map(of),
    bill: async (id) => { const b = await c.purchaseBill(id); return b ? of(b) : null; },
    recordPayment: (id, p) => c.recordBillPayment(id, p),
  };
}

// --- The mode --------------------------------------------------------------------------------------------------------

/** The connector whose bills this company pays from, or null (off: Purser keeps its own bills, as before). */
export function erpMaster(db: DB): ConnectorName | null {
  const v = getSetting(db, "erp.master", "off");
  return v === "off" || v === "" ? null : (v as ConnectorName);
}

/** Switches the mode on for one connector, or off (null). Audited as setting.changed with who. */
export function setErpMaster(db: DB, connector: ConnectorName | null, by: string, now = new Date()): void {
  setSetting(db, "human", "erp.master", connector ?? "off", now);
  audit(db, "human", "erp_master.mode", connector ?? "off", { by }, now);
}

// --- The bill as signed ----------------------------------------------------------------------------------------------

/**
 * The bill as Purser read it, as fixed text: what the plan's evidence hashes and the CFO's signature covers. Its state
 * is not in it (open turning late changes nothing that was signed); everything that says who is paid how much, is.
 */
export function billText(source: ConnectorName, b: ErpBill): string {
  return [
    `Bill ${b.number} from the ERP (${source}, bill ${b.erpId})`,
    `Supplier: ${b.vendor}`,
    `Amount: ${b.currency} ${fromCents(b.amountCents)}`,
    `Due date: ${b.dueDate}`,
    `Pay by SWIFT to:`,
    `Account name: ${b.accountName}`,
    `IBAN: ${b.iban}`,
    `BIC: ${b.bic}`,
    `Payment reference: ${b.reference}`,
    "",
  ].join("\n");
}
export const billSha256 = (source: ConnectorName, b: ErpBill) => createHash("sha256").update(billText(source, b)).digest("hex");

const invoiceOf = (b: ErpBill): Invoice => ({ invoice_no: b.number, vendor: b.vendor, amount: fromCents(b.amountCents), currency: b.currency, due_date: b.dueDate, iban: b.iban, bic: b.bic, reference: b.reference });

// --- The ledger's record ---------------------------------------------------------------------------------------------

export type MasterStatus = "proposed" | "escalated" | "paid" | "written_back" | "refused";
export interface MasterRow { connector: string; erp_id: string; number: string; bill_sha256: string; proposal_id: string | null; status: MasterStatus; transfer_id: string | null; erp_payment_id: string | null; reason: string | null; updated_at: string }

const CREATE = `CREATE TABLE IF NOT EXISTS erp_master_bills (
  connector TEXT NOT NULL,
  erp_id TEXT NOT NULL,
  number TEXT NOT NULL,
  bill_sha256 TEXT NOT NULL,
  proposal_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'escalated', 'paid', 'written_back', 'refused')),
  transfer_id TEXT,
  erp_payment_id TEXT,
  reason TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (connector, erp_id)
)`;
const table = (db: DB) => db.exec(CREATE);
export function masterRows(db: DB, connector?: string): MasterRow[] {
  table(db);
  return (connector ? db.prepare("SELECT * FROM erp_master_bills WHERE connector = ? ORDER BY erp_id").all(connector) : db.prepare("SELECT * FROM erp_master_bills ORDER BY connector, erp_id").all()) as MasterRow[];
}
const rowOf = (db: DB, connector: string, erpId: string) => db.prepare("SELECT * FROM erp_master_bills WHERE connector = ? AND erp_id = ?").get(connector, erpId) as MasterRow | undefined;
function put(db: DB, r: Omit<MasterRow, "updated_at">, now: Date): void {
  db.prepare(`INSERT INTO erp_master_bills (connector, erp_id, number, bill_sha256, proposal_id, status, transfer_id, erp_payment_id, reason, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(connector, erp_id) DO UPDATE SET number = excluded.number, bill_sha256 = excluded.bill_sha256, proposal_id = excluded.proposal_id, status = excluded.status,
      transfer_id = excluded.transfer_id, erp_payment_id = excluded.erp_payment_id, reason = excluded.reason, updated_at = excluded.updated_at`)
    .run(r.connector, r.erp_id, r.number, r.bill_sha256, r.proposal_id, r.status, r.transfer_id, r.erp_payment_id, r.reason, now.toISOString());
}

export interface MasterLine { erp_id: string; number: string; step: "planned" | "paid_alone_ok" | "known" | "skipped" | "escalated" | "paid" | "refused" | "written_back" | "failed"; detail: string; proposal_id?: string }

function onlyIn(db: DB, source: ErpBillSource): void {
  const mode = erpMaster(db);
  if (mode !== source.name) throw new ErpError("config", `this company's bills are ${mode ? `taken from ${mode}` : "kept by Purser"} (setting erp.master), not from ${source.name}; nothing was pulled`);
}

// --- Pull, plan ------------------------------------------------------------------------------------------------------

/**
 * Pulls the ERP's approved bills and files a payment for each new one. A bill already known (by its id) is not planned
 * again; one that was escalated is planned again only when the ERP's bill changed. Within the CFO's limit to pay alone
 * the plan is approved by code (approveWithinLimit, with its own checks); above it, it waits for the CFO's passkey.
 */
export async function pullErpBills(db: DB, rail: AirwallexRail, source: ErpBillSource, now = new Date()): Promise<MasterLine[]> {
  onlyIn(db, source);
  table(db);
  const out: MasterLine[] = [];
  for (const b of await source.approvedBills()) {
    const line = { erp_id: b.erpId, number: b.number };
    if (b.status !== "approved") {
      audit(db, "treasury", "erp_master.skipped", `${source.name}:${b.erpId}`, { number: b.number, erp_state: b.erpState, status: b.status }, now);
      out.push({ ...line, step: "skipped", detail: `the ERP holds it as ${b.status} (${b.erpState}): never paid` });
      continue;
    }
    const sha = billSha256(source.name, b);
    const had = rowOf(db, source.name, b.erpId);
    if (had && !(had.status === "escalated" && had.bill_sha256 !== sha)) {
      out.push({ ...line, step: "known", detail: `already ${had.status}${had.proposal_id ? ` (${had.proposal_id})` : ""}`, ...(had.proposal_id ? { proposal_id: had.proposal_id } : {}) });
      continue;
    }
    const text = billText(source.name, b);
    const planned: InvoiceOutcome = await proposeInvoicePayment(db, rail, invoiceOf(b), text, now);
    if (planned.kind !== "proposed") {
      put(db, { connector: source.name, erp_id: b.erpId, number: b.number, bill_sha256: sha, proposal_id: null, status: "escalated", transfer_id: null, erp_payment_id: null, reason: planned.reason.slice(0, 600) }, now);
      audit(db, "treasury", "erp_master.escalated", `${source.name}:${b.erpId}`, { number: b.number, reason: planned.reason.slice(0, 600) }, now);
      out.push({ ...line, step: "escalated", detail: planned.reason });
      continue;
    }
    const pid = planned.proposal.proposal_id;
    put(db, { connector: source.name, erp_id: b.erpId, number: b.number, bill_sha256: sha, proposal_id: pid, status: "proposed", transfer_id: null, erp_payment_id: null, reason: null }, now);
    audit(db, "treasury", "erp_master.planned", `${source.name}:${b.erpId}`, { number: b.number, proposal_id: pid, bill_sha256: sha }, now);
    const limit = aloneLimit(db);
    if (limit && limitRule(limit, b.currency, fromCents(b.amountCents)).rule === null) {
      const ok = approveWithinLimit(db, { proposalId: pid, limit, rule: `within the ${limit.currency} ${limit.amount} the CFO lets Purser pay alone: a bill the ERP approved, Purser's checks found nothing that stops it`, agent: "payer" }, now);
      out.push({ ...line, step: ok.ok ? "paid_alone_ok" : "planned", detail: ok.ok ? "approved by code within the CFO's limit" : `waits for the CFO's passkey: ${ok.reason}`, proposal_id: pid });
    } else {
      out.push({ ...line, step: "planned", detail: "waits for the CFO's passkey", proposal_id: pid });
    }
  }
  return out;
}

// --- Pay, write back -------------------------------------------------------------------------------------------------

const signedBillSha = (db: DB, proposalId: string): string | null => {
  const r = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string } | undefined;
  if (!r) return null;
  const ev = (JSON.parse(r.terms_json) as { evidence?: { type?: string; sha256?: string }[] }).evidence ?? [];
  return ev.find((e) => e.type === "invoice")?.sha256 ?? null;
};
const proposalStatus = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string } | undefined)?.status ?? null;

/**
 * Pays each approved plan whose bill the ERP still holds as approved and unchanged, then writes each paid one back to
 * the ERP. A bill changed after signing, or no longer approved, is refused and its approval cancelled.
 */
export async function payErpBills(db: DB, rail: AirwallexRail, sim: SandboxSim | null, source: ErpBillSource, now = new Date(), clock: () => Date = () => now): Promise<MasterLine[]> {
  onlyIn(db, source);
  table(db);
  const out: MasterLine[] = [];
  for (const r of masterRows(db, source.name).filter((x) => x.status === "proposed" && x.proposal_id)) {
    const line = { erp_id: r.erp_id, number: r.number, proposal_id: r.proposal_id! };
    const st = proposalStatus(db, r.proposal_id!);
    if (st !== "APPROVED") {
      if (st && st !== "PENDING_APPROVAL") out.push({ ...line, step: "known", detail: `the plan is ${st}` });
      continue;
    }
    const refuse = (why: string) => {
      const c = cancelApproved(db, r.proposal_id!, { by: "purser", how: `erp master: ${why}`.slice(0, 200) }, now);
      put(db, { ...r, status: "refused", reason: why.slice(0, 600) }, now);
      audit(db, "treasury", "erp_master.refused", `${source.name}:${r.erp_id}`, { number: r.number, proposal_id: r.proposal_id, reason: why.slice(0, 600), approval_cancelled: c.ok }, now);
      out.push({ ...line, step: "refused", detail: why });
    };
    let fresh: ErpBill | null;
    try { fresh = await source.bill(r.erp_id); } catch (e) {
      out.push({ ...line, step: "failed", detail: `the ERP could not be read (${(e as Error).message}); not paid, tried again next run` });
      continue;
    }
    if (!fresh) { refuse("the ERP no longer holds the bill (deleted: void)"); continue; }
    if (fresh.status !== "approved") { refuse(`the ERP now holds the bill as ${fresh.status} (${fresh.erpState})`); continue; }
    const signed = signedBillSha(db, r.proposal_id!);
    const now_ = billSha256(source.name, fresh);
    if (!signed || signed !== now_ || now_ !== r.bill_sha256) {
      const was = r.bill_sha256 === signed ? "" : "; the plan's record of it differs too";
      refuse(`the bill changed in the ERP after the CFO signed (now ${fresh.currency} ${fromCents(fresh.amountCents)} to IBAN ending ${fresh.iban.slice(-4)}): its hash ${now_.slice(0, 12)}… is not the signed ${String(signed).slice(0, 12)}…${was}; a new plan and a new signature are needed`);
      continue;
    }
    try {
      const res = await executeInvoicePayment(db, rail, sim, r.proposal_id!, clock);
      put(db, { ...r, status: "paid", transfer_id: res.transfer.id, reason: null }, now);
      audit(db, "treasury", "erp_master.paid", `${source.name}:${r.erp_id}`, { number: r.number, proposal_id: r.proposal_id, transfer_id: res.transfer.id }, now);
      out.push({ ...line, step: "paid", detail: `transfer ${res.transfer.id}` });
    } catch (e) {
      out.push({ ...line, step: "failed", detail: (e as Error).message.slice(0, 400) });
    }
  }
  out.push(...(await writeBack(db, source, now)));
  return out;
}

/** Each paid bill whose transfer the ledger holds as PAID, written to the ERP once (by the transfer's id). */
export async function writeBack(db: DB, source: ErpBillSource, now = new Date()): Promise<MasterLine[]> {
  const run = startRun(db, source.name);
  if (!run) return [{ erp_id: "", number: "", step: "failed", detail: busy(source.name) }];
  try { return await writeEach(db, source, now, run); } finally { run.end(); }
}

/**
 * A person looked in the ERP for a payment whose booking was unclear: "booked" with its id there when it holds it,
 * "retry" when it does not, so the next run writes it.
 */
export function settleWriteBack(db: DB, connector: string, erpId: string, as: { booked: string } | "retry", by: string, now = new Date()): void {
  table(db);
  const r = rowOf(db, connector, erpId);
  if (!r || r.status !== "paid" || !r.reason) throw new Error(`the payment of bill ${erpId} does not wait for a person in ${connector}`);
  if (!by.trim()) throw new Error("say who settles it");
  const id = as === "retry" ? null : as.booked.trim();
  if (id === "") throw new Error(`say which payment ${connector} holds for it`);
  put(db, { ...r, reason: null, ...(id ? { status: "written_back" as const, erp_payment_id: id } : {}) }, now);
  audit(db, "treasury", "erp_master.settled", `${connector}:${erpId}`, { number: r.number, transfer_id: r.transfer_id, by, as: id ? "booked" : "retry", erp_payment_id: id }, now);
}

async function writeEach(db: DB, source: ErpBillSource, now: Date, run: ErpRun): Promise<MasterLine[]> {
  table(db);
  const out: MasterLine[] = [];
  for (const r of masterRows(db, source.name).filter((x) => x.status === "paid" && x.transfer_id)) {
    const t = db.prepare("SELECT amount, currency, status, updated_at FROM transfers WHERE transfer_id = ?").get(r.transfer_id) as { amount: string; currency: string; status: string; updated_at: string } | undefined;
    if (!t || t.status !== "PAID") continue;
    if (r.reason) { out.push({ erp_id: r.erp_id, number: r.number, step: "failed", detail: r.reason }); continue; }
    if (!run.keep()) { out.push({ erp_id: r.erp_id, number: r.number, step: "failed", detail: busy(source.name) }); continue; }
    try {
      const id = await source.recordPayment(r.erp_id, { transactionId: r.transfer_id!, date: t.updated_at.slice(0, 10), amountCents: toCents(t.amount), currency: t.currency });
      put(db, { ...r, status: "written_back", erp_payment_id: id }, now);
      audit(db, "treasury", "erp_master.written_back", `${source.name}:${r.erp_id}`, { number: r.number, transfer_id: r.transfer_id, erp_payment_id: id }, now);
      out.push({ erp_id: r.erp_id, number: r.number, step: "written_back", detail: `payment ${id} in ${source.name}` });
    } catch (e) {
      if (e instanceof ErpError && e.kind === "needs_review") {
        // It may be booked there: kept with its reason, and not sent again until a person settles it.
        const reason = `the payment waits for a person in ${source.name}: ${e.message}`.slice(0, 600);
        put(db, { ...r, reason }, now);
        audit(db, "treasury", "erp_master.needs_review", `${source.name}:${r.erp_id}`, { number: r.number, transfer_id: r.transfer_id, reason }, now);
        out.push({ erp_id: r.erp_id, number: r.number, step: "failed", detail: reason });
        continue;
      }
      out.push({ erp_id: r.erp_id, number: r.number, step: "failed", detail: `the payment could not be written to ${source.name} (${(e as Error).message.slice(0, 300)}); tried again next run` });
    }
  }
  return out;
}
