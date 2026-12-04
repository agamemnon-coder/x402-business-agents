// The key-rotation transparency log (docs/security/key-rotation.md): every key registration and rotation of a company,
// appended to an RFC 6962 Merkle tree, with a head signed twice and witnessed:
//
//   the hybrid head   {log, size, root, ts} signed with Ed25519 AND ML-DSA-65 (FIPS 204 context
//                     "purser.key-rotation.head/v1"), both must verify, as the approver-key log's heads are
//                     (src/keylog/head.ts); this is what stays checkable once Ed25519 can be forged;
//   the checkpoint    the same tree as a C2SP checkpoint note (c2sp.org/tlog-checkpoint) signed by the log's Ed25519
//                     key, sent to the witnesses with add-checkpoint (c2sp.org/tlog-witness); each pinned witness that
//                     finds it consistent with every head it cosigned before adds its cosignature (Ed25519 or ML-DSA-44,
//                     c2sp.org/tlog-cosignature; src/witness/tlog.ts). A rotation counts only once enough pinned
//                     witnesses (and, where the policy says so, a post-quantum one) cosigned a checkpoint covering it.
//
// Why a log of its own and not the approver-key log (src/keylog/): that log's replay rules are an approval key's (who
// may enrol whom); notary, checkpoint and data keys are not approval keys. The construction is the same: the same tree,
// the same hybrid head, plus the witnesses' cosignatures that make a split view (one history shown to Purser, another to
// the company) detectable by anyone holding a cosigned checkpoint.
//
// Every row carries the tenant id and every query names it: one company's log never holds or shows another's entries.

import { createHash, createPublicKey, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { z } from "zod";
import { keyIdOf, rawPublicKey } from "../../audit/checkpoint.js";
import { HYBRID_SCHEME, pqKeyIdOf, pqSign, pqVerify, type PqSigner } from "../../audit/pq.js";
import type { DB } from "../../db/open.js";
import { canonicalJson } from "../../keylog/entry.js";
import {
  addCheckpointBody, checkpointText, consistencyProof, ed25519Raw, formatVkey, inclusionPath, leafHashOf, logSignatureLine, parseVkey, SIG_TYPE, treeHash,
  verifyCosignedCheckpoint, verifyInclusionPath, type Vkey, type WitnessClient,
} from "../../witness/tlog.js";
import { KeyDescriptor, Proof, Proofs, RotationEvent } from "./event.js";
import { KEY_CLASSES } from "./policy.js";

export const ENTRY_SCHEMA = "purser.key-rotation.entry/v1";
export const HEAD_SCHEMA = "purser.key-rotation.head/v1";

export const LogEntry = z.discriminatedUnion("type", [
  z.object({
    v: z.literal(ENTRY_SCHEMA), seq: z.number().int().min(0), type: z.literal("register"), tenant: z.string().max(128), key_class: z.enum(KEY_CLASSES),
    key: KeyDescriptor, at: z.string().max(40), register_hash: z.string().regex(/^[0-9a-f]{64}$/),
    // Its own proof of possession; or, for a key enrolled before rotation existed (an approver's leg), where it was
    // enrolled and bound, said as such (as the approver-key log's "adopted").
    proof: Proof.optional(), adopted: z.string().max(400).optional(),
  }).strict(),
  z.object({
    v: z.literal(ENTRY_SCHEMA), seq: z.number().int().min(0), type: z.literal("rotate"), rotation_hash: z.string().regex(/^[0-9a-f]{64}$/),
    event: RotationEvent, proofs: Proofs,
  }).strict(),
]);
export type LogEntry = z.infer<typeof LogEntry>;

export const SignedHead = z.object({
  v: z.literal(HEAD_SCHEMA), log: z.string().regex(/^[0-9a-f]{32}$/), size: z.number().int().min(0), root: z.string().regex(/^[0-9a-f]{64}$/), ts: z.string().max(40),
  key_id: z.string().regex(/^[0-9a-f]{16}$/), pq_key_id: z.string().regex(/^[0-9a-f]{16}$/), sig_scheme: z.literal(HYBRID_SCHEME),
  sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/), pq_sig: z.string().regex(/^[A-Za-z0-9_-]+$/).max(5000),
}).strict();
export type SignedHead = z.infer<typeof SignedHead>;

/** The log's keys: Ed25519 (the head's first half and the checkpoint note's signature) and ML-DSA-65. */
export interface RotationLogSigner { ed: KeyObject; pq: PqSigner; logId: string; origin: string }

/** What a verifier pins: the log's Ed25519 and ML-DSA-65 public keys (raw, base64url), its id and origin, and the witnesses. */
export interface RotationLogTrust { publicKey: string; pqPublicKey: string; logId: string; origin: string; witnesses: Vkey[] }

export const TABLES = `
CREATE TABLE IF NOT EXISTS key_rotation_log (tenant_id TEXT NOT NULL, seq INTEGER NOT NULL, entry_json TEXT NOT NULL, leaf_hash TEXT NOT NULL, PRIMARY KEY (tenant_id, seq));
CREATE TABLE IF NOT EXISTS key_rotation_heads (tenant_id TEXT NOT NULL, size INTEGER NOT NULL, head_json TEXT NOT NULL, note TEXT NOT NULL, cosigned_note TEXT, PRIMARY KEY (tenant_id, size));
CREATE TABLE IF NOT EXISTS key_rotation_witness (tenant_id TEXT NOT NULL, witness TEXT NOT NULL, size INTEGER NOT NULL, PRIMARY KEY (tenant_id, witness));`;

export const logVkeyOf = (s: { ed: KeyObject; origin: string }): Vkey => parseVkey(formatVkey({ name: s.origin, type: SIG_TYPE.ed25519, publicKey: ed25519Raw(s.ed) }));
export const trustOf = (s: RotationLogSigner, witnesses: Vkey[]): RotationLogTrust => ({ publicKey: rawPublicKey(s.ed), pqPublicKey: s.pq.publicKey, logId: s.logId, origin: s.origin, witnesses });

const leafOf = (json: string) => leafHashOf(Buffer.from(json, "utf8"));

/** The company's entries, in order, as stored (parsed: a row that does not parse is a refusal, never skipped). */
export function entriesOf(db: DB, tenant: string): { entries: LogEntry[]; leaves: Buffer[] } {
  db.exec(TABLES);
  const rows = db.prepare("SELECT seq, entry_json, leaf_hash FROM key_rotation_log WHERE tenant_id = ? ORDER BY seq").all(tenant) as { seq: number; entry_json: string; leaf_hash: string }[];
  const entries: LogEntry[] = [], leaves: Buffer[] = [];
  rows.forEach((r, i) => {
    if (r.seq !== i) throw new Error(`the key-rotation log of ${tenant} has a gap at ${i}`);
    const e = LogEntry.parse(JSON.parse(r.entry_json));
    const leaf = leafOf(canonicalJson(e));
    if (e.seq !== i || leaf.toString("hex") !== r.leaf_hash) throw new Error(`the key-rotation log of ${tenant} was changed at ${i}`);
    entries.push(e);
    leaves.push(leaf);
  });
  return { entries, leaves };
}

function signHead(s: RotationLogSigner, size: number, root: Buffer, ts: string): SignedHead {
  const pub = rawPublicKey(s.ed);
  const body = { v: HEAD_SCHEMA, log: s.logId, size, root: root.toString("hex"), ts, key_id: keyIdOf(pub), pq_key_id: s.pq.keyId, sig_scheme: HYBRID_SCHEME } as const;
  const msg = canonicalJson(body);
  return { ...body, sig: edSign(null, Buffer.from(msg, "utf8"), s.ed).toString("base64url"), pq_sig: pqSign("keyRotationHead", msg, s.pq) };
}

/** Why a head is not one the pinned log keys signed, or null when both signatures verify. */
export function headRefusal(raw: unknown, t: RotationLogTrust): string | null {
  const p = SignedHead.safeParse(raw);
  if (!p.success) return "the rotation log's head is malformed";
  const h = p.data;
  if (h.log !== t.logId) return "the head is another log's";
  if (h.key_id !== keyIdOf(t.publicKey) || h.pq_key_id !== pqKeyIdOf(t.pqPublicKey)) return "the head is signed by a key that is not the log's";
  const { sig, pq_sig, ...body } = h;
  const msg = canonicalJson(body);
  try {
    if (!edVerify(null, Buffer.from(msg, "utf8"), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: t.publicKey }, format: "jwk" }), Buffer.from(sig, "base64url"))) return "the head's Ed25519 signature does not verify";
  } catch { return "the head's Ed25519 signature does not verify"; }
  const pq = pqVerify("keyRotationHead", msg, pq_sig, t.pqPublicKey);
  if (pq === "unavailable") return "the head's ML-DSA-65 signature could not be checked here (the library is not loaded)";
  return pq ? null : "the head's ML-DSA-65 signature does not verify";
}

/**
 * Appends an entry (in the caller's transaction) and signs the new head and checkpoint note. Returns the entry's seq.
 * The entry is built by `make(seq)` so its place is inside what is hashed.
 */
export function appendEntry(db: DB, tenant: string, s: RotationLogSigner, make: (seq: number) => LogEntry, now: Date): { seq: number; size: number } {
  const { leaves } = entriesOf(db, tenant);
  const entry = LogEntry.parse(make(leaves.length));
  if (entry.seq !== leaves.length) throw new Error("an entry names the place it is appended at");
  const json = canonicalJson(entry);
  const leaf = leafOf(json);
  db.prepare("INSERT INTO key_rotation_log (tenant_id, seq, entry_json, leaf_hash) VALUES (?, ?, ?, ?)").run(tenant, entry.seq, json, leaf.toString("hex"));
  const all = [...leaves, leaf];
  const root = treeHash(all);
  const head = signHead(s, all.length, root, now.toISOString());
  const text = checkpointText(s.origin, all.length, root);
  const note = `${text}\n${logSignatureLine(s.origin, s.ed, text)}`;
  db.prepare("INSERT INTO key_rotation_heads (tenant_id, size, head_json, note, cosigned_note) VALUES (?, ?, ?, ?, NULL)").run(tenant, all.length, JSON.stringify(head), note);
  return { seq: entry.seq, size: all.length };
}

/** The latest head row of a company's log. */
export function latestHead(db: DB, tenant: string): { size: number; head: SignedHead; note: string; cosigned_note: string | null } | null {
  db.exec(TABLES);
  const r = db.prepare("SELECT size, head_json, note, cosigned_note FROM key_rotation_heads WHERE tenant_id = ? ORDER BY size DESC LIMIT 1").get(tenant) as { size: number; head_json: string; note: string; cosigned_note: string | null } | undefined;
  return r ? { size: r.size, head: SignedHead.parse(JSON.parse(r.head_json)), note: r.note, cosigned_note: r.cosigned_note } : null;
}

export interface WitnessOutcome { cosigned: string[]; problems: string[]; note: string | null }

/**
 * Sends the latest checkpoint to every witness (add-checkpoint) and keeps each cosignature line it returns. A witness
 * that holds another size (409) is answered once more with a proof from that size. The cosigned note is stored only
 * once it verifies with the pinned keys (a witness's answer is untrusted until then). Never throws for a witness.
 */
export async function witnessLatest(db: DB, tenant: string, s: RotationLogSigner, witnesses: readonly WitnessClient[], trust: RotationLogTrust, now: Date): Promise<WitnessOutcome> {
  const head = latestHead(db, tenant);
  if (!head) return { cosigned: [], problems: ["the log is empty"], note: null };
  const { leaves } = entriesOf(db, tenant);
  const lines: string[] = [];
  const problems: string[] = [];
  for (const w of witnesses) {
    const held = (db.prepare("SELECT size FROM key_rotation_witness WHERE tenant_id = ? AND witness = ?").get(tenant, w.name) as { size: number } | undefined)?.size ?? 0;
    const ask = (from: number) => w.addCheckpoint(addCheckpointBody(from, consistencyProof(from, leaves.slice(0, head.size)), head.note));
    try {
      let res = await ask(Math.min(held, head.size));
      if (res.status === 409) {
        const theirs = Number(res.body.trim());
        if (!Number.isSafeInteger(theirs) || theirs < 0 || theirs > head.size) { problems.push(`${w.name}: holds size ${res.body.trim().slice(0, 20)}, which this log never had (a fork?)`); continue; }
        res = await ask(theirs);
      }
      if (res.status !== 200) { problems.push(`${w.name}: HTTP ${res.status} ${res.body.trim().slice(0, 120)}`); continue; }
      lines.push(...res.body.split("\n").filter(Boolean).map((l) => `${l}\n`));
      db.prepare("INSERT INTO key_rotation_witness (tenant_id, witness, size) VALUES (?, ?, ?) ON CONFLICT (tenant_id, witness) DO UPDATE SET size = excluded.size").run(tenant, w.name, head.size);
    } catch (e) {
      problems.push(`${w.name}: unreachable (${(e as Error).message.slice(0, 120)})`);
    }
  }
  const note = head.note + lines.join("");
  const check = verifyCosignedCheckpoint(note, logVkeyOf(s), trust.witnesses, 1, now);
  const cosigned = check.cosigners.map((c) => c.name);
  if (!check.logSigned || check.problems.some((p) => !/pinned witness\(es\) cosigned it/.test(p))) return { cosigned: [], problems: [...problems, ...check.problems], note: null };
  if (cosigned.length) db.prepare("UPDATE key_rotation_heads SET cosigned_note = ? WHERE tenant_id = ? AND size = ?").run(note, tenant, head.size);
  return { cosigned, problems, note: cosigned.length ? note : null };
}

/**
 * Whether the entry at `seq` is covered by a checkpoint that `quorum` pinned witnesses cosigned (and a post-quantum one
 * when `pqWitness`), whose hybrid head the pinned log keys signed. Null: witnessed. Recomputed from the stored rows.
 */
export function witnessedRefusal(db: DB, tenant: string, seq: number, trust: RotationLogTrust, o: { quorum: number; pqWitness: boolean; now: Date }): string | null {
  db.exec(TABLES);
  const { leaves } = entriesOf(db, tenant);
  const rows = db.prepare("SELECT size, head_json, cosigned_note FROM key_rotation_heads WHERE tenant_id = ? AND size > ? AND cosigned_note IS NOT NULL ORDER BY size").all(tenant, seq) as { size: number; head_json: string; cosigned_note: string }[];
  if (!rows.length) return `no witnessed checkpoint covers entry ${seq} of the key-rotation log yet`;
  let why = "";
  for (const r of rows) {
    const hr = headRefusal(JSON.parse(r.head_json), trust);
    if (hr) { why = hr; continue; }
    const check = verifyCosignedCheckpoint(r.cosigned_note, parseVkey(formatVkey({ name: trust.origin, type: SIG_TYPE.ed25519, publicKey: Buffer.from(trust.publicKey, "base64url") })), trust.witnesses, o.quorum, o.now);
    if (!check.ok || !check.checkpoint) { why = check.problems.join("; "); continue; }
    if (check.checkpoint.size !== r.size || check.checkpoint.root.toString("hex") !== (JSON.parse(r.head_json) as SignedHead).root) { why = "the cosigned checkpoint is not the signed head"; continue; }
    if (r.size > leaves.length || !treeHash(leaves.slice(0, r.size)).equals(check.checkpoint.root)) { why = "the stored entries do not hash to the cosigned root (the log was changed)"; continue; }
    if (!verifyInclusionPath(leaves[seq]!, seq, r.size, inclusionPath(seq, leaves.slice(0, r.size)), check.checkpoint.root)) { why = "the entry is not in the cosigned tree"; continue; }
    if (o.pqWitness && !check.cosigners.some((c) => trust.witnesses.find((v) => v.name === c.name)?.type === SIG_TYPE.cosignatureMlDsa44)) { why = "no post-quantum (ML-DSA-44) witness cosigned it, and the policy asks for one"; continue; }
    return null;
  }
  return why;
}

/** The log id of a company: the host derives it (like the approver-key log's, blinded); tests pass any 32 hex characters. */
export const isLogId = (s: string): boolean => /^[0-9a-f]{32}$/.test(s);

/** SHA-256 of an entry, for a reference in the audit log (never the entry itself). */
export const entrySha256 = (e: LogEntry): string => createHash("sha256").update(canonicalJson(e)).digest("hex");
