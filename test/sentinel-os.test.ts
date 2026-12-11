// Purser Sentinel's Purser OS layer: every CIS-mapped setting still in its file, every pinned input pinned by a hash.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { CIS_MAP, OS_PINS, osSensor } from "../src/sentinel/sensors/os.js";

const C = "a".repeat(40), H = "b".repeat(64);
function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "sentinel-os-"));
  for (const [p, v] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), v); }
  return root;
}
const cis = (rows: [string, string, string][]) => `# map\n\nA mapping by area: no CIS-CAT run has been recorded.\n\n| CIS area | Setting | File | Test |\n|---|---|---|---|\n${rows.map(([a, s, f]) => `| ${a} | \`${s}\` | \`${f}\` | \`test/x.test.ts\` |`).join("\n")}\n`;
const good = () => ({
  [CIS_MAP]: cis([["ASLR", "kernel.randomize_va_space = 2", "etc/90.conf"], ["SSH", "disable sshd.service", "etc/10.preset"]]),
  "etc/90.conf": "kernel.randomize_va_space = 2\n", "etc/10.preset": "disable sshd.service\n",
  [OS_PINS[0]!]: `# x\nTOOL_TAG=v1\nTOOL_COMMIT=${C}\nIMG_SHA256=${H}\nURL=https://example.org/x\n`,
});

describe("osSensor", () => {
  it("is unmeasured without the CIS map", () => {
    expect(osSensor(repo({})).measured).toBe(false);
  });

  it("holds when every mapped setting is in its file and every input is pinned", () => {
    const r = osSensor(repo(good()));
    expect(r.findings.filter((f) => f.severity !== "info")).toEqual([]);
    expect(r.facts).toMatchObject({ cis_rows: 2, cis_holding: 2, pins: 3, pins_loose: 0 });
  });

  it("says plainly that the mapping is not a certified scan", () => {
    expect(osSensor(repo(good())).findings).toEqual([expect.objectContaining({ kind: "no-certified-scan", severity: "info" })]);
  });

  it("refuse: a setting removed from its file is high, a file gone is high", () => {
    const g = good();
    const r1 = osSensor(repo({ ...g, "etc/90.conf": "kernel.randomize_va_space = 0\n" })).findings;
    expect(r1).toContainEqual(expect.objectContaining({ layer: "purser-os", kind: "setting-missing", severity: "high", subject: "kernel.randomize_va_space = 2" }));
    const { ["etc/10.preset"]: _gone, ...noFile } = g;
    expect(osSensor(repo(noFile)).findings).toContainEqual(expect.objectContaining({ kind: "setting-missing", severity: "high", subject: "disable sshd.service" }));
  });

  it("refuse: a tag without its commit, or a malformed hash, is a loose pin", () => {
    const g = good();
    const r = osSensor(repo({ ...g, [OS_PINS[0]!]: `OTHER_TAG=v2\nTOOL_COMMIT=${C.slice(1)}\nIMG_SHA256=xyz\n` })).findings.filter((f) => f.kind === "pin-loose").map((f) => f.subject).sort();
    expect(r).toEqual(["IMG_SHA256", "OTHER_TAG", "TOOL_COMMIT"]);
  });
});
