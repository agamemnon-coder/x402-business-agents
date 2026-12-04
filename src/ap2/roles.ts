// What each payables agent (src/ap/) may be attested to do (docs/security/agent-attestation.md): its role's ceiling.
// A capability statement (./attestation.ts) may grant a role at most these: its capabilities, the tools its code hands
// the model (read from the agent's own tool list, so the two cannot drift), a spend scope (none for the Reader, the
// Checker and the Coder; the Payer only proposes, within a currency list and a most per payment), the model the
// runner pins for it, and the source files whose digest names the code it runs under.
//
// No role may ever be granted approve_payment: a payment above the limit is approved by the CFO's passkey over the
// exact terms and nothing else (CLAUDE.md, invariant 1). The capability exists in the vocabulary only so that a
// statement naming it is refused by name, at issue and at every check.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { CHECKER_MODEL, checkerTools } from "../ap/checkerCore.js";
import { CODER_MODEL, coderTools } from "../ap/coderCore.js";
import { PAYER_MODEL, payerTools } from "../ap/payerCore.js";
import { MODELS as READER_MODELS } from "../claude/reader.js";
import { payableCurrency, SWIFT_CURRENCIES } from "../payouts/routes.js";

export const AP_ROLES = ["reader", "checker", "coder", "payer"] as const;
export type ApRole = (typeof AP_ROLES)[number];
export const isApRole = (x: unknown): x is ApRole => typeof x === "string" && (AP_ROLES as readonly string[]).includes(x);

export const CAPABILITIES = ["read_document", "check_invoice", "code_invoice", "propose_payment", "approve_payment"] as const;
export type Capability = (typeof CAPABILITIES)[number];
/** Never granted to any agent, in any statement: approval is the CFO's passkey over the exact terms. */
export const NEVER_GRANTED: readonly Capability[] = ["approve_payment"];

/** What a Payer may propose: in these currencies, at most this many cents per payment (above the limit, the CFO signs). */
export interface SpendScope { currencies: string[]; max_cents_per_payment: number }

export interface RoleCeiling {
  capabilities: readonly Capability[];
  tools: readonly string[];
  /** Whether the role may carry a spend scope at all. */
  spends: boolean;
  /** The model the runner pins for the role (src/ap/*Core.ts, src/claude/reader.ts). */
  model: string;
  /** The source files the role runs, repository-relative: their digest is the statement's code_digest. */
  code: readonly string[];
}

export const ROLE_CEILING: Readonly<Record<ApRole, RoleCeiling>> = {
  // The Reader calls no tool: it answers one structured question about a document (src/ap/read.ts).
  reader: { capabilities: ["read_document"], tools: [], spends: false, model: READER_MODELS.act, code: ["src/ap/read.ts", "src/ap/reading.ts", "src/claude/reader.ts", "src/claude/invoiceReading.ts"] },
  checker: { capabilities: ["check_invoice"], tools: checkerTools.map((t) => t.name), spends: false, model: CHECKER_MODEL, code: ["src/ap/checkerAgent.ts", "src/ap/checkerCore.ts"] },
  coder: { capabilities: ["code_invoice"], tools: coderTools.map((t) => t.name), spends: false, model: CODER_MODEL, code: ["src/ap/coderAgent.ts", "src/ap/coderCore.ts"] },
  payer: { capabilities: ["propose_payment"], tools: payerTools.map((t) => t.name), spends: true, model: PAYER_MODEL, code: ["src/ap/payerAgent.ts", "src/ap/payerCore.ts"] },
};

/** The Payer's spend scope unless the owner names a narrower one: every payable currency, at most 250,000.00 a payment. */
export const DEFAULT_PAYER_SPEND: SpendScope = { currencies: SWIFT_CURRENCIES.filter(payableCurrency), max_cents_per_payment: 25_000_000 };

const ROOT = new URL("../../", import.meta.url);
const digests = new Map<ApRole, string | null>();
/**
 * "sha256:" and the SHA-256 over each of the role's files' path and SHA-256, in order: the code the role runs under, as
 * this checkout has it. Null when a file cannot be read here (a bundle without sources): the caller decides, and the
 * execution guard refuses (fail closed).
 */
export function codeDigest(role: ApRole): string | null {
  if (digests.has(role)) return digests.get(role)!;
  let out: string | null;
  try {
    const h = createHash("sha256").update("purser.agent-code/v1\n");
    for (const f of ROLE_CEILING[role].code) h.update(`${f}\n${createHash("sha256").update(readFileSync(new URL(f, ROOT))).digest("hex")}\n`);
    out = `sha256:${h.digest("hex")}`;
  } catch {
    out = null;
  }
  digests.set(role, out);
  return out;
}
