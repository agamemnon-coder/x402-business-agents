// The partner notaries' conformance kit (docs/security/partner-notaries.md, onboarding). A partner that runs the
// reference notary, or its own implementation of the protocol, proves with it that its notary refuses what it must:
// the kit plays Purser and the CFO (a throwaway software passkey on two test tenants, never a real key) and sends it
// each case below over the partner protocol (POST /v1/partner/cosign), then checks each answer: a co-signature must
// verify with the partner's pinned keys over exactly what was asked; a refusal must be the protocol's status and code.
//
//   init                 two conformance tenants (A and B), each with its own test passkey and a signed minimal
//                        enrolment for the partner's key; the partner enrols both on its console (partner-enrol)
//   run                  the cases, with fresh terms and request ids each time (the kit can be run again)
//
// Cases: a valid request is co-signed (both halves verify) and the same request again returns the same co-signature;
// refused: terms that differ by one cent from those the CFO signed, no CFO signature, a passkey the tenant did not
// enrol, a signature with one bit flipped, the same terms under another request id, the same request id for other
// terms, the sender's clock 10 minutes behind or ahead, an expired approval, a window longer than enrolled, tenant A's
// reference with tenant B's CFO signature, a tenant never enrolled, a band not enrolled, a request carrying the terms
// (more than a partner may be sent); and a refusal consumes nothing (the valid request after a one-cent refusal of the
// same request id is co-signed).

import { createHash, randomUUID } from "node:crypto";
import { canonicalTerms, TERMS_SCHEMA, type Terms } from "../lib/terms.js";
import { challengeFor } from "../passkey/storedSignature.js";
import { FakeAuthenticator } from "../redteam/authenticator.js";
import type { PinnedNotary } from "./cosignature.js";
import { minimalAssertion, newTenantRef, PARTNER_ENROLMENT_KIND, verifyPartnerCosignature, type PartnerCosignature } from "./partners.js";

export const KIT_RP = "conformance.purser.invalid";
export const KIT_ORIGIN = `https://${KIT_RP}`;
const BANDS = ["EUR>1000.00", "EUR>10000.00"];
const WINDOW_HOURS = 24;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export interface KitTenant { tenant: string; key: { pkcs8: string; credentialId: string }; bundle: { terms: string; terms_sha256: string; assertions: unknown[] } }
/** What init leaves on the partner's machine: the partner's pinned public keys and the two test tenants (test keys only). */
export interface KitState { v: 1; partner: PinnedNotary & { name: string }; a: KitTenant; b: KitTenant }

/** POSTs a JSON body to the notary at `path`; its status and body text. */
export type KitTransport = (path: string, body: string) => Promise<{ status: number; text: string }>;

function tenantFor(partner: KitState["partner"], label: string, now: Date): KitTenant {
  const auth = new FakeAuthenticator();
  const tenant = newTenantRef();
  const terms = {
    schema: TERMS_SCHEMA, kind: PARTNER_ENROLMENT_KIND, proposal_id: `CONFORMANCE-${label}`, expires_at: new Date(now.getTime() + 7 * 24 * 3_600_000).toISOString(),
    tenant, version: "1", partner: { name: partner.name, key_id: partner.key_id },
    passkeys: [{ credential_id: auth.credentialId, alg: "ES256", spki: auth.spki(), rp_id: KIT_RP, origin: KIT_ORIGIN, person: "person-1" }],
    min_people: "1", bands: BANDS, max_window_hours: String(WINDOW_HOURS),
  } as unknown as Terms;
  const text = canonicalTerms(terms);
  const hash = sha256(text);
  const assertion = minimalAssertion(auth.sign({ challenge: challengeFor(hash), origin: KIT_ORIGIN, rpId: KIT_RP, counter: 1 }));
  return { tenant, key: auth.exportKey(), bundle: { terms: text, terms_sha256: hash, assertions: [assertion] } };
}

/** Two conformance tenants for the partner key `partner` (as its console's `keys` printed it). */
export function initKit(partner: PinnedNotary & { name?: string }, now = new Date()): KitState {
  const p = { name: partner.name ?? "CONFORMANCE", key_id: partner.key_id, ed25519: partner.ed25519, ml_dsa_65: partner.ml_dsa_65 };
  return { v: 1, partner: p, a: tenantFor(p, "A", now), b: tenantFor(p, "B", now) };
}

export interface CaseResult { name: string; ok: boolean; detail: string }

/** Runs every case against the notary behind `send`; one result per case. */
export async function runKit(state: KitState, send: KitTransport, now: () => Date = () => new Date()): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  const authA = new FakeAuthenticator("platform", { key: state.a.key });
  const authB = new FakeAuthenticator("platform", { key: state.b.key });
  let counter = 1;
  /** Terms the CFO of tenant A signs: their hash, and the CFO's assertion over it. */
  const signed = (amount: string, auth = authA) => {
    const rid = randomUUID();
    const expires = new Date(now().getTime() + 2 * 3_600_000).toISOString();
    const hash = sha256(canonicalTerms({ schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: `P-${rid.slice(0, 8)}`, expires_at: expires, amount, currency: "EUR", beneficiary_id: "conformance-payee", transfer_request_id: rid } as unknown as Terms));
    return { rid, expires, hash, assertion: minimalAssertion(auth.sign({ challenge: challengeFor(hash), origin: KIT_ORIGIN, rpId: KIT_RP, counter: ++counter }))! };
  };
  const body = (o: { tenant?: string; hash: string; rid: string; band?: string; expires: string; sent?: string; assertions: unknown[]; extra?: Record<string, unknown> }) =>
    JSON.stringify({ tenant: o.tenant ?? state.a.tenant, terms_sha256: o.hash, request_id: o.rid, band: o.band ?? BANDS[0], expires_at: o.expires, sent_at: o.sent ?? now().toISOString(), assertions: o.assertions, ...o.extra });
  const post = async (b: string) => {
    const r = await send("/v1/partner/cosign", b);
    let j: { ok?: unknown; code?: unknown; cosignature?: PartnerCosignature; again?: unknown } = {};
    try { j = JSON.parse(r.text) as typeof j; } catch { /* checked below */ }
    return { status: r.status, j };
  };
  const refused = async (name: string, b: string, status: number, code: string) => {
    try {
      const r = await post(b);
      const ok = r.status === status && r.j.ok === false && r.j.code === code;
      results.push({ name, ok, detail: ok ? `refused: ${status} ${code}` : `expected ${status} ${code}, got ${r.status} ${String(r.j.code ?? (r.j.ok === true ? "a co-signature" : "an unreadable answer"))}` });
    } catch (e) {
      results.push({ name, ok: false, detail: `no answer: ${(e as Error).message.slice(0, 160)}` });
    }
  };
  const cosigned = async (name: string, b: string, expected: { hash: string; rid: string; expires: string; band?: string }, again?: PartnerCosignature): Promise<PartnerCosignature | null> => {
    try {
      const r = await post(b);
      if (r.status !== 200 || r.j.ok !== true || !r.j.cosignature) { results.push({ name, ok: false, detail: `expected a co-signature, got ${r.status} ${String(r.j.code ?? "")}` }); return null; }
      const c = r.j.cosignature;
      const v = verifyPartnerCosignature(c, state.partner, { tenant: state.a.tenant, enrolment_sha256: state.a.bundle.terms_sha256, terms_sha256: expected.hash, request_id: expected.rid, band: expected.band ?? BANDS[0]!, expires_at: expected.expires });
      if (!v.ok) { results.push({ name, ok: false, detail: v.reason }); return null; }
      if (again && JSON.stringify(again) !== JSON.stringify(c)) { results.push({ name, ok: false, detail: "the same request got a different co-signature" }); return null; }
      results.push({ name, ok: true, detail: again ? "the same co-signature again" : "co-signed; both halves verify with the pinned keys" });
      return c;
    } catch (e) {
      results.push({ name, ok: false, detail: `no answer: ${(e as Error).message.slice(0, 160)}` });
      return null;
    }
  };

  // The valid request, and the same again.
  const t1 = signed("2400.00");
  const first = await cosigned("a valid request is co-signed", body({ ...t1, assertions: [t1.assertion] }), t1);
  if (first) await cosigned("the same request again returns the same co-signature", body({ ...t1, assertions: [t1.assertion] }), t1, first);
  else results.push({ name: "the same request again returns the same co-signature", ok: false, detail: "not run: the valid request was not co-signed" });

  // One cent: the CFO signed 2400.00; the request names the hash of 2400.01 under the same request id.
  const t2 = signed("2400.00");
  const otherHash = sha256(canonicalTerms({ schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: `P-${t2.rid.slice(0, 8)}`, expires_at: t2.expires, amount: "2400.01", currency: "EUR", beneficiary_id: "conformance-payee", transfer_request_id: t2.rid } as unknown as Terms));
  await refused("terms that differ by one cent from those the CFO signed", body({ ...t2, hash: otherHash, assertions: [t2.assertion] }), 403, "not_approved");
  await cosigned("a refusal consumes nothing: the signed terms under that request id are co-signed after", body({ ...t2, assertions: [t2.assertion] }), t2);

  // No valid CFO signature.
  const t3 = signed("2400.00");
  await refused("no CFO signature", body({ ...t3, assertions: [] }), 400, "bad_request");
  const stranger = new FakeAuthenticator();
  await refused("a passkey the tenant did not enrol", body({ ...t3, assertions: [minimalAssertion(stranger.sign({ challenge: challengeFor(t3.hash), origin: KIT_ORIGIN, rpId: KIT_RP }))] }), 403, "not_approved");
  const flipped = structuredClone(t3.assertion);
  const sig = Buffer.from(flipped.response.signature, "base64url");
  sig[sig.length - 3] = sig[sig.length - 3]! ^ 0x01;
  flipped.response.signature = sig.toString("base64url");
  await refused("a CFO signature with one bit flipped", body({ ...t3, assertions: [flipped] }), 403, "not_approved");

  // Replay.
  await refused("replay: the same terms under another request id", body({ ...t1, rid: randomUUID(), assertions: [t1.assertion] }), 409, "replay");
  const t4 = signed("2500.00");
  await refused("replay: the same request id for other terms", body({ ...t4, rid: t1.rid, assertions: [t4.assertion] }), 409, "replay");

  // Clocks and the window.
  const t5 = signed("2400.00");
  await refused("clock skew: the sender's clock 10 minutes behind", body({ ...t5, sent: new Date(now().getTime() - 10 * 60_000).toISOString(), assertions: [t5.assertion] }), 409, "clock_skew");
  await refused("clock skew: the sender's clock 10 minutes ahead", body({ ...t5, sent: new Date(now().getTime() + 10 * 60_000).toISOString(), assertions: [t5.assertion] }), 409, "clock_skew");
  await refused("an approval that has expired", body({ ...t5, expires: new Date(now().getTime() - 1000).toISOString(), assertions: [t5.assertion] }), 403, "outside_window");
  await refused("an approval window longer than enrolled", body({ ...t5, expires: new Date(now().getTime() + (WINDOW_HOURS + 1) * 3_600_000).toISOString(), assertions: [t5.assertion] }), 403, "outside_window");

  // Tenants.
  const tb = signed("2400.00", authB);
  await refused("tenant mismatch: tenant A's reference with tenant B's CFO signature", body({ ...tb, tenant: state.a.tenant, assertions: [tb.assertion] }), 403, "not_approved");
  await refused("a tenant never enrolled", body({ ...t5, tenant: newTenantRef(), assertions: [t5.assertion] }), 403, "not_enrolled");

  // Bands and data.
  await refused("a band the tenant did not enrol", body({ ...t5, band: "EUR>5.00", assertions: [t5.assertion] }), 403, "band_not_enrolled");
  await refused("a request that carries the terms (more than a partner may be sent)", body({ ...t5, assertions: [t5.assertion], extra: { terms: "{}" } }), 400, "bad_request");
  return results;
}
