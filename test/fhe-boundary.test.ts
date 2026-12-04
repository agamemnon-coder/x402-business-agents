// The FHE prototype stays off every deployed bundle (docs/security/fhe.md): nothing outside src/fhe/ and its own demo
// (src/cli/fheDemo.ts, `npm run fhe:demo`) imports src/fhe/ or node-seal, nothing imports the demo, and node-seal is a
// dev dependency only, so no Worker, appliance, notary or server build pulls it in. Breaks on the first such import.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const rel = (p: string) => relative(ROOT, p).split(sep).join("/");
const SCANNED = ["src", "cloud/src", "worker", "notary/src", "pq-authenticator", "scripts", "appliance", "node-linux", "packages"];
const OWN = (f: string) => f.startsWith("src/fhe/") || f === "src/cli/fheDemo.ts";

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (["node_modules", "dist", "target", ".wrangler"].includes(e.name) ? [] : walk(join(dir, e.name))) : /\.(?:[cm]?[jt]sx?)$/.test(e.name) && !e.name.endsWith(".d.ts") ? [join(dir, e.name)] : []);
}

/** Every module specifier a file names: static (type-only included), re-exports, side-effect and dynamic imports, require. */
function specifiers(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^\s*(?:import|export)\s[^;]*?\bfrom\s*["']([^"']+)["']/gm)) out.push(m[1]!);
  for (const m of src.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) out.push(m[1]!);
  for (const m of src.matchAll(/\b(?:import|require)\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]!);
  return out;
}

/** Where a specifier points, as a repository path for a relative one, or the package name. */
const target = (file: string, spec: string) => (spec.startsWith(".") ? rel(resolve(dirname(join(ROOT, file)), spec)).replace(/\.js$/, ".ts") : spec);

function edges(): string[] {
  const found: string[] = [];
  for (const dir of SCANNED) {
    for (const abs of walk(join(ROOT, dir))) {
      const f = rel(abs);
      if (OWN(f)) continue;
      for (const spec of specifiers(readFileSync(abs, "utf8"))) {
        const t = target(f, spec);
        if (t === "node-seal" || t.startsWith("node-seal/") || t.startsWith("src/fhe/") || t === "src/cli/fheDemo.ts") found.push(`${f} -> ${t}`);
      }
    }
  }
  return found.sort();
}

describe("the FHE prototype's import boundary", () => {
  it("reads every kind of import, type-only and dynamic included", () => {
    expect(specifiers('import { a } from "./a.js";\nimport type { B } from "node-seal";\nexport * from "../fhe/c.js";\nimport "./d.js";\nconst e = await import("node-seal");'))
      .toEqual(["./a.js", "node-seal", "../fhe/c.js", "./d.js", "node-seal"]);
    expect(target("src/cli/x.ts", "../fhe/gate.js")).toBe("src/fhe/gate.ts");
  });

  it("is imported by nothing outside src/fhe/ and its demo, so no deployed bundle can reach it", () => {
    expect(edges()).toEqual([]);
  });

  it("keeps node-seal a dev dependency, never a runtime one", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    expect(pkg.dependencies?.["node-seal"]).toBeUndefined();
    expect(pkg.devDependencies?.["node-seal"]).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
