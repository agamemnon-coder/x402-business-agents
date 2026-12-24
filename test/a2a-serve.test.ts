// The A2A endpoints speaking both versions (cloud/src/a2a/serve.ts), over the real handler, a real test company and its
// engine: a supplier's agent files an invoice in 1.0 and reads it in 0.3, and the other way round. The refusals first.
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cardSigner, loadCardPq, verifyAgentCardHybrid } from "../cloud/src/cardSignature.js";
import { a2aNext } from "./support/a2aNext.js";
import { STOCKLINE, supplierKey, testInvoice } from "./support/a2aSupplier.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const ajv = new Ajv2020({ strict: false, formats: { "date-time": /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/ } });
ajv.addSchema(JSON.parse(readFileSync("test/fixtures/a2a/a2a-1.0.schema.json", "utf8")) as object, "a2a");
const fits = (name: string, v: unknown) => { const f = ajv.compile({ $ref: `a2a#/$defs/${name}` }); expect(f(v), JSON.stringify(f.errors)).toBe(true); };

const CARD_KEY = "test-card-secret-".padEnd(48, "x");
let c: TestCloud, A: TestTenant, B: TestTenant, stockA: string, harbourA: string, stockB: string;
let go: ReturnType<typeof a2aNext>;
type Obj = Record<string, unknown>;
type Answer = { status: number; json: { id?: unknown; result?: Obj & { task?: Obj & { id: string; status: Obj & { state: string } } }; error?: { code: number; message: string; data?: unknown } } };
let n = 0;
async function ask(version: string | null, key: string | null, method: string, params: unknown, o: { path?: string; raw?: string } = {}): Promise<Answer> {
  const r = await go(`https://cloud.test${o.path ?? "/v1/a2a"}`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}), ...(version === null ? {} : { "A2A-Version": version }) }, body: o.raw ?? JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
  return { status: r.status, json: JSON.parse(await r.text()) as Answer["json"] };
}
const submit = (key: string, no: string, messageId = `m-${++n}`) => ask("1.0", key, "SendMessage", { message: { messageId, role: "ROLE_USER", parts: [{ data: { skill: "invoice_submit", invoice: testInvoice(no) }, mediaType: "application/json" }] } });

beforeAll(async () => {
  c = testCloud({ engine: true });
  go = a2aNext(c, { cardKey: CARD_KEY });
  A = await c.tenant("a2a-one-a", { pilot: true });
  B = await c.tenant("a2a-one-b", { pilot: true });
  stockA = await supplierKey(c, A, STOCKLINE.name);
  harbourA = await supplierKey(c, A, "Harbour Freight BV");
  stockB = await supplierKey(c, B, STOCKLINE.name);
}, 120_000);
afterAll(() => c.close());

describe("refused in 1.0", { timeout: 60_000 }, () => {
  it("a version not spoken here: -32009 with the versions that are, for a good key and before anything is filed", async () => {
    const r = await ask("2.0", stockA, "SendMessage", { message: { messageId: "v2", role: "ROLE_USER", parts: [{ data: { skill: "invoice_submit", invoice: testInvoice("V2-1") } }] } });
    expect(r).toMatchObject({ status: 200, json: { id: n, error: { code: -32009 } } });
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM a2a_tasks WHERE tenant_id = ?", [A.id]))!.n).toBe(0);
    expect((await ask("2.0", null, "agent", {}, { path: "/v1/agents/a2a" })).json.error!.code).toBe(-32009);
  });
  it("no key is 401 whatever the version, and a version never opens the door to another caller", async () => {
    expect((await ask("1.0", null, "GetTask", { id: "x" })).status).toBe(401);
    expect((await ask("1.0", A.key, "GetTask", { id: "x" })).status).toBe(403);
  });
  it("not JSON, and a 0.3 method: JSON-RPC's own errors, never a 400 in another shape", async () => {
    expect((await ask("1.0", stockA, "", null, { raw: "{" })).json).toMatchObject({ id: null, error: { code: -32700 } });
    expect((await ask("1.0", stockA, "message/send", {})).json.error!.code).toBe(-32601);
  });
  it("another supplier's task and another company's read exactly as one that does not exist", async () => {
    const mine = (await submit(stockA, "ONE-1")).json.result!.task!;
    const none = (await ask("1.0", stockA, "GetTask", { id: `tsk_${"0".repeat(32)}` })).json.error;
    for (const key of [harbourA, stockB]) {
      expect((await ask("1.0", key, "GetTask", { id: mine.id })).json.error).toEqual(none);
      expect((await ask("1.0", key, "CancelTask", { id: mine.id })).json.error).toEqual(none);
      // 3.4.2: a message to a task that is not there is TaskNotFoundError too, not a hint that it is somebody's.
      expect((await ask("1.0", key, "SendMessage", { message: { messageId: `x-${++n}`, role: "ROLE_USER", taskId: mine.id, parts: [{ text: "hello" }] } })).json.error).toEqual(none);
    }
    expect(none).toMatchObject({ code: -32001, data: [{ reason: "TASK_NOT_FOUND", domain: "a2a-protocol.org" }] });
  });
  it("a second message to one's own task: UnsupportedOperationError, and nothing is filed", async () => {
    const mine = (await submit(stockA, "ONE-2")).json.result!.task!;
    const before = (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM a2a_tasks", []))!.n;
    const r = await ask("1.0", stockA, "SendMessage", { message: { messageId: `x-${++n}`, role: "ROLE_USER", taskId: mine.id, parts: [{ data: { skill: "invoice_submit", invoice: testInvoice("ONE-3") } }] } });
    expect(r.json.error!.code).toBe(-32004);
    expect((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM a2a_tasks", []))!.n).toBe(before);
  });
  it("cancelling a filed invoice, and what the public endpoint does not offer", async () => {
    const mine = (await submit(stockA, "ONE-4")).json.result!.task!;
    expect((await ask("1.0", stockA, "CancelTask", { id: mine.id })).json.error!.code).toBe(-32002);
    expect((await ask("1.0", null, "GetExtendedAgentCard", {}, { path: "/v1/agents/a2a" })).json.error!.code).toBe(-32004);
  });
});

describe("one task, two spellings", { timeout: 60_000 }, () => {
  it("filed in 1.0: a working task that fits the schema; read in 0.3 it is the same task", async () => {
    const r = (await submit(stockA, "TWO-1", "two-1")).json;
    fits("SendMessageResponse", r.result);
    const t = r.result!.task!;
    expect(t.status.state).toBe("TASK_STATE_WORKING");
    const old = (await ask(null, stockA, "tasks/get", { id: t.id })).json.result!;
    expect(old).toMatchObject({ kind: "task", id: t.id, contextId: t.contextId, metadata: t.metadata, status: { state: "working" } });
    const again = (await ask("1.0", stockA, "GetTask", { id: t.id })).json.result!;
    fits("Task", again);
    expect((again.artifacts as { parts: { data: unknown }[] }[])[0]!.parts[0]!.data).toEqual((old.artifacts as { parts: { data: unknown }[] }[])[0]!.parts[0]!.data);
  });
  it("the same messageId in the other version is the same task, never a second invoice", async () => {
    const one = (await submit(stockA, "TWO-2", "two-2")).json.result!.task!;
    const old = await ask(null, stockA, "message/send", { message: { kind: "message", role: "user", messageId: "two-2", parts: [{ kind: "data", data: { skill: "invoice_submit", invoice: testInvoice("TWO-2") } }] } });
    expect(old.json.result!.id).toBe(one.id);
  });
  it("0.3 answers as it did, byte for byte what the handler gives, also with the version named", async () => {
    const bare = await ask(null, stockA, "tasks/get", { id: "nope" }), named = await ask("0.3", stockA, "tasks/get", { id: "nope" });
    expect({ ...bare.json, id: 0 }).toEqual({ ...named.json, id: 0 });
    expect(bare.json.error).toEqual({ code: -32001, message: "no such task for this supplier", data: { code: "task_not_found" } });
    // What the handler refuses with a 400 stays its 400.
    expect((await ask(null, stockA, "", null, { raw: "{" })).status).toBe(400);
  });
  it("a public skill answers a message in 1.0, at both endpoints", async () => {
    for (const [path, key] of [["/v1/agents/a2a", null], ["/v1/a2a", stockA]] as const) {
      const r = (await ask("1.0", key, "SendMessage", { message: { messageId: `p-${++n}`, role: "ROLE_USER", parts: [{ data: { skill: "payment_simulate", amount_eur: "1250.00" } }] } }, { path })).json.result!;
      fits("SendMessageResponse", r);
      expect(r).toHaveProperty("message");
    }
  });
});

describe("the card at the well-known address", { timeout: 60_000 }, () => {
  const card = (v: string | null, h: Record<string, string> = {}) => go("https://cloud.test/.well-known/agent-card.json", { headers: { ...(v === null ? {} : { "A2A-Version": v }), ...h } });
  it("is 1.0's for a reader who asks for it, signed twice in its canonical form, and 0.3's as before for one who does not", async () => {
    await loadCardPq();
    const s = cardSigner(CARD_KEY)!;
    const r = await card("1.0"), one = await r.json() as Obj;
    fits("AgentCard", one);
    expect(verifyAgentCardHybrid(one, { ed25519: s.publicKey, mlDsa65: s.pq!.publicKey })).toBe(true);
    expect(r.headers.get("vary")).toMatch(/A2A-Version/i);
    expect(await (await card(null)).json()).toMatchObject({ protocolVersion: "0.3.0", url: "https://cloud.test/mcp" });
    // A reader of a later version learns from the card which are spoken (8.3).
    expect(await (await card("9.9")).json()).toEqual(one);
  });
  it("carries an ETag, and answers 304 to it (8.6)", async () => {
    const tag = (await card("1.0")).headers.get("etag")!;
    expect(tag).toMatch(/^"[0-9a-f]{32}"$/);
    expect((await card("1.0", { "if-none-match": tag })).status).toBe(304);
    expect((await card(null, { "if-none-match": tag })).status).toBe(200);
  });
  it("extended, for a supplier's key: whom it speaks for, as an extension's params", async () => {
    const one = (await ask("1.0", stockA, "GetExtendedAgentCard", {})).json.result!;
    fits("AgentCard", one);
    const ext = (one.capabilities as { extensions: { uri: string; params: Obj }[] }).extensions;
    expect(ext.find((e) => e.params.supplier)?.params).toMatchObject({ supplier: STOCKLINE.name, company: { slug: "a2a-one-a" }, approves_payments: false });
  });
});
