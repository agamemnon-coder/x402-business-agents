// The Caseworker on a company's engine (1 January 2027; docs/casework.md): a held invoice is worked out beside the payment path,
// before a person opens it. Code does first what code can do; the model is asked only where code cannot tell, within a small budget
// of its own, and its answer is one id that is looked up again here.
//
//   toWorkOut   the held invoices that stand otherwise than when they were last worked out
//   workOut     one of them: its file, code's step or the model's, and one row in the log (CASE_MADE). No invoice, hold or status changes
//
// What a person is shown of it: ../ap/caseLedger.ts. Nothing here proposes, approves, links, releases, refuses or pays: what the
// button does is a person's press on a route of its own, and an invoice that was worked out is never paid by itself (./selfPay.ts).
import type Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import { runAgent, type AgentTool } from "../agents/loop.js";
import { CANNOT_TELL, CASE_EFFORT, CASE_MAX_TOKENS, CASE_MAX_TURNS, CASE_RUN_CAP_MICROS, CASE_SYSTEM, CASE_TIMEOUT_MS, CASE_TOOL, CASE_TOOL_TEXT, CASE_UNFINISHED, CaseAnswer, casePrompt, checkAnswer, stepByCode, workable, WORKABLE, type CaseFile, type CaseMade } from "../ap/caseCore.js";
import { CASE_MADE, caseSha256, fileOf, lastRow } from "../ap/caseLedger.js";
import { CHECKER_MODEL } from "../ap/checkerCore.js";
import { checkedWords } from "../ap/checkedWords.js";
import { apInvoice } from "../ap/store.js";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";

export const CASE_AGENT = "caseworker" as const;
/** After the model gave no answer (down, off, over its budget), the same invoice is not tried again for this long. */
export const CASE_AGAIN_MS = 6 * 3_600_000;
/** How many invoices one look works out, the newest first; the rest at the next. */
const AT_ONCE = 20;

export interface CaseDesk {
  db: DB; now(): Date; company: string;
  /** Claude for this one question, within a budget of its own; null: not now (off, no key, over a cap, nothing to spare). `done` settles what it cost. */
  ask(invoiceId: string): Promise<{ client: Anthropic | null; done(costMicros: number): Promise<void> } | null>;
  /** One write, in its turn among the engine's actions. */
  write<T>(fn: () => T): Promise<T>;
}

/** Which invoices have something to work out that was not worked out as they stand now: by their rows alone, no document is opened. */
export function toWorkOut(db: DB, now: Date): string[] {
  const out: string[] = [];
  for (const { id, findings_json } of db.prepare("SELECT id, findings_json FROM ap_invoices WHERE status = 'needs_review' ORDER BY received_at DESC, id DESC").iterate() as IterableIterator<{ id: string; findings_json: string }>) {
    if (![...WORKABLE].some((c) => findings_json.includes(`"${c}"`))) continue;
    out.push(id);
  }
  const stale = (id: string): boolean => {
    const i = apInvoice(db, id), r = lastRow(db, id);
    return !!i && !i.unopened && !!workable(i) && (!r || r.sha !== caseSha256(db, i) || (r.down && now.getTime() - Date.parse(r.at) >= CASE_AGAIN_MS));
  };
  return out.filter(stale).slice(0, AT_ONCE);
}

/** Works one invoice out. Whatever fails, the invoice stands as it stands today. */
export async function workOut(d: CaseDesk, id: string): Promise<CaseMade | null> {
  const { db } = d, inv = apInvoice(db, id), reasons = inv && !inv.unopened ? workable(inv) : null;
  if (!inv || !reasons) return null;
  // Words that cannot be read now say nothing, so nobody guesses: it is looked at again later, as after a model that did not answer.
  const sha = caseSha256(db, inv), text = await checkedWords(db, id), file = fileOf(db, inv, reasons, text ?? ""), code = text === null ? CANNOT_TELL : stepByCode(file);
  let made = code, by: "code" | "model" = "code", model: string | null = null, down = text === null, note: string | undefined;
  if (!made) {
    const got = await d.ask(id);
    if (got) {
      let cost = 0;
      try { const a = await askModel(db, file, d.company, got.client); cost = a.cost; made = a.made; model = a.model; down = !a.made && a.down; note = a.note; if (a.made) by = "model"; } finally { await got.done(cost); }
    } else down = true;
    made ??= CANNOT_TELL;
  }
  const said = made;
  return d.write(() => {
    // It took a while: an invoice, an order or a copy that changed meanwhile is another case, and this answer says nothing of it.
    const now = apInvoice(db, id);
    if (!now || now.unopened || !workable(now) || caseSha256(db, now) !== sha) return null;
    audit(db, by === "model" ? CASE_AGENT : "system", CASE_MADE, id, { invoice_id: id, step: said.step, why: said.why, about: said.about, ...(said.several ? { several: true } : {}), by, model, reasons, case_sha256: sha, ...(down ? { down: true } : {}), ...(note ? { note: note.slice(0, 200) } : {}) }, d.now());
    return said;
  });
}

/** The one question to the model. It may name an order or an invoice of the list, and code looks that up again. */
async function askModel(db: DB, file: CaseFile, company: string, client: Anthropic | null): Promise<{ made: CaseMade | null; model: string | null; cost: number; down: boolean; note?: string }> {
  let made: CaseMade | null = null;
  const tool: AgentTool<z.ZodType> = { name: CASE_TOOL, description: CASE_TOOL_TEXT, input: CaseAnswer, run: async (input) => {
    if (made) return { text: "Not recorded: your first answer stands.", blocked: "already answered" };
    const a = checkAnswer(file, input);
    if (!a.ok) return { text: a.why, blocked: "not on the list" };
    made = a.made;
    return { text: "Recorded. A person decides.", final: true };
  } };
  const run = await runAgent(db, { agent: CASE_AGENT, task: `ap.case.${file.invoice.id}`, model: CHECKER_MODEL, system: CASE_SYSTEM, prompt: casePrompt(file, company), tools: [tool], maxTurns: CASE_MAX_TURNS, maxTokens: CASE_MAX_TOKENS, effort: CASE_EFFORT, runCapMicros: CASE_RUN_CAP_MICROS, timeoutMs: CASE_TIMEOUT_MS,
    unfinished: () => (made ? null : CASE_UNFINISHED), sawUntrusted: true }, client);
  return { made, model: run.model, cost: run.costMicros, down: run.status === "unavailable", ...(run.note ? { note: run.note } : {}) };
}
