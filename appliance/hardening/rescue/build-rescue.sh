#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Build the rescue USB image (appliance/hardening/rescue) with the owner's Secure Boot and verity keys (the same
# arguments as build.sh), write its SHA256SUMS, and leave the signing to the offline machine:
#
#   sudo appliance/hardening/rescue/build-rescue.sh --keys <dir>
#   npx tsx appliance/hardening/bin/purser-hardening.ts rescue-sign  --sums <out>/SHA256SUMS --slh-secret-file <key>   (offline)
#   npx tsx appliance/hardening/bin/purser-hardening.ts rescue-verify --sums SHA256SUMS --sig SHA256SUMS.rescue.sig \
#        --key appliance/pins/appliance-release-key.pub   (before writing the stick)
#   dd if=purser-rescue_<v>.raw of=/dev/<stick> bs=4M conv=fsync    (after the check, never before)
set -euo pipefail
. "$(dirname "$0")/../../scripts/lib.sh"
need mkosi sha256sum
keys=""
while [ $# -gt 0 ]; do case "$1" in --keys) keys="$2"; shift 2 ;; *) die "usage: build-rescue.sh --keys <dir>" ;; esac; done
[ -n "$keys" ] && [ -f "$keys/db.key" ] || die "--keys <dir> with db.key/db.crt and verity.key/verity.crt (appliance/KEYS.md)"
cd "$APPLIANCE_DIR/hardening/rescue"
mkosi --force --sandbox-tree="$INPUTS_DIR/sandbox-tree" --tools-tree-sandbox-tree="$INPUTS_DIR/sandbox-tree" \
    --secure-boot-key="$keys/db.key" --secure-boot-certificate="$keys/db.crt" \
    --verity-key="$keys/verity.key" --verity-certificate="$keys/verity.crt" build
(cd mkosi.output && find . -maxdepth 1 -type f ! -name 'SHA256SUMS*' -printf '%f\n' | LC_ALL=C sort | xargs sha256sum >SHA256SUMS)
note "rescue image in $APPLIANCE_DIR/hardening/rescue/mkosi.output: sign its SHA256SUMS offline (rescue-sign)"
