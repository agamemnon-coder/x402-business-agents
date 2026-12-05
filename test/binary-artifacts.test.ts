// Scorecard's Binary-Artifacts (5 Dec): every committed .wasm is rebuilt from its source by binary-artifacts.yml and
// checked against a SHA-256 listed there, which must be the committed file's own and the one its loader pins. A new
// .wasm without a rebuild there, or a pin that drifts from the file, fails here.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

const text = readFileSync(new URL("../.github/workflows/binary-artifacts.yml", import.meta.url), "utf8");
const wf = parseYaml(text) as { permissions: unknown; jobs: { rebuild: { permissions: unknown; strategy: { matrix: { include: { name: string; build: string; pins: string }[] } }; steps: { uses?: string; with?: Record<string, string> }[] } } };
const tracked = execFileSync("git", ["ls-files", "*.wasm"], { encoding: "utf8" }).trim().split("\n").filter(Boolean).sort();
const pins = new Map(wf.jobs.rebuild.strategy.matrix.include.flatMap((m) => m.pins.trim().split("\n").map((l) => { const [h, f] = l.trim().split(/\s+/); return [f!, h!] as const; })));

const NOT_YET_REPRODUCIBLE = ["verified/guard-wasm/purser_guard_core.wasm"];

describe("binary-artifacts.yml", () => {
  it("rebuilds every committed .wasm, and pins each at its committed SHA-256", () => {
    // guard-core is the one not rebuilt there yet: not reproducible across machines (5 Dec 2026, first GitHub run). It
    // stays pinned by its loader (below), and this list names it so a second gap cannot slip in unnoticed.
    expect([...pins.keys()].sort()).toEqual(tracked.filter((f) => !NOT_YET_REPRODUCIBLE.includes(f)));
    expect(tracked).toHaveLength(10);
    expect(text).toContain("guard-core (verified/guard-wasm/purser_guard_core.wasm) is not in this list yet");
    for (const f of tracked.filter((x) => pins.has(x))) expect({ f, sha: createHash("sha256").update(readFileSync(f)).digest("hex") }).toEqual({ f, sha: pins.get(f) });
  });

  it("each pin is also the one the file's loader or record holds", () => {
    const where: Record<string, string> = {
      "stark/wasm/purser_stark_verify.wasm": "src/proof/stark.ts", "verified/zk/verify-wasm/purser_zk_verify.wasm": "src/verified/zkGuard.ts", "mpctls/wasm/purser_mpctls_verify.wasm": "src/proof/mpcTls.ts",
    };
    for (const [f, src] of Object.entries(where)) expect({ f, pinned: readFileSync(src, "utf8").includes(pins.get(f)!) }).toEqual({ f, pinned: true });
    const guard = "verified/guard-wasm/purser_guard_core.wasm";
    expect(readFileSync("src/verified/guardCore.ts", "utf8")).toContain(createHash("sha256").update(readFileSync(guard)).digest("hex"));
    const zoo = readFileSync("src/crypto/pqzoo/families.ts", "utf8");
    for (const [f, h] of pins) if (f.startsWith("src/crypto/pqzoo/")) expect({ f, pinned: zoo.includes(h) }).toEqual({ f, pinned: true });
  });

  it("builds with the repository's own scripts, read-only, egress blocked, actions pinned by commit", () => {
    expect(wf.permissions).toEqual({});
    expect(wf.jobs.rebuild.permissions).toEqual({ contents: "read" });
    for (const m of wf.jobs.rebuild.strategy.matrix.include) expect(m.build).toMatch(/^bash scripts\/[\w/-]+\.sh( --write)?$/);
    const [h, ...rest] = wf.jobs.rebuild.steps;
    expect(h!.uses).toMatch(/^step-security\/harden-runner@[0-9a-f]{40}$/);
    expect(h!.with!["egress-policy"]).toBe("block");
    for (const s of rest.filter((x) => x.uses)) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    expect(text).toContain("git diff --exit-code --stat -- '*.wasm'");
  });
});
