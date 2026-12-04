#!/usr/bin/env bash
# Runs every Kani harness of the guard core, then each mutation (a cargo feature that removes one control), which must
# make its harness FAIL. Writes the record verified/guard-core/kani-record.json (docs/security/verified-core.md).
#
#   bash verified/guard-core/kani.sh            # all harnesses and mutations (about 30 minutes here)
#   bash verified/guard-core/kani.sh <harness> [<feature>:<harness>]...   # rerun some; merged into the record
#
# Needs: cargo install --locked kani-verifier && cargo kani setup. Each CBMC run is capped at KANI_MEM_KB of virtual
# memory (default 6 GB) so a shared machine is not starved; CARGO_BUILD_JOBS defaults to 2.
set -uo pipefail
cd "$(dirname "$0")"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
MEM_KB="${KANI_MEM_KB:-6000000}"
LOGS="${KANI_LOGS:-$(mktemp -d)}"
OUT="kani-record.json"

HARNESSES=(
  ok_only_when_the_signed_hash_is_the_terms_hash
  begin_needs_the_cfo_signature_above_the_limit
  never_ok_for_a_revoked_key
  never_ok_twice_for_one_bill
  a_stop_is_never_refused_by_time_or_notary
  only_runnable_statuses_go
  expired_never_begins
)
# feature:harness — with the feature, the harness must fail.
MUTATIONS=(
  mut_no_hash:ok_only_when_the_signed_hash_is_the_terms_hash
  mut_no_signature:begin_needs_the_cfo_signature_above_the_limit
  mut_no_revocation:never_ok_for_a_revoked_key
  mut_no_bill:never_ok_twice_for_one_bill
  mut_no_policy_exempt:a_stop_is_never_refused_by_time_or_notary
)
if [ $# -gt 0 ]; then
  HARNESSES=(); MUTATIONS=()
  for a in "$@"; do case "$a" in *:*) MUTATIONS+=("$a") ;; *) HARNESSES+=("$a") ;; esac; done
fi

# Runs one harness; prints "result seconds peak_rss_kb checks".
run() {
  local harness="$1" feature="$2" log="$LOGS/$1${2:+-$2}.log"
  local args=(kani --harness "$harness")
  [ -n "$feature" ] && args+=(--features "$feature")
  local start peak=0 rss
  start=$(date +%s)
  ( ulimit -v "$MEM_KB"; cargo "${args[@]}" >"$log" 2>&1 ) &
  local pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    rss=$(ps -C cbmc -o rss= 2>/dev/null | sort -n | tail -1)
    [ -n "$rss" ] && [ "$rss" -gt "$peak" ] && peak=$rss
    sleep 1
  done
  wait "$pid"
  local secs=$(( $(date +%s) - start )) result checks
  if grep -q "VERIFICATION:- SUCCESSFUL" "$log"; then result=verified
  elif grep -q "out of memory" "$log"; then result=out_of_memory
  elif grep -q "VERIFICATION:- FAILED" "$log"; then result=failed
  else result=error; fi
  checks=$(grep -oE "\*\* [0-9]+ of [0-9]+ failed" "$log" | tail -1 | grep -oE "[0-9]+ of [0-9]+" || true)
  echo "$result $secs $peak ${checks:-?}"
}

kani_version=$(cargo kani --version 2>/dev/null | head -1)
{
  echo "{"
  echo "  \"what\": \"Kani bounded model checking of verified/guard-core (src/proofs.rs). Written by verified/guard-core/kani.sh; never by hand.\","
  echo "  \"kani\": \"$kani_version\","
  echo "  \"machine\": \"$(nproc) vCPU, $(free -g | awk '/Mem:/ {print $2}') GiB RAM (shared), CBMC capped at $MEM_KB kB virtual\","
  echo "  \"date\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\","
  echo "  \"harnesses\": ["
  sep=""
  for h in "${HARNESSES[@]}"; do
    read -r result secs peak checks < <(run "$h" "")
    echo "    $sep{\"harness\": \"$h\", \"result\": \"$result\", \"seconds\": $secs, \"cbmc_peak_rss_kb\": $peak, \"failed_of_checks\": \"$checks\"}"
    echo "$h: $result in ${secs}s, CBMC peak ${peak} kB, failed: $checks" >&2
    sep=","
  done
  echo "  ],"
  echo "  \"mutations\": ["
  sep=""
  for m in "${MUTATIONS[@]}"; do
    f="${m%%:*}"; h="${m#*:}"
    read -r result secs peak checks < <(run "$h" "$f")
    # Caught only when Kani reports a failed check of this harness's own assertions (not a run that died).
    caught=$([ "$result" = failed ] && awk -v want="proofs::$h.assertion" '/^Check [0-9]+:/ { name = $3 } /Status: FAILURE/ && index(name, want) == 1 { hit = 1 } END { exit !hit }' "$LOGS/$h-$f.log" && echo true || echo false)
    echo "    $sep{\"feature\": \"$f\", \"harness\": \"$h\", \"result\": \"$result\", \"caught\": $caught, \"seconds\": $secs, \"cbmc_peak_rss_kb\": $peak}"
    echo "$f -> $h: $result (caught: $caught) in ${secs}s" >&2
    sep=","
  done
  echo "  ]"
  echo "}"
} >"$OUT.tmp"
if [ $# -eq 0 ] || [ ! -f "$OUT" ]; then mv "$OUT.tmp" "$OUT"
else
  # A partial rerun replaces only the entries it ran.
  node -e '
    const fs = require("fs"); const [out, tmp] = process.argv.slice(1);
    const old = JSON.parse(fs.readFileSync(out, "utf8")), now = JSON.parse(fs.readFileSync(tmp, "utf8"));
    const key = (e) => (e.feature ?? "") + ":" + e.harness;
    for (const list of ["harnesses", "mutations"]) for (const e of now[list]) {
      const i = old[list].findIndex((o) => key(o) === key(e)); if (i >= 0) old[list][i] = { ...e, date: now.date }; else old[list].push({ ...e, date: now.date });
    }
    fs.writeFileSync(out, JSON.stringify(old, null, 2) + "\n");' "$OUT" "$OUT.tmp"
  rm "$OUT.tmp"
fi
echo "wrote $OUT (logs in $LOGS)" >&2
