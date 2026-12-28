// A passkey with the WebAuthn PRF extension (4 Dec), for the hybrid post-quantum approval tests: an ES256 passkey
// (src/redteam/authenticator.ts) that, when the page asks with prf.eval, gives the PRF output in its client extension
// results as the browser's toJSON() does (base64url). The PRF is what W3C WebAuthn Level 3 section 10.1.4 describes on
// top of CTAP2 hmac-secret: the browser hashes the page's input as SHA-256("WebAuthn PRF" ‖ 0x00 ‖ input), and the
// authenticator returns HMAC-SHA-256 of that under a 32-byte secret of this credential, the one for user-verified
// requests (only after user verification). A synced passkey's devices share the secret, so they give the same output.
// `prf: false` plays an authenticator without it (an older Windows Hello, a security key without hmac-secret).

import { createHash, createHmac, randomBytes } from "node:crypto";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { FakeAuthenticator, type Ceremony } from "../../src/redteam/authenticator.js";

export class PrfAuthenticator extends FakeAuthenticator {
  private readonly prfSecret: Buffer;
  readonly prf: boolean;

  constructor(o: { prf?: boolean; deviceBound?: boolean; aaguid?: string } = {}) {
    super("platform", { deviceBound: o.deviceBound, ...(o.aaguid ? { aaguid: o.aaguid } : {}) });
    this.prf = o.prf !== false;
    this.prfSecret = randomBytes(32);
  }

  /** The PRF output for the page's input `first`, as the browser hands it back (32 bytes); null without PRF or user verification. */
  prfOf(first: Uint8Array, userVerified = true): Buffer | null {
    if (!this.prf || !userVerified) return null;
    const salt = createHash("sha256").update(Buffer.concat([Buffer.from("WebAuthn PRF"), Buffer.of(0), Buffer.from(first)])).digest();
    return createHmac("sha256", this.prfSecret).update(salt).digest();
  }

  /** navigator.credentials.create() with prf requested: prf.enabled says whether the PRF is there (no output at creation here). */
  registerWithPrf(c: Ceremony): RegistrationResponseJSON {
    return { ...this.register(c), clientExtensionResults: { prf: { enabled: this.prf } } } as RegistrationResponseJSON;
  }

  /** navigator.credentials.get() with prf.eval.first = `first`: the assertion and, when there is one, the PRF output in its JSON. */
  assert(c: Ceremony, first?: Uint8Array): AuthenticationResponseJSON {
    const out = this.sign(c);
    const r = first ? this.prfOf(first, c.userVerified !== false) : null;
    return { ...out, clientExtensionResults: r ? { prf: { results: { first: r.toString("base64url") } } } : {} } as AuthenticationResponseJSON;
  }
}
