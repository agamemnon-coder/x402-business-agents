// A key that stops while a FAILED payment's payout may already have gone out (money-path review, 2 Dec, should-fix 3).
// A lost Airwallex answer finishes a payment FAILED with its payout row still SUBMITTING: the transfer may exist at the
// bank. Such a payment is treated like one that is EXECUTING: revoking the key that signed it does not close it
// (voidSignedBy leaves it FAILED, never NEEDS_REAPPROVAL), and the live signer check does not stop its retry from
// adopting exactly that payout. It never lets the stopped key's signature send anything again: with nothing found at
// the bank, the retry refuses to resend. A FAILED payment with no payout row, or only a CANCELLED one, is still closed.
// (A person erased: their key's label is erased too, so its enrolment seal no longer verifies and a retry refuses; the
// reconciliation, which adopts on the signed terms' hash, adopts it.)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, endorsementChallenge, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import type { FakeAirwallex } from "../src/redteam/airwallex.js";
import { approvalSignatureRefusal, payoutUnderWay } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const RP = "engine.test";
const ORIGIN = `https://${RP}`;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return {
    put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; },
    get: (path) => { const b = kept.get(path); if (!b) throw new Error(`no document at ${path}`); return b; },
  };
}

interface World { db: DB; host: EngineHost; bank: FakeAirwallex; phone: FakeAuthenticator; safe: FakeAuthenticator; counter: number }

async function world(): Promise<World> {
  const db = openDb(":memory:");
  useDocStore(db, memoryDocs());
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store);
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: RP, origin: ORIGIN },
    company: { name: "Lost Answer Co", lang: "en" }, vault: null, feed: null });
  const w: World = { db, host, bank, phone: new FakeAuthenticator(), safe: new FakeAuthenticator(), counter: 0 };
  const s = await host.passkeyStart();
  await host.passkeyFinish({ code: s.code, credential: w.phone.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), label: "Carla CFO", person: "u_carla" });
  // Her second key (a security key in the company safe), vouched for by the phone, so the phone can be dropped.
  const t = await host.passkeyStart(undefined, { person: "u_carla" });
  const credential = w.safe.register({ challenge: t.challenge, origin: ORIGIN, rpId: RP });
  const endorsement = w.phone.sign({ challenge: endorsementChallenge(w.safe.credentialId, w.safe.spkiSha256), origin: ORIGIN, rpId: RP, counter: ++w.counter });
  const added = await host.passkeyFinish({ code: t.code, credential, label: "Carla CFO", person: "u_carla", endorsement, coolingOffMs: 0 });
  expect(added).toMatchObject({ ok: true });
  return w;
}
/** Her phone is lost: she drops it (revoked), keeping the key in the safe. */
const dropPhone = (w: World) => w.host.revokeKey({ credential_id: w.phone.credentialId, by: "u_carla", mode: "own" });
const atAirwallex = { include: () => true };

async function proposed(w: World) {
  await w.host.seed();
  const up = await w.host.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
  const p = await w.host.propose(up.invoice!.id);
  if (!p.ok) throw new Error(p.reason);
  return p.proposal;
}
const sign = (w: World, p: { id: string; terms_sha256: string; challenge: string }, more: { hold?: boolean } = {}) =>
  ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: w.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++w.counter }), ...more });

const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const events = (db: DB, event: string) => (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ?").get(event) as { n: number }).n;
const payouts = (db: DB) => db.prepare("SELECT status, transfer_id IS NOT NULL AS adopted FROM transfers").all() as { status: string; adopted: number }[];

/** Approved and sent: Airwallex makes the transfer, its answer is lost and its list lags, so the payment finishes FAILED. */
async function lostAnswer(w: World, opts: { made: boolean }) {
  const bank = w.bank as unknown as { createTransfer: (t: unknown) => Promise<unknown>; findTransferByRequestId: (r: string) => Promise<unknown> };
  const make = bank.createTransfer.bind(w.bank), find = bank.findTransferByRequestId.bind(w.bank);
  let lag = true;
  bank.createTransfer = async (t) => { if (opts.made) await make(t); throw new AirwallexAmbiguous("/api/v1/transfers/create", new Error("socket hang up")); };
  bank.findTransferByRequestId = async (r) => (lag ? undefined : find(r));
  const p = await proposed(w);
  await w.host.approve(sign(w, p));
  bank.createTransfer = make;
  lag = false;
  expect(statusOf(w.db, p.id)).toBe("FAILED");
  expect(payouts(w.db)).toEqual([{ status: "SUBMITTING", adopted: 0 }]);
  expect(w.bank.transfers).toHaveLength(opts.made ? 1 : 0);
  return p;
}

describe("a FAILED payment whose payout may have gone out, once the key that signed it stops", () => {
  it("stays FAILED (not NEEDS_REAPPROVAL); the retry adopts exactly that payout once and sends nothing", async () => {
    const w = await world();
    const p = await lostAnswer(w, { made: true });
    expect((w.db.prepare("SELECT kind FROM proposals WHERE proposal_id = ?").get(p.id) as { kind: string }).kind).toBe("invoice_payment");
    expect(payoutUnderWay(w.db, p.id)).not.toBeNull();

    expect(await dropPhone(w)).toMatchObject({ ok: true, voided: [] });
    expect(statusOf(w.db, p.id)).toBe("FAILED");
    expect(events(w.db, "proposal.needs_reapproval")).toBe(0);
    // The live signer check does not stop the retry of exactly this payout.
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();

    const sent = w.bank.transfers.length;
    expect((await w.host.retry(p.id)).status).toBe("retried");
    expect(statusOf(w.db, p.id)).toBe("EXECUTED");
    expect(events(w.db, "transfer.adopted")).toBe(1);
    expect(w.bank.transfers).toHaveLength(sent);
    expect(payouts(w.db)).toEqual([expect.objectContaining({ adopted: 1 })]);
    // Once only: nothing is left to retry, nothing adopted again.
    expect((await w.host.retry(p.id)).status).toBe("nothing_to_retry");
    expect(events(w.db, "transfer.adopted")).toBe(1);
    expect(w.bank.transfers).toHaveLength(sent);
  });

  it("refused: nothing at the bank under its request id, the stopped key's signature sends nothing again", async () => {
    const w = await world();
    const p = await lostAnswer(w, { made: false });
    expect(await dropPhone(w)).toMatchObject({ ok: true, voided: [] });
    expect(statusOf(w.db, p.id)).toBe("FAILED");
    expect((await w.host.retry(p.id)).message).toMatch(/FAILED/);
    const failed = w.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'proposal.failed' AND subject = ? ORDER BY seq DESC LIMIT 1").get(p.id) as { payload_json: string };
    expect(JSON.parse(failed.payload_json)).toMatchObject({ error: expect.stringMatching(/approval key that signed .* stopped since .*revoked.*nothing is sent again/) as string });
    expect(w.bank.transfers).toHaveLength(0);
    expect(payouts(w.db)).toEqual([{ status: "SUBMITTING", adopted: 0 }]);
    expect(events(w.db, "proposal.executed")).toBe(0);
  });

  it("its person erased: stays FAILED, and the hourly reconciliation adopts exactly that payout once, sending nothing", async () => {
    const w = await world();
    const p = await lostAnswer(w, { made: true });
    expect(await w.host.forgetPasskey("u_carla")).toEqual({ revoked: 2 });
    expect(statusOf(w.db, p.id)).toBe("FAILED");
    expect(events(w.db, "proposal.needs_reapproval")).toBe(0);
    const out = await w.host.reconcile(w.bank, atAirwallex.include);
    expect(out.adopted).toEqual([expect.objectContaining({ outcome: "adopted" })]);
    expect(events(w.db, "transfer.adopted")).toBe(1);
    expect((await w.host.reconcile(w.bank, atAirwallex.include)).adopted).toEqual([]);
    expect(events(w.db, "transfer.adopted")).toBe(1);
    expect(w.bank.transfers).toHaveLength(1);
    expect(statusOf(w.db, p.id)).toBe("FAILED");
  });
});

describe("a FAILED payment whose payout never went out is still closed when its key stops", () => {
  /** Approved (held, so not run), then FAILED before anything was paid. */
  async function failedBeforePaying(w: World) {
    const p = await proposed(w);
    expect((await w.host.approve(sign(w, p, { hold: true }))).held).toBe(true);
    w.db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(p.id);
    return p;
  }

  it("with no payout row: NEEDS_REAPPROVAL, and the guard refuses it", async () => {
    const w = await world();
    const p = await failedBeforePaying(w);
    expect(payoutUnderWay(w.db, p.id)).toBeNull();
    // While it is FAILED with nothing out, the live signer check refuses it once the key stopped.
    w.db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(w.phone.credentialId);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/revoked/);
    w.db.prepare("UPDATE passkeys SET status = 'ACTIVE' WHERE credential_id = ?").run(w.phone.credentialId);
    expect(await dropPhone(w)).toMatchObject({ ok: true, voided: [p.id] });
    expect(statusOf(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
    expect((await w.host.retry(p.id)).status).toBe("nothing_to_retry");
    expect(w.bank.transfers).toHaveLength(0);
  });

  it("with only a CANCELLED payout row: NEEDS_REAPPROVAL", async () => {
    const w = await world();
    const p = await failedBeforePaying(w);
    const t = JSON.parse((w.db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(p.id) as { terms_json: string }).terms_json) as { transfer_request_id: string; invoice_no: string; amount: string };
    w.db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, 'EUR', 'SWIFT', '20.00', 'CANCELLED', ?, ?)")
      .run(t.transfer_request_id, t.invoice_no, t.amount, p.terms_sha256, new Date().toISOString());
    expect(payoutUnderWay(w.db, p.id)).toBeNull();
    expect(await dropPhone(w)).toMatchObject({ ok: true, voided: [p.id] });
    expect(statusOf(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
  });
});
