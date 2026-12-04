#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Install a signed appliance image onto the ThinkPad's NVMe disk, from a Fedora live USB (appliance/INSTALL.md, part C).
#
#   sudo appliance/scripts/install.sh --mode dedicated --disk /dev/nvme0n1 --release <dir> --sb-auth <dir>
#   sudo appliance/scripts/install.sh --mode dual-boot --disk /dev/nvme0n1 --release <dir> --sb-auth <dir> \
#        --gpt-backup <file on another medium>
#
#   dedicated   The whole disk becomes the appliance: every partition (Windows included) is removed. It asks you to
#               type the disk's model and size back before anything is written.
#   dual-boot   Windows stays. The appliance gets its OWN ESP (label purser-esp) and its slots in the disk's free space;
#               no existing partition is moved, resized or formatted. Shrink Windows from Windows first (Disk
#               Management), suspend BitLocker, back the GPT up (--gpt-backup, refused inside the disk being changed).
#
# Before anything is written, the release is verified: SLH-DSA over SHA256SUMS (the committed public key), HSS/LMS too
# once its key is pinned (appliance/pins/appliance-hss-key.pub), then every
# file's SHA-256, and the manifest must not be DEV, dirty or placeholder. The state partition is NOT made here: the
# initrd makes it at the first boot of the installed system, so it is sealed to the TPM in the installed boot chain,
# not the live USB's.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need systemd-repart sfdisk sgdisk zstd jq node efibootmgr findmnt lsblk

mode="" disk="" release="" sbauth="" gptbackup=""
while [ $# -gt 0 ]; do
    case "$1" in
        --mode) mode="${2:?}"; shift 2 ;;
        --disk) disk="${2:?}"; shift 2 ;;
        --release) release="${2:?}"; shift 2 ;;
        --sb-auth) sbauth="${2:?}"; shift 2 ;;
        --gpt-backup) gptbackup="${2:?}"; shift 2 ;;
        *) die "unknown option $1" ;;
    esac
done
[ "$(id -u)" = 0 ] || die "run as root"
case "$mode" in dedicated|dual-boot) ;; *) die "--mode dedicated|dual-boot is required" ;; esac
[ -b "$disk" ] || die "--disk $disk is not a block device"
[ -d "$release" ] || die "--release <dir> (the signed build output) is required"
for f in PK.auth KEK.auth db.auth; do [ -s "$sbauth/$f" ] || die "--sb-auth: $sbauth/$f is missing (appliance/KEYS.md, part 3)"; done
findmnt -rno SOURCE | grep -q "^$disk" && die "$disk has mounted partitions: boot the Fedora live USB, not the installed system"

# 1. The release is the owner's, unchanged, and a release build.
(cd "$REPO_DIR" && node scripts/appliance-pq-sign.ts verify "$release/SHA256SUMS" "$release/SHA256SUMS.slh-dsa.sig" \
    --key "$APPLIANCE_DIR/pins/appliance-release-key.pub") || die "the release's post-quantum signature does not verify"
# The second post-quantum signature (HSS/LMS, RFC 8554, SP 800-208), required once its key is pinned: both must verify.
if [ -f "$APPLIANCE_DIR/pins/appliance-hss-key.pub" ]; then
    [ -f "$release/SHA256SUMS.hss.sig" ] || die "an HSS key is pinned: the release needs SHA256SUMS.hss.sig too"
    (cd "$REPO_DIR" && npx --no-install tsx scripts/lms-sign.ts verify "$release/SHA256SUMS" "$release/SHA256SUMS.hss.sig" \
        --key "$APPLIANCE_DIR/pins/appliance-hss-key.pub" --context appliance-image) || die "the release's HSS/LMS signature does not verify"
fi
(cd "$release" && sha256sum --strict --check --quiet SHA256SUMS) || die "a release file does not match SHA256SUMS"
manifest="$(find "$release" -maxdepth 1 -name 'purser-appliance_*.image.json' | head -1)"
jq -e '(.placeholders | not) and (.source_commit | test("-(dirty|DEV)") | not)' "$manifest" >/dev/null ||
    die "$(basename "$manifest") is not a release build"
version="$(jq -r .version "$manifest")"
base="purser-appliance_$version"

# 2. The split partitions, decompressed into RAM.
work="$(mktemp -d /run/purser-install.XXXXXX)"
trap 'rm -rf "$work"' EXIT
one() { # one <glob>: exactly one file
    local m
    m=$(find "$release" -maxdepth 1 -name "$1" | head -2)
    [ "$(printf '%s\n' "$m" | grep -c .)" = 1 ] || die "expected exactly one $1 in $release"
    printf '%s' "$m"
}
for part in esp "usr-x86-64-verity-sig" "usr-x86-64-verity" "usr-x86-64"; do
    case "$part" in
        esp) f="$(one "$base.esp.raw*")" ;;
        *) f="$(one "$base.$part.*.raw*")" ;;
    esac
    case "$f" in *.zst) zstd -q -d -o "$work/$part.raw" "$f" ;; *) cp "$f" "$work/$part.raw" ;; esac
done

# 3. The disk, said back by the owner.
lsblk -o NAME,SIZE,TYPE,FSTYPE,PARTLABEL,MODEL "$disk"
model="$(lsblk -dno MODEL "$disk" | xargs)"
if [ "$mode" = dedicated ]; then
    echo "DEDICATED: every partition above, Windows included, will be destroyed."
    read -r -p "Type the disk model exactly ($model) to go on: " typed
    [ "$typed" = "$model" ] || die "not confirmed"
    empty=force
else
    [ -n "$gptbackup" ] || die "dual-boot needs --gpt-backup <file> on another medium"
    case "$(findmnt -no SOURCE --target "$(dirname "$gptbackup")")" in "$disk"*) die "the GPT backup must not be on $disk" ;; esac
    sgdisk --backup="$gptbackup" "$disk" >/dev/null
    note "GPT backed up to $gptbackup (restore: sgdisk --load-backup=$gptbackup $disk)"
    lsblk -no PARTTYPE "$disk" | grep -qi "c12a7328-f81f-11d2-ba4b-00a0c93ec93b" || die "no existing ESP: is this really the Windows disk?"
    if lsblk -no FSTYPE "$disk" | grep -q BitLocker; then
        read -r -p "BitLocker is on. Is it SUSPENDED (manage-bde -protectors -disable C: -RebootCount 3) and is its recovery key saved off this machine? [yes] " a
        [ "$a" = yes ] || die "suspend BitLocker and save its recovery key first (appliance/INSTALL.md, step C2)"
    fi
    echo "DUAL-BOOT: no existing partition is touched; new partitions go into the free space only."
    read -r -p "Type yes to go on: " a
    [ "$a" = yes ] || die "not confirmed"
    empty=refuse
fi

# 4. The partitions, by systemd-repart: the appliance's ESP and slot A copied block for block, slot B empty. In
# dual-boot mode the first definition matches Windows's ESP and leaves it alone, so the second makes a new one.
defs="$work/repart.d"
mkdir -p "$defs"
if [ "$mode" = dual-boot ]; then
    printf '[Partition]\nType=esp\n' >"$defs/00-windows-esp.conf"
fi
printf '[Partition]\nType=esp\nLabel=purser-esp\nCopyBlocks=%s\nSizeMinBytes=1G\nSizeMaxBytes=1G\n' "$work/esp.raw" >"$defs/01-purser-esp.conf"
printf '[Partition]\nType=usr-verity-sig\nLabel=%s_verity_sig\nCopyBlocks=%s\n' "$base" "$work/usr-x86-64-verity-sig.raw" >"$defs/10-usr-verity-sig.conf"
printf '[Partition]\nType=usr-verity\nLabel=%s_verity\nCopyBlocks=%s\nSizeMinBytes=256M\nSizeMaxBytes=256M\n' "$base" "$work/usr-x86-64-verity.raw" >"$defs/11-usr-verity.conf"
printf '[Partition]\nType=usr\nLabel=%s\nCopyBlocks=%s\nSizeMinBytes=6G\nSizeMaxBytes=6G\n' "$base" "$work/usr-x86-64.raw" >"$defs/12-usr.conf"
printf '[Partition]\nType=usr-verity-sig\nLabel=_empty\n' >"$defs/20-usr-verity-sig.conf"
printf '[Partition]\nType=usr-verity\nLabel=_empty\nSizeMinBytes=256M\nSizeMaxBytes=256M\n' >"$defs/21-usr-verity.conf"
printf '[Partition]\nType=usr\nLabel=_empty\nSizeMinBytes=6G\nSizeMaxBytes=6G\n' >"$defs/22-usr.conf"
systemd-repart --dry-run=yes --empty="$empty" --definitions="$defs" "$disk"
read -r -p "That is the plan above. Type yes to write it: " a
[ "$a" = yes ] || die "not confirmed"
systemd-repart --dry-run=no --empty="$empty" --definitions="$defs" "$disk"
udevadm settle

# 5. The owner's Secure Boot keys onto the appliance's ESP, for systemd-boot's manual enrolment (KEYS.md part 3).
esp_dev="$(lsblk -lnpo NAME,PARTLABEL "$disk" | awk '$2 == "purser-esp" {print $1}')"
[ -b "$esp_dev" ] || die "the appliance's ESP was not found after partitioning"
mnt="$work/esp"
mkdir -p "$mnt"
mount "$esp_dev" "$mnt"
install -d "$mnt/loader/keys/purser"
install -m 0644 "$sbauth/PK.auth" "$sbauth/KEK.auth" "$sbauth/db.auth" "$mnt/loader/keys/purser/"
umount "$mnt"
partnum="$(cat "/sys/class/block/$(basename "$esp_dev")/partition")"

# 6. A firmware boot entry for the appliance's own ESP (dual-boot: Windows Boot Manager keeps its own).
efibootmgr --create --disk "$disk" --part "$partnum" --label "Purser appliance" --loader '\EFI\systemd\systemd-bootx64.efi' >/dev/null
# The installed system finds its mode itself at first boot (a Windows partition on the disk means dual-boot).
note "installed $base ($mode). Next: appliance/INSTALL.md part C, step C5 (firmware: Setup Mode, enrol keys, lock)."
