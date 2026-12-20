// The Turnstone proposal demo (examples/turnstone-agent-payments.ts, npm run demo:turnstone): offline, test money only.
// Each step's outcome is the answer of Purser's own passport functions, refusals included: a payee not listed, over the
// limit (needs_cfo until the CFO's passkey signs the exact request; one cent more is needs_cfo again), a sub-passport
// wider than its parent, a revoked passport and its sub-agent, a credential changed by one cent.
import { describe, expect, it } from "vitest";
import { runTurnstoneDemo } from "../examples/turnstone-agent-payments.js";

describe("the Turnstone agent payments demo", () => {
  it("runs every step with the outcome Purser's code answers", async () => {
    const run = await runTurnstoneDemo();
    expect(Object.fromEntries(run.steps.map((s) => [s.step, s.outcome]))).toEqual({
      a_passport_kya: "kya_verified",
      b_within: "within+receipt",
      b_payee_not_listed: "payee_not_allowed",
      c_over_limit: "needs_cfo",
      c_after_cfo: "cfo_approved",
      c_one_cent_changed: "needs_cfo",
      d_sub_within: "within",
      d_sub_exceeds_parent: "widened",
      e_revoked: "revoked",
      e_sub_revoked: "revoked",
      f_vc: "vc_verified",
      f_vc_tampered: "vc_mismatch",
      f_status_list: "revoked",
    });
    expect(run.sections.map((s) => s.key)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(run.sections.flatMap((s) => s.outcomes)).toEqual(run.steps);
  }, 30_000);

  it("says plainly that it is test money and that the CFO's passkey is simulated", async () => {
    const text = (await runTurnstoneDemo()).lines.join("\n");
    expect(text).toMatch(/test money only/i);
    expect(text).toMatch(/test passkey fake/);
    expect(text).toContain('SHA-256("purser/approve/v1" || request SHA-256)');
    expect(text).not.toMatch(/partnership with|trusted by/i);
  }, 30_000);
});
