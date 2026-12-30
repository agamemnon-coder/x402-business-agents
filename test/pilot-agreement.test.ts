// The pilot agreement gate (22 Dec 2026; cloud/src/pilotAgreement.ts, docs/pilot/agreement-gate.md): no invoice of a
// company's own goes in before the platform's owner recorded its signed agreement. The refusals first: every way in
// answers agreement_missing, and nothing was stored, filed or shown to a model. Practice stays open.
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { newAdminKey } from "../cloud/src/adminKeys.js";
import { ADMIN_STEP_UP_HEADER } from "../cloud/src/adminPasskeys.js";
import { consumeMail, fileMail, requeueWaitingMail, type MailJob } from "../cloud/src/edge/inbox.js";
import { AGREEMENT_JS, AGREEMENT_WORDS } from "../cloud/src/consoleAgreement.js";
import { consolePage } from "../cloud/src/console.js";
import { bringsOwnInvoice } from "../cloud/src/headless/asks.js";
import { receiveAskMail } from "../cloud/src/headless/channels.js";
import { receiveEmail } from "../cloud/src/mail.js";
import { AGREEMENT_MISSING, agreementOf, ownInvoicesState, pruneAgreements, requireOwnInvoicesOpen, servicesTouching, TRANSFER_MISSING, useBedrockSetting } from "../cloud/src/pilotAgreement.js";
import BINDING from "../docs/compliance/binding-texts.json" with { type: "json" };
import { MESSAGES } from "../src/ui/i18n.js";
import { NL_EXACT } from "../cloud/src/consoleNl.js";
import { PILOT_JS, PILOT_WORDS } from "../cloud/src/consolePilot.js";
import { NOTICE_WORDS } from "../cloud/src/ownerNotice.js";
import { platformCompanies } from "../cloud/src/platformView.js";
import { transferGaps, type TransferRow } from "../src/compliance/transferRecord.js";
import { subprocessorsPage } from "../src/redesign/legal.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { EN, NL } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { checkPayingAccount } from "../src/airwallex/binding.js";
import { ingestDocument } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { pushToCloud } from "../src/cloudsync/client.js";
import { openDb } from "../src/db/open.js";
import { PLATFORM_PRIVATE_KEY, PLATFORM_PUBLIC_KEY, PURSER_FEE_ACCOUNT } from "./support/platformBinding.js";
import { ADMIN_TOKEN, ORIGIN, signInAssertion, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { recordTestAgreement } from "./support/pilotAgreement.js";

const DOMAIN = "in.cloud.test";
let c: TestCloud;
/** A pilot and an ordinary company, neither with a recorded agreement. */
let P: TestTenant, O: TestTenant;
let pdf: Buffer;

const typed = (no: string) => ({
  supplier: { name: "Stockline Data GmbH", iban: "DE02120300000000202051", bic: "BYLADEM1001", street: "Datenallee 12", city: "10115 Berlin", language: "en" },
  invoice_no: no, issue_date: "2026-11-02", due_date: "2026-12-02", lines: [{ description: "Stock data licence, monthly", quantity: 1, unit_price: "890.00" }], vat_rate: 0, vat_case: "reverse_charge",
});
const upload = (key: string) => c.req("POST", "/v1/engine/documents", { key, body: { filename: "invoice.pdf", mime: "application/pdf", base64: pdf.toString("base64") } });
const count = async (table: string, t: TestTenant) => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ?`, [t.id]))!.n;
const invoices = async (t: TestTenant) => (await c.env.engine!(t.id).invoices()).length;
const mail = (slug: string, raw: Buffer, from = "accounts@supplier.example") => {
  const said: string[] = [];
  return { said, msg: { from, to: `${slug}@${DOMAIN}`, raw: new Uint8Array(raw), rawSize: raw.length, setReject: (r: string) => { said.push(r); } } };
};
const text = async (key: string, path: string, type: string, body: string) => {
  const res = await c.fetch(`${ORIGIN}${path}`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": type, origin: ORIGIN }, body });
  return { status: res.status, json: JSON.parse(await res.text()) as { code?: string; error?: string } };
};
const refused = (r: { status: number; json: { code?: string; error?: string } }) => {
  expect([r.status, r.json.code], JSON.stringify(r.json).slice(0, 300)).toEqual([403, "agreement_missing"]);
  expect(r.json.error).toMatch(/agreement/);
};

beforeAll(async () => {
  c = testCloud({ engine: true });
  P = await c.tenant("gate-pilot", { pilot: true, agreement: false });
  O = await c.tenant("gate-ordinary", { agreement: false });
  pdf = await pdfOf(EN);
}, 120_000);
afterAll(() => c.close());

describe("without a recorded agreement, every way in is refused before anything is stored", () => {
  it("an upload, for a pilot and for an ordinary company", async () => {
    for (const t of [P, O]) {
      refused(await upload(t.session));
      refused(await upload(t.key));
      expect(await invoices(t)).toBe(0);
    }
  }, 60_000);

  it("a typed invoice, and one an AI hands in", async () => {
    refused(await c.req("POST", "/v1/sandbox/invoices", { key: P.session, body: typed("STO-G-1") }));
    const token = (await c.req("POST", "/v1/claude/connectors", { key: P.session, body: { name: "Our AI", submit: true } })).json.token as string;
    refused(await c.req("POST", "/v1/ai/invoices", { key: token, body: typed("STO-G-2") }));
    expect(await invoices(P)).toBe(0);
  }, 60_000);

  it("a supplier's agent over A2A: not taken, and the supplier is not told why", async () => {
    const k = await c.req("POST", "/v1/a2a/counterparties", { key: P.session, body: { supplier_name: "Stockline Data GmbH" }, headers: await stepUpHeaders(c, P.session, P.ownerPasskey) });
    const r = await c.req("POST", "/v1/a2a", { key: k.json.api_key as string, body: { jsonrpc: "2.0", id: 1, method: "message/send", params: { message: { role: "user", messageId: "m-1", kind: "message", parts: [{ kind: "data", data: { skill: "invoice_submit", invoice: typed("STO-G-3") } }] } } } });
    expect(r.json.result).toBeUndefined();
    expect(JSON.stringify(r.json)).not.toMatch(/agreement/);
    expect(await invoices(P)).toBe(0);
  }, 60_000);

  it("an e-mail at the door: bounced, and neither its bytes nor a row are kept", async () => {
    for (const [slug, t] of [["gate-pilot", P], ["gate-ordinary", O]] as const) {
      const m = mail(slug, emlWith(pdf));
      const got = await receiveEmail(c.env.sql, c.env.blobs, m.msg, { domain: DOMAIN, now: c.clock.now });
      expect(got.queued).toBe(false);
      expect(m.said).toHaveLength(1);
      // The sender is a supplier: it is not told how the company stands with Purser.
      expect(m.said[0]).not.toMatch(/agreement|contract/i);
      expect(await count("inbound_mail", t)).toBe(0);
      expect(await c.env.blobs.list(`t/${t.id}/mail/`)).toEqual([]);
    }
  });

  it("an e-mail that was waiting before the gate: never handed to the engine or the runner; it stays waiting and is filed once the record is there", async () => {
    await c.env.blobs.put(`t/${O.id}/mail/old.eml`, new Uint8Array(emlWith(pdf)));
    await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note) VALUES (?, 'm_old', ?, ?, 10, ?, 'queued', NULL)", [O.id, `t/${O.id}/mail/old.eml`, "a".repeat(64), c.clock.now.toISOString()]);
    refused(await c.req("GET", "/v1/mail", { key: O.key }));
    refused(await c.req("GET", "/v1/mail/m_old/raw", { key: O.key }));
    let asked = 0;
    const engine = () => ({ upload: () => { asked += 1; return Promise.reject(new Error("never")); } }) as never;
    expect(await fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine }, { tenant_id: O.id, mail_id: "m_old" }, 1)).toMatchObject({ outcome: "waiting", note: expect.stringMatching(/agreement/) });
    // The supplier was told it arrived, so it is not refused for good: the row still waits, and the message is taken off the queue.
    const status = async () => (await c.env.sql.first<{ status: string }>("SELECT status FROM inbound_mail WHERE tenant_id = ? AND id = 'm_old'", [O.id]))!.status;
    const said: string[] = [];
    await consumeMail({ sql: c.env.sql, blobs: c.env.blobs, engine }, [{ body: { tenant_id: O.id, mail_id: "m_old" }, attempts: 9, ack: () => { said.push("ack"); }, retry: () => { said.push("retry"); } }]);
    expect(said).toEqual(["ack"]);
    expect(await status()).toBe("queued");
    expect(asked).toBe(0);
    expect(await c.env.blobs.get(`t/${O.id}/mail/old.eml`)).not.toBeNull();
    // The daily job leaves it alone while the gate is shut, and puts it on the queue once the agreement is recorded.
    const sent: MailJob[] = [], queue = { send: (b: MailJob) => { sent.push(b); return Promise.resolve(); } }, later = new Date(c.clock.now.getTime() + 2 * 3_600_000);
    expect(await requeueWaitingMail(c.env.sql, queue, later)).toBe(0);
    await recordTestAgreement(c.env.sql, O.id, c.clock.now);
    expect(await requeueWaitingMail(c.env.sql, queue, later)).toBe(1);
    expect(sent).toEqual([{ tenant_id: O.id, mail_id: "m_old" }]);
    await c.env.sql.run("DELETE FROM pilot_agreement WHERE tenant_id = ?", [O.id]);
  });

  it("the daily job goes on to the next company when one company cannot be read or sent; the failure is logged", async () => {
    const T = [await c.tenant("gate-q-one", { bare: true }), await c.tenant("gate-q-two", { bare: true }), await c.tenant("gate-q-three", { bare: true })];
    for (const [i, t] of T.entries()) await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status, note) VALUES (?, ?, ?, ?, 10, ?, 'queued', NULL)", [t.id, `m_q${i}`, `t/${t.id}/mail/q.eml`, "a".repeat(64), new Date(c.clock.now.getTime() - (10 - i) * 60_000).toISOString()]);
    const later = new Date(c.clock.now.getTime() + 2 * 3_600_000), sent: MailJob[] = [];
    // The first company's agreement cannot be read (the gate is closed on that doubt); the queue does not take the second's.
    const sql = { ...c.env.sql, all: c.env.sql.all.bind(c.env.sql), run: c.env.sql.run.bind(c.env.sql), batch: c.env.sql.batch.bind(c.env.sql),
      first: (q: string, p?: unknown[]) => (/pilot_agreement/.test(q) && p?.[0] === T[0]!.id ? Promise.reject(new Error("the read failed")) : c.env.sql.first(q, p as never)) } as typeof c.env.sql;
    const queue = { send: (b: MailJob) => (b.tenant_id === T[1]!.id ? Promise.reject(new Error("the queue is away")) : (sent.push(b), Promise.resolve())) };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await requeueWaitingMail(sql, queue, later)).toBe(1);
      expect(sent).toEqual([{ tenant_id: T[2]!.id, mail_id: "m_q2" }]);
      const said = log.mock.calls.flat().map(String).filter((l) => l.includes("inbox_requeue_company_failed"));
      expect(said).toHaveLength(2);
      expect(said[0]).toContain(T[0]!.id);
      expect(said[1]).toContain(T[1]!.id);
    } finally { log.mockRestore(); }
    for (const t of T) await c.env.sql.run("DELETE FROM inbound_mail WHERE tenant_id = ?", [t.id]);
  }, 60_000);

  it("an e-mail to the ask address", async () => {
    const from = "ap@supplier.example";
    await c.env.sql.run("INSERT INTO headless_email_senders (tenant_id, id, sender_sha256, masked, added_by, added_at, removed_at) VALUES (?, 'hs_1', ?, 'a***@supplier.example', ?, ?, NULL)", [P.id, createHash("sha256").update(from).digest("hex"), P.owner, c.clock.now.toISOString()]);
    const eml = emlWith(pdf).toString("latin1").replace("From: Accounts <accounts@supplier.example>", `ARC-Authentication-Results: i=1; mx.cloudflare.net; dkim=pass header.d=supplier.example; spf=pass; dmarc=pass\r\nFrom: ${from}`);
    let asked = 0;
    const engine = () => ({ upload: () => { asked += 1; return Promise.resolve({ invoice: null }); } }) as never;
    const r = await receiveAskMail({ sql: c.env.sql, origin: ORIGIN, mailDomain: DOMAIN, engine }, { to: `gate-pilot+asks@${DOMAIN}`, from, raw: new Uint8Array(Buffer.from(eml, "latin1")) }, c.clock.now);
    expect(asked).toBe(0);
    expect(r).toMatchObject({ outcome: "quarantined", reason: expect.stringMatching(/agreement/) });
  });

  it("the runner's push of new invoices or documents; nothing of it is stored", async () => {
    const sha256 = createHash("sha256").update(pdf).digest("hex");
    refused(await c.req("POST", "/v1/sync", { key: O.key, body: { documents: [{ sha256, filename: "i.pdf", mime: "application/pdf", base64: pdf.toString("base64") }] } }));
    refused(await c.req("POST", "/v1/sync", { key: O.key, body: { invoices: [{ id: "AP-0001", vendor: "V", invoice_no: "1", due_date: "2026-12-02", currency: "EUR", total: "10.00", status: "ready", doc_sha256: sha256, received_at: c.clock.now.toISOString(), updated_at: c.clock.now.toISOString(), body: {} }] } }));
    expect(await count("documents", O)).toBe(0);
    expect(await count("invoices", O)).toBe(0);
    // A push with neither (statuses, the books) goes on: an existing company's record is not cut off.
    expect((await c.req("POST", "/v1/sync", { key: O.key, body: {} })).status).toBe(200);
  });

  it("a refused push still reports the runner's health and renews its account binding: what was signed before can be paid an hour later, and the new invoice is not in the cloud", async () => {
    const T = await c.tenant("gate-binding"), acct = "acct_gate1", dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "gate-push-")), db = openDb(":memory:");
    const was = { ...process.env }, start = c.clock.now;
    c.env.awxPlatform = { rail: { createConnectedAccount: async () => ({ accountId: acct, status: "ACTIVE" }), findConnectedAccount: async () => null, onboardingLink: async () => "https://www.airwallex.com/x", getAccount: async (accountId: string) => ({ accountId, status: "ACTIVE" }) },
      template: "t", webhookSecret: "s".repeat(32), bindingKey: PLATFORM_PRIVATE_KEY, feeAccount: PURSER_FEE_ACCOUNT, termsVersion: "airwallex-platform-terms-2026-11" };
    Object.assign(process.env, { AIRWALLEX_PLATFORM: "on", PURSER_PLATFORM_PUBLIC_KEY: PLATFORM_PUBLIC_KEY, PURSER_TENANT_ID: T.id });
    try {
      expect((await c.req("POST", "/v1/airwallex/account", { key: T.session, body: { business_name: "Acme", country_code: "NL", email: "f@acme.test", agreed: true } })).status).toBe(201);
      await c.env.sql.run("UPDATE awx_accounts SET status = 'active' WHERE tenant_id = ?", [T.id]);
      const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
      const comesIn = async (words: string, filename: string) => ingestDocument(db, { dir, reader, now: () => c.clock.now }, { bytes: await pdfOf(words), filename, source: "upload" });
      const push = () => pushToCloud(db, { url: ORIGIN, key: T.key, fetch: c.fetch }, c.clock.now);
      // The check every executor runs before it pays (src/airwallex/binding.ts), over terms signed for this company's account.
      const pays = () => checkPayingAccount(db, { amount: "10.00", currency: "EUR", paying_account: { id: acct } }, { payingAccount: acct }, c.clock.now);
      const reported = async () => (await c.env.sql.first<{ at: string }>("SELECT at FROM runner_health WHERE tenant_id = ?", [T.id]))?.at ?? null;
      await comesIn(EN, "old.pdf");
      await push();
      pays();
      const held = [await count("invoices", T), await count("documents", T)];
      expect(held).toEqual([1, 1]);

      await c.env.sql.run("DELETE FROM pilot_agreement WHERE tenant_id = ?", [T.id]);
      await comesIn(NL, "new.pdf");
      c.clock.now = new Date(start.getTime() + 61 * 60_000);
      expect(pays).toThrow(/binding expired/);
      // The push says it was refused (the command ends with an error), and nothing of the new invoice is in the cloud.
      await expect(push()).rejects.toThrow(/403 .*signed pilot agreement/);
      expect([await count("invoices", T), await count("documents", T)]).toEqual(held);
      expect(pays).not.toThrow();
      expect(await reported()).toBe(c.clock.now.toISOString());

      // The same for every reason the gate has: the runner goes on paying what was signed.
      for (const [k, close] of ["DELETE FROM pilot_leak_contacts WHERE tenant_id = ?", "DELETE FROM pilot_agreement_texts WHERE tenant_id = ?",
        "INSERT INTO pilot_agreement_withdrawals (tenant_id, recorded_at, version, withdrawn_at, withdrawn_by) SELECT tenant_id, recorded_at, version, 'x', 'x' FROM pilot_agreement WHERE tenant_id = ?",
        "UPDATE subprocessor_agreements SET withdrawn_at = 'x' WHERE provider = 'resend' AND ? <> ''"].entries()) {
        await recordTestAgreement(c.env.sql, T.id, c.clock.now);
        await c.env.sql.run(close, [T.id]);
        c.clock.now = new Date(start.getTime() + (125 + k * 62) * 60_000);
        expect(pays, close).toThrow(/binding expired/);
        await expect(push(), close).rejects.toThrow(/403 Your own invoices/);
        expect(pays, close).not.toThrow();
        expect(await reported(), close).toBe(c.clock.now.toISOString());
      }
      expect([await count("invoices", T), await count("documents", T)]).toEqual(held);
      await recordTestAgreement(c.env.sql, T.id, c.clock.now);
      await c.env.sql.run("DELETE FROM pilot_agreement WHERE tenant_id = ?", [T.id]);

      // Any other refusal still stops the push where it is: no health report is taken for a run that failed.
      c.clock.now = new Date(c.clock.now.getTime() + 60_000);
      const broken: typeof c.fetch = async (u, i) => (new URL(String(u)).pathname === "/v1/sync" ? new Response(JSON.stringify({ error: "away" }), { status: 503 }) : c.fetch(u, i));
      await expect(pushToCloud(db, { url: ORIGIN, key: T.key, fetch: broken }, c.clock.now)).rejects.toThrow(/503 away/);
      expect(await reported()).not.toBe(c.clock.now.toISOString());
    } finally {
      for (const k of ["AIRWALLEX_PLATFORM", "PURSER_PLATFORM_PUBLIC_KEY", "PURSER_TENANT_ID"]) { if (was[k] === undefined) delete process.env[k]; else process.env[k] = was[k]; }
      delete c.env.awxPlatform;
      c.clock.now = start;
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("a push that writes another invoice over one already here; its status alone goes on", async () => {
    const T = await c.tenant("gate-rewrite"), sha256 = createHash("sha256").update(pdf).digest("hex"), at = (n: number) => new Date(c.clock.now.getTime() + n * 60_000).toISOString();
    const inv = (over: Record<string, unknown> = {}) => ({ id: "AP-0001", vendor: "V", invoice_no: "1", due_date: "2026-12-02", currency: "EUR", total: "10.00", status: "ready", doc_sha256: sha256, received_at: at(0), updated_at: at(0), body: { v: 1 }, ...over });
    const push = (over: Record<string, unknown>) => c.req("POST", "/v1/sync", { key: T.key, body: { invoices: [inv(over)] } });
    expect((await c.req("POST", "/v1/sync", { key: T.key, body: { documents: [{ sha256, filename: "i.pdf", mime: "application/pdf", base64: pdf.toString("base64") }], invoices: [inv()] } })).status).toBe(200);
    await c.env.sql.run("DELETE FROM pilot_agreement WHERE tenant_id = ?", [T.id]);
    // Another file the cloud already holds, under this invoice: no new document, and still another invoice.
    const other = createHash("sha256").update("another held file").digest("hex");
    await c.env.sql.run("INSERT INTO documents (tenant_id, sha256, filename, mime, size, blob_key, received_at) SELECT tenant_id, ?, filename, mime, size, blob_key, received_at FROM documents WHERE tenant_id = ?", [other, T.id]);
    for (const over of [{ vendor: "W" }, { invoice_no: "2" }, { total: "99.00" }, { currency: "USD" }, { doc_sha256: other }]) refused(await push({ ...over, updated_at: at(1), body: { v: 2 } }));
    expect(await c.env.sql.first("SELECT vendor, invoice_no, total, doc_sha256, version FROM invoices WHERE tenant_id = ? AND id = 'AP-0001'", [T.id])).toEqual({ vendor: "V", invoice_no: "1", total: "10.00", doc_sha256: sha256, version: 1 });
    expect((await push({ status: "paid", updated_at: at(2), body: { v: 3 } })).status).toBe(200);
    expect((await c.env.sql.first<{ status: string }>("SELECT status FROM invoices WHERE tenant_id = ? AND id = 'AP-0001'", [T.id]))!.status).toBe("paid");
  });

  it("an ask with an invoice's own terms, a checkout or a new supplier: over the API, ACP and the headless MCP endpoint; no ask is stored", async () => {
    const T = await c.tenant("gate-asks", { agreement: false });
    const extracted = { supplier_name: "Stockline Data GmbH", iban: "DE02120300000000202051", amount_cents: 89_000, currency: "EUR", invoice_no: "STO-G-9", due_date: "2026-12-02", memo: "data licence" };
    const supplier = { name: "Stockline Data GmbH", iban: "DE02120300000000202051", country: "DE", reason: "named on an invoice" };
    const checkout = { id: "cs_1", status: "ready_for_payment", currency: "eur", line_items: [{ id: "li_1", item: { id: "sku_1", quantity: 1 }, total: 1200 }], totals: [{ type: "total", display_text: "Total", amount: 1200 }] };
    const key = (await c.req("POST", "/v1/keys", { key: T.session, body: { name: "asks", scopes: ["read", "propose"] } })).json.api_key as string;
    const asks = () => count("headless_asks", T);
    const post = (kind: string, terms: unknown) => c.req("POST", "/v1/headless/asks", { key, body: { kind, terms } });
    refused(await post("payment", { extracted }));
    refused(await post("supplier", supplier));
    refused(await c.req("POST", "/v1/headless/acp/checkout-sessions", { key, body: { checkout_session: checkout, merchant: "Shop" } }));
    const token = (await c.req("POST", "/v1/claude/connectors", { key: T.session, body: { name: "Asker", propose: true } })).json.token as string;
    const tool = async (name: string, args: unknown) => JSON.stringify((await c.req("POST", "/mcp/headless", { key: token, headers: { accept: "application/json, text/event-stream" }, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } })).json);
    for (const said of [await tool("propose_payment", { extracted }), await tool("add_supplier", supplier)]) {
      expect(said).toContain("agreement_missing");
      expect(said).toContain('"isError":true');
    }
    expect(await asks()).toBe(0);
    // What names an invoice already here, or no invoice at all, stays open: a payment by its id, a limit, a rule, the stop.
    const open: [string, unknown][] = [["payment", { invoice_id: "AP-0004" }], ["limit_change", { key: "ap.alone_eur", to: "100.00", reason: "lower" }], ["rule", { text: "agents may pay alone up to EUR 200" }], ["pause_agent", { agent: "all", reason: "stop" }]];
    for (const [kind, terms] of open) expect((await post(kind, terms)).status, kind).toBe(201);
    expect(await tool("propose_payment", { invoice_id: "AP-0004" })).not.toContain("agreement_missing");
    expect(await asks()).toBe(open.length + 1);
    // With the agreement recorded the same three are asked.
    await recordTestAgreement(c.env.sql, T.id, c.clock.now);
    expect((await post("payment", { extracted })).status).toBe(201);
    expect((await post("supplier", supplier)).status).toBe(201);
    const acp = await c.req("POST", "/v1/headless/acp/checkout-sessions", { key, body: { checkout_session: checkout, merchant: "Shop" } });
    expect(acp.status, JSON.stringify(acp.json)).toBe(201);
    expect(await asks()).toBe(open.length + 4);
  }, 60_000);

  it("the company's own files: past payments, supplier list, back-test, bank statement; and connecting its own systems", async () => {
    refused(await c.req("POST", "/v1/shadow/import", { key: O.session, body: { csv: "invoice_no,amount,date\nBT-3,50.00,2026-11-21\n" } }));
    refused(await c.req("POST", "/v1/suppliers/import", { key: O.session, body: { csv: "name,iban,country\nAcme BV,4300,NL\n" }, headers: await stepUpHeaders(c, O.session, O.ownerPasskey) }));
    refused(await text(O.session, "/v1/engine/shadow", "text/csv", "vendor,invoice_no,amount\nA,1,10.00\n"));
    refused(await text(O.session, "/v1/engine/bank-statements", "application/xml", "<Document/>"));
    // Connecting is switched on for this test only: the gate answers before the provider is named or asked.
    c.env.connect = { tokenKey: Buffer.alloc(32, 7).toString("base64"), clients: {}, fetch: async () => { throw new Error("nothing may be asked"); } };
    for (const step of ["start", "finish"]) refused(await c.req("POST", `/v1/connect/moneybird/${step}`, { key: O.session, body: {}, headers: await stepUpHeaders(c, O.session, O.ownerPasskey) }));
    delete c.env.connect;
  }, 60_000);
});

describe("what stays open without one", () => {
  it("practice invoices, making a key and adding a person", async () => {
    const g = await c.req("POST", "/v1/sandbox/generate", { key: P.session, body: { pack: "mixed", n: 1, seed: "gate-practice" } });
    expect(g.status, JSON.stringify(g.json)).toBe(201);
    expect(await invoices(P)).toBeGreaterThan(0);
    expect((await c.req("POST", "/v1/keys", { key: O.session, body: { name: "k", scopes: ["read"] } })).status).toBe(201);
    expect((await c.req("POST", "/v1/users", { key: O.session, body: { display_name: "CFO", role: "cfo" } })).status).toBe(201);
    expect((await c.req("GET", "/v1/invoices", { key: O.session })).status).toBe(200);
  }, 60_000);
});

// ---- Recording it ------------------------------------------------------------------------------------------------------

const signed = { version: "0.2", language: "en", signed_on: "2026-11-02", signatory_name: "Test Signatory", signatory_role: "Director", leak_contact: { name: "Test Contact", email: "privacy@firm.example", phone: "+31 20 000 0000" }, confirmed: true };
/** A platform admin: the named key, and the person signed in with that admin's passkey, each with a fresh step-up. */
async function person(x: TestCloud, id: string) {
  const k = await newAdminKey({ id, scopes: ["tenants", "recovery", "read", "try"], days: 30, now: x.clock.now });
  x.env.adminKeys = [x.env.adminKeys, k.entry].filter(Boolean).join(",");
  const pk = softPasskey(), credential_id = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"), p = { pk, credential_id };
  const xy = (h: string) => Buffer.from(h.slice(2), "hex").toString("base64url");
  const reg = await x.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "register" } });
  expect((await x.req("POST", "/v1/admin/passkey", { key: k.key, body: { challenge_id: reg.json.challenge_id, credential_id, x: xy(pk.key.qx), y: xy(pk.key.qy), assertion: signInAssertion(p, reg.json.challenge as string) } })).status).toBe(201);
  const ch = await x.req("POST", "/v1/admin/passkey/challenge", { key: k.key, body: { purpose: "step-up" } });
  const up = await x.req("POST", "/v1/admin/step-up", { key: k.key, body: { challenge_id: ch.json.challenge_id, credential_id, assertion: signInAssertion(p, ch.json.challenge as string) } });
  const si = await x.req("POST", "/v1/admin/signin/challenge", {});
  const s = await x.req("POST", "/v1/admin/signin", { body: { challenge_id: si.json.challenge_id, credential_id, assertion: signInAssertion(p, si.json.challenge as string) } });
  expect(s.status, JSON.stringify(s.json)).toBe(200);
  return { key: k.key, keyUp: up.json.step_up as string, session: s.json.session as string, sessionUp: s.json.step_up as string };
}
const put = (x: TestCloud, tenantId: string, key: string, up: string | null, body: unknown = signed) =>
  x.req("POST", `/v1/admin/tenants/${tenantId}/agreement`, { key, body, ...(up ? { headers: { [ADMIN_STEP_UP_HEADER]: up } } : {}) });

describe("recording the agreement", () => {
  it("only a person signed in with their passkey, asked for it again: no key, no token, no company, no session alone", async () => {
    const T = await c.tenant("gate-record", { pilot: true, agreement: false });
    const A = await person(c, "agreement-admin");
    // The admin's key with that admin's own fresh step-up: still a key.
    const byKey = await put(c, T.id, A.key, A.keyUp);
    expect([byKey.status, byKey.json.code]).toEqual([403, "agreement_person"]);
    // The shared token ended the moment this admin registered a passkey (26 Dec 2026): not even let in.
    const byToken = await put(c, T.id, ADMIN_TOKEN, null);
    expect(byToken.status).toBe(401);
    const alone = await put(c, T.id, A.session, null);
    expect([alone.status, alone.json.code]).toEqual([403, "admin_step_up_required"]);
    for (const own of [T.session, T.key]) expect((await put(c, T.id, own, null)).status).toBeGreaterThanOrEqual(401);
    // Not signed yet, a day to come, no name, no tick, another field: nothing is recorded.
    const later = await put(c, T.id, A.session, A.sessionUp, { ...signed, signed_on: "2099-01-01" });
    expect([later.status, later.json.code]).toEqual([400, "agreement_day"]);
    for (const bad of [{ ...signed, confirmed: false }, { ...signed, version: "final" }, { ...signed, signatory_name: "" }, { ...signed, signed_on: "2026-02-31" }, { ...signed, extra: 1 },
      // A hash of the caller's own, no language, a version whose text nobody committed.
      { ...signed, sha256: "a".repeat(64) }, { ...signed, texts: [{ doc: "x", version: "1", sha256: "a".repeat(64) }] }, { ...signed, language: undefined }, { ...signed, version: "7.7" }]) expect((await put(c, T.id, A.session, A.sessionUp, bad)).status).toBe(400);
    for (const id of ["t_demo_company", "t_try_abcdefgh", "t_nobody_here"]) expect((await put(c, id, A.session, A.sessionUp)).status, id).toBe(404);
    expect(await count("pilot_agreement", T)).toBe(0);
    refused(await upload(T.session));

    const ok = await put(c, T.id, A.session, A.sessionUp);
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    expect(ok.json).toMatchObject({ replaced: null, agreement: { version: "0.2", language: "en", texts: BINDING.agreements["0.2"].en, signed_on: "2026-11-02", signatory_name: "Test Signatory", signatory_role: "Director", recorded_by: "platform:agreement-admin" } });
    // Version 0.2 is a draft with open notes: recorded, and still closed (test/pilot-gate-records.test.ts).
    expect((await upload(T.session)).json.code).toBe("agreement_draft");
    // With a final text the same upload goes in, and only this company's: another without a record is still refused.
    await recordTestAgreement(c.env.sql, T.id, c.clock.now);
    const up = await upload(T.session);
    expect(up.status, JSON.stringify(up.json).slice(0, 300)).toBe(200);
    expect(await invoices(T)).toBe(1);
    refused(await upload(P.session));

    // Audited: the version and the day, never who signed. A new record replaces the old one and says which.
    const again = await put(c, T.id, A.session, A.sessionUp, { ...signed, language: "nl" });
    expect(again.json).toMatchObject({ replaced: "1.0", agreement: { version: "0.2", language: "nl", texts: BINDING.agreements["0.2"].nl } });
    const events = await c.env.sql.all<{ actor: string; detail_json: string }>("SELECT actor, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'pilot.agreement_recorded' ORDER BY at, id", [T.id]);
    expect(events).toHaveLength(2);
    expect(events.map((e) => e.actor)).toEqual(["platform:agreement-admin", "platform:agreement-admin"]);
    expect(events.map((e) => (JSON.parse(e.detail_json) as { language: string }).language).sort()).toEqual(["en", "nl"]);
    expect(events.map((e) => e.detail_json).join()).not.toContain("Signatory");
    // On the platform's page: the version and the day only. In the company's export: what it signed and who signed.
    const row = (await platformCompanies(c.env.sql, c.clock.now)).companies.find((r) => r.id === T.id)!;
    expect(row.agreement).toEqual({ version: "0.2", signed_on: "2026-11-02", draft: true });
    const exported = JSON.stringify((await c.req("GET", "/v1/export", { key: T.key })).json.pilot_agreement);
    expect(JSON.stringify((await c.req("GET", "/v1/export", { key: T.key })).json.pilot_agreement_texts)).toContain(BINDING.agreements["0.2"].nl[0]!.sha256);
    expect(exported).toContain("Test Signatory");
    expect(exported).not.toMatch(/recorded_by|platform:/);
    const seen = await c.req("GET", `/v1/admin/tenants/${T.id}/agreement`, { key: A.session, headers: { [ADMIN_STEP_UP_HEADER]: A.sessionUp } });
    expect(seen.json).toMatchObject({ agreement: { version: "0.2", language: "nl", texts: BINDING.agreements["0.2"].nl } });
    // A record written by a version that keeps no texts (a rollback) never carries the texts of the one before it.
    await c.env.sql.run("UPDATE pilot_agreement SET version = '1.1' WHERE tenant_id = ?", [T.id]);
    expect(await agreementOf(c.env.sql, T.id)).toMatchObject({ version: "1.1", language: null, texts: null });
    await c.env.sql.run("UPDATE pilot_agreement SET version = '0.2', recorded_at = '2026-12-30T00:00:00.000Z' WHERE tenant_id = ?", [T.id]);
    expect(await agreementOf(c.env.sql, T.id)).toMatchObject({ version: "0.2", language: null, texts: null });
    // A record from before the texts says so: nothing is made up, and what is not known to be final opens nothing.
    await c.env.sql.run("ALTER TABLE pilot_agreement_texts RENAME TO texts_away");
    expect(await ownInvoicesState(c.env.sql, T.id, c.clock.now)).toBe("agreement_draft");
    expect((await c.req("GET", `/v1/admin/tenants/${T.id}/agreement`, { key: A.session, headers: { [ADMIN_STEP_UP_HEADER]: A.sessionUp } })).json).toMatchObject({ agreement: { language: null, texts: null } });

    await c.env.sql.run("ALTER TABLE texts_away RENAME TO pilot_agreement_texts");
    // A closed company has no agreement to record.
    await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [c.clock.now.toISOString(), O.id]);
    expect((await put(c, O.id, A.session, A.sessionUp)).status).toBe(404);
    await c.env.sql.run("UPDATE tenants SET closed_at = NULL WHERE id = ?", [O.id]);
  }, 120_000);

  it("the company's own log says so, or nothing is recorded", async () => {
    const T = await c.tenant("gate-event", { agreement: false });
    const A = await person(c, "agreement-event");
    await c.env.sql.run("CREATE TRIGGER no_agreement_event BEFORE INSERT ON security_events WHEN NEW.kind = 'pilot.agreement_recorded' BEGIN SELECT RAISE(ABORT, 'the log is away'); END");
    try {
      expect((await put(c, T.id, A.session, A.sessionUp)).status).toBeGreaterThanOrEqual(500);
      expect(await count("pilot_agreement", T)).toBe(0);
    } finally { await c.env.sql.run("DROP TRIGGER no_agreement_event"); }
    expect((await put(c, T.id, A.session, A.sessionUp)).status).toBe(201);
    // The owners' notice promises nothing more than the record: the services' own rows can still refuse an invoice.
    expect(NOTICE_WORDS["pilot.agreement_recorded"]).not.toMatch(/come in|can now|invoice/i);
  }, 60_000);

  it("is kept to the end of the seventh year and as long as the company is open", async () => {
    const T = await c.tenant("gate-keep", { bare: true });
    const kept = async () => (await c.env.sql.first<{ keep_until: string }>("SELECT keep_until FROM pilot_agreement WHERE tenant_id = ?", [T.id]))?.keep_until ?? null;
    expect(await kept()).toBe(`${c.clock.now.getUTCFullYear() + 7}-12-31`);
    const late = new Date(Date.UTC(c.clock.now.getUTCFullYear() + 8, 0, 1));
    await pruneAgreements(c.env.sql, late);
    expect(await kept()).not.toBeNull(); // open: the job never closes the way in of a company in use
    await c.env.sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [late.toISOString(), T.id]);
    await pruneAgreements(c.env.sql, new Date(Date.UTC(c.clock.now.getUTCFullYear() + 7, 11, 31)));
    expect(await kept()).not.toBeNull();
    await pruneAgreements(c.env.sql, late);
    expect(await kept()).toBeNull();
  });

  it("Gmail's forwarding code reaches the owner before the agreement is recorded; the message is not stored", async () => {
    const raw = Buffer.from("From: forwarding-noreply@google.com\r\nTo: x\r\nSubject: (#123456789) Gmail Forwarding Confirmation - Receive Mail from ap.example@gmail.com\r\n\r\nconfirm\r\n");
    const m = mail("gate-pilot", raw, "forwarding-noreply@google.com");
    expect((await receiveEmail(c.env.sql, c.env.blobs, m.msg, { domain: DOMAIN, now: c.clock.now })).queued).toBe(false);
    expect(m.said).toEqual([]);
    expect((await c.req("GET", "/v1/mail/forwarding-confirmations", { key: P.session })).json.items).toMatchObject([{ code: "123456789" }]);
    expect(await count("inbound_mail", P)).toBe(0);
  });

  it("a flood of forwarding codes is held to the company's daily mail quota, and a code already shown is not noted twice", async () => {
    const T = await c.tenant("gate-flood", { agreement: false }), quota = { messagesPerDay: 3, bytesPerDay: 1_000_000 };
    const code = (n: number, auth = "") => Buffer.from(`${auth}From: forwarding-noreply@google.com\r\nTo: x\r\nSubject: (#${900_000 + n}) Gmail Forwarding Confirmation - Receive Mail from a@gmail.com\r\n\r\nconfirm\r\n`);
    const send = async (raw: Buffer) => { const m = mail("gate-flood", raw, "forwarding-noreply@google.com"); await receiveEmail(c.env.sql, c.env.blobs, m.msg, { domain: DOMAIN, now: c.clock.now, quota }); return m.said; };
    const noted = async (t = T) => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ? AND kind = 'mail.forwarding_confirmation'", [t.id]))!.n;
    const last: string[] = [];
    for (let i = 1; i < 10; i++) last.push(...(await send(code(i))));
    expect(await noted()).toBe(3);
    expect(last).toHaveLength(6);
    expect(last[0]).toMatch(/daily quota/);
    // At once, too: the count is taken before it is checked.
    const U = await c.tenant("gate-flood-b", { agreement: false });
    await Promise.all(Array.from({ length: 12 }, (_, i) => receiveEmail(c.env.sql, c.env.blobs, mail("gate-flood-b", code(i), "forwarding-noreply@google.com").msg, { domain: DOMAIN, now: c.clock.now, quota })));
    expect(await noted(U)).toBeLessThanOrEqual(3);
    // A message a trusted server says Google did not send: no code of it is shown.
    const V = await c.tenant("gate-spoof", { agreement: false });
    await receiveEmail(c.env.sql, c.env.blobs, mail("gate-spoof", code(1, "ARC-Authentication-Results: i=1; mx.cloudflare.net; dkim=none; spf=fail; dmarc=fail\r\n"), "forwarding-noreply@google.com").msg, { domain: DOMAIN, now: c.clock.now, quota });
    expect(await noted(V)).toBe(0);
    // One code sent three times is noted once.
    for (let i = 0; i < 3; i++) await receiveEmail(c.env.sql, c.env.blobs, mail("gate-spoof", code(2), "forwarding-noreply@google.com").msg, { domain: DOMAIN, now: c.clock.now, quota });
    expect(await noted(V)).toBe(1);
  });
});

// ---- The services that would touch the invoice ---------------------------------------------------------------------------

describe("the third-party register's rows", () => {
  const full: TransferRow = { contracting_entity: "Example Ltd", entity_country: "IE", data_country: "US", dpf_checked: "2026-11-01: not listed", mechanism: "SCCs", links: ["https://example.com/dpa"], checked: "2026-11-01", read_by: "a person" };
  const all = (over: Record<string, TransferRow | undefined> = {}) => new Map<string, TransferRow | undefined>([...["cloudflare", "anthropic", "aws-bedrock", "resend", "twilio"].map((id) => [id, full] as const), ...Object.entries(over)]);
  const gate = (t: TestTenant, rows: ReadonlyMap<string, TransferRow | undefined>, now = new Date("2026-12-01T00:00:00Z")) => requireOwnInvoicesOpen(c.env.sql, t.id, now, rows);
  const alertTo = (t: TestTenant, channel: string) => c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_by, created_at) VALUES (?, ?, ?, 'x', 'u', '2026-11-01T00:00:00.000Z')", [t.id, `al_${channel}`, channel]);
  let T: TestTenant;
  beforeAll(async () => { T = await c.tenant("gate-services", { bare: true }); await recordTestAgreement(c.env.sql, T.id, c.clock.now); });
  afterEach(() => { useBedrockSetting(false); vi.restoreAllMocks(); });

  it("each missing part of a row that would touch the invoice refuses; the log names it, the company is not asked to fix it", async () => {
    await gate(T, all());
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const holes: [string, Partial<TransferRow>][] = [["the company", { contracting_entity: "not recorded" }], ["its country", { entity_country: "not recorded" }], ["where the data goes", { data_country: "not recorded" }],
      ["the legal basis of the transfer", { mechanism: "none recorded" }], ["the Data Privacy Framework check", { dpf_checked: "not checked" }], ["a link to its terms", { links: [] }], ["the day it was checked", { checked: "" }], ["who read it", { read_by: "" }]];
    for (const [what, hole] of holes) {
      expect(transferGaps({ ...full, ...hole }), what).toEqual([what]);
      for (const id of ["cloudflare", "anthropic"]) await expect(gate(T, all({ [id]: { ...full, ...hole } })), `${id}: ${what}`).rejects.toMatchObject({ status: 403, code: "transfer_record_missing", message: TRANSFER_MISSING });
    }
    await expect(gate(T, all({ cloudflare: undefined }))).rejects.toMatchObject({ code: "transfer_record_missing" });
    expect(log.mock.calls.flat().join()).toMatch(/transfer_record_missing.*the legal basis of the transfer/);
  });

  it("a row that contradicts itself is not complete: not on the framework's list, and that framework as its only basis", async () => {
    const no = { ...full, dpf_checked: "2026-11-01: not listed" }, basis = ["the legal basis of the transfer"];
    for (const mechanism of ["EU-US Data Privacy Framework", "Data Privacy Framework (its DPA, section 6.4)", "the EU-U.S. DPF", "adequacy decision for the Data Privacy Framework"]) {
      expect(transferGaps({ ...no, mechanism }), mechanism).toEqual(basis);
      await expect(gate(T, all({ anthropic: { ...no, mechanism } })), mechanism).rejects.toMatchObject({ code: "transfer_record_missing" });
      // On the list, or with another basis beside it, the same words hold.
      expect(transferGaps({ ...no, mechanism, dpf_checked: "2026-11-01: listed" }), mechanism).toEqual([]);
      for (const other of ["EU standard contractual clauses (2021/914)", "SCCs", "binding corporate rules"]) expect(transferGaps({ ...no, mechanism: `${mechanism}; ${other}` }), other).toEqual([]);
    }
  });

  it("asks only for the services this company's invoice reaches", async () => {
    const S = await c.tenant("gate-few", { bare: true });
    expect(await servicesTouching(c.env.sql, S.id)).toEqual(["cloudflare", "anthropic"]);
    await gate(S, all({ resend: undefined, twilio: undefined, "aws-bedrock": undefined }));
    await alertTo(S, "email");
    await expect(gate(S, all({ resend: undefined }))).rejects.toMatchObject({ code: "transfer_record_missing" });
    await alertTo(S, "whatsapp");
    await expect(gate(S, all({ twilio: undefined }))).rejects.toMatchObject({ code: "transfer_record_missing" });
    useBedrockSetting(true);
    // Its own agreement comes first; with that on record, the transfer record is what is missing.
    await expect(gate(S, all({ "aws-bedrock": undefined }))).rejects.toMatchObject({ code: "subprocessor_agreement_missing" });
    await c.env.sql.run("INSERT INTO subprocessor_agreements (provider, counterparty, document, agreed_on, read_by, recorded_by, recorded_at) VALUES ('aws-bedrock', 'Test Provider', 'Test document', '2026-01-01', 'Test Reader', 'platform:test', '2026-01-01T00:00:00.000Z')");
    await expect(gate(S, all({ "aws-bedrock": undefined }))).rejects.toMatchObject({ code: "transfer_record_missing" });
    // Claude turned off by the company: neither of its two routes is asked.
    await c.env.sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, 'off', 'u', '2026-11-01T00:00:00.000Z')", [S.id]);
    await gate(S, all({ anthropic: undefined, "aws-bedrock": undefined }));
  });

  it("an old check only warns", async () => {
    const said: string[] = [];
    for (const k of ["log", "warn", "error", "info"] as const) vi.spyOn(console, k).mockImplementation((x: unknown) => { said.push(String(x)); });
    await gate(T, all(), new Date("2027-11-01T00:00:00Z"));
    expect(said.join()).not.toContain("transfer_check_old");
    await gate(T, all(), new Date("2027-11-03T00:00:00Z"));
    expect(said.join()).toContain("transfer_check_old");
  });

  it("the four rows of the deployed register are complete, and say what could not be verified", () => {
    const reg = JSON.parse(readFileSync("docs/compliance/third-parties.json", "utf8")) as { providers: { id: string; transfer?: TransferRow }[] };
    for (const id of ["anthropic", "cloudflare", "resend", "twilio"]) {
      const row = reg.providers.find((p) => p.id === id)!.transfer!;
      expect(transferGaps(row), id).toEqual([]);
      expect(row.not_verified!.length, id).toBeGreaterThan(0);
      expect(JSON.stringify(row), id).not.toMatch(/compliant|approved/i);
    }
  });
});

describe("no way around the check", () => {
  /** The source with its comments blanked: words in a comment are no check. */
  const code = (src: string) => src.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, "").replace(/(^|[\s;{(,])\/\/[^\n]*/g, "$1");
  /** A document handed to the engine, called or only named (a word key such as 'x.upload' is not one). */
  const HANDS_OVER = /\.(?:upload|fileSandbox)\b(?!['"])|\[\s*["'](?:upload|fileSandbox)["']\s*\]/g;
  /**
   * Each hand-over of a document to the engine in `src` that has no reservation of its own: between the hand-over before
   * it (or the start of its function or route) and itself there must be an `await reserveIntake(`. One counted as practice
   * ("generated", which the agreement check does not ask) covers only a document handed over as practice.
   */
  const ungated = (src: string): string[] => {
    const text = code(src), calls = [...text.matchAll(HANDS_OVER)], out: string[] = [];
    calls.forEach((m, i) => {
      const from = i ? calls[i - 1]!.index + calls[i - 1]![0].length : 0, before = text.slice(from, m.index);
      const own = before.slice(Math.max(before.lastIndexOf("\n}"), before.lastIndexOf("{ method:"), 0));
      const at = own.lastIndexOf("await reserveIntake("), line = text.slice(m.index).split("\n", 1)[0]!;
      const practice = /^await reserveIntake\([^\n]*"generated"/.test(own.slice(at));
      if (at < 0 || (practice && !/^\.fileSandbox\([^\n]*, true\);/.test(line))) out.push(line.slice(0, 80));
    });
    return out;
  };

  it("every hand-over of a document to the engine in the cloud, call by call, reserves its own place first (the public trial is not asked: docs/pilot/agreement-gate.md)", () => {
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith(".ts") ? [join(d, e.name)] : []));
    // The two hosts pass the call on to the engine; they decide nothing.
    const hosts = [join("cloud", "src", "engine", "hostWorker.ts"), join("cloud", "src", "engine", "node.ts")];
    const callers = files("cloud/src").filter((f) => !f.startsWith(join("cloud", "src", "try")) && !hosts.includes(f)).filter((f) => code(readFileSync(f, "utf8")).match(HANDS_OVER));
    expect(callers.flatMap((f) => ungated(readFileSync(f, "utf8")).map((l) => `${f}: ${l}`))).toEqual([]);
    expect(callers.length).toBeGreaterThan(4);
    for (const h of hosts) expect(code(readFileSync(h, "utf8")).match(HANDS_OVER), h).toHaveLength(2);
  });

  it("that check sees a second call beside a checked one, one in the next function or route, one that only a comment covers, and an own document counted as practice", () => {
    const good = 'const a = async () => {\n  const give = await reserveIntake(sql, t, "upload", now);\n  await e.upload(doc);\n';
    expect(ungated(`${good}}`)).toEqual([]);
    expect(ungated(`${good}  await e.upload(other);\n}`)).toEqual([".upload(other);"]);
    expect(ungated('async function a() {\n  await reserveIntake(sql, t, "upload", now);\n}\nasync function b() {\n  await e.fileSandbox(inv);\n}')).toEqual([".fileSandbox(inv);"]);
    expect(ungated('{ method: "POST", run: async () => { await reserveIntake(sql, t, "upload", now); } },\n{ method: "POST", run: async () => { await e.upload(doc);\n} }')).toEqual([".upload(doc);"]);
    expect(ungated("async function a() {\n  // await reserveIntake(sql)\n  await e.upload(doc);\n}")).toEqual([".upload(doc);"]);
    expect(ungated("const up = e.upload;\nup(doc);")).toEqual([".upload;"]);
    expect(ungated('await e["upload"](doc);')).toEqual(['["upload"](doc);']);
    const practice = (call: string) => `async function a() {\n  give = await reserveIntake(sql, t, "generated", now);\n  await e.${call};\n}`;
    expect(ungated(practice("fileSandbox(inv, box, undefined, true)"))).toEqual([]);
    expect(ungated(practice("fileSandbox(inv)"))).toEqual([".fileSandbox(inv);"]);
    expect(ungated(practice("upload(doc)"))).toEqual([".upload(doc);"]);
  });

  it("an ask is written in one place, and the check stands before the write; every other caller goes through it", () => {
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith(".ts") ? [join(d, e.name)] : []));
    const writers = files("cloud/src").filter((f) => /insert\("headless_asks"|INTO headless_asks/i.test(readFileSync(f, "utf8")));
    expect(writers).toEqual([join("cloud", "src", "headless", "asks.ts")]);
    const src = readFileSync(writers[0]!, "utf8"), fn = src.slice(src.indexOf("export async function createAsk("), src.indexOf("export async function listAsks("));
    expect(src.split('insert("headless_asks"')).toHaveLength(2);
    expect(fn.indexOf("if (bringsOwnInvoice(a.kind, terms)) await requireOwnInvoicesOpen(")).toBeGreaterThan(0);
    expect(fn.indexOf("await requireOwnInvoicesOpen(")).toBeLessThan(fn.indexOf('insert("headless_asks"'));
    // Closed by default: a payment's terms that do not name an invoice already here count as the company's own.
    expect(bringsOwnInvoice("payment", {})).toBe(true);
    expect([bringsOwnInvoice("payment", { extracted: {} }), bringsOwnInvoice("payment", { acp: {} }), bringsOwnInvoice("supplier", {}), bringsOwnInvoice("payment", { invoice_id: "AP-0001" }), bringsOwnInvoice("rule", {})]).toEqual([true, true, true, false, false]);
    const doc = readFileSync("docs/pilot/agreement-gate.md", "utf8");
    for (const way of ["`POST /v1/headless/asks` with `extracted`", "`propose_payment` with `extracted` on `/mcp/headless`", "`add_supplier` on `/mcp/headless`", "`POST /v1/headless/acp/checkout-sessions`"]) expect(doc).toContain(way);
  });

  it("the public page and the inventory name what the check does not cover", () => {
    for (const s of [subprocessorsPage(), readFileSync("docs/privacy/data-inventory.md", "utf8"), readFileSync("docs/pilot/agreement-gate.md", "utf8")].map((x) => x.replace(/\s+/g, " "))) {
      expect(s).toMatch(/pilot in 5 minutes/);
      expect(s).toMatch(/24 hours/);
      expect(s).toMatch(/7 days/);
    }
    for (const f of ["docs/pilot/agreement-gate.md", "cloud/src/pilotAgreement.ts"]) expect(readFileSync(f, "utf8"), f).not.toMatch(/their\s+own\s+terms/);
  });

  it("the register names no documents bucket while the Worker binds none", () => {
    expect(readFileSync("cloud/wrangler.jsonc", "utf8")).not.toMatch(/"r2_buckets"/);
    const cf = (JSON.parse(readFileSync("docs/compliance/third-parties.json", "utf8")) as { providers: { id: string; location: string }[] }).providers.find((p) => p.id === "cloudflare")!;
    expect(cf.location).toMatch(/no R2 bucket/);
    for (const f of ["docs/compliance/third-parties.json", "docs/compliance/transfers.md", "docs/compliance/third-parties.md", "docs/compliance/gdpr.md", "docs/compliance/dora.md", "docs/compliance/dora-register-of-information.md", "docs/compliance/vendor-questionnaire.md", "docs/compliance/dpia-purser-cloud.md", "docs/compliance/templates/dpa.md", "docs/compliance/templates/ict-contract-clauses.md", "docs/privacy/data-inventory.md", "src/redesign/trust.ts"]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/the R2 bucket created in|its R2 bucket in the EU|R2 bucket in the EU jurisdiction;|documents in R2 in the EU|\(Cloudflare D1 and R2\)|\(D1 and R2,|R2, EU jurisdiction/);
    }
  });

  it("the pilot page's first steps do not ask for a file the check refuses", async () => {
    const T = await c.tenant("gate-steps", { pilot: true, agreement: false });
    expect((await c.req("GET", "/v1/pilot/program", { key: T.session })).json.steps).toMatchObject({ own_open: false });
    await recordTestAgreement(c.env.sql, T.id, c.clock.now);
    expect((await c.req("GET", "/v1/pilot/program", { key: T.session })).json.steps).toMatchObject({ own_open: true });
    expect(PILOT_JS).toContain("S.own_open===false");
    for (const lang of ["en", "nl"] as const) for (const k of ["v1_wait", "v2_wait"] as const) expect(PILOT_WORDS[lang][k]).toBeTruthy();
  });

  it("beside the company's mail address: that it takes no invoices yet and why, in English and Dutch; the plain line once it does", async () => {
    c.env.mailDomain = DOMAIN;
    try {
      const T = await c.tenant("gate-address", { agreement: false });
      const me = async () => (await c.req("GET", "/v1/me", { key: T.session })).json as { inbox: string; own_invoices: string };
      const inboxRow = async () => ((await c.req("GET", "/v1/connections/mine", { key: T.session })).json.items as { id: string; status: string }[]).find((x) => x.id === "inbox")!.status;
      const closed = await me();
      expect(closed).toMatchObject({ inbox: `gate-address@${DOMAIN}`, own_invoices: "agreement_missing" });
      expect(await inboxRow()).toBe("not_connected");
      // The page's own functions over what /v1/me said, on a stand-in for its elements (text only).
      const page = (nl: boolean, ME: unknown) => {
        const flat = (k: unknown): string => (k == null || k === false ? "" : Array.isArray(k) ? k.map(flat).join("") : String(k));
        const el = (_t: string, cls: string, kids?: unknown) => { const parts = [flat(kids)]; return { style: {}, setAttribute: () => undefined, append: (...k: unknown[]) => { parts.push(flat(k)); }, toString: () => `[${cls}]${parts.join("")}` }; };
        const env: Record<string, unknown> = { NL: nl, ME, L: {}, el, ic: () => "", note: (w: string, tone: string) => `[${tone}]${w}`, t: (k: string) => (MESSAGES[nl ? "nl" : "en"] as Record<string, string>)[k], dday: String, vxw: (w: Record<string, Record<string, string>>, k: string) => w[nl ? "nl" : "en"]![k] };
        return new Function(...Object.keys(env), `${AGREEMENT_JS}\n${PILOT_JS}\nreturn { agMail, ppWindow };`)(...Object.values(env)) as { agMail: (m: unknown) => { toString(): string }; ppWindow: (w: unknown) => { toString(): string } };
      };
      const W = { started_at: "2026-12-01T00:00:00Z", ends_at: "2026-12-31T00:00:00Z", days_left: 20, used: 0, invoice_limit: 100, ended: null };
      for (const [nl, says, never] of [[false, /takes no invoices yet: mail to it goes back to the sender\. Purser first records your signed agreement/, "Suppliers mail invoices to"], [true, /neemt nog geen facturen aan: mail gaat terug naar de afzender\. Purser legt eerst je getekende overeenkomst vast/, "Leveranciers mailen facturen naar"]] as const) {
        for (const shown of [String(page(nl, closed).agMail(closed)), String(page(nl, closed).ppWindow(W))]) {
          expect(shown).toContain(closed.inbox);
          expect(shown).toMatch(says);
          expect(shown).not.toContain(never);
        }
        const transfer = { ...closed, own_invoices: "transfer_record_missing" };
        expect(String(page(nl, transfer).agMail(transfer))).not.toMatch(/signed agreement|getekende overeenkomst/);
      }
      await recordTestAgreement(c.env.sql, T.id, c.clock.now);
      const open = await me();
      expect(open.own_invoices).toBe("open");
      expect(await inboxRow()).toBe("connected");
      for (const [nl, says] of [[false, "Suppliers mail invoices to"], [true, "Leveranciers mailen facturen naar"]] as const) for (const shown of [String(page(nl, open).agMail(open)), String(page(nl, open).ppWindow(W))]) {
        expect(shown).toContain(says);
        expect(shown).not.toContain("[warn]");
      }
      // The first run, the invoices page, the start card and Settings ask the same function; no page writes the line by itself.
      const html = consolePage("n", { origin: ORIGIN, rpId: "app.example", mailDomain: DOMAIN, engine: true });
      expect(html.split("t('cs.mail_to')")).toHaveLength(2);
      for (const used of ["const inbox=m.inbox?agMail(m)", "agClosed(mine)?note(agGate(mine,'g_page'),agTick(mine)?'info':'warn')", "agClosed(mine)&&!(files&&agTick(mine))?agw('g_after')", "agClosed(m)?agGate(m,'g_page'):m.inbox?t('cs.start.invoices_sub')", "agClosed(m)?agGate(m,'g_mail'):t('cs.inbox.forward')"]) expect(html, used).toContain(used);
      expect(Object.keys(AGREEMENT_WORDS.nl)).toEqual(Object.keys(AGREEMENT_WORDS.en));
      // The platform's form asks for the language of the text and sends no hash.
      const form = new Function("NL", `${AGREEMENT_JS}\nreturn agreementBody;`)(false) as (f: Record<string, unknown>) => { error?: string; field?: string; body?: unknown };
      const { leak_contact: k, ...rest } = signed, typedIn = { ...rest, leak_name: k.name, leak_email: k.email, leak_phone: k.phone };
      expect(form({ ...typedIn, leak_phone: " " })).toMatchObject({ field: "leak_phone" });
      expect(form({ ...typedIn, language: "" })).toMatchObject({ field: "language", error: "Fill in: Language of the text." });
      expect(form({ ...typedIn, sha256: "a".repeat(64) })).toEqual({ body: signed });
    } finally { delete c.env.mailDomain; }
  }, 60_000);

  it("says it in Dutch too", () => {
    for (const s of [AGREEMENT_MISSING, TRANSFER_MISSING]) expect(NL_EXACT[s]).toMatch(/oefenfacturen/);
  });
});
