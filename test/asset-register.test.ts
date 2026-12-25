// The asset register (docs/security/asset-register.md, P01-001 and P20-001) names every Worker config, every Sentinel
// sensor and every family of security events the code raises: a new one fails here until it is added.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const page = readFileSync("docs/security/asset-register.md", "utf8");
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? sources(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []);

describe("the asset register", () => {
  it("names every Worker config", () => {
    const configs = ["worker", "cloud"].flatMap((d) => readdirSync(d).filter((f) => /^wrangler.*\.jsonc?$/.test(f)).map((f) => `${d}/${f}`));
    expect(configs.length).toBeGreaterThanOrEqual(3);
    for (const c of configs) expect(page, c).toContain(`\`${c}\``);
  });

  // 24 Dec 2026: until then only the config files were named, so a new store or queue could go in unseen (ISO 27001 A.5.9).
  it("names every binding of every Worker and what is behind it, and none that is gone", () => {
    const section = page.split("## What each Worker is connected to")[1]!.split("\n## ")[0]!;
    const rows = [...section.matchAll(/^\| `([a-z0-9-]+)` \| ([^|]+) \| ([^|]+) \|/gm)].map((m) => ({ worker: m[1]!, bindings: [...m[2]!.matchAll(/`([A-Z0-9_]+)`/g)].map((b) => b[1]!), what: m[3]! }));
    const written = rows.flatMap((r) => r.bindings.map((b) => `${r.worker} ${b}`)).sort();
    const real: string[] = [];
    // Settings and code, not something a Worker is connected to. Any other key with a list in it is read for bindings.
    const NOT = new Set(["$schema", "name", "main", "vars", "assets", "routes", "migrations", "define", "alias", "rules", "observability", "triggers", "placement", "compatibility_flags"]);
    for (const f of ["worker", "cloud"].flatMap((d) => readdirSync(d).filter((x) => /^wrangler.*\.jsonc?$/.test(x)).map((x) => `${d}/${x}`))) {
      const config = (ts.parseConfigFileTextToJson(f, readFileSync(f, "utf8")) as { config: Record<string, unknown> }).config;
      const worker = String(config.name);
      const walk = (v: unknown): void => {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (typeof v !== "object" || v === null) return;
        const o = v as Record<string, unknown>;
        const id = o.binding ?? o.name;
        if (typeof id === "string") {
          real.push(`${worker} ${id}`);
          const row = rows.find((r) => r.worker === worker && r.bindings.includes(id));
          for (const k of ["database_name", "bucket_name", "class_name", "queue", "service", "entrypoint"]) if (typeof o[k] === "string") expect(row?.what ?? "", `${worker} ${id}: ${k}`).toContain(`\`${o[k]}\``);
        }
        if (typeof o.dead_letter_queue === "string") expect(section, "dead letter queue").toContain(`\`${o.dead_letter_queue}\``);
        for (const x of Object.values(o)) walk(x);
      };
      for (const [k, v] of Object.entries(config)) if (!NOT.has(k)) walk(v);
    }
    expect(real.length).toBeGreaterThan(15);
    expect(written).toEqual([...new Set(real)].sort());
  });

  it("names every Sentinel sensor", () => {
    const sensors = readdirSync("src/sentinel/sensors").filter((f) => f.endsWith(".ts") && f !== "util.ts").map((f) => f.replace(/\.ts$/, ""));
    expect(sensors.length).toBeGreaterThan(5);
    for (const s of sensors) expect(page, s).toContain(`\`${s}\``);
  });

  it("names every family of security events the code raises", () => {
    const families = new Set<string>();
    for (const f of [...sources("cloud/src"), ...sources("src")]) {
      for (const m of readFileSync(f, "utf8").matchAll(/(?:tellWhoHears\(c, |kind: )"([a-z_]+)\.[a-z_.]+"/g)) families.add(m[1]!);
    }
    expect(families.size).toBeGreaterThan(20);
    const missing = [...families].filter((x) => !page.includes(`\`${x}\``));
    expect(missing).toEqual([]);
  });
});
