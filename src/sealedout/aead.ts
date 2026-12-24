// The two WebCrypto calls every key of a sealed export goes through: HKDF-SHA-256 and AES-256-GCM.
import { utf8, type Bytes } from "./bytes.js";

export async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string, bytes = 32): Promise<Bytes> {
  const k = await crypto.subtle.importKey("raw", ikm as Bytes, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: salt as Bytes, info: utf8(info) }, k, bytes * 8));
}
export const aesKey = (raw: Uint8Array, use: "encrypt" | "decrypt"): Promise<CryptoKey> => crypto.subtle.importKey("raw", raw as Bytes, "AES-GCM", false, [use]);
export const encrypt = async (key: CryptoKey, iv: Uint8Array, aad: Uint8Array, plain: Uint8Array): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as Bytes, additionalData: aad as Bytes, tagLength: 128 }, key, plain as Bytes));
/** The plain bytes, or null when they do not open (another key, or one byte changed). */
export async function decrypt(key: CryptoKey, iv: Uint8Array, aad: Uint8Array, sealed: Uint8Array): Promise<Bytes | null> {
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as Bytes, additionalData: aad as Bytes, tagLength: 128 }, key, sealed as Bytes)); } catch { return null; }
}
