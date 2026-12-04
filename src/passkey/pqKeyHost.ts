// The Purser PQ key host's protocol (node-linux/pq-key-host, docs/security/pq-key-host.md): what a browser extension
// sends to the native messaging host com.purser.pq_key_host and what it answers, strictly versioned and zod-checked on
// both sides. The host is Rust and checks the same rules with its own parser; this file is the TypeScript side for the
// extension (pq-authenticator) and for the tests, plus the check that an answer verifies with the server's own ML-DSA
// verifier (src/passkey/mlDsa.ts) before it is used.
//
//   framing     4-byte length in native byte order (little-endian on x86-64 and arm64) + UTF-8 JSON (Chrome native
//               messaging); the host takes at most 64 KiB per message
//   protocol    "purser.pq-key-host/v1" in every message; any other value is refused
//   requests    hello | create {rpId, userName} | sign {rpId, credentialId, decision, terms, clientDataJSON}
//               no JSON numbers anywhere in a request (amounts are strings in Purser's terms), no unknown members
//   answers     {protocol, id, op, ok: true, ...} or {protocol, id, op, ok: false, error: {code, message}}

import { z } from "zod";
import { approvalChallengeOf, b64uBytes } from "../lib/challengeDomain.js";
import { mlDsaKeyOf, mlDsaVerifies, type MlDsaKey } from "./mlDsa.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";

export const PQ_KEY_HOST_NAME = "com.purser.pq_key_host";
export const PQ_KEY_HOST_PROTOCOL = "purser.pq-key-host/v1";
/** The host refuses a request larger than this (node-linux/pq-key-host/src/framing.rs MAX_IN). */
export const PQ_KEY_HOST_MAX_REQUEST = 64 * 1024;

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const B64u = z.string().regex(/^[A-Za-z0-9_-]+$/);
const RpId = z.string().regex(/^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*$/).max(253);
const CredentialId = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);

/** A JSON value with no numbers (what the host's strict parser accepts). */
type NoNumbers = string | boolean | null | NoNumbers[] | { [k: string]: NoNumbers };
const NoNumbersValue: z.ZodType<NoNumbers> = z.lazy(() => z.union([z.string(), z.boolean(), z.null(), z.array(NoNumbersValue), z.record(z.string(), NoNumbersValue)]));

const base = { protocol: z.literal(PQ_KEY_HOST_PROTOCOL), id: Id };
export const HelloRequest = z.strictObject({ ...base, op: z.literal("hello") });
export const CreateRequest = z.strictObject({ ...base, op: z.literal("create"), rpId: RpId, userName: z.string().min(1).max(128) });
export const SignRequest = z.strictObject({
  ...base,
  op: z.literal("sign"),
  rpId: RpId,
  credentialId: CredentialId,
  decision: z.enum(["approve", "reject"]),
  /** The exact terms object the server hashed (terms_json parsed): the host recomputes terms_sha256 from it. */
  terms: z.record(z.string(), NoNumbersValue),
  /** base64url of the clientDataJSON bytes the extension built; its challenge must follow from the terms. */
  clientDataJSON: B64u.max(8192),
});
export const PqKeyHostRequest = z.discriminatedUnion("op", [HelloRequest, CreateRequest, SignRequest]);
export type PqKeyHostRequest = z.infer<typeof PqKeyHostRequest>;

export const ERROR_CODES = [
  "bad_message", "bad_protocol", "caller_refused", "not_configured", "unknown_rp", "unknown_credential", "terms_refused",
  "client_data_refused", "user_refused", "pin_too_short", "pin_mismatch", "pin_wrong", "tpm_lockout", "boot_state_changed",
  "not_this_tpm", "tpm_error", "second_factor_failed", "memory_not_locked", "internal",
] as const;

const answerBase = { protocol: z.literal(PQ_KEY_HOST_PROTOCOL), id: z.string().max(64) };
export const ErrorAnswer = z.strictObject({
  ...answerBase,
  op: z.enum(["hello", "create", "sign"]).nullable(),
  ok: z.literal(false),
  error: z.strictObject({
    code: z.enum(ERROR_CODES),
    message: z.string().max(2000),
    lockout: z.strictObject({ failedTries: z.number().int().nonnegative().nullable(), maxTries: z.number().int().nonnegative().nullable() }).optional(),
  }),
});
export const HelloAnswer = z.strictObject({
  ...answerBase,
  op: z.literal("hello"),
  ok: z.literal(true),
  host: z.strictObject({ name: z.literal("purser-pq-key-host"), version: z.string().max(32) }),
  alg: z.literal(-49),
  credentials: z.array(z.strictObject({ credentialId: CredentialId, rpId: RpId, userName: z.string().max(200), spkiSha256: Hex64, createdAt: z.string().max(40), secondFactor: z.boolean() })).max(1000),
  policy: z.union([
    z.strictObject({ mode: z.literal("literal"), pcrs: z.array(z.number().int().min(0).max(23)) }),
    z.strictObject({ mode: z.literal("signed"), literalPcrs: z.array(z.number().int().min(0).max(23)), signedPcrs: z.array(z.number().int().min(0).max(23)) }),
  ]),
  secondFactor: z.boolean(),
  memoryLocked: z.boolean(),
});
export const CreateAnswer = z.strictObject({
  ...answerBase,
  op: z.literal("create"),
  ok: z.literal(true),
  credentialId: CredentialId,
  rpId: RpId,
  alg: z.literal(-49),
  /** The COSE AKP key (RFC 9964), base64url: what the attestationObject's credential public key carries. */
  publicKeyCose: B64u,
  publicKey: B64u,
  spkiSha256: Hex64,
});
export const SignAnswer = z.strictObject({
  ...answerBase,
  op: z.literal("sign"),
  ok: z.literal(true),
  credentialId: CredentialId,
  authenticatorData: B64u,
  signature: B64u,
  termsSha256: Hex64,
  decisionSha256: Hex64,
  userHandle: z.null(),
});
export const PqKeyHostAnswer = z.union([ErrorAnswer, HelloAnswer, CreateAnswer, SignAnswer]);
export type PqKeyHostAnswer = z.infer<typeof PqKeyHostAnswer>;

/** One native message: the 4-byte native-order length, then the UTF-8 JSON. */
export function encodeNativeMessage(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

/** The messages in a buffer of frames (complete frames only), and what is left over. */
export function decodeNativeMessages(buf: Buffer): { messages: unknown[]; rest: Buffer } {
  const messages: unknown[] = [];
  let off = 0;
  while (buf.length - off >= 4) {
    const n = buf.readUInt32LE(off);
    if (buf.length - off - 4 < n) break;
    messages.push(JSON.parse(buf.subarray(off + 4, off + 4 + n).toString("utf8")));
    off += 4 + n;
  }
  return { messages, rest: buf.subarray(off) };
}

/** The ML-DSA key of a create answer's COSE key, or an Error (RFC 9964 checks, src/passkey/mlDsa.ts). */
export function keyOfCreateAnswer(a: z.infer<typeof CreateAnswer>): MlDsaKey | Error {
  const cose = isoCBOR.decodeFirst<Map<number, unknown>>(Buffer.from(a.publicKeyCose, "base64url"));
  const key = mlDsaKeyOf(cose);
  if (key instanceof Error) return key;
  if (key.alg !== -49) return new Error("the key host makes ML-DSA-65 keys only");
  if (Buffer.from(key.pub).toString("base64url") !== a.publicKey) return new Error("the COSE key and the raw public key differ");
  return key;
}

/**
 * Whether a sign answer is a valid assertion for these exact terms hash, client data and RP: the challenge in the client
 * data follows from the decision hash, the host recomputed the same terms hash, the authenticatorData names this RP
 * with UP and UV, and the ML-DSA-65 signature over authenticatorData || SHA-256(clientDataJSON) verifies.
 */
export async function verifyHostAssertion(
  answer: z.infer<typeof SignAnswer>, key: MlDsaKey, expect: { rpId: string; termsSha256: string; decisionSha256: string; clientDataJSON: string },
): Promise<true | string> {
  if (answer.termsSha256 !== expect.termsSha256) return "the host recomputed another terms hash";
  if (answer.decisionSha256 !== expect.decisionSha256) return "the host signed another decision";
  const cd = JSON.parse(Buffer.from(expect.clientDataJSON, "base64url").toString("utf8")) as { challenge?: string };
  if (cd.challenge !== (await approvalChallengeOf(expect.decisionSha256))) return "the client data's challenge does not follow from the decision hash";
  const ad = b64uBytes(answer.authenticatorData);
  const rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(expect.rpId)));
  if (ad.length < 37 || !rpHash.every((b, i) => ad[i] === b)) return "authenticatorData is not for this RP";
  if ((ad[32]! & 0x05) !== 0x05) return "authenticatorData lacks UP and UV";
  const cdHash = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(b64uBytes(expect.clientDataJSON))));
  const signed = new Uint8Array(ad.length + 32);
  signed.set(ad, 0);
  signed.set(cdHash, ad.length);
  return mlDsaVerifies(key, signed, b64uBytes(answer.signature)) ? true : "the ML-DSA-65 signature does not verify";
}
