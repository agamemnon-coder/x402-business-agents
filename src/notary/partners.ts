// Partner notaries, on Purser's side (docs/security/partner-notaries.md). Today's notaries N1, N2 and N3 are all run by
// Purser's owner; a partner notary is run by an independent organisation (a bank, a payment partner), so that above a
// threshold trust does not rest with the owner alone: the CFO's passkey, an owner notary of the tier below, AND k
// distinct partner OPERATORS must agree.
//
// How a partner enters, and leaves, the company's notary policy. Only through the policy chain (./policyChain.ts): a
// version signed by the CFO's passkeys that the version before it pinned, recorded by the owner's online notaries, back
// to the genesis pin held outside the database. Its entry (quorum.partners) pins the partner's hybrid key (Ed25519 and
// ML-DSA-65, as N1 and N2), its operator, the opaque tenant reference it knows the company by, and the hash of the
// minimal enrolment it holds (the CFO signed that too, ./enrolment.ts proposePartnerEnrolment); the partner's own
// receipt of that enrolment must verify with the pinned key. Then:
//   - cooling-off: a key counts only from cooling_off_hours (24 to 720) after the version that first named it stood
//     (the latest of the notaries' receipts), and a co-signature it made before then never counts;
//   - revocation: status "revoked", or dropped from a later version; a revoked key never comes back in any later version,
//     and a key keeps its operator and tenant reference for as long as it is pinned;
//   - every registration and revocation is a leaf of the notary-key log, an RFC 9162 Merkle tree with the approver-key
//     log's own code (src/keylog/merkle.ts), derived from the verified chain: a partner checks with an inclusion proof
//     that its key is the one registered, and watches that no other key is registered under its operator's name.
// A database writer alone can therefore not add, swap or remove a partner: a row it writes does not chain to the pin
// (every payment out is refused, nothing is switched off), and removing the newest version leaves Purser asking for a
// policy hash the owner's notaries no longer sign under.
//
// What counts: above a partner tier's threshold (in the policy's currency; another currency or an amount the guard
// cannot read counts as the highest), co-signatures from k DISTINCT OPERATORS among the tier's partners, each over
// exactly these terms' hash, this request id, this expiry, the band this amount falls in, the tenant reference pinned
// for that partner and the enrolment hash pinned for it; from a key that is pinned, active and past its cooling-off.
// Two keys (or rows) of one operator count once. Partners down: the payment waits; the policy never falls back to fewer
// signers (liveness, docs/security/partner-notaries.md).

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { EMPTY_ROOT, inclusionProof, leafHashOf, rootOf } from "../keylog/merkle.js";
import { hybridProblem, NOTARY_SCHEME, pinnedProblem, type PinnedNotary, type Verdict } from "./cosignature.js";

export const PARTNER_ENROLMENT_KIND = "partner_notary_enrolment";
export const PARTNER_CONTEXT = "purser.notary.partner/v1";
export const PARTNER_RECEIPT_CONTEXT = "purser.notary.partner/enrolment/v1";
/** The partner cosign request's wire version (notary/src/partner.ts PARTNER_COSIGN_V): v1 is refused, cleanly. */
export const PARTNER_COSIGN_V = "purser.notary.partner-cosign/v2";
export const NOTARY_KEYLOG_SCHEMA = "purser.notary-keys.entry/v1";
/** An amount band as a partner sees it: the policy's currency and the partner tier's threshold ("EUR>5000.00"). */
export const BAND = /^[A-Z]{3}>(0|[1-9]\d{0,14})\.\d{2}$/;
const MONEY = /^(0|[1-9]\d{0,14})\.\d{2}$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/;
const OPERATOR = /^[a-z0-9][a-z0-9.-]{0,62}$/;
const TENANT_REF = /^[0-9a-f]{32}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
/** A clock difference a partner's time may be ahead of Purser's by. */
const SKEW_MS = 5 * 60_000;
const enc = new TextEncoder();
const cents = (s: string): bigint => { const [w, f] = s.split(".") as [string, string]; return BigInt(w) * 100n + BigInt(f); };
const sha256 = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");

export const partnersDocSchema = z.object({
  notaries: z.array(z.object({
    name: z.string().regex(NAME), operator: z.string().regex(OPERATOR), key_id: z.string(), ed25519: z.string(), ml_dsa_65: z.string(),
    tenant: z.string().regex(TENANT_REF), enrolment_sha256: z.string().regex(HEX64), status: z.enum(["active", "revoked"]),
  }).strict()).min(1).max(8),
  tiers: z.array(z.object({ above: z.string().regex(MONEY), k: z.enum(["1", "2", "3"]), from: z.array(z.string().regex(NAME)).min(1).max(8) }).strict()).min(1).max(4),
  cooling_off_hours: z.string().regex(/^[1-9]\d{1,2}$/),
}).strict();
export type PartnersDoc = z.infer<typeof partnersDocSchema>;
export type PartnerEntry = PartnersDoc["notaries"][number];
export type PartnerTier = PartnersDoc["tiers"][number];

type Owner = { name: string; key_id: string; ed25519: string; ml_dsa_65: string };

/**
 * Why a partner section is not well formed, or null (the owner's notaries check the same: notary/src/enrolment.ts
 * partnersProblem): names and key material each pinned once across owners and partners, key ids derived from the keys,
 * no partner operated by "owner", one tenant reference per partner, tiers rising and none below the owner notaries' first
 * tier, each tier's k within the DISTINCT OPERATORS it names, a cooling-off of 24 to 720 hours.
 */
export function partnersProblem(p: PartnersDoc, owners: Owner[], ownerFirstTier: string | undefined): string | null {
  const all: Owner[] = [...owners, ...p.notaries];
  if (new Set(all.map((n) => n.name)).size !== all.length) return "a partner notary is named twice, or as an owner notary";
  if (new Set(all.map((n) => n.ed25519)).size !== all.length || new Set(all.map((n) => n.ml_dsa_65)).size !== all.length || new Set(all.map((n) => n.key_id)).size !== all.length) return "a partner notary's key is pinned twice, or is an owner notary's";
  for (const n of p.notaries) {
    const why = pinnedProblem(n);
    if (why) return `${n.name}: ${why}`;
    if (sha256(Buffer.concat([Buffer.from(n.ed25519, "base64url"), Buffer.from(n.ml_dsa_65, "base64url")])).slice(0, 16) !== n.key_id) return `${n.name}'s key id is not the one its keys give`;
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
  if (ownerFirstTier !== undefined && cents(p.tiers[0]!.above) < cents(ownerFirstTier)) return "the partner tiers start below the owner notaries' first tier: a partner is asked only on top of an owner notary";
  return null;
}

/** A partner's co-signature as its notary returns it (notary/src/partner.ts). */
export interface PartnerCosignature {
  scheme: string; key_id: string; tenant: string; terms_sha256: string; enrolment_sha256: string; band: string;
  request_id: string; expires_at: string; notarized_at: string; ed25519: string; ml_dsa_65: string;
}
/** A partner's signed receipt of the minimal enrolment it recorded for a tenant reference. */
export interface PartnerReceipt { scheme: string; key_id: string; tenant: string; enrolment_sha256: string; active_from: string; ed25519: string; ml_dsa_65: string }

/** "purser.notary.partner/v1" ‖ 0 ‖ terms ‖ enrolment (32 bytes each) ‖ tenant ‖ band ‖ 0 ‖ request id ‖ 0 ‖ expiry ‖ 0 ‖ time. */
export function partnerMessage(c: Pick<PartnerCosignature, "terms_sha256" | "enrolment_sha256" | "tenant" | "band" | "request_id" | "expires_at" | "notarized_at">): Uint8Array {
  if (!HEX64.test(c.terms_sha256) || !HEX64.test(c.enrolment_sha256) || !TENANT_REF.test(c.tenant) || !BAND.test(c.band) || !REQUEST_ID.test(c.request_id) || !ISO_UTC.test(c.expires_at) || !ISO_UTC.test(c.notarized_at)) {
    throw new Error("a partner co-signature names two hashes, a tenant, a band, a request id and two UTC times");
  }
  const z0 = Buffer.from([0]);
  return Buffer.concat([enc.encode(PARTNER_CONTEXT), z0, Buffer.from(c.terms_sha256, "hex"), Buffer.from(c.enrolment_sha256, "hex"), enc.encode(c.tenant), enc.encode(c.band), z0, enc.encode(c.request_id), z0, enc.encode(c.expires_at), z0, enc.encode(c.notarized_at)]);
}

export function partnerReceiptMessage(tenant: string, enrolmentSha256: string, activeFrom: string): Uint8Array {
  if (!HEX64.test(enrolmentSha256) || !TENANT_REF.test(tenant) || !ISO_UTC.test(activeFrom)) throw new Error("a partner receipt names an enrolment hash, a tenant and a UTC time");
  return Buffer.concat([enc.encode(PARTNER_RECEIPT_CONTEXT), Buffer.from([0]), Buffer.from(enrolmentSha256, "hex"), enc.encode(tenant), Buffer.from([0]), enc.encode(activeFrom)]);
}

export interface PartnerExpectation { tenant: string; enrolment_sha256: string; terms_sha256: string; request_id: string; band: string; expires_at: string }

/** Whether `c` is the pinned partner's co-signature over exactly `expected`: ok, or why not. Never throws. */
export function verifyPartnerCosignature(c: PartnerCosignature, pinned: PinnedNotary, expected: PartnerExpectation): Verdict {
  const no = (reason: string) => ({ ok: false as const, reason });
  try {
    if (c.scheme !== NOTARY_SCHEME) return no("the partner co-signature's scheme is not the hybrid one");
    if (c.key_id !== pinned.key_id) return no(`the partner co-signature is from key ${String(c.key_id).slice(0, 16)}, not the pinned ${pinned.key_id}`);
    if (c.terms_sha256 !== expected.terms_sha256) return no("the partner co-signed other terms");
    if (c.request_id !== expected.request_id) return no("the partner co-signed another payout (request id)");
    if (c.tenant !== expected.tenant) return no("the partner co-signed for another tenant");
    if (c.enrolment_sha256 !== expected.enrolment_sha256) return no("the partner co-signed under another enrolment than the one pinned for it");
    if (c.band !== expected.band) return no(`the partner co-signed band ${String(c.band).slice(0, 24)}, and this amount is in ${expected.band}`);
    if (c.expires_at !== expected.expires_at) return no("the partner co-signed another approval window");
    const why = hybridProblem(partnerMessage(c), c, pinned, PARTNER_CONTEXT, "partner co-signature");
    return why ? no(why) : { ok: true };
  } catch (e) {
    return no(`the partner co-signature cannot be checked: ${(e as Error).message.slice(0, 160)}`);
  }
}

/** Whether `r` is the pinned partner's receipt of exactly this enrolment for this tenant reference. Never throws. */
export function verifyPartnerReceipt(r: PartnerReceipt, pinned: PinnedNotary, expected: { tenant: string; enrolment_sha256: string }): Verdict {
  const no = (reason: string) => ({ ok: false as const, reason });
  try {
    if (r.scheme !== NOTARY_SCHEME || r.key_id !== pinned.key_id) return no("the receipt is not this partner key's");
    if (r.tenant !== expected.tenant || r.enrolment_sha256 !== expected.enrolment_sha256) return no("the receipt is for another tenant or another enrolment");
    const why = hybridProblem(partnerReceiptMessage(r.tenant, r.enrolment_sha256, r.active_from), r, pinned, PARTNER_RECEIPT_CONTEXT, "partner receipt");
    return why ? no(why) : { ok: true };
  } catch (e) {
    return no(`the partner receipt cannot be checked: ${(e as Error).message.slice(0, 160)}`);
  }
}

/** A partner as the verified chain leaves it: its pinned entry and from when it counts. */
export interface PartnerStanding extends PartnerEntry {
  /** cooling_off_hours after the version that first named this key stood. */
  counts_from: string;
}

/** One leaf of the notary-key log: a notary key registered or revoked by a policy version. */
export interface NotaryKeyEvent {
  v: typeof NOTARY_KEYLOG_SCHEMA;
  log: string;
  seq: number;
  event: "register" | "revoke";
  role: "owner" | "partner";
  name: string;
  operator: string;
  key_id: string;
  ed25519: string;
  ml_dsa_65: string;
  policy_version: string;
  policy_sha256: string;
  at: string;
  counts_from?: string;
}

/**
 * The partners' history along the chain (./policyChain.ts calls `step` for every version, in order): cooling-off from
 * first registration, revoked keys never re-admitted, a key's operator and tenant fixed, a receipt for every active
 * partner's enrolment; and the notary-key log's events. Pure.
 */
export class NotaryKeyHistory {
  private readonly first = new Map<string, { at: number; hours: number }>();
  private readonly revoked = new Set<string>();
  private readonly bound = new Map<string, { operator: string; tenant: string }>();
  private active = new Map<string, { role: "owner" | "partner"; name: string; operator: string; ed25519: string; ml_dsa_65: string }>();
  readonly events: Omit<NotaryKeyEvent, "log" | "seq" | "v">[] = [];
  standing: PartnerStanding[] = [];

  /** Records one version; why it does not stand, or null. `activeFrom`: when the owner notaries' receipts let it count. */
  step(doc: { version: string; quorum: { notaries: Owner[]; partners?: PartnersDoc } }, sha: string, activeFrom: string, receipts: unknown[]): string | null {
    const at = `version ${doc.version}`;
    const p = doc.quorum.partners;
    const next = new Map<string, { role: "owner" | "partner"; name: string; operator: string; ed25519: string; ml_dsa_65: string }>();
    for (const n of doc.quorum.notaries) next.set(n.key_id, { role: "owner", name: n.name, operator: "owner", ed25519: n.ed25519, ml_dsa_65: n.ml_dsa_65 });
    const standing: PartnerStanding[] = [];
    let latest = Date.parse(activeFrom);
    for (const e of p?.notaries ?? []) {
      const was = this.bound.get(e.key_id);
      if (was && (was.operator !== e.operator || was.tenant !== e.tenant)) return `${at}: partner key ${e.key_id} changes its operator or tenant reference; a new operator or tenant is a new key`;
      this.bound.set(e.key_id, { operator: e.operator, tenant: e.tenant });
      if (e.status === "revoked") { this.revoked.add(e.key_id); continue; }
      if (this.revoked.has(e.key_id)) return `${at}: partner key ${e.key_id} (${e.name}) was revoked in an earlier version and can never come back`;
      // Any receipt that verifies (one that does not, set beside it, changes nothing).
      const mine = receipts.filter((x) => (x as { key_id?: unknown })?.key_id === e.key_id && (x as { tenant?: unknown }).tenant !== undefined) as PartnerReceipt[];
      const r = mine.find((x) => verifyPartnerReceipt(x, e, { tenant: e.tenant, enrolment_sha256: e.enrolment_sha256 }).ok);
      if (!r) return `${at}: partner ${e.name} has not recorded its enrolment (${mine.length ? "no receipt of it verifies with the key pinned for it" : "no receipt of it is given"})`;
      if (!this.first.has(e.key_id)) this.first.set(e.key_id, { at: Math.max(Date.parse(activeFrom), Date.parse(r.active_from)), hours: Number(p!.cooling_off_hours) });
      latest = Math.max(latest, Date.parse(r.active_from));
      const f = this.first.get(e.key_id)!;
      standing.push({ ...e, counts_from: new Date(f.at + f.hours * 3_600_000).toISOString() });
      next.set(e.key_id, { role: "partner", name: e.name, operator: e.operator, ed25519: e.ed25519, ml_dsa_65: e.ml_dsa_65 });
    }
    // A partner key the version before pinned and this one drops is revoked too: it never comes back.
    for (const [key, was] of this.active) if (was.role === "partner" && !next.has(key)) this.revoked.add(key);
    const when = new Date(latest).toISOString();
    for (const [key, n] of this.active) if (!next.has(key)) this.events.push({ event: "revoke", role: n.role, name: n.name, operator: n.operator, key_id: key, ed25519: n.ed25519, ml_dsa_65: n.ml_dsa_65, policy_version: doc.version, policy_sha256: sha, at: when });
    for (const [key, n] of next) {
      if (this.active.has(key)) continue;
      const s = standing.find((x) => x.key_id === key);
      this.events.push({ event: "register", role: n.role, name: n.name, operator: n.operator, key_id: key, ed25519: n.ed25519, ml_dsa_65: n.ml_dsa_65, policy_version: doc.version, policy_sha256: sha, at: when, ...(s ? { counts_from: s.counts_from } : {}) });
    }
    this.active = next;
    this.standing = standing;
    return null;
  }
}

/** The notary-key log's blinded id: from the genesis pin, never the company's name. */
export const notaryKeyLogId = (genesisSha256: string): string => sha256(`purser.notary-keys/v1\n${genesisSha256}`).slice(0, 32);

/** The canonical JSON of a log entry (its keys sorted; strings and integers only). */
export function notaryKeyEntryJson(e: NotaryKeyEvent): string {
  const o = e as unknown as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${JSON.stringify(o[k])}`).join(",")}}`;
}

export interface NotaryKeyLog { log: string; size: number; root: string; entries: NotaryKeyEvent[]; leaves: string[] }

/** The notary-key log of a verified chain: its entries in order, their RFC 9162 leaf hashes and the tree's root. */
export function notaryKeyLog(genesisSha256: string, events: Omit<NotaryKeyEvent, "log" | "seq" | "v">[]): NotaryKeyLog {
  const log = notaryKeyLogId(genesisSha256);
  const entries = events.map((e, seq): NotaryKeyEvent => ({ v: NOTARY_KEYLOG_SCHEMA, log, seq, ...e }));
  const leaves = entries.map((e) => leafHashOf(enc.encode(notaryKeyEntryJson(e))));
  return { log, size: entries.length, root: leaves.length ? rootOf(leaves) : EMPTY_ROOT, entries, leaves };
}

/** The inclusion proof of the latest registration of `keyId` in `l` (for a partner to check its own key), or null. */
export function notaryKeyProof(l: NotaryKeyLog, keyId: string): { seq: number; entry: NotaryKeyEvent; leaf: string; proof: string[]; size: number; root: string } | null {
  const seq = l.entries.map((e) => e.key_id === keyId && e.event === "register").lastIndexOf(true);
  if (seq < 0) return null;
  return { seq, entry: l.entries[seq]!, leaf: l.leaves[seq]!, proof: inclusionProof(l.leaves, seq), size: l.size, root: l.root };
}

/** The partner tier terms fall in (the highest whose threshold the amount is above), or null. Another currency or an unreadable amount: the highest. */
export function partnerTierOf(p: PartnersDoc | undefined, currency: string, terms: { amount?: unknown; currency?: unknown }): PartnerTier | null {
  if (!p) return null;
  if (typeof terms.amount !== "string" || !MONEY.test(terms.amount) || terms.currency !== currency) return p.tiers.at(-1) ?? null;
  const a = cents(terms.amount);
  let found: PartnerTier | null = null;
  for (const t of p.tiers) if (a > cents(t.above)) found = t;
  return found;
}

/** The band a partner is told: the policy's currency and the threshold of the tier, never the amount. */
export const bandOf = (currency: string, t: PartnerTier): string => `${currency}>${t.above}`;

/** The operators (distinct) whose stored co-signatures count for this payment in `tier`, and the first problem. */
export function countedPartnerOperators(standing: PartnerStanding[], stored: string[], tier: PartnerTier, expected: Omit<PartnerExpectation, "tenant" | "enrolment_sha256">, now: Date, past: { entries: readonly PartnerEntry[]; bands: readonly string[] } = { entries: [], bands: [] }): { operators: Set<string>; problem: string | null; forged: boolean } {
  const operators = new Set<string>();
  let problem: string | null = null;
  // Unreadable, an unknown or revoked key, a signature that fails, a date in the future: a forgery, not an outage (review C4).
  let forged = false;
  /**
   * An old partner co-signature (sentinel-notary): it verifies with a key, an enrolment and a band that a verified version
   * of the chain pinned (a since revoked partner, a renewed enrolment, a moved threshold). It never counts; not forged.
   */
  const old = (c: PartnerCosignature): string | null => {
    if (!past.bands.includes(c.band)) return null;
    const e = past.entries.find((x) => x.key_id === c.key_id && x.enrolment_sha256 === c.enrolment_sha256 && verifyPartnerCosignature(c, x, { ...expected, band: c.band, tenant: x.tenant, enrolment_sha256: x.enrolment_sha256 }).ok);
    return e ? e.name : null;
  };
  for (const json of stored) {
    let c: PartnerCosignature;
    try { c = JSON.parse(json) as PartnerCosignature; } catch { problem ??= "a stored partner co-signature cannot be read"; forged = true; continue; }
    const p = standing.find((x) => x.key_id === c.key_id);
    if (!p) {
      // A partner a verified version named and has since revoked or dropped, whose co-signature verifies with the key,
      // enrolment and band a verified version pinned: old, not forged (sentinel-notary). It never counts. Any other: forged.
      const was = old(c);
      if (was) { problem ??= `${was} is no longer an active partner (revoked since): its co-signature does not count; not enough partner co-signatures yet`; continue; }
      problem ??= `a partner co-signature is from key ${String(c.key_id).slice(0, 16)}, which the policy in force does not register as an active partner (unknown or revoked)`; forged = true; continue;
    }
    if (!tier.from.includes(p.name)) { problem ??= `${p.name} does not count in this partner tier`; continue; }
    if (now.getTime() < Date.parse(p.counts_from)) { problem ??= `${p.name} is in its cooling-off until ${p.counts_from}`; continue; }
    const v = verifyPartnerCosignature(c, p, { ...expected, tenant: p.tenant, enrolment_sha256: p.enrolment_sha256 });
    if (!v.ok) {
      // Made under a band or enrolment an earlier verified version pinned (the threshold moved, the enrolment renewed): old.
      if ((c.band !== expected.band || c.enrolment_sha256 !== p.enrolment_sha256) && old(c)) { problem ??= `${p.name}'s co-signature is under an earlier version of the notary policy (its band or enrolment then): not enough partner co-signatures yet`; continue; }
      problem ??= `${p.name}: ${v.reason}`; forged = true; continue;
    }
    const at = Date.parse(c.notarized_at);
    if (at < Date.parse(p.counts_from)) { problem ??= `${p.name} co-signed during its cooling-off`; continue; }
    if (!(at <= now.getTime() + SKEW_MS)) { problem ??= `${p.name}'s co-signature is dated in the future`; forged = true; continue; }
    if (!(at < Date.parse(expected.expires_at))) { problem ??= `${p.name} co-signed after the terms expired`; continue; }
    operators.add(p.operator); // once per operator, however many keys or rows it has
  }
  return { operators, problem, forged };
}

/** A passkey assertion cut down to what its signature covers: no user handle, no extension results. */
export function minimalAssertion(a: unknown): { id: string; rawId: string; type: "public-key"; response: { clientDataJSON: string; authenticatorData: string; signature: string } } | null {
  const x = a as { id?: unknown; rawId?: unknown; type?: unknown; response?: { clientDataJSON?: unknown; authenticatorData?: unknown; signature?: unknown } } | null;
  const r = x?.response;
  const ok = (v: unknown): v is string => typeof v === "string" && B64URL.test(v);
  if (!x || x.type !== "public-key" || !ok(x.id) || !ok(x.rawId) || !r || !ok(r.clientDataJSON) || !ok(r.authenticatorData) || !ok(r.signature)) return null;
  return { id: x.id, rawId: x.rawId, type: "public-key", response: { clientDataJSON: r.clientDataJSON, authenticatorData: r.authenticatorData, signature: r.signature } };
}

/**
 * The whole of what a partner is sent for one payment (docs/security/partner-notaries.md, what a partner learns): the
 * tenant reference, the terms' hash, the request id, the band, the expiry, Purser's clock, the CFO's assertions (each
 * passkey's and its bound post-quantum leg's) cut to what their signatures cover, and whether the company requires hybrid. Never the terms, the payee, an IBAN, the amount or the company's name.
 */
export function partnerRequest(a: { tenant: string; terms_sha256: string; request_id: string; band: string; expires_at: string; sent_at: string; assertions: unknown[]; hybrid_required: boolean }): string {
  const assertions = a.assertions.map(minimalAssertion).filter((x): x is NonNullable<typeof x> => x !== null);
  return JSON.stringify({ v: PARTNER_COSIGN_V, tenant: a.tenant, terms_sha256: a.terms_sha256, request_id: a.request_id, band: a.band, expires_at: a.expires_at, sent_at: a.sent_at, assertions, hybrid_required: a.hybrid_required });
}

/** A fresh opaque tenant reference for one partner: 16 random bytes, hex. */
export const newTenantRef = (): string => randomBytes(16).toString("hex");
