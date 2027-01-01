// Money-path review, 22 Dec 2026, must fix 1: a task mandate for one month's invoices ("pay December's supplier
// invoices") was judged on the invoice date the model wrote. A model that read 2 December on an invoice that prints
// 2 November got it paid alone, without a signature. For a mandate with a month the date must be one Purser's own
// parser read, and every date that was read, the model's too, must fall in that month; with no parser date the payment
// waits for the CFO's signature. The whole way is run here: an upload, the checks, Pay, code's last check of the terms.
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import type { Asker } from "../src/ap/read.js";
import { openDb, type DB } from "../src/db/open.js";
import { budgetedClient, type ClaudeAccess } from "../src/engine/budget.js";
import { EngineHost } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { approveWithinLimit, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { grantChange, mandateCheck } from "../src/policy/taskMandates.js";
import type { TaskMandate } from "../src/policy/taskMandateCore.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const NOW = new Date("2026-12-10T10:00:00Z");
// The whole day stands still at NOW: the execution also looks at the clock itself, and a payment signed then has expired by today.
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: NOW }); });
afterAll(() => { vi.useRealTimers(); });
const RP = "purser.example", ORIGIN = `https://${RP}`;
const MANDATE: TaskMandate = {
  agent: "treasury", purpose: "December supplier invoices", kinds: ["invoice_payment", "supplier_payment"], invoice_month: "2026-12",
  currency: "EUR", total: "500.00", payees: ["Bergtex Textil GmbH"], from: "2026-12-01", until: "2026-12-31", status: "active",
};
/** EUR 185.00, inside the limit to pay alone; the date it prints is the one given, or none. */
const bill = (printed: string | null) => {
  const small = EN.replace("1,554.62", "155.46").replace("295.38", "29.54").replace("1,850.00", "185.00").replace("16 November 2026", "31 December 2026");
  return printed === null ? small.split("\n").filter((l) => !/^Invoice date:/.test(l)).join("\n") : small.replace("2 November 2026", printed);
};

/** The Checker says pay, the Payer proposes today: the agents, stood in by the tools they are handed. */
function agentsSayPay(): Anthropic {
  let n = 0;
  const create = async (r: { model: string; tools?: { name: string }[]; messages: { role: string; content: unknown }[] }) => {
    const tools = new Set((r.tools ?? []).map((t) => t.name));
    const first = !r.messages.some((m) => m.role === "assistant");
    const use = (name: string, input: unknown) => ({ type: "tool_use", id: `tu_${++n}`, name, input });
    const last = r.messages.at(-1)!.content;
    const told = Array.isArray(last) ? last.map((b: { content?: unknown }) => String(b.content ?? "")).join("\n") : "";
    const content = tools.has("decide")
      ? [first ? use("supplier_on_file", {}) : use("decide", { action: "pay", reason: "Bergtex is on file and the bank details match; the totals add up.", findings: [] })]
      : tools.has("propose_payment")
        ? first ? [use("supplier_rails", {}), use("due_date", {})]
          : [use("propose_payment", { rail: /\bbank_local\b/.test(told) ? "bank_local" : "bank_swift", pay_on: "2026-12-10", pay_currency: "EUR", reason: "Pay today from EUR, so every balance stays above its floor." })]
        : [{ type: "text", text: "nothing to do" }];
    return { id: `msg_${++n}`, _request_id: `req_${n}`, type: "message", role: "assistant", model: r.model, stop_reason: content[0]!.type === "tool_use" ? "tool_use" : "end_turn", content,
      usage: { input_tokens: 1500, output_tokens: 120, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
  };
  return { beta: { messages: { create } } } as unknown as Anthropic;
}

let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: NOW.toISOString() });

/** The mandate, granted as the CFO does it: a policy change signed with the passkey. */
async function grant(db: DB): Promise<void> {
  const phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, NOW);
  await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, NOW);
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), NOW);
  const change = proposePolicyChange(db, { changes: [grantChange("dec-suppliers", MANDATE)], reason: "task mandate dec-suppliers" }, "human", NOW);
  const signed = item("assertion", { proposal_id: change.proposal_id, terms_sha256: change.terms_sha256, credential: phone.sign({ challenge: challengeFor(change.terms_sha256), origin: ORIGIN, rpId: RP, counter: 1 }) }, change.proposal_id);
  expect((await processAssertion(db, signed, NOW)).status).toBe("approved");
  executePolicyChange(db, change.proposal_id, NOW);
}

/** The engine with the mandate signed; the model reads every field right and writes `modelDate` as the invoice's date. */
async function world(modelDate: string | null, agents: boolean) {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const reader = { ask: async (a: { task: string }, fallback: () => unknown) => {
    const own = fallback() as Record<string, unknown>;
    if (modelDate === null || !/^ap\.(re)?read:/.test(a.task)) return { value: own, source: "fallback", model: null, note: "no key" };
    return { value: { ...own, issue_date: modelDate }, source: "claude", model: "stand-in" };
  } } as unknown as Asker;
  const claude: ClaudeAccess = {
    reserve: async () => ({ ok: true, reservation: { micros: 250_000, settle: async () => undefined } }),
    reader: () => reader as never, agents: (budget) => budgetedClient(agentsSayPay(), budget),
    status: async () => ({ on: true, cap_micros: 400_000, spent_micros: null }),
  };
  const host = new EngineHost({
    db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now: () => NOW,
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Mandate Co", lang: "en" }, vault: null, feed: null, aloneLimit: { currency: "EUR", amount: "500.00" },
    ...(agents ? { claude } : {}),
  });
  await host.seed();
  await grant(db);
  const pay = async (printed: string | null) => {
    const up = (await host.upload({ bytes: await pdfOf(bill(printed)), filename: "a.pdf" })).invoice!;
    expect(up, JSON.stringify(up.findings)).toMatchObject({ status: "ready", total: "185.00" });
    const p = await host.propose(up.id, undefined, undefined, undefined, "pressed"); // A person pressed Pay, so the mandate is what is left to ask.
    if (!p.ok) throw new Error(p.reason);
    const refused = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'task_mandate.refused' AND subject = ?").all(p.proposal.id) as { payload_json: string }[];
    return { status: p.proposal.status, alone: p.alone, codes: refused.map((r) => (JSON.parse(r.payload_json) as { code: string }).code), why: refused.map((r) => (JSON.parse(r.payload_json) as { reason: string }).reason).join(" "), db, id: up.id };
  };
  return { db, host, pay };
}
const WAITS = { status: "PENDING_APPROVAL", alone: undefined, codes: ["mandate_purpose"] };

for (const agents of [false, true]) {
  describe(`a task mandate for one month's invoices, ${agents ? "with the Checker and the Payer running" : "by code alone"}`, { timeout: 60_000 }, () => {
    it("the invoice prints another month and the model says this one: never paid alone, the CFO signs", async () => {
      const r = await (await world("2026-12-02", agents)).pay("2 November 2026");
      expect(r).toMatchObject(WAITS);
      expect(r.why).toMatch(/dated 2026-11-02/);
    });

    it("the invoice prints this month and the model says another: the two do not agree, so the CFO signs", async () => {
      const r = await (await world("2026-11-02", agents)).pay("2 December 2026");
      expect(r).toMatchObject(WAITS);
      expect(r.why).toMatch(/2026-11-02/);
    });

    it("only the model gives a date: Purser's own parser read none, so the date is not known and the CFO signs", async () => {
      const r = await (await world("2026-12-02", agents)).pay(null);
      expect(r).toMatchObject(WAITS);
      expect(r.why).toMatch(/date is not known/);
    });

    it("an invoice read before the parser's date was kept (NULL) is not known either", async () => {
      const w = await world("2026-12-02", agents);
      const up = (await w.host.upload({ bytes: await pdfOf(bill("2 December 2026")), filename: "a.pdf" })).invoice!;
      w.db.prepare("UPDATE ap_invoices SET own_issue_date = NULL WHERE id = ?").run(up.id);
      const p = await w.host.propose(up.id);
      expect(p).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } });
      expect((p as { alone?: unknown }).alone).toBeUndefined();
      expect(w.db.prepare("SELECT json_extract(payload_json, '$.code') AS c FROM audit_log WHERE event = 'task_mandate.refused'").all()).toEqual([{ c: "mandate_purpose" }]);
    });

    // Since the scan rule (src/ap/checkerCore.ts scan_needs_person) no scan gets as far as a mandate; the gate itself, below, still refuses a date only a model read.
    it("a scan never pays under a mandate: a person signs it, whatever date the model transcribed", async () => {
      const w = await world("2026-12-02", agents);
      const up = (await w.host.upload({ bytes: await pdfOf(bill("2 December 2026")), filename: "a.pdf" })).invoice!;
      w.db.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, agreed, differ_json, boxes_json, readings, model, read_at, transcription) SELECT id, doc_sha256, 1, '[]', '[]', 2, 'stand-in', ?, 'x' FROM ap_invoices WHERE id = ?").run(NOW.toISOString(), up.id);
      expect(await w.host.propose(up.id)).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code", why: "This is a scan, so you sign it." } });
    });

    it("both read a day of the month: paid alone under the mandate, as the CFO allowed", async () => {
      expect(await (await world("2026-12-02", agents)).pay("2 December 2026")).toMatchObject({ status: "EXECUTED", codes: [], alone: { by: agents ? "agents" : "code" } });
    });
  });
}

describe("the gate itself", () => {
  it("needs the parser's own date, and every date that was read in the month; a caller that names only a model's date is refused", async () => {
    const { db } = await world(null, false);
    const check = (issueDate: string | null | undefined, alsoRead?: readonly (string | null)[]) => {
      const r = mandateCheck(db, { agent: "payer", kind: "invoice_payment", terms: { amount: "10.00", currency: "EUR", vendor: "Bergtex Textil GmbH" }, issueDate, ...(alsoRead ? { alsoRead } : {}) }, NOW);
      return r.ok ? "ok" : r.code;
    };
    expect(check("2026-12-02")).toBe("ok");
    expect(check("2026-12-02", ["2026-12-03", "", null])).toBe("ok");
    expect(check("2026-12-02", ["2026-11-30"])).toBe("mandate_purpose");
    expect(check(null, ["2026-12-02"])).toBe("mandate_purpose");
    expect(check("", ["2026-12-02"])).toBe("mandate_purpose");
    expect(check(undefined, ["2026-12-02"])).toBe("mandate_purpose");
    // No calendar date, and a date in words, are no date; a model's that is none is not one that was read.
    expect(check("2026-12-32")).toBe("mandate_purpose");
    expect(check("2 December 2026")).toBe("mandate_purpose");
  });

  it("approveWithinLimit with a model's date beside the parser's in another month approves nothing", async () => {
    const { db } = await world(null, false);
    setSystemDefaultAloneLimit(db, "500.00", NOW);
    const id = nextProposalId(db);
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-12-20T11:00:00Z", amount: "10.00", currency: "EUR", vendor: "Bergtex Textil GmbH", beneficiary_name: "Bergtex Textil GmbH" } as Terms, createdBy: "treasury" }, NOW);
    const r = approveWithinLimit(db, { proposalId: id, limit: { currency: "EUR", amount: "500.00" }, rule: "within the limit", agent: "payer", invoice: { issueDate: "2026-11-02", alsoRead: ["2026-12-02"] } }, NOW);
    expect(r).toMatchObject({ ok: false, code: "mandate" });
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id)).toEqual({ status: "PENDING_APPROVAL" });
  });
});
