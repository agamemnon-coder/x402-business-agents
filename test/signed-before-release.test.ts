// A signature given before a person released a bill its supplier says it collects itself was given without that being
// known. The release closes it, except where money may have reached the bank: then the payment is still looked up and
// adopted, and nothing NEW is sent on it (src/policy/signedApproval.ts signerStopped, asked before every create). Breaks if
// a resend, a fee retry, the replacement of a failed payout or a bank file goes out on such a signature, or if a payout
// the bank does hold is no longer adopted. The one Airwallex batch: test/airwallex-batch-transfer.test.ts. No network.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury, type InvoicePaymentTerms } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { AirwallexAmbiguous, AirwallexError } from "../src/airwallex/client.js";
import { openDb, type DB } from "../src/db/open.js";
import { execute } from "../src/executors/index.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { replaceFailedPayout } from "../src/executors/replaceFailed.js";
import { executeBankFile, proposeBankFilePayment } from "../src/payouts/bankFile.js";
import { clearOwnBankCheck, fileReadRefusal, ownBankState } from "../src/payouts/ownBank.js";
import { decide } from "../src/policy/approvals.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { NL } from "./fakes/apInvoices.js";
import { bankFileCompany, filedBankPayout } from "./support/bankFileLedger.js";
import { collectedThenReleased } from "./support/collectedCopy.js";
import { approveSigned } from "./support/signedApproval.js";
import { supplierWorld, type SupplierWorld } from "./support/supplierWorld.js";

const SAYS = /was signed before a person released invoice AP-COPY/;
const lost = () => new AirwallexAmbiguous("/transfers/create", new Error("socket hang up"));
const rowOf = (db: DB, requestId: string) => (db.prepare("SELECT status FROM transfers WHERE request_id = ?").get(requestId) as { status: string }).status;
const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const reasons = (db: DB, event: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as { before?: string; reason: string });
const sends = (awx: FakeAirwallex) => awx.calls.filter((c) => c === "createTransfer" || c === "createPayoutTransfer");

const bill = readFileSync(new URL("../fixtures/bergtex-invoice-BTX-2026-11.txt", import.meta.url), "utf8");
interface Paying { db: DB; awx: FakeAirwallex; id: string; terms: { transfer_request_id: string; invoice_no: string; vendor: string } }
async function invoicePayment(): Promise<Paying> {
  const db = permitTypedApprovals(openDb(":memory:")), awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setSetting(db, "human", "eur_obligations", "0.00");
  setSetting(db, "treasury", "eur_floor", "1000.00");
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(bill), bill);
  if (out.kind !== "proposed") throw new Error(out.reason);
  decide(db, { proposalId: out.proposal.proposal_id, decision: "APPROVED", typedPrefix: out.proposal.terms_sha256.slice(0, 8), approver: "test", method: "cli" });
  return { db, awx, id: out.proposal.proposal_id, terms: out.terms as InvoicePaymentTerms };
}
let w: SupplierWorld;
beforeEach(async () => { w = await supplierWorld(); });
afterEach(() => w.done());
async function supplierPayment(): Promise<Paying> {
  const p = await w.approvedPayment(NL, "nl.pdf");
  return { db: w.db, awx: w.awx, id: p.proposalId, terms: p.terms };
}
const run = (p: Paying) => execute(p.db, p.id, undefined, undefined, { rail: p.awx, sim: p.awx });

describe.each([["an invoice payment", invoicePayment, "createTransfer"], ["a supplier payment", supplierPayment, "createPayoutTransfer"]] as const)("%s whose first answer was lost, run again after the release", (_n, world, create) => {
  /** The first run: the answer is lost and the bank can't be read, so the payment ends FAILED with its row open. `made`: the bank has it. */
  const firstRun = async (made: boolean) => {
    const p = await world(), send = p.awx[create].bind(p.awx) as (t: unknown) => Promise<unknown>, find = p.awx.findTransferByRequestIdStrict.bind(p.awx);
    let sent = false;
    Object.assign(p.awx, { [create]: async (t: unknown) => { sent = true; if (made) await send(t); throw lost(); },
      findTransferByRequestIdStrict: async (r: string) => { if (sent) throw new Error("503"); return find(r); } });
    await expect(run(p)).rejects.toThrow();
    expect([statusOf(p.db, p.id), rowOf(p.db, p.terms.transfer_request_id), p.awx.transfers.length]).toEqual(["FAILED", "SUBMITTING", made ? 1 : 0]);
    Object.assign(p.awx, { [create]: send, findTransferByRequestIdStrict: find });
    p.awx.calls.length = 0;
    return p;
  };

  it("nothing is at the bank: nothing is sent, and the row stays open", async () => {
    const p = await firstRun(false);
    collectedThenReleased(p.db, p.terms);
    await expect(run(p)).rejects.toThrow(SAYS);
    expect(sends(p.awx)).toEqual([]);
    expect([rowOf(p.db, p.terms.transfer_request_id), p.awx.transfers.length]).toEqual(["SUBMITTING", 0]);
  });

  it("the bank holds it: adopted, nothing sent again", async () => {
    const p = await firstRun(true);
    collectedThenReleased(p.db, p.terms);
    await run(p);
    expect(sends(p.awx)).toEqual([]);
    expect([statusOf(p.db, p.id), rowOf(p.db, p.terms.transfer_request_id), p.awx.transfers.length]).toEqual(["EXECUTED", "PAID", 1]);
  });

  it("without a release it is sent again, once", async () => {
    const p = await firstRun(false);
    await run(p);
    expect([rowOf(p.db, p.terms.transfer_request_id), p.awx.transfers.length]).toEqual(["PAID", 1]);
  });
});

describe("a release while the payment is under way", () => {
  it("before the resend after a lost answer: not sent again, the row stays open", async () => {
    const p = await invoicePayment();
    let creates = 0;
    p.awx.createTransfer = async () => { creates++; collectedThenReleased(p.db, p.terms); throw lost(); };
    await expect(run(p)).rejects.toThrow(SAYS);
    expect([creates, rowOf(p.db, p.terms.transfer_request_id)]).toEqual([1, "SUBMITTING"]);
    expect(reasons(p.db, "transfer.held_before_create")).toEqual([expect.objectContaining({ before: "resend", reason: expect.stringMatching(SAYS) as string })]);
  });

  it("during the wait after a fee refusal: no further attempt", async () => {
    const p = await invoicePayment();
    let creates = 0;
    p.awx.createTransfer = async () => { creates++; throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown" }, "/transfers/create"); };
    await expect(executeInvoicePayment(p.db, p.awx, p.awx, p.id, () => new Date(), { delaysMs: [1, 1], sleep: async () => { collectedThenReleased(p.db, p.terms); } })).rejects.toThrow(/fee_unknown/);
    expect(creates).toBe(1);
    expect(reasons(p.db, "transfer.retry_stopped")).toEqual([expect.objectContaining({ reason: expect.stringMatching(SAYS) as string })]);
  });
});

it("a failed payout is not replaced on a signature given before the release", async () => {
  const p = await supplierPayment();
  await execute(p.db, p.id, undefined, undefined, { rail: p.awx, sim: null } as never);
  await p.awx.transitionTransfer(p.awx.transfers[0]!.id, "FAILED", "INVALID_BENEFICIARY_ACCOUNT");
  collectedThenReleased(p.db, p.terms);
  expect(await replaceFailedPayout(p.db, p.awx, null, p.id)).toMatchObject({ outcome: "stopped", code: "held", reason: expect.stringMatching(SAYS) as string });
  expect(p.awx.transfers).toHaveLength(1);
  expect(p.db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 1 });
});

it("a bank file made before the release is not handed out; the bill can be given back, signed again and filed anew", async () => {
  const NOW = new Date("2026-12-02T10:00:00Z"), RELEASED = new Date("2026-12-02T11:00:00Z"), LATER = new Date("2026-12-02T12:00:00Z");
  const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW), { proposalId } = await filedBankPayout(db, phone, NOW);
  expect(fileReadRefusal(db, proposalId, LATER)).toBeNull();
  collectedThenReleased(db, { invoice_no: "BTX-2026-12", vendor: "Bergtex Textil GmbH" }, RELEASED);
  expect(fileReadRefusal(db, proposalId, LATER)).toMatch(new RegExp(`${SAYS.source}.*the file is not handed out again\\. Do not upload a copy you already have`));
  expect(ownBankState(db, proposalId)).toMatchObject({ state: "filed", stopped: true });
  expect(clearOwnBankCheck(db, { proposal_id: proposalId, flags: [], answer: "not_paid", reason: "I called the bank", by: "u_owner" }, LATER)).toMatchObject({ ok: true, state: { state: "given_back" } });
  const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: { result: "match", checked_at: "2026-12-02T11:30:00Z", provider_ref: "vop-test-0002" } }, LATER);
  if (out.kind !== "proposed") throw new Error(out.reason);
  approveSigned(db, out.proposal.proposal_id, LATER);
  await executeBankFile(db, out.proposal.proposal_id, LATER);
  expect(fileReadRefusal(db, out.proposal.proposal_id, LATER)).toBeNull();
});
