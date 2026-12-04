#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# The post-quantum signature over a built image's SHA256SUMS, on the owner's OFFLINE machine (appliance/KEYS.md,
# part 6). Copy mkosi.output/ there on a stick, run this, copy SHA256SUMS.slh-dsa.sig back beside SHA256SUMS.
#
#   appliance/scripts/sign-release.sh <output dir> <secret key file>
#
# It refuses a secret key that is not the committed public key's (appliance/pins/appliance-release-key.pub), refuses an
# image whose manifest says DEV, dirty or placeholders, and verifies the signature it made before it reports success.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need jq sha256sum

# Absolute paths: the signing runs from the repository (cd below), and KEYS.md part 6 names the key file relative to the
# ceremony's working folder.
out="$(abspath "${1:?usage: sign-release.sh <output dir> <secret key file>}")"
secret="$(abspath "${2:?usage: sign-release.sh <output dir> <secret key file>}")"
node="$(node_bin)"
pub="$APPLIANCE_DIR/pins/appliance-release-key.pub"
[ -f "$pub" ] || die "no committed release public key ($pub)"
check_secret_file "$secret"
[ -f "$out/SHA256SUMS" ] || die "$out/SHA256SUMS is missing"

# What is about to be signed must be a release image.
manifest="$(find "$out" -maxdepth 1 -name 'purser-appliance_*.image.json' | head -1)"
[ -n "$manifest" ] || die "no image manifest in $out"
jq -e '(.placeholders | not) and (.source_commit | test("-(dirty|DEV)") | not)' "$manifest" >/dev/null ||
    die "$(basename "$manifest") is a DEV, dirty or placeholder build: never signed as a release"
grep -qx "[0-9a-f]\{64\}  $(basename "$manifest")" "$out/SHA256SUMS" || die "$(basename "$manifest") is not listed in SHA256SUMS"
(cd "$out" && sha256sum --strict --check --quiet SHA256SUMS) || die "a file in $out does not match SHA256SUMS"

cd "$REPO_DIR"
"$node" scripts/appliance-pq-sign.ts sign "$out/SHA256SUMS" --expect-key "$pub" --secret-key-file "$secret" \
    >"$out/SHA256SUMS.slh-dsa.sig.part"
mv "$out/SHA256SUMS.slh-dsa.sig.part" "$out/SHA256SUMS.slh-dsa.sig"
"$node" scripts/appliance-pq-sign.ts verify "$out/SHA256SUMS" "$out/SHA256SUMS.slh-dsa.sig" --key "$pub"
note "signed: $out/SHA256SUMS.slh-dsa.sig"
