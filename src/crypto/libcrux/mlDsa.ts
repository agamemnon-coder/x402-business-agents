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
// The interface is src/crypto/pqVerify.ts's (pq-assurance, integrated 4 Dec 2026): for one parameter set, the
// verify of its NobleMlDsa, the shape mlDsaVerifyDual takes, so the same wrapper can hold libcrux beside noble and the
// platform's own ML-DSA. There is no second interface here: the levels and their sizes are pqVerify.ts's too.

import { ML_DSA_LEVELS, type MlDsaLevel, type NobleMlDsa } from "../pqVerify.js";
export type { MlDsaLevel };

/** libcrux's verifier: its name, and for one parameter set the verify of pqVerify.ts's NobleMlDsa (pure ML-DSA, never HashML-DSA). */
export interface LibcruxMlDsa {
  readonly name: string;
  /** True only when the signature verifies; false for anything else (a wrong level or length, a context over 255 bytes). */
  forLevel(level: MlDsaLevel): Pick<NobleMlDsa, "verify">;
}

export const LIBCRUX_NAME = "libcrux-ml-dsa 0.0.12 (Cryspen, portable, wasm32)";

interface Exports { memory: WebAssembly.Memory; buf(): number; buf_len(): number; verify(level: number, pk: number, msg: number, ctx: number, sig: number): number }

/** The verifier of an instantiated libcrux module (no imports). */
export function libcruxFromModule(mod: WebAssembly.Module): LibcruxMlDsa {
  const x = new WebAssembly.Instance(mod, {}).exports as unknown as Exports;
  for (const f of ["buf", "buf_len", "verify"] as const) if (typeof x[f] !== "function") throw new Error(`libcrux wasm: no export ${f}`);
  const cap = x.buf_len();
  const verify = (level: MlDsaLevel, signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array, context: Uint8Array = new Uint8Array(0)): boolean => {
      const n = publicKey.length + message.length + context.length + signature.length;
      if (!Object.hasOwn(ML_DSA_LEVELS, level) || n > cap || context.length > 255) return false;
      const at = x.buf();
      const mem = new Uint8Array(x.memory.buffer, at, n);
      mem.set(publicKey, 0);
      mem.set(message, publicKey.length);
      mem.set(context, publicKey.length + message.length);
      mem.set(signature, publicKey.length + message.length + context.length);
      const r = x.verify(level, publicKey.length, message.length, context.length, signature.length);
      mem.fill(0); // nothing secret, but nothing of one call is left for the next
      return r === 1;
  };
  return { name: LIBCRUX_NAME, forLevel: (level) => ({ verify: (sig, msg, publicKey, opts) => verify(level, sig, msg, publicKey, opts?.context) }) };
}

let node: LibcruxMlDsa | null = null;

/** In Node: the module next to this file, compiled once. */
export async function loadLibcruxNode(): Promise<LibcruxMlDsa> {
  if (node) return node;
  const { readFileSync } = await import("node:fs");
  const bytes = readFileSync(new URL("./libcrux_ml_dsa.wasm", import.meta.url));
  node = libcruxFromModule(new WebAssembly.Module(bytes));
  return node;
}
