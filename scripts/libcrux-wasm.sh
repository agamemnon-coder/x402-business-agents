#!/usr/bin/env bash
# npm run libcrux:wasm: builds Cryspen's libcrux-ml-dsa (verification only, wasm/libcrux-ml-dsa) for wasm32 and checks
# that the result is byte for byte the committed src/crypto/libcrux/libcrux_ml_dsa.wasm (docs/security/libcrux-wasm.md).
#   - The toolchain is pinned (wasm/libcrux-ml-dsa/rust-toolchain.toml: Rust 1.97.0, target wasm32-unknown-unknown),
#     the crate tree by Cargo.lock (--locked: crates.io checksums), the crate itself exactly (=0.0.12).
#   - Paths are remapped so the build does not depend on where the registry or the checkout is.
# Usage: scripts/libcrux-wasm.sh           build and compare with the committed file (fails on any difference)
#        scripts/libcrux-wasm.sh --write   build and write the committed file (after changing the crate or its pin)
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
CRATE="$HERE/wasm/libcrux-ml-dsa"
OUT="$HERE/src/crypto/libcrux/libcrux_ml_dsa.wasm"
TARGET_DIR="${LIBCRUX_TARGET_DIR:-$(mktemp -d)}"
REGISTRY="${CARGO_HOME:-$HOME/.cargo}/registry/src"

command -v cargo >/dev/null || { echo "libcrux:wasm: needs rustup and cargo (the toolchain in rust-toolchain.toml is installed on first use)" >&2; exit 1; }
cd "$CRATE"
# rustc applies the last matching remap, so the most specific prefixes come last.
RUSTFLAGS="--remap-path-prefix=$HOME=/home --remap-path-prefix=$CRATE=/crate --remap-path-prefix=$REGISTRY=/registry" \
  CARGO_TARGET_DIR="$TARGET_DIR" cargo build --release --locked --target wasm32-unknown-unknown -j "${CARGO_JOBS:-2}"
BUILT="$TARGET_DIR/wasm32-unknown-unknown/release/purser_libcrux_ml_dsa.wasm"
sum="$(sha256sum "$BUILT" | cut -d' ' -f1)"
if [ "${1:-}" = "--write" ]; then
  cp "$BUILT" "$OUT"
  echo "libcrux:wasm: wrote src/crypto/libcrux/libcrux_ml_dsa.wasm ($(wc -c < "$OUT") bytes, SHA-256 $sum)"
else
  want="$(sha256sum "$OUT" | cut -d' ' -f1)"
  if [ "$sum" != "$want" ]; then
    echo "libcrux:wasm: the build (SHA-256 $sum) is not the committed file ($want)" >&2
    exit 1
  fi
  echo "libcrux:wasm: the committed wasm is what the pinned toolchain builds from the pinned crate (SHA-256 $sum)"
fi
