// Checks a payment dossier (src/dossier/dossier.ts) offline, from its own text, with Node's own crypto: no network, no
// ledger, no key of ours. npm run dossier -- --verify <file> --trust <the company's audit key>. Each check on its own
// line. Three answers, and only the first is ok:
//   valid      every check passes, and the company's key, pinned by the reader, signed the whole dossier;
//   not_tied   nothing in the paper contradicts itself, but nothing shows that it is the company's: no pinned key, no
//              company signature, or no signed checkpoint. Anyone can make a paper that only agrees with itself;
//   not_valid  something was changed, does not verify, is signed by another key than the pinned one, or shows an approval
//              that does not stand.
// Why a genuine checkpoint beside the rows is not enough (24 Dec 2026): the rows are this payment's only, so they do not
// run on to the head the checkpoint signed, and a list of hashes in between proves nothing (src/audit/log.ts
// checkChainLinks). What a valid dossier proves and what it does not: DOSSIER_MEANS.

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { isIntent, keyIdOf, normalisePublicKey, signatureFailure, splitTrusted, type Checkpoint } from "../audit/checkpoint.js";
import { verifyAuditRowsFrom, type AuditRowStored } from "../audit/log.js";
import { foreignRow } from "../lib/ledgerTag.js";
import { strictJson } from "../lib/strictJson.js";
import { levelOfScheme, pqAvailable, PQ_LIBRARY } from "../audit/pq.js";
import { canonicalTerms, verifyReceipt, type ReceiptCheck } from "../try/receipt.js";
import { createHash } from "node:crypto";
import { DOSSIER_FORMAT, paymentOfTerms, type PaymentDossier } from "./dossier.js";
import { checkCompanySignature } from "./signature.js";

/** not_tied: the check found no fault, but it does not show that the dossier is the company's either. */
export interface DossierCheck extends ReceiptCheck {
  not_tied?: true;
  /** Not checked for want of a library here: a fault of this computer, not of the paper. */
  unchecked?: true;
}
export type DossierVerdict = "valid" | "not_tied" | "not_valid";
export interface DossierResult { ok: boolean; verdict: DossierVerdict; checks: DossierCheck[] }

export const DOSSIER_MEANS = [
  "Proves: the company's audit key (the one you pinned) signed this whole dossier as it is, so this is what the company's ledger said when it was made; these exact terms were signed by the holder of each listed passkey's key (user verified, on the stated site); the audit rows are unchanged since they were hashed.",
  "Does not prove on its own: who holds a passkey, that the rows are all of the payment's rows, or that the rail moved the money (look the transfer up there; run npm run verify-audit on the company's ledger for the whole chain). Test money only.",
];

/** The closing words of a check, never more than was checked. */
export function closingWords(r: DossierResult, file: string): string {
  if (r.verdict === "valid") return `VALID: ${file}\n${DOSSIER_MEANS.join("\n")}`;
  const open = `${file} (${r.checks.filter((c) => !c.ok).map((c) => c.check).join(", ")})`;
  if (r.verdict === "not_valid") return `NOT VALID: ${open}`;
  if (r.checks.some((c) => c.unchecked)) {
    return `NOT FULLY CHECKED: ${open}\nThe post-quantum (ML-DSA) half of a signature was not checked here, so this is not a verdict on the paper. Install ${PQ_LIBRARY} (npm ci) and run the check again.`;
  }
  return r.checks.some((c) => c.check === "company signature" && c.ok)
    ? `CONSISTENT, NOT TIED TO THE COMPANY'S AUDIT LOG: ${open}\nThe company's key signed this paper, but it holds no signed checkpoint of the company's audit log. Ask the company for the dossier again.`
    : `CONSISTENT, NOT TIED TO THE COMPANY: ${open}\nThe dossier agrees with itself, and that is all: anyone can make such a paper about a payment that never was. Do not take it as the company's word. Ask the company for its audit checkpoint key (never take it from the file) and for a dossier signed with it.`;
}

/** The statuses a payment only reaches with an approval (src/policy/approvals.ts). */
const NEEDS_APPROVAL = new Set(["APPROVED", "EXECUTING", "EXECUTED", "FAILED"]);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const noFormat = (detail: string): DossierResult => ({ ok: false, verdict: "not_valid", checks: [{ check: "format", ok: false, detail }] });

/** Checks a dossier; `trusted`: the company's audit public keys (Ed25519, and its ML-DSA one) the reader pins. Never throws. */
export function verifyDossier(input: unknown, o: { trusted?: string[] } = {}): DossierResult {
  // As the text it is: a field that the hashes and the signature below would pass over is found there.
  let text: string | undefined;
  try { text = JSON.stringify(input); } catch (e) { return noFormat(`it is no JSON: ${(e as Error).message}`); }
  return verifyDossierText(text ?? "null", o);
}

/** The same of a file's own text, where a field that is there twice can still be seen: JSON.parse keeps the last and says nothing. */
export function verifyDossierText(text: string, o: { trusted?: string[] } = {}): DossierResult {
  let input: unknown;
  try { input = strictJson(text); } catch (e) { return noFormat(e instanceof SyntaxError ? `it is no JSON: ${e.message}` : `two readers of it could see two payments: ${(e as Error).message}`); }
  try { return checkDossier(input, o); } catch (e) { return noFormat(`a field is missing or of the wrong type: ${(e as Error).message}`); }
}

function checkDossier(input: unknown, o: { trusted?: string[] }): DossierResult {
  const checks: DossierCheck[] = [];
  const add = (check: string, ok: boolean, detail: string) => { checks.push({ check, ok, detail }); return ok; };
  const untied = (check: string, detail: string) => { checks.push({ check, ok: false, detail, not_tied: true }); };
  const done = (): DossierResult => {
    const ok = checks.length > 0 && checks.every((c) => c.ok);
    return { ok, verdict: ok ? "valid" : checks.length > 0 && checks.every((c) => c.ok || c.not_tied) ? "not_tied" : "not_valid", checks };
  };
  const d = input as Partial<PaymentDossier>;
  const shaped = isObj(d) && d.format === DOSSIER_FORMAT && isObj(d.payment) && isObj(d.terms) && isObj(d.terms.terms) && typeof d.terms.sha256 === "string" && Array.isArray(d.approvals) && isObj(d.audit) && Array.isArray(d.audit.rows);
  if (!add("format", shaped, shaped ? DOSSIER_FORMAT : `not a ${DOSSIER_FORMAT} dossier (a field is missing or of the wrong type)`)) return done();
  const D = d as PaymentDossier;

  // 1. The terms: their canonical JSON hashes to the hash filed, approved and signed.
  try {
    const h = createHash("sha256").update(canonicalTerms(D.terms.terms)).digest("hex");
    add("terms hash", h === D.terms.sha256, h === D.terms.sha256 ? `the terms hash to ${h}` : `the terms hash to ${h}, not to ${D.terms.sha256}: the terms were changed`);
  } catch (e) { add("terms hash", false, (e as Error).message); }
  // The payment block a person reads first is what those terms say, by the derivation that wrote it (paymentOfTerms).
  const said = paymentOfTerms(String(D.payment.kind), D.terms.terms);
  const differs = (Object.keys(said) as (keyof typeof said)[]).filter((k) => D.payment[k] !== said[k]);
  add("payment block", differs.length === 0, differs.length ? differs.map((k) => `${k} is ${JSON.stringify(D.payment[k] ?? null)}, the terms say ${JSON.stringify(said[k])}`).join("; ") : `${said.currency} ${said.amount} to ${said.payee}, as the terms say`);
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
  const approval = D.approvals.find((a) => a.decision === "APPROVED");
  if (n === 0) add("signatures", D.approvals.every((a) => a.method !== "passkey"), D.approvals.some((a) => a.method === "passkey") ? `a passkey approval without its signed assertion${D.signature?.by === "batch" ? `: it says the signature is over batch ${String(D.signature.signed_in)}; check that batch's own dossier, and that its signed terms list this payment with this hash` : ""}`
    : `no passkey signature in this dossier (${approval ? (approval.method === "policy" ? "approved by the CFO's policy" : `the approval on record was made by ${approval.method}, which signs nothing`) : D.approvals.length ? "the payment was rejected" : "not approved yet"})`);
  // Whether the approval stands, as Purser judged it when the dossier was made (signature.verifies: the execution
  // guard's check, a payment that has begun by the rules it was approved under). Someone
  // who can write the ledger's file can add an approval row and its audit row, and the company's key then signs what its
  // ledger says (found 24 Dec 2026). So an approval that does not stand, or a payment carried on without one, is never ok.
  const carriedOn = NEEDS_APPROVAL.has(D.payment.status);
  if (approval || carriedOn) {
    const said = isObj(D.signature) ? D.signature : null;
    const stands = approval !== undefined && said?.verifies === true && (approval.method === "passkey" || approval.method === "policy");
    add("approval stands", stands, stands ? `approved by ${approval.method === "policy" ? "the CFO's policy" : "passkey"}, and the approval stood when this dossier was made`
      : !approval ? `the payment is ${D.payment.status}, but the dossier holds no approval of it`
      : said?.verifies === true ? `approved by ${approval.method}: only a passkey or the CFO's policy approves a payment`
      : `the approval on record does not stand: ${typeof said?.detail === "string" ? said.detail : "the dossier does not say that it does"}`);
  }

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
  // P14-002: rows of two companies in one dossier, whichever way each was chained.
  if (!rowsBad) { const f = foreignRow(rows.map((r) => ({ seq: r.seq, payload_json: jcs(r.payload as Json) }))); if (f) rowsBad = `row ${f.seq}: ${f.reason}`; }
  add("audit rows", !rowsBad && rows.length > 0, rowsBad ?? (rows.length ? `${rows.length} rows, each hashing to its row_hash` : "no audit rows"));
  // A batch and its lines name each other: the row that approves these terms, not the first one of the others.
  const approvals = rows.filter((r) => r.event === "proposal.approved" || r.event === "proposal.within_limit");
  const approvedRow = approvals.find((r) => r.payload.terms_sha256 === D.terms.sha256) ?? approvals[0];
  if (D.approvals.some((a) => a.decision === "APPROVED")) {
    const ok = !!approvedRow && approvedRow.payload.terms_sha256 === D.terms.sha256;
    add("approval in the log", ok, ok ? `row ${approvedRow!.seq} records the approval of these terms` : "no audit row records the approval of these terms");
  }

  // 4. Whose paper it is: the company's key, pinned by the reader, signed the whole dossier (src/dossier/signature.ts).
  let pins: { ed: string[]; pq: string[] };
  try { pins = splitTrusted((o.trusted ?? []).map(normalisePublicKey)); } catch (e) { add("pinned key", false, `a pinned key is not a public key: ${(e as Error).message}`); return done(); }
  const pinned = pins.ed.length + pins.pq.length > 0;
  const cp = D.audit.checkpoint;
  const s = checkCompanySignature(D, isObj(cp) ? cp : null);
  // Whose key comes first: another key than the pinned one is a fault, whether or not its ML-DSA half can be checked here.
  const theirs = "publicKey" in s && pins.ed.includes(s.publicKey) && (pins.pq.length === 0 || (s.pqPublicKey !== null && pins.pq.includes(s.pqPublicKey)));
  if (s.state === "bad") add("company signature", false, s.detail);
  else if (s.state === "none") untied("company signature", s.detail);
  else if (pinned && !theirs) add("company signature", false, `signed by key ${s.keyId}, which is not a pinned key (${pins.ed.map(keyIdOf).join(", ") || "no Ed25519 key pinned"})`);
  else if (s.state === "unchecked") checks.push({ check: "company signature", ok: false, detail: s.detail, not_tied: true, unchecked: true });
  else if (!pinned) untied("company signature", `${s.detail}, but whose key that is, is not checked: pass --trust with the key the company gave you`);
  else add("company signature", true, `${s.detail}: the pinned key`);
  const vouched = checks.at(-1)!.ok;

  // 5. The checkpoint: its signature, its key, and whether the listed rows are under it. They are when they run, row by
  // row with their bodies, on to the row whose hash the checkpoint signed; else only the company's signature says so.
  if (!isObj(cp)) { untied("checkpoint", "no signed checkpoint in this dossier: its rows rest on their own hashes alone"); return done(); }
  // The checkpoint exactly as it was signed: without what the dossier added beside it.
  const { signature_valid: _s, covers_rows: _c, matches_ledger: matches, ...signed } = cp;
  // Without the ML-DSA library here a hybrid one is held to its Ed25519 half, and the check stays open.
  const halfOnly = levelOfScheme(cp.sig_scheme) !== null && !pqAvailable();
  let sig: boolean;
  try { sig = !isIntent(signed as Checkpoint) && signatureFailure(signed as Checkpoint, halfOnly) === null; } catch { sig = false; }
  const chain = D.audit.chain;
  const maxSeq = rows.at(-1)?.seq ?? 0;
  const run = rows.length > 0 && rows.every((r, i) => i === 0 || r.seq === rows[i - 1]!.seq + 1) && maxSeq === cp.entries;
  const fault = !sig ? "the checkpoint's signature does not verify"
    : pinned && !pins.ed.includes(cp.public_key) ? `the checkpoint is signed by key ${cp.key_id}, which is not a trusted key`
    : !isObj(chain) || !chain.ok ? "the dossier says the ledger's own hash chain did not verify when it was read"
    : matches === false || chain.rows < cp.entries || (chain.rows === cp.entries && chain.head !== cp.head) || rows.some((r) => r.seq === cp.entries && r.row_hash !== cp.head) ? "the checkpoint's head is not the chain's"
    : null;
  const named = `checkpoint ${cp.n} (rows 1 to ${cp.entries}, head ${String(cp.head).slice(0, 16)}…)`;
  if (fault) add("checkpoint", false, fault);
  else if (!pinned) untied("checkpoint", `${named} is signed by key ${cp.key_id}, which is not pinned: pass --trust`);
  else if (halfOnly) checks.push({ check: "checkpoint", ok: false, detail: `${named}: its Ed25519 half verifies, but its ML-DSA half was NOT checked: ${PQ_LIBRARY} is not installed here`, not_tied: true, unchecked: true });
  else if (run) add("checkpoint", true, `${named} is genuine (trusted key ${cp.key_id}), and the listed rows run unbroken to it`);
  else if (vouched) add("checkpoint", true, `${named} is genuine (trusted key ${cp.key_id}); the rows listed are this payment's only${maxSeq > cp.entries ? `, row ${maxSeq} written after that checkpoint` : ""}, and the company's signature on this dossier vouches for them`);
  else untied("checkpoint", `${named} is genuine (trusted key ${cp.key_id}), but these rows are not shown to be under it: it can be copied beside any rows`);
  return done();
}
