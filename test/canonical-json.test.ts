// One canonical JSON (P02-014): src/lib/canonicalJson.ts is the RFC 8785 encoder every server-side signer and hasher
// uses (the approval terms, the key log, bank-key documents, receipts, lost-device reports, FHE envelopes, held-out
// seals, T0 books, the red team corpus). The copies that are built separately and cannot import it (the phone's
// approval page, the receipt page's inline verifier, the Worker's try-sign, the code-transparency manifest that runs in
// the extension and on the TPM host) and the approval notary's own, written independently on purpose, must give the
// same bytes for every value they accept. This file holds them to it: RFC 8785's own examples, then random JSON.
import { runInNewContext } from "node:vm";
import fc from "fast-check";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { describe, expect, it } from "vitest";
import { canonicalJson } from "../src/lib/canonicalJson.js";
import { canonicalTerms, TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { canonicalize as phoneCanonical } from "../src/approve/client.js";
import { canonicalTerms as receiptCanonical } from "../src/try/receipt.js";
import { VERIFY_CORE } from "../src/try/verify.js";
import { canonical as workerCanonical, type TermsValue } from "../worker/src/trySign.js";
import { canonical as notaryCanonical } from "../notary/src/canonical.js";
import { canonicalJson as manifestCanonical } from "../src/codeTransparency/manifest.js";
import { canonicalJson as keylogCanonical } from "../src/keylog/entry.js";
import { canonicalJson as bankKeyCanonical } from "../src/bankkey/format.js";
import { canonicalJson as fheCanonical } from "../src/fhe/envelope.js";
import { canonical as redteamCanonical } from "../src/redteam/corpus.js";
import { canonical as sealCanonical } from "../src/evals/heldout/seal.js";

/** The receipt page's in-browser verifier (an inline script): its canonicalTerms, run as the page runs it. */
const pageCanonical = runInNewContext(`${VERIFY_CORE}; canonicalTerms`, { TextEncoder, crypto: globalThis.crypto, atob, btoa }) as (v: unknown) => string;

const key = fc.string({ unit: "binary", maxLength: 6 });
const str = fc.string({ unit: "binary", maxLength: 12 });
const dict = <T>(v: fc.Arbitrary<T>) => fc.dictionary(key, v, { maxKeys: 5, noNullPrototype: true });
/** JSON without numbers: what the terms, bank-key documents and receipts hold. */
const noNumbers = fc.letrec((tie) => ({
  value: fc.oneof({ depthSize: "small", withCrossShrink: true }, fc.constant(null), fc.boolean(), str, fc.array(tie("value"), { maxLength: 4 }), dict(tie("value"))),
})).value as fc.Arbitrary<Json>;
/** JSON with safe integers: the key log and the code-transparency manifest. */
const integers = fc.letrec((tie) => ({
  value: fc.oneof({ depthSize: "small", withCrossShrink: true }, fc.constant(null), fc.boolean(), str, fc.maxSafeInteger(), fc.array(tie("value"), { maxLength: 4 }), dict(tie("value"))),
})).value as fc.Arbitrary<Json>;
/** Any JSON, finite doubles included. */
const anyJson = fc.jsonValue({ maxDepth: 4 }) as fc.Arbitrary<Json>;

const RUNS = { numRuns: 400 };

describe("RFC 8785's own examples", () => {
  it("sorts keys by UTF-16 code units (3.2.3)", () => {
    const v = { "€": "Euro Sign", "\r": "Carriage Return", "דּ": "Hebrew Letter Dalet With Dagesh", "1": "One", "😀": "Emoji: Grinning Face", "\u0080": "Control", "ö": "Latin Small Letter O With Diaeresis" };
    expect(Object.keys(JSON.parse(canonicalJson(v)) as object)).toEqual(["1", "\r", "\u0080", "ö", "€", "😀", "דּ"]);
    expect(canonicalJson(v).startsWith(String.raw`{"\r":"Carriage Return","1":"One",`)).toBe(true);
  });

  it("writes numbers, literals and strings as 3.2.2 does, with no whitespace", () => {
    // The RFC's string: EURO SIGN, $, U+000F, LF, A, ', B, ", \, \, ", / (built from code points, so no escape is in doubt).
    const Q = String.fromCharCode(34), BS = String.fromCharCode(92);
    const s = ["€$", String.fromCharCode(15), String.fromCharCode(10), "A'B", Q, BS, BS, Q, "/"].join("");
    const v = { numbers: [333333333.3333333, 1e30, 4.5, 2e-3, 0.000000000000000000000000001], string: s, literals: [null, true, false] };
    const want = `{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":${Q}€$${BS}u000f${BS}nA'B${BS}${Q}${BS}${BS}${BS}${BS}${BS}${Q}/${Q}}`;
    expect(canonicalJson(v)).toBe(want);
    expect(canonicalJson(-0)).toBe("0");
  });
});

describe("what the shared encoder refuses", () => {
  it("refuses anything that is not JSON, wherever it is", () => {
    for (const bad of [undefined, [undefined], { a: [1n] }, { a: () => 1 }, new Date(0), { d: new Date(0) }, new Map(), new Uint8Array(2), [Number.NaN], { x: Number.POSITIVE_INFINITY }, Symbol("s")]) {
      expect(() => canonicalJson(bad)).toThrow(/canonical JSON cannot hold/);
    }
  });

  it("refuses a number under no-numbers and a float or unsafe integer under integers", () => {
    expect(() => canonicalJson({ amount: 1850 }, "no-numbers")).toThrow("canonical JSON here holds no numbers (at $.amount); use a decimal string");
    expect(() => canonicalJson([0.5], "integers")).toThrow("canonical JSON here holds safe integers only, not 0.5 (at $[0])");
    expect(() => canonicalJson(2 ** 53, "integers")).toThrow(/safe integers only/);
    expect(canonicalJson({ n: 2 ** 53 - 1 }, "integers")).toBe('{"n":9007199254740991}');
  });

  it("leaves out an object member whose value is undefined, as JSON.stringify does", () => {
    expect(canonicalJson({ b: undefined, a: "x" })).toBe('{"a":"x"}');
  });

  it("terms hash as before: the shared encoder is metal-pay's jcs on every terms object", () => {
    const t = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: "P-0001", expires_at: "2026-12-31T00:00:00Z", amount: "1850.00", currency: "EUR", nested: { z: ["1", null, true], a: {} } } as unknown as Terms;
    expect(canonicalTerms(t)).toBe(jcs(t));
    expect(() => canonicalTerms({ ...t, amount: 1850 } as unknown as Terms)).toThrow("terms must not contain numbers (at terms.amount); use a decimal string");
  });
});

describe("every copy gives the shared encoder's bytes for every value it accepts", () => {
  it("JSON without numbers: terms, receipts, bank-key documents, the phone, the page, the Worker, the notary", () => {
    fc.assert(fc.property(noNumbers, (v) => {
      const want = canonicalJson(v, "no-numbers");
      expect(JSON.parse(want)).toEqual(v);
      for (const copy of [jcs, phoneCanonical, receiptCanonical, pageCanonical, (x: Json) => workerCanonical(x as TermsValue), (x: Json) => notaryCanonical(x), manifestCanonical, keylogCanonical, bankKeyCanonical, fheCanonical, redteamCanonical, sealCanonical]) {
        expect(copy(v)).toBe(want);
      }
    }), RUNS);
  });

  it("JSON with safe integers: the key log and the code-transparency manifest", () => {
    fc.assert(fc.property(integers, (v) => {
      const want = canonicalJson(v, "integers");
      for (const copy of [jcs, manifestCanonical, keylogCanonical, fheCanonical, redteamCanonical, sealCanonical, phoneCanonical]) expect(copy(v)).toBe(want);
    }), RUNS);
  });

  it("any JSON: metal-pay's jcs and the general copies", () => {
    fc.assert(fc.property(anyJson, (v) => {
      const want = canonicalJson(v);
      expect(JSON.parse(want)).toEqual(JSON.parse(JSON.stringify(v)));
      for (const copy of [jcs, fheCanonical, redteamCanonical, sealCanonical, phoneCanonical]) expect(copy(v)).toBe(want);
    }), RUNS);
  });

  it("one value, one text: reordering an object's members never changes it", () => {
    fc.assert(fc.property(dict(noNumbers), (o) => {
      const reversed = Object.fromEntries(Object.entries(o).reverse());
      expect(canonicalJson(reversed)).toBe(canonicalJson(o));
    }), RUNS);
  });
});
