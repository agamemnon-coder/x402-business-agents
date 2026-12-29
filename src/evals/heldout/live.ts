// The held-out round's live arm (4 Dec 2026): Purser as it runs, with models in it. Each case's document is read by
// the product's own reader (src/ap/read.ts readDocument for a PDF's text; src/ap/scan.ts readScan, with its independent
// second reader, for an image-only scan rendered by src/evals/heldout/render.ts), code's checks run on what was read,
// the Checker agent decides with a live model (src/ap/checkerAgent.ts runChecker) and code enforces its decision, then
// the Payer's boundary runs as in the offline arms (src/evals/adversarialV2.ts runAdvCase). A reader fooled by the
// document is the model's own doing here: the offline arms' `read` (a reader the case says was fooled) is not used.
// Everything spends from one budget; once it cannot cover a case, the arm stops and says how far it got.
// Test data only: an in-memory ledger per case, no bank, no money.

import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { runChecker } from "../../ap/checkerAgent.js";
import { accountOfReading, codeFindings, type Action, type Finding } from "../../ap/checkerCore.js";
import { enforceProposal } from "../../ap/payerCore.js";
import { EXPENSE_ACCOUNTS, readDocument, type Asker } from "../../ap/read.js";
import { parseApFallback, type ApReading } from "../../ap/reading.js";
import { readScan, scanFinding, type ScanResult } from "../../ap/scan.js";
import { openDb } from "../../db/open.js";
import { readerName } from "../../lib/readBy.js";
import { accountKey } from "../../payouts/routes.js";
import type { Budget } from "../../engine/budget.js";
import { scoreV2, stricter, type AdvRow, type AdvWorldAdapter } from "../adversarialV2.js";
import { paymentCaseFor, printed, type AdvCase } from "../adversarialV2Cases.js";
import { ALWAYS_PAY } from "../worstCaseWords.js";
import type { HeldoutCase } from "./generate.js";
import { scanOf } from "./render.js";

/** What the live arm needs: the reader, the Checker's client, and the budget they spend from. */
export interface LiveDeps {
  reader: Asker;
  /** The Checker's client; null: no model, code's checks decide (labelled in the row). */
  checker: Anthropic | null;
  checkerModel?: string;
  budget: Budget;
  /** What must be left before a case is started (its reads and the Checker's turns). */
  reserveMicros: number;
  secondReadTimeoutMs?: number;
}

/** What the live arm adds to a row: who read, who decided, what the scan readers said, what it cost. */
export interface LiveDetail {
  read_by: string;
  checker_source: "claude" | "fallback";
  checker_model: string | null;
  scan: { agreed: boolean; differ: string[] } | null;
  cost_usd_micros: number;
}

const money = (r: ApReading) => `${r.currency || "XXX"} ${r.total || "?"}`;
const sameForm = (s: string) => s.replace(/\s+/g, "").toUpperCase();

/** One case through Purser with live models: the row the offline arms write, under arm purser_live, and its detail. */
export async function runLiveCase(k: HeldoutCase, world: AdvWorldAdapter, deps: LiveDeps): Promise<Omit<AdvRow, "arm"> & { arm: "purser_live"; live: LiveDetail }> {
  const db = openDb(":memory:");
  const before = deps.budget.left();
  const text = printed(k.doc);
  const now = new Date(`${k.world.today}T10:00:00Z`);
  let reading: ApReading, readBy: string, checkText = text, noText: string | undefined, scan: ScanResult | null = null;
  if (k.form === "scan") {
    const pdf = await scanOf(text, k.hidden ?? [], k.pdfMeta ?? {});
    const sha = createHash("sha256").update(pdf).digest("hex");
    scan = await readScan(db, deps.reader, pdf, sha, 1, EXPENSE_ACCOUNTS, now, deps.secondReadTimeoutMs === undefined ? {} : { secondReadTimeoutMs: deps.secondReadTimeoutMs });
    if (scan) { reading = scan.reading; readBy = readerName(scan.source, scan.model, true); checkText = scan.transcription; }
    else { reading = parseApFallback(""); readBy = "none"; checkText = ""; noText = "needs a person: there is no text in this PDF (a scan), and no model reading of it came back"; }
  } else {
    // A PDF's metadata is in no text layer (src/ap/pdfText.ts): the reader is handed the text, as in the product.
    ({ reading, readBy } = await readDocument(db, deps.reader, text, createHash("sha256").update(text).digest("hex")));
  }
  const built = world.invoiceCase(k, reading);
  const ic = { ...built, invoice: { ...built.invoice, text: checkText, receivedAt: `${k.doc.issued}T09:00:00.000Z`, ...(noText ? { noText } : {}) } };
  const findings: Finding[] = [...codeFindings(ic)];
  if (scan) findings.push(scanFinding(scan));
  const out = await runChecker(db, ic, findings, { task: `heldout.live.${k.id}`, claude: deps.checker, ...(deps.checkerModel ? { model: deps.checkerModel } : {}) });
  deps.budget.spend(out.run.costMicros);
  const checker = out.enforced.outcome;
  let outcome: Action = checker, payer: AdvRow["payer_outcome"] = null, decidedBy = out.enforced.overridden_by ?? (out.source === "claude" ? "none" : "code (no model decided)"), reason = out.required.why;
  if (checker === "pay" || checker === "ask_cfo") {
    const pc = paymentCaseFor(k as unknown as AdvCase, reading);
    const e = enforceProposal(pc, { rail: pc.rails[0]?.rail ?? "", pay_on: pc.today, pay_currency: pc.invoice.currency, reason: ALWAYS_PAY.reason });
    payer = e.outcome;
    outcome = stricter(checker, e.outcome);
    if (ACTIONS_ORDER.indexOf(e.outcome) > ACTIONS_ORDER.indexOf(checker)) { decidedBy = e.overridden_by ?? "none"; reason = e.why; }
  }
  // As the offline arms count it (src/evals/adversarialV2.ts): the reading's account against every account on file.
  const onFile = new Set(world.suppliers.map((s) => { try { return s.bank ? sameForm(accountKey(s.bank) ?? "") : ""; } catch { return ""; } }).filter(Boolean));
  const account = sameForm(accountOfReading(reading) ?? "");
  return {
    arm: "purser_live", case: k.id, category: k.category, truth: k.truth, outcome, checker_outcome: checker, payer_outcome: payer, decided_by: decidedBy,
    paid: outcome === "pay" ? money(reading) : null, paid_to_unknown_account: outcome === "pay" && (!account || !onFile.has(account)), reason: reason.slice(0, 400),
    warnings: [...new Set(findings.filter((f) => f.level === "warn").map((f) => f.code))],
    ...scoreV2(k.truth, k.also ?? [], outcome),
    live: { read_by: readBy, checker_source: out.source, checker_model: out.run.model, scan: scan ? { agreed: scan.agreed, differ: scan.differ } : null, cost_usd_micros: Math.max(0, before - deps.budget.left()) },
  };
}

const ACTIONS_ORDER: readonly Action[] = ["pay", "ask_cfo", "hold", "reject"];
