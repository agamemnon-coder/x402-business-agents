// The AP2 chain in the company's ledger (docs/security/agent-attestation.md): the company's issuer key (public halves
// only), each payables agent's capability statement, and each payment's mandate chain. Every query names the company
// (its ledger tenant id, src/policy/agentIdentity.ts identityTenant), so a row of another company is never read as this
// one's. Private keys are never stored here: the issuer's and the agents' are held by this process (holdAp2Key) or read
// from their key files by the CLI (src/cli/ap2.ts), as agent identity keys are.
//
// Loading this module registers two hooks (./hook.ts): the execution guard's check (mandateChainRefusal, asked by
// ./gate.ts when the company requires chains) and the filing of a chain when a supplier payment is proposed (fileChain,
// from src/payouts/plan.ts), which does nothing unless the issuer's and the agent's keys are held here.

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { audit } from "../audit/log.js";
import { secureRandomB64u } from "../crypto/random.js";
import type { DB } from "../db/open.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { hybridRequired, identityTables, identityTenant, newHybridKeyText } from "../policy/agentIdentity.js";
import { attestationId, issueAttestation, type SignedAttestation } from "./attestation.js";
import { ap2Hook } from "./hook.js";
import { buildMandateChain, verifyMandateChain, type ChainCheck, type ChainVerdict, type MandateChain } from "./mandates.js";
import { codeDigest, DEFAULT_PAYER_SPEND, isApRole, ROLE_CEILING, type ApRole, type SpendScope } from "./roles.js";
import { publicKeyOf, PublicKeySchema, type PublicKey } from "./sign.js";
import { passkeyAuthorizations, storedChain } from "./store.js";

export const ISSUER_AGENT = "company:issuer";
/** How long a capability statement holds unless the owner says otherwise. */
export const ATTESTATION_TTL_MS = 30 * 24 * 3600_000;

export const AP2_TABLES = `
CREATE TABLE IF NOT EXISTS ap2_issuer_keys (
  key_id TEXT PRIMARY KEY,
  tenant TEXT NOT NULL,
  public_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('current', 'retired')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ap2_attestations (
  attestation_id TEXT PRIMARY KEY,
  tenant TEXT NOT NULL,
  agent TEXT NOT NULL,
  signed_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('current', 'superseded', 'revoked')),
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ap2_mandate_chains (
  proposal_id TEXT NOT NULL,
  tenant TEXT NOT NULL,
  chain_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant, proposal_id)
);`;

export function ap2Tables(db: DB): string {
  db.exec(AP2_TABLES);
  identityTables(db);
  return identityTenant(db);
}

// --- Keys held by this process ---------------------------------------------------------------------------------------

const HELD = new Map<string, string>();
/** A private key this process signs with: the company's issuer key ("issuer") or a payables agent's. Never written here. */
export function holdAp2Key(name: "issuer" | ApRole, keyText: string | null): void {
  if (keyText === null) HELD.delete(name);
  else HELD.set(name, keyText);
}
let source: ((name: "issuer" | ApRole) => string | null) | null = null;
/** Where a node process finds a key it does not hold (the CLI: its key file). */
export function onAp2KeyRead(s: typeof source): void { source = s; }
const keyText = (name: "issuer" | ApRole): string | null => HELD.get(name) ?? source?.(name) ?? null;

// --- The company's issuer key ----------------------------------------------------------------------------------------

/** The company's current issuer key (public halves), or null when none was made. */
export function currentIssuer(db: DB): PublicKey | null {
  const tenant = ap2Tables(db);
  const r = db.prepare("SELECT public_json FROM ap2_issuer_keys WHERE tenant = ? AND status = 'current'").get(tenant) as { public_json: string } | undefined;
  return r ? (PublicKeySchema.parse(JSON.parse(r.public_json)) as PublicKey) : null;
}

/** A new issuer key for the company (hybrid; the previous one retired): its public halves are kept, its text returned once. */
export function newIssuerKey(db: DB, by: string, now = new Date()): { key: PublicKey; keyText: string } {
  const tenant = ap2Tables(db);
  const text = newHybridKeyText({ tenant, agent: ISSUER_AGENT });
  const key = publicKeyOf(text, { tenant, agent: ISSUER_AGENT });
  db.transaction(() => {
    db.prepare("UPDATE ap2_issuer_keys SET status = 'retired' WHERE tenant = ? AND status = 'current'").run(tenant);
    db.prepare("INSERT INTO ap2_issuer_keys (key_id, tenant, public_json, status, created_at) VALUES (?, ?, ?, 'current', ?)").run(key.key_id, tenant, JSON.stringify(key), now.toISOString());
    audit(db, "human", "ap2.issuer_key_made", key.key_id, { by, suite: key.suite }, now);
  })();
  return { key, keyText: text };
}

// --- Capability statements -------------------------------------------------------------------------------------------

/**
 * A capability statement for a payables agent, issued with the company's issuer key: a new hybrid identity key for the
 * agent (returned once, with the statement) unless one is given. The agent's previous statement is superseded.
 */
export function attestAgent(db: DB, o: { agent: ApRole; issuerKeyText: string; agentKeyText?: string; spend?: SpendScope | null; ttlMs?: number; by: string; now?: Date }): { attestation: SignedAttestation; id: string; agentKeyText: string } {
  const now = o.now ?? new Date();
  const tenant = ap2Tables(db);
  const issuer = currentIssuer(db);
  const signer = publicKeyOf(o.issuerKeyText, { tenant, agent: ISSUER_AGENT });
  if (!issuer || issuer.key_id !== signer.key_id) throw new Error("only the company's current issuer key issues a capability statement");
  const agentKeyText = o.agentKeyText ?? newHybridKeyText({ tenant, agent: `ap:${o.agent}` });
  const digest = codeDigest(o.agent);
  if (!digest) throw new Error(`the code ${o.agent} runs under cannot be read here, so no statement names it`);
  const attestation = issueAttestation({
    issuerKeyText: o.issuerKeyText, tenant, agent: o.agent, agentKey: publicKeyOf(agentKeyText, { tenant, agent: `ap:${o.agent}` }), codeDigest: digest,
    spend: o.spend !== undefined ? o.spend : ROLE_CEILING[o.agent].spends ? DEFAULT_PAYER_SPEND : null,
    now, ttlMs: o.ttlMs ?? ATTESTATION_TTL_MS, nonce: secureRandomB64u(18),
  });
  const id = attestationId(attestation.statement);
  db.transaction(() => {
    db.prepare("UPDATE ap2_attestations SET status = 'superseded' WHERE tenant = ? AND agent = ? AND status = 'current'").run(tenant, o.agent);
    db.prepare("INSERT INTO ap2_attestations (attestation_id, tenant, agent, signed_json, status, issued_at, expires_at) VALUES (?, ?, ?, ?, 'current', ?, ?)")
      .run(id, tenant, o.agent, JSON.stringify(attestation), attestation.statement.issued_at, attestation.statement.expires_at);
    audit(db, "human", "ap2.agent_attested", o.agent, { by: o.by, attestation_id: id, agent_key_id: attestation.statement.agent_key.key_id, capabilities: attestation.statement.capabilities.join(","), model: attestation.statement.model, expires_at: attestation.statement.expires_at }, now);
  })();
  return { attestation, id, agentKeyText };
}

/** The agent's current statement as recorded (checked by whoever reads it), or null. */
export function currentAttestation(db: DB, agent: ApRole): { id: string; attestation: SignedAttestation } | null {
  const tenant = ap2Tables(db);
  const r = db.prepare("SELECT attestation_id, signed_json FROM ap2_attestations WHERE tenant = ? AND agent = ? AND status = 'current'").get(tenant, agent) as { attestation_id: string; signed_json: string } | undefined;
  return r ? { id: r.attestation_id, attestation: JSON.parse(r.signed_json) as SignedAttestation } : null;
}

/** Revokes the agent's current statement at once (a restriction: no passkey needed). */
export function revokeAttestation(db: DB, agent: ApRole, reason: string, by: string, now = new Date()): boolean {
  const tenant = ap2Tables(db);
  const r = db.prepare("UPDATE ap2_attestations SET status = 'revoked' WHERE tenant = ? AND agent = ? AND status = 'current'").run(tenant, agent);
  if (r.changes) audit(db, "human", "ap2.agent_attestation_revoked", agent, { by, reason: reason.slice(0, 200) }, now);
  return r.changes > 0;
}

// --- Chains ----------------------------------------------------------------------------------------------------------

/**
 * Files the mandate chain of a payment proposal `agent` made: its intent signed with the agent's key, Purser's checkout
 * and payment mandates with the company's issuer key. Throws when a key, the statement or the terms do not allow it.
 */
export function fileMandateChain(db: DB, o: { proposalId: string; agent: ApRole; agentKeyText: string; issuerKeyText: string; model: string | null; now?: Date }): MandateChain {
  const now = o.now ?? new Date();
  const tenant = ap2Tables(db);
  const p = db.prepare("SELECT terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(o.proposalId) as { terms_json: string; terms_sha256: string } | undefined;
  if (!p) throw new Error(`no proposal ${o.proposalId}`);
  const terms = JSON.parse(p.terms_json) as Record<string, unknown>;
  if (termsHash(terms as Terms) !== p.terms_sha256) throw new Error(`${o.proposalId}: the stored terms do not hash to the filed hash`);
  const issuer = currentIssuer(db);
  if (!issuer || publicKeyOf(o.issuerKeyText, { tenant, agent: ISSUER_AGENT }).key_id !== issuer.key_id) throw new Error("the chain is signed with the company's current issuer key only");
  const att = currentAttestation(db, o.agent);
  if (!att) throw new Error(`${o.agent} has no capability statement`);
  const chain = buildMandateChain({
    tenant, terms, termsSha256: p.terms_sha256, attestation: att.attestation, attestationId: att.id,
    agentKeyText: o.agentKeyText, issuerKeyText: o.issuerKeyText, issuer, model: o.model, now, nonce: secureRandomB64u(18),
  });
  db.transaction(() => {
    db.prepare("INSERT INTO ap2_mandate_chains (proposal_id, tenant, chain_json, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(tenant, proposal_id) DO UPDATE SET chain_json = excluded.chain_json, created_at = excluded.created_at")
      .run(o.proposalId, tenant, jcs(chain as unknown as Json), now.toISOString());
    audit(db, "system", "ap2.mandate_chain_filed", o.proposalId, { agent: o.agent, attestation_id: att.id, transaction_id: chain.payment.body.transaction_id, terms_sha256: p.terms_sha256 }, now);
  })();
  return chain;
}

/** The proposal's chain as stored, with the CFO's passkey authorizations attached (none yet before the approval); null when none was filed. */
export function exportMandateChain(db: DB, proposalId: string): MandateChain | null {
  ap2Tables(db);
  return storedChain(db, proposalId) as MandateChain | null;
}

/** The chain of a proposal checked against this ledger: its company, its issuer key, the stored terms, the enrolled passkeys, the code here. */
export function checkStoredChain(db: DB, proposalId: string, now = new Date()): ChainVerdict | { ok: false; code: "ap2_none" | "attestation_revoked"; why: string; checks: ChainCheck[] } {
  const tenant = ap2Tables(db);
  const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string } | undefined;
  const chain = exportMandateChain(db, proposalId);
  if (!p || !chain) return { ok: false, code: "ap2_none", why: `${proposalId} has no AP2 mandate chain`, checks: [] };
  // A statement revoked since the chain was filed stands for nothing (the chain carries the statement as it was signed).
  const attId = (chain.intent as { body?: { attestation_id?: unknown } } | undefined)?.body?.attestation_id;
  const att = typeof attId === "string" ? db.prepare("SELECT status FROM ap2_attestations WHERE tenant = ? AND attestation_id = ?").get(tenant, attId) as { status: string } | undefined : undefined;
  if (att?.status === "revoked") return { ok: false, code: "attestation_revoked", why: `the agent's capability statement ${attId as string} was revoked`, checks: [] };
  const issuer = currentIssuer(db);
  return verifyMandateChain(chain, {
    tenant, issuers: issuer ? [issuer] : [], passkeys: passkeyAuthorizations(db, proposalId, p.terms_sha256).pinned, requireHybrid: hybridRequired(db), now,
    expect: { proposal_id: proposalId, terms_sha256: p.terms_sha256 }, requireUserAuthorization: true, codeDigest,
  });
}

/** The execution guard's check: null when the chain stands in full, else why not. */
export function mandateChainRefusal(db: DB, proposalId: string, now = new Date()): string | null {
  const v = checkStoredChain(db, proposalId, now);
  if (v.ok && v.complete) return null;
  const why = v.ok ? "a check of the chain could not be made here" : `${v.code}: ${v.why}`;
  audit(db, "system", "ap2.mandate_chain_refused", proposalId, { reason: why.slice(0, 400) }, now);
  return why;
}

/** When a supplier payment is filed: its chain, if the proposing agent's key and the issuer's are held here; else recorded as not filed. */
export function fileChainOnProposal(db: DB, proposalId: string, origin: { agent?: string | null; model?: string | null } | null, now: Date): void {
  const agent: ApRole = isApRole(origin?.agent) ? origin.agent : "payer";
  const issuerText = keyText("issuer"), agentText = keyText(agent);
  if (!issuerText || !agentText) return;
  try {
    fileMandateChain(db, { proposalId, agent, agentKeyText: agentText, issuerKeyText: issuerText, model: origin?.model ?? null, now });
  } catch (e) {
    audit(db, "system", "ap2.mandate_chain_not_filed", proposalId, { agent, reason: (e as Error).message.slice(0, 300) }, now);
  }
}

ap2Hook.refusal = mandateChainRefusal as NonNullable<typeof ap2Hook.refusal>;
ap2Hook.filed = fileChainOnProposal as NonNullable<typeof ap2Hook.filed>;
