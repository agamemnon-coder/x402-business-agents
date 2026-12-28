// The MCP doors with the official SDK's own client and schemas (24 Dec 2026): tools/list of every MCP path and token
// kind reads, the headless endpoint names only tools it has, and an ask takes an invoice's id or the terms, never both
// or neither. End to end: a desktop client that signs in on a port it did not register files an ask; a person files it
// and the CFO's passkey pays it; the client's token approves nothing.
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEMO_CONNECTOR_TOKEN } from "../cloud/src/auth.js";
import { HEADLESS_TOOLS } from "../cloud/src/claude/mcp.js";
import { ORIGIN, RP, stepUpHeaders, type TestTenant } from "./support/cloud.js";
import { invoiceOf, twoAgents, type TwoAgents } from "./support/twoAgents.js";

const STOCKLINE = { name: "Stockline Data GmbH", iban: "DE02120300000000202051", bic: "BYLADEM1001" };
let w: TwoAgents;
beforeAll(async () => { w = await twoAgents("sdk-doors"); }, 120_000);
afterAll(() => w.c.close());

const connector = async (o: Record<string, unknown>, t: TestTenant = w.A) => {
  const r = await w.c.req("POST", "/v1/claude/connectors", { key: t.session, body: { name: "an AI", ...o }, headers: await stepUpHeaders(w.c, t.session, t.ownerPasskey) });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.token as string;
};
/** The official client over this cloud's own handler. */
async function connect(path: string, token: string): Promise<Client> {
  const client = new Client({ name: "sdk-check", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${ORIGIN}${path}`), { fetch: (u, i) => w.c.fetch(String(u), i as RequestInit), requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}
const said = (r: unknown) => ((r as { content: { text: string }[] }).content[0]!).text;
const asks = async () => (await w.c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM headless_asks WHERE tenant_id = ?", [w.A.id]))!.n;

describe("the official MCP client", () => {
  it("lists the tools of every MCP path, for every token that opens it", async () => {
    const read = await connector({}), propose = await connector({ propose: true }), submit = await connector({ submit: true });
    const list = async (path: string, key: string | null) => {
      const r = await w.c.req("POST", path, { key, body: { jsonrpc: "2.0", id: 1, method: "tools/list" }, headers: { accept: "application/json, text/event-stream", origin: "null-omit" } });
      expect(r.status, `${path} ${JSON.stringify(r.json).slice(0, 200)}`).toBe(200);
      const got = ListToolsResultSchema.safeParse(r.json.result);
      expect(got.success, `${path}: ${got.success ? "" : got.error.message.slice(0, 400)}`).toBe(true);
      return got.data!.tools.map((t) => t.name);
    };
    expect(await list("/mcp", null)).toHaveLength(17);
    expect((await list("/mcp", read)).length).toBeGreaterThan(10);
    expect(await list("/mcp", propose)).toContain("propose_invoice_payment");
    expect(await list("/mcp", submit)).toEqual(["submit_invoice", "get_invoice"]);
    expect(await list("/mcp", DEMO_CONNECTOR_TOKEN)).toContain("company_overview");
    expect(await list("/mcp/headless", propose)).toEqual(HEADLESS_TOOLS.map((t) => t.name));
    expect(await list("/mcp/headless", read)).toEqual([]);
    // The Airwallex sandbox is read by an ordinary company's token only, never a pilot's.
    expect(await list("/mcp/airwallex", await connector({}, await w.c.tenant("sdk-ordinary")))).toEqual(["search", "execute"]);
  }, 60_000);

  it("reads, on the headless endpoint, instructions and prompts that name only what is there", async () => {
    const client = await connect("/mcp/headless", await connector({ propose: true }));
    const text = client.getInstructions()!;
    expect(text).toContain("You can file an ask and read where it stands. You cannot approve, pay, change a limit or add a supplier.");
    const here = HEADLESS_TOOLS.map((t) => t.name);
    for (const name of text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []) expect(here, name).toContain(name);
    expect((await client.listPrompts()).prompts).toEqual([]);
    const no = await client.callTool({ name: "approve_payment", arguments: {} }).then(() => "answered", (e: Error) => e.message);
    expect(no).toMatch(/never approves/);
    expect(no).not.toMatch(/propose_invoice_payment|route_money_out/);
    await client.close();
  }, 60_000);

  it("refuses both an invoice's id and terms, and neither: nothing is written", async () => {
    const client = await connect("/mcp/headless", await connector({ propose: true }));
    const tool = (await client.listTools()).tools.find((t) => t.name === "propose_payment")!;
    expect(tool.inputSchema).toMatchObject({ type: "object", properties: { invoice_id: {}, extracted: {} } });
    expect(tool.description).toContain("File one payment for the CFO's Face ID. Send invoice_id for an invoice Purser already has, or the terms you read from a document, not both. Nothing is paid by this call.");
    const extracted = { supplier_name: "Stockline Data GmbH", iban: STOCKLINE.iban, amount_cents: 24_000, currency: "EUR", invoice_no: "X-1" };
    const n = await asks();
    for (const args of [{}, { invoice_id: "AP-0001", extracted }]) {
      const r = await client.callTool({ name: "propose_payment", arguments: args });
      expect(r.isError).toBe(true);
      expect(said(r)).toContain("Send either invoice_id or the terms, not both and not neither. Nothing was proposed.");
    }
    // The terms are still read strictly: a field nobody named, and an amount that is not whole cents.
    for (const args of [{ extracted: { ...extracted, approved: true } }, { extracted: { ...extracted, amount_cents: 1.5 } }, { invoice_id: "AP-0001", approve: true }]) expect((await client.callTool({ name: "propose_payment", arguments: args })).isError).toBe(true);
    expect(await asks()).toBe(n);
    await client.close();
  }, 60_000);
});

describe("end to end: a desktop client on a free port asks, people decide", () => {
  it("signs in on a port it did not register, files the ask, and only the CFO's passkey pays", async () => {
    const task = await w.submit(await w.supplierKey(STOCKLINE.name), invoiceOf(STOCKLINE, "SDK-0001", "240.00"), "sdk-1");
    expect(task.result, JSON.stringify(task)).toMatchObject({ status: { state: "working" } });
    const inv = (await w.invoices()).find((v) => v.invoice_no === "SDK-0001")!;
    const token = await connector({ propose: true });
    // Dynamic registration, then the authorization request from another port, as a desktop client makes it.
    const client_id = (await w.c.req("POST", "/oauth/register", { body: { client_name: "Desktop AI", redirect_uris: ["http://127.0.0.1:33418/callback"] }, headers: { origin: "null-omit" } })).json.client_id as string;
    const redirect_uri = "http://127.0.0.1:51877/callback", verifier = "z".repeat(60);
    const ask = { client_id, redirect_uri, state: "st", code_challenge: createHash("sha256").update(verifier).digest("base64url"), resource: `${ORIGIN}/mcp` };
    const page = await (await w.c.fetch(`${ORIGIN}/oauth/authorize?${new URLSearchParams({ ...ask, response_type: "code", code_challenge_method: "S256" })}`)).text();
    const post = (path: string, f: Record<string, string>) => w.c.fetch(`${ORIGIN}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN }, body: new URLSearchParams(f).toString() });
    const back = await post("/oauth/authorize", { ...ask, consent: /name="consent" value="([^"]+)"/.exec(page)![1]!, act: "connect", token });
    const to = new URL(back.headers.get("location")!);
    expect(to.origin).toBe("http://127.0.0.1:51877");
    const access = ((await (await post("/oauth/token", { grant_type: "authorization_code", code: to.searchParams.get("code")!, code_verifier: verifier, client_id, redirect_uri })).json()) as { access_token: string }).access_token;
    const client = await connect("/mcp/headless", access);
    const r = await client.callTool({ name: "propose_payment", arguments: { invoice_id: inv.id } });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    const id = (r.structuredContent as { ask: { id: string } }).ask.id;
    const stands = async (ask_id: string) => client.callTool({ name: "ask_status", arguments: { ask_id } });
    expect((await stands(id)).structuredContent).toMatchObject({ ask: { id, status: "waiting", executed: false } });
    // An ask nobody has, and another company's: one answer.
    const other = await w.c.tenant("sdk-other", { pilot: true });
    const theirs = await w.c.req("POST", "/v1/headless/asks", { key: other.session, body: { kind: "limit_change", terms: { key: "ap.alone_eur", to: "100.00", reason: "x" } } });
    const foreign = (theirs.json.ask as { id: string } | undefined)?.id;
    expect(foreign, JSON.stringify(theirs.json)).toMatch(/^hk_/);
    expect(await stands(foreign!)).toEqual(await stands(`hk_${"0".repeat(32)}`));
    // The ask alone: no proposal, nothing paid.
    expect(await w.paidCount()).toBe(0);
    const filed = await w.c.req("POST", `/v1/headless/asks/${id}/file`, { key: w.A.session, headers: await stepUpHeaders(w.c, w.A.session, w.A.ownerPasskey) });
    expect(filed.status, JSON.stringify(filed.json)).toBe(200);
    const p = (filed.json.proposal as { id: string }).id;
    // The client's token, and the token it was made from, never approve, even with the person's right signature.
    const terms = await w.proposal(p);
    for (const key of [access, token]) {
      const no = await w.c.req("POST", `/v1/engine/proposals/${p}/approve`, { key, body: { terms_sha256: terms.terms_sha256, credential: w.person.phone.sign({ challenge: terms.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) }, headers: { origin: "null-omit" } });
      expect(no.status).toBe(403);
    }
    expect(await w.paidCount()).toBe(0);
    const yes = await w.person.sign(p);
    expect(yes.status, JSON.stringify(yes.json)).toBe(200);
    expect(await w.paidCount()).toBe(1);
    await client.close();
  }, 120_000);
});
