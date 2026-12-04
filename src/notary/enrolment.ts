// The company's enrolment with the approval notaries (docs/security/approval-notary.md), which is also its notary
// policy: the CFO's active passkeys, the policy snapshot each notary holds (the most for one payment, how many people,
// the payee allow-list and its hash, the longest approval window) and the quorum (the notaries, each pinned by its own
// key, and the tiers by amount). Filed as approval terms of kind "notary_enrolment", so the CFO's phone shows them and
// signs them with the passkey exactly as it signs a payment. The signed bundle (the canonical terms and the stored
// assertions) is then carried to each notary: the first time by the owner, on each notary's own console (never through
// Cloudflare); a later version over HTTP, which a notary accepts only when signed by the CFO keys it already trusts.
// Each notary answers with a signed receipt; Purser adopts the policy only with the receipts of every online notary
// (adoptNotaryPolicy, src/notary/guard.ts). Running an approved enrolment moves no money and changes nothing in Purser.

import { createHash, createPublicKey } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { jcs } from "@metalntwx/metal-pay/mandates";
import type { DB } from "../db/open.js";
import { canonicalTerms, TERMS_SCHEMA, termsHash, type Terms } from "../lib/terms.js";
import { personName } from "../lib/personName.js";
import { isAkpKey, mlDsaKeyOf, mlDsaSpki } from "../passkey/mlDsa.js";
import { beginExecution, createProposal, finishExecution, nextProposalId, type ProposalRow } from "../policy/approvals.js";

export const NOTARY_ENROLMENT_KIND = "notary_enrolment";
/** How long the CFO has to sign an enrolment. */
const ENROLMENT_TTL_MS = 60 * 60 * 1000;

export type NotaryPolicy = { currency: string; max_amount: string; min_people: "1" | "2"; payees: string[]; max_window_hours: string };
export type QuorumNotary = { name: string; key_id: string; ed25519: string; ml_dsa_65: string; online: "yes" | "no" };
export type Quorum = { notaries: QuorumNotary[]; tiers: { above: string; k: string; from: string[] }[] };

export interface NotaryEnrolmentTerms extends Terms {
  kind: typeof NOTARY_ENROLMENT_KIND;
  company: string;
  version: string;
  passkeys: { credential_id: string; alg: string; spki: string; rp_id: string; origin: string; person: string }[];
  policy: NotaryPolicy & { payees_sha256: string };
  quorum: Quorum;
}

/**
 * The owner's default quorum: N1 (the Windows VPS) and N2 (the Linux node) online, N3 the offline recovery notary;
 * above the CFO's solo limit any 1 of N1, N2; above `higher` 2 distinct of N1, N2, N3.
 */
export function defaultQuorum(keys: { N1: Omit<QuorumNotary, "name" | "online">; N2: Omit<QuorumNotary, "name" | "online">; N3: Omit<QuorumNotary, "name" | "online"> }, soloLimit: string, higher: string): Quorum {
  return {
    notaries: [{ name: "N1", ...keys.N1, online: "yes" }, { name: "N2", ...keys.N2, online: "yes" }, { name: "N3", ...keys.N3, online: "no" }],
    tiers: [{ above: soloLimit, k: "1", from: ["N1", "N2"] }, { above: higher, k: "2", from: ["N1", "N2", "N3"] }],
  };
}

/** A passkey's COSE key as a notary pins it: its algorithm and its SubjectPublicKeyInfo (base64url). */
export function notaryKeyOf(cosePublicKey: string): { alg: string; spki: string } {
  const cose = isoCBOR.decodeFirst<Map<number, unknown>>(new Uint8Array(Buffer.from(cosePublicKey, "base64url")));
  if (isAkpKey(cose)) {
    const k = mlDsaKeyOf(cose);
    if (k instanceof Error) throw k;
    return { alg: k.params.name, spki: Buffer.from(mlDsaSpki(k)).toString("base64url") };
  }
  if (cose.get(1) !== 2 || cose.get(3) !== -7 || cose.get(-1) !== 1) throw new Error("the notaries pin ES256 and ML-DSA passkeys only");
  const b64 = (v: unknown) => Buffer.from(v as Uint8Array).toString("base64url");
  const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64(cose.get(-2)), y: b64(cose.get(-3)) }, format: "jwk" });
  return { alg: "ES256", spki: key.export({ type: "spki", format: "der" }).toString("base64url") };
}

/** SHA-256 of the payee allow-list's canonical JSON (sorted, no repeats): the hash the CFO signs and the notaries check. */
export function payeesSha256(payees: string[]): string {
  return createHash("sha256").update(jcs(payees)).digest("hex");
}

/** Files the enrolment (the notary policy) for the CFO's passkey: the company's active passkeys, `policy` and `quorum`. */
export function proposeNotaryEnrolment(db: DB, a: { company: string; version: string; policy: NotaryPolicy; quorum: Quorum }, now = new Date()): ProposalRow {
  const keys = db.prepare("SELECT credential_id, public_key, rp_id, origin, label FROM passkeys WHERE status = 'ACTIVE' ORDER BY enrolled_at").all() as { credential_id: string; public_key: string; rp_id: string; origin: string; label: string }[];
  if (keys.length === 0) throw new Error("no active passkey: enrol the CFO's passkey first");
  const payees = [...new Set(a.policy.payees)].sort();
  const terms: NotaryEnrolmentTerms = {
    schema: TERMS_SCHEMA,
    kind: NOTARY_ENROLMENT_KIND,
    proposal_id: nextProposalId(db),
    expires_at: new Date(now.getTime() + ENROLMENT_TTL_MS).toISOString(),
    company: a.company,
    version: a.version,
    passkeys: keys.map((k) => ({ credential_id: k.credential_id, ...notaryKeyOf(k.public_key), rp_id: k.rp_id, origin: k.origin, person: personName(k.label) })),
    policy: { ...a.policy, payees, payees_sha256: payeesSha256(payees) },
    quorum: a.quorum,
  };
  return createProposal(db, { terms, createdBy: "cli", assignId: true }, now);
}

/** What the owner carries to each notary: the exact canonical terms the CFO signed and the stored passkey assertions. */
export function notaryEnrolmentBundle(db: DB, proposalId: string): { terms: string; terms_sha256: string; assertions: unknown[] } {
  const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
  if (!p || p.kind !== NOTARY_ENROLMENT_KIND) throw new Error(`${proposalId} is not a notary enrolment`);
  const terms = JSON.parse(p.terms_json) as Terms;
  const sha = termsHash(terms);
  const assertions = (db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = ? AND terms_sha256 = ? AND outcome = 'APPROVED' ORDER BY verified_at").all(proposalId, sha) as { assertion_json: string }[]).map((r) => JSON.parse(r.assertion_json) as unknown);
  if (assertions.length === 0) throw new Error(`${proposalId} is not signed yet: the CFO approves it with the passkey first`);
  return { terms: canonicalTerms(terms), terms_sha256: sha, assertions };
}

/** Runs an approved enrolment: through the execution guard like any proposal; it moves no money and changes nothing. */
export function executeNotaryEnrolment(db: DB, proposalId: string, now = new Date()): void {
  const t = beginExecution<NotaryEnrolmentTerms>(db, proposalId, () => {}, now);
  finishExecution(db, proposalId, "EXECUTED", { note: "signed; the owner carries the bundle to each notary and adopts the policy with their receipts (npm run notary)", company: t.company, version: t.version }, now);
}
