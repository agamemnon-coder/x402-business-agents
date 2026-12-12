// Provenance of every model answer Purser OS shows (X-591-009; docs/security/ai-provenance.md): which model was asked,
// which model answered each request, the SHA-256 of each exact request body sent, the SHA-256 of exactly the words shown,
// and the notes or tools it drew on (their ids and hashes, never their text). The record goes into the workstation's
// hash-chained, hybrid-signed audit (./audit.ts) as an `ai.answer` line, whose params_sha256 is the SHA-256 of the
// record's canonical form; the answer carries the same record. So an answer quoted later can be checked: hash the words,
// compare with answer_sha256, and find the audit line whose params_sha256 is the record's. A model that answered as
// another than the one asked is flagged (model_matches: false), not hidden.
import { createHash } from "node:crypto";
import { z } from "zod";
import { canonical } from "../../shell/src/settings.js";
import type { Http } from "./claude.js";

export const ANSWER_PROVENANCE = "purser.ws-answer-provenance/v1";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const Hex = z.string().regex(/^[0-9a-f]{64}$/);

export const AnswerProvenance = z.strictObject({
  schema: z.literal(ANSWER_PROVENANCE),
  kind: z.enum(["ask", "agent"]),
  at: z.string().datetime(),
  model_requested: z.string().max(100),
  calls: z.array(z.strictObject({ request_sha256: Hex, status: z.number().int(), model_answered: z.string().max(100).nullable() })).max(16),
  model_matches: z.boolean(),
  answer_sha256: Hex,
  sources: z.array(z.strictObject({ id: z.string().max(200), sha256: Hex.nullable() })).max(64),
});
export type AnswerProvenance = z.infer<typeof AnswerProvenance>;
export type Call = AnswerProvenance["calls"][number];

/** An Http that records, for each request, the SHA-256 of its body, its status and the model the reply names. */
export function recording(http: Http): { http: Http; calls: Call[] } {
  const calls: Call[] = [];
  const wrapped: Http = async (req) => {
    const r = await http(req);
    let model: string | null;
    try { const m = (JSON.parse(r.body) as { model?: unknown }).model; model = typeof m === "string" ? m.slice(0, 100) : null; } catch { model = null; }
    if (calls.length < 16) calls.push({ request_sha256: sha(req.body ?? ""), status: r.status, model_answered: model });
    return r;
  };
  return { http: wrapped, calls };
}

/** The record for one answer, from what was asked, what each request got, the words shown and what they drew on. */
export function answerProvenance(o: { kind: "ask" | "agent"; requested: string; calls: readonly Call[]; text: string; sources: readonly { id: string; text?: string | null }[]; at: Date }): AnswerProvenance {
  const answered = o.calls.map((c) => c.model_answered).filter((m): m is string => m !== null);
  return AnswerProvenance.parse({
    schema: ANSWER_PROVENANCE, kind: o.kind, at: o.at.toISOString(), model_requested: o.requested.slice(0, 100), calls: [...o.calls],
    // A dated id answers for its alias ("claude-x" asked, "claude-x-20261201" answered); any other model does not.
    model_matches: answered.every((m) => m === o.requested || m.startsWith(`${o.requested}-`)),
    answer_sha256: sha(o.text),
    sources: o.sources.slice(0, 64).map((s) => ({ id: s.id.slice(0, 200), sha256: typeof s.text === "string" ? sha(s.text) : null })),
  });
}

/** The audit line's params hash for a record: what ties the shown answer to its line in the chain. */
export const provenanceSha256 = (p: AnswerProvenance): string => sha(canonical(p));

/** One short line for the audit's detail. */
export const provenanceDetail = (p: AnswerProvenance): string =>
  `${p.kind} by ${p.calls.map((c) => c.model_answered ?? "?").filter((m, i, a) => a.indexOf(m) === i).join(", ") || "no answer"}${p.model_matches ? "" : ` (asked ${p.model_requested})`}, answer ${p.answer_sha256.slice(0, 12)}`.slice(0, 200);

/** Whether words quoted later are the answer this record names. */
export const answerMatches = (text: string, p: AnswerProvenance): boolean => sha(text) === p.answer_sha256;
