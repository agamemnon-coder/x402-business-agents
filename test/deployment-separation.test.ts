// X-PLAN-087: production (cloud/wrangler.jsonc), the public hands-on /try (cloud/wrangler.try.jsonc, with the relay
// Worker kit11 in front of it, worker/wrangler.jsonc) and development (the tests' cloud, test/support/cloud.ts, and
// `wrangler dev` with its .dev.vars) share no database, no store, no rate-limit counter, no service, no key and no
// secret. Each deployment's identifiers are read from its configuration and compared; a secret is never in one (it is
// set per deployment with `wrangler secret put -c <config>`), and a production Worker refuses development's shape of
// session secret.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sessionSecretProblem } from "../cloud/src/worker.js";
import { stripJsonComments } from "./support/wranglerConfig.js";

const read = (f: string) => JSON.parse(stripJsonComments(readFileSync(f, "utf8"))) as Record<string, unknown>;
const PROD = read("cloud/wrangler.jsonc");
const TRY = read("cloud/wrangler.try.jsonc");
const RELAY = read("worker/wrangler.jsonc");

/** Every identifier a deployment holds a resource by: its name, databases, buckets, namespaces, queues and the like. */
function identifiers(cfg: Record<string, unknown>, at = ""): Map<string, string> {
  const out = new Map<string, string>();
  const ID_KEY = /^(?:name|database_id|database_name|bucket_name|namespace_id|id|preview_id|queue|index_name|script_name|service)$/;
  const walk = (v: unknown, path: string) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}.${i}`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
    else if (typeof v === "string" || typeof v === "number") { const key = path.split(".").pop()!; if (ID_KEY.test(key) && !/^(durable_objects|migrations|ratelimits)\.\d+\.name$|durable_objects\.bindings\.\d+\.name$|\.binding$|^ratelimits\.\d+\.name$/.test(path)) out.set(path, String(v)); }
  };
  walk(cfg, at);
  return out;
}

describe("production, /try and development share nothing", () => {
  it("no identifier of a resource is in two deployments: name, database, rate-limit counter, service", () => {
    const deployments = { production: identifiers(PROD), try: identifiers(TRY), relay: identifiers(RELAY) };
    expect(deployments.production.get("d1_databases.0.database_id")).toMatch(/^[0-9a-f-]{36}$/);
    const owner = new Map<string, string>();
    const shared: string[] = [];
    for (const [who, ids] of Object.entries(deployments)) {
      for (const [path, v] of ids) {
        // A service binding names the Worker it calls: that is the other deployment's name by design (kit11 → purser-try,
        // purser-try → kit11), never production's.
        if (/^services\.\d+\.service$/.test(path)) continue;
        const prev = owner.get(v);
        if (prev && prev !== who) shared.push(`${v}: ${prev} and ${who} (${path})`);
        owner.set(v, who);
      }
    }
    expect(shared).toEqual([]);
  });

  it("production calls no other Worker, and no other Worker calls production", () => {
    expect(PROD.services).toBeUndefined();
    for (const [who, cfg] of [["try", TRY], ["relay", RELAY]] as const) {
      const services = (cfg.services ?? []) as { service: string }[];
      expect({ who, prod: services.filter((s) => s.service === PROD.name) }).toEqual({ who, prod: [] });
    }
    expect((RELAY.services as { service: string }[]).map((s) => s.service)).toEqual([TRY.name]);
  });

  it("production runs on its own address, without /try's test-money switches, and no deployment has a wrangler env block", () => {
    const pv = PROD.vars as Record<string, string>, tv = TRY.vars as Record<string, string>;
    expect(pv.ORIGIN).not.toBe(tv.ORIGIN);
    expect(pv.RP_ID).not.toBe(tv.RP_ID);
    expect(pv.DEPLOYMENT).toBe("production");
    for (const k of ["ENGINE_MODE", "HANDS_ON", "ENGINE_CLAUDE"]) expect({ k, prod: pv[k] }).toEqual({ k, prod: undefined });
    // A wrangler env block inherits the top-level bindings unless it overrides each one: one could share a database.
    for (const cfg of [PROD, TRY, RELAY]) expect(cfg.env).toBeUndefined();
  });

  it("no secret is in a configuration: each deployment's is set apart, with wrangler secret put -c <its config>", () => {
    const SECRET_NAME = /SECRET|TOKEN|PASSWORD|PRIVATE|_KEY$|_KEYS$|API_KEY/;
    for (const cfg of [PROD, TRY, RELAY]) for (const k of Object.keys((cfg.vars ?? {}) as object)) expect({ name: cfg.name, k, secretish: SECRET_NAME.test(k) }).toEqual({ name: cfg.name, k, secretish: false });
    const doc = readFileSync("docs/cloud.md", "utf8");
    // Production's and /try's secrets are put each against its own configuration, never one value for both.
    expect(doc).toMatch(/wrangler secret put SESSION_SECRET -c cloud\/wrangler\.jsonc/);
    expect(doc).toMatch(/wrangler secret put SESSION_SECRET -c cloud\/wrangler\.try\.jsonc/);
  });

  it("development's secrets never reach the repository: .dev.vars and .env files are ignored, and none is committed", () => {
    const ignored = (f: string) => { try { execFileSync("git", ["check-ignore", "-q", "--no-index", f], { stdio: "ignore" }); return true; } catch { return false; } };
    for (const f of ["cloud/.dev.vars", "worker/.dev.vars", ".dev.vars", "cloud/.env"]) expect({ f, ignored: ignored(f) }).toEqual({ f, ignored: true });
    expect(ignored("cloud/wrangler.jsonc")).toBe(false);
    const tracked = execFileSync("git", ["ls-files", "--", "*.dev.vars", "*.dev.vars.*", ".env", "*/.env"], { encoding: "utf8" }).trim();
    expect(tracked).toBe("");
  });

  it("a production Worker refuses development's shape of session secret; /try and a real secret pass", () => {
    const dev = "s".repeat(48);
    expect(sessionSecretProblem(dev, "production")).toMatch(/development/);
    expect(sessionSecretProblem("abcdabcdabcdabcdabcdabcdabcdabcdabcd", "production")).toMatch(/development/);
    expect(sessionSecretProblem("short", "production")).toMatch(/not set/);
    expect(sessionSecretProblem(undefined, undefined)).toMatch(/not set/);
    // The control: a random secret in production, and the tests' own secret outside production.
    expect(sessionSecretProblem("q3Zp9vR2mXw7LkT4bN8cJ5hY1dF6gS0aE-uI_oP", "production")).toBeNull();
    expect(sessionSecretProblem(dev, undefined)).toBeNull();
  });
});
