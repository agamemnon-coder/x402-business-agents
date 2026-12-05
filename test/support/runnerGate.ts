// The runner's start gate (src/ops/startGate.ts) in tests: their ledgers are scratch files in a temporary folder on
// whatever disk the machine has, and their secrets are fakes in the environment. Said explicitly, as the gate asks:
// child processes the tests start (npm run relay, up, autopilot) inherit it. test/runner-start-gate.test.ts runs the
// gate itself without these.
process.env.PURSER_LEDGER_AT_REST ??= "unencrypted-ok";
process.env.PURSER_SECRET_STORE ??= "env";
