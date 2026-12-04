#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Check a signed appliance release where it sits (the PURSER-INSTALL stick, appliance/INSTALL.md part B), with the same
# checks install.sh makes before it writes anything (lib.sh verify_release): the SLH-DSA signature over SHA256SUMS under
# the committed public key (appliance/pins/appliance-release-key.pub), every file's SHA-256, and a manifest that is not
# DEV, dirty or placeholder. Read-only; needs no root and no key.
#
#   appliance/scripts/verify-release.sh <release dir>
#
# Exit 0 and "release ok: <image> ..." when every check holds; 1 and the reason otherwise.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need jq sha256sum

dir="$(abspath "${1:?usage: verify-release.sh <release dir>}")"
[ -d "$dir" ] || die "$dir is not a folder"
base="$(verify_release "$dir")"
printf 'release ok: %s (signature, %s files, release build) in %s\n' "$base" "$(grep -c . "$dir/SHA256SUMS")" "$dir"
