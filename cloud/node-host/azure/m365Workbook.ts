// The month as an Excel workbook (./m365Files.ts files it, ./m365.ts gives it for download). The first sheet is a page of Purser's for the
// owner: what was paid and what was stopped as its headline, three figures, why each was stopped, and three charts. Behind it, for the
// bookkeeper, real Excel tables: the booked lines of the month's invoices with the company's own codes, what was paid, what was not and why,
// and what is not among the lines yet. The same figures as the files for an accounting package (../../src/bookCodes.ts bookedBills).
//
// What became of an invoice is the monthly report's rule (../../src/keepsFacts.ts keepRows) and why it was held the portal's own words
// (../../src/consoleToday.ts), so no two of Purser's papers differ. Sums are formulas over our own cells with their values beside them, for a phone
// that does not reckon; amounts of two currencies are never added. How the file is written, and that a word from an invoice can only
// be text in it: ./m365Xlsx.ts. The same records give the same bytes.
import { ACCOUNT_NAMES_NL, LEDGER_ACCOUNTS } from "../../../src/ledger/accounts.js";
import { FAMILY } from "../../../src/ui/family.js";
import { bookedBills, type BookedBill } from "../../src/bookCodes.js";
import { TODAY_WORDS, WHY } from "../../src/consoleToday.js";
import { apart, KEEP_EVENTS, keepRows, type KeepRow } from "../../src/keepsFacts.js";
import { localDay } from "../../src/localDay.js";
import { readLog } from "../../src/paymentLog.js";
import { amountCents, loadInvoices } from "../../src/pilotFigures.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { workbook, type Bars, type Cell, type Look, type Range, type Sheet } from "./m365Xlsx.js";

const hex = (c: string): string => c.slice(1).toUpperCase();
const L = FAMILY.light, D = FAMILY.dark, INK = hex(L.ink), ON = "FFFFFF", SOFT = hex(L.soft), TEAL = hex(L.teal), RED = hex(L.red), GROUND = hex(L.ground), LINE = hex(L.line), NEXT = hex(L.next), PALE = hex(D.soft), AMBER = hex(D.amber), RED_ON_INK = hex(D.red);
/** The widest and heaviest letter that Excel has on Windows, on a Mac and in a browser: the nearest to Purser's own. Arial beside it, which every program knows. */
const BLACK = "Arial Black", PLAIN = "Arial";
/** Rows of the first sheet's own cells above a table: its name, whose month it is, and a gap; then the head. */
const HEAD_ROW = 4;

const WORDS = {
  en: {
    page: "The month", lines: "Invoices", paid: "Paid", unpaid: "Not paid", open: "Not in here yet", about: "About this file", figures: "Figures",
    line_head: ["Supplier", "Invoice number", "Invoice date", "Due date", "Currency", "Account", "Account name", "Cost centre", "VAT code", "VAT %", "Net", "VAT", "VAT may be claimed back", "Paid on", "Purser number"],
    paid_head: ["Paid on", "Supplier", "Invoice number", "Currency", "Amount", "Approval", "Purser number"],
    unpaid_head: ["How it stands", "Supplier", "Invoice number", "Invoice date", "Due date", "Currency", "Amount", "Why", "Purser number"],
    open_head: ["Purser number", "Supplier", "Invoice number", "Invoice date", "Currency", "Amount", "Why"],
    claimed: { yes: "yes", no: "no", abroad: "in another country" }, held: "Not in the books yet: it waits for a check in Purser", unaccepted: "A credit note: somebody accepts it in Purser first", code: "A line needs a VAT code or an account of yours",
    test: "Test money only", h_paid: (n: number, m: string) => `${m}: ${n || "nothing"} paid,`, h_held: (n: number) => (n ? `${n} stopped.` : "nothing stopped."),
    sub: (held: boolean, any: boolean) => (held ? "No money went out for what was stopped." : any ? "Purser stopped no invoice that came in this month." : "No invoice came in this month."),
    to_pay: "Still to pay", stopped: "Stopped", unsure: "May have been paid", unsure_why: "Look at the bank first, and do not pay it again",
    lost: (k: number, sums: string) => `${k} ${k === 1 ? "invoice" : "invoices"} may have been paid already${sums ? `, ${sums}` : ""}. Purser got no answer: look at the bank first, and do not pay ${k === 1 ? "it" : "them"} again. ${k === 1 ? "It is" : "They are"} in none of these figures.`, n: (k: number) => `${k} ${k === 1 ? "invoice" : "invoices"}`,
    why: "Why it was stopped", why_0: "Nothing is stopped.", fine: (k: number) => `${k === 1 ? "One more was" : `${k} more were`} held and turned out fine: somebody let ${k === 1 ? "it" : "them"} go.`, down: (k: number) => `Somebody turned down ${k === 1 ? "one invoice" : `${k} invoices`}.`, rest: (k: number) => `And ${k} for other reasons`,
    way: "On its way", sign: "Waits for a signature", ready: "Every check passed", real: "A pilot pays test accounts only", more: (list: string) => `In other currencies, and in no chart: ${list}.`,
    weeks: "Paid by week", accounts: "Spent, by account", accounts_p: "Invoices dated this month, without VAT", suppliers: "Paid most to", suppliers_p: "The ten largest this month", none: "Nothing yet.", other: "All others", no_account: "Without an account", to: "to", from: "From", until: "Until", currency: "Currency", amount: "Amount", account: "Account", supplier: "Supplier", behind: "What the charts on the first sheet are drawn from",
    partial: "Purser reads the newest 5,000 invoices, and there are more: older ones are not counted here.",
    p_lines: "Every booked line of the invoices and credit notes dated in this month. A credit note has a minus.", p_paid: "Every invoice paid in this month, also one dated earlier.", p_unpaid: "Every invoice that came in this month and is not known to be paid.", p_open: "Invoices dated in this month that are not among the lines, and why.",
    says: [["What is in it", "The month: the same figures as in Purser, on one page. Invoices: every booked line of the invoices and credit notes dated in this month. Paid: every invoice paid in this month, also one dated earlier. Not paid: every invoice that came in this month and is not known to be paid, with the reason."],
      ["What is not in it, and why", "An invoice that waits for a check is not in the books yet, so it has no lines; neither has one whose line needs a VAT code or an account of yours. They are on the sheet Not in here yet. Turned down invoices, reminders and copies are nowhere in it. Account numbers of suppliers are left out on purpose: look them up in Purser."],
      ["Amounts", "Two currencies are never added. The large figures and the charts are in the currency most payments were in."],
      ["If you change it", "Purser renews this file while nobody changes it. Once you change it, it is yours: Purser leaves it as it is and goes on in a new file beside it. Nothing you change here changes anything in Purser."]],
  },
  nl: {
    page: "De maand", lines: "Facturen", paid: "Betaald", unpaid: "Niet betaald", open: "Nog niet hierin", about: "Over dit bestand", figures: "Cijfers",
    line_head: ["Leverancier", "Factuurnummer", "Factuurdatum", "Vervaldatum", "Valuta", "Rekening", "Naam rekening", "Kostenplaats", "Btw-code", "Btw %", "Netto", "Btw", "Btw terug te vragen", "Betaald op", "Nummer in Purser"],
    paid_head: ["Betaald op", "Leverancier", "Factuurnummer", "Valuta", "Bedrag", "Goedkeuring", "Nummer in Purser"],
    unpaid_head: ["Stand", "Leverancier", "Factuurnummer", "Factuurdatum", "Vervaldatum", "Valuta", "Bedrag", "Waarom", "Nummer in Purser"],
    open_head: ["Nummer in Purser", "Leverancier", "Factuurnummer", "Factuurdatum", "Valuta", "Bedrag", "Waarom"],
    claimed: { yes: "ja", no: "nee", abroad: "in een ander land" }, held: "Nog niet in de boeken: er moet in Purser nog iemand naar kijken", unaccepted: "Een creditnota: iemand accepteert die eerst in Purser", code: "Een regel heeft nog een btw-code of rekening van jullie nodig",
    test: "Alleen testgeld", h_paid: (n: number, m: string) => `${m}: ${n || "niets"} betaald,`, h_held: (n: number) => (n ? `${n} tegengehouden.` : "niets tegengehouden."),
    sub: (held: boolean, any: boolean) => (held ? "Voor wat is tegengehouden ging geen geld weg." : any ? "Purser hield geen factuur tegen die deze maand binnenkwam." : "Er kwam deze maand geen factuur binnen."),
    to_pay: "Nog te betalen", stopped: "Tegengehouden", unsure: "Misschien al betaald", unsure_why: "Kijk eerst bij de bank, en betaal hem niet nog een keer",
    lost: (k: number, sums: string) => `${k} ${k === 1 ? "factuur kan" : "facturen kunnen"} al betaald zijn${sums ? `, ${sums}` : ""}. Purser kreeg geen antwoord: kijk eerst bij de bank, en betaal ${k === 1 ? "hem" : "ze"} niet nog een keer. ${k === 1 ? "Hij telt" : "Ze tellen"} in geen van deze cijfers mee.`, n: (k: number) => `${k} ${k === 1 ? "factuur" : "facturen"}`,
    why: "Waarom tegengehouden", why_0: "Er is niets tegengehouden.", fine: (k: number) => `${k === 1 ? "Eén andere bleek" : `${k} andere bleken`} toch goed: iemand liet ${k === 1 ? "hem" : "ze"} door.`, down: (k: number) => `Iemand wees ${k === 1 ? "één factuur" : `${k} facturen`} af.`, rest: (k: number) => `En ${k} om andere redenen`,
    way: "Onderweg", sign: "Wacht op een handtekening", ready: "Alle controles in orde", real: "Een pilot betaalt alleen testrekeningen", more: (list: string) => `In andere valuta, en in geen grafiek: ${list}.`,
    weeks: "Betaald per week", accounts: "Uitgegeven per rekening", accounts_p: "Facturen met een datum in deze maand, zonder btw", suppliers: "Het meest betaald aan", suppliers_p: "De tien grootste van deze maand", none: "Nog niets.", other: "Alle andere", no_account: "Zonder rekening", to: "t/m", from: "Van", until: "Tot en met", currency: "Valuta", amount: "Bedrag", account: "Rekening", supplier: "Leverancier", behind: "Waar de grafieken op het eerste blad van getekend zijn",
    partial: "Purser leest de nieuwste 5.000 facturen, en er zijn er meer: oudere tellen hier niet mee.",
    p_lines: "Elke geboekte regel van de facturen en creditnota's met een datum in deze maand. Een creditnota heeft een min.", p_paid: "Elke factuur die in deze maand is betaald, ook een oudere.", p_unpaid: "Elke factuur die deze maand binnenkwam en waarvan niet vaststaat dat hij betaald is.", p_open: "Facturen met een datum in deze maand die niet bij de regels staan, en waarom.",
    says: [["Wat erin staat", "De maand: dezelfde cijfers als in Purser, op één pagina. Facturen: elke geboekte regel van de facturen en creditnota's met een datum in deze maand. Betaald: elke factuur die in deze maand is betaald, ook een oudere. Niet betaald: elke factuur die deze maand binnenkwam en waarvan niet vaststaat dat hij betaald is, met de reden."],
      ["Wat er niet in staat, en waarom", "Een factuur die op een controle wacht, staat nog niet in de boeken en heeft dus geen regels; een factuur waarvan een regel nog een btw-code of rekening van jullie nodig heeft ook niet. Die staan op het blad Nog niet hierin. Afgewezen facturen, herinneringen en kopieën staan er nergens in. Rekeningnummers van leveranciers staan er met opzet niet in: zoek ze op in Purser."],
      ["Bedragen", "Twee valuta worden nooit opgeteld. De grote cijfers en de grafieken zijn in de valuta waarin het meest is betaald."],
      ["Als je het wijzigt", "Purser ververst dit bestand zolang niemand het wijzigt. Wijzig je het, dan is het van jou: Purser laat het staan en gaat verder in een nieuw bestand ernaast. Wat je hier wijzigt, verandert niets in Purser."]],
  },
} as const;
type Words = (typeof WORDS)["en" | "nl"];

const money = (cents: number): Cell => ({ n: (cents / 100).toFixed(2) });
/** An amount or a day as the invoice's row has it; what is neither stays text, so nothing is guessed. */
const amount = (s: string): Cell => (/^-?\d{1,12}(?:\.\d{1,2})?$/.test(s) ? { n: s } : s);
const isDay = (s: string | null | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && s > "1900-03-01" && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const day = (s: string | null | undefined): Cell => (isDay(s) ? { day: s } : s ?? null);
/** Only a currency's own three letters ever come into a cell that sums go by, or into a number's format. */
const isCurrency = (s: string): boolean => /^[A-Z]{3}$/.test(s);
const shown = (currency: string): string => (currency === "EUR" ? `"\u20ac "#,##0.00` : `"${currency} "#,##0.00`);

type Inv = { id: string; vendor: string; invoice_no: string; currency: string; total: string; body_json: string; status: string };
const paidOn = (body: unknown): string | null => { const at = (body as { paid_at?: unknown }).paid_at; return typeof at === "string" ? localDay(at).slice(0, 10) : null; };
const lastDay = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

/** What is true of the month, counted once: the first sheet, the charts and the tables all come from it. */
export interface Month {
  company: string; month: string; lang: "en" | "nl"; currency: string;
  paid: { on: string; supplier: string; invoice_no: string; currency: string; total: string; cents: number | null; approval: string | null; id: string }[];
  /** Came in this month and not known to be paid: by a hold, simply still to pay, or (`unsure`) sent and without an answer, so that it may have been paid. */
  unpaid: { stopped: boolean; unsure: boolean; /** For something that may be fraud or a second bill. */ red: boolean; why: string; row: KeepRow }[];
  /** Held once, and a person let it go; turned down by a person. */ fine: number; down: number; came_in: number; partial: boolean;
  weeks: { from: string; to: string; cents: number }[]; accounts: { name: string; cents: number; rest?: true }[]; suppliers: { name: string; cents: number }[];
}

/** The most used of these currencies; the first in the alphabet of two that are used as much. */
function mostUsed(list: readonly string[]): string | null {
  const n = new Map<string, number>();
  for (const c of list) if (isCurrency(c)) n.set(c, (n.get(c) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
}
const total = <T>(list: readonly T[], name: (x: T) => string, cents: (x: T) => number): { name: string; cents: number }[] => {
  const by = new Map<string, number>();
  for (const x of list) by.set(name(x), (by.get(name(x)) ?? 0) + cents(x));
  return [...by].map(([n, c]) => ({ name: n, cents: c })).sort((a, b) => b.cents - a.cents || (a.name < b.name ? -1 : 1));
};
const short = (s: string): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > 34 ? `${t.slice(0, 33).trimEnd()}\u2026` : t || "?"; };

/** A company's own name for an account stays as it is; one of ours is said in its language. */
const accountName = (account: string, name: string, lang: "en" | "nl"): string => (lang === "nl" && name === LEDGER_ACCOUNTS[account] ? ACCOUNT_NAMES_NL[account] ?? name : name);

const LEVELS: ReadonlySet<string> = new Set(["way", "waiting", "open", "checked", "stopped", "unsure"]);
async function facts(sql: Sql, db: TenantDb, co: { name: string; language: string } | null, month: string, all: readonly Inv[], lines: readonly BookedBill[]): Promise<Month> {
  const lang = co?.language === "nl" ? "nl" : "en", w: Words = WORDS[lang], today = TODAY_WORDS[lang] as unknown as Record<string, string>;
  const paid = all.filter((i) => i.status === "paid").map((i) => ({ i, body: JSON.parse(i.body_json) as { proposal_id?: unknown } })).map((x) => ({ ...x, on: paidOn(x.body) })).filter((x) => x.on?.startsWith(month)).sort((a, b) => (a.on! + a.i.id < b.on! + b.i.id ? -1 : 1))
    .map(({ i, body, on }) => ({ on: on!, supplier: i.vendor, invoice_no: i.invoice_no, currency: i.currency, total: i.total, cents: isCurrency(i.currency) ? amountCents(i.total) : null, approval: typeof body.proposal_id === "string" ? body.proposal_id : null, id: i.id }));
  const audit = await readLog(db, KEEP_EVENTS), { invoices, partial } = await loadInvoices(db, sql, { limit: 5_000, audit }), two = apart(invoices), mine = [...two.own, ...two.practice];
  const rows = (await keepRows(db, invoices, mine, audit)).filter((r) => localDay(r.received_at).startsWith(month));
  const unpaid = rows.filter((r) => LEVELS.has(r.how)).map((row) => {
    const stopped = row.how === "stopped" || (row.how === "waiting" && row.held_now);
    const key = (row.code && WHY[row.code]) || "w_person", unsure = row.how === "unsure", why = unsure ? w.unsure_why : stopped ? today[key]! : row.how === "way" ? w.way : row.how === "checked" ? w.real : row.how === "waiting" ? w.sign : w.ready;
    return { stopped, unsure, red: row.how === "stopped", why, row };
  }).sort((a, b) => Number(b.unsure) - Number(a.unsure) || Number(b.red) - Number(a.red) || Number(b.stopped) - Number(a.stopped) || (a.row.received_at + a.row.id < b.row.received_at + b.row.id ? -1 : 1));
  const currency = mostUsed(paid.map((p) => p.currency)) ?? mostUsed([...unpaid.map((u) => u.row.currency), ...lines.map((l) => l.currency)]) ?? "EUR";
  const mainly = paid.filter((p) => p.currency === currency && p.cents !== null);

  const weeks: Month["weeks"] = [];
  for (let at = `${month}-01`, end = lastDay(month); at <= end;) {
    const d = new Date(`${at}T00:00:00Z`), sunday = new Date(d.getTime() + ((7 - d.getUTCDay()) % 7) * 86_400_000).toISOString().slice(0, 10), to = sunday < end ? sunday : end, from = at;
    weeks.push({ from, to, cents: mainly.filter((p) => p.on >= from && p.on <= to).reduce((n, p) => n + p.cents!, 0) });
    at = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  }
  const spent = total(lines.filter((b) => b.currency === currency).flatMap((b) => b.lines), (l) => short([l.account, accountName(l.account, l.account_name, lang)].filter(Boolean).join(" ") || w.no_account), (l) => l.net_cents).filter((a) => a.cents > 0), top = spent.slice(0, spent.length > 8 ? 7 : 8), rest = spent.slice(top.length);
  return {
    company: co?.name ?? "", month, lang, currency, paid, unpaid, partial, came_in: rows.length, fine: rows.filter((r) => r.held && !r.held_now && r.let_go_at !== null && r.how !== "stopped" && r.how !== "refused" && r.how !== "aside").length, down: rows.filter((r) => r.how === "refused").length,
    weeks, accounts: [...top, ...(rest.length ? [{ name: w.other, cents: rest.reduce((n, r) => n + r.cents, 0), rest: true as const }] : [])], suppliers: total(mainly, (p) => short(p.supplier), (p) => p.cents!).slice(0, 10),
  };
}

const named = (m: Month): string => { const d = new Date(`${m.month}-01T12:00:00Z`), n = d.toLocaleDateString(m.lang === "nl" ? "nl-NL" : "en-GB", { month: "long", timeZone: "UTC" }); return n.charAt(0).toUpperCase() + n.slice(1); };

/** A table with Purser's band above it, which stays in sight and stands on every printed page. */
function listed(m: Month, name: string, says: string, id: string, head: readonly string[], wide: readonly number[], rows: readonly (readonly Cell[])[], right: readonly number[]): Sheet {
  const band = (first: string, l: Look): Cell[] => head.map((_, i) => (i ? { look: { fill: INK } } : { t: first, look: { fill: INK, up: "center", align: "left", indent: 1, ...l } }));
  return { name, wide, tall: { 1: 38, 2: 22, 3: 28, 4: 32 }, frozen: HEAD_ROW, tab: INK, table: { row: HEAD_ROW, name: id, head, look: { bold: true, color: ON, fill: INK, up: "center", wrap: true }, right, rows: rows.length },
    rows: [band(name, { font: BLACK, size: 18, color: ON }), band(`${short(m.company)}, ${named(m).toLowerCase()} ${m.month.slice(0, 4)}. ${WORDS[m.lang].test}.`, { color: PALE }), [{ t: says, look: { color: SOFT, up: "center", align: "left", indent: 1 } }], [], ...rows] };
}

/** Where the first sheet's figures come from, so that every bar can be read as a number. */
function figures(m: Month, paid: { amount: Range; currency: Range; on: Range }): { sheet: Sheet; at: Record<"weeks" | "accounts" | "suppliers", number> } {
  const w = WORDS[m.lang], rows: Cell[][] = [], bold: Look = { bold: true, color: INK, under: INK }, band: Look = { fill: INK, up: "center", align: "left", indent: 1 };
  rows.push([{ t: w.figures, look: { ...band, font: BLACK, size: 18, color: ON } }, { look: band }, { look: band }, { look: band }], [{ t: w.behind, look: { ...band, color: PALE } }, { look: band }, { look: band }, { look: band }], [], [{ t: w.currency, look: { bold: true } }, m.currency], []);
  const month = (d: string): string => new Date(`${d}T12:00:00Z`).toLocaleDateString(m.lang === "nl" ? "nl-NL" : "en-GB", { month: "short", timeZone: "UTC" }).replace(".", "");
  rows.push([{ t: w.weeks, look: bold }, { t: w.from, look: bold }, { t: w.until, look: bold }, { t: w.amount, look: { ...bold, align: "right", indent: 1 } }]);
  const weeks = rows.length + 1;
  for (const [i, k] of m.weeks.entries()) rows.push([weekName(k, month(k.to), w.to), { day: k.from }, { day: k.to }, { sum: paid.amount, where: [[paid.currency, { cell: "$B$4" }], [paid.on, { cell: `B${weeks + i}`, is: ">=" }], [paid.on, { cell: `C${weeks + i}`, is: "<=" }]], value: k.cents / 100 }]);
  rows.push([], [{ t: w.accounts, look: bold }, { look: bold }, { look: bold }, { t: w.amount, look: { ...bold, align: "right", indent: 1 } }]);
  const accounts = rows.length + 1;
  for (const a of m.accounts) rows.push([a.name, null, null, money(a.cents)]);
  rows.push([], [{ t: w.suppliers, look: bold }, { look: bold }, { look: bold }, { t: w.amount, look: { ...bold, align: "right", indent: 1 } }]);
  const suppliers = rows.length + 1;
  for (const s of m.suppliers) rows.push([s.name, null, null, money(s.cents)]);
  return { sheet: { name: w.figures, wide: [44, 14, 14, 18], tall: { 1: 34, 2: 22 }, rows, tab: LINE }, at: { weeks, accounts, suppliers } };
}
const weekName = (k: { from: string; to: string }, month: string, to: string): string => { const a = Number(k.from.slice(8)), b = Number(k.to.slice(8)); return a === b ? `${a} ${month}` : `${a} ${to} ${b} ${month}`; };

/** The first sheet: a page of Purser's. Twelve columns, of which A and M are its margins and E and I the gaps between the three figures. */
function front(m: Month, at: ReturnType<typeof figures>, paid: { amount: Range; currency: Range }, not: { amount: Range; currency: Range; stand: Range }): Sheet {
  const w = WORDS[m.lang], rows: Cell[][] = [], tall: Record<number, number> = {}, merged: string[] = [], COLUMNS = 13;
  const letters = "ABCDEFGHIJKLM";
  /** A row of the page: every cell of it has a ground of its own, so that it stays a white page in a dark Excel too. `parts`: [from, to, what]. */
  const row = (high: number, ground: string, parts: readonly (readonly [string, string, Cell, string?])[] = []): number => {
    const cells: Cell[] = Array.from({ length: COLUMNS }, () => ({ look: { fill: ground } })), n = rows.push(cells);
    tall[n] = high;
    for (const [a, b, what, own] of parts) {
      const from = letters.indexOf(a), to = letters.indexOf(b), look: Look = { fill: own ?? ground, up: "center", ...(what && typeof what === "object" && "look" in what ? what.look : {}) };
      for (let i = from; i <= to; i++) cells[i] = { look: { fill: look.fill! } };
      cells[from] = what === null ? { look } : typeof what === "string" ? { t: what, look } : { ...what, look } as Cell;
      if (from !== to) merged.push(`${a}${n}:${b}${n}`);
    }
    return n;
  };
  const ours = (list: readonly { currency: string; cents: number | null }[]): number => list.reduce((n, x) => n + (x.currency === m.currency ? x.cents ?? 0 : 0), 0);
  const stopped = m.unpaid.filter((u) => u.stopped), open = m.unpaid.filter((u) => !u.stopped && !u.unsure), lost = m.unpaid.filter((u) => u.unsure).map((u) => u.row), sums = { paid: ours(m.paid), open: ours(open.map((u) => u.row)), stopped: ours(stopped.map((u) => u.row)) };

  // As large as the longer of its two lines leaves room for.
  const first = w.h_paid(m.paid.length, named(m)), second = w.h_held(stopped.length), size = Math.min(46, Math.floor(900 / Math.max(first.length, second.length))), high = Math.round(size * 1.34);

  row(14, INK);
  row(22, INK, [["B", "H", { t: short(m.company), look: { size: 12, bold: true, color: ON } }], ["J", "L", { t: w.test, look: { size: 11, bold: true, color: AMBER, align: "right" } }]]);
  row(12, INK);
  row(high, INK, [["B", "L", { t: first, look: { font: BLACK, size, color: ON } }]]);
  row(high, INK, [["B", "L", { t: second, look: { font: BLACK, size, color: stopped.length ? RED_ON_INK : ON } }]]);
  row(40, INK, [["B", "L", { t: w.sub(stopped.length > 0, m.came_in > 0), look: { size: 14, color: PALE, up: "center" } }]]);
  row(18, ON);

  // Three figures. The dark one among light ones is what was stopped.
  const names = row(30, ON, [["B", "C", { t: w.paid, look: { bold: true, size: 12, color: INK, align: "left", indent: 1 } }, GROUND], ["D", "D", { t: m.currency, look: { color: SOFT, align: "right", indent: 1 } }, GROUND],
    ["F", "G", { t: w.to_pay, look: { bold: true, size: 12, color: INK, align: "left", indent: 1 } }, GROUND], ["H", "H", { t: m.currency, look: { color: SOFT, align: "right", indent: 1 } }, GROUND],
    ["J", "K", { t: w.stopped, look: { bold: true, size: 12, color: ON, align: "left", indent: 1 } }, INK], ["L", "L", { t: m.currency, look: { color: PALE, align: "right", indent: 1 } }, INK]]);
  const large = (cents: number, color: string): Look => { const n = (cents / 100).toFixed(2).length; return { font: BLACK, size: n > 10 ? 15 : n > 8 ? 19 : 23, color, format: shown(m.currency), align: "left", indent: 1 }; };
  row(44, ON, [
    ["B", "D", { sum: paid.amount, where: [[paid.currency, { cell: `$D$${names}` }]], value: sums.paid / 100, look: large(sums.paid, INK) }, GROUND],
    ["F", "H", { sum: not.amount, where: [[not.currency, { cell: `$H$${names}` }], [not.stand, { cell: `$F$${names}` }]], value: sums.open / 100, look: large(sums.open, INK) }, GROUND],
    ["J", "L", { sum: not.amount, where: [[not.currency, { cell: `$L$${names}` }], [not.stand, { cell: `$J$${names}` }]], value: sums.stopped / 100, look: large(sums.stopped, stopped.length ? RED_ON_INK : ON) }, INK]]);
  const few = (n: number, color: string): Cell => ({ t: w.n(n), look: { color, up: "top", align: "left", indent: 1 } });
  row(30, ON, [["B", "D", few(m.paid.length, SOFT), GROUND], ["F", "H", few(open.length, SOFT), GROUND], ["J", "L", few(stopped.length, PALE), INK]]);
  // Neither to pay nor stopped, and in no figure as if it were sure: said on its own, each currency's sum by itself.
  if (lost.length) row(42, ON, [["B", "L", { t: w.lost(lost.length, lost.some((r) => r.cents === null || !isCurrency(r.currency)) ? "" : [...new Set(lost.map((r) => r.currency))].sort().map((c) => `${c} ${(lost.reduce((n, r) => n + (r.currency === c ? r.cents! : 0), 0) / 100).toLocaleString(m.lang === "nl" ? "nl-NL" : "en-GB", { minimumFractionDigits: 2 })}`).join(" + ")), look: { bold: true, color: INK, wrap: true } }]]);
  const others = [...new Set([...m.paid.map((p) => p.currency), ...m.unpaid.map((u) => u.row.currency)])].filter((c) => c !== m.currency && isCurrency(c)).sort();
  if (others.length) row(26, ON, [["B", "L", { t: w.more(others.slice(0, 4).map((c) => { const p = m.paid.filter((x) => x.currency === c), u = m.unpaid.filter((x) => x.row.currency === c).length; return `${c}, ${w.n(p.length)} ${w.paid.toLowerCase()}, ${u} ${w.unpaid.toLowerCase()}`; }).join("; ")), look: { color: SOFT } }]]);
  if (m.partial) row(24, ON, [["B", "L", { t: w.partial, look: { color: SOFT } }]]);

  const title = (t: string, u?: string): number => { row(14, ON); return row(30, ON, [["B", u ? "G" : "L", { t, look: { font: BLACK, size: 15, color: INK } }], ...(u ? [["J", "L", { t: u, look: { font: BLACK, size: 15, color: INK } }] as const] : [])]); };
  title(w.why);
  const reasons = new Map<string, { n: number; red: boolean; rows: KeepRow[] }>();
  for (const u of stopped) { const r = reasons.get(u.why) ?? { n: 0, red: u.red, rows: [] }; r.n++; r.rows.push(u.row); reasons.set(u.why, r); }
  const order = [...reasons].sort((a, b) => Number(b[1].red) - Number(a[1].red) || b[1].n - a[1].n || ours(b[1].rows) - ours(a[1].rows) || (a[0] < b[0] ? -1 : 1)), shownOnes = order.slice(0, order.length > 5 ? 4 : 5), left = order.slice(shownOnes.length);
  const line = (n: number, words: string, cents: number, color: string): void => { row(30, ON, [["B", "B", { n: String(n), look: { font: BLACK, size: 16, color, format: "0", align: "left", under: LINE } }], ["C", "I", { t: words, look: { size: 13, color: INK, under: LINE } }], ["J", "L", cents ? { n: (cents / 100).toFixed(2), look: { size: 13, bold: true, color: INK, format: shown(m.currency), align: "right", under: LINE } } : { look: { under: LINE } }]]); };
  for (const [why, r] of shownOnes) line(r.n, why, ours(r.rows), r.red ? RED : INK);
  if (left.length) line(left.reduce((n, [, r]) => n + r.n, 0), w.rest(left.reduce((n, [, r]) => n + r.n, 0)), ours(left.flatMap(([, r]) => r.rows)), INK);
  const after = [!stopped.length && w.why_0, m.fine && w.fine(m.fine), m.down && w.down(m.down)].filter((x): x is string => typeof x === "string");
  if (after.length) row(24, ON, [["B", "L", { t: after.join(" "), look: { size: 11, color: SOFT } }]]);

  const bars: Bars[] = [], common = { soft: SOFT, ink: INK, font: PLAIN, format: "#,##0" }, on = at.sheet.name;
  const chart = (a: [number, number], b: [number, number], head: string, list: readonly { name: string; cents: number }[], from: number, flat: boolean, color: string, light?: number): void => {
    bars.push({ ...common, title: `${head} (${m.currency})`, at: { from: a, to: b }, flat, color, words: { sheet: on, column: "A", from, to: from + list.length - 1 }, figures: { sheet: on, column: "D", from, to: from + list.length - 1 }, labels: list.map((x) => x.name), values: list.map((x) => x.cents / 100), ...(light === undefined ? {} : { light: { at: light, color: NEXT } }) });
  };
  const nothing = (parts: readonly (readonly [string, string])[]): void => { row(26, ON, parts.map(([a, b]) => [a, b, { t: w.none, look: { size: 12, color: SOFT } }] as const)); };
  title(w.weeks);
  if (m.weeks.some((k) => k.cents)) {
    const from = rows.length; for (let i = 0; i < 11; i++) row(18, ON);
    chart([1, from], [12, from + 11], w.weeks, m.weeks.map((k, i) => ({ name: String(at.sheet.rows[at.at.weeks - 1 + i]![0]), cents: k.cents })), at.at.weeks, false, INK);
  } else nothing([["B", "L"]]);
  row(14, ON);
  row(30, ON, [["B", "F", { t: w.suppliers, look: { font: BLACK, size: 15, color: INK } }], ["H", "L", { t: w.accounts, look: { font: BLACK, size: 15, color: INK } }]]);
  row(20, ON, [["B", "F", { t: w.suppliers_p, look: { color: SOFT, up: "top" } }], ["H", "L", { t: w.accounts_p, look: { color: SOFT, up: "top" } }]]);
  const many = Math.max(m.suppliers.length, m.accounts.length);
  if (many) {
    const from = rows.length, high = (n: number): number => Math.max(3, Math.ceil(n * 1.5) + 1); for (let i = 0; i < high(many); i++) row(18, ON, i ? [] : [...(m.suppliers.length ? [] : [["B", "F", { t: w.none, look: { size: 12, color: SOFT } }] as const]), ...(m.accounts.length ? [] : [["H", "L", { t: w.none, look: { size: 12, color: SOFT } }] as const])]);
    if (m.suppliers.length) chart([1, from], [6, from + high(m.suppliers.length)], w.suppliers, m.suppliers, at.at.suppliers, true, INK);
    if (m.accounts.length) chart([7, from], [12, from + high(m.accounts.length)], w.accounts, m.accounts, at.at.accounts, true, TEAL, m.accounts.at(-1)!.rest && m.accounts.length - 1);
  } else nothing([["B", "F"], ["H", "L"]]);
  row(12, ON);
  return { name: w.page, wide: [3, 13, 13, 13, 2.5, 13, 13, 13, 2.5, 13, 13, 13, 3], rows, tall, merged, bars, page: true, tab: TEAL };
}

function about(m: Month): Sheet {
  const w = WORDS[m.lang], band: Look = { fill: INK, up: "center", align: "left", indent: 1 };
  return { name: w.about, wide: [110], tall: { 1: 34, 2: 22 }, tab: LINE, rows: [[{ t: w.about, look: { ...band, font: BLACK, size: 18, color: ON } }], [{ t: `${short(m.company)}, ${named(m).toLowerCase()} ${m.month.slice(0, 4)}. ${w.test}.`, look: { ...band, color: PALE } }],
    ...w.says.flatMap(([head, says]): Cell[][] => [[], [{ t: head!, look: { font: BLACK, size: 13, color: INK, align: "left", indent: 1 } }], [{ t: says!, look: { wrap: true, up: "top", align: "left", indent: 1 } }]])] };
}

/** The workbook of one month ("2026-12") of one company, in its own language. */
export async function monthWorkbook(sql: Sql, tenantId: string, month: string): Promise<{ bytes: Uint8Array; sheets: Sheet[]; month: Month }> {
  if (!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month)) throw new Error("not a month");
  const db = new TenantDb(sql, tenantId), co = await sql.first<{ name: string; language: string }>("SELECT name, language FROM tenants WHERE id = ?", [tenantId]), w: Words = WORDS[co?.language === "nl" ? "nl" : "en"];
  const { bills, credits, needs, held, unaccepted } = await bookedBills(db, `${month}-01`, lastDay(month));
  const all = (await db.upTo<Inv>("invoices", {}, { order: ["id"], max: 100_000 })).rows, byId = new Map(all.map((i) => [i.id, i] as const));
  const m = await facts(sql, db, co, month, all, [...bills, ...credits]);
  // A credit note a person accepted stands among the lines with a minus, as in every file (../../src/connections.ts).
  const lines = [...bills, ...credits].flatMap((b: BookedBill) => b.lines.map((l): Cell[] => [b.vendor, b.invoice_no, day(b.issue_date), day(b.due_date), b.currency, l.account, accountName(l.account, l.account_name, m.lang), l.cost_centre, l.vat_code, l.rate === null ? null : { n: String(l.rate), look: { format: "General", align: "right", indent: 2 } }, money(l.net_cents), money(l.vat_cents), l.vat_cents ? w.claimed[l.claimed] : null, b.status === "paid" ? day(paidOn(b)) : null, b.id]));
  const paid = m.paid.map((p): Cell[] => [day(p.on), p.supplier, p.invoice_no, p.currency, amount(p.total), p.approval, p.id]);
  const not = m.unpaid.map(({ stopped, unsure, why, row: r }): Cell[] => [unsure ? w.unsure : stopped ? w.stopped : w.to_pay, r.supplier, r.invoice_no, day(r.issue_date), day(r.due_date?.slice(0, 10)), r.currency, r.cents === null ? byId.get(r.id)?.total ?? "" : money(r.cents), why, r.id]);
  const open = [...needs.map((n): Cell[] => [n.invoice_id, n.vendor, n.invoice_no, day(n.issue_date), n.currency, amount(n.total), w.code]),
    ...[...held.map((id) => [id, w.held] as const), ...unaccepted.map((id) => [id, w.unaccepted] as const)].map(([id, why]): Cell[] => { const i = byId.get(id), d = i ? (JSON.parse(i.body_json) as { issue_date?: string }).issue_date : null; return [id, i?.vendor ?? "", i?.invoice_no ?? "", day(d), i?.currency ?? "", amount(i?.total ?? ""), why]; })];
  const column = (sheet: string, col: string, n: number): Range => ({ sheet, column: col, from: HEAD_ROW + 1, to: HEAD_ROW + Math.max(1, n) });
  const ofPaid = { amount: column(w.paid, "E", paid.length), currency: column(w.paid, "D", paid.length), on: column(w.paid, "A", paid.length) }, behind = figures(m, ofPaid);
  const sheets: Sheet[] = [
    front(m, behind, ofPaid, { amount: column(w.unpaid, "G", not.length), currency: column(w.unpaid, "F", not.length), stand: column(w.unpaid, "A", not.length) }),
    listed(m, w.lines, w.p_lines, "Lines", w.line_head, [30, 18, 14.5, 14, 9, 11, 34, 14, 10, 9, 15, 13, 14, 13, 13], lines, [9, 10, 11]),
    listed(m, w.paid, w.p_paid, "Paid", w.paid_head, [14, 36, 24, 10, 17, 16, 18], paid, [4]),
    listed(m, w.unpaid, w.p_unpaid, "NotPaid", w.unpaid_head, [18, 32, 20, 14.5, 14, 9, 16, 52, 13], not, [6]),
    listed(m, w.open, w.p_open, "NotHere", w.open_head, [13, 32, 20, 14.5, 9, 16, 60], open, [5]),
    about(m), behind.sheet,
  ];
  return { bytes: workbook(sheets, { title: `${w.page}, ${named(m).toLowerCase()} ${month.slice(0, 4)}, ${short(m.company)}`, table: { head: INK, on: ON, line: LINE } }), sheets, month: m };
}
