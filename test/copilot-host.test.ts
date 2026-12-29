// The Copilot agent through the Node host's own start (cloud/node-host/main.ts), as a program in a process of its own: with
// PURSER_AZURE_COPILOT on, a token given to an agent at Microsoft is held to its ten tools; without it the routes are left alone; any
// other word keeps the server from starting. The host is built with the lines of ./support/copilotWiring.ts, or with its own once it
// has them; and until it has them, the page says so. Made-up keys, no network.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { COPILOT_NAME, COPILOT_TOOLS, MICROSOFT_RETURN } from "../cloud/node-host/azure/copilotSettings.js";
import { readSettings, SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { ask, consentOf, form, VERIFIER } from "./support/copilotDesk.js";
import { wiringPlugin } from "./support/copilotWiring.js";
import { built, init, serve, SETTINGS, type Server } from "./support/nodeHttpHost.js";
import { workerdPeople } from "./support/workerdPeople.js";

vi.mock("esbuild", async (real) => {
  const e = await real<typeof import("esbuild")>();
  return { ...e, build: (o: import("esbuild").BuildOptions) => e.build({ ...o, plugins: [wiringPlugin, ...(o.plugins ?? [])] }) };
});

const root = mkdtempSync(join(tmpdir(), "purser-copilot-host-")), data = join(root, "data"), started: Server[] = [];
let app: string, at: Server, adminKeys: string, agent: string;
const people = workerdPeople((method, path, o) => at.ask(path, { method, ...o }));
const up = async (env: Record<string, string>): Promise<Server> => { const s = await serve(app, data, { env: { ADMIN_KEYS: adminKeys, ...env } }); started.push(s); return s; };
const stopped = async (s: Server): Promise<void> => { s.child.kill("SIGTERM"); expect((await s.gone).code).toBe(0); };
const rpc = (method: string, params: Record<string, unknown> = {}, path = "/mcp") => at.ask(path, { method: "POST", key: agent, headers: { "mcp-protocol-version": "2025-06-18" }, body: { jsonrpc: "2.0", id: 1, method, params } });
const names = async () => ((await rpc("tools/list")).json.result as { tools: { name: string }[] }).tools.map((t) => t.name).sort();
const page = async (client: string) => at.ask(`/oauth/authorize?${form(ask(client))}`);

beforeAll(async () => {
  ({ app } = await built(root));
  adminKeys = await people.adminKeys;
  expect((await init(app, data)).code).toBe(0);
}, 120_000);
afterAll(() => { for (const s of started) s.child.kill("SIGKILL"); rmSync(root, { recursive: true, force: true }); });

describe("the server's own switch", { timeout: 120_000 }, () => {
  it("on: it starts, says so in its log, and holds a token that may propose to the agent's ten tools", async () => {
    at = await up({ [COPILOT_NAME]: "on" });
    expect(at.events("copilot_on")).toHaveLength(1);
    const made = (await at.ask("/v1/admin/tenants", { method: "POST", ...(await people.admin()), body: { slug: "node-co", name: "Node Co", sandbox: true, language: "en", owner: { display_name: "Owner" } } })).json;
    const session = await people.owner("node-co", (made.owner as { id: string }).id, made.api_key as string);
    const token = (await at.ask("/v1/claude/connectors", { method: "POST", key: session, body: { name: "Copilot", propose: true } })).json.token as string;
    const client = (await at.ask("/oauth/register", { method: "POST", body: { client_name: "Purser in Microsoft 365", redirect_uris: [MICROSOFT_RETURN] } })).json.client_id as string;
    const signIn = await page(client), post = (path: string, body: string) => at.ask(path, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", origin: "null" } });
    expect([signIn.status, signIn.headers["cross-origin-opener-policy"]]).toEqual([200, "unsafe-none"]);
    const back = await post("/oauth/authorize", form({ ...ask(client), consent: consentOf(signIn.text), act: "connect", token }));
    agent = (await post("/oauth/token", form({ grant_type: "authorization_code", client_id: client, redirect_uri: MICROSOFT_RETURN, code: new URL(String(back.headers.location)).searchParams.get("code")!, code_verifier: VERIFIER }))).json.access_token as string;
    expect(await names()).toEqual([...COPILOT_TOOLS].sort());
    expect((await rpc("tools/call", { name: "propose_invoice_payment", arguments: { invoice_id: "AP-0001" } })).json).toMatchObject({ error: { data: { code: "unknown_tool" } } });
    expect((await rpc("tools/list", {}, "/mcp/headless")).status).toBe(403);
    await stopped(at);
  });
  it("not set: it starts and leaves the routes alone, so the same token is any other AI's", async () => {
    at = await up({});
    expect(at.events("copilot_on")).toHaveLength(0);
    expect(await names()).toEqual(expect.arrayContaining(["propose_invoice_payment", "route_money_out"]));
    expect((await rpc("tools/list", {}, "/mcp/headless")).status).toBe(200);
    await stopped(at);
  });
  it("any other word: it does not start, and names the setting and not the word", async () => {
    const s = await serve(app, data, { env: { ADMIN_KEYS: adminKeys, [COPILOT_NAME]: "a-value" }, until: null });
    started.push(s);
    expect((await s.gone).code).toBe(2);
    expect(s.said).toContain(`${COPILOT_NAME} is on, or not set`);
    expect(s.said).not.toContain("a-value");
  });
});

describe("the page with the owner's steps", () => {
  it("says that the switch is not there exactly as long as this repository's server refuses it", () => {
    const text = readFileSync("infra/azure/services/copilot.md", "utf8"), takes = (env: Record<string, string>): boolean => { try { readSettings(env); return true; } catch (e) { if (e instanceof SettingsRefusedHere) return false; throw e; } };
    expect(takes(SETTINGS)).toBe(true);
    // Once the server takes it, these three have to go from the page; before that, each has to stand: at the top, at its promises, at step 1.
    expect(text.split("**Not joined yet.**")).toHaveLength(takes({ ...SETTINGS, [COPILOT_NAME]: "on" }) ? 1 : 4);
  });
});
