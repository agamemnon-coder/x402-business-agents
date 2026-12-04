#!/bin/bash
# SPDX-License-Identifier: MIT
# Compile and install Purser's SELinux module in the image (mkosi build script, inside the image's tools: the
# selinux-policy-devel Makefile expands the reference policy's macros, checkmodule compiles, semodule installs it into
# the targeted store). A module that does not compile fails the image build: an image never ships without it.
set -euo pipefail
src="$(dirname "$0")"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
cp "$src/purser.te" "$src/purser.fc" "$src/purser.if" "$work/"
make -C "$work" -f /usr/share/selinux/devel/Makefile purser.pp
semodule ${DESTDIR:+--store-path="$DESTDIR/etc/selinux"} -s targeted -X 300 -i "$work/purser.pp"
