// The Purser Key's bounded proofs (P19-017): hardware/purser-key/firmware/kani.sh runs Kani over the code that goes into
// the firmware and writes kani-record.json. Kani does not run here; this holds the record to the source it was made from:
// a change of the core without a new run fails, and so does a proof that did not finish or a planted fault not caught.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FW = "hardware/purser-key/firmware", CORE = join(FW, "purser-key-core");
const read = (p: string) => readFileSync(p, "utf8");
interface Rec { source_sha256: string; harnesses: { harness: string; holds: string; result: string; failed_of_checks: string }[]; faults: { fault: string; harness: string; result: string; caught: boolean }[] }
const rec = JSON.parse(read(join(FW, "kani-record.json"))) as Rec;
const files = (readdirSync(join(CORE, "src"), { recursive: true }) as string[]).filter((f) => f.endsWith(".rs")).map((f) => join("src", f)).sort((a, b) => (a < b ? -1 : 1));
const source = files.map((f) => read(join(CORE, f))).join("\n");

describe("the Purser Key's proofs", () => {
  it("the record is of this source: after a change of the core, run bash hardware/purser-key/firmware/kani.sh again", () => {
    const h = createHash("sha256");
    for (const f of ["Cargo.toml", ...files]) h.update(readFileSync(join(CORE, f)));
    expect(rec.source_sha256).toBe(h.digest("hex"));
  });
  it("every harness of the source was run, and each was proven with no check failed", () => {
    const harnesses = [...source.matchAll(/#\[kani::proof\][\s\S]*?\nfn (\w+)\(/g)].map((m) => m[1]);
    expect(harnesses.length).toBeGreaterThanOrEqual(5);
    expect(rec.harnesses.map((x) => x.harness).sort()).toEqual([...harnesses].sort());
    for (const x of rec.harnesses) { expect(x.result, x.harness).toBe("verified"); expect(x.failed_of_checks, x.harness).toMatch(/^0 of [1-9]/); }
  });
  it("every planted fault makes its proof fail, and each proof has one", () => {
    const planted = [...read(join(CORE, "Cargo.toml")).matchAll(/^(mut_\w+) = \[\]/gm)].map((m) => m[1]);
    expect(rec.faults.map((x) => x.fault).sort()).toEqual([...planted].sort());
    for (const x of rec.faults) { expect(x, x.fault).toMatchObject({ result: "failed", caught: true }); expect(source).toContain(`feature = "${x.fault}"`); }
    expect(new Set(rec.faults.map((x) => x.harness))).toEqual(new Set(rec.harnesses.map((x) => x.harness)));
  });
  it("a fault is never in a firmware: each is read only together with cfg(kani)", () => {
    for (const m of source.matchAll(/^.*feature = "mut_\w+".*$/gm)) expect(m[0]).toMatch(/all\(kani, feature = "mut_/);
  });
});
