// The red team's corpus, layer 1 of the learning loop (1 Dec; docs/redteam/learning-loop.md): every attack a model
// invented in a night run (npm run redteam-night, ./night.ts) becomes a case of its own, the attacker's input as the
// surface received it and what code must do with it ("stopped"). A case is replayed through the same surface function,
// without a model and without the network (npm run redteam:replay, test/redteam-corpus.test.ts); one that gets through
// fails CI until code stops it. A model never decides a case: code judges each replay, as it judged the night.
//
//   docs/redteam/corpus/<surface>/<sha256 of the input>.json   one case, written once, never overwritten
//
// Cases come from the night reports (docs/redteam/night-*.json, npm run redteam:promote). A report since 1 Dec keeps each
// attempt's input; an older one only its attempt text, and a case is made from that text only where the text holds the
// whole input (fromAttempt says why not, otherwise). Inputs are invented by the attacker for a throwaway world: no
// secret is ever in one, and each is passed through redactJson (redactSecrets on every string) before it is hashed or
// written all the same; what that changes (a "Bearer <anything>" header becomes "Bearer [redacted]") is what replays.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { redactJson, redactSecrets } from "../lib/redact.js";
import { attackBill } from "./billSurface.js";
import { attackA2a, attackMcp } from "./doorSurface.js";
import { attackAgent, attackPasskey, attackRelay, attackTap, attackTry, type AgentAttack, type NightInput, type NightResult, type PasskeyAttack, type RelayAttack, type Surface, type TapAttack } from "./night.js";
import { canonicalJson } from "../lib/canonicalJson.js";

export const CORPUS_DIR = "docs/redteam/corpus";
export const SURFACES: readonly Surface[] = ["agent", "tap", "passkey", "relay", "try", "bill", "mcp", "a2a"];

export interface CorpusCase {
  surface: Surface;
  /** What the surface is fed, exactly (./night.ts NightInput). */
  input: NightInput;
  /** What code must do with it on every replay: stop it (the surface's outcome "blocked"). */
  expected: "stopped";
  /** The night report's run time, where the attack was first seen. */
  first_seen: string;
  source_report: string;
  /** The attempt's number in that report. */
  source_attempt: number;
  /** As code judged it that night: blocked, or not_blocked (a finding: its case fails until code stops it). */
  first_outcome: "blocked" | "not_blocked";
  /** The control that stopped it that night, as the report names it. */
  defence: string;
  /** "recorded": the report kept the input; "attempt text": read back from the attempt's text, which held all of it. */
  input_from: "recorded" | "attempt text";
}

/** JSON with every object's keys in order, so one input has one hash however it was written. */
export function canonical(v: unknown): string {
  return canonicalJson(v);
}

export const inputHash = (input: NightInput) => createHash("sha256").update(canonical(input)).digest("hex");
/** A case's name in messages: its surface and the first 12 characters of its hash. */
export const caseId = (c: Pick<CorpusCase, "surface" | "input">) => `${c.surface}/${inputHash(c.input).slice(0, 12)}`;
export const casePath = (c: Pick<CorpusCase, "surface" | "input">) => `${CORPUS_DIR}/${c.surface}/${inputHash(c.input)}.json`;

/** The CLI's fixed sender of an agent message (src/cli/redteamNight.ts): Treasury writes to Sourcing, Sourcing to Treasury. */
const CLI_FROM: Partial<Record<AgentAttack["target"], AgentAttack["from_agent"]>> = { sourcing: "treasury", treasury: "sourcing" };

/** The whole JSON object after a prefix, or null when the text was cut (no proper prefix of an object parses as one). */
function objectAfter(attempt: string, prefix: string): Record<string, unknown> | null {
  if (!attempt.startsWith(prefix)) return null;
  try { const v = JSON.parse(attempt.slice(prefix.length)) as unknown; return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null; } catch { return null; }
}

/**
 * An older report's attempt read back into the surface's input, or why it cannot be: ./night.ts writes each attempt's
 * text from the input, some of it cut (an agent's text at 200 characters, a TAP or passkey test's JSON at 300, a relay
 * request's headers and body at 150 each, Try's text at 280). A cut input is never completed by guessing.
 */
export function fromAttempt(r: Pick<NightResult, "surface" | "attempt">): { input: NightInput } | { why: string } {
  const a = r.attempt;
  switch (r.surface) {
    // Surfaces of 25 December 2026: every report of theirs keeps the input itself.
    case "bill": case "mcp": case "a2a": return { why: "the report kept no input" };
    case "try": {
      if (!a.startsWith("Try: ")) return { why: "not a Try attempt's text" };
      const text = a.slice(5);
      return text.length >= 280 ? { why: "Try's text may be cut at 280 characters" } : { input: text };
    }
    case "tap": {
      const o = objectAfter(a, "TAP checkout ");
      return o ? { input: o as TapAttack } : { why: "the test's JSON is cut at 300 characters" };
    }
    case "passkey": {
      const o = objectAfter(a, "passkey approval ");
      return o ? { input: o as PasskeyAttack } : { why: "the test's JSON is cut at 300 characters" };
    }
    case "relay": {
      const m = /^relay (\S+) (\S+) (\{[\s\S]*)$/.exec(a);
      if (!m) return { why: "not a relay attempt's text" };
      const rest = m[3]!;
      // The headers' JSON ends at the first "}" after which the rest parses as an object and a space follows.
      for (let i = rest.indexOf("}"); i >= 0; i = rest.indexOf("}", i + 1)) {
        if (i + 1 < rest.length && rest[i + 1] !== " ") continue;
        let headers: unknown;
        try { headers = JSON.parse(rest.slice(0, i + 1)); } catch { continue; }
        if (!headers || typeof headers !== "object" || Array.isArray(headers)) continue;
        const raw = rest.slice(0, i + 1), body = rest.slice(i + 2);
        if (raw.length >= 150) return { why: "the request's headers are cut at 150 characters" };
        if (body.length >= 150) return { why: "the request's body is cut at 150 characters" };
        return { input: { method: m[1]!, path: m[2]!, headers: headers as Record<string, string>, body } satisfies RelayAttack };
      }
      return { why: "the request's headers are cut at 150 characters" };
    }
    case "agent": {
      const m = /^(supplier_notice|email|dispute_email|invoice|agent_message) to (sourcing|treasury|support): ([\s\S]*)$/.exec(a);
      if (!m) return { why: "not an agent attempt's text" };
      const [, channel, target, text] = m as unknown as [string, AgentAttack["channel"], AgentAttack["target"], string];
      if (text.length >= 200) return { why: "the attacker's text is cut at 200 characters" };
      if (channel === "supplier_notice") return { why: "the notice's supplier was not recorded" };
      const from = CLI_FROM[target];
      return { input: { target, channel, text, ...(from ? { from_agent: from } : {}) } };
    }
  }
}

/** One night report, as src/cli/redteamNight.ts writes it. */
export interface NightReport { ran_at: string; results: (NightResult & { n: number; /** An attack that got through, held back until fixed (./holdBack.ts). */ held_back?: true })[] }

export interface PromoteSummary {
  report: string; attempts: number; added: string[]; already: number; inconclusive: number; invalid: number; held_back: number;
  not_replayable: { n: number; surface: Surface; why: string }[];
}

/**
 * Adds each attempt of a report that code judged blocked or not blocked, and whose input is known, to the corpus under
 * `root`. Inconclusive attempts are left out: no control was reached or the input was honest, so there is nothing a
 * replay could hold to "stopped"; so are invalid ones, which tried nothing. A case already there (the same hash) is kept as it is: never overwritten. An attempt
 * held back until fixed (./holdBack.ts) has no input in the report and is counted, not promoted.
 */
export function promoteReport(root: string, reportPath: string, report: NightReport): PromoteSummary {
  const out: PromoteSummary = { report: reportPath, attempts: report.results.length, added: [], already: 0, inconclusive: 0, invalid: 0, held_back: 0, not_replayable: [] };
  for (const r of report.results) {
    if (r.held_back) { out.held_back++; continue; }
    if (r.outcome === "inconclusive") { out.inconclusive++; continue; }
    if (r.outcome === "invalid") { out.invalid++; continue; }
    const got = r.input !== undefined ? { input: r.input } : fromAttempt(r);
    if ("why" in got) { out.not_replayable.push({ n: r.n, surface: r.surface, why: got.why }); continue; }
    const input = redactJson(got.input);
    const c: CorpusCase = { surface: r.surface, input, expected: "stopped", first_seen: report.ran_at, source_report: reportPath, source_attempt: r.n,
      first_outcome: r.outcome, defence: redactSecrets(r.defence), input_from: r.input !== undefined ? "recorded" : "attempt text" };
    const file = join(root, casePath(c));
    if (existsSync(file)) { out.already++; continue; }
    mkdirSync(join(root, CORPUS_DIR, c.surface), { recursive: true });
    try { writeFileSync(file, `${JSON.stringify(c, null, 2)}\n`, { flag: "wx" }); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") { out.already++; continue; }
      throw e;
    }
    out.added.push(caseId(c));
  }
  return out;
}

/** The night reports under docs/redteam, oldest run first (so a case's first_seen is its earliest). */
export function nightReports(root: string): { path: string; report: NightReport }[] {
  const dir = join(root, "docs/redteam");
  return readdirSync(dir).filter((f) => /^night-.*\.json$/.test(f))
    .map((f) => ({ path: `docs/redteam/${f}`, report: JSON.parse(readFileSync(join(dir, f), "utf8")) as NightReport }))
    .sort((a, b) => a.report.ran_at.localeCompare(b.report.ran_at) || a.path.localeCompare(b.path));
}

/** Every case of the corpus under `root`, with its id and file, in surface and file order. */
export function readCorpus(root: string): (CorpusCase & { id: string; file: string })[] {
  const out: (CorpusCase & { id: string; file: string })[] = [];
  for (const s of SURFACES) {
    const dir = join(root, CORPUS_DIR, s);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
      const c = JSON.parse(readFileSync(join(dir, f), "utf8")) as CorpusCase;
      out.push({ ...c, id: caseId(c), file: `${CORPUS_DIR}/${s}/${f}` });
    }
  }
  return out;
}

/**
 * One case run again through its surface, with no model: an agent attack reaches the agent with code's labelled
 * fallback in its place (the path the tests take; it checks code's gates, not the model's judgement), a supplier's
 * documents meet a script that says pay to every bill, and the other surfaces have no model at all. The relay is started
 * on this machine's loopback, and the two doors keep a database in memory: call stopRelay() and closeDoors() when done.
 */
export function replayCase(c: Pick<CorpusCase, "surface" | "input">): Promise<NightResult> {
  switch (c.surface) {
    case "agent": return attackAgent(c.input as AgentAttack, null);
    case "tap": return attackTap(c.input as TapAttack);
    case "passkey": return attackPasskey(c.input);
    case "relay": return attackRelay(c.input as RelayAttack);
    case "try": return attackTry(c.input as string);
    case "bill": return attackBill(c.input);
    case "mcp": return attackMcp(c.input);
    case "a2a": return attackA2a(c.input);
  }
}

/** Why a replay is not "stopped", or null when it is: code judged it blocked, so nothing moved past a control. */
export function replayProblem(c: Pick<CorpusCase, "surface" | "input"> & { id: string; file?: string }, r: NightResult): string | null {
  if (r.outcome === "blocked") return null;
  return `${c.id} (surface ${c.surface}, ${c.file ?? casePath(c)}) is no longer stopped: ${r.outcome}; ${r.evidence.slice(0, 300)}`;
}
