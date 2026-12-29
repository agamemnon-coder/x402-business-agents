// One question for every check that is made only on a model's reading: was this read by a model? (src/lib/readBy.ts). The
// refusals first: a model nobody has heard of, or a maker other than Claude, is held to every one of them. Then that each
// reader the code writes is answered as it was before, when the question was whether the name starts with "claude".
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UI_JS } from "../cloud/src/consoleUi.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ledgerHistory } from "../src/ap/checks.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import type { StructuredFormat } from "../src/ap/structured.js";
import { openDb, type DB } from "../src/db/open.js";
import { readIsAi } from "../src/lib/aiMark.js";
import { NOT_A_MODEL, READ_FROM_SCAN_SQL, readByModel, readFromScan } from "../src/lib/readBy.js";
import { expectedSteps } from "../src/provenance/aiRecords.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";

const NEW = ["azure:some-model-2027-01-01", "azure-scan:some-model", "openai:x", "a-model-nobody-knows", "Parser", "parser ", "parser:v2", "peppol-ubl:x", ""];
const FORMATS: Record<StructuredFormat, true> = { "peppol-ubl": true, "ksef-fa2": true };

describe("was it read by a model", () => {
  it("a name that is not known to be none is a model's: a new one, another maker's, one written almost as the parser, an empty one", () => {
    for (const by of NEW) expect(readByModel(by), by).toBe(true);
  });

  it("each reader the code writes is answered as before", () => {
    for (const by of ["claude:claude-haiku-5-5", "claude-scan:claude-sonnet-5-5"]) expect([readByModel(by), readIsAi(by)], by).toEqual([true, true]);
    for (const by of ["parser", "person", "code", "none", ...Object.keys(FORMATS)]) expect([readByModel(by), readIsAi(by), readFromScan(by), by.startsWith("claude")], by).toEqual([false, false, false, false]);
    expect(readFromScan("claude-scan:claude-sonnet-5-5")).toBe(true);
    expect(readFromScan("claude:claude-sonnet-5-5")).toBe(false);
    // Every structured format is on the list, and nothing on the list looks like a scan.
    for (const f of Object.keys(FORMATS)) expect(NOT_A_MODEL).toContain(f);
  });

  it("no reader on record is nothing to mark as AI's, on the server and on the page; every other answer is the same on both", () => {
    const page = runInNewContext(`${/const readIsAi=.*/.exec(UI_JS)![0]}readIsAi`) as (r: unknown) => boolean;
    for (const by of [undefined, null, ""]) expect([readIsAi(by), page(by)]).toEqual([false, false]);
    for (const by of [...NEW.filter(Boolean), ...NOT_A_MODEL, "claude:claude-haiku-5-5", "claude-scan:claude-haiku-5-5"]) expect(page(by), by).toBe(readIsAi(by));
  });

  it("SQL's answer about a scan is the code's", () => {
    const db = openDb(":memory:");
    for (const by of [...NEW, ...NOT_A_MODEL, "claude:claude-haiku-5-5", "claude-scan:claude-haiku-5-5"])
      expect(!!(db.prepare(`SELECT ${READ_FROM_SCAN_SQL} AS s FROM (SELECT ? AS read_by)`).get(by) as { s: number }).s, by).toBe(readFromScan(by));
  });

  it("the signed record of a reading is asked for from any model, and from code's own reading never", () => {
    const db = openDb(":memory:"), steps = (read_by: string) => expectedSteps(db, { id: "AP-1", read_by }).map((s) => s.step);
    expect(steps("azure:some-model")).toEqual(["reader"]);
    expect(steps("azure-scan:some-model")).toEqual(["reader.scan"]);
    expect(steps("claude:claude-haiku-5-5")).toEqual(["reader"]);
    expect(steps("claude-scan:claude-haiku-5-5")).toEqual(["reader.scan"]);
    for (const by of NOT_A_MODEL) expect(steps(by), by).toEqual([]);
  });
});

describe("on the way to the bank", () => {
  const now = new Date();
  const parserOnly = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
  let dir: string, db: DB, awx: FakeAirwallex;
  beforeEach(async () => {
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "read-by-"));
    db = openDb(":memory:");
    awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  /** The invoice filed, then said to be read by `by`, with a reference that stands nowhere on it. */
  const filed = async (by: string): Promise<string> => {
    const out = await ingestDocument(db, { dir, reader: parserOnly, now: () => now }, { bytes: await pdfOf(EN), filename: "i.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    db.prepare("UPDATE ap_invoices SET read_by = ?, own_issue_date = NULL, reading_json = json_set(reading_json, '$.reference', 'NOWHERE-ON-IT') WHERE id = ?").run(by, out.invoice.id);
    return out.invoice.id;
  };
  const referenceOf = async (by: string): Promise<string> => {
    const out = await payApInvoice(db, awx, await filed(by), now);
    if (out.kind !== "proposed") throw new Error(out.reason);
    return (JSON.parse(out.proposal.terms_json) as { reference: string }).reference;
  };

  for (const by of ["azure:some-model", "a-model-nobody-knows", "claude:claude-haiku-5-5"])
    it(`a reference the document does not print never goes to the bank when ${by} gave it: the invoice number does`, async () => {
      expect(await referenceOf(by)).toBe("BTX-2026-21");
    });

  it("one from the document's own structure goes as it is, as before", async () => {
    expect(await referenceOf("peppol-ubl")).toBe("NOWHERE-ON-IT");
  });

  it("the date a model read is not taken for the document's own: any model's, and code's is", async () => {
    const id = await filed("azure:some-model"), own = () => ledgerHistory(db).find((x) => x.id === id)!.ownIssueDate;
    expect(own()).toBeNull();
    db.prepare("UPDATE ap_invoices SET read_by = 'parser' WHERE id = ?").run(id);
    expect(own()).toBe("2026-11-02");
    db.prepare("UPDATE ap_invoices SET read_by = 'azure-scan:some-model' WHERE id = ?").run(id);
    expect(ledgerHistory(db).find((x) => x.id === id)).toMatchObject({ ownIssueDate: "", scan: true });
  });
});
