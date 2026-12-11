// A signature on each note the Workstation writes (X-591-033): Ed25519 over the note's path and the SHA-256 of its text,
// under a key that never leaves the device (~/.config/purser/note-signing.pem, 0600, made on first use). The signature
// sits beside the vault in .purser-signatures/<path>.sig (a hidden folder: Obsidian and the vault walk skip it). A note
// whose text changed outside Purser no longer verifies; Ask Purser then reads it marked untrusted ("outside").
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const SIG_DIR = ".purser-signatures";
const DOMAIN = "purser.note/v1";

function key(keyFile: string): KeyObject {
  if (!existsSync(keyFile)) {
    const { privateKey } = generateKeyPairSync("ed25519");
    mkdirSync(dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  }
  return createPrivateKey(readFileSync(keyFile));
}

const message = (path: string, text: string): Buffer =>
  Buffer.concat([Buffer.from(DOMAIN), Buffer.from([0]), Buffer.from(path, "utf8"), Buffer.from([0]), createHash("sha256").update(text, "utf8").digest()]);
const sigPath = (vaultDir: string, path: string) => join(vaultDir, SIG_DIR, `${path}.sig`);

/** Signs a note as written (path and text) and stores the signature beside the vault. */
export function signNote(keyFile: string, vaultDir: string, path: string, text: string): void {
  const sig = sign(null, message(path, text), key(keyFile)).toString("base64url");
  const out = sigPath(vaultDir, path);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(`${out}.part`, sig, { mode: 0o600 });
  renameSync(`${out}.part`, out);
}

/** Whether a note's text is as Purser last wrote it: valid, invalid (changed since, or moved), or unsigned. */
export function noteSignature(keyFile: string, vaultDir: string, path: string, text: string): "valid" | "invalid" | "unsigned" {
  const at = sigPath(vaultDir, path);
  if (!existsSync(at) || !existsSync(keyFile)) return "unsigned";
  try {
    const pub = createPublicKey(createPrivateKey(readFileSync(keyFile)));
    return verify(null, message(path, text), pub, Buffer.from(readFileSync(at, "utf8").trim(), "base64url")) ? "valid" : "invalid";
  } catch { return "invalid"; }
}
