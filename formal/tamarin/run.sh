#!/usr/bin/env bash
# The symbolic proof of PAP-1 (docs/spec/pap-1.md, "Security properties"): runs Tamarin on formal/tamarin/pap1.spthy.
#   1. The model, unmutated: every lemma must be verified, and every wellformedness check must pass.
#   2. Each mutation (-D=MUT_*: one check removed) must make Tamarin FALSIFY the lemma that check carries.
# Each run's full output goes to formal/tamarin/output/<run>.txt; the summary to formal/tamarin/output/summary.txt.
#
# Tools (not committed; put them on PATH, or set TAMARIN and MAUDE_DIR):
#   tamarin-prover 1.10.0  https://github.com/tamarin-prover/tamarin-prover/releases/download/1.10.0/tamarin-prover-1.10.0-linux64-ubuntu.tar.gz
#                          sha256 538fe055b65f419aac4710015948f0e6a2253d2f61958c136e2d2bd67981028c (the .tar.gz)
#   Maude 3.5              https://github.com/maude-lang/Maude/releases/download/Maude3.5/Maude-3.5-linux-x86_64.zip
#                          sha256 e74cb8cf91b2d8b45440b54ef037180b581279358facf49f656e5b126eb7d1d3 (the .zip)
#                          (Ubuntu 24.04's apt Maude 3.2 is refused by Tamarin 1.10 as unsupported)
# Usage: bash formal/tamarin/run.sh            all runs
#        bash formal/tamarin/run.sh --model    the unmutated model only
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/output"
TAMARIN="${TAMARIN:-tamarin-prover}"
if [ -n "${MAUDE_DIR:-}" ]; then export PATH="$MAUDE_DIR:$PATH"; fi
export LANG=C.UTF-8 LC_ALL=C.UTF-8
LIMIT="${TAMARIN_TIMEOUT:-1800}"
mkdir -p "$OUT"
command -v "$TAMARIN" >/dev/null || { echo "tamarin: $TAMARIN not found (see the header of this script)" >&2; exit 2; }

fail=0
summary="$OUT/summary.txt"
: > "$summary"
{ "$TAMARIN" --version 2>/dev/null | grep -E "^(Tamarin|Maude) version" || true; } >> "$summary"

# run <name> <lemma or empty for all> <expected: verified|falsified> [-D=FLAG]
run() {
  local name="$1" lemma="$2" expect="$3"; shift 3
  local log="$OUT/$name.txt"
  local prove="--prove"; [ -n "$lemma" ] && prove="--prove=$lemma"
  echo "tamarin: $name ($expect${lemma:+ $lemma})"
  if ! timeout "$LIMIT" "$TAMARIN" "$prove" --derivcheck-timeout=0 "$@" "$HERE/pap1.spthy" > "$log" 2>&1; then
    echo "  FAIL: tamarin did not finish (see $log)"; echo "$name: did not finish" >> "$summary"; fail=1; return
  fi
  sed -i "s#$HERE/##g" "$log" # no machine paths in the committed output
  # Keep only the summary block in the summary file; the log keeps the proofs.
  local results
  results="$(sed -n '/^summary of summaries:/,$p' "$log" | grep -E '\((all-traces|exists-trace)\):' | sed 's/^ *//')"
  # A mutation proves only its lemma (the others are left unproven): keep that one.
  [ -n "$lemma" ] && results="$(echo "$results" | grep -E "^$lemma ")"
  { echo "== $name ${*:-(unmutated)}"; echo "$results"; } >> "$summary"
  if grep -q "wellformedness check failed" "$log"; then echo "  FAIL: a wellformedness check failed"; fail=1; fi
  if [ "$expect" = "verified" ]; then
    if echo "$results" | grep -qE ': (falsified|analysis incomplete)'; then echo "  FAIL: not every lemma is verified"; fail=1; fi
  else
    if ! echo "$results" | grep -qE "^$lemma \((all-traces)\): falsified"; then echo "  FAIL: $lemma was not falsified"; fail=1; fi
  fi
  echo "$results" | sed 's/^/  /'
}

run model "" verified
if [ "${1:-}" != "--model" ]; then
  run mut_classical_only     classical_compromise_alone_insufficient falsified -D=MUT_CLASSICAL_ONLY -D=MUT_NOTARY_CLASSICAL_CFO
  run mut_trust_hash_column  cfo_signature_over_exact_terms          falsified -D=MUT_TRUST_HASH_COLUMN
  run mut_same_notary_twice  notary_quorum_of_distinct_notaries      falsified -D=MUT_SAME_NOTARY_TWICE
  run mut_no_allowlist       no_single_party_pays_a_new_payee        falsified -D=MUT_NO_ALLOWLIST
  run mut_no_bank_dedup      no_replay                               falsified -D=MUT_NO_BANK_DEDUP
  run mut_notary_classical_cfo notary_cosigns_only_cfo_approved_terms_under_classical_break falsified -D=MUT_NOTARY_CLASSICAL_CFO
fi

if [ "$fail" = 0 ]; then echo "tamarin: all runs as expected"; else echo "tamarin: FAILED" >&2; fi
exit "$fail"
