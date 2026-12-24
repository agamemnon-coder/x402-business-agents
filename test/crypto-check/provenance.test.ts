// The vectors in ./vectors/ are the files provenance.json names, unchanged: each file's SHA-256, size and case count.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { read, sha256, VECTORS, type VectorFile } from "./wycheproof.js";

interface Source { id: string; commit: string; path: string; url: string; licence: string; sha256: string; bytes: number; cases_in_source: number; cases_selected: number; fixture: string; fixture_sha256: string }
const P = read<{ sources: Source[]; totals: { cases_in_sources: number; cases_selected: number } }>("provenance.json");

describe("the committed Wycheproof vectors", () => {
  it("every vector file is named, and every named file is here", () => {
    expect(P.sources.map((s) => s.fixture.split("/").pop()).sort()).toEqual(readdirSync(VECTORS).filter((f) => f.endsWith(".json") && f !== "provenance.json").sort());
  });
  it.each(P.sources)("$id is its source, byte for byte", (s) => {
    const file = s.fixture.split("/").pop()!, bytes = readFileSync(resolve(VECTORS, file));
    expect(sha256(bytes).toString("hex")).toBe(s.sha256);
    expect(s.fixture_sha256).toBe(s.sha256);
    expect(bytes.length).toBe(s.bytes);
    expect(s.url).toBe(`https://raw.githubusercontent.com/C2SP/wycheproof/${s.commit}/${s.path}`);
    const f = read<VectorFile<{ tests: unknown[] }>>(file), n = f.testGroups.reduce((sum, g) => sum + g.tests.length, 0);
    expect([n, f.numberOfTests, s.cases_selected]).toEqual([s.cases_in_source, s.cases_in_source, s.cases_in_source]);
  });
  it("the totals add up", () => {
    expect(P.totals.cases_in_sources).toBe(P.sources.reduce((n, s) => n + s.cases_in_source, 0));
    expect(P.totals.cases_selected).toBe(P.sources.reduce((n, s) => n + s.cases_selected, 0));
  });
});
