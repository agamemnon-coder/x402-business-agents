// The JCS differential fuzz target (fuzz/targets/jcs-canonical.ts, P18-014) run in CI over its seeds and the cases where
// encoders most often part. The fuzzer itself runs nightly (fuzz/run.sh); this keeps the target's oracle honest: it
// must pass every seed (an encoder made to sort keys another way fails it: checked by hand, 11 Dec).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fuzz } from "../fuzz/targets/jcs-canonical.js";

const dir = "fuzz/corpus/jcs-canonical";

describe("the JCS differential fuzz target", () => {
  it("passes every seed: the server's, the phone's, the notary's and metal-pay's encoders agree", () => {
    const seeds = readdirSync(dir);
    expect(seeds.length).toBeGreaterThanOrEqual(7);
    for (const f of seeds) expect(() => fuzz(readFileSync(join(dir, f))), f).not.toThrow();
  });

  it("passes inputs that are not JSON, and JSON that every encoder refuses alike", () => {
    for (const s of ["", "{", "[1,", "\u0000", '{"a":1e400}']) expect(() => fuzz(Buffer.from(s)), s).not.toThrow();
  });

  it("holds keys in UTF-16 order, not code-point order (where a hand-written sort goes wrong)", () => {
    expect(() => fuzz(Buffer.from(JSON.stringify({ "￿": "a", "😀": "b" })))).not.toThrow();
  });
});
