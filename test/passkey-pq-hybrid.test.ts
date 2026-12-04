// Hybrid post-quantum approval (passkey + ML-DSA-65), 4 Dec. A platform passkey signs ES256 only, so a second key, ML-DSA-65,
// is made and kept in the browser's dedicated worker (src/passkey/pqWorker.ts), wrapped under a key from the passkey's PRF
// output; once a passkey has one, it approves only with BOTH legs over the same terms_sha256, and the execution guard
// checks both again before any transfer. Never weaker than the passkey alone: the passkey's signature over
// SHA-256("purser/approve/v1" ‖ terms_sha256) stays required exactly as before (invariant 1), and is re-checked (2).
// The browser's own code (src/passkey/pqClient.ts through the worker's handle()) runs here, with a PRF authenticator
// (test/support/prfAuthenticator.ts), on the runner (the inbox) and in Purser Cloud (its routes).
// Breaks if: an ES256-only approval or an ML-DSA-only one passes once enrolled; a PQ leg over other terms, by another
// key, or replayed for other terms passes; the key can be paired with another passkey; a wrong PRF output unwraps; a
// removal without both legs passes; a classical company stops approving or is not labelled; a tampered or deleted
// stored leg lets the guard run a transfer; the PRF output or a seed reaches the server.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { openDb, type DB } from "../src/db/open.js";
import { canonicalTerms, TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { activePasskey, confirmPasskey, fingerprintOf, hasMlDsaKey, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processPolicyRequest, processPqKey, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { activePqKey, approvalKeyKinds, CLASSICAL_WORDS, HYBRID_WORDS, hybridPolicy, pqCompanyId, pqKeyRecords, REQUIRE_HYBRID, reverifyPqKeys } from "../src/passkey/pqApproval.js";
import { fromB64u, prfExtension, prfOutputOf, toB64u, withoutPrf, type PqKeyRecord } from "../src/passkey/pqClient.js";
import { PQ_ALG, PQ_PRF_LABEL, PQ_PRF_SALT_HEX, PQ_WRAPPED_BYTES } from "../src/passkey/pqShared.js";
import { PQ_PRF_SALT_HEX_UI } from "../cloud/src/pqHybridUi.js";
import { handle, pendingKeys, type PqResponse } from "../src/passkey/pqWorker.js";
import { challengeFor, reverifyPasskeyApprovals } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { verifyProofBundle, type ProofBundle } from "../src/proof/bundle.js";
import { consoleCsp } from "../cloud/src/console.js";
import { PAY_BODY_MAX_BYTES } from "../cloud/src/try/engineRoutes.js";
import { ADMIN_TOKEN, ORIGIN as CLOUD_ORIGIN, RP as CLOUD_RP, testCloud, type TestCloud } from "./support/cloud.js";
import { PrfAuthenticator } from "./support/prfAuthenticator.js";

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const t0 = new Date("2026-12-04T10:00:00Z");
const SALT = prfExtension().prf.eval.first;
let tickets = 0, ids = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `pqh-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
const refundTerms = (id: string, total: string): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2026-12-04T10:10:00Z", total });
function propose(db: DB, id: string, total = "0.60"): string {
  const terms = refundTerms(id, total);
  createProposal(db, { terms, createdBy: "support" }, t0);
  return termsHash(terms);
}
/** The worker's answer, or its error thrown. */
async function ask<T>(m: Record<string, unknown>): Promise<T> {
  const r: PqResponse = await handle({ id: ++ids, ...m } as never);
  if (!r.ok) throw new Error(r.error);
  return r.value as T;
}
const prfBuf = (credential: AuthenticationResponseJSON): ArrayBuffer | null => {
  const p = prfOutputOf(credential.clientExtensionResults);
  return p ? (p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength) as ArrayBuffer) : null;
};

/** A passkey enrolled on a fresh runner ledger (classical until it enrols a post-quantum key). */
async function runner(auth = new PrfAuthenticator(), db = openDb(":memory:")) {
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN, ...(activePasskey(db) ? { addPerson: `p${++ids}` } : {}) }, t0);
  const reg = auth.registerWithPrf({ challenge: window.challenge, origin: ORIGIN, rpId: RP });
  expect(await processRegistration(db, item("registration", { code, credential: withoutPrf(reg) }), { label: "max" }, t0)).toMatchObject({ status: "pending" });
  confirmPasskey(db, fingerprintOf(auth.spkiSha256), t0);
  return { db, auth };
}

/** The page's enrolment, as the console runs it: a new key in the worker, one ceremony (assertion + PRF), both legs sent. */
async function enrolBody(db: DB, auth: PrfAuthenticator, o: { origin?: string; rpId?: string; counter?: number; company?: string } = {}) {
  const k = await ask<{ handle: string; key_id: string; challenge: string }>({ op: "new", credential_id: auth.credentialId, company_id: o.company ?? pqCompanyId(db, t0) });
  const signed = auth.assert({ challenge: k.challenge, origin: o.origin ?? ORIGIN, rpId: o.rpId ?? RP, counter: o.counter ?? 1 }, SALT);
  const enrolment = await ask<Record<string, unknown>>({ op: "enrol", handle: k.handle, prf: prfBuf(signed) });
  return { op: "enrol", credential: withoutPrf(signed), ...enrolment };
}
async function enrolHybrid(db: DB, auth: PrfAuthenticator, counter = 1, at = t0) {
  const out = await processPqKey(db, item("pq_key", await enrolBody(db, auth, { counter })), at);
  expect(out, out.message).toMatchObject({ status: "enrolled" });
  return activePqKey(db, auth.credentialId)!;
}
const recordOf = (db: DB, credentialId: string): PqKeyRecord => pqKeyRecords(db, [credentialId], t0).keys[0]! as PqKeyRecord;

/** One Face ID: the passkey's assertion over the unchanged challenge AND the PRF output; the worker signs the PQ leg. */
async function hybridApproval(db: DB, auth: PrfAuthenticator, id: string, hash: string, counter: number, o: { pqOver?: string; record?: PqKeyRecord } = {}) {
  const credential = auth.assert({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter }, SALT);
  const pq = await ask<{ key_id: string; signature: string }>({ op: "approve", record: o.record ?? recordOf(db, auth.credentialId), prf: prfBuf(credential), signed_sha256: o.pqOver ?? hash });
  return { proposal_id: id, terms_sha256: hash, credential: withoutPrf(credential), pq };
}
const approve = (db: DB, body: unknown, id = "P-0001") => processAssertion(db, item("assertion", body, id), t0);
/** The company's "require hybrid approvals" set to `on` at its next version, signed by both legs of `auth`'s hybrid key (the page's flow). */
async function policyBody(db: DB, auth: PrfAuthenticator, on: boolean, counter: number, version = hybridPolicy(db).version + 1) {
  const rec = recordOf(db, auth.credentialId);
  const { challenge } = await ask<{ binding: string; challenge: string }>({ op: "policy_binding", company_id: rec.company_id, on, version });
  const signed = auth.assert({ challenge, origin: ORIGIN, rpId: RP, counter }, SALT);
  const leg = await ask<{ key_id: string; signature: string }>({ op: "policy", record: rec, prf: prfBuf(signed), on, version });
  return { op: "policy", on, version, credential: withoutPrf(signed), ...leg };
}

describe("the bytes the browser and the server agree on", () => {
  it("the PRF input is SHA-256(\"purser/pq-approval-key/v1\"), asked with prf.eval.first; the PRF output never leaves the page", async () => {
    expect(PQ_PRF_SALT_HEX).toBe(createHash("sha256").update(PQ_PRF_LABEL).digest("hex"));
    expect(PQ_PRF_SALT_HEX_UI).toBe(PQ_PRF_SALT_HEX);
    expect(Buffer.from(SALT).toString("hex")).toBe(PQ_PRF_SALT_HEX);
    const a = new PrfAuthenticator();
    const signed = a.assert({ challenge: "AAAA", origin: ORIGIN, rpId: RP }, SALT);
    expect(prfOutputOf(signed.clientExtensionResults)).toHaveLength(32);
    expect(withoutPrf(signed).clientExtensionResults).toEqual({});
    expect(withoutPrf({ clientExtensionResults: { prf: { enabled: true, results: { first: "x" } } } })).toEqual({ clientExtensionResults: { prf: { enabled: true } } });
    // No user verification: no PRF output (the PRF for user-verified requests, WebAuthn L3 10.1.4).
    expect(a.assert({ challenge: "AAAA", origin: ORIGIN, rpId: RP, userVerified: false }, SALT).clientExtensionResults).toEqual({});
  });

  it("a credential that still carries the PRF output is refused at every door, and nothing is stored", async () => {
    const { db, auth } = await runner();
    const hash = propose(db, "P-0001");
    const leaked = auth.assert({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 1 }, SALT);
    expect(await approve(db, { proposal_id: "P-0001", terms_sha256: hash, credential: leaked })).toMatchObject({ status: "refused", message: expect.stringMatching(/PRF output/) });
    const body = await enrolBody(db, auth);
    expect(await processPqKey(db, item("pq_key", { ...body, credential: leaked }), t0)).toMatchObject({ status: "refused", message: expect.stringMatching(/PRF output/) });
    expect(db.prepare("SELECT COUNT(*) AS n FROM passkey_assertions").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM pq_approval_keys").get()).toEqual({ n: 0 });
  });
});

describe("the runner: enrol with PRF, approve with both legs, and every refusal", () => {
  it("enrols: the server keeps the public key and a 48-byte wrapped seed, never the seed or the PRF output; labelled hybrid", async () => {
    const { db, auth } = await runner();
    expect(approvalKeyKinds(db)).toEqual([expect.objectContaining({ kind: "classical", words: CLASSICAL_WORDS })]);
    const body = await enrolBody(db, auth);
    expect(await processPqKey(db, item("pq_key", body), t0)).toMatchObject({ status: "enrolled" });
    const key = activePqKey(db, auth.credentialId)!;
    // The default key type: ML-DSA-87 (COSE alg -50), FIPS 204's highest category; its public key is 2592 bytes.
    expect({ alg: key.alg, default: PQ_ALG, pub: fromB64u(key.public_key).length }).toEqual({ alg: -50, default: -50, pub: 2592 });
    expect(fromB64u(key.wrapped_seed)).toHaveLength(PQ_WRAPPED_BYTES);
    expect(createHash("sha256").update(fromB64u(key.public_key)).digest("hex")).toBe(key.key_id);
    expect(approvalKeyKinds(db)).toEqual([expect.objectContaining({ kind: "hybrid", words: HYBRID_WORDS, pq_key_id: key.key_id, pq_alg: "ML-DSA-87" })]);
    expect(HYBRID_WORDS).toBe("hybrid post-quantum approval (passkey + ML-DSA-87)");
    expect(hasMlDsaKey(db)).toBe(true);
    // The PRF output appears nowhere in the ledger (it was in the browser only).
    const prf = auth.prfOf(SALT)!.toString("base64url");
    const dump = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t.name}"`).all())).join("");
    expect(dump.includes(prf)).toBe(false);
    expect(pendingKeys()).toBe(0);
    expect(await reverifyPqKeys(db)).toEqual([expect.objectContaining({ ok: true })]);
    // A replayed enrolment (the same key) is refused: a key id is never enrolled twice.
    expect(await processPqKey(db, item("pq_key", body), t0)).toMatchObject({ status: "refused" });
  });

  it("approves with both legs in one ceremony; the guard checks both and npm run verify checks both", async () => {
    const { db, auth } = await runner();
    await enrolHybrid(db, auth);
    const hash = propose(db, "P-0001");
    expect(await approve(db, await hybridApproval(db, auth, "P-0001", hash, 2))).toMatchObject({ status: "approved" });
    const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'proposal.approved'").get() as { payload_json: string };
    expect(JSON.parse(row.payload_json).passkey).toMatchObject({ pq_alg: "ML-DSA-87", pq_key_id: activePqKey(db, auth.credentialId)!.key_id });
    expect(beginExecution(db, "P-0001", undefined, t0)).toEqual(refundTerms("P-0001", "0.60"));
    expect(await reverifyPasskeyApprovals(db)).toEqual([expect.objectContaining({ ok: true, what: "passkey approval P-0001" })]);
  });

  it("once enrolled, ES256 alone is refused (no downgrade), and ML-DSA alone is refused (the passkey's own signature stays required)", async () => {
    const { db, auth } = await runner();
    await enrolHybrid(db, auth);
    const hash = propose(db, "P-0001");
    const both = await hybridApproval(db, auth, "P-0001", hash, 2);
    // ES256 alone: the passkey's genuine signature over the exact terms, no ML-DSA leg.
    expect(await approve(db, { ...both, pq: undefined })).toMatchObject({ status: "refused", message: expect.stringMatching(/needs its ML-DSA signature/) });
    // ML-DSA alone: the genuine PQ leg with a passkey signature that is not this passkey's (another passkey under its id).
    const other = new PrfAuthenticator();
    const forged = { ...other.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 3 }), id: auth.credentialId, rawId: auth.credentialId };
    expect(await approve(db, { ...both, credential: forged })).toMatchObject({ status: "refused", message: "the signature does not verify" });
    // Or the passkey's signature over other terms beside a PQ leg over these.
    const elsewhere = auth.sign({ challenge: challengeFor(termsHash(refundTerms("P-0001", "0.61"))), origin: ORIGIN, rpId: RP, counter: 4 });
    expect(await approve(db, { ...both, credential: elsewhere })).toMatchObject({ status: "refused" });
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = 'P-0001'").get()).toEqual({ status: "PENDING_APPROVAL" });
    expect(await approve(db, both)).toMatchObject({ status: "approved" });
  });

  it("refuses a PQ leg over 0.61 when the terms are 0.60, and the replay of a leg from other terms", async () => {
    const { db, auth } = await runner();
    await enrolHybrid(db, auth);
    const h60 = propose(db, "P-0001", "0.60");
    const h61 = termsHash(refundTerms("P-0001", "0.61"));
    expect(await approve(db, await hybridApproval(db, auth, "P-0001", h60, 2, { pqOver: h61 }))).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify over these exact terms/) });
    // A leg made for P-0002 replayed beside a fresh passkey signature for P-0001.
    const h2 = propose(db, "P-0002", "0.60");
    const forP2 = await hybridApproval(db, auth, "P-0002", h2, 3);
    const forP1 = await hybridApproval(db, auth, "P-0001", h60, 4);
    expect(await approve(db, { ...forP1, pq: forP2.pq })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify over these exact terms/) });
    expect(await approve(db, forP1)).toMatchObject({ status: "approved" });
  });

  it("refuses an ML-DSA signature by another key, and binds the key to exactly this passkey", async () => {
    const { db, auth } = await runner();
    await enrolHybrid(db, auth);
    const hash = propose(db, "P-0001");
    const ok = await hybridApproval(db, auth, "P-0001", hash, 2);
    // Another ML-DSA-65 key's signature over the very message, claiming this passkey's key id.
    const { secretKey } = ml_dsa65.keygen(new Uint8Array(32).fill(9));
    const msg = Buffer.concat([Buffer.from("purser/approve-pq/v1"), Buffer.from(hash, "hex")]);
    const alien = toB64u(ml_dsa65.sign(msg, secretKey, { context: new TextEncoder().encode("purser/approve-pq/v1") }));
    expect(await approve(db, { ...ok, pq: { ...ok.pq, signature: alien } })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify/) });
    expect(await approve(db, { ...ok, pq: { ...ok.pq, key_id: "0".repeat(64) } })).toMatchObject({ status: "refused", message: expect.stringMatching(/names another key/) });
    // A second person's passkey (classical) cannot carry the first one's leg, nor enrol a key bound to the first one.
    const anna = new PrfAuthenticator();
    await runner(anna, db);
    const annaSigned = anna.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 1 });
    expect(await approve(db, { ...ok, credential: annaSigned })).toMatchObject({ status: "refused", message: expect.stringMatching(/no post-quantum approval key enrolled/) });
    const maxsKey = await enrolBody(db, auth, { counter: 7 });
    const maxChallenge = (JSON.parse(Buffer.from((maxsKey.credential as AuthenticationResponseJSON).response.clientDataJSON, "base64url").toString()) as { challenge: string }).challenge;
    const annaOver = anna.sign({ challenge: maxChallenge, origin: ORIGIN, rpId: RP, counter: 2 });
    expect(await processPqKey(db, item("pq_key", { ...maxsKey, credential: annaOver }), t0)).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify/) });
    // An enrolment bound to another company does not verify here either.
    expect(await processPqKey(db, item("pq_key", await enrolBody(db, anna, { company: "co_other", counter: 3 })), t0)).toMatchObject({ status: "refused" });
    expect(activePqKey(db, anna.credentialId)).toBeNull();
  });

  it("a wrong PRF output does not unwrap (AES-GCM refuses): the worker answers an error and no approval is sent", async () => {
    const { db, auth } = await runner();
    await enrolHybrid(db, auth);
    const hash = propose(db, "P-0001");
    const credential = auth.assert({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 2 }, SALT);
    const wrong = new Uint8Array(32).fill(7).buffer;
    await expect(ask({ op: "approve", record: recordOf(db, auth.credentialId), prf: wrong, signed_sha256: hash })).rejects.toThrow(/does not unlock this post-quantum approval key \(AES-GCM refused it\); nothing was sent/);
    // Another passkey's PRF output (a synced device of someone else), and none at all, fail the same way.
    const otherPrf = new PrfAuthenticator().prfOf(SALT)!;
    await expect(ask({ op: "approve", record: recordOf(db, auth.credentialId), prf: otherPrf.buffer.slice(otherPrf.byteOffset, otherPrf.byteOffset + 32), signed_sha256: hash })).rejects.toThrow(/AES-GCM refused/);
    await expect(ask({ op: "approve", record: recordOf(db, auth.credentialId), prf: null, signed_sha256: hash })).rejects.toThrow(/gave no PRF output/);
    // A wrapped seed moved to another company or passkey (its AES-GCM additional data) does not unwrap either.
    await expect(ask({ op: "approve", record: { ...recordOf(db, auth.credentialId), company_id: "co_other" }, prf: prfBuf(credential), signed_sha256: hash })).rejects.toThrow(/AES-GCM refused/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM passkey_assertions").get()).toEqual({ n: 0 });
  });

  it("removing the key needs both legs; then the passkey approves classically and what the key co-signed that has not run does not run", async () => {
    const { db, auth } = await runner();
    const key = await enrolHybrid(db, auth);
    const hash = propose(db, "P-0001");
    expect(await approve(db, await hybridApproval(db, auth, "P-0001", hash, 2))).toMatchObject({ status: "approved" });
    const rec = recordOf(db, auth.credentialId);
    const { binding, challenge } = await ask<{ binding: string; challenge: string }>({ op: "removal_binding", record: rec });
    expect(challenge).toBe(challengeFor(binding));
    const signed = auth.assert({ challenge: challengeFor(binding), origin: ORIGIN, rpId: RP, counter: 3 }, SALT);
    const leg = await ask<{ key_id: string; signature: string }>({ op: "remove", record: rec, prf: prfBuf(signed) });
    const credential = withoutPrf(signed);
    // The passkey alone (an ML-DSA signature that is not the key's): refused.
    const { secretKey } = ml_dsa65.keygen(new Uint8Array(32).fill(3));
    const alien = toB64u(ml_dsa65.sign(new Uint8Array(1), secretKey));
    expect(await processPqKey(db, item("pq_key", { op: "remove", key_id: key.key_id, credential, signature: alien }), t0)).toMatchObject({ status: "refused", message: expect.stringMatching(/both legs/) });
    // The ML-DSA leg alone (beside another passkey's signature under this id): refused.
    const other = { ...new PrfAuthenticator().sign({ challenge: challengeFor(binding), origin: ORIGIN, rpId: RP, counter: 4 }), id: auth.credentialId, rawId: auth.credentialId };
    expect(await processPqKey(db, item("pq_key", { op: "remove", key_id: key.key_id, credential: other, signature: leg.signature }), t0)).toMatchObject({ status: "refused" });
    expect(activePqKey(db, auth.credentialId)).not.toBeNull();
    // Both legs, but the company requires hybrid approvals (a new company, armed by this key): the key would approve
    // nothing without it, so it stays until the requirement is turned off, with both legs too.
    expect(hybridPolicy(db)).toMatchObject({ on: true, armed: true, enforced: true });
    expect(await processPqKey(db, item("pq_key", { op: "remove", ...leg, credential }), t0)).toMatchObject({ status: "refused", message: expect.stringMatching(/requires hybrid approvals/) });
    expect(await processPqKey(db, item("pq_key", await policyBody(db, auth, false, 5)), t0)).toMatchObject({ status: "policy", message: expect.stringMatching(/is now off/) });
    // Both legs (a new ceremony: the passkey's counter moved on): removed.
    const again = auth.assert({ challenge: challengeFor(binding), origin: ORIGIN, rpId: RP, counter: 6 }, SALT);
    const leg2 = await ask<{ key_id: string; signature: string }>({ op: "remove", record: rec, prf: prfBuf(again) });
    expect(await processPqKey(db, item("pq_key", { op: "remove", ...leg2, credential: withoutPrf(again) }), t0)).toMatchObject({ status: "removed" });
    expect(approvalKeyKinds(db)).toEqual([expect.objectContaining({ kind: "classical" })]);
    expect(await reverifyPqKeys(db)).toEqual([expect.objectContaining({ ok: true, detail: expect.stringMatching(/removed by a request both legs signed/) })]);
    // P-0001 was approved with the key's leg and has not run: with the key removed, the guard refuses it.
    expect(() => beginExecution(db, "P-0001", undefined, t0)).toThrow(/was removed before the payment began/);
    // A classical approval now passes, and a PQ leg beside it is refused (the page and the ledger would disagree).
    const h2 = propose(db, "P-0002");
    const classical = { proposal_id: "P-0002", terms_sha256: h2, credential: auth.sign({ challenge: challengeFor(h2), origin: ORIGIN, rpId: RP, counter: 7 }) };
    expect(await approve(db, { ...classical, pq: leg }, "P-0002")).toMatchObject({ status: "refused" });
    expect(await approve(db, classical, "P-0002")).toMatchObject({ status: "approved" });
    expect(beginExecution(db, "P-0002", undefined, t0)).toMatchObject({ total: "0.60" });
  });

  it("the fallback: a passkey without PRF stays classical, labelled \"classical (no post-quantum leg)\", and approves as before", async () => {
    const { db, auth } = await runner(new PrfAuthenticator({ prf: false }));
    await expect(enrolBody(db, auth)).rejects.toThrow(/gave no PRF output: it cannot hold a post-quantum approval key, so it stays classical/);
    expect(pendingKeys()).toBe(0);
    expect(approvalKeyKinds(db)).toEqual([expect.objectContaining({ kind: "classical", words: "classical (no post-quantum leg)" })]);
    // A new company: "require hybrid approvals" is on by default, in force from its first hybrid key (none yet).
    expect(hybridPolicy(db)).toMatchObject({ on: true, armed: false, enforced: false, how: "new company: on by default" });
    const hash = propose(db, "P-0001");
    expect(await approve(db, { proposal_id: "P-0001", terms_sha256: hash, credential: auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 1 }) })).toMatchObject({ status: "approved" });
    expect(beginExecution(db, "P-0001", undefined, t0)).toMatchObject({ total: "0.60" });
    expect(hasMlDsaKey(db)).toBe(false);
  });

  it("the guard refuses a transfer when the stored PQ leg was tampered with, deleted or moved to other terms", async () => {
    for (const tamper of ["flip", "delete", "terms"] as const) {
      const { db, auth } = await runner();
      await enrolHybrid(db, auth);
      const hash = propose(db, "P-0001");
      expect(await approve(db, await hybridApproval(db, auth, "P-0001", hash, 2))).toMatchObject({ status: "approved" });
      if (tamper === "flip") {
        const s = (db.prepare("SELECT signature FROM pq_approval_signatures").get() as { signature: string }).signature;
        const raw = fromB64u(s); raw[100] = raw[100]! ^ 1;
        db.prepare("UPDATE pq_approval_signatures SET signature = ?").run(toB64u(raw));
      } else if (tamper === "delete") db.prepare("DELETE FROM pq_approval_signatures").run();
      else db.prepare("UPDATE pq_approval_signatures SET signed_sha256 = ?").run(termsHash(refundTerms("P-0001", "0.61")));
      const why = { flip: /ML-DSA-87\) leg of passkey .* does not verify over the exact terms/, delete: /signed without its post-quantum leg/, terms: /post-quantum leg of passkey .* signed other terms/ }[tamper];
      expect(() => beginExecution(db, "P-0001", undefined, t0)).toThrow(why);
      expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = 'P-0001'").get()).toEqual({ status: "APPROVED" });
      expect((await reverifyPasskeyApprovals(db))[0]).toMatchObject({ ok: false });
    }
  });

  it("a hybrid passkey's policy change from the phone needs its PQ leg before anything becomes a proposal", async () => {
    const { db, auth } = await runner();
    await enrolHybrid(db, auth);
    const terms = { schema: TERMS_SCHEMA, kind: "policy_change", proposal_id: "C-0a1b2c3d", expires_at: "2026-12-04T10:10:00Z", reason: "tighten",
      changes: [{ key: "cap.sourcing", label: "Sourcing agent: most per payment", from: "", to: "0.03" }] } as unknown as Terms;
    const hash = termsHash(terms);
    const signed = auth.assert({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 2 }, SALT);
    const request = (pq?: unknown) => item("policy", { canonical: canonicalTerms(terms), terms_sha256: hash, credential: withoutPrf(signed), ...(pq ? { pq } : {}) });
    expect(await processPolicyRequest(db, request(), t0)).toMatchObject({ status: "refused", message: expect.stringMatching(/needs its ML-DSA signature/) });
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    const pq = await ask({ op: "approve", record: recordOf(db, auth.credentialId), prf: prfBuf(signed), signed_sha256: hash });
    expect(await processPolicyRequest(db, request(pq), t0)).toMatchObject({ status: "approved" });
  });
});

describe("hybrid by default: the company's \"require hybrid approvals\"", () => {
  it("a new company: on by default; once a key is hybrid, a classical key's approval is refused at intake and at the guard", async () => {
    const { db, auth } = await runner();
    expect(hybridPolicy(db)).toMatchObject({ on: true, armed: false });
    // Before any hybrid key, a classical approval still works (the fallback); it is approved, not yet run.
    const h1 = propose(db, "P-0001");
    expect(await approve(db, { proposal_id: "P-0001", terms_sha256: h1, credential: auth.sign({ challenge: challengeFor(h1), origin: ORIGIN, rpId: RP, counter: 1 }) })).toMatchObject({ status: "approved" });
    // A second person with a classical key, then the CFO's key becomes hybrid: the requirement is in force.
    const anna = new PrfAuthenticator({ prf: false });
    await runner(anna, db);
    await enrolHybrid(db, auth, 2, new Date(t0.getTime() + 60_000));
    expect(hybridPolicy(db)).toMatchObject({ on: true, armed: true, enforced: true });
    const h2 = propose(db, "P-0002");
    expect(await approve(db, { proposal_id: "P-0002", terms_sha256: h2, credential: anna.sign({ challenge: challengeFor(h2), origin: ORIGIN, rpId: RP, counter: 1 }) }, "P-0002"))
      .toMatchObject({ status: "refused", message: REQUIRE_HYBRID });
    // The classical approval of P-0001, made before, does not run now either: the guard refuses it before money moves.
    expect(() => beginExecution(db, "P-0001", undefined, t0)).toThrow(/requires hybrid approvals: a classical signature does not count before the payment begins/);
    // The hybrid key approves with both legs.
    expect(await approve(db, await hybridApproval(db, auth, "P-0002", h2, 3), "P-0002")).toMatchObject({ status: "approved" });
    expect(beginExecution(db, "P-0002", undefined, t0)).toMatchObject({ total: "0.60" });
  });

  it("an existing company: off until every approval key is hybrid, then on by itself", async () => {
    const { db, auth } = await runner();
    // As a ledger from before (keys enrolled, no setting): off.
    db.prepare("UPDATE pq_company SET require_hybrid = NULL, require_version = 0, require_how = NULL").run();
    expect(hybridPolicy(db)).toMatchObject({ on: false, enforced: false });
    const anna = new PrfAuthenticator();
    await runner(anna, db);
    await enrolHybrid(db, auth);
    // One of two keys hybrid: still off, and anna's classical key approves.
    expect(hybridPolicy(db)).toMatchObject({ on: false, armed: true, enforced: false });
    const h1 = propose(db, "P-0001");
    expect(await approve(db, { proposal_id: "P-0001", terms_sha256: h1, credential: anna.sign({ challenge: challengeFor(h1), origin: ORIGIN, rpId: RP, counter: 1 }) })).toMatchObject({ status: "approved" });
    // Both hybrid: on, in force.
    await enrolHybrid(db, anna, 2);
    expect(hybridPolicy(db)).toMatchObject({ on: true, enforced: true, how: "existing company: on since every approval key became hybrid" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'pq_policy.require_hybrid_on' AND payload_json LIKE '%every approval key%'").get()).toEqual({ n: 1 });
  });

  it("turning it off needs both legs at the next version: a classical signature alone, another key's leg and a replay are refused", async () => {
    const { db, auth } = await runner();
    await enrolHybrid(db, auth);
    const off = await policyBody(db, auth, false, 3);
    // The passkey alone: an ML-DSA signature that is not the key's.
    const { secretKey } = ml_dsa65.keygen(new Uint8Array(32).fill(4));
    expect(await processPqKey(db, item("pq_key", { ...off, signature: toB64u(ml_dsa65.sign(new Uint8Array(1), secretKey)) }), t0)).toMatchObject({ status: "refused", message: expect.stringMatching(/both legs/) });
    // The ML-DSA leg alone, beside another passkey's signature under this id.
    const forged = { ...new PrfAuthenticator().sign({ challenge: "AAAA", origin: ORIGIN, rpId: RP, counter: 9 }), id: auth.credentialId, rawId: auth.credentialId };
    expect(await processPqKey(db, item("pq_key", { ...off, credential: forged }), t0)).toMatchObject({ status: "refused" });
    // A stale version is refused before any signature is checked.
    expect(await processPqKey(db, item("pq_key", { ...off, version: off.version + 1 }), t0)).toMatchObject({ status: "refused", message: expect.stringMatching(/replayed or stale/) });
    expect(await processPqKey(db, item("pq_key", off), t0)).toMatchObject({ status: "policy" });
    expect(hybridPolicy(db)).toMatchObject({ on: false });
    // On again, then the old "off" replayed: refused (the version moved on).
    expect(await processPqKey(db, item("pq_key", await policyBody(db, auth, true, 4)), t0)).toMatchObject({ status: "policy" });
    expect(await processPqKey(db, item("pq_key", off), t0)).toMatchObject({ status: "refused", message: expect.stringMatching(/replayed or stale/) });
    expect(hybridPolicy(db)).toMatchObject({ on: true, enforced: true });
  });

  it("the console makes a new key hybrid by default, labels the fallback, and prompts the upgrade when a classical key's ceremony gives a PRF output", async () => {
    const { PQ_HYBRID_JS } = await import("../cloud/src/pqHybridUi.js");
    const page = readFileSync(new URL("../cloud/src/console.ts", import.meta.url), "utf8");
    // Default path: right after the passkey is created, a key that reported PRF is enrolled (pqAfterCreate -> pqEnrol).
    expect(page).toContain("const pq=r&&r.credential_id?await pqAfterCreate(r.credential_id,made):{kind:'classical'};");
    expect(page).toContain("extensions:pqExt()}});");
    expect(PQ_HYBRID_JS).toContain("async function pqAfterCreate(credId,made){if(!prfReported(made))return {kind:'classical'};");
    // Upgrade prompt: approvalBody marks a classical key whose ceremony gave a PRF output, pqOffer shows the button.
    const run = new Function("t", "el", "btn", "note", `${PQ_HYBRID_JS}\nreturn { prfReported, approvalBody: null, pqOffer, set: (id) => { pqOfferFor = id } };`);
    const words: string[] = [];
    const el = (_tag: string, _cls: string, kids?: unknown) => ({ kids, setAttribute() {}, replaceChildren() {} });
    const ui = run((k: string) => { words.push(k); return k; }, el, (label: string) => ({ label, id: "", onclick: null }), (text: string) => ({ text })) as { prfReported: (m: unknown) => boolean; pqOffer: () => unknown; set: (id: string) => void };
    expect(ui.prfReported({ getClientExtensionResults: () => ({ prf: { enabled: true } }) })).toBe(true);
    expect(ui.prfReported({ getClientExtensionResults: () => ({ prf: { enabled: false } }) })).toBe(false);
    expect(ui.prfReported({ getClientExtensionResults: () => ({}) })).toBe(false);
    expect(ui.pqOffer()).toBeNull();
    ui.set("cred-1");
    expect(ui.pqOffer()).not.toBeNull();
    expect(words).toEqual(expect.arrayContaining(["cs.pq.add", "cs.pq.upgrade_q"]));
    expect(PQ_HYBRID_JS).toContain("if(!rec){if(prf){new Uint8Array(prf).fill(0);pqOfferFor=id}return body}");
    // The fallback's label, in both languages.
    const { MESSAGES } = await import("../src/ui/i18n.js");
    expect([MESSAGES.en["cs.pq.classical"], MESSAGES.nl["cs.pq.classical"]]).toEqual(["classical (no post-quantum leg)", "klassiek (geen post-kwantumhandtekening)"]);
  });
});

describe("Purser Cloud: enrol, approve and pay with both legs; the proof bundle carries the ML-DSA leg", () => {
  let c: TestCloud;
  let s: string;
  let paid: ProofBundle;
  const phone = new PrfAuthenticator();
  const engine = async () => (await c.req("GET", "/v1/engine", { key: s })).json as { passkeys: { credential_id: string; kind: string; kind_words: string }[] };

  beforeAll(async () => {
    c = testCloud({ engine: true, tryIt: {} });
    expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
    s = (await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": "203.0.113.79" } })).json.session as string;
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: s });
    const fin = await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential: withoutPrf(phone.registerWithPrf({ challenge: st.json.challenge as string, origin: CLOUD_ORIGIN, rpId: CLOUD_RP })) } });
    expect(fin.status, JSON.stringify(fin.json)).toBe(200);
  });
  afterAll(() => c.close());

  it("labels the key classical, enrols its post-quantum key through the route (both legs), then labels it hybrid", async () => {
    expect((await engine()).passkeys).toEqual([expect.objectContaining({ credential_id: phone.credentialId, kind: "classical", kind_words: CLASSICAL_WORDS })]);
    const before = (await c.req("GET", "/v1/engine/passkey/pq", { key: s })).json as { company_id: string; keys: unknown[] };
    expect(before.keys).toEqual([]);
    const k = await ask<{ handle: string; challenge: string }>({ op: "new", credential_id: phone.credentialId, company_id: before.company_id });
    const signed = phone.assert({ challenge: k.challenge, origin: CLOUD_ORIGIN, rpId: CLOUD_RP, counter: 1 }, SALT);
    const enrolment = await ask<Record<string, unknown>>({ op: "enrol", handle: k.handle, prf: prfBuf(signed) });
    // The PRF output beside the credential is refused by the engine, and nothing is enrolled.
    const leaked = await c.req("POST", "/v1/engine/passkey/pq", { key: s, body: { credential: signed, ...enrolment } });
    expect({ status: leaked.status, error: String(leaked.json.error) }).toEqual({ status: 409, error: expect.stringMatching(/PRF output/) });
    const r = await c.req("POST", "/v1/engine/passkey/pq", { key: s, body: { credential: withoutPrf(signed), ...enrolment } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ credential_id: phone.credentialId, kind: "hybrid" });
    expect((await engine()).passkeys).toEqual([expect.objectContaining({ kind: "hybrid", kind_words: HYBRID_WORDS })]);
    const keys = ((await c.req("GET", "/v1/engine/passkey/pq", { key: s })).json as { keys: { wrapped_seed: string }[] }).keys;
    expect(keys).toHaveLength(1);
    expect(fromB64u(keys[0]!.wrapped_seed)).toHaveLength(PQ_WRAPPED_BYTES);
  });

  it("approves only with both legs, pays with both, refuses one cent more, and the bundle's post-quantum leg verifies", async () => {
    const invoice = ((await c.req("POST", "/v1/engine/samples/clean", { key: s })).json.invoice as { id: string }).id;
    const p = (await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: s })).json.proposal as { id: string; challenge: string; terms_sha256: string };
    const rec = ((await c.req("GET", "/v1/engine/passkey/pq", { key: s })).json as { keys: PqKeyRecord[] }).keys[0]!;
    const signed = phone.assert({ challenge: p.challenge, origin: CLOUD_ORIGIN, rpId: CLOUD_RP, counter: 2 }, SALT);
    const pq = await ask<{ key_id: string; signature: string }>({ op: "approve", record: rec, prf: prfBuf(signed), signed_sha256: p.terms_sha256 });
    const credential = withoutPrf(signed);
    const classical = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.terms_sha256, credential } });
    expect(classical.json, JSON.stringify(classical.json)).toMatchObject({ status: "refused" });
    expect(String(classical.json.message)).toMatch(/post-quantum/);
    const again = phone.assert({ challenge: p.challenge, origin: CLOUD_ORIGIN, rpId: CLOUD_RP, counter: 3 }, SALT);
    const pq2 = await ask<{ key_id: string; signature: string }>({ op: "approve", record: rec, prf: prfBuf(again), signed_sha256: p.terms_sha256 });
    const ok = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.terms_sha256, credential: withoutPrf(again), pq: pq2 } });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.status).toBe("approved");
    const terms = (await c.req("GET", `/v1/engine/proposals/${p.id}/terms`, { key: s })).json.terms as Record<string, unknown>;
    // The pay route: without the leg, refused; one cent more, refused; both legs over the signed terms, paid.
    const noLeg = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, credential: withoutPrf(again) } });
    expect(noLeg.json.outcome, JSON.stringify(noLeg.json).slice(0, 400)).toBe("refused");
    expect((noLeg.json.layers as { signature: { reason: string } }).signature.reason).toMatch(/post-quantum leg too/);
    const cent = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms: { ...terms, amount: "1850.01" }, credential: withoutPrf(again), pq: pq2 } });
    expect(cent.json.outcome).toBe("refused");
    const yes = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, credential: withoutPrf(again), pq: pq2 } });
    expect(yes.json.outcome, JSON.stringify(yes.json).slice(0, 600)).toBe("paid");
    paid = yes.json.proof as unknown as ProofBundle;
    // An ML-DSA-87 leg fits the pay route's body limit with the terms and the ES256 credential.
    expect(JSON.stringify({ terms, credential: withoutPrf(again), pq: pq2 }).length).toBeLessThanOrEqual(PAY_BODY_MAX_BYTES);
    expect(paid.pq).toMatchObject({ scheme: "purser/approve-pq/v1", alg: -50, key_id: rec.key_id });
    const r = await verifyProofBundle(paid);
    expect(r.checks.filter((x) => !x.ok)).toEqual([]);
    expect(r.checks.find((x) => x.check === "post-quantum leg")!.detail).toMatch(/^ML-DSA-87 verifies over .*hybrid, both legs over the same terms$/);
    void pq; void credential;
  });

  it("a bundle whose ML-DSA leg was changed, or whose key does not match its id, fails that check", async () => {
    const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
    const flipped = copy(paid);
    const raw = fromB64u(flipped.pq!.signature); raw[5] = raw[5]! ^ 1;
    flipped.pq!.signature = toB64u(raw);
    expect((await verifyProofBundle(flipped)).checks.filter((x) => !x.ok).map((x) => x.check)).toEqual(["post-quantum leg"]);
    const rekeyed = copy(paid);
    rekeyed.pq!.key_id = "0".repeat(64);
    expect((await verifyProofBundle(rekeyed)).checks.find((x) => x.check === "post-quantum leg")).toMatchObject({ ok: false, detail: "the key id is not SHA-256 of the public key" });
  });

  it("the removal route refuses a request without the key's own ML-DSA leg, and another person cannot use it", async () => {
    const rec = ((await c.req("GET", "/v1/engine/passkey/pq", { key: s })).json as { keys: PqKeyRecord[] }).keys[0]!;
    const { binding, challenge } = await ask<{ binding: string; challenge: string }>({ op: "removal_binding", record: rec });
    expect(challenge).toBe(challengeFor(binding));
    const signed = phone.assert({ challenge: challengeFor(binding), origin: CLOUD_ORIGIN, rpId: CLOUD_RP, counter: 9 }, SALT);
    const r = await c.req("POST", "/v1/engine/passkey/pq/remove", { key: s, body: { key_id: rec.key_id, credential: withoutPrf(signed), signature: toB64u(new Uint8Array(3309)) } });
    expect(r.status).toBe(409);
    expect((await engine()).passkeys).toEqual([expect.objectContaining({ kind: "hybrid" })]);
    // The company's requirement: on (a new company), in force; turned off through the route with both legs, a replay refused.
    const st = (await c.req("GET", "/v1/engine", { key: s })).json as { require_hybrid: { on: boolean; enforced: boolean; version: number } };
    expect(st.require_hybrid).toMatchObject({ on: true, enforced: true });
    const version = st.require_hybrid.version + 1;
    const pb = await ask<{ challenge: string }>({ op: "policy_binding", company_id: rec.company_id, on: false, version });
    const ps = phone.assert({ challenge: pb.challenge, origin: CLOUD_ORIGIN, rpId: CLOUD_RP, counter: 10 }, SALT);
    const leg = await ask<{ key_id: string; signature: string }>({ op: "policy", record: rec, prf: prfBuf(ps), on: false, version });
    const off = await c.req("POST", "/v1/engine/passkey/pq/policy", { key: s, body: { on: false, version, credential: withoutPrf(ps), ...leg } });
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    expect(off.json).toEqual({ require_hybrid: false });
    expect((await c.req("POST", "/v1/engine/passkey/pq/policy", { key: s, body: { on: false, version, credential: withoutPrf(ps), ...leg } })).status).toBe(409);
  });

  it("the committed worker is what npm run pq:worker builds, served from this origin with a CSP of its own (no network, no script, no eval)", async () => {
    const { pqWorkerGen, pqWorkerSource } = await import("../scripts/pqWorkerBuild.js");
    expect(readFileSync(new URL("../cloud/src/pqWorker.gen.ts", import.meta.url), "utf8")).toBe(pqWorkerGen(await pqWorkerSource()));
    const res = await c.fetch(`${CLOUD_ORIGIN}/assets/pq-approval-worker.mjs`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    expect(await res.text()).not.toMatch(/\beval\(|new Function|importScripts|fetch\(|XMLHttpRequest|document\./);
  });

  it("the console asks for PRF in every approval ceremony, keeps the PRF output out of what it sends, and signs the leg in the worker", async () => {
    const { PQ_HYBRID_JS } = await import("../cloud/src/pqHybridUi.js");
    const page = readFileSync(new URL("../cloud/src/console.ts", import.meta.url), "utf8");
    expect(page).toContain("clientExtensionResults:noPrfResults(c.getClientExtensionResults())");
    // Every approval ceremony over a proposal's challenge asks for the PRF output, and every approval body goes through approvalBody.
    const asks = page.match(/challenge:fromB64u\(p\.challenge\),rpId:CFG\.rpId,allowCredentials:[^}]*\}\}/g) ?? [];
    expect(asks).toHaveLength(4);
    for (const a of asks) expect(a).toContain("extensions:pqExt()");
    expect(page).not.toContain("body:{terms_sha256:p.terms_sha256,credential:signedOf(c)}");
    const noPrfResults = new Function(`${PQ_HYBRID_JS.replace(/^const PQ_SALT[\s\S]*?\n/m, "")}\nreturn noPrfResults;`)() as (r: unknown) => unknown;
    expect(noPrfResults({ prf: { enabled: true, results: { first: new ArrayBuffer(32) } }, credProps: { rk: true } })).toEqual({ prf: { enabled: true }, credProps: { rk: true } });
    expect(noPrfResults({ prf: { results: { first: new ArrayBuffer(32) } } })).toEqual({});
    expect(PQ_HYBRID_JS).toContain("new Worker('/assets/pq-approval-worker.mjs',{type:'module'");
  });

  it("the worker is served from this origin only: the console's CSP keeps worker-src 'self' and no 'unsafe-eval'", () => {
    const csp = consoleCsp("n0nce");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toMatch(/https:\/\/(cdn|unpkg|jsdelivr)/);
    expect(readFileSync(new URL("../src/passkey/pqWorker.ts", import.meta.url), "utf8")).not.toMatch(/document\.|window\./);
  });
});
