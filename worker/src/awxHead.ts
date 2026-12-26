// How far a company's signed record had come (checklist P14-007, P14-006, P10-014): a money call carries the company's
// newest signed checkpoint (src/audit/checkpoint.ts; cloud/src/engine/checkpoints.ts), and the gateway keeps the highest
// one it saw, outside the database that holds the ledger. A ledger put back together with its checkpoints then shows
// itself here, before money moves: a lower number, or a chain that does not hold the checkpoint the gateway saw.
//
//   1  the first checkpoint of a company is taken as it comes, with the key that signed it (both keys, when hybrid)
//   2  a later one counts when that key signed it, or a key it handed the chain to (rotate_to), one step after the other
//   3  the call names the checkpoint its own chain has at the number the gateway kept: it must be that very one
//   4  after a real restore a named platform admin accepts the new line (accept below): the next checkpoint is then
//      taken as the first one was
//
// The same comparisons as the offline check of a chain (src/audit/checkpoint.ts walkCheckpoints, src/witness/verify.ts),
// made here without Node's crypto, which this Worker does not have; test/awx-gateway-head.test.ts holds the two together.
import { mlDsaVerifyDual } from "../../src/crypto/pqVerify.js";
import type { RecordShown } from "../../src/airwallex/gatewayProof.js";
import { canonicalJson } from "../../src/lib/canonicalJson.js";

/** A key pair that signs a chain; `pq` null: Ed25519 alone. */
interface Keys { ed: string; pq: string | null }
interface Line { n: number; id: string; by: Keys; next: Keys | null }
/** A shown record whose signatures hold: the hand-overs and the newest checkpoint, in order, and the one it says it has at the kept number. */
export interface HeadShown { lines: Line[]; at: { n: number; id: string } | null }
/** What is kept of a company: its highest checkpoint and the keys that sign from there on. */
export interface HeadRow { company: string; n: number; id: string; ed: string; pq: string | null; accepted: number }

const LINE_MAX = 20_000, HAND_OVERS_MAX = 20;
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const bytes = (s: unknown): Uint8Array<ArrayBuffer> => {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]+$/.test(s)) throw new Error("not base64url");
  return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
};

/** One checkpoint line with its own signatures checked (which key may sign is headRefusal's), or null. */
async function lineOf(text: unknown): Promise<Line | null> {
  if (typeof text !== "string" || text.length > LINE_MAX) return null;
  const cp = JSON.parse(text) as Record<string, unknown>, { sig, pq_sig, ...body } = cp;
  if (cp.v !== "purser.checkpoint/v1" || !Number.isSafeInteger(cp.n) || (cp.n as number) < 1 || typeof cp.public_key !== "string") return null;
  const signed = enc.encode(canonicalJson(body, "integers"));
  const key = await crypto.subtle.importKey("raw", bytes(cp.public_key), { name: "Ed25519" }, false, ["verify"]);
  if (!await crypto.subtle.verify({ name: "Ed25519" }, key, bytes(sig), signed)) return null;
  let pq: string | null = null;
  if (cp.sig_scheme !== undefined || cp.pq_public_key !== undefined) {
    const level = cp.sig_scheme === "ed25519+ml-dsa-65" ? 65 : cp.sig_scheme === "ed25519+ml-dsa-87" ? 87 : null;
    if (level === null) return null;
    const { ml_dsa65, ml_dsa87 } = await import("@noble/post-quantum/ml-dsa.js"), publicKey = bytes(cp.pq_public_key), signature = bytes(pq_sig);
    if (publicKey.length !== (level === 65 ? 1952 : 2592) || signature.length !== (level === 65 ? 3309 : 4627)) return null;
    if (!mlDsaVerifyDual({ level, publicKey, message: signed, signature, context: enc.encode("purser.checkpoint/v1"), noble: level === 65 ? ml_dsa65 : ml_dsa87, where: "checkpoint" })) return null;
    pq = cp.pq_public_key as string;
  }
  const to = cp.rotate_to as { public_key?: unknown; pq_public_key?: unknown } | undefined;
  if (to !== undefined && typeof to.public_key !== "string") return null;
  return { n: cp.n as number, id: hex(await crypto.subtle.digest("SHA-256", enc.encode(canonicalJson(cp, "integers")))), by: { ed: cp.public_key, pq },
    // A hand-over that names no post-quantum key keeps the chain's own.
    next: to ? { ed: to.public_key as string, pq: typeof to.pq_public_key === "string" ? to.pq_public_key : pq } : null };
}

/** What a call shows of the company's record, its signatures checked; or why it cannot be read. */
export async function readRecord(r: RecordShown): Promise<HeadShown | { why: string }> {
  try {
    if (!Array.isArray(r.hand_overs) || r.hand_overs.length > HAND_OVERS_MAX) return { why: "the company's signed record could not be read" };
    const lines: Line[] = [];
    for (const t of [...r.hand_overs, r.newest]) {
      const l = await lineOf(t);
      if (!l) return { why: "a checkpoint of the company's record does not verify" };
      if (lines.length && l.n <= lines.at(-1)!.n) { if (l.id === lines.at(-1)!.id) continue; return { why: "the company's checkpoints are out of order" }; }
      lines.push(l);
    }
    const at = r.at && Number.isSafeInteger(r.at.n) && typeof r.at.id === "string" ? { n: r.at.n, id: r.at.id } : null;
    return { lines, at };
  } catch { return { why: "the company's signed record could not be read" }; }
}

/** What to keep after this call, or why it may not go. `kept` null: nothing is known of this company yet. */
export function headAfter(kept: HeadRow | null, shown: HeadShown, company: string): HeadRow | { why: string; moved?: true } {
  const newest = shown.lines.at(-1)!;
  const keep = (k: Keys): HeadRow => ({ company, n: newest.n, id: newest.id, ed: k.ed, pq: k.pq, accepted: 0 });
  if (!kept || kept.accepted) return keep(newest.next ?? newest.by);
  if (newest.n < kept.n) return { why: `the company's signed record ends at checkpoint ${newest.n}; the gateway has seen ${kept.n}` };
  if (newest.n === kept.n) return newest.id === kept.id ? kept : { why: `the company's checkpoint ${kept.n} is not the one the gateway has seen` };
  // Asked before another call moved it: nothing is wrong, the engine shows it again.
  if (!shown.at || shown.at.n < kept.n) return { why: `the company's record does not show checkpoint ${kept.n}, which the gateway has seen`, moved: true };
  if (shown.at.n !== kept.n || shown.at.id !== kept.id) return { why: `the company's checkpoint ${kept.n} is not the one the gateway has seen` };
  let k: Keys = { ed: kept.ed, pq: kept.pq };
  for (const l of shown.lines) {
    if (l.n <= kept.n) continue;
    if (l.by.ed !== k.ed || (k.pq !== null && l.by.pq !== k.pq)) return { why: `checkpoint ${l.n} of the company is signed by a key its record did not hand over to` };
    k = l.next ?? { ed: k.ed, pq: l.by.pq };
  }
  return keep(k);
}
