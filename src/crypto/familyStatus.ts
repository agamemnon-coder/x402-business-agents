// Where each post-quantum family beside the defaults stands on the crypto-agility switch (4 Dec 2026; pre-standard
// Falcon round 3 and HQC v5.1 since the same day), for the Crypto
// Steward (src/crypto/steward/facts.ts, FamilyFact): read from the code itself (src/config/cryptoAgility.ts and the
// modules that hold each family's reason), by the CLI, so that the steward imports no cryptographic code.

import { CRYPTO_ALLOW_LIST, KNOWN_SCHEMES, type SchemeKind } from "../config/cryptoAgility.js";
import { ARTIFACT_SIGNATURES, UNAVAILABLE as ARTIFACT_UNAVAILABLE } from "./artifactSignature.js";
import { UNAVAILABLE as KEM_UNAVAILABLE } from "./pqenc/kems.js";
import { SUITES as PQENC_SUITES } from "./pqenc/suites.js";
import { ZOO, ZOO_SIG_IDS } from "./pqzoo/families.js";
import type { FamilyFact } from "./steward/facts.js";

export function readFamilies(): FamilyFact[] {
  const on = (kind: SchemeKind, id: string) => CRYPTO_ALLOW_LIST[kind].includes(id);
  const out: FamilyFact[] = [];
  for (const id of KNOWN_SCHEMES["artifact-signature"]) {
    const def = ARTIFACT_SIGNATURES[id as keyof typeof ARTIFACT_SIGNATURES];
    out.push({ scheme: `artifact-signature:${id}`, family: def.family, enabled: on("artifact-signature", id), unavailable: def.implemented ? null : ARTIFACT_UNAVAILABLE[id as keyof typeof ARTIFACT_UNAVAILABLE] ?? "no implementation", ...(def.preStandard ? { preStandard: def.preStandard } : {}) });
  }
  for (const id of KNOWN_SCHEMES["anchor-seal-suite"].filter((s) => s.includes("fn-dsa"))) {
    out.push({ scheme: `anchor-seal-suite:${id}`, family: "NTRU lattice (an FN-DSA leg beside the seal's three)", enabled: on("anchor-seal-suite", id), unavailable: ARTIFACT_UNAVAILABLE["fn-dsa-512"] ?? null });
  }
  // Pre-standard (4 Dec 2026): implemented, off by default; the steward reports them from the CBOM (pre-standard-asset).
  for (const id of KNOWN_SCHEMES["anchor-seal-suite"].filter((s) => s.includes("falcon-512-round3"))) {
    out.push({ scheme: `anchor-seal-suite:${id}`, family: "NTRU lattice (a Falcon-512 round 3 leg beside the seal's three)", enabled: on("anchor-seal-suite", id), unavailable: null, preStandard: ARTIFACT_SIGNATURES["falcon-512-round3"].preStandard! });
  }
  for (const id of KNOWN_SCHEMES["pq-encryption-suite"].filter((s) => s.includes("hqc"))) {
    const pre = PQENC_SUITES[id]?.preStandard;
    out.push({
      scheme: `pq-encryption-suite:${id}`, family: pre ? "quasi-cyclic codes (HQC-5 v5.1 beside X-Wing)" : "quasi-cyclic codes (HQC-256 beside X-Wing)", enabled: on("pq-encryption-suite", id),
      unavailable: pre ? null : KEM_UNAVAILABLE["hqc-256"] ?? null, ...(pre ? { preStandard: pre } : {}),
    });
  }
  // The experimental families (src/crypto/pqzoo/families.ts): implemented, so never "unavailable"; off unless listed.
  // The Crypto Steward reports each from the CBOM (experimental-asset: info while off, medium once on).
  for (const zid of ZOO_SIG_IDS) {
    for (const id of KNOWN_SCHEMES["anchor-seal-suite"].filter((s) => s.includes(`+${zid}/`))) {
      out.push({ scheme: `anchor-seal-suite:${id}`, family: `${ZOO[zid].family} (a ${zid} leg beside the seal's three)`, enabled: on("anchor-seal-suite", id), unavailable: null });
    }
  }
  for (const id of KNOWN_SCHEMES["pq-encryption-suite"].filter((s) => s.includes("classic-mceliece"))) {
    out.push({ scheme: `pq-encryption-suite:${id}`, family: `${ZOO["classic-mceliece-6688128f-iso"].family} beside X-Wing`, enabled: on("pq-encryption-suite", id), unavailable: null });
  }
  return out;
}
