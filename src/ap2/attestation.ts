// Agent attestation (docs/security/agent-attestation.md): each payables agent (Reader, Checker, Coder, Payer) has a
// hybrid identity key (Ed25519 + ML-DSA-65, the agent identity scheme's, src/policy/agentIdentity.ts) and a signed
// capability statement: its role, the tools it may call, its spend scope (none but the Payer's), the model the runner
// pins for it and the digest of the code it runs under. The statement is issued by the COMPANY's issuer key, never by
// the agent's own: an agent cannot widen what it may do by signing a statement for itself.
//
// verifyAttestation refuses, each with its code: a statement that does not parse (strictly, with zod: a statement read
// from anywhere is data), another company's, one not issued by the trusted issuer or issued by the agent's own key, a
// bad or stripped signature, a classical-only key where hybrid is required, a suite taken off the crypto-agility
// switch, one expired or not yet valid, one granting approve_payment (never, for any agent), one beyond its role's
// ceiling, and one whose code digest is not the code running here.

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { z } from "zod";
import { cryptoRefusal } from "../config/cryptoAgility.js";
import { SUITES } from "../crypto/agentIdentitySuite.js";
import { CAPABILITIES, isApRole, NEVER_GRANTED, ROLE_CEILING, type ApRole, type Capability, type SpendScope } from "./roles.js";
import { keyIdProblem, LegsSchema, PublicKeySchema, publicKeyOf, sha256B64u, signAp2, signatureProblem, type PublicKey } from "./sign.js";

export const ATTESTATION_TYPE = "purser.agent-attestation/v1" as const;
const ISO = z.string().max(40).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/);

export const StatementSchema = z.strictObject({
  type: z.literal(ATTESTATION_TYPE),
  tenant: z.string().min(1).max(80).regex(/^[A-Za-z0-9:_-]+$/),
  agent: z.string().max(20, { abort: true }).refine(isApRole, "not a payables agent"),
  agent_key: PublicKeySchema,
  capabilities: z.array(z.enum(CAPABILITIES)).max(CAPABILITIES.length),
  tools: z.array(z.string().max(60).regex(/^[a-z_]+$/)).max(40),
  spend: z.strictObject({ currencies: z.array(z.string().regex(/^[A-Z]{3,4}$/)).min(1).max(40), max_cents_per_payment: z.number().int().positive().max(1e12) }).nullable(),
  model: z.string().min(1).max(80).regex(/^[a-z0-9.-]+$/),
  code_digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  issuer_key_id: z.string().max(40),
  issued_at: ISO,
  expires_at: ISO,
  nonce: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/),
});
export type Statement = z.infer<typeof StatementSchema> & { agent: ApRole; agent_key: PublicKey };
export const SignedAttestationSchema = z.strictObject({ statement: StatementSchema, ...LegsSchema });
export interface SignedAttestation { statement: Statement; sig: string; pq_sig: string | null }

/** A statement's id: "att_" and 32 hex of SHA-256 over its JCS (the signatures left out). */
export const attestationId = (s: Statement): string => `att_${Buffer.from(sha256B64u(jcs(s as unknown as Json)), "base64url").toString("hex").slice(0, 32)}`;

export type AttestationCode =
  | "attestation_malformed" | "attestation_wrong_tenant" | "attestation_untrusted_issuer" | "attestation_self_issued"
  | "attestation_bad_signature" | "attestation_classical_only" | "attestation_crypto_switch" | "attestation_expired"
  | "attestation_not_yet_valid" | "attestation_grants_approval" | "attestation_beyond_role" | "attestation_code_changed";
export type AttestationVerdict = { ok: true; attestation: SignedAttestation; id: string } | { ok: false; code: AttestationCode; why: string };

/** Why a statement asks for more than its role may have, or null. approve_payment is named on its own. */
export function beyondRole(s: Pick<Statement, "agent" | "capabilities" | "tools" | "spend">): { code: "attestation_grants_approval" | "attestation_beyond_role"; why: string } | null {
  const never = s.capabilities.find((c) => NEVER_GRANTED.includes(c));
  if (never) return { code: "attestation_grants_approval", why: `${s.agent}'s statement grants ${never}: no agent approves a payment, only the CFO's passkey over the exact terms` };
  const ceiling = ROLE_CEILING[s.agent];
  const cap = s.capabilities.find((c) => !ceiling.capabilities.includes(c));
  if (cap) return { code: "attestation_beyond_role", why: `${s.agent} may not be granted ${cap} (its role allows ${ceiling.capabilities.join(", ")})` };
  const tool = s.tools.find((t) => !ceiling.tools.includes(t));
  if (tool) return { code: "attestation_beyond_role", why: `${s.agent} may not be granted the tool ${tool}` };
  if (s.spend !== null && !ceiling.spends) return { code: "attestation_beyond_role", why: `${s.agent} has no spend scope: it moves no money and proposes none` };
  return null;
}

/**
 * A capability statement for `agent`, issued and signed by the company's issuer key. Throws (nothing is issued) for one
 * beyond the role's ceiling, approve_payment above all, or one that the agent's own key would issue.
 */
export function issueAttestation(o: {
  issuerKeyText: string; tenant: string; agent: ApRole; agentKey: PublicKey; codeDigest: string;
  capabilities?: Capability[]; tools?: string[]; spend?: SpendScope | null; model?: string; now: Date; ttlMs: number; nonce: string;
}): SignedAttestation {
  const issuer = publicKeyOf(o.issuerKeyText, { tenant: o.tenant, agent: "company:issuer" });
  if (issuer.key_id === o.agentKey.key_id) throw new Error("a capability statement is issued by the company's key, never by the agent's own");
  if (o.agentKey.tenant !== o.tenant) throw new Error(`the agent key belongs to ${o.agentKey.tenant}, not ${o.tenant}`);
  const ceiling = ROLE_CEILING[o.agent];
  const statement: Statement = {
    type: ATTESTATION_TYPE, tenant: o.tenant, agent: o.agent, agent_key: o.agentKey,
    capabilities: o.capabilities ?? [...ceiling.capabilities], tools: o.tools ?? [...ceiling.tools],
    spend: o.spend === undefined ? null : o.spend, model: o.model ?? ceiling.model, code_digest: o.codeDigest, issuer_key_id: issuer.key_id,
    issued_at: o.now.toISOString(), expires_at: new Date(o.now.getTime() + o.ttlMs).toISOString(), nonce: o.nonce,
  };
  const beyond = beyondRole(statement);
  if (beyond) throw new Error(beyond.why);
  return { statement, ...signAp2(o.issuerKeyText, "attestation", statement) };
}

export interface AttestationCheck {
  /** The company whose statement this must be. */
  tenant: string;
  /** The company's issuer key(s) trusted to issue statements. */
  issuers: PublicKey[];
  requireHybrid: boolean;
  now: Date;
  /** The code running here for the role; null: not known here (not compared). */
  codeDigest?: (role: ApRole) => string | null;
}

/** The statement checked in full; see the module's head for each refusal. */
export function verifyAttestation(raw: unknown, c: AttestationCheck): AttestationVerdict {
  const parsed = SignedAttestationSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, code: "attestation_malformed", why: `the capability statement is not one: ${parsed.error.issues[0]?.path.join(".") ?? ""} ${parsed.error.issues[0]?.message ?? ""}`.trim() };
  const a = parsed.data as SignedAttestation;
  const s = a.statement;
  if (s.tenant !== c.tenant || s.agent_key.tenant !== c.tenant) return { ok: false, code: "attestation_wrong_tenant", why: `the statement is ${s.tenant}'s (its key ${s.agent_key.tenant}'s), not this company's (${c.tenant})` };
  const issuer = c.issuers.find((k) => k.key_id === s.issuer_key_id);
  if (s.issuer_key_id === s.agent_key.key_id) return { ok: false, code: "attestation_self_issued", why: `${s.agent}'s statement is signed by its own key: only the company's issuer key issues one` };
  if (!issuer) return { ok: false, code: "attestation_untrusted_issuer", why: `the statement was issued by ${s.issuer_key_id.slice(0, 40)}, which is not this company's issuer key` };
  const bad = signatureProblem(issuer, "attestation", s, a, { requireHybrid: c.requireHybrid });
  if (bad) return { ok: false, code: bad.code === "classical_only" ? "attestation_classical_only" : bad.code === "crypto_switch" ? "attestation_crypto_switch" : "attestation_bad_signature", why: `the statement's signature: ${bad.why}` };
  // The agent's own key signs no statement: its suite is asked of the switch and the hybrid requirement, its id of its halves.
  const agentSuite = suiteProblem(s.agent_key, c.requireHybrid);
  if (agentSuite) return { ok: false, code: agentSuite.code === "classical_only" ? "attestation_classical_only" : "attestation_crypto_switch", why: `${s.agent}'s key: ${agentSuite.why}` };
  const agentId = keyIdProblem(s.agent_key);
  if (agentId) return { ok: false, code: "attestation_bad_signature", why: `${s.agent}'s key: ${agentId}` };
  if (Date.parse(s.issued_at) > c.now.getTime()) return { ok: false, code: "attestation_not_yet_valid", why: `the statement is valid from ${s.issued_at}` };
  if (Date.parse(s.expires_at) <= c.now.getTime()) return { ok: false, code: "attestation_expired", why: `${s.agent}'s statement expired at ${s.expires_at}` };
  const beyond = beyondRole(s);
  if (beyond) return { ok: false, ...beyond };
  const running = c.codeDigest?.(s.agent);
  if (running !== undefined && running !== s.code_digest) return { ok: false, code: "attestation_code_changed", why: running === null ? `the code ${s.agent} runs under cannot be read here, so its digest cannot be compared: refused` : `${s.agent} runs other code than it was attested for (${running.slice(0, 19)}…, attested ${s.code_digest.slice(0, 19)}…): attest it again` };
  return { ok: true, attestation: a, id: attestationId(s) };
}

/** A key's suite against the switch and the hybrid requirement, without a signature (for a key that signs nothing here). */
export function suiteProblem(k: PublicKey, requireHybrid: boolean): { code: "classical_only" | "crypto_switch"; why: string } | null {
  const off = cryptoRefusal("agent-suite", k.suite);
  if (off) return { code: "crypto_switch", why: off };
  return requireHybrid && SUITES[k.suite].level === null ? { code: "classical_only", why: `${k.key_id} is an Ed25519-only key (classical only), and hybrid (Ed25519 + ML-DSA) is required` } : null;
}
