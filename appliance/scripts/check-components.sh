#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Is every component the image needs present in this checkout, in the shape appliance/CONTRACT.md defines?
# Prints one line per missing piece, with the contract section that defines it, and exits 1 if anything is missing.
#
#   appliance/scripts/check-components.sh [profile ...]
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"

missing=0
want() { # want <path> <contract section> <what>
    if [ ! -e "$REPO_DIR/$1" ]; then
        printf 'MISSING %-48s %s (appliance/CONTRACT.md %s)\n' "$1" "$3" "$2" >&2
        missing=1
    fi
}
want_script() { # want_script <package.json> <script name> <contract section>
    if [ -f "$REPO_DIR/$1" ] && ! jq -e --arg s "$2" '.scripts[$s]' "$REPO_DIR/$1" >/dev/null 2>&1; then
        printf 'MISSING %-48s npm script "%s" (appliance/CONTRACT.md %s)\n' "$1" "$2" "$3" >&2
        missing=1
    fi
}

want node-linux/install.sh                 "§1" "the installer the image build calls with --destdir"
want node-linux/check.sh                   "§6" "the on-device security checks (purser-boot-check runs it)"
want node-linux/pq-key-host/Cargo.toml     "§2" "the Rust TPM ML-DSA key host"
want node-linux/pq-key-host/Cargo.lock     "§2" "its lock file (cargo build --locked)"
want node-linux/systemd/purser-notary-n2.service "§3" "notary N2's unit"
want node-linux/systemd/purser-witness.service   "§3" "the witness unit"
want pq-authenticator/package.json         "§4" "the Purser PQ authenticator extension"
want_script pq-authenticator/package.json build "§4"
want_script pq-authenticator/package.json pack  "§4"

for p in "$@"; do
    case "$p" in
        ai-reader) want node-linux/ai-reader "§5" "the optional local AI reader (Intel NPU)" ;;
        research-sandbox) want appliance/research-sandbox/host/proxy.ts "§7" "the research sandbox's host tools" ;;
        remote-admin) ;;
        *) die "unknown profile $p" ;;
    esac
done

if [ "$missing" = 1 ]; then
    exit 1
fi
note "all components present"
