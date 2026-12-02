// npm run airwallex:lost-answer -- live: the lost-answer check (src/proof/awxLostAnswer.ts) against the Airwallex sandbox.
// One EUR 1.00 invoice payment, planned and signed (a labelled virtual test passkey), executed by Purser's real euro
// executor; the answer to its transfer create is withheld from Purser and the network stays down for that attempt; the
// payment is run again; the same create is then sent once more on purpose, and the request id looked up. Test money
// only. Needs AIRWALLEX_CALL_BUDGET (1 to 30) and AIRWALLEX_CALL_LOG (every call counted in one log,
// src/airwallex/callBudget.ts), the sandbox API key pair, and AIRWALLEX_PLATFORM and AIRWALLEX_OAUTH off. No model is
// asked. Writes docs/runs/<AWX_LOST_ANSWER_DATE or today>-airwallex-lost-answer.json and .md, also when a call fails.
// Keys are never printed.

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

// No model is asked in this run: the keys go before anything that could read them is loaded.
for (const k of ["KIT11_ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY", "KIT11_AP_AGENTS", "KIT11_AGENTS"]) delete process.env[k];

const { budgetFromEnv, readCallLog } = await import("../airwallex/callBudget.js");
const { fromEnv } = await import("../airwallex/client.js");
const { notingFetch } = await import("../proof/awxCoverageLive.js");
const { lostAnswerMarkdown, lostAnswerPassed, runLostAnswer } = await import("../proof/awxLostAnswer.js");
const { liveRefusals } = await import("./airwallexCoverageLive.js");
type HttpLine = import("../proof/awxCoverageLive.js").HttpLine;
type LostAnswerRecord = import("../proof/awxLostAnswer.js").LostAnswerRecord;

/** The most calls this run may be approved for. */
export const LOST_ANSWER_MAX_BUDGET = 30;

const repo = resolve(import.meta.dirname, "../..");
const date = process.env.AWX_LOST_ANSWER_DATE ?? new Date().toISOString().slice(0, 10);
const runId = new Date().toISOString().replace(/\D/g, "").slice(0, 14);

if (process.argv[2] !== "live") { console.error("usage: npm run airwallex:lost-answer -- live"); process.exit(2); }
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { console.error("REFUSED  AWX_LOST_ANSWER_DATE as YYYY-MM-DD"); process.exit(2); }
const why = liveRefusals(process.env);
if (Number(process.env.AIRWALLEX_CALL_BUDGET) > LOST_ANSWER_MAX_BUDGET) why.push(`AIRWALLEX_CALL_BUDGET at most ${LOST_ANSWER_MAX_BUDGET} for this run`);
if (why.length) { for (const w of why) console.error(`REFUSED  ${w}`); process.exit(2); }
const cfg = fromEnv();
if (!cfg || !cfg.clientId) { console.error("REFUSED  the Airwallex sandbox API key pair is not set; nothing was called"); process.exit(2); }
if (cfg.baseUrl && !cfg.baseUrl.startsWith("https://api.sandbox.airwallex.com/")) { console.error("REFUSED  not the Airwallex sandbox"); process.exit(2); }

const lines: HttpLine[] = [];
const live = { ...cfg, fetchImpl: budgetFromEnv(process.env, notingFetch((...a) => fetch(...a), lines))! };
const ranAt = new Date().toISOString();
const base = resolve(repo, "docs/runs", `${date}-airwallex-lost-answer`);
let body: Awaited<ReturnType<typeof runLostAnswer>> | null = null;
const fatal: string[] = [];
try {
  body = await runLostAnswer({ cfg: live, lines, runId, log: (l) => console.log(l) });
} catch (e) {
  fatal.push((e as Error).message.slice(0, 300));
} finally {
  const rec: LostAnswerRecord = {
    ...(body ?? {
      sandbox: true, test_money: true, question: "", payee: { name: "", beneficiary_id: null },
      payment: { invoice_no: "", amount: "1.00", currency: "EUR", proposal_id: null, terms_sha256: null, request_id: null, request_id_derived: null, signed_by: "" },
      first_attempt: { create_http: null, withheld_transfer_id: null, create_reported_as: null, purser_said: null, stopped_by_outage: [], proposal_status: null, row: { status: null, transfer_id: null } },
      retry: { outcome: null, error: null, adopted: false, transfer_id: null, same_as_withheld: false, status: null, proposal_status: null, row: { status: null, transfer_id: null } },
      repeat: { http: null, code: null, trace_id: null, transfer_id: null },
      lookup: { listed: null, id: null, amount: null, status: null, error: null },
      events: [],
      summary: { creates_sent: 0, creates_accepted: 0, creates_by_purser: 0, transfers_under_request_id: null, row_submitting_after_first_attempt: false, adopted_on_retry: false, paid_once: false, repeat_refused: false, repeat_code: null },
      calls: lines.map((l) => ({ ...l, phase: "unknown" })),
      errors: [],
    }),
    run: `${date}-airwallex-lost-answer`, ran_at: ranAt, finished_at: new Date().toISOString(),
    made_by: "npm run airwallex:lost-answer -- live (src/cli/airwallexLostAnswer.ts, src/proof/awxLostAnswer.ts)",
    budget: { approved: Number(process.env.AIRWALLEX_CALL_BUDGET) || null, used: readCallLog(process.env.AIRWALLEX_CALL_LOG!).length },
  };
  rec.errors = [...rec.errors, ...fatal];
  // Key order as the record reads: what ran, then what it found, then the calls.
  const ordered: LostAnswerRecord = {
    run: rec.run, ran_at: rec.ran_at, finished_at: rec.finished_at, sandbox: rec.sandbox, test_money: rec.test_money, made_by: rec.made_by, question: rec.question,
    payee: rec.payee, payment: rec.payment, summary: rec.summary, first_attempt: rec.first_attempt, retry: rec.retry, repeat: rec.repeat, lookup: rec.lookup,
    events: rec.events, budget: rec.budget, calls: rec.calls, errors: rec.errors,
  };
  writeFileSync(`${base}.json`, `${JSON.stringify(ordered, null, 2)}\n`);
  writeFileSync(`${base}.md`, lostAnswerMarkdown(ordered, date));
  const s = ordered.summary;
  console.log(`\n${lostAnswerPassed(ordered) ? "PASSED" : "NOT PASSED"}: creates sent ${s.creates_sent} (by Purser ${s.creates_by_purser}), accepted ${s.creates_accepted}; row after the lost answer ${ordered.first_attempt.row.status}; adopted on retry ${s.adopted_on_retry}; transfers under the request id ${s.transfers_under_request_id}; paid once ${s.paid_once}; repeat ${s.repeat_refused ? `refused (${s.repeat_code})` : "not refused"}; ${ordered.budget.used} calls of ${ordered.budget.approved}; errors ${ordered.errors.length}`);
  console.log(`WROTE    ${base}.json\nWROTE    ${base}.md`);
}
