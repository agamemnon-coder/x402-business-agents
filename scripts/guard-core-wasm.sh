#!/usr/bin/env bash
# npm run guard-core:wasm: builds the verified guard core (verified/guard-core, through verified/guard-io) as
# WebAssembly and copies it to verified/guard-wasm/purser_guard_core.wasm, the file src/verified/guardCore.ts loads and
# pins by SHA-256 (GUARD_CORE_WASM_SHA256). After a rebuild, put the printed SHA-256 there and in
# .github/workflows/binary-artifacts.yml, which builds it again on GitHub's machine, and commit them together.
#
# The file must come out the same on every machine (X-PLAN-055), so nothing of the machine may reach it:
# - the toolchain is the one of verified/guard-wasm/rust-toolchain.toml, one codegen unit (Cargo.toml), the crates
#   exactly those of its Cargo.lock (--locked), and no wrapper, linker or flag of the person's own Cargo configuration;
# - cargo names a crate that lies outside the package it builds by its absolute path, and that name decides the order of
#   the functions. So the three crates are copied into one folder, the built one at its root, where names are relative;
# - what still would name a place (that folder, the crate registry, the Rust library's sources) is remapped;
# - symbol names are stripped (Cargo.toml).
# Usage: scripts/guard-core-wasm.sh [file to write instead of the committed one]
set -euo pipefail
from="$(cd "$(dirname "$0")/../verified" && pwd)"
out="${1:-$from/guard-wasm/purser_guard_core.wasm}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir "$work/build" "$work/target"
cp -R "$from/guard-core" "$from/guard-io" "$work/build/"
cp -R "$from/guard-wasm/src" "$from/guard-wasm/Cargo.lock" "$from/guard-wasm/rust-toolchain.toml" "$work/build/"
sed 's|path = "\.\./guard-io"|path = "guard-io"|' "$from/guard-wasm/Cargo.toml" > "$work/build/Cargo.toml"
cd "$work/build"
sysroot="$(rustc --print sysroot)"
commit="$(rustc -vV | sed -n 's/^commit-hash: //p')"
unset CARGO_ENCODED_RUSTFLAGS RUSTC_WRAPPER RUSTC_WORKSPACE_WRAPPER CARGO_BUILD_RUSTFLAGS
export RUSTC_WRAPPER="" CARGO_INCREMENTAL=0 CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_LINKER=rust-lld SOURCE_DATE_EPOCH=0
# verified/guard-wasm/Cargo.toml's own release profile, said again here because a personal Cargo configuration outranks it.
export CARGO_PROFILE_RELEASE_OPT_LEVEL=z CARGO_PROFILE_RELEASE_LTO=fat CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 \
  CARGO_PROFILE_RELEASE_STRIP=true CARGO_PROFILE_RELEASE_PANIC=abort CARGO_PROFILE_RELEASE_DEBUG=false
export RUSTFLAGS="--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=/cargo --remap-path-prefix=$sysroot/lib/rustlib/src/rust=/rustc/$commit --remap-path-prefix=$work/build=/purser-verified"
cargo build --locked -j2 --release --target wasm32-unknown-unknown --target-dir "$work/target"
cp "$work/target/wasm32-unknown-unknown/release/purser_guard_wasm.wasm" "$out"
sha256sum "$out"
