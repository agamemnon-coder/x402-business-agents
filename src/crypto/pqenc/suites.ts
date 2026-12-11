// The suites of Purser's post-quantum encryption (docs/security/pq-encryption.md), by id, and the one way to get one:
// resolveSuite, which refuses an unknown suite, a suite the kill switch does not list (src/config/cryptoAgility.ts,
// kind pq-encryption-suite) and a suite whose KEM is not available here, in that order, each with its reason.
//
//   x-wing-aes256gcm      RFC 9180 HPKE, base mode: KEM X-Wing (0x647a), KDF HKDF-SHA256 (0x0001), AEAD AES-256-GCM
//                         (0x0002). For exports and audit packs sent to someone, and ledger backups sealed to the owner.
//   x-wing+hqc-256-...    two families for archives meant to last 10+ years: X-Wing AND HQC-256 (combineFamilies in
//                         ./kems.ts), so a recorded archive stays secret while lattices hold OR codes hold (and X25519
//                         until a quantum computer). Purser's own construction (no HPKE codepoint exists for it), on the
//                         same schedule under its own suite_id. The slot of the FINAL HQC standard (FIPS 207): unavailable
//                         until it is published (./kems.ts, UNAVAILABLE).
//   x-wing+hqc-256-v5.1-...  PRE-STANDARD, off by default: the same construction with HQC-5 of the HQC specification v5.1
//                         (./hqc.ts, @webpqc/hqc 0.1.0, held to the HQC team's v5.1.0 KATs). A recorded archive stays
//                         secret while ML-KEM-768 (module lattice) OR HQC (quasi-cyclic codes) OR X25519 holds: a second
//                         mathematical family. X-Wing is always its first leg, so it is never weaker than X-Wing alone; the
//                         risk it adds is availability (the archive needs this v5.1 code to open), never secrecy. Its
//                         KEM is asynchronous: sealToRecipientAsync / openWithRecipientAsync (./envelope.ts).
//   x-wing+frodokem-976-shake-...  EXPERIMENTAL, off by default: X-Wing AND FrodoKEM-976-SHAKE (./frodokem.ts; ISO/IEC
//                         18033-2:2006/Amd 2:2026, recommended by BSI TR-02102-1 and ANSSI), combined as the two-family
//                         suite is (combineFamilies). A recorded archive stays secret while module LWE (ML-KEM-768) OR
//                         plain, unstructured LWE (FrodoKEM) OR X25519 holds. Both lattice legs are LWE: it hedges an
//                         attack on ML-KEM's algebraic structure, not a general break of LWE (HQC's code-based slot is
//                         the one for that). Never instead of ML-KEM: X-Wing is always its first leg.
//                         docs/security/pq-families-research.md says why FrodoKEM, and why not Classic McEliece.
//   x-wing+classic-mceliece-6688128f-iso-...  EXPERIMENTAL, off by default: X-Wing AND Classic McEliece mceliece6688128f
//                         (./mceliece.ts; ISO/IEC 18033-2:2006/Amd 2:2026), combined the same way. A recorded archive stays
//                         secret while ML-KEM-768 OR binary Goppa codes OR X25519 holds: the code-based hedge HQC's slot
//                         waits for, today. The BSI advises against Classic McEliece in new developments; the owner keeps
//                         it as a hedge leg only (docs/security/post-quantum.md, "Classic McEliece"). 1 MB public keys.
//   local-aes256gcm       a 256-bit key the owner keeps (PURSER_LEDGER_KEY_FILE, e.g. a TPM-sealed systemd credential):
//                         the schedule over HKDF-Extract(salt, key) with a fresh 32-byte salt per envelope. Symmetric
//                         only: Grover leaves about 128 bits.

import { cryptoRefusal } from "../../config/cryptoAgility.js";
import { AEAD_AES_256_GCM, hpkeSuiteId, KDF_HKDF_SHA256, KDF_HKDF_SHA384, KEM_ML_KEM_1024, KEM_X_WING, type KdfHash } from "./hpke.js";
import { ML_KEM_1024 } from "./mlkem1024.js";
import { FRODOKEM_976_SHAKE } from "./frodokem.js";
import { HQC_256_V5_1 } from "./hqc.js";
import { combineFamilies, SECOND_FAMILY_KEMS, UNAVAILABLE, X_WING, type AnyKem } from "./kems.js";
import { CLASSIC_MCELIECE_6688128F } from "./mceliece.js";

export const SUITE_X_WING = "purser.pqenc/x-wing-aes256gcm/v1";
export const SUITE_TWO_FAMILY = "purser.pqenc/x-wing+hqc-256-aes256gcm/v1";
export const SUITE_LOCAL = "purser.pqenc/local-aes256gcm/v1";
/** CNSA 2.0 (X-PLAN-022), off by default: ML-KEM-1024 alone, HKDF-SHA384, AES-256-GCM, RFC 9180 with registered ids. */
export const SUITE_ML_KEM_1024 = "purser.pqenc/ml-kem-1024-hkdf-sha384-aes256gcm/v1";
/** Experimental, off by default (src/config/cryptoAgility.ts): X-Wing AND FrodoKEM-976-SHAKE. */
export const SUITE_X_WING_FRODO = "purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1";
/** Pre-standard, off by default (src/config/cryptoAgility.ts): X-Wing AND HQC-5 of the HQC specification v5.1. */
export const SUITE_X_WING_HQC_V51 = "purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1";
/** Experimental, off by default (src/config/cryptoAgility.ts): X-Wing AND Classic McEliece mceliece6688128f. */
export const SUITE_X_WING_MCELIECE = "purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1";

export type PqEncErrorCode =
  | "malformed" | "suite_unknown" | "suite_disabled" | "suite_unavailable" | "suite_mismatch" | "downgrade"
  | "tenant_mismatch" | "purpose_mismatch" | "wrong_recipient" | "decrypt_failed" | "bad_key";

/** A refusal: nothing was sealed, or nothing was opened. */
export class PqEncError extends Error {
  constructor(readonly code: PqEncErrorCode, message: string) { super(`${code}: ${message}`); }
}

interface SuiteDef {
  /** The KEM ids, in order, that an envelope under this suite must carry one ciphertext each for (none: local key). */
  kems: readonly string[];
  /** The hardness families a recorded envelope rests on (what must ALL fall before it opens without the key). */
  rests_on: string;
  /** suite_id inside the RFC 9180 key schedule. */
  suiteId: Uint8Array;
  /** Why the suite is experimental (no NIST standard for one of its KEMs), when it is: off by default in the kill switch. */
  experimental?: string;
  /** What the suite implements before its standard exists, when it does: off by default in the kill switch. */
  preStandard?: string;
  /** The key schedule's hash: SHA-256 unless named (the CNSA 2.0 suite: SHA-384). */
  kdf?: KdfHash;
}

const utf8 = (s: string) => new TextEncoder().encode(s);

/** Every suite Purser knows. The kill switch can only narrow this. */
export const SUITES: Readonly<Record<string, SuiteDef>> = {
  [SUITE_X_WING]: { kems: ["x-wing"], rests_on: "ML-KEM-768 (module lattice) OR X25519 (elliptic curve)", suiteId: hpkeSuiteId(KEM_X_WING, KDF_HKDF_SHA256, AEAD_AES_256_GCM) },
  [SUITE_TWO_FAMILY]: { kems: ["x-wing", "hqc-256"], rests_on: "ML-KEM-768 (module lattice) OR HQC-256 (quasi-cyclic codes) OR X25519", suiteId: utf8(SUITE_TWO_FAMILY) },
  [SUITE_X_WING_FRODO]: {
    kems: ["x-wing", FRODOKEM_976_SHAKE.id],
    rests_on: "ML-KEM-768 (module lattice) OR FrodoKEM-976 (unstructured lattice, plain LWE) OR X25519 (elliptic curve)",
    suiteId: utf8(SUITE_X_WING_FRODO),
    experimental: "FrodoKEM is an ISO standard (ISO/IEC 18033-2:2006/Amd 2:2026), not a NIST one; Purser's FrodoKEM is its own TypeScript port, held to the reference KATs, not independently audited",
  },
  [SUITE_X_WING_HQC_V51]: {
    kems: ["x-wing", HQC_256_V5_1.id],
    rests_on: "ML-KEM-768 (module lattice) OR HQC-5 (quasi-cyclic codes, specification v5.1) OR X25519 (elliptic curve)",
    suiteId: utf8(SUITE_X_WING_HQC_V51),
    preStandard: "HQC specification v5.1 (2026-11-09), not FIPS 207, which will change its outputs: an archive sealed under it needs this v5.1 code (@webpqc/hqc 0.1.0, unaudited) to open; FIPS 207's HQC will get its own id beside it",
  },
  [SUITE_X_WING_MCELIECE]: {
    kems: ["x-wing", CLASSIC_MCELIECE_6688128F.id],
    rests_on: "ML-KEM-768 (module lattice) OR Classic McEliece mceliece6688128f (binary Goppa codes) OR X25519 (elliptic curve)",
    suiteId: utf8(SUITE_X_WING_MCELIECE),
    experimental: "Classic McEliece is an ISO standard (ISO/IEC 18033-2:2006/Amd 2:2026), not a NIST one; the BSI advises against it in new developments (29 September 2026) after structural cryptanalysis of Goppa codes; liboqs 0.17.0-rc1 in WebAssembly, held to the official KATs, not independently audited",
  },
  [SUITE_ML_KEM_1024]: {
    kems: [ML_KEM_1024.id],
    rests_on: "ML-KEM-1024 (module lattice, FIPS 203 category 5) alone, as CNSA 2.0 asks; no classical leg",
    suiteId: hpkeSuiteId(KEM_ML_KEM_1024, KDF_HKDF_SHA384, AEAD_AES_256_GCM),
    kdf: "sha384",
  },
  [SUITE_LOCAL]: { kems: [], rests_on: "the owner's 256-bit key (symmetric: AES-256-GCM, HKDF-SHA256)", suiteId: utf8(SUITE_LOCAL) },
};

export type ResolvedSuite =
  | { id: string; kind: "kem"; kems: readonly string[]; kem: AnyKem; parts: readonly AnyKem[]; suiteId: Uint8Array; restsOn: string; kdf: KdfHash; experimental?: string; preStandard?: string }
  | { id: string; kind: "local"; kems: readonly []; suiteId: Uint8Array; restsOn: string };

export interface SuiteOptions {
  /** The kill switch: src/config/cryptoAgility.ts unless a test or a drill narrows it. */
  allowedSuites?: readonly string[];
  /** The second-family KEMs that can run: ./kems.ts SECOND_FAMILY_KEMS (none) unless a test gives one. */
  secondFamily?: Readonly<Record<string, AnyKem>>;
}

/** The KEMs this code ships, by id: X-Wing, FrodoKEM-976-SHAKE and Classic McEliece (experimental), HQC-5 v5.1 (pre-standard). */
const BUILT_IN_KEMS: Readonly<Record<string, AnyKem>> = { [X_WING.id]: X_WING, [ML_KEM_1024.id]: ML_KEM_1024, [FRODOKEM_976_SHAKE.id]: FRODOKEM_976_SHAKE, [HQC_256_V5_1.id]: HQC_256_V5_1, [CLASSIC_MCELIECE_6688128F.id]: CLASSIC_MCELIECE_6688128F };

/** The suite by id, or a refusal: unknown, disabled by the kill switch, or a KEM that is not available. */
export function resolveSuite(id: string, o: SuiteOptions = {}): ResolvedSuite {
  const def = Object.hasOwn(SUITES, id) ? SUITES[id] : undefined;
  if (!def) throw new PqEncError("suite_unknown", `${JSON.stringify(id).slice(0, 120)} is not a suite Purser knows (${Object.keys(SUITES).join(", ")})`);
  // The one kill switch (src/config/cryptoAgility.ts, kind pq-encryption-suite), with its overrides, asked at each use;
  // a misconfigured override allows nothing (fail closed). A test or a drill may name its own list instead.
  const why = () => def.kems.filter((k) => !Object.hasOwn(BUILT_IN_KEMS, k) && !(o.secondFamily ?? SECOND_FAMILY_KEMS)[k]).map((k) => `${k}: ${UNAVAILABLE[k] ?? "not available"}`);
  if (o.allowedSuites) {
    if (!o.allowedSuites.includes(id)) {
      const w = why();
      throw new PqEncError("suite_disabled", `the suite ${id} is disabled (the list given: ${o.allowedSuites.length ? o.allowedSuites.join(", ") : "none"}): refused, fail closed${w.length ? `. ${w.join("; ")}` : ""}`);
    }
  } else {
    const off = cryptoRefusal("pq-encryption-suite", id);
    if (off) {
      const w = why();
      throw new PqEncError("suite_disabled", `the suite ${id}: ${off}${w.length ? `. ${w.join("; ")}` : ""}`);
    }
  }
  if (def.kems.length === 0) return { id, kind: "local", kems: [], suiteId: def.suiteId, restsOn: def.rests_on };
  const second = o.secondFamily ?? SECOND_FAMILY_KEMS;
  const parts = def.kems.map((k) => {
    if (Object.hasOwn(BUILT_IN_KEMS, k)) return BUILT_IN_KEMS[k]!;
    const kem = Object.hasOwn(second, k) ? second[k] : undefined;
    if (!kem || kem.id !== k) throw new PqEncError("suite_unavailable", `the suite ${id} needs ${k}, which is not available here: ${UNAVAILABLE[k] ?? "no implementation"}`);
    return kem;
  });
  const kem = parts.length === 1 ? parts[0]! : combineFamilies(parts[0]!, parts[1]!);
  return { id, kind: "kem", kems: def.kems, kem, parts, suiteId: def.suiteId, restsOn: def.rests_on, kdf: def.kdf ?? "sha256", ...(def.experimental ? { experimental: def.experimental } : {}), ...(def.preStandard ? { preStandard: def.preStandard } : {}) };
}
