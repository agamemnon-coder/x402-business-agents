// Home's instrument and money path (src/redesign/instrument.ts) and the strand torus (src/ui/torus.ts): every readout
// from its record, a record missing a piece drops the instrument, and the torus reaches nothing outside the page.
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { attacksByLayer, heroInstrumentHtml, moneyPathGates, walkFacts, walkLog, ZERO_TRUST_REPORT } from "../src/redesign/instrument.js";
import { WORKFLOW_RECORD } from "../src/redesign/heroWave.js";
import { torusScript } from "../src/ui/torus.js";

const REC = JSON.parse(readFileSync(new URL(`../${WORKFLOW_RECORD}`, import.meta.url), "utf8")) as { runs: Record<string, unknown>[] };
const ZT = JSON.parse(readFileSync(new URL(`../${ZERO_TRUST_REPORT}`, import.meta.url), "utf8")) as { attacks: { stopped_by: { layer: string } }[]; attacks_where_money_moved: number };

describe("the hero's instrument", () => {
  it("reads every value from the walk: the signed hash, the request id, the checks and each step's time", () => {
    const f = walkFacts()!;
    const run = REC.runs.find((r) => r.ok && (r.airwallex as unknown[] | undefined)?.length) as { run: number; approval: { approval_sha256: string }; steps_ms: Record<string, number>; refusal: { sent_sha256: string }; bundle: { paid: { repo_verifier: { checks: number } } } };
    expect(f.run).toBe(run.run);
    expect(f.terms).toBe(run.approval.approval_sha256);
    expect(f.sent).toBe(run.refusal.sent_sha256);
    expect(f.checks).toBe(run.bundle.paid.repo_verifier.checks);
    expect(f.ms).toMatchObject({ read: run.steps_ms.read_1850_ms, sign: run.steps_ms.sign_ms, refusal: run.steps_ms.refusal_ms, verify: run.steps_ms.verify_ms });
    expect(walkLog(f).map((r) => r.ms)).toEqual([f.ms.read, null, f.ms.sign, f.ms.railPaid, f.ms.refusal, f.ms.verify]);
    const html = heroInstrumentHtml(f);
    for (const v of [f.terms.slice(0, 8), f.requestId.slice(0, 13), "ES256 · test key", "Recorded · test money", String(f.ms.read), String(f.ms.refusal)]) expect(html).toContain(v);
    expect(html).toContain(`data-rec="${WORKFLOW_RECORD}"`);
    expect(html).not.toMatch(/\blive\b/i);
  });

  it("drops the instrument when the record lacks a piece: no refusal, a failed proof, another passkey", () => {
    const base = REC.runs.map((r) => ({ ...r }));
    const without = (k: string, v: unknown) => ({ runs: base.map((r) => ({ ...r, [k]: v })) });
    expect(walkFacts(without("refusal", undefined))).toBeNull();
    expect(walkFacts(without("bundle", { paid: { repo_verifier: { ok: false, checks: 11, failed: ["x"] } } }))).toBeNull();
    expect(walkFacts(without("passkey", "face-id"))).toBeNull();
    expect(walkFacts(null)).toBeNull();
    expect(heroInstrumentHtml(null)).toBe("");
  });
});

describe("the money path", () => {
  it("hangs each layer's stopped attacks under its gate, as the zero-trust report counts them, and moved no money", () => {
    expect(ZT.attacks_where_money_moved).toBe(0);
    const by = attacksByLayer();
    for (const l of Object.keys(by)) expect(by[l]!.n).toBe(ZT.attacks.filter((a) => a.stopped_by.layer === l).length);
    const gates = moneyPathGates(walkFacts());
    expect(gates.map((g) => g.key)).toEqual(["propose", "policy", "passkey", "guard", "rail", "proof"]);
    const shown = gates.flatMap((g) => g.stops).filter((s) => s.rec === ZERO_TRUST_REPORT).reduce((n, s) => n + Number(/^(\d+) zero-trust attacks stopped$/.exec(s.what)![1]), 0);
    expect(shown).toBe(ZT.attacks.length);
    expect(attacksByLayer({ attacks: ZT.attacks, attacks_where_money_moved: 1 })).toEqual({});
  });
});

describe("the strand torus", () => {
  it("is one script that stands still under reduced motion, pauses off screen and hidden, and reaches nothing outside the page", () => {
    const js = torusScript({ selector: "canvas.h-torus</script>" });
    expect(() => new Script(js)).not.toThrow();
    expect(js).not.toContain("</script");
    expect(js).toContain('matchMedia("(prefers-reduced-motion: reduce)")');
    expect(js).toContain("IntersectionObserver");
    expect(js).toContain("visibilitychange");
    expect(js).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|document\.cookie|import\(|innerHTML/);
    expect(js.length).toBeLessThan(25_000);
    expect(() => torusScript({ selector: "x", strands: 2.5 })).toThrow(/whole number/);
  });
});
