// Canonical JSON as what gets hashed and signed: one text for one value, and one value for one text. The shared encoder
// (src/lib/canonicalJson.ts) against RFC 8785's published numbers and key order, its properties on values built to
// collide if anything could, and every other encoder of the repository against it on the values each accepts.
// test/canonical-json.test.ts holds the first twelve copies to it on random JSON; here are the six it does not name.
import { runInNewContext } from "node:vm";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { jcs as sandboxJcs } from "../../appliance/research-sandbox/host/chain.js";
import { canonical as settingsCanonical } from "../../appliance/shell/src/settings.js";
import { canonical as notaryCanonical } from "../../notary/src/canonical.js";
import { canonical as authenticatorCanonical } from "../../pq-authenticator/src/core/purser.js";
import { canonicalJson as sdkCanonical } from "../../sdk/typescript/src/keylog.js";
import { canonicalize as phoneCanonical } from "../../src/approve/client.js";
import { canonicalJson } from "../../src/lib/canonicalJson.js";
import { PROOF_VERIFY_JS } from "../../src/proof/bundle.js";
import { END_CARD_VERIFY_JS } from "../../src/try/endCard.js";

type Encoder = (v: unknown) => string;
const inPage = (js: string, name: string): Encoder => runInNewContext(`${js}; ${name}`, { TextEncoder, TextDecoder, crypto: globalThis.crypto, atob, btoa }) as Encoder;
const INTEGERS: [string, Encoder][] = [
  ["the TypeScript SDK's key log (sdk/typescript/src/keylog.ts)", sdkCanonical],
  ["the research sandbox's chain (appliance/research-sandbox/host/chain.ts)", (v) => sandboxJcs(v as Parameters<typeof sandboxJcs>[0])],
  ["the appliance's settings (appliance/shell/src/settings.ts)", settingsCanonical],
  ["the proof page (src/proof/bundle.ts)", inPage(PROOF_VERIFY_JS, "pvJcs")],
];
const NO_NUMBERS: [string, Encoder][] = [
  ...INTEGERS,
  ["the end card (src/try/endCard.ts)", inPage(END_CARD_VERIFY_JS, "ecCanon")],
  ["the post-quantum authenticator (pq-authenticator/src/core/purser.ts)", authenticatorCanonical],
];

/** Text that would collide under a careless encoder: quotes, escapes, separators, look-alikes, unpaired surrogates. */
const TRICKY = ["", "a", "A", "\"", "\\", "\\\"", "a\":\"b", "a\",\"b", "\\u0061", "\\n", "\n", "\u0000", "\u001f", "\u007f", "\u2028", "null", "true", "0", "-0", "1.0", "[]", "{}", "\u00e9", "e\u0301", "\u212b", "\u00c5",
  "\ud83d\ude00", "\ufb33", "\uffff", "\ud800", "\udc00", "\\ud800", "\ufffd", "__proto__", "constructor", "toJSON", "length", "10", "9"];
const text = fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...TRICKY) }, { weight: 1, arbitrary: fc.string({ unit: "binary", maxLength: 8 }) });
const numbers = fc.oneof(fc.constantFrom(0, 1, -1, 2 ** 53 - 1, -(2 ** 53 - 1), 1e15), fc.maxSafeInteger());
/** An object from pairs as JSON.parse builds one: "__proto__" is a member like any other. */
const objectOf = (pairs: [string, unknown][]): Record<string, unknown> => {
  const o: Record<string, unknown> = {};
  for (const [k, v] of pairs) Object.defineProperty(o, k, { value: v, enumerable: true, configurable: true, writable: true });
  return o;
};
const json = (leaf: fc.Arbitrary<unknown>) => fc.letrec((tie) => ({
  value: fc.oneof({ depthSize: "small", withCrossShrink: true }, fc.constantFrom(null, true, false), text, leaf, fc.array(tie("value"), { maxLength: 3 }),
    fc.uniqueArray(fc.tuple(text, tie("value")), { maxLength: 4, selector: (p) => p[0] }).map((p) => objectOf(p))),
})).value;
const noNumbers = json(text), integers = json(numbers), any = json(fc.double({ noNaN: true, noDefaultInfinity: true }));

/** Whether two JSON values are the same value: members in any order, 0 and -0 one number (as JSON's own 0). Not by any encoder. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = Object.entries(a), y = new Map(Object.entries(b));
  return x.length === y.size && x.every(([k, v]) => y.has(k) && same(v, y.get(k)));
}
const reversed = (v: unknown): unknown => Array.isArray(v) ? v.map(reversed) : v !== null && typeof v === "object" ? objectOf(Object.entries(v).reverse().map(([k, x]) => [k, reversed(x)])) : v;
const RUNS = { numRuns: 500 };

describe("RFC 8785, appendix B: number serialization", () => {
  const TABLE: [string, string][] = [
    ["0000000000000000", "0"], ["8000000000000000", "0"], ["0000000000000001", "5e-324"], ["8000000000000001", "-5e-324"],
    ["7fefffffffffffff", "1.7976931348623157e+308"], ["ffefffffffffffff", "-1.7976931348623157e+308"], ["4340000000000000", "9007199254740992"], ["c340000000000000", "-9007199254740992"],
    ["4430000000000000", "295147905179352830000"], ["44b52d02c7e14af5", "9.999999999999997e+22"], ["44b52d02c7e14af6", "1e+23"], ["44b52d02c7e14af7", "1.0000000000000001e+23"],
    ["444b1ae4d6e2ef4e", "999999999999999700000"], ["444b1ae4d6e2ef4f", "999999999999999900000"], ["444b1ae4d6e2ef50", "1e+21"], ["3eb0c6f7a0b5ed8c", "9.999999999999997e-7"], ["3eb0c6f7a0b5ed8d", "0.000001"],
    ["41b3de4355555553", "333333333.3333332"], ["41b3de4355555554", "333333333.33333325"], ["41b3de4355555555", "333333333.3333333"], ["41b3de4355555556", "333333333.3333334"], ["41b3de4355555557", "333333333.33333343"],
    ["becbf647612f3696", "-0.0000033333333333333333"], ["43143ff3c1cb0959", "1424953923781206.2"],
  ];
  const double = (h: string): number => Buffer.from(h, "hex").readDoubleBE();
  it("every value of the table, by the shared encoder and the phone's", () => {
    for (const [ieee, want] of TABLE) expect([canonicalJson(double(ieee)), phoneCanonical(double(ieee))], ieee).toEqual([want, want]);
  });
  it("NaN and the infinities are refused", () => {
    for (const h of ["7fffffffffffffff", "7ff0000000000000", "fff0000000000000"]) for (const f of [canonicalJson, phoneCanonical]) expect(() => f(double(h)), h).toThrow();
  });
  it("where whole numbers are the rule, one past 2^53 - 1 is refused: two amounts never round to one", () => {
    expect(canonicalJson(2 ** 53 - 1, "integers")).toBe("9007199254740991");
    for (const n of [2 ** 53, -(2 ** 53), 1e21, 0.1]) expect(() => canonicalJson({ n }, "integers"), String(n)).toThrow(/safe integers only/);
    expect(canonicalJson(-0, "integers")).toBe("0");
  });
});

describe("one value, one text; one text, one value", () => {
  it("reading a text back gives the value it was made from, so two values never share one", () => {
    for (const [v, profile] of [[noNumbers, "no-numbers"], [integers, "integers"], [any, "json"]] as const) {
      fc.assert(fc.property(v, (x) => same(JSON.parse(canonicalJson(x, profile)), x)), RUNS);
    }
  });
  it("two values have one text exactly when they are the same value", () => {
    const small = fc.uniqueArray(fc.tuple(fc.constantFrom("a", "\"", "a\":\"b", "\\", "__proto__"), fc.constantFrom("", "a", "\"", "b\",\"a\":\"", "\\")), { maxLength: 2, selector: (p) => p[0] }).map((p) => objectOf(p));
    let equal = 0;
    fc.assert(fc.property(small, small, (a, b) => { const s = same(a, b); if (s) equal++; return (canonicalJson(a) === canonicalJson(b)) === s; }), { numRuns: 3000 });
    expect(equal).toBeGreaterThan(10); // both directions were tried
  });
  it("a text is its own canonical form", () => {
    fc.assert(fc.property(any, (x) => { const t = canonicalJson(x); return canonicalJson(JSON.parse(t)) === t; }), RUNS);
  });
  it("the order of members, at any depth, changes nothing", () => {
    fc.assert(fc.property(any, (x) => canonicalJson(reversed(x)) === canonicalJson(x)), RUNS);
  });
  it("different strings give different UTF-8 bytes, an unpaired surrogate and U+FFFD included", () => {
    const seen = new Map<string, string>();
    for (const s of TRICKY) {
      const bytes = Buffer.from(new TextEncoder().encode(canonicalJson(s))).toString("hex");
      expect(seen.get(bytes), JSON.stringify(s)).toBeUndefined();
      seen.set(bytes, s);
    }
  });
});

describe("key order is by UTF-16 code units, not by code point or by locale", () => {
  it("U+1F600 (surrogates d83d de00) before U+FB33; upper case before lower; \"10\" before \"9\"", () => {
    const o = objectOf([["\ufb33", "4"], ["\ud83d\ude00", "3"], ["a", "2"], ["B", "1"], ["9", "0"], ["10", "z"]]);
    const want = `{"10":"z","9":"0","B":"1","a":"2","\ud83d\ude00":"3","\ufb33":"4"}`;
    for (const [name, f] of [["the shared encoder", canonicalJson], ["the notary", notaryCanonical], ["the phone", phoneCanonical], ...NO_NUMBERS] as [string, Encoder][]) expect(f(o), name).toBe(want);
  });
});

describe("the encoders test/canonical-json.test.ts does not name give the shared encoder's text", () => {
  it.each(NO_NUMBERS)("%s: JSON without numbers", (_name, f) => {
    fc.assert(fc.property(noNumbers, (x) => f(JSON.parse(JSON.stringify(x))) === canonicalJson(x, "no-numbers")), RUNS);
  });
  it.each(INTEGERS)("%s: with whole numbers", (_name, f) => {
    fc.assert(fc.property(integers, (x) => f(JSON.parse(JSON.stringify(x))) === canonicalJson(x, "integers")), RUNS);
  });
  it("the two that hold signed terms refuse a number, as the shared encoder does there", () => {
    for (const f of [NO_NUMBERS.at(-1)![1], NO_NUMBERS.at(-2)![1], (v: unknown) => canonicalJson(v, "no-numbers")]) expect(() => f({ amount: 1850 })).toThrow(/number/);
  });
});
