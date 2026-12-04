#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Secure Boot enrolment files for the owner's own keys, made on the OFFLINE machine (appliance/KEYS.md, part 3).
# Only public certificates go into the .auth files; the PK and KEK private keys sign them here and never leave.
#
#   appliance/scripts/make-sb-auth.sh --mode dedicated|dual-boot --keys <dir> --out <dir> [--firmware-dump <dir>]
#                                     [--keep-microsoft-uefi-ca]
#
#   dedicated   PK, KEK and db hold the owner's certificates only. With --keep-microsoft-uefi-ca, Microsoft's
#               "UEFI CA" (third-party: option ROMs of add-in devices) is kept in db: needed only if the firmware
#               loads an option ROM signed by it (check the TPM event log first, KEYS.md part 3).
#   dual-boot   The owner's PK and KEK; db = the owner's db certificate AND the firmware's existing db entries that
#               Windows needs (Microsoft Windows Production PCA 2011 / Windows UEFI CA 2023), taken from
#               --firmware-dump (efi-readvar output saved from this machine before Setup Mode, KEYS.md part 3). KEK
#               keeps Microsoft's KEK so Windows Update can still deliver dbx revocations.
#
# Output: <out>/{PK,KEK,db}.auth for systemd-boot's manual enrolment (copy to the ESP's /loader/keys/purser/), and
# <out>/{PK,KEK,db}.esl for inspection. The keys directory holds PK.key PK.crt KEK.key KEK.crt db.crt.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need cert-to-efi-sig-list sign-efi-sig-list openssl uuidgen

mode="" keys="" out="" dump="" keep_ms_uefi=0
while [ $# -gt 0 ]; do
    case "$1" in
        --mode) mode="${2:?}"; shift 2 ;;
        --keys) keys="${2:?}"; shift 2 ;;
        --out) out="${2:?}"; shift 2 ;;
        --firmware-dump) dump="${2:?}"; shift 2 ;;
        --keep-microsoft-uefi-ca) keep_ms_uefi=1; shift ;;
        *) die "unknown option $1" ;;
    esac
done
case "$mode" in dedicated|dual-boot) ;; *) die "--mode dedicated|dual-boot is required" ;; esac
if [ -z "$keys" ] || [ -z "$out" ]; then die "--keys and --out are required"; fi
for f in PK.key KEK.key; do check_secret_file "$keys/$f"; done
for f in PK.crt KEK.crt db.crt; do [ -f "$keys/$f" ] || die "$keys/$f is missing"; done
mkdir -p "$out"

guid="$(cat "$keys/owner-guid.txt" 2>/dev/null || true)"
if [ -z "$guid" ]; then
    guid="$(uuidgen --random)"
    echo "$guid" >"$keys/owner-guid.txt"
fi
ts="$(date -u +'%Y-%m-%d %H:%M:%S')"

cert-to-efi-sig-list -g "$guid" "$keys/PK.crt" "$out/PK.esl"
cert-to-efi-sig-list -g "$guid" "$keys/KEK.crt" "$out/KEK.esl"
cert-to-efi-sig-list -g "$guid" "$keys/db.crt" "$out/db.esl"

if [ "$mode" = dual-boot ]; then
    [ -n "$dump" ] || die "dual-boot needs --firmware-dump <dir> with db.esl and KEK.esl saved from this machine (KEYS.md part 3)"
    for f in db.esl KEK.esl; do [ -s "$dump/$f" ] || die "$dump/$f is missing or empty"; done
    # Keep the firmware's own entries (Microsoft's Windows and, if present, its third-party CA) and add ours.
    cat "$dump/KEK.esl" >>"$out/KEK.esl"
    cat "$dump/db.esl" >>"$out/db.esl"
    note "dual-boot: Microsoft's KEK and db entries kept from $dump; the owner's KEK and db added"
    note "after enrolment, turn OFF 'Allow Microsoft 3rd Party UEFI CA' in the firmware unless an option ROM needs it"
elif [ "$keep_ms_uefi" = 1 ]; then
    ms="$APPLIANCE_DIR/pins/microsoft-uefi-ca.esl"
    [ -s "$ms" ] || die "--keep-microsoft-uefi-ca needs $ms (export it from the firmware's db, KEYS.md part 3)"
    cat "$ms" >>"$out/db.esl"
    note "dedicated: Microsoft's third-party UEFI CA kept in db for option ROMs"
fi

# PK signs itself and KEK; KEK signs db (the UEFI authenticated-variable chain).
sign-efi-sig-list -t "$ts" -g "$guid" -k "$keys/PK.key" -c "$keys/PK.crt" PK "$out/PK.esl" "$out/PK.auth"
sign-efi-sig-list -t "$ts" -g "$guid" -k "$keys/PK.key" -c "$keys/PK.crt" KEK "$out/KEK.esl" "$out/KEK.auth"
sign-efi-sig-list -t "$ts" -g "$guid" -k "$keys/KEK.key" -c "$keys/KEK.crt" db "$out/db.esl" "$out/db.auth"
note "wrote $out/{PK,KEK,db}.auth (public; copy to the ESP's /loader/keys/purser/)"
