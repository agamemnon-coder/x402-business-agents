// An agent passport as a W3C Verifiable Credential (VC Data Model 2.0), and the company's revocation list as a Bitstring
// Status List (20 Dec 2026; docs/security/agent-passport.md). A file of its own: Purser Cloud's Worker imports it, so it
// loads nothing but the passport core (no passkey checker; test/cloud-engine-bundle.test.ts).
//
//   Passport VC   the passport body, exactly as signed, is credentialSubject.passport; the company's composite signature
//                 over it (Ed25519 + ML-DSA-65, context purser.agent-passport/v1) is the proof, and the CFO's passkey
//                 assertion is the evidence. Honest limits: the proof is a DataIntegrityProof whose cryptosuite,
//                 purser-ed25519-mldsa65-2026, is Purser's own and NOT a registered Data Integrity cryptosuite (no
//                 registered suite signs ML-DSA-65 yet; and the Ed25519 leg signs Purser's context-prefixed canonical
//                 body, not eddsa-jcs-2022's transform). It covers credentialSubject.passport only: every other field
//                 of the VC is a copy, which passportFromVc refuses when it does not match the signed body.
//   Status list   one BitstringStatusListCredential per company: bit i is 1 when the passport or sub-passport with
//                 status index i is revoked (itself, or a passport above it). GZIP, base64url multibase ("u"), 131,072
//                 bits at least (the spec's herd-privacy minimum). Signed by the company (context
//                 purser.agent-status-list/v1, the same unregistered suite), valid for ten minutes, so a stale list
//                 cannot be replayed for long. A verifier checks revocation without asking about one passport.
//   Sub-passport  a sub-agent's sub-passport as a VC 2.0 credential too (20 Dec 2026): the body exactly as signed is
//   VC            credentialSubject.subPassport, the parent agent's composite signature over it (context
//                 purser.agent-delegation/v1) is Purser's proof, and the parent agent is credentialSubject.delegatedBy.
//                 The issuer is the company (its DID), which gives the credential only for a sub-passport registered
//                 under one of its CFO's passports and signs it with the standard proof below; what grants is still
//                 the parent agent's signature, never wider than the passport above it. The links between the CFO's
//                 passport and this one ride in evidence, so a verifier with the CFO's passport checks the whole chain
//                 (delegation.ts verifyChain).
//                 Its status entry follows the same rules: signed by the company, kind delegation, for exactly this
//                 sub-passport's SHA-256 (expect is required), and a credential without one is refused.
//   Status entry  where a credential's bit sits is a statement the company signs (purser.agent-status-entry/v1), carried
//                 in credentialStatus.purserEntrySignature: a holder cannot move its entry to a bit never set, nor drop
//                 it (a credential without one is refused).
//   Standard      (20 Dec 2026) each of the three credentials can carry a second proof, in a proof set after Purser's:
//   proof         W3C Data Integrity eddsa-jcs-2022 (../crypto/dataIntegrity.ts) over the whole credential, by the
//                 Ed25519 half of the company's own composite key (no new secret), naming <issuer DID>#<key id>-ed25519
//                 (./did.ts). An off-the-shelf verifier resolves the company's did:web document and checks it. Purser's
//                 own verifiers still require Purser's proof; they check the standard proof too when it is there, and
//                 refuse a credential whose standard proof does not verify with one of the company's published keys.
//                 It approves nothing: no proof or credential is ever a payment approval (invariant 1).
//
// Every input from outside is parsed with zod first (invariant 6); a verifier never throws on input.

import { z } from "zod";
import { canonicalJson } from "../lib/canonicalJson.js";
import { COMPOSITE_SCHEME, compositeKeyId, verifyComposite, type CompositeSigner } from "../crypto/compositeSig.js";
import { EDDSA_JCS_2022, eddsaJcsProof, verifyEddsaJcsProof } from "../crypto/dataIntegrity.js";
import { ed25519Method } from "./did.js";
import { HEX64, ISO, Passport, SIG, issues, no, passportSha256, verifyPassport, type PassportCheck, type Refusal } from "./passportCore.js";
import { MAX_DELEGATION_DEPTH, SubPassport, subPassportSha256, verifyChain, type ChainCheck, type VerifiedChain } from "./delegation.js";

const enc = new TextEncoder();
export const VC_CONTEXT = "https://www.w3.org/ns/credentials/v2";
/** Purser's own proof suite name: NOT a registered W3C Data Integrity cryptosuite (see the header). */
export const PURSER_CRYPTOSUITE = "purser-ed25519-mldsa65-2026";
/** The Bitstring Status List's minimum length (herd privacy): 16 KiB of bits. */
export const STATUS_LIST_BITS = 131_072;
/** How long a status list Purser signs is valid: a verifier refuses an older one. */
export const STATUS_LIST_TTL_MS = 10 * 60_000;

const b64u = (s: string) => Buffer.from(s, "utf8").toString("base64url");
type Json = Record<string, unknown>;
const fromB64u = (s: string) => Buffer.from(s, "base64url").toString("utf8");

/** Where a passport's status sits: the company's list and its index there. */
export interface StatusEntry { list: string; index: number }
/**
 * The company's signed statement that one credential's status sits at this index of this list (context
 * purser.agent-status-entry/v1). Without it a holder could move its own entry to a bit that is never set, or drop it:
 * a verifier takes a credential's status only from a statement the company signed (money-path review, 20 Dec).
 */
export interface SignedStatusEntry extends StatusEntry { sha256: string; kind: "passport" | "delegation"; signature: string }
const statusStatement = (e: { sha256: string; kind: string; list: string; index: number }) => enc.encode(canonicalJson({ schema: "purser.agent-status-entry/v1", sha256: e.sha256, kind: e.kind, list: e.list, index: e.index }));
const indexOk = (i: number) => Number.isSafeInteger(i) && i >= 0 && i < STATUS_LIST_BITS;

/** The company signs where a credential's status sits. */
export function signStatusEntry(signer: CompositeSigner, e: { sha256: string; kind: "passport" | "delegation"; list: string; index: number }): SignedStatusEntry {
  if (!HEX64.safeParse(e.sha256).success || !indexOk(e.index) || !z.string().url().max(500).safeParse(e.list).success) throw new Error("a status entry names a credential's SHA-256, a list address and an index within it");
  return { sha256: e.sha256, kind: e.kind, list: e.list, index: e.index, signature: `u${b64u(canonicalJson(signer.sign("agentStatusEntry", statusStatement(e))))}` };
}

const SignedStatusEntryShape = z.object({ sha256: HEX64, kind: z.enum(["passport", "delegation"]), list: z.string().url().max(500), index: z.number().int().min(0).max(STATUS_LIST_BITS - 1), signature: z.string().regex(/^u[A-Za-z0-9_-]+$/).max(12_000) }).strict();

/** A signed status entry, checked against the company's published keys and that it is exactly this credential's (`expect`, required). */
export function verifyStatusEntry(entry: unknown, companyKeys: readonly { ed25519: string; ml_dsa_65: string }[], expect: { sha256: string; kind: "passport" | "delegation" }): { ok: true; entry: SignedStatusEntry } | Refusal {
  if (!companyKeys?.length) return no("no_company_trust", "no trusted company key given");
  // Required (money-path re-review, 20 Dec): without it a revoked sub-passport could present its root's live entry.
  if (!expect || !HEX64.safeParse(expect.sha256).success || (expect.kind !== "passport" && expect.kind !== "delegation")) return no("status_expect", "say which credential (its SHA-256 and kind) the status entry must be for");
  const e = SignedStatusEntryShape.safeParse(entry);
  if (!e.success) return no("status_malformed", `the status entry cannot be read: ${issues(e.error)}`);
  if (e.data.sha256 !== expect.sha256 || e.data.kind !== expect.kind) return no("status_other", "the status entry is another credential's");
  let sig: unknown;
  try { sig = JSON.parse(fromB64u(e.data.signature.slice(1))); } catch { return no("status_unsigned", "the status entry's signature cannot be read"); }
  const msg = statusStatement(e.data);
  for (const k of companyKeys) {
    let key_id: string;
    try { key_id = compositeKeyId(k); } catch { continue; }
    if (verifyComposite("agentStatusEntry", msg, { scheme: COMPOSITE_SCHEME, key_id, ed25519: k.ed25519, ml_dsa_65: k.ml_dsa_65 }, sig, k).ok) return { ok: true, entry: e.data };
  }
  return no("status_unsigned", "the status entry is not signed by the company: its list or index may have been changed");
}

/** A passport as a VC 2.0 credential (a view: the signed passport inside is what verifies). */
export function passportVc(p: Passport, o: { issuer: string; status: SignedStatusEntry }) {
  const pp = Passport.parse(p), b = pp.body, sha = passportSha256(b);
  if (!indexOk(o.status.index) || o.status.sha256 !== sha || o.status.kind !== "passport") throw new Error("the status entry is this passport's, at an index within the list");
  return {
    "@context": [VC_CONTEXT],
    id: `urn:purser:agent-passport:${sha}`,
    type: ["VerifiableCredential", "PurserAgentPassport"],
    issuer: { id: o.issuer, name: b.company.name },
    validFrom: b.mandate.valid_from,
    validUntil: b.mandate.valid_until,
    credentialSubject: { id: `urn:purser:agent-key:${b.agent.key.key_id}`, type: "PurserAgent", agentId: b.agent.id, name: b.agent.name, passport_sha256: sha, passport: b },
    credentialStatus: { id: `${o.status.list}#${o.status.index}`, type: "BitstringStatusListEntry", statusPurpose: "revocation", statusListIndex: String(o.status.index), statusListCredential: o.status.list, purserEntrySignature: o.status.signature },
    evidence: [{ type: ["PurserCfoPasskeyAssertion"], signs: "SHA-256(\"purser/agent-passport/v1\" || passport_sha256)", credentialId: b.cfo.credential_id, assertion: pp.cfo_signature }],
    proof: {
      type: "DataIntegrityProof", cryptosuite: PURSER_CRYPTOSUITE, proofPurpose: "assertionMethod", created: b.issued_at,
      verificationMethod: `${o.issuer}#${b.company.key.key_id}`,
      securedContent: "credentialSubject.passport only, canonical JSON (RFC 8785): Ed25519 over \"purser.agent-passport/v1\\n\" followed by it, ML-DSA-65 over it with context purser.agent-passport/v1",
      proofValue: `u${b64u(canonicalJson(pp.company_signature))}`,
    },
  };
}

const StatusEntryShape = z.object({ id: z.string().max(600), type: z.literal("BitstringStatusListEntry"), statusPurpose: z.literal("revocation"), statusListIndex: z.string().regex(/^(0|[1-9][0-9]{0,6})$/), statusListCredential: z.string().url().max(500), purserEntrySignature: z.string().regex(/^u[A-Za-z0-9_-]+$/).max(12_000) }).strict();
const ProofShape = z.object({
  type: z.literal("DataIntegrityProof"), cryptosuite: z.literal(PURSER_CRYPTOSUITE), proofPurpose: z.literal("assertionMethod"), created: ISO,
  verificationMethod: z.string().max(600), securedContent: z.string().max(400).optional(), proofValue: z.string().regex(/^u[A-Za-z0-9_-]+$/).max(12_000),
}).strict();
/** The standard proof's shape (eddsa-jcs-2022): checked by checkStandardProof, never by Purser's proof's checks. */
const StandardProofShape = z.object({
  type: z.literal("DataIntegrityProof"), cryptosuite: z.literal(EDDSA_JCS_2022), proofPurpose: z.literal("assertionMethod"), created: ISO,
  verificationMethod: z.string().max(600), "@context": z.array(z.string().max(200)).min(1).max(4).optional(), proofValue: z.string().regex(/^z[1-9A-HJ-NP-Za-km-z]{60,100}$/),
}).strict();
/** Purser's proof alone, or a proof set of Purser's proof then the standard one. */
const ProofSet = z.union([ProofShape, z.tuple([ProofShape, StandardProofShape])]);
const purserProof = (p: z.infer<typeof ProofSet>) => (Array.isArray(p) ? p[0] : p);

/** What each proof of a credential came to: Purser's (required), and the standard one (absent, or passed). */
export interface ProofResults { "purser-ed25519-mldsa65-2026": "passed"; "eddsa-jcs-2022": "passed" | "absent" }
export type StandardProofCheck = { result: "passed"; key_id: string } | { result: "absent" } | { result: "failed"; code: string; why: string };

/**
 * A credential's standard proof (eddsa-jcs-2022, the second of its proof set), checked against the company's published
 * keys: it must name <issuer>#<key id>-ed25519 for one of them, and verify over the whole credential with that key's
 * Ed25519 half. Absent when the credential carries Purser's proof alone. Never throws.
 */
export function checkStandardProof(vc: unknown, companyKeys: readonly { ed25519: string; ml_dsa_65: string }[]): StandardProofCheck {
  const fail = (code: string, why: string): StandardProofCheck => ({ result: "failed", code, why });
  if (!vc || typeof vc !== "object" || Array.isArray(vc)) return fail("standard_malformed", "not a credential");
  const all = (vc as Json).proof;
  if (!Array.isArray(all)) return { result: "absent" };
  if (all.length !== 2) return fail("standard_malformed", "a proof set here is Purser's proof, then one eddsa-jcs-2022 proof");
  const p = StandardProofShape.safeParse(all[1]);
  if (!p.success) return fail("standard_malformed", `the eddsa-jcs-2022 proof cannot be read: ${issues(p.error)}`);
  const issuer = (vc as { issuer?: { id?: unknown } }).issuer?.id;
  if (typeof issuer !== "string") return fail("standard_malformed", "the credential names no issuer");
  for (const k of companyKeys ?? []) {
    let id: string;
    try { id = compositeKeyId(k); } catch { continue; }
    if (p.data.verificationMethod !== ed25519Method(issuer, id)) continue;
    return verifyEddsaJcsProof(vc, all[1], new Uint8Array(Buffer.from(k.ed25519, "base64url")))
      ? { result: "passed", key_id: id }
      : fail("standard_bad_signature", "it does not verify over the credential: a field was changed after the company signed it, or the proof is another document's");
  }
  return fail("standard_not_trusted", "it names a key the company did not publish, or another issuer's");
}

/**
 * The credential with the company's standard proof added after Purser's (a proof set): eddsa-jcs-2022 over the whole
 * credential without its proofs, by the Ed25519 half of the company's composite key, naming <issuer>#<key id>-ed25519.
 */
export function withStandardProof<T extends { "@context": string[]; issuer: { id: string }; proof: object }>(vc: T, company: CompositeSigner, at: Date): Omit<T, "proof"> & { proof: [T["proof"], Json] } {
  const { proof, ...doc } = vc;
  if (Array.isArray(proof)) throw new Error("the credential carries a proof set already");
  const std = eddsaJcsProof(doc as Json, { verificationMethod: ed25519Method(vc.issuer.id, company.key_id), created: at.toISOString(), proofPurpose: "assertionMethod" }, (h) => company.signDataIntegrity(h));
  return { ...doc, proof: [proof, std] };
}

/** Purser's proof and the standard one, as a verifier reports them; a refusal when the standard proof is there and fails. */
function proofsOf(vc: unknown, companyKeys: readonly { ed25519: string; ml_dsa_65: string }[]): { ok: true; proofs: ProofResults } | Refusal {
  const s = checkStandardProof(vc, companyKeys);
  if (s.result === "failed") return no(s.code, `the eddsa-jcs-2022 proof: ${s.why}`);
  return { ok: true, proofs: { [PURSER_CRYPTOSUITE]: "passed", [EDDSA_JCS_2022]: s.result } as ProofResults };
}
const PassportVcShape = z.object({
  "@context": z.array(z.string().max(200)).min(1).max(4),
  id: z.string().max(200),
  type: z.array(z.string().max(60)).min(2).max(4),
  issuer: z.object({ id: z.string().url().max(500), name: z.string().max(200) }).strict(),
  validFrom: ISO, validUntil: ISO,
  credentialSubject: z.object({ id: z.string().max(200), type: z.literal("PurserAgent"), agentId: z.string().max(64), name: z.string().max(120), passport_sha256: HEX64, passport: z.unknown() }).strict(),
  credentialStatus: StatusEntryShape,
  evidence: z.array(z.object({ type: z.array(z.string().max(60)).min(1).max(2), signs: z.string().max(200), credentialId: z.string().max(1400), assertion: z.unknown() }).strict()).length(1),
  proof: ProofSet,
}).strict();

/** Whether a value looks like a VC at all (it names the VC 2.0 context): the verifier page tells a VC from a passport. */
export const looksLikeVc = (x: unknown): boolean => !!x && typeof x === "object" && Array.isArray((x as Record<string, unknown>)["@context"]);

/**
 * The passport inside a VC, or a refusal: the VC must read, its proof must be Purser's suite, and every copied field
 * (id, validity, subject, issuer name, key id, the assertion's passkey) must match the signed body, so nothing outside
 * the proof can say more than the passport does.
 */
export function passportFromVc(vc: unknown): { ok: true; passport: Passport; sha256: string; issuer: string; status: SignedStatusEntry } | Refusal {
  if (vc && typeof vc === "object" && !("credentialStatus" in vc)) return no("no_status", "the credential carries no status entry: its revocation cannot be checked");
  const v = PassportVcShape.safeParse(vc);
  if (!v.success) return no("vc_malformed", `the credential cannot be read: ${issues(v.error)}`);
  const d = v.data, proof = purserProof(d.proof);
  let sig: unknown;
  try { sig = JSON.parse(fromB64u(proof.proofValue.slice(1))); } catch { return no("vc_malformed", "the proof value cannot be read"); }
  const s = SIG.safeParse(sig);
  if (!s.success) return no("vc_malformed", "the proof value is not a composite signature");
  const p = Passport.safeParse({ body: d.credentialSubject.passport, company_signature: s.data, cfo_signature: d.evidence[0]!.assertion });
  if (!p.success) return no("malformed", `the passport inside cannot be read: ${issues(p.error)}`);
  const b = p.data.body, sha = passportSha256(b);
  const same = d["@context"][0] === VC_CONTEXT && d.type.includes("VerifiableCredential") && d.type.includes("PurserAgentPassport")
    && d.id === `urn:purser:agent-passport:${sha}` && d.credentialSubject.passport_sha256 === sha && d.credentialSubject.agentId === b.agent.id && d.credentialSubject.name === b.agent.name
    && d.credentialSubject.id === `urn:purser:agent-key:${b.agent.key.key_id}` && d.validFrom === b.mandate.valid_from && d.validUntil === b.mandate.valid_until && d.issuer.name === b.company.name
    && proof.verificationMethod === `${d.issuer.id}#${b.company.key.key_id}` && d.evidence[0]!.credentialId === b.cfo.credential_id;
  if (!same) return no("vc_mismatch", "a field of the credential does not match the signed passport inside it");
  const st = d.credentialStatus;
  if (st.id !== `${st.statusListCredential}#${st.statusListIndex}`) return no("vc_mismatch", "the status entry's id does not match its list and index");
  const idx = Number(st.statusListIndex);
  if (!indexOk(idx)) return no("vc_malformed", "the status index is outside the list");
  return { ok: true, passport: p.data, sha256: sha, issuer: d.issuer.id, status: { sha256: sha, kind: "passport", list: st.statusListCredential, index: idx, signature: st.purserEntrySignature } };
}

/**
 * A passport VC, checked as its passport is (verifyPassport against the verifier's trust), and its status entry: the
 * company must have signed that this passport's status sits at exactly this list and index (status_unsigned otherwise).
 * Its standard proof, when it carries one, must verify with one of the company's keys (standard_*): `proofs` says which
 * proofs passed.
 */
export function verifyPassportVc(vc: unknown, o: PassportCheck): ({ ok: true; sha256: string; body: Passport["body"]; issuer: string; status: SignedStatusEntry; proofs: ProofResults }) | Refusal {
  const x = passportFromVc(vc);
  if (!x.ok) return x;
  const v = verifyPassport(x.passport, o);
  if (!v.ok) return v;
  const st = verifyStatusEntry(x.status, o.trust.companyKeys, { sha256: v.sha256, kind: "passport" });
  if (!st.ok) return st;
  const pr = proofsOf(vc, o.trust.companyKeys);
  return pr.ok ? { ...v, issuer: x.issuer, status: st.entry, proofs: pr.proofs } : pr;
}

/** A sub-passport's credential subject and issuer id: the agent key it names, as a passport VC names its agent's. */
const agentKeyUrn = (keyId: string) => `urn:purser:agent-key:${keyId}`;

/**
 * A sub-passport as a VC 2.0 credential (a view: the signed sub-passport inside is what verifies). `above` is every link
 * between the CFO's passport and this one, in order (none for a first link); `status` the company's signed entry for
 * this sub-passport (kind delegation); `issuer` the company that registered it (its DID and name).
 */
export function subPassportVc(link: SubPassport, o: { above: readonly SubPassport[]; status: SignedStatusEntry; issuer: { id: string; name: string } }) {
  const l = SubPassport.parse(link), b = l.body, sha = subPassportSha256(b);
  const above = o.above.map((x) => SubPassport.parse(x));
  if (above.length !== b.depth - 1) throw new Error("the links above a sub-passport are every link between the CFO's passport and it");
  if (!indexOk(o.status.index) || o.status.sha256 !== sha || o.status.kind !== "delegation") throw new Error("the status entry is this sub-passport's, at an index within the list");
  const parent = agentKeyUrn(b.issuer.key_id);
  if (!z.string().url().max(500).safeParse(o.issuer.id).success || !o.issuer.name || o.issuer.name.length > 200) throw new Error("the issuer is the company: its DID and name");
  return {
    "@context": [VC_CONTEXT],
    id: `urn:purser:agent-sub-passport:${sha}`,
    type: ["VerifiableCredential", "PurserAgentSubPassport"],
    issuer: { id: o.issuer.id, name: o.issuer.name },
    validFrom: b.mandate.valid_from,
    validUntil: b.mandate.valid_until,
    credentialSubject: { id: agentKeyUrn(b.agent.key.key_id), type: "PurserSubAgent", agentId: b.agent.id, name: b.agent.name, sub_passport_sha256: sha, root_passport_sha256: b.root_sha256, depth: b.depth, delegatedBy: { id: parent, agentId: b.issuer.agent_id }, subPassport: b },
    credentialStatus: { id: `${o.status.list}#${o.status.index}`, type: "BitstringStatusListEntry", statusPurpose: "revocation", statusListIndex: String(o.status.index), statusListCredential: o.status.list, purserEntrySignature: o.status.signature },
    evidence: [{ type: ["PurserDelegationChain"], root_passport_sha256: b.root_sha256, above }],
    proof: {
      type: "DataIntegrityProof", cryptosuite: PURSER_CRYPTOSUITE, proofPurpose: "assertionMethod", created: b.issued_at,
      verificationMethod: `${parent}#${b.issuer.key_id}`,
      securedContent: "credentialSubject.subPassport only, canonical JSON (RFC 8785), signed by the parent agent's key: Ed25519 over \"purser.agent-delegation/v1\\n\" followed by it, ML-DSA-65 over it with context purser.agent-delegation/v1",
      proofValue: `u${b64u(canonicalJson(l.parent_signature))}`,
    },
  };
}

const SubPassportVcShape = z.object({
  "@context": z.array(z.string().max(200)).min(1).max(4),
  id: z.string().max(200),
  type: z.array(z.string().max(60)).min(2).max(4),
  issuer: z.object({ id: z.string().url().max(500), name: z.string().max(200) }).strict(),
  validFrom: ISO, validUntil: ISO,
  credentialSubject: z.object({ id: z.string().max(200), type: z.literal("PurserSubAgent"), agentId: z.string().max(64), name: z.string().max(120), sub_passport_sha256: HEX64, root_passport_sha256: HEX64, depth: z.number().int().min(1).max(MAX_DELEGATION_DEPTH),
    delegatedBy: z.object({ id: z.string().max(200), agentId: z.string().max(64) }).strict(), subPassport: z.unknown() }).strict(),
  credentialStatus: StatusEntryShape,
  evidence: z.array(z.object({ type: z.array(z.literal("PurserDelegationChain")).length(1), root_passport_sha256: HEX64, above: z.array(z.unknown()).max(MAX_DELEGATION_DEPTH - 1) }).strict()).length(1),
  proof: ProofSet,
}).strict();

/** Whether a value names itself a sub-passport VC (the verifier tells it from a passport's). */
export const looksLikeSubPassportVc = (x: unknown): boolean => looksLikeVc(x) && Array.isArray((x as Record<string, unknown>).type) && ((x as Record<string, unknown>).type as unknown[]).includes("PurserAgentSubPassport");

/**
 * The sub-passport inside a VC, the links above it and its status entry, or a refusal: the VC must read, its proof must
 * be Purser's suite, and every copied field (id, validity, subject, issuer, root, depth, the links' count) must match the
 * signed body. A credential without a status entry is refused (no_status).
 */
export function subPassportFromVc(vc: unknown): { ok: true; subPassport: SubPassport; sha256: string; above: SubPassport[]; status: SignedStatusEntry; issuer: { id: string; name: string } } | Refusal {
  if (vc && typeof vc === "object" && !("credentialStatus" in vc)) return no("no_status", "the credential carries no status entry: its revocation cannot be checked");
  const v = SubPassportVcShape.safeParse(vc);
  if (!v.success) return no("vc_malformed", `the credential cannot be read: ${issues(v.error)}`);
  const d = v.data, proof = purserProof(d.proof);
  let sig: unknown;
  try { sig = JSON.parse(fromB64u(proof.proofValue.slice(1))); } catch { return no("vc_malformed", "the proof value cannot be read"); }
  const s = SIG.safeParse(sig);
  if (!s.success) return no("vc_malformed", "the proof value is not a composite signature");
  const p = SubPassport.safeParse({ body: d.credentialSubject.subPassport, parent_signature: s.data });
  if (!p.success) return no("malformed", `the sub-passport inside cannot be read: ${issues(p.error)}`);
  const above = z.array(SubPassport).safeParse(d.evidence[0]!.above);
  if (!above.success) return no("malformed", `a link above the sub-passport cannot be read: ${issues(above.error)}`);
  const b = p.data.body, sha = subPassportSha256(b), parent = agentKeyUrn(b.issuer.key_id);
  const same = d["@context"][0] === VC_CONTEXT && d.type.includes("VerifiableCredential") && d.type.includes("PurserAgentSubPassport")
    && d.id === `urn:purser:agent-sub-passport:${sha}` && d.credentialSubject.sub_passport_sha256 === sha && d.credentialSubject.agentId === b.agent.id && d.credentialSubject.name === b.agent.name
    && d.credentialSubject.id === agentKeyUrn(b.agent.key.key_id) && d.credentialSubject.root_passport_sha256 === b.root_sha256 && d.credentialSubject.depth === b.depth
    && d.validFrom === b.mandate.valid_from && d.validUntil === b.mandate.valid_until && d.credentialSubject.delegatedBy.id === parent && d.credentialSubject.delegatedBy.agentId === b.issuer.agent_id
    && proof.verificationMethod === `${parent}#${b.issuer.key_id}` && d.evidence[0]!.root_passport_sha256 === b.root_sha256 && above.data.length === b.depth - 1;
  if (!same) return no("vc_mismatch", "a field of the credential does not match the signed sub-passport inside it");
  const st = d.credentialStatus;
  if (st.id !== `${st.statusListCredential}#${st.statusListIndex}`) return no("vc_mismatch", "the status entry's id does not match its list and index");
  const idx = Number(st.statusListIndex);
  if (!indexOk(idx)) return no("vc_malformed", "the status index is outside the list");
  return { ok: true, subPassport: p.data, sha256: sha, above: above.data, status: { sha256: sha, kind: "delegation", list: st.statusListCredential, index: idx, signature: st.purserEntrySignature }, issuer: d.issuer };
}

/**
 * A sub-passport VC, checked as its chain is: the CFO's passport (given by the verifier, from a source it trusts, and
 * verified against the company's published keys) must be the one the sub-passport names; every link, the ones above
 * and this one, is checked by verifyChain (signer, attenuation, window, and status where the verifier gives it); and the
 * status entry must be the company's own statement for exactly this sub-passport (kind delegation): never its root's
 * or another link's (status_other), never unsigned (status_unsigned).
 */
export function verifySubPassportVc(vc: unknown, passport: unknown, o: PassportCheck & ChainCheck): ({ ok: true; sha256: string; root_sha256: string; chain: VerifiedChain; status: SignedStatusEntry; proofs: ProofResults }) | Refusal {
  const x = subPassportFromVc(vc);
  if (!x.ok) return x;
  const v = verifyPassport(passport, o);
  if (!v.ok) return v;
  if (v.sha256 !== x.subPassport.body.root_sha256) return no("other_root", "the sub-passport is cut from another passport than the one given");
  // The issuer is the company whose CFO signed the passport above: its name as that passport names it.
  if (x.issuer.name !== v.body.company.name) return no("vc_mismatch", "the credential's issuer is not the company of the passport above it");
  const ch = verifyChain({ sha256: v.sha256, body: v.body }, [...x.above, x.subPassport], o);
  if (!ch.ok) return ch;
  const st = verifyStatusEntry(x.status, o.trust.companyKeys, { sha256: x.sha256, kind: "delegation" });
  if (!st.ok) return st;
  const pr = proofsOf(vc, o.trust.companyKeys);
  return pr.ok ? { ok: true, sha256: x.sha256, root_sha256: v.sha256, chain: ch, status: st.entry, proofs: pr.proofs } : pr;
}

async function pipe(bytes: Uint8Array, t: CompressionStream | DecompressionStream, max: number): Promise<Uint8Array | null> {
  const reader = new Blob([Uint8Array.from(bytes)]).stream().pipeThrough(t).getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel().catch(() => undefined); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** The list's bits (index 0 is the first byte's most significant bit), GZIP, as base64url multibase. */
export async function encodeStatusList(revoked: Iterable<number>, bits = STATUS_LIST_BITS): Promise<string> {
  if (!Number.isSafeInteger(bits) || bits < STATUS_LIST_BITS || bits % 8 !== 0) throw new Error("a status list is at least 131,072 bits, whole bytes");
  const bytes = new Uint8Array(bits / 8);
  for (const i of revoked) {
    if (!Number.isSafeInteger(i) || i < 0 || i >= bits) throw new Error("a status index is within the list");
    bytes[i >> 3]! |= 0x80 >> (i & 7);
  }
  const gz = await pipe(bytes, new CompressionStream("gzip"), bits);
  return `u${Buffer.from(gz!).toString("base64url")}`;
}

/** The list's bits from its encoded form, or null (not base64url multibase, not GZIP, or larger than eight times the minimum). */
export async function decodeStatusList(encoded: string): Promise<Uint8Array | null> {
  if (typeof encoded !== "string" || !/^u[A-Za-z0-9_-]+$/.test(encoded) || encoded.length > 400_000) return null;
  try { return await pipe(new Uint8Array(Buffer.from(encoded.slice(1), "base64url")), new DecompressionStream("gzip"), STATUS_LIST_BITS); } catch { return null; }
}
export const bitAt = (bytes: Uint8Array, i: number): 0 | 1 => (((bytes[i >> 3] ?? 0) >> (7 - (i & 7))) & 1) as 0 | 1;

/** The company's signed BitstringStatusListCredential: which status indexes are revoked, now. */
export async function statusListCredential(o: { url: string; issuer: string; issuerName: string; revoked: Iterable<number>; now: Date; signer: CompositeSigner }) {
  const from = o.now.toISOString(), until = new Date(o.now.getTime() + STATUS_LIST_TTL_MS).toISOString();
  const unsigned = {
    "@context": [VC_CONTEXT], id: o.url, type: ["VerifiableCredential", "BitstringStatusListCredential"],
    issuer: { id: o.issuer, name: o.issuerName }, validFrom: from, validUntil: until,
    credentialSubject: { id: `${o.url}#list`, type: "BitstringStatusList", statusPurpose: "revocation", encodedList: await encodeStatusList(o.revoked) },
  };
  const sig = o.signer.sign("agentStatusList", enc.encode(canonicalJson(unsigned)));
  return { ...unsigned, proof: { type: "DataIntegrityProof", cryptosuite: PURSER_CRYPTOSUITE, proofPurpose: "assertionMethod", created: from, verificationMethod: `${o.issuer}#${o.signer.key_id}`,
    securedContent: "the credential without its proof, canonical JSON (RFC 8785), context purser.agent-status-list/v1", proofValue: `u${b64u(canonicalJson(sig))}` } };
}

const StatusListShape = z.object({
  "@context": z.array(z.string().max(200)).min(1).max(4), id: z.string().url().max(500), type: z.array(z.string().max(60)).min(2).max(4),
  issuer: z.object({ id: z.string().url().max(500), name: z.string().max(200) }).strict(), validFrom: ISO, validUntil: ISO,
  credentialSubject: z.object({ id: z.string().max(600), type: z.literal("BitstringStatusList"), statusPurpose: z.literal("revocation"), encodedList: z.string().max(400_000) }).strict(),
  proof: ProofSet,
}).strict();

/** A company's status list, checked against its published keys and the clock (and its standard proof, when it carries one): its bits, or a refusal. */
export async function verifyStatusList(vc: unknown, companyKeys: readonly { ed25519: string; ml_dsa_65: string }[], now: Date): Promise<{ ok: true; url: string; bits: Uint8Array; proofs: ProofResults } | Refusal> {
  if (!companyKeys?.length) return no("no_company_trust", "no trusted company key given");
  const t = now instanceof Date ? now.getTime() : NaN;
  if (!Number.isFinite(t)) return no("clock", "the verifier's clock is not a time");
  const v = StatusListShape.safeParse(vc);
  if (!v.success) return no("malformed", `the status list cannot be read: ${issues(v.error)}`);
  const { proof: proofs, ...unsigned } = v.data;
  const proof = purserProof(proofs);
  if (unsigned["@context"][0] !== VC_CONTEXT || !unsigned.type.includes("BitstringStatusListCredential")) return no("malformed", "not a Bitstring Status List credential");
  const keyId = proof.verificationMethod.slice(proof.verificationMethod.lastIndexOf("#") + 1);
  const trusted = companyKeys.find((k) => { try { return compositeKeyId(k) === keyId; } catch { return false; } });
  if (!trusted || proof.verificationMethod !== `${unsigned.issuer.id}#${keyId}`) return no("company_not_trusted", "the list is signed by a key the company did not publish");
  let sig: unknown;
  try { sig = JSON.parse(fromB64u(proof.proofValue.slice(1))); } catch { return no("malformed", "the proof value cannot be read"); }
  const c = verifyComposite("agentStatusList", enc.encode(canonicalJson(unsigned)), { scheme: COMPOSITE_SCHEME, key_id: keyId, ed25519: trusted.ed25519, ml_dsa_65: trusted.ml_dsa_65 }, sig, trusted);
  if (!c.ok) return no(`list_${c.code}`, `the company's signature on the list: ${c.why}`);
  if (t < Date.parse(unsigned.validFrom) - 60_000 || t >= Date.parse(unsigned.validUntil)) return no("list_stale", "the status list is outside its validity: fetch it again");
  const pr = proofsOf(vc, companyKeys);
  if (!pr.ok) return pr;
  const bits = await decodeStatusList(unsigned.credentialSubject.encodedList);
  if (!bits || bits.length * 8 < STATUS_LIST_BITS) return no("malformed", "the list's bits cannot be read");
  return { ok: true, url: unsigned.id, bits, proofs: pr.proofs };
}

/**
 * Whether a credential's status entry is revoked in a company's list: the entry must be one the company signed (its
 * list and index cannot be moved by the holder), and the list itself is checked first. Revoked, not revoked, or a
 * refusal. `expect` is required: the SHA-256 and kind of the credential being checked (a passport's from
 * verifyPassportVc, a sub-passport's from its own hash), so no credential can borrow another's entry.
 */
export async function revokedInList(list: unknown, companyKeys: readonly { ed25519: string; ml_dsa_65: string }[], entry: unknown, now: Date, expect: { sha256: string; kind: "passport" | "delegation" }): Promise<{ ok: true; revoked: boolean } | Refusal> {
  const e = verifyStatusEntry(entry, companyKeys, expect);
  if (!e.ok) return e;
  const l = await verifyStatusList(list, companyKeys, now);
  if (!l.ok) return l;
  if (l.url !== e.entry.list) return no("other_list", "this is not the list the credential names");
  if (e.entry.index >= l.bits.length * 8) return no("malformed", "the status index is outside the list");
  return { ok: true, revoked: bitAt(l.bits, e.entry.index) === 1 };
}
