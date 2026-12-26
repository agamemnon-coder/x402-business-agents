// What still works, and what is refused in clear words, while the key to a company's papers is away (24 Dec 2026,
// cloud/src/headless/asks.ts, cloud/src/exports.ts): its own KMS key refusing Purser, this cloud's sealing key unset, its
// post-quantum key (PURSER_DEK_PQ_KEY) set to something that is no key, or the format of its values switched off.
// The stop of all agents needs no key: it is asked over every channel and filed, and the CFO still signs it. Anything
// else is refused with a sentence, over MCP and in a chat too, and nothing of it is stored readable. An export is
// refused, never "ready" with its papers missing. No network; made-up keys and names.
import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setCryptoOverride } from "../src/config/cryptoAgility.js";
import { askTermsSha256 } from "../src/headless/terms.js";
import { isEnvelope } from "../cloud/src/envelope.js";
import { stageExport } from "../cloud/src/exports.js";
import { STOP_REASON } from "../cloud/src/headless/stopAsk.js";
import { receiveAskMail, slackCommand, teamsMessage } from "../cloud/src/headless/channels.js";
import { isSealed, resealAll, useFieldKey } from "../cloud/src/sealedFields.js";
import { useDekPqKey } from "../cloud/src/tenantDek.js";
import { useTenantKeys } from "../cloud/src/tenantKeys.js";
import { fakeAwsKms, fakeSymmetricKey, testCredentials, type FakeSymmetricKey } from "./fakes/kms.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const ARN = "arn:aws:kms:eu-central-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab";
const SUPPLIER = { name: "Vlinder Verf BV", iban: "NL91ABNA0417164300", country: "NL", reason: "the new paint supplier" };
const SLACK = "slack-signing-secret-for-tests-only", TEAMS = Buffer.from("teams-outgoing-token-for-tests-0123456789").toString("base64"), ORIGIN = "https://cloud.test";

const PQ = Buffer.alloc(32, 43).toString("base64");

let c: TestCloud, t: TestTenant, cfo: TestPerson, key: FakeSymmetricKey, stops: number;
beforeEach(async () => {
  useFieldKey(Buffer.alloc(32, 41).toString("base64"));
  useDekPqKey(PQ);
  c = testCloud();
  t = await c.tenant("northwind");
  cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
  const credentials = testCredentials(), kms = fakeAwsKms({ region: "eu-central-1", credentials, now: () => c.clock.now });
  key = { ...fakeSymmetricKey(), tenant: t.id };
  kms.symmetric.set(ARN, key);
  useTenantKeys(c.env.sql, { aws: { credentials: async () => credentials }, fetch: kms.fetch, now: () => c.clock.now });
  stops = 0;
  c.env.engine = (() => ({ emergencyStop: async () => { stops++; return { ok: true, proposal: { id: "P-STOP", terms_sha256: "a".repeat(64), status: "PENDING_APPROVAL" } }; }, propose: async () => { throw new Error("a payment was filed"); }, invoices: async () => [] })) as never;
});
afterEach(() => { useTenantKeys(null); useFieldKey(undefined); useDekPqKey(null); setCryptoOverride(null); c.close(); });

/** The ways the key is away, and the code an API caller gets. Each first holds one waiting ask of each kind. */
const AWAY = {
  "the company's own KMS key refuses Purser": { code: "customer_key_unavailable", away: async () => { key.state = "Disabled"; }, back: () => { key.state = "Enabled"; }, before: async () => {
    const r = await c.req("POST", "/v1/security/customer-key", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { mode: "hyok", provider: "aws-kms", key: ARN } });
    expect(r.json, JSON.stringify(r.json)).toMatchObject({ state: "enforced" });
  } },
  "this cloud's sealing key is unset": { code: "sealing_key_unavailable", away: async () => { useFieldKey(null); }, back: () => { useFieldKey(Buffer.alloc(32, 41).toString("base64")); }, before: async () => undefined },
  "this cloud's post-quantum key is unusable": { code: "sealing_key_unavailable", away: async () => { useDekPqKey("not a key"); }, back: () => { useDekPqKey(PQ); }, before: async () => undefined },
  "the format of this cloud's sealed values is switched off": { code: "sealing_key_unavailable", away: async () => { setCryptoOverride({ disable: "sealed-format:v4" }); }, back: () => { setCryptoOverride(null); }, before: async () => undefined },
} as const;
const ask = (kind: string, terms: unknown) => c.req("POST", "/v1/headless/asks", { key: t.key, body: { kind, terms } });
const idOf = (r: { status: number; json: Record<string, unknown> }) => { expect(r.status, JSON.stringify(r.json)).toBe(201); return (r.json.ask as { id: string }).id; };
const row = async (id: string) => (await c.env.sql.first<Record<string, string>>("SELECT * FROM headless_asks WHERE id = ?", [id]))!;
const asks = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM headless_asks WHERE tenant_id = ?", [t.id]))!.n;
const file = (id: string) => c.req("POST", `/v1/headless/asks/${id}/file`, { key: cfo.session, body: {} });

async function slack(text: string) {
  const ts = String(Math.floor(c.clock.now.getTime() / 1000)), body = new URLSearchParams({ team_id: "T0NORTH", user_id: "U0CFO01", command: "/purser", text }).toString();
  return (await slackCommand({ sql: c.env.sql, origin: ORIGIN, slackSecret: SLACK }, new Headers({ "x-slack-request-timestamp": ts, "x-slack-signature": `v0=${createHmac("sha256", SLACK).update(`v0:${ts}:${body}`).digest("hex")}` }), body, c.clock.now)).text;
}
async function teams(id: string, text: string) {
  const body = JSON.stringify({ type: "message", id, timestamp: c.clock.now.toISOString(), text, from: { id: "29:abc" } });
  return (await teamsMessage({ sql: c.env.sql, origin: ORIGIN, teamsTokens: { northwind: TEAMS } }, "northwind", new Headers({ authorization: `HMAC ${createHmac("sha256", Buffer.from(TEAMS, "base64")).update(body, "utf8").digest("base64")}` }), body, c.clock.now)).text;
}

describe.each(Object.keys(AWAY) as (keyof typeof AWAY)[])("%s", (name) => {
  const way = AWAY[name];

  it("a stop is still asked, over the API, MCP and a chat, and filed for the CFO's signature; one that waited before too", async () => {
    const waited = idOf(await ask("pause_agent", { agent: "all", reason: "Zelda saw a strange payment" }));
    const pay = idOf(await ask("payment", { invoice_id: "AP-0004" }));
    await way.before();
    expect((await c.req("POST", "/v1/headless/channels", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "slack", external_id: "T0NORTH" } })).status).toBe(201);
    const token = (await c.req("POST", "/v1/claude/connectors", { key: t.session, body: { name: "Asker", propose: true } })).json.token as string;
    await way.away();

    const made = await ask("pause_agent", { agent: "all", reason: "Zelda saw a strange payment" });
    const id = idOf(made), stored = await row(id);
    // What stands readable says nothing of anyone: a fixed sentence, never the caller's own words.
    expect(JSON.parse(stored.terms_json!)).toEqual({ agent: "all", reason: STOP_REASON });
    expect(stored.terms_sha256).toBe(askTermsSha256("pause_agent", { agent: "all", reason: STOP_REASON }));
    expect(JSON.stringify(stored)).not.toContain("Zelda");
    expect(made.json.ask).toMatchObject({ terms: { agent: "all", reason: STOP_REASON }, terms_sha256: stored.terms_sha256 });
    expect(await slack("stop all agents")).toMatch(/Asked: stop all agents/);
    expect(await teams("m-1", "stop all agents")).toMatch(/Asked: stop all agents/);
    const said = await c.req("POST", "/mcp/headless", { key: token, headers: { accept: "application/json, text/event-stream" }, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "pause_agent_request", arguments: { agent: "all", reason: "stop" } } } });
    expect(JSON.stringify(said.json)).toContain("signing_link");
    expect(await asks()).toBe(6);

    expect((await c.req("GET", `/v1/headless/asks/${id}`, { key: cfo.session })).json.ask).toMatchObject({ terms: { agent: "all" } });
    expect((await file(id)).json, "one made now").toMatchObject({ ask: { status: "filed" }, proposal: { id: "P-STOP" } });
    // Its words do not open, and it is still shown as the stop it is, and filed.
    expect((await c.req("GET", `/v1/headless/asks/${waited}`, { key: cfo.session })).json.ask).toMatchObject({ kind: "pause_agent", terms: null, does_not_open: true, key_away: true });
    expect((await file(waited)).json, "one that waited").toMatchObject({ ask: { status: "filed" }, proposal: { id: "P-STOP" }, note: expect.stringMatching(/all agents/) });
    expect(stops).toBe(2);
    // Nothing but the stop: a payment waits for the key.
    expect((await file(pay)).json).toMatchObject({ code: "ask_key_away" });

    way.back();
    expect((await resealAll(c.env.sql, c.clock.now)).unopenable).toBe(0);
    const after = await row(id);
    expect(name.startsWith("the company") ? isEnvelope(after.terms_json!) : isSealed(after.terms_json!)).toBe(true);
    expect((await c.req("GET", `/v1/headless/asks/${id}`, { key: cfo.session })).json.ask).toMatchObject({ terms: { agent: "all", reason: STOP_REASON } });
  }, 60_000);

  it("an ask to stop one agent, filed while its words were locked away, says afterwards that the stop of all was filed", async () => {
    const one = idOf(await ask("pause_agent", { agent: "reader", reason: "it misread a bill" })), all = idOf(await ask("pause_agent", { agent: "all", reason: "a drill" }));
    expect((await file(one)).json).toMatchObject({ code: "one_agent" });
    await way.before();
    await way.away();
    expect((await file(one)).json).toMatchObject({ ask: { status: "filed" }, proposal: { id: "P-STOP" }, note: expect.stringMatching(/all agents/) });
    expect((await file(all)).json).toMatchObject({ ask: { status: "filed" } });
    way.back();
    const seen = async (id: string) => (await c.req("GET", `/v1/headless/asks/${id}`, { key: cfo.session })).json.ask as Record<string, unknown>;
    expect(await seen(one)).toMatchObject({ terms: { agent: "reader" }, status: "filed", filed_as: { agent: "all" } });
    expect(await seen(all)).not.toHaveProperty("filed_as");
    // The auditor reads the same: what was asked, and that it was filed as something else.
    const link = (await c.req("POST", "/v1/headless/auditor-links", { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body: { days: 7, label: "Audit" } })).json.url as string;
    const audited = (await c.req("GET", new URL(link).pathname)).json.asks as Record<string, unknown>[];
    expect(audited.find((a) => a.id === one)).toMatchObject({ status: "filed", filed_as: { agent: "all" } });
    expect(audited.find((a) => a.id === all)).not.toHaveProperty("filed_as");
  }, 60_000);

  it("a stop whose words were altered, not only locked away, is not filed", async () => {
    const id = idOf(await ask("pause_agent", { agent: "all", reason: "a drill" })), other = idOf(await ask("pause_agent", { agent: "all", reason: "another" }));
    await c.env.sql.run("UPDATE headless_asks SET terms_json = ? WHERE id = ?", [(await row(other)).terms_json!, id]);
    expect((await file(id)).json).toMatchObject({ code: "ask_does_not_open" });
    expect(stops).toBe(0);
  });

  it("anything else is refused in words, over the API, MCP and a chat, and nothing is stored", async () => {
    idOf(await ask("supplier", SUPPLIER));
    await way.before();
    await c.req("POST", "/v1/headless/channels", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "slack", external_id: "T0NORTH" } });
    const token = (await c.req("POST", "/v1/claude/connectors", { key: t.session, body: { name: "Asker", propose: true } })).json.token as string;
    await way.away();
    const r = await ask("supplier", SUPPLIER);
    expect([r.status, r.json.code]).toEqual([409, way.code]);
    const mcp = await c.req("POST", "/mcp/headless", { key: token, headers: { accept: "application/json, text/event-stream" }, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_payment", arguments: { invoice_id: "AP-0004" } } } });
    expect(mcp.status).toBe(200);
    expect(JSON.stringify(mcp.json)).toContain('"isError":true');
    expect(JSON.stringify(mcp.json)).toMatch(/nothing was asked/i);
    expect(await slack("pay invoice AP-0004")).toMatch(/nothing was asked/i);
    expect(await teams("m-2", "pay invoice AP-0004")).toMatch(/nothing was asked/i);
    // "What is waiting" needs no ask's terms, so it answers.
    expect(await slack("what is waiting")).toMatch(/1 waiting/);
    expect(await asks()).toBe(1);
  }, 60_000);

  it("an ask by mail: the invoice is in, no ask was made, and a note says so", async () => {
    idOf(await ask("payment", { invoice_id: "AP-0004" }));
    await way.before();
    const from = "ap@supplier.example";
    await c.env.sql.run("INSERT INTO headless_email_senders (tenant_id, id, sender_sha256, masked, added_by, added_at, removed_at) VALUES (?, 'hs_1', ?, 'a***@supplier.example', 'test', ?, NULL)", [t.id, createHash("sha256").update(from).digest("hex"), c.clock.now.toISOString()]);
    await way.away();
    const raw = new TextEncoder().encode(`ARC-Authentication-Results: i=1; mx.cloudflare.net; dkim=pass header.d=supplier.example; spf=pass; dmarc=pass\r\nFrom: ${from}\r\nTo: northwind+asks@asks.test\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4`);
    const engine = (() => ({ upload: async () => ({ kind: "filed", invoice: { id: "AP-0009" } }) })) as never;
    const r = await receiveAskMail({ sql: c.env.sql, origin: ORIGIN, mailDomain: "asks.test", engine }, { to: "northwind+asks@asks.test", from, raw }, c.clock.now);
    expect(r).toMatchObject({ outcome: "quarantined", reason: expect.stringMatching(/AP-0009 is in.*no payment request was made/) });
    expect(r.ask_id).toBeUndefined();
    expect(await asks()).toBe(1);
  }, 60_000);

  it("an export is refused and marked failed, with nothing left of it; the same export is made once the key is back", async () => {
    idOf(await ask("supplier", SUPPLIER));
    await way.before();
    await way.away();
    await expect(stageExport(c.env.sql, c.env.blobs, t.id, "u_test", c.clock.now)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/key.*not available/) });
    expect(await c.env.sql.all("SELECT status FROM exports WHERE tenant_id = ?", [t.id])).toEqual([{ status: "failed" }]);
    expect(await c.env.blobs.list(`exports/${t.id}/`)).toEqual([]);
    const whole = await c.req("GET", "/v1/export", { key: t.key });
    expect([whole.status, whole.json.code]).toEqual([409, way.code]);
    // The company may still take what opens now, by asking for exactly that; the answer names what is missing.
    const part = await c.req("GET", "/v1/export?incomplete=accept", { key: t.key });
    expect(part.status).toBe(200);
    expect(part.json).toMatchObject({ does_not_open: { values: 2, columns: ["headless_asks.terms_json", "headless_asks.terms_sha256"] } });
    way.back();
    expect((await stageExport(c.env.sql, c.env.blobs, t.id, "u_test", c.clock.now)).does_not_open).toEqual({ values: 0, columns: [] });
  }, 60_000);
});

describe("an export that fails for any other reason", () => {
  it("is marked failed with its parts gone, the reason is passed on, and the next one is made at once", async () => {
    let puts = 0;
    const blobs = new Proxy(c.env.blobs, { get: (o, k) => (k === "put" ? async (...a: Parameters<typeof o.put>) => { if (++puts === 3) throw new Error("the store did not answer"); return o.put(...a); } : typeof o[k as keyof typeof o] === "function" ? (o[k as keyof typeof o] as (...x: never[]) => unknown).bind(o) : o[k as keyof typeof o]) });
    await expect(stageExport(c.env.sql, blobs, t.id, "u_test", c.clock.now)).rejects.toThrow("the store did not answer");
    expect(await c.env.sql.all("SELECT status FROM exports WHERE tenant_id = ?", [t.id])).toEqual([{ status: "failed" }]);
    expect(await c.env.blobs.list(`exports/${t.id}/`)).toEqual([]);
    expect((await stageExport(c.env.sql, blobs, t.id, "u_test", c.clock.now)).parts.length).toBeGreaterThan(3);
  });
});
