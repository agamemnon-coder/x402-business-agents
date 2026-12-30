// The month as an Excel workbook for a bookkeeper (./m365Files.ts files it, ./m365.ts gives it for download): the booked lines of
// the month's invoices with the company's own codes, what was paid in it, and what is not in it yet and why. The same figures as
// the files for an accounting package (../../src/bookCodes.ts bookedBills), as numbers and dates.
//
// Text is text: every word from an invoice stands in a cell whose kind is "text" in the file itself (inlineStr), so Excel never
// reads one as a formula, whatever it begins with. One that begins like a formula also has Excel's own mark for text, so it stays
// that when somebody edits the cell. There is no formula, macro, link or outside picture in the file.
// Written here, with no package: an .xlsx is a zip of a few XML files (ECMA-376). The same month gives the same bytes.
import { crc32, deflateRawSync } from "node:zlib";
import { bookedBills, type BookedBill } from "../../src/bookCodes.js";
import { localDay } from "../../src/localDay.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";

type Cell = string | { n: string } | { day: string } | null;
export interface Sheet { name: string; head: readonly string[]; wide: readonly number[]; rows: Cell[][] }

/** Text as XML 1.0 takes it: no character it forbids, and none of Excel's own escapes (_x000D_) made out of somebody's words. */
const xml = (s: string): string => s.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "").replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** What a spreadsheet would read as a formula if it were typed, also in the wide signs of East Asian type. */
const LIKE_A_FORMULA = /^[\s"'\u00a0]*[=+\-@\uff0b\uff0d\uff1d\uff20]/;
const LONGEST = 2_000;
/** Styles by their place in styles.xml below. */
const MONEY = 1, DATE = 2, HEAD = 3, TEXT = 4;

const letter = (i: number): string => (i < 26 ? "" : letter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
function cell(v: Cell, at: string): string {
  if (v === null || v === "") return "";
  if (typeof v === "string") return `<c r="${at}" t="inlineStr"${LIKE_A_FORMULA.test(v) ? ` s="${TEXT}"` : ""}><is><t xml:space="preserve">${xml(v.slice(0, LONGEST))}</t></is></c>`;
  if ("n" in v) return `<c r="${at}" s="${MONEY}"><v>${v.n}</v></c>`;
  // Excel counts days from 30 December 1899.
  return `<c r="${at}" s="${DATE}"><v>${Math.round((Date.parse(`${v.day}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000)}</v></c>`;
}
function sheetXml(s: Sheet): string {
  const last = `${letter(s.head.length - 1)}${s.rows.length + 1}`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.wide.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>`
    + `<row r="1">${s.head.map((h, i) => `<c r="${letter(i)}1" t="inlineStr" s="${HEAD}"><is><t>${xml(h)}</t></is></c>`).join("")}</row>`
    + s.rows.map((r, n) => `<row r="${n + 2}">${r.map((v, i) => cell(v, `${letter(i)}${n + 2}`)).join("")}</row>`).join("")
    + `</sheetData><autoFilter ref="A1:${last}"/></worksheet>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" quotePrefix="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** A zip whose bytes hang on its contents alone: no time of day in it (1 January 1980, the first a zip knows). */
function zip(files: readonly [string, string][]): Uint8Array {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const body = Buffer.from(text, "utf8"), packed = deflateRawSync(body), path = Buffer.from(name, "utf8"), same = Buffer.alloc(26);
    same.writeUInt16LE(20, 0); same.writeUInt16LE(0x0800, 2); same.writeUInt16LE(8, 4); same.writeUInt16LE(0, 6); same.writeUInt16LE(0x21, 8);
    same.writeUInt32LE(crc32(body) >>> 0, 10); same.writeUInt32LE(packed.length, 14); same.writeUInt32LE(body.length, 18); same.writeUInt16LE(path.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    parts.push(Buffer.from("PK\x03\x04", "latin1"), same, path, packed);
    list.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), same, tail, path);
    at += 30 + path.length + packed.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1"); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}

export function workbook(sheets: readonly Sheet[]): Uint8Array {
  const ns = "http://schemas.openxmlformats.org", pkg = `${ns}/package/2006`, doc = `${ns}/officeDocument/2006/relationships`, head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`, type = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  return zip([
    ["[Content_Types].xml", `${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${doc}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${head}<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${doc}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${head}<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${doc}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${doc}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}

const WORDS = {
  en: {
    lines: "Invoices", paid: "Paid", open: "Not in here yet", about: "About this file",
    line_head: ["Supplier", "Invoice number", "Invoice date", "Due date", "Currency", "Account", "Account name", "Cost centre", "VAT code", "VAT %", "Net", "VAT", "VAT may be claimed back", "Paid on", "Purser number"],
    paid_head: ["Paid on", "Supplier", "Invoice number", "Currency", "Amount", "Approval", "Purser number"],
    open_head: ["Purser number", "Supplier", "Invoice number", "Invoice date", "Currency", "Amount", "Why"], about_head: ["About this file"],
    claimed: { yes: "yes", no: "no", abroad: "in another country" }, held: "Not in the books yet: it waits for a check in Purser", unaccepted: "A credit note: somebody accepts it in Purser first", code: "A line needs a VAT code or an account of yours",
    says: (co: string, m: string) => [`${co}, ${m}. Made by Purser. Test money only.`, "Invoices: every booked line of the invoices and credit notes dated in this month; a credit note has a minus.", "Paid: every invoice paid in this month, also one dated earlier.", "Not in here yet: invoices of this month that are not among the lines, and why.",
      "Purser renews this file while nobody changes it. Once you change it, it is yours: Purser leaves it as it is and goes on in a new file beside it."],
  },
  nl: {
    lines: "Facturen", paid: "Betaald", open: "Nog niet hierin", about: "Over dit bestand",
    line_head: ["Leverancier", "Factuurnummer", "Factuurdatum", "Vervaldatum", "Valuta", "Grootboekrekening", "Naam rekening", "Kostenplaats", "Btw-code", "Btw %", "Netto", "Btw", "Btw terug te vragen", "Betaald op", "Nummer in Purser"],
    paid_head: ["Betaald op", "Leverancier", "Factuurnummer", "Valuta", "Bedrag", "Goedkeuring", "Nummer in Purser"],
    open_head: ["Nummer in Purser", "Leverancier", "Factuurnummer", "Factuurdatum", "Valuta", "Bedrag", "Waarom"], about_head: ["Over dit bestand"],
    claimed: { yes: "ja", no: "nee", abroad: "in een ander land" }, held: "Nog niet in de boeken: er moet in Purser nog iemand naar kijken", unaccepted: "Een creditnota: iemand accepteert die eerst in Purser", code: "Een regel heeft nog een btw-code of rekening van jullie nodig",
    says: (co: string, m: string) => [`${co}, ${m}. Gemaakt door Purser. Alleen testgeld.`, "Facturen: elke geboekte regel van de facturen en creditnota's met een datum in deze maand; een creditnota heeft een min.", "Betaald: elke factuur die in deze maand is betaald, ook een oudere.", "Nog niet hierin: facturen van deze maand die niet bij de regels staan, en waarom.",
      "Purser ververst dit bestand zolang niemand het wijzigt. Wijzig je het, dan is het van jou: Purser laat het staan en gaat verder in een nieuw bestand ernaast."],
  },
} as const;

const money = (cents: number): Cell => ({ n: (cents / 100).toFixed(2) });
/** An amount or a day as the invoice's row has it; what is neither stays text, so nothing is guessed. */
const amount = (s: string): Cell => (/^-?\d{1,12}(?:\.\d{1,2})?$/.test(s) ? { n: s } : s);
const day = (s: string | null | undefined): Cell => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && s > "1900-03-01" && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? { day: s } : s ?? null);

type Inv = { id: string; vendor: string; invoice_no: string; currency: string; total: string; body_json: string; status: string };
const paidOn = (body: unknown): string | null => { const at = (body as { paid_at?: unknown }).paid_at; return typeof at === "string" ? localDay(at).slice(0, 10) : null; };

/** The workbook of one month ("2026-12") of one company, in its own language. */
export async function monthWorkbook(sql: Sql, tenantId: string, month: string): Promise<{ bytes: Uint8Array; sheets: Sheet[] }> {
  if (!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month)) throw new Error("not a month");
  const db = new TenantDb(sql, tenantId), co = await sql.first<{ name: string; language: string }>("SELECT name, language FROM tenants WHERE id = ?", [tenantId]);
  const w = WORDS[co?.language === "nl" ? "nl" : "en"], end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const { bills, credits, needs, held, unaccepted } = await bookedBills(db, `${month}-01`, end);
  const all = (await db.upTo<Inv>("invoices", {}, { order: ["id"], max: 100_000 })).rows, byId = new Map(all.map((i) => [i.id, i] as const));
  // A credit note a person accepted stands among the lines with a minus, as in every file (../../src/connections.ts).
  const lines = [...bills, ...credits].flatMap((b: BookedBill) => b.lines.map((l): Cell[] => [b.vendor, b.invoice_no, day(b.issue_date), day(b.due_date), b.currency, l.account, l.account_name, l.cost_centre, l.vat_code, l.rate === null ? null : { n: String(l.rate) }, money(l.net_cents), money(l.vat_cents), l.vat_cents ? w.claimed[l.claimed] : null, b.status === "paid" ? day(paidOn(b)) : null, b.id]));
  const paid = all.filter((i) => i.status === "paid").map((i) => ({ i, body: JSON.parse(i.body_json) as { proposal_id?: unknown } })).map((x) => ({ ...x, on: paidOn(x.body) })).filter((x) => x.on?.startsWith(month)).sort((a, b) => (a.on! + a.i.id < b.on! + b.i.id ? -1 : 1))
    .map(({ i, body, on }): Cell[] => [day(on), i.vendor, i.invoice_no, i.currency, amount(i.total), typeof body.proposal_id === "string" ? body.proposal_id : null, i.id]);
  const open = [...needs.map((n): Cell[] => [n.invoice_id, n.vendor, n.invoice_no, day(n.issue_date), n.currency, amount(n.total), w.code]),
    ...[...held.map((id) => [id, w.held] as const), ...unaccepted.map((id) => [id, w.unaccepted] as const)].map(([id, why]): Cell[] => { const i = byId.get(id), d = i ? (JSON.parse(i.body_json) as { issue_date?: string }).issue_date : null; return [id, i?.vendor ?? "", i?.invoice_no ?? "", day(d), i?.currency ?? "", amount(i?.total ?? ""), why]; })];
  const sheets: Sheet[] = [
    { name: w.lines, head: w.line_head, wide: [30, 18, 13, 13, 9, 12, 26, 13, 10, 8, 13, 13, 16, 13, 16], rows: lines },
    { name: w.paid, head: w.paid_head, wide: [13, 30, 18, 9, 13, 14, 16], rows: paid },
    { name: w.open, head: w.open_head, wide: [16, 30, 18, 13, 9, 13, 56], rows: open },
    { name: w.about, head: w.about_head, wide: [130], rows: w.says(co?.name ?? "", month).map((s): Cell[] => [s]) },
  ];
  return { bytes: workbook(sheets), sheets };
}
