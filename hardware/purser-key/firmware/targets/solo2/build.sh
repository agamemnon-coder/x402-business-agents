#!/usr/bin/env bash
# Builds the Purser Key firmware for a SoloKeys Solo 2 Hacker (or its EVK twin): clones solokeys/solo2 at the commit
# solo2.patch was made against into build/solo2, applies the patch, and builds the admin + Purser image.
#
#   ./build.sh            # build/solo2/runners/lpc55/app-purser-hacker.bin (PRINCE-encrypted storage, touch button)
#   ./build.sh evk        # build/solo2/runners/lpc55/app-purser-evk.bin (LPCXpresso55S69: no PRINCE, defmt logs)
#
# Needs: git, Rust 1.97.0 with the thumbv8m.main-none-eabi target and llvm-tools, arm-none-eabi-gcc (littlefs),
# flip-link and cargo-binutils (cargo install flip-link cargo-binutils --locked). Env: PURSER_RP_ID (default
# purser.localhost) and PURSER_ORIGIN (default https://purser.localhost) are compiled in. Test money only.
set -euo pipefail
cd "$(dirname "$0")"

SOLO2_URL=https://github.com/solokeys/solo2.git
SOLO2_REV=45311f0b6761187d409ea3e7ea34f896810eb156
TOOLCHAIN=${PURSER_TOOLCHAIN:-1.97.0}
what=${1:-hacker}
case "$what" in
  hacker) target=build-purser-hacker; bin=app-purser-hacker.bin ;;
  evk) target=build-purser-evk; bin=app-purser-evk.bin ;;
  *) echo "usage: $0 [hacker|evk]" >&2; exit 2 ;;
esac

if [ ! -d build/solo2/.git ]; then
  mkdir -p build
  git clone "$SOLO2_URL" build/solo2
fi
git -C build/solo2 fetch -q origin "$SOLO2_REV" 2>/dev/null || true
if git -C build/solo2 apply --reverse --check ../../solo2.patch 2>/dev/null; then
  echo "solo2.patch already applied"
else
  git -C build/solo2 checkout -q "$SOLO2_REV"
  git -C build/solo2 apply ../../solo2.patch
fi

rustup target add thumbv8m.main-none-eabi --toolchain "$TOOLCHAIN" >/dev/null
make -C build/solo2/runners/lpc55 PURSER_TOOLCHAIN="$TOOLCHAIN" "$target"
out=build/solo2/runners/lpc55/$bin
echo "$out: $(wc -c <"$out") bytes, sha256 $(sha256sum "$out" | cut -d' ' -f1)"
