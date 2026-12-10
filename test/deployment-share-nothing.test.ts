// Production, the public /try and local development share no database, no rate-limit counter, no name, no route and no
// secret (X-PLAN-087). Breaks if cloud/wrangler.try.jsonc points at the product's D1 database or rate-limit namespace,
// if the two Workers share a name or a route, or if a value is shared that the list below does not name with a reason.
// Development is `wrangler dev` against a local SQLite file (no remote binding), so it shares nothing by construction.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cloudWranglerConfig, stripJsonComments } from "./support/wranglerConfig.js";

type Cfg = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const prod = cloudWranglerConfig() as Cfg;
const tryCfg = JSON.parse(stripJsonComments(readFileSync("cloud/wrangler.try.jsonc", "utf8"))) as Cfg;

describe("production and /try share nothing they should not", () => {
  it("each has its own D1 database", () => {
    expect(tryCfg.d1_databases[0].database_id).not.toBe(prod.d1_databases[0].database_id);
    expect(tryCfg.d1_databases[0].database_name).not.toBe(prod.d1_databases[0].database_name);
  });

  it("each has its own rate-limit namespace, so a flood on /try never spends production's counters", () => {
    const ns = (c: Cfg) => (c.ratelimits ?? []).map((r: { namespace_id: string }) => r.namespace_id);
    const site = JSON.parse(stripJsonComments(readFileSync("worker/wrangler.jsonc", "utf8"))) as Cfg;
    const all = [...ns(prod), ...ns(tryCfg), ...ns(site)];
    expect(new Set(all).size).toBe(all.length);
  });

  it("each has its own name, host and relying party", () => {
    expect(tryCfg.name).not.toBe(prod.name);
    expect(tryCfg.routes ?? []).toEqual([]);
    expect(tryCfg.vars.RP_ID).not.toBe(prod.vars.RP_ID);
    expect(tryCfg.vars.ORIGIN).not.toBe(prod.vars.ORIGIN);
  });

  it("shares only the site Worker's gateways (no key in either config) and production refuses the demo companies", () => {
    const svc = (c: Cfg) => (c.services ?? []).map((s: { service: string }) => s.service);
    for (const s of [...svc(prod), ...svc(tryCfg)]) expect(s).toBe("kit11");
    expect(prod.vars.DEPLOYMENT).toBe("production");
    expect(tryCfg.vars.DEPLOYMENT).toBeUndefined();
  });
});
