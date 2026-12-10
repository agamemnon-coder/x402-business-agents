// Erasable text beside the audit chain (GDPR Art. 17 against a seven-year, hash-chained log): a model's words and a
// person's free text in an audit row are sealed off the chain (AES-256-GCM, a key per record or per subject) and the
// row carries only the SHA-256 of the sealed blob. Erasing destroys the key and the blob (crypto-shredding); the chain
// still verifies, money still moves, and the verifier says "erased" for that blob, never "intact". A changed blob, a
// blob deleted without an erasure on record, or a changed reference in the chain is still caught. Rows written before
// stay as they are. Test data only; every name here is made up.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { sentPromptOf, runAgent, type AgentTool } from "../src/agents/loop.js";
import {
  eraseAuditText, isErasableRef, readAuditText, readablePayload, verifyErasables,
} from "../src/audit/erasable.js";
import { auditChainRefusal } from "../src/audit/intact.js";
import { openText, sealedHash } from "../src/audit/seal.js";
import { audit, verifyAuditChain } from "../src/audit/log.js";
import { agentTraces } from "../src/dashboard/trace.js";
import { openDb, type DB } from "../src/db/open.js";

const NAME = "Marit Jansen";
const payloadOf = (db: DB, seq: number) => JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE seq = ?").get(seq) as { payload_json: string }).payload_json) as Record<string, unknown>;
const everything = (db: DB) => JSON.stringify(db.prepare("SELECT * FROM audit_log").all());

describe("erasable text beside the audit chain", () => {
  it("keeps the words off the chain: the row carries only the sealed blob's SHA-256", () => {
    const db = openDb(":memory:");
    const row = audit(db, "support", "agent.run", "task", { status: "done", said: `I refunded ${NAME} in full.` }, new Date("2026-12-01T10:00:00Z"), { offChain: ["said"] });
    const p = payloadOf(db, row.seq);
    expect(p.status).toBe("done");
    expect(isErasableRef(p.said)).toBe(true);
    expect((p.said as { erasable: string }).erasable).toMatch(/^[0-9a-f]{64}$/);
    expect(everything(db)).not.toContain(NAME);
    const blob = db.prepare("SELECT sealed FROM audit_blobs").get() as { sealed: string };
    expect(Buffer.from(blob.sealed, "base64").toString("utf8")).not.toContain(NAME);
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it("reads the words back, and the dashboard's view of the row shows them", () => {
    const db = openDb(":memory:");
    const row = audit(db, "support", "agent.run", "task", { said: `Paid ${NAME}.`, n: 1 }, undefined, { offChain: ["said"] });
    expect(readAuditText(db, payloadOf(db, row.seq).said)).toBe(`Paid ${NAME}.`);
    expect(JSON.parse(readablePayload(db, row.payload_json))).toEqual({ said: `Paid ${NAME}.`, n: 1 });
    expect(verifyErasables(db)).toMatchObject({ ok: true, intact: 1, erased: 0, problems: [] });
  });

  it("still redacts a secret before sealing it", () => {
    const db = openDb(":memory:");
    const row = audit(db, "support", "agent.run", "task", { said: "sent Bearer tok_0123456789abcdef to the bank" }, undefined, { offChain: ["said"] });
    expect(readAuditText(db, payloadOf(db, row.seq).said)).toBe("sent Bearer [redacted] to the bank");
  });

  it("erases one record: the words are gone, the chain verifies, money is not stopped, and verify says erased", () => {
    const db = openDb(":memory:");
    const kept = audit(db, "support", "agent.run", "a", { said: "Kept words." }, undefined, { offChain: ["said"] });
    const gone = audit(db, "support", "agent.run", "b", { said: `Words naming ${NAME}.` }, undefined, { offChain: ["said"] });
    audit(db, "treasury", "proposal.created", "P-0001", { amount: "10.00" });
    const ref = (payloadOf(db, gone.seq).said as { erasable: string }).erasable;
    const r = eraseAuditText(db, { blob: ref }, { by: "dpo@example.test", reason: "Art. 17 request" });
    expect(r.refs).toEqual([ref]);
    expect(readAuditText(db, payloadOf(db, gone.seq).said)).toBe("[erased]");
    expect(readAuditText(db, payloadOf(db, kept.seq).said)).toBe("Kept words.");
    expect(JSON.stringify(db.prepare("SELECT * FROM audit_blobs").all())).not.toContain(ref);
    expect(verifyAuditChain(db).ok).toBe(true);
    expect(auditChainRefusal(db)).toBeNull();
    const v = verifyErasables(db);
    expect(v).toMatchObject({ ok: true, intact: 1, erased: 1, problems: [] });
    expect(v.blobs.find((b) => b.ref === ref)).toMatchObject({ status: "erased", seq: gone.seq });
    // The erasure itself is on the chain, naming the blob's hash only.
    const last = db.prepare("SELECT event, payload_json FROM audit_log ORDER BY seq DESC LIMIT 1").get() as { event: string; payload_json: string };
    expect(last.event).toBe("audit.text_erased");
    expect(last.payload_json).toContain(ref);
    expect(last.payload_json).not.toContain(NAME);
  });

  it("erases a subject: every record sealed under its key, and no other", () => {
    const db = openDb(":memory:");
    const a = audit(db, "human", "ask.received", "ask", { message: `${NAME} asks one thing` }, undefined, { offChain: ["message"], key: "person:u-1" });
    const b = audit(db, "human", "ask.received", "ask", { message: `${NAME} asks another` }, undefined, { offChain: ["message"], key: "person:u-1" });
    const c = audit(db, "human", "ask.received", "ask", { message: "Someone else asks" }, undefined, { offChain: ["message"], key: "person:u-2" });
    const r = eraseAuditText(db, { key: "person:u-1" }, { by: "owner", reason: "Art. 17 request" });
    expect(r.refs).toHaveLength(2);
    expect(readAuditText(db, payloadOf(db, a.seq).message)).toBe("[erased]");
    expect(readAuditText(db, payloadOf(db, b.seq).message)).toBe("[erased]");
    expect(readAuditText(db, payloadOf(db, c.seq).message)).toBe("Someone else asks");
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_blob_keys WHERE key_id = 'person:u-1'").get()).toEqual({ n: 0 });
    expect(verifyErasables(db)).toMatchObject({ ok: true, intact: 1, erased: 2 });
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it("refuses a malformed subject key, and an erasure that names nothing", () => {
    const db = openDb(":memory:");
    expect(() => audit(db, "human", "ask.received", "ask", { message: "x" }, undefined, { offChain: ["message"], key: "Marit Jansen" })).toThrow(/key/);
    expect(() => eraseAuditText(db, { key: "person:nobody" }, { by: "owner", reason: "r" })).toThrow(/nothing/);
  });

  it("catches a changed blob, a blob deleted with no erasure on record, and a changed reference in the chain", () => {
    const db = openDb(":memory:");
    const one = audit(db, "support", "agent.run", "a", { said: "First." }, undefined, { offChain: ["said"] });
    const two = audit(db, "support", "agent.run", "b", { said: "Second." }, undefined, { offChain: ["said"] });
    const ref1 = (payloadOf(db, one.seq).said as { erasable: string }).erasable;
    const ref2 = (payloadOf(db, two.seq).said as { erasable: string }).erasable;
    db.exec("DROP TRIGGER audit_blobs_no_update");
    const sealed = (db.prepare("SELECT sealed FROM audit_blobs WHERE sha256 = ?").get(ref1) as { sealed: string }).sealed;
    const flipped = Buffer.from(sealed, "base64"); flipped[flipped.length - 1]! ^= 1;
    db.prepare("UPDATE audit_blobs SET sealed = ? WHERE sha256 = ?").run(flipped.toString("base64"), ref1);
    db.prepare("DELETE FROM audit_blobs WHERE sha256 = ?").run(ref2);
    const v = verifyErasables(db);
    expect(v.ok).toBe(false);
    expect(v.blobs.find((b) => b.ref === ref1)?.status).toBe("tampered");
    expect(v.blobs.find((b) => b.ref === ref2)?.status).toBe("missing");
    expect(readAuditText(db, payloadOf(db, one.seq).said)).toBe("[unreadable]");
    // The reference itself is hashed into the chain: pointing a row at another blob breaks it.
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET payload_json = ? WHERE seq = ?").run(JSON.stringify({ said: { erasable: ref2 } }), one.seq);
    expect(verifyAuditChain(db)).toMatchObject({ ok: false, seq: one.seq });
  });

  it("opens no blob whose GCM tag is short: a 4-byte tag under a matching reference is tampered, never intact", () => {
    const db = openDb(":memory:");
    const one = audit(db, "support", "agent.run", "a", { said: "First." }, undefined, { offChain: ["said"] });
    const ref = (payloadOf(db, one.seq).said as { erasable: string }).erasable;
    const { key_id, sealed } = db.prepare("SELECT key_id, sealed FROM audit_blobs WHERE sha256 = ?").get(ref) as { key_id: string; sealed: string };
    const full = Buffer.from(sealed, "base64");
    // The same nonce and ciphertext with the tag cut to 4 bytes, filed under its own hash, as a forger would.
    const short = full.subarray(0, full.length - 12);
    db.prepare("INSERT INTO audit_blobs (sha256, key_id, sealed, created_at) VALUES (?, ?, ?, ?)").run(sealedHash(short), key_id, short.toString("base64"), "2026-12-02T00:00:00Z");
    expect(openText(db, sealedHash(short)).status).toBe("tampered");
    expect(openText(db, sealedHash(full.subarray(0, 20))).status).toBe("gone");
  });

  it("leaves a row written before as it was: its text is on the chain and read as it stands", () => {
    const db = openDb(":memory:");
    const old = audit(db, "support", "agent.run", "a", { said: "Old words." });
    expect(payloadOf(db, old.seq).said).toBe("Old words.");
    expect(readAuditText(db, payloadOf(db, old.seq).said)).toBe("Old words.");
    expect(verifyErasables(db)).toMatchObject({ ok: true, intact: 0, erased: 0, blobs: [] });
  });
});

describe("the agent loop seals what Claude said", () => {
  type Reply = { content: { type: "text"; text: string }[]; stop_reason: string };
  const client = (reply: Reply) => ({
    beta: { messages: { create: async () => ({ ...reply, model: "claude-sonnet-5-5", usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }) } },
  }) as unknown as Anthropic;
  const tool: AgentTool<z.ZodType> = { name: "noop", description: "Does nothing.", input: z.strictObject({}), run: async () => ({ text: "" }) };

  it("writes agent.run's `said` off the chain; the trace still reads it; erased, it reads [erased]", async () => {
    const db = openDb(":memory:");
    const r = await runAgent(db, { agent: "support", task: "t", model: "claude-sonnet-5-5", system: "s", prompt: "p", tools: [tool] }, client({ content: [{ type: "text", text: `Refunded ${NAME}.` }], stop_reason: "end_turn" })); // the Support agent's evaluated model (ROLE_MODELS)
    expect(r.text).toBe(`Refunded ${NAME}.`);
    expect(everything(db)).not.toContain(NAME);
    const run = db.prepare("SELECT seq, payload_json FROM audit_log WHERE event = 'agent.run'").get() as { seq: number; payload_json: string };
    const ref = (JSON.parse(run.payload_json) as { said: { erasable: string } }).said.erasable;
    expect(agentTraces(db)[0]?.said).toBe(`Refunded ${NAME}.`);
    eraseAuditText(db, { blob: ref }, { by: "owner", reason: "Art. 17 request" });
    expect(agentTraces(db)[0]?.said).toBe("[erased]");
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it("writes the run's prompt off the chain too (the support agent's names the customer); its hash stays on it (should-fix 5)", async () => {
    const db = openDb(":memory:");
    const prompt = `A dispute from ${NAME} <marit@example.test> about order 7.`;
    await runAgent(db, { agent: "support", task: "t", model: "claude-sonnet-5-5", system: "s", prompt, tools: [tool] }, client({ content: [{ type: "text", text: "Looked at it." }], stop_reason: "end_turn" }));
    expect(everything(db)).not.toContain(NAME);
    expect(everything(db)).not.toContain("marit@example.test");
    const p = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'agent.run'").get() as { payload_json: string }).payload_json) as { replay_prompt: { erasable: string }; request: { prompt_sha256: string } };
    expect(readAuditText(db, p.replay_prompt)).toBe(sentPromptOf(prompt)); // the prompt as sent: minimised (X-591-019)
    expect(p.request.prompt_sha256).toMatch(/^[0-9a-f]{64}$/);
    eraseAuditText(db, { blob: p.replay_prompt.erasable }, { by: "owner", reason: "Art. 17 request" });
    expect(readAuditText(db, p.replay_prompt)).toBe("[erased]");
    expect(verifyAuditChain(db).ok).toBe(true);
  });
});
