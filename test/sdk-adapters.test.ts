// purser-client's agent framework adapters (sdk/typescript/src/adapters/): withPurserGuard for the Vercel AI SDK, the
// OpenAI Agents SDK and LangChain/LangGraph. An agent's payment tool call becomes a proposal in Purser for the CFO's
// approval: never a payment, never an approval. Against the stand-in API (test/fakes/purserApi.ts): each adapter
// proposes and never asks to approve; Purser's refusal, the CFO's rejection, a timeout and a bad amount each come back
// as such; the key is never printed. Then against Purser Cloud in this process (test money): the guard files a real
// proposal, and the client's v1.7.0 reads (the dossier, shadow mode, the bank file) answer as the API says. No network.
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { withPurserGuard as aiSdkGuard } from "../sdk/typescript/src/adapters/ai-sdk.js";
import { createPaymentGuard, decimalToCents, PAYMENT_INPUT_SCHEMA, parsePaymentInput, type GuardResult } from "../sdk/typescript/src/adapters/guard.js";
import { withPurserGuard as langChainGuard } from "../sdk/typescript/src/adapters/langchain.js";
import { withPurserGuard as openAiGuard, type OpenAiFunctionTool } from "../sdk/typescript/src/adapters/openai-agents.js";
import { Purser, PurserError } from "../sdk/typescript/src/index.js";
import { askedToApprove, BERGTEX, fakePurser, TERMS, type FakePurserOptions } from "./fakes/purserApi.js";
import { ORIGIN } from "./support/cloud.js";
import { integrationsWorld, type IntegrationsWorld } from "./support/integrationsWorld.js";

/** A stand-in key: never a real one. The tests check it is never printed or answered. */
const KEY = "pck_kTESTTESTTEST_not-a-real-key-guard-adapter-0000000000000";
const GOOD = { invoice_id: "AP-0001", amount: "1850.00", currency: "EUR" };

const world = (o: FakePurserOptions = {}) => {
  const f = fakePurser(o);
  return { ...f, purser: new Purser({ baseUrl: "https://purser.example.com", apiKey: KEY, fetch: f.fetch, retries: 0 }) };
};
const paths = (asked: { method: string; path: string }[]) => asked.map((a) => `${a.method} ${a.path}`);

/** A LangChain tool() stand-in: what @langchain/core/tools' tool() keeps of its arguments, with invoke calling func. */
const lcTool = (func: (input: unknown, config?: { signal?: AbortSignal }) => Promise<string>, fields: { name: string; description: string; schema: unknown }) =>
  ({ ...fields, lc: true, invoke: (input: unknown) => func(input, {}) });

/** The three adapters, each called the way its framework calls a tool, answering the guard's result. */
const ADAPTERS: [string, (purser: Purser, extra?: object) => (input: unknown) => Promise<GuardResult>][] = [
  ["Vercel AI SDK", (purser, extra = {}) => { const t = aiSdkGuard({ purser, ...extra }); return (input) => t.execute(input, { toolCallId: "call_1" }); }],
  ["OpenAI Agents SDK", (purser, extra = {}) => { const t = openAiGuard({ purser, ...extra }); return async (input) => JSON.parse(await t.invoke({}, JSON.stringify(input))) as GuardResult; }],
  ["LangChain / LangGraph", (purser, extra = {}) => { const t = langChainGuard({ purser, tool: lcTool, ...extra }); return async (input) => JSON.parse(await t.invoke(input)) as GuardResult; }],
];

describe("withPurserGuard: each adapter proposes, and never asks to approve", () => {
  for (const [name, make] of ADAPTERS) {
    it(`${name}: files the payment for the CFO's approval and answers the proposal's id and status`, async () => {
      const w = world();
      const r = await make(w.purser)(GOOD);
      expect(r).toMatchObject({ outcome: "pending", invoice_id: "AP-0001", proposal_id: "P-0001", status: "PENDING_APPROVAL", terms_sha256: TERMS, amount: "1850.00", currency: "EUR" });
      expect(r.message).toMatch(/waits for the CFO's approval[\s\S]*Face ID[\s\S]*cannot approve/);
      expect(paths(w.asked)).toEqual(["GET /v1/me", "GET /v1/engine/invoices", "POST /v1/engine/invoices/AP-0001/pay"]);
      expect(askedToApprove(w.asked)).toEqual([]);
      // The POST carries the client's Idempotency-Key, so a retry after a timeout files once.
      expect(w.asked[2]!.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    });

    it(`${name}: waits (polling with backoff) until the CFO approves and Purser pays`, async () => {
      const w = world({ statuses: ["PENDING_APPROVAL", "APPROVED", "EXECUTED"] });
      const r = await make(w.purser, { wait: { intervalMs: 1, maxIntervalMs: 4, timeoutMs: 5_000, until: "paid" } })(GOOD);
      expect(r).toMatchObject({ outcome: "paid", status: "EXECUTED", proposal_id: "P-0001" });
      expect(paths(w.asked).filter((p) => p === "GET /v1/engine/proposals/P-0001").length).toBe(3);
      expect(askedToApprove(w.asked)).toEqual([]);
    });
  }

  it("the tools carry the guard's schema in each framework's shape", () => {
    const { purser } = world();
    const ai = aiSdkGuard({ purser });
    const marker = ai.inputSchema as Record<string | symbol, unknown>;
    expect(marker[Symbol.for("vercel.ai.schema")]).toBe(true);
    expect(marker.jsonSchema).toEqual(PAYMENT_INPUT_SCHEMA);
    expect(ai.parameters).toBe(ai.inputSchema);
    expect(ai.description).toMatch(/does not pay and cannot approve/);
    const viaAi = vi.fn((schema: unknown) => ({ made: schema }));
    expect(aiSdkGuard({ purser, jsonSchema: viaAi }).inputSchema).toEqual({ made: PAYMENT_INPUT_SCHEMA });

    const oa: OpenAiFunctionTool = openAiGuard({ purser });
    expect(oa).toMatchObject({ type: "function", name: "propose_invoice_payment", strict: true, parameters: PAYMENT_INPUT_SCHEMA });
    // Strict mode: every property required, nothing else allowed.
    expect(PAYMENT_INPUT_SCHEMA).toMatchObject({ required: ["invoice_id", "amount", "currency"], additionalProperties: false });
    expect(Object.keys(PAYMENT_INPUT_SCHEMA.properties as object).sort()).toEqual(["amount", "currency", "invoice_id"]);

    const lc = langChainGuard({ purser, tool: lcTool, name: "pay_supplier" });
    expect(lc).toMatchObject({ name: "pay_supplier", schema: PAYMENT_INPUT_SCHEMA, lc: true });
    expect(() => langChainGuard({ purser } as never)).toThrow(/@langchain\/core\/tools/);
  });

  it("OpenAI Agents SDK: with tool() from @openai/agents, it gives tool() a strict definition whose execute proposes", async () => {
    const w = world();
    let def: { name: string; strict: boolean; parameters: unknown; execute: (input: unknown) => Promise<GuardResult> } | undefined;
    const made = openAiGuard({ purser: w.purser, tool: (d) => { def = d; return { made: true }; } });
    expect(made).toEqual({ made: true });
    expect(def).toMatchObject({ name: "propose_invoice_payment", strict: true, parameters: PAYMENT_INPUT_SCHEMA });
    expect((await def!.execute(GOOD)).outcome).toBe("pending");
    expect(askedToApprove(w.asked)).toEqual([]);
  });

  it("wraps your own payment tool: its execute or func is never called, and each call is proposed instead", async () => {
    const pays = vi.fn(async () => "paid by the agent itself");
    const toPayment = (i: unknown) => { const x = i as { bill: string; cents: number; ccy: string }; return { invoice_id: x.bill, amount_cents: x.cents, currency: x.ccy }; };
    const input = { bill: "AP-0001", cents: 185000, ccy: "EUR" };

    const a = world();
    const ai = aiSdkGuard({ description: "Pay a supplier", inputSchema: { own: true }, execute: pays }, { purser: a.purser, toPayment });
    expect(ai).toMatchObject({ description: "Pay a supplier", inputSchema: { own: true } });
    expect((await ai.execute(input)).outcome).toBe("pending");

    const b = world();
    const mine = { type: "function" as const, name: "pay_supplier", description: "Pay", parameters: {}, strict: true, invoke: pays, needsApproval: async () => false };
    const oa = openAiGuard(mine, { purser: b.purser, toPayment });
    expect(oa.name).toBe("pay_supplier");
    expect(JSON.parse(await (oa.invoke as OpenAiFunctionTool["invoke"])({}, JSON.stringify(input)))).toMatchObject({ outcome: "pending", proposal_id: "P-0001" });

    const c = world();
    const lc = langChainGuard({ name: "pay_supplier", description: "Pay", schema: { own: true } }, { purser: c.purser, tool: lcTool, toPayment });
    expect(lc).toMatchObject({ name: "pay_supplier", schema: { own: true } });
    expect(JSON.parse(await lc.invoke(input))).toMatchObject({ outcome: "pending" });

    expect(pays).not.toHaveBeenCalled();
    for (const w of [a, b, c]) {
      expect(paths(w.asked)).toContain("POST /v1/engine/invoices/AP-0001/pay");
      expect(askedToApprove(w.asked)).toEqual([]);
    }
    // A toPayment that throws is a refusal, not a payment.
    const d = world();
    const r = await aiSdkGuard({ description: "x", execute: pays }, { purser: d.purser, toPayment: () => { throw new Error("no bill"); } }).execute({});
    expect(r).toMatchObject({ outcome: "refused", refused_by: "client", reason: expect.stringMatching(/no bill/) });
    expect(d.asked).toEqual([]);
  });
});

describe("withPurserGuard: refusals, the wait and its timeout", () => {
  it("Purser's refusal to file (409) comes back as refused, by Purser, with its reason", async () => {
    for (const [, make] of ADAPTERS) {
      const w = world({ propose: { refuse: "the invoice is held: the IBAN changed since the last payment" } });
      const r = await make(w.purser)(GOOD);
      expect(r).toMatchObject({ outcome: "refused", refused_by: "purser", proposal_id: null, status: null, reason: "the invoice is held: the IBAN changed since the last payment" });
      expect(r.message).toMatch(/^Purser would not file this payment/);
      expect(askedToApprove(w.asked)).toEqual([]);
    }
  });

  it("the CFO's rejection while it waits comes back as refused, by the CFO; an expiry as refused too", async () => {
    const w = world({ statuses: ["PENDING_APPROVAL", "REJECTED"] });
    const r = await createPaymentGuard({ purser: w.purser, wait: { intervalMs: 1, timeoutMs: 5_000 } }).propose(GOOD);
    expect(r).toMatchObject({ outcome: "refused", refused_by: "cfo", status: "REJECTED", proposal_id: "P-0001" });
    expect(r.message).toMatch(/The CFO rejected P-0001: nothing is paid/);
    const x = world({ statuses: ["EXPIRED"] });
    expect(await createPaymentGuard({ purser: x.purser, wait: { intervalMs: 1 } }).propose(GOOD)).toMatchObject({ outcome: "refused", status: "EXPIRED" });
    const f = world({ statuses: ["APPROVED", "FAILED"] });
    expect(await createPaymentGuard({ purser: f.purser, wait: { intervalMs: 1, until: "paid" } }).propose(GOOD)).toMatchObject({ outcome: "failed", status: "FAILED" });
    // until "decision" (the default) stops at the approval.
    const d = world({ statuses: ["APPROVED", "EXECUTED"] });
    expect(await createPaymentGuard({ purser: d.purser, wait: { intervalMs: 1 } }).propose(GOOD)).toMatchObject({ outcome: "approved", status: "APPROVED" });
  });

  it("stops waiting at its timeout: the proposal stays filed and pending, and says so", async () => {
    const w = world();
    const t0 = Date.now();
    const r = await createPaymentGuard({ purser: w.purser, wait: { timeoutMs: 60, intervalMs: 5, maxIntervalMs: 20 } }).propose(GOOD);
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(r).toMatchObject({ outcome: "pending", status: "PENDING_APPROVAL", proposal_id: "P-0001", timed_out: true });
    expect(r.message).toMatch(/stopped waiting/);
    const polls = paths(w.asked).filter((p) => p === "GET /v1/engine/proposals/P-0001").length;
    // Backoff: 5, 10, 20, 20... ms within 60 ms is a handful of reads, not one per millisecond.
    expect(polls).toBeGreaterThanOrEqual(2);
    expect(polls).toBeLessThanOrEqual(8);
  });

  it("stops at once when the caller's signal fires", async () => {
    const w = world();
    const ac = new AbortController();
    const p = createPaymentGuard({ purser: w.purser, wait: { timeoutMs: 60_000, intervalMs: 10_000 } }).propose(GOOD, { signal: ac.signal });
    await new Promise((r) => setTimeout(r, 20));
    ac.abort(new Error("the run was cancelled"));
    await expect(p).rejects.toThrow("the run was cancelled");
  });

  it("reports a live proposal already filed for the invoice instead of filing again", async () => {
    const w = world({ invoices: [{ ...BERGTEX, payable: false, proposal: { id: "P-0007", kind: "invoice_payment", status: "PENDING_APPROVAL", terms_sha256: TERMS } }] });
    const r = await createPaymentGuard({ purser: w.purser }).propose(GOOD);
    expect(r).toMatchObject({ outcome: "pending", proposal_id: "P-0007", already_filed: true });
    expect(paths(w.asked)).toEqual(["GET /v1/me", "GET /v1/engine/invoices"]);
  });

  it("says when the CFO's pay-alone limit paid it", async () => {
    const w = world({ propose: { alone: true } });
    expect(await createPaymentGuard({ purser: w.purser }).propose(GOOD)).toMatchObject({ outcome: "paid", status: "EXECUTED", paid_alone: true });
  });
});

describe("withPurserGuard: a bad amount is refused before anything is filed", () => {
  const BAD: [string, unknown][] = [
    ["a number, not a two-decimal string", { ...GOOD, amount: 1850 }],
    ["no decimals", { ...GOOD, amount: "1850" }],
    ["one decimal", { ...GOOD, amount: "1850.5" }],
    ["three decimals", { ...GOOD, amount: "1850.000" }],
    ["a thousands separator", { ...GOOD, amount: "1,850.00" }],
    ["European notation", { ...GOOD, amount: "1.850,00" }],
    ["a sign", { ...GOOD, amount: "-1850.00" }],
    ["a currency sign", { ...GOOD, amount: "€1850.00" }],
    ["an exponent", { ...GOOD, amount: "1.85e3" }],
    ["a leading zero", { ...GOOD, amount: "01850.00" }],
    ["zero", { ...GOOD, amount: "0.00" }],
    ["too large for whole cents", { ...GOOD, amount: "99999999999999999.00" }],
    ["fractional cents", { invoice_id: "AP-0001", amount_cents: 185000.5, currency: "EUR" }],
    ["negative cents", { invoice_id: "AP-0001", amount_cents: -1, currency: "EUR" }],
    ["both amount and amount_cents", { ...GOOD, amount_cents: 185000 }],
    ["no amount", { invoice_id: "AP-0001", currency: "EUR" }],
    ["a lower-case currency", { ...GOOD, currency: "eur" }],
    ["an id that is a path", { ...GOOD, invoice_id: "../../v1/keys" }],
    ["not an object", "pay AP-0001 now"],
  ];
  for (const [what, input] of BAD) {
    it(`refuses ${what}, with no request`, async () => {
      const w = world();
      const r = await createPaymentGuard({ purser: w.purser }).propose(input);
      expect(r).toMatchObject({ outcome: "refused", refused_by: "client", proposal_id: null });
      expect(r.message).toMatch(/^Not proposed: .+Nothing was filed/);
      expect(w.asked).toEqual([]);
    });
  }

  it("reads amounts as the API writes them: integer cents from exactly two decimals", () => {
    expect(decimalToCents("1850.00")).toBe(185000);
    expect(decimalToCents("0.01")).toBe(1);
    expect(decimalToCents("1850.5")).toBeNull();
    expect(parsePaymentInput({ invoice_id: "AP-0001", amount_cents: 185000, currency: "EUR" })).toEqual({ ok: true, request: { invoiceId: "AP-0001", amountCents: 185000, currency: "EUR" } });
  });

  it("refuses an amount or currency other than Purser's record of the invoice, before filing", async () => {
    for (const input of [{ ...GOOD, amount: "1850.01" }, { ...GOOD, amount: "18500.00" }, { ...GOOD, currency: "USD" }, { ...GOOD, invoice_id: "AP-0404" }]) {
      const w = world();
      const r = await createPaymentGuard({ purser: w.purser }).propose(input);
      expect(r).toMatchObject({ outcome: "refused", refused_by: "client", proposal_id: null });
      expect(paths(w.asked)).toEqual(["GET /v1/me", "GET /v1/engine/invoices"]);
    }
  });

  it("refuses a person's sign-in, an approve scope, and a key without propose, before filing", async () => {
    const s = world({ me: { kind: "session", scopes: ["read", "approve"] } });
    await expect(createPaymentGuard({ purser: s.purser }).propose(GOOD)).rejects.toThrow(/never on a person's sign-in/);
    const a = world({ me: { kind: "key", scopes: ["read", "propose", "approve"] } });
    await expect(createPaymentGuard({ purser: a.purser }).propose(GOOD)).rejects.toThrow(/approve scope/);
    const r = world({ me: { kind: "key", scopes: ["read"] } });
    await expect(createPaymentGuard({ purser: r.purser }).propose(GOOD)).rejects.toMatchObject({ status: 403, code: "forbidden" });
    for (const w of [s, a, r]) expect(paths(w.asked)).toEqual(["GET /v1/me"]);
  });

  it("checks its own options", () => {
    const { purser } = world();
    expect(() => createPaymentGuard({} as never)).toThrow(/needs purser/);
    expect(() => createPaymentGuard({ purser, wait: { intervalMs: 0 } })).toThrow(/intervalMs/);
    expect(() => createPaymentGuard({ purser, wait: { until: "approved" as never } })).toThrow(/until/);
    expect(() => createPaymentGuard({ purser, name: "pay supplier!" })).toThrow(/name/);
    expect(() => createPaymentGuard({ purser: { baseUrl: "http://purser.example.com", apiKey: KEY } })).toThrow(/https/);
  });
});

describe("withPurserGuard: no secret printed or answered", () => {
  const printed: string[] = [];
  afterEach(() => { vi.restoreAllMocks(); printed.length = 0; });

  it("never logs, and neither its answers nor its errors carry the key", async () => {
    for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { printed.push(a.map(String).join(" ")); });
    vi.spyOn(process.stdout, "write").mockImplementation((s: string | Uint8Array) => { printed.push(String(s)); return true; });
    vi.spyOn(process.stderr, "write").mockImplementation((s: string | Uint8Array) => { printed.push(String(s)); return true; });
    const answers: unknown[] = [];
    for (const [, make] of ADAPTERS) {
      answers.push(await make(world().purser)(GOOD));
      answers.push(await make(world({ propose: { refuse: "held" } }).purser)(GOOD));
      answers.push(await make(world().purser)({ ...GOOD, amount: 1850 }));
      answers.push(await make(world({ statuses: ["PENDING_APPROVAL"] }).purser, { wait: { timeoutMs: 10, intervalMs: 2 } })(GOOD));
      answers.push(await make(world({ me: { kind: "session", scopes: ["read"] } }).purser)(GOOD).catch((e: unknown) => ({ error: String(e), stack: (e as Error).stack })));
    }
    vi.restoreAllMocks();
    expect(printed).toEqual([]);
    const all = JSON.stringify(answers);
    expect(all).not.toContain(KEY);
    expect(all).not.toContain("not-a-real-key");
    // The client holds the key in a private field: not in the object, its JSON or its inspection.
    const { purser } = world();
    expect(JSON.stringify(purser)).not.toContain("not-a-real-key");
    expect(Object.values(purser)).toEqual([]);
    expect(JSON.stringify(createPaymentGuard({ purser }))).not.toContain("not-a-real-key");
  });

  it("sends the key only as the Authorization header", async () => {
    const w = world();
    await createPaymentGuard({ purser: w.purser }).propose(GOOD);
    for (const a of w.asked) {
      expect(a.headers.authorization).toBe(`Bearer ${KEY}`);
      expect(`${a.path}${a.query}${a.body ?? ""}${JSON.stringify({ ...a.headers, authorization: "" })}`).not.toContain("not-a-real-key");
    }
  });
});

describe("the client's v1.7.0 reads, by their requests", () => {
  it("runShadowMode sends the CSV as text/csv, with alone_limit when given; getPaymentDossier and getBankFile read by id", async () => {
    const asked: { method: string; url: string; type: string | null; body: unknown }[] = [];
    const fetch = async (url: string, init?: RequestInit) => {
      asked.push({ method: init?.method ?? "GET", url, type: new Headers(init?.headers).get("content-type"), body: init?.body ?? null });
      const p = new URL(url).pathname;
      if (p.endsWith("/dossier")) return Response.json({ dossier: { format: "purser.payment-dossier/v1" } });
      if (p.endsWith("/bank-file")) return Response.json({ bank_file: { proposal_id: "P-0001", format: "pain.001.001.09" } });
      return Response.json({ report: { format: "purser.shadow/v1", summary: { rows: 1, refused: 0 } } });
    };
    const purser = new Purser({ baseUrl: "https://purser.example.com", apiKey: KEY, fetch });
    expect((await purser.runShadowMode("supplier,amount\nBergtex,1850.00\n", { aloneLimit: "2000.00" })).summary.rows).toBe(1);
    expect((await purser.getPaymentDossier("AP-0001")).format).toBe("purser.payment-dossier/v1");
    expect((await purser.getBankFile("P-0001")).format).toBe("pain.001.001.09");
    expect(asked.map((a) => [a.method, a.url, a.type])).toEqual([
      ["POST", "https://purser.example.com/v1/engine/shadow?alone_limit=2000.00", "text/csv"],
      ["GET", "https://purser.example.com/v1/engine/proposals/AP-0001/dossier", null],
      ["GET", "https://purser.example.com/v1/engine/proposals/P-0001/bank-file", null],
    ]);
    expect(asked[0]!.body).toBe("supplier,amount\nBergtex,1850.00\n");
    await expect(purser.runShadowMode("x", { aloneLimit: "2k" })).rejects.toThrow(/aloneLimit/);
    await expect(purser.runShadowMode("  ")).rejects.toThrow(/CSV/);
    await expect(purser.getBankFile("../keys")).rejects.toThrow(/an id like/);
  });
});

// Against Purser Cloud in this process, with its engine (test money).
describe("against Purser Cloud", () => {
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
  afterAll(() => { vi.useRealTimers(); });
  let w: IntegrationsWorld;
  beforeAll(async () => { w = await integrationsWorld(); }, 60_000);
  afterAll(() => w.c.close());
  const client = (apiKey: string) => new Purser({ baseUrl: ORIGIN, apiKey, fetch: w.c.fetch });

  it("a read key cannot propose through the guard; a wrong amount is refused before filing", async () => {
    await expect(aiSdkGuard({ purser: client(w.readKey) }).execute(GOOD)).rejects.toMatchObject({ status: 403 });
    const r = await aiSdkGuard({ purser: client(w.proposeKey) }).execute({ ...GOOD, amount: "1580.00" });
    expect(r).toMatchObject({ outcome: "refused", refused_by: "client", reason: expect.stringMatching(/EUR 1850\.00/) });
    expect((await client(w.proposeKey).listPayableInvoices())[0]!.proposal).toBeNull();
  }, 60_000);

  it("the guard files the invoice's payment: P-0001 waits for the CFO, and a key cannot approve it", async () => {
    const r = await aiSdkGuard({ purser: client(w.proposeKey), wait: { timeoutMs: 50, intervalMs: 10 } }).execute(GOOD);
    expect(r).toMatchObject({ outcome: "pending", proposal_id: "P-0001", status: "PENDING_APPROVAL", timed_out: true, terms_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    // A second call reports it: nothing is filed twice.
    const again = await openAiGuard({ purser: client(w.proposeKey) }).invoke({}, JSON.stringify(GOOD));
    expect(JSON.parse(again)).toMatchObject({ outcome: "pending", proposal_id: "P-0001", already_filed: true });
    const approve = await w.c.req("POST", "/v1/engine/proposals/P-0001/approve", { key: w.proposeKey, body: { terms_sha256: r.terms_sha256, credential: {} }, headers: { origin: "null-omit" } });
    expect(approve.status).toBe(403);
    expect((await client(w.proposeKey).getProposal("P-0001")).status).toBe("PENDING_APPROVAL");
  }, 60_000);

  it("reads the payment's dossier and runs shadow mode with a read key; the bank file is the CFO's alone (403 to every key)", async () => {
    const d = await client(w.readKey).getPaymentDossier("P-0001");
    expect(d).toMatchObject({ format: "purser.payment-dossier/v1", payment: { proposal_id: "P-0001", status: "PENDING_APPROVAL", amount: "1850.00", currency: "EUR" } });
    expect(d.terms.match).toBe(true);
    expect(d.signature.verifies).toBe(false);
    const sample = readFileSync("docs/shadow/sample-paid-invoices.csv", "utf8");
    const report = await client(w.readKey).runShadowMode(sample);
    expect(report).toMatchObject({ format: "purser.shadow/v1", summary: { rows: 23, refused: 3 } });
    expect((await client(w.readKey).runShadowMode(sample, { aloneLimit: "none" })).policy.alone_limit).toBeDefined();
    for (const key of [w.readKey, w.proposeKey]) {
      const e = await client(key).getBankFile("P-0001").catch((x: unknown) => x);
      expect(e).toBeInstanceOf(PurserError);
      expect(e).toMatchObject({ status: 403 });
    }
    await expect(client(w.readKey).getPaymentDossier("P-0999")).rejects.toMatchObject({ status: 404 });
  }, 120_000);
});
