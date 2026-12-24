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
usage="usage: sign-release.sh <output dir> <secret key file> [--hss <HSS secret> <HSS state> <HSS counter>] [--timestamp <timestamp secret> <version>]"
out="$(abspath "${1:?$usage}")"
secret="$(abspath "${2:?$usage}")"
node="$(node_bin)"
hss_secret="" hss_state="" hss_counter="" ts_secret="" ts_version=""
shift 2
while [ $# -gt 0 ]; do
    case "$1" in
    --hss)
        hss_secret="$(abspath "${2:?$usage}")" hss_state="$(abspath "${3:?$usage}")" hss_counter="$(abspath "${4:?$usage}")"
        shift 4
        ;;
    --timestamp)
        ts_secret="$(abspath "${2:?$usage}")" ts_version="${3:?$usage}"
        shift 3
        [[ "$ts_version" =~ ^[1-9][0-9]*$ ]] || die "the timestamp version is a whole number that only rises"
        ;;
    *) die "$usage" ;;
    esac
done
ts_pub="$APPLIANCE_DIR/pins/appliance-timestamp-keys.json"
[ -z "$ts_secret" ] || [ -f "$ts_pub" ] || die "--timestamp given but no timestamp public key is pinned ($ts_pub)"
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

# The signed timestamp: at most 31 days, then again with a higher version (KEYS.md, part 6).
if [ -n "$ts_secret" ]; then
    check_secret_file "$ts_secret"
    npx --no-install tsx appliance/hardening/bin/purser-hardening.ts timestamp-sign --sums "$out/SHA256SUMS" --version "$ts_version" \
        --expires-days 31 --channel "$(jq -r '.channel // "stable"' "$manifest")" --slh-secret-file "$secret" \
        --hybrid-keys-file "$ts_secret" --expect-key "$ts_pub" --out "$out/timestamp.json"
    note "signed: $out/timestamp.json (version $ts_version, 31 days)"
elif [ ! -f "$out/timestamp.json" ] || [ "$(jq -r .signed.meta.SHA256SUMS.sha256 "$out/timestamp.json" 2>/dev/null)" != "$(sha256sum "$out/SHA256SUMS" | cut -d" " -f1)" ]; then
    # One left from an earlier release names other files: it does not count.
    note "NOT COMPLETE: every appliance refuses this release as an update until it has its own timestamp.json (--timestamp)"
fi
