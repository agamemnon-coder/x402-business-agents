// What a signed-in company's Ask Purser leaves in the company's own security events (X-PLAN-109, X-PLAN-115): one row
// for each tool call (who, which tool, when, whether it read, the SHA-256 of the question) and one for each answer (how
// it was answered, how many tools it called, the model and the SHA-256 of the prompt it ran on). Never the question's or
// the answer's text, so no personal data of the books lands in the log. Written through TenantDb with the session's
// tenant; a row that cannot be written stops the answer (the caller's catch), so no read goes unrecorded.
import { randomToken, sha256Hex } from "../crypto.js";
import { TenantDb } from "../tenant.js";
import type { Sql } from "../store.js";
import { COMPANY_SYSTEM, SYSTEM } from "./core.js";
import { ASK_MODEL } from "./model.js";
import { ASK_TOOLS, COMPANY_TOOL_NAMES, COMPANY_TOOLS } from "./tools.js";

/** The model and the prompt an answer ran on: the provenance each live answer carries (its done event, its audit row). */
export interface AskProvenance { model: string; prompt_sha256: string }

const prompts = new Map<string, string>();
/** SHA-256 of the rules and the tool schemas the model is given: the public chat's, or a signed-in company's. */
export async function askPromptSha256(kind: "public" | "company"): Promise<string> {
  const had = prompts.get(kind);
  if (had) return had;
  const sha = await sha256Hex(JSON.stringify(kind === "public" ? { system: SYSTEM, tools: ASK_TOOLS } : { system: COMPANY_SYSTEM, tools: COMPANY_TOOLS }));
  prompts.set(kind, sha);
  return sha;
}

export async function askProvenance(kind: "public" | "company"): Promise<AskProvenance> {
  return { model: ASK_MODEL, prompt_sha256: await askPromptSha256(kind) };
}

export interface AskAuditWho { sql: Sql; tenantId: string; actor: string; now: Date; questionSha256: string }

const eventId = () => `se_ask_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;

/**
 * One tool call Claude made: who asked, which tool, when, whether it read. The tool's name is the model's output, so
 * only one of COMPANY_TOOLS (or "people", code's own read of who has access, ./own.ts) is written as it is; any other name is "unknown" (never the model's text in the log).
 */
export async function auditAskTool(w: AskAuditWho, tool: string, ok: boolean): Promise<void> {
  const db = new TenantDb(w.sql, w.tenantId);
  await db.apply([db.insert("security_events", { id: eventId(), at: w.now.toISOString(), kind: "ask.tool", actor: w.actor, detail_json: JSON.stringify({ tool: COMPANY_TOOL_NAMES.has(tool) || tool === "people" ? tool : "unknown", ok, question_sha256: w.questionSha256 }) })]);
}

/** One answer: its mode (live, docs, refused, failed), the tools it called, and the model and prompt it ran on. */
/**
 * One answer: how it was answered, how many tools it called, the model and prompt it ran on, and (X-PLAN-064) the
 * SHA-256 of exactly the words shown, so an answer quoted later can be checked against the company's record. Answers
 * the row's id (the done event names it as its record).
 */
export async function auditAskAnswer(w: AskAuditWho, d: { mode: string; tools: number; provenance?: AskProvenance | null; answerSha256?: string }): Promise<string> {
  const db = new TenantDb(w.sql, w.tenantId);
  const id = eventId();
  await db.apply([db.insert("security_events", { id, at: w.now.toISOString(), kind: "ask.answer", actor: w.actor, detail_json: JSON.stringify({ mode: d.mode, tools: d.tools, question_sha256: w.questionSha256, ...(d.provenance ?? {}), ...(d.answerSha256 ? { answer_sha256: d.answerSha256 } : {}) }) })]);
  return id;
}
