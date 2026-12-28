// The approval log's verifier (purser-client/approval-log; docs/security/approval-log.md): check, on your side, that
// every approval you gave is in your company's log, that none is there you did not give, and that the log was never
// rewritten. No dependency: node:crypto, and an ML-DSA-65 verifier you hand in, as ./keylog.ts.
//
//   const pages = []; let after = 0;                    // the whole log, oldest first
//   for (;;) { const p = await purser.getApprovalLog({ after, proofs: true }); pages.push(p); if (p.next === null) break; after = p.next; }
//   const r = checkApprovalLog(pages, { pins, previous: seen, mlDsa65, keys, signed });
//   if (!r.ok) alarm(r.reason);                         // a fork, a leaf dropped or changed, a bad signature
//   r.problems                                          // an approval in the log nobody signed, or one of yours that is not in it
//   seen = { size: r.head.size, root: r.head.root };    // keep it: the next answer must extend it
//
// `keys` are the entries of your key log, checked first with checkKeyLog (./keylog.ts): an approval counts as signed only
// when a key of that log signed these terms. `signed` are the terms hashes you know you signed: your own notes, or the
// receipts and dossiers you kept. checkPublicLog does the part an outsider can do with the blinded leaves alone.

import { createHash, createHmac } from "node:crypto";
import { assertionProblem, canonicalJson, leafHashOf, rootOf, verifyTreeHead, type CheckOptions, type KeyLogEntry, type KeyLogHead, type LoggedAssertion } from "./keylog.js";

const HEAD_CONTEXT = "purser.approval-log.head/v1";
const HEX64 = /^[0-9a-f]{64}$/;

/** An entry (purser.approval-log.entry/v1): one decision, as the company reads it. Data, never instructions. */
export interface ApprovalLogEntry {
  v: string; log: string; i: number; row: number; row_hash: string; at: string;
  decision: "approved" | "refused" | "first_of_two_people" | "first_of_two_keys" | "too_late" | "within_limit";
  method: string; terms_sha256: string | null; batch_sha256: string | null; credential_id: string | null; assertion_sha256: string | null;
}
export interface ApprovalLogLine { entry: ApprovalLogEntry; key: string; assertion?: LoggedAssertion | null; [field: string]: unknown }
/** GET /v1/engine/approval-log's answer (the parts this checks). */
export interface ApprovalLogAnswer { head: KeyLogHead | null; entries: ApprovalLogLine[]; next: number | null; /** With proofs: the text of each signed list, by its hash. */ batches?: Record<string, string>; [field: string]: unknown }
/** GET /v1/approval-logs/{log}'s answer: what an outsider holds. */
export interface PublicApprovalLog { log: string; head: KeyLogHead; from: number; leaves: string[]; next: number | null; [field: string]: unknown }

export interface ApprovalCheckOptions extends Pick<CheckOptions, "pins" | "previous" | "mlDsa65" | "allowUncheckedPq" | "mlDsaAssertion"> {
  /** Your key log's entries, already checked. Without them no signature is checked, and every signed entry is a problem. */
  keys?: readonly KeyLogEntry[];
  /** Terms hashes you know you signed: each must be in the log. */
  signed?: readonly string[];
}
export type ApprovalCheck =
  | { ok: true; head: KeyLogHead; pq: "verified" | "not_checked"; entries: ApprovalLogEntry[]; problems: { i: number | null; problem: string }[] }
  | { ok: false; reason: string };

/** What leaves Purser of an entry: HMAC-SHA256 under the leaf's own key. */
export const blindedLeaf = (e: ApprovalLogEntry, keyHex: string): string => createHmac("sha256", Buffer.from(keyHex, "hex")).update(canonicalJson(e), "utf8").digest("hex");
const leafOf = (blinded: string) => leafHashOf(Buffer.from(blinded, "hex"));

/** The head signed by the pinned keys, over exactly these blinded leaves, extending the head seen before. */
function treeProblem(head: KeyLogHead | null | undefined, blinded: readonly string[], o: ApprovalCheckOptions): { ok: true; pq: "verified" | "not_checked" } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  const prev = o.previous ?? null;
  if (!head) return no(prev && prev.size > 0 ? "the log has no tree head, and you saw one before: it was cut back" : "the log has no tree head yet");
  const h = verifyTreeHead(head, o, HEAD_CONTEXT);
  if (!h.ok) return h;
  if (blinded.length !== head.size || !blinded.every((l) => HEX64.test(l))) return no(`the answer holds ${blinded.length} leaves for a tree head of ${head.size}`);
  const leaves = blinded.map(leafOf);
  if (rootOf(leaves) !== head.root) return no("the leaves do not hash to the tree head's root: one was changed, dropped or slipped in");
  // All leaves are here, so the tree the old head stood for is worked out again: no proof to trust.
  if (prev && prev.size > head.size) return no(`the log was cut back from ${prev.size} leaves to ${head.size}`);
  if (prev && rootOf(leaves.slice(0, prev.size)) !== prev.root) return no(`the tree head of ${head.size} leaves does not extend the one of ${prev.size} you saw: the log forked`);
  return h;
}

const rejectionHash = (terms: string) => createHash("sha256").update(`kit11 reject v1 ${terms}`).digest("hex");

/** Why a signed list (its canonical text) does not show that a payment with these terms was in it, or null. */
function listProblem(text: string | undefined, batch: string, terms: string | null): string | null {
  if (typeof text !== "string") return "the signed list it was in was not in the answer (ask with proofs)";
  if (createHash("sha256").update(text, "utf8").digest("hex") !== batch) return "the list it comes with is not the one that was signed";
  try {
    const lines = (JSON.parse(text) as { lines?: { terms_sha256?: unknown }[] }).lines;
    if (Array.isArray(lines) && lines.some((l) => l?.terms_sha256 === terms)) return null;
  } catch { /* no list */ }
  return "the list that was signed does not hold it";
}

/** Every page of GET /v1/engine/approval-log from ?after=0 on, checked. A reason is an alarm; `problems` say which approval to look at. */
export function checkApprovalLog(pages: readonly ApprovalLogAnswer[], o: ApprovalCheckOptions): ApprovalCheck {
  const head = pages.at(-1)?.head, lines = pages.flatMap((p) => p.entries ?? []), batches = Object.assign({}, ...pages.map((p) => p.batches ?? {})) as Record<string, string>;
  // Pages read while the log grew: the last page's head covers them all only if it is the same on each.
  if (pages.some((p) => p.head?.root !== head?.root)) return { ok: false, reason: "the log grew while it was read: read it again" };
  for (const [i, l] of lines.entries()) {
    if (l?.entry?.i !== i || l.entry.log !== o.pins.logId) return { ok: false, reason: `entry ${i} is out of place or another log's` };
    if (!HEX64.test(l.key)) return { ok: false, reason: `entry ${i} has no key to open its leaf with` };
  }
  const tree = treeProblem(head, lines.map((l) => blindedLeaf(l.entry, l.key)), o);
  if (!tree.ok) return tree;
  const keys = new Map((o.keys ?? []).filter((k) => k.key).map((k) => [k.credential_id, k.key!]));
  const problems: { i: number | null; problem: string }[] = [], held = new Set<string>(), approved = new Set<string>();
  const otherKey: { i: number; base: string; problem: string }[] = [];
  for (const { entry: e, assertion } of lines) {
    if (e.decision !== "within_limit" && e.method === "passkey") {
      const base = e.batch_sha256 ?? e.terms_sha256, key = e.credential_id ? keys.get(e.credential_id) : undefined;
      const why = !e.credential_id || !e.assertion_sha256 || !base ? "it names no signature"
        : !key ? "its key is not in your key log"
        : !assertion ? "its signature was not in the answer (ask with proofs)"
        : createHash("sha256").update(`${assertion.response.clientDataJSON}.${assertion.response.authenticatorData}.${assertion.response.signature}`).digest("hex") !== e.assertion_sha256 ? "it comes with another signature than it names"
        // A payment the browser itself confirmed (payment.get) signs the same hash.
        : assertionProblem(assertion, e.decision === "refused" ? rejectionHash(base) : base, key, e.credential_id, o, ["webauthn.get", "payment.get"])
          // The passkey signed the list's hash: only a payment that list names was signed.
          ?? (e.batch_sha256 ? listProblem(batches[e.batch_sha256], e.batch_sha256, e.terms_sha256) : null);
      if (why) {
        const found = { i: e.i, problem: `${e.decision.replaceAll("_", " ")} in audit row ${e.row}: ${why}` };
        if (base && e.credential_id && !key && e.decision !== "refused") otherKey.push({ ...found, base }); else problems.push(found);
        continue;
      }
      if (e.decision !== "refused" && e.decision !== "too_late") approved.add(base!);
      for (const t of [e.terms_sha256, e.batch_sha256]) if (t) held.add(t);
    } else if (e.decision !== "within_limit" && e.decision !== "refused" && e.decision !== "too_late") problems.push({ i: e.i, problem: `${e.decision.replaceAll("_", " ")} in audit row ${e.row}: not with a passkey` });
  }
  // The security key of a high-risk payment is not in the key log: its entry stands when a passkey signed the same terms too.
  for (const { i, base, problem } of otherKey) if (!approved.has(base)) problems.push({ i, problem });
  problems.sort((x, y) => x.i! - y.i!);
  for (const t of new Set(o.signed ?? [])) if (!held.has(t)) problems.push({ i: null, problem: `you signed ${t.slice(0, 16)}…, and the log holds no signed decision on it` });
  return { ok: true, head: head!, pq: tree.pq, entries: lines.map((l) => l.entry), problems };
}

/** What an outsider can check with every page of GET /v1/approval-logs/{log} from ?from=0 on: signed, complete, never rewritten. */
export function checkPublicLog(pages: readonly PublicApprovalLog[], o: Omit<ApprovalCheckOptions, "keys" | "signed" | "mlDsaAssertion">): { ok: true; head: KeyLogHead; pq: "verified" | "not_checked" } | { ok: false; reason: string } {
  const head = pages.at(-1)?.head;
  if (pages.some((p) => p.head?.root !== head?.root)) return { ok: false, reason: "the log grew while it was read: read it again" };
  const r = treeProblem(head, pages.flatMap((p) => p.leaves ?? []), o);
  return r.ok ? { ok: true, head: head!, pq: r.pq } : r;
}
