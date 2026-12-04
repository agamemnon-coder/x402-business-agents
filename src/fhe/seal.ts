// Microsoft SEAL (BFV) through node-seal (WebAssembly), shared by the client and the evaluator: the runtime, the one
// context of src/fhe/params.ts, slot encoding and memory. node-seal 7.0.0 bundles SEAL 4.1.2, which predates SEAL
// 4.4.0's "hardened untrusted deserialization" (SEAL CHANGES.md): so nothing a party receives reaches a SEAL load
// before its signature and digest verify (src/fhe/envelope.ts), and the evaluator never loads a secret key at all.

import SEAL from "node-seal";
import type { BatchEncoder, Ciphertext, MainModule, Plaintext, SEALContext } from "node-seal";
import { COEFF_BITS, PLAIN_BITS, PLAIN_MODULUS, POLY_DEGREE, VALUE_BITS } from "./params.js";

export type Seal = MainModule;
export interface FheContext {
  seal: Seal;
  context: SEALContext;
  encoder: BatchEncoder;
  /** N slots, in two rows of N/2; a rotation turns each row. */
  slots: number;
  /** The total bit size of the coefficient modulus (410). */
  logQ: number;
}

let runtime: Promise<FheContext> | null = null;

/** The WebAssembly module and the one BFV context, made once per process. Throws if SEAL does not accept the parameters. */
export function fheContext(): Promise<FheContext> {
  runtime ??= (async () => {
    const seal = await SEAL();
    const parms = new seal.EncryptionParameters(seal.SchemeType.bfv);
    parms.setPolyModulusDegree(POLY_DEGREE);
    parms.setCoeffModulus(seal.CoeffModulus.Create(POLY_DEGREE, Int32Array.from(COEFF_BITS)));
    parms.setPlainModulus(seal.PlainModulus.Batching(POLY_DEGREE, PLAIN_BITS));
    // tc128: SEAL refuses a modulus above the HE standard's classical bound (438 bits at N = 16384).
    const context = new seal.SEALContext(parms, true, seal.SecLevelType.tc128);
    if (!context.parametersSet()) throw new Error(`SEAL refused the FHE parameters (${context.toHuman().slice(0, 200)})`);
    const logQ = context.keyContextData().totalCoeffModulusBitCount();
    if (logQ !== COEFF_BITS.reduce((a, b) => a + b, 0)) throw new Error(`the coefficient modulus is ${logQ} bits, not ${COEFF_BITS.join("+")}`);
    if (parms.plainModulus().value() !== PLAIN_MODULUS) throw new Error(`the plaintext modulus is ${parms.plainModulus().value()}, not ${PLAIN_MODULUS}`);
    if (!context.firstContextData().qualifiers().usingBatching) throw new Error("the parameters do not allow batching");
    const encoder = new seal.BatchEncoder(context);
    parms.delete();
    return { seal, context, encoder, slots: encoder.slotCount(), logQ };
  })();
  return runtime;
}

/** The 64 bits of a value, least significant first. */
export function bitsOf(v: bigint): number[] {
  if (v < 0n || v >= 1n << BigInt(VALUE_BITS)) throw new Error(`a value is 0 to 2^${VALUE_BITS} - 1`);
  return Array.from({ length: VALUE_BITS }, (_, i) => Number((v >> BigInt(i)) & 1n));
}

/** A batched plaintext: `values` in slots 0, 1, ... (each reduced mod t), zero in every other slot. */
export function encodeSlots(f: FheContext, values: readonly (number | bigint)[]): Plaintext {
  if (values.length > f.slots) throw new Error("more values than slots");
  const a = new BigUint64Array(f.slots);
  values.forEach((v, i) => { a[i] = ((BigInt(v) % PLAIN_MODULUS) + PLAIN_MODULUS) % PLAIN_MODULUS; });
  const p = new f.seal.Plaintext();
  f.encoder.encode(a, p);
  return p;
}

/** Every slot of a decrypted plaintext. */
export function decodeSlots(f: FheContext, p: Plaintext): BigUint64Array {
  return f.encoder.decodeBigUint64(p) as BigUint64Array;
}

/** SEAL's objects live in the WebAssembly heap, which JavaScript's collector does not see: free them when done. */
export class Arena {
  private items: { delete(): void }[] = [];
  track<T extends { delete(): void }>(x: T): T {
    this.items.push(x);
    return x;
  }
  free(): void {
    for (const x of this.items.splice(0)) {
      try { x.delete(); } catch { /* already freed */ }
    }
  }
}

/** A ciphertext as bytes (zstd), and back. Loading is for bytes whose signature and digest already verified. */
export function saveCiphertext(f: FheContext, c: Ciphertext): Uint8Array {
  return new Uint8Array(c.saveToArray(f.seal.ComprModeType.zstd) as Uint8Array);
}
