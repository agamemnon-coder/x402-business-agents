// A company's export as one sealed file (docs/security/sealed-export.md): made in the browser, before anything is saved,
// and opened in the browser, by the offline opener or on Purser's own page. Two kinds:
//   own         for the company itself: a passphrase, and beside it, where the browser can, a passkey (WebAuthn PRF).
//               Never a passkey alone: a lost phone, or a Purser that is gone (a passkey works only on Purser's own web
//               address), would then be a lost archive. Refused when sealing and when opening.
//   accountant  for one accountant's key (./kem.ts, X25519 and ML-KEM-1024 together), with the company's signed statement
//               inside (./statement.ts). No passphrase opens it.
//
//   "PURSER-SEALED-EXPORT/1\n" || u32 length || header (JSON, exactly as written here) || 32-byte commitment || segments
//
// One random 32-byte file key, used for this file alone. Each way to open wraps that key: AES-256-GCM under a key that
// HKDF makes from the secret, bound to the file's id and the kind. The header, ways included, is hashed; the segments' key
// and the commitment come from the file key with that hash as the salt, so one changed byte of the header gives other
// keys. The commitment is compared before anything is decrypted (AES-GCM alone lets one file open to two contents under
// two keys). The contents are AES-256-GCM in segments of 1 MiB: the nonce is the segment's number and whether it is the
// last, under a key no other file has, so no nonce comes twice and none can be left out, moved or cut off.
//
// Opening gives everything or nothing: every segment, every file's SHA-256 and, for an accountant, the sender are checked
// first. What anyone who has the file can see without opening it: that it is a Purser export, its kind, day and size,
// the passkey's id or the fingerprint of the accountant's key. No company name, no amount.

import * as z from "zod/mini";
import { secureRandomBytes } from "../crypto/random.js";
import { aesKey, decrypt, encrypt, hkdf } from "./aead.js";
import { b64u, concat, fromB64u, json, readU32, same, SealedOutError, sha256, sha256Hex, u32, utf8, type Bytes } from "./bytes.js";
import { accountantFingerprint, decapsulate, encapsulate, KEM_ENC, KEM_ID, kemPublic } from "./kem.js";
import { readPack, type OpenedPack } from "./pack.js";
import { ITERATIONS, KDF_ID, SALT, stretch, weakPassphrase } from "./passphrase.js";
import { checkStatement, type SealedStatement } from "./statement.js";

const MAGIC = utf8("PURSER-SEALED-EXPORT/1\n");
const SEGMENT = 1024 * 1024, TAG = 16, COMMIT = 32, MAX_HEADER = 16 * 1024;
/** The largest contents sealed in a browser: held in memory whole. */
export const MAX_SEALED = 512 * 1024 * 1024;

const text = (n: number) => z.string().check(z.maxLength(n));
const Passphrase = z.strictObject({ way: z.literal("passphrase"), kdf: z.literal(KDF_ID), iterations: z.int(), salt: text(64), nonce: text(32), key: text(128) });
const Passkey = z.strictObject({ way: z.literal("passkey-prf"), credential_id: z.string().check(z.regex(/^[A-Za-z0-9_-]{16,1400}$/)), nonce: text(32), key: text(128) });
const Accountant = z.strictObject({ way: z.literal("accountant"), kem: z.literal(KEM_ID), fingerprint: z.string().check(z.regex(/^[0-9a-f]{64}$/)), enc: text(3000), nonce: text(32), key: text(128) });
const Header = z.strictObject({
  format: z.literal("purser.sealed-export/v1"),
  kind: z.enum(["own", "accountant"]),
  // What opens it, in words whoever finds the file can read. A file of the first builds has none, and still opens.
  needs: z.optional(z.enum(["passphrase", "passphrase or passkey", "the accountant's own key"])),
  id: z.string().check(z.regex(/^[A-Za-z0-9_-]{22}$/)),
  made_on: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
  bytes: z.int().check(z.nonnegative(), z.maximum(MAX_SEALED)),
  ways: z.array(z.union([Passphrase, Passkey, Accountant])).check(z.minLength(1), z.maxLength(2)),
});
export type SealedHeader = z.infer<typeof Header>;
type Way = SealedHeader["ways"][number];

const malformed = () => new SealedOutError("malformed", "the file's first part is damaged or changed: nothing was opened");
const changed = () => new SealedOutError("changed", "the file was changed or damaged: nothing was opened");

/** A new file's id: chosen before it is sealed, because the passkey's PRF input and the signed statement name it. */
export const newFileId = (): string => b64u(secureRandomBytes(16));
/** What the passkey's PRF is evaluated on for this file: its own, never the approval key's. */
export const prfInput = (fileId: string): Promise<Bytes> => sha256(utf8(`purser.sealed-export/prf/v1|${fileId}`));

const wrapInfo = (id: string, kind: string, way: string, more = "") => `purser.sealed-export/v1|wrap|${kind}|${way}|${id}|${more}`;
async function wrap(secret: Uint8Array, info: string, fileKey: Uint8Array): Promise<{ nonce: string; key: string }> {
  const nonce = secureRandomBytes(12);
  return { nonce: b64u(nonce), key: b64u(await encrypt(await aesKey(await hkdf(secret, new Uint8Array(32), info), "encrypt"), nonce, utf8(info), fileKey)) };
}
async function unwrap(secret: Uint8Array, info: string, w: { nonce: string; key: string }): Promise<Bytes | null> {
  const nonce = fromB64u(w.nonce, 12), key = fromB64u(w.key, 32 + TAG);
  if (!nonce || !key) throw malformed();
  return decrypt(await aesKey(await hkdf(secret, new Uint8Array(32), info), "decrypt"), nonce, utf8(info), key);
}
const kemInfo = async (id: string, fingerprint: string, enc: Uint8Array) => wrapInfo(id, "accountant", "accountant", `${KEM_ID}|${fingerprint}|${await sha256Hex(enc)}`);

const count = (bytes: number) => Math.max(1, Math.ceil(bytes / SEGMENT));
function segmentNonce(i: number, last: boolean): Uint8Array {
  const n = new Uint8Array(12);
  new DataView(n.buffer).setUint32(7, i);
  n[11] = last ? 1 : 0;
  return n;
}
async function contentKeys(fileKey: Uint8Array, headerHash: Uint8Array) {
  return { raw: await hkdf(fileKey, headerHash, "purser.sealed-export/v1|segments"), commitment: await hkdf(fileKey, headerHash, "purser.sealed-export/v1|commitment", COMMIT) };
}

const needsOf = (ways: readonly Way[]): NonNullable<SealedHeader["needs"]> => ways.some((w) => w.way === "accountant") ? "the accountant's own key" : ways.length > 1 ? "passphrase or passkey" : "passphrase";
/** One order of the fields, no spaces: the only spelling of a header that is opened. */
function headerBytes(h: SealedHeader): Bytes {
  const way = (w: Way) => w.way === "passphrase" ? { way: w.way, kdf: w.kdf, iterations: w.iterations, salt: w.salt, nonce: w.nonce, key: w.key }
    : w.way === "passkey-prf" ? { way: w.way, credential_id: w.credential_id, nonce: w.nonce, key: w.key }
      : { way: w.way, kem: w.kem, fingerprint: w.fingerprint, enc: w.enc, nonce: w.nonce, key: w.key };
  return utf8(JSON.stringify({ format: h.format, kind: h.kind, ...(h.needs === undefined ? {} : { needs: h.needs }), id: h.id, made_on: h.made_on, bytes: h.bytes, ways: h.ways.map(way) }));
}

async function write(h: Omit<SealedHeader, "format" | "bytes" | "needs">, fileKey: Uint8Array, contents: Uint8Array): Promise<Bytes> {
  if (contents.byteLength > MAX_SEALED) throw new SealedOutError("too_large", `an export of more than ${MAX_SEALED / 1024 / 1024} MB is not sealed in a browser: nothing was saved`);
  const header = headerBytes({ format: "purser.sealed-export/v1", needs: needsOf(h.ways), ...h, bytes: contents.byteLength });
  if (!Header.safeParse(json(header)).success) throw new SealedOutError("malformed", "the file's description is not well formed: nothing was sealed");
  const framed = concat(MAGIC, u32(header.byteLength), header);
  const { raw, commitment } = await contentKeys(fileKey, await sha256(framed));
  const key = await aesKey(raw, "encrypt"), n = count(contents.byteLength);
  const out = new Uint8Array(framed.byteLength + COMMIT + contents.byteLength + n * TAG);
  out.set(framed);
  out.set(commitment, framed.byteLength);
  for (let i = 0, at = framed.byteLength + COMMIT; i < n; i++) {
    const c = await encrypt(key, segmentNonce(i, i === n - 1), new Uint8Array(0), contents.subarray(i * SEGMENT, (i + 1) * SEGMENT));
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** What a passkey gives for this file: its id and the 32 bytes its PRF answered to prfInput(id). */
export interface PasskeyAnswer { credentialId: string; output: Uint8Array }

/** The company's own sealed export: a passphrase always, and a passkey beside it when one is given. */
export async function sealOwn(o: { id: string; pack: Uint8Array; passphrase: string; passkey?: PasskeyAnswer; now: Date }): Promise<Bytes> {
  const weak = weakPassphrase(o.passphrase);
  if (weak) throw new SealedOutError("weak_passphrase", weak);
  const fileKey = secureRandomBytes(32), salt = secureRandomBytes(SALT), iterations = ITERATIONS[0]!;
  const ways: Way[] = [{ way: "passphrase", kdf: KDF_ID, iterations, salt: b64u(salt), ...(await wrap(await stretch(o.passphrase, salt, iterations), wrapInfo(o.id, "own", "passphrase"), fileKey)) }];
  if (o.passkey) {
    if (o.passkey.output.byteLength !== 32) throw new SealedOutError("bad_key", "the passkey gave no usable answer: nothing was sealed");
    ways.push({ way: "passkey-prf", credential_id: o.passkey.credentialId, ...(await wrap(o.passkey.output, wrapInfo(o.id, "own", "passkey-prf", o.passkey.credentialId), fileKey)) });
  }
  return write({ kind: "own", id: o.id, made_on: o.now.toISOString().slice(0, 10), ways }, fileKey, o.pack);
}

/** A file only this accountant's key opens. The statement is checked against the pack, the file and the key first. */
export async function sealForAccountant(o: { id: string; pack: Uint8Array; publicKey: Uint8Array; statement: SealedStatement; now: Date }): Promise<Bytes> {
  const fingerprint = await accountantFingerprint(o.publicKey);
  const { statement } = await statementFits(o.statement, o.id, fingerprint, o.pack);
  const fileKey = secureRandomBytes(32), { enc, secret } = encapsulate(o.publicKey);
  const way: Way = { way: "accountant", kem: KEM_ID, fingerprint, enc: b64u(enc), ...(await wrap(secret, await kemInfo(o.id, fingerprint, enc), fileKey)) };
  const s = utf8(JSON.stringify(statement));
  return write({ kind: "accountant", id: o.id, made_on: o.now.toISOString().slice(0, 10), ways: [way] }, fileKey, concat(u32(s.byteLength), s, o.pack));
}

async function statementFits(value: unknown, id: string, fingerprint: string, pack: Uint8Array, expectSender?: string): Promise<{ statement: SealedStatement; sender: string; pack: OpenedPack }> {
  const { statement, sender } = await checkStatement(value);
  // The sender before anything of theirs is read: a stranger's file is refused as a stranger's.
  if (expectSender !== undefined && (!/^[0-9a-f]{32}$/.test(expectSender) || !same(utf8(sender.slice(0, 32)), utf8(expectSender)))) throw new SealedOutError("wrong_sender", "this file was not signed by the company whose code you typed. Call the company on a number you know. Nothing was opened");
  if (statement.file_id !== id || statement.recipient !== fingerprint) throw new SealedOutError("bad_statement", "the sender signed another file, or for another accountant: nothing was opened");
  if (statement.pack_sha256 !== (await sha256Hex(pack))) throw new SealedOutError("bad_statement", "what is in the file is not what the sender signed: nothing was opened");
  const opened = await readPack(pack);
  if (opened.index.company.id !== statement.company_id || opened.index.company.name !== statement.company_name) throw new SealedOutError("bad_statement", "the company in the file is not named as in the sender's statement: another company, or its name changed after the export was made: nothing was opened");
  return { statement, sender, pack: opened };
}

/** The header of a file, checked for shape and for the exact size it says; nothing in it is trusted before it opens. */
export function readHeader(file: Uint8Array): { header: SealedHeader; framed: Uint8Array } {
  const at = MAGIC.byteLength + 4;
  if (file.byteLength < MAGIC.byteLength || !MAGIC.every((x, i) => file[i] === x)) throw new SealedOutError("not_sealed_export", "this is not a sealed Purser export");
  const len = file.byteLength >= at ? readU32(file, MAGIC.byteLength) : 0;
  if (len > MAX_HEADER) throw malformed();
  const cut = () => new SealedOutError("cut_or_longer", "the file is not complete, or something was added to it: nothing was opened");
  if (file.byteLength < at || file.byteLength < at + len) throw cut();
  const raw = file.subarray(at, at + len), r = Header.safeParse(json(raw));
  if (!r.success || !same(headerBytes(r.data), raw)) throw malformed();
  const h = r.data, ways = h.ways.map((w) => w.way).join("+");
  if (ways === "passkey-prf") throw new SealedOutError("prf_alone", "a file only a passkey opens is not one Purser makes: refused");
  if (h.kind === "own" ? ways !== "passphrase" && ways !== "passphrase+passkey-prf" : ways !== "accountant") throw malformed();
  if (h.needs !== undefined && h.needs !== needsOf(h.ways)) throw malformed();
  if (file.byteLength !== at + len + COMMIT + h.bytes + count(h.bytes) * TAG) throw cut();
  return { header: h, framed: file.subarray(0, at + len) };
}

async function contents(file: Uint8Array, header: SealedHeader, framed: Uint8Array, fileKey: Uint8Array): Promise<Bytes> {
  const { raw, commitment } = await contentKeys(fileKey, await sha256(framed));
  let at = framed.byteLength + COMMIT;
  if (!same(commitment, file.subarray(framed.byteLength, at))) throw changed();
  const key = await aesKey(raw, "decrypt"), n = count(header.bytes), out = new Uint8Array(header.bytes);
  for (let i = 0; i < n; i++) {
    const len = Math.min(SEGMENT, header.bytes - i * SEGMENT) + TAG;
    const p = await decrypt(key, segmentNonce(i, i === n - 1), new Uint8Array(0), file.subarray(at, at + len));
    if (!p) { out.fill(0); throw changed(); }
    out.set(p, i * SEGMENT);
    at += len;
  }
  return out;
}

const find = <W extends Way["way"]>(h: SealedHeader, way: W) => h.ways.find((w): w is Extract<Way, { way: W }> => w.way === way);

/** The company's own export opened, with the passphrase or with the passkey it was also sealed for. */
export async function openOwn(file: Uint8Array, secret: { passphrase: string } | { passkey: PasskeyAnswer }): Promise<OpenedPack> {
  const { header: h, framed } = readHeader(file);
  if (h.kind !== "own") throw new SealedOutError("not_this_kind", "this file was sealed for an accountant: it opens with the accountant's key file, not with a passphrase");
  let fileKey: Bytes | null;
  if ("passphrase" in secret) {
    const w = find(h, "passphrase")!, salt = fromB64u(w.salt, SALT);
    if (!salt) throw malformed();
    fileKey = await unwrap(await stretch(secret.passphrase, salt, w.iterations), wrapInfo(h.id, "own", "passphrase"), w);
  } else {
    const w = find(h, "passkey-prf");
    if (!w || w.credential_id !== secret.passkey.credentialId || secret.passkey.output.byteLength !== 32) throw new SealedOutError("wrong_secret", "this file was not sealed for that passkey: use the passphrase");
    fileKey = await unwrap(secret.passkey.output, wrapInfo(h.id, "own", "passkey-prf", w.credential_id), w);
  }
  if (!fileKey) throw new SealedOutError("wrong_secret", "that does not open this file: the passphrase or passkey is not the right one, or the file was changed. Nothing was opened");
  return readPack(await contents(file, h, framed, fileKey));
}

/**
 * A file for an accountant opened with the accountant's secret. `expectSender` is the company's code (32 hex digits, heard
 * by phone, ./bytes.ts heard): anyone can seal to a public key, so a file signed by any other key is refused.
 */
export async function openAsAccountant(file: Uint8Array, seed: Uint8Array, expectSender: string): Promise<OpenedPack & { statement: SealedStatement }> {
  const { header: h, framed } = readHeader(file);
  if (h.kind !== "accountant") throw new SealedOutError("not_this_kind", "this is a company's own export: it opens with its passphrase, not with an accountant's key");
  const w = find(h, "accountant")!, enc = fromB64u(w.enc, KEM_ENC);
  if (!enc) throw malformed();
  if ((await accountantFingerprint(kemPublic(seed))) !== w.fingerprint) throw new SealedOutError("wrong_recipient", "this file was sealed for another key than yours: nothing was opened");
  const fileKey = await unwrap(decapsulate(enc, seed), await kemInfo(h.id, w.fingerprint, enc), w);
  if (!fileKey) throw changed();
  const all = await contents(file, h, framed, fileKey);
  const n = all.byteLength >= 4 ? readU32(all, 0) : Infinity;
  if (n > 64 * 1024 || 4 + n > all.byteLength) throw new SealedOutError("bad_statement", "the file does not say who sent it: nothing was opened");
  const raw = all.subarray(4, 4 + n), fits = await statementFits(json(raw), h.id, w.fingerprint, all.subarray(4 + n), expectSender);
  if (!same(utf8(JSON.stringify(fits.statement)), raw)) throw new SealedOutError("bad_statement", "who sent the file is not written as Purser writes it: nothing was opened");
  return { ...fits.pack, statement: fits.statement };
}
