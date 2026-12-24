// The QuickBooks Online connector (Accounting API v3, minor version 75), read on 24 December 2026 from Intuit's guides
// (developer.intuit.com), its published schema (v3-minor-version-75.zip) and its own sample code. Intuit's entity
// reference is a page that could not be read, so which fields a create requires and which a query may filter on comes
// from the schema and the samples. It has only ever run against a stand-in (test/fakes/quickbooks.ts): never against
// an Intuit sandbox company. Intuit has no Dutch edition and no Dutch sandbox.
//
// - Never twice: Intuit's `requestid` (at most 50 characters) makes a repeat answer with the first result. How long it
//   keeps one is not documented, so Purser's own mark is looked for as well.
// - No draft exists: a bill, a payment and a journal entry count at once. So a bill's total is compared on the answer,
//   and a payment is only sent for a bill that is open for at least that amount. A payment here is a booking; it moves
//   no money.
// - QuickBooks keeps no IBAN for a supplier (outside Australia). An open bill read here therefore has no bank account,
//   and always goes to a person in Purser.

import { z } from "zod";
import type { TokenProvider } from "./auth.js";
import { ErpError, step, type ErpAccount, type ErpConnector, type ErpVendorRow, type HttpRequest, type PaymentStatus, type PushProgress, type RefResolver, type Transport } from "./connector.js";
import { amount, VAT_CODES, type JournalEntry, type ObjectKind, type Payment, type PurchaseInvoice, type VatCode, type Vendor } from "./model.js";
import { centsOf, onlyListed, parsed, paymentKeyId, shortKey, stableKey, type PackageBill, type ReadsOpenBills } from "./packages.js";
import { callJson, jsonMap } from "./rest.js";

export const QUICKBOOKS_HOSTS = { sandbox: "https://sandbox-quickbooks.api.intuit.com", production: "https://quickbooks.api.intuit.com" } as const;
export const QUICKBOOKS_TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
const PAGE = 1000;
/** Intuit's longest DocNumber. */
const DOC_NUMBER = 21;

export interface QuickbooksConfig {
  baseUrl: string;
  /** The company's realmId. */
  companyId: string;
  /** QuickBooks's tax code id for each of Purser's treatments that is used. */
  taxCodes: Partial<Record<VatCode, string>>;
  /** Purser account code to a QuickBooks account id, where QuickBooks has no account with that number. */
  glMap: Record<string, string>;
  paymentAccount: string;
  verify?: boolean;
}

const LIST = [["GET", "query"], ["GET", "bill/\\d+"], ["GET", "vendor/\\d+"], ["POST", "vendor"], ["POST", "bill"], ["POST", "billpayment"], ["POST", "journalentry"]]
  .map(([method, path]) => ({ method: method!, path: new RegExp(`^/${path}$`) }));
const companyUrl = (cfg: Pick<QuickbooksConfig, "baseUrl" | "companyId">) => `${cfg.baseUrl}/v3/company/${cfg.companyId}`;
export const quickbooksAllowed = (method: string, url: string, cfg: Pick<QuickbooksConfig, "baseUrl" | "companyId">) => onlyListed("QuickBooks Online", companyUrl(cfg), LIST, method, url);

const Id = z.string().regex(/^\d+$/);
const Ref = z.object({ value: Id, name: z.string().nullish() });
const Text = z.string().nullish();
const Account = z.object({ Id, Name: z.string(), AcctNum: Text, AccountType: Text, Active: z.boolean().nullish() });
const VendorRow = z.object({ Id, DisplayName: Text, TaxIdentifier: Text });
const TaxCode = z.object({ Id, Name: Text, Description: Text });
const Bill = z.object({ Id, DocNumber: Text, DueDate: Text, TotalAmt: z.number(), Balance: z.number().nullish(), VendorRef: Ref, CurrencyRef: z.object({ value: z.string() }).nullish(), PrivateNote: Text });
type Bill = z.output<typeof Bill>;
const Marked = z.object({ Id, DocNumber: Text, PrivateNote: Text, TotalAmt: z.number().nullish() });

/** Intuit's error code and message; its Detail can repeat what was sent, so it is left out. */
export function quickbooksError(body: string): string {
  try {
    const f = z.object({ Fault: z.object({ Error: z.array(z.object({ Message: Text, code: Text })) }) }).parse(JSON.parse(body));
    return f.Fault.Error.map((e) => [e.code, e.Message].filter(Boolean).join(" ")).join("; ").slice(0, 400);
  } catch { return ""; }
}

/** A string in Intuit's query language: ' and \ escaped with a backslash. */
const quoted = (s: string) => `'${s.replace(/[\\']/g, "\\$&")}'`;

export class QuickbooksConnector implements ErpConnector, ReadsOpenBills {
  readonly name = "quickbooks" as const;
  readonly looksFirst = true;
  /** Every key is made from the entry's id alone, so a second version could be taken for the first. */
  readonly correctsJournals = false;
  private chart: z.output<typeof Account>[] | null = null;
  constructor(private readonly cfg: QuickbooksConfig, private readonly transport: Transport, private readonly tokens: TokenProvider) {}

  private async call<S extends z.ZodType>(schema: S, method: HttpRequest["method"], path: string, body?: unknown): Promise<z.output<S>> {
    const url = `${companyUrl(this.cfg)}/${path}`;
    quickbooksAllowed(method, url, this.cfg);
    const { json } = await callJson<unknown>(this.transport, this.tokens, { method, url, ...(body !== undefined ? { body } : {}) }, quickbooksError);
    return parsed(schema, json, `${method} ${path.split("?")[0]}`);
  }
  private async query<T extends z.ZodType>(entity: string, item: T, where = ""): Promise<z.output<T>[]> {
    const out: z.output<T>[] = [];
    const Answer = z.object({ QueryResponse: z.object({ [entity]: z.array(item).optional() }) });
    for (let start = 1; start < PAGE * 1000; start += PAGE) {
      const q = `SELECT * FROM ${entity}${where ? ` WHERE ${where}` : ""} STARTPOSITION ${start} MAXRESULTS ${PAGE}`;
      const rows = ((await this.call(Answer, "GET", `query?minorversion=75&query=${encodeURIComponent(q)}`)).QueryResponse as Record<string, z.output<T>[] | undefined>)[entity] ?? [];
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
    throw new ErpError("unexpected", `QuickBooks Online lists too many of ${entity}`);
  }
  /** A create. The same key gives the first answer again (Intuit's requestid). */
  private async create<S extends z.ZodType>(entity: string, wrapper: string, item: S, key: string, body: unknown): Promise<z.output<S>> {
    const a = await this.call(z.object({ [wrapper]: item }), "POST", `${entity}?minorversion=75&requestid=${key}`, body);
    return (a as Record<string, z.output<S>>)[wrapper]!;
  }

  private async account(code: string, types?: readonly string[]): Promise<string> {
    const all = (this.chart ??= await this.query("Account", Account));
    const mapped = this.cfg.glMap[code];
    const a = mapped ? all.find((x) => x.Id === mapped) : all.find((x) => x.AcctNum === code);
    if (!a || a.Active === false) throw new ErpError("config", `QuickBooks Online has no active account for Purser account ${code}; map it to an account id in ERP_QUICKBOOKS_GL_MAP`);
    if (types && !types.includes(a.AccountType ?? "")) throw new ErpError("config", `QuickBooks Online's account ${a.Id} (${a.AccountType ?? "no type"}, Purser account ${code}) cannot pay a bill: it takes a ${types.join(" or ")} account`);
    return a.Id;
  }

  async pullChartOfAccounts(): Promise<ErpAccount[]> {
    this.chart = null;
    return (this.chart = await this.query("Account", Account)).map((a) => ({ code: a.AcctNum ?? "", name: a.Name, externalId: a.Id, ...(a.AccountType ? { note: a.AccountType } : {}) }));
  }
  async pullVendors(): Promise<ErpVendorRow[]> {
    return (await this.query("Vendor", VendorRow)).map((v) => ({ externalId: v.Id, name: v.DisplayName ?? "" }));
  }
  /** For the person who fills in ERP_QUICKBOOKS_TAX_CODES. */
  async pullTaxRates(): Promise<{ id: string; name: string; percentage: string; type: string }[]> {
    return (await this.query("TaxCode", TaxCode)).map((t) => ({ id: t.Id, name: t.Name ?? "", percentage: "", type: t.Description ?? "" }));
  }

  async pushVendor(v: Vendor): Promise<string> {
    // No bank account is sent: QuickBooks has no field for an IBAN.
    return (await this.create("vendor", "Vendor", VendorRow, requestId("supplier", v.id), { DisplayName: v.name, CompanyName: v.name, CurrencyRef: { value: v.currency }, ...(v.email ? { PrimaryEmailAddr: { Address: v.email } } : {}) })).Id;
  }

  async pushPurchaseInvoice(inv: PurchaseInvoice, refs: RefResolver, progress?: PushProgress): Promise<string> {
    const vendor = idRef(refs.vendor(inv.vendorId), `vendor ${inv.vendorId}`);
    if (inv.number.length > DOC_NUMBER) throw new ErpError("validation", `invoice ${inv.id}: its number is longer than the ${DOC_NUMBER} characters QuickBooks Online takes; a person books it`);
    const Line: Record<string, unknown>[] = [];
    for (const l of inv.lines) {
      const tax = this.cfg.taxCodes[l.vatCode];
      if (!tax) throw new ErpError("config", `no QuickBooks Online tax code for ${l.vatCode}; set its id in ERP_QUICKBOOKS_TAX_CODES`);
      Line.push({ Amount: amount(l.netCents), Description: l.description.slice(0, 4000), DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { AccountRef: { value: await this.account(l.glAccount) }, BillableStatus: "NotBillable", TaxCodeRef: { value: tax } } });
    }
    let total = progress?.get("total");
    const id = await step(progress, "bill", async () => {
      const b = await this.create("bill", "Bill", Bill, requestId("bill", inv.id), {
        DocNumber: inv.number, TxnDate: inv.issueDate, DueDate: inv.dueDate, VendorRef: { value: vendor }, CurrencyRef: { value: inv.currency }, PrivateNote: stableKey("bill", inv.id), GlobalTaxCalculation: "TaxExcluded", Line,
      });
      total = String(centsOf(b.TotalAmt));
      progress?.set("total", total);
      return b.Id;
    });
    if (this.cfg.verify !== false && total !== String(inv.totals.grossCents)) throw new ErpError("needs_review", `QuickBooks Online adds invoice ${inv.number} up to ${total} cents, Purser to ${inv.totals.grossCents}: a person checks its VAT there`, { externalId: id });
    return id;
  }

  async pushCreditNote(original: PurchaseInvoice): Promise<string> {
    throw new ErpError("validation", `invoice ${original.number}: a correction is made in QuickBooks Online by a person; nothing was sent`);
  }

  async pushPayment(p: Payment, refs: RefResolver): Promise<string> {
    return this.pay(idRef(refs.invoice(p.invoiceId), `invoice ${p.invoiceId}`), { key: paymentKeyId(p), date: p.date, cents: p.amountCents, currency: p.currency, account: p.bankAccount });
  }
  async recordBillPayment(id: string, p: { transactionId: string; date: string; amountCents: number; currency: string }): Promise<string> {
    return this.pay(idRef(id, `bill ${id}`), { key: p.transactionId, date: p.date, cents: p.amountCents, currency: p.currency, account: this.cfg.paymentAccount });
  }

  private async pay(billId: string, p: { key: string; date: string; cents: number; currency: string; account: string }): Promise<string> {
    const had = await this.marked("BillPayment", "payment", p.key);
    if (had) {
      if (centsOf(had.TotalAmt) !== p.cents) throw new ErpError("needs_review", `QuickBooks Online holds this payment (${had.Id}) with another amount than Purser paid: a person checks it`, { externalId: had.Id });
      return had.Id;
    }
    const { Bill: bill } = await this.call(z.object({ Bill }), "GET", `bill/${billId}?minorversion=75`);
    const open = centsOf(bill.Balance);
    if (this.cfg.verify !== false && (open === null || p.cents > open || (bill.CurrencyRef && bill.CurrencyRef.value !== p.currency))) throw new ErpError("validation", `bill ${bill.DocNumber ?? billId} is not open for this amount in QuickBooks Online; no payment was booked`);
    const made = await this.create("billpayment", "BillPayment", Marked, requestId("payment", p.key), {
      VendorRef: { value: bill.VendorRef.value }, PayType: "Check", CheckPayment: { BankAccountRef: { value: await this.account(p.account, ["Bank"]) } }, TotalAmt: amount(p.cents), TxnDate: p.date, CurrencyRef: { value: p.currency },
      DocNumber: docNumber("payment", p.key), PrivateNote: stableKey("payment", p.key), Line: [{ Amount: amount(p.cents), LinkedTxn: [{ TxnId: billId, TxnType: "Bill" }] }],
    });
    if (this.cfg.verify !== false && centsOf(made.TotalAmt) !== p.cents) throw new ErpError("needs_review", `QuickBooks Online booked payment ${made.Id} for another amount than Purser paid: a person checks it`, { externalId: made.Id });
    return made.Id;
  }

  async pushJournalEntry(j: JournalEntry): Promise<string> {
    if (j.lines.some((l) => l.vatCode && l.vatCode !== "NONE")) throw new ErpError("validation", `journal entry ${j.id}: a line with VAT is booked by a person in QuickBooks Online`);
    const Line: Record<string, unknown>[] = [];
    for (const l of j.lines) Line.push({ Amount: amount(l.debitCents || l.creditCents), Description: (l.description ?? j.memo).slice(0, 4000), DetailType: "JournalEntryLineDetail", JournalEntryLineDetail: { PostingType: l.debitCents ? "Debit" : "Credit", AccountRef: { value: await this.account(l.glAccount) } } });
    return (await this.create("journalentry", "JournalEntry", Marked, requestId("journal", j.id), { TxnDate: j.date, CurrencyRef: { value: j.currency }, DocNumber: docNumber("journal", j.id), PrivateNote: stableKey("journal", j.id), Line })).Id;
  }

  private async marked(entity: "BillPayment" | "JournalEntry", what: "payment" | "journal", id: string) {
    const doc = docNumber(what, id);
    return (await this.query(entity, Marked, `DocNumber = ${quoted(doc)}`)).find((x) => x.DocNumber === doc) ?? null;
  }

  async findExisting(kind: ObjectKind, o: Vendor | PurchaseInvoice | Payment | JournalEntry, refs: RefResolver): Promise<string | null> {
    if (kind === "vendor") {
      // A display name is unique in QuickBooks (error 6240), so a supplier with this name is this supplier.
      const name = (o as Vendor).name;
      return (await this.query("Vendor", VendorRow, `DisplayName = ${quoted(name)}`)).find((v) => v.DisplayName === name)?.Id ?? null;
    }
    if (kind === "invoice") {
      const inv = o as PurchaseInvoice;
      const vendor = refs.vendor(inv.vendorId);
      // A bill of this supplier with this number is this bill, also when the bookkeeper entered it: never a second one.
      return (await this.query("Bill", Bill, `DocNumber = ${quoted(inv.number)}`)).find((b) => b.DocNumber === inv.number && b.VendorRef.value === vendor)?.Id ?? null;
    }
    return (kind === "payment" ? await this.marked("BillPayment", "payment", paymentKeyId(o as Payment)) : await this.marked("JournalEntry", "journal", o.id))?.Id ?? null;
  }

  async incomplete(kind: ObjectKind, o: Vendor | PurchaseInvoice | Payment | JournalEntry, id: string): Promise<string | null> {
    if (kind !== "invoice") return null;
    const inv = o as PurchaseInvoice;
    const { Bill: b } = await this.call(z.object({ Bill }), "GET", `bill/${idRef(id, "the bill")}?minorversion=75`);
    return centsOf(b.TotalAmt) === inv.totals.grossCents ? null : `its total is ${centsOf(b.TotalAmt)} cents, invoice ${inv.number}'s ${inv.totals.grossCents}`;
  }

  async openBills(): Promise<PackageBill[]> {
    return (await this.query("Bill", Bill, "Balance > '0'")).filter((b) => (b.Balance ?? 0) > 0).map(billOf);
  }
  async openBill(id: string): Promise<PackageBill | null> {
    try { return billOf((await this.call(z.object({ Bill }), "GET", `bill/${idRef(id, `bill ${id}`)}?minorversion=75`)).Bill); } catch (e) {
      if (e instanceof ErpError && (e.kind === "not_found" || /\b610\b/.test(e.message))) return null;
      throw e;
    }
  }

  async pullPaymentStatus(_inv: PurchaseInvoice, externalId: string): Promise<PaymentStatus> {
    const b = await this.openBill(externalId);
    if (!b || b.totalCents === null || b.openCents === null) return "unknown";
    return b.openCents === 0 ? "paid" : b.openCents === b.totalCents ? "unpaid" : "partial";
  }
}

const billOf = (b: Bill): PackageBill => ({
  id: b.Id, number: b.DocNumber ?? "", supplierId: b.VendorRef.value, supplier: b.VendorRef.name ?? "", iban: "", bic: "", dueDate: b.DueDate ?? "", currency: b.CurrencyRef?.value ?? "",
  totalCents: centsOf(b.TotalAmt), openCents: centsOf(b.Balance), booked: true, state: (b.Balance ?? 0) === 0 ? "paid" : "open",
});
type What = Parameters<typeof stableKey>[0];
const requestId = (what: What, id: string) => shortKey(what, id, `purser-${what}-`, 50);
const docNumber = (what: "payment" | "journal", id: string) => shortKey(what, id, what === "payment" ? "P" : "J", DOC_NUMBER);

function idRef(ref: string | null, what: string): string {
  if (!ref) throw new ErpError("validation", `${what} is not in QuickBooks Online yet`);
  if (!/^\d+$/.test(ref)) throw new ErpError("unexpected", `${what}: not a QuickBooks Online id`);
  return ref;
}

export function quickbooksConfigFromEnv(env: Record<string, string | undefined>): QuickbooksConfig {
  const companyId = env.ERP_QUICKBOOKS_COMPANY_ID ?? "";
  if (!/^\d+$/.test(companyId)) throw new ErpError("config", "ERP_QUICKBOOKS_COMPANY_ID must be the company's id (realmId, digits only)");
  // Intuit's sandbox unless production is named: a slip never reaches a company's real books.
  const where = env.ERP_QUICKBOOKS_ENVIRONMENT ?? "sandbox";
  if (where !== "sandbox" && where !== "production") throw new ErpError("config", "ERP_QUICKBOOKS_ENVIRONMENT must be sandbox or production");
  const digits = (name: string) => {
    const m = jsonMap(env, name, true);
    for (const [k, v] of Object.entries(m)) if (!/^\d+$/.test(v)) throw new ErpError("config", `${name}: ${k} must be a QuickBooks Online id (digits only)`);
    return m;
  };
  const taxCodes = digits("ERP_QUICKBOOKS_TAX_CODES");
  for (const k of Object.keys(taxCodes)) if (!(VAT_CODES as readonly string[]).includes(k)) throw new ErpError("config", `ERP_QUICKBOOKS_TAX_CODES: ${k} is not one of Purser's VAT treatments (${VAT_CODES.join(", ")})`);
  return { baseUrl: QUICKBOOKS_HOSTS[where], companyId, taxCodes, glMap: digits("ERP_QUICKBOOKS_GL_MAP"), paymentAccount: env.ERP_QUICKBOOKS_PAYMENT_ACCOUNT || "1200" };
}
