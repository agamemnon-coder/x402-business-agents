// The month's workbook itself (cloud/node-host/azure/m365Workbook.ts, m365Xlsx.ts): what its first sheet says is what the records say, a word from
// an invoice is text in the file and never a formula, sums are ours alone over our own cells with their value beside them, two currencies are
// never added, and the package is whole: every part is declared, every table fits its cells, every chart names the cells it is drawn from.
// That it opens without a word of repair was tried by hand with the schemas of ISO/IEC 29500 and LibreOffice (infra/azure/services/m365.md).
import { inflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { monthWorkbook } from "../cloud/node-host/azure/m365Workbook.js";
import { workbook, type Cell, type Sheet } from "../cloud/node-host/azure/m365Xlsx.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const unzip = (b: Uint8Array): Record<string, string> => { const out: Record<string, string> = {}, v = Buffer.from(b); let at = 0; while (v.readUInt32LE(at) === 0x04034b50) { const n = v.readUInt16LE(at + 26), packed = v.readUInt32LE(at + 18), name = v.toString("utf8", at + 30, at + 30 + n); out[name] = inflateRawSync(v.subarray(at + 30 + n, at + 30 + n + packed)).toString("utf8"); at += 30 + n + packed; } return out; };
/** How far two colours are apart, as WCAG 2 reckons it. */
const contrast = (a: string, b: string): number => { const lum = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i]!, 0), [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };
const M = "2026-11", COLOURS = { head: "0B1C2C", on: "FFFFFF", line: "C5D1D6" };
let c: TestCloud, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("company-a"); B = await c.tenant("company-b"); await c.env.sql.run("UPDATE tenants SET language = 'en'"); });
afterEach(() => { c.close(); });

let n = 0, entry = 0;
interface Made { vendor?: string; no?: string; total?: string; currency?: string; status?: string; came?: string; paid?: string; codes?: [string, string][]; account?: string; kind?: string; t?: TestTenant }
async function invoice(o: Made = {}): Promise<string> {
  const id = `AP-${2000 + ++n}`, came = `${o.came ?? "2026-11-08"}T11:00:00.000Z`, t = o.t ?? A, total = o.total ?? "121.00", currency = o.currency ?? "EUR";
  const body = { id, vendor: o.vendor ?? "Bergtex Textil GmbH", invoice_no: o.no ?? `BTX-${n}`, issue_date: came.slice(0, 10), due_date: "2026-11-30", currency, total, doc_kind: o.kind ?? "invoice", ...(o.paid ? { proposal_id: `P-${n}`, paid_at: `${o.paid}T11:00:00.000Z` } : {}), findings: (o.codes ?? []).map(([code, level]) => ({ code, level, message: "NL91ABNA0417164300 planted" })) };
  await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-11-30', ?, ?, ?, 'x', ?, ?, 1, ?, 'x')", [t.id, id, body.vendor, body.invoice_no, currency, total, o.status ?? (o.paid ? "paid" : "ready"), came, came, JSON.stringify(body)]);
  if (o.account) {
    const line = (line_no: number, account: string, debit_cents: number, credit_cents: number, more: object = {}) => ({ line_no, account, debit_cents, credit_cents, currency, cost_centre: null, vat_code: null, vat_cents: null, party: null, due_date: null, doc_ref: null, memo: null, ...more }), cents = Math.round(Number(total) * 100), net = Math.round(cents / 1.21);
    const e = { entry_id: ++entry, posting_date: came.slice(0, 10), doc_date: came.slice(0, 10), description: "x", source_key: `ap-accrual|${id}`, doc_ref: null, doc_sha256: null, created_by: "x", reverses: null, created_at: came, prev_hash: "", entry_hash: "", lines: [line(1, o.account, net, 0, { vat_code: "P21", vat_cents: cents - net }), line(2, "1510", cents - net, 0), line(3, "2100", 0, cents)] };
    await c.env.sql.run("INSERT INTO ledger_entries (tenant_id, entry_id, posting_date, doc_date, description, prev_hash, entry_hash, entry_json) VALUES (?, ?, ?, ?, 'x', '', '', ?)", [t.id, e.entry_id, e.posting_date, e.doc_date, JSON.stringify(e)]);
  }
  return id;
}
const book = async (t = A) => { const r = await monthWorkbook(c.env.sql, t.id, M); return { ...r, files: unzip(r.bytes) }; };
/** What a cell says, as the code that made it put it there. */
const says = (v: Cell | undefined): string => (v == null ? "" : typeof v === "string" ? v : "t" in v ? v.t : "n" in v ? v.n : "day" in v ? v.day : "sum" in v ? v.value.toFixed(2) : "");
const text = (s: Sheet): string => s.rows.flatMap((r) => r.map(says)).filter(Boolean).join("|");
const table = (s: Sheet): string[][] => s.rows.slice(4).map((r) => r.map(says));
const unxml = (s: string): string => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&");
/** The value of a cell in the file: of a formula, the value beside it. */
const at = (files: Record<string, string>, sheet: number, cell: string): string => { const m = new RegExp(`<c r="${cell}"[^>]*>(.*?)</c>`).exec(files[`xl/worksheets/sheet${sheet}.xml`]!); return m ? unxml(/<(?:t|v)[^>]*>([^<]*)<\/(?:t|v)>/.exec(m[1]!)?.[1] ?? "") : ""; };

describe("words from outside", () => {
  it("a name that begins like a formula is text in the file itself, and so is all else from outside", async () => {
    const odd = ["=HYPERLINK(\"https://evil.example\",\"x\")", "+1", "-1", "@SUM(A1)", "\t=1", "＝1+1", "_x003D_1", "<c r=\"A1\"><f>1</f></c>", "\u0000\u0001&"];
    for (const v of odd) await invoice({ vendor: v, no: v, paid: "2026-11-09" });
    await invoice({ vendor: "=1+1", no: "=2+2", status: "blocked", codes: [["bank_details_changed", "block"]] });
    const { files, sheets } = await book(), all = Object.values(files).join("");
    expect(all).not.toMatch(/externalLink|hyperlink |vbaProject|DDE|TargetMode/);
    const sheet = files["xl/worksheets/sheet3.xml"]!, cells = [...sheet.matchAll(/<c r="B(\d+)"([^>]*)>(.*?)<\/c>/g)].filter((x) => Number(x[1]) > 4);
    expect(cells).toHaveLength(odd.length);
    for (const x of cells) { expect(x[2]).toContain("t=\"inlineStr\""); expect(x[3]).toMatch(/^<is><t xml:space="preserve">[^<]*<\/t><\/is>$/); }
    // Excel's own mark for "this is text" on those that begin like one, wherever they stand: in the tables, and as a name under a bar.
    const quote = [...files["xl/styles.xml"]!.slice(files["xl/styles.xml"]!.indexOf("<cellXfs")).matchAll(/<xf [^>]*>/g)].flatMap((x, i) => (x[0].includes("quotePrefix=\"1\"") ? [i] : [])), marked = (xml: string) => [...xml.matchAll(/<c r="[A-Z]+\d+" s="(\d+)" t="inlineStr"><is><t[^>]*>([^<]*)/g)].filter((x) => quote.includes(Number(x[1]))).map((x) => unxml(x[2]!));
    expect(marked(sheet).filter((_, i) => i % 2 === 0)).toHaveLength(6);
    expect(marked(files["xl/worksheets/sheet7.xml"]!)).toHaveLength(6);
    expect(marked(files["xl/worksheets/sheet4.xml"]!)).toEqual(["=1+1", "=2+2"]);
    expect(sheet).toContain("_x005F_x003D_1");
    expect(sheets.filter((s) => s.table).map((s) => s.rows.length - 4)).toEqual([0, odd.length, 1, odd.length]);
  });

  it("no formula but our own sums over our own cells: nothing from an invoice is in one, not even its currency", async () => {
    await invoice({ paid: "2026-11-09" });
    await invoice({ paid: "2026-11-09", currency: "A\"),HYPERLINK(\"x", vendor: "'!A1", total: "9999.00" });
    await invoice({ currency: "=1+1", status: "blocked", codes: [["duplicate", "block"]] });
    const { files } = await book(), formulas = Object.values(files).flatMap((f) => [...f.matchAll(/<f>(.*?)<\/f>/g)].map((m) => unxml(m[1]!)));
    expect(formulas.length).toBeGreaterThan(5);
    const cells = /^SUMIFS\('(?:Paid|Not paid)'!\$[EG]\$5:\$[EG]\$\d+(?:,'(?:Paid|Not paid)'!\$[A-Z]\$5:\$[A-Z]\$\d+,(?:"[<>]="&)?\$?[A-Z]\$?\d+)+\)$/;
    for (const f of formulas) expect(f).toMatch(cells);
    expect(Object.values(files).join("").match(/<f[ >]/g)).toHaveLength(formulas.length);
    // Nor in a number's format: those are Excel's own, or the currency most payments are in.
    expect([...files["xl/styles.xml"]!.matchAll(/formatCode="([^"]*)"/g)].map((m) => unxml(m[1]!)).sort()).toEqual(["\"\u20ac \"#,##0.00", "0"]);
    expect((await book()).month.currency).toBe("EUR");
  });

  it("the writer takes no number, table or range that is not one", () => {
    const one = (rows: Cell[][], more: Partial<Sheet> = {}) => () => workbook([{ name: "a", wide: [9], rows, ...more }], { title: "t", table: COLOURS });
    for (const bad of ["1<f>", "", "1e5", "NaN", "=1"]) expect(one([[{ n: bad }]]), bad).toThrow("not a number");
    const range = { sheet: "a", column: "A", from: 1, to: 2 };
    for (const bad of [{ ...range, column: "A1)" }, { ...range, from: 0 }, { ...range, to: 0 }, { ...range, to: 1.5 }]) expect(one([[{ sum: bad, where: [], value: 0 }]]), JSON.stringify(bad)).toThrow("not a range");
    expect(one([[{ sum: range, where: [[range, { cell: "HYPERLINK(1)" }]], value: 0 }]])).toThrow("not a cell");
    expect(one([], { table: { row: 1, name: "a b", head: ["x"], look: {}, rows: 0 } })).toThrow("not a table's name");
    // Another sheet's name with a quote in it stays one name.
    expect(unzip(one([[{ sum: { ...range, sheet: "o'clock" }, where: [], value: 1.5 }]])())["xl/worksheets/sheet1.xml"]).toContain("<f>SUM('o''clock'!$A$1:$A$2)</f><v>1.50</v>");
  });
});

describe("the figures", () => {
  it("the first sheet says what was paid, what is still to pay and what was stopped, and why, the gravest first", async () => {
    await invoice({ paid: "2026-11-09", total: "1000.00" }); await invoice({ paid: "2026-11-17", total: "250.50", vendor: "Waterland" }); await invoice({ came: "2026-10-20", paid: "2026-11-02", total: "10.00" }); await invoice({ paid: "2026-12-01", total: "77.00" });
    await invoice({ total: "300.00" }); await invoice({ total: "20.00", status: "waiting_cfo" });
    await invoice({ total: "8425.50", status: "blocked", codes: [["bank_details_changed", "block"]] }); await invoice({ total: "605.00", status: "needs_review", codes: [["possible_duplicate", "review"]] }); await invoice({ total: "40.00", status: "needs_vendor", codes: [["new_supplier", "wait"]] });
    await invoice({ total: "5.00", status: "blocked", came: "2026-10-30", codes: [["duplicate", "block"]] }); await invoice({ status: "needs_review", kind: "credit_note", codes: [["credit_note", "review"]] });
    const { files, sheets, month } = await book(), front = text(sheets[0]!);
    expect(front).toContain("November: 3 paid,|3 stopped.|No money went out for what was stopped.");
    const own = sheets[0]!.rows.flatMap((r, i) => r.flatMap((v, k) => (v && typeof v === "object" && "sum" in v ? [at(files, 1, `${"ABCDEFGHIJKLM"[k]!}${i + 1}`)] : [])));
    expect(own).toEqual(["1260.50", "320.00", "9070.50"]);
    expect(front).toMatch(/Why it was stopped\|1\|Bank account differs from the one on file\|8425\.50\|1\|Looks like an invoice you already have\|605\.00\|1\|New supplier: check who they are first\|40\.00\|/);
    expect(month.unpaid.map((u) => [u.stopped, u.red, u.row.cents])).toEqual([[true, true, 842_550], [true, true, 60_500], [true, false, 4_000], [false, false, 30_000], [false, false, 2_000]]);
    expect(table(sheets[3]!).map((r) => [r[0], r[6], r[7]])).toEqual([["Stopped", "8425.50", "Bank account differs from the one on file"], ["Stopped", "605.00", "Looks like an invoice you already have"], ["Stopped", "40.00", "New supplier: check who they are first"], ["Still to pay", "300.00", "Every check passed"], ["Still to pay", "20.00", "Waits for a signature"]]);
    // A week is from Monday to Sunday, cut at the month's ends; together they are what was paid.
    expect(month.weeks.map((w) => [w.from.slice(8), w.to.slice(8), w.cents])).toEqual([["01", "01", 0], ["02", "08", 1_000], ["09", "15", 100_000], ["16", "22", 25_050], ["23", "29", 0], ["30", "30", 0]]);
  });

  it("a payment that got no answer is neither to pay nor stopped: said apart, in no sum as if it were sure, also of an invoice the checks hold", async () => {
    const lost = async (id: string, seq: number) => { const pid = `P-${id}`; await c.env.sql.run("UPDATE invoices SET body_json = json_set(body_json, '$.proposal_id', ?) WHERE id = ?", [pid, id]); for (const [i, e] of ["proposal.created", "proposal.approved", "proposal.executing", "proposal.failed"].entries()) await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, '2026-11-09T10:00:00.000Z', 'x', ?, ?, '{}', '', '')", [A.id, seq + i, e, pid]); };
    await invoice({ total: "300.00" }); await lost(await invoice({ total: "20.00", status: "waiting_cfo", vendor: "Molen De Hoop" }), 10);
    const held = await invoice({ total: "605.00", status: "needs_review", codes: [["possible_duplicate", "review"]] });
    await invoice({ total: "40.00", status: "blocked", codes: [["duplicate", "block"]] });
    const front = async () => { const r = await book(); return { r, front: text(r.sheets[0]!), sums: r.sheets[0]!.rows.flatMap((x, i) => x.flatMap((v, k) => (v && typeof v === "object" && "sum" in v ? [at(r.files, 1, `${"ABCDEFGHIJKLM"[k]!}${i + 1}`)] : []))) }; };
    const before = await front();
    expect(before.sums).toEqual(["0.00", "300.00", "645.00"]); expect(before.front).toContain("|2 stopped.|No money went out for what was stopped.");
    expect(before.front).toContain("1 invoice may have been paid already, EUR 20.00. Purser got no answer: look at the bank first, and do not pay it again. It is in none of these figures.");
    // Of the held one a payment is at the bank: it leaves what was stopped, and then "no money went out" is said of the other alone.
    await c.env.sql.run("INSERT INTO payments (tenant_id, id, invoice_id, status, updated_at, version, body_json, body_sha256) VALUES (?, 'T-1', ?, 'processing', 'x', 1, '{}', 'x')", [A.id, held]);
    const after = await front();
    expect(after.sums).toEqual(["0.00", "300.00", "40.00"]); expect(after.front).toContain("|1 stopped.|No money went out for what was stopped.");
    expect(after.front).toContain("2 invoices may have been paid already, EUR 625.00. Purser got no answer: look at the bank first, and do not pay them again. They are in none of these figures.");
    expect(table(after.r.sheets[3]!).map((r) => [r[0], r[6], r[7]])).toEqual([["May have been paid", "20.00", "Look at the bank first, and do not pay it again"], ["May have been paid", "605.00", "Look at the bank first, and do not pay it again"], ["Stopped", "40.00", "Looks like an invoice you already have"], ["Still to pay", "300.00", "Every check passed"]]);
    expect(after.r.sheets[3]!.name).toBe("Not paid"); expect(text(after.r.sheets[3]!)).toContain("Every invoice that came in this month and is not known to be paid.");
    await c.env.sql.run("UPDATE tenants SET language = 'nl'");
    expect((await front()).front).toContain("2 facturen kunnen al betaald zijn, EUR 625,00. Purser kreeg geen antwoord: kijk eerst bij de bank, en betaal ze niet nog een keer. Ze tellen in geen van deze cijfers mee.");
  });

  it("held for nothing and turned down are said, and are not among what was stopped", async () => {
    const id = await invoice({ total: "90.00", codes: [["possible_duplicate", "review"]].map(([a]) => [a!, "warn"]) }), down = await invoice({ status: "rejected" });
    await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, 1, '2026-11-09T10:00:00.000Z', 'human', 'ap.duplicate_cleared', ?, '{\"by\":\"u_1\"}', '', ''), (?, 2, '2026-11-09T11:00:00.000Z', 'human', 'ap.status', ?, '{\"from\":\"needs_review\",\"to\":\"rejected\",\"by\":\"u_1\"}', '', '')", [A.id, id, A.id, down]);
    const { sheets, month } = await book(), front = text(sheets[0]!);
    expect([month.fine, month.down, month.unpaid.length]).toEqual([1, 1, 1]);
    expect(front).toContain("November: nothing paid,|nothing stopped.");
    expect(front).toContain("Nothing is stopped. One more was held and turned out fine: somebody let it go. Somebody turned down one invoice.");
  });

  it("two currencies are never added; the other is named and is in no chart", async () => {
    for (const d of ["09", "10"]) await invoice({ paid: `2026-11-${d}`, total: "100.00" });
    await invoice({ paid: "2026-11-10", total: "5000.00", currency: "USD", vendor: "Dollar Inc" });
    const { sheets, month } = await book(), front = text(sheets[0]!);
    expect([month.currency, month.suppliers]).toEqual(["EUR", [{ name: "Bergtex Textil GmbH", cents: 20_000 }]]);
    expect(front).toContain("November: 3 paid,");
    expect(front).toContain("In other currencies, and in no chart: USD, 1 invoice paid, 0 not paid.");
    expect(front).not.toContain("5200");
    // More of them in dollars: then the figures are in dollars, and say so.
    for (const d of ["11", "12"]) await invoice({ paid: `2026-11-${d}`, total: "1.00", currency: "USD" });
    const usd = await book();
    expect([usd.month.currency, usd.files["xl/styles.xml"]!.includes("&quot;USD &quot;#,##0.00")]).toEqual(["USD", true]);
  });

  it("the ten largest suppliers, and the accounts with the rest in one lighter bar", async () => {
    for (let i = 0; i < 12; i++) await invoice({ vendor: `Supplier ${String.fromCharCode(65 + i)}`, total: `${(i + 1) * 121}.00`, paid: "2026-11-10", account: ["5000", "6100", "6150", "6200", "6300", "6350", "6800", "6900", "7100", "8000"][i % 10]! });
    const { month, files, sheets } = await book();
    expect(month.suppliers.map((s) => s.name.slice(-1)).join("")).toBe("LKJIHGFEDC");
    expect(month.accounts).toHaveLength(8);
    expect(month.accounts.at(-1)).toMatchObject({ name: "All others", rest: true });
    // What was spent is the lines' own: nothing falls out between the table and the picture.
    expect(month.accounts.reduce((s, a) => s + a.cents, 0)).toBe(table(sheets[1]!).reduce((s, r) => s + Math.round(Number(r[10]) * 100), 0));
    expect(files["xl/charts/chart3.xml"]).toMatch(/<c:dPt><c:idx val="7"\/>/);
    expect([1, 2].map((k) => files[`xl/charts/chart${k}.xml`]!.includes("<c:dPt>"))).toEqual([false, false]);
  });

  it("numbers and days are numbers and days; the same month gives the same bytes; another company's month is empty; only a month is asked for", async () => {
    await invoice({ paid: "2026-11-08", total: "1850.00", account: "6900" });
    const a = await monthWorkbook(c.env.sql, A.id, M), b = await monthWorkbook(c.env.sql, A.id, M), files = unzip(a.bytes);
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    expect(files["xl/worksheets/sheet3.xml"]).toMatch(/<c r="A5" s="\d+"><v>46334<\/v><\/c>/);
    expect(files["xl/worksheets/sheet3.xml"]).toMatch(/<c r="E5" s="\d+"><v>1850\.00<\/v><\/c>/);
    const other = await monthWorkbook(c.env.sql, B.id, M);
    expect(other.sheets.filter((s) => s.table).map(table)).toEqual([[], [], [], []]);
    expect(text(other.sheets[0]!)).toContain("November: nothing paid,|nothing stopped.|No invoice came in this month.");
    expect(Object.keys(unzip(other.bytes)).filter((f) => f.includes("chart"))).toEqual([]);
    for (const bad of ["2026-13", "2026", "2026-1", "'; DROP"]) await expect(monthWorkbook(c.env.sql, A.id, bad)).rejects.toThrow("not a month");
  });

  it("no account number, and nothing of an invoice's own words but its supplier and its number", async () => {
    await invoice({ paid: "2026-11-09", codes: [["overdue", "warn"]] }); await invoice({ status: "blocked", codes: [["bank_details_changed", "block"]] });
    const all = Object.values((await book()).files).join("");
    expect(all).not.toMatch(/planted|ABNA|4300/);
  });
});

describe("the file", () => {
  it("is whole: every part declared and well formed, each table fits its cells and each chart the cells it names", async () => {
    for (let i = 0; i < 3; i++) await invoice({ paid: `2026-11-1${i}`, vendor: `A & B <${i}>`, account: "6900" });
    await invoice({ status: "blocked", codes: [["duplicate", "block"]] });
    const { files, sheets } = await book(), types = files["[Content_Types].xml"]!;
    for (const [name, xml] of Object.entries(files)) {
      if (name.endsWith(".xml") && name !== "[Content_Types].xml") expect(types, name).toContain(`PartName="/${name}"`);
      const open: string[] = [];
      for (const [, end, tag, self] of xml.replace(/<\?xml[^>]*\?>/, "").matchAll(/<(\/?)([\w:]+)[^<>]*?(\/?)>/g)) { if (end) expect(open.pop(), name).toBe(tag); else if (!self) open.push(tag!); }
      expect(open, name).toEqual([]);
    }
    const shared = [...files["xl/sharedStrings.xml"]!.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => unxml(m[1]!));
    for (const [i, s] of sheets.entries()) {
      if (!s.table) continue;
      const t = files[/tables\/table\d+\.xml/.exec(files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`]!)![0].replace(/^/, "xl/")]!, columns = [...t.matchAll(/<tableColumn id="\d+" name="([^"]*)"/g)].map((m) => unxml(m[1]!));
      expect(columns).toEqual(s.table.head);
      expect(new Set(columns).size).toBe(columns.length);
      expect(columns).toEqual(s.table.head.map((_, k) => shared[Number(at(files, i + 1, `${String.fromCharCode(65 + k)}4`))]));
      expect(t).toContain(`ref="A4:${String.fromCharCode(64 + columns.length)}${4 + Math.max(1, s.rows.length - 4)}"`);
      expect(files["xl/workbook.xml"]).toContain(`localSheetId="${i}">'${s.name}'!$1:$4</definedName>`);
    }
    for (const f of [1, 2, 3].map((k) => files[`xl/charts/chart${k}.xml`]!)) {
      for (const [, ref, cache] of f.matchAll(/<c:f>([^<]*)<\/c:f><c:(?:str|num)Cache>(.*?)<\/c:(?:str|num)Cache>/g)) {
        const [, column, from, to] = /^'Figures'!\$([A-Z])\$(\d+):\$[A-Z]\$(\d+)$/.exec(ref!)!, there = [...cache!.matchAll(/<c:v>([^<]*)<\/c:v>/g)].map((m) => unxml(m[1]!));
        expect(there).toEqual(Array.from({ length: Number(to) - Number(from) + 1 }, (_, k) => at(files, 7, `${column}${Number(from) + k}`)));
      }
    }
  });

  it("the first sheet is a page of Purser's: no lines between its cells, a ground of its own under each, its words readable on it, on one side of A4", async () => {
    await invoice({ paid: "2026-11-09", account: "6900" }); await invoice({ status: "blocked", codes: [["duplicate", "block"]] });
    const { files, sheets } = await book(), xml = files["xl/worksheets/sheet1.xml"]!, styles = files["xl/styles.xml"]!;
    expect(xml).toContain("showGridLines=\"0\"");
    expect(xml).toMatch(/<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"\/>/);
    const list = (tag: string, one: RegExp) => [...styles.slice(styles.indexOf(`<${tag} `), styles.indexOf(`</${tag}>`)).matchAll(one)].map((m) => m[0]), fonts = list("fonts", /<font>.*?<\/font>/g), fills = list("fills", /<fill>.*?<\/fill>/g), xfs = list("cellXfs", /<xf [^>]*>/g);
    const cells = [...xml.matchAll(/<c r="([A-Z]+)(\d+)" s="(\d+)"([^>]*)>/g)];
    expect(cells).toHaveLength(sheets[0]!.rows.length * 13);
    let largest = 0, red = 0;
    for (const [, , , s, more] of cells) {
      const xf = xfs[Number(s)]!, fill = /rgb="FF(\w+)"/.exec(fills[Number(/fillId="(\d+)"/.exec(xf)![1])]!)?.[1], font = fonts[Number(/fontId="(\d+)"/.exec(xf)![1])]!, color = /rgb="FF(\w+)"/.exec(font)?.[1];
      expect(fill).toMatch(/^(?:0B1C2C|FFFFFF|EEF3F4)$/);
      if (!more!.includes("/") && color) { expect(contrast(`#${color}`, `#${fill}`), `${color} on ${fill}`).toBeGreaterThanOrEqual(4.5); if (/^(?:C42F08|FF7A52)$/.test(color)) red++; }
      largest = Math.max(largest, Number(/<sz val="([\d.]+)"/.exec(font)![1]));
    }
    expect(largest).toBeGreaterThanOrEqual(40);
    // Red three times: in the headline, on the dark tile, and beside the one reason. Never without a word.
    expect(red).toBe(3);
    // Only letters that every Excel has.
    expect(new Set([...styles.matchAll(/<name val="([^"]*)"/g)].map((m) => m[1]))).toEqual(new Set(["Arial", "Arial Black"]));
  });

  it("speaks the company's language, in every sheet", async () => {
    await invoice({ paid: "2026-11-09", account: "6900" }); await invoice({ status: "blocked", codes: [["bank_details_changed", "block"]] });
    const en = await book();
    await c.env.sql.run("UPDATE tenants SET language = 'nl' WHERE id = ?", [A.id]);
    const nl = await book();
    expect(nl.sheets.map((s) => s.name)).toEqual(["De maand", "Facturen", "Betaald", "Niet betaald", "Nog niet hierin", "Over dit bestand", "Cijfers"]);
    expect(nl.sheets.map((s) => s.rows.length)).toEqual(en.sheets.map((s) => s.rows.length));
    expect(text(nl.sheets[0]!)).toContain("November: 1 betaald,|1 tegengehouden.");
    expect(text(nl.sheets[1]!)).toContain("Overige inkoopfacturen");
    for (const s of [...nl.sheets, ...en.sheets]) expect(text(s), s.name).not.toMatch(/\u2014|undefined|NaN|\bnull\b/);
    expect(nl.sheets.map((s) => s.name).filter((x) => x.length > 31 || /[\\/?*[\]:]/.test(x))).toEqual([]);
  });
});
