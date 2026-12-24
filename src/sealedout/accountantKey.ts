// An accountant's key, made once on the accountant's own computer (the opener page, ./openerApp.ts). Two files:
//   the public file  to give to a client: the public key and its fingerprint
//   the key file     stays with the accountant: the 32-byte secret, encrypted under the accountant's passphrase
// Purser never sees the secret or the passphrase, and cannot make either again: lost is lost, and a new key is a new check.

import * as z from "zod/mini";
import { secureRandomBytes } from "../crypto/random.js";
import { aesKey, decrypt, encrypt, hkdf } from "./aead.js";
import { b64u, fromB64u, json, SealedOutError, utf8 } from "./bytes.js";
import { accountantFingerprint, KEM_ID, KEM_PUBLIC, KEM_SEED, kemPublic } from "./kem.js";
import { ITERATIONS, KDF_ID, SALT, stretch, weakPassphrase } from "./passphrase.js";

const text = (n: number) => z.string().check(z.maxLength(n));
const PublicFile = z.strictObject({ format: z.literal("purser.accountant-key/public/v1"), kem: z.literal(KEM_ID), fingerprint: z.string().check(z.regex(/^[0-9a-f]{64}$/)), public_key: text(3000) });
const SecretFile = z.strictObject({
  format: z.literal("purser.accountant-key/secret/v1"), kem: z.literal(KEM_ID), fingerprint: z.string().check(z.regex(/^[0-9a-f]{64}$/)), public_key: text(3000),
  kdf: z.literal(KDF_ID), iterations: z.int(), salt: text(64), nonce: text(32), sealed: text(128),
});
export interface AccountantPublic { publicKey: Uint8Array; fingerprint: string }

const aad = (fingerprint: string) => utf8(`purser.accountant-key/secret/v1|${KEM_ID}|${fingerprint}`);
const wrapKey = async (passphrase: string, salt: Uint8Array, iterations: number, use: "encrypt" | "decrypt") =>
  aesKey(await hkdf(await stretch(passphrase, salt, iterations), salt, "purser.accountant-key/secret/v1"), use);

export async function newAccountantKey(passphrase: string): Promise<{ publicFile: string; keyFile: string; fingerprint: string }> {
  const weak = weakPassphrase(passphrase);
  if (weak) throw new SealedOutError("weak_passphrase", weak);
  const seed = secureRandomBytes(KEM_SEED), salt = secureRandomBytes(SALT), nonce = secureRandomBytes(12), iterations = ITERATIONS[0]!;
  const publicKey = kemPublic(seed), fingerprint = await accountantFingerprint(publicKey);
  const sealed = await encrypt(await wrapKey(passphrase, salt, iterations, "encrypt"), nonce, aad(fingerprint), seed);
  seed.fill(0);
  const pub = { kem: KEM_ID, fingerprint, public_key: b64u(publicKey) } as const;
  return {
    fingerprint,
    publicFile: `${JSON.stringify({ format: "purser.accountant-key/public/v1", ...pub }, null, 1)}\n`,
    keyFile: `${JSON.stringify({ format: "purser.accountant-key/secret/v1", ...pub, kdf: KDF_ID, iterations, salt: b64u(salt), nonce: b64u(nonce), sealed: b64u(sealed) }, null, 1)}\n`,
  };
}

/** A public file's text (untrusted): the key, its fingerprint computed again here, never taken from the file. */
export async function readPublicFile(file: string): Promise<AccountantPublic> {
  const r = PublicFile.safeParse(json(utf8(file.slice(0, 10_000))));
  if (!r.success) throw new SealedOutError("bad_key", "this is not an accountant's public key file");
  const publicKey = fromB64u(r.data.public_key, KEM_PUBLIC);
  if (!publicKey || (await accountantFingerprint(publicKey)) !== r.data.fingerprint) throw new SealedOutError("bad_key", "the key in this file is not the one its fingerprint names");
  return { publicKey, fingerprint: r.data.fingerprint };
}

/** The accountant's secret, opened with the passphrase and checked against its own public key. */
export async function openKeyFile(file: string, passphrase: string): Promise<{ seed: Uint8Array; fingerprint: string }> {
  const r = SecretFile.safeParse(json(utf8(file.slice(0, 10_000))));
  const d = r.success ? r.data : null;
  const salt = d && fromB64u(d.salt, SALT), nonce = d && fromB64u(d.nonce, 12), sealed = d && fromB64u(d.sealed, KEM_SEED + 16);
  if (!d || !salt || !nonce || !sealed) throw new SealedOutError("bad_key", "this is not an accountant's key file");
  const seed = await decrypt(await wrapKey(passphrase, salt, d.iterations, "decrypt"), nonce, aad(d.fingerprint), sealed);
  if (!seed) throw new SealedOutError("wrong_secret", "the passphrase is not this key file's, or the file was changed");
  const publicKey = kemPublic(seed);
  if ((await accountantFingerprint(publicKey)) !== d.fingerprint || b64u(publicKey) !== d.public_key) throw new SealedOutError("bad_key", "the key file does not hold the key it names");
  return { seed, fingerprint: d.fingerprint };
}
