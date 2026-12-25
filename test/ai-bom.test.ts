// X-591-016: the AI bill of materials (docs/security/ai-bom.json, npm run ai-bom): every Claude model Purser may name,
// which role runs on which, the model behind Ask Purser, the evaluation manifest it was measured against, and every AI
// package in the lockfiles with its version and the registry's integrity hash (sha512). The committed file is what the
// code and the lockfiles say now; a model or a package changed without a new record fails here.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aiBom } from "../scripts/ai-bom.js";
import { CURRENT_MODELS, EVALUATED_MODELS } from "../src/claude/models.js";

/** A model named in code: a Claude id, a local Qwen id. Comments and words about a model are not a use. */
const NAMED = /["'`](claude-(?:haiku|sonnet|opus|fable)-\d[\d-]*|qwen3-[0-9a-z-]+)["'`]/g;
/** A constant that sets a model, or a request that names one by its constant. */
const SETS = /export const [A-Z_]*MODELS?\b[^=\n]*=|\bmodel: (?:HAIKU|SONNET|OPUS)\b/;
/** Files that set a model and are no use of their own, each with the reason. */
const NO_USE: Record<string, string> = {
  "src/claude/models.ts": "the lists themselves", "src/claude/reader.ts": "models.roles, reader.*",
  "src/ap/checkerCore.ts": "models.roles, checker", "src/ap/payerCore.ts": "models.roles, payer", "src/ap/coderCore.ts": "models.roles, coder",
  "src/autonomy/sourcingCore.ts": "models.roles, sourcing", "src/agents/timingCore.ts": "models.roles, timing",
  "src/evals/scorecard.ts": "a test run", "src/sentinel/report.ts": "the advisor's constant", "src/guard/types.ts": "the triage's constant", "src/partners/data.ts": "words on a page: the models' names",
};
const under = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.name === "node_modules" || e.name === "dist" ? [] : e.isDirectory() ? under(join(dir, e.name)) : e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") ? [join(dir, e.name).replaceAll("\\", "/")] : []);
const code = ["src", "cloud/src", "worker/src", "appliance/workstation/src", "appliance/shell/src"].flatMap(under).map((f) => [f, readFileSync(f, "utf8")] as const);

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

  it("leaves out no model the code names and no file that sets one (24 Dec 2026: the local models, Guard's triage and the demos were missing)", () => {
    const b = aiBom();
    const known = new Set([...b.models.allowed, ...b.models.local.map((m) => m.id), ...b.models.retirements.map((r) => r.model)]);
    const named = code.flatMap(([f, s]) => [...s.matchAll(NAMED)].map((m) => ({ f, id: m[1]! })));
    expect(named.some((n) => n.id.startsWith("qwen3-"))).toBe(true);
    expect(named.filter((n) => !known.has(n.id))).toEqual([]);
    const sets = code.filter(([, s]) => SETS.test(s) && [...s.matchAll(NAMED)].length + (/\bmodel: (?:HAIKU|SONNET|OPUS)\b/.test(s) ? 1 : 0) > 0).map(([f]) => f);
    expect(sets).toEqual(expect.arrayContaining(["src/guard/triage.ts", "worker/src/talkRound.ts", "src/growth/agents.ts"]));
    const files = new Set(b.models.uses.map((u) => u.file));
    expect(sets.filter((f) => !files.has(f) && !Object.hasOwn(NO_USE, f))).toEqual([]);
    for (const m of b.models.local) { expect(m.sha256, m.id).toMatch(/^[0-9a-f]{64}$/); expect(m.commit, m.id).toMatch(/^[0-9a-f]{40}$/); }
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
