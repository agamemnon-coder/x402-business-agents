// An ES256 passkey signature is accepted only in canonical DER (#488, the weekly AI-defense fuzz run of 6 Dec 2026):
// @simplewebauthn/server read a DER envelope leniently, so the same (r, s) under another tag class, another SEQUENCE
// length or a non-minimal INTEGER verified at approval time, while the execution guard's re-check (Node's verify)
// refused it. Nothing was forged, but one signature had several encodings. Every encoding but the canonical one is
// now refused at approval, in the runner (src/passkey/webauthn.ts) and in the Worker (worker/src/webauthn.ts).
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isCanonicalEcdsaDer } from "../src/crypto/derSignature.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { verifyApprovalSignature } from "../src/passkey/webauthn.js";
import type { PasskeyRow } from "../src/passkey/ledger.js";
import { derToRaw, verifyAssertion } from "../worker/src/webauthn.js";

const RP = "kit11.max-31b.workers.dev", ORIGIN = `https://${RP}`;
const KEY = generateKeyPairSync("ec", { namedCurve: "P-256" });
const JWK = KEY.publicKey.export({ format: "jwk" }) as { x: string; y: string };
const COSE = Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), Buffer.from(JWK.x, "base64url"), Buffer.from([0x22, 0x58, 0x20]), Buffer.from(JWK.y, "base64url")]);
const PK: PasskeyRow = {
  credential_id: "Y3JlZA", public_key: COSE.toString("base64url"), counter: 0, transports: null, rp_id: RP, origin: ORIGIN,
  label: "der", aaguid: null, registration_json: "{}", enrolled_at: "2026-12-10T00:00:00Z", status: "ACTIVE",
};
const TERMS = "1c003a00eaaaabb6a0a36abb7dab2600c01a0aa60aba7acba0ac0aa0001360aa";

function assertion(challenge: string) {
  const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: ORIGIN, crossOrigin: false }));
  const ctr = Buffer.alloc(4); ctr.writeUInt32BE(7);
  const authenticatorData = Buffer.concat([createHash("sha256").update(RP).digest(), Buffer.from([0x05]), ctr]);
  const signature = sign("sha256", Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]), KEY.privateKey);
  return { clientDataJSON, authenticatorData, signature };
}
const response = (a: ReturnType<typeof assertion>, signature: Buffer = a.signature) => ({
  id: PK.credential_id, rawId: PK.credential_id, type: "public-key", clientExtensionResults: {},
  response: { clientDataJSON: a.clientDataJSON.toString("base64url"), authenticatorData: a.authenticatorData.toString("base64url"), signature: signature.toString("base64url") },
});

/** r and s of a canonical DER signature, as the bytes its INTEGERs carry. */
function parts(der: Buffer): { r: Buffer; s: Buffer } {
  const rLen = der[3]!, r = der.subarray(4, 4 + rLen), sLen = der[5 + rLen]!, s = der.subarray(6 + rLen, 6 + rLen + sLen);
  return { r, s };
}
const int = (v: Buffer) => Buffer.concat([Buffer.from([0x02, v.length]), v]);
/** The same (r, s), encoded every way a lenient reader accepts and DER does not. */
function reencodings(der: Buffer): Record<string, Buffer> {
  const { r, s } = parts(der), body = Buffer.concat([int(r), int(s)]);
  const tag = Buffer.from(der); tag[0] = 0xb0;
  const shortLen = Buffer.from(der); shortLen[1] = der[1]! - 4;
  return {
    "another tag class (0x30 → 0xb0)": tag,
    "a SEQUENCE length that is not the body's": shortLen,
    "a long-form length": Buffer.concat([Buffer.from([0x30, 0x81, body.length]), body]),
    "an INTEGER with a needless leading zero": (() => { const b = Buffer.concat([int(Buffer.concat([Buffer.from([0]), r])), int(s)]); return Buffer.concat([Buffer.from([0x30, b.length]), b]); })(),
    "trailing bytes": Buffer.concat([der, Buffer.from([0x00])]),
  };
}

describe("an ES256 signature is accepted only in canonical DER (#488)", () => {
  it("the canonical signature verifies, in the runner and in the Worker", async () => {
    const a = assertion(challengeFor(TERMS));
    expect(isCanonicalEcdsaDer(a.signature)).toBe(true);
    expect(await verifyApprovalSignature(response(a) as never, TERMS, PK, 0)).toMatchObject({ ok: true });
    const w = await verifyAssertion({ authenticatorData: a.authenticatorData.toString("base64url"), clientDataJSON: a.clientDataJSON.toString("base64url"), signature: a.signature.toString("base64url") }, JWK, { challenge: challengeFor(TERMS), origin: ORIGIN, rpId: RP, lastCounter: 0 } as never);
    expect(w.ok).toBe(true);
  });

  it("every other encoding of the same (r, s) is refused at approval", async () => {
    const a = assertion(challengeFor(TERMS));
    for (const [how, sig] of Object.entries(reencodings(a.signature))) {
      expect(isCanonicalEcdsaDer(sig), how).toBe(false);
      const v = await verifyApprovalSignature(response(a, sig) as never, TERMS, PK, 0);
      expect(v.ok, how).toBe(false);
      if (!v.ok) expect(v.reason, how).toMatch(/canonical DER/);
    }
  });

  it("the Worker refuses every other encoding too", async () => {
    const a = assertion(challengeFor(TERMS));
    for (const [how, sig] of Object.entries(reencodings(a.signature))) {
      expect(() => derToRaw(new Uint8Array(sig)), how).toThrow();
      const w = await verifyAssertion({ authenticatorData: a.authenticatorData.toString("base64url"), clientDataJSON: a.clientDataJSON.toString("base64url"), signature: sig.toString("base64url") }, JWK, { challenge: challengeFor(TERMS), origin: ORIGIN, rpId: RP, lastCounter: 0 } as never);
      expect(w.ok, how).toBe(false);
    }
  });

  it("garbage and empty signatures are not canonical", () => {
    for (const b of [Buffer.alloc(0), Buffer.from([0x30]), Buffer.from([0x30, 0x00]), Buffer.from([0x30, 0x02, 0x02, 0x00]), Buffer.from([0x30, 0x06, 0x02, 0x01, 0x80, 0x02, 0x01, 0x01])]) {
      expect(isCanonicalEcdsaDer(b), b.toString("hex")).toBe(false);
    }
  });
});

describe("every shape a real ES256 signature takes is canonical and verifies (#488)", () => {
  // ECDSA's k is random, so sign until each shape has turned up: 72 bytes (r and s both carry a leading zero), 70 bytes
  // (neither does), and one whose r or s has fewer than 32 bytes of value (a first byte of zero, about 1 in 128).
  const a = assertion(challengeFor(TERMS));
  const signed = Buffer.concat([a.authenticatorData, createHash("sha256").update(a.clientDataJSON).digest()]);
  const shapes = new Map<string, Buffer>();
  for (let n = 0; n < 20_000 && shapes.size < 3; n++) {
    const sig = sign("sha256", signed, KEY.privateKey);
    const { r, s } = parts(sig);
    const value = (v: Buffer) => (v[0] === 0 ? v.length - 1 : v.length);
    if (sig.length === 72 && !shapes.has("72 bytes")) shapes.set("72 bytes", sig);
    if (sig.length === 70 && value(r) === 32 && value(s) === 32 && !shapes.has("70 bytes")) shapes.set("70 bytes", sig);
    if ((value(r) < 32 || value(s) < 32) && !shapes.has("a short r or s")) shapes.set("a short r or s", sig);
  }

  it("each shape turned up", () => {
    expect([...shapes.keys()].sort()).toEqual(["70 bytes", "72 bytes", "a short r or s"]);
  });

  it("each shape is canonical and verifies, in the runner and in the Worker", async () => {
    for (const [shape, sig] of shapes) {
      expect(isCanonicalEcdsaDer(sig), shape).toBe(true);
      expect(await verifyApprovalSignature(response(a, sig) as never, TERMS, PK, 0), shape).toMatchObject({ ok: true });
      expect(derToRaw(new Uint8Array(sig)).length, shape).toBe(64);
      const w = await verifyAssertion({ authenticatorData: a.authenticatorData.toString("base64url"), clientDataJSON: a.clientDataJSON.toString("base64url"), signature: sig.toString("base64url") }, JWK, { challenge: challengeFor(TERMS), origin: ORIGIN, rpId: RP, lastCounter: 0 });
      expect(w.ok, shape).toBe(true);
    }
  });
});

describe("a missing or malformed signature is refused, never thrown (#488)", () => {
  it("no signature, a number, an empty string", async () => {
    const a = assertion(challengeFor(TERMS));
    for (const signature of [undefined, 42, ""]) {
      const r = response(a);
      const bad = { ...r, response: { ...r.response, signature } };
      const v = await verifyApprovalSignature(bad as never, TERMS, PK, 0);
      expect(v.ok, String(signature)).toBe(false);
    }
  });

  it("an INTEGER tag as the last byte is refused by the bound, not by accident", () => {
    expect(isCanonicalEcdsaDer(Buffer.from([0x30, 0x06, 0x02, 0x03, 0x01, 0x02, 0x03, 0x02]))).toBe(false);
  });
});
