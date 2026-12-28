// The company's export (24 Dec 2026): GET /v1/export and the staged one hand over everything Purser holds, so a signed-in
// person's session needs a fresh passkey assertion, whatever the company's setting, and every owner hears who made it.
// Breaks if a session alone gets the export, or if one is made that no owner is told of. No network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EmailProvider } from "../cloud/src/alerts.js";
import { consolePage } from "../cloud/src/console.js";
import { ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
const mails: { to: string; subject: string; text: string }[] = [];
beforeEach(async () => {
  mails.length = 0;
  c = testCloud({});
const email: EmailProvider = { name: "stand-in", async send(m) { mails.push(m as never); return { ok: true, status: 200, retryable: false, providerRef: "em" }; } };
  c.env.alerts = { email, testMoney: true };
  A = await c.tenant("northwind");
  await c.env.sql.run("UPDATE users SET email = 'owner@northwind.example' WHERE tenant_id = ? AND id = ?", [A.id, A.owner]);
});
afterEach(() => c.close());

const told = () => c.env.sql.all<{ actor: string; detail_json: string }>("SELECT actor, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'company.exported' ORDER BY rowid", [A.id]);
const ROUTES = [["GET", "/v1/export"], ["POST", "/v1/export/staged"], ["GET", "/v1/export/staged/x_none"]] as const;

describe("the company's export asks for the passkey", () => {
  it.each(ROUTES)("%s %s: a session alone is refused, right after sign-in too and with the company's setting off; nothing is handed over", async (method, path) => {
    for (const off of [false, true]) {
      if (off) expect((await c.req("POST", "/v1/security/settings", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { step_up: false } })).status).toBe(200);
      const r = await c.req(method, path, { key: A.session });
      expect([r.status, r.json.code]).toEqual([403, "step_up_required"]);
      expect(r.json.documents_to_fetch).toBeUndefined();
    }
    expect(await told()).toEqual([]);
  });

  it("after the check it is made, and every owner is told who and how many documents", async () => {
    const headers = await stepUpHeaders(c, A.session, A.ownerPasskey);
    const all = await c.req("GET", "/v1/export", { key: A.session, headers });
    expect(all.status).toBe(200);
    const n = (all.json.documents_to_fetch as unknown[]).length;
    const staged = await c.req("POST", "/v1/export/staged", { key: A.session, headers });
    expect(staged.status, JSON.stringify(staged.json)).toBe(201);
    expect((await c.req("GET", `/v1/export/staged/${staged.json.id as string}`, { key: A.session, headers })).status).toBe(200);
    const rows = await told();
    expect(rows.map((r) => [r.actor, (JSON.parse(r.detail_json) as { with: string }).with])).toEqual([[A.owner, "a signed-in session"], [A.owner, "a signed-in session"]]);
    expect(JSON.parse(rows[0]!.detail_json)).toMatchObject({ documents: String(n), owners_told: A.owner });
    expect(JSON.parse(rows[1]!.detail_json)).toMatchObject({ export: staged.json.id });
    expect(mails.filter((m) => m.subject.includes("Everything Purser holds for the company was exported")).map((m) => m.to)).toEqual(["owner@northwind.example", "owner@northwind.example"]);
  });

  it("a scheduled backup's admin key still makes it without a passkey, and the owners see that", async () => {
    expect((await c.req("GET", "/v1/export", { key: A.key })).status).toBe(200);
    expect((await c.req("POST", "/v1/export/staged", { key: A.key })).status).toBe(201);
    const rows = await told();
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(JSON.parse(r.detail_json)).toMatchObject({ with: "an API key" });
  });
});

describe("Settings, Your data: download all", () => {
  it("the console asks for the passkey once and then downloads, and shows any other refusal as it is", async () => {
    const page = consolePage("n", { origin: ORIGIN, rpId: RP, mailDomain: "in.example" });
    const from = page.indexOf("async function api(path,o){"), code = page.slice(from, page.indexOf("\n// The passkey check before a sensitive setting", from));
    const asked: (string | undefined)[] = [];
    let ups = 0, refuse = "step_up_required";
    const S: { token: string; up?: { token: string; exp: number } } = { token: "pcs_x" };
    const fetchIt = async (_p: string, o: { headers: Record<string, string> }) => {
      asked.push(o.headers["x-purser-step-up"]);
      return o.headers["x-purser-step-up"] === "up" && refuse === "step_up_required" ? new Response("{\"format\":\"x\"}") : new Response(JSON.stringify({ code: refuse, error: "no" }), { status: 403 });
    };
    const api = new Function("FAST", "fastForget", "fastHas", "S", "fetch", "stepUp", "t", "NL", `${code}\nreturn api;`)({ n: 0 }, () => {}, () => undefined, S, fetchIt, async () => { ups++; S.up = { token: "up", exp: Date.now() + 60_000 }; }, (k: string) => k, false) as (p: string, o: { raw: true }) => Promise<Response>;
    expect(await (await api("/v1/export", { raw: true })).json()).toEqual({ format: "x" });
    expect([ups, asked]).toEqual([1, [undefined, "up"]]);
    refuse = "forbidden";
    await expect(api("/v1/export", { raw: true })).rejects.toThrow("no");
    expect(ups).toBe(1);
  });
});
