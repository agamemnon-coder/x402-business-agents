#!/usr/bin/env bash
# Proves one zk guard input with RISC Zero and records the costs (docs/security/zk-engine.md).
#   bash verified/zk/prove.sh <input.json> <receipt.bin> [--po2 N] [--succinct]
# Needs: r0vm 3.1.0 on PATH (or in ~/.risc0/extensions/v3.1.0-cargo-risczero-*), and the host built
# (cargo build --release in verified/zk/host). Prints the host's JSON with the prover's peak RSS (r0vm, sampled).
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export PATH="$PATH:$(ls -d "$HOME"/.risc0/extensions/v3.1.0-cargo-risczero-* 2>/dev/null | head -1)"
out="$(mktemp)"
"$here/host/target/release/purser-zk" prove "$@" >"$out" &
pid=$!
peak=0
while kill -0 "$pid" 2>/dev/null; do
  rss=$(ps -C r0vm -o rss= 2>/dev/null | awk '{s+=$1} END {print s+0}')
  [ "$rss" -gt "$peak" ] && peak=$rss
  sleep 0.2
done
wait "$pid"; code=$?
[ $code -eq 0 ] && node -e 'const o = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); o.prover_peak_rss_kb = Number(process.argv[2]); console.log(JSON.stringify(o));' "$out" "$peak"
rm -f "$out"
exit $code
