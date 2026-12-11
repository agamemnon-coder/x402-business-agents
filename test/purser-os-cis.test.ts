// docs/security/os/cis-mapping.md (P06-043): every mapped CIS area names a setting the image holds, in a file that
// exists, and a test that reads that file. Departures are written down, each with what replaces it.
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vitest";

const page = readFileSync("docs/security/os/cis-mapping.md", "utf8");
const rows = page.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| CIS area") && !l.startsWith("|---"))
  .map((l) => l.split("|").slice(1, -1).map((c) => c.trim().replace(/^`|`$/g, "")));

describe("the CIS mapping of Purser OS", () => {
  it("maps the benchmark's main areas", () => {
    expect(rows.length).toBeGreaterThanOrEqual(15);
    for (const area of ["Process hardening", "Network parameters", "Host firewall", "Logging and auditing", "Remote access", "Time synchronisation", "Software updates"]) {
      expect(rows.some((r) => r[0]!.startsWith(area)), area).toBe(true);
    }
  });

  it("each row: the file holds the setting, and the test named reads that file", () => {
    for (const [area, setting, file, test] of rows) {
      expect(existsSync(file!), `${area}: ${file}`).toBe(true);
      const text = readFileSync(file!, "utf8");
      expect(text.split("\n").some((l) => l.trim() === setting || l.includes(setting!)), `${area}: ${setting}`).toBe(true);
      expect(existsSync(test!), test).toBe(true);
      expect(readFileSync(test!, "utf8"), `${test} reads ${basename(file!)}`).toContain(basename(file!));
    }
  });

  it("writes down its departures: partitions, AIDE, SSH, passwords, the boot loader", () => {
    const dep = page.slice(page.indexOf("## Departures"));
    for (const d of ["partitions", "AIDE", "SSH", "Password", "Bootloader"]) expect(dep, d).toContain(d);
  });
});
