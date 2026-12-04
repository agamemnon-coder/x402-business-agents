// The anchor seal (4 Dec; docs/security/post-quantum.md, "Beyond post-quantum"): a signature over one of Purser's
// long-lived evidence roots (an anchor head, purser.anchor/v1, src/anchor/head.ts; or the Merkle root of the signed
// payments, purser.merkle/v1, src/anchor/merkle.ts) whose families do not share an assumption. Each suite pairs Ed25519
// (elliptic curve: broken by Shor's algorithm) with SLH-DSA-SHA2-192s (FIPS 205, stateless hash-based: rests only on the
// hash functions), and the preferred suite adds ML-DSA-65 (FIPS 204, module lattice). A seal verifies only when EVERY leg
// of its suite does: a break of one family (a quantum computer for Ed25519, a cryptanalytic advance on module lattices for
// ML-DSA-65) leaves the other legs to forge.
//
// - Its own keys. Each leg has its own secret, from its own environment variable (sealKeysFromEnv); none is derived
//   from another or from the audit checkpoints' Ed25519 seed (src/audit/pq.ts derives ML-DSA from that one; this does
//   not). Tests generate throwaway keys.
// - Domain separation. Every leg signs the same message: the context SEAL_CONTEXT, a zero byte, and the canonical JSON
//   (RFC 8785) of {schema, suite, context, subject, sealed_at, keys}; ML-DSA-65 and SLH-DSA also take SEAL_CONTEXT as
//   their FIPS 204/205 context string. The suite and every leg's key id are inside what each leg signs, so a leg cannot
//   be stripped and the record relabelled under a smaller suite.
// - Trust is pinned by the verifier (SealTrust: the public keys it already holds), never read from the record.
// - Crypto agility: the suites a seal may use are one list, src/config/cryptoAgility.ts (the anchor-seal-suite kind of
//   the one switch, with its overrides); a seal under a suite not in it is refused with the reason (fail closed).
// - Why SLH-DSA-SHA2-192s: NIST category 3, the same as ML-DSA-65; the "s" (small) set because a seal is made rarely
//   (one per anchor, seconds of CPU) and kept for years, so its size (16,224 bytes; 29,792 for the 256-bit "s" set) and
//   its fast verification matter more than signing time; SHA-2 because the roots it seals are SHA-256 already, so the
//   hash-based leg adds no new hash family to what the evidence rests on.
//
// - FN-DSA (4 Dec 2026): a third post-quantum family, NTRU lattices (Falcon, FIPS 206), has its suite here, known to
//   the switch and NOT listed in it, as HQC's archive suite is: SUITE_FN_DSA. FIPS 206 is not published, so no
//   implementation can be held to its known answers; a seal under it is refused as unavailable (UNAVAILABLE in
//   src/crypto/artifactSignature.ts says why), whatever the switch says. Added beside the three legs, never instead.
//   That id is kept for the final standard.
// - Falcon-512 round 3, PRE-STANDARD (4 Dec 2026; src/crypto/falcon.ts): SUITE_FALCON_R3 adds a falcon-512-round3 leg
//   beside the full suite's three, AND-combined like every leg, so the seal is at least as strong as the three-leg one
//   whatever happens to Falcon. Known to the switch and NOT listed (off by default). The leg's id is inside what every
//   leg signs, so a Falcon seal is never relabelled as an FN-DSA one; when FIPS 206 lands, SUITE_FN_DSA gets its
//   implementation beside this suite and seals made under this one keep verifying under it. The Falcon leg is signed
//   on the owner's machine only (npm run anchor:seal -- seal): Falcon signing leaks through timing and power.
// - The experimental families (4 Dec 2026; src/crypto/pqzoo/families.ts, docs/security/pq-families-research.md): four
//   suites, each the full suite's three legs AND one more family: MAYO-1 or UOV-Is (multivariate), SQIsign (isogeny) or
//   FAEST-128s (VOLE-in-the-head over AES). Known to the switch and NOT listed in it (off by default; the owner's
//   decision to have every family is to have them ready as extra legs, not on). Each leg's id names its specification
//   version (mayo-1-r3: NIST round 3), and the suite id carries the legs' ids, so a later version is a new leg and a new
//   suite beside this one while a seal made under this one stays verifiable under it. Their keys come from their own
//   48-byte seeds (the NIST KAT generator's entropy input, so key derivation is the known-answer procedure itself), from
//   their own environment variables. The four modules are liboqs 0.17.0-rc1 in WebAssembly, held to the official KATs.
//
// The record is data, never instructions: verifySeal parses it with zod first and refuses anything it does not expect.
// The post-quantum code (@noble/post-quantum, pinned in package.json) is loaded only when a seal is made or checked (a
// dynamic import), as src/audit/pq.ts loads it, so nothing that merely imports this module pays for it.

import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import type { ml_dsa65 as MlDsa65, ml_dsa87 as MlDsa87 } from "@noble/post-quantum/ml-dsa.js";
import type { slh_dsa_sha2_192s as SlhDsa192s } from "@noble/post-quantum/slh-dsa.js";
import { z } from "zod";
import { cryptoAllowList } from "../config/cryptoAgility.js";
import { UNAVAILABLE as ARTIFACT_UNAVAILABLE } from "../crypto/artifactSignature.js";
import { FALCON_512, FALCON_512_ROUND3, falconKeyFromSecret, falconVerify, loadFalcon, signFalconOffline, type FalconLib } from "../crypto/falcon.js";
import { ZOO, ZOO_SIG_IDS, type ZooSigId } from "../crypto/pqzoo/families.js";
import { ZOO_SEED_BYTES, zooModule } from "../crypto/pqzoo/wasm.js";
import { ANCHOR_SCHEMA } from "./head.js";
import { MERKLE_SCHEMA } from "./merkle.js";

export const SEAL_SCHEMA = "purser.anchor-seal/v1";
/** The domain-separation context every leg signs under (and the FIPS 204/205 context string of the post-quantum legs). */
export const SEAL_CONTEXT = "purser.anchor-root/v1";

export type LegAlg = "ed25519" | "ml-dsa-65" | "ml-dsa-87" | "slh-dsa-sha2-192s" | "fn-dsa-512" | typeof FALCON_512_ROUND3 | ZooSigId;
export type Family = "elliptic-curve" | "module-lattice" | "hash-based" | "ntru-lattice" | "multivariate" | "isogeny" | "symmetric-vole";

/**
 * Each leg's family and its sizes in bytes (RFC 8032, FIPS 204, FIPS 205 Table 2; Falcon round 3 Table 3.3). A leg with
 * minSignature has variable-length signatures, from minSignature to signature bytes.
 */
export const LEGS: Record<LegAlg, { family: Family; publicKey: number; signature: number; minSignature?: number }> = {
  "ed25519": { family: "elliptic-curve", publicKey: 32, signature: 64 },
  "ml-dsa-65": { family: "module-lattice", publicKey: 1952, signature: 3309 },
  "ml-dsa-87": { family: "module-lattice", publicKey: 2592, signature: 4627 },
  "slh-dsa-sha2-192s": { family: "hash-based", publicKey: 48, signature: 16224 },
  // Falcon-512 round 3's sizes (padded signature), provisional until FIPS 206 fixes FN-DSA-512's: never made or checked here.
  "fn-dsa-512": { family: "ntru-lattice", publicKey: 897, signature: 666 },
  // Falcon-512 round 3's detached signature as its reference emits it (variable length, compressed).
  [FALCON_512_ROUND3]: { family: "ntru-lattice", publicKey: FALCON_512.publicKey, signature: FALCON_512.maxSignature, minSignature: FALCON_512.minSignature },
  // The experimental families (src/crypto/pqzoo/families.ts; sizes from each round-3 package, fixed-length signatures).
  "mayo-1-r3": { family: "multivariate", publicKey: ZOO["mayo-1-r3"].publicKey, signature: ZOO["mayo-1-r3"].signature! },
  "uov-Is-pkc-skc-r3": { family: "multivariate", publicKey: ZOO["uov-Is-pkc-skc-r3"].publicKey, signature: ZOO["uov-Is-pkc-skc-r3"].signature! },
  "sqisign-p324-3-r3": { family: "isogeny", publicKey: ZOO["sqisign-p324-3-r3"].publicKey, signature: ZOO["sqisign-p324-3-r3"].signature! },
  "faest-128s-r3": { family: "symmetric-vole", publicKey: ZOO["faest-128s-r3"].publicKey, signature: ZOO["faest-128s-r3"].signature! },
};
const isZooLeg = (a: LegAlg): a is ZooSigId => (ZOO_SIG_IDS as readonly string[]).includes(a);

/** The legs no implementation here can make or check, and why: a suite that needs one is refused (sealRoot, verifySeal). */
export const UNAVAILABLE_LEGS: Readonly<Partial<Record<LegAlg, string>>> = { "fn-dsa-512": ARTIFACT_UNAVAILABLE["fn-dsa-512"] };

export const SUITE_FULL = "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s/v1" as const;
/**
 * The full suite at the highest ML-DSA level (4 Dec, after CIRG statement 1: "choose the highest security level each
 * application can support"): ML-DSA-87 (FIPS 204 category 5) in place of ML-DSA-65. A seal is made once per anchor,
 * never on a request, so no latency budget binds it; it is the first suite of the switch, used whenever the sealer has
 * an ML-DSA-87 key (PURSER_SEAL_ML_DSA_87_SEED). Seals under SUITE_FULL still verify.
 */
export const SUITE_FULL_87 = "purser.anchor-seal/ed25519+ml-dsa-87+slh-dsa-sha2-192s/v1" as const;
export const SUITE_NO_LATTICE = "purser.anchor-seal/ed25519+slh-dsa-sha2-192s/v1" as const;
/** Known, NOT in the switch's list, and refused as unavailable even if listed: FN-DSA-512 beside the full suite's three legs. */
export const SUITE_FN_DSA = "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+fn-dsa-512/v1" as const;
/** PRE-STANDARD, NOT in the switch's list (off by default): Falcon-512 round 3 beside the full suite's three legs. */
export const SUITE_FALCON_R3 = "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1" as const;
/** Experimental, known, NOT in the switch's list: the full suite's three legs AND one more family (one suite each). */
export const SUITE_MAYO = "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+mayo-1-r3/v1" as const;
export const SUITE_UOV = "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+uov-Is-pkc-skc-r3/v1" as const;
export const SUITE_SQISIGN = "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+sqisign-p324-3-r3/v1" as const;
export const SUITE_FAEST = "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+faest-128s-r3/v1" as const;
/** The experimental suites by their extra leg. */
export const ZOO_SEAL_SUITES = { "mayo-1-r3": SUITE_MAYO, "uov-Is-pkc-skc-r3": SUITE_UOV, "sqisign-p324-3-r3": SUITE_SQISIGN, "faest-128s-r3": SUITE_FAEST } as const satisfies Record<ZooSigId, string>;
export type SealSuite = typeof SUITE_FULL_87 | typeof SUITE_FULL | typeof SUITE_NO_LATTICE | typeof SUITE_FN_DSA | typeof SUITE_FALCON_R3 | (typeof ZOO_SEAL_SUITES)[ZooSigId];

/** Every suite this code knows, with the legs it requires (all of them, in this order). A versioned id never changes meaning. */
export const SUITES: Record<SealSuite, readonly LegAlg[]> = {
  [SUITE_FULL_87]: ["ed25519", "ml-dsa-87", "slh-dsa-sha2-192s"],
  [SUITE_FULL]: ["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s"],
  [SUITE_NO_LATTICE]: ["ed25519", "slh-dsa-sha2-192s"],
  [SUITE_FN_DSA]: ["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s", "fn-dsa-512"],
  [SUITE_FALCON_R3]: ["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s", FALCON_512_ROUND3],
  [SUITE_MAYO]: ["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s", "mayo-1-r3"],
  [SUITE_UOV]: ["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s", "uov-Is-pkc-skc-r3"],
  [SUITE_SQISIGN]: ["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s", "sqisign-p324-3-r3"],
  [SUITE_FAEST]: ["ed25519", "ml-dsa-65", "slh-dsa-sha2-192s", "faest-128s-r3"],
};
/** Why a suite cannot be run here (a leg with no implementation), or null. */
export function suiteUnavailable(suite: SealSuite): string | null {
  const legs = SUITES[suite].filter((a) => UNAVAILABLE_LEGS[a]);
  return legs.length ? legs.map((a) => `${a}: ${UNAVAILABLE_LEGS[a]}`).join("; ") : null;
}
const isSuite = (s: string): s is SealSuite => Object.hasOwn(SUITES, s);

interface PqLibs { ml: typeof MlDsa65; ml87: typeof MlDsa87; slh: typeof SlhDsa192s }
let libs: Promise<PqLibs> | null = null;
/** ML-DSA-65, ML-DSA-87 and SLH-DSA-SHA2-192s, loaded on first use. */
const pqLibs = (): Promise<PqLibs> =>
  (libs ??= Promise.all([import("@noble/post-quantum/ml-dsa.js"), import("@noble/post-quantum/slh-dsa.js")])
    .then(([a, b]) => ({ ml: a.ml_dsa65, ml87: a.ml_dsa87, slh: b.slh_dsa_sha2_192s }))
    .catch((e: unknown) => { libs = null; throw e; }));

/** What is sealed: a root of Purser's evidence, its schema, and its count (an anchor's height, a Merkle tree's leaves). */
export interface SealSubject { schema: typeof ANCHOR_SCHEMA | typeof MERKLE_SCHEMA; root: string; count: number }

export interface SealLeg { alg: LegAlg; key_id: string; sig: string }
export interface SealRecord {
  schema: typeof SEAL_SCHEMA;
  suite: SealSuite;
  context: typeof SEAL_CONTEXT;
  subject: SealSubject;
  sealed_at: string;
  legs: SealLeg[];
}

/**
 * The secret keys of a sealer. ml-dsa-87 and ml-dsa-65 are optional: with ML-DSA-87 a seal uses SUITE_FULL_87, with
 * ML-DSA-65 alone SUITE_FULL, and without either the suite without the lattice leg. falcon512Round3 is optional and
 * pre-standard: only a suite that is listed and has the leg uses it.
 */
export interface SealKeys {
  ed25519: KeyObject;
  mlDsa65?: { secretKey: Uint8Array; publicKey: Uint8Array };
  mlDsa87?: { secretKey: Uint8Array; publicKey: Uint8Array };
  slhDsa: { secretKey: Uint8Array; publicKey: Uint8Array };
  falcon512Round3?: { secretKey: Uint8Array; publicKey: Uint8Array };
  /** Experimental families' keys, each optional: a suite with that leg can be signed only with its key. */
  zoo?: Partial<Record<ZooSigId, { secretKey: Uint8Array; publicKey: Uint8Array }>>;
}

/** The public keys a verifier pins (raw, base64url). Pinning an ML-DSA-65 key refuses every seal without that leg. */
export type SealTrust = Partial<Record<LegAlg, string>> & { "ed25519": string; "slh-dsa-sha2-192s": string };

const HEX64 = /^[0-9a-f]{64}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;
const enc = new TextEncoder();
const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");

/** A leg's key id: the first 32 hex (128 bits) of SHA-256 over the leg's name, a colon and the raw public key. */
export const sealKeyId = (alg: LegAlg, publicKey: Uint8Array): string =>
  createHash("sha256").update(`${alg}:`).update(publicKey).digest("hex").slice(0, 32);

// RFC 8410: the PKCS#8 wrapping of a raw 32-byte Ed25519 seed.
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const edPrivate = (seed: Uint8Array): KeyObject => createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]), format: "der", type: "pkcs8" });
const edRawPublic = (key: KeyObject): Uint8Array => Buffer.from(createPublicKey(key).export({ format: "jwk" }).x ?? "", "base64url");

/** FIPS 205 SLH-DSA-SHA2-192s key-generation seed: SK.seed, SK.prf and PK.seed, 24 bytes each. */
const SLH_SEED_BYTES = 72;

/**
 * Seeds, one per leg, each its own secret: Ed25519 32 bytes, ML-DSA-65 32 bytes (FIPS 204 ξ), SLH-DSA-SHA2-192s 72 bytes
 * (FIPS 205 SK.seed‖SK.prf‖PK.seed), and each experimental family 48 bytes (the NIST KAT generator's entropy input).
 * Falcon's is its whole secret key (1,281 bytes), not a seed: round 3 key generation is implementation-specific, so a
 * seed is not a portable key (src/crypto/falcon.ts).
 */
export interface SealSeeds { ed25519: Uint8Array; mlDsa65?: Uint8Array; mlDsa87?: Uint8Array; slhDsa: Uint8Array; falcon512Round3SecretKey?: Uint8Array; zoo?: Partial<Record<ZooSigId, Uint8Array>> }

export async function sealKeysFromSeeds(s: SealSeeds): Promise<SealKeys> {
  if (s.ed25519.length !== 32) throw new Error(`the Ed25519 seal seed is 32 bytes, not ${s.ed25519.length}`);
  if (s.mlDsa65 && s.mlDsa65.length !== 32) throw new Error(`the ML-DSA-65 seal seed is 32 bytes, not ${s.mlDsa65.length}`);
  if (s.mlDsa87 && s.mlDsa87.length !== 32) throw new Error(`the ML-DSA-87 seal seed is 32 bytes, not ${s.mlDsa87.length}`);
  if (s.slhDsa.length !== SLH_SEED_BYTES) throw new Error(`the SLH-DSA seal seed is ${SLH_SEED_BYTES} bytes, not ${s.slhDsa.length}`);
  const zooSeeds = Object.entries(s.zoo ?? {}).filter((e): e is [ZooSigId, Uint8Array] => e[1] !== undefined);
  for (const [id, seed] of zooSeeds) {
    if (!isZooLeg(id as LegAlg)) throw new Error(`${String(id).slice(0, 40)} is not an experimental seal leg`);
    if (seed.length !== ZOO_SEED_BYTES) throw new Error(`the ${id} seal seed is ${ZOO_SEED_BYTES} bytes, not ${seed.length}`);
  }
  // Independent secrets: one seed reused across legs (or as a prefix of another) is a configuration error.
  const seeds = [s.ed25519, s.mlDsa65, s.mlDsa87, s.slhDsa, ...zooSeeds.map(([, z]) => z)].filter((x): x is Uint8Array => !!x).map((x) => Buffer.from(x));
  const shared = (a: Buffer, b: Buffer) => a.subarray(0, 32).equals(b.subarray(0, 32)) || b.includes(a) || a.includes(b);
  if (seeds.some((a, i) => seeds.some((b, j) => i < j && shared(a, b)))) throw new Error("each seal leg needs its own secret: two seeds share bytes");
  const { ml: mlDsa, ml87: mlDsa87, slh: slhDsa } = await pqLibs();
  const ml65 = s.mlDsa65 ? mlDsa.keygen(s.mlDsa65) : undefined;
  const ml87 = s.mlDsa87 ? mlDsa87.keygen(s.mlDsa87) : undefined;
  const slhKeys = slhDsa.keygen(s.slhDsa);
  const falcon = s.falcon512Round3SecretKey ? falconKeyFromSecret(await loadFalcon(), s.falcon512Round3SecretKey) : undefined;
  const zoo = Object.fromEntries(zooSeeds.map(([id, seed]) => [id, zooModule(id).keypairFromSeed(seed)])) as SealKeys["zoo"];
  return {
    ed25519: edPrivate(s.ed25519),
    ...(ml65 ? { mlDsa65: { secretKey: ml65.secretKey, publicKey: ml65.publicKey } } : {}),
    ...(ml87 ? { mlDsa87: { secretKey: ml87.secretKey, publicKey: ml87.publicKey } } : {}),
    slhDsa: { secretKey: slhKeys.secretKey, publicKey: slhKeys.publicKey },
    ...(falcon ? { falcon512Round3: falcon } : {}),
    ...(zooSeeds.length ? { zoo } : {}),
  };
}

/** The environment variables a sealer's keys come from (base64url seeds). Never printed, never written to a record. */
export const SEAL_ENV = { ed25519: "PURSER_SEAL_ED25519_SEED", mlDsa65: "PURSER_SEAL_ML_DSA_65_SEED", mlDsa87: "PURSER_SEAL_ML_DSA_87_SEED", slhDsa: "PURSER_SEAL_SLH_DSA_SEED", falcon512Round3: "PURSER_SEAL_FALCON_512_ROUND3_KEY" } as const;
/** The experimental legs' seeds (48 bytes, base64url), each optional and each its own secret. */
export const SEAL_ZOO_ENV: Readonly<Record<ZooSigId, string>> = {
  "mayo-1-r3": "PURSER_SEAL_MAYO_1_R3_SEED",
  "uov-Is-pkc-skc-r3": "PURSER_SEAL_UOV_IS_PKC_SKC_R3_SEED",
  "sqisign-p324-3-r3": "PURSER_SEAL_SQISIGN_P324_3_R3_SEED",
  "faest-128s-r3": "PURSER_SEAL_FAEST_128S_R3_SEED",
};

/** The sealer's keys from the environment (or a secret store that sets it). Errors name the variable, never its value. */
export async function sealKeysFromEnv(env: Record<string, string | undefined> = process.env): Promise<SealKeys> {
  const seed = (name: string, required: boolean): Uint8Array | undefined => {
    const v = env[name];
    if (v === undefined || v === "") {
      if (required) throw new Error(`${name} is not set`);
      return undefined;
    }
    if (!B64URL.test(v)) throw new Error(`${name} is not base64url`);
    return new Uint8Array(Buffer.from(v, "base64url"));
  };
  const ml = seed(SEAL_ENV.mlDsa65, false), ml87 = seed(SEAL_ENV.mlDsa87, false);
  const falcon = seed(SEAL_ENV.falcon512Round3, false);
  const zoo = Object.fromEntries(ZOO_SIG_IDS.map((id) => [id, seed(SEAL_ZOO_ENV[id], false)]).filter(([, v]) => v !== undefined));
  return sealKeysFromSeeds({ ed25519: seed(SEAL_ENV.ed25519, true)!, slhDsa: seed(SEAL_ENV.slhDsa, true)!, ...(ml ? { mlDsa65: ml } : {}), ...(ml87 ? { mlDsa87: ml87 } : {}), ...(falcon ? { falcon512Round3SecretKey: falcon } : {}), ...(Object.keys(zoo).length ? { zoo } : {}) });
}

/** The public half of a sealer's keys: what a verifier pins and what is published beside the seals. */
export function sealTrustOf(k: SealKeys): SealTrust {
  return {
    "ed25519": b64u(edRawPublic(k.ed25519)),
    ...(k.mlDsa65 ? { "ml-dsa-65": b64u(k.mlDsa65.publicKey) } : {}),
    ...(k.mlDsa87 ? { "ml-dsa-87": b64u(k.mlDsa87.publicKey) } : {}),
    "slh-dsa-sha2-192s": b64u(k.slhDsa.publicKey),
    ...(k.falcon512Round3 ? { [FALCON_512_ROUND3]: b64u(k.falcon512Round3.publicKey) } : {}),
    ...Object.fromEntries(Object.entries(k.zoo ?? {}).filter(([, v]) => v).map(([id, v]) => [id, b64u(v!.publicKey)])),
  };
}

/** The bytes every leg signs: the context, a zero byte, and the canonical JSON of what is sealed under which keys. */
export function sealMessage(r: Omit<SealRecord, "legs"> & { legs: Pick<SealLeg, "alg" | "key_id">[] }, context: string = SEAL_CONTEXT): Uint8Array {
  const keys = Object.fromEntries(r.legs.map((l) => [l.alg, l.key_id]));
  const body = jcs({ schema: r.schema, suite: r.suite, context: r.context, subject: { schema: r.subject.schema, root: r.subject.root, count: r.subject.count }, sealed_at: r.sealed_at, keys } as unknown as Json);
  return new Uint8Array(Buffer.concat([Buffer.from(context, "utf8"), Buffer.from([0]), Buffer.from(body, "utf8")]));
}

function checkSubject(s: SealSubject): void {
  if (s.schema !== ANCHOR_SCHEMA && s.schema !== MERKLE_SCHEMA) throw new Error(`a seal is over ${ANCHOR_SCHEMA} or ${MERKLE_SCHEMA}, not ${String(s.schema)}`);
  if (!HEX64.test(s.root)) throw new Error("the root is 64 lowercase hex");
  if (!Number.isSafeInteger(s.count) || s.count < 1) throw new Error("the count is a positive integer");
}

export interface SealOptions { now?: Date; suite?: SealSuite; allowedSuites?: readonly string[] }

/**
 * Seals a root with every leg of the suite (by default the first allowed suite the keys can sign: with an ML-DSA-87
 * key, the full suite at ML-DSA-87; with an ML-DSA-65 key alone, the full one at ML-DSA-65). Refuses a suite that is not allowed (src/config/cryptoAgility.ts) or that the keys cannot sign.
 * SLH-DSA-SHA2-192s signing takes seconds of CPU: a seal is made once per anchor, never on a request.
 */
export async function sealRoot(subject: SealSubject, keys: SealKeys, o: SealOptions = {}): Promise<SealRecord> {
  checkSubject(subject);
  const allowed = o.allowedSuites ?? allowedNow();
  const canSign = (s: SealSuite) => !suiteUnavailable(s) && SUITES[s].every((a) => (a !== "ml-dsa-65" || keys.mlDsa65) && (a !== "ml-dsa-87" || keys.mlDsa87) && (a !== FALCON_512_ROUND3 || keys.falcon512Round3) && (!isZooLeg(a) || keys.zoo?.[a]));
  const suite = o.suite ?? allowed.filter(isSuite).find(canSign);
  if (!suite) throw new Error("no allowed seal suite these keys can sign (src/config/cryptoAgility.ts)");
  if (!allowed.includes(suite)) throw new Error(`the seal suite ${suite} is disabled (src/config/cryptoAgility.ts)`);
  const unavailable = suiteUnavailable(suite);
  if (unavailable) throw new Error(`the seal suite ${suite} is not available here: ${unavailable}`);
  if (!canSign(suite)) {
    const legs = SUITES[suite];
    if (legs.includes(FALCON_512_ROUND3) && !keys.falcon512Round3) throw new Error(`the seal suite ${suite} needs a Falcon-512 round 3 key (${SEAL_ENV.falcon512Round3})`);
    if (legs.includes("ml-dsa-87") && !keys.mlDsa87) throw new Error(`the seal suite ${suite} needs an ML-DSA-87 key (${SEAL_ENV.mlDsa87})`);
    if (legs.includes("ml-dsa-65") && !keys.mlDsa65) throw new Error(`the seal suite ${suite} needs an ML-DSA-65 key (${SEAL_ENV.mlDsa65})`);
    throw new Error(`the seal suite ${suite} needs a key for each of its legs (${legs.filter(isZooLeg).map((a) => SEAL_ZOO_ENV[a]).join(", ")})`);
  }
  const pub = sealTrustOf(keys);
  const legs = SUITES[suite].map((alg) => ({ alg, key_id: sealKeyId(alg, Buffer.from(pub[alg]!, "base64url")) }));
  const head = { schema: SEAL_SCHEMA, suite, context: SEAL_CONTEXT, subject: { schema: subject.schema, root: subject.root, count: subject.count }, sealed_at: (o.now ?? new Date()).toISOString() } as const;
  const msg = sealMessage({ ...head, legs });
  const ctx = enc.encode(SEAL_CONTEXT);
  const { ml, ml87, slh } = await pqLibs();
  const falcon = SUITES[suite].includes(FALCON_512_ROUND3) ? await loadFalcon() : null;
  const sigOf = (alg: LegAlg): Uint8Array => {
    if (alg === "ed25519") return edSign(null, msg, keys.ed25519);
    // Hedged signing (FIPS 204 and 205's default: fresh randomness mixed in), so a fault or a timing leak in one
    // signature gives less away; a seal need not be byte-reproducible.
    if (alg === "ml-dsa-65") return ml.sign(msg, keys.mlDsa65!.secretKey, { context: ctx });
    if (alg === "ml-dsa-87") return ml87.sign(msg, keys.mlDsa87!.secretKey, { context: ctx });
    if (alg === "slh-dsa-sha2-192s") return slh.sign(msg, keys.slhDsa.secretKey, { context: ctx });
    // Falcon round 3 takes no context string: SEAL_CONTEXT is already the prefix of msg. Randomized, fresh OS randomness.
    if (alg === FALCON_512_ROUND3 && falcon) return signFalconOffline(falcon, msg, keys.falcon512Round3!.secretKey);
    // The experimental legs take no context string: the message itself begins with SEAL_CONTEXT and a zero byte.
    // SQIsign's signing is not constant time (NIST IR 8610, 3.3): a seal is made on the owner's offline machine.
    if (isZooLeg(alg)) return zooModule(alg).sign(msg, keys.zoo![alg]!.secretKey);
    throw new Error(`no implementation of ${alg}`);
  };
  return { ...head, legs: legs.map((l) => ({ ...l, sig: b64u(sigOf(l.alg)) })) };
}

/** The suites in force (src/config/cryptoAgility.ts, overrides included); a malformed override allows none (fail closed). */
function allowedNow(): readonly string[] {
  try { return cryptoAllowList("anchor-seal-suite"); } catch { return []; }
}

export type SealRefusal =
  | "malformed" | "unknown_suite" | "suite_disabled" | "suite_unavailable" | "wrong_context" | "root_mismatch"
  | "duplicate_leg" | "unexpected_leg" | "missing_leg" | "downgrade" | "no_trusted_key" | "untrusted_key" | "bad_signature";

export type SealCheck =
  | { ok: true; suite: SealSuite; legs: LegAlg[]; families: Family[] }
  | { ok: false; reason: SealRefusal; detail: string };

const LegSchema = z.strictObject({ alg: z.string().max(64), key_id: z.string().regex(/^[0-9a-f]{32}$/), sig: z.string().max(64_000).regex(B64URL) });
const RecordSchema = z.strictObject({
  schema: z.literal(SEAL_SCHEMA),
  suite: z.string().max(200),
  context: z.string().max(200),
  subject: z.strictObject({ schema: z.string().max(64), root: z.string().regex(HEX64), count: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }),
  sealed_at: z.iso.datetime(),
  legs: z.array(LegSchema).max(8),
});

function verifyLeg(l: PqLibs, falcon: FalconLib | null, alg: LegAlg, msg: Uint8Array, sig: Uint8Array, pub: Uint8Array): boolean {
  try {
    if (alg === "ed25519") return edVerify(null, msg, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b64u(pub) }, format: "jwk" }), sig);
    const ctx = enc.encode(SEAL_CONTEXT);
    if (alg === "ml-dsa-65") return l.ml.verify(sig, msg, pub, { context: ctx });
    if (alg === "ml-dsa-87") return l.ml87.verify(sig, msg, pub, { context: ctx });
    if (alg === "slh-dsa-sha2-192s") return l.slh.verify(sig, msg, pub, { context: ctx });
    if (alg === FALCON_512_ROUND3) return falcon !== null && falconVerify(falcon, sig, msg, pub);
    if (isZooLeg(alg)) return zooModule(alg).verify(msg, sig, pub);
    return false; // a leg with no implementation never verifies (and its suite is refused before this)
  } catch {
    return false;
  }
}

/**
 * Whether a seal (untrusted JSON) seals exactly this subject under an allowed suite, with every leg the suite requires,
 * each under the key the verifier pins, each verifying. Any missing, extra, malformed or failing leg refuses it, as does
 * an unknown or disabled suite, another context, or a suite without ML-DSA-65 when an ML-DSA-65 key is pinned (a
 * downgrade). Never rejects: a refusal says why, and a seal whose post-quantum legs could not be checked is refused.
 */
export async function verifySeal(record: unknown, expected: SealSubject, trust: SealTrust, o: { allowedSuites?: readonly string[] } = {}): Promise<SealCheck> {
  const no = (reason: SealRefusal, detail: string): SealCheck => ({ ok: false, reason, detail });
  const p = RecordSchema.safeParse(record);
  if (!p.success) return no("malformed", `not a ${SEAL_SCHEMA} record: ${p.error.issues[0]?.path.join(".") || "(root)"}: ${p.error.issues[0]?.message ?? "invalid"}`);
  const r = p.data;
  if (!isSuite(r.suite)) return no("unknown_suite", `unknown seal suite ${JSON.stringify(r.suite.slice(0, 80))}`);
  const allowed = o.allowedSuites ?? allowedNow();
  if (!allowed.includes(r.suite)) return no("suite_disabled", `the seal suite ${r.suite} is disabled by the crypto-agility switch, anchor-seal-suite:${r.suite} (src/config/cryptoAgility.ts lists ${allowed.length ? allowed.join(", ") : "none"}): refused, fail closed`);
  const unavailable = suiteUnavailable(r.suite);
  if (unavailable) return no("suite_unavailable", `the seal suite ${r.suite} cannot be checked here: ${unavailable}`);
  if (r.context !== SEAL_CONTEXT) return no("wrong_context", `context ${JSON.stringify(r.context.slice(0, 80))}, not ${SEAL_CONTEXT}`);
  if (r.subject.schema !== expected.schema || r.subject.root !== expected.root || r.subject.count !== expected.count) {
    return no("root_mismatch", `sealed ${r.subject.schema} ${r.subject.root} (${r.subject.count}); expected ${expected.schema} ${expected.root} (${expected.count})`);
  }
  const required = SUITES[r.suite];
  const seen = new Set<string>();
  for (const l of r.legs) {
    if (seen.has(l.alg)) return no("duplicate_leg", `the leg ${l.alg} appears twice`);
    seen.add(l.alg);
    if (!(required as readonly string[]).includes(l.alg)) return no("unexpected_leg", `the suite ${r.suite} has no leg ${JSON.stringify(l.alg.slice(0, 40))}`);
  }
  const missing = required.filter((a) => !seen.has(a));
  if (missing.length) return no("missing_leg", `the suite ${r.suite} requires ${required.join(", ")}; the record lacks ${missing.join(", ")} (fewer legs than its suite claims: refused as a downgrade)`);
  // A verifier that pins a key for a family accepts no suite without a leg of that family. ML-DSA-65 and ML-DSA-87 are
  // one family (module lattices): a verifier that pins both accepts a seal at either level (older seals are at 65), and
  // still refuses a suite with no lattice leg at all.
  const families = new Set(required.map((a) => LEGS[a].family));
  const pinnedNotRequired = (Object.keys(trust) as LegAlg[]).filter((a) => trust[a] !== undefined && Object.hasOwn(LEGS, a) && !families.has(LEGS[a].family));
  if (pinnedNotRequired.length) return no("downgrade", `the verifier pins ${pinnedNotRequired.join(", ")}, which the suite ${r.suite} does not carry`);
  const legs = required.map((a) => r.legs.find((l) => l.alg === a)! as SealLeg);
  const msg = sealMessage({ ...r, suite: r.suite, context: SEAL_CONTEXT, subject: expected, schema: SEAL_SCHEMA, legs });
  // Every leg's key and signature shape first, then the signatures: a leg under another key is named as such.
  const checked: { alg: LegAlg; pub: Buffer; sig: Buffer }[] = [];
  for (const l of legs) {
    const alg = l.alg as LegAlg;
    const pinned = trust[alg];
    if (!pinned || !B64URL.test(pinned)) return no("no_trusted_key", `no pinned ${alg} key`);
    const pub = Buffer.from(pinned, "base64url");
    if (pub.length !== LEGS[alg].publicKey) return no("no_trusted_key", `the pinned ${alg} key is ${pub.length} bytes, not ${LEGS[alg].publicKey}`);
    if (l.key_id !== sealKeyId(alg, pub)) return no("untrusted_key", `the ${alg} leg is under key ${l.key_id}, not the pinned ${sealKeyId(alg, pub)}`);
    const sig = Buffer.from(l.sig, "base64url");
    const { signature: max, minSignature: min } = LEGS[alg];
    const sizeOk = min === undefined ? sig.length === max : sig.length >= min && sig.length <= max;
    if (!sizeOk || b64u(sig) !== l.sig) return no("malformed", `the ${alg} signature is ${sig.length} bytes, not ${min === undefined ? max : `${min} to ${max}`}`);
    checked.push({ alg, pub, sig });
  }
  let l: PqLibs;
  let falcon: FalconLib | null = null;
  try {
    l = await pqLibs();
    if (required.includes(FALCON_512_ROUND3)) falcon = await loadFalcon();
  } catch { return no("bad_signature", "the post-quantum legs were NOT checked: @noble/post-quantum is not available"); }
  for (const c of checked) if (!verifyLeg(l, falcon, c.alg, msg, c.sig, c.pub)) return no("bad_signature", `the ${c.alg} leg does not verify`);
  return { ok: true, suite: r.suite, legs: [...required], families: required.map((a) => LEGS[a].family) };
}

/** The subject of a committed anchor record (purser.anchor/v1: head and height) or Merkle record (purser.merkle/v1: root and leaves). */
export function subjectOfRecord(rec: unknown): SealSubject {
  const anchor = z.object({ schema: z.literal(ANCHOR_SCHEMA), head: z.string().regex(HEX64), height: z.number().int().positive() }).safeParse(rec);
  if (anchor.success) return { schema: ANCHOR_SCHEMA, root: anchor.data.head, count: anchor.data.height };
  const merkle = z.object({ schema: z.literal(MERKLE_SCHEMA), root: z.string().regex(HEX64), leaves: z.number().int().positive() }).safeParse(rec);
  if (merkle.success) return { schema: MERKLE_SCHEMA, root: merkle.data.root, count: merkle.data.leaves };
  throw new Error(`not an anchor (${ANCHOR_SCHEMA}) or Merkle (${MERKLE_SCHEMA}) record`);
}
