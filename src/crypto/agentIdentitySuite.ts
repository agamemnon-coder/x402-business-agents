// Hybrid agent identity (4 Dec; docs/security/agent-identity.md#hybrid-keys-ed25519--ml-dsa): the suites, contexts, key
// ids and message bytes an agent's hybrid key signs, shared by the runner's agent API (src/policy/agentIdentity.ts,
// Node) and the negotiation's signed offers (src/negotiate/offers.ts, Node and the cloud Worker; this module sits outside
// src/policy so the Worker's route table reaches no policy code). Agents are Purser's future users and their identities
// must outlast Ed25519, so a hybrid key is two keys used together:
//
// - Ed25519 (RFC 8032) and ML-DSA (FIPS 204, pure ML-DSA, never HashML-DSA), each with its OWN secret. The ML-DSA key is
//   generated from 32 fresh random bytes (FIPS 204 ξ), never derived from the Ed25519 seed: src/audit/pq.ts derives its
//   checkpoints' ML-DSA-65 key from the Ed25519 seed, and the posture assessment flagged that reuse; this does not, and
//   parseAgentKey refuses a key file whose two seeds share bytes.
// - Versioned suite ids. A suite id never changes meaning; a new combination is a new id. The legacy Ed25519-only suite
//   keeps its name so a record says what it is: "classical only".
// - Domain separation per message type. Both legs sign context ‖ 0x00 ‖ JCS(envelope), and ML-DSA also takes the
//   context as its FIPS 204 context string: an agent request, an offer and a key rotation each have their own context,
//   so a leg signed as one is never valid as another. The suite, the tenant and the key id are inside what both legs
//   sign: a leg cannot be stripped and the proof relabelled under a smaller suite or another company.
// - The level is a parameter: ML-DSA-65 (NIST category 3) by default, ML-DSA-87 (category 5) as its own suite. On
//   4 December no sibling branch (pq-hardening-2) had committed a decision to make -87 the default; when one does, the
//   default here is one constant (AGENT_PQ_DEFAULT).
//
// No Node-only module is imported here but node:crypto's SHA-256 (as src/negotiate/offers.ts already uses in the Worker):
// Ed25519 is each side's own (node:crypto on the runner, WebCrypto in the Worker). The ML-DSA code (@noble/post-quantum,
// pinned exactly in package.json) is loaded on first use: synchronously in Node (agentPqSync) or by a dynamic import
// (loadAgentPq). Where it cannot be loaded, a hybrid signature is refused, never passed.

import { createHash } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import type * as MlDsa from "@noble/post-quantum/ml-dsa.js";

/** The legacy suite: Ed25519 alone (every agent key made before 4 December). Labelled "classical only" wherever shown. */
export const SUITE_ED25519 = "purser.agent-id/ed25519/v1" as const;
export const SUITE_HYBRID_65 = "purser.agent-id/ed25519+ml-dsa-65/v1" as const;
export const SUITE_HYBRID_87 = "purser.agent-id/ed25519+ml-dsa-87/v1" as const;
export type HybridSuite = typeof SUITE_HYBRID_65 | typeof SUITE_HYBRID_87;
export type AgentSuite = typeof SUITE_ED25519 | HybridSuite;

export type PqLevel = "ml-dsa-65" | "ml-dsa-87";
/** The default post-quantum level of a new agent key (a parameter everywhere a key is made). */
export const AGENT_PQ_DEFAULT: PqLevel = "ml-dsa-65";

/** FIPS 204 Table 2 sizes (bytes) and their base64url lengths (no padding). */
export const PQ_LEVELS: Readonly<Record<PqLevel, { suite: HybridSuite; lib: "ml_dsa65" | "ml_dsa87"; publicKey: number; signature: number; publicKeyB64: number; signatureB64: number; category: 3 | 5 }>> = {
  "ml-dsa-65": { suite: SUITE_HYBRID_65, lib: "ml_dsa65", publicKey: 1952, signature: 3309, publicKeyB64: 2603, signatureB64: 4412, category: 3 },
  "ml-dsa-87": { suite: SUITE_HYBRID_87, lib: "ml_dsa87", publicKey: 2592, signature: 4627, publicKeyB64: 3456, signatureB64: 6170, category: 5 },
};

/** Each suite's post-quantum level (null: classical only) and its rank: a key may only be replaced by one of equal or higher rank. */
export const SUITES: Readonly<Record<AgentSuite, { level: PqLevel | null; rank: 0 | 1 | 2; label: string }>> = {
  [SUITE_ED25519]: { level: null, rank: 0, label: "Ed25519 alone (classical only, legacy)" },
  [SUITE_HYBRID_65]: { level: "ml-dsa-65", rank: 1, label: "Ed25519 + ML-DSA-65 (hybrid, both must verify)" },
  [SUITE_HYBRID_87]: { level: "ml-dsa-87", rank: 2, label: "Ed25519 + ML-DSA-87 (hybrid, both must verify)" },
};
export const isSuite = (s: unknown): s is AgentSuite => typeof s === "string" && Object.hasOwn(SUITES, s);
export const isHybridSuite = (s: unknown): s is HybridSuite => isSuite(s) && SUITES[s].level !== null;
export const suiteOfLevel = (level: PqLevel): HybridSuite => PQ_LEVELS[level].suite;

/** The context each kind of message is signed under (both legs; ML-DSA's FIPS 204 context string too). */
export const AGENT_CONTEXT = {
  request: "purser.agent-request/v2",
  offer: "purser.agent-offer/v2",
  rotation: "purser.agent-key-rotation/v1",
  // AP2 (src/ap2/, docs/security/agent-attestation.md): an agent's capability statement, signed by the company's issuer
  // key; and a mandate of a payment's chain (the agent's intent, Purser's checkout and payment mandates). The mandate's
  // type (its vct) is inside what both legs sign, so an intent is never valid as a payment mandate, nor the reverse.
  attestation: "purser.agent-attestation/v1",
  mandate: "purser.ap2-mandate/v1",
  /** A record of what an AI agent ran to produce an output that influences a payment (src/provenance/ai.ts, 4 Dec). */
  provenance: "purser.ai-provenance/v1",
} as const;
export type AgentContext = keyof typeof AGENT_CONTEXT;

/** What a hybrid key signs for a request or an offer (v2): the v1 envelope's fields, plus its suite and its company. */
export interface HybridEnvelope { v: 2; suite: HybridSuite; tenant: string; agent: string; key_id: string; method: string; target: string; body_sha256: string; ts: string; nonce: string }
/** The envelope with both legs: `sig` Ed25519, `pq_sig` ML-DSA (base64url). */
export interface HybridProof extends HybridEnvelope { sig: string; pq_sig: string }

const enc = new TextEncoder();
/** The bytes both legs sign: the context, a zero byte, and the JCS text of the envelope (signatures left out). */
export function hybridMessage(ctx: AgentContext, envelope: object): Uint8Array {
  const a = enc.encode(AGENT_CONTEXT[ctx]), b = enc.encode(jcs(envelope as unknown as Json));
  const out = new Uint8Array(a.length + 1 + b.length);
  out.set(a, 0);
  out.set(b, a.length + 1);
  return out;
}

export const KEY_ID_V2 = /^aik2_[0-9a-f]{32}$/;
/**
 * A hybrid key's id: "aik2_" and 32 hex (128 bits) of SHA-256 over a label and the JCS of its suite, company, agent and
 * both public keys (Ed25519 SPKI DER and the raw ML-DSA key, base64url). Both halves, the company and the agent are
 * bound into it: a leg from another key, another company or another agent does not fit the id.
 */
export function hybridKeyId(k: { suite: HybridSuite; tenant: string; agent: string; ed25519: string; pq_public_key: string }): string {
  const body = jcs({ suite: k.suite, tenant: k.tenant, agent: k.agent, ed25519: k.ed25519, ml_dsa: k.pq_public_key } as Json);
  return `aik2_${createHash("sha256").update("purser.agent-key/v2\u0000").update(body).digest("hex").slice(0, 32)}`;
}

// --- The ML-DSA leg ----------------------------------------------------------------------------------------------------

type Lib = Pick<typeof MlDsa, "ml_dsa65" | "ml_dsa87">;
let lib: Lib | null = null;
let blocked = false;

/** Loads the ML-DSA code (a dynamic import: the Worker evaluates it only when a hybrid key signs or is checked). */
export async function loadAgentPq(): Promise<boolean> {
  if (lib) return true;
  if (blocked) return false;
  try { lib = await import("@noble/post-quantum/ml-dsa.js"); } catch { return false; }
  return true;
}

/** The library when loaded; in Node, loaded now (synchronously) the first time it is needed; else null. */
export function agentPqSync(): Lib | null {
  if (lib || blocked) return lib;
  try {
    const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
    const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => Lib } | undefined;
    if (mod?.createRequire && typeof import.meta.url === "string") lib = mod.createRequire(import.meta.url)("@noble/post-quantum/ml-dsa.js");
  } catch { /* not installed, or no require here (a Worker): loadAgentPq() is the way */ }
  return lib;
}

/** Tests: as if the library were not installed (true), or back to normal (false). */
export function simulateAgentPqMissing(missing: boolean): void {
  blocked = missing;
  if (missing) lib = null;
}

const need = (): Lib => {
  const l = agentPqSync();
  if (!l) throw new Error("ML-DSA is not available: @noble/post-quantum is not installed or not loaded (loadAgentPq)");
  return l;
};

/** An ML-DSA key pair from its own 32-byte seed (FIPS 204 ML-DSA.KeyGen_internal(ξ)). */
export function pqKeyFromSeed(level: PqLevel, seed: Uint8Array): { secretKey: Uint8Array; publicKey: Uint8Array } {
  if (seed.length !== 32) throw new Error(`an ML-DSA seed is 32 bytes, not ${seed.length}`);
  return need()[PQ_LEVELS[level].lib].keygen(seed);
}

/** The ML-DSA leg over a message, under its context (hedged by default; `deterministic` for byte-for-byte tests). */
export function pqSignLeg(level: PqLevel, ctx: AgentContext, msg: Uint8Array, secretKey: Uint8Array, o: { deterministic?: boolean } = {}): Uint8Array {
  return need()[PQ_LEVELS[level].lib].sign(msg, secretKey, { context: enc.encode(AGENT_CONTEXT[ctx]), ...(o.deterministic ? { extraEntropy: false as const } : {}) });
}

/**
 * Whether the ML-DSA leg verifies: true, false, or "unavailable" when the library is not loaded (the leg was NOT
 * checked: every caller refuses that, never reads it as verified). A signature of the wrong size is false.
 */
export function pqVerifyLeg(level: PqLevel, ctx: AgentContext, msg: Uint8Array, sig: Uint8Array, publicKey: Uint8Array): boolean | "unavailable" {
  const l = agentPqSync();
  if (!l) return "unavailable";
  const p = PQ_LEVELS[level];
  if (sig.length !== p.signature || publicKey.length !== p.publicKey) return false;
  try { return l[p.lib].verify(sig, msg, publicKey, { context: enc.encode(AGENT_CONTEXT[ctx]) }) === true; } catch { return false; }
}
