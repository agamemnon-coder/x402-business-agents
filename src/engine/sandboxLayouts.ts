// How the practice invoices look (29 Dec 2026, the owner: "I want to see real invoices, not fake slick ones"): eight layouts, as
// small and middle-sized suppliers really send them, one for each supplier and always the same one (src/sandbox/houses.ts):
//
//   letter    a German or Austrian business letter: address window, fold marks, article numbers, columns in the foot
//   waybill   a carrier's bill off an old transport program: boxes, typewriter letters, plate, consignment note, weights
//   word      a cleaning firm's invoice typed in Word
//   utility   water or power: meter readings, a period, a slip to pay from; the power firm's goes on to a second page
//   receipt   a software firm's: small grey labels, one table
//   conseil   a French consultant's, with the firm's particulars down the side
//   partner   a British partnership's, with a slip to cut off
//   plain     a typed or submitted invoice, as a bookkeeping program prints it (any length, over as many pages as it needs)
//
// Every value the reading needs is text, and its label stands on its own line with it: Purser's reader takes the page's
// runs in the order they are drawn, those at one height as one line (src/ap/pdfText.ts). So each layout draws a line from
// left to right and a column from top to bottom, the supplier's name first. The amounts are the invoice's own: nothing is
// added up here (src/sandbox/generator.ts). Host-agnostic: pdfkit's standard fonts and lines, nothing else.
import type PDFDocument from "pdfkit";
import { amountIn, dateIn, groups, moneyIn, netOf, totalOf, vatOf, vatWords, type Lang, type SandboxInvoice } from "../sandbox/generator.js";
import { houseOf, particularsOf, type House, type Particulars } from "../sandbox/houses.js";

type Doc = InstanceType<typeof PDFDocument>;
const FONTS = { h: "Helvetica", hb: "Helvetica-Bold", t: "Times-Roman", tb: "Times-Bold", ti: "Times-Italic", c: "Courier", cb: "Courier-Bold" } as const;
type Face = keyof typeof FONTS;
interface Look {
  f?: Face; s?: number; c?: string;
  /** From x: its right end stands there, or its middle. */
  a?: "right" | "center";
  sp?: number;
}
const INK = "#1a1a1a", GREY = "#555555", RULE = "#8a8a8a";
/** A4 in points. */
const PW = 595.28, PH = 841.89;

/** One page of paper and what is drawn on it, each run by the line its letters stand on. */
class Paper {
  constructor(readonly doc: Doc) {}
  width(s: string, o: Look = {}): number { return this.doc.font(FONTS[o.f ?? "h"]).fontSize(o.s ?? 10).widthOfString(s) + (o.sp ?? 0) * s.length; }
  /** One run of text. */
  t(s: string, x: number, y: number, o: Look = {}): void {
    if (!s) return;
    const w = this.width(s, o), at = o.a === "right" ? x - w : o.a === "center" ? x - w / 2 : x;
    this.doc.fillColor(o.c ?? INK).text(s, at, y, { lineBreak: false, baseline: "alphabetic", ...(o.sp ? { characterSpacing: o.sp } : {}) });
  }
  /** Words over as many lines as they need; answers the height of the line after them. */
  wrap(s: string, x: number, y: number, w: number, o: Look = {}, step = (o.s ?? 10) * 1.3): number {
    for (const l of this.cut(s, w, o)) { this.t(l, x, y, o); y += step; }
    return y;
  }
  /** Words in lines of this width. A word longer than a line is cut: a typed invoice may hold one. */
  cut(s: string, w: number, o: Look = {}): string[] {
    const out: string[] = [];
    let line = "";
    for (const word of s.split(/\s+/).filter(Boolean)) {
      if (this.width(line ? `${line} ${word}` : word, o) <= w) { line = line ? `${line} ${word}` : word; continue; }
      if (line) out.push(line);
      line = "";
      for (const ch of word) { if (line && this.width(line + ch, o) > w) { out.push(line); line = ""; } line += ch; }
    }
    return line ? [...out, line] : out;
  }
  /** The size at which it fits on one line of this width, never below 6.5. */
  fit(s: string, w: number, o: Look): Look { let z = o.s ?? 10; while (z > 6.5 && this.width(s, { ...o, s: z }) > w) z -= 0.25; return { ...o, s: z }; }
  line(x1: number, y1: number, x2: number, y2: number, c = RULE, w = 0.5): void { this.doc.moveTo(x1, y1).lineTo(x2, y2).lineWidth(w).strokeColor(c).stroke(); }
  box(x: number, y: number, w: number, h: number, c = RULE, lw = 0.6): void { this.doc.rect(x, y, w, h).lineWidth(lw).strokeColor(c).stroke(); }
  fill(x: number, y: number, w: number, h: number, c: string): void { this.doc.rect(x, y, w, h).fill(c); }
  dashed(x1: number, x2: number, y: number, on: number): void { this.doc.save().dash(on, { space: on }); this.line(x1, y, x2, y, RULE, 0.6); this.doc.undash().restore(); }
}

// ---- The words ------------------------------------------------------------------------------------------------------

/** The labels, in the words Purser's own reader knows in each language (src/ap/reading.ts). A French invoice carries the English beside its own. */
const W = {
  nl: { inv: "Factuur", cn: "Creditnota", no: "Factuurnummer", cno: "Creditnotanummer", date: "Factuurdatum", due: "Vervaldatum", vat: "BTW-nummer", ref: "Betalingskenmerk", sub: "Subtotaal", total: "Totaal te betalen", page: (a: number, b: number) => `Pagina ${a} van ${b}`, to: "Factuur aan", desc: "Omschrijving", qty: "Aantal", unit: "Eenheid", price: "Prijs", amount: "Bedrag" },
  de: { inv: "Rechnung", cn: "Gutschrift", no: "Rechnungsnummer", cno: "Gutschriftsnummer", date: "Rechnungsdatum", due: "Fällig am", vat: "USt-IdNr.", ref: "Verwendungszweck", sub: "Nettobetrag", total: "Gesamtbetrag", page: (a: number, b: number) => `Seite ${a} von ${b}`, to: "Kunde", desc: "Bezeichnung", qty: "Menge", unit: "Einheit", price: "Einzelpreis", amount: "Betrag" },
  fr: { inv: "Facture / Invoice", cn: "Facture d'avoir / Credit note", no: "Invoice no", cno: "Credit note no", date: "Invoice date", due: "Due date", vat: "N° TVA / VAT ID", ref: "Payment reference", sub: "Net amount (total HT)", total: "Net à payer", page: (a: number, b: number) => `Page ${a} sur ${b}`, to: "Client", desc: "Désignation", qty: "Quantité", unit: "Unité", price: "Prix HT", amount: "Montant HT" },
  en: { inv: "Invoice", cn: "Credit note", no: "Invoice number", cno: "Credit note no", date: "Invoice date", due: "Due date", vat: "VAT ID", ref: "Payment reference", sub: "Subtotal", total: "Total due", page: (a: number, b: number) => `Page ${a} of ${b}`, to: "Bill to", desc: "Description", qty: "Qty", unit: "Unit", price: "Unit price", amount: "Amount" },
} as const;
const MONTHS_NL = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];

/** One invoice, with everything a layout prints of it. */
interface Sheet {
  p: Paper; i: SandboxInvoice; h: House; x: Particulars; billTo: string; w: (typeof W)[Lang]; credit: boolean;
  title: string; noLabel: string; net: string; vat: string; vatLabel: string; vatNote: string | null; total: string;
  rows: { art: string; desc: string; more: string; qty: string; price: string; net: string }[];
  /** A day, and a whole number, as this supplier writes them. */
  day(iso: string): string; n(v: number): string;
}
const whole = (L: Lang, n: number): string => n.toLocaleString(L === "en" ? "en-GB" : "de-DE").replace(/\./g, L === "fr" ? " " : ".");
function sheetOf(doc: Doc, i: SandboxInvoice, billTo: string): Sheet {
  const L = i.supplier.lang, house = houseOf(i), days = Math.round((Date.parse(i.dueDate) - Date.parse(i.issueDate)) / 86_400_000), h = { ...house, small: i.doc === "credit_note" ? [] : house.small.map((l) => l.replace("{days}", String(days))) }, credit = i.doc === "credit_note", sign = credit ? -1 : 1, net = netOf(i.lines), m = (c: number) => moneyIn(L, c, i.currency), v = vatWords(L, i.vat), w = W[L];
  return {
    p: new Paper(doc), i, h, x: particularsOf(i, billTo), billTo, w, credit, title: credit ? w.cn : w.inv, noLabel: credit ? w.cno : w.no,
    net: m(net * sign), vat: m(vatOf(net, i.vat.pct) * sign), vatLabel: v.label, vatNote: v.note, total: m(totalOf(i)),
    rows: i.lines.map((l) => { const s = h.sells[l.description] ?? {}; return { art: s.art ?? "", desc: l.description, more: s.more ?? "", qty: `${whole(L, l.qty)} ${s.unit?.split("|").at(l.qty === 1 ? 0 : -1) ?? ""}`.trim(), price: amountIn(L, l.unitCents), net: amountIn(L, l.qty * l.unitCents * sign) }; }),
    day: (iso) => dateIn(L, iso), n: (x) => whole(L, x),
  };
}
const given = (s: string): boolean => !!s && !/not given$/i.test(s);

// ---- The marks: a few lines each, as a small firm has them ----------------------------------------------------------

/** A firm's drawn mark in a square of `z` points. */
function mark(p: Paper, kind: House["mark"], x: number, y: number, z: number, c: string): void {
  const d = p.doc, u = z / 20, X = (a: number) => x + a * u, Y = (b: number) => y + b * u;
  const go = (...pts: [number, number][]) => { pts.forEach(([a, b], k) => (k ? d.lineTo(X(a), Y(b)) : d.moveTo(X(a), Y(b)))); return d; };
  const ring = (a: number, b: number, r: number) => d.circle(X(a), Y(b), r * u);
  d.save().lineWidth(1.5 * u).strokeColor(c).fillColor(c);
  switch (kind) {
    case "weave": for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) { const over = (a + b) % 2; d.rect(X(a * 5 + (over ? 0 : 1.3)), Y(b * 5 + (over ? 1.3 : 0)), (over ? 4.7 : 2) * u, (over ? 2 : 4.7) * u).fill(c); } break;
    case "bars": [6, 12, 20, 15, 9].forEach((t, k) => d.rect(X(k * 4.2), Y(20 - t), 2.8 * u, t * u).fill(c)); break;
    case "frame": d.rect(X(1), Y(1), 18 * u, 18 * u).stroke(); d.rect(X(6), Y(6), 13 * u, 13 * u).fill(c); break;
    case "lanes": for (const k of [0, 7]) go([k + 5, 3], [k + 11, 3], [k + 6, 17], [k, 17]).closePath().fill(c); break;
    case "hex": go([10, 1], [18, 5.5], [18, 14.5], [10, 19], [2, 14.5], [2, 5.5]).closePath().stroke(); go([10, 6], [14, 8.2], [14, 12.8], [10, 15], [6, 12.8], [6, 8.2]).closePath().fill(c); break;
    case "drop": d.moveTo(X(10), Y(1)).bezierCurveTo(X(14), Y(7), X(17), Y(10), X(17), Y(13)).bezierCurveTo(X(17), Y(21), X(3), Y(21), X(3), Y(13)).bezierCurveTo(X(3), Y(10), X(6), Y(7), X(10), Y(1)).fill(c); break;
    case "bolt": go([11, 0], [3, 11], [9, 11], [7, 20], [17, 8], [10.5, 8], [14, 0]).closePath().fill(c); break;
    case "stack": for (const k of [0, 5, 10]) go([1, 6 + k], [10, 2 + k], [19, 6 + k], [10, 10 + k]).closePath().stroke(); break;
    case "chevron": go([2, 17], [10, 3], [18, 17], [14, 17], [10, 10], [6, 17]).closePath().fill(c); break;
    case "ring": d.lineWidth(0.9 * u); ring(10, 10, 9).stroke(); go([1, 10], [19, 10]).stroke(); break;
    case "none": break;
  }
  d.restore();
}

// ---- What more than one layout does --------------------------------------------------------------------------------

type Pair = readonly [label: string, value: string];
/** A label and its value at one height, which reads as one line; the next under it. Answers the next free height. */
function pairs(p: Paper, all: readonly Pair[], x: number, x2: number, y: number, step: number, o: Look = {}): number {
  for (const [a, b] of all) if (b) { p.t(a, x, y, o); p.t(b, x2, y, o); y += step; }
  return y;
}
/** The three sums, each label at x and each amount ending at r, with a rule above the last. */
function sums(s: Sheet, x: number, r: number, y: number, step: number, o: Look, last: Look, rule: (y: number) => void): number {
  for (const [a, b] of [[s.w.sub, s.net], [s.vatLabel, s.vat]] as const) { s.p.t(a, x, y, o); s.p.t(b, r, y, { ...o, a: "right" }); y += step; }
  y += step * 0.35;
  rule(y - step * 0.85);
  s.p.t(s.w.total, x, y, last); s.p.t(s.total, r, y, { ...last, a: "right" });
  return y + step;
}
/** What the supplier wrote on it besides (a changed account, an urgent word), on one line. */
function noted(s: Sheet, x: number, y: number, w: number, o: Look): number {
  if (!s.i.note) return y;
  s.p.t(s.i.note, x, y, s.p.fit(s.i.note, w, o));
  return y + (o.s ?? 10) * 1.9;
}
const bank = (s: Sheet): Pair[] => [["IBAN:", groups(s.i.supplier.iban)], ["BIC:", given(s.i.supplier.bic) ? s.i.supplier.bic : ""]];
const numbers = (s: Sheet): Pair[] => [[`${s.noLabel}:`, s.i.invoiceNo], [`${s.w.date}:`, s.day(s.i.issueDate)], [`${s.w.due}:`, s.day(s.i.dueDate)]];
/** The lines of the invoice under each other: what it is at x, then how many, for how much and what that makes, each ending at its column. */
function table(s: Sheet, x: number, w: number, C: { qty: number; price: number; net: number }, y: number, step: number, o: Look): number {
  for (const r of s.rows) { s.p.t(r.desc, x, y, s.p.fit(r.desc, w, o)); s.p.t(r.qty, C.qty, y, { ...o, a: "right" }); s.p.t(r.price, C.price, y, { ...o, a: "right" }); s.p.t(r.net, C.net, y, { ...o, a: "right" }); y += step; }
  return y;
}
/** Where a layout left room for the stamp. */
type Room = readonly [x: number, y: number];

/**
 * What it is (docs/pilot/sandbox.md), on every page: a rubber stamp where the paper is empty, and a line at the very foot.
 * Drawn last, after everything the reader needs. The document keeps its pages until then (pdfkit's bufferPages).
 */
export function stampPages(doc: Doc, words: string, foot: string, rooms: readonly (Room | null)[]): void {
  const p = new Paper(doc), o: Look = { f: "hb", s: 8.5, c: "#9c3b12", sp: 0.6 }, w = p.width(words, o) + 14, { start, count } = doc.bufferedPageRange();
  for (let k = 0; k < count; k++) {
    doc.switchToPage(start + k);
    const [x, y] = rooms[k] ?? [PW - 50 - w, 36];
    doc.save().rotate(-4, { origin: [x + w / 2, y] });
    doc.rect(x, y - 11.5, w, 17).lineWidth(0.9).strokeColor("#9c3b12").stroke();
    p.t(words, x + 7, y, o);
    doc.restore();
    p.t(foot, PW / 2, PH - 12, { s: 6.5, c: "#6b6b6b", a: "center" });
  }
}

// ---- The layouts ----------------------------------------------------------------------------------------------------

/** A business letter as German firms write it: the window of the envelope, the marks to fold it by, a block of numbers. */
function letter(s: Sheet): Room[] {
  const { p, i, h, x } = s, L = 62, R = 545, weave = h.mark === "weave", grid = h.mark === "bars", f: Face = weave ? "t" : "h", b: Face = weave ? "tb" : "hb", z = weave ? 10.5 : 9.5, o: Look = { f, s: z };
  if (weave) { mark(p, h.mark, PW / 2 - 13, 32, 26, h.ink); p.t(i.supplier.name, PW / 2, 78, { f: "tb", s: 17, c: h.ink, a: "center", sp: 0.4 }); p.t("Weberei und Stoffhandel", PW / 2, 91, { f: "ti", s: 9.5, c: GREY, a: "center" }); }
  else { p.t(i.supplier.name, L, 60, { f: "hb", s: grid ? 16 : 14, c: h.ink }); mark(p, h.mark, R - 34, 32, 34, h.ink); p.line(L, 74, R - 46, 74, h.ink, grid ? 2 : 0.6); }
  for (const y of [297.6, 595.3]) p.line(12, y, 24, y, RULE, 0.4);
  p.line(12, 420.9, 30, 420.9, RULE, 0.4);
  const from = `${i.supplier.name} · ${i.supplier.street} · ${i.supplier.city}`;
  p.t(from, L, 131, p.fit(from, 232, { f, s: 7 })); p.line(L, 134.5, L + 232, 134.5, RULE, 0.35);
  p.t(s.billTo, L, 154, p.fit(s.billTo, 232, { f, s: z + 1 })); p.t("Buchhaltung", L, 168, { f, s: z + 1 }); p.t("Niederlande", L, 182, { f, s: z + 1 });
  const [no, date, due] = numbers(s) as [Pair, Pair, Pair];
  pairs(p, [no, date, ["Kunden-Nr.:", x.customer], ...(s.credit ? [] : [["Ihre Bestellung:", x.order], ["Lieferschein:", `LS-${x.delivery}`], ["Lieferdatum:", s.day(x.delivered)]] as Pair[]), due], 352, 446, 146, 14, o);
  let y = 274;
  p.t(s.title, L, y, { f: b, s: weave ? 17 : 15 }); y += 25;
  p.t("Sehr geehrte Damen und Herren,", L, y, o); y += 14;
  p.t(s.credit ? "wir schreiben Ihnen wie folgt gut:" : "wir lieferten Ihnen wie bestellt:", L, y, o); y += 24;
  const C = { art: L + 4, desc: L + 62, qty: 402, price: 476, net: R - 4 }, head: Look = { f: b, s: z - 0.5 }, right: Look = { ...head, a: "right" }, top = y - 12;
  if (grid) p.fill(L, top, R - L, 17, "#ececec"); else p.line(L, top, R, top, INK, 0.8);
  p.t("Artikel", C.art, y, head); p.t("Bezeichnung", C.desc, y, head); p.t("Menge", C.qty, y, right); p.t("Einzelpreis", C.price, y, right); p.t("Betrag", C.net, y, right);
  p.line(L, top + 17, R, top + 17, INK, grid ? 0.6 : 0.8); y += 19;
  for (const r of s.rows) {
    p.t(r.art, C.art, y, o); p.t(r.desc, C.desc, y, p.fit(r.desc, 216, o)); p.t(r.qty, C.qty, y, { ...o, a: "right" }); p.t(r.price, C.price, y, { ...o, a: "right" }); p.t(r.net, C.net, y, { ...o, a: "right" });
    if (r.more) { y += 11.5; p.t(r.more, C.desc, y, { f, s: z - 1.5, c: GREY }); }
    y += 6.5; p.line(L, y, R, y, grid ? RULE : "#d0d0d0", 0.4); y += 13.5;
  }
  const end = y - 13.5;
  if (grid) { p.box(L, top, R - L, end - top, INK, 0.6); for (const c of [C.desc - 6, 346, 408, 482]) p.line(c, top, c, end, RULE, 0.4); } else p.line(L, end, R, end, INK, 0.8);
  y = sums(s, 352, C.net, y + 6, 15, o, { f: b, s: z + 1.5 }, (at) => p.line(352, at, R, at, INK, 0.7));
  p.line(352, y - 10, R, y - 10, INK, 0.7); p.line(352, y - 8, R, y - 8, INK, 0.7);
  y += 14;
  if (s.vatNote) { p.t(s.vatNote, L, y, o); y += 19; }
  y = noted(s, L, y, R - L, { f: b, s: z });
  for (const l of h.small) { p.t(l, L, y, o); y += 13.5; }
  y = pairs(p, [[`${s.w.ref}:`, i.invoiceNo]], L, L + 92, y + 6, 26, o);
  p.t("Mit freundlichen Grüßen", L, y, o); p.t(i.supplier.name, L, y + 14, o);
  // The foot, a column at a time.
  const F = 754, small: Look = { f, s: weave ? 7.5 : 7, c: "#444444" }, column = (at: number, ls: readonly string[]) => ls.filter(Boolean).forEach((l, k) => p.t(l, at, F + k * 10, small));
  p.line(L, F - 12, R, F - 12, RULE, 0.5);
  column(L, [i.supplier.name, i.supplier.street, i.supplier.city, `${s.w.vat}: ${i.supplier.vatId}`]);
  column(L + 108, [`Tel. ${h.phone}`, h.mail, h.web, h.person ?? ""]);
  column(L + 250, h.register);
  column(L + 348, ["Bankverbindung", ...bank(s).filter((v) => v[1]).map((v) => v.join(" "))]);
  p.t(s.w.page(1, 1), R, 804, { ...small, a: "right" });
  return [[340, y + 6]];
}

/** A carrier's bill: a form with boxes, filled in by a program that is older than its trucks. */
function waybill(s: Sheet): Room[] {
  const { p, i, h, x } = s, L = 40, R = 555, nl = i.supplier.lang === "nl", f: Face = nl ? "c" : "h", b: Face = nl ? "cb" : "hb", z = nl ? 9.5 : 9, o: Look = { f, s: z }, own: Look = { s: 8, c: "#333333" }, tag: Look = { s: 6.5, c: GREY };
  mark(p, h.mark, L, 38, 32, h.ink);
  p.t(i.supplier.name, L + 42, 50, { f: "hb", s: 15, c: h.ink }); p.t(`${i.supplier.street}, ${i.supplier.city}`, L + 42, 62, own); p.t(`Tel. ${h.phone}   ${h.mail}`, L + 42, 72, own);
  p.box(R - 140, 34, 140, 34, INK, 1); p.t(s.title.toUpperCase(), R - 70, 56, { f: "hb", s: 16, a: "center" });
  p.box(L, 92, 262, 84, INK, 0.5); p.t(s.w.to, L + 4, 101, tag); p.t(s.billTo, L + 8, 124, p.fit(s.billTo, 246, { f: b, s: z + 1 })); p.t(nl ? "T.a.v. crediteurenadministratie" : "Attn: Accounts payable", L + 8, 137, o);
  p.box(312, 92, R - 312, 84, INK, 0.5);
  pairs(p, [[s.noLabel, i.invoiceNo], [s.w.date, s.day(i.issueDate)], [s.w.due, s.day(i.dueDate)], [nl ? "Debiteurnummer" : "Customer number", x.customer], [nl ? "Uw referentie" : "Your reference", x.order]], 318, nl ? 424 : 412, 107, 15, o);
  // The boxes of the form: a small printed name in each, and under it what was filled in.
  const cells = (y: number, all: readonly (readonly [w: number, label: string, value: string])[]) => { let at = L; for (const [w, label, value] of all) { p.box(at, y, w, 28, INK, 0.5); p.t(label, at + 4, y + 9, tag); p.t(value, at + 4, y + 21, p.fit(value, w - 8, o)); at += w; } };
  if (nl) {
    cells(184, [[128, "Rit", `${i.issueDate.slice(2, 4)}${i.issueDate.slice(5, 7)}-0${x.order.slice(1)}`], [134, "Vrachtbrief CMR", `00${x.delivery}`], [126, "Kenteken trekker", x.plate], [127, "Kenteken oplegger", x.trailer]]);
    cells(212, [[262, "Laden", `Utrecht ${s.day(x.delivered)} 07:40`], [253, "Lossen", `Antwerpen ${s.day(x.delivered)} 11:15`]]);
    cells(240, [[128, "Pallets", String(x.pallets)], [134, "Gewicht", `${s.n(x.kilos)} kg`], [253, "Goederen", "palletgoed, gestapeld"]]);
  } else {
    cells(184, [[172, "Consignment note", `00${x.delivery}`], [172, "Vehicle", x.plate], [171, "Trailer", x.trailer]]);
    cells(212, [[257, "Collected", `Antwerp ${s.day(x.delivered)}`], [258, "Delivered", `Rotterdam ${s.day(x.delivered)}`]]);
    cells(240, [[172, "Pallets", String(x.pallets)], [172, "Weight", `${s.n(x.kilos)} kg`], [171, "Temperature", "+2 / +4 °C"]]);
  }
  const C = { qty: 418, price: 482, net: R - 6 }, head: Look = { f: "hb", s: 8.5 }, right: Look = { ...head, a: "right" }, top = 281;
  p.fill(L, top, R - L, 18, nl ? "#dfe5ee" : "#dcebef");
  p.t(s.w.desc, L + 5, 293, head); p.t(s.w.qty, C.qty, 293, right); p.t(nl ? "Tarief" : "Rate", C.price, 293, right); p.t(s.w.amount, C.net, 293, right);
  // An old form keeps its empty lines.
  const end = Math.max(table(s, L + 5, 290, C, 315, 17, o) + 4, 418);
  p.box(L, top, R - L, end - top, INK, 0.7); p.line(L, top + 18, R, top + 18, INK, 0.7); for (const c of [342, 424, 488]) p.line(c, top, c, end, INK, 0.4);
  let y = sums(s, 348, C.net, end + 18, 16, o, { f: b, s: z + 1.5 }, (at) => p.line(342, at, R, at, INK, 0.7));
  p.box(342, end, R - 342, y - end - 5, INK, 0.7); y += 12;
  if (s.vatNote) { p.t(s.vatNote, L, y, { s: 8.5 }); y += 18; }
  y = noted(s, L, y, R - L, { f: "hb", s: 9.5 });
  p.t(nl ? "Bankgegevens" : "Bank details", L, y + 4, { f: "hb", s: 9 }); y = pairs(p, [...bank(s), [`${s.w.ref}:`, i.invoiceNo]], L, L + 112, y + 20, 14, { f, s: z + 0.5 });
  const room: Room = [392, y - 10];
  y += 10; for (const l of h.small) { p.t(l, L, y, own); y += 11; }
  p.line(L, 790, R, 790, INK, 0.5); p.t(`${h.register.join("   ")}   ${s.w.vat}: ${i.supplier.vatId}`, L, 803, own); p.t(s.w.page(1, 1), R, 813, { ...own, a: "right" });
  return [room];
}

/** Typed in Word by somebody who has other work: one column, Times, a table with every line drawn. */
function word(s: Sheet): Room[] {
  const { p, i, h, x } = s, L = 71, R = 524, o: Look = { f: "t", s: 11.5 }, b: Look = { f: "tb", s: 11.5 }, to = x.period.to;
  p.t(i.supplier.name, L, 72, { f: "tb", s: 18, c: h.ink });
  let y = 106;
  for (const l of [i.supplier.street, i.supplier.city, `Tel. ${h.phone}`, h.mail, `${s.w.vat}: ${i.supplier.vatId}`, ...h.register]) { p.t(l, L, y, o); y += 14.5; }
  y += 20; for (const l of [s.billTo, "T.a.v. de administratie"]) { p.t(l, L, y, p.fit(l, 420, o)); y += 14.5; }
  y += 22; p.t(s.title.toUpperCase(), L, y, { f: "tb", s: 15 }); y += 25;
  y = pairs(p, [...numbers(s), ["Klantnummer:", x.customer]], L, L + 108, y, 15, o) + 12;
  if (!s.credit) { p.t(`Werkzaamheden in de periode 1 t/m ${Number(to.slice(8))} ${MONTHS_NL[Number(to.slice(5, 7)) - 1]!} ${to.slice(0, 4)}`, L, y, o); y += 23; }
  const C = [L, 286, 346, 426, R], top = y - 13, row = (cells: readonly string[], look: Look) => { cells.forEach((c, k) => (k === 0 ? p.t(c, L + 5, y, p.fit(c, C[1]! - L - 10, look)) : p.t(c, C[k + 1]! - 6, y, { ...look, a: "right" }))); p.line(L, y + 6, R, y + 6, INK, 0.5); y += 19; };
  p.line(L, top, R, top, INK, 0.5);
  row([s.w.desc, s.w.qty, s.w.price, s.w.amount], b); for (const r of s.rows) row([r.desc, r.qty, r.price, r.net], o);
  for (const c of C) p.line(c, top, c, y - 13, INK, 0.5);
  y = sums(s, 346, R - 6, y + 8, 16, o, b, (at) => p.line(346, at, R, at, INK, 0.5)) + 12;
  if (s.vatNote) { p.t(s.vatNote, L, y, o); y += 18; }
  y = noted(s, L, y, R - L, b);
  for (const l of h.small) { p.t(l, L, y, o); y += 16; }
  y = pairs(p, [...bank(s), [`${s.w.ref}:`, i.invoiceNo]], L, L + 108, y + 4, 15, o) + 16;
  p.t("Met vriendelijke groet,", L, y, o); if (h.person) p.t(h.person, L, y + 32, { f: "ti", s: 11.5 });
  p.t(s.w.page(1, 1), R, 800, { f: "t", s: 9, a: "right" });
  return [[350, y - 4]];
}

/** Water or power: who you are to them, what the meter said, what it costs, and a slip under a dotted line. */
function utility(s: Sheet): Room[] {
  const { p, i, h, x } = s, L = 56, R = 540, power = h.mark === "bolt", o: Look = { s: 9.5 }, tag: Look = { s: 8, c: GREY }, tagR: Look = { ...tag, a: "right" }, title: Look = { f: "hb", s: 11.5, c: h.ink }, unit = power ? "kWh" : "m³", used = i.lines[0]!.qty, pages = power && !s.credit ? 2 : 1;
  const top = () => { p.t(i.supplier.name, L + 34, 57, { f: "hb", s: 14, c: h.ink }); mark(p, h.mark, L, 38, 25, h.ink); p.line(L, 90, R, 90, h.ink, 1.4); };
  top(); [i.supplier.street, i.supplier.city, h.web, `Tel. ${h.phone}`].forEach((l, k) => p.t(l, R, 36 + k * 11, tagR));
  p.t(s.billTo, L, 124, p.fit(s.billTo, 230, { s: 10.5 })); p.t("T.a.v. de administratie", L, 138, { s: 10.5 });
  p.fill(318, 104, R - 318, power ? 110 : 94, "#f0f0ee"); pairs(p, [...numbers(s), ["Klantnummer:", x.customer], ["Meternummer:", x.meter], ["EAN-code:", power ? x.ean : ""]], 328, 422, 122, 16, { s: 9 });
  let y = 200; p.t(s.title, L, y, { f: "hb", s: 17 }); y += 18;
  if (!s.credit) p.t(`Periode: ${s.day(x.period.from)} t/m ${s.day(x.period.to)}`, L, y, o);
  y = 252;
  const readings = (at: number): number => {
    const cols = [250, 350, R] as const; p.t("Uw verbruik", L, at, title); at += 19;
    p.t("Meter", L, at, tag); ["Beginstand", "Eindstand", "Verbruik"].forEach((l, k) => p.t(l, cols[k]!, at, tagR)); p.line(L, at + 5, R, at + 5, RULE, 0.5); at += 18;
    p.t(x.meter, L, at, o); [s.n(x.from), s.n(x.from + used), `${s.n(used)} ${unit}`].forEach((v, k) => p.t(v, cols[k]!, at, { ...o, a: "right" })); p.line(L, at + 6, R, at + 6, RULE, 0.5);
    return at + 32;
  };
  if (!power && !s.credit) y = readings(y);
  p.t(s.credit ? "Correctie" : "Uw kosten", L, y, title); y += 19;
  const C = { qty: 356, price: 446, net: R }; p.t(s.w.desc, L, y, tag); p.t(s.w.qty, C.qty, y, tagR); p.t(s.w.price, C.price, y, tagR); p.t(s.w.amount, C.net, y, tagR); p.line(L, y + 5, R, y + 5, RULE, 0.5);
  y = table(s, L, 220, C, y + 19, 16, o); p.line(L, y - 9, R, y - 9, RULE, 0.5);
  y = sums(s, 330, R, y + 6, 16, o, { f: "hb", s: 11.5 }, (at) => p.line(330, at, R, at, INK, 0.7)) + 12;
  if (s.vatNote) { p.t(s.vatNote, L, y, o); y += 18; }
  y = noted(s, L, y, R - L, { f: "hb", s: 9.5 });
  const room: Room = [392, y + 6];
  for (const l of [pages > 1 ? "Specificatie op pagina 2" : "", ...h.small]) if (l) { p.t(l, L, y, o); y += 14; }
  // The slip: to whom, and under which number. The amount stands above, once.
  const S = 640; p.dashed(0, PW, S, 2.5);
  p.t("Betaalgegevens", L, S + 26, title); pairs(p, [...bank(s), [`${s.w.ref}:`, i.invoiceNo]], L, L + 112, S + 46, 16, { s: 10 });
  const foot = (n: number) => { p.t(`${h.register.join("   ")}   ${s.w.vat}: ${i.supplier.vatId}`, L, 803, { s: 7.5, c: GREY }); p.t(s.w.page(n, pages), R, 813, { s: 7.5, c: GREY, a: "right" }); };
  foot(1);
  if (pages > 1) {
    p.doc.addPage(); top(); p.t("Specificatie", L, 122, { f: "hb", s: 15 }); pairs(p, [["Klantnummer:", x.customer], ["EAN-code:", x.ean]], L, L + 80, 141, 15, o);
    y = readings(196);
    // The year before it, as such a bill shows it: the month that is billed last.
    p.t("Verbruik per maand", L, y, title); y += 18; const last = Number(x.period.to.slice(5, 7)), year = Number(x.period.to.slice(0, 4)), share = [92, 88, 81, 74, 70, 66, 69, 71, 78, 86, 95, 100];
    p.t("Maand", L, y, tag); p.t("kWh", 210, y, tagR); p.line(L, y + 5, 210, y + 5, RULE, 0.5); y += 17;
    for (const [k, v] of share.entries()) { const m = (last + k) % 12; p.t(`${MONTHS_NL[m]!} ${k + last < 12 ? year - 1 : year}`, L, y, o); p.t(s.n(Math.round((used * v) / 100)), 210, y, { ...o, a: "right" }); y += 14; }
    foot(2);
    return [room, [392, 150]];
  }
  return [room];
}

/** A software firm's: what its billing service prints for everybody. */
function receipt(s: Sheet): Room[] {
  const { p, i, h, x } = s, L = 54, R = 541, T = 300, o: Look = { s: 9 }, tag: Look = { s: 8, c: GREY }, tagR: Look = { ...tag, a: "right" }, light = "#c9c9c9", cv = h.mark === "chevron";
  if (cv) { p.t(i.supplier.name, L, 128, { f: "hb", s: 9.5 }); p.t(s.title, L, 66, { f: "hb", s: 18 }); mark(p, h.mark, R - 24, 48, 24, h.ink); }
  else { p.t(i.supplier.name, L + 30, 65, { f: "hb", s: 12.5 }); mark(p, h.mark, L, 50, 20, h.ink); p.t(s.title, R, 78, { f: "hb", s: 18, a: "right" }); p.t("From", L, 116, tag); }
  let y = cv ? 141 : 130; for (const l of [i.supplier.street, i.supplier.city, h.mail, `${s.w.vat}: ${i.supplier.vatId}`]) { p.t(l, L, y, o); y += 12.5; }
  p.t("Bill to", T, cv ? 128 : 116, cv ? { f: "hb", s: 9.5 } : tag); [s.billTo, "Attn: Accounts payable", `Customer number ${x.customer}`].forEach((l, k) => p.t(l, T, (cv ? 141 : 130) + k * 12.5, p.fit(l, R - T, o)));
  y += 16; if (!cv) p.line(L, y - 12, R, y - 12, light, 0.5);
  const [no, date, due] = numbers(s).map(([a, b]) => [a.replace(/:$/, ""), b] as Pair) as [Pair, Pair, Pair];
  y = pairs(p, [no, date, due, ...(s.credit ? [] : [[cv ? "Billing period" : "Licence period", `${s.day(x.period.from)} to ${s.day(x.period.to)}`] as Pair])], L, L + 92, y + 6, 14, o) + 26;
  const C = { qty: 386, price: 460, net: R };
  p.t(s.w.desc, L, y, tag); p.t(s.w.qty, C.qty, y, tagR); p.t(s.w.price, C.price, y, tagR); p.t(s.w.amount, C.net, y, tagR); p.line(L, y + 6, R, y + 6, INK, 0.6);
  y = table(s, L, 270, C, y + 22, 19, o); const more = s.rows[0]!.more; if (more) { p.t(more, L, y - 7, tag); y += 12; }
  p.line(T, y - 6, R, y - 6, light, 0.5);
  y = sums(s, T, R, y + 10, 17, o, { f: "hb", s: 10 }, (at) => p.line(T, at, R, at, light, 0.5)) + 26;
  if (s.vatNote) { p.t(s.vatNote, L, y, { s: 8.5 }); y += 20; }
  y = noted(s, L, y, R - L, { f: "hb", s: 9 });
  p.t("Bank details", L, y + 6, { f: "hb", s: 9 }); y = pairs(p, [...bank(s), [`${s.w.ref}:`, i.invoiceNo]], L, L + 92, y + 22, 14, o) + 14;
  for (const l of h.small) { p.t(l, L, y, tag); y += 12; }
  p.line(L, 790, R, 790, light, 0.5); p.t(h.register.join("   "), L, 803, { s: 7.5, c: GREY }); p.t(s.w.page(1, 1), R, 813, { s: 7.5, c: GREY, a: "right" });
  return [[376, y - 44]];
}

/** A French consultant's: Times, and the firm's particulars down the side as the law there asks for them. */
function conseil(s: Sheet): Room[] {
  const { p, i, h, x } = s, S = 46, L = 206, R = 548, o: Look = { f: "t", s: 10.5 }, side: Look = { f: "t", s: 9, c: "#333333" }, it: Look = { f: "ti", s: 10.5 }, itR: Look = { ...it, a: "right" };
  p.t(i.supplier.name, L, 74, { f: "ti", s: 19, c: h.ink }); mark(p, h.mark, S, 54, 26, h.ink); p.line(186, 48, 186, 790, h.ink, 0.6);
  let y = 118; for (const l of [i.supplier.street, i.supplier.city, `Tél. ${h.phone}`, h.mail, h.web, "", `VAT ID: ${i.supplier.vatId}`, "SIRET 123 456 789 00017", ...h.register]) { p.t(l, S, y, p.fit(l, 132, side)); y += l ? 12.5 : 9; }
  p.t(s.title, L, 124, { f: "tb", s: 14 });
  const [no, date, due] = numbers(s) as [Pair, Pair, Pair];
  y = pairs(p, [no, [date[0], `${date[1]} (date de facture)`], [due[0], `${due[1]} (échéance)`], ["Référence client :", x.customer], ["Votre commande :", x.order]], L, L + 96, 149, 15, o) + 18;
  p.t(`Client : ${s.billTo}`, L, y, p.fit(`Client : ${s.billTo}`, R - L, { f: "tb", s: 10.5 })); p.t("À l'attention du service comptabilité", L, y + 14, o); y += 48;
  const C = { qty: 422, price: 484, net: R }; p.t("Désignation", L, y, it); p.t("Quantité", C.qty, y, itR); p.t("Prix HT", C.price, y, itR); p.t("Montant HT", C.net, y, itR); p.line(L, y + 6, R, y + 6, INK, 0.5);
  y = table(s, L, 152, C, y + 22, 18, o); p.line(L, y - 9, R, y - 9, INK, 0.5);
  y = sums(s, 330, R, y + 10, 17, o, { f: "tb", s: 12 }, (at) => p.line(330, at, R, at, INK, 0.5)) + 16;
  if (s.vatNote) { p.t(s.vatNote, L, y, p.fit(s.vatNote, R - L, { f: "t", s: 9.5 })); y += 18; }
  y = noted(s, L, y, R - L, { f: "tb", s: 10 });
  for (const l of h.small) { p.t(l, L, y, { f: "t", s: 9.5 }); y += 13; }
  p.t("Coordonnées bancaires", L, y + 14, it); y = pairs(p, [...bank(s), [`${s.w.ref}:`, i.invoiceNo]], L, L + 96, y + 32, 15, o) + 26;
  if (h.person) p.t(h.person, L, y, { f: "ti", s: 12 });
  p.t(s.w.page(1, 1), R, 803, { f: "t", s: 8.5, a: "right" });
  return [[366, y + 8]];
}

/** A British partnership's: its name across the top, the work by the day, a slip to cut off and send back. */
function partner(s: Sheet): Room[] {
  const { p, i, h, x } = s, L = 60, R = 535, o: Look = { f: "t", s: 11 }, b: Look = { f: "tb", s: 11 }, bR: Look = { ...b, a: "right" }, small: Look = { f: "t", s: 10 };
  p.t(i.supplier.name, PW / 2, 88, { f: "tb", s: 18, c: h.ink, a: "center" });
  p.t(`${i.supplier.street}, ${i.supplier.city}   Tel. ${h.phone}   ${h.mail}`, PW / 2, 107, { f: "t", s: 9, c: GREY, a: "center" }); p.line(L, 118, R, 118, h.ink, 0.8); p.line(L, 120.5, R, 120.5, h.ink, 0.4);
  p.t(s.billTo, L, 152, p.fit(s.billTo, 230, o)); p.t("Attn: Accounts payable", L, 166, o);
  pairs(p, [...numbers(s), ["Your reference:", x.order]], 340, 426, 145, 15, o);
  let y = 238; p.t(s.title.toUpperCase(), L, y, { f: "tb", s: 15 }); y += 26; if (!s.credit) p.t("For professional services rendered:", L, y, o); y += 26;
  const C = { qty: 390, price: 462, net: R }; p.t(s.w.desc, L, y, b); p.t(s.w.qty, C.qty, y, bR); p.t("Rate", C.price, y, bR); p.t(s.w.amount, C.net, y, bR); p.line(L, y + 6, R, y + 6, INK, 0.6);
  y = table(s, L, 250, C, y + 23, 20, o); p.line(L, y - 9, R, y - 9, INK, 0.6);
  y = sums(s, 340, R, y + 12, 18, o, { f: "tb", s: 12.5 }, (at) => p.line(340, at, R, at, INK, 0.5)) + 18;
  if (s.vatNote) { p.t(s.vatNote, L, y, small); y += 20; }
  y = noted(s, L, y, R - L, b);
  const room: Room = [366, y + 12];
  for (const l of [...h.small, `${s.w.vat}: ${i.supplier.vatId}`]) { p.t(l, L, y, small); y += 14; }
  const T = 640; p.dashed(L, R, T, 3.5);
  p.t("Remittance advice", L, T + 26, { f: "tb", s: 12 }); pairs(p, [...bank(s), [`${s.w.ref}:`, i.invoiceNo]], L, L + 106, T + 47, 16, o);
  p.t(h.register.join("   "), PW / 2, 794, { f: "t", s: 8.5, c: GREY, a: "center" }); p.t(s.w.page(1, 1), R, 808, { f: "t", s: 8.5, c: GREY, a: "right" });
  return [room];
}

/** What a bookkeeping program prints when nobody chose anything: for a typed or submitted invoice, however long it is. */
function plain(s: Sheet): (Room | null)[] {
  const { p, i } = s, L = 50, R = 545, o: Look = { s: 9.5 }, b: Look = { f: "hb", s: 9.5 }, bR: Look = { ...b, a: "right" }, place = [given(i.supplier.street) ? i.supplier.street : "", i.supplier.city].filter(Boolean).join(", ");
  let y = p.wrap(i.supplier.name, L, 62, R - L, { f: "hb", s: 14 }, 17);
  for (const l of [place, given(i.supplier.vatId) ? `${s.w.vat}: ${i.supplier.vatId}` : ""]) if (l) y = p.wrap(l, L, y, R - L, { s: 9, c: GREY }, 12);
  let page = 0;
  const room = (h: number) => { if (y + h > 780) { p.doc.addPage(); page++; y = 62; } };
  y += 20; p.t(s.title, L, y, { f: "hb", s: 17 }); y += 24; y = p.wrap(`${s.w.to}: ${s.billTo}`, L, y, R - L, o, 13) + 6;
  y = pairs(p, numbers(s), L, L + 104, y, 15, o) + 20;
  const C = { qty: 392, price: 466, net: R - 5 }; p.fill(L, y - 12, R - L, 18, "#eeeeee"); p.t(s.w.desc, L + 5, y, b); p.t(s.w.qty, C.qty, y, bR); p.t(s.w.price, C.price, y, bR); p.t(s.w.amount, C.net, y, bR); y += 22;
  for (const r of s.rows) {
    const ls = p.cut(r.desc, 280, o); room(ls.length * 12 + 8);
    // A long description goes on below its amounts, so that what is asked stays on the line it began on.
    p.t(ls[0] ?? "", L + 5, y, o); p.t(r.qty, C.qty, y, { ...o, a: "right" }); p.t(r.price, C.price, y, { ...o, a: "right" }); p.t(r.net, C.net, y, { ...o, a: "right" });
    for (const l of ls.slice(1)) { y += 12; p.t(l, L + 5, y, o); }
    p.line(L, y + 6, R, y + 6, "#d0d0d0", 0.4); y += 19;
  }
  room(80); y = sums(s, 330, C.net, y + 8, 16, o, { f: "hb", s: 11 }, (at) => p.line(330, at, R, at, INK, 0.6)) + 12;
  if (s.vatNote) { room(20); p.t(s.vatNote, L, y, p.fit(s.vatNote, R - L, o)); y += 20; }
  room(90); y = pairs(p, [...bank(s), [`${s.w.ref}:`, i.invoiceNo]], L, L + 104, y + 6, 15, o) + 8;
  const at = [388, y - 26, page] as const;
  if (i.note) { room(60); if (p.width(i.note, o) <= R - L) p.t(i.note, L, y, o); else p.wrap(i.note, L, y, R - L, o, 13); }
  return [...Array<null>(at[2]).fill(null), [at[0], at[1]]];
}

const LAYOUTS: Readonly<Record<House["style"], (s: Sheet) => (Room | null)[]>> = { letter, waybill, word, utility, receipt, conseil, partner, plain };

/** Draws the invoice in its supplier's own layout; answers where each page has room for the stamp (null: that page has it at its head). */
export function drawInvoice(doc: Doc, i: SandboxInvoice, billTo: string): (Room | null)[] {
  const s = sheetOf(doc, i, billTo);
  return LAYOUTS[s.h.style](s);
}
