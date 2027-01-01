// What Purser says of a pilot company's own bill while the company holds another one like it (24 Dec 2026;
// src/ap/ownBills.ts, src/ap/checkerCore.ts, cloud/src/ownInvoice.ts). An own bill is blocked for its real account alone,
// so nothing here keeps the company from paying it: "pay" may stand on one of two bills for the same thing, never on both,
// whichever came first and whatever became of the other. The answer is worked out again whenever either changes, and one
// that is not known to hold for the bills of today is not given. Test money, the stand-in bank, made-up accounts.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { codeFindings, type ApStatus, type Finding, type HistoryInvoice, type InvoiceCase } from "../src/ap/checkerCore.js";
import { comparedSha, invoiceCase } from "../src/ap/checks.js";
import { ingestDocument, ingestEmail } from "../src/ap/inbox.js";
import { addPurchaseOrder, closePurchaseOrder, recordReceipt } from "../src/ap/purchaseOrders.js";
import { isOwnBill, ownCheckStands, recheckOwnBills } from "../src/ap/ownBills.js";
import { parseApFallback } from "../src/ap/reading.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { parserOnly } from "../src/engine/host.js";
import { noteCollects } from "../src/policy/debitHold.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { boundProof, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const REAL = "NL02ABNA0123456789", OTHER = "NL71INGB0009876543", VENDOR = "Van Dijk Techniek B.V.";
interface Bill { n: number; day?: string; net?: number; iban?: string; who?: string; credit?: boolean; says?: string }
const eur = (cents: number) => `${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
const bill = ({ n, day = "2 November 2026", net = 40_000, iban = REAL, who = VENDOR, credit = false, says = "" }: Bill): string => {
  const vat = Math.round(net * 0.19);
  const t = EN.replace("DE123456789", "NL123456789B01").replaceAll("BTX-2026-21", `BTX-2026-${n}`).replace("1,554.62", eur(net)).replace("295.38", eur(vat)).replace("1,850.00", eur(net + vat))
    .replace("DE89 3704 0044 0532 0130 00", iban).replaceAll("Bergtex Textil GmbH", who).replace("2 November 2026", day).replace("16 November 2026", "16 January 2027");
  return (credit ? t.replace("INVOICE ", "CREDIT NOTE ") : t) + (says ? `\n${says}` : "");
};

interface View { id: string; status: string; payable: boolean; own?: { say: string; code?: string | null; because?: string }; own_checked?: boolean; debit_hold?: { notice: string; of?: string }; findings: { code: string; twin_of?: string }[] }

describe("through Purser Cloud: two bills for the same thing are never both to pay", () => {
  let c: TestCloud, names = 0;
  const ledgers = new Map<string, DB>();
  beforeAll(() => { c = testCloud({ engine: true, onLedger: (id: string, db: DB) => { ledgers.set(id, db); } }); });
  afterAll(() => c.close());
  const company = async (): Promise<TestTenant> => {
    const t = await c.tenant(`twins-${++names}`, { pilot: true });
    const r = await c.req("POST", "/v1/suppliers/import", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey!), body: { csv: `name,iban,country\n${VENDOR},${REAL},NL\n` } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return t;
  };
  const upload = async (t: TestTenant, b: Bill): Promise<View> => {
    // One minute between two uploads, so which came first is never a matter of its number.
    c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    const r = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(bill(b))).toString("base64") } });
    expect(r.json.invoice, JSON.stringify(r.json)).toBeTruthy();
    return r.json.invoice as View;
  };
  /** The answer on the engine's list, on the read model after a sync, and that the two agree. */
  const said = async (t: TestTenant): Promise<Record<string, string>> => {
    const live = (await c.req("GET", "/v1/engine/invoices", { key: t.session })).json.items as View[];
    await c.req("POST", "/v1/engine/sync", { key: t.session });
    const kept = (await c.req("GET", "/v1/invoices?limit=200", { key: t.session })).json.items as View[];
    const words = (xs: View[]) => Object.fromEntries(xs.map((i) => [i.id, i.own ? [i.own.say, i.own.code ?? i.own.because].filter(Boolean).join(" ") : i.status]).sort());
    expect(words(kept)).toEqual(words(live));
    for (const i of live) expect(i.payable, i.id).toBe(false);
    return words(live);
  };
  const close = (t: TestTenant, id: string) => c.req("POST", `/v1/engine/invoices/${id}/paid-elsewhere`, { key: t.session, body: { how: "own_bank", paid_on: "2026-11-05" } });
  const HELD = "hold possible_duplicate";

  it.each<[string, Bill]>([
    ["the same total under a new number", { n: 58 }],
    ["and dated a day later", { n: 59, day: "3 November 2026" }],
    ["almost the same total", { n: 60, net: 40_002 }],
  ])("%s", async (_what, second) => {
    const t = await company(), a = await upload(t, { n: 21 });
    expect(await said(t)).toEqual({ [a.id]: "pay" });
    const b = await upload(t, second);
    expect(b.findings.find((f) => f.code === "possible_duplicate"), "the upload's own answer").toMatchObject({ twin_of: a.id });
    expect(await said(t)).toEqual({ [a.id]: "pay", [b.id]: HELD });
  }, 60_000);

  it("the read model hears of it with the action itself, before anybody asks for a sync", async () => {
    const t = await company(), a = await upload(t, { n: 21 }), b = await upload(t, { n: 58 });
    const kept = async () => Object.fromEntries(((await c.req("GET", "/v1/invoices?limit=200", { key: t.session })).json.items as View[]).map((i) => [i.id, i.own?.say ?? i.status]));
    expect(await kept()).toEqual({ [a.id]: "pay", [b.id]: "hold" });
    expect((await close(t, b.id)).status).toBe(200);
    expect(await kept()).toEqual({ [a.id]: "hold", [b.id]: "paid_elsewhere" });
  }, 60_000);

  it("the first is closed as paid at the company's own bank: the second is still held; opened again, still", async () => {
    const t = await company(), a = await upload(t, { n: 21 }), b = await upload(t, { n: 58 });
    expect((await close(t, a.id)).status).toBe(200);
    expect(await said(t)).toEqual({ [a.id]: "paid_elsewhere", [b.id]: HELD });
    expect((await c.req("POST", `/v1/engine/invoices/${a.id}/paid-elsewhere/reopen`, { key: t.session, body: { note: "closed by mistake" } })).status).toBe(200);
    expect(await said(t)).toEqual({ [a.id]: "hold opened_again", [b.id]: HELD });
  }, 60_000);

  it("a copy that comes in after the first was closed is held too", async () => {
    const t = await company(), a = await upload(t, { n: 21 });
    expect((await close(t, a.id)).status).toBe(200);
    const b = await upload(t, { n: 58, day: "4 November 2026" });
    expect(await said(t)).toEqual({ [a.id]: "paid_elsewhere", [b.id]: HELD });
  }, 60_000);

  it("the other order: the one that came in later was paid, so the first is not to pay any more", async () => {
    const t = await company(), a = await upload(t, { n: 21 }), b = await upload(t, { n: 58 });
    expect((await close(t, b.id)).status).toBe(200);
    expect(await said(t)).toEqual({ [a.id]: HELD, [b.id]: "paid_elsewhere" });
  }, 60_000);

  it("a credit note between the two frees neither, and is held itself", async () => {
    const t = await company(), a = await upload(t, { n: 21 }), n = await upload(t, { n: 22, credit: true }), b = await upload(t, { n: 58 });
    const now = await said(t);
    expect(now).toMatchObject({ [a.id]: "pay", [b.id]: HELD });
    expect(now[n.id]).not.toBe("pay");
  }, 60_000);

  it("the listed supplier with another account: checked first, and its copy with the listed account does not pass either", async () => {
    const t = await company(), a = await upload(t, { n: 21 }), b = await upload(t, { n: 58, iban: OTHER });
    const now = await said(t);
    expect(now[a.id]).toBe("pay");
    expect(now[b.id]).toMatch(/^hold /);
    // Alone, without a twin: another total, another account.
    const x = await upload(t, { n: 70, net: 90_000, iban: OTHER });
    expect((await said(t))[x.id]).toMatch(/^(hold|check) /);
  }, 60_000);

  it("one of the two is rejected: the other waits for a person too, who may carry on with it", async () => {
    const t = await company(), a = await upload(t, { n: 21 }), b = await upload(t, { n: 58 });
    const no = await c.req("POST", `/v1/engine/invoices/${a.id}/do-not-pay`, { key: t.session, body: { reason: "sent by mistake, the other one is right" } });
    expect(no.status, JSON.stringify(no.json)).toBe(200);
    // A refused bill sent again under another number looks the same (src/ap/fraudChecks.ts): an owner says which it is.
    expect(await said(t)).toEqual({ [a.id]: "rejected", [b.id]: "hold rejected_renumbered" });
    expect((await act(t, "clear_hold", b.id)).status).toBe(200);
    expect(await said(t)).toEqual({ [a.id]: "rejected", [b.id]: "pay" });
  }, 60_000);

  it("bills that are not alike stay to pay, and one company's bill is no twin of another's", async () => {
    const t = await company(), u = await company();
    const a = await upload(t, { n: 21 }), b = await upload(t, { n: 58, net: 73_100 }), other = await upload(u, { n: 58 });
    expect(await said(t)).toEqual({ [a.id]: "pay", [b.id]: "pay" });
    expect(await said(u)).toEqual({ [other.id]: "pay" });
  }, 60_000);

  it("a bill whose last check is not of today's bills says so, and never that it is to pay", async () => {
    const t = await company(), a = await upload(t, { n: 21 });
    expect(await said(t)).toEqual({ [a.id]: "pay" });
    const db = ledgers.get(t.id)!;
    const inv = apInvoice(db, a.id)!;
    db.prepare("UPDATE ap_invoices SET findings_json = ? WHERE id = ?").run(JSON.stringify(inv.findings.map(({ compared: _gone, ...f }) => f)), a.id);
    const live = (await c.req("GET", "/v1/engine/invoices", { key: t.session })).json.items as View[];
    expect(live[0]).toMatchObject({ own_checked: false, own: { say: "hold", code: "not_checked" } });
    // The next action of the engine checks it.
    await c.req("POST", "/v1/engine/sync", { key: t.session });
    expect(await said(t)).toEqual({ [a.id]: "pay" });
    // The hash is the ledger's own: it is in no answer.
    expect(JSON.stringify(live)).not.toContain(inv.findings.find((f) => f.compared)!.compared!);
  }, 60_000);

  // A supplier that takes the money itself: paid by hand as well, the bill is paid twice.
  const TAKES = "Het bedrag wordt automatisch van uw rekening afgeschreven.";
  const DEBIT = "hold direct_debit", NOTE = "they confirmed by phone that they do not collect this one";
  const view = async (t: TestTenant, id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: t.session })).json.items as View[]).find((i) => i.id === id)!;
  const act = async (t: TestTenant, action: "release_debit" | "clear_hold", id: string, other?: string) => {
    const proof = await boundProof(c, t.session, t.ownerPasskey!, { action, target: id, text: NOTE, ...(other ? { other } : {}) });
    return c.req("POST", `/v1/engine/invoices/${id}/${action === "clear_hold" ? "hold-cleared" : "release-debit"}`, { key: t.session, body: { note: NOTE, ...(other ? { other } : {}), ...proof } });
  };

  it.each<[string, Partial<Bill>]>([["the same supplier", {}], ["its name written another way", { who: "Van Dijk Techniek BV" }]])("another print of the bill says the supplier collects it: neither is to pay, until an owner releases that (%s)", async (_what, print) => {
    const t = await company(), a = await upload(t, { n: 21 });
    expect(await said(t)).toEqual({ [a.id]: "pay" });
    const b = await upload(t, { n: 21, says: TAKES, ...print });
    const kept = ((await c.req("GET", "/v1/invoices?limit=200", { key: t.session })).json.items as View[]).find((i) => i.id === a.id)!;
    expect(kept.own, "the read model hears of it with the upload").toMatchObject({ say: "hold", code: "direct_debit" });
    expect(await said(t)).toEqual({ [a.id]: DEBIT, [b.id]: "hold duplicate" });
    expect((await view(t, a.id)).debit_hold).toMatchObject({ of: b.id });
    const out = await act(t, "release_debit", b.id, (await view(t, b.id)).debit_hold!.notice);
    expect(out.status, JSON.stringify(out.json)).toBe(200);
    expect(await said(t)).toEqual({ [a.id]: "pay", [b.id]: "hold duplicate" });
  }, 60_000);

  it("a copy that says so and is marked as not to be paid still holds the other one", async () => {
    const t = await company(), a = await upload(t, { n: 21 }), b = await upload(t, { n: 21, says: TAKES });
    expect((await c.req("POST", `/v1/engine/invoices/${b.id}/do-not-pay`, { key: t.session, body: { reason: "a second print of the same bill" } })).status).toBe(200);
    expect(await said(t)).toEqual({ [a.id]: DEBIT, [b.id]: "rejected" });
  }, 60_000);

  it.each(["mail", "einvoice"] as const)("the notice comes later, with the copy's own %s: held from then on, and again when another comes after the release", async (from) => {
    const t = await company(), a = await upload(t, { n: 21 }), b = await upload(t, { n: 21, says: "Second print." });
    expect(await said(t)).toEqual({ [a.id]: "pay", [b.id]: "hold duplicate" });
    const db = ledgers.get(t.id)!, sha = apInvoice(db, b.id)!.doc_sha256, collects = { from, says: "the amount will be collected by direct debit" };
    expect(noteCollects(db, sha, collects, "first", c.clock.now)).toBe(true);
    expect(await said(t)).toEqual({ [a.id]: DEBIT, [b.id]: "hold duplicate" });
    expect((await act(t, "release_debit", b.id, (await view(t, b.id)).debit_hold!.notice)).status).toBe(200);
    expect(await said(t)).toMatchObject({ [a.id]: "pay" });
    expect(noteCollects(db, sha, collects, "second", c.clock.now)).toBe(true);
    expect(await said(t)).toMatchObject({ [a.id]: DEBIT });
  }, 60_000);

  it("the mail that brings the bill itself again says it: that bill is held", async () => {
    const t = await company(), pdf = Buffer.from(await pdfOf(bill({ n: 21 })));
    c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    const a = (await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "b.pdf", base64: pdf.toString("base64") } })).json.invoice as View;
    expect(await said(t)).toEqual({ [a.id]: "pay" });
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "own-mail-"));
    await ingestEmail(ledgers.get(t.id)!, { dir, reader: parserOnly }, emlWith(pdf, "b.pdf", "The amount will be collected by direct debit from your account."), { sender_auth: "pass" });
    rmSync(dir, { recursive: true, force: true });
    expect(await said(t)).toEqual({ [a.id]: DEBIT });
  }, 60_000);

  it("a month later the same amount: an owner who checked it ends that hold, and only that; the next copy is held again", async () => {
    const t = await company(), a = await upload(t, { n: 21 }), b = await upload(t, { n: 22, day: "2 December 2026" });
    expect(await said(t)).toEqual({ [a.id]: "pay", [b.id]: HELD });
    const asked = await c.req("POST", "/v1/engine/hold-actions/challenge", { key: t.session, body: { action: "clear_hold", target: b.id, text: NOTE } });
    expect(asked.status, JSON.stringify(asked.json)).toBe(200);
    // Purser never pays it, so nothing says that its payment is signed here.
    expect((asked.json.says as { en: string }).en).toContain("Purser never pays this one");
    expect(JSON.stringify(asked.json.says)).not.toMatch(/signature|handtekening/);
    expect((await c.req("POST", `/v1/engine/invoices/${b.id}/hold-cleared`, { key: t.session, body: { note: NOTE } })).status, "without the passkey").toBe(400);
    expect(await said(t)).toEqual({ [a.id]: "pay", [b.id]: HELD });
    const done = await act(t, "clear_hold", b.id);
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(await said(t)).toEqual({ [a.id]: "pay", [b.id]: "pay" });
    const third = await upload(t, { n: 23, day: "3 December 2026" });
    expect(await said(t)).toEqual({ [a.id]: "pay", [b.id]: "pay", [third.id]: HELD });
    // That one turns out to be paid already: what was answered for the first pair says nothing of this one.
    expect((await close(t, third.id)).status).toBe(200);
    expect(await said(t)).toEqual({ [a.id]: HELD, [b.id]: HELD, [third.id]: "paid_elsewhere" });
  }, 60_000);

  it("an owner's look ends no hold of another kind: the account is still set beside the list, and a collection still holds it", async () => {
    const t = await company(), a = await upload(t, { n: 21, iban: OTHER, who: "Bakker Print B.V." }), b = await upload(t, { n: 22, iban: OTHER, who: "Bakker Print B.V.", day: "2 December 2026" });
    expect((await act(t, "clear_hold", b.id)).status).toBe(200);
    expect(await said(t)).toEqual({ [a.id]: "check not_listed", [b.id]: "check not_listed" });
    const u = await company(), x = await upload(u, { n: 21 }), y = await upload(u, { n: 22, day: "2 December 2026" });
    expect((await act(u, "clear_hold", y.id)).status).toBe(200);
    const z = await upload(u, { n: 22, day: "2 December 2026", says: TAKES });
    expect(await said(u)).toEqual({ [x.id]: "pay", [y.id]: DEBIT, [z.id]: "hold duplicate" });
  }, 60_000);
});

// --- the checks themselves, over plain data ---------------------------------------------------------------------------
const KEY = REAL;
const own = (o: Partial<HistoryInvoice> = {}): HistoryInvoice => ({ id: "AP-0001", vendor: VENDOR, invoiceNo: "BTX-2026-21", total: "476.00", currency: "EUR", issueDate: "2026-11-02", receivedAt: "2026-11-03T09:00:00.000Z",
  state: "blocked", ownState: "needs_vendor", accountKey: KEY, blockedAsDuplicate: false, rejectedWhy: null, ...o });
/** This bill, AP-0002, received a day after `own()`; `mine`: whether it is an own bill, blocked for its real account. */
const caseOf = (history: HistoryInvoice[], mine: boolean, b: Partial<Bill> = {}, limit: string | null = null): InvoiceCase => {
  const text = bill({ n: 58, ...b });
  return {
    invoice: { id: "AP-0002", reading: parseApFallback(text), text, receivedAt: "2026-11-04T09:00:00.000Z", accountSha256: null, ...(mine ? { ownAccount: true as const } : {}) },
    company: { name: "Northwind Outdoor (test)" }, policy: { aloneLimit: limit ? { currency: "EUR", amount: limit } : null, cashFloors: {}, payees: { allowed: [], blocked: [] }, currencies: ["EUR"] },
    suppliers: [], history, alreadyInLedger: null, supplierRequest: null, clearedTwins: [], expected: null, today: "2026-11-08",
  };
};
const found = (c: InvoiceCase) => codeFindings(c).map((f) => f.code).filter((x) => x !== "new_supplier").sort();

describe("which of the company's other bills an own bill is compared with", () => {
  const SPLIT = { n: 58, net: 25_000 };
  it("one bill in two parts, each within the limit: said on both, whichever came first", () => {
    expect(found(caseOf([own({ total: "357.00" })], true, SPLIT, "500.00"))).toEqual(["possible_split"]);
    expect(found(caseOf([own({ id: "AP-0003", receivedAt: "2026-11-05T09:00:00.000Z", total: "357.00" })], true, SPLIT, "500.00"))).toEqual(["possible_split"]);
  });
  it("its copy counts in whatever state it stands: new here, held, blocked for a fault of its own, closed, paid", () => {
    const states: [ApStatus, ApStatus | undefined][] = [["blocked", "needs_vendor"], ["blocked", "needs_review"], ["blocked", "ready"], ["blocked", "blocked"], ["blocked", undefined], ["paid_elsewhere", undefined], ["needs_review", undefined], ["needs_vendor", undefined], ["ready", undefined], ["waiting_cfo", undefined], ["paid", undefined]];
    for (const [state, ownState] of states) expect(found(caseOf([own({ state, ...(ownState ? { ownState } : { ownState: undefined as never }) })], true)), `${state} ${ownState}`).toEqual(["possible_duplicate"]);
    expect(found(caseOf([own({ state: "rejected", ownState: undefined as never })], true)), "a person said no to that one, and it comes again under another number").toEqual(["rejected_renumbered"]);
    expect(found(caseOf([own({ blockedAsDuplicate: true, ownState: "blocked", invoiceNo: "BTX-2026-20" })], true)), "itself a refused copy of a third").toEqual(["possible_duplicate"]);
    expect(found(caseOf([own({ creditNote: true })], true)), "a credit note is no copy of a bill").toEqual([]);
    expect(found(caseOf([own({ vendor: "Van Dijk Services" })], true)), "the same account under another name").toEqual(["possible_duplicate"]);
  });
  it("of two that wait on each other the first goes on; a later one that was closed or paid holds it", () => {
    const later = (o: Partial<HistoryInvoice>) => own({ id: "AP-0003", receivedAt: "2026-11-05T09:00:00.000Z", ...o });
    expect(found(caseOf([later({ ownState: "needs_review" })], true)), "the later one waits on this one").toEqual([]);
    for (const state of ["paid_elsewhere", "paid", "ready", "needs_review", "needs_vendor"] as ApStatus[]) expect(found(caseOf([later({ state, ownState: undefined as never })], true)), state).toEqual(["possible_duplicate"]);
  });
  it("a supplier's own way of numbering, its usual amount and its earlier account are read from the bills before this one only", () => {
    const many = (at: string, o: Partial<HistoryInvoice> = {}) => [1, 2, 3, 4, 5, 6].map((n) => own({ id: `AP-01${n}0`, invoiceNo: `VD-${n}`, total: `${20 + n}.00`, issueDate: "2026-06-01", receivedAt: `${at}T0${n}:00:00.000Z`, ...o }));
    expect(found(caseOf(many("2026-06-02"), true))).toEqual(["far_above_usual", "unusual_amount", "unusual_for_supplier"]);
    expect(found(caseOf(many("2026-11-07", { ownState: "needs_review" }), true))).toEqual([]);
    expect(found(caseOf([own({ total: "440.00", accountKey: OTHER })], true))).toEqual(["bank_details_changed"]);
    expect(found(caseOf([own({ id: "AP-0003", receivedAt: "2026-11-05T09:00:00.000Z", total: "440.00", accountKey: OTHER, ownState: "needs_review" })], true))).toEqual([]);
  });
  it("any other invoice is checked as before: a bill blocked for its real account is still a blocked one to it", () => {
    for (const h of [own(), own({ total: "357.00" }), own({ ownState: "ready" }), own({ ownState: undefined as never })]) {
      expect(found(caseOf([h], false, h.total === "357.00" ? SPLIT : {}, "500.00"))).toEqual([]);
    }
    const plain = { ...own(), state: "ready" as const, ownState: undefined as never };
    expect(found(caseOf([plain], false))).toEqual(["possible_duplicate"]);
    expect(found(caseOf([{ ...plain, id: "AP-0003", receivedAt: "2026-11-05T09:00:00.000Z", state: "needs_vendor" }], false)), "a later one that is held holds nothing here").toEqual([]);
  });
});

describe("the check of an own bill stands only for the bills it was made against", () => {
  const now = new Date("2026-11-08T12:00:00Z"), deps = { now: () => now };
  let dir: string, db: DB, k = 0;
  beforeEach(() => { dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "own-twins-")); db = openDb(":memory:"); k = 0; });
  afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const add = async (b: Bill, extra: Finding[] = []) => {
    const at = new Date(now.getTime() + ++k * 1000);
    const out = await ingestDocument(db, { dir, reader: parserOnly, now: () => at, agents: false }, { bytes: await pdfOf(bill(b)), filename: "b.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    setStatus(db, out.invoice.id, "blocked", "system", { findings: [...out.invoice.findings, ...extra, { code: "sandbox_real_iban", level: "block", detail: "a real account" }] }, at);
    return out.invoice.id;
  };
  const stands = (id: string) => ownCheckStands(db, apInvoice(db, id)!, now);
  const codesOf = (id: string) => apInvoice(db, id)!.findings.map((f) => f.code).sort();

  it("not before it was checked as one, not once another bill of the supplier came in, and again after the next check", async () => {
    const a = await add({ n: 21 });
    expect(isOwnBill(apInvoice(db, a)!)).toBe(true);
    expect(stands(a)).toBe(false);
    expect(await recheckOwnBills(db, deps, new Map())).toBe(1);
    expect(stands(a)).toBe(true);
    expect(await recheckOwnBills(db, deps, new Map()), "nothing changed: nothing is done").toBe(0);
    const b = await add({ n: 58 });
    expect([stands(a), stands(b)]).toEqual([false, false]);
    await recheckOwnBills(db, deps, new Map());
    expect([stands(a), stands(b)]).toEqual([true, true]);
    expect(codesOf(a)).toEqual(["new_supplier", "sandbox_real_iban"]);
    expect(codesOf(b)).toEqual(["new_supplier", "possible_duplicate", "sandbox_real_iban"]);
    expect([a, b].map((id) => apInvoice(db, id)!.status)).toEqual(["blocked", "blocked"]);
    // Another supplier's bill has nothing to do with them.
    await add({ n: 90, who: "Bakker Print B.V.", iban: OTHER, net: 12_300 });
    expect([stands(a), stands(b)]).toEqual([true, true]);
  });

  it("what the Checker agent held it for stays: this check asks no model and is never less strict", async () => {
    const held: Finding = { code: "checker_hold", level: "review", detail: "the Checker agent holds it for a person: odd" };
    const a = await add({ n: 21 }, [held]);
    await recheckOwnBills(db, deps, new Map());
    await add({ n: 58 });
    await recheckOwnBills(db, deps, new Map());
    expect(apInvoice(db, a)!.findings.filter((f) => f.code === "checker_hold")).toEqual([held]);
  });

  it("more than one action may do: the last to come in are checked, the others wait and do not stand", async () => {
    const ids = [await add({ n: 21, net: 10_000 }), await add({ n: 22, net: 30_000 }), await add({ n: 23, net: 70_000 })];
    expect(await recheckOwnBills(db, deps, new Map(), 2)).toBe(2);
    expect(ids.map(stands)).toEqual([false, true, true]);
    await recheckOwnBills(db, deps, new Map(), 2);
    expect(ids.map(stands)).toEqual([true, true, true]);
  });

  it("a document that does not open: its check does not stand, it is not tried at every action, and it is once the bills change", async () => {
    const a = await add({ n: 21 });
    await recheckOwnBills(db, deps, new Map());
    const path = (db.prepare("SELECT path FROM ap_documents").get() as { path: string }).path;
    rmSync(path.startsWith("/") ? path : join(dir, path), { force: true });
    await add({ n: 58, net: 73_100 });
    const tried = new Map<string, string>();
    await recheckOwnBills(db, deps, tried);
    expect(stands(a)).toBe(false);
    expect(await recheckOwnBills(db, deps, tried)).toBe(0);
    await add({ n: 59, net: 91_700 });
    expect(await recheckOwnBills(db, deps, tried)).toBeGreaterThan(1);
    expect(stands(a)).toBe(false);
  });

  it("a purchase order recorded, received or closed for its supplier: the check no longer stands, also while the document does not open", async () => {
    const a = await add({ n: 21 });
    await recheckOwnBills(db, deps, new Map());
    expect(stands(a)).toBe(true);
    const path = (db.prepare("SELECT path FROM ap_documents").get() as { path: string }).path, file = path.startsWith("/") ? path : join(dir, path), bytes = readFileSync(file);
    rmSync(file, { force: true });
    addPurchaseOrder(db, { po_no: "PO-901", vendor: "Bakker Print B.V.", currency: "EUR", amount: "10.00", by: "clerk" }, now);
    expect(stands(a), "another supplier's order").toBe(true);
    addPurchaseOrder(db, { po_no: "PO-900", vendor: VENDOR, currency: "EUR", amount: "10.00", by: "clerk" }, now);
    const tried = new Map<string, string>();
    await recheckOwnBills(db, deps, tried);
    expect(stands(a)).toBe(false);
    writeFileSync(file, bytes);
    await recheckOwnBills(db, deps, new Map());
    expect([stands(a), codesOf(a).includes("amount_not_expected")]).toEqual([true, true]);
    recordReceipt(db, { po_no: "PO-900", amount: "5.00", by: "clerk" }, now);
    expect(stands(a), "what is left on the order is another amount").toBe(false);
    await recheckOwnBills(db, deps, new Map());
    closePurchaseOrder(db, { po_no: "PO-900", by: "clerk" }, now);
    expect(stands(a)).toBe(false);
    await recheckOwnBills(db, deps, new Map());
    // It waited for that order: closing it lets nothing go (1 Jan 2027, src/ap/purchaseOrders.ts closedWhileHeld).
    expect([stands(a), codesOf(a).sort()]).toEqual([true, ["new_supplier", "order_closed", "sandbox_real_iban"]]);
  });

  it("the case tells an own bill from any other, and the hash changes with the pair a person cleared", async () => {
    const a = await add({ n: 21 }), b = await add({ n: 58 });
    await recheckOwnBills(db, deps, new Map());
    const inv = apInvoice(db, b)!;
    expect(invoiceCase(db, inv.reading, "", { docSha: inv.doc_sha256, now, selfId: b }).invoice.ownAccount).toBe(true);
    expect(invoiceCase(db, inv.reading, "", { docSha: "x", now }).invoice.ownAccount).toBeUndefined();
    const before = comparedSha(db, inv, now);
    db.prepare("INSERT INTO ap_duplicate_clearances (invoice_id, twin_id, cleared_by, note, cleared_at) VALUES (?, ?, 'x', 'two deliveries', ?)").run(b, a, now.toISOString());
    expect(comparedSha(db, inv, now)).not.toBe(before);
    await recheckOwnBills(db, deps, new Map());
    expect(codesOf(b)).toEqual(["new_supplier", "sandbox_real_iban"]);
  });
});
