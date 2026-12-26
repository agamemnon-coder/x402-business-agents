// ASVS V1.10.1: every change is traceable to a ticket. scripts/pr-change-ticket.ts, run by
// .github/workflows/change-ticket.yml from the base branch, fails a pull request whose description names no issue of
// this repository, or names only a pull request or an issue closed as not planned. Refusals first.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REPO, ticketProblems, ticketRefs } from "../scripts/pr-change-ticket.js";

const issue = (number: number, over: Record<string, unknown> = {}) => ({ number, state: "open", state_reason: null, ...over });

describe("the change-ticket gate", () => {
  it("refuses a description that names no issue, or one only inside an HTML comment", () => {
    expect(ticketProblems("## What changed\n\nA fix.", "someone", [])[0]).toMatch(/names no issue/);
    expect(ticketProblems("<!-- Closes #12 -->", "someone", [issue(12)])[0]).toMatch(/names no issue/);
    expect(ticketProblems("see issue 12", "someone", [issue(12)])[0]).toMatch(/names no issue/);
  });

  it("refuses a number that is a pull request, an issue closed as not planned, or no issue at all", () => {
    expect(ticketProblems("Closes #12", "someone", [issue(12, { pull_request: { url: "x" } })])[0]).toMatch(/None of #12 is an open or completed issue/);
    expect(ticketProblems("Refs #12", "someone", [issue(12, { state: "closed", state_reason: "not_planned" })])[0]).toMatch(/None of #12/);
    expect(ticketProblems("Fixes #12", "someone", [{ message: "Not Found" }])[0]).toMatch(/None of #12/);
    // A number the API answered for, but not one the description named, does not count.
    expect(ticketProblems("Fixes #12", "someone", [issue(13)])[0]).toMatch(/None of #12/);
  });

  it("passes an issue named with a linking word or its address; a completed issue counts", () => {
    expect(ticketRefs(`Closes #7. Part of #9, refs: #9 and https://github.com/${REPO}/issues/31 but not https://github.com/other/repo/issues/5`)).toEqual([7, 9, 31]);
    expect(ticketProblems("Resolves #7", "someone", [issue(7)])).toEqual([]);
    expect(ticketProblems("Part of #7", "someone", [issue(7, { state: "closed", state_reason: "completed" })])).toEqual([]);
  });

  it("Dependabot's pull requests are their own ticket", () => {
    expect(ticketProblems("Bumps zod from 4.6.6 to 4.6.7.", "dependabot[bot]", [])).toEqual([]);
  });

  it("the workflow reads the description only through the environment, checks digits only, and runs the base's script", () => {
    const wf = readFileSync(".github/workflows/change-ticket.yml", "utf8");
    expect(wf).toMatch(/on:\n {2}pull_request:\n {4}types: \[opened, edited, synchronize, reopened\]/);
    expect(wf).toContain("PR_BODY: ${{ github.event.pull_request.body || steps.pr.outputs.body }}");
    expect(wf).toContain("ref: ${{ github.event.pull_request.base.sha || steps.pr.outputs.base }}");
    expect(wf).toContain("case \"$n\" in (*[!0-9]*|'') continue;; esac");
    expect(wf).not.toMatch(/run: [^\n]*\$\{\{ github\.event/);
    expect(wf).toMatch(/^permissions: \{\}$/m);
    expect(wf).toContain("node scripts/pr-change-ticket.ts check");
  });
});

describe("X-591-003: a bot's pull request may name its workflow run", () => {
  it("accepts a [bot] author naming a run of this repository, and refuses a person or another repository's run", async () => {
    const { ticketProblems } = await import("../scripts/pr-change-ticket.js");
    const run = "Made by https://github.com/agamemnon-coder/x402-business-agents/actions/runs/48582891350";
    expect(ticketProblems(run, "github-actions[bot]", [])).toEqual([]);
    expect(ticketProblems(run, "someone", []).length).toBe(1);
    expect(ticketProblems("Made by https://github.com/evil/repo/actions/runs/1", "github-actions[bot]", []).length).toBe(1);
    expect(ticketProblems(`<!-- ${run} -->`, "github-actions[bot]", []).length).toBe(1);
  });
});
