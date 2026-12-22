// Mutation testing, 29 November (docs/evidence/mutation-testing.md, group passkey): the gaps the surviving mutants of
// src/policy/signedApproval.ts, src/passkey/storedSignature.ts and src/passkey/webauthn.ts showed. Breaks if:
//   - the synchronous re-check accepts a key of another algorithm labelled RSA, stops saying why it refused, lets an
//     error's long message through uncut, or returns an empty reason;
//   - enrolment accepts a packed attestation whose signature does not verify, or a non-JSON client data reads as framed;
//   - npm run verify stops checking that a stored signature is the one recorded, a seal, the signed hash a proposal's
//     own terms give, or two people's signatures; counts a rejection's signers like an approval's, checks rows past the
//     signatures it needs, names a full credential id or a rejection as an approval; flags typed approvals made before
//     the first passkey, or stops flagging one made at the same instant;
//   - the execution guard lets a policy approval stand on a signed limit whose signature no longer verifies, a line
//     stand on a batch that was not signed with the passkey (by typed prefix, not at all, a proposal of another kind)
//     or whose terms list it otherwise, a batch stand on another batch, a line stand past its own failing signature,
//     one person approve when the four-eyes threshold cannot be read, or counts a typed prefix against passkeys wrongly;
//   - a refusal throws instead of saying why (unreadable terms, no security key tables, no approval).
// Virtual test authenticators; test money only.
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { rejectionSha256, sha256Hex, TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment, type PasskeyRow } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { UNSEALED, useEnrolmentSealKey } from "../src/passkey/seal.js";
import { verifyStoredSignature } from "../src/passkey/storedSignature.js";
import {
  approvalMethodChecks, assertionSha256, challengeFor, reverifyPasskeyApprovals, verifyApprovalSignature, verifyEnrolmentResponse,
} from "../src/passkey/webauthn.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, createProposal, decide, nextProposalId } from "../src/policy/approvals.js";
import { createBatch } from "../src/policy/batch.js";
import { approvalSignatureRefusal, policyApprovalCheck } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const NOW = new Date("2026-11-20T10:00:00Z");
const LATER = new Date("2026-11-20T10:05:00Z");
const HASH = sha256Hex("the exact terms");
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
let n = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null, at = NOW): InboxItem =>
  ({ ticket: `t-${++n}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: at.toISOString() });

afterEach(() => useEnrolmentSealKey(undefined));

/** Enrols a passkey through the ceremony (the first one, or `label` beside those enrolled). */
async function enrol(db: DB, label = "max", at = NOW, addPerson = false): Promise<FakeAuthenticator> {
  const phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN, ...(addPerson ? { addPerson: label } : {}) }, at);
  await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }, null, at), { label }, at);
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), at);
  return phone;
}
function invoice(db: DB, amount = "120.00"): { id: string; hash: string } {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-11-20T11:00:00Z", amount, currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}` } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, NOW);
  return { id, hash: termsHash(terms) };
}
const assertion = (phone: FakeAuthenticator, signed: string) => phone.sign({ challenge: challengeFor(signed), origin: ORIGIN, rpId: RP, counter: ++n });
async function approve(db: DB, phone: FakeAuthenticator, id: string, hash: string, decision: "APPROVED" | "REJECTED" = "APPROVED") {
  const credential = assertion(phone, decision === "APPROVED" ? hash : rejectionSha256(hash));
  const out = await processAssertion(db, item("assertion", { proposal_id: id, terms_sha256: hash, decision, credential }, id), NOW);
  expect(out.status).toBe(decision === "APPROVED" ? "approved" : "rejected");
}
/** A genuine signature by `phone` over `signed`, stored by hand beside a proposal (as the ceremony stores one). */
function storeSignature(db: DB, phone: FakeAuthenticator, id: string, termsSha256: string, signed: string, at: Date, outcome = "APPROVED"): void {
  const r = assertion(phone, signed);
  db.prepare("INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(assertionSha256(r), id, phone.credentialId, termsSha256, JSON.stringify(r), n, outcome, at.toISOString());
}
function forgeApproval(db: DB, id: string, hash: string, method: string, approver = "max (passkey)"): void {
  db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, ?, ?, ?, ?)").run(id, hash, approver, method, hash.slice(0, 8), NOW.toISOString());
}
const setApprover = (db: DB, id: string, approver: string) => db.prepare("UPDATE approvals SET approver = ? WHERE proposal_id = ?").run(approver, id);

/** The pinned row of a FakeAuthenticator, as enrolment stores it (its COSE key from its registration). */
function pinned(phone: FakeAuthenticator): PasskeyRow {
  const reg = phone.register({ challenge: "x", origin: ORIGIN, rpId: RP });
  const att = isoCBOR.decodeFirst<Map<string, Uint8Array>>(new Uint8Array(Buffer.from(reg.response.attestationObject, "base64url")));
  const auth = Buffer.from(att.get("authData")!);
  const cose = auth.subarray(55 + auth.readUInt16BE(53));
  return { credential_id: phone.credentialId, public_key: b64(cose), counter: 0, transports: null, rp_id: RP, origin: ORIGIN, label: "max", aaguid: null, registration_json: "{}", enrolled_at: NOW.toISOString(), status: "ACTIVE" };
}
function rewriteClient(r: AuthenticationResponseJSON, f: (c: Record<string, unknown>) => Record<string, unknown>): AuthenticationResponseJSON {
  const c = JSON.parse(Buffer.from(r.response.clientDataJSON, "base64url").toString("utf8")) as Record<string, unknown>;
  return { ...r, response: { ...r.response, clientDataJSON: b64(Buffer.from(JSON.stringify(f(c)))) } };
}

describe("the synchronous re-check of a stored signature (storedSignature.ts)", () => {
  const max = new FakeAuthenticator();
  const pk = pinned(max);
  const good = max.sign({ challenge: challengeFor(HASH), origin: ORIGIN, rpId: RP, counter: 3 });

  it("refuses an RSA key enrolled under another algorithm than RS256, even over a good RS256 signature", () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const jwk = publicKey.export({ format: "jwk" });
    // kty RSA (3), alg PS256 (-37): not one of the two keys enrolment accepts.
    const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 3], [3, -37], [-1, Buffer.from(jwk.n!, "base64url")], [-2, Buffer.from(jwk.e!, "base64url")]]));
    const id = b64(Buffer.from("rsa-credential-02"));
    const authData = Buffer.concat([createHash("sha256").update(RP).digest(), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
    const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: challengeFor(HASH), origin: ORIGIN, crossOrigin: false }));
    const signature = sign("sha256", Buffer.concat([authData, createHash("sha256").update(client).digest()]), privateKey);
    const r: AuthenticationResponseJSON = { id, rawId: id, type: "public-key", response: { clientDataJSON: b64(client), authenticatorData: b64(authData), signature: b64(signature) }, clientExtensionResults: {} };
    expect(verifyStoredSignature(r, HASH, { credential_id: id, public_key: b64(cose), rp_id: RP, origin: ORIGIN })).toEqual({ ok: false, reason: "the enrolled key is not ES256 or RS256 (kty 3, alg -37)" });
    // The same RSA key labelled RS256 under another key type (EC2, 2).
    const ec2 = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -257], [-1, Buffer.from(jwk.n!, "base64url")], [-2, Buffer.from(jwk.e!, "base64url")]]));
    expect(verifyStoredSignature(r, HASH, { credential_id: id, public_key: b64(ec2), rp_id: RP, origin: ORIGIN })).toEqual({ ok: false, reason: "the enrolled key is not ES256 or RS256 (kty 2, alg -257)" });
  });

  it("says why it refuses: a registration's client data, a frame on another site, authenticator data cut short", () => {
    expect(verifyStoredSignature(rewriteClient(good, (c) => ({ ...c, type: "webauthn.create" })), HASH, pk)).toEqual({ ok: false, reason: "the stored signature is not a passkey assertion (webauthn.create)" });
    expect(verifyStoredSignature(rewriteClient(good, (c) => ({ ...c, crossOrigin: true })), HASH, pk)).toEqual({ ok: false, reason: "the passkey was used inside a frame on another site (cross-origin)" });
    const short = { ...good, response: { ...good.response, authenticatorData: b64(Buffer.from(good.response.authenticatorData, "base64url").subarray(0, 30)) } };
    expect(verifyStoredSignature(short, HASH, pk)).toEqual({ ok: false, reason: "the stored authenticator data is too short" });
  });

  it("cuts an error's message to 240 characters, and gives a reason when the error has none", () => {
    const cose = isoCBOR.encode(new Map<number, number | string>([[1, "k".repeat(300)], [3, -7]]));
    const r = verifyStoredSignature(good, HASH, { ...pk, public_key: b64(cose) });
    expect(r).toEqual({ ok: false, reason: `the enrolled key is not ES256 or RS256 (kty ${"k".repeat(300)}, alg -7)`.slice(0, 240) });
    const unreadable = { ...good };
    Object.defineProperty(unreadable, "type", { get() { throw new Error(""); } });
    expect(verifyStoredSignature(unreadable, HASH, pk)).toEqual({ ok: false, reason: "the stored signature cannot be checked" });
  });
});

describe("the runner's WebAuthn checks (webauthn.ts)", () => {
  it("refuses a new passkey whose packed self-attestation does not verify", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { window } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, NOW);
    const reg = new FakeAuthenticator().register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) as RegistrationResponseJSON;
    const att = isoCBOR.decodeFirst<Map<string, unknown>>(new Uint8Array(Buffer.from(reg.response.attestationObject, "base64url")));
    const sig = new Uint8Array(sign("sha256", Buffer.from("not what the authenticator signs"), generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey));
    const packed = new Map<string, unknown>([["fmt", "packed"], ["attStmt", new Map<string, unknown>([["alg", -7], ["sig", sig]])], ["authData", att.get("authData")]]);
    reg.response.attestationObject = b64(isoCBOR.encode(packed as never));
    expect(await verifyEnrolmentResponse(reg, window)).toEqual({ ok: false, reason: "the new passkey does not verify" });
  });

  it("client data that is not JSON is refused by the verifier, not reported as a frame on another site", async () => {
    const max = new FakeAuthenticator();
    const r = max.sign({ challenge: challengeFor(HASH), origin: ORIGIN, rpId: RP });
    const v = await verifyApprovalSignature({ ...r, response: { ...r.response, clientDataJSON: b64(Buffer.from("{not json")) } }, HASH, pinned(max), 0);
    expect(v.ok).toBe(false);
    expect(v.ok ? "" : v.reason).not.toBe("the passkey was used inside a frame on another site (cross-origin)");
  });
});

describe("npm run verify's re-check of passkey decisions (reverifyPasskeyApprovals)", () => {
  async function approvedOne() {
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const p = invoice(db);
    await approve(db, max, p.id, p.hash);
    return { db, max, p };
  }

  it("names the passkey by the first 8 characters of its id, and a rejection as one, over the rejected hash", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const p = invoice(db);
    await approve(db, max, p.id, p.hash, "REJECTED");
    const ok = { ok: true, what: `passkey rejection ${p.id}`, detail: `signed by max's passkey ${max.credentialId.slice(0, 8)} rejecting ${p.hash.slice(0, 8)}…` };
    expect(await reverifyPasskeyApprovals(db)).toEqual([ok]);
    // A rejection needs one signature, whoever else the row names.
    setApprover(db, p.id, `max (passkey ${max.credentialId.slice(0, 8)}) + anna (passkey 00000000)`);
    expect(await reverifyPasskeyApprovals(db)).toEqual([ok]);
  });

  it("fails a stored signature that is not the one recorded", async () => {
    const { db, p } = await approvedOne();
    db.prepare("UPDATE passkey_assertions SET assertion_sha256 = ? WHERE proposal_id = ?").run("0".repeat(64), p.id);
    expect(await reverifyPasskeyApprovals(db)).toEqual([{ ok: false, what: `passkey approval ${p.id}`, detail: "the stored signature was changed" }]);
  });

  it("fails a passkey whose enrolment seal no longer matches, naming it by 8 characters", async () => {
    useEnrolmentSealKey("test-seal-key-0123456789abcdef-0123456789");
    const { db, max, p } = await approvedOne();
    db.prepare("UPDATE passkey_seals SET seal = ?").run("0".repeat(64));
    expect(await reverifyPasskeyApprovals(db)).toEqual([{ ok: false, what: `passkey approval ${p.id}`, detail: `signed by passkey ${max.credentialId.slice(0, 8)}, but ${UNSEALED}` }]);
  });

  it("fails when the proposal's own terms give no signed hash (the reason is the terms', not a malformed hash)", async () => {
    const { db, p } = await approvedOne();
    db.prepare("UPDATE proposals SET kind = 'owners_execute' WHERE proposal_id = ?").run(p.id);
    expect(await reverifyPasskeyApprovals(db)).toEqual([{ ok: false, what: `passkey approval ${p.id}`, detail: "these owners_execute terms are refused: chain undefined is not Metal testnet" }]);
  });

  it("checks only the signatures an approval needs: a later stray row does not undo it", async () => {
    const { db, max, p } = await approvedOne();
    storeSignature(db, max, p.id, p.hash, sha256Hex("other terms"), LATER);
    expect(await reverifyPasskeyApprovals(db)).toEqual([{ ok: true, what: `passkey approval ${p.id}`, detail: `signed by max's passkey ${max.credentialId.slice(0, 8)} over ${p.hash.slice(0, 8)}…` }]);
  });

  it("an approval naming three people with signatures of two fails, counting the two", async () => {
    const { db, max, p } = await approvedOne();
    const anna = await enrol(db, "anna", NOW, true);
    storeSignature(db, anna, p.id, p.hash, p.hash, new Date(NOW.getTime() + 1000));
    storeSignature(db, max, p.id, p.hash, p.hash, new Date(NOW.getTime() + 2000));
    setApprover(db, p.id, "max (passkey) + anna (passkey) + bob (passkey)");
    expect(await reverifyPasskeyApprovals(db)).toEqual([{ ok: false, what: `passkey approval ${p.id}`, detail: "needs 3 different people's signatures, has 2" }]);
    // The execution guard counts the same two.
    expect(approvalSignatureRefusal(db, p.id)).toBe(`${p.id}: needs the passkey signatures of 3 different people, and 2 verify`);
  });
});

describe("npm run verify's check of approval methods (approvalMethodChecks)", () => {
  it("a typed approval made before the first passkey is no alarm; one at the same instant is", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const p = invoice(db);
    decide(db, { proposalId: p.id, decision: "APPROVED", typedPrefix: p.hash.slice(0, 8), approver: "max", method: "cli" }, NOW);
    await enrol(db, "max", LATER);
    expect(approvalMethodChecks(db)).toEqual([{ ok: true, what: "approval methods", detail: "every approval since the passkey was enrolled was signed with it" }]);

    const db2 = permitTypedApprovals(openDb(":memory:"));
    const q = invoice(db2);
    decide(db2, { proposalId: q.id, decision: "APPROVED", typedPrefix: q.hash.slice(0, 8), approver: "max", method: "cli" }, NOW);
    await enrol(db2, "max", NOW);
    expect(approvalMethodChecks(db2)).toEqual([{ ok: false, what: `approval ${q.id}`, detail: "approved by cli after a passkey was enrolled; only the passkey may approve" }]);
  });

  it("with payments code paid alone, says so beside the passkey approvals", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    await enrol(db);
    setSystemDefaultAloneLimit(db, "500.00", NOW);
    const p = invoice(db);
    expect(approveWithinLimit(db, { proposalId: p.id, limit: { currency: "EUR", amount: "500.00" }, rule: "within the limit to pay alone", agent: "treasury" }, NOW)).toEqual({ ok: true });
    expect(approvalMethodChecks(db)[0]).toEqual({ ok: true, what: "approval methods", detail: "every approval since the passkey was enrolled was signed with it, or paid alone by code within a limit in force (below)" });
  });
});

describe("a payment approved alone on a limit the CFO signed", () => {
  it("does not stand once the limit's own signature no longer verifies, in the guard and in verify", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const change = proposePolicyChange(db, { changes: [{ key: "ap.alone_eur", to: "500.00" }], reason: "the agent pays small invoices alone" }, "human", NOW);
    await approve(db, max, change.proposal_id, change.terms_sha256);
    executePolicyChange(db, change.proposal_id, NOW);
    const p = invoice(db);
    expect(approveWithinLimit(db, { proposalId: p.id, limit: { currency: "EUR", amount: "500.00" }, rule: "within the EUR 500.00 limit", agent: "treasury" }, NOW)).toEqual({ ok: true });
    expect(approvalSignatureRefusal(db, p.id)).toBeNull();
    db.prepare("DELETE FROM passkey_assertions WHERE proposal_id = ?").run(change.proposal_id);
    const reason = `${p.id}: the limit to pay alone it stood on is not signed: ${change.proposal_id}: approved as a passkey approval, but no passkey signature is stored for its terms`;
    expect(approvalSignatureRefusal(db, p.id)).toBe(reason);
    expect(policyApprovalCheck(db, p.id, { signature: true })).toEqual({ ok: false, reason });
    expect(policyApprovalCheck(db, p.id, { signature: false })).toMatchObject({ ok: true });
    expect(approvalMethodChecks(db).find((c) => c.what === `approval ${p.id}`)).toEqual({ ok: false, what: `approval ${p.id}`, detail: `approved by policy without a limit that stands: ${reason}` });
  });

  it("a filed proposal with no approval is refused as such, not thrown on", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const p = invoice(db);
    expect(policyApprovalCheck(db, p.id, { signature: true })).toEqual({ ok: false, reason: `${p.id}: no approval on record` });
  });

  it("a record naming no agent is judged as no agent's, not matched to an unreadable mandate row", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    setSystemDefaultAloneLimit(db, "500.00", NOW);
    audit(db, "system", "policy.changed", "task_mandate.nov-invoices", { key: "task_mandate.nov-invoices", to: "" }, NOW);
    const p = invoice(db);
    forgeApproval(db, p.id, p.hash, "policy", "Purser's code");
    audit(db, "system", "proposal.within_limit", p.id, { terms_sha256: p.hash }, NOW);
    expect(policyApprovalCheck(db, p.id, { signature: true })).toMatchObject({ ok: true });
  });
});

describe("the execution guard's re-check of a passkey approval (approvalSignatureRefusal)", () => {
  it("terms that cannot be read are refused as not hashing, not thrown on", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const p = invoice(db);
    await approve(db, max, p.id, p.hash);
    db.prepare("UPDATE proposals SET terms_json = '{not json' WHERE proposal_id = ?").run(p.id);
    expect(approvalSignatureRefusal(db, p.id)).toBe(`${p.id}: the stored terms do not hash to the approved hash`);
  });

  it("a passkey whose enrolment seal no longer matches signs nothing, named by 8 characters", async () => {
    useEnrolmentSealKey("test-seal-key-0123456789abcdef-0123456789");
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const p = invoice(db);
    await approve(db, max, p.id, p.hash);
    db.prepare("UPDATE passkey_seals SET seal = ?").run("0".repeat(64));
    expect(approvalSignatureRefusal(db, p.id)).toBe(`${p.id}: approved as a passkey approval, but no stored passkey signature verifies over its exact terms (signed by ${max.credentialId.slice(0, 8)}, but ${UNSEALED})`);
  });

  it("terms whose signed hash cannot be derived are refused with the reason", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const p = invoice(db);
    await approve(db, max, p.id, p.hash);
    // The stored terms rewritten as an account owners' call, hash and approval rewritten to match.
    const terms = { schema: TERMS_SCHEMA, kind: "owners_execute", proposal_id: p.id, expires_at: "2026-11-20T11:00:00Z" } as Terms;
    const h = termsHash(terms);
    db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = ?").run(JSON.stringify(terms), h, p.id);
    db.prepare("UPDATE approvals SET approved_sha256 = ? WHERE proposal_id = ?").run(h, p.id);
    expect(approvalSignatureRefusal(db, p.id)).toBe(`${p.id}: these owners_execute terms are refused: chain undefined is not Metal testnet`);
  });

  it("one person does not approve when the four-eyes threshold cannot be read", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const p = invoice(db);
    await approve(db, max, p.id, p.hash);
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.four_eyes_eur', 'lots', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(NOW.toISOString());
    expect(approvalSignatureRefusal(db, p.id)).toBe(`${p.id}: needs the passkey signatures of 2 different people, and 1 verifies`);
  });

  it("an approval claiming a security key: refused without the security key tables, and says why a stored one fails", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const p = invoice(db);
    await approve(db, max, p.id, p.hash);
    setApprover(db, p.id, `max (passkey and security key)`);
    const base = `${p.id}: approved with a passkey and a security key, but no stored security key signature of the same person verifies over its exact terms`;
    db.prepare("INSERT INTO security_key_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, verified_at) VALUES (?, ?, ?, ?, '{}', 1, ?)")
      .run("1".repeat(64), p.id, "unknown-security-key", p.hash, NOW.toISOString());
    expect(approvalSignatureRefusal(db, p.id)).toBe(`${base} (signed by a key that is not enrolled (unknown-))`);
    db.exec("DROP TABLE security_key_assertions");
    expect(approvalSignatureRefusal(db, p.id)).toBe(base);
  });
});

describe("the execution guard's re-check: a line of a batch", () => {
  async function batchOf(db: DB) {
    const a = invoice(db, "120.00");
    const b = invoice(db, "130.00");
    return { a, b, batch: createBatch(db, [a.id, b.id], "treasury", NOW) };
  }

  it("does not stand on a batch approved by typed prefix, nor on one not approved at all", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const { a, batch } = await batchOf(db);
    decide(db, { proposalId: batch.proposal_id, decision: "APPROVED", typedPrefix: batch.terms_sha256.slice(0, 8), approver: "max", method: "cli" }, NOW);
    // The line's approval rewritten as a passkey one: only the batch's signature could back it.
    if (db.prepare("SELECT 1 FROM approvals WHERE proposal_id = ?").get(a.id)) db.prepare("UPDATE approvals SET method = 'passkey' WHERE proposal_id = ?").run(a.id);
    else forgeApproval(db, a.id, a.hash, "passkey");
    expect(approvalSignatureRefusal(db, a.id)).toBe(`${a.id}: no batch it is in was signed`);

    const db2 = permitTypedApprovals(openDb(":memory:"));
    const two = await batchOf(db2);
    forgeApproval(db2, two.a.id, two.a.hash, "passkey");
    expect(approvalSignatureRefusal(db2, two.a.id)).toBe(`${two.a.id}: no batch it is in was signed`);
  });

  it("does not stand on a passkey-approved proposal of another kind named as its batch", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const q = invoice(db, "90.00");
    await approve(db, max, q.id, q.hash);
    const a = invoice(db, "120.00");
    forgeApproval(db, a.id, a.hash, "passkey");
    db.prepare("INSERT INTO batch_lines (batch_id, proposal_id, position, terms_sha256) VALUES (?, ?, 0, ?)").run(q.id, a.id, a.hash);
    expect(approvalSignatureRefusal(db, a.id)).toBe(`${a.id}: no batch it is in was signed`);
  });

  it("does not stand on a batch whose terms list it with another hash, or list its hash under another id", async () => {
    for (const change of [(l: { terms_sha256: string }) => ({ ...l, terms_sha256: "0".repeat(64) }), (l: { proposal_id: string }) => ({ ...l, proposal_id: "P-0999" })]) {
      const db = permitTypedApprovals(openDb(":memory:"));
      const max = await enrol(db);
      const { a, batch } = await batchOf(db);
      await approve(db, max, batch.proposal_id, batch.terms_sha256);
      const terms = JSON.parse(batch.terms_json) as { lines: { proposal_id: string; terms_sha256: string }[] };
      terms.lines = terms.lines.map((l) => (l.proposal_id === a.id ? change(l as never) as typeof l : l));
      db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify(terms), batch.proposal_id);
      expect(approvalSignatureRefusal(db, a.id)).toBe(`${a.id}: batch ${batch.proposal_id}'s signed terms do not list it with these terms`);
    }
  });

  it("does not stand past its own stored signature that fails, though its batch was signed", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const { a, batch } = await batchOf(db);
    await approve(db, max, batch.proposal_id, batch.terms_sha256);
    expect(approvalSignatureRefusal(db, a.id)).toBeNull();
    db.prepare("INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at) VALUES (?, ?, ?, ?, '{not json', 1, 'APPROVED', ?)")
      .run("2".repeat(64), a.id, max.credentialId, a.hash, NOW.toISOString());
    expect(approvalSignatureRefusal(db, a.id)).toBe(`${a.id}: approved as a passkey approval, but no stored passkey signature verifies over its exact terms (the stored signature was changed)`);
  });

  it("a batch stands on its own signatures only, not on another signed batch that lists it", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const max = await enrol(db);
    const { a, batch } = await batchOf(db);
    await approve(db, max, batch.proposal_id, batch.terms_sha256);
    db.prepare("DELETE FROM passkey_assertions WHERE proposal_id = ?").run(batch.proposal_id);
    // An outer "batch" whose signed terms list the first batch, genuinely signed, and its batch row.
    const outerId = nextProposalId(db);
    const outer = { schema: TERMS_SCHEMA, kind: "payment_batch", proposal_id: outerId, expires_at: "2026-11-20T11:00:00Z", lines: [{ proposal_id: batch.proposal_id, terms_sha256: batch.terms_sha256 }] } as unknown as Terms;
    createProposal(db, { terms: outer, createdBy: "treasury" }, NOW);
    const oh = termsHash(outer);
    forgeApproval(db, outerId, oh, "passkey");
    storeSignature(db, max, outerId, oh, oh, NOW);
    db.prepare("INSERT INTO batch_lines (batch_id, proposal_id, position, terms_sha256) VALUES (?, ?, 0, ?)").run(outerId, batch.proposal_id, batch.terms_sha256);
    expect(approvalSignatureRefusal(db, a.id)).toBe(`${a.id} is a line of batch ${batch.proposal_id}: ${batch.proposal_id}: approved as a passkey approval, but no passkey signature is stored for its terms`);
  });
});

describe("the execution guard's re-check: a typed hash prefix", () => {
  async function typed(enrolAt: Date, revoke: boolean) {
    const db = permitTypedApprovals(openDb(":memory:"));
    const p = invoice(db);
    decide(db, { proposalId: p.id, decision: "APPROVED", typedPrefix: p.hash.slice(0, 8), approver: "max", method: "cli" }, NOW);
    await enrol(db, "max", enrolAt);
    if (revoke) db.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    return approvalSignatureRefusal(db, p.id);
  }
  const refused = (id: string) => `${id}: approved by cli (a typed hash prefix), but a passkey is enrolled: only a passkey signature approves`;

  it("does not stand while a passkey is active, even one enrolled after it", async () => {
    expect(await typed(LATER, false)).toBe(refused("P-0001"));
  });

  it("stands when the only passkey was enrolled after it and is revoked; not when it was enrolled at that instant", async () => {
    expect(await typed(LATER, true)).toBeNull();
    expect(await typed(NOW, true)).toBe(refused("P-0001"));
  });
});
