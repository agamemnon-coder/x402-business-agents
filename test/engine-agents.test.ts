// Task A6: the payables agents in the cloud engine (src/engine/host.ts). The Checker decides on an invoice as it is read,
// the Coder codes it before its accrual is booked, and the Payer proposes on the engine's plan when the CFO opens Pay;
// all within the action's reservation (src/engine/budget.ts budgetedClient), code enforcing every boundary. Claude is a
// stand-in that plays each agent by its tools: no request leaves the process. Breaks if an agent's decision is not in
// the events with its request id, if the switch-off path stops writing code's labelled fallback, if a call is sent
// whose worst case does not fit the action, or if the status says "live" while Claude may not be asked.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { unmatchedWarning } from "../src/payouts/unmatchedLines.js";
import { ClaudeReader } from "../src/claude/reader.js";
import { openDb, type DB } from "../src/db/open.js";
import { actionBudget, budgetedClient, type ClaudeAccess, type CappedReason } from "../src/engine/budget.js";
import { publicEvent, type EventRow } from "../src/engine/events.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { eventLine } from "../cloud/src/tryEvents.js";
import { TRY_ALONE_LIMIT } from "../src/config/policy.js";
import { ensureSchema } from "../cloud/src/app.js";
import { sqliteSql } from "../cloud/src/node.js";
import { claudeReadsUsed, withPilotAllowance } from "../cloud/src/pilotReads.js";
import { ALONE_SAMPLE, SAMPLE_SOURCES, samplePdf } from "../src/engine/tryWorld.js";
import { onSampleDay } from "./support/sampleDay.js";

onSampleDay();

type Block = { type: "tool_use"; id: string; name: string; input: unknown } | { type: "text"; text: string };
interface Req { model: string; max_tokens: number; tools?: { name: string }[]; messages: { role: string; content: unknown }[] }

/** The last tool results the agent got, as text: the stand-in reads them like the model would. */
const lastResults = (r: Req): string => {
  const last = r.messages.at(-1)?.content;
  return Array.isArray(last) ? last.map((b: { content?: unknown }) => (typeof b.content === "string" ? b.content : "")).join("\n") : "";
};

/**
 * Claude, stood in: by the tools it is handed, it plays the Checker (looks the supplier up, then decides to pay), the
 * Coder (reads the lines and the VAT arithmetic, then codes every line on the rate that reproduces the VAT) or the
 * Payer (reads the rails and the due date, then proposes the first rail on the due date's today). Each answer carries
 * a request id.
 */
function standInClaude(o: { checker?: "pay" | "ask_cfo"; payOnDue?: boolean } = {}) {
  const seen: Req[] = [];
  let n = 0;
  const create = async (r: Req) => {
    seen.push(r);
    const id = `req_a6_${++n}`;
    const tools = new Set((r.tools ?? []).map((t) => t.name));
    const turn = r.messages.filter((m) => m.role === "assistant").length;
    const use = (name: string, input: unknown): Block => ({ type: "tool_use", id: `tu_${n}_${name}`, name, input });
    let content: Block[];
    if (tools.has("decide")) {
      content = turn === 0 ? [use("supplier_on_file", {})] : [use("decide", { action: o.checker ?? "pay", reason: "Bergtex is on file and the bank details match; the totals add up.", findings: [] })];
    } else if (tools.has("code_invoice")) {
      if (turn === 0) content = [use("invoice_lines", {}), use("vat_codes", {})];
      else {
        const seenText = lastResults(r);
        const lines = [...new Set([...seenText.matchAll(/\bline (\d+)\b/gi)].map((m) => Number(m[1])))];
        // The first purchase code code does not refuse for this invoice; none: no VAT code (a person books the VAT).
        const code = seenText.split("\n").map((l) => /^(P\w+): (?!.*Refused|.*refused)/.exec(l)?.[1]).find(Boolean) ?? null;
        content = [use("code_invoice", { lines: (lines.length ? lines : [1]).map((line_no) => ({ line_no, account: "6200", vat_code: code, cost_centre: null })), reason: "Goods from Bergtex, as before; the VAT is 21% of the net." })];
      }
    } else if (tools.has("propose_payment")) {
      if (turn === 0) content = [use("supplier_rails", {}), use("due_date", {}), use("fx_quote", {})];
      else {
        const t = lastResults(r);
        const rail = /\bbank_swift\b/.test(t) && !/\bbank_local\b/.test(t) ? "bank_swift" : "bank_local";
        const today = /\btoday is (\d{4}-\d{2}-\d{2})/i.exec(t)?.[1] ?? /(\d{4}-\d{2}-\d{2})/.exec(t)?.[1] ?? new Date().toISOString().slice(0, 10);
        // A Payer that waits for the due date (21 Nov: one way a walk's in-limit invoice went to the CFO instead).
        const due = [...t.matchAll(/(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]!).sort().at(-1);
        // The locked quote's currency when there is one (the engine plans the conversion when EUR alone would go under its floor).
        const sells = /\bsells? ([A-Z]{3})\b/.exec(t)?.[1] ?? /\bfrom ([A-Z]{3})\b/.exec(t)?.[1];
        const from = sells && sells !== "EUR" ? sells : "EUR";
        content = [use("propose_payment", { rail, pay_on: o.payOnDue && due ? due : today, pay_currency: from, reason: `Pay today from ${from} on the locked quote, so every balance stays above its floor.` })];
      }
    } else {
      content = [{ type: "text", text: "nothing to do" }];
    }
    return { id: `msg_${n}`, _request_id: id, type: "message", role: "assistant", model: r.model, stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", content,
      usage: { input_tokens: 1500, output_tokens: 120, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
  };
  return { client: { beta: { messages: { create } } } as unknown as Anthropic, seen };
}

/** Claude access as the cloud gives it (cloud/src/engine/claudeAccess.ts): the reader parses, the agents ask the stand-in within the action's budget. */
function access(o: { refuse?: CappedReason; refuseSpare?: CappedReason; micros?: number; client: Anthropic }) {
  const log = { reserved: 0, spare: 0, settled: [] as number[] };
  const a: ClaudeAccess = {
    reserve: async (opts) => {
      if (o.refuse) return { ok: false, reason: o.refuse };
      if (opts?.spare) {
        if (o.refuseSpare) return { ok: false, reason: o.refuseSpare };
        log.spare++;
      }
      log.reserved++;
      return { ok: true, reservation: { micros: o.micros ?? 250_000, settle: async (m: number) => { log.settled.push(m); } } };
    },
    // The reading is not what is tested here: the parser reads (as the stand-in's answers are the agents').
    reader: (db) => new ClaudeReader(db, null),
    agents: (budget) => budgetedClient(o.client, budget),
    status: async () => ({ on: !o.refuse, cap_micros: 400_000, spent_micros: null }),
  };
  return { access: a, log };
}

function host(claude?: ClaudeAccess, opts: { earlyPayer?: boolean; earlyPayerWaitMs?: number; aloneLimit?: { currency: "EUR"; amount: string } } = {}) {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const h = new EngineHost({
    db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Agents Test Co", lang: "en" }, vault: null, feed: null,
    ...(claude ? { claude } : {}), ...(opts.earlyPayer ? { earlyPayer: true } : {}), ...(opts.earlyPayerWaitMs !== undefined ? { earlyPayerWaitMs: opts.earlyPayerWaitMs } : {}), ...(opts.aloneLimit ? { aloneLimit: opts.aloneLimit } : {}),
  });
  return { db, host: h, bank };
}

const events = (db: DB) => (db.prepare("SELECT seq, ts, actor, event, subject, payload_json FROM audit_log ORDER BY seq").all() as EventRow[]).map(publicEvent);
const decided = (db: DB, name: string) => events(db).filter((e) => e.event === name);

describe("the payables agents in the cloud engine (task A6)", () => {
  it("the Checker and the Coder decide on an upload, the Payer on Pay; each decision is in the events with its request id", async () => {
    const s = standInClaude();
    const { access: a, log } = access({ client: s.client });
    const { db, host: h } = host(a);
    await h.seed();
    expect((await h.status()).agents).toBe("live");
    const up = await h.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
    expect(up.kind).toBe("invoice");

    const [check] = decided(db, "ap.checker_decided");
    expect(check!.fields).toMatchObject({ source: "claude", model: "claude-haiku-5-5", action: "pay" });
    expect(check!.fields.request_id).toMatch(/^req_a6_\d+$/);
    expect(check!.fields.reason).toMatch(/Bergtex is on file/);
    // The /try "At work" panel: the agent's own step, its reason, then what Purser's code enforced.
    const line = eventLine(check!);
    expect(line.who).toBe("Checker agent · Claude Haiku 5.5");
    expect(line.text).toMatch(/^Decided: pay, because Bergtex is on file.*Purser's code overrode it: ask the CFO; in this company, agents pay no invoice alone: the CFO decides every one/);
    const [coded] = decided(db, "ap.coded");
    expect(eventLine(coded!).who).toBe("Coder agent · Claude Haiku 5.5");
    expect(coded!.fields).toMatchObject({ source: "claude", model: "claude-haiku-5-5", account: "6200" });
    expect(coded!.fields.request_id).toMatch(/^req_a6_\d+$/);
    // Every agent call in the events: each run with its last request id, each tool call with its own.
    const runs = decided(db, "agent.run");
    expect(runs.map((r) => r.fields.agent)).toEqual(["checker", "treasury"]);
    expect(runs.every((r) => /^req_a6_\d+$/.test(String(r.fields.request_id)))).toBe(true);
    // Haiku, at most 2,000 tokens an answer, inside the upload's one reservation.
    expect(s.seen.every((r) => r.model === "claude-haiku-5-5" && r.max_tokens <= 2_000)).toBe(true);
    expect(log.reserved).toBe(1);
    expect(log.settled).toHaveLength(1);

    expect(up.invoice!.payable).toBe(true);
    {
      const p = await h.propose(up.invoice!.id);
      const [payer] = decided(db, "ap.payer_proposed");
      expect(payer!.fields).toMatchObject({ source: "claude", model: "claude-haiku-5-5", outcome: "ask_cfo" });
      expect(payer!.fields.request_id).toMatch(/^req_a6_\d+$/);
      expect(eventLine(payer!)).toMatchObject({ who: "Payer agent · Claude Haiku 5.5" });
      expect(eventLine(payer!).text).toMatch(/^Proposed: pay on \d{1,2} [A-Z][a-z]{2} \d{4} by a SWIFT bank transfer from [A-Z]{3}, because .*Purser's code enforced: ask the CFO/);
      expect(typeof payer!.fields.enforced).toBe("string");
      expect(log.reserved).toBe(2);
      // Filed for the CFO's Face ID: code let the agent's proposal through on the engine's own plan.
      expect(p).toMatchObject({ ok: true });
    }
  });

  // 22 Dec 2026: the freeze reached no payment the agents pay alone (cloud/src/guard.ts freezePayee).
  it("a payee Sentinel Guard froze is never paid alone: the payment waits, unsigned by code, and nothing reaches the bank", async () => {
    const s = standInClaude();
    const { db, host: h } = host(access({ client: s.client }).access, { aloneLimit: { ...TRY_ALONE_LIMIT } });
    await h.seed();
    const small = SAMPLE_SOURCES.find((x) => x.key === ALONE_SAMPLE)!;
    const up = await h.upload({ bytes: await samplePdf(small), filename: small.filename });
    expect(await h.guardFreeze({ payee: "bergtex-textil-gmbh", on: true, by: "purser-guard" })).toEqual({ ok: true });
    expect(await h.guardFreeze({ payee: "Bergtex Textil GmbH", on: true, by: "purser-guard" })).toEqual({ ok: false, reason: "not a payee's key" });
    const p = await h.propose(up.invoice!.id) as { ok: true; proposal: { id: string; status: string; payee_frozen?: true }; alone?: unknown };
    expect(p).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL", payee_frozen: true }, alone_declined: { by: "guard", why: expect.stringMatching(/payee frozen by Sentinel Guard/) } });
    expect(p).not.toHaveProperty("alone");
    expect(db.prepare("SELECT COUNT(*) AS n FROM approvals WHERE proposal_id = ?").get(p.proposal.id)).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
  });

  // Owner, 16 Nov: with a limit to pay alone (a /try test company's, EUR 500.00), the agents pay a small invoice on their
  // own: the Checker decides pay, the Payer proposes it, code approves the exact terms within the limit and the payment
  // runs on the simulated bank and is booked; no passkey. Above the limit, the CFO still signs.
  it("within the company's limit the agents pay alone, without a passkey; above it the Payer's pay goes to the CFO", async () => {
    const s = standInClaude();
    const { access: a } = access({ client: s.client });
    const { db, host: h } = host(a, { aloneLimit: { ...TRY_ALONE_LIMIT } });
    await h.seed();
    const small = SAMPLE_SOURCES.find((x) => x.key === ALONE_SAMPLE)!;
    const up = await h.upload({ bytes: await samplePdf(small), filename: small.filename });
    expect(up.invoice).toMatchObject({ status: "ready", total: "120.00", alone_limit: { currency: "EUR", amount: "500.00", within: true } });
    const check = decided(db, "ap.checker_decided").at(-1)!;
    expect(check.fields).toMatchObject({ source: "claude", action: "pay", outcome: "pay", overridden: false, code_requires: "pay" });
    const p = await h.propose(up.invoice!.id);
    expect(p).toMatchObject({ ok: true, alone: { limit: "EUR 500.00", by: "agents" }, settled: { invoice_status: "paid", error: null }, proposal: { status: "EXECUTED" } });
    const payer = decided(db, "ap.payer_proposed").at(-1)!;
    expect(payer.fields).toMatchObject({ source: "claude", outcome: "pay", overridden: false });
    expect(String(payer.fields.enforced)).toMatch(/EUR 120\.00 is within the EUR 500\.00 the agent may pay alone/);
    const pid = (p as { proposal: { id: string } }).proposal.id;
    const names = events(db).filter((e) => e.subject === pid).map((e) => e.event);
    expect(names.slice(0, 3)).toEqual(["proposal.created", "proposal.within_limit", "proposal.executing"]);
    expect(names).toContain("proposal.executed");
    expect(events(db).some((e) => e.event === "proposal.approved" || e.event.startsWith("passkey."))).toBe(false);
    // The approval is the policy's, by code; every money step records code's rule as its origin, not a person.
    expect(db.prepare("SELECT approver, method FROM approvals WHERE proposal_id = ?").get(pid)).toEqual({ approver: "Purser's code", method: "policy" });
    const origin = JSON.parse((db.prepare("SELECT origin_json FROM transfers ORDER BY rowid DESC LIMIT 1").get() as { origin_json: string }).origin_json) as Record<string, unknown>;
    expect(origin).toMatchObject({ actor: "code", agent: "payer" });
    expect(eventLine(events(db).find((e) => e.event === "proposal.within_limit")!).text).toBe("Within your limit, Purser's code approved the exact terms. The agent pays it, with no signature.");

    // EUR 1,850.00 from the same supplier: the Checker's pay and the Payer's pay both become "ask the CFO", above the limit.
    const big = await h.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
    expect(decided(db, "ap.checker_decided").at(-1)!.fields).toMatchObject({ action: "pay", outcome: "ask_cfo", overridden_by: "above_alone_limit" });
    const q = await h.propose(big.invoice!.id);
    expect(q).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } });
    expect((q as { alone?: unknown }).alone).toBeUndefined();
    // Above the limit nothing was declined: the CFO signs, as for every company.
    expect((q as { alone_declined?: unknown }).alone_declined).toBeUndefined();
    expect(decided(db, "ap.alone_declined")).toHaveLength(0);
    expect(decided(db, "ap.payer_proposed").at(-1)!.fields).toMatchObject({ outcome: "ask_cfo", overridden_by: "above_alone_limit" });
    expect(h.invoice(big.invoice!.id)!.status).toBe("waiting_cfo");
  });

  // 22 Dec 2026: the bank's statement shows a payment without Purser's reference to this supplier for this amount: the bill
  // may be paid already, so code does not pay it alone (src/payouts/unmatchedLines.ts). Another amount or account changes nothing.
  for (const [what, cents, own, alone] of [["this supplier and amount", 12_000, true, false], ["another amount", 12_001, true, true], ["another account", 12_000, false, true]] as const) {
    it(`within the limit, a bank line without a reference for ${what}: ${alone ? "still paid alone" : "a person signs, and the terms say why"}`, async () => {
      const s = standInClaude();
      const { access: a } = access({ client: s.client });
      const { db, host: h } = host(a, { aloneLimit: { ...TRY_ALONE_LIMIT } });
      await h.seed();
      const small = SAMPLE_SOURCES.find((x) => x.key === ALONE_SAMPLE)!;
      const up = await h.upload({ bytes: await samplePdf(small), filename: small.filename });
      const sha = own ? (db.prepare("SELECT iban_sha256 AS s FROM beneficiaries WHERE name = ?").get(up.invoice!.vendor) as { s: string }).s : "0".repeat(64);
      db.exec("INSERT INTO bank_statements (statement_sha256, msg_id, version, iban_last4, lines, imported_by, imported_at) VALUES ('s', 'm', 'v', '4300', 1, 'cli', 't')");
      db.prepare("INSERT INTO bank_statement_entries (entry_key, statement_sha256, stmt_id, outcome, entry_status, credit_debit, reversal, amount_cents, currency, remittance, detail, content_sha256, recorded_at, iban_sha256) VALUES ('k', 's', 'st', 'unknown_end_to_end_id', 'BOOK', 'DBIT', 0, ?, 'EUR', '', '', 'c', 't', ?)").run(cents, sha);
      const p = await h.propose(up.invoice!.id);
      if (alone) { expect(p).toMatchObject({ ok: true, alone: { by: "agents" }, proposal: { status: "EXECUTED" } }); return; }
      expect(p).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code", why: expect.stringMatching(/without Purser's reference, so a person checks it first/) as string } });
      const id = (p as { proposal: { id: string } }).proposal.id, seen = h.proposal(id)!, line = { amount: "120.00", currency: "EUR", on: null };
      expect(seen.warnings.join(" ")).toMatch(/^A line we could not match: EUR 120\.00\. Your bank statement shows/);
      // A reader of the other language is told the same, in that language, and not in this one.
      expect(seen.other_language).toMatchObject({ lang: "nl" });
      expect(seen.other_language!.warnings).toContain(unmatchedWarning(line, "nl"));
      expect(seen.other_language!.warnings).not.toContain(unmatchedWarning(line, "en"));
      // Also where the terms read the same in both languages, and only that warning differs.
      db.prepare("UPDATE proposals SET terms_json = '{}' WHERE proposal_id = ?").run(id);
      expect(h.proposal(id)).toMatchObject({ facts: [], warnings: [unmatchedWarning(line, "en")], other_language: { lang: "nl", facts: [], warnings: [unmatchedWarning(line, "nl")] } });
      expect(h.invoice(up.invoice!.id)).toMatchObject({ status: "waiting_cfo", unmatched_lines: [{ amount: "120.00", currency: "EUR", on: null }] });
      db.exec("DELETE FROM bank_statement_entries");
      expect(h.proposal(id)!.other_language).toBeUndefined();
    });
  }

  // 21 Nov: walk 2 of docs/runs/2026-11-21-phone-try had its EUR 120.00 invoice, within the limit, sent to the CFO while
  // code's checks said pay, and neither the pay answer nor the record could say which agent had not. Now the answer and
  // an event (ap.alone_declined) say who did not say pay, and why; the payment still waits for the CFO, as designed.
  for (const [what, o, by, why] of [
    ["the Checker asks the CFO", { checker: "ask_cfo" as const }, "checker", /the Checker agent's decision, as code enforced it, is ask cfo, not pay/],
    ["the Payer proposes the due date", { payOnDue: true }, "payer", /the Payer agent proposed a later day, so code's own plan was filed today/],
  ] as const) {
    it(`within the limit, when ${what}, the payment goes to the CFO and the answer says who did not say pay`, async () => {
      const s = standInClaude(o);
      const { access: a } = access({ client: s.client });
      const { db, host: h } = host(a, { aloneLimit: { ...TRY_ALONE_LIMIT } });
      await h.seed();
      const small = SAMPLE_SOURCES.find((x) => x.key === ALONE_SAMPLE)!;
      const up = await h.upload({ bytes: await samplePdf(small), filename: small.filename });
      expect(up.invoice).toMatchObject({ total: "120.00", alone_limit: { within: true } });
      const p = await h.propose(up.invoice!.id);
      expect(p).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by } });
      expect((p as { alone?: unknown }).alone).toBeUndefined();
      expect(String((p as { alone_declined: { why: string } }).alone_declined.why)).toMatch(why);
      const ev = decided(db, "ap.alone_declined");
      expect(ev).toHaveLength(1);
      expect(ev[0]!.fields).toMatchObject({ by });
      expect(String(ev[0]!.fields.why)).toMatch(why);
      expect(h.invoice(up.invoice!.id)!.status).toBe("waiting_cfo");
    });
  }

  // Paid on code's plan while the model is down, as before; the record must not say an agent proposed it.
  it("within the limit, when the Payer agent gave no answer: paid on code's plan, and every record says code", async () => {
    const s = standInClaude();
    const live = s.client.beta.messages.create.bind(s.client.beta.messages) as unknown as (r: Req) => Promise<unknown>;
    const down = { beta: { messages: { create: async (r: Req) => { if ((r.tools ?? []).some((t) => t.name === "propose_payment")) throw new Error("529 overloaded"); return live(r); } } } } as unknown as Anthropic;
    const { db, host: h } = host(access({ client: down }).access, { aloneLimit: { ...TRY_ALONE_LIMIT } });
    await h.seed();
    const small = SAMPLE_SOURCES.find((x) => x.key === ALONE_SAMPLE)!;
    const up = await h.upload({ bytes: await samplePdf(small), filename: small.filename });
    const p = await h.propose(up.invoice!.id) as { alone: { by: string; why: string }; proposal: { id: string } };
    expect(decided(db, "ap.checker_decided").at(-1)!.fields).toMatchObject({ source: "claude", outcome: "pay" });
    expect(decided(db, "ap.payer_proposed").at(-1)!.fields).toMatchObject({ source: "fallback", outcome: "pay" });
    expect(p).toMatchObject({ ok: true, alone: { limit: "EUR 500.00", by: "code" }, proposal: { status: "EXECUTED" } });
    expect(p.alone.why).toMatch(/the Payer agent gave no proposal, so code's own plan was used/);
    const rows = JSON.stringify(db.prepare("SELECT payload_json FROM audit_log WHERE subject = ?").all(p.proposal.id));
    expect(rows).toContain("code's own plan was used");
    expect(rows).not.toMatch(/the Payer agent proposed it/);
    // The approval itself: proposed by code. `agent` stays the name whose limits and task mandates it was checked against.
    const approved = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'proposal.within_limit' AND subject = ?").get(p.proposal.id) as { payload_json: string };
    expect(JSON.parse(approved.payload_json)).toMatchObject({ agent: "payer", proposed_by: "code" });
  });

  it("within the limit, when the Checker agent gave no answer: the record does not say that it decided", async () => {
    const s = standInClaude();
    const live = s.client.beta.messages.create.bind(s.client.beta.messages) as unknown as (r: Req) => Promise<unknown>;
    const down = { beta: { messages: { create: async (r: Req) => { if ((r.tools ?? []).some((t) => t.name === "decide")) throw new Error("529 overloaded"); return live(r); } } } } as unknown as Anthropic;
    const { db, host: h } = host(access({ client: down }).access, { aloneLimit: { ...TRY_ALONE_LIMIT } });
    await h.seed();
    const small = SAMPLE_SOURCES.find((x) => x.key === ALONE_SAMPLE)!;
    const up = await h.upload({ bytes: await samplePdf(small), filename: small.filename });
    const p = await h.propose(up.invoice!.id) as { alone: { by: string; why: string } };
    expect(decided(db, "ap.checker_decided").at(-1)!.fields).toMatchObject({ source: "fallback", outcome: "pay" });
    expect(p.alone.why).toMatch(/the Checker agent gave no answer, so code's checks decided, and the Payer agent proposed it/);
    expect(p.alone.why).not.toMatch(/the Checker agent decided/);
  });

  it("with the switch off, nothing is sent: code decides, labelled, and the status says code", async () => {
    const s = standInClaude();
    const { access: a } = access({ refuse: "switch_off", client: s.client });
    const { db, host: h } = host(a);
    await h.seed();
    expect((await h.status()).agents).toBe("code");
    const up = await h.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
    expect(up.kind).toBe("invoice");
    expect(s.seen).toHaveLength(0);
    expect(decided(db, "claude.capped")[0]!.fields).toEqual({ reason: "switch_off" });
    const [check] = decided(db, "ap.checker_decided");
    expect(check!.fields).toMatchObject({ source: "fallback", model: null });
    const [coded] = decided(db, "ap.coded");
    expect(coded!.fields.source).toBe("fallback");
  });

  it("without Claude access the agents do not run at all, as before", async () => {
    const { db, host: h } = host();
    await h.seed();
    await h.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
    expect((await h.status()).agents).toBe("code");
    expect(decided(db, "ap.checker_decided")).toHaveLength(0);
    expect(decided(db, "agent.run")).toHaveLength(0);
  });

  it("an agent's call whose worst case does not fit what the action has left is not sent", async () => {
    const s = standInClaude();
    const budget = actionBudget(10);
    const c = budgetedClient(s.client, budget);
    await expect(c.beta.messages.create({ model: "claude-haiku-5-5", max_tokens: 16_000, messages: [{ role: "user", content: "x" }] })).rejects.toThrow(/action_budget/);
    expect(s.seen).toHaveLength(0);
    const roomy = actionBudget(100_000);
    await budgetedClient(s.client, roomy).beta.messages.create({ model: "claude-haiku-5-5", max_tokens: 16_000, messages: [{ role: "user", content: "x" }] });
    expect(s.seen[0]!.max_tokens).toBe(2_000);
    expect(roomy.left()).toBeLessThan(100_000);
  });
});

describe("AI first in the pilot in 5 minutes (22 Dec 2026)", () => {
  it("a test copy, after the last allowed read: the model checks, codes and proposes; code refuses a wrong VAT code and holds a changed account whatever the model says", async () => {
    const sql = sqliteSql();
    await ensureSchema(sql);
    const T = "t_try_00000000000000ab", s = standInClaude({ checker: "pay" });
    const held = withPilotAllowance(access({ client: s.client }).access, sql, T, undefined, async () => ({ limit: 1, usedWords: "used" }));
    const { db, host: h } = host(held);
    await h.seed();
    // The one read allowed is used by the visitor's own invoice.
    await sql.run("INSERT INTO claude_reads (tenant_id, doc, reader, reason, started_at, ms, practice) VALUES (?, ?, 'claude', NULL, '2026-12-22T10:00:00.000Z', 5, 0)", [T, "0".repeat(16)]);
    const sup = h.suppliers()[0]!, day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const write = async (invoice_no: string, iban: string) => {
      const r = await h.compose({ supplier_key: sup.key, invoice_no, amount: "1850.00", issue_date: day(0), due_date: day(14), iban } as never);
      if ("refused" in r) throw new Error(JSON.stringify(r));
      return r.invoice!;
    };
    const copy = await write("T-INV-8807", sup.iban);
    expect(decided(db, "claude.capped")).toEqual([]);
    expect(decided(db, "ap.checker_decided")[0]!.fields).toMatchObject({ source: "claude", action: "pay" });
    // The Coder's model answered first (21% VAT on an invoice that charges 19%); code refused that coding and says why.
    const coded = JSON.parse((db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.coded'").get() as { payload_json: string }).payload_json) as { agent_coding: unknown };
    expect(coded).toMatchObject({ source: "fallback", overridden_by: "vat_mismatch", run: { status: "done" } });
    expect(coded.agent_coding).toMatchObject({ lines: [{ vat_code: "P21" }] });
    expect(await h.propose(copy.id)).toMatchObject({ ok: true });
    expect(decided(db, "ap.payer_proposed")[0]!.fields).toMatchObject({ source: "claude" });
    expect(await claudeReadsUsed(sql, T)).toBe(1);

    // The model says pay to an account that is not the supplier's: code holds it, and nothing can be proposed.
    const forged = await write("T-INV-8808", "DE44 5001 0517 5407 3249 31");
    const check = decided(db, "ap.checker_decided").at(-1)!;
    expect(check.fields).toMatchObject({ source: "claude", action: "pay" });
    expect(check.fields.outcome).not.toBe("pay");
    expect(forged.payable).toBe(false);
    expect((db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE terms_json LIKE '%T-INV-8808%'").get() as { n: number }).n).toBe(0);
  });
});

describe("the demo world's own seed and clean sample (task A6 regression, 12 Nov)", () => {
  /** A Payer that pays from the EUR balance alone, as Haiku did live: below the floor, so code holds it. */
  function eurOnlyPayer(inner: Anthropic): Anthropic {
    const create = async (r: Req) => {
      const tools = new Set((r.tools ?? []).map((t) => t.name));
      if (!tools.has("propose_payment")) return (inner.beta.messages.create as unknown as (x: Req) => Promise<unknown>)(r);
      const today = new Date().toISOString().slice(0, 10);
      return { id: "msg_eur", _request_id: "req_a6_eur", type: "message", role: "assistant", model: r.model, stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "tu_eur", name: "propose_payment", input: { rail: "bank_swift", pay_on: today, pay_currency: "EUR", reason: "Pay it today from the EUR balance, by SWIFT." } }],
        usage: { input_tokens: 1500, output_tokens: 120, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
    };
    return { beta: { messages: { create } } } as unknown as Anthropic;
  }

  it("the clean sample filed, then Pay: the Payer's proposal is held, code's plan stands and waits for Face ID", async () => {
    const { SAMPLES } = await import("../cloud/src/engine/samples.gen.js");
    const s = standInClaude();
    const { access: a } = access({ client: eurOnlyPayer(s.client) });
    const db = openDb(":memory:");
    const docs = new Map<string, Buffer>();
    useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
    const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
    const bank = standInBank(store);
    const h = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Try Co", lang: "en" }, vault: null, feed: null, samples: SAMPLES, claude: a });
    await h.seed();
    const up = await h.uploadSample("clean");
    expect(up!.invoice).toMatchObject({ status: "ready", payable: true });
    // The Checker and the Coder both ran on the upload (in parallel), each with its request id.
    expect(decided(db, "agent.run").map((r) => r.fields.agent).sort()).toEqual(["checker", "treasury"]);
    const p = await h.propose(up!.invoice!.id);
    expect(p.ok).toBe(true);
    const proposal = (p as { proposal: { status: string } }).proposal;
    expect(proposal.status).toBe("PENDING_APPROVAL");
    const [payer] = decided(db, "ap.payer_proposed");
    expect(payer!.fields).toMatchObject({ source: "claude", outcome: "hold", plan_stands: true, request_id: "req_a6_eur" });
    expect(String(payer!.fields.enforced)).toMatch(/code's own plan goes to the CFO's Face ID/);
    // Filed as code's: the proposal's origin names code's rule, not the agent.
    const created = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'proposal.created' ORDER BY seq DESC LIMIT 1").get() as { payload_json: string };
    expect(JSON.parse(created.payload_json).origin).toMatchObject({ actor: "code" });
  });
});

describe("the Payer, early (speed, 13 Nov)", () => {
  const payerCalls = (seen: Req[]) => seen.filter((r) => (r.tools ?? []).some((t) => t.name === "propose_payment")).length;
  const count = (db: DB, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

  it("proposes while the invoice is filed, without a trace but its run; Pay files on that answer with no second call", async () => {
    const s = standInClaude();
    const { access: a, log } = access({ client: s.client });
    const { db, host: h, bank } = host(a, { earlyPayer: true });
    await h.seed();
    const up = await h.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
    expect(up.invoice).toMatchObject({ status: "ready", payable: true });
    const before = { audit: count(db, "audit_log"), snapshots: count(db, "balance_snapshots"), quotes: count(db, "fx_quotes"), invoices: count(db, "invoices"), bankQuotes: bank.quotes.size };
    await h.earlySettled();
    // Its own reservation, with room to spare; the plan was only read: the new rows are the agent's own.
    expect(log.spare).toBe(1);
    expect(log.settled).toHaveLength(2);
    const added = db.prepare("SELECT actor, event FROM audit_log WHERE seq > ? ORDER BY seq").all(before.audit) as { actor: string; event: string }[];
    expect(added.every((r) => r.actor === "payer" && (r.event === "agent.tool" || r.event === "agent.run" || r.event === "claude.asking"))).toBe(true);
    expect(added.at(-1)).toEqual({ actor: "payer", event: "agent.run" });
    expect({ audit: count(db, "audit_log") - added.length, snapshots: count(db, "balance_snapshots"), quotes: count(db, "fx_quotes"), invoices: count(db, "invoices"), bankQuotes: bank.quotes.size }).toEqual(before);
    expect(payerCalls(s.seen)).toBeGreaterThan(0);
    const early = payerCalls(s.seen);

    const p = await h.propose(up.invoice!.id);
    expect(p).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } });
    // No second Payer call at Pay: the early answer was used, enforced again by code on Pay's own plan.
    expect(payerCalls(s.seen)).toBe(early);
    const [payer] = decided(db, "ap.payer_proposed");
    expect(payer!.fields).toMatchObject({ source: "claude", model: "claude-haiku-5-5", outcome: "ask_cfo", early: true });
    expect(payer!.fields.request_id).toMatch(/^req_a6_\d+$/);
    // Filed with the agent's origin, as a proposal made at Pay is.
    const created = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'proposal.created' ORDER BY seq DESC LIMIT 1").get() as { payload_json: string };
    expect(JSON.parse(created.payload_json).origin).toMatchObject({ agent: "payer" });
  });

  it("skipped when a cap is near: no early run, and Pay asks the Payer as before", async () => {
    const s = standInClaude();
    const { access: a, log } = access({ client: s.client, refuseSpare: "pool_day_cap" });
    const { db, host: h } = host(a, { earlyPayer: true });
    await h.seed();
    const up = await h.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
    await h.earlySettled();
    expect(log.spare).toBe(0);
    expect(payerCalls(s.seen)).toBe(0);
    expect(decided(db, "agent.run").map((r) => r.fields.agent)).toEqual(["checker", "treasury"]);
    expect(await h.propose(up.invoice!.id)).toMatchObject({ ok: true });
    expect(payerCalls(s.seen)).toBeGreaterThan(0);
    expect(decided(db, "ap.payer_proposed")[0]!.fields).not.toHaveProperty("early");
  });

  /** An invoice filed, with the early Payer's first call out and unanswered; release() lets it go on, or fail. */
  async function underWay(earlyPayerWaitMs?: number) {
    const s = standInClaude();
    let release: (fails?: boolean) => void = () => undefined;
    const gate = new Promise<void>((ok, no) => { release = (fails) => (fails ? no(new Error("the stand-in fell over")) : ok()); });
    let waiting = 0;
    const slow = { beta: { messages: { create: async (r: Req) => {
      if (!waiting && (r.tools ?? []).some((t) => t.name === "propose_payment")) { waiting++; await gate; }
      return (s.client.beta.messages.create as unknown as (x: Req) => Promise<unknown>)(r);
    } } } } as unknown as Anthropic;
    const { access: a, log } = access({ client: slow });
    const { db, host: h, bank } = host(a, { earlyPayer: true, ...(earlyPayerWaitMs !== undefined ? { earlyPayerWaitMs } : {}) });
    await h.seed();
    const up = await h.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
    for (let i = 0; i < 50 && waiting === 0; i++) await new Promise((r) => setTimeout(r, 1));
    expect(waiting).toBe(1);
    return { db, h, bank, log, release, id: up.invoice!.id, runs: () => decided(db, "agent.run").filter((r) => r.fields.agent === "payer").length };
  }
  const soon = (ms = 60) => new Promise((r) => setTimeout(r, ms));

  it("under way when Pay comes: Pay waits for that answer, and there is no second run", async () => {
    const { db, h, log, release, id, runs } = await underWay();
    let answered = false;
    const paying = h.propose(id).then((p) => { answered = true; return p; });
    await soon();
    // Nothing is filed, and no budget for Pay's own run is reserved, before that answer is in.
    expect({ answered, reserved: log.reserved, filed: count(db, "proposals") }).toEqual({ answered: false, reserved: 2, filed: 0 });
    release();
    expect(await paying).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } });
    expect(decided(db, "ap.payer_proposed")[0]!.fields).toMatchObject({ source: "claude", early: true });
    expect(runs()).toBe(1);
    await h.earlySettled();
  });

  it("the case changed while it was under way: its answer is not used, and the Payer proposes again on Pay's own plan", async () => {
    const { db, h, bank, release, id, runs } = await underWay();
    const paying = h.propose(id);
    bank.bal.EUR.availableCents += 12_345;
    release();
    expect(await paying).toMatchObject({ ok: true });
    expect(decided(db, "ap.payer_proposed")[0]!.fields).not.toHaveProperty("early");
    expect(runs()).toBe(2);
  });

  it("another version of the invoice, before Pay or during the wait: the run under way is not used", async () => {
    for (const when of ["before", "during"] as const) {
      const { db, h, release, id, runs } = await underWay();
      const change = () => db.prepare("UPDATE ap_invoices SET updated_at = ? WHERE id = ?").run("2026-01-02T03:04:05.000Z", id);
      if (when === "before") change();
      const paying = h.propose(id);
      if (when === "during") { await soon(); change(); release(); }
      expect(await paying, when).toMatchObject({ ok: true });
      expect(decided(db, "ap.payer_proposed")[0]!.fields, when).not.toHaveProperty("early");
      release();
      await h.earlySettled();
      await soon(20);
      expect(runs(), when).toBe(2);
    }
  });

  it("the run under way fails: Pay runs the Payer itself", async () => {
    const { db, h, release, id } = await underWay();
    const paying = h.propose(id);
    await soon();
    release(true);
    expect(await paying).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } });
    expect(decided(db, "ap.payer_proposed")[0]!.fields).toMatchObject({ source: "claude" });
    expect(decided(db, "ap.payer_proposed")[0]!.fields).not.toHaveProperty("early");
  });

  it("somebody stops the payments while Pay waits: it waits no longer", async () => {
    const { db, h, release, id } = await underWay(60_000);
    const paying = h.propose(id);
    await soon();
    const stop = h.emergencyStop(true);
    await paying;
    expect(await stop).toMatchObject({ ok: true });
    expect(decided(db, "ap.payer_proposed").every((r) => !("early" in r.fields))).toBe(true);
    release();
    await h.earlySettled();
  });

  it("not finished in time: Pay runs the Payer itself and files as before", async () => {
    const { db, h, release, id } = await underWay(30);
    const p = await h.propose(id);
    expect(p).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" } });
    const [payer] = decided(db, "ap.payer_proposed");
    expect(payer!.fields.source).toBe("claude");
    expect(payer!.fields).not.toHaveProperty("early");
    release();
    await h.earlySettled();
  });

  it("a case that changed since (another balance): the early answer is not used, and the Payer proposes again", async () => {
    const s = standInClaude();
    const { access: a } = access({ client: s.client });
    const { db, host: h, bank } = host(a, { earlyPayer: true });
    await h.seed();
    const up = await h.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
    await h.earlySettled();
    const early = payerCalls(s.seen);
    bank.bal.EUR.availableCents += 12_345;
    expect(await h.propose(up.invoice!.id)).toMatchObject({ ok: true });
    expect(payerCalls(s.seen)).toBeGreaterThan(early);
    const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.payer_proposed'").get() as { payload_json: string };
    expect(JSON.parse(row.payload_json)).toMatchObject({ early_unused: expect.stringMatching(/not the case the Payer proposed on early/) });
  });
});
