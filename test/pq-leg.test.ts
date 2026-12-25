// The post-quantum leg (4 Dec, src/passkey/pqLeg.ts): an ML-DSA credential bound to the hardware passkey, never an
// approval key on its own. Owner's rule: stronger than the chip passkey, never weaker. Breaks if, once a company bound a
// leg, ES256 alone or ML-DSA alone approves or pays; if the execution guard runs a payment without a stored leg
// signature that verifies over the exact terms; if deleting the policy row lifts the requirement; if a leg binds
// without both keys' signatures over the binding, or a second leg without an active leg's vouch; if a leg is removed
// without its own signature; if a PIN-unlocked leg counts where the company does not allow it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { ensureSecureTimeTables } from "../src/time/secureClock.js";
import { keyLogSignerFromSeed } from "../src/keylog/head.js";
import { adoptActiveKeys, dropKeyLog, keyLogProofs, useKeyLog, verifiedKeyLog } from "../src/keylog/log.js";
import { checkKeyLog, type KeyLogAnswer } from "../sdk/typescript/src/keylog.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { activeLegs, checkPqLeg, finishPqLeg, legById, openLegWindow, legLabel, pqBindHash, pqRequired, pqRevokeHash, PQ_AUTHENTICATOR_AAGUID, PQ_KEY_HOST_AAGUID, PQ_LEG_LABEL, PURSER_KEY_CARDPUTER_AAGUID, PURSER_KEY_SOLO2_AAGUID, recordPqAssertion, revokePqLeg, startPqLeg } from "../src/passkey/pqLeg.js";
import { pqLegRefusal, PURSER_PQ_AAGUIDS, uvRefusal } from "../src/passkey/pqLegGuard.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ADMIN_TOKEN, ORIGIN as CLOUD_ORIGIN, RP as CLOUD_RP, testCloud, type TestCloud } from "./support/cloud.js";
import { SoftLeg } from "./support/pqLeg.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { pinFallbackAllowed, pqPolicyOn } from "../src/passkey/pqLegGuard.js";
import { cancelLegRecovery, confirmLegRecovery, requestLegRecovery } from "../src/passkey/pqLegRecovery.js";
import { revokeLegsOfPasskey } from "../src/passkey/pqLegRevoke.js";
import { PQ_PIN_FALLBACK_KEY, PQ_REQUIRED_KEY } from "../src/policy/pqPolicyRule.js";
import { loosens } from "../src/policy/loosens.js";
import { audit } from "../src/audit/log.js";
import { BROWSER_CONFIRMED_KEY, BROWSER_CONFIRMED_WITH_PQ_LEG, browserConfirmedRefusal } from "../src/policy/browserConfirmed.js";
/** A policy value written straight into the ledger, as an older ledger may already hold it. */
const setPolicy = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, t0.toISOString());

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const t0 = new Date("2026-12-04T10:00:00Z");
const C = { origin: ORIGIN, rpId: RP };
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `pql-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
const refundTerms = (id: string, total: string): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2026-12-04T10:10:00Z", total });
function propose(db: DB, id: string, total = "0.60"): string {
  const terms = refundTerms(id, total);
  createProposal(db, { terms, createdBy: "support" }, t0);
  return termsHash(terms);
}

/** A runner ledger with an ES256 hardware passkey as its approval key. */
async function company() {
  const db = openDb(":memory:");
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, C, t0);
  await processRegistration(db, item("registration", { code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  return { db, hw, counter: 0 };
}

/** Binds `leg` to `hw`: the window, the new credential, both keys over the binding (and a vouch when given). */
async function bind(c: { db: DB; hw: FakeAuthenticator; counter: number }, leg: SoftLeg, o: { vouch?: SoftLeg; skipHw?: boolean; skipPq?: boolean; hwSignsOther?: boolean; at?: Date } = {}) {
  const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, o.at ?? t0);
  const credential = await leg.register({ challenge: w.challenge, ...C });
  const ch = challengeFor(pqBindHash(c.hw.credentialId, leg.id, leg.spkiSha256));
  const other = challengeFor(pqBindHash(c.hw.credentialId, "another-leg-0001", leg.spkiSha256));
  return finishPqLeg(c.db, {
    partner: c.hw.credentialId, credential,
    partner_binding: o.skipHw ? { id: c.hw.credentialId } : c.hw.sign({ challenge: o.hwSignsOther ? other : ch, ...C, counter: ++c.counter }),
    pq_binding: o.skipPq ? { id: leg.id } : await leg.sign({ challenge: ch, ...C }),
    ...(o.vouch ? { vouch: await o.vouch.sign({ challenge: ch, ...C }) } : {}),
  }, o.at ?? t0);
}

/** Another person of the company with an approval passkey of their own (`label`). */
async function addPerson(c: { db: DB }, label: string) {
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(c.db, { ...C, addPerson: label }, t0);
  await processRegistration(c.db, item("registration", { code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label }, t0);
  confirmPasskey(c.db, fingerprintOf(hw.spkiSha256), t0);
  return { db: c.db, hw, counter: 0 };
}

/** A CFO-signed policy change of one key: proposed, approved with the passkey (and its leg when given), run. */
async function signedChange(c: { db: DB; hw: FakeAuthenticator; counter: number }, key: string, to: string, leg?: SoftLeg) {
  const p = proposePolicyChange(c.db, { changes: [{ key, to }], reason: `the CFO sets ${key} to ${to}` }, "human", t0);
  const ch = { challenge: challengeFor(p.terms_sha256), ...C };
  const out = await approve(c, p.proposal_id, p.terms_sha256, { hw: c.hw.sign({ ...ch, counter: ++c.counter }), ...(leg ? { pq: await leg.sign(ch) } : {}) });
  if (out.status !== "approved") throw new Error(`the policy change was not approved: ${JSON.stringify(out)}`);
  executePolicyChange(c.db, p.proposal_id, t0);
  return p.proposal_id;
}

/** A recovery of `c`'s leg, asked and confirmed by two people at `at` (it cools off 72 hours from then). */
async function recovered(c: { db: DB; hw: FakeAuthenticator; counter: number }, second: { hw: FakeAuthenticator; counter: number }, at: Date) {
  const r = requestLegRecovery(c.db, { partner: c.hw.credentialId, by: "max", reason: "the laptop holding the post-quantum key was stolen" }, "human", at);
  confirmLegRecovery(c.db, { recoveryId: r.recovery_id, response: c.hw.sign({ challenge: r.challenge, ...C, counter: ++c.counter }) }, "human", at);
  confirmLegRecovery(c.db, { recoveryId: r.recovery_id, response: second.hw.sign({ challenge: r.challenge, ...C, counter: ++second.counter }) }, "human", at);
  return r;
}
const legStatus = (db: DB, id: string) => (db.prepare("SELECT status FROM pq_legs WHERE credential_id = ?").get(id) as { status: string } | undefined)?.status;
const HOUR = 3_600_000;

/** The engine's approval (src/engine/host.ts approve): the leg checked, the passkey's approval, the leg's signature stored. */
async function approve(c: { db: DB; hw: FakeAuthenticator; counter: number }, id: string, hash: string, signers: { hw?: AuthenticationResponseJSON; pq?: AuthenticationResponseJSON }) {
  const keyId = signers.hw?.id ?? signers.pq?.id ?? null;
  const leg = await checkPqLeg(c.db, { keyId, termsSha256: hash, pq: signers.pq });
  if (!leg.ok) return { status: "refused", message: leg.reason };
  const out = await processAssertion(c.db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: signers.hw ?? signers.pq }, id), t0);
  if (out.status === "approved" && leg.leg) recordPqAssertion(c.db, { proposalId: id, termsSha256: hash, leg: leg.leg, pq: signers.pq, counter: leg.counter }, t0);
  return out;
}

describe("binding the leg: both keys sign one hash naming both", () => {
  it("binds an ML-DSA-65 leg made by the Purser PQ Authenticator's own bytes, labelled, and from then on required", async () => {
    const c = await company();
    expect(pqRequired(c.db)).toBe(false);
    const leg = new SoftLeg(-49);
    expect(await bind(c, leg)).toMatchObject({ ok: true, credential_id: leg.id, partner_credential_id: c.hw.credentialId, label: PQ_LEG_LABEL });
    expect(pqRequired(c.db)).toBe(true);
    expect(activeLegs(c.db)).toEqual([expect.objectContaining({ credential_id: leg.id, alg: "ML-DSA-65", aaguid: PQ_AUTHENTICATOR_AAGUID, label: PQ_LEG_LABEL })]);
    expect(legLabel({ alg: -50, aaguid: PQ_AUTHENTICATOR_AAGUID })).toBe("post-quantum passkey (ML-DSA-87, Purser PQ Authenticator)");
    expect(legLabel({ alg: -49, aaguid: PQ_KEY_HOST_AAGUID })).toBe("post-quantum passkey (ML-DSA-65, hardware-sealed (TPM), Purser PQ key host)");
    expect(legLabel({ alg: -50, aaguid: "00000000-0000-0000-0000-000000000000" })).toBe("post-quantum passkey (ML-DSA-87)");
  });

  it("labels the Purser Key's development devices by their AAGUIDs, and holds them to purser-uv like Purser's own", async () => {
    expect(legLabel({ alg: -49, aaguid: PURSER_KEY_CARDPUTER_AAGUID })).toBe("post-quantum passkey (ML-DSA-65, Purser Key (Cardputer, dev kit))");
    expect(legLabel({ alg: -49, aaguid: PURSER_KEY_SOLO2_AAGUID })).toBe("post-quantum passkey (ML-DSA-65, Purser Key (Solo 2 Hacker, dev))");
    // An ES256 credential is not a post-quantum leg, whatever device made it.
    expect(legLabel({ alg: -7, aaguid: PURSER_KEY_SOLO2_AAGUID })).toBe("post-quantum passkey (ES256)");
    expect(new Set(PURSER_PQ_AAGUIDS).size).toBe(PURSER_PQ_AAGUIDS.length);
    // As Purser's own, a leg from either device that does not say how it verified is refused (no special path).
    const c = await company();
    // authenticatorData with UP and UV and no extensions: no purser-uv.
    const bare = Buffer.concat([Buffer.alloc(32, 1), Buffer.from([0x05]), Buffer.alloc(4)]).toString("base64url");
    for (const aaguid of [PURSER_KEY_CARDPUTER_AAGUID, PURSER_KEY_SOLO2_AAGUID]) {
      expect(uvRefusal(c.db, bare, aaguid)).toMatch(/does not say how it verified/);
    }
    // Another authenticator's leg that says nothing is not held to it.
    expect(uvRefusal(c.db, bare, "00000000-0000-0000-0000-000000000000")).toBeNull();
  });

  it("refuses a binding without the hardware key's signature, without the leg's, or with the hardware key over another binding", async () => {
    for (const o of [{ skipHw: true }, { skipPq: true }, { hwSignsOther: true }]) {
      const c = await company();
      const r = await bind(c, new SoftLeg(), o);
      expect(r, JSON.stringify(o)).toMatchObject({ ok: false, reason: expect.stringMatching(/binding|signature/) });
      expect(pqRequired(c.db)).toBe(false);
    }
  });

  it("refuses an ES256 key as the leg: the second leg must be post-quantum", async () => {
    const c = await company();
    const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
    const es = new FakeAuthenticator();
    const r = await finishPqLeg(c.db, { partner: c.hw.credentialId, credential: es.register({ challenge: w.challenge, ...C }), partner_binding: {}, pq_binding: {} }, t0);
    expect(r).toEqual({ ok: false, reason: "the second leg must be a post-quantum (ML-DSA) key: this one is not" });
  });

  it("a second leg needs an active leg's vouch; replacing a passkey's own leg needs that leg's own signature", async () => {
    const c = await company();
    const first = new SoftLeg();
    expect(await bind(c, first)).toMatchObject({ ok: true });
    expect(await bind(c, new SoftLeg())).toEqual({ ok: false, reason: "this passkey already has a post-quantum key: it is replaced only with that key's own signature (vouch), or after a recovery two people confirmed and that has cooled off" });
    const stranger = new SoftLeg();
    expect(await bind(c, new SoftLeg(), { vouch: stranger })).toMatchObject({ ok: false });
    const next = new SoftLeg(-50);
    expect(await bind(c, next, { vouch: first })).toMatchObject({ ok: true, replaced: first.id, label: "post-quantum passkey (ML-DSA-87, Purser PQ Authenticator)" });
    expect(activeLegs(c.db).map((l) => l.credential_id)).toEqual([next.id]);
  });

  it("a leg unlocked by a PIN binds only where the company allows the weaker fallback; another authenticator's UV flag is enough", async () => {
    const c = await company();
    expect(await bind(c, new SoftLeg(-49, { uv: "pin" }))).toMatchObject({ ok: false, reason: expect.stringMatching(/unlocked with a PIN, which this company does not accept/) });
    expect(await bind(c, new SoftLeg(-49, { uv: null }))).toMatchObject({ ok: false, reason: expect.stringMatching(/does not say how it verified you/) });
    // L1: the old unsigned flag, and a settings row written straight into the ledger, allow nothing.
    c.db.prepare("INSERT INTO pq_policy (key, value, at) VALUES ('pin_fallback', 'allowed', ?)").run(t0.toISOString());
    setPolicy(c.db, PQ_PIN_FALLBACK_KEY, "on");
    expect(pinFallbackAllowed(c.db)).toBe(false);
    expect(await bind(c, new SoftLeg(-49, { uv: "pin" }))).toMatchObject({ ok: false, reason: expect.stringMatching(/unlocked with a PIN/) });
    // Only the CFO's signed policy change (a loosening: Face ID) allows it.
    setPolicy(c.db, PQ_PIN_FALLBACK_KEY, "off");
    await signedChange(c, PQ_PIN_FALLBACK_KEY, "on");
    expect(pinFallbackAllowed(c.db)).toBe(true);
    expect(await bind(c, new SoftLeg(-49, { uv: "pin" }))).toMatchObject({ ok: true });
    const d = await company();
    expect(await bind(d, new SoftLeg(-49, { uv: null, aaguid: "11111111-2222-4333-8444-555555555555" }))).toMatchObject({ ok: true, label: "post-quantum passkey (ML-DSA-65)" });
    const e = await company();
    expect(await bind(e, new SoftLeg(-50, { uv: "tpm", aaguid: PQ_KEY_HOST_AAGUID }))).toMatchObject({ ok: true, label: "post-quantum passkey (ML-DSA-87, hardware-sealed (TPM), Purser PQ key host)" });
  });
});

describe("approving once a leg is bound: both signatures, or nothing", () => {
  it("a PIN counts at the guard while the CFO's signed change allows it; that change, since taken back, written into the log a second time does not", async () => {
    const c = await company();
    const leg = new SoftLeg(), pin = new SoftLeg(-49, { uv: "pin" });
    // One post-quantum key that says how it was unlocked: the same credential, by PRF or by PIN.
    Object.assign(pin, { seed: leg.seed, credentialId: leg.credentialId, id: leg.id, publicKey: leg.publicKey, spkiSha256: leg.spkiSha256 });
    // One key counts its signatures once, however it was unlocked: a count that goes back is refused.
    const counts = leg as unknown as { count: number };
    Object.defineProperty(pin, "count", { get: () => counts.count, set: (n: number) => { counts.count = n; } });
    expect(await bind(c, leg)).toMatchObject({ ok: true });
    /** A payment signed with the passkey and the PIN-unlocked key, both stored; the engine's own check of the PIN is skipped. */
    const signedByPin = async (id: string) => {
      const hash = propose(c.db, id), ch = { challenge: challengeFor(hash), ...C };
      expect(await processAssertion(c.db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: c.hw.sign({ ...ch, counter: ++c.counter }) }, id), t0)).toMatchObject({ status: "approved" });
      recordPqAssertion(c.db, { proposalId: id, termsSha256: hash, leg: legById(c.db, leg.id)!, pq: await pin.sign(ch), counter: counts.count }, t0);
    };
    const on = await signedChange(c, PQ_PIN_FALLBACK_KEY, "on", leg);
    await signedByPin("P-0101");
    expect(beginExecution(c.db, "P-0101", undefined, t0)).toEqual(refundTerms("P-0101", "0.60"));
    await signedChange(c, PQ_PIN_FALLBACK_KEY, "off", leg);
    audit(c.db, "human", "policy.changed", PQ_PIN_FALLBACK_KEY, { key: PQ_PIN_FALLBACK_KEY, label: "x", from: "off", to: "on", proposal_id: on }, t0);
    setPolicy(c.db, PQ_PIN_FALLBACK_KEY, "on");
    expect(pinFallbackAllowed(c.db)).toBe(false);
    await signedByPin("P-0102");
    expect(() => beginExecution(c.db, "P-0102", undefined, t0)).toThrow(/unlocked with a PIN, which this company does not accept/);
  });

  it("the PIN fallback stays off after any recorded \"off\", signed or not, until the CFO signs a new \"on\"", async () => {
    const c = await company();
    await signedChange(c, PQ_PIN_FALLBACK_KEY, "on");
    audit(c.db, "human", "policy.changed", PQ_PIN_FALLBACK_KEY, { key: PQ_PIN_FALLBACK_KEY, label: "x", from: "on", to: "off" }, t0);
    expect(pinFallbackAllowed(c.db)).toBe(false);
    setPolicy(c.db, PQ_PIN_FALLBACK_KEY, "off");
    await signedChange(c, PQ_PIN_FALLBACK_KEY, "on");
    expect(pinFallbackAllowed(c.db)).toBe(true);
  });

  it("ES256 alone is refused, ML-DSA alone is refused, both approve and the guard runs it", async () => {
    const c = await company();
    const leg = new SoftLeg();
    await bind(c, leg);
    const hash = propose(c.db, "P-0001");
    const ch = { challenge: challengeFor(hash), ...C };
    const hw = c.hw.sign({ ...ch, counter: ++c.counter });
    const pq = await leg.sign(ch);
    expect(await approve(c, "P-0001", hash, { hw })).toMatchObject({ status: "refused", message: expect.stringMatching(/the post-quantum one is missing/) });
    expect(await approve(c, "P-0001", hash, { pq })).toMatchObject({ status: "refused", message: expect.stringMatching(/alone approves nothing/) });
    expect(await approve(c, "P-0001", hash, { hw, pq })).toMatchObject({ status: "approved" });
    expect(beginExecution(c.db, "P-0001", undefined, t0)).toEqual(refundTerms("P-0001", "0.60"));
  });

  it("the leg's signature over other terms, or by another ML-DSA key, is refused", async () => {
    const c = await company();
    const leg = new SoftLeg();
    await bind(c, leg);
    const hash = propose(c.db, "P-0001");
    const hw = c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter });
    const cent = await leg.sign({ challenge: challengeFor(termsHash(refundTerms("P-0001", "0.61"))), ...C });
    expect(await approve(c, "P-0001", hash, { hw, pq: cent })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify over these terms/) });
    const other = new SoftLeg();
    const forged = { ...(await other.sign({ challenge: challengeFor(hash), ...C })), id: leg.id, rawId: leg.id };
    expect(await approve(c, "P-0001", hash, { hw, pq: forged })).toMatchObject({ status: "refused" });
  });

  it("the execution guard re-verifies the stored leg signature: deleted or altered, nothing runs; deleting the policy row lifts nothing", async () => {
    const c = await company();
    const leg = new SoftLeg();
    await bind(c, leg);
    const hash = propose(c.db, "P-0001");
    const ch = { challenge: challengeFor(hash), ...C };
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ ...ch, counter: ++c.counter }), pq: await leg.sign(ch) })).toMatchObject({ status: "approved" });
    expect(pqLegRefusal(c.db, "P-0001", hash, true)).toBeNull();
    const row = c.db.prepare("SELECT assertion_json FROM pq_leg_assertions").get() as { assertion_json: string };
    const altered = JSON.parse(row.assertion_json) as AuthenticationResponseJSON;
    const sig = Buffer.from(altered.response.signature, "base64url");
    sig[40] = sig[40]! ^ 1;
    c.db.prepare("UPDATE pq_leg_assertions SET assertion_json = ?").run(JSON.stringify({ ...altered, response: { ...altered.response, signature: sig.toString("base64url") } }));
    expect(pqLegRefusal(c.db, "P-0001", hash, true)).toMatch(/does not verify over the exact terms/);
    c.db.prepare("DELETE FROM pq_leg_assertions").run();
    c.db.prepare("DELETE FROM pq_policy").run();
    expect(pqRequired(c.db)).toBe(true);
    expect(() => beginExecution(c.db, "P-0001", undefined, t0)).toThrow(/no post-quantum signature of the key bound to passkey/);
    expect(c.db.prepare("SELECT status FROM proposals WHERE proposal_id = 'P-0001'").get()).toEqual({ status: "APPROVED" });
  });

  it("a company without a leg is unchanged: ES256 alone approves and runs, and a stray leg signature is refused", async () => {
    const c = await company();
    const hash = propose(c.db, "P-0001");
    const hw = c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter });
    expect(await checkPqLeg(c.db, { keyId: c.hw.credentialId, termsSha256: hash, pq: await new SoftLeg().sign({ challenge: challengeFor(hash), ...C }) })).toMatchObject({ ok: false });
    expect(await approve(c, "P-0001", hash, { hw })).toMatchObject({ status: "approved" });
    expect(beginExecution(c.db, "P-0001", undefined, t0)).toEqual(refundTerms("P-0001", "0.60"));
  });
});

describe("a leg's signature counts by the write that stores it (24 Dec 2026)", () => {
  it("a leg revoked, or its counter used, after its signature was checked: nothing is stored for the approval", async () => {
    for (const [change, why] of [["status = 'REVOKED'", /its key was revoked/], ["counter = 900", /lower than expected/]] as const) {
      const c = await company();
      const leg = new SoftLeg();
      await bind(c, leg);
      const hash = propose(c.db, "P-0001"), pq = await leg.sign({ challenge: challengeFor(hash), ...C });
      const checked = await checkPqLeg(c.db, { keyId: c.hw.credentialId, termsSha256: hash, pq });
      if (!checked.ok || !checked.leg) throw new Error("the leg's signature was not taken");
      const good = checked.leg;
      c.db.prepare(`UPDATE pq_legs SET ${change} WHERE credential_id = ?`).run(leg.id);
      const store = c.db.transaction(() => recordPqAssertion(c.db, { proposalId: "P-0001", termsSha256: hash, leg: good, pq, counter: Math.max(1, checked.counter) }, t0));
      expect(() => store()).toThrow(why);
      expect(c.db.prepare("SELECT COUNT(*) AS n FROM pq_leg_assertions").get()).toEqual({ n: 0 });
    }
  });
});

describe("removing a leg: only with its own signature, and the requirement stays", () => {
  it("refuses another key's signature, takes its own, and then the passkey alone still approves nothing", async () => {
    const c = await company();
    const leg = new SoftLeg();
    await bind(c, leg);
    const ch = { challenge: challengeFor(pqRevokeHash(leg.id)), ...C };
    expect(await revokePqLeg(c.db, { credential_id: leg.id, assertion: c.hw.sign({ ...ch, counter: ++c.counter }) }, t0)).toEqual({ ok: false, reason: "a post-quantum key is removed only with its own signature" });
    expect(await revokePqLeg(c.db, { credential_id: leg.id, assertion: await leg.sign({ challenge: challengeFor(termsHash(refundTerms("X", "1.00"))), ...C }) }, t0)).toMatchObject({ ok: false });
    expect(await revokePqLeg(c.db, { credential_id: leg.id, assertion: await leg.sign(ch) }, t0)).toEqual({ ok: true, revoked: leg.id });
    expect(pqRequired(c.db)).toBe(true);
    const hash = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/has no post-quantum key bound/) });
    // M1: with the requirement in force, no leg binds now on the hardware key alone (nothing is active to vouch): only
    // through a recovery two people confirmed and that has cooled off. The requirement stays all along.
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: false, reason: expect.stringMatching(/none is active to vouch for a new one, or after a recovery/) });
    const anna = await addPerson(c, "anna");
    await recovered(c, anna, new Date(t0.getTime() - 73 * HOUR));
    expect(pqRequired(c.db)).toBe(true);
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: true });
    expect(pqRequired(c.db)).toBe(true);
  });
});

/**
 * A /try visitor's test company keeps the post-quantum requirement off by default (X-PLAN-029, TRY_DEMO_DEFAULTS); this
 * one switches it on, as the settings row may (an unsigned "on" only tightens: src/passkey/pqLegGuard.ts pqPolicyOn).
 */
const requireHybrid = (db: DB) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.pq_required', 'on', '2026-12-10T09:00:00Z') ON CONFLICT(key) DO UPDATE SET value = 'on'").run();

describe("Purser Cloud's routes: bind, approve with both, pay with both", () => {
  let c: TestCloud;
  const ledgers = new Map<string, DB>();
  beforeAll(() => { c = testCloud({ engine: true, tryIt: {}, onLedger: (tenantId, db) => { ledgers.set(tenantId, db); } }); });
  afterAll(() => c.close());

  it("binds over the routes, refuses ES256 alone and ML-DSA alone at approve, and pays the exact terms with both", { timeout: 60_000 }, async () => {
    expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
    const started = (await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": "203.0.113.79" } })).json;
    const s = started.session as string;
    expect((await c.req("GET", "/v1/engine", { key: s })).status).toBe(200);
    requireHybrid(ledgers.get(started.tenant as string)!);
    const invoice = ((await c.req("POST", "/v1/engine/samples/clean", { key: s })).json.invoice as { id: string }).id;
    const hw = new FakeAuthenticator();
    const cc = { origin: CLOUD_ORIGIN, rpId: CLOUD_RP };
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: s });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential: hw.register({ challenge: st.json.challenge as string, ...cc }) } })).status).toBe(200);
    const leg = new SoftLeg(-50);
    const ps = await c.req("POST", "/v1/engine/passkey/pq/start", { key: s });
    expect(ps.json).toMatchObject({ partner: hw.credentialId, vouch_keys: [] });
    const credential = await leg.register({ challenge: ps.json.challenge as string, ...cc });
    const ch = challengeFor(pqBindHash(hw.credentialId, leg.id, leg.spkiSha256));
    const fin = await c.req("POST", "/v1/engine/passkey/pq/finish", { key: s, body: { credential, partner_binding: hw.sign({ challenge: ch, ...cc, counter: 1 }), pq_binding: await leg.sign({ challenge: ch, ...cc }) } });
    expect(fin.status, JSON.stringify(fin.json)).toBe(200);
    expect(fin.json.label).toBe("post-quantum passkey (ML-DSA-87, Purser PQ Authenticator)");
    expect((await c.req("GET", "/v1/engine", { key: s })).json.pq).toMatchObject({ required: true, legs: [expect.objectContaining({ credential_id: leg.id })] });

    const p = (await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: s })).json.proposal as { id: string; challenge: string; terms_sha256: string };
    const hwSig = hw.sign({ challenge: p.challenge, ...cc, counter: 2 });
    const pqSig = await leg.sign({ challenge: p.challenge, ...cc });
    const ap = (body: Record<string, unknown>) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.terms_sha256, ...body } });
    expect((await ap({ credential: hwSig })).json).toMatchObject({ status: "refused" });
    expect((await ap({ credential: pqSig })).json).toMatchObject({ status: "refused" });
    expect((await ap({ credential: hwSig, pq: pqSig })).json).toMatchObject({ status: "approved" });
    const terms = (await c.req("GET", `/v1/engine/proposals/${p.id}/terms`, { key: s })).json.terms as Record<string, unknown>;
    const noLeg = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, credential: hwSig } });
    expect(noLeg.json.outcome, JSON.stringify(noLeg.json).slice(0, 400)).toBe("refused");
    const cent = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms: { ...terms, amount: "1850.01" }, credential: hwSig, pq: pqSig } });
    expect(cent.json.outcome).toBe("refused");
    const paid = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, credential: hwSig, pq: pqSig } });
    expect(paid.json.outcome, JSON.stringify(paid.json).slice(0, 400)).toBe("paid");
  });
});

// Integration (4 Dec 2026): the browser's payment dialog (SPC, approval.browser_confirmed_eur) returns no PRF output, so it
// cannot carry a post-quantum leg's signature. Both required would leave nothing able to approve above the amount: the
// combination is refused where either is written, with its failure code, and neither check is skipped at the guard.
describe("the browser's payment confirmation and a post-quantum leg exclude each other", () => {
  it("refuses requiring the browser's confirmation in a company with a leg, by policy change (the phone's included)", async () => {
    const c = await company();
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: true });
    expect(pqRequired(c.db)).toBe(true);
    expect(() => proposePolicyChange(c.db, { changes: [{ key: BROWSER_CONFIRMED_KEY, to: "1000.00" }], reason: "SPC above 1000" }, "human", t0)).toThrow(new RegExp(`^${BROWSER_CONFIRMED_WITH_PQ_LEG}:`));
    // Off stays possible, and nothing else is refused for it.
    expect(browserConfirmedRefusal(c.db, "")).toBeNull();
  });

  it("refuses binding a first leg while the company requires the browser's confirmation; without it the same leg binds", async () => {
    const c = await company();
    setPolicy(c.db, BROWSER_CONFIRMED_KEY, "1000.00");
    const r = await bind(c, new SoftLeg());
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(new RegExp(`^${BROWSER_CONFIRMED_WITH_PQ_LEG}:`)) });
    expect(pqRequired(c.db)).toBe(false);
    setPolicy(c.db, BROWSER_CONFIRMED_KEY, "");
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: true });
    expect(browserConfirmedRefusal(c.db, "1000.00")).toMatch(new RegExp(`^${BROWSER_CONFIRMED_WITH_PQ_LEG}:`));
  });
});

// 4 Dec review, M1: the requirement is the CFO's signed policy; a passkey that stops takes its legs; a lost leg is
// recovered by two people and a cooling-off, never by lifting the requirement.
describe("the requirement is the CFO's signed policy (M1)", () => {
  /** An existing company: it had an approval key before hybrid approvals were the default. */
  async function existing() {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, transports, rp_id, origin, label, aaguid, registration_json, enrolled_at, status) VALUES ('old-key-0001', 'AA', 0, NULL, ?, ?, 'max', NULL, '{}', ?, 'REVOKED')").run(RP, ORIGIN, t0.toISOString());
    const hw = new FakeAuthenticator();
    const { window, code } = openEnrolment(db, C, t0);
    await processRegistration(db, item("registration", { code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
    confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
    return { db, hw, counter: 0 };
  }

  it("binding a leg no longer switches it on: only a signed policy change does, and then ES256 alone is refused", async () => {
    const c = await existing();
    const leg = new SoftLeg();
    expect(await bind(c, leg)).toMatchObject({ ok: true });
    expect(pqPolicyOn(c.db)).toBe(false);
    expect(pqRequired(c.db)).toBe(false);
    await signedChange(c, PQ_REQUIRED_KEY, "on");
    expect(pqRequired(c.db)).toBe(true);
    const hash = propose(c.db, "P-0009");
    expect(await approve(c, "P-0009", hash, { hw: c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter }) })).toMatchObject({ status: "refused" });
  });

  it("is lifted only by a signed change: an unsigned settings row, a forged policy.changed row or deleted policy rows lift nothing", async () => {
    const c = await company();
    const leg = new SoftLeg();
    expect(await bind(c, leg)).toMatchObject({ ok: true });
    expect(pqRequired(c.db)).toBe(true);
    setPolicy(c.db, PQ_REQUIRED_KEY, "off");
    c.db.prepare("DELETE FROM pq_policy").run();
    audit(c.db, "human", "policy.changed", PQ_REQUIRED_KEY, { key: PQ_REQUIRED_KEY, label: "x", from: "on", to: "off", proposal_id: "P-9999" }, t0);
    expect(pqRequired(c.db)).toBe(true);
    // The CFO's own signed change (a loosening: the passkey and, as it is required, the leg) lifts it.
    setPolicy(c.db, PQ_REQUIRED_KEY, "on");
    await signedChange(c, PQ_REQUIRED_KEY, "off", leg);
    expect(pqRequired(c.db)).toBe(false);
    // An unsigned "on" only tightens, and counts.
    setPolicy(c.db, PQ_REQUIRED_KEY, "on");
    expect(pqRequired(c.db)).toBe(true);
  });

  it("turning it off, or the PIN fallback on, loosens the policy; the other way tightens", () => {
    expect(loosens({ key: PQ_REQUIRED_KEY, from: "on", to: "off" })).toBe(true);
    expect(loosens({ key: PQ_REQUIRED_KEY, from: "off", to: "on" })).toBe(false);
    expect(loosens({ key: PQ_PIN_FALLBACK_KEY, from: "off", to: "on" })).toBe(true);
    expect(loosens({ key: PQ_PIN_FALLBACK_KEY, from: "on", to: "off" })).toBe(false);
  });
});

describe("a passkey that stops takes its legs with it (M1)", () => {
  it("a replaced passkey's leg is revoked (audited) and vouches for nothing after", async () => {
    const c = await company();
    const leg = new SoftLeg();
    expect(await bind(c, leg)).toMatchObject({ ok: true });
    // The same person enrols a new passkey: the old one is replaced, and its leg stops with it.
    const hw2 = new FakeAuthenticator();
    const { window, code } = openEnrolment(c.db, { ...C, replace: true }, t0);
    await processRegistration(c.db, item("registration", { code, credential: hw2.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
    confirmPasskey(c.db, fingerprintOf(hw2.spkiSha256), t0);
    expect(legStatus(c.db, leg.id)).toBe("REVOKED");
    expect(c.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'pq_leg.revoked' AND subject = ?").get(leg.id)).toMatchObject({ payload_json: expect.stringContaining("its passkey was revoked") });
    // The old leg vouches for no new one, and the requirement stays.
    const c2 = { db: c.db, hw: hw2, counter: 0 };
    expect(await bind(c2, new SoftLeg(), { vouch: leg })).toMatchObject({ ok: false });
    expect(pqRequired(c.db)).toBe(true);
    expect(revokeLegsOfPasskey(c.db, c.hw.credentialId, "own", t0)).toEqual([]);
  });
});

describe("recovering a lost leg: two people and a cooling-off, never the requirement lifted (M1)", () => {
  async function lost() {
    const c = await company();
    const leg = new SoftLeg();
    expect(await bind(c, leg)).toMatchObject({ ok: true });
    const anna = await addPerson(c, "anna");
    return { c, leg, anna };
  }

  it("binds a new leg for the passkey after the cooling-off, revoking the lost one, once; the requirement stays", async () => {
    const { c, leg, anna } = await lost();
    const r = await recovered(c, anna, new Date(t0.getTime() - 73 * HOUR));
    const next = new SoftLeg();
    expect(await bind(c, next)).toMatchObject({ ok: true, credential_id: next.id });
    expect(legStatus(c.db, leg.id)).toBe("REVOKED");
    expect(pqRequired(c.db)).toBe(true);
    expect(c.db.prepare("SELECT status FROM pq_leg_recoveries WHERE recovery_id = ?").get(r.recovery_id)).toEqual({ status: "USED" });
    // Used once: another leg needs the new one's vouch again.
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: false, reason: expect.stringMatching(/replaced only with that key's own signature/) });
  });

  it("refused: before the cooling-off ends, with one person, the same person twice, an agent, a forged signature, cancelled, or expired", async () => {
    const { c, anna } = await lost();
    // Confirmed now: it cools off for 72 hours.
    await recovered(c, anna, t0);
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: false, reason: expect.stringMatching(/after a recovery/) });
    expect(await bind(c, new SoftLeg(), { at: new Date(t0.getTime() + 71 * HOUR) })).toMatchObject({ ok: false });
    // One person only (twice).
    const d = await lost();
    const back = new Date(t0.getTime() - 80 * HOUR);
    const r = requestLegRecovery(d.c.db, { partner: d.c.hw.credentialId, by: "max", reason: "the laptop holding the key was stolen" }, "human", back);
    confirmLegRecovery(d.c.db, { recoveryId: r.recovery_id, response: d.c.hw.sign({ challenge: r.challenge, ...C, counter: ++d.c.counter }) }, "human", back);
    expect(() => confirmLegRecovery(d.c.db, { recoveryId: r.recovery_id, response: d.c.hw.sign({ challenge: r.challenge, ...C, counter: ++d.c.counter }) }, "human", back)).toThrow(/already confirmed this recovery: it takes two different people/);
    expect(await bind(d.c, new SoftLeg())).toMatchObject({ ok: false });
    // A stranger's authenticator, a signature over another challenge, an agent.
    expect(() => confirmLegRecovery(d.c.db, { recoveryId: r.recovery_id, response: new FakeAuthenticator().sign({ challenge: r.challenge, ...C, counter: 1 }) }, "human", back)).toThrow(/not an active approval passkey/);
    expect(() => confirmLegRecovery(d.c.db, { recoveryId: r.recovery_id, response: d.anna.hw.sign({ challenge: challengeFor("a".repeat(64)), ...C, counter: ++d.anna.counter }) }, "human", back)).toThrow(/the recovery is not confirmed/);
    expect(() => confirmLegRecovery(d.c.db, { recoveryId: r.recovery_id, response: d.anna.hw.sign({ challenge: r.challenge, ...C, counter: ++d.anna.counter }) }, "claude", back)).toThrow(/only a person/);
    expect(() => requestLegRecovery(d.c.db, { partner: d.c.hw.credentialId, by: "max", reason: "an agent asks for it" }, "payer", back)).toThrow(/only a person/);
    // Cancelled by any person while it cools off.
    const e = await lost();
    const re = await recovered(e.c, e.anna, new Date(t0.getTime() - 73 * HOUR));
    cancelLegRecovery(e.c.db, re.recovery_id, { by: "anna" }, "human", t0);
    expect(await bind(e.c, new SoftLeg())).toMatchObject({ ok: false });
    // Past its use window (seven days after the cooling-off).
    const f = await lost();
    await recovered(f.c, f.anna, new Date(t0.getTime() - (72 + 24 * 7 + 1) * HOUR));
    expect(await bind(f.c, new SoftLeg())).toMatchObject({ ok: false });
    for (const x of [c, d.c, e.c, f.c]) expect(pqRequired(x.db)).toBe(true);
  });
});

describe("recovering a lost leg: only a key live now counts (an outside reading, 24 Dec 2026)", () => {
  const revoke = (db: DB, id: string) => db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(id);
  async function lost() {
    const c = await company();
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: true });
    return { c, anna: await addPerson(c, "anna") };
  }

  it("refused: a recovery confirmed by a key revoked during the cooling-off binds no new leg", async () => {
    const { c, anna } = await lost();
    await recovered(c, anna, new Date(t0.getTime() - 73 * HOUR));
    revoke(c.db, anna.hw.credentialId);
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: false, reason: expect.stringMatching(/after a recovery/) });
  });

  it("refused: a first confirmation whose key was revoked starts no cooling-off with the second; a third person's does", async () => {
    const { c, anna } = await lost();
    const bob = await addPerson(c, "bob");
    const r = requestLegRecovery(c.db, { partner: c.hw.credentialId, by: "max", reason: "the laptop holding the post-quantum key was stolen" }, "human", t0);
    const confirm = (p: { hw: FakeAuthenticator; counter: number }) => confirmLegRecovery(c.db, { recoveryId: r.recovery_id, response: p.hw.sign({ challenge: r.challenge, ...C, counter: ++p.counter }) }, "human", t0);
    expect(confirm(anna)).toMatchObject({ confirmed_by: ["anna"], not_before: null });
    revoke(c.db, anna.hw.credentialId);
    expect(confirm(c)).toMatchObject({ confirmed_by: ["max"], not_before: null });
    expect(confirm(bob)).toMatchObject({ confirmed_by: ["max", "bob"], not_before: expect.any(String) });
  });
});

describe("recovering a lost leg: who is a person (4 Dec verification)", () => {
  async function confirmBoth(c: { db: DB; hw: FakeAuthenticator; counter: number }, second: { hw: FakeAuthenticator; counter: number }) {
    const r = requestLegRecovery(c.db, { partner: c.hw.credentialId, by: "max", reason: "the laptop holding the post-quantum key was stolen" }, "human", t0);
    confirmLegRecovery(c.db, { recoveryId: r.recovery_id, response: c.hw.sign({ challenge: r.challenge, ...C, counter: ++c.counter }) }, "human", t0);
    return () => confirmLegRecovery(c.db, { recoveryId: r.recovery_id, response: second.hw.sign({ challenge: r.challenge, ...C, counter: ++second.counter }) }, "human", t0);
  }

  it("where the ledger names the account behind each key (Purser Cloud), the account decides: one account's two keys count once, however labelled", async () => {
    const c = await company();
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: true });
    const other = await addPerson(c, "anna");
    c.db.exec("CREATE TABLE IF NOT EXISTS engine_passkey_people (credential_id TEXT PRIMARY KEY, person TEXT NOT NULL)");
    c.db.prepare("INSERT INTO engine_passkey_people (credential_id, person) VALUES (?, 'u_max'), (?, 'u_max')").run(c.hw.credentialId, other.hw.credentialId);
    expect(await confirmBoth(c, other)).toThrow(/max already confirmed this recovery: it takes two different people \(another key of the same person counts once\)/);
    expect(c.db.prepare("SELECT status FROM pq_leg_recoveries").get()).toEqual({ status: "REQUESTED" });
    // Two accounts: two people, and the cooling-off starts.
    const d = await company();
    expect(await bind(d, new SoftLeg())).toMatchObject({ ok: true });
    const anna = await addPerson(d, "anna");
    d.db.exec("CREATE TABLE IF NOT EXISTS engine_passkey_people (credential_id TEXT PRIMARY KEY, person TEXT NOT NULL)");
    d.db.prepare("INSERT INTO engine_passkey_people (credential_id, person) VALUES (?, 'u_max'), (?, 'u_anna')").run(d.hw.credentialId, anna.hw.credentialId);
    expect((await confirmBoth(d, anna))()).toMatchObject({ confirmed_by: ["max", "anna"], not_before: expect.any(String) });
  });

  it("refuses two accounts under one display name: the same account OR the same name is one person (src/policy/samePeople.ts)", async () => {
    const c = await company();
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: true });
    // Another key under max's name (in Purser Cloud a second account can carry the same display name).
    const namesake = { hw: new FakeAuthenticator(), counter: 0 };
    const w = openEnrolment(c.db, { ...C, extraKey: "max (treasury)" }, t0);
    await processRegistration(c.db, item("registration", { code: w.code, credential: namesake.hw.register({ challenge: w.window.challenge, ...C }) }), { label: "max (treasury)" }, t0);
    confirmPasskey(c.db, fingerprintOf(namesake.hw.spkiSha256), t0);
    c.db.exec("CREATE TABLE IF NOT EXISTS engine_passkey_people (credential_id TEXT PRIMARY KEY, person TEXT NOT NULL)");
    c.db.prepare("INSERT INTO engine_passkey_people (credential_id, person) VALUES (?, 'u_max'), (?, 'u_other')").run(c.hw.credentialId, namesake.hw.credentialId);
    expect(await confirmBoth(c, namesake)).toThrow(/max already confirmed this recovery: it takes two different people/);
    expect(c.db.prepare("SELECT status FROM pq_leg_recoveries").get()).toEqual({ status: "REQUESTED" });
  });
});

describe("a binding window is judged on the secure clock (4 Dec review)", () => {
  const floorAt = (db: DB, ms: number) => {
    ensureSecureTimeTables(db);
    db.prepare("INSERT INTO secure_time_readings (bundle_sha256, lo_ms, hi_ms, agree_json, outvoted_json, bundle_json, local_at, source) VALUES (?, ?, NULL, '[]', '[]', '{}', ?, 'bundle')").run(`f${ms}`.padEnd(64, "0"), ms, t0.toISOString());
  };

  it("a local clock set back keeps no window open past its ten minutes of verified time, and a new window starts at the verified time", async () => {
    const c = await company();
    startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
    expect(openLegWindow(c.db, c.hw.credentialId, new Date(t0.getTime() + 60_000))).not.toBeNull();
    // A verified time 20 minutes on: the window is over, though the local clock says one minute.
    floorAt(c.db, t0.getTime() + 20 * 60_000);
    expect(openLegWindow(c.db, c.hw.credentialId, new Date(t0.getTime() + 60_000))).toBeNull();
    const leg = new SoftLeg();
    const ch = challengeFor(pqBindHash(c.hw.credentialId, leg.id, leg.spkiSha256));
    const credential = await leg.register({ challenge: "x".repeat(43), ...C });
    expect(await finishPqLeg(c.db, { partner: c.hw.credentialId, credential, partner_binding: c.hw.sign({ challenge: ch, ...C, counter: ++c.counter }), pq_binding: await leg.sign({ challenge: ch, ...C }) }, new Date(t0.getTime() + 60_000))).toEqual({ ok: false, reason: "no post-quantum key binding is open; start again" });
    startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
    const row = c.db.prepare("SELECT opened_at FROM pq_leg_windows WHERE status = 'OPEN'").get() as { opened_at: string };
    expect(row.opened_at).toBe(new Date(t0.getTime() + 20 * 60_000).toISOString());
  });
});

describe("a leg's binding and every revocation of it are in the company's key log (4 Dec review)", () => {
  it("bound: a pq_approval_key entry on the binding; removed with its own signature, replaced, or with its passkey: a revoke entry", async () => {
    const c = await company();
    const signer = keyLogSignerFromSeed(Buffer.alloc(32, 7), "0123456789abcdef0123456789abcdef");
    useKeyLog(c.db, { tenantId: "t_pq", logId: signer.logId, pinned: signer, signer, lastSeen: null });
    try {
      expect(adoptActiveKeys(c.db, t0)).toBe(1);
      const a = new SoftLeg(), b = new SoftLeg(-50);
      expect(await bind(c, a)).toMatchObject({ ok: true });
      // Replaced with its own vouch: logged as a replacement.
      expect(await bind(c, b, { vouch: a })).toMatchObject({ ok: true, replaced: a.id });
      // Removed with its own signature.
      expect(await revokePqLeg(c.db, { credential_id: b.id, assertion: await b.sign({ challenge: challengeFor(pqRevokeHash(b.id)), ...C }) }, t0)).toMatchObject({ ok: true });
      const v = verifiedKeyLog(c.db)!;
      if (!v.ok) throw new Error(v.reason);
      const entries = v.log.entries.map((e) => [e.event, e.key_type, e.credential_id, e.authorised_by.kind === "operator" ? e.authorised_by.how : e.authorised_by.kind]);
      expect(entries).toEqual([
        ["enrol", "passkey", c.hw.credentialId, "first_key"],
        ["enrol", "pq_approval_key", a.id, "pq_bound"],
        ["replace", "pq_approval_key", b.id, "pq_bound"],
        ["revoke", "pq_approval_key", b.id, "own"],
      ]);
      expect(v.log.replay.problems).toEqual([]);
      expect(v.log.replay.keys.get(a.id)?.status).toBe("revoked");
      // The SDK's own replay of the same log agrees: no problem in any entry.
      const sdk = checkKeyLog(keyLogProofs(c.db, {}) as unknown as KeyLogAnswer, { pins: { logId: signer.logId, ed25519: signer.publicKey, mlDsa65: signer.pqPublicKey }, mlDsa65: (pub, msg, sig, ctx) => ml_dsa65.verify(sig, msg, pub, { context: ctx }) });
      expect(sdk).toMatchObject({ ok: true, problems: [] });
    } finally {
      dropKeyLog(c.db);
    }
  });

  it("a leg revoked with its passkey is logged as revoked", async () => {
    const c = await company();
    const signer = keyLogSignerFromSeed(Buffer.alloc(32, 9), "fedcba9876543210fedcba9876543210");
    useKeyLog(c.db, { tenantId: "t_pq2", logId: signer.logId, pinned: signer, signer, lastSeen: null });
    try {
      adoptActiveKeys(c.db, t0);
      const leg = new SoftLeg();
      expect(await bind(c, leg)).toMatchObject({ ok: true });
      c.db.transaction(() => { revokeLegsOfPasskey(c.db, c.hw.credentialId, "veto", t0); })();
      const v = verifiedKeyLog(c.db)!;
      if (!v.ok) throw new Error(v.reason);
      expect(v.log.entries.at(-1)).toMatchObject({ event: "revoke", credential_id: leg.id, authorised_by: { kind: "operator", how: "veto" } });
      expect(legStatus(c.db, leg.id)).toBe("REVOKED");
    } finally {
      dropKeyLog(c.db);
    }
  });
});
