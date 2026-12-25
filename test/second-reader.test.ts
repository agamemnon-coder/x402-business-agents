// The independent second reader of a scan (src/ap/secondReader.ts, hooked into src/ap/scan.ts readScan): another model
// reads the pages with another prompt, and plain code compares the supplier, the account, the amount, the currency and
// the due date. Any difference, no answer (a failure, a timeout) or the same model twice holds the scan for a person;
// nothing is ever resolved in favour of one reading. Offline: every model here is a fake (no key, no network).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { ingestDocument, recheck } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import type { ScanReading } from "../src/ap/scan.js";
import { compareSecond, secondRead, SECOND_INSTRUCTION, SECOND_READER_ROLE, type SecondReading } from "../src/ap/secondReader.js";
import { apInvoice } from "../src/ap/store.js";
import { MODELS } from "../src/claude/reader.js";
import { openDb, type DB } from "../src/db/open.js";
import { scanPdf } from "./fakes/pdf.js";

const now = new Date("2026-11-09T10:00:00Z");
const IBAN = "DE89370400440532013000";
const FIRST: ScanReading = {
  doc_kind: "invoice", vendor: "Bergtex Textil GmbH", vat_id: "DE123456789", invoice_no: "BTX-2026-31", issue_date: "2026-11-02", due_date: "2026-11-30",
  currency: "EUR", subtotal: "1000.00", tax: "190.00", total: "1190.00", iban: IBAN, bic: "COBADEFFXXX", account_number: "", routing_type: "",
  routing_value: "", bank_country: "DE", reference: "BTX-2026-31", gl_account: "6200", boxes: [],
  transcription: "Bergtex Textil GmbH\nInvoice BTX-2026-31\nInvoice date: 2 November 2026\nDue date: 30 November 2026\nSubtotal EUR 1,000.00\nVAT 19% EUR 190.00\nTotal due EUR 1,190.00\nIBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX\nReference: BTX-2026-31",
};
const SAME: SecondReading = { supplier: "Bergtex Textil GmbH", iban: "DE89 3704 0044 0532 0130 00", account_number: "", routing_value: "", amount: "1190.00", currency: "eur", due_date: "2026-11-30" };
const OPUS = "claude-opus-5-5", SONNET = "claude-sonnet-5-5";
const claude = (value: SecondReading, model = OPUS) => ({ value, source: "claude" as const, model });

describe("the comparison, as plain code", () => {
  it("both agree (spaces and the currency's case aside) -> the first reading may stand", () => {
    expect(compareSecond(FIRST, SONNET, claude(SAME))).toEqual({ agreed: true, differ: [], model: OPUS, why: null });
  });

  it("an IBAN one character off holds, naming the account", () => {
    const v = compareSecond(FIRST, SONNET, claude({ ...SAME, iban: "DE89370400440532013001" }));
    expect(v).toMatchObject({ agreed: false, differ: ["second_reader_account"] });
    expect(v.why).toMatch(/does not agree on account/);
  });

  it("an amount that differs holds; so does one written another way (never normalised into agreement)", () => {
    expect(compareSecond(FIRST, SONNET, claude({ ...SAME, amount: "1910.00" }))).toMatchObject({ agreed: false, differ: ["second_reader_amount"] });
    expect(compareSecond(FIRST, SONNET, claude({ ...SAME, amount: "1,190.00" }))).toMatchObject({ agreed: false, differ: ["second_reader_amount"] });
  });

  it("the supplier (a homoglyph of the same name), the currency and the due date are compared too", () => {
    expect(compareSecond(FIRST, SONNET, claude({ ...SAME, supplier: "Bergtеx Textil GmbH" })).differ).toEqual(["second_reader_supplier"]);
    expect(compareSecond(FIRST, SONNET, claude({ ...SAME, currency: "USD" })).differ).toEqual(["second_reader_currency"]);
    expect(compareSecond(FIRST, SONNET, claude({ ...SAME, due_date: "2026-12-30" })).differ).toEqual(["second_reader_due_date"]);
    // A due date neither reader saw is no disagreement; a field one reader left empty is.
    expect(compareSecond({ ...FIRST, due_date: "" }, SONNET, claude({ ...SAME, due_date: "" })).agreed).toBe(true);
    expect(compareSecond(FIRST, SONNET, claude({ ...SAME, iban: "" })).differ).toEqual(["second_reader_account"]);
  });

  // 24 Dec 2026: a pilot's scans waited for a person because one model wrote "Bakker B.V." and the other "bakker bv".
  it("one name written two ways agrees: capitals, dots, spaces and the legal form say nothing; another letter does", () => {
    const names = (a: string, b: string) => compareSecond({ ...FIRST, vendor: a }, SONNET, claude({ ...SAME, supplier: b })).differ;
    for (const [a, b] of [["Bakker B.V.", "bakker bv"], ["Bakker B.V.", "Bakker"], ["BERGTEX TEXTIL GMBH", "Bergtex Textil GmbH"], ["Van den Berg B.V.", "van denBerg BV"]] as const) expect(names(a, b), `${a} / ${b}`).toEqual([]);
    for (const [a, b] of [["Acme B.V.", "Acrne B.V."], ["Bakker B.V.", "Bakkers B.V."], ["Bakker B.V.", "Bakker N.V."], ["Bergtex Textil GmbH", "Bergtex Textil GmbH & Co"], ["Bergtex Textil GmbH", "Bergt\u0435x Textil GmbH"], ["Bakker B.V.", ""]] as const) expect(names(a, b), `${a} / ${b}`).toEqual(["second_reader_supplier"]);
    // The figures stay exact.
    expect(compareSecond(FIRST, SONNET, claude({ ...SAME, amount: "1190" })).differ).toEqual(["second_reader_amount"]);
  });

  it("a difference carries both readings for the person who checks it, an account by its last four only", () => {
    const off = compareSecond(FIRST, SONNET, claude({ ...SAME, supplier: "Acrne\u202e GmbH", iban: "DE89370400440532019000", amount: "1910.00", due_date: "" }));
    expect(off.values).toEqual([
      { field: "supplier", first: "Bergtex Textil GmbH", second: "Acrne GmbH" },
      { field: "account", first: "ending 3000", second: "ending 9000" },
      { field: "amount", first: "1190.00", second: "1910.00" },
      { field: "due date", first: "2026-11-30", second: "nothing" },
    ]);
    expect(compareSecond(FIRST, SONNET, claude({ ...SAME, iban: "DE89370400440532093000" })).values).toEqual([{ field: "account", first: "ending 3000", second: "ending 3000, and different before that" }]);
  });

  it("an account number and routing (no IBAN) are compared as a bank reads them", () => {
    const us = { ...FIRST, iban: "", account_number: "50001121", routing_value: "021000021" };
    expect(compareSecond(us, SONNET, claude({ ...SAME, iban: "", account_number: "5000 1121", routing_value: "021000021" })).agreed).toBe(true);
    expect(compareSecond(us, SONNET, claude({ ...SAME, iban: "", account_number: "50001121", routing_value: "026009593" })).differ).toEqual(["second_reader_account"]);
  });

  it("no answer (a failure, a refusal, a timeout) holds", () => {
    expect(compareSecond(FIRST, SONNET, { value: SAME, source: "fallback", model: null, note: "call failed: Request timed out." })).toMatchObject({ agreed: false, differ: ["second_reader_answer"] });
    expect(compareSecond(FIRST, SONNET, null)).toMatchObject({ agreed: false, differ: ["second_reader_answer"] });
  });

  it("the same model twice (or a dated alias of it) is not independent: it holds", () => {
    expect(compareSecond(FIRST, SONNET, claude(SAME, SONNET))).toMatchObject({ agreed: false, differ: ["second_reader_model"] });
    expect(compareSecond(FIRST, SONNET, claude(SAME, `${SONNET}-20261101`))).toMatchObject({ agreed: false, differ: ["second_reader_model"] });
    expect(compareSecond(FIRST, null, claude(SAME))).toMatchObject({ agreed: false, differ: ["second_reader_model"] });
  });

  it("asks another role than the scan's own reading, which is another model on the runner, with its own prompt", () => {
    expect(SECOND_READER_ROLE).not.toBe("act");
    expect(MODELS[SECOND_READER_ROLE]).not.toBe(MODELS.act);
    expect(SECOND_INSTRUCTION).toMatch(/second, independent reader/);
  });
});

describe("secondRead", () => {
  it("a reader that never answers is cut off and holds; the audit row says it timed out, never a value", async () => {
    const db = openDb(":memory:");
    const hang: Asker = { ask: async () => { throw new Error("unused"); }, askPdf: () => new Promise(() => {}) } as unknown as Asker;
    const v = await secondRead(db, hang, new Uint8Array([37, 80, 68, 70]), "a".repeat(64), FIRST, SONNET, now, { timeoutMs: 20 });
    expect(v).toMatchObject({ agreed: false, differ: ["second_reader_answer"] });
    const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.scan_second_read'").get() as { payload_json: string };
    expect(JSON.parse(row.payload_json)).toMatchObject({ agreed: false, timed_out: true });
    expect(row.payload_json).not.toContain(IBAN);
  });

  it("asks once more after a timeout, never a third time, and uses that answer", async () => {
    const db = openDb(":memory:");
    let n = 0;
    const late = { ask: async () => { throw new Error("unused"); }, askPdf: () => (n++ === 0 ? new Promise(() => {}) : Promise.resolve(claude(SAME))) } as unknown as Asker;
    expect(await secondRead(db, late, new Uint8Array([1]), "c".repeat(64), FIRST, SONNET, now, { timeoutMs: 200 })).toMatchObject({ agreed: true });
    let asked = 0;
    const never = { ask: async () => { throw new Error("unused"); }, askPdf: () => { asked++; return new Promise(() => {}); } } as unknown as Asker;
    expect(await secondRead(db, never, new Uint8Array([1]), "d".repeat(64), FIRST, SONNET, now, { timeoutMs: 20 })).toMatchObject({ agreed: false });
    expect(asked).toBe(2);
    // A refusal or a failure is an answer: it is not asked again.
    let failed = 0;
    const no = { ask: async () => { throw new Error("unused"); }, askPdf: async (_a: unknown, fb: () => unknown) => { failed++; return { value: fb(), source: "fallback", model: null, note: "declined" }; } } as unknown as Asker;
    await secondRead(db, no, new Uint8Array([1]), "e".repeat(64), FIRST, SONNET, now);
    expect(failed).toBe(1);
  });

  it("a reader that throws holds", async () => {
    const db = openDb(":memory:");
    const boom = { ask: async () => { throw new Error("unused"); }, askPdf: async () => { throw new Error("socket hang up"); } } as unknown as Asker;
    expect(await secondRead(db, boom, new Uint8Array([1]), "b".repeat(64), FIRST, SONNET, now)).toMatchObject({ agreed: false, differ: ["second_reader_answer"] });
  });
});

// Through the inbox, as a scan arrives: the two readings of the scan's own model, then the second reader.
let dir: string;
let db: DB;
beforeEach(() => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "second-reader-"));
  db = openDb(":memory:");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_bergtex', 'Bergtex Textil GmbH', ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(IBAN.slice(-4), ibanSha(IBAN));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A fake reader: the scan's two readings (role act), and the second reader's answer (role review) as given. */
function reader(second: (() => Promise<unknown>) | SecondReading | null, opts: { secondModel?: string } = {}): Asker {
  let n = 0;
  return {
    ask: async (_a, fb) => ({ value: fb(), source: "fallback", model: null, note: "no key" }),
    askPdf: async (a, fb) => {
      if (a.role === "act") return n++ < 2 ? { value: FIRST as never, source: "claude", model: SONNET } : { value: fb(), source: "fallback", model: null, note: "no key" };
      if (typeof second === "function") return second() as never;
      return second ? { value: second as never, source: "claude", model: opts.secondModel ?? OPUS } : { value: fb(), source: "fallback", model: null, note: "call failed: Request timed out." };
    },
  } as Asker;
}
const file = async (r: Asker) => {
  const out = await ingestDocument(db, { dir, reader: r, now: () => now }, { bytes: await scanPdf(), filename: "scan.pdf", source: "upload" });
  return apInvoice(db, (out as { invoice: { id: string } }).invoice.id)!;
};

describe("a scan through the inbox with the second reader", () => {
  it("both agree -> it proceeds as today: ready, read from a scan", async () => {
    const inv = await file(reader(SAME));
    expect(inv.status).toBe("ready");
    expect(inv.findings.find((f) => f.code === "read_from_scan")).toMatchObject({ level: "warn", detail: expect.stringMatching(/second model's own reading agrees/) });
  });

  it("a disagreement on the IBAN by one character holds it for a person, and a recheck keeps it there", async () => {
    const inv = await file(reader({ ...SAME, iban: "DE89370400440532013001" }));
    expect(inv.status).toBe("needs_review");
    expect(inv.findings.find((f) => f.code === "read_from_scan")).toMatchObject({ level: "review", detail: expect.stringMatching(/second reader \(another model\) does not agree on account/) });
    const [again] = await recheck(db, { now: () => now }, [inv.id]);
    expect(again!.status).toBe("needs_review");
    // Both readings are shown, on the first check and on every later one, in the same words.
    expect(inv.findings.find((f) => f.code === "read_from_scan")!.detail).toMatch(/What was read: account: read “ending \d{4}”, the second time “ending \d{4}[^”]*”$/);
    expect(again!.findings.find((f) => f.code === "read_from_scan")).toEqual(inv.findings.find((f) => f.code === "read_from_scan"));
  });

  it("an amount disagreement holds", async () => {
    const inv = await file(reader({ ...SAME, amount: "1910.00" }));
    expect(inv.status).toBe("needs_review");
    expect(inv.findings.find((f) => f.code === "read_from_scan")!.detail).toMatch(/does not agree on amount/);
  });

  it("a second reader timing out (its call falls back) holds", async () => {
    const inv = await file(reader(null));
    expect(inv.status).toBe("needs_review");
    expect(inv.findings.find((f) => f.code === "read_from_scan")!.detail).toMatch(/second reader \(another model\) gave no reading/);
  });

  it("a reader with one model for both roles (no independent second model) holds", async () => {
    const inv = await file(reader(SAME, { secondModel: SONNET }));
    expect(inv.status).toBe("needs_review");
    expect(inv.findings.find((f) => f.code === "read_from_scan")!.detail).toMatch(/no reading by a second, different model/);
  });
});
