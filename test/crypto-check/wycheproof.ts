// What the tests in this folder share: the committed C2SP Wycheproof files (./vectors/, provenance.json says where each
// came from), and how one of their ECDSA cases is put to a verifier that fixes its own message.
//
// A passkey verifier never takes a message: it computes authenticatorData || SHA-256(clientDataJSON) itself, so a
// published (key, message, signature) cannot be handed to it as it is. ECDSA lets the KEY be moved instead: (r, s)
// verifies for a digest z under Q exactly when x(s^-1 (zG + rQ)) = r. For another digest z', the key
//     Q' = Q + r^-1 (z - z') G
// gives s^-1 (z'G + rQ') = s^-1 (zG + rQ), the same point: Wycheproof's signature bytes, unchanged, have the same
// verdict under Q' for z' as under Q for z. So every published encoding and every edge case of r and s reaches the
// product's own function, through its own parsing, with the answer known in advance.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { p256 } from "@noble/curves/nist.js";

export const VECTORS = resolve(import.meta.dirname, "vectors");
export const read = <T>(file: string): T => JSON.parse(readFileSync(resolve(VECTORS, file), "utf8")) as T;
/** Bytes from hex, in memory of their own (WebCrypto refuses a view of a shared buffer in its types). */
export const hex = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(Buffer.from(s, "hex"));
export const b64u = (b: Uint8Array): string => Buffer.from(b).toString("base64url");
export const sha256 = (b: Uint8Array | string): Buffer => createHash("sha256").update(b).digest();

export type Verdict = "valid" | "invalid" | "acceptable";
export interface Case { tcId: number; comment: string; flags: string[]; result: Verdict }
export interface VectorFile<G> { numberOfTests: number; testGroups: G[] }
export interface EcdsaCase extends Case { msg: string; sig: string }
export interface EcdsaGroup { publicKey: { uncompressed: string }; publicKeyDer: string; tests: EcdsaCase[] }

const N = p256.Point.Fn.ORDER;
const mod = (v: bigint): bigint => ((v % N) + N) % N;
const big = (b: Uint8Array): bigint => (b.length ? BigInt(`0x${Buffer.from(b).toString("hex")}`) : 0n);
const inverse = (v: bigint): bigint => p256.Point.Fn.inv(v);

/** The uncompressed key under which (r, s) has, for `to`, the verdict it has for `from` under `pub` (see above). */
export function movedKey(pub: Uint8Array, r: bigint, from: Uint8Array, to: Uint8Array): Uint8Array<ArrayBuffer> {
  const shift = mod(r) === 0n ? 0n : mod(inverse(mod(r)) * (big(sha256(from)) - big(sha256(to))));
  if (shift === 0n) return Uint8Array.from(pub);
  return Uint8Array.from(p256.Point.fromHex(pub).add(p256.Point.BASE.multiply(shift)).toBytes(false));
}

/** r as a tolerant reader finds it in a DER-like signature: the bytes after the first INTEGER tag. 0 if there is none. */
function readR(sig: Uint8Array): bigint {
  let i = sig[1] === 0x81 ? 3 : sig[1] === 0x82 ? 4 : 2;
  if (sig[i] !== 0x02) return 0n;
  const len = sig[i + 1] ?? 0;
  i += 2;
  return big(sig.subarray(i, i + len));
}

/** The r values a case is tried with: the one read from it and, for a case that alters a good signature, that one's. */
export function rCandidates(g: EcdsaGroup, t: EcdsaCase, form: "der" | "raw"): bigint[] {
  const r = (c: EcdsaCase) => (form === "raw" ? big(hex(c.sig).subarray(0, 32)) : readR(hex(c.sig)));
  const good = g.tests.find((c) => c.result === "valid" && c.msg === t.msg);
  return [...new Set([r(t), ...(good ? [r(good)] : [])].map(mod))];
}

/** The canonical DER of r || s (64 bytes): INTEGERs positive and minimal. */
export function derOf(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const int = (v: Uint8Array): number[] => {
    let i = 0;
    while (i < v.length - 1 && v[i] === 0) i++;
    const b = [...v.subarray(i)];
    if (b[0]! & 0x80) b.unshift(0);
    return [0x02, b.length, ...b];
  };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))];
  return Uint8Array.from([0x30, body.length, ...body]);
}

/** A COSE EC2 key for ES256 {1: 2, 3: -7, -1: 1, -2: x, -3: y}, from the uncompressed point. */
export const coseOf = (point: Uint8Array): Uint8Array<ArrayBuffer> =>
  Uint8Array.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20, ...point.subarray(1, 33), 0x22, 0x58, 0x20, ...point.subarray(33)]);
/** SubjectPublicKeyInfo (RFC 5480) of an uncompressed P-256 point. */
export const spkiOf = (point: Uint8Array): Uint8Array<ArrayBuffer> => Uint8Array.from([...hex("3059301306072a8648ce3d020106082a8648ce3d030107034200"), ...point]);
