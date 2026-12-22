// A learned suggestion that loosens the policy has a guard of its own (posture review, 4 Dec). Precedent learning turns
// "the CFO signed three or more in a row" into a suggested policy change (src/learning/precedent.ts): a slow ramp, where
// a supplier gets small amounts signed and then a suggestion to raise a limit arrives, leans on the CFO's trust in a
// pattern. Now such a suggestion (a higher limit, a wider tolerance, a payee allowed: whatever src/policy/loosens.ts
// calls loosening) carries a cooling-off in its signed terms: it cannot be approved, or carried out, sooner than
// LEARNED_COOLING_HOURS (24 by default) after it was proposed, and only the CFO's own passkey (Face ID) approves it,
// never a typed hash or code. A suggestion that tightens is unaffected. No network; a virtual test passkey.
import { afterEach, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executePolicyChange, type PolicyChangeTerms } from "../src/executors/policyChange.js";
import { LEARNED_COOLING_ENV, LEARNED_COOLING_HOURS, learnedCoolingHours, learnedRefusal, type LearnedTerms } from "../src/learning/guard.js";
import type { Suggestion } from "../src/learning/precedent.js";
import { proposeSuggestion, suggestionsNow } from "../src/learning/propose.js";
import { processAssertion } from "../src/passkey/process.js";
import { decide } from "../src/policy/approvals.js";
import { policyValue } from "../src/policy/rules.js";
import { redTeamWorld } from "../src/redteam/world.js";

const HOUR = 60 * 60_000;
const saved = process.env[LEARNED_COOLING_ENV];
afterEach(() => { if (saved === undefined) delete process.env[LEARNED_COOLING_ENV]; else process.env[LEARNED_COOLING_ENV] = saved; });

/** The slow ramp: the sourcing agent's card declined at Packwise three times, and the CFO signed each raise it asked. */
function rampedUp(db: DB, t: Date): Suggestion {
  for (const [i, amount] of (["45.00", "40.00", "42.00"] as const).entries()) {
    const at = new Date(t.getTime() - (3 - i) * 60_000);
    audit(db, "sourcing", "card.charge_declined", `tx_${i}`, { agent: "sourcing", amount, currency: "EUR", merchant: "Packwise", reason: "LIMIT_EXCEEDED" }, at);
    audit(db, "sourcing", "proposal.created", `P-80${i}`, { kind: "policy_change" }, at);
    audit(db, "sourcing", "card.decline_met", `tx_${i}`, { proposal_id: `P-80${i}` }, at);
    audit(db, "human", "proposal.approved", `P-80${i}`, { note: null }, at);
  }
  const s = suggestionsNow(db).find((x) => x.key === "card.sourcing.per_tx");
  expect(s).toBeDefined();
  expect(Number(s!.to)).toBeGreaterThan(Number(policyValue(db, "card.sourcing.per_tx")));
  return s!;
}

const termsOf = (db: DB, id: string) => JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as PolicyChangeTerms & { learned?: LearnedTerms };

/** An approval written into the ledger without decide() (someone who can write the database): only the guard stands. */
function forceApproved(db: DB, id: string, method: string, at: Date): void {
  const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
  db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
  db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, note, created_at, policy_version) VALUES (?, 'APPROVED', ?, 'cfo', ?, ?, NULL, ?, 1)")
    .run(id, p.terms_sha256, method, p.terms_sha256.slice(0, 8), at.toISOString());
}

describe("a learned suggestion that loosens the policy", () => {
  it("carries its cooling-off in the terms the CFO signs, and stays open long enough to be decided after it", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const t = new Date("2026-12-04T10:00:00Z");
    const p = proposeSuggestion(db, rampedUp(db, t), t);
    const terms = termsOf(db, p.proposal_id);
    expect(terms.learned).toMatchObject({ loosens: true, cooling_hours: String(LEARNED_COOLING_HOURS), cooling_until: "2026-12-05T10:00:00Z", evidence: ["P-800", "P-801", "P-802"] });
    expect(Date.parse(p.expires_at)).toBeGreaterThan(Date.parse(terms.learned!.cooling_until));
    expect(terms.reason).toMatch(/cooling-off/);
  });

  it("is refused when the CFO's passkey approves it inside the cooling-off, and applied after it", async () => {
    const w = await redTeamWorld(new Date("2026-12-04T10:00:00Z"));
    const s = rampedUp(w.db, w.now());
    const before = policyValue(w.db, "card.sourcing.per_tx");
    const p = proposeSuggestion(w.db, s, w.now());

    w.advance(23 * HOUR);
    const early = await processAssertion(w.db, w.cfoApproval(p.proposal_id, p.terms_sha256), w.now());
    expect(early.status).not.toBe("approved");
    expect(early.message).toMatch(/cooling-off/);
    expect(() => executePolicyChange(w.db, p.proposal_id, w.now())).toThrow();
    expect(policyValue(w.db, "card.sourcing.per_tx")).toBe(before);

    w.advance(1 * HOUR);
    const ok = await processAssertion(w.db, w.cfoApproval(p.proposal_id, p.terms_sha256), w.now());
    expect(ok.status).toBe("approved");
    executePolicyChange(w.db, p.proposal_id, w.now());
    expect(policyValue(w.db, "card.sourcing.per_tx")).toBe(s.to);
  });

  it("is never approved by a typed hash, even with no passkey enrolled, nor carried out without an approval", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const t = new Date("2026-12-04T10:00:00Z");
    const p = proposeSuggestion(db, rampedUp(db, t), t);
    const later = new Date(t.getTime() + 48 * HOUR);
    expect(() => executePolicyChange(db, p.proposal_id, later)).toThrow(/not approved/);
    expect(() => decide(db, { proposalId: p.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, later)).toThrow(/Face ID/);
    expect(policyValue(db, "card.sourcing.per_tx")).toBe("30.00");
  });

  it("is refused by the execution guard when an approval was written around decide(): too early, or not by passkey", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const t = new Date("2026-12-04T10:00:00Z");
    const p = proposeSuggestion(db, rampedUp(db, t), t);
    const row = db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(p.proposal_id) as { proposal_id: string; kind: string; terms_json: string; created_at: string };
    expect(learnedRefusal(row, "passkey", new Date(t.getTime() + HOUR))).toMatch(/cooling-off/);
    expect(learnedRefusal(row, "cli", new Date(t.getTime() + 48 * HOUR))).toMatch(/Face ID/);
    expect(learnedRefusal(row, "passkey", new Date(t.getTime() + 24 * HOUR))).toBeNull();
    // Terms whose cooling-off was cut short (written so, or a proposal row made to look older) are refused too.
    const cut = { ...row, terms_json: JSON.stringify({ ...JSON.parse(row.terms_json), learned: { ...termsOf(db, p.proposal_id).learned, cooling_until: t.toISOString() } }) };
    expect(learnedRefusal(cut, "passkey", new Date(t.getTime() + HOUR))).toMatch(/cooling-off/);

    forceApproved(db, p.proposal_id, "cli", t);
    expect(() => executePolicyChange(db, p.proposal_id, new Date(t.getTime() + 48 * HOUR))).toThrow(/Face ID/);
    expect(policyValue(db, "card.sourcing.per_tx")).toBe("30.00");
  });

  it("waits longer when the operator says so, never shorter", () => {
    expect(learnedCoolingHours({})).toBe(24);
    expect(learnedCoolingHours({ [LEARNED_COOLING_ENV]: "72" })).toBe(72);
    for (const v of ["0", "1", "23", "-5", "abc", "99999"]) expect({ v, h: learnedCoolingHours({ [LEARNED_COOLING_ENV]: v }) }).toEqual({ v, h: 24 });
    process.env[LEARNED_COOLING_ENV] = "48";
    const db = permitTypedApprovals(openDb(":memory:"));
    const t = new Date("2026-12-04T10:00:00Z");
    const p = proposeSuggestion(db, rampedUp(db, t), t);
    expect(termsOf(db, p.proposal_id).learned).toMatchObject({ cooling_hours: "48", cooling_until: "2026-12-06T10:00:00Z" });
  });
});

describe("a learned suggestion that tightens the policy", () => {
  it("is unaffected: no cooling-off, approved and applied at once as before", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const t = new Date("2026-12-04T10:00:00Z");
    const lower: Suggestion = { agent: "sourcing", counterparty: "Packwise", category: "card_raise", key: "card.sourcing.per_tx", label: null, from: "30.00", to: "20.00", evidence: ["P-1", "P-2", "P-3"], text: "Lower the card's limit." };
    const p = proposeSuggestion(db, lower, t);
    expect(termsOf(db, p.proposal_id).learned).toBeUndefined();
    decide(db, { proposalId: p.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, t);
    executePolicyChange(db, p.proposal_id, t);
    expect(policyValue(db, "card.sourcing.per_tx")).toBe("20.00");
  });
});
