// EU AI Act Art. 50(2) on the approval page and the payables page (AI-governance review, v1.7.0): text a model wrote is
// marked for machines as Ask Purser's answers are (cloud/src/aiMark.ts): an HTML attribute on the element that holds it,
// a JSON field in the API answer, and a response header. Code's own text is marked false, so a program can tell the two.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { publicInvoice } from "../src/ap/public.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { parseReview } from "../src/dashboard/snapshot.js";
import { openDb, type DB } from "../src/db/open.js";
import { AI_GENERATED_ATTR, AI_GENERATED_FIELD, AI_GENERATED_HEADER, reviewIsAi } from "../src/lib/aiMark.js";
import * as cloudMark from "../cloud/src/aiMark.js";
import { payablesApp } from "../src/servers/payables.js";
import { approvalsHoldAiText } from "../worker/src/core.js";
import { FakeAirwallex } from "./fakes/airwallex.js";

const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;

function seed(db: DB, id: string, by: string | null, note: string | null): void {
  const sha = `sha-${id}`;
  db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, meta_json, text_chars, received_at) VALUES (?, 'i.txt', 'text/plain', 1, 'i.txt', 'upload', '{}', 1, '2026-12-01T00:00:00Z')").run(sha);
  db.prepare(`INSERT INTO ap_invoices (id, doc_sha256, doc_kind, classified_by, vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban_last4, bic, reading_json, read_by,
    gl_account, gl_rule, cost_centre, status, findings_json, received_at, updated_at, period, lines, review_note, review_by) VALUES (?, ?, 'invoice', 'test', 'Bergtex GmbH', 'BTX-1', '2026-12-01', '2026-12-20', 'EUR', '', '', '120.00', '1234', '', ?, 'test', '6100', 'test', 'CC', 'needs_review', '[]', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', NULL, NULL, ?, ?)`)
    .run(id, sha, JSON.stringify({ vendor: "Bergtex GmbH", invoice_no: "BTX-1", issue_date: "", due_date: "", currency: "EUR", subtotal: "", tax: "", total: "120.00", iban: "", bic: "", account_number: "", routing_type: "", routing_value: "", bank_country: "", vat_id: "", reference: "", gl_account: "" }), note, by);
}

describe("the marks", () => {
  it("are the same as Ask Purser's (one source)", () => {
    expect([AI_GENERATED_HEADER, AI_GENERATED_FIELD, AI_GENERATED_ATTR]).toEqual(["x-ai-generated", "ai_generated", "data-ai-generated"]);
    expect([cloudMark.AI_GENERATED_HEADER, cloudMark.AI_GENERATED_FIELD, cloudMark.AI_GENERATED_ATTR]).toEqual([AI_GENERATED_HEADER, AI_GENERATED_FIELD, AI_GENERATED_ATTR]);
    expect(reviewIsAi("claude:claude-opus-5-5")).toBe(true);
    expect(reviewIsAi("code")).toBe(false);
    expect(reviewIsAi(null)).toBe(false);
  });

  it("the approval page's review carries the JSON field: true for a model's review, false for code's", () => {
    expect(parseReview("[claude-opus-5-5] APPROVE: fine")).toMatchObject({ model: "claude-opus-5-5", [AI_GENERATED_FIELD]: true });
    expect(parseReview("[no model] REJECT: mismatch")).toMatchObject({ model: null, [AI_GENERATED_FIELD]: false });
    expect(parseReview("plain words")).toMatchObject({ model: null, [AI_GENERATED_FIELD]: false });
  });
});

describe("the payables page", () => {
  let close: (() => void) | undefined;
  let dir: string | undefined;
  afterEach(() => { close?.(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  it("its JSON says whether an invoice's review note is a model's, and the header says the answer holds model text", async () => {
    const db = openDb(":memory:");
    const awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    seed(db, "AP-0001", "claude:claude-opus-5-5", "Check the bank details with the supplier.");
    seed(db, "AP-0002", "code", "Needs a person: Bergtex GmbH invoice BTX-1.");
    expect(publicInvoice(apInvoice(db, "AP-0001")!)[AI_GENERATED_FIELD]).toBe(true);
    expect(publicInvoice(apInvoice(db, "AP-0002")!)[AI_GENERATED_FIELD]).toBe(false);

    dir = mkdtempSync(join(tmpdir(), "ai-mark-"));
    const server = payablesApp(db, { inbox: { dir, reader: parserOnly, now: () => new Date("2026-12-02T09:00:00Z") }, rail: awx, payeeNames: null, notify: () => undefined }).listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", () => r()));
    close = () => server.close();
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const one = await fetch(`${base}/api/payables/invoices/AP-0001`);
    expect(one.headers.get(AI_GENERATED_HEADER)).toBe("true");
    expect((await one.json())[AI_GENERATED_FIELD]).toBe(true);
    const code = await fetch(`${base}/api/payables/invoices/AP-0002`);
    expect(code.headers.get(AI_GENERATED_HEADER)).toBe("false");
    const all = await fetch(`${base}/api/payables/invoices`);
    expect(all.headers.get(AI_GENERATED_HEADER)).toBe("true");
    const detail = await fetch(`${base}/api/payables/invoices/AP-0001/detail`);
    expect(detail.headers.get(AI_GENERATED_HEADER)).toBe("true");
  });

  it("the approval page (no imports) uses the same attribute, and the relay says the same in its header", () => {
    expect(readFileSync("src/approve/client.ts", "utf8")).toContain(`const AI_GENERATED_ATTR = "${AI_GENERATED_ATTR}";`);
    expect(approvalsHoldAiText({ proposals: [{ review: { model: "claude-opus-5-5" } }] })).toBe(true);
    expect(approvalsHoldAiText({ proposals: [{ review: { model: null }, agent_advice: { model: "claude-sonnet-5-5" } }] })).toBe(true);
    expect(approvalsHoldAiText({ proposals: [{ review: { model: null }, agent_advice: null }] })).toBe(false);
    expect(approvalsHoldAiText({ proposals: [] })).toBe(false);
    expect(readFileSync("worker/src/core.ts", "utf8")).toContain("res.headers.set(AI_GENERATED_HEADER, approvalsHoldAiText(s.approvals)");
  });

  it("its page marks the note card with the attribute, from who wrote it", () => {
    const page = readFileSync("src/servers/payablesPage.ts", "utf8");
    expect(page).toContain("if(noteCard)noteCard.setAttribute('data-ai-generated',by.startsWith('claude:')?'true':'false');");
  });
});
