// The WebAuthn checks the runner makes itself before any passkey decision (tier 2 item 5). To approve, a passkey
// signs a challenge derived from the proposal's terms hash under the approval tag (scheme v1, 30 Nov:
// SHA-256("purser/approve/v1" ‖ hash), src/lib/challengeDomain.ts), so a signature is valid for those exact terms
// only and no sign-in can be one. Origin and rpId are the relay's host, as pinned when the passkey was enrolled.

import { createHash } from "node:crypto";
import { approvalHashOf } from "../metal/ownersExecute.js";
import {
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransport, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import {
  convertAAGUIDToString, decodeAttestationObject, decodeClientDataJSON, decodeCredentialPublicKey, isoBase64URL, isoCBOR, parseAuthenticatorData,
} from "@simplewebauthn/server/helpers";
import type { DB } from "../db/open.js";
import { isFramed, readClientData } from "../lib/clientData.js";
import { rejectionSha256 } from "../lib/terms.js";
import { passkeyById, type EnrolmentWindow, type PasskeyRow } from "./ledger.js";
import { COSE_KTY_AKP, isAkpKey, loadPasskeyMlDsa, mlDsaKeyOf } from "./mlDsa.js";
import { acceptedChallenges, approvalRule, assertionSha256, challengeFor, passkeyAlgRefusal, rawChallengeFor, signInChallengeFor, v0Refusal, verifyStoredSignature, type ChallengeRule } from "./storedSignature.js";
import { sealRefusal } from "./seal.js";
import { policyApprovalCheck, POLICY_METHOD, sourceWords } from "../policy/signedApproval.js";
import { typedApprovalRefusal } from "../policy/typedApproval.js";
import { checkSpcClientData, isSpcAssertion, SPC_TYPE } from "./spc.js";
import { isCanonicalEcdsaDer } from "../crypto/derSignature.js";
import { countPeople, signerOf } from "../policy/samePeople.js";

/**
 * ES256 (every phone passkey) and RS256 (some Windows Hello keys), checked by @simplewebauthn/server. A post-quantum
 * passkey (a COSE AKP key: ML-DSA-44, -65 or -87, RFC 9964) is checked by the ML-DSA path below instead
 * (src/passkey/mlDsa.ts): the library verifies ML-DSA only with WebCrypto ML-DSA, which neither Node 22 nor a Worker has.
 */
const ALGORITHMS = [-7, -257];

// The challenge of a hash and a signature's identity live beside the synchronous re-check (src/passkey/storedSignature.ts).
export { approvalRule, assertionSha256, challengeFor, rawChallengeFor, signInChallengeFor, type ChallengeRule };

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 240);
const bytes = (b64url: string) => new Uint8Array(Buffer.from(b64url, "base64url"));

export type Verified<T> = ({ ok: true } & T) | { ok: false; reason: string };

/**
 * Why the client data is refused before anything else, or null. Unreadable (src/lib/clientData.ts): the library reads
 * more leniently than we do, so what our parser cannot read is never handed on to it (24 Dec). Framed: the browser ran
 * the ceremony inside a frame on another site. Our pages are never framed (CSP frame-ancestors 'none'), the relay Worker
 * refuses one, and so does the runner, which trusts nothing the relay passes on: @simplewebauthn accepts crossOrigin
 * without a topOrigin (Safari sends none), so it is checked here (A1).
 */
function clientDataRefusal(clientDataJSON: string): string | null {
  const client = readClientData(bytes(clientDataJSON));
  return client === null ? "ClientDataJSON cannot be read (it must be one JSON object in UTF-8)" : isFramed(client) ? FRAMED : null;
}
const FRAMED = "the passkey was used inside a frame on another site (cross-origin)";

/**
 * Verifies a passkey's signature over a proposal's terms hash. `counter` is the last counter seen; offline
 * re-verification passes 0, which accepts any counter a stored signature carries. `rule` (src/passkey/storedSignature.ts):
 * by default the challenge must be v1, as every new approval's is; a stored one passes when it was signed, so a v0
 * signature made before the switch still verifies; an owners_execute's on-chain digest is signed raw.
 */
export async function verifyApprovalSignature(
  response: AuthenticationResponseJSON, termsSha256: string, pk: PasskeyRow, counter = pk.counter, rule: ChallengeRule = {},
): Promise<Verified<{ newCounter: number; backupEligible: boolean }>> {
  const unfit = clientDataRefusal(response.response.clientDataJSON);
  if (unfit) return { ok: false, reason: unfit };
  // The crypto-agility switch (src/config/cryptoAgility.ts): a passkey whose algorithm is off the list signs nothing.
  const algOff = passkeyAlgRefusal(pk.public_key);
  if (algOff) return { ok: false, reason: `the passkey's algorithm: ${algOff}` };
  let expected: string;
  try {
    const accepted = acceptedChallenges(termsSha256, rule);
    const carried = readClientData(bytes(response.response.clientDataJSON))?.challenge;
    const signed = typeof carried === "string" ? carried : null;
    if (!rule.raw && signed !== null && signed === rawChallengeFor(termsSha256) && !accepted.includes(signed)) return { ok: false, reason: v0Refusal(rule) };
    expected = signed !== null && accepted.includes(signed) ? signed : accepted[0]!;
  } catch (e) {
    return { ok: false, reason: reasonOf(e) };
  }
  if (akpPinned(pk.public_key)) return verifyMlDsaAssertion(response, termsSha256, pk, counter, rule);
  // An EC2 (ES256) passkey's signature only in canonical DER, as the execution guard's re-check reads it (#488).
  if (coseKty(pk.public_key) === COSE_KTY_EC2 && !isCanonicalEcdsaDer(typeof response.response?.signature === "string" ? bytes(response.response.signature) : new Uint8Array())) return { ok: false, reason: NOT_CANONICAL_DER };
  // Secure Payment Confirmation (src/passkey/spc.ts): what the browser showed must be the signed terms' payee and amount.
  const spc = isSpcAssertion(response);
  if (spc) {
    const shown = checkSpcClientData(response.response.clientDataJSON, { terms: rule.spc, rpId: pk.rp_id, origin: pk.origin });
    if (!shown.ok) return shown;
  }
  try {
    const r = await verifyAuthenticationResponse({
      response,
      expectedType: spc ? SPC_TYPE : "webauthn.get",
      expectedChallenge: expected,
      expectedOrigin: pk.origin,
      expectedRPID: pk.rp_id,
      credential: {
        id: pk.credential_id, publicKey: bytes(pk.public_key), counter,
        transports: pk.transports ? (JSON.parse(pk.transports) as AuthenticatorTransport[]) : undefined,
      },
      requireUserVerification: true,
    });
    if (!r.verified || !r.authenticationInfo.userVerified) return { ok: false, reason: "the signature does not verify" };
    // And the execution guard's own check, now: nothing is approved here that the guard would refuse when it is paid.
    const guard = verifyStoredSignature(response, termsSha256, pk, rule);
    if (!guard.ok) return guard;
    // Backup eligible (BE): a synced passkey (src/policy/deviceBound.ts decides whether the company accepts one).
    return { ok: true, newCounter: r.authenticationInfo.newCounter, backupEligible: r.authenticationInfo.credentialDeviceType === "multiDevice" };
  } catch (e) {
    return { ok: false, reason: reasonOf(e) };
  }
}

/**
 * How a caller that takes an attested post-quantum key checks its attestation (src/passkey/attestation.ts): given the
 * format, statement, authenticator data, client data and AAGUID, a refusal or null. Without one, only "none" is taken.
 */
export type AttestationCheck = (x: { fmt: unknown; attStmt: Map<string, unknown> | undefined; authData: Uint8Array; clientDataJSON: Uint8Array; aaguid: string }) => string | null;

/** Verifies a new passkey against the enrolment window's challenge, origin and rpId (attestation "none", or `o.attestation`'s check for an ML-DSA key). */
export async function verifyEnrolmentResponse(
  response: RegistrationResponseJSON, w: EnrolmentWindow, o: { attestation?: AttestationCheck } = {},
): Promise<Verified<{ credentialId: string; publicKey: string; counter: number; aaguid: string; transports: string[] | null; backupEligible: boolean }>> {
  const v = await verifyEnrolmentChecks(response, w, o);
  // The crypto-agility switch: a new passkey of an algorithm off the list is not enrolled.
  const off = v.ok ? passkeyAlgRefusal(v.publicKey) : null;
  return off ? { ok: false, reason: `the new passkey's algorithm: ${off}` } : v;
}

async function verifyEnrolmentChecks(
  response: RegistrationResponseJSON, w: EnrolmentWindow, o: { attestation?: AttestationCheck } = {},
): Promise<Verified<{ credentialId: string; publicKey: string; counter: number; aaguid: string; transports: string[] | null; backupEligible: boolean }>> {
  const unfit = clientDataRefusal(response.response.clientDataJSON);
  if (unfit) return { ok: false, reason: unfit };
  if (newKeyKty(response) === COSE_KTY_AKP) return verifyMlDsaEnrolment(response, w, o.attestation);
  // An attestation the caller requires is checked on the ML-DSA path only: a classical key is never a post-quantum leg.
  if (o.attestation) return { ok: false, reason: "an attested post-quantum key must be an ML-DSA key (COSE AKP, RFC 9964): this one is not" };
  try {
    const r = await verifyRegistrationResponse({
      response, expectedChallenge: w.challenge, expectedOrigin: w.origin, expectedRPID: w.rp_id,
      requireUserVerification: true, supportedAlgorithmIDs: ALGORITHMS,
    });
    if (!r.verified) return { ok: false, reason: "the new passkey does not verify" };
    const c = r.registrationInfo.credential;
    return {
      ok: true, credentialId: c.id, publicKey: Buffer.from(c.publicKey).toString("base64url"), counter: c.counter,
      aaguid: r.registrationInfo.aaguid, transports: c.transports ?? null, backupEligible: r.registrationInfo.credentialDeviceType === "multiDevice",
    };
  } catch (e) {
    return { ok: false, reason: reasonOf(e) };
  }
}

// --- Post-quantum passkeys (ML-DSA, RFC 9964; src/passkey/mlDsa.ts) ------------------------------------------------
// The same checks as the ES256 path above, in the same order and words where the library has them, with one change:
// the signature is ML-DSA, checked with @noble/post-quantum. Nothing is looser: an enrolment must be attestation "none"
// (what every enrolment asks for), and a key that is not exactly an RFC 9964 ML-DSA public key is refused.

const NO_ML_DSA = "a post-quantum (ML-DSA) passkey cannot be checked here: @noble/post-quantum is not available";

const COSE_KTY_EC2 = 2;
const NOT_CANONICAL_DER = "the signature is not in canonical DER (another encoding of an ES256 signature)";
/** The COSE kty of a pinned public key, or null when it cannot be read (the library then refuses the key as before). */
function coseKty(publicKey: string): number | null {
  try {
    const kty = isoCBOR.decodeFirst<Map<number, unknown>>(bytes(publicKey)).get(1);
    return typeof kty === "number" ? kty : null;
  } catch {
    return null;
  }
}

/** Whether the pinned COSE key is an AKP key (kty 7): one the ML-DSA path checks. Unreadable: no (the library refuses it). */
function akpPinned(publicKey: string): boolean {
  try {
    return isAkpKey(isoCBOR.decodeFirst<Map<number, unknown>>(bytes(publicKey)));
  } catch {
    return false;
  }
}

/** The COSE kty of a new passkey's public key, or null when it cannot be read (the library then refuses it as before). */
function newKeyKty(response: RegistrationResponseJSON): number | null {
  try {
    const att = decodeAttestationObject(isoBase64URL.toBuffer(response.response.attestationObject));
    const key = parseAuthenticatorData(att.get("authData")).credentialPublicKey;
    const kty = key ? (decodeCredentialPublicKey(key) as unknown as Map<number, unknown>).get(1) : null;
    return typeof kty === "number" ? kty : null;
  } catch {
    return null;
  }
}

/**
 * An ML-DSA passkey's signature over `termsSha256`: every check of the synchronous re-check (src/passkey/storedSignature.ts:
 * the credential, type, challenge, origin and frame, RP id, user present and verified, backup flags, the signature),
 * then the authenticator data's structure and the counter, as @simplewebauthn/server checks them.
 */
async function verifyMlDsaAssertion(
  response: AuthenticationResponseJSON, termsSha256: string, pk: PasskeyRow, counter: number, rule: ChallengeRule,
): Promise<Verified<{ newCounter: number; backupEligible: boolean }>> {
  if (!(await loadPasskeyMlDsa())) return { ok: false, reason: NO_ML_DSA };
  try {
    const v = verifyStoredSignature(response, termsSha256, pk, rule);
    if (!v.ok) return v;
    const a = parseAuthenticatorData(isoBase64URL.toBuffer(response.response.authenticatorData));
    if ((a.counter > 0 || counter > 0) && a.counter <= counter) return { ok: false, reason: `Response counter value ${a.counter} was lower than expected ${counter}` };
    // Backup eligible (BE): a synced passkey (src/policy/deviceBound.ts decides whether the company accepts one).
    return { ok: true, newCounter: a.counter, backupEligible: a.flags.be };
  } catch (e) {
    return { ok: false, reason: reasonOf(e) };
  }
}

/**
 * A new ML-DSA passkey against the enrolment window, with the checks verifyRegistrationResponse makes for attestation
 * "none"; or, where the caller gives `attestation` (a hardware security key's leg), with that attestation checked instead.
 */
async function verifyMlDsaEnrolment(
  response: RegistrationResponseJSON, w: EnrolmentWindow, attestation?: AttestationCheck,
): Promise<Verified<{ credentialId: string; publicKey: string; counter: number; aaguid: string; transports: string[] | null; backupEligible: boolean }>> {
  // A key enrolled here must be one that can be checked here when it signs.
  if (!(await loadPasskeyMlDsa())) return { ok: false, reason: NO_ML_DSA };
  try {
    if (!response.id || response.id !== response.rawId) return { ok: false, reason: "Credential ID was not base64url-encoded" };
    if (response.type !== "public-key") return { ok: false, reason: `Unexpected credential type ${String(response.type)}, expected "public-key"` };
    const client = decodeClientDataJSON(response.response.clientDataJSON);
    if (client.type !== "webauthn.create") return { ok: false, reason: `Unexpected registration response type: ${String(client.type)}` };
    if (client.challenge !== w.challenge) return { ok: false, reason: `Unexpected registration response challenge "${String(client.challenge)}", expected "${w.challenge}"` };
    if (client.origin !== w.origin) return { ok: false, reason: `Unexpected registration response origin "${String(client.origin)}", expected "${w.origin}"` };
    const tb = client.tokenBinding as { status?: unknown } | undefined;
    if (tb && (typeof tb !== "object" || !["present", "supported", "not-supported"].includes(String(tb.status)))) return { ok: false, reason: `Unexpected tokenBinding.status value of "${String(tb.status)}"` };
    const att = decodeAttestationObject(isoBase64URL.toBuffer(response.response.attestationObject));
    const fmt = att.get("fmt");
    if (!attestation) {
      if (fmt !== "none") return { ok: false, reason: `a post-quantum passkey is enrolled with attestation "none" only, not "${String(fmt)}"` };
      if (att.get("attStmt").size > 0) return { ok: false, reason: "None attestation had unexpected attestation statement" };
    }
    const a = parseAuthenticatorData(att.get("authData"));
    if (!Buffer.from(a.rpIdHash).equals(createHash("sha256").update(w.rp_id).digest())) return { ok: false, reason: `Unexpected RP ID hash: the new passkey is not for ${w.rp_id}` };
    if (!a.flags.up) return { ok: false, reason: "User presence was required, but user was not present" };
    if (!a.flags.uv) return { ok: false, reason: "User verification was required, but user could not be verified" };
    if (!a.credentialID) return { ok: false, reason: "No credential ID was provided by authenticator" };
    if (!a.credentialPublicKey) return { ok: false, reason: "No public key was provided by authenticator" };
    if (!a.aaguid) return { ok: false, reason: "No AAGUID was present during registration" };
    const key = mlDsaKeyOf(decodeCredentialPublicKey(a.credentialPublicKey) as unknown as Map<number, unknown>);
    if (key instanceof Error) return { ok: false, reason: reasonOf(key) };
    if (a.flags.bs && !a.flags.be) return { ok: false, reason: "Single-device credential indicated that it was backed up, which should be impossible." };
    if (attestation) {
      const why = attestation({ fmt, attStmt: att.get("attStmt") as Map<string, unknown> | undefined, authData: att.get("authData"), clientDataJSON: isoBase64URL.toBuffer(response.response.clientDataJSON), aaguid: convertAAGUIDToString(a.aaguid) });
      if (why) return { ok: false, reason: why };
    }
    return {
      ok: true, credentialId: isoBase64URL.fromBuffer(a.credentialID), publicKey: Buffer.from(a.credentialPublicKey).toString("base64url"), counter: a.counter,
      aaguid: convertAAGUIDToString(a.aaguid), transports: response.response.transports ?? null, backupEligible: a.flags.be,
    };
  } catch (e) {
    return { ok: false, reason: reasonOf(e) };
  }
}

export interface Check {
  ok: boolean;
  what: string;
  detail: string;
}

/**
 * `npm run verify`: every approval or rejection made with a passkey is checked again from the stored signature and
 * the pinned public key, against the hash the decision records (a rejection: the rejection hash derived from it).
 * Needs no network and trusts no relay.
 */
export async function reverifyPasskeyApprovals(db: DB): Promise<Check[]> {
  const approvals = db.prepare("SELECT proposal_id, decision, approved_sha256, approver FROM approvals WHERE method = 'passkey' ORDER BY approval_id").all() as
    { proposal_id: string; decision: "APPROVED" | "REJECTED"; approved_sha256: string; approver: string }[];
  const checks: Check[] = [];
  for (const a of approvals) {
    const what = `passkey ${a.decision === "APPROVED" ? "approval" : "rejection"} ${a.proposal_id}`;
    // E1: an approval by two people ("max (passkey …) + anna (passkey …)") needs both signatures, from two people.
    const needs = a.decision === "APPROVED" ? a.approver.split(" + ").length : 1;
    const stored = db.prepare("SELECT * FROM passkey_assertions WHERE proposal_id = ? AND outcome = ? ORDER BY verified_at").all(a.proposal_id, a.decision) as
      { assertion_sha256: string; credential_id: string; terms_sha256: string; assertion_json: string; verified_at: string }[];
    const problem = async (s: (typeof stored)[number]): Promise<string | { label: string; id: string }> => {
      const pk = passkeyById(db, s.credential_id);
      if (!pk) return `signed by an unknown passkey ${s.credential_id.slice(0, 8)}`;
      const unsealed = sealRefusal(db, pk);
      if (unsealed) return `signed by passkey ${s.credential_id.slice(0, 8)}, but ${unsealed}`;
      if (s.terms_sha256 !== a.approved_sha256) return "the signed hash is not the approved hash";
      if (Date.parse(pk.enrolled_at) > Date.parse(s.verified_at)) return "signed before the passkey was enrolled";
      const response = JSON.parse(s.assertion_json) as AuthenticationResponseJSON;
      if (assertionSha256(response) !== s.assertion_sha256) return "the stored signature was changed";
      const prop = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(a.proposal_id) as { kind: string; terms_json: string; terms_sha256: string } | undefined;
      let signed: string;
      try {
        signed = a.decision === "APPROVED" ? (prop ? approvalHashOf(prop) : a.approved_sha256) : rejectionSha256(a.approved_sha256);
      } catch (e) {
        return (e as Error).message;
      }
      // An approval's own terms, so a browser-confirmed (SPC) signature is checked against their payee and amount.
      let terms: unknown;
      try { terms = a.decision === "APPROVED" && prop ? (JSON.parse(prop.terms_json) as unknown) : undefined; } catch { terms = undefined; }
      const v = await verifyApprovalSignature(response, signed, pk, 0, approvalRule(a.decision === "APPROVED" ? prop?.kind : null, s.verified_at, terms));
      return v.ok ? { label: pk.label, id: pk.credential_id } : v.reason;
    };
    const signers: { label: string; id: string }[] = [];
    let failed: string | null = stored.length === 0 ? "no stored signature" : null;
    for (const s of stored.slice(0, Math.max(needs, 1))) {
      const r = await problem(s);
      if (typeof r === "string") { failed = r; break; }
      signers.push(r);
    }
    // Different people as the execution guard counts them (src/policy/samePeople.ts): the same account or the same name is one person.
    const people = countPeople(signers.map((x) => signerOf(db, x.id, x.label)));
    if (!failed && people < needs) failed = `needs ${needs} different people's signatures, has ${people}`;
    if (failed) { checks.push({ ok: false, what, detail: failed }); continue; }
    const over = a.decision === "APPROVED" ? `over ${a.approved_sha256.slice(0, 8)}…` : `rejecting ${a.approved_sha256.slice(0, 8)}…`;
    checks.push({ ok: true, what, detail: `signed by ${signers.map((x) => `${x.label}'s passkey ${x.id.slice(0, 8)}`).join(" and ")} ${over}` });
  }
  return checks;
}

/**
 * `npm run verify`: once a passkey was enrolled, every approval must have been signed with a passkey. Anything else
 * (a typed prefix from the CLI or the local page, or a row written straight into the ledger) fails the check.
 * A payment Purser's code approved within the limit to pay alone (method policy) is no person's approval: it passes
 * only with its proposal.within_limit record over the approved hash and a limit in force at that moment, signed by the
 * CFO with the passkey (that signature is checked again here) or a /try test company's labelled system default, which
 * the line names (finding 7, 20 Nov); before as after a passkey is enrolled. Anything else fails.
 */
export function approvalMethodChecks(db: DB): Check[] {
  const first = (db.prepare("SELECT MIN(enrolled_at) AS at FROM passkeys").get() as { at: string | null }).at;
  const policy = (db.prepare("SELECT proposal_id FROM approvals WHERE decision = 'APPROVED' AND method = ? ORDER BY approval_id").all(POLICY_METHOD) as { proposal_id: string }[]).map((a): Check => {
    const c = policyApprovalCheck(db, a.proposal_id, { signature: true });
    return c.ok
      ? { ok: true, what: `approval ${a.proposal_id}`, detail: `paid alone by Purser's code within ${c.limit.currency} ${c.limit.amount}, ${sourceWords(c.limit.source)}` }
      : { ok: false, what: `approval ${a.proposal_id}`, detail: `approved by policy without a limit that stands: ${c.reason}` };
  });
  if (!first) {
    // No passkey on record: nothing a person approved can stand (a typed prefix approves nothing since 22 December, and
    // passkey rows deleted leave approvals nobody can check), except on a test's in-memory ledger that was permitted it.
    const byPerson = (db.prepare("SELECT proposal_id, method FROM approvals WHERE decision = 'APPROVED' AND method != ? ORDER BY approval_id").all(POLICY_METHOD) as { proposal_id: string; method: string }[]);
    if (typedApprovalRefusal(db) === null) return [{ ok: true, what: "approval methods", detail: "no passkey enrolled; approvals by typed hash prefix, permitted for this in-memory test ledger" }, ...policy];
    if (byPerson.length === 0) return [{ ok: true, what: "approval methods", detail: "no passkey enrolled, and no person approved anything" }, ...policy];
    return [...byPerson.map((a): Check => ({ ok: false, what: `approval ${a.proposal_id}`, detail: `approved by ${a.method} with no passkey on record; only a passkey approves` })), ...policy];
  }
  const bad = (db.prepare("SELECT proposal_id, method, created_at FROM approvals WHERE decision = 'APPROVED' AND method NOT IN ('passkey', ?) ORDER BY approval_id").all(POLICY_METHOD) as
    { proposal_id: string; method: string; created_at: string }[]).filter((a) => Date.parse(a.created_at) >= Date.parse(first));
  const typed = bad.map((a): Check => ({ ok: false, what: `approval ${a.proposal_id}`, detail: `approved by ${a.method} after a passkey was enrolled; only the passkey may approve` }));
  if (typed.length === 0) return [{ ok: true, what: "approval methods", detail: `every approval since the passkey was enrolled was signed with it${policy.length ? ", or paid alone by code within a limit in force (below)" : ""}` }, ...policy];
  return [...typed, ...policy];
}
