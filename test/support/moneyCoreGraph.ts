// The money-path core's runtime imports (test/money-core-boundary.test.ts): the files that decide and guard a payment
// (the policy and its approvals, the executors, the payouts, the passkey, the terms and their hash, Purser Cloud's
// engine), every file they reach through runtime imports (static, re-exports and literal dynamic imports; `import type`
// is erased and left out), and the edges by which they reach the presentation side: the site's pages and UI, the
// dashboard, the relay Worker, Purser Cloud's console, the film. Such an edge means that code shipped for showing things
// sits under the money path, where a change for a page can change what pays.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const rel = (p: string) => relative(ROOT, p).split(sep).join("/");
const isFile = (p: string) => existsSync(p) && statSync(p).isFile();

/** The money-path core: every .ts file under these (a path ending in .ts is one file). */
export const CORE = ["src/policy/", "src/executors/", "src/payouts/", "src/passkey/", "src/lib/terms.ts", "cloud/src/engine/"];
/** The presentation side, which the core must not reach. */
/** The presentation side, which the core must not reach: pages, UI, the dashboard, the relay (the site's server and the
 * Worker), the command-line entry points, Purser Cloud's console and its views, the film and video. */
export const PRESENTATION = ["src/ui/", "src/redesign/", "src/dashboard/", "src/film/", "src/video/", "src/relay/", "src/servers/", "src/cli/", "worker/", "cloud/src/console", "cloud/src/guest/"];

const inAny = (f: string, prefixes: string[]) => prefixes.some((p) => (p.endsWith(".ts") ? f === p : f.startsWith(p)));
export const isCore = (f: string) => inAny(f, CORE);
export const isPresentation = (f: string) => inAny(f, PRESENTATION);

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "node_modules" ? [] : walk(join(dir, e.name))) : /\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts") ? [join(dir, e.name)] : []));
}

/** Runtime import specifiers of a source file (no `import type`, no `export type`). */
export function runtimeImports(src: string): string[] {
  const out: string[] = [];
  // import x from "./a.js"; import { a, type B } from "./a.js"; import "./a.js"; export { a } from "./a.js"; export * from "./a.js"
  for (const m of src.matchAll(/^\s*(import|export)\s+(?!type\b)([^;]*?)\s*from\s*["']([^"']+)["']/gm)) {
    const clause = m[2]!;
    // `import { type A, type B } from` carries no runtime binding.
    if (/^\{[^}]*\}$/.test(clause.trim()) && clause.replace(/[{}]/g, "").split(",").map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith("type "))) continue;
    out.push(m[3]!);
  }
  for (const m of src.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) out.push(m[1]!);
  for (const m of src.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]!);
  return out;
}

function fileOf(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  return [base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"), base, `${base}.ts`, resolve(base, "index.ts")].find(isFile) ?? null;
}

/** Every file the core reaches at run time, and each edge from a file outside the presentation side into it. */
export function moneyCoreGraph(): { reached: string[]; crossings: string[] } {
  const core = [...walk(join(ROOT, "src")), ...walk(join(ROOT, "cloud/src"))].map(rel).filter(isCore);
  const seen = new Set<string>();
  const crossings = new Set<string>();
  const todo = [...core];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    if (isPresentation(f)) continue; // reached; what it imports in turn is the presentation side's own business
    for (const spec of runtimeImports(readFileSync(join(ROOT, f), "utf8"))) {
      if (!spec.startsWith(".")) continue;
      const hit = fileOf(join(ROOT, f), spec);
      if (!hit) continue;
      const to = rel(hit);
      if (isPresentation(to)) crossings.add(`${f} -> ${to}`);
      todo.push(to);
    }
  }
  return { reached: [...seen].sort(), crossings: [...crossings].sort() };
}
