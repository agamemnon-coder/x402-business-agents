// The rule for experimental primitives (P23-019): an independent review comes before one is enabled, and none is ever
// on the payment approval path. Written here and in docs/security/post-quantum.md ("Enabling an experimental
// primitive"); held by test/experimental-gate.test.ts on every CI run.
//
// What counts: every scheme the crypto-agility switch knows but keeps off because it is experimental (a family that is
// no standard, or not one NIST chose) or pre-standard (its standard not published), and the prototypes that have their
// own opt-in (FHE, MPC-TLS, threshold ML-DSA). The switch's overrides only narrow (src/config/cryptoAgility.ts), so the
// only way to enable one is a code change: listing it in CRYPTO_ALLOW_LIST, or importing its implementation from the
// money path's core (src/policy, src/executors, src/payouts, src/passkey, src/lib/terms.ts, cloud/src/engine). Either
// change fails CI unless docs/security/experimental-reviews.json carries an independent review of exactly that step:
//   - by a named person who is not its author, and not an AI or a bot (an AI's review of the change is welcome, and is
//     not the independent one);
//   - with what was reviewed (at least a sentence), when, and a review record committed in the repository.
// A scheme kind the payment approval itself rests on (the terms hash, the passkey's algorithm, the challenge's version)
// takes no experimental scheme at all, reviewed or not: those change only with a new version of the approval scheme.

import { z } from "zod";
import { KNOWN_SCHEMES, type SchemeKind } from "./cryptoAgility.js";

/** The MPC-TLS prototype's one id, as the switch knows it (named there, not spelled again here). */
const MPC_TLS_ID = KNOWN_SCHEMES["mpc-tls-proof"][0]!;

export type ExperimentalStatus = "experimental" | "pre-standard" | "prototype";

/** The experimental, pre-standard and prototype schemes, by their kill-switch entry, with where their code lives. */
export const EXPERIMENTAL_SCHEMES: readonly { kind: SchemeKind; id: string; status: ExperimentalStatus; modules: readonly string[] }[] = [
  { kind: "pq-encryption-suite", id: "purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1", status: "experimental", modules: ["src/crypto/pqenc/frodokem.ts"] },
  { kind: "pq-encryption-suite", id: "purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1", status: "experimental", modules: ["src/crypto/pqenc/mceliece.ts", "src/crypto/pqzoo/"] },
  { kind: "pq-encryption-suite", id: "purser.pqenc/x-wing+hqc-256-v5.1-aes256gcm/v1", status: "pre-standard", modules: ["src/crypto/pqenc/hqc.ts"] },
  { kind: "artifact-signature", id: "falcon-512-round3", status: "pre-standard", modules: ["src/crypto/falcon.ts"] },
  { kind: "anchor-seal-suite", id: "purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+falcon-512-round3/v1", status: "pre-standard", modules: ["src/crypto/falcon.ts"] },
  ...(["mayo-1-r3", "uov-Is-pkc-skc-r3", "sqisign-p324-3-r3", "faest-128s-r3"] as const).flatMap((f) => [
    { kind: "artifact-signature" as const, id: f, status: "experimental" as const, modules: ["src/crypto/pqzoo/"] },
    { kind: "anchor-seal-suite" as const, id: `purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+${f}/v1`, status: "experimental" as const, modules: ["src/crypto/pqzoo/"] },
  ]),
  { kind: "threshold-signature", id: "purser.thmldsa/ml-dsa-44/v0", status: "prototype", modules: ["src/crypto/threshold/"] },
  { kind: "threshold-signature", id: "purser.thmldsa/ml-dsa-65/v0", status: "prototype", modules: ["src/crypto/threshold/"] },
  { kind: "threshold-signature", id: "purser.thmldsa/ml-dsa-87/v0", status: "prototype", modules: ["src/crypto/threshold/"] },
  { kind: "fhe-scheme", id: "purser.fhe/bfv-n16384-q410-t65537/v1", status: "prototype", modules: ["src/fhe/"] },
  { kind: "mpc-tls-proof", id: MPC_TLS_ID, status: "prototype", modules: ["src/proof/mpcTls.ts"] },
];

/** The scheme kinds the payment approval rests on: no experimental scheme, ever. */
export const APPROVAL_PATH_KINDS = ["terms-hash", "passkey-alg", "challenge-version"] as const satisfies readonly SchemeKind[];
/**
 * The only ids those kinds may ever list (10 Dec, review of p1-a): SHA-256 for the terms; ML-DSA-87/65/44, ES256 and RS256
 * for a passkey (COSE -50, -49, -48, -7, -257); the challenge's v1 and the legacy v0. Anything else on the approval path
 * is a new version of the approval scheme, made in its own reviewed change to this list, never by listing it.
 */
export const APPROVAL_PATH_KNOWN_GOOD: Readonly<Record<(typeof APPROVAL_PATH_KINDS)[number], readonly string[]>> = {
  "terms-hash": ["sha256"], "passkey-alg": ["-50", "-49", "-48", "-7", "-257"], "challenge-version": ["v1", "v0"],
};

/**
 * Prototypes listed in the switch before this rule (4 December 2026), each behind its own opt-in that is off by default
 * and off the money path: listing them stays allowed; importing one from the money path's core still needs a review.
 */
export const LISTED_PROTOTYPES: readonly string[] = ["fhe-scheme:purser.fhe/bfv-n16384-q410-t65537/v1", `mpc-tls-proof:${MPC_TLS_ID}`];

/**
 * Experimental code the money path's core already reaches through its imports on 10 December 2026, while the switch
 * keeps every scheme in it off: the sealed-backup and archive suites (src/crypto/pqenc/suites.ts) and the anchor seal
 * load every suite they know, so that a record under any id is read by its own verifier. Reached is not enabled: a
 * scheme here still runs only once it is listed, and listing it needs the review. The list only shrinks
 * (test/experimental-gate.test.ts); any other experimental file the core comes to reach needs a "money-path" review.
 */
export const REACHED_WHILE_OFF: readonly string[] = ["src/crypto/pqenc/frodokem.ts", "src/crypto/pqenc/hqc.ts", "src/crypto/pqenc/mceliece.ts", "src/crypto/pqzoo/families.ts", "src/crypto/pqzoo/wasm.ts"];

const AI_OR_BOT = /\b(claude|anthropic|gpt|openai|copilot|gemini|llm|ai|bot)\b|\[bot\]/i;

export const ExperimentalReview = z.object({
  /** kind:id of the scheme enabled. */
  scheme: z.string().min(3).max(200),
  /** What the review covers: "allow-list" (listing it in the switch) and/or "money-path" (importing it from the core). */
  steps: z.array(z.enum(["allow-list", "money-path"])).min(1),
  author: z.string().min(2).max(120),
  reviewer: z.string().min(2).max(120),
  reviewed_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  scope: z.string().min(40).max(2000),
  /** A file in the repository holding the review itself. */
  record: z.string().regex(/^(docs|security)\/[A-Za-z0-9._/-]+$/),
}).strict();
export type ExperimentalReview = z.infer<typeof ExperimentalReview>;

export const ExperimentalReviews = z.object({ format: z.literal("purser.experimental-reviews/v1"), reviews: z.array(ExperimentalReview) }).strict();

/** Why a review does not count as independent, or null when it does. */
export function reviewProblem(r: ExperimentalReview, recordExists: (path: string) => boolean): string | null {
  if (r.reviewer.trim().toLowerCase() === r.author.trim().toLowerCase()) return `${r.scheme}: reviewed by its own author (${r.reviewer}); an independent review is someone else's`;
  if (AI_OR_BOT.test(r.reviewer)) return `${r.scheme}: reviewed by ${r.reviewer}; an independent review is a named person's, not an AI's or a bot's`;
  if (!recordExists(r.record)) return `${r.scheme}: the review record ${r.record} is not in the repository`;
  return null;
}

/**
 * Every way the current state breaks the rule: an experimental scheme on the approval path; one listed in the switch,
 * or reached from the money path's core, without an independent review of that step. Empty when the rule holds.
 */
export function experimentalGateProblems(a: {
  allowList: Readonly<Record<string, readonly string[]>>;
  /** Files the money path's core reaches through runtime imports (test/support/moneyCoreGraph.ts). */
  coreReaches: readonly string[];
  reviews: readonly ExperimentalReview[];
  recordExists: (path: string) => boolean;
}): string[] {
  const out: string[] = [];
  const reviewed = (scheme: string, step: "allow-list" | "money-path") => a.reviews.some((r) => r.scheme === scheme && r.steps.includes(step) && reviewProblem(r, a.recordExists) === null);
  for (const r of a.reviews) { const why = reviewProblem(r, a.recordExists); if (why) out.push(why); }
  for (const s of EXPERIMENTAL_SCHEMES) {
    const scheme = `${s.kind}:${s.id}`;
    const listed = (a.allowList[s.kind] ?? []).includes(s.id);
    if (listed && !LISTED_PROTOTYPES.includes(scheme) && !reviewed(scheme, "allow-list")) {
      out.push(`${scheme} (${s.status}) is enabled in the crypto-agility switch without an independent review (docs/security/experimental-reviews.json)`);
    }
    const reached = a.coreReaches.filter((f) => s.modules.some((m) => (m.endsWith("/") ? f.startsWith(m) : f === m)) && (listed || !REACHED_WHILE_OFF.includes(f)));
    if (reached.length && !reviewed(scheme, "money-path")) out.push(`${scheme} (${s.status}) is reached from the money path's core (${reached.join(", ")}) without an independent review`);
  }
  for (const kind of APPROVAL_PATH_KINDS) {
    for (const id of a.allowList[kind] ?? []) {
      if (EXPERIMENTAL_SCHEMES.some((s) => s.kind === kind && s.id === id)) out.push(`${kind}:${id} is experimental on the payment approval path; never allowed`);
      // Review of p1-a: not only what the registry calls experimental; any id outside the fixed known-good set.
      if (!APPROVAL_PATH_KNOWN_GOOD[kind].includes(id)) out.push(`${kind}:${id} is not one of the approval path's known-good ids (${APPROVAL_PATH_KNOWN_GOOD[kind].join(", ")}); never allowed by a listing`);
    }
  }
  return [...new Set(out)];
}
