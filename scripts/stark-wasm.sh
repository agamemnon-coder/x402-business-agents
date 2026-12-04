#!/usr/bin/env bash
# npm run stark:wasm: builds the STARK verifier (stark/, without the prover) as WebAssembly and copies it to
# stark/wasm/purser_stark_verify.wasm, the file src/proof/stark.ts loads and pins by SHA-256 (STARK_WASM_SHA256).
# The toolchain is pinned by stark/rust-toolchain.toml, the crates by stark/Cargo.lock (--locked); the paths are
# remapped so the file does not depend on where the repository or the cargo registry sits. After a rebuild, put the
# printed SHA-256 into src/proof/stark.ts and commit both.
set -euo pipefail
cd "$(dirname "$0")/../stark"
export RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=/cargo --remap-path-prefix=$PWD=/purser-stark"
cargo build --locked -j2 --profile wasm --target wasm32-unknown-unknown --no-default-features --lib
cp target/wasm32-unknown-unknown/wasm/purser_stark.wasm wasm/purser_stark_verify.wasm
sha256sum wasm/purser_stark_verify.wasm
