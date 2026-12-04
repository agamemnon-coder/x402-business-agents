// The evaluator of the FHE prototype (docs/security/fhe.md): a partner's fraud service or a partner notary that checks
// an encrypted payment amount, or an encrypted running total plus amount, against a limit it holds itself, without
// seeing either value. It holds: its own signing key, the client's pinned identity, its limits (in the clear, integer
// cents), and the client's public evaluation keys. It never holds, asks for or accepts the client's secret key: no
// input of it has a field for one (strict schemas), and this module does not make a decryptor or a key generator.
//
// Prototype: it never approves or pays and is not on the money path. Its answer is one encrypted bit that only the
// client can read; it signs that answer so the client can tell it came from here and answers that very request.

import type { Ciphertext, Evaluator, GaloisKeys, RelinKeys } from "node-seal";
import {
  digestOf, FheIntegrityError, KEY_CAPS, KeysHeader, nowIso, openEnvelope, REQUEST_CAPS, RequestHeader, RESPONSE_TYPE, sealEnvelope,
  type FheIdentity, type FheSigningKey, type ResponseHeader,
} from "./envelope.js";
import { runCheck } from "./circuit.js";
import { assertFheAllowed, type GateEnv } from "./gate.js";
import { CHECK_INPUTS, COEFF_BITS, FHE_SCHEME, MAX_CENTS, POLY_DEGREE } from "./params.js";
import { Arena, fheContext, saveCiphertext, type FheContext } from "./seal.js";

export interface EvaluatorOptions {
  signer: FheSigningKey;
  /** The client whose keys and requests are accepted, pinned out of band. */
  client: FheIdentity;
  /** The limits, by rule id, in integer cents: the evaluator's own, never sent anywhere. */
  rules: Readonly<Record<string, number>>;
  env?: GateEnv;
  now?: () => Date;
  /** How far a request's issuedAt may be from the evaluator's clock. */
  maxSkewMs?: number;
}

export class FheEvaluator {
  private keys: { id: string; relin: RelinKeys; galois: GaloisKeys } | null = null;
  private seen = new Set<string>();
  private readonly ev: Evaluator;

  private constructor(private readonly f: FheContext, private readonly o: EvaluatorOptions) {
    this.ev = new f.seal.Evaluator(f.context);
  }

  static async create(o: EvaluatorOptions): Promise<FheEvaluator> {
    assertFheAllowed(o.env);
    for (const [id, cents] of Object.entries(o.rules)) {
      if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_CENTS) throw new Error(`rule ${id}: a limit is a whole number of cents, 0 to 2^53 - 1`);
    }
    return new FheEvaluator(await fheContext(), o);
  }

  get identity(): FheIdentity {
    return this.o.signer.identity;
  }

  /** Takes the client's evaluation keys (a signed key envelope). Throws FheIntegrityError on anything wrong. */
  register(bytes: Uint8Array): string {
    assertFheAllowed(this.o.env);
    const env = openEnvelope(bytes, KeysHeader, this.o.client, KEY_CAPS, (h) => h.client);
    const { seal, context } = this.f;
    const relin = new seal.RelinKeys(), galois = new seal.GaloisKeys();
    try {
      relin.loadFromArray(context, env.blobs.relin);
      galois.loadFromArray(context, env.blobs.galois);
    } catch {
      relin.delete(); galois.delete();
      throw new FheIntegrityError("the evaluation keys do not load under this scheme's parameters");
    }
    if (this.keys) { this.keys.relin.delete(); this.keys.galois.delete(); }
    this.keys = { id: env.id, relin, galois };
    return env.id;
  }

  /** Runs one signed request and returns the signed response. Throws FheIntegrityError (a refusal) on anything wrong. */
  evaluate(bytes: Uint8Array): Uint8Array {
    assertFheAllowed(this.o.env);
    const req = openEnvelope(bytes, RequestHeader, this.o.client, REQUEST_CAPS);
    const h = req.header;
    if (!this.keys || h.keys !== this.keys.id) throw new FheIntegrityError("the request is under evaluation keys this evaluator does not hold");
    if (this.seen.has(h.requestId)) throw new FheIntegrityError("a replayed request");
    const now = (this.o.now ?? (() => new Date()))().getTime();
    if (Math.abs(Date.parse(h.issuedAt) - now) > (this.o.maxSkewMs ?? 5 * 60_000)) throw new FheIntegrityError("the request is too old or from the future");
    const limit = Object.hasOwn(this.o.rules, h.ruleId) ? this.o.rules[h.ruleId] : undefined;
    if (limit === undefined) throw new FheIntegrityError(`no rule ${h.ruleId}`);
    this.seen.add(h.requestId);

    const arena = new Arena();
    let result: Ciphertext | null = null;
    try {
      const inputs = CHECK_INPUTS[h.check].map((name) => this.load(req.blobs[name]!, arena));
      result = runCheck(this.f, this.ev, this.keys, h.check, inputs, BigInt(limit), arena);
      const resultBytes = saveCiphertext(this.f, result);
      const header: ResponseHeader = {
        type: RESPONSE_TYPE, scheme: FHE_SCHEME, request: req.id, check: h.check, ruleId: h.ruleId,
        evaluator: this.o.signer.identity, issuedAt: nowIso(new Date(now)), blobs: { result: digestOf(resultBytes) },
      };
      return sealEnvelope(header, { result: resultBytes }, this.o.signer).bytes;
    } finally {
      result?.delete();
      arena.free();
    }
  }

  /** A fresh ciphertext of this scheme at the top data level (the special prime aside): two polynomials of degree N. */
  private load(bytes: Uint8Array, arena: Arena): Ciphertext {
    const { seal, context } = this.f;
    const c = arena.track(new seal.Ciphertext());
    try { c.loadFromArray(context, bytes); } catch { throw new FheIntegrityError("a ciphertext does not load under this scheme's parameters"); }
    if (c.size() !== 2 || c.polyModulusDegree() !== POLY_DEGREE || c.coeffModulusSize() !== COEFF_BITS.length - 1) {
      throw new FheIntegrityError("a ciphertext is not a fresh ciphertext of this scheme");
    }
    return c;
  }
}
