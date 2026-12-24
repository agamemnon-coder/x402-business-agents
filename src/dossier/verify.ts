// Checks a payment dossier (src/dossier/dossier.ts) offline, from its own text, with Node's own crypto: no network, no
// ledger, no key of ours. npm run dossier -- --verify <file> [--trust <checkpoint public key>]. Each check on its own
// line; ok only when every one passes. What it proves and what it does not: DOSSIER_MEANS.

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { isIntent, signatureValid, type Checkpoint } from "../audit/checkpoint.js";
import { verifyAuditRowsFrom, type AuditRowStored } from "../audit/log.js";
import { canonicalTerms, verifyReceipt, type ReceiptCheck } from "../try/receipt.js";
import { createHash } from "node:crypto";
import { DOSSIER_FORMAT, type PaymentDossier } from "./dossier.js";

export interface DossierResult { ok: boolean; checks: ReceiptCheck[] }

export const DOSSIER_MEANS = [
  "Proves: these exact terms were signed by the holder of each listed passkey's key (user verified, on the stated site); the audit rows are unchanged since they were hashed; the checkpoint was signed by the key it names.",
  "Does not prove on its own: who holds a passkey, that the rows are all of the payment's rows, or that the checkpoint key is the company's (pin it with --trust; run npm run verify-audit on the company's ledger for the whole chain). Test money only.",
];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Checks a dossier; `trusted`: the checkpoint public keys (raw Ed25519, base64url) the reader pins. Never throws. */
export function verifyDossier(input: unknown, o: { trusted?: string[] } = {}): DossierResult {
  const checks: ReceiptCheck[] = [];
  const add = (check: string, ok: boolean, detail: string) => { checks.push({ check, ok, detail }); return ok; };
  const done = (): DossierResult => ({ ok: checks.length > 0 && checks.every((c) => c.ok), checks });
  const d = input as Partial<PaymentDossier>;
  const shaped = isObj(d) && d.format === DOSSIER_FORMAT && isObj(d.terms) && isObj(d.terms.terms) && typeof d.terms.sha256 === "string" && Array.isArray(d.approvals) && isObj(d.audit) && Array.isArray(d.audit.rows);
  if (!add("format", shaped, shaped ? DOSSIER_FORMAT : `not a ${DOSSIER_FORMAT} dossier (a field is missing or of the wrong type)`)) return done();
  const D = d as PaymentDossier;

  // 1. The terms: their canonical JSON hashes to the hash filed, approved and signed.
  try {
    const h = createHash("sha256").update(canonicalTerms(D.terms.terms)).digest("hex");
    add("terms hash", h === D.terms.sha256, h === D.terms.sha256 ? `the terms hash to ${h}` : `the terms hash to ${h}, not to ${D.terms.sha256}: the terms were changed`);
  } catch (e) { add("terms hash", false, (e as Error).message); }
  const bad = D.approvals.filter((a) => a.approved_sha256 !== D.terms.sha256);
  add("approval binds the terms", bad.length === 0, bad.length ? `${bad.length} approval(s) name another hash than the terms'` : `${D.approvals.length} approval(s), each over ${D.terms.sha256.slice(0, 16)}…`);

  // 2. Each passkey signature, as a receipt over the dossier's own terms (src/try/receipt.ts verifyReceipt).
  let n = 0;
  for (const a of D.approvals) for (const k of a.passkeys ?? []) {
    if (!k.receipt) continue;
    n += 1;
    const r = verifyReceipt({ ...k.receipt, terms: D.terms.terms });
    const failed = r.checks.filter((c) => !c.ok);
    const same = k.receipt.terms_sha256 === D.terms.sha256;
    add(`signature ${n}`, r.ok && same, r.ok && same ? `passkey ${k.credential_id.slice(0, 12)}…${k.label ? ` (${k.label})` : ""} signed these terms: ${r.checks.map((c) => c.check).join(", ")} pass` : !same ? "the signature is over another terms hash" : failed.map((c) => `${c.check}: ${c.detail}`).join("; "));
  }
  if (n === 0) add("signatures", D.approvals.every((a) => a.method !== "passkey"), D.approvals.some((a) => a.method === "passkey") ? `a passkey approval without its signed assertion${D.signature?.by === "batch" ? `: it says the signature is over batch ${String(D.signature.signed_in)}; check that batch's own dossier, and that its signed terms list this payment with this hash` : ""}` : "no passkey signature in this dossier (approved by the CFO's policy, or not approved yet)");

  // 3. The audit rows: each hashes to its row_hash from its prev_hash, and consecutive rows link.
  const rows = [...D.audit.rows].sort((x, y) => x.seq - y.seq);
  let rowsBad: string | null = null;
  for (let i = 0; i < rows.length && !rowsBad; i++) {
    const r = rows[i]!;
    let stored: AuditRowStored;
    try { stored = { seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, subject: r.subject, payload_json: jcs(r.payload as Json), prev_hash: r.prev_hash, row_hash: r.row_hash }; } catch { rowsBad = `row ${r.seq} is not a row`; break; }
    const c = verifyAuditRowsFrom([stored], { seq: r.seq - 1, head: r.prev_hash });
    if (!c.ok) rowsBad = `row ${r.seq}: ${c.reason}`;
    else if (i > 0 && rows[i - 1]!.seq === r.seq - 1 && rows[i - 1]!.row_hash !== r.prev_hash) rowsBad = `row ${r.seq} does not follow row ${r.seq - 1}`;
  }
  add("audit rows", !rowsBad && rows.length > 0, rowsBad ?? (rows.length ? `${rows.length} rows, each hashing to its row_hash` : "no audit rows"));
  // A batch and its lines name each other: the row that approves these terms, not the first one of the others.
  const approvals = rows.filter((r) => r.event === "proposal.approved" || r.event === "proposal.within_limit");
  const approvedRow = approvals.find((r) => r.payload.terms_sha256 === D.terms.sha256) ?? approvals[0];
  if (D.approvals.some((a) => a.decision === "APPROVED")) {
    const ok = !!approvedRow && approvedRow.payload.terms_sha256 === D.terms.sha256;
    add("approval in the log", ok, ok ? `row ${approvedRow!.seq} records the approval of these terms` : "no audit row records the approval of these terms");
  }

  // 4. The checkpoint: signed by the key it names (pinned when the reader gives keys), covering these rows, and the
  // chain head the dossier states when it is the checkpoint's.
  const cp = D.audit.checkpoint;
  if (!cp) add("checkpoint", true, "no signed checkpoint in this dossier (checkpoints are off for this ledger): the rows rest on their hashes alone");
  else {
    // The checkpoint exactly as it was signed: without what the dossier added beside it.
    const { signature_valid: _s, covers_rows: _c, matches_ledger: _m, ...signed } = cp;
    let sig: boolean;
    try { sig = !isIntent(signed as Checkpoint) && signatureValid(signed as Checkpoint); } catch { sig = false; }
    const pinned = o.trusted?.length ? o.trusted.includes(cp.public_key) : null;
    const maxSeq = rows.reduce((m, r) => Math.max(m, r.seq), 0);
    const head = D.audit.chain && D.audit.chain.ok && D.audit.chain.rows === cp.entries ? D.audit.chain.head === cp.head : true;
    const atEntries = rows.find((r) => r.seq === cp.entries);
    const rowHead = atEntries ? atEntries.row_hash === cp.head : true;
    const ok = sig && pinned !== false && cp.entries >= maxSeq && head && rowHead;
    add("checkpoint", ok, !sig ? "the checkpoint's signature does not verify" : pinned === false ? `the checkpoint is signed by key ${cp.key_id}, which is not a trusted key` : cp.entries < maxSeq ? `the checkpoint covers rows 1 to ${cp.entries}, not row ${maxSeq}` : !head || !rowHead ? "the checkpoint's head is not the chain's" : `checkpoint ${cp.n} covers rows 1 to ${cp.entries}, head ${cp.head.slice(0, 16)}…, signed by key ${cp.key_id}${pinned ? " (trusted)" : " (not pinned: pass --trust)"}`);
  }
  return done();
}
