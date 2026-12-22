// npm run demo:all: the whole story in one command, live. Approvals stay human, and only a passkey approves: it first
// waits until one is enrolled in this ledger, and when a proposal waits, until the CFO approves it with Face ID on the
// runner's approval page (npm run relay, in a second terminal), which then runs it. There is no typed way round: on a
// machine without a browser, the runner's page opens on the phone (the deployed relay) or through an SSH forward.
//
// For a fresh demo world, point KIT11_KEYS_DIR and KIT11_DB at new locations; bootstrap creates new
// accounts and mandates there.

import { approvalHint } from "./hint.js";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { openDb } from "../db/open.js";
import { fromEnv } from "../airwallex/client.js";
import { activePasskey } from "../passkey/ledger.js";
import { CONFIRMATION_KEY, confirmationRefusal } from "../policy/confirmationGate.js";

const root = resolve(import.meta.dirname, "../..");
const tsx = process.execPath;
const tsxCli = resolve(root, "node_modules/tsx/dist/cli.mjs"); // node + tsx's own entry: works on Windows too (no .bin shim)

function step(title: string, script: string, ...args: string[]): void {
  console.log(`\n━━━ ${title} ━━━`);
  const r = spawnSync(tsx, [tsxCli, resolve(root, "src/cli", script), ...args], { stdio: "inherit", env: process.env, cwd: root });
  if (r.status !== 0) {
    console.error(`\n${script} exited ${r.status}; the demo stops here. Fix it and rerun: every step is idempotent.`);
    process.exit(r.status ?? 1);
  }
}

/**
 * Waits until a proposal of this kind has run. When the open one expires before anyone decides (a locked FX quote
 * lasts minutes, and a person may be busy with another decision), `again` asks for a fresh one, at most three times;
 * a rejection stops the demo.
 */
// `which` narrows a kind to one: the manufacturer's invoice and the licence fee are both invoice_payment, and the card
// raise is a policy_change like the opt-out of the confirmation channel.
async function waitForExecuted(kind: string, label: string, again?: () => void, which?: { path: string; is: string }): Promise<void> {
  const only = which ? " AND json_extract(terms_json, ?) = ?" : "";
  const args = (k: string) => (which ? [k, which.path, which.is] : [k]);
  let renewals = 0;
  const db = openDb();
  const done = () => db.prepare(`SELECT proposal_id FROM proposals WHERE kind = ? AND status = 'EXECUTED'${only}`).get(...args(kind)) as { proposal_id: string } | undefined;
  if (done()) return;
  console.log(`\n⏸  ${label}: waiting for a person to decide: ${approvalHint(db)}.`);
  for (;;) {
    const d = done();
    if (d) { console.log(`▶  ${d.proposal_id} executed; continuing.`); return; }
    const open = db.prepare(`SELECT COUNT(*) AS n FROM proposals WHERE kind = ? AND status IN ('PENDING_APPROVAL', 'APPROVED', 'EXECUTING')${only}`).get(...args(kind)) as { n: number };
    if (open.n === 0) {
      const last = db.prepare(`SELECT proposal_id, status FROM proposals WHERE kind = ?${only} ORDER BY created_at DESC, proposal_id DESC LIMIT 1`).get(...args(kind)) as { proposal_id: string; status: string } | undefined;
      if (again && last?.status === "EXPIRED" && renewals < 3) {
        renewals++;
        console.log(`\n↻  ${last.proposal_id} expired before anyone decided; asking for a fresh quote and a new proposal (${renewals} of 3).`);
        again();
        console.log(`\n⏸  ${label}: waiting for a person to decide: ${approvalHint(db)}.`);
        continue;
      }
      console.error(`no ${kind} proposal is open any more (${last?.status === "REJECTED" ? "rejected" : "expired"}); the demo stops.`);
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

/** Waits until this ledger has a passkey that approves. The runner enrols it; this process only reads the ledger. */
async function waitForPasskey(): Promise<void> {
  const db = openDb();
  if (activePasskey(db)) return;
  const port = process.env.KIT11_RELAY_PORT ?? "4400";
  console.log(`
⏸  No passkey is enrolled in ${db.name}, and only a passkey approves. In a second terminal, with KIT11_DB=${db.name} and the same KIT11_KEYS_DIR:
     1. npm run relay -- --local --enrol      (leave it running: it also runs what you approve)
     2. open the link it prints in a browser on this machine (http://localhost:${port}, Touch ID or Windows Hello) and type the code
     3. npm run passkey -- confirm <fingerprint the page shows>
   No browser here: npm run relay -- --enrol with your deployed relay (KIT11_RELAY_URL) and your phone, or
   ssh -L ${port}:localhost:${port} <this machine> and step 2 in the browser on yours.
   A throwaway ledger on an unencrypted disk needs PURSER_LEDGER_AT_REST=unencrypted-ok for the runner. npm run judge needs none of this.`);
  while (!activePasskey(db)) await new Promise((r) => setTimeout(r, 3000));
  console.log("▶  a passkey is enrolled; continuing.");
}

/**
 * The runner said it has no Slack or Teams channel to confirm on, so a payment for a person is not filed
 * (src/policy/confirmationGate.ts). For the test world the CFO opts out, by Face ID like any loosening.
 */
async function waitForConfirmationChannel(): Promise<void> {
  const held = () => confirmationRefusal(openDb(), { kind: "invoice_payment", amount: "1000000.00", currency: "EUR" });
  if (!held()) return;
  console.log(`\n${held()}`);
  const optOut = { path: "$.changes[0].key", is: CONFIRMATION_KEY };
  const propose = () => step("The CFO opts out of the confirmation channel (test world)", "policy.ts", "set", CONFIRMATION_KEY, "opted_out", "--reason", "demo world: no Slack or Teams channel");
  if (!openDb().prepare("SELECT 1 FROM proposals WHERE kind = 'policy_change' AND status IN ('PENDING_APPROVAL', 'APPROVED') AND json_extract(terms_json, ?) = ?").get(optOut.path, optOut.is)) propose();
  await waitForExecuted("policy_change", "No confirmation channel", propose, optOut);
}

await waitForPasskey();
const db = openDb();
const sales = (db.prepare("SELECT COUNT(*) AS n FROM sales").get() as { n: number }).n;

step("Health", "health.ts");
step("S0 Bootstrap: accounts, 20.00 *USDZ, four mandates", "bootstrap.ts");
if (sales < 40) step("Sales at 0.05: stock checks 1-40", "trade.ts", String(sales + 1), "40");
if (!db.prepare("SELECT 1 FROM proposals WHERE kind = 'mandate_replace'").get()) step("S1 Supplier price rise", "s1.ts", "raise");
await waitForExecuted("mandate_replace", "S1 mandate change");
if ((db.prepare("SELECT COUNT(*) AS n FROM sales").get() as { n: number }).n < 50) step("S1 Sales resume", "s1.ts", "resume");
step("S2 Disputed batch", "s2.ts");
// Kit 11: earnings are swept only once final, to a wallet whose receive policy accepts the business account alone.
step("Receive policy on the sweep wallet", "receivePolicy.ts", "setup");
if (fromEnv()) await waitForConfirmationChannel();
step("S3 Manufacturer's euro invoice", "s3.ts");
if (fromEnv()) await waitForExecuted("invoice_payment", "S3 invoice payment", () => step("S3 A fresh quote for the euro invoice", "s3.ts"), { path: "$.invoice_no", is: "BTX-2026-11" });
// Kit 11: the Treasury agent pays the monthly licence fee invoiced in euros (the fee is in code).
if (fromEnv()) {
  step("S3b Kit 11 monthly licence fee (EUR)", "licence.ts");
  await waitForExecuted("invoice_payment", "S3b licence fee", () => step("S3b A fresh quote for the licence fee", "licence.ts"), { path: "$.invoice_no", is: "SLL-2026-11" });
}
if (fromEnv()) {
  // S4: the company cards. The agent's raise is a policy change the CFO approves with Face ID; then the same purchase again.
  if (!db.prepare("SELECT 1 FROM card_transactions WHERE approved = 1 AND amount_cents = 4500").get()) {
    step("S4 Company cards: inside the limit, over it, a raise", "cards.ts", "scenario");
    await waitForExecuted("policy_change", "S4 card limit raise", undefined, { path: "$.changes[0].key", is: "card.sourcing.per_tx" });
    // The runner pushes the new limit right after the change; sync makes sure the card has it before we buy.
    step("S4 The card follows the CFO policy", "cards.ts", "sync");
    step("S4 The same purchase after the raise", "cards.ts", "buy", "packwise-pro");
  }
}
step("Verify everything from the chain", "verify.ts");
step("Export the audit log", "auditExport.ts");
console.log("\nDemo complete.");
