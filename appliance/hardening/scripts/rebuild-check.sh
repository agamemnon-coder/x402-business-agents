#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Rebuild a published Purser OS release from source and compare it with what was published
# (appliance/hardening/src/rebuild.ts; docs/security/purser-os-hardening.md, 13). Run as root on a build machine with KVM.
#
#   sudo appliance/hardening/scripts/rebuild-check.sh --release <dir with the release's files> --keys <rebuilder keys>
#
# 1. The release's SHA256SUMS must carry the release key's signature (purser-update-verify --metadata): a rebuild of
#    something nobody signed proves nothing.
# 2. Its manifest names the source commit; that commit is checked out in a fresh worktree.
# 3. build.sh builds it with the rebuilder's own signing keys, and the owner's PUBLIC certificates where a public key
#    ends up inside /usr (the PCR policy key: pcr.crt, published with each release). Signing keys never leave the
#    owner, so the signed artifacts are expected to differ; the unsigned ones, above all the /usr verity root hash,
#    must not.
# 4. rebuild-compare classifies each file; the report goes to <release dir>/rebuild-report.json. Exit 0 only when
#    everything that must match does (then, and only then, the CI job attests the release's SHA256SUMS and each file
#    that came out the same: <release dir>/attested.sha256).
set -euo pipefail
. "$(dirname "$0")/../../scripts/lib.sh"
need git jq sha256sum
rel="" keys=""
while [ $# -gt 0 ]; do case "$1" in --release) rel="$(abspath "$2")"; shift 2 ;; --keys) keys="$(abspath "$2")"; shift 2 ;; *) die "usage: rebuild-check.sh --release <dir> --keys <dir>" ;; esac; done
[ -f "$rel/SHA256SUMS" ] && [ -d "$keys" ] || die "usage: rebuild-check.sh --release <dir> --keys <dir>"
# The committed release key, as OpenSSL reads it: a fresh checkout has no build inputs yet.
key="$(mktemp)"
trap 'rm -f "$key"' EXIT
(cd "$REPO_DIR" && node scripts/appliance-pq-sign.ts spki --key "$APPLIANCE_DIR/pins/appliance-release-key.pub") >"$key" || die "no committed release key"
PURSER_RELEASE_KEY="$key" PURSER_UPDATE_FRESHNESS=/nonexistent \
    "$APPLIANCE_DIR/mkosi.extra/usr/libexec/purser/purser-update-verify" --metadata "$rel" >/dev/null ||
    die "the release's SHA256SUMS is not signed by the release key: nothing to compare"
manifest="$(find "$rel" -maxdepth 1 -name 'purser-appliance_*.image.json' | head -1)"
commit="$(jq -r .source_commit "$manifest")"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || die "the manifest names no clean source commit"
[ -f "$rel/pcr.crt" ] && cp "$rel/pcr.crt" "$keys/pcr.crt"
work="$(mktemp -d /var/tmp/purser-rebuild.XXXXXX)"
trap 'rm -f "$key"; git -C "$REPO_DIR" worktree remove --force "$work/src" 2>/dev/null || true; rm -rf "$work"' EXIT
git -C "$REPO_DIR" worktree add --detach "$work/src" "$commit" >/dev/null
(cd "$work/src" && npm ci --ignore-scripts --no-audit --no-fund >/dev/null && sudo -E appliance/scripts/build.sh --keys "$keys")
cp "$work/src/appliance/mkosi.output/SHA256SUMS" "$rel/SHA256SUMS.rebuilt"
"$REPO_DIR/node_modules/.bin/tsx" "$REPO_DIR/appliance/hardening/bin/purser-hardening.ts" rebuild-compare --published "$rel/SHA256SUMS" --rebuilt "$rel/SHA256SUMS.rebuilt" \
    --attest "$rel/attested.sha256" >"$rel/rebuild-report.json" && ok=1 || ok=0
jq '{reproduced, differs, missing}' "$rel/rebuild-report.json"
[ "$ok" = 1 ] || die "not reproduced: see $rel/rebuild-report.json (appliance/SUPPLY-CHAIN.md, Reproducibility)"
note "reproduced: every unsigned artifact, the /usr verity root hash first, is identical"
