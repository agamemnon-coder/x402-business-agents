// W3C Data Integrity, the eddsa-jcs-2022 cryptosuite (20 Dec 2026; W3C "Data Integrity EdDSA Cryptosuites v1.0",
// section 3.3; docs/security/agent-passport.md): the registered suite an off-the-shelf Verifiable Credential verifier
// checks, beside Purser's own composite proof (src/agentpass/vc.ts). Nothing Purser-specific is in here.
//
//   Transform    the document without its proof, canonical JSON (RFC 8785, JCS: src/lib/canonicalJson.ts)
//   Config       the proof's options without proofValue, with the document's @context (step 2 of Create Proof), JCS
//   Hash         SHA-256(canonical config) ‖ SHA-256(canonical document): 64 bytes
//   Sign         Ed25519 (RFC 8032, pure) over those 64 bytes; proofValue is multibase base58-btc ("z")
//
// The Ed25519 key is a company's existing composite key's Ed25519 half (src/crypto/compositeSig.ts signDataIntegrity):
// no new secret. Purser's composite proofs sign "purser.<context>/v1\n" followed by the message, which can never be these
// 64 bytes (the signer refuses 64 bytes that begin "purser."), so a signature made for one is never valid for the other.
//
// A verification method is published as a Multikey (publicKeyMultibase: "z" + base58-btc of 0xed 0x01 and the 32-byte
// key), in the company's did:web document (cloud/src/agentPassRoutes.ts). Verifying never throws: false on any input.

import { createHash } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { canonicalJson } from "../lib/canonicalJson.js";

export const EDDSA_JCS_2022 = "eddsa-jcs-2022" as const;

const enc = new TextEncoder();
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** A base58-btc string (the Bitcoin alphabet: no 0, O, I or l). */
export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

/** base58-btc (the Bitcoin alphabet), leading zero bytes as "1". */
export function base58btc(bytes: Uint8Array): string {
  const digits: number[] = [];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) { carry += digits[i]! << 8; digits[i] = carry % 58; carry = (carry / 58) | 0; }
    while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0; }
  }
  let out = "";
  for (const byte of bytes) { if (byte !== 0) break; out += "1"; }
  for (let i = digits.length - 1; i >= 0; i--) out += ALPHABET[digits[i]!];
  return out;
}

/** The bytes of a base58-btc string, or null when it is not one (or longer than `max` characters). */
export function fromBase58btc(s: string, max = 200): Uint8Array | null {
  if (typeof s !== "string" || !s || s.length > max || !BASE58.test(s)) return null;
  const bytes: number[] = [];
  for (const ch of s) {
    let carry = ALPHABET.indexOf(ch);
    for (let i = 0; i < bytes.length; i++) { carry += bytes[i]! * 58; bytes[i] = carry & 0xff; carry >>= 8; }
    while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  let zeros = 0;
  while (s[zeros] === "1") zeros++;
  return Uint8Array.from([...new Array<number>(zeros).fill(0), ...bytes.reverse()]);
}

/** The multicodec prefix of an Ed25519 public key (ed25519-pub, 0xed as an unsigned varint). */
const ED25519_PUB = [0xed, 0x01] as const;

/** An Ed25519 public key (32 raw bytes, or base64url of them) as a Multikey's publicKeyMultibase: "z6Mk...". */
export function ed25519Multikey(publicKey: Uint8Array | string): string {
  const raw = typeof publicKey === "string" ? new Uint8Array(Buffer.from(publicKey, "base64url")) : publicKey;
  if (raw.length !== 32) throw new Error("an Ed25519 public key is 32 bytes");
  return `z${base58btc(Uint8Array.from([...ED25519_PUB, ...raw]))}`;
}

/** The 32-byte Ed25519 key inside a Multikey's publicKeyMultibase, or null when it is not one. */
export function ed25519FromMultikey(multibase: string): Uint8Array | null {
  if (typeof multibase !== "string" || !multibase.startsWith("z")) return null;
  const b = fromBase58btc(multibase.slice(1), 80);
  return b && b.length === 34 && b[0] === ED25519_PUB[0] && b[1] === ED25519_PUB[1] ? b.slice(2) : null;
}

const sha256 = (s: string) => new Uint8Array(createHash("sha256").update(enc.encode(s)).digest());
type Json = Record<string, unknown>;

/** Proof options: what a proof says about itself, all of which the hash covers (everything but proofValue). */
export interface EddsaJcsOptions { verificationMethod: string; created: string; proofPurpose: "assertionMethod" }

/**
 * The hash eddsa-jcs-2022 signs (section 3.3.4): SHA-256 of the canonical proof configuration, then SHA-256 of the
 * canonical document. Throws when the configuration is not this suite's (section 3.3.5).
 */
export function eddsaJcsHashData(unsecured: Json, proofConfig: Json): Uint8Array {
  if (proofConfig.type !== "DataIntegrityProof" || proofConfig.cryptosuite !== EDDSA_JCS_2022) throw new Error("not a DataIntegrityProof of eddsa-jcs-2022");
  if (typeof proofConfig.created === "string" && !Number.isFinite(Date.parse(proofConfig.created))) throw new Error("the proof's created is not a time");
  const out = new Uint8Array(64);
  out.set(sha256(canonicalJson(proofConfig)));
  out.set(sha256(canonicalJson(unsecured)), 32);
  return out;
}

/**
 * An eddsa-jcs-2022 proof over `doc` (section 3.3.1): `doc` is the document without any proof; `sign` is the Ed25519
 * key's signature over the 64-byte hash. The proof carries the document's @context (step 2), as the spec advises.
 */
export function eddsaJcsProof(doc: Json, o: EddsaJcsOptions, sign: (hashData: Uint8Array) => Uint8Array): Json {
  if ("proof" in doc) throw new Error("a proof is made over the document without its proof");
  const proof: Json = { type: "DataIntegrityProof", cryptosuite: EDDSA_JCS_2022, created: o.created, verificationMethod: o.verificationMethod, proofPurpose: o.proofPurpose };
  if (doc["@context"] !== undefined) proof["@context"] = doc["@context"];
  const sig = sign(eddsaJcsHashData(doc, proof));
  if (!(sig instanceof Uint8Array) || sig.length !== 64) throw new Error("an Ed25519 signature is 64 bytes");
  return { ...proof, proofValue: `z${base58btc(sig)}` };
}

/**
 * Whether `proof` (one eddsa-jcs-2022 proof of `secured`, which may carry it in a proof set) verifies with this Ed25519
 * public key (section 3.3.2). The verification method's resolution is the caller's: it passes the key the method names.
 * Never throws.
 */
export function verifyEddsaJcsProof(secured: unknown, proof: unknown, publicKey: Uint8Array): boolean {
  try {
    if (!secured || typeof secured !== "object" || Array.isArray(secured) || !proof || typeof proof !== "object" || Array.isArray(proof)) return false;
    const { proof: _all, ...unsecured } = secured as Json;
    const { proofValue, ...options } = proof as Json;
    if (typeof proofValue !== "string" || !proofValue.startsWith("z")) return false;
    const sig = fromBase58btc(proofValue.slice(1), 100);
    if (!sig || sig.length !== 64 || publicKey.length !== 32) return false;
    if (options["@context"] !== undefined) {
      const want = options["@context"], have = unsecured["@context"];
      const list = (x: unknown) => (Array.isArray(x) ? x : [x]);
      if (!list(want).every((c, i) => JSON.stringify(c) === JSON.stringify(list(have)[i]))) return false;
      unsecured["@context"] = want;
    }
    return ed25519.verify(sig, eddsaJcsHashData(unsecured, options), publicKey);
  } catch { return false; }
}
