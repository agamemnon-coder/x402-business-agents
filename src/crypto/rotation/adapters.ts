// The four classes' keys, as the rotation engine (./engine.ts) asks for them. Each adapter makes a new key so that a
// crash between asking and recording can be recovered exactly (find), and proves with the keys it holds.
//
//   checkpoint, notary   hybrid Ed25519 + ML-DSA keys DERIVED from the host's root secret and the rotation id
//                        (HKDF-SHA-256, salt "purser.key-rotation/v1", info "<class>/<rotation id>/<algorithm>"), as
//                        Purser Cloud already derives each company's checkpoint key from its Worker secret: no new
//                        secret is stored anywhere, and the key a retry makes is the key the first attempt made.
//   byok-data-key        a fresh AES-256 data key from the company's own KMS (src/crypto/kek/), wrapped by its KEK; only
//                        the wrapping is kept. A data key the KMS made but no row recorded (a crash in between) wraps
//                        nothing and is simply never used: the retry asks for another.
//   approver-pq-leg      made on the CFO's device (an ML-DSA WebAuthn credential): no make(); the leg module verifies the
//                        new credential and hands it to prepareRotation, and the person's signatures to completeRotation.

import { hkdfSync } from "node:crypto";
import type { Kek, KekContext } from "../kek/kek.js";
import { dataKeyIdOf, hybridKeyFromSeed, hybridProof, kmsMacProof, levelOfAlgorithm, type HybridKey, type KeyDescriptor } from "./event.js";
import type { ClassAdapter, NewKey } from "./engine.js";
import type { KeyClass } from "./policy.js";

/** A hybrid key derived from the root secret for a rotation: the same inputs always give the same key. */
export function derivedHybridKey(root: Uint8Array, cls: KeyClass, rotationId: string, algorithm: "ed25519+ml-dsa-65" | "ed25519+ml-dsa-87"): HybridKey {
  if (root.length < 32) throw new Error("a rotation root secret is at least 32 bytes");
  const seed = new Uint8Array(hkdfSync("sha256", root, "purser.key-rotation/v1", `${cls}/${rotationId}/${algorithm}`, 32));
  return hybridKeyFromSeed(seed, algorithm);
}

/**
 * Checkpoint or notary keys: derived from `root` (the host's root secret, e.g. what PURSER_CLOUD_CHECKPOINT_KEY derives
 * from) and the rotation id. `held` are the keys the host has now (the first one it registered, by its own derivation),
 * by key id: the old key's proof is made with it.
 */
export function derivedHybridAdapter(cls: "checkpoint" | "notary", root: Uint8Array, held: Map<string, HybridKey>, onActivate?: (k: HybridKey) => void): ClassAdapter {
  const keep = (k: HybridKey) => { held.set(k.descriptor.key_id, k); return k; };
  return {
    async make({ rotationId, algorithm }) {
      if (!levelOfAlgorithm(algorithm)) throw new Error(`a ${cls} key is a hybrid (ed25519+ml-dsa-65 or -87), not ${algorithm}`);
      const k = keep(derivedHybridKey(root, cls, rotationId, algorithm as "ed25519+ml-dsa-65"));
      return { descriptor: k.descriptor, label: rotationId };
    },
    // Derived: the key for this rotation id is the one the first attempt made, recomputed (never a second key).
    async find({ rotationId, algorithm }) {
      if (!levelOfAlgorithm(algorithm)) return null;
      const k = keep(derivedHybridKey(root, cls, rotationId, algorithm as "ed25519+ml-dsa-65"));
      return { descriptor: k.descriptor, label: rotationId };
    },
    async prove(d, hash) {
      const k = held.get(d.key_id);
      return k ? hybridProof(k, hash) : null;
    },
    activate(e) {
      const k = held.get(e.new.key_id);
      if (k) onActivate?.(k);
    },
  };
}

/** What a data key's descriptor needs: its wrapping (public_key) and the KEK's 8-character reference. */
export interface WrappedDataKey { descriptor: KeyDescriptor }

/**
 * A company's data keys under its own KMS. `kekFor(kref)` gives the KEK a data key was wrapped under (the current
 * one, or the previous one while the company rotates its KEK); `ctx` binds every data key to the company and to the
 * purpose "key-rotation", so a rotation's data key never opens a sealed value and no sealed value's data key is one.
 */
export function kmsDataKeyAdapter(kek: Kek, kref: string, ctx: KekContext, kekFor: (kref: string) => Kek | null = (r) => (r === kref ? kek : null)): ClassAdapter {
  const unwrap = async (d: KeyDescriptor): Promise<Uint8Array> => {
    const k = d.kref ? kekFor(d.kref) : null;
    if (!k) throw new Error(`no KEK ${d.kref ?? "(none named)"} for this company`);
    return k.unwrap(new Uint8Array(Buffer.from(d.public_key, "base64url")), ctx);
  };
  return {
    async make({ rotationId }): Promise<NewKey> {
      const dk = await kek.generateDataKey(ctx);
      try {
        const wrapped = Buffer.from(dk.wrapped).toString("base64url");
        return { descriptor: { key_id: dataKeyIdOf(wrapped), algorithm: "aes-256-gcm", public_key: wrapped, kref }, label: rotationId };
      } finally { dk.plaintext.fill(0); }
    },
    async find() { return null; },
    async prove(d, hash) {
      const key = await unwrap(d);
      try { return kmsMacProof(key, hash); } finally { key.fill(0); }
    },
    unwrap,
  };
}

/** An approver's ML-DSA leg: nothing is made or proved here; the leg module and the CFO do it (src/passkey/pqLegRotation.ts). */
export const legAdapter = (onActivate?: ClassAdapter["activate"]): ClassAdapter => ({ ...(onActivate ? { activate: onActivate } : {}) });
