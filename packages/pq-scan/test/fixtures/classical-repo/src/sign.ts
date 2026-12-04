// A toy service that signs receipts with classical cryptography only (a pq-scan fixture: scanned, never run).
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";

export function receiptKeys() {
  return generateKeyPairSync("rsa", { modulusLength: 2048 });
}

export function signReceipt(privateKey: Parameters<typeof sign>[2], body: string): Buffer {
  const digest = createHash("sha256").update(body).digest();
  return sign("sha256", digest, privateKey);
}

export async function verifyBrowserToken(jwk: JsonWebKey, data: Uint8Array, sig: Uint8Array): Promise<boolean> {
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, data);
}

export const verifyReceipt = verify;
