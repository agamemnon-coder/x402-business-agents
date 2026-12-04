// A company's checkpoint head, made publishable without saying whose it is (docs/security/long-term-evidence.md).
//
// The head is the latest audit checkpoint of the company's chain (src/audit/checkpoint.ts): its number n and its id,
// the SHA-256 of the whole signed checkpoint, which links to the one before (prev), so committing to it commits to every
// checkpoint and every audit row before it. What leaves Purser is only a commitment:
//
//   commitment = SHA-256("purser.witness-head/v1\n" || company salt (32 random bytes) || uint64 n || checkpoint id)
//
// The salt is the company's own, drawn once from the OS CSPRNG and kept with its receipts (never published): without it
// nobody can tell which company a commitment is for, or link two of them; with it the company (or its auditor) recomputes
// the commitment from its own chain. No company name, no amount, no row ever goes out.
//
// The commitments of one run are the leaves of one Merkle tree (src/anchor/merkle.ts, domain-separated, sorted so a
// leaf's place says nothing), and the batch statement {schema, root} is what the witnesses see; its SHA-256 over the
// canonical JSON (RFC 8785) is the batch digest that Rekor, OpenTimestamps and the head log each hold.

import { createHash } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { checkpointId, parseCheckpoint, splitCheckpointFile, walkCheckpoints, type Checkpoint } from "../audit/checkpoint.js";
import { merkleTree, type ProofStep } from "../anchor/merkle.js";
import { secureRandomBytes } from "../crypto/random.js";

export const HEAD_SCHEMA = "purser.witness-head/v1";
export const BATCH_SCHEMA = "purser.witness-batch/v1";
const HEX64 = /^[0-9a-f]{64}$/;

export class WitnessError extends Error {}

/** A new company salt: 32 bytes from the OS CSPRNG, hex. */
export function newCompanySalt(): string {
  return Buffer.from(secureRandomBytes(32)).toString("hex");
}

export function headCommitment(saltHex: string, n: number, id: string): string {
  if (!HEX64.test(saltHex)) throw new WitnessError("a company salt is 32 bytes of hex");
  if (!Number.isSafeInteger(n) || n < 1) throw new WitnessError("a checkpoint number is a positive integer");
  if (!HEX64.test(id)) throw new WitnessError("a checkpoint id is a SHA-256 hex digest");
  const nb = Buffer.alloc(8);
  nb.writeBigUInt64BE(BigInt(n));
  return createHash("sha256").update(Buffer.concat([Buffer.from(`${HEAD_SCHEMA}\n`, "utf8"), Buffer.from(saltHex, "hex"), nb, Buffer.from(id, "hex")])).digest("hex");
}

export interface Chain { ids: string[]; latest: Checkpoint | null; problem: string | null }

/**
 * A company's checkpoint file walked with the keys it pins (src/audit/checkpoint.ts walkCheckpoints): every line must
 * verify, link and be signed by a pinned key. Money-row intents are skipped over (they are not heads).
 */
export function readChain(text: string, trusted: string[]): Chain {
  const walk = walkCheckpoints(splitCheckpointFile(text).map(parseCheckpoint), trusted);
  const problem = walk.problem ? `${walk.problem.code}: ${walk.problem.detail}`
    : !walk.good.length ? "no checkpoint"
      : !walk.state.trustedSeen ? "untrusted: no checkpoint is signed by a pinned key"
        : walk.state.pqUnchecked.length ? "pq_not_checked: the ML-DSA-65 half of a hybrid checkpoint could not be checked here" : null;
  return { ids: walk.state.ids, latest: walk.state.latest, problem };
}

export interface Head { company: string; n: number; checkpoint_id: string; ts: string; commitment: string }

/** The company's latest head and its commitment; refused (WitnessError) when its chain does not verify: a bad head is never published. */
export function latestHead(company: string, text: string, trusted: string[], saltHex: string): Head {
  const c = readChain(text, trusted);
  if (c.problem || !c.latest) throw new WitnessError(`${company}: its checkpoint chain does not verify (${c.problem ?? "empty"}): nothing published for it`);
  const id = checkpointId(c.latest);
  return { company, n: c.latest.n, checkpoint_id: id, ts: c.latest.ts, commitment: headCommitment(saltHex, c.latest.n, id) };
}

export interface BatchStatement { schema: typeof BATCH_SCHEMA; root: string }

export const statementBytes = (s: BatchStatement) => Buffer.from(jcs(s as unknown as Json), "utf8");
export const batchDigest = (s: BatchStatement) => createHash("sha256").update(statementBytes(s)).digest("hex");

/** The run's tree over the commitments (sorted), its statement and digest, and each commitment's path to the root. */
export function batchOf(commitments: string[]): { statement: BatchStatement; digest: string; paths: Map<string, ProofStep[]> } {
  const leaves = [...commitments].sort();
  const t = merkleTree(leaves);
  const statement: BatchStatement = { schema: BATCH_SCHEMA, root: t.root };
  return { statement, digest: batchDigest(statement), paths: new Map(leaves.map((l, i) => [l, t.proofs[i]!])) };
}
