// "Practise with two people" (24 Dec 2026; src/policy/practiceTwo.ts, src/engine/host.ts practiceCopy, POST
// /v1/sandbox/copies { two_people: true }): one practice copy that needs two people's passkeys whatever its amount.
// Refusals first: one signature, the same person twice (also with a second key), whoever proposed it, code alone, a
// changed row, anything that is not a practice copy, a bill the checks hold, a company with one signer, a payment that
// is already filed. Then that it is paid after two, and that the company's signed policy is untouched.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DB } from "../src/db/open.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { audit } from "../src/audit/log.js";
import { EngineHost } from "../src/engine/host.js";
import { approveWithinLimit, beginExecution, WITHIN_LIMIT } from "../src/policy/approvals.js";
import { fourEyes } from "../src/policy/fourEyes.js";
import { PRACTICE_TWO, practiceTwoAsked, recordPracticeTwo } from "../src/policy/practiceTwo.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, ORIGIN, RP, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const REAL = "NL02ABNA0123456789";
const day = (add: number) => new Date(Date.now() + add * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
let amounts = 0;
/** Each bill its own amount: two of one amount are held as a possible double, which is not what is asked here. */
const sum = () => { const net = 30_000 + 4_100 * ++amounts, f = (x: number) => (x / 100).toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ","); return { net: f(net), vat: f(net * 0.19), total: f(net * 1.19) }; };
const bill = (vendor: string, no: string, iban = REAL, { net, vat, total } = sum()) => [
  vendor, "Molenweg 4, 1012 AB Amsterdam", `INVOICE ${no}`, `Invoice date: ${day(-3)}`, `Due date: ${day(20)}`,
  `Subtotal EUR ${net}`, `VAT 19% EUR ${vat}`, `Total due EUR ${total}`, `IBAN: ${iban.replace(/(.{4})/g, "$1 ").trim()}`, "BIC: ABNANL2A", `Payment reference: ${no}`,
].join("\n");
interface Inv { id: string; status: string; payable: boolean; proposal: unknown; practice_copy?: { of?: string; id?: string; two_people?: true } }
interface Prop { id: string; challenge: string; terms_sha256: string }

const ledgers = new Map<string, DB>();
let c: TestCloud, S: TestTenant, ONE: TestTenant, second: TestPerson;
const mine = new FakeAuthenticator("platform"), spare = new FakeAuthenticator("platform"), theirs = new FakeAuthenticator("platform"), only = new FakeAuthenticator("platform");
let counter = 0;
const sign = (k: FakeAuthenticator, challenge: string) => k.sign({ challenge, origin: ORIGIN, rpId: RP, counter: ++counter });
const db = () => ledgers.get(S.id)!;
async function enrol(session: string, k: FakeAuthenticator, by?: FakeAuthenticator, add = false): Promise<void> {
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: session, ...(add ? { body: { add: true } } : {}) });
  const credential = k.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
  let r = await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential } });
  if (r.status === 409 && by) r = await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential, endorsement: sign(by, (r.json.endorse as { challenge: string }).challenge) } });
  expect(r.status, JSON.stringify(r.json)).toBeLessThan(300);
}
const upload = async (t: TestTenant, text: string, name: string): Promise<Inv> => {
  const r = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: `${name}.pdf`, base64: Buffer.from(await pdfOf(text)).toString("base64") } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.invoice as Inv;
};
const copy = (t: { session: string }, id: string, two = true) => c.req("POST", "/v1/sandbox/copies", { key: t.session, body: { invoice_id: id, ...(two ? { two_people: true } : {}) } });
const pay = (t: { session: string }, id: string) => c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: t.session, body: {} });
const approve = (session: string, k: FakeAuthenticator, p: Prop) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: session, body: { terms_sha256: p.terms_sha256, credential: sign(k, p.challenge) } });
const read = async (t: TestTenant, id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: t.session })).json.items as Inv[]).find((x) => x.id === id)!;
const terms = (id: string) => JSON.parse((db().prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as Record<string, unknown>;
const marks = (d: DB) => (d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ?").get(PRACTICE_TWO) as { n: number }).n;
const transfers = () => (db().prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;
const policy = () => JSON.stringify(db().prepare("SELECT key, value FROM settings ORDER BY key").all());
let n = 0;
/** A practice copy for two people, with its payment filed. */
const filed = async (): Promise<{ inv: Inv; k: Inv; p: Prop }> => {
  const no = `TW-2026-${++n}`, inv = await upload(S, bill(`Molen Bloem ${n} B.V.`, no), no);
  const made = await copy(S, inv.id);
  expect(made.status, JSON.stringify(made.json)).toBe(201);
  const k = made.json.invoice as Inv, r = await pay(S, k.id);
  expect(r.json.proposal, JSON.stringify(r.json)).toBeTruthy();
  return { inv, k, p: r.json.proposal as Prop };
};

beforeAll(async () => {
  c = testCloud({ engine: true, onLedger: (t, d) => { ledgers.set(t, d); } });
  c.env.approvalKeyCoolingHours = 0;
  S = await c.tenant("two", { pilot: true });
  ONE = await c.tenant("one", { pilot: true });
  second = await addPerson(c, "two", S.session, "owner", "Second Owner");
  await enrol(S.session, mine);
  await enrol(S.session, spare, mine, true);
  await enrol(second.session, theirs, mine);
  await enrol(ONE.session, only);
}, 120_000);
afterAll(() => c.close());

describe("refused", { timeout: 60_000 }, () => {
  it("one signature: it waits, nothing is paid; the same person again, with the same key or another, is not a second person", async () => {
    const { k, p } = await filed();
    const before = transfers();
    expect((await approve(S.session, mine, p)).json).toMatchObject({ status: "cosigned" });
    for (const key of [mine, spare]) {
      const r = await approve(S.session, key, p);
      expect(["approved", "cosigned"]).not.toContain(r.json.status);
      expect(JSON.stringify(r.json)).toMatch(/second person/);
    }
    expect(await read(S, k.id)).toMatchObject({ status: "waiting_cfo" });
    expect(db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id)).toEqual({ status: "PENDING_APPROVAL" });
    expect(transfers()).toBe(before);
  });

  it("the person on record as the proposer, as one of the two (Purser files these itself; pressing the button is not proposing)", async () => {
    const { p } = await filed();
    const name = (db().prepare("SELECT label FROM passkeys WHERE credential_id = ?").get(theirs.credentialId) as { label: string }).label;
    db().prepare("UPDATE proposals SET created_by = ? WHERE proposal_id = ?").run(name, p.id);
    expect(JSON.stringify((await approve(second.session, theirs, p)).json)).toMatch(/proposed .* cannot approve it/);
    expect(db().prepare("SELECT COUNT(*) AS n FROM cosignatures WHERE proposal_id = ?").get(p.id)).toEqual({ n: 0 });
  });

  it("a row edited to drop the second person no longer matches what is signed", async () => {
    const { p } = await filed();
    expect(terms(p.id).two_people).toEqual({ rule: "practice_two" });
    const { two_people: _gone, ...less } = terms(p.id);
    db().prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify(less), p.id);
    expect(["approved", "cosigned"]).not.toContain((await approve(S.session, mine, p)).json.status);
    expect(db().prepare("SELECT COUNT(*) AS n FROM cosignatures WHERE proposal_id = ?").get(p.id)).toEqual({ n: 0 });
    // Even read without the signed line, the copy's own record still asks for two.
    const row = db().prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { kind: string; terms_json: string };
    expect(fourEyes(db(), row as never)).toBe(true);
  });

  it("anything that is not a practice copy: an invoice with a test account, a copy asked of itself, an unknown one, a live company", async () => {
    const m = marks(db());
    const plain = await upload(S, bill("Zoutmeer B.V.", "ZM-2026-2", "NL91ABNA0417164300"), "plain");
    expect((await copy(S, plain.id)).json).toMatchObject({ code: "copy_not_needed" });
    expect(() => recordPracticeTwo(db(), plain.id, "u", new Date())).toThrow(/not a practice copy/);
    expect((await copy(S, "AP-999999")).status).toBe(404);
    const { k } = await filed();
    expect((await copy(S, k.id)).json).toMatchObject({ code: "copy_of_copy" });
    expect(marks(db())).toBe(m + 1);
    const L = await c.tenant("live-two");
    const live = await upload(L, bill("Molen Live B.V.", "ML-1"), "live");
    expect((await copy(L, live.id)).json).toMatchObject({ code: "not_sandbox" });
    expect(marks(ledgers.get(L.id)!)).toBe(0);
  });

  it("a bill the checks hold: no copy, and it does not become payable", async () => {
    const held = await upload(S, bill("Bergtex Textil GmbH", "BTX-2026-72"), "held");
    const m = marks(db());
    expect((await copy(S, held.id)).json).toMatchObject({ code: "copy_held" });
    expect(marks(db())).toBe(m);
    expect(await read(S, held.id)).toMatchObject({ status: held.status, payable: false, proposal: null });
    expect((await pay(S, held.id)).status).toBe(409);
  });

  it("the original, which stays blocked after its copy was made for two", async () => {
    const { inv } = await filed();
    expect(await read(S, inv.id)).toMatchObject({ status: "blocked", payable: false, proposal: null });
    expect((await pay(S, inv.id)).status).toBe(409);
  });

  it("a company with one signer: it says a second person is needed, and makes nothing", async () => {
    const inv = await upload(ONE, bill("Molen Solo B.V.", "MS-1"), "solo");
    const r = await copy(ONE, inv.id);
    expect([r.status, r.json.code]).toEqual([409, "needs_second_person"]);
    expect((await read(ONE, inv.id)).practice_copy).toBeUndefined();
    // The ordinary copy is still there for them.
    expect((await copy(ONE, inv.id, false)).status).toBe(201);
  });

  it("a copy whose payment is already filed; and { two_people: false }, which would read as a way back", async () => {
    const inv = await upload(S, bill("Molen Laat B.V.", "LT-1"), "late");
    const k = (await copy(S, inv.id, false)).json.invoice as Inv;
    expect((await pay(S, k.id)).json.proposal).toBeTruthy();
    expect((await copy(S, inv.id)).json).toMatchObject({ code: "copy_filed" });
    expect(() => recordPracticeTwo(db(), k.id, "u", new Date())).toThrow(/filed already/);
    expect(practiceTwoAsked(db(), k.id)).toBe(false);
    expect((await c.req("POST", "/v1/sandbox/copies", { key: S.session, body: { invoice_id: inv.id, two_people: false } })).status).toBe(400);
  });
});

describe("the execution guard, whoever edits rows", { timeout: 60_000 }, () => {
  const run = (id: string) => { try { beginExecution(db(), id, () => {}, c.clock.now); return "ran"; } catch (e) { return (e as Error).message; } };
  const forge = (id: string, method: string) => {
    const { terms_sha256: hash } = db().prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
    db().prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'forged', ?, ?, ?)").run(id, hash, method, hash.slice(0, 8), c.clock.now.toISOString());
    db().prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
    return hash;
  };

  it("one valid signature and an APPROVED row: refused, nothing runs", async () => {
    const { p } = await filed();
    expect((await approve(S.session, mine, p)).json).toMatchObject({ status: "cosigned" });
    forge(p.id, "passkey");
    expect(run(p.id)).toMatch(/2 different people, and 1 verifies/);
    expect(db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id)).toEqual({ status: "APPROVED" });
  });

  it("an approval by code: refused", async () => {
    const { p } = await filed();
    const hash = forge(p.id, "policy");
    audit(db(), "system", WITHIN_LIMIT, p.id, { terms_sha256: hash, agent: "payer" }, c.clock.now);
    expect(run(p.id)).toMatch(/two people/);
  });
});

describe("two people practise", { timeout: 60_000 }, () => {
  it("both sign the same terms and it is paid; the company's policy is as it was", async () => {
    const was = policy(), changes = db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'policy.changed'").get();
    const { k, p } = await filed();
    expect((await approve(S.session, mine, p)).json).toMatchObject({ status: "cosigned" });
    expect((await approve(second.session, theirs, p)).json).toMatchObject({ status: "approved" });
    // The cancel window over, the payment runs, once.
    c.clock.now = new Date(c.clock.now.getTime() + 11 * 60_000);
    for (let i = 0; i < 3; i++) await c.env.engine!(S.id).sync();
    expect(await read(S, k.id)).toMatchObject({ status: "paid" });
    expect(db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id)).toEqual({ status: "EXECUTED" });
    expect(db().prepare("SELECT approver FROM approvals WHERE proposal_id = ?").get(p.id)).toMatchObject({ approver: expect.stringContaining(" + ") as string });
    expect((await read(S, k.id)).practice_copy).toMatchObject({ two_people: true });
    expect(policy()).toBe(was);
    expect(db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'policy.changed'").get()).toEqual(changes);
  });

  it("only that copy: another one is signed by one person; an unfiled one-person copy may be tightened, and never loosened", async () => {
    const inv = await upload(S, bill("Molen Eén B.V.", "EN-1"), "een");
    const k = (await copy(S, inv.id, false)).json.invoice as Inv;
    const p = (await pay(S, k.id)).json.proposal as Prop;
    expect(terms(p.id).two_people).toBeUndefined();
    expect((await approve(S.session, mine, p)).json).toMatchObject({ status: "approved" });
    const next = await upload(S, bill("Molen Later B.V.", "LA-1"), "later");
    const q = (await copy(S, next.id, false)).json.invoice as Inv;
    const tight = await copy(S, next.id);
    expect([tight.status, (tight.json.invoice as Inv).id]).toEqual([200, q.id]);
    expect((await copy(S, next.id, false)).json.invoice).toMatchObject({ practice_copy: { two_people: true } });
    expect(terms(((await pay(S, q.id)).json.proposal as Prop).id).two_people).toEqual({ rule: "practice_two" });
  });
});

// Last: from here on this company lets code pay alone up to 5,000.
describe("a limit to pay alone does not reach it", { timeout: 60_000 }, () => {
  it("code refuses it for the two people, and it waits for them", async () => {
    setSystemDefaultAloneLimit(db(), "5000.00", c.clock.now);
    const { k, p } = await filed();
    expect(await read(S, k.id)).toMatchObject({ status: "waiting_cfo" });
    const why = approveWithinLimit(db(), { proposalId: p.id, limit: { currency: "EUR", amount: "5000.00" }, rule: "test", agent: "agent:test" }, c.clock.now);
    expect(why).toMatchObject({ ok: false, reason: expect.stringMatching(/two/) as string });
    expect(db().prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.id)).toEqual({ status: "PENDING_APPROVAL" });
  });

  it("a request cut off after the copy was filed: the copy has its record already, and asking again gives the same one", async () => {
    const inv = await upload(S, bill("Molen Kapot B.V.", "KP-1"), "kapot");
    const cut = vi.spyOn(EngineHost.prototype as unknown as { cashOf: () => Promise<null> }, "cashOf").mockRejectedValueOnce(new Error("the bank does not answer"));
    expect((await copy(S, inv.id)).status).toBeGreaterThanOrEqual(400);
    cut.mockRestore();
    const k = (await read(S, inv.id)).practice_copy!.id!;
    expect(practiceTwoAsked(db(), k)).toBe(true);
    expect((await copy(S, inv.id)).json.invoice).toMatchObject({ id: k, practice_copy: { two_people: true } });
    expect(terms(((await pay(S, k)).json.proposal as Prop).id).two_people).toEqual({ rule: "practice_two" });
  });
});

describe("two accounts are not always two people", { timeout: 60_000 }, () => {
  it("one name on both: refused before a copy is made that nobody could finish", async () => {
    const T = await c.tenant("same-name", { pilot: true });
    const was = (await c.req("GET", "/v1/me", { key: T.session })).json as { user?: { name?: string }; name?: string };
    const name = was.user?.name ?? was.name ?? "Owner";
    const twin = await addPerson(c, "same-name", T.session, "owner", `${name} (Finance)`);
    const a = new FakeAuthenticator("platform"), b = new FakeAuthenticator("platform");
    await enrol(T.session, a); await enrol(twin.session, b, a);
    const inv = await upload(T, bill("Molen Naam B.V.", "NM-1"), "naam");
    expect((await copy(T, inv.id)).json, JSON.stringify(was)).toMatchObject({ code: "needs_second_person" });
  });
});
