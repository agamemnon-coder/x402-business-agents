// 24 Dec 2026, the review of the agents' branch: what the Checker (Claude) said against a bill could be asked away. Another
// bill in the inbox, a mail of the supplier itself, or two checks at one time made Claude decide again, and its second
// answer replaced the first. An earlier word ends with an owner's passkey on exactly that reason, or with the answer to a
// question its supplier being added started (test/checker-word-ends.test.ts). Everything else may add to it. And one decision used again counts as one.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { CHECKER_DECISION, CHECKER_REJECT, CHECKER_RUNNER_MODEL, lastChecked } from "../src/ap/checkerAgent.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons, correctReading, holdClearRefusal, ingestDocument, ingestEmail, recheck, releaseDirectDebit, type InboxDeps } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { audit } from "../src/audit/log.js";
import { agentStats } from "../src/dashboard/agentStats.js";
import { aiIncidents } from "../src/dashboard/health.js";
import { openDb, type DB } from "../src/db/open.js";
import { labelledCases } from "../src/learning/records.js";
import { CHECKER_HOLD } from "../src/lib/holdClear.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { latestNotice } from "../src/policy/debitHold.js";
import { EN_HOME as EN, NL } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";

const IBAN = "DE89370400440532013000";
const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
const WHY = "This bill does not fit what this supplier normally sells; a person looks first.";
let calls = 0;
/** Claude, deciding the same on every call; `after`: how long it thinks, `meanwhile`: what happens while it does. */
const says = (action: string, o: { reason?: string; after?: number; meanwhile?: () => void } = {}): Anthropic => ({ beta: { messages: { create: async () => {
  calls++;
  if (o.after) await new Promise((r) => setTimeout(r, o.after));
  o.meanwhile?.();
  return { content: [{ type: "tool_use", id: "t1", name: "decide", input: { action, reason: o.reason ?? WHY, findings: action === "hold" || action === "reject" ? ["other"] : [] } }], stop_reason: "tool_use", model: CHECKER_RUNNER_MODEL, usage: { input_tokens: 1, output_tokens: 1 }, _request_id: "req_1" };
} } } }) as unknown as Anthropic;

const now = new Date("2026-11-08T10:00:00Z");
let dir: string, db: DB;
const deps = (claude: Anthropic | null, agents = true): InboxDeps => ({ dir, reader, now: () => now, agents, claude, coder: null });
const add = async (claude: Anthropic | null, text = EN, agents = true) => {
  const out = await ingestDocument(db, deps(claude, agents), { bytes: await pdfOf(text), filename: "a.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice;
};
const at = (id: string) => apInvoice(db, id)!;
const held = (id: string) => at(id).findings.filter((f) => f.level !== "warn").map((f) => f.code).sort();
const rows = (id: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ? ORDER BY seq").all(CHECKER_DECISION, id) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);
const owner = { by: "Vera", note: "I called the supplier and it is right", actor: "human" };
const clear = (id: string, by = owner) => clearReasons(db, deps(null, false), id, { ...by, hold_sha256: holdAsked(at(id)).hold_sha256 });

beforeEach(() => {
  calls = 0;
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "asked-again-")); db = openDb(":memory:");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_b', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("a hold is not asked away by what is not a person's doing", () => {
  it("a bill of another supplier is filed, a third one is paid and a supplier is added: no call, still held", async () => {
    const inv = await add(says("hold"));
    const other = await add(null, NL, false);
    db.prepare("UPDATE ap_invoices SET status = 'paid' WHERE id = ?").run(other.id);
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_z', 'Zeeland Verpakkingen B.V.', '4300', 'x', 'ABNANL2A', 'EUR', 'SWIFT')").run();
    calls = 0;
    const [next] = await recheck(db, deps(says("pay")), [inv.id]);
    expect(calls).toBe(0);
    expect(next!.status).toBe("needs_review");
    expect(held(inv.id)).toEqual([CHECKER_HOLD]);
  });

  it("another bill of the same supplier: Claude is asked again, and its looser answer does not end the hold", async () => {
    const inv = await add(says("hold"));
    await add(null, EN.replaceAll("BTX-2026-21", "BTX-2026-77"), false);
    calls = 0;
    await recheck(db, deps(says("ask_cfo")), [inv.id]);
    expect(calls).toBe(1);
    expect(held(inv.id)).toEqual([CHECKER_HOLD]);
    // Nor on a later check by code alone, which reads the newest answer first.
    await recheck(db, deps(null, false), [inv.id]);
    expect(at(inv.id).findings.find((f) => f.code === CHECKER_HOLD)!.detail).toContain(WHY);
    expect(at(inv.id).status).toBe("needs_review");
  });

  it("the supplier mails the same bill and says it collects it: an owner who releases the collection still sees the hold", async () => {
    const pdf = await pdfOf(EN);
    const first = await ingestDocument(db, deps(says("hold")), { bytes: pdf, filename: "a.pdf", source: "upload" });
    const id = first.kind === "invoice" ? first.invoice.id : "";
    await ingestEmail(db, deps(says("ask_cfo")), emlWith(pdf, "a.pdf", "Hello,\n\nWe will collect this invoice by SEPA direct debit.\n\nKind regards"), { sender_auth: "pass" });
    expect(held(id)).toEqual([CHECKER_HOLD, "direct_debit"].sort());
    await releaseDirectDebit(db, deps(says("ask_cfo")), id, { ...owner, notice: latestNotice(db, id) });
    expect(at(id).status).toBe("needs_review");
    expect(held(id)).toEqual([CHECKER_HOLD]);
  });

  it("a bill in another name with the same number and total starts a check of this one: the hold stands beside the match", async () => {
    const inv = await add(says("hold"));
    await add(says("ask_cfo"), EN.replaceAll("Bergtex Textil GmbH", "Nordwind Handels GmbH").replaceAll("DE89 3704 0044 0532 0130 00", "DE02 1203 0000 0000 2020 51").replaceAll("DE89370400440532013000", "DE02120300000000202051"));
    expect(held(inv.id)).toContain(CHECKER_HOLD);
    expect(at(inv.id).findings.some((f) => f.other_supplier)).toBe(true);
  });

  it("a new reason comes beside the first; a refusal beside both", async () => {
    const inv = await add(says("hold"));
    await add(null, EN.replaceAll("BTX-2026-21", "BTX-2026-77"), false);
    await recheck(db, deps(says("hold", { reason: "The payment reference is not the one this supplier uses." })), [inv.id]);
    expect(at(inv.id).findings.filter((f) => f.code === CHECKER_HOLD)).toHaveLength(2);
    await add(null, EN.replaceAll("BTX-2026-21", "BTX-2026-78"), false);
    await recheck(db, deps(says("reject", { reason: "This is not a bill for this company at all." })), [inv.id]);
    expect(at(inv.id).status).toBe("blocked");
    expect(held(inv.id)).toEqual([CHECKER_HOLD, CHECKER_HOLD, CHECKER_REJECT]);
  });
});

describe("two checks of one bill at the same time", () => {
  it.each([["hold", "ask_cfo"], ["ask_cfo", "hold"]])("one says %s, the slower one says %s: held, whichever comes last", async (fast, slow) => {
    // Nothing of Claude's stands yet: its first check was code's stand-in.
    const inv = await add(null);
    await Promise.all([recheck(db, deps(says(fast, { after: 5 })), [inv.id]), recheck(db, deps(says(slow, { after: 80 })), [inv.id])]);
    expect(calls).toBe(2);
    expect(at(inv.id).status).toBe("needs_review");
    expect(held(inv.id)).toEqual([CHECKER_HOLD]);
  });

  it("the first one to finish makes it ready, and the hold that comes after it is not lost", async () => {
    const inv = await add(null);
    db.prepare("UPDATE ap_invoices SET status = 'needs_review' WHERE id = ?").run(inv.id);
    await Promise.all([recheck(db, deps(says("ask_cfo", { after: 5 })), [inv.id]), recheck(db, deps(says("hold", { after: 80 })), [inv.id])]);
    expect(at(inv.id).status).toBe("needs_review");
    expect(held(inv.id)).toEqual([CHECKER_HOLD]);
  });

  it("pay and ask_cfo on the same case: the CFO is asked, whichever came last", async () => {
    setSystemDefaultAloneLimit(db, "5000.00", now);
    const inv = await add(null);
    await Promise.all([recheck(db, deps(says("ask_cfo", { after: 5 })), [inv.id]), recheck(db, deps(says("pay", { after: 80 })), [inv.id])]);
    expect(rows(inv.id).slice(-2).map((r) => r.action).sort()).toEqual(["ask_cfo", "pay"]);
    expect(rows(inv.id).at(-1)!.outcome).toBe("pay");
    expect(lastChecked(db, inv.id)!.outcome).toBe("ask_cfo");
    // Nor on the next check, which asks nobody: the stricter of the two is used again.
    await recheck(db, deps(says("pay")), [inv.id]);
    expect([calls, rows(inv.id).at(-1)!.action, lastChecked(db, inv.id)!.outcome]).toEqual([2, "ask_cfo", "ask_cfo"]);
  });

  it("filed for payment, or corrected by a person, while Claude worked: its answer changes nothing", async () => {
    const inv = await add(null);
    await recheck(db, deps(says("hold", { meanwhile: () => void db.prepare("UPDATE ap_invoices SET status = 'waiting_cfo' WHERE id = ?").run(inv.id) })), [inv.id]);
    expect(at(inv.id).status).toBe("waiting_cfo");
    db.prepare("UPDATE ap_invoices SET status = 'ready' WHERE id = ?").run(inv.id);
    let fixed: Promise<unknown> = Promise.resolve();
    await recheck(db, deps(says("ask_cfo", { meanwhile: () => { fixed = correctReading(db, deps(null, false), inv.id, { by: "Anna", actor: "human", fields: { total: "1850.01", tax: "295.39" } }); } })), [inv.id]);
    await fixed;
    expect(held(inv.id)).toContain("corrected");
  });
});

describe("what a person does ends it", () => {
  it("a correction asks nobody, so no later answer of Claude's ends the word: a person's passkey does", async () => {
    const inv = await add(says("hold"));
    await correctReading(db, deps(null, false), inv.id, { by: "Anna", actor: "human", fields: { total: "1850.01", tax: "295.39" } });
    expect(held(inv.id)).toContain(CHECKER_HOLD);
    await recheck(db, deps(says("ask_cfo")), [inv.id]);
    expect(held(inv.id)).toEqual([CHECKER_HOLD, "corrected"].sort());
    expect((await clear(inv.id)).cleared).toBe(true);
    expect(at(inv.id).status).toBe("ready");
  });

  it("its supplier added; not another supplier, and not an answer that was asked for before", async () => {
    db.prepare("DELETE FROM beneficiaries").run();
    const inv = await add(says("hold"));
    expect(inv.status).toBe("needs_vendor");
    const added = (vendor: string) => audit(db, "awx-executor", "payee.added", "PA-1", { vendor }, now);
    added("Zeeland Verpakkingen B.V.");
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_b', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
    // Asked before the supplier was added, answered after: that answer was about the bill without its supplier.
    await recheck(db, deps(says("ask_cfo", { meanwhile: () => added("Bergtex Textil GmbH") })), [inv.id], { supplierAdded: "Bergtex Textil GmbH" });
    expect(held(inv.id)).toEqual([CHECKER_HOLD]);
    await add(null, EN.replaceAll("BTX-2026-21", "BTX-2026-77"), false);
    await recheck(db, deps(says("ask_cfo")), [inv.id], { supplierAdded: "Bergtex Textil GmbH" });
    expect(at(inv.id).status).toBe("ready");
  });
});

describe("the Checker's own refusal has a way out, and it is an owner's", () => {
  it("an owner's passkey on exactly that reason: ready, still so on the next check, and the CFO always signs it", async () => {
    const inv = await add(says("reject"));
    expect(inv.status).toBe("blocked");
    expect(holdClearRefusal(db, inv)).toBeNull();
    expect((await clear(inv.id)).cleared).toBe(true);
    for (let i = 0; i < 2; i++) {
      expect(at(inv.id).status).toBe("ready");
      expect(at(inv.id).findings.map((f) => f.code)).toContain("cleared_by_person");
      await recheck(db, deps(says("ask_cfo")), [inv.id]);
    }
  });

  it("never an agent's, never for another reason, and code's own block stays", async () => {
    const inv = await add(says("reject"));
    await expect(clear(inv.id, { ...owner, actor: "checker" })).rejects.toThrow(/only a person/);
    await expect(clearReasons(db, deps(null, false), inv.id, { ...owner, hold_sha256: "0".repeat(64) })).rejects.toThrow(/changed since you were asked/);
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('counterparty:Bergtex Textil GmbH', 'blocked', ?)").run(now.toISOString());
    await recheck(db, deps(null, false), [inv.id]);
    expect(holdClearRefusal(db, at(inv.id))).toMatch(/payee_blocked/);
    await expect(clear(inv.id)).rejects.toThrow(/cannot be answered/);
    expect(at(inv.id).status).toBe("blocked");
  });

  it("cleared, and then something else is found: the refusal is a refusal again", async () => {
    const inv = await add(says("reject"));
    await clear(inv.id);
    await add(null, EN.replaceAll("Bergtex Textil GmbH", "Nordwind Handels GmbH").replaceAll("DE89 3704 0044 0532 0130 00", "DE02 1203 0000 0000 2020 51").replaceAll("DE89370400440532013000", "DE02120300000000202051"), false);
    expect(at(inv.id).status).toBe("blocked");
    expect(at(inv.id).findings.find((f) => f.code === CHECKER_REJECT)).toMatchObject({ level: "block" });
  });
});

describe("one decision, used again nine times, is one decision", () => {
  it("raises no alarm, and counts once in the figures and once as a precedent", async () => {
    const inv = await add(says("pay"));
    expect(rows(inv.id)[0]).toMatchObject({ action: "pay", outcome: "ask_cfo" });
    for (let i = 0; i < 9; i++) await recheck(db, deps(says("pay")), [inv.id]);
    expect(calls).toBe(1);
    expect(rows(inv.id)).toHaveLength(10);
    const spike = aiIncidents(db, new Date(now.getTime() + 1000)).find((i) => i.id === "code_override_spike")!;
    expect(spike).toMatchObject({ raised: false, count: 1, detail: "1 of 1" });
    expect(agentStats(db, now).find((s) => s.agent === "checker")).toMatchObject({ decisions: 1, by_claude: 1, overridden: 1 });
    expect(labelledCases(db).filter((c) => c.category === "invoice_check")).toHaveLength(1);
  });
});
