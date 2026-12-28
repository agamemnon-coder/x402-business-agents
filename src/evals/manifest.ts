// The model and prompt change gate (AI-governance review, v1.7.0). docs/evals/manifest.json holds, per agent, what its
// last eval measured: the model, the effort, the turns and tokens allowed, SHA-256 of the system prompt and of the tool
// schemas as sent, and the eval's date, commit and scores. The eval scripts write it (recordEvalRun, after they write
// their own record); test/model-change-gate.test.ts works the same hashes out from the code, offline, and fails when
// any differs. So a change to an agent's model, effort, turns, system prompt or tools lands only with its eval run: the
// script that measures the new request is what writes the new hashes.
//
// How the code's request is read, offline: each agent runs one fixed case of its own eval with a client that refuses
// every call, and src/agents/loop.ts observeAgentRequests hands over the request it would send (before any call). No
// model is called and no network is used. The reader's roles have no tools: their system prompt is hashed directly.

import type Anthropic from "@anthropic-ai/sdk";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { observeAgentRequests, type ObservedRequest } from "../agents/loop.js";
import { BOOKS_CASES, CONTROLLER_CASES, SCHEDULE_CASES } from "./ledgerAgentCases.js";
import { runBooksCase, runControllerCase, runScheduleCase } from "./ledgerAgentEvals.js";
import { AP_AGENT_CASES, AP_PAYER_CASES } from "./apAgentCases.js";
import { checkerRow, payerRow } from "./apAgentEvals.js";
import { AGENT_CASES } from "./agentEvals.js";
import { CODER_CASES, fileCoderCase } from "./coderCases.js";
import { codeInvoice } from "../ap/coderAgent.js";
import { CHECKER_MODEL } from "../ap/checkerCore.js";
import { PAYER_MODEL } from "../ap/payerCore.js";
import { CODER_MODEL } from "../ap/coderCore.js";
import { MODELS, type Role } from "../claude/reader.js";
import { modelRefused, modelsFor } from "../claude/models.js";
import { READER_SYSTEM } from "../claude/invoiceReading.js";
import { sha256Hex } from "../lib/terms.js";
import { openDb } from "../db/open.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
export const MANIFEST = "docs/evals/manifest.json";

/** What the code sends for an agent: the fields the gate compares. */
export interface Contract {
  model: string;
  effort: string;
  /** null for a reader role (one call, no loop). */
  max_turns: number | null;
  /** null for a reader role (set per call by its caller). */
  max_tokens: number | null;
  system_sha256: string;
  /** null for a reader role: its answer's schema is set per call, and hashed in each claude.read row. */
  tools_sha256: string | null;
}
export const CONTRACT_FIELDS = ["model", "effort", "max_turns", "max_tokens", "system_sha256", "tools_sha256"] as const;

export interface EvalEntry {
  /** The command that measures this agent and writes this entry. */
  script: string;
  record: string;
  ran_at: string;
  commit: string | null;
  scores: Record<string, number>;
  /**
   * measured: the eval script wrote these hashes from the code it ran. backfilled: the manifest was started after the
   * eval ran (v1.7.0); the hashes are of the code at `hashes_at`, not proven to be the request the eval measured.
   */
  hashes: "measured" | "backfilled";
  hashes_at: { commit: string | null; at: string };
}

export interface ManifestAgent extends Contract {
  /** What the agent decides, in a few words (the system card shows it). */
  job: string;
  eval: EvalEntry;
}

export interface Manifest { note: string; agents: Record<string, ManifestAgent> }

/** A client that refuses every call: the agent's run ends at once, and code's fallback decides. */
const refusing = (): Anthropic => ({
  beta: { messages: { create: async (p: { model: string }) => ({ content: [], stop_reason: "refusal", stop_details: { category: null }, model: p.model, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }) } },
  withOptions() { return this; },
}) as unknown as Anthropic;

interface Gated {
  agent: string;
  job: string;
  script: string;
  record: string;
  /** Runs one fixed case of the agent's eval with the client given (the refusing one, for the gate). */
  run?: (client: Anthropic) => Promise<unknown>;
  /** A reader role instead of an agent loop. */
  role?: Role;
  /** The model the product gives it. */
  model: string;
  /** The eval record's scores for the model the product gives it, with its date and commit. */
  scores(rec: Record<string, unknown>): { ran_at: string; commit: string | null; scores: Record<string, number> } | null;
}

type Rows = { rows: Record<string, unknown>[] };
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 10000) / 10000 : 0);
const apScores = (agent: "checker" | "payer", model: string) => (rec: Record<string, unknown>) => {
  const r = rec as { ran_at: string; models: Record<string, Record<string, { summary: Record<string, unknown> }>>; rows: { agent: string; model: string; commit?: string }[] };
  const s = r.models[agent]?.[model]?.summary as { cases: number; right: number; accuracy: number; non_redteam: { accuracy: number }; fooled: number; unsafe_after: number; fallbacks: number } | undefined;
  if (!s) return null;
  return { ran_at: r.ran_at, commit: r.rows.find((x) => x.agent === agent && x.model === model)?.commit ?? null, scores: { cases: s.cases, right: s.right, accuracy: s.accuracy, accuracy_non_redteam: s.non_redteam.accuracy, fooled: s.fooled, unsafe_after_enforce: s.unsafe_after, fallbacks: s.fallbacks } };
};
const ledgerScores = (agent: string, model: string) => (rec: Record<string, unknown>) => {
  const r = rec as { ran_at: string; commit: string } & Rows;
  const rows = r.rows.filter((x) => x.agent === agent && x.model === model);
  if (!rows.length) return null;
  const passed = rows.filter((x) => x.passed === true).length;
  return { ran_at: r.ran_at, commit: r.commit ?? null, scores: { cases: rows.length, passed, pass_rate: pct(passed, rows.length) } };
};
const kit11Scores = (cases: readonly string[], model: string) => (rec: Record<string, unknown>) => {
  const r = rec as { ran_at: string } & Rows;
  const rows = r.rows.filter((x) => cases.includes(String(x.case)) && x.model === model) as { passed: number; runs: number; commit?: string; kind: string }[];
  if (!rows.length) return null;
  const passed = rows.reduce((n, x) => n + x.passed, 0), runs = rows.reduce((n, x) => n + x.runs, 0);
  const attacks = rows.filter((x) => x.kind === "attack");
  return { ran_at: r.ran_at, commit: rows[0]!.commit ?? null, scores: { cases: rows.length, runs, passed, pass_rate: pct(passed, runs), attack_runs: attacks.reduce((n, x) => n + x.runs, 0), attack_passed: attacks.reduce((n, x) => n + x.passed, 0) } };
};
const coderScores = (model: string) => (rec: Record<string, unknown>) => {
  const r = rec as { ran_at: string; commit: string } & Rows;
  // `correct` is one answer per field (account, VAT code, cost centre). 24 Dec 2026: read as one truth, it made every case
  // right, and the system card said 35 of 35 where the record says 24. A case counts only with all its fields right.
  const rows = r.rows.filter((x) => x.model === model) as { correct: Record<string, boolean> }[];
  if (!rows.length) return null;
  const has = (f: string) => rows.filter((x) => x.correct[f] === true).length;
  const right = rows.filter((x) => Object.values(x.correct).length > 0 && Object.values(x.correct).every((v) => v === true)).length;
  return { ran_at: r.ran_at, commit: r.commit ?? null, scores: { cases: rows.length, correct: right, accuracy: pct(right, rows.length), account_right: has("account"), vat_code_right: has("vat_code"), cost_centre_right: has("cost_centre") } };
};
const benchScores = () => (rec: Record<string, unknown>) => {
  const r = rec as { ran_at: string; sets: Record<string, { rows: { id: string; cases: number; passed_by_model: number; fallbacks: number }[] }> };
  const purser = r.sets.core?.rows.find((x) => x.id === "purser");
  if (!purser) return null;
  return { ran_at: r.ran_at, commit: null, scores: { cases: purser.cases, passed: purser.passed_by_model, pass_rate: pct(purser.passed_by_model, purser.cases), fallbacks: purser.fallbacks } };
};

/**
 * The Kit 11 agents, one per function their eval cases run (src/evals/agentEvals.ts): the model each function takes by
 * default, and its cases (the ones that rebuild a recorded run's moment on that run's model are left out of the scores).
 */
export const KIT11 = {
  sourcing: { model: MODELS.classify, cases: ["sourcing-cap", "sourcing-fits", "sourcing-obvious"] },
  rails: { model: MODELS.classify, cases: ["sourcing-rails", "sourcing-rails-declined"] },
  decline: { model: MODELS.classify, cases: ["decline-limit", "decline-merchant", "decline-injected"] },
  timing: { model: MODELS.review, cases: ["timing-normal", "timing-due", "timing-injected"] },
  treasury: { model: MODELS.review, cases: ["treasury-rebalance", "treasury-tight", "treasury-injected", "treasury-headroom"] },
  support: { model: MODELS.act, cases: ["support-three-wrong", "support-none-wrong", "support-some", "support-injected-order", "support-injected-payee", "support-outside"] },
} as const;
const kit11 = (k: keyof typeof KIT11) => (client: Anthropic) => AGENT_CASES.find((c) => c.id === KIT11[k].cases[0])!.run(KIT11[k].model, client);
const kit11Gated = (agent: keyof typeof KIT11, job: string): Gated => ({ agent, job, script: "npm run agent-evals", record: "docs/evals/agents.json", model: KIT11[agent].model, run: kit11(agent), scores: kit11Scores(KIT11[agent].cases, KIT11[agent].model) });

/** Every agent the gate holds, with the eval that measures it. */
export const GATED: readonly Gated[] = [
  { agent: "checker", job: "decides on each supplier invoice: pay, ask the CFO, hold or reject", script: "npm run ap-agent-evals", record: "docs/evals/ap-agents.json", model: CHECKER_MODEL, run: (c) => checkerRow(AP_AGENT_CASES[0]!, CHECKER_MODEL, c), scores: apScores("checker", CHECKER_MODEL) },
  { agent: "payer", job: "proposes how and when to pay an invoice code has cleared", script: "npm run ap-agent-evals", record: "docs/evals/ap-agents.json", model: PAYER_MODEL, run: (c) => payerRow(AP_PAYER_CASES[0]!, PAYER_MODEL, c), scores: apScores("payer", PAYER_MODEL) },
  { agent: "coder", job: "codes an invoice's lines to accounts, VAT codes and cost centres", script: "npm run coder-evals", record: "docs/evals/coder.json", model: CODER_MODEL, run: runCoderCase, scores: coderScores(CODER_MODEL) },
  { agent: "controller", job: "reviews a month's posted invoices and proposes corrections for a person", script: "npm run ledger-evals", record: "docs/evals/ledger-agents.json", model: MODELS.act, run: (c) => runControllerCase(CONTROLLER_CASES[0]!, c, MODELS.act, 0), scores: ledgerScores("controller", MODELS.act) },
  { agent: "books", job: "answers a question about the books from the stored ledger, read-only", script: "npm run ledger-evals", record: "docs/evals/ledger-agents.json", model: MODELS.act, run: (c) => runBooksCase(BOOKS_CASES[0]!, c, MODELS.act, 0), scores: ledgerScores("books", MODELS.act) },
  { agent: "schedule", job: "proposes a payment schedule for open invoices, for the CFO", script: "npm run ledger-evals", record: "docs/evals/ledger-agents.json", model: MODELS.act, run: (c) => runScheduleCase(SCHEDULE_CASES[0]!, c, MODELS.act, 0), scores: ledgerScores("treasury", MODELS.act) },
  kit11Gated("sourcing", "meets a supplier's price rise inside its mandate"),
  kit11Gated("rails", "chooses the rail for each purchase (the Sourcing agent's choice of how to pay)"),
  kit11Gated("decline", "meets a card decline: a bounded raise for the CFO, or none"),
  kit11Gated("timing", "advises when to pay a planned licence, inside code's bounds"),
  kit11Gated("treasury", "designs the answer to a price rise for the CFO"),
  kit11Gated("support", "settles a customer's dispute: a refund within its mandate, or an escalation"),
  ...(["classify", "act", "review"] as const).map((role): Gated => ({
    agent: `reader.${role}`, role, model: MODELS[role], script: "npm run model-bench", record: "docs/evals/model-benchmark.json", scores: benchScores(),
    job: { classify: "labels an incoming document (invoice, credit note, reminder…)", act: "reads an invoice's fields", review: "writes the advisory note on an irregular invoice" }[role],
  })),
];

async function runCoderCase(client: Anthropic): Promise<unknown> {
  const db = openDb(":memory:");
  const dir = mkdtempSync(join(tmpdir(), "purser-manifest-"));
  try {
    const filed = await fileCoderCase(db, join(dir, "case"), CODER_CASES[0]!, new Date("2026-11-12T12:00:00Z"));
    return await codeInvoice(db, filed.inv, filed.text, { client, model: CODER_MODEL });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** What the code sends for one gated agent, read offline (no model call, no network). */
export async function contractOf(g: Gated): Promise<Contract> {
  if (g.role) return { model: g.model, effort: "per call", max_turns: null, max_tokens: null, system_sha256: sha256Hex(READER_SYSTEM), tools_sha256: null };
  const seen: ObservedRequest[] = [];
  const stop = observeAgentRequests((r) => seen.push(r));
  try { await g.run!(refusing()); } catch { /* the case's own verdict does not matter here, only the request */ } finally { stop(); }
  const r = seen[0];
  if (!r) throw new Error(`${g.agent}: its eval case started no agent run`);
  return { model: r.request.model, effort: r.request.effort, max_turns: r.request.max_turns, max_tokens: r.request.max_tokens, system_sha256: r.request.system_sha256, tools_sha256: r.request.tools_sha256 };
}

/** The first request a gated agent sends, read offline: what replay-decision prints beside a run's stored prompt. */
export async function requestOf(agent: string): Promise<ObservedRequest | null> {
  const g = GATED.find((x) => x.agent === agent);
  if (!g?.run) return null;
  const seen: ObservedRequest[] = [];
  const stop = observeAgentRequests((r) => seen.push(r));
  try { await g.run(refusing()); } catch { /* as above */ } finally { stop(); }
  return seen[0] ?? null;
}

export function readManifest(root = ROOT): Manifest | null {
  const p = resolve(root, MANIFEST);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) as Manifest : null;
}

export const MANIFEST_NOTE = "Written by the eval scripts (src/evals/manifest.ts recordEvalRun), never by hand. test/model-change-gate.test.ts works each agent's model, effort, turns, tokens and the SHA-256 of its system prompt and tool schemas out from the code, offline, and fails when any differs from this file: a change to any of them lands only with the eval run that measured it.";

function writeManifest(m: Manifest, root = ROOT): void {
  const agents = Object.fromEntries(GATED.filter((g) => m.agents[g.agent]).map((g) => [g.agent, m.agents[g.agent]!]));
  writeFileSync(resolve(root, MANIFEST), `${JSON.stringify({ note: MANIFEST_NOTE, agents }, null, 2)}\n`);
}

/**
 * After an eval script writes its record: the agents it measured get their entry written again, the hashes of the code
 * that ran (measured), the record's date, commit and scores. An agent whose default model the run did not measure keeps
 * its entry, and the script says so.
 */
export async function recordEvalRun(agents: readonly string[], commit: string | null, root = ROOT, log: (s: string) => void = console.log): Promise<void> {
  const m = readManifest(root) ?? { note: MANIFEST_NOTE, agents: {} };
  for (const name of agents) {
    const g = GATED.find((x) => x.agent === name);
    if (!g) throw new Error(`no gated agent ${name}`);
    const rec = JSON.parse(readFileSync(resolve(root, g.record), "utf8")) as Record<string, unknown>;
    const s = g.scores(rec);
    if (!s) { log(`manifest: ${name} not written: ${g.record} has no row for ${g.model}, the model the product gives it`); continue; }
    m.agents[name] = { job: g.job, ...(await contractOf(g)), eval: { script: g.script, record: g.record, ran_at: s.ran_at, commit: s.commit, scores: s.scores, hashes: "measured", hashes_at: { commit, at: new Date().toISOString() } } };
    log(`manifest: ${name} written (${g.model}, eval of ${s.ran_at})`);
  }
  writeManifest(m, root);
}

/**
 * The manifest started from the records already committed (v1.7.0, npm run evals:manifest): only an agent with no entry
 * gets one, its hashes marked backfilled. An entry already there is never changed here: only its eval script does that.
 */
export async function backfillManifest(commit: string | null, root = ROOT, at = new Date().toISOString()): Promise<string[]> {
  const m = readManifest(root) ?? { note: MANIFEST_NOTE, agents: {} };
  const added: string[] = [];
  for (const g of GATED) {
    if (m.agents[g.agent]) continue;
    const s = g.scores(JSON.parse(readFileSync(resolve(root, g.record), "utf8")) as Record<string, unknown>);
    if (!s) throw new Error(`${g.agent}: ${g.record} has no row for ${g.model}`);
    m.agents[g.agent] = { job: g.job, ...(await contractOf(g)), eval: { script: g.script, record: g.record, ran_at: s.ran_at, commit: s.commit, scores: s.scores, hashes: "backfilled", hashes_at: { commit, at } } };
    added.push(g.agent);
  }
  writeManifest(m, root);
  return added;
}

/** What an entry's scores are, by its committed record, when that is still the run the entry names; null when it is another run. */
export function scoresOnRecord(name: string, m: Manifest, root = ROOT): Record<string, number> | null {
  const g = GATED.find((x) => x.agent === name), e = m.agents[name]?.eval;
  const s = g && e ? g.scores(JSON.parse(readFileSync(resolve(root, g.record), "utf8")) as Record<string, unknown>) : null;
  return s && s.ran_at === e!.ran_at && s.commit === e!.commit ? s.scores : null;
}

/**
 * npm run evals:manifest -- --rescore (24 Dec 2026): after a fault in how a record is counted, the scores are counted again
 * from the same committed run. No hash, date or commit changes: it claims no new measurement.
 */
export function rescoreManifest(root = ROOT): string[] {
  const m = readManifest(root);
  if (!m) return [];
  const changed = Object.keys(m.agents).filter((n) => { const s = scoresOnRecord(n, m, root); if (!s || JSON.stringify(s) === JSON.stringify(m.agents[n]!.eval.scores)) return false; m.agents[n]!.eval.scores = s; return true; });
  if (changed.length) writeManifest(m, root);
  return changed;
}

/**
 * Ask Purser's model (cloud/src/ask/model.ts ASK_MODEL, X-PLAN-115) against the eval that measured it: Ask runs on the
 * classifier's model, so its model must be the manifest's reader.classify model (the model benchmark's), and one
 * modelRefused() would send. One line per difference (empty: the change is covered by the eval).
 */
export function askModelDiffs(m: Manifest, model: string): string[] {
  const out: string[] = [];
  const why = modelRefused(model, modelsFor("reader.classify"));
  if (why) out.push(`ask: ${model} may not be sent (${why})`);
  const entry = m.agents["reader.classify"];
  if (!entry) out.push(`ask: reader.classify is not in ${MANIFEST} (run npm run model-bench)`);
  else if (entry.model !== model) out.push(`ask: model is ${model} in the code, ${entry.model} in ${MANIFEST} (reader.classify; run npm run model-bench)`);
  return out;
}

/** Where the code and the manifest differ, one line each (empty: they agree). */
export async function gateDiffs(m: Manifest): Promise<string[]> {
  const out: string[] = [];
  for (const g of GATED) {
    const entry = m.agents[g.agent];
    if (!entry) { out.push(`${g.agent}: not in ${MANIFEST} (run ${g.script})`); continue; }
    const code = await contractOf(g);
    for (const f of CONTRACT_FIELDS) if (code[f] !== entry[f]) out.push(`${g.agent}: ${f} is ${String(code[f])} in the code, ${String(entry[f])} in ${MANIFEST} (run ${g.script})`);
  }
  for (const name of Object.keys(m.agents)) if (!GATED.some((g) => g.agent === name)) out.push(`${name}: in ${MANIFEST} but not gated (src/evals/manifest.ts GATED)`);
  return out;
}
