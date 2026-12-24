// An accepted early-payment offer that is cut off half way (src/engine/host.ts earlyPaymentAgreed, src/policy/earlyOffer.ts):
// the engine stopped at each point while the agreed invoice is filed, or its bank not answering. One bill never leaves two
// invoices that can be paid, a paid one is never taken back, and what was agreed is never paid without the CFO's signature.
import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { PdfNotRead, usePdfReader } from "../src/ap/pdfText.js";
import { readPdfInline } from "../src/ap/pdfTextInline.js";
import { MANUFACTURER } from "../src/config/payees.js";
import { openDb, type DB } from "../src/db/open.js";
import { sandboxPdf } from "../src/engine/sandboxDocs.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { aloneLimitInForce, setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit } from "../src/policy/approvals.js";
import { chaos } from "../src/policy/saga.js";
import type { SandboxInvoice } from "../src/sandbox/generator.js";

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-12-01T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
afterEach(() => { chaos.at = null; usePdfReader(null); vi.setSystemTime(new Date("2026-12-01T09:00:00Z")); });

const OFFER = { offer_id: "off_1", percent_bps: 200, pay_by: "2026-12-05" };
const doc = (cents: number): SandboxInvoice => ({
  key: "crash", scenario: "submitted", fraud: false, supplier: { name: MANUFACTURER.name, street: "Textilweg 4", city: "72760 Reutlingen", country: "DE", vatId: "not given", iban: MANUFACTURER.iban, bic: MANUFACTURER.bic, lang: "en" },
  doc: "invoice", invoiceNo: "CR-100", issueDate: "2026-11-28", dueDate: "2026-12-28", currency: "EUR", lines: [{ description: "Linen fabric", qty: 1, unitCents: cents }], vat: { case: "intra_eu", pct: 0 }, printedTotalCents: null, note: null, email: null, expect: { held: false, why: "" },
});

/** A company with a limit to pay alone of EUR 500.00 and one invoice, below it unless told otherwise. */
async function world(cents = 20_000) {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha: string, bytes: Uint8Array) => { docs.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p: string) => docs.get(p)! } as never);
  const bank = standInBank({ load: () => null, save: () => undefined });
  let down = false;
  const rail = new Proxy(bank, { get: (b, k) => (k === "balances" && down ? async () => { throw new Error("the bank does not answer"); } : Reflect.get(b, k, b) as unknown) });
  /** The engine opened (again) on the same ledger, as after a restart. */
  const open = () => new EngineHost({ db, reader: parserOnly, rails: { rail, sim: rail }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Test Co", lang: "en" }, vault: null, feed: null, sandbox: { ibanAllowed: () => true } });
  const host = open();
  await host.seed?.();
  setSystemDefaultAloneLimit(db, "500.00");
  const up = await host.upload({ bytes: await sandboxPdf(doc(cents), "Test Co"), filename: "cr-100.pdf", mime: "application/pdf" });
  const amount = ((cents - Math.floor(cents * 0.02)) / 100).toFixed(2);
  return { db, host, open, id: up.invoice!.id, amount, bankDown: (x: boolean) => { down = x; } };
}
/** The sandbox's own watermark text is a warning that sends every invoice to the CFO: taken away, so only the rule under test can. */
const unwarned = (db: DB) => db.prepare("UPDATE ap_invoices SET findings_json = '[]' WHERE invoice_no LIKE 'CR-100%'").run();
const bills = (db: DB) => db.prepare("SELECT id, invoice_no, total, status, proposal_id FROM ap_invoices WHERE invoice_no LIKE 'CR-100%' ORDER BY id").all() as { id: string; invoice_no: string; total: string; status: string; proposal_id: string | null }[];
/** How many of the bill's invoices the engine lets through to a payment: each is asked for one, as a person's own Pay. */
async function paidOrFiled(h: EngineHost, db: DB): Promise<number> {
  for (const b of bills(db)) await h.propose(b.id);
  return (db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind LIKE '%payment' AND status NOT IN ('SUPERSEDED', 'REJECTED', 'EXPIRED') AND json_extract(terms_json, '$.invoice_no') LIKE 'CR-100%'").get() as { n: number }).n;
}

const POINTS = ["ap.ingest:filed", "ap.ingest:stored", "ap.book:coded", "ap.book:booked"];
describe("an accepted offer cut off while its invoice is filed", { timeout: 60_000 }, () => {
  it.each(POINTS)("a crash at %s: one of the two can be paid, not both, without anyone pressing Accept again", async (point) => {
    const w = await world();
    let reached = false;
    chaos.at = (p) => (p === point ? (reached = true, new Promise<void>(() => undefined)) : undefined);
    void w.host.earlyPaymentAgreed(w.id, OFFER, w.amount);
    await vi.waitFor(() => expect(reached).toBe(true));
    chaos.at = null;
    expect(await paidOrFiled(w.open(), w.db)).toBe(1);
  });
  it.each(POINTS)("a crash at %s, and Accept again: the agreed invoice alone is left, also when its day has passed since", async (point) => {
    for (const late of [false, true]) {
      const w = await world();
      let reached = false;
      chaos.at = (p) => (p === point ? (reached = true, new Promise<void>(() => undefined)) : undefined);
      void w.host.earlyPaymentAgreed(w.id, OFFER, w.amount);
      await vi.waitFor(() => expect(reached).toBe(true));
      chaos.at = null;
      if (late) vi.setSystemTime(new Date("2026-12-07T09:00:00Z"));
      const r = await w.open().earlyPaymentAgreed(w.id, OFFER, w.amount);
      const open = bills(w.db).filter((b) => b.status !== "rejected");
      expect(open).toHaveLength(1);
      // Filed before the crash, it is finished whatever the day; not filed yet, a passed day leaves the bill as issued.
      if (r.ok) expect(open[0]!.total).toBe(w.amount); else { expect(late).toBe(true); expect(open[0]!.id).toBe(w.id); }
      vi.setSystemTime(new Date("2026-12-01T09:00:00Z"));
    }
  });
  it("its bank not answering, or a step that throws: one can be paid, and nothing says otherwise", async () => {
    for (const how of ["bank", ...POINTS]) {
      const w = await world();
      if (how === "bank") w.bankDown(true); else chaos.at = (p) => { if (p === how) throw new Error("stopped"); };
      const r = await w.host.earlyPaymentAgreed(w.id, OFFER, w.amount).catch((e: Error) => ({ ok: false as const, reason: e.message }));
      chaos.at = null; w.bankDown(false);
      const open = bills(w.db).filter((b) => b.status !== "rejected");
      expect(open, how).toHaveLength(1);
      expect(open[0]!.total, how).toBe(r.ok ? w.amount : "200.00");
      expect(await paidOrFiled(w.open(), w.db), how).toBe(1);
    }
  });
});

describe("the agreed document, read late or otherwise than it was made", { timeout: 60_000 }, () => {
  /** The bill as issued still reads; the one Purser made does not get its turn. */
  const busy = () => { let reads = 0; usePdfReader(async (...a) => { if (reads++ === 0) return readPdfInline(...a); throw new PdfNotRead("other PDFs were being read for 30 s; this one was not read", false); }); };
  /** The row the agreed document made, whatever was read from it: the newest. */
  const agreedRow = (db: DB, original: string) => db.prepare("SELECT id, status, doc_kind FROM ap_invoices WHERE id <> ? ORDER BY id DESC LIMIT 1").get(original) as { id: string; status: string; doc_kind: string };
  const onlyOriginal = async (w: Awaited<ReturnType<typeof world>>) => {
    unwarned(w.db);
    expect((await w.host.propose(agreedRow(w.db, w.id).id)).ok).toBe(false);
    expect(await w.host.propose(w.id)).toMatchObject({ ok: true });
  };
  it("not read when it was accepted: taken back, and never read into a second invoice by the alarm or a person", async () => {
    const w = await world();
    busy();
    expect((await w.host.earlyPaymentAgreed(w.id, OFFER, w.amount)).ok).toBe(false);
    usePdfReader(null);
    expect(agreedRow(w.db, w.id).status).toBe("rejected");
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    await w.host.readAgain();
    expect((await w.host.readInvoiceAgain({ invoice_id: agreedRow(w.db, w.id).id, person: "A Person" })).ok).toBe(false);
    expect(agreedRow(w.db, w.id).status).toBe("rejected");
    await onlyOriginal(w);
  });
  it("its supplier or its number read or corrected otherwise, before or after a crash: taken back, the bill as issued stands", async () => {
    for (const change of ["vendor = 'Bergtex Textil G.m.b.H.'", "invoice_no = 'CR-100 X'", "vendor = '', invoice_no = ''"]) {
      const w = await world();
      let reached = false;
      chaos.at = (p) => (p === "ap.ingest:stored" ? (reached = true, new Promise<void>(() => undefined)) : undefined);
      void w.host.earlyPaymentAgreed(w.id, OFFER, w.amount);
      await vi.waitFor(() => expect(reached).toBe(true));
      chaos.at = null;
      const id = agreedRow(w.db, w.id).id, h = w.open();
      w.db.prepare(`UPDATE ap_invoices SET ${change} WHERE id = ?`).run(id);
      w.db.prepare("UPDATE ap_invoices SET findings_json = '[]'").run();
      expect((await h.propose(id)).ok, change).toBe(false);
      expect(await h.propose(w.id), change).toMatchObject({ ok: true });
      expect(agreedRow(w.db, w.id).status, change).toBe("rejected");
    }
  });
  it("is payable only as the invoice that took the original's place, whatever row it makes later", async () => {
    const w = await world();
    busy();
    await w.host.earlyPaymentAgreed(w.id, OFFER, w.amount);
    usePdfReader(null);
    // As if something else had made it ready since: the document itself is not payable.
    w.db.prepare("UPDATE ap_invoices SET status = 'ready', doc_kind = 'invoice', vendor = ?, invoice_no = 'CR-100-late', total = ?, currency = 'EUR' WHERE id = ?").run(MANUFACTURER.name, w.amount, agreedRow(w.db, w.id).id);
    expect(await w.host.propose(agreedRow(w.db, w.id).id)).toMatchObject({ ok: false, reason: expect.stringMatching(/early-payment/) as string });
  });
  it("a payment of the bill as issued signed while the offer was half accepted: that one stands, the agreed one is taken back", async () => {
    const w = await world(130_000), p = await w.host.propose(w.id);
    if (!p.ok) throw new Error(p.reason);
    let reached = false;
    chaos.at = (x) => (x === "ap.ingest:stored" ? (reached = true, new Promise<void>(() => undefined)) : undefined);
    void w.host.earlyPaymentAgreed(w.id, OFFER, w.amount);
    await vi.waitFor(() => expect(reached).toBe(true));
    chaos.at = null;
    w.db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(p.proposal.id);
    const h = w.open();
    expect((await h.earlyPaymentAgreed(w.id, OFFER, w.amount)).ok).toBe(false);
    expect(agreedRow(w.db, w.id).status).toBe("rejected");
    expect((await h.propose(agreedRow(w.db, w.id).id)).ok).toBe(false);
    expect((w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.proposal.id) as { status: string }).status).toBe("APPROVED");
  });
});

describe("what was agreed", { timeout: 60_000 }, () => {
  it("is never paid alone, whoever presses Pay and however often: within the limit, and after its first proposal lapsed", async () => {
    const w = await world();
    expect(aloneLimitInForce(w.db)).not.toBeNull();
    const r = await w.host.earlyPaymentAgreed(w.id, OFFER, w.amount);
    if (!r.ok) throw new Error(r.reason);
    unwarned(w.db);
    const p = await w.host.propose(r.invoice.id);
    if (!p.ok) throw new Error(p.reason);
    expect(p).not.toHaveProperty("alone");
    expect(p.proposal.status).toBe("PENDING_APPROVAL");
    // The gate itself, whoever asks it.
    expect(approveWithinLimit(w.db, { proposalId: p.proposal.id, limit: { currency: "EUR", amount: "500.00" }, rule: "test", agent: "payer" })).toMatchObject({ ok: false, reason: expect.stringMatching(/early payment/) as string });
    vi.setSystemTime(new Date("2026-12-04T09:00:00Z"));
    await w.host.sync();
    unwarned(w.db);
    const again = await w.host.propose(r.invoice.id);
    expect(again, JSON.stringify(again)).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } });
    expect(again).not.toHaveProperty("alone");
    expect((w.db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE status IN ('APPROVED', 'EXECUTED', 'EXECUTING')").get() as { n: number }).n).toBe(0);
  });
  it("an ordinary invoice within the limit still is", async () => {
    const w = await world();
    unwarned(w.db);
    const p = await w.host.propose(w.id);
    expect(p, JSON.stringify((p as { alone_declined?: unknown }).alone_declined)).toHaveProperty("alone");
  });
  it("accepted again answers with the same invoice, also once it is paid, and takes nothing back", async () => {
    const w = await world(130_000);
    const r = await w.host.earlyPaymentAgreed(w.id, OFFER, w.amount);
    if (!r.ok) throw new Error(r.reason);
    for (const status of ["waiting_cfo", "paid"]) {
      w.db.prepare("UPDATE ap_invoices SET status = ? WHERE id = ?").run(status, r.invoice.id);
      expect(await w.host.earlyPaymentAgreed(w.id, OFFER, w.amount)).toMatchObject({ ok: true, invoice: { id: r.invoice.id, status } });
      expect(bills(w.db).map((b) => b.status).sort()).toEqual(["rejected", status].sort());
    }
    expect((await w.host.earlyPaymentAgreed(w.id, OFFER, "1.00")).ok).toBe(false);
  });
  it("found paid or signed after a crash is not taken back, and the bill as issued stays closed to payment", async () => {
    for (const status of ["paid", "waiting_cfo"]) {
      const w = await world(130_000);
      let reached = false;
      chaos.at = (p) => (p === "ap.ingest:stored" ? (reached = true, new Promise<void>(() => undefined)) : undefined);
      void w.host.earlyPaymentAgreed(w.id, OFFER, w.amount);
      await vi.waitFor(() => expect(reached).toBe(true));
      chaos.at = null;
      const agreed = bills(w.db).find((b) => b.total === w.amount)!;
      if (status === "waiting_cfo") w.db.prepare(`INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('P-7777', 'invoice_payment', '{}', '${"a".repeat(64)}', 'treasury', 'APPROVED', '2027-01-01T00:00:00Z', '2026-12-01T09:00:00Z')`).run();
      w.db.prepare("UPDATE ap_invoices SET status = ?, proposal_id = ? WHERE id = ?").run(status, status === "paid" ? null : "P-7777", agreed.id);
      const h = w.open();
      expect((await h.earlyPaymentAgreed(w.id, OFFER, w.amount)).ok).toBe(false);
      expect(bills(w.db).find((b) => b.id === agreed.id)!.status).toBe(status);
      expect((await h.propose(w.id)).ok).toBe(false);
    }
  });
  it("saving too little to tell it from a copy of the same bill is not offered to accept", async () => {
    const w = await world(4_000);
    const r = await w.host.earlyPayment(w.id, { ...OFFER, percent_bps: 100 });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/too small/) as string });
  });
});
