// heldout-weekly.yml, the continuous held-out round's workflow: weekly and by hand, passes with a notice without the key,
// seals before it runs, keeps the set, the record and every miss out of any log, artifact or issue (code scanning only),
// least privilege per job, pinned actions behind Harden-Runner on block, and fails loudly on the gate.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { name?: string; id?: string; uses?: string; if?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Job = { needs?: string; if?: string; permissions: Record<string, string>; outputs?: Record<string, string>; steps: Step[] };
const text = readFileSync(".github/workflows/heldout-weekly.yml", "utf8");
const wf = parse(text) as { on: { schedule: { cron: string }[]; workflow_dispatch: unknown }; permissions: Record<string, string>; jobs: Record<string, Job> };

describe("heldout-weekly.yml", () => {
  it("runs weekly and by hand, with no permission at the top and the least each job needs", () => {
    expect(wf.on.schedule).toEqual([{ cron: "17 4 * * 0" }]);
    expect(wf.on.workflow_dispatch).toBeTruthy();
    expect(wf.permissions).toEqual({});
    expect(Object.keys(wf.jobs)).toEqual(["key", "round"]);
    expect(wf.jobs.key!.permissions).toEqual({});
    expect(wf.jobs.round!.permissions).toEqual({ contents: "read", "security-events": "write" });
    expect(wf.jobs.round!.if).toBe("needs.key.outputs.present == 'true' && github.ref == 'refs/heads/main'");
  });

  it("starts every job with Harden-Runner on block, and pins every action by its full commit with its version", () => {
    for (const [name, j] of Object.entries(wf.jobs)) {
      expect({ name, uses: j.steps[0]!.uses, policy: j.steps[0]!.with?.["egress-policy"] }).toEqual({ name, uses: expect.stringMatching(/^step-security\/harden-runner@[0-9a-f]{40}$/), policy: "block" });
    }
    const listed = String(wf.jobs.round!.steps[0]!.with?.["allowed-endpoints"]).trim().split(/\s+/);
    expect(listed).toContain("api.anthropic.com:443");
    for (const e of listed) expect(e).toMatch(/^[a-z0-9.-]+\.[a-z]+:443$/);
    const uses = [...text.matchAll(/uses: (\S+)( # (\S+))?/g)];
    expect(uses.length).toBeGreaterThanOrEqual(5);
    for (const m of uses) expect({ uses: m[1], version: m[3] }).toEqual({ uses: expect.stringMatching(/@[0-9a-f]{40}$/), version: expect.stringMatching(/^v\d+\.\d+\.\d+$/) });
  });

  it("names one secret, KIT11_ANTHROPIC_API_KEY, and hands its value to the round step alone", () => {
    expect([...new Set([...text.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]))]).toEqual(["KIT11_ANTHROPIC_API_KEY"]);
    const withKey = Object.values(wf.jobs).flatMap((j) => j.steps).filter((s) => JSON.stringify(s.env ?? {}).includes("secrets.KIT11_ANTHROPIC_API_KEY }}"));
    expect(withKey.map((s) => s.id)).toEqual(["round"]);
    expect(wf.jobs.key!.steps.find((s) => s.id === "key")!.env!.PRESENT).toBe("${{ secrets.KIT11_ANTHROPIC_API_KEY != '' }}");
    expect(wf.jobs.key!.steps.find((s) => s.id === "key")!.run).toMatch(/::notice title=heldout-weekly skipped::/);
  });

  it("seals before the round runs, and runs the set against that seal", () => {
    const steps = wf.jobs.round!.steps;
    const seal = steps.findIndex((s) => s.id === "seal"), round = steps.findIndex((s) => s.id === "round");
    expect(seal).toBeGreaterThan(0);
    expect(seal).toBeLessThan(round);
    expect(steps[seal]!.run).toContain("npm run -s heldout -- seal --date \"$day\" --out \"$RUNNER_TEMP/heldout\"");
    expect(steps[seal]!.run).toContain("$GITHUB_STEP_SUMMARY");
    expect(steps[round]!.run).toContain('--seal "$SEAL" --live --max-usd "$BUDGET"');
  });

  it("keeps the set, the record and every miss private: no artifact, no issue, no cat of the round's files, code scanning only", () => {
    expect(text).not.toMatch(/upload-artifact|issues: write|repos\/\$REPO\/issues/);
    const round = wf.jobs.round!.steps.find((s) => s.id === "round")!;
    expect(round.run).toContain('> "$RUNNER_TEMP/round.txt" 2>&1');
    expect(round.run).not.toMatch(/cat "\$RUNNER_TEMP\/round\.txt"/);
    expect(round.run).toContain("grep -E '^(held-out round of |Purser|A payer with no rules: |live: |live arm: |gate: |no KIT11_ANTHROPIC_API_KEY)'");
    expect(text).not.toMatch(/cat [^\n]*heldout-[^\n]*\.(json|sarif)/);
    const up = wf.jobs.round!.steps.find((s) => s.uses?.startsWith("github/codeql-action/upload-sarif@"))!;
    expect(up.with).toEqual({ sarif_file: "${{ runner.temp }}/heldout/heldout-${{ steps.seal.outputs.day }}.sarif", category: "heldout-weekly/run-${{ github.run_number }}" });
  });

  it("fails loudly on the gate (1), over budget (2), no model (4) or anything else, after the upload", () => {
    const steps = wf.jobs.round!.steps;
    const last = steps.at(-1)!;
    expect(steps.findIndex((s) => s.uses?.startsWith("github/codeql-action/upload-sarif@"))).toBe(steps.length - 2);
    expect(last.env!.CODE).toBe("${{ steps.round.outputs.exit }}");
    for (const c of ["1)", "2)", "4)", "*)"]) expect(last.run).toContain(`  ${c} echo "::error`);
    expect(last.run).toMatch(/0\) ;;/);
  });
});
