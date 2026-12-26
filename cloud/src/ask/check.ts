// Whether words somebody quotes are an answer Ask Purser gave this company (X-PLAN-064, 25 Dec 2026): POST
// /v1/ask/company/check. Every live answer leaves a row in the company's security events with the SHA-256 of exactly the
// words shown (./audit.ts), and those events are covered by checkpoints signed with Ed25519 and ML-DSA-65
// (../securityCheckpoints.ts). So the words are hashed, the row is looked for in this company only, and the answer says
// on which model and prompt it was given and which signed checkpoint covers it. A checkpoint that does not verify covers
// nothing. The words are not kept, and who asked is not said. A yes says the answer was given, never that it is right.
import { sha256Hex } from "../crypto.js";
import { answerSignatureHolds } from "./audit.js";
import { verifySecurityCheckpoints } from "../securityCheckpoints.js";
import type { Sql } from "../store.js";

export interface AnswerCheck {
  on_record: boolean; answer_sha256: string;
  record?: string; at?: string; model?: string | null; prompt_sha256?: string | null;
  /** The newest signed checkpoint that covers the row; null: none does (yet), and `unsigned_why` says why. */
  signed?: { checkpoint: number; at: string } | null; unsigned_why?: string;
  /** Only when a signature came with the words: whether this company's own key made it, over exactly these words. */
  signature_holds?: boolean;
}

/** `signed`: the signature the answer came with (its done event), when the asker has it. Words are tried as they are, then without the space around them that a copy brings along. */
export async function checkAnswer(sql: Sql, tenantId: string, words: string, signed?: unknown): Promise<AnswerCheck> {
  const first = await look(sql, tenantId, words, signed), bare = words.trim();
  return first.on_record || bare === words || !bare ? first : look(sql, tenantId, bare, signed);
}
async function look(sql: Sql, tenantId: string, words: string, signed: unknown): Promise<AnswerCheck> {
  const answer_sha256 = await sha256Hex(words), proof = signed === undefined ? {} : { signature_holds: answerSignatureHolds(tenantId, answer_sha256, signed) };
  // The hash is hex, so it cannot be a pattern of its own.
  const row = await sql.first<{ place: number; id: string; at: string; detail_json: string }>(
    "SELECT rowid AS place, id, at, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'ask.answer' AND instr(detail_json, ?) > 0 ORDER BY rowid LIMIT 1", [tenantId, `"answer_sha256":"${answer_sha256}"`]);
  if (!row) return { on_record: false, answer_sha256, ...proof };
  let d: { model?: unknown; prompt_sha256?: unknown } = {};
  try { d = JSON.parse(row.detail_json) as typeof d; } catch { /* the hash was found in it, and that is all it says */ }
  const text = (v: unknown) => (typeof v === "string" ? v : null);
  const found = { on_record: true, answer_sha256, record: row.id, at: row.at, model: text(d.model), prompt_sha256: text(d.prompt_sha256), ...proof };
  const v = await verifySecurityCheckpoints(sql, tenantId);
  if (!v.ok) return { ...found, signed: null, unsigned_why: v.state === "refused" ? "The signed checkpoints over this company's events do not verify." : "No signed checkpoint covers this company's events yet." };
  const nth = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ? AND rowid <= ?", [tenantId, row.place]))?.n ?? Infinity;
  return v.latest && nth <= v.latest.events ? { ...found, signed: { checkpoint: v.latest.n, at: v.latest.at } } : { ...found, signed: null, unsigned_why: "It is newer than the last signed checkpoint; one is made every day." };
}
