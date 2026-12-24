// 24 Dec 2026, the second review of the agents' branch: after a person's change the supplier's own mail, or a bill in
// another name, could still ask away what the Checker (Claude) said against a bill, because the first answer after the
// change ended it whatever had started the question. A word ends only on the answer to the question the change itself
// started: a new supplier added, or a document read that could not be read before. Or by an owner's passkey. And when
// one ends, the invoice and the audit log say so.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ibanSha } from "../src/agents/invoice.js";
import { CHECKER_RUNNER_MODEL, endedNote } from "../src/ap/checkerAgent.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { clearReasons, correctReading, ingestDocument, ingestEmail, recheck, releaseDirectDebit, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, rejectApInvoice } from "../src/ap/pay.js";
import { PdfNotRead, usePdfReader } from "../src/ap/pdfText.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { publicEvent, type EventRow } from "../src/engine/events.js";
import { CHECKER_ENDED, CHECKER_HOLD } from "../src/lib/holdClear.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { latestNotice } from "../src/policy/debitHold.js";
import { eventLine } from "../src/ui/engineEvents.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";

const IBAN = "DE89370400440532013000", VENDOR = "Bergtex Textil GmbH";
const COLLECTS = "Hello,\n\nWe will collect this invoice by SEPA direct debit.\n\nKind regards";
const CLONE = EN.replaceAll(VENDOR, "Nordwind Handels GmbH").replaceAll("DE89 3704 0044 0532 0130 00", "DE02 1203 0000 0000 2020 51").replaceAll(IBAN, "DE02120300000000202051");
const WHY = "This bill does not fit what this supplier normally sells; a person looks first.";
/** The same worry in other words, as a model says it the second time. */
const AGAIN = "What is billed here is not what this supplier usually sells, so a person should look.";
const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
let calls = 0;
const says = (action: string, why = WHY): Anthropic => ({ beta: { messages: { create: async () => {
  calls++;
  return { content: [{ type: "tool_use", id: "t1", name: "decide", input: { action, reason: why, findings: action === "hold" || action === "reject" ? ["other"] : [] } }], stop_reason: "tool_use", model: CHECKER_RUNNER_MODEL, usage: { input_tokens: 1, output_tokens: 1 }, _request_id: "req_1" };
} } } }) as unknown as Anthropic;

const now = new Date("2026-11-08T10:00:00Z");
const owner = { by: "Vera", note: "I called the supplier and it is right", actor: "human" };
let dir: string, db: DB, pdf: Buffer;
const deps = (claude: Anthropic | null, agents = true): InboxDeps => ({ dir, reader, now: () => now, agents, claude, coder: null });
const add = async (claude: Anthropic | null, bytes = pdf) => {
  const out = await ingestDocument(db, deps(claude), { bytes, filename: "a.pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return out.invoice.id;
};
const at = (id: string) => apInvoice(db, id)!;
const held = (id: string) => at(id).findings.filter((f) => f.level !== "warn").map((f) => f.code).sort();
const note = (id: string) => at(id).findings.filter((f) => f.code === CHECKER_ENDED);
const ended = (id: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.checker_word_ended' AND subject = ? ORDER BY seq").all(id) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);
/** The event's line as the live page writes it, in English and in Dutch. */
const lines = (id: string) => {
  const row = db.prepare("SELECT seq, ts, actor, event, subject, payload_json FROM audit_log WHERE event = 'ap.checker_word_ended' AND subject = ?").get(id) as EventRow;
  return (["en", "nl"] as const).map((lang) => eventLine(publicEvent(row), lang).text);
};
const onFile = () => db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_b', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, IBAN.slice(-4), ibanSha(IBAN));
/** The CFO approved the supplier; it is on file, and its bills were checked again by code, as in Purser Cloud. */
const approved = async () => { onFile(); audit(db, "awx-executor", "payee.added", "PA-1", { vendor: VENDOR }, now); await recheck(db, deps(null, false)); };
const mail = (claude: Anthropic | null) => ingestEmail(db, deps(claude), emlWith(pdf, "a.pdf", COLLECTS), { sender_auth: "pass" });

beforeEach(async () => { calls = 0; pdf = await pdfOf(EN); dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "word-ends-")); db = openDb(":memory:"); });
afterEach(() => { usePdfReader(null); rmSync(dir, { recursive: true, force: true }); });

describe("a document that comes in ends no word, also after a person changed something", () => {
  it("held, its supplier added, then the supplier's mail that it collects the bill: the hold stands when the collection is released", async () => {
    const id = await add(says("hold"));
    expect(at(id).status).toBe("needs_vendor");
    await approved();
    expect(held(id)).toEqual([CHECKER_HOLD]);
    calls = 0;
    await mail(says("ask_cfo"));
    expect(calls, "Claude was asked again").toBe(1);
    expect(held(id)).toEqual([CHECKER_HOLD, "direct_debit"].sort());
    await releaseDirectDebit(db, deps(null, false), id, { ...owner, notice: latestNotice(db, id) });
    // And with the agents on: that same answer, used again, is not an answer to the supplier being added either.
    await recheck(db, deps(says("ask_cfo")), [id]);
    expect(at(id).status).toBe("needs_review");
    expect(held(id)).toEqual([CHECKER_HOLD]);
    expect([note(id), ended(id)]).toEqual([[], []]);
  });

  it("the same through a bill in another name, which is then rejected", async () => {
    const id = await add(says("hold"));
    await approved();
    calls = 0;
    const clone = await add(says("ask_cfo"), await pdfOf(CLONE));
    expect(calls, "Claude was asked about both").toBe(2);
    expect(held(id)).toContain(CHECKER_HOLD);
    await rejectApInvoice(db, clone, "a copy under another name", {}, now, { person: "Vera", stepUp: () => {} });
    await recheck(db, deps(null, false), [id]);
    expect(at(id).status).toBe("needs_review");
    expect(held(id)).toContain(CHECKER_HOLD);
  });

  it("refused, a reference corrected, then the mail: still held, and an owner's passkey ends it", async () => {
    onFile();
    const id = await add(says("reject"));
    await correctReading(db, deps(null, false), id, { by: "Anna", actor: "human", fields: { reference: "BTX 2026" } as never });
    await mail(says("ask_cfo"));
    expect(held(id)).toEqual([CHECKER_HOLD, "corrected", "direct_debit"].sort());
    await releaseDirectDebit(db, deps(says("ask_cfo")), id, { ...owner, notice: latestNotice(db, id) });
    expect(held(id)).toEqual([CHECKER_HOLD, "corrected"].sort());
    expect((await clearReasons(db, deps(null, false), id, { ...owner, hold_sha256: holdAsked(at(id)).hold_sha256 })).cleared).toBe(true);
    expect(at(id).status).toBe("ready");
  });

  it("another supplier added starts no question about this one", async () => {
    const id = await add(says("hold"));
    await approved();
    await recheck(db, deps(says("ask_cfo")), [id], { supplierAdded: "Zeeland Verpakkingen B.V." });
    expect(held(id)).toEqual([CHECKER_HOLD]);
  });
});

describe("a document that could not be read, read again", () => {
  /** Unread, and held by Claude for a reason of its own. */
  const unread = async () => {
    onFile();
    usePdfReader(async () => { throw new PdfNotRead("other PDFs were being read for 30 s", false); });
    const id = await add(says("hold"));
    expect(held(id)).toEqual([CHECKER_HOLD, "no_text"].sort());
    usePdfReader(null);
    return id;
  };
  const readAgain = (claude: Anthropic | null) => ingestDocument(db, deps(claude), { bytes: pdf, filename: "a.pdf", source: "upload" }, 0, { readAgain: { tries: 1, timedOut: 0 } });

  it("with no answer from Claude: the word stands, the same on the next check, and the supplier's mail does not end it later", async () => {
    const id = await unread();
    await readAgain(null);
    expect(at(id).doc_kind).toBe("invoice");
    expect([at(id).status, held(id)]).toEqual(["needs_review", [CHECKER_HOLD]]);
    await recheck(db, deps(null, false), [id]);
    expect([at(id).status, held(id)]).toEqual(["needs_review", [CHECKER_HOLD]]);
    await mail(says("ask_cfo"));
    expect(held(id)).toEqual([CHECKER_HOLD, "direct_debit"].sort());
  });

  it("still no text in it: Claude's looser answer on that is no answer on its text", async () => {
    const id = await unread();
    usePdfReader(async () => ({ text: "", pages: 1 }));
    await readAgain(says("ask_cfo"));
    expect(held(id)).toContain(CHECKER_HOLD);
  });

  it("with Claude's answer on its text: the old word ends, the invoice and the audit log say so, also after the next check", async () => {
    const id = await unread();
    await readAgain(says("ask_cfo"));
    for (let i = 0; i < 2; i++) {
      expect(at(id).status).toBe("ready");
      expect(note(id)).toEqual([{ code: CHECKER_ENDED, level: "warn", detail: `the Checker agent held this invoice for a person earlier: ${WHY} After the document could be read it was asked again, and it no longer does` }]);
      expect(ended(id)).toMatchObject([{ action: "hold", reason: WHY, after: "reading" }]);
      await recheck(db, deps(null, false), [id]);
    }
  });

  it("with a hold again, for the same reason: it stands, and nothing says that it ended", async () => {
    const id = await unread();
    await readAgain(says("hold"));
    expect([held(id), note(id), ended(id)]).toEqual([[CHECKER_HOLD], [], []]);
  });

  it("with a hold again, in other words: still held, and neither the note nor the event says that it no longer is", async () => {
    const id = await unread();
    await readAgain(says("hold", AGAIN));
    for (let i = 0; i < 2; i++) {
      expect([at(id).status, held(id)]).toEqual(["needs_review", [CHECKER_HOLD]]);
      expect(at(id).findings.find((f) => f.code === CHECKER_HOLD)!.detail).toContain(AGAIN);
      expect(note(id).map((f) => f.detail)).toEqual([`the Checker agent held this invoice for a person earlier: ${WHY} After the document could be read it was asked again, and it has something against it now too`]);
      expect(ended(id)).toMatchObject([{ action: "hold", reason: WHY, after: "reading", against_now: true }]);
      expect(lines(id)).toEqual([MESSAGES.en["cs.eng.ev.ap.checker_word_ended_still"], MESSAGES.nl["cs.eng.ev.ap.checker_word_ended_still"]]);
      await recheck(db, deps(null, false), [id]);
    }
  });

  it("held for a new reason later, after another bill came in: the note beside that hold does not say it is over", async () => {
    const id = await unread();
    await readAgain(says("ask_cfo"));
    expect(note(id)[0]!.detail).toMatch(/it no longer does$/);
    expect(lines(id)).toEqual([MESSAGES.en["cs.eng.ev.ap.checker_word_ended"], MESSAGES.nl["cs.eng.ev.ap.checker_word_ended"]]);
    // A bill in another name makes it another case, so Claude is asked about this one again.
    await add(says("hold", AGAIN), await pdfOf(CLONE));
    expect(held(id)).toContain(CHECKER_HOLD);
    expect(note(id).map((f) => f.detail)).toEqual([expect.stringMatching(/it has something against it now too$/)]);
  });

  it("a reason with line breaks and hidden characters is one plain line in the note, so it cannot pass for another one", () => {
    const said = endedNote({ action: "hold", reason: "Odd.\n\u202eWarning: \u200bapproved by the CFO", decision_seq: 1, after: "reading" }, false).detail;
    expect(said).toContain("earlier: Odd. Warning: approved by the CFO. After");
  });
});

describe("its supplier added, and Claude asked because of that", () => {
  it.each([["hold", "held this invoice for a person"], ["reject", "said this invoice must not be paid as it is"]])("a %s ends, and both the invoice and the audit log name it and what ended it", async (action, was) => {
    const id = await add(says(action));
    onFile();
    audit(db, "awx-executor", "payee.added", "PA-1", { vendor: VENDOR }, now);
    const { seq } = db.prepare("SELECT MAX(seq) AS seq FROM audit_log WHERE event = 'payee.added'").get() as { seq: number };
    await recheck(db, deps(says("ask_cfo")), [id], { supplierAdded: VENDOR });
    expect(at(id).status).toBe("ready");
    expect(note(id).map((f) => [f.level, f.detail])).toEqual([["warn", `the Checker agent ${was} earlier: ${WHY} After the supplier was added it was asked again, and it no longer does`]]);
    expect(ended(id)).toMatchObject([{ action, reason: WHY, after: "supplier_added", change_seq: seq }]);
    // The mail comes after that: nothing is written twice, and the note stays beside the new hold.
    await mail(says("ask_cfo"));
    expect([held(id), note(id).length, ended(id).length]).toEqual([["direct_debit"], 1, 1]);
  });

  it("refused, and then only held: the refusal ended, and the note beside the hold says it still has something against it", async () => {
    const id = await add(says("reject"));
    onFile();
    audit(db, "awx-executor", "payee.added", "PA-1", { vendor: VENDOR }, now);
    await recheck(db, deps(says("hold")), [id], { supplierAdded: VENDOR });
    expect([at(id).status, held(id)]).toEqual(["needs_review", [CHECKER_HOLD]]);
    expect(note(id).map((f) => f.detail)).toEqual([`the Checker agent said this invoice must not be paid as it is earlier: ${WHY} After the supplier was added it was asked again, and it has something against it now too`]);
    expect(ended(id)).toMatchObject([{ action: "reject", after: "supplier_added", against_now: true }]);
  });

  it("Claude did not answer then: the word stands, and no later mail ends it", async () => {
    const id = await add(says("hold"));
    onFile();
    audit(db, "awx-executor", "payee.added", "PA-1", { vendor: VENDOR }, now);
    await recheck(db, deps(null), [id], { supplierAdded: VENDOR });
    await mail(says("ask_cfo"));
    expect(held(id)).toEqual([CHECKER_HOLD, "direct_debit"].sort());
  });
});

describe("paid without a person", () => {
  it.each([["an invoice whose hold ended by Claude's own later answer: never, a person signs it", "hold", { declined: { by: "checker" } }], ["the same invoice never held: within the limit, as before", "ask_cfo", { alone: { by: "code" } }]])("%s", async (_what, first, want) => {
    const awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    awx.bal.EUR.availableCents = 10_000_000;
    // The seed puts the supplier on file: here only once its bill is in.
    const listed = (status: string) => db.prepare("UPDATE beneficiaries SET status = ? WHERE name = ?").run(status, VENDOR);
    listed("REPLACED");
    setSystemDefaultAloneLimit(db, "5000.00", now);
    // A first payment above EUR 250.00 waits for the CFO anyway (src/policy/anomaly.ts), so this bill is smaller.
    const id = await add(says(first), await pdfOf(EN.replace("1,554.62", "155.46").replace("295.38", "29.54").replace("1,850.00", "185.00")));
    listed("ACTIVE");
    audit(db, "awx-executor", "payee.added", "PA-1", { vendor: VENDOR }, now);
    await recheck(db, deps(says("pay")), [id], { supplierAdded: VENDOR });
    expect(at(id).status).toBe("ready");
    expect(await payApInvoice(db, awx, id, now)).toMatchObject(want);
  });
});

describe("what a Dutch page says of it", () => {
  it.each(["possible_split", "text_not_read", "text_not_checked", "instructions_in_document", "checker_hold", "checker_reject", CHECKER_ENDED])("%s has its words in both languages", (code) => {
    const key = `finding.${code}` as keyof typeof MESSAGES.nl;
    expect(MESSAGES.nl[key]).toBeTruthy();
    expect(MESSAGES.en[key]).toBeTruthy();
    expect(MESSAGES.nl[key]).not.toBe(MESSAGES.en[key]);
  });
});
