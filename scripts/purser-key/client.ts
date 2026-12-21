// The WebAuthn client side of a Purser Key ceremony, over any transport that carries the device's CTAP2-style messages
// (a command byte and CBOR; a status byte and CBOR back): the emulator's framed stdio (emulator.ts) or a real key's
// CTAPHID vendor command 0x50 over USB HID (hid.ts). It plays what sits outside the device in a real ceremony, the
// browser and the Purser PQ Authenticator extension, which write clientDataJSON; the person's finger is on the device.
// What comes back is the JSON a browser hands the page (RegistrationResponseJSON, AuthenticationResponseJSON), so
// Purser's server verifies it exactly as any passkey: the ES256 leg as a hardware passkey, the ML-DSA leg as a
// post-quantum leg (src/passkey/pqLeg.ts), no special path. Test money only.

import { createHash, createHmac } from "node:crypto";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";

export const CMD = { makeCredential: 0x01, getAssertion: 0x02, getInfo: 0x04, clientPin: 0x06 } as const;

/** The device's refusal statuses (purser-key-app/src/ctap.rs), by name. */
export const STATUS: Record<number, string> = {
  0x02: "invalid_parameter", 0x12: "invalid_cbor", 0x14: "missing_parameter", 0x26: "unsupported_algorithm", 0x27: "operation_denied", 0x2b: "unsupported_option",
  0x2e: "no_credentials", 0x2f: "user_action_timeout", 0x31: "pin_invalid", 0x32: "pin_blocked", 0x33: "pin_auth_invalid", 0x35: "pin_not_set", 0x36: "puat_required",
  0xf1: "challenge_mismatch", 0xf2: "cannot_show", 0xf3: "unsafe_text", 0xf4: "client_data", 0xf5: "too_fast", 0xf6: "blind_signing", 0xf7: "client_data_hash", 0xf8: "rp", 0xf9: "counter",
};

export class PurserKeyError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`the Purser Key refused: ${code} (0x${status.toString(16)})`);
    this.name = "PurserKeyError";
  }
}

export type CborMap = Map<number | string, unknown>;
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

export function field(m: CborMap, k: number | string): Uint8Array {
  const v = m.get(k);
  if (!(v instanceof Uint8Array)) throw new Error(`the Purser Key's answer has no bytes at ${String(k)}`);
  return v;
}

export abstract class PurserKeyClient {
  /** One raw exchange: the command byte and CBOR out, the status byte and CBOR back. */
  protected abstract exchange(request: Buffer): Promise<Buffer>;

  /** One CTAP command; the answer's CBOR map, or a PurserKeyError with the device's status. */
  async ctap(cmd: number, body?: Map<number, unknown>): Promise<CborMap> {
    const a = await this.exchange(Buffer.concat([Buffer.of(cmd), body ? Buffer.from(isoCBOR.encode(body as never)) : Buffer.alloc(0)]));
    if (a.length < 1) throw new Error("the Purser Key gave an empty answer");
    if (a[0] !== 0) throw new PurserKeyError(a[0]!, STATUS[a[0]!] ?? "error");
    return a.length > 1 ? isoCBOR.decodeFirst<CborMap>(new Uint8Array(a.subarray(1))) : new Map();
  }

  async getInfo(): Promise<CborMap> {
    return this.ctap(CMD.getInfo);
  }

  /** clientPIN getPinRetries: how many wrong PINs are left before the key blocks. Costs no try. */
  async pinRetries(): Promise<number> {
    const a = await this.ctap(CMD.clientPin, new Map<number, unknown>([[1, 2], [2, 1]]));
    const n = a.get(3);
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 255) throw new Error("the Purser Key's getPinRetries answer has no count");
    return n;
  }

  async setPin(pin: string): Promise<void> {
    await this.ctap(CMD.clientPin, new Map<number, unknown>([[1, 2], [2, 3], [5, Buffer.from(pin, "utf8")]]));
  }

  /** pinUvAuthParam over `cdh` with a fresh one-use PIN token (the firmware's plain PIN transport; see authenticator.rs). */
  async pinAuth(pin: string, cdh: Uint8Array): Promise<Uint8Array> {
    const a = await this.ctap(CMD.clientPin, new Map<number, unknown>([[1, 2], [2, 5], [6, sha256(pin)]]));
    return createHmac("sha256", field(a, 2)).update(cdh).digest();
  }

  /** navigator.credentials.create through the device: an approval credential (ES256 or ML-DSA) made inside it. */
  async makeCredential(o: { rpId: string; origin: string; challenge: string; alg: -7 | -49 | -50; pin: string; approval?: boolean; userId?: Uint8Array }): Promise<RegistrationResponseJSON> {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: o.origin, crossOrigin: false }));
    const cdh = sha256(clientDataJSON);
    const body = new Map<number, unknown>([
      [1, cdh], [2, new Map([["id", o.rpId]])], [3, new Map([["id", o.userId ?? Buffer.from("cfo")]])],
      [4, [new Map<string, unknown>([["alg", o.alg], ["type", "public-key"]])]],
      [6, new Map([["purser-approval", o.approval !== false]])], [8, await this.pinAuth(o.pin, cdh)], [9, 2],
    ]);
    const a = await this.ctap(CMD.makeCredential, body);
    const authData = field(a, 2);
    const idLen = Buffer.from(authData).readUInt16BE(53);
    const id = b64u(authData.subarray(55, 55 + idLen));
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]) as never);
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "cross-platform",
      response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ["usb"] } };
  }

  /**
   * The Purser approval: getAssertion with the ES256 credential and the `purser` extension. The device draws the terms
   * (or the binding of its two keys), recomputes the hash, refuses unless `challenge` is SHA-256("purser/approve/v1" ‖ it),
   * waits for the press and signs both legs. `terms`: the canonical terms bytes (src/lib/terms.ts canonicalTerms).
   */
  async approve(o: { rpId: string; origin: string; challenge: string; hwId: string; pqId: string; pin: string } & ({ terms: string } | { bind: true })): Promise<{ credential: AuthenticationResponseJSON; pq: AuthenticationResponseJSON }> {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: o.challenge, origin: o.origin, crossOrigin: false }));
    const cdh = sha256(clientDataJSON);
    const pqId = Buffer.from(o.pqId, "base64url");
    const ext = "terms" in o
      ? new Map<string, unknown>([["pq", pqId], ["terms", Buffer.from(o.terms, "utf8")], ["clientDataJSON", clientDataJSON]])
      : new Map<string, unknown>([["bind", pqId], ["clientDataJSON", clientDataJSON]]);
    const body = new Map<number, unknown>([
      [1, o.rpId], [2, cdh], [3, [new Map<string, unknown>([["id", Buffer.from(o.hwId, "base64url")], ["type", "public-key"]])]],
      [4, new Map([["purser", ext]])], [5, new Map([["up", true]])], [6, await this.pinAuth(o.pin, cdh)], [7, 2],
    ]);
    const a = await this.ctap(CMD.getAssertion, body);
    const pq = (a.get(8) as CborMap | undefined)?.get("purser") as CborMap | undefined;
    if (!pq) throw new Error("the Purser Key's answer has no post-quantum leg");
    const leg = (id: Uint8Array, authenticatorData: Uint8Array, signature: Uint8Array): AuthenticationResponseJSON => ({
      id: b64u(id), rawId: b64u(id), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "cross-platform",
      response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authenticatorData), signature: b64u(signature) },
    });
    return {
      credential: leg(field(a.get(1) as CborMap, "id"), field(a, 2), field(a, 3)),
      pq: leg(field(pq, "id"), field(pq, "authData"), field(pq, "signature")),
    };
  }
}
