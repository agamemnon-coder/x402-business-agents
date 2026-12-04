#!/usr/bin/env node
// purser-pq-scan: scan a repository's cryptography and write a CycloneDX CBOM, a PQ-readiness report and SARIF.
//
//   purser-pq-scan [path] [--out <dir>] [--roots a,b] [--as-of YYYY-MM-DD] [--fail-under <score>] [--json]
//
// Writes <out>/cbom.cdx.json, <out>/pq-readiness.json and <out>/pq-scan.sarif (out defaults to ./pq-scan-out), and
// prints the report. Exit 0, or 1 when the score is under --fail-under, 2 on a usage or configuration error.
// Offline: it reads files and writes the three outputs, nothing else.

import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { analyse, formatReport } from "./report.js";

export interface CliArgs { path: string; out: string; roots?: string[]; asOf: Date; failUnder: number | null; json: boolean }

export function parseArgs(argv: readonly string[], today: Date): CliArgs | string {
  const a: CliArgs = { path: ".", out: "pq-scan-out", asOf: today, failUnder: null, json: false };
  let positional = 0;
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    const v = () => {
      const x = argv[++i];
      if (x === undefined) throw new Error(`${k} needs a value`);
      return x;
    };
    try {
      if (k === "--out") a.out = v();
      else if (k === "--roots") a.roots = v().split(",").map((s) => s.trim()).filter(Boolean);
      else if (k === "--as-of") {
        const d = v();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return `--as-of ${d} is not a date (YYYY-MM-DD)`;
        a.asOf = new Date(`${d}T00:00:00Z`);
      } else if (k === "--fail-under") {
        const n = Number(v());
        if (!Number.isInteger(n) || n < 0 || n > 100) return "--fail-under takes a whole number from 0 to 100";
        a.failUnder = n;
      } else if (k === "--json") a.json = true;
      else if (k === "--help" || k === "-h") return "usage";
      else if (k.startsWith("-")) return `unknown option ${k}`;
      else if (positional++ === 0) a.path = k;
      else return `unexpected argument ${k}`;
    } catch (e) {
      return (e as Error).message;
    }
  }
  return a;
}

const USAGE = "usage: purser-pq-scan [path] [--out <dir>] [--roots a,b] [--as-of YYYY-MM-DD] [--fail-under <score>] [--json]";

export function main(argv: readonly string[], today = new Date()): number {
  const args = parseArgs(argv, today);
  if (typeof args === "string") {
    if (args === "usage") {
      console.log(USAGE);
      return 0;
    }
    console.error(`purser-pq-scan: ${args}\n${USAGE}`);
    return 2;
  }
  let result;
  try {
    result = analyse(resolve(args.path), { asOf: args.asOf, roots: args.roots });
  } catch (e) {
    console.error(`purser-pq-scan: ${(e as Error).message}`);
    return 2;
  }
  const out = resolve(args.out);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "cbom.cdx.json"), `${JSON.stringify(result.cbom, null, 2)}\n`);
  writeFileSync(join(out, "pq-readiness.json"), `${JSON.stringify(result.report, null, 2)}\n`);
  writeFileSync(join(out, "pq-scan.sarif"), `${JSON.stringify(result.sarif, null, 2)}\n`);
  console.log(args.json ? JSON.stringify(result.report, null, 2) : formatReport(result.report));
  if (args.failUnder !== null && result.report.score.score < args.failUnder) {
    console.error(`purser-pq-scan: score ${result.report.score.score} is under ${args.failUnder}`);
    return 1;
  }
  return 0;
}

// Run when this file is the program. npm installs the bin as a symbolic link (node_modules/.bin/purser-pq-scan), and
// node gives the module its real path, so the link is resolved before comparing: without it, `npx purser-pq-scan`
// did nothing and exited 0.
const isMain = (argv1: string | undefined): boolean => {
  if (!argv1) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(argv1)).href;
  } catch {
    return import.meta.url === pathToFileURL(resolve(argv1)).href;
  }
};
if (isMain(process.argv[1])) process.exitCode = main(process.argv.slice(2));
