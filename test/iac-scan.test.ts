// P18-005: the infrastructure-as-code (the three wrangler configs) carries no secret, and production's config keeps
// its safe settings: no workers.dev, no samples, the engine on test money only.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SECRET_PATTERNS } from "../src/ops/bundleSecrets.js";

const CONFIGS = ["cloud/wrangler.jsonc", "cloud/wrangler.try.jsonc", "worker/wrangler.jsonc"];
const SECRET_KEY = /"([A-Z0-9_]*(SECRET|TOKEN|PASSWORD|PRIVATE|API_KEY|CREDENTIAL)[A-Z0-9_]*)"\s*:\s*"[^"]{8,}"/;

describe("infrastructure as code: the wrangler configs", () => {
  for (const f of CONFIGS) it(`${f} holds no secret value`, () => {
    const s = readFileSync(f, "utf8");
    for (const p of SECRET_PATTERNS) expect({ f, kind: p.kind, hit: new RegExp(p.re.source).test(s) }).toEqual({ f, kind: p.kind, hit: false });
    expect(SECRET_KEY.exec(s)?.[1] ?? null).toBeNull();
  });
  it("production's config: no workers.dev, DEPLOYMENT=production, the engine on test money", () => {
    const s = readFileSync("cloud/wrangler.jsonc", "utf8");
    expect(s).toMatch(/"workers_dev"\s*:\s*false/);
    expect(s).toMatch(/"DEPLOYMENT"\s*:\s*"production"/);
    expect(s).toMatch(/"ENGINE_MODE"\s*:\s*"test_money"/);
  });
});
