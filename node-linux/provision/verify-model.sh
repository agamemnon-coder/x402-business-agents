#!/bin/bash
# Refuses a model file whose SHA-256 is not the pinned one (ai-reader/model.json). Installed as
# /usr/local/lib/purser/verify-model.sh and run by purser-llm.service before llama-server starts.
#   verify-model.sh <file> <sha256 hex>
set -euo pipefail
file="${1:?model file}"
want="${2:?sha256}"
[[ "$want" =~ ^[0-9a-f]{64}$ ]] || { echo "the pin is not a SHA-256" >&2; exit 2; }
got=$(sha256sum -- "$file" | cut -d' ' -f1)
if [ "$got" != "$want" ]; then
  echo "refused: $file has SHA-256 $got, pinned $want" >&2
  exit 1
fi
