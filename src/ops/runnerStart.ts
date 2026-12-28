// Imported first by the runner's entry points (npm run up, relay, autopilot): src/ops/startGate.ts's rules, made with
// this machine's files, programs and platform. A refusal stops the process (exit 2) before anything else loads;
// nothing is printed but the names of what is wrong, never a secret's value.
import { resolve } from "node:path";
import { nodeGateDeps } from "./gateDeps.js";
import { DEFAULT_LEDGER_PATH } from "./ledgerPath.js";
import { runnerStartGate } from "./startGate.js";
import { ensurePqTls, mlkemAvailable } from "../lib/pqTls.js";
import { instrumentFetch } from "../lib/tlsFailures.js";
import { enforceOutboundPolicy } from "../lib/outboundPolicy.js";
import { tlsSwitchedOff } from "../lib/tlsPolicy.js";
import { watchConfigDrift } from "./configDrift.js";
import { installCommittedSanctionsList } from "../compliance/sanctions/committed.js";
import { listState } from "../compliance/sanctions/screen.js";

const root = resolve(import.meta.dirname, "../..");
// X25519MLKEM768 offered first on every outbound TLS connection of this process, before anything connects
// (src/lib/pqTls.ts); rule 5 of the gate warns when this Node cannot offer it.
const pqTls = ensurePqTls();
const gate = runnerStartGate(process.env, nodeGateDeps(), { root, ledger: process.env.KIT11_DB ?? DEFAULT_LEDGER_PATH, tlsOff: tlsSwitchedOff(), now: new Date(), pqTls, mlkemAvailable: mlkemAvailable() ?? undefined });
for (const w of gate.warnings) console.warn(`warning: ${w}`);
if (gate.filled.length) console.log(`secrets from the store (${process.env.PURSER_SECRET_STORE ?? "keychain"}): ${gate.filled.join(", ")}`);
if (gate.refusals.length) {
  for (const r of gate.refusals) console.error(`refused: ${r}`);
  process.exit(2);
}

// ASVS V9.2.5: every outbound call of the runner that fails its TLS connection is logged (host and reason only).
instrumentFetch((event, f) => console.error(JSON.stringify({ ts: new Date().toISOString(), level: "warn", event, ...f })));
// P02-023: no plain HTTP off this machine, no credentials in a URL, no other scheme (src/lib/outboundPolicy.ts), and
// nothing at all once certificate checks or the TLS 1.2 floor are switched off in this process (src/lib/tlsPolicy.ts).
enforceOutboundPolicy((event, f) => console.error(JSON.stringify({ ts: new Date().toISOString(), level: "warn", event, ...f })));
// P20-008: the security configuration held to the committed manifest, now and every ten minutes (an alert, not a stop).
watchConfigDrift(root, (problems) => console.error(JSON.stringify({ ts: new Date().toISOString(), level: "warn", event: "runner.config_drift", files: problems.slice(0, 20) })));
// 21 Dec 2026 (regulatory perimeter row 5): the official sanctions list every payee is screened against
// (src/compliance/sanctions/gate.ts), the dataset npm run sanctions:update commits. Not loadable: it counts as missing,
// and payments above the limit to pay alone wait (fail closed); stale: the same, and /health says so.
installCommittedSanctionsList(root);
const sanctions = listState(7);
if (sanctions.status !== "fresh") console.warn(`warning: ${sanctions.words}`);
