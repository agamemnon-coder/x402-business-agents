// The proof bundle of one /try payment (src/proof/bundle.ts says what it holds and what checks it), made by the engine
// from what it already has at the pay route: the stored terms, the credential the browser sent, the company's
// passkey (its public key and rpId), the decision, and the ledger. Only a test company's (the hands-on demo's).
// 4 Dec: countersigned by the engine with the company's audit checkpoint key pair, Ed25519 and ML-DSA-65
// (src/proof/bundleSignature.ts), when its checkpoints are on; else it goes unsigned, labelled so by the checks.

import { LEDGER_TENANT } from "../lib/ledgerTag.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import type { DB } from "../db/open.js";
import { ledgerRows, type LedgerEntry } from "../ledger/core.js";
import { canonicalTerms, termsHash, type Terms } from "../lib/terms.js";
import type { PasskeyRow } from "../passkey/ledger.js";
import { legAssertionsFor, legById } from "../passkey/pqLeg.js";
import { CHALLENGE_SCHEME } from "../lib/challengeDomain.js";
import { PROOF_FORMAT, type ProofBundle, type ProofLedgerEntry } from "../proof/bundle.js";
import { signProofBundle } from "../proof/bundleSignature.js";
import { storedChain } from "../ap2/store.js";
import { checkpointSigner, checkpointStore, signerForChain, type CheckpointSigner } from "../audit/checkpointer.js";
import { aiProvenanceBundle, ledgerTenant } from "../provenance/aiRecords.js";

const B64U = /^[A-Za-z0-9_-]{1,8192}$/;
/** At most this many of the invoice's entries travel in the file. */
const ENTRIES_MAX = 12;

export const PROOF_NOTE = "A /try test company: test money only, nothing real moved. Check this file on /verify or with npm run verify-bundle -- <file>.";

/** The credential's four fields, when it has their shape; nothing else from it travels (no user handle). */
function assertionOf(credential: unknown): ProofBundle["assertion"] | null {
  const c = credential as { id?: unknown; response?: { authenticatorData?: unknown; clientDataJSON?: unknown; signature?: unknown } } | null;
  const r = c && typeof c === "object" ? c.response : undefined;
  const f = [c?.id, r?.authenticatorData, r?.clientDataJSON, r?.signature];
  if (!f.every((x) => typeof x === "string" && B64U.test(x))) return null;
  return { credential_id: f[0] as string, authenticatorData: f[1] as string, clientDataJSON: f[2] as string, signature: f[3] as string };
}

/** The signature of the post-quantum key bound to this passkey over the signed terms, when the approval had one (src/passkey/pqLeg.ts). */
function pqApprovalOf(db: DB, proposalId: string, sha: string, passkey: PasskeyRow): ProofBundle["pq_approval"] | null {
  const pq = assertionOf(legAssertionsFor(db, proposalId, sha, [passkey.credential_id])[0]);
  const leg = pq ? legById(db, pq.credential_id) : null;
  return pq && leg && leg.partner_credential_id === passkey.credential_id ? { ...pq, public_key: { format: "cose", cose: leg.public_key, alg: leg.alg } } : null;
}

/** COSE's alg (key 3) of the stored key: -7 is ES256, -257 RS256, -48/-49/-50 ML-DSA-44/65/87 (RFC 9964). */
function coseAlg(cose: string): number | null {
  try {
    const m = isoCBOR.decodeFirst<Map<number, unknown>>(new Uint8Array(Buffer.from(cose, "base64url")));
    const alg = m instanceof Map ? m.get(3) : undefined;
    return typeof alg === "number" ? alg : null;
  } catch {
    return null;
  }
}

/**
 * The payment's own entries, matched on exact keys (never a substring): the invoice's (ap-accrual|<id>, ap-…|<id>), the
 * transfer's (transfer|<the signed transfer_request_id>|…) and its conversion's (fx|<conversion id>|…).
 */
function paymentEntries(rows: LedgerEntry[], m: { invoiceId: string | null; transferRequestId: string | null; conversionId: string | null }): ProofLedgerEntry[] {
  const mine = (key: string | null) => {
    if (!key) return false;
    const [kind, id] = key.split("|");
    if (kind?.startsWith("ap-")) return !!m.invoiceId && id === m.invoiceId;
    if (kind === "transfer") return !!m.transferRequestId && id === m.transferRequestId;
    if (kind === "fx") return !!m.conversionId && id === m.conversionId;
    return false;
  };
  return rows.filter((e) => mine(e.source_key)).slice(-ENTRIES_MAX) as ProofLedgerEntry[];
}

export interface ProofInput {
  proposalId: string;
  stored: Record<string, unknown>;
  sent: Record<string, unknown>;
  credential: unknown;
  passkey: PasskeyRow | null;
  decision: ProofBundle["decision"];
  now: Date;
}

/** The bundle, or null when there is nothing a reader could check (no passkey, or a credential of another shape). */
export function proofBundle(db: DB, p: ProofInput): ProofBundle | null {
  const assertion = assertionOf(p.credential);
  if (!assertion || !p.passkey) return null;
  const canonical = canonicalTerms(p.stored as unknown as Terms);
  const sha = termsHash(p.stored as unknown as Terms);
  const invoice = db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ?").get(p.proposalId) as { id: string } | undefined;
  const rows = ledgerRows(db);
  const conv = (p.stored as { conversion?: { request_id?: unknown } | null }).conversion;
  const conversionId = conv && typeof conv.request_id === "string"
    ? (db.prepare("SELECT conversion_id FROM fx_conversions WHERE request_id = ?").get(conv.request_id) as { conversion_id: string } | undefined)?.conversion_id ?? null : null;
  const transferRequestId = typeof p.stored.transfer_request_id === "string" ? p.stored.transfer_request_id : null;
  const asked = sha === termsHash(p.sent as unknown as Terms) ? undefined
    : { terms: p.sent, canonical: canonicalTerms(p.sent as unknown as Terms), sha256: termsHash(p.sent as unknown as Terms) };
  const negotiated = invoice ? db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.negotiated' AND subject = ? ORDER BY seq DESC LIMIT 1").get(invoice.id) as { payload_json: string } | undefined : undefined;
  // What was negotiated, without the row's own mark of whose log it is (src/lib/ledgerTag.ts).
  const negotiation = negotiated ? Object.fromEntries(Object.entries(JSON.parse(negotiated.payload_json) as object).filter(([k]) => k !== LEDGER_TENANT)) as unknown as NonNullable<ProofBundle["negotiation"]> : undefined;
  const chain = storedChain(db, p.proposalId);
  // The AI provenance of the invoice it pays (docs/security/ai-provenance.md), when the ledger shows an AI step or holds a record.
  const aiProvenance = (() => { try { return aiProvenanceBundle(db, p.proposalId, ledgerTenant(db)); } catch { return null; } })();
  const pqApproval = pqApprovalOf(db, p.proposalId, sha, p.passkey);
  const bundle: ProofBundle = {
    format: PROOF_FORMAT, note: PROOF_NOTE, made_at: p.now.toISOString(), proposal_id: p.proposalId, challenge_scheme: CHALLENGE_SCHEME,
    terms: p.stored, canonical, terms_sha256: sha, rp_id: p.passkey.rp_id, origin: p.passkey.origin, assertion,
    public_key: { format: "cose", cose: p.passkey.public_key, alg: coseAlg(p.passkey.public_key) },
    ...(pqApproval ? { pq_approval: pqApproval } : {}),
    decision: p.decision,
    ...(asked ? { asked } : {}),
    ...(negotiation ? { negotiation } : {}),
    // AP2 (docs/security/agent-attestation.md): the payment's mandate chain, when one was filed (read with SQL only).
    ...(chain ? { ap2: chain } : {}),
    ...(aiProvenance ? { ai_provenance: aiProvenance } : {}),
    ledger: { entries: paymentEntries(rows, { invoiceId: invoice?.id ?? null, transferRequestId, conversionId }), head: rows.length ? rows[rows.length - 1]!.entry_hash : null, count: rows.length },
  };
  // This company's key (its host's, in Purser Cloud): a broken or absent one signs nothing, and the bundle says so.
  let signer: CheckpointSigner | null;
  try { signer = checkpointSigner(db); if (signer) signer = signerForChain(signer, checkpointStore(db).read()); } catch { signer = null; }
  return signer ? signProofBundle(bundle, signer) : bundle;
}
