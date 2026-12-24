#!/usr/bin/env bash
# Joins branches on the branch you are on: join-clean.sh <names...>. Stops at the first real clash.
F=$(cd "$(dirname "$0")/.." && pwd)
GEN="docs/evidence/agent-facts.json docs/evidence/approval-page.json docs/evidence/company-deadlines.json docs/security/cbom.cdx.json cloud/src/ask/pack.gen.ts src/lib/sitemapLastmod.gen.ts"
LISTS="cloud/src/console.ts cloud/src/engine/api.ts cloud/src/restore.ts test/cloud-engine-object.test.ts src/compliance/gdpr.ts test/cloud-engine.test.ts"
for b in "$@"; do r=origin/claude/$b
 if git merge-base --is-ancestor $r HEAD; then echo "in: $b"; continue; fi
 echo "joining $b $(git rev-parse --short=8 $r)"
 git -c rerere.autoupdate=true merge --no-ff --no-edit -m "Join: claude/$b" $r > "$(git rev-parse --git-dir)/join.log" 2>&1 && continue
 grep "^CONFLICT\|Resolved\|Staged" "$(git rev-parse --git-dir)/join.log"
 for f in $GEN; do git ls-files -u -- $f | grep -q . && { git checkout -q --ours -- $f; git add $f; }; done
 for f in $LISTS; do git ls-files -u -- $f | grep -q . && python3 $F/union-line.py $f && git add $f; done
 C="cloud/src/schema.ts docs/security/data-classification.md"; git ls-files -u -- $C | grep -q . && python3 $F/recount.py && git add $C
 python3 $F/round-3/wm.py $(git diff --name-only --diff-filter=U); for f in $(git diff --name-only --diff-filter=U); do grep -q '^<<<<<<< ' "$f" || git add "$f"; done
 if [ -z "$(git ls-files -u)" ]; then git commit -q --no-edit; continue; fi
 echo "STOP at $b:"; git diff --name-only --diff-filter=U; exit 1
done
