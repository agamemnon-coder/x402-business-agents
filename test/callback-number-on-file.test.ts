// "Bank details confirmed on a number on file" is only recorded when the supplier has such a number: one on file before
// the invoice came. Without one the record would say what nobody checked; an older record says "not checked".
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import type { DB } from "../src/db/open.js";
import { addFoundPhone, changeToVerify } from "../src/policy/callbackVerify.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";
import { NL } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

vi.setConfig({ testTimeout: 30_000 });
let ledger: DB, c: TestCloud, t: TestTenant, clerk: TestPerson;
beforeEach(async () => { c = testCloud({ engine: true, onLedger: (_t, d) => { ledger = d; } }); t = await c.tenant("northwind"); clerk = await addPerson(c, "northwind", t.session, "clerk", "Kim Clerk"); });
afterEach(() => c.close());

const VENDOR = "Zeeland Verpakkingen B.V.";
const contact = async (over: Record<string, unknown> = {}) => { const r = await c.req("POST", "/v1/engine/supplier-contacts", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { vendor: VENDOR, kind: "phone", value: "+31 113 555 010", source: "contract", source_ref: "Raamovereenkomst 2025", ...over } }); expect(r.status, JSON.stringify(r.json)).toBe(201); };
const later = () => { c.clock.now = new Date(c.clock.now.getTime() + 60_000); };
const bill = async (): Promise<string> => { later(); const r = await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "z.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(NL)).toString("base64") } }); later(); return (r.json.invoice as { id: string }).id; };
const confirm = (id: string) => c.req("POST", `/v1/engine/invoices/${id}/callback-confirmed`, { key: clerk.session, body: { on_file: true } });
const queue = async () => ((await c.req("GET", "/v1/engine/exceptions", { key: clerk.session })).json.items as { work: unknown[]; callback: { number_used: string } | null }[])[0]!;

it("refuses the record while no number is on file, and keeps nothing", async () => {
  const id = await bill();
  expect([(await confirm(id)).status, (await confirm(id)).json.code]).toEqual([409, "no_number_on_file"]);
  expect(await queue()).toMatchObject({ work: [], callback: null });
});

it("does not count an e-mail address, another supplier's number or one put on file after the invoice", async () => {
  await contact({ kind: "email", value: "ap@zeeland.example" });
  await contact({ vendor: "Somebody Else B.V." });
  const id = await bill();
  expect((await confirm(id)).status).toBe(409);
  await contact();
  later();
  expect((await confirm(id)).status).toBe(409);
});

it("records it with the contact it was made to, never the number", async () => {
  await contact();
  const id = await bill(), r = await confirm(id);
  expect([r.status, r.json.work]).toEqual([201, expect.objectContaining({ kind: "callback_confirmed", by: "Kim Clerk", number_used: "on file", contact: "K-0001", text: null })]);
  expect(JSON.stringify(await queue())).not.toMatch(/555/);
  expect((await queue()).callback).toMatchObject({ number_used: "on file" });
});

it("an older record, made on the person's word, says it was not checked", async () => {
  const id = await bill();
  await c.env.sql.run("INSERT INTO invoice_work (tenant_id, id, invoice_id, kind, by_user, at, text) VALUES (?, 'w_000001_old', ?, 'callback_confirmed', ?, '2026-11-08T12:05:00.000Z', NULL)", [t.id, id, clerk.id]);
  expect((await queue()).callback).toMatchObject({ number_used: "not checked" });
});

it("does not count a number a person found after the bill, though it serves the signed call-back of that account", async () => {
  const id = await bill(), b = ledger.prepare("SELECT vendor, received_at, reading_json FROM ap_invoices WHERE id = ?").get(id) as { vendor: string; received_at: string; reading_json: string };
  const iban = (JSON.parse(b.reading_json) as { iban: string }).iban.replace(/\s/g, "");
  // The engine stamps a bill's arrival with the real time, not the test cloud's clock.
  const change = changeToVerify(ledger, { vendor: b.vendor, accountSha256: ibanSha(iban), accountLast4: iban.slice(-4), changeRef: id, requestedAt: b.received_at, source: id });
  expect(addFoundPhone(ledger, change, { value: "+31 118 555 0166", where: "the trade register" }, "human", new Date(Date.parse(b.received_at) + 60_000), "u_owner").contact_id).toMatch(/^K-/);
  expect([(await confirm(id)).status, (await confirm(id)).json.code]).toEqual([409, "no_number_on_file"]);
});
