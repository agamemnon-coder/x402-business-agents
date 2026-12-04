// SLH-DSA (FIPS 205) against NIST's ACVP vectors; test/pq-vectors.test.ts has ML-DSA, the provenance and the coverage.
// Key generation for all twelve parameter sets, verification (every kind of invalid signature for SLH-DSA-SHA2-192s,
// a valid signature for each other set), and SHA2-192s signing byte for byte (one deterministic external signature,
// one hedged internal one): the parameter set of the anchor seal (src/anchor/rootSeal.ts) and the release signature
// (scripts/pq-release-sign.ts). Key generation and signing of an "s" (small) set cost seconds in pure JavaScript, so
// each group is its own test, with its own timeout, in a file that runs beside the others.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXTURE_DIR } from "../scripts/pq-vectors-fetch.js";
import { runCase, type AcvpGroup, type VectorFile } from "../scripts/pq-vectors.js";

const root = new URL("..", import.meta.url).pathname;
const load = (id: string) => JSON.parse(readFileSync(join(root, FIXTURE_DIR, `${id}.json`), "utf8")) as VectorFile<AcvpGroup>;

for (const id of ["acvp-slh-dsa-keygen", "acvp-slh-dsa-sigver", "acvp-slh-dsa-siggen"]) {
  const f = load(id);
  describe(id, () => {
    for (const g of f.testGroups) {
      it(`tgId ${g.tgId}: ${g.parameterSet}${g.signatureInterface ? ` ${g.signatureInterface}` : ""}${g.preHash && g.preHash !== "none" ? ` ${g.preHash}` : ""}${g.deterministic === undefined ? "" : g.deterministic ? " deterministic" : " hedged"} (${g.tests.length} case${g.tests.length === 1 ? "" : "s"})`, () => {
        const failed = g.tests.map((t) => ({ tcId: t.tcId, ...runCase(f.kind, undefined, g, t) })).filter((o) => !o.pass);
        expect(failed).toEqual([]);
      }, 120_000);
    }
  });
}
