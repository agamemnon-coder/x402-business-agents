// The asset register (docs/security/asset-register.md, P01-001 and P20-001) names every Worker config, every Sentinel
// sensor and every family of security events the code raises: a new one fails here until it is added.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const page = readFileSync("docs/security/asset-register.md", "utf8");
const ts = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? ts(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []);

describe("the asset register", () => {
  it("names every Worker config", () => {
    const configs = ["worker", "cloud"].flatMap((d) => readdirSync(d).filter((f) => /^wrangler.*\.jsonc?$/.test(f)).map((f) => `${d}/${f}`));
    expect(configs.length).toBeGreaterThanOrEqual(3);
    for (const c of configs) expect(page, c).toContain(`\`${c}\``);
  });

  it("names every Sentinel sensor", () => {
    const sensors = readdirSync("src/sentinel/sensors").filter((f) => f.endsWith(".ts") && f !== "util.ts").map((f) => f.replace(/\.ts$/, ""));
    expect(sensors.length).toBeGreaterThan(5);
    for (const s of sensors) expect(page, s).toContain(`\`${s}\``);
  });

  it("names every family of security events the code raises", () => {
    const families = new Set<string>();
    for (const f of [...ts("cloud/src"), ...ts("src")]) {
      for (const m of readFileSync(f, "utf8").matchAll(/(?:tellWhoHears\(c, |kind: )"([a-z_]+)\.[a-z_.]+"/g)) families.add(m[1]!);
    }
    expect(families.size).toBeGreaterThan(20);
    const missing = [...families].filter((x) => !page.includes(`\`${x}\``));
    expect(missing).toEqual([]);
  });
});
