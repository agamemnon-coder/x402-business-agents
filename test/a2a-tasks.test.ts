// ListTasks for a supplier's agent (cloud/src/a2a/tasks.ts; A2A 1.0 3.1.4, and tasks/list in 0.3's words): only its own
// tasks, newest change first, by cursor, and in each no more than tasks/get gives one by one. The refusals first.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listTasks } from "../cloud/src/a2a/tasks.js";
import type { EngineApi, InvoiceView } from "../cloud/src/engine/api.js";
import { a2aNext } from "./support/a2aNext.js";
import { rpcOver, STOCKLINE, supplierKey, testInvoice, type RpcAsk } from "./support/a2aSupplier.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type Obj = Record<string, unknown>;
interface Task { id: string; contextId: string; status: { state: string; timestamp: string; message: Obj }; artifacts?: unknown; metadata: Obj }
interface Page { tasks: Task[]; nextPageToken: string; pageSize: number; totalSize: number }

let c: TestCloud, A: TestTenant, B: TestTenant, stockA: string, harbourA: string, stockB: string, ask: RpcAsk;
const ids: string[] = [];
/** What the company's record says of an invoice, changed for a test: the engine's own answer with these fields put over it. */
const over = new Map<string, Partial<InvoiceView>>();
const list = async (key: string, params: unknown = {}): Promise<Page> => { const r = await ask("1.0", key, "ListTasks", params); expect(r.json.error).toBeUndefined(); return r.json.result as unknown as Page; };

beforeAll(async () => {
  c = testCloud({ engine: true });
  const real = c.env.engine!;
  c.env.engine = (t) => new Proxy(real(t), { get: (e, m) => async (...a: unknown[]) => {
    const out = await (e[m as keyof EngineApi] as (...x: unknown[]) => Promise<unknown>)(...a);
    const put = (v: InvoiceView | null) => (v ? { ...v, ...over.get(v.invoice_no) } : v);
    return m === "invoices" ? (out as InvoiceView[]).map(put) : m === "invoice" ? put(out as InvoiceView | null) : out;
  } });
  ask = rpcOver(a2aNext(c, { parts: { methods: { "tasks/list": listTasks } } }));
  A = await c.tenant("a2a-list-a", { pilot: true });
  B = await c.tenant("a2a-list-b", { pilot: true });
  stockA = await supplierKey(c, A, STOCKLINE.name);
  harbourA = await supplierKey(c, A, "Harbour Freight BV");
  stockB = await supplierKey(c, B, STOCKLINE.name);
  for (let i = 1; i <= 5; i++) {
    c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    const r = await ask("1.0", stockA, "SendMessage", { message: { messageId: `l-${i}`, role: "ROLE_USER", parts: [{ data: { skill: "invoice_submit", invoice: testInvoice(`LIST-${i}`) } }] } });
    ids.push((r.json.result!.task as Task).id);
  }
  await ask("1.0", stockB, "SendMessage", { message: { messageId: "b-1", role: "ROLE_USER", parts: [{ data: { skill: "invoice_submit", invoice: testInvoice("LIST-9") } }] } });
}, 120_000);
afterAll(() => c.close());

describe("what a list never gives", { timeout: 60_000 }, () => {
  it("another supplier's tasks, or another company's: none, and not how many", async () => {
    expect(await list(harbourA)).toEqual({ tasks: [], nextPageToken: "", pageSize: 50, totalSize: 0 });
    const b = await list(stockB);
    expect(b.totalSize).toBe(1);
    expect(b.tasks.map((t) => t.id).some((id) => ids.includes(id))).toBe(false);
  });
  it("a place in another's list: a cursor made for one supplier shows another only its own", async () => {
    const token = (await list(stockA, { pageSize: 2 })).nextPageToken;
    expect(token).not.toBe("");
    expect((await list(harbourA, { pageToken: token })).tasks).toEqual([]);
  });
  it("a page for a bad cursor, size, state, time or field: refused, -32602", async () => {
    for (const p of [{ pageToken: "x" }, { pageToken: "' OR 1=1 --" }, { pageToken: Buffer.from("2026-11-08T12:00:00.000Z|tsk_1' OR 1").toString("base64url") }, { pageSize: 0 }, { pageSize: 101 }, { pageSize: 1.5 }, { status: "paid" }, { statusTimestampAfter: "yesterday" }, { tenant: B.id }]) {
      expect((await ask("1.0", stockA, "ListTasks", p)).json.error?.code, JSON.stringify(p)).toBe(-32602);
    }
    for (const p of [{ counterparty: "x" }, { tenant_id: B.id }, [], "x"]) expect((await ask(null, stockA, "tasks/list", p)).json.error?.code, JSON.stringify(p)).toBe(-32602);
  });
  it("why an invoice waits: held, in review, ready and with the CFO are one and the same state, in the same words", async () => {
    const seen = new Set<string>();
    for (const status of ["blocked", "needs_review", "needs_vendor", "ready", "waiting_cfo"]) {
      over.set("LIST-1", { status, status_words: `Held: ${status}, limit EUR 500`, findings: [{ code: "bank_change" }] as unknown as InvoiceView["findings"] });
      const t = (await list(stockA, { includeArtifacts: true })).tasks.find((x) => x.id === ids[0])!;
      seen.add(JSON.stringify(t).replace(/msg_\w+/g, ""));
    }
    over.clear();
    expect(seen.size).toBe(1);
    expect([...seen][0]).not.toMatch(/held|review|blocked|limit EUR|bank_change|AP-\d/i);
  });
});

describe("the list", { timeout: 60_000 }, () => {
  it("gives each task as GetTask does, without its artifacts unless asked", async () => {
    const page = await list(stockA, { includeArtifacts: true });
    expect(page).toMatchObject({ nextPageToken: "", pageSize: 50, totalSize: 5 });
    const plain = (t: unknown) => JSON.parse(JSON.stringify(t).replace(/msg_[A-Za-z0-9]+/g, "msg").replace(/"timestamp":"[^"]+"/g, '"timestamp":""')) as unknown;
    for (const t of page.tasks) expect(plain(t)).toEqual(plain((await ask("1.0", stockA, "GetTask", { id: t.id })).json.result));
    for (const t of (await list(stockA)).tasks) expect(t).not.toHaveProperty("artifacts");
  });
  it("is newest change first, page by page by cursor, each task once", async () => {
    const got: string[] = [];
    let pageToken = "", rounds = 0;
    do {
      const p = await list(stockA, { pageSize: 2, ...(pageToken ? { pageToken } : {}) });
      expect(p.totalSize).toBe(5);
      got.push(...p.tasks.map((t) => t.id));
      pageToken = p.nextPageToken;
    } while (pageToken && ++rounds < 5);
    expect(got).toEqual([...ids].reverse());
  });
  it("a task whose state changed comes to the front with the time it was seen to change, and a poll for changes finds it", async () => {
    const since = c.clock.now.toISOString();
    c.clock.now = new Date(c.clock.now.getTime() + 3_600_000);
    over.set("LIST-2", { status: "rejected" });
    const changed = await list(stockA, { statusTimestampAfter: since });
    expect(changed.tasks[0]).toMatchObject({ id: ids[1], status: { state: "TASK_STATE_REJECTED", timestamp: c.clock.now.toISOString() } });
    // Asked again later: the time it changed, not the time it was asked.
    const at = c.clock.now.toISOString();
    c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    expect((await list(stockA)).tasks[0]).toMatchObject({ id: ids[1], status: { timestamp: at } });
    expect((await list(stockA, { status: "TASK_STATE_REJECTED" })).tasks.map((t) => t.id)).toEqual([ids[1]]);
    expect((await list(stockA, { status: "TASK_STATE_WORKING" })).totalSize).toBe(4);
    expect((await list(stockA, { contextId: `ctx_${ids[2]!.slice(4)}` })).tasks.map((t) => t.id)).toEqual([ids[2]]);
    over.clear();
  });
  it("is the same list in 0.3's words, and counts against the key's own limit", async () => {
    c.clock.now = new Date(c.clock.now.getTime() + 60_000);
    const r = (await ask(null, stockA, "tasks/list", { pageSize: 1 })).json.result as unknown as Page & { tasks: { kind: string }[] };
    expect(r.tasks[0]).toMatchObject({ kind: "task", status: { state: "working" } });
    for (let i = 0; i < 29; i++) await ask(null, stockA, "tasks/list", {});
    expect((await ask(null, stockA, "tasks/list", {})).json.error).toMatchObject({ code: -32600, data: { code: "rate_limited" } });
  });
});
