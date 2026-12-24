#!/usr/bin/env bash
# Model-checks formal/crypto-check/ApproveRestore.tla with TLC: approve, change, revoke, restore and execute.
#   1. Holds and HoldsTwoPayments: every state within the bound is walked and no property breaks.
#   2. Each Bug_*.cfg removes one rule: TLC must report the named property as violated.
#   3. Reach: a payment really is made after a restore, so 1 does not hold by doing nothing.
# Uses the tla2tools.jar that scripts/formal.sh pins (version and SHA-256 below). Needs Java 11+ and, the first time,
# the download from the tlaplus GitHub release. Usage: bash formal/crypto-check/run.sh   (about a minute on 4 cores)
set -euo pipefail
VERSION="v1.7.4"
SHA="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"
CACHE="${TLA_CACHE:-$HOME/.cache/purser-tla}"
JAR="$CACHE/tla2tools-${VERSION}.jar"
cd "$(dirname "$0")"
mkdir -p "$CACHE"
if ! echo "$SHA  $JAR" | sha256sum -c --status 2>/dev/null; then
  curl -fsSL -o "$JAR.part" "https://github.com/tlaplus/tlaplus/releases/download/${VERSION}/tla2tools.jar"
  echo "$SHA  $JAR.part" | sha256sum -c --status || { echo "tla2tools.jar: wrong checksum" >&2; rm -f "$JAR.part"; exit 1; }
  mv "$JAR.part" "$JAR"
fi
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
tlc() { timeout "${TLC_TIMEOUT:-900}" java -Xmx"${TLC_HEAP:-2g}" -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -workers "${TLC_WORKERS:-2}" \
  -metadir "$WORK/$1" -config "$1.cfg" ApproveRestore.tla > "$WORK/$1.log" 2>&1 || true; }
# Two runs at a time, two workers each: one model that must hold beside the planted bugs.
bugs() { local c; for c in Bug_*.cfg; do tlc "${c%.cfg}"; done; tlc Reach; tlc HoldsTwoPayments; }
tlc Holds & bugs & wait
fail=0
for c in Holds HoldsTwoPayments; do
  if grep -q "Model checking completed. No error has been found." "$WORK/$c.log"; then echo "$c holds: $(grep 'distinct states found' "$WORK/$c.log" | tail -1)"
  else echo "$c FAILED" >&2; tail -40 "$WORK/$c.log" >&2; fail=1; fi
done
while read -r c want; do
  if grep -q "Invariant $want is violated" "$WORK/$c.log"; then echo "$c caught: $want"
  else echo "$c NOT caught (wanted $want)" >&2; tail -20 "$WORK/$c.log" >&2; fail=1; fi
done <<'LIST'
Bug_one_leg OnlyApprovedTermsPaid
Bug_leg_terms_apart OnlyApprovedTermsPaid
Bug_no_terms_check OnlyApprovedTermsPaid
Bug_no_payment_in_signature OnlyApprovedTermsPaid
Bug_no_revoke_check NoSendOnRevokedKey
Bug_forget_on_restore NoSendOnRevokedKey
Bug_fresh_request_id NeverPaidTwice
Reach NeverPaysAfterRestore
LIST
exit $fail
