// "What Purser saved you": the statement a pilot company downloads at the end of its pilot, set like a private bank's:
// a header, the result as a sentence with its working, the month as working days, and the ledger of every finished
// invoice, on as many A4 pages as that takes. It lays out the figures it is given (cloud/src/savings.ts); of its own it
// adds up only what a reader can add up too: the ledger's lines. With nothing finished yet it says so.
//
// Pure: no I/O. The letters are our own (cloud/src/pdfLetters.gen.ts), put in with pdfkit's own objects, because the
// Worker's bundle has no font engine (cloud/wrangler.jsonc swaps fontkit for a stub). Deterministic: the dates are
// `asOf`, and the engraving is drawn from the SHA-256 of the figures, which is printed under it.
import { createHash } from "node:crypto";
import PDFDocument from "pdfkit";
import { PDF_CUTS, PDF_LETTERS } from "./pdfLetters.gen.js";
import { MIN_FINISHED, savedHeadline, type OwnRow, type SavedRow, type Savings } from "./savings.js";

export { savedHeadline };

type Lang = "en" | "nl";
type Cut = keyof typeof PDF_CUTS;
type How = SavedRow["how"];

const INK = "#0b1c2c", TEAL = "#007f78", RED = "#c22a0c", PAPER = "#fdfcf8", RULE = "#0b1c2c", HAIR = "#b9c4c8";
const PW = 595.28, PH = 841.89, L = 42, R = PW - 42, W = R - L;

/** The page's words. {x} is filled in; the plural words are picked by count. */
export const SAVINGS_PDF_WORDS = {
  en: {
    title: "What Purser saved you", test_money: "Test money", no_name: "Your company",
    engraved: "Drawn from the figures in this statement:",
    company: "Company", period: "Period", date: "Date", number: "Statement", no_period: "Nothing finished yet",
    back: "{x} a month back.", basis: "Projected to a whole month, from {n} practice {invoices}.", none: "No time saved on practice invoices.", early: "Not enough yet.",
    invoice: "invoice", invoices: "invoices",
    working: "The working", in_minutes: "minutes",
    a: "Your month by hand, {n} {invoices}", b: "Practice by hand, {n} {invoices}", c: "Saved on practice invoices",
    result: "Projected a month", in_hours: "In hours", none_finished: "No invoice of the test is finished yet", few: "A month needs {n} finished invoices.",
    ai: "Claude's part: {n} {reads}, {t} tokens", read: "read", reads: "reads",
    days: "Your month: {n} working days of 8 hours", by_hand: "By hand", left: "Left with Purser",
    col_date: "Date", col_supplier: "Supplier", col_invoice: "Invoice", col_amount: "Amount", col_how: "How it went", col_min: "Minutes", col_hand: "by hand", col_saved: "saved", col_ref: "Payment",
    alone: "Paid by Purser", signed: "Signed by you", held: "Held for you", held_short: "Held for you",
    total: "Total", missing: "{n} more finished {invoices} not listed here", empty: "No finished invoices.", empty_open: "No finished invoices. {n} still open.",
    carried: "Carried forward", brought: "Brought forward",
    refused: "Refused as possible fraud or a double bill, never paid: {n} {invoices}", refused_none: "Nothing was refused as possible fraud or a double bill.",
    how: "How we counted",
    note_told: "You told us that {n} {invoices} a month take you {t}: {m} minutes each.",
    note_counts: "An invoice Purser paid saves all of that. One you signed saves it less {s} {sign_minutes} to sign, which is our assumption. One held for you or turned down saves nothing, whatever happened next.", note_open: "{n} open {invoices} left out.",
    note_own: "Only practice invoices count here. Your own invoices are listed apart.", note_promise: "We round down. This is an estimate from a test on test money, not a promise.",
    sign_minute: "minute", sign_minutes: "minutes",
    own: "Your own invoices", own_sum: "{n} {invoices} put in", own_time: "Time saved on your own invoices: not measured yet.", own_none: "None of your own invoices went in.", own_line: "Your own invoices: {n}, from page {p}.",
    own_why: "A pilot pays test accounts only. You pay an invoice with a real account yourself, at your own bank.", own_unknown: "Supplier not known yet: check its bank account with the supplier before you pay.", col_found: "What Purser found",
    f_real_account: "Nothing wrong found, real account", f_new_supplier: "Checked, supplier not known yet", f_collected: "Your supplier collects this itself", f_stopped: "Possible fraud or a double bill", f_held: "Held for you to check", f_paid: "Paid on test money", f_rejected: "Turned down by you", f_open: "Not finished yet",
    page: "Page {n} of {of}", h: "h", min: "min",
  },
  nl: {
    title: "Wat Purser je bespaarde", test_money: "Testgeld", no_name: "Je bedrijf",
    engraved: "Getekend uit de cijfers van dit overzicht:",
    company: "Bedrijf", period: "Periode", date: "Datum", number: "Overzicht", no_period: "Nog niets afgerond",
    back: "{x} per maand terug.", basis: "Doorgerekend naar een hele maand, uit {n} oefen{invoices}.", none: "Geen tijd bespaard op oefenfacturen.", early: "Nog niet genoeg.",
    invoice: "factuur", invoices: "facturen",
    working: "De berekening", in_minutes: "minuten",
    a: "Je maand met de hand, {n} {invoices}", b: "Oefenen met de hand, {n} {invoices}", c: "Bespaard op oefenfacturen",
    result: "Doorgerekend per maand", in_hours: "In uren", none_finished: "Nog geen factuur uit de test is afgerond", few: "Voor een maand zijn {n} afgeronde facturen nodig.",
    ai: "Het deel van Claude: {n} {reads}, {t} tokens", read: "leesbeurt", reads: "leesbeurten",
    days: "Je maand: {n} werkdagen van 8 uur", by_hand: "Met de hand", left: "Over met Purser",
    col_date: "Datum", col_supplier: "Leverancier", col_invoice: "Factuur", col_amount: "Bedrag", col_how: "Hoe het ging", col_min: "Minuten", col_hand: "zelf", col_saved: "bespaard", col_ref: "Betaling",
    alone: "Purser betaalde", signed: "Jij tekende", held: "Voor je tegengehouden", held_short: "Tegengehouden",
    total: "Totaal", missing: "Nog {n} afgeronde {invoices}, hier niet vermeld", empty: "Geen afgeronde facturen.", empty_open: "Geen afgeronde facturen. Nog {n} open.",
    carried: "Transport naar volgende pagina", brought: "Transport van vorige pagina",
    refused: "Geweigerd als mogelijke fraude of dubbele factuur, nooit betaald: {n} {invoices}", refused_none: "Niets is geweigerd als mogelijke fraude of dubbele factuur.",
    how: "Zo telden we",
    note_told: "Je vertelde ons dat {n} {invoices} per maand je {t} kosten: {m} minuten per stuk.",
    note_counts: "Een factuur die Purser betaalde, bespaart dat helemaal. Een die jij tekende, bespaart dat op {s} {sign_minutes} tekenen na; dat is onze aanname. Een die voor je is tegengehouden of afgewezen bespaart niets, wat er daarna ook gebeurde.", note_open: "{n} open {invoices} niet meegeteld.",
    note_own: "Alleen oefenfacturen tellen hier mee. Je eigen facturen staan apart.", note_promise: "We ronden naar beneden af. Dit is een schatting uit een test met testgeld, geen belofte.",
    sign_minute: "minuut", sign_minutes: "minuten",
    own: "Je eigen facturen", own_sum: "{n} {invoices} ingediend", own_time: "Tijd bespaard op je eigen facturen: nog niet gemeten.", own_none: "Je deed er geen eigen facturen in.", own_line: "Je eigen facturen: {n}, vanaf pagina {p}.",
    own_why: "Een pilot betaalt alleen testrekeningen. Een factuur met een echte rekening betaal je zelf, bij je eigen bank.", own_unknown: "Leverancier nog niet bekend: controleer de rekening bij de leverancier voordat je betaalt.", col_found: "Wat Purser vond",
    f_real_account: "Niets mis, echte rekening", f_new_supplier: "Gecontroleerd, leverancier onbekend", f_collected: "Je leverancier schrijft dit zelf af", f_stopped: "Mogelijke fraude of dubbele factuur", f_held: "Voor jou om na te kijken", f_paid: "Betaald met testgeld", f_rejected: "Door jou afgewezen", f_open: "Nog niet klaar",
    page: "Pagina {n} van {of}", h: "u", min: "min",
  },
} as const;

const MONTHS: Record<Lang, string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  nl: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"],
};

const fill = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");
const ymd = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso)); return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? { y: m[1]!, m: Number(m[2]) - 1, d: Number(m[3]) } : null; };
const day = (iso: string, lang: Lang) => { const x = ymd(iso); return x ? `${x.d} ${MONTHS[lang][x.m]} ${x.y}` : ""; };
/** A ledger line's date: "3 Dec", with the year when the lines are of more than one. */
const shortDay = (iso: string, lang: Lang, year: boolean) => { const x = ymd(iso); return x ? `${x.d} ${MONTHS[lang][x.m]!.slice(0, 3)}${year ? ` ${x.y.slice(2)}` : ""}` : ""; };
/** "1–23 December 2026", with only as much of the first date as differs. */
const span = (p: { from: string; to: string }, lang: Lang) => {
  const a = ymd(p.from), b = ymd(p.to);
  if (!a || !b) return "";
  if (a.y !== b.y) return `${day(p.from, lang)} – ${day(p.to, lang)}`;
  return a.m !== b.m ? `${a.d} ${MONTHS[lang][a.m]} – ${day(p.to, lang)}` : a.d !== b.d ? `${a.d}–${day(p.to, lang)}` : day(p.to, lang);
};
const grouped = (n: number, lang: Lang) => String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, lang === "nl" ? "." : ",");
const point = (lang: Lang) => (lang === "nl" ? "," : ".");
/** One decimal; none when it is a whole number, unless a column asks for it. */
const decimal = (n: number, lang: Lang, always = false) => { const t = Math.round(Math.max(0, n) * 10); return grouped(Math.floor(t / 10), lang) + (always || t % 10 ? `${point(lang)}${t % 10}` : ""); };
const moneyOf = (c: number, lang: Lang) => `${c < 0 ? "−" : ""}${grouped(Math.floor(Math.abs(c) / 100), lang)}${point(lang)}${String(Math.abs(c) % 100).padStart(2, "0")}`;
/** A plain decimal ("420.55") as integer cents; anything else is null and is never added up. */
const centsOf = (s: string) => { const m = /^(-?)(\d{1,13})(?:\.(\d{1,2}))?$/.exec(String(s).trim()); return m ? (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"))) : null; };
/** "18 h 10 min": the exact time, to the minute. */
const exact = (minutes: number, lang: Lang) => {
  const w = SAVINGS_PDF_WORDS[lang], m = Math.max(0, Math.round(minutes)), h = Math.floor(m / 60), rest = m % 60;
  return [h ? `${grouped(h, lang)} ${w.h}` : "", rest || !h ? `${rest} ${w.min}` : ""].filter(Boolean).join(" ");
};

/** The statement's fingerprint: the SHA-256 of its figures, which the engraving is drawn from. */
export function savingsHash(o: { company: string; asOf: string; s: Savings }): string {
  const { s } = o;
  return createHash("sha256").update(JSON.stringify(["purser/savings/v2", o.company, o.asOf, s.told.invoices_per_month, s.told.minutes_per_month, s.told.minutes_per_invoice, s.sign_minutes,
    s.seen.alone, s.seen.signed, s.seen.held, s.seen.open, s.seen.total, s.saved_minutes, s.share, s.month && [s.month.before_minutes, s.month.after_minutes, s.month.saved_minutes],
    s.stopped.n, Object.entries(s.stopped.cents).sort(([a], [b]) => (a < b ? -1 : 1)), s.ai && [s.ai.reads, s.ai.tokens], s.period && [s.period.from, s.period.to],
    s.rows.map((r) => [r.date, r.supplier, r.invoice_no, r.amount, r.currency, r.how, r.saved_minutes, r.ref]),
    s.own_rows.map((r) => [r.date, r.supplier, r.invoice_no, r.amount, r.currency, r.found])])).digest("hex");
}

// ---- Letters ----

const CODE = new Map([...PDF_LETTERS.letters].map((c, i) => [c, PDF_LETTERS.first + i]));
/** Letters our typeface has not, that do not come apart into a plain one and an accent. */
const PLAIN: Record<string, string> = { ł: "l", Ł: "L", đ: "d", Đ: "D", ħ: "h", Ħ: "H", ŧ: "t", Ŧ: "T", "™": "", "‐": "-", "‑": "-" };
const base = new Map<string, string>();
const plain = (c: string) => { let b = base.get(c); if (b === undefined) base.set(c, (b = c.normalize("NFD")[0]!)); return b; };
/** Untrusted text: only letters the typeface has (an accent it lacks is dropped, its letter kept), on one line, capped. */
function safe(raw: string, max: number): string {
  const s = [...String(raw).slice(0, 400).normalize("NFC").replace(/\s+/g, " ")]
    .map((c) => (CODE.has(c) ? c : PLAIN[c] ?? [...c.normalize("NFKD")].filter((x) => CODE.has(x)).join(""))).join("").replace(/ +/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}
const readable = (s: string) => /[\p{L}\p{N}]/u.test(s);

const pairsOf = (cut: Cut) => new Map(Object.entries(PDF_CUTS[cut].kern).flatMap(([a, s]) => [...s.matchAll(/([^\d-])(-?\d+)/gu)].map((m) => [a + m[1]!, Number(m[2])] as const)));
const KERN: Record<Cut, Map<string, number>> = { text: pairsOf("text"), strong: pairsOf("strong") };

interface Type { size: number; cut?: Cut; color?: string; /** Between letters, in thousandths of the size. */ track?: number; /** Figures of one width, for a column. */ tab?: boolean; align?: "left" | "right" }
/** A line's bytes, and what is taken back after each: kerning and tracking, in thousandths. */
function shape(t: string, o: Type): { codes: number[]; adjust: number[]; width: number } {
  const cut = PDF_CUTS[o.cut ?? "text"], pairs = KERN[o.cut ?? "text"], codes: number[] = [], adjust: number[] = [], cs = [...t];
  let width = 0;
  cs.forEach((c, i) => {
    const code = o.tab && c >= "0" && c <= "9" ? PDF_LETTERS.tabular + Number(c) : CODE.get(c) ?? CODE.get(" ")!;
    const next = cs[i + 1], k = next === undefined ? 0 : (o.track ?? 0) + (pairs.get(plain(c) + plain(next)) ?? 0);
    codes.push(code); adjust.push(k); width += cut.widths[code - PDF_LETTERS.first]! + k;
  });
  return { codes, adjust, width: width * o.size / 1000 };
}
const widthOf = (t: string, o: Type) => shape(t, o).width;

/** A text's lines at a width. A last line of one word takes the word before it along. */
function wrap(t: string, width: number, o: Type): string[] {
  const lines: string[][] = [[]];
  for (const word of t.split(" ")) {
    const now = lines[lines.length - 1]!;
    if (now.length && widthOf([...now, word].join(" "), o) > width) lines.push([word]); else now.push(word);
  }
  const last = lines[lines.length - 1]!, before = lines[lines.length - 2];
  if (before && last.length === 1 && before.length > 2) last.unshift(before.pop()!);
  return lines.map((l) => l.join(" "));
}
/** A text cut to a width; `middle` keeps its end too, for a reference a person looks up. */
function clip(t: string, width: number, o: Type, middle = false): string {
  if (widthOf(t, o) <= width) return t;
  const cs = [...t];
  for (let n = cs.length - 1; n > 0; n--) {
    const tail = middle ? Math.floor(n / 2) : 0, s = `${cs.slice(0, n - tail).join("").trimEnd()}…${tail ? cs.slice(-tail).join("") : ""}`;
    if (widthOf(s, o) <= width) return s;
  }
  return "…";
}
/** The largest size at which a text fits a width, down to `min`. */
const sized = (t: string, width: number, o: Type, min: number): Type => { let size = o.size; while (size > min && widthOf(t, { ...o, size }) > width) size -= 0.25; return { ...o, size }; };

// ---- The engraving: a hash in, fine lines out ----

const two = (v: number) => String(Math.round(v * 100) / 100);
/** A smooth curve through points with their slopes, as PDF path operators. */
function curve(p: [number, number, number, number][]): string {
  let out = `${two(p[0]![0])} ${two(p[0]![1])} m`;
  for (let i = 1; i < p.length; i++) { const [a, b, da, db] = p[i - 1]!, [c, d, dc, dd] = p[i]!; out += `\n${two(a + da / 3)} ${two(b + db / 3)} ${two(c - dc / 3)} ${two(d - dd / 3)} ${two(c)} ${two(d)} c`; }
  return `${out} S\n`;
}
/** The band along the top edge: two braids of lines that cross, each beaded in the hash's own rhythm. */
function band(h: number[], w: number, height: number): string {
  const TAU = Math.PI * 2, STEPS = 96, q = (i: number) => h[i]! / 255 * TAU;
  const braids = [
    { lines: 22, waves: 9 + h[0]! % 5, beads: 3 + h[1]! % 4, turn: 1, a: q(2), b: q(3), depth: .5 + h[4]! / 255 * .3 },
    { lines: 22, waves: 13 + h[5]! % 6, beads: 4 + h[6]! % 5, turn: -1, a: q(7), b: q(8), depth: .5 + h[9]! / 255 * .3 },
  ];
  let out = "";
  for (const g of braids) for (let i = 0; i < g.lines; i++) {
    const f = i / g.lines * TAU, k = TAU * g.waves, m = TAU * g.beads / 2, A = height / 2 * .94;
    out += curve(Array.from({ length: STEPS + 1 }, (_, j) => {
      const u = j / STEPS, env = 1 - g.depth * (1 + Math.cos(2 * m * u + g.b)) / 2, denv = g.depth * m * Math.sin(2 * m * u + g.b);
      const s = Math.sin(k * u * g.turn + g.a + f), ds = k * g.turn * Math.cos(k * u * g.turn + g.a + f);
      return [u * w, height / 2 + A * env * s, w / STEPS, A * (denv * s + env * ds) / STEPS] as [number, number, number, number];
    }));
  }
  return out;
}
// ---- The page ----

class Sheet {
  readonly doc: PDFKit.PDFDocument;
  readonly done: Promise<Buffer>;
  private readonly fonts: Record<Cut, PDFKit.PDFKitReference>;
  private plate: PDFKit.PDFKitReference | null = null;
  constructor(title: string, lang: Lang, at: Date) {
    this.doc = new PDFDocument({ size: "A4", margin: 0, lang, displayTitle: true, autoFirstPage: false, info: { Title: title, Author: "Purser", Creator: "Purser", Producer: "Purser", CreationDate: at, ModDate: at } });
    const chunks: Buffer[] = [];
    this.doc.on("data", (c: Buffer) => chunks.push(c));
    this.done = new Promise((res, rej) => { this.doc.on("end", () => res(Buffer.concat(chunks))); this.doc.on("error", rej); });
    this.fonts = { text: this.font("text"), strong: this.font("strong") };
  }
  /** A letter program as the PDF's own font object: one byte a letter, and what each byte says when it is copied out. */
  private font(cut: Cut): PDFKit.PDFKitReference {
    const { doc } = this, c = PDF_CUTS[cut], L0 = PDF_LETTERS, name = `PURSER+${c.name}`;
    const file = doc.ref({ Length1: c.bytes, Filter: "FlateDecode" });
    file.end(Buffer.from(c.file, "base64"));
    const about = doc.ref({ Type: "FontDescriptor", FontName: name, Flags: 4, FontBBox: [-300, L0.descent, 1300, L0.ascent], ItalicAngle: 0, Ascent: L0.ascent, Descent: L0.descent, CapHeight: L0.cap, StemV: cut === "text" ? 80 : 120, FontFile2: file });
    about.end(""); // no stream: an empty chunk writes none
    const says = [...L0.letters, ..."0123456789"].map((ch, i) => `<${(L0.first + i).toString(16).padStart(2, "0")}> <${ch.charCodeAt(0).toString(16).padStart(4, "0")}>`), blocks: string[] = [];
    for (let i = 0; i < says.length; i += 100) { const b = says.slice(i, i + 100); blocks.push(`${b.length} beginbfchar\n${b.join("\n")}\nendbfchar`); }
    const map = doc.ref({});
    map.end(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n${blocks.join("\n")}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`);
    const f = doc.ref({ Type: "Font", Subtype: "TrueType", BaseFont: name, FirstChar: L0.first, LastChar: L0.first + c.widths.length - 1, Widths: c.widths, FontDescriptor: about, ToUnicode: map });
    f.end("");
    return f;
  }
  page(): void {
    this.doc.addPage({ size: "A4", margin: 0 });
    this.doc.rect(0, 0, PW, PH).fill(PAPER);
    this.doc.page.fonts.PurserText = this.fonts.text;
    this.doc.page.fonts.PurserStrong = this.fonts.strong;
  }
  /** One line of text, its baseline on y; x is its left edge, or its right edge with align "right". Answers its width. */
  text(t: string, x: number, y: number, o: Type): number {
    const { codes, adjust, width } = shape(t, o), x0 = o.align === "right" ? x - width : x;
    let run = "", parts = "";
    codes.forEach((c, i) => { run += c.toString(16).padStart(2, "0"); if (adjust[i]) { parts += `<${run}>${-adjust[i]!}`; run = ""; } });
    if (run) parts += `<${run}>`;
    this.doc.fillColor(o.color ?? INK);
    this.doc.addContent(`BT /${o.cut === "strong" ? "PurserStrong" : "PurserText"} ${two(o.size)} Tf 1 0 0 -1 ${two(x0)} ${two(y)} Tm [${parts}] TJ ET`);
    return width;
  }
  rule(x0: number, x1: number, y: number, weight = .5, color = RULE): void { this.doc.moveTo(x0, y).lineTo(x1, y).lineWidth(weight).strokeColor(color).stroke(); }
  /** The engraving, across the page: its lines once in the file, however often they are printed. */
  engraving(y: number, height: number, alpha: number, h: number[]): void {
    const { doc } = this;
    if (!this.plate) { this.plate = doc.ref({ Type: "XObject", Subtype: "Form", BBox: [0, -1, W, 27], Resources: {} }); this.plate.end(`.28 w 1 j\n${band(h, W, 26)}`); }
    doc.page.xobjects.PurserBand = this.plate;
    doc.save().translate(L, y).scale(1, height / 26).strokeColor(TEAL, alpha).addContent("/PurserBand Do");
    doc.restore();
  }
  /** The mark's feather (docs/assets/brand/purser-mark.svg), 24 units wide, scaled to `size`. */
  feather(x: number, y: number, size: number): void {
    const { doc } = this;
    doc.save().translate(x, y).scale(size / 24).lineWidth(1.7).lineCap("round").lineJoin("round").strokeColor(INK);
    doc.path("M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z").stroke();
    doc.path("M16 8 2 22").stroke().path("M17.5 15H9M20.2 10.5h-6.7").stroke();
    doc.restore();
  }
}

/** The ledger's columns: left edges, or right edges for figures. A single currency is named once, in the head. */
const columns = (years: boolean, single: boolean) => {
  const amount = L + 297, invoice = amount - (single ? 122 : 142);
  return { date: L, supplier: L + (years ? 49 : 38), invoice, currency: amount - 72, amount, how: amount + 12, hand: L + 409, saved: L + 451, ref: L + 463 };
};
const LINE_H = 14, SUB_H = 16;
const BODY: Type = { size: 9 }, HEAD: Type = { size: 8, cut: "strong" }, FIG: Type = { size: 9, tab: true };

interface Sums { n: number; hand: number; saved: number; /** Null once an amount could not be read: then no sum is shown. */ cents: Map<string, number> | null }
const none = (): Sums => ({ n: 0, hand: 0, saved: 0, cents: new Map() });
function add(t: Sums, r: SavedRow, hand: number): void {
  const c = centsOf(r.amount), cur = safe(r.currency, 5);
  t.n++; t.hand += hand; t.saved += r.saved_minutes;
  if (c === null) t.cents = null; else t.cents?.set(cur, (t.cents.get(cur) ?? 0) + c);
}
type Entry = { kind: "row"; row: SavedRow } | { kind: "sum"; how: How | null; sums: Sums };
/** A sum's amounts, a line each: one currency is never added to another. */
const amounts = (t: Sums): [string, number][] => [...(t.cents ?? new Map<string, number>())].sort(([a], [b]) => (a < b ? -1 : 1));
const heightOf = (e: Entry) => (e.kind === "row" ? LINE_H : (e.how ? SUB_H : SUB_H + 15) + Math.max(0, amounts(e.sums).length - 1) * 12);

/** The PDF. Every figure on it is one of `s`, that figure in hours and minutes, or a sum of the lines it stands under. */
export function savingsPdf(o: { company: string; lang: Lang; asOf: string; s: Savings }): Promise<Buffer> {
  const { lang, s } = o, w = SAVINGS_PDF_WORDS[lang], named = safe(o.company, 80), company = readable(named) ? named : w.no_name;
  const hash = savingsHash(o), H = [...Buffer.from(hash, "hex")];
  const sheet = new Sheet(`${w.title}: ${company}`, lang, new Date(o.asOf)), { doc } = sheet;
  const n = (v: number) => grouped(v, lang), invoices = (v: number) => (v === 1 ? w.invoice : w.invoices);
  const each = s.told.minutes_per_invoice, finished = s.seen.alone + s.seen.signed + s.seen.held, month = s.share === null || finished < MIN_FINISHED ? null : s.month;
  const before = Math.round(s.month?.before_minutes ?? s.told.minutes_per_month), saved = month ? Math.max(0, Math.round(month.saved_minutes)) : 0, after = Math.max(0, before - saved);

  // The ledger, first as lines, so that every page knows how many there are.
  const entries: Entry[] = [], total = none();
  for (const how of ["alone", "signed", "held"] as const) {
    const rows = s.rows.filter((r) => r.how === how).map((row, i) => ({ row, i })).sort((a, b) => (a.row.date < b.row.date ? -1 : a.row.date > b.row.date ? 1 : a.i - b.i)), sums = none();
    for (const { row } of rows) { entries.push({ kind: "row", row }); add(sums, row, each); add(total, row, each); }
    if (rows.length) entries.push({ kind: "sum", how, sums });
  }
  if (entries.length) entries.push({ kind: "sum", how: null, sums: total });
  const refusedSums = Object.entries(s.stopped.cents).filter(([, c]) => c > 0).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, c]) => `${safe(k, 5)} ${moneyOf(c, lang)}`);
  // An amount never breaks between its currency and its figure.
  const refusedLines: string[] = [];
  if (s.stopped.n > 0) for (const x of refusedSums) {
    const now = refusedLines[refusedLines.length - 1], joined = now === undefined ? x : `${now}; ${x}`;
    if (now !== undefined && widthOf(joined, { ...BODY, cut: "strong", tab: true }) <= W) refusedLines[refusedLines.length - 1] = joined; else refusedLines.push(x);
  }
  const missing = finished - s.rows.length;
  const COL = columns(new Set(s.rows.map((r) => r.date.slice(0, 4))).size > 1, new Set(s.rows.map((r) => safe(r.currency, 5))).size === 1);
  const years = COL.supplier > L + 40, only = COL.amount - COL.invoice === 122 ? safe(s.rows[0]!.currency, 5) : "";
  const carryH = LINE_H + Math.max(0, amounts(total).length - 1) * 12;
  const after_ledger = 35 + refusedLines.length * 13 + (missing > 0 && s.rows.length ? 13 : 0);

  const notes = [fill(w.note_told, { n: n(s.told.invoices_per_month), invoices: invoices(s.told.invoices_per_month), t: exact(s.told.minutes_per_month, lang), m: decimal(each, lang) }),
    fill(w.note_counts, { s: decimal(s.sign_minutes, lang), sign_minutes: s.sign_minutes === 1 ? w.sign_minute : w.sign_minutes }),
    s.seen.open > 0 ? fill(w.note_open, { n: n(s.seen.open), invoices: invoices(s.seen.open) }) : "", w.note_own, w.note_promise].filter(Boolean).join(" ");
  const noteLines = wrap(notes, W - 110, BODY), FOOT = PH - 30, notesTop = FOOT - 20 - noteLines.length * 12.5;

  const FIRST_TOP = 362, NEXT_TOP = 134, bottom = (p: number) => (p === 0 ? notesTop - 12 : FOOT - 22);
  const pages: Entry[][] = [[]];
  let y = FIRST_TOP;
  entries.forEach((e, i) => {
    // A sum never stands alone at the top of a page: the line before it comes along, and the total its last group's sum.
    let need = heightOf(e), j = i;
    while (entries[j + 1]?.kind === "sum") need += heightOf(entries[++j]!);
    need += j === entries.length - 1 ? after_ledger : carryH + 4;
    if (y + need > bottom(pages.length - 1) && pages[pages.length - 1]!.length && !(e.kind === "sum")) { pages.push([]); y = NEXT_TOP + carryH; }
    pages[pages.length - 1]!.push(e);
    y += heightOf(e);
  });

  // The last page never holds a line or two alone: it takes some of the page before.
  const last = pages[pages.length - 1]!, prior = pages[pages.length - 2], rowsIn = (x: Entry[]) => x.filter((e) => e.kind === "row").length;
  while (prior && ((rowsIn(last) < 6 && rowsIn(prior) > 12) || last[0]!.kind === "sum")) last.unshift(prior.pop()!);

  // The company's own invoices, on pages of their own after the ledger: counted, never a saving.
  const OWN_FIRST = 196, ownPages: OwnRow[][] = [];
  for (let i = 0, room = Math.floor((FOOT - 60 - OWN_FIRST) / LINE_H); i < s.own_rows.length; i += room, room = Math.floor((FOOT - 60 - NEXT_TOP) / LINE_H)) ownPages.push(s.own_rows.slice(i, i + room));
  const pageCount = pages.length + ownPages.length;

  const running = none();
  const sumLine = (label: string, t: Sums, at: number, cut: Cut) => {
    sheet.text(label, COL.date, at, { ...BODY, cut });
    amounts(t).forEach(([cur, c], i) => amount(cur, moneyOf(c, lang), at + i * 12, cut));
    sheet.text(decimal(t.hand, lang, true), COL.hand, at, { ...FIG, cut, align: "right" });
    sheet.text(decimal(t.saved, lang, true), COL.saved, at, { ...FIG, cut, align: "right" });
  };
  function amount(cur: string, figure: string, at: number, cut: Cut = "text"): void {
    const f = sized(figure, COL.amount - COL.currency - (cur === only ? 4 : 22), { ...FIG, cut }, 7.5);
    if (cur !== only) sheet.text(cur, COL.currency, at, { ...BODY, cut });
    sheet.text(figure, COL.amount, at, { ...f, align: "right" });
  }
  const countOf = (label: string, k: number) => `${label}, ${n(k)} ${invoices(k)}`;

  const top = (p: number) => {
    sheet.page();
    // The engraving and what it is drawn from.
    sheet.engraving(24, 26, .9, H);
    sheet.rule(L, R, 22, .5, TEAL); sheet.rule(L, R, 52, .5, TEAL);
    sheet.text(w.engraved, L, 62, { size: 7.5 });
    const small: Type = { size: 7.5, tab: true }, groups = hash.match(/.{4}/g)!, from = L + 158, room = (R - from - groups.reduce((a, g) => a + widthOf(g, small), 0)) / (groups.length - 1);
    groups.reduce((x, g) => x + sheet.text(g, x, 62, small) + room, from);

    if (p > 0) {
      sheet.feather(L - 1, 78, 13);
      sheet.text("Purser", L + 17, 89, { size: 10, cut: "strong" });
      sheet.text(`${w.title}, ${clip(company, 220, BODY)}`, L + 110, 89, BODY);
      sheet.text(hash.slice(0, 8).toUpperCase(), R, 89, { ...BODY, tab: true, align: "right" });
    }
  };
  const foot = (p: number) => {
    sheet.text(`Purser, ${w.test_money.toLowerCase()}`, L, FOOT + 4, { size: 8 });
    sheet.text(fill(w.page, { n: n(p + 1), of: n(pageCount) }), R, FOOT + 4, { size: 8, align: "right" });
  };

  pages.forEach((lines, p) => {
    top(p);
    if (p === 0) first();
    let at = p === 0 ? FIRST_TOP : NEXT_TOP;
    heads(at - 10);
    const carry = () => LINE_H + Math.max(0, amounts(running).length - 1) * 12;
    if (p > 0) { sumLine(w.brought, running, at + LINE_H - 4, "text"); at += carry(); sheet.rule(L, R, at, .35, HAIR); }
    if (!entries.length) emptyLedger(at);
    for (const e of lines) {
      if (e.kind === "row") { at += LINE_H; row(e.row, at - 4); add(running, e.row, each); sheet.rule(L, R, at, .35, HAIR); continue; }
      const extra = Math.max(0, amounts(e.sums).length - 1) * 12;
      if (e.how) {
        sheet.rule(L, R, at, .5);
        sumLine(countOf(w[e.how], e.sums.n), e.sums, at + 11.5, "strong");
        at += SUB_H + extra; sheet.rule(L, R, at, .5);
      } else {
        // The total as an accountant closes it, a rule above and two below, on the same engraving, as a cheque's amount is.
        sheet.engraving(at + 1.5, 24 + extra, .2, H);
        sumLine(countOf(w.total, e.sums.n), e.sums, at + 16.5, "strong");
        at += SUB_H + 11 + extra;
        sheet.rule(L, R, at, .6); sheet.rule(L, R, at + 2.6, .6);
        at += 4;
      }
    }
    if (p < pages.length - 1) { sheet.rule(L, R, at, .5); sumLine(w.carried, running, at + LINE_H - 4, "text"); at += carry(); sheet.rule(L, R, at, .5); }
    else closing(at + 18);

    if (p === 0) {
      sheet.rule(L, R, notesTop - 4, .5);
      sheet.text(w.how, L, notesTop + 10, { ...BODY, cut: "strong" });
      noteLines.forEach((t, i) => sheet.text(t, L + 110, notesTop + 10 + i * 12.5, BODY));
    }
    foot(p);
  });
  ownPages.forEach((rows, k) => { top(pages.length + k); ownPage(rows, k); foot(pages.length + k); });
  doc.end();
  return sheet.done;

  function heads(at: number): void {
    sheet.rule(L, R, at - 21, 1);
    for (const [t, x] of [[w.col_date, COL.date], [w.col_supplier, COL.supplier], [w.col_invoice, COL.invoice], [w.col_how, COL.how], [w.col_ref, COL.ref]] as const) sheet.text(t, x, at + 2, HEAD);
    for (const [t, x, dy] of [[only ? `${w.col_amount}, ${only}` : w.col_amount, COL.amount, 0], [w.col_hand, COL.hand, 0], [w.col_saved, COL.saved, 0], [w.col_min, COL.hand, 9.5], [w.col_min, COL.saved, 9.5]] as const) sheet.text(t, x, at + 2 - dy, { ...HEAD, align: "right" });
    sheet.rule(L, R, at + 10, .5);
  }
  function row(r: SavedRow, at: number): void {
    const c = centsOf(r.amount), ref = r.ref === null ? "" : safe(r.ref, 60);
    sheet.text(shortDay(r.date, lang, years), COL.date, at, FIG);
    const cell = (t: string, x: number, width: number, o: Type, min: number, middle: boolean) => { const z = sized(t, width, o, min); sheet.text(clip(t, width, z, middle), x, at, z); };
    cell(safe(r.supplier, 80) || "–", COL.supplier, COL.invoice - COL.supplier - 7, BODY, 8, false);
    cell(safe(r.invoice_no, 40) || "–", COL.invoice, (only ? COL.amount - 52 : COL.currency) - COL.invoice - 5, BODY, 8, true);
    if (c === null) sheet.text(clip(safe(r.amount, 20), COL.amount - COL.currency, BODY), COL.amount, at, { ...BODY, align: "right" }); else amount(safe(r.currency, 5), moneyOf(c, lang), at);
    sheet.text(r.how === "held" ? w.held_short : w[r.how], COL.how, at, BODY);
    sheet.text(decimal(each, lang, true), COL.hand, at, { ...FIG, align: "right" });
    sheet.text(decimal(r.saved_minutes, lang, true), COL.saved, at, { ...FIG, align: "right" });
    cell(ref || "–", COL.ref, R - COL.ref, FIG, 7.5, true);
  }
  /** Nothing finished: the ledger's lines stand ready, and are ruled through, as unused space in a ledger is. */
  function emptyLedger(at: number): void {
    sheet.text(s.seen.open > 0 ? fill(w.empty_open, { n: n(s.seen.open) }) : w.empty, L, at + LINE_H - 4, BODY);
    for (let i = 1; i <= 14; i++) sheet.rule(L, R, at + i * LINE_H, .35, HAIR);
    doc.moveTo(L, at + 14 * LINE_H).lineTo(R, at + LINE_H).lineWidth(.5).strokeColor(INK).stroke();
  }
  function closing(at: number): void {
    if (!entries.length) at += 14 * LINE_H;
    if (missing > 0 && s.rows.length) { sheet.text(fill(w.missing, { n: n(missing), invoices: invoices(missing) }), L, at, BODY); at += 13; }
    if (s.stopped.n > 0) {
      const said = sheet.text(fill(w.refused, { n: n(s.stopped.n), invoices: invoices(s.stopped.n) }), L, at, BODY);
      const beside = refusedLines.length === 1 && said + 8 + widthOf(refusedLines[0]!, { ...BODY, cut: "strong", tab: true }) <= W;
      refusedLines.forEach((t, i) => sheet.text(t, beside ? L + said + 8 : L, beside ? at : at + 13 + i * 13, { ...BODY, cut: "strong", color: RED, tab: true }));
    } else sheet.text(w.refused_none, L, at, BODY);
    at += 13 + (s.stopped.n > 0 && !(refusedLines.length === 1) ? refusedLines.length * 13 : 0);
    sheet.text(s.own.total ? `${fill(w.own_line, { n: n(s.own.total), p: n(pages.length + 1) })} ${w.own_time}` : w.own_none, L, at, { ...BODY, cut: "strong" });
  }

  /** A page of the company's own invoices: each with what Purser found, and no minutes, because none were measured. */
  function ownPage(rows: OwnRow[], k: number): void {
    const X = { date: L, supplier: L + 49, invoice: L + 190, currency: L + 285, amount: L + 352, found: L + 366 };
    let at = NEXT_TOP;
    if (k === 0) {
      sheet.text(w.own, L - 1, 128, { size: 22, track: -12 });
      sheet.text(`${fill(w.own_sum, { n: n(s.own.total), invoices: invoices(s.own.total) })}. ${w.own_time}`, L, 146, { ...BODY, cut: "strong" });
      const said = [s.own.clean + s.own.unknown ? w.own_why : "", s.own.unknown ? w.own_unknown : ""].filter(Boolean);
      said.forEach((t, i) => sheet.text(t, L, 158 + i * 12, BODY));
      at = OWN_FIRST;
    }
    sheet.rule(L, R, at - 22, 1);
    for (const [t, x] of [[w.col_date, X.date], [w.col_supplier, X.supplier], [w.col_invoice, X.invoice], [w.col_found, X.found]] as const) sheet.text(t, x, at - 8, HEAD);
    sheet.text(w.col_amount, X.amount, at - 8, { ...HEAD, align: "right" });
    sheet.rule(L, R, at, .5);
    const cell = (t: string, x: number, width: number, o: Type, middle: boolean) => { const z = sized(t, width, o, 7.5); sheet.text(clip(t, width, z, middle), x, at - 4, z); };
    for (const r of rows) {
      const c = centsOf(r.amount), bad = r.found === "stopped";
      at += LINE_H;
      sheet.text(shortDay(r.date, lang, true), X.date, at - 4, FIG);
      cell(safe(r.supplier, 80) || "–", X.supplier, X.invoice - X.supplier - 7, BODY, false);
      cell(safe(r.invoice_no, 40) || "–", X.invoice, X.currency - X.invoice - 6, BODY, true);
      if (c !== null) sheet.text(safe(r.currency, 5), X.currency, at - 4, BODY);
      sheet.text(c === null ? clip(safe(r.amount, 20), 60, BODY) : moneyOf(c, lang), X.amount, at - 4, { ...sized(c === null ? "" : moneyOf(c, lang), X.amount - X.currency - 22, FIG, 7), align: "right" });
      cell(w[`f_${r.found}`], X.found, R - X.found, { ...BODY, ...(bad ? { color: RED } : {}) }, false);
      sheet.rule(L, R, at, .35, HAIR);
    }
    if (k < ownPages.length - 1) return;
    // The sum per currency; none once an amount could not be read, as in the ledger.
    const sums = new Map<string, number>();
    for (const r of s.own_rows) { const c = centsOf(r.amount); if (c === null) return; const cur = safe(r.currency, 5); sums.set(cur, (sums.get(cur) ?? 0) + c); }
    const t = [...sums].sort(([a], [b]) => (a < b ? -1 : 1)).map(([cur, c]) => `${cur} ${moneyOf(c, lang)}`).join("; ");
    sheet.text(`${w.total}, ${n(s.own.total)} ${invoices(s.own.total)}`, L, at + 13, { ...BODY, cut: "strong" });
    sheet.text(clip(t, 200, { ...BODY, cut: "strong" }), X.amount, at + 13, { ...BODY, cut: "strong", tab: true, align: "right" });
    sheet.rule(L, R, at + 19, .6); sheet.rule(L, R, at + 21.6, .6);
  }

  /** The first page above the ledger: whose statement it is, the result, its working and the month as days. */
  function first(): void {
    sheet.feather(L - 1, 80, 16);
    sheet.text("Purser", L + 20, 93, { size: 12, cut: "strong", track: -8 });
    sheet.text(w.title, L + 110, 93, { size: 12 });
    sheet.text(w.test_money, R, 93, { size: 12, align: "right" });
    sheet.rule(L, R, 104, .5);
    const fields: [string, string, number, number][] = [[w.company, company, L, 200], [w.period, (s.period && span(s.period, lang)) || w.no_period, L + 205, 130], [w.date, day(o.asOf, lang), L + 345, 96], [w.number, hash.slice(0, 8).toUpperCase(), L + 451, 60]];
    for (const [k, v, x, width] of fields) {
      sheet.text(k, x, 117, { size: 8 });
      const t = sized(v, width, { size: 9.5, cut: "strong" }, 8);
      sheet.text(clip(v, width, t), x, 130, t);
    }
    sheet.rule(L, R, 138, .5);

    const head = savedHeadline(saved, lang), said = !month ? w.early : saved > 0 ? fill(w.back, { x: `${head.figure} ${head.unit}`.trim() }) : w.none;
    sheet.text(said, L - 2, 183, sized(said, W, { size: 38, track: -24 }, 20));
    // From how many the month was projected, right under it: one invoice says less than sixty.
    if (month && saved > 0) sheet.text(fill(w.basis, { n: n(finished), invoices: invoices(finished) }), L, 201, { ...BODY, cut: "strong" });

    // The working, as a sum a reader can redo.
    const wx = L + 292, top = 214;
    sheet.text(w.working, wx, top, HEAD); sheet.text(w.in_minutes, R, top, { ...HEAD, align: "right" });
    sheet.rule(wx, R, top + 5, .5);
    const frac = widthOf(`${point(lang)}0`, FIG);
    const sum = (k: string, t: string, v: number | null, at: number, cut: Cut = "text") => {
      sheet.text(k, wx, at, { ...BODY, cut });
      sheet.text(t, wx + (k ? 16 : 0), at, sized(t, R - wx - 58, { ...BODY, cut }, 7.5));
      if (v === null) return;
      const f = decimal(v, lang), whole = !f.includes(point(lang)) || Math.round(v * 10) % 10 === 0;
      sheet.text(f, whole ? R - frac : R, at, { ...FIG, cut, align: "right" });
    };
    sum("A", fill(w.a, { n: n(s.told.invoices_per_month), invoices: invoices(s.told.invoices_per_month) }), before, top + 18);
    if (finished) {
      sum("B", fill(w.b, { n: n(finished), invoices: invoices(finished) }), finished * each, top + 32);
      sum("C", w.c, s.saved_minutes, top + 46);
    }
    if (month) {
      sheet.rule(R - 52, R, top + 51, .5);
      sheet.text("A × C ÷ B", wx, top + 63, { ...BODY, cut: "strong" });
      sheet.text(w.result, wx + 54, top + 63, { ...BODY, cut: "strong" });
      sheet.text(n(saved), R - frac, top + 63, { ...FIG, cut: "strong", align: "right" });
      sheet.rule(R - 52, R, top + 68, .6); sheet.rule(R - 52, R, top + 70, .6);
      sheet.text(w.in_hours, wx + 54, top + 82, BODY); sheet.text(exact(saved, lang), R, top + 82, { ...BODY, align: "right" });
    } else if (finished) { const few = fill(w.few, { n: n(MIN_FINISHED) }); sheet.text(few, wx, top + 63, sized(few, R - wx, BODY, 7.5)); }
    else sheet.text(w.none_finished, wx, top + 32, BODY);
    if (s.ai) sheet.text(fill(w.ai, { n: n(s.ai.reads), reads: s.ai.reads === 1 ? w.read : w.reads, t: n(s.ai.tokens) }), wx, top + (month ? 98 : finished ? 79 : 46), sized(fill(w.ai, { n: n(s.ai.reads), reads: w.reads, t: n(s.ai.tokens) }), R - wx, BODY, 7.5));

    days(L, top, 262);
  }
  /** The month as working days of eight hours: what the invoices take by hand in outline, what is left filled in. */
  function days(x: number, top: number, width: number): void {
    const DAY = 480, count = Math.max(21, Math.ceil(before / DAY)), pitch = width / count, gap = pitch > 6 ? 2 : 0, high = 58, floor = top + 82;
    sheet.text(fill(w.days, { n: n(count) }), x, top, HEAD);
    sheet.rule(x, x + width, top + 5, .5);
    const col = (minutes: number, paint: (cx: number, h: number) => void) => { for (let i = 0; i * DAY < minutes; i++) paint(x + i * pitch, high * Math.min(1, (minutes - i * DAY) / DAY)); };
    if (month) col(after, (cx, h) => doc.rect(cx, floor - h, pitch - gap, h).fill(TEAL));
    col(before, (cx, h) => doc.rect(cx + .3, floor - h, pitch - gap - .6, h).lineWidth(.6).strokeColor(INK).stroke());
    for (let i = 0; i < count && pitch > 6; i++) {
      sheet.rule(x + i * pitch, x + (i + 1) * pitch - gap, floor, .6);
      if (i === 0 || (i + 1) % 5 === 0 || i === count - 1) { const t = String(i + 1), o8: Type = { size: 7.5 }; sheet.text(t, x + i * pitch + (pitch - gap - widthOf(t, o8)) / 2, floor + 10, o8); }
    }
    if (pitch <= 6) sheet.rule(x, x + width, floor, .6);
    // Named where they stand: beside the days when there is room, else above them.
    const used = Math.ceil(before / DAY) * pitch, room = width - used - 14, a = `${w.by_hand}, ${exact(before, lang)}`, b = `${w.left}, ${exact(after, lang)}`;
    if (room > 120) {
      const lx = x + used + 14;
      sheet.rule(x + used, x + width, floor - high, .35, HAIR); sheet.text(`8 ${w.h}`, x + width, floor - high + 9, { size: 7.5, align: "right" });
      sheet.rule(x + used, lx - 4, floor - high + 9, .5); sheet.text(a, lx, floor - high + 12, BODY);
      if (month && after > 0) {
        const end = x + Math.ceil(after / DAY) * pitch - gap - 3, ly = floor - 6;
        doc.circle(end, ly, 1.3).fill(PAPER);
        doc.moveTo(end, ly).lineTo(lx - 4, ly).lineWidth(.5).strokeColor(TEAL).stroke();
      }
      if (month) sheet.text(b, lx, floor - 3, { ...BODY, cut: "strong", color: TEAL });
    } else {
      sheet.text(a, x, floor - high - 9, BODY);
      if (month) sheet.text(b, x + width, floor - high - 9, { ...BODY, cut: "strong", color: TEAL, align: "right" });
    }
  }
}
