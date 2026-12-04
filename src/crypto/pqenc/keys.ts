// Recipient keys of Purser's post-quantum encryption (docs/security/pq-encryption.md, "Keys"), and the owner's local
// key for ledger backups. Two JSON files per recipient, made by `npm run export-sealed -- keygen`:
//   recipient.pub  {format, suite, kems, kid, public_key}: give it to whoever seals to you (an auditor's, the owner's)
//   recipient.key  the same and secret_key (X-Wing's is its 32-byte seed): mode 0600, never inside a git working tree
// A key file is untrusted input when read: parsed with zod, its key id recomputed from its key, its lengths checked.

import { z } from "zod";
import { secureRandomBytes } from "../random.js";
import { recipientKid, syncKemOf, type RecipientPublic, type RecipientSecret } from "./envelope.js";
import { PqEncError, resolveSuite, SUITE_X_WING, type SuiteOptions } from "./suites.js";

export const PUBLIC_KEY_FORMAT = "purser.pqenc.recipient/v1";
export const SECRET_KEY_FORMAT = "purser.pqenc.secret-key/v1";

// The largest key is X-Wing + Classic McEliece mceliece6688128f: 1,046,208 bytes, 1,394,944 base64url characters. The
// bound stops a key file from being read as anything larger; each key's exact length is checked against its suite.
const b64u = z.string().regex(/^[A-Za-z0-9_-]+$/).max(1_500_000);
const PublicFile = z.strictObject({
  format: z.literal(PUBLIC_KEY_FORMAT),
  suite: z.string().min(1).max(200),
  kems: z.array(z.string().min(1).max(64)).min(1).max(4),
  kid: z.string().regex(/^[0-9a-f]{64}$/),
  public_key: b64u,
  note: z.string().max(500).optional(),
});
const SecretFile = PublicFile.extend({ format: z.literal(SECRET_KEY_FORMAT), secret_key: b64u });

const toB64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

function kemSuite(suiteId: string, o: SuiteOptions) {
  const suite = resolveSuite(suiteId, o);
  if (suite.kind !== "kem") throw new PqEncError("bad_key", `${suiteId} takes a local key, not a recipient key pair`);
  return suite;
}

/** A new recipient key pair under a public-key suite (X-Wing by default), from the OS CSPRNG. */
export function generateRecipient(suiteId = SUITE_X_WING, o: SuiteOptions = {}): RecipientSecret {
  const suite = kemSuite(suiteId, o);
  const kem = syncKemOf(suite, "generateRecipientAsync");
  const { publicKey, secretKey } = kem.keygen(secureRandomBytes(kem.seedBytes));
  return { suite: suite.id, kems: [...suite.kems], kid: recipientKid(suite.kems, publicKey), publicKey, secretKey };
}

/** generateRecipient for every suite, including one whose KEM is asynchronous (the pre-standard HQC v5.1). */
export async function generateRecipientAsync(suiteId = SUITE_X_WING, o: SuiteOptions = {}): Promise<RecipientSecret> {
  const suite = kemSuite(suiteId, o);
  const { publicKey, secretKey } = await suite.kem.keygen(secureRandomBytes(suite.kem.seedBytes));
  return { suite: suite.id, kems: [...suite.kems], kid: recipientKid(suite.kems, publicKey), publicKey, secretKey };
}

export function publicKeyFile(r: RecipientPublic): string {
  return `${JSON.stringify({ format: PUBLIC_KEY_FORMAT, suite: r.suite, kems: r.kems, kid: r.kid, public_key: toB64u(r.publicKey), note: "A Purser post-quantum encryption key: seal to it with npm run export-sealed -- --to <this file>. Public: share it." }, null, 1)}\n`;
}

export function secretKeyFile(r: RecipientSecret): string {
  return `${JSON.stringify({ format: SECRET_KEY_FORMAT, suite: r.suite, kems: r.kems, kid: r.kid, public_key: toB64u(r.publicKey), secret_key: toB64u(r.secretKey), note: "SECRET. Opens what was sealed to this key. Keep it offline, mode 0600, never in a repository." }, null, 1)}\n`;
}

function check(r: RecipientPublic, o: SuiteOptions): void {
  const suite = resolveSuite(r.suite, o);
  if (suite.kind !== "kem" || r.kems.join("+") !== suite.kems.join("+")) throw new PqEncError("bad_key", `the key is for ${r.kems.join("+")}, not for ${r.suite}`);
  if (r.publicKey.length !== suite.kem.publicKeyBytes) throw new PqEncError("bad_key", `the public key is ${r.publicKey.length} bytes, not ${suite.kem.publicKeyBytes}`);
  if (recipientKid(r.kems, r.publicKey) !== r.kid) throw new PqEncError("bad_key", "the key id does not match the public key");
}

/** A recipient .pub file's text (untrusted) as a checked public key, or a refusal. */
export function parsePublicKeyFile(text: string, o: SuiteOptions = {}): RecipientPublic {
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new PqEncError("bad_key", "the recipient file is not JSON"); }
  const r = PublicFile.safeParse(json);
  if (!r.success) throw new PqEncError("bad_key", `not a Purser recipient public key (${PUBLIC_KEY_FORMAT}): ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}`);
  const out: RecipientPublic = { suite: r.data.suite, kems: r.data.kems, kid: r.data.kid, publicKey: fromB64u(r.data.public_key) };
  check(out, o);
  return out;
}

/** A recipient .key file's text (untrusted) as a checked secret key whose public key it derives again, or a refusal. */
export function parseSecretKeyFile(text: string, o: SuiteOptions = {}): RecipientSecret {
  const { out, suite } = readSecretKeyFile(text, o);
  if (suite.kind === "kem" && suite.kem.secretKeyBytes === suite.kem.seedBytes) {
    sameKey(syncKemOf(suite, "parseSecretKeyFileAsync").keygen(out.secretKey).publicKey, out.publicKey);
  }
  return out;
}

/** parseSecretKeyFile for every suite, including one whose KEM is asynchronous (the pre-standard HQC v5.1). */
export async function parseSecretKeyFileAsync(text: string, o: SuiteOptions = {}): Promise<RecipientSecret> {
  const { out, suite } = readSecretKeyFile(text, o);
  if (suite.kind === "kem" && suite.kem.secretKeyBytes === suite.kem.seedBytes) sameKey((await suite.kem.keygen(out.secretKey)).publicKey, out.publicKey);
  return out;
}

// Where the secret key is the key-generation seed (X-Wing, HQC, both together), its public key must come out of it again.
function sameKey(again: Uint8Array, stated: Uint8Array): void {
  if (Buffer.compare(Buffer.from(again), Buffer.from(stated)) !== 0) throw new PqEncError("bad_key", "the secret key does not give this public key");
}

function readSecretKeyFile(text: string, o: SuiteOptions) {
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new PqEncError("bad_key", "the key file is not JSON"); }
  const r = SecretFile.safeParse(json);
  if (!r.success) throw new PqEncError("bad_key", `not a Purser recipient secret key (${SECRET_KEY_FORMAT}): ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}`);
  const out: RecipientSecret = { suite: r.data.suite, kems: r.data.kems, kid: r.data.kid, publicKey: fromB64u(r.data.public_key), secretKey: fromB64u(r.data.secret_key) };
  check(out, o);
  const suite = resolveSuite(out.suite, o);
  if (suite.kind === "kem" && out.secretKey.length !== suite.kem.secretKeyBytes) throw new PqEncError("bad_key", `the secret key is ${out.secretKey.length} bytes, not ${suite.kem.secretKeyBytes}`);
  return { out, suite };
}

const LOCAL_KEY = /^(?:[0-9a-f]{64}|[A-Za-z0-9_-]{43})$/;

/**
 * The owner's local 256-bit key from its text: 64 hex characters or 43 base64url characters (what
 * `npm run ledger-backup -- keygen` writes, or `systemd-creds decrypt` gives back from a TPM-sealed credential).
 */
export function parseLocalKey(text: string): Uint8Array {
  const t = text.trim();
  if (!LOCAL_KEY.test(t)) throw new PqEncError("bad_key", "a local key is 32 bytes: 64 hex characters or 43 base64url characters");
  const key = /^[0-9a-f]{64}$/.test(t) ? new Uint8Array(Buffer.from(t, "hex")) : fromB64u(t);
  if (key.length !== 32) throw new PqEncError("bad_key", "a local key is 32 bytes");
  if (key.every((b) => b === key[0])) throw new PqEncError("bad_key", "the local key is one byte repeated: not a key");
  return key;
}
