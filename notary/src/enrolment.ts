// What the notary trusts for one company: the CFO's passkeys and a policy snapshot, as an enrolment document the CFO
// signed with the passkey (Purser's approval ceremony, over the document's terms hash, as for any proposal). The
// document is approval terms of kind "notary_enrolment" (src/notary/enrolment.ts files it in Purser), so the phone shows
// it and signs it exactly as it signs a payment.
//
// How the notary comes to trust it (docs/security/approval-notary.md):
//   - the FIRST enrolment of a company is accepted only on the notary's own console (npm run enrol on the VPS), never
//     over HTTP: Cloudflare cannot introduce the first key. The console prints each passkey's fingerprint for the owner
//     to compare with the one the phone showed at enrolment; the document must be signed by its own keys (proof that
//     the keys it pins exist and signed this);
//   - a LATER version (a new passkey, a changed policy) is accepted over HTTP only when signed by the keys the notary
//     already trusts, under their own rule (people and the post-quantum leg), and takes effect after a delay
//     (NOTARY_ENROL_DELAY_HOURS, 24 by default), so a swap is visible on the notary's log for a day before it counts.
//
// The document also carries the company's notary QUORUM: the notaries (each pinned by its own hybrid key: N1 the Windows
// VPS, N2 the owner's Linux node, N3 the offline recovery notary) and the tiers by amount (by default: above the CFO's
// solo limit any 1 of N1, N2; above a higher threshold 2 distinct of N1, N2, N3). Each notary records the policy it is
// enrolled with, signs a receipt of it (cosign.ts, policyReceipt) and names its hash in every co-signature it gives, so
// Purser counts a co-signature only under the policy every online notary recorded: neither Cloudflare nor one notary
// lowers it.

import { z } from "zod";
import { canonical, cents, HEX64, ISO_UTC, MONEY, parseCanonical, sha256Hex, B64URL } from "./canonical.js";
import { PASSKEY_ALGS, publicKeyIdentity, spkiProblem, verifyAssertion, type Assertion, type PinnedPasskey } from "./webauthn.js";

export const ENROLMENT_KIND = "notary_enrolment";
export const TERMS_SCHEMAS = ["kit11.approval-terms/v1", "kit11.approval-terms/v2", "kit11.approval-terms/v3"] as const;
const COMPANY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export const passkeySchema = z.object({
  credential_id: z.string().regex(B64URL).max(512),
  alg: z.enum(PASSKEY_ALGS),
  spki: z.string().regex(B64URL).max(4096),
  rp_id: z.string().min(1).max(253),
  origin: z.string().regex(/^https:\/\/[^\s/]+$/).max(300),
  person: z.string().min(1).max(120),
  /** A post-quantum leg: the credential id of the pinned ES256 passkey it is bound to (see legsProblem). */
  bound_to: z.string().regex(B64URL).max(512).optional(),
}).strict();

/** "required": the company requires hybrid approvals (Purser's pqRequired, the guard's own signal), signed into the enrolment. */
export const hybridSchema = z.literal("required").optional();

const policySchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** The most the notary co-signs for one payment, in `currency`. */
  max_amount: z.string().regex(MONEY),
  /** How many different people must sign (four eyes: "2"). */
  min_people: z.enum(["1", "2"]),
  /** The payees the notary co-signs for: Airwallex beneficiary ids, sorted, no repeats. */
  payees: z.array(z.string().min(1).max(128)).min(1).max(5000),
  /** SHA-256 of the canonical JSON of `payees`: the allow-list's hash, as the CFO saw it. */
  payees_sha256: z.string().regex(HEX64),
  /** The longest approval window the notary accepts (terms expiring later are refused), in hours. */
  max_window_hours: z.string().regex(/^([1-9]\d{0,2})$/),
  /** Every approval needs both legs (PAP-1 section 7.2): a passkey with no pinned leg approves nothing. */
  hybrid: hybridSchema,
}).strict();

export const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/;
const notarySchema = z.object({
  name: z.string().regex(NAME),
  key_id: z.string().regex(/^[0-9a-f]{16}$/),
  ed25519: z.string().regex(B64URL).max(64),
  ml_dsa_65: z.string().regex(B64URL).max(3000),
  /** "yes": a notary that is always reachable and records every policy change; "no": the offline recovery notary. */
  online: z.enum(["yes", "no"]),
}).strict();
const tierSchema = z.object({
  /** The tier applies to an amount strictly above this, in the policy's currency. */
  above: z.string().regex(MONEY),
  /** How many distinct notaries of `from` must co-sign. */
  k: z.enum(["1", "2", "3", "4", "5"]),
  from: z.array(z.string().regex(NAME)).min(1).max(5),
}).strict();
// Partner notaries (docs/security/partner-notaries.md): notaries run by independent organisations (a bank, a payment
// partner), each pinned by its own hybrid key, its operator and the opaque tenant reference it knows the company by.
// A partner tier asks, above its threshold, for k DISTINCT OPERATORS among the partners it names, on top of the owner
// notaries' tier. This notary records the section with the rest of the policy and never counts it: Purser's guard does
// (src/notary/partners.ts). A partner notary itself never sees this document (partner.ts holds what it does see).
export const OPERATOR = /^[a-z0-9][a-z0-9.-]{0,62}$/;
export const TENANT_REF = /^[0-9a-f]{32}$/;
const partnerNotarySchema = z.object({
  name: z.string().regex(NAME),
  /** Who runs it: two keys of one operator count once. Never "owner": the owner's notaries are the tier above. */
  operator: z.string().regex(OPERATOR),
  key_id: z.string().regex(/^[0-9a-f]{16}$/),
  ed25519: z.string().regex(B64URL).max(64),
  ml_dsa_65: z.string().regex(B64URL).max(3000),
  /** The opaque reference the partner knows this company by (random, one per partner): never the company's id. */
  tenant: z.string().regex(TENANT_REF),
  /** SHA-256 of the partner's own enrolment (the minimal document it holds, partner.ts), as the CFO signed it. */
  enrolment_sha256: z.string().regex(HEX64),
  /** "revoked": kept so the key can never come back; it counts for nothing. */
  status: z.enum(["active", "revoked"]),
}).strict();
const partnerTierSchema = z.object({
  above: z.string().regex(MONEY),
  /** How many DISTINCT OPERATORS of `from` must co-sign. */
  k: z.enum(["1", "2", "3"]),
  from: z.array(z.string().regex(NAME)).min(1).max(8),
}).strict();
const partnersSchema = z.object({
  notaries: z.array(partnerNotarySchema).min(1).max(8),
  tiers: z.array(partnerTierSchema).min(1).max(4),
  /** How long after the policy that first names a partner key counts before that key counts (at least 24). */
  cooling_off_hours: z.string().regex(/^[1-9]\d{1,2}$/),
}).strict();
const quorumSchema = z.object({ notaries: z.array(notarySchema).min(1).max(5), tiers: z.array(tierSchema).min(1).max(4), partners: partnersSchema.optional() }).strict();
export type Tier = z.infer<typeof tierSchema>;
export type Partners = z.infer<typeof partnersSchema>;

export const enrolmentSchema = z.object({
  schema: z.enum(TERMS_SCHEMAS),
  kind: z.literal(ENROLMENT_KIND),
  proposal_id: z.string().min(1).max(64),
  expires_at: z.string().regex(ISO_UTC),
  company: z.string().regex(COMPANY),
  version: z.string().regex(/^[1-9]\d{0,8}$/),
  passkeys: z.array(passkeySchema).min(1).max(20),
  policy: policySchema,
  quorum: quorumSchema,
}).strict();
export type Enrolment = z.infer<typeof enrolmentSchema>;

export const assertionSchema = z.object({
  id: z.string().regex(B64URL).max(512),
  rawId: z.string().regex(B64URL).max(512),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: z.string().regex(B64URL).max(4096),
    authenticatorData: z.string().regex(B64URL).max(4096),
    signature: z.string().regex(B64URL).max(8192),
    userHandle: z.string().max(512).optional(),
  }),
  clientExtensionResults: z.unknown().optional(),
  authenticatorAttachment: z.string().max(40).optional(),
});

/**
 * Why a passkey is pinned twice, or null: a credential id (compared as the bytes it decodes to) or a public key. An
 * assertion's id is not signed: one key pinned under two ids or two people would count one signature twice.
 */
export function pinnedTwice(passkeys: readonly PinnedPasskey[]): string | null {
  if (new Set(passkeys.map((k) => Buffer.from(k.credential_id, "base64url").toString("hex"))).size !== passkeys.length) return "names a passkey twice";
  if (new Set(passkeys.map((k) => publicKeyIdentity(k.alg, k.spki))).size !== passkeys.length) return "pins the same passkey public key twice";
  return null;
}

/** One person however the name is written (as Purser compares names, src/lib/personName.ts): spaces, case, a note in brackets. */
const personKey = (name: string) => name.normalize("NFKC").replace(/\s+/gu, " ").split(" (")[0]!.trim().toUpperCase().toLowerCase();
/** How many different people these passkeys belong to. */
export const peopleOf = (passkeys: readonly PinnedPasskey[]): number => new Set(passkeys.map((k) => personKey(k.person))).size;

/** The enrolment in `text` (exact canonical JSON) and its terms hash, or throws saying why it is refused. */
export function readEnrolment(text: string): { enrolment: Enrolment; sha256: string } {
  const parsed = enrolmentSchema.safeParse(parseCanonical(text, "the enrolment"));
  if (!parsed.success) throw new Error(`the enrolment is malformed: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300)}`);
  const e = parsed.data;
  for (const k of e.passkeys) {
    const why = spkiProblem(k.alg, k.spki);
    if (why) throw new Error(`passkey ${k.credential_id.slice(0, 8)}: ${why}`);
  }
  const twice = pinnedTwice(e.passkeys);
  if (twice) throw new Error(`the enrolment ${twice}`);
  const legs = legsProblem(e.passkeys);
  if (legs) throw new Error(legs);
  const sorted = [...new Set(e.policy.payees)].sort();
  if (canonical(sorted) !== canonical(e.policy.payees)) throw new Error("the payee allow-list must be sorted, without repeats");
  if (sha256Hex(canonical(e.policy.payees)) !== e.policy.payees_sha256) throw new Error("payees_sha256 is not the hash of the payee allow-list");
  if (peopleOf(e.passkeys) < Number(e.policy.min_people)) throw new Error(`the policy needs ${e.policy.min_people} people, and the enrolment pins keys of fewer`);
  cents(e.policy.max_amount);
  const why = quorumProblem(e.quorum);
  if (why) throw new Error(`the notary quorum: ${why}`);
  return { enrolment: e, sha256: sha256Hex(text) };
}

/** Why a quorum is not well formed, or null: unique names and keys of the right sizes, tiers rising, k within reach. */
export function quorumProblem(q: Enrolment["quorum"]): string | null {
  const names = new Set(q.notaries.map((n) => n.name));
  if (names.size !== q.notaries.length) return "a notary is named twice";
  if (new Set(q.notaries.map((n) => n.key_id)).size !== q.notaries.length) return "a notary key is pinned twice";
  for (const n of q.notaries) {
    const ed = Buffer.from(n.ed25519, "base64url"), ml = Buffer.from(n.ml_dsa_65, "base64url");
    if (ed.length !== 32 || ml.length !== 1952) return `${n.name}'s keys are not an Ed25519 and an ML-DSA-65 public key`;
    if (sha256Hex(Buffer.concat([ed, ml])).slice(0, 16) !== n.key_id) return `${n.name}'s key id is not the one its keys give`;
  }
  if (!q.notaries.some((n) => n.online === "yes")) return "no notary is online";
  let last = -1n;
  for (const t of q.tiers) {
    if (cents(t.above) <= last) return "the tiers must rise strictly";
    last = cents(t.above);
    if (new Set(t.from).size !== t.from.length || t.from.some((n) => !names.has(n))) return "a tier names a notary twice, or one that is not pinned";
    if (Number(t.k) > t.from.length) return "a tier asks for more notaries than it names";
  }
  return q.partners ? partnersProblem(q.partners, q.notaries) : null;
}

/**
 * Why a partner section is not well formed, or null (Purser checks the same: src/notary/partners.ts): names unique and
 * not an owner notary's, key material pinned once across owners and partners, key ids derived from the keys, no
 * partner operated by "owner", one tenant reference per partner, tiers rising, each tier's k within the DISTINCT
 * OPERATORS it names (two keys of one operator count once), a cooling-off of 24 to 720 hours.
 */
export function partnersProblem(p: Partners, owners: { name: string; key_id: string; ed25519: string; ml_dsa_65: string }[]): string | null {
  const all = [...owners, ...p.notaries];
  if (new Set(all.map((n) => n.name)).size !== all.length) return "a partner notary is named twice, or as an owner notary";
  if (new Set(all.map((n) => n.ed25519)).size !== all.length || new Set(all.map((n) => n.ml_dsa_65)).size !== all.length || new Set(all.map((n) => n.key_id)).size !== all.length) return "a partner notary's key is pinned twice, or is an owner notary's";
  for (const n of p.notaries) {
    const ed = Buffer.from(n.ed25519, "base64url"), ml = Buffer.from(n.ml_dsa_65, "base64url");
    if (ed.length !== 32 || ml.length !== 1952) return `${n.name}'s keys are not an Ed25519 and an ML-DSA-65 public key`;
    if (sha256Hex(Buffer.concat([ed, ml])).slice(0, 16) !== n.key_id) return `${n.name}'s key id is not the one its keys give`;
    if (n.operator === "owner") return `${n.name}: a partner notary is run by someone other than the owner`;
  }
  if (new Set(p.notaries.map((n) => n.tenant)).size !== p.notaries.length) return "two partner notaries share a tenant reference";
  const hours = Number(p.cooling_off_hours);
  if (hours < 24 || hours > 720) return "a partner's cooling-off is 24 to 720 hours";
  const byName = new Map(p.notaries.map((n) => [n.name, n]));
  let last = -1n;
  for (const t of p.tiers) {
    if (cents(t.above) <= last) return "the partner tiers must rise strictly";
    last = cents(t.above);
    if (new Set(t.from).size !== t.from.length || t.from.some((n) => !byName.has(n))) return "a partner tier names a partner twice, or one that is not pinned";
    if (Number(t.k) > new Set(t.from.map((n) => byName.get(n)!.operator)).size) return "a partner tier asks for more distinct operators than it names";
  }
  return null;
}

/** The tier an amount falls in: the highest whose threshold it is strictly above, or null (no notary co-signs). */
export function tierFor(e: Enrolment, amountCents: bigint): Tier | null {
  let found: Tier | null = null;
  for (const t of e.quorum.tiers) if (amountCents > cents(t.above)) found = t;
  return found;
}

/**
 * Why the pinned keys' legs are not well formed, or null: a leg (bound_to) is an ML-DSA key bound to a pinned ES256
 * passkey of the same person, and a passkey has at most one leg.
 */
export function legsProblem(passkeys: readonly PinnedPasskey[]): string | null {
  const byId = new Map(passkeys.map((k) => [k.credential_id, k]));
  const bound = new Set<string>();
  for (const k of passkeys) {
    if (k.bound_to === undefined) continue;
    const p = byId.get(k.bound_to);
    if (k.alg === "ES256") return `passkey ${k.credential_id.slice(0, 8)}: a post-quantum leg is an ML-DSA key`;
    if (!p || p.alg !== "ES256" || p.bound_to !== undefined) return `leg ${k.credential_id.slice(0, 8)} is bound to a passkey that is not a pinned ES256 passkey`;
    if (p.person !== k.person) return `leg ${k.credential_id.slice(0, 8)} is bound to another person's passkey`;
    if (bound.has(p.credential_id)) return `passkey ${p.credential_id.slice(0, 8)} has two post-quantum legs`;
    bound.add(p.credential_id);
  }
  return null;
}

/**
 * Whether `assertions` approve the decision over `hashHex` under `trusted`'s rule: every signature is a pinned key's and
 * verifies (one that does not refuses all: nothing unknown rides along), at least `min_people` different people, and
 * the post-quantum rule (passkeysApprove). `hybridRequired`: what the request says of the company's policy; it can only
 * add to the enrolment's own `policy.hybrid`. ok with the people, or why not.
 */
export function approvedBy(trusted: Enrolment, hashHex: string, assertions: Assertion[], hybridRequired = false): { ok: true; people: string[] } | { ok: false; reason: string } {
  return passkeysApprove(trusted.passkeys, trusted.policy.min_people, hashHex, assertions, { hybrid: hybridRequired || trusted.policy.hybrid === "required" });
}

/**
 * approvedBy's rule over any pinned passkeys and people count (a partner's enrolment holds its own, partner.ts):
 *   - every signature is a pinned key's, once, and verifies over the one approval challenge of `hashHex`;
 *   - both legs (PAP-1 section 7.2): a passkey with a pinned post-quantum leg counts only with that leg's signature, and a
 *     leg counts only beside its own passkey's; with `hybrid`, a passkey with no pinned leg approves nothing;
 *   - a standalone ML-DSA passkey (no bound_to) keeps the older rule: when one is pinned, at least one ML-DSA and one
 *     ES256 signature;
 *   - `minPeople` different people (a leg adds no person).
 */
export function passkeysApprove(passkeys: readonly PinnedPasskey[], minPeople: "1" | "2", hashHex: string, assertions: Assertion[], o: { hybrid?: boolean } = {}): { ok: true; people: string[] } | { ok: false; reason: string } {
  if (assertions.length === 0) return { ok: false, reason: "no passkey signature was sent" };
  const pinned = new Map<string, PinnedPasskey>(passkeys.map((k) => [k.credential_id, k]));
  const legOf = new Map<string, PinnedPasskey>(passkeys.filter((k) => k.bound_to !== undefined).map((k) => [k.bound_to!, k]));
  const people = new Map<string, string>();
  const seen = new Set<string>();
  let pq = false, classical = false;
  for (const a of assertions) {
    const key = pinned.get(a.id);
    if (!key) return { ok: false, reason: `a passkey signature is from a key the notary has not pinned (${a.id.slice(0, 8)}): the notary trusts only the keys enrolled with it` };
    if (seen.has(a.id)) return { ok: false, reason: "the same passkey signed twice" };
    seen.add(a.id);
    const v = verifyAssertion(a, hashHex, key);
    if (!v.ok) return { ok: false, reason: `${key.bound_to === undefined ? "passkey" : "post-quantum leg"} ${a.id.slice(0, 8)} (${key.person}): ${v.reason}` };
    if (key.bound_to === undefined) people.set(personKey(key.person), key.person);
    if (key.alg === "ES256") classical = true; else pq = true;
  }
  for (const id of seen) {
    const key = pinned.get(id)!;
    if (key.bound_to !== undefined) {
      if (!seen.has(key.bound_to)) return { ok: false, reason: `post-quantum leg ${id.slice(0, 8)} signed without its passkey: a leg approves nothing alone` };
      continue;
    }
    if (key.alg !== "ES256") continue;
    const leg = legOf.get(id);
    if (leg && !seen.has(leg.credential_id)) return { ok: false, reason: `passkey ${id.slice(0, 8)} (${key.person}) has a post-quantum leg pinned with the notary: both the ML-DSA leg and the ES256 leg must sign` };
    if (!leg && o.hybrid) return { ok: false, reason: `the company requires hybrid approvals, and passkey ${id.slice(0, 8)} (${key.person}) has no post-quantum leg pinned with the notary: ES256 alone approves nothing` };
  }
  if (people.size < Number(minPeople)) return { ok: false, reason: `needs ${minPeople} different people's passkeys, and ${people.size} signed` };
  if (passkeys.some((k) => k.alg !== "ES256" && k.bound_to === undefined) && !(pq && classical)) return { ok: false, reason: "the company has a post-quantum passkey: both the ML-DSA leg and the ES256 leg must sign" };
  return { ok: true, people: [...people.values()].sort() };
}
