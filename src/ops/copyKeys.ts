// A key of its own for each company in the owner's sealed copy (25 Dec 2026; docs/ops/backup-and-restore.md, "Your own
// copy"). A company's engine is sealed to that company's key, and only that key's file, itself sealed to the owner's
// key, opens it. So when a company is erased, destroying one small file makes its engine unreadable in every copy ever
// taken, wherever those copies are, also for the owner (npm run copy:forget). The file stands in a folder apart from the
// copies: beside them it would be copied along, and destroying it would mean nothing.
//
// What this does not reach: the copy of the database (D1), which holds every company in one file and is sealed to the
// owner's key. Those files are named, so that the owner deletes the ones from before the company was deleted.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { z } from "zod";
import { hybridVerifies, keySha256, type PublicKeys } from "../crypto/pqChannelAuth.js";
import { archivePolicyFrom, openArchive, sealArchive } from "../crypto/pqenc/archive.js";
import { parseEnvelope, type RecipientPublic, type RecipientSecret } from "../crypto/pqenc/envelope.js";
import { generateRecipient, parsePublicKeyFile, parseSecretKeyFile, publicKeyFile, secretKeyFile } from "../crypto/pqenc/keys.js";
import { gitTreeOf } from "../cli/sealedFiles.js";
import { BackupRefused, type BackupSigner, engineCopyName } from "./offsiteBackup.js";

const DESTROYED_CONTEXT = "purser/copy-key-destroyed/v1";
const Destroyed = z.strictObject({
  format: z.literal("purser-copy-key-destroyed/v1"), company_sha256: z.string().regex(/^[0-9a-f]{64}$/), kid: z.string().regex(/^[0-9a-f]{64}$/), destroyed_at: z.string().datetime(),
  signature: z.strictObject({ signer: z.string().regex(/^[0-9a-f]{64}$/), ed25519: z.string().max(200), ml_dsa_65: z.string().max(8000) }),
});
export type Destroyed = z.infer<typeof Destroyed>;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const message = (d: Omit<Destroyed, "signature">) => new TextEncoder().encode(JSON.stringify([d.format, d.company_sha256, d.kid, d.destroyed_at]));
/** The files of one engine's key; the name says nothing of the company, like the name of its copy. */
const files = (dir: string, source: string) => { const n = join(dir, `company-${sha(source).slice(0, 32)}`); return { pub: `${n}.pub`, key: `${n}.key.pqenc`, gone: `${n}.destroyed.json` }; };
type Files = ReturnType<typeof files>;
const half = (file: string) => `${file}.new`;
/** Both halves of a new key, or neither: each is written whole under another name first. A run stopped between the two names is finished by settle(). */
function writeKey(f: Files, key: Uint8Array, pub: string): void {
  for (const [file, data] of [[f.key, key], [f.pub, pub]] as const) {
    const fd = openSync(half(file), "w", 0o600);
    try { writeFileSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
  }
  renameSync(half(f.key), f.key);
  renameSync(half(f.pub), f.pub);
}
/** The public half still under its first name, beside a secret half that stands: the run was stopped there. Nothing was sealed to it yet. */
const settle = (f: Files): void => { if (existsSync(f.key) && !existsSync(f.pub) && existsSync(half(f.pub))) renameSync(half(f.pub), f.pub); };
const ONE_HALF = "one of the two files of its key is missing: put it back from your other copy of the keys";
const BOUND = "ledger-backup", tenantOf = (source: string) => `copy-key:${source}`;

export interface CopyKeys {
  dir: string;
  /** The company's public key to seal to; made on first use. Refused once it was destroyed. */
  sealTo(source: string): RecipientPublic;
  /** Its secret key, opened with the owner's; the signed record when it was destroyed; null: no key here. */
  open(source: string, owner: RecipientSecret, signer: PublicKeys): { secret: RecipientSecret } | { destroyed: Destroyed } | null;
}

/** The folder of the companies' keys. Refused inside a repository, and inside the copies' folder or around it. */
export function copyKeys(folder: string, owner: RecipientPublic | null, copies: string): CopyKeys {
  const dir = resolve(folder), at = resolve(copies);
  const tree = gitTreeOf(dir);
  if (tree) throw new BackupRefused(`the companies' keys ${dir} are inside a git working tree (${tree})`);
  const inside = (a: string, b: string) => { const r = relative(a, b); return r === "" || (!r.startsWith("..") && r !== b); };
  if (inside(at, dir) || inside(dir, at)) throw new BackupRefused("the companies' keys and the copies are in one folder: keep them apart, or a copy of the one takes the other along");
  return {
    dir,
    sealTo(source) {
      const f = files(dir, source);
      if (existsSync(f.gone)) throw new BackupRefused("its key was destroyed when the company was erased: it is not copied again");
      settle(f);
      if (existsSync(f.pub) && existsSync(f.key)) {
        // Its secret half opens with one key of the owner's: with another one now, the copy would be one nobody can open.
        if (owner && parseEnvelope(new Uint8Array(readFileSync(f.key))).header.recipient.kid !== owner.kid) throw new BackupRefused("its own key is sealed to another key of yours than the one given with --to: give a new folder with --company-keys, and keep the old folder and the old key as long as you keep the older copies");
        return parsePublicKeyFile(readFileSync(f.pub, "utf8"));
      }
      if (existsSync(f.pub) || existsSync(f.key)) throw new BackupRefused(ONE_HALF);
      if (!owner) throw new BackupRefused("no key here for this company");
      const made = generateRecipient(owner.suite);
      const sealed = sealArchive({ plaintext: new TextEncoder().encode(secretKeyFile(made)), tenant: tenantOf(source), purpose: BOUND, contentType: "application/json" }, owner, archivePolicyFrom());
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeKey(f, sealed, publicKeyFile(made));
      return made;
    },
    open(source, ownerKey, signer) {
      const f = files(dir, source), destroyed = readDestroyed(f.gone, source, signer);
      if (destroyed) return { destroyed };
      if (!existsSync(f.key)) return null;
      const text = openArchive(new Uint8Array(readFileSync(f.key)), ownerKey, { tenant: tenantOf(source), purpose: BOUND }, archivePolicyFrom()).plaintext;
      return { secret: parseSecretKeyFile(new TextDecoder().decode(text)) };
    },
  };
}

/** The record of a destroyed key, held to the owner's signature: without it anyone could pass a lost key off as destroyed. */
function readDestroyed(file: string, source: string, signer: PublicKeys): Destroyed | null {
  if (!existsSync(file)) return null;
  let d: Destroyed;
  try { d = Destroyed.parse(JSON.parse(readFileSync(file, "utf8"))); } catch { throw new BackupRefused("the record that a company's key was destroyed is not one"); }
  if (d.company_sha256 !== sha(source) || d.signature.signer !== keySha256(signer) || !hybridVerifies(d.signature, message(d), signer, DESTROYED_CONTEXT)) throw new BackupRefused("the record that a company's key was destroyed does not carry your signature");
  return d;
}

/** Written over before it is deleted, as far as the disk allows it (a solid-state disk may keep old cells: encrypt the disk). */
function destroyFile(file: string): void {
  if (!existsSync(file)) return;
  const fd = openSync(file, "r+");
  try { writeSync(fd, randomBytes(statSync(file).size), 0); fsyncSync(fd); } finally { closeSync(fd); }
  rmSync(file);
}

/** Destroys one company's key and writes the signed record of it. A second time gives the same record. */
export function forgetCompany(folder: string, source: string, signer: BackupSigner, now: Date): { record: Destroyed; record_sha256: string; already: boolean } {
  const dir = resolve(folder), f = files(dir, source);
  const said = (record: Destroyed, already: boolean) => {
    for (const x of [f.key, f.pub, half(f.key), half(f.pub)]) destroyFile(x);
    if (existsSync(f.key)) throw new BackupRefused("its key is still there");
    return { record, record_sha256: createHash("sha256").update(readFileSync(f.gone)).digest("hex"), already };
  };
  const before = readDestroyed(f.gone, source, signer);
  if (before) return said(before, true);
  settle(f);
  if (existsSync(f.key) !== existsSync(f.pub)) throw new BackupRefused(`${ONE_HALF}; nothing was destroyed`);
  if (!existsSync(f.key)) throw new BackupRefused(`no key of that company in ${dir}: nothing was destroyed. Was the copy made with another folder of keys, or before companies had keys of their own?`);
  const d = { format: "purser-copy-key-destroyed/v1" as const, company_sha256: sha(source), kid: parsePublicKeyFile(readFileSync(f.pub, "utf8")).kid, destroyed_at: now.toISOString() };
  const record: Destroyed = { ...d, signature: { signer: keySha256(signer), ...signer.sign(message(d), DESTROYED_CONTEXT) } };
  // The record first: a run cut short is finished by the next one, and no key is ever gone without a word of it.
  writeFileSync(f.gone, `${JSON.stringify(record, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  return said(record, false);
}

/** The key a sealed part names in its index; "" when it is no index. */
export function sealedTo(index: Uint8Array): string {
  try { const k = (JSON.parse(new TextDecoder().decode(index)) as { recipient_kid?: unknown }).recipient_kid; return typeof k === "string" ? k : ""; } catch { return ""; }
}
/** The copies of one company's engine in a folder that its own key does not seal: from before 25 December 2026, open to the owner's key. */
export function openEngineCopies(folder: string, source: string, kid: string): string[] {
  const starts = engineCopyName(source);
  return (existsSync(folder) ? readdirSync(folder) : []).filter((f) => f.startsWith(starts) && f.endsWith(".index.json") && sealedTo(new Uint8Array(readFileSync(join(folder, f)))) !== kid).map((f) => f.slice(0, -".index.json".length)).sort();
}
/** The copies of a database in a folder made up to now: each still holds the rows of every company of that day. */
export const databaseCopies = (folder: string, database: string): string[] => (existsSync(folder) ? readdirSync(folder) : []).filter((f) => f.startsWith(`d1-${database}-`) && f.endsWith(".index.json")).map((f) => f.slice(0, -".index.json".length)).sort();
