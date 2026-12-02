// Facts the repository cannot know and the owner must confirm with a provider (AI-governance review, v1.7.0): each is
// recorded in the register as "to confirm by owner" with the exact question to ask, and rendered in the register's own
// section, never as a fact. First of them: Anthropic's data retention, and whether zero data retention (ZDR) applies.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadRegister, registerMarkdown } from "../src/compliance/thirdParties.js";

describe("open questions for the owner", () => {
  const r = loadRegister();
  const anthropic = r.providers.find((p) => p.id === "anthropic")!;

  it("records Anthropic's data retention and ZDR as to confirm by the owner, with the exact question", () => {
    const q = anthropic.open_questions?.find((x) => x.topic === "data retention and zero data retention (ZDR)");
    expect(q).toBeDefined();
    expect(q!.status).toBe("to confirm by owner");
    expect(q!.question).toMatch(/retain/i);
    expect(q!.question).toMatch(/zero data retention|ZDR/);
    expect(q!.question).toMatch(/\?$/);
  });

  it("renders every open question in its own section of third-parties.md, and states none as a fact", () => {
    const md = registerMarkdown(r);
    expect(md).toContain("## To confirm by the owner");
    for (const p of r.providers) for (const q of p.open_questions ?? []) {
      expect(md).toContain(q.question);
      expect(q.status).toBe("to confirm by owner");
    }
    expect(readFileSync("docs/compliance/third-parties.md", "utf8")).toBe(md);
  });
});
