// /connections and Home's "Connects to" (22 Dec 2026, the owner: "and all the connections"): every connection Purser has,
// each with how far it really is. One source: Purser Cloud's own list (cloud/src/connections.ts), which the hub
// (docs/integrations/README.md) and the console's Connections already use. This file only sorts it into groups and says
// each state in plain words; it holds no state of its own (test/site-connections.test.ts compares every one). A connection
// without a group, or a group's id that is no connection, stops the build. The bank file is not in that list (it connects to
// nothing: a company uploads it itself), so its state is read from its own guide. Names in use, no endorsement implied.
import { readFileSync } from "node:fs";
import { connectionsCatalogue, HUB_DOC, REPO_BLOB, type ConnectionKind, type ConnectionsCatalogue } from "../../cloud/src/connections.js";
import { CONNECTION_PRODUCTS } from "../../cloud/src/connectionProducts.js";
import { SEED_BATCHES } from "../../cloud/src/guest/seed.gen.js";
import { T0_ZERO_CSS, t0Name } from "../ui/railScenes.js";
import { threadHtml } from "../ui/thread.js";
import { t0Rail } from "./railFacts.js";
import { esc, page } from "./ui.js";

type State = ConnectionKind | "planned";
/** Each state in the reader's words. "Live" is said only of what runs on this site today, on test data. */
export const STATE_WORDS: Record<State, string> = {
  sandbox: "ran live in a sandbox", testnet: "ran live on a test network", live: "live, with test data", "built, run once in a sandbox": "ran once in a sandbox",
  "built, not tested live": "built, not tried live yet", "format export": "file export", planned: "planned",
};
const ORDER = Object.keys(STATE_WORDS) as State[];
const first = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Who stands where, a small firm's own things first. The states come from the catalogue. */
export const CONNECT_GROUPS: readonly { id: string; title: string; line: string; ids: readonly string[] }[] = [
  { id: "books", title: "Your books", line: "Purser hands over each booked bill. Someone on your side checks it there.", ids: ["moneybird", "exact-csv", "exact", "xero-csv", "xero", "xero-runner", "quickbooks-csv", "quickbooks", "bc-odoo", "t0"] },
  { id: "bank", title: "Your own bank", line: "You keep your bank. No bank has taken a file from Purser yet.", ids: ["bank-file"] },
  { id: "money", title: "Payments", line: "Each payment stays inside the limits you set.", ids: ["airwallex", "visa-airi", "alta", "agent-api"] },
  { id: "ai", title: "Your own AI", line: "Ask the assistant you already use. It can never approve or pay.", ids: ["claude", "chatgpt", "mcp", "ms-copilot", "lechat", "gemini", "gh-copilot", "cursor", "vscode", "windsurf", "a2a", "awx-codemode"] },
  { id: "chat", title: "Mail and chat", line: "Invoices come in, alerts go out. Nothing is approved from a chat.", ids: ["inbox", "alerts", "slack-teams", "workplace", "peppol-ubl", "peppol-network", "sign-in"] },
  { id: "developers", title: "Developers", line: "Build on Purser, or take your data out. No method approves a payment.", ids: ["webhook", "rest", "export", "iso20022", "sdks", "zapier-make", "n8n"] },
];
/** What stands in a group's closed fold: apps never tried, and everything for developers. */
const FOLDED: Readonly<Record<string, readonly string[]>> = { ai: ["ms-copilot", "lechat", "gemini", "gh-copilot", "cursor", "vscode", "windsurf", "a2a", "awx-codemode"], developers: ["webhook", "rest", "export", "iso20022", "sdks", "zapier-make", "n8n"] };

/** Each product in the words of the owner or bookkeeper who looks for it: its name, and what they get. The catalogue's own text is in the row's fold. */
const PLAIN: Readonly<Record<string, { name: string; line: string }>> = {
  moneybird: { name: "Moneybird", line: "Purser puts your booked bills into Moneybird." },
  exact: { name: "Exact Online", line: "Download your booked bills for Exact, or let Purser send them there." },
  xero: { name: "Xero", line: "Download your booked bills for Xero, or send them there as drafts." },
  quickbooks: { name: "QuickBooks Online", line: "Download your booked bills in the columns QuickBooks asks for." },
  "bc-odoo": { name: "Business Central and Odoo", line: "Purser puts your booked bills into your business software." },
  t0: { name: "T:0", line: "A second ledger next to Purser's, so you can compare the two." },
  "bank-file": { name: "SEPA payment file", line: "You sign a payment, Purser writes the file, you upload it at your bank." },
  airwallex: { name: "Airwallex", line: "Pays your invoices. Above your limit, only after your Face ID." },
  "visa-airi": { name: "Visa, through Airwallex", line: "An agent gets a card for one purchase. Above your limit, you approve first." },
  alta: { name: "Alta (formerly Metal)", line: "An agent's spending limit, kept outside Purser and out of the agent's reach." },
  "agent-api": { name: "An outside agent with a card", line: "An agent you allow asks for a card. You approve each one with Face ID." },
  claude: { name: "Claude", line: "Ask Claude what is waiting, what you spent, or for a report." },
  chatgpt: { name: "ChatGPT", line: "Ask ChatGPT the same questions about your books." },
  mcp: { name: "Any AI that speaks MCP", line: "One address where your AI can read your books, if you allow it." },
  "ms-copilot": { name: "Microsoft Copilot", line: "Ask about your books from Microsoft 365 or Teams." },
  lechat: { name: "Mistral Le Chat", line: "Ask about your books in Le Chat." },
  gemini: { name: "Gemini", line: "Ask about your books in Google's Gemini on the command line." },
  "gh-copilot": { name: "GitHub Copilot", line: "Read your books while you work on code in GitHub." },
  cursor: { name: "Cursor", line: "Read your books from the Cursor code editor." },
  vscode: { name: "VS Code", line: "Read your books from the VS Code editor." },
  windsurf: { name: "Windsurf", line: "Read your books from the Windsurf code editor." },
  a2a: { name: "A2A", line: "A public card that tells other agents what Purser can do." },
  "awx-codemode": { name: "Airwallex test account, read only", line: "Your AI looks up balances and transfers, and can change nothing." },
  inbox: { name: "Invoices by e-mail", line: "Forward your supplier invoices, and Purser reads them." },
  alerts: { name: "Alerts by e-mail", line: "A message when a payment waits for your Face ID." },
  "slack-teams": { name: "Slack and Microsoft Teams", line: "A message when something is paid, waits for you, or the month closes." },
  workplace: { name: "Google Workspace and Microsoft 365", line: "Purser picks up invoices from your mail and your files." },
  peppol: { name: "Peppol invoices", line: "Add a Peppol invoice file, and Purser checks it like a PDF." },
  "sign-in": { name: "Your Google, Microsoft, GitHub or Apple account", line: "Sign in with it to read. Approving still takes your passkey." },
  webhook: { name: "Webhooks", line: "Your software gets a signed message when something happens." },
  rest: { name: "Read API", line: "Your software reads invoices, payments and the ledger." },
  export: { name: "Full export", line: "Everything Purser holds for your company, for the owner to download." },
  iso20022: { name: "ISO 20022", line: "A paid invoice as a standard bank message." },
  sdks: { name: "SDKs", line: "Ready-made code for TypeScript and Python." },
  "zapier-make": { name: "Zapier and Make", line: "Recipes to link Purser to your other apps." },
  n8n: { name: "n8n", line: "A ready-made block for your n8n flows." },
};
/** A state that stands alone in a row: clear without a key. */
const ROW_WORDS: Record<State, string> = {
  live: "Works today, with test data.", sandbox: "Ran live in WHOSE test system.", testnet: "Ran live on a public test network.", "built, run once in a sandbox": "Ran once in WHOSE test system.",
  "built, not tested live": "Built, not tried live yet.", "format export": "Writes a file. No live link.", planned: "Planned, not built.",
};
/** Whose test system it was: Visa's card and the outside agent's ran in Airwallex's, not in Visa's. */
const WHOSE: Readonly<Record<string, string>> = { airwallex: "Airwallex's", "visa-airi": "Airwallex's", "agent-api": "Airwallex's", t0: "T:0's", moneybird: "Moneybird's" };
const NUMBER = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** What a part is called where a product has more than one. */
const PART: Readonly<Record<string, string>> = { "peppol-ubl": "Reading a file", "peppol-network": "Receiving from the network" };

export interface SiteConnection { id: string; name: string; kind: State; state: string; what: string; needs: string; guide: string; record: { href: string; day: string } | null }
const day = (path: string) => { const d = /(\d{4}-\d{2}-\d{2})/.exec(path)?.[1]; return d ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`)) : ""; };

export const BANK_FILE_DOC = "docs/integrations/bank-file.md";
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
/** The bank file, with the state its guide states in its first lines; null when the guide states none. */
export function bankFile(guide = read(BANK_FILE_DOC)): SiteConnection | null {
  const kind = /\*\*Label: (?:format export, )?(built, not tested live)\.\*\*/.exec(guide)?.[1] as ConnectionKind | undefined;
  return kind ? { id: "bank-file", name: "SEPA payment file", kind, state: STATE_WORDS[kind], what: "Writes one payment that you signed as a file for your bank. One payment never gives two files.", needs: "You run Purser on your own computer and upload the file at your bank. No bank has taken one yet.", guide: `${REPO_BLOB}${BANK_FILE_DOC}`, record: null } : null;
}

/** What the Moneybird run read back, only while its record has no difference. */
export function moneybirdRun(rec = JSON.parse(read("docs/runs/2026-11-12-moneybird-sandbox.json")) as { reconciliation: { documents: number; differences: number } }): { documents: number; day: string } | null {
  return rec.reconciliation.differences === 0 && rec.reconciliation.documents > 0 ? { documents: rec.reconciliation.documents, day: day("2026-11-12") } : null;
}

/** One question to one's own AI, and what the demo company's records answer (cloud/src/guest/seed.gen.ts; Purser Cloud's own tool answers the same). */
export const AI_EXAMPLE = "What is waiting for me?";
const DEMO_RECORD = "cloud/src/guest/seed.gen.ts";
export function demoAnswer(): { vendor: string; amount: string }[] {
  const all = (SEED_BATCHES as { invoices?: { vendor: string; currency: string; total: string; status: string }[] }[]).flatMap((b) => b.invoices ?? []);
  return all.filter((i) => i.status === "waiting_cfo").map((i) => ({ vendor: i.vendor, amount: `${i.currency} ${Number(i.total).toLocaleString("en-GB", { minimumFractionDigits: 2 })}` }));
}
const amt = (s: string) => `<span class="amt">${esc(s)}</span>`;
const exampleHtml = (waiting = demoAnswer()) => `<figure class="cx-ask" data-rec="${DEMO_RECORD}"><p class="q">${esc(AI_EXAMPLE)}</p><p>${waiting.length === 1 ? "One payment" : `${waiting.length || "No"} payments`}${waiting.map((w, i) => `${i ? "; " : ": "}${amt(w.amount)} to ${esc(w.vendor)}`).join("")}.${waiting.length === 1 ? " It needs your Face ID." : waiting.length ? " They need your Face ID." : ""}</p><figcaption>Demo company, made-up data.</figcaption></figure>`;

export function connectGroups(cat: ConnectionsCatalogue = connectionsCatalogue("")): { id: string; title: string; line: string; items: SiteConnection[] }[] {
  const all = new Map<string, SiteConnection>([...cat.money, ...cat.connections, ...cat.planned.map((p) => ({ ...p, kind: "planned" as const, record: undefined }))]
    .map((c) => [c.id, { id: c.id, name: c.name, kind: c.kind, state: STATE_WORDS[c.kind], what: c.what, needs: c.needs, guide: c.doc, record: c.record ? { href: c.record, day: day(c.record) } : null }]));
  const bank = bankFile(); if (bank) all.set(bank.id, bank);
  const placed = CONNECT_GROUPS.flatMap((g) => g.ids).filter((id) => bank || id !== "bank-file"), lost = [...all.keys()].filter((id) => !placed.includes(id)), unknown = placed.filter((id) => !all.has(id));
  if (lost.length || unknown.length || new Set(placed).size !== placed.length) throw new Error(`connections: no group for ${lost.join(", ") || "none"}; no connection named ${unknown.join(", ") || "none"} (src/redesign/connectionsPage.ts)`);
  return CONNECT_GROUPS.map((g) => ({ id: g.id, title: g.title, line: g.line, items: g.ids.flatMap((id) => all.get(id) ?? []) }));
}

export interface ConnectionRow { id: string; name: string; line: string; parts: SiteConnection[] }
/** The page's rows: a product once, with all its entries of the catalogue. In sight, or in the group's closed fold. */
export function connectRows(groups = connectGroups()): { id: string; title: string; line: string; rows: ConnectionRow[]; more: ConnectionRow[] }[] {
  return groups.map((g) => {
    const rows: ConnectionRow[] = [];
    for (const c of g.items) {
      const id = CONNECTION_PRODUCTS.find((p) => p.ids.includes(c.id))?.id ?? c.id, had = rows.find((r) => r.id === id), plain = PLAIN[id];
      if (!plain) throw new Error(`connections: no plain words for ${id} (src/redesign/connectionsPage.ts)`);
      if (had) had.parts.push(c); else rows.push({ id, ...plain, parts: [c] });
    }
    const folded = FOLDED[g.id] ?? [];
    return { id: g.id, title: g.title, line: g.line, rows: rows.filter((r) => !folded.includes(r.id)), more: rows.filter((r) => folded.includes(r.id)) };
  });
}
/** How far a product is: the state of each of its parts, the weakest one too, and what a link can't do yet. */
export function rowStatus(r: ConnectionRow): string {
  if (r.parts.length === 1) return ROW_WORDS[r.parts[0]!.kind].replace("WHOSE", WHOSE[r.id] ?? "a");
  const says = (c: SiteConnection) => (c.kind === "format export" ? "File download works." : c.kind === "built, not tested live" ? `${PART[c.id] ?? "Live link"} ${STATE_WORDS[c.kind]}.` : `${PART[c.id] ?? "Live link"}: ${STATE_WORDS[c.kind]}.`);
  return [...new Set([...r.parts.map(says), ...(r.parts.some((c) => /Sending bills is planned/.test(c.what)) ? ["It can't send bills yet."] : [])])].join(" ");
}

export const NO_ENDORSEMENT = "Names belong to their owners. No endorsement implied.";

/** Home's four sheets: the few names a CFO knows, and one line on what they get. Their states come from the list above, in one line under it. */
export const HOME_GROUPS: readonly { id: string; line: string; ids: readonly string[] }[] = [
  { id: "money", line: "Every payment stays inside your limits.", ids: ["airwallex", "alta", "visa-airi"] },
  { id: "books", line: "Purser hands over each booked bill.", ids: ["moneybird", "exact", "xero"] },
  { id: "bank", line: "You sign, Purser writes the file, you upload it.", ids: ["bank-file"] },
  { id: "ai", line: "It answers your questions. It can never approve or pay.", ids: ["claude", "chatgpt", "mcp"] },
];
const short = (c: SiteConnection) => ({ mcp: "MCP", a2a: "A2A", rest: "API", "visa-airi": "Visa cards", "bank-file": "SEPA file" })[c.id] ?? c.name.replace(/ \([^)]*\)$/, "").replace(/ bills(?: \(.*)?$/, "");
const listed = (names: string[], last = "and") => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${last} ${names.at(-1)}`);
/** On a sheet the protocol says what it is for. */
const onSheet = (c: SiteConnection) => (c.id === "mcp" ? "Any AI with MCP" : short(c));
/** How far a group is, in one line: each state with its names; the state most of them have comes last, as the rest. */
export function statusLine(items: readonly SiteConnection[], name: (c: SiteConnection) => string = short): string {
  const by = ORDER.map((s) => items.filter((c) => c.kind === s)).filter((l) => l.length).sort((x, y) => Number(x[0]!.kind === "built, not tested live") - Number(y[0]!.kind === "built, not tested live"));
  const says = (l: SiteConnection[]) => { const k = l[0]!.kind, many = l.length > 1; return k === "format export" ? (many ? "write a file" : "writes a file") : `${/^ran/.test(STATE_WORDS[k]) ? "" : many ? "are " : "is "}${STATE_WORDS[k]}`; };
  if (by.length === 1) return `${first(STATE_WORDS[by[0]![0]!.kind])}.`;
  return by.map((l, i) => (i === by.length - 1 && l.length > 1 ? `The rest ${says([l[0]!])}.` : `${listed(l.map(name))} ${says(l)}.`)).join(" ");
}

/** Home's compact part: four sheets on the thread that runs through the page, each with its names and how far they are. All the rest is on /connections. */
export function connectsHtml(groups = connectGroups()): string {
  const all = new Map(groups.flatMap((g) => g.items.map((c) => [c.id, c] as const)));
  const sheet = (h: (typeof HOME_GROUPS)[number]) => { const items = h.ids.flatMap((id) => all.get(id) ?? []); return items.length ? `<li data-conn="${esc(h.ids.join(" "))}"><h3>${esc(groups.find((g) => g.id === h.id)!.title)}</h3><p class="cx-n">${items.map((c) => `<b>${esc(onSheet(c))}</b>`).join('<span class="cx-sr">, </span>')}</p><p>${esc(h.line)}</p><p class="cx-how">${esc(statusLine(items))}</p></li>` : ""; };
  return `<section class="part" id="connects" aria-labelledby="h-connects"><div class="wrap cx-top"><h2 id="h-connects">It connects to what you already have.</h2><a class="btn" href="/connections">All connections</a></div>
<div class="cx-band"><ul class="wrap cx-s">${HOME_GROUPS.map(sheet).join("")}</ul>${threadHtml("th-across")}</div></section>`;
}
const ASK_CSS = `.cx-ask .amt { white-space: nowrap; } .cx-ask { margin: 26px 0 30px; padding: 22px 0 20px; border: solid var(--line); border-width: 1px 0; } .cx-ask .q { font-weight: 640; font-size: 23px; line-height: 1.3; letter-spacing: -.02em; text-wrap: balance; color: var(--text); margin: 0 0 10px; } .cx-ask p { margin: 0 0 10px; color: var(--text); } .cx-ask figcaption { font-size: 16px; color: var(--muted); }`;
export const CONNECTS_CSS = `
.cx-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.cx-top { display: flex; align-items: flex-end; justify-content: space-between; gap: 24px 60px; } .cx-top .btn { flex: none; margin-bottom: 4px; }
/* The sheets hang on the thread: one wave from one edge of the window to the other, printed across all four. */
.cx-band { position: relative; margin-top: 64px; } .cx-band .th { position: absolute; top: 96px; height: 120px; }
.cx-s { list-style: none; margin-top: 0; margin-bottom: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 22px; }
.cx-s li { display: flex; flex-direction: column; min-height: 440px; box-sizing: border-box; padding: 26px 24px 24px; background: #fff; border: 1px solid var(--line); border-radius: 12px; color: #0b1c2c; text-wrap: pretty; box-shadow: 0 22px 36px -22px rgb(9 40 52 / .28); }
/* Paper is pale by night too, as on the desk. */ :root[data-theme="dark"] .cx-s li { background: #dfe9ed; box-shadow: none; } @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .cx-s li { background: #dfe9ed; box-shadow: none; } }
.cx-s li:nth-child(1) { transform: rotate(-1.6deg); } .cx-s li:nth-child(2) { transform: translateY(20px) rotate(1.1deg); } .cx-s li:nth-child(3) { transform: translateY(-6px) rotate(-.8deg); } .cx-s li:nth-child(4) { transform: translateY(14px) rotate(1.7deg); }
.cx-s h3 { font-size: 21px; } .cx-s p { margin: 10px 0 0; line-height: 1.4; } .cx-s .cx-n { margin-top: 152px; } .cx-n b { display: block; font-size: 27px; font-weight: 720 !important; letter-spacing: -.035em; line-height: 1.2; } .cx-s .cx-how { margin-top: auto; padding-top: 14px; font-size: 16px; }
@media (max-width: 1080px) { .cx-s { grid-template-columns: 1fr 1fr; } .cx-s li { min-height: 0; } .cx-s li:nth-child(n + 3) .cx-n { margin-top: 26px; } }
/* On a phone the sheets lie under each other; the thread crosses the first one, and the names stand on one line. */
@media (max-width: 820px) { #connects { display: flex; flex-direction: column; } .cx-top { display: contents; } .cx-top h2 { padding: 0 var(--gut); } .cx-top .btn { order: 3; align-self: flex-start; margin: 26px var(--gut) 0; }
  .cx-band { margin-top: 34px; } .cx-band .th { top: 58px; height: 84px; width: 190vw; margin-left: -95vw; } .cx-s { grid-template-columns: minmax(0, 1fr); gap: 10px; width: auto; margin-left: 0; margin-right: 0; } .cx-s li { padding: 20px 20px 18px; } .cx-s li:nth-child(n) { transform: rotate(-.7deg); } .cx-s li:nth-child(2n) { transform: rotate(.7deg); }
  .cx-s h3 { font-size: 18px; } .cx-s .cx-n { margin-top: 100px; } .cx-s li:nth-child(n + 2) .cx-n { margin-top: 8px; } .cx-n b { display: inline-block; font-size: 23px; margin-right: 16px; } .cx-s p { margin-top: 8px; } .cx-s .cx-how { padding-top: 6px; } }
`;

/** What a run showed, in one line, from its record. */
const showed = (id: string): string => {
  if (id === "moneybird") { const m = moneybirdRun(); return m ? `${m.documents} bills read back, 0 differences.` : ""; }
  if (id === "t0") { const t = t0Rail(); return t ? `${t.entries} entries read back, 0 differences.` : ""; }
  return "";
};
const ran = (k: State) => k === "sandbox" || k === "testnet" || k === "live" || k === "built, run once in a sandbox";
/** The fold of a row: each entry of the catalogue in its own words, who does what to use it, the run and the guide. */
const partHtml = (c: SiteConnection) => `<div class="cx-p" data-conn="${esc(c.id)}" data-state="${esc(c.kind)}"><p><b>${esc(c.name.replace(" (formerly Metal)", ""))}:</b> ${esc(STATE_WORDS[c.kind])}. ${esc(c.what)}${showed(c.id) ? ` <strong>${esc(showed(c.id))}</strong>` : ""}</p><p><b>What it takes:</b> ${esc(c.needs)}</p>
<p class="cx-l">${c.record ? `<a href="${esc(c.record.href)}" target="_blank" rel="noopener">The run${c.record.day ? ` of ${esc(c.record.day)}` : ""}</a>` : ""}<a href="${esc(c.guide)}" target="_blank" rel="noopener">Guide<span class="cx-sr"> for ${esc(c.name.replace(" (formerly Metal)", ""))}</span></a></p></div>`;
const rowHtml = (r: ConnectionRow) => `<li data-product="${esc(r.id)}"><h3>${r.id === "t0" ? t0Name(esc(r.name)) : esc(r.name)}</h3><div class="cx-w"><p>${esc(r.line)}</p><p class="cx-st${r.parts.every((c) => ran(c.kind)) ? " ran" : ""}">${(r.id === "t0" ? t0Name : String)(esc(rowStatus(r)))}</p></div><details><summary>How to connect<span class="cx-sr"> ${esc(r.name.replace(" (formerly Metal)", ""))}</span></summary>${r.parts.map(partHtml).join("")}</details></li>`;
const rowsHtml = (rows: readonly ConnectionRow[]) => (rows.length ? `<ul>${rows.map(rowHtml).join("")}</ul>` : "");
/** A group's closed fold. Where all of it is at one point its summary says so; where not, the line above it does. */
function moreHtml(rows: readonly ConnectionRow[]): string {
  if (!rows.length) return "";
  const parts = rows.flatMap((r) => r.parts), one = new Set(parts.map((c) => c.kind)).size === 1, names = rows.slice(0, 3).map((r) => r.name), rest = rows.length - names.length;
  return `${one ? "" : `<p class="cx-st">${esc(statusLine(parts, (c) => rows.find((r) => r.parts.includes(c))!.name))}</p>`}<details class="cx-fold"><summary>${one ? `${esc(ROW_WORDS[parts[0]!.kind].slice(0, -1))}: ${esc(rest > 0 ? `${names.join(", ")} and ${NUMBER[rest] ?? rest} more` : listed(names))}` : `Show all ${NUMBER[rows.length] ?? rows.length}`}</summary>${rowsHtml(rows)}</details>`;
}

const CSS = `${T0_ZERO_CSS}${ASK_CSS}
.cx-ask { max-width: 40em; margin: 0 0 40px; }
.cx { padding: 76px 0 128px; } .cx h1 { max-width: 10em; } .cx .lead { max-width: 32em; margin: 26px 0 0; }
.cx-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.cx-g { margin-top: 84px; scroll-margin-top: 24px; } .cx-g > p { margin: 12px 0 0; color: var(--muted); max-width: 40em; } .cx-g > p.cx-st { margin-top: 6px; } .cx-g .cx-ask { margin: 24px 0 0; padding: 18px 0 14px; border-bottom: 0; }
.cx-g ul { list-style: none; margin: 24px 0 0; padding: 0; border-top: 2px solid var(--text); } .cx-g li { position: relative; display: grid; grid-template-columns: 4fr 7fr 132px; gap: 0 48px; align-items: start; padding: 16px 0 14px; border-bottom: 1px solid var(--line); }
.cx-g li p { margin: 0; overflow-wrap: anywhere; } .cx-g h3 { font-size: 21px; line-height: 1.35; margin: 0; } .cx-st { color: var(--muted); font-size: 17px; } .cx-st.ran { color: var(--ok); font-weight: 640; }
.cx-g summary { display: inline-flex; align-items: center; min-height: 44px; cursor: pointer; text-decoration: underline; text-underline-offset: 4px; list-style: none; } .cx-g summary::-webkit-details-marker { display: none; } .cx-g li summary { font-size: 17px; position: absolute; top: 8px; right: 0; } .cx-g li details { grid-column: 2 / 3; } .cx-g li details[open] { padding-top: 10px; }
.cx-p { padding: 6px 0 4px; max-width: 46em; font-size: 16px; line-height: 1.5; color: var(--muted); } .cx-p b, .cx-p strong { color: var(--text); } .cx-g .cx-p p + p { margin-top: 6px; } .cx-p + .cx-p { border-top: 1px solid var(--line); padding-top: 14px; }
.cx-l { display: flex; flex-wrap: wrap; gap: 0 26px; } .cx-l a { display: inline-flex; align-items: center; min-height: 44px; color: var(--text); text-underline-offset: 4px; }
.cx-fold { margin-top: 10px; } .cx-fold > summary { font-weight: 640; } .cx-fold ul { margin-top: 8px; }
.cx-foot { margin: 56px 0 0; color: var(--muted); font-size: 16px; }
@media (max-width: 820px) { .cx { padding: 34px 0 60px; } .cx-g { margin-top: 60px; } .cx-g li { grid-template-columns: minmax(0, 1fr); padding: 16px 0 6px; } .cx-g li summary { position: static; } .cx-g li details { grid-column: 1; } .cx-g li details[open] { padding-top: 0; } }
`;

export function connectionsPage(groups = connectGroups()): string {
  const body = `<main id="main" class="cx"><div class="wrap"><h1>It connects to what you already have.</h1><p class="lead">Each one says how far it really is. Test money only.</p>
${connectRows(groups).map((g) => `<section class="cx-g" id="${esc(g.id)}" aria-labelledby="h-${esc(g.id)}"><h2 id="h-${esc(g.id)}">${esc(g.title)}</h2><p>${esc(g.line)}</p>${g.id === "ai" ? exampleHtml() : ""}${rowsHtml(g.rows)}${moreHtml(g.more)}</section>`).join("\n")}
<p class="cx-foot">${esc(NO_ENDORSEMENT)}</p></div></main>`;
  return page({ title: "Connections", description: "Every connection Purser has, from Airwallex and Alta to Xero, Claude and Slack, each with how far it is: ran in a sandbox, built, a file export or planned.", path: "/connections", tab: null, css: CSS, body,
    links: [[`${REPO_BLOB}${HUB_DOC}`, "Set up a connection"]], source: "The list is Purser Cloud's own (cloud/src/connections.ts), the one its Connections page and docs/integrations/README.md use." });
}
