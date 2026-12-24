#!/usr/bin/env bash
# After the join: writes again every generated file that a join makes stale, whichever branch forgot its own. The order
# matters: agent-facts holds the SHA-256 of other generated records, so it is the last. Then: git diff, and commit.
# Left out on purpose: docs/security/code-scan.json (a baseline a person reviews first), and what reads the whole git
# history (seo:lastmod, assurance:trace), which writes wrong days in a shallow clone.
set -euo pipefail
for g in openapi cloud:ask-pack deadlines approval-page-record evidence:wall proof:index cbom ai-bom compliance:controls compliance-map agent-facts; do
  echo "$g"; npm run -s "$g" > /dev/null
done
git status --short
