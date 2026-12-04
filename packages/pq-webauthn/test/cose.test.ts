// @purser/pq-webauthn: COSE keys exactly as RFC 9964 (AKP) and RFC 9053 (EC2) define them, refused when they are not
// what they say; SPKI and fingerprints exactly as RFC 9881 (ML-DSA) and RFC 5480 (P-256) encode them, checked
// against RFC 9881's own ML-DSA-65 example and against node:crypto's SPKI export; and the CBOR decoder's refusals.
import { createHash, generateKeyPairSync } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { describe, expect, it } from "vitest";
import { algName, decodeFirst, decodeOne, ML_DSA, parseCosePublicKey, PqWebAuthnError, PUB_KEY_CRED_PARAMS, spki, spkiFingerprint, type MlDsaPublicKey } from "../src/index.js";

const cbor = (m: Map<number, unknown>) => isoCBOR.encode(m as never);
const cose = (...e: [number, unknown][]) => cbor(new Map<number, unknown>(e));
const why = (input: Uint8Array) => {
  try {
    parseCosePublicKey(input);
    return "accepted";
  } catch (e) {
    return e instanceof PqWebAuthnError ? `${e.code}: ${e.message}` : String(e);
  }
};
const pub65 = new Uint8Array(1952).fill(7);

describe("COSE AKP keys (RFC 9964)", () => {
  it("reads kty 7, alg -48/-49/-50 and pub of FIPS 204's size, and names each algorithm", () => {
    for (const [alg, p] of Object.entries(ML_DSA)) {
      const k = parseCosePublicKey(cose([1, 7], [3, Number(alg)], [-1, new Uint8Array(p.publicKey)])) as MlDsaPublicKey;
      expect({ kty: k.kty, alg: k.alg, name: k.params.name, len: k.pub.length }).toEqual({ kty: "AKP", alg: Number(alg), name: p.name, len: p.publicKey });
    }
    expect(Object.values(ML_DSA).map((p) => [p.name, p.publicKey, p.signature, p.oid, p.category])).toEqual([
      ["ML-DSA-44", 1312, 2420, "2.16.840.1.101.3.4.3.17", 2], ["ML-DSA-65", 1952, 3309, "2.16.840.1.101.3.4.3.18", 3], ["ML-DSA-87", 2592, 4627, "2.16.840.1.101.3.4.3.19", 5],
    ]);
    expect([-7, -257, -48, -49, -50, -8].map(algName)).toEqual(["ES256", "RS256", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87", "COSE algorithm -8"]);
    expect(PUB_KEY_CRED_PARAMS.map((p) => p.alg)).toEqual([-49, -50, -48, -7]);
  });

  it("refuses a key that is not exactly one: a private key, another alg, alg and size mismatched, no pub, another kty", () => {
    expect(why(cose([1, 7], [3, -49], [-1, pub65], [-2, new Uint8Array(32)]))).toBe("bad-cose-key: the public key carries a private key (AKP priv, label -2)");
    expect(why(cose([1, 7], [3, -7], [-1, pub65]))).toMatch(/^bad-cose-key: the AKP key's algorithm -7 is not ML-DSA-44/);
    expect(why(cose([1, 7], [-1, pub65]))).toMatch(/algorithm undefined is not ML-DSA/);
    // alg says ML-DSA-44, the key is ML-DSA-65's size, and the other way round.
    expect(why(cose([1, 7], [3, -48], [-1, pub65]))).toBe("bad-cose-key: an ML-DSA-44 public key is 1312 bytes, not 1952");
    expect(why(cose([1, 7], [3, -49], [-1, new Uint8Array(1312)]))).toBe("bad-cose-key: an ML-DSA-65 public key is 1952 bytes, not 1312");
    expect(why(cose([1, 7], [3, -49]))).toBe("bad-cose-key: the ML-DSA-65 key has no public key bytes (AKP pub, label -1)");
    expect(why(cose([1, 7], [3, -49], [-1, "not bytes"]))).toMatch(/no public key bytes/);
    expect(why(cose([1, 3], [3, -257]))).toBe("unsupported-algorithm: COSE key type 3 is not AKP (7) or EC2 (2)");
    expect(why(isoCBOR.encode([1, 7] as never))).toBe("bad-cose-key: a COSE key is a CBOR map");
  });

  it("an EC2 key is ES256 on P-256 only, with 32-byte coordinates and no private key", () => {
    const x = new Uint8Array(32).fill(1), y = new Uint8Array(32).fill(2);
    expect(parseCosePublicKey(cose([1, 2], [3, -7], [-1, 1], [-2, x], [-3, y]))).toMatchObject({ kty: "EC2", alg: -7, crv: 1 });
    expect(why(cose([1, 2], [3, -35], [-1, 2], [-2, x], [-3, y]))).toMatch(/^unsupported-algorithm: an EC2 key's algorithm -35 is not ES256/);
    expect(why(cose([1, 2], [3, -7], [-1, 2], [-2, x], [-3, y]))).toMatch(/curve 2 is not P-256/);
    expect(why(cose([1, 2], [3, -7], [-1, 1], [-2, x], [-3, y], [-4, x]))).toMatch(/carries a private key \(EC2 d/);
    expect(why(cose([1, 2], [3, -7], [-1, 1], [-2, x], [-3, new Uint8Array(31)]))).toMatch(/not 32 bytes each/);
  });
});

describe("SPKI and fingerprints (RFC 9881, RFC 5480)", () => {
  it("RFC 9881's ML-DSA-65 example (seed 00..1f): SPKI DER head and SHA-256", async () => {
    const { publicKey } = ml_dsa65.keygen(Uint8Array.from({ length: 32 }, (_, i) => i));
    const k = parseCosePublicKey(cose([1, 7], [3, -49], [-1, publicKey]));
    const der = spki(k);
    expect(der.length).toBe(1974);
    expect(Buffer.from(der).subarray(0, 22).toString("base64")).toBe("MIIHsjALBglghkgBZQMEAxIDggehAA==");
    expect(await spkiFingerprint(k)).toBe("b8b62131bfbe84433efb2273d7f5b87f7a22854a2cfd366fc2aead86d837c52d");
    expect(createHash("sha256").update(der).digest("hex")).toBe("b8b62131bfbe84433efb2273d7f5b87f7a22854a2cfd366fc2aead86d837c52d");
  });

  it("the DER heads of ML-DSA-44 and -87 are RFC 9881's (OID .17 and .19, no parameters)", () => {
    const head = (alg: -48 | -50) => Buffer.from(spki(parseCosePublicKey(cose([1, 7], [3, alg], [-1, new Uint8Array(ML_DSA[alg].publicKey)])))).subarray(0, 22).toString("hex");
    expect(head(-48)).toBe("30820532300b06096086480165030403110382052100");
    expect(head(-50)).toBe("30820a32300b060960864801650304031303820a2100");
  });

  it("an ES256 key's SPKI is byte for byte what node:crypto exports for it", () => {
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = publicKey.export({ format: "jwk" });
    const k = parseCosePublicKey(cose([1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]));
    expect(Buffer.from(spki(k)).equals(publicKey.export({ type: "spki", format: "der" }))).toBe(true);
  });
});

describe("the CBOR decoder refuses what it cannot read exactly", () => {
  const code = (b: number[]) => {
    try {
      decodeOne(Uint8Array.from(b));
      return "accepted";
    } catch (e) {
      return (e as PqWebAuthnError).code + ": " + (e as Error).message;
    }
  };
  it("indefinite lengths, floats, duplicate keys, truncation, trailing bytes, deep nesting, bad UTF-8", () => {
    expect(code([0x5f, 0xff])).toMatch(/indefinite-length/);
    expect(code([0xf9, 0x3c, 0x00])).toMatch(/floats/);
    expect(code([0xa2, 0x01, 0x01, 0x01, 0x02])).toMatch(/the key 1 twice/);
    expect(code([0x44, 0x01, 0x02])).toMatch(/past the end/);
    expect(code([0x01, 0x02])).toMatch(/1 byte\(s\) after the CBOR item/);
    expect(code(Array(20).fill(0x81).concat([0x01]))).toMatch(/nested too deeply/);
    expect(code([0x62, 0xff, 0xfe])).toMatch(/not UTF-8/);
    expect(code([0x9b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])).toMatch(/larger than this decoder reads/);
    expect(code([0x9a, 0xff, 0xff, 0xff, 0xff])).toMatch(/past the end/);
  });
  it("reads what WebAuthn uses: maps, negative and large integers, byte and text strings, tags, simple values", () => {
    const m = decodeOne(isoCBOR.encode(new Map<unknown, unknown>([[1, 7], [-50, "x"], ["fmt", new Uint8Array([1, 2])], [2, [true, false, null]], [3, 4294967296]]) as never)) as Map<unknown, unknown>;
    expect([...m.entries()]).toEqual([[1, 7], [-50, "x"], ["fmt", new Uint8Array([1, 2])], [2, [true, false, null]], [3, 4294967296]]);
    expect(decodeOne(Uint8Array.from([0xc2, 0x41, 0x05]))).toEqual(new Uint8Array([5]));
    expect(decodeFirst(Uint8Array.from([0x01, 0x02])).end).toBe(1);
  });
});
