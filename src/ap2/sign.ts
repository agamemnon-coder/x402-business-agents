// How an AP2 statement or mandate is signed and checked (docs/security/agent-attestation.md): with the agent identity
// scheme's own keys and bytes (src/crypto/agentIdentitySuite.ts), no second signature format. A hybrid key (Ed25519 +
// ML-DSA-65, or -87) signs context ‖ 0x00 ‖ JCS(body) with both legs, under the "attestation" or the "mandate" context;
// both must verify. A legacy Ed25519-only key signs the same bytes with one leg, and is accepted only where hybrid is not
// required. Before either leg is checked, the crypto-agility switch is asked about the key's suite (agent-suite), so a
// suite taken off src/config/cryptoAgility.ts is refused here, naming the switch.

import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { z } from "zod";
import { cryptoRefusal } from "../config/cryptoAgility.js";
import {
  hybridKeyId, hybridMessage, isHybridSuite, isSuite, KEY_ID_V2, pqVerifyLeg, SUITE_ED25519, SUITES, type AgentSuite,
} from "../crypto/agentIdentitySuite.js";
import { hybridLegs, hybridPublic, isHybridKeyText, parseHybridKey } from "../policy/agentIdentity.js";

export type Ap2Context = "attestation" | "mandate";

const B64U = /^[A-Za-z0-9_-]+$/;
/** A public key as a statement or a chain carries it: the agent identity key's public halves and what its id binds. */
export const PublicKeySchema = z.strictObject({
  key_id: z.string().max(40).regex(/^(aik2_[0-9a-f]{32}|aik_[0-9a-f]{16})$/),
  suite: z.string().max(80, { abort: true }).refine(isSuite, "not a known agent key suite"),
  tenant: z.string().min(1).max(80).regex(/^[A-Za-z0-9:_-]+$/),
  agent: z.string().min(1).max(80).regex(/^[a-z0-9:_-]+$/),
  ed25519: z.string().min(40).max(120).regex(B64U),
  pq_public_key: z.string().min(2000).max(3500).regex(B64U).nullable(),
});
export type PublicKey = z.infer<typeof PublicKeySchema> & { suite: AgentSuite };

/** The two legs as a statement or a mandate carries them: `pq_sig` null only for a classical (Ed25519-only) key. */
export const LegsSchema = { sig: z.string().min(80).max(90).regex(B64U), pq_sig: z.string().min(4000).max(6200).regex(B64U).nullable() };

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");

/** The public halves of a key text: an armored hybrid key, or an Ed25519 PEM (classical only) of `tenant`'s `agent`. */
export function publicKeyOf(keyText: string, o: { tenant: string; agent: string }): PublicKey {
  if (isHybridKeyText(keyText)) {
    const p = hybridPublic(parseHybridKey(keyText));
    return { key_id: p.key_id, suite: p.suite, tenant: p.tenant, agent: p.agent, ed25519: p.ed25519, pq_public_key: p.pq_public_key };
  }
  const spki = createPublicKey(createPrivateKey(keyText)).export({ type: "spki", format: "der" });
  return { key_id: `aik_${createHash("sha256").update(spki).digest("hex").slice(0, 16)}`, suite: SUITE_ED25519, tenant: o.tenant, agent: o.agent, ed25519: b64u(spki), pq_public_key: null };
}

/** Both legs (or the one of a classical key) over `body` under `ctx`. */
export function signAp2(keyText: string, ctx: Ap2Context, body: object): { sig: string; pq_sig: string | null } {
  if (isHybridKeyText(keyText)) return hybridLegs(parseHybridKey(keyText), ctx, body);
  return { sig: b64u(sign(null, hybridMessage(ctx, body), createPrivateKey(keyText))), pq_sig: null };
}

export type SignatureCode = "classical_only" | "crypto_switch" | "key_id_mismatch" | "bad_signature" | "pq_leg_missing" | "bad_pq_signature" | "pq_unavailable";

/** Why a key's id does not follow from its public halves (a relabelled key), or null. */
export function keyIdProblem(k: PublicKey): string | null {
  if (isHybridSuite(k.suite)) {
    if (!KEY_ID_V2.test(k.key_id) || !k.pq_public_key) return `${k.key_id} is not a hybrid key id`;
    return hybridKeyId({ suite: k.suite, tenant: k.tenant, agent: k.agent, ed25519: k.ed25519, pq_public_key: k.pq_public_key }) === k.key_id ? null : `${k.key_id} is not the id of its two public keys, company and agent`;
  }
  if (k.pq_public_key !== null) return `${k.key_id} is classical only but carries an ML-DSA key`;
  return `aik_${createHash("sha256").update(Buffer.from(k.ed25519, "base64url")).digest("hex").slice(0, 16)}` === k.key_id ? null : `${k.key_id} is not the id of its public key`;
}

/** Null when `legs` verify over `body` under `ctx` with `key`; else the reason (the switch and hybrid asked first). */
export function signatureProblem(key: PublicKey, ctx: Ap2Context, body: object, legs: { sig: string; pq_sig: string | null }, o: { requireHybrid: boolean }): { code: SignatureCode; why: string } | null {
  const off = cryptoRefusal("agent-suite", key.suite);
  if (off) return { code: "crypto_switch", why: off };
  const level = SUITES[key.suite].level;
  if (level === null && o.requireHybrid) return { code: "classical_only", why: `${key.key_id} is an Ed25519-only key (classical only), and hybrid (Ed25519 + ML-DSA) is required` };
  const idWhy = keyIdProblem(key);
  if (idWhy) return { code: "key_id_mismatch", why: idWhy };
  const msg = hybridMessage(ctx, body);
  let ed: boolean;
  try { ed = verify(null, msg, createPublicKey({ key: Buffer.from(key.ed25519, "base64url"), format: "der", type: "spki" }), Buffer.from(legs.sig, "base64url")); } catch { ed = false; }
  if (!ed) return { code: "bad_signature", why: `the Ed25519 signature does not verify against ${key.key_id} under the ${ctx} context` };
  if (level === null) return legs.pq_sig === null ? null : { code: "bad_pq_signature", why: `${key.key_id} is classical only, but an ML-DSA signature came with it` };
  if (legs.pq_sig === null) return { code: "pq_leg_missing", why: `${key.key_id} is hybrid and its ML-DSA signature is missing (stripped)` };
  const v = pqVerifyLeg(level, ctx, msg, Buffer.from(legs.pq_sig, "base64url"), Buffer.from(key.pq_public_key!, "base64url"));
  if (v === "unavailable") return { code: "pq_unavailable", why: `the ${level.toUpperCase()} signature could not be checked here (@noble/post-quantum is not loaded): refused, never passed` };
  return v ? null : { code: "bad_pq_signature", why: `the ${level.toUpperCase()} signature does not verify against ${key.key_id} under the ${ctx} context` };
}

/** SHA-256, base64url, as AP2 writes a hash (checkout_hash, transaction_id). */
export const sha256B64u = (text: string | Uint8Array): string => createHash("sha256").update(text).digest("base64url");
/** A terms hash (64 hex) as AP2 writes it (base64url of the same 32 bytes), and back. */
export const hexToB64u = (hex: string): string => Buffer.from(hex, "hex").toString("base64url");
export const b64uToHex = (b: string): string => Buffer.from(b, "base64url").toString("hex");
