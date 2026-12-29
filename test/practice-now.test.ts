// The practice payment that goes out at once (22 Dec 2026, src/policy/practiceNow.ts), through the pilot's own routes with
// a real company's defaults. One is paid right after the passkey: an invoice Purser made, planned at the made-up bank.
// Every other one keeps the ten minutes: an invoice of the owner's own with the same supplier, text and number, the same
// PDF brought in by a person first, one typed in or sent by an agent, one in a batch, above the cap, planned elsewhere,
// signed under a window the CFO chose or while payments are stopped, and one a client calls practice. Fakes only.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { companyStop, PRACTICE_NOT_THERE } from "../cloud/src/engine/awxWire.js";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { pilotWindow } from "../cloud/src/pilotWindow.js";
import { clearPossibleDuplicate, recheck } from "../src/ap/inbox.js";
import { audit } from "../src/audit/log.js";
import type { DB } from "../src/db/open.js";
import { sandboxPdf } from "../src/engine/sandboxDocs.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { placeCloneHold, releaseCloneHolds } from "../src/policy/cloneHold.js";
import { cancelWindowOf, COOLDOWN_KEY } from "../src/policy/cooldown.js";
import { hashFirst } from "../src/policy/hashFirst.js";
import { PRACTICE_ALONE_LIMIT } from "../src/config/practice.js";
import { PRACTICE_MADE, PRACTICE_NOW_MAX_CENTS, PRACTICE_NOW_MAX_PAYMENTS, PRACTICE_PLANNED, practiceNowIfSigned, recordPracticePlanned, recordTestPlanned, TEST_PLANNED } from "../src/policy/practiceNow.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { generateBatch, PACKS, pilotPack, practicePack, totalOf, type SandboxInvoice } from "../src/sandbox/generator.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { pdfOf } from "./fakes/pdf.js";
import { boundProof, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type Proposal = { id: string; status: string; terms_sha256: string; challenge: string; practice_now?: true };
let c: TestCloud, A: TestTenant, slug = "", counter = 0, phone: FakeAuthenticator;
const ledgers = new Map<string, DB>();
const db = () => ledgers.get(A.id)!;
const said: string[] = [];
const email: EmailProvider = { name: "stand-in", send: async (m) => { said.push(JSON.stringify(m)); return { ok: true, status: 200, retryable: false }; } };

const get = async <T>(path: string) => (await c.req("GET", path, { key: A.session })).json as T;
const minutes = async (m: number) => { c.clock.now = new Date(c.clock.now.getTime() + m * 60_000); vi.setSystemTime(c.clock.now); A.session = await signIn(c, slug, A.ownerPasskey); };
const company = async (name: string, how: { pilot?: boolean; told?: boolean } = {}) => {
  slug = name; counter = 0; phone = new FakeAuthenticator("platform"); A = await c.tenant(name, how.pilot === false ? {} : { pilot: true });
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  if (how.told) expect((await c.req("POST", "/v1/alerts/targets", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { channel: "email", target: "cfo@example.com" } })).status).toBe(201);
};
/** The invoices Purser makes from a seed, as the route makes them today for this company. */
/** The small practice invoice a pack puts first (EUR 500, PRACTICE_ALONE_LIMIT); the cap for going out at once after a signature is higher. */
const SMALL = PRACTICE_ALONE_LIMIT.cents;
const batchOf = (seed: string, n = 10) => pilotPack({ seed, pack: "mixed", n, today: c.clock.now.toISOString().slice(0, 10), billTo: `${slug} test company` }, { small: SMALL, big: PRACTICE_NOW_MAX_CENTS });
const generate = async (seed: string, n = 10) => { const r = await c.req("POST", "/v1/sandbox/generate", { key: A.session, body: { pack: "mixed", n, seed } }); expect(r.status, JSON.stringify(r.json).slice(0, 300)).toBe(201); };
type Bill = { id: string; status: string; vendor: string; invoice_no: string; total: string; currency: string };
const ready = async () => (await get<{ items: Bill[] }>("/v1/engine/invoices")).items.filter((i) => i.status === "ready");
const small = async () => (await ready()).filter((i) => i.currency === "EUR" && Number(i.total) * 100 <= SMALL);
const made = (id: string) => db().prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ?").all(PRACTICE_MADE, id).length;
const pay = async (invoice: string, body: object = {}) => { const r = await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: A.session, body }); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json.proposal as Proposal; };
const approve = (p: Proposal, more: object = {}) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }), ...more } });
const sent = (id: string) => (db().prepare("SELECT COUNT(*) AS n FROM transfers t JOIN proposals p ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id') WHERE p.proposal_id = ?").get(id) as { n: number }).n;
const approvedRow = (id: string) => JSON.parse((db().prepare("SELECT payload_json FROM audit_log WHERE event = 'proposal.approved' AND subject = ?").get(id) as { payload_json: string }).payload_json) as Record<string, unknown>;
/** Signed, and it waits like any payment: the page said nothing of "at once", and nothing went out. */
const waits = async (p: Proposal, m = 10) => {
  expect(p.practice_now, "the page promises nothing").toBeUndefined();
  const a = await approve(p);
  expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved", settled: null, cooldown_until: expect.any(String) });
  expect(cancelWindowOf(db(), p.id)).toMatchObject({ minutes: m });
  expect(approvedRow(p.id)).not.toHaveProperty("practice_now");
  expect(sent(p.id)).toBe(0);
};
/** Signed once, and paid: said before the signature, and nothing is asked after it (29 Dec 2026, the owner: "sign once and done"). */
const atOnce = async (p: Proposal, more: object = {}) => {
  expect(p.practice_now, "said before the signature").toBe(true); expect(sent(p.id)).toBe(0);
  const a = await approve(p, more); if ((a.json.settled as { error?: string } | null)?.error) throw new Error(`stopped: ${(a.json.settled as { error?: string }).error}`); expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved", settled: { invoice_status: "paid" } });
  expect(cancelWindowOf(db(), p.id)).toBeNull(); expect(sent(p.id)).toBe(1);
};
/** A second record that a sandbox payment goes out at once: nobody knows which is true, so neither counts, and what is left is the rule for Purser's own practice payments. */
const onlyPractice = (id: string) => { audit(db(), "system", TEST_PLANNED, id, { terms_sha256: "0".repeat(64), bank: "simulated" }, c.clock.now); };
const seenAgain = async (p: Proposal) => { const { practice_now: _was, ...now } = (await get<{ proposal: Proposal }>(`/v1/engine/proposals/${p.id}`)).proposal; return { ...now, ...(_was ? { practice_now: _was } : {}) } as Proposal; };
const upload = async (bytes: Uint8Array, name = "invoice.pdf") => {
  const r = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: name, mime: "application/pdf", base64: Buffer.from(bytes).toString("base64") } });
  const j = r.json as { invoice?: { id: string; status: string } };
  expect(r.status, JSON.stringify(j).slice(0, 300)).toBeLessThan(300);
  return j.invoice!;
};
/** An invoice of this seed that a pilot can pay at once: small, in EUR, a supplier on file, nothing wrong with it. */
const plain = (seed: string, n = 10): SandboxInvoice | undefined => batchOf(seed, n).find((i) => !i.expect.held && !i.fraud && i.currency === "EUR" && i.supplier.name === "Bergtex Textil GmbH" && i.doc === "invoice" && totalOf(i) <= SMALL);
const seedWith = (tag: string, n = 10) => { for (let k = 0; k < 400; k++) if (plain(`${tag}-${k}`, n)) return `${tag}-${k}`; throw new Error("no seed with a small plain invoice"); };

beforeAll(() => {
  c = testCloud({ engine: true, secureDefaults: true, onLedger: (id, l) => { ledgers.set(id, l); } });
  c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 }); c.env.alerts = { email, testMoney: true };
  vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now });
});
afterAll(() => { vi.useRealTimers(); c.close(); });
vi.setConfig({ testTimeout: 120_000 });

describe("a practice payment goes out at once", () => {
  it("said before the signature, paid right after the passkey, once; the record says why, and a channel is still told", async () => {
    await company("samen", { told: true });
    await generate(seedWith("at-once"));
    const bill = (await small()).find((i) => made(i.id))!;
    const p = await pay(bill.id);
    expect(p.practice_now).toBe(true);
    said.length = 0;
    const a = await approve(p);
    expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved", settled: { invoice_status: "paid" } });
    expect(a.json).not.toHaveProperty("cooldown_until");
    expect(sent(p.id)).toBe(1);
    const row = approvedRow(p.id);
    expect(row).toMatchObject({ method: "passkey", cancel_window: { minutes: 10 }, practice_now: { terms_sha256: p.terms_sha256, invoice_id: bill.id } });
    expect((row.practice_now as { doc_sha256: string }).doc_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(said.join(" ")).toMatch(/It goes out now: this is a practice invoice that Purser made/);
    // Asked again it pays nothing more.
    await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session });
    expect(sent(p.id)).toBe(1);
    // The rail holds it to the made-up bank: at Airwallex the same request is refused, at the made-up one it is not.
    const rid = (JSON.parse((db().prepare("SELECT terms_json AS t FROM proposals WHERE proposal_id = ?").get(p.id) as { t: string }).t) as { transfer_request_id: string }).transfer_request_id;
    const stop = companyStop(db(), async () => null);
    expect(await stop("transfer", rid, "airwallex")).toBe(PRACTICE_NOT_THERE);
    expect(await stop("transfer", rid, "simulated")).toBeNull();
    expect(await stop("transfer", "another-request", "airwallex")).toBeNull();
  });

  it("one cent changed after the signature: the wait is back at once, and the guard refuses the terms", async () => {
    const p = db().prepare("SELECT proposal_id AS id, terms_json AS t, terms_sha256 AS h FROM proposals WHERE proposal_id IN (SELECT subject FROM audit_log WHERE event = ?)").get(PRACTICE_PLANNED) as { id: string; t: string; h: string };
    const set = (t: string, h: string, status = "APPROVED") => db().prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ?, status = ? WHERE proposal_id = ?").run(t, h, status, p.id);
    set(p.t, p.h);
    expect(cancelWindowOf(db(), p.id), "as it was signed").toBeNull();
    const t = JSON.parse(p.t) as Terms & { amount: string }, more = { ...t, amount: (Number(t.amount) + 0.01).toFixed(2) };
    for (const h of [p.h, termsHash(more)]) {
      set(JSON.stringify(more), h);
      expect(cancelWindowOf(db(), p.id)).toMatchObject({ minutes: 10 });
      expect(() => hashFirst(db(), p.id, c.clock.now)).toThrow(/do not match the approved hash/);
    }
    set(p.t, p.h, "EXECUTED");
  });

  it("the page says it before the signature, in both languages, and says that real money waits", () => {
    expect(MESSAGES.en["cs.eng.practice_now"]).toMatch(/test money on a made-up bank.*at once after Face ID.*With real money.*waits 10 minutes.*cancel/);
    expect(MESSAGES.nl["cs.eng.practice_now"]).toMatch(/testgeld op een verzonnen bank.*meteen.*Met echt geld wacht.*10 minuten.*annuleren/);
  });
});

describe("the first payment a new pilot is sent to", () => {
  const quick = (i: SandboxInvoice) => ["clean", "multi_line"].includes(i.scenario) && !i.expect.held && !i.fraud && i.doc === "invoice" && i.currency === "EUR" && i.supplier.name === "Bergtex Textil GmbH" && totalOf(i) <= SMALL;

  it("every pack holds one that is payable and at most EUR 500, and is otherwise the pack it was; a fraud pack of at most five stays all traps", () => {
    let mended = 0, packs = 0;
    for (const pack of PACKS) for (const n of [1, 2, 3, 5, 10, 25]) for (let k = 0; k < 150; k++) {
      const o = { seed: `first-${k}`, pack, n, today: "2026-12-22", billTo: "x" }, was = generateBatch(o), is = practicePack(o, SMALL), what = `${pack} ${n} ${k}`;
      packs++;
      expect(is.length, what).toBe(n);
      expect(is, what).toEqual(practicePack(o, SMALL));
      if (pack === "fraud_week" && n <= 5) { expect(is, what).toEqual(was); continue; }
      expect(is.filter(quick).length, what).toBeGreaterThan(0);
      const moved = is.filter((x, j) => JSON.stringify(x) !== JSON.stringify(was[j]));
      expect(moved.length, what).toBe(was.some(quick) ? 0 : 1);
      mended += moved.length;
      // A trap makes room only in a pack with no ordinary invoice in it.
      if (moved.length && was.some((i) => ["clean", "multi_line"].includes(i.scenario) && !was.some((x) => x.scenario === "duplicate" && x.invoiceNo === `${i.invoiceNo}A`))) expect(is.filter((x) => x.fraud).length, what).toBe(was.filter((x) => x.fraud).length);
      // What a copy in the pack copies is still there, and the one put in repeats no other's number or total.
      for (const d of is.filter((x) => x.scenario === "duplicate")) expect(is.some((x) => `${x.invoiceNo}A` === d.invoiceNo) || !was.some((x) => `${x.invoiceNo}A` === d.invoiceNo), what).toBe(true);
      for (const m of moved) expect(is.filter((x) => x.supplier.name === m.supplier.name && (totalOf(x) === totalOf(m) || x.invoiceNo === m.invoiceNo)).length, what).toBe(1);
    }
    expect(packs).toBe(2_700); expect(mended, "the test met packs without one").toBeGreaterThan(50);
  });

  it("the engine agrees, for packs that had to be mended, and names it: signed, it is paid, and then nothing is named any more", async () => {
    const today = c.clock.now.toISOString().slice(0, 10), odd: { pack: (typeof PACKS)[number]; n: number; seed: string }[] = [];
    for (const [pack, n] of [["mixed", 1], ["mixed", 5], ["fraud_week", 6], ["month_end", 4]] as const) for (let k = 0; ; k++) {
      const seed = `mend-${k}`;
      if (!generateBatch({ seed, pack, n, today, billTo: "x" }).some(quick)) { odd.push({ pack, n, seed }); break; }
    }
    for (const [k, o] of odd.entries()) {
      await company(`eerste-${k}`);
      const first = async () => (await get<{ practice_first?: string }>("/v1/engine")).practice_first, what = JSON.stringify(o);
      expect(await first()).toBeUndefined();
      expect((await c.req("POST", "/v1/sandbox/generate", { key: A.session, body: o })).status).toBe(201);
      const named = (await first())!;
      expect(named, what).toMatch(/^AP-/);
      const p = await pay(named);
      expect(p.practice_now, what).toBe(true);
      expect(await first(), "still the one, now it waits for the signature").toBe(named);
      expect((await approve(p)).json, what).toMatchObject({ settled: { invoice_status: "paid" } });
      expect(await first()).toBeUndefined();
    }
  });

  it("an invoice of the owner's own is never named, nor any while payments are stopped or under a window the CFO chose", async () => {
    await company("wijs");
    const own = await upload(await sandboxPdf(plain(seedWith("point"))!, "Eigen Zaak B.V.")), first = async () => (await get<{ practice_first?: string }>("/v1/engine")).practice_first;
    expect(own.status).toBe("ready"); expect(await first()).toBeUndefined();
    await generate(seedWith("point-2"));
    const named = await first(); expect(named).toMatch(/^AP-/); expect(named).not.toBe(own.id); expect(made(named!)).toBe(1);
    const change = async (path: string, body: object) => { const q = (await c.req("POST", path, { key: A.session, body })).json.proposal as Proposal; expect((await approve(q)).json).toMatchObject({ status: "approved" }); };
    await change("/v1/engine/emergency-stop", { on: true }); expect(await first()).toBeUndefined();
    await change("/v1/engine/emergency-stop", { on: false }); expect(await first()).toBe(named);
    await change("/v1/engine/policy/cooldown", { minutes: 5 }); expect(await first()).toBeUndefined();
  });
});

describe("a pilot's own invoices: signed once, and paid; and what keeps its wait", () => {
  it("the owner's own invoice with the same supplier, the same text and the same number goes at once too", async () => {
    await company("eigen");
    // Hers says all that Purser's says, in her own PDF: only the bill-to line differs.
    const hers = await upload(await sandboxPdf(plain(seedWith("own"))!, "Eigen Zaak B.V."));
    expect(hers.status).toBe("ready");
    expect(made(hers.id)).toBe(0);
    await atOnce(await pay(hers.id));
  });

  it("the very PDF Purser would make, brought in by a person first", async () => {
    await company("eerst");
    const seed = seedWith("first"), pdf = await sandboxPdf(plain(seed)!, `${slug} test company`);
    const hers = await upload(pdf);
    await generate(seed);
    // Purser made exactly these bytes too, and still they are hers.
    expect((db().prepare("SELECT doc_sha256 AS d FROM ap_invoices WHERE id = ?").get(hers.id) as { d: string }).d).toBe(createHash("sha256").update(pdf).digest("hex"));
    expect(((await get<{ items: Bill[] }>("/v1/engine/invoices")).items).filter((i) => made(i.id)).length, "the others of that pack are Purser's").toBeGreaterThan(0);
    expect(made(hers.id)).toBe(0);
    if ((await ready()).some((i) => i.id === hers.id)) await atOnce(await pay(hers.id));
    else throw new Error("the uploaded invoice is not payable: the test proves nothing");
  });

  it("typed in, sent by an agent, and one a client calls practice", async () => {
    await company("getypt");
    const inv = plain(seedWith("typed"))!, day = (d: number) => new Date(c.clock.now.getTime() + d * 86_400_000).toISOString().slice(0, 10);
    const form = { supplier: { name: inv.supplier.name, iban: inv.supplier.iban, bic: inv.supplier.bic, language: "en" }, invoice_no: "MIJN-2026-7", issue_date: day(0), due_date: day(20), currency: "EUR", lines: [{ description: "Linen, 10 m", quantity: 1, unit_price: "120.00" }] };
    for (const flag of [{ practice: true }, { generated: true }, { practice_now: true }]) expect((await c.req("POST", "/v1/sandbox/invoices", { key: A.session, body: { ...form, ...flag } })).status, JSON.stringify(flag)).toBe(400);
    const typed = await c.req("POST", "/v1/sandbox/invoices", { key: A.session, body: form });
    expect(typed.status, JSON.stringify(typed.json)).toBe(201);
    const id = (typed.json.invoice as { id: string }).id;
    expect(made(id)).toBe(0);
    const p = await pay(id);
    // The engine's own record is what counts. Without it, said in the signature's own request: refused, or not listened to. Nothing goes out either way.
    expect(p.practice_now).toBe(true); onlyPractice(p.id); expect((await seenAgain(p)).practice_now).toBeUndefined();
    const a = await approve(p, { practice_now: true, practice: true });
    if (a.status < 400) expect(a.json).toMatchObject({ settled: null, cooldown_until: expect.any(String) });
    expect(sent(p.id)).toBe(0);
    // As an A2A task files it (cloud/src/a2aCounterparty.ts): the same door of the engine, and never as practice.
    const agent = await c.env.engine!(A.id).fileSandbox({ ...inv, key: `a2a-tsk_${"b".repeat(32)}` });
    expect(agent.invoice!.status).toBe("ready");
    expect(made(agent.invoice!.id)).toBe(0);
    await atOnce(await pay(agent.invoice!.id));
  });

  it("in euros and in pounds, a new supplier each: put on file by a press, signed once, and paid; in dollars two people sign, as before", async () => {
    const day = (d: number) => new Date(c.clock.now.getTime() + d * 86_400_000).toISOString().slice(0, 10);
    for (const currency of ["EUR", "GBP", "USD"]) {
      await company(`munt-${currency.toLowerCase()}`);
      const r = await c.req("POST", "/v1/sandbox/invoices", { key: A.session, body: { supplier: { name: "Practice firm Romeo 4008", iban: "GB33BUKB20201555555555", bic: "BUKBGB22", language: "en" }, invoice_no: "X-1", issue_date: day(0), due_date: day(20), currency, lines: [{ description: "Work", quantity: 1, unit_price: "700.00" }] } });
      expect(r.status, JSON.stringify(r.json)).toBe(201); const id = (r.json.invoice as { id: string; status: string }).id; expect((r.json.invoice as { status: string }).status).toBe("needs_vendor");
      const s = await c.req("POST", `/v1/engine/invoices/${id}/practice-supplier`, { key: A.session, body: { how: "Practice supplier, nobody to call", street: "Practice street 1", city: "Practice town", postcode: "0000" } }); expect(s.status, JSON.stringify(s.json)).toBe(201);
      const p = await pay(id); expect((JSON.parse((db().prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json) as { currency: string }).currency).toBe(currency);
      if (currency !== "USD") { await atOnce(p); continue; }
      expect(p.practice_now).toBeUndefined(); expect((await approve(p)).json).toMatchObject({ status: "cosigned", settled: null }); expect(sent(p.id)).toBe(0);
    }
  });

  it("pounds go at once only when the terms say they were bought with euros: pounds on the balance have no euro value to go by", async () => {
    await company("ponden"); const day = (d: number) => new Date(c.clock.now.getTime() + d * 86_400_000).toISOString().slice(0, 10);
    const r = await c.req("POST", "/v1/sandbox/invoices", { key: A.session, body: { supplier: { name: "Practice firm Romeo 4008", iban: "GB33BUKB20201555555555", bic: "BUKBGB22", language: "en" }, invoice_no: "X-1", issue_date: day(0), due_date: day(20), currency: "GBP", lines: [{ description: "Work", quantity: 1, unit_price: "700.00" }] } });
    const id = (r.json.invoice as { id: string }).id; await c.req("POST", `/v1/engine/invoices/${id}/practice-supplier`, { key: A.session, body: { how: "Practice supplier, nobody to call", street: "Practice street 1", city: "Practice town", postcode: "0000" } });
    const p = await pay(id), row = db().prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(p.id) as Record<string, string>, terms = JSON.parse(row.terms_json!) as Terms & { conversion: object }; expect(terms.conversion).toMatchObject({ sell_currency: "EUR", buy_currency: "GBP" });
    const cols = Object.keys(row), as = (n: string, conversion: unknown) => { const t = { ...terms, proposal_id: n, conversion } as unknown as Terms, x: Record<string, unknown> = { ...row, proposal_id: n, terms_json: JSON.stringify(t), terms_sha256: termsHash(t) };
      db().prepare(`INSERT INTO proposals (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((k) => x[k] as string)); return recordTestPlanned(db(), n, { sandbox: true, bank: "simulated", account: true }, c.clock.now, id); };
    expect([as("P-9001", terms.conversion), as("P-9002", null), as("P-9003", { ...terms.conversion, sell_currency: "USD" })]).toEqual([true, false, false]);
  });

  it("once a second person holds a key, Purser's own practice invoice waits its ten minutes too, and nothing says otherwise", async () => {
    await company("tweede"); await generate(seedWith("two")); const bill = (await small()).find((i) => made(i.id))!, p = await pay(bill.id); expect(p.practice_now).toBe(true); onlyPractice(p.id); expect((await seenAgain(p)).practice_now).toBe(true);
    const cols = (db().prepare("PRAGMA table_info(passkeys)").all() as { name: string }[]).map((x) => x.name).filter((x) => x !== "credential_id" && x !== "label").join(", ");
    db().prepare(`INSERT INTO passkeys (credential_id, label, ${cols}) SELECT 'cred-2', 'Robin', ${cols} FROM passkeys LIMIT 1`).run();
    expect((await get<{ practice_first?: string }>("/v1/engine")).practice_first).toBeUndefined(); await waits(await seenAgain(p));
  });

  it("a batch with one in it, and its lines", async () => {
    await company("stapel");
    await generate(seedWith("batch", 20), 20);
    const ids = (await small()).filter((i) => made(i.id)).slice(0, 2).map((i) => i.id);
    expect(ids).toHaveLength(2);
    const r = await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: ids } }), b = r.json.proposal as Proposal;
    expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
    const lines = r.json.planned as { proposal_id: string }[];
    await waits(b);
    for (const l of lines) { expect(cancelWindowOf(db(), l.proposal_id)).toMatchObject({ minutes: 10 }); expect(practiceNowIfSigned(db(), l.proposal_id, c.clock.now)).toBeNull(); expect(sent(l.proposal_id)).toBe(0); }
  });

  it("above the cap, and after three", async () => {
    await company("grens");
    await generate("cap-1", 25); await generate("cap-2", 25);
    const base = plain(seedWith("over"))!, over: SandboxInvoice = { ...base, lines: base.lines.map((l) => ({ ...l, qty: Math.ceil((PRACTICE_NOW_MAX_CENTS + 1) / l.unitCents) })) };
    await c.env.engine!(A.id).fileSandbox(over, undefined, undefined, true);
    const big = (await ready()).find((i) => i.currency === "EUR" && made(i.id) && Number(i.total) * 100 > PRACTICE_NOW_MAX_CENTS);
    expect(big, "a practice invoice above the cap").toBeTruthy();
    const few = (await small()).filter((i) => made(i.id));
    expect(few.length).toBeGreaterThan(PRACTICE_NOW_MAX_PAYMENTS);
    // The rule for Purser's own practice payments, where the engine's record of a sandbox payment is not there.
    const alone = async (id: string) => { const p = await pay(id); onlyPractice(p.id); return seenAgain(p); };
    await waits(await alone(big!.id));
    for (const i of few.slice(0, PRACTICE_NOW_MAX_PAYMENTS)) { const p = await alone(i.id); expect(p.practice_now, i.id).toBe(true); const a = (await approve(p)).json; expect(a, `${i.id} ${JSON.stringify(a)}`).toMatchObject({ settled: { invoice_status: "paid" } }); }
    await waits(await alone(few[PRACTICE_NOW_MAX_PAYMENTS]!.id));
    // With it, the next one goes at once: signed once, and done.
    await atOnce(await pay(few[PRACTICE_NOW_MAX_PAYMENTS + 1]!.id));
  });

  it("planned at Airwallex, or at a bank nobody can name: nothing is written down, so it waits", async () => {
    await company("elders");
    await generate(seedWith("bank"));
    const bill = (await small()).find((i) => made(i.id))!, p = await pay(bill.id);
    expect(p.practice_now).toBe(true);
    for (const w of [{ bank: "airwallex" }, { bank: "" }, { bank: null }, { sandbox: false }, { account: false }]) expect(recordTestPlanned(db(), p.id, { sandbox: true, bank: "simulated", account: true, ...w }, c.clock.now), JSON.stringify(w)).toBe(false);
    onlyPractice(p.id);
    const rows = () => (db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ? AND subject = ?").get(PRACTICE_PLANNED, p.id) as { n: number }).n;
    expect(rows()).toBe(1);
    for (const bank of ["airwallex", "", null]) expect(recordPracticePlanned(db(), p.id, bank, c.clock.now)).toBe(false);
    expect(rows()).toBe(1);
    // Asked again: the row that is there stands, never a second one.
    expect(recordPracticePlanned(db(), p.id, "simulated", c.clock.now)).toBe(true);
    expect(rows()).toBe(1);
    // Two rows about one payment: nobody knows which is true.
    audit(db(), "system", PRACTICE_PLANNED, p.id, { terms_sha256: p.terms_sha256, bank: "simulated" }, c.clock.now);
    const { practice_now: _gone, ...now } = (await get<{ proposal: Proposal }>(`/v1/engine/proposals/${p.id}`)).proposal;
    expect(_gone).toBeUndefined();
    await waits(now);
  });

  it("no pilot: an ordinary company gets no practice invoice, and one filed at the engine's own door is not one", async () => {
    await company("gewoon", { pilot: false });
    expect((await c.req("POST", "/v1/sandbox/generate", { key: A.session, body: { pack: "mixed", n: 5 } })).status).toBe(403);
    const out = await c.env.engine!(A.id).fileSandbox(plain(seedWith("none"))!, undefined, undefined, true);
    expect(made(out.invoice!.id)).toBe(0);
    await waits(await pay(out.invoice!.id));
  });

  it("a window the CFO signed, also the same ten minutes, is never passed over", async () => {
    await company("venster");
    for (let k = 0; k < 2; k++) await generate(`cfo-${k}`, 25);
    const few = (await small()).filter((i) => made(i.id));
    for (const m of [5, 10]) {
      const q = (await c.req("POST", "/v1/engine/policy/cooldown", { key: A.session, body: { minutes: m } })).json.proposal as Proposal;
      expect((await approve(q)).json, String(m)).toMatchObject({ status: "approved" });
      expect(db().prepare("SELECT value FROM settings WHERE key = ?").get(COOLDOWN_KEY)).toEqual({ value: String(m) });
      await waits(await pay(few.shift()!.id), m);
    }
  });

  it("signed while all payments are stopped: it waits out its ten minutes, also once the stop is lifted", async () => {
    await company("noodstop");
    await generate(seedWith("stop"));
    const p = await pay((await small()).find((i) => made(i.id))!.id);
    const stop = async (on: boolean) => { const q = (await c.req("POST", "/v1/engine/emergency-stop", { key: A.session, body: { on } })).json.proposal as Proposal; expect((await approve(q)).json).toMatchObject({ status: "approved" }); };
    await stop(true);
    // What both pages read again right before the prompt: with the stop on it says nothing of "at once", lifted it does.
    const read = async () => (await get<{ proposal: Proposal }>(`/v1/engine/proposals/${p.id}`)).proposal.practice_now;
    expect([p.practice_now, await read()]).toEqual([true, undefined]);
    await stop(false); expect(await read()).toBe(true); await stop(true);
    await waits((await get<{ proposal: Proposal }>(`/v1/engine/proposals/${p.id}`)).proposal);
    await stop(false);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: A.session })).status).toBe(409);
    expect(sent(p.id)).toBe(0);
    await minutes(11);
    expect(sent(p.id), "told to nobody, so held as any other").toBe(0);
  });

  it("after the pilot's last day it is not signed at all, and nothing goes out past the page's own door either", async () => {
    await company("voorbij");
    await generate(seedWith("over"));
    const p = await pay((await small()).find((i) => made(i.id))!.id);
    await pilotWindow(c.env.sql, A.id, c.clock.now);
    await c.env.sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(c.clock.now.getTime() - 1_000).toISOString(), A.id]);
    expect((await approve(p)).status).toBe(403);
    // As the key's own person, so what stops it is the last day, not whose key it is.
    const { person } = db().prepare("SELECT person FROM engine_passkey_people").get() as { person: string };
    const signed = await c.env.engine!(A.id).approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }), person });
    expect(signed).not.toMatchObject({ code: "not_your_key" });
    expect(db().prepare("SELECT t.status FROM transfers t JOIN proposals p ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id') WHERE p.proposal_id = ? AND t.status NOT IN ('FAILED', 'CANCELLED')").all(p.id)).toEqual([]);
    expect((await get<{ items: Bill[] }>("/v1/engine/invoices")).items.some((i) => i.id && i.status === "paid" && made(i.id))).toBe(false);
  });
});

describe("the ways out of a hold and the practice copy keep the wait", () => {
  it("an invoice Purser made, held as a possible copy and let go by a person's passkey, waits like any other and is never named first", async () => {
    await company("vrijgegeven");
    const seed = seedWith("cleared"), inv = plain(seed)!;
    // The owner's own bill first: the same supplier and total under another number.
    await upload(await sandboxPdf({ ...inv, invoiceNo: `${inv.invoiceNo.slice(0, -2)}77` }, "Eigen Zaak B.V."), "own.pdf");
    await generate(seed);
    type Held = Bill & { hold?: { clear: boolean }; findings: { code: string }[] };
    const find = async () => (await get<{ items: Held[] }>("/v1/engine/invoices")).items.find((i) => i.invoice_no === inv.invoiceNo)!;
    const held = await find();
    expect(held.hold, JSON.stringify(held.findings)).toMatchObject({ clear: true }); expect(made(held.id), "Purser made it").toBe(1);
    const text = "looked at both, two orders", proof = await boundProof(c, A.session, A.ownerPasskey, { action: "clear_hold", target: held.id, text });
    const r = await c.req("POST", `/v1/engine/invoices/${held.id}/hold-cleared`, { key: A.session, body: { note: text, ...proof } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const now = await find(); expect(now.status).toBe("ready"); expect(now.findings.map((f) => f.code)).toContain("cleared_by_person");
    expect((await get<{ practice_first?: string }>("/v1/engine")).practice_first).not.toBe(held.id);
    const p = await pay(held.id);
    expect(db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ? AND subject = ?").get(PRACTICE_PLANNED, p.id)).toEqual({ n: 0 });
    await waits(p);
  });

  it("cleared after it was planned: what the plan recorded no longer counts, before the signature or after it", async () => {
    await company("later-vrij"); await generate(seedWith("later"));
    const bill = (await small())[0]!, p = await pay(bill.id); expect(p.practice_now).toBe(true);
    db().prepare("UPDATE ap_invoices SET findings_json = ? WHERE id = ?").run(JSON.stringify([{ code: "cleared_by_person", level: "warn", detail: "x" }]), bill.id);
    expect(practiceNowIfSigned(db(), p.id, c.clock.now)).toBeNull();
    // Every way a person ends a hold, or changes what was read, is enough on its own.
    db().prepare("UPDATE ap_invoices SET findings_json = '[]' WHERE id = ?").run(bill.id);
    for (const event of ["ap.corrected", "ap.hold_cleared", "ap.duplicate_cleared", "ap.clone_released", "ap.words_released"]) {
      expect(practiceNowIfSigned(db(), p.id, c.clock.now), event).not.toBeNull();
      db().exec("SAVEPOINT s"); audit(db(), "human", event, bill.id, { other: "AP-9999", twins: ["AP-9999"] }, c.clock.now);
      expect(practiceNowIfSigned(db(), p.id, c.clock.now), event).toBeNull();
      db().exec("ROLLBACK TO s; RELEASE s");
    }
    // About two other invoices it is nothing to this one; about nobody knows which, it waits.
    for (const [event, payload, goes] of [["ap.clone_released", { other: "AP-9999" }, true], ["ap.duplicate_cleared", { twins: ["AP-9999"] }, true], ["ap.hold_cleared", {}, true], ["ap.clone_released", {}, false], ["ap.duplicate_cleared", {}, false], ["ap.hold_cleared", { twins: "AP-9999" }, false], ["ap.duplicate_cleared", { twins: [7] }, false]] as [string, Parameters<typeof audit>[4], boolean][]) {
      db().exec("SAVEPOINT s"); audit(db(), "human", event, "AP-9998", payload, c.clock.now);
      expect(practiceNowIfSigned(db(), p.id, c.clock.now) !== null, `${event} ${JSON.stringify(payload)}`).toBe(goes);
      db().exec("ROLLBACK TO s; RELEASE s");
    }
    db().prepare("UPDATE ap_invoices SET findings_json = 'not json' WHERE id = ?").run(bill.id);
    expect(practiceNowIfSigned(db(), p.id, c.clock.now), "unreadable: it waits").toBeNull();
  });

  // Q is the other invoice, brought in after P: a person answers on Q's page, and that answer is about P as well.
  const NOTE = "called both suppliers on the numbers in our contracts";
  const answers = {
    "two suppliers' copies released": { other: true, event: "ap.clone_released", say: async (q: string, p: string) => {
      const proof = await boundProof(c, A.session, A.ownerPasskey, { action: "release_copy", target: q, other: p, text: NOTE });
      const r = await c.req("POST", `/v1/engine/invoices/${q}/release-copy`, { key: A.session, body: { other: p, note: NOTE, ...proof } }); expect(r.status, JSON.stringify(r.json)).toBe(200); } },
    "a possible duplicate cleared with the passkey": { other: false, event: "ap.hold_cleared", say: async (q: string) => {
      const proof = await boundProof(c, A.session, A.ownerPasskey, { action: "clear_hold", target: q, text: NOTE });
      const r = await c.req("POST", `/v1/engine/invoices/${q}/hold-cleared`, { key: A.session, body: { note: NOTE, ...proof } }); expect(r.status, JSON.stringify(r.json)).toBe(200); } },
    "a possible duplicate cleared by a person's word": { other: false, event: "ap.duplicate_cleared", say: async (q: string, p: string) => {
      await clearPossibleDuplicate(db(), { now: () => c.clock.now }, q, { by: "Owner", note: NOTE, actor: "human", twins: [p] }); } },
  };
  for (const [name, a] of Object.entries(answers)) for (const planned of [false, true]) {
    it(`${name} from the OTHER invoice, ${planned ? "after" : "before"} the practice one is planned: it waits its ten minutes`, async () => {
      await company(`andere-${a.event.slice(3).replace("_", "-")}-${planned ? "na" : "voor"}`);
      const seed = seedWith("twin"), inv = plain(seed)!; await generate(seed);
      const P = (await get<{ items: Bill[] }>("/v1/engine/invoices")).items.find((i) => i.invoice_no === inv.invoiceNo)!;
      expect(made(P.id)).toBe(1);
      const first = planned ? await pay(P.id) : null; if (first) expect(first.practice_now).toBe(true);
      const Q = await upload(await sandboxPdf(a.other ? { ...inv, supplier: { ...inv.supplier, name: "Molen Bloem B.V.", iban: "NL91ABNA0417164300", bic: "ABNANL2A", vatId: "NL123456789B01", country: "NL" } } : { ...inv, invoiceNo: `${inv.invoiceNo.slice(0, -2)}77` }, "Eigen Zaak B.V."), "other.pdf");
      await a.say(Q.id, P.id);
      expect(db().prepare("SELECT subject FROM audit_log WHERE event = ?").all(a.event), "the log's row is about Q").toEqual([{ subject: Q.id }]);
      expect((await get<{ practice_first?: string }>("/v1/engine")).practice_first).not.toBe(P.id);
      const again = async () => (await get<{ proposal: Proposal }>(`/v1/engine/proposals/${first!.id}`)).proposal;
      const p = first ? await again() : await pay(P.id);
      if (!first) expect(db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ? AND subject = ?").get(PRACTICE_PLANNED, p.id)).toEqual({ n: 0 });
      // The log says it alone: a correction of Q later deletes the pair's rows, never the log.
      db().exec("SAVEPOINT s; DELETE FROM ap_duplicate_clearances"); expect(practiceNowIfSigned(db(), p.id, c.clock.now), "from the log alone").toBeNull();
      expect(recordPracticePlanned(db(), p.id, "simulated", c.clock.now)).toBe(false); db().exec("ROLLBACK TO s; RELEASE s");
      await waits(p);
    });
  }

  // Q matched P, so P was held; then Q goes away and P's own checks are clean again. That is no answer about P.
  const gone: Record<string, (q: string, p: string) => Promise<void>> = {
    rejected: async (q) => {
      const proof = await boundProof(c, A.session, A.ownerPasskey, { action: "reject", target: q, text: NOTE });
      const r = await c.req("POST", `/v1/engine/invoices/${q}/rejection`, { key: A.session, body: { reason: NOTE, ...proof } }); expect(r.status, JSON.stringify(r.json)).toBe(200); },
    corrected: async (q, p) => {
      const r = await c.req("POST", `/v1/engine/invoices/${q}/correction`, { key: A.session, body: { invoice_no: "EIGEN-4711" } }); expect(r.status, JSON.stringify(r.json)).toBe(200);
      // A correction frees nobody by itself: the next check of the practice one finds no match any more.
      await recheck(db(), { now: () => c.clock.now }, [p]); },
  };
  for (const [how, end] of Object.entries(gone)) for (const planned of [false, true]) {
    it(`the other supplier's copy is ${how} ${planned ? "after" : "before"} the practice one is planned: it was held, so it waits its ten minutes`, async () => {
      await company(`weg-${how}-${planned ? "na" : "voor"}`);
      const seed = seedWith("gone"), inv = plain(seed)!; await generate(seed);
      const find = async () => (await get<{ items: Bill[] }>("/v1/engine/invoices")).items.find((i) => i.invoice_no === inv.invoiceNo && made(i.id))!;
      const P = await find(), first = planned ? await pay(P.id) : null; expect(P.status).toBe("ready"); if (first) expect(first.practice_now).toBe(true);
      const Q = await upload(await sandboxPdf({ ...inv, supplier: { ...inv.supplier, name: "Molen Bloem B.V.", iban: "NL91ABNA0417164300", bic: "ABNANL2A", vatId: "NL123456789B01", country: "NL" } }, "Eigen Zaak B.V."), "other.pdf");
      expect((await find()).status, "held by its own row, or by a hold on its payment").toBe(planned ? "waiting_cfo" : "needs_review");
      await end(Q.id, P.id);
      expect((await find()).status, "free again").toBe(planned ? "waiting_cfo" : "ready");
      expect((await get<{ practice_first?: string }>("/v1/engine")).practice_first).not.toBe(P.id);
      const p = first ? (await get<{ proposal: Proposal & { copy_held?: unknown } }>(`/v1/engine/proposals/${first.id}`)).proposal : await pay(P.id);
      if (!first) expect(db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ? AND subject = ?").get(PRACTICE_PLANNED, p.id)).toEqual({ n: 0 });
      // A hold on a payment stands until a person ends it, also once the other one is corrected: nothing is signed, or said to go at once.
      if (planned && how === "corrected") { expect(p).toHaveProperty("copy_held"); expect(p.practice_now).toBeUndefined(); expect((await approve(p)).status).toBe(409); expect(sent(p.id)).toBe(0); return; }
      await waits(p);
    });
  }

  it("ever held, by any row of its own, is enough; ready, waiting for the signature and paid are not; no row on how it came in is", async () => {
    await company("ooit-vast"); await generate(seedWith("ever"));
    const bill = (await small()).find((i) => made(i.id))!, p = await pay(bill.id), now = () => practiceNowIfSigned(db(), p.id, c.clock.now) !== null;
    expect(p.practice_now).toBe(true);
    const row = (event: string, payload: object, about = bill.id) => () => { audit(db(), "system", event, about, payload as never, c.clock.now); };
    const hold = (id: string, other: string) => () => {
      const h = placeCloneHold(db(), { invoiceId: id, otherInvoiceId: other, proposalId: null }, c.clock.now); expect(h).toBe("held");
      expect(releaseCloneHolds(db(), { invoiceId: other, by: "Owner", how: "x" }, c.clock.now)).toHaveLength(1); };
    const cases: [string, () => void, boolean][] = [
      ...["blocked", "needs_review", "needs_vendor", "rejected", "something new"].flatMap((s): [string, () => void, boolean][] => [
        // Being new is no hold: an invoice that waited for its supplier alone leaves that wait. How it came in says whether that was all.
        [`to ${s}`, row("ap.status", { from: "ready", to: s }), false], [`from ${s}`, row("ap.status", { from: s, to: "ready" }), s === "needs_vendor"], [`came in ${s}`, row("ap.received", { status: s, read_again: true }), false]]),
      ["came in new, and nothing else", row("ap.received", { status: "needs_vendor", findings: [{ code: "new_supplier", level: "wait" }, { code: "x", level: "info" }], read_again: true }), true],
      ["came in new, with an account to ask after", row("ap.received", { status: "needs_vendor", findings: [{ code: "new_supplier", level: "wait" }, { code: "bank_details_changed", level: "wait" }], read_again: true }), false],
      ["expired and filed again", row("ap.status", { from: "waiting_cfo", to: "ready" }), true], ["paid", row("ap.status", { from: "waiting_cfo", to: "paid" }), true],
      ["a status row that says nothing", row("ap.status", {}), false], ["another invoice's hold", row("ap.status", { from: "ready", to: "blocked" }, "AP-9998"), true],
      ["a hold on its payment, released", hold(bill.id, "AP-9999"), false], ["a hold on another payment", hold("AP-9998", "AP-9999"), true],
      ["matched while its payment was under way", row("ap.clone_not_held", { other_invoice_id: "AP-9999" }), false],
      ["no row on how it came in", () => {
        for (const { name } of db().prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_log'").all() as { name: string }[]) db().exec(`DROP TRIGGER "${name}"`);
        db().prepare("UPDATE audit_log SET subject = 'AP-0' WHERE event = 'ap.received' AND subject = ?").run(bill.id); }, false],
    ];
    for (const [what, change, goes] of cases) {
      expect(now(), `before: ${what}`).toBe(true);
      db().exec("SAVEPOINT s"); change(); expect(now(), what).toBe(goes); db().exec("ROLLBACK TO s; RELEASE s");
    }
  });

  it("one a person corrected waits too: while it is held, once that is let go, and when a later check no longer says so", async () => {
    for (const [k, findings] of [[{ code: "corrected", level: "warn", detail: "x", cleared: "HC-1" }], [] as object[]].entries()) {
      await company(`gecorrigeerd-${k}`); await generate(seedWith(`fix-${k}`));
      const first = async () => (await get<{ practice_first?: string }>("/v1/engine")).practice_first, id = (await first())!;
      // Past the longest term a practice invoice gives, so it is never the day that is on it already.
      const due = new Date(c.clock.now.getTime() + 50 * 86_400_000).toISOString().slice(0, 10);
      const r = await c.req("POST", `/v1/engine/invoices/${id}/correction`, { key: A.session, body: { due_date: due } });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.invoice).toMatchObject({ status: "needs_review", payable: false }); expect(made(id)).toBe(1); expect(await first()).not.toBe(id);
      // As a clearing with the passkey leaves it, and as a row nobody marked: the log alone says it (the whole way: test/clear-corrected.test.ts).
      db().prepare("UPDATE ap_invoices SET status = 'ready', findings_json = ? WHERE id = ?").run(JSON.stringify(findings), id);
      expect(await first()).not.toBe(id);
      const p = await pay(id);
      expect(db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ? AND subject = ?").get(PRACTICE_PLANNED, p.id)).toEqual({ n: 0 });
      await waits(p);
    }
  });

  it("a practice copy of a person's own invoice, small and at the made-up bank, is signed once and paid, and is still no practice invoice of Purser's", async () => {
    await company("kopie", { told: true });
    const day = (n: number) => new Date(c.clock.now.getTime() + n * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
    const own = await upload(await pdfOf(["Molen Bloem B.V.", "Molenweg 4, 1012 AB Amsterdam", "INVOICE MB-2026-12", `Invoice date: ${day(-3)}`, `Due date: ${day(20)}`, "Subtotal EUR 300.00", "VAT 19% EUR 57.00", "Total due EUR 357.00", "IBAN: NL02 ABNA 0123 4567 89", "BIC: ABNANL2A", "Payment reference: MB-2026-12"].join("\n")));
    expect(own.status, "a real account is blocked").toBe("blocked");
    const r = await c.req("POST", "/v1/sandbox/copies", { key: A.session, body: { invoice_id: own.id } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const k = r.json.invoice as Bill; expect(k).toMatchObject({ status: "ready", total: "357.00", currency: "EUR" });
    expect((await get<{ practice_first?: string }>("/v1/engine")).practice_first).toBeUndefined();
    const p = await pay(k.id), rows = (event: string) => (db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ? AND subject IN (?, ?, ?)").get(event, own.id, k.id, p.id) as { n: number }).n;
    expect([rows(PRACTICE_MADE), rows(PRACTICE_PLANNED)]).toEqual([0, 0]);
    // Planned at the made-up bank: that alone does not make it one of Purser's.
    expect(recordPracticePlanned(db(), p.id, "simulated", c.clock.now)).toBe(false);
    await atOnce(p);
  });
});
