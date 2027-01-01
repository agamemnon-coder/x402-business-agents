// A bill that a credit note names waits until an owner's passkey ends that very reason (30 Dec 2026; src/ap/fraudFacts.ts,
// docs/security/fraud-defense.md "5b"). The refusals first: a person refuses the note, open or accepted, or corrects it, and
// every way that checks the bill again leaves it held; Pay on it declines and nothing is paid. Then the way out: the owner's
// clearance, after which the payment takes a signature and is never paid alone, and which no later check undoes. The
// company here lets Purser pay up to EUR 500 alone, so a bill that is not held would be paid. No network.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { CREDIT_NAMED, creditFindings, creditNamed, fraudFacts } from "../src/ap/fraudFacts.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { autopilotPass, type AutopilotDeps } from "../src/ap/autopilot.js";
import { correctReading, recheck } from "../src/ap/inbox.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import { parseApFallback } from "../src/ap/reading.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { syncLedger } from "../src/ledger/feed.js";
import { approveWithinLimit, beginExecution, cancelApproved, closeAsStale } from "../src/policy/approvals.js";
import { signerStopped } from "../src/policy/signedApproval.js";
import type { FakeElement } from "./support/fakeDom.js";
import { no, openConsole } from "./support/consoleRun.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";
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
  let rail: ReturnType<typeof standInBank>;
  const start = () => { const bank = rail = standInBank(store); return new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now, ...(sandbox ? { sandbox } : {}),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Signs Co", lang: "en" }, vault: null, feed: null, aloneLimit: { currency: "EUR", amount: "500.00" } } as never); };
  const e = { db, now, clock, host: start(),
    /** A request for its payment that waits for the CFO, as one an agent outside asks for: never paid alone. */
    file: async (id: string) => { const out = await payApInvoice(db, rail, id, now(), undefined, { on: false, neverAlone: true }); if (out.kind !== "proposed") throw new Error(out.reason); return out.proposal.proposal_id; },
    pay: (id: string) => payApInvoice(db, rail, id, now(), undefined, { on: false }),
    pass: (o: Partial<AutopilotDeps> = {}) => autopilotPass(db, { inbox: { dir: "unused", reader: parserOnly, now, agents: false }, folders: [], rail, execute: async (_db, p) => { throw new Error(`${p} was to be paid`); }, now, owner: { id: "a", pid: 1, host: "h" }, alive: () => true, ...o }),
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
/** One more row like this one, with a document and fields of its own and nothing in the audit log: what no upload can make at will. */
function rowLike(db: DB, id: string, over: Record<string, string | null>): void {
  const copy = (table: string, key: string, of: string, own: Record<string, string | null>) => {
    const all = (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name);
    db.prepare(`INSERT INTO ${table} (${all.join(", ")}) SELECT ${all.map((c) => (c in own ? "?" : c)).join(", ")} FROM ${table} WHERE ${key} = ?`).run(...all.filter((c) => c in own).map((c) => own[c]!), of);
  };
  const sha = createHash("sha256").update(over.id!).digest("hex"), { doc_sha256 } = db.prepare("SELECT doc_sha256 FROM ap_invoices WHERE id = ?").get(id) as { doc_sha256: string };
  copy("ap_documents", "sha256", doc_sha256, { sha256: sha });
  copy("ap_invoices", "id", id, { ...over, doc_sha256: sha });
}
/** How often the bills a credit note may name were read since. */
function readsOf(db: DB): () => number {
  let n = 0; const prepare = db.prepare.bind(db);
  (db as { prepare: typeof prepare }).prepare = ((sql: string) => { if (sql.includes(CREDIT_NAMED)) n++; return prepare(sql); }) as typeof prepare;
  return () => n;
}
const SUSPECT = { code: "possible_fraud", level: "block", detail: "x" };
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
  await endedByOwnerAlready(e, id);
}
async function endedByOwnerAlready(e: Engine, id: string) {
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

  it.each(["the note first", "the bill first"])("a note blocked only for its number holds the bill it names, when the paper with that number names another (%s)", async (order) => {
    const e = await engine(), first = await e.upload(NOTE("BTX-2026-77")), early = order === "the bill first" ? await e.upload(BILL) : null, second = await e.upload(NOTE("BTX-2026-21"));
    expect(apInvoice(e.db, second)).toMatchObject({ status: "blocked", findings: expect.arrayContaining([expect.objectContaining({ code: "duplicate", level: "block", of: first })]) });
    const id = early ?? await e.upload(BILL);
    await throughAll(e, id, second, "blocked for its number");
    await e.refuse(second);
    await throughAll(e, id, second, "and refused");
    await endedByOwner(e, id);
  });

  it("a second copy of a note changes nothing: one reason, answered once", async () => {
    const e = await engine(), id = await e.upload(BILL), note = await e.upload(NOTE("BTX-2026-21")), copy = await e.upload(`${NOTE("BTX-2026-21")}\nCopy for your records`);
    expect(apInvoice(e.db, copy)!.status).toBe("blocked");
    await recheck(e.db, { now: e.now }, [id]);
    expect(apInvoice(e.db, id)!.findings.filter((f) => f.code === "credited_by_note").map((f) => f.of)).toEqual([note]);
    expect(await e.clear(id)).toMatchObject({ ok: true });
    await e.refuse(copy); await recheck(e.db, { now: e.now }, [id]);
    expect(apInvoice(e.db, id)!.status).toBe("ready");
  });

  /** The same note with a net amount and VAT that are not its total: read badly, or written wrong. */
  const wrong = (text: string) => text.replace("Total credit", "Subtotal EUR 10.00\nVAT 19% EUR 1.90\nTotal credit");
  const blocks = (e: Engine, id: string) => apInvoice(e.db, id)!.findings.filter((f) => f.level === "block").map((f) => f.code).sort();

  it.each(["alone", "and then sent again in order", "and then sent again, wrong once more"])("a note whose amounts do not add up, %s: the bill waits, and is not paid", async (then) => {
    const e = await engine(), first = await e.upload(wrong(NOTE("BTX-2026-21")));
    expect([apInvoice(e.db, first)!.status, blocks(e, first)]).toEqual(["blocked", ["sum_mismatch"]]);
    const again = then === "alone" ? null : await e.upload(then.endsWith("order") ? NOTE("BTX-2026-21") : `${wrong(NOTE("BTX-2026-21"))}\nSent again`);
    if (again) expect(blocks(e, again)).toContain("duplicate");
    const id = await e.upload(BILL);
    // One reason, however often it was sent.
    expect(apInvoice(e.db, id)!.findings.filter((f) => f.code === "credited_by_note").map((f) => f.of)).toEqual([first]);
    await expect(e.pay(id)).rejects.toThrow();
    expect([apInvoice(e.db, id)!.status, sent(e.db)]).toEqual(["needs_review", 0]);
    await e.refuse(first); if (again) await e.refuse(again);
    await recheck(e.db, { now: e.now }, [id]);
    expect([apInvoice(e.db, id)!.status, [...new Set(holds(e.db, id))], sent(e.db)]).toEqual(["needs_review", ["credited_by_note"], 0]);
    await endedByOwner(e, id);
  });

  it("past AP-9999 a second copy still adds no reason of its own", async () => {
    const e = await engine(), first = await e.upload(NOTE("BTX-2026-77", "CN-2026-001"));
    rowLike(e.db, first, { id: "AP-9999", invoice_no: "CN-2026-004", credits_no: "BTX-2026-21", status: "blocked", findings_json: JSON.stringify([{ code: "sum_mismatch", level: "block", detail: "x" }]) });
    rowLike(e.db, first, { id: "AP-10000", invoice_no: "CN-2026-004", credits_no: "BTX-2026-21", status: "blocked", findings_json: JSON.stringify([{ code: "duplicate", level: "block", of: "AP-9999", detail: "x" }]) });
    rowLike(e.db, first, { id: "AP-20000", doc_kind: "invoice", invoice_no: "BTX-2026-21", credits_no: null, status: "ready", findings_json: "[]" });
    expect(creditFindings(e.db, "AP-20000").map((f) => f.of)).toEqual(["AP-9999"]);
  });

  it("a note that has the number of one that does not count is no copy of it: it counts itself", async () => {
    const e = await engine(), another = await e.upload(NOTE("BTX-2026-77", "CN-2026-001"));
    // The first is one that never counted: a suspected fraud.
    rowLike(e.db, another, { id: "AP-0000", invoice_no: "CN-2026-004", credits_no: "BTX-2026-21", status: "blocked", findings_json: JSON.stringify([SUSPECT]) });
    const again = await e.upload(NOTE("BTX-2026-21"));
    expect(apInvoice(e.db, again)).toMatchObject({ status: "blocked", findings: expect.arrayContaining([expect.objectContaining({ code: "duplicate", of: "AP-0000" })]) });
    const id = await e.upload(BILL);
    expect(apInvoice(e.db, id)!.findings.filter((f) => f.code === "credited_by_note").map((f) => f.of)).toEqual([again]);
    await expect(e.pay(id)).rejects.toThrow(); expect(sent(e.db)).toBe(0);
  });

  it("does not hold for a note of another bill, one that is a suspected fraud, or one the sandbox's reset archived", async () => {
    const e = await engine({ ibanAllowed: () => true }), note = await e.upload(NOTE("BTX-2026-77"));
    rowLike(e.db, note, { id: "AP-0900", credits_no: "BTX-2026-21", status: "blocked", findings_json: JSON.stringify([{ code: "duplicate", level: "block", of: note, detail: "x" }, SUSPECT]) });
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

/** How a request that waits ends without a payment. `status`: the word its proposal then has. */
const ENDS: Record<string, (e: Engine, p: string) => void> = {
  expired: (e) => { e.clock.t += 30 * 86_400_000; },
  "cancelled after it was signed": (e, p) => { e.db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(p); expect(cancelApproved(e.db, p, { by: "u_owner", how: "test" }, e.now())).toMatchObject({ ok: true }); },
  "closed as out of date": (e, p) => { expect(closeAsStale(e.db, p, { error: "the rate moved" }, {}, e.now())).toBe(true); },
  superseded: (e, p) => { e.db.prepare("UPDATE proposals SET status = 'SUPERSEDED' WHERE proposal_id = ?").run(p); },
  failed: (e, p) => { e.db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(p); },
};
const statusOf = (db: DB, p: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p) as { status: string }).status;

describe("a credit note that comes while a request for the bill's payment waits", { timeout: 120_000 }, () => {
  const states = ["open", "accepted", "refused"] as const;
  it.each(Object.keys(ENDS).flatMap((end) => states.map((state) => [end, state] as const)))("the request %s, the note %s: held, and every way to pay it declines until the owner's answer", async (end, state) => {
    const e = await engine(), id = await e.upload(BILL), other = await e.upload(as("BTX-2026-31", 2)), p = await e.file(id), terms = e.db.prepare("SELECT terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(p);
    const note = await e.upload(NOTE("BTX-2026-21"));
    if (state === "accepted") await e.accept(note);
    if (state === "refused") await e.refuse(note);
    // What waits for the signature says it, and is itself unchanged.
    expect([statusOf(e.db, p), apInvoice(e.db, id)!.status]).toEqual(["PENDING_APPROVAL", "waiting_cfo"]);
    expect(e.host.proposal(p)!.warnings).toContainEqual(expect.stringContaining(`redit note ${note}`));
    expect(e.db.prepare("SELECT terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(p)).toEqual(terms);
    ENDS[end]!(e, p);
    await syncPayments(e.db, { now: e.now, bills: null });
    await waits(e, id, note, `${end}, ${state}`);
    // A batch leaves it out and takes the ordinary bill; the autopilot plans neither it nor its payment.
    expect(await e.host.proposeBatch([id, other])).toMatchObject({ ok: true, planned: [{ id: other }], not_planned: [{ id, reason: expect.stringContaining("names this bill") }] });
    await e.pass();
    await waits(e, id, note, "after the autopilot");
    // Whatever its row says: the last look before a payment is planned finds the note again.
    e.db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = '[]' WHERE id = ?").run(id);
    await expect(e.pay(id)).rejects.toThrow(/names this bill/);
    await waits(e, id, note, "set ready by hand");
    e.db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = '[]' WHERE id = ?").run(id);
    await e.pass();
    await waits(e, id, note, "set ready by hand, then the autopilot");
    await endedByOwner(e, id);
  });

  it("the owner carried on, the request ended without a payment: ready again, signed again, never alone", async () => {
    const e = await engine(), id = await e.upload(BILL), note = await e.upload(NOTE("BTX-2026-21"));
    expect(await e.clear(id)).toMatchObject({ ok: true });
    const p = await e.file(id);
    expect(e.host.proposal(p)!.warnings.join("\n")).not.toContain(note);
    // The same document's own words are no news to whoever signs; code still never approves it.
    expect(approveWithinLimit(e.db, { proposalId: p, limit: { currency: "EUR", amount: "500.00" }, rule: "x", agent: "payer" }, e.now())).toMatchObject({ ok: false, reason: expect.stringContaining("names this bill") });
    ENDS["closed as out of date"]!(e, p); await syncPayments(e.db, { now: e.now, bills: null });
    expect(apInvoice(e.db, id)!.status).toBe("ready");
    await endedByOwnerAlready(e, id);
  });

  it("a payment code approved before the note came sends nothing on that approval; the bill waits", async () => {
    const e = await engine(), id = await e.upload(BILL), p = await e.file(id);
    expect(approveWithinLimit(e.db, { proposalId: p, limit: { currency: "EUR", amount: "500.00" }, rule: "x", agent: "payer" }, e.now())).toEqual({ ok: true });
    const note = await e.upload(NOTE("BTX-2026-21"));
    expect(() => beginExecution(e.db, p, () => undefined, e.now())).toThrow(/names this bill/);
    expect(signerStopped(e.db, p)).toMatch(/names this bill/);
    expect(sent(e.db)).toBe(0);
    ENDS["closed as out of date"]!(e, p); await syncPayments(e.db, { now: e.now, bills: null });
    await waits(e, id, note, "approved by code, then closed");
  });

  it("the autopilot's own gate approves no request of a bill that a credit note names", async () => {
    const e = await engine(), id = await e.upload(BILL), other = await e.upload(as("BTX-2026-31", 2)), p = await e.file(id), q = await e.file(other), approved: string[] = [];
    await e.upload(NOTE("BTX-2026-21"));
    await e.pass({ gate: { name: "test", limit: () => ({ currency: "EUR", amount: "500.00" }), approve: (_db: DB, x: string) => { approved.push(x); } } as unknown as AutopilotDeps["gate"] });
    expect(approved).toEqual([q]); expect(statusOf(e.db, p)).toBe("PENDING_APPROVAL"); expect(sent(e.db)).toBe(0);
  });

  it("in a batch that waits: said at its line, in both languages of the company's pages, with the batch's terms as they are", async () => {
    const e = await engine(), id = await e.upload(BILL), other = await e.upload(as("BTX-2026-31", 2)), b = await e.host.proposeBatch([id, other]);
    if (!b.ok) throw new Error(b.reason);
    const note = await e.upload(NOTE("BTX-2026-21")), seen = e.host.proposal(b.proposal.id)!;
    expect(seen.terms_sha256).toBe(b.proposal.terms_sha256);
    expect(seen.batch_card!.lines.map((l) => l.warnings.some((w) => w.includes(`redit note ${note}`)))).toEqual([true, false]);
    expect(seen.other_language!.warnings.join("\n")).toContain(`Creditnota ${note}`);
  });

  it("in a large ledger: only the bills whose number a credit note names are looked at, and the list is read once for a whole batch", async () => {
    const e = await engine(), id = await e.upload(BILL), other = await e.upload(as("BTX-2026-31", 2)), b = await e.host.proposeBatch([id, other]);
    if (!b.ok) throw new Error(b.reason);
    const note = await e.upload(NOTE("BTX-2026-21"));
    for (let i = 0; i < 1500; i++) rowLike(e.db, other, { id: `AP-X${i}`, invoice_no: `LX-${i}`, proposal_id: null });
    expect(creditNamed(e.db).map((x) => x.id)).toEqual([id]);
    const reads = readsOf(e.db);
    expect(e.host.proposal(b.proposal.id)!.batch_card!.lines.map((l) => l.warnings.some((w) => w.includes(`redit note ${note}`)))).toEqual([true, false]);
    expect(reads()).toBe(1);
  });

  it("the list of invoices reads the bills a credit note names once at most, however many have a payment, and not at all for payments that are over", async () => {
    const e = await engine(), ids: string[] = []; for (let i = 0; i < 6; i++) ids.push(await e.upload(as(`BTX-2026-${40 + i}`, i + 1)));
    const filed: string[] = []; for (const id of ids) filed.push(await e.file(id));
    const note = await e.upload(NOTE("BTX-2026-41")), reads = readsOf(e.db), said = () => e.host.invoices().filter((v) => v.proposal?.warnings.some((w) => w.includes(`redit note ${note}`))).map((v) => v.id);
    expect([said(), reads()]).toEqual([[ids[1]], 1]);
    for (const p of filed) e.db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(p);
    expect([said(), reads()]).toEqual([[], 1]);
  });

  it.each(Object.keys(ENDS))("an ordinary bill whose request %s is ready again, and is paid as before", async (end) => {
    const e = await engine(), id = await e.upload(BILL); await e.upload(NOTE("BTX-2026-99"));
    const p = await e.file(id); expect(e.host.proposal(p)!.warnings.join("\n")).not.toMatch(/redit note/);
    ENDS[end]!(e, p); await syncPayments(e.db, { now: e.now, bills: null });
    expect([apInvoice(e.db, id)!.status, holds(e.db, id)]).toEqual(["ready", []]);
    // A person's cancellation asks for a signature; after anything else it is within the limit to pay alone.
    const r = await e.host.propose(id);
    if (end.startsWith("cancelled")) expect(r).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } }); else expect(r).toMatchObject({ ok: true, alone: expect.anything() });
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
