// What a decision's request was made of, as hashes (AI-governance review, v1.7.0; EU AI Act Art. 12, record-keeping):
// the model, the effort, the turns and tokens allowed, and SHA-256 of the system prompt and of the tool schemas (or the
// answer's schema) exactly as sent. The agent loop writes them into every agent.run row and the reader into every
// claude.read row; docs/evals/manifest.json holds the same hashes for the request each agent's eval measured, and
// test/model-change-gate.test.ts fails when code's differ from it. npm run replay-decision <run_id> rebuilds a run's
// first request from them. Worker-safe: the cloud's engine reads through the reader.

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { sha256Hex } from "../lib/terms.js";

/** SHA-256 of JSON in its canonical form (RFC 8785), so the same schema hashes the same whatever its key order. */
export const canonicalSha256 = (value: unknown): string => sha256Hex(jcs(JSON.parse(JSON.stringify(value ?? null)) as Json));

export interface RequestFingerprint {
  model: string;
  effort: string;
  /** The most turns the run may take (an agent), or null (one reader call). */
  max_turns: number | null;
  max_tokens: number;
  system_sha256: string;
  /** SHA-256 of the tools as sent (name, description, strict, input_schema), or of the answer's schema for the reader. */
  tools_sha256: string;
}

export function requestFingerprint(x: { model: string; effort: string; maxTurns: number | null; maxTokens: number; system: string; tools: unknown }): RequestFingerprint {
  return { model: x.model, effort: x.effort, max_turns: x.maxTurns, max_tokens: x.maxTokens, system_sha256: sha256Hex(x.system), tools_sha256: canonicalSha256(x.tools) };
}

let commitSource: (() => string | null) | null = null;
/** The runner registers how it reads its commit (src/lib/codeCommit.ts); a Worker has none. */
export function registerCommitSource(f: () => string | null): void { commitSource = f; }
/** The commit the code runs at: PURSER_COMMIT when set, else the registered source, else null (unknown, and said so). */
export function runningCommit(): string | null {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return env?.PURSER_COMMIT || (commitSource ? commitSource() : null);
}
