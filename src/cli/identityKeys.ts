// The agents' signing keys on the owner's disk (src/policy/agentIdentity.ts): one file per agent principal, mode 0600, in
// the keys folder (KIT11_KEYS_DIR, outside the repository), next to the principal's bearer key file. A hybrid key
// (Ed25519 + ML-DSA, since 4 Dec) is an armored "PURSER AGENT KEY" in principal-<agent>.agent-key.pem; an agent made
// before keeps its Ed25519 PEM in principal-<agent>.ed25519.pem until its next rotation. The ledger keeps the public keys
// only; this file is the private key, handed to the agent that signs with it. Never printed.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { keyPath } from "../metal/agentCli.js";
import { isHybridKeyText, onIdentityKey, onIdentityKeyRead } from "../policy/agentIdentity.js";

const base = (principalId: string) => `principal-${principalId.replace(/[^a-z0-9-]/gi, "_")}`;
/** The Ed25519-only key file (agents made before 4 December). */
export const identityKeyFile = (principalId: string) => keyPath(`${base(principalId)}.ed25519.pem`);
/** The hybrid key file. */
export const hybridKeyFile = (principalId: string) => keyPath(`${base(principalId)}.agent-key.pem`);

export function writeIdentityKey(principalId: string, privatePem: string): string {
  const hybrid = isHybridKeyText(privatePem);
  const file = hybrid ? hybridKeyFile(principalId) : identityKeyFile(principalId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, privatePem, { mode: 0o600 });
  // Migrated: the Ed25519-only key is of no further use (the agent API refuses it as a downgrade), so it is not kept.
  if (hybrid && existsSync(identityKeyFile(principalId))) rmSync(identityKeyFile(principalId));
  return file;
}

/** The agent's private key as it reads it (its key id follows from it: identityKeyId); null when it has no file. */
export function readIdentityKey(principalId: string): string | null {
  for (const file of [hybridKeyFile(principalId), identityKeyFile(principalId)]) if (existsSync(file)) return readFileSync(file, "utf8");
  return null;
}

/** Every key this process makes (a principal's first, on its creation) goes to its file too; a rotation is signed by the file's key. */
export function keepIdentityKeysOnDisk(): void {
  onIdentityKey((id, _keyId, pem) => { writeIdentityKey(id, pem); });
  onIdentityKeyRead(readIdentityKey);
}
