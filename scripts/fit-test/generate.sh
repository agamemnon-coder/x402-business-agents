#!/usr/bin/env bash
# After the join: writes again every generated file that a join makes stale, whichever branch forgot its own. The order
# matters: agent-facts holds the SHA-256 of other generated records, so it is the last. Then: git diff, and commit.
# Left out on purpose: docs/security/code-scan.json (a baseline a person reviews first), and what reads the whole git
# history (seo:lastmod, assurance:trace), which writes wrong days in a shallow clone.
set -euo pipefail
python3 scripts/fit-test/recount.py # schema.ts from the SQL, and the counts in data-classification.md from its own rows
for g in openapi cloud:ask-pack company:answers deadlines breach:pages approval-page-record evidence:wall proof:index cbom ai-bom compliance:controls compliance-map; do
  echo "$g"; npm run -s "$g" > /dev/null
done
# Both read the cbom just written, and keep the day they were made for.
for r in crypto-steward:docs/evidence/crypto-steward.json purser-security:security/record/purser-security.json; do
  day=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).as_of' "${r#*:}")
  echo "${r%%:*} of $day"; npm run -s "${r%%:*}" -- --record --as-of "$day" > /dev/null
done
echo agent-facts; npm run -s agent-facts > /dev/null
git status --short
