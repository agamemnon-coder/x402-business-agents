// The ID token a sign-in provider's callback leads to (cloud/src/oidc.ts verifyIdToken). The input is the token's text.
// The provider's key list holds one key nobody signs with here, so no input may be accepted. Findings: a token that
// signs someone in, or anything thrown but OidcRefused.
import { generateKeyPairSync } from "node:crypto";
import { OidcRefused, verifyIdToken } from "../../cloud/src/oidc.js";
import { Finding } from "./util.js";

const jwk = { ...generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" };
const keys = (() => Promise.resolve(new Response(JSON.stringify({ keys: [jwk] })))) as typeof fetch;
const NOW = new Date("2026-11-08T12:00:00Z");

export async function fuzz(data: Buffer): Promise<void> {
  try {
    await verifyIdToken(keys, "google", { clientId: "google-client-id", clientSecret: "x" }, data.toString("utf8"), "n", NOW);
  } catch (e) {
    if (e instanceof OidcRefused) return;
    throw new Finding("the ID token check threw something other than its own refusal", e);
  }
  throw new Finding("an ID token nobody signed was accepted");
}
