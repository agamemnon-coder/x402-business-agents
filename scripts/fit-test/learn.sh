#!/usr/bin/env bash
# Teaches this clone how the clashes of the rehearsal join were solved: every merge on claude/fit-test that had a clash is
# made again in a worktree of its own, and git remembers its solution (rerere). A join after this gets the same clash solved
# by itself; join.sh commits it only when nothing is left over. Changes no branch and no file of yours, only .git/rr-cache.
#   scripts/fit-test/learn.sh [branch with the rehearsal, origin/claude/fit-test by default]
set -euo pipefail
from=${1:-origin/claude/fit-test}
git config rerere.enabled true; git config merge.conflictStyle zdiff3
tree=$(mktemp -d); trap 'git worktree remove --force "$tree/t" 2> /dev/null || true; rm -rf "$tree"' EXIT
git worktree add -q --detach "$tree/t" "$from"
n=0
for m in $(git rev-list --reverse --merges --grep '^Rehearsal join: ' "$from"); do
  git -C "$tree/t" checkout -q --detach "$m^1"
  if ! git -C "$tree/t" merge -q --no-ff --no-commit "$m^2" > /dev/null 2>&1; then
    git -C "$tree/t" checkout -q "$m" -- .
    git -C "$tree/t" rerere
    n=$((n + 1))
  fi
  git -C "$tree/t" reset -q --hard
done
echo "$n merges with a clash learned from $from"
