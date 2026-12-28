// Three made-up firms for what a pilot leaves behind (cloud/src/keepsReport.ts and its mails): a good month, four
// invoices, and one where Purser held too much. They are rows, as the engine's feed writes them, and nothing else: the
// tests count them again on their own and compare. Every name, number and account is invented.
import { createHash } from "node:crypto";
import type { KeepMailInput } from "../../cloud/src/keepsMail.js";
import type { TestCloud, TestTenant } from "./cloud.js";

export type FirmId = "good" | "small" | "held";
type Outcome = "alone" | "signed" | "cleared" | "stopped" | "turned_down" | "refused" | "waiting" | "held" | "real" | "copied" | "open"
  // Sent and then failed, or paid and then back; signed or within the limit and not settled yet; what Purser itself took out.
  | "failed" | "returned" | "way" | "way_alone" | "archived" | "replaced" | "credit";
export interface Bill {
  id: string; supplier: string; no: string; cents: number; currency?: string; day: number; hour?: number; outcome: Outcome;
  code?: string; asked?: string; on_file?: string; of?: string;
  /** Hours from its arrival until a person let it go or signed it. */ after?: number;
  /** Paid this many days past its due date. */ late?: number; corrected?: boolean;
}
export interface Firm { slug: string; name: string; bills: Bill[]; told: [number, string, number, string] | null; limit: string; planted?: { sent: number; missed: number } }

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const SUPPLIERS: [string, string, number, number][] = [
  ["Karton Zuiderzij B.V.", "KZ-26", 8_400, 61_000], ["Lichtkap Energie", "LE11", 19_500, 38_000], ["Bandenhal Overwater", "2026-", 24_000, 139_000], ["Velgenwerk Lindau GmbH", "RE-4", 41_000, 148_000],
  ["Schoonmaak Helderglas", "HG", 11_500, 34_000], ["Zadelmakerij Ibers", "F26/", 12_000, 96_000], ["Pakketdienst Rondom", "RD-", 3_100, 22_000], ["Kantoorhuis Oostbeek", "KO", 1_900, 14_500], ["Norrvik Cykel AB", "NC-", 55_000, 146_000],
];
/** Plain bills paid alone, to a rhythm that is the same at every run. */
function plain(firm: string, n: number, from: number, to: number): Bill[] {
  return Array.from({ length: n }, (_, i) => {
    const r = Buffer.from(sha(`${firm}/${i}`), "hex"), s = SUPPLIERS[r[0]! % SUPPLIERS.length]!, day = from + Math.floor((i / n) * (to - from + 1));
    return { id: `AP-${firm.toUpperCase()}-${100 + i}`, supplier: s[0], no: `${s[1]}${String(1000 + r.readUInt16BE(2) % 9000)}`, cents: s[2] + (r.readUInt32BE(4) % (s[3] - s[2] + 1)), day, hour: 8 + r[1]! % 8, outcome: "alone" as const };
  });
}

export const FIRMS: Record<FirmId, Firm> = {
  good: {
    slug: "keeps-good", name: "Fietsatelier Halverwege", told: [50, "month", 6, "month"], limit: "EUR 1500.00",
    bills: [
      ...plain("good", 38, 2, 27),
      { id: "AP-GOOD-S1", supplier: "Velgenwerk Lindau GmbH", no: "RE-48210", cents: 684_000, day: 9, hour: 9, outcome: "signed", after: 3.5 },
      { id: "AP-GOOD-S2", supplier: "Norrvik Cykel AB", no: "NC-7731", cents: 392_050, day: 5, hour: 11, outcome: "signed", after: 1.2 },
      { id: "AP-GOOD-S3", supplier: "Bandenhal Overwater", no: "2026-4417", cents: 218_900, day: 13, hour: 14, outcome: "signed", after: 19 },
      { id: "AP-GOOD-S4", supplier: "Velgenwerk Lindau GmbH", no: "RE-48377", cents: 455_500, day: 20, hour: 10, outcome: "signed", after: .4 },
      { id: "AP-GOOD-S5", supplier: "Lichtkap Energie", no: "LE11-9034", cents: 171_233, day: 24, hour: 9, outcome: "copied", after: 2 },
      { id: "AP-GOOD-F1", supplier: "Norrvik Cykel AB", no: "NC-7802", cents: 431_000, day: 17, hour: 16, outcome: "turned_down", code: "possible_fraud", asked: "IBAN ...4931 (DE)", on_file: "IBAN ...2051" },
      { id: "AP-GOOD-F2", supplier: "Bandenhal Overwater", no: "2026-4417A", cents: 218_900, day: 23, hour: 10, outcome: "stopped", code: "duplicate", of: "AP-GOOD-S3" },
      { id: "AP-GOOD-F3", supplier: "Drukkerij Noordkade", no: "88-190", cents: 97_500, day: 11, hour: 13, outcome: "turned_down", code: "hidden_text" },
      { id: "AP-GOOD-C1", supplier: "Zadelmakerij Ibers", no: "F26/3308", cents: 42_075, day: 12, hour: 15, outcome: "cleared", code: "possible_duplicate", after: 44 },
      { id: "AP-GOOD-W1", supplier: "Velgenwerk Lindau GmbH", no: "RE-48511", cents: 226_000, day: 29, hour: 12, outcome: "waiting" },
    ],
  },
  small: {
    slug: "keeps-small", name: "Studio Kaap & Dochter", told: null, limit: "EUR 500.00",
    bills: [
      { id: "AP-SMALL-1", supplier: "Kantoorhuis Oostbeek", no: "KO2271", cents: 6_420, day: 6, outcome: "alone" },
      { id: "AP-SMALL-2", supplier: "Drukkerij Noordkade", no: "88-204", cents: 132_000, day: 11, outcome: "signed", after: 26 },
      { id: "AP-SMALL-3", supplier: "Lichtkap Energie", no: "LE11-4410", cents: 21_780, day: 18, outcome: "alone" },
      { id: "AP-SMALL-4", supplier: "Atelierhuur Westhaven", no: "2026-11", cents: 87_500, day: 25, outcome: "real", code: "sandbox_real_iban" },
    ],
  },
  held: {
    slug: "keeps-held", name: "Brouwerij De Derde Kan", told: [40, "month", 1.5, "week"], limit: "EUR 750.00", planted: { sent: 6, missed: 1 },
    bills: [
      { id: "AP-HELD-A0", supplier: "Karton Zuiderzij B.V.", no: "KZ-267655", cents: 48_290, day: 2, outcome: "alone" },
      ...plain("held", 12, 2, 27).map((b) => ({ ...b, cents: Math.min(b.cents, 74_000 - (b.cents % 9_000)) })),
      ...([["Karton Zuiderzij B.V.", "KZ-267710", 48_290, 4, "possible_duplicate", 122], ["Karton Zuiderzij B.V.", "KZ-267764", 48_290, 11, "possible_duplicate", 70], ["Karton Zuiderzij B.V.", "KZ-267802", 48_290, 18, "possible_duplicate", 26], ["Moutmakerij Terlinden", "MT-0419", 236_000, 6, "read_from_scan", 51],
        ["Moutmakerij Terlinden", "MT-0431", 198_450, 13, "read_from_scan", 20], ["Hopboerderij Klaver", "26-077", 88_000, 9, "totals_mismatch", 93], ["Lichtkap Energie", "LE11-7718", 31_244, 16, "totals_mismatch", 5], ["Glasbak Retour", "GR 5521", 12_100, 19, "read_from_scan", 47], ["Hopboerderij Klaver", "26-081", 91_500, 20, "read_from_scan", 8]] as const)
        .map(([supplier, no, cents, day, code, after], i): Bill => ({ id: `AP-HELD-C${i}`, supplier, no, cents, day, code, after, outcome: "cleared", hour: 9, ...(i === 0 || i === 3 || i === 5 ? { late: 2 } : {}), ...(i === 4 || i === 8 ? { corrected: true } : {}) })),
      { id: "AP-HELD-S1", supplier: "Moutmakerij Terlinden", no: "MT-0402", cents: 412_500, day: 3, outcome: "signed", after: 5 },
      { id: "AP-HELD-S2", supplier: "Koelhuis Vriesveem", no: "KV-118", cents: 164_000, day: 17, outcome: "signed", after: 30 },
      { id: "AP-HELD-F1", supplier: "Koelhuis Vriesveem", no: "KV-118", cents: 164_000, day: 24, outcome: "stopped", code: "duplicate", of: "AP-HELD-S2" },
      { id: "AP-HELD-H1", supplier: "Glasbak Retour", no: "GR 5588", cents: 13_310, day: 26, outcome: "held", code: "read_from_scan" },
      { id: "AP-HELD-H2", supplier: "Hopboerderij Klaver", no: "26-090", cents: 79_900, day: 27, outcome: "held", code: "missing_fields" },
      { id: "AP-HELD-R1", supplier: "Reclamebord Totaal", no: "RT-77", cents: 159_000, day: 22, outcome: "refused" },
    ],
  },
};

/** The date on a bill: two days before it came in. */
const issued = (received: string) => new Date(Date.parse(received) - 2 * 86_400_000).toISOString().slice(0, 10);
const MONTH = "2026-11", at = (day: number, hour = 9, add = 0) => new Date(Date.parse(`${MONTH}-01T00:00:00.000Z`) + ((day - 1) * 24 + hour + add) * 3_600_000).toISOString();
const dec = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;

/** Writes a firm's rows. The clock is where the caller put it; the month is November 2026, its pilot 2 November to 2 December. */
export async function seedFirm(c: TestCloud, id: FirmId, over: Partial<Firm> = {}): Promise<TestTenant & { firm: Firm }> {
  const firm = { ...FIRMS[id], ...over }, t = await c.tenant(firm.slug, { sandbox: true }), { sql } = c.env, T = t.id;
  await sql.run("UPDATE tenants SET name = ? WHERE id = ?", [firm.name, T]);
  await sql.run("INSERT OR REPLACE INTO pilot_window (tenant_id, started_at, ends_at, invoice_limit) VALUES (?, ?, ?, 100)", [T, at(2, 8), at(32, 8)]);
  if (firm.told) await sql.run("INSERT INTO time_told (tenant_id, id, invoices, invoices_per, hours, hours_per, told_by, told_at) VALUES (?, 'main', ?, ?, ?, ?, 'test', ?)", [T, ...firm.told, at(2, 9)]);
  let seq = ((await sql.first<{ n: number }>("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_rows WHERE tenant_id = ?", [T]))?.n ?? 0) + 1000, p = 1, entry = 1;
  const audit = (ts: string, event: string, subject: string, payload: unknown, actor = "system") => sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [T, seq++, ts, actor, event, subject, JSON.stringify(payload), sha(`${seq}-`), sha(`${seq}`)]);
  const file = async (b: { id: string; supplier: string; no: string; cents: number; currency?: string }, status: string, received: string, body: Record<string, unknown>) => {
    const json = JSON.stringify({ id: b.id, vendor: b.supplier, invoice_no: b.no, currency: b.currency ?? "EUR", total: dec(b.cents), status, gl_account: "6200", ...body }), due = String(body.due_date ?? received).slice(0, 10);
    await sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)", [T, b.id, b.supplier, b.no, due, b.currency ?? "EUR", dec(b.cents), status, sha(b.id), received, received, json, sha(json)]);
  };
  const book = async (b: Bill, date: string, what: string, key: string, lines: [string, number, number, string?][]) => {
    const n = entry++, json = { entry_id: n, posting_date: date, description: what, source_key: key, lines: lines.map(([account, debit_cents, credit_cents, vat_code]) => ({ account, currency: "EUR", debit_cents, credit_cents, ...(vat_code ? { vat_code } : {}) })) };
    await sql.run("INSERT INTO ledger_entries (tenant_id, entry_id, posting_date, doc_date, description, entry_json, prev_hash, entry_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [T, n, date, date, what, JSON.stringify(json), sha(`e${n - 1}`), sha(`e${n}`)]);
    for (const [i, [account, d, cr, code]] of lines.entries()) await sql.run("INSERT INTO ledger_lines (tenant_id, entry_id, line_no, posting_date, account, currency, debit_cents, credit_cents, vat_code, party, doc_ref) VALUES (?, ?, ?, ?, ?, 'EUR', ?, ?, ?, ?, ?)", [T, n, i + 1, date, account, d, cr, code ?? null, b.supplier, b.no]);
    return n;
  };
  /** The bill in the books, once it has passed the checks; a foreign supplier's VAT is owed and claimed in the same entry. */
  const accrue = async (b: Bill, received: string) => {
    const own = / (GmbH|AB)$/.test(b.supplier) ? Math.round(b.cents * .21) : 0, vat = own ? 0 : Math.round(b.cents * 21 / 121);
    // Dated as the engine dates it: the invoice's own date (src/ap/books.ts).
    await book(b, issued(received), `Purchase invoice ${b.no} from ${b.supplier}`, `ap-accrual|${b.id}`, [["6200", b.cents - vat, 0, own ? "PRC_EU" : "P21"], ["1510", vat + own, 0], ...(own ? [["2210", 0, own] as [string, number, number]] : []), ["2100", 0, b.cents]]);
  };
  /** Files, decides and pays one bill, as the engine records it. */
  const pay = async (b: Bill, received: string, findings: unknown[], from: string) => {
    const prop = `P-${String(p++).padStart(4, "0")}`, terms = sha(`${firm.slug}/${prop}/${b.id}/${b.cents}`), alone = b.outcome === "alone", asked = new Date(Date.parse(from) + 4 * 60_000).toISOString();
    const decided = alone ? asked : new Date(Date.parse(asked) + (b.outcome === "cleared" ? .5 : b.after ?? 1) * 3_600_000).toISOString(), byCode = decided === asked;
    const paid = b.late ? new Date(Date.parse(decided) + 1000).toISOString() : decided, due = new Date(Date.parse(b.late ? paid : received) + (b.late ? -b.late : 21) * 86_400_000).toISOString().slice(0, 10);
    await audit(asked, "proposal.created", prop, { kind: "invoice_payment", terms_sha256: terms }, "treasury");
    if (byCode) await audit(decided, "proposal.within_limit", prop, { approver: "Purser's code", method: "policy", limit: firm.limit, terms_sha256: terms });
    else await audit(decided, "proposal.approved", prop, { approver: "M. Halsema", method: "passkey", terms_sha256: terms }, "human");
    await audit(paid, "payment.rationale", prop, { proposal_id: prop, payee: b.supplier, amount: dec(b.cents), currency: "EUR", outcome: "executed", approval: { at: decided, by: byCode ? "Purser's code" : "M. Halsema", decision: "APPROVED", method: byCode ? "policy" : "passkey", terms_sha256: terms }, rule: { by_code: byCode } });
    await file(b, "paid", received, { proposal_id: prop, findings, paid_at: paid.slice(0, 10), due_date: due, issue_date: issued(received), subtotal: dec(b.cents), tax: "0.00" });
    const day = paid.slice(0, 10);
    await accrue(b, received);
    const e = await book(b, day, `Payment of ${b.no} to ${b.supplier}`, `payment|${prop}`, [["2100", b.cents, 0], ["1200", 0, b.cents]]), tx = JSON.stringify({ id: `tx-${prop}`, invoice: { ap_id: b.id }, booking: { entry_ids: [e] } });
    await insertTx(prop, paid, tx);
  };
  const insertTx = async (key: string, ts: string, body: string) => {
    const cols = (await sql.all<{ name: string; type: string; notnull: number }>("SELECT name, type, \"notnull\" FROM pragma_table_info('transactions')", [])), known: Record<string, string | number> = { tenant_id: T, id: `tx-${key}`, sort_key: `${ts}-${key}`, body_json: body, body_sha256: sha(body) };
    const use = cols.filter((x) => x.name in known || x.notnull);
    await sql.run(`INSERT INTO transactions (${use.map((x) => x.name).join(", ")}) VALUES (${use.map(() => "?").join(", ")})`, use.map((x) => known[x.name] ?? (/INT/i.test(x.type) ? 1 : /date|_at|ts/.test(x.name) ? ts : "x")));
  };

  for (const b of [...firm.bills].sort((x, y) => x.day - y.day || (x.hour ?? 9) - (y.hour ?? 9) || (x.id < y.id ? -1 : 1))) {
    const received = at(b.day, b.hour), level = b.outcome === "cleared" ? "warn" : b.code === "read_from_scan" || b.code === "missing_fields" ? "review" : "block";
    const finding = b.code ? [{ code: b.code, level, detail: "made up", ...(b.of ? { of: b.of } : {}), ...(b.asked ? { signals: [{ code: "bank_details_changed", detail: "made up", asked: b.asked, on_file: b.on_file }] } : {}) }] : [], due = at(b.day + 21).slice(0, 10);
    await audit(received, "ap.received", b.id, { from: "upload" });
    if (b.corrected) await audit(new Date(Date.parse(received) + 3_600_000).toISOString(), "ap.corrected", b.id, { by: "M. Halsema" }, "human");
    if (b.outcome === "alone" || b.outcome === "signed") await pay(b, received, finding, received);
    else if (b.outcome === "cleared") { const go = at(b.day, b.hour, b.after); await audit(go, "ap.hold_cleared", b.id, { by: "M. Halsema", note: "checked", codes: [b.code] }, "human"); await pay(b, received, finding, go); }
    else if (b.outcome === "copied") {
      await file(b, "blocked", received, { findings: [{ code: "sandbox_real_iban", level: "block", detail: "made up" }], due_date: due });
      const copy = { ...b, id: `${b.id}-COPY`, no: `Practice-copy-${b.no}`, outcome: "signed" as const };
      await sql.run("INSERT INTO sandbox_generated (tenant_id, invoice_id, scenario, fraud, doc, at) VALUES (?, ?, 'practice_copy', 0, NULL, ?)", [T, copy.id, received]);
      await audit(received, "ap.practice_copy", copy.id, { of: b.id });
      await pay(copy, received, [], received);
    } else if (b.outcome === "failed" || b.outcome === "returned") {
      await pay({ ...b, outcome: "signed" }, received, finding, received);
      const back = at(b.day + 3, 10), prop = `P-${String(p - 1).padStart(4, "0")}`, was = JSON.parse((await sql.first<{ body_json: string }>("SELECT body_json FROM invoices WHERE tenant_id = ? AND id = ?", [T, b.id]))!.body_json) as Record<string, unknown>;
      if (b.outcome === "failed") delete was.paid_at;
      await sql.run("UPDATE invoices SET status = 'needs_review', body_json = ? WHERE tenant_id = ? AND id = ?", [JSON.stringify({ ...was, status: "needs_review" }), T, b.id]);
      await audit(back, "payment.rationale", prop, { proposal_id: prop, outcome: "failed", approval: { at: received, by: "M. Halsema", decision: "APPROVED", method: "passkey", terms_sha256: sha(`${firm.slug}/${prop}/${b.id}/${b.cents}`) } });
      await audit(back, "ap.status", b.id, { from: b.outcome === "returned" ? "paid" : "waiting_cfo", to: "needs_review", reason: "the payout did not stay paid" }, "awx-executor");
    } else if (b.outcome === "way" || b.outcome === "way_alone") {
      const prop = `P-${String(p++).padStart(4, "0")}`, terms = sha(prop);
      await audit(received, "proposal.created", prop, { kind: "invoice_payment", terms_sha256: terms }, "treasury");
      await audit(received, b.outcome === "way" ? "proposal.approved" : "proposal.within_limit", prop, { approver: "M. Halsema", method: b.outcome === "way" ? "passkey" : "policy", terms_sha256: terms }, b.outcome === "way" ? "human" : "system");
      await file(b, "waiting_cfo", received, { proposal_id: prop, findings: [], due_date: due, issue_date: issued(received) }); await accrue(b, received);
    } else if (b.outcome === "archived" || b.outcome === "replaced") {
      await file(b, "rejected", received, { findings: [], due_date: due });
      await audit(at(b.day + 1), "ap.status", b.id, { from: "ready", to: "rejected", reason: b.outcome === "archived" ? "sandbox reset by a person: archived, not paid" : "superseded by the negotiated terms" }, b.outcome === "archived" ? "system" : "human");
      if (b.outcome === "replaced") await audit(at(b.day + 1), "ap.superseded", b.id, { by: "AP-NEW" }, "human");
    } else if (b.outcome === "credit") await file(b, "needs_review", received, { findings: [{ code: "credit_note", level: "review", detail: "made up" }], doc_kind: "credit_note" });
    else if (b.outcome === "waiting") { const prop = `P-${String(p++).padStart(4, "0")}`; await audit(received, "proposal.created", prop, { kind: "invoice_payment", terms_sha256: sha(prop) }, "treasury"); await file(b, "waiting_cfo", received, { proposal_id: prop, findings: [], due_date: due, issue_date: issued(received) }); await accrue(b, received); }
    else {
      if (b.outcome === "turned_down" || b.outcome === "refused") await audit(at(b.day + 1), "ap.status", b.id, { from: "needs_review", to: "rejected", reason: "rejected on the payables page: made up" }, "human");
      await file(b, b.outcome === "turned_down" || b.outcome === "refused" ? "rejected" : b.outcome === "open" ? "ready" : level === "review" ? "needs_review" : "blocked", received, { findings: finding, due_date: due });
    }
  }
  for (let i = 0; i < (firm.planted?.sent ?? 0); i++) {
    const got = i < firm.planted!.missed, id = `AP-PRACTICE-${i}`;
    await file({ id, supplier: "Oefenleverancier", no: `OEF-${i}`, cents: 10_000 + i }, got ? "ready" : "blocked", at(28, 9 + i), { findings: got ? [] : [{ code: "possible_fraud", level: "block", detail: "made up" }], due_date: at(40).slice(0, 10) });
    await sql.run("INSERT INTO pilot_releases (tenant_id, seq, released_at, scenario, fraud, filed, invoice_id, findings) VALUES (?, ?, ?, 'changed_iban', 1, 'invoice', ?, '')", [T, i + 1, at(28, 9 + i), id]);
  }
  return { ...t, firm };
}
/** The morning after the pilot's month: what the reports are made at. */
export const REPORT_AT = new Date("2026-12-01T09:00:00.000Z");

const PORTAL = "https://app.example.test";
/** One of each mail, about the good month's rows. */
export const MAIL_SAMPLES: KeepMailInput[] = [
  { kind: "welcome", company: "Fietsatelier Halverwege", open: PORTAL, ends: "2026-12-02", invoices: 100 },
  { kind: "waits", company: "Fietsatelier Halverwege", open: `${PORTAL}/#/invoices/AP-GOOD-W1`, test_money: true, amount: "2260.00", currency: "EUR", payee: "Velgenwerk Lindau GmbH", invoice: "AP-GOOD-W1", invoice_no: "RE-48511", due: "2026-12-20", why: "Purser holds this payment until the CFO approves it with Face ID." },
  { kind: "stopped", company: "Fietsatelier Halverwege", open: `${PORTAL}/#/invoices/AP-GOOD-F1`, test_money: true, account_changed: true, amount: "4310.00", currency: "EUR", payee: "Norrvik Cykel AB", invoice: "NC-7802", why: "It asks for money on another account than the one on file." },
  { kind: "monthly", company: "Fietsatelier Halverwege", open: `${PORTAL}/#/records`, month: "2026-11", paid: 44, signed: 6, held: 3, changes: 0, exports: 0, paid_total: { EUR: "39647.55" }, waiting: { n: 1, day: "2026-12-01", total: { EUR: "2260.00" }, names: ["Velgenwerk Lindau GmbH"] }, test_money: true },
  { kind: "ending", company: "Fietsatelier Halverwege", open: PORTAL, ends: "2026-12-02" },
  { kind: "ended", company: "Fietsatelier Halverwege", open: PORTAL, ends: "2026-12-02", closes: "2026-12-16", receipt: `${PORTAL}/#/deleted?r=q7Vd2mXkR4tB` },
];
