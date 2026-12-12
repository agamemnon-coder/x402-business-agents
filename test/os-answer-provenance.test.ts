// The provenance of an answer Purser OS shows (X-PLAN-064, appliance/workstation/src/claude.ts): SHA-256 of the exact
// words shown, recorded in the workstation's signed audit log (ask.answered), as Purser Cloud's Ask records
// answer_sha256. Breaks if the hash is not of the words shown (after redaction and the length cut), if a failed or
// refused answer is recorded as an answer, or if the record carries the words or the question.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAudit, verifyAudit } from "../appliance/workstation/src/audit.js";
import { answerAuditEntry, parseAnswer, type Note } from "../appliance/workstation/src/claude.js";
import { newHybridKeys, publicOf } from "../appliance/shell/src/admin.js";

const reply = (text: string) => JSON.stringify({ content: [{ type: "text", text }], stop_reason: "end_turn" });
const notes: Note[] = [{ id: "Ops/rent.md", text: "Rent is 1,200 a month." }];
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

describe("an OS answer's provenance", () => {
  it("hashes the words shown, redacted; the audit record holds the hash and the model, never the words", () => {
    const secret = "sk-test-not-a-real-key-000000";
    const a = parseAnswer(200, reply(`Rent is 1,200, see [[Ops/rent.md]]. ${secret}`), notes, [secret]);
    expect(a.text).not.toContain(secret);
    expect(a.answer_sha256).toBe(sha(a.text));
    const rec = answerAuditEntry(a, "a-model-id")!;
    expect(rec).toMatchObject({ action: "ask.answered", outcome: "done", params: { answer_sha256: a.answer_sha256, citations: ["Ops/rent.md"] } });
    expect(JSON.stringify(rec)).not.toMatch(/Rent is/);
    // Into the signed, chained log, which verifies.
    const keys = newHybridKeys();
    const log = createAudit(keys, { now: () => new Date("2026-12-12T09:00:00Z") });
    const e = log.append({ role: "operator", ...rec });
    expect(e.detail).toContain(a.answer_sha256!);
    expect(verifyAudit(log.lines(), [publicOf(keys)])).toEqual({ ok: true, count: 1 });
  });

  it("records nothing for a failed, unparsed or refused answer", () => {
    for (const a of [parseAnswer(500, "", notes), parseAnswer(200, "not json", notes), parseAnswer(200, JSON.stringify({ content: [], stop_reason: "refusal" }), notes)]) {
      expect(a.answer_sha256).toBeNull();
      expect(answerAuditEntry(a, "m")).toBeNull();
    }
  });
});
