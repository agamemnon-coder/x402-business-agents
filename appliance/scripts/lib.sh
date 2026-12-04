#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Shared helpers for the appliance scripts: loud failure, pin loading, hash checks. Sourced, never run.
# shellcheck shell=bash

die() {
    printf 'purser-appliance: REFUSED: %s\n' "$*" >&2
    exit 1
}

note() {
    printf 'purser-appliance: %s\n' "$*" >&2
}

# The appliance/ directory, wherever the script is run from.
APPLIANCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_DIR="$(cd "$APPLIANCE_DIR/.." && pwd)"
INPUTS_DIR="$APPLIANCE_DIR/.inputs"
export APPLIANCE_DIR REPO_DIR INPUTS_DIR

load_pins() {
    # shellcheck source=../pins/inputs.env
    . "$APPLIANCE_DIR/pins/inputs.env"
}

# sha256_of FILE: the hex SHA-256 of a file.
sha256_of() {
    sha256sum -- "$1" | cut -d' ' -f1
}

# expect_sha256 FILE HEX WHAT: refuse unless FILE has exactly that SHA-256.
expect_sha256() {
    local file="$1" want="$2" what="$3" got
    [ -f "$file" ] || die "$what: $file is missing"
    got="$(sha256_of "$file")"
    [ "$got" = "$want" ] || die "$what: sha256 $got, pinned $want ($file)"
}

# expect_sri FILE SRI WHAT: refuse unless FILE matches an npm "sha512-<base64>" integrity string.
expect_sri() {
    local file="$1" want="$2" what="$3" got
    [ -f "$file" ] || die "$what: $file is missing"
    got="sha512-$(openssl dgst -sha512 -binary "$file" | base64 -w0)"
    [ "$got" = "$want" ] || die "$what: integrity $got, pinned $want ($file)"
}

need() {
    local tool
    for tool in "$@"; do
        command -v "$tool" >/dev/null 2>&1 || die "needs '$tool' on this machine (appliance/INSTALL.md, step B1)"
    done
}

# abspath PATH: PATH made absolute against the directory the script was started from (the scripts cd into the
# repository to run node, so a relative --release or key path would otherwise point into the repository).
abspath() {
    case "$1" in /*) printf '%s' "$1" ;; *) printf '%s/%s' "$PWD" "$1" ;; esac
}

# Node: Fedora's versioned package (nodejs24) may install the binary as node-24 only.
node_bin() {
    command -v node 2>/dev/null || command -v node-24 2>/dev/null || die "needs Node.js 22.18 or later (dnf install nodejs24) to check the post-quantum signature"
}

# verify_release DIR: refuse unless DIR is a signed release build of the appliance, unchanged: the SLH-DSA signature
# over SHA256SUMS under the committed public key (and the HSS/LMS one as well once an HSS key is pinned), every file's
# SHA-256, and an image manifest that is not DEV, dirty or placeholder. Prints the image's base name (purser-appliance_<version>) on success. Shared by install.sh and
# verify-release.sh (the check of the PURSER-INSTALL stick).
verify_release() {
    local dir="$1" pub="$APPLIANCE_DIR/pins/appliance-release-key.pub" manifest node
    [ -f "$pub" ] || die "no committed appliance release key ($pub): appliance/KEYS.md, part 2"
    [ -f "$dir/SHA256SUMS" ] || die "$dir/SHA256SUMS is missing"
    [ -f "$dir/SHA256SUMS.slh-dsa.sig" ] || die "$dir/SHA256SUMS.slh-dsa.sig is missing: sign the release offline first (appliance/scripts/sign-release.sh)"
    node="$(node_bin)"
    (cd "$REPO_DIR" && "$node" scripts/appliance-pq-sign.ts verify "$dir/SHA256SUMS" "$dir/SHA256SUMS.slh-dsa.sig" --key "$pub" >&2) ||
        die "the release's post-quantum signature does not verify"
    # The second post-quantum signature (HSS/LMS, RFC 8554, SP 800-208), required once its key is pinned: both must verify.
    if [ -f "$APPLIANCE_DIR/pins/appliance-hss-key.pub" ]; then
        [ -f "$dir/SHA256SUMS.hss.sig" ] || die "an HSS key is pinned: the release needs SHA256SUMS.hss.sig too"
        (cd "$REPO_DIR" && npx --no-install tsx scripts/lms-sign.ts verify "$dir/SHA256SUMS" "$dir/SHA256SUMS.hss.sig" \
            --key "$APPLIANCE_DIR/pins/appliance-hss-key.pub" --context appliance-image >&2) || die "the release's HSS/LMS signature does not verify"
    fi
    (cd "$dir" && sha256sum --strict --check --quiet SHA256SUMS) || die "a release file does not match SHA256SUMS"
    manifest="$(find "$dir" -maxdepth 1 -name 'purser-appliance_*.image.json' | head -1)"
    [ -n "$manifest" ] || die "no image manifest in $dir"
    grep -qx "[0-9a-f]\{64\}  $(basename "$manifest")" "$dir/SHA256SUMS" || die "$(basename "$manifest") is not listed in SHA256SUMS"
    jq -e '(.placeholders | not) and (.source_commit | test("-(dirty|DEV)") | not)' "$manifest" >/dev/null ||
        die "$(basename "$manifest") is not a release build (DEV, dirty or placeholders)"
    printf 'purser-appliance_%s' "$(jq -r .version "$manifest")"
}

# install_definitions DEFS_DIR MODE BASE WORK: the systemd-repart definitions install.sh writes onto the disk (and the
# test drives against a disk image file). Every new partition has a fixed size, so the free space Windows gave up (or
# the rest of a dedicated disk) stays free for the encrypted state partition the first boot makes: without a size, a
# verity signature partition would take a share of all the free space (systemd-repart's Weight=, default 1000) and
# leave nothing for it. The signature partitions are as large as the build's (slot B the same, for the first update).
install_definitions() {
    local defs="$1" mode="$2" base="$3" work="$4" sig
    sig="$(stat -c %s "$work/usr-x86-64-verity-sig.raw")"
    mkdir -p "$defs"
    if [ "$mode" = dual-boot ]; then
        # Matches Windows's ESP (the first ESP) and leaves it as it is: never grown, never formatted.
        printf '[Partition]\nType=esp\nWeight=0\n' >"$defs/00-windows-esp.conf"
    fi
    printf '[Partition]\nType=esp\nLabel=purser-esp\nCopyBlocks=%s\nSizeMinBytes=1G\nSizeMaxBytes=1G\n' "$work/esp.raw" >"$defs/01-purser-esp.conf"
    printf '[Partition]\nType=usr-verity-sig\nLabel=%s_verity_sig\nCopyBlocks=%s\nSizeMinBytes=%s\nSizeMaxBytes=%s\n' "$base" "$work/usr-x86-64-verity-sig.raw" "$sig" "$sig" >"$defs/10-usr-verity-sig.conf"
    printf '[Partition]\nType=usr-verity\nLabel=%s_verity\nCopyBlocks=%s\nSizeMinBytes=256M\nSizeMaxBytes=256M\n' "$base" "$work/usr-x86-64-verity.raw" >"$defs/11-usr-verity.conf"
    printf '[Partition]\nType=usr\nLabel=%s\nCopyBlocks=%s\nSizeMinBytes=6G\nSizeMaxBytes=6G\n' "$base" "$work/usr-x86-64.raw" >"$defs/12-usr.conf"
    printf '[Partition]\nType=usr-verity-sig\nLabel=_empty\nSizeMinBytes=%s\nSizeMaxBytes=%s\n' "$sig" "$sig" >"$defs/20-usr-verity-sig.conf"
    printf '[Partition]\nType=usr-verity\nLabel=_empty\nSizeMinBytes=256M\nSizeMaxBytes=256M\n' >"$defs/21-usr-verity.conf"
    printf '[Partition]\nType=usr\nLabel=_empty\nSizeMinBytes=6G\nSizeMaxBytes=6G\n' >"$defs/22-usr.conf"
}

# state_partition_fits DEFS_DIR DISK EMPTY: whether, after the install, the first boot's state partition still fits
# (mkosi.extra/usr/lib/repart.d/40-root.conf, its SizeMinBytes): the install's definitions plus that partition, dry run.
state_partition_fits() {
    local defs="$1" disk="$2" empty="$3" check min
    min="$(sed -n 's/^SizeMinBytes=//p' "$APPLIANCE_DIR/mkosi.extra/usr/lib/repart.d/40-root.conf")"
    check="$(mktemp -d)"
    cp "$defs"/*.conf "$check/"
    printf '[Partition]\nType=root\nLabel=purser-appliance-root\nSizeMinBytes=%s\n' "${min:-16G}" >"$check/40-root.conf"
    if systemd-repart --dry-run=yes --empty="$empty" --definitions="$check" "$disk" >/dev/null 2>&1; then rm -rf "$check"; return 0; fi
    rm -rf "$check"
    return 1
}

# A secret file must be the owner's only, and never inside a git working tree.
check_secret_file() {
    local f="$1" mode
    [ -f "$f" ] || die "secret file $f is missing"
    mode="$(stat -c '%a' "$f")"
    case "$mode" in
        400|600) ;;
        *) die "$f is mode $mode: a key file must be 0600 or 0400" ;;
    esac
    if git -C "$(dirname "$f")" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
        die "$f is inside a git working tree: keys never live in a repository (CLAUDE.md invariant 7)"
    fi
}
