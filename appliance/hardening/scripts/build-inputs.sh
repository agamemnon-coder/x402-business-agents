#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# appliance/hardening's inputs, on the build machine (called by appliance/scripts/build.sh before mkosi):
#   1. GrapheneOS's hardened_malloc at the pinned commit (hardening/pins.env);
#   2. Firecracker, the jailer and the guest kernel source: the research sandbox's pinned ones (pins/inputs.env),
#      fetched by fetch-inputs.sh --sandbox when not here yet;
#   3. the DisposableVM's kernel (the Firecracker guest config, no modules, no network, no vsock) and its root image
#      (hardening/dispvm/vm, mkosi from the same pinned composes), and a manifest with both SHA-256s;
#   4. the timestamp keys the device will trust (the owner's public keys; KEYS.md), or a DEV build's throwaway one.
set -euo pipefail
. "$(dirname "$0")/../../scripts/lib.sh"
load_pins
need git make gcc mkosi mkfs.erofs jq sha256sum
h="$APPLIANCE_DIR/hardening"
. <(grep -E '^(HARDENED_MALLOC|PASSKEYD)_(TAG|COMMIT)=v?[0-9a-f.]+$' "$h/pins.env")

# 1. hardened_malloc
cd "$INPUTS_DIR"
if [ ! -d hardened_malloc/.git ]; then git init -q hardened_malloc && git -C hardened_malloc remote add origin https://github.com/GrapheneOS/hardened_malloc; fi
git -C hardened_malloc fetch -q --depth 1 origin "$HARDENED_MALLOC_COMMIT"
git -C hardened_malloc checkout -q --detach "$HARDENED_MALLOC_COMMIT"
[ "$(git -C hardened_malloc rev-parse HEAD)" = "$HARDENED_MALLOC_COMMIT" ] || die "hardened_malloc is not at $HARDENED_MALLOC_COMMIT"
note "hardened_malloc $HARDENED_MALLOC_TAG ($HARDENED_MALLOC_COMMIT)"

# 1b. passkeyd (profile platform-passkeys): the pinned commit and its crates, vendored for the offline build.
if [ ! -d passkeyd/.git ]; then git init -q passkeyd && git -C passkeyd remote add origin https://github.com/bjn7/passkeyd; fi
git -C passkeyd fetch -q --depth 1 origin "$PASSKEYD_COMMIT"
git -C passkeyd checkout -q --detach "$PASSKEYD_COMMIT"
[ "$(git -C passkeyd rev-parse HEAD)" = "$PASSKEYD_COMMIT" ] || die "passkeyd is not at $PASSKEYD_COMMIT"
(cd passkeyd && cargo vendor --locked --versioned-dirs vendor >cargo-vendor.toml)
note "passkeyd $PASSKEYD_TAG ($PASSKEYD_COMMIT)"

# 2. Firecracker and the guest kernel source
[ -f "$INPUTS_DIR/firecracker/firecracker-$FIRECRACKER_VERSION-x86_64" ] && [ -f "$INPUTS_DIR/linux-$GUEST_KERNEL_VERSION.tar.xz" ] ||
    "$APPLIANCE_DIR/scripts/fetch-inputs.sh" --sandbox

# 3. The DisposableVM
out="$INPUTS_DIR/dispvm"
rm -rf "$out" "$INPUTS_DIR/dispvm-kbuild" && mkdir -p "$out" "$INPUTS_DIR/dispvm-kbuild"
tar -xJf "$INPUTS_DIR/linux-$GUEST_KERNEL_VERSION.tar.xz" -C "$INPUTS_DIR/dispvm-kbuild"
kdir="$INPUTS_DIR/dispvm-kbuild/linux-$GUEST_KERNEL_VERSION"
cp "$INPUTS_DIR/firecracker-guest-$GUEST_KERNEL_VERSION.config" "$kdir/.config"
(
    cd "$kdir"
    ./scripts/config --disable MODULES --enable EROFS_FS --enable VIRTIO_BLK --disable VIRTIO_NET --disable VSOCKETS \
        --disable VIRTIO_VSOCKETS --disable NET_9P --disable INET --disable PACKET --disable UNIX_DIAG
    make olddefconfig >/dev/null
    for opt in CONFIG_EROFS_FS=y CONFIG_VIRTIO_BLK=y; do grep -qx "$opt" .config || die "the DispVM kernel lacks $opt"; done
    for opt in CONFIG_MODULES=y CONFIG_VIRTIO_NET=y CONFIG_VIRTIO_VSOCKETS=y CONFIG_INET=y; do
        grep -qx "$opt" .config && die "the DispVM kernel must not have $opt"
    done
    KBUILD_BUILD_TIMESTAMP="@${SOURCE_DATE_EPOCH:-1796342400}" KBUILD_BUILD_USER=purser KBUILD_BUILD_HOST=purser \
        make -j"$(nproc)" vmlinux >/dev/null
)
cp "$kdir/vmlinux" "$out/vmlinux"
rm -rf "$INPUTS_DIR/dispvm-kbuild"
(cd "$h/dispvm/vm" && mkosi --force --sandbox-tree="$INPUTS_DIR/sandbox-tree" --tools-tree-sandbox-tree="$INPUTS_DIR/sandbox-tree" build)
mkfs.erofs -zlz4hc -T "${SOURCE_DATE_EPOCH:-1796342400}" -U 3c1d9e7a-5b2f-4e60-8a91-0d4c6b7e2f13 --all-root \
    "$out/rootfs.erofs" "$h/dispvm/vm/mkosi.output/rootfs" >/dev/null
jq -n --arg k "$(sha256_of "$out/vmlinux")" --arg r "$(sha256_of "$out/rootfs.erofs")" --arg gk "$GUEST_KERNEL_VERSION" \
    '{schema: "purser.dispvm/v1", vmlinux_sha256: $k, rootfs_sha256: $r, guest_kernel: $gk, network: "none", vsock: "none"}' >"$out/dispvm-manifest.json"
note "DisposableVM image: $out"
