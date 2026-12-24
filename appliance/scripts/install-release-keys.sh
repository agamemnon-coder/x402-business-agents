#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Put the public keys a release is checked with into the image, then check every key release-files.json lists: there,
# of the right kind, and one release key in its two formats. An image that could not check its own updates is refused.
#
#   install-release-keys.sh <inputs dir> <image root>      (mkosi.postinst.chroot; the root is "" there)
set -euo pipefail
die() { printf 'purser-appliance: REFUSED: %s\n' "$*" >&2; exit 1; }
inputs="${1:?usage: install-release-keys.sh <inputs dir> <image root>}"
root="${2-}"
list="$root/usr/lib/purser/release-files.json"
for f in appliance-release-key.pem appliance-release-key.pub appliance-hss-key.pub; do
    if [ -f "$inputs/$f" ]; then install -D -m 0644 "$inputs/$f" "$root/usr/lib/purser/$f"; fi
done
keys="$(jq -er '.keys[] | [.path, .need, .starts] | @tsv' "$list")" || die "$list is missing or not readable"
while IFS=$'\t' read -r path need starts; do
    if [ ! -s "$root$path" ]; then
        if [ "$need" = when-pinned ] && [ ! -e "$root$path" ]; then continue; fi
        die "the image has no $path: it could not check its own updates"
    fi
    [ "$(head -c "${#starts}" "$root$path")" = "$(printf '%s' "$starts")" ] || die "$path is not of the kind release-files.json names"
done <<<"$keys"
pem="$(grep -v -e '-----' "$root/usr/lib/purser/appliance-release-key.pem" | base64 -d | tail -c 48 | base64 -w0)"
pub="$(awk 'NR == 1 {print $3}' "$root/usr/lib/purser/appliance-release-key.pub")"
[ "$pem" = "$pub" ] || die "appliance-release-key.pem and appliance-release-key.pub are different keys"
