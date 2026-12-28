// The pilot sandbox (10 Dec 2026; cloud/src/pilot.ts, docs/pilot/sandbox.md), part 1: a sandbox company set at its
// creation, test IBANs only, never a live account or key, the monthly invoice quota, and an ordinary company unchanged,
// also on a production deployment (no samples).
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ibanValid } from "../src/ap/reading.js";
import { isTestIban, TEST_IBANS } from "../src/config/testIbans.js";
import { companyMode, intakeUsage, PILOT_DEFAULTS, reserveIntake, SANDBOX_LIVE_ROUTES } from "../cloud/src/pilot.js";
import { ROUTES } from "../cloud/src/app.js";
import { ADMIN_ROUTE_SCOPES } from "../cloud/src/adminKeys.js";
import { pdfOf } from "./fakes/pdf.js";
import { generateBatch } from "../src/sandbox/generator.js";
import { sandboxEml, sandboxPdf } from "../src/engine/sandboxDocs.js";
import { fileMail } from "../cloud/src/edge/inbox.js";
import { ADMIN_TOKEN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
/** An invoice from a supplier on file in the parser's English layout, to a given IBAN. */
const invoiceText = (no: string, iban: string) => [
  "Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", `INVOICE ${no}`, "Invoice date: 9 November 2026", "Due date: 8 January 2027",
  "Subtotal EUR 1,000.00", "VAT 19% EUR 190.00", "Total due EUR 1,190.00", `IBAN: ${iban.replace(/(.{4})/g, "$1 ").trim()}`, "BIC: COBADEFFXXX", `Payment reference: ${no}`,
].join("\n");

describe("the test IBANs", () => {
  it("are published example IBANs that pass mod 97, include the /try demo's, and nothing else is one", () => {
    for (const t of TEST_IBANS) expect(ibanValid(t.iban), t.iban).toBe(true);
    expect(new Set(TEST_IBANS.map((t) => t.iban)).size).toBe(TEST_IBANS.length);
    for (const demo of ["DE89370400440532013000", "DE02120300000000202051", "NL91ABNA0417164300", "DE44500105175407324931", "GB33BUKB20201555555555"]) expect(isTestIban(demo)).toBe(true);
    expect(isTestIban("de89 3704 0044 0532 0130 00")).toBe(true);
    // A valid IBAN that is not on the list (a real-shaped account number) is not a test IBAN.
    expect(ibanValid("NL02ABNA0123456789")).toBe(true);
    expect(isTestIban("NL02ABNA0123456789")).toBe(false);
  });
});

describe("a sandbox company", () => {
  let c: TestCloud;
  let S: TestTenant;
  let O: TestTenant;
  beforeAll(async () => {
    c = testCloud({ engine: true });
    S = await c.tenant("sandbox-co", { pilot: true });
    O = await c.tenant("ordinary-co");
  }, 120_000);
  afterAll(() => c.close());

  it("is set when the platform makes it, and says so on /v1/me and /v1/sandbox; an ordinary company says nothing new", async () => {
    expect(await companyMode(c.env.sql, S.id)).toMatchObject({ sandbox: true, pilot: true, invoice_quota: 100, caps: { invoice_max_cents: 500_000, day_cents: 2_000_000, month_cents: 10_000_000, budget_cents: 25_000_000 } });
    expect((await c.req("GET", "/v1/me", { key: S.key })).json.sandbox).toEqual({ on: true, pilot: true, max_cents: 500_000 });
    const sb = await c.req("GET", "/v1/sandbox", { key: S.key });
    expect(sb.json).toMatchObject({ sandbox: true, pilot: true, test_money: true, defaults: PILOT_DEFAULTS, money: { balance_cents: 25_000_000, total_cents: 0 }, invoices: { used: 0, quota: 100 } });
    expect((sb.json.test_ibans as { iban: string }[]).length).toBe(TEST_IBANS.length);
    expect(await companyMode(c.env.sql, O.id)).toBeNull();
    expect((await c.req("GET", "/v1/me", { key: O.key })).json.sandbox).toBeNull();
    expect((await c.req("GET", "/v1/sandbox", { key: O.key })).json).toEqual({ sandbox: false, pilot: false });
  });

  it("refuses every route that would bind a live account, a live key or a runner's own payments, before it runs; an ordinary company is answered as before", async () => {
    for (const r of SANDBOX_LIVE_ROUTES) expect(ROUTES.some((x) => `${x.method} ${x.path}` === r), r).toBe(true);
    for (const [method, path] of [["POST", "/v1/connect/airwallex/start"], ["POST", "/v1/connect/moneybird/finish"], ["GET", "/v1/connect/airwallex/token"], ["POST", "/v1/airwallex/account"], ["POST", "/v1/airwallex/onboarding-link"], ["POST", "/v1/sync"]] as const) {
      const r = await c.req(method, path, { key: method === "GET" || path === "/v1/sync" ? S.key : S.session, ...(method === "POST" ? { body: {} } : {}) });
      expect(r.status, `${method} ${path}`).toBe(403);
      expect(r.json.code).toBe("sandbox_live_refused");
      // The ordinary company reaches the route itself (this test cloud has no OAuth or platform configured: 404 there).
      const o = await c.req(method, path, { key: method === "GET" || path === "/v1/sync" ? O.key : O.session, ...(method === "POST" ? { body: {} } : {}) });
      expect(o.json.code, `${method} ${path} (ordinary)`).not.toBe("sandbox_live_refused");
    }
  });

  it("is set only when the company is made: an existing ordinary company is never turned into a sandbox (409)", async () => {
    for (const body of [{ sandbox: true }, { sandbox: true, pilot: true, invoice_quota: 50 }, { invoice_quota: 50 }]) {
      const r = await c.req("POST", `/v1/admin/tenants/${O.id}/pilot`, { key: ADMIN_TOKEN, body });
      expect(r.status, JSON.stringify(body)).toBe(409);
      expect(r.json.code).toBe("not_sandbox");
    }
    expect(await companyMode(c.env.sql, O.id)).toBeNull();
    // A sandbox company's quota and caps still change, with or without saying sandbox.
    const q = await c.req("POST", `/v1/admin/tenants/${S.id}/pilot`, { key: ADMIN_TOKEN, body: { invoice_quota: 120, reason: "a busier month" } });
    expect(q.status).toBe(200);
    expect(q.json.mode).toMatchObject({ sandbox: true, invoice_quota: 120 });
    await c.req("POST", `/v1/admin/tenants/${S.id}/pilot`, { key: ADMIN_TOKEN, body: { invoice_quota: 100 } });
  });

  it("can never be taken out of the sandbox, and only the platform changes its settings", async () => {
    const out = await c.req("POST", `/v1/admin/tenants/${S.id}/pilot`, { key: ADMIN_TOKEN, body: { sandbox: false } });
    expect(out.status).toBe(400);
    const up = await c.req("POST", `/v1/admin/tenants/${S.id}/pilot`, { key: ADMIN_TOKEN, body: { sandbox: true, invoice_quota: 150, day_eur: 30_000, reason: "a busier month" } });
    expect(up.status).toBe(200);
    expect(up.json.mode).toMatchObject({ sandbox: true, pilot: true, invoice_quota: 150, caps: { day_cents: 3_000_000, invoice_max_cents: 500_000 } });
    expect((await c.req("POST", `/v1/admin/tenants/${S.id}/pilot`, { key: S.key, body: { sandbox: true, invoice_quota: 100_000 } })).status).toBe(401);
    expect(ADMIN_ROUTE_SCOPES["POST /v1/admin/tenants/{id}/pilot"]).toBe("tenants");
    await c.req("POST", `/v1/admin/tenants/${S.id}/pilot`, { key: ADMIN_TOKEN, body: { sandbox: true, invoice_quota: 100, day_eur: 20_000 } });
  });

  it("blocks an uploaded invoice whose IBAN is not a test IBAN and never adds it as a supplier; a test IBAN is read as ever; an ordinary company is unchanged", async () => {
    const real = await c.req("POST", "/v1/engine/documents", { key: S.session, body: { filename: "real.pdf", base64: b64(await pdfOf(invoiceText("BTX-2026-901", "NL02ABNA0123456789"))) } });
    expect(real.status).toBe(200);
    const inv = (real.json.invoice as { id: string; status: string; payable: boolean; findings: { code: string; level: string }[] });
    expect(inv.status).toBe("blocked");
    expect(inv.payable).toBe(false);
    expect(inv.findings).toContainEqual(expect.objectContaining({ code: "sandbox_real_iban", level: "block" }));
    const pay = await c.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: S.session, body: {} });
    expect(pay.status).toBe(409);
    // 18 Dec 2026: the company sees what Purser would do with its own invoice if it were live, and it stays blocked:
    // the verdict is words, the pay route still refuses, and no proposal exists.
    const would = (inv as unknown as { would?: { route: string; code: string | null } }).would;
    expect(would && ["pay_alone", "ask_cfo", "hold", "wait", "block"]).toContain(would!.route);
    expect(would!.code).not.toBe("sandbox_real_iban");
    const listed = ((await c.req("GET", "/v1/engine/invoices", { key: S.session })).json.items as { id: string; status: string; would?: unknown; proposal: unknown }[]).find((x) => x.id === inv.id)!;
    expect(listed).toMatchObject({ status: "blocked", proposal: null });
    expect(listed.would).toEqual(would);
    const ok = await c.req("POST", "/v1/engine/documents", { key: S.session, body: { filename: "ok.pdf", base64: b64(await pdfOf(invoiceText("BTX-2026-902", "DE89370400440532013000"))) } });
    expect((ok.json.invoice as { findings: { code: string }[] }).findings.map((f) => f.code)).not.toContain("sandbox_real_iban");
    // A test-IBAN invoice is the real flow, so it carries no verdict.
    expect((ok.json.invoice as { would?: unknown }).would).toBeUndefined();
    // The same real IBAN in an ordinary company: no sandbox finding (its own checks decide, as before).
    const o = await c.req("POST", "/v1/engine/documents", { key: O.session, body: { filename: "real.pdf", base64: b64(await pdfOf(invoiceText("BTX-2026-901", "NL02ABNA0123456789"))) } });
    expect((o.json.invoice as { findings: { code: string }[] }).findings.map((f) => f.code)).not.toContain("sandbox_real_iban");
    // 18 Dec 2026: an accounting package's UBL export goes in through the same upload, and is read as structured data.
    const ubl = await c.req("POST", "/v1/engine/documents", { key: S.session, body: { filename: "export.xml", mime: "application/xml", base64: readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml").toString("base64") } });
    expect(ubl.status, JSON.stringify(ubl.json)).toBe(200);
    expect(ubl.json).toMatchObject({ kind: "invoice", invoice: { invoice_no: "BTX-2026-PE-001" } });
    // Red team, 18 Dec 2026: an XML bomb (billion laughs) and an external entity (XXE) are refused unread, nothing filed.
    const bomb = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;"><!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">]><Invoice>&lol3;</Invoice>`;
    const xxe = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>&e;</ID></Invoice>`;
    for (const [name, xml] of [["bomb.xml", bomb], ["xxe.xml", xxe]] as const) {
      const r = await c.req("POST", "/v1/engine/documents", { key: S.session, body: { filename: name, mime: "application/xml", base64: Buffer.from(xml).toString("base64") } });
      expect(r.status, `${name}: ${JSON.stringify(r.json)}`).toBe(400);
      expect(JSON.stringify(r.json)).not.toContain("root:");
    }
    // A new supplier with a real account is never added in a sandbox.
    const add = await c.env.engine!(S.id).addSupplier(inv.id, { by: "Owner", how: "Called the supplier's finance desk on the number in our contract file", address: { street: "Weg 1", city: "Utrecht", postcode: "3511 AA" } });
    expect(add.ok).toBe(false);
    expect((add as { reason: string }).reason).toMatch(/test IBANs only/);
  }, 120_000);

  it("counts every invoice of its own against the monthly quota, gives a duplicate back, and refuses the 101st", async () => {
    const before = await intakeUsage(c.env.sql, S.id, c.clock.now);
    // Same file again: duplicate_document, and its count is given back.
    const dup = await c.req("POST", "/v1/engine/documents", { key: S.session, body: { filename: "again.pdf", base64: b64(await pdfOf(invoiceText("BTX-2026-902", "DE89370400440532013000"))) } });
    expect(dup.json.kind).toBe("duplicate_document");
    expect((await intakeUsage(c.env.sql, S.id, c.clock.now)).used).toBe(before.used);
    expect(before.by_channel.upload).toBe(3); // two PDFs and, since 18 Dec 2026, one UBL export
    // The rest of the month's 100, taken in by other ways (typed in, AI) as their routes do. Since 21 Dec 2026 the practice
    // invoices Purser generates are counted apart and use up none of it.
    for (let i = 0; i < 40; i++) await reserveIntake(c.env.sql, S.id, "generated", c.clock.now);
    for (let i = before.used; i < 100; i++) await reserveIntake(c.env.sql, S.id, (["manual", "ai"] as const)[i % 2]!, c.clock.now);
    const full = await c.req("GET", "/v1/usage", { key: S.key });
    expect(full.json).toMatchObject({ used: 100, quota: 100, remaining: 0, percent: 100, milestones_reached: [25, 50, 75, 100] });
    // The pilot's own limit is the same 100, so it is what a pilot company hears first; with a wider one (an extension), the quota.
    const over = await c.req("POST", "/v1/engine/documents", { key: S.session, body: { filename: "101.pdf", base64: b64(await pdfOf(invoiceText("BTX-2026-903", "DE89370400440532013000"))) } });
    expect(over).toMatchObject({ status: 403, json: { code: "pilot_ended" } });
    await c.env.sql.run("UPDATE pilot_window SET invoice_limit = 1000 WHERE tenant_id = ?", [S.id]);
    const refused = await c.req("POST", "/v1/engine/documents", { key: S.session, body: { filename: "101.pdf", base64: b64(await pdfOf(invoiceText("BTX-2026-903", "DE89370400440532013000"))) } });
    expect(refused.status).toBe(429);
    expect(refused.json.code).toBe("invoice_quota");
    expect((await intakeUsage(c.env.sql, S.id, c.clock.now)).used).toBe(100);
    expect((await c.env.engine!(S.id).invoices()).some((i) => i.invoice_no === "BTX-2026-903")).toBe(false);
    // Next month starts again.
    expect((await intakeUsage(c.env.sql, S.id, new Date("2026-12-01T00:00:00Z"))).used).toBe(0);
    // An ordinary company has no quota and is not counted.
    expect(await intakeUsage(c.env.sql, O.id, c.clock.now)).toMatchObject({ used: 0, quota: null, milestones_reached: [] });
  }, 120_000);
});

describe("mail and the quota", () => {
  it("a mailed invoice counts once; the same PDF mailed again is a duplicate and is given back", async () => {
    const c = testCloud({ engine: true });
    try {
      const P = await c.tenant("mail-pilot", { pilot: true });
      const [inv] = generateBatch({ seed: "mail", pack: "mixed", n: 1, today: "2026-11-08" });
      const pdf = await sandboxPdf(inv!, "Pilot Co");
      // 24 Dec 2026: only mail shown to be the company's own counts (test/mail-new-senders.test.ts); here a member forwards it.
      const from = inv!.email!.from;
      await c.env.sql.run("UPDATE users SET email = ? WHERE tenant_id = ?", [from, P.id]);
      const mail = async (id: string, to: string) => {
        const bytes = Buffer.concat([Buffer.from(`Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=${from.split("@")[1]}\r\n`), sandboxEml(inv!, pdf, to, "a.pdf")]);
        await c.env.blobs.put(`t/${P.id}/mail/${id}.eml`, bytes);
        await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, ?, ?, ?, ?, ?, 'queued')", [P.id, id, `t/${P.id}/mail/${id}.eml`, id, bytes.length, c.clock.now.toISOString()]);
        return fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine! }, { tenant_id: P.id, mail_id: id }, 1);
      };
      expect((await mail("m_first", "ap@one.example")).outcome).toBe("filed");
      expect((await intakeUsage(c.env.sql, P.id, new Date())).by_channel.mail).toBe(1);
      expect((await mail("m_again", "ap@two.example")).outcome).toBe("filed");
      expect((await intakeUsage(c.env.sql, P.id, new Date())).by_channel.mail).toBe(1);
    } finally { c.close(); }
  }, 60_000);

  // Red team, 18 Dec 2026: one e-mail with several invoice PDFs counted once, so a pilot's 100 became 2,000 by mail.
  it("attack: one e-mail with three invoice PDFs counts three against the pilot", async () => {
    const { MAIL_ATTACHMENTS_FILED } = await import("../cloud/src/edge/inbox.js");
    const { MAX_EMAIL_ATTACHMENTS } = await import("../src/ap/inbox.js");
    expect(MAIL_ATTACHMENTS_FILED).toBe(MAX_EMAIL_ATTACHMENTS);
    const c = testCloud({ engine: true });
    try {
      const P = await c.tenant("mail-many", { pilot: true });
      const invs = generateBatch({ seed: "many", pack: "mixed", n: 3, today: "2026-11-08" });
      const parts: string[] = [];
      for (const [i, inv] of invs.entries()) {
        const pdf = await sandboxPdf(inv, "Pilot Co");
        parts.push(`--b1\r\nContent-Type: application/pdf; name="inv${i}.pdf"\r\nContent-Disposition: attachment; filename="inv${i}.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${pdf.toString("base64").replace(/.{76}/g, "$&\r\n")}\r\n`);
      }
      // 24 Dec 2026: only mail shown to be the company's own counts (test/mail-new-senders.test.ts); here a member forwards it.
      await c.env.sql.run("UPDATE users SET email = 'ap@supplier.example' WHERE tenant_id = ?", [P.id]);
      const bytes = Buffer.from(`Authentication-Results: mx.cloudflare.net; dmarc=pass header.from=supplier.example\r\nFrom: Supplier <ap@supplier.example>\r\nTo: <mail-many@in.example>\r\nSubject: three invoices\r\nDate: Sun, 08 Nov 2026 10:00:00 +0000\r\nMessage-ID: <three@supplier.example>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="b1"\r\n\r\n--b1\r\nContent-Type: text/plain\r\n\r\nThree invoices attached.\r\n${parts.join("")}--b1--\r\n`);
      await c.env.blobs.put(`t/${P.id}/mail/m_three.eml`, bytes);
      await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, ?, ?, ?, ?, ?, 'queued')", [P.id, "m_three", `t/${P.id}/mail/m_three.eml`, "m_three", bytes.length, c.clock.now.toISOString()]);
      const r = await fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine! }, { tenant_id: P.id, mail_id: "m_three" }, 1);
      expect(r.outcome, r.note).toBe("filed");
      expect((await intakeUsage(c.env.sql, P.id, new Date())).by_channel.mail).toBe(3);
    } finally { c.close(); }
  }, 90_000);

  // 18 Dec 2026 (security review): junk mailed to a pilot's address must not use up its 100 own invoices.
  it("an e-mail whose sender failed the checks is filed and held, and not counted; nor is a sender's first one that passed", async () => {
    const c = testCloud({ engine: true });
    try {
      const P = await c.tenant("mail-spoof", { pilot: true });
      const mail = async (id: string, seed: string, auth: string) => {
        const [inv] = generateBatch({ seed, pack: "mixed", n: 1, today: "2026-11-08" });
        const eml = sandboxEml(inv!, await sandboxPdf(inv!, "Pilot Co"), "mail-spoof@in.example", "a.pdf");
        const bytes = Buffer.concat([Buffer.from(`Authentication-Results: mx.cloudflare.net; ${auth}\r\n`), eml]);
        await c.env.blobs.put(`t/${P.id}/mail/${id}.eml`, bytes);
        await c.env.sql.run("INSERT INTO inbound_mail (tenant_id, id, blob_key, sha256, size, received_at, status) VALUES (?, ?, ?, ?, ?, ?, 'queued')", [P.id, id, `t/${P.id}/mail/${id}.eml`, id, bytes.length, c.clock.now.toISOString()]);
        return fileMail({ sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine! }, { tenant_id: P.id, mail_id: id }, 1);
      };
      expect((await mail("m_spoof", "spoof-1", "spf=fail smtp.mailfrom=evil.example; dkim=none; dmarc=fail header.from=bergtex.example")).outcome).toBe("filed");
      expect((await intakeUsage(c.env.sql, P.id, new Date())).by_channel.mail).toBe(0);
      expect((await mail("m_real", "real-1", "spf=pass smtp.mailfrom=bergtex.example; dkim=pass header.d=bergtex.example; dmarc=pass header.from=bergtex.example")).outcome).toBe("filed");
      // 24 Dec 2026: a pass says whose mail it is, not that the company knows him (test/mail-new-senders.test.ts).
      expect((await intakeUsage(c.env.sql, P.id, new Date())).by_channel.mail).toBe(0);
    } finally { c.close(); }
  }, 60_000);
});

describe("on a production deployment (no samples)", () => {
  it("a sandbox company is let in, confined as anywhere; an ordinary company is answered as before; the demo stays out", async () => {
    const c = testCloud();
    try {
      const S = await c.tenant("prod-pilot", { pilot: true });
      const O = await c.tenant("prod-real");
      c.env.noSamples = true;
      expect((await c.req("GET", "/v1/sandbox", { key: S.key })).json).toMatchObject({ sandbox: true, pilot: true, test_money: true });
      expect((await c.req("POST", "/v1/sync", { key: S.key, body: {} })).json.code).toBe("sandbox_live_refused");
      const me = await c.req("GET", "/v1/me", { key: O.key });
      expect(me.status).toBe(200);
      expect(me.json.sandbox).toBeNull();
      expect((await c.req("POST", "/v1/sync", { key: O.key, body: {} })).json.code).not.toBe("sandbox_live_refused");
      expect((await c.req("GET", "/v1/me", { key: "purser-demo-read-only" })).status).toBe(404);
    } finally { c.close(); }
  }, 60_000);
});
