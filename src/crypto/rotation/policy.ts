// Key rotation's policy (docs/security/key-rotation.md): which keys rotate, how often, how long the old key overlaps
// the new one, who must sign a rotation and which algorithms a key may be replaced by. Facts only: nothing here is a key,
// a secret or a configuration value. A change to a rule is a reviewed change to this file; every rotation event names
// the SHA-256 of its class's rule (policy_sha256), so a rotation made under one rule is never read as made under another.
//
// The one rule that never bends: rotation never lowers the algorithm. A post-quantum key (ML-DSA-65, or a hybrid with
// it) is replaced by one of the same level or higher (ML-DSA-65 or ML-DSA-87), never by a classical-only key and never
// by a lower parameter set (ML-DSA-44); a symmetric key only by a symmetric key of the same strength. The crypto-agility
// switch (src/config/cryptoAgility.ts) can take an algorithm away from every verifier; it cannot make rotation pick a
// weaker one.

import { createHash } from "node:crypto";

export const KEY_CLASSES = ["approver-pq-leg", "notary", "checkpoint", "byok-data-key"] as const;
export type KeyClass = (typeof KEY_CLASSES)[number];

/** What a key's algorithm is worth to rotation: post-quantum or not, its NIST category, and its family. */
export interface AlgorithmInfo { pq: boolean; category: number; family: "signature" | "symmetric" }

/**
 * Every algorithm a rotated key may have, with its NIST post-quantum category (FIPS 204 table 1; a classical-only
 * algorithm is 0). AES-256 is category 5 (NIST IR 8547, section 4.1.3).
 */
export const ALGORITHMS: Readonly<Record<string, AlgorithmInfo>> = {
  "ed25519": { pq: false, category: 0, family: "signature" },
  "es256": { pq: false, category: 0, family: "signature" },
  "rs256": { pq: false, category: 0, family: "signature" },
  "ml-dsa-44": { pq: true, category: 2, family: "signature" },
  "ml-dsa-65": { pq: true, category: 3, family: "signature" },
  "ml-dsa-87": { pq: true, category: 5, family: "signature" },
  "ed25519+ml-dsa-65": { pq: true, category: 3, family: "signature" },
  "ed25519+ml-dsa-87": { pq: true, category: 5, family: "signature" },
  "aes-256-gcm": { pq: true, category: 5, family: "symmetric" },
};

export interface RotationPolicy {
  /** The key's crypto-period: it is rotated before it is this old. */
  maxAgeDays: number;
  /** The scheduler starts a rotation this many days before the crypto-period ends. */
  leadDays: number;
  /** How long the old key still verifies after the new one is active; then it is revoked. */
  overlapDays: number;
  /** Whether the CFO's approval passkey must sign the rotation too (beside the old and the new key). */
  cfoPasskey: boolean;
  /** How many pinned witnesses must co-sign the rotation log's checkpoint before the new key counts. */
  witnessQuorum: number;
  /** Whether at least one of those co-signatures must be post-quantum (ML-DSA-44, c2sp.org/tlog-cosignature). */
  pqWitness: boolean;
  /** What a key of this class may be replaced by (never by anything below the old key: algorithmRefusal). */
  algorithms: readonly string[];
  /** Where the class's keys live and what uses them, for the docs and the steward. */
  what: string;
}

/**
 * The crypto-periods follow docs/security/key-management.md's inventory (a checkpoint key 1 year) and the steward's
 * KEY_RULES (src/crypto/steward/policy.ts, held equal by test/key-rotation.test.ts). A notary key and an approver's
 * post-quantum leg get a year too: each signs at most once per payment above a tier, and rotating them needs a person.
 * A data key under a company's own KMS (BYOK) rotates every 90 days and needs no person. AWS's own guidance is "to use
 * data keys once, or just a few times" (AWS KMS developer guide, "Rotate AWS KMS keys"): the v3 format already makes a
 * fresh data key per sealed value, so this class is for a data key a host keeps longer (docs/security/key-rotation.md).
 */
export const POLICIES: Readonly<Record<KeyClass, RotationPolicy>> = {
  "approver-pq-leg": {
    maxAgeDays: 365, leadDays: 30, overlapDays: 14, cfoPasskey: true, witnessQuorum: 1, pqWitness: true,
    algorithms: ["ml-dsa-65", "ml-dsa-87"],
    what: "the CFO's post-quantum approval leg (src/passkey/pqLeg.ts): an ML-DSA WebAuthn credential bound to the hardware passkey",
  },
  notary: {
    maxAgeDays: 365, leadDays: 30, overlapDays: 7, cfoPasskey: true, witnessQuorum: 1, pqWitness: true,
    algorithms: ["ed25519+ml-dsa-65", "ed25519+ml-dsa-87"],
    what: "an approval notary's co-signing keys (notary/, src/notary/cosignature.ts): Ed25519 and ML-DSA, both must verify",
  },
  checkpoint: {
    maxAgeDays: 365, leadDays: 30, overlapDays: 30, cfoPasskey: false, witnessQuorum: 1, pqWitness: true,
    algorithms: ["ed25519+ml-dsa-65", "ed25519+ml-dsa-87"],
    what: "a company's audit checkpoint signing keys (src/audit/checkpoint.ts, src/audit/pq.ts): Ed25519 and ML-DSA, both must verify",
  },
  "byok-data-key": {
    maxAgeDays: 90, leadDays: 14, overlapDays: 30, cfoPasskey: false, witnessQuorum: 1, pqWitness: true,
    algorithms: ["aes-256-gcm"],
    what: "a company's data key under its own KMS key (cloud/src/envelope.ts, BYOK v3): AES-256, wrapped by the company's KEK",
  },
};

export const DAY_MS = 86_400_000;

/** SHA-256 of a class's rule, as every rotation event of that class names it. */
export function policySha256(cls: KeyClass, p: RotationPolicy = POLICIES[cls]): string {
  const body = JSON.stringify({ cls, maxAgeDays: p.maxAgeDays, leadDays: p.leadDays, overlapDays: p.overlapDays, cfoPasskey: p.cfoPasskey, witnessQuorum: p.witnessQuorum, pqWitness: p.pqWitness, algorithms: p.algorithms });
  return createHash("sha256").update(`purser.key-rotation.policy/v1\n${body}`).digest("hex");
}

/**
 * Why `next` may not replace `prev` for this class, or null. In this order, so the reason names what is wrong first:
 * an unknown algorithm; a post-quantum key replaced by a classical-only one (downgrade); a lower category (downgrade);
 * another family; an algorithm the class's policy does not list.
 */
export function algorithmRefusal(cls: KeyClass, prev: string, next: string, p: RotationPolicy = POLICIES[cls]): string | null {
  const a = Object.hasOwn(ALGORITHMS, prev) ? ALGORITHMS[prev] : undefined;
  const b = Object.hasOwn(ALGORITHMS, next) ? ALGORITHMS[next] : undefined;
  if (!a) return `the old key's algorithm ${JSON.stringify(prev.slice(0, 40))} is not one rotation knows`;
  if (!b) return `the new key's algorithm ${JSON.stringify(next.slice(0, 40))} is not one rotation knows`;
  if (a.pq && !b.pq) return `downgrade: a post-quantum ${prev} key is replaced only by a post-quantum key of the same level or higher, never by classical-only ${next}`;
  if (b.category < a.category) return `downgrade: ${next} (NIST category ${b.category}) is below ${prev} (category ${a.category}); a key is replaced only by one of the same level or higher`;
  if (a.family !== b.family) return `a ${a.family} key is not replaced by a ${b.family} key (${prev} -> ${next})`;
  if (!p.algorithms.includes(next)) return `${next} is not an algorithm a ${cls} key may have (${p.algorithms.join(", ")})`;
  return null;
}
