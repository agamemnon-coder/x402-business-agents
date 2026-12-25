// The monthly digest (22 Dec 2026, governance; cloud/src/monthlyDigest.ts). The refusals first: a key, a person who is
// not an owner and an owner without a fresh passkey cannot switch its e-mail; one owner switching it off is told to every
// owner; the portal copy cannot be switched off at all. Then: what was paid and who signed, what was held, the limits and
// suppliers that changed and the exports, from the company's own rows only; one digest per company and month; mailed
// only where an address is set and the mail is on. No network: the mail provider is a stand-in.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildDigest, runMonthlyDigests } from "../cloud/src/monthlyDigest.js";
import { addPerson, ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
let mails: { to: string; subject: string; text: string }[];
beforeEach(async () => {
  c = testCloud(); A = await c.tenant("digest-co"); B = await c.tenant("other-digest");
  mails = [];
  c.env.alerts = { email: { name: "stand-in", async send(m: { to: string; subject: string; text: string }) { mails.push(m); return { ok: true, status: 200, retryable: false, providerRef: `em_${mails.length}` }; } }, testMoney: true } as never;
});
afterEach(() => c.close());

/** An invoice in the read model as the engine's sync writes it (paid_at and proposal_id in its body), and, when it has
 * one, its payment.rationale audit row (the engine writes it beside the ledger, not in the invoice). */
async function invoice(t: TestTenant, id: string, status: string, at: string, r: Record<string, unknown> | null, vendor = "Bergtex Textil GmbH") {
  const pid = `P-${id}`;
  const body = JSON.stringify({ id, vendor, proposal_id: r ? pid : null, paid_at: status === "paid" ? at : null });
  await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-11-30', ?, ?, ?, ?, ?, ?, 1, ?, ?)",
    [t.id, id, vendor, `INV-${id}`, String(r?.currency ?? "EUR"), String(r?.amount ?? "100.00"), status, "a".repeat(64), at, at, body, "b".repeat(64)]);
  if (r) await auditRow(t, at, "system", "payment.rationale", pid, { proposal_id: pid, ...r });
}
let seq = 0;
const auditRow = (t: TestTenant, ts: string, actor: string, event: string, subject: string | null, payload: Record<string, unknown>) =>
  c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [t.id, ++seq, ts, actor, event, subject, JSON.stringify(payload), "0".repeat(64), "1".repeat(64)]);

describe("the refusals", () => {
  it("a key, a CFO and an owner without a fresh passkey cannot switch the e-mail; one owner switching it off tells every owner", async () => {
    const bea = await addPerson(c, "digest-co", A.session, "owner", "Bea Owner");
    const cfo = await addPerson(c, "digest-co", A.session, "cfo", "Cleo CFO");
    expect((await c.req("POST", "/v1/records/digest-mail", { key: A.key, body: { on: false } })).status).toBe(403);
    expect((await c.req("POST", "/v1/records/digest-mail", { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body: { on: false } })).status).toBe(403);
    const bare = await c.req("POST", "/v1/records/digest-mail", { key: A.session, body: { on: false } });
    expect([bare.status, bare.json.code]).toEqual([403, "step_up_required"]);
    expect((await c.req("GET", "/v1/records/digests", { key: A.session })).json.mail_on).toBe(true);
    const off = await c.req("POST", "/v1/records/digest-mail", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { on: false } });
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    expect(off.json).toMatchObject({ mail_on: false, owners_in_portal: 2, mailed: 0 });
    // Every owner reads it, Bea included, though she did not do it.
    const ev = (await c.req("GET", "/v1/security/events", { key: bea.session })).json.items as { kind: string; actor: string; detail: Record<string, string> }[];
    const said = ev.find((e) => e.kind === "digest.mail_off")!;
    expect(said.actor).toBe(A.owner);
    expect(said.detail.owners_told!.split(" ").sort()).toEqual([A.owner, bea.id].sort());
    // No route deletes a kept digest: the portal copy cannot be switched off.
    expect((await c.req("DELETE", "/v1/records/digests/2026-11", { key: A.session })).status).toBe(405);
  });
});

describe("a cloud that sends no e-mail", () => {
  it("says so, offers no switch (409), and counts nobody as mailed", async () => {
    c.env.alerts = undefined as never;
    const g = (await c.req("GET", "/v1/records/digests", { key: A.session })).json;
    expect([g.mail_ready, g.mail_on]).toEqual([false, false]);
    const sw = await c.req("POST", "/v1/records/digest-mail", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey), body: { on: false } });
    expect([sw.status, sw.json.code]).toEqual([409, "no_mail"]);
    await c.env.sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z' WHERE id = ?", [A.id]);
    await runMonthlyDigests({ sql: c.env.sql }, new Date("2026-12-02T03:00:00Z"));
    const row = await c.env.sql.first<{ mailed: number }>("SELECT mailed FROM monthly_digests WHERE tenant_id = ? AND month = '2026-11'", [A.id]);
    expect(row?.mailed).toBe(0);
    const ev = await c.env.sql.first<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'digest.monthly'", [A.id]);
    expect(JSON.parse(ev!.detail_json)).toMatchObject({ mailed: "no: this cloud sends no e-mail" });
    expect(mails).toEqual([]);
  });
});

describe("exports of data", () => {
  it("someone who may only read downloads the register: the month's report names it, never none", async () => {
    const before = (await buildDigest(c.env.sql, A.id, "2026-11")).reads!.length;
    expect((await c.req("GET", "/v1/transactions/export.csv", { key: A.key })).status).toBe(200);
    const [row] = await c.env.sql.all<{ kind: string; at: string }>("SELECT kind, at FROM security_log WHERE tenant_id = ? AND route = 'GET /v1/transactions/export.csv'", [A.id]);
    expect(row!.kind).toBe("data.export");
    // Logged as a read before 22 Dec 2026: it counts too. A page of the list is no export.
    for (const route of ["GET /v1/engine/export", "GET /v1/transactions"]) await c.env.sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES (?, 'data.access', ?, 'u_reader', 'unknown', ?, 200, '{}')", [row!.at, A.id, route]);
    const reads = (await buildDigest(c.env.sql, A.id, row!.at.slice(0, 7))).reads!;
    expect(reads.map((r) => r.route).slice(-2)).toEqual(["GET /v1/transactions/export.csv", "GET /v1/engine/export"]);
    expect(reads.length).toBe((row!.at.startsWith("2026-11") ? before : 0) + 2);
  });
});

describe("the digest", () => {
  it("says what was paid and who signed, what was held, limits and suppliers changed, exports: this company's only", async () => {
    await invoice(A, "AP-0001", "paid", "2026-11-05T10:00:00Z", { outcome: "executed", amount: "1850.00", currency: "EUR", payee: "Bergtex Textil GmbH", rule: { by_code: false }, approval: { by: "Clara Jansen", method: "passkey", at: "2026-11-05T09:58:00Z" } });
    await invoice(A, "AP-0002", "paid", "2026-11-09T10:00:00Z", { outcome: "executed", amount: "120.50", currency: "EUR", payee: "Paperclip BV", rule: { by_code: true, note: "within the limit" }, approval: { by: "Purser's code", method: "policy", at: "2026-11-09T09:58:00Z" } }, "Paperclip BV");
    await invoice(A, "AP-0003", "held", "2026-11-12T10:00:00Z", { outcome: "refused", amount: "990.00", currency: "EUR", payee: "Unknown Ltd", refused: "the bank account changed since the last payment" }, "Unknown Ltd");
    await invoice(A, "AP-0004", "paid", "2026-10-30T10:00:00Z", { outcome: "executed", amount: "5.00", currency: "EUR", payee: "October", approval: { by: "x", method: "passkey", at: "2026-10-30T09:00:00Z" } });
    await invoice(B, "AP-0001", "paid", "2026-11-05T10:00:00Z", { outcome: "executed", amount: "777.00", currency: "EUR", payee: "Not yours", approval: { by: "Someone else", method: "passkey", at: "2026-11-05T09:00:00Z" } });
    await auditRow(A, "2026-11-03T08:00:00Z", "human", "policy.changed", "ap.alone_eur", { key: "ap.alone_eur", label: "Pay alone up to (EUR)", from: "0", to: "250.00", proposal_id: "P-9" });
    await auditRow(A, "2026-11-04T08:00:00Z", "system", "payee.added", "Unknown Ltd", {});
    await auditRow(A, "2026-11-04T09:00:00Z", "system", "payee.name_checked", "Unknown Ltd", {});
    await c.env.sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES ('2026-11-20T12:00:00Z', 'data.export', ?, 'u_owner', 'unknown', 'GET /v1/export', 200, '{}')", [A.id]);
    const d = await buildDigest(c.env.sql, A.id, "2026-11");
    expect(d.paid.map((p) => [p.invoice, p.signed_by, p.how])).toEqual([["AP-0001", "Clara Jansen", "passkey"], ["AP-0002", "Purser's code", "code"]]);
    expect(d.paid_total).toEqual({ EUR: "1970.50" });
    expect(d.held).toEqual([expect.objectContaining({ invoice: "AP-0003", why: "the bank account changed since the last payment" })]);
    // No signature of P-9 on record: said so (null), never a blank that reads as nobody.
    expect(d.limits).toEqual([expect.objectContaining({ subject: "Pay alone up to (EUR)", value: "0 → 250.00", by: null })]);
    // Its passkey approval on record: the signer is named.
    await auditRow(A, "2026-11-03T07:59:00Z", "human", "proposal.approved", "P-9", { approver: "Clara Jansen", method: "passkey", terms_sha256: "b".repeat(64) });
    expect((await buildDigest(c.env.sql, A.id, "2026-11")).limits).toEqual([expect.objectContaining({ subject: "Pay alone up to (EUR)", by: "Clara Jansen" })]);
    expect(d.suppliers.map((s) => s.what)).toEqual(["payee.added"]);
    expect(d.reads).toEqual([expect.objectContaining({ what: "export", route: "GET /v1/export" })]);
    expect(JSON.stringify(d)).not.toContain("Not yours");
    await expect(buildDigest(c.env.sql, A.id, "2026-13")).rejects.toThrow(/YYYY-MM/);
  });

  it("is kept once per company and month, mailed to owners with an address while the mail is on, kept unmailed when off", async () => {
    await c.env.sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z' WHERE id IN (?, ?)", [A.id, B.id]);
    await c.env.sql.run("UPDATE users SET email = 'owner@digest.test' WHERE tenant_id = ? AND role = 'owner'", [A.id]);
    await invoice(A, "AP-0001", "paid", "2026-11-05T10:00:00Z", { outcome: "executed", amount: "10.00", currency: "EUR", payee: "P", approval: { by: "Clara", method: "passkey", at: "2026-11-05T09:58:00Z" } });
    // Two wait for a signature here, one at another company: its name and sum never reach this mail.
    for (const [t, id, vendor, total] of [[A, "AP-W1", "Klein BV", "40.00"], [A, "AP-W2", "Groot BV", "1200.50"], [B, "AP-W3", "Vreemd BV", "999.00"]] as const) await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-12-31', 'EUR', ?, 'waiting_cfo', 'x', '2026-12-01T09:00:00Z', '2026-12-01T09:00:00Z', 1, '{}', 'x')", [t.id, id, vendor, id, total]);
    const env = { sql: c.env.sql, alerts: c.env.alerts };
    const dec2 = new Date("2026-12-02T03:00:00Z");
    expect(await runMonthlyDigests(env, dec2)).toBeGreaterThanOrEqual(2);
    expect(await runMonthlyDigests(env, dec2)).toBe(0);
    const kept = (await c.req("GET", "/v1/records/digests", { key: A.session })).json as { items: { month: string; sha256: string }[] };
    expect(kept.items.map((x) => x.month)).toEqual(["2026-11"]);
    const one = await c.req("GET", "/v1/records/digests/2026-11", { key: A.session });
    expect((one.json.digest as { paid: unknown[] }).paid).toHaveLength(1);
    expect(mails.filter((m) => m.to === "owner@digest.test")).toHaveLength(1);
    // Counts and sums inside; the subject says which month and nothing else (cloud/src/keepsMail.ts).
    expect(mails[0]!.subject).toBe("Purser in november 2026");
    expect(mails[0]!.text).toMatch(/Betaald: 1\nDaarvan getekend: 1\nDie maand tegengehouden, nog open: 0\nNu nog tegengehouden: 0/);
    expect(mails[0]!.text).toContain("Samen betaald: € 10,00");
    expect(mails[0]!.text).toContain("Wacht op handtekening: 2 · € 1.240,50");
    expect(mails[0]!.text).toContain("Wacht op 2 december 2026 nog: Groot BV en Klein BV.");
    expect(mails[0]!.text).not.toMatch(/Vreemd|999/);
    // Another company reads only its own.
    expect(((await c.req("GET", "/v1/records/digests/2026-11", { key: B.session })).json.digest as { paid: unknown[] }).paid).toEqual([]);
    // The mail off: the next month is still kept and every owner still reads it in the portal, no e-mail goes out.
    await c.env.sql.run("INSERT INTO digest_settings (tenant_id, mail_on, changed_at, changed_by) VALUES (?, 0, ?, ?)", [A.id, "2026-12-03T00:00:00Z", A.owner]);
    mails.length = 0;
    await runMonthlyDigests(env, new Date("2027-01-02T03:00:00Z"));
    expect(mails.filter((m) => m.to === "owner@digest.test")).toEqual([]);
    expect(((await c.req("GET", "/v1/records/digests", { key: A.session })).json.items as { month: string }[]).map((x) => x.month)).toEqual(["2026-12", "2026-11"]);
    const ev = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'digest.monthly' ORDER BY at", [A.id]);
    expect(JSON.parse(ev[ev.length - 1]!.detail_json)).toMatchObject({ month: "2026-12", mailed: "no: the owners switched the e-mail off" });
  });
});

describe("review fixes (a6246, 22 Dec 2026)", () => {
  it("on a payment the engine itself made and paid: who signed it and how, from its payment.rationale row; paid by paid_at", async () => {
    const e = testCloud({ engine: true });
    try {
      const T = await e.tenant("engine-digest");
      await e.req("POST", "/v1/company", { key: T.session, body: { language: "en" } });
      expect((await e.req("POST", "/v1/engine/documents", { key: T.session, body: { filename: "b.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } })).status).toBe(200);
      const pay = await e.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: T.session });
      const proposal = (pay.json.proposal ?? pay.json) as { terms_sha256: string; challenge: string };
      const phone = new FakeAuthenticator();
      const st = await e.req("POST", "/v1/engine/passkey/start", { key: T.session });
      await e.req("POST", "/v1/engine/passkey/finish", { key: T.session, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
      const ok = await e.req("POST", "/v1/engine/proposals/P-0001/approve", { key: T.session, body: { terms_sha256: proposal.terms_sha256, credential: phone.sign({ challenge: proposal.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
      expect(ok.json.status).toBe("approved");
      await e.req("POST", "/v1/engine/sync", { key: T.key });
      const paidAt = JSON.parse((await e.env.sql.first<{ body_json: string }>("SELECT body_json FROM invoices WHERE tenant_id = ? AND id = 'AP-0001'", [T.id]))!.body_json).paid_at as string;
      const d = await buildDigest(e.env.sql, T.id, paidAt.slice(0, 7));
      expect(d.paid).toEqual([expect.objectContaining({ invoice: "AP-0001", amount: "1850.00", currency: "EUR", how: "passkey", signed_by: expect.stringMatching(/^Owner \(passkey /), at: paidAt })]);
      // The month before has nothing of it.
      const prev = new Date(Date.UTC(Number(paidAt.slice(0, 4)), Number(paidAt.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
      expect((await buildDigest(e.env.sql, T.id, prev)).paid).toEqual([]);
    } finally { e.close(); }
  }, 120_000);

  it("held: what waits for a person (needs_review, needs_vendor) is in it; executed but not paid is not paid", async () => {
    await invoice(A, "J1", "needs_review", "2026-11-05T10:00:00Z", null);
    await invoice(A, "J2", "needs_vendor", "2026-11-06T10:00:00Z", null);
    await invoice(A, "J3", "waiting_cfo", "2026-11-07T10:00:00Z", { outcome: "executed", amount: "50.00", currency: "EUR", payee: "P" });
    const d = await buildDigest(c.env.sql, A.id, "2026-11");
    expect(d.held.map((h) => h.invoice).sort()).toEqual(["J1", "J2"]);
    expect(d.paid).toEqual([]);
  });

  it("one company's odd records never stop another's report; amounts add in their own currency's decimals", async () => {
    await c.env.sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z'");
    const { sumAmounts } = await import("../cloud/src/monthlyDigest.js");
    expect(sumAmounts([{ amount: "1000", currency: "JPY" }, { amount: "250", currency: "JPY" }, { amount: "10.50", currency: "EUR" }, { amount: "0.125", currency: "BHD" }])).toEqual({ JPY: "1250", EUR: "10.50", BHD: "0.125" });
    await invoice(A, "J4", "paid", "2026-11-05T10:00:00Z", { outcome: "executed", amount: "1000", currency: "JPY", payee: "Tokyo KK", approval: { by: "Clara", method: "passkey", at: "2026-11-05T09:00:00Z" } });
    expect((await buildDigest(c.env.sql, A.id, "2026-11")).paid_total).toEqual({ JPY: "1000" });
    // A company whose report fails (here: its rows cannot be read) does not stop the next one's.
    const real = c.env.sql;
    const broken = { ...real, all: (q: string, p?: unknown[]) => (/FROM invoices/.test(q) && (p ?? [])[0] === A.id ? Promise.reject(new Error("bad row")) : real.all(q, p as never)) } as typeof real;
    await runMonthlyDigests({ sql: broken }, new Date("2026-12-02T03:00:00Z"));
    expect((await real.all<{ tenant_id: string }>("SELECT tenant_id FROM monthly_digests WHERE month = '2026-11'")).map((r) => r.tenant_id)).toEqual([B.id]);
  });

  it("is mailed in English and without a name when the company's own row, or what waits, cannot be read", async () => {
    await c.env.sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z', language = 'nl' WHERE id = ?", [A.id]);
    await c.env.sql.run("UPDATE users SET email = 'owner@digest.test' WHERE tenant_id = ? AND role = 'owner'", [A.id]);
    const real = c.env.sql, down = { ...real, run: real.run.bind(real), first: (q: string, p?: unknown[]) => (/language, name FROM tenants/.test(q) ? Promise.reject(new Error("down")) : real.first(q, p as never)),
      all: (q: string, p?: unknown[]) => ((p ?? []).includes("waiting_cfo") ? Promise.reject(new Error("down")) : real.all(q, p as never)) } as typeof real;
    await runMonthlyDigests({ sql: down, alerts: c.env.alerts }, new Date("2026-12-02T03:00:00Z"));
    const m = mails.filter((x) => x.to === "owner@digest.test");
    expect(m).toHaveLength(1); expect(m[0]!.subject).toBe("Purser in November 2026"); expect(m[0]!.text).not.toMatch(/digest-co|to be signed/i);
  });

  it("a closed or swept company gets no report; a swept trial's report goes with it", async () => {
    const { wipeTryCompany } = await import("../cloud/src/try/sweep.js");
    await c.env.sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z'");
    await runMonthlyDigests({ sql: c.env.sql }, new Date("2026-11-02T03:00:00Z"));
    expect((await c.env.sql.all("SELECT 1 FROM monthly_digests WHERE tenant_id = ?", [B.id])).length).toBe(1);
    // Every table of the governance work, and the bank files' record, named: each has a row of B's before the sweep.
    await c.env.sql.run("CREATE TABLE IF NOT EXISTS agent_models_seen (tenant_id TEXT NOT NULL, agent TEXT NOT NULL, task TEXT NOT NULL, model TEXT NOT NULL, since TEXT NOT NULL, PRIMARY KEY (tenant_id, agent, task, model))");
    await c.env.sql.run("CREATE TABLE IF NOT EXISTS filed_payouts (tenant_id TEXT NOT NULL, request_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, bill_id TEXT NOT NULL, filed_at TEXT NOT NULL, made_at TEXT, PRIMARY KEY (tenant_id, request_id))");
    await c.env.sql.run("INSERT INTO digest_settings (tenant_id, mail_on, changed_at, changed_by) VALUES (?, 1, '2026-11-01T00:00:00Z', 'u1')", [B.id]);
    await c.env.sql.run("INSERT INTO agent_models_seen (tenant_id, agent, task, model, since) VALUES (?, 'reader', 'read', 'claude-test', '2026-11-01T00:00:00Z')", [B.id]);
    await c.env.sql.run("INSERT INTO filed_payouts (tenant_id, request_id, terms_sha256, bill_id, filed_at) VALUES (?, 'r1', ?, 'AP-0001', '2026-11-01T00:00:00Z')", [B.id, "a".repeat(64)]);
    const tables = ["monthly_digests", "digest_settings", "agent_models_seen", "filed_payouts"];
    for (const t of tables) expect((await c.env.sql.all(`SELECT 1 FROM ${t} WHERE tenant_id = ?`, [B.id])).length, t).toBe(1);
    await wipeTryCompany({ sql: c.env.sql, blobs: c.env.blobs, id: B.id, now: new Date("2026-11-03T03:00:00Z") });
    for (const t of tables) expect(await c.env.sql.all(`SELECT 1 FROM ${t} WHERE tenant_id = ?`, [B.id]), t).toEqual([]);
    await c.env.sql.run("UPDATE tenants SET closed_at = '2026-11-20T00:00:00Z' WHERE id = ?", [A.id]);
    await runMonthlyDigests({ sql: c.env.sql }, new Date("2026-12-02T03:00:00Z"));
    expect(await c.env.sql.all("SELECT month FROM monthly_digests WHERE month = '2026-11' AND tenant_id IN (?, ?)", [A.id, B.id])).toEqual([]);
  });

  it("an unreadable security log is not known, not none", async () => {
    const real = c.env.sql;
    const broken = { ...real, all: (q: string, p?: unknown[]) => (/security_log/.test(q) ? Promise.reject(new Error("down")) : real.all(q, p as never)) } as typeof real;
    expect((await buildDigest(broken, A.id, "2026-11")).reads).toBeNull();
  });
});

