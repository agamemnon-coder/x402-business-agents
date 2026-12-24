#!/usr/bin/env bash
# The rehearsal join of the building branches (24 December 2026). Run it on a clean tree, on the branch that should
# receive the join; it merges, in this order, every branch below that exists and has work. It never picks a side: at the
# first clash it stops with git's conflict in the tree, for a person to solve, and running it again goes on from there.
#   scripts/fit-test/join.sh --matrix   only show what merges with what; changes nothing
#   scripts/fit-test/join.sh            fetch and join
#   PINNED=1 scripts/fit-test/join.sh   the same without a fetch: go on with the commits of the last one, so that nothing
#                                       moves between solving one clash and the next
# First scripts/fit-test/learn.sh: then every clash already solved on claude/fit-test solves itself.
# Afterwards: scripts/fit-test/README.md (checks, and what is generated again after a join).
set -euo pipefail

BASE=charming-maxwell-pezr3l
# Checks and test tools first, then what touches the money path, then money's surroundings, then the looks.
ORDER=(
  repo-health outside-check crypto-check break-it
  take-back sealed-out when-wrong breach-ready break-in a2a-next os-solo-key sentinel-lab
  connect-books connect-office money-finder thousand-invoices bookkeeper-desk free-check first-firm pilot-play what-they-keep auditor-visit come-back pilot-opening
  for-everyone thread-look homepage-lab better-faq pilot-beauty portal-fast
)

# Written whole by a generator from the rest of the tree: which side is kept does not matter, because generate.sh writes
# them again after the join. Nothing a person writes, and no record of a measurement, belongs in this list.
GENERATED=(
  docs/evidence/agent-facts.json docs/evidence/approval-page.json docs/evidence/company-deadlines.json
  docs/security/cbom.cdx.json cloud/src/ask/pack.gen.ts src/lib/sitemapLastmod.gen.ts
)

# One long line of names that several branches make longer: union-line.py keeps both sides' names, and refuses the rest.
LISTS=(cloud/src/console.ts cloud/src/engine/api.ts cloud/src/restore.ts test/cloud-engine-object.test.ts src/compliance/gdpr.ts test/cloud-engine.test.ts)
# Copied or counted from another file: recount.py writes them.
COUNTED=(cloud/src/schema.ts docs/security/data-classification.md)

ref() { echo "refs/remotes/origin/claude/$1"; }
work=()
for b in "$BASE" "${ORDER[@]}"; do
  if [ -n "${PINNED:-}" ]; then
    if ! git rev-parse -q --verify "$(ref "$b")" > /dev/null; then echo "not there yet: claude/$b"; continue; fi
  else
    # Asked by name first, so that a failed fetch is an error and never reads as "not there yet".
    found=$(git ls-remote --heads origin "refs/heads/claude/$b")
    if [ -z "$found" ]; then echo "not there yet: claude/$b"; continue; fi
    git fetch -q origin "+refs/heads/claude/$b:$(ref "$b")"
  fi
  [ "$b" = "$BASE" ] && continue
  if git merge-base --is-ancestor "$(ref "$b")" "$(ref "$BASE")"; then echo "no work yet:   claude/$b"; continue; fi
  work+=("$b")
done

if [ "${1:-}" = "--matrix" ]; then
  tried() { # name, one side, other side
    local out code=0
    out=$(git merge-tree --write-tree --name-only --messages "$2" "$3") || code=$?
    case $code in
      0) echo "clean  $1" ;;
      1) echo "CLASH  $1"; grep '^CONFLICT' <<<"$out" | sed 's/^/       /' ;;
      *) echo "git merge-tree failed ($code): $1" >&2; exit "$code" ;;
    esac
  }
  for i in "${!work[@]}"; do
    a=${work[$i]}
    tried "$a ($(git rev-parse --short=8 "$(ref "$a")")) with $BASE" "$(ref "$BASE")" "$(ref "$a")"
    for b in "${work[@]:$((i + 1))}"; do tried "$a with $b" "$(ref "$a")" "$(ref "$b")"; done
  done
  exit 0
fi

if [ -n "$(git status --porcelain)" ]; then echo "the tree is not clean: commit or solve what is there first" >&2; exit 1; fi
for b in "$BASE" "${work[@]}"; do
  if git merge-base --is-ancestor "$(ref "$b")" HEAD; then echo "already in:    claude/$b"; continue; fi
  echo "joining:       claude/$b $(git rev-parse --short=8 "$(ref "$b")")"
  git -c rerere.autoupdate=true merge --no-ff --no-edit -m "Rehearsal join: claude/$b" "$(ref "$b")" || {
    for f in "${GENERATED[@]}"; do
      if git ls-files -u -- "$f" | grep -q .; then git checkout -q --ours -- "$f"; git add -- "$f"; echo "generated:     $f, to be written again"; fi
    done
    for f in "${LISTS[@]}"; do
      if git ls-files -u -- "$f" | grep -q . && python3 scripts/fit-test/union-line.py "$f"; then git add -- "$f"; echo "list:          $f, both sides kept"; fi
    done
    if git ls-files -u -- "${COUNTED[@]}" | grep -q . && python3 scripts/fit-test/recount.py; then git add -- "${COUNTED[@]}"; echo "counted again: ${COUNTED[*]}"; fi
    if [ -z "$(git ls-files -u)" ] && [ -f "$(git rev-parse --git-path MERGE_HEAD)" ]; then git commit -q --no-edit; continue; fi
    echo "CLASH in claude/$b: solve it the way both meant it, commit, run this again" >&2; exit 1; }
done
