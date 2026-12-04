// libcrux-ml-dsa in WebAssembly (src/crypto/libcrux/mlDsa.ts, docs/security/libcrux-wasm.md) as a second ML-DSA
// verifier beside @noble/post-quantum. Breaks if the committed module imports anything from its host, or exports more
// than verification; if it accepts a signature noble refuses or refuses one noble accepts (genuine signatures of all
// three levels, with and without a context, every single-bit flip in a sample of positions of the signature, message
// and key, a signature under another context, wrong lengths); or if the file differs from what the build script
// records.
import { createHash, randomBytes as nodeRandom } from "node:crypto";
import { readFileSync } from "node:fs";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { describe, expect, it } from "vitest";
import { LIBCRUX_NAME, loadLibcruxNode, type MlDsaLevel } from "../src/crypto/libcrux/mlDsa.js";

/** Plain Uint8Arrays (a Buffer's slice is a view, not a copy). */
const randomBytes = (n: number) => Uint8Array.from(nodeRandom(n));
const WASM = new URL("../src/crypto/libcrux/libcrux_ml_dsa.wasm", import.meta.url);
const LIBS = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 } as const;

describe("libcrux-ml-dsa (wasm32) as a second ML-DSA verifier", () => {
  it("is verification only: no imports, four exports", () => {
    const mod = new WebAssembly.Module(readFileSync(WASM));
    expect(WebAssembly.Module.imports(mod)).toEqual([]);
    expect(WebAssembly.Module.exports(mod).map((e) => e.name).sort()).toEqual(["buf", "buf_len", "memory", "verify"]);
  });

  it("the committed module is the one the record names", () => {
    const sum = createHash("sha256").update(readFileSync(WASM)).digest("hex");
    const record = JSON.parse(readFileSync(new URL("../docs/evidence/formal-approval-model.json", import.meta.url), "utf8")) as { libcrux: { wasm_sha256: string } };
    expect(sum).toBe(record.libcrux.wasm_sha256);
  });

  for (const level of [44, 65, 87] as MlDsaLevel[]) {
    it(`ML-DSA-${level}: agrees with @noble/post-quantum on genuine, altered and malformed signatures`, async () => {
      const lc = await loadLibcruxNode();
      expect(lc.name).toBe(LIBCRUX_NAME);
      const noble = LIBS[level];
      const both = (sig: Uint8Array, msg: Uint8Array, pk: Uint8Array, context?: Uint8Array) => {
        const a = lc.forLevel(level).verify(sig, msg, pk, context ? { context } : undefined);
        const b = noble.verify(sig, msg, pk, context ? { context } : undefined);
        expect(a).toBe(b);
        return a;
      };
      let checked = 0;
      for (let round = 0; round < 3; round++) {
        const { publicKey, secretKey } = noble.keygen(randomBytes(32));
        const msg = randomBytes(1 + round * 50);
        const ctx = new TextEncoder().encode(`purser/approve/v1#${round}`);
        const sig = noble.sign(msg, secretKey);
        const sigCtx = noble.sign(msg, secretKey, { context: ctx });
        expect(both(sig, msg, publicKey)).toBe(true);
        expect(both(sigCtx, msg, publicKey, ctx)).toBe(true);
        expect(both(sigCtx, msg, publicKey)).toBe(false); // the context is part of what is signed
        expect(both(sig, msg, publicKey, ctx)).toBe(false);
        for (let i = 0; i < 24; i++) {
          const flip = (x: Uint8Array) => { const y = Uint8Array.from(x); const at = (i * 7919 + round * 131) % y.length; y[at]! ^= 1 << (i % 8); return y; };
          expect(both(flip(sig), msg, publicKey)).toBe(false);
          expect(both(sig, flip(msg), publicKey)).toBe(false);
          expect(both(sig, msg, flip(publicKey))).toBe(false);
          checked += 3;
        }
        expect(lc.forLevel(level).verify(sig.slice(1), msg, publicKey)).toBe(false);
        expect(lc.forLevel(level).verify(sig, msg, publicKey.slice(1))).toBe(false);
        expect(lc.forLevel(level).verify(sig, msg, publicKey, { context: new Uint8Array(256) })).toBe(false);
        expect(lc.forLevel(level).verify(sigCtx, msg, publicKey, { context: ctx })).toBe(true);
      }
      expect(checked).toBe(216);
    }, 60_000);
  }

  it("a level's signature never verifies as another level's", async () => {
    const lc = await loadLibcruxNode();
    const { publicKey, secretKey } = ml_dsa65.keygen(randomBytes(32));
    const msg = randomBytes(32);
    const sig = ml_dsa65.sign(msg, secretKey);
    expect(lc.forLevel(65).verify(sig, msg, publicKey)).toBe(true);
    expect(lc.forLevel(44).verify(sig, msg, publicKey)).toBe(false);
    expect(lc.forLevel(87).verify(sig, msg, publicKey)).toBe(false);
    expect(lc.forLevel(99 as MlDsaLevel).verify(sig, msg, publicKey)).toBe(false);
  });
});
