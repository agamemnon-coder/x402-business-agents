// The pilot's acceptance tests A1 to A7 (docs/pilot/acceptance-and-rollback.md): each held by tests that exist, the
// document and the code naming the same seven, and the record failing on a single failed or missing test.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACCEPTANCE, acceptanceRecord } from "../src/pilot/acceptance.js";

const doc = readFileSync("docs/pilot/acceptance-and-rollback.md", "utf8");
const all = (passed = 3, failed = 0) => new Map(ACCEPTANCE.flatMap((a) => a.heldBy).map((f) => [f, { passed, failed }]));

describe("pilot acceptance", () => {
  it("the document's seven tests are the code's, each held by test files that exist", () => {
    const rows = [...doc.matchAll(/^\| (A\d) \| ([^|]+) \| ([^|]+) \|/gm)].map((m) => [m[1], m[2]!.trim(), m[3]!.trim()]);
    expect(rows).toEqual(ACCEPTANCE.map((a) => [a.id, a.test, a.passesWhen]));
    for (const a of ACCEPTANCE) for (const f of a.heldBy) expect({ a: a.id, f, exists: existsSync(f) }).toEqual({ a: a.id, f, exists: true });
  });
  it("passes when every test of every file passed", () => {
    expect(acceptanceRecord(all(), "c", "t").verdict).toBe("PASS");
  });
  it("refuse: one failed test fails its row and the whole; a file that did not run fails too", () => {
    const one = all(); one.set("test/one-cent-three-locks.test.ts", { passed: 4, failed: 1 });
    const r = acceptanceRecord(one, "c", "t");
    expect(r.rows.find((x) => x.id === "A3")!.verdict).toBe("FAIL");
    expect(r.verdict).toBe("FAIL");
    const missing = all(); missing.delete("test/cloud-emergency-stop.test.ts");
    expect(acceptanceRecord(missing, "c", "t").rows.find((x) => x.id === "A5")!.verdict).toBe("FAIL");
    expect(acceptanceRecord(all(0, 0), "c", "t").verdict).toBe("FAIL");
  });
  it("the committed record is the code's seven, each passing", () => {
    const rec = JSON.parse(readFileSync("docs/pilot/acceptance-record.json", "utf8")) as { rows: { id: string; verdict: string; tests: number }[]; verdict: string };
    expect(rec.rows.map((r) => r.id)).toEqual(ACCEPTANCE.map((a) => a.id));
    expect(rec.verdict).toBe("PASS");
    for (const r of rec.rows) expect(r.tests).toBeGreaterThan(0);
  });
});
