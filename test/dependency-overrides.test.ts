// Every override in package.json is explained in docs/dependencies.md: why it exists and when to look at it again
// (2 December: two of the eight had no reason anywhere, and one, @x402/extensions at 2.30.0, had outlived its reason and
// held @x402/express's own dependency two minors back). An override without a row, or a row for an override that is
// gone, fails here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { dependencies: Record<string, string>; overrides: Record<string, unknown> };
const doc = readFileSync(new URL("../docs/dependencies.md", import.meta.url), "utf8");

/** The overrides table's rows: package, version, why, until. */
function rows(): { name: string; version: string; why: string; until: string }[] {
  const start = doc.indexOf("## Overrides");
  const table = doc.slice(start).split("\n").filter((l) => l.startsWith("| `"));
  return table.map((l) => {
    const cells = l.split("|").slice(1, -1).map((c) => c.trim());
    return { name: cells[0]!.replace(/`/g, ""), version: cells[1]!.replace(/`/g, ""), why: cells[2]!, until: cells[3]! };
  });
}

/** Each override as "name" with its version, or "parent > child" for a nested one. */
function overrides(): { name: string; version: string }[] {
  return Object.entries(pkg.overrides).flatMap(([k, v]) => (typeof v === "string" ? [{ name: k, version: v }] : Object.entries(v as Record<string, string>).map(([c, cv]) => ({ name: `${k} > ${c}`, version: cv }))));
}

describe("package.json's overrides", () => {
  it("each has a row in docs/dependencies.md with its version, its reason and when to look again, and no row is left over", () => {
    const r = rows();
    expect(r.map((x) => `${x.name} ${x.version}`).sort()).toEqual(overrides().map((o) => `${o.name} ${o.version}`).sort());
    for (const x of r) {
      expect({ name: x.name, why: x.why.length > 40 }).toEqual({ name: x.name, why: true });
      expect({ name: x.name, until: /\b20\d\d-\d\d-\d\d\b/.test(x.until) }).toEqual({ name: x.name, until: true });
    }
  });

  it("has no override for @x402/extensions (it follows @x402/express) and no direct dependency on @x402/evm (never imported)", () => {
    expect(pkg.overrides).not.toHaveProperty("@x402/extensions");
    expect(pkg.dependencies).not.toHaveProperty("@x402/evm");
    const lock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8")) as { packages: Record<string, { version: string; dependencies?: Record<string, string> }> };
    expect(lock.packages["node_modules/@x402/extensions"]!.version).toBe(lock.packages["node_modules/@x402/express"]!.version);
    expect(lock.packages[""]!.dependencies).not.toHaveProperty("@x402/evm");
  });
});
