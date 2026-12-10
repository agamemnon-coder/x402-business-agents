// The relay Worker's passkey sign-in check (worker/src/webauthn.ts): verifyAssertion parses the attacker's
// authenticatorData, clientDataJSON (JSON) and DER signature, all base64url from the request body, and derToRaw parses
// the DER. Findings: verifyAssertion throwing (it promises never to), accepting anything (no input here is signed by
// the key it checks against), or derToRaw failing other than with its own refusals or returning other than 64 bytes.
import { generateKeyPairSync } from "node:crypto";
import { derToRaw, verifyAssertion } from "../../worker/src/webauthn.js";
import { fields, Finding, refusesOnly } from "./util.js";

const jwk = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
const KEY = { x: jwk.x!, y: jwk.y! };
const EXPECTED = { challenge: "Y2hhbGxlbmdl", origin: "https://kit11.max-31b.workers.dev", rpId: "kit11.max-31b.workers.dev", lastCounter: 0 };

export async function fuzz(data: Buffer): Promise<void> {
  const [authData, clientData, sig, mode] = fields(data, 4);
  // Half the time the fields go in as base64url (the decoder's happy path), else as the raw bytes read as text.
  const enc = (b: Buffer) => ((mode?.[0] ?? 0) & 1 ? b.toString("latin1") : b.toString("base64url"));
  let verdict: Awaited<ReturnType<typeof verifyAssertion>>;
  try {
    verdict = await verifyAssertion({ authenticatorData: enc(authData!), clientDataJSON: enc(clientData!), signature: enc(sig!) }, KEY, EXPECTED);
  } catch (e) {
    throw new Finding("verifyAssertion threw", e);
  }
  if (verdict.ok) throw new Finding(`verifyAssertion accepted an assertion no key signed (counter ${verdict.counter})`);
  const raw = await refusesOnly("derToRaw", [/^not canonical DER$/, /^bad DER$/, /^short DER$/, /^trailing bytes$/, /^integer too long$/], () => derToRaw(new Uint8Array(sig!)));
  if (raw !== undefined && raw.length !== 64) throw new Finding(`derToRaw returned ${raw.length} bytes`);
}
