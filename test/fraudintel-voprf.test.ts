// RFC 9497 VOPRF(ristretto255, SHA-512) as src/fraudintel/voprf.ts implements it, held byte for byte to the RFC's
// appendix A.1.2 test vectors (https://www.rfc-editor.org/rfc/rfc9497.txt): the derived key, the blinded and evaluated
// elements, the batched DLEQ proof with the vectors' fixed nonce, and the outputs. Then the refusals: a proof under
// another key, a changed answer, the identity element, a non-canonical encoding and a scalar at or above the order.
// Breaks if the context string, a domain separation tag, a transcript's layout or a validation check changes.
import { describe, expect, it } from "vitest";
import {
  blind, blindEvaluate, CONTEXT, deriveKeyPair, deserializeElement, deserializeScalar, evaluate, finalize, ORDER, serializeScalar, verifyProof, VoprfError,
} from "../src/fraudintel/voprf.js";

const hex = (s: string) => new Uint8Array(Buffer.from(s.replace(/\s+/g, ""), "hex"));
const toHex = (b: Uint8Array) => Buffer.from(b).toString("hex");

// Appendix A.1.2 (VOPRF mode), copied from the RFC's text.
const SEED = hex("a3".repeat(32));
const KEY_INFO = hex("74657374206b6579");
const SK = "e6f73f344b79b379f1a0dd37e07ff62e38d9f71345ce62ae3a9bc60b04ccd909";
const PK = "c803e2cc6b05fc15064549b5920659ca4a77b2cca6f04f6b357009335476ad4e";
const BLIND1 = "64d37aed22a27f5191de1c1d69fadb899d8862b58eb4220029e036ec4c1f6706";
const VECTORS = [
  {
    input: "00", blind: BLIND1,
    blinded: "863f330cc1a1259ed5a5998a23acfd37fb4351a793a5b3c090b642ddc439b945",
    evaluated: "aa8fa048764d5623868679402ff6108d2521884fa138cd7f9c7669a9a014267e",
    proof: "ddef93772692e535d1a53903db24367355cc2cc78de93b3be5a8ffcc6985dd066d4346421d17bf5117a2a1ff0fcb2a759f58a539dfbe857a40bce4cf49ec600d",
    nonce: "222a5e897cf59db8145db8d16e597e8facb80ae7d4e26d9881aa6f61d645fc0e",
    output: "b58cfbe118e0cb94d79b5fd6a6dafb98764dff49c14e1770b566e42402da1a7da4d8527693914139caee5bd03903af43a491351d23b430948dd50cde10d32b3c",
  },
  {
    input: "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", blind: BLIND1,
    blinded: "cc0b2a350101881d8a4cba4c80241d74fb7dcbfde4a61fde2f91443c2bf9ef0c",
    evaluated: "60a59a57208d48aca71e9e850d22674b611f752bed48b36f7a91b372bd7ad468",
    proof: "401a0da6264f8cf45bb2f5264bc31e109155600babb3cd4e5af7d181a2c9dc0a67154fabf031fd936051dec80b0b6ae29c9503493dde7393b722eafdf5a50b02",
    nonce: "222a5e897cf59db8145db8d16e597e8facb80ae7d4e26d9881aa6f61d645fc0e",
    output: "8a9a2f3c7f085b65933594309041fc1898d42d0858e59f90814ae90571a6df60356f4610bf816f27afdd84f47719e480906d27ecd994985890e5f539e7ea74b6",
  },
];
const BATCH = {
  inputs: ["00", "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a"],
  blinds: [BLIND1, "222a5e897cf59db8145db8d16e597e8facb80ae7d4e26d9881aa6f61d645fc0e"],
  blinded: ["863f330cc1a1259ed5a5998a23acfd37fb4351a793a5b3c090b642ddc439b945", "90a0145ea9da29254c3a56be4fe185465ebb3bf2a1801f7124bbbadac751e654"],
  evaluated: ["aa8fa048764d5623868679402ff6108d2521884fa138cd7f9c7669a9a014267e", "cc5ac221950a49ceaa73c8db41b82c20372a4c8d63e5dded2db920b7eee36a2a"],
  proof: "cc203910175d786927eeb44ea847328047892ddf8590e723c37205cb74600b0a5ab5337c8eb4ceae0494c2cf89529dcf94572ed267473d567aeed6ab873dee08",
  nonce: "419c4f4f5052c53c45f3da494d2b67b220d02118e0857cdbcf037f9ea84bbe0c",
  outputs: [
    "b58cfbe118e0cb94d79b5fd6a6dafb98764dff49c14e1770b566e42402da1a7da4d8527693914139caee5bd03903af43a491351d23b430948dd50cde10d32b3c",
    "8a9a2f3c7f085b65933594309041fc1898d42d0858e59f90814ae90571a6df60356f4610bf816f27afdd84f47719e480906d27ecd994985890e5f539e7ea74b6",
  ],
};
const scalar = (h: string) => deserializeScalar(hex(h));

describe("RFC 9497 VOPRF(ristretto255, SHA-512): appendix A.1.2, byte for byte", () => {
  it("the context string and DeriveKeyPair give the vectors' key pair", () => {
    expect(Buffer.from(CONTEXT).toString("latin1")).toBe("OPRFV1-\x01-ristretto255-SHA512");
    const kp = deriveKeyPair(SEED, KEY_INFO);
    expect(toHex(serializeScalar(kp.skS))).toBe(SK);
    expect(toHex(kp.pkS)).toBe(PK);
  });

  it.each(VECTORS.map((v, i) => [i + 1, v] as const))("test vector %i, batch size 1", (_n, v) => {
    const sk = scalar(SK);
    const b = blind(hex(v.input), scalar(v.blind));
    expect(toHex(b.blindedElement)).toBe(v.blinded);
    const r = blindEvaluate(sk, [b.blindedElement], scalar(v.nonce));
    expect(toHex(r.evaluated[0]!)).toBe(v.evaluated);
    expect(toHex(r.proof)).toBe(v.proof);
    const [y] = finalize(hex(PK), [hex(v.input)], [b.blind], [b.blindedElement], r.evaluated, r.proof);
    expect(toHex(y!)).toBe(v.output);
    expect(toHex(evaluate(sk, hex(v.input)))).toBe(v.output);
  });

  it("test vector 3, batch size 2: one proof for both", () => {
    const sk = scalar(SK);
    const bs = BATCH.inputs.map((x, i) => blind(hex(x), scalar(BATCH.blinds[i]!)));
    expect(bs.map((b) => toHex(b.blindedElement))).toEqual(BATCH.blinded);
    const r = blindEvaluate(sk, bs.map((b) => b.blindedElement), scalar(BATCH.nonce));
    expect(r.evaluated.map(toHex)).toEqual(BATCH.evaluated);
    expect(toHex(r.proof)).toBe(BATCH.proof);
    const ys = finalize(hex(PK), BATCH.inputs.map(hex), bs.map((b) => b.blind), bs.map((b) => b.blindedElement), r.evaluated, r.proof);
    expect(ys.map(toHex)).toEqual(BATCH.outputs);
  });
});

describe("refusals", () => {
  const sk = scalar(SK);
  const v = VECTORS[0]!;
  const b = blind(hex(v.input), scalar(v.blind));
  const r = blindEvaluate(sk, [b.blindedElement], scalar(v.nonce));

  it("an answer under another key than the one published is refused (the evaluator cannot tag one client)", () => {
    const other = deriveKeyPair(hex("b4".repeat(32)), KEY_INFO);
    const r2 = blindEvaluate(other.skS, [b.blindedElement], scalar(v.nonce));
    expect(verifyProof(hex(PK), [b.blindedElement], r2.evaluated, r2.proof)).toBe(false);
    expect(() => finalize(hex(PK), [hex(v.input)], [b.blind], [b.blindedElement], r2.evaluated, r2.proof)).toThrow(/proof does not verify/);
  });

  it("a changed evaluated element, a changed proof, or a proof for other elements is refused", () => {
    const changed = new Uint8Array(r.proof); changed[5] = changed[5]! ^ 1;
    expect(verifyProof(hex(PK), [b.blindedElement], r.evaluated, changed)).toBe(false);
    const other = blindEvaluate(sk, [hex(VECTORS[1]!.blinded)], scalar(v.nonce));
    expect(verifyProof(hex(PK), [b.blindedElement], other.evaluated, r.proof)).toBe(false);
    expect(verifyProof(hex(PK), [b.blindedElement], [], r.proof)).toBe(false);
    expect(verifyProof(hex(PK), [b.blindedElement], r.evaluated, r.proof.subarray(0, 63))).toBe(false);
  });

  it("the identity, a non-canonical encoding and a scalar at or above the order are refused", () => {
    expect(() => deserializeElement(new Uint8Array(32))).toThrow(VoprfError);
    expect(() => deserializeElement(hex("ff".repeat(32)))).toThrow(/canonical/);
    expect(() => deserializeElement(new Uint8Array(31))).toThrow(/32 bytes/);
    expect(() => blindEvaluate(sk, [new Uint8Array(32)], 1n)).toThrow(/identity/);
    expect(() => deserializeScalar(serializeScalar(ORDER - 1n).map((x, i) => (i === 31 ? 0xff : x)))).toThrow(/order/);
    expect(() => blind(hex("00"), 0n)).toThrow(/non-zero/);
    expect(() => blind(new Uint8Array(0xffff), 1n)).toThrow(/2\^16/);
  });
});
