// What a lockfile locks, for the three package registries Purser uses. Read by the snapshots' maker
// (scripts/open-advisories.ts) and again by the ranking, which asks whether a package is still there.
import { z } from "zod";

export type Ecosystem = "npm" | "crates.io" | "PyPI";
export interface Locked { ecosystem: Ecosystem; name: string; version: string }

/** The packages a lockfile fixes: package-lock.json (v2 and v3), Cargo.lock or a pip requirements file. */
export function lockedPackages(path: string, text: string): Locked[] {
  const out = new Map<string, Locked>();
  const add = (ecosystem: Ecosystem, name: string, version: string) => out.set(`${name}@${version}`, { ecosystem, name, version });
  if (/package-lock\.json$/.test(path)) {
    const lock = z.object({ packages: z.record(z.string(), z.object({ name: z.string().optional(), version: z.string().optional(), link: z.boolean().optional() }).passthrough()) }).parse(JSON.parse(text));
    for (const [at, p] of Object.entries(lock.packages)) {
      const i = at.lastIndexOf("node_modules/");
      if (i >= 0 && p.version && !p.link) add("npm", p.name ?? at.slice(i + 13), p.version);
    }
  } else if (/Cargo\.lock$/.test(path)) {
    for (const b of text.split("[[package]]").slice(1)) {
      const name = b.match(/^name = "([^"]+)"$/m)?.[1], version = b.match(/^version = "([^"]+)"$/m)?.[1];
      if (name && version) add("crates.io", name, version);
    }
  } else if (/requirements\.txt$/.test(path)) {
    for (const m of text.matchAll(/^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?==([^\s;\\]+)/gm)) add("PyPI", m[1]!, m[2]!);
  } else throw new Error(`${path}: a kind of lockfile this does not read`);
  if (!out.size) throw new Error(`${path}: no package found in it`);
  return [...out.values()];
}
