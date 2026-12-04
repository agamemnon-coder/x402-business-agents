// One entry of a company's approver-key log (docs/security/key-transparency.md): an approval key enrolled, replaced or
// revoked, and what authorised it. The entry's leaf in the Merkle tree (./merkle.ts) is SHA-256(0x00 || its canonical
// JSON), so every field below is covered by the signed tree head (./head.ts).
//
//   log            the company's blinded id (./head.ts keyLogId): never the tenant id itself, so a tree head handed to a
//                  witness names no company, and an entry of one company's log can never be read as another's
//   seq            its place in the log (0, 1, 2, ...): an entry moved to another place no longer verifies
//   event          enrol, replace (a new key in place of one of the same person, which stops) or revoke
//   key_type       passkey (ES256, RS256, or ML-DSA as RFC 9964 puts it in COSE), pq_approval_key, security_key
//   credential_id  the WebAuthn credential id
//   fingerprint    SHA-256 of the key's SubjectPublicKeyInfo (DER), hex: what the phone shows (src/passkey/ledger.ts)
//   algorithm      ES256, RS256, ML-DSA-44, ML-DSA-65, ML-DSA-87
//   key            enrol and replace: the key itself (its COSE form, as the engine pins it, and its SPKI, from which the
//                  fingerprint is computed) and its relying party, so anyone holding the log can check a signature it
//                  makes, and an endorsement it gives a later key, without Purser's database
//   at             when the event was logged
//   not_before     a key enrolled on an operator's word (below): the moment it may first approve (its cooling-off)
//   authorised_by  what allowed it:
//     first_key     the company's very first key (trust on first use): valid only as entry 0 of the log
//     approver_key  an approval key active in the log signed for it (a WebAuthn assertion, user verified, over
//                   endorsementHash(new id, fingerprint) for an enrolment, revocationHash for a revocation)
//     operator      not a key's signature, and said so: an enrolment on a second owner's sign-in passkey (cosigned), an
//                   owner recovery by two platform admins (recovery), the first key after every earlier one was revoked
//                   (restart), or a key adopted when the log was switched on for a company that already had keys
//                   (adopted, valid only in the log's first run of entries), a post-quantum leg (key_type
//                   pq_approval_key) its passkey and it both signed the binding of (pq_bound); a revocation by its own person (own), by
//                   another in the key's cooling-off (veto), or because the person was erased (erasure). An operator
//                   enrolment approves nothing before its not_before, and every one is told to every owner.
//
// Invoice text, memos and model output never reach an entry; an entry read back is parsed with zod before it is used.

import { createHash } from "node:crypto";
import { z } from "zod";

export const KEYLOG_ENTRY_SCHEMA = "purser.keylog.entry/v1";
export const KEY_EVENTS = ["enrol", "replace", "revoke"] as const;
export const KEY_TYPES = ["passkey", "pq_approval_key", "security_key"] as const;
export const KEY_ALGORITHMS = ["ES256", "RS256", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87"] as const;
/** An operator's word for an enrolment: each is told to every owner and cools off (not_before). */
export const OPERATOR_ENROLMENTS = ["cosigned", "recovery", "restart", "adopted", "pq_bound"] as const;
/** An operator's word for a revocation: a revocation only takes power away. */
export const OPERATOR_REVOCATIONS = ["own", "veto", "erasure"] as const;

export type KeyEvent = (typeof KEY_EVENTS)[number];
export type KeyType = (typeof KEY_TYPES)[number];

const HEX64 = z.string().regex(/^[0-9a-f]{64}$/);
const B64U = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9_-]+$/);
const ISO = z.string().max(40).refine((s) => Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s, "an ISO time");
const CREDENTIAL = z.string().min(8).max(400).regex(/^[A-Za-z0-9_-]+$/);

/** A WebAuthn assertion as the log keeps it: what the signature covers, nothing more. */
export const LoggedAssertion = z.object({
  id: CREDENTIAL, rawId: CREDENTIAL, type: z.literal("public-key"),
  response: z.object({ clientDataJSON: B64U(8000), authenticatorData: B64U(4000), signature: B64U(8000) }).strict(),
}).strict();
export type LoggedAssertion = z.infer<typeof LoggedAssertion>;

export const Authorisation = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("first_key") }).strict(),
  z.object({ kind: z.literal("approver_key"), credential_id: CREDENTIAL, fingerprint: HEX64, assertion: LoggedAssertion }).strict(),
  z.object({ kind: z.literal("operator"), how: z.enum([...OPERATOR_ENROLMENTS, ...OPERATOR_REVOCATIONS]), by: z.string().max(120).optional() }).strict(),
]);
export type Authorisation = z.infer<typeof Authorisation>;

export const LoggedKey = z.object({
  cose: B64U(8000), spki: B64U(8000),
  rp_id: z.string().min(1).max(253), origin: z.string().min(1).max(300),
}).strict();
export type LoggedKey = z.infer<typeof LoggedKey>;

export const KeyLogEntry = z.object({
  v: z.literal(KEYLOG_ENTRY_SCHEMA),
  log: z.string().regex(/^[0-9a-f]{32}$/),
  seq: z.number().int().min(0).max(1_000_000),
  event: z.enum(KEY_EVENTS),
  key_type: z.enum(KEY_TYPES),
  credential_id: CREDENTIAL,
  fingerprint: HEX64,
  algorithm: z.enum(KEY_ALGORITHMS),
  key: LoggedKey.optional(),
  replaces: z.object({ credential_id: CREDENTIAL, fingerprint: HEX64 }).strict().optional(),
  at: ISO,
  not_before: ISO.optional(),
  authorised_by: Authorisation,
}).strict();
export type KeyLogEntry = z.infer<typeof KeyLogEntry>;

/** JSON with every object's keys sorted (RFC 8785 for what an entry or a head holds: strings, integers, objects). */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") {
    if (typeof v === "number" && !Number.isSafeInteger(v)) throw new Error("only integers are canonical here");
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}

/** The bytes a leaf hashes: the entry's canonical JSON, UTF-8. */
export const entryBytes = (e: KeyLogEntry): Uint8Array => new TextEncoder().encode(canonicalJson(e));

const sha256Hex = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * What an active approval key signs to vouch for a new one: its credential id and fingerprint, and nothing else. The
 * same hash the engine asks for (src/engine/host.ts endorsementHash), so an endorsement given at enrolment is the
 * one the log keeps (test/keylog.test.ts holds them equal).
 */
export function endorsementHash(credentialId: string, spkiSha256: string): string {
  return sha256Hex(`purser.approval-key.endorse/v1\n${credentialId}\n${spkiSha256}`);
}

/** What an active approval key signs to revoke one. */
export function revocationHash(credentialId: string, spkiSha256: string): string {
  return sha256Hex(`purser.approval-key.revoke/v1\n${credentialId}\n${spkiSha256}`);
}

/** SHA-256 of an SPKI (base64url DER), hex: an entry's fingerprint. */
export const spkiFingerprint = (spkiB64u: string): string => createHash("sha256").update(Buffer.from(spkiB64u, "base64url")).digest("hex");
