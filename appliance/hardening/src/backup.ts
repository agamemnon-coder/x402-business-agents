// Encrypted backups of the home folders and Purser OS's configuration (docs/security/purser-os-hardening.md, 9). restic
// (packaged in Fedora; https://restic.readthedocs.io/) does the encrypted, deduplicated snapshots; its repository key
// is a random password that never leaves this machine in the clear:
//   - on the laptop it is a systemd credential sealed to the TPM (systemd-creds encrypt --with-key=tpm2), which systemd
//     decrypts for purser-backup.service only (LoadCredentialEncrypted=), so a stolen backup stick alone opens nothing;
//   - beside the repository, a copy is sealed hybrid to the owner's recipient key with the repository's X-Wing tool
//     (ML-KEM-768 + X25519, src/crypto/pqenc/; the same envelope as `npm run ledger-backup -- seal --to`), whose secret
//     key the owner keeps offline: the one way to restore on a new machine, or after the TPM was cleared (duress, a
//     motherboard swap). Neither form ever appears on a command line, in the environment, or in a log.
import { randomBytes } from "node:crypto";
import { openWithRecipient, sealToRecipient, type RecipientPublic, type RecipientSecret } from "../../../src/crypto/pqenc/envelope.js";

export const BACKUP = {
  conf: "/etc/purser/backup.conf",
  recipient: "/etc/purser/backup-recipient.pub",
  credential: "/etc/credstore.encrypted/purser-backup.password",
  /** The stick, mounted by label (purser-backup-mount; never automounted otherwise). */
  target: "/run/purser-backup/target",
  repo: "/run/purser-backup/target/purser-os-restic",
  wrapped: "/run/purser-backup/target/purser-os-restic.key.pqenc",
} as const;
export const TENANT = "purser-os";
export const CONTENT_TYPE = "application/vnd.purser.restic-password";

/** What is backed up: the people's homes and Purser's own configuration; never a sealed key (it is TPM-bound anyway). */
export const INCLUDE = ["/home", "/etc/purser", "/var/lib/purser/settings", "/var/lib/purser/admin"] as const;
export const EXCLUDE = ["/home/*/.cache", "/etc/purser/duress", "/etc/purser/settings/operator-pin", "/var/lib/purser/vault", "**/*.sealed", "**/*.tpm2"] as const;

/** A new repository password: 32 random bytes, base64url (restic reads one line). */
export const newPassword = () => randomBytes(32).toString("base64url");

/** The password sealed to the owner's recipient key (the restore path); returns the envelope's bytes. */
export function wrapPassword(password: string, recipient: RecipientPublic, now = new Date()): Uint8Array {
  if (!/^[A-Za-z0-9_-]{43}$/.test(password)) throw new Error("not a Purser backup password");
  return sealToRecipient({ plaintext: new TextEncoder().encode(password), tenant: TENANT, purpose: "export", contentType: CONTENT_TYPE, now }, recipient);
}
export function unwrapPassword(envelope: Uint8Array, secret: RecipientSecret): string {
  const { plaintext, header } = openWithRecipient(envelope, secret, { tenant: TENANT, purpose: "export" });
  if (header.content_type !== CONTENT_TYPE) throw new Error("this envelope is not a backup password");
  const p = new TextDecoder().decode(plaintext);
  if (!/^[A-Za-z0-9_-]{43}$/.test(p)) throw new Error("not a Purser backup password");
  return p;
}

export interface Cmd { argv: string[]; env: Record<string, string> }
/**
 * The restic invocations. The password comes from a file systemd made for this unit only ($CREDENTIALS_DIRECTORY,
 * RESTIC_PASSWORD_FILE): never argv, never the environment's value.
 */
export function plan(op: "init" | "backup" | "check" | "snapshots" | "forget", credentialsDir: string): Cmd {
  const env = { RESTIC_REPOSITORY: BACKUP.repo, RESTIC_PASSWORD_FILE: `${credentialsDir}/purser-backup.password`, RESTIC_CACHE_DIR: "/var/cache/purser-backup" };
  const base = ["restic", "--quiet"];
  switch (op) {
    case "init": return { argv: [...base, "init"], env };
    case "backup": return { argv: [...base, "backup", "--one-file-system", "--exclude-caches", ...EXCLUDE.flatMap((e) => ["--exclude", e]), "--tag", "purser-os", ...INCLUDE], env };
    case "check": return { argv: [...base, "check", "--read-data-subset=5%"], env };
    case "snapshots": return { argv: [...base, "snapshots", "--json"], env };
    case "forget": return { argv: [...base, "forget", "--tag", "purser-os", "--keep-daily", "7", "--keep-weekly", "8", "--keep-monthly", "24", "--prune"], env };
  }
}
