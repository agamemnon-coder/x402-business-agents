#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Bundle appliance/hardening's program and the Security Center's page (called by appliance/scripts/prepare-artifacts.sh
# after the shell is bundled), with the repository's pinned esbuild, and place the timestamp keys.
#   prepare.sh <keys dir> <dev: 0 or 1>
set -euo pipefail
. "$(dirname "$0")/../../scripts/lib.sh"
keys="${1:?usage: prepare.sh <keys dir> <dev>}"
dev="${2:-0}"
out="$INPUTS_DIR/hardening"
rm -rf "$out" && mkdir -p "$out"
# import.meta.dirname is empty in CommonJS and a module it bundles resolves a path with it as it loads: __dirname instead,
# or the program stops before its first line.
"$REPO_DIR/node_modules/.bin/esbuild" "$REPO_DIR/appliance/hardening/bin/purser-hardening.ts" \
    --bundle --platform=node --target=node22 --format=cjs --legal-comments=inline --define:import.meta.dirname=__dirname \
    --banner:js='// Purser OS hardening: bundled by appliance/hardening/scripts/prepare.sh. Test money only.' \
    --outfile="$out/purser-hardening.cjs"
node "$out/purser-hardening.cjs" >/dev/null 2>&1 && ran=0 || ran=$?
[ "$ran" = 2 ] || die "the bundled purser-hardening does not start"
cp "$REPO_DIR/appliance/shell/ui/security.js" "$INPUTS_DIR/shell/ui/security.js"
# The timestamp role's public keys (Ed25519 + ML-DSA-65; appliance/hardening/src/tuf.ts): the owner's, committed after
# the key ceremony; a DEV build makes a throwaway pair beside its other DEV keys.
pub="$APPLIANCE_DIR/pins/appliance-timestamp-keys.json"
if [ ! -f "$pub" ] && [ "$dev" = 1 ]; then
    (cd "$REPO_DIR" && npx --no-install tsx appliance/hardening/bin/purser-hardening.ts timestamp-keygen --secret-out "$keys/appliance-timestamp.secret.json" --public-out "$keys/appliance-timestamp-keys.json")
    pub="$keys/appliance-timestamp-keys.json"
fi
[ -f "$pub" ] || die "appliance/pins/appliance-timestamp-keys.json is missing: make the timestamp key first (docs/security/purser-os-hardening.md, 6)"
cp "$pub" "$out/appliance-timestamp-keys.json"
note "appliance/hardening bundled into $out"
