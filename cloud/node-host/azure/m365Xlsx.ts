// An .xlsx written by hand, with no package: a zip of XML files (ECMA-376, parts 1 and 2). What ./m365Workbook.ts needs and no more:
// text, numbers, days, formulas of our own, looks, merged cells, real tables with a filter, bar charts, frozen heads and A4 pages.
//
// Text is text: every word from outside stands in a cell whose kind is "text" in the file itself (inlineStr), so Excel never reads one as a
// formula, whatever it begins with. One that begins like a formula also has Excel's own mark for text, so it stays that when somebody edits
// the cell. A formula is a kind of its own (Sum) that is made of nothing but ranges of cells: no word of anybody can come into one. There
// is no macro, link or outside picture in the file. The same contents give the same bytes: there is no time in it, and no chance.
import { crc32, deflateRawSync } from "node:zlib";

/** How a cell looks. Colours are six hexadecimal signs; `format`: Excel's own code for a number, ours and never a word from outside. */
export interface Look { font?: string; size?: number; bold?: boolean; color?: string; fill?: string; format?: string; align?: "left" | "center" | "right"; up?: "top" | "center" | "bottom"; wrap?: boolean; indent?: number; under?: string; box?: string }
/** The sum of one column of cells where the others are what they have to be, with its value for a program that does not reckon. */
export interface Sum { sum: Range; where: readonly (readonly [Range, At])[]; value: number }
export interface Range { sheet: string; column: string; from: number; to: number }
/** A cell to compare with, on the sheet of the formula: at least it, at most it, or the same. */
export interface At { cell: string; is?: ">=" | "<=" }
export type Cell = string | { n: string; look?: Look } | { day: string; look?: Look } | { t: string; look: Look } | (Sum & { look?: Look }) | { look: Look } | null;
export interface Table { /** The place of its head. */ row: number; name: string; head: readonly string[]; look: Look; /** The places of the columns whose head stands at the right, as their figures do, and clear of the filter's button. */ right?: readonly number[]; rows: number }
export interface Bars { at: { from: [column: number, row: number]; to: [column: number, row: number] }; title: string; flat: boolean; color: string; soft: string; ink: string; font: string; format: string; words: Range; figures: Range; labels: readonly string[]; values: readonly number[]; /** The place of one that is no single thing, such as the rest: in the lighter step. */ light?: { at: number; color: string } }
export interface Sheet {
  name: string; wide: readonly number[]; rows: readonly (readonly Cell[])[];
  /** Heights in points, by the row's place; a row without one is as high as Excel makes it. */ tall?: Readonly<Record<number, number>>;
  merged?: readonly string[]; table?: Table; bars?: readonly Bars[]; /** Rows that stay in sight, and stand on every page. */ frozen?: number;
  /** The sheet is a page: no lines between the cells, upright, on one side of A4. */ page?: boolean;
  tab?: string;
}

const NS = "http://schemas.openxmlformats.org", MAIN = `${NS}/spreadsheetml/2006/main`, DOC = `${NS}/officeDocument/2006/relationships`, HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
/** Text as XML 1.0 takes it: no character it forbids, and none of Excel's own escapes (_x000D_) made out of somebody's words. */
export const xml = (s: string): string => s.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "").replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** What a spreadsheet would read as a formula if it were typed, also in the wide signs of East Asian type. */
export const LIKE_A_FORMULA = /^[\s"'\u00a0]*[=+\-@\uff0b\uff0d\uff1d\uff20]/;
/** An amount, a little away from the words that follow it. */
const MONEY: Look = { format: "money", align: "right", indent: 2 };
const LONGEST = 2_000, NUMBER = /^-?\d{1,15}(?:\.\d{1,6})?$/, NAME = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;
export const letter = (i: number): string => (i < 26 ? "" : letter(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
/** Excel counts days from 30 December 1899. */
export const dayNumber = (day: string): number => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86_400_000);

const quoted = (sheet: string): string => `'${sheet.replace(/'/g, "''")}'`;
const range = (r: Range): string => {
  if (!/^[A-Z]{1,2}$/.test(r.column) || !Number.isSafeInteger(r.from) || !Number.isSafeInteger(r.to) || r.from < 1 || r.to < r.from) throw new Error("not a range of cells");
  return `${quoted(r.sheet)}!$${r.column}$${r.from}:$${r.column}$${r.to}`;
};
function formula(s: Sum): string {
  const where = s.where.map(([r, at]) => { if (!/^\$?[A-Z]{1,2}\$?\d{1,6}$/.test(at.cell)) throw new Error("not a cell"); return `,${range(r)},${at.is ? `"${at.is}"&` : ""}${at.cell}`; });
  return where.length ? `SUMIFS(${range(s.sum)}${where.join("")})` : `SUM(${range(s.sum)})`;
}

/** Every look that is asked for, once, as styles.xml wants them. */
class Looks {
  private readonly fonts: string[] = [`<font><sz val="11"/><name val="Arial"/><family val="2"/></font>`];
  private readonly fills: string[] = [`<fill><patternFill patternType="none"/></fill>`, `<fill><patternFill patternType="gray125"/></fill>`];
  private readonly borders: string[] = [`<border><left/><right/><top/><bottom/><diagonal/></border>`];
  private readonly formats: string[] = [];
  private readonly xfs: string[] = [`<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`];
  private static place(list: string[], one: string): number { const at = list.indexOf(one); return at < 0 ? list.push(one) - 1 : at; }
  of(l: Look, text: boolean): number {
    const font = Looks.place(this.fonts, `<font>${l.bold ? "<b/>" : ""}<sz val="${l.size ?? 11}"/>${l.color ? `<color rgb="FF${l.color}"/>` : ""}<name val="${xml(l.font ?? "Arial")}"/><family val="2"/></font>`);
    const fill = l.fill ? Looks.place(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${l.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (n: string, c: string | undefined, how = "thin") => (c ? `<${n} style="${how}"><color rgb="FF${c}"/></${n}>` : `<${n}/>`);
    const border = l.under || l.box ? Looks.place(this.borders, `<border>${side("left", l.box)}${side("right", l.box)}${side("top", l.box)}${side("bottom", l.box ?? l.under)}<diagonal/></border>`) : 0;
    const format = text ? 49 : l.format === undefined || l.format === "General" ? 0 : l.format === "day" ? 14 : l.format === "money" ? 4 : 164 + Looks.place(this.formats, l.format);
    const align = l.align || l.up || l.wrap || l.indent ? `<alignment${l.align ? ` horizontal="${l.align}"` : ""}${l.up ? ` vertical="${l.up}"` : ""}${l.wrap ? ` wrapText="1"` : ""}${l.indent ? ` indent="${l.indent}"` : ""}/>` : "";
    return Looks.place(this.xfs, `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${format ? ` applyNumberFormat="1"` : ""} applyFont="1"${fill ? ` applyFill="1"` : ""}${border ? ` applyBorder="1"` : ""}${text ? ` quotePrefix="1"` : ""}${align ? ` applyAlignment="1">${align}</xf>` : "/>"}`);
  }
  /** `table`: the look of every table: a head in one colour, and a thin line under each row. */
  xml(table: { head: string; on: string; line: string }): string {
    return `${HEAD}<styleSheet xmlns="${MAIN}">${this.formats.length ? `<numFmts count="${this.formats.length}">${this.formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(f)}"/>`).join("")}</numFmts>` : ""}<fonts count="${this.fonts.length}">${this.fonts.join("")}</fonts><fills count="${this.fills.length}">${this.fills.join("")}</fills><borders count="${this.borders.length}">${this.borders.join("")}</borders>`
      + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.xfs.length}">${this.xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`
      + `<dxfs count="2"><dxf><border><bottom style="thin"><color rgb="FF${table.line}"/></bottom><horizontal style="thin"><color rgb="FF${table.line}"/></horizontal></border></dxf><dxf><font><b/><color rgb="FF${table.on}"/></font><fill><patternFill patternType="solid"><fgColor rgb="FF${table.head}"/><bgColor rgb="FF${table.head}"/></patternFill></fill></dxf></dxfs>`
      + `<tableStyles count="1" defaultTableStyle="Purser" defaultPivotStyle="PivotStyleLight16"><tableStyle name="Purser" pivot="0" count="2"><tableStyleElement type="wholeTable" dxfId="0"/><tableStyleElement type="headerRow" dxfId="1"/></tableStyle></tableStyles></styleSheet>`;
  }
}

function cell(v: Cell, at: string, looks: Looks): string {
  if (v === null || v === "") return "";
  const text = (t: string, l: Look | null): string => { const odd = LIKE_A_FORMULA.test(t), s = l || odd ? looks.of(l ?? {}, odd) : 0; return `<c r="${at}"${s ? ` s="${s}"` : ""} t="inlineStr"><is><t xml:space="preserve">${xml(t.slice(0, LONGEST))}</t></is></c>`; };
  if (typeof v === "string") return text(v, null);
  if ("t" in v) return text(v.t, v.look);
  if ("n" in v) { if (!NUMBER.test(v.n)) throw new Error("not a number"); return `<c r="${at}" s="${looks.of(v.look ?? MONEY, false)}"><v>${v.n}</v></c>`; }
  if ("day" in v) return `<c r="${at}" s="${looks.of({ align: "left", ...v.look, format: "day" }, false)}"><v>${dayNumber(v.day)}</v></c>`;
  if ("sum" in v) return `<c r="${at}" s="${looks.of(v.look ?? MONEY, false)}"><f>${xml(formula(v))}</f><v>${v.value.toFixed(2)}</v></c>`;
  return `<c r="${at}" s="${looks.of(v.look, false)}"/>`;
}
const place = (t: Table): string => `A${t.row}:${letter(t.head.length - 1)}${t.row + Math.max(1, t.rows)}`;
/** The rows of a sheet are numbered from 1, a table's head among them, its words from the file's own list of them (Excel holds a head to its table by these). */
function sheetXml(s: Sheet, looks: Looks, shared: string[]): string {
  const body = s.rows.map((r, n) => {
    const row = n + 1, tall = s.tall?.[row], head = s.table?.row === row;
    const cells = head ? s.table!.head.map((h, i) => `<c r="${letter(i)}${row}" s="${looks.of({ ...s.table!.look, ...(s.table!.right?.includes(i) ? { align: "right", indent: 2 } : {}) }, false)}" t="s"><v>${shared.push(h) - 1}</v></c>`).join("") : r.map((v, i) => cell(v, `${letter(i)}${row}`, looks)).join("");
    return cells || tall ? `<row r="${row}"${tall ? ` ht="${tall}" customHeight="1"` : ""}>${cells}</row>` : "";
  }).join("");
  const last = `${letter(Math.max(1, s.wide.length) - 1)}${Math.max(1, s.rows.length, s.table ? s.table.row + 1 : 0)}`;
  return `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${DOC}"><sheetPr>${s.tab ? `<tabColor rgb="FF${s.tab}"/>` : ""}<pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}"/>`
    + `<sheetViews><sheetView${s.page ? ` showGridLines="0" tabSelected="1"` : ""} workbookViewId="0">${s.frozen ? `<pane ySplit="${s.frozen}" topLeftCell="A${s.frozen + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${s.frozen + 1}" sqref="A${s.frozen + 1}"/>` : ""}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
    + `<cols>${s.wide.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${body}</sheetData>`
    + (s.merged?.length ? `<mergeCells count="${s.merged.length}">${s.merged.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "")
    + `<pageMargins left="0.4" right="0.4" top="0.4" bottom="0.55" header="0.3" footer="0.25"/><pageSetup paperSize="9" orientation="${s.page ? "portrait" : "landscape"}" fitToWidth="1" fitToHeight="${s.page ? 1 : 0}"/><headerFooter><oddFooter>&amp;R&amp;8&amp;P / &amp;N</oddFooter></headerFooter>`
    // An invoice number of digits alone is a number written as text to Excel, and it would mark each with a green corner.
    + (s.table ? `<ignoredErrors><ignoredError sqref="${place(s.table)}" numberStoredAsText="1"/></ignoredErrors>` : "")
    + (s.bars?.length ? `<drawing r:id="rId1"/>` : "") + (s.table ? `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>` : "") + `</worksheet>`;
}

function tableXml(t: Table, id: number): string {
  if (!NAME.test(t.name)) throw new Error("not a table's name");
  return `${HEAD}<table xmlns="${MAIN}" id="${id}" name="${t.name}" displayName="${t.name}" ref="${place(t)}" totalsRowShown="0"><autoFilter ref="${place(t)}"/><tableColumns count="${t.head.length}">${t.head.map((h, i) => `<tableColumn id="${i + 1}" name="${xml(h)}"/>`).join("")}</tableColumns><tableStyleInfo name="Purser" showFirstColumn="0" showLastColumn="0" showRowStripes="0" showColumnStripes="0"/></table>`;
}

/** One row of bars in one flat colour, its figures at their ends, and no lines behind them. What each bar is and how long it is stands in cells too. */
function chartXml(b: Bars): string {
  const letters = (color: string, size: number): string => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${b.font}"/><a:cs typeface="${b.font}"/></a:defRPr></a:pPr><a:endParaRPr lang="en-GB"/></a:p></c:txPr>`;
  const none = `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>`, flat = (c: string): string => `<c:spPr><a:solidFill><a:srgbClr val="${c}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>`;
  const points = (v: readonly (string | number)[]): string => `<c:ptCount val="${v.length}"/>${v.map((x, i) => `<c:pt idx="${i}"><c:v>${typeof x === "number" ? x.toFixed(2) : xml(x.slice(0, 200))}</c:v></c:pt>`).join("")}`;
  return `${HEAD}<c:chartSpace xmlns:c="${NS}/drawingml/2006/chart" xmlns:a="${NS}/drawingml/2006/main" xmlns:r="${DOC}"><c:date1904 val="0"/><c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/><c:barChart><c:barDir val="${b.flat ? "bar" : "col"}"/><c:grouping val="clustered"/><c:varyColors val="0"/>`
    + `<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>${xml(b.title)}</c:v></c:tx>${flat(b.color)}<c:invertIfNegative val="0"/>${b.light ? `<c:dPt><c:idx val="${b.light.at}"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/>${flat(b.light.color)}</c:dPt>` : ""}`
    + `<c:dLbls><c:numFmt formatCode="${xml(b.format)}" sourceLinked="0"/>${none}${letters(b.ink, 1000)}<c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`
    + `<c:cat><c:strRef><c:f>${xml(range(b.words))}</c:f><c:strCache>${points(b.labels)}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${xml(range(b.figures))}</c:f><c:numCache><c:formatCode>General</c:formatCode>${points(b.values)}</c:numCache></c:numRef></c:val></c:ser>`
    + `<c:gapWidth val="${b.flat ? 45 : 60}"/><c:axId val="1001"/><c:axId val="1002"/></c:barChart>`
    + `<c:catAx><c:axId val="1001"/><c:scaling><c:orientation val="${b.flat ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${b.flat ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>${none}${letters(b.soft, 1000)}<c:crossAx val="1002"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="60"/><c:noMultiLvlLbl val="1"/></c:catAx>`
    + `<c:valAx><c:axId val="1002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="1"/><c:axPos val="${b.flat ? "b" : "l"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="1001"/><c:crosses val="autoZero"/></c:valAx>${none}</c:plotArea><c:plotVisOnly val="0"/><c:dispBlanksAs val="gap"/></c:chart>`
    + `<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>${letters(b.ink, 1000)}</c:chartSpace>`;
}
const drawingXml = (bars: readonly Bars[]): string => `${HEAD}<xdr:wsDr xmlns:xdr="${NS}/drawingml/2006/spreadsheetDrawing" xmlns:a="${NS}/drawingml/2006/main">${bars.map((b, i) => {
  const corner = (n: string, [c, r]: [number, number]): string => `<xdr:${n}><xdr:col>${c}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${r}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${n}>`;
  return `<xdr:twoCellAnchor editAs="oneCell">${corner("from", b.at.from)}${corner("to", b.at.to)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="${xml(b.title)}" descr="${xml(`${b.title}: ${b.labels.map((l, k) => `${l} ${b.values[k]!.toFixed(2)}`).join("; ")}`.slice(0, 900))}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS}/drawingml/2006/chart"><c:chart xmlns:c="${NS}/drawingml/2006/chart" xmlns:r="${DOC}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
}).join("")}</xdr:wsDr>`;

/** A zip whose bytes hang on its contents alone: no time of day in it (1 January 1980, the first a zip knows). */
function zip(files: readonly (readonly [string, string])[]): Uint8Array {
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

/** `title`: what the file is called where a program lists it. `table`: the colours of every table. */
export function workbook(sheets: readonly Sheet[], o: { title: string; table: { head: string; on: string; line: string } }): Uint8Array {
  const looks = new Looks(), shared: string[] = [], pages = sheets.map((s) => sheetXml(s, looks, shared));
  const type = "application/vnd.openxmlformats-officedocument", rel = (id: number, kind: string, to: string): string => `<Relationship Id="rId${id}" Type="${DOC}/${kind}" Target="${to}"/>`, rels = (list: string): string => `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships">${list}</Relationships>`;
  const files: [string, string, string?][] = [], bars: Bars[] = [];
  let tables = 0, drawings = 0;
  sheets.forEach((s, i) => {
    if (s.table && s.bars?.length) throw new Error("a sheet has a table or charts, and not both");
    files.push([`xl/worksheets/sheet${i + 1}.xml`, pages[i]!, `${type}.spreadsheetml.worksheet+xml`]);
    if (s.table) { const n = ++tables; files.push([`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, rels(rel(1, "table", `../tables/table${n}.xml`))], [`xl/tables/table${n}.xml`, tableXml(s.table, n), `${type}.spreadsheetml.table+xml`]); }
    if (s.bars?.length) {
      const n = ++drawings, first = bars.length + 1;
      files.push([`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, rels(rel(1, "drawing", `../drawings/drawing${n}.xml`))], [`xl/drawings/drawing${n}.xml`, drawingXml(s.bars), `${type}.drawing+xml`], [`xl/drawings/_rels/drawing${n}.xml.rels`, rels(s.bars.map((_, k) => rel(k + 1, "chart", `../charts/chart${first + k}.xml`)).join(""))]);
      for (const b of s.bars) { bars.push(b); files.push([`xl/charts/chart${bars.length}.xml`, chartXml(b), `${type}.drawingml.chart+xml`]); }
    }
  });
  // What stays in sight stands on each printed page too.
  const names = sheets.flatMap((s, i) => (s.frozen ? [`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xml(quoted(s.name))}!$1:$${s.frozen}</definedName>`] : []));
  files.push(["xl/workbook.xml", `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${DOC}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="17600" activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${names.length ? `<definedNames>${names.join("")}</definedNames>` : ""}</workbook>`, `${type}.spreadsheetml.sheet.main+xml`],
    ["xl/_rels/workbook.xml.rels", rels([...sheets.map((_, i) => rel(i + 1, "worksheet", `worksheets/sheet${i + 1}.xml`)), rel(sheets.length + 1, "styles", "styles.xml"), rel(sheets.length + 2, "sharedStrings", "sharedStrings.xml")].join(""))],
    ["xl/styles.xml", looks.xml(o.table), `${type}.spreadsheetml.styles+xml`],
    ["xl/sharedStrings.xml", `${HEAD}<sst xmlns="${MAIN}" count="${shared.length}" uniqueCount="${shared.length}">${shared.map((s) => `<si><t xml:space="preserve">${xml(s)}</t></si>`).join("")}</sst>`, `${type}.spreadsheetml.sharedStrings+xml`],
    ["docProps/core.xml", `${HEAD}<cp:coreProperties xmlns:cp="${NS}/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(o.title)}</dc:title><dc:creator>Purser</dc:creator></cp:coreProperties>`, "application/vnd.openxmlformats-package.core-properties+xml"]);
  return zip([
    ["[Content_Types].xml", `${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${files.flatMap(([p, , t]) => (t ? [`<Override PartName="/${p}" ContentType="${t}"/>`] : [])).join("")}</Types>`],
    ["_rels/.rels", rels(`${rel(1, "officeDocument", "xl/workbook.xml")}<Relationship Id="rId2" Type="${NS}/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`)],
    ...files.map(([p, t]) => [p, t] as const),
  ]);
}
