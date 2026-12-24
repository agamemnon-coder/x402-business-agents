// P15-011: data loss prevention on what leaves Purser (src/lib/dlp.ts). The refusals first: an alert to a third party's
// service carries no credential, full account, card number, e-mail address or phone number, whatever a supplier wrote
// into the payee or the reason; an export carries no credential of a known form and no card number, but keeps the
// company's own accounts and long references.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { alertSubject, alertText, type ApprovalAlert } from "../cloud/src/alerts.js";
import { MESSAGE_PRODUCTS } from "../cloud/src/messageAddress.js";
import { formatFor, waitingMessage } from "../cloud/src/messageFormats.js";
import { exportTenant } from "../cloud/src/privacy.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { dlpExportRow, dlpText, EXPORT_DLP_COLUMNS } from "../src/lib/dlp.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const IBAN = "NL91ABNA0417164300";
const CARD = "4111 1111 1111 1111"; // the scheme's test number (Luhn-valid)
const KEY = "sk-ant-api03-abcdefghijklmnop";

describe("the alert rule", () => {
  const alert = (over: Partial<ApprovalAlert> = {}): ApprovalAlert => ({
    key: "k1", invoice_id: "AP-1", proposal_id: "P-1", amount: "1200.00", currency: "EUR", payee: "Acme BV", why: "above the agent's limit",
    due_date: "2026-12-20", link: "https://cloud.example/approve/P-1", test_money: true, ...over,
  } as ApprovalAlert);
  it("refuses to carry a supplier's IBAN, card, key, address or phone in the payee or the reason, on every format", () => {
    const a = alert({ payee: `Acme BV ${IBAN} billing@acme.example`, why: `pay to card ${CARD}, key ${KEY}, call +31 20 123 4567` });
    for (const out of [alertText(a), alertSubject(a), ...MESSAGE_PRODUCTS.map((p) => JSON.stringify(formatFor(p, waitingMessage(a, "en"))))]) {
      expect(out).not.toContain(IBAN);
      expect(out).not.toContain("4111");
      expect(out).not.toContain("sk-ant-api03");
      expect(out).not.toContain("billing@");
      expect(out).not.toContain("123 4567");
    }
    expect(alertText(a)).toContain("…4300"); // the account as Purser shows it everywhere: its last four
  });
  it("leaves an ordinary alert as it was", () => {
    expect(alertText(alert())).toContain("EUR 1200.00 to Acme BV\nInvoice AP-1, due 20 December 2026\n");
  });
});

describe("the export rule", () => {
  it("refuses credentials and card numbers in a free-text column, keeps the company's accounts and long references", () => {
    const out = (text: string) => dlpText("export", text);
    expect(out(`card ${CARD}`)).toBe("card [card]");
    expect(out(`api_key=${"z".repeat(24)}`)).toBe("api_key=[redacted]");
    expect(out("-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----")).toBe("[redacted private key]");
    expect(out(`key ${KEY}`)).toBe("key [redacted]");
    expect(out(IBAN)).toBe(IBAN);
    expect(out("8712345678906")).toBe("8712345678906");
    expect(out("4000000000000002 is a card here")).toMatch(/^\[card\]/);
    expect(out("order 1234567890123456")).toBe("order 1234567890123456"); // no scheme prefix, not Luhn: kept
  });
  it("never takes a card-like run inside a hex hash or an unformatted IBAN for a card", () => {
    const hex = `ab4111111111111111cd${"0".repeat(28)}`;
    expect(dlpText("export", hex)).toBe(hex);
    for (const iban of ["DK5000400440116243", "FI2112345600000785", "NO9386011117947"]) expect(dlpText("export", `pay ${iban} now`)).toBe(`pay ${iban} now`);
  });
  it("rewrites only the free-text columns no hash covers; every other table and column leaves as it is", () => {
    expect(EXPORT_DLP_COLUMNS).toEqual({ security_events: ["detail_json"] });
    const row = { payload_json: JSON.stringify({ memo: `card ${CARD}`, key: KEY }), row_hash: "ab".repeat(32) };
    expect(dlpExportRow("audit_rows", row)).toBe(row);
    expect(dlpExportRow("invoices", { invoice_no: CARD, body_json: `{"n":"${CARD}"}` })).toEqual({ invoice_no: CARD, body_json: `{"n":"${CARD}"}` });
    expect(dlpExportRow("security_events", { id: "x", detail_json: `{"pasted":"${KEY}"}` })).toEqual({ id: "x", detail_json: '{"pasted":"[redacted]"}' });
  });
  it("model and alert channels mask the account too", () => {
    expect(dlpText("model", IBAN)).not.toContain("0417");
    expect(dlpText("alert", IBAN)).not.toContain("0417");
  });
});

describe("a company's export (exportTenant)", () => {
  let c: TestCloud;
  beforeEach(() => { c = testCloud(); });
  afterEach(() => c.close());
  it("refuses: a credential written into a security event's detail does not leave in the export", async () => {
    const t = await c.tenant("dlpco", { bare: true });
    const db = new TenantDb(c.env.sql, t.id);
    await db.apply([db.insert("security_events", { id: "se_dlp1", at: "2026-12-01T00:00:00.000Z", kind: "test.note", actor: "system", detail_json: JSON.stringify({ pasted: `token ${KEY}`, card: CARD }) })]);
    const text = JSON.stringify(await exportTenant(c.env.sql, t.id));
    expect(text).toContain("se_dlp1");
    expect(text).not.toContain("sk-ant-api03");
    expect(text).not.toContain("4111 1111");
  });
});
