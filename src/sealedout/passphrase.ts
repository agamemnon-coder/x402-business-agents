// A passphrase made into a key, slowly (./seal.ts, ./accountantKey.ts). PBKDF2-HMAC-SHA-256, because it is the only slow
// key derivation every browser has built in (WebCrypto). The count: the OWASP Password Storage Cheat Sheet, read on
// 24 December 2026, asks at least 600,000 iterations of PBKDF2-HMAC-SHA256; a sealed file can be guessed at for years
// by whoever has a copy, with no server to slow them, so Purser uses twice that. PBKDF2 needs no memory, so a guesser
// with many graphics cards is slowed less than by Argon2id: the passphrase itself has to be long. Purser proposes one
// of 125 random bits; a person's own is at least 16 characters and not a few characters repeated.
//
// The count is written in the file and must be one of ITERATIONS: a file that asks for fewer (a faster guess) or for
// billions (a page that hangs) is refused. A later, higher count is added here; the older one stays, so old files open.

import { secureRandomBytes } from "../crypto/random.js";
import { SealedOutError, utf8, type Bytes } from "./bytes.js";

export const KDF_ID = "pbkdf2-hmac-sha-256";
export const ITERATIONS: readonly number[] = [1_200_000];
export const MIN_PASSPHRASE = 16;
export const SALT = 32;

/** As it is used: one spelling for the same letters (NFKC), without space at either end. */
const normal = (p: string) => p.normalize("NFKC").trim();

const COMMON = /password|passwort|wachtwoord|welkom|welcome|letmein|geheim|secret|admin|purser/g;
const ROWS = ["1qaz2wsx3edc4rfv5tgb6yhn7ujm", "1q2w3e4r5t6y7u8i9o0p", "qwertyuiop", "asdfghjkl", "zxcvbnm", "azertyuiop", "1234567890"];
/** A rough count of the characters that say something: not the next key, letter or number, a common word, or a part said before. */
function effort(s: string): number {
  const unit = s.slice(0, (s + s).indexOf(s, 1)).replace(COMMON, "\u0000").replace(/(.{4,64})(?=.*\1)/gsu, ""), next = (a: string, b: string) => Math.abs(a.codePointAt(0)! - b.codePointAt(0)!) <= 1 || ROWS.some((r) => r.includes(a + b) || r.includes(b + a));
  return [...unit].filter((ch, i, all) => i === 0 || !next(all[i - 1]!, ch)).length;
}

/** Why a passphrase is refused for a new file, or null. Not asked when opening. */
export function weakPassphrase(p: string): string | null {
  const s = normal(p);
  if (Math.min([...s].length, [...p.trim()].length) < MIN_PASSPHRASE) return `The passphrase needs at least ${MIN_PASSPHRASE} characters.`;
  if (s.length > 1024) return "The passphrase is too long.";
  if (/\p{Cs}/u.test(p)) return "The passphrase has a character that cannot be stored.";
  if (new Set(s.toLowerCase()).size < 8) return "The passphrase repeats the same few characters.";
  if (effort(s.toLowerCase()) < 10) return "The passphrase is too easy to guess: a row of keys or numbers, or a common word. Take another one.";
  return null;
}

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 signs, without I, O, 0 and 1: 5 bits each
/** A passphrase of 125 random bits, in five groups of five. */
export function newPassphrase(): string {
  const s = [...secureRandomBytes(25)].map((b) => LETTERS[b & 31]).join("");
  return s.match(/.{5}/g)!.join("-");
}

export async function stretch(passphrase: string, salt: Uint8Array, iterations: number): Promise<Bytes> {
  if (!ITERATIONS.includes(iterations)) throw new SealedOutError("malformed", "the file asks for a key derivation Purser does not use: nothing was opened");
  const k = await crypto.subtle.importKey("raw", utf8(normal(passphrase)), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as Bytes, iterations }, k, 256));
}
