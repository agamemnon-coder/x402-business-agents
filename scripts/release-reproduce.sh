#!/usr/bin/env bash
# Rebuilds a published release's source tarball from its tag and checks it is the same file, byte for byte, as the one
# on the GitHub release (docs/security/release-verification.md). The tarball is what release.yml publishes and what the
# SLSA Level 3 provenance names: `git archive --format=tar.gz` of the tag's commit, with the prefix
# x402-business-agents-<tag>/. git archive writes every entry with the commit's time, owner root, fixed modes and no
# compression timestamp, so the same commit gives the same bytes on any machine with the same git archive gzip (git's
# built-in gzip since git 2.38, at its default level).
#
#   scripts/release-reproduce.sh <tag> [<SHA256SUMS file>]
#
# Without a SHA256SUMS file it downloads the release's own (anonymous HTTPS, github.com). It builds the tarball twice,
# into a temporary directory outside the checkout, and exits 1 when the two builds differ or differ from the published
# hash. Read-only: it changes nothing in the checkout or on GitHub. Needs the tag in the local clone (git fetch --tags).
set -euo pipefail

TAG="${1:?usage: scripts/release-reproduce.sh <tag> [SHA256SUMS]}"
SUMS="${2:-}"
REPO="agamemnon-coder/x402-business-agents"
NAME="x402-business-agents-$TAG"

if ! printf '%s' "$TAG" | grep -Eq '^v[0-9A-Za-z._-]+$'; then echo "not a version tag: $TAG" >&2; exit 2; fi
commit="$(git rev-parse --verify "refs/tags/$TAG^{commit}")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ -z "$SUMS" ]; then
  SUMS="$work/SHA256SUMS"
  curl -fsSL --retry 3 -o "$SUMS" "https://github.com/$REPO/releases/download/$TAG/SHA256SUMS"
fi
published="$(awk -v f="$NAME.tar.gz" '$2 == f || $2 == "*" f { print $1 }' "$SUMS")"
if ! printf '%s' "$published" | grep -Eq '^[0-9a-f]{64}$'; then echo "no SHA-256 for $NAME.tar.gz in $SUMS" >&2; exit 2; fi

# The release job's command (release.yml, "Source tarball"), run twice.
for n in 1 2; do
  git archive --format=tar.gz --prefix="$NAME/" -o "$work/$n.tar.gz" "$commit"
done
first="$(sha256sum "$work/1.tar.gz" | cut -d' ' -f1)"
second="$(sha256sum "$work/2.tar.gz" | cut -d' ' -f1)"

echo "tag:              $TAG (commit $commit)"
echo "git:              $(git version)"
echo "published SHA-256: $published"
echo "rebuild 1:        $first"
echo "rebuild 2:        $second"
if [ "$first" != "$second" ]; then echo "NOT REPRODUCIBLE: two local builds differ" >&2; exit 1; fi
if [ "$first" != "$published" ]; then echo "NOT REPRODUCIBLE: the rebuild is not the published tarball" >&2; exit 1; fi
echo "REPRODUCED: $NAME.tar.gz rebuilt from the tag is the published file, byte for byte"
