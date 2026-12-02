// The AI security review workflow (2 Dec 2026; docs/security/ai-security-review.md): Anthropic's action pinned by
// commit, never on a fork's pull request (the action is not hardened against prompt injection), least privilege, the
// repository's own instructions, and a job that passes with a notice when the key is not set.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const path = ".github/workflows/claude-security-review.yml";
const text = readFileSync(path, "utf8");
const wf = parse(text) as { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, { if?: string; permissions: Record<string, string>; steps: { uses?: string; if?: string; with?: Record<string, unknown> }[] }> };
const job = wf.jobs.review!;

describe("the AI security review", () => {
  it("runs on pull requests only, never pull_request_target, and never on a fork's", () => {
    expect(Object.keys(wf.on)).toEqual(["pull_request"]);
    expect(text).not.toContain("pull_request_target");
    expect(job.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
  });
  it("has no permissions at the top and only read contents and write pull-request comments in its job", () => {
    expect(wf.permissions).toEqual({});
    expect(job.permissions).toEqual({ contents: "read", "pull-requests": "write" });
  });
  it("pins every action by a full commit SHA and starts with Harden-Runner", () => {
    const uses = job.steps.map((s) => s.uses).filter(Boolean) as string[];
    for (const u of uses) expect(u).toMatch(/@[0-9a-f]{40}$/);
    expect(uses[0]).toMatch(/^step-security\/harden-runner@/);
    expect(uses.some((u) => u.startsWith("anthropics/claude-code-security-review@"))).toBe(true);
  });
  it("checks out without keeping credentials, and runs the review only when the key is set", () => {
    const co = job.steps.find((s) => s.uses?.startsWith("actions/checkout@"))!;
    expect(co.with?.["persist-credentials"]).toBe(false);
    const review = job.steps.find((s) => s.uses?.startsWith("anthropics/"))!;
    expect(review.if).toBe("env.HAS_KEY == 'true'");
    expect(job.steps.some((s) => s.if === "env.HAS_KEY != 'true'")).toBe(true);
  });
  it("gives the action Purser's own scan and false-positive instructions, files that exist", () => {
    const review = job.steps.find((s) => s.uses?.startsWith("anthropics/"))!;
    for (const k of ["custom-security-scan-instructions", "false-positive-filtering-instructions"]) {
      const f = String(review.with?.[k]);
      expect({ k, there: existsSync(f) }).toEqual({ k, there: true });
    }
    const scan = readFileSync(String(review.with?.["custom-security-scan-instructions"]), "utf8");
    for (const w of ["terms_sha256", "request id", "tenant", "passkey", "webhook"]) expect(scan).toContain(w);
  });
  it("is described, limits included, and indexed from the security index", () => {
    const doc = readFileSync("docs/security/ai-security-review.md", "utf8");
    for (const w of ["prompt injection", "fork", "not a required check", "KIT11_ANTHROPIC_API_KEY", "Test money only"]) expect(doc).toContain(w);
    expect(readFileSync("docs/security/README.md", "utf8")).toContain("(ai-security-review.md)");
  });
  it("keeps no findings artifact; audits egress, and says why it cannot block yet (apt and pip hosts the action reaches)", () => {
    const review = job.steps.find((s) => s.uses?.startsWith("anthropics/"))!;
    expect(review.with?.["upload-results"]).toBe(false);
    expect(job.steps[0]!.with?.["egress-policy"]).toBe("audit");
    expect(text).toContain("# Audit, not block (v1.7.0 review): the action runs `apt-get update`");
  });
});
