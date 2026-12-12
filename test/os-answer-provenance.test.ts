// The provenance of an answer Purser OS shows (X-PLAN-064, folded into X-591-009's ai.answer record,
// appliance/workstation/src/answerProvenance.ts): the record's answer_sha256 is the SHA-256 of the exact words shown,
// after redaction, and it goes into the workstation's signed, chained audit log. Breaks if the hash is not of the words
// shown, if the record carries the words, or if the line does not verify.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAudit, verifyAudit } from "../appliance/workstation/src/audit.js";
import { answerProvenance, provenanceDetail, provenanceSha256 } from "../appliance/workstation/src/answerProvenance.js";
import { parseAnswer, type Note } from "../appliance/workstation/src/claude.js";
import { newHybridKeys, publicOf } from "../appliance/shell/src/admin.js";
import { canonical } from "../appliance/shell/src/settings.js";

const reply = (text: string) => JSON.stringify({ content: [{ type: "text", text }], stop_reason: "end_turn" });
const notes: Note[] = [{ id: "Ops/rent.md", text: "Rent is 1,200 a month." }];
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

describe("an OS answer's provenance", () => {
  it("hashes the words shown, redacted; the signed audit line holds the record's hash, never the words", () => {
    const secret = "sk-test-not-a-real-key-000000";
    const a = parseAnswer(200, reply(`Rent is 1,200, see [[Ops/rent.md]]. ${secret}`), notes, [secret]);
    expect(a.text).not.toContain(secret);
    const p = answerProvenance({ kind: "ask", requested: "a-model-id", calls: [{ request_sha256: sha("{}"), status: 200, model_answered: "a-model-id" }], text: a.text, sources: notes, at: new Date("2026-12-12T09:00:00Z") });
    expect(p.answer_sha256).toBe(sha(a.text));
    expect(p.sources).toEqual([{ id: "Ops/rent.md", sha256: sha("Rent is 1,200 a month.") }]);
    expect(JSON.stringify(p)).not.toMatch(/Rent is/);
    const keys = newHybridKeys();
    const log = createAudit(keys, { now: () => new Date("2026-12-12T09:00:00Z") });
    const e = log.append({ role: "operator", action: "ai.answer", params: p, gate: "none", outcome: "done", detail: provenanceDetail(p) });
    expect(e.params_sha256).toBe(provenanceSha256(p));
    expect(provenanceSha256(p)).toBe(sha(canonical(p)));
    expect(verifyAudit(log.lines(), [publicOf(keys)])).toEqual({ ok: true, count: 1 });
  });
});
