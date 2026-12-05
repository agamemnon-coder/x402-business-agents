// Purser's own long-lived signing keys in a KMS or an HSM (controls B4, 5 Dec 2026; docs/security/key-custody.md): the
// hybrid pair that signs Purser's evidence records, an Ed25519 key and an ML-DSA-65 key, opened from configuration
// behind the pluggable Signer (./signer.ts). The owner picks the custodian; the software key (a key file on the runner,
// a key derived from a Worker secret in Purser Cloud) stays the default, and a test never reaches a KMS:
//
//   PURSER_SIGNER                software (default) | aws-kms | gcp-kms | pkcs11
//   PURSER_SIGNER_ED25519_KEY    the Ed25519 key: an AWS KMS key ARN (ECC_NIST_EDWARDS25519), a Cloud KMS key version
//                                (EC_SIGN_ED25519), or an RFC 7512 PKCS#11 URI (CKK_EC_EDWARDS)
//   PURSER_SIGNER_ML_DSA_KEY     the ML-DSA-65 key: an AWS KMS key ARN (ML_DSA_65), a Cloud KMS key version
//                                (PQ_SIGN_ML_DSA_65_EXTERNAL_MU), or a PKCS#11 URI (CKK_ML_DSA, CKP_ML_DSA_65)
//   PURSER_SIGNER_ED25519_SHA256, PURSER_SIGNER_ML_DSA_SHA256
//                                optional: the SHA-256 (hex) of each raw public key, pinned once known; a KMS that
//                                answers with another key is refused (public_key_mismatch)
//
// Each key is opened with openSigner: its published public key must be of the expected algorithm and id (and pinned
// key, when given), and every signature it returns is verified here under that key before it is used. Nothing here is a
// secret: the credentials to reach the KMS come from the caller (an IAM role's, a Worker secret, a token), and a
// PKCS#11 session from the deployment's own native binding (./pkcs11.ts: Purser ships none).
// No static import of ML-DSA code here (./signer.ts loads it on first use), so a Worker can use this file.

import { awsKmsProvider, type AwsCredentials, type Fetch } from "./awsKms.js";
import { gcpKmsProvider } from "./gcpKms.js";
import { pkcs11Provider, type Pkcs11Session } from "./pkcs11.js";
import { openSigner, SignerError, type SignatureAlgorithm, type SignatureProvider, type Signer } from "./signer.js";

export const SIGNER_PROVIDERS = ["software", "aws-kms", "gcp-kms", "pkcs11"] as const;
export type SignerProviderName = (typeof SIGNER_PROVIDERS)[number];

/** Which custodian holds the hybrid pair, and which keys; "software" carries no key names (the caller's own key signs). */
export interface HybridSignerConfig {
  provider: SignerProviderName;
  ed25519Key?: string;
  mlDsaKey?: string;
  ed25519Sha256?: string;
  mlDsaSha256?: string;
}

/** How the caller reaches the custodian: credentials and transport, never in a file of this repository. */
export interface SignerAccess {
  aws?: { credentials: () => Promise<AwsCredentials>; endpoint?: (region: string) => string };
  gcp?: { accessToken: () => Promise<string>; endpoint?: string };
  /** Opens a logged-in session on the token for a key's PKCS#11 URI (the deployment's native binding). */
  pkcs11?: (uri: string) => Promise<Pkcs11Session>;
  fetch?: Fetch;
  now?: () => Date;
}

/** The hybrid pair as opened: each a checked Signer. */
export interface HybridSigner {
  provider: Exclude<SignerProviderName, "software">;
  ed25519: Signer;
  mlDsa65: Signer;
}

const HEX64 = /^[0-9a-f]{64}$/;

/**
 * The configuration in an environment (process.env, or a Worker's bindings): null when PURSER_SIGNER is unset or
 * "software". Throws SignerError bad_config on a provider it does not know or a key that is missing, naming the setting.
 */
export function hybridSignerConfig(env: Record<string, string | undefined>): HybridSignerConfig | null {
  const provider = (env.PURSER_SIGNER ?? "").trim() || "software";
  if (!(SIGNER_PROVIDERS as readonly string[]).includes(provider)) throw new SignerError("bad_config", `PURSER_SIGNER is ${provider.slice(0, 20)}, not one of ${SIGNER_PROVIDERS.join(", ")}`);
  if (provider === "software") return null;
  const ed = env.PURSER_SIGNER_ED25519_KEY?.trim();
  const pq = env.PURSER_SIGNER_ML_DSA_KEY?.trim();
  if (!ed || !pq) throw new SignerError("bad_config", `PURSER_SIGNER is ${provider}: set PURSER_SIGNER_ED25519_KEY and PURSER_SIGNER_ML_DSA_KEY to its two keys`);
  const pin = (name: string): string | undefined => {
    const v = env[name]?.trim().toLowerCase();
    if (v && !HEX64.test(v)) throw new SignerError("bad_config", `${name} is not a SHA-256 in hex`);
    return v || undefined;
  };
  const e = pin("PURSER_SIGNER_ED25519_SHA256"), m = pin("PURSER_SIGNER_ML_DSA_SHA256");
  return { provider: provider as SignerProviderName, ed25519Key: ed, mlDsaKey: pq, ...(e ? { ed25519Sha256: e } : {}), ...(m ? { mlDsaSha256: m } : {}) };
}

function providerFor(cfg: HybridSignerConfig, keyName: string, algorithm: SignatureAlgorithm, access: SignerAccess): Promise<SignatureProvider> | SignatureProvider {
  if (cfg.provider === "aws-kms") {
    if (!access.aws) throw new SignerError("bad_config", "PURSER_SIGNER is aws-kms, and no AWS credentials are configured to reach it");
    const region = /^arn:aws[a-z-]*:kms:([a-z0-9-]+):/.exec(keyName)?.[1] ?? "";
    return awsKmsProvider({ keyArn: keyName, region, credentials: access.aws.credentials, ...(access.fetch ? { fetch: access.fetch } : {}), ...(access.now ? { now: access.now } : {}), ...(access.aws.endpoint ? { endpoint: access.aws.endpoint(region) } : {}) });
  }
  if (cfg.provider === "gcp-kms") {
    if (!access.gcp) throw new SignerError("bad_config", "PURSER_SIGNER is gcp-kms, and no Cloud KMS access token is configured to reach it");
    return gcpKmsProvider({ keyVersion: keyName, algorithm: algorithm === "ed25519" ? "EC_SIGN_ED25519" : "PQ_SIGN_ML_DSA_65_EXTERNAL_MU", accessToken: access.gcp.accessToken, ...(access.fetch ? { fetch: access.fetch } : {}), ...(access.gcp.endpoint ? { endpoint: access.gcp.endpoint } : {}) });
  }
  if (cfg.provider === "pkcs11") {
    const open = access.pkcs11;
    if (!open) throw new SignerError("bad_config", "PURSER_SIGNER is pkcs11, and no PKCS#11 session can be opened (PURSER_PKCS11_MODULE: the deployment's binding)");
    return open(keyName).then((s) => {
      if (s.uri !== keyName) throw new SignerError("key_id_mismatch", `the PKCS#11 binding opened ${s.uri.slice(0, 80)}, not ${keyName.slice(0, 80)}`);
      return pkcs11Provider(s, { hedge: "CKH_DETERMINISTIC_REQUIRED" });
    });
  }
  throw new SignerError("bad_config", "the software key is the caller's own; nothing to open");
}

/**
 * Opens the configured pair: the Ed25519 key and the ML-DSA-65 key, each checked against what was configured and
 * pinned. Throws SignerError (bad_config, algorithm_mismatch, key_id_mismatch, public_key_mismatch, provider_error).
 */
export async function openHybridSigner(cfg: HybridSignerConfig, access: SignerAccess): Promise<HybridSigner> {
  if (cfg.provider === "software" || !cfg.ed25519Key || !cfg.mlDsaKey) throw new SignerError("bad_config", "a KMS or HSM signer names its provider and both keys");
  const ed = await openSigner(await providerFor(cfg, cfg.ed25519Key, "ed25519", access), { algorithm: "ed25519", keyId: cfg.ed25519Key, ...(cfg.ed25519Sha256 ? { publicKeySha256: cfg.ed25519Sha256 } : {}) });
  const pq = await openSigner(await providerFor(cfg, cfg.mlDsaKey, "ml-dsa-65", access), { algorithm: "ml-dsa-65", keyId: cfg.mlDsaKey, ...(cfg.mlDsaSha256 ? { publicKeySha256: cfg.mlDsaSha256 } : {}) });
  return { provider: cfg.provider, ed25519: ed, mlDsa65: pq };
}

const enc = new TextEncoder();
const b64u = (u: Uint8Array): string => Buffer.from(u).toString("base64url");

/**
 * A record's canonical text signed by both halves, as Purser's hybrid records carry them: Ed25519 over the UTF-8 bytes,
 * ML-DSA-65 over the same bytes under the record's FIPS 204 context string (src/audit/pq.ts PQ_CONTEXT). base64url.
 */
export async function signHybrid(s: HybridSigner, message: string, context: string): Promise<{ sig: string; pq_sig: string }> {
  const bytes = enc.encode(message);
  const [sig, pq] = await Promise.all([s.ed25519.sign(bytes), s.mlDsa65.sign(bytes, { context: enc.encode(context) })]);
  return { sig: b64u(sig), pq_sig: b64u(pq) };
}

/** The pair's raw public keys, base64url, as Purser's records name them. */
export const hybridPublicKeys = (s: HybridSigner): { ed25519: string; ml_dsa_65: string } => ({ ed25519: b64u(s.ed25519.publicKey), ml_dsa_65: b64u(s.mlDsa65.publicKey) });

/**
 * How the runner reaches the configured custodian from its own environment (never a file of this repository):
 * AWS KMS with the standard AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and AWS_SESSION_TOKEN (an IAM role's temporary
 * credentials); Cloud KMS with the runtime's metadata server (a service account on Cloud Run, GCE or GKE); PKCS#11
 * through the deployment's own binding, a module at PURSER_PKCS11_MODULE that exports openSession(uri).
 */
export function runnerSignerAccess(env: Record<string, string | undefined>): SignerAccess {
  const access: SignerAccess = {};
  const id = env.AWS_ACCESS_KEY_ID, secret = env.AWS_SECRET_ACCESS_KEY, token = env.AWS_SESSION_TOKEN;
  if (id && secret) access.aws = { credentials: async () => ({ accessKeyId: id, secretAccessKey: secret, ...(token ? { sessionToken: token } : {}) }) };
  access.gcp = { accessToken: (() => { let t: (() => Promise<string>) | null = null; return async () => { if (!t) { const { metadataAccessToken } = await import("./gcpKms.js"); t = metadataAccessToken(); } return t(); }; })() };
  const mod = env.PURSER_PKCS11_MODULE;
  if (mod) {
    access.pkcs11 = async (uri) => {
      const m = await import(mod) as { openSession?: (uri: string) => Promise<Pkcs11Session> };
      if (typeof m.openSession !== "function") throw new SignerError("bad_config", "PURSER_PKCS11_MODULE exports no openSession(uri)");
      return m.openSession(uri);
    };
  }
  return access;
}
