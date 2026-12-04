// Google Cloud KMS as a signature provider (docs/security/key-custody.md, "Google Cloud KMS"): the key is created in
// and never leaves Cloud KMS; Purser sends a message (or its digest, or ML-DSA's mu) and gets a signature. Against the
// REST API directly (cryptoKeyVersions.asymmetricSign and .getPublicKey, https://docs.cloud.google.com/kms/docs/
// reference/rest/v1/projects.locations.keyRings.cryptoKeys.cryptoKeyVersions, read 4 Dec 2026), authenticated the way
// Google's APIs are: an OAuth 2.0 access token (scope cloudkms or cloud-platform) from the caller, e.g. the metadata
// server of the Cloud Run service or VM it runs as (metadataAccessToken below); never a key file in the repository.
// Tested only against a fake (test/fakes/gcpKms.ts): no network, no real credential.
//
// Algorithms (https://docs.cloud.google.com/kms/docs/algorithms, read 4 Dec 2026): EC_SIGN_ED25519 (PureEdDSA, raw
// data; software protection level only), EC_SIGN_P256_SHA256 (digest; every protection level), PQ_SIGN_ML_DSA_44/65/87
// (pure ML-DSA over raw data: an empty context string, as no context parameter is documented) and their _EXTERNAL_MU
// variants (Digest.externalMu: mu computed here, so Purser's FIPS 204 context strings are kept). Post-quantum keys:
// software protection level only, generally available since July 2026 (Google's announcement).
//
// Integrity, as Google recommends: the request carries a CRC32C of what is signed, the answer must say it was
// checked (verifiedDataCrc32c / verifiedDigestCrc32c) and carry a CRC32C of the signature that matches, and the key
// version it names must be the one asked; the public key's CRC32C is checked too. Then openSigner verifies the
// signature itself (signer.ts).

import { createHash } from "node:crypto";
import { z } from "zod";
import type { Fetch } from "./awsKms.js";
import { externalMu, rawFromPem, SignerError, type ProviderSignature, type SignatureAlgorithm, type SignatureProvider, type SignOptions } from "./signer.js";

// --- CRC32C (Castagnoli), as Cloud KMS checks it -----------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC32C of the bytes (RFC 3720 Appendix B.4; "123456789" gives 0xE3069283). */
export function crc32c(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// --- The provider ------------------------------------------------------------------------------------------------------

type Mode = "data" | "digest-sha256" | "external-mu";
const ALGORITHMS = {
  EC_SIGN_ED25519: { algorithm: "ed25519", mode: "data", pq: false },
  EC_SIGN_P256_SHA256: { algorithm: "ecdsa-p256-sha256", mode: "digest-sha256", pq: false },
  PQ_SIGN_ML_DSA_44: { algorithm: "ml-dsa-44", mode: "data", pq: true },
  PQ_SIGN_ML_DSA_65: { algorithm: "ml-dsa-65", mode: "data", pq: true },
  PQ_SIGN_ML_DSA_87: { algorithm: "ml-dsa-87", mode: "data", pq: true },
  PQ_SIGN_ML_DSA_44_EXTERNAL_MU: { algorithm: "ml-dsa-44", mode: "external-mu", pq: true },
  PQ_SIGN_ML_DSA_65_EXTERNAL_MU: { algorithm: "ml-dsa-65", mode: "external-mu", pq: true },
  PQ_SIGN_ML_DSA_87_EXTERNAL_MU: { algorithm: "ml-dsa-87", mode: "external-mu", pq: true },
} as const satisfies Record<string, { algorithm: SignatureAlgorithm; mode: Mode; pq: boolean }>;
export type GcpSigningAlgorithm = keyof typeof ALGORITHMS;

const int64 = z.union([z.string().regex(/^\d{1,20}$/), z.number().int().nonnegative()]).transform((v) => Number(v));
const b64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/);
const PublicKeyOut = z.object({
  name: z.string().optional(), algorithm: z.string(), pem: z.string().optional(), pemCrc32c: int64.optional(),
  publicKey: z.object({ data: b64, crc32cChecksum: int64 }).optional(), publicKeyFormat: z.string().optional(), protectionLevel: z.string().optional(),
});
const SignOut = z.object({
  name: z.string(), signature: b64, signatureCrc32c: int64, verifiedDataCrc32c: z.boolean().optional(), verifiedDigestCrc32c: z.boolean().optional(),
  protectionLevel: z.string().optional(),
});

export interface GcpKmsOptions {
  /** projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k>/cryptoKeyVersions/<v>: a version, as Cloud KMS signs with one. */
  keyVersion: string;
  /**
   * The key version's Cloud KMS algorithm, as configured (e.g. PQ_SIGN_ML_DSA_65_EXTERNAL_MU): it decides the public
   * key format to ask for (NIST_PQC for a post-quantum key, which Cloud KMS refuses to give as PEM), and a key of any
   * other algorithm is refused (algorithm_mismatch).
   */
  algorithm: GcpSigningAlgorithm;
  accessToken: () => Promise<string>;
  fetch?: Fetch;
  /** Default https://cloudkms.googleapis.com. */
  endpoint?: string;
}

export function gcpKmsProvider(o: GcpKmsOptions): SignatureProvider {
  if (!/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/keyRings\/[A-Za-z0-9_-]+\/cryptoKeys\/[A-Za-z0-9_-]+\/cryptoKeyVersions\/\d+$/.test(o.keyVersion)) {
    throw new SignerError("bad_config", "keyVersion must be a CryptoKeyVersion resource name (projects/…/cryptoKeyVersions/<n>)");
  }
  const base = new URL(o.endpoint ?? "https://cloudkms.googleapis.com");
  if (base.protocol !== "https:") throw new SignerError("bad_config", "the Cloud KMS endpoint must be https");
  const doFetch: Fetch = o.fetch ?? ((url, init) => fetch(url, init));
  let mode: { algorithm: SignatureAlgorithm; mode: Mode } | null = null;
  let publicKey: Uint8Array | null = null;

  async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    const token = await o.accessToken();
    const res = await doFetch(new URL(path, base).href, {
      method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (res.status !== 200) {
      let status = "no status";
      try { status = String((JSON.parse(text) as { error?: { status?: unknown } }).error?.status ?? status).slice(0, 60); } catch { /* not JSON */ }
      throw new SignerError("provider_error", `Cloud KMS ${path.endsWith(":asymmetricSign") ? "asymmetricSign" : "getPublicKey"} answered ${res.status} (${status})`);
    }
    try { return JSON.parse(text); } catch { throw new SignerError("provider_error", "Cloud KMS answered something that is not JSON"); }
  }

  return {
    name: "Google Cloud KMS",
    async describe() {
      const alg = (ALGORITHMS as Record<string, { algorithm: SignatureAlgorithm; mode: Mode; pq: boolean } | undefined>)[o.algorithm];
      if (!alg) throw new SignerError("bad_config", `Purser does not sign with the Cloud KMS algorithm ${String(o.algorithm)}`);
      const r = PublicKeyOut.safeParse(await call("GET", `/v1/${o.keyVersion}/publicKey${alg.pq ? "?publicKeyFormat=NIST_PQC" : ""}`));
      if (!r.success) throw new SignerError("provider_error", "Cloud KMS getPublicKey answered something that is not a public key");
      if (r.data.algorithm !== o.algorithm) throw new SignerError("algorithm_mismatch", `Cloud KMS key ${o.keyVersion} is ${r.data.algorithm}, not the configured ${o.algorithm}`);
      if (r.data.name !== undefined && r.data.name !== o.keyVersion) throw new SignerError("key_id_mismatch", `Cloud KMS answered with the public key of ${r.data.name}, not ${o.keyVersion}`);
      let raw: Uint8Array;
      if (alg.pq) {
        const pk = r.data.publicKey;
        if (!pk || (r.data.publicKeyFormat !== undefined && r.data.publicKeyFormat !== "NIST_PQC")) throw new SignerError("bad_public_key", "Cloud KMS gave no NIST_PQC public key");
        raw = new Uint8Array(Buffer.from(pk.data, "base64"));
        if (crc32c(raw) !== pk.crc32cChecksum) throw new SignerError("integrity_check_failed", "the public key's CRC32C does not match: discarded");
      } else {
        if (!r.data.pem) throw new SignerError("bad_public_key", "Cloud KMS gave no PEM public key");
        if (r.data.pemCrc32c !== undefined && crc32c(new TextEncoder().encode(r.data.pem)) !== r.data.pemCrc32c) throw new SignerError("integrity_check_failed", "the public key's CRC32C does not match: discarded");
        raw = rawFromPem(alg.algorithm, r.data.pem);
      }
      mode = { algorithm: alg.algorithm, mode: alg.mode };
      publicKey = raw;
      return { algorithm: alg.algorithm, keyId: r.data.name ?? o.keyVersion, publicKey: raw };
    },
    async signRaw(message: Uint8Array, s: SignOptions & { algorithm: SignatureAlgorithm }): Promise<ProviderSignature> {
      if (!mode || !publicKey) throw new SignerError("bad_config", "describe() the key before signing (openSigner does)");
      let body: Record<string, unknown>;
      let checked: "verifiedDataCrc32c" | "verifiedDigestCrc32c";
      if (mode.mode === "data") {
        if (s.context?.length) throw new SignerError("context_unsupported", `Cloud KMS signs pure ${mode.algorithm} with an empty context; use the _EXTERNAL_MU key algorithm to keep the context string`);
        body = { data: Buffer.from(message).toString("base64"), dataCrc32c: String(crc32c(message)) };
        checked = "verifiedDataCrc32c";
      } else {
        const digest = mode.mode === "digest-sha256" ? new Uint8Array(createHash("sha256").update(message).digest()) : externalMu(publicKey, message, s.context);
        body = { digest: { [mode.mode === "digest-sha256" ? "sha256" : "externalMu"]: Buffer.from(digest).toString("base64") }, digestCrc32c: String(crc32c(digest)) };
        checked = "verifiedDigestCrc32c";
      }
      const r = SignOut.safeParse(await call("POST", `/v1/${o.keyVersion}:asymmetricSign`, body));
      if (!r.success) throw new SignerError("provider_error", "Cloud KMS asymmetricSign answered something that is not a signature");
      if (r.data[checked] !== true) throw new SignerError("integrity_check_failed", `Cloud KMS did not confirm the request's CRC32C (${checked}): discarded`);
      const signature = new Uint8Array(Buffer.from(r.data.signature, "base64"));
      if (crc32c(signature) !== r.data.signatureCrc32c) throw new SignerError("integrity_check_failed", "the signature's CRC32C does not match: discarded");
      return { signature, algorithm: mode.algorithm, keyId: r.data.name };
    },
  };
}

/**
 * An access token from the metadata server of the Google Cloud runtime this runs on (Cloud Run, GCE, GKE with Workload
 * Identity): the service account's own, short-lived, never stored. Cached until a minute before it expires.
 */
export function metadataAccessToken(doFetch: Fetch = (url, init) => fetch(url, init), now: () => number = Date.now): () => Promise<string> {
  let cached: { token: string; until: number } | null = null;
  const Token = z.object({ access_token: z.string().min(10).max(4096), expires_in: z.number().int().positive(), token_type: z.literal("Bearer") });
  return async () => {
    if (cached && now() < cached.until) return cached.token;
    const res = await doFetch("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", { method: "GET", headers: { "metadata-flavor": "Google" } });
    const r = res.status === 200 ? Token.safeParse(JSON.parse(await res.text())) : null;
    if (!r?.success) throw new SignerError("provider_error", `the metadata server gave no access token (${res.status})`);
    cached = { token: r.data.access_token, until: now() + (r.data.expires_in - 60) * 1000 };
    return cached.token;
  };
}
