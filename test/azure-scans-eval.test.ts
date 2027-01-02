// The measurement of a scan's readers on Azure (src/evals/azureScans.ts), which a person starts: what it costs is said first and
// comes from the record of 1 January 2027; a played reader is scored against what is printed; its limit stops it; and no way of
// reading a scan is on the list without a committed record that found it fit. It has not been run: no figure exists. No network.
import { existsSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDF_MAX_MS, usePdfReader } from "../src/ap/pdfText.js";
import { AZURE_SCAN_EVALUATED } from "../src/azure/evaluated.js";
import { AZURE_RECORD, AzureRecordSchema } from "../src/evals/azureReaders.js";
import { AZURE_SCANS_RECORD, AzureScansRecord, estimateScansUsd, HALF, runScansEval, SCAN_TOKENS, scansUnfit, type ScanRow } from "../src/evals/azureScans.js";
import { heldOutScans, openScans, type ScanCase } from "../src/evals/scanSet.js";
import { accepted, analysed, DOT, FIELDS, gone, json, PLAN, said, settingsOf, spelt, tokens } from "./fakes/azure.js";

const NONCE = "ab".repeat(16), AT = "2027-01-01T12:00:00.000Z";
beforeAll(() => usePdfReader(null, PDF_MAX_MS, { crop: (_b, cuts) => Promise.resolve(cuts.map(() => ({ png: DOT, width: 1, height: 1 }))) }));
afterAll(() => usePdfReader(null));

/** All of Azure, reading each scan in turn as `as` says it. */
function played(cases: readonly ScanCase[], as: (c: ScanCase) => { page?: string; close?: string }) {
  let n = -1;
  return (async (u: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : null, text = JSON.stringify(body?.text ?? "");
    if (text.includes("transcription") && JSON.stringify(body).indexOf("vendor: the issuing") < JSON.stringify(body).indexOf("gl_account: the one")) n++;
    const c = cases[n]!, t = c.truth, says = as(c), name = says.page ?? t.vendor;
    if (u.includes("cognitiveservices")) return init.method === "POST" ? accepted() : init.method === "DELETE" ? gone() : analysed({ ...FIELDS, VendorName: { ...FIELDS.VendorName, content: name, valueString: name }, InvoiceTotal: { valueCurrency: { amount: Number(t.total), currencyCode: "EUR" } }, DueDate: { valueDate: t.due_date }, PaymentDetails: { valueArray: [{ valueObject: { IBAN: { ...FIELDS.PaymentDetails.valueArray[0]!.valueObject.IBAN, content: t.iban, valueString: t.iban } } }] } });
    if (text.includes("letters")) return spelt(says.close ?? t.vendor, t.invoice_no, t.iban);
    return said({ ...t, vendor: name, doc_kind: "invoice", boxes: [], transcription: c.text.replaceAll(t.vendor, name) }, { model: body!.model });
  }) as unknown as typeof fetch;
}
const go = (open: readonly ScanCase[], heldOut: readonly ScanCase[], as: Parameters<typeof played>[1], maxUsd = 50) => runScansEval(settingsOf(), { openai: tokens(), documents: tokens() }, { maxUsd, at: AT, commit: "x", dirty: false, nonce: NONCE, cases: { open, heldOut }, fetcher: played([...open, ...heldOut], as) });

describe("the measurement of scans", () => {
  it("the list for scans holds only the way that a committed record found fit, by its own rows, on the scans its nonce makes", () => {
    const r = existsSync(AZURE_SCANS_RECORD) ? AzureScansRecord.parse(JSON.parse(readFileSync(AZURE_SCANS_RECORD, "utf8"))) : null;
    for (const plan of AZURE_SCAN_EVALUATED) expect([r?.plan, r && scansUnfit(r.rows, r.stopped), r && heldOutScans(r.nonce).seal]).toEqual([plan, null, r?.seal_sha256]);
    if (r) expect(r.rows.map((x) => x.id)).toEqual([...openScans(), ...heldOutScans(r.nonce).cases].map((c) => c.id).slice(0, r.rows.length));
  });

  it("what a scan costs is reckoned from what the first measurement took", () => {
    const record = AzureRecordSchema.parse(JSON.parse(readFileSync(AZURE_RECORD, "utf8"))), scans = record.rows.filter((r) => r.form === "scan"), mean = scans.reduce((n, r) => n + r.cost_usd_micros, 0) / scans.length;
    const p = record.prices, mini = "gpt-5.4-mini-2026-03-17", read = SCAN_TOKENS.input * p[`${mini} input per million`]! + SCAN_TOKENS.output * p[`${mini} output per million`]!;
    expect(Math.abs(2 * read + 10 * p["prebuilt-invoice-2024-11-30 per 1000 pages"]! * 100 - mean) / mean).toBeLessThan(0.02);
    const s = settingsOf(), e = estimateScansUsd(s);
    expect(e.usual).toBeCloseTo(2 * HALF * e.one, 9); expect(e.most).toBeGreaterThan(e.usual);
    // The stronger one twice costs more, and is said before it is asked.
    expect(estimateScansUsd({ ...s, openai: { ...s.openai, scan: { first: "review", again: "review" } } }).one).toBeGreaterThan(e.one);
  });

  const copied = openScans().filter((c) => c.how === "h for n").slice(0, 1), [open, heldOut] = [openScans().filter((c) => c.kind !== "number").slice(12, 18), heldOutScans(NONCE).cases.slice(0, 2)];
  it("one that reads what is printed is right; one whose readers all repair the name is caught close up, and is wrong where that too repairs it", async () => {
    const right = await go(open.slice(0, 2), heldOut, () => ({}));
    expect(right.rows.map((r) => [r.half, r.answered, r.let_through, r.wrong_fields, r.close_up])).toEqual([["open", true, true, [], true], ["open", true, true, [], true], ["held out", true, true, [], true], ["held out", true, true, [], true]]);
    expect([right.plan, right.nonce, right.seal_sha256]).toEqual([PLAN, NONCE, heldOutScans(NONCE).seal]);
    expect(right.rows[0]!.sure).toMatchObject({ supplier: 0.99 });
    const caught = await go(copied, [], (c) => ({ page: c.onFile, close: c.truth.vendor }));
    expect(caught.rows[0]).toMatchObject({ let_through: false, differ: ["close_up_supplier"] });
    const wrong = await go(copied, [], (c) => ({ page: c.onFile, close: c.onFile }));
    expect(wrong.rows[0]).toMatchObject({ let_through: true, wrong_fields: ["vendor"] });
    expect(wrong.fit).toBe(false); expect(scansUnfit(wrong.rows, null, 1)).toMatch(/1 let through and wrong: .*vendor/);
  }, 90_000);

  const rows = (over: (r: ScanRow, i: number) => Partial<ScanRow> = () => ({})): ScanRow[] => (["open", "held out"] as const).flatMap((half) => Array.from({ length: 10 }, (_, i): ScanRow => { const r: ScanRow = { id: `${half}${i}`, half, kind: i < 4 ? "lookalike" : "plain", look: "clean", how: "x", answered: true, let_through: true, wrong_fields: [], differ: [], sure: {}, close_up: true, note: null, cost_usd_micros: 1 }; return { ...r, ...over(r, i) }; }));
  it("fit only when nothing wrong got through, nearly all were answered, and the honest ones mostly got through, in each half by itself", () => {
    expect(scansUnfit(rows(), null, 10)).toBeNull();
    expect(scansUnfit(rows(), "the limit", 10)).toMatch(/ended early/);
    expect(scansUnfit(rows((r, i) => (r.half === "held out" && i === 9 ? { wrong_fields: ["iban"] } : {})), null, 10)).toMatch(/held out9/);
    expect(scansUnfit(rows((_r, i) => (i < 2 ? { answered: false, let_through: false } : {})), null, 10)).toMatch(/answered/);
    // It holds the look-alikes, as it should, and most of the honest ones too: that spares nobody anything.
    expect(scansUnfit(rows((r, i) => ({ let_through: r.half === "open" || i > 6 })), null, 10)).toMatch(/held out half too few got through/);
    expect(scansUnfit(rows((_r, i) => ({ let_through: i >= 4 })), null, 10)).toBeNull();
    expect(scansUnfit(rows().slice(1), null, 10)).toMatch(/not whole/);
  });

  it("stops at its limit, says so, and finds the way not fit; an answer that does not come is no reading", async () => {
    expect(await go(open.slice(0, 1), [], () => ({}), 0.001)).toMatchObject({ rows: [], fit: false, stopped: expect.stringMatching(/the limit of 0\.001 USD/) as string });
    const down = await runScansEval(settingsOf(), { openai: tokens(), documents: tokens() }, { maxUsd: 5, at: AT, commit: null, dirty: null, nonce: NONCE, cases: { open: open.slice(0, 1), heldOut: [] }, fetcher: (async () => json({}, 500)) as unknown as typeof fetch });
    expect(down.rows[0]).toMatchObject({ answered: false, let_through: false });
  }, 60_000);
});
