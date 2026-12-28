// Where a company's engine lives (security review item 5, 30 Nov). A Durable Object made with ENGINE.idFromName has no
// jurisdiction, so Cloudflare may place it anywhere; one made through ENGINE.jurisdiction("eu") stays in the EU. An
// object in another jurisdiction is another object (its storage is not moved), so an existing company must keep the one
// it has. It holds: a company made now is placed in the EU (the deployment's ENGINE_JURISDICTION, eu unless it says
// global), recorded in D1 (engine_placements); a company with no row is an existing one and keeps its object; a company
// recorded in the EU never falls back to an object outside it (a namespace without jurisdictions refuses); and the
// placement is read once per company per isolate.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { engineStubs, type EngineNamespace } from "../cloud/src/engine/client.js";
import { alarmPlacements, outsideEu } from "../cloud/src/engine/placed.js";
import { placementLookup, placeNewEngine } from "../cloud/src/engine/placement.js";
import type { EngineAnswer } from "../cloud/src/engine/object.js";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";

let c: TestCloud;
beforeEach(async () => { c = testCloud(); await ensureSchema(c.env.sql); });
afterEach(() => c.close());

function namespace(withJurisdiction = true) {
  const made: string[] = [];
  const ns: EngineNamespace = {
    idFromName: (name) => { made.push(`global:${name}`); return { name, where: "global" }; },
    ...(withJurisdiction ? { jurisdiction: (j: "eu") => ({ idFromName: (name: string) => { made.push(`${j}:${name}`); return { name, where: j }; } }) } : {}),
    get: () => ({ call: async (): Promise<EngineAnswer> => ({ ok: true, value: "ok" }) }),
  };
  return { ns, made };
}

describe("a company's engine object", () => {
  it("a company made now is placed in the EU and reached there; an existing one (no row) keeps its object", async () => {
    const r = await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "neweu", name: "New EU", owner: { display_name: "O" } } });
    const id = (r.json.tenant as { id: string }).id;
    expect(await c.env.sql.first("SELECT jurisdiction FROM engine_placements WHERE tenant_id = ?", [id])).toEqual({ jurisdiction: "eu" });
    const { ns, made } = namespace();
    const stubs = engineStubs(ns, placementLookup(c.env.sql));
    await stubs(id).status();
    await stubs("t_existing_before").status();
    expect(made).toEqual([`eu:${id}`, "global:t_existing_before"]);
  });

  it("a deployment that says global places new companies as before", async () => {
    c.env.engineJurisdiction = "global";
    const r = await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "oldstyle", name: "Old style", owner: { display_name: "O" } } });
    expect(await c.env.sql.first("SELECT jurisdiction FROM engine_placements WHERE tenant_id = ?", [(r.json.tenant as { id: string }).id])).toEqual({ jurisdiction: "global" });
  });

  it("a company recorded in the EU is never reached outside it: a namespace without jurisdictions refuses", async () => {
    await placeNewEngine(c.env.sql, "t_eu_only", "eu", c.clock.now);
    const { ns, made } = namespace(false);
    await expect(engineStubs(ns, placementLookup(c.env.sql))("t_eu_only").status()).rejects.toThrow(/EU/);
    expect(made).toEqual([]);
  });

  it("is read once per company, and a placement once written is never changed", async () => {
    await placeNewEngine(c.env.sql, "t_once", "eu", c.clock.now);
    await placeNewEngine(c.env.sql, "t_once", "global", c.clock.now);
    expect(await c.env.sql.first("SELECT jurisdiction FROM engine_placements WHERE tenant_id = ?", ["t_once"])).toEqual({ jurisdiction: "eu" });
    let reads = 0;
    const counting = { ...c.env.sql, first: async <T>(q: string, p?: (string | number | null)[]) => { reads++; return c.env.sql.first<T>(q, p); } };
    const lookup = placementLookup(counting);
    expect([await lookup("t_once"), await lookup("t_once")]).toEqual(["eu", "eu"]);
    expect(reads).toBe(1);
  });

  it("the company reads where its engine stands from its own row, never a wish; the platform sees who is outside, and one made since the rule alarms", async () => {
    c.clock.now = new Date("2026-12-26T09:00:00Z");
    const eu = await c.tenant("in-eu");
    const said = async (key: string, lang: string) => (await c.req("GET", `/v1/records/data?lang=${lang}`, { key })).json.engine as { where: string; says: string };
    expect(await said(eu.session, "en")).toEqual({ where: "eu", says: expect.stringContaining("was made in the EU and stays there") });
    // The deployment still says EU, the row says otherwise: the page says what the row says.
    c.env.engineJurisdiction = "global";
    const out = await c.tenant("outside");
    c.env.engineJurisdiction = "eu";
    expect(await said(out.session, "nl")).toEqual({ where: "global", says: expect.stringContaining("niet aan de EU gebonden") });
    // One made before every company got a row is named, and is no alarm; a test company and a closed one are not named.
    await c.env.sql.run("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_before000001', 'before', 'Before', '2026-11-20T00:00:00.000Z'), ('t_try_0123456789abcdef', 'try', 'Try', '2026-12-20T00:00:00.000Z')");
    await c.env.sql.run("INSERT INTO tenants (id, slug, name, created_at, closed_at) VALUES ('t_closed000001', 'closed', 'Closed', '2026-12-20T00:00:00.000Z', '2026-12-21T00:00:00.000Z')");
    expect((await outsideEu(c.env.sql)).map((r) => [r.slug, r.since_rule])).toEqual([["before", false], ["outside", true]]);
    expect((await c.req("GET", "/v1/admin/companies", { key: ADMIN_TOKEN })).json.engines_outside_eu).toHaveLength(2);
    expect(await alarmPlacements(c.env.sql, "global", c.clock.now)).toBe(0);
    expect(await alarmPlacements(c.env.sql, "eu", c.clock.now)).toBe(1);
    const alarms = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_log WHERE kind = 'integrity.alarm' AND detail_json LIKE '%engine_outside_eu%'");
    expect(alarms.map((a) => (JSON.parse(a.detail_json) as { company: string }).company)).toEqual([out.id]);
  });
});
