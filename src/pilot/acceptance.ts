// The pilot's acceptance tests (docs/pilot/acceptance-and-rollback.md, P25-035 and X-PLAN-084): each of A1 to A7 held by
// the automated tests that run the same thing on test money, so a company can see each one pass on this commit before
// it runs them itself on its own sandbox (`npm run pilot:acceptance` writes docs/pilot/acceptance-record.json).
// The company's own run, recorded in its audit log, is what the sign-off names; this is the product's half.

export interface AcceptanceTest { id: string; test: string; passesWhen: string; heldBy: readonly string[] }

export const ACCEPTANCE: readonly AcceptanceTest[] = [
  { id: "A1", test: "An invoice under the limit is proposed and paid on the sandbox", passesWhen: "PAID, one transfer, proof bundle verifies", heldBy: ["test/ap-pay.test.ts", "test/alone-limit-signed.test.ts"] },
  { id: "A2", test: "An invoice above the limit waits for the CFO's passkey", passesWhen: "Not paid until signed; paid once after", heldBy: ["test/approvals.test.ts", "test/approvals-alone-and-decide-edges.test.ts"] },
  { id: "A3", test: "One cent changed after signing", passesWhen: "Refused at the execution guard", heldBy: ["test/one-cent-three-locks.test.ts"] },
  { id: "A4", test: "A new or changed supplier account", passesWhen: "Held until a call-back is recorded", heldBy: ["test/payee-change-refusals.test.ts", "test/payee-change-edges.test.ts"] },
  { id: "A5", test: "The emergency stop", passesWhen: "No payment leaves until lifted with the passkey", heldBy: ["test/cloud-emergency-stop.test.ts"] },
  { id: "A6", test: "A fraud scenario pack", passesWhen: "Every scenario held or refused", heldBy: ["test/fraud.test.ts", "test/eval-v5-announced-split.test.ts"] },
  { id: "A7", test: "Two approvers above EUR 10,000", passesWhen: "Needs both, each with their own key", heldBy: ["test/four-eyes-default.test.ts", "test/four-eyes.test.ts"] },
];

export interface AcceptanceRow { id: string; test: string; passes_when: string; held_by: string[]; tests: number; failed: number; verdict: "PASS" | "FAIL" }
export interface AcceptanceRecord { schema: "purser.pilot-acceptance/v1"; commit: string; ran_at: string; note: string; rows: AcceptanceRow[]; verdict: "PASS" | "FAIL" }

/** The record from each test file's counts (passed, failed): a test with no file run, or any failure, fails. */
export function acceptanceRecord(counts: ReadonlyMap<string, { passed: number; failed: number }>, commit: string, ranAt: string): AcceptanceRecord {
  const rows = ACCEPTANCE.map((a): AcceptanceRow => {
    const c = a.heldBy.map((f) => counts.get(f) ?? { passed: 0, failed: 1 });
    const tests = c.reduce((n, x) => n + x.passed + x.failed, 0), failed = c.reduce((n, x) => n + x.failed, 0);
    return { id: a.id, test: a.test, passes_when: a.passesWhen, held_by: [...a.heldBy], tests, failed, verdict: failed === 0 && tests > 0 ? "PASS" : "FAIL" };
  });
  return { schema: "purser.pilot-acceptance/v1", commit, ran_at: ranAt, note: "The product's half: each acceptance test held by automated tests on test money. The company's own run on its sandbox, recorded in its audit log, is what the sign-off names.", rows, verdict: rows.every((r) => r.verdict === "PASS") ? "PASS" : "FAIL" };
}
