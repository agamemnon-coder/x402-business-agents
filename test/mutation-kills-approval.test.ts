// Mutation testing, 20 November (docs/evidence/mutation-testing.md, groups approval-decide, approval-alone and
// approval-guard): the gaps the surviving mutants of src/policy/approvals.ts showed, against every test file that imports
// it. Breaks if the execution guard runs terms at or after their signed expiry (the earlier of the terms' and the
// column's), runs on an audit log that no longer verifies (except a policy change or a restart's resume), lets a
// precondition's refusal move the proposal, starts a resume as a new execution, or if closing, finishing, the signed terms
// for the books or the expiry sweep change what they accept or record.
import { withTestDefaults } from "./support/testDefaults.js";
import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { rejectionSha256, TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { AUDIT_GUARDS } from "../src/audit/intact.js";
import { writeCheckpoint } from "../src/audit/checkpointer.js";
import { audit } from "../src/audit/log.js";
import { proposePolicyChange } from "../src/executors/policyChange.js";
import { ANOMALY_HELD } from "../src/policy/anomaly.js";
import { approveWithinLimit, beginExecution, closeAsStale, closeBlocked, createProposal, decide, expireDue, finishExecution, ProposalRefused, REFUSED_UNSIGNED, resuming, signedTerms, WITHIN_LIMIT } from "../src/policy/approvals.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { createBatch } from "../src/policy/batch.js";
import { blockedApprovals } from "../src/policy/blocked.js";
import { ensureSecondKeyTables, factorsOf } from "../src/policy/secondKey.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";

const T0 = new Date("2026-11-20T10:00:00Z");
const EXPIRES = "2026-11-20T10:10:00Z";

function filed(db: DB, id = "P-0001", extra: Record<string, unknown> = {}): { id: string; terms: Terms; hash: string } {
  const terms = { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: EXPIRES, total: "0.60", ...extra } as Terms;
  createProposal(db, { terms, createdBy: "support" }, T0);
  return { id, terms, hash: termsHash(terms) };
}
function approved(db: DB, id = "P-0001", extra: Record<string, unknown> = {}) {
  const p = filed(db, id, extra);
  decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.hash.slice(0, 8), approver: "max", method: "cli" }, T0);
  return p;
}
const status = (db: DB, id = "P-0001") => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const events = (db: DB, event: string) => db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { actor: string; subject: string; payload_json: string }[];
const thrown = (f: () => unknown): string | null => { try { f(); return null; } catch (e) { return (e as Error).message; } };

afterEach(() => resuming.clear());

describe("the execution guard: expiry", () => {
  it("runs a millisecond before the signed expiry, and voids the approval at it (APPROVED and FAILED alike)", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db);
    const before = new Date(Date.parse(EXPIRES) - 1);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, before))).toBeNull();
    finishExecution(db, "P-0001", "FAILED", {}, before);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, new Date(EXPIRES)))).toBe(`P-0001 expired at ${EXPIRES}; approval void`);
    expect(status(db)).toBe("EXPIRED");
    expect(events(db, "proposal.expired")).toHaveLength(1);
  });

  it("counts the earlier of the signed expiry and the column: pushing the column out buys no time, pulling it in does", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db, "P-0001");
    db.prepare("UPDATE proposals SET expires_at = '2026-11-21T00:00:00Z' WHERE proposal_id = 'P-0001'").run();
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, new Date(EXPIRES)))).toBe(`P-0001 expired at ${EXPIRES}; approval void`);
    approved(db, "P-0002");
    db.prepare("UPDATE proposals SET expires_at = '2026-11-20T10:05:00Z' WHERE proposal_id = 'P-0002'").run();
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, new Date("2026-11-20T10:05:00Z")))).toBe("P-0002 expired at 2026-11-20T10:05:00Z; approval void");
  });

  it("an EXECUTING proposal is not expired by the guard (a restart's resume finishes what it began)", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db);
    beginExecution(db, "P-0001", () => {}, T0);
    resuming.add(db, "P-0001");
    const late = new Date("2026-11-20T11:00:00Z");
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, late))).toBeNull();
    expect(status(db)).toBe("EXECUTING");
  });
});

describe("the execution guard: the run itself", () => {
  it("hands the precondition check the signed terms; its refusal leaves the proposal APPROVED and records nothing", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const p = approved(db);
    let seen: unknown = null;
    expect(thrown(() => beginExecution(db, "P-0001", (t) => { seen = t; throw new Error("quote used"); }, T0))).toBe("quote used");
    expect(seen).toEqual(p.terms);
    expect(status(db)).toBe("APPROVED");
    expect(events(db, "proposal.executing")).toEqual([]);
  });

  it("moves to EXECUTING once, recording the hash it ran on; a resume moves nothing and records nothing", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const p = approved(db);
    expect(beginExecution(db, "P-0001", () => {}, T0)).toEqual(p.terms);
    expect(status(db)).toBe("EXECUTING");
    expect(events(db, "proposal.executing").map((e) => [e.actor, JSON.parse(e.payload_json)])).toEqual([["system", { terms_sha256: p.hash }]]);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toBe("P-0001 is EXECUTING, not approved");
    resuming.add(db, "P-0001");
    let checked = false;
    expect(beginExecution(db, "P-0001", () => { checked = true; }, T0)).toEqual(p.terms);
    expect(checked).toBe(true); // a resume still runs the executor's preconditions
    expect(events(db, "proposal.executing")).toHaveLength(1);
  });

  it("refuses a rejection on record and a missing approval as 'no approval', and each one-sided hash change", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const p = filed(db);
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = 'P-0001'").run();
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toBe("P-0001 has no approval");
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES ('P-0001', 'REJECTED', ?, 'max', 'cli', 'x', ?)").run(p.hash, T0.toISOString());
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toBe("P-0001 has no approval");
    const q = approved(db, "P-0002");
    db.prepare("UPDATE approvals SET approved_sha256 = ? WHERE proposal_id = 'P-0002'").run("0".repeat(64));
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, T0))).toBe(`P-0002: terms do not match the approved hash ${"0".repeat(64)}`);
    db.prepare("UPDATE approvals SET approved_sha256 = ? WHERE proposal_id = 'P-0002'").run(q.hash);
    db.prepare("UPDATE proposals SET terms_sha256 = ? WHERE proposal_id = 'P-0002'").run("1".repeat(64));
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, T0))).toBe(`P-0002: terms do not match the approved hash ${q.hash}`);
    expect(status(db, "P-0002")).toBe("APPROVED");
  });
});

describe("the execution guard: the audit log", () => {
  it("refuses on a log that no longer verifies, records why, and still runs a policy change", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db, "P-0001");
    approved(db, "P-0002", { kind: "policy_change" });
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET payload_json = '{}' WHERE seq = 1").run();
    const why = thrown(() => beginExecution(db, "P-0001", () => {}, T0));
    expect(why).toMatch(/^P-0001: ledger_tampered: the audit log does not verify at row 1 /);
    const rows = events(db, "execution.refused_ledger_tampered");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actor).toBe("system");
    expect(JSON.parse(rows[0]!.payload_json)).toEqual({ reason: why!.slice("P-0001: ".length), kind: "refund_batch" });
    expect(status(db, "P-0001")).toBe("APPROVED");
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, T0))).toBeNull();
  });

  it("does not refuse a restart's resume on it (it was checked when it began)", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db);
    beginExecution(db, "P-0001", () => {}, T0);
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET payload_json = '{}' WHERE seq = 1").run();
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toMatch(/ledger_tampered|EXECUTING, not approved/);
    resuming.add(db, "P-0001");
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toBeNull();
  });
});

describe("after the guard", () => {
  it("finishExecution moves EXECUTING to the outcome and records it under its own name", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db);
    beginExecution(db, "P-0001", () => {}, T0);
    finishExecution(db, "P-0001", "NEEDS_REAPPROVAL", { why: "spent moved" }, T0);
    expect(status(db)).toBe("NEEDS_REAPPROVAL");
    expect(events(db, "proposal.needs_reapproval").map((e) => [e.actor, JSON.parse(e.payload_json)])).toEqual([["system", { why: "spent moved" }]]);
    expect(thrown(() => finishExecution(db, "P-0001", "EXECUTED", {}, T0))).toBe("P-0001 is no longer EXECUTING");
  });

  it("closeAsStale closes waiting, approved and failed proposals, an EXECUTING one only for a resume, and nothing else", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    filed(db, "P-0001");
    approved(db, "P-0002");
    approved(db, "P-0003");
    beginExecution(db, "P-0003", () => {}, T0);
    const long = "x".repeat(400);
    expect(closeAsStale(db, "P-0001", { error: long, extra: "kept" }, {}, T0)).toBe(true);
    const row = JSON.parse(events(db, "proposal.needs_reapproval")[0]!.payload_json) as { error: string; from: string; extra: string };
    expect(row).toEqual({ error: long.slice(0, 300), extra: "kept", from: "PENDING_APPROVAL" });
    expect(closeAsStale(db, "P-0003", { error: "e" }, {}, T0)).toBe(false);
    expect(status(db, "P-0003")).toBe("EXECUTING");
    expect(closeAsStale(db, "P-0003", { error: "e" }, { resuming: true }, T0)).toBe(true);
    expect(closeAsStale(db, "P-0002", { error: "e" }, {}, T0)).toBe(true);
    expect(closeAsStale(db, "P-0002", { error: "e" }, {}, T0)).toBe(false);
    expect([status(db, "P-0001"), status(db, "P-0002"), status(db, "P-0003")]).toEqual(["NEEDS_REAPPROVAL", "NEEDS_REAPPROVAL", "NEEDS_REAPPROVAL"]);
  });

  it("signedTerms gives the signed terms only while both hashes stand, and says why not", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    expect(signedTerms(db, "P-0404")).toEqual({ ok: false, reason: "no proposal P-0404" });
    filed(db, "P-0001");
    expect(signedTerms(db, "P-0001")).toEqual({ ok: false, reason: "P-0001 has no approval" });
    const p = approved(db, "P-0002");
    expect(signedTerms(db, "P-0002")).toEqual({ ok: true, terms: p.terms, sha256: p.hash });
    db.prepare("UPDATE proposals SET terms_json = '{' WHERE proposal_id = 'P-0002'").run();
    expect(signedTerms(db, "P-0002")).toEqual({ ok: false, reason: "P-0002: the stored terms cannot be read, so they do not match the approved hash" });
    db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = 'P-0002'").run(JSON.stringify(p.terms), "1".repeat(64));
    expect(signedTerms(db, "P-0002")).toEqual({ ok: false, reason: "P-0002: the stored terms do not match the approved hash" });
    db.prepare("UPDATE proposals SET terms_sha256 = ? WHERE proposal_id = 'P-0002'").run(p.hash);
    db.prepare("UPDATE approvals SET approved_sha256 = ? WHERE proposal_id = 'P-0002'").run("0".repeat(64));
    expect(signedTerms(db, "P-0002")).toEqual({ ok: false, reason: "P-0002: the stored terms do not match the approved hash" });
  });

  it("expireDue expires waiting and approved proposals at their expiry, compared as instants, and returns their ids", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    filed(db, "P-0001");
    approved(db, "P-0002");
    approved(db, "P-0003");
    beginExecution(db, "P-0003", () => {}, T0);
    db.prepare("UPDATE proposals SET expires_at = '2026-11-20T10:10:00.000Z' WHERE proposal_id = 'P-0002'").run();
    expect(expireDue(db, new Date(Date.parse(EXPIRES) - 1))).toEqual([]);
    expect(expireDue(db, new Date(EXPIRES))).toEqual(["P-0001", "P-0002"]);
    expect([status(db, "P-0001"), status(db, "P-0002"), status(db, "P-0003")]).toEqual(["EXPIRED", "EXPIRED", "EXECUTING"]);
  });
});

// Mutation testing, 29 November (the owner's run of group approval-guard, first measured: 258 mutants, 55 left). The
// gaps it showed in approvals.ts (line numbers of that run): what code records when it approves alone (328-331); the
// split window counting only the same payee (359, 361) and skipping a row it cannot read (358); each batch line's own
// approval record and event (387-390); the blocked record after a refusal at execution (425, 462, 466); the hub gate's
// record, its skips and that it is no block (447-450, 462); the checkpoint gate's resume, its loosening test and its
// words (434-438). The rest are equivalent or unreachable: scripts/mutation-survivors.json gives each its reason.
const ALONE_AT = new Date("2026-11-20T10:00:00Z");
const ALONE_LIMIT = { currency: "EUR", amount: "500.00" };
function payment(db: DB, id: string, o: Record<string, unknown> = {}, at = ALONE_AT): { id: string; hash: string } {
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: EXPIRES, amount: "120.00", currency: "EUR", ...o } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, at);
  return { id, hash: termsHash(terms) };
}
const aloneWorld = () => { const db = withTestDefaults(permitTypedApprovals(openDb(":memory:"))); setSystemDefaultAloneLimit(db, ALONE_LIMIT.amount, ALONE_AT); return db; };
const alone = (db: DB, id: string, rule = "within the EUR 500.00 limit", at = ALONE_AT) => approveWithinLimit(db, { proposalId: id, limit: ALONE_LIMIT, rule, agent: "payables" }, at);
const daysBefore = (n: number) => new Date(ALONE_AT.getTime() - n * 86_400_000);

describe("approved alone by code: what is recorded, and the split window", () => {
  it("records the approval by the policy with the hash's prefix and the rule cut to 600 characters, and its event", () => {
    const db = aloneWorld();
    const p = payment(db, "P-0001");
    const rule = `within the limit ${"x".repeat(700)}`;
    expect(alone(db, p.id, rule)).toEqual({ ok: true });
    expect(db.prepare("SELECT approved_sha256, typed_prefix, note FROM approvals WHERE proposal_id = ?").get(p.id)).toEqual({ approved_sha256: p.hash, typed_prefix: p.hash.slice(0, 8), note: rule.slice(0, 600) });
    const rows = events(db, WITHIN_LIMIT);
    expect(rows.map((r) => [r.actor, r.subject])).toEqual([["system", p.id]]);
    expect(JSON.parse(rows[0]!.payload_json)).toMatchObject({ terms_sha256: p.hash, rule: rule.slice(0, 600), agent: "payables", limit: "EUR 500.00", currency: "EUR" });
  });

  it("counts the same payee in the same currency inside the window only, says how many, and skips a row it cannot read", () => {
    const db = aloneWorld();
    // Before the window (27 days): not counted.
    payment(db, "P-0001", { vendor: "Acme GmbH", amount: "300.00" }, daysBefore(30));
    expect(alone(db, "P-0001", undefined, daysBefore(30))).toEqual({ ok: true });
    // Inside the window: counted.
    payment(db, "P-0002", { vendor: "Acme GmbH", amount: "300.00" }, daysBefore(2));
    expect(alone(db, "P-0002", undefined, daysBefore(2))).toEqual({ ok: true });
    // The same payee in another currency, approved by the policy inside the window: not counted in euros.
    const usd = payment(db, "P-0003", { vendor: "Acme GmbH", amount: "200.00", currency: "USD" }, daysBefore(1));
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'Purser''s code', 'policy', ?, ?)").run(usd.id, usd.hash, usd.hash.slice(0, 8), daysBefore(1).toISOString());
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(usd.id);
    // Another payee: not part of Acme's bill.
    payment(db, "P-0004", { vendor: "Other AG", amount: "300.00" });
    expect(alone(db, "P-0004")).toEqual({ ok: true });
    // A second part to Acme: with the one inside the window, over the limit, so the CFO signs it.
    payment(db, "P-0005", { vendor: "Acme GmbH", amount: "300.00" });
    const r = alone(db, "P-0005") as { ok: false; reason: string };
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/^P-0005: with 1 payment approved alone to the same payee within 27 days \(EUR 300\.00\)/);
    // A row whose stored terms no longer read is skipped, not a crash.
    db.prepare("UPDATE proposals SET terms_json = '{' WHERE proposal_id = 'P-0004'").run();
    payment(db, "P-0006", { vendor: "Third BV", amount: "100.00" });
    expect(alone(db, "P-0006")).toEqual({ ok: true });
  });
});

describe("a batch's lines, decided with the batch", () => {
  const batchOf = (db: DB) => {
    const a = payment(db, "P-0001"), b = payment(db, "P-0002", { amount: "80.00" });
    const batch = createBatch(db, [a.id, b.id], "treasury", ALONE_AT);
    return { a, b, batch };
  };
  it("approving records each line against its own hash, its prefix and the batch, with one approval event per line", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const { a, b, batch } = batchOf(db);
    decide(db, { proposalId: batch.proposal_id, decision: "APPROVED", typedPrefix: batch.terms_sha256.slice(0, 8), approver: "max", method: "cli" }, ALONE_AT);
    for (const l of [a, b]) {
      expect(db.prepare("SELECT decision, approved_sha256, typed_prefix FROM approvals WHERE proposal_id = ?").get(l.id)).toEqual({ decision: "APPROVED", approved_sha256: l.hash, typed_prefix: l.hash.slice(0, 8) });
    }
    const rows = events(db, "proposal.approved").filter((r) => r.subject !== batch.proposal_id);
    expect(rows.map((r) => [r.actor, r.subject])).toEqual([["human", a.id], ["human", b.id]]);
    expect(JSON.parse(rows[0]!.payload_json)).toMatchObject({ terms_sha256: a.hash, approver: "max", method: "cli", note: `in batch ${batch.proposal_id} (batch hash ${batch.terms_sha256})`, batch: { id: batch.proposal_id, terms_sha256: batch.terms_sha256 } });
    expect(events(db, "proposal.rejected")).toEqual([]);
  });
  it("rejecting records a rejection event per line, and no approval event", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const { a, b, batch } = batchOf(db);
    decide(db, { proposalId: batch.proposal_id, decision: "REJECTED", typedPrefix: batch.terms_sha256.slice(0, 8), approver: "max", method: "cli" }, ALONE_AT);
    expect(events(db, "proposal.rejected").filter((r) => r.subject !== batch.proposal_id).map((r) => r.subject)).toEqual([a.id, b.id]);
    expect(events(db, "proposal.approved")).toEqual([]);
  });
  it("rejecting leaves a line that no longer waits as it is", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const { a, b, batch } = batchOf(db);
    db.prepare("UPDATE proposals SET status = 'EXPIRED' WHERE proposal_id = ?").run(a.id);
    decide(db, { proposalId: batch.proposal_id, decision: "REJECTED", typedPrefix: batch.terms_sha256.slice(0, 8), approver: "max", method: "cli" }, ALONE_AT);
    expect([status(db, a.id), status(db, b.id)]).toEqual(["EXPIRED", "REJECTED"]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM approvals WHERE proposal_id = ?").get(a.id)).toEqual({ n: 0 });
  });
});

describe("the execution guard: a clean run and a failed run's retry", () => {
  it("records no refusal on a log that verifies, and lets a failed run begin again", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db, "P-0001");
    beginExecution(db, "P-0001", () => {}, T0);
    finishExecution(db, "P-0001", "FAILED", {}, T0);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toBeNull();
    expect(status(db)).toBe("EXECUTING");
    expect(events(db, "execution.refused_ledger_tampered")).toEqual([]);
  });
});

describe("the execution guard records each refusal of an approved proposal as blocked", () => {
  it("a log that no longer verifies, terms that no longer match, an approval nobody signed", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db, "P-0001");
    const p2 = approved(db, "P-0002");
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = 'P-0002'").run(JSON.stringify({ ...p2.terms, total: "9.99" }));
    const p3 = filed(db, "P-0003");
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES ('P-0003', 'APPROVED', ?, 'max', 'passkey', ?, ?)").run(p3.hash, p3.hash.slice(0, 8), T0.toISOString());
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = 'P-0003'").run();
    const changed = thrown(() => beginExecution(db, "P-0002", () => {}, T0))!;
    const unsigned = thrown(() => beginExecution(db, "P-0003", () => {}, T0))!;
    expect(unsigned).toMatch(/^execution_refused_unsigned: /);
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET payload_json = '{}' WHERE seq = 1").run();
    const tampered = thrown(() => beginExecution(db, "P-0001", () => {}, T0))!;
    expect(tampered).toMatch(/^P-0001: ledger_tampered/);
    expect(Object.fromEntries(blockedApprovals(db, T0).map((b) => [b.proposal_id, b.reason]))).toEqual({
      "P-0001": tampered.slice("P-0001: ".length), "P-0002": changed, "P-0003": unsigned.slice(0, 400),
    });
  });
});

describe("the hub gate in the execution guard (HUB_DECISIONS_ENABLED)", () => {
  const saved = process.env.HUB_DECISIONS_ENABLED;
  afterEach(() => { if (saved === undefined) delete process.env.HUB_DECISIONS_ENABLED; else process.env.HUB_DECISIONS_ENABLED = saved; });
  it("records its refusal with the terms' hash, does not count it as blocked, skips what is not approved and a resume", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const p = approved(db, "P-0001");
    approved(db, "P-0002");
    beginExecution(db, "P-0002", () => {}, T0);
    finishExecution(db, "P-0002", "EXECUTED", {}, T0);
    const r = approved(db, "P-0003");
    beginExecution(db, "P-0003", () => {}, T0);
    const f = approved(db, "P-0004");
    beginExecution(db, "P-0004", () => {}, T0);
    finishExecution(db, "P-0004", "FAILED", {}, T0);
    // A run the hub was consulted on and could not answer falls back on the approval: it passes, and nothing is recorded.
    const passes = approved(db, "P-0005");
    audit(db, "system", "hub.consulted", passes.id, { outcome: "unreachable", terms_sha256: passes.hash }, T0);
    process.env.HUB_DECISIONS_ENABLED = "on";
    expect(thrown(() => beginExecution(db, passes.id, () => {}, T0))).toBeNull();
    const why = thrown(() => beginExecution(db, "P-0001", () => {}, T0))!;
    expect(why).toMatch(/^hub gate: /);
    const rows = events(db, "hub.gate_refused");
    expect(rows.map((x) => [x.actor, x.subject])).toEqual([["system", "P-0001"]]);
    expect(JSON.parse(rows[0]!.payload_json)).toEqual({ reason: why, terms_sha256: p.hash });
    expect(blockedApprovals(db, T0)).toEqual([]);
    // EXECUTED is refused by the guard as not approved, before the hub is asked; a restart's resume is not gated again.
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, T0))).toBe("P-0002 is EXECUTED, not approved");
    resuming.add(db, "P-0003");
    expect(thrown(() => beginExecution(db, "P-0003", () => {}, T0))).toBeNull();
    // A failed run's retry is gated like a first run, and its refusal recorded.
    expect(thrown(() => beginExecution(db, "P-0004", () => {}, T0))).toMatch(/^hub gate: /);
    expect(events(db, "hub.gate_refused").map((x) => [x.subject, JSON.parse(x.payload_json).terms_sha256])).toEqual([["P-0001", p.hash], ["P-0004", f.hash]]);
    expect(r.id).toBe("P-0003");
  });
});

describe("the checkpoint gate in the execution guard", () => {
  let fx: CheckpointFixture | undefined;
  afterEach(() => { fx?.restore(); fx = undefined; });
  /** Rows cut off the end of the log after its checkpoint: the chain still verifies, the checkpoint does not. */
  const cut = (db: DB) => {
    for (const n of AUDIT_GUARDS) db.exec(`DROP TRIGGER IF EXISTS ${n}`);
    db.prepare("DELETE FROM audit_log WHERE seq = (SELECT MAX(seq) FROM audit_log)").run();
  };
  it("refuses a payment on a log its checkpoint does not match, and says it is for a payment; a resume is not checked again", () => {
    fx = useCheckpointKey();
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db, "P-0001");
    approved(db, "P-0002");
    beginExecution(db, "P-0002", () => {}, T0);
    expect(writeCheckpoint(db)).toMatchObject({ ok: true });
    cut(db);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toMatch(/^P-0001: audit_checkpoint_mismatch: .*payment/);
    resuming.add(db, "P-0002");
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, T0))).toBeNull();
  });
  it("checks a policy change that loosens any one of its changes, and runs one that only tightens", () => {
    fx = useCheckpointKey();
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db, "P-0001", { kind: "policy_change", changes: [{ key: "cap.a", from: "5.00", to: "1.00" }, { key: "cap.b", from: "5.00", to: "9.00" }] });
    approved(db, "P-0002", { kind: "policy_change", changes: [{ key: "cap.a", from: "5.00", to: "1.00" }] });
    expect(writeCheckpoint(db)).toMatchObject({ ok: true });
    cut(db);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toMatch(/^P-0001: audit_checkpoint_mismatch: .*policy change/);
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, T0))).toBeNull();
  });
});

// Mutation testing, 29 November (groups approval-decide and approval-alone, measured before the blocks above were added).
// Breaks if: a guard's refusal stops being a ProposalRefused by name; a decision at the expiry stops recording the expiry
// (code's) and who tried (the person's); a typed prefix is stored other than trimmed and in lower case; another option
// sharing any one replaced mandate is no longer refused; a high-risk payment takes a typed approval, loses either key's
// record, or refuses a rejection; a security key may not reject; segregation of duties drops its record, its words or its
// unknown-proposer refusal, refuses the proposer's own rejection, or reaches beyond policy changes; four eyes takes a typed
// approval or changes its words; approving alone changes a refusal's words, ignores the limit's currency, refuses a total
// exactly at the limit, or changes the anomaly hold's record. The rest are equivalent or unreachable:
// scripts/mutation-survivors.json gives each its reason.
const setting = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, ALONE_AT.toISOString());
const payload = (db: DB, event: string, subject: string) =>
  events(db, event).filter((e) => e.subject === subject).map((e) => [e.actor, JSON.parse(e.payload_json) as unknown]);
/** A passkey decision as src/passkey/process.ts makes it once it has verified the signature (decide() takes the verified hash). */
const byPasskey = (db: DB, id: string, hash: string, approver: string, credentialId: string, o: { decision?: "APPROVED" | "REJECTED"; factor?: "passkey" | "security_key" } = {}) =>
  decide(db, {
    proposalId: id, decision: o.decision ?? "APPROVED", typedPrefix: hash.slice(0, 8), approver, method: "passkey",
    signedSha256: o.decision === "REJECTED" ? rejectionSha256(hash) : hash,
    passkey: { credentialId, assertionSha256: `assert-${credentialId}`, ...(o.factor ? { factor: o.factor } : {}) },
  }, ALONE_AT);
const byCli = (db: DB, id: string, hash: string, approver = "max", decision: "APPROVED" | "REJECTED" = "APPROVED", extra: { passkey?: { credentialId: string; assertionSha256: string } } = {}) =>
  decide(db, { proposalId: id, decision, typedPrefix: hash.slice(0, 8), approver, method: "cli", ...extra }, ALONE_AT);

describe("filing and deciding: the refusal, the expiry, the typed prefix", () => {
  it("a guard's refusal is a ProposalRefused, by class and by name, and files nothing", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const terms = { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: "P-0001", expires_at: EXPIRES, total: "0.60" } as Terms;
    let e: unknown = null;
    try { createProposal(db, { terms, createdBy: "support", guard: () => "a refund is already waiting" }, T0); } catch (x) { e = x; }
    expect(e).toBeInstanceOf(ProposalRefused);
    expect([(e as ProposalRefused).name, (e as ProposalRefused).reason, (e as Error).message]).toEqual(["ProposalRefused", "a refund is already waiting", "proposal refused: a refund is already waiting"]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
  });

  it("a decision at the expiry records the expiry as code's and the attempt as the person's, and approves nothing", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const p = filed(db);
    expect(decide(db, { proposalId: p.id, decision: "APPROVED", typedPrefix: p.hash.slice(0, 8), approver: "max", method: "cli" }, new Date(EXPIRES))).toBe("EXPIRED");
    expect(payload(db, "proposal.expired", p.id)).toEqual([["system", { expires_at: EXPIRES }]]);
    expect(payload(db, "approval.too_late", p.id)).toEqual([["human", { terms_sha256: p.hash, approver: "max", method: "cli", expires_at: EXPIRES }]]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM approvals").get()).toEqual({ n: 0 });
  });

  it("stores the typed prefix trimmed and in lower case, however it was typed", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const p = filed(db);
    expect(decide(db, { proposalId: p.id, decision: "APPROVED", typedPrefix: `  ${p.hash.slice(0, 8).toUpperCase()} `, approver: "max", method: "cli" }, T0)).toBe("APPROVED");
    expect(db.prepare("SELECT typed_prefix FROM approvals WHERE proposal_id = ?").get(p.id)).toEqual({ typed_prefix: p.hash.slice(0, 8) });
  });

  it("outside a policy change no proposer check is made below four eyes: an approver named like the filing role approves", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const p = filed(db); // filed by support
    expect(byCli(db, p.id, p.hash, "support")).toBe("APPROVED");
  });
});

describe("price options: another option that shares a replaced mandate", () => {
  it("is refused once one sharing any one mandate is approved; one sharing none is approved", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const option = (id: string, hashes: string[]) => {
      const terms = { schema: TERMS_SCHEMA, kind: "mandate_replace", proposal_id: id, expires_at: EXPIRES, steps: hashes.map((h) => ({ agent: "sourcing", replaces_credential_hash: h })) } as Terms;
      createProposal(db, { terms, createdBy: "treasury" }, ALONE_AT);
      return termsHash(terms);
    };
    const h1 = option("P-0001", ["0xaa", "0xbb"]);
    expect(byCli(db, "P-0001", h1)).toBe("APPROVED");
    const h2 = option("P-0002", ["0xaa", "0xcc"]);
    expect(thrown(() => byCli(db, "P-0002", h2))).toBe("another option, P-0001, was already approved");
    expect(status(db, "P-0002")).toBe("PENDING_APPROVAL");
    const h3 = option("P-0003", ["0xdd"]);
    expect(byCli(db, "P-0003", h3)).toBe("APPROVED");
  });
});

describe("a high-risk payment (the second key) in decide()", () => {
  const highRiskWorld = () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    setting(db, "approval.second_key_eur", "100.00");
    setting(db, "approval.second_key_new_payee", "on");
    return db;
  };
  const RISK = ["amount at or above EUR 100.00", "new payee (never paid before)"];
  /** Max's keys as the ledger holds them: a factor counts only from an active key (2 Dec, approver continuity). */
  const keysOfMax = (db: DB) => {
    ensureSecondKeyTables(db);
    const at = ALONE_AT.toISOString();
    db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, rp_id, origin, label, registration_json, enrolled_at, status) VALUES ('cred-face', 'pk', 0, 'rp', 'o', 'max', '{}', ?, 'ACTIVE')").run(at);
    db.prepare("INSERT INTO security_keys (credential_id, public_key, counter, rp_id, origin, label, registration_json, enrolled_at, status) VALUES ('cred-yubi', 'sk', 0, 'rp', 'o', 'max', '{}', ?, 'ACTIVE')").run(at);
  };

  it("refuses a typed approval even with a credential handed in, naming every reason", () => {
    const db = highRiskWorld();
    const p = payment(db, "P-0001");
    expect(thrown(() => byCli(db, p.id, p.hash, "max", "APPROVED", { passkey: { credentialId: "cred-max", assertionSha256: "a" } })))
      .toBe(`P-0001 is high-risk (${RISK.join("; ")}): it needs your Face ID and your security key`);
    expect(status(db, p.id)).toBe("PENDING_APPROVAL");
  });

  it("records the passkey (the default factor) as one of two keys, and approves with the security key", () => {
    const db = highRiskWorld();
    keysOfMax(db);
    const p = payment(db, "P-0001");
    expect(byPasskey(db, p.id, p.hash, "max", "cred-face")).toBe("PENDING_APPROVAL");
    expect(payload(db, "proposal.factor_signed", p.id)).toEqual([["human", {
      terms_sha256: p.hash, approver: "max", person: "max", factor: "passkey", high_risk: RISK, of: "1 of 2 keys",
      passkey: { credential_id: "cred-face", assertion_sha256: "assert-cred-face" },
    }]]);
    expect(byPasskey(db, p.id, p.hash, "max", "cred-yubi", { factor: "security_key" })).toBe("APPROVED");
    expect(db.prepare("SELECT approver FROM approvals WHERE proposal_id = ?").get(p.id)).toEqual({ approver: "max (passkey and security key)" });
  });

  it("a factor counts only while its key is active: a revoked key's factor is refused, and one revoked after it signed no longer completes the pair", () => {
    const db = highRiskWorld();
    keysOfMax(db);
    const p = payment(db, "P-0001");
    expect(byPasskey(db, p.id, p.hash, "max", "cred-face")).toBe("PENDING_APPROVAL");
    db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = 'cred-face'").run();
    expect(factorsOf(db, p.id, p.hash, "max")).toEqual({ passkey: null, securityKey: null });
    expect(byPasskey(db, p.id, p.hash, "max", "cred-yubi", { factor: "security_key" })).toBe("PENDING_APPROVAL");
    expect(status(db, p.id)).toBe("PENDING_APPROVAL");
    // The factor rows stay on record; only active keys' count.
    expect(db.prepare("SELECT credential_id FROM second_factors WHERE proposal_id = ? ORDER BY credential_id").all(p.id)).toEqual([{ credential_id: "cred-face" }, { credential_id: "cred-yubi" }]);
    const q = payment(db, "P-0002");
    db.prepare("UPDATE security_keys SET status = 'REVOKED' WHERE credential_id = 'cred-yubi'").run();
    expect(thrown(() => byPasskey(db, q.id, q.hash, "max", "cred-yubi", { factor: "security_key" }))).toBe("this security key is not an active key: it signs nothing for P-0002");
    expect(thrown(() => byPasskey(db, q.id, q.hash, "max", "cred-face"))).toBe("this passkey is not an active key: it signs nothing for P-0002");
    expect(db.prepare("SELECT COUNT(*) AS n FROM second_factors WHERE proposal_id = ?").get(q.id)).toEqual({ n: 0 });
  });

  it("is rejected with a typed prefix; and any payment may be rejected with a security key alone", () => {
    const db = highRiskWorld();
    const p = payment(db, "P-0001");
    expect(byCli(db, p.id, p.hash, "max", "REJECTED")).toBe("REJECTED");
    const plain = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const q = payment(plain, "P-0001");
    expect(byPasskey(plain, q.id, q.hash, "max", "cred-yubi", { decision: "REJECTED", factor: "security_key" })).toBe("REJECTED");
  });
});

describe("segregation of duties and four eyes in decide()", () => {
  const SOD = "segregation of duties: this loosens the CFO policy above the threshold";
  const sodWorld = () => { const db = withTestDefaults(permitTypedApprovals(openDb(":memory:"))); setting(db, "approval.policy_sod_eur", "1000.00"); return db; };
  const loosening = (db: DB, proposedBy?: string) => {
    const p = proposePolicyChange(db, { changes: [{ key: "ap.alone_eur", to: "2500.00" }], reason: "test", ...(proposedBy ? { proposedBy } : {}) }, "human", ALONE_AT);
    return { id: p.proposal_id, hash: p.terms_sha256, from: (JSON.parse(p.terms_json) as { changes: { from: string }[] }).changes[0]!.from };
  };

  it("lets the proposer reject their own change, and records no segregation of duties on a rejection", () => {
    const db = sodWorld();
    const p = loosening(db, "lena");
    expect(byCli(db, p.id, p.hash, "lena", "REJECTED")).toBe("REJECTED");
    expect(payload(db, "proposal.rejected", p.id)).toEqual([["human", { terms_sha256: p.hash, approver: "lena", method: "cli", note: null, policy_version: expect.any(Number) }]]);
  });

  it("records why on the first signature and on the approval, and names the rule when one person signs twice", () => {
    const db = sodWorld();
    const p = loosening(db, "lena");
    const why = { threshold_eur: "1000.00", loosens: [{ key: "ap.alone_eur", from: p.from, to: "2500.00", why: "raised to 2500.00 EUR, above 1000.00 EUR" }] };
    expect(byPasskey(db, p.id, p.hash, "max", "cred-max")).toBe("PENDING_APPROVAL");
    expect(payload(db, "proposal.cosigned", p.id)).toEqual([["human", {
      terms_sha256: p.hash, approver: "max", person: "max", of: "1 of 2", method: "passkey",
      passkey: { credential_id: "cred-max", assertion_sha256: "assert-cred-max" }, segregation_of_duties: why,
    }]]);
    expect(thrown(() => byPasskey(db, p.id, p.hash, "max", "cred-max-2"))).toBe(`max already approved ${p.id}; a second person must approve it with their own passkey (${SOD})`);
    expect(thrown(() => byPasskey(db, p.id, p.hash, "lena", "cred-lena"))).toBe(`lena proposed ${p.id}, so lena cannot approve it (segregation of duties)`);
    expect(byPasskey(db, p.id, p.hash, "anna", "cred-anna")).toBe("APPROVED");
    const rows = payload(db, "proposal.approved", p.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]![1]).toMatchObject({ approver: "max + anna", segregation_of_duties: why });
  });

  it("refuses a loosening above the threshold whose proposer is not known", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const p = loosening(db); // filed before the threshold was set: nobody named
    setting(db, "approval.policy_sod_eur", "1000.00");
    expect(thrown(() => byPasskey(db, p.id, p.hash, "max", "cred-max"))).toBe(`${p.id} has no proven proposer, so nobody can tell its proposer from its approver (${SOD}); propose it again naming who proposes it (--by <person>, or signed in to Purser Cloud)`);
    expect(events(db, "proposal.cosigned")).toEqual([]);
  });

  it("four eyes on a payment: a typed approval is refused even with a credential handed in; one person twice is named", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    setting(db, "approval.four_eyes_eur", "100.00");
    const p = payment(db, "P-0001");
    expect(thrown(() => byCli(db, p.id, p.hash, "max", "APPROVED", { passkey: { credentialId: "cred-max", assertionSha256: "a" } }))).toBe("P-0001 needs the passkeys of two different people (four eyes)");
    expect(events(db, "proposal.cosigned")).toEqual([]);
    expect(byPasskey(db, p.id, p.hash, "max", "cred-max")).toBe("PENDING_APPROVAL");
    expect(thrown(() => byPasskey(db, p.id, p.hash, "max", "cred-max-2"))).toBe("max already approved P-0001; a second person must approve it with their own passkey");
  });
});

describe("approved alone by code: each refusal's words, the limit's currency, the total at the limit, the anomaly hold", () => {
  it("says why it leaves a payment to the CFO", () => {
    const db = aloneWorld();
    const r = payment(db, "P-0001");
    byCli(db, r.id, r.hash, "max", "REJECTED");
    expect(alone(db, r.id)).toEqual({ ok: false, reason: "P-0001 is REJECTED, not waiting for approval" });
    const big = payment(db, "P-0002", { amount: "600.00" });
    expect(alone(db, big.id)).toEqual({ ok: false, reason: "EUR 600.00 is not within the EUR 500.00 the agent may pay alone" });
    const p = payment(db, "P-0003");
    expect(approveWithinLimit(db, { proposalId: p.id, limit: { currency: "USD", amount: "500.00" }, rule: "r", agent: "payables" }, ALONE_AT))
      .toEqual({ ok: false, reason: "the limit given (USD 500.00) is not the one in force (EUR 500.00)" });
    setting(db, "approval.second_key_eur", "100.00");
    setting(db, "approval.second_key_new_payee", "on");
    expect(alone(db, p.id)).toEqual({ ok: false, reason: "P-0003 is high-risk (amount at or above EUR 100.00; new payee (never paid before)): the CFO signs it with two keys" });
  });

  it("refuses stored terms of another kind even when their hash was recomputed beside them", () => {
    const db = aloneWorld();
    const p = payment(db, "P-0001");
    const stored = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json) as Record<string, unknown>;
    const other = { ...stored, kind: "supplier_payment" } as Terms;
    db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = ?").run(JSON.stringify(other), termsHash(other), p.id);
    expect(alone(db, p.id)).toEqual({ ok: false, reason: "P-0001's stored terms are not the ones filed" });
  });

  it("approves parts to one payee that reach the limit exactly, and gives the count and the total once above it", () => {
    const db = aloneWorld();
    payment(db, "P-0001", { vendor: "Acme GmbH", amount: "300.00" }, daysBefore(2));
    expect(alone(db, "P-0001", undefined, daysBefore(2))).toEqual({ ok: true });
    payment(db, "P-0002", { vendor: "Acme GmbH", amount: "200.00" }, daysBefore(1));
    expect(alone(db, "P-0002", undefined, daysBefore(1))).toEqual({ ok: true }); // 300.00 + 200.00: the limit exactly
    payment(db, "P-0003", { vendor: "Acme GmbH", amount: "50.00" });
    expect(alone(db, "P-0003")).toEqual({ ok: false, reason: "P-0003: with 2 payments approved alone to the same payee within 27 days (EUR 500.00), together EUR 550.00, above the EUR 500.00 the agent may pay alone: the CFO signs it" });
  });

  it("records the anomaly hold as code's, with the agent and each reason cut to 300 characters", () => {
    const db = aloneWorld();
    setting(db, "approval.anomaly_first_eur", "50.00");
    const vendor = `Long Name ${"x".repeat(400)} GmbH`;
    const p = payment(db, "P-0001", { vendor });
    const reason = `first payment to ${vendor} above EUR 50.00`;
    expect(alone(db, p.id)).toEqual({ ok: false, reason: `P-0001: ${reason}`, code: "anomaly" });
    expect(payload(db, ANOMALY_HELD, p.id)).toEqual([["system", { proposal_id: p.id, agent: "payables", reasons: [reason.slice(0, 300)] }]]);
  });
});

// Mutation testing, 30 November (the after-run of 29/30 November, groups approval-decide, approval-alone and
// approval-guard): lines no group reached before. Breaks if: a proposal's evidence is not stored as filed; a batch line
// approved with a passkey loses the passkey on its own approval event; the guard's refusal of an approval nobody signed
// is recorded by another actor or longer than 400 characters; the hub gate is not asked again inside the guard's write
// lock; an expiry in the terms that is not a timestamp string, or no earlier than the column's, is used in its place;
// closeAsStale stops closing a failed run or records its row as someone other than the system; closeBlocked closes a
// proposal on another proposal's block. The rest are equivalent: scripts/mutation-survivors.json gives each its reason.
describe("gaps of the after-run, 30 November", () => {
  const savedHub = process.env.HUB_DECISIONS_ENABLED;
  afterEach(() => { if (savedHub === undefined) delete process.env.HUB_DECISIONS_ENABLED; else process.env.HUB_DECISIONS_ENABLED = savedHub; });

  it("stores a proposal's evidence as filed, and none when none was given", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const terms = (id: string) => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: EXPIRES, total: "0.60" }) as Terms;
    createProposal(db, { terms: terms("P-0001"), createdBy: "support", evidence: { ticket: "T-1", lines: [1, 2] } }, T0);
    createProposal(db, { terms: terms("P-0002"), createdBy: "support" }, T0);
    const evidence = (id: string) => (db.prepare("SELECT evidence_json FROM proposals WHERE proposal_id = ?").get(id) as { evidence_json: string | null }).evidence_json;
    expect(evidence("P-0001")).toBe(JSON.stringify({ ticket: "T-1", lines: [1, 2] }));
    expect(evidence("P-0002")).toBeNull();
  });

  it("a batch approved with a passkey records that passkey on each line's own approval event", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const a = payment(db, "P-0001"), b = payment(db, "P-0002", { amount: "80.00" });
    const batch = createBatch(db, [a.id, b.id], "treasury", ALONE_AT);
    expect(byPasskey(db, batch.proposal_id, batch.terms_sha256, "max", "cred-face")).toBe("APPROVED");
    for (const l of [a, b]) {
      expect(payload(db, "proposal.approved", l.id)).toEqual([["human", expect.objectContaining({ passkey: { credential_id: "cred-face", assertion_sha256: "assert-cred-face" } })]]);
    }
  });

  it("records the guard's refusal of an approval nobody signed as the system's, the reason cut to 400 characters", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    // A long id, so the refusal is over the 400 characters the record keeps.
    const id = `P-${"9".repeat(420)}`;
    const p = filed(db, id);
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'max', 'passkey', ?, ?)").run(id, p.hash, p.hash.slice(0, 8), T0.toISOString());
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
    const why = thrown(() => beginExecution(db, id, () => {}, T0))!;
    expect(why).toMatch(/^execution_refused_unsigned: /);
    const rows = payload(db, REFUSED_UNSIGNED, id) as [string, { reason: string; terms_sha256: string }][];
    expect(rows.map(([actor]) => actor)).toEqual(["system"]);
    expect(rows[0]![1].reason).toHaveLength(400);
    expect(why).toContain(rows[0]![1].reason);
    expect(rows[0]![1].terms_sha256).toBe(p.hash);
  });

  it("asks the hub gate again inside the write lock: a rejection that lands after the first gate stops the run", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const p = approved(db, "P-0001");
    audit(db, "system", "hub.consulted", p.id, { outcome: "unreachable", terms_sha256: p.hash }, T0);
    process.env.HUB_DECISIONS_ENABLED = "on";
    // Another process: the hub's rejection is recorded after the first gate passed, just before the guard reads the approval.
    let landed = false;
    const racing = permitTypedApprovals(new Proxy(db, {
      get(target, key) {
        if (key === "prepare") {
          return (sql: string) => {
            if (!landed && sql.startsWith("SELECT approved_sha256, decision FROM approvals")) {
              landed = true;
              audit(target, "system", "hub.consulted", p.id, { outcome: "reject", terms_sha256: p.hash }, T0);
            }
            return target.prepare(sql);
          };
        }
        const v = Reflect.get(target, key) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    }));
    expect(thrown(() => beginExecution(racing, p.id, () => {}, T0))).toBe("hub gate: P-0001 was rejected on the hub; nothing runs");
    expect(landed).toBe(true);
    expect(status(db)).toBe("APPROVED");
    // The first gate passed, so it recorded nothing; the hub's answer is a wait, not a block.
    expect(events(db, "hub.gate_refused")).toEqual([]);
    expect(blockedApprovals(db, T0)).toEqual([]);
  });

  it("an expiry in the terms that is not a timestamp string is not read as one: the column's stands", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const p = approved(db);
    // A number would parse as a year long gone ("1" is 2001); terms changed so are refused when they are hashed instead.
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = 'P-0001'").run(JSON.stringify({ ...p.terms, expires_at: 1 }));
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toBe("expires_at must be UTC ISO-8601 with Z: 1");
    expect(status(db)).toBe("APPROVED");
    expect(events(db, "proposal.expired")).toEqual([]);
  });

  it("an expiry in the terms no earlier than the column's leaves the column's in force, the same instant spelled otherwise too", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db);
    const column = "2026-11-20T10:10:00.000Z"; // the instant of EXPIRES, spelled with milliseconds
    db.prepare("UPDATE proposals SET expires_at = ? WHERE proposal_id = 'P-0001'").run(column);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, new Date(EXPIRES)))).toBe(`P-0001 expired at ${column}; approval void`);
    expect(events(db, "proposal.expired").map((e) => JSON.parse(e.payload_json))).toEqual([{ expires_at: column }]);
  });

  it("closeAsStale closes a failed run, from FAILED, and records it as the system's", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    approved(db);
    beginExecution(db, "P-0001", () => {}, T0);
    finishExecution(db, "P-0001", "FAILED", {}, T0);
    expect(closeAsStale(db, "P-0001", { error: "the quote moved" }, {}, T0)).toBe(true);
    expect(status(db)).toBe("NEEDS_REAPPROVAL");
    expect(events(db, "proposal.needs_reapproval").map((e) => [e.actor, JSON.parse(e.payload_json)])).toEqual([["system", { error: "the quote moved", from: "FAILED" }]]);
  });

  it("closeBlocked closes only a proposal that is itself blocked, never on another proposal's block", () => {
    const db = withTestDefaults(permitTypedApprovals(openDb(":memory:")));
    const a = approved(db, "P-0001");
    const b = approved(db, "P-0002");
    db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = 'P-0001'").run(JSON.stringify({ ...a.terms, total: "9.99" }));
    const why = thrown(() => beginExecution(db, "P-0001", () => {}, T0))!;
    expect(blockedApprovals(db, T0).map((x) => x.proposal_id)).toEqual(["P-0001"]);
    expect(thrown(() => closeBlocked(db, "P-0002", b.hash.slice(0, 8), "max", T0))).toBe("P-0002 is APPROVED and not blocked at execution; nothing to close");
    expect(status(db, "P-0002")).toBe("APPROVED");
    closeBlocked(db, "P-0001", a.hash.slice(0, 8), "max", T0);
    expect(status(db, "P-0001")).toBe("NEEDS_REAPPROVAL");
    expect(JSON.parse(events(db, "proposal.needs_reapproval")[0]!.payload_json)).toMatchObject({ error: why, stopped: "closed by max after its execution was blocked", from: "APPROVED" });
  });
});
