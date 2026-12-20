// A company's did:web identifier and DID document (20 Dec 2026; docs/security/agent-passport.md, "Standard proofs and
// the company's DID"): the issuer of its agents' Verifiable Credentials, which an off-the-shelf verifier resolves to the
// company's Ed25519 key and checks the credential's eddsa-jcs-2022 proof with (src/crypto/dataIntegrity.ts).
//
//   did:web:<host>:companies:<slug>   resolves (did:web's path rule: each ":" after the host a "/", then /did.json) to
//   https://<host>/companies/<slug>/did.json, which Purser Cloud serves (cloud/src/agentPassRoutes.ts): public, no
//   sign-in, the company found by its slug, public keys only. A port in the host is written %3A, as did:web says.
//
// The document lists, for each of the company's agent keys (the current one, and during a rotation the previous one):
//   <did>#<key id>-ed25519     the Ed25519 half, a Multikey, under assertionMethod: what eddsa-jcs-2022 proofs name;
//   <did>#<key id>-ml-dsa-65   the ML-DSA-65 half (FIPS 204), a JsonWebKey of kty "AKP", alg "ML-DSA-65"; not under
//                              assertionMethod, as no registered Data Integrity cryptosuite verifies with it yet;
//   <did>#<key id>             the composite of the two (type PurserCompositeKey2026, defined in the document's own
//                              @context, compositeOf naming both halves), under assertionMethod: what Purser's own proof
//                              (purser-ed25519-mldsa65-2026) names, so every proof's verificationMethod resolves here.
//                              It carries no key material of its own and is neither a Multikey nor a JWK, so no standard
//                              verifier takes it for an Ed25519 key: one that checks every proof of a set dereferences
//                              it, finds the purpose right, and stops at the cryptosuite it does not implement (Purser's
//                              verifier checks that proof); it never mis-verifies it as eddsa.

import { compositeKeyId } from "../crypto/compositeSig.js";
import { ed25519Multikey } from "../crypto/dataIntegrity.js";

/** A company's address in Purser Cloud (its slug, or a hands-on test company's id), as the routes take it. */
const SLUG = /^(?:[a-z0-9][a-z0-9-]{1,62}|t_try_[0-9a-f]{16})$/;

/** The company's DID on this Purser Cloud: did:web:<host>:companies:<slug>. Throws for what is not a company address. */
export function companyDid(origin: string, slug: string): string {
  if (!SLUG.test(slug)) throw new Error("not a company address");
  return `did:web:${new URL(origin).host.replace(/:/g, "%3A")}:companies:${slug}`;
}

/** The company a DID names, if it is a company DID of this Purser Cloud (`origin`), else null. */
export function companyOfDid(did: unknown, origin: string): string | null {
  if (typeof did !== "string" || did.length > 300) return null;
  const m = /^did:web:([^:]+):companies:([^:#?/]+)$/.exec(did);
  if (!m || !SLUG.test(m[2]!)) return null;
  try { return companyDid(origin, m[2]!) === did ? m[2]! : null; } catch { return null; }
}

/** Where did:web resolves a company DID: https://<host>/companies/<slug>/did.json. */
export function didDocumentUrl(did: string): string {
  const m = /^did:web:([^:]+):companies:([^:#?/]+)$/.exec(did);
  if (!m) throw new Error("not a company DID");
  return `https://${decodeURIComponent(m[1]!)}/companies/${m[2]}/did.json`;
}

/** The Ed25519 half's verification method: what an eddsa-jcs-2022 proof names. */
export const ed25519Method = (did: string, keyId: string): string => `${did}#${keyId}-ed25519`;
/** The ML-DSA-65 half's verification method. */
export const mlDsaMethod = (did: string, keyId: string): string => `${did}#${keyId}-ml-dsa-65`;

/** The composite key's method: what Purser's own proof (purser-ed25519-mldsa65-2026) names. */
export const compositeMethod = (did: string, keyId: string): string => `${did}#${keyId}`;
/** Its type: Purser's own, not a registered verification method type (defined in PURSER_DID_CONTEXT). */
export const COMPOSITE_METHOD_TYPE = "PurserCompositeKey2026";
/** The terms of the composite method, defined inline so a JSON-LD processor expands them (URNs: nothing to fetch). */
const PURSER_DID_CONTEXT = {
  PurserCompositeKey2026: "urn:purser:vocab:PurserCompositeKey2026",
  compositeOf: { "@id": "urn:purser:vocab:compositeOf", "@type": "@id", "@container": "@set" },
} as const;

/** The company's DID document: both halves of each of its agent keys and their composite, public only. */
export function companyDidDocument(did: string, keys: readonly { ed25519: string; ml_dsa_65: string }[]) {
  const methods = keys.map((k) => ({ k, id: compositeKeyId(k) }));
  return {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1", "https://w3id.org/security/jwk/v1", PURSER_DID_CONTEXT],
    id: did,
    verificationMethod: methods.flatMap(({ k, id }) => [
      { id: ed25519Method(did, id), type: "Multikey", controller: did, publicKeyMultibase: ed25519Multikey(k.ed25519) },
      { id: mlDsaMethod(did, id), type: "JsonWebKey", controller: did, publicKeyJwk: { kty: "AKP", alg: "ML-DSA-65", pub: k.ml_dsa_65, kid: id, use: "sig" } },
      { id: compositeMethod(did, id), type: COMPOSITE_METHOD_TYPE, controller: did, compositeOf: [ed25519Method(did, id), mlDsaMethod(did, id)] },
    ]),
    assertionMethod: methods.flatMap(({ id }) => [ed25519Method(did, id), compositeMethod(did, id)]),
  };
}
