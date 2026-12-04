#!/usr/bin/env bash
# Sources one shell library and runs one of its functions with its arguments exactly as given (the appliance tests:
# test/purser-os-hardening.test.ts, test/purser-os-workstation.test.ts). The test passes the library's path, the
# function and its arguments as an argument array to this file, never inside a command string.
lib="${1:?usage: source-call.sh <library> <function> [argument...]}"
fn="${2:?usage: source-call.sh <library> <function> [argument...]}"
shift 2
# shellcheck source=/dev/null
. "$lib"
[ "$(type -t "$fn")" = function ] || { echo "source-call: $fn is not a function of $lib" >&2; exit 2; }
"$fn" "$@"
