// The AFAS Profit connector (REST API of Profit 9, "AFAS Mutaties API" 9.9.12), built from AFAS's published OpenAPI
// files, samples and help pages (docs.afas.help, github.com/AFASSoftware/OASContent), read on 24 December 2026. It has
// only ever run against a stand-in (test/fakes/afas.ts): never against a real or a test environment of AFAS.
//
// - Every AFAS customer has this API. The customer's own administrator makes an app connector with OAuth client
//   credentials and links these connectors to it: Profit_Accounts, Profit_Creditor, Profit_Creditor_Invoices,
//   Profit_Transactions, FiEntries. Purser talks to the test environment unless ERP_AFAS_ENVIRONMENT names another.
// - FiEntries posts at once: there is no draft. So a bill goes in blocked for payment (BlPa), and AFAS does not pay
//   what Purser pays; a person unblocks it or leaves it.
// - AFAS has no idempotency key, and a call that timed out can still finish some 15 minutes later. So a booking
//   without an answer is never sent again: it waits for a person. Purser's key stands in the voucher number (BpNr).
// - AFAS lists a creditor's IBAN but no BIC, so Purser proposes no payment for an open bill read here: a person does.
// - A new creditor, with its bank account, is made in AFAS by a person: Purser only looks one up.
//
// The published schema and AFAS's own samples differ (the schema wants an entry number and a list where the samples
// have neither); this follows the samples. Which account number a creditor's line shows in Profit_Transactions is not
// said: when no line is found, what is open counts as unknown and the bill goes to a person.

import { z } from "zod";
import type { TokenProvider } from "./auth.js";
import { ErpError, type ErpAccount, type ErpConnector, type ErpVendorRow, type HttpRequest, type PaymentStatus, type RefResolver, type Transport } from "./connector.js";
import { VAT_CODES, type JournalEntry, type ObjectKind, type Payment, type PurchaseInvoice, type VatCode, type Vendor } from "./model.js";
import { centsOf, compact, mustMatch, onlyListed, parsed, paymentKeyId, stableKey, sumCents, type PackageBill, type ReadsOpenBills } from "./packages.js";
import { callJson, jsonMap } from "./rest.js";

const PAGE = 1000;
/** AFAS's longest invoice number (InId). */
export const AFAS_INVOICE_NUMBER_MAX = 12;
const ENVIRONMENTS = { test: "resttest", accept: "restaccept", production: "rest" } as const;
export const afasBaseUrl = (subscriber: string, environment: keyof typeof ENVIRONMENTS = "test") => `https://${subscriber}.${ENVIRONMENTS[environment]}.afas.online/ProfitRestServices`;
export const afasTokenUrl = (baseUrl: string) => `${baseUrl}/oauth/token`;

export interface AfasConfig {
  baseUrl: string;
  /** The administration's number (UnId). */
  unit: number;
  purchaseJournal: string;
  generalJournal: string;
  /** AFAS bank journal per Purser bank account, e.g. {"1200":"50"}. */
  bankJournals: Record<string, string>;
  /** AFAS VAT code, and the ledger account its VAT is booked on, for each of Purser's treatments that is used. */
  vatCodes: Partial<Record<VatCode, string>>;
  vatAccounts: Partial<Record<VatCode, string>>;
  glMap: Record<string, string>;
  paymentAccount: string;
  /** The administration's periods are the calendar months: said by a person, since a booking lands in one at once. */
  periodsAreMonths: boolean;
  verify?: boolean;
}

const LIST = [["GET", "Profit_Accounts"], ["GET", "Profit_Creditor"], ["GET", "Profit_Creditor_Invoices"], ["GET", "Profit_Transactions"], ["POST", "FiEntries"]]
  .map(([method, name]) => ({ method: method!, path: new RegExp(`^/connectors/${name}$`) }));
export const afasAllowed = (method: string, url: string, baseUrl: string) => onlyListed("AFAS", baseUrl, LIST, method, url);

const Text = z.string().nullish();
const Num = z.number().nullish();
const Account = z.object({ Account: z.string(), Description: Text, Blocked: z.boolean().nullish() });
const Creditor = z.object({ CreditorId: z.string(), CreditorName: Text, IBAN: Text, "Btw-nummer": Text, Blocked: z.boolean().nullish(), TempBlocked: z.boolean().nullish() });
type Creditor = z.output<typeof Creditor>;
const Item = z.object({ UnitId: z.number(), CreditorId: z.string(), InvoiceNr: z.string(), CurrencyId: Text, AmtInvoice: Num, ExpDate: Text, Blocked: z.boolean().nullish() });
type Item = z.output<typeof Item>;
const Entry = z.object({ UnitId: z.number(), EntryNo: z.number(), AccountNo: Text, AmtDebit: Num, AmtCredit: Num, InvoiceId: Text, VoucherNo: Text });
const Posted = z.object({ FiEntryPar: z.object({ EnNo: z.union([z.string(), z.number()]) }) });
const PostAnswer = z.union([z.object({ results: Posted }), Posted]);

/** AFAS's own message; never the log reference or the rest of the body. */
export function afasError(body: string): string {
  try { return z.object({ externalMessage: z.string() }).parse(JSON.parse(body)).externalMessage.slice(0, 400); } catch { return ""; }
}

type Line = Record<string, string>;
const euros = (cents: number) => (cents / 100).toFixed(2);
const side = (debit: number, credit: number) => ({ AmDe: euros(debit), AmCr: euros(credit) });

export class AfasConnector implements ErpConnector, ReadsOpenBills {
  readonly name = "afas" as const;
  readonly looksFirst = true;
  /** Every key is made from the entry's id alone, so a second version could be taken for the first. */
  readonly correctsJournals = false;
  private chart: z.output<typeof Account>[] | null = null;
  constructor(private readonly cfg: AfasConfig, private readonly transport: Transport, private readonly tokens: TokenProvider) {}

  private async rows<T extends z.ZodType>(name: string, item: T, order: string, filter: Record<string, string> = {}): Promise<z.output<T>[]> {
    // A comma means "and" and a semicolon "or" in AFAS's filter: a value holding one would ask something else.
    for (const [k, v] of Object.entries(filter)) if (!v || /[,;]/.test(v)) throw new ErpError("validation", `AFAS cannot be asked for this ${k}: it is empty or holds a comma or semicolon`);
    const names = Object.keys(filter);
    const f = names.length ? `&filterfieldids=${encodeURIComponent(names.join(","))}&filtervalues=${encodeURIComponent(Object.values(filter).join(","))}&operatortypes=${names.map(() => "1").join(",")}` : "";
    const out: z.output<T>[] = [];
    for (let skip = 0; skip < PAGE * 1000; skip += PAGE) {
      const url = `${this.cfg.baseUrl}/connectors/${name}?skip=${skip}&take=${PAGE}&orderbyfieldids=${order}${f}`;
      afasAllowed("GET", url, this.cfg.baseUrl);
      const page = parsed(z.object({ rows: z.array(item) }), (await callJson<unknown>(this.transport, this.tokens, { method: "GET", url }, afasError)).json, `GET ${name}`).rows as z.output<T>[];
      out.push(...page);
      if (page.length < PAGE) return out;
    }
    throw new ErpError("unexpected", `AFAS lists too many rows in ${name}`);
  }

  /** Books one entry. No answer, or an error AFAS did not explain, waits for a person: it may still be booked. */
  private async post(journal: string, date: string, key: string, reviewId: string, lines: Line[]): Promise<void> {
    if (!this.cfg.periodsAreMonths) throw new ErpError("config", "AFAS books in a period at once: set ERP_AFAS_PERIODS=months when the administration's periods are the calendar months; other periods are not built");
    const url = `${this.cfg.baseUrl}/connectors/FiEntries`;
    afasAllowed("POST", url, this.cfg.baseUrl);
    const body = { FiEntryPar: { Element: {
      Fields: { Year: date.slice(0, 4), Peri: String(Number(date.slice(5, 7))), UnId: String(this.cfg.unit), JoCo: journal },
      Objects: { FiEntries: { Element: lines.map((l) => ({ Fields: { EnDa: date, BpDa: date, BpNr: key, ...l } })) } },
    } } };
    let json: unknown;
    try {
      ({ json } = await callJson<unknown>(this.transport, this.tokens, { method: "POST", url, body } satisfies { method: HttpRequest["method"]; url: string; body: unknown }, afasError));
    } catch (e) {
      if (!(e instanceof ErpError) || !e.ambiguous) throw e;
      // A business error is HTTP 500 with AFAS's message: refused, and the same again would be refused again.
      if (e.status === 500 && /HTTP 500: /.test(e.message)) throw new ErpError("validation", e.message, { status: 500 });
      throw new ErpError("needs_review", `AFAS gave no clear answer to a booking (${e.message}). It may still be booked: wait 15 minutes, then look for voucher ${key} in AFAS`, { externalId: reviewId });
    }
    parsed(PostAnswer, json, "POST FiEntries");
  }

  private async account(code: string): Promise<string> {
    const want = this.cfg.glMap[code] ?? code;
    const a = (this.chart ??= await this.rows("Profit_Accounts", Account, "Account")).find((x) => x.Account === want);
    if (!a || a.Blocked) throw new ErpError("config", `AFAS has no open ledger account ${want}; map Purser account ${code} in ERP_AFAS_GL_MAP`);
    return want;
  }

  async pullChartOfAccounts(): Promise<ErpAccount[]> {
    this.chart = null;
    return (this.chart = await this.rows("Profit_Accounts", Account, "Account")).map((a) => ({ code: a.Account, name: a.Description ?? "", externalId: a.Account, ...(a.Blocked ? { note: "blocked" } : {}) }));
  }
  async pullVendors(): Promise<ErpVendorRow[]> {
    return (await this.rows("Profit_Creditor", Creditor, "CreditorId")).map((c) => ({ externalId: c.CreditorId, name: c.CreditorName ?? "", ...(c["Btw-nummer"] ? { vatId: c["Btw-nummer"] } : {}) }));
  }

  async pushVendor(v: Vendor): Promise<string> {
    throw new ErpError("validation", `supplier ${v.name} is not a creditor in AFAS with this VAT number or name; a person makes it there, then this runs again. Nothing was sent`);
  }

  async pushPurchaseInvoice(inv: PurchaseInvoice, refs: RefResolver): Promise<string> {
    const creditor = creditorRef(refs.vendor(inv.vendorId), inv.vendorId);
    this.euroOnly(inv.currency, `invoice ${inv.id}`);
    if (inv.number.length > AFAS_INVOICE_NUMBER_MAX) throw new ErpError("validation", `invoice ${inv.id}: its number is longer than the ${AFAS_INVOICE_NUMBER_MAX} characters AFAS takes; a person books it`);
    const key = stableKey("bill", inv.id);
    const InId = inv.number;
    const signed = (cents: number) => (cents < 0 ? side(0, -cents) : side(cents, 0));
    const lines: Line[] = [{ VaAs: "3", AcNr: creditor, InId, DaEx: inv.dueDate, BlPa: "1", ...signed(-inv.totals.grossCents) }];
    const vat = new Map<VatCode, number>();
    for (const l of inv.lines) {
      const code = this.cfg.vatCodes[l.vatCode];
      if (l.vatCode === "EU_RC" || l.vatCode === "NONEU_RC") throw new ErpError("validation", `invoice ${inv.id}: a bill with reverse-charged VAT is booked by a person in AFAS`);
      if (l.vatCode !== "NONE" && !code) throw new ErpError("config", `no AFAS VAT code for ${l.vatCode}; set it in ERP_AFAS_VAT_CODES`);
      lines.push({ VaAs: "1", AcNr: await this.account(l.glAccount), InId, Ds: l.description.slice(0, 255), ...(code ? { VaId: code } : {}), ...signed(l.netCents) });
      vat.set(l.vatCode, (vat.get(l.vatCode) ?? 0) + l.vatCents);
    }
    for (const [treatment, cents] of vat) {
      if (cents === 0) continue;
      const account = this.cfg.vatAccounts[treatment];
      if (!account) throw new ErpError("config", `no AFAS ledger account for the VAT of ${treatment}; set it in ERP_AFAS_VAT_ACCOUNTS`);
      lines.push({ VaAs: "1", AcNr: account, InId, VaId: this.cfg.vatCodes[treatment]!, ...signed(cents) });
    }
    const id = `${creditor}/${inv.number}`;
    await this.post(this.cfg.purchaseJournal, inv.issueDate, key, id, lines);
    if (this.cfg.verify !== false) await mustMatch("AFAS", id, () => this.difference(inv, id));
    return id;
  }

  async pushCreditNote(original: PurchaseInvoice): Promise<string> {
    throw new ErpError("validation", `invoice ${original.number}: a correction is made in AFAS by a person; nothing was sent`);
  }

  async pushPayment(p: Payment, refs: RefResolver): Promise<string> {
    return this.pay(billRef(refs.invoice(p.invoiceId), p.invoiceId), { key: paymentKeyId(p), date: p.date, cents: p.amountCents, currency: p.currency, account: p.bankAccount });
  }
  async recordBillPayment(id: string, p: { transactionId: string; date: string; amountCents: number; currency: string }): Promise<string> {
    return this.pay(billRef(id, id), { key: p.transactionId, date: p.date, cents: p.amountCents, currency: p.currency, account: this.cfg.paymentAccount });
  }

  private async pay(bill: BillRef, p: { key: string; date: string; cents: number; currency: string; account: string }): Promise<string> {
    this.euroOnly(p.currency, `the payment of bill ${bill.number}`);
    const key = stableKey("payment", p.key);
    const journal = this.cfg.bankJournals[p.account];
    if (!journal) throw new ErpError("config", `no AFAS bank journal for Purser account ${p.account}; set it in ERP_AFAS_BANK_JOURNALS`);
    const wrong = async () => {
      const rows = await this.voucher(key);
      const paid = sumCents(rows.filter((r) => r.InvoiceId === bill.number).map((r) => centsOf(r.AmtDebit ?? 0)));
      return !rows.length ? "it is not in the entries" : paid === p.cents ? null : `it is booked for ${paid} cents, not ${p.cents}`;
    };
    if ((await this.voucher(key)).length) {
      await mustMatch("AFAS", key, wrong);
      return key;
    }
    if (this.cfg.verify !== false) {
      const open = await this.open(bill);
      if (open === null || p.cents > open) throw new ErpError("validation", `bill ${bill.number} is not open for this amount in AFAS; no payment was booked`);
    }
    await this.post(journal, p.date, key, key, [
      { VaAs: "1", AcNr: await this.account(p.account), ...side(0, p.cents) },
      { VaAs: "3", AcNr: bill.creditor, InId: bill.number, ...side(p.cents, 0) },
    ]);
    if (this.cfg.verify !== false) await mustMatch("AFAS", key, wrong);
    return key;
  }

  async pushJournalEntry(j: JournalEntry): Promise<string> {
    this.euroOnly(j.currency, `journal entry ${j.id}`);
    if (j.lines.some((l) => l.vatCode && l.vatCode !== "NONE")) throw new ErpError("validation", `journal entry ${j.id}: a line with VAT is booked by a person in AFAS`);
    const key = stableKey("journal", j.id);
    const lines: Line[] = [];
    for (const l of j.lines) lines.push({ VaAs: "1", AcNr: await this.account(l.glAccount), Ds: (l.description ?? j.memo).slice(0, 255), ...side(l.debitCents, l.creditCents) });
    await this.post(this.cfg.generalJournal, j.date, key, key, lines);
    return key;
  }

  private euroOnly(currency: string, what: string) {
    if (currency !== "EUR") throw new ErpError("validation", `${what} is in ${currency}: only euro bookings are built for AFAS; a person books it`);
  }
  private voucher(key: string) { return this.rows("Profit_Transactions", Entry, "EntryNo", { UnitId: String(this.cfg.unit), VoucherNo: key }); }
  private async items(b: BillRef): Promise<Item[]> {
    return (await this.rows("Profit_Creditor_Invoices", Item, "InvoiceNr", { UnitId: String(this.cfg.unit), CreditorId: b.creditor, InvoiceNr: b.number })).filter((x) => x.CreditorId === b.creditor && x.InvoiceNr === b.number);
  }
  /** What is open on a bill, from its entries on the creditor's account; null when that cannot be told. */
  private async open(b: BillRef): Promise<number | null> {
    const rows = (await this.rows("Profit_Transactions", Entry, "EntryNo", { UnitId: String(this.cfg.unit), InvoiceId: b.number })).filter((r) => r.AccountNo === b.creditor && r.InvoiceId === b.number);
    return rows.length ? sumCents(rows.flatMap((r) => { const d = centsOf(r.AmtDebit ?? 0); return [centsOf(r.AmtCredit ?? 0), d === null ? null : -d]; })) : null;
  }

  async findExisting(kind: ObjectKind, o: Vendor | PurchaseInvoice | Payment | JournalEntry, refs: RefResolver): Promise<string | null> {
    if (kind === "vendor") {
      const v = o as Vendor;
      const all = await this.rows("Profit_Creditor", Creditor, "CreditorId");
      const by = (test: (c: Creditor) => boolean) => all.filter((c) => !c.Blocked && !c.TempBlocked && test(c));
      const same = v.vatId ? by((c) => compact(c["Btw-nummer"]) === compact(v.vatId)) : by((c) => c.CreditorName === v.name);
      if (same.length > 1) throw new ErpError("validation", `AFAS has ${same.length} creditors for supplier ${v.name}; a person says which one`);
      return same[0]?.CreditorId ?? null;
    }
    if (kind === "invoice") {
      const inv = o as PurchaseInvoice;
      const creditor = refs.vendor(inv.vendorId);
      if (!creditor || inv.number.length > AFAS_INVOICE_NUMBER_MAX) return null;
      const id = `${creditor}/${inv.number}`;
      // A bill of this creditor with this number is this bill, also when the bookkeeper booked it: never a second one.
      return (await this.items({ creditor, number: inv.number })).length || (await this.voucher(stableKey("bill", inv.id))).length ? id : null;
    }
    const key = kind === "payment" ? stableKey("payment", paymentKeyId(o as Payment)) : stableKey("journal", o.id);
    return (await this.voucher(key)).length ? key : null;
  }

  async incomplete(kind: ObjectKind, o: Vendor | PurchaseInvoice | Payment | JournalEntry, id: string): Promise<string | null> {
    return kind === "invoice" ? this.difference(o as PurchaseInvoice, id) : null;
  }
  private async difference(inv: PurchaseInvoice, id: string): Promise<string | null> {
    const b = billRef(id, inv.id);
    const mine = (await this.voucher(stableKey("bill", inv.id))).filter((r) => r.AccountNo === b.creditor);
    const total = mine.length ? sumCents(mine.map((r) => centsOf(r.AmtCredit ?? 0))) : centsOf(Math.abs((await this.items(b))[0]?.AmtInvoice ?? Number.NaN));
    return total === inv.totals.grossCents ? null : `its total is ${total} cents, invoice ${inv.number}'s ${inv.totals.grossCents}`;
  }

  async openBills(): Promise<PackageBill[]> {
    const suppliers = new Map((await this.rows("Profit_Creditor", Creditor, "CreditorId")).map((c) => [c.CreditorId, c]));
    const out: PackageBill[] = [];
    for (const x of await this.rows("Profit_Creditor_Invoices", Item, "InvoiceNr", { UnitId: String(this.cfg.unit) })) out.push(await this.billOf(x, suppliers.get(x.CreditorId)));
    return out;
  }
  async openBill(id: string): Promise<PackageBill | null> {
    const b = billRef(id, id);
    const [x, ...more] = await this.items(b);
    if (!x) return null;
    if (more.length) throw new ErpError("validation", `AFAS lists bill ${b.number} of creditor ${b.creditor} more than once; a person looks at it`);
    return this.billOf(x, (await this.rows("Profit_Creditor", Creditor, "CreditorId", { CreditorId: b.creditor })).find((c) => c.CreditorId === b.creditor));
  }
  private async billOf(x: Item, s: Creditor | undefined): Promise<PackageBill> {
    const stopped = !!(s?.Blocked || s?.TempBlocked);
    return {
      id: `${x.CreditorId}/${x.InvoiceNr}`, number: x.InvoiceNr, supplierId: x.CreditorId, supplier: s?.CreditorName ?? "", iban: compact(s?.IBAN), bic: "", dueDate: (x.ExpDate ?? "").slice(0, 10), currency: x.CurrencyId ?? "",
      totalCents: centsOf(typeof x.AmtInvoice === "number" ? Math.abs(x.AmtInvoice) : null), openCents: /[,;]/.test(x.InvoiceNr) || !x.InvoiceNr ? null : await this.open({ creditor: x.CreditorId, number: x.InvoiceNr }),
      booked: !x.Blocked && !stopped, state: x.Blocked ? "blocked for payment" : stopped ? "creditor blocked" : "outstanding",
    };
  }

  async pullPaymentStatus(inv: PurchaseInvoice, externalId: string): Promise<PaymentStatus> {
    const open = await this.open(billRef(externalId, inv.id));
    return open === null ? "unknown" : open === 0 ? "paid" : open === inv.totals.grossCents ? "unpaid" : open > 0 && open < inv.totals.grossCents ? "partial" : "unknown";
  }
}

interface BillRef { creditor: string; number: string }
const CREDITOR = /^[A-Za-z0-9.-]{1,16}$/;
function creditorRef(ref: string | null, what: string): string {
  if (!ref) throw new ErpError("validation", `vendor ${what} is not in AFAS yet`);
  if (!CREDITOR.test(ref)) throw new ErpError("unexpected", `vendor ${what}: not an AFAS creditor number`);
  return ref;
}
/** A bill has no id of its own in AFAS: it is "<creditor>/<invoice number>". */
function billRef(ref: string | null, what: string): BillRef {
  if (!ref) throw new ErpError("validation", `invoice ${what} is not in AFAS yet`);
  const at = ref.indexOf("/");
  const b = { creditor: ref.slice(0, at), number: ref.slice(at + 1) };
  if (at < 1 || !CREDITOR.test(b.creditor) || !b.number) throw new ErpError("unexpected", `invoice ${what}: not an AFAS bill`);
  return b;
}

export function afasConfigFromEnv(env: Record<string, string | undefined>): AfasConfig {
  const subscriber = env.ERP_AFAS_SUBSCRIBER ?? "";
  if (!/^\d{1,10}$/.test(subscriber)) throw new ErpError("config", "ERP_AFAS_SUBSCRIBER must be the AFAS subscriber number (digits only)");
  // The test environment unless another is named: a slip never reaches a company's real books.
  const environment = env.ERP_AFAS_ENVIRONMENT ?? "test";
  if (!Object.hasOwn(ENVIRONMENTS, environment)) throw new ErpError("config", "ERP_AFAS_ENVIRONMENT must be test, accept or production");
  const unit = Number(env.ERP_AFAS_UNIT);
  if (!Number.isInteger(unit) || unit < 1) throw new ErpError("config", "ERP_AFAS_UNIT must be the administration's number");
  const periods = env.ERP_AFAS_PERIODS;
  if (periods && periods !== "months") throw new ErpError("config", "ERP_AFAS_PERIODS can only be months");
  const byTreatment = (name: string) => {
    const m = jsonMap(env, name, true);
    for (const k of Object.keys(m)) if (!(VAT_CODES as readonly string[]).includes(k)) throw new ErpError("config", `${name}: ${k} is not one of Purser's VAT treatments (${VAT_CODES.join(", ")})`);
    return m as Partial<Record<VatCode, string>>;
  };
  return {
    baseUrl: afasBaseUrl(subscriber, environment as keyof typeof ENVIRONMENTS), unit, purchaseJournal: env.ERP_AFAS_PURCHASE_JOURNAL ?? "", generalJournal: env.ERP_AFAS_GENERAL_JOURNAL ?? "", bankJournals: jsonMap(env, "ERP_AFAS_BANK_JOURNALS", true),
    vatCodes: byTreatment("ERP_AFAS_VAT_CODES"), vatAccounts: byTreatment("ERP_AFAS_VAT_ACCOUNTS"), glMap: jsonMap(env, "ERP_AFAS_GL_MAP", true), paymentAccount: env.ERP_AFAS_PAYMENT_ACCOUNT || "1200", periodsAreMonths: periods === "months",
  };
}
