// The lost-answer check (2 Dec), for a question a reader asked: "the CFO signs, the transfer call times out, and the
// agent can't tell whether money moved. Is a retry reconciled instead of paying twice?" One EUR 1.00 invoice from
// Bergtex Textil GmbH is planned by Purser's own planning code (its request id derived from the ledger's company key and
// the bill, src/payouts/requestId.ts), signed by a labelled virtual test passkey over its exact terms, and executed by
// the real euro executor (src/executors/invoicePayment.ts, submitTransfer) on Purser's real Airwallex client. Between
// that client and the network sits one thing the product does not have: `losingFetch`, which sends the first
// POST /transfers/create to Airwallex for real, keeps Airwallex's answer from Purser and throws instead (the client
// turns that into AirwallexAmbiguous: no answer, outcome unknown). The network then stays down for the rest of that
// attempt, so Purser's own look-up right after the lost answer gets no answer either (those calls never leave this
// machine); the attempt fails and its payout row must stay SUBMITTING. The network comes back and the same approved
// payment is run again: Purser must look the request id up at Airwallex and adopt the transfer it holds, never send a
// second create. Then, outside Purser, the very same create is sent once more on purpose, to see the rail's own guard
// (Airwallex answered duplicate_request_id on 20 Nov, docs/runs/2026-11-20-airwallex-replay.md), and the request id is
// looked up: exactly one transfer. Test money only; the client refuses any base URL but the sandbox's.

import { AirwallexRest } from "../airwallex/adapter.js";
import { endpointOf } from "../airwallex/callBudget.js";
import { Airwallex, AirwallexError, type AirwallexConfig } from "../airwallex/client.js";
import { ibanSha, parseInvoiceFallback } from "../agents/invoice.js";
import { proposeInvoicePayment, type InvoicePaymentTerms } from "../agents/euroBill.js";
import { MANUFACTURER } from "../config/payees.js";
import type { DB } from "../db/open.js";
import { openDb } from "../db/open.js";
import { approvalOrigin } from "../executors/index.js";
import { executeInvoicePayment, type FeeRetry } from "../executors/invoicePayment.js";
import { toCents } from "../lib/money.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../passkey/ledger.js";
import { processAssertion, processRegistration } from "../passkey/process.js";
import { challengeFor } from "../passkey/webauthn.js";
import { payoutRequestId } from "../payouts/requestId.js";
import { withOrigin, type Origin } from "../provenance/origin.js";
import { FakeAuthenticator } from "../redteam/authenticator.js";
import { setSetting } from "../world/settings.js";
import type { HttpLine } from "./awxCoverageLive.js";

export const LOST_ANSWER_QUESTION = "The CFO signs, the transfer call times out, and the agent can't tell whether money moved. Is a retry reconciled instead of paying twice?";
export const LOST_ANSWER_PASSKEY_LABEL = "lost-answer virtual test passkey";
const RP = "lost-answer.virtual-passkey.invalid";
const ORIGIN = `https://${RP}`;
const COMMAND: Origin = { actor: "cfo-command", command: "npm run airwallex:lost-answer", moves_money: false };

/** What the harness did to the network: the one answer it kept from Purser, and the calls it let no further. */
export interface LossState {
  /** The first transfer create was sent to Airwallex and its answer withheld. */
  lost: boolean;
  /** Airwallex's HTTP status and transfer id in the withheld answer (kept by the harness for the record, never by Purser). */
  lostStatus: number | null;
  lostTransferId: string | null;
  /** While true, every call fails here without leaving this machine (the network is down). */
  outage: boolean;
  /** Calls the outage stopped before they were sent, as "METHOD /endpoint". */
  dropped: string[];
}

/**
 * The lossy network: the first POST /transfers/create goes to `inner` (Airwallex, counted against the budget) and its
 * answer is read here and withheld; Purser's client sees a network error, which it reports as AirwallexAmbiguous. From
 * then on, until `restore()`, every call fails before it is sent.
 */
export function losingFetch(inner: typeof fetch): { fetch: typeof fetch; state: LossState; restore: () => void } {
  const state: LossState = { lost: false, lostStatus: null, lostTransferId: null, outage: false, dropped: [] };
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const what = `${(init?.method ?? "GET").toUpperCase()} ${endpointOf(url)}`;
    if (state.outage) {
      state.dropped.push(what);
      throw new Error("no answer: the network to Airwallex is down (the lost-answer check)");
    }
    if (!state.lost && what === "POST /transfers/create") {
      const res = await inner(input, init);
      state.lost = true;
      state.outage = true;
      state.lostStatus = res.status;
      const id = ((await res.clone().json().catch(() => null)) as { id?: unknown } | null)?.id;
      state.lostTransferId = typeof id === "string" ? id : null;
      throw new Error("the answer was lost on its way back: the call timed out (the lost-answer check)");
    }
    return inner(input, init);
  }) as typeof fetch;
  return { fetch: f, state, restore: () => { state.outage = false; } };
}

export interface LostAnswerRecord {
  run: string; ran_at: string; finished_at: string; sandbox: true; test_money: true; made_by: string;
  question: string;
  payee: { name: string; beneficiary_id: string | null };
  payment: {
    invoice_no: string; amount: string; currency: string; proposal_id: string | null; terms_sha256: string | null; request_id: string | null;
    /** The terms' request id is the one src/payouts/requestId.ts derives from the ledger's company key and the bill. */
    request_id_derived: boolean | null;
    signed_by: string;
  };
  first_attempt: {
    /** Airwallex's HTTP status to the create whose answer was withheld (null: not sent). */
    create_http: number | null;
    /** The transfer id in that withheld answer (the harness kept it; Purser never saw it). */
    withheld_transfer_id: string | null;
    /** What Purser's executor said when the attempt ended. */
    /** What Purser's own client reported to the executor for the create (the error's class and message). */
    create_reported_as: string | null;
    purser_said: string | null;
    /** Calls the outage stopped before they left this machine (Purser's own look-up after the lost answer). */
    stopped_by_outage: string[];
    proposal_status: string | null;
    row: { status: string | null; transfer_id: string | null };
  };
  retry: {
    outcome: string | null;
    error: string | null;
    adopted: boolean;
    transfer_id: string | null;
    /** The transfer adopted is the one Airwallex made from the first create (its id in the withheld answer). */
    same_as_withheld: boolean;
    status: string | null;
    proposal_status: string | null;
    row: { status: string | null; transfer_id: string | null };
  };
  /** The same create sent again on purpose, outside Purser: Airwallex's own guard. */
  repeat: { http: number | null; code: string | null; trace_id: string | null; transfer_id: string | null };
  /** The request id looked up at the end. */
  lookup: { listed: number | null; id: string | null; amount: string | null; status: string | null; error: string | null };
  /** The ledger's audit events about this payment, in order (event and subject). */
  events: { event: string; subject: string | null }[];
  summary: {
    creates_sent: number; creates_accepted: number; creates_by_purser: number; transfers_under_request_id: number | null;
    row_submitting_after_first_attempt: boolean; adopted_on_retry: boolean; paid_once: boolean; repeat_refused: boolean; repeat_code: string | null;
  };
  budget: { approved: number | null; used: number };
  calls: (HttpLine & { phase: string })[];
  errors: string[];
}

/** The invoice: Bergtex's November lot reduced to EUR 1.00 of test money, under a number of its own per run. */
export function lostAnswerInvoice(invoiceNo: string): string {
  return [
    MANUFACTURER.name,
    "Textilweg 4, 72760 Reutlingen, Germany",
    "",
    `INVOICE ${invoiceNo}`,
    "Date: 2 December 2026",
    "Due date: 16 December 2026",
    "",
    "Bill to: Northwind Outdoor",
    "",
    "Description                                   Amount",
    "Lost-answer check, sandbox test money         EUR 1.00",
    "",
    "Total due                                     EUR 1.00",
    "",
    "Pay by SWIFT to:",
    `Account name: ${MANUFACTURER.name}`,
    "IBAN: DE89 3704 0044 0532 0130 00",
    `BIC: ${MANUFACTURER.bic}`,
    `Payment reference: ${invoiceNo}`,
    "",
  ].join("\n");
}

async function enrol(db: DB, now: Date) {
  const auth = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, now);
  const credential = auth.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP });
  const out = await processRegistration(db, { ticket: "lost-answer-enrol", kind: "registration", proposal_id: null, body: JSON.stringify({ code, credential }), received_at: now.toISOString() }, { label: LOST_ANSWER_PASSKEY_LABEL }, now);
  if (out.status !== "pending") throw new Error(`the virtual passkey was not enrolled: ${JSON.stringify(out)}`);
  confirmPasskey(db, fingerprintOf(auth.spkiSha256), now);
  return auth;
}

async function sign(db: DB, auth: FakeAuthenticator, proposalId: string, now: Date): Promise<string> {
  const hash = (db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string }).terms_sha256;
  const credential = auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: 1 });
  const out = await processAssertion(db, { ticket: `lost-answer-${proposalId}`, kind: "assertion", proposal_id: proposalId, body: JSON.stringify({ proposal_id: proposalId, terms_sha256: hash, credential }), received_at: now.toISOString() }, now);
  if (out.status !== "approved") throw new Error(`${proposalId} was not approved: ${JSON.stringify(out)}`);
  return hash;
}

const short = (e: unknown) => (e as Error).message.slice(0, 300);
const rowOf = (db: DB, rid: string) => {
  const r = db.prepare("SELECT status, transfer_id FROM transfers WHERE request_id = ?").get(rid) as { status: string; transfer_id: string | null } | undefined;
  return { status: r?.status ?? null, transfer_id: r?.transfer_id ?? null };
};
const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string } | undefined)?.status ?? null;

export async function runLostAnswer(o: { cfg: AirwallexConfig; lines: HttpLine[]; runId: string; log: (l: string) => void; feeRetry?: FeeRetry; db?: DB }): Promise<Omit<LostAnswerRecord, "run" | "ran_at" | "finished_at" | "made_by" | "budget">> {
  const loss = losingFetch(o.cfg.fetchImpl ?? fetch);
  const api = new Airwallex({ ...o.cfg, fetchImpl: loss.fetch });
  // The real adapter; its transfer create is only watched (what the client reported to the executor), never changed.
  const reported: string[] = [];
  const rail = new (class extends AirwallexRest {
    override async createTransfer(t: Parameters<AirwallexRest["createTransfer"]>[0]) {
      try { return await super.createTransfer(t); } catch (e) { reported.push(`${(e as Error).constructor.name}: ${short(e)}`); throw e; }
    }
  })(api);
  const db = o.db ?? openDb(":memory:");
  const errors: string[] = [];
  const phases: { phase: string; from: number }[] = [];
  const phase = (p: string) => phases.push({ phase: p, from: o.lines.length });
  const invoiceNo = `BTX-LA-${o.runId.slice(-6)}`;
  const text = lostAnswerInvoice(invoiceNo);
  const rec: Omit<LostAnswerRecord, "run" | "ran_at" | "finished_at" | "made_by" | "budget"> = {
    sandbox: true, test_money: true, question: LOST_ANSWER_QUESTION,
    payee: { name: MANUFACTURER.name, beneficiary_id: null },
    payment: { invoice_no: invoiceNo, amount: "1.00", currency: "EUR", proposal_id: null, terms_sha256: null, request_id: null, request_id_derived: null, signed_by: LOST_ANSWER_PASSKEY_LABEL },
    first_attempt: { create_http: null, withheld_transfer_id: null, create_reported_as: null, purser_said: null, stopped_by_outage: [], proposal_status: null, row: { status: null, transfer_id: null } },
    retry: { outcome: null, error: null, adopted: false, transfer_id: null, same_as_withheld: false, status: null, proposal_status: null, row: { status: null, transfer_id: null } },
    repeat: { http: null, code: null, trace_id: null, transfer_id: null },
    lookup: { listed: null, id: null, amount: null, status: null, error: null },
    events: [],
    summary: { creates_sent: 0, creates_accepted: 0, creates_by_purser: 0, transfers_under_request_id: null, row_submitting_after_first_attempt: false, adopted_on_retry: false, paid_once: false, repeat_refused: false, repeat_code: null },
    calls: [],
    errors,
  };

  try {
    // 0. The payee Airwallex already holds (made by Kit 11's seeding, used by the replay run), and the ledger's floors.
    phase("plan");
    const ben = await rail.findBeneficiaryByIban(MANUFACTURER.iban);
    rec.payee.beneficiary_id = ben?.id ?? null;
    o.log(`payee: ${MANUFACTURER.name}${ben ? ` (beneficiary ${ben.id})` : ": Airwallex holds no beneficiary; nothing is planned or sent"}`);
    if (!ben) throw new Error(`Airwallex holds no beneficiary for ${MANUFACTURER.name}; nothing was planned or sent`);
    db.prepare("INSERT OR IGNORE INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, ?, 'EUR', 'SWIFT')")
      .run(ben.id, MANUFACTURER.name, MANUFACTURER.iban.slice(-4), ibanSha(MANUFACTURER.iban), MANUFACTURER.bic);
    setSetting(db, "treasury", "eur_floor", "0.00");
    setSetting(db, "treasury", "eur_obligations", "0.00");
    setSetting(db, "treasury", "usd_floor", "0.00");

    // 1. Planned by Purser's own code and signed over its exact terms.
    const now = new Date();
    const auth = await enrol(db, now);
    const planned = await withOrigin(COMMAND, () => proposeInvoicePayment(db, rail, parseInvoiceFallback(text), text, now));
    if (planned.kind !== "proposed") throw new Error(`not planned: ${planned.reason}`);
    const id = planned.proposal.proposal_id;
    const terms = JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as InvoicePaymentTerms;
    const rid = terms.transfer_request_id;
    rec.payment = { ...rec.payment, proposal_id: id, request_id: rid, amount: terms.amount, currency: "EUR", request_id_derived: payoutRequestId(db, { invoice_no: terms.invoice_no, vendor: terms.vendor }) === rid };
    if (terms.conversion) errors.push(`the plan converts USD for this payment (${terms.conversion.request_id}); the check is about the transfer only`);
    rec.payment.terms_sha256 = await sign(db, auth, id, new Date());
    o.log(`planned ${id}: EUR ${terms.amount} to ${terms.beneficiary_name}, request id ${rid} (derived: ${rec.payment.request_id_derived}); signed by the ${LOST_ANSWER_PASSKEY_LABEL}`);
    const run = () => withOrigin(approvalOrigin(db, id)!, () => executeInvoicePayment(db, rail, rail, id, undefined, o.feeRetry));

    // 2. The first attempt: the create reaches Airwallex, its answer does not reach Purser, the network stays down.
    phase("first attempt");
    try {
      const r = await run();
      rec.first_attempt.purser_said = `finished: ${r.transfer.id} ${r.transfer.status}`;
      errors.push("the first attempt finished although its answer was withheld");
    } catch (e) {
      rec.first_attempt.purser_said = short(e);
    }
    rec.first_attempt.create_http = loss.state.lostStatus;
    rec.first_attempt.create_reported_as = reported[0] ?? null;
    rec.first_attempt.withheld_transfer_id = loss.state.lostTransferId;
    rec.first_attempt.stopped_by_outage = [...loss.state.dropped];
    rec.first_attempt.proposal_status = statusOf(db, id);
    rec.first_attempt.row = rowOf(db, rid);
    o.log(`first attempt: create answered ${loss.state.lostStatus} (withheld from Purser); Purser said "${rec.first_attempt.purser_said}"; ${loss.state.dropped.length} calls stopped by the outage; row ${rec.first_attempt.row.status}, proposal ${rec.first_attempt.proposal_status}`);

    // 3. The network is back; the same approved payment is run again.
    loss.restore();
    phase("retry");
    try {
      const r = await run();
      rec.retry.outcome = "finished";
      rec.retry.transfer_id = r.transfer.id;
      rec.retry.status = r.transfer.status;
    } catch (e) {
      rec.retry.outcome = "failed";
      rec.retry.error = short(e);
    }
    rec.retry.adopted = !!db.prepare("SELECT 1 FROM audit_log WHERE event = 'transfer.adopted' AND json_extract(payload_json, '$.request_id') = ?").get(rid);
    rec.retry.same_as_withheld = rec.retry.transfer_id !== null && rec.retry.transfer_id === loss.state.lostTransferId;
    rec.retry.proposal_status = statusOf(db, id);
    rec.retry.row = rowOf(db, rid);
    o.log(`retry: ${rec.retry.outcome}${rec.retry.error ? ` (${rec.retry.error})` : ""}; adopted ${rec.retry.adopted}; transfer ${rec.retry.transfer_id} ${rec.retry.status}; proposal ${rec.retry.proposal_status}`);

    // 4. Outside Purser: the very same create once more, on purpose.
    phase("repeat on purpose");
    try {
      const t = await rail.createTransfer({
        requestId: rid, beneficiaryId: terms.beneficiary_id, amountCents: toCents(terms.amount), currency: "EUR", sourceCurrency: "EUR",
        ...(terms.method === "LOCAL" ? { method: "LOCAL" as const } : {}), reference: terms.reference, reason: terms.reason, approvalSha256: rec.payment.terms_sha256,
      });
      rec.repeat = { http: 200, code: null, trace_id: null, transfer_id: t.id };
    } catch (e) {
      if (e instanceof AirwallexError) rec.repeat = { http: e.status, code: e.code ?? null, trace_id: e.traceId, transfer_id: null };
      else errors.push(`repeat: ${short(e)}`);
    }
    o.log(`repeat on purpose: ${rec.repeat.http} ${rec.repeat.code ?? rec.repeat.transfer_id ?? ""}`);

    // 5. What Airwallex holds under the request id.
    phase("look-up");
    try {
      const r = await api.call<{ items?: { id: string; request_id?: string; transfer_amount: number | string; status: string }[] }>("GET", "/transfers", undefined, { request_id: rid });
      const hits = (r.items ?? []).filter((x) => x.request_id === rid);
      rec.lookup = { listed: hits.length, id: hits[0]?.id ?? null, amount: hits[0] ? Number(hits[0].transfer_amount).toFixed(2) : null, status: hits[0]?.status ?? null, error: null };
    } catch (e) { rec.lookup.error = short(e); }
    o.log(`look-up: ${rec.lookup.listed} listed under ${rid}${rec.lookup.id ? `: ${rec.lookup.id} ${rec.lookup.amount} ${rec.lookup.status}` : ""}`);
  } catch (e) {
    errors.push(short(e));
  }

  rec.events = (db.prepare("SELECT event, subject FROM audit_log WHERE event LIKE 'transfer.%' OR event LIKE 'proposal.%' OR event LIKE 'execution.%' OR event LIKE 'passkey.%' ORDER BY seq").all() as { event: string; subject: string | null }[]);
  const at = (i: number) => [...phases].reverse().find((p) => p.from <= i)?.phase ?? "plan";
  rec.calls = o.lines.map((l, i) => ({ ...l, phase: at(i) }));
  const creates = rec.calls.filter((l) => l.method === "POST" && l.endpoint === "/transfers/create");
  const rid = rec.payment.request_id;
  rec.summary = {
    creates_sent: creates.length,
    creates_accepted: creates.filter((l) => l.status >= 200 && l.status < 300).length,
    creates_by_purser: creates.filter((l) => l.phase === "first attempt" || l.phase === "retry").length,
    transfers_under_request_id: rec.lookup.listed,
    row_submitting_after_first_attempt: rec.first_attempt.row.status === "SUBMITTING" && rec.first_attempt.row.transfer_id === null,
    adopted_on_retry: rec.retry.adopted && rec.retry.same_as_withheld,
    paid_once: rid !== null && rec.lookup.listed === 1 && rec.lookup.id === loss.state.lostTransferId && rec.lookup.status === "PAID" && rec.retry.status === "PAID"
      && creates.filter((l) => l.status >= 200 && l.status < 300).length === 1,
    repeat_refused: rec.repeat.http !== null && rec.repeat.http >= 400,
    repeat_code: rec.repeat.code,
  };
  return rec;
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
const yn = (b: boolean) => (b ? "yes" : "no");
const code = (s: string | null | undefined) => (s ? `\`${esc(s)}\`` : "–");

/** The run log, written from the record only. */
export function lostAnswerMarkdown(r: LostAnswerRecord, date: string): string {
  const s = r.summary;
  const p = r.payment;
  const f = r.first_attempt;
  const passed = lostAnswerPassed(r);
  const lines = [
    `# Airwallex sandbox: the answer to a transfer is lost, and the payment is run again (${date})`,
    "",
    `Record: [${date}-airwallex-lost-answer.json](${date}-airwallex-lost-answer.json), written by \`npm run airwallex:lost-answer -- live\` ([src/cli/airwallexLostAnswer.ts](../../src/cli/airwallexLostAnswer.ts), [src/proof/awxLostAnswer.ts](../../src/proof/awxLostAnswer.ts)). This page is written from the record.`,
    "",
    `> ${r.question}`,
    "",
    `**${passed ? "Yes, on this run" : "Not shown by this run"}.** ${passed
      ? `Airwallex accepted the first create and its answer never reached Purser. The attempt failed with its payout row left SUBMITTING. Run again, Purser looked the request id up at Airwallex and adopted the transfer it held. It sent no second create. One transfer exists under the request id, and it is PAID (by the sandbox's simulation). A second create sent on purpose with the same request id was refused by Airwallex (\`${esc(s.repeat_code ?? "")}\`).`
      : "See the results and errors below; nothing here is claimed beyond them."}`,
    "",
    "- **Airwallex sandbox only, test money.** Every call went to `api.sandbox.airwallex.com` through Purser's own client, counted against an approved budget before it was sent.",
    `- **The payment.** Invoice \`${esc(p.invoice_no)}\` from ${esc(r.payee.name)}, EUR ${p.amount}, planned by Purser's own planning code (proposeInvoicePayment) in a fresh ledger. Its request id \`${p.request_id ?? "–"}\` is ${p.request_id_derived ? "the one derived from the ledger's company key and the bill (src/payouts/requestId.ts)" : "not the derived one"}. It was signed over its exact terms by a labelled virtual test passkey (${esc(p.signed_by)}), not by a person's Face ID, and executed by the real euro executor (src/executors/invoicePayment.ts, submitTransfer).`,
    "- **The lost answer.** This run puts one wrapper between Purser's client and the network, which the product does not have (`losingFetch`). The wrapper sends the first `POST /transfers/create` to Airwallex for real, keeps Airwallex's answer from Purser and throws as a timeout does. Purser's client reports that as AirwallexAmbiguous: no answer, outcome unknown. The network then stays down for the rest of that attempt, so Purser's own look-up right after the lost answer got no answer either. Those calls never left this machine. The harness kept the withheld answer's transfer id for this record only.",
    "- **The retry.** With the network back, the same approved payment is run again with the same code and the same ledger. After that, outside Purser, the very same create is sent once more on purpose, to see Airwallex's own guard. Then the request id is looked up.",
    "",
    "## Result",
    "",
    "| | |",
    "|---|---|",
    `| Creates sent to Airwallex (Purser's, and the one sent on purpose) | ${s.creates_sent} (${s.creates_by_purser} by Purser's executor, ${s.creates_sent - s.creates_by_purser} on purpose) |`,
    `| Creates Airwallex accepted | ${s.creates_accepted} |`,
    `| Airwallex's answer to the first create (withheld from Purser) | ${f.create_http ?? "not sent"}${f.withheld_transfer_id ? `, transfer \`${esc(f.withheld_transfer_id)}\`` : ""} |`,
    `| What Purser's client reported for that create | ${f.create_reported_as ? esc(f.create_reported_as) : "–"} |`,
    `| What Purser said when the first attempt ended | ${f.purser_said ? esc(f.purser_said) : "–"} |`,
    `| Calls the outage stopped before they left (Purser's look-up after the lost answer) | ${f.stopped_by_outage.length}${f.stopped_by_outage.length ? `: ${[...new Set(f.stopped_by_outage)].map((c) => `\`${esc(c)}\``).join(", ")}` : ""} |`,
    `| Payout row after the first attempt | ${f.row.status ?? "none"}${f.row.transfer_id ? `, transfer \`${esc(f.row.transfer_id)}\`` : ", no transfer id"} (proposal ${f.proposal_status ?? "–"}) |`,
    `| Adopted on retry (transfer.adopted, the transfer from the first create) | ${yn(s.adopted_on_retry)}${r.retry.transfer_id ? `: \`${esc(r.retry.transfer_id)}\`, ${r.retry.status}` : ""}${r.retry.error ? `; error: ${esc(r.retry.error)}` : ""} |`,
    `| Payout row and proposal after the retry | ${r.retry.row.status ?? "none"} (proposal ${r.retry.proposal_status ?? "–"}) |`,
    `| The same create sent again on purpose | ${r.repeat.http === null ? "not sent" : r.repeat.http >= 400 ? `refused: ${r.repeat.http} ${code(r.repeat.code)}${r.repeat.trace_id ? ` (trace \`${esc(r.repeat.trace_id)}\`)` : ""}` : `ACCEPTED: ${r.repeat.http}, transfer ${code(r.repeat.transfer_id)}`} |`,
    `| Transfers under the request id at Airwallex afterwards | ${r.lookup.error ? `look-up failed: ${esc(r.lookup.error)}` : `${s.transfers_under_request_id}${r.lookup.id ? `: \`${esc(r.lookup.id)}\`, EUR ${r.lookup.amount}, ${r.lookup.status}` : ""}`} |`,
    `| Paid once (one transfer, the first create's, PAID by the sandbox's simulation) | ${yn(s.paid_once)} |`,
    `| Airwallex calls (approved budget) | ${r.budget.used} (${r.budget.approved ?? "—"}) |`,
    `| Errors | ${r.errors.length ? r.errors.map(esc).join("; ") : "none"} |`,
    "",
    "## The ledger's events",
    "",
    r.events.length ? r.events.map((e) => `\`${esc(e.event)}\``).join(" → ") : "none",
    "",
    "## Calls",
    "",
    "Method, endpoint (ids folded), Airwallex's HTTP status and error code; never a body, a query or a header. A call the outage stopped never left this machine and is not here.",
    "",
    "| # | Time (UTC) | Phase | Call | HTTP | Code |",
    "|---:|---|---|---|---:|---|",
    ...r.calls.map((l, i) => `| ${i + 1} | ${l.at.slice(11, 23)} | ${esc(l.phase)} | \`${l.method} ${esc(l.endpoint)}\` | ${l.status} | ${l.code ? `\`${esc(l.code)}\`` : ""} |`),
    "",
  ];
  return lines.join("\n");
}

/** Whether a record shows the claim: one create by Purser, accepted, adopted on retry, paid once, the repeat refused. */
export function lostAnswerPassed(r: LostAnswerRecord): boolean {
  const s = r.summary;
  return s.creates_by_purser === 1 && s.creates_accepted === 1 && s.transfers_under_request_id === 1 && s.row_submitting_after_first_attempt
    && s.adopted_on_retry && s.paid_once && s.repeat_refused && r.errors.length === 0;
}

