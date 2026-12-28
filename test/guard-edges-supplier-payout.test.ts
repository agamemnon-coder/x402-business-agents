// The edges of sending a supplier payment and of replacing a failed one (src/executors/supplierPayment.ts,
// src/executors/replaceFailed.ts), 24 Dec 2026: each case was found by breaking a guard on purpose and seeing no test
// fail. After an unclear answer only exactly this payout is adopted: a transfer that differs in any one field (request
// id, amount, currency, payee) is never taken for it, and nothing is sent in its place. Test money, no network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AirwallexAmbiguous, AirwallexError } from "../src/airwallex/client.js";
import { REFUSED_AT_CREATE } from "../src/executors/invoicePayment.js";
import { replaceFailedHook, replaceFailedPayout, REPLACE_WITHIN_DAYS } from "../src/executors/replaceFailed.js";
import { executeSupplierPayment, isThis, noteApplicationFee, takePlatformFee } from "../src/executors/supplierPayment.js";
import { setSetting } from "../src/world/settings.js";
import { NL } from "./fakes/apInvoices.js";
import { bind, BINDING_ENV } from "./support/platformBinding.js";
import { supplierWorld, type SupplierWorld } from "./support/supplierWorld.js";

let w: SupplierWorld;
beforeEach(async () => { w = await supplierWorld(); });
afterEach(() => w.done());
const rows = () => w.db.prepare("SELECT request_id, transfer_id, status FROM transfers ORDER BY rowid").all() as { request_id: string; transfer_id: string | null; status: string }[];
const live = () => w.awx.transfers.filter((t) => !["FAILED", "CANCELLED"].includes(t.status));
const creates = () => w.awx.calls.filter((c) => c === "createPayoutTransfer").length;
/** What Airwallex answers to a look-up, changed in one field. */
const finds = (change: Record<string, unknown>) => {
  const real = w.awx.findTransferByRequestIdStrict.bind(w.awx);
  w.awx.findTransferByRequestIdStrict = async (id) => { const t = await real(id); return t && { ...t, ...change }; };
  return () => { w.awx.findTransferByRequestIdStrict = real; };
};
const WRONG: [string, Record<string, unknown>][] = [["request id", { requestId: "another" }], ["amount", { amountCents: 1 }], ["currency", { currency: "USD" }], ["payee", { beneficiaryId: "ben_other" }]];
async function sentThenFailed() {
  const pay = await w.approvedPayment(NL, "nl.pdf");
  const r = await executeSupplierPayment(w.db, w.awx, null, pay.proposalId);
  await w.awx.transitionTransfer(r.transfer.id, "FAILED", "INVALID_BENEFICIARY_ACCOUNT");
  return { ...pay, first: r.transfer };
}

describe("a supplier payment whose answer was lost", () => {
  it.each(WRONG)("Airwallex shows a transfer with another %s: it is not adopted, not now and not on a second run, and nothing more is sent", async (_what, change) => {
    const { proposalId, terms } = await w.approvedPayment(NL, "nl.pdf");
    w.awx.loseNextTransferAnswer = true;
    const real = finds(change);
    await expect(executeSupplierPayment(w.db, w.awx, null, proposalId)).rejects.toThrow(/not for this payout; nothing is sent/);
    await expect(executeSupplierPayment(w.db, w.awx, null, proposalId)).rejects.toThrow(/not for this payout; nothing is sent/);
    expect(rows()).toEqual([{ request_id: terms.transfer_request_id, transfer_id: null, status: "SUBMITTING" }]);
    expect(creates()).toBe(1);
    // The same look-up without the change: this payout, adopted.
    real();
    await executeSupplierPayment(w.db, w.awx, null, proposalId);
    expect(rows()[0]!.transfer_id).toBe(w.awx.transfers[0]!.id);
    expect(creates()).toBe(1);
  });

  it("a payee Airwallex leaves out is no other payee", async () => {
    const { terms } = await w.approvedPayment(NL, "nl.pdf");
    const mine = { requestId: terms.transfer_request_id, amountCents: Math.round(Number(terms.amount) * 100), currency: terms.currency };
    expect(isThis(mine as never, terms)).toBe(true);
    expect(isThis({ ...mine, beneficiaryId: terms.beneficiary_id } as never, terms)).toBe(true);
    expect(isThis({ ...mine, beneficiaryId: "ben_other" } as never, terms)).toBe(false);
  });

  it.each(["FAILED", "CANCELLED"])("Airwallex says the request id was used, and holds it as %s: left open for a person, never booked as sent", async (status) => {
    const { proposalId } = await w.approvedPayment(NL, "nl.pdf");
    const send = w.awx.createPayoutTransfer.bind(w.awx);
    w.awx.createPayoutTransfer = async (t) => { await send(t); w.awx.transfers[0]!.status = status; throw Object.assign(new Error("used"), { code: "duplicate_request" }); };
    await expect(executeSupplierPayment(w.db, w.awx, null, proposalId)).rejects.toThrow("used");
    expect(rows()).toMatchObject([{ transfer_id: null, status: "SUBMITTING" }]);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.adopted'").get()).toEqual({ n: 0 });
  });

  it("a refusal's code on a server error is no refusal: the row stays open, so the bill cannot be paid again meanwhile", async () => {
    const { proposalId } = await w.approvedPayment(NL, "nl.pdf");
    const code = [...REFUSED_AT_CREATE][0]!;
    w.awx.createPayoutTransfer = async () => { throw new AirwallexError(500, code, {}, "/transfers/create"); };
    await expect(executeSupplierPayment(w.db, w.awx, null, proposalId)).rejects.toThrow();
    expect(rows()).toMatchObject([{ transfer_id: null, status: "SUBMITTING" }]);
  });
});

describe("a supplier payment sent once more", () => {
  it("refused outright on the second send: the row stays open, for the first send's answer was never known", async () => {
    const { proposalId } = await w.approvedPayment(NL, "nl.pdf");
    w.awx.dropNextTransfer = true;
    await expect(executeSupplierPayment(w.db, w.awx, null, proposalId)).rejects.toThrow();
    w.awx.refuseNextTransfer = [...REFUSED_AT_CREATE][0]!;
    await expect(executeSupplierPayment(w.db, w.awx, null, proposalId)).rejects.toThrow();
    expect(rows()).toMatchObject([{ transfer_id: null, status: "SUBMITTING" }]);
  });

  it("its transfer written by another path while the bank answered: the same one, so nothing is wrong", async () => {
    const { proposalId } = await w.approvedPayment(NL, "nl.pdf");
    const send = w.awx.createPayoutTransfer.bind(w.awx);
    w.awx.createPayoutTransfer = async (t) => {
      const tr = await send(t);
      w.db.prepare("UPDATE transfers SET transfer_id = ?, status = ? WHERE request_id = ?").run(tr.id, tr.status, t.requestId);
      return tr;
    };
    await executeSupplierPayment(w.db, w.awx, null, proposalId);
    expect(rows()).toMatchObject([{ transfer_id: w.awx.transfers[0]!.id }]);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'transfer.row_conflict'").get()).toEqual({ n: 0 });
  });
});

describe("the company's legal entities, asked again when it is paid", () => {
  it("an entity added after the CFO signed: terms that name none are not paid", async () => {
    const { proposalId } = await w.approvedPayment(NL, "nl.pdf");
    setSetting(w.db, "human", "entity.example-nl", JSON.stringify({ id: "example-nl", name: "Example NL", country: "NL", currency: "EUR", funding_account: "acct_example_nl" }));
    await expect(executeSupplierPayment(w.db, w.awx, null, proposalId)).rejects.toThrow(/entity_missing/);
    expect(creates()).toBe(0);
  });
});

describe("the replacement of a failed payout", () => {
  it("the hub's gate switched on since, and the hub not asked: nothing is sent", async () => {
    const { proposalId } = await sentThenFailed();
    vi.stubEnv("HUB_DECISIONS_ENABLED", "on");
    try { expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "guard" }); } finally { vi.unstubAllEnvs(); }
    expect(w.awx.transfers).toHaveLength(1);
  });

  it("the payout carried Purser's fee: a second one is a person's to decide", async () => {
    for (const [k, v] of Object.entries({ AIRWALLEX_PLATFORM: "on", AIRWALLEX_PLATFORM_FEE: "on", ...BINDING_ENV })) vi.stubEnv(k, v);
    try {
      await bind(w.db);
      setSetting(w.db, "human", "platform.fee_bps", "50");
      w.awx.payingAccount = "acct_northwind";
      const { proposalId, terms } = await sentThenFailed();
      expect((terms as { platform_fee?: unknown }).platform_fee).toBeTruthy();
      expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "platform_fee" });
      expect(w.awx.transfers).toHaveLength(1);
    } finally { vi.unstubAllEnvs(); }
  });

  it("its payment is a line of a batch that is at Airwallex: only that batch pays it", async () => {
    const { proposalId } = await sentThenFailed();
    w.db.prepare("INSERT INTO batch_lines (batch_id, proposal_id, position, terms_sha256) VALUES ('B-1', ?, 1, 'x')").run(proposalId);
    w.db.prepare("INSERT INTO awx_batches (batch_id, request_id, status, batch_sha256, updated_at) VALUES ('B-1', 'r-b', 'SUBMITTED', 'x', ?)").run(new Date().toISOString());
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "guard" });
    expect(w.awx.transfers).toHaveLength(1);
  });

  it("is not sent from another account than the CFO signed for", async () => {
    const { proposalId } = await sentThenFailed();
    w.awx.payingAccount = "acct_other";
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "guard" });
    expect(w.awx.transfers).toHaveLength(1);
  });

  it("nobody knows when it failed or was sent: a person decides", async () => {
    const { proposalId, first } = await sentThenFailed();
    // The ledger's row names a transfer its log never mentions, as after a restore from an older backup.
    w.awx.transfers[0]!.id = "tr_unlogged";
    w.db.prepare("UPDATE transfers SET transfer_id = 'tr_unlogged' WHERE transfer_id = ?").run(first.id);
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "too_late" });
    expect(w.awx.transfers).toHaveLength(1);
  });

  it("another runner writes the replacement while the balances are read: this one sends nothing", async () => {
    const { proposalId, terms } = await sentThenFailed();
    const all = w.awx.balancesAll.bind(w.awx);
    w.awx.balancesAll = async () => {
      if (rows().length === 1) {
        w.db.prepare(`INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, replaces_request_id, approval_sha256, updated_at)
          SELECT 'other-runner', invoice_no, amount, currency, method, fee_estimate, 'CANCELLED', request_id, approval_sha256, updated_at FROM transfers WHERE request_id = ?`).run(terms.transfer_request_id);
      }
      return all();
    };
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "replaced_once" });
    expect(w.awx.transfers).toHaveLength(1);
  });

  it.each(WRONG)("the first transfer, read again, has another %s: nothing is sent", async (_what, change) => {
    const { proposalId } = await sentThenFailed();
    const get = w.awx.getTransfer.bind(w.awx);
    w.awx.getTransfer = async (id) => ({ ...(await get(id)), ...change });
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "not_this_payout" });
    expect(w.awx.transfers).toHaveLength(1);
  });

  it.each(WRONG)("its answer is lost and Airwallex shows another %s: not adopted, then or later, and never sent again", async (_what, change) => {
    const { proposalId } = await sentThenFailed();
    w.awx.loseNextTransferAnswer = true;
    finds(change);
    for (let i = 0; i < 2; i++) expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "replacement_unknown" });
    expect(rows()[1]).toMatchObject({ transfer_id: null, status: "SUBMITTING" });
    expect(live()).toHaveLength(1);
  });

  it.each([
    ["a lost answer that carries a refusal's code", (code: string) => Object.assign(new AirwallexAmbiguous("/transfers/create", new Error("lost")), { code })],
    ["a server error that carries it", (code: string) => new AirwallexError(500, code, {}, "/transfers/create")],
    ["a refusal nobody documented", () => new AirwallexError(400, "something_new", {}, "/transfers/create")],
  ])("%s is no refusal: its outcome is not known, and the row stays open", async (_what, error) => {
    const { proposalId } = await sentThenFailed();
    w.awx.createPayoutTransfer = async () => { throw error([...REFUSED_AT_CREATE][0]!); };
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "replacement_unknown" });
    expect(rows()[1]).toMatchObject({ status: "SUBMITTING" });
  });

  it("refused outright: the row is closed, and it is spent", async () => {
    const { proposalId } = await sentThenFailed();
    w.awx.createPayoutTransfer = async () => { throw new AirwallexError(400, [...REFUSED_AT_CREATE][0]!, {}, "/transfers/create"); };
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "refused_at_create" });
    expect(rows()[1]).toMatchObject({ status: "CANCELLED" });
  });

  it.each(["APPROVAL_REJECTED", "APPROVAL_RECALLED", "APPROVAL_BLOCKED"])("the replacement stopped at Airwallex (%s): it stops for a person, it is not called replaced", async (status) => {
    const { proposalId } = await sentThenFailed();
    await replaceFailedPayout(w.db, w.awx, null, proposalId);
    w.awx.transfers[1]!.status = status;
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "replaced_once" });
    expect(w.awx.transfers).toHaveLength(2);
  });

  it("the balance no longer carries it: nothing is written, nothing is sent", async () => {
    const { proposalId, terms } = await sentThenFailed();
    const all = w.awx.balancesAll.bind(w.awx);
    w.awx.balancesAll = async () => Object.fromEntries(Object.entries(await all()).map(([k, v]) => [k, k === terms.currency ? { ...v, availableCents: 0 } : v])) as never;
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "floor" });
    expect(rows()).toHaveLength(1);
    expect(w.awx.transfers).toHaveLength(1);
  });

  it("more than a week after it failed: a person decides", async () => {
    const { proposalId } = await sentThenFailed();
    const day = 86_400_000;
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId, () => new Date(Date.now() + (REPLACE_WITHIN_DAYS + 1) * day))).toMatchObject({ outcome: "stopped", code: "too_late" });
    expect(w.awx.transfers).toHaveLength(1);
  });

  it("counts the week from the failure first seen, not from the send", async () => {
    const { proposalId, first } = await sentThenFailed();
    const { audit } = await import("../src/audit/log.js");
    const at = (days: number) => new Date(Date.now() + days * 86_400_000);
    audit(w.db, "awx-executor", "transfer.status", first.id, { status: "CANCELLED" }, at(5));
    // Nine days after the send, four after the failure.
    const out = await replaceFailedPayout(w.db, w.awx, null, proposalId, () => at(9));
    expect(out).not.toMatchObject({ code: "too_late" });
  });

  it("is refused for anything but a payout that was sent", async () => {
    const { proposalId } = await w.approvedPayment(NL, "nl.pdf");
    expect(await replaceFailedPayout(w.db, w.awx, null, proposalId)).toMatchObject({ outcome: "stopped", code: "not_sent" });
    const other = (w.db.prepare("SELECT proposal_id AS id FROM proposals WHERE kind = 'payee_add'").get() as { id: string }).id;
    expect(await replaceFailedPayout(w.db, w.awx, null, other)).toMatchObject({ outcome: "stopped", code: "not_a_payout" });
    expect(w.awx.transfers).toHaveLength(0);
  });

  it("the follow-up asks once: replaced, or stopped for a person, it is not asked again; and it needs both ways to send", async () => {
    const on = { KIT11_REPLACE_FAILED_PAYOUT: "on" };
    expect(replaceFailedHook(w.db, { createTransfer: () => {} }, on)).toBeNull();
    expect(replaceFailedHook(w.db, { createPayoutTransfer: () => {} }, on)).toBeNull();
    const { proposalId } = await sentThenFailed();
    const hook = replaceFailedHook(w.db, w.awx, on)!;
    expect(await hook(proposalId)).toMatch(/^replaced/);
    expect(await hook(proposalId)).toBe("asked before");
  });

  it("stopped once for a person: the follow-up leaves it", async () => {
    const { proposalId } = await sentThenFailed();
    setSetting(w.db, "human", "freeze", "on");
    const hook = replaceFailedHook(w.db, w.awx, { KIT11_REPLACE_FAILED_PAYOUT: "on" })!;
    expect(await hook(proposalId)).toBe("stopped");
    setSetting(w.db, "human", "freeze", "off");
    expect(await hook(proposalId)).toBe("asked before");
    expect(w.awx.transfers).toHaveLength(1);
  });
});

describe("Purser's fee on a paid payout", () => {
  const fee = { request_id: "fee-1", amount: "1.00", currency: "EUR", to_account: "acct_purser" };
  beforeEach(() => { vi.stubEnv("AIRWALLEX_PLATFORM", "on"); vi.stubEnv("AIRWALLEX_PLATFORM_FEE", "on"); });
  afterEach(() => { vi.unstubAllEnvs(); });
  const take = (t: Record<string, unknown>) => takePlatformFee(w.db, { platform_fee: fee, transfer_request_id: "r-1" } as never, "0".repeat(64), "P-1", { id: "t-1", status: "PAID", ...t } as never);
  it.each([["currency", { cents: 100, currency: "USD" }], ["amount", { cents: 101, currency: "EUR" }]])("another %s than signed: open for a person, never counted as taken", (_what, applicationFee) => {
    expect(take({ applicationFee })).toBe("OPEN");
    expect(take({ applicationFee: { cents: 100, currency: "EUR" } })).toBe("SETTLED");
    // Settled for good: a later answer does not open it again.
    expect(take({ applicationFee })).toBe("SETTLED");
  });
  it("accepted at the send in another currency or amount: noted for a person, never kept as the signed fee", () => {
    const seen = () => (w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'platform_fee.mismatch'").get() as { n: number }).n;
    noteApplicationFee(w.db, { platform_fee: fee } as never, { id: "t-1", applicationFee: { cents: 100, currency: "USD" } } as never);
    noteApplicationFee(w.db, { platform_fee: fee } as never, { id: "t-1", applicationFee: { cents: 101, currency: "EUR" } } as never);
    expect(seen()).toBe(2);
    noteApplicationFee(w.db, { platform_fee: fee } as never, { id: "t-1", applicationFee: { cents: 100, currency: "EUR" } } as never);
    expect(seen()).toBe(2);
  });
  it("not paid yet, or the fee switched off: not taken", () => {
    expect(take({ status: "SENT", applicationFee: { cents: 100, currency: "EUR" } })).toBe("DUE");
    vi.stubEnv("AIRWALLEX_PLATFORM_FEE", "off");
    expect(take({ applicationFee: { cents: 100, currency: "EUR" } })).toBe("NOT_TAKEN");
  });
});
