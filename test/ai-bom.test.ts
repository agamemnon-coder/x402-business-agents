// X-591-016: the AI bill of materials (docs/security/ai-bom.json, npm run ai-bom): every Claude model Purser may name,
// which role runs on which, the model behind Ask Purser, the evaluation manifest it was measured against, and every AI
// package in the lockfiles with its version and the registry's integrity hash (sha512). The committed file is what the
// code and the lockfiles say now; a model or a package changed without a new record fails here.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { aiBom } from "../scripts/ai-bom.js";
import { CURRENT_MODELS, EVALUATED_MODELS } from "../src/claude/models.js";

describe("the AI bill of materials (X-591-016)", () => {
  it("is what the code and the lockfiles say now", () => {
    expect(readFileSync("docs/security/ai-bom.json", "utf8")).toBe(`${JSON.stringify(aiBom(), null, 2)}\n`);
  });

  it("names every model once, each role on an evaluated one, and Ask Purser's model", () => {
    const b = aiBom();
    expect(b.models.allowed).toEqual([...CURRENT_MODELS].sort());
    expect(b.models.evaluated).toEqual([...EVALUATED_MODELS]);
    for (const [role, ms] of Object.entries(b.models.roles)) for (const m of ms) expect(EVALUATED_MODELS, `${role}: ${m}`).toContain(m);
    expect(EVALUATED_MODELS).toContain(b.models.ask);
    expect(b.models.eval_manifest_sha256).toBe(createHash("sha256").update(readFileSync("docs/evals/manifest.json")).digest("hex"));
  });

  it("pins every AI package with the registry's sha512 integrity, in each lockfile", () => {
    const b = aiBom();
    const names = b.packages.map((p) => p.name);
    expect(names).toContain("@anthropic-ai/sdk");
    expect(names).toContain("@modelcontextprotocol/sdk");
    for (const p of b.packages) {
      expect(p.integrity, `${p.lockfile} ${p.path}`).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
      expect(p.version).toMatch(/^\d+\.\d+\.\d+/);
      expect(p.resolved).toMatch(/^https:\/\/registry\.npmjs\.org\//);
    }
  });
});
