// Mutation testing, 20 November (docs/evidence/mutation-testing.md, groups approval-decide, approval-alone and
// approval-guard): the gaps the surviving mutants of src/policy/approvals.ts showed, against every test file that imports
// it. Breaks if the execution guard runs terms at or after their signed expiry (the earlier of the terms' and the
// column's), runs on an audit log that no longer verifies (except a policy change or a restart's resume), lets a
// precondition's refusal move the proposal, starts a resume as a new execution, or if closing, finishing, the signed terms
// for the books or the expiry sweep change what they accept or record.
import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { AUDIT_GUARDS } from "../src/audit/intact.js";
import { writeCheckpoint } from "../src/audit/checkpointer.js";
import { audit } from "../src/audit/log.js";
import { approveWithinLimit, beginExecution, closeAsStale, createProposal, decide, expireDue, finishExecution, resuming, signedTerms, WITHIN_LIMIT } from "../src/policy/approvals.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { createBatch } from "../src/policy/batch.js";
import { blockedApprovals } from "../src/policy/blocked.js";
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
    const db = openDb(":memory:");
    approved(db);
    const before = new Date(Date.parse(EXPIRES) - 1);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, before))).toBeNull();
    finishExecution(db, "P-0001", "FAILED", {}, before);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, new Date(EXPIRES)))).toBe(`P-0001 expired at ${EXPIRES}; approval void`);
    expect(status(db)).toBe("EXPIRED");
    expect(events(db, "proposal.expired")).toHaveLength(1);
  });

  it("counts the earlier of the signed expiry and the column: pushing the column out buys no time, pulling it in does", () => {
    const db = openDb(":memory:");
    approved(db, "P-0001");
    db.prepare("UPDATE proposals SET expires_at = '2026-11-21T00:00:00Z' WHERE proposal_id = 'P-0001'").run();
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, new Date(EXPIRES)))).toBe(`P-0001 expired at ${EXPIRES}; approval void`);
    approved(db, "P-0002");
    db.prepare("UPDATE proposals SET expires_at = '2026-11-20T10:05:00Z' WHERE proposal_id = 'P-0002'").run();
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, new Date("2026-11-20T10:05:00Z")))).toBe("P-0002 expired at 2026-11-20T10:05:00Z; approval void");
  });

  it("an EXECUTING proposal is not expired by the guard (a restart's resume finishes what it began)", () => {
    const db = openDb(":memory:");
    approved(db);
    beginExecution(db, "P-0001", () => {}, T0);
    resuming.add("P-0001");
    const late = new Date("2026-11-20T11:00:00Z");
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, late))).toBeNull();
    expect(status(db)).toBe("EXECUTING");
  });
});

describe("the execution guard: the run itself", () => {
  it("hands the precondition check the signed terms; its refusal leaves the proposal APPROVED and records nothing", () => {
    const db = openDb(":memory:");
    const p = approved(db);
    let seen: unknown = null;
    expect(thrown(() => beginExecution(db, "P-0001", (t) => { seen = t; throw new Error("quote used"); }, T0))).toBe("quote used");
    expect(seen).toEqual(p.terms);
    expect(status(db)).toBe("APPROVED");
    expect(events(db, "proposal.executing")).toEqual([]);
  });

  it("moves to EXECUTING once, recording the hash it ran on; a resume moves nothing and records nothing", () => {
    const db = openDb(":memory:");
    const p = approved(db);
    expect(beginExecution(db, "P-0001", () => {}, T0)).toEqual(p.terms);
    expect(status(db)).toBe("EXECUTING");
    expect(events(db, "proposal.executing").map((e) => [e.actor, JSON.parse(e.payload_json)])).toEqual([["system", { terms_sha256: p.hash }]]);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toBe("P-0001 is EXECUTING, not approved");
    resuming.add("P-0001");
    let checked = false;
    expect(beginExecution(db, "P-0001", () => { checked = true; }, T0)).toEqual(p.terms);
    expect(checked).toBe(true); // a resume still runs the executor's preconditions
    expect(events(db, "proposal.executing")).toHaveLength(1);
  });

  it("refuses a rejection on record and a missing approval as 'no approval', and each one-sided hash change", () => {
    const db = openDb(":memory:");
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
    const db = openDb(":memory:");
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
    const db = openDb(":memory:");
    approved(db);
    beginExecution(db, "P-0001", () => {}, T0);
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET payload_json = '{}' WHERE seq = 1").run();
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toMatch(/ledger_tampered|EXECUTING, not approved/);
    resuming.add("P-0001");
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toBeNull();
  });
});

describe("after the guard", () => {
  it("finishExecution moves EXECUTING to the outcome and records it under its own name", () => {
    const db = openDb(":memory:");
    approved(db);
    beginExecution(db, "P-0001", () => {}, T0);
    finishExecution(db, "P-0001", "NEEDS_REAPPROVAL", { why: "spent moved" }, T0);
    expect(status(db)).toBe("NEEDS_REAPPROVAL");
    expect(events(db, "proposal.needs_reapproval").map((e) => [e.actor, JSON.parse(e.payload_json)])).toEqual([["system", { why: "spent moved" }]]);
    expect(thrown(() => finishExecution(db, "P-0001", "EXECUTED", {}, T0))).toBe("P-0001 is no longer EXECUTING");
  });

  it("closeAsStale closes waiting, approved and failed proposals, an EXECUTING one only for a resume, and nothing else", () => {
    const db = openDb(":memory:");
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
    const db = openDb(":memory:");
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
    const db = openDb(":memory:");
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
const aloneWorld = () => { const db = openDb(":memory:"); setSystemDefaultAloneLimit(db, ALONE_LIMIT.amount, ALONE_AT); return db; };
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
    const db = openDb(":memory:");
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
    const db = openDb(":memory:");
    const { a, b, batch } = batchOf(db);
    decide(db, { proposalId: batch.proposal_id, decision: "REJECTED", typedPrefix: batch.terms_sha256.slice(0, 8), approver: "max", method: "cli" }, ALONE_AT);
    expect(events(db, "proposal.rejected").filter((r) => r.subject !== batch.proposal_id).map((r) => r.subject)).toEqual([a.id, b.id]);
    expect(events(db, "proposal.approved")).toEqual([]);
  });
  it("rejecting leaves a line that no longer waits as it is", () => {
    const db = openDb(":memory:");
    const { a, b, batch } = batchOf(db);
    db.prepare("UPDATE proposals SET status = 'EXPIRED' WHERE proposal_id = ?").run(a.id);
    decide(db, { proposalId: batch.proposal_id, decision: "REJECTED", typedPrefix: batch.terms_sha256.slice(0, 8), approver: "max", method: "cli" }, ALONE_AT);
    expect([status(db, a.id), status(db, b.id)]).toEqual(["EXPIRED", "REJECTED"]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM approvals WHERE proposal_id = ?").get(a.id)).toEqual({ n: 0 });
  });
});

describe("the execution guard: a clean run and a failed run's retry", () => {
  it("records no refusal on a log that verifies, and lets a failed run begin again", () => {
    const db = openDb(":memory:");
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
    const db = openDb(":memory:");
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
    const db = openDb(":memory:");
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
    resuming.add("P-0003");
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
    const db = openDb(":memory:");
    approved(db, "P-0001");
    approved(db, "P-0002");
    beginExecution(db, "P-0002", () => {}, T0);
    expect(writeCheckpoint(db)).toMatchObject({ ok: true });
    cut(db);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toMatch(/^P-0001: audit_checkpoint_mismatch: .*payment/);
    resuming.add("P-0002");
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, T0))).toBeNull();
  });
  it("checks a policy change that loosens any one of its changes, and runs one that only tightens", () => {
    fx = useCheckpointKey();
    const db = openDb(":memory:");
    approved(db, "P-0001", { kind: "policy_change", changes: [{ key: "cap.a", from: "5.00", to: "1.00" }, { key: "cap.b", from: "5.00", to: "9.00" }] });
    approved(db, "P-0002", { kind: "policy_change", changes: [{ key: "cap.a", from: "5.00", to: "1.00" }] });
    expect(writeCheckpoint(db)).toMatchObject({ ok: true });
    cut(db);
    expect(thrown(() => beginExecution(db, "P-0001", () => {}, T0))).toMatch(/^P-0001: audit_checkpoint_mismatch: .*policy change/);
    expect(thrown(() => beginExecution(db, "P-0002", () => {}, T0))).toBeNull();
  });
});
