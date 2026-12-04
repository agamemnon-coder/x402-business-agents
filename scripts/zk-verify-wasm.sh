#!/usr/bin/env bash
# Builds the zk guard's receipt verifier (verified/zk/verify-wasm, risc0-zkvm 3.1.0's verification) as WebAssembly and
# copies it to verified/zk/verify-wasm/purser_zk_verify.wasm, which src/verified/zkGuard.ts pins by SHA-256
# (ZK_VERIFY_WASM_SHA256). Toolchain pinned by its rust-toolchain.toml, crates by its Cargo.lock (--locked), paths
# remapped. After a rebuild, put the printed SHA-256 into src/verified/zkGuard.ts and commit both.
set -euo pipefail
cd "$(dirname "$0")/../verified/zk/verify-wasm"
root="$(cd ../.. && pwd)"
export RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=/cargo --remap-path-prefix=$root=/purser-verified"
cargo build --locked -j2 --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/purser_zk_verify_wasm.wasm purser_zk_verify.wasm
sha256sum purser_zk_verify.wasm
