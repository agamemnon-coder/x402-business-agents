#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Names the image "Purser OS" in os-release(5), in place. Called by mkosi.postinst.chroot on the image's
# /usr/lib/os-release, which ukify also puts into the UKI (.osrel): systemd-boot's menu entry and the console then say
# "Purser OS <version>". What tools read stays: ID=fedora and VERSION_ID (the base distribution), IMAGE_ID and
# IMAGE_VERSION (the partition labels and purser-update), VARIANT_ID=purser-appliance (node-linux/check.sh).
#
#   appliance/scripts/brand-os-release.sh <os-release file> [<security-version file>]
#
# With a security-version file (appliance/security-version), SECURITY_VERSION=<n> is set from it (purser-svn, P07-008).
set -euo pipefail
f="${1:?usage: brand-os-release.sh <os-release file> [<security-version file>]}"
svn=""
if [ -n "${2:-}" ]; then
    svn="$(tr -d '[:space:]' <"$2")"
    [[ "$svn" =~ ^([1-9]|[1-5][0-9]|6[0-4])$ ]] || { echo "brand-os-release: $2 is not a security version (a whole number 1-64: the TPM holds 64)" >&2; exit 1; }
fi
get() { sed -n "s/^$1=//p" "$f" | tr -d '"' | tail -1; }
base_name="$(get NAME)" base_version="$(get VERSION_ID)" image_version="$(get IMAGE_VERSION)"
[ -n "$image_version" ] || { echo "brand-os-release: $f has no IMAGE_VERSION (mkosi sets it from mkosi.version)" >&2; exit 1; }
[[ "$image_version" =~ ^[0-9]+(\.[0-9]+){1,5}$ ]] || { echo "brand-os-release: IMAGE_VERSION '$image_version' is not a version" >&2; exit 1; }
{
    grep -v -E '^(NAME|PRETTY_NAME|VERSION|VARIANT|VARIANT_ID|IMAGE_VERSION|ANSI_COLOR|LOGO|CPE_NAME|HOME_URL|DOCUMENTATION_URL|SUPPORT_URL|BUG_REPORT_URL|REDHAT_[A-Z_]*|SUPPORT_END|SECURITY_VERSION)=' "$f"
    echo 'NAME="Purser OS"'
    echo "PRETTY_NAME=\"Purser OS $image_version\""
    echo "VERSION=\"$image_version (${base_name:-Fedora Linux} ${base_version:-})\""
    echo 'VARIANT="Purser Security appliance"'
    echo 'VARIANT_ID=purser-appliance'
    echo "IMAGE_VERSION=$image_version"
    if [ -n "$svn" ]; then echo "SECURITY_VERSION=$svn"; else grep -E '^SECURITY_VERSION=' "$f" || true; fi
    echo 'HOME_URL="https://github.com/agamemnon-coder/x402-business-agents"'
    echo 'DOCUMENTATION_URL="https://github.com/agamemnon-coder/x402-business-agents/blob/main/appliance/README.md"'
} >"$f.new"
mv "$f.new" "$f"
