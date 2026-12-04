// docs/ai-engineering.md (2 Dec 2026): the AI in the product and around the code on one page, with its header and an
// animated picture drawn by scripts/page-heroes/ai.ts. The pictures are what the script draws and keep the kit's
// rules; the page opens with the header and the picture; every figure and name it states is the workflows' and the
// code's; each limit is said; and the page is linked from the docs index, the security index and the review's page.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { svgRules } from "../scripts/page-kit.js";
import { ALT, AROUND, FACTS, PAGE, PRODUCT, TOP, aiSvgs, modelName, withTop } from "../scripts/page-heroes/ai.js";

const read = (p: string) => readFileSync(p, "utf8");
const md = read(PAGE);
type Wf = { on: Record<string, unknown>; jobs: Record<string, { "timeout-minutes": number; if?: string; steps: { uses?: string; with?: Record<string, unknown> }[] }> };
const wf = (p: string) => parse(read(p)) as Wf;
const turns = (p: string) => Number(/--max-turns (\d+)/.exec(read(p))![1]);

describe("docs/ai-engineering.md's picture and header", () => {
  it("the pictures are what the script draws, and keep the kit's rules (no script, nothing outside, reduced motion)", () => {
    const svgs = aiSvgs();
    expect(Object.keys(svgs)).toEqual(["docs/assets/pages/ai-engineering-dark.svg", "docs/assets/pages/ai-engineering-light.svg"]);
    for (const [f, svg] of Object.entries(svgs)) {
      expect({ f, same: existsSync(f) && read(f) === svg }).toEqual({ f, same: true });
      expect({ f, bad: svgRules(svg) }).toEqual({ f, bad: [] });
      expect(svg).toMatch(/@keyframes/);
      expect(svg).toMatch(/class="(rail|pkt)"/);
      for (const c of [...PRODUCT, ...AROUND]) expect(svg).toContain(c.title);
    }
  });

  it("the page opens with the header and the picture, and the script would leave it as it is", () => {
    expect(md.startsWith(`${TOP}\n\n`)).toBe(true);
    expect(withTop(md)).toBe(md);
    expect(md.match(/^# /gm)).toHaveLength(1);
  });

  it("the alt text and the picture name what is there: the agents' files, the model, who may call @claude", () => {
    for (const [name, file] of [["Reader", "read.ts"], ["Checker", "checkerAgent.ts"], ["Coder", "coderAgent.ts"], ["Payer", "payerAgent.ts"]] as const) {
      expect(FACTS.payablesAgents).toContain(name);
      expect({ file, there: existsSync(`src/ap/${file}`) }).toEqual({ file, there: true });
    }
    expect(modelName(FACTS.model)).toBe("Claude Opus 5.5");
    expect(ALT).toContain(FACTS.mention.associations.join(", "));
    expect(ALT).toContain(FACTS.audit.category);
  });
});

describe("its facts are the workflows'", () => {
  it("every Claude workflow uses the model and the key the page names, through the action it names", () => {
    for (const [p, action] of [[FACTS.mention.workflow, FACTS.mention.action], [FACTS.audit.workflow, FACTS.audit.action], [FACTS.review.workflow, FACTS.review.action]] as const) {
      const t = read(p);
      expect({ p, model: t.includes(FACTS.model), key: t.includes(`secrets.${FACTS.envName}`), action: new RegExp(`uses: ${action}@[0-9a-f]{40} `).test(t) }).toEqual({ p, model: true, key: true, action: true });
      expect(md).toContain(`(../${p})`);
    }
  });

  it("@claude: who may start it, its turns and minutes, the App to install", () => {
    const w = wf(FACTS.mention.workflow), j = w.jobs.claude!;
    for (const a of FACTS.mention.associations) expect(j.if).toContain(`"${a}"`);
    expect(turns(FACTS.mention.workflow)).toBe(FACTS.mention.turns);
    expect(j["timeout-minutes"]).toBe(FACTS.mention.minutes);
    expect(md).toContain(`at most ${FACTS.mention.turns} turns and ${FACTS.mention.minutes} minutes`);
    expect(md).toContain(FACTS.mention.app);
  });

  it("the review: claude-code-action since 4 Dec (the old action pinged a retired model), read-only tools, its turns and minutes", () => {
    const t = read(FACTS.review.workflow), w = wf(FACTS.review.workflow);
    expect(t).not.toMatch(/uses:\s*anthropics\/claude-code-security-review/);
    expect(t).toContain(`--allowedTools "${FACTS.review.tools.map((x) => (x.startsWith("git ") ? `Bash(${x}:*)` : x)).join(",")}"\n`);
    expect(turns(FACTS.review.workflow)).toBe(FACTS.review.turns);
    expect(w.jobs.review!["timeout-minutes"]).toBe(FACTS.review.minutes);
    expect(md).toContain(`at most ${FACTS.review.turns} turns and ${FACTS.review.minutes} minutes a run`);
    expect(md).toContain("pinged a retired model");
    expect(ALT).toContain(FACTS.review.action);
  });

  it("the audit: when, its code scanning category, its tools, its turns and minutes", () => {
    const w = wf(FACTS.audit.workflow);
    expect((w.on.schedule as { cron: string }[])[0]!.cron).toBe(FACTS.audit.cron);
    expect(md).toContain("every Monday at\n05:23 UTC");
    expect(read(FACTS.audit.workflow)).toContain(`--allowedTools ${FACTS.audit.tools.join(",")}\n`);
    expect(read(FACTS.audit.workflow)).toContain("--permission-mode default\n");
    expect(turns(FACTS.audit.workflow)).toBe(FACTS.audit.turns);
    expect(w.jobs.audit!["timeout-minutes"]).toBe(FACTS.audit.minutes);
    expect(md).toContain(`at most ${FACTS.audit.turns} turns and ${FACTS.audit.minutes} minutes`);
    expect(md).toContain(`\`${FACTS.audit.category}\``);
    expect(read(FACTS.audit.workflow)).toContain(`category: ${FACTS.audit.category}\n`);
    expect((wf(FACTS.redteam.workflow).on.schedule as { cron: string }[])[0]!.cron).toBe(FACTS.redteam.cron);
  });
});

describe("the page says each limit plainly, and is linked", () => {
  it("advisory, forks never, the key a repository secret, people sign the money and merge, test money only", () => {
    for (const w of ["**Advisory.**", "**Forks never.**", "**The key is a repository secret.**", "**People sign the money.**", "prompt injection", "never on `main`", "Test money only", "https://github.com/apps/claude", "CodeQL", "Semgrep"]) {
      expect({ w, in: md.includes(w) }).toEqual({ w, in: true });
    }
  });

  it("links the existing pages on the AI in the product", () => {
    for (const l of ["payables.md", "claude.md", "agents.md", "mcp.md", "zero-trust.md#the-hostile-model", "agent-evals.md", "worst-case-ai.md#held-out-follow-ups-100-new-invoices-each", "redteam/learning-loop.md", "evidence/redteam-api.md", "security/ai-security-review.md"]) {
      expect({ l, linked: md.includes(`(${l})`) }).toEqual({ l, linked: true });
    }
  });

  it("is linked from docs/README.md, docs/security/README.md and the AI security review's page", () => {
    expect(read("docs/README.md")).toContain("[ai-engineering.md](ai-engineering.md)");
    expect(read("docs/security/README.md")).toContain("[ai-engineering.md](../ai-engineering.md)");
    expect(read("docs/security/ai-security-review.md")).toContain("[ai-engineering.md](../ai-engineering.md)");
  });
});
