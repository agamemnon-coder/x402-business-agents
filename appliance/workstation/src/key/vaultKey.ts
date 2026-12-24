// The key to the owner's passwords, kept shut by the security key and by the paper key.
//
// Two secrets are made once: `open` (32 bytes: the password vault's own key) and `deep` (the secret half of a recipient
// key, for the most secret entries). Each door wraps both: a security key's door with the 32 bytes that only that key
// gives for a salt after its PIN and a touch (hmac-secret), and the paper door with the 256-bit paper key. HKDF-SHA-256,
// AES-256-GCM, a fresh salt per door and the door's kind bound in. There is always a paper door: make() needs one.
//
// purser-desk gets `open` after a touch and keeps it in memory only. It never gets `deep`: each most secret entry is
// opened here, one at a time, after its own PIN and touch. What this does not stop: a program running as the owner while
// the vault is open can read the ordinary entries.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { z } from "zod";
import { openWithRecipient, sealToRecipient } from "../../../../src/crypto/pqenc/envelope.js";
import { generateRecipient, parsePublicKeyFile, parseSecretKeyFile, publicKeyFile, secretKeyFile } from "../../../../src/crypto/pqenc/keys.js";

const B = z.string().max(4096).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const Door = z.strictObject({ kind: z.enum(["key", "paper"]), cred: B.nullable(), salt: B, box: B });
export const VaultDoors = z.strictObject({ v: z.literal(1), pub: z.string().max(20_000), doors: z.array(Door).min(1).max(9) }).refine((d) => d.doors.filter((x) => x.kind === "paper").length === 1 && d.doors.every((x) => (x.kind === "key") === (x.cred !== null)), "one paper door, and a credential for each key door");
export type VaultDoors = z.infer<typeof VaultDoors>;
export interface Secrets { open: Uint8Array; deep: string }

const kek = (secret: Uint8Array, salt: Buffer, kind: string) => Buffer.from(hkdfSync("sha256", secret, salt, `purser/key-vault/v1/${kind}`, 32));
function wrap(kind: "key" | "paper", cred: string | null, salt: Buffer, secret: Uint8Array, s: Secrets): z.infer<typeof Door> {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", kek(secret, salt, kind), iv); c.setAAD(Buffer.from(`purser/key-vault/v1/${kind}/${cred ?? ""}`));
  const body = Buffer.concat([c.update(JSON.stringify({ open: Buffer.from(s.open).toString("base64"), deep: s.deep }), "utf8"), c.final()]);
  return { kind, cred, salt: salt.toString("base64"), box: Buffer.concat([iv, c.getAuthTag(), body]).toString("base64") };
}
const Inner = z.strictObject({ open: B, deep: z.string().max(8192) });
/** What is behind a door, or null when the secret is not that door's. */
export function openDoor(d: z.infer<typeof Door>, secret: Uint8Array): Secrets | null {
  try {
    const b = Buffer.from(d.box, "base64"), c = createDecipheriv("aes-256-gcm", kek(secret, Buffer.from(d.salt, "base64"), d.kind), b.subarray(0, 12), { authTagLength: 16 });
    c.setAAD(Buffer.from(`purser/key-vault/v1/${d.kind}/${d.cred ?? ""}`)); c.setAuthTag(b.subarray(12, 28));
    const i = Inner.parse(JSON.parse(Buffer.concat([c.update(b.subarray(28)), c.final()]).toString("utf8"))), open = Buffer.from(i.open, "base64");
    return open.length === 32 ? { open: new Uint8Array(open), deep: i.deep } : null;
  } catch { return null; }
}
export const paperSecret = (paper: string) => new Uint8Array(Buffer.from(paper, "utf8"));
/** New secrets with their paper door. A key's door is added with addDoor(). */
export function make(paper: string): { doors: VaultDoors; secrets: Secrets } {
  const r = generateRecipient(), secrets = { open: new Uint8Array(randomBytes(32)), deep: secretKeyFile(r) };
  return { secrets, doors: { v: 1, pub: publicKeyFile(r), doors: [wrap("paper", null, randomBytes(32), paperSecret(paper), secrets)] } };
}
/** The paper door made anew for another paper key; the old paper then opens nothing here. The keys' doors stay. */
export function setPaper(d: VaultDoors, s: Secrets, paper: string): VaultDoors {
  return VaultDoors.parse({ ...d, doors: [wrap("paper", null, randomBytes(32), paperSecret(paper), s), ...d.doors.filter((x) => x.kind === "key")] });
}
export function addDoor(d: VaultDoors, s: Secrets, cred: string, salt: string, secret: Uint8Array): VaultDoors {
  return VaultDoors.parse({ ...d, doors: [...d.doors, wrap("key", cred, Buffer.from(salt, "base64"), secret, s)] });
}
export function parseDoors(text: string | null): VaultDoors | null { try { const r = VaultDoors.safeParse(JSON.parse(text ?? "")); return r.success ? r.data : null; } catch { return null; } }

const DEEP = { tenant: "purser-os.passwords.most-secret", purpose: "password-vault" } as const;
/** purser-desk seals a most secret text with the public half: it can close it, never open it. Its name is sealed in with
 *  it, so the key screen can not be made to ask for one name and give the text of another. */
export const sealDeep = (pub: string, title: string, text: string, now: Date) => Buffer.from(sealToRecipient({ ...DEEP, plaintext: new Uint8Array(Buffer.from(JSON.stringify({ title, text }), "utf8")), contentType: "text/plain", now }, parsePublicKeyFile(pub))).toString("base64");
const Deep = z.strictObject({ title: z.string(), text: z.string() });
/** Is the public half in this file the one of the secret behind its doors? A copy from elsewhere could carry another. */
export function ownPub(d: VaultDoors, s: Secrets): boolean { try { return openDeep(s, "check", sealDeep(d.pub, "check", "ok", new Date())) === "ok"; } catch { return false; } }
/** The text, or null when it was sealed under another name. */
export function openDeep(s: Secrets, title: string, sealed: string): string | null {
  const d = Deep.parse(JSON.parse(Buffer.from(openWithRecipient(new Uint8Array(Buffer.from(sealed, "base64")), parseSecretKeyFile(s.deep), DEEP).plaintext).toString("utf8")));
  return d.title === title ? d.text : null;
}
