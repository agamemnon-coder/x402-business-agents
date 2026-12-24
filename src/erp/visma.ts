// The Visma eAccounting connector, built from the vendor's own OpenAPI file for API v2
// (https://eaccountingapi.vismaonline.com/openapi/v2.json) and guides (developer.vismaonline.com), read on
// 24 December 2026; the vendor is now called Spiris, and outside Sweden the product is still eAccounting. The tests
// check every request against that file's shapes (test/fixtures/visma/openapi-subset.json). It has only ever run
// against that stand-in: never against a real company or Visma's sandbox.
//
// - Sign-in: OAuth 2.0 authorization code; src/erp/auth.ts refreshingTokens keeps the newest refresh token.
// - A bill goes as a draft (POST supplierinvoicedrafts), always with allowAutomaticPostToLedger=false: without it Visma
//   may post straight to the ledger. A journal entry goes as a voucher draft. The bookkeeper books both.
// - A payment has no draft: Visma posts it at once. So it is only recorded on a bill the bookkeeper has booked, for
//   exactly what is open. No request lists a bill's payments, so what is still open is the proof: a bill with nothing
//   open is never paid on again, and a part payment, which could not be told from its own repeat, is a person's.
// - No idempotency key exists. Purser's key stands in the row and voucher texts and is looked for before a write.
//
// Not certain from the file, and to be tried in Visma's Dutch sandbox first (docs/integrations/visma-eaccounting.md):
// whether a draft wants more rows than the costs, and which fields a $filter takes.

import { z } from "zod";
import type { TokenProvider } from "./auth.js";
import { ErpError, step, type ErpAccount, type ErpConnector, type ErpVendorRow, type HttpRequest, type PaymentStatus, type PushProgress, type RefResolver, type Transport } from "./connector.js";
import { amount, VAT_CODES, type JournalEntry, type ObjectKind, type Payment, type PurchaseInvoice, type VatCode, type Vendor } from "./model.js";
import { centsOf, compact, errorText, mustMatch, onlyListed, type PackageBill, parsed, type ReadsOpenBills, stableKey } from "./packages.js";
import { base64, callJson, jsonMap, odataString } from "./rest.js";

export const VISMA_BASE_URL = "https://eaccountingapi.vismaonline.com/v2";
export const VISMA_TOKEN_URL = "https://identity.vismaonline.com/connect/token";
const PAGE = 1000;
const GUID = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";

export interface VismaConfig {
  baseUrl: string;
  /** Visma's VAT code id for each of Purser's treatments that is used. */
  vatCodes: Partial<Record<VatCode, string>>;
  /** Purser account code to a Visma account number, where they differ. */
  glMap: Record<string, string>;
  /** The terms of payment id a new supplier gets (Visma requires one). */
  termsOfPaymentId?: string;
  /** The bank account in Purser's chart a paid open bill is booked on. */
  paymentAccount: string;
  verify?: boolean;
}

/** Every request the connector can make. No PUT, no DELETE, and no "convert": booking a draft is a person's. */
const LIST = [
  ["GET", "/accounts"], ["GET", "/vatcodes"], ["GET", "/bankaccounts"], ["GET", "/suppliers"], ["GET", `/suppliers/${GUID}`], ["POST", "/suppliers"],
  ["GET", "/supplierinvoices"], ["GET", `/supplierinvoices/${GUID}`], ["POST", `/supplierinvoices/${GUID}/payments`],
  ["GET", "/supplierinvoicedrafts"], ["GET", `/supplierinvoicedrafts/${GUID}`], ["POST", "/supplierinvoicedrafts"],
  ["GET", "/voucherdrafts"], ["GET", "/vouchers"], ["POST", "/voucherdrafts"], ["POST", "/attachments"],
].map(([method, path]) => ({ method: method!, path: new RegExp(`^${path}$`) }));
export const vismaAllowed = (method: string, url: string, baseUrl = VISMA_BASE_URL) => onlyListed("Visma eAccounting", baseUrl, LIST, method, url);

const Guid = z.string().regex(new RegExp(`^${GUID}$`));
const Text = z.string().nullish();
const Num = z.number().nullish();
const paged = <T extends z.ZodType>(item: T) => z.object({ Meta: z.object({ TotalNumberOfPages: z.number().int().nonnegative() }), Data: z.array(item) });
const Account = z.object({ Number: z.string(), Name: z.string(), IsActive: z.boolean().nullish(), IsBlockedForManualBooking: z.boolean().nullish() });
const VatCodeRow = z.object({ Id: Guid, Code: Text, Description: Text, VatRate: Num });
const BankAccount = z.object({ Id: Guid, LedgerAccountNumber: z.number().int(), IsActive: z.boolean().nullish(), CurrencyCode: Text });
const Supplier = z.object({ Id: Guid, Name: z.string(), VatNumber: Text, BankIban: Text, BankAccountNumber: Text, BankBic: Text, Note: Text });
const Row = z.object({ DebitAmount: Num, TransactionText: Text });
const Draft = z.object({ Id: Guid, SupplierId: Guid, InvoiceNumber: Text, TotalAmount: Num, Vat: Num, Rows: z.array(Row).nullish() });
const Bill = z.object({
  Id: Guid, SupplierId: Guid, SupplierName: Text, InvoiceNumber: Text, DueDate: Text, CurrencyCode: Text, TotalAmount: Num, Vat: Num, RemainingAmountInvoiceCurrency: Num, RemainingAmount: Num,
  Status: z.number().int().nullish(), PaymentStatus: z.number().int().nullish(), CreatedFromDraftId: Text, IsCreditInvoice: z.boolean().nullish(), Rows: z.array(z.object({ TransactionText: Text })).nullish(),
});
type Bill = z.output<typeof Bill>;
const Voucher = z.object({ Id: Guid, VoucherText: Text });
const Made = z.object({ Id: Guid });

/** Visma's error code and message; never the whole body. */
export function vismaError(body: string): string {
  try {
    const e = z.object({ ErrorCode: z.number().nullish(), DeveloperErrorMessage: Text }).parse(JSON.parse(body));
    return errorText([e.ErrorCode, e.DeveloperErrorMessage]);
  } catch { return ""; }
}

/** Unpaid and not on its way: 3 unpaid, 7 overdue, 8 not exported, 10 not sent to the bank, 13 cancelled, 14 rejected. */
const UNPAID = new Set([3, 7, 8, 10, 13, 14]);
const tagged = (text: string, key: string, max: number) => `${text.slice(0, max - key.length - 3)} [${key}]`;

export class VismaConnector implements ErpConnector, ReadsOpenBills {
  readonly name = "visma" as const;
  readonly looksFirst = true;
  /** Every key is made from the entry's id alone, so a second version could be taken for the first. */
  readonly correctsJournals = false;
  private chart: z.output<typeof Account>[] | null = null;
  constructor(private readonly cfg: VismaConfig, private readonly transport: Transport, private readonly tokens: TokenProvider) {}

  private async call<S extends z.ZodType>(schema: S, method: HttpRequest["method"], path: string, body?: unknown): Promise<z.output<S>> {
    const url = `${this.cfg.baseUrl}${path}`;
    vismaAllowed(method, url, this.cfg.baseUrl);
    const { json } = await callJson<unknown>(this.transport, this.tokens, { method, url, ...(body !== undefined ? { body } : {}) }, vismaError);
    return parsed(schema, json, `${method} ${path.split("?")[0]}`);
  }

  private async list<T extends z.ZodType>(item: T, path: string, filter?: string): Promise<z.output<T>[]> {
    const out: z.output<T>[] = [];
    for (let p = 1; p <= 1000; p++) {
      const a = await this.call(paged(item), "GET", `${path}?$page=${p}&$pagesize=${PAGE}${filter ? `&$filter=${encodeURIComponent(filter)}` : ""}`);
      out.push(...(a.Data as z.output<T>[]));
      if (p >= a.Meta.TotalNumberOfPages) return out;
    }
    throw new ErpError("unexpected", `GET ${path}: more than 1000 pages`);
  }

  private async account(code: string): Promise<number> {
    const want = this.cfg.glMap[code] ?? code;
    const a = (this.chart ??= await this.list(Account, "/accounts")).find((x) => x.Number === want);
    if (!a || !/^\d{1,10}$/.test(want)) throw new ErpError("config", `Visma eAccounting has no account ${want}; map Purser account ${code} in ERP_VISMA_GL_MAP`);
    if (a.IsActive === false || a.IsBlockedForManualBooking) throw new ErpError("config", `Visma eAccounting's account ${want} (Purser account ${code}) cannot be booked on`);
    return Number(want);
  }

  async pullChartOfAccounts(): Promise<ErpAccount[]> {
    this.chart = null;
    return (this.chart = await this.list(Account, "/accounts")).map((a) => ({ code: a.Number, name: a.Name, externalId: a.Number, ...(a.IsActive === false ? { note: "not active" } : {}) }));
  }
  async pullVendors(): Promise<ErpVendorRow[]> {
    return (await this.list(Supplier, "/suppliers")).map((s) => ({ externalId: s.Id, name: s.Name, ...(s.VatNumber ? { vatId: s.VatNumber } : {}) }));
  }
  /** For the person who fills in ERP_VISMA_VAT_CODES. */
  async pullTaxRates(): Promise<{ id: string; name: string; percentage: string; type: string }[]> {
    return (await this.list(VatCodeRow, "/vatcodes")).map((v) => ({ id: v.Id, name: v.Description ?? v.Code ?? "", percentage: v.VatRate === null || v.VatRate === undefined ? "" : String(v.VatRate), type: v.Code ?? "" }));
  }

  async pushVendor(v: Vendor): Promise<string> {
    if (!this.cfg.termsOfPaymentId) throw new ErpError("config", "Visma eAccounting needs terms of payment for a new supplier; set ERP_VISMA_TERMS_OF_PAYMENT_ID");
    if (v.name.length > 50) throw new ErpError("validation", `supplier ${v.id}: the name is longer than the 50 characters Visma eAccounting takes`);
    // The bank account is left for the bookkeeper: Visma does not say which of its fields holds a Dutch supplier's IBAN.
    return (await this.call(Made, "POST", "/suppliers", {
      Name: v.name, TermsOfPaymentId: this.cfg.termsOfPaymentId, CurrencyCode: v.currency, IsActive: true, Note: stableKey("supplier", v.id), ...(v.vatId ? { VatNumber: v.vatId } : {}), ...(v.country ? { CountryCode: v.country } : {}), ...(v.email ? { EmailAddress: v.email } : {}),
    })).Id;
  }

  async pushPurchaseInvoice(inv: PurchaseInvoice, refs: RefResolver, progress?: PushProgress): Promise<string> {
    const supplier = guidRef(refs.vendor(inv.vendorId), `vendor ${inv.vendorId}`);
    if (inv.number.length > 50) throw new ErpError("validation", `invoice ${inv.id}: its number is longer than the 50 characters Visma eAccounting takes`);
    const key = stableKey("bill", inv.id);
    const Rows: Record<string, unknown>[] = [];
    for (const [i, l] of inv.lines.entries()) {
      const vat = this.cfg.vatCodes[l.vatCode];
      if (!vat) throw new ErpError("config", `no Visma eAccounting VAT code for ${l.vatCode}; set its id in ERP_VISMA_VAT_CODES`);
      Rows.push({ LineNumber: i + 1, AccountNumber: await this.account(l.glAccount), ...(l.netCents < 0 ? { CreditAmount: amount(-l.netCents) } : { DebitAmount: amount(l.netCents) }), VatCodeId: vat, VatAmount: amount(l.vatCents), TransactionText: tagged(l.description, key, 100) });
    }
    const pdf = inv.pdf;
    const attachment = pdf ? await step(progress, "attachment", async () => (await this.call(Made, "POST", "/attachments", { ContentType: "application/pdf", FileName: pdf.fileName.slice(0, 200), Data: base64(pdf.bytes) })).Id) : null;
    // Once the PDF is recorded as sent, a run resumes here without asking again: so ask whether the draft went through.
    const id = await step(progress, "draft", async () => (attachment ? await this.findExisting("invoice", inv, refs) : null) ?? (await this.call(Made, "POST", "/supplierinvoicedrafts?allowAutomaticPostToLedger=false&useDefaultVatCodes=false&duplicateCheckExtendedValidation=true", {
      SupplierId: supplier, IsCreditInvoice: false, InvoiceNumber: inv.number, InvoiceDate: inv.issueDate, DueDate: inv.dueDate, TotalAmount: amount(inv.totals.grossCents), Vat: amount(inv.totals.vatCents), CurrencyCode: inv.currency, Rows,
      ...(attachment ? { Attachments: { DocumentType: 4, AttachmentIds: [attachment] } } : {}),
    })).Id);
    if (this.cfg.verify !== false) await mustMatch("Visma eAccounting", id, () => this.difference(inv, id));
    return id;
  }

  async pushCreditNote(original: PurchaseInvoice): Promise<string> {
    throw new ErpError("validation", `invoice ${original.number}: a correction is made in Visma eAccounting by a person, who can still change or remove the draft; nothing was sent`);
  }

  async pushPayment(p: Payment, refs: RefResolver): Promise<string> {
    const ref = guidRef(refs.invoice(p.invoiceId), `invoice ${p.invoiceId}`);
    return this.pay(ref, { reference: p.airwallexTransferId ?? `purser-${p.id}`, date: p.date, cents: p.amountCents, currency: p.currency, account: p.bankAccount });
  }
  async recordBillPayment(id: string, p: { transactionId: string; date: string; amountCents: number; currency: string }): Promise<string> {
    return this.pay(guidRef(id, `bill ${id}`), { reference: p.transactionId, date: p.date, cents: p.amountCents, currency: p.currency, account: this.cfg.paymentAccount });
  }

  /** `ref` is a booked bill's id, or the draft Purser sent that became one. */
  private async booked(ref: string): Promise<Bill | null> {
    try { return await this.call(Bill, "GET", `/supplierinvoices/${ref}`); } catch (e) { if (!(e instanceof ErpError && e.kind === "not_found")) throw e; }
    return (await this.list(Bill, "/supplierinvoices", `CreatedFromDraftId eq ${ref}`)).find((b) => b.CreatedFromDraftId === ref) ?? null;
  }

  private async pay(ref: string, p: { reference: string; date: string; cents: number; currency: string; account: string }): Promise<string> {
    if (this.cfg.verify !== false) {
      const bill = await this.booked(ref);
      if (!bill) throw new ErpError("validation", "the bill is still a draft in Visma eAccounting: the bookkeeper books it first, then its payment is recorded");
      ref = bill.Id;
      const [total, open] = [centsOf(bill.TotalAmount), centsOf(bill.RemainingAmountInvoiceCurrency)];
      if (open === 0) return `paid:${bill.Id}`;
      if (bill.CurrencyCode !== p.currency || open === null || open !== total || open !== p.cents) throw new ErpError("validation", `bill ${bill.InvoiceNumber ?? bill.Id} is not open for exactly this amount in Visma eAccounting; a person records the payment`);
    }
    const ledger = await this.account(p.account);
    const bank = (await this.list(BankAccount, "/bankaccounts")).find((b) => b.LedgerAccountNumber === ledger && b.IsActive !== false);
    if (!bank) throw new ErpError("config", `Visma eAccounting has no bank account on ledger account ${ledger}`);
    const Paid = z.object({ PaymentAmount: z.number() });
    try {
      await this.call(Paid, "POST", `/supplierinvoices/${ref}/payments`, { CompanyBankAccountId: bank.Id, PaymentAmount: amount(p.cents), PaymentCurrency: p.currency, PaymentDate: p.date, PaymentType: 2, Reference: p.reference.slice(0, 100) });
    } catch (e) {
      if (!(e instanceof ErpError) || !e.ambiguous) throw e;
      // Visma can find no payment by a key: only what is still open shows it. Closed now: it was booked. Otherwise it
      // may still be on its way, so a person looks; it is never sent again.
      const now = await this.booked(ref).catch(() => null);
      if (!now || centsOf(now.RemainingAmountInvoiceCurrency) !== 0) throw new ErpError("needs_review", `Visma eAccounting gave no clear answer to a payment (${e.message}): a person looks there whether it is booked`, { externalId: `paid:${ref}` });
    }
    if (this.cfg.verify !== false) await mustMatch("Visma eAccounting", `paid:${ref}`, async () => (centsOf((await this.call(Bill, "GET", `/supplierinvoices/${ref}`)).RemainingAmountInvoiceCurrency) === 0 ? null : "the bill is still open after its payment"));
    return `paid:${ref}`;
  }

  async pushJournalEntry(j: JournalEntry): Promise<string> {
    if (j.currency !== "EUR") throw new ErpError("validation", `journal entry ${j.id} is in ${j.currency}: a Visma eAccounting voucher has no currency of its own; book it by hand`);
    if (j.lines.some((l) => l.vatCode && l.vatCode !== "NONE")) throw new ErpError("validation", `journal entry ${j.id}: a line with VAT is booked by a person in Visma eAccounting`);
    const Rows: Record<string, unknown>[] = [];
    for (const l of j.lines) Rows.push({ AccountNumber: await this.account(l.glAccount), ...(l.debitCents ? { DebitAmount: amount(l.debitCents) } : { CreditAmount: amount(l.creditCents) }), TransactionText: (l.description ?? j.memo).slice(0, 50) });
    return (await this.call(Made, "POST", "/voucherdrafts", { VoucherDate: j.date, VoucherText: tagged(j.memo, stableKey("journal", j.id), 1000), Rows })).Id;
  }

  async findExisting(kind: ObjectKind, o: Vendor | PurchaseInvoice | Payment | JournalEntry, refs: RefResolver): Promise<string | null> {
    if (kind === "vendor") {
      const v = o as Vendor;
      return (await this.list(Supplier, "/suppliers", `Name eq ${odataString(v.name)}`)).find((s) => (s.Note ?? "").includes(stableKey("supplier", v.id)))?.Id ?? null;
    }
    if (kind === "invoice") {
      const inv = o as PurchaseInvoice;
      const supplier = refs.vendor(inv.vendorId);
      if (!supplier) return null;
      const filter = `SupplierId eq ${guidRef(supplier, "the supplier")} and InvoiceNumber eq ${odataString(inv.number)}`;
      const mine = (b: { SupplierId: string; InvoiceNumber?: string | null }) => b.SupplierId === supplier && b.InvoiceNumber === inv.number;
      // A bill of this supplier with this number is this bill, also when the bookkeeper entered it: never a second one.
      return (await this.list(Draft, "/supplierinvoicedrafts", filter)).find(mine)?.Id ?? (await this.list(Bill, "/supplierinvoices", filter)).find((b) => mine(b) && b.Status !== 2)?.Id ?? null;
    }
    if (kind === "payment") {
      const ref = refs.invoice((o as Payment).invoiceId);
      const bill = ref ? await this.booked(guidRef(ref, "the bill")) : null;
      return bill && centsOf(bill.RemainingAmountInvoiceCurrency) === 0 ? `paid:${bill.Id}` : null;
    }
    const key = stableKey("journal", o.id);
    const filter = `contains(VoucherText,${odataString(key)})`;
    const has = (v: z.output<typeof Voucher>) => (v.VoucherText ?? "").includes(key);
    return (await this.list(Voucher, "/voucherdrafts", filter)).find(has)?.Id ?? (await this.list(Voucher, "/vouchers", filter)).find(has)?.Id ?? null;
  }

  async incomplete(kind: ObjectKind, o: Vendor | PurchaseInvoice | Payment | JournalEntry, id: string): Promise<string | null> {
    return kind === "invoice" ? this.difference(o as PurchaseInvoice, id) : null;
  }

  private async difference(inv: PurchaseInvoice, id: string): Promise<string | null> {
    let d: { TotalAmount?: number | null; Vat?: number | null };
    try { d = await this.call(Draft, "GET", `/supplierinvoicedrafts/${id}`); } catch (e) {
      if (!(e instanceof ErpError && e.kind === "not_found")) throw e;
      const b = await this.booked(id);
      if (!b) return "it is neither a draft nor a booked bill there";
      d = b;
    }
    const [gross, vat] = [centsOf(d.TotalAmount), centsOf(d.Vat)];
    return gross === inv.totals.grossCents && vat === inv.totals.vatCents ? null : `its totals differ from invoice ${inv.number} (${inv.totals.grossCents} with ${inv.totals.vatCents} VAT in cents in Purser, ${gross} and ${vat} there)`;
  }

  async openBills(): Promise<PackageBill[]> {
    const out: PackageBill[] = [];
    for (const b of await this.list(Bill, "/supplierinvoices", "RemainingAmount gt 0")) if ((b.RemainingAmount ?? 0) > 0 && !b.IsCreditInvoice && b.Status !== 2) out.push(await this.billOf(b));
    return out;
  }
  async openBill(id: string): Promise<PackageBill | null> {
    try {
      const b = await this.call(Bill, "GET", `/supplierinvoices/${guidRef(id, `bill ${id}`)}`);
      return b.Status === 2 || b.IsCreditInvoice ? null : await this.billOf(b);
    } catch (e) {
      if (e instanceof ErpError && e.kind === "not_found") return null;
      throw e;
    }
  }
  private async billOf(b: Bill): Promise<PackageBill> {
    const s = await this.call(Supplier, "GET", `/suppliers/${b.SupplierId}`);
    // Both fields may hold a bank account. When they disagree neither is taken: the bill then goes to a person.
    const accounts = [...new Set([compact(s.BankIban), compact(s.BankAccountNumber)].filter(Boolean))];
    return {
      id: b.Id, number: b.InvoiceNumber ?? "", supplierId: s.Id, supplier: s.Name, iban: accounts.length === 1 ? accounts[0]! : "", bic: compact(s.BankBic), dueDate: (b.DueDate ?? "").slice(0, 10), currency: b.CurrencyCode ?? "",
      totalCents: centsOf(b.TotalAmount), openCents: centsOf(b.RemainingAmountInvoiceCurrency), booked: b.Status === 1 && UNPAID.has(b.PaymentStatus ?? -1), state: `status ${b.Status ?? "?"}, payment ${b.PaymentStatus ?? "?"}`,
    };
  }

  async pullPaymentStatus(_inv: PurchaseInvoice, externalId: string): Promise<PaymentStatus> {
    const b = await this.booked(guidRef(externalId, "the bill"));
    if (!b) return "unpaid";
    const [total, open] = [centsOf(b.TotalAmount), centsOf(b.RemainingAmountInvoiceCurrency)];
    return total === null || open === null ? "unknown" : open === 0 ? "paid" : open === total ? "unpaid" : "partial";
  }
}

function guidRef(ref: string | null, what: string): string {
  if (!ref) throw new ErpError("validation", `${what} is not in Visma eAccounting yet`);
  if (!new RegExp(`^${GUID}$`).test(ref)) throw new ErpError("unexpected", `${what}: not a Visma eAccounting id`);
  return ref;
}

export function vismaConfigFromEnv(env: Record<string, string | undefined>): VismaConfig {
  const vatCodes = jsonMap(env, "ERP_VISMA_VAT_CODES", true);
  const guid = new RegExp(`^${GUID}$`);
  for (const [k, v] of Object.entries(vatCodes)) {
    if (!(VAT_CODES as readonly string[]).includes(k)) throw new ErpError("config", `ERP_VISMA_VAT_CODES: ${k} is not one of Purser's VAT treatments (${VAT_CODES.join(", ")})`);
    if (!guid.test(v)) throw new ErpError("config", `ERP_VISMA_VAT_CODES: ${k} must be a VAT code's id, as npm run erp -- pull lists them`);
  }
  const terms = env.ERP_VISMA_TERMS_OF_PAYMENT_ID;
  if (terms && !guid.test(terms)) throw new ErpError("config", "ERP_VISMA_TERMS_OF_PAYMENT_ID must be an id from Visma eAccounting");
  return { baseUrl: VISMA_BASE_URL, vatCodes, glMap: jsonMap(env, "ERP_VISMA_GL_MAP", true), ...(terms ? { termsOfPaymentId: terms } : {}), paymentAccount: env.ERP_VISMA_PAYMENT_ACCOUNT || "1200" };
}
