#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Reproducibility: build the image twice from the same commit, pins and keys, in two fresh output directories, and
# compare. Run as root on the build machine (it calls build.sh twice; about twice the build time).
#
#   sudo appliance/scripts/repro-check.sh --keys <dir> [--profile ...]
#
# Writes appliance/mkosi.output/repro-report.txt: for each artifact, identical or not; for the /usr partition the
# dm-verity root hash (which covers every byte of /usr), compared first. With diffoscope installed, the differences
# of each differing artifact are written beside it. What is known to differ, and why: appliance/SUPPLY-CHAIN.md,
# "Reproducibility".
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$0")/lib.sh"
need sha256sum
[ "$(id -u)" = 0 ] || die "run as root"

work="$(mktemp -d /var/tmp/purser-repro.XXXXXX)"
for run in 1 2; do
    note "build $run of 2"
    rm -rf "$APPLIANCE_DIR/mkosi.output"
    "$APPLIANCE_DIR/scripts/build.sh" "$@"
    mv "$APPLIANCE_DIR/mkosi.output" "$work/$run"
done
mkdir -p "$APPLIANCE_DIR/mkosi.output"
report="$APPLIANCE_DIR/mkosi.output/repro-report.txt"
{
    echo "Purser appliance reproducibility check, $(date -u +%FT%TZ), commit $(git -C "$REPO_DIR" rev-parse HEAD)"
    echo
    r1="$(cat "$work/1/"*.roothash 2>/dev/null || true)"
    r2="$(cat "$work/2/"*.roothash 2>/dev/null || true)"
    if [ -n "$r1" ] && [ "$r1" = "$r2" ]; then
        echo "SAME     /usr dm-verity root hash $r1 (every byte of /usr is identical)"
    else
        echo "DIFFERS  /usr dm-verity root hash: $r1 vs $r2"
    fi
    echo
    (cd "$work/1" && find . -maxdepth 1 -type f -printf '%f\n' | LC_ALL=C sort) | while read -r f; do
        if [ ! -f "$work/2/$f" ]; then
            echo "MISSING  $f (only in build 1)"
        elif cmp -s "$work/1/$f" "$work/2/$f"; then
            echo "SAME     $f $(sha256_of "$work/1/$f")"
        else
            echo "DIFFERS  $f"
            if command -v diffoscope >/dev/null 2>&1; then
                diffoscope --text "$work/$f.diffoscope.txt" "$work/1/$f" "$work/2/$f" >/dev/null 2>&1 || true
                echo "         diffoscope: $work/$f.diffoscope.txt"
            fi
        fi
    done
} | tee "$report"
note "report: $report (both builds kept in $work)"
