#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Host-side steps before the image build, all into appliance/.inputs/ (git-ignored):
#   - vendor the key host's crates (cargo --locked), so the image build compiles offline;
#   - build and pack the PQ authenticator extension with the owner's CRX key and record its extension id;
#   - bundle notary N2 (notary/src) and the witness (witness-server/) for the image, each from its own lock file;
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

# --- Notary N2 and the witness (node-linux/install.sh --inputs; appliance/CONTRACT.md §1, §3) --------------------------
# Each from its own lock file (npm ci checks every package's integrity), bundled with the repository's pinned esbuild
# into one file each: the image build has no network and the image carries no node_modules.
if [ -f "$REPO_DIR/node-linux/install.sh" ]; then
    [ -x "$REPO_DIR/node_modules/.bin/esbuild" ] || die "run npm ci in the repository first (the pinned esbuild bundles notary N2)"
    out="$INPUTS_DIR/node-linux"
    rm -rf "$out" && mkdir -p "$out/notary-n2" "$out/witness"
    (cd "$REPO_DIR/notary" && npm ci --ignore-scripts --no-audit --no-fund)
    (cd "$REPO_DIR/witness-server" && npm ci --ignore-scripts --no-audit --no-fund --omit=dev)
    bundle() { # <entry> <outfile> <node_modules dir>
        NODE_PATH="$3" "$REPO_DIR/node_modules/.bin/esbuild" "$1" --bundle --platform=node --target=node22 --format=esm \
            --legal-comments=inline --banner:js='// Purser OS: bundled by appliance/scripts/prepare-artifacts.sh. Test money only.' \
            --outfile="$2"
    }
    bundle "$REPO_DIR/notary/src/n2.ts" "$out/notary-n2/notary-n2.mjs" "$REPO_DIR/notary/node_modules"
    bundle "$REPO_DIR/notary/src/cli.ts" "$out/notary-n2/notary-console.mjs" "$REPO_DIR/notary/node_modules"
    bundle "$REPO_DIR/witness-server/server.mjs" "$out/witness/server.mjs" "$REPO_DIR/witness-server/node_modules"
    note "notary N2 and the witness bundled into $out"
fi

# --- The Purser OS shell (appliance/shell/; appliance/CONTRACT.md §9) ------------------------------------------------
# Seven programs (the shell, its settings daemon, the egress proxies, the update check, purser-fetchd, the assistant,
# purser-hss-verify: the release's HSS/LMS signature for purser-update-verify) and
# the UI's files, bundled with the repository's pinned esbuild from the repository's own lock file. Always: it is part
# of this tree. three.js r170 is copied as vendored and checked against appliance/pins/three.json first.
[ -x "$REPO_DIR/node_modules/.bin/esbuild" ] || die "run npm ci in the repository first (the pinned esbuild bundles the shell)"
out="$INPUTS_DIR/shell"
rm -rf "$out" && mkdir -p "$out/ui"
# CommonJS, not ESM: under node --jitless (the units' MemoryDenyWriteExecute=yes), Node 22's ESM facade of node:http
# touches its lazy WebSocket export, which loads undici and needs WebAssembly, which --jitless turns off.
for entry in shell settingsd egress update-check fetchd assistant hss-verify; do
    "$REPO_DIR/node_modules/.bin/esbuild" "$REPO_DIR/appliance/shell/bin/purser-$entry.ts" \
        --bundle --platform=node --target=node22 --format=cjs --legal-comments=inline \
        --banner:js='// Purser OS: bundled by appliance/scripts/prepare-artifacts.sh. Test money only.' \
        --outfile="$out/purser-$entry.cjs"
done
cp "$REPO_DIR/appliance/shell/ui/index.html" "$REPO_DIR/appliance/shell/ui/app.js" "$REPO_DIR/appliance/shell/ui/app.css" \
    "$REPO_DIR/appliance/shell/ui/globe3d.js" "$REPO_DIR/appliance/shell/ui/land-mask.json" "$out/ui/"
vendor="$REPO_DIR/appliance/shell/vendor/three-0.170.0"
node -e 'const p=require(process.argv[1]),c=require("crypto"),f=require("fs");for(const[n,v]of Object.entries(p.files)){const h=c.createHash("sha256").update(f.readFileSync(process.argv[2]+"/"+n)).digest("hex");if(h!==v.sha256){console.error("three.js "+n+": not the pinned SHA-256");process.exit(1)}}' \
    "$REPO_DIR/appliance/pins/three.json" "$vendor" || die "the vendored three.js does not match appliance/pins/three.json"
mkdir -p "$out/vendor" && cp -r "$vendor" "$out/vendor/" && cp "$REPO_DIR/appliance/pins/three.json" "$REPO_DIR/appliance/pins/sigstore.json" "$out/"
note "the Purser OS shell bundled into $out"

# --- The research sandbox's tools -------------------------------------------------------------------------------------
for p in "$@"; do
    [ "$p" = research-sandbox ] || continue
    [ -x "$REPO_DIR/node_modules/.bin/esbuild" ] || die "run npm ci in the repository first (the pinned esbuild bundles the sandbox tools)"
    out="$INPUTS_DIR/sandbox-tools"
    rm -rf "$out" && mkdir -p "$out"
    for entry in cli proxy hook killswitch defense-run; do
        "$REPO_DIR/node_modules/.bin/esbuild" "$REPO_DIR/appliance/research-sandbox/host/$entry.ts" \
            --bundle --platform=node --target=node22 --format=esm --legal-comments=inline \
            --banner:js='// Purser research sandbox: bundled by appliance/scripts/prepare-artifacts.sh. Test money only.' \
            --outfile="$out/purser-sandbox-$entry.mjs"
    done
    note "research sandbox tools bundled into $out"
done
