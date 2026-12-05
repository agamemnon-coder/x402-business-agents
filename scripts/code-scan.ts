// npm run code-scan [-- --write]: the malicious-code scan (ASVS 4.0.3 V10.1.1, V10.2.3, V10.2.4, V10.2.6; Level 3;
// 5 December 2026). It finds, in the product's own code (src/, cloud/src/, worker/src/; generated *.gen.ts files and
// declarations left out), every place that can hide malicious behaviour, by kind:
//   network       outbound connections (fetch, sockets, http/https/net/tls modules, WebSocket)
//   process       starting programs (child_process, spawn, exec, execFile)
//   file-write    writing, moving or deleting files (write*, append*, unlink*, rm*, rename*, chmod*)
//   dynamic-code  code made at run time (eval, new Function, vm)
//   time-literal  a fixed calendar date compared or built in code (a time bomb's shape: new Date("2026-..."),
//                 Date.parse("2026-..."), Date.UTC(2026, ...), getFullYear() compared with a number, an ISO date string
//                 compared with < or >)
//   opaque-blob   a string literal of 400 or more base64 or hex characters (an embedded binary or obfuscated code)
//   credential    a literal that looks like a hard-coded account or key (password=, secret=, apikey=, BEGIN PRIVATE KEY)
// and holds each file's count per kind to the reviewed baseline docs/security/code-scan.json. A new place of any kind,
// in any file, fails test/code-scan.test.ts until the baseline is written again (--write) and that change is reviewed
// with the code: CODEOWNERS covers the baseline, so nobody adds a network call, a program run, a date check or an
// embedded blob without a person seeing it named. Third-party code is covered by npm's lockfile integrity, OSV-Scanner,
// npm audit and Dependabot (.github/workflows/), not by this scan.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

export const ROOTS = ["src", "cloud/src", "worker/src"];
export const BASELINE = "docs/security/code-scan.json";

export const KINDS: Record<string, RegExp> = {
  "network": /\bfetch\s*\(|\bnew WebSocket\s*\(|from\s+["']node:(net|tls|http|https|http2|dgram)["']|\bconnect\s*\(\s*\{/g,
  "process": /from\s+["']node:child_process["']|\b(spawn|spawnSync|execFile|execFileSync|execSync|fork)\s*\(/g,
  "file-write": /\b(writeFileSync|writeFile|appendFileSync|appendFile|unlinkSync|unlink|rmSync|rm|renameSync|rename|chmodSync|chmod|createWriteStream|copyFileSync|mkdtempSync)\s*\(/g,
  "dynamic-code": /\beval\s*\(|\bnew\s+Function\s*\(|from\s+["']node:vm["']/g,
  "time-literal": /new Date\(\s*["'`]\d{4}-|Date\.parse\(\s*["'`]\d{4}-|Date\.UTC\(\s*20\d\d|getU?T?C?FullYear\(\)\s*[<>=!]=?=?\s*\d{4}|[<>]=?\s*["'`]\d{4}-\d{2}-\d{2}|["'`]\d{4}-\d{2}-\d{2}[^"'`\n]{0,20}["'`]\s*[<>]=?(?!>)/g,
  "opaque-blob": /["'`][A-Za-z0-9+/=]{400,}["'`]|["'`][0-9a-fA-F]{400,}["'`]/g,
  "credential": /(password|passwd|secret|api[_-]?key)\s*[:=]\s*["'`][^"'`\s]{8,}["'`]|-----BEGIN [A-Z ]*PRIVATE KEY-----/gi,
};

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(ts|mts|js|mjs)$/.test(name) && !/\.gen\.ts$|\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

export type Scan = Record<string, Record<string, number>>;

/** Each file's count per kind (only kinds it has), sorted by path. */
export function scanCode(root = "."): Scan {
  const out: Scan = {};
  for (const r of ROOTS) {
    for (const f of files(join(root, r)).sort()) {
      const text = readFileSync(f, "utf8");
      const counts: Record<string, number> = {};
      for (const [kind, re] of Object.entries(KINDS)) {
        const n = [...text.matchAll(re)].length;
        if (n) counts[kind] = n;
      }
      if (Object.keys(counts).length) out[relative(root, f).split("\\").join("/")] = counts;
    }
  }
  return out;
}

/** What differs from the baseline: each file and kind whose count changed. */
export function scanDiff(baseline: Scan, now: Scan): string[] {
  const out: string[] = [];
  for (const f of [...new Set([...Object.keys(baseline), ...Object.keys(now)])].sort()) {
    for (const k of Object.keys(KINDS)) {
      const a = baseline[f]?.[k] ?? 0, b = now[f]?.[k] ?? 0;
      if (a !== b) out.push(`${f}: ${k} ${a} -> ${b}`);
    }
  }
  return out;
}

export function totals(s: Scan): Record<string, number> {
  const t: Record<string, number> = Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0]));
  for (const c of Object.values(s)) for (const [k, n] of Object.entries(c)) t[k]! += n;
  return t;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const now = scanCode();
  if (process.argv.includes("--write")) {
    writeFileSync(BASELINE, `${JSON.stringify({ note: "npm run code-scan -- --write (scripts/code-scan.ts); each change is reviewed with the code that makes it", totals: totals(now), files: now }, null, 1)}\n`);
    console.log(`written: ${BASELINE}`, totals(now));
  } else {
    const diff = scanDiff((JSON.parse(readFileSync(BASELINE, "utf8")) as { files: Scan }).files, now);
    for (const d of diff) console.log(d);
    if (diff.length) { console.error(`${diff.length} change(s) from the reviewed baseline; review them, then npm run code-scan -- --write`); process.exit(1); }
    console.log("code-scan: the code matches the reviewed baseline", totals(now));
  }
}
