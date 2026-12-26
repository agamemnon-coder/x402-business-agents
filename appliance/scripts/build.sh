#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Build the Purser Security appliance image: pinned inputs, signed UKI, signed dm-verity /usr, SBOM, manifest.
# Run as root on the owner's Fedora build machine (appliance/INSTALL.md, part B). Never in CI: it needs the keys.
#
#   sudo appliance/scripts/build.sh --keys <dir> [--profile research-sandbox] [--profile ai-reader]
#                                   [--profile remote-admin|phone-passkey] [--write-lock] [--allow-placeholders]
#   sudo appliance/scripts/build.sh --dev-keys ...    throwaway keys, for a VM test only; the image says DEV
#
# <dir> holds db.key db.crt verity.key verity.crt pcr.key pcr.crt (appliance/KEYS.md): on the owner's encrypted key
# medium, mounted only for the build, never inside a git working tree. Instead of a .key file, a PKCS#11 URI can be
# given in <dir>/db.key.uri etc. (a YubiKey or Nitrokey HSM holding the key).
#
# Output: appliance/mkosi.output/ with the disk image, its split partitions and UKI, the package manifest,
# purser-appliance_<v>.cdx.json (CycloneDX SBOM), purser-appliance_<v>.image.json (the image manifest) and SHA256SUMS
# over all of them. The post-quantum signature over SHA256SUMS is made afterwards, offline: sign-release.sh.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
load_pins
need mkosi git jq sha256sum gpg curl

keys="" dev=0 write_lock=0 placeholders=0
profiles=()
while [ $# -gt 0 ]; do
    case "$1" in
        --keys) keys="${2:?--keys needs a directory}"; shift 2 ;;
        --dev-keys) dev=1; shift ;;
        --profile) profiles+=("${2:?--profile needs a name}"); shift 2 ;;
        --write-lock) write_lock=1; shift ;;
        --allow-placeholders) placeholders=1; shift ;;
        *) die "unknown option $1 (see the comment at the top of appliance/scripts/build.sh)" ;;
    esac
done
[ "$(id -u)" = 0 ] || die "run as root (mkosi needs loop devices and to own the image's files)"
for p in "${profiles[@]}"; do
    case "$p" in research-sandbox|ai-reader|remote-admin|npu-triage|platform-passkeys|phone-passkey) ;; *) die "unknown profile $p" ;; esac
done

# 1. The builder is the pinned one.
got="$(mkosi --version | awk '{print $2}')"
[ "$got" = "$MKOSI_VERSION" ] || die "mkosi $got, pinned $MKOSI_VERSION (appliance/INSTALL.md, step B2)"

# 2. The source is a clean commit, recorded in the image.
cd "$REPO_DIR"
commit="$(git rev-parse HEAD)"
dirty=""
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    [ "${PURSER_ALLOW_DIRTY:-0}" = 1 ] || die "the working tree has uncommitted changes: commit them, or PURSER_ALLOW_DIRTY=1 (the image is then marked dirty)"
    dirty="-dirty"
fi

# 3. The components another work stream builds must be present, or the build stops with the contract's section.
"$APPLIANCE_DIR/scripts/check-components.sh" "${profiles[@]}" || {
    [ "$placeholders" = 1 ] || die "components missing (above). For a test image only: --allow-placeholders (it boots, the self-check fails, and it says PLACEHOLDER)"
    note "WARNING: building with placeholders: this image is for testing and refuses to pass purser-boot-check"
}

# 4. Pins: Fedora composes and key, then the other inputs.
"$APPLIANCE_DIR/scripts/verify-pins.sh" "$INPUTS_DIR/sandbox-tree"
fetch_args=()
for p in "${profiles[@]}"; do [ "$p" = research-sandbox ] && fetch_args=(--sandbox); done
"$APPLIANCE_DIR/scripts/fetch-inputs.sh" "${fetch_args[@]}"

# 5. Keys.
key_args=()
if [ "$dev" = 1 ]; then
    [ -z "$keys" ] || die "--keys and --dev-keys are exclusive"
    keys="$(mktemp -d /run/purser-devkeys.XXXXXX)"
    trap 'rm -rf "$keys"' EXIT
    for k in db verity pcr; do
        openssl req -new -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=Purser appliance DEV $k key (never install)/" \
            -keyout "$keys/$k.key" -out "$keys/$k.crt" 2>/dev/null
        chmod 0600 "$keys/$k.key"
    done
    dirty="$dirty-DEV"
    note "WARNING: throwaway keys in $keys (deleted on exit): a DEV image, for a VM only"
fi
[ -n "$keys" ] || die "--keys <dir> is required (appliance/KEYS.md)"
for k in db verity pcr; do
    [ -f "$keys/$k.crt" ] || die "$keys/$k.crt is missing"
    if [ -f "$keys/$k.key.uri" ]; then
        uri="$(cat "$keys/$k.key.uri")"
        case "$k" in
            db) key_args+=(--secure-boot-key="$uri" --secure-boot-key-source=provider:pkcs11) ;;
            verity) key_args+=(--verity-key="$uri" --verity-key-source=provider:pkcs11) ;;
            pcr) key_args+=(--sign-expected-pcr-key="$uri" --sign-expected-key-source=provider:pkcs11) ;;
        esac
    else
        [ "$dev" = 1 ] || check_secret_file "$keys/$k.key"
        case "$k" in
            db) key_args+=(--secure-boot-key="$keys/db.key") ;;
            verity) key_args+=(--verity-key="$keys/verity.key") ;;
            pcr) key_args+=(--sign-expected-pcr-key="$keys/pcr.key") ;;
        esac
    fi
done
key_args+=(--secure-boot-certificate="$keys/db.crt" --verity-certificate="$keys/verity.crt"
    --sign-expected-pcr-certificate="$keys/pcr.crt")
if [ "$dev" = 1 ] && [ ! -f "$keys/crx.pem" ]; then
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$keys/crx.pem" 2>/dev/null
    chmod 0600 "$keys/crx.pem"
fi
# The public keys the running system checks against: the PCR 11 policy key (first boot's cryptenroll) and the
# post-quantum release key (purser-update). The release key is the owner's committed public key; a DEV build makes
# a throwaway one so a DEV image can never accept a real release.
openssl x509 -in "$keys/pcr.crt" -pubkey -noout >"$INPUTS_DIR/tpm2-pcr-public-key.pem"
release_pub="$APPLIANCE_DIR/pins/appliance-release-key.pub"
if [ "$dev" = 1 ]; then
    release_pub="$keys/appliance-release-key.pub"
    (cd "$REPO_DIR" && node scripts/appliance-pq-sign.ts keygen --out "$keys/appliance-release.secret" --pub "$release_pub" >/dev/null)
fi
[ -f "$release_pub" ] || die "appliance/pins/appliance-release-key.pub is missing: make the release key first (appliance/KEYS.md, part 2)"
(cd "$REPO_DIR" && node scripts/appliance-pq-sign.ts spki --key "$release_pub") >"$INPUTS_DIR/appliance-release-key.pem"
# The same key in its own format, for the programs that check without OpenSSL (the timestamp and targets, the Updates centre).
cp "$release_pub" "$INPUTS_DIR/appliance-release-key.pub"
# The second post-quantum release key (HSS/LMS), once the owner pinned one: purser-update-verify then requires its
# signature too (purser-hss-verify). A DEV build pins none.
rm -f "$INPUTS_DIR/appliance-hss-key.pub"
if [ "$dev" != 1 ] && [ -f "$APPLIANCE_DIR/pins/appliance-hss-key.pub" ]; then
    cp "$APPLIANCE_DIR/pins/appliance-hss-key.pub" "$INPUTS_DIR/appliance-hss-key.pub"
fi
"$APPLIANCE_DIR/scripts/prepare-artifacts.sh" "$keys" "${profiles[@]}"
# Purser OS hardening (appliance/hardening/): hardened_malloc, the DisposableVM image, its bundle and timestamp keys.
"$APPLIANCE_DIR/hardening/scripts/build-inputs.sh"
"$APPLIANCE_DIR/hardening/scripts/prepare.sh" "$keys" "$dev"
for p in "${profiles[@]}"; do
    # The sandbox's VM image: its own mkosi build from the same pinned composes (research-sandbox/vm/).
    [ "$p" = research-sandbox ] && "$APPLIANCE_DIR/research-sandbox/vm/build-vm.sh"
done

# 6. Build.
profile_list="$(IFS=,; echo "${profiles[*]:-}")"
profile_args=()
[ -z "$profile_list" ] || profile_args=(--profile="$profile_list")
cd "$APPLIANCE_DIR"
mkosi --force \
    "${profile_args[@]}" \
    --sandbox-tree="$INPUTS_DIR/sandbox-tree" \
    --tools-tree-sandbox-tree="$INPUTS_DIR/sandbox-tree" \
    --environment=PURSER_COMMIT="$commit$dirty" \
    --environment=PURSER_ALLOW_PLACEHOLDERS="$placeholders" \
    "${key_args[@]}" \
    build

version="$(cat "$APPLIANCE_DIR/mkosi.version")"
out="$APPLIANCE_DIR/mkosi.output"
base="purser-appliance_$version"

# 7. The package lock: the exact NEVRA set must be the committed one (pins/packages.lock).
lock="$APPLIANCE_DIR/pins/packages.lock"
jq -r '.packages[] | "\(.name) \(.version) \(.architecture)"' "$out/$base.manifest" | LC_ALL=C sort >"$out/$base.packages"
if [ "$write_lock" = 1 ]; then
    cp "$out/$base.packages" "$lock"
    note "wrote $lock: review it and commit it (git diff shows every package that changed)"
elif [ ! -f "$lock" ]; then
    die "no pins/packages.lock yet: run once with --write-lock, review, commit (appliance/SUPPLY-CHAIN.md)"
elif ! diff -u "$lock" "$out/$base.packages"; then
    die "the image's packages differ from pins/packages.lock (diff above): the pinned composes resolved differently"
fi

# 8. The SBOM and the image manifest. PURSER_CHANNEL=candidate marks a candidate release (a device takes it only when
#    Settings, Updates allows candidates; purser-update-verify checks it).
case "${PURSER_CHANNEL:-stable}" in stable | candidate) ;; *) die "PURSER_CHANNEL must be stable or candidate" ;; esac
"$APPLIANCE_DIR/scripts/sbom.sh" "$out" "$base"
# The OS's keys and algorithms at this commit (npm run os:cbom; test/os-cbom.test.ts holds it to the files that set them).
cp "$REPO_DIR/docs/security/os-cbom.json" "$out/$base.cbom.json"
jq -n \
    --arg schema "purser.appliance-image/v1" \
    --arg version "$version" \
    --arg commit "$commit$dirty" \
    --arg mkosi "$MKOSI_VERSION ($MKOSI_COMMIT)" \
    --arg ga "$FEDORA_GA_COMPOSE" --arg ga_repomd "$FEDORA_GA_REPOMD_SHA256" \
    --arg up "$FEDORA_UPDATES_COMPOSE" --arg up_repomd "$FEDORA_UPDATES_REPOMD_SHA256" \
    --arg profiles "$profile_list" \
    --arg placeholders "$placeholders" \
    --arg channel "${PURSER_CHANNEL:-stable}" \
    --arg svn "$(tr -d ' \n' <"$APPLIANCE_DIR/security-version")" \
    --arg sde "${SOURCE_DATE_EPOCH:-1796342400}" \
    --rawfile roothash "$out/$base.roothash" \
    --rawfile pcrs "$out/$base.pcrs" \
    --rawfile pcr_key "$INPUTS_DIR/tpm2-pcr-public-key.pem" \
    '{schema: $schema, version: $version, channel: $channel, security_version: ($svn | tonumber), source_commit: $commit, builder: $mkosi,
      fedora: {ga: {compose: $ga, repomd_sha256: $ga_repomd}, updates: {compose: $up, repomd_sha256: $up_repomd}},
      profiles: ($profiles | split(",") | map(select(. != ""))), placeholders: ($placeholders == "1"),
      source_date_epoch: ($sde | tonumber), usr_roothash: ($roothash | rtrimstr("\n")),
      pcr_public_key: $pcr_key, expected_pcrs: ($pcrs | fromjson)}' >"$out/$base.image.json"

# 9. SHA256SUMS over every artifact (sysupdate's and purser-update's manifest; the PQ signature signs this file).
(cd "$out" && find . -maxdepth 1 -type f -name "$base*" ! -name '*.SHA256SUMS' -printf '%f\n' | LC_ALL=C sort |
    xargs sha256sum >SHA256SUMS)
note "built $base from $commit$dirty: $out (next, offline: appliance/scripts/sign-release.sh)"
