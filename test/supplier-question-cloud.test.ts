// The question to a supplier over a company's own engine (cloud/src/questions.ts; docs/supplier-questions.md). Refusals
// first: who may say it, whose invoice it is, a double press, a third time, a day that is none. Then that a whole round of
// asking, matching and closing changes nothing in the engine; then the good way from a wrong total to one payment, with
// the CFO's passkey, on the stand-in bank; then the night and Christmas on a fixed clock. The rules: supplier-question.test.ts.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ASK_JS } from "../cloud/src/consoleQuestion.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { noteEngineCompany, runAutopilot } from "../cloud/src/edge/autopilot.js";
import { closeEnded } from "../cloud/src/questions.js";
import type { DB } from "../src/db/open.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, boundProof, listedSession, ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = "2026-12-23T10:00:00.000Z", ledgers = new Map<string, DB>();
let c: TestCloud, A: TestTenant, B: TestTenant, seq = 0;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date(NOW));
  c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } });
  c.clock.now = new Date(NOW);
  A = await c.tenant("northwind"); B = await c.tenant("bravo");
}, 120_000);
afterAll(() => { c.close(); vi.useRealTimers(); });

/** Moves both clocks, and signs the owners in again: a session lives a quarter of an hour. */
const at = async (iso: string) => { c.clock.now = new Date(iso); vi.setSystemTime(c.clock.now); for (const t of [A, B]) t.session = await listedSession(c, { tenantId: t.id, userId: t.owner, role: "owner" }); };
const ON_FILE = "DE89 3704 0044 0532 0130 00", OTHER = "DE02 1203 0000 0000 2020 51";
/** A bill of the supplier on file: net and VAT 19%, and the total as told. */
const bill = (no: string, o: { total?: string; iban?: string; vendor?: string; due?: string; net?: number; currency?: string; foot?: string; date?: string } = {}) => {
  const net = o.net ?? 300, vat = Math.round(net * 19) / 100, cur = o.currency ?? "EUR ";
  return [o.vendor ?? "Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", `INVOICE ${no}`, `Invoice date: ${o.date ?? "21 December 2026"}`, `Due date: ${o.due ?? "31 January 2027"}`,
    `Subtotal ${cur}${net.toFixed(2)}`, `VAT 19% ${cur}${vat.toFixed(2)}`, `Total due ${cur}${o.total ?? (net + vat).toFixed(2)}`, `IBAN: ${o.iban ?? ON_FILE}`, "BIC: COBADEFFXXX", `Payment reference: ${no}`, ...(o.foot ? [o.foot] : [])].join("\n");
};
interface Inv { id: string; status: string; payable: boolean; findings: { code: string; level: string; message: string }[]; proposal: { id: string; status: string } | null }
interface Cand { id: string; invoice_no: string; currency: string; total: string; received_at: string | null; points: { code: string; fits: boolean | null }[] }
interface Q { on: boolean; draft: { nl: { subject: string; body: string }; en: { subject: string; body: string } } | null; why_not: string | null; gap: string | null; asked: { n: number; lang: string; codes: string[]; asked_at: string; asked_by_name: string | null; ask_again_on: string; due: boolean; closed_at: string | null; closed_why: string | null; answer_invoice_id: string | null }[]; candidates: Cand[]; others: Cand[] }
const upload = async (text: string, t: TestTenant = A): Promise<Inv> => {
  const r = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: `b${++seq}.pdf`, base64: (await pdfOf(text)).toString("base64") } });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json.invoice as Inv;
};
const invoices = async (t: TestTenant = A) => (await c.req("GET", "/v1/engine/invoices", { key: t.session })).json.items as Inv[];
const inv = async (id: string, t: TestTenant = A) => (await invoices(t)).find((x) => x.id === id)!;
const look = async (id: string, key = A.session) => (await c.req("GET", `/v1/invoices/${id}/question`, { key })).json as unknown as Q;
const say = (id: string, body: unknown = { act: "asked", lang: "nl" }, key = A.session) => c.req("POST", `/v1/invoices/${id}/question`, { key, body });
const open = async (key = A.session) => (await c.req("GET", "/v1/questions", { key })).json.items as { invoice_id: string; vendor: string; invoice_no: string; n: number; asked_at: string; asked_by_name: string | null; ask_again_on: string; due: boolean; answer: string[] }[];
const rows = (id: string) => c.env.sql.all<{ tenant_id: string; n: number; codes: string; asked_by: string; ask_again_on: string; closed_at: string | null; closed_by: string | null; closed_why: string | null; answer_invoice_id: string | null }>("SELECT * FROM supplier_questions WHERE invoice_id = ? ORDER BY tenant_id, n", [id]);
const no = (id: string, reason: string) => c.req("POST", `/v1/engine/invoices/${id}/do-not-pay`, { key: A.session, body: { reason } });
/** Every row of the company's engine, whatever the table. */
const money = (t: TestTenant) => { const db = ledgers.get(t.id)!, tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((x) => x.name); expect(tables).toEqual(expect.arrayContaining(["ap_invoices", "proposals", "transfers", "audit_log"])); return Object.fromEntries(tables.map((n) => [n, JSON.stringify(db.prepare(`SELECT * FROM "${n}"`).all())])); };

describe("refused", { timeout: 60_000 }, () => {
  it("a key, a reader, an accountant and a sign-in that only reads: 403, and no row", async () => {
    const x = await upload(bill("SQ-1", { total: "392.00" }));
    expect(x).toMatchObject({ status: "blocked" });
    const keys = [A.key, (await c.req("POST", "/v1/keys", { key: A.session, body: { name: "a", scopes: ["read", "ap"] } })).json.api_key as string].filter(Boolean);
    const via = await listedSession(c, { tenantId: A.id, userId: A.owner, role: "owner", via: "oidc" });
    for (const key of [...keys, via, (await addPerson(c, "northwind", A.session, "viewer")).session, (await addPerson(c, "northwind", A.session, "accountant")).session]) for (const body of [{ act: "asked" }, { act: "close" }]) expect((await say(x.id, body, key)).status).toBe(403);
    expect(await rows(x.id)).toEqual([]);
    // The accountant reads it: pressing is what they may not.
    expect((await look(x.id, (await addPerson(c, "northwind", A.session, "accountant", "Second books")).session)).draft).not.toBeNull();
  });

  it("another company: 404, an empty list, and its own invoice of the same id stays its own", async () => {
    const x = (await invoices()).find((i) => i.status === "blocked")!;
    expect((await say(x.id)).status).toBe(200);
    if (!(await invoices(B)).some((i) => i.id === x.id)) for (const r of [await c.req("GET", `/v1/invoices/${x.id}/question`, { key: B.session }), await say(x.id, { act: "asked" }, B.session), await say(x.id, { act: "close" }, B.session)]) expect(r.status).toBe(404);
    expect(await open(B.session)).toEqual([]);
    // Both companies count their invoices the same way: the same id, and two questions that know nothing of each other.
    const y = await upload(bill("SQ-101", { total: "999.00" }), B);
    expect(y.id).toBe(x.id);
    expect((await look(y.id, B.session)).asked).toEqual([]);
    expect((await say(y.id, { act: "asked", lang: "en" }, B.session)).status).toBe(200);
    expect((await rows(x.id)).map((r) => r.tenant_id).sort()).toEqual([A.id, B.id].sort());
    expect((await open()).map((i) => i.invoice_no)).toEqual(["SQ-1"]); expect((await open(B.session)).map((i) => i.invoice_no)).toEqual(["SQ-101"]);
    expect((await say(y.id, { act: "close" }, B.session)).status).toBe(200);
    expect((await open()).map((i) => i.invoice_no)).toEqual(["SQ-1"]);
  });

  it("a double press writes one row; before its day it is already asked, and a third time never", async () => {
    const x = await upload(bill("SQ-2", { net: 310, total: "400.00" }));
    const two = await Promise.all([say(x.id), say(x.id)]);
    expect(two.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(two.find((r) => r.status === 409)!.json.code).toBe("already_asked");
    expect(await rows(x.id)).toHaveLength(1);
    expect((await look(x.id)).draft).toBeNull();
    await at("2026-12-31T10:00:00.000Z");
    const second = await look(x.id);
    expect(second.asked[0]).toMatchObject({ n: 1, due: true, asked_by_name: "Owner", ask_again_on: "2026-12-31" });
    expect(second.draft!.nl.body).toContain("Op 23 december 2026 vroegen wij om een verbeterde versie van factuur SQ-2");
    const more = await Promise.all([say(x.id), say(x.id)]);
    expect(more.map((r) => r.status).sort()).toEqual([200, 409]);
    for (const day of ["2026-12-31T10:05:00.000Z", "2027-02-01T10:00:00.000Z"]) { await at(day); expect((await say(x.id)).json.code).toBe("after_second"); expect((await look(x.id)).draft).toBeNull(); }
    expect((await rows(x.id)).map((r) => r.n)).toEqual([1, 2]);
    await at(NOW);
  });

  it("nothing to ask: no draft, a code, and no row", async () => {
    const changed = await upload(bill("SQ-3", { net: 320, total: "444.00", iban: OTHER })), fine = await upload(bill("SQ-4", { net: 321 }));
    for (const [x, why] of [[changed, "account_or_sender"], [fine, "not_held"]] as const) {
      expect(await look(x.id)).toMatchObject({ on: true, draft: null, why_not: why, gap: null, asked: [], candidates: [], others: [] });
      expect(await say(x.id)).toMatchObject({ status: 409, json: { code: "not_askable" } });
      expect(await say(x.id, { act: "close" })).toMatchObject({ status: 409, json: { code: "not_open" } });
      expect(await rows(x.id)).toEqual([]);
    }
  });

  it("while the supplier's agent has an open correction of it", async () => {
    const x = await upload(bill("SQ-5", { net: 330, total: "450.00" }));
    expect((await look(x.id)).draft).not.toBeNull();
    await c.env.sql.run("INSERT INTO a2a_corrections (tenant_id, id, counterparty, old_task_id, old_invoice_id, new_task_id, reason, created_at) VALUES (?, 'cor_test', 'ben', 'tsk_a', ?, 'tsk_b', 'x', ?)", [A.id, x.id, NOW]);
    try { expect(await look(x.id)).toMatchObject({ draft: null, why_not: "correction" }); expect((await say(x.id)).json.code).toBe("not_askable"); } finally { await c.env.sql.run("DELETE FROM a2a_corrections WHERE id = 'cor_test'", []); }
  });

  it("a day that is none, today, or more than 60 days ahead", async () => {
    const x = await upload(bill("SQ-6", { net: 340, total: "460.00" }));
    for (const ask_again_on of ["2026-02-30", "2026-12-23", "2026-12-01", "2027-02-22"]) expect(await say(x.id, { act: "asked", ask_again_on }), ask_again_on).toMatchObject({ status: 400 });
    expect(await rows(x.id)).toEqual([]);
    expect((await say(x.id, { act: "asked", ask_again_on: "2027-02-21" })).status).toBe(200);
    expect((await rows(x.id))[0]).toMatchObject({ ask_again_on: "2027-02-21", codes: '["sum_mismatch"]' });
    // Closed by a person, it is not asked again as if new.
    expect(((await say(x.id, { act: "close" })).json as unknown as Q).asked[0]).toMatchObject({ closed_why: "by_person" });
    expect(await rows(x.id)).toMatchObject([{ closed_by: A.owner, closed_why: "by_person" }]);
    expect((await say(x.id)).json.code).toBe("not_open");
    expect((await say(x.id, { act: "close" })).json.code).toBe("not_open");
  });

  it("the three files name no mail provider and no route that proposes, batches, approves, releases or pays", () => {
    const code = (f: string) => readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    const files = ["src/ap/supplierQuestion.ts", "cloud/src/questions.ts", "cloud/src/consoleQuestion.ts"].map((f) => [f, code(f)] as const);
    for (const [f, s] of files) expect(s, f).not.toMatch(/\/(?:pay|propose|batch|approve|release[a-z-]*|hold-cleared|rejection|sync)\b(?!-)|\.(?:propose|proposeBatch|approve|doNotPay|rejectInvoice|clearInvoiceHold|releaseHold|paySigned|sync|upload)\(|resend|sendgrid|postmark|mailgun|graph\.microsoft|gmail|smtp|sendMail|env\.mail|outbound|alerts/i);
    // The page alone calls the one route that ends the old invoice, once, and only from a press.
    expect(files.map(([, s]) => (s.match(/do-not-pay/g) ?? []).length)).toEqual([0, 0, 1]);
    expect(ASK_JS).not.toMatch(/fetch\(|innerHTML|credentials\./);
    expect(files[1]![1]).toContain('Pick<EngineApi, "invoice" | "invoices" | "peers">');
  });
});

describe("what is not an answer, and that nothing in the engine changes", { timeout: 90_000 }, () => {
  it("one that was there before it was asked is an answer too; another supplier, a changed account, a refused one, one of another company are none", async () => {
    const early = await upload(bill("SQ-10", { net: 400, total: "500.00" })), first = await upload(`${bill("SQ-10", { net: 400 })}\nFirst try`);
    await at("2026-12-23T10:01:00.000Z");
    expect((await say(early.id)).status).toBe(200);
    await at("2026-12-24T09:00:00.000Z");
    const none = async (what: string) => expect((await look(early.id)).candidates, what).toEqual([]);
    expect(first.findings.some((f) => f.code === "duplicate")).toBe(true);
    expect((await look(early.id)).candidates.map((x) => x.id), "it came in after the invoice, before anybody said that they asked").toEqual([first.id]);
    expect((await no(first.id, "not this one")).status).toBe(200); await none("and it was refused");
    await upload(bill("SQ-10", { net: 400, total: "500.00", vendor: "Stockline Data GmbH", iban: OTHER, foot: "Two" })); await none("another supplier with the same number and total");
    await upload(bill("SQ-10", { net: 400, iban: OTHER, foot: "Three" })); await none("a changed account");
    const refused = await upload(bill("SQ-10", { net: 400, foot: "Four" }));
    expect((await look(early.id)).candidates.map((x) => x.id)).toEqual([refused.id]);
    expect((await no(refused.id, "not this one either")).status).toBe(200); await none("a refused one");
    await upload(bill("SQ-10", { net: 400, foot: "Five" }), B); await none("one of another company");
    // More than one: both are shown, none is chosen.
    const a = await upload(bill("SQ-10", { net: 400, foot: "Six" })), b = await upload(bill("SQ-10", { net: 400, total: "501.00", foot: "Seven" }));
    const two = (await look(early.id)).candidates;
    expect(two.map((x) => [x.id, x.points])).toEqual([[a.id, [{ code: "sum_mismatch", fits: true }]], [b.id, [{ code: "sum_mismatch", fits: false }]]]);
    expect((await open()).find((x) => x.invoice_id === early.id)!.answer).toEqual([a.id, b.id]);
  });

  it("the wrong total again without its parts: could not be checked, never 'fits now'", async () => {
    await at("2026-12-24T09:00:30.000Z");
    const parts = /^(?:Subtotal|VAT 19%) .*\n/gm, old = await upload(bill("SQ-15", { net: 700, total: "868.00" }));
    expect((await say(old.id)).status).toBe(200);
    await at("2026-12-24T09:00:40.000Z");
    const same = await upload(bill("SQ-15", { net: 700, total: "868.00", foot: "Again" }).replace(parts, "")), alone = await upload(bill("SQ-15", { net: 700, foot: "Once more" }).replace(parts, ""));
    expect((await look(old.id)).candidates.map((x) => [x.id, x.total, x.points])).toEqual([[same.id, "868.00", [{ code: "sum_mismatch", fits: null }]], [alone.id, "833.00", [{ code: "sum_mismatch", fits: null }]]]);
  });

  it("the day came and there is nothing left to ask by mail: no draft, and Home does not say 'ask again'", async () => {
    const old = await upload(bill("SQ-16", { net: 430, total: "540.00", date: "22 December 2026" })), mine = async () => (await open()).find((x) => x.invoice_id === old.id)!;
    expect((await say(old.id, { act: "asked", ask_again_on: "2026-12-28" })).status).toBe(200);
    await at("2026-12-28T09:00:00.000Z");
    expect((await mine()).due).toBe(true);
    await c.env.sql.run("INSERT INTO a2a_corrections (tenant_id, id, counterparty, old_task_id, old_invoice_id, new_task_id, reason, created_at) VALUES (?, 'cor_late', 'ben', 'tsk_c', ?, 'tsk_d', 'x', ?)", [A.id, old.id, NOW]);
    try {
      expect(await look(old.id)).toMatchObject({ draft: null, why_not: "correction", asked: [{ due: true }] });
      expect((await mine()).due).toBe(false); expect((await say(old.id)).json.code).toBe("not_askable");
    } finally { await c.env.sql.run("DELETE FROM a2a_corrections WHERE id = 'cor_late'", []); }
    await at("2026-12-24T09:00:50.000Z");
  });

  it("asking, looking, matching and closing leave invoices, proposals, payouts and the audit log as they were", async () => {
    const old = await upload(bill("SQ-11", { net: 410, total: "490.00" })), other = await upload(bill("SQ-12", { net: 411, date: "14 December 2026" }));
    const before = money(A);
    await say(old.id); await look(old.id); await open(); await look(other.id); await say(old.id); await say(old.id, { act: "close" }); await closeEnded(c.env.sql, A.id, await c.env.engine!(A.id).invoices(), c.clock.now);
    expect(money(A)).toEqual(before);
  });

  it("others: this supplier's later invoices under another number, for a person to point at", async () => {
    const old = await upload(bill("SQ-13", { net: 420, total: "530.00" }));
    expect((await say(old.id)).status).toBe(200);
    await at("2026-12-24T09:01:00.000Z");
    const next = await upload(bill("SQ-14", { net: 421, total: "531.00" }));
    const q = await look(old.id);
    expect(q.candidates).toEqual([]);
    expect(q.others.find((v) => v.id === next.id)).toEqual({ id: next.id, invoice_no: "SQ-14", currency: "EUR", total: "531.00", received_at: expect.stringContaining("2026-12-24"), status: "blocked", unsure: false, other_bill: false, points: [{ code: "sum_mismatch", fits: false }] });
  });
});

describe("the good way", { timeout: 120_000 }, () => {
  it("a wrong total, the mail, the answer, the old one ended, the owner's passkey, the CFO's passkey: paid once, and the old one never", async () => {
    await at("2026-12-28T10:00:00.000Z");
    const cfo = new FakeAuthenticator("platform"), s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: cfo.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    const old = await upload(bill("SQ-20", { date: "23 December 2026", net: 500, total: "630.00" })), q = await look(old.id);
    expect(q).toMatchObject({ on: true, why_not: null, gap: "35.00", asked: [], candidates: [] });
    expect(q.draft!.nl.body).toContain("Op factuur SQ-20 van 23 december 2026 staat een subtotaal van EUR 500,00 en EUR 95,00 btw. Samen is dat EUR 595,00, maar het totaal zegt EUR 630,00.");
    expect(q.draft!.en.body).toContain("northwind test company");
    expect((await say(old.id)).json).toMatchObject({ draft: null, why_not: "already_asked", asked: [{ n: 1, asked_by_name: "Owner", due: false, ask_again_on: "2027-01-05" }] });

    await at("2026-12-29T10:00:00.000Z");
    const right = await upload(bill("SQ-20", { date: "23 December 2026", net: 500 }));
    expect(right.status).toBe("blocked");
    expect((await look(old.id)).candidates).toEqual([{ id: right.id, invoice_no: "SQ-20", currency: "EUR", total: "595.00", received_at: expect.stringContaining("2026-12-29"), status: "blocked", unsure: false, other_bill: false, points: [{ code: "sum_mismatch", fits: true }] }]);
    expect((await open()).find((x) => x.invoice_id === old.id)).toMatchObject({ due: false, answer: [right.id] });

    // The one press that ends the old invoice: the route that exists. The new one is not ready and not payable by it.
    expect((await no(old.id, `replaced by ${right.id}`)).status).toBe(200);
    const waits = await inv(right.id);
    expect(waits).toMatchObject({ status: "needs_review", payable: false }); expect(waits.findings.filter((f) => f.level === "review").map((f) => f.code)).toEqual(["rejected_before"]);
    expect((await c.req("POST", `/v1/engine/invoices/${right.id}/pay`, { key: A.session, body: {} })).status).not.toBe(200);
    expect((await no(old.id, "again")).status).toBe(409);
    expect((await open()).some((x) => x.invoice_id === old.id)).toBe(false);
    expect((await look(old.id)).asked[0]).toMatchObject({ closed_why: "not_paid", answer_invoice_id: right.id });
    await closeEnded(c.env.sql, A.id, await c.env.engine!(A.id).invoices(), c.clock.now);
    expect(await rows(old.id)).toMatchObject([{ closed_why: "not_paid", closed_by: null, answer_invoice_id: right.id }]);

    const note = "it is the corrected invoice we asked for", proof = await boundProof(c, A.session, A.ownerPasskey, { action: "clear_hold", target: right.id, text: note });
    expect((await c.req("POST", `/v1/engine/invoices/${right.id}/hold-cleared`, { key: A.session, body: { note, ...proof } })).status).toBe(200);
    expect(await inv(right.id)).toMatchObject({ status: "ready", payable: true });
    const p = (await c.req("POST", `/v1/engine/invoices/${right.id}/pay`, { key: A.session, body: {} })).json.proposal as { id: string; terms_sha256: string; challenge: string };
    // While it waits for its signature that press does not end it: nobody loses a payment that is under way.
    expect((await inv(right.id)).status).toBe("waiting_cfo"); expect((await no(right.id, `replaced by ${old.id}`)).status).toBe(409);
    expect((await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: cfo.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } })).json.status).toBe("approved");
    for (let i = 0; i < 4 && (await inv(right.id)).status !== "paid"; i++) { c.clock.now = new Date(c.clock.now.getTime() + 60_000); await c.env.engine!(A.id).sync(); }
    expect([(await inv(right.id)).status, (await inv(old.id)).status]).toEqual(["paid", "rejected"]);
    const db = ledgers.get(A.id)!;
    expect((db.prepare("SELECT COUNT(*) AS n FROM transfers WHERE invoice_no LIKE 'SQ-20%'").get() as { n: number }).n).toBe(1);
    expect((db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE terms_json LIKE ?").get(`%${old.id}%`) as { n: number }).n).toBe(0);
    for (const x of ["pay", "do-not-pay"]) expect((await c.req("POST", `/v1/engine/invoices/${old.id}/${x}`, { key: A.session, body: x === "pay" ? {} : { reason: "again" } })).status).not.toBe(200);
    // Nor does it once it is paid.
    expect((await no(right.id, `replaced by ${old.id}`)).status).toBe(409);
  });
});

describe("the night, and Christmas", { timeout: 90_000 }, () => {
  it("the day is a bank day, the question is due on it and not before, and is gone once the invoice is not held", async () => {
    await at("2026-12-24T10:00:00.000Z");
    const x = await upload(bill("SQ-30", { net: 600, total: "777.00", due: "20 February 2027" })), mine = async () => (await open()).find((i) => i.invoice_id === x.id);
    await say(x.id);
    expect((await rows(x.id))[0]!.ask_again_on).toBe("2027-01-04"); // 28, 29, 30, 31 December, 4 January
    for (const [day, due] of [["2026-12-28T09:00:00Z", false], ["2027-01-03T22:30:00Z", false], ["2027-01-03T23:30:00Z", true]] as const) { await at(day); expect((await mine())!.due, day).toBe(due); }
    expect((await no(x.id, "we found it elsewhere")).status).toBe(200);
    expect(await mine()).toBeUndefined();
  });

  it("the night closes what ended; one that cannot costs the company nothing, nor the others", async () => {
    for (const t of [A, B]) await noteEngineCompany(c.env.sql, t.id, c.clock.now);
    const x = (await c.env.sql.all<{ invoice_id: string }>("SELECT invoice_id FROM supplier_questions WHERE tenant_id = ? AND closed_at IS NULL", [A.id])).map((r) => r.invoice_id), held = await inv(x[0]!);
    expect(held).toBeDefined();
    const sql = c.env.sql, broken = new Proxy(sql, { get: (o, k) => { const f = Reflect.get(o, k) as (...a: unknown[]) => unknown; return typeof f !== "function" ? f : (q: unknown, ...a: unknown[]) => (typeof q === "string" && q.includes("supplier_questions") ? Promise.reject(new Error("the table is away")) : f.call(o, q, ...a)); } });
    const night = await runAutopilot(broken, c.env.engine as (t: string) => EngineApi, { now: c.clock.now });
    expect([night.done.sort(), night.failed]).toEqual([[A.id, B.id].sort(), []]);
    // Nor does one that never answers.
    await sql.run("DELETE FROM autopilot_runs", []);
    const silent = new Proxy(sql, { get: (o, k) => { const f = Reflect.get(o, k) as (...a: unknown[]) => unknown; return typeof f !== "function" ? f : (q: unknown, ...a: unknown[]) => (typeof q === "string" && q.includes("supplier_questions") ? new Promise(() => undefined) : f.call(o, q, ...a)); } });
    const slow = await runAutopilot(silent, c.env.engine as (t: string) => EngineApi, { now: c.clock.now, timeoutMs: 3_000 });
    expect([slow.done.sort(), slow.failed]).toEqual([[A.id, B.id].sort(), []]);
    const digests = async () => (await sql.all<{ status: string; digest_json: string }>("SELECT status, digest_json FROM autopilot_runs WHERE day = ?", [night.day])).map((r) => [r.status, r.digest_json.length > 50]);
    expect(await digests()).toEqual([["done", true], ["done", true]]);
    const before = await rows((await sql.all<{ invoice_id: string }>("SELECT invoice_id FROM supplier_questions WHERE tenant_id = ? AND closed_at IS NULL AND invoice_id IN (SELECT invoice_id FROM supplier_questions)", [A.id])).at(-1)!.invoice_id);
    expect(before.every((r) => r.closed_at === null || r.tenant_id !== A.id)).toBe(true);
    await at("2027-01-05T03:00:00.000Z");
    await runAutopilot(sql, c.env.engine as (t: string) => EngineApi, { now: c.clock.now });
    const status = new Map((await invoices()).map((i) => [i.id, i.status])), left = await sql.all<{ invoice_id: string; closed_why: string | null }>("SELECT invoice_id, closed_why FROM supplier_questions WHERE tenant_id = ? AND closed_why IS NOT 'by_person'", [A.id]);
    for (const r of left) expect(r.closed_why === null, `${r.invoice_id} ${status.get(r.invoice_id)} ${r.closed_why}`).toBe(["blocked", "needs_review", "needs_vendor"].includes(status.get(r.invoice_id)!) );
  });
});

describe("the number a mail may not repeat", { timeout: 60_000 }, () => {
  it("a link, or the account of the invoice itself, as the invoice's number: the mail names the day alone", async () => {
    // The account's last four are shown by the engine of a sandbox company only, so there the second is known to be one.
    const S = await c.tenant("charlie", { sandbox: true });
    for (const [t, no] of [[A, "bergtex24.de/1"], [S, "bergtex24.de/1"], [S, "0532013000"]] as const) {
      const x = await upload(bill(no, { net: 350, total: "480.00" }), t), q = await look(x.id, t.session);
      expect((await c.env.engine!(t.id).invoice(x.id))!.invoice_no, no).toBe(no);
      expect(q.draft!.nl.subject, no).toBe("Jullie factuur van 21 december 2026: het bedrag klopt niet");
      expect(JSON.stringify(q.draft), no).not.toMatch(/bergtex|0532013000/i);
    }
  });
});
