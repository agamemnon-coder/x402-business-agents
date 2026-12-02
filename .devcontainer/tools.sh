#!/usr/bin/env bash
# The tools a few test files and browser checks need beside Node (docs/install.md, "In a dev container or Codespaces"),
# installed by `bash .devcontainer/tools.sh` (the dev container runs it once, after npm ci). The same pins as CI
# (.github/workflows/ci.yml; test/devcontainer.test.ts holds them equal):
# - Playwright's Chromium, at the version of the lockfile's playwright (test/browser/*.check.ts, airi-hosted-checkout).
# - OPA, the official static binary, its SHA-256 checked (test/policy-rego.test.ts).
# - xmllint (test/iso20022.test.ts).
# Dafny and TLC are not installed here: npm run formal:dafny and npm run formal download their own pinned, checksummed
# releases into ~/.cache the first time (scripts/formal-dafny.sh, scripts/formal.sh). No key or secret is used.
set -euo pipefail

OPA_VERSION=v1.22.0
OPA_SHA256=791790254c598a942eb140959bcec9a47f844535a632fd01d11d870ba2a47047

npx playwright install --with-deps chromium

if ! command -v xmllint > /dev/null; then sudo apt-get update && sudo apt-get install -y libxml2-utils; fi

if ! command -v opa > /dev/null || ! opa version | grep -q "${OPA_VERSION#v}"; then
  tmp="$(mktemp -d)"
  curl -fsSL --retry 5 -o "$tmp/opa" "https://github.com/open-policy-agent/opa/releases/download/${OPA_VERSION}/opa_linux_amd64_static"
  echo "${OPA_SHA256}  $tmp/opa" | sha256sum -c -
  sudo install -m 0755 "$tmp/opa" /usr/local/bin/opa
  rm -rf "$tmp"
fi
opa version | head -1
