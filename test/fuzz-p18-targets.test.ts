// The fuzz targets of P18-014's second round (fuzz/targets/proof-parsers.ts, approval-machine.ts, cloud-routes.ts) and
// its third (25 December: bill-files.ts, device-evidence.ts, outside-answers.ts), run in CI over their seeds and a fixed set of pseudo-random inputs; Jazzer.js runs them coverage-guided (fuzz/run.sh,
// docs/evidence/fuzzing-coverage-guided.md). This keeps each target's oracle honest: every seed passes, and a target
// whose oracle is broken on purpose fails (the approval machine's, made to accept a changed cent, is caught below).
import { generateKeyPairSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fuzz as approvalMachine, reached } from "../fuzz/targets/approval-machine.js";
import { fuzz as billFiles, read as filesRead } from "../fuzz/targets/bill-files.js";
import { fuzz as deviceEvidence, read as evidenceRead } from "../fuzz/targets/device-evidence.js";
import { fuzz as outsideAnswers, read as answersRead } from "../fuzz/targets/outside-answers.js";
import { fuzz as cloudRoutes } from "../fuzz/targets/cloud-routes.js";
import { fuzz as agentMessages, read as messagesRead } from "../fuzz/targets/agent-messages.js";
import { fuzz as forwardedMail, read as forwardedRead } from "../fuzz/targets/forwarded-mail.js";
import { fuzz as sanctionsLists, read as listsRead } from "../fuzz/targets/sanctions-lists.js";
import { fuzz as proofParsers } from "../fuzz/targets/proof-parsers.js";
import { certParts, crlParts, DerError } from "../src/attest/der.js";
import { parsePublic, Tpm2Error } from "../src/attest/tpm2.js";
import { openDb } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { decodeEvidenceRecord, ErsError } from "../src/ers/ers.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal, decide } from "../src/policy/approvals.js";

const seeds = (t: string) => readdirSync(join("fuzz/corpus", t)).map((f) => [f, readFileSync(join("fuzz/corpus", t, f))] as const);
/** A fixed pseudo-random stream (xorshift32), so CI runs the same inputs each time. */
function inputs(n: number, len: number, seed = 0x9e3779b9): Buffer[] {
  let x = seed >>> 0;
  const next = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; };
  return Array.from({ length: n }, () => Buffer.from(Array.from({ length: 1 + (next() % len) }, () => next() & 0xff)));
}

describe("the proof parsers target", () => {
  it("passes its seeds (a real evidence record, a checkpoint note, a vkey, a signed witness chain)", () => {
    const s = seeds("proof-parsers");
    expect(s.length).toBeGreaterThanOrEqual(5);
    for (const [name, b] of s) expect(() => proofParsers(b), name).not.toThrow();
  });
  it("what it found (12 Dec): a DER length the reader refuses comes out as the record's own refusal, ErsError", () => {
    const input = Buffer.from("79ac8d5474e8c447b3687f32bebe15f65f15cb3a8f554c318c242ac89e1c163c085adb77c4852d6b8a9ed206a63deb1faafaad8cc2b804eb", "hex");
    expect(() => decodeEvidenceRecord(input)).toThrow(ErsError);
    expect(() => decodeEvidenceRecord(Buffer.from([0x30, 0x84, 0xff, 0xff, 0xff, 0xff]))).toThrow(ErsError);
  });
  it("passes 2,000 pseudo-random inputs across the four parsers", () => {
    for (const b of inputs(2000, 300)) expect(() => proofParsers(b), b.toString("hex")).not.toThrow();
  });
});

describe("the approval state machine target", () => {
  it("passes its seeds and 300 pseudo-random step sequences", { timeout: 120_000 }, () => {
    for (const [name, b] of seeds("approval-machine")) expect(() => approvalMachine(b), name).not.toThrow();
    for (const b of inputs(300, 40, 0x12345678)) expect(() => approvalMachine(b), b.toString("hex")).not.toThrow();
    // From 22 to 25 December nothing was ever approved here (typed approvals had ended, src/policy/typedApproval.ts), so
    // no execution began and none of the target's findings could show. It has to get there.
    expect(reached.approved).toBeGreaterThan(50);
    expect(reached.begun).toBeGreaterThan(20);
    expect(reached.refused_changed).toBeGreaterThan(5);
  });
  it("its oracle catches what it watches for: here the machine is asked directly, and a changed cent is refused", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const terms: Terms = { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: "P-0001", expires_at: "2026-10-30T14:10:00Z", total: "0.60" };
    const at = new Date("2026-10-30T14:00:00Z");
    createProposal(db, { terms, createdBy: "support" }, at);
    decide(db, { proposalId: "P-0001", decision: "APPROVED", typedPrefix: termsHash(terms).slice(0, 8), approver: "max", method: "cli" }, at);
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = 'P-0001'").run(JSON.stringify({ ...terms, total: "0.61" }));
    expect(() => beginExecution(db, "P-0001", () => {}, at)).toThrow();
  });
});

/** Each seed with bytes changed, cut out, doubled or taken over from elsewhere in it: what a fuzzer does first. */
function* changed(seeds: readonly (readonly [string, Buffer])[], rounds: number, seed: number): Generator<Buffer> {
  let x = seed >>> 0;
  const next = (n: number) => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % n; };
  for (let r = 0; r < rounds; r++) for (const [, s] of seeds) {
    const a = 1 + next(s.length - 1), b = Math.min(s.length, a + 1 + next(24)), c = 1 + next(s.length - 1);
    const how = next(4);
    const out = Buffer.from(s);
    if (how === 0) out[a] = next(256);
    yield how === 0 ? out : how === 1 ? Buffer.concat([s.subarray(0, a), s.subarray(b)]) : how === 2 ? Buffer.concat([s.subarray(0, b), s.subarray(a)]) : Buffer.concat([s.subarray(0, a), s.subarray(c, c + 40), s.subarray(b)]);
  }
}

describe("the targets of the files a company is sent, the proofs a machine gives and the answers of other servers (25 December)", () => {
  it("every reader reads its seed whole, and refuses what it must, with its own refusal", () => {
    for (const [name, b] of seeds("bill-files")) expect(() => billFiles(b), name).not.toThrow();
    expect(filesRead).toEqual({ eml: 1, eInvoice: 3, statement: 2, shadow: 1, orders: 1 });
    for (const [name, b] of seeds("device-evidence")) expect(() => deviceEvidence(b), name).not.toThrow();
    expect(evidenceRead).toEqual({ tpm: 3, tdx: 1, snp: 1, log: 1, der: 2, envelope: 1, lms: 1 });
    for (const [name, b] of seeds("outside-answers")) expect(() => outsideAnswers(b), name).not.toThrow();
    expect(answersRead).toEqual({ mail: 2, tap: 2, stamp: 1, roughtime: 2 });
  });
  it("what it found (25 Dec): a certificate or a revocation list with an empty element inside comes out as DerError, not a TypeError", () => {
    const seq = (...x: Uint8Array[]) => { const v = Buffer.concat(x); return Buffer.concat([Buffer.from([0x30, v.length]), v]); };
    const none = seq(), alg = seq(Buffer.from([6, 1, 42])), bits = Buffer.from([3, 1, 0]), n = Buffer.from([2, 1, 1]), day = Buffer.concat([Buffer.from([0x17, 13]), Buffer.from("260101000000Z")]);
    const extensions = (list: Buffer) => Buffer.concat([Buffer.from([0xa3, list.length]), list]);
    expect(() => certParts(seq(seq(n, alg, none, day, none, extensions(seq(none))), alg, bits))).toThrow(DerError);
    expect(crlParts(seq(seq(n, alg, none, day), alg, bits)).revoked).toEqual([]);
    for (const crl of [seq(seq(n, alg, none, day, seq(none)), alg, bits), seq(seq(n, alg, none, day), none, bits), seq(seq(n, none, none, day), alg, bits)]) expect(() => crlParts(crl)).toThrow(DerError);
  });
  it("and a TPM's public area whose point is not on its curve comes out as Tpm2Error", () => {
    // TPMT_PUBLIC: ECC, SHA-256, no attributes, no policy, no symmetric, no scheme, P-256, no KDF, x and y.
    const point = (x: Buffer, y: Buffer) => Buffer.concat([Buffer.from("0023000b00000000000000100010000300100020", "hex"), x, Buffer.from([0, 32]), y]);
    const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" }) as { x: string; y: string }, x = Buffer.from(jwk.x, "base64url"), y = Buffer.from(jwk.y, "base64url");
    expect(parsePublic(point(x, y))).toMatchObject({ type: "ecc", curve: "P-256" });
    expect(() => parsePublic(point(x, Buffer.alloc(32, 1)))).toThrow(Tpm2Error);
  });
  it("passes 3,000 changed seeds each", { timeout: 180_000 }, () => {
    for (const [target, name] of [[billFiles, "bill-files"], [deviceEvidence, "device-evidence"], [outsideAnswers, "outside-answers"]] as const) {
      for (const b of changed(seeds(name), 300, 0x1234567)) expect(() => target(b), b.toString("hex").slice(0, 400)).not.toThrow();
    }
  });
});

describe("the targets of the sanctions lists, another agent's messages and forwarded mail (26 December)", () => {
  it("every reader reads its seeds whole", async () => {
    for (const [name, b] of seeds("sanctions-lists")) await expect(sanctionsLists(b), name).resolves.toBeUndefined();
    expect(listsRead).toEqual({ EU: 1, UN: 1, OFAC: 1, parts: 1 });
    for (const [name, b] of seeds("agent-messages")) await expect(agentMessages(b), name).resolves.toBeUndefined();
    expect(messagesRead.asks).toBe(13);
    expect(messagesRead.skills).toBeGreaterThanOrEqual(10);
    for (const [name, b] of seeds("forwarded-mail")) await expect(forwardedMail(b), name).resolves.toBeUndefined();
    expect(forwardedRead).toEqual({ address: 2, code: 1, routed: 2 });
  });
  it("their oracles catch what they watch for: a file cut short in the middle of an entry is refused in parts as it is whole", async () => {
    const eu = seeds("sanctions-lists").find(([n]) => n === "eu")![1];
    for (const cut of [40, 90, 200]) await expect(sanctionsLists(eu.subarray(0, eu.length - cut))).resolves.toBeUndefined();
    expect(listsRead.EU + listsRead.parts).toBe(2);
  });
  it("passes 6,000 changed seeds", { timeout: 180_000 }, async () => {
    for (const [target, name, rounds] of [[sanctionsLists, "sanctions-lists", 700], [agentMessages, "agent-messages", 130], [forwardedMail, "forwarded-mail", 350]] as const) {
      for (const b of changed(seeds(name), rounds, 0x7654321)) await expect(target(b), b.toString("latin1").slice(0, 400)).resolves.toBeUndefined();
    }
  });
});

describe("the Cloud API routes target", () => {
  it("passes its seeds and 400 pseudo-random requests (no 5xx, every error with its sentence)", { timeout: 180_000 }, async () => {
    for (const [name, b] of seeds("cloud-routes")) await expect(cloudRoutes(b), name).resolves.toBeUndefined();
    for (const b of inputs(400, 120, 0xdeadbeef)) await expect(cloudRoutes(b), b.toString("hex")).resolves.toBeUndefined();
  });
});
