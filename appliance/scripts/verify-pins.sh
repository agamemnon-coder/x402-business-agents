#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Check the Fedora inputs against their pins and write the package-manager sandbox tree that mkosi uses instead of
# Fedora's default (moving) mirrors: two frozen composes, gpgcheck on, the pinned key.
#
#   appliance/scripts/verify-pins.sh <sandbox tree dir>
#
# Refuses (exit 1) when a compose's repomd.xml is not the pinned one or the key's fingerprint is not the pinned one.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
load_pins
need curl gpg sha256sum

out="${1:?usage: verify-pins.sh <sandbox tree dir>}"
mkdir -p "$out/etc/yum.repos.d" "$out/usr/share/pki/rpm-gpg"

# 1. The key: the committed file must have exactly the pinned fingerprint.
key="$APPLIANCE_DIR/pins/RPM-GPG-KEY-fedora-45-primary"
fpr="$(gpg --batch --with-colons --show-keys "$key" 2>/dev/null | awk -F: '$1 == "fpr" { print $10; exit }')"
[ "$fpr" = "$FEDORA_KEY_FPR" ] || die "Fedora key fingerprint ${fpr:-none}, pinned $FEDORA_KEY_FPR"
install -m 0644 "$key" "$out/usr/share/pki/rpm-gpg/RPM-GPG-KEY-fedora-45-primary"

# 2. The two composes: repomd.xml by SHA-256 (it names primary.xml by hash, which names every RPM by hash).
ga_url="$FEDORA_COMPOSE_BASE/$FEDORA_RELEASE/$FEDORA_GA_COMPOSE/compose/Everything/x86_64/os"
up_url="$FEDORA_COMPOSE_BASE/updates/$FEDORA_UPDATES_COMPOSE/compose/Everything/x86_64/os"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl --proto '=https,file' --tlsv1.2 -fsSL "$ga_url/repodata/repomd.xml" -o "$tmp/ga.xml"
curl --proto '=https,file' --tlsv1.2 -fsSL "$up_url/repodata/repomd.xml" -o "$tmp/up.xml"
expect_sha256 "$tmp/ga.xml" "$FEDORA_GA_REPOMD_SHA256" "Fedora $FEDORA_GA_COMPOSE repomd.xml"
expect_sha256 "$tmp/up.xml" "$FEDORA_UPDATES_REPOMD_SHA256" "Fedora $FEDORA_UPDATES_COMPOSE repomd.xml"

# 3. The repository file. mkosi uses /etc/yum.repos.d/mkosi.repo from the sandbox tree when it exists, so these are
# the only repositories dnf sees. skip_if_unavailable=0: a missing compose is an error, never a silent fallback.
cat >"$out/etc/yum.repos.d/mkosi.repo" <<EOF
# Written by appliance/scripts/verify-pins.sh from appliance/pins/inputs.env. Do not edit.
[purser-fedora-$FEDORA_RELEASE-ga]
name=Fedora $FEDORA_RELEASE GA compose $FEDORA_GA_COMPOSE (pinned)
baseurl=$ga_url
gpgcheck=1
repo_gpgcheck=0
gpgkey=file:///usr/share/pki/rpm-gpg/RPM-GPG-KEY-fedora-45-primary
skip_if_unavailable=0
enabled=1

[purser-fedora-$FEDORA_RELEASE-updates]
name=Fedora $FEDORA_RELEASE updates compose $FEDORA_UPDATES_COMPOSE (pinned)
baseurl=$up_url
gpgcheck=1
repo_gpgcheck=0
gpgkey=file:///usr/share/pki/rpm-gpg/RPM-GPG-KEY-fedora-45-primary
skip_if_unavailable=0
enabled=1
EOF
note "pins hold: $FEDORA_GA_COMPOSE and $FEDORA_UPDATES_COMPOSE (repomd.xml SHA-256 as pinned), key $FEDORA_KEY_FPR"
note "sandbox tree written to $out"
