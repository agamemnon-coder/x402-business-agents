// The page's WebAuthn options, parsed strictly (zod, unknown keys refused) before the authenticator uses any of them.
// The page is untrusted: the wrapper (../content-main.ts) turns whatever the page passed to navigator.credentials into
// JSON, so every field here is the page's word. What Purser's own page sends (src/passkey/pqLegPage.ts) is exactly what
// these schemas take; anything else in a request the authenticator would take is refused, never ignored. A request that
// is not for this authenticator (no Purser leg, none of its credentials) falls through to the browser, untouched.
//
// The claim (extensions.purser) is parsed too, as exactly one of terms, bind, vouch or revoke; ./purser.ts explain then
// recomputes the challenge from it, and nothing is signed unless that gives exactly the page's challenge.

import { z } from "zod";

const B64U = z.string().min(1).max(4096).regex(/^[A-Za-z0-9_-]+$/, "base64url");
const Id = z.string().regex(/^[A-Za-z0-9_-]{8,400}$/, "a credential id of base64url");
const Hex64 = z.string().regex(/^[0-9a-f]{64}$/, "64 lowercase hex");
const Text = (max: number) => z.string().max(max);
const Descriptor = z.strictObject({ type: z.literal("public-key"), id: B64U, transports: z.array(Text(32)).max(8).optional() });
const UserVerification = z.enum(["required", "preferred", "discouraged"]);
const Hints = z.array(z.enum(["security-key", "client-device", "hybrid"])).max(3);

const Keys = z.strictObject({ partner_credential_id: Id, pq_credential_id: Id, pq_spki_sha256: Hex64 });
/** What the page claims the challenge stands for: exactly one of these (./purser.ts explain checks it against the challenge). */
export const Claim = z.union([
  z.strictObject({ terms: z.record(z.string(), z.unknown()) }),
  z.strictObject({ bind: Keys }),
  z.strictObject({ vouch: Keys }),
  z.strictObject({ revoke: z.strictObject({ pq_credential_id: Id }) }),
]);
/** A Purser post-quantum leg at a create: the hardware passkey it signs beside. */
export const PqLeg = z.strictObject({ partner_credential_id: Id.optional() });

const Timeout = z.number().int().min(0).max(600_000);

/** navigator.credentials.create's publicKey, as JSON (WebAuthn Level 3 PublicKeyCredentialCreationOptionsJSON). */
export const CreateOptions = z.strictObject({
  rp: z.strictObject({ id: Text(253).optional(), name: Text(200) }),
  user: z.strictObject({ id: B64U, name: Text(200), displayName: Text(200) }),
  challenge: B64U,
  pubKeyCredParams: z.array(z.strictObject({ type: z.literal("public-key"), alg: z.number().int() })).min(1).max(16),
  timeout: Timeout.optional(),
  excludeCredentials: z.array(Descriptor).max(64).optional(),
  authenticatorSelection: z.strictObject({
    authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
    residentKey: z.enum(["required", "preferred", "discouraged"]).optional(),
    requireResidentKey: z.boolean().optional(),
    userVerification: UserVerification.optional(),
  }).optional(),
  hints: Hints.optional(),
  attestation: z.enum(["none", "indirect", "direct", "enterprise"]).optional(),
  attestationFormats: z.array(Text(32)).max(8).optional(),
  extensions: z.strictObject({ purserPqLeg: PqLeg }),
});
export type CreateOptions = z.infer<typeof CreateOptions>;

/** navigator.credentials.get's publicKey, as JSON (WebAuthn Level 3 PublicKeyCredentialRequestOptionsJSON). */
export const GetOptions = z.strictObject({
  challenge: B64U,
  timeout: Timeout.optional(),
  rpId: Text(253).optional(),
  allowCredentials: z.array(Descriptor).min(1).max(64),
  userVerification: UserVerification.optional(),
  hints: Hints.optional(),
  extensions: z.strictObject({ purser: Claim }).optional(),
});
export type GetOptions = z.infer<typeof GetOptions>;

/** The first problem zod found, for the refusal a person reads (a path and a message, never the page's value). */
export function firstIssue(e: z.ZodError): string {
  const i = e.issues[0];
  if (!i) return "not well formed";
  const where = i.path.length ? i.path.map(String).join(".") : "the options";
  return `${where}: ${i.code === "unrecognized_keys" ? `unexpected ${i.keys.map((k) => `"${k.slice(0, 40)}"`).join(", ")}` : i.message}`.slice(0, 240);
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Whether a create that did not parse was meant for this authenticator (it asks for a Purser leg): refused, not passed on. */
export const asksForLeg = (raw: unknown): boolean => obj(obj(raw)?.extensions) !== null && Object.hasOwn(obj(obj(raw)?.extensions)!, "purserPqLeg");

/** The credential ids a get that did not parse names (to tell whether it names one of this authenticator's own). */
export function namedIds(raw: unknown): string[] {
  const list = obj(raw)?.allowCredentials;
  return Array.isArray(list) ? list.slice(0, 64).map((d) => obj(d)?.id).filter((id): id is string => typeof id === "string") : [];
}
