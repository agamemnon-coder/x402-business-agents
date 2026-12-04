// The post-quantum signatures Purser puts BESIDE SLH-DSA on what it ships (docs/security/post-quantum.md): an
// appliance image's SHA256SUMS and a Purser Key firmware image (scripts/lms-sign.ts), and a release's optional third
// leg. One table of every algorithm such a signature may be under, what it rests on and whether this code can run it;
// every verifier asks artifactSignatureRefusal first, which asks the one kill switch (src/config/cryptoAgility.ts, kind
// artifact-signature) and then whether an implementation exists. The SLH-DSA signature itself (FIPS 205) is made and
// checked by scripts/pq-release-sign.ts and scripts/appliance-pq-sign.ts, self-contained for plain Node, and by OpenSSL
// on the appliance: not in this table.
//
//   hss-lms-sha256     RFC 8554 HSS / SP 800-208 LMS, stateful hash-based (SHA-256): the second signature on appliance
//                      images and Purser Key firmware, beside SLH-DSA, never instead of it (src/crypto/lms/).
//   fn-dsa-512         FIPS 206 (FN-DSA), NTRU lattice: the slot for the FINAL standard. NOT AVAILABLE (UNAVAILABLE
//                      says why); known so that its refusal, its slot in the switch and its tests exist before it does.
//   falcon-512-round3  Falcon-512 as submitted to NIST's round 3, PRE-STANDARD (src/crypto/falcon.ts): an optional
//                      further leg beside SLH-DSA, never instead of it; off by default. Not FN-DSA, and never relabelled
//                      as it: when FIPS 206 lands, fn-dsa-512 is implemented beside it and files under this id keep
//                      verifying under this id.
//   mayo-1-r3, uov-Is-pkc-skc-r3, sqisign-p324-3-r3, faest-128s-r3
//                      the experimental families (src/crypto/pqzoo/families.ts): extra legs beside SLH-DSA on a release
//                      or an image (src/crypto/pqzoo/artifactLeg.ts). Implemented (liboqs 0.17.0-rc1 in WebAssembly,
//                      held to the round-3 KATs) and OFF by default: the switch does not list them.

import { cryptoRefusal } from "../config/cryptoAgility.js";

export type ArtifactSignatureId = "hss-lms-sha256" | "fn-dsa-512" | "falcon-512-round3" | "mayo-1-r3" | "uov-Is-pkc-skc-r3" | "sqisign-p324-3-r3" | "faest-128s-r3";

export interface ArtifactSignatureDef {
  family: "hash-based (stateful)" | "NTRU lattice" | "multivariate (MAYO)" | "multivariate (UOV)" | "isogeny (SQIsign)" | "symmetric, VOLE-in-the-head over AES (FAEST)";
  /** Set for a family Purser ships but keeps off by default: not standardised by NIST yet. */
  experimental?: true;
  standard: string;
  /** Whether this code makes and checks it; false: every use is refused with UNAVAILABLE[id]. */
  implemented: boolean;
  /** Set when its standard is not published: what it implements instead, and that it is off by default. */
  preStandard?: string;
}

/** Every artifact signature this code knows. The kill switch can only narrow it. */
export const ARTIFACT_SIGNATURES: Readonly<Record<ArtifactSignatureId, ArtifactSignatureDef>> = {
  "hss-lms-sha256": { family: "hash-based (stateful)", standard: "RFC 8554 (April 2019); NIST SP 800-208 (October 2020)", implemented: true },
  "fn-dsa-512": { family: "NTRU lattice", standard: "FIPS 206, not published (no initial public draft on 4 December 2026)", implemented: false },
  "falcon-512-round3": {
    family: "NTRU lattice", standard: "Falcon round 3 specification v1.2 (1 October 2020), NIST PQC round 3 submission", implemented: true,
    preStandard: "Falcon round 3, not FIPS 206 (FN-DSA), which will change its encoding: off by default, only ever beside SLH-DSA, verified against the official round 3 KATs (src/crypto/falcon.ts)",
  },
  "mayo-1-r3": { family: "multivariate (MAYO)", standard: "none: NIST additional signatures round 3 candidate (MAYO round-3 specification, September 2026)", implemented: true, experimental: true },
  "uov-Is-pkc-skc-r3": { family: "multivariate (UOV)", standard: "none: NIST additional signatures round 3 candidate (UOV specification 3.0, 30 August 2026)", implemented: true, experimental: true },
  "sqisign-p324-3-r3": { family: "isogeny (SQIsign)", standard: "none: NIST additional signatures round 3 candidate (SQIsign round-3 package, September 2026)", implemented: true, experimental: true },
  "faest-128s-r3": { family: "symmetric, VOLE-in-the-head over AES (FAEST)", standard: "none: NIST additional signatures round 3 candidate (FAEST specification 3.0)", implemented: true, experimental: true },
};

/**
 * Why a family is known and not run. Read on 4 December 2026 (sources in docs/security/post-quantum.md, "FN-DSA
 * (Falcon)"); change it only with an implementation held to FIPS 206's known answers in the tests.
 */
export const UNAVAILABLE: Readonly<Partial<Record<ArtifactSignatureId, string>>> = {
  "fn-dsa-512":
    "no FN-DSA implementation Purser can hold to a standard: FIPS 206 is not published, not even as an initial public draft (NIST's "
    + "post-quantum project page, updated 2 December 2026: Falcon's standardization \"is underway\"), so there are no FN-DSA known answers "
    + "and no ACVP vectors; @noble/post-quantum 0.7.1 (the library Purser pins) implements Falcon round 3 and passes round 3's known "
    + "answers, and says itself it \"will change in backwards-incompatible way once FIPS-206 gets finalized\": a signature made with it "
    + "today would not verify under FN-DSA (that is why it is shipped under its own id, falcon-512-round3, pre-standard and off by "
    + "default). Falcon signing also needs constant-time floating-point (or emulated) Gaussian sampling, which JavaScript cannot promise",
};

/** Why a signature under `id` may not be made or accepted here (the switch first, then the implementation), or null. */
export function artifactSignatureRefusal(id: string): string | null {
  const off = cryptoRefusal("artifact-signature", id);
  if (off) return off;
  const def = Object.hasOwn(ARTIFACT_SIGNATURES, id) ? ARTIFACT_SIGNATURES[id as ArtifactSignatureId] : undefined;
  if (!def) return `artifact-signature ${JSON.stringify(id.slice(0, 80))} is not one this code knows: refused`;
  if (!def.implemented) return `artifact-signature:${id} is not available here: ${UNAVAILABLE[id as ArtifactSignatureId] ?? "no implementation"}`;
  return null;
}
