#!/usr/bin/env bash
# npm run mpc-tls:wasm: builds the MPC-TLS presentation verifier (mpctls/verify, TLSNotary v0.1.0-beta.1) as
# WebAssembly and copies it to mpctls/wasm/purser_mpctls_verify.wasm, the file src/proof/mpcTls.ts loads and pins by
# SHA-256 (MPC_TLS_WASM_SHA256). The toolchain is pinned by mpctls/rust-toolchain.toml, the crates by mpctls/Cargo.lock
# (--locked, which starts from TLSNotary's own lock at that release). After a rebuild, put the printed SHA-256 into
# src/proof/mpcTls.ts and commit both. Needs clang with the WebAssembly target (ring's C code). Verifying needs no
# randomness: getrandom 0.4 is built with its "unsupported" backend and 0.2 with a source that always fails
# (mpctls/verify/src/wasm.rs), so no JavaScript import is needed.
set -euo pipefail
cd "$(dirname "$0")/../../mpctls"
export RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=/cargo --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/git/checkouts=/cargo-git --remap-path-prefix=$PWD=/purser-mpctls --cfg getrandom_backend=\"unsupported\""
cargo build --locked -j2 --profile wasm --target wasm32-unknown-unknown -p purser-mpctls-verify --lib
cp "${CARGO_TARGET_DIR:-target}"/wasm32-unknown-unknown/wasm/purser_mpctls_verify.wasm wasm/purser_mpctls_verify.wasm
sha256sum wasm/purser_mpctls_verify.wasm
