// The live demo's integrity alarms (v1.7.0 security review): purser-try's /v1/health showed integrity alarms every day.
// Two events every /try visit makes are expected there and are no longer alarms: a visitor's new test company starting
// its audit checkpoints (first_use; test/cloud-checkpoint-witness.test.ts), and the confirmation of what the visitor
// signed reaching no alert target, since a /try company has none. Both are still recorded and told; a confirmation
// that failed or was capped, and anything on a real company, still raises one.
import { describe, expect, it } from "vitest";
import { confirmationRaisesAlarm, confirmationVerdict } from "../cloud/src/app.js";

const none = confirmationVerdict([]);
const failed = confirmationVerdict([{ status: "failed" }] as never);
const capped = confirmationVerdict([{ status: "capped" }] as never);
const TRY = "t_try_0123456789abcdef", REAL = "t_northwind";

describe("which undelivered confirmation is an alarm", () => {
  it("a /try company with no alert target: expected, no alarm", () => {
    expect(none.reason).toBe("the company has no alert target");
    expect(confirmationRaisesAlarm(TRY, none, null)).toBe(false);
  });

  it("a real company with no target, and any failure, cap or error, on any company: an alarm", () => {
    expect(confirmationRaisesAlarm(REAL, none, null)).toBe(true);
    for (const t of [TRY, REAL]) {
      expect(confirmationRaisesAlarm(t, failed, null)).toBe(true);
      expect(confirmationRaisesAlarm(t, capped, null)).toBe(true);
      expect(confirmationRaisesAlarm(t, confirmationVerdict([], "boom"), "boom")).toBe(true);
    }
  });
});
