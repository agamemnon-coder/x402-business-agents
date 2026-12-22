// The fuzz targets of P18-014's second round (fuzz/targets/proof-parsers.ts, approval-machine.ts, cloud-routes.ts),
// run in CI over their seeds and a fixed set of pseudo-random inputs; Jazzer.js runs them coverage-guided (fuzz/run.sh,
// docs/evidence/fuzzing-coverage-guided.md). This keeps each target's oracle honest: every seed passes, and a target
// whose oracle is broken on purpose fails (the approval machine's, made to accept a changed cent, is caught below).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fuzz as approvalMachine } from "../fuzz/targets/approval-machine.js";
import { fuzz as cloudRoutes } from "../fuzz/targets/cloud-routes.js";
import { fuzz as proofParsers } from "../fuzz/targets/proof-parsers.js";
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

describe("the Cloud API routes target", () => {
  it("passes its seeds and 400 pseudo-random requests (no 5xx, every error with its sentence)", { timeout: 180_000 }, async () => {
    for (const [name, b] of seeds("cloud-routes")) await expect(cloudRoutes(b), name).resolves.toBeUndefined();
    for (const b of inputs(400, 120, 0xdeadbeef)) await expect(cloudRoutes(b), b.toString("hex")).resolves.toBeUndefined();
  });
});
