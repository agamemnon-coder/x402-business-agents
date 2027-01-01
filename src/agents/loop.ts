// An agent's own Claude loop: Claude decides which tool to call and with what, inside the agent's mandate; code runs
// each tool through the same checks as before. A tool only runs on input that fits its schema exactly, a check that
// blocks a call is logged by name, and every call and every run lands in the audit chain (redacted, with what it
// cost). When the API is missing, fails or refuses, the run says so and the caller's deterministic fallback decides,
// as before. No tool takes a key, a URL or a payee chosen by the model: the rails (Metal, Airwallex) and the CFO's
// Face ID stay the limit.

import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import { claudeClient } from "../claude/reader.js";
import { callCostMicros, costMicrosAtWorst, PRICES, type Usage } from "../claude/pricing.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { EVALUATED_MODELS, isStandIn, modelRefused, modelsFor, ownModelOf, unexpectedModel } from "../claude/models.js";
import { requestFingerprint, runningCommit, type RequestFingerprint } from "../claude/fingerprint.js";
import "../lib/codeCommit.js";
import { sha256Hex } from "../lib/terms.js";
import type { DB } from "../db/open.js";
import { redactJson, redactSecrets } from "../lib/redact.js";
import { minimiseForModel, minimiseModelBody } from "../lib/modelMinimise.js";
import { randomBytes } from "node:crypto";
import { parseOrigin, withOrigin } from "../provenance/origin.js";
import { canaryIn, canaryInText, documentOf, tripCanary } from "../policy/canary.js";
import { toolRefusal } from "../policy/principals.js";
import { halt, paused } from "../policy/rules.js";
import { aiRefused } from "../lib/aiChain.js";
import { announces } from "../engine/budget.js";
import { apiInputSchema } from "./toolSchema.js";
import { INTENT_TAG, intentCommitment, newIntentSalt } from "../evidence/intent.js";
import { forbiddenTools, separationGate } from "../agentSeparation/capabilities.js";

export interface ToolResult {
  /** What Claude reads back. */
  text: string;
  /** The check that stopped this call (a mandate cap, a policy limit, missing evidence…); absent when it went through. */
  blocked?: string;
  /** The run ends here, without asking Claude again (a plan was accepted, an escalation was filed). */
  final?: boolean;
}

export { apiInputSchema } from "./toolSchema.js";

export interface AgentTool<S extends z.ZodType> {
  name: string;
  description: string;
  input: S;
  run(input: z.infer<S>): Promise<ToolResult>;
}

export interface AgentCall {
  tool: string;
  input: unknown;
  text: string;
  blocked?: string;
}

export interface AgentRun {
  /** done: Claude finished or a final tool ended it; unavailable: no client, an API failure or a refusal; incomplete: out of turns. */
  status: "done" | "unavailable" | "incomplete";
  model: string | null;
  calls: AgentCall[];
  /** Claude's last words: its reasoning as it told it, shown as the agent's "thinking" line. */
  text: string;
  turns: number;
  costMicros: number;
  note?: string;
  /**
   * The model could not be asked or did not answer: no key, a spending cap over time reached, the time used up, an outage
   * (no connection, a time-out, a rate limit that lasts, a 5xx). Never set where the call was refused because of the
   * request itself (refusedItself: another 4xx, or too much text for what one action or run may cost), where it answered
   * and gave nothing usable, was stopped (a pause, a gate, a canary), or had already said
   * something, ended a turn unfinished or made a call that was refused before it went silent. Code's fallback for the
   * Payer or the Checker is paid alone only then (src/ap/pay.ts payAlone).
   */
  down?: true;
}

export interface AgentSpec {
  agent: Actor;
  task: string;
  model: string;
  system: string;
  prompt: string;
  tools: AgentTool<z.ZodType>[];
  maxTurns?: number;
  effort?: "low" | "medium" | "high";
  /**
   * Why the job is not done yet, or null when it is. If Claude stops while this returns a reason, it is sent back once
   * with that reason (dry-26: Haiku stopped after code refused its message, without trying the purchase). A second stop
   * ends the run as it is; the caller decides whether the run counts.
   */
  unfinished?: () => string | null;
  /** Tests set 0; the one retry after a transient API failure waits this long (default 2 s). */
  retryDelayMs?: number;
  /**
   * A hard dollar cap for this one run, in micro-USD (12 Nov, the ledger agents). Before every turn the loop adds what
   * the run has spent to the most the next turn can cost (its prompt so far, half again, plus maxTokens of output at the
   * model's list price); a turn that could cross the cap is not asked, and the run ends unavailable. Absent: no run cap
   * beyond the agent's hourly one.
   */
  runCapMicros?: number;
  /** Wall-clock limit for the whole run, in ms: each request gets the time left as its timeout, and no turn starts after it. */
  timeoutMs?: number;
  /** max_tokens per turn (default 16000). */
  maxTokens?: number;
  /**
   * The models whose answer this run may use (default: EVALUATED_MODELS, src/claude/models.ts). An answer from any other
   * model, or from a model other than spec.model (a dated alias of it passes), is not used: claude.model_unexpected, and the run ends unavailable.
   */
  evaluatedModels?: readonly string[];
  /**
   * The job this run does, as docs/evals/manifest.json names it (coder, schedule, timing, rails, decline…), when the
   * agent does more than one; else the agent's own name is its role. It runs only on a model that job's eval measured
   * (src/claude/models.ts ROLE_MODELS), unless evaluatedModels names another list.
   */
  role?: string;
  /**
   * Whether the prompt carries untrusted text (an invoice's words, a PDF, an email or webhook body): capability
   * separation (src/agentSeparation/capabilities.ts, docs/security/agent-separation.md). true: the run is quarantined,
   * it is never handed a tool that acts, and every call is checked against its role. false: the caller states the
   * prompt holds typed fields and handles only (a planner). Absent: the agent's own role decides (AGENT_ROLES), and an
   * agent with none is left to least privilege alone.
   */
  sawUntrusted?: boolean;
}

/** The audit event of a run or a call refused by capability separation. */
export const CAPABILITY_REFUSED = "agent.capability_refused";

const measuring = new AsyncLocalStorage<readonly string[]>();
/**
 * An eval that measures agents on models other than their roles' (npm run agent-evals -- --models haiku,sonnet,opus):
 * the runs it starts from here on may use any of `models` (each still current: a retired or unknown model is refused
 * all the same). Only eval scripts call this; the product's runs are held to their roles' models.
 */
export function measureModels(models: readonly string[] = EVALUATED_MODELS): void {
  measuring.enterWith(models);
}
/** The same for one call (tests): `fn` and what it starts may use any of `models`. */
export function measuringModels<T>(models: readonly string[], fn: () => T): T {
  return measuring.run(models, fn);
}

/** A failure worth one retry: rate limit, server error, timeout or a dropped connection. */
function transient(err: unknown): boolean {
  if (err instanceof Anthropic.APIError) return err.status === undefined || err.status === 429 || err.status >= 500;
  return /timeout|timed out|ECONNRESET|ENOTFOUND|socket|network/i.test((err as Error)?.message ?? "");
}

/**
 * Whether a call was refused because of the request itself: the API's 4xx (too much text, a bad request), or a call too
 * dear for its action to be sent (src/engine/budget.ts ActionBudgetSpent). The model is up then, and what it was asked
 * about decides whether it is heard: never an outage. A 408 is a time-out and a 429 a rate limit; a refusal of the key
 * or the bill (src/lib/aiChain.ts) says nothing about the request.
 */
export function refusedItself(err: unknown): boolean {
  const e = err as { status?: unknown; ofTheRequest?: unknown } | null | undefined;
  if (e?.ofTheRequest === true) return true;
  return typeof e?.status === "number" && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429 && !aiRefused(err);
}

/**
 * Cost caps per agent per hour, and for all agents of one ledger together over all time, in micro-USD; a warning row at
 * 80 %, and for all of them together at 100 % too (24 Dec 2026: at that one the agents stop for good in that ledger, and
 * nobody was told). A higher cap, or one that starts again each month, is the owner's decision.
 */
export const AGENT_HOURLY_CAP_MICROS: Record<string, number> = { sourcing: 300_000, support: 600_000, treasury: 1_500_000 };
export const RUN_CAP_MICROS = 8_000_000;
/** The most turns and the most output tokens a turn any run may ask for (the agents ask for at most 12 and 16,000). */
export const AGENT_TURNS_CEILING = 16;
export const AGENT_TOKENS_CEILING = 16_000;
/** The longest any run may take, in ms, whatever its spec says (X-591-008): no turn starts after it. */
export const AGENT_TIME_CEILING_MS = 10 * 60_000;
/** The audit event of a run the kill switch stopped. */
export const AGENT_KILLED = "agent.killed";

/**
 * The kill switch every agent run obeys (X-591-008), checked before each turn and before each tool call, so it takes
 * effect inside a run that is already going: the CFO's emergency stop (every agent), or this agent paused (by the CFO,
 * or by Sentinel Guard's hold: src/policy/guardHold.ts). Null when the run may go on.
 */
export function killSwitch(db: DB, agent: string): string | null {
  const h = halt(db);
  if (h?.by === "freeze") return "kill switch: the emergency stop is on; no agent runs until the CFO lifts it with Face ID";
  if (h) return `alarm_paused: ${h.words}`;
  if (paused(db, agent)) return `kill switch: the ${agent} agent is paused; it runs again when the CFO resumes it with Face ID`;
  return null;
}
function overCap(db: DB, agent: string, nowMs: number): string | null {
  const since = new Date(nowMs - 3_600_000).toISOString();
  const sum = (where: string, ...args: string[]) => (db.prepare(`SELECT COALESCE(SUM(json_extract(payload_json, '$.cost_usd_micros')), 0) AS s FROM audit_log WHERE event = 'agent.run' ${where}`).get(...args) as { s: number }).s;
  const hour = sum("AND actor = ? AND ts > ?", agent, since), all = sum("");
  const hourCap = AGENT_HOURLY_CAP_MICROS[agent] ?? 500_000;
  const percent = all >= RUN_CAP_MICROS ? 100 : all >= RUN_CAP_MICROS * 0.8 ? 80 : 0;
  if (percent && !db.prepare("SELECT 1 FROM audit_log WHERE event = 'agent.cost_warning' AND json_extract(payload_json, '$.cap') = 'all' AND json_extract(payload_json, '$.percent') >= ?").get(percent)) {
    audit(db, agent as Actor, "agent.cost_warning", "all agents", { agent, cap: "all", percent, spent_usd_micros: all, cap_usd_micros: RUN_CAP_MICROS, note: `${percent} % of the Claude budget of all agents together` }, new Date(nowMs));
  }
  if (hour >= hourCap) return `cost cap: the ${agent} agent spent ${(hour / 1e6).toFixed(4)} USD on Claude in the last hour (cap ${(hourCap / 1e6).toFixed(2)})`;
  if (percent === 100) return `cost cap: the agents spent ${(all / 1e6).toFixed(4)} USD on Claude in this world (cap ${(RUN_CAP_MICROS / 1e6).toFixed(2)})`;
  if (hour >= hourCap * 0.8 && !db.prepare("SELECT 1 FROM audit_log WHERE event = 'agent.cost_warning' AND actor = ? AND ts > ? AND json_extract(payload_json, '$.cap') IS NULL").get(agent, since)) {
    audit(db, agent as Actor, "agent.cost_warning", agent, { agent, spent_usd_micros: hour, cap_usd_micros: hourCap, note: "80 % of the hourly Claude budget" });
  }
  return null;
}

/** The first user turn exactly as sent to the model: redacted, then minimised (what prompt_sha256 is of). */
export const sentPromptOf = (p: string): string => minimiseForModel(redactSecrets(p));

/** A run's request as it starts: its fingerprint, and the system prompt, tools and first user turn it is made of. */
export interface ObservedRequest {
  agent: string; task: string;
  request: RequestFingerprint & { prompt_sha256: string; commit: string | null };
  system: string; tools: Anthropic.Beta.BetaTool[]; prompt: string;
}
const requestObservers = new Set<(r: ObservedRequest) => void>();
/**
 * Sees every run's request as it starts (before any call). The eval manifest (src/evals/manifest.ts) and npm run
 * replay-decision read each agent's system prompt and tools through it, from the code, offline. Returns the unsubscribe.
 */
export function observeAgentRequests(f: (r: ObservedRequest) => void): () => void {
  requestObservers.add(f);
  return () => { requestObservers.delete(f); };
}

const short = (s: string, n = 600) => (s.length > n ? `${s.slice(0, n)}…` : s);

export async function runAgent(db: DB, given: AgentSpec, client: Anthropic | null = claudeClient(), clock: () => number = Date.now): Promise<AgentRun> {
  // A model in Claude's place (src/azure/agents.ts) is asked for by its own name, and held to its own list.
  const own = ownModelOf(client), spec: AgentSpec = own ? { ...given, model: own.id, evaluatedModels: own.evaluated } : given;
  const started = clock();
  // The trace (src/dashboard/trace.ts) shows every audit row after this one that the agent's run caused.
  const fromSeq = (db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log").get() as { n: number }).n;
  // D24: every money movement a tool call starts records this run, the model and the request that asked for the tool.
  const runId = `run-${spec.agent}-${fromSeq}-${randomBytes(3).toString("hex")}`;
  const calls: AgentCall[] = [];
  const tokens = { input: 0, output: 0, cache_read: 0, cache_write: 0 };
  const claudeMs: number[] = [];
  const claudeCalls: { request_id: string | null; model: string; tokens: Usage; ms: number; cost_usd_micros: number; retried?: boolean }[] = [];
  let turns = 0, costMicros = 0, model: string | null = null, text = "";
  // The prompt carries ledger text (a refusal reason, another agent's message): redacted like everything else.
  // Minimised here, once (review: the hash and the stored replay prompt are of what is sent, not of what came in).
  const prompt = sentPromptOf(spec.prompt);
  // 4 Dec 2026 (AI-threat hardening, OWASP LLM10): a ceiling no spec can lift, whatever a caller sets.
  const maxTurns = Math.min(spec.maxTurns ?? 8, AGENT_TURNS_CEILING);
  const maxTokens = Math.min(spec.maxTokens ?? 16000, AGENT_TOKENS_CEILING);
  const effort = spec.effort ?? "medium";
  // 10 Dec (X-591-008): a wall-clock ceiling no spec can lift, like the turns' and tokens'.
  const timeoutMs = Math.min(spec.timeoutMs ?? AGENT_TIME_CEILING_MS, AGENT_TIME_CEILING_MS);
  // The tools as sent; a schema the API's form cannot take is the loop's own error once a client is there, as before.
  let tools: Anthropic.Beta.BetaTool[] | null = null;
  try {
    tools = spec.tools.map((t) => ({ name: t.name, description: t.description, strict: true, input_schema: apiInputSchema(t.input) as Anthropic.Beta.BetaTool.InputSchema }));
  } catch { /* left null: the run's row then carries no request hashes, and the loop meets the same error below */ }
  // What the request was made of (v1.7.0, EU AI Act Art. 12): the hashes docs/evals/manifest.json holds for the request
  // the agent's eval measured, the commit, and the first user turn as sent, so npm run replay-decision <run_id> can
  // rebuild the exact first request offline. The audit log masks a full account number in the stored prompt
  // (src/audit/log.ts); prompt_sha256 is of the prompt as sent. The prompt itself (replay_prompt) is sealed beside the
  // chain like `said` (2 Dec, should-fix 5: the support agent's names the customer), erasable; its hash stays on it.
  // The intent commitment (src/evidence/intent.ts): SHA-256("purser/intent/v1" || a fresh salt || the prompt as sent),
  // on the chain in the run's row; the salt is sealed beside it like the prompt, so only the company can open it, and a
  // dispute evidence pack carries the commitment alone until its owner reveals it (src/evidence/disputePack.ts).
  const intentSalt = newIntentSalt();
  const intent = { scheme: INTENT_TAG, commitment: intentCommitment(intentSalt, prompt) };
  const request = tools ? { ...requestFingerprint({ model: spec.model, effort, maxTurns, maxTokens, system: spec.system, tools }), prompt_sha256: sha256Hex(prompt), commit: runningCommit() } : null;
  if (request && tools) for (const o of requestObservers) o({ agent: String(spec.agent), task: spec.task, request, system: spec.system, tools, prompt });
  const finish = (status: AgentRun["status"], note?: string, down = false): AgentRun => {
    const run: AgentRun = { status, model, calls, text: redactSecrets(text), turns, costMicros, ...(note ? { note: redactSecrets(note) } : {}), ...(down ? { down: true as const } : {}) };
    // The model's own words and the prompt are sealed beside the chain, erasable (docs/privacy/crypto-shredding.md); the
    // rest is on it.
    audit(db, spec.agent, "agent.run", spec.task, {
      agent: spec.agent, ...(spec.role ? { role: spec.role } : {}), model: model ?? spec.model, status, turns, tools: calls.map((c) => c.tool),
      blocked: calls.filter((c) => c.blocked).map((c) => `${c.tool}: ${c.blocked}`),
      said: short(run.text, 1200), cost_usd_micros: costMicros, latency_ms: clock() - started, ...(note ? { note: run.note! } : {}), ...(down ? { down: true } : {}),
      from_seq: fromSeq, run_id: runId, tokens, claude_ms: claudeMs, claude_calls: claudeCalls as never, request_ids: claudeCalls.map((c) => c.request_id),
      request: request as never, replay_prompt: prompt, intent, intent_salt: intentSalt,
    }, undefined, { offChain: ["said", "replay_prompt", "intent_salt"] });
    return run;
  };
  if (!client) return finish("unavailable", "no KIT11_ANTHROPIC_API_KEY", true);
  // 4 Dec 2026 (AI-threat hardening, OWASP LLM03): a model that is retired, unknown or off the run's list is never asked,
  // so never billed and never given the tools; the check after each answer (unexpectedModel, below) stays. A stand-in
  // script built in code (markStandIn) is not a model: it is held to neither.
  // The models this run may use: its own list (a benchmark's, a test's stand-in), else an eval's that is measuring
  // models (measuringModels), else those its role's eval measured (src/claude/models.ts ROLE_MODELS, by spec.role,
  // else by the agent).
  const allowedModels = spec.evaluatedModels ?? measuring.getStore() ?? modelsFor(spec.role ?? String(spec.agent));
  const refusedModel = isStandIn(client) ? null : modelRefused(spec.model, allowedModels);
  if (refusedModel) {
    audit(db, spec.agent, "claude.model_unexpected", spec.task, { agent: spec.agent, path: "agent", asked: spec.model.slice(0, 80), served: "none: refused before the call", request_id: null, run_id: runId, reason: refusedModel, cost_usd_micros: 0 });
    return finish("unavailable", `model refused before the call: ${refusedModel}`);
  }

  // Capability separation: a model that has read untrusted text is never handed a tool that acts. Checked before the
  // model is asked anything, so it never even sees such a tool; the call-by-call check below stays as a second line.
  const gate = separationGate({ agent: String(spec.agent), ...(spec.role ? { job: spec.role } : {}), ...(spec.sawUntrusted === undefined ? {} : { sawUntrusted: spec.sawUntrusted }), tools: spec.tools.map((t) => t.name) });
  const sepRole = gate.role;
  if (gate.start) {
    audit(db, spec.agent, CAPABILITY_REFUSED, spec.task, { agent: spec.agent, role: sepRole, stage: "start", tools: forbiddenTools(sepRole, spec.tools.map((t) => t.name)).map((t) => t.slice(0, 80)), run_id: runId });
    return finish("unavailable", gate.start);
  }

  const byName = new Map(spec.tools.map((t) => [t.name, t]));
  if (!tools) tools = spec.tools.map((t) => ({ name: t.name, description: t.description, strict: true, input_schema: apiInputSchema(t.input) as Anthropic.Beta.BetaTool.InputSchema }));
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
  let nudged = false, cut = false;
  // The model did not answer. Words, an answer cut off, a turn ended unfinished or a refused call before the silence are an answer.
  const down = (why: string): AgentRun => finish("unavailable", why, !nudged && !cut && !text && !calls.some((c) => c.blocked));

  const killed = (stage: string): AgentRun | null => {
    const why = killSwitch(db, String(spec.agent));
    if (!why) return null;
    audit(db, spec.agent, AGENT_KILLED, spec.task, { agent: spec.agent, stage, turns, run_id: runId });
    return finish("unavailable", why);
  };
  while (turns < maxTurns) {
    // The kill switch, before every turn: a stopped or paused agent asks the model nothing more.
    const stop = killed("turn");
    if (stop) return stop;
    turns++;
    // Cost cap (D19): an agent over its hourly or the run's budget makes no call; the caller's fallback decides, labelled.
    const cap = overCap(db, String(spec.agent), clock());
    if (cap) return down(cap);
    if (spec.runCapMicros !== undefined) {
      // The most the next turn can cost (review of 12 Nov): every byte of what is sent as a token (a token is never less
      // than one byte) plus the API's own tool instructions, at the dearest input rate (a cache write), and a full answer.
      // No server-side fallback is asked for (v1.7.0), but a model other than the one asked for may still answer one
      // turn before code refuses it (claude.model_unexpected), billed at its own price: so, for Sonnet and Opus, at the
      // dearest model's price.
      const bytes = Buffer.byteLength(JSON.stringify([spec.system, tools, messages]), "utf8") + 2000;
      const models = spec.model.startsWith("claude-haiku") ? [spec.model] : [spec.model, ...Object.keys(PRICES)];
      const ceiling = own ? own.worst(maxTokens, 3 * bytes) : Math.max(...models.map((m) => callCostMicros(m, { input: 0, output: maxTokens, cache_read: 0, cache_write: bytes }) ?? Number.POSITIVE_INFINITY));
      if (costMicros + ceiling > spec.runCapMicros) return finish("unavailable", `run cap: ${(costMicros / 1e6).toFixed(4)} USD spent, the next turn could cost up to ${(ceiling / 1e6).toFixed(4)}, over this run's cap of ${(spec.runCapMicros / 1e6).toFixed(4)}`);
    }
    const timeLeft = () => timeoutMs - (clock() - started);
    if (timeLeft() <= 0) return down(`timeout: the run's ${timeoutMs} ms are used up`);
    let res!: Anthropic.Beta.BetaMessage;
    const asked = clock();
    let retried = false;
    let body: Anthropic.Beta.MessageCreateParamsNonStreaming;
    try {
      body = minimiseModelBody({
        model: spec.model,
        max_tokens: maxTokens,
        system: [{ type: "text", text: spec.system, cache_control: { type: "ephemeral" } }],
        tools,
        messages,
        output_config: { effort: spec.effort ?? "medium" },
        // No server-side fallback (v1.7.0, AI-governance review): a refusal ends the run and code's labelled fallback
        // decides, so no model Purser has not evaluated answers on a decision path.
        // No personal data or account number beyond the agent's need (X-591-019, src/lib/modelMinimise.ts): a planner gets
        // handles already; the readers' invoice text keeps an account's last four only.
      }) as Anthropic.Beta.MessageCreateParamsNonStreaming;
    } catch (err) { return finish("unavailable", `the request could not be made: ${short((err as Error).message, 200)}`); }
    // Said just before it is sent, as the reader does: which agent asks which model, and nothing of what is asked.
    if (announces(client, body)) audit(db, spec.agent, "claude.asking", spec.task, { agent: spec.agent, ...(spec.role ? { role: spec.role } : {}), model: spec.model, turn: turns });
    // One retry with backoff on a transient failure (429, 5xx, timeout, connection); then the labelled fallback.
    for (let attempt = 0; ; attempt++) {
      // The time left is read again for the retry, so a retried request never runs past the run's limit.
      const left = timeLeft();
      if (left <= 0) return down(`timeout: the run's ${timeoutMs} ms are used up`);
      try {
        res = await (client.withOptions ? client.withOptions({ maxRetries: 0, timeout: left }) : client).beta.messages.create(body);
        break;
      } catch (err) {
        if (attempt === 0 && transient(err)) {
          retried = true;
          await new Promise((r) => setTimeout(r, spec.retryDelayMs ?? 2000));
          continue;
        }
        const message = err instanceof Anthropic.APIError ? `API ${err.status ?? ""} ${err.name}` : (err as Error).message;
        return (refusedItself(err) ? finish.bind(null, "unavailable") : down)(`call failed${retried ? " after one retry" : ""}: ${short(message, 200)}`);
      }
    }
    claudeMs.push(clock() - asked);
    model = res.model;
    const u = res.usage;
    const usage: Usage = { input: u.input_tokens, output: u.output_tokens, cache_read: u.cache_read_input_tokens ?? 0, cache_write: u.cache_creation_input_tokens ?? 0 };
    tokens.input += usage.input; tokens.output += usage.output; tokens.cache_read += usage.cache_read; tokens.cache_write += usage.cache_write;
    // A model without a known price is priced at the dearest one, never at 0 (src/claude/pricing.ts costMicrosAtWorst).
    const callCost = own ? own.cost(usage) : costMicrosAtWorst(res.model, usage);
    costMicros += callCost;
    // Proof per call (D19): the API's request id, tokens, cache hits, latency and cost, in the run's audit row.
    const requestId = (res as { _request_id?: string | null })._request_id ?? null;
    claudeCalls.push({ request_id: requestId, model: res.model, tokens: usage, ms: clock() - asked, cost_usd_micros: callCost, ...(retried ? { retried: true } : {}) });
    // The model that answered must be the evaluated model asked for: any other answer is not used (no tool runs on it).
    // A stand-in script built in code (markStandIn) answers under its own label, never a model's: not held to the list.
    const unexpected = isStandIn(client) ? null : unexpectedModel(spec.model, res.model, allowedModels);
    if (unexpected) {
      audit(db, spec.agent, "claude.model_unexpected", spec.task, { agent: spec.agent, path: "agent", asked: spec.model, served: res.model, request_id: requestId, run_id: runId, reason: unexpected, cost_usd_micros: callCost });
      return finish("unavailable", `model unexpected: ${unexpected}`);
    }
    if (res.stop_reason === "refusal") {
      const cat = (res.stop_details as { category?: string } | null | undefined)?.category ?? "no category";
      return finish("unavailable", `refused (${cat})`);
    }
    const said = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n").trim();
    if (said) text = said;
    const uses = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    // The canary tripwire (src/policy/canary.ts): an answer that carries a canary account, in a tool's input or in the
    // agent's own words, has followed a planted document. No tool runs on it, the run stops here (the caller's fallback
    // decides, and what came from that document is held: src/ap/inbox.ts, createProposal), and the trip is recorded.
    const canary = canaryIn(uses.map((u) => ({ tool: u.name, input: u.input }))) ?? canaryInText(said);
    if (canary) {
      const tool = uses.find((u) => canaryIn(u.input))?.name;
      const words = tripCanary(db, { agent: String(spec.agent), where: tool ? `agent_tool:${tool}` : "agent_text", documentSha256: documentOf(db, spec.task), hit: canary, subject: spec.task });
      return finish("unavailable", words);
    }
    if (res.stop_reason !== "tool_use" || uses.length === 0) {
      if (res.stop_reason === "max_tokens") {
        // 24 Dec 2026: asked once more, within the same turns, caps and budget. Nothing of the cut-off answer is kept or
        // run (a tool call in it may be half of one); a second one ends the run and code's fallback decides.
        if (cut) return finish("incomplete", "the answer was cut off twice");
        cut = true;
        text = "";
        audit(db, spec.agent, "agent.cut_off", spec.task, { agent: spec.agent, model: res.model, max_tokens: maxTokens });
        messages.push({ role: "user", content: "Your last answer was cut off before it was complete. Answer again, shorter." });
        continue;
      }
      const reason = spec.unfinished?.() ?? null;
      if (reason && !nudged) {
        nudged = true;
        audit(db, spec.agent, "agent.nudged", spec.task, { agent: spec.agent, model: res.model, reason });
        messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
        messages.push({ role: "user", content: `Not finished: ${reason}` });
        continue;
      }
      return finish("done");
    }
    messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });

    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    let final = false;
    for (const use of uses) {
      // The kill switch again before each tool: one pulled while the model answered stops this call and the rest.
      const stop = killed("tool");
      if (stop) return stop;
      const tool = byName.get(use.name);
      let out: ToolResult;
      let error = false;
      const toolStarted = clock();
      // Least privilege (src/policy/principals.ts AGENT_TOOLS): a tool not on the agent's list never runs, even when code
      // handed it over; the refusal is audited (principal.tool_refused).
      const denied = tool ? toolRefusal(db, spec.agent, use.name, { via: "agent loop", task: spec.task }) : null;
      // Capability separation, call by call: the role the run has, the tool's class, and (for a quarantined run) no input to a lookup.
      const sep = tool && !denied ? gate.call(use.name, use.input) : null;
      if (sep) audit(db, spec.agent, CAPABILITY_REFUSED, spec.task, { agent: spec.agent, role: sepRole, stage: "call", tool: use.name.slice(0, 80), run_id: runId });
      if (!tool) {
        out = { text: `There is no tool called ${use.name}.`, blocked: "unknown tool" };
        error = true;
      } else if (denied) {
        out = { text: `${denied}; nothing was done`, blocked: "least privilege" };
        error = true;
      } else if (sep) {
        out = { text: `${sep}; nothing was done`, blocked: "capability separation" };
        error = true;
      } else {
        const fits = tool.input.safeParse(use.input);
        if (!fits.success) {
          out = { text: `The input does not fit ${use.name}'s schema (${fits.error.issues[0]?.path.join(".") || "root"}: ${fits.error.issues[0]?.message ?? "invalid"}). Nothing was done.`, blocked: "schema" };
          error = true;
        } else {
          try {
            // D24: what the tool moves records this run; an origin that does not validate is left out (counted as missing).
            const origin = parseOrigin(JSON.stringify({ actor: "agent", agent: spec.agent, model: res.model || spec.model, request_id: requestId, run_id: runId }));
            out = origin ? await withOrigin(origin, () => tool.run(fits.data)) : await tool.run(fits.data);
          } catch (e) {
            out = { text: `The tool stopped: ${(e as Error).message}. Nothing more was done.`, blocked: "error" };
            error = true;
          }
        }
      }
      const call: AgentCall = { tool: use.name, input: redactJson(use.input as never), text: redactSecrets(out.text), ...(out.blocked ? { blocked: out.blocked } : {}) };
      calls.push(call);
      audit(db, spec.agent, "agent.tool", spec.task, {
        agent: spec.agent, ...(spec.role ? { role: spec.role } : {}), model: res.model, request_id: requestId, tool: use.name, input: call.input as never, result: short(call.text), ...(out.blocked ? { blocked_by: out.blocked } : {}),
        ms: clock() - toolStarted, turn: turns,
      });
      // What goes back to Claude is redacted too: no tool result may carry a credential to the model.
      results.push({ type: "tool_result", tool_use_id: use.id, content: call.text, ...(error ? { is_error: true } : {}) });
      if (out.final) final = true;
    }
    if (final) return finish("done");
    messages.push({ role: "user", content: results });
  }
  return finish("incomplete", `no answer within ${maxTurns} turns`);
}

export { agentsOn } from "../config/agents.js";
