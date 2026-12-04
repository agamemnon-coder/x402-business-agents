// Hybrid post-quantum approval (passkey + ML-DSA-87), 4 Dec: what the browser's worker (src/passkey/pqClient.ts) and
// the server agree on beside the post-quantum leg model (src/passkey/pqLeg.ts), byte for byte. Platform passkeys
// (iCloud Keychain, Google Password Manager, Windows Hello) make their keys inside the authenticator and offer ES256,
// EdDSA or RS256 only, so Face ID cannot sign with ML-DSA itself. The default kind of post-quantum leg is therefore an
// ML-DSA WebAuthn credential that the console's own dedicated Web Worker holds, whose 32-byte seed is wrapped (AES-256-GCM)
// under an HKDF-SHA-256 key from the hardware passkey's PRF output (the WebAuthn PRF extension, W3C WebAuthn Level 3
// section 10.1.4). The engine keeps the public key, binds the leg to the passkey as for any leg, and keeps the wrapped
// seed it cannot open. Every variable field of the additional data is length-prefixed (a 4-byte big-endian length, then
// the bytes), so no two different field lists give the same bytes.

/** The key type of a new worker leg: ML-DSA-87 (COSE alg -50, FIPS 204 category 5); ML-DSA-65 (-49) is accepted too. */
export const PQ_ALG = -50;
export const PQ_ALGS: Readonly<Record<number, { name: "ML-DSA-65" | "ML-DSA-87"; publicKey: number; signature: number }>> = {
  [-49]: { name: "ML-DSA-65", publicKey: 1952, signature: 3309 },
  [-50]: { name: "ML-DSA-87", publicKey: 2592, signature: 4627 },
};
/** The version of the wrapping. */
export const PQ_VERSION = 1;
/** The seed: FIPS 204 ML-DSA.KeyGen's 32-byte xi. Wrapped, with AES-GCM's 16-byte tag: 48 bytes. */
export const PQ_SEED_BYTES = 32;
export const PQ_WRAPPED_BYTES = PQ_SEED_BYTES + 16;
/** AES-GCM's IV: 96 bits, random for each wrapping (a new seed, a new IV). */
export const PQ_IV_BYTES = 12;

/** The PRF input (eval.first): SHA-256 of this label. The browser then hashes it again with "WebAuthn PRF" ‖ 0x00. */
export const PQ_PRF_LABEL = "purser/pq-approval-key/v1";
/** SHA-256(PQ_PRF_LABEL), hex (test/passkey-pq-hybrid.test.ts recomputes it). */
export const PQ_PRF_SALT_HEX = "654b77c5e034280f93b443c62255cd7f6b02bfc26424c82693cc27cc24c2e25c";
/** HKDF-SHA-256's info for the wrapping key (no salt: the PRF output is already 32 uniformly random bytes). */
export const PQ_WRAP_INFO = "purser/pq-approval-key/wrap/v1";
export const PQ_AAD_TAG = "purser/pq-approval-key/aad/v1";
/** The worker's AAGUID (src/passkey/pqLegGuard.ts PQ_PRF_WORKER_AAGUID; the test holds them equal). */
export const PQ_PRF_WORKER_AAGUID = "42b68eaf-284d-4e0a-a383-f0e7e8885558";

export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

export function hexToBytes(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) throw new Error("not lowercase hex");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function bytesToHex(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += (x < 16 ? "0" : "") + x.toString(16);
  return s;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export const u32 = (n: number) => Uint8Array.of((n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);

/** Each part as a 4-byte big-endian length followed by its bytes. */
export function framed(parts: Uint8Array[]): Uint8Array {
  return concatBytes(...parts.flatMap((p) => [u32(p.length), p]));
}

const text = (name: string, v: string) => {
  if (typeof v !== "string" || v.length === 0 || v.length > 1024) throw new Error(`${name} is a non-empty string of at most 1024 characters`);
  return utf8(v);
};

/** The AES-GCM additional data of a wrapped seed: which hardware passkey, which company, which version, which leg. */
export function aadBytes(partnerCredentialId: string, companyId: string, legCredentialId: string, version = PQ_VERSION): Uint8Array {
  return framed([utf8(PQ_AAD_TAG), text("the passkey's credential id", partnerCredentialId), text("the company id", companyId), u32(version), text("the leg's credential id", legCredentialId)]);
}

/** What pqLeg.ts pqBindHash hashes: the hardware key's id, the leg's id and the SHA-256 of the leg's SPKI. */
export const bindText = (partner: string, leg: string, spkiSha256: string) => `purser.pq-leg.bind/v1\n${partner}\n${leg}\n${spkiSha256}`;
/** What pqLeg.ts pqRevokeHash hashes. */
export const revokeText = (leg: string) => `purser.pq-leg.revoke/v1\n${leg}`;
