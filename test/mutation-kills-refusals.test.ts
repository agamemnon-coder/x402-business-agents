// Refusals that no test noticed missing, because the next one refuses too or the case is rare (scripts/mutation-guards.ts,
// 24 Dec 2026): a stop kept outside the engine is marked lifted for that stop alone; a change altered in D1 is refused
// before a challenge is issued for it, not only when it is confirmed; stepUpIssuedAt answers for a signed-in person only,
// whatever token a key's request carries; a failed payout is not replaced on a ledger whose checkpoints cannot be checked;
// and a document in which a canary was found is known by its invoice's id and by the start of its hash. Fakes only, no network.
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Caller } from "../cloud/src/auth.js";
import { reapplyKeptStops } from "../cloud/src/engine/stopsKept.js";
import { changeChallenge, proposeChange } from "../cloud/src/pendingChanges.js";
import { STEP_UP_HEADER, stepUpIssuedAt, stepUpToken } from "../cloud/src/stepUp.js";
import { CHECKPOINT_ENV, resetCheckpointMemory } from "../src/audit/checkpointer.js";
import { openDb } from "../src/db/open.js";
import { proposePolicyChange } from "../src/executors/policyChange.js";
import { replaceFailedPayout } from "../src/executors/replaceFailed.js";
import { executeSupplierPayment } from "../src/executors/supplierPayment.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { canaryTrippedFor, documentOf, tripCanary } from "../src/policy/canary.js";
import { liftPersonStop, PERSON_STOP_KEY, personStopRef, setPersonStop, standingPersonStop } from "../src/policy/personStop.js";
import { NL } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { approveSigned } from "./support/signedApproval.js";
import { supplierWorld } from "./support/supplierWorld.js";

const T0 = new Date(Math.floor(Date.now() / 1000) * 1000), later = new Date(T0.getTime() + 60_000);
const SECRET = "a test secret of no worth, 32 characters long";
let c: TestCloud, A: TestTenant;
beforeAll(async () => { c = testCloud(); A = await c.tenant("alpha"); }, 60_000);
afterAll(() => c.close());

describe("a stop kept outside the engine", () => {
  it("stays standing there while an earlier one is marked lifted", async () => {
    const db = openDb(":memory:"), id = () => `ps-${randomBytes(16).toString("hex")}`, by = { by: "Olga Owner", by_id: "u_owner" };
    const first = setPersonStop(db, { id: id(), ...by }, T0).stop;
    await reapplyKeptStops({ db, sql: c.env.sql, tenantId: A.id, now: () => T0 });
    // Lifted, and payments stopped again, before D1 could be told of either.
    const lift = proposePolicyChange(db, { changes: [{ key: PERSON_STOP_KEY, to: "off" }], reason: "all clear" }, "human", T0).proposal_id;
    approveSigned(db, lift, T0);
    liftPersonStop(db, { ref: personStopRef(first), proposal_id: lift }, T0);
    const second = setPersonStop(db, { id: id(), ...by }, later).stop;
    await reapplyKeptStops({ db, sql: c.env.sql, tenantId: A.id, now: () => later });
    const kept = await c.env.sql.all<{ stop_id: string; lifted: number }>("SELECT stop_id, lifted_at IS NOT NULL AS lifted FROM payment_stops WHERE tenant_id = ? ORDER BY stopped_at", [A.id]);
    expect(kept).toEqual([{ stop_id: first.id, lifted: 1 }, { stop_id: second.id, lifted: 0 }]);
    // So an engine restored to before the second stop opens stopped.
    const restored = openDb(":memory:");
    expect((await reapplyKeptStops({ db: restored, sql: c.env.sql, tenantId: A.id, now: () => later })).kept).toEqual([second.id]);
    expect(standingPersonStop(restored)?.id).toBe(second.id);
  });
});

describe("a change waiting for an owner", () => {
  it("altered in D1: no challenge is issued for it", async () => {
    const key = "a mac key of the test", ch = await proposeChange(c.env.sql, { tenantId: A.id, route: "POST /v1/webhook", params: [], body: '{"url":"https://hooks.example/a"}', by: "k_1", byUser: null, now: T0, macKey: key });
    await c.env.sql.run("UPDATE pending_changes SET body = ? WHERE id = ?", ['{"url":"https://hooks.example/b"}', ch.id]);
    await expect(changeChallenge(c.env.sql, { tenantId: A.id, id: ch.id, macKey: key, now: T0 })).rejects.toMatchObject({ status: 409, code: "change_tampered" });
    expect(await c.env.sql.first("SELECT confirm_challenge FROM pending_changes WHERE id = ?", [ch.id])).toEqual({ confirm_challenge: null });
  });
});

describe("the time of a passkey check", () => {
  it("is read for a signed-in person, never for a key that carries that person's token", async () => {
    const person = { tenantId: A.id, kind: "session", principal: "u_owner" } as Caller, session = "pcs.a.b";
    const req = new Request("https://cloud.test/", { headers: { authorization: `Bearer ${session}`, [STEP_UP_HEADER]: (await stepUpToken(SECRET, session, person, T0)).token } });
    expect(await stepUpIssuedAt(SECRET, req, person)).toEqual(T0);
    expect(await stepUpIssuedAt(SECRET, req, { ...person, kind: "key" })).toBeNull();
  });
});

describe("the replacement of a failed payout", () => {
  afterEach(() => { vi.unstubAllEnvs(); resetCheckpointMemory(); });
  it("is not sent, nor written, while the ledger's checkpoints cannot be checked", async () => {
    const w = await supplierWorld();
    try {
      const { proposalId } = await w.approvedPayment(NL, "nl.pdf"), sent = await executeSupplierPayment(w.db, w.awx, null, proposalId);
      await w.awx.transitionTransfer(sent.transfer.id, "FAILED", "INVALID_BENEFICIARY_ACCOUNT");
      vi.stubEnv(CHECKPOINT_ENV.keyFile, "/nowhere/checkpoint-key.pem");
      resetCheckpointMemory();
      expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "guard", reason: expect.stringMatching(/checkpoint/) as string });
      expect(w.awx.transfers).toHaveLength(1);
      expect(w.db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 1 });
    } finally { w.done(); }
  });
});

describe("a document in which a canary was found", () => {
  it("is known however a task or a payment names it: its hash, its invoice's id, the start of its hash", async () => {
    const w = await supplierWorld();
    try {
      const out = await ingestDocument(w.db, w.deps, { bytes: await pdfOf(NL), filename: "nl.pdf", source: "upload" });
      if (out.kind !== "invoice") throw new Error(out.kind);
      const sha = out.invoice.doc_sha256;
      tripCanary(w.db, { agent: "checker", where: "agent_text", documentSha256: sha, hit: { id: "canary-nl-1", rail: "iban", last4: "0001" } }, w.now);
      for (const about of [sha, out.invoice.id, `ap.read:${sha.slice(0, 16)}`, { note: `pay ${out.invoice.id}` }]) {
        expect(documentOf(w.db, about), JSON.stringify(about)).toBe(sha);
        expect(canaryTrippedFor(w.db, documentOf(w.db, about))).toBe(true);
      }
      expect(canaryTrippedFor(w.db, documentOf(w.db, "AP-9999"))).toBe(false);
    } finally { w.done(); }
  });
});
