#!/usr/bin/env bash
# npm run pq-zoo:wasm: builds the five experimental post-quantum families (src/crypto/pqzoo/families.ts) as one
# WebAssembly module each, from liboqs at a pinned commit with a pinned wasi-sdk, and checks that each is byte for byte
# the committed src/crypto/pqzoo/<id>.wasm (docs/security/pq-families-research.md, "How the modules are built").
#   - liboqs 0.17.0-rc1 (open-quantum-safe/liboqs, MIT), tag 0.17.0-rc1 at commit 7a3ace82 (1 December 2026): the
#     first liboqs with the NIST round-3 MAYO and UOV sets, SQIsign and FAEST; Classic McEliece is off by default in it
#     and turned on here explicitly (OQS_ENABLE_KEM_CLASSIC_MCELIECE=ON).
#   - wasi-sdk 25.0 (clang 19.1.5, wasi-libc), its release tarball checked against its SHA-256.
#   - Portable C only (OQS_OPT_TARGET=generic, no OpenSSL, no assembly, no threads); one liboqs build with only the five
#     algorithms (OQS_MINIMAL_BUILD); each module links wasm/pq-zoo/zoo.c with -DZOO_ALG=<one of them> and
#     --gc-sections, so it carries that algorithm and nothing else. Paths are remapped so the output does not depend on
#     where the cache or the checkout is.
# The machine is shared: it refuses to start with less than 5 GB of disk or 4 GB of memory free, and builds with -j2.
# Usage: scripts/pq-zoo-wasm.sh           build and compare with the committed files (fails on any difference)
#        scripts/pq-zoo-wasm.sh --write   build and write the committed files (then update wasmSha256 in families.ts)
# Cache: PQ_ZOO_CACHE (default ~/.cache/purser-pq-zoo) keeps the toolchain, the liboqs checkout and the build.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$HERE/src/crypto/pqzoo"
GLUE="$HERE/wasm/pq-zoo/zoo.c"
CACHE="${PQ_ZOO_CACHE:-$HOME/.cache/purser-pq-zoo}"
JOBS="${PQ_ZOO_JOBS:-2}"
WRITE=0
[ "${1:-}" = "--write" ] && WRITE=1

LIBOQS_URL="https://github.com/open-quantum-safe/liboqs"
LIBOQS_TAG="0.17.0-rc1"
LIBOQS_COMMIT="7a3ace82dff5e2f70a70da49fa382eef4106c086"
WASI_URL="https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-25/wasi-sdk-25.0-x86_64-linux.tar.gz"
WASI_SHA256="52640dde13599bf127a95499e61d6d640256119456d1af8897ab6725bcf3d89c"

# id, ZOO_SIG or ZOO_KEM, liboqs algorithm, liboqs minimal-build name, stack bytes
MODULES=(
  "mayo-1-r3 ZOO_SIG mayo_1 SIG_mayo_1 8388608"
  "uov-is-pkc-skc-r3 ZOO_SIG uov_ov_Is_pkc_skc SIG_uov_ov_Is_pkc_skc 8388608"
  "sqisign-p324-3-r3 ZOO_SIG sqisign_p324_3 SIG_sqisign_p324_3 8388608"
  "faest-128s-r3 ZOO_SIG faest_128s SIG_faest_128s 8388608"
  "classic-mceliece-6688128f-iso ZOO_KEM classic_mceliece_6688128f KEM_classic_mceliece_6688128f 8388608"
)

free_gb() { df -BG --output=avail "$1" | tail -1 | tr -dc 0-9; }
mem_gb() { awk '/MemAvailable/ { printf "%d", $2 / 1048576 }' /proc/meminfo; }
mkdir -p "$CACHE"
[ "$(free_gb "$CACHE")" -ge 5 ] || { echo "pq-zoo:wasm: less than 5 GB free on $CACHE's disk: not building" >&2; exit 1; }
[ "$(mem_gb)" -ge 4 ] || { echo "pq-zoo:wasm: less than 4 GB of memory available: not building" >&2; exit 1; }
for t in cmake ninja git curl sha256sum; do command -v "$t" >/dev/null || { echo "pq-zoo:wasm: needs $t" >&2; exit 1; }; done

WASI="$CACHE/wasi-sdk-25.0-x86_64-linux"
if [ ! -x "$WASI/bin/clang" ]; then
  curl -fsSL -o "$CACHE/wasi-sdk.tar.gz" "$WASI_URL"
  echo "$WASI_SHA256  $CACHE/wasi-sdk.tar.gz" | sha256sum -c --quiet
  tar xzf "$CACHE/wasi-sdk.tar.gz" -C "$CACHE"
  rm "$CACHE/wasi-sdk.tar.gz"
fi

SRC="$CACHE/liboqs-$LIBOQS_TAG"
[ -d "$SRC/.git" ] || git clone -q --depth 1 --branch "$LIBOQS_TAG" "$LIBOQS_URL" "$SRC"
[ "$(git -C "$SRC" rev-parse HEAD)" = "$LIBOQS_COMMIT" ] || { echo "pq-zoo:wasm: $SRC is not liboqs $LIBOQS_COMMIT" >&2; exit 1; }
[ -z "$(git -C "$SRC" status --porcelain)" ] || { echo "pq-zoo:wasm: $SRC has local changes" >&2; exit 1; }

BUILD="$CACHE/build-wasm"
MINIMAL="$(printf '%s\n' "${MODULES[@]}" | awk '{ print $4 }' | paste -sd';')"
MAP="-ffile-prefix-map=$SRC=/liboqs -ffile-prefix-map=$BUILD=/build -ffile-prefix-map=$HERE=/purser"
cmake -S "$SRC" -B "$BUILD" -G Ninja -Wno-dev \
  -DCMAKE_TOOLCHAIN_FILE="$WASI/share/cmake/wasi-sdk.cmake" -DWASI_SDK_PREFIX="$WASI" \
  -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_FLAGS="-O2 $MAP" -DBUILD_SHARED_LIBS=OFF \
  -DOQS_BUILD_ONLY_LIB=ON -DOQS_PERMIT_UNSUPPORTED_ARCHITECTURE=ON -DOQS_USE_OPENSSL=OFF -DOQS_DIST_BUILD=OFF \
  -DOQS_OPT_TARGET=generic -DOQS_USE_PTHREADS=OFF -DOQS_ENABLE_KEM_CLASSIC_MCELIECE=ON \
  "-DOQS_MINIMAL_BUILD=$MINIMAL" >/dev/null
ninja -C "$BUILD" -j "$JOBS" >/dev/null

status=0
for m in "${MODULES[@]}"; do
  set -- $m
  built="$BUILD/$1.wasm"
  # shellcheck disable=SC2086
  "$WASI/bin/clang" --target=wasm32-wasip1 -O2 -mexec-model=reactor -D"$2" -DZOO_ALG="$3" -I "$BUILD/include" $MAP \
    "$GLUE" "$BUILD/lib/liboqs.a" "$BUILD/lib/liboqs-internal.a" -o "$built" \
    -Wl,--gc-sections -Wl,-z,stack-size="$5" -Wl,--strip-all
  sum="$(sha256sum "$built" | cut -d' ' -f1)"
  if [ "$WRITE" = 1 ]; then
    cp "$built" "$OUT/$1.wasm"
    echo "pq-zoo:wasm: wrote src/crypto/pqzoo/$1.wasm ($(wc -c < "$built") bytes, SHA-256 $sum)"
  elif [ "$sum" != "$(sha256sum "$OUT/$1.wasm" | cut -d' ' -f1)" ]; then
    echo "pq-zoo:wasm: $1: the build (SHA-256 $sum) is not the committed file" >&2
    status=1
  else
    echo "pq-zoo:wasm: $1.wasm is what liboqs $LIBOQS_TAG and wasi-sdk 25.0 build (SHA-256 $sum)"
  fi
done
exit "$status"
