// One invoice's reading that does not open (24 Dec 2026, src/ap/checkerCore.ts accountUnread), while the company's key
// itself works: each check that knows a supplier by its account holds where that account cannot be read, as it holds where
// it can. Every case runs three times: on a reading that opens and names the same account, on the same one that does not
// open, and on one that opens and has nothing to do with it (the honest company, never held for it).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import { codeFindings, codeRequires, enforce, type Finding, type InvoiceCase } from "../src/ap/checkerCore.js";
import { invoiceCase } from "../src/ap/checks.js";
import { useDocStore } from "../src/ap/docStore.js";
import { clearPossibleDuplicate, correctReading, ingestDocument, recheck, unreadYet, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import { publicInvoice } from "../src/ap/public.js";
import { apInvoice, apInvoices } from "../src/ap/store.js";
import { checkThenProposePayeeAdd, recordPayeeAddVerification, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { audit } from "../src/audit/log.js";
import { LEDGER_SEALED } from "../src/db/ledgerSeal.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { marked } from "./support/markedLedger.js";
import { parserOnly } from "./support/supplierWorld.js";

const NOW = new Date("2026-11-10T10:00:00Z");
const SAME = "DE89370400440532013000", OTHER = "NL91ABNA0417164300";
const bill = (o: { vendor: string; no: string; total: string; iban?: string; date?: string }) => `${o.vendor}
Textilweg 4, 72760 Reutlingen
INVOICE ${o.no}
Invoice date: ${o.date ?? "2 November 2026"}
Due date: 30 November 2026
Total due EUR ${o.total}
IBAN: ${o.iban ?? SAME}
BIC: ${(o.iban ?? SAME) === SAME ? "COBADEFFXXX" : "ABNANL2A"}
Payment reference: ${o.no}`;

const WAYS = ["readable", "unopenable", "unrelated"] as const;
type Way = (typeof WAYS)[number];

/** A converted ledger with one earlier invoice, under another supplier's name, of the same account (or, "unrelated", of another one). */
async function world(way: Way, first: { no: string; total: string; vendor?: string; date?: string; iban?: string }, o: { onFile?: string } = {}) {
  const db = openDb(":memory:"), deps: InboxDeps = { dir: mkdtempSync(join(tmpdir(), "unread-")), reader: parserOnly, now: () => NOW };
  if (o.onFile) db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_b', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'LOCAL')").run(o.onFile, SAME.slice(-4), ibanSha(SAME));
  marked(db);
  const add = async (text: string) => { const r = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: "a.pdf", source: "upload" }); if (r.kind !== "invoice") throw new Error(r.kind); return r.invoice.id; };
  const a = await add(bill({ vendor: "Alder Trading GmbH", ...first, iban: way === "unrelated" ? OTHER : first.iban ?? SAME }));
  const set = (status: string) => db.prepare("UPDATE ap_invoices SET status = ? WHERE id = ?").run(status, a);
  const damage = () => { if (way === "unopenable") db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(`${LEDGER_SEALED}AAAA`, a); };
  return { db, deps, add, a, set, damage };
}
const of = (db: DB, id: string, code: string): Finding[] => apInvoice(db, id)!.findings.filter((f) => f.code === code);
const B = "Birch Services GmbH";

describe("an earlier invoice whose account cannot be read, under another supplier's name", { timeout: 60_000 }, () => {
  it.each(WAYS)("rejected by a person before, this number comes again (%s)", async (way) => {
    const w = await world(way, { no: "INV-7001", total: "1,850.00" });
    w.set("rejected"); w.damage();
    const b = await w.add(bill({ vendor: B, no: "INV-7001", total: "1,850.00" })), f = of(w.db, b, "rejected_before");
    expect(f.map((x) => [x.level, x.of])).toEqual(way === "unrelated" ? [] : [["review", w.a]]);
    if (way === "unopenable") expect(f[0]!.detail).toMatch(/could not be compared/);
    if (way !== "unrelated") expect(publicInvoice(apInvoice(w.db, b)!).payable).toBe(false);
    // Another number is no copy of it, whether it opens or not.
    expect(of(w.db, await w.add(bill({ vendor: B, no: "INV-9009", total: "77.00" })), "rejected_before")).toEqual([]);
  });

  it.each(WAYS)("agreed by negotiation under its own number and total, the bill as issued comes (%s)", async (way) => {
    const w = await world(way, { no: "INV-7001-N", total: "1,700.00" });
    audit(w.db, "system", "ap.negotiated", w.a, { original_invoice_no: "INV-7001" }, NOW);
    w.set("ready"); w.damage();
    const b = await w.add(bill({ vendor: B, no: "INV-7001", total: "1,850.00" }));
    const held = apInvoice(w.db, b)!.findings.filter((x) => x.level === "review" && (x.of ?? x.twin_of) === w.a);
    expect(held.map((x) => x.code)).toEqual(way === "readable" ? ["negotiated_before"] : way === "unopenable" ? ["possible_duplicate"] : []);
  });

  it.each(WAYS)("almost the same total under another number (%s)", async (way) => {
    const w = await world(way, { no: "AT-55", total: "1,850.00" });
    w.set("ready"); w.damage();
    const near = await w.add(bill({ vendor: B, no: "INV-7001", total: "1,850.01" }));
    expect(of(w.db, near, "possible_duplicate").map((x) => x.twin_of)).toEqual(way === "unrelated" ? [] : [w.a]);
  });

  it("almost the same total long before, or not almost the same: not held for an account that cannot be read", async () => {
    const w = await world("unopenable", { no: "AT-55", total: "1,850.00", date: "2 May 2026" });
    w.set("ready"); w.damage();
    expect(of(w.db, await w.add(bill({ vendor: B, no: "INV-7001", total: "1,850.01" })), "possible_duplicate")).toEqual([]);
    expect(of(w.db, await w.add(bill({ vendor: B, no: "INV-7002", total: "120.00" })), "possible_duplicate")).toEqual([]);
  });

  it.each(WAYS)("two bills under the agent's limit, together above it: the CFO signs (%s)", async (way) => {
    const w = await world(way, { no: "AT-55", total: "3,000.00" }, { onFile: B });
    w.set("ready"); w.damage();
    const b = await w.add(bill({ vendor: B, no: "INV-7001", total: "2,900.00" })), inv = apInvoice(w.db, b)!;
    const limit = (amount: string): InvoiceCase => { const c = invoiceCase(w.db, inv.reading, bill({ vendor: B, no: "INV-7001", total: "2,900.00" }), { selfId: b, now: NOW, docSha: inv.doc_sha256 }); return { ...c, policy: { ...c.policy, aloneLimit: { currency: "EUR", amount } } }; };
    const c = limit("5000.00"), need = codeRequires(c, codeFindings(c));
    const alone = enforce(c, { action: "pay", reason: "x", findings: [] }, codeFindings(c));
    if (way === "unrelated") { expect(need.action).toBe("pay"); expect(alone.outcome).toBe("pay"); return; }
    expect(need).toMatchObject({ action: "ask_cfo", by: "possible_split" });
    expect(alone).toMatchObject({ outcome: "ask_cfo", overridden_by: "possible_split" });
    expect(need.why).toContain(w.a);
    // Together still within the limit: nothing was split to avoid it.
    expect(codeFindings(limit("6000.00")).map((x) => x.code)).not.toContain("possible_split");
  });

  it.each(["readable", "unopenable", "same"] as const)("the same supplier, not on file yet, whose earlier invoice asked for another account (%s)", async (way) => {
    const w = await world(way === "same" ? "readable" : way, { vendor: B, no: "INV-6001", total: "410.00", iban: way === "same" ? SAME : OTHER });
    w.damage();
    const b = await w.add(bill({ vendor: B, no: "INV-7001", total: "1,850.00" }));
    expect(of(w.db, b, "bank_details_changed").map((x) => x.level)).toEqual(way === "readable" ? ["review"] : []);
    // Not known is not "changed": it is said where the supplier is added (below), and that way stays open.
    expect(of(w.db, b, "earlier_account_unread").map((x) => x.level)).toEqual(way === "unopenable" ? ["wait"] : []);
  });
});

describe("what a person corrected does not open: that invoice waits, the company goes on", { timeout: 60_000 }, () => {
  async function two() {
    const db = openDb(":memory:"), deps: InboxDeps = { dir: mkdtempSync(join(tmpdir(), "unread-")), reader: parserOnly, now: () => NOW };
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_b', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'LOCAL')").run(B, SAME.slice(-4), ibanSha(SAME));
    marked(db);
    const add = async (text: string) => { const r = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: "a.pdf", source: "upload" }); if (r.kind !== "invoice") throw new Error(r.kind); return r.invoice.id; };
    const a = await add(bill({ vendor: "Alder Trading GmbH", no: "AT-55", total: "610.00", iban: OTHER })), b = await add(bill({ vendor: B, no: "INV-7001", total: "1,850.00" }));
    await correctReading(db, deps, a, { by: "Max", actor: "human", fields: { due_date: "2026-12-01" } });
    expect(apInvoice(db, a)).not.toHaveProperty("unopened");
    db.exec("DROP TRIGGER ap_corrections_no_update");
    db.prepare("UPDATE ap_corrections SET before_json = ? WHERE invoice_id = ?").run(`${LEDGER_SEALED}AAAA`, a);
    return { db, deps, a, b };
  }

  it("the list still answers, the damaged one is shown as not opened and is not paid; the other is checked again and is payable", async () => {
    const { db, deps, a, b } = await two();
    expect(apInvoices(db).map((i) => [i.id, i.unopened ?? false])).toEqual([[a, true], [b, false]]);
    expect(publicInvoice(apInvoice(db, a)!).payable).toBe(false);
    // Also where it had passed every check before: what the CFO would be shown beside the payment is not known.
    db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = '[]' WHERE id = ?").run(a);
    await expect(payApInvoice(db, new FakeAirwallex(), a, NOW)).rejects.toThrow(/does not open/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    const before = apInvoice(db, a)!.findings;
    const out = await recheck(db, deps, [a, b]);
    expect(out.map((i) => i.id)).toEqual([a, b]);
    expect(apInvoice(db, a)!.findings).toEqual(before);
    expect(publicInvoice(apInvoice(db, b)!)).toMatchObject({ status: "ready", payable: true });
    expect(unreadYet(db, apInvoice(db, a))).toBe(false);
  });

  it("the CFO rejected a payment whose invoice does not open now: it is rejected, its booking waits, and the other payments are still followed", async () => {
    const { db, a, b } = await two(), pushed: string[] = [];
    const sink = { name: "books", push: (_: unknown, inv: { id: string }) => { pushed.push(inv.id); } };
    for (const id of [a, b]) {
      db.prepare("INSERT INTO ap_sink_events (invoice_id, event, sink, pushed_at) VALUES (?, 'accrual', 'books', ?)").run(id, NOW.toISOString());
      db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, status, created_by, created_at, expires_at) VALUES (?, 'invoice_payment', '{}', ?, 'REJECTED', 'treasury', ?, '2026-11-20T00:00:00Z')").run(`P-${id}`, ibanSha(id), NOW.toISOString());
      db.prepare("UPDATE ap_invoices SET status = 'waiting_cfo', proposal_id = ? WHERE id = ?").run(`P-${id}`, id);
    }
    db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(`${LEDGER_SEALED}AAAA`, a);
    expect((await syncPayments(db, { now: () => NOW, sink })).map((i) => [i.id, i.status])).toEqual(expect.arrayContaining([[a, "rejected"], [b, "rejected"]]));
    expect(pushed).toEqual([b]);
  });
});

describe("a corrected and paid invoice comes again as it was first read", { timeout: 60_000 }, () => {
  // readable: the correction opens. unopenable: it does not, and the audit log still says what was changed. unlogged:
  // the log does not say it either.
  const HOW = ["readable", "unopenable", "unlogged"] as const;
  type How = (typeof HOW)[number];
  async function corrected(how: How, first: { vendor?: string; no: string; total: string; iban?: string }, fields: Parameters<typeof correctReading>[3]["fields"], o: { reading?: boolean; more?: Parameters<typeof correctReading>[3]["fields"] } = {}) {
    const db = openDb(":memory:"), deps: InboxDeps = { dir: mkdtempSync(join(tmpdir(), "unread-")), reader: parserOnly, now: () => NOW };
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_b', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'LOCAL')").run(B, SAME.slice(-4), ibanSha(SAME));
    marked(db);
    const add = async (text: string) => { const r = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: "a.pdf", source: "upload" }); if (r.kind !== "invoice") throw new Error(r.kind); return r.invoice.id; };
    const a = await add(bill({ vendor: B, ...first }));
    for (const f of [fields, ...(o.more ? [o.more] : [])]) await correctReading(db, deps, a, { by: "Max", actor: "human", fields: f });
    db.prepare("UPDATE ap_invoices SET status = 'paid', findings_json = '[]' WHERE id = ?").run(a);
    if (how !== "readable") { db.exec("DROP TRIGGER ap_corrections_no_update"); db.prepare("UPDATE ap_corrections SET before_json = ?, after_json = ? WHERE invoice_id = ?").run(`${LEDGER_SEALED}AAAA`, `${LEDGER_SEALED}AAAA`, a); }
    if (o.reading) db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(`${LEDGER_SEALED}AAAA`, a);
    if (how === "unlogged") {
      for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_log'").all() as { name: string }[]) db.exec(`DROP TRIGGER ${t.name}`);
      db.prepare("DELETE FROM audit_log WHERE event = 'ap.corrected'").run();
    }
    return { db, deps, add, a };
  }
  const RB = { invoice_no: "RB-77", total: "1680.00" }, ORIGINAL = { vendor: B, no: "INV-6001", total: "1,850.00" };
  const held = (db: DB, id: string) => { const i = apInvoice(db, id)!; return { status: i.status, holds: i.findings.filter((f) => f.level === "review").map((f) => [f.code, f.of ?? f.twin_of]), payable: publicInvoice(i).payable }; };

  it.each(HOW)("number and total both corrected: the copy waits for a person (%s)", async (how) => {
    const w = await corrected(how, ORIGINAL, RB);
    // A file of its own (another line), the same bill.
    const again = await w.add(`${bill(ORIGINAL)}\nThank you`);
    expect(held(w.db, again)).toEqual({ status: "needs_review", holds: [["possible_duplicate", w.a]], payable: false });
    // The same on the next check, not only on arrival.
    await recheck(w.db, w.deps, [again]);
    expect(held(w.db, again)).toMatchObject({ status: "needs_review", payable: false });
  });

  it.each(HOW)("corrected twice: the first reading counts, not the one in between (%s)", async (how) => {
    const w = await corrected(how, ORIGINAL, { invoice_no: "TYPO-1", total: "1700.00" }, { more: RB });
    expect(held(w.db, await w.add(`${bill(ORIGINAL)}\nThank you`))).toMatchObject({ status: "needs_review", holds: [["possible_duplicate", w.a]] });
  });

  it.each(HOW)("its reading does not open either (%s)", async (how) => {
    const w = await corrected(how, ORIGINAL, RB, { reading: true });
    expect(held(w.db, await w.add(`${bill(ORIGINAL)}\nThank you`))).toMatchObject({ status: "needs_review", holds: [["possible_duplicate", w.a]] });
  });

  it.each(HOW.flatMap((how) => (["Alder Trading GmbH", "Cedar Logistik GmbH"] as const).map((vendor) => [how, vendor] as const)))("the supplier, the account and the number were corrected, and the bill comes again for that account (%s, from %s)", async (how, vendor) => {
    // First read under Alder's name and account: the copy asks for that account under its name, or under a third one.
    const w = await corrected(how, { vendor: "Alder Trading GmbH", no: "INV-6001", total: "1,850.00", iban: OTHER }, { vendor: B, iban: SAME, ...RB });
    const again = await w.add(`${bill({ vendor, no: "INV-6001", total: "1,850.00", iban: OTHER })}\nThank you`);
    expect(held(w.db, again)).toEqual({ status: "needs_review", holds: [["possible_duplicate", w.a]], payable: false });
  });

  it.each(["readable", "unopenable"] as const)("another bill of that supplier, of another number and total, is ready (%s)", async (how) => {
    const w = await corrected(how, ORIGINAL, RB);
    expect(held(w.db, await w.add(bill({ vendor: B, no: "INV-6002", total: "240.00" })))).toEqual({ status: "ready", holds: [], payable: true });
  });

  it("what it was first read as is nowhere to be read: another bill waits once, and a person's word on the pair ends it", async () => {
    const w = await corrected("unlogged", ORIGINAL, RB), b = await w.add(bill({ vendor: B, no: "INV-6002", total: "240.00" }));
    expect(apInvoice(w.db, b)!.findings.find((f) => f.code === "possible_duplicate")).toMatchObject({ level: "review", twin_of: w.a, detail: expect.stringMatching(/the invoice number and the total .*cannot be read/) });
    await clearPossibleDuplicate(w.db, w.deps, b, { by: "Max", actor: "human", note: "compared both documents", twins: [w.a] });
    expect(held(w.db, b)).toEqual({ status: "ready", holds: [], payable: true });
  });

  it("only its due date was corrected: nothing it is known by changed, so no other bill waits for it, logged or not", async () => {
    const w = await corrected("unlogged", ORIGINAL, { due_date: "2026-12-01" });
    expect(held(w.db, await w.add(bill({ vendor: B, no: "INV-6002", total: "240.00" })))).toEqual({ status: "ready", holds: [], payable: true });
  });
});

describe("a supplier not on file, one of whose earlier invoices does not open, can still be added", { timeout: 60_000 }, () => {
  /** One earlier invoice of a supplier not on file, damaged; then its next one. */
  async function next(damage: "reading" | "correction", iban = SAME) {
    const db = openDb(":memory:"), deps: InboxDeps = { dir: mkdtempSync(join(tmpdir(), "unread-")), reader: parserOnly, now: () => NOW };
    const docs = new Map<string, Buffer>();
    useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
    marked(db);
    const add = async (text: string) => { const r = await ingestDocument(db, deps, { bytes: await pdfOf(text), filename: "a.pdf", source: "upload" }); if (r.kind !== "invoice") throw new Error(r.kind); return r.invoice.id; };
    const a = await add(bill({ vendor: B, no: "INV-6001", total: "410.00", iban }));
    if (damage === "correction") {
      await correctReading(db, deps, a, { by: "Max", actor: "human", fields: { due_date: "2026-12-01" } });
      db.exec("DROP TRIGGER ap_corrections_no_update");
      db.prepare("UPDATE ap_corrections SET before_json = ? WHERE invoice_id = ?").run(`${LEDGER_SEALED}AAAA`, a);
    } else db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(`${LEDGER_SEALED}AAAA`, a);
    const b = await add(bill({ vendor: B, no: "INV-7001", total: "1,850.00" }));
    /** To the CFO: a person's request and verification, the payee's bank's answer, the proposal as its page shows it. */
    const file = async (lang: "en" | "nl" = "en") => {
      const req = requestPayeeAddForInvoice(db, b, "human", NOW);
      recordPayeeAddVerification(db, req.add_id, { by: "Max", how: "called +49 7121 0000 from our contract of 2024", actor: "human", address: { street: "Textilweg 4", city: "Reutlingen", postcode: "72760" } }, NOW);
      const p = await checkThenProposePayeeAdd(db, Object.assign(new FakePayeeNames(), { confirmAll: true }), req.add_id, "human", NOW);
      const bank = new FakeAirwallex();
      const host = new EngineHost({ db, now: () => NOW, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Join Co", lang }, vault: null, feed: null } as never);
      return host.proposal(p.proposal_id)!;
    };
    return { db, a, b, file };
  }

  it("its reading does not open: the person and the CFO are told the account was not compared, and the request is filed", async () => {
    const w = await next("reading"), inv = apInvoice(w.db, w.b)!;
    expect(inv.status).toBe("needs_vendor");
    expect(inv.findings.find((f) => f.code === "earlier_account_unread")).toMatchObject({ level: "wait", detail: expect.stringMatching(new RegExp(`${w.a}.*cannot be opened now.*could not be compared`)) });
    expect(inv.findings.map((f) => f.code)).not.toContain("bank_details_changed");
    const p = await w.file();
    expect(p).toMatchObject({ kind: "payee_add", status: "PENDING_APPROVAL" });
    expect(p.warnings.join("\n")).toMatch(new RegExp(`${w.a}.*cannot be opened now.*could not be compared`));
    expect(p.other_language!.warnings.join("\n")).toMatch(/niet vergeleken/);
  });

  it("only its correction does not open, and its reading names the same account: nothing untrue is said, and the request is filed", async () => {
    const w = await next("correction"), inv = apInvoice(w.db, w.b)!;
    expect(apInvoice(w.db, w.a)!.unopened).toBe(true);
    expect([inv.status, inv.findings.filter((f) => f.level !== "warn").map((f) => f.code)]).toEqual(["needs_vendor", ["new_supplier"]]);
    const p = await w.file();
    expect(p).toMatchObject({ kind: "payee_add", status: "PENDING_APPROVAL" });
    expect(p.warnings).toHaveLength(1);
  });

  it("only its correction does not open, and its reading names another account: held, as on a readable ledger", async () => {
    const w = await next("correction", OTHER), inv = apInvoice(w.db, w.b)!;
    expect(inv.status).toBe("needs_review");
    expect(inv.findings.find((f) => f.code === "bank_details_changed")).toMatchObject({ level: "review", detail: expect.stringContaining("asked to be paid to another account") });
  });
});
