// Purser's signature on a /try proof bundle (4 Dec; docs/security/post-quantum.md). Before it, a bundle carried no
// signature of ours: its signature is the CFO's passkey (ES256) over the terms, and the engine's decision and ledger
// entries beside it were checked only against their own hashes. The engine now countersigns the whole file with the
// company's audit checkpoint key pair, Ed25519 and ML-DSA-65 (FIPS 204), both required:
//
//   message   PROOF_SIGNATURE_V ("purser.proof-bundle/v2"), a line break, and SHA-256 (hex) of the bundle's canonical
//             JSON (RFC 8785) with purser_signature in it minus sig and pq_sig: so the scheme and both public keys are
//             signed, and stripping the ML-DSA-65 half breaks the Ed25519 one.
//   Ed25519   over the message's UTF-8 bytes (the prefix keeps it apart from what the same key signs as a checkpoint or
//             an intent: those are JSON objects).
//   ML-DSA-65 over the same bytes, FIPS 204 context "purser.proof-bundle/v2" (PQ_CONTEXT.proofBundle), deterministic;
//             since 4 Dec ML-DSA-87 instead (sig_scheme "ed25519+ml-dsa-87") when the company's chain is ML-DSA-87
//             (src/audit/checkpointer.ts signerForChain): the suite is in the signed header, so it cannot be relabelled.
//   the keys  the company's: in Purser Cloud derived per company from the Worker secret (cloud/src/engine/checkpoints.ts),
//             listed at GET /v1/audit/checkpoint-keys and in GET /v1/engine; one company's key never signs another's file.
//
// The plain-JavaScript checks (PROOF_VERIFY_JS in ./bundle.ts, /verify and npm run verify-bundle) verify Ed25519 with
// WebCrypto; ML-DSA-65 only with pqProofVerify below, which npm run verify-bundle hands in. This module imports the
// ML-DSA-65 code lazily (src/audit/pq.ts); the /verify page's code never imports it (test/verify-receipt-deps.test.ts).

import { sign as edSign, type KeyObject } from "node:crypto";
import { HYBRID_SCHEMES, levelOf, levelOfScheme, pqSign, pqVerify, type PqSigner } from "../audit/pq.js";
import { sha256Hex } from "../lib/terms.js";
import { PROOF_SIGNATURE_V, type ProofBundle, type ProofSignature } from "./bundle.js";

/** RFC 8785 as the plain-JavaScript checks compute it (pvJcs): whole numbers only, undefined left out. */
export function proofCanonical(v: unknown): string {
  if (v === null || typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isInteger(v)) throw new Error(`a number that is not whole: ${v}`);
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(proofCanonical).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${proofCanonical(o[k])}`).join(",")}}`;
  }
  throw new Error("a value JSON does not have");
}

/** What both keys sign: the context, a line break, SHA-256 of the canonical file with the signature's header in it. */
export function proofSigningMessage(bundle: ProofBundle, header: Omit<ProofSignature, "sig" | "pq_sig">): string {
  const { purser_signature: _old, ...rest } = bundle;
  return `${PROOF_SIGNATURE_V}\n${sha256Hex(proofCanonical({ ...rest, purser_signature: header }))}`;
}

/** The signer of a bundle: the company's checkpoint key pair (checkpointer.ts CheckpointSigner). */
export interface ProofSigner { key: KeyObject; publicKey: string; keyId: string; pq?: PqSigner }

/**
 * The bundle with Purser's signature, or as it was when the signer has no ML-DSA-65 half (never an Ed25519-only
 * countersignature: a reader could not tell it from a stripped one) or the file has no canonical form.
 */
export function signProofBundle(bundle: ProofBundle, s: ProofSigner): ProofBundle {
  if (!s.pq) return bundle;
  // Through JSON first: what the reader gets is the JSON text, so undefined fields are gone, as they will be there.
  const plain = JSON.parse(JSON.stringify(bundle)) as ProofBundle;
  const header = { v: PROOF_SIGNATURE_V, sig_scheme: HYBRID_SCHEMES[levelOf(s.pq)], key_id: s.keyId, public_key: s.publicKey, pq_key_id: s.pq.keyId, pq_public_key: s.pq.publicKey } as const;
  let msg: string;
  try { msg = proofSigningMessage(plain, header); } catch { return bundle; }
  return { ...plain, purser_signature: { ...header, sig: edSign(null, Buffer.from(msg, "utf8"), s.key).toString("base64url"), pq_sig: pqSign("proofBundle", msg, s.pq) } };
}

/**
 * The ML-DSA half for the plain-JavaScript checks (ProofVerifyOptions.pqVerify), at the level of the signature's suite
 * (ML-DSA-65 when none is named, as before 4 Dec): "unavailable" without the library; an unknown suite is false.
 */
export function pqProofVerify(context: string, message: string, signature: string, publicKey: string, sigScheme = "ed25519+ml-dsa-65"): boolean | "unavailable" {
  const level = levelOfScheme(sigScheme);
  if (context !== PROOF_SIGNATURE_V || level === null) return false;
  return pqVerify("proofBundle", message, signature, publicKey, level);
}
