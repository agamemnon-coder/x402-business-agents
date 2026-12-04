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
import { activeLegIfAny, legAssertionsFor } from "../passkey/pqLeg.js";
import { pqRequired } from "../passkey/pqLegGuard.js";
import { beginExecution, createProposal, finishExecution, nextProposalId, type ProposalRow } from "../policy/approvals.js";
import { minimalAssertion, newTenantRef, PARTNER_ENROLMENT_KIND, type PartnerEntry, type PartnersDoc } from "./partners.js";

export const NOTARY_ENROLMENT_KIND = "notary_enrolment";
/** How long the CFO has to sign an enrolment. */
const ENROLMENT_TTL_MS = 60 * 60 * 1000;

export type NotaryPolicy = { currency: string; max_amount: string; min_people: "1" | "2"; payees: string[]; max_window_hours: string; hybrid?: "required" };
/** A key as the notaries pin it: a passkey, or a post-quantum leg bound to one (bound_to; PAP-1 section 7.4). */
export type PinnedKey = { credential_id: string; alg: string; spki: string; rp_id: string; origin: string; person: string; bound_to?: string };
export type QuorumNotary = { name: string; key_id: string; ed25519: string; ml_dsa_65: string; online: "yes" | "no" };
export type Quorum = { notaries: QuorumNotary[]; tiers: { above: string; k: string; from: string[] }[]; partners?: PartnersDoc };

export interface NotaryEnrolmentTerms extends Terms {
  kind: typeof NOTARY_ENROLMENT_KIND;
  company: string;
  version: string;
  passkeys: PinnedKey[];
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

type PasskeyRowLite = { credential_id: string; public_key: string; rp_id: string; origin: string; label: string };

/**
 * The keys the notaries pin: each active passkey and, right after it, its active post-quantum leg (bound_to the passkey),
 * so that a notary verifies both legs of every CFO signature itself (PAP-1 section 9.3; deviation D1, closed).
 */
function pinnedKeysOf(db: DB, keys: PasskeyRowLite[], person: (k: PasskeyRowLite) => string): PinnedKey[] {
  return keys.flatMap((k) => {
    const own: PinnedKey = { credential_id: k.credential_id, ...notaryKeyOf(k.public_key), rp_id: k.rp_id, origin: k.origin, person: person(k) };
    const leg = activeLegIfAny(db, k.credential_id);
    return leg ? [own, { credential_id: leg.credential_id, ...notaryKeyOf(leg.public_key), rp_id: leg.rp_id, origin: leg.origin, person: person(k), bound_to: k.credential_id }] : [own];
  });
}

/** The CFO's signatures over an approved proposal: each passkey's, then each bound leg's (what a notary verifies). */
function signaturesOf(db: DB, proposalId: string, sha: string): unknown[] {
  const own = (db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = ? AND terms_sha256 = ? AND outcome = 'APPROVED' ORDER BY verified_at").all(proposalId, sha) as { assertion_json: string }[]).map((r) => JSON.parse(r.assertion_json) as { id?: unknown });
  return [...own, ...legAssertionsFor(db, proposalId, sha, own.map((a) => String(a.id)))];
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
    passkeys: pinnedKeysOf(db, keys, (k) => personName(k.label)),
    // The guard's own hybrid signal (pqRequired), signed into the policy: the notaries then refuse a passkey alone.
    policy: { ...a.policy, payees, payees_sha256: payeesSha256(payees), ...(pqRequired(db) ? { hybrid: "required" as const } : {}) },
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
  const assertions = signaturesOf(db, proposalId, sha);
  if (assertions.length === 0) throw new Error(`${proposalId} is not signed yet: the CFO approves it with the passkey first`);
  return { terms: canonicalTerms(terms), terms_sha256: sha, assertions };
}

/** Runs an approved enrolment: through the execution guard like any proposal; it moves no money and changes nothing. */
export function executeNotaryEnrolment(db: DB, proposalId: string, now = new Date()): void {
  const t = beginExecution<NotaryEnrolmentTerms>(db, proposalId, () => {}, now);
  finishExecution(db, proposalId, "EXECUTED", { note: "signed; the owner carries the bundle to each notary and adopts the policy with their receipts (npm run notary)", company: t.company, version: t.version }, now);
}

/**
 * A partner notary's own enrolment (docs/security/partner-notaries.md): the minimal document the partner holds for this
 * company, as approval terms of kind "partner_notary_enrolment" the CFO signs with the passkey. It carries an opaque
 * tenant reference (fresh random for version 1: never the company's id or name), the CFO's active passkeys with opaque
 * person labels ("person-1", ...), how many people must sign, the bands the partner co-signs (thresholds, never an
 * amount) and the longest window. Nothing of the payee allow-list, the owner's notaries or the company. Its hash is what
 * the company's notary policy pins for the partner (quorum.partners[].enrolment_sha256).
 */
export interface PartnerEnrolmentTerms extends Terms {
  kind: typeof PARTNER_ENROLMENT_KIND;
  tenant: string;
  version: string;
  partner: { name: string; key_id: string };
  passkeys: PinnedKey[];
  min_people: "1" | "2";
  bands: string[];
  max_window_hours: string;
}

/** How long the CFO, then the partner (on its console), have for a partner enrolment: another organisation's hands. */
const PARTNER_ENROLMENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function proposePartnerEnrolment(db: DB, a: { partner: { name: string; key_id: string }; tenant?: string; version: string; currency: string; thresholds: string[]; min_people: "1" | "2"; max_window_hours: string }, now = new Date()): ProposalRow {
  const keys = db.prepare("SELECT credential_id, public_key, rp_id, origin, label FROM passkeys WHERE status = 'ACTIVE' ORDER BY enrolled_at").all() as { credential_id: string; public_key: string; rp_id: string; origin: string; label: string }[];
  if (keys.length === 0) throw new Error("no active passkey: enrol the CFO's passkey first");
  if (a.tenant === undefined && a.version !== "1") throw new Error("a later partner enrolment keeps the tenant reference of version 1");
  // Opaque labels: four eyes counts people, and a partner does not learn who they are.
  const people = new Map<string, string>();
  for (const k of keys) { const p = personName(k.label); if (!people.has(p)) people.set(p, `person-${people.size + 1}`); }
  const terms: PartnerEnrolmentTerms = {
    schema: TERMS_SCHEMA,
    kind: PARTNER_ENROLMENT_KIND,
    proposal_id: nextProposalId(db),
    expires_at: new Date(now.getTime() + PARTNER_ENROLMENT_TTL_MS).toISOString(),
    tenant: a.tenant ?? newTenantRef(),
    version: a.version,
    partner: a.partner,
    passkeys: pinnedKeysOf(db, keys, (k) => people.get(personName(k.label))!),
    min_people: a.min_people,
    bands: [...a.thresholds].map((t) => `${a.currency}>${t}`),
    max_window_hours: a.max_window_hours,
    ...(pqRequired(db) ? { hybrid: "required" as const } : {}),
  };
  return createProposal(db, { terms, createdBy: "cli", assignId: true }, now);
}

/** What the company hands the partner: the exact canonical terms and the CFO's assertions, cut to what they sign. */
export function partnerEnrolmentBundle(db: DB, proposalId: string): { terms: string; terms_sha256: string; assertions: unknown[] } {
  const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
  if (!p || p.kind !== PARTNER_ENROLMENT_KIND) throw new Error(`${proposalId} is not a partner notary enrolment`);
  const terms = JSON.parse(p.terms_json) as Terms;
  const sha = termsHash(terms);
  const assertions = signaturesOf(db, proposalId, sha).map(minimalAssertion).filter((x) => x !== null);
  if (assertions.length === 0) throw new Error(`${proposalId} is not signed yet: the CFO approves it with the passkey first`);
  return { terms: canonicalTerms(terms), terms_sha256: sha, assertions };
}

/** The policy entry that registers a partner (status active), from its enrolment's terms and its printed keys. */
export function partnerEntryOf(enrolment: { terms: string; terms_sha256: string }, a: { operator: string; key_id: string; ed25519: string; ml_dsa_65: string }): PartnerEntry {
  const t = JSON.parse(enrolment.terms) as PartnerEnrolmentTerms;
  if (t.kind !== PARTNER_ENROLMENT_KIND) throw new Error("not a partner enrolment");
  if (t.partner.key_id !== a.key_id) throw new Error(`the enrolment is for partner key ${t.partner.key_id}, not ${a.key_id}`);
  return { name: t.partner.name, operator: a.operator, key_id: a.key_id, ed25519: a.ed25519, ml_dsa_65: a.ml_dsa_65, tenant: t.tenant, enrolment_sha256: enrolment.terms_sha256, status: "active" };
}

/** Runs an approved partner enrolment: through the execution guard; it moves no money and changes nothing in Purser. */
export function executePartnerEnrolment(db: DB, proposalId: string, now = new Date()): void {
  const t = beginExecution<PartnerEnrolmentTerms>(db, proposalId, () => {}, now);
  finishExecution(db, proposalId, "EXECUTED", { note: "signed; the company hands the bundle to the partner, which enrols it on its console and returns its receipt; a policy change then registers the partner", partner: t.partner.name, version: t.version }, now);
}
