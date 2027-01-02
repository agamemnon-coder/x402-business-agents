// The pinned configuration a payment's AI provenance is held to (docs/security/ai-provenance.md): for each AI step,
// the agent whose key must sign it, the model it is configured to run on, and the template (system prompt and fixed
// instruction) by its SHA-256. Worked out from the code itself, so a record that names another model or another
// template than the code in this commit is refused. The templates' texts are the same constants the agents send.

import { createHash } from "node:crypto";
import { CHECKER_MODEL, CHECKER_SYSTEM } from "../ap/checkerCore.js";
import { PAYER_MODEL, PAYER_SYSTEM } from "../ap/payerCore.js";
import { EXPENSE_ACCOUNTS } from "../ap/read.js";
import { apInstruction } from "../ap/reading.js";
import { READER_SYSTEM } from "../claude/invoiceReading.js";
import { AZURE_AGENTS_EVALUATED, AZURE_TEXT_EVALUATED } from "../azure/evaluated.js";
import { MODELS } from "../claude/reader.js";

/** `also`: other models the step may have run on: an evaluated one of the sandbox on Azure. */
export interface StepPin { agent: string; model: string; also?: readonly string[]; template: { id: string; sha256: string } }

/** The template text of each step, as ./ai.ts hashes it: the reader's is its system prompt and its instruction. */
export const TEMPLATE_TEXT = {
  reader: () => `${READER_SYSTEM}\n\n${apInstruction(EXPENSE_ACCOUNTS)}`,
  checker: () => CHECKER_SYSTEM,
  payer: () => PAYER_SYSTEM,
} as const;
export const TEMPLATE_ID = { reader: "ap.read/v1", checker: "ap.checker/v1", payer: "ap.payer/v1" } as const;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** The pins of this commit's code. */
export function aiProvenancePins(azure: readonly string[] = AZURE_TEXT_EVALUATED, agents: readonly string[] = AZURE_AGENTS_EVALUATED): Record<string, StepPin> {
  return {
    reader: { agent: "reader", model: MODELS.act, also: azure, template: { id: TEMPLATE_ID.reader, sha256: sha(TEMPLATE_TEXT.reader()) } },
    checker: { agent: "checker", model: CHECKER_MODEL, also: agents, template: { id: TEMPLATE_ID.checker, sha256: sha(TEMPLATE_TEXT.checker()) } },
    payer: { agent: "payer", model: PAYER_MODEL, also: agents, template: { id: TEMPLATE_ID.payer, sha256: sha(TEMPLATE_TEXT.payer()) } },
  };
}
