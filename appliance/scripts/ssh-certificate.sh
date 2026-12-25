#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# A certificate for one working session over SSH (remote-admin profile, P06-029), on the owner's own machine. The CA is
# a FIDO2 key too: each signature needs its touch and PIN, and no private key is on any disk.
#   Once:      ssh-keygen -t ed25519-sk -O resident -O verify-required -O application=ssh:purser-ca -f purser-ssh-ca
#              and purser-ssh-ca.pub to the appliance, at its console: /etc/purser/ssh-user-ca.pub (root, 0644)
#   Each time: appliance/scripts/ssh-certificate.sh purser-ssh-ca ~/.ssh/id_ed25519_sk.pub [hours, 1 to 8; default 1]
set -euo pipefail
die() { echo "ssh-certificate: $*" >&2; exit 1; }
[ $# -ge 2 ] && [ $# -le 3 ] || die "usage: ssh-certificate.sh <CA key> <the operator's sk public key> [hours]"
ca=$1; pub=$2; hours=${3:-1}
[[ $hours =~ ^[1-8]$ ]] || die "one to eight hours: the appliance refuses a longer certificate"
[ -f "$ca" ] || die "no CA key at $ca"
grep -Eq '^sk-ssh-ed25519@openssh\.com [A-Za-z0-9+/=]+' "$pub" || die "$pub is not a security key's public key (sk-ssh-ed25519)"
case "$pub" in *-cert.pub) die "give the key's own .pub, not a certificate";; esac
# Only a terminal: no forwarding, no other command options, and the key's touch and PIN at each login.
ssh-keygen -s "$ca" -I "operator-$(date -u +%Y%m%dT%H%M%SZ)" -n operator -V "-5m:+${hours}h" -O clear -O permit-pty -O verify-required "$pub"
echo "Valid for $hours hour(s): ${pub%.pub}-cert.pub. Then: ssh operator@10.73.0.2"
