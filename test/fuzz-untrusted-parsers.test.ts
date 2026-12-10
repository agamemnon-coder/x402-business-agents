// The untrusted-input parsers' properties (src/fuzz/untrustedParsers.ts), run small on every change; the weekly run
// (npm run aidefense, .github/workflows/aidefense-weekly.yml) runs them longer. A failure names the property, the
// shrunk counterexample and the seed to replay it with.
import { describe, expect, it } from "vitest";
import { runProperty } from "../src/fuzz/run.js";
import { UNTRUSTED_PROPERTIES } from "../src/fuzz/untrustedParsers.js";

const ctx = { bundles: [], receipts: [] };

describe("fuzzing the parsers that take untrusted input", () => {
  it("covers each family the threat model names", () => {
    expect(UNTRUSTED_PROPERTIES.map((p) => p.id)).toEqual(["quarantine-total", "iban-normalisation", "identifier-canonical", "webhook-malformed", "terms-one-cent", "webauthn-assertion", "cose-decoder", "ap2-signature", "notary-messages", "proof-bundle"]);
  });

  for (const p of UNTRUSTED_PROPERTIES) {
    it(`${p.id}: ${p.what}`, async () => {
      const r = await runProperty(p, ctx, { runs: p.id === "webauthn-assertion" ? 25 : 200, timeLimitMs: 20_000, seed: 20261204 });
      expect({ id: r.id, status: r.status, counterexample: r.counterexample, error: r.error }).toEqual({ id: p.id, status: "PASS", counterexample: undefined, error: undefined });
    }, 60_000);
  }

});
