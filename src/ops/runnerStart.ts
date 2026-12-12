// Imported first by the runner's entry points (npm run up, relay, autopilot): src/ops/startGate.ts's rules, made with
// this machine's files, programs and platform. A refusal stops the process (exit 2) before anything else loads;
// nothing is printed but the names of what is wrong, never a secret's value.
import { resolve } from "node:path";
import { nodeGateDeps } from "./gateDeps.js";
import { DEFAULT_LEDGER_PATH } from "./ledgerPath.js";
import { runnerStartGate } from "./startGate.js";
import { ensurePqTls, mlkemAvailable } from "../lib/pqTls.js";
import { instrumentFetch } from "../lib/tlsFailures.js";

const root = resolve(import.meta.dirname, "../..");
// X25519MLKEM768 offered first on every outbound TLS connection of this process, before anything connects
// (src/lib/pqTls.ts); rule 5 of the gate warns when this Node cannot offer it.
const pqTls = ensurePqTls();
const gate = runnerStartGate(process.env, nodeGateDeps(), { root, ledger: process.env.KIT11_DB ?? DEFAULT_LEDGER_PATH, pqTls, mlkemAvailable: mlkemAvailable() ?? undefined });
for (const w of gate.warnings) console.warn(`warning: ${w}`);
if (gate.filled.length) console.log(`secrets from the store (${process.env.PURSER_SECRET_STORE ?? "keychain"}): ${gate.filled.join(", ")}`);
if (gate.refusals.length) {
  for (const r of gate.refusals) console.error(`refused: ${r}`);
  process.exit(2);
}

// ASVS V9.2.5: every outbound call of the runner that fails its TLS connection is logged (host and reason only).
instrumentFetch((event, f) => console.error(JSON.stringify({ ts: new Date().toISOString(), level: "warn", event, ...f })));
