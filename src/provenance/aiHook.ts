// Where an AI agent's output that influences a payment is recorded (docs/security/ai-provenance.md). ./ai.ts registers
// the recorder when it is loaded (the runner's ledger opener, src/db/open.ts, loads it), so the payables code calls one
// hook and carries no signing code itself: the cloud engine, which does not load ./ai.ts, records nothing, and the
// verifier (./aiVerify.ts) then refuses that payment's AI steps as unrecorded. No imports: safe from any cycle.

/** What a step hands the recorder: who ran, on what, with which model and template, and what came out. */
export interface AiStepFacts {
  /** reader, checker or payer (./aiPins.ts TEMPLATE_ID). */
  step: string;
  /** The agent principal whose hybrid identity key signs the record. */
  agent: string;
  /** The untrusted document the step's input traces to (its SHA-256, hex), or the invoice whose document it is. */
  docSha256?: string;
  invoiceId?: string;
  /** The model that answered (as the API named it). */
  model: string;
  /** The template: its id, and its text (the system prompt and any fixed instruction), hashed by the recorder. */
  template: { id: string; text: string };
  /** SHA-256 (hex) of the exact prompt sent (the template filled with this case). */
  promptSha256: string | null;
  /** What came out, as data: hashed into the record, never stored by it. */
  output: unknown;
  /** The agent run's id in its agent.run row, when there was one. */
  runId?: string | null;
}

export const aiProvenanceHook: { record: ((db: never, facts: AiStepFacts, now: Date) => void) | null } = { record: null };
