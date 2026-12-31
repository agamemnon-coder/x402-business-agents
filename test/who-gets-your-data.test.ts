// Who really gets a company's data (24 Dec 2026, governance; cloud/src/whoGets.ts): each service of the register sorted
// for one company from its own rows, never from another's, and a service that gets nothing left out with its reason.
import { m365Tables } from "../cloud/node-host/azure/m365.js";
import { teamsTables } from "../cloud/node-host/azure/teams.js";
import { SPEND_TABLE } from "../cloud/src/pilot.js";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sealField } from "../cloud/src/sealedFields.js";
import { GOV_WORDS } from "../cloud/src/consoleGov.js";
import { PUSH_HOSTS } from "../cloud/src/headless/push.js";
import { NEVER, RULES, whoGets, type Party } from "../cloud/src/whoGets.js";
import { forgetDeployment, notHere, TEXT_CHECK, useDeployment } from "../cloud/src/aiReader.js";
import { consolePage } from "../cloud/src/console.js";
import { receivers } from "../cloud/src/yourData.js";
import { azureElsewhere } from "../src/azure/elsewhere.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const REG = (JSON.parse(readFileSync("docs/compliance/third-parties.json", "utf8")) as { providers: { id: string; criticality: string; data_shared: { level: string }[]; transfer: { data_country: string } }[] }).providers;
let c: TestCloud, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("who-a"); B = await c.tenant("who-b"); });
afterEach(() => c.close());
const groups = (ps: Party[]) => Object.fromEntries(ps.map((p) => [p.id, p.group]));
const at = "2026-12-01T10:00:00.000Z";

describe("the lists hold every service of the register", () => {
  it("each is sorted by a rule or left out with a reason, never both, never missed", () => {
    expect([...Object.keys(RULES), ...Object.keys(NEVER)].sort()).toEqual(REG.map((p) => p.id).sort());
    for (const id of Object.keys(RULES)) expect(NEVER[id], id).toBeUndefined();
    for (const [id, why] of Object.entries(NEVER)) expect(why.length, id).toBeGreaterThan(25);
    // A service outside the product gets no rule.
    for (const p of REG.filter((x) => x.criticality === "not-in-product")) expect(NEVER[p.id], p.id).toBeTruthy();
  });
});

describe("Azure's second check of an invoice's text", () => {
  afterEach(() => forgetDeployment());
  const there = (on: boolean) => { forgetDeployment(); useDeployment({ ELSEWHERE: azureElsewhere(null, ["who-a"], on) }); };
  const both = async () => [groups(await whoGets(c.env.sql, A.id))[TEXT_CHECK], receivers(null).find((r) => r.id === TEXT_CHECK)?.always];

  it("is on no list of the live product, nor of the sandbox while it is off there", async () => {
    forgetDeployment(); useDeployment({});
    expect([notHere(TEXT_CHECK), ...await both()]).toEqual([true, undefined, undefined]);
    expect(consolePage("n", { origin: "https://x.example", rpId: "x.example", mailDomain: "" })).not.toContain(TEXT_CHECK);
    there(false);
    expect([notHere(TEXT_CHECK), ...await both()]).toEqual([true, undefined, undefined]);
  });

  it("switched on there, the company sees that Microsoft gets the text, and what of it, in both languages; reading without AI turns it off", async () => {
    there(true);
    expect(await both()).toEqual(["always", true]);
    const row = (await whoGets(c.env.sql, A.id)).find((p) => p.id === TEXT_CHECK)!;
    expect(row.name).toMatch(/^Microsoft/);
    expect(row.data.join()).toMatch(/names and account numbers printed in it/);
    const page = consolePage("n", { origin: "https://x.example", rpId: "x.example", mailDomain: "" });
    for (const key of [`"sv_${TEXT_CHECK}":`, `"cs.rec.acc.r.${TEXT_CHECK}":`]) for (const s of ["Looks in the text", "Zoekt in de tekst"]) expect(page).toContain(`${key}"${s}`);
    await c.env.sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, 'off', 'x', ?)", [A.id, at]);
    expect(groups(await whoGets(c.env.sql, A.id))[TEXT_CHECK]).toBe("off");
    expect(receivers("off").find((r) => r.id === TEXT_CHECK)).toMatchObject({ always: false });
  });
});

describe("sorted for one company", () => {
  it("a new company: only what Purser cannot do without is on; the rest is off, and says nothing is sent", async () => {
    const g = groups(await whoGets(c.env.sql, A.id));
    expect(Object.entries(g).filter(([, v]) => v === "always").map(([k]) => k).sort()).toEqual(["airwallex", "anthropic", "cloudflare"]);
    expect(Object.values(g)).not.toContain("on");
    expect(g.slack).toBe("off");
    expect(g).not.toHaveProperty("npm");
    expect(g).not.toHaveProperty("telegram");
  });

  it("on Purser's own test bank Airwallex gets nothing; it does once the company has a payment there", async () => {
    expect(groups(await whoGets(c.env.sql, A.id, { bank: false })).airwallex).toBe("off");
    await c.env.sql.exec(SPEND_TABLE);
    await c.env.sql.run("INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES ('k', ?, '2026-12-01', 'transfer', 'EUR', 100, ?)", [A.id, at]);
    expect(groups(await whoGets(c.env.sql, A.id, { bank: false })).airwallex).toBe("always");
    expect(groups(await whoGets(c.env.sql, B.id, { bank: false })).airwallex).toBe("off");
  });

  it("what a person set is on, for that company only", async () => {
    await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'at_1', 'whatsapp', ?, ?, 'x'), (?, 'at_2', 'email', ?, ?, 'x')", [A.id, await sealField("alert_targets", A.id, "at_1", "+31600000000"), at, A.id, await sealField("alert_targets", A.id, "at_2", "a@a.example"), at]);
    await c.env.sql.run("INSERT INTO chat_hooks (tenant_id, id, url, created_at, created_by) VALUES (?, 'teams', ?, ?, 'x')", [A.id, await sealField("chat_hooks", A.id, "teams", "https://x.example/h"), at]);
    await c.env.sql.run("INSERT INTO headless_push_subs (tenant_id, id, user_id, endpoint, p256dh, auth, created_at, removed_at) VALUES (?, 'p1', ?, 'web.push.apple.com', '', 's', ?, NULL), (?, 'p2', ?, 'fcm.googleapis.com', '', 's', ?, ?)", [A.id, A.owner, at, A.id, A.owner, at, at]);
    const g = groups(await whoGets(c.env.sql, A.id));
    for (const id of ["twilio", "resend", "microsoft", "apple"]) expect(g[id], id).toBe("on");
    // A device that was taken away counts no longer.
    expect(g.google).toBe("off");
    const b = groups(await whoGets(c.env.sql, B.id));
    for (const id of ["twilio", "resend", "microsoft", "apple"]) expect(b[id], id).toBe("off");
  });

  it("Purser in Teams, and Microsoft 365 connected: Microsoft gets payments' messages and files, so it is on while that stands, for that company only", async () => {
    const x = await c.tenant("in-teams"), y = await c.tenant("in-365"), of = async (id: string) => groups(await whoGets(c.env.sql, id)).microsoft;
    // The parts of the Node host keep these tables; where they never ran there is none.
    expect(await of(x.id)).toBe("off");
    await teamsTables(c.env.sql); await m365Tables(c.env.sql);
    await c.env.sql.run("INSERT INTO teams_ties (tenant_id, user_id, directory, person, tied_at, until) VALUES (?, ?, 'd', 'p', ?, 1)", [x.id, x.owner, at]);
    await c.env.sql.run("INSERT INTO m365_connections (tenant_id, status, directory, person, parts, connected_by, connected_at, version) VALUES (?, 'connected', 'd', 'p', 'onedrive', ?, ?, 'v')", [y.id, y.owner, at]);
    expect([await of(x.id), await of(y.id), await of(B.id)]).toEqual(["on", "on", "off"]);
    await c.env.sql.run("DELETE FROM teams_ties"); await c.env.sql.run("UPDATE m365_connections SET status = 'disconnected'");
    expect([await of(x.id), await of(y.id)]).toEqual(["off", "off"]);
  });

  it("Claude is on, not 'always', where the company has the switch; without the switch it says none", async () => {
    const p = await c.tenant("who-pilot", { sandbox: true, pilot: true });
    const of = async (id: string) => (await whoGets(c.env.sql, id)).find((x) => x.id === "anthropic")!;
    expect(await of(p.id)).toMatchObject({ group: "on", switch_at: "#/pilot" });
    expect((await c.req("POST", "/v1/pilot/program/claude", { key: p.session, body: { claude: "off" } })).status).toBe(200);
    expect(await of(p.id)).toMatchObject({ group: "off" });
    expect(await of(A.id)).toMatchObject({ group: "always" });
    expect(await of(A.id)).not.toHaveProperty("switch_at");
  });

  it("the second model never gets a company's question: Ask in a company goes to Claude only", async () => {
    expect(NEVER["cloudflare-workers-ai"]).toMatch(/Claude only/);
    expect(readFileSync("cloud/src/ask/routes.ts", "utf8")).toContain("? c.env.askModel.claudeOnly ?? c.env.askModel : undefined");
    expect((await whoGets(c.env.sql, A.id, { mail: true })).map((p) => p.id)).not.toContain("cloudflare-workers-ai");
  });

  it("every push service a phone may name has its own rule, so a browser never sends to one that is left out", async () => {
    const before = groups(await whoGets(c.env.sql, A.id));
    const seen: string[] = [];
    for (const [n, host] of PUSH_HOSTS.entries()) {
      await c.env.sql.run("DELETE FROM headless_push_subs WHERE tenant_id = ?", [A.id]);
      await c.env.sql.run("INSERT INTO headless_push_subs (tenant_id, id, user_id, endpoint, p256dh, auth, created_at, removed_at) VALUES (?, ?, ?, ?, '', 's', ?, NULL)", [A.id, `p${n}`, A.owner, host, at]);
      const g = groups(await whoGets(c.env.sql, A.id)), on = Object.keys(g).filter((id) => g[id] === "on" && before[id] === "off");
      expect(on, host).toHaveLength(1);
      seen.push(on[0]!);
    }
    expect(seen).toEqual(["google", "mozilla", "apple", "microsoft"]);
  });

  it("the company's own AWS key and its own outside copy are in the list once they are set", async () => {
    await c.env.sql.run("INSERT INTO tenant_keys (tenant_id, id, mode, provider, key_ref, kref, enabled_at, enabled_by) VALUES (?, 'main', 'byok', 'aws-kms', 'arn', 'k', ?, 'x')", [A.id, at]);
    await c.env.sql.run("INSERT INTO evidence_sinks (tenant_id, id, endpoint, bucket, region, prefix, access_key_id, credential, created_at, created_by, seq, consecutive_failures) VALUES (?, 'main', 'https://s3.example', 'b', 'eu', '', 'k', 's', ?, 'x', 0, 0)", [A.id, at]);
    const g = groups(await whoGets(c.env.sql, A.id)), b = groups(await whoGets(c.env.sql, B.id));
    expect([g["aws-kms"], g["evidence-store"], g["google-cloud-kms"]]).toEqual(["on", "on", "off"]);
    expect([b["aws-kms"], b["evidence-store"]]).toEqual(["off", "off"]);
  });

  it("no service is said to be in the EU, whole, while the register puts its data elsewhere", async () => {
    const country = Object.fromEntries(REG.map((p) => [p.id, p.transfer.data_country]));
    for (const p of await whoGets(c.env.sql, A.id, { mail: true })) {
      if (country[p.id] === "US") expect(["us", "eu_in_part"], p.id).toContain(p.place);
      else expect(p.place, p.id).toBeNull();
    }
    const cf = (await whoGets(c.env.sql, A.id)).find((p) => p.id === "cloudflare")!;
    expect(cf.place).toBe("eu_in_part");
    // The words of that place name the limit, in both languages.
    expect(GOV_WORDS.en.who_eu_in_part).toMatch(/EU.*elsewhere/);
    expect(GOV_WORDS.nl.who_eu_in_part).toMatch(/EU.*elders/);
  });

  it("Claude is off once the company switched it off, and Amazon with it", async () => {
    await c.env.sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, 'off', 'x', ?)", [A.id, at]);
    const g = groups(await whoGets(c.env.sql, A.id));
    expect([g.anthropic, g["aws-bedrock"]]).toEqual(["off", "off"]);
    expect(groups(await whoGets(c.env.sql, B.id)).anthropic).toBe("always");
  });

  it("the deployment's e-mail service gets every owner's address, so it is always, not a choice", async () => {
    expect(groups(await whoGets(c.env.sql, A.id, { mail: true })).resend).toBe("always");
  });

  it("GET /v1/records/data gives it, with each service's data and place from the register", async () => {
    const r = (await c.req("GET", "/v1/records/data", { key: A.session })).json as { processors: Party[]; coming: unknown[] };
    expect(r.processors.find((p) => p.id === "cloudflare")).toMatchObject({ group: "always", where: expect.stringMatching(/EU/) });
    expect(r.processors.find((p) => p.id === "anthropic")!.data.join(" ")).toMatch(/Invoice text/);
    expect(r.coming).toEqual([]);
  });
});
