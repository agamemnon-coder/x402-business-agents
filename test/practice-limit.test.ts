// The practice limit (23 Dec 2026, src/policy/practiceAlone.ts), through the pilot's own routes with a real company's
// defaults: once an owner switched it on, a small invoice Purser made itself is paid with no signature at the made-up
// bank, and a big one waits for Face ID. Everything else is refused: before it is on, an invoice somebody uploaded with
// the same text, one a person touched, one asked for by a key, one planned at Airwallex, terms changed afterwards, a
// record that does not say it, a look-around session, a company that is no sandbox, and once the CFO signed a limit.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { USUAL_LAST_PAID, USUAL_MIN_PAID, usualBaseline } from "../src/policy/usualAmount.js";
import { companyStop, PRACTICE_NOT_THERE } from "../cloud/src/engine/awxWire.js";
import { audit } from "../src/audit/log.js";
import { PRACTICE_ALONE_LIMIT, PRACTICE_ALONE_MAX_PAYMENTS, PRACTICE_NOW_MAX_CENTS } from "../src/config/practice.js";
import type { DB } from "../src/db/open.js";
import { sandboxPdf } from "../src/engine/sandboxDocs.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { aloneLimitInForce } from "../src/policy/aloneLimit.js";
import { approveWithinLimit } from "../src/policy/approvals.js";
import { practiceAloneRefusal, practiceLimit, practiceLimitInForce, practiceRecordRefusal, PRACTICE_LIMIT_SOURCE, planPracticeAlone } from "../src/policy/practiceAlone.js";
import { PRACTICE_PLANNED } from "../src/policy/practiceNow.js";
import { policyApprovalCheck, WITHIN_LIMIT } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { generateBatch, onePersonMost, PACKS, pilotPack, pilotShape, SMALL_TOGETHER, totalOf, type SandboxInvoice } from "../src/sandbox/generator.js";
import { addPerson, ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type Bill = { id: string; status: string; vendor: string; invoice_no: string; total: string; currency: string; practice?: true; alone_limit: unknown };
type Paid = { proposal: { id: string; status: string; terms_sha256: string; challenge: string; practice_now?: true }; alone?: { limit: string; by: string; why: string }; settled?: { invoice_status: string } | null; alone_declined?: { by: string; why: string } };
let c: TestCloud, A: TestTenant, phone: FakeAuthenticator, slug = "";
const ledgers = new Map<string, DB>();
const db = () => ledgers.get(A.id)!;
const caps = { small: PRACTICE_ALONE_LIMIT.cents, big: PRACTICE_NOW_MAX_CENTS };
const company = async (name: string, pilot = true) => {
  slug = name; phone = new FakeAuthenticator("platform"); A = await c.tenant(name, pilot ? { pilot: true } : {});
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
};
const on = async (key = A.session) => c.req("POST", "/v1/sandbox/practice-limit", { key, body: {} });
const generate = async (seed: string) => { const r = await c.req("POST", "/v1/sandbox/generate", { key: A.session, body: { pack: "mixed", n: 10, seed } }); expect(r.status, JSON.stringify(r.json).slice(0, 300)).toBe(201); };
const ready = async () => ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json as { items: Bill[] }).items.filter((i) => i.status === "ready");
const cents = (i: Bill) => Math.round(Number(i.total) * 100);
const small = async () => (await ready()).filter((i) => i.practice && i.currency === "EUR" && cents(i) <= caps.small);
const big = async () => (await ready()).filter((i) => i.practice && cents(i) > 50_000).sort((a, b) => cents(b) - cents(a));
const pay = async (id: string, key = A.session) => { const r = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key, body: {} }); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json as unknown as Paid; };
const sent = (id: string) => (db().prepare("SELECT COUNT(*) AS n FROM transfers t JOIN proposals p ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id') WHERE p.proposal_id = ?").get(id) as { n: number }).n;
const waits = (r: Paid) => { expect(r.alone, JSON.stringify(r)).toBeUndefined(); expect(r.proposal.status).toBe("PENDING_APPROVAL"); expect(sent(r.proposal.id)).toBe(0); };

beforeAll(() => {
  c = testCloud({ engine: true, secureDefaults: true, onLedger: (id, l) => { ledgers.set(id, l); } });
  c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
  vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now });
});
afterAll(() => { vi.useRealTimers(); c.close(); });
vi.setConfig({ testTimeout: 120_000 });

describe("what the practice limit pays alone", () => {
  it("small ones of one pack with nobody touching them, one after the other; the big one asks for Face ID and is paid at once", async () => {
    await company("klein"); await generate("k-1");
    // Off, as every company starts: the same small invoice waits for the signature.
    const [first] = await small(); waits(await pay(first!.id));
    expect((await on()).json).toMatchObject({ state: "on", limit: { currency: "EUR", amount: "500.00" } });
    expect((await on()).json).toMatchObject({ state: "on" });
    expect(db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'practice.limit_on'").get()).toEqual({ n: 1 });
    expect((await c.req("GET", "/v1/engine", { key: A.session })).json).toMatchObject({ practice_limit: { currency: "EUR", amount: "500.00" } });
    // A second pack of which the four paid first leave the large one with one signature: a pack promises that of itself, not of two together.
    await generate("k-3");
    const bills = await small(); expect(bills.length).toBeGreaterThanOrEqual(3);
    for (const b of bills.slice(0, 4)) {
      const r = await pay(b.id);
      expect(r.alone, `${b.total}: ${JSON.stringify(r.alone_declined)}`).toMatchObject({ limit: "EUR 500.00" });
      expect(r.settled).toMatchObject({ invoice_status: "paid" }); expect(sent(r.proposal.id)).toBe(1);
      const row = JSON.parse((db().prepare("SELECT payload_json AS j FROM audit_log WHERE event = ? AND subject = ?").get(WITHIN_LIMIT, r.proposal.id) as { j: string }).j) as object;
      expect(row).toMatchObject({ limit_source: PRACTICE_LIMIT_SOURCE, method: "policy" });
    }
    const [b] = await big(); expect(b).toBeTruthy();
    const r = await pay(b!.id); waits(r); expect(r.proposal.practice_now).toBe(true);
    const a = await c.req("POST", `/v1/engine/proposals/${r.proposal.id}/approve`, { key: A.session, body: { terms_sha256: r.proposal.terms_sha256, credential: phone.sign({ challenge: r.proposal.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
    expect(a.json, JSON.stringify(a.json)).toMatchObject({ status: "approved", settled: { invoice_status: "paid" } });
  });

  it("every small one of a first pack is paid alone, whichever pack it is: the made-up bank has the money for all", async () => {
    for (const k of [1, 2, 3, 4, 5]) {
      await company(`alle-${k}`); await on(); await generate(`alle-${k}`);
      // One far above what the supplier usually asks goes to a person by its own check (unusual_amount): the page says so.
      const bills = (await small()).filter((b) => !(b as Bill & { findings: { code: string }[] }).findings.some((f) => f.code === "unusual_amount")); expect(bills.length).toBeGreaterThanOrEqual(3);
      for (const b of bills) { const r = await pay(b.id); expect(r.alone, `${k} ${b.total}: ${JSON.stringify(r.alone_declined)}`).toBeTruthy(); }
    }
  });

  it("is no limit of the company's: every other reader still sees none, and no setting is written", async () => {
    expect(practiceLimitInForce(db())).toMatchObject({ amount: "500.00" });
    expect(aloneLimitInForce(db())).toBeNull();
    expect(db().prepare("SELECT 1 FROM settings WHERE key = 'ap.alone_eur'").get()).toBeUndefined();
    expect((await ready()).every((i) => i.alone_limit === null)).toBe(true);
  });
});

describe("what it never pays", () => {
  it("an invoice somebody brought in, word for word a practice one: Face ID", async () => {
    await company("eigen"); await on();
    const today = c.clock.now.toISOString().slice(0, 10), of = (k: number) => pilotPack({ seed: `own-${k}`, pack: "mixed", n: 10, today, billTo: `${slug} test company` }, caps).find((i) => !i.expect.held && i.supplier.name === "Bergtex Textil GmbH" && totalOf(i) <= caps.small)!;
    const up = async (inv: SandboxInvoice) => {
      const r = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "x.pdf", mime: "application/pdf", base64: Buffer.from(await sandboxPdf(inv, `${slug} test company`)).toString("base64") } });
      expect(r.status, JSON.stringify(r.json)).toBeLessThan(300); return (r.json as { invoice: Bill }).invoice;
    };
    const own = await up(of(1)); expect(own).toMatchObject({ status: "ready" }); expect(own.practice).toBeUndefined();
    const r = await pay(own.id); waits(r);
    // Whoever asks code to approve it: the last check says no by itself, whatever the caller claims.
    const no = approveWithinLimit(db(), { proposalId: r.proposal.id, limit: PRACTICE_ALONE_LIMIT, rule: "x", agent: "payer" }, c.clock.now);
    expect(no).toMatchObject({ ok: false, reason: expect.stringMatching(/covers only an invoice Purser made itself/) });
    expect(planPracticeAlone(db(), r.proposal.id, own.id, "simulated", c.clock.now)).toBe(false);
  });

  it("one asked for by a key, and a line of a batch: Face ID", async () => {
    await company("sleutel"); await on(); await generate("key-1");
    const bills = await small();
    waits(await pay(bills[0]!.id, A.key));
    const r = await c.req("POST", "/v1/engine/batch", { key: A.session, body: { invoice_ids: [bills[1]!.id, bills[2]!.id] } });
    expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
    expect(db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ?").get(WITHIN_LIMIT)).toEqual({ n: 0 });
  });

  it("one planned at Airwallex or at a bank nobody can name, one a person touched, one over the count", async () => {
    await company("grens2"); await generate("edge-1");
    const [b, d] = await small(), r = await pay(b!.id), id = r.proposal.id; waits(r); await on();
    // Filed while it was off; what is asked now is only whether the limit covers it.
    expect(practiceAloneRefusal(db(), id)).toBeNull();
    const s = (f: () => void) => { db().exec("SAVEPOINT s"); f(); db().exec("ROLLBACK TO s; RELEASE s"); };
    const filed = await pay(d!.id); expect(filed.alone).toBeTruthy();
    for (const bank of ["airwallex", "", null]) expect(planPracticeAlone(db(), id, b!.id, bank, c.clock.now), String(bank)).toBe(false);
    expect(planPracticeAlone(db(), id, d!.id, "simulated", c.clock.now), "another invoice's payment").toBe(false);
    for (const event of ["ap.corrected", "ap.hold_cleared", "ap.duplicate_cleared", "ap.clone_released", "ap.words_released"])
      s(() => { audit(db(), "human", event, b!.id, { other: "AP-9999", twins: ["AP-9999"] }, c.clock.now); expect(practiceAloneRefusal(db(), id), event).toMatch(/as it was made/); });
    s(() => { audit(db(), "system", "ap.status", b!.id, { from: "ready", to: "blocked" }, c.clock.now); expect(practiceAloneRefusal(db(), id), "held once").not.toBeNull(); });
    s(() => { audit(db(), "system", PRACTICE_PLANNED, id, { bank: "simulated" }, c.clock.now); expect(practiceAloneRefusal(db(), id), "two rows").not.toBeNull(); });
    s(() => { for (let k = 0; k < PRACTICE_ALONE_MAX_PAYMENTS; k++) audit(db(), "system", WITHIN_LIMIT, `P-x${k}`, { limit_source: PRACTICE_LIMIT_SOURCE }, c.clock.now); expect(practiceAloneRefusal(db(), id)).toMatch(/the most for one company/); });
  });

  it("the execution guard: one cent changed, another bank in the record, another amount printed, or no switch in the log, and it does not stand", async () => {
    const id = (db().prepare("SELECT subject AS s FROM audit_log WHERE event = ?").get(WITHIN_LIMIT) as { s: string }).s;
    expect(policyApprovalCheck(db(), id, { signature: true })).toMatchObject({ ok: true, limit: { amount: "500.00" } });
    for (const { name } of db().prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_log'").all() as { name: string }[]) db().exec(`DROP TRIGGER "${name}"`);
    const bad = (what: string, f: () => void) => { db().exec("SAVEPOINT s"); f(); expect(policyApprovalCheck(db(), id, { signature: true }).ok, what).toBe(false); db().exec("ROLLBACK TO s; RELEASE s"); };
    const p = db().prepare("SELECT terms_json AS t FROM proposals WHERE proposal_id = ?").get(id) as { t: string }, t = JSON.parse(p.t) as Terms & { amount: string };
    const cent = { ...t, amount: (Number(t.amount) + 0.01).toFixed(2) } as Terms, h = termsHash(cent);
    bad("one cent", () => db().prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify(cent), id));
    bad("one cent, with every hash made to fit", () => {
      db().prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = ?").run(JSON.stringify(cent), h, id);
      db().prepare("UPDATE approvals SET approved_sha256 = ? WHERE proposal_id = ?").run(h, id);
      db().prepare("UPDATE audit_log SET payload_json = json_set(payload_json, '$.terms_sha256', ?) WHERE event IN (?, ?) AND subject = ?").run(h, WITHIN_LIMIT, PRACTICE_PLANNED, id);
    });
    bad("planned at Airwallex", () => db().prepare("UPDATE audit_log SET payload_json = json_set(payload_json, '$.bank', 'airwallex') WHERE event = ? AND subject = ?").run(PRACTICE_PLANNED, id));
    bad("no plan on record", () => db().prepare("DELETE FROM audit_log WHERE event = ? AND subject = ?").run(PRACTICE_PLANNED, id));
    bad("nobody made the document", () => db().prepare("DELETE FROM audit_log WHERE event = 'practice.made'").run());
    bad("never switched on", () => db().prepare("DELETE FROM audit_log WHERE event = 'practice.limit_on'").run());
    bad("named as another limit", () => db().prepare("UPDATE audit_log SET payload_json = json_set(payload_json, '$.limit_source', 'x') WHERE event = ? AND subject = ?").run(WITHIN_LIMIT, id));
    // And the rail: the same request is refused at Airwallex, whatever was approved.
    const rid = (JSON.parse(p.t) as { transfer_request_id: string }).transfer_request_id, stop = companyStop(db(), async () => null);
    expect(await stop("transfer", rid, "airwallex")).toBe(PRACTICE_NOT_THERE); expect(await stop("transfer", rid, "simulated")).toBeNull();
  });

  it("nothing at all once a CFO signed something about the company's own limit, and it cannot be switched on again", async () => {
    await company("cfo-limiet"); await on(); await generate("cfo-1");
    audit(db(), "human", "policy.changed", "ap.alone_eur", { to: "" }, c.clock.now);
    expect(practiceLimitInForce(db())).toBeNull();
    waits(await pay((await small())[0]!.id));
    expect((await on()).json).toMatchObject({ state: "own_limit" });
    expect(practiceLimitInForce(db())).toBeNull();
  });

  it("only an owner signed in with their passkey, in a sandbox company, switches it on", async () => {
    await company("wie");
    expect((await on(A.key)).status).toBe(403);
    expect((await c.req("POST", "/v1/sandbox/practice-limit", { body: {} })).status).toBe(401);
    expect(practiceLimitInForce(db())).toBeNull();
    await company("geen-zandbak", false);
    expect((await on()).status).toBe(403);
  });

  it("not from a session left open: a fresh passkey check, whatever the company chose; off again the same way", async () => {
    await company("oud");
    const t0 = c.clock.now;
    try {
      c.clock.now = new Date(t0.getTime() + 6 * 60_000); vi.setSystemTime(c.clock.now);
      const stale = await on();
      expect(stale.status).toBe(403); expect(stale.json.code).toBe("step_up_required");
      expect(practiceLimitInForce(db())).toBeNull();
      const fresh = await c.req("POST", "/v1/sandbox/practice-limit", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: {} });
      expect(fresh.json, JSON.stringify(fresh.json)).toMatchObject({ state: "on" });
    } finally { c.clock.now = t0; vi.setSystemTime(t0); }
  });

  it("approved by code while it was on, stopped, and off since: that approval stands as it was given; a new payment gets none", async () => {
    await company("toen"); await on(); await generate("t-1");
    const [a, b] = await small(), r = await pay(a!.id);
    expect(r.alone).toBeTruthy(); expect(practiceRecordRefusal(db(), r.proposal.id)).toBeNull();
    await c.req("POST", "/v1/sandbox/practice-limit", { key: A.session, body: { on: false } });
    expect(practiceLimit(db())).toBeNull(); expect(policyApprovalCheck(db(), r.proposal.id, { signature: true }).ok).toBe(true);
    waits(await pay(b!.id));
  });

  it("off: the next small one asks for the signature again, and on once more is a new switch in the log", async () => {
    await company("uit"); await on(); await generate("u-1");
    const [a, b] = await small();
    expect((await pay(a!.id)).alone).toBeTruthy();
    expect((await c.req("POST", "/v1/sandbox/practice-limit", { key: A.session, body: { on: false } })).json).toMatchObject({ state: "off" });
    expect((await c.req("GET", "/v1/engine", { key: A.session })).json.practice_limit).toBeUndefined();
    waits(await pay(b!.id));
    expect((await c.req("POST", "/v1/sandbox/practice-limit", { key: A.session, body: { on: false } })).json).toMatchObject({ state: "off" });
    expect(db().prepare("SELECT event FROM audit_log WHERE event LIKE 'practice.limit_%' ORDER BY seq").all()).toEqual([{ event: "practice.limit_on" }, { event: "practice.limit_off" }]);
    expect((await c.req("POST", "/v1/sandbox/practice-limit", { key: A.session, body: { on: "no" } })).status).toBe(400);
    expect((await on()).json).toMatchObject({ state: "on" }); expect(practiceLimitInForce(db())).not.toBeNull();
  });

  it("not an owner where a CFO approves: they give no signature, so they take none away", async () => {
    await company("met-cfo"); const cfo = await addPerson(c, "met-cfo", A.session, "cfo");
    expect((await on()).status).toBe(403); expect(practiceLimitInForce(db())).toBeNull();
    expect((await on(cfo.session)).json).toMatchObject({ state: "on" }); expect(practiceLimitInForce(db())).not.toBeNull();
    expect((await c.req("POST", "/v1/sandbox/practice-limit", { key: A.session, body: { on: false } })).status).toBe(403);
  });
});

describe("the pack a pilot gets", () => {
  it("holds small ones and a big one to see both ways, the traps it had, and no two alike", () => {
    for (const pack of PACKS) for (const n of [5, 10, 25]) for (let k = 0; k < 120; k++) {
      const o = { seed: `shape-${k}`, pack, n, today: "2026-12-23", billTo: "x" }, is = pilotPack(o, caps), what = `${pack} ${n} ${k}`, was = generateBatch(o);
      expect(is.length, what).toBe(n); expect(is, what).toEqual(pilotPack(o, caps));
      if (pack === "fraud_week") continue;
      const mine = is.filter((i) => i.supplier.name === "Bergtex Textil GmbH" && !i.expect.held && !i.fraud && i.doc === "invoice").map(totalOf), want = pilotShape(n);
      if (pack === "mixed") {
        expect(mine.filter((x) => x <= caps.small).length, what).toBeGreaterThanOrEqual(want.small);
        expect(mine.filter((x) => x > (n === 25 ? 149_999 : caps.small) && x <= caps.big).length, what).toBeGreaterThanOrEqual(want.big);
        // The first ten: what stops is a trap or another currency, never an ordinary bill.
        if (n === 10) expect(is.filter((i) => i.expect.held).map((i) => i.scenario).sort(), what).toEqual(["changed_iban", "duplicate", "foreign_currency", "urgent_email"]);
        // Every small one can be paid from the made-up bank's free money, so "switch on and pay" pays them all.
        if (n === 10) { const paid = is.filter((i) => !i.expect.held && i.currency === "EUR" && totalOf(i) <= caps.small).reduce((s, i) => s + totalOf(i), 0); expect(paid, what).toBeGreaterThan(0); expect(paid, what).toBeLessThanOrEqual(SMALL_TOGETHER); }
      }
      // One person signs each big one, whichever of the others were paid before it: never over the multiple that asks two (src/policy/usualAmount.ts).
      if (n <= 10 && pack === "mixed") for (const [k, x] of mine.entries()) for (let set = 0; x > caps.small && set < 1 << mine.length; set++) {
        const paid = mine.filter((_, j) => j !== k && set & (1 << j)).map((cents) => ({ cents, at: undefined })), usual = usualBaseline(paid, { last: USUAL_LAST_PAID, min: USUAL_MIN_PAID });
        if (usual && 2 * x > 3 * usual.med2) expect.fail(`${what}: ${x} after ${paid.map((p) => p.cents)} asks two people`);
      }
      expect(is.filter((i) => i.fraud).length, what).toBe(was.filter((i) => i.fraud).length);
      expect(new Set(mine).size, what).toBe(mine.length);
    }
  });

  // 24 Dec 2026: about 1 first pack in 75 had so many tiny bills that its big one asked for a second person, who is not there.
  it("never holds a bill the only person there cannot sign, in thousands of first packs", () => {
    const stuck: string[] = [];
    for (const today of ["2026-12-24", "2027-01-04"]) for (let k = 0; k < 3_000; k++) {
      const is = pilotPack({ seed: `fit-${k}`, pack: "mixed", n: 10, today, billTo: "x" }, caps), own = is.filter((i) => i.supplier.name === "Bergtex Textil GmbH" && !i.expect.held).map(totalOf);
      for (const [j, x] of own.entries()) { const most = onePersonMost(own.filter((_, q) => q !== j)); if (x > caps.small && most !== null && x > most) stuck.push(`${today} fit-${k}: ${x} over ${most}`); }
      if (is.filter((i) => !i.expect.held && i.currency === "EUR" && totalOf(i) <= caps.small).reduce((s, i) => s + totalOf(i), 0) > SMALL_TOGETHER) stuck.push(`${today} fit-${k}: the small ones together`);
      if (!own.some((x) => x > caps.small) || own.filter((x) => x <= caps.small).length < pilotShape(10).small || new Set(own).size !== own.length) stuck.push(`${today} fit-${k}: the shape`);
    }
    expect(stuck).toEqual([]);
  });
});
