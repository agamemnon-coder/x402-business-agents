// A company in the test cloud with the demo month's books as its own, and an agent at Microsoft that signs in to it the way
// Microsoft's pages say (learn.microsoft.com/en-us/plugins/plugin-authentication-oauth): a public client with PKCE, one fixed address
// to come back to, no secret. Stand-ins only; no network.
import { createHash } from "node:crypto";
import { MICROSOFT_RETURN } from "../../cloud/node-host/azure/copilotSettings.js";
import { DEMO_TENANT, ensureDemoCompany } from "../../cloud/src/guest/guest.js";
import { DEMO_END } from "../../cloud/src/guest/seed.gen.js";
import { ORIGIN, signIn, testCloud, type TestCloud, type TestTenant } from "./cloud.js";

export const VERIFIER = "v".repeat(64);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
export const form = (o: Record<string, string>): string => new URLSearchParams(o).toString();
export const post = (c: TestCloud, path: string, body: string): Promise<Response> => c.fetch(`${ORIGIN}${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: "null" }, body });

/** What the owner's step on the page sends (infra/azure/services/copilot.md); the client's name in return. */
export async function register(c: TestCloud, back: string[] = [MICROSOFT_RETURN]): Promise<string> {
  return (await c.req("POST", "/oauth/register", { body: { client_name: "Purser in Microsoft 365", redirect_uris: back } })).json.client_id as string;
}
export const ask = (client: string, back = MICROSOFT_RETURN): Record<string, string> => ({ client_id: client, redirect_uri: back, state: "s1", code_challenge: CHALLENGE, code_challenge_method: "S256", response_type: "code" });
export const signInPage = (c: TestCloud, client: string, back?: string): Promise<Response> => c.fetch(`${ORIGIN}/oauth/authorize?${form(ask(client, back))}`);
export const consentOf = (html: string): string => /name="consent" value="([^"]+)"/.exec(html)![1]!;
export async function paste(c: TestCloud, client: string, token: string, back?: string): Promise<Response> {
  return post(c, "/oauth/authorize", form({ ...ask(client, back), consent: consentOf(await (await signInPage(c, client, back)).text()), act: "connect", token }));
}
/** The whole way in: an access token for the client, from the company's connector token. */
export async function connect(c: TestCloud, client: string, token: string, back = MICROSOFT_RETURN): Promise<string> {
  const code = new URL((await paste(c, client, token, back)).headers.get("location")!).searchParams.get("code")!;
  const r = await post(c, "/oauth/token", form({ grant_type: "authorization_code", code, code_verifier: VERIFIER, client_id: client, redirect_uri: back }));
  return ((await r.json()) as { access_token: string }).access_token;
}
export const connector = async (c: TestCloud, t: TestTenant, more: Record<string, unknown> = {}): Promise<{ id: string; token: string }> =>
  (await c.req("POST", "/v1/claude/connectors", { key: t.session, body: { name: "Copilot", ...more } })).json as unknown as { id: string; token: string };

/** The demo month's rows, under this company's name. Made-up suppliers; `rename` gives one with a stopped, a waiting and paid invoices another name. */
export async function withBooks(c: TestCloud, t: TestTenant, rename?: string): Promise<{ OPEN: string; STOPPED: string; PAID: string }> {
  const { sql } = c.env;
  await ensureDemoCompany(sql, c.env.blobs, new Date(DEMO_END));
  for (const table of ["invoices", "transactions", "audit_rows", "ledger_entries", "ledger_lines", "accounts", "vendors", "payables", "receivables"]) {
    const cols = (await sql.all<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`)).map((x) => x.name);
    if (!cols.includes("tenant_id")) continue;
    await sql.run(`INSERT OR IGNORE INTO ${table} (${cols.join(", ")}) SELECT ${cols.map((n) => (n === "tenant_id" ? "?" : n)).join(", ")} FROM ${table} WHERE tenant_id = ?`, [t.id, DEMO_TENANT]);
  }
  const one = async (status: string) => (await sql.first<{ id: string }>("SELECT id FROM invoices WHERE tenant_id = ? AND status = ? ORDER BY id", [t.id, status]))!.id;
  // The demo month has no stopped one: one that waits for a new supplier's check becomes one here, as Purser's checks leave it.
  const PAID = await one("paid"), STOPPED = await one("needs_vendor");
  const was = JSON.parse((await sql.first<{ body_json: string }>("SELECT body_json FROM invoices WHERE tenant_id = ? AND id = ?", [t.id, STOPPED]))!.body_json) as Record<string, unknown>;
  const stopped = { ...was, ...(rename ? { vendor: rename } : {}), status: "blocked", status_words: "Stopped", paid_at: null, proposal_id: null, findings: [{ level: "block", code: "BANK_CHANGED", message: "The account on this invoice is not the one Purser knows for this supplier." }] };
  await sql.run("UPDATE invoices SET status = 'blocked', vendor = ?, body_json = ? WHERE tenant_id = ? AND id = ?", [String(stopped.vendor), JSON.stringify(stopped), t.id, STOPPED]);
  if (rename) {
    const old = String((await sql.first<{ vendor: string }>("SELECT vendor FROM invoices WHERE tenant_id = ? AND id = ?", [t.id, PAID]))!.vendor);
    for (const [table, col] of [["invoices", "vendor"], ["invoices", "body_json"], ["transactions", "body_json"], ["audit_rows", "payload_json"]] as const) await sql.run(`UPDATE ${table} SET ${col} = REPLACE(${col}, ?, ?) WHERE tenant_id = ?`, [old, rename, t.id]);
  }
  return { OPEN: await one("waiting_cfo"), STOPPED, PAID };
}

export type Rpc = { jsonrpc: string; id: unknown; result?: Record<string, unknown> & { content?: { type: string; text: string }[]; structuredContent?: Record<string, unknown>; _meta?: Record<string, unknown>; isError?: boolean; tools?: { name: string }[] }; error?: { code: number; message: string; data?: { code: string } } };
/** One request at /mcp, as a program sends it: after initialize, or (`now`) in the protocol's newest form, which has none. */
export async function mcp(c: TestCloud, key: string, method: string, params: Record<string, unknown> = {}, path = "/mcp", now = false): Promise<{ status: number; body: Rpc; raw: string }> {
  const io = "io.modelcontextprotocol/", p = now ? { ...params, _meta: { [`${io}protocolVersion`]: "2026-07-28", [`${io}clientInfo`]: { name: "t", version: "1" }, [`${io}clientCapabilities`]: {} } } : params;
  const headers: Record<string, string> = { origin: "null-omit", "mcp-protocol-version": now ? "2026-07-28" : "2025-06-18", ...(now ? { "mcp-method": method, ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}) } : {}) };
  const r = await c.req("POST", path, { key, body: { jsonrpc: "2.0", id: 1, method, params: p }, headers });
  return { status: r.status, body: r.json as unknown as Rpc, raw: await r.res.text() };
}

export async function desk(o: { engine?: boolean; rename?: string } = {}) {
  const c = testCloud(o.engine ? { engine: true } : {}), t = await c.tenant("company-a"), ids = await withBooks(c, t, o.rename);
  c.clock.now = new Date(DEMO_END);
  return { c, t: { ...t, session: await signIn(c, "company-a", t.ownerPasskey) }, ids };
}
