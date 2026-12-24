// A2A 1.0 beside 0.3 (cloud/src/a2a/v1.ts, cloud/src/a2a/card.ts): the translation alone, no server. The refusals first:
// an unsupported version, 0.3 names under 1.0, parts that name no content or two, a file, a tenant, a context we did not
// make. Then the shapes, both ways, held to the specification's own (non-normative) JSON Schema bundle, whose copy is
// test/fixtures/a2a/a2a-1.0.schema.json (Apache-2.0, the A2A project). Section numbers are those of specification 1.0.0.
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { canonicalCardV1, cardV1 } from "../cloud/src/a2a/card.js";
import { askedVersion, errorToV1, messageToV03, messageToV1, parseV1, partToV03, partToV1, resultToV1, taskToV03, taskToV1, V1_ERRORS, V1Refused, versionRefusal } from "../cloud/src/a2a/v1.js";
import { cardSigner, loadCardPq, signAgentCard, verifyAgentCard, verifyAgentCardHybrid } from "../cloud/src/cardSignature.js";
import { agentCard } from "../cloud/src/discovery.js";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";

const schema = JSON.parse(readFileSync("test/fixtures/a2a/a2a-1.0.schema.json", "utf8")) as { $defs: Record<string, unknown> };
const ajv = new Ajv2020({ strict: false, allErrors: true, formats: { "date-time": /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/ } });
ajv.addSchema(schema, "a2a");
/** Fails with the schema's own words when `value` is not a `name` of A2A 1.0. */
const fits = (name: string, value: unknown) => { const v = ajv.compile({ $ref: `a2a#/$defs/${name}` }); expect(v(value), `${name}: ${JSON.stringify(v.errors)}`).toBe(true); };

const at = (headers: Record<string, string> = {}, q = "") => new Request(`https://cloud.test/v1/a2a${q}`, { headers });
const refusal = (fn: () => unknown): V1Refused => { try { fn(); } catch (e) { if (e instanceof V1Refused) return e; throw e; } throw new Error("it was not refused"); };
const ask = (method: string, params?: unknown) => parseV1(JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params === undefined ? {} : { params }) }));
const send = (message: Record<string, unknown>, more: Record<string, unknown> = {}) => ask("SendMessage", { message: { messageId: "m-1", role: "ROLE_USER", parts: [{ data: { skill: "invoice_status" } }], ...message }, ...more });

describe("the version a request asks for (3.6.2)", () => {
  it("is refused as VersionNotSupportedError, naming what is spoken, when it is not 0.3 or 1.0", () => {
    for (const v of ["2.0", "1.1", "0.2", "0.30", "10.0", "1", "v1.0", "1.0, 0.3", "1.0.0.0", "1.0-rc1", "one", "01.0", "1.0\u00a0", "9".repeat(5000)]) {
      const r = askedVersion(at({ "A2A-Version": v }));
      expect(r.ok, v.slice(0, 20)).toBe(false);
    }
    const e = versionRefusal(7);
    expect(e).toMatchObject({ jsonrpc: "2.0", id: 7, error: { code: -32009 } });
    expect(e.error.data).toEqual([{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "VERSION_NOT_SUPPORTED", domain: "a2a-protocol.org", metadata: { supportedVersions: "1.0, 0.3" } }]);
  });
  it("is refused when the header and the request parameter disagree, or the parameter is there twice", () => {
    expect(askedVersion(at({ "A2A-Version": "0.3" }, "?A2A-Version=1.0")).ok).toBe(false);
    expect(askedVersion(at({}, "?A2A-Version=1.0&A2A-Version=0.3")).ok).toBe(false);
  });
  it("is 0.3 when none is named, 1.0 by header or parameter, and a patch number does not count", () => {
    expect(askedVersion(at())).toEqual({ ok: true, version: "0.3" });
    expect(askedVersion(at({ "A2A-Version": "" }))).toEqual({ ok: true, version: "0.3" });
    expect(askedVersion(at({ "A2A-Version": "0.3" }))).toEqual({ ok: true, version: "0.3" });
    expect(askedVersion(at({ "a2a-version": "1.0" }))).toEqual({ ok: true, version: "1.0" });
    expect(askedVersion(at({ "A2A-Version": "1.0.7" }))).toEqual({ ok: true, version: "1.0" });
    expect(askedVersion(at({}, "?A2A-Version=1.0"))).toEqual({ ok: true, version: "1.0" });
  });
});

describe("a 1.0 request that is refused", () => {
  it("is not JSON, not a JSON-RPC request, a batch, or nested past the depth any skill needs", () => {
    expect(refusal(() => parseV1("{")).code).toBe(V1_ERRORS.parse);
    for (const t of ["[]", "null", "3", "{}", '{"jsonrpc":"1.0","id":1,"method":"GetTask"}', '{"jsonrpc":"2.0","method":"GetTask","params":{"id":"x"}}', '{"jsonrpc":"2.0","id":{"a":1},"method":"GetTask"}', '[{"jsonrpc":"2.0","id":1,"method":"GetTask"}]']) expect(refusal(() => parseV1(t)).code, t).toBe(V1_ERRORS.invalidRequest);
    const deep = `{"jsonrpc":"2.0","id":1,"method":"SendMessage","params":{"message":{"messageId":"m","role":"ROLE_USER","parts":[{"data":${"[".repeat(15_000)}${"]".repeat(15_000)}}]}}}`;
    expect(refusal(() => parseV1(deep)).code).toBe(V1_ERRORS.invalidRequest);
  });
  it("names a 0.3 method, one of Object's own, or none that exists: method not found, without an echo of odd characters", () => {
    for (const m of ["message/send", "tasks/get", "tasks/list", "sendMessage", "constructor", "__proto__", "toString", "Approve\u202e\u0000Payment"]) {
      const e = refusal(() => ask(m, {}));
      expect(e.code, m).toBe(V1_ERRORS.methodNotFound);
      expect(e.message).toMatch(/^[ -~]+$/);
    }
  });
  it("has a part with no content, two contents, the 0.3 kind only, or no parts at all (4.1.6, 5.7)", () => {
    for (const parts of [[], [{}], [{ text: "a", data: {} }], [{ kind: "data" }], "x", [null], Array.from({ length: 5 }, () => ({ text: "a" }))]) expect(refusal(() => send({ parts })).code, JSON.stringify(parts)).toBe(V1_ERRORS.invalidParams);
  });
  it("brings a file or a media type no skill reads: ContentTypeNotSupportedError (3.3.2)", () => {
    for (const p of [{ raw: "aGk=" }, { url: "https://x.example/a.pdf" }, { data: {}, mediaType: "application/xml" }, { text: "a", mediaType: "text/html" }]) expect(refusal(() => send({ parts: [p] })).code, JSON.stringify(p)).toBe(V1_ERRORS.contentTypeNotSupported);
  });
  it("speaks as the agent, names a tenant, a context that is not ours to continue, or a bad history length", () => {
    expect(refusal(() => send({ role: "ROLE_AGENT" })).code).toBe(V1_ERRORS.invalidParams);
    expect(refusal(() => send({ role: "user" })).code).toBe(V1_ERRORS.invalidParams);
    // The card names no tenant (4.4.6): one in the request never picks a company.
    expect(refusal(() => send({}, { tenant: "another-company" })).code).toBe(V1_ERRORS.invalidParams);
    expect(refusal(() => ask("GetTask", { id: "x", tenant: "another-company" })).code).toBe(V1_ERRORS.invalidParams);
    // 3.4.1: a context the agent cannot take is refused, never swapped for a new one.
    expect(refusal(() => send({ contextId: "mine" })).code).toBe(V1_ERRORS.invalidParams);
    expect(refusal(() => ask("GetTask", { id: "x", historyLength: -1 })).code).toBe(V1_ERRORS.invalidParams);
    expect(refusal(() => ask("GetTask", {})).code).toBe(V1_ERRORS.invalidParams);
    expect(refusal(() => ask("ListTasks", { status: "working" })).code).toBe(V1_ERRORS.invalidParams);
  });
  it("carries the refused fields as BadRequest details, and never the value sent", () => {
    const e = refusal(() => send({ messageId: "SECRET\u202evalue" + "x".repeat(300) }));
    const out = errorToV1(1, e);
    expect(JSON.stringify(out)).not.toContain("SECRET");
    expect(out.error.data.some((d) => d["@type"] === "type.googleapis.com/google.rpc.BadRequest")).toBe(true);
  });
  it("asks for what is not offered: streaming is UnsupportedOperationError (3.3.4)", () => {
    expect(refusal(() => ask("SendStreamingMessage", {})).code).toBe(V1_ERRORS.unsupportedOperation);
    expect(refusal(() => ask("SubscribeToTask", { id: "x" })).code).toBe(V1_ERRORS.unsupportedOperation);
  });
});

describe("a 1.0 request in the present handler's words", () => {
  it("SendMessage is message/send, its parts named by kind, and what is not known is left out (5.7)", () => {
    expect(send({ parts: [{ text: "hello" }, { data: { skill: "x", a: [1, null] }, mediaType: "application/json", madeUp: 1 }], extensions: ["https://x.example/e"], madeUp: true }, { madeUp: 1 })).toEqual({
      id: 1, method: "SendMessage", taskId: null,
      v03: { jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { kind: "message", role: "user", messageId: "m-1", parts: [{ kind: "text", text: "hello" }, { kind: "data", data: { skill: "x", a: [1, null] } }] } } },
    });
  });
  it("a message to a task says which, so the task is looked up before anything is answered (3.4.2)", () => {
    expect(send({ taskId: "tsk_1", contextId: "ctx_1" })).toMatchObject({ taskId: "tsk_1" });
  });
  it("GetTask, CancelTask, ListTasks and the extended card", () => {
    expect(ask("GetTask", { id: "tsk_1", historyLength: 5000, tenant: "" }).v03).toEqual({ jsonrpc: "2.0", id: 1, method: "tasks/get", params: { id: "tsk_1", historyLength: 100 } });
    expect(ask("CancelTask", { id: "tsk_1" }).v03).toMatchObject({ method: "tasks/cancel", params: { id: "tsk_1" } });
    expect(ask("ListTasks", { status: "TASK_STATE_WORKING", pageSize: 5 }).v03).toMatchObject({ method: "tasks/list", params: { status: "working", pageSize: 5 } });
    expect(ask("ListTasks").v03).toMatchObject({ method: "tasks/list", params: {} });
    expect(ask("GetExtendedAgentCard").v03).toMatchObject({ method: "agent/getAuthenticatedExtendedCard" });
  });
});

const TASK03 = {
  kind: "task", id: "tsk_1", contextId: "ctx_1", metadata: { skill: "invoice_submit" },
  status: { state: "working", timestamp: "2026-11-08T12:00:00.000Z", message: { kind: "message", role: "agent", messageId: "msg_1", taskId: "tsk_1", contextId: "ctx_1", parts: [{ kind: "text", text: "The company has the invoice." }] } },
  artifacts: [{ artifactId: "inv_1", name: "invoice", description: "d", parts: [{ kind: "data", data: { amount_cents: 89000 } }] }],
};

describe("the same task in both versions", () => {
  it("goes to 1.0 and back unchanged, and fits the specification's schema", () => {
    const one = taskToV1(TASK03);
    fits("Task", one);
    expect(one).toMatchObject({ id: "tsk_1", contextId: "ctx_1", status: { state: "TASK_STATE_WORKING", timestamp: "2026-11-08T12:00:00.000Z", message: { role: "ROLE_AGENT", parts: [{ text: "The company has the invoice." }] } } });
    expect(JSON.stringify(one)).not.toContain('"kind"');
    expect(taskToV03(one)).toEqual(TASK03);
  });
  it("every state has its 1.0 name (4.1.3)", () => {
    for (const s of ["submitted", "working", "completed", "failed", "canceled", "input-required", "rejected", "auth-required"]) {
      const t = { ...TASK03, status: { ...TASK03.status, state: s } }, v1 = taskToV1(t);
      fits("Task", v1);
      expect(taskToV03(v1)).toEqual(t);
    }
    expect(() => taskToV1({ ...TASK03, status: { state: "invented" } })).toThrow();
  });
  it("parts and messages go both ways (A.2.1)", () => {
    for (const [a, b] of [[{ kind: "text", text: "" }, { text: "" }], [{ kind: "data", data: null }, { data: null, mediaType: "application/json" }], [{ kind: "file", file: { name: "a.pdf", mimeType: "application/pdf", bytes: "aGk=" } }, { raw: "aGk=", filename: "a.pdf", mediaType: "application/pdf" }], [{ kind: "file", file: { uri: "https://x.example/a" } }, { url: "https://x.example/a" }]] as const) {
      expect(partToV1(a)).toEqual(b);
      fits("Part", partToV1(a));
      expect(partToV03(partToV1(a))).toEqual(a);
    }
    const m = TASK03.status.message;
    fits("Message", messageToV1(m));
    expect(messageToV03(messageToV1(m))).toEqual(m);
  });
  it("SendMessage answers { task } or { message }, GetTask the task itself (3.1.1, 3.1.3)", () => {
    const sent = resultToV1("SendMessage", TASK03);
    fits("SendMessageResponse", sent);
    expect(sent).toEqual({ task: taskToV1(TASK03) });
    const said = resultToV1("SendMessage", { kind: "message", role: "agent", messageId: "msg_2", parts: [{ kind: "data", data: { ok: true } }] });
    fits("SendMessageResponse", said);
    expect(Object.keys(said)).toEqual(["message"]);
    expect(resultToV1("GetTask", TASK03)).toEqual(taskToV1(TASK03));
    fits("ListTasksResponse", resultToV1("ListTasks", { tasks: [TASK03], nextPageToken: "", pageSize: 50, totalSize: 1 }));
  });
  it("an error keeps its code; its word becomes the reason in an array of details (9.5)", () => {
    const e = errorToV1(3, { code: -32001, message: "no such task for this supplier", data: { code: "task_not_found" } });
    expect(e).toEqual({ jsonrpc: "2.0", id: 3, error: { code: -32001, message: "no such task for this supplier", data: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "TASK_NOT_FOUND", domain: "a2a-protocol.org", metadata: { code: "task_not_found" } }] } });
    // Purser's own words are not the protocol's: their domain says so.
    expect(errorToV1(3, { code: -32000, message: "m", data: { code: "not_taken" } }).error.data[0]).toMatchObject({ reason: "NOT_TAKEN", domain: "purser" });
    // The public endpoint's errors carry no word.
    expect(errorToV1(3, { code: -32602, message: "m" }).error.data[0]).toMatchObject({ reason: "INVALID_PARAMS", domain: "purser" });
  });
});

describe("the 1.0 card (4.4, 8.4)", () => {
  const SECRET = "test-card-secret-".padEnd(48, "x");
  const O = "https://cloud.test";
  it("canonical form: the specification's own example gives the specification's own bytes (8.4.1)", () => {
    const card = { name: "Example Agent", description: "An example agent that echoes messages.", supportedInterfaces: [{ url: "https://example.com/a2a/v1", protocolBinding: "JSONRPC", protocolVersion: "1.0" }], version: "1.0.0", capabilities: { streaming: false, pushNotifications: false, extensions: [] }, defaultInputModes: ["text/plain"], defaultOutputModes: ["text/plain"], skills: [{ id: "echo", name: "Echo", description: "Echoes the input.", tags: ["echo"] }] };
    expect(jcs(canonicalCardV1(card) as Json)).toBe('{"capabilities":{"pushNotifications":false,"streaming":false},"defaultInputModes":["text/plain"],"defaultOutputModes":["text/plain"],"description":"An example agent that echoes messages.","name":"Example Agent","skills":[{"description":"Echoes the input.","id":"echo","name":"Echo","tags":["echo"]}],"supportedInterfaces":[{"protocolBinding":"JSONRPC","protocolVersion":"1.0","url":"https://example.com/a2a/v1"}],"version":"1.0.0"}');
  });
  it("canonical form: a required field stays when empty, a free struct is never touched, an unset default goes", () => {
    const c = canonicalCardV1({ name: "", skills: [{ id: "a", name: "", description: "", tags: [], examples: [], inputModes: [] }], iconUrl: "", capabilities: { extensions: [{ uri: "u", description: "", required: false, params: { off: false, none: [], empty: "", nil: null, zero: 0 } }] }, signatures: [] });
    expect(c).toEqual({ name: "", skills: [{ id: "a", name: "", description: "", tags: [] }], iconUrl: "", capabilities: { extensions: [{ uri: "u", params: { off: false, none: [], empty: "", nil: null, zero: 0 } }] } });
  });
  it("fits the schema and names each endpoint once a version, 1.0 first, with no field of 0.3's", () => {
    const card = cardV1(agentCard(O, "1.2.3"), { push: false });
    fits("AgentCard", card);
    expect(card.supportedInterfaces).toEqual(["1.0", "0.3"].flatMap((protocolVersion) => ["/v1/agents/a2a", "/v1/a2a"].map((p) => ({ url: `${O}${p}`, protocolBinding: "JSONRPC", protocolVersion }))));
    expect(card.capabilities).toMatchObject({ streaming: false, pushNotifications: false, extendedAgentCard: true });
    // No empty object anywhere: a verifier that drops them and one that does not read the same bytes.
    expect(JSON.stringify(card)).not.toMatch(/\{\}|\[\]|""/);
    for (const k of ["url", "protocolVersion", "additionalInterfaces", "security", "supportsAuthenticatedExtendedCard", "x-purser"]) expect(card).not.toHaveProperty(k);
    expect(JSON.stringify(card)).not.toMatch(/certified|compliant/i);
    expect((card.skills as { id: string; securityRequirements?: unknown }[]).find((s) => s.id === "invoice-submit")!.securityRequirements).toEqual([{ schemes: { supplierAgentKey: { list: ["read"] } } }]);
    expect((cardV1(agentCard(O, "1.2.3"), { push: true }).capabilities as { pushNotifications: boolean }).pushNotifications).toBe(true);
  });
  it("is served in the very form it is signed in; one changed field and neither signature holds", async () => {
    await loadCardPq();
    const s = cardSigner(SECRET)!;
    const card = signAgentCard(cardV1(agentCard(O, "1", s), { push: false }), s) as Record<string, unknown>;
    fits("AgentCard", card);
    expect(canonicalCardV1(card)).toEqual(Object.fromEntries(Object.entries(card).filter(([k]) => k !== "signatures")));
    expect(verifyAgentCard(card, s.publicKey)).toBe(true);
    expect(verifyAgentCardHybrid(card, { ed25519: s.publicKey, mlDsa65: s.pq!.publicKey })).toBe(true);
    const forged = structuredClone(card) as { supportedInterfaces: { url: string }[] };
    forged.supportedInterfaces[0]!.url = "https://evil.example/a2a";
    expect(verifyAgentCard(forged as unknown as Record<string, unknown>, s.publicKey)).toBe(false);
  });
});
