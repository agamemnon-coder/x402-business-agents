// A negotiation's agreed invoice that is cut off half way (src/engine/host.ts agreed, src/policy/agreedStart.ts): the engine
// stopped at each point while it is filed, or its PDF not read in time. One bill never leaves two invoices that can be paid.
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { PdfNotRead, usePdfReader } from "../src/ap/pdfText.js";
import { MANUFACTURER } from "../src/config/payees.js";
import { LEDGER_SEALED } from "../src/db/ledgerSeal.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { chaos } from "../src/policy/saga.js";

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-12-01T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });
afterEach(() => { chaos.at = null; usePdfReader(null); vi.setSystemTime(new Date("2026-12-01T09:00:00Z")); });

/** A company with the bill as issued, EUR 1,850.00, and the terms that were agreed on it, EUR 1,813.00. */
async function world() {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha: string, bytes: Uint8Array) => { docs.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p: string) => docs.get(p)! } as never);
  const rail = standInBank({ load: () => null, save: () => undefined });
  const open = () => new EngineHost({ db, reader: parserOnly, rails: { rail, sim: rail }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Test Co", lang: "en" }, vault: null, feed: null, sandbox: { ibanAllowed: () => true } });
  const host = open();
  await host.seed?.();
  const key = host.suppliers().find((x) => x.name === MANUFACTURER.name)!.key;
  const bill = { supplier_key: key, invoice_no: "NC-100", amount: "1850.00", issue_date: "2026-11-28", due_date: "2026-12-28", iban: MANUFACTURER.iban };
  const up = await host.compose(bill);
  if ("refused" in up || !up.invoice) throw new Error(JSON.stringify(up));
  const agreement = JSON.stringify({ pay_by: "2026-12-10", amount: "1813.00" }), sha = createHash("sha256").update(agreement).digest("hex");
  const agree = (h: EngineHost, original = true) => h.agreed({ ...bill, invoice_no: `NC-100-${sha.slice(0, 8)}`, amount: "1813.00", due_date: "2026-12-10" },
    { original_id: original ? up.invoice!.id : null, original_invoice_no: "NC-100", original_amount: "1850.00", agreement_sha256: sha, agreement, turns: 2 });
  return { db, host, open, id: up.invoice.id, agree };
}
const bills = (db: DB) => db.prepare("SELECT id, invoice_no, total, status, proposal_id FROM ap_invoices WHERE invoice_no LIKE 'NC-100%' OR vendor = '' ORDER BY id").all() as { id: string; invoice_no: string; total: string; status: string; proposal_id: string | null }[];
const payments = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind LIKE '%payment' AND status NOT IN ('SUPERSEDED', 'REJECTED', 'EXPIRED') AND json_extract(terms_json, '$.invoice_no') LIKE 'NC-100%'").get() as { n: number }).n;
/** Each of the bill's invoices asked for a payment, as a person's own Pay; how many payments there are then. */
async function paidOrFiled(h: EngineHost, db: DB, order: 1 | -1 = 1): Promise<number> {
  for (const b of bills(db).sort((x, y) => order * x.id.localeCompare(y.id))) await h.propose(b.id);
  return payments(db);
}
async function cutOff(w: Awaited<ReturnType<typeof world>>, point: string, original = true): Promise<EngineHost> {
  let reached = false;
  chaos.at = (p) => (p === point ? (reached = true, new Promise<void>(() => undefined)) : undefined);
  void w.agree(w.host, original);
  await vi.waitFor(() => expect(reached).toBe(true));
  chaos.at = null;
  return w.open();
}
const POINTS = ["ap.ingest:filed", "ap.ingest:stored", "ap.book:coded", "ap.book:booked"];

describe("a negotiation's agreed invoice cut off while it is filed", { timeout: 60_000 }, () => {
  it.each(POINTS)("a crash at %s: one of the two can be paid, not both, whichever is asked first", async (point) => {
    for (const order of [1, -1] as const) {
      const w = await world(), h = await cutOff(w, point);
      expect(await paidOrFiled(h, w.db, order)).toBe(1);
    }
  });
  it("a crash once it is ready to pay: the next payment action finishes it, and the bill as issued is closed", async () => {
    const w = await world(), h = await cutOff(w, "ap.book:booked");
    const agreed = bills(w.db).find((b) => b.total === "1813.00")!;
    expect((await h.propose(w.id)).ok).toBe(false);
    expect(await h.propose(agreed.id)).toMatchObject({ ok: true });
    expect(bills(w.db).map((b) => b.status)).toEqual(["rejected", "waiting_cfo"]);
    expect((w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.negotiated'").get() as { n: number }).n).toBe(1);
  });
  it("in a batch too: never both in one signature", async () => {
    const w = await world(), h = await cutOff(w, "ap.book:booked");
    await h.proposeBatch(bills(w.db).map((b) => b.id));
    expect(payments(w.db)).toBeLessThanOrEqual(1);
    expect(bills(w.db).filter((b) => b.status !== "rejected").map((b) => b.total)).toEqual(["1813.00"]);
  });
  it("its PDF not read in time: taken back, and never read into a second invoice later", async () => {
    const w = await world();
    usePdfReader(async () => { throw new PdfNotRead("not read", false); });
    expect((await w.agree(w.host) as { ok?: boolean }).ok).toBe(false);
    usePdfReader(null);
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    await w.host.readAgain();
    expect(await paidOrFiled(w.host, w.db)).toBe(1);
    expect(bills(w.db).filter((b) => b.status !== "rejected").map((b) => b.id)).toEqual([w.id]);
  });
  it("read or corrected as another supplier's since the crash: taken back, the bill as issued stands", async () => {
    const w = await world(), h = await cutOff(w, "ap.book:booked");
    const agreed = bills(w.db).find((b) => b.total === "1813.00")!;
    w.db.prepare("UPDATE ap_invoices SET vendor = 'Bergtex Textil G.m.b.H.' WHERE id = ?").run(agreed.id);
    expect((await h.propose(agreed.id)).ok).toBe(false);
    expect(await h.propose(w.id)).toMatchObject({ ok: true });
  });
  it("the bill as issued signed since the crash: that payment stands, the agreed invoice is taken back", async () => {
    const w = await world(), p = await w.host.propose(w.id);
    if (!p.ok) throw new Error(p.reason);
    const h = await cutOff(w, "ap.book:booked"), agreed = bills(w.db).find((b) => b.total === "1813.00")!;
    w.db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(p.proposal.id);
    expect((await h.propose(agreed.id)).ok).toBe(false);
    expect(bills(w.db).map((b) => b.status)).toEqual(["waiting_cfo", "rejected"]);
  });
  it("found paid after a crash is not taken back, and the bill as issued stays closed to payment", async () => {
    const w = await world(), h = await cutOff(w, "ap.book:booked"), agreed = bills(w.db).find((b) => b.total === "1813.00")!;
    w.db.prepare("UPDATE ap_invoices SET status = 'paid' WHERE id = ?").run(agreed.id);
    expect((await h.propose(w.id)).ok).toBe(false);
    expect(bills(w.db).find((b) => b.id === agreed.id)!.status).toBe("paid");
  });
  it("the agreed invoice does not open after a crash: neither of the two is paid, and the company's other bills are", async () => {
    const w = await world(), h = await cutOff(w, "ap.book:booked"), agreed = bills(w.db).find((b) => b.total === "1813.00")!;
    const key = h.suppliers().find((x) => x.name === MANUFACTURER.name)!.key;
    const other = await h.compose({ supplier_key: key, invoice_no: "BTX-7001", amount: "240.00", issue_date: "2026-11-30", due_date: "2026-12-30", iban: MANUFACTURER.iban });
    if ("refused" in other || !other.invoice) throw new Error(JSON.stringify(other));
    const read = (w.db.prepare("SELECT reading_json AS j FROM ap_invoices WHERE id = ?").get(agreed.id) as { j: string }).j;
    w.db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(`${LEDGER_SEALED}broken`, agreed.id);
    expect(await h.propose(other.invoice.id)).toMatchObject({ ok: true });
    expect(await paidOrFiled(h, w.db)).toBe(0);
    expect(bills(w.db).map((b) => b.status)).toEqual(["ready", "ready"]);
    // Back, it is finished as ever: one of the two, once.
    w.db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(read, agreed.id);
    expect(await paidOrFiled(h, w.db)).toBe(1);
  });
  it("without an original in the inbox: recorded by the next payment action, with the negotiation in its terms", async () => {
    const w = await world();
    w.db.prepare("UPDATE ap_invoices SET status = 'rejected' WHERE id = ?").run(w.id);
    const h = await cutOff(w, "ap.book:booked", false), agreed = bills(w.db).find((b) => b.total === "1813.00")!, p = await h.propose(agreed.id);
    if (!p.ok) throw new Error(p.reason);
    expect((w.db.prepare("SELECT json_extract(terms_json, '$.negotiation.original_invoice_no') AS n FROM proposals WHERE proposal_id = ?").get(p.proposal.id) as { n: string }).n).toBe("NC-100");
  });
  it("not cut off: filed and recorded as before, and nothing is left open", async () => {
    const w = await world();
    expect(await w.agree(w.host)).toMatchObject({ ok: true, superseded: { id: w.id } });
    expect(await paidOrFiled(w.host, w.db)).toBe(1);
  });
});
