#!/usr/bin/env bash
# Runs one function of appliance/scripts/lib.sh with its arguments as they are given (test/appliance-install-plan.test.ts):
# the test passes paths as an argument array to this file, never inside a command string.
set -euo pipefail
# shellcheck source=appliance/scripts/lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/../../appliance/scripts/lib.sh"
fn="${1:-}"
shift || true
case "$fn" in
    install_definitions | state_partition_fits) "$fn" "$@" ;;
    *) echo "appliance-lib-call: not a function this test runs: $fn" >&2; exit 2 ;;
esac
