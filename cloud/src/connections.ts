// Connections to other systems, read and export only (Connect any AI, part B, 13 Nov). Nothing here moves money, approves
// or writes to the books:
//   events     what a push from the runner changed, as business events for the company's signed webhook:
//              payment.paid (an invoice became paid), approval.needed (an invoice was filed for the CFO's Face ID),
//              books.closed (a year-end closing entry reached the ledger). Ids, amounts and days only; never a name.
//   chat       an event as a Slack (Block Kit) or Microsoft Teams (Adaptive Card) message: a FORMAT, for a team that
//              relays its webhook into chat itself; approval alerts (./alerts.ts) post the same formats to a Slack or
//              Teams incoming webhook an owner sets.
//   csv        supplier invoices and ledger journals as files Xero, QuickBooks Online and Exact Online import: FORMAT
//              EXPORTS, built from each product's published import columns (read 13 Nov), not live integrations.

import { isClosingKey } from "../../src/ledger/reports.js";
import { csvCell } from "../../src/lib/csv.js";
import { billLine, bookedBills, bookedEntries, ledgerOf, packageCodes, purchaseEntries, type BillLine, type BookedBill } from "./bookCodes.js";
import type { LedgerEntryIn } from "./chains.js";
import type { SyncBatch } from "./sync.js";
import type { TenantDb } from "./tenant.js";

export const BUSINESS_EVENTS = ["payment.paid", "approval.needed", "books.closed"] as const;
export type BusinessEvent = { type: (typeof BUSINESS_EVENTS)[number]; data: Record<string, string> };

/** The invoices' statuses before a push, for the ids the push names (read before applySync). */
export async function statusesBefore(db: TenantDb, batch: SyncBatch): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const i of batch.invoices) {
    const r = await db.one<{ status: string }>("invoices", { id: i.id });
    if (r) out.set(i.id, r.status);
  }
  return out;
}

/**
 * The business events a push caused: compared with the statuses before it and with what the cloud now holds (a replayed
 * or older push changes nothing, so it raises nothing). The data are ids, amounts, currencies and days; the console link
 * says where to look, and approving stays the CFO's, in Purser Cloud, with Face ID.
 */
export async function eventsOf(db: TenantDb, batch: SyncBatch, before: Map<string, string>, ledgerHeadBefore: number, origin: string): Promise<BusinessEvent[]> {
  const events: BusinessEvent[] = [];
  for (const i of batch.invoices) {
    const now = await db.one<{ status: string; currency: string; total: string; due_date: string; body_json: string }>("invoices", { id: i.id });
    if (!now || now.status === before.get(i.id)) continue;
    const body = JSON.parse(now.body_json) as { proposal_id?: string | null; paid_at?: string | null };
    // A backlog's first push (an invoice the cloud never held, already paid) is history, not news.
    if (now.status === "paid" && before.has(i.id)) events.push({ type: "payment.paid", data: { invoice_id: i.id, amount: now.total, currency: now.currency, paid_at: body.paid_at ?? i.updated_at, ...(body.proposal_id ? { proposal_id: body.proposal_id } : {}), link: `${origin}/#/invoices` } });
    if (now.status === "waiting_cfo") events.push({ type: "approval.needed", data: { invoice_id: i.id, amount: now.total, currency: now.currency, due_date: now.due_date, ...(body.proposal_id ? { proposal_id: body.proposal_id } : {}), approve_in: `${origin}/#/invoices`, note: "Only the CFO approves, in Purser Cloud, with Face ID." } });
  }
  for (const e of batch.ledger_entries.filter((x) => x.entry_id > ledgerHeadBefore && isClosingKey(x.source_key))) {
    const stored = await db.one<{ entry_hash: string }>("ledger_entries", { entry_id: e.entry_id });
    if (stored?.entry_hash === e.entry_hash) events.push({ type: "books.closed", data: { year: e.source_key!.slice("close-year:".length), entry_id: String(e.entry_id), posting_date: e.posting_date, entry_hash: e.entry_hash, link: `${origin}/#/books` } });
  }
  return events;
}

const WORDS: Record<BusinessEvent["type"], (d: Record<string, string>) => { title: string; text: string; button: string; url: string }> = {
  "payment.paid": (d) => ({ title: "Payment paid", text: `Invoice ${d.invoice_id} was paid: ${d.currency} ${d.amount}${d.proposal_id ? ` (approved by the CFO as ${d.proposal_id})` : ""}.`, button: "Open in Purser", url: d.link ?? "" }),
  // An approval alert (./alerts.ts) adds the payee and why it waits; the signed webhook's event carries neither (no names).
  "approval.needed": (d) => ({ title: `${d.test_money ? "[TEST MONEY] " : ""}Waiting for the CFO's Face ID`,
    text: d.payee
      ? `${d.currency} ${d.amount} to ${d.payee} (invoice ${d.invoice_id}${d.due_date ? `, due ${d.due_date}` : ""}) waits for the CFO's approval. Why: ${d.why ?? ""} This message cannot approve anything: only the CFO's passkey (Face ID), in Purser Cloud, can.`
      : `Invoice ${d.invoice_id}, ${d.currency} ${d.amount}, due ${d.due_date}, waits for the CFO's approval. Only the CFO approves, in Purser Cloud, with Face ID.`,
    button: "Review in Purser Cloud", url: d.approve_in ?? "" }),
  "books.closed": (d) => ({ title: `Books closed for ${d.year}`, text: `The year-end closing entry for ${d.year} is in the ledger (entry ${d.entry_id}, ${d.posting_date}).`, button: "Open the books", url: d.link ?? "" }),
};

/** An event as a chat message: Slack's Block Kit (for an incoming webhook) or a Teams Adaptive Card (for a workflow). */
export function chatMessage(e: BusinessEvent, to: "slack" | "teams"): Record<string, unknown> {
  const w = WORDS[e.type](e.data);
  if (to === "slack") {
    return { text: `${w.title}: ${w.text}`, blocks: [
      { type: "header", text: { type: "plain_text", text: w.title } },
      { type: "section", text: { type: "mrkdwn", text: w.text } },
      ...(w.url.startsWith("https://") ? [{ type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: w.button }, url: w.url }] }] : []),
      { type: "context", elements: [{ type: "mrkdwn", text: `Purser · ${e.type}` }] },
    ] };
  }
  return { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.5",
    body: [{ type: "TextBlock", text: w.title, weight: "Bolder", size: "Medium", wrap: true }, { type: "TextBlock", text: w.text, wrap: true }, { type: "TextBlock", text: `Purser · ${e.type}`, isSubtle: true, size: "Small" }],
    ...(w.url.startsWith("https://") ? { actions: [{ type: "Action.OpenUrl", title: w.button, url: w.url }] } : {}),
  } }] };
}

// CSV exports. RFC 4180: comma, CRLF; each cell through the one guard every export uses (src/lib/csv.ts).
const csv = (header: string[], rows: (string | number | null | undefined)[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
const dmy = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const cents = (c: number) => (c / 100).toFixed(2);

/** What each package takes. `journals` leaves the purchases out, for beside `bills`; `all` is the whole ledger, for a package without a purchase journal. */
export const CSV_FORMATS = { xero: ["bills", "journals", "all"], quickbooks: ["bills"], exact: ["bills", "journals", "all"], lines: ["bills"] } as const;
export type CsvFormat = keyof typeof CSV_FORMATS;
/**
 * What a file does not hold, by reason, so nobody takes it for the whole: bills still held; credit notes nobody accepted; a line
 * without a code; lines that are not the total; an entry in another currency; a credit note the package's file cannot carry;
 * purchases that are in the bills file. And of a file a person makes (./bookFiles.ts): what was in an earlier one, what changed
 * since, what is no longer in the books, what went to the package through its link already, what waits for its supplier's code there,
 * and what cannot be written as UBL without making something up (./bookUbl.ts).
 */
export type LeftOut = Partial<Record<"held" | "unaccepted" | "code" | "sum" | "currency" | "format" | "bills" | "before" | "changed" | "gone" | "sent" | "supplier" | "form", string[]>>;
/** The same for a header (x-purser-not-in-file): per reason how many, and the first twenty ids. Null when nothing was left out. */
export function leftOutHeader(l: LeftOut): string | null {
  const said = Object.entries(l).filter(([, ids]) => ids.length).map(([why, ids]) => [why, { n: ids.length, ids: ids.slice(0, 20).map((x: string) => x.replace(/[^\w.-]/g, "_").slice(0, 60)) }]);
  return said.length ? JSON.stringify(Object.fromEntries(said)) : null;
}
/** A file, how many bills (or journal entries) are not in it because a line needs a code (./bookCodes.ts), what else is not, and what is. */
export interface CsvFile { text: string; left_out: number; missing: string[]; named: LeftOut; bills: BookedBill[]; credits: BookedBill[]; entries: number[] }

/** QuickBooks Online's import of bills: "Discounts and credit notes are not supported. Total bill amount should be 0 or greater" (its help page, read 30 Dec 2026). */
const NO_CREDITS: ReadonlySet<CsvFormat> = new Set(["quickbooks"]);

/**
 * Xero makes one bill of every row with the same number, "even if the contact's name is different" (its help page, read 30 Dec
 * 2026). So a number that stands on two documents in this file gets its supplier behind it, and the id where that is not enough.
 */
function numbersApart(all: readonly BookedBill[]): (b: BookedBill) => string {
  const key = (s: string) => s.trim().toLowerCase(), count = (of: (b: BookedBill) => string) => { const m = new Map<string, number>(); for (const b of all) m.set(key(of(b)), (m.get(key(of(b))) ?? 0) + 1); return (b: BookedBill) => m.get(key(of(b)))! > 1; };
  const long = (b: BookedBill) => `${b.invoice_no} (${b.vendor})`, twice = count((b) => b.invoice_no), still = count(long);
  return (b) => (!twice(b) ? b.invoice_no : still(b) ? `${b.invoice_no} (${b.id})` : long(b));
}

/** Which of the company's documents, or entries, a file is made of: all of them, or the ones a person's own file names (./bookFiles.ts). */
export interface FileOf { bill?: (b: BookedBill) => boolean; entry?: (entryId: number) => boolean; only?: ReadonlyMap<string, number>; ledger?: LedgerEntryIn[] }

/**
 * One file: the header row each product documents, one row per booked line, with the company's own accounts and VAT
 * codes where it keeps a list. The VAT rate is the VAT code's own; a bill with a line that has no code is not in the file.
 */
export async function billsCsv(db: TenantDb, format: CsvFormat, from: string | null, to: string | null, pick: FileOf = {}): Promise<CsvFile> {
  const booked = await bookedBills(db, from, to, { ...(pick.ledger ? { ledger: pick.ledger } : {}), ...(pick.only ? { only: pick.only } : {}) }), { needs, held, unaccepted } = booked;
  const take = (l: BookedBill[]) => l.filter((b) => pick.bill?.(b) ?? true), bills = take(booked.bills), credits = NO_CREDITS.has(format) ? [] : take(booked.credits);
  // A credit note stands in the same file with a minus: that is how Xero's page asks for one, and how Exact takes one through its
  // API; its import page says nothing about it.
  const all = [...bills, ...credits], codes = await packageCodes(db);
  const what = billLine;
  // The company's code, else the rate the code stands for, else Purser's code ("PRC_EU"): never a figure worked out from the
  // amounts. VAT that is not Dutch input VAT keeps its code (P21N, PF_DE19): a bare "21%" would be claimed back on import.
  const tax = (l: BillLine) => (l.own_vat || l.rate === null || l.claimed !== "yes" ? l.vat_code : `${l.rate}%`);
  const rows = (row: (b: BookedBill, l: BillLine, n: number) => (string | number)[]) => all.flatMap((b) => b.lines.map((l, i) => row(b, l, i + 1)));
  const file = (header: string[], r: (string | number)[][]): CsvFile => ({ text: csv(header, r), left_out: needs.length, missing: [...new Set(needs.flatMap((n) => n.codes))].sort(), bills, credits, entries: [],
    named: { held, unaccepted, code: needs.filter((n) => n.needs.join() !== "sum").map((n) => n.invoice_id), sum: needs.filter((n) => n.needs.join() === "sum").map((n) => n.invoice_id), format: NO_CREDITS.has(format) ? take(booked.credits).map((b) => b.id) : [] } });
  if (format === "xero") {
    // Xero, "Import bills and credit notes": one row per line, grouped by InvoiceNumber; dates DD/MM/YYYY; amounts
    // tax-exclusive here (choose "Tax exclusive" at import).
    const no = numbersApart(all);
    return file(["*ContactName", "*InvoiceNumber", "*InvoiceDate", "*DueDate", "Description", "*Quantity", "*UnitAmount", "*AccountCode", "*TaxType", "TaxAmount", "Currency"],
      rows((b, l) => [b.vendor, no(b), dmy(b.issue_date ?? ""), dmy(b.due_date), what(b), 1, cents(l.net_cents), l.account, tax(l), cents(l.vat_cents), b.currency]));
  }
  if (format === "quickbooks") {
    // QuickBooks Online, "Import bills": the columns are mapped in its import screen; these are its required ones.
    return file(["Bill No", "Supplier", "Bill Date", "Due Date", "Account", "Line Description", "Line Amount", "Line Tax Code", "Line Tax Amount", "Currency"],
      rows((b, l) => [b.invoice_no, b.vendor, dmy(b.issue_date ?? ""), dmy(b.due_date), l.account, what(b), cents(l.net_cents), tax(l), cents(l.vat_cents), b.currency]));
  }
  if (format === "lines") {
    // Not a product's format: every booked line in plain columns, for a bookkeeper whose package reads no such file
    // (Moneybird, SnelStart, Twinfield, Nmbrs Accounting that was Yuki; docs/book-codes.md says why for each).
    return file(["Supplier", "Invoice number", "Invoice date", "Due date", "Currency", "Line", "Account", "Account name", "Cost centre", "VAT code", "VAT rate", "Net", "VAT", "VAT may be claimed back", "Document", "Supplier code", "Purser"],
      rows((b, l, n) => [b.vendor, b.invoice_no, b.issue_date ?? "", b.due_date, b.currency, n, l.account, l.account_name, l.cost_centre, l.vat_code, l.rate === null ? "" : l.rate, cents(l.net_cents), cents(l.vat_cents), l.vat_cents ? l.claimed : "", b.doc_kind === "credit_note" ? "credit note" : "invoice", codes.supplier(b.vendor), b.id]));
  }
  // Exact Online, "Inkoopboekingen" import template, its columns verbatim; dates year-month-day (Exact's D2), decimal dot
  // (N1). Bedrag is with VAT, as in the template's own example row (365.33, of which BTW-bedrag 58.33 at 19%).
  return file(["Dagboek: Code", "Boekjaar", "Periode", "Boekstuknummer", "Omschrijving: Kopregel", "Factuurdatum", "Vervaldatum", "Valuta", "Wisselkoers", "Betalingsconditie: Code", "Ordernummer", "Uw ref.", "Betalingsreferentie", "Code", "Naam", "Grootboekrekening", "Omschrijving", "BTW-code", "BTW-percentage", "Bedrag", "Aantal", "BTW-bedrag", "Opmerkingen", "Project", "Van", "Naar", "1099", "Kostenplaats: Code", "Kostenplaats: Omschrijving", "Kostendrager: Code", "Kostendrager: Omschrijving"],
    rows((b, l) => { const d = b.issue_date || b.due_date; return [codes.journal.purchase ?? "", d.slice(0, 4), String(Number(d.slice(5, 7))), "", `${b.vendor} ${b.invoice_no}`, d, b.due_date, b.currency, "", "", "", b.invoice_no, "", codes.supplier(b.vendor), b.vendor, l.account, what(b), l.own_vat || l.claimed !== "yes" ? l.vat_code : "", l.rate ?? "", cents(l.net_cents + l.vat_cents), 1, cents(l.vat_cents), `Purser ${b.id}`, "", "", "", "", l.cost_centre, "", "", ""]; }));
}

/** The currency the companies' books are kept in: a Xero manual journal names none, so it can hold no other. */
const BASE = "EUR";
/**
 * The ledger's entries between two days as journals: Xero manual journals (debit +, credit −) or Exact memoriaal. Xero's
 * file has no column for a currency: an entry in another one is left out and named, never written as if it were euros.
 *
 * `purchases` "left_out": without the entries that book a bill or a credit note, which are in the bills file; they are named
 * by the bill (`bills`). "in": the whole ledger, for a package without a purchase journal. The two are never one file's default.
 */
export async function journalsCsv(db: TenantDb, format: "xero" | "exact", from: string | null, to: string | null, purchases: "left_out" | "in", pick: FileOf = {}): Promise<CsvFile> {
  const ledger = pick.ledger ?? await ledgerOf(db), bought = purchases === "in" ? new Map<number, string>() : purchaseEntries(ledger);
  const { entries, left_out, missing } = await bookedEntries(db, from, to, { ledger, take: (n) => !bought.has(n) && (pick.entry?.(n) ?? true) });
  const rows: (string | number)[][] = [], held: number[] = [], journal = (await packageCodes(db)).journal.memorial ?? "";
  const apart = new Set(ledger.filter((e) => (!from || e.posting_date >= from) && (!to || e.posting_date <= to) && (pick.entry?.(e.entry_id) ?? true)).flatMap((e) => bought.get(e.entry_id) ?? []));
  const named: LeftOut & { currency: string[] } = { bills: [...apart].sort(), code: left_out.map(String), currency: [] };
  // The whole ledger stands in for the bills file: then it says too which bills are not in the books yet.
  if (purchases === "in" && !pick.entry) { const b = await bookedBills(db, from, to, { ledger }); Object.assign(named, { held: b.held, unaccepted: b.unaccepted }); }
  for (const { entry: e, lines } of entries) {
    if (format === "xero" && lines.some((l) => l.line.currency !== BASE)) { named.currency.push(String(e.entry_id)); continue; }
    held.push(e.entry_id);
    lines.forEach((l, i) => {
      const amount = cents(l.line.debit_cents - l.line.credit_cents);
      if (format === "xero") rows.push([i === 0 ? `${e.description} (Purser entry ${e.entry_id})` : "", i === 0 ? dmy(e.posting_date) : "", e.description, l.account, l.vat_code, amount]);
      else rows.push([journal, e.posting_date.slice(0, 4), String(Number(e.posting_date.slice(5, 7))), e.entry_id, l.line.currency, "", e.posting_date, l.account, e.description, `Purser ${e.entry_id}`, amount, "", l.vat_code, "", "", "", "", l.cost_centre, "", "", "", "", ""]);
    });
  }
  // Xero, "Add, import and post manual journals": Narration and Date on a journal's first row only; debits positive.
  if (format === "xero") return { text: csv(["*Narration", "*Date", "Description", "*AccountCode", "*TaxRate", "*Amount"], rows), left_out: left_out.length, missing, named, bills: [], credits: [], entries: held };
  // Exact Online, "Memoriaalboekingen" import template, its columns verbatim; one Bedrag, debit positive, credit negative.
  return { text: csv(["Dagboek: Code", "Boekjaar", "Periode", "Boekstuknummer", "Valuta", "Wisselkoers", "Boekdatum", "Grootboekrekening", "Omschrijving", "Onze ref.", "Bedrag", "Aantal", "BTW-code", "BTW-percentage", "BTW-bedrag", "Opmerkingen", "Project", "Kostenplaats: Code", "Kostenplaats: Omschrijving", "Kostendrager: Code", "Kostendrager: Omschrijving", "Code", "Naam"], rows), left_out: left_out.length, missing, named, bills: [], credits: [], entries: held };
}

/**
 * The labels, honest and never upgraded (docs/integrations/README.md uses the same words, and test/connections-hub.test.ts
 * holds the two together): live (built and running), sandbox or testnet (live calls, test money, not production), format
 * export (a file or message in another product's documented format; no live connection to that product), built and not
 * tested live (the code exists and is tested against stand-ins), built and run once in a sandbox. Something planned is
 * not in this catalogue: the hub says "planned".
 */
export type ConnectionKind = "live" | "sandbox" | "testnet" | "format export" | "built, not tested live" | "built, run once in a sandbox";
/** The hub's groups, in its order. */
export const CONNECTION_GROUPS = ["rails", "ai", "api", "no-code", "accounting", "more"] as const;
export type ConnectionGroup = (typeof CONNECTION_GROUPS)[number];
export interface Connection {
  name: string; kind: ConnectionKind; direction: "read" | "export" | "notify"; group: ConnectionGroup; where: string; what: string;
  /** Its detailed guide in the repository, as a link (REPO_BLOB + a path test/connections-hub.test.ts finds on disk). */
  doc: string;
  /** A stable id: the console's actions and logos key on it. */
  id: string;
  /** What a company needs to connect it, in a sentence. */
  needs: string;
  /** How many things the company does itself to use it, as `needs` names them; 0: nothing. */
  steps: number;
  /** It takes a developer, or somebody who puts a program on a computer: only then the page links to the guide, which is for them. */
  technical?: true;
  /** The ids in GET /v1/connections/mine that say where it stands for one company; empty: nothing per company to connect. */
  company: string[];
  /** The dated run behind a live, sandbox, testnet or run-once label (a link to a file in the repository), when there is one. */
  record?: string;
}
/** A connection that moves money: only within the limits the CFO signed, or after the CFO's Face ID on the exact terms. */
export interface MoneyConnection extends Omit<Connection, "direction"> { direction: "pay" }
/** Not built yet (the hub's "planned" rows): named with what it needs, never with a stronger label. */
export interface PlannedConnection { id: string; name: string; group: ConnectionGroup; what: string; needs: string; doc: string }
type Extra = Pick<Connection, "id" | "needs" | "steps" | "technical" | "company" | "record">;

/**
 * Per connection, by name: its id, what a company needs to connect it, the per-company rows that say where it stands
 * (GET /v1/connections/mine, cloud/src/yourConnections.ts) and the dated run behind its label. test/connections-hub.test.ts
 * holds every catalogue entry to one of these, and every record to a file on disk.
 */
const EXTRA: Record<string, Omit<Extra, "record"> & { record?: string }> = {
  "Airwallex": { id: "airwallex", steps: 1, company: ["airwallex"], record: "docs/runs/2026-11-20-airwallex-soak.md", needs: "Purser must first register its app with Airwallex. Then you connect your own account. Until then, Purser pays from its own test account, with test money." },
  "Alta (formerly Metal)": { id: "alta", steps: 3, technical: true, company: [], record: "docs/runs/2026-11-19-alta-series.md", needs: "You run Purser on your own computer, with an access address from Alta and a wallet for each agent. Test money only." },
  "Visa via Airwallex Airi": { id: "visa-airi", steps: 3, technical: true, company: [], record: "docs/runs/2026-11-14-vic-5.md", needs: "You run Purser on your own computer, with an Airwallex test account and the test card of Airi, Airwallex's wallet." },
  "T:0 (outside ledger)": { id: "t0", steps: 3, technical: true, company: [], record: "docs/runs/2026-11-14-t0-readback.md", needs: "You run Purser on your own computer with a key from T:0. You send the entries, then read the comparison." },
  "Agent API on the runner (local MCP)": { id: "agent-api", steps: 3, technical: true, company: [], record: "docs/runs/2026-10-29-agent-api.md", needs: "You run Purser on your own computer, with an Airwallex test account, and name the agent." },
  "MCP server (Connect any AI)": { id: "mcp", steps: 2, company: ["mcp"], needs: "You make a token under Connect your AI. Then you paste Purser's address and the token in your AI app." },
  "Claude": { id: "claude", steps: 3, company: ["mcp"], needs: "You make a token under Connect your AI. In Claude, open Settings, Connectors, Add custom connector. Paste Purser's address, then your token." },
  "ChatGPT": { id: "chatgpt", steps: 3, company: [], needs: "You make a token under Connect your AI. In ChatGPT, add Purser's address and sign in with the token. Setup for each AI shows every step." },
  "Cursor": { id: "cursor", steps: 3, technical: true, company: [], needs: "You make a token under Connect your AI. Then press Add to Cursor under Setup for each AI, and sign in with the token." },
  "VS Code": { id: "vscode", steps: 3, technical: true, company: [], needs: "You make a token under Connect your AI. Then press Add to VS Code under Setup for each AI, and sign in with the token." },
  "Gemini CLI": { id: "gemini", steps: 3, technical: true, company: [], needs: "You make a token under Connect your AI. Then copy the Gemini line from Setup for each AI, put your token in it and run it." },
  "Windsurf": { id: "windsurf", steps: 3, technical: true, company: [], needs: "You make a token under Connect your AI. Then copy the Windsurf settings from Setup for each AI and put your token in them." },
  "Microsoft Copilot (Copilot Studio)": { id: "ms-copilot", steps: 3, technical: true, company: [], needs: "You make a token under Connect your AI. In Copilot Studio, add Purser as a tool and sign in with the token." },
  "GitHub Copilot (cloud agent and CLI)": { id: "gh-copilot", steps: 2, technical: true, company: [], needs: "You make a token under Connect your AI. Your developer adds it to GitHub, with the settings from Setup for each AI." },
  "Mistral Le Chat": { id: "lechat", steps: 3, technical: true, company: [], needs: "You make a token under Connect your AI. Your Le Chat administrator adds Purser's address as a connector and signs in with the token." },
  "Airwallex sandbox, read only (Code Mode MCP)": { id: "awx-codemode", steps: 2, technical: true, company: [], needs: "You make a token under Connect your AI. Then paste the token and the Airwallex address shown there in your AI app." },
  "Read API (REST) and its OpenAPI": { id: "rest", steps: 2, technical: true, company: ["api_keys"], needs: "You make a key that may only read, under Settings, API keys. A developer connects the software with the guide." },
  "Webhooks": { id: "webhook", steps: 3, technical: true, company: ["webhook"], needs: "You enter a web address of your own. Purser shows a secret once; your developer checks each message with it." },
  "TypeScript and Python SDKs": { id: "sdks", steps: 2, technical: true, company: ["api_keys"], needs: "You make a key under Settings, API keys. Your developer adds the code to your software." },
  "A2A Agent Card": { id: "a2a", steps: 0, technical: true, company: [], needs: "You do nothing: Purser publishes the card." },
  "Zapier and Make (HTTP modules)": { id: "zapier-make", steps: 2, technical: true, company: ["api_keys", "webhook"], needs: "You make a key that may read and propose, under Settings, API keys. Then you follow the recipe in the guide." },
  "n8n node": { id: "n8n", steps: 2, technical: true, company: ["api_keys"], needs: "You install the Purser block in n8n, under Settings, Community Nodes. Then you give it a key that may read and propose." },
  "Power Automate (custom connector)": { id: "power-automate", steps: 3, technical: true, company: ["flow"], needs: "You need Microsoft's premium licence. Make a key for Power Automate under Settings, API keys, then follow the guide." },
  "Xero": { id: "xero-csv", steps: 3, company: [], needs: "You download a file in Purser, under Books, and import it in Xero. The first time, check the VAT codes." },
  "Xero (API)": { id: "xero-runner", steps: 2, technical: true, company: [], needs: "You register your own app with Xero and run Purser on your own computer. The guide has each step." },
  "QuickBooks Online": { id: "quickbooks-csv", steps: 3, company: [], needs: "You download a file in Purser, under Books, and import it in QuickBooks. The first time, check the VAT codes." },
  "Exact Online (CSV)": { id: "exact-csv", steps: 3, company: [], needs: "You download a file in Purser, under Books, and import it in Exact. The first time, check the VAT codes." },
  "Exact Online (API)": { id: "exact", steps: 4, technical: true, company: ["exact"], needs: "Purser must first register its app with Exact. Then you press Connect Exact Online, sign in and allow it, and run Purser on your own computer." },
  "Xero bills (connected in Purser Cloud)": { id: "xero", steps: 4, company: ["xero"], needs: "Purser must first register its app with Xero. Then you press Connect Xero, pick your organisation, send the bills and check them there." },
  "Moneybird (API)": { id: "moneybird", steps: 2, technical: true, company: ["moneybird"], record: "docs/runs/2026-11-12-moneybird-sandbox.md", needs: "You make a key in Moneybird and run Purser on your own computer. Connecting without a key comes once Purser registers its app with Moneybird." },
  "Business Central and Odoo (API)": { id: "bc-odoo", steps: 2, technical: true, company: [], needs: "You run Purser on your own computer, with access to your system. First you do a trial run: it shows what would be sent and sends nothing." },
  "Peppol invoices (UBL, BIS Billing 3.0)": { id: "peppol-ubl", steps: 1, company: [], needs: "You add the file in Purser, or mail it to your invoice address. Purser has never received one over the Peppol network." },
  "ISO 20022 pacs.008": { id: "iso20022", steps: 2, technical: true, company: [], needs: "You run Purser on your own computer and give the command from the guide." },
  "Slack and Microsoft Teams messages": { id: "slack-teams", steps: 3, company: ["slack", "teams"], needs: "You make a webhook in Slack or Teams, paste it in Purser and press Send a test." },
  "Invoices by e-mail (forwarded from Gmail or Outlook)": { id: "inbox", steps: 2, company: ["inbox"], needs: "Purser must first set up its mail address. Then you copy your own address in Settings and make a forwarding rule." },
  "Sign in with Google, Microsoft, GitHub and Apple": { id: "sign-in", steps: 1, company: ["sign_in_google", "sign_in_microsoft", "sign_in_apple"], needs: "Purser must first register with Google, Microsoft, GitHub and Apple. Then each person links their own account in Settings, with their passkey." },
  "Approval alerts (e-mail, Slack, Teams)": { id: "alerts", steps: 1, company: ["alerts"], needs: "You choose who hears it, under Alerts. Purser must first set up its e-mail service." },
  "Google Workspace and Microsoft 365": { id: "workplace", steps: 2, technical: true, company: [], needs: "You register your own app with Google or Microsoft and run Purser on your own computer. The guide has each step." },
  "Full export": { id: "export", steps: 1, company: [], needs: "You download it as an owner, under Settings, Your data." },
};
const withExtra = <T extends { name: string }>(c: T): T & Extra => {
  const x = EXTRA[c.name];
  if (!x) throw new Error(`connections: no id, needs and company for ${c.name}`);
  return { ...c, ...x, ...(x.record ? { record: `${REPO_BLOB}${x.record}` } : {}) };
};

/** Where the guides live: the repository on GitHub. */
export const REPO_BLOB = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";
/** The hub: every way in or out of Purser, each labelled, with a quickstart (docs/integrations/README.md). */
export const HUB_DOC = "docs/integrations/README.md";
const doc = (path: string) => `${REPO_BLOB}${path}`;

export interface ConnectionsCatalogue {
  rule: string; connections: Connection[];
  money_rule: string; money: MoneyConnection[];
  /** Not built yet (the hub's "planned" rows). */
  planned: PlannedConnection[];
  /** The hub (every connection with a quickstart) and the cloud's per-client setup page for AI over MCP. */
  hub: string; connect_ai: string;
}

/** Every connection Purser has to other systems, labelled honestly; built per request from constants (no work at load). */
export function connectionsCatalogue(origin: string): ConnectionsCatalogue {
  const client = (name: string, kind: ConnectionKind, anchor: string, what: string): Omit<Connection, keyof Extra> => ({ name, kind, direction: "read", group: "ai", where: `${origin}/connect-ai`, what, doc: doc(`docs/connect-claude.md#${anchor}`) });
  return {
    rule: "Every connection reads, notifies or exports. None moves money, approves a payment, changes a limit or writes to Purser's books; an accounting system receives drafts or entries a person there checks. Every payment a connection asks for needs the CFO's Face ID in Purser Cloud.",
    connections: ([
      { name: "T:0 (outside ledger)", kind: "sandbox", direction: "export", group: "rails", where: "npm run t0 (src/accounting/t0.ts, the runner)", what: "Copies Purser's journal entries to T:0, a second ledger, and compares the two, account by account. It moves no money.", doc: doc("docs/t0.md") },
      { name: "MCP server (Connect any AI)", kind: "live", direction: "read", group: "ai", where: `${origin}/mcp`, what: "Claude, ChatGPT or another AI app reads your books and answers your questions. It can never approve or pay.", doc: doc("docs/connect-any-ai.md") },
      client("Claude", "live", "claude", "Claude reads your books and answers your questions."),
      client("ChatGPT", "built, not tested live", "chatgpt", "ChatGPT reads your books and answers your questions."),
      client("Cursor", "built, not tested live", "cursor", "Cursor, a code editor, reads your books."),
      client("VS Code", "built, not tested live", "vs-code-github-copilot-agent-mode", "VS Code, a code editor, reads your books through GitHub Copilot."),
      client("Gemini CLI", "built, not tested live", "gemini-cli", "Google's Gemini, on the command line, reads your books."),
      client("Windsurf", "built, not tested live", "windsurf-now-devin-desktop", "Windsurf, a code editor, reads your books."),
      client("Microsoft Copilot (Copilot Studio)", "built, not tested live", "microsoft-copilot-copilot-studio", "A Copilot agent that you build reads your books, in Microsoft 365 and Teams."),
      client("GitHub Copilot (cloud agent and CLI)", "built, not tested live", "github-copilot-cloud-agent-and-cli", "GitHub Copilot reads your books while your developers work."),
      client("Mistral Le Chat", "built, not tested live", "mistral-le-chat", "Le Chat, the assistant of Mistral, reads your books."),
      { name: "Airwallex sandbox, read only (Code Mode MCP)", kind: "built, not tested live", direction: "read", group: "ai", where: `${origin}/mcp/airwallex`, what: "An AI app looks up balances, transfers and cards in Purser's Airwallex test account. It can change nothing.", doc: doc("docs/codemode.md") },
      { name: "Read API (REST) and its OpenAPI", kind: "live", direction: "read", group: "api", where: `${origin}/v1/openapi.read.json`, what: "Your own software, or your accountant's, reads your invoices, suppliers, payments and ledger. It can change nothing.", doc: doc("docs/connections.md#the-read-apis-openapi") },
      { name: "Webhooks", kind: "live", direction: "notify", group: "api", where: `${origin}/v1/webhook`, what: "Purser tells your software when a payment waits, a payment is made or the books close, and sends its alerts.", doc: doc("docs/connections.md#webhooks") },
      { name: "TypeScript and Python SDKs", kind: "built, not tested live", direction: "read", group: "api", where: "sdk/typescript, sdk/python", what: "Ready-made code in TypeScript and Python that reads your data and proposes payments. It cannot approve.", doc: doc("docs/integrations/README.md#typescript-sdk") },
      { name: "A2A Agent Card", kind: "built, not tested live", direction: "read", group: "api", where: `${origin}/.well-known/agent.json`, what: "A public card that tells other AI agents what Purser can read and propose.", doc: doc("docs/integrations/README.md#a2a-agent-card") },
      { name: "Zapier and Make (HTTP modules)", kind: "built, not tested live", direction: "read", group: "no-code", where: "docs/integrations/no-code.md", what: "Recipes that let Zapier or Make read your invoices and propose payments. They can never approve.", doc: doc("docs/integrations/no-code.md") },
      { name: "n8n node", kind: "built, not tested live", direction: "read", group: "no-code", where: "integrations/n8n", what: "A ready-made block for n8n that reads your invoices and proposes payments. It cannot approve.", doc: doc("integrations/n8n/README.md") },
      { name: "Power Automate (custom connector)", kind: "built, not tested live", direction: "read", group: "no-code", where: "integrations/power-automate", what: "Your Power Automate flows hear when a payment waits or an invoice is held, and hand in files. They never approve.", doc: doc("docs/integrations/power-automate.md") },
      { name: "Xero", kind: "format export", direction: "export", group: "accounting", where: `${origin}/v1/export/csv/xero/bills`, what: "Your bills and journal entries as files, in the columns that Xero imports.", doc: doc("docs/connections.md#accounting-exports-format-exports") },
      { name: "Xero (API)", kind: "built, not tested live", direction: "export", group: "accounting", where: "src/workplace/xero.ts (the runner)", what: "Sends your suppliers and journal entries to Xero. The entries arrive as drafts, for your accountant to check.", doc: doc("docs/integrations/workplace.md") },
      { name: "QuickBooks Online", kind: "format export", direction: "export", group: "accounting", where: `${origin}/v1/export/csv/quickbooks/bills`, what: "Your bills as a file, in the columns that QuickBooks asks for.", doc: doc("docs/connections.md#accounting-exports-format-exports") },
      { name: "Exact Online (CSV)", kind: "format export", direction: "export", group: "accounting", where: `${origin}/v1/export/csv/exact/bills`, what: "Your purchase entries and journal entries as files, in the columns of Exact's own import.", doc: doc("docs/connections.md#accounting-exports-format-exports") },
      { name: "Exact Online (API)", kind: "built, not tested live", direction: "export", group: "accounting", where: `${origin}/v1/connect/exact/start; src/erp/exact.ts (the runner)`, what: "Sends the invoices you put up for payment to your own Exact Online.", doc: doc("docs/erp.md#exact-online") },
      { name: "Xero bills (connected in Purser Cloud)", kind: "built, not tested live", direction: "export", group: "accounting", where: `${origin}/v1/connect/xero/start, ${origin}/v1/connect/xero/bills`, what: "Sends your supplier bills to Xero as drafts. Purser never approves or pays a bill there.", doc: doc("docs/integrations/owner-setup.md#16-xero") },
      { name: "Moneybird (API)", kind: "built, run once in a sandbox", direction: "export", group: "accounting", where: "src/erp/moneybird.ts (the runner); docs/moneybird.md", what: "Sends the invoices you put up for payment to Moneybird, with their PDF and payment.", doc: doc("docs/moneybird.md") },
      { name: "Business Central and Odoo (API)", kind: "built, not tested live", direction: "export", group: "accounting", where: "src/erp/businessCentral.ts, src/erp/odoo.ts (the runner)", what: "Sends your suppliers, purchase invoices and journal entries to Business Central or Odoo.", doc: doc("docs/erp.md") },
      { name: "Peppol invoices (UBL, BIS Billing 3.0)", kind: "built, not tested live", direction: "read", group: "more", where: "src/ap/peppol.ts (the payables inbox)", what: "Reads a Peppol invoice or credit note from its file and checks it like a PDF.", doc: doc("docs/integrations/peppol.md") },
      { name: "ISO 20022 pacs.008", kind: "format export", direction: "export", group: "more", where: "npm run iso20022 (src/finance/iso20022.ts)", what: "Writes one paid invoice as a standard bank message. No bank sent it: it lets your own systems read what was paid.", doc: doc("docs/connections.md#accounting-exports-format-exports") },
      { name: "Slack and Microsoft Teams messages", kind: "built, not tested live", direction: "notify", group: "more", where: `${origin}/v1/chat-hooks`, what: "Posts in your channel when a payment waits, when one is paid and when the books close. Nobody can approve there.", doc: doc("docs/connections.md#slack-and-microsoft-teams") },
      { name: "Invoices by e-mail (forwarded from Gmail or Outlook)", kind: "built, not tested live", direction: "read", group: "more", where: "<company>@<mail domain> (Settings, Company, Inbox)", what: "Reads the PDFs and e-invoices you forward from Gmail or Outlook. Unverified sender? A person checks first.", doc: doc("docs/integrations/email-forwarding.md") },
      { name: "Sign in with Google, Microsoft, GitHub and Apple", kind: "built, not tested live", direction: "read", group: "more", where: `${origin}/v1/auth/oidc`, what: "You sign in with an account you already have, to read only. Approving still takes your passkey.", doc: doc("docs/integrations/owner-setup.md#12-sign-in-with-google") },
      { name: "Approval alerts (e-mail, Slack, Teams)", kind: "built, not tested live", direction: "notify", group: "more", where: `${origin}/v1/alerts`, what: "Tells you when a payment waits: how much, to whom, why, and where to look. Nobody can approve from an alert.", doc: doc("docs/cloud.md#approval-alerts") },
      { name: "Google Workspace and Microsoft 365", kind: "built, not tested live", direction: "read", group: "more", where: "src/workplace (the runner)", what: "Brings in invoices from Gmail, Google Drive, Outlook and OneDrive, and writes a list to Google Sheets.", doc: doc("docs/integrations/workplace.md") },
      { name: "Full export", kind: "live", direction: "export", group: "more", where: `${origin}/v1/export`, what: "Everything Purser holds for your company, as files.", doc: doc("docs/connections.md") },
    ] satisfies Omit<Connection, keyof Extra>[]).map(withExtra),
    money_rule: "Money moves only on these, and only within the limits the CFO signed or after the CFO's Face ID on the exact terms. Test money only: sandboxes and a testnet.",
    money: ([
      { name: "Airwallex", kind: "sandbox", direction: "pay", group: "rails", where: "src/airwallex (the runner; /try on the demo)", what: "Pays your suppliers. Above your limit, only after your Face ID.", doc: doc("docs/airwallex.md") },
      { name: "Alta (formerly Metal)", kind: "testnet", direction: "pay", group: "rails", where: "src/metal (the runner)", what: "Keeps each agent's spending limit on a public test network. A change takes two passkeys.", doc: doc("docs/metal-award.md") },
      { name: "Visa via Airwallex Airi", kind: "sandbox", direction: "pay", group: "rails", where: "src/airi (the runner)", what: "An agent pays for one purchase with a Visa test card. Above your limit, it waits for your Face ID.", doc: doc("docs/visa-award.md") },
      { name: "Agent API on the runner (local MCP)", kind: "sandbox", direction: "pay", group: "ai", where: "npm run -s mcp (stdio, the runner)", what: "An AI agent from outside asks for a company card and pays with it. You approve each card and higher limit with Face ID.", doc: doc("docs/agent-api.md") },
    ] satisfies Omit<MoneyConnection, keyof Extra>[]).map(withExtra),
    planned: [
      { id: "quickbooks", name: "QuickBooks Online (API)", group: "accounting", what: "Sends your bills straight to QuickBooks Online. Planned, not built.", needs: "You use the file until then: download it in Purser, under Books, and import it in QuickBooks.", doc: doc("docs/integrations/quickbooks-plan.md") },
      { id: "peppol-network", name: "Peppol network (an Access Point)", group: "more", what: "Invoices that reach Purser straight from the Peppol network, not as a file you add.", needs: "You must first choose a certified Peppol provider and register with it. Purser has not built the link yet.", doc: doc("docs/integrations/peppol.md#receiving-over-peppol-the-owners-step") },
    ],
    hub: doc(HUB_DOC),
    connect_ai: `${origin}/connect-ai`,
  };
}
