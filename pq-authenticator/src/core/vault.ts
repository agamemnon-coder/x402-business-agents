// The key store of the Purser PQ Authenticator. No ML-DSA seed is ever written unwrapped.
//
//   seed (32 bytes, per credential)  --AES-256-GCM, AAD "purser-pq/seed/v1\n<credential id>\n<rp id>"-->  stored
//   vault key VK (AES-256-GCM)       --wrapped under each unlock key (AES-256-GCM, AAD "purser-pq/vk/v1")-->  stored
//   unlock key from PRF   (preferred) HKDF-SHA-256(the platform passkey's PRF output, info "purser-pq/kek/v1"):
//                                     Face ID / Touch ID / Windows Hello on this device's own authenticator, the secret
//                                     inside it (CTAP hmac-secret); nothing to guess offline from a copied profile
//   unlock key from a PIN (fallback)  scrypt(PIN, salt, N = 2^17, r = 8, p = 1): OWASP's floor for scrypt (128 MiB, about
//                                     0.6 s per guess here); at least 8 characters; 8 wrong tries erase the PIN's
//                                     wrapping (as a CTAP2 authenticator blocks after 8). A copied profile can still be
//                                     guessed offline at scrypt's cost: weaker, said so, and refused by a company that
//                                     does not accept it (the signed "purser-uv" extension says which one unlocked).
//
// VK and every unlock key are WebCrypto keys made non-extractable (VK is extractable only for the moment it is first
// wrapped). The seed and the expanded ML-DSA secret key are plain bytes (the library needs them) for the few
// milliseconds of a signature, then overwritten.

import { b64u, concat, unb64u, utf8, wipe } from "./bytes.js";
import { scrypt } from "@noble/hashes/scrypt.js";

export const SCRYPT = { N: 2 ** 17, r: 8, p: 1, dkLen: 32 } as const;
export const MAX_PIN_FAILURES = 8;
export const MIN_PIN_LENGTH = 8;

export interface Wrapped { iv: string; ct: string }
export interface PinSlot { kdf: "scrypt"; N: number; r: number; p: number; salt: string; vk: Wrapped; failures: number }
export interface PrfSlot { credentialId: string; salt: string; vk: Wrapped }
export interface CredRecord {
  id: string; rpId: string; origin: string; user: string; alg: -49 | -50; publicKey: string; spkiSha256: string;
  /** software: the seed, wrapped under VK; tpm: no seed here (the native PQ key host holds it sealed: ./keyHost.ts). */
  backend: "software" | "tpm"; seed: Wrapped | null; signCount: number; createdAt: string; partner: string | null;
}
export interface Vault { v: 1; prf: PrfSlot | null; pin: PinSlot | null; credentials: CredRecord[] }

const VK_AAD = utf8("purser-pq/vk/v1");
const seedAad = (id: string, rpId: string) => utf8(`purser-pq/seed/v1\n${id}\n${rpId}`);
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const buf = (u: Uint8Array) => u as Uint8Array<ArrayBuffer>;

/** The unlock key from the platform passkey's PRF output (32 bytes), wiped here once imported. */
export async function kekFromPrf(prfOutput: Uint8Array): Promise<CryptoKey> {
  try {
    if (prfOutput.length < 32) throw new Error("the PRF output is too short");
    const ikm = await crypto.subtle.importKey("raw", buf(prfOutput), "HKDF", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: utf8("purser-pq/kek/v1") as Uint8Array<ArrayBuffer> }, ikm, { name: "AES-GCM", length: 256 }, false, ["wrapKey", "unwrapKey"]);
  } finally {
    wipe(prfOutput);
  }
}

/** The unlock key from a PIN (scrypt, the slot's parameters); the derived bytes are wiped once imported. */
export async function kekFromPin(pin: string, slot: Pick<PinSlot, "N" | "r" | "p" | "salt">): Promise<CryptoKey> {
  const raw = scrypt(utf8(pin.normalize("NFKC")), unb64u(slot.salt), { N: slot.N, r: slot.r, p: slot.p, dkLen: 32 });
  try {
    return await crypto.subtle.importKey("raw", buf(raw), { name: "AES-GCM" }, false, ["wrapKey", "unwrapKey"]);
  } finally {
    wipe(raw);
  }
}

async function wrapVk(vk: CryptoKey, kek: CryptoKey): Promise<Wrapped> {
  const iv = rand(12);
  const ct = new Uint8Array(await crypto.subtle.wrapKey("raw", vk, kek, { name: "AES-GCM", iv: buf(iv), additionalData: buf(VK_AAD) }));
  return { iv: b64u(iv), ct: b64u(ct) };
}

/** VK unwrapped (non-extractable), or null when this unlock key is not the one (a wrong PIN, another passkey). */
export async function unwrapVk(w: Wrapped, kek: CryptoKey): Promise<CryptoKey | null> {
  try {
    return await crypto.subtle.unwrapKey("raw", buf(unb64u(w.ct)), kek, { name: "AES-GCM", iv: buf(unb64u(w.iv)), additionalData: buf(VK_AAD) }, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  } catch {
    return null;
  }
}

/**
 * A new vault: a new VK wrapped under the PRF unlock key and, if given, a PIN's. Answers the vault to store and VK
 * (non-extractable) for the request at hand.
 */
export async function createVault(a: { prf?: { kek: CryptoKey; credentialId: string; salt: string }; pin?: string }): Promise<{ vault: Vault; vk: CryptoKey }> {
  if (!a.prf && !a.pin) throw new Error("set up the platform passkey (Face ID, Touch ID, Windows Hello) or a PIN");
  if (a.pin !== undefined && a.pin.normalize("NFKC").length < MIN_PIN_LENGTH) throw new Error(`a PIN has at least ${MIN_PIN_LENGTH} characters`);
  const temp = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const vault: Vault = { v: 1, prf: null, pin: null, credentials: [] };
  if (a.prf) vault.prf = { credentialId: a.prf.credentialId, salt: a.prf.salt, vk: await wrapVk(temp, a.prf.kek) };
  let pinKek: CryptoKey | null = null;
  if (a.pin !== undefined) {
    const slot = { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, salt: b64u(rand(16)) };
    pinKek = await kekFromPin(a.pin, slot);
    vault.pin = { kdf: "scrypt", ...slot, vk: await wrapVk(temp, pinKek), failures: 0 };
  }
  // The VK this request uses is the unwrapped, non-extractable one; the extractable original is dropped here.
  const vk = vault.prf ? await unwrapVk(vault.prf.vk, a.prf!.kek) : await unwrapVk(vault.pin!.vk, pinKek!);
  if (!vk) throw new Error("the new vault key could not be unwrapped");
  return { vault, vk };
}

/**
 * Unlocks with a PIN, counting the try before it is made (a closed window mid-try still counts); 8 wrong tries erase
 * the PIN's wrapping. `save` stores the vault each time it changes.
 */
export async function unlockWithPin(vault: Vault, pin: string, save: (v: Vault) => Promise<void>): Promise<{ vk: CryptoKey } | { error: string; locked: boolean }> {
  const slot = vault.pin;
  if (!slot) return { error: "no PIN is set up (or it was erased after too many wrong tries): unlock with your platform passkey", locked: true };
  if (slot.failures >= MAX_PIN_FAILURES) { vault.pin = null; await save(vault); return { error: "the PIN was erased after too many wrong tries", locked: true }; }
  slot.failures += 1;
  await save(vault);
  const vk = await unwrapVk(slot.vk, await kekFromPin(pin, slot));
  if (!vk) {
    const left = MAX_PIN_FAILURES - slot.failures;
    if (left <= 0) { vault.pin = null; await save(vault); return { error: "wrong PIN; it is now erased after too many wrong tries: unlock with your platform passkey", locked: true }; }
    return { error: `wrong PIN: ${left} ${left === 1 ? "try" : "tries"} left`, locked: false };
  }
  slot.failures = 0;
  await save(vault);
  return { vk };
}

export async function sealSeed(vk: CryptoKey, seed: Uint8Array, id: string, rpId: string): Promise<Wrapped> {
  const iv = rand(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: buf(iv), additionalData: buf(seedAad(id, rpId)) }, vk, buf(seed)));
  return { iv: b64u(iv), ct: b64u(ct) };
}

/** The seed, for one signature; the caller wipes it. Throws when the record was moved to another id or RP, or altered. */
export async function openSeed(vk: CryptoKey, w: Wrapped, id: string, rpId: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf(unb64u(w.iv)), additionalData: buf(seedAad(id, rpId)) }, vk, buf(unb64u(w.ct))));
}

/** A fresh credential id: 16 random bytes and a fixed prefix, so nothing in it is derived from the key. */
export const newCredentialId = (): Uint8Array => concat(utf8("pq1"), rand(16));
