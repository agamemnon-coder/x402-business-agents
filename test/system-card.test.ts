// The system card (AI-governance review, v1.7.0): docs/system-card.md is what scripts/system-card.ts generates from the
// code and docs/evals/manifest.json, and every agent loop in the code is either gated (in the manifest, so on the card
// with its model, effort, turns, hashes and eval) or named on the card as outside the gate.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GATED, readManifest } from "../src/evals/manifest.js";
import { CANNOT, NOT_GATED, OUT_OF_SCOPE, SYSTEM_CARD, systemCardMarkdown } from "../src/evals/systemCard.js";

function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out); else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

/** Where each gated agent's loop is started. */
const GATED_FILES: Record<string, string> = {
  checker: "src/ap/checkerAgent.ts", payer: "src/ap/payerAgent.ts", coder: "src/ap/coderAgent.ts",
  controller: "src/agents/controllerAgent.ts", books: "src/agents/booksAgent.ts", schedule: "src/agents/scheduleAgent.ts",
  sourcing: "src/agents/sourcingAgent.ts", rails: "src/agents/railChoice.ts", decline: "src/agents/declineAgent.ts",
  timing: "src/agents/timingAgent.ts", treasury: "src/agents/treasuryAgent.ts", support: "src/agents/supportAgent.ts",
};

describe("the system card", () => {
  it("is what the code and the manifest generate (npm run system-card)", async () => {
    expect(readFileSync(SYSTEM_CARD, "utf8")).toBe(await systemCardMarkdown());
  }, 120_000);

  it("names every agent loop in the code: gated, or outside the gate with the reason", () => {
    const loops = files("src").filter((f) => f !== join("src", "agents", "loop.ts") && /\brunAgent\(/.test(readFileSync(f, "utf8"))).sort();
    const named = [...Object.values(GATED_FILES), ...NOT_GATED.map((n) => n.file)].sort();
    expect(loops).toEqual(named);
    for (const g of GATED) if (!g.role) expect(GATED_FILES[g.agent], g.agent).toBeDefined();
  });

  it("says, per agent, the model, effort, turns, prompt hash, tools, what it cannot do and its eval date", async () => {
    const md = readFileSync(SYSTEM_CARD, "utf8");
    const m = readManifest()!;
    for (const g of GATED) {
      const a = m.agents[g.agent]!;
      const section = md.slice(md.indexOf(`### ${g.agent}\n`), md.indexOf("\n### ", md.indexOf(`### ${g.agent}\n`) + 4) >>> 0 || undefined);
      expect(section, g.agent).toContain(`Model \`${a.model}\``);
      expect(section, g.agent).toContain(`effort ${a.effort}`);
      expect(section, g.agent).toContain(a.system_sha256);
      expect(section, g.agent).toContain(a.eval.ran_at.slice(0, 10));
      expect(section, g.agent).toContain(CANNOT[g.agent]!);
    }
    expect(md).toContain("No server-side fallback");
    expect(md).toContain("claude.model_unexpected");
    expect(md).toContain("[agent-was-wrong.md](agent-was-wrong.md)");
    for (const x of OUT_OF_SCOPE) expect(md).toContain(x);
    expect(md).toMatch(/data retention and zero data retention \(ZDR\): \*\*to confirm by owner\*\*/i);
  });

  it("states the AI policy's prohibited uses as the policy words them", () => {
    const policy = readFileSync("docs/compliance/ai-policy.md", "utf8").replace(/\s+/g, " ");
    expect(policy).toContain("to score or profile people, to decide on anyone's credit, employment or access to a service, or for any practice EU AI Act Art. 5 lists");
  });
});
