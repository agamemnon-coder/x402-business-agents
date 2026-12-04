// The client of the FHE prototype (docs/security/fhe.md): Purser, the only party that holds the BFV secret key. It
// encrypts amounts and running totals (integer cents, never floats), sends signed requests, and reads the one-bit
// answer: within the evaluator's limit, over it, or refused. Refused is every failure: a signature that does not verify,
// a response to another request or rule, a result that does not load, has no noise budget left, or decrypts to anything
// but exactly 0 or 1 in slot 0 and 0 everywhere else. A refusal is never read as "within".
//
// Prototype: the verdict is advice. It never approves or pays and is not on the money path; above the CFO's limit a
// payment still needs the CFO's passkey signature over the exact terms (src/policy/approvals.ts).

import type { Ciphertext, Decryptor, Encryptor, KeyGenerator, PublicKey, SecretKey } from "node-seal";
import {
  digestOf, FheIntegrityError, KEYS_TYPE, nowIso, openEnvelope, randomRequestId, REQUEST_TYPE, RESPONSE_CAPS, ResponseHeader, sealEnvelope,
  type FheIdentity, type FheSigningKey, type KeysHeader, type RequestHeader,
} from "./envelope.js";
import { assertFheAllowed, fheRefusal, type GateEnv } from "./gate.js";
import { CHECK_INPUTS, COEFF_BITS, FHE_SCHEME, GALOIS_STEPS, MAX_CENTS, PLAIN_MODULUS, POLY_DEGREE, type FheCheck } from "./params.js";
import { Arena, bitsOf, decodeSlots, encodeSlots, fheContext, type FheContext } from "./seal.js";

export type FheVerdict =
  | { verdict: "within_limit"; check: FheCheck; ruleId: string; requestId: string; noiseBudgetBits: number }
  | { verdict: "over_limit"; check: FheCheck; ruleId: string; requestId: string; noiseBudgetBits: number }
  | { verdict: "refused"; reason: string };

export interface ClientOptions {
  signer: FheSigningKey;
  /** The evaluator whose responses are accepted, pinned out of band. */
  evaluator: FheIdentity;
  env?: GateEnv;
}

interface Pending { check: FheCheck; ruleId: string; requestId: string }

const cents = (name: string, v: number): bigint => {
  if (!Number.isSafeInteger(v) || v < 0 || v > MAX_CENTS) throw new Error(`${name} is a whole number of cents, 0 to 2^53 - 1 (never a float)`);
  return BigInt(v);
};

export class FheClient {
  private readonly pending = new Map<string, Pending>();
  /** Set when a signed result was malformed: see open(). */
  private retired: string | null = null;
  private keyBytes: Uint8Array | null = null;
  private keyId = "";

  private constructor(
    private readonly f: FheContext,
    private readonly o: ClientOptions,
    private readonly keygen: KeyGenerator,
    private readonly secret: SecretKey,
    private readonly encryptor: Encryptor,
    private readonly decryptor: Decryptor,
    private readonly publicKey: PublicKey,
  ) {}

  /** A new client with a fresh BFV key pair (in memory only). */
  static async create(o: ClientOptions): Promise<FheClient> {
    assertFheAllowed(o.env);
    const f = await fheContext();
    const keygen = new f.seal.KeyGenerator(f.context);
    const secret = keygen.secretKey();
    const publicKey = keygen.createPublicKey();
    return new FheClient(f, o, keygen, secret, new f.seal.Encryptor(f.context, publicKey, secret), new f.seal.Decryptor(f.context, secret), publicKey);
  }

  /**
   * The signed envelope of the public evaluation keys the evaluator needs: relinearization keys and the Galois keys for
   * the circuit's rotations, both seeded (half size). No secret key, and no public encryption key either.
   */
  evaluationKeys(): { bytes: Uint8Array; id: string } {
    assertFheAllowed(this.o.env);
    if (!this.keyBytes) {
      const zstd = this.f.seal.ComprModeType.zstd;
      const rk = this.keygen.createRelinKeysSerializable();
      const gk = this.keygen.createGaloisKeysSerializableWithSteps(Int32Array.from(GALOIS_STEPS));
      const relin = new Uint8Array(rk.saveToArray(zstd) as Uint8Array);
      const galois = new Uint8Array(gk.saveToArray(zstd) as Uint8Array);
      rk.delete(); gk.delete();
      const header: KeysHeader = {
        type: KEYS_TYPE, scheme: FHE_SCHEME, client: this.o.signer.identity,
        params: { n: POLY_DEGREE, coeffBits: [...COEFF_BITS], plainModulus: String(PLAIN_MODULUS) },
        galoisSteps: [...GALOIS_STEPS], createdAt: nowIso(), blobs: { relin: digestOf(relin), galois: digestOf(galois) },
      };
      const sealed = sealEnvelope(header, { relin, galois }, this.o.signer);
      this.keyBytes = sealed.bytes;
      this.keyId = sealed.id;
    }
    return { bytes: this.keyBytes, id: this.keyId };
  }

  /**
   * A signed request: `amount` (and for total_plus_amount_le_limit the running `total`), integer cents, each encrypted
   * bit by bit under the secret key (symmetric BFV encryption, seeded: half the size of a public-key encryption).
   */
  request(check: FheCheck, ruleId: string, values: { amount: number; total?: number }): { bytes: Uint8Array; id: string } {
    assertFheAllowed(this.o.env);
    if (this.retired) throw new Error(this.retired);
    this.evaluationKeys();
    const plain = { amount: cents("amount", values.amount), total: values.total === undefined ? undefined : cents("total", values.total) };
    if (check === "amount_le_limit" && plain.total !== undefined) throw new Error("amount_le_limit takes no running total");
    const blobs: Record<string, Uint8Array> = {};
    const arena = new Arena();
    try {
      for (const name of CHECK_INPUTS[check]) {
        const v = plain[name];
        if (v === undefined) throw new Error(`${check} needs ${name}`);
        const pt = arena.track(encodeSlots(this.f, bitsOf(v)));
        const ser = arena.track(this.encryptor.encryptSymmetricSerializable(pt));
        blobs[name] = new Uint8Array(ser.saveToArray(this.f.seal.ComprModeType.zstd) as Uint8Array);
      }
    } finally {
      arena.free();
    }
    const requestId = randomRequestId();
    const header: RequestHeader = {
      type: REQUEST_TYPE, scheme: FHE_SCHEME, keys: this.keyId, check, ruleId, requestId, issuedAt: nowIso(),
      blobs: Object.fromEntries(Object.entries(blobs).map(([n, b]) => [n, digestOf(b)])),
    };
    const sealed = sealEnvelope(header, blobs, this.o.signer);
    this.pending.set(sealed.id, { check, ruleId, requestId });
    return sealed;
  }

  /** Reads a response. Every failure is a refusal with its reason; only an authenticated, well-formed 1 is "within". */
  open(bytes: Uint8Array): FheVerdict {
    const off = fheRefusal(this.o.env);
    if (off) return { verdict: "refused", reason: off };
    if (this.retired) return { verdict: "refused", reason: this.retired };
    let env;
    try {
      env = openEnvelope(bytes, ResponseHeader, this.o.evaluator, RESPONSE_CAPS, (h) => h.evaluator);
    } catch (e) {
      return { verdict: "refused", reason: e instanceof FheIntegrityError ? e.message : "the response could not be read" };
    }
    const h = env.header;
    const p = this.pending.get(h.request);
    if (!p) return { verdict: "refused", reason: "the response answers no open request of this client (replayed, or for another request)" };
    this.pending.delete(h.request); // one answer per request, whatever it says
    if (h.check !== p.check || h.ruleId !== p.ruleId) return { verdict: "refused", reason: "the response is for another check or rule than the request" };

    // From here on the result is signed by the pinned evaluator. An honest evaluator never sends a malformed one, and
    // a dishonest one who watches how the client reacts to crafted results has a decryption oracle (CPA-D: Checri et
    // al., CRYPTO 2024, key recovery from many such reactions). So the first malformed result retires this key pair:
    // every later request and response is refused until a new client (new keys) is made.
    const malformed = (reason: string): FheVerdict => {
      this.retired = `this client's FHE key pair is retired: the evaluator sent a malformed signed result (${reason}); make a new client`;
      return { verdict: "refused", reason };
    };
    const arena = new Arena();
    try {
      const c: Ciphertext = arena.track(new this.f.seal.Ciphertext());
      try { c.loadFromArray(this.f.context, env.blobs.result!); } catch { return malformed("the result does not load under this scheme's parameters"); }
      if (c.size() !== 2) return malformed("the result is not a relinearized ciphertext");
      const budget = this.decryptor.invariantNoiseBudget(c);
      if (!(budget > 0)) return malformed("the result has no noise budget left: it cannot be decrypted correctly");
      const pt = arena.track(new this.f.seal.Plaintext());
      this.decryptor.decrypt(c, pt);
      const slots = decodeSlots(this.f, pt);
      const bit = slots[0];
      let rest = false;
      for (let i = 1; i < slots.length; i++) if (slots[i] !== 0n) { rest = true; break; }
      if ((bit !== 0n && bit !== 1n) || rest) return malformed("the result is not one bit in slot 0 and zero elsewhere");
      const base = { check: p.check, ruleId: p.ruleId, requestId: p.requestId, noiseBudgetBits: budget };
      return bit === 1n ? { verdict: "within_limit", ...base } : { verdict: "over_limit", ...base };
    } catch {
      return malformed("the result could not be decrypted");
    } finally {
      arena.free();
    }
  }

  /** Why this client's key pair may no longer be used, or null. */
  get retiredReason(): string | null {
    return this.retired;
  }

  /**
   * Whether `bytes` contain the secret key's material: any of 64 slices (32 bytes each) of its serialized data,
   * uncompressed or zstd. The leak test runs it over every byte the evaluator receives (test/fhe.test.ts).
   */
  containsSecretKeyMaterial(bytes: Uint8Array): boolean {
    const hay = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (const needle of this.secretSlices()) if (hay.indexOf(needle) !== -1) return true;
    return false;
  }

  /**
   * TESTS ONLY: the serialized secret key, so the leak test can show its detector finds a planted key (a positive
   * control). Nothing in the product calls it; the key exists in this process's memory only.
   */
  exportSecretKeyForLeakTest(): Uint8Array {
    return new Uint8Array(this.secret.saveToArray(this.f.seal.ComprModeType.none) as Uint8Array);
  }

  private slices: Buffer[] | null = null;
  private secretSlices(): Buffer[] {
    if (!this.slices) {
      const out: Buffer[] = [];
      for (const mode of [this.f.seal.ComprModeType.none, this.f.seal.ComprModeType.zstd]) {
        const b = Buffer.from(this.secret.saveToArray(mode) as Uint8Array);
        const body = b.subarray(Math.min(128, b.length >> 2)); // past SEAL's header and the parms id
        const n = 32;
        for (let i = 0; i < n; i++) out.push(Buffer.from(body.subarray(Math.floor((i * (body.length - 32)) / n), Math.floor((i * (body.length - 32)) / n) + 32)));
      }
      this.slices = out;
    }
    return this.slices;
  }

  /** The evaluator identity this client trusts (for the demo's printout). */
  get pinnedEvaluator(): FheIdentity {
    return this.o.evaluator;
  }

  /** Frees the WebAssembly objects. */
  dispose(): void {
    for (const x of [this.encryptor, this.decryptor, this.publicKey, this.secret, this.keygen]) x.delete();
  }
}
