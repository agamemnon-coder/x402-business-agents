// npx tsx scripts/app-enclave-fixture.ts: writes test/fixtures/app-enclave/leg-signature.json, the golden vector of
// what Purser's iOS app sends as its post-quantum leg's signature (docs/security/app-enclave.md, "Wire format";
// apps/ios/PurserApproveKit writes the same bytes). An ML-DSA-65 key made here from fresh randomness with
// @noble/post-quantum (standing in for CryptoKit's SecureEnclave.MLDSA65), used once and discarded: the file holds the
// public key and one signature, never a private key or seed. test/app-enclave-leg.test.ts verifies it with the
// execution guard's own check. Run again only to change the format; the vector then changes as a whole.

import { createHash, randomBytes } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { akpKeyOf, appLegId, appOrigin } from "../src/passkey/appEnclave.js";
import { challengeFor } from "../src/passkey/storedSignature.js";

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest();
const RP_ID = "purser.example";
const APP_ID = "ABCDE12345.com.purser.approve";
const termsSha256 = sha256(Buffer.from("purser app-enclave golden vector: these are not real terms")).toString("hex");

const { publicKey, secretKey } = ml_dsa65.keygen(new Uint8Array(randomBytes(32)));
const challenge = challengeFor(termsSha256);
const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: appOrigin(APP_ID), crossOrigin: false }), "utf8");
const uv = Buffer.from(isoCBOR.encode(new Map([["purser-uv", "secure-enclave"]]) as never));
const counter = Buffer.from([0, 0, 0, 1]);
const authenticatorData = Buffer.concat([sha256(Buffer.from(RP_ID)), Uint8Array.of(0x85), counter, uv]);
const signature = ml_dsa65.sign(Buffer.concat([authenticatorData, sha256(clientDataJSON)]), secretKey);
secretKey.fill(0);
const id = appLegId(publicKey);

const out = {
  what: "Purser app-enclave leg: one ML-DSA-65 signature over the approval challenge, in the WebAuthn-shaped wire format the server verifies (docs/security/app-enclave.md). Public key and signature only.",
  generated_by: "scripts/app-enclave-fixture.ts",
  rp_id: RP_ID,
  app_id: APP_ID,
  origin: appOrigin(APP_ID),
  terms_sha256: termsSha256,
  challenge,
  client_data_json_utf8: clientDataJSON.toString("utf8"),
  authenticator_data_hex: authenticatorData.toString("hex"),
  purser_uv_cbor_hex: uv.toString("hex"),
  public_key_raw: Buffer.from(publicKey).toString("base64url"),
  credential_id: id,
  cose_public_key: akpKeyOf(publicKey),
  assertion: {
    id, rawId: id, type: "public-key", authenticatorAttachment: "platform", clientExtensionResults: {},
    response: { clientDataJSON: clientDataJSON.toString("base64url"), authenticatorData: authenticatorData.toString("base64url"), signature: Buffer.from(signature).toString("base64url") },
  },
};
mkdirSync(new URL("../test/fixtures/app-enclave/", import.meta.url), { recursive: true });
writeFileSync(new URL("../test/fixtures/app-enclave/leg-signature.json", import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote test/fixtures/app-enclave/leg-signature.json (credential ${id})`);
