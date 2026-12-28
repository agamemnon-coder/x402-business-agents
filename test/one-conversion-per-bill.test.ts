// One conversion per bill (24 Dec 2026; src/policy/conversions.ts). A conversion that was sent to the bank and whose
// answer never came may have been made. Until the bank has answered for its own request id, nothing more is converted
// for that bill, whatever closed the payment it belonged to: not by a new plan, a new proposal or an execution. The
// answer is asked read only by the ordinary sync once that payment's time is over, without its signature.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AirwallexAmbiguous, AirwallexError } from "../src/airwallex/client.js";
import { useDocStore } from "../src/ap/docStore.js";
import { noteCollects } from "../src/policy/debitHold.js";
import { releaseDirectDebit } from "../src/ap/inbox.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, endorsementChallenge, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { releaseStuckHold } from "../src/finance/stuckHolds.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { closeAsStale } from "../src/policy/approvals.js";
import { latestNotice } from "../src/policy/debitHold.js";
import type { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const RP = "engine.test", ORIGIN = `https://${RP}`;
/** Another bill of the same supplier, small enough to be paid in euros without a conversion. */
const SMALL = EN.replace(/BTX-2026-21/g, "BTX-2026-22").replace("1,554.62", "100.00").replace("295.38", "19.00").replace("1,850.00", "119.00").replace("2 November", "3 November").replace("16 November", "17 November");
/** The same bill sent again: another file, the same number. */
const COPY = `${EN}\nReminder: this is a copy of our earlier invoice.`;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

type Bank = Record<"createConversion" | "findConversionByRequestId" | "findTransferByRequestIdStrict", (a: unknown) => Promise<unknown>>;
interface World { db: DB; host: EngineHost; bank: FakeAirwallex; phone: FakeAuthenticator; key: FakeAuthenticator; invoice: string }
const signed = new Map<FakeAuthenticator, number>();
const sign = (key: FakeAuthenticator, challenge: string) => { const n = (signed.get(key) ?? 0) + 1; signed.set(key, n); return key.sign({ challenge, origin: ORIGIN, rpId: RP, counter: n }); };

/** Carla the CFO with two approval keys, and one bill that needs a conversion from dollars. */
async function world(): Promise<World> {
  const db = openDb(":memory:"), kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, bytes) => { kept.set(sha, Buffer.from(bytes)); return sha; }, get: (p) => kept.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store);
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: RP, origin: ORIGIN }, company: { name: "Once Co", lang: "en" }, vault: null, feed: null });
  const phone = new FakeAuthenticator(), key = new FakeAuthenticator("platform", { deviceBound: true });
  for (const [k, by] of [[phone, null], [key, phone]] as const) {
    const s = await host.passkeyStart(undefined, by ? { person: "u_carla" } : undefined);
    expect(await host.passkeyFinish({ code: s.code, credential: k.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), label: "Carla CFO", person: "u_carla", coolingOffMs: 0,
      ...(by ? { endorsement: sign(by, endorsementChallenge(k.credentialId, k.spkiSha256)) } : {}) })).toMatchObject({ ok: true });
  }
  await host.seed();
  return { db, host, bank, phone, key, invoice: await upload(host, EN) };
}
async function upload(host: EngineHost, text: string): Promise<string> { return (await host.upload({ bytes: await pdfOf(text), filename: "bill.pdf" })).invoice!.id; }
const ask = async (w: World, invoice = w.invoice) => { const p = await w.host.propose(invoice); if (!p.ok) throw new Error(p.reason); return p.proposal; };
const approve = (w: World, key: FakeAuthenticator, p: { id: string; terms_sha256: string }) => w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: sign(key, challengeFor(p.terms_sha256)) });
const statusOf = (w: World, id: string) => (w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const bill = (w: World, id = w.invoice) => w.db.prepare("SELECT status, findings_json AS findings FROM ap_invoices WHERE id = ?").get(id) as { status: string; findings: string };
const conversionOf = (w: World, id: string) => (JSON.parse((w.db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as { conversion: { request_id: string; valid_to: string } | null }).conversion;
const hold = (w: World, id: string) => (w.db.prepare("SELECT status FROM payout_reservations WHERE key = ?").get(conversionOf(w, id)!.request_id) as { status: string } | undefined)?.status;
const later = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));
const HOURS = 3600_000;
const at = (w: World) => [w.bank.conversions.length, w.bank.transfers.length];

/** Runs `fn` while the bank answers one kind of call with an error, as it does when it is down. */
async function down(w: World, call: keyof Bank, fn: () => Promise<unknown>, e: () => Error = () => new AirwallexError(500, "internal_error", {}, "/fx/conversions")): Promise<void> {
  const bank = w.bank as unknown as Bank, was = bank[call];
  bank[call] = async () => { throw e(); };
  try { await fn(); } finally { bank[call] = was; }
}
/** A payment whose conversion got no answer: the bank made it, or (`made` false) never got it. */
async function lost(w: World, made = true, key = w.phone) {
  const p = await ask(w), bank = w.bank as unknown as Bank, was = bank.createConversion.bind(w.bank);
  expect(conversionOf(w, p.id)).not.toBeNull();
  bank.createConversion = async (c) => { if (made) await was(c); throw new AirwallexAmbiguous("/fx/conversions/create", new Error("socket hang up")); };
  await approve(w, key, p);
  bank.createConversion = was;
  expect([statusOf(w, p.id), hold(w, p.id), ...at(w)]).toEqual(["FAILED", "HELD", made ? 1 : 0, 0]);
  return p;
}

describe("a retry whose look-up fails", () => {
  it.each([["the look-up of the bill's later payouts", "findTransferByRequestIdStrict"], ["the look-up of the conversion itself", "findConversionByRequestId"]] as const)("%s: the conversion stays held, the bill waits, and a later retry adopts the one conversion", async (_n, call) => {
    const w = await world(), p = await lost(w);
    await down(w, call, () => w.host.retry(p.id));
    await w.host.sync();
    expect([statusOf(w, p.id), hold(w, p.id), bill(w).status]).toEqual(["FAILED", "HELD", "waiting_cfo"]);
    await w.host.retry(p.id);
    expect([statusOf(w, p.id), hold(w, p.id), bill(w).status, ...at(w)]).toEqual(["EXECUTED", "RELEASED", "paid", 1, 1]);
  });

  it("a conversion the bank refused outright is known not to be made: its money is free at once and the bill is payable", async () => {
    const w = await world(), p = await ask(w);
    await down(w, "createConversion", () => approve(w, w.phone, p), () => new AirwallexError(403, "forbidden", {}, "/fx/conversions/create"));
    expect([hold(w, p.id), bill(w).status]).toEqual(["RELEASED", "ready"]);
    const again = await ask(w);
    await approve(w, w.phone, again);
    expect([bill(w).status, ...at(w)]).toEqual(["paid", 1, 1]);
  });

  it("an answer that says neither yes nor no is no refusal", async () => {
    const w = await world(), p = await ask(w);
    await down(w, "createConversion", () => approve(w, w.phone, p), () => new Error("amount finer than a cent"));
    expect([statusOf(w, p.id), hold(w, p.id), bill(w).status]).toEqual(["FAILED", "HELD", "waiting_cfo"]);
  });
});

describe("whatever closes the payment", () => {
  it("a second copy of the bill whose collection notice is released: the bill is not converted again", async () => {
    const w = await world(), p = await lost(w);
    const copy = await upload(w.host, COPY);
    expect(bill(w, copy).status).toBe("blocked");
    noteCollects(w.db, (w.db.prepare("SELECT doc_sha256 AS d FROM ap_invoices WHERE id = ?").get(copy) as { d: string }).d, { from: "mail", says: "we collect this amount by direct debit" }, "m-1", new Date());
    await releaseDirectDebit(w.db, { now: () => new Date() }, copy, { by: "Carla CFO", note: "called the supplier: they do not collect it", actor: "human", notice: latestNotice(w.db, copy) });
    await w.host.sync();
    expect([statusOf(w, p.id), bill(w).status, hold(w, p.id)]).toEqual(["FAILED", "waiting_cfo", "HELD"]);
    // What the CFO signed before that notice was known is not paid on: "try again" does not run it.
    await w.host.retry(p.id);
    expect(at(w)).toEqual([1, 0]);
    later(24 * HOURS);
    await w.host.sync();
    const again = await ask(w);
    await approve(w, w.phone, again);
    expect([bill(w).status, ...at(w)]).toEqual(["paid", 1, 1]);
  });

  it("closed by hand and offered again: no plan converts while the conversion is not answered", async () => {
    const w = await world(), p = await lost(w);
    expect(closeAsStale(w.db, p.id, { error: "closed by some other way" }, {}, new Date())).toBe(true);
    w.db.prepare("UPDATE ap_invoices SET status = 'ready', proposal_id = NULL WHERE id = ?").run(w.invoice);
    // The converted euros went elsewhere: a plan would convert once more.
    const made = w.bank.conversions[0]!.buyAmountCents;
    w.bank.bal.EUR.availableCents -= made;
    await down(w, "findConversionByRequestId", async () => {
      expect(await w.host.propose(w.invoice)).toMatchObject({ ok: false, reason: expect.stringMatching(/conversion.*answer.*nothing more is converted for this bill/) as string });
    });
    w.bank.bal.EUR.availableCents += made;
    expect(at(w)).toEqual([1, 0]);
    // The bank answers: the bill is paid from the euros it has bought already.
    const again = await ask(w);
    expect(conversionOf(w, again.id)).toBeNull();
    await approve(w, w.phone, again);
    expect([bill(w).status, ...at(w)]).toEqual(["paid", 1, 1]);
  });

  it("a payment signed before that converts nothing either: the execution refuses it", async () => {
    const w = await world(), p = await lost(w);
    closeAsStale(w.db, p.id, { error: "closed by some other way" }, {}, new Date());
    w.db.prepare("UPDATE ap_invoices SET status = 'ready', proposal_id = NULL WHERE id = ?").run(w.invoice);
    // The bank made no more euros than it said: the second plan would convert too.
    w.bank.bal.EUR.availableCents -= w.bank.conversions[0]!.buyAmountCents;
    const step = w.db.prepare("UPDATE money_steps SET detail_json = ? WHERE action_id = ? AND step = 'conversion'");
    step.run(JSON.stringify({ nothing_converted: "a test hides it" }), p.id);
    const second = await ask(w);
    expect(conversionOf(w, second.id)).not.toBeNull();
    step.run(null, p.id);
    await approve(w, w.phone, second);
    expect(statusOf(w, second.id)).not.toBe("EXECUTED");
    expect(at(w)).toEqual([1, 0]);
  });
});

describe("the answer, asked by the ordinary sync once the payment's time is over", () => {
  it("found, though its key was revoked: recorded, its dollars free, and the bill is paid from the converted euros", async () => {
    const w = await world(), p = await lost(w);
    expect(await w.host.revokeKey({ credential_id: w.phone.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true, voided: [] });
    await w.host.sync();
    expect([statusOf(w, p.id), bill(w).status]).toEqual(["FAILED", "waiting_cfo"]);
    later(24 * HOURS);
    await w.host.sync();
    expect([statusOf(w, p.id), bill(w).status, hold(w, p.id)]).toEqual(["NEEDS_REAPPROVAL", "ready", "RELEASED"]);
    expect(w.db.prepare("SELECT conversion_id, status FROM fx_conversions").all()).toEqual([{ conversion_id: w.bank.conversions[0]!.conversionId, status: "SETTLED" }]);
    const again = await ask(w);
    expect(conversionOf(w, again.id)).toBeNull();
    await approve(w, w.key, again);
    expect([bill(w).status, ...at(w)]).toEqual(["paid", 1, 1]);
  });

  it("nothing found: not believed while the quote still counts, and after it the dollars are free and the bill is payable", async () => {
    const w = await world(), p = await lost(w, false);
    vi.setSystemTime(new Date(Date.parse(conversionOf(w, p.id)!.valid_to) - 10_000));
    await w.host.sync();
    expect([hold(w, p.id), bill(w).status]).toEqual(["HELD", "waiting_cfo"]);
    later(5 * 60_000);
    await w.host.sync();
    expect([statusOf(w, p.id), hold(w, p.id), bill(w).status]).toEqual(["NEEDS_REAPPROVAL", "RELEASED", "ready"]);
    const again = await ask(w);
    await approve(w, w.phone, again);
    expect([bill(w).status, ...at(w)]).toEqual(["paid", 1, 1]);
  });

  it("no answer for good: nothing is planned, a person reads why in plain words, and another bill is paid", async () => {
    const w = await world(), p = await lost(w);
    later(24 * HOURS);
    await down(w, "findConversionByRequestId", async () => {
      await w.host.sync();
      await w.host.sync();
      expect([statusOf(w, p.id), hold(w, p.id), bill(w).status]).toEqual(["FAILED", "HELD", "waiting_cfo"]);
      const said = (JSON.parse(bill(w).findings) as { code: string; detail: string }[]).filter((f) => f.code === "conversion_unanswered");
      expect(said).toEqual([expect.objectContaining({ detail: expect.stringMatching(/its answer never came.*HTTP 500/) as string })]);
      expect(await w.host.propose(w.invoice)).toMatchObject({ ok: false, reason: expect.stringContaining("its answer never came") as string });
      const small = await upload(w.host, SMALL), other = await ask(w, small);
      await approve(w, w.phone, other);
      expect(bill(w, small).status).toBe("paid");
    });
    expect(w.bank.conversions).toHaveLength(1);
    // The words go once the bank has answered.
    await w.host.sync();
    expect(bill(w)).toMatchObject({ status: "ready", findings: expect.not.stringContaining("conversion_unanswered") as string });
  });

  it("found but its euros are not in yet: they are waited for, not bought twice", async () => {
    const w = await world();
    await lost(w);
    const made = w.bank.conversions[0]!;
    made.status = "SCHEDULED";
    w.bank.bal.EUR.availableCents -= made.buyAmountCents;
    later(24 * HOURS);
    await w.host.sync();
    expect(bill(w).status).toBe("ready");
    expect(await w.host.propose(w.invoice)).toMatchObject({ ok: false, reason: expect.stringMatching(/bought for this bill.*not in yet/) as string });
    made.status = "SETTLED";
    w.bank.bal.EUR.availableCents += made.buyAmountCents;
    const again = await ask(w);
    await approve(w, w.phone, again);
    expect([bill(w).status, ...at(w)]).toEqual(["paid", 1, 1]);
  });
});

it("a person who releases the stuck hold gets the same rule: not while the quote still counts, and then it is answered", async () => {
  const w = await world(), p = await lost(w, false), key = conversionOf(w, p.id)!.request_id;
  w.db.prepare("UPDATE payout_reservations SET updated_at = '2026-11-10T07:00:00.000Z' WHERE key = ?").run(key);
  const none = { transfer: async () => undefined, conversion: async () => undefined };
  expect(await releaseStuckHold(w.db, key, none, new Date())).toMatchObject({ released: false, reason: expect.stringContaining("may still be made") as string });
  later(HOURS);
  expect(await releaseStuckHold(w.db, key, none, new Date())).toMatchObject({ released: true });
  await down(w, "findConversionByRequestId", () => w.host.sync());
  expect(bill(w).status).toBe("ready");
});
