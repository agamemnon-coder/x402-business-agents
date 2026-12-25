// ASVS V14.2.2: a production deployment of Purser Cloud carries no samples. With DEPLOYMENT=production (the product's
// cloud/wrangler.jsonc) the guest sign-in to the demo company, a session or the public key of the demo company, and a
// session of any test company answer 404; the test-money deployment (purser-try) keeps its demo on purpose.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEMO_API_KEY } from "../cloud/src/auth.js";
import { testCloud } from "./support/cloud.js";

const config = (f: string) => readFileSync(new URL(`../cloud/${f}`, import.meta.url), "utf8");

describe("no samples in a production deployment", () => {
  it("the demo deployment serves the guest sign-in and the demo key; production refuses both and a guest session made before", async () => {
    const c = testCloud();
    try {
      const g = await c.req("POST", "/v1/auth/guest", { key: null });
      expect(g.status).toBe(200);
      const session = (g.json as { session: string }).session;
      expect((await c.req("GET", "/v1/vendors", { key: session })).status).toBe(200);
      expect((await c.req("GET", "/v1/vendors", { key: DEMO_API_KEY })).status).toBe(200);
      c.env.noSamples = true;
      expect((await c.req("POST", "/v1/auth/guest", { key: null })).status).toBe(404);
      expect((await c.req("GET", "/v1/vendors", { key: session })).status).toBe(404);
      expect((await c.req("GET", "/v1/vendors", { key: DEMO_API_KEY })).status).toBe(404);
      // A real company is not affected.
      const t = await c.tenant("acme");
      expect((await c.req("GET", "/v1/vendors", { key: t.session })).status).toBe(200);
    } finally { c.close(); }
  });

  it("the product's config says production and turns on no demo; the test-money deployment does not", () => {
    const prod = config("wrangler.jsonc");
    expect(prod).toMatch(/"DEPLOYMENT": "production"/);
    // 10 Dec 2026 (owner, the pilot programme): the engine runs on test money in the product too (ENGINE_MODE test_money is
    // the only mode there is); the hands-on demo stays off. 16 Dec 2026 (owner): Claude reads for the pilots, so the
    // capability ENGINE_CLAUDE is on; only a pilot company reads, and only once the owner set the key (test/pilot-claude-on.test.ts).
    expect(prod).not.toMatch(/"HANDS_ON": "on"/);
    expect(prod).toMatch(/"ENGINE_CLAUDE": "on"/);
    expect(prod).toMatch(/"ENGINE_MODE": "test_money"/);
    expect(config("wrangler.try.jsonc")).not.toMatch(/"DEPLOYMENT": "production"/);
    const worker = readFileSync(new URL("../cloud/src/worker.ts", import.meta.url), "utf8");
    expect(worker).toContain('b.DEPLOYMENT === "production" ? { noSamples: true } : {}');
    // The admin's passkey is asked for on every deployment, whatever DEPLOYMENT says.
    expect(worker).toMatch(/^\s+adminPasskeys: "required" as const, /m);
  });
});
