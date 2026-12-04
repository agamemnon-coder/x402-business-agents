// npm run linux-node:ai-reader: the Linux node's local AI security reader (src/linuxNode/aiReader.ts), run by
// node-linux/systemd/purser-ai-reader.service. Reads the deterministic findings and a filtered tail of the node's logs,
// asks the local model over its Unix socket, writes the advisory (mode 0640). Advisory only; changes nothing else.
//
//   --socket <path>          llama-server's Unix socket (no TCP); without it, no model and the advisory says so
//   --check <file>           node-linux/check.sh --json output
//   --steward <file>         the Crypto Steward's report (npm run crypto-steward -- --json), optional
//   --findings-dir <dir>     *.json findings files ({findings: [...]}), e.g. the Purser Security agent's, optional
//   --journal-units a,b,c    units whose last lines are read with journalctl (fixed arguments, names checked)
//   --out <file>             where the advisory goes (JSON); the text form is printed
//   --model-pin <file>       node-linux/ai-reader/model.json (default), named in the advisory

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { askOverUnixSocket, CheckReport, FindingsFile, findingsFrom, formatAdvisory, StewardLike, writeAdvisory } from "../linuxNode/aiReader.js";

function args(argv: string[]): Map<string, string> {
  const m = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i]!, v = argv[i + 1];
    if (!k.startsWith("--") || v === undefined) throw new Error(`usage: ${k} needs a value`);
    m.set(k.slice(2), v);
  }
  return m;
}

const readJson = (p: string): unknown => JSON.parse(readFileSync(p, "utf8"));

function journal(units: string[]): string[] {
  const lines: string[] = [];
  for (const u of units) {
    if (!/^[A-Za-z0-9@._-]{1,80}$/.test(u)) throw new Error(`not a unit name: ${u}`);
    try {
      const out = execFileSync("journalctl", ["--no-pager", "--output=cat", "--lines=60", `--unit=${u}`], { encoding: "utf8", maxBuffer: 2_000_000, timeout: 30_000 });
      lines.push(...out.split("\n").filter(Boolean).map((l) => `${u}: ${l}`));
    } catch { lines.push(`${u}: (journal not readable)`); }
  }
  return lines;
}

async function main(): Promise<void> {
  const a = args(process.argv.slice(2));
  const check = a.has("check") && existsSync(a.get("check")!) ? CheckReport.parse(readJson(a.get("check")!)) : null;
  const steward = a.has("steward") ? StewardLike.parse(readJson(a.get("steward")!)) : null;
  const dir = a.get("findings-dir");
  const agent = dir && existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => FindingsFile.parse(readJson(join(dir, f)))) : [];
  const findings = findingsFrom(check, steward, agent);
  const logLines = a.has("journal-units") ? journal(a.get("journal-units")!.split(",")) : [];
  const pinPath = a.get("model-pin") ?? resolve(import.meta.dirname, "../../node-linux/ai-reader/model.json");
  const pin = existsSync(pinPath) ? (readJson(pinPath) as { file?: string; sha256?: string }) : {};
  const model = pin.file && pin.sha256 ? { file: pin.file, sha256: pin.sha256 } : null;
  const ask = a.has("socket") ? askOverUnixSocket(a.get("socket")!) : null;
  const advisory = await writeAdvisory(findings, logLines, ask, model, new Date());
  const out = a.get("out");
  if (out) {
    writeFileSync(`${out}.tmp`, `${JSON.stringify(advisory, null, 2)}\n`, { mode: 0o640 });
    renameSync(`${out}.tmp`, out);
  }
  process.stdout.write(`${formatAdvisory(advisory)}\n`);
}

main().catch((e: unknown) => {
  process.stderr.write(`ai reader: ${(e as Error).message}\n`);
  process.exit(1);
});
