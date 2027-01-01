#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Build the research sandbox's VM image into appliance/.inputs/sandbox-vm/: the guest kernel (pinned Linux 6.1 LTS with
# Firecracker's pinned guest config), the root file system (Fedora 45 from the pinned composes, Claude Code from its
# pinned tarballs, the staging copy of Purser), packed read-only as erofs, and vm-manifest.json with their SHA-256s.
# Called by build.sh for the research-sandbox profile, after fetch-inputs.sh --sandbox and prepare-artifacts.sh.
#
#   appliance/research-sandbox/vm/build-vm.sh
#
# Needs on the build machine: mkosi (pinned), gcc, make, flex, bison, bc, elfutils-libelf-devel, openssl-devel,
# erofs-utils, Node.js 24 (the staging copy's native modules must match the VM's Node).
set -euo pipefail
# shellcheck source=../../scripts/lib.sh
. "$(dirname "$0")/../../scripts/lib.sh"
load_pins
need mkosi make gcc mkfs.erofs node npm git jq sha256sum

vmdir="$APPLIANCE_DIR/research-sandbox/vm"
out="$INPUTS_DIR/sandbox-vm"
rm -rf "$out" && mkdir -p "$out"

node -v | grep -q '^v24\.' || die "build the staging copy with Node.js 24 (the VM's), not $(node -v)"
[ -s "$INPUTS_DIR/sandbox-tools/purser-sandbox-hook.mjs" ] || die "run prepare-artifacts.sh with the research-sandbox profile first"

# 1. The guest kernel: no modules (nothing can be loaded in the guest), erofs and ext4 built in, vsock built in.
kdir="$INPUTS_DIR/kbuild/linux-$GUEST_KERNEL_VERSION"
rm -rf "$INPUTS_DIR/kbuild" && mkdir -p "$INPUTS_DIR/kbuild"
tar -xJf "$INPUTS_DIR/linux-$GUEST_KERNEL_VERSION.tar.xz" -C "$INPUTS_DIR/kbuild"
cp "$INPUTS_DIR/firecracker-guest-$GUEST_KERNEL_VERSION.config" "$kdir/.config"
(
    cd "$kdir"
    ./scripts/config --disable MODULES --enable EROFS_FS --enable EROFS_FS_ZIP --enable EXT4_FS \
        --enable VIRTIO_BLK --enable VSOCKETS --enable VIRTIO_VSOCKETS --disable VIRTIO_NET --disable NET_9P
    make olddefconfig >/dev/null
    for opt in CONFIG_EROFS_FS=y CONFIG_VIRTIO_VSOCKETS=y CONFIG_VIRTIO_BLK=y CONFIG_EXT4_FS=y; do
        grep -qx "$opt" .config || die "the guest kernel config lacks $opt"
    done
    grep -qx "CONFIG_MODULES=y" .config && die "the guest kernel must not load modules"
    KBUILD_BUILD_TIMESTAMP="@${SOURCE_DATE_EPOCH:-1796342400}" KBUILD_BUILD_USER=purser KBUILD_BUILD_HOST=purser \
        make -j"$(nproc)" vmlinux >/dev/null
)
cp "$kdir/vmlinux" "$out/vmlinux"

# 2. The staging copy: this repository at the image's commit, its dependencies from the lock file (npm ci).
staging_commit="$(git -C "$REPO_DIR" rev-parse HEAD)"
rm -rf "$INPUTS_DIR/staging" && mkdir -p "$INPUTS_DIR/staging"
git -C "$REPO_DIR" archive "$staging_commit" | tar -x -C "$INPUTS_DIR/staging"
jq -e '.scripts.staging' "$INPUTS_DIR/staging/package.json" >/dev/null ||
    die "the repository has no \"staging\" npm script (appliance/CONTRACT.md §7): the sandbox has no target to start"
(cd "$INPUTS_DIR/staging" && npm ci --ignore-scripts --no-audit --no-fund)

# 3. The root file system (mkosi, offline after the package download from the pinned composes), then erofs.
(cd "$vmdir" && mkosi --force --sandbox-tree="$INPUTS_DIR/sandbox-tree" --tools-tree-sandbox-tree="$INPUTS_DIR/sandbox-tree" build)
mkfs.erofs -zlz4hc -T "${SOURCE_DATE_EPOCH:-1796342400}" -U 7b0e5a52-0b1c-4d3e-9f80-5a6b7c8d9e01 --all-root \
    "$out/rootfs.erofs" "$vmdir/mkosi.output/rootfs" >/dev/null

# 4. The manifest the appliance's preflight checks before every run.
jq -n \
    --arg k "$(sha256_of "$out/vmlinux")" \
    --arg r "$(sha256_of "$out/rootfs.erofs")" \
    --arg cc "$CLAUDE_CODE_VERSION" \
    --arg gk "$GUEST_KERNEL_VERSION (Firecracker $FIRECRACKER_VERSION guest config)" \
    --arg sc "$staging_commit" \
    --slurpfile tools "$vmdir/tools.json" \
    '{schema: "purser.sandbox-vm/v1", vmlinux_sha256: $k, rootfs_sha256: $r, claude_code_version: $cc,
      guest_kernel: $gk, staging_commit: $sc, tools: $tools[0].tools}' >"$out/vm-manifest.json"
note "sandbox VM image: $out (kernel $(sha256_of "$out/vmlinux" | cut -c1-16)…, rootfs $(sha256_of "$out/rootfs.erofs" | cut -c1-16)…)"
