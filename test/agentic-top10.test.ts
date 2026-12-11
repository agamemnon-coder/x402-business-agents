// The OWASP Top 10 for Agentic Applications mapping (X-PLAN-019, docs/security/SECURITY-MAPPING.md): all ten risks,
// each with a test that exists, and the assessment of Ask Purser and the OS assistant.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const doc = readFileSync("docs/security/SECURITY-MAPPING.md", "utf8");
const sec = doc.slice(doc.indexOf("## OWASP Top 10 for Agentic Applications"), doc.indexOf("## AI-model threats"));

describe("OWASP Top 10 for Agentic Applications", () => {
  it("maps ASI01 to ASI10, each to at least one test that exists", () => {
    for (let n = 1; n <= 10; n++) {
      const id = `ASI${String(n).padStart(2, "0")}`;
      const row = sec.split("\n").find((l) => l.startsWith(`| ${id} `));
      expect(row, id).toBeDefined();
      const tests = [...row!.matchAll(/`(test\/[^`]+\.test\.ts)`/g)].map((m) => m[1]!);
      expect(tests.length, id).toBeGreaterThan(0);
      for (const t of tests) expect(existsSync(t), `${id}: ${t}`).toBe(true);
    }
  });

  it("assesses Ask Purser and the Purser OS assistant", () => {
    expect(sec).toMatch(/\*\*Ask Purser, assessed:\*\*/);
    expect(sec).toMatch(/\*\*Purser OS assistant, assessed:\*\*/);
  });
});
