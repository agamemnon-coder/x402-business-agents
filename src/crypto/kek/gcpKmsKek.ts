// A company's Google Cloud KMS key as Purser Cloud's key-encryption key (docs/security/byok.md, "Google Cloud KMS").
// Envelope encryption as Google describes it (https://docs.cloud.google.com/kms/docs/envelope-encryption): Cloud KMS
// has no GenerateDataKey, so the data key is made here (32 bytes from the platform's CSPRNG) and wrapped with
// cryptoKeys.encrypt (https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys/
// encrypt), unwrapped with cryptoKeys.decrypt (…/cryptoKeys/decrypt), both with additionalAuthenticatedData: the
// company's tenant id and the value's purpose, so a wrapped key copied into another company's row does not unwrap.
// The key is named without a version: encrypt uses its primary version, decrypt finds the version in the ciphertext,
// so the company rotates inside Cloud KMS without telling Purser.
//
// Integrity as Google recommends (https://docs.cloud.google.com/kms/docs/data-integrity-guidelines): every request
// carries the CRC32C of what it sends, every answer must say it verified them (verifiedPlaintextCrc32c,
// verifiedAdditionalAuthenticatedDataCrc32c) and carry a CRC32C of what it returns that matches; the version that
// encrypted must be one of the configured key's. A disabled or destroyed version (FAILED_PRECONDITION) or a removed
// IAM binding (PERMISSION_DENIED) is the company's revocation. All read 4 Dec 2026.
//
// Authenticated with an OAuth 2.0 access token of Purser's service account (scope cloudkms), from the caller.

import { z } from "zod";
import type { Fetch } from "../signer/awsKms.js";
import { crc32c } from "../signer/gcpKms.js";
import { secureRandomBytes } from "../random.js";
import { checkContext, checkDataKey, DATA_KEY_BYTES, KekError, type Kek, type KekContext, type KekErrorCode } from "./kek.js";

const int64 = z.union([z.string().regex(/^\d{1,20}$/), z.number().int().nonnegative()]).transform((v) => Number(v));
const b64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/).max(16_384);
const EncryptOut = z.object({ name: z.string().max(600), ciphertext: b64, ciphertextCrc32c: int64, verifiedPlaintextCrc32c: z.boolean().optional(), verifiedAdditionalAuthenticatedDataCrc32c: z.boolean().optional() });
const DecryptOut = z.object({ plaintext: b64, plaintextCrc32c: int64 });

const ERRORS: Record<string, KekErrorCode> = { FAILED_PRECONDITION: "revoked", PERMISSION_DENIED: "denied", UNAUTHENTICATED: "denied", NOT_FOUND: "not_found", INVALID_ARGUMENT: "context_mismatch" };

export const GCP_KEY_NAME = /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/locations\/[a-z0-9-]{1,40}\/keyRings\/[A-Za-z0-9_-]{1,63}\/cryptoKeys\/[A-Za-z0-9_-]{1,63}$/;

/** The additional authenticated data Purser binds a wrapping to. */
export const gcpAad = (ctx: KekContext): Uint8Array => new TextEncoder().encode(`purser.kek/v3|tenant=${ctx.tenantId}|purpose=${ctx.purpose}`);

export interface GcpKmsKekOptions {
  /** projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k>: the key, not a version. */
  keyName: string;
  accessToken: () => Promise<string>;
  fetch?: Fetch;
  /** Default https://cloudkms.googleapis.com. */
  endpoint?: string;
}

/** One call to Cloud KMS for this key: encrypt, decrypt, or what the key is (a GET). */
function gcpKmsCall(o: GcpKmsKekOptions): (op: "encrypt" | "decrypt" | "get", body?: Record<string, unknown>) => Promise<unknown> {
  if (!GCP_KEY_NAME.test(o.keyName)) throw new KekError("bad_config", "a Cloud KMS key is named projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k> (no version)");
  const base = new URL(o.endpoint ?? "https://cloudkms.googleapis.com");
  if (base.protocol !== "https:") throw new KekError("bad_config", "the Cloud KMS endpoint must be https");
  const doFetch: Fetch = o.fetch ?? ((url, init) => fetch(url, init));

  return async function call(op, body) {
    const token = await o.accessToken();
    let res: { status: number; text(): Promise<string> };
    try {
      res = await doFetch(new URL(`/v1/${o.keyName}${op === "get" ? "" : `:${op}`}`, base).href, { method: op === "get" ? "GET" : "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    } catch { throw new KekError("provider_error", `Cloud KMS ${op} did not answer`); }
    const text = await res.text();
    if (res.status !== 200) {
      let status = "no status";
      try { status = String((JSON.parse(text) as { error?: { status?: unknown } }).error?.status ?? status).slice(0, 60); } catch { /* not JSON */ }
      throw new KekError(ERRORS[status] ?? "provider_error", `Cloud KMS ${op} answered ${res.status} (${status})`);
    }
    try { return JSON.parse(text); } catch { throw new KekError("bad_answer", "Cloud KMS answered something that is not JSON"); }
  };
}

const KeyOut = z.object({ name: z.string().max(600), purpose: z.string().max(40), importOnly: z.boolean().optional(), primary: z.object({ state: z.string().max(40), importJob: z.string().max(600).optional(), protectionLevel: z.string().max(40).optional() }).optional() });

/**
 * Why this key may not hold Purser's own settings (cloud/src/wrappedEnv.ts), by what Cloud KMS says of it (cryptoKeys.get),
 * or null: for symmetric encryption only, its primary version enabled and made inside Cloud KMS. Imported material, or a
 * key kept at another manager (EXTERNAL), has a copy Cloud KMS does not guard.
 */
export async function gcpKeyProblem(o: GcpKmsKekOptions): Promise<string | null> {
  const r = KeyOut.safeParse(await gcpKmsCall(o)("get"));
  if (!r.success) throw new KekError("bad_answer", "Cloud KMS answered something that does not describe a key");
  const k = r.data;
  if (k.name !== o.keyName) return "Cloud KMS described another key";
  if (k.purpose !== "ENCRYPT_DECRYPT") return "the key is not a symmetric key for encryption";
  if (k.importOnly || k.primary?.importJob || /^EXTERNAL/.test(k.primary?.protectionLevel ?? "")) return "the key's material was not made inside Cloud KMS, so a copy of it exists elsewhere";
  return k.primary?.state === "ENABLED" ? null : "the key is not enabled";
}

export function gcpKmsKek(o: GcpKmsKekOptions): Kek {
  const call = gcpKmsCall(o), b64of = (b: Uint8Array) => Buffer.from(b).toString("base64");

  return {
    provider: "gcp-kms",
    keyRef: o.keyName,
    async generateDataKey(ctx) {
      const aad = gcpAad(checkContext(ctx));
      const plaintext = secureRandomBytes(DATA_KEY_BYTES);
      const r = EncryptOut.safeParse(await call("encrypt", {
        plaintext: b64of(plaintext), plaintextCrc32c: String(crc32c(plaintext)), additionalAuthenticatedData: b64of(aad), additionalAuthenticatedDataCrc32c: String(crc32c(aad)),
      }));
      if (!r.success) { plaintext.fill(0); throw new KekError("bad_answer", "Cloud KMS encrypt answered something that is not a ciphertext"); }
      const wrapped = new Uint8Array(Buffer.from(r.data.ciphertext, "base64"));
      const fail = (m: string) => { plaintext.fill(0); return new KekError("bad_answer", m); };
      if (r.data.verifiedPlaintextCrc32c !== true || r.data.verifiedAdditionalAuthenticatedDataCrc32c !== true) throw fail("Cloud KMS did not confirm the request's CRC32C: discarded");
      if (crc32c(wrapped) !== r.data.ciphertextCrc32c) throw fail("the wrapped key's CRC32C does not match: discarded");
      if (!r.data.name.startsWith(`${o.keyName}/cryptoKeyVersions/`)) throw fail("Cloud KMS wrapped the data key with another key: refused");
      return { plaintext, wrapped };
    },
    async unwrap(wrapped, ctx) {
      const aad = gcpAad(checkContext(ctx));
      const r = DecryptOut.safeParse(await call("decrypt", {
        ciphertext: b64of(wrapped), ciphertextCrc32c: String(crc32c(wrapped)), additionalAuthenticatedData: b64of(aad), additionalAuthenticatedDataCrc32c: String(crc32c(aad)),
      }));
      if (!r.success) throw new KekError("bad_answer", "Cloud KMS decrypt answered something that is not a data key");
      const plain = new Uint8Array(Buffer.from(r.data.plaintext, "base64"));
      if (crc32c(plain) !== r.data.plaintextCrc32c) throw new KekError("bad_answer", "the data key's CRC32C does not match: discarded");
      return checkDataKey("Cloud KMS", plain);
    },
  };
}
