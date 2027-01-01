// What a company's engine did, as a page may show it while it happens: one event per audit row, in the row's order.
// The audit log itself holds more than a page should carry (a reading with the supplier's IBAN, hashes, whole model
// outputs), so nothing passes by default: each event on the list below names the few fields it shows (a model, where a
// reading came from, a status, finding codes, an amount and its currency, a request id, a cost in micro-USD). An event
// that is not on the list says that it happened and when, and nothing else: no fields and no subject.
//
// The agents' events (claude.asking, agent.*, ap.checker_decided, ap.payer_proposed, claude.capped) are described for
// the page in docs/engine-events.md. Every text among them is masked (masked()): no IBAN, key or full account number.
//
// The list is read from the audit( calls of what the engine host runs: src/ap, src/claude, src/passkey,
// src/policy/approvals.ts, src/executors (the payment executors), src/payouts, src/vault and the treasury's seed
// (src/agents/euroBill.ts). src/ledger writes no audit rows.
import { SILENT_AGENT } from "../lib/noProposal.js";
import { reviewIsAi } from "../lib/aiMark.js";
import { hideAccounts, type Own, type Place } from "../lib/personalData.js";


export interface EngineEvent {
  seq: number;
  ts: string;
  actor: string;
  event: string;
  subject: string | null;
  /** Plain values; two are not: a list of codes (ap.checks), and what was read of an invoice (claude.read `fields`). */
  fields: Record<string, string | number | boolean | null | string[] | Record<string, string>>;
}

/** An audit row as the ledger keeps it (src/audit/log.ts); the chain's hashes are not needed here. */
export interface EventRow { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string }

type Payload = Record<string, unknown>;
type Pick = (p: Payload) => Record<string, unknown>;

/** These fields of the payload, as they are. */
const copy = (...keys: string[]): Pick => (p) => Object.fromEntries(keys.map((k) => [k, p[k]]));
/** Nothing but the event itself and its subject. */
const NONE: Pick = () => ({});
/** "EUR 13.40", as the executors write an amount, in its two parts. */
const money = (v: unknown): { amount?: string; currency?: string } => {
  const m = typeof v === "string" ? /^([A-Z]{3}) (-?\d+(?:\.\d+)?)$/.exec(v) : null;
  return m ? { amount: m[2], currency: m[1] } : {};
};
/** The codes of what the checks found, in one text ("possible_duplicate,total_mismatch"); never a finding's words. */
const codes = (v: unknown): string | undefined =>
  Array.isArray(v) ? v.map((f) => (typeof f === "object" && f !== null ? (f as { code?: unknown }).code : undefined)).filter((c): c is string => typeof c === "string").join(",") : undefined;
/**
 * A text a page may show: every IBAN and every run of 8 or more digits (an account number, not an invoice number's), however it is spaced, cut to its last four
 * ("****3000"), anything that looks like an API key or a bearer token removed, at most `max` characters.
 */
export function masked(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const last4 = (m: string) => `****${m.replace(/[^A-Za-z0-9]/g, "").slice(-4)}`;
  // Separators as people and PDFs write them: spaces (also non-breaking or doubled), hyphens, dots.
  const IBANS: readonly RegExp[] = [
    // An IBAN with letters among its digits (28 Dec 2026: Italy, San Marino, Malta, France), written whole, or in groups of four: with nine digits or more.
    /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gi, /\b[A-Z]{2}\d{2}(?:[\s.-]{1,3}[A-Z0-9]{4}){2,7}(?:[\s.-]{1,3}[A-Z0-9]{1,3})?\b/gi,
    // An IBAN: country, check digits, an optional four-letter bank code, then digits (never running on into a word).
    /\b[A-Z]{2}\d{2}[\s.-]*(?:[A-Z]{4}[\s.-]*)?\d(?:[\s.-]*\d){6,29}\b/gi];
  // An account number: 8 or more digits; a date (2026-11-16, 16.11.2026, 16-11-2026) is not one.
  // An invoice number's digits (BTX-2026-21-87668997, right after letters and a dash or slash) are not one either
  // (jury run, 15 Nov: the Checker's line read "BTX-****8997").
  const NUMBER = /\b\d(?:[\s.-]*\d){7,}\b/g, at = (m: RegExpMatchArray): Place => ({ start: m.index!, end: m.index! + m[0].length });
  const none = (m: string, before: string): boolean => /^(\d{4}-\d{2}-\d{2}|\d{2}[.-]\d{2}[.-]\d{4})$/.test(m) || /[A-Za-z][-/]$/.test(before);
  const own = [...IBANS.map((re, i): Own => (t) => [...t.matchAll(re)].filter((m) => i === 2 || (m[0].match(/\d/g) ?? []).length >= 9).map(at)), (t: string) => [...t.matchAll(NUMBER)].filter((m) => !none(m[0], t.slice(Math.max(0, m.index - 2), m.index))).map(at)];
  const out = hideAccounts(v, last4, own)
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/\b(Bearer)\s+\S+/gi, "$1 [redacted]");
  if (out.length <= max) return out;
  // Cut at the last word boundary that fits, never inside a word (try-fixes, 13 Nov: quotes ended mid-word).
  const cut = out.slice(0, max - 1);
  const space = cut.search(/\s\S*$/);
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:]+$/, "")}…`;
}
/** The first sentence of a text, masked, at most `max` characters. A dot after a capital ("B.V. is", "GmbH. ") never ends it
 * (round 4, 14 Nov: a reason was cut at "B.V."); a sentence that runs on is cut at a word, with "…". */
/** How many fields a tool's input has (never their names or values); undefined when it is no object. */
const inputKeys = (v: unknown): number | undefined => (v && typeof v === "object" && !Array.isArray(v) ? Math.min(Object.keys(v).length, 99) : undefined);
/** A list of whole milliseconds as one text ("812,640"), at most 12 entries. */
const msList = (v: unknown): string | undefined =>
  Array.isArray(v) && v.length && v.every((x) => Number.isSafeInteger(x) && (x as number) >= 0) ? v.slice(0, 12).join(",") : undefined;
const firstSentence = (v: unknown, max: number): string | undefined => {
  const m = masked(v, 10_000);
  return m === undefined ? undefined : masked(m.split(/(?<=[a-z0-9%)"'”][.!?])\s+(?=[A-Z0-9"“(])/)[0], max);
};
/** The last of a run's request ids (the call that gave the answer): an Anthropic request id, nothing else. */
const lastRequest = (v: unknown): string | undefined => {
  const last = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").at(-1) : undefined;
  return last && /^[\w-]{1,80}$/.test(last) ? last : undefined;
};
/** Why Claude was not asked (src/engine/budget.ts): one of these words, nothing else. */
const CAPPED = new Set(["switch_off", "no_key", "action_budget", "company_cap", "pool_day_cap", "address_cap", "all_time_cap", "busy", "pilot_allowance", "company_off"]);
/** The document an event is about, as the subjects of its reader's rows name it: the first 16 of its SHA-256. */
const doc = (v: unknown): string | undefined => (typeof v === "string" && /^[0-9a-f]{64}$/.test(v) ? v.slice(0, 16) : undefined);
/** A count, or milliseconds: a whole number from 0. */
const whole = (v: unknown): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
/** Tokens in (what was read from and written to the cache counted, as GET /v1/sandbox/claude does) and out; absent when no call was billed. */
const tokens = (v: unknown): { in?: number; out?: number } => {
  const u = (v && typeof v === "object" ? v : {}) as Payload, got = ["input", "cache_read", "cache_write"].map((k) => whole(u[k]) ?? 0).reduce((a, b) => a + b, 0), out = whole(u.output) ?? 0;
  return got + out > 0 ? { in: got, out } : {};
};
/** The lists and the readings made here, of parts held to their form: the only values of an event that are not plain. */
const made = new WeakSet<object>();
const ours = <T extends object>(v: T): T => { made.add(v); return v; };
/** Finding codes, or a check's: short names code gives, never a sentence. */
const list = (v: unknown): string[] | undefined => (Array.isArray(v) ? ours([...new Set(v.filter((x): x is string => typeof x === "string" && /^[A-Za-z][A-Za-z_.-]{1,39}$/.test(x)))].slice(0, 40)) : undefined);
/** A VAT number in its country's own form (at most 14 characters, shorter than any IBAN); masked() would take a German one for the start of an IBAN. */
const VAT = /^(?:ATU\d{8}|BE[01]\d{9}|BG\d{9,10}|CY\d{8}[A-Z]|CZ\d{8,10}|DE\d{9}|DK\d{8}|(?:EE|EL|GR|PT)\d{9}|ES[A-Z0-9]\d{7}[A-Z0-9]|(?:FI|HU|LU|MT|SI)\d{8}|FR[A-Z0-9]{2}\d{9}|(?:HR|IT|LV)\d{11}|IE\d[A-Z0-9]\d{5}[A-Z]{1,2}|LT(?:\d{9}|\d{12})|NL\d{9}B\d{2}|(?:PL|SK)\d{10}|RO\d{2,10}|SE\d{12}|GB(?:\d{9}|\d{12}))$/;
/**
 * What was read of an invoice, field by field (28 Dec 2026): only a row whose output has an invoice's shape (never a label or
 * a note, which are words), only these fields, each held to its own form or masked. The account is its last four, always.
 */
const READ_TEXT = { vendor: 80, invoice_no: 40, reference: 60 } as const;
function readFields(output: unknown): Record<string, string> | undefined {
  if (!output || typeof output !== "object" || Array.isArray(output)) return undefined;
  const o = output as Payload, out: Record<string, string> = {}, text = (k: string) => (typeof o[k] === "string" ? (o[k] as string).replace(/[\p{C}\s]+/gu, " ").trim() : "");
  if (!["vendor", "invoice_no", "total", "iban"].every((k) => typeof o[k] === "string")) return undefined;
  const keep = (k: string, v: string | undefined) => { if (v) out[k] = v; };
  for (const [k, max] of Object.entries(READ_TEXT)) keep(k, masked(text(k), max));
  const vat = text("vat_id").replace(/[\s.-]/g, "").toUpperCase();
  keep("vat_id", VAT.test(vat) ? vat : masked(text("vat_id"), 40));
  for (const k of ["issue_date", "due_date"]) if (/^\d{4}-\d{2}-\d{2}$/.test(text(k))) keep(k, text(k));
  if (/^[A-Z]{3}$/.test(text("currency"))) keep("currency", text("currency"));
  // An amount below ten million as it was read; anything longer could be an account number, so it is masked like one.
  for (const k of ["subtotal", "tax", "total"]) keep(k, /^-?\d{1,7}(?:\.\d{1,2})?$/.test(text(k)) ? text(k) : masked(text(k), 24));
  keep("iban", text("iban").replace(/[^A-Za-z0-9]/g, "").slice(-4));
  if (/^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(text("bic"))) keep("bic", text("bic"));
  return ours(out);
}
const transfer: Pick = (p) => ({ ...money(p.amount), status: p.status, request_id: p.request_id });
const conversion: Pick = (p) => ({ ...money(p.buy), request_id: p.request_id });
const fee: Pick = (p) => money(p.fee);

const EVENTS: Record<string, Pick> = {
  // Payables (src/ap): a document comes in, is read and checked, and its invoice moves from status to status.
  // 18 Dec 2026: where it came from (upload, email, api…), one word, so the console can say "new invoice by mail".
  // 22 Dec 2026: an unread PDF read again has a second row. The console opens a card for each row that names its source, so
  // that one says read_again instead: one invoice, one card (the audit row itself keeps the source).
  "ap.received": (p) => ({ doc: doc(p.doc_sha256), ms: whole(p.ms), status: p.status, read_by: p.read_by, amount: p.total, currency: p.currency, findings: codes(p.findings), read_again: p.read_again === true ? true : undefined, practice: p.practice === true ? true : undefined,
    source: p.read_again !== true && typeof p.source === "string" && /^[a-z_]{1,20}$/.test(p.source) ? p.source : undefined }),
  // 28 Dec 2026: a document taken in, before anything is asked of anyone; and what code's own checks said of it.
  "ap.filed": (p) => ({ doc: doc(p.doc_sha256), key: typeof p.key === "string" && /^[A-Za-z0-9_.:-]{1,120}$/.test(p.key) ? p.key : undefined, pages: whole(p.pages), words: whole(p.words), bytes: whole(p.bytes), ms: whole(p.ms) }),
  "ap.checks": (p) => ({ doc: doc(p.doc_sha256), passed: list(p.passed), failed: list(p.failed), noted: list(p.noted), ms: whole(p.ms) }),
  "ap.status": (p) => ({ status: p.to, from: p.from, proposal_id: p.proposal_id }),
  "ap.paid_elsewhere": copy("how"),
  "ap.paid_elsewhere_reopened": copy("how"),
  "ap.duplicate_document": copy("invoice_id"),
  "ap.duplicate_cleared": NONE,
  // 22 Dec 2026: which fields a person changed, by name; never what they said before or after.
  "ap.corrected": (p) => ({ fields: Array.isArray(p.fields) ? p.fields.map((f) => (f as { field?: unknown } | null)?.field).filter((x): x is string => typeof x === "string" && /^[a-z_]{1,30}$/.test(x)).join(",") : undefined, typed: p.typed === true ? true : undefined }),
  "ap.read_again_asked": NONE,
  // How a bill is booked, changed by a person: that it changed, and the month it lands in; who and why stay in the audit log.
  "ap.booking_changed": copy("posts_in"),
  // A person's change was refused and nothing changed. Not `ap.booking_refused`, which is an alarm: a paid payout that is not
  // what the CFO signed, so it is not booked as paid (src/ap/pay.ts).
  "ap.booking_change_refused": NONE,
  "ap.booking_refused": NONE,
  "ap.credit_accepted": (p) => money(p.amount),
  // `by`: whose model (claude), or code. Code's note stands at once; the model's, when it comes, is a second row (28 Dec 2026).
  "ap.review_note": (p) => ({ status: p.status, by: typeof p.by === "string" ? (reviewIsAi(p.by) ? p.by.split(":")[0] : "code") : undefined }),
  "ap.reading_not_used": copy("model"),
  "ap.reading_escalated": copy("model"),
  "ap.scan_read": copy("model", "pages", "readings"),
  "ap.hidden_text": NONE,
  "ap.read_resumed": NONE,
  "ap.read_again": copy("try", "of"),
  "ap.check_again": copy("try", "of"),
  "ap.sink_failed": NONE,
  "ap.attachment_refused": NONE,
  "ap.file_quarantined": NONE,
  "ap.quarantine_released": copy("invoice_id"),
  "ap.quarantine_deleted": NONE,
  "ap.quarantine_kept": NONE,
  "ap.email_attachments_capped": NONE,
  "ap.email_without_pdf": NONE,
  "ap.einvoice_beside_pdf": copy("invoice_id"),
  "payee.add_requested": copy("currency"),
  "payee.add_verified": NONE,
  "payee.add_closed": NONE,
  "payee.adopted": NONE,
  "payee.added": copy("currency"),
  "payee.test_account_one_signs": NONE,
  "payee.test_account_one_ended": NONE,
  // Claude (src/claude): which model, whether its answer or the fallback was used, the request and its cost.
  "claude.read": (p) => ({ source: "claude", model: p.model, request_id: p.request_id, cost_usd_micros: p.cost_usd_micros, ...tokens(p.usage), ms: whole(p.latency_ms), fields: readFields(p.output) }),
  // 21 Nov 2026: a call Claude answered but whose answer was not used still cost: its request id and cost, when it had them.
  "claude.fallback": (p) => ({ source: "fallback", model: p.model, request_id: p.request_id, cost_usd_micros: p.cost_usd_micros, ...tokens(p.usage), ms: whole(p.latency_ms), fields: readFields(p.output) }),
  "claude.rejected": copy("model"),
  "document.injection_flagged": NONE,
  // A call on its way: written just before it is sent (by the reader with its role, by an agent with its turn). It says
  // a call was sent, to which model; never the prompt, never what the answer will be.
  "claude.asking": copy("agent", "role", "model", "turn"),
  // Claude was not asked, and why (a switch, no key, or a cap): code read and decided instead.
  "claude.capped": (p) => ({ reason: typeof p.reason === "string" && CAPPED.has(p.reason) ? p.reason : undefined }),
  // The product's agents (src/agents/loop.ts on branch ap-agents-1112): a tool's name and the first sentence of what it
  // answered, the model's words, a nudge, and the run's outcome. A tool's input is never shown.
  // 15 Nov (/try's agent trace): how many fields the input has (0 for the Checker's six lookups, which take none; never
  // a name or a value), and whether code refused the call.
  "agent.tool": (p) => ({
    agent: p.agent, role: p.role, tool: p.tool, turn: p.turn, model: p.model, request_id: p.request_id, ms: p.ms, answer: firstSentence(p.result, 160),
    inputs: inputKeys(p.input), refused: typeof p.blocked_by === "string" && p.blocked_by ? true : undefined,
  }),
  "agent.said": (p) => ({ agent: p.agent, turn: p.turn, model: p.model, text: masked(p.text, 600) }),
  "agent.nudged": (p) => ({ agent: p.agent, reason: masked(p.reason, 160) }),
  // 15 Nov: each Claude call's own time in ms, in turn order ("812,640"), from the run's measurement (claude_ms).
  "agent.run": (p) => ({ ...copy("agent", "role", "model", "status", "turns", "cost_usd_micros", "latency_ms")(p), request_id: lastRequest(p.request_ids), claude_ms: msList(p.claude_ms), ...tokens(p.tokens), ms: whole(p.latency_ms) }),
  // The agents' decisions (src/ap/checkerAgent.ts, src/ap/coderAgent.ts, src/ap/payerAgent.ts; task A6): who decided,
  // the agent's one-line reason (masked, its first sentence), what code required, enforced or overrode, and the request
  // that gave the answer. The codes of code's findings, never their words; never the payment's terms.
  "ap.checker_decided": (p) => ({
    ...copy("source", "model", "action", "outcome", "overridden", "overridden_by", "code_requires", "code_rule")(p), codes: codes(p.code_findings),
    reason: firstSentence(p.reason, 160), enforced: firstSentence(p.why, 160), request_id: lastRequest(p.request_ids),
    // 15 Nov (jury): how many concerns the agent itself named (its findings: a count, never their words), so /try can
    // say "no concerns found" only when the agent found none.
    concerns: Array.isArray(p.agent_findings) ? p.agent_findings.length : undefined,
    // 15 Nov: the always-pay script on the same case (src/ap/checkerAgent.ts scriptOn): code's outcome and its rule.
    script_outcome: typeof p.script_outcome === "string" ? p.script_outcome : undefined, script_overridden_by: typeof p.script_overridden_by === "string" ? p.script_overridden_by : undefined,
  }),
  "ap.coded": (p) => {
    const lines = Array.isArray(p.lines) ? (p.lines as { account?: unknown; vat_code?: unknown; cost_centre?: unknown }[]) : [];
    const first = lines[0] ?? {};
    // The agent's own call: the origin's (its answer was used) or the one code refused (set_by).
    const origin = typeof p.origin === "object" && p.origin !== null ? (p.origin as { request_id?: unknown; model?: unknown; set_by?: { request_id?: unknown; model?: unknown } }) : {};
    const agent = origin.set_by && typeof origin.set_by === "object" ? origin.set_by : origin;
    return {
      source: p.source, model: p.model, agent_model: p.overridden_by && typeof agent.model === "string" ? agent.model : undefined, status: p.status, lines: lines.length, refused: firstSentence(p.refused_because, 160),
      account: typeof first.account === "string" ? first.account : undefined, vat_code: typeof first.vat_code === "string" ? first.vat_code : undefined,
      // The foreign code the books set on a line the Coder left without one (src/ap/coderAgent.ts store).
      books_vat_code: p.books_vat_code === "PF_DE19" ? "PF_DE19" : undefined,
      // The rate of VAT left without a code, a whole percent (src/ap/coderAgent.ts store).
      uncoded_vat_pct: Number.isSafeInteger(p.uncoded_vat_pct) && (p.uncoded_vat_pct as number) > 0 && (p.uncoded_vat_pct as number) < 100 ? p.uncoded_vat_pct : undefined,
      cost_centre: typeof first.cost_centre === "string" ? first.cost_centre : undefined, overridden_by: p.overridden_by,
      reason: firstSentence(p.reason, 160), request_id: typeof agent.request_id === "string" ? agent.request_id : undefined,
    };
  },
  "ap.payer_proposed": (p) => ({
    ...copy("source", "model", "rail", "pay_on", "pay_currency", "outcome", "overridden", "overridden_by")(p),
    reason: firstSentence(p.reason, 160), request_id: lastRequest(p.request_ids),
    // In the cloud engine the agent proposes within code's plan: when it is held or off the plan, code's plan stands.
    plan_stands: p.plan_stands === true ? true : undefined,
    // Speed (13 Nov): the agent proposed while the invoice was filed, on this same case; Pay used that answer, enforced again.
    early: p.early === true ? true : undefined,
    enforced: p.plan_stands === true ? masked(`${firstSentence(p.plan_stands_why, 110) ?? "off the plan"}; code's own plan goes to the CFO's Face ID`, 200) : firstSentence(p.why, 160),
  }),
  // 21 Nov: a payment within the limit to pay alone that went to the CFO instead (src/ap/pay.ts payAlone): who did not
  // say pay (code, checker, payer, cash, limit) and why, masked, so a page and a recorded walk can say it.
  "ap.alone_declined": (p) => ({ by: typeof p.by === "string" ? p.by : undefined, why: masked(p.why, 240), silent: typeof p.why === "string" && Object.hasOwn(SILENT_AGENT, p.why) ? SILENT_AGENT[p.why] : undefined }),
  // The passkey (src/passkey).
  "passkey.enrolment_opened": NONE,
  "passkey.pending": NONE,
  "passkey.enrolled": NONE,
  "passkey.revoked": NONE,
  "passkey.refused": NONE,
  "passkey.enrol_refused": NONE,
  "passkey.enrol_conflict": NONE,
  // 21 Dec 2026: the post-quantum key's signature verified and kept beside the passkey's for this proposal
  // (src/passkey/pqLeg.ts recordPqAssertion): the trial's note says "and a post-quantum key" only from this record.
  "pq_leg.signed": NONE,
  // Proposals and approvals (src/policy/approvals.ts).
  "proposal.created": copy("kind"),
  "proposal.approved": copy("method"),
  // 16 Nov: a payment within the CFO's limit to pay alone, approved by code (src/policy/approvals.ts approveWithinLimit): the limit.
  "proposal.within_limit": copy("method", "limit"),
  // 23 Dec 2026: the practice limit of a sandbox company, switched on and off by who approves (src/policy/practiceAlone.ts).
  "practice.limit_on": copy("amount", "currency"),
  "practice.limit_off": NONE,
  "proposal.rejected": copy("method"),
  "proposal.cosigned": copy("method"),
  "proposal.executing": NONE,
  "proposal.executed": copy("status"),
  "proposal.failed": NONE,
  "proposal.expired": NONE,
  // 22 Dec 2026: closed after it failed, nothing about it had changed: the line says that instead.
  "proposal.needs_reapproval": (p) => ({ after_failure: p.from === "FAILED" ? true : undefined }),
  // 30 Nov (layer 4): an approved payment the CFO cancelled before it ran (src/policy/approvals.ts cancelApproved).
  "proposal.cancelled": copy("by", "not_before"),
  "proposal.superseded": NONE,
  "approval.too_late": NONE,
  // A CFO policy change applied (src/executors/policyChange.ts): which setting, from what to what. The emergency stop
  // (key freeze, src/policy/emergencyStop.ts) pulled and lifted shows here.
  "policy.changed": copy("key", "from", "to"),
  // A practice copy (src/lib/practiceCopy.ts), and the two ways out of a hold (src/ap/holdClearance.ts): who, never their words.
  "ap.practice_copy": copy("of"),
  "ap.do_not_pay": copy("by"),
  "ap.hold_cleared": copy("by", "clearance_id"),
  "ap.hold_clearance_ended": copy("clearance_id", "why"),
  "ap.checker_word_ended": copy("action", "after", "against_now"),
  // A person's stop of all payments (src/policy/personStop.ts): who set it; lifted by which signed change.
  "person_stop.set": copy("by"),
  "person_stop.kept": NONE,
  "person_stop.lifted": copy("proposal_id"),
  "hub.gate_refused": NONE,
  // The payment on the rails (src/executors, src/payouts, the treasury's seed).
  "treasury.seeded": copy("amount", "currency"),
  "invoice.escalated": NONE,
  "invoice.fraud_suspected": NONE,
  "fx.rate_checked": NONE,
  // /try's live FX quote (cloud/src/engine/liveFx.ts): the Airwallex sandbox's quote the terms carry, or why the
  // recorded rate was used instead (a fixed code).
  "airwallex.quote": copy("quote_id", "client_rate", "valid_to"),
  // /try's sandbox payout (cloud/src/engine/livePayout.ts): the Airwallex sandbox transfer of a signed payment, or why not.
  "airwallex.transfer": (p) => ({ transfer_id: p.transfer_id, status: p.status, ...money(p.amount) }),
  // The visitor's "Sandbox: move to PAID": the sandbox's own simulation of that transfer, not a payment.
  "airwallex.simulated": copy("transfer_id", "status"),
  "airwallex.payout_skipped": (p) => ({ reason: typeof p.reason === "string" && /^[a-z_]{1,20}$/.test(p.reason) ? p.reason : undefined }),
  "airwallex.unavailable": (p) => ({ reason: typeof p.reason === "string" && /^[a-z_]{1,20}$/.test(p.reason) ? p.reason : undefined, client_rate: p.client_rate }),
  "fx.converted": conversion,
  "fx.adopted": conversion,
  "transfer.created": transfer,
  "transfer.adopted": transfer,
  "transfer.status": copy("status"),
  "transfer.awaiting_airwallex_approval": copy("status"),
  "transfer.fee": fee,
  "transfer.fee_over_reserve": fee,
  "transfer.fee_over_ceiling": fee,
  "transfer.refused": (p) => ({ ...money(p.amount), request_id: p.request_id }),
  "transfer.ambiguous": NONE,
  "transfer.left_open": NONE,
  "transfer.ledger_behind": NONE,
  "transfer.retry": NONE,
  "transfer.retry_stopped": NONE,
  "transfer.held_before_create": NONE,
  "transfer.payee_unconfirmed": NONE,
  "transfer.row_conflict": NONE,
  "transfer.follow_failed": NONE,
  "transfer.follow_refused": NONE,
  "transfer.terms_changed_at_airwallex": NONE,
  "transfer.refused_at_airwallex": NONE,
  "transfer.refusal_ended_at_airwallex": NONE,
  "transfer.left_to_follow_up": NONE,
  "transfer.not_at_bank": NONE,
  "transfer.never_sent": NONE,
  "transfer.closed_with_batch": NONE,
  "transfer.found_after_close": NONE,
  "transfer.maybe_paid_twice": NONE,
  // A file for the company's own bank (src/payouts/bankFile.ts) and what its statement said of it (statementRecon.ts):
  // which payment, and the bank's booking day. Never an account, a remittance text or an amount.
  "bank_file.account_set": NONE,
  "bank_file.submitting": copy("proposal_id"),
  "bank_file.filed": copy("proposal_id"),
  "bank_file.downloaded": copy("proposal_id"),
  "bank_file.thrown_away": copy("proposal_id"),
  "bank_statement.after_thrown_away": copy("proposal_id", "booking_date"),
  "bank_statement.booked": copy("proposal_id", "booking_date"),
  "bank_statement.pending": copy("proposal_id", "booking_date"),
  "bank_statement.returned": copy("proposal_id", "booking_date"),
  "bank_statement.amount_mismatch": copy("proposal_id", "booking_date"),
  "bank_statement.currency_mismatch": copy("proposal_id", "booking_date"),
  "bank_statement.unknown_end_to_end_id": copy("proposal_id", "booking_date"),
  "bank_statement.duplicate_booking": copy("proposal_id", "booking_date"),
  "bank_statement.iban_mismatch": copy("proposal_id", "booking_date"),
  "bank_statement.return_reversed": copy("proposal_id", "booking_date"),
  "bank_statement.booked_before_file": copy("proposal_id", "booking_date"),
  "bank_statement.conflicting_restatement": copy("proposal_id", "booking_date"),
  "bank_statement.imported": copy("lines"),
  "bank_statement.check_cleared": copy("proposal_id", "answer"),
  "bank_statement.refused": NONE,
  "platform_fee.taken": (p) => money(p.amount),
  "platform_fee.not_taken": NONE,
  "platform_fee.open": NONE,
  "platform_fee.mismatch": NONE,
  "platform_fee.void": NONE,
  "batch.partly_paid": copy("paid", "of"),
  "batch.line_removed": NONE,
  // The archive (src/vault).
  "vault.filed": copy("files", "corrections"),
  "vault.failed": NONE,
};

const isValue = (v: unknown): v is string | number | boolean | null => v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean";

/** The two that are not plain, and only as list() and readFields() made them: an object out of a payload never passes. */
const isMore = (v: unknown): v is string[] | Record<string, string> => typeof v === "object" && v !== null && made.has(v);

/** An audit row as a page may show it: the event's own short list of fields, and only values that are plain. */
export function publicEvent(row: EventRow): EngineEvent {
  // What the readers of the sandbox on Azure write is shown as Claude's rows are, under their own name (src/azure/askOnce.ts).
  // So is what a model on the person's own computer read (scripts/local/ai/reader.ts).
  const whose = /^(azure|own)(?:_ai)?\.(?:read|fallback|asking|capped)$/.exec(row.event)?.[1], name = whose ? row.event.replace(/^[a-z_]+\./, "claude.") : row.event, pick = Object.hasOwn(EVENTS, name) ? EVENTS[name] : undefined;
  const fields: EngineEvent["fields"] = {};
  if (pick) {
    let payload: Payload = {};
    try {
      const parsed: unknown = JSON.parse(row.payload_json);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) payload = parsed as Payload;
    } catch { /* a payload that does not parse carries nothing */ }
    for (const [k, v] of Object.entries(pick(payload))) if (isValue(v) || isMore(v)) fields[k] = k === "source" && v === "claude" && whose ? whose : v;
  }
  return { seq: row.seq, ts: row.ts, actor: row.actor, event: row.event, subject: pick ? row.subject : null, fields };
}
