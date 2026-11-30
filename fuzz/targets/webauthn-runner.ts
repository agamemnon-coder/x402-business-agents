// The runner's passkey checks (src/passkey/webauthn.ts, src/passkey/ledger.ts), which read what a phone sends through
// the relay: a registration's attestationObject (CBOR) and clientDataJSON, an assertion's authenticatorData,
// clientDataJSON and signature, and the COSE public key (CBOR) a registration carries.
// Findings: verifyEnrolmentResponse or verifyApprovalSignature throwing (both promise a verdict); an approval accepted
// (no input here is signed by the pinned key); an enrolment accepted whose clientDataJSON or RP id hash does not match
// the window (checked here independently); spkiSha256OfCose throwing something that is not an Error (its caller,
// processRegistration, turns an Error into a refusal).
import { createHash, generateKeyPairSync } from "node:crypto";
import { spkiSha256OfCose, type EnrolmentWindow, type PasskeyRow } from "../../src/passkey/ledger.js";
import { verifyApprovalSignature, verifyEnrolmentResponse } from "../../src/passkey/webauthn.js";
import { fields, Finding } from "./util.js";

const RP = "kit11.max-31b.workers.dev";
const ORIGIN = `https://${RP}`;
const WINDOW: EnrolmentWindow = {
  window_id: "W-fuzz", challenge: "Y2hhbGxlbmdlLWZvci1mdXp6aW5nLTMyLWJ5dGVzISE", user_id: "dXNlcg", code_sha256: "0".repeat(64),
  rp_id: RP, origin: ORIGIN, opened_at: "2026-11-30T00:00:00Z", expires_at: "2099-01-01T00:00:00Z", status: "OPEN",
};
// A real ES256 key as COSE (kty 2, alg -7, crv 1, x, y), so the approval path reaches the signature check.
const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
const cose = Buffer.concat([
  Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), Buffer.from(jwk.x!, "base64url"),
  Buffer.from([0x22, 0x58, 0x20]), Buffer.from(jwk.y!, "base64url"),
]);
const PK: PasskeyRow = {
  credential_id: "Y3JlZA", public_key: cose.toString("base64url"), counter: 0, transports: null, rp_id: RP, origin: ORIGIN,
  label: "fuzz", aaguid: null, registration_json: "{}", enrolled_at: "2026-11-30T00:00:00Z", status: "ACTIVE",
};
const TERMS = "a".repeat(64);

export async function fuzz(data: Buffer): Promise<void> {
  const [which, a, b, c] = fields(data, 4);
  const b64 = (x: Buffer | undefined) => (x ?? Buffer.alloc(0)).toString("base64url");
  // FUZZ_MODE=0, 1 or 2 fuzzes one path only (to look into one of them); by default the input's first byte picks.
  const mode = /^[012]$/.test(process.env.FUZZ_MODE ?? "") ? Number(process.env.FUZZ_MODE) : (which?.[0] ?? 0) % 3;

  if (mode === 0) {
    const response = { id: "Y3JlZA", rawId: "Y3JlZA", type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64(a), attestationObject: b64(b), transports: [] } };
    let v: Awaited<ReturnType<typeof verifyEnrolmentResponse>>;
    try {
      v = await verifyEnrolmentResponse(response as never, WINDOW);
    } catch (e) {
      throw new Finding("verifyEnrolmentResponse threw", e);
    }
    if (!v.ok) return;
    // Accepted: it must be a registration for this window, checked here without the library.
    const cd = JSON.parse((a ?? Buffer.alloc(0)).toString("utf8")) as { type?: unknown; challenge?: unknown; origin?: unknown };
    if (cd.type !== "webauthn.create" || cd.challenge !== WINDOW.challenge || cd.origin !== ORIGIN) throw new Finding(`an enrolment was accepted with clientDataJSON ${JSON.stringify(cd).slice(0, 200)}`);
    try {
      spkiSha256OfCose(v.publicKey);
    } catch (e) {
      if (!(e instanceof Error)) throw new Finding("spkiSha256OfCose threw a non-Error on an accepted key", e);
    }
    const rpHash = createHash("sha256").update(RP).digest();
    if (!(b ?? Buffer.alloc(0)).includes(rpHash)) throw new Finding("an enrolment was accepted without this RP id's hash in its authenticator data");
  } else if (mode === 1) {
    const response = { id: "Y3JlZA", rawId: "Y3JlZA", type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64(a), authenticatorData: b64(b), signature: b64(c) } };
    let v: Awaited<ReturnType<typeof verifyApprovalSignature>>;
    try {
      v = await verifyApprovalSignature(response as never, TERMS, PK);
    } catch (e) {
      throw new Finding("verifyApprovalSignature threw", e);
    }
    if (v.ok) throw new Finding("verifyApprovalSignature accepted an assertion the pinned key never signed");
  } else {
    try {
      const h = spkiSha256OfCose(b64(a));
      if (!/^[0-9a-f]{64}$/.test(h)) throw new Finding(`spkiSha256OfCose returned ${h}`);
    } catch (e) {
      if (e instanceof Finding) throw e;
      if (!(e instanceof Error)) throw new Finding("spkiSha256OfCose threw a non-Error", e);
    }
  }
}
