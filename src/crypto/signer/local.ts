// The local providers (docs/security/key-custody.md): what Purser does today, behind the Signer interface.
//
// - localKeyProvider: a private key in this process (a PEM key file, mode 0600, like PURSER_CHECKPOINT_KEY_FILE; or a
//   key derived from a Worker secret). Ed25519 or ECDSA P-256. The key is whole here: the provider adds no custody,
//   only the same checks every provider gets.
// - localMlDsaProvider: an ML-DSA secret key in this process (the hybrid checkpoint's ML-DSA-65 half, derived from the
//   Ed25519 seed by src/audit/pq.ts). Deterministic signing, as pq.ts signs.
// - frostQuorumProvider: a FROST quorum (src/crypto/frost/): t custodians each hold a share, and the Ed25519 key never
//   exists whole. Each participant is a handle (here, in process; in production, the custodian's own device, reached
//   over an authenticated channel); the provider coordinates the two rounds and aggregates.

import { createPrivateKey, createPublicKey, sign as nodeSign, type KeyObject } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { aggregate, commit, type Commitment, type GroupInfo, type KeyShare, type SignatureShare, type SigningNonces, type SigningPackage, sign as frostSign, wipeKeyShare } from "../frost/frost.js";
import { rawFromSpki, sha256Hex, SignerError, type ProviderKey, type ProviderSignature, type SignatureAlgorithm, type SignatureProvider, type SignOptions } from "./signer.js";

/** A private key in this process: a KeyObject, or a PEM file that only its owner can read. */
export function localKeyProvider(source: { key: KeyObject; keyId: string } | { file: string }): SignatureProvider {
  let key: KeyObject, keyId: string;
  if ("file" in source) {
    if (!existsSync(source.file)) throw new SignerError("bad_config", `${source.file} does not exist`);
    if (process.platform !== "win32" && (statSync(source.file).mode & 0o077) !== 0) throw new SignerError("bad_config", `${source.file} can be read by others; chmod 600 it`);
    try { key = createPrivateKey(readFileSync(source.file)); } catch { throw new SignerError("bad_config", `${source.file} is not a PEM private key`); }
    keyId = `file:${source.file}`;
  } else ({ key, keyId } = source);
  let algorithm: SignatureAlgorithm;
  if (key.asymmetricKeyType === "ed25519") algorithm = "ed25519";
  else if (key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1") algorithm = "ecdsa-p256-sha256";
  else throw new SignerError("bad_config", `a local key must be Ed25519 or P-256, not ${key.asymmetricKeyType ?? "unknown"}`);
  const publicKey = rawFromSpki(algorithm, new Uint8Array(createPublicKey(key).export({ format: "der", type: "spki" })));
  return {
    name: "local key file",
    describe: async (): Promise<ProviderKey> => ({ algorithm, keyId, publicKey }),
    signRaw: async (message: Uint8Array): Promise<ProviderSignature> => ({
      signature: new Uint8Array(algorithm === "ed25519" ? nodeSign(null, message, key) : nodeSign("sha256", message, { key, dsaEncoding: "der" })),
      algorithm, keyId,
    }),
  };
}

const ML_DSA = { "ml-dsa-44": ml_dsa44, "ml-dsa-65": ml_dsa65, "ml-dsa-87": ml_dsa87 } as const;

/** An ML-DSA secret key in this process (FIPS 204), signing deterministically with the caller's context string. */
export function localMlDsaProvider(algorithm: keyof typeof ML_DSA, secretKey: Uint8Array, publicKey: Uint8Array): SignatureProvider {
  const keyId = `local:${algorithm}:${sha256Hex(publicKey).slice(0, 16)}`;
  return {
    name: "local ML-DSA key",
    describe: async () => ({ algorithm, keyId, publicKey }),
    signRaw: async (message: Uint8Array, o: SignOptions): Promise<ProviderSignature> => ({
      signature: ML_DSA[algorithm].sign(message, secretKey, { context: o.context ?? new Uint8Array(0), extraEntropy: false }),
      algorithm, keyId,
    }),
  };
}

// --- A FROST quorum ----------------------------------------------------------------------------------------------------

/** One custodian, as the coordinator reaches them. Its key share never leaves it. */
export interface FrostParticipantHandle {
  readonly id: number;
  /** Round one, bound to the message: the custodian's device makes and keeps the nonces. */
  commit(message: Uint8Array): Promise<Commitment>;
  /** Round two: the custodian checks the package (src/crypto/frost/frost.ts sign) and signs once. */
  sign(pkg: SigningPackage): Promise<SignatureShare>;
}

/** A participant in this process (tests, a drill): holds its share and one round's nonces at a time. */
export function inProcessParticipant(share: KeyShare): FrostParticipantHandle & { wipe(): void } {
  let pending: SigningNonces | null = null;
  return {
    id: share.id,
    commit: async (message) => {
      pending = commit(share, message);
      return pending.commitment;
    },
    sign: async (pkg) => {
      if (!pending) throw new SignerError("provider_error", `participant ${share.id} has no commitment outstanding`);
      const n = pending;
      pending = null;
      return frostSign(share, n, pkg);
    },
    wipe: () => wipeKeyShare(share),
  };
}

/** The coordinator: asks t of the reachable participants to sign, and aggregates. keyId "frost:<group key id>". */
export function frostQuorumProvider(group: GroupInfo, participants: readonly FrostParticipantHandle[]): SignatureProvider {
  const keyId = `frost:${sha256Hex(group.groupPublicKey).slice(0, 16)}`;
  return {
    name: "FROST quorum",
    describe: async () => ({ algorithm: "ed25519", keyId, publicKey: group.groupPublicKey }),
    signRaw: async (message: Uint8Array): Promise<ProviderSignature> => {
      const chosen = [...participants].sort((a, b) => a.id - b.id).slice(0, group.minParticipants);
      if (chosen.length < group.minParticipants) throw new SignerError("provider_error", `${chosen.length} participant(s) reachable; ${group.minParticipants} of ${group.maxParticipants} must sign`);
      const commitments = await Promise.all(chosen.map((p) => p.commit(message)));
      const pkg: SigningPackage = { groupPublicKey: group.groupPublicKey, message, commitments: commitments.sort((a, b) => a.id - b.id) };
      const shares = await Promise.all(chosen.map((p) => p.sign(pkg)));
      return { signature: aggregate(group, pkg, shares), algorithm: "ed25519", keyId };
    },
  };
}
