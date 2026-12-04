// The experimental post-quantum families (4 Dec 2026; docs/security/pq-families-research.md, "The experimental
// families"): one table of the five algorithms Purser can run beside its standard ones, each under an id that names its
// exact specification version. A later version of a scheme is a NEW id beside this one, never a change to it: what was
// signed or sealed under an id stays verifiable under that id (test/pq-zoo.test.ts holds committed records to it).
//
// The owner decided (4 Dec 2026) to have every family, as extra legs only: each is AND-combined with the legs Purser
// already requires, never instead of one; each is OFF by default (src/config/cryptoAgility.ts lists none of them); none
// is on the payment approval path (the anchor seal, artifact and release signatures, and the archive encryption suite
// only). The BSI advises against Classic McEliece in new developments (29 September 2026); the owner treats that as
// advice, not a rule for this company, and keeps it as a hedge leg beside X-Wing (docs/security/post-quantum.md).
//
// Implementation: liboqs 0.17.0-rc1 (Open Quantum Safe, MIT; tag 0.17.0-rc1, commit 7a3ace82, 1 December 2026), one
// WebAssembly module per algorithm (wasm/pq-zoo/zoo.c, built by npm run pq-zoo:wasm with wasi-sdk 25.0), checked
// against the official known-answer files of each submission package (test/fixtures/pqzoo/kat.json, written by
// scripts/pq-zoo-kat.ts from the downloaded .rsp files after checking their SHA-256).

/** The signature schemes, by id. Each id is the scheme, its parameter set and its specification round or version. */
export type ZooSigId = "mayo-1-r3" | "uov-Is-pkc-skc-r3" | "sqisign-p324-3-r3" | "faest-128s-r3";
/** The KEM, by id: Classic McEliece as ISO/IEC 18033-2:2006/Amd 2:2026 standardises it. */
export type ZooKemId = "classic-mceliece-6688128f-iso";
export type ZooId = ZooSigId | ZooKemId;

export interface ZooDef {
  kind: "signature" | "kem";
  /** The hardness family, as the CBOM and the Crypto Steward name it. */
  family: string;
  /** What it rests on. */
  assumption: string;
  /** The exact specification its bytes follow (and its official known answers come from). */
  spec: string;
  /** The algorithm's name in liboqs, and the module that runs it (next to this file). */
  liboqs: string;
  wasm: string;
  /** SHA-256 of that module, checked before it is compiled: a swapped file is refused. */
  wasmSha256: string;
  /** NIST's security category the team claims for the parameter set. */
  category: 1 | 3 | 5;
  /** Sizes in bytes: a signature's is its exact (fixed) length; a KEM's ciphertext and shared secret. */
  publicKey: number;
  secretKey: number;
  signature?: number;
  ciphertext?: number;
  sharedSecret?: number;
  /** Where it is used (always beside the standard legs, off until listed in the kill switch). */
  slots: readonly string[];
  /** Its cryptanalysis standing on 4 December 2026, with the source (docs/security/pq-families-research.md). */
  standing: string;
}

export const ZOO: Readonly<Record<ZooId, ZooDef>> = {
  "mayo-1-r3": {
    kind: "signature", family: "multivariate (oil and vinegar, MAYO)", assumption: "MQ with a hidden oil subspace (whipped UOV)",
    spec: "MAYO, NIST additional signatures round 3 (submission package MAYO.zip, September 2026)", liboqs: "MAYO-1",
    wasm: "mayo-1-r3.wasm", wasmSha256: "e5981f8ce43da90304b64b15869ceba60a093a86c5526ebeb2683485a6249cb5", category: 1, publicKey: 1456, secretKey: 24, signature: 464,
    slots: ["anchor-seal-suite", "artifact-signature"],
    standing: "MAYO1 is not among the sets the wedge attacks took below their level: round 2's took MAYO2 about 30 bits under category 1 (NIST IR 8610, 3.12); the divided-power wedge and Schur-Macaulay attacks of December 2026 affect alternative MAYO sets, not the main ones (PQShield zoo, 2 Dec 2026)",
  },
  "uov-Is-pkc-skc-r3": {
    kind: "signature", family: "multivariate (oil and vinegar, UOV)", assumption: "UOV over GF(16), n=160, m=64",
    spec: "UOV Algorithm Specifications version 3.0 (30 August 2026), OV(16,160,64) with compressed public and secret keys", liboqs: "OV-Is-pkc-skc",
    wasm: "uov-is-pkc-skc-r3.wasm", wasmSha256: "7a8defc9d29026726f606cd968664afa0ebc02958f458872969ed0b226409849", category: 1, publicKey: 66576, secretKey: 32, signature: 96,
    slots: ["anchor-seal-suite", "artifact-signature"],
    standing: "uov-Is is the one round-2 set the wedge and small-field attacks did not take below its level (NIST IR 8610, 3.11: uov-Ip, -III and -V fell); round 3 kept it unchanged (liboqs 0.17.0-rc1 release notes); the divided-power wedge attack of December 2026 lowers Ip, III and V by 2 bits, not Is (PQShield zoo, 2 Dec 2026)",
  },
  "sqisign-p324-3-r3": {
    kind: "signature", family: "isogeny (SQIsign)", assumption: "the supersingular endomorphism ring problem",
    spec: "SQIsign, NIST additional signatures round 3 (submission package sqisign.zip, September 2026; the-sqisign tag nist-v3), parameter set SQIsign_p324_3 (category I)", liboqs: "SQIsign-p324-3",
    wasm: "sqisign-p324-3-r3.wasm", wasmSha256: "55bd3cc5713f6bd49338c3cb3e1e961e558b010bbbf58250f971c0ec09822747", category: 1, publicKey: 83, secretKey: 270, signature: 200,
    slots: ["anchor-seal-suite", "artifact-signature"],
    standing: "no attack on its assumption; it avoids the torsion-point information that broke SIKE; signing is not fully constant time and partial side-channel leakage could enable attacks (NIST IR 8610, 3.3), so Purser signs with it only on the owner's offline machine",
  },
  "faest-128s-r3": {
    kind: "signature", family: "symmetric (VOLE-in-the-head over AES, FAEST)", assumption: "AES-128 as a one-way function",
    spec: "FAEST specification version 3.0, NIST additional signatures round 3 (submission package FAEST_round3.zip, September 2026), FAEST-128s", liboqs: "FAEST-128S",
    wasm: "faest-128s-r3.wasm", wasmSha256: "8b52d036cf6c00757f1c19125beb694175e6276bdbb619f4781ef07257a33ac6", category: 1, publicKey: 32, secretKey: 32, signature: 4066,
    slots: ["anchor-seal-suite", "artifact-signature"],
    standing: "no attack on the scheme; side-channel and fault attacks on a masked implementation, with countermeasures (NIST IR 8610, 3.5); it adds a proof system, not a new assumption, beside SLH-DSA's hash functions",
  },
  "classic-mceliece-6688128f-iso": {
    kind: "kem", family: "code-based (binary Goppa codes, Classic McEliece)", assumption: "Goppa-code indistinguishability and syndrome decoding",
    spec: "ISO/IEC 18033-2:2006/Amd 2:2026 Classic McEliece, mceliece6688128f (the team's specification of 23 October 2022, which the ISO standard is compatible with)", liboqs: "Classic-McEliece-6688128f",
    wasm: "classic-mceliece-6688128f-iso.wasm", wasmSha256: "929bcf7569532dc2d0fc5fcf6df22563514e239593aec59a8026c68985eb2357", category: 5, publicKey: 1044992, secretKey: 13932, ciphertext: 208, sharedSecret: 32,
    slots: ["pq-encryption-suite"],
    standing: "BSI (29 Sep 2026): no longer for new developments; key-recovery estimates of 2^99 to 2^102 (not yet peer reviewed) for the sets TR-02102-1 recommends, no practical attack; the team recommends the mceliece6* sizes for long-term security (classic.mceliece.org/iso.html); liboqs turns it off by default in 0.17.0 and removes it in 0.18.0",
  },
};

export const ZOO_SIG_IDS = (Object.keys(ZOO) as ZooId[]).filter((id): id is ZooSigId => ZOO[id].kind === "signature");
export const isZooId = (id: string): id is ZooId => Object.hasOwn(ZOO, id);
export const isZooSigId = (id: string): id is ZooSigId => isZooId(id) && ZOO[id].kind === "signature";

/** liboqs as built into every module: release candidate 0.17.0-rc1 (the only liboqs with the round-3 sets, SQIsign and FAEST). */
export const LIBOQS = { version: "0.17.0-rc1", commit: "7a3ace82dff5e2f70a70da49fa382eef4106c086", url: "https://github.com/open-quantum-safe/liboqs", license: "MIT" } as const;
