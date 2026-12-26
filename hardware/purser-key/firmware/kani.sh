#!/usr/bin/env bash
# Bounded proofs of the Purser Key's core with Kani (P19-017): the code that goes into the firmware, not a model of it
# (purser-key-core/src/proofs/). Then each planted fault (a cargo feature that takes one control away, only under Kani),
# which must make its harness FAIL. Writes hardware/purser-key/firmware/kani-record.json; never by hand.
#
#   bash hardware/purser-key/firmware/kani.sh              # all of them, one at a time
#   bash hardware/purser-key/firmware/kani.sh <harness> [<fault>:<harness>]...   # some; merged into the record
#
# Needs: cargo install --locked kani-verifier && cargo kani setup. CARGO_TARGET_DIR may point to a disk in memory. Each
# CBMC run is capped at KANI_MEM_KB of virtual memory (default 7 GB) and KANI_SECONDS (default 1800).
set -uo pipefail
cd "$(dirname "$0")/purser-key-core" || exit 1
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
MEM_KB="${KANI_MEM_KB:-7000000}" SECONDS_MAX="${KANI_SECONDS:-1800}" LOGS="${KANI_LOGS:-$(mktemp -d)}" OUT="../kani-record.json"

# harness|what it holds, and for which inputs
HARNESSES=(
  "no_signature_without_the_button|a confirmation exists exactly when the panel showed this request, the person was verified and pressed, and the screen was up long enough; what may be signed is what was drawn; every hash and every action"
  "only_the_challenge_of_the_drawn_hash|a text is taken for the challenge exactly when it is the one of the hash made from what is drawn, and never for another hash; every pair of hashes, every text of up to 44 bytes"
  "the_counter_never_goes_back|each value given is above every one before it and written before it is used; every state, five uses in a row, a power cut at any write"
  "the_pin_limit_holds|a try is written off before the PIN is compared, and only the right PIN gives tries back; every state, every PIN, a power cut at any write"
  "a_length_never_reads_past_the_end|the head of an item and as many bytes as it says are read within the input, or refused; any place in every input of up to 12 bytes, every length up to 2^64"
)
FAULTS=(
  mut_no_button:no_signature_without_the_button
  mut_other_hash:no_signature_without_the_button
  mut_any_challenge:only_the_challenge_of_the_drawn_hash
  mut_counter_unwritten:the_counter_never_goes_back
  mut_try_unspent:the_pin_limit_holds
  mut_reader_no_end:a_length_never_reads_past_the_end
)
declare -A SAYS; NAMES=()
for h in "${HARNESSES[@]}"; do SAYS["${h%%|*}"]="${h#*|}"; NAMES+=("${h%%|*}"); done
if [ $# -gt 0 ]; then
  NAMES=(); FAULTS=()
  for a in "$@"; do case "$a" in *:*) FAULTS+=("$a") ;; *) [ -n "${SAYS[$a]:-}" ] || { echo "no harness $a" >&2; exit 2; }; NAMES+=("$a") ;; esac; done
fi

# Runs one harness; prints "result seconds failed-of-checks".
run() {
  local log="$LOGS/$1${2:+-$2}.log" start result checks args=(kani --harness "$1")
  [ -n "$2" ] && args+=(--features "$2")
  start=$(date +%s)
  ( ulimit -v "$MEM_KB"; timeout "$SECONDS_MAX" cargo "${args[@]}" >"$log" 2>&1 )
  if grep -q "VERIFICATION:- SUCCESSFUL" "$log"; then result=verified
  elif grep -q "VERIFICATION:- FAILED" "$log" && ! grep -q "out of memory" "$log"; then result=failed
  else result=not_finished; fi
  checks=$(grep -oE "\*\* [0-9]+ of [0-9]+ failed" "$log" | tail -1 | grep -oE "[0-9]+ of [0-9]+")
  echo "$result $(( $(date +%s) - start )) ${checks:-?}"
}
# A fault counts as caught only when a check of the program itself failed, not a bound of the proof that was too small.
caught() { awk '/^Check [0-9]+:/ { name = $3 } /Status: FAILURE/ && name !~ /\.unwind\.|recursion/ { hit = 1 } END { exit !hit }' "$1"; }

ok=1
{
  echo "{"
  echo "  \"what\": \"Kani bounded model checking of the Purser Key's core (hardware/purser-key/firmware/purser-key-core/src/proofs). Written by hardware/purser-key/firmware/kani.sh; never by hand.\","
  echo "  \"kani\": \"$(cargo kani --version 2>/dev/null | head -1)\","
  echo "  \"source_sha256\": \"$({ echo Cargo.toml; find src -name "*.rs" | LC_ALL=C sort; } | xargs cat | sha256sum | cut -d' ' -f1)\","
  echo "  \"date\": \"$(date -u +%Y-%m-%dT%H:%M:%SZ)\","
  echo "  \"harnesses\": ["; sep=""
  for h in "${NAMES[@]}"; do
    read -r result secs checks < <(run "$h" "")
    echo "    $sep{\"harness\": \"$h\", \"holds\": \"${SAYS[$h]}\", \"result\": \"$result\", \"seconds\": $secs, \"failed_of_checks\": \"$checks\"}"; sep=","
    [ "$result" = verified ] || ok=0
    echo "$h: $result in ${secs}s, failed: $checks" >&2
  done
  echo "  ],"
  echo "  \"faults\": ["; sep=""
  for m in "${FAULTS[@]}"; do
    f="${m%%:*}" h="${m#*:}"
    read -r result secs checks < <(run "$h" "$f")
    c=false; [ "$result" = failed ] && caught "$LOGS/$h-$f.log" && c=true
    [ "$c" = true ] || ok=0
    echo "    $sep{\"fault\": \"$f\", \"harness\": \"$h\", \"result\": \"$result\", \"caught\": $c, \"seconds\": $secs}"; sep=","
    echo "$f -> $h: $result (caught: $c) in ${secs}s" >&2
  done
  echo "  ]"
  echo "}"
} >"$OUT.tmp"
node -e '
  const fs = require("fs"), [out, tmp, all] = process.argv.slice(1), now = JSON.parse(fs.readFileSync(tmp, "utf8"));
  let rec = now;
  if (all !== "1" && fs.existsSync(out)) {
    const old = JSON.parse(fs.readFileSync(out, "utf8")), key = (e) => (e.fault ?? "") + ":" + e.harness;
    if (old.source_sha256 !== now.source_sha256) { console.error("the source changed since the record: run all of them"); process.exit(1); }
    for (const l of ["harnesses", "faults"]) for (const e of now[l]) { const i = old[l].findIndex((o) => key(o) === key(e)); if (i >= 0) old[l][i] = e; else old[l].push(e); }
    rec = { ...old, date: now.date };
  }
  fs.writeFileSync(out, JSON.stringify(rec, null, 2) + "\n");' "$OUT" "$OUT.tmp" "$([ $# -eq 0 ] && echo 1 || echo 0)" || ok=0
rm -f "$OUT.tmp"
echo "logs in $LOGS" >&2
[ "$ok" = 1 ]
