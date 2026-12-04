// A toy session layer: ECDH key agreement and AES-256-GCM (a pq-scan fixture: scanned, never run).
import { createCipheriv, createECDH, randomBytes } from "node:crypto";

export function sessionKey(peerPublicKey: Buffer): Buffer {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return ecdh.computeSecret(peerPublicKey);
}

export function seal(key: Buffer, plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()]);
}
