#!/usr/bin/env bash
# npm run guard-core:wasm: builds the verified guard core (verified/guard-core, through verified/guard-io) as
# WebAssembly and copies it to verified/guard-wasm/purser_guard_core.wasm, the file src/verified/guardCore.ts loads and
# pins by SHA-256 (GUARD_CORE_WASM_SHA256). Toolchain pinned by verified/guard-wasm/rust-toolchain.toml, crates by its
# Cargo.lock (--locked); paths remapped so the file does not depend on where the repository or the registry sits.
# After a rebuild, put the printed SHA-256 into src/verified/guardCore.ts and commit both.
set -euo pipefail
cd "$(dirname "$0")/../verified/guard-wasm"
root="$(cd .. && pwd)"
export RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=/cargo --remap-path-prefix=$root=/purser-verified"
cargo build --locked -j2 --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/purser_guard_wasm.wasm purser_guard_core.wasm
sha256sum purser_guard_core.wasm
