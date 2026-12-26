// Sealing a company's OAuth tokens at rest (docs/real-customers.md), and since 30 Nov its webhook secret, alert targets
// and chat hooks (./sealedFields.ts). AES-256-GCM with a key that is a Worker secret (OAUTH_TOKEN_KEY, 32 random bytes in
// base64; never in git, never in the database), a fresh 96-bit IV per value, and what the value belongs to (the company,
// the provider or table, the field) as additional authenticated data: a sealed value copied into another company's row,
// or into another field, does not open. WebCrypto only (the Worker has no node:crypto by default).
//
// Formats (security review item 3, 30 Nov: the key could not be rotated):
//   v2.<key id>.<iv>.<ciphertext>  what is written now. The AES key is not the secret itself but a subkey per purpose,
//                                  HKDF-SHA256 over it (salt "purser.seal/v2", info "purpose:oauth" or "purpose:fields"),
//                                  so a token and a field are never sealed under the same key. The key id (8 characters)
//                                  is derived from the secret too (info "key-id"): it names which secret sealed a value
//                                  and tells nothing of it.
//   v1.<iv>.<ciphertext>           written before 30 Nov: the raw secret as the AES key, no key id. Still read (tried
//                                  with the current secret, then the previous one); the daily job seals it again as v2.
//   v4.<dek id>.<iv>.<ciphertext>  what is written since 10 Dec (P04-003): under the company's own data key, which the
//                                  secret only wraps (the KEK; subkey info "purpose:dek-wrap"). Made and opened in
//                                  ./tenantDek.ts; unsealWith refuses it. v2 and v1 values still open here, and the
//                                  daily job seals them again under the company's data key.
// Rotation without the old value at hand (25 Dec 2026): a Worker secret cannot be read back, so the next key is set beside
// the current one as OAUTH_TOKEN_KEY_NEXT, with its public id as OAUTH_TOKEN_KEY_NEXT_ID (plannedKeyring; ./sealingChange.ts).
// Rotation with it: the new secret becomes OAUTH_TOKEN_KEY and the old one OAUTH_TOKEN_KEY_PREVIOUS, which only opens. The daily
// job (./sealedFields.ts resealAll) seals every value under the current key again; once it reports none left under the
// previous key, OAUTH_TOKEN_KEY_PREVIOUS is deleted (docs/security/key-management.md, docs/runbook.md).

import { cryptoRefusal } from "../../src/config/cryptoAgility.js";
import { secureRandomBytes } from "../../src/crypto/random.js";
import { fromB64, toB64u } from "./crypto.js";
import { envelopeKeyId } from "./envelope.js";

const enc = new TextEncoder();
const V1 = "v1";
const V2 = "v2";
const SALT = enc.encode("purser.seal/v2");

/** What a company's data key seals: its OAuth tokens, the secrets of ./sealedFields.ts, or the keys of its files (./sealedFiles.ts, 22 Dec 2026). */
export type SealPurpose = "oauth" | "fields" | "documents";
/** The purposes the single key sealed itself before 10 Dec (v1, v2): never a file's. */
export type SingleKeyPurpose = Exclude<SealPurpose, "documents">;

export class SealError extends Error {
  constructor(message: string) { super(message); this.name = "SealError"; }
}

function rawKey(b64: string): Uint8Array<ArrayBuffer> {
  let raw: Uint8Array<ArrayBuffer>;
  try { raw = fromB64(b64.trim()); } catch { throw new SealError("the token key is not base64"); }
  if (raw.byteLength !== 32) throw new SealError("the token key must be 32 bytes (base64), for AES-256-GCM");
  return raw;
}

/** The AES key from its base64 form, used as it is (the v1 format); anything but 32 bytes is refused (no weaker key is accepted). */
export async function sealKey(b64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", rawKey(b64), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/**
 * One secret, ready to seal and open: its id, its subkeys per purpose, itself as the v1 key, and its subkey that wraps
 * companies' data keys (./tenantDek.ts: the secret is the key encryption key; HKDF info "purpose:dek-wrap").
 */
export interface KeyEntry { id: string; v1: CryptoKey; sub: Record<SingleKeyPurpose, CryptoKey>; wrap: CryptoKey }
/** The current secret, which seals and opens, and the previous one during a rotation, which only opens. */
export interface SealKeyring {
  readonly current: KeyEntry; readonly previous: KeyEntry | null;
  /** A planned change runs: `current` is OAUTH_TOKEN_KEY_NEXT and `previous` is OAUTH_TOKEN_KEY, still set (plannedKeyring). */
  readonly planned?: true;
}

async function entryOf(b64: string): Promise<KeyEntry> {
  const raw = rawKey(b64);
  const hkdf = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits", "deriveKey"]);
  const derive = (info: string) => crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: SALT, info: enc.encode(info) }, hkdf, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const idBits = new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: SALT, info: enc.encode("key-id") }, hkdf, 48));
  return { id: toB64u(idBits), v1: await sealKey(b64), sub: { oauth: await derive("purpose:oauth"), fields: await derive("purpose:fields") }, wrap: await derive("purpose:dek-wrap") };
}

/** The keyring from the Worker secrets: OAUTH_TOKEN_KEY and, during a rotation, OAUTH_TOKEN_KEY_PREVIOUS. Either one not 32 bytes of base64 throws. */
export async function sealKeyring(current: string, previous?: string | null): Promise<SealKeyring> {
  const cur = await entryOf(current);
  const prev = previous && previous.trim() ? await entryOf(previous) : null;
  return { current: cur, previous: prev && prev.id !== cur.id ? prev : null };
}

/** The keys of this cloud as its Worker secrets give them, during a planned change too. */
export interface KeyTexts { current: string; previous?: string | null; next?: string | null; nextId?: string | null }

/** Why a next key is set and not used yet, for the operator; what is sealed now stays as it is. */
export const NEXT_REFUSED = {
  unread: "the next key is not 32 bytes of base64",
  id: "the id beside the next key is missing or is not that key's: the id made from your own copy must match the key that was set (npm run sealing-key -- id <file>)",
  previous: "an earlier rotation still has its previous key set: finish that one first",
} as const;

/**
 * The keyring when the owner may have set a next key beside the current one. The next key seals, and the current one
 * still opens, only when all is right: the next key reads, it is the key whose id the owner made from their own copy (so
 * nothing is ever moved under a key that was pasted wrong and that nobody holds), and no other rotation is open. Else the
 * keyring is the one without it, and `refused` says why. A next key equal to the current one changes nothing: the end of a
 * change, before the setting is taken away.
 */
export async function plannedKeyring(k: KeyTexts): Promise<{ ring: SealKeyring; refused: string | null }> {
  const ring = await sealKeyring(k.current, k.previous);
  if (!k.next?.trim()) return { ring, refused: null };
  let next: KeyEntry;
  try { next = await entryOf(k.next); } catch { return { ring, refused: NEXT_REFUSED.unread }; }
  if (next.id === ring.current.id) return { ring, refused: null };
  if (next.id !== k.nextId?.trim()) return { ring, refused: NEXT_REFUSED.id };
  if (ring.previous) return { ring, refused: NEXT_REFUSED.previous };
  return { ring: { current: next, previous: ring.current, planned: true }, refused: null };
}

/** The public id of a sealing key, as OAUTH_TOKEN_KEY_NEXT_ID and tenant_deks.kek_id name it; it tells nothing of the key. */
export const sealingKeyId = async (b64: string): Promise<string> => (await entryOf(b64)).id;

/** What a sealed value is bound to: one company, one provider, one field. */
export const aadOf = (tenantId: string, provider: string, field: string) => `purser-oauth|${tenantId}|${provider}|${field}`;

/** v1, kept for what was sealed before 30 Nov and for tests of it: the raw key, no key id. */
/**
 * The nonce policy (P02-012): a fresh random 96-bit IV per value, never a counter, so nothing rolls over or repeats on
 * restart. NIST SP 800-38D 8.3 bounds random-IV AES-GCM at 2^32 encryptions per key; Purser seals one value per stored
 * field, far below that, and the key is rotated (sealKeyring's previous slot, resealAll) at least yearly
 * (docs/security/key-management.md). SEAL_INVOCATION_LIMIT is the bound a rotation must come before.
 */
export const SEAL_INVOCATION_LIMIT = 2 ** 32;
export async function seal(key: CryptoKey, plain: string, aad: string): Promise<string> {
  const iv = secureRandomBytes(12); // 96-bit random nonce, new for every value sealed
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, key, enc.encode(plain)));
  return `${V1}.${toB64u(iv)}.${toB64u(ct)}`;
}

async function open(key: CryptoKey, iv: string, ct: string, aad: string): Promise<string> {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv), additionalData: enc.encode(aad) }, key, fromB64(ct));
  return new TextDecoder().decode(plain);
}

/** A sealed format is switched off (below): what was sealed in it is whole, and opens once the switch is back. */
export class SealFormatOff extends SealError {
  constructor(message: string) { super(message); this.name = "SealFormatOff"; }
}
/** The crypto-agility switch (4 Dec; src/config/cryptoAgility.ts, kind sealed-format): a format off the list opens nothing. */
export function formatAllowed(v: typeof V1 | typeof V2 | "v4"): void {
  const off = cryptoRefusal("sealed-format", v);
  if (off) throw new SealFormatOff(`a ${v} sealed value: ${off}`);
}

/** Opens a v1 value with one key; a wrong key, a tampered value or another company's/field's value throws (and says no more). */
export async function unseal(key: CryptoKey, sealed: string, aad: string): Promise<string> {
  const [v, iv, ct, extra] = sealed.split(".");
  if (v !== V1 || !iv || !ct || extra !== undefined) throw new SealError("not a sealed value");
  formatAllowed(V1);
  try { return await open(key, iv, ct, aad); } catch { throw new SealError("a sealed token does not open for this company"); }
}

/** Seals under the keyring's current secret, its subkey for `purpose`, with its key id: v2.<kid>.<iv>.<ct>. */
export async function sealWith(ring: SealKeyring, purpose: SingleKeyPurpose, plain: string, aad: string): Promise<string> {
  const iv = secureRandomBytes(12); // 96-bit random nonce, new for every value sealed
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, ring.current.sub[purpose], enc.encode(plain)));
  return `${V2}.${ring.current.id}.${toB64u(iv)}.${toB64u(ct)}`;
}

/**
 * Which secret sealed a value: its key id (v2), "v1" for the old format, "v3:<kref>" for a value under a company's own
 * key (./envelope.ts, opened only through ./tenantKeys.ts), "v4:<dek id>" for a value under the company's data key
 * (./tenantDek.ts), or null for what is not a sealed value.
 */
export function sealedKeyId(sealed: string): string | null {
  const v3 = envelopeKeyId(sealed);
  if (v3) return v3;
  const p = sealed.split(".");
  if (p[0] === "v4" && p.length === 4) return `v4:${p[1]!}`;
  if (p[0] === V2 && p.length === 4) return p[1]!;
  if (p[0] === V1 && p.length === 3) return V1;
  return null;
}

/** Whether a value should be sealed again under the current secret: v1, or another key id. */
export const needsReseal = (ring: SealKeyring, sealed: string): boolean => sealedKeyId(sealed) !== ring.current.id;

/**
 * Opens a value with the keyring: a v2 value with the secret its key id names (the current one, or the previous one
 * during a rotation); a v1 value with the current secret, then the previous. Anything else, or a value that does not
 * open (another company's, tampered, a secret no longer configured), throws SealError.
 */
export async function unsealWith(ring: SealKeyring, purpose: SingleKeyPurpose, sealed: string, aad: string): Promise<string> {
  const p = sealed.split(".");
  if (p[0] === V1 || p[0] === V2) formatAllowed(p[0]);
  const fail = () => new SealError("a sealed value does not open for this company with this cloud's keys");
  if (p[0] === V2 && p.length === 4 && p[2] && p[3]) {
    const entry = p[1] === ring.current.id ? ring.current : ring.previous && p[1] === ring.previous.id ? ring.previous : null;
    if (!entry) throw new SealError("a sealed value was sealed with a key this cloud no longer has (set OAUTH_TOKEN_KEY_PREVIOUS during a rotation)");
    try { return await open(entry.sub[purpose], p[2], p[3], aad); } catch { throw fail(); }
  }
  if (p[0] === V1 && p.length === 3 && p[1] && p[2]) {
    for (const entry of [ring.current, ring.previous]) {
      if (!entry) continue;
      try { return await open(entry.v1, p[1], p[2], aad); } catch { /* the next key */ }
    }
    throw fail();
  }
  if (envelopeKeyId(sealed)) throw new SealError("a value sealed under the company's own key opens only with that key (./tenantKeys.ts openForTenant)");
  if (p[0] === "v4") throw new SealError("a value sealed under the company's data key opens only with it (./tenantDek.ts openUnderDek)");
  throw new SealError("not a sealed value");
}
