#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Host-side steps before the image build, all into appliance/.inputs/ (git-ignored):
#   - vendor the key host's crates (cargo --locked), so the image build compiles offline;
#   - build and pack the PQ authenticator extension with the owner's CRX key and record its extension id;
#   - bundle the research sandbox's host and in-VM tools with the repository's pinned esbuild (profile only).
# A missing component is skipped here only because check-components.sh already refused it (or the owner asked for
# placeholders); this script never invents one.
#
#   appliance/scripts/prepare-artifacts.sh <keys dir> [profile ...]
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need cargo npm node jq

keys="${1:?usage: prepare-artifacts.sh <keys dir> [profile ...]}"
shift
mkdir -p "$INPUTS_DIR"

# --- The key host's crates ------------------------------------------------------------------------------------------
if [ -f "$REPO_DIR/node-linux/pq-key-host/Cargo.lock" ]; then
    (cd "$REPO_DIR/node-linux/pq-key-host" &&
        cargo vendor --locked --versioned-dirs "$INPUTS_DIR/pq-key-host-vendor" >"$INPUTS_DIR/pq-key-host-cargo.toml")
    note "pq-key-host crates vendored (Cargo.lock SHA-256s checked by cargo)"
fi

# --- The extension ----------------------------------------------------------------------------------------------------
ext="$REPO_DIR/pq-authenticator"
if [ -f "$ext/package.json" ]; then
    [ -f "$keys/crx.pem" ] || die "$keys/crx.pem (the extension's CRX signing key, appliance/KEYS.md) is missing"
    rm -rf "$INPUTS_DIR/extension" && mkdir -p "$INPUTS_DIR/extension"
    (cd "$ext" && npm ci --ignore-scripts && npm run build &&
        npm run pack -- --key "$keys/crx.pem" --out "$INPUTS_DIR/extension")
    for f in purser-pq-authenticator.crx extension-id.txt; do
        [ -s "$INPUTS_DIR/extension/$f" ] || die "pq-authenticator's pack did not write $f (appliance/CONTRACT.md §4)"
    done
    grep -Eq '^[a-p]{32}$' "$INPUTS_DIR/extension/extension-id.txt" ||
        die "extension-id.txt is not a Chromium extension id (32 letters a-p)"
    jq -r '.version' "$ext/dist/manifest.json" >"$INPUTS_DIR/extension/version.txt"
fi

# --- The research sandbox's tools -------------------------------------------------------------------------------------
for p in "$@"; do
    [ "$p" = research-sandbox ] || continue
    [ -x "$REPO_DIR/node_modules/.bin/esbuild" ] || die "run npm ci in the repository first (the pinned esbuild bundles the sandbox tools)"
    out="$INPUTS_DIR/sandbox-tools"
    rm -rf "$out" && mkdir -p "$out"
    for entry in cli proxy hook killswitch; do
        "$REPO_DIR/node_modules/.bin/esbuild" "$REPO_DIR/appliance/research-sandbox/host/$entry.ts" \
            --bundle --platform=node --target=node22 --format=esm --legal-comments=inline \
            --banner:js='// Purser research sandbox: bundled by appliance/scripts/prepare-artifacts.sh. Test money only.' \
            --outfile="$out/purser-sandbox-$entry.mjs"
    done
    note "research sandbox tools bundled into $out"
done
