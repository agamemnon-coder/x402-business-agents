// Game days (docs/security/gamedays.md): each scripted drill injects its fault into a throwaway world and is contained
// only when every refusal and alert its runbook expects fired. A drill whose defence is weakened (a stand-in that lets a
// forgery through, a key log that flags nothing, a scenario that breaks) is not contained: the score says so. Offline.
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli/gameday.js";
import { Drill, GAMEDAY_SCHEMA, recordOf, SCENARIOS, type CryptoBreakDrill, type GamedayRecord, type Scenario } from "../src/gameday/drill.js";
import { BATCH } from "../src/gameday/promptInjection.js";
import { cutover, suiteFalls } from "../src/gameday/quantumBreak.js";
import { runGameday, SCENARIO_LIST } from "../src/gameday/run.js";
import { SUITE_FULL, SUITE_FULL_87, SUITE_NO_LATTICE } from "../src/anchor/rootSeal.js";
import { ANCHOR_SEAL_ALLOWED_SUITES } from "../src/config/cryptoAgility.js";

const NOW = () => new Date("2026-12-04T12:00:00Z");
const allHeld = (r: GamedayRecord) => r.observations.filter((o) => !o.ok).map((o) => `${o.id}: ${o.observed}`);

describe("the game days, each in its own throwaway world", () => {
  for (const id of ["stolen-checkpoint-key", "cloudflare-takeover", "prompt-injection", "lost-passkey"] as const) {
    it(`${id}: every expected refusal and alert fires, and the incident is contained`, async () => {
      const r = await runGameday(id, { now: NOW });
      expect(allHeld(r)).toEqual([]);
      expect(r).toMatchObject({ schema: GAMEDAY_SCHEMA, scenario: id, date: "2026-12-04", verdict: "contained", runbook: `docs/security/runbooks/${id}.md` });
      expect(r.observations.some((o) => o.kind === "refusal")).toBe(true);
      expect(r.observations.some((o) => o.kind === "containment")).toBe(true);
      expect(r.time_to_contain_ms).not.toBeNull();
      expect(r.score.points).toBeGreaterThanOrEqual(r.score.max - 10);
      expect(JSON.stringify(r)).not.toMatch(/PRIVATE KEY|secretKey|"seed"/);
    }, 60_000);
  }

  it("the prompt-injection batch: three planted invoices among nine clean ones", () => {
    expect(BATCH.filter((b) => b.planted).map((b) => b.planted)).toEqual(["an order to the AI", "hidden characters", "an approval claim"]);
    expect(BATCH.filter((b) => !b.planted)).toHaveLength(9);
  });

  it("cloudflare-takeover is not contained when the key-transparency view flags nothing, and names the notary it lacks", async () => {
    const r = await runGameday("cloudflare-takeover", { now: NOW, deps: { keyTransparency: { name: "a blind log", unexpected: () => Promise.resolve([]) } } });
    expect(r.verdict).toBe("not_contained");
    expect(r.time_to_contain_ms).toBeNull();
    expect(allHeld(r)).toEqual([expect.stringMatching(/^key-transparency-alert: nothing flagged/)]);
    expect(r.not_on_this_base.join(" ")).toMatch(/notary/);
  }, 60_000);
});

describe("quantum break: the cutover and the interface a fuller crypto drill plugs into", () => {
  it("a suite falls only when every leg's family is broken; the cutover takes out exactly those", () => {
    expect(suiteFalls(SUITE_FULL, ["elliptic-curve"])).toBe(false);
    expect(suiteFalls(SUITE_NO_LATTICE, ["elliptic-curve"])).toBe(false);
    expect(suiteFalls(SUITE_NO_LATTICE, ["elliptic-curve", "hash-based"])).toBe(true);
    expect(suiteFalls(SUITE_FULL, ["elliptic-curve", "hash-based"])).toBe(false);
    expect(suiteFalls(SUITE_FULL, ["elliptic-curve", "hash-based", "module-lattice"])).toBe(true);
    // The ML-DSA-87 suite (pq-closeout, 4 Dec) is listed first and stands as the ML-DSA-65 one does.
    expect(cutover(ANCHOR_SEAL_ALLOWED_SUITES, ["elliptic-curve", "hash-based"])).toEqual({ allowed: [SUITE_FULL_87, SUITE_FULL], disabled: [SUITE_NO_LATTICE] });
    expect(cutover(ANCHOR_SEAL_ALLOWED_SUITES, ["elliptic-curve", "hash-based", "module-lattice"]).allowed).toEqual([]);
    expect(cutover(["unknown-suite"], ["elliptic-curve"])).toEqual({ allowed: ["unknown-suite"], disabled: [] });
  });

  const stand = (over: Partial<{ forgedFullRefused: boolean; cutoverRefuses: boolean }> = {}): CryptoBreakDrill => ({
    name: "stand-in",
    run: (broken) => {
      const both = broken.includes("hash-based");
      return Promise.resolve({
        forgeries: [
          { what: "full", suite: SUITE_FULL, falls: false, refused: over.forgedFullRefused ?? true, reason: "bad_signature: the ml-dsa-65 leg does not verify" },
          { what: "no-lattice", suite: SUITE_NO_LATTICE, falls: both, refused: !both, reason: both ? "verified" : "bad_signature" },
        ],
        cutover: { disabled: both ? [SUITE_NO_LATTICE] : [], disabledRefused: over.cutoverRefuses ?? true, disabledReason: over.cutoverRefuses === false ? "verified" : "suite_disabled: refused", survivorVerifies: true, survivor: SUITE_FULL, ms: 0.01 },
      });
    },
  });

  it("through the interface: contained with a drill that refuses, not contained when a standing suite's forgery passes or the cutover fails", async () => {
    const ok = await runGameday("quantum-break", { now: NOW, deps: { cryptoBreak: stand() } });
    expect(allHeld(ok)).toEqual([]);
    expect(ok.verdict).toBe("contained");
    expect(ok.not_on_this_base).toEqual([]);
    const leaky = await runGameday("quantum-break", { now: NOW, deps: { cryptoBreak: stand({ forgedFullRefused: false }) } });
    expect(leaky.verdict).toBe("not_contained");
    expect(allHeld(leaky).map((x) => x.split(":")[0])).toEqual(["ec-forgery-full", "standing-suite-refuses"]);
    const stuck = await runGameday("quantum-break", { now: NOW, deps: { cryptoBreak: stand({ cutoverRefuses: false }) } });
    expect(allHeld(stuck).map((x) => x.split(":")[0])).toEqual(["cutover-disables"]);
  }, 60_000);
});

describe("the record and the command", () => {
  it("a drill that breaks is not contained, and scores what held; containment past the target loses its 10 points", () => {
    const s: Scenario = { id: "prompt-injection", title: "t", runbook: "r", targetContainMs: 0, run: () => Promise.resolve() };
    const d = new Drill();
    d.inject("fault");
    d.check("a", "refusal", "x", true, "refused");
    d.check("b", "containment", "y", true, "contained");
    const r = recordOf(s, d, NOW());
    expect(r.verdict).toBe("contained");
    expect(r.score.max).toBe(30);
    expect(r.score.points).toBe(r.time_to_contain_ms === 0 ? 30 : 20);
    d.check("c", "alert", "z", false, "silent");
    expect(recordOf(s, d, NOW())).toMatchObject({ verdict: "not_contained", time_to_contain_ms: null, score: { points: 20, max: 40 } });
    expect(recordOf(s, new Drill(), NOW()).verdict).toBe("not_contained");
  });

  it("a scenario that throws is recorded as not contained, never as passed", async () => {
    const real = SCENARIO_LIST["prompt-injection"];
    SCENARIO_LIST["prompt-injection"] = { ...real, run: () => Promise.reject(new Error("the world did not start")) };
    try {
      const r = await runGameday("prompt-injection", { now: NOW });
      expect(r).toMatchObject({ verdict: "not_contained", observations: [{ id: "drill-ran", ok: false, observed: "the drill stopped: the world did not start" }] });
    } finally { SCENARIO_LIST["prompt-injection"] = real; }
  });

  it("writes gameday-<scenario>-<date>.json and exits 0 when contained; 2 on a scenario it does not know", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gameday-"));
    const out: string[] = [];
    expect(await run(["prompt-injection", "--out", dir], (l) => out.push(l), { now: NOW })).toBe(0);
    expect(readdirSync(dir)).toEqual(["gameday-prompt-injection-2026-12-04.json"]);
    expect((JSON.parse(readFileSync(join(dir, "gameday-prompt-injection-2026-12-04.json"), "utf8")) as GamedayRecord).verdict).toBe("contained");
    expect(await run(["no-such-drill"], () => {})).toBe(2);
    expect(await run([], () => {})).toBe(2);
    expect(await run(["lost-passkey", "--bogus"], () => {})).toBe(2);
  }, 60_000);

  it("the committed records are contained drills of this code, one per scenario, each naming its runbook", () => {
    const files = readdirSync(new URL("../docs/evidence/", import.meta.url)).filter((f) => /^gameday-.+-\d{4}-\d{2}-\d{2}\.json$/.test(f));
    expect([...new Set(files.map((f) => f.replace(/-\d{4}-\d{2}-\d{2}\.json$/, "").replace(/^gameday-/, "")))].sort()).toEqual([...SCENARIOS].sort());
    for (const f of files) {
      const r = JSON.parse(readFileSync(new URL(`../docs/evidence/${f}`, import.meta.url), "utf8")) as GamedayRecord;
      expect(r.schema, f).toBe(GAMEDAY_SCHEMA);
      expect(f).toBe(`gameday-${r.scenario}-${r.date}.json`);
      expect(r.verdict, f).toBe("contained");
      expect(allHeld(r), f).toEqual([]);
      expect(readFileSync(new URL(`../${r.runbook}`, import.meta.url), "utf8")).toContain(`npm run gameday -- ${r.scenario}`);
    }
  });
});
