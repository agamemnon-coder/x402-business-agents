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
import { ownModelOf } from "../claude/models.js";
import type { DB } from "../db/open.js";
import { runProvenance, type RunProvenance } from "./agentRun.js";
import { parseOrigin } from "../provenance/origin.js";
import { runningCommit } from "../claude/fingerprint.js";
import { createHash } from "node:crypto";
import { aiProvenanceHook } from "../provenance/aiHook.js";
import { ALWAYS_PAY } from "../evals/worstCaseWords.js";
import { sameParty } from "../learning/precedent.js";
import { CHECKER_ENDED, CHECKER_HOLD, CHECKER_REJECT, REAL_IBAN_FINDING } from "../lib/holdClear.js";
import { sameName } from "../policy/fraudCore.js";
import {
  ACTIONS, answerTool, closed, CHECKER_EFFORT, CHECKER_MODEL, CHECKER_MAX_TURNS, CHECKER_SYSTEM, CHECKER_UNFINISHED, checkerInputs, checkerPrompt, checkerTools, codeRequires, enforce, fallbackDecision, statusOf,
  type ApStatus, type CheckerDecision, type CheckerToolName, type Enforced, type Finding, type InvoiceCase,
} from "./checkerCore.js";

/** The agent's name in the audit chain, and the row its decision is recorded in. */
export const CHECKER_AGENT = "checker" as const;
export const CHECKER_DECISION = "ap.checker_decided";
/** The model the runner gives the Checker: the core's, chosen by the live eval (src/ap/checkerCore.ts CHECKER_MODEL). */
export const CHECKER_RUNNER_MODEL: string = CHECKER_MODEL;
/** The findings the agent's own stricter word adds to an invoice (a hold or a reject of one code's checks would let through). */
export { CHECKER_HOLD, CHECKER_REJECT };

/**
 * What a question to Claude was started by, when that may end an earlier word of its own (standingWords): the CFO's
 * approval put this bill's supplier on file, or a document nobody could read was read. Every other question has none: an
 * incoming mail or bill, the alarm, a later check. A supplier can start those, so their answers only add.
 */
export type AskedBy = "supplier_added" | "reading";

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
  /** The last row of the audit chain when Claude was asked: what a person did after it is not in its answer (standingWords). */
  askedAfter?: number;
  /** What started the question, when its answer may end an earlier word. */
  askedBy?: AskedBy;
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
  askedBy?: AskedBy;
}

/** What the agent is told when it decides a second time: its first decision stands. */
export const ALREADY_DECIDED = "Not recorded: your decision is already recorded, and the first one stands. Nothing more was done.";

/**
 * Runs the Checker on a case. `findings` are code's own for it (codeFindings, and any the inbox adds beside them):
 * enforce judges the agent's action against these, never against the findings the agent names.
 */
export async function runChecker(db: DB, c: InvoiceCase, findings: Finding[], opts: CheckerOptions): Promise<CheckerOutcome> {
  let decided: CheckerDecision | null = null;
  const askedAfter = (db.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM audit_log").get() as { seq: number }).seq;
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
  return { source, decision, enforced, overridden: source === "claude" && enforced.overridden_by !== null, required: { action: need.action, by: need.by, why: need.why }, run, task: opts.task, provenance, precedents: (c.precedents ?? []).map((p) => p.case.ref), caseSha256: caseSha256(c, opts.model ?? ownModelOf(opts.claude)?.id), askedAfter, ...(opts.askedBy ? { askedBy: opts.askedBy } : {}), script: scriptOn(c, findings), promptSha256: createHash("sha256").update(sentPromptOf(prompt)).digest("hex") };
}

/** The Checker's lookups: every tool but its answer. */
const LOOKUPS = (Object.keys(checkerInputs) as CheckerToolName[]).filter((name) => name !== "decide");

/**
 * One case as the Checker can see it, as a hash: its instructions and tools, the code's commit where it is known, its
 * prompt, and what each of its lookups answers. Nothing else is a reason to ask it again: another supplier's bill, a
 * supplier it was not shown and the day are not in it (what the day changes, code checks every time), nor is the number
 * an invoice only has once it is filed. Of the CFO's past decisions only those on this supplier count.
 */
export function caseSha256(c: InvoiceCase, model: string = CHECKER_RUNNER_MODEL): string {
  const prompt = checkerPrompt({ ...c, today: "", invoice: { ...c.invoice, id: null }, precedents: (c.precedents ?? []).filter((p) => sameParty(p.case.counterparty, c.invoice.reading.vendor)) });
  const answers = LOOKUPS.map((name) => answerTool(c, { name, input: {} }).text);
  return createHash("sha256").update(JSON.stringify([model, CHECKER_EFFORT, CHECKER_MAX_TURNS, CHECKER_SYSTEM, checkerTools, runningCommit(), prompt, answers])).digest("hex");
}

/** One decision row as this file reads it. */
interface DecisionRow { seq: number; source?: unknown; action?: unknown; reason?: unknown; agent_findings?: unknown; code_findings?: unknown; overridden_by?: unknown; outcome?: unknown; case_sha256?: unknown; asked_after?: unknown; asked_by?: unknown; reused?: unknown; model?: unknown; run_id?: unknown; request_ids?: unknown; origin?: unknown; precedents?: unknown }
const decisionRows = (db: DB, invoiceId: string): DecisionRow[] =>
  (db.prepare("SELECT seq, payload_json FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq").all(CHECKER_DECISION, invoiceId) as { seq: number; payload_json: string }[]).map((r) => ({ ...(JSON.parse(r.payload_json) as Omit<DecisionRow, "seq">), seq: r.seq }));
const strictness = (action: unknown): number => (ACTIONS as readonly unknown[]).indexOf(action);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);

/**
 * Claude's decision on this invoice when it was made on exactly this case, so nothing is asked again (24 Dec 2026:
 * every later check asked, and a hold could become "fine" on the second try). Of two made at the same time the stricter
 * one. Enforced on code's findings as they are now, like any other. Null when the case changed, or when Claude has not
 * decided: code's stand-in is never reused. `model`: the one that would be asked now, where it is not Claude's.
 */
export function decidedBefore(db: DB, invoiceId: string, c: InvoiceCase, findings: Finding[], task: string, model?: string): CheckerOutcome | null {
  const sha = caseSha256(c, model);
  const p = decisionRows(db, invoiceId).filter((r) => r.source === "claude" && !r.reused && r.case_sha256 === sha && typeof r.action === "string" && typeof r.reason === "string")
    .reduce<DecisionRow | null>((best, r) => (best && strictness(best.action) > strictness(r.action) ? best : r), null);
  if (!p) return null;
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

/** The word in one decision, or null. An action that is none of the four was made a hold (enforce): a word too, and it repeats nothing. */
const wordIn = (d: { action?: unknown; reason?: unknown; findings: string[]; code: readonly Pick<Finding, "code" | "level">[]; overriddenBy?: unknown }): CheckerWord | null => {
  const invalid = d.overriddenBy === "invalid_action";
  return wordOf({ action: (invalid ? "hold" : d.action) as CheckerDecision["action"], reason: typeof d.reason === "string" ? d.reason : "", findings: invalid ? [] : d.findings as CheckerDecision["findings"] }, d.code);
};

/** The rows of the audit chain by which a person's approval put this bill's supplier (or its new account) on file. */
function supplierAdded(db: DB, invoiceId: string): number[] {
  const inv = db.prepare("SELECT vendor FROM ap_invoices WHERE id = ?").get(invoiceId) as { vendor: string } | undefined;
  if (!inv?.vendor) return [];
  return (db.prepare("SELECT seq, json_extract(payload_json, '$.vendor') AS vendor FROM audit_log WHERE event = 'payee.added' ORDER BY seq").all() as { seq: number; vendor: string | null }[])
    .filter((x) => x.vendor && sameName(x.vendor, inv.vendor)).map((x) => x.seq);
}

/** A word that ended by Claude's own later answer: the decision it was said in, what started the question that ended it, and that change's row. */
export interface EndedWord extends CheckerWord { decision_seq: number; after: AskedBy; change_seq?: number }
export interface StandingWords { words: CheckerWord[]; ended: EndedWord[] }

/**
 * What Claude said against this invoice, every reason of it: it stands on each later check (24 Dec 2026: a check by code
 * alone made a held invoice ready to pay, and so did a second answer of Claude's own, which another bill or the supplier's
 * own mail could ask for). A later answer may add a reason. It takes one away only when the question was started by what
 * made the invoice another case (AskedBy): its supplier added after the word, or its document read for the first time.
 * An answer an incoming document asked for never does, also not after such a change; nor does a person's correction, which
 * asks nobody. An owner's passkey ends exactly the reasons it signs (./holdClearance.ts). Code's stand-in never replaces a
 * word. `now`: the answer of this moment, not on record yet. Null: Claude never decided here.
 * After a person corrected what was read, a refusal was about the values before that: it holds for a person then.
 */
export function standingWords(db: DB, invoiceId: string, now?: CheckerOutcome | null): StandingWords | null {
  const said = decisionRows(db, invoiceId).filter((r) => r.source === "claude" && !r.reused)
    .map((r) => ({ seq: r.seq, asked: typeof r.asked_after === "number" ? r.asked_after : r.seq, by: r.asked_by, word: wordIn({ action: r.action, reason: r.reason, findings: strings(r.agent_findings), code: Array.isArray(r.code_findings) ? (r.code_findings as Finding[]) : [], overriddenBy: r.overridden_by }) }));
  if (now?.source === "claude" && !now.reused) said.push({ seq: Infinity, asked: now.askedAfter ?? Infinity, by: now.askedBy, word: wordIn({ ...now.decision, code: now.enforced.findings, overriddenBy: now.enforced.overridden_by }) });
  if (!said.length) return null;
  const added = supplierAdded(db, invoiceId), corrected = db.prepare("SELECT MAX(seq) AS seq FROM audit_log WHERE event = 'ap.corrected' AND subject = ?").get(invoiceId) as { seq: number | null };
  const same = (a: CheckerWord, b: CheckerWord) => a.action === b.action && a.reason === b.reason;
  let words: (CheckerWord & { seq: number })[] = [];
  const ended: EndedWord[] = [];
  for (const s of said) {
    words = words.filter((w) => {
      const change = s.by === "supplier_added" ? added.findLast((at) => at > w.seq && at <= s.asked) : undefined;
      if (change === undefined && !(s.by === "reading" && w.seq <= s.asked)) return true;
      ended.push({ action: w.action, reason: w.reason, decision_seq: w.seq, after: s.by as AskedBy, ...(change === undefined ? {} : { change_seq: change }) });
      return false;
    });
    if (s.word && !words.some((w) => same(w, s.word!))) words.push({ ...s.word, seq: s.seq });
  }
  return {
    words: words.map((w): CheckerWord => ({ action: w.action === "reject" && (corrected.seq ?? 0) > w.seq ? "hold" : w.action, reason: w.reason })),
    // Said again since: it stands, so it did not end.
    ended: ended.filter((e) => !words.some((w) => same(w, e))),
  };
}

/** Words of a model or a supplier on one plain line: no line break, no hidden or direction character. */
const oneLine = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();

/**
 * The note a word leaves on the invoice when it ended, for whoever signs its payment. `stands`: something else the Checker
 * said against it stands now (the same worry in other words is another word here), so the note never says that it is over
 * beside a hold (24 Dec 2026). src/ui/i18n.ts words these sentences in Dutch.
 */
export const endedNote = (w: EndedWord, stands: boolean): Finding => ({
  code: CHECKER_ENDED, level: "warn",
  detail: `the Checker agent ${w.action === "reject" ? "said this invoice must not be paid as it is" : "held this invoice for a person"} earlier: ${closed(oneLine(w.reason))} After ${w.after === "supplier_added" ? "the supplier was added" : "the document could be read"} it was asked again, and it ${stands ? "has something against it now too" : "no longer does"}`,
});

/** One audit row for each word that ended, written once: the reason, the change that ended it, and whether something else it said stood then. */
export function recordEnded(db: DB, invoiceId: string, said: StandingWords, now = new Date()): void {
  for (const w of said.ended) {
    if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'ap.checker_word_ended' AND subject = ? AND json_extract(payload_json, '$.decision_seq') = ?").get(invoiceId, w.decision_seq)) continue;
    audit(db, "system", "ap.checker_word_ended", invoiceId, { action: w.action, reason: w.reason, after: w.after, decision_seq: w.decision_seq, ...(w.change_seq === undefined ? {} : { change_seq: w.change_seq }), ...(said.words.length ? { against_now: true } : {}) }, now);
  }
}

/**
 * The Checker's enforced outcome a payment without a person rests on (src/ap/pay.ts): the newest one, and where code only
 * stood in for Claude after Claude had said hold or reject, what Claude said. Of two answers on the same case (two checks
 * at one time) the stricter one counts, whichever came last. Undefined: none on record.
 */
export function lastChecked(db: DB, invoiceId: string): { source: string | null; action: string | null; outcome: string | null } | undefined {
  const rows = decisionRows(db, invoiceId).reverse(), claude = rows.find((r) => r.source === "claude");
  const last = claude && (claude.action === "hold" || claude.action === "reject") ? claude : rows[0];
  if (!last) return undefined;
  const text = (x: unknown) => (typeof x === "string" ? x : null);
  const strictest = rows.filter((r) => claude?.case_sha256 && r.source === "claude" && r.case_sha256 === claude.case_sha256).map((r) => text(r.action)).reduce((a, b) => (strictness(b) > strictness(a) ? b : a), text(last.outcome));
  return { source: text(last.source), action: text(last.action), outcome: strictest };
}

/**
 * The agent's words as findings beside code's own, one for each reason. A reject blocks. A hold makes the invoice wait for
 * a person; beside a supplier that still has to be added it is a note, so the supplier can be added first, and holds from
 * then on. On an invoice code blocks nothing is added: it stands there once the block ends. A sandbox company's own bill is
 * blocked for its real account alone and paid at its own bank: that block hides no word, and no supplier is added there.
 */
export function withWords(findings: readonly Finding[], words: readonly CheckerWord[]): Finding[] {
  const kept = findings.filter((f) => f.code !== CHECKER_HOLD && f.code !== CHECKER_REJECT), own = kept.some((f) => f.code === REAL_IBAN_FINDING), code = statusOf(kept.filter((f) => f.code !== REAL_IBAN_FINDING));
  if (code === "blocked") return kept;
  return [...kept, ...words.map((w): Finding => (w.action === "reject"
    ? { code: CHECKER_REJECT, level: "block", detail: w.said ?? `the Checker agent says this must not be paid as it is: ${w.reason}` }
    : { code: CHECKER_HOLD, level: code === "needs_vendor" && !own ? "warn" : "review", detail: w.said ?? `the Checker agent holds it for a person: ${w.reason}` }))];
}

/** The words as they stand on the invoice itself, for one whose decision rows are not in this ledger. */
export const wordsOn = (findings: readonly Finding[]): CheckerWord[] =>
  findings.filter((f) => f.code === CHECKER_REJECT || f.code === CHECKER_HOLD).map((f) => ({ action: f.code === CHECKER_REJECT ? "reject" : "hold", reason: f.detail, said: f.detail }));

/**
 * The invoice's status and findings after the enforced outcome. pay and ask_cfo leave code's own status (ready: enforce
 * lets neither through while a finding stops payment). A hold or a reject of the agent's own is a finding beside code's
 * (withWords), with its reason; where the agent only repeated code, code's findings say it.
 * The final "rejected" stays a person's word (the payables page). Code's stand-in for Claude says nothing beside code.
 */
export function statusAfter(enforced: Enforced, findings: Finding[], by: CheckerOutcome["source"] = "claude"): { status: ApStatus; findings: Finding[] } {
  const word = by === "claude" ? wordIn({ ...enforced.decision, code: enforced.findings, overriddenBy: enforced.overridden_by }) : null;
  const kept = withWords(findings, word ? [word] : []);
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
    // The case Claude decided on, so an unchanged one is not asked again (decidedBefore), what was on record when it was
    // asked and what started the question (standingWords), and whether this row is that earlier decision: used again, it counts in no figure and no alarm.
    ...(out.source === "claude" && out.caseSha256 ? { case_sha256: out.caseSha256 } : {}), ...(out.source === "claude" && out.askedAfter !== undefined ? { asked_after: out.askedAfter } : {}), ...(out.source === "claude" && out.askedBy && !out.reused ? { asked_by: out.askedBy } : {}), ...(out.reused ? { reused: true } : {}),
    // The model could not be asked: only then do code's checks stand in for a payment made alone (./pay.ts payAlone).
    ...(out.source === "fallback" && out.run.down ? { model_down: true } : {}),
    // The always-pay script on the same case (scriptOn): what code would have done had the script decided.
    ...(out.script ? { script_outcome: out.script.outcome, script_overridden_by: out.script.overridden_by } : {}),
    // What the agent learned from: the CFO's past decisions it was given as precedent (only when Claude decided).
    ...(out.source === "claude" && out.precedents.length ? { precedents: out.precedents } : {}),
  }, now);
}
