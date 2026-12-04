// The FHE prototype (src/fhe/, docs/security/fhe.md): an evaluator checks amount <= limit and total + amount <= limit on
// ciphertexts it cannot read. Breaks if a boundary cent is wrong, if the evaluator is ever given the client's secret key
// (or a field for one), if a tampered, replayed, re-signed or malformed message is read as anything but a refusal, or if
// the prototype runs while it is off or the crypto-agility switch refuses it. Real parameters (N = 16384, log q = 410):
// each evaluation takes a few seconds, so the cases are few. No network.
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CRYPTO_DISABLE_ENV, FHE_PROTOTYPE_ENV } from "../src/config/cryptoAgility.js";
import { FheClient } from "../src/fhe/client.js";
import { digestOf, FheIntegrityError, KEYS_TYPE, newSigningKey, sealEnvelope, type FheSigningKey } from "../src/fhe/envelope.js";
import { FheEvaluator } from "../src/fhe/evaluator.js";
import { fheRefusal, FheRefusedError } from "../src/fhe/gate.js";
import { COEFF_BITS, FHE_SCHEME, GALOIS_STEPS, PLAIN_MODULUS, POLY_DEGREE } from "../src/fhe/params.js";

const SLOW = 180_000;
const ON = { [FHE_PROTOTYPE_ENV]: "1" };
const SINGLE = 1_000_000; // $10,000.00
const DAILY = 5_000_000; // $50,000.00
const RULES = { "fraud.single-payment": SINGLE, "notary.daily-spend": DAILY, "zero": 0, "max": Number.MAX_SAFE_INTEGER };

let purser: FheSigningKey, partner: FheSigningKey;
let client: FheClient, evaluator: FheEvaluator;
/** Every byte string the evaluator was handed, for the leak check. */
const received: Uint8Array[] = [];
const give = (b: Uint8Array): Uint8Array => { received.push(b); return b; };

/** The frame of an envelope: its meta JSON (header, signature, part names) and its parts, editable. */
function unframe(bytes: Uint8Array): { meta: { header: Record<string, unknown>; signature: { ed25519: string; mlDsa65: string }; blobs: string[] }; parts: Buffer } {
  const b = Buffer.from(bytes);
  const n = b.readUInt32BE(5);
  return { meta: JSON.parse(b.subarray(9, 9 + n).toString("utf8")), parts: b.subarray(9 + n) };
}
function reframe(meta: object, parts: Buffer): Uint8Array {
  const m = Buffer.from(JSON.stringify(meta));
  const len = Buffer.alloc(4);
  len.writeUInt32BE(m.length);
  return new Uint8Array(Buffer.concat([Buffer.from([0x50, 0x46, 0x48, 0x45, 0x01]), len, m, parts]));
}

beforeAll(async () => {
  purser = newSigningKey();
  partner = newSigningKey();
  client = await FheClient.create({ signer: purser, evaluator: partner.identity, env: ON });
  evaluator = await FheEvaluator.create({ signer: partner, client: purser.identity, rules: RULES, env: ON });
  evaluator.register(give(client.evaluationKeys().bytes));
}, SLOW);
afterAll(() => client?.dispose());
afterEach(() => { delete process.env[CRYPTO_DISABLE_ENV]; });

const check = (amount: number, rule: keyof typeof RULES = "fraud.single-payment") =>
  client.open(evaluator.evaluate(give(client.request("amount_le_limit", rule, { amount }).bytes)));
const checkTotal = (total: number, amount: number, rule: keyof typeof RULES = "notary.daily-spend") =>
  client.open(evaluator.evaluate(give(client.request("total_plus_amount_le_limit", rule, { total, amount }).bytes)));

describe("off by default, behind the crypto-agility switch", () => {
  it("refuses to start without PURSER_FHE_PROTOTYPE=1", async () => {
    expect(fheRefusal({})).toMatch(/FHE prototype is off/);
    expect(fheRefusal({ [FHE_PROTOTYPE_ENV]: "true" })).toMatch(/off/); // exactly "1", nothing looser
    await expect(FheClient.create({ signer: purser, evaluator: partner.identity, env: {} })).rejects.toBeInstanceOf(FheRefusedError);
    await expect(FheEvaluator.create({ signer: partner, client: purser.identity, rules: RULES, env: {} })).rejects.toBeInstanceOf(FheRefusedError);
    expect(fheRefusal(ON)).toBeNull();
  });

  it("the switch refuses it even when opted in: both parties stop at their next step, naming the switch", () => {
    const req = client.request("amount_le_limit", "fraud.single-payment", { amount: 1 }).bytes;
    process.env[CRYPTO_DISABLE_ENV] = `fhe-scheme:${FHE_SCHEME}`;
    expect(fheRefusal(ON)).toMatch(/fhe-scheme:purser\.fhe\/bfv-n16384-q410-t65537\/v1 is disabled by the crypto-agility switch/);
    expect(() => evaluator.evaluate(req)).toThrow(/crypto-agility switch/);
    expect(() => client.request("amount_le_limit", "fraud.single-payment", { amount: 1 })).toThrow(/crypto-agility switch/);
    expect(client.open(new Uint8Array(8))).toMatchObject({ verdict: "refused", reason: expect.stringMatching(/crypto-agility switch/) });
  });
});

describe("(a) amount <= the evaluator's limit, on a ciphertext", () => {
  it("is right at the boundary: limit - 1 cent, the limit, limit + 1 cent", () => {
    const r = [SINGLE - 1, SINGLE, SINGLE + 1].map((a) => check(a));
    expect(r.map((v) => v.verdict)).toEqual(["within_limit", "within_limit", "over_limit"]);
    for (const v of r) expect(v).toMatchObject({ check: "amount_le_limit", ruleId: "fraud.single-payment", noiseBudgetBits: expect.any(Number) });
    for (const v of r) if ("noiseBudgetBits" in v) expect(v.noiseBudgetBits).toBeGreaterThan(10);
  }, SLOW);

  it("at the ends of the range: a zero limit, and the largest amount against the largest limit", () => {
    expect([check(0, "zero").verdict, check(1, "zero").verdict, check(Number.MAX_SAFE_INTEGER, "max").verdict]).toEqual(["within_limit", "over_limit", "within_limit"]);
  }, SLOW);

  it("takes integer cents only: never a float, a negative or an unsafe integer", () => {
    for (const amount of [1.5, -1, Number.MAX_SAFE_INTEGER + 1, Number.NaN]) expect(() => client.request("amount_le_limit", "zero", { amount })).toThrow(/whole number of cents/);
  });
});

describe("(b) running total + amount <= the evaluator's limit, both encrypted", () => {
  it("is right at the boundary: limit - 1 cent, the limit, limit + 1 cent", () => {
    const total = 4_250_000;
    const r = [DAILY - 1, DAILY, DAILY + 1].map((sum) => checkTotal(total, sum - total));
    expect(r.map((v) => v.verdict)).toEqual(["within_limit", "within_limit", "over_limit"]);
  }, SLOW);

  it("carries through the high bits: 2^52 + 2^52 against 2^53 - 1", () => {
    expect(checkTotal(2 ** 52, 2 ** 52, "max").verdict).toBe("over_limit");
  }, SLOW);
});

describe("the evaluator never holds the secret key", () => {
  it("no byte it was handed contains the client's secret key material, and the detector finds a planted key", () => {
    expect(received.length).toBeGreaterThanOrEqual(9);
    for (const b of received) expect(client.containsSecretKeyMaterial(b)).toBe(false);
    // Positive control: the same detector on a message with the key inside.
    const planted = Buffer.concat([Buffer.from(received[1]!.subarray(0, 1000)), client.exportSecretKeyForLeakTest()]);
    expect(client.containsSecretKeyMaterial(planted)).toBe(true);
  });

  it("refuses a key envelope that carries a secret key, even one signed by the pinned client", () => {
    const relin = new Uint8Array([1, 2, 3]), galois = new Uint8Array([4, 5, 6]), secret = client.exportSecretKeyForLeakTest();
    const header = {
      type: KEYS_TYPE, scheme: FHE_SCHEME, client: purser.identity, params: { n: POLY_DEGREE, coeffBits: [...COEFF_BITS], plainModulus: String(PLAIN_MODULUS) },
      galoisSteps: [...GALOIS_STEPS], createdAt: new Date().toISOString(),
    };
    // A secret key as a field of the header, and as a third part: the strict schema has a place for neither.
    const asField = sealEnvelope({ ...header, secretKey: digestOf(secret), blobs: { relin: digestOf(relin), galois: digestOf(galois) } }, { relin, galois }, purser);
    expect(() => evaluator.register(asField.bytes)).toThrow(FheIntegrityError);
    const asPart = sealEnvelope({ ...header, blobs: { relin: digestOf(relin), galois: digestOf(galois), secret: digestOf(secret) } }, { relin, galois, secret }, purser);
    expect(() => evaluator.register(asPart.bytes)).toThrow(/not a valid purser\.fhe\.keys/);
  });

  it("its code makes no decryptor, key generator or secret key", () => {
    for (const f of ["src/fhe/evaluator.ts", "src/fhe/circuit.ts"]) {
      const code = readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
      expect({ f, found: code.match(/Decryptor|KeyGenerator|SecretKey|secretKey|exportSecretKey/g) }).toEqual({ f, found: null });
    }
  });
});

describe("tampering is refused, never read as within the limit", () => {
  it("a request: a flipped bit in a ciphertext, a looser rule swapped in, another signer, one half of the signature wrong", () => {
    const fresh = () => client.request("amount_le_limit", "fraud.single-payment", { amount: SINGLE + 1 }).bytes;
    const flipped = Buffer.from(fresh());
    flipped[flipped.length - 50]! ^= 1;
    expect(() => evaluator.evaluate(flipped)).toThrow(/does not match its signed digest/);

    const swapped = unframe(fresh());
    swapped.meta.header.ruleId = "max";
    expect(() => evaluator.evaluate(reframe(swapped.meta, swapped.parts))).toThrow(/signature does not verify/);

    const stranger = newSigningKey();
    const other = unframe(fresh());
    const resigned = sealEnvelope(other.meta.header as never, { amount: new Uint8Array(other.parts) }, stranger);
    expect(() => evaluator.evaluate(resigned.bytes)).toThrow(/signature does not verify/);

    // Ed25519 from another valid message, ML-DSA-65 genuine: AND, never OR.
    const a = unframe(fresh()), b = unframe(fresh());
    a.meta.signature.ed25519 = b.meta.signature.ed25519;
    expect(() => evaluator.evaluate(reframe(a.meta, a.parts))).toThrow(/signature does not verify/);
  });

  it("a replayed request is refused by the evaluator", () => {
    const req = client.request("amount_le_limit", "fraud.single-payment", { amount: 1 }).bytes;
    const res = evaluator.evaluate(req);
    expect(() => evaluator.evaluate(req)).toThrow(/replayed/);
    expect(client.open(res).verdict).toBe("within_limit");
  }, SLOW);

  it("a response: a flipped bit, an impostor's signature, a replay, a valid ciphertext of something else, bytes that are no ciphertext", () => {
    const req = client.request("amount_le_limit", "fraud.single-payment", { amount: SINGLE + 1 });
    const res = evaluator.evaluate(req.bytes);
    const { meta, parts } = unframe(res);

    const flipped = Buffer.from(res);
    flipped[flipped.length - 100]! ^= 1;
    expect(client.open(flipped)).toMatchObject({ verdict: "refused", reason: expect.stringMatching(/signed digest/) });

    const impostor = newSigningKey();
    const forged = sealEnvelope({ ...meta.header, evaluator: impostor.identity } as never, { result: new Uint8Array(parts) }, impostor);
    expect(client.open(forged.bytes)).toMatchObject({ verdict: "refused", reason: expect.stringMatching(/other than the pinned/) });
    const forgedQuiet = sealEnvelope(meta.header as never, { result: new Uint8Array(parts) }, impostor);
    expect(client.open(forgedQuiet.bytes)).toMatchObject({ verdict: "refused", reason: expect.stringMatching(/signature does not verify/) });

    // The genuine answer is read once (over the limit); delivered again, it is refused.
    expect(client.open(res).verdict).toBe("over_limit");
    expect(client.open(res)).toMatchObject({ verdict: "refused", reason: expect.stringMatching(/no open request/) });

  }, SLOW);

  it("a dishonest evaluator's signed result that is not the circuit's is refused, and retires the client's key pair", async () => {
    // The request's own amount ciphertext (valid, but 64 bits over 64 slots), then bytes that are no ciphertext at all;
    // each signed with the evaluator's genuine key, each to a client of its own (the first malformed result retires one).
    for (const [result, why] of [[null, /one bit in slot 0/], [Buffer.alloc(4096, 7), /does not load/]] as const) {
      const c = await FheClient.create({ signer: purser, evaluator: partner.identity, env: ON });
      evaluator.register(c.evaluationKeys().bytes);
      const req = c.request("amount_le_limit", "fraud.single-payment", { amount: SINGLE + 1 });
      const genuine = unframe(evaluator.evaluate(req.bytes));
      const bytes = new Uint8Array(result ?? unframe(req.bytes).parts);
      const signed = sealEnvelope({ ...genuine.meta.header, blobs: { result: digestOf(bytes) } } as never, { result: bytes }, partner);
      expect(c.open(signed.bytes)).toMatchObject({ verdict: "refused", reason: expect.stringMatching(why) });
      expect(c.retiredReason).toMatch(/retired/);
      expect(() => c.request("amount_le_limit", "fraud.single-payment", { amount: 1 })).toThrow(/retired/);
      c.dispose();
    }
    evaluator.register(client.evaluationKeys().bytes); // back to the shared client's keys for the tests below
  }, SLOW);

  it("a response for another rule than the request's is refused", () => {
    const req = client.request("amount_le_limit", "fraud.single-payment", { amount: 5 });
    const res = unframe(evaluator.evaluate(req.bytes));
    const h = { ...res.meta.header, ruleId: "max" };
    const signed = sealEnvelope(h as never, { result: new Uint8Array(res.parts) }, partner);
    expect(client.open(signed.bytes)).toMatchObject({ verdict: "refused", reason: expect.stringMatching(/another check or rule/) });
  }, SLOW);
});
