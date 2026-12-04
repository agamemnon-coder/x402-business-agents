// The security programme's compliance view (docs/security/compliance-map.md): generated from the control map and
// docs/security/compliance-map.json; every link points at a file that exists; a status is never better than what stands
// behind it; and it says mapped, not certified.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli/complianceMap.js";
import { CONTROLS, HONEST_LINE, REQUIREMENTS } from "../src/compliance/controls.js";
import { linkedPaths, loadMap, MAP_DATA, MAP_DOC, mapRows, renderMap } from "../src/compliance/programmeMap.js";

const data = loadMap();
const rows = mapRows(data);

describe("the compliance map of the security programme", () => {
  it("covers SOC 2, ISO/IEC 27001, DORA, NIS2, the EU AI Act and the PSD2 RTS, every control-map row of them once", () => {
    expect(data.frameworks).toEqual(["soc2", "iso-27001", "dora", "nis2", "eu-ai-act", "psd2-sca"]);
    const fromMap = REQUIREMENTS.filter((r) => data.frameworks.includes(r.framework));
    expect(rows.filter((r) => r.source === "control-map")).toHaveLength(fromMap.length);
    for (const f of data.frameworks) expect(rows.filter((r) => r.framework === f).length, f).toBeGreaterThan(5);
  });

  it("links only files that exist: code, tests, records and documents", () => {
    const paths = linkedPaths(data);
    expect(paths.length).toBeGreaterThan(80);
    expect(paths.filter((p) => !existsSync(p))).toEqual([]);
  });

  it("lists tests for every control the six frameworks name, and names only controls that exist", () => {
    const used = new Set(REQUIREMENTS.filter((r) => data.frameworks.includes(r.framework)).flatMap((r) => r.controls));
    expect([...used].filter((id) => !data.controls[id]?.tests.length)).toEqual([]);
    const known = new Set(CONTROLS.map((c) => c.id));
    expect(Object.keys(data.controls).filter((id) => !known.has(id))).toEqual([]);
  });

  it("never reads a status better than its source: a gap stays a gap, a named missing part is at best partly, met needs tested code", () => {
    const byKey = new Map(REQUIREMENTS.map((r) => [`${r.framework}|${r.clause}|${r.scope ?? ""}`, r]));
    for (const r of rows.filter((x) => x.source === "control-map")) {
      const src = byKey.get(`${r.framework}|${r.clause}|${r.scope ?? ""}`)!;
      if (src.status === "gap") expect(r.status, r.clause).toBe("gap");
      if (src.gap) expect(r.status, r.clause).not.toBe("met");
      if (r.status === "met") {
        expect(r.tests.length, r.clause).toBeGreaterThan(0);
        expect(r.code.some((p) => p.startsWith("src/") || p.startsWith("cloud/src/")), r.clause).toBe(true);
      }
      if (r.status !== "met") expect(r.why, r.clause).toBeTruthy();
    }
    expect(rows.filter((r) => r.source === "programme").every((r) => r.status !== "met" && r.why)).toBe(true);
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(["met", "partly", "gap"]));
  });

  it("maps the passkey over the exact terms to the RTS's dynamic linking, and the programme's drills to DORA Art. 11(6)", () => {
    const rts = rows.find((r) => r.framework === "psd2-sca" && r.clause === "RTS Art. 5(1)(b)")!;
    expect(rts.controls).toContain("PC-01");
    expect(rts.tests).toContain("test/execution-signature-refusals.test.ts");
    const drills = rows.find((r) => r.framework === "dora" && r.clause === "Art. 11(6)(a)")!;
    expect(drills).toMatchObject({ status: "partly", controls: ["SP-2"] });
    expect(drills.evidence.every((p) => /^docs\/evidence\/gameday-.+\.json$/.test(p))).toBe(true);
  });

  it("is the page npm run compliance-map writes, says mapped not certified, and gives the AI Act reasoning with its articles", () => {
    const page = readFileSync(MAP_DOC, "utf8");
    expect(page).toBe(renderMap(data));
    expect(page).toContain(HONEST_LINE);
    for (const art of ["Art. 5(1)", "Art. 6(2), Annex III", "point 5(b)", "Art. 50(1)", "Art. 50(2)", "Art. 4"]) expect(page).toContain(art);
    expect(page).not.toMatch(/\b(we are|purser is) (certified|compliant)\b/i);
    expect(run(["--check"], () => {})).toBe(0);
  });

  it("refuses a data file that names a path in the wrong form, or a status better than partly for a programme row", () => {
    const raw = JSON.parse(readFileSync(MAP_DATA, "utf8")) as { programme: { rows: { status: string }[]; code: string[] }[] };
    const better = structuredClone(raw);
    better.programme[0]!.rows[0]!.status = "met";
    expect(() => loadMap(JSON.stringify(better))).toThrow();
    const odd = structuredClone(raw);
    odd.programme[0]!.code[0] = "../etc/passwd";
    expect(() => loadMap(JSON.stringify(odd))).toThrow();
    odd.programme[0]!.code[0] = "src/x.ts; rm";
    expect(() => loadMap(JSON.stringify(odd))).toThrow();
  });
});
