#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Installs Purser's Linux node components into the Purser OS image (appliance/CONTRACT.md §1). Called by the image build
# (appliance/mkosi.build.chroot) inside the image's chroot, WITHOUT network:
#
#   node-linux/install.sh --destdir <DESTDIR> --builddir <dir> --cargo-config <file> --inputs <dir> --profiles <list>
#
#   --cargo-config  the `cargo vendor` configuration prepare-artifacts.sh wrote for pq-key-host's crates
#   --inputs        prepare-artifacts.sh's node-linux bundles: notary-n2/notary-n2.mjs, notary-n2/notary-console.mjs,
#                   witness/server.mjs (esbuild bundles of notary/src and witness-server/, made from their lock files)
#   --profiles      comma-separated image profiles (ai-reader: §5)
#
# Installs (paths are the contract's; nothing under /etc, no secret anywhere):
#   /usr/libexec/purser/pq-key-host            the Rust TPM key host (§2), cargo build --release --locked --offline
#   /usr/libexec/purser/notary-n2              N2's wrapper (§3): seals its keys, wires the outbound link
#   /usr/libexec/purser/node                   the image's Node.js (Fedora's nodejs24 may name it node-24)
#   /usr/libexec/purser/check.sh               Purser's checks on this machine (§6)
#   /usr/lib/purser/notary-n2/, /usr/lib/purser/witness/   the bundles
#   /usr/lib/systemd/system/purser-notary-n2{,-keys}.service, purser-notary-link-firewall.service,
#     purser-witness.service, purser-security-checks.{service,timer}
set -euo pipefail
die() { printf 'node-linux/install.sh: REFUSED: %s\n' "$*" >&2; exit 1; }
here="$(cd "$(dirname "$0")" && pwd)"

destdir="" builddir="" cargo_config="" inputs="" profiles=""
while [ $# -gt 0 ]; do
    case "$1" in
        --destdir) destdir="${2:?}"; shift 2 ;;
        --builddir) builddir="${2:?}"; shift 2 ;;
        --cargo-config) cargo_config="${2:?}"; shift 2 ;;
        --inputs) inputs="${2:?}"; shift 2 ;;
        --profiles) profiles="${2-}"; shift 2 ;;
        *) die "unknown option $1" ;;
    esac
done
for v in destdir builddir cargo_config inputs; do
    [ -n "${!v}" ] || die "--${v//_/-} is required (appliance/CONTRACT.md §1)"
done
case "$destdir" in /*) ;; *) die "--destdir must be absolute" ;; esac
[ "$destdir" != / ] || die "--destdir / would install into this machine, not an image"
[ -f "$cargo_config" ] || die "$cargo_config (the vendored crates' cargo configuration) is missing: appliance/scripts/prepare-artifacts.sh"
for f in notary-n2/notary-n2.mjs notary-n2/notary-console.mjs witness/server.mjs; do
    [ -s "$inputs/$f" ] || die "$inputs/$f is missing: appliance/scripts/prepare-artifacts.sh bundles it"
done
IFS=, read -r -a wanted <<<"$profiles"
for p in "${wanted[@]}"; do
    case "$p" in
        "" | research-sandbox | remote-admin) ;;
        ai-reader) die "the ai-reader profile (§5) is not built by this installer yet: build without it" ;;
        *) die "unknown profile $p" ;;
    esac
done

lib="$destdir/usr/lib/purser" libexec="$destdir/usr/libexec/purser" units="$destdir/usr/lib/systemd/system"
install -d -m 0755 "$lib/notary-n2" "$lib/witness" "$libexec" "$units" "$builddir"

# --- §2 The PQ key host (Rust): offline, locked, from the vendored crates ------------------------------------------
(
    cd "$here/pq-key-host"
    export CARGO_HOME="$builddir/cargo-home"
    cargo build --release --locked --offline --config "$cargo_config" --target-dir "$builddir/pq-key-host-target"
)
install -m 0755 "$builddir/pq-key-host-target/release/purser-pq-key-host" "$libexec/pq-key-host"

# --- Node.js: the image's own (Packages=nodejs24) ------------------------------------------------------------------
node=""
for n in /usr/bin/node /usr/bin/node-24; do
    if [ -x "$destdir$n" ]; then node="$n"; break; fi
done
[ -n "$node" ] || die "no Node.js in the image (/usr/bin/node or /usr/bin/node-24): nodejs24 must be in mkosi.conf's Packages (§3)"
ln -sfn "$node" "$libexec/node"

# --- §3 Notary N2 and the witness ----------------------------------------------------------------------------------
install -m 0644 "$inputs/notary-n2/notary-n2.mjs" "$lib/notary-n2/notary-n2.mjs"
install -m 0644 "$inputs/notary-n2/notary-console.mjs" "$lib/notary-n2/notary-console.mjs"
install -m 0755 "$here/n2/notary-n2" "$libexec/notary-n2"
install -m 0644 "$inputs/witness/server.mjs" "$lib/witness/server.mjs"
install -m 0644 "$here/systemd/purser-notary-n2.service" "$units/purser-notary-n2.service"
for u in purser-notary-n2-keys.service purser-notary-link-firewall.service purser-witness.service; do
    install -m 0644 "$here/appliance/$u" "$units/$u"
done
# The witness's one-command setup (writes /etc/purser/witness.env, starts it, prints its vkey), also on PATH.
install -m 0755 "$here/appliance/purser-witness-setup" "$libexec/purser-witness-setup"
install -d -m 0755 "$destdir/usr/bin"
ln -sfn ../libexec/purser/purser-witness-setup "$destdir/usr/bin/purser-witness-setup"

# --- §6 The checks -------------------------------------------------------------------------------------------------
install -m 0755 "$here/check.sh" "$libexec/check.sh"
install -m 0644 "$here/appliance/purser-security-checks.service" "$units/purser-security-checks.service"
install -m 0644 "$here/appliance/purser-security-checks.timer" "$units/purser-security-checks.timer"

# Nothing secret was installed: no private key file anywhere in what this script wrote.
if find "$lib/notary-n2" "$lib/witness" "$libexec" -type f \( -name '*.pem' -o -name '*.key' -o -name '*.seed' -o -name '*.cred' \) | grep -q .; then
    die "a key-shaped file is among the installed files"
fi
printf 'node-linux/install.sh: installed the key host, notary N2 (outbound link), the witness and the checks into %s\n' "$destdir"
