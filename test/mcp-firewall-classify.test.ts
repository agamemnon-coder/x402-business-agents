// The approval firewall's two pure parts (src/mcpFirewall/classify.ts, src/mcpFirewall/terms.ts): which upstream tools
// pass, which are held for the CFO, which are blocked; and how a held call's arguments become Purser terms. Breaks if a
// money or payee tool is ever classed as a read (by its name, or by an upstream that marks it read only), if an unknown
// write-looking tool passes, or if a call whose amount, currency or payee cannot be read unambiguously is filed instead
// of blocked.
import { describe, expect, it } from "vitest";
import { classifyTool } from "../src/mcpFirewall/classify.js";
import { callTerms } from "../src/mcpFirewall/terms.js";

const cls = (name: string, annotations?: Record<string, unknown>, cfg = {}) => classifyTool({ name, ...(annotations ? { annotations } : {}) }, cfg);

describe("classifyTool: what passes, what is held, what is blocked", () => {
  it("passes reads, by a read verb first and no write word", () => {
    for (const n of ["get_balance", "list_payments", "getTransfer", "list_beneficiaries", "search-transactions", "read_statement"]) expect({ n, c: cls(n) }).toEqual({ n, c: "read" });
  });

  it("holds tools that move money, by the default name patterns", () => {
    for (const n of ["create_transfer", "transfer", "payout", "createPayout", "pay_invoice", "pay", "initiate_payment", "send_wire", "make_payment"]) expect({ n, c: cls(n) }).toEqual({ n, c: "money" });
  });

  it("does not take a compound or a money verb after a read verb as a read", () => {
    for (const n of ["get_and_transfer", "list_then_pay", "getAndPayInvoice", "check_or_wire", "fetch_and_withdraw"]) expect({ n, c: cls(n) }).toEqual({ n, c: "money" });
    for (const n of ["get_transfer", "get_payment_status", "list_refunds", "get_payout"]) expect({ n, c: cls(n) }).toEqual({ n, c: "read" });
  });

  it("holds tools that change payees", () => {
    for (const n of ["add_beneficiary", "update_payee", "createBeneficiary", "delete_payee", "set_recipient"]) expect({ n, c: cls(n) }).toEqual({ n, c: "payee" });
  });

  it("blocks unknown write-looking tools, and neutral names the upstream does not mark read only", () => {
    for (const n of ["close_account", "freeze_card", "update_limits", "approve_request", "balances"]) expect({ n, c: cls(n) }).toEqual({ n, c: "blocked" });
    expect(cls("balances", { readOnlyHint: true })).toBe("read");
  });

  it("never lets the upstream's annotations make a money or payee tool a read; a hint can only make a read stricter", () => {
    expect(cls("create_transfer", { readOnlyHint: true })).toBe("money");
    expect(cls("add_beneficiary", { readOnlyHint: true, destructiveHint: false })).toBe("payee");
    expect(cls("get_balance", { readOnlyHint: false })).toBe("blocked");
    expect(cls("get_balance", { destructiveHint: true })).toBe("blocked");
  });

  it("follows the owner's configured lists: block first, then money and payee, then read", () => {
    expect(cls("get_balance", undefined, { block: ["get_balance"] })).toBe("blocked");
    expect(cls("sweep_funds", undefined, { money: ["sweep_funds"] })).toBe("money");
    expect(cls("link_account", undefined, { payee: ["link_account"] })).toBe("payee");
    expect(cls("balances", undefined, { read: ["balances"] })).toBe("read");
    expect(cls("create_transfer", undefined, { money: ["create_transfer"], block: ["create_transfer"] })).toBe("blocked");
  });
});

describe("callTerms: a held call's arguments as Purser terms", () => {
  it("reads amount, currency, payee and reference from common argument names", () => {
    expect(callTerms("create_transfer", "money", { amount: "1250.5", currency: "eur", beneficiary_id: "ben_test_1", reference: "INV-77" }, {}))
      .toEqual({ ok: true, fields: { amount: "1250.50", currency: "EUR", payee: "beneficiary_id: ben_test_1", reference: "INV-77" } });
    expect(callTerms("pay", "money", { amount: { value: 12, currency: "GBP" }, recipient: { name: "Test Supplier Ltd", account_number: "00000000" } }, {}))
      .toEqual({ ok: true, fields: { amount: "12.00", currency: "GBP", payee: "recipient.account_number: 00000000; recipient.name: Test Supplier Ltd", reference: null } });
  });

  it("reads minor units as cents, and follows a configured mapping", () => {
    expect(callTerms("create_payout", "money", { amount_minor: 1999, currency: "USD", payee_id: "p_1" }, {})).toMatchObject({ ok: true, fields: { amount: "19.99" } });
    expect(callTerms("sweep", "money", { qty: "7.10", ccy3: "CHF", dest: "acct_x" }, { terms: { sweep: { amount: "qty", currency: "ccy3", payee: "dest" } } }))
      .toEqual({ ok: true, fields: { amount: "7.10", currency: "CHF", payee: "dest: acct_x", reference: null } });
  });

  it("a payee change needs a payee, not an amount", () => {
    expect(callTerms("add_beneficiary", "payee", { name: "Test Supplier BV", iban: "NL00TEST0000000000" }, {}))
      .toEqual({ ok: true, fields: { amount: null, currency: null, payee: "iban: NL00TEST0000000000; name: Test Supplier BV", reference: null } });
  });

  it("refuses what it cannot read for certain: no amount, two different amounts, sub-cent amounts, no currency, no payee", () => {
    const refused = (args: Record<string, unknown>) => callTerms("create_transfer", "money", args, {});
    expect(refused({ currency: "EUR", beneficiary_id: "b" })).toMatchObject({ ok: false, reason: expect.stringMatching(/amount/) });
    expect(refused({ amount: "10.00", source_amount: "11.00", currency: "EUR", beneficiary_id: "b" })).toMatchObject({ ok: false, reason: expect.stringMatching(/more than one amount/) });
    expect(refused({ amount: "10.001", currency: "EUR", beneficiary_id: "b" })).toMatchObject({ ok: false, reason: expect.stringMatching(/amount/) });
    expect(refused({ amount: 0.1 + 0.2, currency: "EUR", beneficiary_id: "b" })).toMatchObject({ ok: false, reason: expect.stringMatching(/amount/) });
    expect(refused({ amount: -5, currency: "EUR", beneficiary_id: "b" })).toMatchObject({ ok: false, reason: expect.stringMatching(/amount/) });
    expect(refused({ amount: "10.00", beneficiary_id: "b" })).toMatchObject({ ok: false, reason: expect.stringMatching(/currency/) });
    expect(refused({ amount: "10.00", currency: "EUR", source_currency: "USD", beneficiary_id: "b" })).toMatchObject({ ok: false, reason: expect.stringMatching(/more than one currency/) });
    expect(refused({ amount: "10.00", currency: "EUR" })).toMatchObject({ ok: false, reason: expect.stringMatching(/payee/) });
    expect(refused({ amount: "10.00", currency: "EUR", beneficiary_id: "x".repeat(600) })).toMatchObject({ ok: false, reason: expect.stringMatching(/too long/) });
  });
});
