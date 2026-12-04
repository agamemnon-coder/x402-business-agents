// A PARTNER notary (docs/security/partner-notaries.md): the same notary code, run by an independent organisation (a
// bank, a payment partner) with NOTARY_ROLE=partner, so trust in a payment above the partner threshold does not rest
// only with Purser's owner. It is told as little as it needs to check one thing, the CFO's passkey signature over the
// exact terms hash, and to co-sign it:
//
//   it holds (its enrolment, per tenant)   an opaque tenant reference (random, one per partner: never the company's
//                                          name or id), the CFO's passkeys (public keys, RP id, origin, an opaque
//                                          person label), how many people must sign, the amount bands it co-signs
//                                          (thresholds, not amounts) and the longest approval window
//   it is sent (per payment)               the tenant reference, terms_sha256, the request id (an opaque UUID), the
//                                          band the amount falls in, the expiry, Purser's clock, and the CFO's passkey
//                                          assertions (client data, authenticator data, signature; no user handle)
//   it never sees                          the terms, the invoice or its text, the supplier, the payee or an IBAN, the
//                                          exact amount, the company's name, the payee allow-list, the owner's notaries
//
// Before it co-signs it checks, itself: the tenant is enrolled with it and the enrolment names THIS notary's key; the
// sender's clock is within 5 minutes of its own; the approval window has not ended and is not longer than enrolled; the
// band is one it co-signs; every passkey leg verifies against the keys IT pinned for this tenant, over challenge
// SHA-256("purser/approve/v1" ‖ terms_sha256), with enough people (a request without a valid CFO signature, or for
// terms that differ by one cent from those signed, is refused); and it never co-signed these terms or this request id
// for this tenant before (the same pair asked again gets the same co-signature back). Its co-signature, under its own
// context so it can never pass for an owner notary's:
//
//   "purser.notary.partner/v1" ‖ 0x00 ‖ terms_sha256 ‖ enrolment_sha256 (32 bytes each) ‖ tenant (32 hex) ‖ band ‖ 0x00 ‖
//   request id ‖ 0x00 ‖ expires_at ‖ 0x00 ‖ notarized_at
//
// What it cannot check, and who does: that the band is the amount's (it never sees the amount) and that the terms are a
// payment to an allowed payee. Purser's guard recomputes the band from the real terms and refuses a co-signature that
// names another (src/notary/partners.ts); the owner's notaries check the payee and the amount. A partner's check is
// the CFO's signature, independently of Purser and of the owner.

import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { cents, HEX64, ISO_UTC, parseCanonical, REQUEST_ID, sha256Hex, B64URL } from "./canonical.js";
import { both, COSIGN_SCHEME } from "./cosign.js";
import { hybridSchema, legsProblem, NAME, passkeySchema, passkeysApprove, TENANT_REF, TERMS_SCHEMAS } from "./enrolment.js";
import type { NotaryKeys } from "./keys.js";
import { append, readLines } from "./store.js";
import { spkiProblem } from "./webauthn.js";

export const PARTNER_ENROLMENT_KIND = "partner_notary_enrolment";
export const PARTNER_CONTEXT = "purser.notary.partner/v1";
export const PARTNER_RECEIPT_CONTEXT = "purser.notary.partner/enrolment/v1";
/** How far the sender's clock may be from the partner's. */
export const MAX_SKEW_MS = 5 * 60_000;
/** An amount band: the policy's currency and the partner tier's threshold, "EUR>5000.00" (strictly above). */
export const BAND = /^[A-Z]{3}>(0|[1-9]\d{0,14})\.\d{2}$/;
const enc = new TextEncoder();

export const partnerEnrolmentSchema = z.object({
  schema: z.enum(TERMS_SCHEMAS),
  kind: z.literal(PARTNER_ENROLMENT_KIND),
  proposal_id: z.string().min(1).max(64),
  expires_at: z.string().regex(ISO_UTC),
  tenant: z.string().regex(TENANT_REF),
  version: z.string().regex(/^[1-9]\d{0,8}$/),
  /** The partner notary this enrolment is for (its name in the company's policy, its key id). */
  partner: z.object({ name: z.string().regex(NAME), key_id: z.string().regex(/^[0-9a-f]{16}$/) }).strict(),
  passkeys: z.array(passkeySchema).min(1).max(20),
  min_people: z.enum(["1", "2"]),
  /** The bands it co-signs, rising, one currency. */
  bands: z.array(z.string().regex(BAND)).min(1).max(4),
  max_window_hours: z.string().regex(/^([1-9]\d{0,2})$/),
  /** "required": every approval needs both legs (PAP-1 section 7.2); a passkey with no pinned leg approves nothing. */
  hybrid: hybridSchema,
}).strict();
export type PartnerEnrolment = z.infer<typeof partnerEnrolmentSchema>;

/** A passkey assertion as a partner accepts it: what the signature covers, nothing more (no user handle). */
const minimalAssertion = z.object({
  id: z.string().regex(B64URL).max(512),
  rawId: z.string().regex(B64URL).max(512),
  type: z.literal("public-key"),
  response: z.object({
    clientDataJSON: z.string().regex(B64URL).max(4096),
    authenticatorData: z.string().regex(B64URL).max(4096),
    signature: z.string().regex(B64URL).max(8192),
  }).strict(),
}).strict();

/** The partner cosign request's wire version (as the notarize request's, notarize.ts NOTARIZE_V): v1 is refused. */
export const PARTNER_COSIGN_V = "purser.notary.partner-cosign/v2";

/** One payment's request: strict, so a sender that adds the terms, a payee or anything else is refused. */
export const partnerCosignSchema = z.object({
  v: z.literal(PARTNER_COSIGN_V),
  tenant: z.string().regex(TENANT_REF),
  terms_sha256: z.string().regex(HEX64),
  request_id: z.string().regex(REQUEST_ID),
  band: z.string().regex(BAND),
  expires_at: z.string().regex(ISO_UTC),
  /** The sender's clock when it asked. */
  sent_at: z.string().regex(ISO_UTC),
  /** Every CFO signature (ES256) and its bound post-quantum leg (ML-DSA), over the same challenge. */
  assertions: z.array(minimalAssertion).min(1).max(12),
  /** Purser's hybrid requirement: true can only add to what the enrolment requires. */
  hybrid_required: z.boolean(),
}).strict();
export type PartnerCosignRequest = z.infer<typeof partnerCosignSchema>;

export const partnerEnrolSchema = z.object({
  terms: z.string().min(2).max(64 * 1024),
  terms_sha256: z.string().regex(HEX64).optional(),
  assertions: z.array(minimalAssertion).min(1).max(10),
}).strict();

export interface PartnerCosignature {
  scheme: typeof COSIGN_SCHEME;
  key_id: string;
  tenant: string;
  terms_sha256: string;
  enrolment_sha256: string;
  band: string;
  request_id: string;
  expires_at: string;
  notarized_at: string;
  ed25519: string;
  ml_dsa_65: string;
}

export interface PartnerReceipt { scheme: typeof COSIGN_SCHEME; key_id: string; tenant: string; enrolment_sha256: string; active_from: string; ed25519: string; ml_dsa_65: string }

export function partnerMessage(c: Omit<PartnerCosignature, "scheme" | "key_id" | "ed25519" | "ml_dsa_65">): Uint8Array {
  if (!HEX64.test(c.terms_sha256) || !HEX64.test(c.enrolment_sha256)) throw new Error("a hash is 64 lowercase hex characters");
  if (!TENANT_REF.test(c.tenant) || !BAND.test(c.band) || !REQUEST_ID.test(c.request_id) || !ISO_UTC.test(c.expires_at) || !ISO_UTC.test(c.notarized_at)) throw new Error("a partner co-signature names a tenant, a band, a request id and two UTC times");
  const z0 = Buffer.from([0]);
  return Buffer.concat([enc.encode(PARTNER_CONTEXT), z0, Buffer.from(c.terms_sha256, "hex"), Buffer.from(c.enrolment_sha256, "hex"), enc.encode(c.tenant), enc.encode(c.band), z0, enc.encode(c.request_id), z0, enc.encode(c.expires_at), z0, enc.encode(c.notarized_at)]);
}

export function partnerReceiptMessage(tenant: string, enrolmentSha256: string, activeFrom: string): Uint8Array {
  if (!HEX64.test(enrolmentSha256) || !TENANT_REF.test(tenant) || !ISO_UTC.test(activeFrom)) throw new Error("a partner receipt names an enrolment hash, a tenant and a UTC time");
  return Buffer.concat([enc.encode(PARTNER_RECEIPT_CONTEXT), Buffer.from([0]), Buffer.from(enrolmentSha256, "hex"), enc.encode(tenant), Buffer.from([0]), enc.encode(activeFrom)]);
}

/** The partner enrolment in `text` (exact canonical JSON) and its hash, or throws saying why it is refused. */
export function readPartnerEnrolment(text: string): { enrolment: PartnerEnrolment; sha256: string } {
  const parsed = partnerEnrolmentSchema.safeParse(parseCanonical(text, "the partner enrolment"));
  if (!parsed.success) throw new Error(`the partner enrolment is malformed: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300)}`);
  const e = parsed.data;
  for (const k of e.passkeys) {
    const why = spkiProblem(k.alg, k.spki);
    if (why) throw new Error(`passkey ${k.credential_id.slice(0, 8)}: ${why}`);
  }
  if (new Set(e.passkeys.map((k) => k.credential_id)).size !== e.passkeys.length) throw new Error("the partner enrolment names a passkey twice");
  const legs = legsProblem(e.passkeys);
  if (legs) throw new Error(legs);
  if (new Set(e.passkeys.map((k) => k.person)).size < Number(e.min_people)) throw new Error(`it needs ${e.min_people} people, and pins keys of fewer`);
  let last = -1n;
  const currency = e.bands[0]!.slice(0, 3);
  for (const b of e.bands) {
    if (b.slice(0, 3) !== currency) throw new Error("the bands are in one currency");
    const c = cents(b.slice(4));
    if (c <= last) throw new Error("the bands must rise strictly");
    last = c;
  }
  return { enrolment: e, sha256: sha256Hex(text) };
}

const enrolmentLine = z.object({
  type: z.literal("partner_enrolment"),
  tenant: z.string().regex(TENANT_REF),
  version: z.string(),
  terms: z.string(),
  terms_sha256: z.string().regex(HEX64),
  accepted_at: z.string().regex(ISO_UTC),
  active_from: z.string().regex(ISO_UTC),
  via: z.enum(["console", "signed-update"]),
}).strict();
const cosignedLine = z.object({
  type: z.literal("partner_cosigned"),
  tenant: z.string().regex(TENANT_REF),
  terms_sha256: z.string().regex(HEX64),
  request_id: z.string().regex(REQUEST_ID),
  cosignature: z.object({
    scheme: z.literal(COSIGN_SCHEME), key_id: z.string(), tenant: z.string(), terms_sha256: z.string(), enrolment_sha256: z.string(), band: z.string(),
    request_id: z.string(), expires_at: z.string(), notarized_at: z.string(), ed25519: z.string(), ml_dsa_65: z.string(),
  }).strict(),
}).strict();
export type PartnerEnrolmentRecord = z.infer<typeof enrolmentLine> & { enrolment: PartnerEnrolment };
type CosignedRecord = z.infer<typeof cosignedLine>;

/**
 * The partner's own store, beside the owner-role files on the same data volume: two append-only JSON-lines files,
 * fsynced before the partner answers. Everything is kept and looked up BY TENANT: one tenant's enrolment never answers
 * for another's, and its replay store is its own.
 */
export class PartnerStore {
  private readonly enrolments = new Map<string, PartnerEnrolmentRecord[]>();
  private readonly byTerms = new Map<string, CosignedRecord>();
  private readonly byRequest = new Map<string, CosignedRecord>();
  private readonly enrolPath: string;
  private readonly cosignedPath: string;

  constructor(dir: string) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.enrolPath = join(dir, "partner-enrolments.jsonl");
    this.cosignedPath = join(dir, "partner-cosigned.jsonl");
    for (const raw of readLines(this.enrolPath)) {
      const r = enrolmentLine.parse(raw);
      const { enrolment, sha256 } = readPartnerEnrolment(r.terms);
      if (sha256 !== r.terms_sha256 || enrolment.tenant !== r.tenant || enrolment.version !== r.version) throw new Error(`${this.enrolPath}: a record does not match its document`);
      this.keep({ ...r, enrolment });
    }
    for (const raw of readLines(this.cosignedPath)) this.keepCosigned(cosignedLine.parse(raw));
  }

  private keep(r: PartnerEnrolmentRecord): void {
    const list = this.enrolments.get(r.tenant) ?? [];
    list.push(r);
    list.sort((a, b) => Number(a.version) - Number(b.version));
    this.enrolments.set(r.tenant, list);
  }

  private keepCosigned(r: CosignedRecord): void {
    this.byTerms.set(`${r.tenant}\n${r.terms_sha256}`, r);
    this.byRequest.set(`${r.tenant}\n${r.request_id}`, r);
  }

  active(tenant: string, now: Date): PartnerEnrolmentRecord | null {
    return (this.enrolments.get(tenant) ?? []).filter((r) => Date.parse(r.active_from) <= now.getTime()).at(-1) ?? null;
  }

  latest(tenant: string): PartnerEnrolmentRecord | null {
    return this.enrolments.get(tenant)?.at(-1) ?? null;
  }

  add(r: Omit<PartnerEnrolmentRecord, "type" | "enrolment">): void {
    const line = enrolmentLine.parse({ type: "partner_enrolment", ...r });
    const { enrolment } = readPartnerEnrolment(line.terms);
    append(this.enrolPath, line);
    this.keep({ ...line, enrolment });
  }

  given(tenant: string, termsSha256: string, requestId: string): { byTerms?: CosignedRecord; byRequest?: CosignedRecord } {
    return { byTerms: this.byTerms.get(`${tenant}\n${termsSha256}`), byRequest: this.byRequest.get(`${tenant}\n${requestId}`) };
  }

  record(c: PartnerCosignature): void {
    const line = cosignedLine.parse({ type: "partner_cosigned", tenant: c.tenant, terms_sha256: c.terms_sha256, request_id: c.request_id, cosignature: c });
    append(this.cosignedPath, line);
    this.keepCosigned(line);
  }

  counts(): { tenants: number; cosigned: number } {
    return { tenants: this.enrolments.size, cosigned: this.byTerms.size };
  }
}

export interface PartnerDeps { keys: NotaryKeys; partners: PartnerStore; now: () => Date; enrolDelayMs: number }

export type PartnerRefusal = { ok: false; status: 400 | 403 | 409; code: string; reason: string };
export type PartnerCosignResult = { ok: true; cosignature: PartnerCosignature; again: boolean } | PartnerRefusal;
const refuse = (status: PartnerRefusal["status"], code: string, reason: string): PartnerRefusal => ({ ok: false, status, code, reason });
const issues = (e: z.ZodError) => e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ").slice(0, 300);

/** The partner's decision on one payment (see the header). Every refusal says why, never with more than it was sent. */
export function partnerCosign(d: PartnerDeps, body: unknown): PartnerCosignResult {
  const parsed = partnerCosignSchema.safeParse(body);
  if (!parsed.success) return refuse(400, "bad_request", issues(parsed.error));
  const req = parsed.data;
  const now = d.now();
  const enrolled = d.partners.active(req.tenant, now);
  if (!enrolled) return refuse(403, "not_enrolled", "this tenant has no enrolment in force with this partner notary");
  const e = enrolled.enrolment;
  if (e.partner.key_id !== d.keys.keyId) return refuse(403, "not_this_partner", `the tenant's enrolment names partner key ${e.partner.key_id}, not this notary's ${d.keys.keyId}`);
  const skew = Date.parse(req.sent_at) - now.getTime();
  if (Math.abs(skew) > MAX_SKEW_MS) return refuse(409, "clock_skew", `the sender's clock is ${Math.round(skew / 1000)} s from this notary's; at most ${MAX_SKEW_MS / 1000} s`);
  const left = Date.parse(req.expires_at) - now.getTime();
  if (!(left > 0)) return refuse(403, "outside_window", `the approval expired at ${req.expires_at}`);
  if (left > Number(e.max_window_hours) * 3_600_000) return refuse(403, "outside_window", `the approval runs until ${req.expires_at}, longer than the ${e.max_window_hours} hours enrolled`);
  if (!e.bands.includes(req.band)) return refuse(403, "band_not_enrolled", `this partner co-signs the bands ${e.bands.join(", ")} for this tenant`);
  const signed = passkeysApprove(e.passkeys, e.min_people, req.terms_sha256, req.assertions, { hybrid: req.hybrid_required || e.hybrid === "required" });
  if (!signed.ok) return refuse(403, "not_approved", signed.reason);
  const before = d.partners.given(req.tenant, req.terms_sha256, req.request_id);
  if (before.byTerms || before.byRequest) {
    if (before.byTerms && before.byTerms === before.byRequest && before.byTerms.cosignature.band === req.band && before.byTerms.cosignature.expires_at === req.expires_at) {
      return { ok: true, cosignature: before.byTerms.cosignature as PartnerCosignature, again: true };
    }
    return refuse(409, "replay", before.byTerms ? "these terms were already co-signed for this tenant, under another request id or band" : "this request id was already co-signed for other terms");
  }
  const fields = { tenant: req.tenant, terms_sha256: req.terms_sha256, enrolment_sha256: enrolled.terms_sha256, band: req.band, request_id: req.request_id, expires_at: req.expires_at, notarized_at: now.toISOString() };
  const c: PartnerCosignature = { scheme: COSIGN_SCHEME, key_id: d.keys.keyId, ...fields, ...both(d.keys, partnerMessage(fields), PARTNER_CONTEXT) };
  d.partners.record(c);
  return { ok: true, cosignature: c, again: false };
}

export type PartnerEnrolResult = { ok: true; tenant: string; version: string; terms_sha256: string; active_from: string; receipt: PartnerReceipt } | PartnerRefusal;

function receipt(k: NotaryKeys, tenant: string, sha: string, activeFrom: string): PartnerReceipt {
  return { scheme: COSIGN_SCHEME, key_id: k.keyId, tenant, enrolment_sha256: sha, active_from: activeFrom, ...both(k, partnerReceiptMessage(tenant, sha, activeFrom), PARTNER_RECEIPT_CONTEXT) };
}

function readBody(d: PartnerDeps, body: unknown): { doc: ReturnType<typeof readPartnerEnrolment>; assertions: z.infer<typeof partnerEnrolSchema>["assertions"]; terms: string } | PartnerRefusal {
  const parsed = partnerEnrolSchema.safeParse(body);
  if (!parsed.success) return refuse(400, "bad_request", issues(parsed.error));
  let doc: ReturnType<typeof readPartnerEnrolment>;
  try { doc = readPartnerEnrolment(parsed.data.terms); } catch (err) { return refuse(400, "bad_enrolment", (err as Error).message); }
  if (parsed.data.terms_sha256 !== undefined && parsed.data.terms_sha256 !== doc.sha256) return refuse(409, "hash_mismatch", `the enrolment hashes to ${doc.sha256}, not to the terms_sha256 sent`);
  if (doc.enrolment.partner.key_id !== d.keys.keyId) return refuse(403, "not_this_partner", `the enrolment is for partner key ${doc.enrolment.partner.key_id}, not this notary's ${d.keys.keyId}`);
  if (Date.parse(doc.enrolment.expires_at) <= d.now().getTime()) return refuse(403, "outside_window", "the enrolment's proposal expired");
  return { doc, assertions: parsed.data.assertions, terms: parsed.data.terms };
}

/**
 * A tenant's enrolment on the partner's own console (its operator, after comparing each passkey's fingerprint with the
 * one the company gave it on its own channel): signed by the document's own keys, in force at once. A tenant already
 * enrolled is replaced only with `replace` and a higher version.
 */
export function partnerEnrolOnConsole(d: PartnerDeps, body: unknown, o: { replace: boolean }): PartnerEnrolResult {
  const r = readBody(d, body);
  if ("ok" in r) return r;
  const e = r.doc.enrolment;
  const latest = d.partners.latest(e.tenant);
  if (latest && !o.replace) return refuse(409, "already_enrolled", "this tenant is enrolled: a change goes through a signed update, or --replace on the console");
  if (latest && Number(e.version) <= Number(latest.version)) return refuse(409, "stale_version", `version ${e.version} is not above version ${latest.version} on record`);
  const signed = passkeysApprove(e.passkeys, e.min_people, r.doc.sha256, r.assertions, { hybrid: e.hybrid === "required" });
  if (!signed.ok) return refuse(403, "not_approved", `the enrolment must be signed by the keys it pins: ${signed.reason}`);
  const at = d.now().toISOString();
  d.partners.add({ tenant: e.tenant, version: e.version, terms: r.terms, terms_sha256: r.doc.sha256, accepted_at: at, active_from: at, via: "console" });
  return { ok: true, tenant: e.tenant, version: e.version, terms_sha256: r.doc.sha256, active_from: at, receipt: receipt(d.keys, e.tenant, r.doc.sha256, at) };
}

/** A later version over HTTP: signed by the keys already trusted for the tenant, under their rule; counts after the delay. */
export function partnerEnrolUpdate(d: PartnerDeps, body: unknown): PartnerEnrolResult {
  const r = readBody(d, body);
  if ("ok" in r) return r;
  const e = r.doc.enrolment;
  const now = d.now();
  const current = d.partners.active(e.tenant, now);
  if (!current) return refuse(403, "first_enrolment_on_console", "a tenant's first enrolment is accepted on the partner's own console only, never over the network");
  const latest = d.partners.latest(e.tenant)!;
  if (Number(e.version) <= Number(latest.version)) return refuse(409, "stale_version", `version ${e.version} is not above version ${latest.version} on record`);
  const signed = passkeysApprove(current.enrolment.passkeys, current.enrolment.min_people, r.doc.sha256, r.assertions, { hybrid: current.enrolment.hybrid === "required" });
  if (!signed.ok) return refuse(403, "not_approved", `a change must be signed by the keys this partner already trusts for the tenant: ${signed.reason}`);
  const activeFrom = new Date(now.getTime() + d.enrolDelayMs).toISOString();
  d.partners.add({ tenant: e.tenant, version: e.version, terms: r.terms, terms_sha256: r.doc.sha256, accepted_at: now.toISOString(), active_from: activeFrom, via: "signed-update" });
  return { ok: true, tenant: e.tenant, version: e.version, terms_sha256: r.doc.sha256, active_from: activeFrom, receipt: receipt(d.keys, e.tenant, r.doc.sha256, activeFrom) };
}
