// Purser Office as Word, Excel and PowerPoint files (OFFICE.md): a doc as .docx, a sheet as .xlsx, a deck as .pptx,
// written here with no library: the parts of each package as XML, every text escaped (and characters XML cannot hold
// left out), zipped with node:zlib. No macro, no external link, no embedded object is ever written; a formula goes into
// the sheet only when Purser's own engine read it, with the value it computed cached beside it. Fixed timestamps in the
// zip, so the same file writes the same bytes.
import { crc32, deflateRawSync } from "node:zlib";
import { evaluate, parseRef, show } from "./sheet.js";

// ---- zip -------------------------------------------------------------------------------------------------------------
/** A zip of the given parts (deflated), in the order given; DOS time fixed at 1980-01-01 00:00. */
export function zip(parts: readonly { name: string; data: string | Buffer }[]): Buffer {
  const local: Buffer[] = [], central: Buffer[] = []; let offset = 0;
  for (const p of parts) {
    const raw = typeof p.data === "string" ? Buffer.from(p.data, "utf8") : p.data, body = deflateRawSync(raw), name = Buffer.from(p.name, "utf8"), crc = crc32(raw) >>> 0;
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    local.push(h, name, body);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10); c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(parts.length, 8); e.writeUInt16LE(parts.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, e]);
}

/** Text for XML: escaped, and the characters XML 1.0 cannot hold taken out. */
// eslint-disable-next-line no-control-regex
export const x = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const core = (title: string) => `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(title)}</dc:title><dc:creator>Purser Office</dc:creator></cp:coreProperties>`;
const rootRels = (main: string, type: string) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${main}"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
const CT_CORE = '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>';
const CT_DEFAULT = '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>';

/** Inline Markdown in a run list: **bold**, *italic*, `code`; links and images as their text (nothing is linked). */
function runs(text: string, rPr: (b: boolean, i: boolean, c: boolean) => string, wrap: (props: string, t: string) => string): string {
  const plain = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "[image: $1]").replace(/\[([^\]]+)\]\(([^)]*)\)/g, "$1 ($2)");
  const out: string[] = [], re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g; let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(plain))) {
    if (m.index > last) out.push(wrap(rPr(false, false, false), plain.slice(last, m.index)));
    const t = m[0]; out.push(t.startsWith("**") ? wrap(rPr(true, false, false), t.slice(2, -2)) : t.startsWith("`") ? wrap(rPr(false, false, true), t.slice(1, -1)) : wrap(rPr(false, true, false), t.slice(1, -1)));
    last = m.index + t.length;
  }
  if (last < plain.length) out.push(wrap(rPr(false, false, false), plain.slice(last)));
  return out.join("");
}

// ---- docx ------------------------------------------------------------------------------------------------------------
export function docx(title: string, body: string): Buffer {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const wr = (b: boolean, i: boolean, c: boolean) => (b || i || c ? `<w:rPr>${b ? "<w:b/>" : ""}${i ? "<w:i/>" : ""}${c ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : ""}</w:rPr>` : "");
  const run = (props: string, t: string) => `<w:r>${props}<w:t xml:space="preserve">${x(t)}</w:t></w:r>`;
  const para = (style: string | null, text: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${runs(text, wr, run)}</w:p>`;
  const ps: string[] = [para("Title", title)]; let code = false, table: string[][] = [];
  const cell = (t: string, head: boolean) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="1F2A55"/>' : ""}</w:tcPr><w:p>${runs(t, (b, i, c) => wr(b || head, i, c).replace("<w:rPr>", head ? '<w:rPr><w:color w:val="FFFFFF"/>' : "<w:rPr>") || (head ? '<w:rPr><w:b/><w:color w:val="FFFFFF"/></w:rPr>' : ""), run)}</w:p></w:tc>`;
  const flush = () => {
    if (!table.length) return;
    const B = '<w:top w:val="single" w:sz="4" w:color="D0D5E0"/><w:left w:val="single" w:sz="4" w:color="D0D5E0"/><w:bottom w:val="single" w:sz="4" w:color="D0D5E0"/><w:right w:val="single" w:sz="4" w:color="D0D5E0"/><w:insideH w:val="single" w:sz="4" w:color="D0D5E0"/><w:insideV w:val="single" w:sz="4" w:color="D0D5E0"/>';
    ps.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${B}</w:tblBorders></w:tblPr>${table.map((row, i) => `<w:tr>${row.map((c) => cell(c, i === 0)).join("")}</w:tr>`).join("")}</w:tbl><w:p/>`);
    table = [];
  };
  for (const line of body.replace(/\r/g, "").split("\n")) {
    // A Markdown table becomes a Word table: the first row the header, the |---| line left out.
    if (!code && /^\s*\|.*\|\s*$/.test(line)) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(line)) table.push(line.trim().slice(1, -1).split("|").map((c) => c.trim())); continue; }
    flush();
    if (/^```/.test(line)) { code = !code; continue; }
    if (code) { ps.push(`<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr>${run("", line)}</w:p>`); continue; }
    const h = /^(#{1,3})\s+(.*)$/.exec(line), li = /^\s*[-*+]\s+(?:\[( |x)\]\s+)?(.*)$/.exec(line), ol = /^\s*(\d+)[.)]\s+(.*)$/.exec(line), q = /^>\s?(.*)$/.exec(line);
    if (h) ps.push(para(`Heading${h[1]!.length}`, h[2]!));
    else if (li) ps.push(para("ListParagraph", `${li[1] === "x" ? "☑ " : li[1] === " " ? "☐ " : "• "}${li[2]}`));
    else if (ol) ps.push(para("ListParagraph", `${ol[1]}. ${ol[2]}`));
    else if (q) ps.push(para("Quote", q[1]!));
    else if (/^\s*(---|\*\*\*)\s*$/.test(line)) ps.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="AAAAAA"/></w:pBdr></w:pPr></w:p>');
    else if (line.trim()) ps.push(para(null, line));
  }
  flush();
  const document = `${HEAD}<w:document ${W}><w:body>${ps.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1418" w:right="1418" w:bottom="1418" w:left="1418" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const style = (id: string, name: string, rpr: string, ppr = "") => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:qFormat/>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}<w:rPr>${rpr}</w:rPr></w:style>`;
  const styles = `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + style("Title", "Title", '<w:b/><w:sz w:val="52"/><w:color w:val="1F2A55"/>', '<w:spacing w:after="240"/>')
    + style("Heading1", "heading 1", '<w:b/><w:sz w:val="36"/><w:color w:val="1F2A55"/>', '<w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/>')
    + style("Heading2", "heading 2", '<w:b/><w:sz w:val="28"/><w:color w:val="2F4FC4"/>', '<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/>')
    + style("Heading3", "heading 3", '<w:b/><w:sz w:val="24"/>', '<w:keepNext/><w:spacing w:before="200" w:after="60"/><w:outlineLvl w:val="2"/>')
    + style("ListParagraph", "List Paragraph", "", '<w:ind w:left="360"/>')
    + style("Quote", "Quote", '<w:i/><w:color w:val="555555"/>', '<w:ind w:left="567"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="2F4FC4"/></w:pBdr>')
    + style("Code", "Code", '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/>', '<w:spacing w:after="0"/><w:shd w:val="clear" w:color="auto" w:fill="F2F4F8"/>')
    + "</w:styles>";
  return zip([
    { name: "[Content_Types].xml", data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${CT_DEFAULT}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>${CT_CORE}</Types>` },
    { name: "_rels/.rels", data: rootRels("word/document.xml", "officeDocument") },
    { name: "docProps/core.xml", data: core(title) },
    { name: "word/document.xml", data: document },
    { name: "word/styles.xml", data: styles },
    { name: "word/_rels/document.xml.rels", data: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
  ]);
}

// ---- xlsx ------------------------------------------------------------------------------------------------------------
export function xlsx(title: string, cells: Readonly<Record<string, string>>): Buffer {
  const v = evaluate(cells), rows = new Map<number, { col: number; xml: string }[]>();
  for (const [name, raw] of Object.entries(cells)) {
    const r = parseRef(name); if (!r || raw === "") continue;
    const ref = name.toUpperCase(), val = v[ref];
    let xml: string;
    if (raw.startsWith("=")) {
      const shown = show(val ?? ""), err = /^#/.test(shown), num = typeof val === "number" && Number.isFinite(val);
      // A formula Purser's engine could not read goes in as the text it is, never as a formula Excel would run.
      xml = err ? `<c r="${ref}" t="inlineStr" s="0"><is><t xml:space="preserve">${x(raw)}</t></is></c>` : num ? `<c r="${ref}"${Number.isInteger(val) ? "" : ' s="2"'}><f>${x(raw.slice(1))}</f><v>${val}</v></c>` : `<c r="${ref}" t="str"><f>${x(raw.slice(1))}</f><v>${x(shown)}</v></c>`;
    } else if (/^-?\d+(\.\d+)?$/.test(raw.trim())) xml = `<c r="${ref}"><v>${Number(raw)}</v></c>`;
    else xml = `<c r="${ref}" t="inlineStr"${r.row === 0 ? ' s="1"' : ""}><is><t xml:space="preserve">${x(raw)}</t></is></c>`;
    (rows.get(r.row) ?? rows.set(r.row, []).get(r.row)!).push({ col: r.col, xml });
  }
  const data = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([r, cs]) => `<row r="${r + 1}">${cs.sort((a, b) => a.col - b.col).map((c) => c.xml).join("")}</row>`).join("");
  const S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const sheet = `${HEAD}<worksheet ${S}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="28" customWidth="1"/><col min="2" max="26" width="14" customWidth="1"/></cols><sheetData>${data}</sheetData></worksheet>`;
  const styles = `${HEAD}<styleSheet ${S}><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F2A55"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const name = x(title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31).trim() || "Sheet1");
  return zip([
    { name: "[Content_Types].xml", data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${CT_DEFAULT}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${CT_CORE}</Types>` },
    { name: "_rels/.rels", data: rootRels("xl/workbook.xml", "officeDocument") },
    { name: "docProps/core.xml", data: core(title) },
    { name: "xl/workbook.xml", data: `${HEAD}<workbook ${S} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets><calcPr fullCalcOnLoad="1"/></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/worksheets/sheet1.xml", data: sheet },
    { name: "xl/styles.xml", data: styles },
  ]);
}

// ---- pptx ------------------------------------------------------------------------------------------------------------
const P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
const RELS = (...r: string[]) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${r.join("")}</Relationships>`;
const THEMES = { night: ["06070B", "E8EAF4", "8AB4FF"], paper: ["FBFAF7", "16161A", "2F4FC4"], purser: ["0F1230", "EEEAFF", "8AB4FF"] } as const;

export function pptx(title: string, theme: keyof typeof THEMES, slides: readonly { title: string; body: string; notes?: string; layout?: string }[]): Buffer {
  const [bg, ink, accent] = THEMES[theme] ?? THEMES.purser, EMU_W = 12192000, EMU_H = 6858000;
  const ar = (b: boolean, i: boolean, c: boolean) => `<a:rPr lang="en-GB" dirty="0"${b ? ' b="1"' : ""}${i ? ' i="1"' : ""}><a:solidFill><a:srgbClr val="${ink}"/></a:solidFill>${c ? '<a:latin typeface="Consolas"/>' : ""}</a:rPr>`;
  const arun = (props: string, t: string) => `<a:r>${props}<a:t>${x(t)}</a:t></a:r>`;
  const box = (id: number, name: string, y: number, h: number, paras: string, size: number) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="${y}"/><a:ext cx="${EMU_W - 1371600}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras.replace(/<a:p>/g, `<a:p><a:pPr><a:defRPr sz="${size}"/></a:pPr>`)}</p:txBody></p:sp>`;
  const para = (t: string, size: number, bullet = false) => `<a:p>${runs(bullet ? `• ${t}` : t, ar, arun).replace(/<a:rPr lang="en-GB" dirty="0"/g, `<a:rPr lang="en-GB" sz="${size}" dirty="0"`)}</a:p>`;
  const slideXml = (s: { title: string; body: string; layout?: string }, n: number) => {
    const lines = s.body.replace(/\r/g, "").split("\n").filter((l) => l.trim() && !/^\|\|\s*$/.test(l));
    const big = s.layout === "title" || s.layout === "number" || s.layout === "quote";
    const bodyParas = lines.map((l) => { const li = /^\s*[-*+]\s+(.*)$/.exec(l); return li ? para(li[1]!, 2400, true) : para(l.replace(/^#+\s*|^>\s?/, ""), big ? 3200 : 2400); }).join("") || "<a:p><a:endParaRPr/></a:p>";
    const accentBar = `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Accent"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="${big ? 2650000 : 1450000}"/><a:ext cx="1100000" cy="54000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${accent}"/></a:solidFill></p:spPr></p:sp>`;
    const num = `<p:sp><p:nvSpPr><p:cNvPr id="5" name="Number"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${EMU_W - 1600000}" y="${EMU_H - 600000}"/><a:ext cx="1100000" cy="400000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="r"/><a:r><a:rPr lang="en-GB" sz="1200" dirty="0"><a:solidFill><a:srgbClr val="${accent}"/></a:solidFill></a:rPr><a:t>${n} / ${slides.length}</a:t></a:r></a:p></p:txBody></p:sp>`;
    return `${HEAD}<p:sld ${P}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>`
      + box(2, "Title", big ? 1500000 : 500000, big ? 1100000 : 900000, para(s.title, big ? 5400 : 3600).replace('dirty="0"', 'b="1" dirty="0"'), big ? 5400 : 3600)
      + accentBar + box(3, "Body", big ? 2900000 : 1700000, EMU_H - (big ? 3700000 : 2500000), bodyParas, 2400) + num
      + "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>";
  };
  const theme1 = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Purser"><a:themeElements><a:clrScheme name="Purser"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2A55"/></a:dk2><a:lt2><a:srgbClr val="EEF1F6"/></a:lt2><a:accent1><a:srgbClr val="3E63DD"/></a:accent1><a:accent2><a:srgbClr val="12A594"/></a:accent2><a:accent3><a:srgbClr val="F5B91A"/></a:accent3><a:accent4><a:srgbClr val="E5484D"/></a:accent4><a:accent5><a:srgbClr val="8E4EC6"/></a:accent5><a:accent6><a:srgbClr val="F76B15"/></a:accent6><a:hlink><a:srgbClr val="3E63DD"/></a:hlink><a:folHlink><a:srgbClr val="8E4EC6"/></a:folHlink></a:clrScheme><a:fontScheme name="Purser"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Purser"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
  const spTree = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>';
  const master = `${HEAD}<p:sldMaster ${P}><p:cSld>${"<p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg>"}${spTree}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;
  const layout = `${HEAD}<p:sldLayout ${P} type="blank" preserve="1"><p:cSld name="Blank">${spTree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const ids = slides.map((_, i) => i + 1);
  const presentation = `${HEAD}<p:presentation ${P} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${ids.map((i) => `<p:sldId id="${255 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${EMU_W}" cy="${EMU_H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  return zip([
    { name: "[Content_Types].xml", data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${CT_DEFAULT}<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${ids.map((i) => `<Override PartName="/ppt/slides/slide${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}${CT_CORE}</Types>` },
    { name: "_rels/.rels", data: rootRels("ppt/presentation.xml", "officeDocument") },
    { name: "docProps/core.xml", data: core(title) },
    { name: "ppt/presentation.xml", data: presentation },
    { name: "ppt/_rels/presentation.xml.rels", data: RELS(REL("rId1", "slideMaster", "slideMasters/slideMaster1.xml"), ...ids.map((i) => REL(`rId${i + 1}`, "slide", `slides/slide${i}.xml`)), REL(`rId${slides.length + 2}`, "theme", "theme/theme1.xml")) },
    { name: "ppt/slideMasters/slideMaster1.xml", data: master },
    { name: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: RELS(REL("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"), REL("rId2", "theme", "../theme/theme1.xml")) },
    { name: "ppt/slideLayouts/slideLayout1.xml", data: layout },
    { name: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: RELS(REL("rId1", "slideMaster", "../slideMasters/slideMaster1.xml")) },
    { name: "ppt/theme/theme1.xml", data: theme1 },
    ...slides.flatMap((s, i) => [{ name: `ppt/slides/slide${i + 1}.xml`, data: slideXml(s, i + 1) }, { name: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: RELS(REL("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml")) }]),
  ]);
}
