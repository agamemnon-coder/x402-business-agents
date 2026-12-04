// The browser's half of the hybrid post-quantum approval (passkey + ML-DSA-87), 4 Dec: a software WebAuthn
// authenticator for one kind of post-quantum leg (src/passkey/pqLeg.ts), run only inside the console's dedicated Web
// Worker (src/passkey/pqWorker.ts). It makes an ML-DSA credential exactly as RFC 9964 puts it in COSE (kty 7 AKP, alg
// -50 or -49, pub at -1, attestation "none", AAGUID PQ_PRF_WORKER_AAGUID) and signs exactly as WebAuthn signs
// (authenticatorData ‖ SHA-256(clientDataJSON), pure ML-DSA, the empty context), so the engine binds, checks and
// re-checks it with the leg model's own code: both legs over the one challenge SHA-256("purser/approve/v1" ‖ hash). In
// the signed authenticator data, extension "purser-uv" says "prf": the hardware passkey's PRF output unlocked it.
//
// Its seed is never stored unwrapped: it is wrapped (AES-256-GCM under HKDF-SHA-256 of the PRF output, AAD naming the
// passkey, the company, the version and the leg) for the engine to keep, and unwrapped only for the moments of one
// signature, then overwritten with zeros, as are the secret key and the PRF output. The derived AES key is a
// non-extractable WebCrypto key: nothing here can export or zero it, and it is dropped. What JavaScript cannot promise:
// the library's own intermediate buffers and copies the engine made are not zeroed, and a script that runs in this
// origin (XSS, a compromised dependency) could obtain a PRF output in a ceremony and so the seed
// (docs/security/post-quantum.md, residual risks). The tests run this very code in Node.

import { ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import {
  aadBytes, bindText, bytesToHex, concatBytes, hexToBytes, PQ_ALG, PQ_ALGS, PQ_IV_BYTES, PQ_PRF_SALT_HEX, PQ_PRF_WORKER_AAGUID, PQ_SEED_BYTES, PQ_VERSION, PQ_WRAP_INFO,
  PQ_WRAPPED_BYTES, revokeText, utf8,
} from "./pqShared.js";

/** The approval tag of every passkey challenge over a hash (src/lib/challengeDomain.ts). */
const APPROVE_TAG = "purser/approve/v1";
/** RFC 9881's OIDs of ML-DSA-65 and -87 (2.16.840.1.101.3.4.3.18 and .19), DER: the AlgorithmIdentifier's contents. */
const OID = { [-49]: "0609608648016503040312", [-50]: "0609608648016503040313" } as Record<number, string>;

const lib = (alg: number) => {
  if (alg === -50) return ml_dsa87;
  if (alg === -49) return ml_dsa65;
  throw new Error(`COSE alg ${String(alg)} is not ML-DSA-65 (-49) or ML-DSA-87 (-50)`);
};

const subtle = (): SubtleCrypto => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("this browser has no WebCrypto: the post-quantum key cannot be used here");
  return s;
};
const sha256 = async (b: Uint8Array): Promise<Uint8Array> => new Uint8Array(await subtle().digest("SHA-256", b as BufferSource));

export function toB64u(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64u(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new Error("not base64url");
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Overwrites each buffer with zeros. */
export function zeroize(...bufs: (Uint8Array | null | undefined)[]): void {
  for (const b of bufs) b?.fill(0);
}

/** The PRF extension input of every ceremony of the hardware passkey that may need the key: the same salt for all. */
export function prfExtension(): { prf: { eval: { first: Uint8Array } } } {
  return { prf: { eval: { first: hexToBytes(PQ_PRF_SALT_HEX) } } };
}

/** The PRF output in a credential's client extension results (raw or JSON, where it is base64url): 32 bytes, or null. */
export function prfOutputOf(results: unknown): Uint8Array | null {
  const first = (results as { prf?: { results?: { first?: unknown } } } | null)?.prf?.results?.first;
  let out: Uint8Array | null = null;
  if (typeof first === "string") { try { out = fromB64u(first); } catch { out = null; } }
  else if (first instanceof ArrayBuffer) out = new Uint8Array(first.slice(0));
  else if (ArrayBuffer.isView(first)) out = new Uint8Array(first.buffer.slice(first.byteOffset, first.byteOffset + first.byteLength));
  return out && out.length === 32 ? out : null;
}

/** A credential's JSON without its PRF output (toJSON() includes it, WebAuthn L3 10.1.4): only prf.enabled may stay. */
export function withoutPrf<T>(credentialJson: T): T {
  const c = JSON.parse(JSON.stringify(credentialJson)) as { clientExtensionResults?: Record<string, unknown> };
  const r = c.clientExtensionResults;
  if (r && typeof r === "object" && "prf" in r) {
    const prf = r.prf as { enabled?: unknown } | null;
    if (prf && typeof prf === "object" && typeof prf.enabled === "boolean") r.prf = { enabled: prf.enabled };
    else delete r.prf;
  }
  return c as T;
}

// --- CBOR, only what an authenticator writes here (RFC 8949: unsigned/negative integers, byte and text strings, maps) ---
function head(major: number, n: number): Uint8Array {
  if (n < 24) return Uint8Array.of((major << 5) | n);
  if (n < 0x100) return Uint8Array.of((major << 5) | 24, n);
  if (n < 0x10000) return Uint8Array.of((major << 5) | 25, n >> 8, n & 0xff);
  return Uint8Array.of((major << 5) | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);
}
type Cbor = number | string | Uint8Array | Map<number | string, Cbor>;
function cbor(v: Cbor): Uint8Array {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") { const b = utf8(v); return concatBytes(head(3, b.length), b); }
  if (v instanceof Uint8Array) return concatBytes(head(2, v.length), v);
  return concatBytes(head(5, v.size), ...[...v.entries()].flatMap(([k, x]) => [cbor(k), cbor(x)]));
}

const FLAG_UP = 0x01, FLAG_UV = 0x04, FLAG_BE = 0x08, FLAG_BS = 0x10, FLAG_AT = 0x40, FLAG_ED = 0x80;
/**
 * Backup eligible and backed up (BE, BS): honestly so. The seed lives wrapped on the server and opens on every device of
 * the hardware passkey, so this leg is exactly as synced as that passkey. No counter (0): its devices share no state.
 */
const flags = (extra: number) => FLAG_UP | FLAG_UV | FLAG_BE | FLAG_BS | extra;
/** The signed authenticator extension that says how the leg unlocked (src/passkey/pqLegGuard.ts uvMethodOf). */
const UV_EXTENSION = cbor(new Map<string, Cbor>([["purser-uv", "prf"]]));

const aaguidBytes = () => hexToBytes(PQ_PRF_WORKER_AAGUID.replace(/-/g, ""));
const clientData = (type: "webauthn.create" | "webauthn.get", challenge: string, origin: string) =>
  utf8(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

/** SHA-256 of the key's SubjectPublicKeyInfo (RFC 9881), hex: what a browser's getPublicKey() would give, and what pqBindHash names. */
async function spkiSha256(alg: number, pub: Uint8Array): Promise<string> {
  const len = (n: number) => (n < 0x80 ? Uint8Array.of(n) : n < 0x100 ? Uint8Array.of(0x81, n) : Uint8Array.of(0x82, n >> 8, n & 0xff));
  const der = (tag: number, body: Uint8Array) => concatBytes(Uint8Array.of(tag), len(body.length), body);
  const algId = der(0x30, hexToBytes(OID[alg]!));
  return bytesToHex(await sha256(der(0x30, concatBytes(algId, der(0x03, concatBytes(Uint8Array.of(0), pub))))));
}

/** The challenge a decision over `hashHex` signs: SHA-256("purser/approve/v1" ‖ the hash's 32 bytes), base64url. */
export async function taggedChallenge(hashHex: string): Promise<string> {
  return toB64u(await sha256(concatBytes(utf8(APPROVE_TAG), hexToBytes(hashHex))));
}
export const bindChallenge = async (partner: string, leg: string, spki: string) => taggedChallenge(bytesToHex(await sha256(utf8(bindText(partner, leg, spki)))));
export const revokeChallenge = async (leg: string) => taggedChallenge(bytesToHex(await sha256(utf8(revokeText(leg)))));

/** Where the leg signs: the relying party and the page's origin. */
export interface Rp { rpId: string; origin: string }

/** A new leg, made but not bound: its seed (kept in the worker until bind), its registration, and the binding's challenge. */
export interface NewLeg { seed: Uint8Array; alg: number; publicKey: Uint8Array; credentialId: string; partner: string; rp: Rp; registration: Record<string, unknown>; spkiSha256: string; bindChallenge: string }

/** navigator.credentials.create() as this authenticator answers it, over the binding window's `challenge`. */
export async function createLeg(a: { partner: string; challenge: string; rp: Rp; alg?: number }): Promise<NewLeg> {
  const alg = a.alg ?? PQ_ALG;
  const signer = lib(alg);
  const seed = globalThis.crypto.getRandomValues(new Uint8Array(PQ_SEED_BYTES));
  const { publicKey, secretKey } = signer.keygen(seed);
  zeroize(secretKey);
  const credId = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const credentialId = toB64u(credId);
  const coseKey = cbor(new Map<number, Cbor>([[1, 7], [3, alg], [-1, publicKey]]));
  const authData = concatBytes(await sha256(utf8(a.rp.rpId)), Uint8Array.of(flags(FLAG_AT)), new Uint8Array(4), aaguidBytes(), Uint8Array.of(0, credId.length), credId, coseKey);
  const attestationObject = cbor(new Map<string, Cbor>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
  const registration = {
    id: credentialId, rawId: credentialId, type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {},
    response: { clientDataJSON: toB64u(clientData("webauthn.create", a.challenge, a.rp.origin)), attestationObject: toB64u(attestationObject), transports: ["internal"] },
  };
  const spki = await spkiSha256(alg, publicKey);
  return { seed, alg, publicKey, credentialId, partner: a.partner, rp: a.rp, registration, spkiSha256: spki, bindChallenge: await bindChallenge(a.partner, credentialId, spki) };
}

/** navigator.credentials.get() as this authenticator answers it: an ML-DSA signature over authenticatorData ‖ SHA-256(clientDataJSON). */
async function assertWith(seed: Uint8Array, alg: number, credentialId: string, challenge: string, rp: Rp): Promise<Record<string, unknown>> {
  const signer = lib(alg);
  const authData = concatBytes(await sha256(utf8(rp.rpId)), Uint8Array.of(flags(FLAG_ED)), new Uint8Array(4), UV_EXTENSION);
  const cdj = clientData("webauthn.get", challenge, rp.origin);
  const { secretKey } = signer.keygen(seed);
  try {
    const signature = signer.sign(concatBytes(authData, await sha256(cdj)), secretKey);
    return { id: credentialId, rawId: credentialId, type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {},
      response: { clientDataJSON: toB64u(cdj), authenticatorData: toB64u(authData), signature: toB64u(signature) } };
  } finally {
    zeroize(secretKey);
  }
}

/** The AES-256-GCM key that wraps the seed: HKDF-SHA-256 of the PRF output, info PQ_WRAP_INFO, no salt. Not extractable. */
async function wrappingKey(prf: Uint8Array): Promise<CryptoKey> {
  if (prf.length !== 32) throw new Error("a PRF output is 32 bytes");
  const ikm = await subtle().importKey("raw", prf as BufferSource, "HKDF", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: utf8(PQ_WRAP_INFO) as BufferSource }, ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** What the engine keeps of a worker leg (GET /v1/engine/passkey/pq/wraps), enough to unwrap it with the passkey's PRF. */
export interface LegRecord { credential_id: string; partner_credential_id: string; company_id: string; alg: number; version: number; wrapped_seed: string; iv: string }

/** The seed of `rec`, unwrapped with the PRF output; throws (AES-GCM refuses) when the PRF output or the record is not this leg's. */
async function unwrap(rec: LegRecord, prf: Uint8Array | null): Promise<Uint8Array> {
  if (!prf) throw new Error("this device's passkey gave no PRF output, so it cannot unlock your post-quantum key; nothing was sent");
  const wrapped = fromB64u(rec.wrapped_seed), iv = fromB64u(rec.iv);
  if (wrapped.length !== PQ_WRAPPED_BYTES || iv.length !== PQ_IV_BYTES || rec.version !== PQ_VERSION || !PQ_ALGS[rec.alg]) throw new Error("the post-quantum key's record is not version 1; nothing was sent");
  try {
    return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: aadBytes(rec.partner_credential_id, rec.company_id, rec.credential_id, rec.version) as BufferSource, tagLength: 128 }, await wrappingKey(prf), wrapped as BufferSource));
  } catch {
    throw new Error("the passkey's PRF output does not unlock this post-quantum key (AES-GCM refused it); nothing was sent");
  }
}

/** Signs `challenge` (base64url) with the leg of `rec`, unwrapped with `prf`; zeroes the seed and the PRF output. */
export async function signWithLeg(rec: LegRecord, prf: Uint8Array | null, challenge: string, rp: Rp): Promise<Record<string, unknown>> {
  let seed: Uint8Array | null = null;
  try {
    seed = await unwrap(rec, prf);
    return await assertWith(seed, rec.alg, rec.credential_id, challenge, rp);
  } finally {
    zeroize(seed, prf);
  }
}

/**
 * The binding of a new leg, after the hardware passkey's ceremony over `k.bindChallenge` gave the PRF output: the seed
 * wrapped for the engine to keep, the leg's own signature over the same binding, and (for a replacement) the old leg's
 * vouch, unwrapped with the same PRF output. Zeroes the seed and the PRF output.
 */
export async function bindLeg(k: NewLeg, prf: Uint8Array | null, companyId: string, previous?: LegRecord): Promise<{ pq_binding: Record<string, unknown>; wrap: { version: number; partner_credential_id: string; company_id: string; wrapped_seed: string; iv: string }; vouch?: Record<string, unknown> }> {
  try {
    if (!prf) throw new Error("this passkey gave no PRF output: it cannot hold a post-quantum key, so it stays classical (no post-quantum leg)");
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(PQ_IV_BYTES));
    const key = await wrappingKey(prf);
    const wrapped = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: aadBytes(k.partner, companyId, k.credentialId) as BufferSource, tagLength: 128 }, key, k.seed as BufferSource));
    const pq_binding = await assertWith(k.seed, k.alg, k.credentialId, k.bindChallenge, k.rp);
    const vouch = previous ? await signWithLeg(previous, new Uint8Array(prf), k.bindChallenge, k.rp) : undefined;
    return { pq_binding, wrap: { version: PQ_VERSION, partner_credential_id: k.partner, company_id: companyId, wrapped_seed: toB64u(wrapped), iv: toB64u(iv) }, ...(vouch ? { vouch } : {}) };
  } finally {
    zeroize(k.seed, prf);
  }
}
