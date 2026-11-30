#!/usr/bin/env bash
# Fetches axe-core's browser build (axe.min.js) from the npm registry, pinned by version and by the tarball's SHA-512
# (the registry's own `dist.integrity` for that version, written here), for scripts/a11y-axe.ts. axe-core is not a
# dependency of this repository (its manifests are not touched for one CI check); this is the whole of how it arrives.
#
#   scripts/a11y-axe-fetch.sh <out dir>     writes <out dir>/axe.min.js and prints its path
set -euo pipefail

AXE_VERSION="4.14.1"
# npm view axe-core@4.14.1 dist.integrity (30 Nov 2026)
AXE_INTEGRITY="sha512-FHfa+lmNjQZfJz1q8wKqIDwC6DExcHt/pkjNQb09a3NPjCKg2rhu5qb2S4r76ASyFNNtuFooJpZe37OgudVGtQ=="

out="${1:?usage: scripts/a11y-axe-fetch.sh <out dir>}"
mkdir -p "$out"
tgz="$out/axe-core-$AXE_VERSION.tgz"
curl -fsSL --retry 3 -o "$tgz" "https://registry.npmjs.org/axe-core/-/axe-core-$AXE_VERSION.tgz"
got="sha512-$(openssl dgst -sha512 -binary "$tgz" | base64 -w0)"
if [ "$got" != "$AXE_INTEGRITY" ]; then echo "axe-core $AXE_VERSION: integrity mismatch ($got)" >&2; exit 1; fi
tar -xzf "$tgz" -C "$out" package/axe.min.js
mv "$out/package/axe.min.js" "$out/axe.min.js"
rmdir "$out/package"
rm -f "$tgz"
echo "$out/axe.min.js"
