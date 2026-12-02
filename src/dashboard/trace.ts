// 4.1 The agent trace: one timeline per agent decision, the way LangSmith or Datadog lay out a request. It is built
// only from the audit chain: the agent's `agent.run` row (model, turns, tokens, cost, latency, and the audit position
// it started from), each `agent.tool` row (input, result, time, the check that stopped it), the rows each call caused
// (a refusal on chain with its tx, a refund with its tx, an Airwallex id), and the decision row code wrote after the
// run. Every step carries its row's hash, so a reader can check it against the exported audit log. Read-only; with
// the agents off there are no agent rows, so there are no traces.

import { MONEY_EVENTS } from "../provenance/origin.js";
import { agentName } from "../config/brand.js";
import type { DB } from "../db/open.js";
import { readableRows } from "../audit/erasable.js";
import { describe as words } from "./snapshot.js";

export interface TraceStep {
  seq: number;
  ts: string;
  kind: "tool" | "effect" | "run" | "decision";
  event: string;
  text: string;
  tool: string | null;
  input: unknown;
  result: string | null;
  blocked: boolean;
  /** What let this step through or stopped it: a rail, a check in code, or a person. */
  check: string;
  ms: number | null;
  tx: string | null;
  awx_id: string | null;
  hash: string;
}

export interface Trace {
  run_seq: number;
  agent: string;
  agent_name: string;
  task: string;
  model: string;
  status: string;
  turns: number;
  tokens: { input: number; output: number; cache_read: number; cache_write: number } | null;
  cost_usd_micros: number;
  latency_ms: number | null;
  claude_ms: number[];
  /** D1: the Anthropic request id of each Claude call in this run, in order (public ids, not secrets). */
  request_ids: string[];
  said: string;
  note: string | null;
  decision_seq: number | null;
  steps: TraceStep[];
}

interface Row { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string; row_hash: string }
type P = Record<string, unknown>;

/** The decision row code writes after each agent's run. */
const DECISION: Record<string, string> = { sourcing: "price_rise.met", treasury: "price_rise.plan", support: "dispute.settled_by_agent" };
/** The payables agents' decision rows, by their task (src/ap/checkerAgent.ts "ap.check.<document>", src/ap/payerAgent.ts "ap.pay.<invoice>"). */
const AP_DECISION: [prefix: string, event: string][] = [["ap.check.", "ap.checker_decided"], ["ap.pay.", "ap.payer_proposed"]];
/** Where an agent has more than one task, the decision row of each (block 5.1: the Sourcing agent's rail choice). */
const DECISION_BY_TASK: Record<string, string> = { "purchase.rails": "purchase.rails_chosen", "price_rise.meet": "price_rise.met" };

/** What lets a tool call through when nothing stopped it. */
const TOOL_CHECK: Record<string, string> = {
  check_offer: "read only",
  verify_order: "read only: the signed order and its payment, from the chain",
  check_data: "read only: code's own check of the delivered data",
  try_purchase: "the Alta mandate on chain (cap per payment, budget)",
  send_message: "a message to another agent; it moves no money (at most two per wake)",
  finish: "ends the wake with the agent's own summary",
  read_position: "read only: live balances, floors and obligations",
  read_quote: "read only: the locked FX quote and its validity",
  submit_advice: "code's bounds on a wait (two days before the due date); advisory, the CFO decides with Face ID",
  plan_invoice: "code's duplicate guard (never an invoice that is paid or has a plan waiting), the payee allowlist, the floors and the fee ceiling; moves no money, the CFO decides with Face ID",
  read_decline: "read only: Airwallex's decline and the card's limits",
  propose_raise: "code's bounds (covers the purchase, at most 1.25× it, a limit decline only), then the CFO's Face ID",
  no_raise: "proposes nothing; moves no money",
  supplier_terms: "read only: the supplier's checkout, from code's registry",
  pay: "code's check that the supplier accepts the rail, then the rail's own limits (Alta mandate or Airwallex card)",
  notify_treasury: "a message to the Treasury agent, only after Alta answered; it moves no money",
  submit_plan: "code's plan checks (the 20.00 total, caps, budgets, margin)",
  refund: "code's evidence gate and the automatic refund limits, then the Alta mandate",
  escalate_to_cfo: "goes to the CFO, who decides with Face ID",
  // The Checker agent (src/ap/checkerCore.ts): six lookups answered from the invoice's case, then its decision.
  supplier_on_file: "read only: Purser's record of the supplier and its account on file",
  check_bank_details: "read only: code's check of the bank details against the account on file",
  invoice_history: "read only: this supplier's other invoices and code's duplicate checks",
  verify_totals: "read only: code's arithmetic on the invoice",
  policy_limits: "read only: the CFO's policy",
  expected_amount: "read only: the amount a contract or order names",
  decide: "code's check of the reason (only amounts and numbers that are in the case); then code's own checks decide whether it stands",
  // The Payer agent (src/ap/payerCore.ts): five lookups answered from the engine's plan, then its proposal.
  cash_position: "read only: the balances, the floors and code's numbers for each way to pay",
  supplier_rails: "read only: the rail the supplier's account on file is paid by",
  fx_quote: "read only: the locked FX quote and its validity",
  due_date: "read only: today, the due date and what the CFO's policy allows after it",
  propose_payment: "code's check of the rail, the day and the reason; then code's floors decide whether it is filed for the CFO",
};

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function decisionCheck(r: Row, p: P): string {
  if (r.event === "price_rise.plan") {
    return str(p.source) === "claude"
      ? `accepted by code's plan checks after ${str(p.attempts) || "1"} ${str(p.attempts) === "1" ? "try" : "tries"}; the CFO decides with Face ID`
      : "code's fixed plan (the agent's was not used); the CFO decides with Face ID";
  }
  if (r.event === "agent.decision") return str(p.source) === "claude" ? "decided by Claude; every call it made went through code's checks and the rails" : `fallback (code): ${str(p.note) || "the agent did not decide"}`;
  if (r.event === "licence.timing_advised") return "advisory beside the proposal; the quote's validity and the CFO's Face ID decide";
  if (r.event === "card.decline_met") return str(p.proposal_id) ? `a raise within code's bounds went to the CFO (${str(p.proposal_id)}), who decides with Face ID; Airwallex enforces the limit` : "no raise proposed: the limit did not cause it";
  if (r.event === "purchase.rails_chosen") return str(p.source) === "claude" ? "every supplier paid on a rail it accepts (code's check); Alta and Airwallex enforced the limits" : "code paid on the registry's rails (the agent did not finish)";
  if (r.event === "dispute.settled_by_agent") return "complete: every wrong order refunded, the rest sent to the CFO, who decides with Face ID";
  if (r.event === "ap.checker_decided") {
    if (str(p.source) !== "claude") return `fallback (code): ${str(p.note) || "the agent did not decide"}; code's own checks decided`;
    if (p.overridden === true) return `code's checks overrode the agent (${str(p.overridden_by)}): ${str(p.why)}`;
    return str(p.outcome) === "ask_cfo" || str(p.outcome) === "pay" ? "code's checks found nothing that stops it; no payment is made without the CFO's Face ID" : "the agent's own decision stands: code lets an agent be stricter than its checks, never looser";
  }
  if (r.event === "ap.payer_proposed") {
    const who = str(p.source) === "claude" ? "" : `fallback (code): ${str(p.note) || "the agent did not propose"}; `;
    if (str(p.next) === "hold") return `${who}code held ${str(p.source) === "claude" ? "the agent's proposal" : "its own plan"} (${str(p.overridden_by)}): ${str(p.why)}`;
    if (str(p.next) === "pay_later") return `${who}within the due date, so code allows the day; nothing is filed for the CFO until then`;
    return `${who}the rail is the supplier's and every balance stays above its floor; the CFO signs the exact terms with Face ID`;
  }
  if (r.event === "price_rise.met") return str(p.source) === "claude" ? "Alta decided on chain; the agent's message goes to the Treasury agent" : "applied by code (the agent did not try)";
  return "";
}

export function agentTraces(db: DB, all?: Row[]): Trace[] {
  // Sealed words (an agent's answer, docs/privacy/crypto-shredding.md) are opened for the page: "[erased]" once erased.
  const rows = readableRows(db, all ?? (db.prepare("SELECT seq, ts, actor, event, subject, payload_json, row_hash FROM audit_log ORDER BY seq").all() as Row[]));
  const runs = rows.filter((r) => r.event === "agent.run");
  const traces: Trace[] = [];
  for (const run of runs) {
    const p = JSON.parse(run.payload_json) as P;
    const agent = run.actor;
    const prevRun = runs.filter((r) => r.actor === agent && r.seq < run.seq).at(-1)?.seq ?? 0;
    const nextRun = runs.find((r) => r.actor === agent && r.seq > run.seq)?.seq ?? Infinity;
    // Runs recorded before the trace existed have no from_seq: they start at their first tool call.
    const from = num(p.from_seq) ?? ((rows.find((r) => r.seq > prevRun && r.seq < run.seq && r.actor === agent && r.event === "agent.tool")?.seq ?? run.seq) - 1);
    // Tool calls of this run only (same task); what they caused is the agent's other rows in between (review of 4.2).
    // D24: a money movement belongs to this run only when its recorded origin names the run (directly, or as the
    // decision code followed); a run recorded before origins (no run_id) keeps the rows in between, as it did.
    const runId = str(p.run_id);
    const ofRun = (r: Row): boolean => {
      if (!runId || !MONEY_EVENTS.has(r.event)) return true;
      const o = (JSON.parse(r.payload_json) as { origin?: { run_id?: string; set_by?: { run_id?: string } } | null }).origin;
      return o?.run_id === runId || o?.set_by?.run_id === runId;
    };
    const mine = rows.filter((r) => r.seq > Math.max(from, prevRun) && r.seq <= run.seq && r.actor === agent && r.event !== "agent.run" && (r.event !== "agent.tool" || r.subject === run.subject) && ofRun(r));
    const decision = rows.find((r) => r.seq > run.seq && r.seq < nextRun && r.actor === agent && r.event === (DECISION_BY_TASK[str(run.subject)] ?? AP_DECISION.find(([prefix]) => str(run.subject).startsWith(prefix))?.[1] ?? (str(run.subject).startsWith("wake.") ? "agent.decision" : str(run.subject).startsWith("card.decline.") ? "card.decline_met" : str(run.subject).startsWith("licence.timing.") ? "licence.timing_advised" : DECISION[agent]))) ?? null;

    const steps: TraceStep[] = [];
    for (const r of [...mine, run, ...(decision ? [decision] : [])]) {
      const q = JSON.parse(r.payload_json) as P;
      const base = { seq: r.seq, ts: r.ts, event: r.event, hash: r.row_hash };
      if (r.event === "agent.tool") {
        const blockedBy = str(q.blocked_by);
        steps.push({
          ...base, kind: "tool", tool: str(q.tool), input: q.input ?? null, result: str(q.result) || null,
          text: `${str(q.tool)}: ${str(q.result)}`, blocked: !!blockedBy, check: blockedBy || TOOL_CHECK[str(q.tool)] || "code ran it",
          ms: num(q.ms), tx: null, awx_id: null,
        });
      } else if (r === run) {
        const tk = q.tokens as Trace["tokens"];
        steps.push({
          ...base, kind: "run", tool: null, input: null, result: null, blocked: false, ms: num(q.latency_ms), tx: null, awx_id: null,
          text: `Claude (${str(q.model)}) ${str(q.status)} after ${str(q.turns)} turn(s)${tk ? `, ${tk.input + tk.output + tk.cache_read + tk.cache_write} tokens` : ""}`,
          check: str(q.status) === "done" ? "the agent's own loop" : `fell back to code: ${str(q.note) || str(q.status)}`,
        });
      } else {
        const d = words(r, () => undefined);
        steps.push({
          ...base, kind: r === decision ? "decision" : "effect", tool: null, input: null, result: null, text: d.text,
          blocked: d.tone === "refusal", check: r === decision ? decisionCheck(r, q) : d.tone === "refusal" ? "a rail or a check refused it" : "",
          ms: null, tx: d.tx, awx_id: d.awx_id,
        });
      }
    }
    traces.push({
      run_seq: run.seq, agent, agent_name: agentName(agent),
      task: str(run.subject), model: str(p.model), status: str(p.status), turns: num(p.turns) ?? 0,
      tokens: (p.tokens as Trace["tokens"]) ?? null, cost_usd_micros: num(p.cost_usd_micros) ?? 0, latency_ms: num(p.latency_ms),
      claude_ms: Array.isArray(p.claude_ms) ? (p.claude_ms as number[]) : [],
      request_ids: Array.isArray(p.request_ids) ? (p.request_ids as unknown[]).filter((x): x is string => typeof x === "string" && /^req_[A-Za-z0-9]+$/.test(x)) : [],
      said: str(p.said), note: str(p.note) || null,
      decision_seq: decision?.seq ?? null, steps,
    });
  }
  return traces;
}
