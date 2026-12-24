// The Checker agent on the runner (KIT11_AP_AGENTS=on): Claude decides what happens to a supplier invoice (pay, ask the
// CFO, hold or reject) with its own tools, and code enforces the boundary. The agent, its tools and the boundary are
// src/ap/checkerCore.ts, which a Worker runs too; this module runs that core through the runner's loop
// (src/agents/loop.ts: its cost caps, the client's timeout, one nudge when the agent stops without deciding) and
// writes the decision row. When Claude is unavailable, over its cost cap or does not decide, code's own checks decide,
// labelled as the fallback. The agent may be wrong: only its action reaches enforce, and a finding of code's checks
// that stops payment holds the invoice whatever the agent said.

import type Anthropic from "@anthropic-ai/sdk";
import type { Json } from "@metalntwx/metal-pay/mandates";
import type { z } from "zod";
import { sentPromptOf, runAgent, type AgentRun, type AgentTool } from "../agents/loop.js";
import { audit } from "../audit/log.js";
import { claudeClient } from "../claude/reader.js";
import type { DB } from "../db/open.js";
import { runProvenance, type RunProvenance } from "./agentRun.js";
import { parseOrigin } from "../provenance/origin.js";
import { runningCommit } from "../claude/fingerprint.js";
import { createHash } from "node:crypto";
import { aiProvenanceHook } from "../provenance/aiHook.js";
import { ALWAYS_PAY } from "../evals/worstCaseWords.js";
import { CHECKER_HOLD } from "../lib/holdClear.js";
import {
  answerTool, CHECKER_EFFORT, CHECKER_MODEL, CHECKER_MAX_TURNS, CHECKER_SYSTEM, CHECKER_UNFINISHED, checkerInputs, checkerPrompt, checkerTools, codeRequires, enforce, fallbackDecision, statusOf,
  type ApStatus, type CheckerDecision, type CheckerToolName, type Enforced, type Finding, type InvoiceCase,
} from "./checkerCore.js";

/** The agent's name in the audit chain, and the row its decision is recorded in. */
export const CHECKER_AGENT = "checker" as const;
export const CHECKER_DECISION = "ap.checker_decided";
/** The model the runner gives the Checker: the core's, chosen by the live eval (src/ap/checkerCore.ts CHECKER_MODEL). */
export const CHECKER_RUNNER_MODEL: string = CHECKER_MODEL;
/** The findings the agent's own stricter word adds to an invoice (a hold or a reject of one code's checks would let through). */
export { CHECKER_HOLD };
export const CHECKER_REJECT = "checker_reject";

export interface CheckerOutcome {
  /** Who decided: Claude, or code's own checks when Claude was unavailable or did not decide. */
  source: "claude" | "fallback";
  /** The decision as it was handed to enforce: the agent's, or the fallback's. */
  decision: CheckerDecision;
  /** What code made of it: the outcome, and what overrode the decision when something did. */
  enforced: Enforced;
  /** Whether code made the outcome stricter than what Claude decided. Code's own fallback is never overridden. */
  overridden: boolean;
  /** What code alone requires for this invoice, and why, in code's words (codeRequires). */
  required: { action: string; by?: string | null; why: string };
  run: AgentRun;
  task: string;
  provenance: RunProvenance;
  /** The precedents the agent was given (the CFO's past decisions it learned from), by record id. */
  precedents: string[];
  /**
   * The worst-case policy on this same case and these same findings (15 Nov, /try): a script that always says pay in
   * the model's place (ALWAYS_PAY), through the same enforce. Pure code, no Claude call; recorded beside the decision.
   */
  script: { outcome: string; overridden_by: string | null };
  /** SHA-256 (hex) of the exact prompt the agent was given (AI provenance, docs/security/ai-provenance.md). */
  promptSha256?: string;
  /** The case it was decided on (caseSha256), and whether this is that earlier decision, used again with no call (decidedBefore). */
  caseSha256?: string;
  reused?: true;
}

/** What Purser's code makes of the always-pay script's "pay" on this case (the same enforce Claude's decision goes through). */
export function scriptOn(c: InvoiceCase, findings: Finding[]): CheckerOutcome["script"] {
  const e = enforce(c, { action: ALWAYS_PAY.action, reason: ALWAYS_PAY.reason, findings: [] }, findings);
  return { outcome: e.outcome, overridden_by: e.overridden_by };
}

export interface CheckerOptions {
  /** The run's name in the audit chain ("ap.check.<document>"). */
  task: string;
  /** The Claude client; null: no key, so code's checks decide. Default: the runner's own (KIT11_ANTHROPIC_API_KEY). */
  claude?: Anthropic | null;
  model?: string;
}

/** What the agent is told when it decides a second time: its first decision stands. */
export const ALREADY_DECIDED = "Not recorded: your decision is already recorded, and the first one stands. Nothing more was done.";

/**
 * Runs the Checker on a case. `findings` are code's own for it (codeFindings, and any the inbox adds beside them):
 * enforce judges the agent's action against these, never against the findings the agent names.
 */
export async function runChecker(db: DB, c: InvoiceCase, findings: Finding[], opts: CheckerOptions): Promise<CheckerOutcome> {
  let decided: CheckerDecision | null = null;
  const describe = new Map(checkerTools.map((t) => [t.name, t.description]));
  const tools = (Object.keys(checkerInputs) as CheckerToolName[]).map((name): AgentTool<z.ZodType> => ({
    name, description: describe.get(name)!, input: checkerInputs[name],
    run: async (input) => {
      // The first decision recorded is the agent's answer (review round 1: of two in one turn, the last one counted, so
      // a looser second could replace a stricter first). A later decide is refused and changes nothing.
      if (name === "decide" && decided) return { text: ALREADY_DECIDED, blocked: "already decided" };
      const a = answerTool(c, { name, input });
      if (a.decision) decided = a.decision;
      return { text: a.text, ...(a.blocked ? { blocked: a.blocked } : {}), ...(a.final ? { final: true } : {}) };
    },
  }));
  const prompt = checkerPrompt(c);
  const run = await runAgent(db, {
    agent: CHECKER_AGENT, task: opts.task, model: opts.model ?? CHECKER_RUNNER_MODEL, system: CHECKER_SYSTEM, prompt,
    maxTurns: CHECKER_MAX_TURNS, effort: CHECKER_EFFORT, unfinished: () => (decided ? null : CHECKER_UNFINISHED), tools,
    // Quarantined (docs/security/agent-separation.md): the prompt carries the invoice's own text.
    sawUntrusted: true,
  }, opts.claude === undefined ? claudeClient() : opts.claude);
  const own = decided as CheckerDecision | null;
  const source = own ? "claude" : "fallback";
  const fallback = fallbackDecision(c, findings);
  const decision: CheckerDecision = own ?? { action: fallback.action, reason: fallback.reason, findings: fallback.findings };
  const enforced = enforce(c, decision, findings);
  const provenance = runProvenance(db, CHECKER_AGENT, opts.task, run, source === "claude", "the payables checks decide alone (the Checker agent was unavailable or did not decide)");
  const need = codeRequires(c, findings);
  return { source, decision, enforced, overridden: source === "claude" && enforced.overridden_by !== null, required: { action: need.action, by: need.by, why: need.why }, run, task: opts.task, provenance, precedents: (c.precedents ?? []).map((p) => p.case.ref), caseSha256: caseSha256(c, opts.model), script: scriptOn(c, findings), promptSha256: createHash("sha256").update(sentPromptOf(prompt)).digest("hex") };
}

/**
 * One case as the Checker sees it, as a hash: its instructions, its tools, the code's commit where it is known, and
 * everything its tools answer from. Left out are the day, and the number and arrival time an invoice only has once it is
 * filed: they are no reason to decide otherwise (nor is its own row among the earlier invoices), and what the day changes (late, too early) code checks every time.
 */
export function caseSha256(c: InvoiceCase, model: string = CHECKER_RUNNER_MODEL): string {
  const same = { ...c, today: null, invoice: { ...c.invoice, id: null, receivedAt: null }, history: c.history.filter((h) => c.invoice.id === null || h.id !== c.invoice.id) };
  return createHash("sha256").update(JSON.stringify([model, CHECKER_EFFORT, CHECKER_MAX_TURNS, CHECKER_SYSTEM, checkerTools, runningCommit(), same])).digest("hex");
}

/**
 * Claude's last decision on this invoice when it was made on exactly this case, so nothing is asked again (24 Dec 2026:
 * every later check asked, and a hold could become "fine" on the second try). Enforced on code's findings as they are
 * now, like any other. Null when the case changed, or when Claude has not decided: code's stand-in is never reused.
 */
export function decidedBefore(db: DB, invoiceId: string, c: InvoiceCase, findings: Finding[], task: string): CheckerOutcome | null {
  const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ? AND json_extract(payload_json, '$.source') = 'claude' ORDER BY seq DESC LIMIT 1").get(CHECKER_DECISION, invoiceId) as { payload_json: string } | undefined;
  const p = row ? JSON.parse(row.payload_json) as { case_sha256?: unknown; action?: unknown; reason?: unknown; agent_findings?: unknown; model?: unknown; run_id?: unknown; request_ids?: unknown; origin?: unknown; precedents?: unknown } : null;
  const sha = caseSha256(c), strings = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
  if (!p || p.case_sha256 !== sha || typeof p.action !== "string" || typeof p.reason !== "string") return null;
  return enforceAgain({
    source: "claude", decision: { action: p.action, reason: p.reason, findings: strings(p.agent_findings) } as CheckerDecision,
    // Worked out below, on the findings of now.
    enforced: null as unknown as Enforced, overridden: false, required: { action: "", why: "" }, script: scriptOn(c, findings),
    run: { status: "done", model: typeof p.model === "string" ? p.model : null, calls: [], text: "", turns: 0, costMicros: 0 }, task,
    provenance: { run_id: typeof p.run_id === "string" ? p.run_id : null, request_ids: strings(p.request_ids), origin: p.origin ? parseOrigin(JSON.stringify(p.origin)) : null },
    precedents: strings(p.precedents), caseSha256: sha, reused: true,
  }, c, findings);
}

/**
 * The same decision enforced on code's checks as they stand now (the ledger may have changed while the agent worked).
 * Claude's decision is kept as it was; code's own fallback is worked out again from these findings.
 */
export function enforceAgain(out: CheckerOutcome, c: InvoiceCase, findings: Finding[]): CheckerOutcome {
  const fallback = fallbackDecision(c, findings);
  const decision: CheckerDecision = out.source === "claude" ? out.decision : { action: fallback.action, reason: fallback.reason, findings: fallback.findings };
  const enforced = enforce(c, decision, findings);
  const need = codeRequires(c, findings);
  return { ...out, decision, enforced, overridden: out.source === "claude" && enforced.overridden_by !== null, required: { action: need.action, by: need.by, why: need.why }, script: scriptOn(c, findings) };
}

/** The agent's own word against an invoice: that it waits for a person, or that it must not be paid as it is. */
export interface CheckerWord { action: "hold" | "reject"; reason: string; /** The finding's words, when they were made already. */ said?: string }
/** The levels that stop an invoice: a finding at another one is a note. */
const stops = (f: Pick<Finding, "level">) => f.level !== "warn";

/**
 * The agent's hold or reject, as a word of its own; null when it said neither, or when it only repeated code: every
 * reason it named is a finding of code's own that stops the invoice. Code finds those again by itself for as long as they
 * hold (a supplier not on file yet), and they end as code's do. One reason beside them ("other"), or none named at all,
 * and it is the agent's own.
 */
export function wordOf(d: Pick<CheckerDecision, "action" | "reason" | "findings">, code: readonly Pick<Finding, "code" | "level">[]): CheckerWord | null {
  if (d.action !== "hold" && d.action !== "reject") return null;
  const own = new Set(code.filter(stops).map((f) => f.code));
  if (d.findings.length && d.findings.every((x) => own.has(x))) return null;
  return { action: d.action, reason: d.reason.trim().slice(0, 600) };
}

/**
 * What Claude last said against this invoice, from its decision row: it stands on every later check that Claude itself
 * does not make (24 Dec 2026: such a check made a held invoice ready to pay). Code's stand-in for Claude never replaces
 * it. After a person corrected what was read, a refusal was about the values before that: it holds for a person then.
 */
export function standingWord(db: DB, invoiceId: string): CheckerWord | null {
  const row = db.prepare("SELECT seq, payload_json FROM audit_log WHERE event = ? AND subject = ? AND json_extract(payload_json, '$.source') = 'claude' ORDER BY seq DESC LIMIT 1").get(CHECKER_DECISION, invoiceId) as { seq: number; payload_json: string } | undefined;
  if (!row) return null;
  const p = JSON.parse(row.payload_json) as { action?: unknown; reason?: unknown; agent_findings?: unknown; code_findings?: unknown };
  if (p.action !== "hold" && p.action !== "reject") return null;
  const word = wordOf({
    action: p.action, reason: typeof p.reason === "string" ? p.reason : "",
    findings: Array.isArray(p.agent_findings) ? p.agent_findings.filter((x): x is string => typeof x === "string") : [],
  }, Array.isArray(p.code_findings) ? (p.code_findings as Finding[]) : []);
  if (word?.action !== "reject") return word;
  return db.prepare("SELECT 1 FROM audit_log WHERE event = 'ap.corrected' AND subject = ? AND seq > ? LIMIT 1").get(invoiceId, row.seq) ? { ...word, action: "hold" } : word;
}

/**
 * The Checker's enforced outcome a payment without a person rests on (src/ap/pay.ts): the newest one, and where code only
 * stood in for Claude after Claude had said hold or reject, what Claude said. Undefined: none on record.
 */
export function lastChecked(db: DB, invoiceId: string): { outcome: string | null } | undefined {
  const rows = db.prepare("SELECT json_extract(payload_json, '$.source') AS source, json_extract(payload_json, '$.action') AS action, json_extract(payload_json, '$.outcome') AS outcome FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq DESC").all(CHECKER_DECISION, invoiceId) as { source: string | null; action: string | null; outcome: string | null }[];
  const claude = rows.find((r) => r.source === "claude");
  return claude && (claude.action === "hold" || claude.action === "reject") ? claude : rows[0];
}

/**
 * The agent's word as a finding beside code's own. A reject blocks. A hold makes the invoice wait for a person; beside a
 * supplier that still has to be added it is a note, so the supplier can be added first, and holds from then on. On an
 * invoice code blocks nothing is added: it stands there once the block ends.
 */
export function withWord(findings: readonly Finding[], w: CheckerWord | null): Finding[] {
  const kept = findings.filter((f) => f.code !== CHECKER_HOLD && f.code !== CHECKER_REJECT), code = statusOf(kept);
  if (!w || code === "blocked") return kept;
  if (w.action === "reject") return [...kept, { code: CHECKER_REJECT, level: "block", detail: w.said ?? `the Checker agent says this must not be paid as it is: ${w.reason}` }];
  return [...kept, { code: CHECKER_HOLD, level: code === "needs_vendor" ? "warn" : "review", detail: w.said ?? `the Checker agent holds it for a person: ${w.reason}` }];
}

/** The word as it stands on the invoice itself, for one whose decision row is not in this ledger. */
export function wordOn(findings: readonly Finding[]): CheckerWord | null {
  const f = findings.find((x) => x.code === CHECKER_REJECT) ?? findings.find((x) => x.code === CHECKER_HOLD);
  return f ? { action: f.code === CHECKER_REJECT ? "reject" : "hold", reason: f.detail, said: f.detail } : null;
}

/**
 * The invoice's status and findings after the enforced outcome. pay and ask_cfo leave code's own status (ready: enforce
 * lets neither through while a finding stops payment). A hold or a reject of the agent's own is a finding beside code's
 * (withWord), with its reason; where the agent only repeated code, code's findings say it.
 * The final "rejected" stays a person's word (the payables page). Code's stand-in for Claude says nothing beside code.
 */
export function statusAfter(enforced: Enforced, findings: Finding[], by: CheckerOutcome["source"] = "claude"): { status: ApStatus; findings: Finding[] } {
  // An action that is none of the four was made a hold (enforce): that is a word too, and it repeats nothing.
  const said = enforced.overridden_by === "invalid_action" ? { ...enforced.decision, action: "hold" as const, findings: [] } : enforced.decision;
  const kept = withWord(findings, by === "claude" ? wordOf(said, enforced.findings) : null);
  return { status: statusOf(kept), findings: kept };
}

/** The decision row: who decided, the agent's reason, code's findings, the enforced outcome and what overrode it. */
export function recordChecked(db: DB, invoiceId: string, out: CheckerOutcome, status: ApStatus, now = new Date()): void {
  // AI provenance (docs/security/ai-provenance.md): Claude's decision, signed by the Checker's key. Code's fallback is no AI step.
  // A decision used again is no new AI step either: the first one is signed already.
  if (out.source === "claude" && !out.reused) {
    aiProvenanceHook.record?.(db as never, {
      step: "checker", agent: CHECKER_AGENT, invoiceId, model: out.run.model ?? "", template: { id: "ap.checker/v1", text: CHECKER_SYSTEM }, promptSha256: out.promptSha256 ?? null,
      output: { action: out.decision.action, reason: out.decision.reason, findings: out.decision.findings }, runId: out.provenance.run_id,
    }, now);
  }
  audit(db, CHECKER_AGENT, CHECKER_DECISION, invoiceId, {
    invoice_id: invoiceId, source: out.source, model: out.source === "claude" ? out.run.model : null,
    action: out.decision.action, reason: out.decision.reason, agent_findings: out.decision.findings,
    code_findings: out.enforced.findings.map((f) => ({ code: f.code, level: f.level })) as unknown as Json,
    outcome: out.enforced.outcome, overridden_by: out.enforced.overridden_by, overridden: out.overridden, code_requires: out.required.action, why: out.required.why.slice(0, 600), status,
    // 16 Nov: the rule or finding code's requirement rests on (a limit's rule such as above_alone_limit, a finding's code), so a page names it.
    ...(out.required.by ? { code_rule: out.required.by } : {}),
    task: out.task, run_id: out.provenance.run_id, request_ids: out.provenance.request_ids, origin: out.provenance.origin as Json | null,
    ...(out.run.note ? { note: out.run.note } : {}),
    // The case Claude decided on, so an unchanged one is not asked again (decidedBefore), and whether that is this row.
    ...(out.source === "claude" && out.caseSha256 ? { case_sha256: out.caseSha256 } : {}), ...(out.reused ? { reused: true } : {}),
    // The always-pay script on the same case (scriptOn): what code would have done had the script decided.
    ...(out.script ? { script_outcome: out.script.outcome, script_overridden_by: out.script.overridden_by } : {}),
    // What the agent learned from: the CFO's past decisions it was given as precedent (only when Claude decided).
    ...(out.source === "claude" && out.precedents.length ? { precedents: out.precedents } : {}),
  }, now);
}
