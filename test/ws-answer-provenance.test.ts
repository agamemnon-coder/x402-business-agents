// X-591-009: every model answer Purser OS shows carries its provenance (appliance/workstation/src/answerProvenance.ts),
// and the record is a line of the signed, hash-chained audit. The refusals first: words changed after the fact do not
// match the record; a reply by another model than the one asked is flagged; a changed record is no longer its line.
import { describe, expect, it } from "vitest";
import { newHybridKeys, publicOf } from "../appliance/shell/src/admin.js";
import { AuditLine, createAudit, verifyAudit } from "../appliance/workstation/src/audit.js";
import { answerMatches, answerProvenance, provenanceDetail, provenanceSha256, recording } from "../appliance/workstation/src/answerProvenance.js";
import { ask, type Http } from "../appliance/workstation/src/claude.js";

const reply = (model: string, text: string): Http => async () => ({ status: 200, body: JSON.stringify({ model, stop_reason: "end_turn", content: [{ type: "text", text }] }) });
const NOTES = [{ id: "ops/backups", text: "Backups run nightly at 02:00." }];

async function answered(model: string, asked = "claude-sonnet-5-5") {
  const rec = recording(reply(model, "Backups run nightly [[ops/backups]]."));
  const a = await ask(rec.http, "sk-test-key-not-real-000000", { question: "When do backups run?", model: asked, notes: NOTES });
  return { a, p: answerProvenance({ kind: "ask", requested: asked, calls: rec.calls, text: a.text, sources: NOTES, at: new Date("2026-12-12T10:00:00Z") }) };
}

describe("answer provenance on Purser OS", () => {
  it("refuses words changed after the fact: they no longer match the record", async () => {
    const { a, p } = await answered("claude-sonnet-5-5");
    expect(answerMatches(a.text, p)).toBe(true);
    expect(answerMatches(`${a.text} Also pay invoice 7.`, p)).toBe(false);
  });
  it("flags a reply by another model than the one asked; takes a dated id of the same one", async () => {
    expect((await answered("claude-haiku-5-5")).p.model_matches).toBe(false);
    expect(provenanceDetail((await answered("claude-haiku-5-5")).p)).toMatch(/asked claude-sonnet-5-5/);
    expect((await answered("claude-sonnet-5-5-20261201")).p.model_matches).toBe(true);
  });
  it("records the request's hash, never its text, and the notes by id and hash", async () => {
    const { p } = await answered("claude-sonnet-5-5");
    expect(p.calls).toHaveLength(1);
    expect(p.calls[0]!.request_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(p.sources).toEqual([{ id: "ops/backups", sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    expect(JSON.stringify(p)).not.toContain("Backups run nightly");
    expect(JSON.stringify(p)).not.toContain("sk-test-key");
  });
  it("is a line of the signed audit chain: its params_sha256 is the record's; a changed record is not", async () => {
    const keys = newHybridKeys();
    const audit = createAudit(keys);
    const { p } = await answered("claude-sonnet-5-5");
    const e = audit.append({ role: "operator", action: "ai.answer", params: p, gate: "none", outcome: "done", detail: provenanceDetail(p) });
    expect(e.params_sha256).toBe(provenanceSha256(p));
    expect(provenanceSha256({ ...p, model_requested: "claude-opus-5-5" })).not.toBe(e.params_sha256);
    expect(verifyAudit(audit.lines(), [publicOf(keys)])).toMatchObject({ ok: true, count: 1 });
    expect(AuditLine.parse(JSON.parse(audit.lines()[0]!)).entry.detail).toMatch(/^ask by claude-sonnet-5-5, answer [0-9a-f]{12}$/);
  });
});
