// P20-008: the runner's own configuration drift (src/ops/configDrift.ts). The refusals first: a changed policy file is a
// critical /health alert, an unreadable manifest is a finding (a check that cannot be made is not a pass), a changed
// non-money file is a warning; a clean tree raises nothing, and a folder the install does not ship is not drift.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { configFiles } from "../scripts/config-integrity.js";
import { checkConfigDrift, configDriftAlert, resetConfigDrift } from "../src/ops/configDrift.js";
import { health } from "../src/ops/health.js";
import { openDb } from "../src/db/open.js";

const ROOT = resolve(import.meta.dirname, "..");
const NOW = new Date("2026-12-12T10:00:00Z");
const dirs: string[] = [];

/** A copy of this checkout's security configuration and its manifest. */
function install(o: { withGithub?: boolean } = {}): string {
  const d = mkdtempSync(join(tmpdir(), "purser-drift-"));
  dirs.push(d);
  for (const f of [...configFiles(ROOT), "docs/security/config-integrity.json"]) {
    if (!o.withGithub && f.startsWith(".github/")) continue;
    mkdirSync(dirname(join(d, f)), { recursive: true });
    cpSync(join(ROOT, f), join(d, f));
  }
  return d;
}
afterEach(() => { resetConfigDrift(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe("configuration drift on the owner's machine", () => {
  it("refuses quietly passing a changed policy: a critical config_drift alert in /health", () => {
    const d = install();
    appendFileSync(join(d, "src/config/policy.ts"), "\n// changed on this machine\n");
    expect(checkConfigDrift(d, NOW)).toEqual([expect.stringMatching(/^src\/config\/policy\.ts: changed/)]);
    expect(configDriftAlert()).toMatchObject({ code: "config_drift", severity: "critical", since: NOW.toISOString() });
    const h = health(openDb(":memory:"), NOW);
    expect(h.status).toBe("alert");
    expect(h.alerts.map((a) => a.code)).toContain("config_drift");
  });
  it("refuses: a manifest that cannot be read is a critical finding, not a pass", () => {
    const d = install();
    writeFileSync(join(d, "docs/security/config-integrity.json"), "not json");
    expect(checkConfigDrift(d, NOW)).toEqual([expect.stringMatching(/cannot be read/)]);
    expect(configDriftAlert()?.severity).toBe("critical");
  });
  it("a changed file off the money path is a warning; a removed one inside a shipped folder is drift", () => {
    const d = install();
    appendFileSync(join(d, "scripts/deploy.ts"), "\n");
    rmSync(join(d, "cloud/wrangler.jsonc"));
    expect(checkConfigDrift(d, NOW).sort()).toEqual([expect.stringMatching(/^cloud\/wrangler\.jsonc: missing/), expect.stringMatching(/^scripts\/deploy\.ts: changed/)]);
    expect(configDriftAlert()?.severity).toBe("warning");
  });
  it("a clean install raises nothing, with or without the .github folder", () => {
    expect(checkConfigDrift(install(), NOW)).toEqual([]);
    expect(configDriftAlert()).toBeNull();
    expect(checkConfigDrift(install({ withGithub: true }), NOW)).toEqual([]);
    expect(health(openDb(":memory:"), NOW).alerts.map((a) => a.code)).not.toContain("config_drift");
  });
});
