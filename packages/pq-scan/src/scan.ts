// The scan: walk a repository's files (its roots, minus dependencies, builds and generated files), and for each
// catalogue asset record every file whose text uses it, with the line of the first use. Read-only, offline, no clock:
// the same tree gives the same result. Symbolic links are not followed, so a link cannot lead the walk out of the
// repository; files over 1 MB (bundles, minified code, data) are skipped and counted.

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { CATALOGUE, LANGUAGE_SUPPORT, type CatalogueAsset, type Language, type Pattern } from "./catalogue.js";
import { EMPTY_CONFIG, type ScanConfig } from "./config.js";

/** One place an asset is used: the repository-relative path (forward slashes) and the 1-based line. */
export interface Occurrence { location: string; line: number }

export interface ScanResult {
  /** The repository's absolute path. */
  root: string;
  config: ScanConfig;
  /** Per catalogue asset ref, where it is used (sorted by path); assets with none are absent. */
  occurrences: Map<string, Occurrence[]>;
  /** Files read, per language. */
  files: Record<Language, number>;
  /** Files skipped because they are larger than MAX_FILE_BYTES. */
  skippedLarge: number;
  /** Files that configure TLS key exchange and name an ML-KEM group (X25519MLKEM768): hybrid TLS. */
  hybridTls: Set<string>;
}

const TLS_REF = "crypto/protocol/tls-key-exchange";
const MLKEM_GROUP = /X25519MLKEM768|SecP256r1MLKEM768|SecP384r1MLKEM1024|X25519Kyber768/;

export const MAX_FILE_BYTES = 1_000_000;

const LANG: [RegExp, Language][] = [
  [/\.(?:[cm]?[jt]s|[jt]sx)$/, "js"],
  [/\.py$/, "python"],
  [/\.go$/, "go"],
  [/\.(?:java|kt)$/, "java"],
];
/** Directories never scanned: dependencies, builds, caches, version control. */
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "out", "coverage", "vendor", ".next", ".nuxt", "target", "__pycache__", ".venv", "venv", ".tox", ".claude", ".wrangler", ".stryker-tmp"]);
/** Files never scanned: type declarations, minified bundles, generated code (*.gen.*, *_pb2.py, *.pb.go). */
const SKIP_FILES = /\.d\.[cm]?ts$|\.min\.js$|\.gen\.[a-z]+$|_pb2\.py$|\.pb\.go$/;

export const languageOf = (path: string): Language | null => LANG.find(([re]) => re.test(path))?.[1] ?? null;

function walk(dir: string, out: string[]): void {
  let names: string[];
  try {
    names = readdirSync(dir).sort();
  } catch {
    return;
  }
  for (const n of names) {
    const p = join(dir, n);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(n)) walk(p, out);
    } else if (st.isFile() && languageOf(n) && !SKIP_FILES.test(n)) {
      out.push(p);
    }
  }
}

/** The line (1-based) where `re` first matches, or null. */
function firstLine(text: string, re: RegExp): number | null {
  const m = new RegExp(re.source, re.flags.replace("g", "")).exec(text);
  return m ? text.slice(0, m.index).split("\n").length : null;
}

/** Where in `text` the pattern holds: the earliest line of an `any` match, or null if it does not hold. */
function matchLine(text: string, p: Pattern): number | null {
  if (p.all && !p.all.every((re) => re.test(text))) return null;
  if (p.none && p.none.some((re) => re.test(text))) return null;
  let best: number | null = null;
  for (const re of p.any) {
    const l = firstLine(text, re);
    if (l !== null && (best === null || l < best)) best = l;
  }
  return best;
}

function uses(a: CatalogueAsset, lang: Language, text: string, path: string, extra: readonly RegExp[]): number | null {
  const found: number[] = [];
  const p = a.detect[lang];
  if (p) {
    const l = matchLine(text, p);
    if (l !== null) found.push(l);
  }
  if (extra.length) {
    const l = matchLine(text, { any: [...extra] });
    if (l !== null) found.push(l);
  }
  if (a.detect.path?.test(path)) found.push(1);
  return found.length ? Math.min(...found) : null;
}

/** Scans `repo` (a directory) with its settings; the catalogue's assets, found file by file. */
export function scanRepository(repo: string, config: ScanConfig = EMPTY_CONFIG, catalogue: readonly CatalogueAsset[] = CATALOGUE): ScanResult {
  const root = resolve(repo);
  const files: string[] = [];
  for (const r of config.roots) {
    const dir = resolve(root, r);
    if (dir !== root && !dir.startsWith(root + sep)) throw new Error(`root ${r} is outside ${root}`);
    walk(dir, files);
  }
  const occurrences = new Map<string, Occurrence[]>();
  const counts: Record<Language, number> = { js: 0, python: 0, go: 0, java: 0 };
  let skippedLarge = 0;
  const hybridTls = new Set<string>();
  for (const f of [...new Set(files)].sort()) {
    const rel = relative(root, f).split(sep).join("/");
    if (config.exclude.some((re) => re.test(rel))) continue;
    if (lstatSync(f).size > MAX_FILE_BYTES) {
      skippedLarge++;
      continue;
    }
    const lang = languageOf(f)!;
    counts[lang]++;
    const text = readFileSync(f, "utf8");
    // A hybrid this file builds from its parts (.pq-scan.json composites): each part's use here is the hybrid's.
    const partOf = new Map<string, string>();
    for (const [ref, c] of Object.entries(config.composites ?? {})) if (c.files.some((re) => re.test(rel))) for (const p of c.parts) partOf.set(p, ref);
    const here = new Map<string, number>();
    for (const a of catalogue) {
      const line = uses(a, lang, text, rel, config.patterns[a.ref] ?? []);
      if (line === null) continue;
      const ref = partOf.get(a.ref) ?? a.ref;
      here.set(ref, Math.min(here.get(ref) ?? line, line));
      if (a.ref === TLS_REF && MLKEM_GROUP.test(text)) hybridTls.add(rel);
    }
    for (const [ref, line] of here) {
      const list = occurrences.get(ref) ?? [];
      list.push({ location: rel, line });
      occurrences.set(ref, list);
    }
  }
  return { root, config, occurrences, files: counts, skippedLarge, hybridTls };
}

/** Which languages a scan read, with whether each is supported or a partial stub. */
export function languagesRead(r: ScanResult): { language: Language; files: number; support: "supported" | "partial" }[] {
  return (Object.keys(r.files) as Language[]).filter((l) => r.files[l] > 0).map((language) => ({ language, files: r.files[language], support: LANGUAGE_SUPPORT[language] }));
}
