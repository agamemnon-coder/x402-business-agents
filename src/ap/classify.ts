// Payables: what a document is, before it is read. Claude Haiku (role "classify") labels it; code accepts only one of
// five labels, else the keyword rules decide (also without a key). Only an invoice, a credit note or a reminder is read
// in full; a receipt or anything else is kept and handed to a person.

import { z } from "zod";
import type { DB } from "../db/open.js";
import { classifyFallback, DOC_KINDS, type DocKind } from "./documentWords.js";
import { MODEL_TEXT_LIMIT, type Asker } from "./read.js";

export { classifyFallback, DOC_KINDS, ruleSignals, type DocKind } from "./documentWords.js";

export const ClassifySchema = z.object({ kind: z.string() });

const INSTRUCTION = [
  "Say what this business document is, as one label:",
  "invoice (a supplier asks to be paid), credit_note (a supplier credits us), receipt (a payment already made),",
  "reminder (a supplier reminds us of an unpaid invoice), or other (anything else).",
].join("\n");

export async function classifyDocument(_db: DB, reader: Asker, text: string, docSha: string): Promise<{ kind: DocKind; by: string }> {
  const rules = classifyFallback(text);
  const read = await reader.ask(
    { task: `ap.classify:${docSha.slice(0, 16)}`, role: "classify", actor: "treasury", schema: ClassifySchema, instruction: INSTRUCTION, document: text.slice(0, MODEL_TEXT_LIMIT) },
    () => ({ kind: rules }),
  );
  const label = String((read.value as { kind?: unknown }).kind ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (read.source === "claude" && (DOC_KINDS as readonly string[]).includes(label)) return { kind: label as DocKind, by: `claude:${read.model}` };
  return { kind: rules, by: "rules" };
}
