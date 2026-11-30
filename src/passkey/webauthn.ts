// The WebAuthn checks the runner makes itself before any passkey decision (tier 2 item 5). To approve, a passkey
// signs a challenge derived from the proposal's terms hash under the approval tag (scheme v1, 30 Nov:
// SHA-256("purser/approve/v1" ‖ hash), src/lib/challengeDomain.ts), so a signature is valid for those exact terms
// only and no sign-in can be one. Origin and rpId are the relay's host, as pinned when the passkey was enrolled.

import { approvalHashOf } from "../metal/ownersExecute.js";
import {
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransport, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { DB } from "../db/open.js";
import { rejectionSha256 } from "../lib/terms.js";
import { passkeyById, type EnrolmentWindow, type PasskeyRow } from "./ledger.js";
import { acceptedChallenges, approvalRule, assertionSha256, challengeFor, rawChallengeFor, signInChallengeFor, V0_AFTER_SWITCH, type ChallengeRule } from "./storedSignature.js";
import { sealRefusal } from "./seal.js";
import { policyApprovalCheck, POLICY_METHOD, sourceWords } from "../policy/signedApproval.js";

/** ES256 (every phone passkey) and RS256 (some Windows Hello keys). */
const ALGORITHMS = [-7, -257];

// The challenge of a hash and a signature's identity live beside the synchronous re-check (src/passkey/storedSignature.ts).
export { approvalRule, assertionSha256, challengeFor, rawChallengeFor, signInChallengeFor, type ChallengeRule };

/** The challenge the client data carries, or null when it cannot be read. */
function signedChallenge(clientDataJSON: string): string | null {
  try {
    const c = (JSON.parse(Buffer.from(clientDataJSON, "base64url").toString("utf8")) as { challenge?: unknown }).challenge;
    return typeof c === "string" ? c : null;
  } catch {
    return null;
  }
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 240);
const bytes = (b64url: string) => new Uint8Array(Buffer.from(b64url, "base64url"));

export type Verified<T> = ({ ok: true } & T) | { ok: false; reason: string };

/**
 * Whether the browser ran the ceremony inside a frame on another site. Our pages are never framed (CSP
 * frame-ancestors 'none'), the relay Worker refuses one, and so does the runner, which trusts nothing the relay
 * passes on: @simplewebauthn accepts crossOrigin without a topOrigin (Safari sends none), so it is checked here (A1).
 */
function framed(clientDataJSON: string): boolean {
  try {
    return (JSON.parse(Buffer.from(clientDataJSON, "base64url").toString("utf8")) as { crossOrigin?: unknown }).crossOrigin === true;
  } catch {
    return false; // not JSON: the verifier refuses it anyway
  }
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
  if (framed(response.response.clientDataJSON)) return { ok: false, reason: FRAMED };
  let expected: string;
  try {
    const accepted = acceptedChallenges(termsSha256, rule);
    const signed = signedChallenge(response.response.clientDataJSON);
    if (!rule.raw && signed !== null && signed === rawChallengeFor(termsSha256) && !accepted.includes(signed)) return { ok: false, reason: V0_AFTER_SWITCH };
    expected = signed !== null && accepted.includes(signed) ? signed : accepted[0]!;
  } catch (e) {
    return { ok: false, reason: reasonOf(e) };
  }
  try {
    const r = await verifyAuthenticationResponse({
      response,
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
    // Backup eligible (BE): a synced passkey (src/policy/deviceBound.ts decides whether the company accepts one).
    return { ok: true, newCounter: r.authenticationInfo.newCounter, backupEligible: r.authenticationInfo.credentialDeviceType === "multiDevice" };
  } catch (e) {
    return { ok: false, reason: reasonOf(e) };
  }
}

/** Verifies a new passkey against the enrolment window's challenge, origin and rpId (attestation "none"). */
export async function verifyEnrolmentResponse(
  response: RegistrationResponseJSON, w: EnrolmentWindow,
): Promise<Verified<{ credentialId: string; publicKey: string; counter: number; aaguid: string; transports: string[] | null; backupEligible: boolean }>> {
  if (framed(response.response.clientDataJSON)) return { ok: false, reason: FRAMED };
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
      const v = await verifyApprovalSignature(response, signed, pk, 0, approvalRule(a.decision === "APPROVED" ? prop?.kind : null, s.verified_at));
      return v.ok ? { label: pk.label, id: pk.credential_id } : v.reason;
    };
    const signers: { label: string; id: string }[] = [];
    let failed: string | null = stored.length === 0 ? "no stored signature" : null;
    for (const s of stored.slice(0, Math.max(needs, 1))) {
      const r = await problem(s);
      if (typeof r === "string") { failed = r; break; }
      signers.push(r);
    }
    if (!failed && new Set(signers.map((x) => x.label)).size < needs) failed = `needs ${needs} different people's signatures, has ${new Set(signers.map((x) => x.label)).size}`;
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
  if (!first) return [{ ok: true, what: "approval methods", detail: "no passkey enrolled; approvals by typed hash prefix" }, ...policy];
  const bad = (db.prepare("SELECT proposal_id, method, created_at FROM approvals WHERE decision = 'APPROVED' AND method NOT IN ('passkey', ?) ORDER BY approval_id").all(POLICY_METHOD) as
    { proposal_id: string; method: string; created_at: string }[]).filter((a) => Date.parse(a.created_at) >= Date.parse(first));
  const typed = bad.map((a): Check => ({ ok: false, what: `approval ${a.proposal_id}`, detail: `approved by ${a.method} after a passkey was enrolled; only the passkey may approve` }));
  if (typed.length === 0) return [{ ok: true, what: "approval methods", detail: `every approval since the passkey was enrolled was signed with it${policy.length ? ", or paid alone by code within a limit in force (below)" : ""}` }, ...policy];
  return [...typed, ...policy];
}
