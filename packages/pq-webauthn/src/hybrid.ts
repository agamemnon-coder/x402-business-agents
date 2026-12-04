// A hybrid policy: a user holds a classical passkey (ES256) and a post-quantum one (ML-DSA), and the relying party
// asks for both over the SAME challenge (two navigator.credentials.get() calls, one per credential, with one
// challenge). A forger then needs to break both ES256 and ML-DSA, not either.
//
// Downgrade: once a user has enrolled a post-quantum credential, a classical-only assertion is refused, whatever the
// policy's mode allows for users who have none; and once both kinds are enrolled, both legs are required. An attacker
// who can steer the page into asking for ES256 alone gains nothing. assertNoDowngrade() holds credential management to
// the same rule: removing the last post-quantum credential is refused while the policy refuses downgrade.

import { isMlDsaAlg, parseCosePublicKey } from "./cose.js";
import { refusalOf, refuse, type Refusal } from "./errors.js";
import { verifyAssertion, type AssertionResponse, type Expected, type StoredCredential, type VerifiedAssertion } from "./verify.js";

/** What a sign-in or approval must show. */
export type HybridMode =
  /** Either kind (but see refuseDowngrade). */
  | "any"
  /** A post-quantum leg. */
  | "pq-required"
  /** A classical leg and a post-quantum leg, over the same challenge. */
  | "hybrid-required";

export interface HybridPolicy {
  mode: HybridMode;
  /** Never accept less than the user has enrolled (default true). */
  refuseDowngrade?: boolean;
}

export type Level = "classical" | "pq" | "hybrid";

const kindOf = (c: StoredCredential): "classical" | "pq" => (isMlDsaAlg(parseCosePublicKey(c.publicKey).alg) ? "pq" : "classical");

/** What a set of credentials (or of verified legs) amounts to: classical, post-quantum, hybrid; null if empty. */
export function levelOf(kinds: readonly ("classical" | "pq")[]): Level | null {
  const c = kinds.includes("classical"), p = kinds.includes("pq");
  return c && p ? "hybrid" : p ? "pq" : c ? "classical" : null;
}

/** The level the policy's mode asks for, before what the user has enrolled is taken into account. */
const askedLevel = (mode: HybridMode): Level | "any" => (mode === "hybrid-required" ? "hybrid" : mode === "pq-required" ? "pq" : "any");

/** The level a user's assertion must reach under `policy`, given what they have enrolled. */
export function requiredLevel(policy: HybridPolicy, enrolled: readonly StoredCredential[]): Level | "any" {
  const asked = askedLevel(policy.mode);
  if (policy.refuseDowngrade === false) return asked;
  const has = levelOf(enrolled.map(kindOf));
  if (has === "hybrid") return "hybrid";
  if (has === "pq" && asked !== "hybrid") return "pq";
  return asked;
}

const meets = (got: Level, need: Level | "any") =>
  need === "any" || got === "hybrid" || got === need;

export interface VerifiedHybrid {
  ok: true;
  level: Level;
  required: Level | "any";
  /** One per credential that signed: store each newSignCount. */
  legs: VerifiedAssertion[];
}

/**
 * Verifies every leg (each against the same expected challenge, origin and RP id) and then the policy: each leg is a
 * distinct enrolled credential, every leg verifies, and together they reach the required level.
 */
export async function verifyHybridAssertion(o: {
  policy: HybridPolicy;
  /** The user's enrolled credentials. */
  enrolled: readonly StoredCredential[];
  /** One assertion per credential, all over the one challenge in `expected`. */
  responses: readonly AssertionResponse[];
  expected: Expected;
}): Promise<VerifiedHybrid | Refusal> {
  try {
    if (o.responses.length === 0) return refuse("hybrid-leg-missing", "no assertion was given");
    const seen = new Set<string>();
    const legs: VerifiedAssertion[] = [];
    for (const r of o.responses) {
      if (seen.has(r.id)) return refuse("duplicate-credential", "the same credential signed twice: two legs need two credentials");
      seen.add(r.id);
      const cred = o.enrolled.find((c) => c.id === r.id);
      if (!cred) return refuse("unknown-credential", "an assertion is from a credential this user has not enrolled");
      const v = await verifyAssertion(r, cred, o.expected);
      if (!v.ok) return v;
      legs.push(v);
    }
    const level = levelOf(legs.map((l) => (l.postQuantum ? "pq" : "classical")))!;
    const required = requiredLevel(o.policy, o.enrolled);
    if (!meets(level, required)) {
      // The mode alone would have taken it; what the user has enrolled does not: that is a downgrade.
      if (meets(level, askedLevel(o.policy.mode))) {
        const enrolled = levelOf(o.enrolled.map(kindOf));
        return refuse("downgrade-refused", `this user has enrolled ${enrolled === "hybrid" ? "a classical and a post-quantum" : "a post-quantum"} credential: a ${level} assertion is a downgrade`);
      }
      return refuse("hybrid-leg-missing", `the policy requires ${required === "hybrid" ? "an ES256 and an ML-DSA leg over the same challenge" : "an ML-DSA leg"}; only ${level} was given`);
    }
    return { ok: true, level, required, legs };
  } catch (err) {
    return refusalOf(err);
  }
}

/**
 * Credential management under the same rule: going from `before` to `after` (a credential removed or replaced) must
 * not lower the user's level while the policy refuses downgrade.
 */
export function assertNoDowngrade(policy: HybridPolicy, before: readonly StoredCredential[], after: readonly StoredCredential[]): { ok: true } | Refusal {
  try {
    if (policy.refuseDowngrade === false) return { ok: true };
    const rank = { classical: 1, pq: 2, hybrid: 3 } as const;
    const was = levelOf(before.map(kindOf)), now = levelOf(after.map(kindOf));
    if (was && (!now || rank[now] < rank[was])) {
      return refuse("downgrade-refused", `the user's credentials would go from ${was} to ${now ?? "none"}`);
    }
    return { ok: true };
  } catch (err) {
    return refusalOf(err);
  }
}
