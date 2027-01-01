// 24 Dec 2026, the second review of the agents' branch: after a person's change the supplier's own mail, or a bill in
// another name, could still ask away what the Checker (Claude) said against a bill, because the first answer after the
// change ended it whatever had started the question. A word ends only on the answer to the question the change itself
// started: a new supplier added, or a document read that could not be read before. Or by an owner's passkey. And when
// one ends, the invoice and the audit log say so.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UI_JS } from "../cloud/src/consoleUi.js";
import { WAYS_JS } from "../cloud/src/consoleWays.js";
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
import { clientI18n, findingNl, MESSAGES } from "../src/ui/i18n.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";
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

  /** The page's own script, in Dutch: a finding's words, and what of its recorded text those words leave out. */
  const page = runInNewContext(`${clientI18n("nl")};({finding,findingRest})`, {}) as { finding(f: object): string; findingRest(f: object): string };
  const split = (detail: string) => ({ code: "possible_split", level: "warn" as const, detail });
  const TWO = "from which two people must sign; this one alone is not above it, so one signature can be enough: compare them before you sign";

  it("a word that ended: what the Checker said, after which change, and whether it has something against it now", () => {
    for (const [action, was] of [["hold", "hield deze factuur eerder tegen"], ["reject", "zei eerder dat deze factuur zo niet betaald mag worden"]] as const)
      for (const [after, change] of [["supplier_added", "Nadat de leverancier was toegevoegd"], ["reading", "Nadat het document gelezen kon worden"]] as const)
        for (const stands of [false, true]) {
          const f = endedNote({ action, reason: `<b>Odd</b> $& After the supplier was added it was asked again, and it no longer does`, decision_seq: 1, after }, stands), nl = page.finding(f);
          expect(nl).toContain(`de Checker, een AI-agent, ${was}`);
          // The reason as it was said: nothing in it is taken for the note's own words, or for a pattern of the replacement.
          expect(nl).toContain("“<b>Odd</b> $& After the supplier was added it was asked again, and it no longer does.”");
          expect(nl).toContain(`” ${change} is hij opnieuw gevraagd, en ${stands ? "ook nu heeft hij er iets op tegen" : "nu heeft hij er niets meer op tegen"}`);
          expect(page.findingRest(f)).toBe("");
          expect(findingNl(f)).toBe(nl);
          expect(findingNl(f)).toBe(nl);
        }
  });

  it("a bill that may be cut in parts: the other bill's number, the sum and the amount it passes", () => {
    const one = page.finding(split(`possible split invoice: with AP-0001 (invoice BTX-2026-40, EUR 990.00, 2026-11-16) from the same supplier within 27 days, together EUR 1850.00, above the EUR 1000.00 ${TWO}`));
    expect(one).toBe("dit kan één rekening zijn die in delen is gestuurd: met AP-0001 (factuur BTX-2026-40, EUR 990.00, 2026-11-16) van dezelfde leverancier binnen 27 dagen is het samen EUR 1850.00, meer dan de EUR 1000.00 vanaf waar twee mensen moeten tekenen; deze alleen komt daar niet boven, dus één handtekening kan genoeg zijn: vergelijk ze voordat je tekent");
    const two = page.finding(split("possible split invoice: with AP-0303 (invoice BTX-2026-40, EUR 480.00, 2026-11-13) and AP-0304 (invoice BTX-2026-39, EUR 470.00, 2026-11-15) from the same supplier within 27 days, together EUR 1400.00, above the EUR 1000.00 the agent may pay alone, so the CFO decides"));
    for (const x of ["met AP-0303 (factuur BTX-2026-40, EUR 480.00, 2026-11-13) en AP-0304 (factuur BTX-2026-39, EUR 470.00, 2026-11-15)", "samen EUR 1400.00", "EUR 1000.00 die de agent alleen mag betalen", "de CFO beslist"]) expect(two).toContain(x);
    // More of them, or one with no number: named as recorded, none left out.
    const many = page.finding(split(`possible split invoice: with AP-1 (invoice A(1), EUR 9.00, 2026-11-13), AP-2 (invoice with no number, EUR 8.00, 2026-11-13) and 3 more from the same supplier within 27 days, together EUR 1400.00, above the EUR 1000.00 ${TWO}`));
    for (const x of ["AP-1 (invoice A(1), EUR 9.00, 2026-11-13), AP-2 (invoice with no number, EUR 8.00, 2026-11-13) and 3 more", "samen EUR 1400.00"]) expect(many).toContain(x);
    const announced = page.finding(split("possible split invoice: it announces a separate invoice of EUR 200.00 for the same order, together EUR 1100.00, above the EUR 1000.00 the agent may pay alone; the CFO decides"));
    for (const x of ["kondigt een aparte factuur van EUR 200.00 aan", "samen EUR 1100.00", "de CFO beslist"]) expect(announced).toContain(x);
  });

  it("every sentence the Checker's code makes of a split is one of those", () => {
    // The words are read out of the code's own: when one side changes, this says that the other must too.
    const src = readFileSync("src/ap/checkerCore.ts", "utf8");
    for (const x of ["possible split invoice: it announces a separate invoice of ", "possible split invoice: with ", " from the same supplier within ", TWO.split(";")[0]!, TWO.split("; ")[1]!, "the agent may pay alone", "the CFO decides"]) expect(src, x).toContain(x);
  });

  it("the first bill of a supplier: one Dutch sentence, with where the request to add it stands; no English beside it (25 Dec)", () => {
    const said = (end: string) => ({ code: "new_supplier", level: "wait", detail: `Zeeland Verpakkingen B.V. is not on file as a supplier yet: a person verifies its bank details with the supplier, then the CFO approves it with Face ID${end}` });
    const nl = "Zeeland Verpakkingen B.V. is nog geen bekende leverancier: iemand controleert de bankgegevens bij de leverancier, daarna keurt de CFO hem goed met Face ID";
    for (const [end, met] of [["", ""], [" (request A-1, requested)", " (aanvraag A-1, aangevraagd)"], [" (request A-1, verified)", " (aanvraag A-1, gecontroleerd)"],
      [" (request A-1, proposed)", " (aanvraag A-1, wacht op de CFO)"], [" (request A-1, closed)", " (aanvraag A-1, gesloten)"]] as const) {
      const f = said(end);
      expect([page.finding(f), page.findingRest(f), findingNl(f)]).toEqual([nl + met, "", nl + met]);
    }
    // Other words after it stay as recorded, beside the page's own.
    const odd = said(" (request A-1, something new)");
    expect([page.finding(odd), page.findingRest(odd)]).toEqual([MESSAGES.nl["finding.new_supplier"], odd.detail]);
  });

  it("any other note: its words in Dutch, and the recorded text beside them, never instead of it", () => {
    // An unusual amount has its whole sentence in Dutch, with every figure; in older words it is as any other.
    const whole = { code: "unusual_amount", level: "warn", detail: "EUR 900.00 is more than 3 times this supplier's usual EUR 100.00 (the median of 4 earlier invoices)" };
    expect([page.finding(whole), page.findingRest(whole)]).toEqual(["EUR 900,00 is meer dan 3 keer wat deze leverancier meestal rekent: EUR 100,00 (het midden van 4 eerdere facturen)", ""]);
    expect(page.finding({ ...whole, detail: "EUR 920.00 is more than 5 times this supplier's only earlier invoice, EUR 140.00" })).toBe("EUR 920,00 is meer dan 5 keer de enige eerdere factuur van deze leverancier: EUR 140,00");
    const f = { ...whole, detail: "EUR 900.00 is more than this supplier usually asks" };
    expect([page.finding(f), page.findingRest(f)]).toEqual([MESSAGES.nl["finding.unusual_amount"], f.detail]);
    // A split in words the page does not know (an older one): the same.
    const old = split("possible split invoice: some older words with AP-0007");
    expect([page.finding(old), page.findingRest(old)]).toEqual([MESSAGES.nl["finding.possible_split"], old.detail]);
    const en = runInNewContext(`${clientI18n("en")};({finding,findingRest})`, {}) as typeof page;
    expect([en.finding(f), en.findingRest(f)]).toEqual([f.detail, ""]);
  });

  it("the list of checks on the invoice's page shows that text as text: markup in it stays letters", () => {
    const from = UI_JS.indexOf("const findLine=");
    expect(from).toBeGreaterThan(0);
    const el = (tag: string, cls: string, kids: unknown) => ({ tag, cls, kids });
    const { findLine } = runInNewContext(`${clientI18n("nl")};${WAYS_JS};${UI_JS.slice(from, UI_JS.indexOf("\n", from))};({findLine})`, { el, NL: true }) as { findLine(f: object, word: string): unknown };
    const f = { code: "text_not_read", level: "warn", detail: "the document has <img src=x onerror=alert(1)> in it" };
    const drawn = JSON.parse(JSON.stringify(findLine(f, "Let op"))) as { kids: { cls: string; kids: string }[] };
    expect(drawn.kids.at(-1)).toMatchObject({ tag: "span", cls: "sub", kids: `${MESSAGES.nl["finding.recorded"]}: ${f.detail}` });
  });
});
