// The hardware security key as a post-quantum leg kind (src/passkey/pqSecurityKeyLeg.ts, src/passkey/attestation.ts,
// src/passkey/mds.ts). Breaks if, where the company requires attestation, a key with no attestation binds; if an
// attestation chain the FIDO Metadata Service does not list for that model is taken; if a model MDS reports revoked or
// compromised is taken, or stays bound after a newer BLOB says so; if an MDS BLOB that does not verify to the pinned
// root, or is stale, is read; if a platform authenticator passes as a security key. The committed snapshot
// (test/fixtures/mds/, made by scripts/mds-test-snapshot.ts with keys dropped) holds the offline checks; the binding runs with a
// BLOB and keys made in the test. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { convertAAGUIDToString, decodeAttestationObject, isoBase64URL, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import { openDb } from "../src/db/open.js";
import { verifyPackedAttestation, certAaguid, type AttestationInput } from "../src/passkey/attestation.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { FIDO_MDS_ROOT_PEM, FIDO_MDS_ROOT_SHA256, certificate, certSha256, MdsError, verifyMdsBlob, type MdsBlob } from "../src/passkey/mds.js";
import { processRegistration, type InboxItem } from "../src/passkey/process.js";
import { activeLegOf, checkPqLeg, finishPqLeg, pqBindHash, startPqLeg } from "../src/passkey/pqLeg.js";
import { attestationOf, legAttestationRequired, refreshMds, requireLegAttestation, revalidateLegs } from "../src/passkey/pqSecurityKeyLeg.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { sha256Hex } from "../src/lib/terms.js";
import { PqAuthenticator } from "./support/pqAuthenticator.js";
import { mdsBlob, mdsCrl, mdsEntryFor, mdsSigner } from "./support/mds.js";
import { attestationChain } from "./support/x509.js";

const t0 = new Date("2026-12-04T10:00:00Z");
const FIX = new URL("./fixtures/mds/", import.meta.url);
const snapshot = readFileSync(new URL("snapshot.jwt", FIX), "utf8");
const snapshotRoot = readFileSync(new URL("root.pem", FIX), "utf8");
const recorded = JSON.parse(readFileSync(new URL("registrations.json", FIX), "utf8")) as { registrations: Record<string, RegistrationResponseJSON> };

/** What the attestation check is given, from a registration (as src/passkey/webauthn.ts hands it over). */
function inputOf(r: RegistrationResponseJSON): AttestationInput {
  const att = decodeAttestationObject(isoBase64URL.toBuffer(r.response.attestationObject));
  const a = parseAuthenticatorData(att.get("authData"));
  return { fmt: att.get("fmt"), attStmt: att.get("attStmt") as Map<string, unknown>, authData: att.get("authData"), clientDataJSON: isoBase64URL.toBuffer(r.response.clientDataJSON), aaguid: convertAAGUIDToString(a.aaguid!) };
}

describe("the FIDO Metadata Service BLOB, offline (the committed snapshot)", () => {
  it("verifies to the pinned root, signature and payload; the production pin is GlobalSign Root CA - R3", () => {
    const b = verifyMdsBlob(snapshot, { roots: [snapshotRoot], now: t0 });
    expect({ no: b.no, nextUpdate: b.nextUpdate, entries: b.entries.length }).toEqual({ no: 42, nextUpdate: "2027-01-01", entries: 3 });
    expect(certSha256(certificate(FIDO_MDS_ROOT_PEM))).toBe(FIDO_MDS_ROOT_SHA256);
    expect(certificate(FIDO_MDS_ROOT_PEM).subject).toMatch(/GlobalSign Root CA - R3/);
  });

  it("is refused when it does not lead to the pinned root, when it was changed, when stale, or malformed", () => {
    expect(() => verifyMdsBlob(snapshot, { now: t0 })).toThrow(/does not lead to a pinned root/);
    const [h, p, s] = snapshot.trim().split(".");
    const payload = JSON.parse(Buffer.from(p!, "base64url").toString()) as { entries: { statusReports: unknown[] }[] };
    payload.entries[1]!.statusReports = [{ status: "FIDO_CERTIFIED_L1" }]; // un-revoke a model
    expect(() => verifyMdsBlob(`${h}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${s}`, { roots: [snapshotRoot], now: t0 })).toThrow(/signature does not verify/);
    expect(() => verifyMdsBlob(snapshot, { roots: [snapshotRoot], now: new Date("2027-01-02T00:00:00Z") })).toThrow(/stale/);
    expect(() => verifyMdsBlob(snapshot, { roots: [snapshotRoot], now: new Date("2027-01-02T00:00:00Z"), graceDays: 7 })).not.toThrow();
    expect(() => verifyMdsBlob("not.a.jws.at.all", { roots: [snapshotRoot], now: t0 })).toThrow(MdsError);
  });

  it("recorded registrations: the listed chain passes; not-in-MDS chain, revoked, compromised, none and an unknown AAGUID are refused", () => {
    const mds = verifyMdsBlob(snapshot, { roots: [snapshotRoot], now: t0 });
    const r = recorded.registrations;
    const good = verifyPackedAttestation(inputOf(r.good!), mds, t0);
    expect(good).toMatchObject({ ok: true, att: { description: "Test PQ Security Key", mdsNo: 42 } });
    expect(verifyPackedAttestation(inputOf(r.not_in_mds_chain!), mds, t0)).toMatchObject({ ok: false, reason: expect.stringMatching(/the attestation chain is not one the FIDO Metadata Service lists for this model/) });
    expect(verifyPackedAttestation(inputOf(r.revoked!), mds, t0)).toMatchObject({ ok: false, reason: expect.stringMatching(/reports this authenticator REVOKED \(since 2026-11-20\)/) });
    expect(verifyPackedAttestation(inputOf(r.compromised!), mds, t0)).toMatchObject({ ok: false, reason: expect.stringMatching(/ATTESTATION_KEY_COMPROMISE/) });
    expect(verifyPackedAttestation(inputOf(r.no_attestation!), mds, t0)).toMatchObject({ ok: false, reason: expect.stringMatching(/gave no attestation/) });
    expect(verifyPackedAttestation(inputOf(r.unknown_aaguid!), mds, t0)).toMatchObject({ ok: false, reason: expect.stringMatching(/is not in the FIDO Metadata Service/) });
  });

  it("an attestation over other client data, or a certificate for another AAGUID, is refused", () => {
    const mds = verifyMdsBlob(snapshot, { roots: [snapshotRoot], now: t0 });
    const x = inputOf(recorded.registrations.good!);
    expect(verifyPackedAttestation({ ...x, clientDataJSON: Buffer.from("{}") }, mds, t0)).toMatchObject({ ok: false, reason: expect.stringMatching(/signature does not verify/) });
    expect(verifyPackedAttestation({ ...x, aaguid: "1d2c3b4a-5f6e-4a7b-8c9d-0e1f2a3b4c5d" }, mds, t0)).toMatchObject({ ok: false, reason: expect.stringMatching(/certificate is for AAGUID 6a5f1c3e/) });
    const leaf = certificate(Buffer.from((x.attStmt!.get("x5c") as Uint8Array[])[0]!).toString("base64"));
    expect(certAaguid(leaf)).toBe("6a5f1c3e-0b7d-4e21-9c48-2f1d7a3b5e90");
  });
});

// --- Binding a security key's ML-DSA leg, end to end ---------------------------------------------------------------------

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const C = { origin: ORIGIN, rpId: RP };
const AAGUID = "6a5f1c3e-0b7d-4e21-9c48-2f1d7a3b5e90";
let tickets = 0;
const item = (body: unknown): InboxItem => ({ ticket: `sk-${++tickets}`, kind: "registration", proposal_id: null, body: JSON.stringify(body), received_at: t0.toISOString() });

async function company() {
  const db = openDb(":memory:");
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, C, t0);
  await processRegistration(db, item({ code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  const s = mdsSigner();
  const chain = attestationChain(AAGUID);
  const other = attestationChain(AAGUID, { org: "Not Listed" });
  const jws = (statuses?: { status: string; effectiveDate?: string }[], no = 7) => mdsBlob(s, { no, nextUpdate: "2027-01-01", entries: [mdsEntryFor(AAGUID, [chain.root], statuses)] });
  const blob = (statuses?: { status: string; effectiveDate?: string }[]) => verifyMdsBlob(jws(statuses), { roots: [s.root.pem], now: t0 });
  return { db, hw, chain, other, blob, jws, s, counter: 0 };
}

type Co = Awaited<ReturnType<typeof company>>;

async function bindKey(c: Co, key: PqAuthenticator, o: { mds?: MdsBlob | null } = {}) {
  const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
  const credential = key.register({ challenge: w.challenge, ...C });
  const spki = key.spkiSha256;
  const ch = challengeFor(pqBindHash(c.hw.credentialId, key.credentialId, spki));
  return finishPqLeg(c.db, {
    partner: c.hw.credentialId, credential,
    partner_binding: c.hw.sign({ challenge: ch, ...C, counter: ++c.counter }), pq_binding: key.sign({ challenge: ch, ...C, counter: 1 }),
    ...(o.mds === null ? {} : { attestation: { mds: o.mds ?? c.blob() } }),
  }, t0);
}

const securityKey = (chain: ReturnType<typeof attestationChain>, alg: -49 | -50 = -49) => new PqAuthenticator(alg, { deviceBound: true, aaguid: AAGUID, attest: { x5c: chain.x5c, key: chain.leaf.key } });

describe("the security key leg kind: attested against MDS, then bound like every leg", () => {
  it("binds an attested ML-DSA-65 security key, labelled by its MDS model, and approvals need its signature", async () => {
    const c = await company();
    requireLegAttestation(c.db, "max", t0);
    const key = securityKey(c.chain);
    const r = await bindKey(c, key);
    expect(r).toMatchObject({ ok: true, credential_id: key.credentialId, label: "post-quantum security key (ML-DSA-65, Test PQ Security Key, attested)" });
    expect(attestationOf(c.db, key.credentialId)).toMatchObject({ kind: "security-key", aaguid: AAGUID, mdsNo: 7, rootSha256: certSha256(certificate(c.chain.root.pem)) });
    const hash = sha256Hex("terms of P-0001");
    expect(await checkPqLeg(c.db, { keyId: c.hw.credentialId, termsSha256: hash, pq: key.sign({ challenge: challengeFor(hash), ...C, counter: 2 }) })).toMatchObject({ ok: true });
  });

  it("where attestation is required, a key with no attestation is refused, whether none was asked for or none was given", async () => {
    const c = await company();
    requireLegAttestation(c.db, "max", t0);
    expect(legAttestationRequired(c.db)).toBe(true);
    // The leg's page sent no MDS check at all.
    expect(await bindKey(c, securityKey(c.chain), { mds: null })).toEqual({ ok: false, reason: "this company binds only an attested post-quantum security key (FIDO Metadata Service): a key with no verified attestation is refused" });
    // The key answered with attestation "none".
    const none = new PqAuthenticator(-49, { deviceBound: true, aaguid: AAGUID });
    expect(await bindKey(c, none)).toMatchObject({ ok: false, reason: expect.stringMatching(/gave no attestation \("none"\), and this company requires one: refused/) });
    // Self attestation (a signature, no chain) ties the key to no model.
    const self = new PqAuthenticator(-49, { deviceBound: true, aaguid: AAGUID, attest: { x5c: [], key: c.chain.leaf.key, selfAttest: true } });
    expect(await bindKey(c, self)).toMatchObject({ ok: false, reason: expect.stringMatching(/self attestation/) });
    expect(activeLegOf(c.db, c.hw.credentialId)).toBeNull();
    // Deleting the policy row does not lift it (the audit log says it was required).
    c.db.prepare("DELETE FROM pq_policy WHERE key = 'attestation'").run();
    expect(legAttestationRequired(c.db)).toBe(true);
  });

  it("an attestation chain that is not in MDS for the model is refused", async () => {
    const c = await company();
    const r = await bindKey(c, securityKey(c.other));
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/the attestation chain is not one the FIDO Metadata Service lists for this model/) });
  });

  it("a model MDS reports revoked, or whose attestation key is compromised, is refused", async () => {
    for (const status of ["REVOKED", "ATTESTATION_KEY_COMPROMISE", "USER_VERIFICATION_BYPASS"]) {
      const c = await company();
      const r = await bindKey(c, securityKey(c.chain), { mds: c.blob([{ status: "FIDO_CERTIFIED_L1", effectiveDate: "2026-06-01" }, { status, effectiveDate: "2026-12-01" }]) });
      expect(r, status).toMatchObject({ ok: false, reason: expect.stringMatching(new RegExp(`reports this authenticator ${status}`)) });
    }
  });

  it("a newer BLOB that revokes the model revokes the bound leg: the passkey approves nothing until a new leg is bound", async () => {
    const c = await company();
    const key = securityKey(c.chain);
    expect(await bindKey(c, key)).toMatchObject({ ok: true });
    expect(revalidateLegs(c.db, c.blob(), t0)).toEqual([]);
    expect(revalidateLegs(c.db, c.blob([{ status: "REVOKED", effectiveDate: "2026-12-04" }]), t0)).toEqual([key.credentialId]);
    expect(activeLegOf(c.db, c.hw.credentialId)).toBeNull();
    const hash = sha256Hex("terms of P-0002");
    expect(await checkPqLeg(c.db, { keyId: c.hw.credentialId, termsSha256: hash, pq: key.sign({ challenge: challengeFor(hash), ...C, counter: 3 }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/no post-quantum key bound/) });
  });

  it("a platform authenticator is not a security key, and a classical key is never an attested leg", async () => {
    const c = await company();
    const platform = new PqAuthenticator(-49, { deviceBound: true, attest: { x5c: c.chain.x5c, key: c.chain.leaf.key } });
    expect(await bindKey(c, platform)).toMatchObject({ ok: false, reason: expect.stringMatching(/not a platform authenticator/) });
    const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
    const es = new FakeAuthenticator();
    const reg = { ...es.register({ challenge: w.challenge, ...C }), authenticatorAttachment: "cross-platform" as const };
    expect(await finishPqLeg(c.db, { partner: c.hw.credentialId, credential: reg, partner_binding: {}, pq_binding: {}, attestation: { mds: c.blob() } }, t0))
      .toMatchObject({ ok: false, reason: expect.stringMatching(/must be an ML-DSA key/) });
  });

  it("without the requirement, the software leg (attestation none) still binds as before", async () => {
    const c = await company();
    expect(await bindKey(c, new PqAuthenticator(-49, { deviceBound: true }), { mds: null })).toMatchObject({ ok: true });
  });
});

describe("the MDS BLOB's CRLs and its refresh (P08-007)", () => {
  it("verifies with the root's current CRL; refuses a revoked signer, a forged or stale CRL, none where required", () => {
    const s = mdsSigner();
    const jws = mdsBlob(s, { no: 3, nextUpdate: "2027-01-01", entries: [] });
    const v = (crls?: Uint8Array[], requireCrls?: boolean) => () => verifyMdsBlob(jws, { roots: [s.root.pem], now: t0, ...(crls ? { crls } : {}), ...(requireCrls ? { requireCrls } : {}) });
    expect(v([mdsCrl(s.root)])().no).toBe(3);
    expect(v([mdsCrl(s.root)], true)().no).toBe(3);
    expect(v(undefined, true)).toThrow(/none was given/);
    expect(v([], true)).toThrow(/none was given/);
    expect(v([mdsCrl(s.root, { revoked: [s.signer] })])).toThrow(/is revoked by its issuer's CRL/);
    // Another CA's list, one signed by another key in the root's name, one not current (expired, not yet, no nextUpdate), garbage.
    const other = mdsSigner();
    expect(v([mdsCrl(other.root)])).toThrow(/no CRL signed by the issuer/);
    expect(v([mdsCrl(s.root, { signer: other.root })])).toThrow(/no CRL signed by the issuer/);
    expect(v([mdsCrl(s.root, { thisUpdate: new Date("2026-10-01T00:00:00Z"), nextUpdate: new Date("2026-11-01T00:00:00Z") })])).toThrow(/not current/);
    expect(v([mdsCrl(s.root, { thisUpdate: new Date("2026-12-05T00:00:00Z") })])).toThrow(/not current/);
    expect(v([mdsCrl(s.root, { nextUpdate: null })])).toThrow(/not current/);
    expect(v([Uint8Array.of(1, 2, 3)])).toThrow(/no CRL signed by the issuer/);
    // A revoked signer is refused even beside a clean list from another CA.
    expect(v([mdsCrl(other.root), mdsCrl(s.root, { revoked: [s.signer] })])).toThrow(/revoked/);
  });

  it("refreshMds: CRLs required, applies the BLOB to the legs (a status change revokes and raises mds.status_changed), never an older BLOB", async () => {
    const c = await company();
    const key = securityKey(c.chain);
    expect(await bindKey(c, key)).toMatchObject({ ok: true });
    const crls = [mdsCrl(c.s.root)];
    const roots = [c.s.root.pem];
    expect(() => refreshMds(c.db, { jws: c.jws(undefined, 8), crls: [], roots, now: t0 })).toThrow(/none was given/);
    expect(refreshMds(c.db, { jws: c.jws(undefined, 8), crls, roots, now: t0 })).toEqual({ no: 8, nextUpdate: "2027-01-01", previous: null, revoked: [], stopped: [], keys: [] });
    // An older BLOB (one before the revocation, replayed) is refused, and nothing changes.
    expect(() => refreshMds(c.db, { jws: c.jws(undefined, 7), crls, roots, now: t0 })).toThrow(/older than no 8/);
    expect(activeLegOf(c.db, c.hw.credentialId)).not.toBeNull();
    // A newer BLOB reports the model revoked: the leg is revoked, the alarm audited.
    expect(refreshMds(c.db, { jws: c.jws([{ status: "REVOKED", effectiveDate: "2026-12-04" }], 9), crls, roots, now: t0 })).toMatchObject({ no: 9, previous: 8, revoked: [key.credentialId] });
    expect(activeLegOf(c.db, c.hw.credentialId)).toBeNull();
    expect(c.db.prepare("SELECT event FROM audit_log WHERE event = 'mds.status_changed'").all()).toHaveLength(1);
    // The signer revoked by its CA: refused before anything is applied.
    expect(() => refreshMds(c.db, { jws: c.jws(undefined, 10), crls: [mdsCrl(c.s.root, { revoked: [c.s.signer] })], roots, now: t0 })).toThrow(/revoked/);
    expect(c.db.prepare("SELECT value FROM pq_policy WHERE key = 'mds_no'").get()).toEqual({ value: "9" });
  });
});
