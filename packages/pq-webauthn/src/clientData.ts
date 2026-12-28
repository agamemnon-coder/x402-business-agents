// clientDataJSON (WebAuthn Level 3, section 5.8.1): the browser's statement of the ceremony's type, the challenge
// and the origin. It is untrusted input: parsed as JSON, then each field checked against what the relying party
// expects; nothing in it is used for anything else.

import { bytes, toBase64url, type BytesLike } from "./bytes.js";
import { PqWebAuthnError } from "./errors.js";

export interface ClientData { type: string; challenge: string; origin: string; crossOrigin: boolean }

export interface ClientDataExpectation {
  type: "webauthn.get" | "webauthn.create";
  /** The challenge the relying party issued: bytes, or the base64url string it sent. */
  challenge: BytesLike;
  /** The origin(s) allowed, e.g. "https://example.com". */
  origin: string | readonly string[];
  /** Accept a ceremony run in a cross-origin iframe (default false). */
  allowCrossOrigin?: boolean;
}

export function parseClientData(raw: Uint8Array): ClientData {
  let v: unknown;
  try {
    v = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(raw));
  } catch {
    throw new PqWebAuthnError("bad-client-data", "clientDataJSON is not UTF-8 JSON");
  }
  if (typeof v !== "object" || v === null) throw new PqWebAuthnError("bad-client-data", "clientDataJSON is not an object");
  const o = v as Record<string, unknown>;
  if (typeof o.type !== "string" || typeof o.challenge !== "string" || typeof o.origin !== "string") {
    throw new PqWebAuthnError("bad-client-data", "clientDataJSON lacks a type, challenge or origin string");
  }
  if (o.crossOrigin !== undefined && typeof o.crossOrigin !== "boolean") throw new PqWebAuthnError("bad-client-data", "clientDataJSON's crossOrigin is not a boolean");
  return { type: o.type, challenge: o.challenge, origin: o.origin, crossOrigin: o.crossOrigin === true };
}

/** The challenge as WebAuthn puts it in clientDataJSON: base64url without padding. */
export const challengeString = (c: BytesLike): string => toBase64url(bytes(c, "the expected challenge"));

export function checkClientData(c: ClientData, e: ClientDataExpectation): void {
  if (c.type !== e.type) throw new PqWebAuthnError("type-mismatch", `clientDataJSON type is "${c.type}", not "${e.type}"`);
  if (c.challenge !== challengeString(e.challenge)) throw new PqWebAuthnError("challenge-mismatch", "clientDataJSON's challenge is not the one issued");
  const origins = typeof e.origin === "string" ? [e.origin] : e.origin;
  if (!origins.includes(c.origin)) throw new PqWebAuthnError("origin-mismatch", `origin ${JSON.stringify(c.origin)} is not ${origins.join(" or ")}`);
  if (c.crossOrigin && !e.allowCrossOrigin) throw new PqWebAuthnError("cross-origin", "the ceremony ran in a cross-origin frame");
}
