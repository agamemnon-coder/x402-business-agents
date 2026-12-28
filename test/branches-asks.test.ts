// The refusals of an ask (cloud/src/headless/asks.ts): what an AI, a chat or a key may not do, and what the signed-in CFO's
// filing refuses before the engine is asked for anything. After each refusal the ask still waits and nothing was filed.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Caller, Scope } from "../cloud/src/auth.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { ASK_DAYS, ASKS_PER_HOUR_PER_COMPANY, ASKS_PER_MINUTE, createAsk, fileAsk, HeadlessRefused, listAsks, oneAsk, proposerOf, rejectAsk, waitingCount, type AskRow, type FileEnv } from "../cloud/src/headless/asks.js";
import { TenantDb } from "../cloud/src/tenant.js";
import type { AskKind, AskSource } from "../src/headless/terms.js";
import { ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NEXT_SHA = "a".repeat(64);
const PROPOSAL = { id: "P-1", terms_sha256: NEXT_SHA, status: "PENDING_APPROVAL" };
const PAY = { invoice_id: "AP-0004" };
const LIMIT = { key: "ap.alone_eur", to: "500.00", reason: "fewer small signatures" };

let c: TestCloud, A: TestTenant, B: TestTenant;
let called: { method: string; args: unknown[] }[];
let answers: Record<string, unknown>;
beforeEach(async () => {
  c = testCloud();
  A = await c.tenant("alpha");
  B = await c.tenant("bravo");
  called = [];
  answers = {
    invoice: { id: "AP-0004", total: "1850.00" }, propose: { ok: true, proposal: PROPOSAL }, emergencyStop: { ok: true, proposal: PROPOSAL },
    changeSecurity: { ok: true, applied: [], proposed: [LIMIT], proposal: PROPOSAL }, invoices: [],
  };
});
afterEach(() => c.close());

/** A company's engine that records what it was asked and answers from `answers`. */
const engine = new Proxy({} as EngineApi, { get: (_t, m) => async (...args: unknown[]) => { called.push({ method: String(m), args }); const a = answers[String(m)]; if (a instanceof Error) throw a; return typeof a === "function" ? (a as () => unknown)() : a; } });
const caller = (t: TestTenant, o: Partial<Caller> = {}): Caller => ({ tenantId: t.id, kind: "session", principal: t.owner, user: t.owner, scopes: new Set<Scope>(["read", "approve"]), role: "cfo", ...o }) as Caller;
const fileEnv = (o: Partial<FileEnv> = {}): FileEnv => ({ engine: () => engine, freshPasskey: async () => true, displayName: "The CFO", stopped: async () => null, beforePay: async () => {}, ...o });
const create = (kind: AskKind, terms: unknown, o: { by?: string; t?: TestTenant; source?: AskSource } = {}) => createAsk(c.env.sql, { tenantId: (o.t ?? A).id, kind, terms, source: o.source ?? "api", by: o.by ?? "key:k1", now: c.clock.now, origin: ORIGIN });
const file = (id: string, o: { who?: Caller | null; env?: FileEnv } = {}) => fileAsk(c.env.sql, o.who === undefined ? caller(A) : o.who, id, c.clock.now, ORIGIN, o.env ?? fileEnv());
const stored = async (id: string) => (await c.env.sql.first<AskRow>("SELECT * FROM headless_asks WHERE id = ?", [id]))!;
const count = async (t = A) => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM headless_asks WHERE tenant_id = ?", [t.id]))!.n;
const refusal = async (p: Promise<unknown>) => { const e = await p.then(() => null, (x: unknown) => x); expect(e).toBeInstanceOf(HeadlessRefused); return { status: (e as HeadlessRefused).status, code: (e as HeadlessRefused).code }; };
/** Refused with this code, and the ask is as it was: waiting, no proposal, nobody's name on it. */
async function stillWaits(id: string, p: Promise<unknown>, code: string) {
  expect(await refusal(p)).toEqual({ status: 409, code });
  expect(await stored(id)).toMatchObject({ status: "waiting", engine_proposal_id: null, filed_by: null, filed_at: null });
}

describe("making an ask", () => {
  it("refuses an unknown kind, an unknown channel and terms that do not fit; nothing is written", async () => {
    expect(await refusal(create("approve" as AskKind, PAY))).toEqual({ status: 400, code: "bad_kind" });
    expect(await refusal(create("payment", PAY, { source: "fax" as AskSource }))).toEqual({ status: 400, code: "bad_source" });
    expect(await refusal(create("payment", { ...PAY, approved: true }))).toEqual({ status: 400, code: "invalid_terms" });
    expect(await count()).toBe(0);
  });

  it(`holds one key to ${ASKS_PER_MINUTE} a minute: the next writes nothing; another key and another company still ask`, async () => {
    for (let i = 0; i < ASKS_PER_MINUTE; i++) await create("payment", PAY);
    expect(await refusal(create("payment", PAY))).toEqual({ status: 429, code: "rate_limited" });
    expect(await count()).toBe(ASKS_PER_MINUTE);
    await create("payment", PAY, { by: "key:k2" });
    await create("payment", PAY, { t: B });
    expect([await count(), await count(B)]).toEqual([ASKS_PER_MINUTE + 1, 1]);
  });

  it(`holds one company to ${ASKS_PER_HOUR_PER_COMPANY} an hour over all its keys; another company is not held`, async () => {
    for (let i = 0; i < ASKS_PER_HOUR_PER_COMPANY; i++) await create("payment", PAY, { by: `key:n${i % 20}` });
    expect(await refusal(create("payment", PAY, { by: "key:fresh" }))).toEqual({ status: 429, code: "rate_limited" });
    expect(await count()).toBe(ASKS_PER_HOUR_PER_COMPANY);
    await create("payment", PAY, { t: B, by: "key:fresh" });
    expect(await count(B)).toBe(1);
  }, 30_000);

  it("names who asked: the caller, else the channel, else unknown", () => {
    expect(proposerOf(caller(A, { kind: "key", principal: "k9" }))).toBe("key:k9");
    expect(proposerOf(null, "slack:T1")).toBe("channel:slack:T1");
    expect(proposerOf(null)).toBe("channel:unknown");
  });
});

describe("who may file or reject", () => {
  it("nobody signed in, a key and a session without a person are session_only; a person who may not approve is cfo_only; the engine is never asked", async () => {
    const { id } = await create("payment", PAY);
    const nobody: (Caller | null)[] = [null, caller(A, { kind: "key" }), caller(A, { user: null })];
    for (const who of nobody) {
      expect(await refusal(file(id, { who }))).toEqual({ status: 403, code: "session_only" });
      expect(await refusal(rejectAsk(c.env.sql, who, id, c.clock.now, ORIGIN))).toEqual({ status: 403, code: "session_only" });
    }
    const clerk = caller(A, { scopes: new Set<Scope>(["read", "ap"]), role: "clerk" });
    expect(await refusal(file(id, { who: clerk }))).toEqual({ status: 403, code: "cfo_only" });
    expect(await refusal(rejectAsk(c.env.sql, clerk, id, c.clock.now, ORIGIN))).toEqual({ status: 403, code: "cfo_only" });
    expect(called).toEqual([]);
    expect((await stored(id)).status).toBe("waiting");
  });

  it("another company's CFO finds no such ask, and neither does anyone with an id that is not one", async () => {
    const { id } = await create("payment", PAY);
    expect(await refusal(file(id, { who: caller(B) }))).toEqual({ status: 404, code: "not_found" });
    expect(await refusal(rejectAsk(c.env.sql, caller(B), id, c.clock.now, ORIGIN))).toEqual({ status: 404, code: "not_found" });
    expect(await refusal(oneAsk(new TenantDb(c.env.sql, A.id), "hk_1' OR 1=1"))).toEqual({ status: 404, code: "not_found" });
    expect(await listAsks(new TenantDb(c.env.sql, B.id), ORIGIN, c.clock.now)).toEqual([]);
    expect(called).toEqual([]);
    expect((await stored(id)).status).toBe("waiting");
  });
});

describe("filing a payment ask", () => {
  it("files the engine's own proposal as an outside ask, and links the approval screen; nothing is approved", async () => {
    const { id } = await create("payment", PAY);
    const totals: string[][] = [];
    const out = await file(id, { env: fileEnv({ beforePay: async (t) => { totals.push(t); } }) });
    expect(totals).toEqual([["1850.00"]]);
    expect(called).toEqual([{ method: "invoice", args: ["AP-0004"] }, { method: "propose", args: ["AP-0004", { channel: "ask", key_id: id }] }]);
    expect(out).toMatchObject({ ask: { status: "filed", executed: false, engine_proposal_id: "P-1" }, proposal: PROPOSAL, approve_link: `${ORIGIN}/approve/P-1` });
    expect(await stored(id)).toMatchObject({ status: "filed", filed_by: A.owner, engine_proposal_id: "P-1" });
    // Filed once: again is refused, and the engine is not asked again.
    expect(await refusal(file(id))).toEqual({ status: 409, code: "decided" });
    expect(await refusal(rejectAsk(c.env.sql, caller(A), id, c.clock.now, ORIGIN))).toEqual({ status: 409, code: "decided" });
    expect(called).toHaveLength(2);
  });

  it("refuses a lapsed ask, on the minute it lapses", async () => {
    const { id } = await create("payment", PAY);
    c.clock.now = new Date(c.clock.now.getTime() + ASK_DAYS * 86_400_000);
    await stillWaits(id, file(id), "expired");
    expect(called).toEqual([]);
    const db = new TenantDb(c.env.sql, A.id);
    expect((await listAsks(db, ORIGIN, c.clock.now, "expired")).map((x) => x.id)).toEqual([id]);
    expect(await listAsks(db, ORIGIN, c.clock.now, "waiting")).toEqual([]);
  });

  it("refuses where the company's payments are on its own computer, during the emergency stop, and for an invoice the engine does not have", async () => {
    const { id } = await create("payment", PAY);
    const { engine: _none, ...noEngine } = fileEnv();
    await stillWaits(id, file(id, { env: noEngine }), "runner_only");
    await stillWaits(id, file(id, { env: fileEnv({ stopped: async () => "the emergency stop is on" }) }), "emergency_stop");
    expect(called).toEqual([]);
    answers.invoice = null;
    await stillWaits(id, file(id), "no_invoice");
    expect(called.map((x) => x.method)).toEqual(["invoice"]);
  });

  it("stops at the gates before Pay, and at the engine's own refusal", async () => {
    const { id } = await create("payment", PAY);
    await stillWaits(id, file(id, { env: fileEnv({ beforePay: async () => { throw new HeadlessRefused(409, "over_cap", "over the pilot's cap"); } }) }), "over_cap");
    expect(called.map((x) => x.method)).toEqual(["invoice"]);
    answers.propose = { ok: false, reason: "held for a person" };
    await stillWaits(id, file(id), "engine_refused");
  });

  it("never pays from an AI's own terms or a merchant's checkout", async () => {
    const extracted = await create("payment", { extracted: { supplier_name: "Molen De Hoop GmbH", iban: "DE89 3704 0044 0532 0130 00", amount_cents: 185_000, currency: "EUR", invoice_no: "MH-1" } });
    const acp = await create("payment", { acp: { checkout_session_id: "cs_1", merchant: "Molen De Hoop GmbH", total_cents: 185_000, currency: "EUR", items: [{ id: "tent", quantity: 1 }] } }, { source: "acp" });
    await stillWaits(extracted.id, file(extracted.id), "needs_invoice");
    await stillWaits(acp.id, file(acp.id), "acp_not_payable");
    expect(called).toEqual([]);
  });

  it("rejected by someone else while the engine was filing it: the rejection stands", async () => {
    const { id } = await create("payment", PAY);
    answers.propose = async () => { await rejectAsk(c.env.sql, caller(A), id, c.clock.now, ORIGIN); return { ok: true, proposal: PROPOSAL }; };
    expect(await refusal(file(id))).toEqual({ status: 409, code: "decided" });
    expect(await stored(id)).toMatchObject({ status: "rejected", decided_by: A.owner, engine_proposal_id: null, filed_by: null });
  });
});

describe("filing a stop, a limit, a rule or a supplier", () => {
  it("the stop is for all agents at once, on, in the CFO's name; one agent's pause and the engine's refusal leave it waiting", async () => {
    const one = await create("pause_agent", { agent: "payer", reason: "odd payments" });
    await stillWaits(one.id, file(one.id), "one_agent");
    expect(called).toEqual([]);
    const all = await create("pause_agent", { agent: "all", reason: "odd payments" });
    answers.emergencyStop = { ok: false, reason: "it is on already" };
    await stillWaits(all.id, file(all.id), "engine_refused");
    answers.emergencyStop = { ok: true, proposal: PROPOSAL };
    called = [];
    expect(await file(all.id)).toMatchObject({ ask: { status: "filed" }, proposal: { id: "P-1" } });
    expect(called).toEqual([{ method: "emergencyStop", args: [true, "The CFO", A.owner] }]);
  });

  it("a looser limit needs a fresh passkey and becomes a proposal to sign", async () => {
    const { id } = await create("limit_change", LIMIT);
    answers.changeSecurity = { ok: false, code: "fresh_passkey_required", reason: "confirm with your passkey first" };
    await stillWaits(id, file(id, { env: fileEnv({ freshPasskey: async () => false }) }), "fresh_passkey");
    expect(called).toEqual([{ method: "changeSecurity", args: [[{ key: LIMIT.key, to: LIMIT.to }], { by: "The CFO", byId: A.owner, freshPasskey: false }] }]);
    answers.changeSecurity = { ok: false, code: "bad_value", reason: "over the most Purser takes" };
    await stillWaits(id, file(id), "engine_refused");
    answers.changeSecurity = { ok: true, applied: [], proposed: [LIMIT], proposal: PROPOSAL };
    expect(await file(id)).toMatchObject({ ask: { status: "filed", engine_proposal_id: "P-1" }, proposal: PROPOSAL });
  });

  it("a stricter limit applies at once: recorded as filed with no proposal to sign", async () => {
    const { id } = await create("limit_change", LIMIT);
    answers.changeSecurity = { ok: true, applied: [LIMIT], proposed: [], proposal: null };
    expect(await file(id)).toMatchObject({ ask: { status: "filed", approve_link: null }, proposal: null, applied: [LIMIT] });
    expect(await stored(id)).toMatchObject({ status: "filed", filed_by: A.owner, engine_proposal_id: null });
  });

  it("a rule files only the limit its text names; one that names none, and a new supplier, stay for a person", async () => {
    const rule = await create("rule", { text: "agents may pay alone up to €200" });
    expect(await file(rule.id)).toMatchObject({ ask: { status: "filed" } });
    expect(called[0]!.args[0]).toEqual([{ key: "ap.alone_eur", to: "200.00" }]);
    called = [];
    const vague = await create("rule", { text: "be careful with new people" });
    await stillWaits(vague.id, file(vague.id), "unmapped_rule");
    const supplier = await create("supplier", { name: "Molen De Hoop GmbH", iban: "DE89 3704 0044 0532 0130 00", country: "DE", reason: "sent by chat" });
    await stillWaits(supplier.id, file(supplier.id), "person_only");
    expect(called).toEqual([]);
  });
});

describe("what waits, counted", () => {
  it("counts this company's open asks and the engine's unsigned proposals; an engine that fails counts none", async () => {
    const db = new TenantDb(c.env.sql, A.id);
    await create("payment", PAY);
    c.clock.now = new Date(c.clock.now.getTime() + ASK_DAYS * 86_400_000);
    await create("payment", PAY);
    await create("payment", PAY, { t: B });
    answers.invoices = [{ proposal: { status: "PENDING_APPROVAL" } }, { proposal: { status: "PAID" } }, { proposal: null }];
    expect(await waitingCount(db, c.clock.now, engine)).toEqual({ asks: 1, proposals: 1, total: 2 });
    answers.invoices = new Error("the engine is away");
    expect(await waitingCount(db, c.clock.now, engine)).toEqual({ asks: 1, proposals: 0, total: 1 });
    expect(await waitingCount(db, c.clock.now)).toEqual({ asks: 1, proposals: 0, total: 1 });
  });
});
