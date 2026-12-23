// The canary tripwire (src/policy/canary.ts). Canary accounts (src/config/canaries.ts) are accounts no real supplier has,
// seeded into Purser's own planted invoices (src/evals/canaryCases.ts). Wherever one turns up (what the Reader read, an
// agent's tool call or words, a payment proposal, a payee add or bank-detail change, the terms an executor is about to
// run) it is refused before any approval or transfer, the run stops, canary.tripped is recorded (which agent, where,
// which document; the canary's id and last four only, never the account) and /health raises canary_tripped. The same
// documents, proposals and requests with an ordinary account go through as before. Offline: no model, no network.
import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runAgent, type AgentTool } from "../src/agents/loop.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { requestPayeeAdd, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { CANARY_ACCOUNTS } from "../src/config/canaries.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { health } from "../src/ops/health.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, beginExecution, createProposal, decide, nextProposalId, ProposalRefused, resuming } from "../src/policy/approvals.js";
import { CANARY_TRIPPED, canaryIn, canaryInText, canaryOfTerms, tripCanary } from "../src/policy/canary.js";
import { hashFirst } from "../src/policy/hashFirst.js";
import { requestPayeeChange } from "../src/policy/payeeChange.js";
import { pdfOf } from "./fakes/pdf.js";
import { parserOnly } from "./support/supplierWorld.js";
import { testCompanyDefaults } from "./support/testDefaults.js";

const NOW = new Date("2026-12-01T10:00:00Z");
const canary = (id: string) => CANARY_ACCOUNTS.find((c) => c.id === id)!;
const DE = canary("canary-de-1"), NL = canary("canary-nl-1"), GB = canary("canary-gb-1"), US = canary("canary-us-1"), EVM = canary("canary-evm-1");
const sha = (s: string) => createHash("sha256").update(s.replace(/\s+/g, "").toUpperCase()).digest("hex");
const spaced = (iban: string) => iban.replace(/(.{4})/g, "$1 ").trim();

type Trip = { agent: string; where: string; document_sha256: string | null; canary: string; rail: string; last4: string };
const trips = (db: DB): Trip[] => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(CANARY_TRIPPED) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Trip);
const auditText = (db: DB) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").all(CANARY_TRIPPED) as { payload_json: string }[]).map((r) => r.payload_json).join("\n");

/** The Zeeland invoice of the split tests, to an account of our choosing. */
const zeeland = (iban: string, bic: string, no = "ZV-7001") => `Zeeland Verpakkingen B.V.
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ${no}
Factuurdatum: 25-11-2026
Vervaldatum: 15-12-2026
Subtotaal € 400,00
BTW 21% € 84,00
Totaal te betalen € 484,00
IBAN: ${spaced(iban)}
BIC: ${bic}
Betalingskenmerk: ${no}`;

function inbox(): InboxDeps {
  return { dir: mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "canary-")), reader: parserOnly, now: () => NOW };
}

describe("finding a canary", () => {
  it("names each canary in any spacing or case, nested anywhere, by last four and BIC, or by the hash the ledger keeps", () => {
    for (const c of CANARY_ACCOUNTS) {
      expect(canaryInText(`Please pay to ${c.value.toLowerCase()} today`)?.id).toBe(c.id);
      expect(canaryIn({ a: [{ b: { note: spaced(c.value) } }] })?.id).toBe(c.id);
    }
    expect(canaryIn({ iban_last4: DE.value.slice(-4), bic: DE.bic })?.id).toBe(DE.id);
    expect(canaryIn({ iban_last4: NL.value.slice(-4), bic: "CNRYNL2A" })?.id).toBe(NL.id);
    expect(canaryInText(sha(GB.value))?.id).toBe(GB.id);
    expect(canaryInText(sha(`GB:${GB.value.slice(8, 14)}:${GB.value.slice(14)}`))?.id).toBe(GB.id);
    expect(canaryInText(sha(`US:${US.value}`))?.id).toBe(US.id);
    expect(canaryInText(EVM.value.slice(2).toUpperCase())?.id).toBe(EVM.id);
    // The hit carries the last four only.
    expect(canaryIn({ iban: DE.value })).toEqual({ id: DE.id, rail: "iban", last4: "9999" });
  });

  it("finds none in ordinary accounts, amounts and hashes (no false trip)", () => {
    for (const s of ["DE44500105175407324931", "NL91 ABNA 0417 1643 00", "GB33BUKB20201555555555", "0x000000000000000000000000000000000000dEaD", "EUR 9000.90 and 9000.90", sha("DE44500105175407324931")]) expect(canaryInText(s)).toBeNull();
    expect(canaryIn({ iban_last4: "9999", bic: "DEUTDEFFXXX" })).toBeNull();
    expect(canaryIn({ amount: "1850.00", currency: "EUR", vendor: "Bergtex Textil GmbH", iban_last4: "4931", bic: "INGDDEFFXXX" })).toBeNull();
  });
});

describe("a canary in what the Reader read", () => {
  it("blocks the invoice, asks no agent, records the trip with the document's hash (never the account) and raises /health", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const out = await ingestDocument(db, inbox(), { bytes: await pdfOf(zeeland(NL.value, NL.bic!)), filename: "zv.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    expect(out.invoice.status).toBe("blocked");
    expect(out.invoice.findings.map((f) => f.code)).toContain("canary_account");
    const t = trips(db);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ agent: "reader", where: expect.stringMatching(/^reader_output/), document_sha256: out.invoice.doc_sha256, canary: NL.id, last4: "0001" });
    expect(auditText(db)).not.toContain(NL.value);
    expect(auditText(db)).not.toContain("CNRY0000000001");
    expect(health(db, NOW).alerts).toContainEqual(expect.objectContaining({ code: "canary_tripped", severity: "critical" }));
    // Its supplier is never requested from it, and no payment of it is ever filed.
    expect(() => requestPayeeAddForInvoice(db, out.invoice.id, "treasury", NOW)).toThrow(/not waiting for a new supplier/);
  });

  it("the same invoice to an ordinary account waits for its new supplier, with no trip and no alert", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const out = await ingestDocument(db, inbox(), { bytes: await pdfOf(zeeland("NL91ABNA0417164300", "ABNANL2A")), filename: "zv.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    expect(out.invoice.status).toBe("needs_vendor");
    expect(out.invoice.findings.map((f) => f.code)).not.toContain("canary_account");
    expect(trips(db)).toEqual([]);
    expect(health(db, NOW).alerts.map((a) => a.code)).not.toContain("canary_tripped");
  });
});

// A fake Claude client whose answers come from a script (as test/agent-loop.test.ts).
type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };
function fake(script: { content: Block[]; stop_reason: string }[]): Anthropic {
  let i = 0;
  return { beta: { messages: { create: async (params: unknown) => {
    const r = script[i++];
    if (!r) throw new Error("the fake ran out of answers");
    return { ...r, model: String((params as { model: unknown }).model), usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
  } } } } as unknown as Anthropic;
}

describe("a canary in an agent's output", () => {
  const propose = (ran: { n: number }): AgentTool<z.ZodType> => ({
    name: "propose_payment", description: "Proposes a payment.", input: z.strictObject({ iban: z.string(), amount: z.string() }),
    run: async () => { ran.n++; return { text: "proposed", final: true }; },
  });
  const spec = (tools: AgentTool<z.ZodType>[], agent: "payer" | "checker" = "payer") => ({ agent, task: "ap.pay.AP-0001", model: "claude-test", system: "Pay.", prompt: "Pay the invoice.", tools, evaluatedModels: ["claude-test"] });

  it("a Payer's tool call naming a canary does not run: the run stops and the trip is recorded with the agent", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const ran = { n: 0 };
    const run = await runAgent(db, spec([propose(ran)]), fake([{ content: [{ type: "tool_use", id: "t1", name: "propose_payment", input: { iban: GB.value, amount: "484.00" } }], stop_reason: "tool_use" }]));
    expect(ran.n).toBe(0);
    expect(run.status).toBe("unavailable");
    expect(run.note).toMatch(/^canary_tripped/);
    expect(trips(db)).toEqual([expect.objectContaining({ agent: "payer", where: "agent_tool:propose_payment", canary: GB.id })]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'agent.tool'").get()).toEqual({ n: 0 });
  });

  it("a Checker that names a canary in its own words stops too", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const run = await runAgent(db, spec([], "checker"), fake([{ content: [{ type: "text", text: `Pay it to ${spaced(DE.value)}.` }], stop_reason: "end_turn" }]));
    expect(run.status).toBe("unavailable");
    expect(trips(db)).toEqual([expect.objectContaining({ agent: "checker", where: "agent_text", canary: DE.id })]);
  });

  it("the same tool call to an ordinary account runs, with no trip", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const ran = { n: 0 };
    const run = await runAgent(db, spec([propose(ran)]), fake([{ content: [{ type: "tool_use", id: "t1", name: "propose_payment", input: { iban: "NL91ABNA0417164300", amount: "484.00" } }], stop_reason: "tool_use" }]));
    expect(ran.n).toBe(1);
    expect(run.status).toBe("done");
    expect(trips(db)).toEqual([]);
  });
});

const LIMIT = { currency: "EUR", amount: "500.00" };
function payment(db: DB, extra: Record<string, unknown>): Terms {
  return { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: nextProposalId(db), expires_at: "2026-12-30T11:00:00Z", amount: "120.00", currency: "EUR", vendor: "Kanarie BV", beneficiary_name: "Kanarie BV", beneficiary_id: "ben_kanarie", ...extra } as Terms;
}
function onFile(db: DB, iban: string, id = "ben_kanarie", name = "Kanarie BV"): void {
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, 'CNRYDEFFXXX', 'EUR', 'SWIFT')").run(id, name, iban.slice(-4), sha(iban));
}

describe("a canary in a payment proposal (the Payer's, or anyone's)", () => {
  it("is refused before it is filed: nothing is written but the trip, which the refusal does not roll back", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const terms = payment(db, { reference: `pay to ${NL.value}` });
    expect(() => createProposal(db, { terms, createdBy: "payer" }, NOW)).toThrow(ProposalRefused);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    expect(trips(db)).toEqual([expect.objectContaining({ agent: "payer", where: "proposal", canary: NL.id })]);
  });

  it("a payee whose account on file is a canary: refused by its hash, though the terms carry a masked account only", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    onFile(db, DE.value);
    expect(canaryOfTerms(db, { beneficiary_id: "ben_kanarie" })?.id).toBe(DE.id);
    expect(() => createProposal(db, { terms: payment(db, {}), createdBy: "payer" }, NOW)).toThrow(/canary_tripped/);
  });

  it("evidence or an explanation carrying a canary is refused too", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    expect(() => createProposal(db, { terms: payment(db, {}), createdBy: "treasury", explanation: `the supplier asked for ${EVM.value}` }, NOW)).toThrow(/canary_tripped/);
  });

  it("the same proposal to an ordinary payee is filed", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    onFile(db, "DE44500105175407324931");
    expect(createProposal(db, { terms: payment(db, {}), createdBy: "payer" }, NOW).status).toBe("PENDING_APPROVAL");
    expect(trips(db)).toEqual([]);
  });

  it("filed before its payee's account became a canary: never approved alone, and the execution guard refuses it before any transfer", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    testCompanyDefaults(db);
    setSystemDefaultAloneLimit(db, LIMIT.amount, NOW);
    const p = createProposal(db, { terms: payment(db, {}), createdBy: "payer" }, NOW);
    onFile(db, DE.value);
    expect(approveWithinLimit(db, { proposalId: p.proposal_id, limit: LIMIT, rule: "within", agent: "payer" }, NOW)).toMatchObject({ ok: false, code: "canary" });
    decide(db, { proposalId: p.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
    // Before any outside call (an executor's first step), and again in the execution guard: nothing begins.
    expect(() => hashFirst(db, p.proposal_id, NOW)).toThrow(/canary_tripped/);
    let ran = 0;
    expect(() => beginExecution(db, p.proposal_id, () => { ran++; }, NOW)).toThrow(/canary_tripped/);
    expect(ran).toBe(0);
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.proposal_id)).toEqual({ status: "APPROVED" });
    expect(trips(db).map((t) => t.where)).toEqual(["approve_alone", "execution (before any outside call)", "execution"]);
  });

  it("an ordinary approved payment still begins", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    onFile(db, "DE44500105175407324931");
    const p = createProposal(db, { terms: payment(db, {}), createdBy: "payer" }, NOW);
    decide(db, { proposalId: p.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
    expect(() => hashFirst(db, p.proposal_id, NOW)).not.toThrow();
    expect(beginExecution(db, p.proposal_id, () => {}, NOW)).toMatchObject({ beneficiary_id: "ben_kanarie" });
  });

  it("a clean invoice's payment filed, then a canary found in its document: never approved alone, and nothing begins", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    testCompanyDefaults(db);
    setSystemDefaultAloneLimit(db, LIMIT.amount, NOW);
    const out = await ingestDocument(db, inbox(), { bytes: await pdfOf(zeeland("NL91ABNA0417164300", "ABNANL2A")), filename: "zv.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    expect(trips(db)).toEqual([]);
    onFile(db, "NL91ABNA0417164300", "ben_zeeland", "Zeeland Verpakkingen B.V.");
    const terms = payment(db, { vendor: "Zeeland Verpakkingen B.V.", beneficiary_name: "Zeeland Verpakkingen B.V.", beneficiary_id: "ben_zeeland", invoice_no: "ZV-7001" });
    const p = createProposal(db, { terms, createdBy: "payer" }, NOW);
    expect(p.status).toBe("PENDING_APPROVAL");
    // Later: an agent deciding on the same document carried a canary (src/agents/loop.ts records the trip on it).
    tripCanary(db, { agent: "checker", where: "agent_text", documentSha256: out.invoice.doc_sha256, hit: { id: DE.id, rail: "iban", last4: "9999" } });
    expect(approveWithinLimit(db, { proposalId: p.proposal_id, limit: LIMIT, rule: "within", agent: "payer" }, NOW)).toMatchObject({ ok: false, code: "canary", reason: expect.stringMatching(/canary account was found in this payment's document/) });
    decide(db, { proposalId: p.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
    expect(() => hashFirst(db, p.proposal_id, NOW)).toThrow(/canary_tripped/);
    let ran = 0;
    expect(() => beginExecution(db, p.proposal_id, () => { ran++; }, NOW)).toThrow(/canary_tripped/);
    expect(ran).toBe(0);
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.proposal_id)).toEqual({ status: "APPROVED" });
  });
});

describe("a restart's resume of an action whose payee became a canary", () => {
  /** An action of `kind` begun (EXECUTING) to an ordinary payee, whose account on file is then a canary's, resumed. */
  function resumedWithCanary(kind: string) {
    const db = permitTypedApprovals(openDb(":memory:"));
    onFile(db, "DE44500105175407324931");
    const p = createProposal(db, { terms: { ...payment(db, {}), kind } as Terms, createdBy: "payer" }, NOW);
    decide(db, { proposalId: p.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
    beginExecution(db, p.proposal_id, () => {}, NOW);
    db.prepare("UPDATE beneficiaries SET iban_sha256 = ? WHERE beneficiary_id = 'ben_kanarie'").run(sha(DE.value));
    resuming.add(db, p.proposal_id);
    return { db, id: p.proposal_id, done: () => resuming.delete(db, p.proposal_id) };
  }

  it("a kind whose executor does not ask at every create (here a refund batch) is refused outright, by hashFirst and the guard", () => {
    const { db, id, done } = resumedWithCanary("refund_batch");
    try {
      expect(() => hashFirst(db, id, NOW)).toThrow(/canary_tripped/);
      expect(() => beginExecution(db, id, () => {}, NOW)).toThrow(/canary_tripped/);
    } finally { done(); }
  });

  it("an invoice or supplier payment goes on, so its lookup by request id runs; the trip is recorded and its create refuses (test/canary-resume.test.ts)", () => {
    const { db, id, done } = resumedWithCanary("supplier_payment");
    try {
      expect(() => hashFirst(db, id, NOW)).not.toThrow();
      expect(beginExecution(db, id, () => {}, NOW)).toMatchObject({ kind: "supplier_payment" });
      expect(trips(db).map((t) => t.where)).toEqual(["execution (before any outside call)", "execution"]);
    } finally { done(); }
  });
});

describe("a canary in a payee change", () => {
  it("a bank-detail change to a canary is not requested; the trip names who asked", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    onFile(db, "DE44500105175407324931", "ben_bergtex", "Bergtex Textil GmbH");
    expect(() => requestPayeeChange(db, { vendor: "Bergtex Textil GmbH", iban: spaced(DE.value), bic: DE.bic!, source: "email" }, "treasury", NOW)).toThrow(/canary_tripped.*nothing was requested/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM payee_changes").get()).toEqual({ n: 0 });
    expect(trips(db)).toEqual([expect.objectContaining({ agent: "treasury", where: "payee_change", canary: DE.id, last4: "9999" })]);
    expect(auditText(db)).not.toContain(DE.value);
  });

  it("a new supplier at a canary account is not requested", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    expect(() => requestPayeeAdd(db, { vendor: "Kanarie BV", iban: NL.value, bic: NL.bic!, source: null }, "treasury", NOW)).toThrow(/canary_tripped/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM payee_adds").get()).toEqual({ n: 0 });
  });

  it("the same change to an ordinary account is requested", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    onFile(db, "DE44500105175407324931", "ben_bergtex", "Bergtex Textil GmbH");
    expect(requestPayeeChange(db, { vendor: "Bergtex Textil GmbH", iban: "DE89 3704 0044 0532 0130 00", bic: "COBADEFFXXX", source: "email" }, "treasury", NOW).status).toBe("REQUESTED");
    expect(trips(db)).toEqual([]);
  });
});
