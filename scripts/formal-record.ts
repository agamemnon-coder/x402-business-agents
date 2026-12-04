// Writes docs/evidence/formal-approval-model.json from TLC's own logs (FORMAL_LOGS=<dir> npm run formal, then
// npx tsx scripts/formal-record.ts <dir>): for every run of formal/PurserApproval.tla and formal/ApprovalVectors.tla,
// its configuration, what TLC reported, the states it explored, the depth, the time and the tool version. Runs that are
// not in <dir> keep what the record already says (the long bounds run on their own: npm run formal -- --approval-bounds).
// Also records the libcrux-ml-dsa WebAssembly module (src/crypto/libcrux/libcrux_ml_dsa.wasm). Never edited by hand.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = join(ROOT, "docs/evidence/formal-approval-model.json");

export interface Run {
  config: string; kind: "bound" | "mutation" | "assumption" | "vectors"; result: string; holds: boolean;
  distinct_states: number | null; states_generated: number | null; depth: number | null; trace_states: number | null; seconds: number | null;
  date: string | null; workers: number | null; heap: string | null; constants: Record<string, string>;
}

const num = (s: string | undefined) => (s === undefined ? null : Number(s.replace(/,/g, "")));

export function runOf(config: string, log: string): Run {
  const violated = log.match(/^Error: (Invariant \w+ is violated|Temporal properties were violated|Action property \w+ is violated)/m)?.[1];
  const ok = /Model checking completed\. No error has been found\./.test(log);
  const gen = log.match(/^([\d,]+) states generated, ([\d,]+) distinct states found/m);
  // TLC's own lines: "with 2 workers on 4 cores with 1365MB heap", "Finished in 12min 03s at (...)".
  const setup = log.match(/with (\d+) workers? on \d+ cores with (\d+MB) heap/);
  const fin = log.match(/^Finished in (?:(\d+)h )?(?:(\d+)min )?(\d+)s at/m);
  const footer = fin && setup ? [null, String(Number(fin[1] ?? 0) * 3600 + Number(fin[2] ?? 0) * 60 + Number(fin[3])), setup[1], setup[2]] : null;
  const cfg = readFileSync(join(ROOT, "formal", `${config}.cfg`), "utf8");
  const constants = Object.fromEntries([...cfg.matchAll(/^\s{4}(\w+) = (.+)$/gm)].map((m) => [m[1]!, m[2]!.trim()]));
  return {
    config, kind: config === "ApprovalVectors" ? "vectors" : config.startsWith("ApprovalMut_") ? "mutation" : config.startsWith("ApprovalExp_") ? "assumption" : "bound",
    result: violated ?? (ok ? "No error has been found" : "did not finish"), holds: ok && !violated,
    distinct_states: num(gen?.[2]), states_generated: num(gen?.[1]), depth: num(log.match(/^The depth of the complete state graph search is (\d+)/m)?.[1]),
    trace_states: violated ? (log.match(/^State \d+: /gm) ?? []).length : null,
    seconds: footer ? Number(footer[1]) : null, date: log.match(/^Starting\.\.\. \((\d{4}-\d{2}-\d{2})/m)?.[1] ?? null,
    workers: footer ? Number(footer[2]) : null, heap: footer?.[3] ?? null, constants,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2];
  if (!dir) { console.error("usage: formal-record.ts <logs-dir>"); process.exit(2); }
  const old = existsSync(RECORD) ? (JSON.parse(readFileSync(RECORD, "utf8")) as { runs: Run[] }).runs : [];
  const runs = new Map(old.map((r) => [r.config, r]));
  let tlc: string | null = null;
  for (const f of readdirSync(dir)) {
    const config = /^(?:log-)?(Approval\w*)\.(?:log|txt)$/.exec(f)?.[1];
    if (!config || !existsSync(join(ROOT, "formal", `${config}.cfg`))) continue;
    const log = readFileSync(join(dir, f), "utf8");
    tlc ??= log.match(/^TLC2 Version .*$/m)?.[0] ?? null;
    runs.set(config, runOf(config, log));
  }
  const wasm = readFileSync(join(ROOT, "src/crypto/libcrux/libcrux_ml_dsa.wasm"));
  const lock = readFileSync(join(ROOT, "wasm/libcrux-ml-dsa/Cargo.lock"), "utf8");
  const ver = (name: string) => lock.match(new RegExp(`name = "${name}"\\nversion = "([^"]+)"\\nsource = "[^"]+"\\nchecksum = "([0-9a-f]+)"`));
  const record = {
    date: [...runs.values()].map((r) => r.date ?? "").sort().at(-1) || null,
    what: "TLC runs of the approval and execution model (formal/PurserApproval.tla, formal/ApprovalGuard.tla, formal/ApprovalVectors.tla), written by scripts/formal-record.ts from TLC's logs. Explained in docs/evidence/formal-model.md.",
    tool: { tlc: tlc ?? (existsSync(RECORD) ? (JSON.parse(readFileSync(RECORD, "utf8")) as { tool: { tlc: string } }).tool.tlc : "unknown"), jar: "tla2tools.jar v1.7.4, SHA-256 936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88 (pinned in scripts/formal.sh)" },
    runs: [...runs.values()].sort((a, b) => (a.config < b.config ? -1 : 1)),
    libcrux: {
      wasm: "src/crypto/libcrux/libcrux_ml_dsa.wasm", wasm_bytes: wasm.length, wasm_sha256: createHash("sha256").update(wasm).digest("hex"),
      crate: `libcrux-ml-dsa ${ver("libcrux-ml-dsa")?.[1] ?? "?"}`, crate_checksum: ver("libcrux-ml-dsa")?.[2] ?? null,
      toolchain: (readFileSync(join(ROOT, "wasm/libcrux-ml-dsa/rust-toolchain.toml"), "utf8").match(/channel = "([^"]+)"/) ?? [])[1] ?? null,
      target: "wasm32-unknown-unknown", build: "npm run libcrux:wasm (scripts/libcrux-wasm.sh): rebuilds and compares byte for byte",
    },
  };
  writeFileSync(RECORD, JSON.stringify(record, null, 1) + "\n");
  console.log(`formal: wrote docs/evidence/formal-approval-model.json (${runs.size} runs)`);
}
