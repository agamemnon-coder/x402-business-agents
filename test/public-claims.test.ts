// X-PLAN-108: no public copy claims more than a dated record shows. The words that always overclaim may appear only
// in a denial ("nothing here is quantum-proof", "not ... bank-grade"), never as a claim.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const OVERCLAIM = /unhackable|100% secure|bank-grade|military-grade|quantum-proof|quantum-safe|fully secure|never be hacked|guaranteed secure|zero risk/i;
const DENIAL = /\b(nothing|not|no|never|claims nothing|isn't|is not)\b[^.]{0,60}$/i;
const PUBLIC = ["README.md", "JUDGES.md", ":(glob)docs/*.md", ":(glob)docs/pilot/*.md", ":(glob)src/redesign/*.ts", ":(glob)src/proof/*.ts", ":(glob)cloud/src/console*.ts", "cloud/src/approveView.ts", ":(glob)worker/src/*.ts"];

describe("public copy claims no more than the records", () => {
  it("every overclaiming word appears only inside a denial", () => {
    let out = "";
    try { out = execFileSync("git", ["grep", "-niE", OVERCLAIM.source, "--", ...PUBLIC], { encoding: "utf8" }); }
    catch (e) { if ((e as { status?: number }).status !== 1) throw e; }
    const claims = out.split("\n").filter(Boolean).filter((line) => {
      const text = line.replace(/^[^:]+:\d+:/, "");
      return [...text.matchAll(new RegExp(OVERCLAIM.source, "gi"))].some((m) => !DENIAL.test(text.slice(0, m.index)));
    });
    expect(claims).toEqual([]);
  });
});
