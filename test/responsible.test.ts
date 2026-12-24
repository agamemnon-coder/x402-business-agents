// "Who is responsible for what" (24 Dec 2026, cloud/src/consoleResponsible.ts). Breaks if a line names a clause that does
// not hold its words in both languages, if a word appears that promises what no text promises, or if the page grows.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CASES_WORDS } from "../cloud/src/consoleCases.js";
import { DECISION_WORDS } from "../cloud/src/consoleDecision.js";
import { RESPONSIBLE_LINES, RESPONSIBLE_WORDS } from "../cloud/src/consoleResponsible.js";
import { WORST_JS } from "../cloud/src/worstCaseView.js";

/** The text of clause "4.2" (or "9", the whole article) of a template, on one line, without its marks. */
function clause(file: string, n: string): string {
  const [art, sub] = n.split("."), md = readFileSync(`docs/compliance/templates/${file}`, "utf8");
  const body = new RegExp(`^## ${art}\\. [^\\n]*\\n([\\s\\S]*?)(?=^## )`, "m").exec(md)?.[1] ?? "";
  const text = sub ? new RegExp(`^${sub}\\. ([\\s\\S]*?)(?=^\\d+\\. |$(?![\\s\\S]))`, "m").exec(body)?.[1] ?? "" : body;
  return text.replace(/\*\*/g, "").replace(/\s+/g, " ");
}

describe("who is responsible for what", () => {
  it("every line's clause holds its words, in the English and the Dutch agreement", () => {
    for (const l of RESPONSIBLE_LINES) {
      expect(clause("pilot-agreement.md", l.clause), `${l.clause}: ${l.en}`).toContain(l.holds.en);
      expect(clause("pilotovereenkomst.md", l.clause), `${l.clause}: ${l.nl}`).toContain(l.holds.nl);
    }
  });
  it("is ten lines, and each party has at least one", () => {
    expect(RESPONSIBLE_LINES).toHaveLength(10);
    expect(new Set(RESPONSIBLE_LINES.map((l) => l.party))).toEqual(new Set(["you", "purser", "bank", "ai"]));
  });
  it("none of the new screens says insured, guaranteed or free of liability, in either language", () => {
    const all = JSON.stringify([RESPONSIBLE_LINES, RESPONSIBLE_WORDS, CASES_WORDS, DECISION_WORDS]) + WORST_JS;
    expect(all).not.toMatch(/insur|guarante|liabil|verzeker|garand|garantie|aansprakelijk/i);
  });
  it("both languages have the same words", () => {
    for (const w of [RESPONSIBLE_WORDS, CASES_WORDS, DECISION_WORDS]) expect(Object.keys(w.nl).sort()).toEqual(Object.keys(w.en).sort());
  });
});
