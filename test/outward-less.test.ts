// What a message outside Purser Cloud says (24 Dec 2026, docs/security/sealed-export.md "What a message says"): titles,
// push texts, log lines and the copies of a security event name no payee, no amount and no account; what stays in the
// text a person opens is tested where that text is. Breaks if a name or number comes back into one of them.
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { alertSubject, alertText, type ApprovalAlert } from "../cloud/src/alerts.js";
import { chatMessage } from "../cloud/src/connections.js";
import { COMPANY_JS } from "../cloud/src/consoleCompany.js";
import { NOTE_JS } from "../cloud/src/consoleNote.js";
import { pushPayload } from "../cloud/src/headless/push.js";
import { logEvent } from "../cloud/src/log.js";
import { outwardDetail, outwardJson } from "../cloud/src/outwardDetail.js";
import { tellEveryOwner } from "../cloud/src/ownerNotice.js";
import { testCloud } from "./support/cloud.js";

const NOW = new Date("2026-12-24T10:00:00.000Z");
const c = testCloud();
afterAll(() => c.close());
afterEach(() => vi.restoreAllMocks());

describe("titles and push texts", () => {
  const a = { proposal_id: "P-1", payee: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR", invoice_no: "AP-1", why: "above the limit", link: "https://cloud.test/#/x", test_money: true } as unknown as ApprovalAlert;
  it("an approval alert's title names no payee and no amount; its text, which a person opens, does", () => {
    expect(alertSubject(a)).toBe("[TEST MONEY] A payment waits for your Face ID");
    expect(alertText(a)).toContain("Bergtex");
  });
  it("Slack's notification line is the title alone", () => {
    const m = chatMessage({ type: "payment.paid", data: { invoice_id: "AP-0007", amount: "99.00", currency: "EUR", paid_at: "2026-12-24" } }, "slack") as { text: string };
    expect(m.text).toBe("Payment paid");
  });
  it("a push is a count and a sentence", () => {
    expect(JSON.parse(pushPayload(3))).toEqual({ title: "Purser", body: "3 waiting for your Face ID", tag: "purser-waiting" });
  });
});

describe("a security event outside Purser Cloud", () => {
  it("keeps the ids and says which fields were left out", () => {
    expect(outwardDetail("x", { vendor: "Bergtex", id: "V-1", iban: "NL91ABNA0417164300" })).toEqual({ id: "V-1", left_out: "iban vendor" });
    expect(outwardDetail("own_account.set", { person: "u_1", name: "Northwind Outdoor", account_ending: "4300" })).toEqual({ person: "u_1", left_out: "account_ending name" });
    expect(outwardDetail("mail.forwarding_confirmation", { code: "123456789", at: "x" })).toEqual({ at: "x", left_out: "code" });
    // The same names where they are harmless stay, and an event with nothing to leave out is unchanged.
    expect(outwardDetail("key.created", { name: "runner" })).toEqual({ name: "runner" });
    expect(outwardJson("x", "not json, Bergtex")).toEqual({ left_out: "detail" });
    expect(outwardJson("x", '["Bergtex"]')).toEqual({ left_out: "detail" });
  });
  it("the owners' mail carries neither the supplier nor the account; the event in Purser does", async () => {
    const t = await c.tenant("less-owner");
    await c.env.sql.run("UPDATE users SET email = 'owner@less.test' WHERE tenant_id = ?", [t.id]);
    const mails: { subject: string; text: string }[] = [];
    const alerts = { email: { send: async (m: { subject: string; text: string }) => { mails.push(m); return { ok: true, status: 200, retryable: false }; } } } as unknown as Parameters<typeof tellEveryOwner>[0]["alerts"];
    await tellEveryOwner({ sql: c.env.sql, alerts }, t.id, { kind: "supplier_contact.added", actor: "u_1", detail: { person: "u_1", vendor: "Bergtex Textil GmbH", account_ending: "4300", kind: "phone" }, hook: "supplier_contact.added" }, NOW);
    expect(mails).toHaveLength(1);
    expect(JSON.stringify(mails[0])).not.toMatch(/Bergtex|4300/);
    expect(mails[0]!.text).toContain("left out: account_ending vendor");
    const kept = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'supplier_contact.added'", [t.id]);
    expect(kept[0]!.detail_json).toContain("Bergtex");
  });
});

describe("a log line", () => {
  it("has no amount in an error or a reason, and is short", () => {
    const lines: string[] = [];
    for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation((s: unknown) => { lines.push(String(s)); });
    for (const v of ["EUR 1,850.00", "€ 12", "€12.50", "1850.00 USD"]) logEvent("warn", "x", { reason: `the bank refused ${v} today`, error: new Error(`over by ${v}`) });
    logEvent("warn", "x", { reason: "y".repeat(5000), amount_cents: 185000 });
    for (const l of lines.slice(0, 4)) expect(JSON.parse(l)).toMatchObject({ reason: "the bank refused [amount] today", error: "over by [amount]" });
    expect(JSON.parse(lines[4]!).reason).toHaveLength(300);
  });
});

describe("what a browser keeps", () => {
  it("the list of companies on a device holds their address, not their name; a saved note's file name has no invoice number", () => {
    const remember = /function rememberCompany\(m\)\{.*\}/.exec(COMPANY_JS)![0];
    expect(remember).toContain("{slug:m.tenant.slug}");
    expect(remember).not.toContain("name");
    expect(NOTE_JS).toContain("'purser-signed-'+String(n.terms_sha256");
  });
});
