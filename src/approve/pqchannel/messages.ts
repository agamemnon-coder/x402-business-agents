// What the post-quantum approval channel carries (src/approve/pqchannel/ratchet.ts), parsed strictly on both sides:
// the channel's plaintexts are data, never instructions. Purser sends approval requests; the app sends the opening
// hello, approvals and declines. An approval here is only a carrier: what makes it valid is the passkey's and the
// post-quantum leg's signatures over the exact terms, checked by the approval path (src/passkey/pqLeg.ts checkPqLeg,
// src/passkey/process.ts) exactly as if they had come any other way.

import { z } from "zod";

const HEX64 = z.string().regex(/^[0-9a-f]{64}$/);
const ID = z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/);
/** A WebAuthn-shaped assertion as JSON (checked by the verifiers, not here). */
const Assertion = z.record(z.string(), z.unknown());

/** Purser to the app: the exact terms to show, and their hash (the app recomputes it before showing them). */
export const ApprovalRequest = z.object({
  kind: z.literal("approval_request"),
  proposal_id: ID,
  terms_sha256: HEX64,
  terms: z.record(z.string(), z.unknown()),
  rp_id: z.string().min(1).max(253),
  expires_at: z.string().datetime(),
}).strict();
export type ApprovalRequest = z.infer<typeof ApprovalRequest>;

/** The app's opening message: the bound leg's signature over the opening (ratchet.ts helloChallenge). */
export const Hello = z.object({ kind: z.literal("hello"), leg: z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/), signature: Assertion }).strict();
export type Hello = z.infer<typeof Hello>;

/** The app's approval: the leg's signature (with its App Attest assertion) and, when the passkey is on this phone, its own. */
export const Approval = z.object({ kind: z.literal("approval"), proposal_id: ID, terms_sha256: HEX64, pq: Assertion, passkey: Assertion.optional() }).strict();
export type Approval = z.infer<typeof Approval>;

/** The app's "no": nothing is signed, nothing is approved. */
export const Decline = z.object({ kind: z.literal("decline"), proposal_id: ID, terms_sha256: HEX64 }).strict();

export const FromApp = z.discriminatedUnion("kind", [Approval, Decline]);
export type FromApp = z.infer<typeof FromApp>;

const MAX = 64 * 1024;
const enc = new TextEncoder();

export function encodePayload(p: unknown): Uint8Array {
  const b = enc.encode(JSON.stringify(p));
  if (b.length > MAX) throw new Error(`a channel message is at most ${MAX} bytes`);
  return b;
}

/** Parses a plaintext with `schema`; null when it is not one. */
export function decodePayload<T>(schema: z.ZodType<T>, bytes: Uint8Array): T | null {
  if (bytes.length > MAX) return null;
  try {
    const p = schema.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}
