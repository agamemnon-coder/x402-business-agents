// The e-Boekhouden.nl connector, built from e-Boekhouden.nl's own OpenAPI file for its REST API v1
// (https://api.e-boekhouden.nl/openapi/v1.json, read on 24 December 2026; it shows no date of its own), whose request
// and answer shapes the tests check every call against (test/fixtures/eboekhouden/openapi-subset.json). It has only
// ever run against that stand-in: never against a real administration.
//
// - Sign-in: the customer makes an API token in e-Boekhouden.nl; POST /v1/session trades it for a session token, which
//   goes in the Authorization header. Failed sign-ins can lock the account, so a refused sign-in is never tried again.
// - Lists take limit (at most 2000) and offset; `count` is the number of rows in this answer, not the total.
// - Money is a JSON number; it is made from whole cents and read back to whole cents.
// - There is no draft: a mutation is booked at once, and the API cannot change or remove one. So each write is checked
//   against what is open first, and read back after; a difference goes to a person.
// - There is no idempotency key. Purser's own key (stableKey) stands in the mutation's description, the one free text
//   the API can search, and is looked for before every write.
// - The API names no currency: only euro is sent, and nothing else.
// - It takes no attachment: the PDF stays in Purser.
//
// What the file does not say, and a trial administration must show before real use (docs/integrations/e-boekhouden.md):
// the row of a payment (taken from the error codes MUT_115, MUT_119, MUT_120), and which sign a journal row has. The
// second is a setting without a default: no journal entry is sent until a person sets it.

import { z } from "zod";
import type { TokenProvider } from "./auth.js";
import { ErpError, redactUrl, step, type ErpAccount, type ErpConnector, type ErpVendorRow, type HttpRequest, type PaymentStatus, type PushProgress, type RefResolver, type Transport } from "./connector.js";
import { amount, VAT_CODES, type JournalEntry, type ObjectKind, type Payment, type PurchaseInvoice, type VatCode, type Vendor } from "./model.js";
import { addDays, centsOf, compact, parsed, paymentKeyId, stableKey, type PackageBill, type ReadsOpenBills } from "./packages.js";
import { callJson, jsonMap } from "./rest.js";

export const EBOEKHOUDEN_BASE_URL = "https://api.e-boekhouden.nl";
const PAGE = 2000;

/** The VAT codes e-Boekhouden.nl documents for buying ("For buying with ..."), and none. */
export const EBOEKHOUDEN_PURCHASE_VAT = ["HOOG_INK_21", "LAAG_INK_9", "VERL_INK", "BI_EU_INK", "BU_EU_INK", "GEEN"] as const;
type PurchaseVat = (typeof EBOEKHOUDEN_PURCHASE_VAT)[number];
/** The two codes that add VAT to what the supplier is paid; the others are nil or reverse charged. */
const CHARGED: ReadonlySet<string> = new Set(["HOOG_INK_21", "LAAG_INK_9"]);
/** Only where e-Boekhouden.nl's own description names the case. NL0 and EXEMPT have no code of their own: a setting. */
const DOCUMENTED_VAT: Partial<Record<VatCode, PurchaseVat>> = { NL21: "HOOG_INK_21", NL9: "LAAG_INK_9", EU_RC: "BI_EU_INK", NONEU_RC: "BU_EU_INK", NONE: "GEEN" };

export interface EboekhoudenConfig {
  baseUrl: string;
  vatCodes: Partial<Record<VatCode, PurchaseVat>>;
  /** Purser account code to an e-Boekhouden.nl ledger code, where they differ. */
  glMap: Record<string, string>;
  /** The creditors ledger's code; only needed when the administration has more than one. */
  creditorAccount?: string;
  /** Purser cost centre to an e-Boekhouden.nl cost centre id. */
  costCentres: Record<string, number>;
  ignoreCostCentres: boolean;
  /** 1: a positive journal row is a debit; -1: a credit. Not documented, so without it no journal entry is sent. */
  journalSign?: 1 | -1;
  /** The bank account in Purser's chart a paid open bill is booked on. */
  paymentAccount: string;
  /** Read each write back and compare (off only for a dry run, where nothing is there to read). */
  verify?: boolean;
}

/** Every request the connector can make; any other is refused before it is sent. No PATCH and no DELETE. */
export const EBOEKHOUDEN_ENDPOINTS = [
  "POST /v1/session",
  "GET /v1/ledger",
  "GET /v1/relation",
  "GET /v1/relation/{id}",
  "POST /v1/relation",
  "GET /v1/mutation",
  "GET /v1/mutation/{id}",
  "GET /v1/mutation/invoice/outstanding",
  "POST /v1/mutation",
] as const;
const PATTERNS = EBOEKHOUDEN_ENDPOINTS.map((e) => {
  const [method, path] = e.split(" ") as [string, string];
  return { method, re: new RegExp(`^${path.replace("{id}", "\\d+")}$`) };
});

/** Refuses a request that would leave e-Boekhouden.nl's address or is not on the list. */
export function eboekhoudenAllowed(method: string, url: string, baseUrl: string): void {
  let u: URL;
  let base: URL;
  try { u = new URL(url); base = new URL(baseUrl); } catch { throw new ErpError("config", "the e-Boekhouden.nl address cannot be read; nothing was sent"); }
  if (u.origin !== base.origin || !PATTERNS.some((p) => p.method === method && p.re.test(u.pathname))) {
    throw new ErpError("unexpected", `${method} ${redactUrl(url)} is not a request Purser's e-Boekhouden.nl connector makes; nothing was sent`);
  }
}

const Id = z.number().int().positive().safe();
const Text = z.string().nullish();
const Num = z.number().nullish();
/** The file types the mutation type as the string "1", its example sends the number: both are read. */
const MutationType = z.union([z.number().int(), z.string().regex(/^\d$/)]).transform(Number);
const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), count: z.number().int().nullish() });
const Ledger = z.object({ id: Id, code: z.string(), description: Text, category: z.string() });
const RelationRow = z.object({ id: Id, code: Text });
const Relation = z.object({ id: Id, code: Text, name: Text, vatNumber: Text, iban: Text, bic: Text });
const Outstanding = z.object({ date: z.string(), mutationId: Id, invoiceNumber: Text, relationId: Id, company: Text, totalAmount: z.number(), paidAmount: Num, outstandingAmount: z.number() });
const Mutation = z.object({
  id: Id, type: MutationType, date: z.string(), description: Text, termOfPayment: z.number().int().nullish(), ledgerId: Id.nullish(), relationId: z.number().int().nullish(), invoiceNumber: Text,
  rows: z.array(z.object({ ledgerId: z.number().int().nullish(), vatCode: Text, amount: z.number(), invoiceNumber: Text, relationId: z.number().int().nullish() })).nullish(),
  vat: z.array(z.object({ vatCode: Text, amount: z.number() })).nullish(),
});
type Mutation = z.output<typeof Mutation>;
const MutationRow = z.object({ id: Id, type: MutationType });
const Created = z.object({ id: Id });
const Session = z.object({ token: z.string().min(1), expiresIn: z.number().positive() });

const BILL = 1;
const PAYMENT = 4;
const JOURNAL = 7;

/** e-Boekhouden.nl's own error: its code, title and message. Never the whole body. */
export function eboekhoudenError(body: string): string {
  try {
    const e = z.object({ code: Text, title: Text, message: Text, propertyName: Text }).parse(JSON.parse(body));
    return [e.code, e.title, e.message, e.propertyName ? `(${e.propertyName})` : ""].filter(Boolean).join(" ").slice(0, 400);
  } catch {
    return "";
  }
}

/** The session: made once from the API token, used until a minute before it ends. A refused sign-in is final. */
export function eboekhoudenSession(o: { baseUrl: string; apiToken: string; transport: Transport; now?: () => number }): TokenProvider {
  const now = o.now ?? Date.now;
  let session: { token: string; until: number } | null = null;
  let refused: ErpError | null = null;
  return {
    async token() {
      // Another try could lock the customer out of their own books (the API's lockoutMinutes).
      if (refused) throw refused;
      if (session && session.until > now()) return session.token;
      const url = `${o.baseUrl}/v1/session`;
      eboekhoudenAllowed("POST", url, o.baseUrl);
      const res = await o.transport.send({ method: "POST", url, headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ accessToken: o.apiToken, source: "Purser" }) });
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        refused = new ErpError("auth", `e-Boekhouden.nl refused the sign-in: ${eboekhoudenError(res.body) || `HTTP ${res.status}`}; check the API token before another try (too many can lock the account)`, { status: res.status });
        throw refused;
      }
      if (res.status !== 200) throw new ErpError(res.status === 429 ? "rate_limited" : "server", `e-Boekhouden.nl sign-in: HTTP ${res.status}`, { status: res.status, retryable: true });
      let body: unknown;
      try { body = JSON.parse(res.body); } catch { throw new ErpError("unexpected", "e-Boekhouden.nl sign-in: the answer is not JSON"); }
      const s = parsed(Session, body, "e-Boekhouden.nl sign-in");
      session = { token: s.token, until: now() + Math.max(0, s.expiresIn - 60) * 1000 };
      return s.token;
    },
    invalidate() { session = null; },
  };
}

export class EboekhoudenConnector implements ErpConnector, ReadsOpenBills {
  readonly name = "eboekhouden" as const;
  private chart: z.output<typeof Ledger>[] | null = null;

  constructor(private readonly cfg: EboekhoudenConfig, private readonly transport: Transport, private readonly tokens: TokenProvider) {}

  private async call<S extends z.ZodType>(schema: S, method: HttpRequest["method"], path: string, body?: unknown): Promise<z.output<S>> {
    const url = `${this.cfg.baseUrl}${path}`;
    eboekhoudenAllowed(method, url, this.cfg.baseUrl);
    const { json } = await callJson<unknown>(this.transport, this.tokens, { method, url, ...(body !== undefined ? { body } : {}) }, eboekhoudenError);
    return parsed(schema, json, `${method} ${path.split("?")[0]}`);
  }

  /** Every page of a list: until an answer holds fewer rows than were asked for. */
  private async list<T extends z.ZodType>(item: T, path: string, query: Record<string, string | number> = {}): Promise<z.output<T>[]> {
    const out: z.output<T>[] = [];
    for (let offset = 0; offset < PAGE * 500; offset += PAGE) {
      const q = Object.entries({ ...query, limit: PAGE, offset }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
      const { items } = await this.call(page(item), "GET", `${path}?${q}`);
      out.push(...(items as z.output<T>[]));
      if (items.length < PAGE) return out;
    }
    throw new ErpError("unexpected", `GET ${path}: more than 500 pages`);
  }

  private async ledgers() { return (this.chart ??= await this.list(Ledger, "/v1/ledger")); }

  private async ledger(code: string, use: string, categories?: readonly string[]): Promise<number> {
    const want = this.cfg.glMap[code] ?? code;
    const l = (await this.ledgers()).find((x) => x.code === want);
    if (!l) throw new ErpError("config", `e-Boekhouden.nl has no ledger account ${want}; map Purser account ${code} in ERP_EBOEKHOUDEN_GL_MAP`);
    if (categories && !categories.includes(l.category)) throw new ErpError("config", `e-Boekhouden.nl's ledger account ${want} (${l.category}) cannot be used for ${use}: it takes ${categories.join(" or ")}`);
    return l.id;
  }

  private async creditors(): Promise<number> {
    if (this.cfg.creditorAccount) return this.ledger(this.cfg.creditorAccount, "suppliers", ["CRED"]);
    const all = (await this.ledgers()).filter((l) => l.category === "CRED");
    if (all.length !== 1) throw new ErpError("config", `e-Boekhouden.nl has ${all.length} creditor ledger accounts; name the one to use in ERP_EBOEKHOUDEN_CREDITOR_ACCOUNT`);
    return all[0]!.id;
  }

  private costCentre(c: string | undefined): number | null {
    if (!c || this.cfg.ignoreCostCentres) return null;
    const id = this.cfg.costCentres[c];
    if (id === undefined) throw new ErpError("config", `no e-Boekhouden.nl cost centre for ${c}; map it in ERP_EBOEKHOUDEN_COST_CENTRES (or set ERP_EBOEKHOUDEN_IGNORE_COST_CENTRES=on)`);
    return id;
  }

  private euro(what: string, currency: string): void {
    if (currency !== "EUR") throw new ErpError("validation", `${what} is in ${currency}: the e-Boekhouden.nl API names no currency, so Purser sends only euro; book it by hand`);
  }

  async pullChartOfAccounts(): Promise<ErpAccount[]> {
    this.chart = null;
    return (await this.ledgers()).map((l) => ({ code: l.code, name: l.description ?? "", externalId: String(l.id), note: l.category }));
  }

  // The list holds only ids and codes, so each name takes a request of its own.
  async pullVendors(): Promise<ErpVendorRow[]> {
    const out: ErpVendorRow[] = [];
    for (const r of await this.list(RelationRow, "/v1/relation")) {
      const x = await this.relation(r.id);
      out.push({ externalId: String(x.id), name: x.name ?? "", ...(x.vatNumber ? { vatId: x.vatNumber } : {}) });
    }
    return out;
  }

  private relation(id: number) { return this.call(Relation, "GET", `/v1/relation/${id}`); }
  private mutation(id: string | number) { return this.call(Mutation, "GET", `/v1/mutation/${id}`); }

  // The relation's code must be unique in e-Boekhouden.nl (REL_049), so the same supplier is never made twice.
  async pushVendor(v: Vendor): Promise<string> {
    if (v.name.length > 100) throw new ErpError("validation", `supplier ${v.id}: the name is longer than the 100 characters e-Boekhouden.nl takes`);
    const r = await this.call(Created, "POST", "/v1/relation", {
      type: "B", code: supplierCode(v.id), name: v.name, ...(v.vatId ? { vatNumber: v.vatId } : {}), ...(v.iban ? { iban: v.iban } : {}), ...(v.bic ? { bic: v.bic } : {}), ...(v.email ? { emailAddress: v.email } : {}),
    });
    return String(r.id);
  }

  async pushPurchaseInvoice(inv: PurchaseInvoice, refs: RefResolver, progress?: PushProgress): Promise<string> {
    this.euro(`invoice ${inv.number}`, inv.currency);
    if (inv.number.length > 50) throw new ErpError("validation", `invoice ${inv.id}: its number is longer than the 50 characters e-Boekhouden.nl takes`);
    const relationId = numericRef(refs.vendor(inv.vendorId), `vendor ${inv.vendorId}`);
    const ledgerId = await this.creditors();
    const rows: Record<string, unknown>[] = [];
    for (const l of inv.lines) {
      const vatCode = this.cfg.vatCodes[l.vatCode];
      if (!vatCode) throw new ErpError("config", `no e-Boekhouden.nl VAT code for ${l.vatCode}; set it in ERP_EBOEKHOUDEN_VAT_CODES`);
      const costCenterId = this.costCentre(l.costCentre);
      rows.push({ ledgerId: await this.ledger(l.glAccount, "an invoice line", ["VW", "BAL", "BTWRC"]), vatCode, amount: amount(l.netCents), description: l.description, ...(costCenterId !== null ? { costCenterId } : {}) });
    }
    const days = Math.round((Date.parse(inv.dueDate) - Date.parse(inv.issueDate)) / 86_400_000);
    const id = await step(progress, "mutation", async () => String((await this.call(Created, "POST", "/v1/mutation", {
      type: BILL, date: inv.issueDate, ledgerId, relationId, invoiceNumber: inv.number, termOfPayment: Math.max(0, days), inExVat: "EX", description: stableKey("bill", inv.id), rows,
    })).id));
    await this.mustMatch(id, () => this.billDifference(inv, id));
    return id;
  }

  /** e-Boekhouden.nl refuses a second bill of a supplier with the same number (MUT_020), so half a correction is never sent. */
  async pushCreditNote(original: PurchaseInvoice): Promise<string> {
    throw new ErpError("validation", `invoice ${original.number}: a correction is made in e-Boekhouden.nl by a person. Its API cannot change a booking, and it refuses the new version under the same invoice number; nothing was sent`);
  }

  async pushPayment(p: Payment, refs: RefResolver): Promise<string> {
    return this.pay(numericRef(refs.invoice(p.invoiceId), `invoice ${p.invoiceId}`), { key: paymentKeyId(p), date: p.date, cents: p.amountCents, currency: p.currency, account: p.bankAccount });
  }

  async recordBillPayment(id: string, p: { transactionId: string; date: string; amountCents: number; currency: string }): Promise<string> {
    return this.pay(numericRef(id, `bill ${id}`), { key: p.transactionId, date: p.date, cents: p.amountCents, currency: p.currency, account: this.cfg.paymentAccount });
  }

  /**
   * Books a payment on a bill, once: the key is looked for first, then the bill must be open for at least this amount.
   * e-Boekhouden.nl links a payment by invoice number and supplier, so both come from the bill as it stands there.
   */
  private async pay(billId: number, p: { key: string; date: string; cents: number; currency: string; account: string }): Promise<string> {
    this.euro(`the payment of bill ${billId}`, p.currency);
    const key = stableKey("payment", p.key);
    const had = await this.byKey(PAYMENT, key);
    if (had) {
      if (paidBy(had) !== p.cents) throw new ErpError("needs_review", `e-Boekhouden.nl holds this payment (${had.id}) with another amount than Purser paid: a person checks it`, { externalId: String(had.id) });
      return String(had.id);
    }
    const bill = await this.mutation(billId);
    if (bill.type !== BILL || !bill.invoiceNumber || !bill.relationId) throw new ErpError("validation", `e-Boekhouden.nl's mutation ${billId} is not a supplier's bill; no payment was booked`);
    if (this.cfg.verify !== false) {
      const same = (await this.outstanding(bill.invoiceNumber)).filter((o) => o.relationId === bill.relationId && o.invoiceNumber === bill.invoiceNumber);
      if (same.length > 1) throw new ErpError("validation", `e-Boekhouden.nl holds ${same.length} open bills ${bill.invoiceNumber} of this supplier, and a payment is linked by that number: a person books it`);
      const open = same[0]?.mutationId === billId ? centsOf(same[0].outstandingAmount) : null;
      if (open === null || p.cents > open) throw new ErpError("validation", `bill ${bill.invoiceNumber} is not open for this amount in e-Boekhouden.nl; no payment was booked`);
    }
    const { id } = await this.call(Created, "POST", "/v1/mutation", {
      type: PAYMENT, date: p.date, ledgerId: await this.ledger(p.account, "a payment", ["FIN"]), relationId: bill.relationId, inExVat: "EX", description: key,
      rows: [{ invoiceNumber: bill.invoiceNumber, relationId: bill.relationId, vatCode: "GEEN", amount: amount(p.cents) }],
    });
    await this.mustMatch(String(id), async () => {
      const m = await this.mutation(id);
      return m.type !== PAYMENT || m.date.slice(0, 10) !== p.date || paidBy(m) !== p.cents || (m.rows ?? []).some((r) => r.invoiceNumber !== bill.invoiceNumber) ? "the payment it holds is not the one Purser sent" : null;
    });
    return String(id);
  }

  async pushJournalEntry(j: JournalEntry): Promise<string> {
    this.euro(`journal entry ${j.id}`, j.currency);
    const sign = this.cfg.journalSign;
    if (!sign) throw new ErpError("config", "e-Boekhouden.nl does not document which sign a debit has in a journal entry; try one in a trial administration and set ERP_EBOEKHOUDEN_JOURNAL_SIGN (1: a positive row is a debit; -1: a credit)");
    if (j.lines.some((l) => l.vatCode && l.vatCode !== "NONE")) throw new ErpError("validation", `journal entry ${j.id}: a line with VAT is booked by a person in e-Boekhouden.nl`);
    // The first line is the header, which takes the balancing side; the others are the rows.
    const [head, ...rest] = j.lines;
    if (this.costCentre(head!.costCentre) !== null) throw new ErpError("validation", `journal entry ${j.id}: e-Boekhouden.nl keeps no cost centre on the first line of an entry; put that line second`);
    const rows: Record<string, unknown>[] = [];
    for (const l of rest) {
      const costCenterId = this.costCentre(l.costCentre);
      rows.push({ ledgerId: await this.ledger(l.glAccount, "a journal entry"), vatCode: "GEEN", amount: amount(sign * (l.debitCents - l.creditCents)), description: l.description ?? j.memo, ...(costCenterId !== null ? { costCenterId } : {}) });
    }
    const { id } = await this.call(Created, "POST", "/v1/mutation", { type: JOURNAL, date: j.date, ledgerId: await this.ledger(head!.glAccount, "a journal entry"), inExVat: "EX", description: stableKey("journal", j.id), rows });
    return String(id);
  }

  /** What Purser wrote under this key. The list does not return the description, so each hit is read and compared. */
  private async byKey(type: number, key: string): Promise<Mutation | null> {
    const hits: Mutation[] = [];
    for (const r of await this.list(MutationRow, "/v1/mutation", { type, description: key })) {
      const m = await this.mutation(r.id);
      if (m.type === type && m.description === key) hits.push(m);
    }
    if (hits.length > 1) throw new ErpError("validation", `e-Boekhouden.nl holds ${hits.length} bookings with Purser's key ${key}: a person removes the extra one`);
    return hits[0] ?? null;
  }

  async findExisting(kind: ObjectKind, o: Vendor | PurchaseInvoice | Payment | JournalEntry): Promise<string | null> {
    if (kind === "vendor") {
      const code = supplierCode(o.id);
      return (await this.list(RelationRow, "/v1/relation", { code })).filter((r) => r.code === code).map((r) => String(r.id))[0] ?? null;
    }
    const m = kind === "invoice" ? await this.byKey(BILL, stableKey("bill", o.id))
      : kind === "payment" ? await this.byKey(PAYMENT, stableKey("payment", paymentKeyId(o as Payment)))
        : await this.byKey(JOURNAL, stableKey("journal", o.id));
    return m ? String(m.id) : null;
  }

  async incomplete(kind: ObjectKind, o: Vendor | PurchaseInvoice | Payment | JournalEntry, externalId: string): Promise<string | null> {
    if (kind === "invoice") return this.billDifference(o as PurchaseInvoice, externalId);
    if (kind === "payment") return paidBy(await this.mutation(externalId)) === (o as Payment).amountCents ? null : "the payment has another amount than Purser's";
    return null;
  }

  private async mustMatch(id: string, difference: () => Promise<string | null>): Promise<void> {
    if (this.cfg.verify === false) return;
    let why: string | null;
    // The write went through: a read that fails after it must not send it again.
    try { why = await difference(); } catch (e) { why = `it could not be read back (${(e as Error).message})`; }
    if (why) throw new ErpError("needs_review", `e-Boekhouden.nl booked ${id}, but ${why}: a person checks it there`, { externalId: id });
  }

  private async billDifference(inv: PurchaseInvoice, id: string): Promise<string | null> {
    const t = totals(await this.mutation(id));
    if (t.net === inv.totals.netCents && t.net !== null && t.vat !== null && t.net + t.vat === inv.totals.grossCents) return null;
    return `its totals differ from invoice ${inv.number} (net ${inv.totals.netCents} and VAT ${inv.totals.vatCents} cents in Purser, ${t.net} and ${t.vat} there)`;
  }

  private outstanding(invoiceNumber?: string) {
    return this.list(Outstanding, "/v1/mutation/invoice/outstanding", { credDeb: "C", ...(invoiceNumber ? { invoiceNumber } : {}) });
  }

  async openBills(): Promise<PackageBill[]> {
    const out: PackageBill[] = [];
    for (const o of await this.outstanding()) out.push(await this.billOf(o));
    return out;
  }

  /** null: e-Boekhouden.nl no longer holds it. A bill that is not on the open list any more is paid. */
  async openBill(id: string): Promise<PackageBill | null> {
    let m: Mutation;
    try { m = await this.mutation(numericRef(id, `bill ${id}`)); } catch (e) {
      if (e instanceof ErpError && e.kind === "not_found") return null;
      throw e;
    }
    if (m.type !== BILL) return null;
    const o = (await this.outstanding(m.invoiceNumber ?? undefined)).find((x) => x.mutationId === m.id);
    if (o) return this.billOf(o, m);
    const t = totals(m);
    return this.asBill(m, { supplier: "", totalCents: t.net !== null && t.vat !== null ? t.net + t.vat : null, openCents: 0, state: "paid" });
  }

  private async billOf(o: z.output<typeof Outstanding>, had?: Mutation): Promise<PackageBill> {
    const m = had ?? await this.mutation(o.mutationId);
    return this.asBill(m, { supplier: o.company ?? "", totalCents: centsOf(o.totalAmount), openCents: centsOf(o.outstandingAmount), state: centsOf(o.outstandingAmount) === centsOf(o.totalAmount) ? "open" : "partly paid" });
  }

  private async asBill(m: Mutation, b: Pick<PackageBill, "supplier" | "totalCents" | "openCents" | "state">): Promise<PackageBill> {
    const r = m.relationId ? await this.relation(m.relationId) : null;
    return {
      ...b, id: String(m.id), number: m.invoiceNumber ?? "", supplierId: r ? String(r.id) : "", supplier: r?.name || b.supplier, iban: compact(r?.iban), bic: compact(r?.bic),
      dueDate: addDays(m.date.slice(0, 10), m.termOfPayment ?? 0), currency: "EUR", booked: true,
    };
  }

  async pullPaymentStatus(_inv: PurchaseInvoice, invoiceExternalId: string): Promise<PaymentStatus> {
    const m = await this.mutation(invoiceExternalId);
    const o = (await this.outstanding(m.invoiceNumber ?? undefined)).find((x) => x.mutationId === m.id);
    if (!o) return "paid";
    const total = centsOf(o.totalAmount);
    const open = centsOf(o.outstandingAmount);
    if (total === null || open === null) return "unknown";
    return open === 0 ? "paid" : open === total ? "unpaid" : "partial";
  }
}

/** The relation code Purser gives a supplier it makes (at most 30 characters). */
const supplierCode = (id: string) => stableKey("supplier", id, "PRS").replace(" ", "-");

function numericRef(ref: string | null, what: string): number {
  if (!ref) throw new ErpError("validation", `${what} is not in e-Boekhouden.nl yet`);
  const n = Number(ref);
  if (!/^\d+$/.test(ref) || !Number.isSafeInteger(n)) throw new ErpError("unexpected", `${what}: ${JSON.stringify(ref.slice(0, 40))} is not an e-Boekhouden.nl id`);
  return n;
}

/** The sum in cents, or null when one amount is not whole cents. */
const sum = (xs: (number | null)[]) => xs.reduce<number | null>((s, x) => (s === null || x === null ? null : s + x), 0);
const paidBy = (m: Mutation) => sum((m.rows ?? []).map((r) => centsOf(r.amount)));
/** Net of the rows, and the VAT the supplier charges (a reverse charge is not paid to them). */
const totals = (m: Mutation) => ({ net: sum((m.rows ?? []).map((r) => centsOf(r.amount))), vat: sum((m.vat ?? []).filter((v) => CHARGED.has(v.vatCode ?? "")).map((v) => centsOf(v.amount))) });

export function eboekhoudenConfigFromEnv(env: Record<string, string | undefined>): EboekhoudenConfig {
  const vat = { ...DOCUMENTED_VAT, ...jsonMap(env, "ERP_EBOEKHOUDEN_VAT_CODES", true) };
  for (const [k, v] of Object.entries(vat)) {
    if (!(VAT_CODES as readonly string[]).includes(k)) throw new ErpError("config", `ERP_EBOEKHOUDEN_VAT_CODES: ${k} is not one of Purser's VAT treatments (${VAT_CODES.join(", ")})`);
    if (!(EBOEKHOUDEN_PURCHASE_VAT as readonly string[]).includes(v)) throw new ErpError("config", `ERP_EBOEKHOUDEN_VAT_CODES: ${k} must be one of e-Boekhouden.nl's purchase codes (${EBOEKHOUDEN_PURCHASE_VAT.join(", ")})`);
  }
  const centres = jsonMap(env, "ERP_EBOEKHOUDEN_COST_CENTRES", true);
  if (!Object.values(centres).every((v) => /^\d+$/.test(v))) throw new ErpError("config", "ERP_EBOEKHOUDEN_COST_CENTRES must map to e-Boekhouden.nl cost centre ids (digits only)");
  const sign = env.ERP_EBOEKHOUDEN_JOURNAL_SIGN;
  if (sign !== undefined && sign !== "" && sign !== "1" && sign !== "-1") throw new ErpError("config", "ERP_EBOEKHOUDEN_JOURNAL_SIGN must be 1 or -1");
  return {
    baseUrl: EBOEKHOUDEN_BASE_URL, vatCodes: vat as EboekhoudenConfig["vatCodes"], glMap: jsonMap(env, "ERP_EBOEKHOUDEN_GL_MAP", true),
    ...(env.ERP_EBOEKHOUDEN_CREDITOR_ACCOUNT ? { creditorAccount: env.ERP_EBOEKHOUDEN_CREDITOR_ACCOUNT } : {}),
    costCentres: Object.fromEntries(Object.entries(centres).map(([k, v]) => [k, Number(v)])), ignoreCostCentres: env.ERP_EBOEKHOUDEN_IGNORE_COST_CENTRES === "on",
    ...(sign ? { journalSign: sign === "1" ? 1 as const : -1 as const } : {}), paymentAccount: env.ERP_EBOEKHOUDEN_PAYMENT_ACCOUNT || "1200",
  };
}
