<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# libcrux ML-DSA in WebAssembly: a second verifier beyond the laptop

**Cryspen's libcrux-ml-dsa, built for wasm32 with a pinned toolchain, as an independent ML-DSA verifier for Node and Cloudflare Workers, and exactly what that does and does not give.**

[Answer](#the-answer-feasible-for-verification) · [What is verified](#what-cryspen-verified-and-what-not) · [Build](#the-build-pinned-and-reproducible) · [Use](#using-it-node-and-workers) · [Tests](#tests) · [Not done](#what-is-not-done-here)

</div>

*4 December 2026. Test money only. Record: [`docs/evidence/formal-approval-model.json`](../evidence/formal-approval-model.json) (`libcrux`).*

## The answer: feasible, for verification

Purser verifies ML-DSA (FIPS 204) signatures, the post-quantum leg of a hybrid passkey approval, of a checkpoint, of a
money row's intent, with `@noble/post-quantum` (pure JavaScript). The question was whether a formally verified
implementation, Cryspen's [libcrux-ml-dsa](https://crates.io/crates/libcrux-ml-dsa), can run where Purser runs: Node,
and Purser Cloud's Cloudflare Workers.

- **There is no npm package of it.** The npm registry search for `libcrux` (4 December 2026) lists no package from
  Cryspen; the hits are third-party bundles of other libraries. None is used.
- **The crate builds for `wasm32-unknown-unknown`.** `libcrux-ml-dsa` 0.0.12 with its portable code (no SIMD on wasm32;
  its build script enables SIMD only on x86_64 and aarch64), Rust 1.97.0. The module Purser builds from it
  ([`wasm/libcrux-ml-dsa`](../../wasm/libcrux-ml-dsa)) exports verification only (`buf`, `buf_len`, `verify`, `memory`)
  and **imports nothing** from its host: no clock, no randomness, no I/O. 140,266 bytes.
- **It runs in Node 22** (measured here: Node v22.23.5) and agrees with `@noble/post-quantum` on every case the tests
  try (below).
- **Cloudflare Workers:** a Worker cannot compile WebAssembly from bytes at run time; it imports a `.wasm` file as a
  module (wrangler's default rule for `*.wasm` gives a `WebAssembly.Module`), which `libcruxFromModule` instantiates.
  A module with no imports needs nothing more. **Not run in workerd here**: workerd is not installed on this machine,
  so "runs in Workers" is by construction, not measured. The first deploy that imports it should add a check to the
  Worker's own tests.

So it is added as an implementation, [`src/crypto/libcrux/mlDsa.ts`](../../src/crypto/libcrux/mlDsa.ts), behind the
interface of the dual-verification wrapper, [`src/crypto/pqVerify.ts`](../../src/crypto/pqVerify.ts) (merged with
pq-assurance on 4 December 2026): for one parameter set, the `verify(sig, msg, publicKey, { context })` of its
`NobleMlDsa`, the shape `mlDsaVerifyDual` takes.

```ts
interface LibcruxMlDsa {
  readonly name: string;
  forLevel(level: 44 | 65 | 87): Pick<NobleMlDsa, "verify">; // NobleMlDsa and the levels: src/crypto/pqVerify.ts
}
```

The wrapper accepts a signature only when every implementation at hand accepts it (noble, and the platform's OpenSSL
or BoringSSL where it passes its self-test), and a disagreement is an integrity alarm. libcrux is not yet one of the
implementations the wrapper consults: nothing calls libcrux on the money path yet.

## What Cryspen verified, and what not

The crate's own words (README of 0.0.12): *"The portable and AVX2 code for field arithmetic, NTT polynomial arithmetic,
and serialization is formally verified using hax and F\*."*

- **Verified there:** the arithmetic modulo q, the number-theoretic transform, and the encoding and decoding of keys
  and signatures, in the portable code Purser compiles.
- **Not stated as verified:** the whole verification algorithm end to end (the hint use, the norm bounds, the challenge
  sampling, SHAKE through `libcrux-sha3`), nor the WebAssembly compiler. So this is *an independent implementation with
  verified parts*, not *a verified verifier*. Its value here is independence: a bug in `@noble/post-quantum` that
  accepts a forgery has to be in libcrux too, written by other people in another language, to get through a check that
  asks both.
- The Rust-to-WebAssembly step (rustc, LLVM) is trusted, as for any compiled code.

## The build, pinned and reproducible

| | |
|---|---|
| Crate | `libcrux-ml-dsa = "=0.0.12"`, features `mldsa44`, `mldsa65`, `mldsa87`, default features off |
| Tree | [`wasm/libcrux-ml-dsa/Cargo.lock`](../../wasm/libcrux-ml-dsa/Cargo.lock): every crate with its crates.io checksum; the build runs `--locked` |
| Toolchain | [`rust-toolchain.toml`](../../wasm/libcrux-ml-dsa/rust-toolchain.toml): Rust 1.97.0, target `wasm32-unknown-unknown` |
| Profile | `opt-level = "s"`, LTO, one codegen unit, `panic = "abort"`, stripped |
| Paths | remapped (`--remap-path-prefix`): the build does not depend on where the registry or the checkout is |
| Output | [`src/crypto/libcrux/libcrux_ml_dsa.wasm`](../../src/crypto/libcrux/libcrux_ml_dsa.wasm), SHA-256 in the record |
| Check | `npm run libcrux:wasm` rebuilds in a fresh target directory and fails unless the result is byte for byte the committed file; two fresh builds on 4 December gave the same SHA-256 |

The binary is committed so that Node tests and a Worker bundle need no Rust; the check makes the committed bytes
answer to the pinned source.

## Using it: Node and Workers

```ts
// Node
import { loadLibcruxNode } from "./src/crypto/libcrux/mlDsa.js";
const lc = await loadLibcruxNode();
lc.verify(65, signature, message, publicKey);            // true only when it verifies

// A Cloudflare Worker (wrangler bundles the .wasm as a module)
import mod from "../../src/crypto/libcrux/libcrux_ml_dsa.wasm";
import { libcruxFromModule } from "../../src/crypto/libcrux/mlDsa.js";
const lc = libcruxFromModule(mod);
```

Inputs go into one 64 KiB buffer in the module's memory (public key, message, context, signature, back to back) and
the buffer is zeroed after each call. A wrong length, a context over 255 bytes, an unknown level or inputs that do not
fit return `false`: fail closed. Pure ML-DSA only (never HashML-DSA), as Purser signs.

## Tests

[`test/libcrux-wasm.test.ts`](../../test/libcrux-wasm.test.ts): the module imports nothing and exports four names; its
SHA-256 is the record's; for ML-DSA-44, -65 and -87, three fresh key pairs each, libcrux and `@noble/post-quantum` give
the same answer on genuine signatures with and without a context, a signature checked under the wrong context, 216
single-bit flips per level across signature, message and key, and wrong lengths; a level's signature never verifies as
another level's.

## What is not done here

- No call on the money path: the dual-verification wrapper is on another branch (above).
- Not run inside workerd (not installed here).
- No timing measurement for production use; verification takes no secret, so constant time is not a requirement.
- The Wycheproof and ACVP vectors that branch `pq-assurance` adds should be run against libcrux too when both land.

## CI job to add (not added from here)

A job `libcrux-wasm` with `dtolnay/rust-toolchain` pinned to 1.97.0 and the `wasm32-unknown-unknown` target, running
`npm run libcrux:wasm` on changes under `wasm/` or `src/crypto/libcrux/`. Workflows are not edited from this branch.
