// A ledger put back to an earlier copy does not know how a payment ended that went to the bank after it (24 Dec 2026). It
// says so, and offers no new payment, until the bank is read. D1 keeps what went out (cloud/src/engine/payoutsKept.ts).
import { afterEach, describe, expect, it } from "vitest";
import { sentRefusal, type OutsidePayouts } from "../src/payouts/outside.js";
import { closeIfNeverSent, NEVER_SENT_APART_MS } from "../src/payouts/neverSent.js";
import { reconcileOpenPayouts } from "../src/payouts/reconcileOpen.js";
import { paymentsWithoutPayout } from "../src/payouts/sentBeforeRestore.js";
import { airwallexBill, asAirwallex, closeWorld, files, pay, plainBill, ridOf, sign, snapshot, world, type Proposal, type World } from "./support/restoreWorld.js";

afterEach(closeWorld);
const shown = async (w: World, p: Proposal) => (await w.c.req("GET", `/v1/engine/proposals/${p.id}`, { key: w.t.session })).json.proposal as { status: string; again?: { state: string; check?: string } };
const post = (w: World, p: Proposal, what: string) => w.c.req("POST", `/v1/engine/proposals/${p.id}/${what}`, { key: w.t.session });
const stop = (w: World, on: boolean) => w.db().prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('freeze', ?, ?)").run(on ? "on" : "", new Date().toISOString());
const rows = (w: World, p: Proposal) => w.db().prepare("SELECT status, transfer_id FROM transfers WHERE request_id = ?").all(ridOf(w, p)) as { status: string; transfer_id: string | null }[];
const planned = async (w: World, id: string, own = false): Promise<Proposal> => { const r = await pay(w, id, own); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json.proposal as Proposal; };

/** Signed while the emergency stop is on, so it waits; copied; then let go and paid. */
async function paidAfterCopy(): Promise<{ w: World; id: string; p: Proposal; copy: Buffer }> {
  const w = await world(), id = await airwallexBill(w), p = await planned(w, id);
  stop(w, true);
  await sign(w, p);
  expect((await shown(w, p)).again).toMatchObject({ state: "stopped" });
  const copy = snapshot(w);
  stop(w, false);
  expect((await post(w, p, "retry")).status).toBe(200);
  expect((await shown(w, p)).status).toBe("EXECUTED");
  expect(w.awx.transfers).toHaveLength(1);
  return { w, id, p, copy };
}

describe("restored to where a payment was signed and had not run", () => {
  it("unknown, not 'not started' or 'stopped': no new payment and no cancel, and the bank's answer is adopted, paid once", async () => {
    const { w, id, p, copy } = await paidAfterCopy();
    w.restore(copy);
    expect(await shown(w, p)).toMatchObject({ status: "APPROVED", again: { state: "unknown" } });
    expect(rows(w, p)).toEqual([{ status: "SUBMITTING", transfer_id: null }]);
    expect((await pay(w, id, false)).status).toBe(409);
    expect((await pay(w, id, true)).status).toBe(409);
    const c = await post(w, p, "cancel");
    expect(c.status).toBe(409);
    expect(c.json.error).toMatch(/may already be at the bank/);
    // Its page's button sends nothing while that is not known.
    expect((await w.c.req("POST", `/v1/engine/proposals/${p.id}/retry`, { key: w.t.session, body: { never_left: true } })).status).toBe(409);
    stop(w, false);
    await post(w, p, "retry");
    expect(await shown(w, p)).toMatchObject({ status: "EXECUTED" });
    expect(rows(w, p)).toEqual([{ status: "PAID", transfer_id: expect.any(String) as string }]);
    expect(w.awx.transfers).toHaveLength(1);
    expect(files(w)).toBe(0);
  }, 60_000);

  it("the bank silent: it stays unknown", async () => {
    const { w, p, copy } = await paidAfterCopy();
    w.restore(copy);
    await shown(w, p);
    stop(w, false);
    w.awxState.down = true;
    await post(w, p, "retry");
    expect((await shown(w, p)).again).toEqual({ state: "unknown" });
    expect(w.awx.transfers).toHaveLength(1);
  }, 60_000);

  it("the record outside the ledger cannot be read: the engine does not open, and says nothing about the payment", async () => {
    const { w, p, copy } = await paidAfterCopy();
    w.restore(copy);
    w.d1.silent = true;
    expect((await w.c.req("GET", `/v1/engine/proposals/${p.id}`, { key: w.t.session })).status).toBeGreaterThanOrEqual(500);
    w.d1.silent = false;
    expect((await shown(w, p)).again).toEqual({ state: "unknown" });
  }, 60_000);

  it("one that never went out, or that another company sent, stays as it was", async () => {
    const w = await world(), p = await planned(w, await airwallexBill(w));
    stop(w, true);
    await sign(w, p);
    const other = await w.c.tenant("harbour");
    await w.c.env.sql.run("INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES (?, ?, '2026-12-24', 'transfer', 'EUR', 1, '')", [`${other.id}:${ridOf(w, p)}`, other.id]);
    expect(paymentsWithoutPayout(w.db()).map((x) => x.proposal_id)).toEqual([p.id]);
    w.restore(snapshot(w));
    expect((await shown(w, p)).again).toMatchObject({ state: "stopped" });
    expect(rows(w, p)).toEqual([]);
  }, 60_000);

  it("a file for the own bank was made after the copy: another payment stands, so it is dead at once, not 'try again'", async () => {
    const w = await world(), id = await plainBill(w), start = snapshot(w);
    const usual = await planned(w, id);
    stop(w, true);
    await sign(w, usual);
    const copy = snapshot(w);
    w.restore(start);
    await sign(w, await planned(w, id, true));
    expect(files(w)).toBe(1);
    w.restore(copy);
    expect((await shown(w, usual)).again).toMatchObject({ state: "dead", check: "filed_at_own_bank" });
  }, 60_000);
});

describe("restored to where the payment still waited for its signature, or before it was filed", () => {
  it("waiting: unknown; its signature takes the bank's one payment over and sends no second", async () => {
    const w = await world(), p = await planned(w, await airwallexBill(w)), copy = snapshot(w);
    await sign(w, p);
    expect(w.awx.transfers).toHaveLength(1);
    w.restore(copy);
    expect(await shown(w, p)).toMatchObject({ status: "PENDING_APPROVAL", again: { state: "unknown" } });
    expect(rows(w, p)).toEqual([]);
    await sign(w, p);
    expect(await shown(w, p)).toMatchObject({ status: "EXECUTED" });
    expect(w.awx.transfers).toHaveLength(1);
  }, 60_000);

  it("not filed yet: no new payment while the bank has it or is silent; filed again only when the bank says it has none", async () => {
    const w = await world(), id = await airwallexBill(w), copy = snapshot(w);
    await sign(w, await planned(w, id));
    w.restore(copy);
    const had = await pay(w, id, false);
    expect(had.status).toBe(409);
    expect(had.json.error).toMatch(/already sent to Airwallex, and this company's records don't hold it/);
    w.awxState.down = true;
    const silent = await pay(w, id, false);
    expect(silent.status).toBe(409);
    expect(silent.json.error).toMatch(/may already be paid/);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind LIKE '%payment'").get()).toEqual({ n: 0 });
    w.awxState.down = false;
    w.awx.transfers.length = 0;
    await planned(w, id);
  }, 60_000);

  it("sent as a line of a batch at Airwallex: nothing found there is no proof, so it is not planned", async () => {
    const outside = { sentToAirwallex: async (ids: readonly string[]) => [ids[0]!], sentInBatch: async (ids: readonly string[]) => [...ids], findAtAirwallex: async () => undefined } as unknown as OutsidePayouts;
    expect(await sentRefusal(outside, "11111111-1111-5111-8111-111111111111")).toMatchObject({ check: "paid_before_restore" });
    expect(await sentRefusal({ ...outside, sentInBatch: async () => [] }, "11111111-1111-5111-8111-111111111111")).toBeNull();
    expect(await sentRefusal({ ...outside, sentInBatch: async () => { throw new Error("D1 timed out"); } }, "11111111-1111-5111-8111-111111111111")).toMatchObject({ check: "payment_unchecked" });
  });
});

/** The hourly reconciliation, against the stand-in bank. */
const reconcile = (w: World) => reconcileOpenPayouts(w.db(), asAirwallex(w.awx, w.awxState), new Date(), () => true);

describe("what the money-path review of 24 Dec 2026 broke", () => {
  it("sent as a line of an Airwallex batch: two look-ups that find nothing never close it, as its item has no transfer until the batch is approved there", async () => {
    for (const kind of ["batch_item", "transfer"] as const) {
      const w = await world(), p = await planned(w, await airwallexBill(w)), rid = ridOf(w, p);
      stop(w, true);
      await sign(w, p);
      await w.c.env.sql.run("INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at) VALUES (?, ?, '2026-12-24', ?, 'EUR', 1, '')", [`${w.t.id}:${rid}`, w.t.id, kind]);
      w.restore(snapshot(w));
      expect((await shown(w, p)).again).toEqual({ state: "unknown" });
      w.db().prepare("UPDATE proposals SET status = 'EXPIRED' WHERE proposal_id = ?").run(p.id);
      const late = new Date(Date.now() + 90 * 86_400_000), none = { findTransferByRequestIdStrict: async () => undefined };
      expect(await closeIfNeverSent(w.db(), none, rid, late)).toBe(false);
      // An ordinary transfer is closed at the second one; a batch's line never is.
      expect(await closeIfNeverSent(w.db(), none, rid, new Date(late.getTime() + NEVER_SENT_APART_MS)), kind).toBe(kind === "transfer");
      expect(rows(w, p)[0]!.status).toBe(kind === "transfer" ? "CANCELLED" : "SUBMITTING");
      closeWorld();
    }
  }, 60_000);

  it("signed only after the restore, the bank silent: it cannot be cancelled as unpaid, and the reconciliation adopts it", async () => {
    const w = await world(), p = await planned(w, await airwallexBill(w)), copy = snapshot(w);
    await sign(w, p);
    w.restore(copy);
    await shown(w, p);
    stop(w, true);
    await sign(w, p);
    expect(await shown(w, p)).toMatchObject({ status: "APPROVED", again: { state: "unknown" } });
    expect((await post(w, p, "cancel")).status).toBe(409);
    await reconcile(w);
    expect(rows(w, p)).toEqual([{ status: "PAID", transfer_id: expect.any(String) as string }]);
    expect(w.awx.transfers).toHaveLength(1);
    // Adopted before its signed payment ran, and the stop still on: at the bank, not "not started" and not "stopped".
    expect((await shown(w, p)).again).toEqual({ state: "at_bank" });
  }, 60_000);

  it("its approval key revoked after the copy: it is still looked up, not sent back as unpaid", async () => {
    const { w, id, p, copy } = await paidAfterCopy();
    // As cloud/src/keylog/revocations.ts keeps it, which a restore does not take back.
    const key = (w.db().prepare("SELECT credential_id FROM passkeys").get() as { credential_id: string }).credential_id;
    await w.c.env.sql.exec("CREATE TABLE IF NOT EXISTS approval_key_revocations (tenant_id TEXT NOT NULL, credential_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('passkey', 'pq_leg')), revoked_at TEXT NOT NULL, PRIMARY KEY (tenant_id, credential_id))");
    await w.c.env.sql.run("INSERT INTO approval_key_revocations (tenant_id, credential_id, kind, revoked_at) VALUES (?, ?, 'passkey', ?)", [w.t.id, key, new Date().toISOString()]);
    w.restore(copy);
    expect(await shown(w, p)).toMatchObject({ status: "APPROVED", again: { state: "unknown" } });
    expect((await pay(w, id, false)).status).toBe(409);
    await reconcile(w);
    expect(rows(w, p)).toEqual([{ status: "PAID", transfer_id: expect.any(String) as string }]);
    expect(w.awx.transfers).toHaveLength(1);
  }, 60_000);
});
