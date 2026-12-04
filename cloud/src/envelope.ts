// The customer-key sealing format, v3 (docs/security/byok.md): envelope encryption per company, the key-encryption
// key in the company's own KMS (../../src/crypto/kek/). Each value gets its own fresh AES-256 data key; the KMS wraps
// it, bound to the company and the value's purpose; the value is sealed with AES-256-GCM under the data key, bound to
// the key's id, the company, the purpose and what the value belongs to (the same additional data as v1/v2: company,
// provider or table, field, row).
//
//   v3.<kref>.<wrapped data key>.<iv>.<ciphertext and tag>      base64url each; kref: 8 characters naming the KEK
//
// Purser never holds the KEK. The data key is used as a non-extractable WebCrypto key; its bytes are zeroed once
// imported. With "byok", the unwrapped data key of a value read may be kept, non-extractable, for a short time (one
// minute by default) to spare a KMS call per read; with "hyok" nothing is kept beyond the request: every read asks the
// company's KMS, so a revocation takes effect at the next read. Either way a company that disables or deletes its key
// in its KMS makes every v3 value of it unreadable (crypto-shredding): openEnvelope throws EnvelopeError
// "unavailable", which callers treat as "this company's key is not usable", never as a bug or as a reason to fall back.
//
// This file knows nothing of v1/v2 (./sealed.ts) and imports nothing from it; ./tenantKeys.ts decides which format a
// company's values use.

import { secureRandomBytes } from "../../src/crypto/random.js";
import { KekError, UNAVAILABLE, type Kek, type KekContext, type KekErrorCode } from "../../src/crypto/kek/kek.js";
import { fromB64, toB64u } from "./crypto.js";
import { cryptoRefusal } from "../../src/config/cryptoAgility.js";

/** The crypto-agility switch (kind sealed-format): v3 off the list seals and opens nothing (fail closed). */
function v3Allowed(): void {
  const off = cryptoRefusal("sealed-format", "v3");
  if (off) throw new EnvelopeError("format_disabled", `a customer-key (v3) sealed value: ${off}`);
}

const enc = new TextEncoder();
export const V3 = "v3";
const V3_SHAPE = /^v3\.[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{22,}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;

export type EnvelopeErrorCode =
  /** The company's key cannot be used now (revoked, access removed, deleted): its values stay sealed. */
  | "unavailable"
  /** The value was sealed under another of the company's keys than the one configured. */
  | "other_key"
  /** It does not open: another company's, another purpose's or field's, tampered. */
  | "does_not_open"
  | "not_envelope"
  /** v3 is off the crypto-agility switch (src/config/cryptoAgility.ts, sealed-format:v3): nothing sealed or opened. */
  | "format_disabled"
  /** The KMS misbehaved or failed (wrong data key length, another key, no answer). */
  | "kms_error";

export class EnvelopeError extends Error {
  constructor(readonly code: EnvelopeErrorCode, message: string, readonly kek?: KekErrorCode) { super(message); this.name = "EnvelopeError"; }
}

/** Whether a stored value is in the v3 format (its shape only). */
export const isEnvelope = (v: string): boolean => V3_SHAPE.test(v);

/** "v3:<kref>" for a v3 value (which KEK wrapped it), null otherwise: ./sealed.ts's sealedKeyId reports it. */
export function envelopeKeyId(v: string): string | null {
  return isEnvelope(v) ? `${V3}:${v.split(".")[1]}` : null;
}

/** The 8-character id of a company's KEK: from its provider and full name, telling nothing else. */
export async function kekRefId(provider: string, keyRef: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`purser.kek/v3|${provider}|${keyRef}`)));
  return toB64u(d.subarray(0, 6));
}

// --- The data key cache (byok only) ----------------------------------------------------------------------------------

export interface DekCache {
  get(k: string): CryptoKey | undefined;
  set(k: string, tenantId: string, key: CryptoKey): void;
  /** Forgets every data key of a company (its key was revoked, or its setting changed). */
  drop(tenantId: string): void;
  readonly size: number;
}

/** A small cache of unwrapped data keys, non-extractable, each for `ttlMs` (default 60 s), at most `max` (default 256). */
export function dekCache(o: { ttlMs?: number; max?: number; now?: () => number } = {}): DekCache {
  const ttl = o.ttlMs ?? 60_000, max = o.max ?? 256, now = o.now ?? Date.now;
  const m = new Map<string, { key: CryptoKey; until: number; tenantId: string }>();
  return {
    get(k) {
      const e = m.get(k);
      if (!e) return undefined;
      if (now() >= e.until) { m.delete(k); return undefined; }
      return e.key;
    },
    set(k, tenantId, key) {
      if (ttl <= 0) return;
      m.delete(k);
      m.set(k, { key, tenantId, until: now() + ttl });
      while (m.size > max) m.delete(m.keys().next().value!);
    },
    drop(tenantId) { for (const [k, e] of m) if (e.tenantId === tenantId) m.delete(k); },
    get size() { return m.size; },
  };
}

// --- Seal and open -----------------------------------------------------------------------------------------------------

/** One company's KEK, as this request uses it. */
export interface TenantKek {
  kek: Kek;
  /** kekRefId(kek.provider, kek.keyRef). */
  kref: string;
  ctx: KekContext;
  /** Where unwrapped data keys may be kept (byok); null: never kept (hyok). */
  cache: DekCache | null;
}

const gcmAad = (k: TenantKek, aad: string) => enc.encode(`purser.envelope/v3|${k.kref}|${k.ctx.tenantId}|${k.ctx.purpose}|${aad}`);

function kmsFailed(e: unknown, what: string): EnvelopeError {
  if (e instanceof KekError) {
    if (UNAVAILABLE.includes(e.code)) return new EnvelopeError("unavailable", `this company's own key cannot be used (${e.code}): ${e.message}`, e.code);
    if (e.code === "context_mismatch") return new EnvelopeError("does_not_open", `a sealed value's data key does not unwrap for this company and purpose (${what})`, e.code);
    return new EnvelopeError("kms_error", e.message, e.code);
  }
  return new EnvelopeError("kms_error", `the company's KMS failed while ${what}`);
}

async function importDek(raw: Uint8Array): Promise<CryptoKey> {
  try { return await crypto.subtle.importKey("raw", new Uint8Array(raw), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]); } finally { raw.fill(0); }
}

/** Seals `plain` under a fresh data key from the company's KMS: v3.<kref>.<wrapped>.<iv>.<ct>. */
export async function sealEnvelope(k: TenantKek, plain: string, aad: string): Promise<string> {
  v3Allowed();
  let dk: { plaintext: Uint8Array; wrapped: Uint8Array };
  try { dk = await k.kek.generateDataKey(k.ctx); } catch (e) { throw kmsFailed(e, "making a data key"); }
  const key = await importDek(dk.plaintext);
  const iv = secureRandomBytes(12); // 96-bit random nonce; each data key seals one value
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: gcmAad(k, aad) }, key, enc.encode(plain)));
  return `${V3}.${k.kref}.${toB64u(dk.wrapped)}.${toB64u(iv)}.${toB64u(ct)}`;
}

/** Opens a v3 value of this company with its KMS (or a data key kept from a moment ago, byok only). */
export async function openEnvelope(k: TenantKek, sealed: string, aad: string): Promise<string> {
  if (!isEnvelope(sealed)) throw new EnvelopeError("not_envelope", "not a customer-key (v3) sealed value");
  v3Allowed();
  const [, kref, wrapped, iv, ct] = sealed.split(".") as [string, string, string, string, string];
  if (kref !== k.kref) throw new EnvelopeError("other_key", "this value was sealed under another of the company's keys than the one configured now");
  // The cache key names the company and the purpose as well as the wrapping: a data key unwrapped for one company or
  // purpose is never used for another, even while it is kept.
  const cacheKey = `${k.ctx.tenantId}|${k.ctx.purpose}|${kref}|${wrapped}`;
  let key = k.cache?.get(cacheKey);
  if (!key) {
    let raw: Uint8Array;
    try { raw = await k.kek.unwrap(fromB64(wrapped), k.ctx); } catch (e) {
      const err = kmsFailed(e, "unwrapping a data key");
      if (err.code === "unavailable") k.cache?.drop(k.ctx.tenantId);
      throw err;
    }
    key = await importDek(raw);
    k.cache?.set(cacheKey, k.ctx.tenantId, key);
  }
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv), additionalData: gcmAad(k, aad) }, key, fromB64(ct)));
  } catch {
    throw new EnvelopeError("does_not_open", "a sealed value does not open for this company, purpose and field");
  }
}
