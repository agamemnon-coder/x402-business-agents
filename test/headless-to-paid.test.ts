// From ask to paid, once (24 Dec 2026): an ask made twice under one Idempotency-Key is one ask, its own view says where
// the payment stands now (never "not paid" when the engine cannot be read), and both SDKs wait for it and check a
// webhook's signature. Nothing here approves. End to end: the supplier's agent files over A2A, the buyer's agent asks
// with the TypeScript client, a person files, the CFO signs, and the client hears "paid" with one payment at the bank.
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Purser, PurserError, verifyWebhook } from "../sdk/typescript/src/index.js";
import { MANUFACTURER } from "../src/config/payees.js";
import { ORIGIN, stepUpHeaders, testCloud, type TestTenant } from "./support/cloud.js";
import { invoiceOf, twoAgents, type TwoAgents } from "./support/twoAgents.js";

const STOCKLINE = { name: "Stockline Data GmbH", iban: "DE02120300000000202051", bic: "BYLADEM1001" };
const BERGTEX = { name: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic };
let w: TwoAgents, B: TestTenant, seq = 0;
beforeAll(async () => { w = await twoAgents("ask-to-paid"); B = await w.c.tenant("ask-other"); }, 120_000);
afterAll(() => w.c.close());

const terms = { key: "ap.alone_eur", to: "100.00", reason: "a test" };
const make = (key: string, idem: string | null, body: unknown = { kind: "limit_change", terms }) => w.c.req("POST", "/v1/headless/asks", { key, body, headers: { origin: "null-omit", ...(idem ? { "idempotency-key": idem } : {}) } });
const count = async (t: TestTenant) => (await w.c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM headless_asks WHERE tenant_id = ?", [t.id]))!.n;
const read = (key: string, id: string) => w.c.req("GET", `/v1/headless/asks/${id}`, { key });
/** An invoice filed by the supplier's agent, and its id at the company. */
const filedInvoice = async (no: string, price = "240.00", supplier = STOCKLINE) => {
  const key = await w.supplierKey(supplier.name);
  expect((await w.submit(key, invoiceOf(supplier, no, price), `m-${++seq}`)).result?.status.state).toBe("working");
  return (await w.invoices()).find((v) => v.invoice_no === no)!.id;
};
const file = async (id: string) => w.c.req("POST", `/v1/headless/asks/${id}/file`, { key: w.A.session, headers: await stepUpHeaders(w.c, w.A.session, w.A.ownerPasskey) });

describe("one Idempotency-Key, one ask", () => {
  it("the same key and body gives the first answer; another body is refused; two companies keep their own", async () => {
    const n = await count(w.A);
    const one = await make(w.buyerKey, "order-1"), two = await make(w.buyerKey, "order-1");
    expect([one.status, two.status]).toEqual([201, 201]);
    expect(two.json).toEqual(one.json);
    expect(two.res.headers.get("idempotent-replayed")).toBe("true");
    const other = await make(w.buyerKey, "order-1", { kind: "limit_change", terms: { ...terms, to: "200.00" } });
    expect(other.status).toBe(422);
    expect(other.json.error).toBe("This Idempotency-Key was used for another request. Use a new key; nothing was made.");
    expect(await count(w.A)).toBe(n + 1);
    const theirs = await make(B.session, "order-1");
    expect(theirs.status, JSON.stringify(theirs.json)).toBe(201);
    expect((theirs.json.ask as { id: string }).id).not.toBe((one.json.ask as { id: string }).id);
    // Another company's ask is not found, by its id or by the key it was made under.
    expect((await read(B.key, (one.json.ask as { id: string }).id)).status).toBe(404);
  });

  it("twenty equal requests at once make one ask", async () => {
    const n = await count(w.A);
    const all = await Promise.all(Array.from({ length: 20 }, () => make(w.buyerKey, "burst")));
    expect(all.filter((r) => r.status === 201).length).toBeGreaterThanOrEqual(1);
    expect(all.every((r) => r.status === 201 || r.status === 409)).toBe(true);
    expect(await count(w.A)).toBe(n + 1);
  });

  it("a sentence and a checkout too; a 429 says when to come back", async () => {
    const n = await count(w.A);
    for (let i = 0; i < 2; i++) expect((await w.c.req("POST", "/v1/talk", { key: w.buyerKey, body: { message: "rule: payments above €500 need me" }, headers: { origin: "null-omit", "idempotency-key": "talk-1" } })).status).toBe(200);
    expect(await count(w.A)).toBe(n + 1);
    let last = await make(B.session, null);
    for (let i = 0; i < 40 && last.status !== 429; i++) last = await make(B.session, null);
    expect(last.status).toBe(429);
    expect(Number(last.res.headers.get("retry-after"))).toBeGreaterThan(0);
    w.c.clock.now = new Date(w.c.clock.now.getTime() + 61_000);
  });
});

describe("a webhook's signature", () => {
  const secret = "whsec_test_not_a_real_one", body = JSON.stringify({ event: "payment.paid", data: { invoice_id: "AP-0001" } }), t = 1_766_570_400;
  const header = (b = body, at = t, s = secret) => `t=${at},v1=${createHmac("sha256", s).update(`${at}.${b}`).digest("hex")}`;
  it("is taken as sent, and refused for a changed byte, an old time, another secret or no header", async () => {
    const now = new Date((t + 60) * 1000);
    expect(await verifyWebhook(body, header(), secret, { now })).toBe(true);
    expect(await verifyWebhook(new TextEncoder().encode(body), header(), secret, { now })).toBe(true);
    for (const [b, h, s, at] of [
      [body.replace("AP-0001", "AP-0002"), header(), secret, now], [body, header(), "another", now], [body, null, secret, now], [body, "", secret, now], [body, "v1=ab", secret, now],
      [body, header().replace("t=1", "t=2"), secret, now], [body, `t=${t},v1=zz`, secret, now], [body, header(), "", now],
      [body, header(), secret, new Date((t + 301) * 1000)], [body, header(), secret, new Date((t - 301) * 1000)], [body, header(), secret, new Date("nonsense")],
    ] as const) expect(await verifyWebhook(b, h, s, { now: at }), `${String(h)} ${String(at)}`).toBe(false);
  });
  it("and no method of the client approves", () => {
    // The one name with such a word in it reads the log of approvals (GET, 25 Dec 2026).
    expect(Object.getOwnPropertyNames(Purser.prototype).filter((m) => /approv|sign|reject|release/i.test(m))).toEqual(["getApprovalLog"]);
  });
});

describe("where the payment stands", () => {
  it("null until a person files it, then the engine's word for it; unknown when it cannot be read", async () => {
    const inv = await filedInvoice("TOPAID-1", "1850.00", BERGTEX);
    const id = ((await make(w.buyerKey, null, { kind: "payment", terms: { invoice_id: inv } })).json.ask as { id: string }).id;
    expect((await read(w.buyerKey, id)).json.ask).toMatchObject({ status: "waiting", payment: null, status_words: "Waiting for a person to file it", executed: false });
    expect((await file(id)).status).toBe(200);
    const filed = (await read(w.buyerKey, id)).json.ask as { engine_proposal_id: string };
    expect(filed).toMatchObject({ status: "filed", executed: false, payment: { proposal_id: filed.engine_proposal_id, status: "waiting_for_cfo", status_words: "Waiting for the CFO's Face ID", paid: false } });
    // The list reads no engine: its rows say nothing about the payment.
    expect(((await w.c.req("GET", "/v1/headless/asks", { key: w.buyerKey })).json.asks as object[]).every((a) => !("payment" in a))).toBe(true);
    const engine = w.c.env.engine!;
    w.c.env.engine = (t) => ({ ...engine(t), proposal: async () => { throw new Error("the engine is away"); }, invoice: async () => { throw new Error("the engine is away"); } }) as ReturnType<typeof engine>;
    try {
      const away = (await read(w.buyerKey, id)).json.ask as { payment: { paid: unknown } };
      expect(away).toMatchObject({ payment: { status: "unknown", status_words: "Not known now, ask again" } });
      expect(away.payment.paid).toBeNull();
    } finally { w.c.env.engine = engine; }
  }, 60_000);
});

describe("signed, then cancelled by the CFO", () => {
  it("ends as cancelled, never paid, and waitForAsk comes back; unknown for as long as its payment may still be live", async () => {
    // The CFO chose a window, so an approved payment waits and can be cancelled in that time: by itself a sandbox payment goes out at once (src/policy/practiceNow.ts).
    const v = await twoAgents("ask-cancelled", { cloud: testCloud({ engine: true, tryIt: {}, secureDefaults: true }) });
    try {
      const key = await v.supplierKey(STOCKLINE.name), purser = new Purser({ baseUrl: ORIGIN, apiKey: v.buyerKey, retries: 0, fetch: (u, init) => v.c.fetch(u, init) });
      expect((await v.submit(key, invoiceOf(STOCKLINE, "TOPAID-3", "240.00"), "m-cancel")).result?.status.state).toBe("working");
      const w = (await v.c.req("POST", "/v1/engine/policy/cooldown", { key: v.A.session, body: { minutes: 5 } })).json.proposal as { id: string }; expect((await v.person.sign(w.id)).json).toMatchObject({ status: "approved" });
      const inv = (await v.invoices())[0]!.id, ask = await purser.ask("payment", { invoice_id: inv });
      const filed = await v.c.req("POST", `/v1/headless/asks/${ask.id}/file`, { key: v.A.session, headers: await stepUpHeaders(v.c, v.A.session, v.A.ownerPasskey) });
      const p = (filed.json.proposal as { id: string }).id;
      expect((await v.person.sign(p)).json).toMatchObject({ status: "approved", settled: null });
      expect((await purser.getAsk(ask.id)).payment).toMatchObject({ status: "being_paid", paid: false });
      const no = await v.c.req("POST", `/v1/engine/proposals/${p}/cancel`, { key: v.A.session, headers: await stepUpHeaders(v.c, v.A.session, v.A.ownerPasskey) });
      expect(no.status, JSON.stringify(no.json)).toBe(200);
      expect((await v.proposal(p)).status).toBe("NEEDS_REAPPROVAL");
      const done = await purser.waitForAsk(ask.id, { timeoutMs: 5_000, everyMs: 20 });
      expect(done.payment).toMatchObject({ proposal_id: p, status: "cancelled", status_words: "Cancelled; nothing was paid on this request", paid: false });
      expect(await v.paidCount()).toBe(0);
      // The engine's other words, each as it can stand: its invoice not given back yet is never "cancelled".
      const engine = v.c.env.engine!;
      const at = async (status: string, invoice: object) => {
        v.c.env.engine = (t) => ({ ...engine(t), proposal: async () => ({ id: p, status }), invoice: async () => invoice }) as unknown as ReturnType<typeof engine>;
        try { const x = (await purser.getAsk(ask.id)).payment!; return [x.status, x.paid]; } finally { v.c.env.engine = engine; }
      };
      const mine = { status: "waiting_cfo", proposal: { id: p } };
      expect(await at("EXECUTING", mine)).toEqual(["being_paid", false]);
      for (const s of ["NEEDS_REAPPROVAL", "SUPERSEDED"]) {
        expect(await at(s, mine)).toEqual(["unknown", null]);
        expect(await at(s, { status: "ready", proposal: null })).toEqual(["cancelled", false]);
        expect(await at(s, { status: "paid", proposal: { id: p } })).toEqual(["paid", true]);
      }
      expect(await at("SOMETHING_NEW", mine)).toEqual(["unknown", null]);
      // Its answer was lost, whatever its status says since: never failed, expired or not paid.
      for (const [status, again, want] of [["FAILED", "unknown", ["unknown", null]], ["FAILED", "mismatch", ["unknown", null]], ["EXPIRED", "unknown", ["unknown", null]], ["FAILED", "at_bank", ["being_paid", false]], ["FAILED", undefined, ["failed", false]]] as const) {
        v.c.env.engine = (t) => ({ ...engine(t), proposal: async () => ({ id: p, status, ...(again ? { again: { state: again } } : {}) }), invoice: async () => mine }) as unknown as ReturnType<typeof engine>;
        const got = await purser.getAsk(ask.id).then((x) => x.payment!).finally(() => { v.c.env.engine = engine; });
        expect([got.status, got.paid], `${status} ${again}`).toEqual(want); if (want[1] === null) expect(got.status_words).toMatch(/may have been paid.*looks at the bank/);
      }
    } finally { v.c.close(); }
  }, 120_000);
});

describe("end to end: ask twice, pay once", () => {
  it("the buyer's agent asks with the client, a person files, the CFO signs, and waitForAsk says paid", async () => {
    const inv = await filedInvoice("TOPAID-2");
    let lose = true;
    const purser = new Purser({ baseUrl: ORIGIN, apiKey: w.buyerKey, retries: 0, fetch: async (u, init) => {
      const res = await w.c.fetch(u, init);
      // The first answer to the ask is lost on its way back.
      if (lose && u.endsWith("/v1/headless/asks") && init?.method === "POST") { lose = false; throw new TypeError("connection reset"); }
      return res;
    } });
    const n = await count(w.A), paidBefore = await w.paidCount();
    await expect(purser.ask("payment", { invoice_id: inv }, { idempotencyKey: "po-7788" })).rejects.toThrow("connection reset");
    const ask = await purser.ask("payment", { invoice_id: inv }, { idempotencyKey: "po-7788" });
    expect(await count(w.A)).toBe(n + 1);
    await expect(purser.waitForAsk(ask.id, { timeoutMs: 120, everyMs: 20 })).rejects.toMatchObject({ code: "wait_timeout" } satisfies Partial<PurserError>);
    let done: string | null = null;
    const waiting = purser.waitForAsk(ask.id, { timeoutMs: 60_000, everyMs: 50 }).then((a) => { done = String(a.payment?.status); return a; });
    const filed = await file(ask.id);
    expect(filed.status, JSON.stringify(filed.json)).toBe(200);
    const p = (filed.json.proposal as { id: string }).id;
    const terms_sha256 = (await w.proposal(p)).terms_sha256;
    const cent = await w.person.sign(p, { terms_sha256: `${terms_sha256.slice(0, -1)}${terms_sha256.endsWith("0") ? "1" : "0"}` });
    expect(cent.json, JSON.stringify(cent.json)).toMatchObject({ status: "refused" });
    await new Promise((r) => { setTimeout(r, 200); });
    expect([done, await w.paidCount()]).toEqual([null, paidBefore]);
    expect((await w.person.sign(p)).status).toBe(200);
    expect(await waiting).toMatchObject({ id: ask.id, executed: false, payment: { proposal_id: p, status: "paid", status_words: "Paid (test money)", paid: true } });
    expect(await w.paidCount()).toBe(paidBefore + 1);
  }, 120_000);
});
