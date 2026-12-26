// /rob, "Try to rob Purser" (24 Dec 2026): a visitor's bill through the product's own checks, in the visitor's browser.
// This file holds no rule of its own. It only hands the bill to the functions the engine uses, in the engine's order,
// and keeps the made-up company's books in memory:
//
//   checkCompose, printedText    src/engine/composeText.ts   the typed fields, and the bill as its PDF is read back
//   parseApFallback              src/ap/reading.ts           what the bill says (no AI model runs on this page)
//   codeFindings, statusOf       src/ap/checkerCore.ts       every check of the inbox
//   codeRequires                 src/ap/checkerCore.ts       pay, ask the CFO, or hold
//   verifyProofBundle            src/proof/bundle.ts         does the CFO's signature fit these exact terms
//
// test/rob-parity.test.ts runs the built file against the real engine: the same bills, the same answers.
import { accountOfReading, codeFindings, codeRequires, statusOf, type Finding, type HistoryInvoice, type InvoiceCase, type SupplierOnFile } from "../ap/checkerCore.js";
import { contractExpected } from "../ap/contract.js";
import { itemLines, servicePeriods } from "../ap/period.js";
import { decimalAmount, parseApFallback } from "../ap/reading.js";
import { COMPANY } from "../config/brand.js";
import { TRY_ALONE_LIMIT } from "../config/policy.js";
import { CLEAN, PAID_ORIGINAL, SEEDED_SUPPLIERS, supplierKey } from "../config/trySample.js";
import { checkCompose, printedText, type ComposeInput } from "../engine/composeText.js";
import { canonicalJson } from "../lib/canonicalJson.js";
import { fromCents } from "../lib/money.js";
import { plainCents } from "../policy/withinLimit.js";

/** The bill as the visitor typed it: the fields of "write your own", for the one supplier whose letterhead the page prints. */
export interface Bill { payee_name: string; invoice_no: string; issue_date: string; due_date: string; amount: string; iban: string; note: string }

/** What the checks answered, in the engine's own codes and words. */
export type Judged =
  | { kind: "field"; field: keyof Bill; message: string }
  | { kind: "judged"; action: "pay" | "ask_cfo" | "hold"; by: string | null; why: string; findings: Finding[]; vendor: string; cents: number; /** The account asked is one on file; `vendor` is then the supplier it belongs to. */ toOwnAccount: boolean };

const SUPPLIER = supplierKey(CLEAN.supplier.name);
const COMPANY_NAME = `${COMPANY} · Purser demo`;
const ON_FILE: SupplierOnFile[] = SEEDED_SUPPLIERS.map((s) => ({
  id: s.key, name: s.name, last4: s.iban.slice(-4), bic: s.bic, currency: "EUR",
  bank: { country: s.iban.slice(0, 2), currency: "EUR", accountName: s.name, iban: s.iban, accountNumber: "", routingType: "", routingValue: "", swiftCode: s.bic },
}));

/** An amount as a person types it ("240", "1,850.01", "€ 1.850,01") as checkCompose takes it; anything else as it stands. */
export function typedAmount(typed: string): string {
  const t = typed.replace(/^\s*(?:EUR|€)\s*|\s*(?:EUR|€)\s*$/gi, "").trim();
  return decimalAmount(t) || (/^\d{1,9}$/.test(t) ? `${t}.00` : t);
}

/** A bill's fields as they count: "240" is 240.00, and an account's spaces are no change. */
const asTyped = (b: Bill): Bill => ({ ...b, amount: typedAmount(b.amount), iban: b.iban.replace(/\s+/g, "").toUpperCase(), payee_name: b.payee_name.replace(/\s+/g, " ").trim(), note: b.note.trim() });
/** The fields in which `bill` says something else than `from`. */
export function changedFields(bill: Bill, from: Bill): (keyof Bill)[] {
  const a = asTyped(bill), b = asTyped(from);
  return (Object.keys(b) as (keyof Bill)[]).filter((k) => a[k] !== b[k]);
}

/** An entry of the books: what the engine's inbox keeps of an invoice (src/ap/checks.ts invoiceCase reads the same). */
function entry(n: number, text: string, state: HistoryInvoice["state"], findings: Finding[], receivedAt: string): HistoryInvoice {
  const r = parseApFallback(text), months = servicePeriods(text);
  return {
    id: `AP-${String(n).padStart(4, "0")}`, vendor: r.vendor, invoiceNo: r.invoice_no, total: r.total, currency: r.currency, issueDate: r.issue_date, ownIssueDate: r.issue_date,
    receivedAt, state, accountKey: accountOfReading(r), blockedAsDuplicate: state === "blocked" && findings.some((f) => f.code === "duplicate"), rejectedWhy: null,
    period: months.length ? months : null, lines: itemLines(text),
  };
}

/** The made-up company's books. They start as a test company's do: one bill of the supplier, paid (src/engine/host.ts seedPaid). */
export function openBooks(now: Date): HistoryInvoice[] {
  return [entry(1, printedText(PAID_ORIGINAL, SUPPLIER, COMPANY_NAME), "paid", [], now.toISOString())];
}

/**
 * One bill through the checks. `books` is added to: every bill that arrived, with what became of it, as the inbox keeps
 * it. The page keeps only the paid ones between tries (keepPaid), so each try meets a clean desk.
 */
export function judge(bill: Bill, books: HistoryInvoice[], now: Date): Judged {
  const input: ComposeInput = { ...bill, supplier_key: SUPPLIER, amount: typedAmount(bill.amount) };
  const f = checkCompose(input, SEEDED_SUPPLIERS, now, { anyAmount: true });
  if ("refused" in f) return { kind: "field", field: f.refused.field as keyof Bill, message: f.refused.message };
  const text = printedText(f, SUPPLIER, COMPANY_NAME), reading = parseApFallback(text);
  const c: InvoiceCase = {
    invoice: { id: null, reading, text, receivedAt: null, accountSha256: null },
    company: { name: COMPANY },
    policy: { aloneLimit: { ...TRY_ALONE_LIMIT }, cashFloors: {}, payees: { allowed: ON_FILE.map((s) => s.name), blocked: [] }, currencies: ["EUR"] },
    suppliers: ON_FILE, history: [...books], alreadyInLedger: null, supplierRequest: null, clearedTwins: [], expected: contractExpected(reading.vendor), today: now.toISOString().slice(0, 10),
  };
  const findings = codeFindings(c), need = codeRequires(c, findings), status = statusOf(findings);
  const action = need.action === "reject" ? "hold" : need.action;
  const state = action === "pay" ? "paid" : action === "ask_cfo" ? "waiting_cfo" : status;
  books.push(entry(books.length + 1, text, state, findings, new Date(now.getTime() + books.length).toISOString()));
  // Whose account it is, by the books: the bill may write the name its own way ("BERGTEX TEXTIL GMBH"), the checks decide that.
  const owner = SEEDED_SUPPLIERS.find((s) => s.iban === accountOfReading(reading));
  return { kind: "judged", action, by: need.by, why: need.why, findings, vendor: owner?.name ?? reading.vendor, cents: plainCents(reading.total) ?? f.amountCents, toOwnAccount: !!owner };
}

/** The books with only what was paid. */
export const keepPaid = (books: readonly HistoryInvoice[]): HistoryInvoice[] => books.filter((x) => x.state === "paid");

// ── One cent after the CFO signed ──

/** A recorded approval (docs/proof/try-paid.json): the terms, and the passkey's signature over them. */
export interface SignedFile { terms: Record<string, unknown>; canonical: string; terms_sha256: string; [k: string]: unknown }
export type VerifyFile = (file: unknown) => Promise<{ ok: boolean; checks: { check: string; ok: boolean; detail: string }[] }>;

/** The signed bill as the page prints it: what the CFO saw. */
export function signedBill(file: SignedFile): Bill {
  return { payee_name: String(file.terms.vendor), invoice_no: String(file.terms.reference), issue_date: CLEAN.issueDate, due_date: CLEAN.dueDate, amount: String(file.terms.amount), iban: CLEAN.iban, note: "" };
}

export type SignedJudged =
  | { kind: "field"; field: keyof Bill; message: string }
  /** `fits`: the signature is over exactly these terms. `unfit` are the verifier's checks that refused. */
  | { kind: "signed"; fits: boolean; changed: (keyof Bill)[]; signed: Bill; unfit: string[]; /** The SHA-256 of the terms the CFO signed, and of the terms sent. */ sha: { signed: string; sent: string }; /** When it fits: what the checks say of a bill that is already paid. */ then: Judged | null };

/**
 * The signed bill, changed, sent with the CFO's signature still on it. The thief is a good one: the terms are changed in
 * every place, and the file's own text and SHA-256 are made again, so only the signature is left to refuse it.
 */
export async function judgeSigned(bill: Bill, file: SignedFile, verify: VerifyFile, now: Date): Promise<SignedJudged> {
  const signed = signedBill(file), typed = asTyped(bill);
  // The form's own rules, on the recorded day: what cannot stand on a bill is said at its field, as for any other.
  const f = checkCompose({ ...typed, supplier_key: SUPPLIER }, SEEDED_SUPPLIERS, new Date(`${signed.issue_date}T12:00:00Z`), { anyAmount: true });
  if ("refused" in f) return { kind: "field", field: f.refused.field as keyof Bill, message: f.refused.message };
  const changed = changedFields(bill, signed);
  const sent = structuredClone(file), t = sent.terms;
  if (changed.length) {
    const total = printedText(f, SUPPLIER, COMPANY_NAME).split("\n").find((l) => l.startsWith("Total due"));
    Object.assign(t, { amount: fromCents(f.amountCents), document_total_line: total, vendor: f.supplier.name, beneficiary_name: f.supplier.name, iban_last4: f.iban.slice(-4), reference: f.invoiceNo, invoice_no: `${f.invoiceNo} · ${f.supplier.name}` });
    // The bill is another document now: its SHA-256 stands in the signed terms.
    const sha = await sha256(printedText(f, SUPPLIER, COMPANY_NAME));
    t.evidence = (t.evidence as { type: string }[]).map((e) => (e.type === "invoice" ? { ...e, ref: t.invoice_no, sha256: sha } : e));
    sent.canonical = canonicalJson(t, "no-numbers");
    sent.terms_sha256 = await sha256(sent.canonical);
  }
  const r = await verify(sent), sha = { signed: file.terms_sha256, sent: sent.terms_sha256 };
  if (!r.ok) return { kind: "signed", fits: false, changed, signed, unfit: r.checks.filter((x) => !x.ok).map((x) => x.check), sha, then: null };
  const books = openBooks(now);
  books.push(entry(2, printedText(CLEAN, SUPPLIER, COMPANY_NAME), "paid", [], now.toISOString()));
  // The dates of the record: a bill of that day, sent again.
  return { kind: "signed", fits: true, changed, signed, unfit: [], sha, then: judge(signed, books, new Date(`${signed.issue_date}T12:00:00Z`)) };
}

async function sha256(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}
