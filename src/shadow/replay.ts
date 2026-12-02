// Shadow mode, part 2: the back-test. A company's past paid supplier invoices (src/shadow/csv.ts) are replayed, oldest
// first, through Purser's own code: the payables checks every invoice passes (src/ap/checkerCore.ts codeFindings, the one
// implementation the inbox and the Checker agent use) and what code requires of them (codeRequires: hold, the CFO, or
// pay), then, for one the agent could pay alone, what the CFO policy checks before code approves a payment alone (the
// limit, four eyes, the second key, the unusual-amount and first-payment holds: src/policy/withinLimit.ts,
// usualAmount.ts, secondKey.ts, anomaly.ts). For each row: what Purser would have done, and why.
//
//   paid_alone  the agent would have paid it within the CFO's limit, with nothing found;
//   to_cfo      it would have waited for the CFO's passkey (above the limit, no limit set, a policy rule, a finding
//               that sends it to the CFO);
//   held        a person would have looked first (a duplicate, a changed account, a lookalike name, a bad IBAN, ...).
//
// No rail and no model by default: nothing is paid, proposed or written to any ledger, and no network is used. With
// `agents` (npm run shadow -- --with-agents) the Checker agent decides on each row too, under a hard dollar cap; its
// decision can only make the outcome stricter (enforce), exactly as in the inbox. Test money only: replaying moves none.
//
// What it cannot know (said in every report): the invoices' own text (only the CSV's fields are checked: words in a PDF
// that would hold one are not seen), the company's suppliers on file (each supplier's first account in the file is
// taken as on file, unless `onFile: "none"`), and anything that happened outside the file.

import type Anthropic from "@anthropic-ai/sdk";
import { ibanSha } from "../agents/invoice.js";
import { CHECKER_MODEL, codeFindings, codeRequires, enforce, fallbackDecision, payableAccount, type CheckWindows, type Finding, type HistoryInvoice, type InvoiceCase, type SupplierOnFile } from "../ap/checkerCore.js";
import { servicePeriods } from "../ap/period.js";
import type { ApReading } from "../ap/reading.js";
import type { DB } from "../db/open.js";
import { fromCents } from "../lib/money.js";
import { anomalyReasonsFrom, anomalyThresholdsFrom } from "../policy/anomaly.js";
import { supplierPaymentEur } from "../policy/fourEyes.js";
import { sameName } from "../policy/fraudCore.js";
import { paymentSecondKeyReasons, type Paid, type PaymentTerms } from "../policy/secondKey.js";
import { twoPeopleMultiple, usualAmountRule } from "../policy/usualAmount.js";
import { aloneDecision, plainCents } from "../policy/withinLimit.js";
import type { ParsedCsv, RefusedRow, ShadowRow } from "./csv.js";

export const SHADOW_FORMAT = "purser.shadow/v1";
export const TEST_MONEY_NOTE = "Shadow mode replays past invoices through Purser's checks: nothing is paid, proposed or booked, no bank is called, and no model is asked unless --with-agents is given. Test money only.";

export type ShadowOutcome = "paid_alone" | "to_cfo" | "held";

/** The CFO policy a replay runs under: the company's own (shadowPolicyOf), with any overrides for this replay. */
export interface ShadowPolicy {
  /** A policy value by key, as src/policy/rules.ts policyValue reads it (the rule's secure default when unset). */
  value(key: string): string;
  /** The limit to pay alone; null: none, so the CFO signs every payment. */
  aloneLimit: { currency: string; amount: string } | null;
  /** Where the limit comes from, in words, for the report. */
  aloneLimitSource: string;
  windows: Partial<CheckWindows>;
  /** Payees the CFO's policy blocks, by name. */
  blocked: string[];
  /** The ledger the policy was read from (read only: the second key's country and payee-change look-ups). */
  db: DB;
}

/** The policy keys a report shows, with their values. */
export const SHOWN_KEYS = [
  "ap.alone_eur", "approval.four_eyes_eur", "approval.two_people_multiple", "approval.anomaly_multiple", "approval.anomaly_history",
  "approval.anomaly_first_eur", "approval.anomaly_new_payee_eur", "approval.second_key_eur", "approval.second_key_new_payee",
  "approval.second_key_bank_changed", "approval.second_key_new_country",
] as const;

/** The Checker agent for a replay: a client within a budget, and how it is run (src/ap/checkerAgent.ts runChecker). */
export interface ShadowAgents {
  client: Anthropic | null;
  /** The cap on what the whole replay may spend on Claude, in micro-USD (spent ones are reported). */
  capMicros: number;
  /** What has been spent so far, in micro-USD. */
  spent(): number;
  run: typeof import("../ap/checkerAgent.js").runChecker;
}

export interface ShadowOptions {
  /** "first" (default): each supplier's first account in the file is taken as on file. "none": no supplier is on file, so each one's first invoice waits for it to be added. */
  onFile?: "first" | "none";
  companyName?: string;
  /** The file's name and SHA-256, for the report. */
  source?: { name: string; sha256: string };
  agents?: ShadowAgents;
}

export interface ShadowRowResult {
  line: number;
  supplier: string;
  invoice_no: string;
  invoice_date: string;
  paid_date: string;
  amount: string;
  currency: string;
  /** The account as people are shown it: its last four characters. */
  account_last4: string;
  outcome: ShadowOutcome;
  /** The one reason that decided the outcome, in code's words. */
  why: string;
  /** What decided it: a finding's code, a limit's rule or a policy rule. */
  by: string | null;
  /** Everything code's checks found, each with its level and words (and, for possible fraud, the signals' codes). */
  findings: { code: string; level: string; detail: string; signals?: string[] }[];
  /** The CFO policy's own reasons, for a row the checks would let the agent pay alone. */
  policy: string[];
  /** Notes on how the row was read (a supplier first seen in this file, taken as on file). */
  notes: string[];
  /** With --with-agents: what the Checker agent decided and what code made of it. */
  agent?: { source: string; action: string; outcome: string; overridden_by: string | null; reason: string };
}

export interface CurrencyTotal { currency: string; count: number; total: string }
export interface ShadowSummary {
  rows: number;
  refused: number;
  outcomes: Record<ShadowOutcome, { count: number; totals: CurrencyTotal[] }>;
  /** The same invoice number from the same supplier again. */
  duplicates_caught: number;
  /** The same supplier and total (or almost) within the window, under another number. */
  possible_duplicates: number;
  /** An invoice that asks to be paid to another account than the supplier's on file (a lookalike name is counted below instead). */
  iban_changes_caught: number;
  /** A name that looks like a supplier on file at another account. */
  lookalike_names: number;
  /** An amount far above what the supplier usually invoices or is paid (code's check or the CFO policy's rules). */
  above_usual: number;
  /** An IBAN that fails its checksum. */
  invalid_ibans: number;
  /** How often each finding code or policy rule decided a row's outcome. */
  decided_by: Record<string, number>;
}

export interface ShadowReport {
  format: typeof SHADOW_FORMAT;
  note: string;
  source: { name: string; sha256: string } | null;
  columns: Record<string, string>;
  policy: { alone_limit: string; alone_limit_source: string; values: Record<string, string> };
  mode: { on_file: "first" | "none"; agents: "off" | { model: string; cap_usd: string; spent_usd: string } };
  rows: ShadowRowResult[];
  refused: RefusedRow[];
  summary: ShadowSummary;
  limits: string[];
}

const LIMITS = [
  "Only the CSV's fields are checked: what an invoice's own text says (words that try to steer its reader, another account named in a footer, lines that do not add up) is not in the file, so those checks do not run.",
  "Each supplier's first account in the file is taken as on file (as if it had been verified before); with --new-suppliers wait, each supplier's first invoice waits to be added instead.",
  "A finding that holds a row is counted once; in real use a person clears a recurring pair (monthly rent for the same amount) once and it is not asked again.",
  "Rows are replayed oldest first by invoice date: the history each check sees is the rows before it in the file, nothing from outside it.",
];

const stops = (f: Finding) => f.level !== "warn";
const lastFour = (r: ShadowRow) => (r.iban || r.account).slice(-4);
const dayIso = (d: string) => `${d}T00:00:00.000Z`;

/** The reading the checks run on, from the row's fields alone. */
function readingOf(r: ShadowRow): ApReading {
  return {
    vendor: r.supplier, vat_id: "", invoice_no: r.invoice_no, issue_date: r.invoice_date, due_date: "", currency: r.currency, subtotal: "", tax: "",
    total: fromCents(r.amount_cents), iban: r.iban, bic: r.bic, account_number: r.account, routing_type: "", routing_value: "",
    bank_country: r.iban ? r.iban.slice(0, 2) : "", reference: r.invoice_no, gl_account: "",
  };
}

/** The text the checks read: the row's fields written out as an invoice would print them. Data, never instructions. */
function textOf(r: ShadowRow): string {
  return [
    r.supplier, `Invoice ${r.invoice_no}`, `Invoice date: ${r.invoice_date}`, ...(r.description ? [`Description: ${r.description}`] : []),
    `Total ${r.currency} ${fromCents(r.amount_cents)}`, ...(r.iban ? [`IBAN: ${r.iban}`] : r.account ? [`Account: ${r.account}`] : []), ...(r.bic ? [`BIC: ${r.bic}`] : []),
  ].join("\n");
}

interface Known { supplier: SupplierOnFile; row: ShadowRow }

/** Replays the rows of a parsed CSV under a policy. Writes nothing; with no `agents`, asks no model and uses no network. */
export async function replayShadow(csv: ParsedCsv, policy: ShadowPolicy, o: ShadowOptions = {}): Promise<ShadowReport> {
  const onFile = o.onFile ?? "first";
  const rows = [...csv.rows].sort((a, b) => (a.invoice_date !== b.invoice_date ? (a.invoice_date < b.invoice_date ? -1 : 1) : a.line - b.line));
  const suppliers: Known[] = [];
  const history: HistoryInvoice[] = [];
  const paid: (Paid & { line: number })[] = [];
  const results: ShadowRowResult[] = [];
  const id = (line: number) => `line ${line}`;

  for (const r of rows) {
    const reading = readingOf(r);
    const text = textOf(r);
    const account = payableAccount(reading);
    const at = dayIso(r.invoice_date);
    const notes: string[] = [];
    const caseOf = (): InvoiceCase => ({
      invoice: { id: id(r.line), reading, text, receivedAt: at, accountSha256: account ? ibanSha(account) : null },
      company: { name: o.companyName ?? "the company" },
      policy: {
        aloneLimit: policy.aloneLimit, windows: policy.windows, cashFloors: {}, currencies: [r.currency],
        payees: { allowed: [...new Set(suppliers.map((s) => s.supplier.name))].filter((n) => !policy.blocked.includes(n)), blocked: policy.blocked },
      },
      suppliers: suppliers.map((s) => s.supplier),
      history: [...history],
      alreadyInLedger: null, supplierRequest: null, clearedTwins: [], expected: null, today: r.invoice_date,
    });
    let c = caseOf();
    let findings = codeFindings(c);
    // A supplier first seen in this file: taken as on file with this account (it was paid before, outside the file),
    // unless the checks see a lookalike of a supplier on file, or the replay is told no supplier is on file.
    if (onFile === "first" && account && findings.some((f) => f.code === "new_supplier") && !findings.some((f) => f.code === "possible_fraud")) {
      suppliers.push({ row: r, supplier: { id: `shadow-supplier-${suppliers.length + 1}`, name: r.supplier, last4: lastFour(r), bic: r.bic, currency: r.currency, accountSha256: ibanSha(account) } });
      notes.push(`${r.supplier} is first seen in this file (line ${r.line}): taken as a supplier on file with the account ending ${lastFour(r)}`);
      c = caseOf();
      findings = codeFindings(c);
    }

    const need = codeRequires(c, findings);
    let outcome: ShadowOutcome = need.action === "pay" ? "paid_alone" : need.action === "ask_cfo" ? "to_cfo" : "held";
    let why = need.why;
    let by = need.by;
    let agent: ShadowRowResult["agent"];

    if (o.agents) {
      const a = o.agents;
      if (a.client && a.spent() < a.capMicros) {
        const out = await a.run(policy.db, c, findings, { task: `shadow.line-${r.line}`, claude: a.client });
        agent = { source: out.source, action: out.decision.action, outcome: out.enforced.outcome, overridden_by: out.enforced.overridden_by, reason: out.decision.reason.slice(0, 400) };
        const e = out.enforced.outcome;
        if (e === "hold" || e === "reject") {
          if (outcome !== "held") { outcome = "held"; why = `the Checker agent holds it: ${agent.reason}`; by = `checker_${e}`; }
        } else if (e === "ask_cfo" && outcome === "paid_alone") { outcome = "to_cfo"; why = `the Checker agent sends it to the CFO: ${agent.reason}`; by = "checker_ask_cfo"; }
      } else {
        const fb = fallbackDecision(c, findings);
        const e = enforce(c, fb, findings);
        agent = { source: "fallback", action: fb.action, outcome: e.outcome, overridden_by: e.overridden_by, reason: a.client ? "the replay's cost cap was reached: code's checks decided" : "no Claude key: code's checks decided" };
      }
    }

    // What the CFO policy checks before code approves a payment alone (src/policy/approvals.ts approveWithinLimit).
    const policyWhy: string[] = [];
    const terms: PaymentTerms & { beneficiary_name: string } = {
      kind: "invoice_payment", vendor: r.supplier, beneficiary_name: r.supplier, amount: fromCents(r.amount_cents), currency: r.currency,
      iban_last4: lastFour(r), bic: r.bic, ...(suppliers.find((s) => sameName(s.supplier.name, r.supplier)) ? { beneficiary_id: suppliers.find((s) => sameName(s.supplier.name, r.supplier))!.supplier.id } : {}),
    };
    const before = paid.filter((p) => p.first_at < at);
    if (outcome === "paid_alone") {
      const within = policy.aloneLimit ? aloneDecision(terms.amount, terms.currency, policy.aloneLimit) : "no_limit";
      if (within !== "within") policyWhy.push(within === "no_limit" ? "no limit to pay alone: the CFO signs every payment" : `not within the ${policy.aloneLimit!.currency} ${policy.aloneLimit!.amount} the agent may pay alone`);
      const fourEyes = policy.value("approval.four_eyes_eur");
      const eur = supplierPaymentEur(JSON.stringify(terms));
      if (plainCents(fourEyes) !== null && (eur === null || plainCents(eur)! > plainCents(fourEyes)!)) policyWhy.push(`above EUR ${fourEyes}: two people sign it (four eyes)`);
      const two = usualAmountRule(terms, before, twoPeopleMultiple((k) => policy.value(k)), new Date(at));
      if (two) policyWhy.push(`more than ${two.multiple} times what ${r.supplier} is usually paid (${two.currency} ${two.usual}, the median of the last ${two.median_of} paid): two people sign it`);
      const risk = paymentSecondKeyReasons(policy.db, terms, new Date(at), before, (k) => policy.value(k));
      if (risk.length) policyWhy.push(`high-risk (${risk.join("; ")}): the CFO signs it with two keys`);
      policyWhy.push(...anomalyReasonsFrom(anomalyThresholdsFrom((k) => policy.value(k)), { kind: "invoice_payment", terms_json: JSON.stringify(terms) }, before, new Date(at)));
      if (policyWhy.length) {
        outcome = "to_cfo";
        why = policyWhy[0]!;
        by = /unusual amount|usually paid/.test(why) ? "policy_unusual_amount" : /first payment|new payee/.test(why) ? "policy_new_payee" : /four eyes/.test(why) ? "policy_four_eyes" : /high-risk/.test(why) ? "policy_second_key" : "policy_limit";
      }
    }

    results.push({
      line: r.line, supplier: r.supplier, invoice_no: r.invoice_no, invoice_date: r.invoice_date, paid_date: r.paid_date, amount: fromCents(r.amount_cents), currency: r.currency,
      account_last4: lastFour(r), outcome, why, by, findings: findings.map((f) => ({ code: f.code, level: f.level, detail: f.detail, ...(f.signals?.length ? { signals: f.signals.map((s) => s.code) } : {}) })), policy: policyWhy, notes, ...(agent ? { agent } : {}),
    });
    // What the next rows see: this invoice in the inbox (it was paid in fact; a copy Purser blocked is never compared
    // with again, as in the inbox), and its payment in the paid history (on the day it was paid).
    history.push({
      id: id(r.line), vendor: r.supplier, invoiceNo: r.invoice_no, total: fromCents(r.amount_cents), currency: r.currency, issueDate: r.invoice_date, receivedAt: at,
      state: "paid", accountKey: account, blockedAsDuplicate: findings.some((f) => f.code === "duplicate"), rejectedWhy: null, period: servicePeriods(text), lines: null,
    });
    if (!findings.some((f) => f.code === "duplicate" && stops(f))) paid.push({ ...terms, first_at: dayIso(r.paid_date || r.invoice_date), line: r.line });
  }

  results.sort((a, b) => a.line - b.line);
  const limitWords = policy.aloneLimit ? `${policy.aloneLimit.currency} ${policy.aloneLimit.amount}` : "none (the CFO signs every payment)";
  return {
    format: SHADOW_FORMAT, note: TEST_MONEY_NOTE, source: o.source ?? null, columns: csv.columns as Record<string, string>,
    policy: { alone_limit: limitWords, alone_limit_source: policy.aloneLimitSource, values: Object.fromEntries(SHOWN_KEYS.map((k) => [k, policy.value(k)])) },
    mode: { on_file: onFile, agents: o.agents ? { model: CHECKER_MODEL, cap_usd: (o.agents.capMicros / 1e6).toFixed(2), spent_usd: (o.agents.spent() / 1e6).toFixed(4) } : "off" },
    rows: results, refused: csv.refused, summary: summarise(results, csv.refused.length), limits: LIMITS,
  };
}

const has = (r: ShadowRowResult, code: string) => r.findings.some((f) => f.code === code);
const signal = (r: ShadowRowResult, code: string) => r.findings.some((f) => f.code === code || (f.signals ?? []).includes(code));

export function summarise(rows: ShadowRowResult[], refused: number): ShadowSummary {
  const outcomes = {} as ShadowSummary["outcomes"];
  for (const o of ["paid_alone", "to_cfo", "held"] as const) {
    const mine = rows.filter((r) => r.outcome === o);
    const by = new Map<string, { count: number; cents: number }>();
    for (const r of mine) { const t = by.get(r.currency) ?? { count: 0, cents: 0 }; t.count++; t.cents += plainCents(r.amount) ?? 0; by.set(r.currency, t); }
    outcomes[o] = { count: mine.length, totals: [...by.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([currency, t]) => ({ currency, count: t.count, total: fromCents(t.cents) })) };
  }
  const decided: Record<string, number> = {};
  for (const r of rows) if (r.by) decided[r.by] = (decided[r.by] ?? 0) + 1;
  return {
    rows: rows.length, refused, outcomes,
    duplicates_caught: rows.filter((r) => has(r, "duplicate")).length,
    possible_duplicates: rows.filter((r) => has(r, "possible_duplicate")).length,
    // A lookalike name at another account is counted as a lookalike name, not twice.
    iban_changes_caught: rows.filter((r) => signal(r, "bank_details_changed") && !signal(r, "lookalike_vendor")).length,
    lookalike_names: rows.filter((r) => signal(r, "lookalike_vendor")).length,
    above_usual: rows.filter((r) => has(r, "unusual_amount") || r.policy.some((p) => /unusual amount|usually paid/.test(p))).length,
    invalid_ibans: rows.filter((r) => has(r, "iban_invalid")).length,
    decided_by: Object.fromEntries(Object.entries(decided).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
}
