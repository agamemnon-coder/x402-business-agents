// A second, independent ML-DSA (FIPS 204) verifier: Cryspen's libcrux-ml-dsa 0.0.12, portable Rust code, compiled to
// WebAssembly (wasm/libcrux-ml-dsa, built by npm run libcrux:wasm with a pinned toolchain; the committed
// libcrux_ml_dsa.wasm is checked byte for byte against that build). Formally verified, in the crate's words: its
// field arithmetic, NTT polynomial arithmetic and serialization (hax and F*); not the whole verification algorithm.
// Verification only: the module holds no key, signs nothing, takes no randomness and imports nothing from its host.
// docs/security/libcrux-wasm.md says what this does and does not give.
//
// Where it runs:
//   Node     loadLibcruxNode(): reads libcrux_ml_dsa.wasm next to this file and instantiates it (synchronously).
//   Workers  a Worker cannot compile WebAssembly from bytes at run time; it imports the .wasm file as a module
//            (wrangler's default rule for *.wasm gives a WebAssembly.Module) and hands it to libcruxFromModule.
//
// The interface (MlDsaVerifier) is what a dual-verification wrapper takes as an implementation: branch pq-assurance
// builds src/crypto/pqVerify.ts, where a signature counts only when every implementation at hand accepts it, and a
// disagreement is an integrity alarm. noble-shaped (nobleShaped) adapts it to that wrapper's NobleMlDsa.verify.

export type MlDsaLevel = 44 | 65 | 87;

/** FIPS 204 Table 2 sizes (bytes). */
export const ML_DSA_SIZES: Readonly<Record<MlDsaLevel, { publicKey: number; signature: number }>> = {
  44: { publicKey: 1312, signature: 2420 },
  65: { publicKey: 1952, signature: 3309 },
  87: { publicKey: 2592, signature: 4627 },
};

/** One ML-DSA verifier: pure ML-DSA (never HashML-DSA), with a FIPS 204 context string (empty by default). */
export interface MlDsaVerifier {
  readonly name: string;
  /** True only when the signature verifies; false for anything else (a wrong length, a context over 255 bytes). */
  verify(level: MlDsaLevel, signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array, context?: Uint8Array): boolean;
}

export const LIBCRUX_NAME = "libcrux-ml-dsa 0.0.12 (Cryspen, portable, wasm32)";

interface Exports { memory: WebAssembly.Memory; buf(): number; buf_len(): number; verify(level: number, pk: number, msg: number, ctx: number, sig: number): number }

/** The verifier of an instantiated libcrux module (no imports). */
export function libcruxFromModule(mod: WebAssembly.Module): MlDsaVerifier {
  const x = new WebAssembly.Instance(mod, {}).exports as unknown as Exports;
  for (const f of ["buf", "buf_len", "verify"] as const) if (typeof x[f] !== "function") throw new Error(`libcrux wasm: no export ${f}`);
  const cap = x.buf_len();
  return {
    name: LIBCRUX_NAME,
    verify(level, signature, message, publicKey, context = new Uint8Array(0)) {
      const n = publicKey.length + message.length + context.length + signature.length;
      if (!(level in ML_DSA_SIZES) || n > cap || context.length > 255) return false;
      const at = x.buf();
      const mem = new Uint8Array(x.memory.buffer, at, n);
      mem.set(publicKey, 0);
      mem.set(message, publicKey.length);
      mem.set(context, publicKey.length + message.length);
      mem.set(signature, publicKey.length + message.length + context.length);
      const r = x.verify(level, publicKey.length, message.length, context.length, signature.length);
      mem.fill(0); // nothing secret, but nothing of one call is left for the next
      return r === 1;
    },
  };
}

let node: MlDsaVerifier | null = null;

/** In Node: the module next to this file, compiled once. */
export async function loadLibcruxNode(): Promise<MlDsaVerifier> {
  if (node) return node;
  const { readFileSync } = await import("node:fs");
  const bytes = readFileSync(new URL("./libcrux_ml_dsa.wasm", import.meta.url));
  node = libcruxFromModule(new WebAssembly.Module(bytes));
  return node;
}

/** The verifier for one level in the shape of @noble/post-quantum's verify (signature, message, public key, opts). */
export function nobleShaped(v: MlDsaVerifier, level: MlDsaLevel): { verify(sig: Uint8Array, msg: Uint8Array, publicKey: Uint8Array, opts?: { context?: Uint8Array }): boolean } {
  return { verify: (sig, msg, publicKey, opts) => v.verify(level, sig, msg, publicKey, opts?.context) };
}
