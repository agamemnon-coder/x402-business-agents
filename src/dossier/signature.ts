// The company's signature over a whole payment dossier (src/dossier/dossier.ts): what ties the paper to the company. A
// dossier's audit rows are a few of the ledger's rows, so nobody can follow them to the head a checkpoint signed, and a
// genuine checkpoint can be copied beside invented rows (found 24 Dec 2026). So the dossier itself is signed when it is
// made, with the company's audit checkpoint key: Ed25519, and ML-DSA beside it when that key has its ML-DSA half
// (src/audit/pq.ts), at the level of the company's own checkpoints.
//
// What is signed: the dossier's canonical JSON (RFC 8785) as a reader gets it, with who signs and how inside it and only
// the signature bytes left out. Ed25519 signs "purser.payment-dossier/v1" || 0x00 || that JSON, ML-DSA signs the JSON
// under the same string as its FIPS 204 context. A checkpoint and an intent are signed over raw JSON, which starts with
// "{", and under their own contexts: neither ever verifies as a dossier, and a dossier never as one of them.
//
// Not signed, and said so in the dossier: when no key is set, when the key cannot be used, and when the ledger does not
// match its latest signed checkpoint (a rewritten ledger must not get the company's signature on its paper).

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { createPublicKey, sign as edSign, verify as edVerify } from "node:crypto";
import { keyIdOf, schemeOf, schemeRank, type Checkpoint } from "../audit/checkpoint.js";
import { checkpointHealth, checkpointSigner, checkpointStore, signerForChain, type CheckpointSigner } from "../audit/checkpointer.js";
import { ED25519_ONLY, HYBRID_SCHEMES, isMlDsaPublicKey, levelOf, levelOfScheme, PQ_CONTEXT, PQ_LIBRARY, pqKeyIdOf, pqSign, pqVerify, type SigScheme } from "../audit/pq.js";
import { cryptoRefusal } from "../config/cryptoAgility.js";
import type { DB } from "../db/open.js";

export type CompanySignature =
  | { signed: true; key_id: string; public_key: string; sig_scheme: SigScheme; pq_public_key?: string; sig: string; pq_sig?: string }
  | { signed: false; reason: string };

/** The key a dossier made now is signed with, or why there is none, in words an outsider may read (no setting's name or path). */
export type DossierSigner = { signer: CheckpointSigner } | { reason: string };

const NO_KEY = "no audit checkpoint key is set for this ledger, so nothing in this dossier shows that it is the company's";
const BAD_KEY = "the company's audit checkpoint key cannot be used now, so nothing in this dossier shows that it is the company's";
const BAD_LEDGER = "the ledger does not match its latest signed audit checkpoint; a person must check it first (npm run verify-audit)";

/** Who signs a dossier of this ledger, asked before it is read: a ledger that fails its own checkpoint check gets no signature. */
export function dossierSigner(db: DB): DossierSigner {
  try {
    const health = checkpointHealth(db);
    const configured = health.state === "ok" ? checkpointSigner(db) : null;
    if (configured) return { signer: signerForChain(configured, checkpointStore(db).read()) };
    return { reason: health.state === "mismatch" ? BAD_LEDGER : health.state === "broken" ? BAD_KEY : NO_KEY };
  } catch { return { reason: BAD_KEY }; }
}

/** What Ed25519 signs: the dossier's own label, a 0x00 byte, then its canonical JSON. */
const edMessage = (text: string): Buffer => Buffer.concat([Buffer.from(PQ_CONTEXT.paymentDossier, "utf8"), Buffer.from([0]), Buffer.from(text, "utf8")]);

/** The canonical JSON that is signed: the whole dossier, its company_signature without the signature bytes. */
function signedText(dossier: object, by: Record<string, unknown>): string {
  const { sig: _sig, pq_sig: _pq, ...who } = by;
  return jcs({ ...dossier, company_signature: who } as unknown as Json);
}

/** The dossier with the company's signature over all of it, or with the reason it has none. */
export function signDossier<T extends object>(dossier: T, by: DossierSigner): T & { company_signature: CompanySignature } {
  if (!("signer" in by)) return { ...dossier, company_signature: { signed: false, reason: by.reason } };
  const s = by.signer;
  // As a reader gets it: what JSON leaves out is not there to be signed.
  const plain = JSON.parse(JSON.stringify(dossier)) as T;
  const who = { signed: true as const, key_id: s.keyId, public_key: s.publicKey, sig_scheme: s.pq ? HYBRID_SCHEMES[levelOf(s.pq)] : ED25519_ONLY, ...(s.pq ? { pq_public_key: s.pq.publicKey } : {}) };
  const text = signedText(plain, who);
  return { ...plain, company_signature: { ...who, sig: edSign(null, edMessage(text), s.key).toString("base64url"), ...(s.pq ? { pq_sig: pqSign("paymentDossier", text, s.pq) } : {}) } };
}

/**
 * Whether a dossier's company signature verifies, from the dossier's own text: "none" (it has none), "bad" (it does not
 * verify), "unchecked" (its Ed25519 half verifies, its ML-DSA half could not be checked here) or "good", both with the
 * keys it names. Whose keys they are is the reader's to say (a pinned key, src/dossier/verify.ts). `checkpoint`: the dossier's own; a dossier signed
 * with a weaker suite than its checkpoint is refused. Never throws.
 */
export function checkCompanySignature(dossier: object, checkpoint: Checkpoint | null): { state: "none"; detail: string } | { state: "bad"; detail: string } | { state: "good" | "unchecked"; detail: string; publicKey: string; pqPublicKey: string | null; keyId: string } {
  const c = (dossier as { company_signature?: unknown }).company_signature as Record<string, unknown> | null | undefined;
  if (c === undefined || c === null) return { state: "none", detail: "the company did not sign this dossier (made before dossiers were signed, or the signature was taken out)" };
  const bad = (detail: string) => ({ state: "bad" as const, detail });
  if (typeof c !== "object" || Array.isArray(c)) return bad("company_signature is not a signature");
  if (c.signed === false) return { state: "none", detail: "the dossier says the company did not sign it" };
  const { key_id: keyId, public_key: publicKey, sig_scheme: scheme, sig, pq_public_key: pqKey, pq_sig: pqSig } = c;
  if (c.signed !== true || typeof publicKey !== "string" || typeof keyId !== "string" || typeof sig !== "string") return bad("company_signature is not a signature (a field is missing or of the wrong type)");
  const level = levelOfScheme(scheme);
  if (level === null && (scheme !== ED25519_ONLY || pqKey !== undefined || pqSig !== undefined)) return bad("the company signature's sig_scheme is not one this check knows, or does not go with its keys");
  if (level !== null && (!isMlDsaPublicKey(pqKey, level) || typeof pqSig !== "string")) return bad(`the company signature says ${String(scheme)}, but its ML-DSA-${level} half is missing or not of that size`);
  const off = cryptoRefusal("record-suite", scheme as SigScheme);
  if (off) return bad(`the company signature is made with ${String(scheme)}: ${off}`);
  try {
    if (keyIdOf(publicKey) !== keyId) return bad("the company signature's key_id is not the id of its public key");
    const text = signedText(dossier, c);
    if (!edVerify(null, edMessage(text), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: publicKey }, format: "jwk" }), Buffer.from(sig, "base64url"))) return bad(`the company signature does not verify with key ${keyId}: the dossier or its signature was changed`);
    if (checkpoint && schemeRank(scheme as SigScheme) < schemeRank(schemeOf(checkpoint))) return bad("the dossier is signed with a weaker suite than its own checkpoint");
    if (level === null) return { state: "good", detail: `Ed25519 key ${keyId} signed this whole dossier`, publicKey, pqPublicKey: null, keyId };
    const pq = pqVerify("paymentDossier", text, pqSig as string, pqKey as string, level);
    if (pq === "unavailable") return { state: "unchecked", detail: `the company signature's Ed25519 half verifies, but its ML-DSA-${level} half was NOT checked: ${PQ_LIBRARY} is not installed here`, publicKey, pqPublicKey: pqKey as string, keyId };
    if (!pq) return bad(`the company signature's ML-DSA-${level} half does not verify: the dossier or its signature was changed`);
    return { state: "good", detail: `key ${keyId} signed this whole dossier (Ed25519, and ML-DSA-${level} key ${pqKeyIdOf(pqKey as string)})`, publicKey, pqPublicKey: pqKey as string, keyId };
  } catch (e) { return bad(`the company signature cannot be checked: ${(e as Error).message}`); }
}
