#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Fetch the non-Fedora inputs into appliance/.inputs/ (git-ignored) and check each against its pin. Run on the build
# machine with network; the image build itself then runs offline (mkosi WithNetwork=no for every build script).
#
#   appliance/scripts/fetch-inputs.sh [--sandbox]
#
#   always      Rosenpass at the pinned commit, its crates vendored with cargo --locked (Cargo.lock's SHA-256s)
#   --sandbox   Firecracker + jailer, the guest kernel source and config, Claude Code's npm tarballs
#
# Every download is checked before it is kept: a mismatch removes it and stops (exit 1).
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
load_pins
need curl git cargo sha256sum openssl tar

sandbox=0
case "${1:-}" in
    --sandbox) sandbox=1 ;;
    "") ;;
    *) die "usage: fetch-inputs.sh [--sandbox]" ;;
esac

mkdir -p "$INPUTS_DIR"
cd "$INPUTS_DIR"

fetch() { # fetch URL FILE
    rm -f "$2.part"
    curl --proto '=https' --tlsv1.2 -fsSL "$1" -o "$2.part"
    mv "$2.part" "$2"
}

# --- Rosenpass ----------------------------------------------------------------------------------------------------
if [ ! -d rosenpass/.git ]; then
    git init -q rosenpass
    git -C rosenpass remote add origin https://github.com/rosenpass/rosenpass
fi
git -C rosenpass fetch -q --depth 1 origin "$ROSENPASS_COMMIT"
git -C rosenpass checkout -q --detach "$ROSENPASS_COMMIT"
[ "$(git -C rosenpass rev-parse HEAD)" = "$ROSENPASS_COMMIT" ] || die "rosenpass is not at $ROSENPASS_COMMIT"
# cargo vendor --locked refuses a lock file that would change and checks every crate's SHA-256 against Cargo.lock.
(cd rosenpass && cargo vendor --locked --versioned-dirs vendor >cargo-vendor.toml)
note "rosenpass $ROSENPASS_TAG ($ROSENPASS_COMMIT) and its crates are in $INPUTS_DIR/rosenpass"

# --- The secure browser's blocklist (Purser OS v2; pins/inputs.env explains why it is checked, not pinned by hash) ----
fetch "$WEB_BLOCKLIST_URL" web-blocklist.txt
bad="$(grep -Evc '^(#.*|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+|)$' web-blocklist.txt || true)"
entries="$(grep -Ec '^[a-z0-9]' web-blocklist.txt || true)"
[ "$bad" = 0 ] || { rm -f web-blocklist.txt; die "the web blocklist has $bad lines that are neither a comment nor a host name: refused"; }
[ "$entries" -ge "$WEB_BLOCKLIST_MIN_ENTRIES" ] || { rm -f web-blocklist.txt; die "the web blocklist has $entries entries, under $WEB_BLOCKLIST_MIN_ENTRIES: refused"; }
printf 'source=%s\nsha256=%s\nentries=%s\nfetched=%s\n' "$WEB_BLOCKLIST_URL" "$(sha256_of web-blocklist.txt)" "$entries" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > web-blocklist.source
note "web blocklist: $entries entries, sha256 $(sha256_of web-blocklist.txt)"

[ "$sandbox" = 1 ] || exit 0

# --- Firecracker ----------------------------------------------------------------------------------------------------
tgz="firecracker-$FIRECRACKER_VERSION-x86_64.tgz"
[ -f "$tgz" ] || fetch "https://github.com/firecracker-microvm/firecracker/releases/download/$FIRECRACKER_VERSION/$tgz" "$tgz"
if [ "$(sha256_of "$tgz")" != "$FIRECRACKER_TGZ_SHA256" ]; then
    rm -f "$tgz"
    die "Firecracker release tarball: not the pinned SHA-256 $FIRECRACKER_TGZ_SHA256 (removed)"
fi
rm -rf firecracker && mkdir firecracker
tar -xzf "$tgz" -C firecracker --strip-components=1
expect_sha256 "firecracker/firecracker-$FIRECRACKER_VERSION-x86_64" "$FIRECRACKER_BIN_SHA256" "firecracker binary"
expect_sha256 "firecracker/jailer-$FIRECRACKER_VERSION-x86_64" "$JAILER_BIN_SHA256" "jailer binary"

# --- The guest kernel -----------------------------------------------------------------------------------------------
ktar="linux-$GUEST_KERNEL_VERSION.tar.xz"
[ -f "$ktar" ] || fetch "https://cdn.kernel.org/pub/linux/kernel/v6.x/$ktar" "$ktar"
expect_sha256 "$ktar" "$GUEST_KERNEL_SHA256" "guest kernel source"
kcfg="firecracker-guest-$GUEST_KERNEL_VERSION.config"
[ -f "$kcfg" ] || fetch "https://raw.githubusercontent.com/firecracker-microvm/firecracker/$FIRECRACKER_COMMIT/$GUEST_KERNEL_CONFIG_PATH" "$kcfg"
expect_sha256 "$kcfg" "$GUEST_KERNEL_CONFIG_SHA256" "guest kernel config"

# --- Claude Code (inside the VM) ------------------------------------------------------------------------------------
cc="claude-code-$CLAUDE_CODE_VERSION.tgz"
ccx="claude-code-linux-x64-$CLAUDE_CODE_VERSION.tgz"
[ -f "$cc" ] || fetch "https://registry.npmjs.org/@anthropic-ai/claude-code/-/$cc" "$cc"
[ -f "$ccx" ] || fetch "https://registry.npmjs.org/@anthropic-ai/claude-code-linux-x64/-/$ccx" "$ccx"
expect_sri "$cc" "$CLAUDE_CODE_INTEGRITY" "Claude Code package"
expect_sri "$ccx" "$CLAUDE_CODE_LINUX_X64_INTEGRITY" "Claude Code linux-x64 package"
note "sandbox inputs checked: Firecracker $FIRECRACKER_VERSION, Linux $GUEST_KERNEL_VERSION, Claude Code $CLAUDE_CODE_VERSION"
