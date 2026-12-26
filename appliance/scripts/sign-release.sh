#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# The post-quantum signature over a built image's SHA256SUMS, on the owner's OFFLINE machine (appliance/KEYS.md,
# part 6). Copy mkosi.output/ there on a stick, run this, copy SHA256SUMS.slh-dsa.sig back beside SHA256SUMS.
#
#   appliance/scripts/sign-release.sh <output dir> <secret key file> [--hss <HSS secret> <HSS state> <HSS counter>]
#
# It refuses a secret key that is not the committed public key's (appliance/pins/appliance-release-key.pub), refuses an
# image whose manifest says DEV, dirty or placeholders, and verifies the signature it made before it reports success.
#
# The second post-quantum signature (4 Dec 2026): once an HSS/LMS key is pinned (appliance/pins/appliance-hss-key.pub),
# every release also needs SHA256SUMS.hss.sig, made here with --hss by scripts/lms-sign.ts (RFC 8554 HSS, SP 800-208):
# stateful, so its state and journal live on their own stick and its monotonic counter on another (appliance/KEYS.md,
# part 6). Beside the SLH-DSA signature, never instead of it: both must verify.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need jq sha256sum

# Absolute paths: the signing runs from the repository (cd below), and KEYS.md part 6 names the key file relative to the
# ceremony's working folder.
usage="usage: sign-release.sh <output dir> <secret key file> [--hss <HSS secret> <HSS state> <HSS counter>]"
out="$(abspath "${1:?$usage}")"
secret="$(abspath "${2:?$usage}")"
node="$(node_bin)"
hss_secret="" hss_state="" hss_counter=""
if [ "${3:-}" = "--hss" ]; then
    hss_secret="$(abspath "${4:?$usage}")" hss_state="$(abspath "${5:?$usage}")" hss_counter="$(abspath "${6:?$usage}")"
elif [ -n "${3:-}" ]; then
    die "$usage"
fi
hss_pub="$APPLIANCE_DIR/pins/appliance-hss-key.pub"
if [ -f "$hss_pub" ] && [ -z "$hss_secret" ]; then
    die "an HSS key is pinned ($hss_pub): this release needs both signatures; pass --hss <secret> <state> <counter>"
fi
[ -n "$hss_secret" ] && [ ! -f "$hss_pub" ] && die "--hss given but no HSS public key is pinned ($hss_pub)"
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
# P06-044: what is signed names the whole release: the image and its UKI by digest, its bill of materials and its keys
# and algorithms. A release that leaves one out is never signed.
base="$(basename "$manifest" .image.json)"
listed() { grep -Eq "^[0-9a-f]{64}  $(sed 's/[.]/[.]/g' <<<"$base")$1\$" "$out/SHA256SUMS" || die "SHA256SUMS does not list $2: a release is signed with all of it"; }
listed '[.]raw([.]zst)?' "the disk image ($base.raw)"
listed '[.]efi' "the UKI ($base.efi)"
listed '[.]cdx[.]json' "the bill of materials ($base.cdx.json)"
listed '[.]cbom[.]json' "the keys and algorithms ($base.cbom.json)"
jq -e --arg base "$base" '.bomFormat == "CycloneDX" and .metadata.component.version == $base and (.components | length) > 0' "$out/$base.cdx.json" >/dev/null ||
    die "$base.cdx.json is not the bill of materials of $base"

cd "$REPO_DIR"
"$node" scripts/appliance-pq-sign.ts sign "$out/SHA256SUMS" --expect-key "$pub" --secret-key-file "$secret" \
    >"$out/SHA256SUMS.slh-dsa.sig.part"
mv "$out/SHA256SUMS.slh-dsa.sig.part" "$out/SHA256SUMS.slh-dsa.sig"
"$node" scripts/appliance-pq-sign.ts verify "$out/SHA256SUMS" "$out/SHA256SUMS.slh-dsa.sig" --key "$pub"
note "signed: $out/SHA256SUMS.slh-dsa.sig"

if [ -n "$hss_secret" ]; then
    check_secret_file "$hss_secret"
    # Reserve, then sign: lms-sign refuses a missing state, a state older than its journal, or one restored from a backup.
    rm -f "$out/SHA256SUMS.hss.sig.part"
    npx --no-install tsx scripts/lms-sign.ts sign "$out/SHA256SUMS" --context appliance-image --secret "$hss_secret" \
        --expect-key "$hss_pub" --state "$hss_state" --counter "$hss_counter" --out "$out/SHA256SUMS.hss.sig.part"
    mv "$out/SHA256SUMS.hss.sig.part" "$out/SHA256SUMS.hss.sig"
    npx --no-install tsx scripts/lms-sign.ts verify "$out/SHA256SUMS" "$out/SHA256SUMS.hss.sig" --key "$hss_pub" --context appliance-image
    note "signed: $out/SHA256SUMS.hss.sig (stateful: the index it used is spent, whatever happens next)"
fi
