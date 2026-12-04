#!/bin/bash
# Build the Purser Vault's image: vault-root (mkosi, Fedora 45 from the pinned composes) with the bundled agent, packed
# read-only as erofs; the guest kernel is the research sandbox's (Linux 6.1 LTS with Firecracker's guest config, both
# pinned by SHA-256 in appliance/pins/inputs.env). Output: appliance/workstation/vault/out/{rootfs.erofs,vmlinux}.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=../../pins/inputs.env
. ../../pins/inputs.env
INPUTS_DIR=${INPUTS_DIR:-$(cd ../.. && pwd)/.inputs}
[ -f ../dist/purser-vault-agent.mjs ] || { echo "bundle first: npx tsx appliance/workstation/scripts/bundle.ts" >&2; exit 1; }
mkdir -p out
mkosi --force build
install -D -m 0644 ../dist/purser-vault-agent.mjs mkosi.output/vault-root/usr/lib/purser/workstation/purser-vault-agent.mjs
mkfs.erofs -T 1796342400 -U clear --all-root out/rootfs.erofs mkosi.output/vault-root
# The guest kernel: the research sandbox's build (the same pinned Linux 6.1 LTS and Firecracker guest config).
[ -f "$INPUTS_DIR/sandbox-vm/vmlinux" ] || ../../research-sandbox/vm/build-vm.sh
install -m 0644 "$INPUTS_DIR/sandbox-vm/vmlinux" out/vmlinux
sha256sum out/rootfs.erofs out/vmlinux
