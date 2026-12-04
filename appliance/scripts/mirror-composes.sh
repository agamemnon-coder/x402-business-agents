#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Keep a local copy of the two pinned Fedora composes, so the image can be rebuilt after kojipkgs removes the dated
# updates compose (appliance/SUPPLY-CHAIN.md, "Rebuilding later"). The copy's repomd.xml must still have the pinned
# SHA-256; then set FEDORA_COMPOSE_BASE=file://<dir> in a local, uncommitted override of pins/inputs.env.
#
#   appliance/scripts/mirror-composes.sh <dir>
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
load_pins
need dnf sha256sum

dir="${1:?usage: mirror-composes.sh <dir>}"
for which in ga updates; do
    if [ "$which" = ga ]; then
        sub="$FEDORA_RELEASE/$FEDORA_GA_COMPOSE"; want="$FEDORA_GA_REPOMD_SHA256"
    else
        sub="updates/$FEDORA_UPDATES_COMPOSE"; want="$FEDORA_UPDATES_REPOMD_SHA256"
    fi
    url="$FEDORA_COMPOSE_BASE/$sub/compose/Everything/x86_64/os"
    dest="$dir/$sub/compose/Everything/x86_64/os"
    mkdir -p "$dest"
    # The whole repository with its metadata as published: the pinned repomd.xml stays byte for byte the same.
    dnf reposync --repofrompath="purser-$which,$url" --repo="purser-$which" --download-metadata --norepopath \
        --setopt="purser-$which.gpgcheck=1" --setopt="purser-$which.gpgkey=file://$APPLIANCE_DIR/pins/RPM-GPG-KEY-fedora-45-primary" \
        -p "$dest"
    expect_sha256 "$dest/repodata/repomd.xml" "$want" "mirrored $sub repomd.xml"
done
note "mirror complete in $dir; FEDORA_COMPOSE_BASE=file://$dir"
