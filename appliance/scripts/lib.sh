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
