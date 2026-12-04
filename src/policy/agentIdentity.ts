// Know your agent (26 Nov): a signed agent identity on every money-relevant request (docs/security/agent-identity.md).
// Each agent principal (./principals.ts) gets a signing key when it is created and each time its key is rotated.
// The ledger keeps the public keys only (principal_identity_keys, principal_identity_pq); the private key goes to whoever
// holds the agent's credentials, as the principal's bearer key does: returned once by rotation (the CLI writes it to a
// key file, mode 0600, under KIT11_KEYS_DIR), and held in this process for an agent that runs in it. Never in the
// ledger, git or a log.
//
// Hybrid keys (4 Dec, src/crypto/agentIdentitySuite.ts): a new key is Ed25519 + ML-DSA-65 (the level a parameter: -87 is its own
// suite), each half with its own secret. Its requests carry both signatures (proof v2) over a domain-separated message
// that names the suite and the company (the ledger's tenant id), and the agent API requires both. Once an agent has a
// hybrid key, an Ed25519-only proof from it is refused as a downgrade, and it is never issued a classical key again. A
// key is rotated by the owner (a new key, the old one signing it when this process holds it) or by the agent itself (a
// rotation statement signed by the old key and the new one: acceptKeyRotation), and revoked by the owner
// (revokeIdentityKey). Agents made before keep their Ed25519 key, labelled classical only, until their next rotation
// makes them hybrid (the migration path); a company can require hybrid agents (requireHybridAgents), after which an
// Ed25519-only proof is refused from every agent.
//
// The agent signs a canonical envelope (JCS, RFC 8785): its id, its key's id, the method, the tool name or path, the
// SHA-256 of the body, the time and a fresh nonce (v2 adds the suite and the company). The agent API checks, in this
// order: the proof's shape, that it is this agent's, that the principal is active, the downgrade and the company, that
// the key is its current one and not revoked, the signatures, that the envelope is this request's, the time within
// five minutes, and last the nonce (never seen before for that key; kept past the window). Each refusal is audited as
// principal.identity_refused with its reason code.
//
// Rollout: PURSER_AGENT_IDENTITY = required | optional | off. The runner's agent API (npm run mcp) is required unless the
// owner sets it (agentApiIdentityMode). optional checks a proof when there is one and audits a request without one
// (principal.identity_absent); required refuses it; an unknown value counts as required. A company that requires hybrid
// agents refuses an unsigned request in optional mode too.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { z } from "zod";
import { audit } from "../audit/log.js";
import { secureRandomB64u, secureRandomBytes } from "../crypto/random.js";
import type { DB } from "../db/open.js";
import {
  agentPqSync, hybridKeyId, hybridMessage, isHybridSuite, isSuite, KEY_ID_V2, PQ_LEVELS, pqKeyFromSeed, pqSignLeg, pqVerifyLeg, SUITE_ED25519, SUITES, suiteOfLevel,
  AGENT_PQ_DEFAULT, type AgentContext, type AgentSuite, type HybridEnvelope, type HybridProof, type HybridSuite, type PqLevel,
} from "../crypto/agentIdentitySuite.js";
import { identityHook } from "./identityHook.js";

export type IdentityMode = "required" | "optional" | "off";
/** How far the signer's clock may be from ours, either way. */
export const IDENTITY_WINDOW_S = 300;
/** The MCP request's _meta key, and the HTTP header, that carry the proof. */
export const IDENTITY_META = "purser/agent-identity";
export const IDENTITY_HEADER = "purser-agent-identity";

export const IDENTITY_REFUSED = "principal.identity_refused";
export type IdentityCode =
  | "identity_missing" | "identity_malformed" | "identity_wrong_agent" | "identity_principal_inactive" | "identity_no_key" | "identity_key_rotated"
  | "identity_unknown_key" | "identity_bad_signature" | "identity_request_mismatch" | "identity_body_mismatch" | "identity_stale" | "identity_nonce_reused"
  // Hybrid keys (4 Dec).
  | "identity_pq_leg_missing" | "identity_bad_pq_signature" | "identity_pq_unavailable" | "identity_downgrade" | "identity_hybrid_required"
  | "identity_wrong_tenant" | "identity_suite_mismatch" | "identity_key_revoked";

/** What the agent signs with an Ed25519-only (legacy) key: these fields, as JCS. */
export interface IdentityEnvelope { v: 1; agent: string; key_id: string; method: string; target: string; body_sha256: string; ts: string; nonce: string }
/** The envelope and its signature (base64url), as sent. */
export interface IdentityProof extends IdentityEnvelope { sig: string }
export type { HybridEnvelope, HybridProof };
/** A proof as sent: v1 (Ed25519 alone, legacy) or v2 (hybrid, both legs). */
export type AnyIdentityProof = IdentityProof | HybridProof;

export function identityMode(env: Record<string, string | undefined> = typeof process === "undefined" ? {} : process.env): IdentityMode {
  const v = env.PURSER_AGENT_IDENTITY?.trim();
  if (!v) return "optional";
  return v === "optional" || v === "off" ? v : "required";
}

/**
 * The mode of the runner's own agent API (npm run mcp, the surface outside agents connect to): required unless the owner
 * sets PURSER_AGENT_IDENTITY to optional or off. In-process harnesses (the lab, the red team, the tests) pass their own.
 */
export function agentApiIdentityMode(env: Record<string, string | undefined> = typeof process === "undefined" ? {} : process.env): IdentityMode {
  return env.PURSER_AGENT_IDENTITY?.trim() ? identityMode(env) : "required";
}

const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
/** A body as bytes (an HTTP body) is hashed as it is; a parsed one (an MCP tool's arguments) as its JCS text. */
export const bodyHash = (body: unknown): string => sha256(typeof body === "string" || body instanceof Uint8Array ? body : jcs((body ?? null) as Json));
const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");

// --- The ledger's tables -------------------------------------------------------------------------------------------------

export function identityTables(db: DB): void {
  db.exec(`CREATE TABLE IF NOT EXISTS principal_identity_keys (key_id TEXT PRIMARY KEY, principal_id TEXT NOT NULL, public_key TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('current', 'retired')), created_at TEXT NOT NULL, retired_at TEXT);
  CREATE UNIQUE INDEX IF NOT EXISTS principal_identity_current ON principal_identity_keys (principal_id) WHERE status = 'current';
  CREATE TABLE IF NOT EXISTS agent_identity_nonces (key_id TEXT NOT NULL, nonce TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (key_id, nonce));
  CREATE TABLE IF NOT EXISTS principal_identity_pq (key_id TEXT PRIMARY KEY, principal_id TEXT NOT NULL, tenant TEXT NOT NULL, suite TEXT NOT NULL,
    pq_public_key TEXT NOT NULL, rotated_from TEXT, rotation_json TEXT, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS principal_identity_pq_principal ON principal_identity_pq (principal_id);
  CREATE TABLE IF NOT EXISTS principal_identity_revoked (key_id TEXT PRIMARY KEY, principal_id TEXT NOT NULL, reason TEXT NOT NULL, revoked_by TEXT NOT NULL, revoked_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS agent_identity_settings (name TEXT PRIMARY KEY, value TEXT NOT NULL, set_by TEXT NOT NULL, set_at TEXT NOT NULL);`);
}

// --- The company (tenant) and its policy -----------------------------------------------------------------------------------

const TENANT = /^[A-Za-z0-9:_.-]{1,80}$/;
const setting = (db: DB, name: string): string | null => {
  identityTables(db);
  return (db.prepare("SELECT value FROM agent_identity_settings WHERE name = ?").get(name) as { value: string } | undefined)?.value ?? null;
};

/**
 * This ledger's company id, inside every hybrid key's id and every v2 proof: a proof or key of another company's ledger
 * is refused here. Made once at random (ten_…) unless the owner or the Cloud engine pinned the company's own id first.
 */
export function identityTenant(db: DB, now = new Date()): string {
  const t = setting(db, "tenant");
  if (t) return t;
  const made = `ten_${secureRandomB64u(16)}`;
  db.prepare("INSERT OR IGNORE INTO agent_identity_settings (name, value, set_by, set_at) VALUES ('tenant', ?, 'system', ?)").run(made, now.toISOString());
  return setting(db, "tenant")!;
}

/** Pins the ledger's company id (before any hybrid key is made). Refuses another id once one is set. */
export function setIdentityTenant(db: DB, tenant: string, by: string, now = new Date()): void {
  if (!TENANT.test(tenant)) throw new Error("a tenant id is 1 to 80 letters, digits, ':', '_', '.' or '-'");
  const t = setting(db, "tenant");
  if (t === tenant) return;
  if (t) throw new Error(`this ledger's agent keys belong to tenant ${t}; it is not moved to ${tenant}`);
  db.prepare("INSERT INTO agent_identity_settings (name, value, set_by, set_at) VALUES ('tenant', ?, ?, ?)").run(tenant, by, now.toISOString());
  audit(db, "human", "principal.identity_tenant_set", tenant, { by }, now);
}

/** Whether this company requires hybrid agent keys: an Ed25519-only proof is then refused from every agent. */
export const hybridRequired = (db: DB): boolean => setting(db, "require_hybrid") === "1";

/** Requires hybrid agents from now on (a tightening: at once, like a revocation). */
export function requireHybridAgents(db: DB, by: string, now = new Date()): void {
  identityTables(db);
  db.prepare("INSERT INTO agent_identity_settings (name, value, set_by, set_at) VALUES ('require_hybrid', '1', ?, ?) ON CONFLICT(name) DO UPDATE SET value = '1', set_by = excluded.set_by, set_at = excluded.set_at").run(by, now.toISOString());
  const classical = (db.prepare(`SELECT k.principal_id FROM principal_identity_keys k LEFT JOIN principal_identity_pq q ON q.key_id = k.key_id WHERE k.status = 'current' AND q.key_id IS NULL ORDER BY k.principal_id`).all() as { principal_id: string }[]).map((r) => r.principal_id);
  audit(db, "human", "principal.identity_hybrid_required", "agents", { by, classical_agents: classical.join(", ").slice(0, 300) }, now);
}

/** Allows Ed25519-only agents again: a loosening, so it names the CFO's approval of it (a proposal id); audited. */
export function allowClassicalAgents(db: DB, by: string, cfoApproval: string, now = new Date()): void {
  if (!/^P-\d{4,}$/.test(cfoApproval)) throw new Error("allowing classical-only agent keys again is a loosening: name the CFO's approved proposal (P-…)");
  identityTables(db);
  db.prepare("INSERT INTO agent_identity_settings (name, value, set_by, set_at) VALUES ('require_hybrid', '0', ?, ?) ON CONFLICT(name) DO UPDATE SET value = '0', set_by = excluded.set_by, set_at = excluded.set_at").run(by, now.toISOString());
  audit(db, "human", "principal.identity_hybrid_relaxed", "agents", { by, approval: cfoApproval }, now);
}

// --- Key material ----------------------------------------------------------------------------------------------------------

/** A hybrid key as its holder keeps it: armored JSON with both private halves, each its own secret. */
export interface HybridKey {
  suite: HybridSuite; tenant: string; agent: string; key_id: string;
  ed: KeyObject; edSpki: string;
  level: PqLevel; pqSecret: Uint8Array; pqPublic: string;
}
const ARMOR_BEGIN = "-----BEGIN PURSER AGENT KEY-----", ARMOR_END = "-----END PURSER AGENT KEY-----";
const KEY_SCHEMA = "purser.agent-key/v1";
// RFC 8410: the PKCS#8 wrapping of a raw 32-byte Ed25519 seed.
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const B64U = /^[A-Za-z0-9_-]+$/;
const KeyFile = z.strictObject({
  schema: z.literal(KEY_SCHEMA), suite: z.string().max(80), tenant: z.string().regex(TENANT), agent: z.string().regex(/^[a-z0-9:_-]{1,80}$/), key_id: z.string().regex(KEY_ID_V2),
  ed25519_seed: z.string().length(43).regex(B64U), ml_dsa_seed: z.string().length(43).regex(B64U),
});

/** Whether a text is an armored hybrid key (else it is read as an Ed25519 PEM). */
export const isHybridKeyText = (text: string): boolean => text.includes(ARMOR_BEGIN);

function armor(o: z.infer<typeof KeyFile>): string {
  const body = Buffer.from(JSON.stringify(o), "utf8").toString("base64");
  return `${ARMOR_BEGIN}\n${body.match(/.{1,64}/g)!.join("\n")}\n${ARMOR_END}\n`;
}

/** The hybrid key in an armored text; throws (naming no secret) when it is not one, or when its two seeds share bytes. */
export function parseHybridKey(text: string): HybridKey {
  const m = text.match(/-----BEGIN PURSER AGENT KEY-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END PURSER AGENT KEY-----/);
  if (!m) throw new Error("not a Purser agent key");
  let o: z.infer<typeof KeyFile>;
  try { o = KeyFile.parse(JSON.parse(Buffer.from(m[1]!.replace(/\s+/g, ""), "base64").toString("utf8"))); } catch { throw new Error("the Purser agent key is malformed"); }
  if (!isHybridSuite(o.suite)) throw new Error(`the agent key's suite ${o.suite.slice(0, 60)} is not a hybrid suite`);
  const edSeed = Buffer.from(o.ed25519_seed, "base64url"), pqSeed = Buffer.from(o.ml_dsa_seed, "base64url");
  // Two secrets, never one: a key whose ML-DSA seed is its Ed25519 seed (or shares half of it) is refused.
  if (edSeed.subarray(0, 16).equals(pqSeed.subarray(0, 16)) || edSeed.subarray(16).equals(pqSeed.subarray(16))) throw new Error("the agent key's two halves share their seed: each needs its own secret");
  const ed = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, edSeed]), format: "der", type: "pkcs8" });
  const edSpki = b64u(createPublicKey(ed).export({ type: "spki", format: "der" }));
  const level = SUITES[o.suite].level!;
  const pq = pqKeyFromSeed(level, pqSeed);
  const pqPublic = b64u(pq.publicKey);
  if (hybridKeyId({ suite: o.suite, tenant: o.tenant, agent: o.agent, ed25519: edSpki, pq_public_key: pqPublic }) !== o.key_id) throw new Error("the agent key's id is not its keys' id");
  return { suite: o.suite, tenant: o.tenant, agent: o.agent, key_id: o.key_id, ed, edSpki, level, pqSecret: pq.secretKey, pqPublic };
}

/** A new hybrid key for an agent of a company: two fresh secrets (never one derived from the other). Armored text. */
export function newHybridKeyText(o: { tenant: string; agent: string; level?: PqLevel }): string {
  const level = o.level ?? AGENT_PQ_DEFAULT;
  const suite = suiteOfLevel(level);
  const edSeed = secureRandomBytes(32), pqSeed = secureRandomBytes(32);
  const ed = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8_PREFIX, edSeed]), format: "der", type: "pkcs8" });
  const edSpki = b64u(createPublicKey(ed).export({ type: "spki", format: "der" }));
  const pqPublic = b64u(pqKeyFromSeed(level, pqSeed).publicKey);
  const key_id = hybridKeyId({ suite, tenant: o.tenant, agent: o.agent, ed25519: edSpki, pq_public_key: pqPublic });
  return armor({ schema: KEY_SCHEMA, suite, tenant: o.tenant, agent: o.agent, key_id, ed25519_seed: b64u(edSeed), ml_dsa_seed: b64u(pqSeed) });
}

/** The public halves of a hybrid key, as the ledger keeps them. */
export const hybridPublic = (k: HybridKey) => ({ key_id: k.key_id, suite: k.suite, tenant: k.tenant, agent: k.agent, ed25519: k.edSpki, pq_public_key: k.pqPublic });

// --- The keys ----------------------------------------------------------------------------------------------------------------

/** Private keys held by this process, for the agents that run in it (the key text: an Ed25519 PEM or an armored hybrid key). */
const HELD = new Map<string, { key_id: string; text: string }>();
type Sink = (principalId: string, keyId: string, privatePem: string) => void;
let sink: Sink | null = null;
type Source = (principalId: string) => string | null;
let source: Source | null = null;
/** Where a node process keeps a new private key besides holding it (the CLIs: a key file, mode 0600). */
export function onIdentityKey(s: Sink | null): void { sink = s; }
/** Where a node process finds an agent's current private key (the CLIs: its key file), so a rotation can be signed by it. */
export function onIdentityKeyRead(s: Source | null): void { source = s; }
export function heldIdentityKey(principalId: string): { key_id: string; private_pem: string } | null {
  const h = HELD.get(principalId);
  return h ? { key_id: h.key_id, private_pem: h.text } : null;
}

interface KeyRow { key_id: string; principal_id: string; public_key: string; status: "current" | "retired" }
interface PqRow { key_id: string; principal_id: string; tenant: string; suite: string; pq_public_key: string; rotated_from: string | null; rotation_json: string | null }

const pqRow = (db: DB, keyId: string) => db.prepare("SELECT * FROM principal_identity_pq WHERE key_id = ?").get(keyId) as PqRow | undefined;
const revoked = (db: DB, keyId: string) => db.prepare("SELECT reason, revoked_at FROM principal_identity_revoked WHERE key_id = ?").get(keyId) as { reason: string; revoked_at: string } | undefined;

/** Whether the agent has ever had a hybrid key: from then on it is never issued, nor accepted with, an Ed25519-only key. */
export function isHybridAgent(db: DB, principalId: string): boolean {
  identityTables(db);
  return !!db.prepare("SELECT 1 FROM principal_identity_pq WHERE principal_id = ? LIMIT 1").get(principalId);
}
/** The highest suite rank the agent has held (0: never hybrid). */
const highestRank = (db: DB, principalId: string): number =>
  Math.max(0, ...(db.prepare("SELECT suite FROM principal_identity_pq WHERE principal_id = ?").all(principalId) as { suite: string }[]).map((r) => (isSuite(r.suite) ? SUITES[r.suite].rank : 0)));

export function currentIdentityKey(db: DB, principalId: string): { key_id: string; public_key: string; suite: AgentSuite } | null {
  identityTables(db);
  const r = db.prepare("SELECT key_id, public_key FROM principal_identity_keys WHERE principal_id = ? AND status = 'current'").get(principalId) as KeyRow | undefined;
  if (!r) return null;
  const q = pqRow(db, r.key_id);
  return { key_id: r.key_id, public_key: r.public_key, suite: q && isSuite(q.suite) ? q.suite : SUITE_ED25519 };
}

/** A key's id: from its public key, so the agent holding the private key can name it. */
const keyIdOf = (spki: Uint8Array) => `aik_${sha256(spki).slice(0, 16)}`;
/** The key id of a private key text: an Ed25519 PEM's aik_ id, or a hybrid key's aik2_ id. */
export const identityKeyId = (privatePem: string): string =>
  isHybridKeyText(privatePem) ? parseHybridKey(privatePem).key_id : keyIdOf(createPublicKey(createPrivateKey(privatePem)).export({ type: "spki", format: "der" }));

/**
 * A new key for the principal: its public halves become its current key (the previous is retired), the private key is
 * returned once and held here. Hybrid (Ed25519 + ML-DSA-65) unless `suite` says otherwise. An agent that has had a
 * hybrid key, or a company that requires hybrid agents, is never issued an Ed25519-only key (refused: a downgrade); a new
 * principal whose runtime cannot run ML-DSA gets an Ed25519 key, labelled and audited. When this process holds the
 * previous key (or its key file is readable), it signs the new one (a rotation statement, kept with the key). Null
 * where the runtime cannot make an Ed25519 key (the principal then has none).
 */
export function issueIdentityKey(db: DB, principalId: string, now = new Date(), o: { suite?: AgentSuite } = {}): { key_id: string; private_pem: string; suite: AgentSuite } | null {
  identityTables(db);
  const hybridAgent = isHybridAgent(db, principalId);
  let suite: AgentSuite = o.suite ?? suiteOfLevel(AGENT_PQ_DEFAULT);
  if (isHybridSuite(suite) && !agentPqSync()) {
    if (o.suite || hybridAgent || hybridRequired(db)) throw new Error(`${principalId}'s key is not issued: ML-DSA is not available here, and an Ed25519-only key would be a downgrade`);
    suite = SUITE_ED25519;
    audit(db, "system", "principal.identity_key_classical", principalId, { why: "ML-DSA is not available in this runtime: an Ed25519-only key, labelled; the next rotation where ML-DSA runs makes it hybrid" }, now);
  }
  if (SUITES[suite].rank < highestRank(db, principalId) || (suite === SUITE_ED25519 && (hybridAgent || hybridRequired(db)))) {
    throw new Error(`${principalId} ${hybridAgent ? "has held a hybrid key" : "is in a company that requires hybrid agents"}: a ${SUITES[suite].label} key would be a downgrade`);
  }
  let text: string, key_id: string, spki: string, pq: { tenant: string; suite: HybridSuite; pq_public_key: string } | null = null;
  if (suite === SUITE_ED25519) {
    let pair: { publicKey: KeyObject; privateKey: KeyObject };
    try { pair = generateKeyPairSync("ed25519"); } catch { return null; }
    const der = pair.publicKey.export({ type: "spki", format: "der" });
    key_id = keyIdOf(der);
    spki = der.toString("base64url");
    text = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  } else {
    const tenant = identityTenant(db, now);
    text = newHybridKeyText({ tenant, agent: principalId, level: SUITES[suite].level! });
    const k = parseHybridKey(text);
    key_id = k.key_id;
    spki = k.edSpki;
    pq = { tenant, suite: k.suite, pq_public_key: k.pqPublic };
  }
  // The previous key signs the new one when this process can reach it (held, or its key file).
  const prev = currentIdentityKey(db, principalId);
  let rotation: SignedRotation | null = null;
  if (prev && pq) {
    const oldText = HELD.get(principalId)?.text ?? source?.(principalId) ?? null;
    try { if (oldText && identityKeyId(oldText) === prev.key_id) rotation = signKeyRotation(oldText, text, { agent: principalId, tenant: pq.tenant, now }); } catch { rotation = null; }
  }
  db.transaction(() => {
    db.prepare("UPDATE principal_identity_keys SET status = 'retired', retired_at = ? WHERE principal_id = ? AND status = 'current'").run(now.toISOString(), principalId);
    db.prepare("INSERT INTO principal_identity_keys (key_id, principal_id, public_key, status, created_at) VALUES (?, ?, ?, 'current', ?)").run(key_id, principalId, spki, now.toISOString());
    if (pq) {
      db.prepare("INSERT INTO principal_identity_pq (key_id, principal_id, tenant, suite, pq_public_key, rotated_from, rotation_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(key_id, principalId, pq.tenant, pq.suite, pq.pq_public_key, prev?.key_id ?? null, rotation ? JSON.stringify(rotation) : null, now.toISOString());
    }
  })();
  if (prev && pq && prev.suite === SUITE_ED25519) audit(db, "system", "principal.identity_migrated", principalId, { from: prev.key_id, to: key_id, suite, signed_by_previous: !!rotation }, now);
  HELD.set(principalId, { key_id, text });
  sink?.(principalId, key_id, text);
  return { key_id, private_pem: text, suite };
}

/**
 * Revokes one key of an agent (the owner's act: a stolen or leaked key). A request or rotation signed with it is refused
 * from then on (identity_key_revoked); a revoked current key leaves the agent without one until the owner rotates it.
 */
export function revokeIdentityKey(db: DB, principalId: string, keyId: string, reason: string, by: string, now = new Date()): void {
  identityTables(db);
  const k = db.prepare("SELECT * FROM principal_identity_keys WHERE key_id = ?").get(keyId) as KeyRow | undefined;
  if (!k || k.principal_id !== principalId) throw new Error(`${keyId} is not a key of ${principalId}`);
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO principal_identity_revoked (key_id, principal_id, reason, revoked_by, revoked_at) VALUES (?, ?, ?, ?, ?)").run(keyId, principalId, reason.slice(0, 200), by, now.toISOString());
    db.prepare("UPDATE principal_identity_keys SET status = 'retired', retired_at = COALESCE(retired_at, ?) WHERE key_id = ?").run(now.toISOString(), keyId);
  })();
  if (HELD.get(principalId)?.key_id === keyId) HELD.delete(principalId);
  audit(db, "human", "principal.identity_key_revoked", principalId, { key_id: keyId, by, reason: reason.slice(0, 200) }, now);
}

// --- Signing (the agent's side) ----------------------------------------------------------------------------------------

/**
 * The agent signs one request. With a hybrid key (armored text): a v2 proof, both legs, its company and suite from the
 * key. With an Ed25519 PEM: a v1 proof (keyId: its key's id, worked out from the key when left out).
 */
export function signAgentRequest(privatePem: string, r: { agent: string; keyId?: string; method: string; target: string; body: unknown; now?: Date; nonce?: string; deterministic?: boolean }): AnyIdentityProof {
  const common = {
    agent: r.agent, method: r.method, target: r.target, body_sha256: bodyHash(r.body), ts: (r.now ?? new Date()).toISOString(),
    nonce: r.nonce ?? secureRandomB64u(18),
  };
  if (isHybridKeyText(privatePem)) {
    const k = parseHybridKey(privatePem);
    const env: HybridEnvelope = { v: 2, suite: k.suite, tenant: k.tenant, key_id: r.keyId ?? k.key_id, ...common };
    return { ...env, ...hybridLegs(k, "request", env, r.deterministic) };
  }
  const env: IdentityEnvelope = { v: 1, key_id: r.keyId ?? identityKeyId(privatePem), ...common };
  return { ...env, sig: sign(null, Buffer.from(jcs(env as unknown as Json), "utf8"), createPrivateKey(privatePem)).toString("base64url") };
}

/** Both legs of a hybrid key over one envelope, under one context. */
export function hybridLegs(k: HybridKey, ctx: AgentContext, envelope: object, deterministic = false): { sig: string; pq_sig: string } {
  const msg = hybridMessage(ctx, envelope);
  return { sig: b64u(sign(null, msg, k.ed)), pq_sig: b64u(pqSignLeg(k.level, ctx, msg, k.pqSecret, { deterministic })) };
}

/** The proof as one header value (base64url of its JSON), and back; null for anything that is not one. */
export const proofHeader = (p: AnyIdentityProof): string => Buffer.from(JSON.stringify(p), "utf8").toString("base64url");
export function proofFromHeader(v: string | null | undefined): AnyIdentityProof | null {
  // A hybrid proof carries an ML-DSA signature (4,412 base64url characters at ML-DSA-65, 6,170 at -87).
  if (!v || v.length > 12_288 || !/^[A-Za-z0-9_-]+$/.test(v)) return null;
  try {
    const p = parseProof(JSON.parse(Buffer.from(v, "base64url").toString("utf8")));
    return p && p.kind !== "stripped" ? p.proof : null;
  } catch { return null; }
}

const STR = (max: number, re: RegExp) => (x: unknown): x is string => typeof x === "string" && x.length <= max && re.test(x);
const COMMON = {
  agent: STR(80, /^[a-z0-9:_-]+$/), method: STR(40, /^[A-Za-z/_-]+$/), target: STR(200, /^[\x21-\x7e]+$/),
  body_sha256: STR(64, /^[0-9a-f]{64}$/), ts: STR(40, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/), nonce: STR(200, /^[A-Za-z0-9_-]{16,200}$/), sig: STR(200, /^[A-Za-z0-9_-]{80,90}$/),
};
const FIELDS_V1: Record<keyof IdentityProof, (x: unknown) => boolean> = { ...COMMON, v: (x) => x === 1, key_id: STR(40, /^aik_[0-9a-f]{16}$/) };
const FIELDS_V2: Record<keyof HybridProof, (x: unknown) => boolean> = {
  ...COMMON, v: (x) => x === 2, suite: isHybridSuite, tenant: STR(80, TENANT), key_id: STR(40, KEY_ID_V2), pq_sig: STR(6_200, /^[A-Za-z0-9_-]{4000,6200}$/),
};
type Parsed = { kind: "v1"; proof: IdentityProof } | { kind: "v2"; proof: HybridProof } | { kind: "stripped" };
const exactly = (o: Record<string, unknown>, fields: Record<string, (x: unknown) => boolean>) => {
  const keys = Object.keys(o);
  return keys.length === Object.keys(fields).length && keys.every((k) => Object.hasOwn(fields, k) && fields[k]!(o[k]));
};
/** The proof with exactly its version's fields, each well formed; "stripped" for a v2 proof without its ML-DSA leg; null otherwise. */
function parseProof(x: unknown): Parsed | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (o.v === 1) return exactly(o, FIELDS_V1) ? { kind: "v1", proof: o as unknown as IdentityProof } : null;
  if (o.v !== 2) return null;
  if (!Object.hasOwn(o, "pq_sig") || o.pq_sig === null || o.pq_sig === "") {
    const { pq_sig: _gone, ...rest } = o;
    const { pq_sig: _f, ...fields } = FIELDS_V2;
    return exactly(rest, fields) ? { kind: "stripped" } : null;
  }
  return exactly(o, FIELDS_V2) ? { kind: "v2", proof: o as unknown as HybridProof } : null;
}

// --- Verifying (the agent API's side) ---------------------------------------------------------------------------------

export type IdentityVerdict =
  | { ok: true; key_id: string | null; mode: IdentityMode; suite?: AgentSuite }
  | { ok: false; code: IdentityCode; why: string; mode: IdentityMode };

const edVerify = (spkiB64u: string, msg: Uint8Array, sig: string): boolean => {
  try { return verify(null, msg, createPublicKey({ key: Buffer.from(spkiB64u, "base64url"), format: "der", type: "spki" }), Buffer.from(sig, "base64url")); } catch { return false; }
};

/** Both legs of a hybrid signature against the stored key: null when both verify, else why not. */
function hybridLegsProblem(q: PqRow, spki: string, ctx: AgentContext, envelope: object, sig: string, pqSig: string): { code: IdentityCode; why: string } | null {
  const msg = hybridMessage(ctx, envelope);
  if (!edVerify(spki, msg, sig)) return { code: "identity_bad_signature", why: `the Ed25519 signature does not verify against ${q.key_id}` };
  const level = SUITES[q.suite as AgentSuite].level!;
  const v = pqVerifyLeg(level, ctx, msg, Buffer.from(pqSig, "base64url"), Buffer.from(q.pq_public_key, "base64url"));
  if (v === "unavailable") return { code: "identity_pq_unavailable", why: `the ${level.toUpperCase()} signature could not be checked here (@noble/post-quantum is not loaded): refused, never passed` };
  if (!v) return { code: "identity_bad_pq_signature", why: `the ${level.toUpperCase()} signature does not verify against ${q.key_id} under ${ctx === "request" ? "an agent request's" : `the ${ctx}`} context` };
  return null;
}

/**
 * Checks the request's proof. ok with key_id null: no proof was needed (off), or none came in optional mode. Every
 * refusal and every absence is audited; a verified request is too (principal.identity_verified, with its key and suite).
 */
export function verifyAgentIdentity(
  db: DB, req: { agent: string; method: string; target: string; body: unknown; proof: unknown },
  o: { mode?: IdentityMode; now?: Date; via: string },
): IdentityVerdict {
  const mode = o.mode ?? identityMode();
  if (mode === "off") return { ok: true, key_id: null, mode };
  const now = o.now ?? new Date();
  const target = req.target.slice(0, 120);
  const no = (code: IdentityCode, why: string, keyId?: string): IdentityVerdict => {
    audit(db, "system", IDENTITY_REFUSED, req.agent, { agent: req.agent, code, via: o.via, target, mode, ...(keyId ? { key_id: keyId } : {}) }, now);
    return { ok: false, code, why, mode };
  };
  identityTables(db);
  if (req.proof === undefined || req.proof === null) {
    if (mode === "required") return no("identity_missing", "this request carries no signed agent identity, and this agent API requires one");
    if (hybridRequired(db)) return no("identity_hybrid_required", "this company requires a hybrid (Ed25519 + ML-DSA) signature on every agent request; this one carries none");
    audit(db, "system", "principal.identity_absent", req.agent, { agent: req.agent, via: o.via, target }, now);
    return { ok: true, key_id: null, mode };
  }
  const parsed = parseProof(req.proof);
  if (!parsed) return no("identity_malformed", "the signed identity is not one: its fields are missing, extra or malformed");
  if (parsed.kind === "stripped") return no("identity_pq_leg_missing", "the hybrid proof carries no ML-DSA signature: both legs are required, one alone is refused");
  const p = parsed.proof;
  if (p.agent !== req.agent) return no("identity_wrong_agent", `the identity is signed for ${p.agent}, not for ${req.agent}`, p.key_id);
  const pr = db.prepare("SELECT status, expires_at FROM principals WHERE principal_id = ?").get(req.agent) as { status: string; expires_at: string | null } | undefined;
  if (pr && (pr.status !== "ACTIVE" || (pr.expires_at && Date.parse(pr.expires_at) <= now.getTime()))) return no("identity_principal_inactive", `${req.agent}'s identity was revoked or has expired`, p.key_id);
  // Downgrade: once an agent has a hybrid key, an Ed25519-only proof from it is refused, whichever key it names.
  if (p.v === 1 && isHybridAgent(db, req.agent)) return no("identity_downgrade", `${req.agent} has a hybrid key: an Ed25519-only proof from it is refused as a downgrade`, p.key_id);
  if (p.v === 1 && hybridRequired(db)) return no("identity_hybrid_required", `this company requires hybrid agent keys; ${req.agent}'s key ${p.key_id} is Ed25519 only (classical): its owner rotates it to a hybrid key (npm run principals -- rotate ${req.agent})`, p.key_id);
  if (p.v === 2 && p.tenant !== identityTenant(db, now)) return no("identity_wrong_tenant", "the identity is signed for another company's ledger, not this one", p.key_id);
  const key = db.prepare("SELECT * FROM principal_identity_keys WHERE key_id = ?").get(p.key_id) as KeyRow | undefined;
  // A revoked key is named as such, also when it was the agent's last key.
  const rv = key && key.principal_id === req.agent ? revoked(db, key.key_id) : undefined;
  if (rv) return no("identity_key_revoked", `${p.key_id} was revoked (${rv.reason}); it signs nothing`, p.key_id);
  if (!pr || !currentIdentityKey(db, req.agent)) return no("identity_no_key", `${req.agent} has no signing key yet; it gets one when its key is rotated`, p.key_id);
  if (!key || key.principal_id !== req.agent) return no("identity_unknown_key", `${p.key_id} is not a key of ${req.agent}`, p.key_id);
  const q = pqRow(db, key.key_id);
  if (q && q.tenant !== identityTenant(db, now)) return no("identity_wrong_tenant", `${p.key_id} belongs to another company's ledger`, p.key_id);
  if (p.v === 2 && (!q || q.suite !== p.suite || q.principal_id !== req.agent)) return no("identity_suite_mismatch", `${p.key_id} is ${q ? SUITES[q.suite as AgentSuite]?.label ?? "of an unknown suite" : "an Ed25519-only key"}, not ${p.suite}`, p.key_id);
  if (key.status !== "current") return no("identity_key_rotated", `${p.key_id} was replaced by a newer key; sign with the current one`, p.key_id);
  if (p.v === 2) {
    if (hybridKeyId({ suite: p.suite, tenant: q!.tenant, agent: req.agent, ed25519: key.public_key, pq_public_key: q!.pq_public_key }) !== key.key_id) return no("identity_unknown_key", `${p.key_id} is not the id of its stored keys`, p.key_id);
    const { sig, pq_sig, ...env } = p;
    const bad = hybridLegsProblem(q!, key.public_key, "request", env, sig, pq_sig);
    if (bad) return no(bad.code, bad.why, p.key_id);
  } else {
    const { sig, ...env } = p;
    if (!edVerify(key.public_key, Buffer.from(jcs(env as unknown as Json), "utf8"), sig)) return no("identity_bad_signature", `the signature does not verify against ${p.key_id}`, p.key_id);
  }
  if (p.method !== req.method || p.target !== req.target) return no("identity_request_mismatch", `the identity was signed for ${p.method} ${p.target.slice(0, 80)}, not this request`, p.key_id);
  if (p.body_sha256 !== bodyHash(req.body)) return no("identity_body_mismatch", "the request's body is not the one that was signed", p.key_id);
  const ts = Date.parse(p.ts);
  if (!Number.isFinite(ts) || Math.abs(ts - now.getTime()) > IDENTITY_WINDOW_S * 1000) return no("identity_stale", `signed at ${p.ts}: more than ${IDENTITY_WINDOW_S / 60} minutes from now`, p.key_id);
  // The nonce last, so a refused request never spends one. Kept for twice the window: no proof carrying it can still pass.
  if (!spendNonce(db, p.key_id, p.nonce, now)) return no("identity_nonce_reused", "this nonce was used before: a replay", p.key_id);
  const suite: AgentSuite = p.v === 2 ? p.suite : SUITE_ED25519;
  audit(db, "system", "principal.identity_verified", req.agent, { agent: req.agent, key_id: p.key_id, via: o.via, target, method: p.method, suite, ...(p.v === 1 ? { classical_only: true } : {}) }, now);
  return { ok: true, key_id: p.key_id, mode, suite };
}

function spendNonce(db: DB, keyId: string, nonce: string, now: Date): boolean {
  return db.transaction(() => {
    db.prepare("DELETE FROM agent_identity_nonces WHERE seen_at < ?").run(now.getTime() - 2 * IDENTITY_WINDOW_S * 1000);
    return db.prepare("INSERT OR IGNORE INTO agent_identity_nonces (key_id, nonce, seen_at) VALUES (?, ?, ?)").run(keyId, nonce, now.getTime()).changes === 1;
  })();
}

// --- Rotation by the agent: the new key signed by the old one --------------------------------------------------------------

export const ROTATION_SCHEMA = "purser.agent-key-rotation/v1";
/** What both keys sign when an agent rotates its own key: its company, itself, the old key and the new key's public halves. */
export interface RotationStatement {
  schema: typeof ROTATION_SCHEMA; tenant: string; agent: string; old_key_id: string;
  new_key: { key_id: string; suite: HybridSuite; ed25519: string; pq_public_key: string };
  ts: string; nonce: string;
}
/** The statement with the old key's legs (its ML-DSA leg null when the old key is Ed25519 only: the migration) and the new key's (proof of possession). */
export interface SignedRotation extends RotationStatement { old_sig: string; old_pq_sig: string | null; new_sig: string; new_pq_sig: string }

/** The agent signs its move from its old key (an Ed25519 PEM or a hybrid key) to its new hybrid key. */
export function signKeyRotation(oldText: string, newText: string, o: { agent: string; tenant: string; now?: Date; nonce?: string }): SignedRotation {
  const n = parseHybridKey(newText);
  const st: RotationStatement = {
    schema: ROTATION_SCHEMA, tenant: o.tenant, agent: o.agent, old_key_id: identityKeyId(oldText),
    new_key: { key_id: n.key_id, suite: n.suite, ed25519: n.edSpki, pq_public_key: n.pqPublic }, ts: (o.now ?? new Date()).toISOString(), nonce: o.nonce ?? secureRandomB64u(18),
  };
  const msg = hybridMessage("rotation", st);
  let old_sig: string, old_pq_sig: string | null = null;
  if (isHybridKeyText(oldText)) ({ sig: old_sig, pq_sig: old_pq_sig } = hybridLegs(parseHybridKey(oldText), "rotation", st));
  else old_sig = b64u(sign(null, msg, createPrivateKey(oldText)));
  const fresh = hybridLegs(n, "rotation", st);
  return { ...st, old_sig, old_pq_sig, new_sig: fresh.sig, new_pq_sig: fresh.pq_sig };
}

const RotationSchema = z.strictObject({
  schema: z.literal(ROTATION_SCHEMA), tenant: z.string().regex(TENANT), agent: z.string().regex(/^[a-z0-9:_-]{1,80}$/), old_key_id: z.string().max(40),
  new_key: z.strictObject({ key_id: z.string().regex(KEY_ID_V2), suite: z.string().max(80), ed25519: z.string().max(80).regex(B64U), pq_public_key: z.string().max(3_500).regex(B64U) }),
  ts: z.string().max(40), nonce: z.string().regex(/^[A-Za-z0-9_-]{16,200}$/),
  old_sig: z.string().max(100).regex(B64U), old_pq_sig: z.string().max(6_200).regex(B64U).nullable(), new_sig: z.string().max(100).regex(B64U), new_pq_sig: z.string().max(6_200).regex(B64U),
});

/**
 * An agent's own rotation (untrusted JSON, parsed with zod first): accepted only when the old key is the agent's current,
 * unrevoked key of this company and signs the statement (both legs when it is hybrid), the new key signs it too (proof of
 * possession), the new suite is hybrid and not below the old one (a downgrade), and the statement is fresh and new. The
 * old key is then retired and the new one is current, with the statement kept beside it.
 */
export function acceptKeyRotation(db: DB, rotation: unknown, o: { now?: Date; via: string }): { ok: true; key_id: string } | { ok: false; code: IdentityCode; why: string } {
  const now = o.now ?? new Date();
  identityTables(db);
  const parsed = RotationSchema.safeParse(rotation);
  const agent = parsed.success ? parsed.data.agent : "unknown";
  const no = (code: IdentityCode, why: string) => {
    audit(db, "system", IDENTITY_REFUSED, agent, { agent, code, via: o.via, target: "key rotation" }, now);
    return { ok: false as const, code, why };
  };
  if (!parsed.success) return no("identity_malformed", "the key rotation is not one: its fields are missing, extra or malformed");
  const r = parsed.data;
  const pr = db.prepare("SELECT status, expires_at FROM principals WHERE principal_id = ?").get(r.agent) as { status: string; expires_at: string | null } | undefined;
  if (!pr || pr.status !== "ACTIVE" || (pr.expires_at && Date.parse(pr.expires_at) <= now.getTime())) return no("identity_principal_inactive", `${r.agent} is not an active agent`);
  if (r.tenant !== identityTenant(db, now)) return no("identity_wrong_tenant", "the rotation is signed for another company's ledger");
  const old = db.prepare("SELECT * FROM principal_identity_keys WHERE key_id = ?").get(r.old_key_id) as KeyRow | undefined;
  if (!old || old.principal_id !== r.agent) return no("identity_unknown_key", `${r.old_key_id} is not a key of ${r.agent}`);
  const oldPq = pqRow(db, old.key_id);
  if (oldPq && oldPq.tenant !== r.tenant) return no("identity_wrong_tenant", `${old.key_id} belongs to another company's ledger`);
  const rv = revoked(db, old.key_id);
  if (rv) return no("identity_key_revoked", `${old.key_id} was revoked (${rv.reason}): a revoked key introduces no successor`);
  if (old.status !== "current") return no("identity_key_rotated", `${old.key_id} is not ${r.agent}'s current key`);
  if (!isHybridSuite(r.new_key.suite)) return no("identity_downgrade", "the new key is not hybrid: an agent rotates only to a hybrid key");
  const oldRank = oldPq && isSuite(oldPq.suite) ? SUITES[oldPq.suite].rank : 0;
  if (SUITES[r.new_key.suite].rank < Math.max(oldRank, highestRank(db, r.agent))) return no("identity_downgrade", `the new key's suite ${r.new_key.suite} is below what ${r.agent} has held`);
  const level = SUITES[r.new_key.suite].level!;
  if (Buffer.from(r.new_key.pq_public_key, "base64url").length !== PQ_LEVELS[level].publicKey) return no("identity_malformed", `an ${level.toUpperCase()} public key is ${PQ_LEVELS[level].publicKey} bytes`);
  if (hybridKeyId({ suite: r.new_key.suite, tenant: r.tenant, agent: r.agent, ed25519: r.new_key.ed25519, pq_public_key: r.new_key.pq_public_key }) !== r.new_key.key_id) return no("identity_unknown_key", "the new key's id is not its keys' id");
  if (db.prepare("SELECT 1 FROM principal_identity_keys WHERE key_id = ?").get(r.new_key.key_id)) return no("identity_unknown_key", "the new key is already known");
  const { old_sig, old_pq_sig, new_sig, new_pq_sig, ...st } = r;
  const statement = { ...st, new_key: { ...st.new_key } };
  // The old key's legs: both when it is hybrid; Ed25519 alone only for a classical old key (the migration).
  if (oldPq) {
    if (!old_pq_sig) return no("identity_pq_leg_missing", `${old.key_id} is hybrid: its rotation carries both its signatures`);
    const bad = hybridLegsProblem(oldPq, old.public_key, "rotation", statement, old_sig, old_pq_sig);
    if (bad) return no(bad.code, `the old key: ${bad.why}`);
  } else if (!edVerify(old.public_key, hybridMessage("rotation", statement), old_sig)) return no("identity_bad_signature", `the old key ${old.key_id} did not sign this rotation`);
  const fresh: PqRow = { key_id: r.new_key.key_id, principal_id: r.agent, tenant: r.tenant, suite: r.new_key.suite, pq_public_key: r.new_key.pq_public_key, rotated_from: old.key_id, rotation_json: null };
  const badNew = hybridLegsProblem(fresh, r.new_key.ed25519, "rotation", statement, new_sig, new_pq_sig);
  if (badNew) return no(badNew.code, `the new key: ${badNew.why}`);
  const ts = Date.parse(r.ts);
  if (!Number.isFinite(ts) || Math.abs(ts - now.getTime()) > IDENTITY_WINDOW_S * 1000) return no("identity_stale", `signed at ${r.ts}: more than ${IDENTITY_WINDOW_S / 60} minutes from now`);
  if (!spendNonce(db, old.key_id, r.nonce, now)) return no("identity_nonce_reused", "this rotation was presented before: a replay");
  db.transaction(() => {
    db.prepare("UPDATE principal_identity_keys SET status = 'retired', retired_at = ? WHERE key_id = ?").run(now.toISOString(), old.key_id);
    db.prepare("INSERT INTO principal_identity_keys (key_id, principal_id, public_key, status, created_at) VALUES (?, ?, ?, 'current', ?)").run(r.new_key.key_id, r.agent, r.new_key.ed25519, now.toISOString());
    db.prepare("INSERT INTO principal_identity_pq (key_id, principal_id, tenant, suite, pq_public_key, rotated_from, rotation_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(r.new_key.key_id, r.agent, r.tenant, r.new_key.suite, r.new_key.pq_public_key, old.key_id, JSON.stringify(r), now.toISOString());
  })();
  if (HELD.get(r.agent)?.key_id === old.key_id) HELD.delete(r.agent);
  audit(db, "system", "principal.identity_key_rotated_by_agent", r.agent, { agent: r.agent, from: old.key_id, to: r.new_key.key_id, suite: r.new_key.suite, via: o.via, ...(oldPq ? {} : { migrated_from_classical: true }) }, now);
  return { ok: true, key_id: r.new_key.key_id };
}

/** The agent's keys as the owner reads them: id, suite (labelled), status, revocation, and which key signed each rotation. */
export function identityKeyHistory(db: DB, principalId: string): { key_id: string; suite: AgentSuite; label: string; status: string; revoked: boolean; rotated_from: string | null; signed_by_previous: boolean; created_at: string }[] {
  identityTables(db);
  return (db.prepare("SELECT k.key_id, k.status, k.created_at, q.suite, q.rotated_from, q.rotation_json, r.key_id AS rev FROM principal_identity_keys k LEFT JOIN principal_identity_pq q ON q.key_id = k.key_id LEFT JOIN principal_identity_revoked r ON r.key_id = k.key_id WHERE k.principal_id = ? ORDER BY k.created_at, k.rowid")
    .all(principalId) as { key_id: string; status: string; created_at: string; suite: string | null; rotated_from: string | null; rotation_json: string | null; rev: string | null }[])
    .map((r) => {
      const suite: AgentSuite = r.suite && isSuite(r.suite) ? r.suite : SUITE_ED25519;
      return { key_id: r.key_id, suite, label: SUITES[suite].label, status: r.status, revoked: !!r.rev, rotated_from: r.rotated_from, signed_by_previous: !!r.rotation_json, created_at: r.created_at };
    });
}

// Loaded, this module makes each new principal's key pair (./principals.ts calls it through the hook).
identityHook.issue = issueIdentityKey as NonNullable<typeof identityHook.issue>;
