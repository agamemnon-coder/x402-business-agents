// The proof bundle's checks in Node with every primitive: src/proof/bundle.ts runs the same plain JavaScript as the
// /verify page and imports nothing; here a post-quantum passkey's ML-DSA signature (COSE AKP, RFC 9964) is checked
// with @noble/post-quantum (Node 22 has no WebCrypto ML-DSA), loaded lazily by src/passkey/mlDsa.ts.
// 4 Dec (AP2): a bundle that carries the payment's mandate chain (bundle.ap2) also has the chain checked here
// (src/ap2/mandates.ts verifyMandateChain), as of the bundle's made_at, with the bundle's own passkey pinned as the CFO's.

import { verifyMandateChain } from "../ap2/mandates.js";
import { cryptoRefusal } from "../config/cryptoAgility.js";
import { loadPasskeyMlDsa, ML_DSA_COSE, mlDsaVerifies } from "../passkey/mlDsa.js";
import { verifyProofBundle, type ProofBundle, type ProofResult, type ProofVerifyOptions } from "./bundle.js";
import { starkBundleVerify } from "./starkNode.js";

/** An ML-DSA signature, checked with @noble/post-quantum: what /verify's text calls pvMlDsaVerify. */
export async function mlDsaWithNoble(name: string, pub: Uint8Array, sig: Uint8Array, data: Uint8Array): Promise<boolean> {
  const entry = Object.entries(ML_DSA_COSE).find(([, p]) => p.name === name);
  if (!entry || !(await loadPasskeyMlDsa())) throw new Error(`${name} cannot be checked here`);
  return mlDsaVerifies({ alg: Number(entry[0]), params: entry[1], pub }, data, sig);
}

/**
 * The bundle's AP2 mandate chain, when it carries one, checked and added to the result: its checks prefixed "ap2", a
 * refusal failing the bundle, an issuer key not pinned (ap2Issuers) leaving it not fully checked. A bundle without one
 * is returned as it was.
 */
function withMandates(bundle: unknown, r: ProofResult, o: ProofVerifyOptions): ProofResult {
  const b = bundle as Partial<ProofBundle> | null;
  if (!b || typeof b !== "object" || b.ap2 === undefined) return r;
  const chain = b.ap2 as { tenant?: unknown; issuer?: { key_id?: unknown } };
  const issuerId = typeof chain?.issuer?.key_id === "string" ? chain.issuer.key_id : null;
  const v = verifyMandateChain(b.ap2, {
    tenant: typeof chain?.tenant === "string" ? chain.tenant : "",
    ...(o.ap2Issuers ? { issuers: issuerId && o.ap2Issuers.includes(issuerId) ? [(b.ap2 as { issuer: never }).issuer] : [] } : {}),
    passkeys: b.assertion && b.public_key ? [{ credential_id: b.assertion.credential_id, public_key: b.public_key.cose, rp_id: String(b.rp_id), origin: String(b.origin) }] : [],
    requireHybrid: true, now: new Date(String(b.made_at)),
    expect: { proposal_id: String(b.proposal_id), terms_sha256: String(b.terms_sha256) }, requireUserAuthorization: true,
  });
  const checks = v.checks.map((c) => ({ ...c, check: `ap2 ${c.check}` }));
  return { ...r, ok: r.ok && v.ok, complete: r.complete && (!v.ok || v.complete), checks: [...r.checks, ...checks] };
}

/**
 * verifyProofBundle with the ML-DSA passkey check, the STARK proof's verifier (src/proof/starkNode.ts) and the crypto-agility switch (a suite of Purser's signature taken off
 * src/config/cryptoAgility.ts is refused, naming it) handed in, and the AP2 mandate chain when the bundle carries one:
 * what npm run verify-bundle and the tests use.
 */
export async function verifyProofBundleNode(bundle: unknown, o: ProofVerifyOptions = {}): Promise<ProofResult> {
  const r = await verifyProofBundle(bundle, { ...o, mlDsaVerify: o.mlDsaVerify ?? mlDsaWithNoble, starkVerify: o.starkVerify ?? starkBundleVerify, suiteRefusal: o.suiteRefusal ?? ((s) => cryptoRefusal("record-suite", s)) });
  return withMandates(bundle, r, o);
}
