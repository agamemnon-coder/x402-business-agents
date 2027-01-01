// The trusted prompt: how the vault shows a person what they are about to approve, and how it knows the person (not
// the desktop) said yes.
//
// The path. The vault (inside its microVM) sends a PromptRequest on its own vsock port (PROMPT_PORT) to
// purser-vault-prompt on the host, which runs as its own user (purser-vaultui) in its own logind session on VT 9
// (cage + a GTK4 window, nothing else in that session): desktop programs cannot draw into another session's
// compositor, cannot read its screen (the desktop's screencast covers its own session only) and cannot send it input.
// The switch to VT 9 is made by the system (chvt as root), never asked of the desktop.
//
// Two things the desktop cannot fake:
//   1. The vault phrase: three words the person chose at enrolment, sealed inside the vault and shown only on this
//      prompt. A look-alike window drawn by desktop malware does not know them.
//   2. The touch: the security key is reachable only by purser-vaultui (udev: its hidraw is group purser-vaultui, mode
//      0660; the desktop user is not in that group). The key signs SHA-256("purser-vault/confirm/v1" || the approval's
//      challenge); the vault verifies that assertion against the public key enrolled inside the vault, user presence
//      set, before it signs anything. A compromised prompt process cannot forge it without the key in hand.
//
// What it does not give (docs/security/purser-os-workstation.md, "Limits"): root on the host, or a host kernel
// exploit, can draw anything and read the vault's memory. The touch then still proves a person was there, not what
// they saw. The strongest setup remains notary N2 on separate hardware, or the Purser Key with its own screen.
import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";
import { z } from "zod";
import { RequestId } from "./vaultApi.js";

export const CONFIRM_DOMAIN = "purser-vault/confirm/v1";
export const VAULT_RP = "purser-vault.local";
const B64U = /^[A-Za-z0-9_-]+$/;
/** A credential id, as WebAuthn writes it: base64url without padding (16 to 512 characters). The prompt converts it to
 *  base64 for fido2-assert itself. */
export const CRED_ID = /^[A-Za-z0-9_-]{16,512}$/;
/** A credential id in base64 (fido2-cred's output) or base64url, as base64url: the one alphabet the prompt accepts. */
export function credentialIdB64u(id: string): string {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(id) || (/[+/]/.test(id) && /[_-]/.test(id))) throw new Error("not a base64 or base64url credential id");
  return id.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** What the security key signs to confirm one approval: bound to that approval's challenge, never reusable for another. */
export function confirmChallenge(approvalChallengeB64u: string): Buffer {
  if (!B64U.test(approvalChallengeB64u)) throw new Error("not a base64url challenge");
  return createHash("sha256").update(CONFIRM_DOMAIN).update(Buffer.from(approvalChallengeB64u, "base64url")).digest();
}

// eslint-disable-next-line no-control-regex -- refusing control characters is the point
const Line = z.string().max(160).refine((s) => !/[\u0000-\u001f\u007f\u202A-\u202E\u2066-\u2069]/.test(s), "control or direction characters");
export const PromptRequest = z.strictObject({
  request: RequestId,
  kind: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
  proposal_id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/),
  expires_at: z.string().max(40),
  /** The terms' own fields, as text: every one is shown (promptRows), none is cut or left out. */
  fields: z.array(z.tuple([z.string().regex(/^[a-z][a-z0-9_.]{0,40}$/), Line])).max(16),
  terms_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  phrase: z.tuple([z.string().regex(/^[a-z]{3,12}$/), z.string().regex(/^[a-z]{3,12}$/), z.string().regex(/^[a-z]{3,12}$/)]),
  /** The vault's enrolled security key (its credential id, public): which credential the key is asked for. */
  credential_id: z.string().regex(CRED_ID),
  /** base64 of confirmChallenge(): what the key must sign. */
  confirm_challenge: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
});
export type PromptRequest = z.infer<typeof PromptRequest>;

export const PromptAnswer = z.discriminatedUnion("decision", [
  z.strictObject({ request: RequestId, decision: z.literal("refuse") }),
  z.strictObject({
    request: RequestId,
    decision: z.literal("confirm"),
    /** fido2-assert -G's output: authenticator data and the ES256 signature over authData || clientDataHash. */
    fido2: z.strictObject({ client_data_hash: z.string().regex(/^[A-Za-z0-9+/]{43}=$/), authenticator_data: z.string().regex(/^[A-Za-z0-9+/=]{48,400}$/), signature: z.string().regex(/^[A-Za-z0-9+/=]{40,200}$/) }),
  }),
]);
export type PromptAnswer = z.infer<typeof PromptAnswer>;

/**
 * The same secure screen also confirms the operator's outward actions (purser-gated: a release, a post, a sealed
 * token): the action in words, the vault phrase, then the operator's PIN typed THERE (never into a desktop window)
 * and a touch of the operator's key over outwardChallenge(action).
 */
export const OutwardPrompt = z.strictObject({
  request: RequestId,
  mode: z.literal("outward"),
  title: Line,
  rows: z.array(z.tuple([z.string().regex(/^[a-z][a-z0-9_.]{0,40}$/), Line])).max(12),
  phrase: z.tuple([z.string().regex(/^[a-z]{3,12}$/), z.string().regex(/^[a-z]{3,12}$/), z.string().regex(/^[a-z]{3,12}$/)]),
  rp_id: z.string().max(64),
  credential_id: z.string().regex(CRED_ID),
  confirm_challenge: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
});
export type OutwardPrompt = z.infer<typeof OutwardPrompt>;
export const OutwardAnswer = z.discriminatedUnion("decision", [
  z.strictObject({ request: RequestId, decision: z.literal("refuse") }),
  z.strictObject({ request: RequestId, decision: z.literal("confirm"), pin: z.string().regex(/^[0-9]{8,32}$/), fido2: z.strictObject({ client_data_hash: z.string().regex(/^[A-Za-z0-9+/]{43}=$/), authenticator_data: z.string().regex(/^[A-Za-z0-9+/=]{48,400}$/), signature: z.string().regex(/^[A-Za-z0-9+/=]{40,200}$/) }) }),
]);
export type OutwardAnswer = z.infer<typeof OutwardAnswer>;

/** The security key the person enrolled inside the vault (public data only). */
export const EnrolledKey = z.strictObject({ rp_id: z.literal(VAULT_RP), credential_id: z.string().regex(CRED_ID), public_key_pem: z.string().startsWith("-----BEGIN PUBLIC KEY-----") });
export type EnrolledKey = z.infer<typeof EnrolledKey>;

/**
 * The vault's check of the touch: the client data hash is exactly the confirm challenge; the authenticator data names
 * the vault's relying party (its SHA-256) and has user presence set; the ES256 signature over authData || cdh verifies
 * with the enrolled key. All three, or no.
 */
export function verifyTouch(answer: { fido2: { client_data_hash: string; authenticator_data: string; signature: string } }, expected: Buffer, key: { rp_id: string; public_key_pem: string }): { ok: true } | { ok: false; reason: string } {
  const cdh = Buffer.from(answer.fido2.client_data_hash, "base64");
  if (!cdh.equals(expected)) return { ok: false, reason: "the key signed another request" };
  const auth = Buffer.from(answer.fido2.authenticator_data, "base64");
  if (auth.length < 37) return { ok: false, reason: "authenticator data too short" };
  if (!auth.subarray(0, 32).equals(createHash("sha256").update(key.rp_id).digest())) return { ok: false, reason: "the key answered another relying party" };
  if ((auth[32]! & 0x01) === 0) return { ok: false, reason: "user presence was not set: nobody touched the key" };
  let good: boolean;
  try { good = cryptoVerify("sha256", Buffer.concat([auth, cdh]), { key: createPublicKey(key.public_key_pem), dsaEncoding: "der" }, Buffer.from(answer.fido2.signature, "base64")); } catch { good = false; }
  return good ? { ok: true } : { ok: false, reason: "the signature does not verify with the enrolled key" };
}

/** Make a value of the enrolment printable on the prompt: control and bidi characters out, cut to 120. An approval's terms are never cut (vault.ts promptFields). */
export function printable(v: unknown): string {
  const s = typeof v === "string" ? v : v === null ? "null" : typeof v === "boolean" ? String(v) : JSON.stringify(v);
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  return s.replace(/[\u0000-\u001f\u007f\u202A-\u202E\u2066-\u2069]/g, " ").slice(0, 120);
}

/**
 * The payment's rows as a person reads them: who and how much first, plain names, then what else the terms hold, last
 * the payment's number and until when it can be signed. Nothing is left out, added or cut. A value stands as it is in the
 * terms, with two exceptions that change no digit: commas between an amount's thousands, and a whole minute in UTC as a
 * date. An amount or a time in any other form, and a field without a name here, stand exactly as they came.
 * purser-vault-prompt carries the same function (test/purser-os-vault-screen.test.ts holds them equal).
 */
export function promptRows(proposal: string, fields: readonly (readonly [string, string])[], expires: string): [string, string][] {
  const NAMES: Record<string, string> = { payee: "To", amount: "Amount", currency: "Currency", iban_last4: "Account ending", invoice: "Invoice", memo: "For", proposal: "Payment", expires: "Sign before" };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const all: [string, string, boolean][] = [...fields.map(([k, v]): [string, string, boolean] => [k, v, true]), ["proposal", proposal, false], ["expires", expires, false]];
  const first = ["payee", "amount", "currency", "iban_last4", "invoice", "memo"], at = (k: string, field: boolean) => (field && first.includes(k) ? first.indexOf(k) : field ? first.length : first.length + 1);
  const value = (k: string, v: string, field: boolean) => {
    if (field && k === "amount" && /^[1-9][0-9]{3,14}[.][0-9]{2}$/.test(v)) return v.replace(/[0-9](?=(?:[0-9]{3})+[.])/g, "$&,");
    const d = !field && k === "expires" ? /^([0-9]{4})-(0[1-9]|1[0-2])-([0-3][0-9])T([0-9]{2}:[0-9]{2}):00(?:[.]000)?Z$/.exec(v) : null;
    return d ? Number(d[3]) + " " + MONTHS[Number(d[2]) - 1] + " " + d[1] + ", " + d[4] + " UTC" : v;
  };
  return all.map((x, i) => ({ x, i })).sort((a, b) => at(a.x[0], a.x[2]) - at(b.x[0], b.x[2]) || a.i - b.i)
    .map(({ x: [k, v, field] }): [string, string] => [(field ? first.includes(k) : true) ? NAMES[k]! : k, value(k, v, field)]);
}

/** The lines the prompt draws, top to bottom, from a PromptRequest (also used to render the screenshot). */
export function promptView(r: PromptRequest): { title: string; phrase: string; rows: [string, string][]; hash: string[]; touch: string } {
  const hash = r.terms_sha256.match(/.{1,16}/g)!.map((g) => g.match(/.{4}/g)!.join(" "));
  return {
    title: r.kind === "supplier_payment" || r.kind === "payout" ? "Approve this payment" : r.kind === "passkey_enrolment" ? "Enrol the vault's passkey in Purser Cloud" : `Approve: ${r.kind.replace(/_/g, " ")}`,
    phrase: r.phrase.join(" · "),
    rows: promptRows(r.proposal_id, r.fields, r.expires_at),
    hash,
    touch: "Check the words and the payment. Press Enter, then touch your security key. Esc refuses.",
  };
}
