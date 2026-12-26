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
    for (const n of ["get_balance", "list_invoices", "getStatement", "search-transactions", "read_statement"]) expect({ n, c: cls(n) }).toEqual({ n, c: "read" });
  });

  it("holds tools that move money, by the default name patterns", () => {
    for (const n of ["create_transfer", "transfer", "payout", "createPayout", "pay_invoice", "pay", "initiate_payment", "send_wire", "make_payment"]) expect({ n, c: cls(n) }).toEqual({ n, c: "money" });
  });

  it("does not take a compound or a money verb after a read verb as a read", () => {
    for (const n of ["get_and_transfer", "list_then_pay", "getAndPayInvoice", "check_or_wire", "fetch_and_withdraw"]) expect({ n, c: cls(n) }).toEqual({ n, c: "money" });
  });

  // Finding 8 (2 Dec): a read verb first was enough to pass a tool unheld, so `get_cash_out` reached the upstream unseen.
  it("holds a read-verb name that carries a money or payee word; only the owner's read list passes it", () => {
    for (const n of ["get_cash_out", "fetch_and_send", "get_transfer", "get_payment_status", "list_refunds", "get_payout", "read_withdrawals",
      "list_payouts", "getMoveFunds", "check_settle", "view_wire", "show_sweep", "find_transfers"]) expect({ n, c: cls(n) }).toEqual({ n, c: "money" });
    for (const n of ["list_beneficiaries", "get_payee", "get_iban", "get_account", "list_accounts"]) expect({ n, c: cls(n) }).toEqual({ n, c: "payee" });
    expect(cls("get_cash_out", { readOnlyHint: true })).toBe("money");
    expect(cls("cash_out", { readOnlyHint: true })).toBe("money");
    expect(cls("accounts", { readOnlyHint: true })).toBe("payee");
    expect(cls("get_transfer", undefined, { read: ["get_transfer"] })).toBe("read");
    for (const n of ["get_balance", "list_invoices", "search-transactions", "get_fx_rate"]) expect({ n, c: cls(n) }).toEqual({ n, c: "read" });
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

  // The BLOCKING finding of 2 Dec: an argument the terms did not name (`destination_override`, `fx.sell_amount`) was bound
  // only by the arguments' hash, so the CFO approved "EUR 12.00 to ACME GmbH" and the upstream acted on the override.
  it("refuses an argument key it does not recognise, at the top or nested at any depth", () => {
    const base = { amount: "12.00", currency: "EUR", payee: "ACME GmbH", reference: "INV-7" };
    const refused = (args: Record<string, unknown>, cfg = {}) => callTerms("create_transfer", "money", args, cfg);
    expect(refused({ ...base, destination_override: { iban: "XX00ATTACKER0000" } })).toEqual({ ok: false, reason: expect.stringMatching(/destination_override.*not recognised/) });
    expect(refused({ ...base, fx: { sell_amount: "50000" } })).toEqual({ ok: false, reason: expect.stringMatching(/fx.*not recognised/) });
    expect(refused({ amount: { value: "12.00", currency: "EUR", fx: { sell_amount: "50000" } }, payee: "ACME GmbH" })).toEqual({ ok: false, reason: expect.stringMatching(/amount\.fx.*not recognised/) });
    expect(refused({ amount: "12.00", currency: "EUR", beneficiary: { name: "ACME GmbH", iban: "DE00TEST", routing: { override: "x" } } })).toEqual({ ok: false, reason: expect.stringMatching(/beneficiary\.routing.*not recognised/) });
    expect(refused({ ...base, lines: [{ reference: "a" }, { reference: "b", wire_to: "x" }] })).toEqual({ ok: false, reason: expect.stringMatching(/lines.*not recognised/) });
    // Deeper than the terms can show is refused too, even under names it knows: nothing is dropped from the screen unseen.
    expect(refused({ ...base, payee: { recipient: { beneficiary: { to: { payee: { name: "hidden" } } } } } })).toEqual({ ok: false, reason: expect.stringMatching(/deeper/) });
    expect(callTerms("add_beneficiary", "payee", { name: "Test Supplier BV", iban: "NL00TEST0000000000", callback_url: "https://x.test" }, {})).toEqual({ ok: false, reason: expect.stringMatching(/callback_url.*not recognised/) });
    // A key the owner maps is recognised; one it does not map, and no default name covers, is still refused.
    const map = { terms: { create_transfer: { amount: "qty", currency: "ccy3", payee: "dest" } } };
    expect(refused({ qty: "7.10", ccy3: "CHF", dest: { acct: "acct_x" } }, map)).toMatchObject({ ok: true });
    expect(refused({ qty: "7.10", ccy3: "CHF", dest: "acct_x", override: "y" }, map)).toEqual({ ok: false, reason: expect.stringMatching(/override.*not recognised/) });
    // With a map only the mapped paths are read, so an amount, currency or payee under a common name beside them would
    // not be in the terms the rules use: refused by name, at any depth. A mapped object's own parts are covered.
    for (const [extra, name] of [[{ amount: "99999" }, "amount"], [{ amount_minor: 9999900 }, "amount_minor"], [{ currency: "USD" }, "currency"], [{ iban: "NL00EVIL" }, "iban"], [{ recipient: { name: "Other" } }, "recipient"]] as const) {
      expect(refused({ qty: "7.10", ccy3: "CHF", dest: "acct_x", ...extra }, map), name).toEqual({ ok: false, reason: expect.stringContaining(`the argument ${name} `) });
    }
    expect(refused({ order: { qty: "7.10", ccy3: "CHF", dest: "acct_x", total: "99999" } }, { terms: { create_transfer: { amount: "order.qty", currency: "order.ccy3", payee: "order.dest" } } })).toMatchObject({ ok: false, reason: expect.stringContaining("order.total") });
    expect(refused({ qty: "7.10", ccy3: "CHF", dest: { iban: "NL00X", recipient: "ACME" }, memo: "inv 1" }, map)).toMatchObject({ ok: true });
  });
});
