import { executeTaskCard } from "../agents/askPurser.js";
import { executeQuarantineRelease } from "../policy/quarantine.js";
import { LiveReceivePolicy } from "../metal/receivePolicy.js";
import { keyPath } from "../metal/agentCli.js";
import type { DB } from "../db/open.js";
import { withOrigin, type Origin } from "../provenance/origin.js";
import { POLICY_METHOD } from "../policy/approvals.js";
import { executeMandateReplace } from "./mandateReplace.js";
import { executeRefundBatch } from "./refundBatch.js";
import { executeInvoicePayment } from "./invoicePayment.js";
import { airwallexFromEnv } from "../airwallex/adapter.js";
import { audit } from "../audit/log.js";
import { type Looks, refuseIfInUnknownBatch } from "../payouts/openBatches.js";
import { filedLineRefusal, outsideOf, refuseIfFiled, type OutsidePayouts } from "../payouts/outside.js";
import { executeDevTest } from "./devTest.js";
import { executePolicyChange, touchesPause, type PolicyChangeTerms } from "./policyChange.js";
import { executePauseChange, pausedCredential } from "../policy/pause.js";
import { LivePauseChain } from "../metal/pauseChain.js";
import { issuingFromEnv } from "../airwallex/issuing.js";
import { syncCardsAfterPolicy } from "../policy/cards.js";
import { executePayeeChange } from "../policy/payeeChange.js";
import { executeAgentOnboard } from "../platform/externalAgents.js";
import { consultHub } from "../hub/consult.js";
import { pushRuns, type DecisionsRead, type HubDeps } from "../hub/client.js";
import { hubPushEnabled } from "../hub/config.js";
import { t0SinkFor } from "../accounting/t0Sink.js";
import { askNotaries } from "../notary/client.js";
import { bankKeyApplies } from "../bankkey/vault.js";
import type { BankKeyExecutor, BankKeyLogin } from "../bankkey/release.js";
import type { AirwallexAccessToken } from "../airwallex/client.js";
import type { NotaryTransport } from "../notary/client.js";

/**
 * The Airwallex rails a payment runs on, handed in by a host that holds them (the engine in a Durable Object, with a
 * client of its own or a stand-in bank). Without them, as before: the rails made from this process's environment.
 */
export type Rails = NonNullable<Awaited<ReturnType<typeof airwallexFromEnv>>> & {
  /** Airwallex batch transfers, when the host holds them; a host without them runs a batch line by line. */
  batches?: import("../airwallex/batchTransfers.js").BatchTransferRail;
};

/** The rule an invoice payment within the CFO's limit runs under, without a person (the origin of its money steps). */
export const ALONE_RULE = "an invoice payment within the CFO's limit to pay alone";

/** D24: the origin of every money movement an approved proposal makes: its approval, and with four eyes the cosigner. */
export function approvalOrigin(db: DB, proposalId: string): Origin | null {
  const a = db.prepare("SELECT approval_id, approver, method FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { approval_id: number; approver: string; method: string } | undefined;
  if (!a) return null;
  // Approved by code within the CFO's limit to pay alone (src/policy/approvals.ts approveWithinLimit): code's rule, not a person.
  if (a.method === POLICY_METHOD) return { actor: "code", rule: ALONE_RULE, agent: "payer" };
  const co = db.prepare("SELECT approver FROM cosignatures WHERE proposal_id = ? ORDER BY created_at, rowid LIMIT 1").get(proposalId) as { approver: string } | undefined;
  return { actor: "cfo", proposal_id: proposalId, approval_id: String(a.approval_id), method: a.method, approver: a.approver, ...(co && co.approver !== a.approver ? { cosigner: co.approver } : {}) };
}

/** The live hub calls: global fetch, this process's environment, lines to the runner's log. */
const liveHub: HubDeps = { fetch: (...a) => fetch(...a), log: (line) => console.log(line) };

/** Runs an approved proposal by its kind. Every executor re-checks the approved hash itself. Everything it moves
 *  records the approval as its origin (D24); without an approval the executor refuses on its own check.
 *  Phase D: with HUB_DECISIONS_ENABLED the hub is asked first (src/hub/consult.ts) and its answer recorded; the gate in
 *  beginExecution then decides, on top of the approval, never instead of it. `read`: the hub's decisions as the
 *  runner's hub loop just read them. With HUB_PUSH_ENABLED a run that executed is pushed again (never waited on).
 *  `rails`: the Airwallex rails of a host that holds its own; without them they are made from the environment. */
/**
 * How this host pays under the bank-key quorum (docs/security/bank-key-quorum.md): its executor identity (named in the
 * company's bank-key manifest), the Airwallex login the released key is used for once, and the rails made on the token
 * that login returns. Without it, a payout under the quorum waits: the host's own rails or key are never used instead.
 */
export interface BankKeyDeps {
  executor: BankKeyExecutor;
  transport?: NotaryTransport;
  login?: BankKeyLogin;
  railsFor?: (access: AirwallexAccessToken) => Rails;
}

/** Airwallex's batches: the host's own, or, when this process holds its own rails, a client from the environment. */
export async function batchesFor(rails: Rails | undefined): Promise<NonNullable<Rails["batches"]> | null> {
  if (rails) return rails.batches ?? null;
  const { AirwallexBatchRest } = await import("../airwallex/batchTransfers.js");
  const { fromEnv, Airwallex } = await import("../airwallex/client.js");
  const cfg = fromEnv(process.env, "payout");
  return cfg ? new AirwallexBatchRest(new Airwallex(cfg)) : null;
}

/** The live rails on a released token: the payout role's client, with the token instead of a key. */
async function liveRailsFor(access: AirwallexAccessToken): Promise<Rails> {
  const { Airwallex } = await import("../airwallex/client.js");
  const { AirwallexRest } = await import("../airwallex/adapter.js");
  const { AirwallexBatchRest } = await import("../airwallex/batchTransfers.js");
  const api = new Airwallex({ oauth: access, role: "payout" }), rest = new AirwallexRest(api);
  // The batches are only read on it (refuseIfInUnknownBatch): a batch itself is never released a bank key.
  return { rail: rest, sim: rest, batches: new AirwallexBatchRest(api) };
}

export async function execute(db: DB, proposalId: string, read?: DecisionsRead, hub: HubDeps = liveHub, rails?: Rails, bankKey?: BankKeyDeps): Promise<void> {
  // What the host keeps outside the ledger (src/payouts/outside.ts), read before the bank-key quorum replaces the rails.
  const outside = outsideOf(rails?.rail);
  const asked = await consultHub(db, proposalId, hub, read);
  // The gate in beginExecution refuses these too; stopping here also spares the executor's own reads.
  if (asked === "reject") throw new Error(`${proposalId} was rejected on the hub; nothing runs`);
  if (asked === "none") throw new Error(`${proposalId} is approved with Face ID and waits for the hub's decision; nothing runs yet`);
  // 4 Dec: above the first tier of the company's notary policy, the notaries are asked for their co-signatures first;
  // whatever they answer (or if none can be reached), the execution guard decides from what is stored (src/notary/guard.ts).
  // Asked only after the executor's own hashFirst checks pass (finding 2): a refusal there is thrown here, as the executor
  // would throw it, and nothing was sent to a notary.
  const notaries = await askNotaries(db, proposalId);
  if (notaries.refused) throw notaries.refused;
  // The bank-key quorum (src/bankkey/): the payout key is released by the notaries for exactly these terms, used once for
  // a login, wiped; the payout runs on that token alone, and the token is forgotten when it ends. No release: it waits.
  // The host's own rails (`rails`) and environment key are never used for such a payout.
  let forget: (() => void) | null = null;
  if (bankKeyApplies(db, proposalId)) {
    // Loaded only here: the release seals to the notaries with X-Wing, which a host that never pays with a bank key, and
    // the engine's bundle, must not load (test/passkey-pq.test.ts: @noble/post-quantum is a dynamic import).
    const { BankKeyWaiting, airwallexLogin, bankKeyExecutorFromEnv, quorumAccessToken, releaseBankKey } = await import("../bankkey/release.js");
    const kind = (db.prepare("SELECT kind FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string } | undefined)?.kind;
    if (kind === "payment_batch") throw new BankKeyWaiting("a batch is not released a bank key; pay its lines as single payments");
    // The runner's identity from its environment when the host passed none (PURSER_BANK_KEY_EXECUTOR, _IDENTITY).
    const fromEnv = bankKey ? null : bankKeyExecutorFromEnv();
    if (fromEnv) bankKey = { executor: fromEnv };
    if (!bankKey) throw new BankKeyWaiting("this host has no executor identity for the bank-key quorum, so no notary releases to it; the payment waits, and never runs on a key this host holds");
    const held = await releaseBankKey(db, proposalId, { executor: bankKey.executor, ...(bankKey.transport ? { transport: bankKey.transport } : {}) });
    const access = await quorumAccessToken(held, bankKey.login ?? airwallexLogin());
    forget = access.forget;
    rails = bankKey.railsFor ? bankKey.railsFor(access) : await liveRailsFor(access);
  }
  const origin = approvalOrigin(db, proposalId);
  try {
    await (origin ? withOrigin(origin, () => executeApproved(db, proposalId, rails, outside)) : executeApproved(db, proposalId, rails, outside));
  } finally {
    forget?.();
  }
  if (hubPushEnabled(hub.env ?? process.env)) void pushRuns(db, hub);
  // Phase E (T0_ENABLED): the books go to T:0 after the action, in the background; T:0 never holds up or fails a payment.
  void t0SinkFor(db).afterMoney();
}

async function executeApproved(db: DB, proposalId: string, rails: Rails | undefined, outside: OutsidePayouts | null, looks?: Looks): Promise<void> {
  const row = db.prepare("SELECT kind FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string } | undefined;
  if (!row) throw new Error(`no proposal ${proposalId}`);
  if (row.kind === "dev_test") return executeDevTest(db, proposalId);
  // A call held by the MCP approval firewall (src/mcpFirewall/firewall.ts): only the firewall holds the upstream and the
  // call's arguments, so the runner (a relay approval, a restart's resume) runs nothing for it and changes no status.
  if (row.kind === "mcp_firewall_call") throw new Error(`${proposalId} is forwarded by the MCP approval firewall when the AI client calls the same tool again with the same arguments; the runner runs nothing for it`);
  if (row.kind === "policy_change") {
    const terms = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string }).terms_json) as PolicyChangeTerms;
    if (touchesPause(terms)) {
      // 4.2 Pause or resume one agent: the chain step runs here too (src/policy/pause.ts). The card is synced even
      // when the revoke failed: the agent is paused in Purser, so its card must be frozen whatever the chain said.
      let failed: unknown = null;
      try {
        await executePauseChange(db, proposalId, new LivePauseChain(() => `resume-${proposalId}`, (agent) => pausedCredential(db, agent)));
      } catch (e) {
        failed = e;
      }
      await syncCardsAfterPolicy(db, proposalId, issuingFromEnv(db)?.rail ?? null);
      if (failed) throw failed;
      return;
    }
    executePolicyChange(db, proposalId);
    // A card limit in the policy only counts once the card at Airwallex has it too.
    await syncCardsAfterPolicy(db, proposalId, issuingFromEnv(db)?.rail ?? null);
    return;
  }
  if (row.kind === "notary_enrolment") {
    const { executeNotaryEnrolment } = await import("../notary/enrolment.js");
    executeNotaryEnrolment(db, proposalId);
    return;
  }
  if (row.kind === "partner_notary_enrolment") {
    const { executePartnerEnrolment } = await import("../notary/enrolment.js");
    executePartnerEnrolment(db, proposalId);
    return;
  }
  if (row.kind === "quarantine_release") {
    await executeQuarantineRelease(db, new LiveReceivePolicy(), keyPath("sweep.key.json"), proposalId);
    return;
  }
  if (row.kind === "task_card") {
    const issuing = issuingFromEnv(db);
    if (!issuing) throw new Error("Airwallex sandbox keys are not set; the task card cannot be issued");
    await executeTaskCard(db, issuing.rail, proposalId);
    return;
  }
  if (row.kind === "owners_execute") {
    // Block 1: both owners' passkeys signed the account's Execute digest; the sponsor relays it and pays gas.
    // Behind the owners guard and call budget (src/metal/ownersBudget.ts): without OWNERS_GO, a budget and a log,
    // liveRelay throws here, before the proposal is touched, so it stays approved and runs at the runner's next start.
    const { executeOwnersExecute } = await import("./ownersExecute.js");
    const { liveRelay } = await import("../metal/passkeyRelay.js");
    await executeOwnersExecute(db, proposalId, liveRelay(`execute ${proposalId}`));
    return;
  }
  if (row.kind === "airi_purchase") {
    // The Airi rail (src/airi/purchase.ts), only with KIT11_AIRI_RAIL=on. The executor re-checks the approved hash
    // before the mandate and again before the credential; its outcome (refused, declined) is in the audit log.
    const { airiRailOn } = await import("../airi/policy.js");
    if (!airiRailOn()) throw new Error("the Airi rail is off (KIT11_AIRI_RAIL); nothing was run");
    const { liveAiriDeps, fileLinkSink } = await import("../airi/deps.js");
    const log = (line: string) => console.log(line);
    const deps = liveAiriDeps(fileLinkSink(log), log);
    if (!deps) throw new Error("Airwallex sandbox keys are not set; the Airi purchase's checkout cannot run");
    const { executeAiriPurchase } = await import("../airi/purchase.js");
    const out = await executeAiriPurchase(db, deps, proposalId);
    if (out.status === "refused") throw new Error(`refused by ${out.by}: ${out.code}`);
    if (out.status === "unconfirmed") throw new Error(`the checkout's outcome is not known (${out.reason}); nothing is retried`);
    return;
  }
  if (row.kind === "icc_purchase") {
    // The ICC rail (src/icc/purchase.ts), only with KIT11_ICC_RAIL=on. The flow re-checks the approved hash before the
    // instruction and again before the credential, and stops before checkout: nothing is paid.
    const { iccRailOn } = await import("../icc/policy.js");
    if (!iccRailOn()) throw new Error("the ICC rail is off (KIT11_ICC_RAIL); nothing was run");
    const { liveIccDeps } = await import("../icc/deps.js");
    const { executeIccPurchase } = await import("../icc/purchase.js");
    const out = await executeIccPurchase(db, liveIccDeps((line) => console.log(line)), proposalId);
    if (out.status === "refused") throw new Error(`refused by ${out.by}: ${out.code}`);
    if (out.status === "unconfirmed") throw new Error(`the ${out.step} call's outcome is not known (${out.reason}); nothing is retried`);
    return;
  }
  if (row.kind === "bank_file_payment") {
    // v1.7.0, the bank file rail (src/payouts/bankFile.ts): the approved payment as one SEPA credit transfer file
    // (pain.001.001.09), through the same execution guard; no money call. Asked again, the same file. `outside`: a bill
    // Airwallex already paid, or a file made before, that a restored ledger forgot, gets no file.
    const { executeBankFile } = await import("../payouts/bankFile.js");
    await executeBankFile(db, proposalId, new Date(), outside, () => batchesFor(rails));
    return;
  }
  if (row.kind === "agent_onboard") {
    const issuing = issuingFromEnv(db);
    if (!issuing) throw new Error("Airwallex sandbox keys are not set; the card cannot be issued");
    await executeAgentOnboard(db, issuing.rail, proposalId);
    return;
  }
  // A file made for the company's own bank under this payment's request id: whatever this ledger remembers, not paid again.
  if (row.kind === "invoice_payment" || row.kind === "supplier_payment") await refuseIfFiled(db, outside, proposalId);
  const awx = rails ?? await airwallexFromEnv();
  switch (row.kind) {
    case "mandate_replace":
      return executeMandateReplace(db, proposalId);
    case "refund_batch":
      return executeRefundBatch(db, proposalId);
    case "payee_change":
      if (!awx) throw new Error("Airwallex sandbox keys are not set; the new account cannot be added");
      await executePayeeChange(db, awx.rail, proposalId);
      return;
    case "payee_add": {
      // Payables: a new supplier, after a person's verification and the CFO's Face ID (src/ap/vendors.ts).
      if (!awx) throw new Error("Airwallex sandbox keys are not set; the new supplier cannot be added");
      const { executePayeeAdd } = await import("../ap/vendors.js");
      const { payablesSink } = await import("../ap/books.js");
      await executePayeeAdd(db, awx.rail, proposalId, { sink: payablesSink() });
      return;
    }
    case "invoice_payment":
      if (!awx) throw new Error("Airwallex sandbox keys are not set; the payment cannot run");
      await refuseIfInUnknownBatch(db, await batchesFor(rails), proposalId, looks);
      await executeInvoicePayment(db, awx.rail, awx.sim, proposalId);
      if (!rails) await reconcileAfterPayout(db, proposalId);
      return;
    case "fx_conversion": {
      // The Treasury advisor's suggested conversion (src/treasury/advisor.ts), after the CFO's passkey only.
      if (!awx) throw new Error("Airwallex sandbox keys are not set; the conversion cannot run");
      const { executeFxConversion } = await import("./fxConversion.js");
      const r = await executeFxConversion(db, awx.rail, proposalId);
      if (r.outcome !== "EXECUTED") throw new Error(r.detail);
      return;
    }
    case "supplier_payment": {
      // Payables: a supplier paid in the invoice's own currency on its route (src/payouts/plan.ts).
      if (!awx) throw new Error("Airwallex sandbox keys are not set; the payment cannot run");
      const { executeSupplierPayment } = await import("./supplierPayment.js");
      await refuseIfInUnknownBatch(db, await batchesFor(rails), proposalId, looks);
      await executeSupplierPayment(db, awx.rail, awx.sim, proposalId);
      if (!rails) await reconcileAfterPayout(db, proposalId);
      return;
    }
    case "payment_batch": {
      // On by default (13 November): the signed batch goes to Airwallex as ONE batch transfer, read back item by item
      // before it is submitted (src/executors/airwallexBatch.ts). A batch whose lines do not all fit one Airwallex batch
      // (another kind, a conversion, a Purser fee, a connected account), or a host without a batch rail, runs line by line.
      const { batchTransferOn } = await import("../airwallex/batchTransfers.js");
      const { askForAllLines, executeAsOneAirwallexBatch, LineSentBefore, oneBatchRefusal } = await import("./airwallexBatch.js");
      const { awxBatchOf } = await import("../policy/awxBatchLink.js");
      const batches = awx ? await batchesFor(rails) : null, seen: Looks = new Map(); let asked = false;
      // Once at Airwallex (a resume, or a refusal), always this path: a batch is never also run line by line.
      const atAirwallex = !!awxBatchOf(db, proposalId);
      // A line a file was made for before (src/payouts/outside.ts) never goes in the one batch: run line by line, it alone is refused.
      let notFit = atAirwallex ? null : oneBatchRefusal(db, proposalId) ?? await filedLine(db, outside, proposalId);
      if (batchTransferOn() && awx && batches && (atAirwallex || !notFit)) {
        try {
          const r = await executeAsOneAirwallexBatch(db, { batches, rail: awx.rail }, proposalId, { looks: seen });
          if (r.outcome !== "SUBMITTED") throw new Error(`the Airwallex batch was refused at the read-back and deleted: ${r.differences.join("; ").slice(0, 280)}`);
          return;
        } catch (e) {
          // A line was sent before and nothing of the batch was begun: line by line, that line alone is adopted or held.
          // Not when it was sent in this very batch, or in one that is not found any more: that one has the other lines too, or may have, so the whole batch waits for a person.
          if (!(e instanceof LineSentBefore) || e.whole || atAirwallex) throw e;
          notFit = e.message; asked = true;
        }
      }
      if (batchTransferOn() && awx && notFit) audit(db, "system", "awx_batch.line_by_line", proposalId, { why: notFit });
      if (!asked && !atAirwallex) await askForAllLines(db, batches, proposalId, seen);
      // One Face ID for many payments: each line runs as its own payment, with its own checks and idempotency.
      const { executePaymentBatch } = await import("./paymentBatch.js");
      const r = await executePaymentBatch(db, proposalId, (id) => executeApproved(db, id, rails, outside, seen));
      const unpaid = r.lines.filter((l) => l.outcome !== "paid");
      if (unpaid.length) throw new Error(`${unpaid.length} of ${r.lines.length} lines not paid: ${unpaid.map((l) => `${l.proposal_id} ${l.detail ?? l.status}`).join("; ").slice(0, 280)}`);
      return;
    }
    default:
      throw new Error(`no executor for ${row.kind} yet`);
  }
}

/** The first line of a batch a file for the own bank stands in the way of, in words, or null. */
async function filedLine(db: DB, outside: OutsidePayouts | null, batchId: string): Promise<string | null> {
  for (const l of db.prepare("SELECT proposal_id FROM batch_lines WHERE batch_id = ?").all(batchId) as { proposal_id: string }[]) {
    const why = await filedLineRefusal(db, outside, l.proposal_id);
    if (why) return `${l.proposal_id}: ${why.words}`;
  }
  return null;
}

/**
 * After each payout (switched on 13 November): the payout and its conversion, if any, against Airwallex's own ledger
 * (financial transactions), to the cent. A difference is flagged in the ledger (awx_ft.difference) and by the hourly
 * reconciliation; not booked yet is pending. It never fails the payment it follows: the payment already ran.
 */
export async function reconcileAfterPayout(db: DB, proposalId: string, now = new Date(), bySource?: import("../finance/awxFinancialTx.js").FtBySource): Promise<void> {
  const { financialTxOn, ftBySourceVia, reconcileLedgerAtAirwallex } = await import("../finance/awxFinancialTx.js");
  if (!financialTxOn()) return;
  const terms = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string } | undefined)?.terms_json ?? "{}") as { transfer_request_id?: string; conversion?: { request_id?: string } };
  const t = terms.transfer_request_id ? db.prepare("SELECT transfer_id FROM transfers WHERE request_id = ? AND transfer_id IS NOT NULL").get(terms.transfer_request_id) as { transfer_id: string } | undefined : undefined;
  const c = terms.conversion?.request_id ? db.prepare("SELECT conversion_id FROM fx_conversions WHERE request_id = ?").get(terms.conversion.request_id) as { conversion_id: string } | undefined : undefined;
  const only = [t?.transfer_id, c?.conversion_id].filter((x): x is string => !!x);
  if (!only.length) return;
  let read = bySource;
  if (!read) {
    const { fromEnv, Airwallex } = await import("../airwallex/client.js");
    const cfg = fromEnv(process.env, "read");
    if (!cfg) return;
    read = ftBySourceVia(new Airwallex(cfg));
  }
  try {
    await reconcileLedgerAtAirwallex(db, read, { only, now });
  } catch (e) {
    audit(db, "system", "awx_ft.read_error", proposalId, { after: "payout", error: (e as Error).message.slice(0, 200) }, now);
  }
}
