// The A2A front door (24 Dec 2026, cloud/src/discovery.ts, a2aEnvelope.ts, a2aCounterparty.ts): a client that knows only
// the A2A standard starts at /.well-known/agent-card.json and is answered. The card's own address speaks A2A, the
// extended card is signed when the deployment signs, a body that does not read is a JSON-RPC error with the caller's id,
// a limit says when to come back, and a task or context that is not the caller's changes nothing.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cardSigner, loadCardPq, verifyAgentCardHybrid } from "../cloud/src/cardSignature.js";
import { invoiceOf, twoAgents, type Json, type RpcAnswer, type TwoAgents } from "./support/twoAgents.js";

const STOCKLINE = { name: "Stockline Data GmbH", iban: "DE02120300000000202051", bic: "BYLADEM1001" };
const HARBOUR = { name: "Harbour Freight BV", iban: "DE02120300000000202051", bic: "BYLADEM1001" };
const CARD_KEY = Buffer.from(new Uint8Array(32).fill(7)).toString("base64");
const NO_TASK = `tsk_${"0".repeat(32)}`;
let w: TwoAgents, stock: string, harbour: string;
beforeAll(async () => {
  w = await twoAgents("front-door");
  stock = await w.supplierKey(STOCKLINE.name);
  harbour = await w.supplierKey(HARBOUR.name);
}, 120_000);
afterAll(() => w.c.close());
const rows = async () => [(await w.c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM a2a_tasks WHERE tenant_id = ?", [w.A.id]))!.n, (await w.invoices()).length];
const raw = async (key: string | null, path: string, text: string) => {
  const r = await w.c.req("POST", path, { key, raw: text, headers: { origin: "null-omit" } });
  return { status: r.status, json: r.json as unknown as RpcAnswer };
};
const send = (key: string, data: unknown, messageId: string, o: Json = {}) => w.rpc(key, "message/send", { message: { role: "user", messageId, kind: "message", parts: [{ kind: "data", data }], ...o } });

describe("a client that knows only the A2A standard", () => {
  it("goes from the well-known card to a signed payment, with the guide's own example, word for word", async () => {
    w.c.env.agentCardKey = CARD_KEY;
    try {
      const card = (await w.c.req("GET", "/.well-known/agent-card.json")).json as Json & { url: string; additionalInterfaces: { url: string; transport: string }[] };
      expect(card).toMatchObject({ preferredTransport: "JSONRPC", protocolVersion: "0.3.0" });
      expect(card.additionalInterfaces.map((i) => i.url)).toContain(card.url);
      // The card's own address speaks A2A: the first call a standard client makes is answered, not refused.
      const path = new URL(card.url).pathname;
      const dry = (await w.rpc(null, "message/send", { message: { role: "user", messageId: "hello", parts: [{ kind: "data", data: { skill: "payment_simulate", amount_eur: "10.00" } }] } }, path)).json;
      expect(dry.result).toMatchObject({ kind: "message", role: "agent" });
      // MCP is named, and not as an A2A interface: it does not speak it.
      expect(card["x-purser"]).toMatchObject({ mcp: { url: expect.stringMatching(/\/mcp$/) } });
      expect(card.additionalInterfaces.some((i) => i.url.endsWith("/mcp"))).toBe(false);
      // The extended card, at the supplier's own address: the same transport, signed with the deployment's key.
      const ext = (await w.rpc(stock, "agent/getAuthenticatedExtendedCard", {})).json.result as unknown as Json & { url: string };
      expect(ext).toMatchObject({ url: expect.stringMatching(/\/v1\/a2a$/), preferredTransport: "JSONRPC", "x-purser-counterparty": { supplier: STOCKLINE.name } });
      expect(await loadCardPq()).toBe(true);
      const s = cardSigner(CARD_KEY)!;
      expect(verifyAgentCardHybrid(ext, { ed25519: s.publicKey, mlDsa65: s.pq!.publicKey })).toBe(true);
      expect(verifyAgentCardHybrid({ ...ext, "x-purser-counterparty": { supplier: "Another Ltd" } }, { ed25519: s.publicKey, mlDsa65: s.pq!.publicKey })).toBe(false);
      // The guide's own message, copied out of the page by this test and sent as it stands.
      const doc = readFileSync("docs/integrations/a2a.md", "utf8");
      const example = JSON.parse(/```json\n(\{ "jsonrpc"[\s\S]*?)\n```/.exec(doc)![1]!) as { params: { message: { parts: { data: { invoice: { invoice_no: string } } }[] } } };
      const no = example.params.message.parts[0]!.data.invoice.invoice_no;
      const task = (await w.c.req("POST", new URL(ext.url).pathname, { key: stock, body: example, headers: { origin: "null-omit" } })).json as unknown as RpcAnswer;
      expect(task.result, JSON.stringify(task)).toMatchObject({ kind: "task", status: { state: "working" } });
      const inv = (await w.invoices()).find((v) => v.invoice_no === no)!;
      const p = await w.propose(inv.id);
      expect(p.status, JSON.stringify(p.json)).toBe(200);
      const id = (p.json.proposal as { id: string }).id;
      const asked = async () => (await w.rpc(stock, "tasks/get", { id: task.result!.id })).json.result!;
      // Before the person signs: nothing paid, and the supplier's agent is not told that it is.
      expect((await asked()).status.state).toBe("working");
      expect(await w.paidCount()).toBe(0);
      expect((await w.person.sign(id)).status).toBe(200);
      const paid = await asked();
      expect(paid.status.state).toBe("completed");
      expect(paid.artifacts![0]!.parts[0]!.data).toMatchObject({ status: "paid", amount_cents: 24_000 });
      expect(await w.paidCount()).toBe(1);
      // Asked again later, the same answer: the state's own time and message, not the question's.
      w.c.clock.now = new Date(w.c.clock.now.getTime() + 90_000);
      expect((await asked()).status).toEqual(paid.status);
    } finally { delete w.c.env.agentCardKey; }
  }, 120_000);

  it("is told the extended card is unsigned when the deployment has no key", async () => {
    const ext = (await w.rpc(harbour, "agent/getAuthenticatedExtendedCard", {})).json.result as unknown as Json & { capabilities: { extensions: { params: { card_signature: string } }[] } };
    expect(ext.signatures).toBeUndefined();
    expect(ext.capabilities.extensions[0]!.params.card_signature).toMatch(/^unsigned/);
  });
});

describe("what does not read is answered in JSON-RPC, and changes nothing", () => {
  it("a body that is not JSON is -32700, a wrong envelope -32600, both with HTTP 200 and the caller's id when it can be read", async () => {
    const before = await rows();
    for (const [key, path] of [[stock, "/v1/a2a"], [null, "/v1/agents/a2a"]] as const) {
      const broken = await raw(key, path, '{"jsonrpc":"2.0","id":7,"method":');
      expect(broken).toMatchObject({ status: 200, json: { jsonrpc: "2.0", id: null, error: { code: -32700, message: "The body is not JSON. Send one JSON-RPC 2.0 request; nothing was filed." } } });
      const wrong = await raw(key, path, JSON.stringify({ jsonrpc: "1.0", id: 7, method: "message/send" }));
      expect(wrong).toMatchObject({ status: 200, json: { jsonrpc: "2.0", id: 7, error: { code: -32600 } } });
      expect(await raw(key, path, JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "message/send" }]))).toMatchObject({ status: 200, json: { id: null, error: { code: -32600 } } });
      expect(await raw(key, path, "null")).toMatchObject({ status: 200, json: { id: null, error: { code: -32600 } } });
      // A good envelope whose message does not read: the parameters are wrong, not the request.
      expect(await raw(key, path, JSON.stringify({ jsonrpc: "2.0", id: "q", method: "message/send", params: { message: { role: "user" } } }))).toMatchObject({ status: 200, json: { id: "q", error: { code: -32602 } } });
    }
    expect(await rows()).toEqual(before);
  }, 60_000);

  it("an unknown task, another supplier's and a wrong context: the same answer for the first two, nothing filed", async () => {
    const mine = (await w.submit(stock, invoiceOf(STOCKLINE, "FD-0001", "240.00"), "fd-1")).result!;
    const before = await rows();
    const ask = { skill: "invoice_status", task_id: mine.id };
    const foreign = (await send(harbour, ask, "fd-2", { taskId: mine.id })).json.error!;
    const unknown = (await send(harbour, { skill: "invoice_status", task_id: NO_TASK }, "fd-3", { taskId: NO_TASK })).json.error!;
    expect(foreign).toEqual(unknown);
    expect(foreign).toMatchObject({ code: -32001, message: "No such task for this key." });
    // The invoice of a message that names somebody else's task is not filed either.
    expect((await send(harbour, { skill: "invoice_submit", invoice: invoiceOf(HARBOUR, "FD-0002", "10.00") }, "fd-4", { taskId: mine.id })).json.error).toEqual(unknown);
    for (const o of [{ taskId: mine.id, contextId: "ctx_other" }, { contextId: "my-own-context" }]) {
      expect((await send(stock, { skill: "invoice_submit", invoice: invoiceOf(STOCKLINE, "FD-0003", "240.00") }, "fd-5", o)).json.error).toMatchObject({ code: -32602, message: "Leave contextId out on a new message: Purser gives the task its own. For a task you already have, send its taskId and its contextId.", data: { code: "context_mismatch" } });
    }
    // A new invoice never goes in under a task that is another invoice's.
    expect((await send(stock, { skill: "invoice_submit", invoice: invoiceOf(STOCKLINE, "FD-0003", "240.00") }, "fd-6", { taskId: mine.id, contextId: mine.contextId })).json.error).toMatchObject({ code: -32602, data: { code: "context_mismatch" } });
    expect(await rows()).toEqual(before);
    // Its own task with its own context: answered.
    expect((await send(stock, ask, "fd-7", { taskId: mine.id, contextId: mine.contextId })).json.result).toMatchObject({ id: mine.id });
    // The public endpoint keeps no task: any task named there is unknown.
    expect((await w.rpc(null, "message/send", { message: { role: "user", messageId: "x", taskId: mine.id, parts: [{ kind: "data", data: { skill: "payment_simulate", amount_eur: "10.00" } }] } }, "/v1/agents/a2a")).json.error).toMatchObject({ code: -32001 });
  }, 60_000);

  it("the 31st request in a minute says when to come back, and files nothing", async () => {
    const k = await w.supplierKey("Rate Works BV");
    for (let i = 0; i < 30; i++) await w.rpc(k, "tasks/get", { id: NO_TASK });
    const before = await rows();
    w.c.clock.now = new Date(Math.floor(w.c.clock.now.getTime() / 60_000) * 60_000 + 20_000);
    for (let i = 0; i < 30; i++) await w.rpc(k, "tasks/get", { id: NO_TASK });
    const r = await w.rpc(k, "message/send", { message: { role: "user", messageId: "late", parts: [{ kind: "data", data: { skill: "invoice_submit", invoice: invoiceOf({ ...HARBOUR, name: "Rate Works BV" }, "RW-1", "10.00") } }] } });
    expect(r.status).toBe(200);
    expect(r.json.error).toMatchObject({ code: -32000, message: "At most 30 requests a minute with one key. Try again in 40 seconds; nothing was filed.", data: { code: "rate_limited", retry_after_seconds: 40 } });
    expect(r.res.headers.get("retry-after")).toBe("40");
    expect(await rows()).toEqual(before);
  }, 60_000);
});
