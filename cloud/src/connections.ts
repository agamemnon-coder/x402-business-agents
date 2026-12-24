// Connections to other systems, read and export only (Connect any AI, part B, 13 Nov). Nothing here moves money, approves
// or writes to the books:
//   events     what a push from the runner changed, as business events for the company's signed webhook:
//              payment.paid (an invoice became paid), approval.needed (an invoice was filed for the CFO's Face ID),
//              payment.reopened (an invoice is paid no more: the bank returned it, or the line was a mistake),
//              books.closed (a year-end closing entry reached the ledger). Ids, amounts and days only; never a name.
//   chat       an event as a Slack (Block Kit) or Microsoft Teams (Adaptive Card) message: a FORMAT, for a team that
//              relays its webhook into chat itself; approval alerts (./alerts.ts) post the same formats to a Slack or
//              Teams incoming webhook an owner sets.
//   csv        supplier invoices and ledger journals as files Xero, QuickBooks Online and Exact Online import: FORMAT
//              EXPORTS, built from each product's published import columns (read 13 Nov), not live integrations.

import { isClosingKey } from "../../src/ledger/reports.js";
import type { SyncBatch } from "./sync.js";
import type { TenantDb } from "./tenant.js";

export const BUSINESS_EVENTS = ["payment.paid", "payment.reopened", "approval.needed", "books.closed"] as const;
export type BusinessEvent = { type: (typeof BUSINESS_EVENTS)[number]; data: Record<string, string> };

/** The invoices' statuses before a push, for the ids the push names (read before applySync). */
export async function statusesBefore(db: TenantDb, batch: SyncBatch): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const i of batch.invoices) {
    const r = await db.one<{ status: string; body_json: string }>("invoices", { id: i.id });
    if (r) out.set(i.id, stateOf(r.status, proposalOf(JSON.parse(r.body_json))));
  }
  return out;
}

export const proposalOf = (body: unknown): string => { const p = (body as { proposal_id?: unknown } | null)?.proposal_id; return typeof p === "string" ? p : ""; };
/** An invoice's status before a push; one that waits says for which proposal: taken back and asked again is a new wait. */
const stateOf = (status: string, proposal: string): string => (status === "waiting_cfo" && proposal ? `${status} ${proposal}` : status);
/** Whether an invoice stands as it stood. A wait whose proposal one side does not name is the same wait. */
export function sameState(was: string | undefined, status: string, proposal: string): boolean {
  if (was === undefined) return false;
  const waited = was === "waiting_cfo" || was.startsWith("waiting_cfo ");
  if (status !== "waiting_cfo" || !waited) return was === status;
  const of = was.slice("waiting_cfo ".length);
  return !of || !proposal || of === proposal;
}

/**
 * How often this invoice became paid, from its kept versions and the one now, and the proposal it was last paid under.
 * The same for whoever asks again; one higher each time a reopened invoice is paid again.
 */
async function timesPaid(db: TenantDb, id: string, now: { body_json: string; status: string }): Promise<{ count: number; proposal: string | null }> {
  const kept = await db.select<{ body_json: string }>("object_history", { kind: "invoice", id }, { order: ["version"] });
  const all = kept.map((r) => JSON.parse(r.body_json) as { status?: string; proposal_id?: string | null });
  all.push({ ...(JSON.parse(now.body_json) as { proposal_id?: string | null }), status: now.status });
  const paid = all.filter((v) => v.status === "paid");
  return { count: Math.max(1, all.filter((v, n) => v.status === "paid" && all[n - 1]?.status !== "paid").length), proposal: paid.at(-1)?.proposal_id ?? null };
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
    if (!now) continue;
    const body = JSON.parse(now.body_json) as { proposal_id?: string | null; paid_at?: string | null };
    if (sameState(before.get(i.id), now.status, proposalOf(body))) continue;
    // A backlog's first push (an invoice the cloud never held, already paid) is history, not news.
    const left = before.get(i.id) === "paid", paid = now.status === "paid" && before.has(i.id);
    const times = left || paid ? await timesPaid(db, i.id, now) : null;
    // Paid no more: what a receiver did on payment.paid may have to be undone. It reads the invoice again to know.
    if (left) events.push({ type: "payment.reopened", data: { invoice_id: i.id, amount: now.total, currency: now.currency, status: now.status, reopened_at: i.updated_at, ...(times!.proposal ? { proposal_id: times!.proposal } : {}), paid_count: String(times!.count), link: `${origin}/#/invoices`, note: "This invoice no longer counts as paid. Read it again before you act." } });
    if (paid) events.push({ type: "payment.paid", data: { invoice_id: i.id, amount: now.total, currency: now.currency, paid_at: body.paid_at ?? i.updated_at, ...(body.proposal_id ? { proposal_id: body.proposal_id } : {}), paid_count: String(times!.count), link: `${origin}/#/invoices` } });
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
  "payment.reopened": (d) => ({ title: "Payment reopened", text: `Invoice ${d.invoice_id}, ${d.currency} ${d.amount}, no longer counts as paid. Look at it in Purser before you do anything.`, button: "Open in Purser", url: d.link ?? "" }),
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

// CSV exports. RFC 4180: comma, CRLF, a field quoted when it holds a comma, quote or line break; a cell that would start
// a spreadsheet formula (= + - @ tab) is prefixed with ' (OWASP CSV injection) unless it is a plain number.
const cell = (v: string | number | null | undefined): string => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (header: string[], rows: (string | number | null | undefined)[][]) => [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
const dmy = (iso: string) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const rate = (net: string, tax: string) => (Number(net) ? ((Number(tax) / Number(net)) * 100).toFixed(0) : "0");
const cents = (c: number) => (c / 100).toFixed(2);

export const CSV_FORMATS = { xero: ["bills", "journals"], quickbooks: ["bills"], exact: ["bills", "journals"] } as const;
export type CsvFormat = keyof typeof CSV_FORMATS;

export interface Bill { id: string; vendor: string; invoice_no: string; issue_date?: string; due_date: string; currency: string; subtotal?: string; tax?: string; total: string; gl_account?: string; doc_kind?: string; status: string }

/** Supplier invoices (not credit notes, not rejected), issued between two days, oldest first. */
export async function bills(db: TenantDb, from: string | null, to: string | null): Promise<Bill[]> {
  const rows = await db.select<{ id: string; body_json: string; status: string }>("invoices", {}, { order: ["id"] });
  return rows.map((r) => ({ ...(JSON.parse(r.body_json) as Bill), id: r.id, status: r.status }))
    .filter((b) => b.doc_kind !== "credit_note" && !["rejected", "blocked"].includes(b.status))
    .filter((b) => (!from || (b.issue_date ?? "") >= from) && (!to || (b.issue_date ?? "") <= to));
}

/** One file: the header row each product documents, one row per invoice (one line each: net, VAT, account). */
export async function billsCsv(db: TenantDb, format: CsvFormat, from: string | null, to: string | null): Promise<string> {
  const all = await bills(db, from, to);
  const net = (b: Bill) => b.subtotal ?? b.total, tax = (b: Bill) => b.tax ?? "0.00";
  const what = (b: Bill) => `${b.vendor} invoice ${b.invoice_no} (Purser ${b.id})`;
  if (format === "xero") {
    // Xero, "Import bills and credit notes": one row per line, grouped by InvoiceNumber; dates DD/MM/YYYY; amounts
    // tax-exclusive here (choose "Tax exclusive" at import); TaxType holds the rate until mapped to the org's tax rate.
    return csv(["*ContactName", "*InvoiceNumber", "*InvoiceDate", "*DueDate", "Description", "*Quantity", "*UnitAmount", "*AccountCode", "*TaxType", "TaxAmount", "Currency"],
      all.map((b) => [b.vendor, b.invoice_no, dmy(b.issue_date ?? ""), dmy(b.due_date), what(b), 1, net(b), b.gl_account ?? "", `${rate(net(b), tax(b))}%`, tax(b), b.currency]));
  }
  if (format === "quickbooks") {
    // QuickBooks Online, "Import bills": the columns are mapped in its import screen; these are its required ones.
    return csv(["Bill No", "Supplier", "Bill Date", "Due Date", "Account", "Line Description", "Line Amount", "Line Tax Code", "Line Tax Amount", "Currency"],
      all.map((b) => [b.invoice_no, b.vendor, dmy(b.issue_date ?? ""), dmy(b.due_date), b.gl_account ?? "", what(b), net(b), `${rate(net(b), tax(b))}%`, tax(b), b.currency]));
  }
  // Exact Online, "Inkoopboekingen" import template, its columns verbatim; dates year-month-day (Exact's D2), decimal dot (N1).
  return csv(["Dagboek: Code", "Boekjaar", "Periode", "Boekstuknummer", "Omschrijving: Kopregel", "Factuurdatum", "Vervaldatum", "Valuta", "Wisselkoers", "Betalingsconditie: Code", "Ordernummer", "Uw ref.", "Betalingsreferentie", "Code", "Naam", "Grootboekrekening", "Omschrijving", "BTW-code", "BTW-percentage", "Bedrag", "Aantal", "BTW-bedrag", "Opmerkingen", "Project", "Van", "Naar", "1099", "Kostenplaats: Code", "Kostenplaats: Omschrijving", "Kostendrager: Code", "Kostendrager: Omschrijving"],
    all.map((b) => { const d = b.issue_date ?? b.due_date; return ["", d.slice(0, 4), String(Number(d.slice(5, 7))), "", `${b.vendor} ${b.invoice_no}`, d, b.due_date, b.currency, "", "", "", b.invoice_no, "", "", b.vendor, b.gl_account ?? "", what(b), "", rate(net(b), tax(b)), net(b), 1, tax(b), `Purser ${b.id}`, "", "", "", "", "", "", "", ""]; }));
}

/** The ledger's entries between two days as journals: Xero manual journals (debit +, credit −) or Exact memoriaal. */
export async function journalsCsv(db: TenantDb, format: "xero" | "exact", from: string | null, to: string | null): Promise<string> {
  const entries = (await db.select<{ entry_id: number; posting_date: string; description: string }>("ledger_entries", {}, { order: ["entry_id"] }))
    .filter((e) => (!from || e.posting_date >= from) && (!to || e.posting_date <= to));
  const lines = await db.select<{ entry_id: number; line_no: number; account: string; currency: string; debit_cents: number; credit_cents: number; vat_code: string | null }>("ledger_lines", {}, { order: ["entry_id", "line_no"] });
  const by = new Map<number, typeof lines>();
  for (const l of lines) (by.get(l.entry_id) ?? by.set(l.entry_id, []).get(l.entry_id)!).push(l);
  const rows: (string | number)[][] = [];
  for (const e of entries) {
    const ls = by.get(e.entry_id) ?? [];
    ls.forEach((l, i) => {
      const amount = cents(l.debit_cents - l.credit_cents);
      if (format === "xero") rows.push([i === 0 ? `${e.description} (Purser entry ${e.entry_id})` : "", i === 0 ? dmy(e.posting_date) : "", e.description, l.account, l.vat_code ?? "", amount]);
      else rows.push(["", e.posting_date.slice(0, 4), String(Number(e.posting_date.slice(5, 7))), e.entry_id, l.currency, "", e.posting_date, l.account, e.description, `Purser ${e.entry_id}`, amount, "", l.vat_code ?? "", "", "", "", "", "", "", "", "", "", ""]);
    });
  }
  // Xero, "Add, import and post manual journals": Narration and Date on a journal's first row only; debits positive.
  if (format === "xero") return csv(["*Narration", "*Date", "Description", "*AccountCode", "*TaxRate", "*Amount"], rows);
  // Exact Online, "Memoriaalboekingen" import template, its columns verbatim; one Bedrag, debit positive, credit negative.
  return csv(["Dagboek: Code", "Boekjaar", "Periode", "Boekstuknummer", "Valuta", "Wisselkoers", "Boekingsdatum", "Grootboekrekening", "Omschrijving", "Onze ref.", "Bedrag", "Aantal", "BTW-code", "BTW-percentage", "BTW-bedrag", "Opmerkingen", "Project", "Kostenplaats: Code", "Kostenplaats: Omschrijving", "Kostendrager: Code", "Kostendrager: Omschrijving", "Code", "Naam"], rows);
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
  /** The ids in GET /v1/connections/mine that say where it stands for one company; empty: nothing per company to connect. */
  company: string[];
  /** The dated run behind a live, sandbox, testnet or run-once label (a link to a file in the repository), when there is one. */
  record?: string;
}
/** A connection that moves money: only within the limits the CFO signed, or after the CFO's Face ID on the exact terms. */
export interface MoneyConnection extends Omit<Connection, "direction"> { direction: "pay" }
/** Not built yet (the hub's "planned" rows): named with what it needs, never with a stronger label. */
export interface PlannedConnection { id: string; name: string; group: ConnectionGroup; what: string; needs: string; doc: string }
type Extra = Pick<Connection, "id" | "needs" | "company" | "record">;

/**
 * Per connection, by name: its id, what a company needs to connect it, the per-company rows that say where it stands
 * (GET /v1/connections/mine, cloud/src/yourConnections.ts) and the dated run behind its label. test/connections-hub.test.ts
 * holds every catalogue entry to one of these, and every record to a file on disk.
 */
const EXTRA: Record<string, Omit<Extra, "record"> & { record?: string }> = {
  "Airwallex": { id: "airwallex", company: ["airwallex"], record: "docs/runs/2026-11-20-airwallex-soak.md", needs: "Purser must first register its app with Airwallex. Then you connect your own account. Until then, Purser pays from its own test account, with test money." },
  "Alta (formerly Metal)": { id: "alta", company: [], record: "docs/runs/2026-11-19-alta-series.md", needs: "You run Purser on your own computer, with an access address from Alta and a wallet for each agent. Test money only." },
  "Visa via Airwallex Airi": { id: "visa-airi", company: [], record: "docs/runs/2026-11-14-vic-5.md", needs: "You run Purser on your own computer, with an Airwallex test account and the test card of Airi, Airwallex's wallet." },
  "T:0 (outside ledger)": { id: "t0", company: [], record: "docs/runs/2026-11-14-t0-readback.md", needs: "You run Purser on your own computer with a key from T:0. You send the entries, then read the comparison." },
  "Agent API on the runner (local MCP)": { id: "agent-api", company: [], record: "docs/runs/2026-10-29-agent-api.md", needs: "You run Purser on your own computer, with an Airwallex test account, and name the agent." },
  "MCP server (Connect any AI)": { id: "mcp", company: ["mcp"], needs: "You make a token under Connect your AI. Then you paste Purser's address and the token in your AI app." },
  "Claude": { id: "claude", company: ["mcp"], needs: "You make a token under Connect your AI. In Claude, open Settings, Connectors, Add custom connector. Paste Purser's address, then your token." },
  "ChatGPT": { id: "chatgpt", company: [], needs: "You make a token under Connect your AI. In ChatGPT, add Purser's address and sign in with the token. Setup for each AI shows every step." },
  "Cursor": { id: "cursor", company: [], needs: "You make a token under Connect your AI. Then press Add to Cursor under Setup for each AI, and sign in with the token." },
  "VS Code": { id: "vscode", company: [], needs: "You make a token under Connect your AI. Then press Add to VS Code under Setup for each AI, and sign in with the token." },
  "Gemini CLI": { id: "gemini", company: [], needs: "You make a token under Connect your AI. Then copy the Gemini line from Setup for each AI, put your token in it and run it." },
  "Windsurf": { id: "windsurf", company: [], needs: "You make a token under Connect your AI. Then copy the Windsurf settings from Setup for each AI and put your token in them." },
  "Microsoft Copilot (Copilot Studio)": { id: "ms-copilot", company: [], needs: "You make a token under Connect your AI. In Copilot Studio, add Purser as a tool and sign in with the token." },
  "GitHub Copilot (cloud agent and CLI)": { id: "gh-copilot", company: [], needs: "You make a token under Connect your AI. Your developer adds it to GitHub, with the settings from Setup for each AI." },
  "Mistral Le Chat": { id: "lechat", company: [], needs: "You make a token under Connect your AI. Your Le Chat administrator adds Purser's address as a connector and signs in with the token." },
  "Airwallex sandbox, read only (Code Mode MCP)": { id: "awx-codemode", company: [], needs: "You make a token under Connect your AI. Then paste the token and the Airwallex address shown there in your AI app." },
  "Read API (REST) and its OpenAPI": { id: "rest", company: ["api_keys"], needs: "You make a key that may only read, under Settings, API keys. A developer connects the software with the guide." },
  "Webhooks": { id: "webhook", company: ["webhook"], needs: "You enter a web address; your developer checks each message with a secret." },
  "TypeScript and Python SDKs": { id: "sdks", company: ["api_keys"], needs: "You make a key under Settings, API keys. Your developer adds the code to your software." },
  "A2A Agent Card": { id: "a2a", company: [], needs: "You do nothing: Purser publishes the card." },
  "Zapier and Make (HTTP modules)": { id: "zapier-make", company: ["api_keys", "webhook"], needs: "You make a key that may read and propose, under Settings, API keys. Then you follow the recipe in the guide." },
  "n8n node": { id: "n8n", company: ["api_keys"], needs: "You install the Purser block in n8n, under Settings, Community Nodes. Then you give it a key that may read and propose." },
  "Xero": { id: "xero-csv", company: [], needs: "You download a file in Purser, under Books, and import it in Xero. The first time, check the VAT codes." },
  "Xero (API)": { id: "xero-runner", company: [], needs: "You register your own app with Xero and run Purser on your own computer. The guide has each step." },
  "QuickBooks Online": { id: "quickbooks-csv", company: [], needs: "You download a file in Purser, under Books, and import it in QuickBooks. The first time, check the VAT codes." },
  "Exact Online (CSV)": { id: "exact-csv", company: [], needs: "You download a file in Purser, under Books, and import it in Exact. The first time, check the VAT codes." },
  "Exact Online (API)": { id: "exact", company: ["exact"], needs: "Purser must first register its app with Exact. Then you press Connect Exact Online, sign in and allow it, and run Purser on your own computer." },
  "Xero bills (connected in Purser Cloud)": { id: "xero", company: ["xero"], needs: "Purser must first register its app with Xero. Then you press Connect Xero, pick your organisation, send the bills and check them there." },
  "QuickBooks Online (API)": { id: "quickbooks", company: ["quickbooks"], needs: "Purser must first register its app with Intuit, the maker of QuickBooks. Then you press Connect QuickBooks and sign in." },
  "Moneybird (API)": { id: "moneybird", company: ["moneybird"], record: "docs/runs/2026-11-12-moneybird-sandbox.md", needs: "You make a key in Moneybird and run Purser on your own computer. Connecting without a key comes once Purser registers its app with Moneybird." },
  "Business Central and Odoo (API)": { id: "bc-odoo", company: [], needs: "You run Purser on your own computer, with access to your system. First you do a trial run: it shows what would be sent and sends nothing." },
  "Peppol invoices (UBL, BIS Billing 3.0)": { id: "peppol-ubl", company: [], needs: "You add the file to your inbox in Purser, as you add a PDF. Purser has never received one over the Peppol network." },
  "ISO 20022 pacs.008": { id: "iso20022", company: [], needs: "You run Purser on your own computer and give the command from the guide." },
  "Slack and Microsoft Teams messages": { id: "slack-teams", company: ["slack", "teams"], needs: "You make a webhook in Slack or Teams and paste it in Purser." },
  "Invoices by e-mail (forwarded from Gmail or Outlook)": { id: "inbox", company: ["inbox"], needs: "Purser must first record your signed agreement. Then you copy your own address in Settings and make a forwarding rule." },
  "Sign in with Google, Microsoft, GitHub and Apple": { id: "sign-in", company: ["sign_in_google", "sign_in_microsoft", "sign_in_apple"], needs: "Purser must first register with Google, Microsoft, GitHub and Apple. Then each person links their own account in Settings, with their passkey." },
  "Approval alerts (e-mail, Slack, Teams)": { id: "alerts", company: ["alerts"], needs: "You choose who hears it. For e-mail, Purser must first set up its e-mail service." },
  "Google Workspace and Microsoft 365": { id: "workplace", company: [], needs: "You register your own app with Google or Microsoft and run Purser on your own computer. The guide has each step." },
  "Bank statement file": { id: "bank-statements", company: [], needs: "You download the statement at your bank. Then you open the bill in Purser and choose Add your bank statement." },
  "Calendar": { id: "calendar-link", company: ["feed_links"], needs: "You make a calendar link in Purser, with your passkey. In your calendar, choose to add one from a web address and paste the link." },
  "Google Sheets and Excel": { id: "sheet-link", company: ["feed_links"], needs: "You make a spreadsheet link in Purser, with your passkey. Then you paste it into an empty cell. For Excel, see the guide." },
  "Power Automate": { id: "power-automate", company: ["api_keys"], needs: "You import Purser's file as a custom connector. Then you fill in your Purser address. Then you type your key as the guide shows." },
  "Bills from Dropbox": { id: "bills-dropbox", company: ["bill_sources"], needs: "Purser must first register its app with Dropbox. Then you sign in to Dropbox. After that, put your bills in Purser's folder." },
  "Bills from Google Drive": { id: "bills-google-drive", company: ["bill_sources"], needs: "Purser must first register its app with Google. Then you sign in to Google. After that, you choose the folder." },
  "Bills from OneDrive and SharePoint": { id: "bills-microsoft", company: ["bill_sources"], needs: "Purser must first register its app with Microsoft. Then you sign in to Microsoft. After that, you choose the folder." },
  "Bills from Gmail and Outlook": { id: "bills-mailbox", company: ["bill_sources"], needs: "Purser must first register its app with Google or Microsoft. Then you sign in and choose the folder or label." },
  "Google Chat messages": { id: "google-chat", company: ["googlechat"], needs: "You make a webhook in your Google Chat space. Then you paste it in Purser." },
  "Discord messages": { id: "discord", company: ["discord"], needs: "You make a webhook in your Discord channel. Then you paste it in Purser." },
  "Telegram messages": { id: "telegram", company: ["telegram"], needs: "You make your own bot in Telegram. Then you add it to your group. Then you enter its token and the group's number in Purser." },
  "Notices on your phone": { id: "phone-notices", company: [], needs: "Purser must first switch this on. Then you tap Turn on, on your phone. On iPhone, first add Purser to the Home Screen." },
  "Full export": { id: "export", company: [], needs: "You download it as an owner, under Settings, Your data." },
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
    rule: "Every connection reads, notifies or exports. None moves money, approves a payment, changes a limit or writes to Purser's books; an accounting system receives drafts or entries a person there checks. Every payment needs the CFO's Face ID in Purser Cloud.",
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
      { name: "Webhooks", kind: "live", direction: "notify", group: "api", where: `${origin}/v1/webhook`, what: "Purser tells your software when a payment waits or is paid, and sends its alerts.", doc: doc("docs/connections.md#webhooks") },
      { name: "TypeScript and Python SDKs", kind: "built, not tested live", direction: "read", group: "api", where: "sdk/typescript, sdk/python", what: "Ready-made code in TypeScript and Python that reads your data and proposes payments. It cannot approve.", doc: doc("docs/integrations/README.md#typescript-sdk") },
      { name: "A2A Agent Card", kind: "built, not tested live", direction: "read", group: "api", where: `${origin}/.well-known/agent.json`, what: "A public card that tells other AI agents what Purser can read and propose.", doc: doc("docs/integrations/README.md#a2a-agent-card") },
      { name: "Zapier and Make (HTTP modules)", kind: "built, not tested live", direction: "read", group: "no-code", where: "docs/integrations/no-code.md", what: "Recipes that let Zapier or Make read your invoices and propose payments. They can never approve.", doc: doc("docs/integrations/no-code.md") },
      { name: "n8n node", kind: "built, not tested live", direction: "read", group: "no-code", where: "integrations/n8n", what: "A ready-made block for n8n that reads your invoices and proposes payments. It cannot approve.", doc: doc("integrations/n8n/README.md") },
      { name: "Xero", kind: "format export", direction: "export", group: "accounting", where: `${origin}/v1/export/csv/xero/bills`, what: "Your bills and journal entries as files, in the columns that Xero imports.", doc: doc("docs/connections.md#accounting-exports-format-exports") },
      { name: "Xero (API)", kind: "built, not tested live", direction: "export", group: "accounting", where: "src/workplace/xero.ts (the runner)", what: "Sends your suppliers and journal entries to Xero. The entries arrive as drafts, for your accountant to check.", doc: doc("docs/integrations/workplace.md") },
      { name: "QuickBooks Online", kind: "format export", direction: "export", group: "accounting", where: `${origin}/v1/export/csv/quickbooks/bills`, what: "Your bills as a file, in the columns that QuickBooks asks for.", doc: doc("docs/connections.md#accounting-exports-format-exports") },
      { name: "Exact Online (CSV)", kind: "format export", direction: "export", group: "accounting", where: `${origin}/v1/export/csv/exact/bills`, what: "Your purchase entries and journal entries as files, in the columns of Exact's own import.", doc: doc("docs/connections.md#accounting-exports-format-exports") },
      { name: "Exact Online (API)", kind: "built, not tested live", direction: "export", group: "accounting", where: `${origin}/v1/connect/exact/start; src/erp/exact.ts (the runner)`, what: "Sends your purchase invoices and journal entries to your own Exact Online.", doc: doc("docs/erp.md#exact-online") },
      { name: "Xero bills (connected in Purser Cloud)", kind: "built, not tested live", direction: "export", group: "accounting", where: `${origin}/v1/connect/xero/start, ${origin}/v1/connect/xero/bills`, what: "Sends your supplier bills to Xero as drafts. Purser never approves or pays a bill there.", doc: doc("docs/integrations/owner-setup.md#16-xero") },
      { name: "QuickBooks Online (API)", kind: "built, not tested live", direction: "export", group: "accounting", where: `${origin}/v1/connect/quickbooks/start`, what: "Links your QuickBooks Online to Purser. Sending bills is planned; until then you download the file.", doc: doc("docs/integrations/quickbooks-plan.md") },
      { name: "Moneybird (API)", kind: "built, run once in a sandbox", direction: "export", group: "accounting", where: "src/erp/moneybird.ts (the runner); docs/moneybird.md", what: "Sends your purchase invoices and journal entries to Moneybird, with the PDF.", doc: doc("docs/moneybird.md") },
      { name: "Business Central and Odoo (API)", kind: "built, not tested live", direction: "export", group: "accounting", where: "src/erp/businessCentral.ts, src/erp/odoo.ts (the runner)", what: "Sends your suppliers, purchase invoices and journal entries to Business Central or Odoo.", doc: doc("docs/erp.md") },
      { name: "Peppol invoices (UBL, BIS Billing 3.0)", kind: "built, not tested live", direction: "read", group: "more", where: "src/ap/peppol.ts (the payables inbox)", what: "Reads a Peppol invoice or credit note from its file and checks it like a PDF.", doc: doc("docs/integrations/peppol.md") },
      { name: "ISO 20022 pacs.008", kind: "format export", direction: "export", group: "more", where: "npm run iso20022 (src/finance/iso20022.ts)", what: "Writes one paid invoice as a standard bank message. No bank sent it: it lets your own systems read what was paid.", doc: doc("docs/connections.md#accounting-exports-format-exports") },
      { name: "Slack and Microsoft Teams messages", kind: "built, not tested live", direction: "notify", group: "more", where: `${origin}/v1/chat-hooks`, what: "Posts in your channel when a payment waits or is paid. Nobody can approve there.", doc: doc("docs/connections.md#slack-and-microsoft-teams") },
      { name: "Invoices by e-mail (forwarded from Gmail or Outlook)", kind: "built, not tested live", direction: "read", group: "more", where: "<company>@<mail domain> (Settings, Company, Inbox)", what: "Reads the invoices you forward from Gmail or Outlook. If the sender can't be verified, a person checks first.", doc: doc("docs/integrations/email-forwarding.md") },
      { name: "Sign in with Google, Microsoft, GitHub and Apple", kind: "built, not tested live", direction: "read", group: "more", where: `${origin}/v1/auth/oidc`, what: "You sign in with an account you already have, to read only. Approving still takes your passkey.", doc: doc("docs/integrations/owner-setup.md#12-sign-in-with-google") },
      { name: "Approval alerts (e-mail, Slack, Teams)", kind: "built, not tested live", direction: "notify", group: "more", where: `${origin}/v1/alerts`, what: "Tells you when a payment waits: how much, to whom and why. Nobody can approve from an alert.", doc: doc("docs/cloud.md#approval-alerts") },
      { name: "Google Workspace and Microsoft 365", kind: "built, not tested live", direction: "read", group: "more", where: "src/workplace (the runner)", what: "Brings in invoices from Gmail, Google Drive, Outlook and OneDrive, and writes a list to Google Sheets.", doc: doc("docs/integrations/workplace.md") },
      { name: "Bank statement file", kind: "built, not tested live", direction: "read", group: "more", where: `${origin}/v1/engine/bank-statements`, what: "Reads the statement file of your bank and shows which bills your bank paid. No money moves.", doc: doc("docs/integrations/bank-statements.md") },
      { name: "Calendar", kind: "built, not tested live", direction: "read", group: "more", where: `${origin}/v1/feeds`, what: "Your own calendar shows which bills are due, without account numbers.", doc: doc("docs/integrations/feeds.md") },
      { name: "Google Sheets and Excel", kind: "built, not tested live", direction: "export", group: "more", where: `${origin}/v1/feeds`, what: "Your invoice list in a spreadsheet, to read only. Whoever opens the sheet sees the link.", doc: doc("docs/integrations/feeds.md") },
      { name: "Power Automate", kind: "built, not tested live", direction: "read", group: "no-code", where: "openapi/purser.connector.swagger.json", what: "Lets your Power Automate flows read invoices and propose payments. A flow can never approve.", doc: doc("docs/integrations/no-code.md") },
      { name: "Bills from Dropbox", kind: "built, not tested live", direction: "read", group: "more", where: `${origin}/v1/sources`, what: "Takes in the new bills from one Dropbox folder. Purser only reads, and cannot see your other files.", doc: doc("docs/integrations/bills-from-folders.md") },
      { name: "Bills from Google Drive", kind: "built, not tested live", direction: "read", group: "more", where: `${origin}/v1/sources`, what: "Takes in the new bills from one Drive folder. Google's permission covers more, but Purser reads that folder only.", doc: doc("docs/integrations/bills-from-folders.md") },
      { name: "Bills from OneDrive and SharePoint", kind: "built, not tested live", direction: "read", group: "more", where: `${origin}/v1/sources`, what: "Takes in the new bills from one folder. Purser only reads. For SharePoint, your administrator gives access to the site.", doc: doc("docs/integrations/bills-from-folders.md") },
      { name: "Bills from Gmail and Outlook", kind: "built, not tested live", direction: "read", group: "more", where: `${origin}/v1/sources`, what: "Takes in new bills from one mail folder or label. A person checks each one first. Forwarding is simpler.", doc: doc("docs/integrations/bills-from-folders.md") },
      { name: "Google Chat messages", kind: "built, not tested live", direction: "notify", group: "more", where: `${origin}/v1/chat-hooks`, what: "Tells your space that a payment waits or is paid. Nobody can approve there.", doc: doc("docs/integrations/messages.md") },
      { name: "Discord messages", kind: "built, not tested live", direction: "notify", group: "more", where: `${origin}/v1/chat-hooks`, what: "Tells your channel that a payment waits or is paid. Nobody can approve there.", doc: doc("docs/integrations/messages.md") },
      { name: "Telegram messages", kind: "built, not tested live", direction: "notify", group: "more", where: `${origin}/v1/chat-hooks`, what: "Tells your private group that a payment waits or is paid. Nobody can approve there.", doc: doc("docs/integrations/messages.md") },
      { name: "Notices on your phone", kind: "built, not tested live", direction: "notify", group: "more", where: `${origin}/v1/alerts`, what: "Your phone says that a payment waits, without a name or an amount. You sign in Purser.", doc: doc("docs/integrations/messages.md") },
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
      { id: "peppol-network", name: "Peppol network (an Access Point)", group: "more", what: "Invoices that reach Purser straight from the Peppol network, not as a file you add.", needs: "You must first choose a certified Peppol provider and register with it. Purser has not built the link yet.", doc: doc("docs/integrations/peppol.md#receiving-over-peppol-the-owners-step") },
    ],
    hub: doc(HUB_DOC),
    connect_ai: `${origin}/connect-ai`,
  };
}
