// What turns hybrid approvals on, and who may bind a post-quantum leg, where the company's approver-key log is on
// (src/passkey/pqLegGuard.ts countingLegs, src/passkey/pqLeg.ts legPartnerRefusal, src/keylog/log.ts keyLogLegNotCfos and
// keyLogLegBindRefusal). The approval model (formal/ApprovalGuard.tla, TenantHybrid) makes a tenant hybrid only with a
// hybrid key the CFO endorsed; before this, the first leg bound by anyone did it, so a key enrolled on an operator's
// word could bind the company's first leg and leave the CFO's classical key approving nothing (formal-bindings, keylog
// vectors). Refusals: an operator's key binds no leg (cooling off or cooled off; revoked between the window and the
// binding, also at the commit); its leg, bound before this rule, never turns hybrid on. Fail closed, a leg counts unless
// the verified log positively shows it bound to such a key: with the log off, not verifying, rolled back before the
// CFO's key, lacking the leg, a partner whose enrolment the replay finds a problem with, a record naming no passkey or
// with a time that cannot be read. Revocation is judged by log order, not by the times entries carry. Success: the
// CFO's endorsed key's leg (and an adopted key's) turns hybrid on, and the classical approval is refused; a recovered
// CFO endorses a key whose leg approves (one hop).
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { canonicalJson, endorsementHash, entryBytes, KeyLogEntry } from "../src/keylog/entry.js";
import { keyLogSignerFromSeed, signTreeHead } from "../src/keylog/head.js";
import { leafHashOf, rootOf } from "../src/keylog/merkle.js";
import { logEnrolment, logLegEnrolment, logRevocation } from "../src/keylog/hooks.js";
import { adoptActiveKeys, useKeyLog, verifiedKeyLog, type KeyLogAlarm } from "../src/keylog/log.js";
import { audit } from "../src/audit/log.js";
import { hybridPolicyOf, HYBRID_NOT_ON } from "../src/passkey/pqLegGuard.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment, passkeyById } from "../src/passkey/ledger.js";
import { processRegistration } from "../src/passkey/process.js";
import { confirmLegRecovery, requestLegRecovery } from "../src/passkey/pqLegRecovery.js";
import { completeLegBinding, ensurePqLegTables, finishPqLeg, legById, pqBindHash, pqRequired, PQ_AUTHENTICATOR_AAGUID, recordPqAssertion, startPqLeg } from "../src/passkey/pqLeg.js";
import { assertionSha256, challengeFor } from "../src/passkey/webauthn.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { beginExecution, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { SoftLeg } from "./support/pqLeg.js";

const RP = "keylog-legs.example";
const C = { origin: `https://${RP}`, rpId: RP };
const NOW = new Date("2026-12-04T10:00:00Z");
const hour = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
let n = 0;

/** A passkey through the real ceremony (sealed): the first key, or another person's. */
async function enrol(db: DB, label: string, at: Date, addPerson = false, replace = false): Promise<FakeAuthenticator> {
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { ...C, ...(addPerson ? { addPerson: label } : {}), ...(replace ? { replace: true } : {}) }, at);
  const credential = hw.register({ challenge: window.challenge, ...C });
  const r = await processRegistration(db, { ticket: `kl-${++n}`, kind: "registration", proposal_id: null, body: JSON.stringify({ code, credential }), received_at: at.toISOString() }, { label }, at);
  expect(r.status).toBe("pending");
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), at);
  return hw;
}

/** A company with its key log on and the CFO's key (max) logged as the log's first key, 100 hours ago (or `at`). */
async function company(at = hour(100)): Promise<{ db: DB; cfo: FakeAuthenticator; alarms: KeyLogAlarm[]; relog: (lastSeen: { size: number; root: string } | null) => void }> {
  const db = openDb(":memory:");
  const cfo = await enrol(db, "max", at);
  const { alarms, relog } = logOn(db, at);
  return { db, cfo, alarms, relog };
}

/** Switches the key log on for `db` (a log key from a fixed test seed), its keys adopted at `at`. */
const signer = keyLogSignerFromSeed(Buffer.alloc(32, 9), "1e".repeat(16));
function logOn(db: DB, at: Date): { alarms: KeyLogAlarm[]; relog: (lastSeen: { size: number; root: string } | null) => void } {
  const alarms: KeyLogAlarm[] = [];
  const relog = (lastSeen: { size: number; root: string } | null) => useKeyLog(db, { tenantId: "t_legs", logId: signer.logId, pinned: signer, signer, lastSeen, onAlarm: (a) => alarms.push(a) });
  relog(null);
  adoptActiveKeys(db, at);
  return { alarms, relog };
}

/**
 * A leg bound to `hw` before operator keys were refused one: its row, its pq_leg.enrolled audit row and its key-log
 * entry (a pq_approval_key on the engine's pq_bound word), as completeLegBinding wrote them then.
 */
function legacyLeg(db: DB, hw: FakeAuthenticator, at: Date): SoftLeg {
  const leg = new SoftLeg(-49);
  ensurePqLegTables(db);
  const cose = Buffer.from(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 7], [3, -49], [-1, leg.publicKey]]))).toString("base64url");
  db.transaction(() => {
    db.prepare(`INSERT INTO pq_legs (credential_id, partner_credential_id, public_key, spki_sha256, alg, aaguid, counter, rp_id, origin, label, binding_json, enrolled_at, status)
      VALUES (?, ?, ?, ?, -49, ?, 0, ?, ?, 'anna', '{}', ?, 'ACTIVE')`).run(leg.id, hw.credentialId, cose, leg.spkiSha256, PQ_AUTHENTICATOR_AAGUID, RP, C.origin, at.toISOString());
    audit(db, "human", "pq_leg.enrolled", leg.id, { partner: hw.credentialId, requirement: "on" }, at);
    logLegEnrolment(db, { credential_id: leg.id, public_key: cose, rp_id: RP, origin: C.origin, partner: hw.credentialId }, at);
  })();
  return leg;
}

/** Another person's key, logged on an operator's word (a second owner's co-signature) with a 72-hour cooling-off. */
async function operatorKey(db: DB, at: Date): Promise<FakeAuthenticator> {
  const hw = await enrol(db, "anna", at, true);
  db.transaction(() => logEnrolment(db, { credential_id: hw.credentialId, replaces: null, how: "cosigned", by: "an operator", notBefore: new Date(at.getTime() + 72 * 3_600_000).toISOString() }, at))();
  return hw;
}

/** Another person's key, endorsed by the CFO's active key (its signature over the new key's id and fingerprint). */
async function endorsedKey(db: DB, cfo: FakeAuthenticator, at: Date): Promise<FakeAuthenticator> {
  const hw = await enrol(db, "carla", at, true);
  const endorsement = cfo.sign({ challenge: challengeFor(endorsementHash(hw.credentialId, hw.spkiSha256)), ...C, counter: ++n });
  db.transaction(() => logEnrolment(db, { credential_id: hw.credentialId, replaces: null, how: "endorsed", by: null, endorsement, notBefore: null }, at))();
  return hw;
}

/** Binds a leg to `hw` the real way; the outcome of finishPqLeg. */
async function bind(db: DB, hw: FakeAuthenticator, leg: SoftLeg, at: Date) {
  const w = startPqLeg(db, { partner: hw.credentialId, ...C }, at);
  const ch = challengeFor(pqBindHash(hw.credentialId, leg.id, leg.spkiSha256));
  return finishPqLeg(db, { partner: hw.credentialId, credential: await leg.register({ challenge: w.challenge, ...C }), partner_binding: hw.sign({ challenge: ch, ...C, counter: ++n }), pq_binding: await leg.sign({ challenge: ch, ...C }) }, at);
}

/** An invoice payment approved with `hw`'s passkey signature over its exact terms (and `leg`'s, when given). */
async function approved(db: DB, hw: FakeAuthenticator, leg: SoftLeg | null): Promise<string> {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-12-04T11:00:00Z", amount: "12.00", currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}` } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, NOW);
  const sha = termsHash(terms);
  const es = hw.sign({ challenge: challengeFor(sha), ...C, counter: ++n });
  db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
  db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'max (passkey)', 'passkey', ?, ?)").run(id, sha, sha.slice(0, 8), NOW.toISOString());
  db.prepare("INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?)")
    .run(assertionSha256(es), id, es.id, sha, JSON.stringify(es), n, NOW.toISOString());
  if (leg) {
    const row = legById(db, leg.id)!;
    recordPqAssertion(db, { proposalId: id, termsSha256: sha, leg: row, pq: await leg.sign({ challenge: challengeFor(sha), ...C }), counter: row.counter + 1 }, NOW);
  }
  return id;
}

const OPERATOR_BINDS_NOTHING = /does not hold as the CFO's and active: approval key .* was enrolled on an operator's word \(cosigned\), not by the CFO/;
const HYBRID_REFUSED = /approved by passkey, but no post-quantum signature of the key bound to passkey .* is stored for these terms/;

describe("an operator-enrolled key binds no post-quantum leg, with the key log on", () => {
  it("still cooling off: refused at the start, nothing open; the tenant stays classical", async () => {
    const { db, cfo } = await company();
    const anna = await operatorKey(db, hour(1));
    expect(() => startPqLeg(db, { partner: anna.credentialId, ...C }, NOW)).toThrow(/does not hold as the CFO's and active: approval key .* was enrolled on an operator's word and approves nothing before 2026-12-07T09:00:00.000Z/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM pq_leg_windows").get()).toEqual({ n: 0 });
    expect(pqRequired(db)).toBe(false);
    const id = await approved(db, cfo, null);
    expect(() => beginExecution(db, id, () => {}, NOW)).not.toThrow();
  });

  it("cooled off: refused too, so it can neither turn hybrid on nor hold the vouch the CFO's first leg would need", async () => {
    const { db, cfo } = await company();
    const anna = await operatorKey(db, hour(80));
    expect(() => startPqLeg(db, { partner: anna.credentialId, ...C }, hour(1))).toThrow(OPERATOR_BINDS_NOTHING);
    expect(pqRequired(db)).toBe(false);
    // The CFO's own first leg binds without anyone's vouch.
    expect(await bind(db, cfo, new SoftLeg(-49), hour(0.5))).toMatchObject({ ok: true });
    expect(pqRequired(db)).toBe(true);
  });

  it("the CFO's key revoked in the log between the window and the binding: the binding is refused, nothing stored", async () => {
    const { db: db2, cfo } = await company();
    const leg = new SoftLeg(-49);
    const w = startPqLeg(db2, { partner: cfo.credentialId, ...C }, hour(1));
    db2.transaction(() => logRevocation(db2, { credential_id: cfo.credentialId, how: "own", by: "max" }, hour(0.99)))();
    const ch = challengeFor(pqBindHash(cfo.credentialId, leg.id, leg.spkiSha256));
    const r = await finishPqLeg(db2, { partner: cfo.credentialId, credential: await leg.register({ challenge: w.challenge, ...C }), partner_binding: cfo.sign({ challenge: ch, ...C, counter: ++n }), pq_binding: await leg.sign({ challenge: ch, ...C }) }, hour(0.98));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/does not hold as the CFO's and active: approval key .* was revoked in the key log/) as string });
    expect(legById(db2, leg.id)).toBeNull();
    expect(pqRequired(db2)).toBe(false);
  });
});

describe("a leg of an operator's key, bound before this rule, never turns hybrid on", () => {
  it("the CFO's classical key still approves; recorded once (an audit row) and the owners are told (an alarm)", async () => {
    const { db, cfo, alarms } = await company();
    const anna = await operatorKey(db, hour(80));
    legacyLeg(db, anna, hour(2));
    expect(pqRequired(db)).toBe(false);
    expect(pqRequired(db)).toBe(false);
    const rows = db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ?").all(HYBRID_NOT_ON) as { subject: string; payload_json: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.subject).toBe("approval.pq_required");
    // Known by the SHA-256 of the sorted leg ids, so a redacted payload never makes it write again.
    expect(JSON.parse(rows[0]!.payload_json)).toMatchObject({ legs_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string, legs: 1 });
    expect(alarms.filter((a) => a.kind === "hybrid_not_on")).toHaveLength(1);
    const id = await approved(db, cfo, null);
    expect(beginExecution(db, id, () => {}, NOW)).toMatchObject({ proposal_id: id });
    expect(hybridPolicyOf(db)).toMatchObject({ on: true, enforced: false, since: null });
  });
});

describe("fail closed: a leg counts unless the verified log positively shows it bound to an operator's key", () => {
  it("with the key log off, every leg counts", async () => {
    const db = openDb(":memory:");
    const max = await enrol(db, "max", hour(100));
    expect(await bind(db, max, new SoftLeg(-49), hour(1))).toMatchObject({ ok: true });
    expect(pqRequired(db)).toBe(true);
  });

  it("a leg bound before the log was switched on (the log holds neither it nor its passkey) counts", async () => {
    const db = openDb(":memory:");
    const max = await enrol(db, "max", hour(100));
    expect(await bind(db, max, new SoftLeg(-49), hour(50))).toMatchObject({ ok: true });
    db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(max.credentialId);
    await enrol(db, "max", hour(40), false, true);
    logOn(db, hour(10));
    expect(pqRequired(db)).toBe(true);
  });

  it("a leg the log does not hold (written into the ledger) counts, even beside an operator's key", async () => {
    const { db } = await company();
    const anna = await operatorKey(db, hour(80));
    ensurePqLegTables(db);
    db.prepare(`INSERT INTO pq_legs (credential_id, partner_credential_id, public_key, spki_sha256, alg, aaguid, counter, rp_id, origin, label, binding_json, enrolled_at, status)
      VALUES ('written-in-leg', ?, 'x', 'y', -49, ?, 0, ?, ?, 'anna', '{}', ?, 'ACTIVE')`).run(anna.credentialId, PQ_AUTHENTICATOR_AAGUID, RP, C.origin, hour(0.5).toISOString());
    expect(pqRequired(db)).toBe(true);
  });

  it("a record naming no passkey counts, and so does one whose time cannot be read", async () => {
    const a = await company();
    legacyLeg(a.db, await operatorKey(a.db, hour(80)), hour(2));
    expect(pqRequired(a.db)).toBe(false);
    audit(a.db, "human", "pq_leg.enrolled", "a-leg-of-no-one", { requirement: "on" }, hour(1));
    expect(pqRequired(a.db)).toBe(true);
    const b = await company();
    legacyLeg(b.db, await operatorKey(b.db, hour(80)), hour(2));
    b.db.prepare("UPDATE pq_legs SET enrolled_at = 'not a time'").run();
    expect(pqRequired(b.db)).toBe(true);
  });

  it("a log that does not verify (a fork) counts every leg, the operator's too", async () => {
    const { db, relog } = await company();
    legacyLeg(db, await operatorKey(db, hour(80)), hour(2));
    expect(pqRequired(db)).toBe(false);
    const size = (db.prepare("SELECT COUNT(*) AS n FROM keylog_entries").get() as { n: number }).n;
    relog({ size, root: "ab".repeat(32) });
    expect(pqRequired(db)).toBe(true);
  });

  it("a log rolled back to before the CFO's endorsed key (no anchor to catch it): its leg still counts, classical still refused", async () => {
    const { db, cfo, relog } = await company();
    const carla = await endorsedKey(db, cfo, hour(10));
    expect(await bind(db, carla, new SoftLeg(-49), hour(5))).toMatchObject({ ok: true });
    const seq = (db.prepare("SELECT seq FROM keylog_entries WHERE entry_json LIKE ? ").get(`%"credential_id":"${carla.credentialId}"%`) as { seq: number }).seq;
    db.prepare("DELETE FROM keylog_entries WHERE seq >= ?").run(seq);
    db.prepare("DELETE FROM keylog_heads WHERE size > ?").run(seq);
    relog(null);
    expect(pqRequired(db)).toBe(true);
    const classical = await approved(db, cfo, null);
    expect(() => beginExecution(db, classical, () => {}, NOW)).toThrow(HYBRID_REFUSED);
  });
});

describe("a partner whose enrolment the replay finds a problem with: the log cannot tell, so its leg counts", () => {
  it("the CFO's endorsed key whose endorsement no longer verifies on replay (a verifier that drifted): hybrid stays on", async () => {
    const { db, cfo, relog } = await company();
    const carla = await endorsedKey(db, cfo, hour(10));
    expect(await bind(db, carla, new SoftLeg(-49), hour(5))).toMatchObject({ ok: true });
    // The log as a replay that fails carla's endorser check sees it: her entry's endorsement signature no longer verifies
    // (one byte flipped), the log re-signed with its own key so it still verifies.
    const rows = db.prepare("SELECT seq, entry_json FROM keylog_entries ORDER BY seq").all() as { seq: number; entry_json: string }[];
    const entries = rows.map((r) => KeyLogEntry.parse(JSON.parse(r.entry_json)));
    const i = entries.findIndex((e) => e.credential_id === carla.credentialId);
    const auth = entries[i]!.authorised_by as { kind: "approver_key"; assertion: { response: { signature: string } } };
    const sig = Buffer.from(auth.assertion.response.signature, "base64url");
    sig[sig.length - 3] = sig[sig.length - 3]! ^ 0x01;
    auth.assertion.response.signature = sig.toString("base64url");
    db.prepare("UPDATE keylog_entries SET entry_json = ? WHERE seq = ?").run(canonicalJson(entries[i]), i);
    const head = signTreeHead(signer, entries.length, rootOf(entries.map((e) => leafHashOf(entryBytes(e)))), NOW.toISOString());
    db.prepare("DELETE FROM keylog_heads").run();
    db.prepare("INSERT INTO keylog_heads (tenant_id, size, head_json) VALUES ('t_legs', ?, ?)").run(head.size, JSON.stringify(head));
    relog(null);
    const v = verifiedKeyLog(db);
    expect(v?.ok && v.log.replay.keys.get(carla.credentialId)?.problem).toMatch(/does not verify/);
    expect(pqRequired(db)).toBe(true);
  });
});

describe("the cached replay", () => {
  it("each caller gets its own copy: changing one changes nothing the next call is handed", async () => {
    const { db, cfo } = await company();
    const first = verifiedKeyLog(db);
    if (!first?.ok) throw new Error("the log does not verify");
    const k = first.log.replay.keys.get(cfo.credentialId)!;
    k.status = "revoked";
    first.log.replay.keys.delete(cfo.credentialId);
    expect(() => { (k.key as { cose: string }).cose = "changed"; }).toThrow(TypeError);
    const again = verifiedKeyLog(db);
    expect(again?.ok && again.log.replay.keys.get(cfo.credentialId)).toMatchObject({ status: "active" });
  });
});

describe("the binding is asked again at its commit, inside the write transaction", () => {
  it("the CFO's key revoked in the log while the binding's signatures are checked: refused, nothing written", async () => {
    const { db, cfo } = await company();
    const leg = new SoftLeg(-49);
    startPqLeg(db, { partner: cfo.credentialId, ...C }, hour(1));
    const ch = challengeFor(pqBindHash(cfo.credentialId, leg.id, leg.spkiSha256));
    const cose = Buffer.from(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 7], [3, -49], [-1, leg.publicKey]]))).toString("base64url");
    const row = { credential_id: leg.id, partner_credential_id: cfo.credentialId, public_key: cose, spki_sha256: leg.spkiSha256, alg: -49, aaguid: PQ_AUTHENTICATOR_AAGUID, counter: 0, rp_id: RP, origin: C.origin, label: "max", binding_json: "{}", enrolled_at: hour(0.98).toISOString(), status: "ACTIVE" as const, revoked_at: null };
    const partnerBinding = cfo.sign({ challenge: ch, ...C, counter: ++n });
    const pqBinding = await leg.sign({ challenge: ch, ...C });
    let revoked = 0;
    // The leg's binding is first read after the passkey's signature was checked (awaited): the key log revokes the CFO's
    // key then, after the check at the start of completeLegBinding passed and before its write transaction.
    const a = {
      window: { window_id: "Q-commit" }, partner: passkeyById(db, cfo.credentialId)!, leg: row, partner_binding: partnerBinding,
      get pq_binding() {
        if (revoked++ === 0) db.transaction(() => logRevocation(db, { credential_id: cfo.credentialId, how: "own", by: "max" }, hour(0.99)))();
        return pqBinding;
      },
    };
    const r = await completeLegBinding(db, a, hour(0.98));
    expect(revoked).toBeGreaterThan(0);
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/does not hold as the CFO's and active: approval key .* was revoked in the key log/) as string });
    expect(legById(db, leg.id)).toBeNull();
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'pq_leg.enrolled'").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM keylog_entries WHERE entry_json LIKE ?").get(`%${leg.id}%`)).toEqual({ n: 0 });
    expect(pqRequired(db)).toBe(false);
  });
});

describe("a recovered CFO is not stranded: one hop of endorsement (an availability trade-off, never a payment)", () => {
  it("kR (a recovery, cooled off) binds no leg and its classical approval is refused; it endorses kE, whose leg (vouched) approves", async () => {
    const { db, cfo: kC } = await company();
    const l1 = new SoftLeg(-49);
    expect(await bind(db, kC, l1, hour(90))).toMatchObject({ ok: true });
    expect(pqRequired(db)).toBe(true);
    // The CFO's hardware key is lost (revoked, in the log and the ledger); the leg's device is not.
    db.transaction(() => logRevocation(db, { credential_id: kC.credentialId, how: "own", by: "max" }, hour(85)))();
    db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(kC.credentialId);
    // kR: the CFO's key after an account recovery, on an operator's word, cooled off by now.
    const kR = await enrol(db, "max", hour(84));
    db.transaction(() => logEnrolment(db, { credential_id: kR.credentialId, replaces: null, how: "recovery", by: "two platform admins", notBefore: hour(12).toISOString() }, hour(84)))();
    expect(() => startPqLeg(db, { partner: kR.credentialId, ...C }, hour(8))).toThrow(/was enrolled on an operator's word \(recovery\), not by the CFO/);
    const before = await approved(db, kR, null);
    expect(() => beginExecution(db, before, () => {}, NOW)).toThrow(HYBRID_REFUSED);
    // kR endorses kE (the one hop), which replaces it; kE binds its leg with the surviving leg's vouch.
    const kE = await enrol(db, "max", hour(6), false, true);
    const endorsement = kR.sign({ challenge: challengeFor(endorsementHash(kE.credentialId, kE.spkiSha256)), ...C, counter: ++n });
    db.transaction(() => logEnrolment(db, { credential_id: kE.credentialId, replaces: kR.credentialId, how: "endorsed", by: null, endorsement, notBefore: null }, hour(6)))();
    const l2 = new SoftLeg(-49);
    const w = startPqLeg(db, { partner: kE.credentialId, ...C }, hour(5));
    const ch = challengeFor(pqBindHash(kE.credentialId, l2.id, l2.spkiSha256));
    expect(await finishPqLeg(db, { partner: kE.credentialId, credential: await l2.register({ challenge: w.challenge, ...C }), partner_binding: kE.sign({ challenge: ch, ...C, counter: ++n }), pq_binding: await l2.sign({ challenge: ch, ...C }), vouch: await l1.sign({ challenge: ch, ...C }) }, hour(5)))
      .toMatchObject({ ok: true, credential_id: l2.id });
    const classical = await approved(db, kE, null);
    expect(() => beginExecution(db, classical, () => {}, NOW)).toThrow(HYBRID_REFUSED);
    const hybrid = await approved(db, kE, l2);
    expect(beginExecution(db, hybrid, () => {}, NOW)).toMatchObject({ proposal_id: hybrid });
  });

  it("the same path with kC replaced the real way, its leg stopped with it: kE gets its leg by a two-person recovery after 72 hours", async () => {
    // The clock: each step at its own time, every call given it (the secure clock reads the same), ending at NOW.
    const { db, cfo: kC } = await company(hour(200));
    const carla = await endorsedKey(db, kC, hour(190));
    const l1 = new SoftLeg(-49);
    expect(await bind(db, kC, l1, hour(180))).toMatchObject({ ok: true });
    expect(pqRequired(db)).toBe(true);
    // The CFO lost kC: a new key replaces it through the enrolment ceremony (src/passkey/ledger.ts), which revokes kC
    // and stops its post-quantum leg with it (revokeLegsOfPasskey); the key log records the replacement on the
    // operator's word of an account recovery, with its 72-hour cooling-off.
    const kR = await enrol(db, "max", hour(170), false, true);
    db.transaction(() => logEnrolment(db, { credential_id: kR.credentialId, replaces: kC.credentialId, how: "recovery", by: "two platform admins", notBefore: hour(98).toISOString() }, hour(170)))();
    expect(passkeyById(db, kC.credentialId)?.status).toBe("REVOKED");
    expect(legById(db, l1.id)?.status).toBe("REVOKED");
    expect(pqRequired(db)).toBe(true); // revoking every leg never lifts it
    // Before: kR binds no leg (an operator's key), and its classical approval is refused.
    expect(() => startPqLeg(db, { partner: kR.credentialId, ...C }, hour(97))).toThrow(/was enrolled on an operator's word \(recovery\), not by the CFO/);
    const before = await approved(db, kR, null);
    expect(() => beginExecution(db, before, () => {}, NOW)).toThrow(HYBRID_REFUSED);
    // kR, cooled off, endorses kE (the one hop), which replaces it.
    const kE = await enrol(db, "max", hour(97), false, true);
    const endorsement = kR.sign({ challenge: challengeFor(endorsementHash(kE.credentialId, kE.spkiSha256)), ...C, counter: ++n });
    db.transaction(() => logEnrolment(db, { credential_id: kE.credentialId, replaces: kR.credentialId, how: "endorsed", by: null, endorsement, notBefore: null }, hour(97)))();
    // No leg is active to vouch for kE's: refused without a recovery.
    const tryBind = async (at: Date) => {
      const leg = new SoftLeg(-49);
      const w = startPqLeg(db, { partner: kE.credentialId, ...C }, at);
      const ch = challengeFor(pqBindHash(kE.credentialId, leg.id, leg.spkiSha256));
      return { leg, r: await finishPqLeg(db, { partner: kE.credentialId, credential: await leg.register({ challenge: w.challenge, ...C }), partner_binding: kE.sign({ challenge: ch, ...C, counter: ++n }), pq_binding: await leg.sign({ challenge: ch, ...C }) }, at) };
    };
    const NO_VOUCH = /this company requires the post-quantum key and none is active to vouch for a new one, or after a recovery two people confirmed and that has cooled off/;
    expect((await tryBind(hour(96.5))).r).toEqual({ ok: false, reason: expect.stringMatching(NO_VOUCH) as string });
    // Two different people confirm the recovery of kE's leg with their own passkeys: max (kE) and carla.
    const rec = requestLegRecovery(db, { partner: kE.credentialId, by: "max", reason: "kC and its post-quantum key were lost together" }, "human", hour(96));
    confirmLegRecovery(db, { recoveryId: rec.recovery_id, response: kE.sign({ challenge: rec.challenge, ...C, counter: ++n }) }, "human", hour(96));
    const both = confirmLegRecovery(db, { recoveryId: rec.recovery_id, response: carla.sign({ challenge: rec.challenge, ...C, counter: ++n }) }, "human", hour(96));
    expect(both).toMatchObject({ confirmed_by: ["max", "carla"], not_before: hour(24).toISOString() });
    // Inside its 72-hour cooling-off: still refused.
    expect((await tryBind(hour(25))).r).toEqual({ ok: false, reason: expect.stringMatching(NO_VOUCH) as string });
    // After it: kE's leg binds on the recovery, and the hybrid approval runs; the classical one is still refused.
    const { leg: l2, r } = await tryBind(hour(23));
    expect(r).toMatchObject({ ok: true, credential_id: l2.id });
    expect(db.prepare("SELECT status FROM pq_leg_recoveries WHERE recovery_id = ?").get(rec.recovery_id)).toEqual({ status: "USED" });
    const classical = await approved(db, kE, null);
    expect(() => beginExecution(db, classical, () => {}, NOW)).toThrow(HYBRID_REFUSED);
    const hybrid = await approved(db, kE, l2);
    expect(beginExecution(db, hybrid, () => {}, NOW)).toMatchObject({ proposal_id: hybrid });
  });
});

describe("revocation is judged by log order, not by the times entries carry", () => {
  it("the CFO's endorsed key's leg still counts after that key is revoked, even by an entry dated before the leg", async () => {
    const { db, cfo } = await company();
    const carla = await endorsedKey(db, cfo, hour(10));
    expect(await bind(db, carla, new SoftLeg(-49), hour(5))).toMatchObject({ ok: true });
    db.transaction(() => logRevocation(db, { credential_id: carla.credentialId, how: "veto", by: "max" }, hour(20)))();
    expect(pqRequired(db)).toBe(true);
  });

  it("and after that key is replaced", async () => {
    const { db, cfo } = await company();
    const carla = await endorsedKey(db, cfo, hour(10));
    expect(await bind(db, carla, new SoftLeg(-49), hour(5))).toMatchObject({ ok: true });
    const next = await enrol(db, "carla", hour(4), false, true);
    const endorsement = cfo.sign({ challenge: challengeFor(endorsementHash(next.credentialId, next.spkiSha256)), ...C, counter: ++n });
    db.transaction(() => logEnrolment(db, { credential_id: next.credentialId, replaces: carla.credentialId, how: "endorsed", by: null, endorsement, notBefore: null }, hour(4)))();
    expect((db.prepare("SELECT entry_json FROM keylog_entries ORDER BY seq DESC LIMIT 1").get() as { entry_json: string }).entry_json).toContain('"event":"replace"');
    expect(pqRequired(db)).toBe(true);
  });
});

describe("the CFO's keys turn hybrid on, with the key log on", () => {
  it("an endorsed key's leg: the classical approval is refused, the hybrid one with both legs runs; since is its leg's", async () => {
    const { db, cfo } = await company();
    // A leg of an operator's key, bound before this rule, neither turns hybrid on nor gates the CFO's leg (no vouch).
    legacyLeg(db, await operatorKey(db, hour(80)), hour(30));
    expect(pqRequired(db)).toBe(false);
    const carla = await endorsedKey(db, cfo, hour(10));
    const leg = new SoftLeg(-49);
    expect(await bind(db, carla, leg, hour(5))).toMatchObject({ ok: true });
    expect(pqRequired(db)).toBe(true);
    expect(hybridPolicyOf(db)).toMatchObject({ enforced: true, since: hour(5).toISOString() });
    const classical = await approved(db, cfo, null);
    expect(() => beginExecution(db, classical, () => {}, NOW)).toThrow(HYBRID_REFUSED);
    const hybrid = await approved(db, carla, leg);
    expect(beginExecution(db, hybrid, () => {}, NOW)).toMatchObject({ proposal_id: hybrid });
  });

  it("the CFO's first key binding its own leg", async () => {
    const { db, cfo } = await company();
    expect(await bind(db, cfo, new SoftLeg(-49), hour(1))).toMatchObject({ ok: true });
    expect(pqRequired(db)).toBe(true);
  });

  it("a key adopted when the log was switched on (a key the company already had)", async () => {
    const db = openDb(":memory:");
    await enrol(db, "max", hour(100));
    const carla = await enrol(db, "carla", hour(90), true);
    logOn(db, hour(80));
    expect((db.prepare("SELECT entry_json FROM keylog_entries WHERE seq = 1").get() as { entry_json: string }).entry_json).toContain('"how":"adopted"');
    expect(await bind(db, carla, new SoftLeg(-49), hour(1))).toMatchObject({ ok: true });
    expect(pqRequired(db)).toBe(true);
  });
});
