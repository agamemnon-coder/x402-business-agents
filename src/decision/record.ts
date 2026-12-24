// "Who decided this" (24 Dec 2026): one plain record per payment, for the day somebody asks who is to blame. What was read
// and by what, what was proposed, which checks ran with which result and which release of the code, which limit applied and
// who set it when, who signed or that nobody did, and what the bank answered.
//
// It is worked out from the audit rows in the file and the terms that were hashed, and from nothing else: decisionOf is a
// pure function of the file, so whoever holds the file works it out again and compares (src/dossier/verify.ts, check "who
// decided"). A fact the rows do not hold is null, and every page writes null as "not recorded"; nothing is filled in.
// The file is the payment's dossier (src/dossier/dossier.ts) with two parts added: `limit_rows`, the audit rows of the
// limit itself, and `decision`. An older reader that knows the dossier only still checks it as before.
//
// Texts of a supplier, a model or a person stay texts: nothing here is an instruction, and nothing here approves or pays.

import type { DB } from "../db/open.js";
import { MAX_ROWS, paymentDossier, type DossierAuditRow, type PaymentDossier } from "../dossier/dossier.js";
import { ALONE_EVENTS, ALONE_KEY, DEFAULT_LABELS, SYSTEM_DEFAULT, validLimit, WITHIN_LIMIT } from "../lib/aloneRule.js";

export const DECISION_FORMAT = "purser.payment-decision/v1";
const PRACTICE_ON = "practice.limit_on", PRACTICE_OFF = "practice.limit_off";

/** What was read from one document. `by`: Purser's own code, an AI model, or a structured e-invoice; null: not recorded. */
export interface ReadLine { invoice_id: string; by: "code" | "model" | "e_invoice" | null; reader: string | null; vendor: string | null; invoice_no: string | null; total: string | null; currency: string | null; source: string | null; at: string; row: number }
/** One look at the invoice or the payment. `release`: the commit the checks ran at; null: not recorded. */
export interface CheckLine { who: "code" | "model"; name: string; of: string; result: string | null; findings: { code: string; level: string }[]; reason: string | null; release: string | null; at: string; row: number }
export interface LimitLine {
  /** none: the rows show that no limit was in force. not_recorded: a limit was used, and its own row is not in the file. */
  state: "set" | "none" | "not_recorded";
  amount: string | null; currency: string | null;
  how: "signed" | "practice" | "test_default" | null;
  set_by: string | null; set_at: string | null; change: string | null; rows: number[];
}
export interface DecidedLine {
  /** code: within the limit, nobody signed. person: signed. rejected: a person refused it. open: no decision in the rows. */
  by: "code" | "person" | "rejected" | "open";
  who: string | null; method: string | null; rule: string | null; policy_version: number | null; release: string | null; at: string | null; rows: number[];
}
/** What a person did to the invoice or the payment before it was decided, in the row's own words: who, and which fields. */
export interface PersonLine { what: string; of: string; by: string | null; note: string | null; fields: { field: string; from: string | null; to: string | null }[]; at: string; row: number }
/** `own_bank`: a line of the company's own bank statement, or (FILE_MADE) the file a person took to that bank. */
export interface BankLine { from: "rail" | "own_bank"; transfer: string; status: string | null; why: string | null; at: string; row: number }

export interface PaymentDecision {
  format: typeof DECISION_FORMAT;
  payment: { proposal_id: string; payee: string | null; amount: string | null; currency: string | null; reference: string | null; terms_sha256: string };
  read: ReadLine[];
  proposed: { by: string | null; policy_version: number | null; at: string; row: number } | null;
  checked: CheckLine[];
  people: PersonLine[];
  limit: LimitLine;
  decided: DecidedLine;
  bank: BankLine[];
  /** The questions this file has no answer to, by name: what a page lists as "not recorded". */
  not_recorded: string[];
}

export interface DecisionFile extends PaymentDossier { limit_rows: DossierAuditRow[]; decision: PaymentDecision }

const text = (v: unknown, max = 400): string | null => (typeof v === "string" && v.trim() ? v.slice(0, max) : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : null);
/** The status of a bank file that was made: what the bank did with it is said only by its statement. */
export const FILE_MADE = "file_made";
const MODEL = /^(claude|anthropic|gpt|o\d|gemini|mistral|llama|@cf\/)/i;

function findingsOf(v: unknown): { code: string; level: string }[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((f: unknown) => {
    const o = f as { code?: unknown; level?: unknown } | null, code = text(o?.code, 80), level = text(o?.level, 20);
    return code && level ? [{ code, level }] : [];
  });
}

/** A check that held or refused the payment, by the row's own name. A row that is in neither list is still in the file. */
const HELD = new Set(["ap.clone_held", "ap.direct_debit_held", "ap.ai_hold", "hub.gate_refused", "execution.blocked", "approval.too_late", "proposal.failed", "proposal.expired", "proposal.needs_reapproval",
  "transfer.refused", "transfer.held_before_create", "transfer.retry_stopped", "transfer.row_conflict", "transfer.payee_unconfirmed", "transfer.left_open"]);
/** What only a person does: a correction, the end of a hold, a finding cleared, another booking. */
const BY_PERSON = new Set(["ap.corrected", "ap.hold_cleared", "ap.duplicate_cleared", "ap.words_released", "ap.clone_released", "ap.clone_hold_released", "ap.credit_accepted", "ap.do_not_pay", "ap.read_again_asked", "ap.withdrawn", "ap.negotiated",
  "payment.hold_released", "payout.hold_released", "transfer.closed_unsent"]);
const BANK_SAID = /^bank_statement\.(?!imported$)[a-z_]+$/;

/** Rows that say it failed, ran out or raised an alarm: they held nothing, so they are not called held. */
const FAILED = new Set(["proposal.failed", "proposal.expired", "transfer.row_conflict", "transfer.payee_unconfirmed", "transfer.left_open"]);

const last = <T>(xs: readonly T[]): T | undefined => xs[xs.length - 1];

/** The limit in force just before `before`, from its own rows. */
function limitOf(rows: readonly DossierAuditRow[], before: number, used: string | null): LimitLine {
  const none: LimitLine = { state: used ? "not_recorded" : "none", amount: null, currency: null, how: null, set_by: null, set_at: null, change: null, rows: [] };
  const own = last(rows.filter((r) => r.seq < before && r.subject === ALONE_KEY && ALONE_EVENTS.includes(r.event)));
  const switched = last(rows.filter((r) => r.seq < before && (r.event === PRACTICE_ON || r.event === PRACTICE_OFF)));
  let line: LimitLine | null = null;
  if (own?.event === "policy.changed" && validLimit(own.payload.to)) {
    const change = text(own.payload.proposal_id, 80);
    const signed = last(rows.filter((r) => r.seq < own.seq && r.event === "proposal.approved" && r.subject === change && r.payload.method === "passkey"));
    // A limit counts only when a person signed it (src/policy/aloneLimit.ts); without that row nobody is named.
    if (change && signed) line = { state: "set", amount: own.payload.to, currency: "EUR", how: "signed", set_by: text(signed.payload.approver, 200), set_at: signed.ts, change, rows: [signed.seq, own.seq] };
  } else if (own?.event === SYSTEM_DEFAULT && validLimit(own.payload.value) && DEFAULT_LABELS.includes(String(own.payload.label))) {
    line = { state: "set", amount: own.payload.value, currency: "EUR", how: "test_default", set_by: null, set_at: own.ts, change: null, rows: [own.seq] };
  }
  if (!line && switched?.event === PRACTICE_ON && (!own || own.seq < switched.seq)) {
    line = { state: "set", amount: text(switched.payload.amount, 20), currency: text(switched.payload.currency, 3), how: "practice", set_by: text(switched.payload.approver, 200), set_at: switched.ts, change: null, rows: [switched.seq] };
  }
  // The payment names the limit it was held to. Rows that say another one do not explain it, so they are not offered.
  if (line && used && `${line.currency} ${line.amount}` !== used) return none;
  return line ?? none;
}

/** The record, worked out from the file's own rows and terms. Pure: the verifier runs exactly this. */
export function decisionOf(d: Pick<PaymentDossier, "terms" | "audit">, limitRows: readonly DossierAuditRow[]): PaymentDecision {
  const t = d.terms.terms, id = text(t.proposal_id, 80) ?? "", rows = [...d.audit.rows].sort((a, b) => a.seq - b.seq);
  const mine = rows.filter((r) => r.subject === id);

  const read = rows.filter((r) => r.event === "ap.received").map((r): ReadLine => {
    const p = r.payload, by = text(p.read_by, 120);
    return {
      invoice_id: r.subject ?? "", by: !by || by === "none" ? null : by === "parser" ? "code" : MODEL.test(by) ? "model" : "e_invoice", reader: by === "none" ? null : by,
      vendor: text(p.vendor, 200), invoice_no: text(p.invoice_no, 120), total: text(p.total, 20), currency: text(p.currency, 3), source: text(p.source, 40), at: r.ts, row: r.seq,
    };
  });

  const created = mine.find((r) => r.event === "proposal.created");
  const proposed = created ? { by: text(created.actor, 120), policy_version: int(created.payload.policy_version), at: created.ts, row: created.seq } : null;

  const checked = rows.flatMap((r): CheckLine[] => {
    const p = r.payload, base = { of: r.subject ?? "", release: text(p.checks_release, 40), at: r.ts, row: r.seq };
    if (r.event === "ap.received") return [{ who: "code", name: "invoice_checks", result: text(p.status, 40), findings: findingsOf(p.findings), reason: null, ...base }];
    if (r.event === "ap.checker_decided") {
      const byModel = p.source === "claude";
      return [{ who: byModel ? "model" : "code", name: "checker", result: text(p.outcome, 40), findings: findingsOf(p.code_findings), reason: text(p.reason), ...base }];
    }
    if (r.event === WITHIN_LIMIT) return [{ who: "code", name: "limit_check", result: "within_limit", findings: [], reason: text(p.rule), ...base }];
    // A check that kept the payment from being paid alone, or refused it: its own words.
    if (/^(payment|payout|guard|execution|sanctions)\..*(held|hold|refused|blocked)$/.test(r.event) || HELD.has(r.event)) {
      const why = Array.isArray(p.reasons) ? p.reasons.map(String).join("; ") : p.reason;
      return [{ who: "code", name: r.event, result: FAILED.has(r.event) ? "failed" : "held", findings: [], reason: text(why), ...base }];
    }
    return [];
  });

  const people = rows.filter((r) => BY_PERSON.has(r.event)).map((r): PersonLine => {
    const p = r.payload, fields = Array.isArray(p.fields) ? p.fields.flatMap((x: unknown) => { const f = x as { field?: unknown; from?: unknown; to?: unknown } | null, field = text(f?.field, 80); return field ? [{ field, from: text(f?.from, 200), to: text(f?.to, 200) }] : []; }) : [];
    return { what: r.event, of: r.subject ?? "", by: text(p.by, 200), note: text(p.note ?? p.reason ?? p.why ?? p.how), fields, at: r.ts, row: r.seq };
  });

  const decision = last(mine.filter((r) => ["proposal.approved", "proposal.rejected", WITHIN_LIMIT].includes(r.event)));
  const first = mine.filter((r) => r.event === "proposal.cosigned").map((r) => r.seq);
  const p = decision?.payload ?? {};
  const decided: DecidedLine = !decision
    ? { by: "open", who: null, method: null, rule: null, policy_version: null, release: null, at: null, rows: [] }
    : {
      by: decision.event === WITHIN_LIMIT ? "code" : decision.event === "proposal.rejected" ? "rejected" : "person",
      who: decision.event === WITHIN_LIMIT ? null : text(p.approver, 300), method: text(p.method, 40), rule: text(p.rule),
      policy_version: int(p.policy_version), release: text(p.checks_release, 40), at: decision.ts, rows: [...first, decision.seq],
    };
  const limit = limitOf([...limitRows].sort((a, b) => a.seq - b.seq), decision?.seq ?? Number.MAX_SAFE_INTEGER, decision?.event === WITHIN_LIMIT ? text(p.limit, 40) : null);

  // The rail's own answers (an adopted transfer is one found at the rail after its first answer was lost), and what the
  // company's own bank statement says. A file made for the bank is no answer of the bank's: FILE_MADE does not count as one.
  const bank = rows.flatMap((r): BankLine[] => {
    const base = { transfer: r.subject ?? "", at: r.ts, row: r.seq };
    if (["transfer.created", "transfer.adopted", "transfer.status"].includes(r.event)) return [{ from: "rail", status: text(r.payload.status, 40), why: text(r.payload.reason ?? r.payload.failure_reason), ...base }];
    if (r.event === "bank_file.filed") return [{ from: "own_bank", status: FILE_MADE, why: null, ...base }];
    if (BANK_SAID.test(r.event)) return [{ from: "own_bank", status: r.event.slice("bank_statement.".length), why: text(r.payload.return_reason) ?? text(r.payload.detail), ...base }];
    return [];
  });

  const not_recorded = [
    ...(!read.length || read.some((r) => !r.by) ? ["reader"] : []),
    ...(!proposed ? ["proposer"] : []),
    ...(!checked.some((c) => c.name === "invoice_checks") ? ["checks"] : []),
    ...(checked.some((c) => c.name !== "checker" && !c.release) ? ["checks_release"] : []),
    ...(limit.state === "not_recorded" ? ["limit"] : limit.state === "set" && !limit.set_by && limit.how !== "test_default" ? ["limit_set_by"] : []),
    ...(decided.by === "person" && !decided.who ? ["signer"] : []),
    ...(decided.by !== "open" && decided.by !== "rejected" && !bank.some((b) => b.status !== FILE_MADE) ? ["bank"] : []),
    // A hold for a possible copy whose end this file does not hold (before 24 Dec 2026 its end did not name the payment).
    ...(rows.some((r) => r.event === "ap.clone_held" && decided.by !== "open" && !rows.some((e) => e.event === "ap.clone_hold_released" && e.subject === r.subject)) ? ["hold_end"] : []),
    ...(people.some((x) => !x.by) ? ["person"] : []),
    // The file holds the first rows only: a later decision or answer may be missing from it.
    ...(rows.length >= MAX_ROWS ? ["later_rows"] : []),
  ];
  return {
    format: DECISION_FORMAT,
    payment: { proposal_id: id, payee: text(t.beneficiary_name, 200) ?? text(t.vendor, 200), amount: text(t.amount, 20), currency: text(t.currency, 3), reference: text(t.reference, 200), terms_sha256: d.terms.sha256 },
    read, proposed, checked, people, limit, decided, bank, not_recorded,
  };
}

type Raw = { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string; prev_hash: string; row_hash: string };
const asRow = (r: Raw): DossierAuditRow => ({ seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, subject: r.subject, payload: JSON.parse(r.payload_json) as Record<string, unknown>, prev_hash: r.prev_hash, row_hash: r.row_hash });

/** The audit rows of the limit that stood before `before`: the last one that set it, who signed that change, and the practice switch. */
export function limitRowsOf(db: DB, before: number): DossierAuditRow[] {
  const COLS = "SELECT seq, ts, actor, event, subject, payload_json, prev_hash, row_hash FROM audit_log";
  const own = db.prepare(`${COLS} WHERE event IN (${ALONE_EVENTS.map(() => "?").join(", ")}) AND subject = ? AND seq < ? ORDER BY seq DESC LIMIT 1`).get(...ALONE_EVENTS, ALONE_KEY, before) as Raw | undefined;
  const switched = db.prepare(`${COLS} WHERE event IN (?, ?) AND seq < ? ORDER BY seq DESC LIMIT 1`).get(PRACTICE_ON, PRACTICE_OFF, before) as Raw | undefined;
  const rows = [own, switched].filter((r): r is Raw => !!r).map(asRow);
  const change = own && rows[0]!.payload.proposal_id;
  if (own && typeof change === "string") {
    rows.push(...(db.prepare(`${COLS} WHERE subject = ? AND event IN ('proposal.cosigned', 'proposal.approved') AND seq < ? ORDER BY seq LIMIT 10`).all(change, own.seq) as Raw[]).map(asRow));
  }
  return rows.sort((a, b) => a.seq - b.seq);
}

/** The file of one payment, or null when this ledger holds no such payment. Reads only. */
export function decisionFile(db: DB, id: string, now = new Date()): DecisionFile | null {
  const d = paymentDossier(db, id, now);
  if (!d) return null;
  const decided = last(d.audit.rows.filter((r) => r.subject === d.payment.proposal_id && ["proposal.approved", "proposal.rejected", WITHIN_LIMIT].includes(r.event)));
  const limit_rows = limitRowsOf(db, decided?.seq ?? Number.MAX_SAFE_INTEGER);
  return { ...d, limit_rows, decision: decisionOf(d, limit_rows) };
}
