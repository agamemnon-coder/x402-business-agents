#!/usr/bin/env bash
# Writes the zk guard's committed journals and its measurement record (docs/security/zk-engine.md):
#   - verified/zk/fixtures/<name>.journal.json: the guest's journal for each input, from executing it in the zkVM;
#   - verified/zk/zk-record.json: cycles per input, the proof's figures (`prove.sh` output), the compression's
#     (`purser-zk compress` output, with the prover's peak RSS added), and the WebAssembly verifier's timings
#     (scripts/zk-verify-timing.ts output).
#   bash verified/zk/record.sh <prove.json> <compress.json> [<timing.json>]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
export PATH="$PATH:$(ls -d "$HOME"/.risc0/extensions/v3.1.0-cargo-risczero-* 2>/dev/null | head -1)"
bin="$here/host/target/release/purser-zk"
execs="$(mktemp)"
for f in "$here"/fixtures/*.input.json; do
  name="$(basename "$f" .input.json)"
  out="$("$bin" exec "$f")"
  node -e 'const o = JSON.parse(process.argv[1]); require("fs").writeFileSync(process.argv[2], JSON.stringify(o.journal, null, 1) + "\n"); console.log(JSON.stringify({ input: process.argv[3], cycles_total: o.cycles_total, exec_ms: o.exec_ms, image_id: o.image_id, verdict: o.journal.verdict }));' "$out" "$here/fixtures/$name.journal.json" "$name" >>"$execs"
done
node -e '
  const fs = require("fs");
  const [execs, prove, compress, wasm, out] = process.argv.slice(1);
  const rec = {
    what: "The zk guard (verified/zk): RISC Zero 3.1.0 (r0vm 3.1.0, CPU prover), the guest running the verified guard core and SHA-256 over the canonical terms. Written by verified/zk/record.sh; never by hand.",
    date: new Date().toISOString(),
    machine: `${require("os").cpus().length} vCPU, ${Math.round(require("os").totalmem() / 2 ** 30)} GiB RAM, shared with other sessions`,
    executions: fs.readFileSync(execs, "utf8").trim().split("\n").map((l) => JSON.parse(l)),
    proof: JSON.parse(fs.readFileSync(prove, "utf8")),
    compression: JSON.parse(fs.readFileSync(compress, "utf8")),
    ...(wasm ? { verify_wasm: JSON.parse(fs.readFileSync(wasm, "utf8")) } : {}),
  };
  fs.writeFileSync(out, JSON.stringify(rec, null, 2) + "\n");
' "$execs" "$1" "$2" "${3:-}" "$here/zk-record.json"
rm -f "$execs"
echo "wrote $here/zk-record.json and the journals" >&2
