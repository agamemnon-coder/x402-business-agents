# Runtimes, compilers and build flags (P18-002)

Which languages and toolchains Purser builds with, how long each is supported, and the hardening each build carries.
Written 10 December 2026 by Claude (an AI model) for the maintainer. `test/runtime-support.test.ts` fails when a pin
below drifts.

## Support policy

| Runtime | Pinned | Policy |
|---|---|---|
| Node.js | `.nvmrc` 22.23.5; `package.json` engines `^22.20.0 \|\| >=24.5.0`; CI exact (test/ci-workflows.test.ts) | An LTS line only. Move to the next LTS before the current one leaves maintenance; a security release within 7 days (Dependabot and the weekly run raise it). |
| TypeScript | the lockfile | strict mode (`tsconfig.json`); a major bump is its own pull request. |
| Rust | `rust-toolchain.toml` per crate: 1.97.0, except `mpctls` on 1.95.0 | a stable release, exact. Bump all crates together within one release cycle (six weeks) of a new stable; `mpctls` follows its upstream's MSRV and is the listed exception. |
| Cloudflare Workers | `compatibility_date` in each wrangler config | moved forward on purpose, with the tests, never left floating. |

A runtime past its end of life is not used; one within 90 days of it is an open item in the tracker.

## Build hardening

- **Rust money core** (`verified/guard-core`, `verified/guard-io`): `#![forbid(unsafe_code)]`; release builds
  `panic = "abort"` (a panic never unwinds into a half-written state). `verified/guard-wasm` has no unsafe code besides
  its three exported symbols. The guard compares amounts and times; it does no money arithmetic that could overflow. Money
  arithmetic elsewhere is integer cents in TypeScript, bounded and proven in Dafny (`formal/`).
- **WebAssembly builds** (`guard-wasm`, `zk/verify-wasm`, `stark`): `lto` and `codegen-units = 1` for reproducible,
  smaller output; the guard's wasm is held to its SHA-256.
- **Native builds on the appliance** (Rosenpass, Firecracker, `pq-key-host`): Fedora's toolchain defaults (PIE, RELRO,
  `_FORTIFY_SOURCE`, stack protector). Not checked by a test yet: P06-011 in the tracker.
- **TypeScript**: no `eval` or `new Function` in shipped code (code scan), ES modules, strict.

## Not yet

- No macOS CI job (P18-023).
- Native hardening flags are Fedora's defaults, not verified per binary (P06-011).
