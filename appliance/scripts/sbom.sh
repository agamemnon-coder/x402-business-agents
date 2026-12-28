#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# The image's SBOM, CycloneDX 1.6 JSON: every RPM (from the image's own rpm database, read by Trivy from the /usr
# partition) plus the components built from source (Rosenpass, Purser's own, Firecracker and Claude Code in the
# sandbox profile), each with its pinned version or commit.
#
#   appliance/scripts/sbom.sh <output dir> <image base name>
#
# Trivy runs offline (--offline-scan, --skip-db-update): it only lists what is installed; no vulnerability database is
# fetched or claimed here (the vulnerability report is a separate step, appliance/SUPPLY-CHAIN.md).
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
load_pins
need trivy jq systemd-dissect

out="${1:?usage: sbom.sh <output dir> <image base name>}"
base="${2:?usage: sbom.sh <output dir> <image base name>}"
raw="$out/$base.raw"
[ -f "$raw" ] || raw="$out/$base.raw.zst"
[ -f "$raw" ] || die "no disk image $out/$base.raw[.zst]"

mnt="$(mktemp -d)"
tmp="$(mktemp -d)"
trap 'systemd-dissect --umount --rmdir "$mnt" 2>/dev/null || true; rm -rf "$tmp"' EXIT
if [ "${raw%.zst}" != "$raw" ]; then
    zstd -q -d -o "$tmp/image.raw" "$raw"
    raw="$tmp/image.raw"
fi
# Read-only, verity checked: the SBOM describes exactly the signed /usr.
systemd-dissect --read-only --mount --mkdir "$raw" "$mnt"

trivy rootfs --offline-scan --skip-db-update --skip-java-db-update --format cyclonedx --output "$tmp/rpms.cdx.json" "$mnt"

commit="$(cat "$mnt/usr/lib/purser/source-commit" 2>/dev/null || echo unknown)"
jq --arg version "$base" --arg rp "$ROSENPASS_TAG" --arg rpc "$ROSENPASS_COMMIT" --arg commit "$commit" \
    --arg fc "$FIRECRACKER_VERSION" --arg fcsha "$FIRECRACKER_BIN_SHA256" \
    --arg cc "$CLAUDE_CODE_VERSION" --arg ccint "$CLAUDE_CODE_LINUX_X64_INTEGRITY" \
    --argjson sandbox "$([ -d "$mnt/usr/lib/purser/sandbox" ] && echo true || echo false)" \
    '.metadata.component = {type: "operating-system", name: "purser-appliance", version: $version,
        description: "Purser Security appliance (Fedora 45 base, mkosi). Test money only."}
     | .components += [
        {type: "application", name: "rosenpass", version: $rp, purl: "pkg:github/rosenpass/rosenpass@\($rpc)",
         externalReferences: [{type: "vcs", url: "https://github.com/rosenpass/rosenpass"}]},
        {type: "application", name: "purser-node-linux", version: $commit,
         purl: "pkg:github/agamemnon-coder/x402-business-agents@\($commit)#node-linux"},
        {type: "application", name: "purser-pq-authenticator", version: $commit,
         purl: "pkg:github/agamemnon-coder/x402-business-agents@\($commit)#pq-authenticator"}
       ]
     | if $sandbox then .components += [
        {type: "application", name: "firecracker", version: $fc,
         hashes: [{alg: "SHA-256", content: $fcsha}],
         purl: "pkg:github/firecracker-microvm/firecracker@\($fc)"},
        {type: "application", name: "@anthropic-ai/claude-code", version: $cc,
         purl: "pkg:npm/%40anthropic-ai/claude-code@\($cc)", description: "inside the research sandbox VM image only"}
       ] else . end' "$tmp/rpms.cdx.json" >"$tmp/full.cdx.json"
# The same image gives the same bytes, so a second builder's bill can be compared (sbom-normalize.jq).
jq -f "$APPLIANCE_DIR/scripts/sbom-normalize.jq" "$tmp/full.cdx.json" >"$out/$base.cdx.json"
note "SBOM: $out/$base.cdx.json ($(jq '.components | length' "$out/$base.cdx.json") components)"
