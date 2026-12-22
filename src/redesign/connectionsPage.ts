// /connections and Home's "Connects to" (22 Dec 2026, the owner: "and all the connections"): every connection Purser has,
// each with how far it really is. One source: Purser Cloud's own list (cloud/src/connections.ts), which the hub
// (docs/integrations/README.md) and the console's Connections already use. This file only sorts it into groups and says
// each state in plain words; it holds no state of its own (test/site-connections.test.ts compares every one). A connection
// without a group, or a group's id that is no connection, stops the build. The bank file is not in that list (it connects to
// nothing: a company uploads it itself), so its state is read from its own guide. Names in use, no endorsement implied.
import { readFileSync } from "node:fs";
import { connectionsCatalogue, HUB_DOC, REPO_BLOB, type ConnectionKind, type ConnectionsCatalogue } from "../../cloud/src/connections.js";
import { SEED_BATCHES } from "../../cloud/src/guest/seed.gen.js";
import { T0_ZERO_CSS, t0Name } from "../ui/railScenes.js";
import { t0Rail } from "./railFacts.js";
import { esc, page } from "./ui.js";

type State = ConnectionKind | "planned";
/** Each state in the reader's words. "Live" is said only of what runs on this site today, on test data. */
export const STATE_WORDS: Record<State, string> = {
  sandbox: "ran live in a sandbox", testnet: "ran live on a test network", live: "live, with test data", "built, run once in a sandbox": "ran once in a sandbox",
  "built, not tested live": "built, not tried live yet", "format export": "file export", planned: "planned",
};
const STATE_MEANS: Record<State, string> = {
  sandbox: "Real calls to the other company's test system. No real money.", testnet: "Real transactions on a public test network. No real money.", live: "Runs today, with made-up companies and test money.",
  "built, run once in a sandbox": "One recorded run against the other company's test system.", "built, not tested live": "The code is there and passes our own tests. It has not run against the real service.",
  "format export": "A file you download and import there. No live link.", planned: "Not built.",
};
const ORDER = Object.keys(STATE_WORDS) as State[];
const first = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Who stands where. The names, words and states come from the catalogue. */
export const CONNECT_GROUPS: readonly { id: string; title: string; line: string; ids: readonly string[] }[] = [
  { id: "money", title: "Payments", line: "Where a payment leaves from. Each stays inside the limits you set.", ids: ["airwallex", "alta", "visa-airi", "agent-api"] },
  { id: "books", title: "Your books", line: "Purser sends each booked bill to the books you already keep. Someone on your side checks it there.", ids: ["t0", "moneybird", "xero-csv", "quickbooks-csv", "exact-csv", "exact", "xero", "xero-runner", "quickbooks", "bc-odoo"] },
  { id: "bank", title: "Your own bank", line: "No new account needed. You sign a payment, and Purser writes it as a SEPA file. You upload it yourself at your bank. No bank has taken one yet.", ids: ["bank-file", "iso20022"] },
  { id: "ai", title: "Your own AI", line: "Ask the assistant you already use what is waiting, what you spent, or for a report on the month. It can never approve or pay. That takes your Face ID.", ids: ["mcp", "a2a", "rest", "claude", "chatgpt", "ms-copilot", "gh-copilot", "lechat", "gemini", "cursor", "vscode", "windsurf", "awx-codemode"] },
  { id: "chat", title: "Mail and chat", line: "Invoices come in, alerts go out. Nothing is approved from a chat.", ids: ["inbox", "slack-teams", "alerts", "workplace", "peppol-ubl", "peppol-network", "sign-in"] },
  { id: "developers", title: "Developers", line: "Build on Purser, or take your data out. No method approves a payment.", ids: ["webhook", "sdks", "zapier-make", "n8n", "export"] },
];

export interface SiteConnection { id: string; name: string; kind: State; state: string; what: string; needs: string; guide: string; record: { href: string; day: string } | null }
const day = (path: string) => { const d = /(\d{4}-\d{2}-\d{2})/.exec(path)?.[1]; return d ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`)) : ""; };

export const BANK_FILE_DOC = "docs/integrations/bank-file.md";
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
/** The bank file, with the state its guide states in its first lines; null when the guide states none. */
export function bankFile(guide = read(BANK_FILE_DOC)): SiteConnection | null {
  const kind = /\*\*Label: (?:format export, )?(built, not tested live)\.\*\*/.exec(guide)?.[1] as ConnectionKind | undefined;
  return kind ? { id: "bank-file", name: "SEPA payment file", kind, state: STATE_WORDS[kind], what: "One payment you signed, written as the SEPA file a bank reads (pain.001). You upload it yourself in your bank's own portal: Purser calls no bank, and one payment never gives two files.", needs: "A bank that takes the file. No bank has taken one yet.", guide: `${REPO_BLOB}${BANK_FILE_DOC}`, record: null } : null;
}

/** What the Moneybird run read back, only while its record has no difference. */
export function moneybirdRun(rec = JSON.parse(read("docs/runs/2026-11-12-moneybird-sandbox.json")) as { reconciliation: { documents: number; differences: number } }): { documents: number; day: string } | null {
  return rec.reconciliation.differences === 0 && rec.reconciliation.documents > 0 ? { documents: rec.reconciliation.documents, day: day("2026-11-12") } : null;
}

/** One question to one's own AI, and what the demo company's records answer (cloud/src/guest/seed.gen.ts; Purser Cloud's own tool answers the same). */
export const AI_EXAMPLE = "What have I paid, and what is waiting for me?";
const eur = (cents: number) => `EUR ${(cents / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;
const centsOf = (s: string) => Math.round(Number(s) * 100);
export function demoAnswer(): { paid: { count: number; amount: string }; waiting: { vendor: string; amount: string }[] } {
  const all = (SEED_BATCHES as { invoices?: { vendor: string; currency: string; total: string; status: string }[] }[]).flatMap((b) => b.invoices ?? []).filter((i) => i.currency === "EUR");
  const paid = all.filter((i) => i.status === "paid");
  return { paid: { count: paid.length, amount: eur(paid.reduce((n, i) => n + centsOf(i.total), 0)) }, waiting: all.filter((i) => i.status === "waiting_cfo").map((i) => ({ vendor: i.vendor, amount: eur(centsOf(i.total)) })) };
}
const amt = (s: string) => `<span class="amt">${esc(s)}</span>`;
const exampleHtml = (a = demoAnswer()) => `<figure class="cx-ask"><p class="q">${esc(AI_EXAMPLE)}</p><p>You paid ${a.paid.count} invoices, ${amt(a.paid.amount)} together. ${a.waiting.length ? `${a.waiting.length === 1 ? "One waits" : `${a.waiting.length} wait`} for your Face ID: ${a.waiting.map((w) => `${esc(w.vendor)}, ${amt(w.amount)}`).join("; ")}.` : "Nothing waits for you."}</p><figcaption>Demo company, made-up data.</figcaption></figure>`;

export function connectGroups(cat: ConnectionsCatalogue = connectionsCatalogue("")): { id: string; title: string; line: string; items: SiteConnection[] }[] {
  const all = new Map<string, SiteConnection>([...cat.money, ...cat.connections, ...cat.planned.map((p) => ({ ...p, kind: "planned" as const, record: undefined }))]
    .map((c) => [c.id, { id: c.id, name: c.name, kind: c.kind, state: STATE_WORDS[c.kind], what: c.what, needs: c.needs, guide: c.doc, record: c.record ? { href: c.record, day: day(c.record) } : null }]));
  const bank = bankFile(); if (bank) all.set(bank.id, bank);
  const placed = CONNECT_GROUPS.flatMap((g) => g.ids).filter((id) => bank || id !== "bank-file"), lost = [...all.keys()].filter((id) => !placed.includes(id)), unknown = placed.filter((id) => !all.has(id));
  if (lost.length || unknown.length || new Set(placed).size !== placed.length) throw new Error(`connections: no group for ${lost.join(", ") || "none"}; no connection named ${unknown.join(", ") || "none"} (src/redesign/connectionsPage.ts)`);
  return CONNECT_GROUPS.map((g) => ({ id: g.id, title: g.title, line: g.line, items: g.ids.flatMap((id) => all.get(id) ?? []).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)) }));
}

export const NO_ENDORSEMENT = "Names belong to their owners. No endorsement implied.";

/** Home's three groups: what the reader gets, and the few names a CFO knows. Their states come from the list above. */
export const HOME_GROUPS: readonly { id: string; line: string; ids: readonly string[] }[] = [
  // QuickBooks as its file: its direct link signs in and sends no bill yet.
  { id: "books", line: "Purser sends each booked bill to the books you already keep.", ids: ["moneybird", "exact", "xero", "quickbooks-csv"] },
  { id: "bank", line: "You sign a payment, Purser writes the file, and you upload it yourself at your bank.", ids: ["bank-file"] },
  { id: "ai", line: "Ask the assistant you already use for a report. It can never approve or pay: that takes your Face ID.", ids: ["claude", "chatgpt", "mcp", "a2a", "rest"] },
];
const short = (c: SiteConnection) => ({ mcp: "MCP", a2a: "A2A", rest: "API" })[c.id] ?? c.name.replace(/ \([^)]*\)$/, "").replace(/ bills(?: \(.*)?$/, "");
const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
/** How far a group is, in one line: each state with its names; the state most of them have comes last, as the rest. */
export function statusLine(items: readonly SiteConnection[]): string {
  const by = ORDER.map((s) => items.filter((c) => c.kind === s)).filter((l) => l.length).sort((x, y) => Number(x[0]!.kind === "built, not tested live") - Number(y[0]!.kind === "built, not tested live"));
  const says = (l: SiteConnection[]) => { const k = l[0]!.kind, many = l.length > 1; return k === "format export" ? (many ? "take a file you import" : "takes a file you import") : `${/^ran/.test(STATE_WORDS[k]) ? "" : many ? "are " : "is "}${STATE_WORDS[k]}`; };
  if (by.length === 1) return `${first(STATE_WORDS[by[0]![0]!.kind])}.`;
  return by.map((l, i) => (i === by.length - 1 ? `The rest ${says([l[0]!])}.` : `${listed(l.map(short))} ${says(l)}.`)).join(" ");
}

/** Home's compact part: what the reader gets, the names, and one line on how far they are. The rails stand above it, with their scenes; all the rest is on /connections. */
export function connectsHtml(groups = connectGroups()): string {
  const all = new Map(groups.flatMap((g) => g.items.map((c) => [c.id, c] as const)));
  const block = (h: (typeof HOME_GROUPS)[number]) => { const items = h.ids.flatMap((id) => all.get(id) ?? []); return items.length ? `<div class="cx-b"><h3>${esc(groups.find((g) => g.id === h.id)!.title)}</h3><p>${esc(h.line)}</p><p class="cx-names">${items.map((c) => `<span data-conn="${esc(c.id)}">${esc(short(c))}</span>`).join(", ")}</p><p class="cx-how">${esc(statusLine(items))}</p>${h.id === "ai" ? exampleHtml() : ""}</div>` : ""; };
  return `<section class="part" id="connects" aria-labelledby="h-connects"><div class="wrap"><h2 id="h-connects">It connects to what you already have.</h2>
<div class="cx-home">${HOME_GROUPS.map(block).join("")}</div>
<p class="cx-more"><a href="/connections">Every connection and its state</a></p></div></section>`;
}
const ASK_CSS = `.cx-ask .amt { white-space: nowrap; } .cx-ask { margin: 26px 0 30px; padding: 22px 0 20px; border: solid var(--line); border-width: 1px 0; } .cx-ask .q { font-weight: 640; font-size: 23px; line-height: 1.3; letter-spacing: -.02em; text-wrap: balance; color: var(--text); margin: 0 0 10px; } .cx-ask p { margin: 0 0 10px; color: var(--text); } .cx-ask figcaption { font-size: 16px; color: var(--muted); }`;
export const CONNECTS_CSS = `${ASK_CSS}
.cx-home { display: grid; grid-template-columns: 4fr 4fr 5fr; gap: 0 56px; margin-top: 48px; border-top: 2px solid var(--text); }
.cx-b { padding: 28px 0 30px; } .cx-b h3 { font-size: 30px; letter-spacing: -.03em; } .cx-b p { margin: 10px 0 0; max-width: 32em; } .cx-b > p:first-of-type { color: var(--muted); } .cx-b .cx-names { margin-top: 20px; font-weight: 640; } .cx-b .cx-how { margin-top: 2px; font-size: 17px; line-height: 1.45; color: var(--muted); } .cx-b .cx-ask { margin: 24px 0 0; padding-bottom: 0; border-width: 1px 0 0; }
.cx-more { margin: 0; } .cx-more a { display: inline-flex; align-items: center; min-height: 44px; color: var(--text); text-underline-offset: 4px; }
@media (max-width: 1080px) { .cx-home { grid-template-columns: minmax(0, 1fr); margin-top: 30px; } .cx-b { padding: 22px 0 24px; } .cx-b + .cx-b { border-top: 1px solid var(--line); } .cx-b h3 { font-size: 26px; } .cx-b .cx-names { margin-top: 12px; } }
`;

/** What a run showed, in one line, from its record. */
const showed = (id: string): string => {
  if (id === "moneybird") { const m = moneybirdRun(); return m ? `${m.documents} bills read back, 0 differences.` : ""; }
  if (id === "t0") { const t = t0Rail(); return t ? `${t.entries} entries read back, 0 differences.` : ""; }
  return "";
};
const ran = (k: State) => k === "sandbox" || k === "testnet" || k === "live" || k === "built, run once in a sandbox";
const itemHtml = (c: SiteConnection) => `<li data-conn="${esc(c.id)}" data-state="${esc(c.kind)}"><div><h3>${esc(c.name)}</h3><p class="cx-st${ran(c.kind) ? " ran" : ""}">${esc(first(c.state))}</p></div><div><p>${esc(c.what)}</p>${showed(c.id) ? `<p><strong>${esc(showed(c.id))}</strong></p>` : ""}${c.record ? "" : `<p class="cx-n"><b>${ran(c.kind) || c.kind === "format export" ? "To use it:" : "Still needed:"}</b> ${esc(c.needs)}</p>`}
<p class="cx-l">${c.record ? `<a href="${esc(c.record.href)}" target="_blank" rel="noopener">The run${c.record.day ? ` of ${esc(c.record.day)}` : ""}</a>` : ""}<a href="${esc(c.guide)}" target="_blank" rel="noopener">Guide<span class="cx-sr"> for ${esc(c.name)}</span></a></p></div></li>`;

const CSS = `${T0_ZERO_CSS}${ASK_CSS}
.cx-ask { max-width: 40em; margin: 0 0 40px; }
.cx { padding: 76px 0 128px; } .cx h1 { max-width: 10em; } .cx .lead { max-width: 32em; margin: 26px 0 0; }
.cx-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.cx-key { margin: 56px 0 0; padding: 26px 0 0; border-top: 2px solid var(--text); display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 330px), 1fr)); gap: 20px 40px; } .cx-key dt { font-weight: 640; } .cx-key dd { margin: 0; font-size: 16px; color: var(--muted); }
.cx-g { margin-top: 104px; scroll-margin-top: 24px; } .cx-g > p { margin: 16px 0 34px; color: var(--muted); max-width: 34em; }
.cx-g ul { list-style: none; margin: 0; padding: 0; border-top: 2px solid var(--text); } .cx-g li { position: relative; display: grid; grid-template-columns: 5fr 7fr; gap: 8px 60px; padding: 26px 0 14px; border-bottom: 1px solid var(--line); }
.cx-g li p { margin: 0 0 10px; overflow-wrap: anywhere; } .cx-g h3 { font-size: 23px; } .cx-st { color: var(--muted); } .cx-st.ran { color: var(--ok); font-weight: 640; } .cx-n { font-size: 16px; line-height: 1.5; color: var(--muted); } .cx-n b { color: var(--text); }
.cx-g li .cx-l { display: flex; flex-wrap: wrap; gap: 0 26px; margin: 0; } .cx-l a { display: inline-flex; align-items: center; min-height: 44px; color: var(--text); text-underline-offset: 4px; }
.cx-foot { margin: 56px 0 0; color: var(--muted); font-size: 16px; }
@media (max-width: 820px) { .cx { padding: 34px 0 60px; } .cx-g { margin-top: 68px; } .cx-g li { grid-template-columns: minmax(0, 1fr); } }
`;

export function connectionsPage(groups = connectGroups()): string {
  const used = ORDER.filter((s) => groups.some((g) => g.items.some((c) => c.kind === s)));
  const body = `<main id="main" class="cx"><div class="wrap"><h1>It connects to what you already have.</h1><p class="lead">Your books, your bank and your own AI. Each one here says how far it really is. All of it ran on test money.</p>
<dl class="cx-key">${used.map((s) => `<div><dt>${esc(first(STATE_WORDS[s]))}</dt><dd>${esc(STATE_MEANS[s])}</dd></div>`).join("")}</dl>
${groups.map((g) => `<section class="cx-g" id="${esc(g.id)}" aria-labelledby="h-${esc(g.id)}"><h2 id="h-${esc(g.id)}">${esc(g.title)}</h2><p>${esc(g.line)}</p>${g.id === "ai" ? exampleHtml() : ""}<ul>${g.items.map(itemHtml).join("")}</ul></section>`).join("\n")}
<p class="cx-foot">${esc(NO_ENDORSEMENT)}</p></div></main>`;
  return page({ title: "Connections", description: "Every connection Purser has, from Airwallex and Alta to Xero, Claude and Slack, each with how far it is: ran in a sandbox, built, a file export or planned.", path: "/connections", tab: null, css: CSS, body,
    links: [[`${REPO_BLOB}${HUB_DOC}`, "Set up a connection"]], source: "The list is Purser Cloud's own (cloud/src/connections.ts), the one its Connections page and docs/integrations/README.md use." });
}
