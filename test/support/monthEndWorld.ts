// A made-up company's December with faults put in it, for the month-end clerk (docs/month-end.md): every planted fault is on a list, and
// everything that is right must raise nothing. Made-up suppliers and amounts; no network and no model.
import { createHash } from "node:crypto";
import { useDocStore } from "../../src/ap/docStore.js";
import { acceptCreditNote } from "../../src/ap/credits.js";
import { changeBooking } from "../../src/ap/changeBooking.js";
import type { Asker } from "../../src/ap/read.js";
import type { Finding } from "../../src/ap/store.js";
import { audit } from "../../src/audit/log.js";
import { openDb, type DB } from "../../src/db/open.js";
import { EngineHost, type EngineDeps } from "../../src/engine/host.js";
import { bankToText, standInBank } from "../../src/engine/standInBank.js";
import { syncLedger } from "../../src/ledger/feed.js";
import { pdfOf } from "../fakes/pdf.js";

/** The third bank day of January 2027, and the month it looks at. */
export const CLERK_DAY = new Date("2027-01-06T08:30:00Z");
export const MONTH = "2026-12";

export interface MadeBill { no: string; vendor: string; net: number; vat?: number; issued: string; due?: string; status?: string; kind?: "invoice" | "credit_note"; vat_id?: string; gl?: string; credits?: string; paid?: string; what?: string; currency?: string; findings?: Finding[]; received?: string }
const money = (c: number) => (c / 100).toFixed(2);
const WAIT: Finding[] = [{ level: "wait", code: "new_supplier", detail: "" } as Finding], LOOK: Finding[] = [{ level: "review", code: "unusual_amount", detail: "" } as Finding];

/** Puts bills straight into a company's ledger, each with its PDF: what the checks said of it is given, for they are not what is looked at here. */
export function filer(db: DB): { file(b: MadeBill): Promise<string>; id(no: string): string } {
  let n = (db.prepare("SELECT COUNT(*) AS n FROM ap_invoices").get() as { n: number }).n;
  const docs = new Map<string, Buffer>(), ids = new Map<string, string>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const file = async (b: MadeBill): Promise<string> => {
    const vat = b.vat ?? 0, kind = b.kind ?? "invoice", currency = b.currency ?? "EUR", due = b.due ?? "", month = b.issued.slice(0, 7);
    const pdf = await pdfOf([b.vendor, ...(b.vat_id ? [`VAT ID: ${b.vat_id}`] : []), `${kind === "invoice" ? "INVOICE" : "CREDIT NOTE"} ${b.no}`, `Invoice date: ${b.issued}`, ...(due ? [`Due date: ${due}`] : []),
      `${b.what ?? "Goods as ordered"} ${money(b.net)}`, ...(b.what?.includes("subscription") ? [`Period: ${month}-01 to ${month}-28`] : []), `Subtotal ${currency} ${money(b.net)}`, ...(vat ? [`VAT ${currency} ${money(vat)}`] : []), `Total ${currency} ${money(b.net + vat)}`].join("\n"));
    const sha = createHash("sha256").update(pdf).digest("hex"), id = `AP-${String(++n).padStart(4, "0")}`, received = `${b.received ?? b.issued}T09:00:00.000Z`;
    docs.set(`mem:${sha}`, pdf); ids.set(b.no, id);
    db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, text_chars, received_at) VALUES (?, ?, 'application/pdf', ?, ?, 'upload', 200, ?)").run(sha, `${b.no}.pdf`, pdf.length, `mem:${sha}`, received);
    const reading = { vendor: b.vendor, vat_id: b.vat_id ?? "", invoice_no: b.no, issue_date: b.issued, due_date: due, currency, subtotal: money(b.net), tax: vat ? money(vat) : "", total: money(b.net + vat), iban: "", bic: "", account_number: "", routing_type: "", routing_value: "", bank_country: "", reference: "", gl_account: "" };
    const status = b.status ?? "ready", findings = b.findings ?? (status === "needs_vendor" ? WAIT : status === "needs_review" ? LOOK : []);
    db.prepare(`INSERT INTO ap_invoices (id, doc_sha256, doc_kind, classified_by, vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban_last4, bic, reading_json, read_by, gl_account, gl_rule, cost_centre, status, findings_json, credits_no, received_at, updated_at, paid_at)
      VALUES (?, ?, ?, 'rules', ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, 'parser', ?, 'made', '', ?, ?, ?, ?, ?, ?)`)
      .run(id, sha, kind, b.vendor, b.no, b.issued, due, currency, money(b.net), vat ? money(vat) : "", money(b.net + vat), JSON.stringify(reading), b.gl ?? "6900", status, JSON.stringify(findings), b.credits ?? null, received, received, b.paid ? `${b.paid}T10:00:00.000Z` : null);
    return id;
  };
  return { file, id: (no) => ids.get(no)! };
}

export interface MonthEndWorld { db: DB; host: EngineHost; id(no: string): string; file(b: MadeBill): Promise<string>; sync(at?: Date): void; at(d: Date): void }
export async function emptyWorld(at = CLERK_DAY, more: Partial<EngineDeps> = {}): Promise<MonthEndWorld> {
  let now = at;
  const db = openDb(":memory:"), f = filer(db);
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
  const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
  const host = new EngineHost({ db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now: () => now,
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Made Up Co", lang: "en" }, vault: null, feed: null, ...more });
  return { db, host, ...f, sync: (d = now) => void syncLedger(db, d), at: (d) => { now = d; } };
}

const NL = "NL123456782B01";
/** What was put in, by the kind and the papers it must be found with. */
export const PLANTED: { kind: string; papers: string[]; what: string }[] = [
  { kind: "vat_back", papers: ["KW-311"], what: "VAT of EUR 210.00 claimed on a bill that was due on 15 December 2025 and is still unpaid" },
  { kind: "no_bill", papers: ["WT-11", "WT-10", "WT-09"], what: "The telephone bill of December did not come" },
  { kind: "supplier", papers: ["NB-1", "HD-77", "SF-9"], what: "Three bills of suppliers nobody accepted" },
  { kind: "held", papers: ["VL-5"], what: "A bill that waits for a person" },
  { kind: "no_vat_code", papers: ["SL-12"], what: "VAT at two rates on one line, so in no box" },
  { kind: "credit", papers: ["CN-4"], what: "A credit note nobody accepted" },
  { kind: "owed_back", papers: ["CN-8"], what: "A credit accepted after its bill was settled: the supplier owes it back" },
  { kind: "paid_open", papers: ["DR-20"], what: "Marked as paid, with no payment in the books" },
  { kind: "no_vat_id", papers: ["LX-3"], what: "VAT reverse-charged from another EU country, without that supplier's VAT number" },
  { kind: "odd", papers: ["PB-41", "PB-40"], what: "The same supplier and amount, three days apart" },
  { kind: "odd", papers: ["EN-12"], what: "Four times what this supplier usually asks" },
];

/** December 2026: about forty bills, and the faults of PLANTED. */
export async function plantedMonth(at = CLERK_DAY, more: Partial<EngineDeps> = {}): Promise<MonthEndWorld> { const w = await emptyWorld(at, more); await plant(w.db, w, at); return w; }
export async function plant(db: DB, w: Pick<MonthEndWorld, "file" | "id">, at = CLERK_DAY): Promise<void> {
  const put = async (...bs: MadeBill[]) => { for (const b of bs) await w.file(b); };
  const months = ["08", "09", "10", "11", "12"];
  for (const m of months) {
    // Right: a subscription and a rent that come every month for the same amount, and energy that moves a little.
    await put({ no: `HO-${m}`, vendor: "Polder Hosting B.V.", net: 8_900, vat: 1_869, issued: `2026-${m}-02`, due: `2027-01-20`, vat_id: NL, gl: "6100", what: "Server subscription" },
      { no: `RE-${m}`, vendor: "Pand en Plein Vastgoed", net: 125_000, issued: `2026-${m}-01`, due: `2027-01-15`, vat_id: NL, what: "Rent of the office, monthly subscription" },
      { no: `EN-${m}`, vendor: "Noordzee Energie B.V.", net: m === "12" ? 96_400 : 24_000 + Number(m) * 10, vat: m === "12" ? 20_244 : Math.round((24_000 + Number(m) * 10) * 0.21), issued: `2026-${m}-18`, due: `2027-01-18`, vat_id: NL });
    if (m !== "12") await put({ no: `WT-${m}`, vendor: "Waterlijn Telecom B.V.", net: 6_000, vat: 1_260, issued: `2026-${m}-03`, due: `2027-01-17`, vat_id: NL, gl: "6100", what: "Telephone subscription" });
  }
  await put(
    // Right: nothing to say about these.
    { no: "GR-1", vendor: "Groenhof Kantoor B.V.", net: 41_250, vat: 8_663, issued: "2026-12-07", due: "2027-01-06", vat_id: NL },
    { no: "GR-2", vendor: "Groenhof Kantoor B.V.", net: 18_700, vat: 3_927, issued: "2026-12-15", due: "2027-01-14", vat_id: NL },
    { no: "BK-9", vendor: "Bakkerij de Ochtend", net: 4_500, vat: 405, issued: "2026-12-11", due: "2027-01-10", vat_id: NL },
    // Right: unpaid, and a year is not over on 31 December.
    { no: "KW-312", vendor: "Kwartier Bouw B.V.", net: 80_000, vat: 16_800, issued: "2025-12-03", due: "2026-01-02", vat_id: NL },
    // Planted, in the order of the list.
    { no: "KW-311", vendor: "Kwartier Bouw B.V.", net: 100_000, vat: 21_000, issued: "2025-11-15", due: "2025-12-15", vat_id: NL },
    { no: "NB-1", vendor: "Nieuwe Buur Design", net: 50_000, vat: 10_500, issued: "2026-12-09", due: "2027-01-08", vat_id: NL, status: "needs_vendor" },
    { no: "HD-77", vendor: "Hafen Druck GmbH", net: 30_000, vat: 5_700, issued: "2026-12-14", due: "2027-01-13", vat_id: "DE123456789", status: "needs_vendor" },
    { no: "SF-9", vendor: "Schelde Friggo NV", net: 90_000, vat: 18_900, issued: "2026-12-21", due: "2027-01-04", status: "needs_vendor" },
    { no: "VL-5", vendor: "Vlotbrug Transport", net: 73_000, vat: 15_330, issued: "2026-12-17", due: "2027-01-16", vat_id: NL, status: "needs_review" },
    { no: "SL-12", vendor: "Smaak en Licht B.V.", net: 20_000, vat: 2_640, issued: "2026-12-12", due: "2027-01-11", vat_id: NL },
    { no: "CN-4", vendor: "Groenhof Kantoor B.V.", net: 5_000, vat: 1_050, issued: "2026-12-19", vat_id: NL, kind: "credit_note", credits: "GR-1", status: "needs_review", findings: [{ level: "review", code: "credit_note", detail: "" } as Finding] },
    { no: "CN-8", vendor: "Molenwiek Verpakking B.V.", net: 7_000, vat: 1_470, issued: "2026-12-10", vat_id: NL, kind: "credit_note", credits: "MW-2", status: "needs_review", findings: [{ level: "review", code: "credit_note", detail: "" } as Finding] },
    { no: "DR-20", vendor: "Drukwerk Rijnmond", net: 31_000, vat: 6_510, issued: "2026-12-04", due: "2026-12-18", vat_id: NL, status: "paid", paid: "2026-12-17" },
    { no: "LX-3", vendor: "Luxfoto SARL", net: 64_000, issued: "2026-12-16", due: "2027-01-15" },
    { no: "PB-40", vendor: "Papier en Boek B.V.", net: 22_300, vat: 4_683, issued: "2026-12-08", due: "2027-01-07", vat_id: NL },
    { no: "PB-41", vendor: "Papier en Boek B.V.", net: 22_300, vat: 4_683, issued: "2026-12-11", due: "2027-01-10", vat_id: NL });
  acceptCreditNote(db, w.id("CN-8"), "u_owner", "called them", at);
  syncLedger(db, at);
  changeBooking(db, w.id("LX-3"), { by: "u_owner", actor: "human", reason: "an EU supplier", lines: [{ line_no: 1, account: "6900", own_account: null, cost_centre: "CC100", vat_code: "PRC_EU" }] }, at);
  syncLedger(db, at);
}

/** What a team leaves in the log: a month of readings, checks, bookings and plans, and two people's other decisions. Made up, as the bills are. */
export function teamAtWork(db: DB, w: Pick<MonthEndWorld, "id">, day = "2026-12-2"): void {
  const at = (n: number) => new Date(`${day}${n % 9}T0${n % 8}:12:00Z`), model = "claude-haiku-5-5", bills = ["GR-1", "GR-2", "BK-9", "HO-12", "RE-12", "EN-12", "PB-40", "PB-41", "SL-12"];
  for (const [n, no] of bills.entries()) {
    audit(db, "claude", "claude.read", `ap.read:${no}`, { model, cost_usd_micros: 900 }, at(n));
    audit(db, "checker", "ap.checker_decided", w.id(no), { source: "claude", model, action: "pay", outcome: no === "EN-12" ? "hold" : "pay", overridden: no === "PB-41" }, at(n));
    audit(db, "treasury", "ap.coded", w.id(no), { source: "claude", model }, at(n));
  }
  audit(db, "payer", "ap.payer_proposed", w.id("GR-1"), { source: "claude", model, overridden: false }, at(3));
  audit(db, "human", "ap.booking_changed", w.id("BK-9"), { by: "u_owner", reason: "lunch for the team" }, at(4));
  audit(db, "human", "ap.hold_cleared", w.id("EN-12"), { by: "u_owner", codes: ["unusual_amount"] }, at(5));
}

/** The record of docs/evidence/month-end.json: what was planted, what was found, and for each line the papers and ledger entries it rests on. */
export async function plantedRecord(): Promise<Record<string, unknown>> {
  const w = await plantedMonth(), v = (await w.host.monthEnd(MONTH))!, key = (x: { kind: string; papers: string[] }) => `${x.kind} ${x.papers.join(" ")}`;
  const entries = (id: string) => (w.db.prepare("SELECT entry_id FROM ledger_entries WHERE source_key = ? OR source_key LIKE ? ORDER BY entry_id").all(`ap-accrual|${id}`, `ap-accrual|${id}@v%`) as { entry_id: number }[]).map((e) => e.entry_id);
  const found = v.lines.map((l) => ({ kind: l.kind, papers: l.papers.map((p) => p.no), sums_cents: l.sums, books: l.booking?.lines.map((b) => ({ account: b.account, debit_cents: b.debit, credit_cents: b.credit })) ?? null, rests_on: l.papers.map((p) => ({ id: p.id, no: p.no, total_cents: p.cents, ledger_entries: entries(p.id) })) }));
  const planted = new Set(PLANTED.map(key)), got = new Set(found.map(key));
  return { what: "A made-up December with planted faults, and what the month-end clerk listed. Code alone; no model was asked.", month: MONTH, looked_on: CLERK_DAY.toISOString().slice(0, 10), made_with: "npx tsx scripts/month-end-record.ts",
    papers: (w.db.prepare("SELECT COUNT(*) AS n FROM ap_invoices").get() as { n: number }).n, planted: PLANTED.length, found: [...planted].filter((k) => got.has(k)).length, missed: [...planted].filter((k) => !got.has(k)), listed_without_a_fault: [...got].filter((k) => !planted.has(k)),
    vat: { quarter: v.vat.quarter, owed_5a_cents: v.vat.owed_5a_cents, input_5b_cents: v.vat.input_5b_cents, waiting_for_suppliers_cents: v.vat.waiting_cents }, faults: PLANTED, lines: found };
}
