// X-PLAN-029 (10 Dec 2026): the post-quantum leg REQUIRED BY DEFAULT, its absence only the CFO's recorded exception.
// A real company in Purser Cloud starts with approval.pq_required "on" (src/policy/companyDefaults.ts
// CLOUD_COMPANY_DEFAULTS, written by its engine's seed, labelled and hash-chained as policy.system_default); a company
// made before gets it at its engine's next start, where it has no value yet. The requirement is in force from the
// company's first post-quantum leg (src/passkey/pqLegGuard.ts pqRequired): a company with no leg at all approves with
// its passkeys as before (never locked out). A /try visitor's test company keeps it off (TRY_DEMO_DEFAULTS).
// Switching it off is the recorded exception: a CFO-signed policy change, a loosening (the passkey and, while it is in
// force, the leg too), from the written default and from an unset value alike; an unsigned row lifts nothing.
// Refusals first, each beside its success: only the ES256 leg is refused at the approval and at the execution guard;
// a leg over other terms is refused at both; an approver with no post-quantum key is refused with a reason that says
// so; both legs valid pay once. Test money; ML-DSA from @noble/post-quantum; no network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { checkPqLeg, finishPqLeg, hybridPolicyOf, pqBindHash, pqRequired, recordPqAssertion, startPqLeg } from "../src/passkey/pqLeg.js";
import { markDemoLedger, pqLegRefusal, pqPolicyOn } from "../src/passkey/pqLegGuard.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal, onlyTightens } from "../src/policy/approvals.js";
import { applyCompanyDefaults, CLOUD_COMPANY_DEFAULTS, companyDefaultsFor, isDemoCompany, SYSTEM_DEFAULT_EVENT, TEST_RUN_DEFAULTS, TRY_DEMO_DEFAULTS } from "../src/policy/companyDefaults.js";
import { PQ_REQUIRED_KEY } from "../src/policy/pqPolicyRule.js";
import { loosens } from "../src/policy/loosens.js";
import { policyValue } from "../src/policy/rules.js";
import { policyChangeRecords } from "../src/policy/signedPolicyValue.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { audit } from "../src/audit/log.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { SoftLeg } from "./support/pqLeg.js";
import { ADMIN_TOKEN, ORIGIN as CLOUD_ORIGIN, RP as CLOUD_RP, TEST_CLOUD_DEFAULTS, testCloud, type TestCloud } from "./support/cloud.js";

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const C = { origin: ORIGIN, rpId: RP };
const t0 = new Date("2026-12-10T09:00:00Z");
const at = (min: number) => new Date(t0.getTime() + min * 60_000);
/** After a real company's 10-minute cancel window (one of Purser Cloud's defaults), so only the approval decides. */
const RUN_AT = at(20);
const REAL = "t_northwind1";
const DEMO = "t_try_ab12cd34ef567890";

let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `pqd-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
const refundTerms = (id: string, total: string): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: at(600).toISOString().replace(/\.\d{3}Z$/, "Z"), total });
function propose(db: DB, id: string, total = "0.60"): string {
  const terms = refundTerms(id, total);
  createProposal(db, { terms, createdBy: "support" }, t0);
  return termsHash(terms);
}
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
type Co = { db: DB; hw: FakeAuthenticator; counter: number };

/** A person's approval passkey (ES256), enrolled and confirmed. `label`: another person of the company. */
async function enrol(db: DB, label = "max"): Promise<Co> {
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, label === "max" ? C : { ...C, addPerson: label }, t0);
  await processRegistration(db, item("registration", { code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  return { db, hw, counter: 0 };
}

/**
 * A company as Purser Cloud's engine starts it, with the CFO's passkey: `tenantId` alone decides whose defaults, and
 * whether the ledger is the demo's (src/engine/host.ts marks it so from EngineDeps.demoCompany).
 */
async function company(tenantId: string): Promise<Co> {
  const db = openDb(":memory:");
  if (isDemoCompany(tenantId)) markDemoLedger(db);
  applyCompanyDefaults(db, companyDefaultsFor(tenantId), t0);
  return enrol(db);
}

/**
 * A company made before hybrid approvals were any default (it had an approval key before, so its first passkey of
 * this version is not a new company's): no requirement, until its engine's next start writes Purser Cloud's defaults.
 */
async function existing(): Promise<Co> {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, transports, rp_id, origin, label, aaguid, registration_json, enrolled_at, status) VALUES ('old-key-0001', 'AA', 0, NULL, ?, ?, 'max', NULL, '{}', ?, 'REVOKED')").run(RP, ORIGIN, t0.toISOString());
  return enrol(db);
}

/** Binds `leg` to `c`'s passkey: both keys over the binding (and an active leg's vouch when given). */
async function bind(c: Co, leg: SoftLeg, vouch?: SoftLeg) {
  const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
  const credential = await leg.register({ challenge: w.challenge, ...C });
  const ch = challengeFor(pqBindHash(c.hw.credentialId, leg.id, leg.spkiSha256));
  const out = await finishPqLeg(c.db, {
    partner: c.hw.credentialId, credential,
    partner_binding: c.hw.sign({ challenge: ch, ...C, counter: ++c.counter }),
    pq_binding: await leg.sign({ challenge: ch, ...C }),
    ...(vouch ? { vouch: await vouch.sign({ challenge: ch, ...C }) } : {}),
  }, t0);
  if (!out.ok) throw new Error(`the leg did not bind: ${out.reason}`);
}

/** The engine's approval (src/engine/host.ts approve): the leg checked, the passkey's approval, the leg's signature stored. */
async function approve(c: Co, id: string, hash: string, s: { hw?: AuthenticationResponseJSON; pq?: AuthenticationResponseJSON }) {
  const keyId = s.hw?.id ?? s.pq?.id ?? null;
  const leg = await checkPqLeg(c.db, { keyId, termsSha256: hash, pq: s.pq });
  if (!leg.ok) return { status: "refused", message: leg.reason };
  const out = await processAssertion(c.db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: s.hw ?? s.pq }, id), t0);
  if (out.status === "approved" && leg.leg) recordPqAssertion(c.db, { proposalId: id, termsSha256: hash, leg: leg.leg, pq: s.pq, counter: leg.counter }, t0);
  return out;
}

/** A CFO-signed policy change of one key: proposed, approved with the passkey (and its leg when given), run. */
async function signedChange(c: Co, key: string, to: string, leg?: SoftLeg) {
  const p = proposePolicyChange(c.db, { changes: [{ key, to }], reason: `the CFO sets ${key} to ${to}`, ttlMs: 3_600_000 }, "human", t0);
  const ch = { challenge: challengeFor(p.terms_sha256), ...C };
  const out = await approve(c, p.proposal_id, p.terms_sha256, { hw: c.hw.sign({ ...ch, counter: ++c.counter }), ...(leg ? { pq: await leg.sign(ch) } : {}) });
  if (out.status !== "approved") return { approved: false as const, out };
  executePolicyChange(c.db, p.proposal_id, RUN_AT);
  return { approved: true as const, proposalId: p.proposal_id };
}

describe("the default, by kind of company (companyDefaultsFor, the one place)", () => {
  it("a real company starts with approval.pq_required on, labelled as Purser Cloud's default; the demo with it on too (21 Dec 2026), labelled as the demo's", () => {
    expect(CLOUD_COMPANY_DEFAULTS.values[PQ_REQUIRED_KEY]).toBe("on");
    expect(TRY_DEMO_DEFAULTS.values[PQ_REQUIRED_KEY]).toBe("on");
    // A test run's own values do not decide it: their companies keep the ledger's own rule (on from the first passkey).
    expect(TEST_RUN_DEFAULTS.values[PQ_REQUIRED_KEY]).toBeUndefined();
    expect(TEST_CLOUD_DEFAULTS.values[PQ_REQUIRED_KEY]).toBeUndefined();
    const real = openDb(":memory:");
    applyCompanyDefaults(real, companyDefaultsFor(REAL), t0);
    expect(policyValue(real, PQ_REQUIRED_KEY)).toBe("on");
    const rec = JSON.parse((real.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ?").get(SYSTEM_DEFAULT_EVENT, PQ_REQUIRED_KEY) as { payload_json: string }).payload_json) as { value: string; label: string };
    expect(rec).toEqual({ key: PQ_REQUIRED_KEY, value: "on", label: expect.stringMatching(/Purser Cloud's secure default/) });
    expect(pqPolicyOn(real)).toBe(true);
    // Read from the hash-chained record: deleting the settings row lifts nothing.
    real.prepare("DELETE FROM settings WHERE key = ?").run(PQ_REQUIRED_KEY);
    expect(pqPolicyOn(real)).toBe(true);
    const demo = openDb(":memory:");
    applyCompanyDefaults(demo, companyDefaultsFor(DEMO), t0);
    expect(policyValue(demo, PQ_REQUIRED_KEY)).toBe("on");
    expect(pqPolicyOn(demo)).toBe(true);
  });

  it("a real company with no post-quantum key at all is not locked out: its passkey alone approves and the guard runs it", async () => {
    const c = await company(REAL);
    expect([pqPolicyOn(c.db), pqRequired(c.db)]).toEqual([true, false]);
    const hash = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter }) })).toMatchObject({ status: "approved" });
    beginExecution(c.db, "P-0001", undefined, RUN_AT);
    expect(status(c.db, "P-0001")).toBe("EXECUTING");
  });

  // 21 Dec 2026 (the owner: "face id combined with pqc was the thing"): the demo asks both signatures from the moment a
  // visitor's browser has made the second key; a browser that cannot make one approves with its passkey alone, and the
  // page says so (test/home-demo.test.ts).
  it("a /try demo company with a leg bound needs it: ES256 alone is refused, nothing runs", async () => {
    const c = await company(DEMO);
    await bind(c, new SoftLeg());
    expect([pqPolicyOn(c.db), pqRequired(c.db)]).toEqual([true, true]);
    expect(hybridPolicyOf(c.db)).toMatchObject({ on: true, enforced: true });
    const hash = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter }) })).toMatchObject({ status: "refused" });
    expect(() => beginExecution(c.db, "P-0001", undefined, RUN_AT)).toThrow();
    expect(status(c.db, "P-0001")).not.toBe("EXECUTING");
  });

  it("a /try demo company without a leg (a browser that cannot make one): its passkey alone approves and runs", async () => {
    const c = await company(DEMO);
    expect([pqPolicyOn(c.db), pqRequired(c.db)]).toEqual([true, false]);
    const hash = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter }) })).toMatchObject({ status: "approved" });
    beginExecution(c.db, "P-0001", undefined, RUN_AT);
    expect(status(c.db, "P-0001")).toBe("EXECUTING");
  });
});

describe("an existing company (made before the default) with a post-quantum key: required from its engine's next start", () => {
  /** Before the migration: a leg bound while nothing required it; an approval by the passkey alone. Then the engine starts. */
  async function migrated() {
    const c = await existing();
    const leg = new SoftLeg();
    await bind(c, leg);
    expect(pqRequired(c.db)).toBe(false);
    // Approved with ES256 alone while the company did not require the leg: it has not run yet.
    const before = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", before, { hw: c.hw.sign({ challenge: challengeFor(before), ...C, counter: ++c.counter }) })).toMatchObject({ status: "approved" });
    // The engine's next start (cloud/src/engine/hostWorker.ts): Purser Cloud's defaults where it has no value yet.
    expect(applyCompanyDefaults(c.db, companyDefaultsFor(REAL), at(1))).toContain(PQ_REQUIRED_KEY);
    return { ...c, leg, before };
  }

  it("required: the policy says so, as Purser Cloud's default, in force since its leg", async () => {
    const c = await migrated();
    expect(pqRequired(c.db)).toBe(true);
    expect(hybridPolicyOf(c.db)).toMatchObject({ on: true, enforced: true, how: expect.stringMatching(/Purser Cloud's default/) });
  });

  it("only the ES256 leg: refused at the approval, and an approval made with it alone does not run at the execution guard", async () => {
    const c = await migrated();
    const hash = propose(c.db, "P-0002");
    const hw = c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter });
    expect(await approve(c, "P-0002", hash, { hw })).toMatchObject({ status: "refused", message: expect.stringMatching(/the post-quantum one is missing/) });
    expect(status(c.db, "P-0002")).toBe("PENDING_APPROVAL");
    // The approval of P-0001 stands on the passkey alone: the guard refuses it before any transfer, and it stays approved.
    expect(pqLegRefusal(c.db, "P-0001", c.before, true)).toMatch(/no post-quantum signature of the key bound to passkey/);
    expect(() => beginExecution(c.db, "P-0001", undefined, RUN_AT)).toThrow(/no post-quantum signature of the key bound to passkey/);
    expect(status(c.db, "P-0001")).toBe("APPROVED");
  });

  it("the post-quantum leg over other terms (one cent apart): refused at the approval and at the execution guard", async () => {
    const c = await migrated();
    const hash = propose(c.db, "P-0002");
    const hw = c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter });
    const cent = await c.leg.sign({ challenge: challengeFor(termsHash(refundTerms("P-0002", "0.61"))), ...C });
    expect(await approve(c, "P-0002", hash, { hw, pq: cent })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify over these terms/) });
    expect(status(c.db, "P-0002")).toBe("PENDING_APPROVAL");
    // A leg signature over other terms stored beside a passkey approval (a writer of the database): the guard re-verifies.
    const out = await processAssertion(c.db, item("assertion", { proposal_id: "P-0002", terms_sha256: hash, credential: hw }, "P-0002"), t0);
    expect(out).toMatchObject({ status: "approved" });
    const leg = c.db.prepare("SELECT * FROM pq_legs WHERE status = 'ACTIVE'").get() as Parameters<typeof recordPqAssertion>[1]["leg"];
    recordPqAssertion(c.db, { proposalId: "P-0002", termsSha256: hash, leg, pq: cent, counter: leg.counter + 1 }, t0);
    expect(() => beginExecution(c.db, "P-0002", undefined, RUN_AT)).toThrow(/does not verify over the exact terms/);
    expect(status(c.db, "P-0002")).toBe("APPROVED");
  });

  it("an approver with no post-quantum key: refused with a reason that says so, at the approval and at the guard; never a silent fallback", async () => {
    const c = await migrated();
    const ann = await enrol(c.db, "ann");
    const hash = propose(c.db, "P-0002");
    const sig = ann.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++ann.counter });
    expect(await approve(ann, "P-0002", hash, { hw: sig })).toMatchObject({ status: "refused", message: expect.stringMatching(/this passkey has no post-quantum key bound/) });
    // Her passkey's approval stored without the engine's check (an older engine, a writer of the database): the guard says why.
    expect(await processAssertion(c.db, item("assertion", { proposal_id: "P-0002", terms_sha256: hash, credential: sig }, "P-0002"), t0)).toMatchObject({ status: "approved" });
    expect(() => beginExecution(c.db, "P-0002", undefined, RUN_AT)).toThrow(/passkey [\w-]{8} has no post-quantum key bound, and this company requires one/);
    expect(status(c.db, "P-0002")).toBe("APPROVED");
  });

  it("both legs valid over the exact terms: approved, the guard runs it, and once", async () => {
    const c = await migrated();
    const hash = propose(c.db, "P-0002");
    const ch = { challenge: challengeFor(hash), ...C };
    expect(await approve(c, "P-0002", hash, { hw: c.hw.sign({ ...ch, counter: ++c.counter }), pq: await c.leg.sign(ch) })).toMatchObject({ status: "approved" });
    expect(pqLegRefusal(c.db, "P-0002", hash, true)).toBeNull();
    expect(beginExecution(c.db, "P-0002", undefined, RUN_AT)).toEqual(refundTerms("P-0002", "0.60"));
    expect(status(c.db, "P-0002")).toBe("EXECUTING");
    // Never twice: a second begin of the same approval is refused.
    expect(() => beginExecution(c.db, "P-0002", undefined, RUN_AT)).toThrow();
  });

  it("a company made before with no post-quantum key at all is not locked out after the migration", async () => {
    const c = await existing();
    applyCompanyDefaults(c.db, companyDefaultsFor(REAL), at(1));
    expect([pqPolicyOn(c.db), pqRequired(c.db)]).toEqual([true, false]);
    const hash = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter }) })).toMatchObject({ status: "approved" });
    beginExecution(c.db, "P-0001", undefined, RUN_AT);
    expect(status(c.db, "P-0001")).toBe("EXECUTING");
  });
});

describe("loosening it: the CFO's recorded exception, with the passkey (and the leg while in force), audited", () => {
  it("turning the written default off is a loosening; it cannot ride the phone's tighten-only path", () => {
    expect(loosens({ key: PQ_REQUIRED_KEY, from: "on", to: "off" })).toBe(true);
    expect(loosens({ key: PQ_REQUIRED_KEY, from: "off", to: "on" })).toBe(false);
    const terms = { schema: TERMS_SCHEMA, kind: "policy_change", changes: [{ key: PQ_REQUIRED_KEY, from: "on", to: "off" }] };
    expect(onlyTightens(JSON.stringify(terms))).toBe(false);
    expect(onlyTightens(JSON.stringify({ ...terms, changes: [{ key: PQ_REQUIRED_KEY, from: "off", to: "on" }] }))).toBe(true);
  });

  it("an unsigned off, a forged policy.changed row, a typed approval or the passkey without the leg lift nothing; the signed change with both does, audited", async () => {
    const c = await company(REAL);
    const leg = new SoftLeg();
    await bind(c, leg);
    expect(pqRequired(c.db)).toBe(true);
    // A writer of the database: the settings row, a forged policy.changed row, the defaults' own row: nothing lifts it.
    c.db.prepare("UPDATE settings SET value = 'off' WHERE key = ?").run(PQ_REQUIRED_KEY);
    audit(c.db, "human", "policy.changed", PQ_REQUIRED_KEY, { key: PQ_REQUIRED_KEY, label: "x", from: "on", to: "off", proposal_id: "P-9999" }, t0);
    audit(c.db, "system", SYSTEM_DEFAULT_EVENT, PQ_REQUIRED_KEY, { key: PQ_REQUIRED_KEY, value: "off", label: TRY_DEMO_DEFAULTS.label }, t0);
    expect(pqRequired(c.db)).toBe(true);
    c.db.prepare("UPDATE settings SET value = 'on' WHERE key = ?").run(PQ_REQUIRED_KEY);
    // The passkey alone (no leg) cannot approve the loosening while the requirement is in force.
    expect(await signedChange(c, PQ_REQUIRED_KEY, "off")).toMatchObject({ approved: false, out: { status: "refused" } });
    expect(pqRequired(c.db)).toBe(true);
    // The CFO's passkey and leg over the exact change: lifted, and recorded as a signed policy change.
    const done = await signedChange(c, PQ_REQUIRED_KEY, "off", leg);
    expect(done).toMatchObject({ approved: true });
    expect(pqRequired(c.db)).toBe(false);
    expect(policyValue(c.db, PQ_REQUIRED_KEY)).toBe("off");
    const recs = policyChangeRecords(c.db, PQ_REQUIRED_KEY);
    expect(recs.at(-1)).toMatchObject({ to: "off", signed: true, proposal_id: (done as { proposalId: string }).proposalId });
    // The engine's next start writes nothing over the CFO's exception.
    expect(applyCompanyDefaults(c.db, companyDefaultsFor(REAL), at(30))).not.toContain(PQ_REQUIRED_KEY);
    expect(pqRequired(c.db)).toBe(false);
    // With it off, the passkey alone approves and runs again.
    const hash = propose(c.db, "P-0050");
    expect(await approve(c, "P-0050", hash, { hw: c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter }) })).toMatchObject({ status: "approved" });
  });
});

describe("a writer of the database keeps nothing off (money-path review of X-PLAN-029)", () => {
  it("an unsigned \"off\" planted before the engine starts: the default is written over it, and once a leg binds ES256 alone is refused at the approval and at the guard", async () => {
    const c = await existing();
    c.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'off', ?)").run(PQ_REQUIRED_KEY, t0.toISOString());
    expect(applyCompanyDefaults(c.db, companyDefaultsFor(REAL), at(1))).toContain(PQ_REQUIRED_KEY);
    expect(policyValue(c.db, PQ_REQUIRED_KEY)).toBe("on");
    expect(pqPolicyOn(c.db)).toBe(true);
    // A second start writes nothing more.
    expect(applyCompanyDefaults(c.db, companyDefaultsFor(REAL), at(2))).not.toContain(PQ_REQUIRED_KEY);
    // Planted again after the default: the next start writes "on" again; the record already holds it on regardless.
    c.db.prepare("UPDATE settings SET value = 'off' WHERE key = ?").run(PQ_REQUIRED_KEY);
    expect(pqPolicyOn(c.db)).toBe(true);
    expect(applyCompanyDefaults(c.db, companyDefaultsFor(REAL), at(3))).toContain(PQ_REQUIRED_KEY);
    await bind(c, new SoftLeg());
    expect(pqRequired(c.db)).toBe(true);
    const hash = propose(c.db, "P-0001");
    const hw = c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter });
    expect(await approve(c, "P-0001", hash, { hw })).toMatchObject({ status: "refused", message: expect.stringMatching(/the post-quantum one is missing/) });
    // The same signature stored without the engine's check: the guard refuses it before any transfer.
    expect(await processAssertion(c.db, item("assertion", { proposal_id: "P-0001", terms_sha256: hash, credential: hw }, "P-0001"), t0)).toMatchObject({ status: "approved" });
    expect(() => beginExecution(c.db, "P-0001", undefined, RUN_AT)).toThrow(/no post-quantum signature of the key bound to passkey/);
    expect(status(c.db, "P-0001")).toBe("APPROVED");
  });

  it("the CFO's own old \"off\", since taken back, written into the log a second time: ES256 alone is still refused at the guard; a new signed \"off\" lifts it", async () => {
    const c = await company(REAL);
    const leg = new SoftLeg();
    await bind(c, leg);
    const off = await signedChange(c, PQ_REQUIRED_KEY, "off", leg);
    if (!off.approved) throw new Error("the CFO's change did not run");
    expect(await signedChange(c, PQ_REQUIRED_KEY, "on")).toMatchObject({ approved: true });
    expect(pqRequired(c.db)).toBe(true);
    // Everything the first change left behind, copied: its audit row, word for word, and the settings row.
    audit(c.db, "human", "policy.changed", PQ_REQUIRED_KEY, { key: PQ_REQUIRED_KEY, label: "x", from: "on", to: "off", proposal_id: off.proposalId }, at(30));
    c.db.prepare("UPDATE settings SET value = 'off' WHERE key = ?").run(PQ_REQUIRED_KEY);
    expect(policyChangeRecords(c.db, PQ_REQUIRED_KEY).map((r) => [r.to, r.signed])).toEqual([["off", true], ["on", true], ["off", false]]);
    const hash = propose(c.db, "P-0060");
    const hw = c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter });
    expect(await approve(c, "P-0060", hash, { hw })).toMatchObject({ status: "refused", message: expect.stringMatching(/the post-quantum one is missing/) });
    expect(await processAssertion(c.db, item("assertion", { proposal_id: "P-0060", terms_sha256: hash, credential: hw }, "P-0060"), t0)).toMatchObject({ status: "approved" });
    expect(() => beginExecution(c.db, "P-0060", undefined, RUN_AT)).toThrow(/no post-quantum signature of the key bound to passkey/);
    expect(status(c.db, "P-0060")).toBe("APPROVED");
    // The CFO's own new change, signed with both keys, still switches it off.
    c.db.prepare("UPDATE settings SET value = 'on' WHERE key = ?").run(PQ_REQUIRED_KEY);
    expect(await signedChange(c, PQ_REQUIRED_KEY, "off", leg)).toMatchObject({ approved: true });
    expect(beginExecution(c.db, "P-0060", undefined, RUN_AT)).toEqual(refundTerms("P-0060", "0.60"));
  });

  it("a forged demo-labelled \"off\" row does not make a real company's ledger the demo's: its first passkey still switches the requirement on", async () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'off', ?)").run(PQ_REQUIRED_KEY, t0.toISOString());
    audit(db, "system", SYSTEM_DEFAULT_EVENT, PQ_REQUIRED_KEY, { key: PQ_REQUIRED_KEY, value: "off", label: TRY_DEMO_DEFAULTS.label }, t0);
    expect(pqPolicyOn(db)).toBe(false);
    await enrol(db);
    expect(pqPolicyOn(db)).toBe(true);
  });
});

describe("through Purser Cloud's own engine factory (cloud/src/engine/node.ts, Purser Cloud's own defaults)", () => {
  const ledgers = new Map<string, DB>();
  let c: TestCloud;
  const cc = { origin: CLOUD_ORIGIN, rpId: CLOUD_RP };
  beforeAll(() => { c = testCloud({ engine: true, secureDefaults: true, tryIt: { claude: false }, onLedger: (tenantId, db) => { ledgers.set(tenantId, db); } }); });
  afterAll(() => c.close());

  /** The company's first approval passkey, over the engine's own routes; answers its "require hybrid approvals". */
  async function firstPasskey(session: string): Promise<{ on: boolean; enforced: boolean }> {
    const hw = new FakeAuthenticator();
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: session });
    const fin = await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: st.json.code, credential: hw.register({ challenge: st.json.challenge as string, ...cc }) } });
    expect(fin.status, JSON.stringify(fin.json)).toBe(200);
    return (await c.req("GET", "/v1/engine", { key: session })).json.require_hybrid as { on: boolean; enforced: boolean };
  }

  it("a real company's engine starts with the requirement on, labelled as Purser Cloud's default; in force from its first leg", async () => {
    const A = await c.tenant("northwind");
    expect(isDemoCompany(A.id)).toBe(false);
    expect((await c.req("GET", "/v1/engine", { key: A.session })).status).toBe(200);
    const db = ledgers.get(A.id)!;
    expect(policyValue(db, PQ_REQUIRED_KEY)).toBe("on");
    const rec = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ?").get(SYSTEM_DEFAULT_EVENT, PQ_REQUIRED_KEY) as { payload_json: string }).payload_json) as { label: string };
    expect(rec.label).toMatch(/Purser Cloud's secure default/);
    expect(await firstPasskey(A.session)).toMatchObject({ on: true, enforced: false });
  });

  it("a /try visitor's test company starts with it on, in force only once the visitor's second key is made", async () => {
    expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
    const st = await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": "198.51.100.29" } });
    expect(st.status, JSON.stringify(st.json)).toBe(201);
    const tenant = st.json.tenant as string;
    expect(isDemoCompany(tenant)).toBe(true);
    expect((await c.req("GET", "/v1/engine", { key: st.json.session as string })).status).toBe(200);
    expect(policyValue(ledgers.get(tenant)!, PQ_REQUIRED_KEY)).toBe("on");
    expect(await firstPasskey(st.json.session as string)).toMatchObject({ on: true, enforced: false });
    expect(pqRequired(ledgers.get(tenant)!)).toBe(false);
  });
});
