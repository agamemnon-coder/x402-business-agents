// P23-019: no experimental, pre-standard or prototype primitive is enabled, or put on the money path, without an
// independent review first (src/config/experimentalGate.ts; docs/security/experimental-reviews.json). The committed
// state passes; each way of breaking the rule is refused here, so a change that lists one in the crypto-agility switch
// or imports one from the money path's core fails CI until a person other than its author has reviewed it on record.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ASSETS } from "../scripts/cbom.js";
import { CRYPTO_ALLOW_LIST, KNOWN_SCHEMES } from "../src/config/cryptoAgility.js";
import { APPROVAL_PATH_KINDS, APPROVAL_PATH_KNOWN_GOOD, EXPERIMENTAL_SCHEMES, REACHED_WHILE_OFF, ExperimentalReviews, experimentalGateProblems, type ExperimentalReview } from "../src/config/experimentalGate.js";
import { moneyCoreGraph } from "./support/moneyCoreGraph.js";

const reviews = ExperimentalReviews.parse(JSON.parse(readFileSync("docs/security/experimental-reviews.json", "utf8"))).reviews;
const recordExists = (p: string) => existsSync(p);
const { reached } = moneyCoreGraph();
const MAYO = "artifact-signature:mayo-1-r3";
const review = (over: Partial<ExperimentalReview> = {}): ExperimentalReview => ({
  scheme: MAYO, steps: ["allow-list"], author: "Agamemnon", reviewer: "A. Second Reviewer", reviewed_at: "2026-12-10",
  scope: "The MAYO-1 leg on releases: the wasm build, its KATs, the AND-combination and the kill switch.", record: "docs/security/post-quantum.md", ...over,
});
const withMayo = { ...CRYPTO_ALLOW_LIST, "artifact-signature": [...CRYPTO_ALLOW_LIST["artifact-signature"], "mayo-1-r3"] };

describe("the rule for experimental primitives", () => {
  it("holds for what is committed: nothing experimental enabled or on the money path without a review", () => {
    expect(experimentalGateProblems({ allowList: CRYPTO_ALLOW_LIST, coreReaches: reached, reviews, recordExists })).toEqual([]);
  });

  it("knows every experimental and pre-standard scheme the CBOM lists, each one a scheme the switch knows", () => {
    const registered = new Set(EXPERIMENTAL_SCHEMES.map((s) => `${s.kind}:${s.id}`));
    for (const a of ASSETS) {
      for (const k of [...(a.experimental ? [a.experimental.killSwitch] : []), ...(a.preStandard?.killSwitch ?? [])]) expect(registered, `${a.name}`).toContain(`${k.kind}:${k.id}`);
    }
    for (const s of EXPERIMENTAL_SCHEMES) expect(KNOWN_SCHEMES[s.kind]).toContain(s.id);
  });

  it("refuses an experimental scheme listed in the switch without a review", () => {
    expect(experimentalGateProblems({ allowList: withMayo, coreReaches: [], reviews: [], recordExists })).toEqual([
      `${MAYO} (experimental) is enabled in the crypto-agility switch without an independent review (docs/security/experimental-reviews.json)`,
    ]);
  });

  it("refuses a review by the author, by an AI or a bot, or without a record in the repository", () => {
    const problems = (r: ExperimentalReview) => experimentalGateProblems({ allowList: withMayo, coreReaches: [], reviews: [r], recordExists });
    expect(problems(review({ reviewer: "agamemnon " }))).toContain(`${MAYO}: reviewed by its own author (agamemnon ); an independent review is someone else's`);
    for (const ai of ["Claude", "claude-security bot", "dependabot[bot]", "GPT-5 reviewer", "Copilot"]) {
      expect(problems(review({ reviewer: ai }))).toContain(`${MAYO}: reviewed by ${ai}; an independent review is a named person's, not an AI's or a bot's`);
    }
    expect(problems(review({ record: "docs/security/no-such-review.md" }))).toContain(`${MAYO}: the review record docs/security/no-such-review.md is not in the repository`);
    // A review of another step, or of another scheme, does not count for this one.
    expect(problems(review({ steps: ["money-path"] }))).toHaveLength(1);
    expect(problems(review({ scheme: "artifact-signature:uov-Is-pkc-skc-r3" }))).toHaveLength(1);
  });

  it("takes an independent review on record", () => {
    expect(experimentalGateProblems({ allowList: withMayo, coreReaches: [], reviews: [review()], recordExists })).toEqual([]);
  });

  it("refuses an experimental implementation reached from the money path's core without a review of that step", () => {
    for (const [file, scheme] of [["src/crypto/pqzoo/artifactLeg.ts", MAYO], ["src/fhe/envelope.ts", "fhe-scheme:purser.fhe/bfv-n16384-q410-t65537/v1"], ["src/crypto/threshold/mlDsa.ts", "threshold-signature:purser.thmldsa/ml-dsa-65/v0"]] as const) {
      const p = experimentalGateProblems({ allowList: CRYPTO_ALLOW_LIST, coreReaches: [...reached, file], reviews: [], recordExists });
      expect(p.some((x) => x.startsWith(`${scheme} (`) && x.includes(`is reached from the money path's core (${file})`))).toBe(true);
    }
    expect(experimentalGateProblems({ allowList: CRYPTO_ALLOW_LIST, coreReaches: ["src/crypto/pqzoo/wasm.ts"], reviews: [review({ steps: ["money-path"] }), ...["uov-Is-pkc-skc-r3", "sqisign-p324-3-r3", "faest-128s-r3"].map((f) => review({ scheme: `artifact-signature:${f}`, steps: ["money-path"] })), ...["mayo-1-r3", "uov-Is-pkc-skc-r3", "sqisign-p324-3-r3", "faest-128s-r3"].map((f) => review({ scheme: `anchor-seal-suite:purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+${f}/v1`, steps: ["money-path"] })), review({ scheme: "pq-encryption-suite:purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1", steps: ["money-path"] })], recordExists })).toEqual([]);
  });

  it("experimental code the core reached while off (10 Dec) stays allowed only while off, and the list only shrinks", () => {
    for (const f of REACHED_WHILE_OFF) expect(reached, `${f} is no longer reached: take it off REACHED_WHILE_OFF`).toContain(f);
    // Listed in the switch, the same reach now needs a review of the money-path step as well as of the listing.
    expect(experimentalGateProblems({ allowList: withMayo, coreReaches: reached, reviews: [review()], recordExists })).toEqual([
      `${MAYO} (experimental) is reached from the money path's core (src/crypto/pqzoo/families.ts, src/crypto/pqzoo/wasm.ts) without an independent review`,
    ]);
    expect(experimentalGateProblems({ allowList: withMayo, coreReaches: reached, reviews: [review({ steps: ["allow-list", "money-path"] })], recordExists })).toEqual([]);
  });

  it("takes on the approval path only its fixed known-good ids, whatever the registry says (review of p1-a)", () => {
    expect(APPROVAL_PATH_KNOWN_GOOD).toEqual({ "terms-hash": ["sha256"], "passkey-alg": ["-50", "-49", "-48", "-7", "-257"], "challenge-version": ["v1", "v0"] });
    // Not in the experimental registry at all, and still refused: a new id there is a new approval scheme, not a listing.
    for (const [kind, id] of [["terms-hash", "sha3-256"], ["passkey-alg", "-8"], ["challenge-version", "v2"]] as const) {
      const allowList = { ...CRYPTO_ALLOW_LIST, [kind]: [...CRYPTO_ALLOW_LIST[kind], id] };
      expect(experimentalGateProblems({ allowList, coreReaches: [], reviews: [review({ scheme: `${kind}:${id}` })], recordExists })).toContain(`${kind}:${id} is not one of the approval path's known-good ids (${APPROVAL_PATH_KNOWN_GOOD[kind].join(", ")}); never allowed by a listing`);
    }
  });

  it("never takes an experimental scheme on the approval path itself, reviewed or not", () => {
    expect(APPROVAL_PATH_KINDS).toEqual(["terms-hash", "passkey-alg", "challenge-version"]);
    const allowList = { ...CRYPTO_ALLOW_LIST, "terms-hash": ["sha256", "mayo-1-r3"] };
    const original = EXPERIMENTAL_SCHEMES as unknown as { kind: string; id: string }[];
    original.push({ kind: "terms-hash", id: "mayo-1-r3" } as never);
    try {
      expect(experimentalGateProblems({ allowList, coreReaches: [], reviews: [review({ scheme: "terms-hash:mayo-1-r3" })], recordExists })).toContain("terms-hash:mayo-1-r3 is experimental on the payment approval path; never allowed");
    } finally { original.pop(); }
  });
});
