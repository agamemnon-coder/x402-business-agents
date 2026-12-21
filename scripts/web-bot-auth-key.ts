// A new Web Bot Auth signing key (worker/src/webBotAuth.ts), made on the owner's own machine and piped straight into the
// Worker secret, so it is never written to a file, a log or this repository:
//
//   npx tsx scripts/web-bot-auth-key.ts | (cd worker && npx wrangler secret put WEB_BOT_AUTH_KEY)
//
// stdout carries the private JWK only (for the pipe); stderr says the key's id (its JWK thumbprint), which the site's
// /.well-known/http-message-signatures-directory lists once the secret is set. To rotate: put the new key in
// WEB_BOT_AUTH_KEY_NEXT first (both are published), then move it to WEB_BOT_AUTH_KEY and delete the _NEXT secret.

import { generateKeyPairSync } from "node:crypto";
import { jwkThumbprint } from "../worker/src/webBotAuth.js";

const { privateKey } = generateKeyPairSync("ed25519");
const jwk = privateKey.export({ format: "jwk" }) as { kty: string; crv: string; d: string; x: string };
process.stderr.write(`Web Bot Auth key id (JWK thumbprint): ${await jwkThumbprint(jwk.x)}\n`);
process.stdout.write(JSON.stringify({ kty: jwk.kty, crv: jwk.crv, d: jwk.d, x: jwk.x }));
