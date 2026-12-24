F=$(cd "$(dirname "$0")/.." && pwd)
for f in docs/evidence/agent-facts.json docs/evidence/approval-page.json docs/evidence/company-deadlines.json docs/security/cbom.cdx.json cloud/src/ask/pack.gen.ts src/lib/sitemapLastmod.gen.ts; do git ls-files -u -- $f | grep -q . && { git checkout -q --ours -- $f; git add $f; }; done
for f in cloud/src/console.ts cloud/src/engine/api.ts cloud/src/restore.ts test/cloud-engine-object.test.ts src/compliance/gdpr.ts test/cloud-engine.test.ts; do git ls-files -u -- $f | grep -q . && python3 $F/union-line.py $f && git add $f; done
C="cloud/src/schema.ts docs/security/data-classification.md"; git ls-files -u -- $C | grep -q . && python3 $F/recount.py && git add $C
python3 $F/round-3/wm.py $(git diff --name-only --diff-filter=U); for f in $(git diff --name-only --diff-filter=U); do grep -q '^<<<<<<< ' "$f" || git add "$f"; done
