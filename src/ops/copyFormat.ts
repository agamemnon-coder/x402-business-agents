// What a sealed copy is made of, with nothing of Node's files or of better-sqlite3 in it, so that a company's engine in the
// Worker makes its nightly copy (cloud/src/engine/nightlyCopy.ts) in the very form the owner's commands open
// (./offsiteBackup.ts openBackup, ./platformCopy.ts): a signed index, the sealed data and its sealed manifest.
import { createHash } from "node:crypto";
import { z } from "zod";
import { hybridVerifies, keySha256, type PublicKeys } from "../crypto/pqChannelAuth.js";
import { sealArchive, type ArchivePolicy } from "../crypto/pqenc/archive.js";
import type { Purpose, RecipientPublic } from "../crypto/pqenc/envelope.js";
import type { SuiteOptions } from "../crypto/pqenc/suites.js";

export const BACKUP_FORMAT = "purser-offsite-backup/v1";
/**
 * runner-ledger and d1: npm run backup:offsite. engine (one company's engine) and copy-list (what a copy holds): npm run
 * copy:take (./platformCopy.ts). repository: npm run repo:copy (./repoCopy.ts). engine and engine-doc (one filed document) also from the engine itself, each night.
 */
export type BackupKind = "runner-ledger" | "d1" | "engine" | "engine-doc" | "copy-list" | "repository";
const KINDS = ["runner-ledger", "d1", "engine", "engine-doc", "copy-list", "repository"] as const;
export class BackupRefused extends Error {}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

const RunnerChains = z.strictObject({ audit_log: z.strictObject({ rows: z.number().int().min(0), head: z.string() }), erasables: z.strictObject({ intact: z.number().int(), erased: z.number().int(), sealed: z.number().int().optional() }) });
export const D1Chains = z.record(z.string(), z.strictObject({ audit_rows: z.number().int().min(0), audit_head: z.string().nullable(), ledger_entries: z.number().int().min(0), ledger_head: z.string().nullable() }));
export const Manifest = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  kind: z.enum(KINDS),
  source: z.string().min(1).max(200),
  created_at: z.string().datetime(),
  plaintext_sha256: hex64,
  plaintext_bytes: z.number().int().min(0),
  tables: z.record(z.string(), z.number().int().min(0)),
  chains: z.union([RunnerChains, D1Chains]),
});
export type Manifest = z.infer<typeof Manifest>;
export const Index = z.strictObject({
  format: z.literal(BACKUP_FORMAT), name: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,120}$/), kind: z.enum(KINDS),
  created_at: z.string().datetime(), data_sha256: hex64, data_bytes: z.number().int().min(0), manifest_sha256: hex64, recipient_kid: hex64,
  /** The owner's backup-signing key over everything above (Ed25519 + ML-DSA-65, indexMessage). */
  signature: z.strictObject({ signer: hex64, ed25519: z.string().regex(/^[A-Za-z0-9_-]+$/).max(200), ml_dsa_65: z.string().regex(/^[A-Za-z0-9_-]+$/).max(8000) }),
});
export type Index = z.infer<typeof Index>;
export interface Facts { tables: Record<string, number>; chains: Manifest["chains"] }

export const PURPOSE: Record<BackupKind, Purpose> = { "runner-ledger": "ledger-backup", d1: "d1-backup", engine: "ledger-backup", "engine-doc": "ledger-backup", "copy-list": "backup-manifest", repository: "export" };
/** The envelope's tenant: the runner, the D1 database by name, one company's engine, or a copy's list. */
export const tenantOf = (kind: BackupKind, source: string) => (kind === "runner-ledger" ? "runner" : `${kind}:${source}`);
/** An engine's source: its Worker and the company's id (also the object's name). */
export const engineSource = (worker: string, tenantId: string) => `${worker}.${tenantId}`;
/** In an engine's nightly copy: the table that names the documents' pieces that belong to it, each a copy of its own. */
export const PIECES_TABLE = "do_copy_pieces";
/** A piece of a filed document of an engine: the engine's source, and which piece of which document. */
export const docSource = (engine: string, piece: string) => `${engine}:${piece}`;

export const SIGN_CONTEXT = "purser/offsite-backup/v1";
export interface BackupSigner extends PublicKeys { sign(message: Uint8Array, context: string): { ed25519: string; ml_dsa_65: string } }
const indexMessage = (i: Omit<Index, "signature">) => new TextEncoder().encode(JSON.stringify({ format: i.format, name: i.name, kind: i.kind, created_at: i.created_at, data_sha256: i.data_sha256, data_bytes: i.data_bytes, manifest_sha256: i.manifest_sha256, recipient_kid: i.recipient_kid }));
export function verifyIndex(index: Index, pinned: PublicKeys): void {
  const { signature, ...rest } = index;
  if (signature.signer !== keySha256(pinned)) throw new BackupRefused("signed by another key than the pinned backup-signing key: refused");
  if (!hybridVerifies(signature, indexMessage(rest), pinned, SIGN_CONTEXT)) throw new BackupRefused("the backup's signature does not verify: refused");
}

const fileLabel = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "db";
/** How the name of each copy of one engine starts. Two companies' ids may differ in capitals only, and a file's name says nothing of a company: it carries a hash. */
export const engineCopyName = (source: string, kind: "engine" | "engine-doc" = "engine"): string => `${kind}-${fileLabel(`${source.slice(0, source.indexOf("."))}-${sha256(new TextEncoder().encode(source)).slice(0, 16)}`)}-`;

export interface SealedBackup { name: string; index: Index; data: Uint8Array; manifest: Uint8Array }
export const filesOf = (name: string) => ({ index: `${name}.index.json`, data: `${name}.data.pqenc`, manifest: `${name}.manifest.pqenc` });

/** Seals a plaintext whose facts were read already, and signs the index over it. */
export function sealBackup(b: { kind: BackupKind; source: string; plaintext: Uint8Array; contentType: string; facts: Facts }, recipient: RecipientPublic, signer: BackupSigner, now: Date, policy: ArchivePolicy, suites?: SuiteOptions): { backup: SealedBackup; manifest: Manifest } {
  const { kind, source, plaintext, facts } = b, created_at = now.toISOString();
  const manifest: Manifest = { format: BACKUP_FORMAT, kind, source, created_at, plaintext_sha256: sha256(plaintext), plaintext_bytes: plaintext.length, tables: facts.tables, chains: facts.chains };
  const tenant = tenantOf(kind, source);
  const data = sealArchive({ plaintext, tenant, purpose: PURPOSE[kind], contentType: b.contentType, now }, recipient, policy, suites);
  const sealedManifest = sealArchive({ plaintext: new TextEncoder().encode(JSON.stringify(manifest)), tenant, purpose: "backup-manifest", contentType: "application/json", now }, recipient, policy, suites);
  const name = `${kind === "engine" || kind === "engine-doc" ? engineCopyName(source, kind) : `${kind}-${fileLabel(source)}-`}${created_at.replace(/[:.]/g, "-").toLowerCase()}`;
  const unsigned = { format: BACKUP_FORMAT, name, kind, created_at, data_sha256: sha256(data), data_bytes: data.length, manifest_sha256: sha256(sealedManifest), recipient_kid: recipient.kid } as const;
  const index: Index = { ...unsigned, signature: { signer: keySha256(signer), ...signer.sign(indexMessage(unsigned), SIGN_CONTEXT) } };
  return { backup: { name, index, data, manifest: sealedManifest }, manifest };
}
