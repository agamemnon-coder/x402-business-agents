// The monthly digest (22 Dec 2026, governance; cloud/src/monthlyDigest.ts). The refusals first: a key, a person who is
// not an owner and an owner without a fresh passkey cannot switch its e-mail; one owner switching it off is told to every
// owner; the portal copy cannot be switched off at all. Then: what was paid and who signed, what was held, the limits and
// suppliers that changed and the exports, from the company's own rows only; one digest per company and month; mailed
// only where an address is set and the mail is on. No network: the mail provider is a stand-in.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildDigest, runMonthlyDigests } from "../cloud/src/monthlyDigest.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
let mails: { to: string; subject: string; text: string }[];
beforeEach(async () => {
  c = testCloud(); A = await c.tenant("digest-co"); B = await c.tenant("other-digest");
  mails = [];
  c.env.alerts = { email: { name: "stand-in", async send(m: { to: string; subject: string; text: string }) { mails.push(m); return { ok: true, status: 200, retryable: false, providerRef: `em_${mails.length}` }; } }, testMoney: true } as never;
});
afterEach(() => c.close());

/** A paid invoice with its payment rationale, as the engine's sync writes it. */
async function invoice(t: TestTenant, id: string, status: string, at: string, r: Record<string, unknown> | null, vendor = "Bergtex Textil GmbH") {
  const body = JSON.stringify({ id, vendor, rationale: r });
  await c.env.sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, '2026-11-30', 'EUR', ?, ?, ?, ?, ?, 1, ?, ?)",
    [t.id, id, vendor, `INV-${id}`, String(r?.amount ?? "100.00"), status, "a".repeat(64), at, at, body, "b".repeat(64)]);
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

describe("the digest", () => {
  it("says what was paid and who signed, what was held, limits and suppliers changed, exports: this company's only", async () => {
    await invoice(A, "AP-0001", "paid", "2026-11-05T10:00:00Z", { outcome: "executed", amount: "1850.00", currency: "EUR", payee: "Bergtex Textil GmbH", rule: { by_code: false }, approval: { by: "Clara Jansen", method: "passkey", at: "2026-11-05T09:58:00Z" } });
    await invoice(A, "AP-0002", "paid", "2026-11-09T10:00:00Z", { outcome: "executed", amount: "120.50", currency: "EUR", payee: "Paperclip BV", rule: { by_code: true, note: "within the limit" }, approval: { by: "Purser's code", method: "policy", at: "2026-11-09T09:58:00Z" } }, "Paperclip BV");
    await invoice(A, "AP-0003", "held", "2026-11-12T10:00:00Z", { outcome: "refused", amount: "990.00", currency: "EUR", payee: "Unknown Ltd", refused: "the bank account changed since the last payment" }, "Unknown Ltd");
    await invoice(A, "AP-0004", "paid", "2026-10-30T10:00:00Z", { outcome: "executed", amount: "5.00", currency: "EUR", payee: "October", approval: { by: "x", method: "passkey", at: "2026-10-30T09:00:00Z" } });
    await invoice(B, "AP-0001", "paid", "2026-11-05T10:00:00Z", { outcome: "executed", amount: "777.00", currency: "EUR", payee: "Not yours", approval: { by: "Someone else", method: "passkey", at: "2026-11-05T09:00:00Z" } });
    await auditRow(A, "2026-11-03T08:00:00Z", "human", "policy.changed", "ap.alone_eur", { value: "250.00", approver: "Clara Jansen" });
    await auditRow(A, "2026-11-04T08:00:00Z", "system", "payee.cooling_started", "Unknown Ltd", {});
    await c.env.sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES ('2026-11-20T12:00:00Z', 'data.export', ?, 'u_owner', 'unknown', 'GET /v1/export', 200, '{}')", [A.id]);
    const d = await buildDigest(c.env.sql, A.id, "2026-11");
    expect(d.paid.map((p) => [p.invoice, p.signed_by, p.how])).toEqual([["AP-0001", "Clara Jansen", "passkey"], ["AP-0002", "Purser's code", "code"]]);
    expect(d.paid_total).toEqual({ EUR: "1970.50" });
    expect(d.held).toEqual([expect.objectContaining({ invoice: "AP-0003", why: "the bank account changed since the last payment" })]);
    expect(d.limits).toEqual([expect.objectContaining({ subject: "ap.alone_eur", value: "250.00", by: "Clara Jansen" })]);
    expect(d.suppliers.map((s) => s.what)).toEqual(["payee.cooling_started"]);
    expect(d.reads).toEqual([expect.objectContaining({ what: "export", route: "GET /v1/export" })]);
    expect(JSON.stringify(d)).not.toContain("Not yours");
    await expect(buildDigest(c.env.sql, A.id, "2026-13")).rejects.toThrow(/YYYY-MM/);
  });

  it("is kept once per company and month, mailed to owners with an address while the mail is on, kept unmailed when off", async () => {
    await c.env.sql.run("UPDATE tenants SET created_at = '2026-10-01T00:00:00Z' WHERE id IN (?, ?)", [A.id, B.id]);
    await c.env.sql.run("UPDATE users SET email = 'owner@digest.test' WHERE tenant_id = ? AND role = 'owner'", [A.id]);
    await invoice(A, "AP-0001", "paid", "2026-11-05T10:00:00Z", { outcome: "executed", amount: "10.00", currency: "EUR", payee: "P", approval: { by: "Clara", method: "passkey", at: "2026-11-05T09:58:00Z" } });
    const env = { sql: c.env.sql, alerts: c.env.alerts };
    const dec2 = new Date("2026-12-02T03:00:00Z");
    expect(await runMonthlyDigests(env, dec2)).toBeGreaterThanOrEqual(2);
    expect(await runMonthlyDigests(env, dec2)).toBe(0);
    const kept = (await c.req("GET", "/v1/records/digests", { key: A.session })).json as { items: { month: string; sha256: string }[] };
    expect(kept.items.map((x) => x.month)).toEqual(["2026-11"]);
    const one = await c.req("GET", "/v1/records/digests/2026-11", { key: A.session });
    expect((one.json.digest as { paid: unknown[] }).paid).toHaveLength(1);
    expect(mails.filter((m) => m.to === "owner@digest.test")).toHaveLength(1);
    expect(mails[0]!.text).toMatch(/^Purser's monthly report for 2026-11: 1 paid \(EUR 10\.00\), 0 held/);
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
