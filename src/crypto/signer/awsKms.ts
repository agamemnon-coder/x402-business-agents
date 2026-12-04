// AWS KMS as a signature provider (docs/security/key-custody.md, "AWS KMS"): the private key is created in and never
// leaves AWS KMS (FIPS 140-3 Security Level 3 HSMs, per AWS's ML-DSA documentation); Purser sends a message and gets a
// signature. Against the REST (JSON 1.1) API directly, as the AWS docs describe it, with requests signed by Signature
// Version 4 (https://docs.aws.amazon.com/IAM/latest/UserGuide/create-signed-request.html); no SDK dependency.
// Tested only against a fake (test/fakes/awsKms.ts): no network, no real credential, ever.
//
// Key specs and signing algorithms (https://docs.aws.amazon.com/kms/latest/developerguide/asymmetric-key-specs.html,
// https://docs.aws.amazon.com/kms/latest/APIReference/API_Sign.html, read 4 Dec 2026):
// - ECC_NIST_EDWARDS25519 with ED25519_SHA_512 (pure Ed25519, MessageType RAW, a message of at most 4096 bytes:
//   KMS's limit; ED25519_PH_SHA_512 is HashEdDSA, a different signature, never used here);
// - ECC_NIST_P256 with ECDSA_SHA_256 (DER signature, ANSI X9.62): sent as MessageType DIGEST of the SHA-256 computed
//   here, which is the same signature for any message length;
// - ML_DSA_44, ML_DSA_65, ML_DSA_87 with ML_DSA_SHAKE_256: sent as MessageType EXTERNAL_MU, the 64-byte mu of FIPS 204
//   computed here (externalMu in signer.ts) with Purser's context string. AWS documents that the result is the same
//   signature as RAW over the message; RAW alone signs with an empty context, which Purser's records do not use.
//
// Credentials come from the caller (an IAM role's temporary credentials: an instance profile, an ECS task role, IRSA),
// never from this file, a test or a log; the session token is signed with the request (x-amz-security-token).

import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import { externalMu, rawFromSpki, SignerError, type ProviderSignature, type SignatureAlgorithm, type SignatureProvider, type SignOptions } from "./signer.js";

export interface AwsCredentials { accessKeyId: string; secretAccessKey: string; sessionToken?: string }

/** What the provider sends a request through: globalThis.fetch in production, a fake in the tests. */
export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ status: number; text(): Promise<string> }>;

// --- Signature Version 4 ---------------------------------------------------------------------------------------------

const hex = (b: Uint8Array | Buffer) => Buffer.from(b).toString("hex");
const sha256 = (s: string | Uint8Array) => createHash("sha256").update(s).digest();
const hmac = (k: Uint8Array | string, s: string) => createHmac("sha256", k).update(s, "utf8").digest();

export interface SigV4Request {
  method: string;
  /** The canonical URI, already URI-encoded as the service wants it ("/" for KMS). */
  canonicalUri: string;
  /** The canonical query string ("" for none). */
  canonicalQuery?: string;
  /** The headers to sign (host among them); names in any case. */
  headers: Record<string, string>;
  body: string | Uint8Array;
  region: string;
  service: string;
  /** YYYYMMDDTHHMMSSZ, as x-amz-date carries it. */
  amzDate: string;
  credentials: AwsCredentials;
}

/** The Authorization header of a SigV4 request: canonical request, string to sign, derived key, signature. */
export function sigV4Authorization(r: SigV4Request): string {
  const lower = new Map(Object.entries(r.headers).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, " ")]));
  const names = [...lower.keys()].sort();
  if (!lower.has("host")) throw new SignerError("bad_config", "a SigV4 request signs its host header");
  const canonical = [r.method, r.canonicalUri, r.canonicalQuery ?? "", ...names.map((n) => `${n}:${lower.get(n)}`), "", names.join(";"), hex(sha256(r.body))].join("\n");
  const day = r.amzDate.slice(0, 8);
  const scope = `${day}/${r.region}/${r.service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", r.amzDate, scope, hex(sha256(canonical))].join("\n");
  let k: Buffer = hmac(`AWS4${r.credentials.secretAccessKey}`, day);
  for (const part of [r.region, r.service, "aws4_request"]) k = hmac(k, part);
  return `AWS4-HMAC-SHA256 Credential=${r.credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${hex(hmac(k, toSign))}`;
}

export const amzDateOf = (d: Date): string => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

// --- The provider ------------------------------------------------------------------------------------------------------

const KEY_SPECS: Record<string, { algorithm: SignatureAlgorithm; signing: string }> = {
  ECC_NIST_EDWARDS25519: { algorithm: "ed25519", signing: "ED25519_SHA_512" },
  ECC_NIST_P256: { algorithm: "ecdsa-p256-sha256", signing: "ECDSA_SHA_256" },
  ML_DSA_44: { algorithm: "ml-dsa-44", signing: "ML_DSA_SHAKE_256" },
  ML_DSA_65: { algorithm: "ml-dsa-65", signing: "ML_DSA_SHAKE_256" },
  ML_DSA_87: { algorithm: "ml-dsa-87", signing: "ML_DSA_SHAKE_256" },
};
const SIGNING_TO_ALGORITHM = (signing: string, keyAlgorithm: SignatureAlgorithm): SignatureAlgorithm | string =>
  signing === "ED25519_SHA_512" ? "ed25519" : signing === "ECDSA_SHA_256" ? "ecdsa-p256-sha256" : signing === "ML_DSA_SHAKE_256" && keyAlgorithm.startsWith("ml-dsa-") ? keyAlgorithm : `aws:${signing}`;

/** AWS KMS's Sign limit on a RAW message (API_Sign: "Messages can be 0-4096 bytes"). */
export const AWS_RAW_MAX = 4096;

const b64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/);
const GetPublicKeyOut = z.object({ KeyId: z.string().min(1).max(2048), KeySpec: z.string(), KeyUsage: z.string(), PublicKey: b64, SigningAlgorithms: z.array(z.string()).optional() });
const SignOut = z.object({ KeyId: z.string().min(1).max(2048), Signature: b64, SigningAlgorithm: z.string() });
const ErrorOut = z.object({ __type: z.string().max(200).optional() });

export interface AwsKmsOptions {
  /** The key's ARN (arn:aws:kms:<region>:<account>:key/<id>): KMS answers with the ARN, so an alias would never match. */
  keyArn: string;
  region: string;
  credentials: () => Promise<AwsCredentials>;
  fetch?: Fetch;
  /** Default https://kms.<region>.amazonaws.com (kms-fips.<region>.amazonaws.com for the FIPS endpoint). */
  endpoint?: string;
  now?: () => Date;
}

export function awsKmsProvider(o: AwsKmsOptions): SignatureProvider {
  if (!/^arn:aws[a-z-]*:kms:[a-z0-9-]+:\d{12}:key\/[A-Za-z0-9-]+$/.test(o.keyArn)) throw new SignerError("bad_config", "keyArn must be a KMS key ARN (arn:aws:kms:<region>:<account>:key/<id>), not an alias or a bare id");
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(o.region)) throw new SignerError("bad_config", `not an AWS region: ${o.region}`);
  const endpoint = new URL(o.endpoint ?? `https://kms.${o.region}.amazonaws.com/`);
  if (endpoint.protocol !== "https:") throw new SignerError("bad_config", "the KMS endpoint must be https");
  const doFetch: Fetch = o.fetch ?? ((url, init) => fetch(url, init));
  const now = o.now ?? (() => new Date());
  let keyAlgorithm: SignatureAlgorithm | null = null;
  let publicKey: Uint8Array | null = null;

  async function call(target: "GetPublicKey" | "Sign", payload: Record<string, unknown>): Promise<unknown> {
    const body = JSON.stringify(payload);
    const creds = await o.credentials();
    const amzDate = amzDateOf(now());
    const headers: Record<string, string> = {
      host: endpoint.host, "content-type": "application/x-amz-json-1.1", "x-amz-date": amzDate, "x-amz-target": `TrentService.${target}`,
      ...(creds.sessionToken ? { "x-amz-security-token": creds.sessionToken } : {}),
    };
    const authorization = sigV4Authorization({ method: "POST", canonicalUri: "/", headers, body, region: o.region, service: "kms", amzDate, credentials: creds });
    const { host: _host, ...sent } = headers;
    const res = await doFetch(endpoint.href, { method: "POST", headers: { ...sent, authorization }, body });
    const text = await res.text();
    let json: unknown;
    try { json = JSON.parse(text); } catch { json = null; }
    if (res.status !== 200) {
      const type = ErrorOut.safeParse(json).data?.__type?.split("#").pop() ?? "no error type";
      throw new SignerError("provider_error", `AWS KMS ${target} answered ${res.status} (${type})`);
    }
    return json;
  }

  return {
    name: "AWS KMS",
    async describe() {
      const r = GetPublicKeyOut.safeParse(await call("GetPublicKey", { KeyId: o.keyArn }));
      if (!r.success) throw new SignerError("provider_error", "AWS KMS GetPublicKey answered something that is not a public key");
      const spec = KEY_SPECS[r.data.KeySpec];
      if (!spec) throw new SignerError("algorithm_mismatch", `AWS KMS key ${r.data.KeyId} is ${r.data.KeySpec}, which Purser does not sign with`);
      if (r.data.KeyUsage !== "SIGN_VERIFY") throw new SignerError("algorithm_mismatch", `AWS KMS key ${r.data.KeyId} is for ${r.data.KeyUsage}, not SIGN_VERIFY`);
      if (r.data.SigningAlgorithms && !r.data.SigningAlgorithms.includes(spec.signing)) throw new SignerError("algorithm_mismatch", `AWS KMS key ${r.data.KeyId} does not offer ${spec.signing}`);
      keyAlgorithm = spec.algorithm;
      publicKey = rawFromSpki(spec.algorithm, new Uint8Array(Buffer.from(r.data.PublicKey, "base64")));
      return { algorithm: spec.algorithm, keyId: r.data.KeyId, publicKey };
    },
    async signRaw(message: Uint8Array, s: SignOptions & { algorithm: SignatureAlgorithm }): Promise<ProviderSignature> {
      if (!keyAlgorithm || !publicKey) throw new SignerError("bad_config", "describe() the key before signing (openSigner does)");
      const spec = Object.values(KEY_SPECS).find((k) => k.algorithm === s.algorithm)!;
      let req: Record<string, unknown>;
      if (s.algorithm === "ed25519") {
        if (message.length > AWS_RAW_MAX) throw new SignerError("message_too_large", `AWS KMS signs pure Ed25519 over at most ${AWS_RAW_MAX} bytes; this message is ${message.length}`);
        req = { MessageType: "RAW", Message: Buffer.from(message).toString("base64") };
      } else if (s.algorithm === "ecdsa-p256-sha256") {
        req = { MessageType: "DIGEST", Message: sha256(message).toString("base64") };
      } else {
        req = { MessageType: "EXTERNAL_MU", Message: Buffer.from(externalMu(publicKey, message, s.context)).toString("base64") };
      }
      const r = SignOut.safeParse(await call("Sign", { KeyId: o.keyArn, SigningAlgorithm: spec.signing, ...req }));
      if (!r.success) throw new SignerError("provider_error", "AWS KMS Sign answered something that is not a signature");
      return { signature: new Uint8Array(Buffer.from(r.data.Signature, "base64")), algorithm: SIGNING_TO_ALGORITHM(r.data.SigningAlgorithm, keyAlgorithm) as SignatureAlgorithm, keyId: r.data.KeyId };
    },
  };
}
