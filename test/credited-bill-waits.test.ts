// A bill that a credit note names waits until an owner's passkey ends that very reason (30 Dec 2026; src/ap/fraudFacts.ts,
// docs/security/fraud-defense.md "5b"). The refusals first: a person refuses the note, open or accepted, or corrects it, and
// every way that checks the bill again leaves it held; Pay on it declines and nothing is paid. Then the way out: the owner's
// clearance, after which the payment takes a signature and is never paid alone, and which no later check undoes. The
// company here lets Purser pay up to EUR 500 alone, so a bill that is not held would be paid. No network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { fraudFacts } from "../src/ap/fraudFacts.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { correctReading, recheck } from "../src/ap/inbox.js";
import { parseApFallback } from "../src/ap/reading.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { syncLedger } from "../src/ledger/feed.js";
import type { FakeElement } from "./support/fakeDom.js";
import { no, openConsole } from "./support/consoleRun.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, boundProof, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const BILL = EN.replace("1,554.62", "100.00").replace("295.38", "19.00").replace("1,850.00", "119.00");
/** Another bill of that supplier, of this many hundreds before VAT. */
const as = (no: string, hundreds = 1) => BILL.replaceAll("BTX-2026-21", no).replace(" 100.00", ` ${hundreds}00.00`).replace("119.00", `${hundreds * 119}.00`).replace(" 19.00", ` ${hundreds * 19}.00`);
const NOTE = (credits: string, no = "CN-2026-004") => ["Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "CREDIT NOTE", `For invoice ${credits}`, `Credit note number: ${no}`, "Invoice date: 5 November 2026", "Total credit EUR 50.00"].join("\n");

async function engine(sandbox?: { ibanAllowed(iban: string): boolean }) {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const clock = { t: Date.parse("2026-11-12T10:00:00Z") }, now = () => new Date(clock.t += 1000);
  const start = () => { const bank = standInBank(store); return new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now, ...(sandbox ? { sandbox } : {}),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Signs Co", lang: "en" }, vault: null, feed: null, aloneLimit: { currency: "EUR", amount: "500.00" } } as never); };
  const e = { db, now, host: start(),
    async restart() { e.host = start(); await e.host.resume(); },
    upload: async (text: string) => (await e.host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!.id,
    refuse: async (id: string) => expect(await e.host.doNotPay({ person: "u_clerk", invoice_id: id, reason: "not agreed with them" })).toMatchObject({ ok: true }),
    accept: async (id: string) => expect(await e.host.acceptCredit({ person: "u_clerk", invoice_id: id, note: "called the supplier" })).toMatchObject({ ok: true }),
    fix: async (id: string, fields: Parameters<typeof correctReading>[3]["fields"]) => expect(await e.host.correctInvoice({ person: "u_clerk", invoice_id: id, fields })).toMatchObject({ ok: true }),
    clear: (id: string) => e.host.clearInvoiceHold({ person: "u_owner", invoice_id: id, note: "compared it with our order", hold_sha256: holdAsked(apInvoice(db, id)!).hold_sha256 }) };
  await e.host.seed();
  return e;
}
type Engine = Awaited<ReturnType<typeof engine>>;
const holds = (db: DB, id: string) => apInvoice(db, id)!.findings.filter((f) => f.level === "review").map((f) => f.code);
const sent = (db: DB) => (db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;

/** Every way that checks a bill again without a person's word on what holds it. */
const AGAIN: Record<string, (e: Engine, id: string) => Promise<unknown>> = {
  "a second look": (e, id) => recheck(e.db, { now: e.now }, [id]),
  "a purchase order added": (e) => e.host.recordOrder({ person: "u_clerk", do: "add", po_no: "PO-77", vendor: "Bergtex Textil GmbH", currency: "EUR", amount: "900.00" }),
  "a purchase order closed": (e) => e.host.recordOrder({ person: "u_clerk", do: "close", po_no: "PO-77" }),
  "a restart": (e) => e.restart(),
  "a sync of the books": async (e) => syncLedger(e.db, e.now()),
  "a new bill of that supplier": (e) => e.upload(as("BTX-2026-90", 2)),
};
/** The bill waits for that reason, Pay on it declines, and nothing was paid. */
async function waits(e: Engine, id: string, note: string, when: string) {
  expect([when, apInvoice(e.db, id)!.status], when).toEqual([when, "needs_review"]);
  expect(apInvoice(e.db, id)!.findings, when).toContainEqual(expect.objectContaining({ code: "credited_by_note", level: "review", of: note }));
  expect(await e.host.propose(id), when).toMatchObject({ ok: false });
  expect(sent(e.db), when).toBe(0);
}
/** Through every one of them, one after another. */
async function throughAll(e: Engine, id: string, note: string, when: string) {
  await waits(e, id, note, when);
  for (const [how, again] of Object.entries(AGAIN)) { await again(e, id); await waits(e, id, note, `${when}, then ${how}`); }
}
/** The owner ends it: then a signature, never alone, and every later check leaves it so. */
async function endedByOwner(e: Engine, id: string) {
  expect(await e.clear(id)).toMatchObject({ ok: true });
  for (const [how, again] of Object.entries(AGAIN)) {
    if (how.startsWith("a purchase order")) continue;
    await again(e, id);
    expect([how, apInvoice(e.db, id)!.status, holds(e.db, id)]).toEqual([how, "ready", []]);
  }
  const r = await e.host.propose(id);
  expect(r).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code" } });
  expect(r).not.toHaveProperty("alone");
  expect(sent(e.db)).toBe(0);
}

/** The card on the bill's page, as its owner reads it. */
const waysWords = (lang: "en" | "nl", v: unknown): string =>
  openConsole<{ f: (v: unknown, o: unknown) => FakeElement | null }>("{f:waysCard}", () => no(404, "none"), { lang }).f(v, { may: true, owner: true, stopped: false, moved: async () => undefined })!.textContent;

describe("a credit note that named the bill", { timeout: 120_000 }, () => {
  it.each(["open", "accepted"] as const)("refused while it was %s: the bill still waits, on every check, until the owner ends that", async (was) => {
    const e = await engine(), id = await e.upload(BILL), note = await e.upload(NOTE("BTX-2026-21"));
    if (was === "accepted") await e.accept(note);
    await e.refuse(note);
    expect(apInvoice(e.db, note)!.status).toBe("rejected");
    await throughAll(e, id, note, `refused (${was})`);
    // A correction of the bill itself: its own reason beside this one, and this one stays.
    await e.fix(id, { due_date: "2026-12-20" });
    await waits(e, id, note, "the bill corrected");
    await e.fix(id, { invoice_no: "BTX-2026-22" });
    await waits(e, id, note, "its number corrected");
    await e.fix(id, { invoice_no: "BTX-2026-23", subtotal: "101.00", total: "120.00" });
    await throughAll(e, id, note, "its number corrected twice");
    await endedByOwner(e, id);
  });

  it.each([
    ["the bill it credits", { credits_invoice_no: "BTX-2026-99" }],
    ["its supplier", { vendor: "Weber Handel GmbH" }],
    ["its currency", { currency: "USD" }],
    ["its own number", { invoice_no: "BTX-2026-21" }],
    ["its amount", { total: "20.00" }],
  ] as const)("corrected in %s: the same", async (_what, fields) => {
    const e = await engine(), id = await e.upload(BILL), note = await e.upload(NOTE("BTX-2026-21"));
    await e.fix(note, fields);
    await throughAll(e, id, note, "corrected");
    await e.fix(note, { reference: "x-1" });
    await waits(e, id, note, "corrected again");
    await endedByOwner(e, id);
  });

  it("accepted, corrected and then refused, and the bill comes in only after that: held as it arrives", async () => {
    const e = await engine(), note = await e.upload(NOTE("BTX-2026-21"));
    await e.accept(note); await e.fix(note, { credits_invoice_no: "BTX-2026-99" }); await e.refuse(note);
    const id = await e.upload(BILL);
    await throughAll(e, id, note, "refused before the bill came");
    await endedByOwner(e, id);
  });

  it("a document that a person says is a credit note holds the bill it names at once, and keeps holding it", async () => {
    const e = await engine(), id = await e.upload(BILL), paper = await e.upload(as("BTX-2026-55", 4));
    expect(apInvoice(e.db, id)!.status).toBe("ready");
    await e.fix(paper, { credit_note: true, credits_invoice_no: "BTX-2026-21" });
    await waits(e, id, paper, "made a credit note");
    const other = await e.upload(as("BTX-2026-66", 3));
    await e.fix(paper, { credits_invoice_no: "BTX-2026-66" });
    await waits(e, id, paper, "names another now");
    await waits(e, other, paper, "and that one is held at once");
    // It stays a credit note: no correction makes a bill of it again.
    expect(await e.host.correctInvoice({ person: "u_clerk", invoice_id: paper, fields: { credit_note: false } as never })).toMatchObject({ ok: false });
  });

  it("cleared first, and the note refused or corrected after that: the owner's answer stands", async () => {
    for (const then of ["refused", "corrected"] as const) {
      const e = await engine(), id = await e.upload(BILL), note = await e.upload(NOTE("BTX-2026-21"));
      expect(await e.clear(id)).toMatchObject({ ok: true });
      if (then === "refused") await e.refuse(note); else await e.fix(note, { credits_invoice_no: "BTX-2026-99" });
      await recheck(e.db, { now: e.now }, [id]);
      expect([then, apInvoice(e.db, id)!.status]).toEqual([then, "ready"]);
      const r = await e.host.propose(id);
      expect(r).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } }); expect(r).not.toHaveProperty("alone");
      expect(sent(e.db)).toBe(0);
    }
  });

  it("another note after the owner's answer is another reason", async () => {
    const e = await engine(), id = await e.upload(BILL), note = await e.upload(NOTE("BTX-2026-21"));
    await e.refuse(note);
    expect(await e.clear(id)).toMatchObject({ ok: true });
    const second = await e.upload(NOTE("BTX-2026-21", "CN-2026-009").replace("50.00", "69.00"));
    await waits(e, id, second, "a second note");
    await waits(e, id, note, "and the first is asked again with it");
    await e.refuse(second);
    await waits(e, id, second, "the second refused");
  });

  it("in a test company, a note blocked only for its real bank account counts for the bill as it does for the books: accepted and booked, and its bill waits", async () => {
    // The note prints the supplier's account while that is none of the company's test accounts.
    let test = true; const e = await engine({ ibanAllowed: () => test }), id = await e.upload(BILL);
    test = false; const note = await e.upload(`${NOTE("BTX-2026-21")}\nIBAN: DE89 3704 0044 0532 0130 00`); test = true;
    expect(apInvoice(e.db, note)).toMatchObject({ status: "blocked", doc_kind: "credit_note" });
    expect(apInvoice(e.db, note)!.findings.filter((f) => f.level === "block").map((f) => f.code)).toEqual(["sandbox_real_iban"]);
    await e.accept(note);
    await throughAll(e, id, note, "accepted in a test company");
    // The same rule, asked without the note's history: a ledger that has none of it.
    const block = (codes: string[]) => { e.db.prepare("UPDATE ap_invoices SET status = 'blocked', findings_json = ? WHERE id = ?").run(JSON.stringify(codes.map((code) => ({ code, level: "block", detail: "x" }))), note); };
    const facts = (codes: string[]) => { block(codes); return fraudFacts({ prepare: (q: string) => (q.includes("audit_log") ? { all: () => [], get: () => undefined } : e.db.prepare(q)) } as never, parseApFallback(BILL), null, id).credits.map((x) => x.id); };
    expect([facts(["sandbox_real_iban"]), facts(["sandbox_real_iban", "possible_fraud"]), facts(["possible_fraud"])]).toEqual([[note], [], []]);
    block(["sandbox_real_iban"]);
    await e.refuse(note);
    await throughAll(e, id, note, "taken out of the books");
    await endedByOwner(e, id);
  });

  it("does not hold for a note that was blocked from the start, one of another bill, or one the sandbox's reset archived", async () => {
    const e = await engine({ ibanAllowed: () => true }), note = await e.upload(NOTE("BTX-2026-77")), blocked = await e.upload(NOTE("BTX-2026-21"));
    // The second paper has the number of the first: a second copy, blocked as it came in.
    expect(apInvoice(e.db, blocked)!.status).toBe("blocked");
    await e.refuse(blocked);
    expect(holds(e.db, await e.upload(BILL))).toEqual([]);
    expect(await e.host.sandboxReset("u_owner")).toMatchObject({ ok: true, archived: expect.arrayContaining([note]) });
    expect(holds(e.db, await e.upload(as("BTX-2026-77", 2)))).toEqual([]);
  });

  it("the page says what became of the note, when, and who ends the wait, in both languages; the note's own page says that refusing it ends nothing", async () => {
    const e = await engine(), id = await e.upload(BILL), note = await e.upload(NOTE("BTX-2026-21"));
    expect(e.host.invoice(id)).not.toHaveProperty("credited_by");
    expect(e.host.invoice(note)!.credit_note).toMatchObject({ holds: [id] });
    await e.refuse(note);
    expect(e.host.invoice(id)!.credited_by).toEqual([{ id: note, is: "refused", at: expect.stringMatching(/^2026-11-12T/) }]);
    expect(waysWords("en", e.host.invoice(id))).toContain(`Credit note ${note} named this bill and was refused on`);
    expect(waysWords("en", e.host.invoice(id))).toContain("The bill still waits until an owner checks it and carries on with their passkey.");
    expect(waysWords("nl", e.host.invoice(id))).toContain(`Creditnota ${note} noemde deze factuur en is geweigerd op`);
    expect(waysWords("nl", e.host.invoice(id))).toContain("tot een eigenaar hem nakijkt en doorgaat met een passkey");
    const c = await engine(), b = await c.upload(BILL), n = await c.upload(NOTE("BTX-2026-21"));
    await c.fix(n, { credits_invoice_no: "BTX-2026-99" });
    expect(c.host.invoice(b)!.credited_by).toEqual([{ id: n, is: "corrected", at: expect.any(String) }]);
    expect(waysWords("en", c.host.invoice(b))).toContain(`Credit note ${n} named this bill and was corrected on`);
    expect(await c.clear(b)).toMatchObject({ ok: true });
    expect(c.host.invoice(b)).not.toHaveProperty("credited_by");
  });
});

describe("in Purser Cloud", { timeout: 120_000 }, () => {
  const day = (add: number) => new Date(Date.now() + add * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const WHY = "called Bergtex on the number in our contract";
  let c: TestCloud, A: TestTenant, clerk: TestPerson;
  beforeAll(async () => { c = testCloud({ engine: true }); A = await c.tenant("northwind"); clerk = await addPerson(c, "northwind", A.session, "clerk", "Carl Clerk"); }, 120_000);
  afterAll(() => { c.close(); });
  const post = (path: string, body: unknown, key = A.session) => c.req("POST", path, { key, body });
  const upload = async (text: string) => (await post("/v1/engine/documents", { filename: "a.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") })).json.invoice as { id: string; status: string };
  const read = async (id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as { id: string; status: string; credited_by?: unknown }[]).find((x) => x.id === id)!;

  it("the clerk refuses the note without a passkey; only the owner's passkey over that reason ends the wait, and the payment then asks its own signature", async () => {
    const bill = await upload(as("BTX-C-1").replace("2 November 2026", day(-3)).replace("16 November 2026", day(20))), note = await upload(NOTE("BTX-C-1").replace("5 November 2026", day(-1)));
    expect((await post(`/v1/engine/invoices/${note.id}/do-not-pay`, { reason: "never agreed" }, clerk.session)).status).toBe(200);
    expect((await post("/v1/engine/purchase-orders", { po_no: "PO-1", vendor: "Bergtex Textil GmbH", currency: "EUR", amount: "900.00" })).status).toBe(200);
    expect((await post("/v1/engine/purchase-orders/close", { po_no: "PO-1" })).status).toBe(200);
    expect(await read(bill.id)).toMatchObject({ status: "needs_review", credited_by: [{ id: note.id, is: "refused" }] });
    expect((await post(`/v1/engine/invoices/${bill.id}/pay`, {})).status).toBeGreaterThanOrEqual(400);
    // Not the clerk's to end, and not the owner's without the passkey.
    expect((await post("/v1/engine/hold-actions/challenge", { action: "clear_hold", target: bill.id, text: WHY }, clerk.session)).status).toBe(403);
    expect((await post(`/v1/engine/invoices/${bill.id}/hold-cleared`, { note: WHY })).status).toBe(400);
    expect(await read(bill.id)).toMatchObject({ status: "needs_review" });
    const proof = await boundProof(c, A.session, A.ownerPasskey, { action: "clear_hold", target: bill.id, text: WHY });
    expect((await post(`/v1/engine/invoices/${bill.id}/hold-cleared`, { note: WHY, ...proof })).status).toBe(200);
    const paid = await post(`/v1/engine/invoices/${bill.id}/pay`, {});
    expect(paid.json, JSON.stringify(paid.json)).toMatchObject({ proposal: { status: "PENDING_APPROVAL" } });
    expect(paid.json).not.toHaveProperty("alone");
  });
});
