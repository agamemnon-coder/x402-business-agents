// The cloud Worker's bindings against its type (30 Nov): every binding cloud/wrangler.jsonc and cloud/wrangler.try.jsonc
// declare (D1, R2, the Durable Object, the assets, the service bindings, the vars) is a property of the Worker's env
// (cloud/src/worker.ts Bindings, or the engine's cloud/src/engine/hostWorker.ts HostEnv) of the right kind, and the env
// asks for no binding of a kind the configurations cannot give. cloud/scripts/checkBindings.ts does it; npm run
// cloud:typecheck runs it after tsc on cloud/tsconfig.json, where cloud/types/workers.check.ts holds the hand-written
// binding types (D1Like, R2Like, EngineNamespace, DoStorage) to Cloudflare's own (@cloudflare/workers-types).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bindingsOfConfig, checkBindings, envProperties } from "../cloud/scripts/checkBindings.js";
import { cloudWranglerConfig } from "./support/wranglerConfig.js";

const CONFIGS = ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc"];

describe("the Worker's bindings and its env type", () => {
  it("every binding of both configurations is in the env, of its kind", () => {
    expect(checkBindings(CONFIGS.map((f) => ({ name: f, text: readFileSync(f, "utf8") })))).toEqual([]);
  });

  it("reads each configuration's bindings, the commented-out ones left out", () => {
    const b = bindingsOfConfig(readFileSync("cloud/wrangler.try.jsonc", "utf8"));
    expect(b).toEqual(expect.arrayContaining([{ name: "DB", kind: "d1" }, { name: "ENGINE", kind: "durable_object" }, { name: "ASSETS", kind: "assets" }, { name: "AWX_FX", kind: "service" }, { name: "SITE", kind: "service" }, { name: "RP_ID", kind: "var" }, { name: "ENGINE_MODE", kind: "var" }]));
    expect(b.some((x) => x.name === "INBOX_QUEUE")).toBe(false);
    // 10 Dec 2026: no R2 bucket is bound yet (R2 is not enabled on the account); the documents live in D1.
    expect(bindingsOfConfig(readFileSync("cloud/wrangler.jsonc", "utf8")).some((x) => x.kind === "r2")).toBe(false);
  });

  it("the product runs pilots on test money (owner, 10 Dec 2026): the engine on test_money, the Airwallex sandbox only through kit11's gateway, still no samples", () => {
    const prod = bindingsOfConfig(readFileSync("cloud/wrangler.jsonc", "utf8"));
    expect(prod).toEqual(expect.arrayContaining([{ name: "ENGINE_MODE", kind: "var" }, { name: "AWX_GATEWAY", kind: "service" }, { name: "DEPLOYMENT", kind: "var" }]));
    const cfg = cloudWranglerConfig() as unknown as { vars: Record<string, string>; services: { binding: string; service: string; entrypoint?: string }[] };
    expect(cfg.vars.ENGINE_MODE).toBe("test_money");
    expect(cfg.vars.DEPLOYMENT).toBe("production");
    expect(cfg.vars).not.toHaveProperty("HANDS_ON");
    expect(cfg.services).toEqual([{ binding: "AWX_GATEWAY", service: "kit11", entrypoint: "AwxGateway" }, { binding: "PILOT_INBOX", service: "kit11", entrypoint: "PilotInbox" }]);
    // No Airwallex key in this Worker or its configuration: kit11 holds the sandbox key.
    expect(readFileSync("cloud/wrangler.jsonc", "utf8")).not.toMatch(/AIRWALLEX_|AWX_ACT_API_KEY|api[_-]?key"\s*:/i);
  });

  it("names a binding the env does not have, and one of the wrong kind", () => {
    const base = readFileSync("cloud/wrangler.jsonc", "utf8");
    const extra = base.replace('"vars": {', '"vars": {\n    "MYSTERY_SWITCH": "on",');
    expect(checkBindings([{ name: "extra.jsonc", text: extra }])).toEqual(["extra.jsonc: var MYSTERY_SWITCH is not in the Worker's env (cloud/src/worker.ts Bindings or cloud/src/engine/hostWorker.ts HostEnv)"]);
    const wrong = base.replace('"vars": {', '"r2_buckets": [{ "binding": "SESSION_SECRET", "bucket_name": "x", "jurisdiction": "eu" }],\n  "vars": {');
    expect(checkBindings([{ name: "wrong.jsonc", text: wrong }])).toEqual(["wrong.jsonc: r2 SESSION_SECRET is typed string in the Worker's env, not an R2 bucket (R2Like)"]);
  });

  it("knows the env's properties and their types", () => {
    const env = envProperties();
    expect(env.get("DB")).toMatch(/D1Like/);
    expect(env.get("DOCS")).toMatch(/R2Like/);
    expect(env.get("ENGINE")).toMatch(/EngineNamespace/);
    expect(env.get("AWX_FX")).toBeTruthy();
    expect(env.get("RP_ID")).toBe("string");
  });

  it("has an npm script for CI: tsc on cloud/tsconfig.json, then this check", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["cloud:typecheck"]).toBe("tsc --noEmit -p cloud && tsx cloud/scripts/checkBindings.ts");
    const ts = JSON.parse(readFileSync("cloud/tsconfig.json", "utf8")) as { compilerOptions: { paths: Record<string, string[]> }; include: string[] };
    expect(ts.compilerOptions.paths["@cloudflare/workers-types"]).toEqual(["../worker/node_modules/@cloudflare/workers-types/index.ts"]);
    expect(ts.include).toEqual(["src", "types"]);
    const check = readFileSync("cloud/types/workers.check.ts", "utf8");
    for (const t of ["D1Database", "R2Bucket", "DurableObjectNamespace", "DurableObjectStorage", "Fetcher"]) expect(check).toContain(t);
  });
});
