/**
 * Purser Forge (IDEAS.md, "Tools"): small tools a tech person reaches for, all on this machine. Hashes (SHA-256,
 * SHA-512, SHA3-256, SHA3-512, BLAKE2b-512), encodings (base64, base64url, hex, URL), UUIDs (v4, and v7 with its time),
 * a JWT taken apart (never verified: no key is held here, and the answer says so), CIDR ranges, Unix time. Pure
 * functions; inputs are bounded and parsed with zod first. Nothing is sent anywhere.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ed25519 } from "@noble/curves/ed25519.js";

export const HASHES = ["sha256", "sha512", "sha3-256", "sha3-512", "blake2b512"] as const;
const Input = z.string().max(1_000_000);

export function hash(body: unknown): Record<(typeof HASHES)[number], string> & { bytes: number } {
  const b = z.strictObject({ text: Input.default(""), base64: z.string().max(1_400_000).optional() }).parse(body ?? {});
  const data = b.base64 !== undefined ? Buffer.from(b.base64, "base64") : Buffer.from(b.text, "utf8");
  return { bytes: data.length, ...Object.fromEntries(HASHES.map((h) => [h, createHash(h).update(data).digest("hex")])) } as Record<(typeof HASHES)[number], string> & { bytes: number };
}

export const ENCODINGS = ["base64", "base64url", "hex", "url"] as const;
/** Encode text, or decode it back; a decode that is not valid for its encoding is refused, never guessed. */
export function encode(body: unknown): { out: string } {
  const b = z.strictObject({ text: Input, as: z.enum(ENCODINGS), dir: z.enum(["encode", "decode"]) }).parse(body);
  if (b.dir === "encode") return { out: b.as === "url" ? encodeURIComponent(b.text) : Buffer.from(b.text, "utf8").toString(b.as) };
  if (b.as === "url") { try { return { out: decodeURIComponent(b.text) }; } catch { throw new Error("not URL-encoded"); } }
  const t = b.text.trim(), ok = b.as === "hex" ? /^([0-9a-fA-F]{2})*$/.test(t) : b.as === "base64" ? /^[A-Za-z0-9+/]*={0,2}$/.test(t) : /^[A-Za-z0-9_-]*$/.test(t);
  if (!ok) throw new Error(`not ${b.as}`);
  return { out: Buffer.from(t, b.as).toString("utf8") };
}

/** UUID v7 (RFC 9562): 48 bits of Unix milliseconds, then randomness; sortable by time. */
export function uuid7(ms: number, rnd: Uint8Array = randomBytes(10)): string {
  const b = Buffer.alloc(16);
  b.writeUIntBE(ms, 0, 6); b.set(rnd.subarray(0, 10), 6);
  b[6] = (b[6]! & 0x0f) | 0x70; b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export function uuids(body: unknown, now = Date.now()) {
  const b = z.strictObject({ count: z.number().int().min(1).max(50).default(5) }).parse(body ?? {});
  return { v4: Array.from({ length: b.count }, () => randomUUID()), v7: Array.from({ length: b.count }, (_, i) => uuid7(now + i)) };
}

/** A JWT's header and claims, decoded only: the signature is never checked here, and the answer says so. */
export function jwt(body: unknown) {
  const { token } = z.strictObject({ token: z.string().max(20_000) }).parse(body);
  const parts = token.trim().split(".");
  if (parts.length !== 3 || parts.some((p, i) => i < 2 && !/^[A-Za-z0-9_-]+$/.test(p))) throw new Error("not a JWT (three base64url parts)");
  const dec = (p: string) => { try { return JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as unknown; } catch { throw new Error("a part is not JSON"); } };
  const header = dec(parts[0]!), claims = dec(parts[1]!) as Record<string, unknown>;
  const t = (k: string) => (typeof claims?.[k] === "number" ? new Date((claims[k] as number) * 1000).toISOString() : null);
  return { header, claims, times: { issued: t("iat"), notBefore: t("nbf"), expires: t("exp") }, signatureBytes: Buffer.from(parts[2]!, "base64url").length, verified: false as const, note: "Decoded only: the signature was not checked." };
}

/** An IPv4 CIDR range: network, broadcast, first and last host, mask, the number of addresses. */
export function cidr(body: unknown) {
  const { range } = z.strictObject({ range: z.string().max(20) }).parse(body);
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(range.trim());
  if (!m || m.slice(1, 5).some((x) => Number(x) > 255) || Number(m[5]) > 32) throw new Error("not an IPv4 CIDR range, as 10.0.0.0/24");
  const ip = m.slice(1, 5).reduce((a, x) => a * 256 + Number(x), 0), bits = Number(m[5]), size = 2 ** (32 - bits);
  const net = Math.floor(ip / size) * size, last = net + size - 1, s = (n: number) => [24, 16, 8, 0].map((k) => Math.floor(n / 2 ** k) % 256).join(".");
  return { network: s(net), broadcast: s(last), first: s(bits >= 31 ? net : net + 1), last: s(bits >= 31 ? last : last - 1), mask: s(bits === 0 ? 0 : (2 ** 32 - 2 ** (32 - bits))), addresses: size, hosts: bits >= 31 ? size : size - 2 };
}

/** Unix time both ways: seconds or milliseconds to ISO, ISO to both. */
export function time(body: unknown, now = Date.now()) {
  const { value } = z.strictObject({ value: z.string().max(40).default("") }).parse(body ?? {});
  const v = value.trim(); let ms: number;
  if (!v) ms = now; else if (/^\d{1,10}$/.test(v)) ms = Number(v) * 1000; else if (/^\d{11,14}$/.test(v)) ms = Number(v); else { ms = Date.parse(v); if (!Number.isFinite(ms)) throw new Error("not a time"); }
  return { iso: new Date(ms).toISOString(), seconds: Math.floor(ms / 1000), millis: ms, local: new Date(ms).toString().slice(0, 33) };
}

/**
 * Post-quantum signatures (FIPS 204, ML-DSA-65) of a text, with this machine's own Forge key (a 32-byte seed, made on
 * first use, 0600; `seed` hands it in), and Ed25519 beside it for scale. Verify takes any public key and signature.
 */
export function pqSign(body: unknown, seed: Uint8Array) {
  const { text } = z.strictObject({ text: z.string().max(100_000) }).parse(body);
  const msg = new TextEncoder().encode(text), k = ml_dsa65.keygen(seed), sig = ml_dsa65.sign(msg, k.secretKey), ed = ed25519.sign(msg, seed.slice(0, 32));
  return { algorithm: "ML-DSA-65 (FIPS 204)", publicKey: Buffer.from(k.publicKey).toString("base64"), signature: Buffer.from(sig).toString("base64"), sizes: { mldsaPublicKey: k.publicKey.length, mldsaSignature: sig.length, ed25519PublicKey: 32, ed25519Signature: ed.length } };
}
export function pqVerify(body: unknown) {
  const b = z.strictObject({ text: z.string().max(100_000), publicKey: z.string().max(4000), signature: z.string().max(8000) }).parse(body);
  const pk = Buffer.from(b.publicKey, "base64"), sig = Buffer.from(b.signature, "base64");
  if (pk.length !== 1952) return { valid: false, why: "not an ML-DSA-65 public key (1,952 bytes)" };
  if (sig.length !== 3309) return { valid: false, why: "not an ML-DSA-65 signature (3,309 bytes)" };
  let ok: boolean; try { ok = ml_dsa65.verify(sig, new TextEncoder().encode(b.text), pk); } catch { ok = false; }
  return { valid: ok, why: ok ? "the signature is over exactly this text, by this key" : "the signature does not match this text and key" };
}
