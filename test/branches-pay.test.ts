// Paying a payables invoice where something is off (src/ap/pay.ts). Within the limit the company lets the agent pay
// alone, anything short of a clear yes leaves the payment waiting for the CFO, unapproved, with the reason on record:
// the emergency stop, text that steers its reader, an agent that did not decide or did not say pay. And the books follow
// the bank: a payout that is not what the CFO signed is never booked as paid, a paid one is never offered again.
// The in-memory stand-in for the bank and a scripted stand-in for the Claude client: no network, test money.
import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ALONE_DECLINED, earlyPayer, negotiatedFacts, payApInvoice, rejectApInvoice, syncPayments, type PayAgents } from "../src/ap/pay.js";
import { CHECKER_DECISION } from "../src/ap/checkerAgent.js";
import { apInvoices, setStatus } from "../src/ap/store.js";
import { audit } from "../src/audit/log.js";
import { MODELS } from "../src/claude/reader.js";
import type { DB } from "../src/db/open.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { setSetting } from "../src/world/settings.js";
import { EN } from "./fakes/apInvoices.js";
import { ORIGIN, RP, testCloud } from "./support/cloud.js";
import { world } from "./support/rt4World.js";

const NOW = new Date("2026-11-10T09:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(NOW); });
afterAll(() => { vi.useRealTimers(); });

let w: Awaited<ReturnType<typeof world>>;
let id: string;
beforeEach(async () => {
  vi.setSystemTime(NOW);
  w = await world(NOW);
  // Euros enough: a plan that converts dollars is the CFO's anyway.
  w.awx.bal.EUR.availableCents = 9_000_000;
  id = await w.add(EN, "en.pdf");
  expect(w.inv(id).status).toBe("ready");
});

const rows = (event: string) => (w.db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string; payload_json: string }[]).map((r) => ({ subject: r.subject, ...(JSON.parse(r.payload_json) as Record<string, unknown>) }));
const proposal = (pid: string) => w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(pid) as { status: string };
/** Filed for the CFO and not approved by code, nothing sent, and why it was declined on record. */
async function declined(agents: PayAgents = {}): Promise<{ by: string; why: string }> {
  const out = await payApInvoice(w.db, w.awx, id, NOW, undefined, agents);
  if (out.kind !== "proposed") throw new Error(out.reason);
  expect(out.alone).toBeUndefined();
  expect(proposal(out.proposal.proposal_id).status).toBe("PENDING_APPROVAL");
  expect(rows("proposal.within_limit")).toEqual([]);
  expect(w.awx.transfers).toEqual([]);
  expect(w.inv(id).status).toBe("waiting_cfo");
  expect(rows(ALONE_DECLINED)).toEqual([expect.objectContaining({ subject: id, by: out.declined!.by, why: out.declined!.why })]);
  return out.declined!;
}
/** A Claude client that proposes what it is given, on either bank rail: code refuses the one the supplier does not take. */
const payer = (input: Record<string, unknown>): Anthropic => {
  let asked = 0;
  return { beta: { messages: { create: async () => {
    const first = asked++ === 0;
    return { content: first ? ["bank_local", "bank_swift"].map((rail) => ({ type: "tool_use", id: rail, name: "propose_payment", input: { rail, ...input } })) : [{ type: "text", text: "Done." }], stop_reason: first ? "tool_use" : "end_turn", model: MODELS.classify, usage: { input_tokens: 1, output_tokens: 1 }, _request_id: `req_${asked}` };
  } } } } as unknown as Anthropic;
};
const checkerSaid = (outcome: string) => audit(w.db, "checker", CHECKER_DECISION, id, { invoice_id: id, source: "claude", outcome }, NOW);

describe("within the limit, but not paid alone", () => {
  beforeEach(() => { setSystemDefaultAloneLimit(w.db, "2000.00", NOW); });

  it("is paid alone when nothing stands in the way (what each case below takes away)", async () => {
    const out = await payApInvoice(w.db, w.awx, id, NOW);
    expect(out).toMatchObject({ kind: "proposed", alone: { limit: "EUR 2000.00", by: "code" } });
  });

  it("the CFO's emergency stop: nothing is filed while it is on, and pulled while a payment is planned, code approves nothing", async () => {
    setSetting(w.db, "human", "freeze", "on", NOW);
    expect(await payApInvoice(w.db, w.awx, id, NOW)).toMatchObject({ kind: "escalated", reason: "the CFO pulled the emergency stop" });
    expect([rows("proposal.created"), w.inv(id).status]).toEqual([[], "ready"]);
    setSetting(w.db, "human", "freeze", "off", NOW);
    const pulled = async () => { setSetting(w.db, "human", "freeze", "on", NOW); };
    expect(await declined({ fraudIntel: pulled })).toEqual({ by: "code", why: "the CFO's emergency stop is on, so nothing is paid until the CFO lifts it with the passkey" });
  });

  it("text that steers its reader, even where it only warns: a person signs", async () => {
    setStatus(w.db, id, "ready", "system", { findings: [{ code: "instructions_in_document", level: "warn", detail: "a line addressed to an AI" }] }, NOW);
    expect(await declined()).toMatchObject({ by: "code", why: expect.stringContaining("tries to steer its reader") as string });
  });

  it("no Checker decision on record, or one that is not pay", async () => {
    expect(await declined({ on: true, claude: null })).toEqual({ by: "checker", why: "no Checker agent decision is on record for this invoice" });
  });
  it("the Checker's newest decision counts, not an earlier pay", async () => {
    checkerSaid("pay"); checkerSaid("ask_cfo");
    expect(await declined({ on: true, claude: null })).toMatchObject({ by: "checker", why: expect.stringContaining("is ask cfo") as string });
  });

  it("the Payer's proposal would break a floor: code holds it, and code's own plan goes to the CFO", async () => {
    checkerSaid("pay");
    // Too few euros above the floor for the invoice: the engine's plan converts dollars, the agent asks for euros.
    w.awx.bal.EUR.availableCents = 3_500_000;
    setSetting(w.db, "human", "eur_obligations", "9000.00", NOW);
    const d = await declined({ on: true, planStands: true, claude: payer({ pay_on: "2026-11-10", pay_currency: "EUR", reason: "Pay from the euro balance today." }) });
    expect(d).toMatchObject({ by: "payer", why: expect.stringMatching(/^code held the Payer agent's proposal: .*floor/) as string });
  });

  it("the Payer names a later day: code's own plan is filed today, for the CFO", async () => {
    checkerSaid("pay");
    const d = await declined({ on: true, planStands: true, claude: payer({ pay_on: "2026-11-12", pay_currency: "EUR", reason: "The due date allows it." }) });
    expect(d).toMatchObject({ by: "payer", why: expect.stringContaining("proposed a later day") as string });
  });
});

describe("the practice limit, where the agents ran", () => {
  // A pilot company with the limit switched on and a pack of invoices Purser made itself, each paid on its own ledger.
  const small = async (seed: string) => {
    let db!: DB;
    const c = testCloud({ engine: true, onLedger: (_id, l) => { db = l; } });
    c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
    vi.setSystemTime(c.clock.now);
    const t = await c.tenant("practice-agents", { pilot: true });
    const code = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
    await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: code.json.code, credential: new FakeAuthenticator("platform").register({ challenge: code.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    expect((await c.req("POST", "/v1/sandbox/practice-limit", { key: t.session, body: {} })).json).toMatchObject({ state: "on" });
    expect((await c.req("POST", "/v1/sandbox/generate", { key: t.session, body: { pack: "mixed", n: 10, seed } })).status).toBe(201);
    const bills = apInvoices(db, { status: "ready" }).filter((i) => i.currency === "EUR" && Number(i.total) <= 500);
    expect(bills.length).toBeGreaterThan(0);
    return { c, db, bill: bills[0]!.id };
  };

  it("a hold by the Checker, or a Payer that names a later day, leaves it for the CFO; ask the CFO is no objection", async () => {
    const { c, db, bill } = await small("agents-1");
    try {
      const now = c.clock.now, today = now.toISOString().slice(0, 10);
      const pay = (claude: Anthropic) => payApInvoice(db, w.awx, bill, now, undefined, { on: true, planStands: true, claude, practiceBank: () => "simulated" });
      const undo = async (f: () => Promise<void>) => { db.exec("SAVEPOINT one"); try { await f(); } finally { db.exec("ROLLBACK TO one; RELEASE one"); } };
      const said = (outcome: string) => audit(db, "checker", CHECKER_DECISION, bill, { invoice_id: bill, source: "claude", outcome }, now);
      const within = () => (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'proposal.within_limit'").get() as { n: number }).n;
      const go = { pay_on: today, pay_currency: "EUR", reason: "It is due soon and the euro balance covers it." };
      await undo(async () => {
        said("hold");
        expect(await pay(payer(go))).toMatchObject({ kind: "proposed", declined: { by: "checker", why: "the Checker agent's decision, as code enforced it, is hold" } });
        expect(within()).toBe(0);
      });
      await undo(async () => {
        said("ask_cfo");
        const later = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
        expect(await pay(payer({ ...go, pay_on: later }))).toMatchObject({ kind: "proposed", declined: { by: "payer", why: "the Payer agent did not propose to pay it today" } });
        expect(within()).toBe(0);
      });
      await undo(async () => {
        said("ask_cfo");
        expect(await pay(payer(go))).toMatchObject({ kind: "proposed", alone: { limit: "EUR 500.00" } });
        expect(within()).toBe(1);
      });
    } finally { c.close(); }
  });
});

describe("what is never planned", () => {
  it("a currency Purser does not pay is refused before anything is filed", async () => {
    w.db.prepare("UPDATE ap_invoices SET currency = 'JPY' WHERE id = ?").run(id);
    await expect(payApInvoice(w.db, w.awx, id, NOW)).rejects.toThrow(/is in JPY; Purser does not pay that currency/);
    expect(rows("proposal.created")).toEqual([]);
    expect(w.inv(id).status).toBe("ready");
  });

  it("a credit note is refused also when its supplier could not be read", async () => {
    w.db.prepare("UPDATE ap_invoices SET doc_kind = 'credit_note', vendor = '' WHERE id = ?").run(id);
    await expect(payApInvoice(w.db, w.awx, id, NOW)).rejects.toThrow(/is a credit note: it is never paid; it lowers what is open to the supplier/);
  });

  it("an account that changed after the check: the plan sees the fraud, and the invoice is blocked with nothing filed", async () => {
    const reading = JSON.parse((w.db.prepare("SELECT reading_json AS r FROM ap_invoices WHERE id = ?").get(id) as { r: string }).r) as Record<string, unknown>;
    w.db.prepare("UPDATE ap_invoices SET reading_json = ? WHERE id = ?").run(JSON.stringify({ ...reading, iban: "DE44500105175407324931", bic: "INGDDEFFXXX" }), id);
    const out = await payApInvoice(w.db, w.awx, id, NOW);
    expect(out).toMatchObject({ kind: "escalated", fraud: { suspicious: true } });
    expect(w.inv(id).status).toBe("blocked");
    expect(rows("proposal.created")).toEqual([]);
  });

  it("the early Payer without a client, or on a plan the engine stops, proposes nothing and files nothing", async () => {
    expect(await earlyPayer(w.db, w.awx, id, NOW, null)).toBeNull();
    w.awx.bal.EUR.availableCents = 0; w.awx.bal.USD.availableCents = 0;
    const never = { beta: { messages: { create: async () => { throw new Error("Claude was called"); } } } } as unknown as Anthropic;
    expect(await earlyPayer(w.db, w.awx, id, NOW, never, () => undefined)).toBeNull();
    expect(rows("proposal.created")).toEqual([]);
  });

  it("an agreement that cannot be read gives no pay-by day and no figure of its own", () => {
    expect(negotiatedFacts(w.db, id)).toBeUndefined();
    audit(w.db, "system", "ap.negotiated", id, { agreement: "{broken", agreement_sha256: "a".repeat(64), agreed_amount: 1200, original_amount: "1850.00", offers: ["b".repeat(64), 7] }, NOW);
    expect(negotiatedFacts(w.db, id)).toEqual({ agreement_sha256: "a".repeat(64), transcript_sha256: "b".repeat(64), original_invoice_no: "", original_amount: "1850.00", agreed_amount: "", discount: "", pay_by: "" });
  });
});

describe("the books follow what the CFO signed and the bank paid", () => {
  const paid = async () => {
    const out = await payApInvoice(w.db, w.awx, id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const pid = out.proposal.proposal_id;
    w.approve(pid);
    const { executeInvoicePayment } = await import("../src/executors/invoicePayment.js");
    await executeInvoicePayment(w.db, w.awx, w.awx, pid);
    expect(w.db.prepare("SELECT status FROM transfers").all()).toEqual([{ status: "PAID" }]);
    return pid;
  };
  const sync = () => syncPayments(w.db, { now: () => NOW, bills: null });

  it("a payout under another approval hash is not booked as paid, and is said once however often it is read", async () => {
    const pid = await paid();
    w.db.prepare("UPDATE transfers SET approval_sha256 = ?").run("0".repeat(64));
    expect(await sync()).toEqual([]);
    expect(await sync()).toEqual([]);
    expect(w.inv(id)).toMatchObject({ status: "waiting_cfo", proposal_id: pid });
    expect(rows("ap.booking_refused")).toEqual([expect.objectContaining({ subject: id, reason: `the payout carries another approval hash than ${pid}'s` })]);
  });

  it("one cent more on the payout than was signed is not booked either", async () => {
    await paid();
    w.db.prepare("UPDATE transfers SET amount = '1850.01'").run();
    expect(await sync()).toEqual([]);
    expect(w.inv(id).status).toBe("waiting_cfo");
    expect((rows("ap.booking_refused")[0] as { reason?: string }).reason).toMatch(/EUR 1850\.01\) is not the EUR 1850\.00 the CFO signed/);
  });

  it("a payment marked failed whose payout the bank paid is booked paid, never offered again", async () => {
    const pid = await paid();
    w.db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(pid);
    expect((await sync()).map((x) => [x.id, x.status])).toEqual([[id, "paid"]]);
    await expect(payApInvoice(w.db, w.awx, id, NOW)).rejects.toThrow(/is paid, not ready to pay/);
    expect(w.awx.transfers).toHaveLength(1);
  });

  it("a payment marked failed whose payout may still be live at the bank stays closed to a second one", async () => {
    const pid = await paid();
    w.db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(pid);
    w.db.prepare("UPDATE transfers SET status = 'SENT'").run();
    expect(await sync()).toEqual([]);
    expect(w.inv(id)).toMatchObject({ status: "waiting_cfo", proposal_id: pid });
    await expect(rejectApInvoice(w.db, id, "try again", {}, NOW)).rejects.toThrow(/waits for the CFO's Face ID/);
  });

  it("an invoice that waits on a payment nobody has on record is left as it is, never freed", async () => {
    w.db.prepare("UPDATE ap_invoices SET status = 'waiting_cfo', proposal_id = NULL WHERE id = ?").run(id);
    expect(await sync()).toEqual([]);
    expect(w.inv(id).status).toBe("waiting_cfo");
  });
});
