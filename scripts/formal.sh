#!/usr/bin/env bash
# npm run formal: model-checks the TLA+ models in formal/ with TLC (docs/evidence/formal-model.md).
#   PurserPayment.tla (paying an invoice over Airwallex)
#     1. The committed bound (formal/PurserPayment.cfg) must hold: no invariant or property violated.
#     2. Each planted bug (formal/Bug_*.cfg) must be caught: TLC must report the named violation.
#   PurserKeyRotation.tla (enrolment, rotation, revocation, recovery and cooling-off of the hybrid approval keys, P19-006):
#     its two bounds (formal/PurserKeyRotation.cfg, PurserKeyRotationUnwatched.cfg) must hold, each removed control
#     (formal/KeyBug_*.cfg) and each dropped assumption (formal/KeyExp_*.cfg) must be caught, and the conformance vectors
#     TLC prints for formal/KeyVectors.tla must be the committed formal/vectors/key-recovery.json
#     (test/formal-key-conformance.test.ts replays them against src/passkey/pqLegRecovery.ts).
#   PurserKeyLifecycle.tla (the key's whole life with theft, cooling-off and emergency recovery, P19-015) and
#   PurserAdversaries.tla (a malicious agent, a compromised browser, a ledger rollback, P19-004): each bound must hold,
#     and each removed rule (formal/KeyLifeBug_*.cfg, formal/AdvBug_*.cfg) and dropped assumption (KeyLifeExp_*,
#     AdvExp_*) must be caught.
#   PurserApproval.tla (approval and execution with hybrid passkeys, notaries, key transparency, payee cooling-off)
#     3. Each mutation (formal/ApprovalMut_*.cfg: one control removed) and each dropped assumption
#        (formal/ApprovalExp_*.cfg) must be caught: TLC must report the named violation.
#     4. The liveness bound (formal/ApprovalLiveness.cfg) must hold.
#     5. The conformance vectors TLC prints for formal/ApprovalVectors.tla must be the committed
#        formal/vectors/approval-guard.json (test/formal-approval-conformance.test.ts replays them against the code).
#     6. With --approval-bounds: the safety bounds (formal/Approval.cfg, ApprovalExec, ApprovalQuantum,
#        ApprovalQuantumUpgrade, ApprovalUnwatched) must hold. They take long (docs/evidence/formal-approval-model.json has the times).
# tla2tools.jar comes from the official tlaplus GitHub release, pinned by version and SHA-256. It is cached outside the
# repo (TLA_CACHE, default ~/.cache/purser-tla) and never committed. Needs Java 11+ (CI uses Java 21).
# Memory and time are bounded: TLC_HEAP (default 1500m) and TLC_TIMEOUT seconds per run (default 3600).
# Usage: scripts/formal.sh                    1 to 5
#        scripts/formal.sh --bugs             the planted bugs and the approval mutations only
#        scripts/formal.sh --approval-bounds  6 only
#        scripts/formal.sh --write-vectors    5 and the key vectors, writing formal/vectors/approval-guard.json and key-recovery.json
#        FORMAL_LOGS=<dir>                    keep every TLC log there (scripts/formal-record.ts reads them)
set -euo pipefail

TLA_VERSION="v1.7.4"
TLA_SHA256="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"
TLA_URL="https://github.com/tlaplus/tlaplus/releases/download/${TLA_VERSION}/tla2tools.jar"
CACHE="${TLA_CACHE:-$HOME/.cache/purser-tla}"
JAR="$CACHE/tla2tools-${TLA_VERSION}.jar"
WORKERS="${TLC_WORKERS:-2}"
HEAP="${TLC_HEAP:-1500m}"
LIMIT="${TLC_TIMEOUT:-3600}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
SPEC_DIR="$HERE/formal"
MODE="${1:-}"

mkdir -p "$CACHE"
if [ ! -f "$JAR" ] || ! echo "$TLA_SHA256  $JAR" | sha256sum -c --status; then
  echo "formal: downloading tla2tools.jar ${TLA_VERSION}"
  curl -fsSL -o "$JAR.part" "$TLA_URL"
  echo "$TLA_SHA256  $JAR.part" | sha256sum -c --status || { echo "formal: tla2tools.jar checksum mismatch; refusing to run it" >&2; rm -f "$JAR.part"; exit 1; }
  mv "$JAR.part" "$JAR"
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
LOGS="${FORMAL_LOGS:-$WORK/logs}"
mkdir -p "$LOGS"

tlc() { # tlc <cfg> <spec> <log>: one TLC run, bounded in heap and time; the log records the seconds it took
  local start rc
  start=$(date +%s)
  set +e
  (cd "$SPEC_DIR" && timeout "$LIMIT" java -Xmx"$HEAP" -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -workers "$WORKERS" -cleanup \
     -metadir "$WORK/states-$(basename "$1" .cfg)" -config "$1" "$2") > "$3" 2>&1
  rc=$?
  set -e
  echo "PURSER_FORMAL seconds=$(( $(date +%s) - start )) exit=$rc workers=$WORKERS heap=$HEAP" >> "$3"
  return $rc
}

fail=0
caught() { # caught <cfg> <spec> <expected words>
  local cfg="$1" spec="$2" want="$3" log="$LOGS/$(basename "$1" .cfg).log"
  tlc "$cfg" "$spec" "$log" || true
  if grep -q "$want" "$log"; then
    echo "formal: $(basename "$cfg" .cfg) caught ($want)"
  else
    echo "formal: $(basename "$cfg" .cfg) NOT caught (wanted: $want)" >&2; grep -v JAVA_TOOL "$log" | tail -20 >&2; fail=1
  fi
}
holds() { # holds <cfg> <spec>
  local cfg="$1" spec="$2" log="$LOGS/$(basename "$1" .cfg).log"
  if tlc "$cfg" "$spec" "$log" && grep -q "Model checking completed. No error has been found." "$log"; then
    echo "formal: $(basename "$cfg" .cfg) holds: $(grep -E 'distinct states found' "$log" | tail -1) $(grep -E '^The depth of the complete state graph' "$log" | tail -1) $(grep -oE 'seconds=[0-9]+' "$log" | tail -1)"
  else
    echo "formal: $(basename "$cfg" .cfg) FAILED" >&2; grep -v JAVA_TOOL "$log" | tail -60 >&2; fail=1
  fi
}

# The mutations of the approval model and the violation each must produce (docs/evidence/formal-model.md).
APPROVAL_CAUGHT=(
  "ApprovalMut_no_recheck:Invariant S1_OnlyCfoApprovedTermsPaid is violated"
  "ApprovalMut_trust_hash_column:Invariant S1_OnlyCfoApprovedTermsPaid is violated"
  "ApprovalMut_resend_new_id:Invariant S2_NeverPaidTwice is violated"
  "ApprovalMut_row_after_call:Invariant LedgerKnowsEverySend is violated"
  "ApprovalMut_no_notary:Invariant S3_QuorumBehindEveryPayment is violated"
  "ApprovalMut_count_rows:Invariant S3_QuorumBehindEveryPayment is violated"
  "ApprovalMut_no_cosig_verify:Invariant S3_QuorumBehindEveryPayment is violated"
  "ApprovalMut_no_kt:Invariant S4_OnlyLoggedKeysAuthorise is violated"
  "ApprovalMut_no_consistency:Invariant S6_NoDowngrade is violated"
  "ApprovalMut_no_downgrade_check:Invariant S6_NoDowngrade is violated"
  "ApprovalMut_no_downgrade_check_s5:Invariant S5_QuantumSafeForHybrid is violated"
  "ApprovalMut_no_payee_cooling:Invariant S7_NewPayeeCoolsOff is violated"
  "ApprovalMut_tierB_needs_two:Temporal properties were violated"
  "ApprovalExp_no_tpm:Invariant S1_OnlyCfoApprovedTermsPaid is violated"
  "ApprovalExp_quantum_classical:Invariant S1_OnlyCfoApprovedTermsPaid is violated"
  "ApprovalExp_cfo_not_watching:Invariant S1_OnlyCfoApprovedTermsPaid is violated"
  "ApprovalExp_notaries_down:Temporal properties were violated"
)

if [ "$MODE" = "--approval-bounds" ]; then
  for c in Approval ApprovalExec ApprovalQuantum ApprovalQuantumUpgrade ApprovalUnwatched; do holds "$c.cfg" PurserApproval.tla; done
  exit $fail
fi

if [ "$MODE" = "--write-vectors" ]; then
  tlc ApprovalVectors.cfg ApprovalVectors.tla "$LOGS/ApprovalVectors.log"
  (cd "$HERE" && npx tsx scripts/formal-vectors.ts "$LOGS/ApprovalVectors.log" --write)
  tlc KeyVectors.cfg KeyVectors.tla "$LOGS/KeyVectors.log"
  (cd "$HERE" && npx tsx scripts/formal-vectors.ts "$LOGS/KeyVectors.log" --write --model key)
  exit 0
fi

# Each planted bug of the payment model and the violation TLC must report for it.
for pair in "no_idem_key:Invariant NeverPaidTwice is violated" \
            "no_hash_check:Invariant OnlySignedTermsPaid is violated" \
            "webhook_trusted:Action property WebhooksMoveNoMoney is violated" \
            "no_hold_check:Action property NothingSentWhenHeldOrCancelled is violated"; do
  caught "Bug_${pair%%:*}.cfg" PurserPayment.tla "${pair#*:}"
done
for pair in "${APPROVAL_CAUGHT[@]}"; do caught "${pair%%:*}.cfg" PurserApproval.tla "${pair#*:}"; done
# The key lifecycle model (PurserKeyRotation.tla, P19-006): each removed control and the violation TLC must report.
for pair in "classical_only:Invariant NoAttackerKey is violated" \
            "no_revoke_check:Invariant NoRevokedApproval is violated" \
            "no_owner_confirm:Invariant NoAttackerKey is violated" \
            "revoke_last:Invariant OwnerKeepsControl is violated" \
            "recovery_one_person:Invariant NoAttackerKey is violated" \
            "recovery_no_cooling:Invariant NoAttackerKey is violated" \
            "operator_no_cooling:Invariant NoAttackerKey is violated"; do
  caught "KeyBug_${pair%%:*}.cfg" PurserKeyRotation.tla "${pair#*:}"
done
# The assumptions the key model's bounds rest on, each dropped: the owners read the notices while a recovery or an
# operator's key cools off; nobody races the owners' own recovery in its use window.
for pair in "owners_not_watching:Invariant NoAttackerKey is violated" \
            "recovery_race:Invariant NoAttackerKey is violated"; do
  caught "KeyExp_${pair%%:*}.cfg" PurserKeyRotation.tla "${pair#*:}"
done
# The key's whole life (PurserKeyLifecycle.tla, P19-015) and the three further adversaries (PurserAdversaries.tla, P19-004).
for pair in "KeyLifeBug_no_cooling:Invariant NoAttackerKeyApproves is violated" \
            "KeyLifeBug_no_revoke_check:Invariant NoRevokedApproval is violated" \
            "KeyLifeBug_unrevoke:Action property RevokedStaysRevoked is violated" \
            "KeyLifeBug_one_admin:Invariant NoAttackerKeyApproves is violated" \
            "KeyLifeExp_owner_not_watching:Invariant NoAttackerKeyApproves is violated"; do
  caught "${pair%%:*}.cfg" PurserKeyLifecycle.tla "${pair#*:}"
done
for pair in "AdvBug_agent_word:Invariant OnlyIntendedAboveLimit is violated" \
            "AdvBug_no_cooling:Invariant NoCoolingPayee is violated" \
            "AdvBug_db_keys:Invariant NoRevokedKeyAfterRollback is violated" \
            "AdvBug_fresh_rid:Invariant NeverPaidTwice is violated" \
            "AdvExp_no_trusted_display:Invariant SignedOnlyIntended is violated"; do
  caught "${pair%%:*}.cfg" PurserAdversaries.tla "${pair#*:}"
done
# The agents' budgets and the bank balance, spent by several payments at once (P19-003).
for pair in "BudgetBug_own_agent_only:Invariant NeverOverALimit is violated" \
            "BudgetBug_check_then_hold:Invariant NeverOverALimit is violated" \
            "BudgetBug_release_on_lost_answer:Invariant NothingUncounted is violated" \
            "BudgetBug_believe_empty_look_up:Invariant NothingUncounted is violated" \
            "BudgetBug_settle_before_booking:Invariant NothingUncounted is violated" \
            "BudgetBug_recover_releases_all:Invariant NothingUncounted is violated"; do
  caught "${pair%%:*}.cfg" PurserBudget.tla "${pair#*:}"
done

if [ "$MODE" != "--bugs" ]; then
  log="$LOGS/PurserPayment.log"
  start=$(date +%s)
  if tlc PurserPayment.cfg PurserPayment.tla "$log" && grep -q "Model checking completed. No error has been found." "$log"; then
    echo "formal: the bound holds: $(grep -E '^[0-9,]+ states generated' "$log" | tail -1) $(grep -E '^The depth of the complete state graph' "$log" | tail -1) $(( $(date +%s) - start )) s."
  else
    echo "formal: the bound FAILED" >&2; grep -v JAVA_TOOL "$log" | tail -60 >&2; fail=1
  fi
  grep -E "^TLC2 Version" "$log" || true
  holds ApprovalLiveness.cfg PurserApproval.tla
  holds PurserKeyRotation.cfg PurserKeyRotation.tla
  holds PurserKeyLifecycle.cfg PurserKeyLifecycle.tla
  holds PurserAdversaries.cfg PurserAdversaries.tla
  holds Budget.cfg PurserBudget.tla
  holds PurserKeyRotationUnwatched.cfg PurserKeyRotation.tla
  tlc ApprovalVectors.cfg ApprovalVectors.tla "$LOGS/ApprovalVectors.log" || fail=1
  (cd "$HERE" && npx tsx scripts/formal-vectors.ts "$LOGS/ApprovalVectors.log") || fail=1
  tlc KeyVectors.cfg KeyVectors.tla "$LOGS/KeyVectors.log" || fail=1
  (cd "$HERE" && npx tsx scripts/formal-vectors.ts "$LOGS/KeyVectors.log" --model key) || fail=1
fi
exit $fail
