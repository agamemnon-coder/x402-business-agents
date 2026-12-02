---
description: Run Purser's money-path checks (types, the approval, executor, passkey, resume and resilience tests, the offline approval check) and summarise them
allowed-tools: Bash(npx tsc:*), Bash(npx vitest:*), Bash(npm run -s verify-approval), Bash(NODE_OPTIONS=--max-old-space-size=6144 npx tsc:*)
---

Run these in order from the repository root. Do not change any file. Test money only; no step uses the network.

1. Types: `npx tsc --noEmit -p .` (if it is killed for memory: `NODE_OPTIONS=--max-old-space-size=6144 npx tsc --noEmit -p .`).
2. The money-path tests, every test file whose path holds one of these words:
   `npx vitest run approval executor passkey resume resilience`
   The ones that must never fail: `test/approvals.test.ts`, `test/approval-resilience.test.ts`,
   `test/approval-lost-answer.test.ts`, `test/executor-hash-first.test.ts`, `test/executors-dispatch-guards.test.ts`,
   `test/passkey-verifier.test.ts`, `test/resume-approved.test.ts`, `test/cloud-engine-resume.test.ts`, and with them
   `test/challenge-domain.test.ts` and `test/tamper-matrix.test.ts`
   (`npx vitest run test/challenge-domain.test.ts test/tamper-matrix.test.ts`).
3. The CFO's signature on a real sandbox approval, offline: `npm run -s verify-approval` (it must end `VALID:`).

Then answer in at most ten lines: each step passed or failed, with counts (files, tests) from vitest's last lines; for
a failure, the test's name, the file and line, and which invariant it guards (exact-terms hash and signature, the
execution guard's re-check, SUBMITTING before the call, the derived request id, adopt-not-resend, the resume). Say
plainly if a step did not run and why. Do not fix anything unless asked.
