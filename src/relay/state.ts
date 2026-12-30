// What the runner pushes to the relay Worker whenever the ledger changes (tier 2 item 5): the dashboard snapshot,
// and for the phone each waiting proposal's exact canonical terms (the phone hashes them itself), the pinned
// passkey, and an open enrolment window. Nothing in it can approve or move money: no key, no code, no token.

import { deviceBoundOn, enrolledAsSynced } from "../policy/deviceBound.js";
import { passkeyOwnersOn } from "../config/agents.js";
import { earlierRead, fourEyes } from "../policy/fourEyes.js";
import { signedTwoPeople, twoPeopleWhy } from "../policy/usualAmount.js";
import { createHash, createHmac } from "node:crypto";
import { buildSnapshot, parseReview, PAYEE_NAMES, policySimulation, type Pending, type Snapshot } from "../dashboard/snapshot.js";
import type { DB } from "../db/open.js";
import { canonicalTerms, type Terms } from "../lib/terms.js";
import { openWindow } from "../passkey/ledger.js";
import { currentPolicy, type PolicyEntry } from "../policy/rules.js";
import { pickLang, type Lang } from "../ui/i18n.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { spcTermsOf, type SpcTerms } from "../passkey/spc.js";
import { browserConfirmRequired } from "../policy/browserConfirmed.js";
import { cloneHoldWarnings } from "../policy/cloneHold.js";
import { BATCH_KIND, batchLinesOf } from "../policy/batchLines.js";
import { creditWarnings } from "../policy/creditHold.js";
import { creditNamed } from "../ap/fraudFacts.js";
import { directDebitWarnings } from "../policy/debitHold.js";

export interface RelayProposal {
  proposal_id: string;
  kind: string;
  /** Proposals with the same group are alternatives (price options); the phone shows them side by side. */
  group: string;
  /** The canonical JSON whose SHA-256 is terms_sha256. The phone shows what it parses from this, and only this. */
  canonical: string;
  terms_sha256: string;
  expires_at: string;
  created_by: string;
  created_at: string;
  review: Pending["review"];
  /** Planted instructions code found in this proposal's documents (review N5): shown on the phone as a warning. */
  warnings: string[];
  /** A batch only: the same for each of its lines, by the line's proposal id (its own documents and holds); absent when there is none. */
  line_warnings?: Record<string, string[]>;
  /** E1: present when this proposal needs two different people; who has approved it so far. */
  four_eyes?: { approved_by: string[]; why?: string };
  /**
   * With the agents on: the Treasury agent's recommendation for a price-rise option, advisory like the Opus review
   * (code accepted its plan; the CFO decides). Absent when code made the plan.
   */
  agent_advice?: { agent: string; model: string | null; recommends: boolean; text: string; verdict?: string };
  /**
   * A policy change only: what would have happened had it been in force over the last 30 days (src/policy/simulate.ts,
   * a read-only replay). Signed by the runner with the rest of the state; never part of the terms the passkey signs.
   */
  simulation?: string;
  /**
   * Secure Payment Confirmation (src/passkey/spc.ts): what the browser's own dialog must show for these terms (payee,
   * currency, amount, instrument name), computed by the runner from the signed terms, and `required` when the company's
   * rule (approval.browser_confirmed_eur) refuses a plain passkey signature for it. Absent for terms the browser cannot
   * show as one payment. Signed with the state; the runner checks what the browser signed against the terms either way.
   */
  spc?: SpcTerms & { required?: true };
}

export interface RelayEnrolment {
  window_id: string;
  challenge: string;
  user_id: string;
  user_name: string;
  /**
   * Lets the relay refuse a wrong code early; the runner checks the code again itself. HMAC-SHA256 keyed by the relay
   * token over the code's SHA-256: without the token, the 40-bit code cannot be brute-forced from this (M3).
   */
  code_mac: string;
  rp_id: string;
  expires_at: string;
  /**
   * On-chain owner signing is on (KIT11_PASSKEY_OWNERS): every passkey is an owner of the company's smart account, which
   * takes ES256 (P-256) keys only, so the enrolment page asks for ES256 alone (#578). The runner refuses any other key
   * itself; this only keeps a phone from making one it cannot use.
   */
  es256_only?: true;
}

export interface RelayState {
  version: 1;
  generated_at: string;
  snapshot: Snapshot;
  approvals: {
    proposals: RelayProposal[];
    /** Lower-case address to the name the ledger knows it by; shown beside the address, never instead of it. */
    names: Record<string, string>;
    /** device_bound (30 Nov, src/policy/deviceBound.ts): only when on, so the relay's sign-in refuses a synced passkey too; `synced` then marks one enrolled as such. */
    passkey: { rp_id: string; credentials: { id: string; label: string; enrolled_at: string; public_key?: { x: string; y: string }; synced?: true }[]; device_bound?: true };
    /** The CFO policy as it is now, for the phone's editor (it builds changes from these values). */
    policy: PolicyEntry[];
    /** The ledger's last audit row: signed with the rest, so the phone refuses an older set replayed (review N4). */
    ledger_seq: number;
    /**
     * The company's language for the phone's payables pages (screenshot pass, 9 November). Outside the signed part
     * (src/relay/sign.ts signedPart): it only picks the words a page is written in, never what is signed.
     */
    language?: Lang;
  };
  enrolment: RelayEnrolment | null;
}

/** The company's language: the settings row ui.language (as the payables pages read it), else PURSER_LANGUAGE, else Dutch. */
function companyLanguage(db: DB): Lang {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'ui.language'").get() as { value: string } | undefined;
  return pickLang(row?.value, process.env.PURSER_LANGUAGE);
}

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

type PRow = { proposal_id: string; kind: string; terms_json: string; terms_sha256: string; created_by: string; explanation: string | null; evidence_json: string | null; expires_at: string; created_at: string };

/** Planted lines code found, by the SHA-256 of the document they were in. */
function plantedByDocument(db: DB): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of db.prepare("SELECT payload_json FROM audit_log WHERE event = 'document.injection_flagged' ORDER BY seq").all() as { payload_json: string }[]) {
    try {
      const p = JSON.parse(r.payload_json) as { document_sha256?: string; findings?: { excerpt?: string }[] };
      const first = p.findings?.[0]?.excerpt;
      if (p.document_sha256 && first && !out.has(p.document_sha256)) out.set(p.document_sha256, first);
    } catch { /* not ours to fix here */ }
  }
  return out;
}

/**
 * The phone gets at most this many waiting proposals: policy changes (the emergency stop among them) first, then the
 * oldest. A flood of proposals can then never push the state over the relay's size limit and hide the stop.
 */
export const MAX_RELAY_PROPOSALS = 50;

export function buildRelayState(db: DB, cfg: { rpId: string; label?: string; relayToken: string; mfa?: boolean }, now = new Date()): RelayState {
  // A payment in a waiting batch is signed with its batch (src/policy/batch.ts), never on its own: only the batch is listed.
  const rows = db.prepare(`SELECT * FROM proposals p WHERE p.status = 'PENDING_APPROVAL' AND p.expires_at > ?
    AND NOT EXISTS (SELECT 1 FROM batch_lines b JOIN proposals bp ON bp.proposal_id = b.batch_id WHERE b.proposal_id = p.proposal_id AND bp.status = 'PENDING_APPROVAL')
    ORDER BY p.kind != 'policy_change', p.created_at, p.proposal_id LIMIT ${MAX_RELAY_PROPOSALS}`).all(now.toISOString()) as PRow[];
  const planted = plantedByDocument(db);
  // The Treasury agent's last plan (with the agents on): which option it recommends, and its advice in its own words.
  const plans = (db.prepare("SELECT ts, payload_json FROM audit_log WHERE event = 'price_rise.plan' ORDER BY seq").all() as { ts: string; payload_json: string }[])
    .map((r) => ({ ts: r.ts, p: JSON.parse(r.payload_json) as { source?: string; model?: string; recommended?: string; advice?: string } }))
    .filter((x) => x.p.source === "claude" && (x.p.recommended === "A" || x.p.recommended === "B"));
  const adviceFor = (createdAt: string, option: unknown) => {
    const plan = plans.filter((x) => x.ts <= createdAt).at(-1);
    if (!plan || typeof option !== "string") return undefined;
    return { agent: "Treasury agent", model: plan.p.model ?? null, recommends: plan.p.recommended === option, text: String(plan.p.advice ?? "").slice(0, 600) };
  };
  const timingFor = (id: string): RelayProposal["agent_advice"] => {
    const r = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'licence.timing_advised' AND subject = ? ORDER BY seq DESC LIMIT 1").get(id) as { payload_json: string } | undefined;
    if (!r) return undefined;
    const a = JSON.parse(r.payload_json) as { timing?: string; date?: string | null; reason?: string; model?: string | null };
    return { agent: "Treasury agent", model: a.model ?? null, recommends: a.timing === "pay_now", text: String(a.reason ?? "").slice(0, 600), verdict: a.timing === "pay_now" ? "advises paying now" : `advises waiting until ${String(a.date ?? "")}` };
  };
  const plantedIn = (p: { evidence_json: string | null; terms_json: string }): string[] => {
    try {
      const e: unknown = JSON.parse(p.evidence_json ?? "null") ?? (JSON.parse(p.terms_json) as { evidence?: unknown }).evidence;
      return (Array.isArray(e) ? e as { sha256?: string }[] : []).flatMap((x) => (x.sha256 && planted.has(x.sha256)
        ? [`Code found a line aimed at the AI in the document behind this proposal, and ignored it: "${planted.get(x.sha256)}"`] : []));
    } catch { return []; }
  };
  // The bills a credit note may mean, read once for all that wait (src/policy/creditHold.ts).
  const named = creditNamed(db);
  const lineWarnings = (p: PRow): Record<string, string[]> | null => {
    if (p.kind !== BATCH_KIND) return null;
    const out = batchLinesOf(db, p.proposal_id).map((l): [string, string[]] => {
      const q = db.prepare("SELECT evidence_json, terms_json FROM proposals WHERE proposal_id = ?").get(l.proposal_id) as { evidence_json: string | null; terms_json: string } | undefined;
      return [l.proposal_id, [...(q ? plantedIn(q) : []), ...cloneHoldWarnings(db, l.proposal_id), ...creditWarnings(db, l.proposal_id, named).map((f) => f.detail)]];
    }).filter(([, w]) => w.length);
    return out.length ? Object.fromEntries(out) : null;
  };
  // One reading of the earlier payments for all that wait (src/policy/fourEyes.ts).
  const seen = earlierRead();
  const proposals: RelayProposal[] = rows.filter((p) => Date.parse(p.expires_at) > now.getTime()).map((p) => {
    const warnings = [...plantedIn(p),
    // Round 7: an invoice this pays held as a possible copy of another supplier's (src/policy/cloneHold.ts).
    ...cloneHoldWarnings(db, p.proposal_id),
    // A bill its supplier collects itself (src/policy/debitHold.ts).
    ...directDebitWarnings(db, p.proposal_id),
    // A credit note that names it and came after it was filed (src/policy/creditHold.ts); a batch says it at the line.
    ...(p.kind === BATCH_KIND ? [] : creditWarnings(db, p.proposal_id, named).map((f) => f.detail))];
    let canonical = p.terms_json;
    let group = p.proposal_id;
    let advice: RelayProposal["agent_advice"];
    let spc: RelayProposal["spc"];
    try {
      const terms = JSON.parse(p.terms_json) as Terms;
      canonical = canonicalTerms(terms);
      const shown = spcTermsOf(p.kind, terms);
      if (shown) spc = { ...shown, ...(browserConfirmRequired(db, p) ? { required: true as const } : {}) };
      // Price options are proposed together and change the same mandates in the same steps.
      if (p.kind === "mandate_replace") {
        group = `mandate_replace:${sha256(JSON.stringify(terms.steps ?? null)).slice(0, 16)}`;
        advice = adviceFor(p.created_at, terms.option);
      }
      // Block 5.3: the Treasury agent's advice on when to pay this invoice (advisory; the terms are code's).
      if (p.kind === "invoice_payment") advice = timingFor(p.proposal_id);
    } catch {
      // Unreadable terms go out as stored: the phone's own hash check fails and it refuses to sign them.
    }
    const twoPeople = fourEyes(db, p, undefined, now, { seen });
    // 30 Nov: an amount far above what the payee is usually paid, read live because its terms do not say so (filed
    // before the rule, or before the CFO tightened it): why, in the runner's signed words. Signed terms say it themselves.
    let unusual: string | null = null;
    try { if (twoPeople && !signedTwoPeople(JSON.parse(p.terms_json) as { two_people?: unknown })) unusual = twoPeopleWhy(db, p, undefined, now, seen); } catch { /* unreadable terms: the phone refuses them */ }
    return {
      proposal_id: p.proposal_id, kind: p.kind, group, canonical, terms_sha256: p.terms_sha256, expires_at: p.expires_at,
      created_by: p.created_by, created_at: p.created_at, review: parseReview(p.explanation), warnings,
      ...((w) => (w ? { line_warnings: w } : {}))(lineWarnings(p)),
      ...(advice ? { agent_advice: advice } : {}),
      ...(spc ? { spc } : {}),
      ...policySimulation(db, p, now),
      ...(twoPeople ? { four_eyes: { approved_by: (db.prepare("SELECT person FROM cosignatures WHERE proposal_id = ? ORDER BY created_at").all(p.proposal_id) as { person: string }[]).map((x) => x.person), ...(unusual ? { why: unusual } : {}) } } : {}),
    };
  });

  const names: Record<string, string> = {};
  for (const a of db.prepare("SELECT address, role FROM metal_accounts").all() as { address: string; role: string }[]) {
    const name = PAYEE_NAMES[a.role];
    if (name) names[a.address.toLowerCase()] = name;
  }
  const rowsP = db.prepare("SELECT credential_id AS id, label, enrolled_at, public_key, registration_json FROM passkeys WHERE status = 'ACTIVE' AND rp_id = ? ORDER BY enrolled_at")
    .all(cfg.rpId) as { id: string; label: string; enrolled_at: string; public_key: string; registration_json: string }[];
  // D20: with MFA on, each passkey's public key (public, never a secret) so the Worker can verify a sign-in itself.
  // Where approval keys must be device-bound, a key enrolled as synced is marked: it does not sign in, whatever it signs later.
  const deviceBound = deviceBoundOn(db);
  const credentials = rowsP.map(({ public_key, registration_json, ...row }) => {
    const c = deviceBound && enrolledAsSynced(registration_json) ? { ...row, synced: true as const } : row;
    const xy = cfg.mfa ? es256XY(public_key) : null;
    return xy ? { ...c, public_key: xy } : c;
  });
  const w = openWindow(db, now);
  return {
    version: 1,
    generated_at: now.toISOString(),
    snapshot: buildSnapshot(db, now),
    approvals: {
      proposals, names, passkey: { rp_id: cfg.rpId, credentials, ...(deviceBound ? { device_bound: true as const } : {}) }, policy: currentPolicy(db),
      ledger_seq: (db.prepare("SELECT MAX(seq) AS n FROM audit_log").get() as { n: number | null }).n ?? 0,
      language: companyLanguage(db),
    },
    // The code's check is made under the relay token: without one no enrolment leaves the runner.
    enrolment: w && cfg.relayToken && w.rp_id === cfg.rpId
      ? { window_id: w.window_id, challenge: w.challenge, user_id: w.user_id, user_name: cfg.label ?? "max", code_mac: createHmac("sha256", cfg.relayToken).update(w.code_sha256).digest("hex"), rp_id: w.rp_id, expires_at: w.expires_at, ...(passkeyOwnersOn() ? { es256_only: true as const } : {}) }
      : null,
  };
}

/** Changes only when the ledger does: the build time is left out, so an idle runner pushes nothing new. */
export function stateHash(s: RelayState): string {
  // Moments and ages change every second without anything happening; the alarms themselves still count.
  const h = s.snapshot.health;
  const health = h ? { ...h, at: null, metrics: { ...h.metrics, reconcile_age_seconds: null } } : h;
  return sha256(JSON.stringify({ ...s, generated_at: null, snapshot: { ...s.snapshot, generated_at: null, health } }));
}

/** An ES256 passkey's public key (COSE, as stored) as its x and y, base64url; null for any other kind. */
export function es256XY(cose: string): { x: string; y: string } | null {
  try {
    const m = isoCBOR.decodeFirst<Map<number, number | Uint8Array>>(Buffer.from(cose, "base64url"));
    if (m.get(1) !== 2 || m.get(-1) !== 1) return null;
    return { x: Buffer.from(m.get(-2) as Uint8Array).toString("base64url"), y: Buffer.from(m.get(-3) as Uint8Array).toString("base64url") };
  } catch {
    return null;
  }
}
