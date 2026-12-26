// A company's AWS KMS key as Purser Cloud's key-encryption key (docs/security/byok.md, "AWS KMS"). Envelope
// encryption as AWS describes it (https://docs.aws.amazon.com/kms/latest/developerguide/kms-cryptography.html#enveloping):
// GenerateDataKey with KeySpec AES_256 returns a fresh data key in plain and wrapped under the KMS key
// (https://docs.aws.amazon.com/kms/latest/APIReference/API_GenerateDataKey.html); Decrypt unwraps it, with the KeyId
// named so KMS refuses a wrapping made under any other key
// (https://docs.aws.amazon.com/kms/latest/APIReference/API_Decrypt.html). Both carry an encryption context, which
// AWS KMS binds to the wrapping as additional authenticated data and logs in CloudTrail
// (https://docs.aws.amazon.com/kms/latest/developerguide/encrypt_context.html): here the company's tenant id and the
// value's purpose, so a wrapped key copied into another company's row does not unwrap, and the company's key policy
// can allow Purser only its own tenant id (Condition kms:EncryptionContext:purser:tenant). A disabled key
// (DisabledException), one pending deletion (KMSInvalidStateException; key states:
// https://docs.aws.amazon.com/kms/latest/developerguide/key-state.html) or a removed grant (AccessDeniedException) is
// the company's revocation: "revoked" or "denied", and the values it wraps stay unreadable. All read 4 Dec 2026.
//
// The same REST (JSON 1.1) API and Signature Version 4 as the signing provider (../signer/awsKms.ts); no SDK.
// Credentials are Purser's own IAM principal's, from the caller (never in this file, a test or a log).

import { z } from "zod";
import { amzDateOf, sigV4Authorization, type AwsCredentials, type Fetch } from "../signer/awsKms.js";
import { checkContext, checkDataKey, KekError, type Kek, type KekContext, type KekErrorCode } from "./kek.js";

const b64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/).max(16_384);
const GenerateOut = z.object({ KeyId: z.string().min(1).max(2048), CiphertextBlob: b64, Plaintext: b64 });
const DecryptOut = z.object({ KeyId: z.string().min(1).max(2048), Plaintext: b64, EncryptionAlgorithm: z.string().max(64).optional() });
const ErrorOut = z.object({ __type: z.string().max(200).optional() });

/** AWS KMS error types and what they mean for a company's key. */
const ERRORS: Record<string, KekErrorCode> = {
  DisabledException: "revoked", KMSInvalidStateException: "revoked", AccessDeniedException: "denied", NotFoundException: "not_found",
  InvalidCiphertextException: "context_mismatch", IncorrectKeyException: "context_mismatch", InvalidKeyUsageException: "bad_config",
};

export const AWS_KEY_ARN = /^arn:aws[a-z-]*:kms:([a-z]{2}(?:-[a-z]+)+-\d):(\d{12}):key\/([A-Za-z0-9-]{1,128})$/;

/** The encryption context Purser sends: the tenant and the purpose, under names a key policy can condition on. */
export const awsEncryptionContext = (ctx: KekContext): Record<string, string> => ({ "purser:tenant": ctx.tenantId, "purser:purpose": ctx.purpose, "purser:format": "v3" });

export interface AwsKmsKekOptions {
  /** The key's ARN: KMS answers with the ARN, so an alias would never match (and an alias can be repointed). */
  keyArn: string;
  credentials: () => Promise<AwsCredentials>;
  fetch?: Fetch;
  /** Default https://kms.<region of the ARN>.amazonaws.com. */
  endpoint?: string;
  now?: () => Date;
}

/** One signed call to AWS KMS for this key. */
function awsKmsCall(o: AwsKmsKekOptions): (target: "GenerateDataKey" | "Decrypt" | "DescribeKey", payload: Record<string, unknown>) => Promise<unknown> {
  const m = AWS_KEY_ARN.exec(o.keyArn);
  if (!m) throw new KekError("bad_config", "an AWS KMS key is named by its ARN (arn:aws:kms:<region>:<account>:key/<id>), not an alias or a bare id");
  const region = m[1]!;
  const endpoint = new URL(o.endpoint ?? `https://kms.${region}.amazonaws.com/`);
  if (endpoint.protocol !== "https:") throw new KekError("bad_config", "the KMS endpoint must be https");
  const doFetch: Fetch = o.fetch ?? ((url, init) => fetch(url, init));
  const now = o.now ?? (() => new Date());

  return async function call(target, payload) {
    const body = JSON.stringify(payload);
    const creds = await o.credentials();
    const amzDate = amzDateOf(now());
    const headers: Record<string, string> = {
      host: endpoint.host, "content-type": "application/x-amz-json-1.1", "x-amz-date": amzDate, "x-amz-target": `TrentService.${target}`,
      ...(creds.sessionToken ? { "x-amz-security-token": creds.sessionToken } : {}),
    };
    const authorization = sigV4Authorization({ method: "POST", canonicalUri: "/", headers, body, region, service: "kms", amzDate, credentials: creds });
    const { host: _host, ...sent } = headers;
    let res: { status: number; text(): Promise<string> };
    try { res = await doFetch(endpoint.href, { method: "POST", headers: { ...sent, authorization }, body }); } catch {
      throw new KekError("provider_error", `AWS KMS ${target} did not answer`);
    }
    const text = await res.text();
    let json: unknown;
    try { json = JSON.parse(text); } catch { json = null; }
    if (res.status !== 200) {
      const type = ErrorOut.safeParse(json).data?.__type?.split("#").pop() ?? "no error type";
      throw new KekError(ERRORS[type] ?? "provider_error", `AWS KMS ${target} answered ${res.status} (${type.slice(0, 60)})`);
    }
    return json;
  };
}

const DescribeOut = z.object({ KeyMetadata: z.object({ Arn: z.string().max(2048), KeyState: z.string().max(40), KeyUsage: z.string().max(40), KeySpec: z.string().max(40).optional(), Origin: z.string().max(40), KeyManager: z.string().max(20).optional() }) });

/**
 * Why this key may not hold Purser's own settings (cloud/src/wrappedEnv.ts), by what AWS KMS says of it (DescribeKey,
 * https://docs.aws.amazon.com/kms/latest/APIReference/API_DescribeKey.html), or null: enabled, for encryption only, and made
 * inside KMS. Material brought in from outside (Origin EXTERNAL) or kept in another store has a copy KMS does not guard.
 */
export async function awsKeyProblem(o: AwsKmsKekOptions): Promise<string | null> {
  const r = DescribeOut.safeParse(await awsKmsCall(o)("DescribeKey", { KeyId: o.keyArn }));
  if (!r.success) throw new KekError("bad_answer", "AWS KMS DescribeKey answered something that does not describe a key");
  const k = r.data.KeyMetadata;
  if (k.Arn !== o.keyArn) return "AWS KMS described another key";
  if (k.KeyUsage !== "ENCRYPT_DECRYPT" || (k.KeySpec ?? "SYMMETRIC_DEFAULT") !== "SYMMETRIC_DEFAULT") return "the key is not a symmetric key for encryption";
  if (k.Origin !== "AWS_KMS") return "the key's material was not made inside AWS KMS, so a copy of it exists elsewhere";
  return k.KeyState === "Enabled" ? null : "the key is not enabled";
}

export function awsKmsKek(o: AwsKmsKekOptions): Kek {
  const call = awsKmsCall(o);

  return {
    provider: "aws-kms",
    keyRef: o.keyArn,
    async generateDataKey(ctx) {
      const r = GenerateOut.safeParse(await call("GenerateDataKey", { KeyId: o.keyArn, KeySpec: "AES_256", EncryptionContext: awsEncryptionContext(checkContext(ctx)) }));
      if (!r.success) throw new KekError("bad_answer", "AWS KMS GenerateDataKey answered something that is not a data key");
      if (r.data.KeyId !== o.keyArn) throw new KekError("bad_answer", `AWS KMS generated the data key under ${r.data.KeyId.slice(0, 120)}, not the company's key`);
      const wrapped = new Uint8Array(Buffer.from(r.data.CiphertextBlob, "base64"));
      if (wrapped.length < 16) throw new KekError("bad_answer", "AWS KMS answered an empty wrapped key");
      return { plaintext: checkDataKey("AWS KMS", new Uint8Array(Buffer.from(r.data.Plaintext, "base64"))), wrapped };
    },
    async unwrap(wrapped, ctx) {
      const r = DecryptOut.safeParse(await call("Decrypt", { KeyId: o.keyArn, CiphertextBlob: Buffer.from(wrapped).toString("base64"), EncryptionContext: awsEncryptionContext(checkContext(ctx)), EncryptionAlgorithm: "SYMMETRIC_DEFAULT" }));
      if (!r.success) throw new KekError("bad_answer", "AWS KMS Decrypt answered something that is not a data key");
      if (r.data.KeyId !== o.keyArn) throw new KekError("bad_answer", "AWS KMS unwrapped the data key with another key: refused");
      if (r.data.EncryptionAlgorithm !== undefined && r.data.EncryptionAlgorithm !== "SYMMETRIC_DEFAULT") throw new KekError("bad_answer", `AWS KMS unwrapped with ${r.data.EncryptionAlgorithm.slice(0, 40)}, not SYMMETRIC_DEFAULT`);
      return checkDataKey("AWS KMS", new Uint8Array(Buffer.from(r.data.Plaintext, "base64")));
    },
  };
}
