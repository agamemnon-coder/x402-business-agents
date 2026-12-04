// The evaluator of shared fraud intelligence (docs/security/fraud-intel.md): the only party that holds the OPRF key, and
// so the only oracle that can turn an account into its tag. Everything that stops the list being enumerated is here,
// in front of the key, in this order, each a refusal before anything is evaluated:
//
//   1. the suite is on the crypto-agility switch (./suite.ts), and the request opens under the evaluator's X-Wing key;
//   2. the request is sealed for the tenant the caller authenticated as (invariant 4; ./transport.ts openRequest);
//   3. the tenant is a participant in that role (a checker checks, a contributor contributes);
//   4. the request is bound to something real of THAT tenant: a check to a payment of its own waiting for approval
//      (its terms_sha256), a contribution to a payment of its own that a person confirmed as fraud (BindingLookup);
//   5. each binding buys at most two elements, once (an account and a supplier fingerprint): a payment cannot be
//      reused as a ticket for more guesses;
//   6. the tenant's daily budget for that purpose is not spent;
//   7. every element is a valid ristretto255 element that is not the identity (RFC 9497 section 3.3).
//
// What the evaluator sees: a tenant, a purpose, a terms hash and blinded elements, which are uniformly random whatever
// the account (RFC 9497 section 7.1). It never sees an identifier, a tag or the list, and keeps nothing of the elements.
// Its log carries the tenant, the purpose, the first 12 hex digits of the binding, the count and the outcome.
//
// Residual risk, written down (docs/security/fraud-intel.md, "Residual risk"): the binding proves a pending payment of
// the tenant exists, not that the blinded element is that payment's payee (blinding hides exactly that). Purser's own
// client checks it before blinding (./ledger.ts: the account must hash to the payee on file), but a tenant that runs
// its own client can spend each of its pending payments on two guesses of its choice, within its budget. And whoever
// holds the OPRF key AND the tags can test guesses offline: the key and the store are kept apart (./store.ts).

import { secureRandomBytes } from "../crypto/random.js";
import { X_WING } from "../crypto/pqenc/kems.js";
import { FraudIntelError } from "./errors.js";
import { requireSuite } from "./suite.js";
import { evaluatorKid, fromB64u, openRequest, b64u, type EvaluatorPublic, type Purpose, type ResponseBody } from "./transport.js";
import { blindEvaluate, deriveKeyPair, deserializeElement, scalarFromRandom } from "./voprf.js";

/** Where the evaluator asks whether a binding is real; per tenant, never across tenants. */
export interface BindingLookup {
  /** A payment of this tenant, waiting for approval, whose terms hash to this. */
  pendingPayment(tenant: string, termsSha256: string): boolean;
  /** A payment of this tenant that a person confirmed as fraud, whose terms hash to this. */
  confirmedFraudCase(tenant: string, termsSha256: string): boolean;
}

export interface Limits {
  /** Elements a checker may have evaluated per UTC day. */
  checksPerDay: number;
  /** Elements a contributor may have evaluated per UTC day. */
  contributionsPerDay: number;
  /** Elements one binding (one payment, one fraud case) buys, ever. */
  elementsPerBinding: number;
}
export const DEFAULT_LIMITS: Limits = { checksPerDay: 50, contributionsPerDay: 20, elementsPerBinding: 2 };

export type Role = "checker" | "contributor";
export interface EvaluatorLogRecord { at: string; tenant: string; purpose: Purpose | "unknown"; outcome: "evaluated" | "refused"; code?: string; binding?: string; elements?: number }

const ROLE_OF: Record<Purpose, Role> = { check: "checker", contribute: "contributor" };
/** The OPRF key's derivation info (RFC 9497 DeriveKeyPair). */
const KEY_INFO = new TextEncoder().encode("purser.fraudintel/oprf-key/v1");

export class FraudIntelEvaluator {
  readonly #skS: bigint;
  readonly #xwing: { publicKey: Uint8Array; secretKey: Uint8Array };
  readonly #public: EvaluatorPublic;
  readonly #spent = new Map<string, number>();
  readonly #bindingUse = new Map<string, number>();
  readonly #participants: ReadonlyMap<string, ReadonlySet<Role>>;
  readonly #limits: Limits;
  readonly log: EvaluatorLogRecord[] = [];

  constructor(private readonly o: {
    /** 32 secret bytes each, from the evaluator's own key store: never in code, tests use throwaway ones. */
    oprfSeed: Uint8Array; xwingSeed: Uint8Array;
    bindings: BindingLookup;
    participants: Record<string, Role[]>;
    limits?: Partial<Limits>;
    now?: () => Date;
  }) {
    const kp = deriveKeyPair(o.oprfSeed, KEY_INFO);
    this.#skS = kp.skS;
    this.#xwing = X_WING.keygen(o.xwingSeed);
    this.#public = { kid: evaluatorKid(this.#xwing.publicKey, kp.pkS), xwingPublicKey: this.#xwing.publicKey, oprfPublicKey: kp.pkS };
    this.#participants = new Map(Object.entries(o.participants).map(([t, r]) => [t, new Set(r)]));
    this.#limits = { ...DEFAULT_LIMITS, ...o.limits };
  }

  /** What participants pin: the X-Wing key, the OPRF public key (the VOPRF proof is checked against it) and their id. */
  publicKeys(): EvaluatorPublic { return { ...this.#public }; }

  /** The budget left today for a tenant and purpose (for a person to see; never a reason to evaluate). */
  remaining(tenant: string, purpose: Purpose): number {
    const cap = purpose === "check" ? this.#limits.checksPerDay : this.#limits.contributionsPerDay;
    return Math.max(0, cap - (this.#spent.get(this.#dayKey(tenant, purpose)) ?? 0));
  }

  #dayKey(tenant: string, purpose: Purpose): string {
    return `${tenant}|${purpose}|${(this.o.now?.() ?? new Date()).toISOString().slice(0, 10)}`;
  }

  #record(r: Omit<EvaluatorLogRecord, "at">): void {
    this.log.push({ at: (this.o.now?.() ?? new Date()).toISOString(), ...r });
  }

  /**
   * One request from a caller authenticated as `authenticatedTenant`: the sealed answer (evaluated elements and the
   * proof, or a refusal with its code). A request that cannot be opened (another tenant's, another key's, malformed,
   * suite off) throws FraudIntelError: there is no key to answer it under.
   */
  handle(authenticatedTenant: string, wire: string): string {
    let req: ReturnType<typeof openRequest>;
    try {
      requireSuite();
      req = openRequest(wire, { kid: this.#public.kid, xwingPublicKey: this.#xwing.publicKey, xwingSecretKey: this.#xwing.secretKey }, authenticatedTenant);
    } catch (e) {
      this.#record({ tenant: authenticatedTenant.slice(0, 128), purpose: "unknown", outcome: "refused", code: e instanceof FraudIntelError ? e.code : "malformed" });
      throw e;
    }
    const { tenant, purpose, body } = req;
    const refuse = (code: string, reason: string): string => {
      this.#record({ tenant, purpose, outcome: "refused", code, binding: body.binding.slice(0, 12), elements: body.elements.length });
      const r: ResponseBody = { ok: false, request_id: body.request_id, code, reason };
      return req.seal(r);
    };
    if (!this.#participants.get(tenant)?.has(ROLE_OF[purpose])) return refuse("not_participant", `${tenant} is not a ${ROLE_OF[purpose]} of shared fraud intelligence`);
    const real = purpose === "check" ? this.o.bindings.pendingPayment(tenant, body.binding) : this.o.bindings.confirmedFraudCase(tenant, body.binding);
    if (!real) {
      return refuse("no_binding", purpose === "check"
        ? "the request is not bound to a payment of yours waiting for approval: nothing is evaluated without one"
        : "the request is not bound to a payment of yours that a person confirmed as fraud: nothing is evaluated without one");
    }
    const bindingKey = `${tenant}|${purpose}|${body.binding}`;
    const used = this.#bindingUse.get(bindingKey) ?? 0;
    if (used + body.elements.length > this.#limits.elementsPerBinding) return refuse("binding_spent", `this ${purpose === "check" ? "payment" : "fraud case"} has bought its ${this.#limits.elementsPerBinding} evaluations already`);
    const dayKey = this.#dayKey(tenant, purpose);
    const cap = purpose === "check" ? this.#limits.checksPerDay : this.#limits.contributionsPerDay;
    const spent = this.#spent.get(dayKey) ?? 0;
    if (spent + body.elements.length > cap) return refuse("budget", `today's budget of ${cap} ${purpose === "check" ? "checks" : "contributions"} is spent; it renews at 00:00 UTC`);
    let elements: Uint8Array[];
    try { elements = body.elements.map((e) => { const b = fromB64u(e); deserializeElement(b); return b; }); } catch {
      return refuse("malformed", "an element is not a valid ristretto255 element, or is the identity");
    }
    const r = blindEvaluate(this.#skS, elements, scalarFromRandom(secureRandomBytes(64)));
    this.#spent.set(dayKey, spent + elements.length);
    this.#bindingUse.set(bindingKey, used + elements.length);
    this.#record({ tenant, purpose, outcome: "evaluated", binding: body.binding.slice(0, 12), elements: elements.length });
    return req.seal({ ok: true, request_id: body.request_id, evaluated: r.evaluated.map(b64u), proof: b64u(r.proof) });
  }
}
