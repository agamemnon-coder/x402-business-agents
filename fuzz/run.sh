#!/usr/bin/env bash
# Runs each fuzz target with Jazzer.js (libFuzzer, coverage-guided) for a fixed time, from its seeds in
# fuzz/corpus/<target>/ (copied, so the committed seeds stay as they are). A crash, a timeout or out-of-memory stops that
# target, keeps the input under fuzz/work/<target>/ and makes the script exit 1 after all targets have run.
#
#   npm ci --prefix fuzz --ignore-scripts      the fuzzer (fuzz/package-lock.json), once
#   fuzz/run.sh [seconds per target] [target...]   default 60 s, all targets
#
# Method and results: docs/evidence/fuzzing-coverage-guided.md.
set -uo pipefail
cd "$(dirname "$0")"
SECONDS_PER="${1:-60}"
shift || true
node build.mjs "$@" || exit 2
targets=("$@")
if [ ${#targets[@]} -eq 0 ]; then
  for f in targets/*.ts; do n="$(basename "$f" .ts)"; [ "$n" = util ] || targets+=("$n"); done
fi
failed=()
for t in "${targets[@]}"; do
  work="work/$t"
  rm -rf "$work" && mkdir -p "$work/corpus"
  cp -R "corpus/$t/." "$work/corpus/" 2>/dev/null || true
  echo "== $t: ${SECONDS_PER}s"
  # Per input: 10 s before libFuzzer calls it a hang; 2 GB of memory. Jazzer.js's bug detectors (command injection,
  # path traversal, prototype pollution) stay on. cloud-routes gets 4 GB: loading the instrumented bundle of the whole
  # Worker takes 3.0 GB before the first request (26 Dec 2026; the same target in a plain loop stays at 0.25 GB over
  # 3,000 requests), so a leak still has 1 GB to show itself.
  limit=2048; [ "$t" = cloud-routes ] && limit=4096
  node node_modules/@jazzer.js/core/dist/cli.js ".out/$t.cjs" "$work/corpus" \
    --timeout 10000 \
    -- -max_total_time="$SECONDS_PER" -artifact_prefix="$work/" -rss_limit_mb=$limit -print_final_stats=1 \
    > "$work/log.txt" 2>&1
  code=$?
  grep -a -E '^#[0-9]+.*(DONE|INITED)|stat::number_of_executed_units|stat::new_units_added|cov: ' "$work/log.txt" | tail -3
  if [ $code -ne 0 ]; then
    failed+=("$t")
    echo "!! $t exited $code; the input and the log are in fuzz/$work/"
    grep -a -m5 -E 'FINDING|Error|==[0-9]+==' "$work/log.txt"
  else
    echo "ok $t"
  fi
done
if [ ${#failed[@]} -ne 0 ]; then echo "findings: ${failed[*]}"; exit 1; fi
echo "no findings"
