// Accounting sync adapters (docs/headless.md): Exact Online, Xero and NetSuite. Each exports BOOKED journal entries (the
// ledger's own, integer cents, debits equal to credits) to the company's accounting system as that system's journal
// shape, through an HTTP port the caller gives. None is connected: an adapter without the company's own credentials
// refuses to export ("not connected"), and Purser holds no credentials for any company. No live key, no endpoint is
// called in tests (test/fakes/accountingSync.ts fakes each API).

import { z } from "zod";

export const ADAPTERS = ["exact_online", "xero", "netsuite"] as const;
export type AdapterName = (typeof ADAPTERS)[number];

export const BookedEntry = z.strictObject({
  entry_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,80}$/),
  posting_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().max(200),
  currency: z.enum(["EUR", "GBP", "USD"]),
  lines: z.array(z.strictObject({ account: z.string().regex(/^[A-Za-z0-9.-]{1,20}$/), debit_cents: z.number().int().nonnegative(), credit_cents: z.number().int().nonnegative(), vat_code: z.string().max(20).optional() })).min(2).max(200),
}).refine((e) => e.lines.reduce((s, l) => s + l.debit_cents - l.credit_cents, 0) === 0, "debits and credits must balance");
export type BookedEntry = z.infer<typeof BookedEntry>;

/** How an adapter reaches its API: the caller's fetch (the Worker's, or a fake). */
export type HttpPort = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string }) => Promise<{ status: number; json(): Promise<unknown> }>;

/** A company's own credentials for one system: an OAuth access token it granted and where its books live. */
export interface Credentials { accessToken: string; base: string; division?: string }

export interface ExportResult { provider: AdapterName; exported: { entry_id: string; remote_id: string }[]; refused: { entry_id: string; reason: string }[] }

export class NotConnected extends Error {
  constructor(readonly provider: AdapterName) { super(`${provider} is not connected: the company adds its own credentials first; nothing was exported`); }
}

export interface AccountingSync {
  readonly provider: AdapterName;
  readonly label: string;
  status(): "connected" | "not_connected";
  exportEntries(entries: unknown[]): Promise<ExportResult>;
}

const amount = (cents: number) => (cents / 100).toFixed(2);

/** One adapter: its system's journal body for an entry, and where it posts. */
abstract class Adapter implements AccountingSync {
  abstract readonly provider: AdapterName;
  abstract readonly label: string;
  constructor(private readonly creds: Credentials | null, private readonly http: HttpPort | null) {}
  status(): "connected" | "not_connected" { return this.creds && this.http ? "connected" : "not_connected"; }
  protected abstract path(c: Credentials): string;
  protected abstract body(e: BookedEntry, c: Credentials): unknown;
  protected abstract remoteId(json: unknown): string | null;
  async exportEntries(entries: unknown[]): Promise<ExportResult> {
    if (!this.creds || !this.http) throw new NotConnected(this.provider);
    const base = new URL(this.creds.base);
    if (base.protocol !== "https:") throw new Error("an accounting system is reached over https only");
    const out: ExportResult = { provider: this.provider, exported: [], refused: [] };
    for (const raw of entries) {
      const p = BookedEntry.safeParse(raw);
      const id = typeof (raw as { entry_id?: unknown })?.entry_id === "string" ? (raw as { entry_id: string }).entry_id.slice(0, 80) : "?";
      if (!p.success) { out.refused.push({ entry_id: id, reason: p.error.issues[0]?.message ?? "does not read" }); continue; }
      const r = await this.http(new URL(this.path(this.creds), base).toString(), { method: "POST", headers: { authorization: `Bearer ${this.creds.accessToken}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(this.body(p.data, this.creds)) });
      const rid = r.status >= 200 && r.status < 300 ? this.remoteId(await r.json()) : null;
      if (rid) out.exported.push({ entry_id: p.data.entry_id, remote_id: rid }); else out.refused.push({ entry_id: p.data.entry_id, reason: `the system answered ${r.status}` });
    }
    return out;
  }
}

/** Exact Online: a general journal entry (financialtransaction/GeneralJournalEntries) in the company's division. */
export class ExactOnlineSync extends Adapter {
  readonly provider = "exact_online" as const;
  readonly label = "Exact Online";
  protected path(c: Credentials) { return `/api/v1/${encodeURIComponent(c.division ?? "0")}/generaljournalentry/GeneralJournalEntries`; }
  protected body(e: BookedEntry) { return { JournalCode: "90", FinancialYear: Number(e.posting_date.slice(0, 4)), FinancialPeriod: Number(e.posting_date.slice(5, 7)), Currency: e.currency, GeneralJournalEntryLines: e.lines.map((l) => ({ GLAccountCode: l.account, Date: e.posting_date, AmountFC: amount(l.debit_cents - l.credit_cents), Description: e.description.slice(0, 60), ...(l.vat_code ? { VATCode: l.vat_code } : {}) })) }; }
  protected remoteId(j: unknown) { const d = (j as { d?: { EntryID?: unknown } })?.d; return typeof d?.EntryID === "string" ? d.EntryID : null; }
}

/** Xero: a manual journal (/api.xro/2.0/ManualJournals). */
export class XeroSync extends Adapter {
  readonly provider = "xero" as const;
  readonly label = "Xero";
  protected path() { return "/api.xro/2.0/ManualJournals"; }
  protected body(e: BookedEntry) { return { ManualJournals: [{ Narration: e.description.slice(0, 200) || e.entry_id, Date: e.posting_date, Status: "POSTED", JournalLines: e.lines.map((l) => ({ AccountCode: l.account, LineAmount: Number(amount(l.debit_cents - l.credit_cents)), ...(l.vat_code ? { TaxType: l.vat_code } : {}) })) }] }; }
  protected remoteId(j: unknown) { const m = (j as { ManualJournals?: { ManualJournalID?: unknown }[] })?.ManualJournals?.[0]; return typeof m?.ManualJournalID === "string" ? m.ManualJournalID : null; }
}

/** NetSuite: a journal entry record (REST record API, /services/rest/record/v1/journalEntry). */
export class NetSuiteSync extends Adapter {
  readonly provider = "netsuite" as const;
  readonly label = "NetSuite";
  protected path() { return "/services/rest/record/v1/journalEntry"; }
  protected body(e: BookedEntry) { return { tranDate: e.posting_date, memo: e.description.slice(0, 200), currency: { refName: e.currency }, line: { items: e.lines.map((l) => ({ account: { refName: l.account }, ...(l.debit_cents ? { debit: Number(amount(l.debit_cents)) } : {}), ...(l.credit_cents ? { credit: Number(amount(l.credit_cents)) } : {}) })) } }; }
  protected remoteId(j: unknown) { const id = (j as { id?: unknown })?.id; return typeof id === "string" ? id : null; }
}

/** Each adapter, not connected: what a company sees until it adds its own credentials. */
export function unconnectedAdapters(): AccountingSync[] {
  return [new ExactOnlineSync(null, null), new XeroSync(null, null), new NetSuiteSync(null, null)];
}
