// A passkey's own secret for one sealed file (WebAuthn PRF extension): asked by a page on Purser's own web address, the
// only place a passkey answers. The challenge is random and nothing checks the signature: what opens the file is the
// PRF's 32 bytes, which depend on this file's id (./seal.ts prfInput) and never leave the page.
import { secureRandomBytes } from "../crypto/random.js";
import { b64u, SealedOutError, type Bytes } from "./bytes.js";
import { prfInput, type PasskeyAnswer } from "./seal.js";

/** `credentialId`: the passkey the file names, when opening; none when sealing, so the person chooses. */
export async function askPasskey(fileId: string, rpId: string, credentialId?: string): Promise<PasskeyAnswer> {
  const id = credentialId && Uint8Array.from(atob(credentialId.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const cred = await navigator.credentials.get({ publicKey: {
    challenge: secureRandomBytes(32) as Bytes, rpId, userVerification: "required", timeout: 60_000,
    ...(id ? { allowCredentials: [{ type: "public-key" as const, id }] } : {}),
    extensions: { prf: { eval: { first: await prfInput(fileId) } } },
  } }) as PublicKeyCredential | null;
  const first = cred?.getClientExtensionResults().prf?.results?.first;
  if (!cred || !first) throw new SealedOutError("bad_key", "this passkey, or this browser, cannot do this. The passphrase can.");
  const output = new Uint8Array(first instanceof ArrayBuffer ? first : first.buffer);
  if (output.byteLength !== 32) throw new SealedOutError("bad_key", "this passkey gave no usable answer. Use the passphrase.");
  return { credentialId: b64u(new Uint8Array(cred.rawId)), output };
}
