// What the documents say about the AI around the code, held to the workflows (v1.7.0 security review): an assistant
// holds a short-lived token and the API key during a run (GOVERNANCE.md); the review is not on every pull request
// (CLAUDE.md); what @claude may run without asking, and that a comment under a stranger's thread starts nothing
// (docs/ai-engineering.md); findings go to code scanning, never public (docs/ai-engineering.md, SECURITY.md).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");
const flat = (p: string) => read(p).replace(/\s+/g, " ");

describe("the documents say what the AI workflows do", () => {
  it("GOVERNANCE.md: an assistant never merges or changes a setting, and holds keys only during a run", () => {
    const g = flat("GOVERNANCE.md");
    expect(g).not.toMatch(/never merges?, holds? a key or changes? a setting/);
    expect(g).toContain("during a run, a short-lived GitHub token and the Anthropic API key");
  });

  it("docs/ai-engineering.md: the pre-approved tools are the workflow's, the list is strict, and a stranger's thread starts nothing", () => {
    const md = flat("docs/ai-engineering.md");
    const wf = read(".github/workflows/claude.yml");
    for (const c of /--allowedTools "([^"]+)"/.exec(wf)![1]!.split(",")) expect(md).toContain(`\`${c.replace(/^Bash\((.*?)(:\*)?\)$/, "$1")}\``);
    // And that the list is strict: default mode, not the action's auto mode, which may pass a call no rule allows.
    expect(wf).toContain("--permission-mode default\n");
    expect(md).toContain("`--permission-mode default`, so a call outside this list is refused");
    expect(md).not.toContain("npx vitest run`), which are the only commands pre-approved");
    expect(md).toContain("The thread's author must be trusted too");
    expect(md).toContain("`@claude` under a stranger's issue does nothing, even from a maintainer");
    expect(md).toContain("egress-policy: block");
  });

  it("findings go to code scanning, readable by people with write access; no issue is opened", () => {
    const md = flat("docs/ai-engineering.md");
    for (const w of ["code scanning", "write access", "AI_FINDINGS_KEY", "held back until fixed"]) expect({ w, in: md.includes(w) }).toEqual({ w, in: true });
    expect(md).not.toMatch(/opens one issue labelled|labelled `ai-security-audit`/);
    const sec = flat("SECURITY.md");
    expect(sec).toContain("never in a public issue");
    expect(sec).toContain("code scanning");
    const loop = flat("docs/redteam/learning-loop.md");
    expect(loop).not.toContain("redteam-finding");
    expect(loop).toContain("held back until fixed");
  });
});
