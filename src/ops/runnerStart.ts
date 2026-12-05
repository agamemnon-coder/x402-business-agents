// Imported first by the runner's entry points (npm run up, relay, autopilot): src/ops/startGate.ts's rules, made with
// this machine's files, programs and platform. A refusal stops the process (exit 2) before anything else loads;
// nothing is printed but the names of what is wrong, never a secret's value.
import { resolve } from "node:path";
import { nodeGateDeps } from "./gateDeps.js";
import { DEFAULT_LEDGER_PATH } from "./ledgerPath.js";
import { runnerStartGate } from "./startGate.js";

const root = resolve(import.meta.dirname, "../..");
const gate = runnerStartGate(process.env, nodeGateDeps(), { root, ledger: process.env.KIT11_DB ?? DEFAULT_LEDGER_PATH });
for (const w of gate.warnings) console.warn(`warning: ${w}`);
if (gate.filled.length) console.log(`secrets from the store (${process.env.PURSER_SECRET_STORE ?? "keychain"}): ${gate.filled.join(", ")}`);
if (gate.refusals.length) {
  for (const r of gate.refusals) console.error(`refused: ${r}`);
  process.exit(2);
}
