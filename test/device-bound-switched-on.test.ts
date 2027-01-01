// approval.device_bound switched on while payments a synced key signed have not begun (24 Dec 2026; src/policy/sendBack.ts).
// The execution guard refuses such a payment from then on, so it goes back in the transaction that switches the setting
// (NEEDS_REAPPROVAL, with the reason), as when a key is revoked, and the CFO signs a new request with a device-bound
// key. Before, it stood APPROVED, unable to run or be signed again, until someone cancelled it or its terms expired. Left alone: what a
// device-bound key signed, a payment that is executing, and a FAILED one whose payout may be out.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { NL_EXACT } from "../cloud/src/consoleNl.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { useDocStore } from "../src/ap/docStore.js";
import { syncPayments } from "../src/ap/pay.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, endorsementChallenge, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { processAssertion } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { beginExecution } from "../src/policy/approvals.js";
import { deviceBoundOn, NOT_DEVICE_BOUND } from "../src/policy/deviceBound.js";
import { LAST_DEVICE_BOUND_KEY, NO_DEVICE_BOUND_KEY, SYNCED_VOUCHES_NOT } from "../src/policy/deviceBoundWords.js";
import { approvalSignatureRefusal } from "../src/policy/signedApproval.js";
import type { FakeAirwallex } from "../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

/** A second bill of the same supplier. */
const SECOND = EN.replace(/BTX-2026-21/g, "BTX-2026-22").replace("1,554.62", "1,000.00").replace("295.38", "190.00").replace("1,850.00", "1,190.00").replace("2 November", "3 November").replace("16 November", "17 November");
const RP = "engine.test", ORIGIN = `https://${RP}`;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

interface World { db: DB; host: EngineHost; bank: FakeAirwallex; synced: FakeAuthenticator; bound: FakeAuthenticator; invoice: string }
const signed = new Map<FakeAuthenticator, number>();
const sign = (key: FakeAuthenticator, challenge: string) => { const n = (signed.get(key) ?? 0) + 1; signed.set(key, n); return key.sign({ challenge, origin: ORIGIN, rpId: RP, counter: n }); };

/** Carla the CFO: a synced passkey (her phone) and a device-bound key beside it; one bill, not yet asked for. */
async function world(): Promise<World> {
  const db = openDb(":memory:"), kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, bytes) => { kept.set(sha, Buffer.from(bytes)); return sha; }, get: (p) => kept.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store);
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: RP, origin: ORIGIN }, company: { name: "Device Co", lang: "en" }, vault: null, feed: null });
  const synced = new FakeAuthenticator(), bound = new FakeAuthenticator("platform", { deviceBound: true });
  for (const [key, by] of [[synced, null], [bound, synced]] as const) {
    const s = await host.passkeyStart(undefined, by ? { person: "u_carla" } : undefined);
    const out = await host.passkeyFinish({ code: s.code, credential: key.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), label: "Carla CFO", person: "u_carla", coolingOffMs: 0,
      ...(by ? { endorsement: sign(by, endorsementChallenge(key.credentialId, key.spkiSha256)) } : {}) });
    expect(out).toMatchObject({ ok: true });
  }
  await host.seed();
  const invoice = (await host.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" })).invoice!.id;
  return { db, host, bank, synced, bound, invoice };
}
const set = (w: World, key: string, value: string) => w.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, '') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
const ask = async (w: World) => { const p = await w.host.propose(w.invoice); if (!p.ok) throw new Error(p.reason); return p.proposal; };
const approve = (w: World, key: FakeAuthenticator, p: { id: string; terms_sha256: string }) => w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: sign(key, challengeFor(p.terms_sha256)) });
const statusOf = (w: World, id: string) => (w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const sentBack = (w: World) => (w.db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = 'proposal.needs_reapproval' ORDER BY seq").all() as { subject: string; payload_json: string }[]).map((r) => ({ id: r.subject, ...(JSON.parse(r.payload_json) as { from: string; error: string; key_stopped: string }) }));
/** The CFO switches the setting with this key's passkey signature, as a policy change. */
async function switchTo(w: World, to: "on" | "off", key: FakeAuthenticator) {
  const p = proposePolicyChange(w.db, { changes: [{ key: "approval.device_bound", to }], reason: "Approval keys stay on their device" }, "human");
  expect((await approve(w, key, { id: p.proposal_id, terms_sha256: p.terms_sha256 })).status).toBe("approved");
  expect(statusOf(w, p.proposal_id)).toBe("EXECUTED");
  return p.proposal_id;
}

describe("switching on device-bound approval keys", () => {
  it("a resend of the signature of a payment that went back is not answered as approved", async () => {
    const w = await world();
    set(w, "approval.cooldown_minutes", "10");
    const p = await ask(w), credential = sign(w.synced, challengeFor(p.terms_sha256));
    expect((await w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential })).status).toBe("approved");
    const resend = () => processAssertion(w.db, { ticket: "r-1", kind: "assertion", proposal_id: p.id, body: JSON.stringify({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential }), received_at: new Date().toISOString() });
    expect(await resend()).toMatchObject({ status: "already", ack: "approved" });
    await switchTo(w, "on", w.bound);
    expect(await resend()).toMatchObject({ status: "already", ack: "already", message: expect.stringContaining("NEEDS_REAPPROVAL") as string });
    expect(w.bank.transfers).toHaveLength(0);
  });

  it("sends back a payment a synced key approved that waits in the cancel window; the CFO signs it again with a device-bound key and it is paid once", async () => {
    const w = await world();
    set(w, "approval.cooldown_minutes", "10");
    const p = await ask(w);
    expect((await approve(w, w.synced, p)).status).toBe("approved");
    // The synced key itself signs the change (it tightens): that signature stands for what it already did.
    const change = await switchTo(w, "on", w.synced);
    expect(statusOf(w, p.id)).toBe("NEEDS_REAPPROVAL");
    expect(sentBack(w)).toEqual([expect.objectContaining({ id: p.id, from: "APPROVED", key_stopped: expect.stringContaining("approval.device_bound") as string, error: expect.stringMatching(/signed by a synced passkey.*a device-bound key signs it again/) as string })]);
    expect(approvalSignatureRefusal(w.db, change)).toBeNull();

    const again = await ask(w);
    expect(again.id).not.toBe(p.id);
    expect(await approve(w, w.synced, again)).toMatchObject({ status: "refused", message: NOT_DEVICE_BOUND });
    set(w, "approval.cooldown_minutes", "0");
    expect((await approve(w, w.bound, again)).status).toBe("approved");
    expect(statusOf(w, again.id)).toBe("EXECUTED");
    expect((await w.host.retry(p.id)).status).toBe("nothing_to_retry");
    expect(w.bank.transfers).toHaveLength(1);
  });

  it("sends back a first signature of two that still waits: with a second person's it could never run", async () => {
    const w = await world();
    set(w, "approval.four_eyes_eur", "1.00");
    const p = await ask(w);
    expect((await approve(w, w.synced, p)).status).toBe("cosigned");
    await switchTo(w, "on", w.bound);
    expect(statusOf(w, p.id)).toBe("NEEDS_REAPPROVAL");
    expect(sentBack(w)).toEqual([expect.objectContaining({ id: p.id, from: "PENDING_APPROVAL" })]);
  });

  it("sends back what a synced key signed with its flag off: its enrolment says synced", async () => {
    const w = await world();
    set(w, "approval.cooldown_minutes", "10");
    const p = await ask(w), n = (signed.get(w.synced) ?? 0) + 1;
    signed.set(w.synced, n);
    expect((await w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: w.synced.sign({ challenge: challengeFor(p.terms_sha256), origin: ORIGIN, rpId: RP, counter: n, backupEligible: false }) })).status).toBe("approved");
    await switchTo(w, "on", w.bound);
    expect(statusOf(w, p.id)).toBe("NEEDS_REAPPROVAL");
  });

  // Left with its signature: whether it still runs is the v3 terms gate's (as after any tightened approval rule), not this one's.
  it("leaves what a device-bound key approved, and a request nobody signed yet", async () => {
    const w = await world();
    set(w, "approval.cooldown_minutes", "10");
    const p = await ask(w);
    expect((await approve(w, w.bound, p)).status).toBe("approved");
    const open = proposePolicyChange(w.db, { changes: [{ key: "approval.cooldown_minutes", to: "30" }], reason: "waits" }, "human");
    await switchTo(w, "on", w.synced);
    expect([statusOf(w, p.id), statusOf(w, open.proposal_id)]).toEqual(["APPROVED", "PENDING_APPROVAL"]);
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
    expect(sentBack(w)).toEqual([]);
  });

  it("switching it off, or changing something else, sends nothing back", async () => {
    const w = await world();
    set(w, "approval.cooldown_minutes", "10");
    set(w, "approval.device_bound", "on");
    await switchTo(w, "off", w.bound);
    const p = await ask(w);
    expect((await approve(w, w.synced, p)).status).toBe("approved");
    const other = proposePolicyChange(w.db, { changes: [{ key: "approval.cooldown_minutes", to: "30" }], reason: "longer" }, "human");
    expect((await approve(w, w.synced, { id: other.proposal_id, terms_sha256: other.terms_sha256 })).status).toBe("approved");
    expect(statusOf(w, p.id)).toBe("APPROVED");
    expect(sentBack(w)).toEqual([]);
  });

  it("leaves a payment that is executing", async () => {
    const w = await world();
    set(w, "approval.cooldown_minutes", "10");
    const p = await ask(w);
    expect((await approve(w, w.synced, p)).status).toBe("approved");
    vi.setSystemTime(new Date("2026-11-10T09:11:00Z"));
    beginExecution(w.db, p.id, () => {}, new Date());
    await switchTo(w, "on", w.bound);
    expect(statusOf(w, p.id)).toBe("EXECUTING");
    expect(sentBack(w)).toEqual([]);
  });

  it("leaves a FAILED one whose payout may be out: the reconciliation adopts exactly that payout and nothing is sent", async () => {
    const w = await world(), p = await ask(w);
    const bank = w.bank as unknown as { createTransfer: (t: unknown) => Promise<unknown>; findTransferByRequestId: (r: string) => Promise<unknown> };
    const make = bank.createTransfer.bind(w.bank), find = bank.findTransferByRequestId.bind(w.bank);
    // The bank makes the transfer; its answer is lost and its list lags.
    bank.createTransfer = async (t) => { await make(t); throw new AirwallexAmbiguous("/api/v1/transfers/create", new Error("socket hang up")); };
    bank.findTransferByRequestId = async () => undefined;
    await approve(w, w.synced, p);
    bank.createTransfer = make; bank.findTransferByRequestId = find;
    expect(statusOf(w, p.id)).toBe("FAILED");
    await switchTo(w, "on", w.bound);
    expect(statusOf(w, p.id)).toBe("FAILED");
    expect(sentBack(w)).toEqual([]);
    // Its retry is refused: the terms were filed under the looser rules (src/policy/termsV3.ts). The hourly reconciliation adopts.
    await w.host.retry(p.id);
    expect(statusOf(w, p.id)).toBe("FAILED");
    expect((await w.host.reconcile(w.bank, () => true)).adopted).toEqual([expect.objectContaining({ outcome: "adopted" })]);
    expect((await w.host.reconcile(w.bank, () => true)).adopted).toEqual([]);
    expect(w.bank.transfers).toHaveLength(1);
  });

  it("is one transaction with the change: a change that cannot be applied sends nothing back", async () => {
    const w = await world();
    set(w, "approval.cooldown_minutes", "10");
    const p = await ask(w);
    expect((await approve(w, w.synced, p)).status).toBe("approved");
    const change = proposePolicyChange(w.db, { changes: [{ key: "approval.device_bound", to: "on" }], reason: "never signed" }, "human");
    expect(() => executePolicyChange(w.db, change.proposal_id)).toThrow();
    expect(statusOf(w, p.id)).toBe("APPROVED");
    expect(sentBack(w)).toEqual([]);
  });
});

/** The bank makes the conversion and its answer is lost: FAILED, nothing paid, its dollars still held for that conversion. */
async function loseTheConversion(w: World, run: () => Promise<unknown>) {
  const bank = w.bank as unknown as { createConversion: (c: unknown) => Promise<unknown> };
  const make = bank.createConversion.bind(w.bank);
  bank.createConversion = async (c) => { await make(c); throw new AirwallexAmbiguous("/api/v1/fx/conversions/create", new Error("socket hang up")); };
  await run();
  bank.createConversion = make;
  expect(w.bank.conversions.length).toBeGreaterThan(0);
  expect(w.bank.transfers).toHaveLength(0);
}
const invoiceStatus = (w: World, id: string) => (w.db.prepare("SELECT status FROM ap_invoices WHERE id = ?").get(id) as { status: string }).status;
const sync = (w: World, now = new Date(), asks = false) => syncPayments(w.db, { now: () => now, ...(asks ? { rail: w.bank } : {}) });
const switchOn = (w: World) => switchTo(w, "on", w.bound);
/** Her phone is lost: she drops the key on it and keeps the device-bound one. */
const revoke = async (w: World) => { expect(await w.host.revokeKey({ credential_id: w.synced.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true, voided: [] }); };

describe.each([["the setting is switched on", switchOn], ["the key is revoked", revoke]] as const)("a FAILED payment whose conversion may be made at the bank, when %s", (_name, stop) => {
  it("stays as it is: its invoice is not offered again before its time, and there is one conversion at the bank", async () => {
    const w = await world(), p = await ask(w);
    await loseTheConversion(w, () => approve(w, w.synced, p));
    expect(statusOf(w, p.id)).toBe("FAILED");
    await stop(w);
    await sync(w);
    expect([statusOf(w, p.id), invoiceStatus(w, w.invoice)]).toEqual(["FAILED", "waiting_cfo"]);
    expect(await w.host.propose(w.invoice)).toMatchObject({ ok: false });
    await w.host.retry(p.id);
    expect(sentBack(w)).toEqual([]);
    expect([w.bank.conversions.length, w.bank.transfers.length]).toEqual([1, 0]);
    // Its time being over is no answer. Once the bank gives one, the sync closes it and the invoice does not wait for good.
    const later = new Date(Date.now() + 48 * 3600_000);
    await sync(w, later);
    expect([statusOf(w, p.id), invoiceStatus(w, w.invoice)]).toEqual(["FAILED", "waiting_cfo"]);
    await sync(w, later, true);
    expect([statusOf(w, p.id), invoiceStatus(w, w.invoice)]).toEqual(["NEEDS_REAPPROVAL", "ready"]);
    expect(w.db.prepare("SELECT status FROM fx_conversions").all()).toEqual([{ status: "SETTLED" }]);
  });

  it("the same for the lines of a batch, and for the batch", async () => {
    const w = await world();
    const two = (await w.host.upload({ bytes: await pdfOf(SECOND), filename: "bergtex-2.pdf" })).invoice!.id;
    const b = await w.host.proposeBatch([w.invoice, two]);
    if (!b.ok) throw new Error(b.reason);
    await loseTheConversion(w, () => approve(w, w.synced, b.proposal));
    const converting = w.bank.conversions.length, lines = b.planned.map((l) => l.proposal_id);
    const before = lines.map((l) => statusOf(w, l));
    expect([statusOf(w, b.proposal.id), ...before]).toEqual(["FAILED", "FAILED", "FAILED"]);
    await stop(w);
    await sync(w);
    expect([statusOf(w, b.proposal.id), ...lines.map((l) => statusOf(w, l))]).toEqual(["FAILED", "FAILED", "FAILED"]);
    expect([invoiceStatus(w, w.invoice), invoiceStatus(w, two)]).toEqual(["waiting_cfo", "waiting_cfo"]);
    expect(sentBack(w)).toEqual([]);
    expect([w.bank.conversions.length, w.bank.transfers.length]).toEqual([converting, 0]);
    await sync(w, new Date(Date.now() + 48 * 3600_000), true);
    expect([invoiceStatus(w, w.invoice), invoiceStatus(w, two)]).toEqual(["ready", "ready"]);
    expect([w.bank.conversions.length, w.bank.transfers.length]).toEqual([converting, 0]);
  });
});

/** A new device-bound key for `person`, vouched for as `grant` says (an endorsement by one of the active keys, or the host's word). */
async function addKey(w: World, who: { label: string; person: string }, grant: { by?: FakeAuthenticator; cosigned?: { by: string }; recovered?: { by: string } }, coolingOffMs = 0) {
  const fresh = new FakeAuthenticator("platform", { deviceBound: true });
  const s = await w.host.passkeyStart(undefined, { person: who.person });
  const { by, ...word } = grant;
  const out = await w.host.passkeyFinish({ code: s.code, credential: fresh.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), ...who, coolingOffMs, ...word,
    ...(by ? { endorsement: sign(by, endorsementChallenge(fresh.credentialId, fresh.spkiSha256)) } : {}) });
  return { fresh, out };
}
const CARLA = { label: "Carla CFO", person: "u_carla" };
const keys = (w: World) => (w.db.prepare("SELECT COUNT(*) AS n FROM passkeys WHERE status = 'ACTIVE'").get() as { n: number }).n;
/** Carla holds her synced phone passkey only. */
async function onlySynced(): Promise<World> {
  const w = await world();
  expect(await w.host.revokeKey({ credential_id: w.bound.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true });
  return w;
}

describe("vouching for a new key while device-bound approval keys are required", () => {
  it("a synced key vouches for no new key; the device-bound key beside it does", async () => {
    const w = await world();
    await switchOn(w);
    const refused = await addKey(w, CARLA, { by: w.synced });
    expect(refused.out).toMatchObject({ ok: false, code: "endorsement_refused", reason: expect.stringContaining(SYNCED_VOUCHES_NOT) as string });
    expect(keys(w)).toBe(2);
    expect((await addKey(w, CARLA, { by: w.bound })).out).toMatchObject({ ok: true, how: "endorsed" });
  });

  it("who looks around with the pilot key makes one passkey: where it signs payments too, this device is asked for no second one", async () => {
    const js = consolePage("n", { rpId: RP, rpName: "Purser", origin: ORIGIN } as never), from = js.indexOf("async function approvalPasskey(add){");
    const code = js.slice(from, js.indexOf("// What the person is told once their new approval key is in", from)), told: unknown[] = [], ask = async (signs: boolean, add?: boolean): Promise<string[]> => {
      const did: string[] = [], S = { via: "starter" as string | null };
      const run = new Function("S", "stepUp", "engineStatus", "engineCall", `${code}; return approvalPasskey;`)(S, async () => { did.push("the one passkey"); S.via = null; }, async () => ({ my_passkey: signs ? { credential_id: "k", cooling_until: "2026-11-09T10:00:00.000Z" } : null }),
        async (path: string) => { did.push(path); throw new Error("as far as this test goes"); }) as (add?: boolean) => Promise<unknown>;
      await run(add).then((r) => told.push(r), () => undefined); return did;
    };
    expect(await ask(true)).toEqual(["the one passkey"]);
    // And what is said under the card is that key's own: that it waits its cooling-off, where it does.
    expect(told).toMatchObject([{ cooling_until: "2026-11-09T10:00:00.000Z" }]);
    // It only signs in (a real company's, ./firstKey.ts), or a second key is what was asked for: then that one is made.
    expect(await ask(false)).toEqual(["the one passkey", "/v1/engine/passkey/start"]);
    expect(await ask(true, true)).toEqual(["the one passkey", "/v1/engine/passkey/start"]);
  });

  it("the console then says why and asks the second owner in the same step, with the same new key", async () => {
    const w = await world();
    await switchOn(w);
    const js = consolePage("n", { rpId: RP, rpName: "Purser", origin: ORIGIN } as never), from = js.indexOf("async function approvalPasskey(add){");
    const code = js.slice(from, js.indexOf("// What the person is told once their new approval key is in", from));
    const fresh = new FakeAuthenticator("platform", { deviceBound: true }), asked: string[] = [], sent: string[] = [];
    const credentials = { get: async (o: { publicKey: { allowCredentials?: unknown[] } }) => ({ rawId: o.publicKey.allowCredentials ? "synced" : "dirk" }) };
    const engineCall = async (path: string, o: { body?: Record<string, unknown> }) => {
      if (path.endsWith("/start")) return { ...(await w.host.passkeyStart(undefined, { person: "u_carla" })), rp: { id: RP, name: "Purser" }, user: { id: "u", name: "c", displayName: "c" } };
      const b = o.body!;
      sent.push(b.cosign ? "cosign" : b.endorsement ? "endorsement" : "plain");
      const out = await w.host.passkeyFinish({ code: b.code as string, credential: b.credential as never, ...CARLA, coolingOffMs: 0, ...(b.cosign ? { cosigned: { by: "Dirk Owner" } } : b.endorsement ? { endorsement: b.endorsement as never } : {}) });
      if (!out.ok) throw Object.assign(new Error(out.reason), { code: out.code, body: out });
      return out;
    };
    let challenge = "";
    const run = new Function("engineCall", "spcCreate", "fromB64u", "pqExt", "registrationOf", "t", "CFG", "confirm", "navigator", "signedOf", "b64u", "assertionOf", "engineStale", "pqAfterCreate", "S", `${code}; return approvalPasskey;`)(
      engineCall, async (o: { challenge: string }) => fresh.register({ challenge: o.challenge, origin: ORIGIN, rpId: RP }), (x: string) => (challenge = x), () => ({}), (x: unknown) => x, (k: string) => k, { rpId: RP },
      (q: string) => { asked.push(q); return true; }, { credentials }, () => sign(w.synced, endorsementChallenge(fresh.credentialId, fresh.spkiSha256)), (x: unknown) => x, () => ({}), () => undefined, async () => ({ kind: "classical" }), {}) as () => Promise<unknown>;
    expect(await run()).toMatchObject({ ok: true, how: "cosigned" });
    expect(challenge).not.toBe("");
    expect(sent).toEqual(["plain", "endorsement", "cosign"]);
    expect(asked[1]).toContain(SYNCED_VOUCHES_NOT);
    expect(asked[1]).toContain("cs.eng.cosign_q");
  });

  it("also one that signs with its flag off: its enrolment says synced", async () => {
    const w = await world();
    await switchOn(w);
    const fresh = new FakeAuthenticator("platform", { deviceBound: true }), s = await w.host.passkeyStart(undefined, { person: "u_carla" }), n = (signed.get(w.synced) ?? 0) + 1;
    signed.set(w.synced, n);
    const out = await w.host.passkeyFinish({ code: s.code, credential: fresh.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), ...CARLA,
      endorsement: w.synced.sign({ challenge: endorsementChallenge(fresh.credentialId, fresh.spkiSha256), origin: ORIGIN, rpId: RP, counter: n, backupEligible: false }) });
    expect(out).toMatchObject({ ok: false, code: "endorsement_refused" });
    expect(keys(w)).toBe(2);
  });

  it("with the setting off a synced key vouches as before", async () => {
    const w = await world();
    expect((await addKey(w, CARLA, { by: w.synced })).out).toMatchObject({ ok: true, how: "endorsed" });
  });

  it.each([["a second owner's co-signature", { cosigned: { by: "Dirk Owner" } }, "cosigned"], ["an account recovery", { recovered: { by: "two platform admins" } }, "recovery"]] as const)(
    "who has only a synced key gets a device-bound one through %s, and approves with it", async (_name, grant, how) => {
      const w = await onlySynced();
      // As a company that switched it on before the rule below.
      set(w, "approval.device_bound", "on");
      expect((await addKey(w, CARLA, { by: w.synced })).out).toMatchObject({ ok: false, code: "endorsement_refused" });
      const { fresh, out } = await addKey(w, CARLA, grant);
      expect(out).toMatchObject({ ok: true, how });
      const p = await ask(w);
      expect((await approve(w, w.synced, p)).status).toBe("refused");
      expect((await approve(w, fresh, p)).status).toBe("approved");
    });
});

describe("switching it on while no active approval key is device-bound", () => {
  it("is refused in plain words, in English and Dutch: nobody could approve anything any more, nor switch it off", async () => {
    const w = await onlySynced();
    const change = () => proposePolicyChange(w.db, { changes: [{ key: "approval.device_bound", to: "on" }], reason: "strict" }, "human");
    expect(change).toThrow(NO_DEVICE_BOUND_KEY.en);
    expect(NL_EXACT[NO_DEVICE_BOUND_KEY.en]).toBe(NO_DEVICE_BOUND_KEY.nl);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    // The way in: her synced key vouches for a device-bound one while the setting is still off.
    const { fresh, out } = await addKey(w, CARLA, { by: w.synced });
    expect(out).toMatchObject({ ok: true });
    await switchTo(w, "on", fresh);
  });

  it("is asked again when the change runs: the device-bound key was dropped since it was proposed", async () => {
    const w = await world();
    const p = proposePolicyChange(w.db, { changes: [{ key: "approval.device_bound", to: "on" }], reason: "strict" }, "human");
    expect(await w.host.revokeKey({ credential_id: w.bound.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true });
    await approve(w, w.synced, { id: p.proposal_id, terms_sha256: p.terms_sha256 });
    expect(statusOf(w, p.proposal_id)).not.toBe("EXECUTED");
    expect(deviceBoundOn(w.db)).toBe(false);
  });
});

describe("the company keeps a key that may sign while the setting is on (src/policy/deviceBound.ts keysThatMayApprove)", () => {
  const drop = (w: World, key: FakeAuthenticator) => w.host.revokeKey({ credential_id: key.credentialId, by: "u_carla", mode: "own" });
  const active = (w: World, key: FakeAuthenticator) => w.db.prepare("SELECT status FROM passkeys WHERE credential_id = ?").pluck().get(key.credentialId) === "ACTIVE";
  const SAFE = { label: "Carla CFO (key 2)", person: "u_carla" };

  it("a synced key beside the last device-bound one is not a key that may sign: removing the last is refused in both languages, and it stays", async () => {
    const w = await world();
    await switchOn(w);
    expect(await drop(w, w.bound)).toEqual({ ok: false, reason: LAST_DEVICE_BOUND_KEY.en });
    expect(NL_EXACT[LAST_DEVICE_BOUND_KEY.en]).toBe(LAST_DEVICE_BOUND_KEY.nl);
    expect(active(w, w.bound)).toBe(true);
    // She still approves with it, and the synced key may go.
    expect((await approve(w, w.bound, await ask(w))).status).toBe("approved");
    expect(await drop(w, w.synced)).toMatchObject({ ok: true });
  });

  it("works once a second device-bound key is past its cooling-off, not before", async () => {
    const w = await world();
    await switchOn(w);
    const { out } = await addKey(w, SAFE, { by: w.bound }, 3600_000);
    expect(out).toMatchObject({ ok: true });
    expect(await drop(w, w.bound)).toMatchObject({ ok: false, reason: LAST_DEVICE_BOUND_KEY.en });
    vi.setSystemTime(new Date(Date.now() + 3601_000));
    expect(await drop(w, w.bound)).toMatchObject({ ok: true });
  });

  it("with the setting off a synced key counts as before", async () => {
    const w = await world();
    expect(await drop(w, w.bound)).toMatchObject({ ok: true });
  });

  it.each([
    ["with nobody on record", (w: World) => w.db.prepare("DELETE FROM engine_passkey_people WHERE credential_id = ?").run(w.bound.credentialId)],
    ["still in its cooling-off", (w: World) => w.db.prepare("UPDATE engine_passkey_trust SET cooling_until = '2026-11-11T00:00:00.000Z' WHERE credential_id = ?").run(w.bound.credentialId)],
    ["whose seal is broken", (w: World) => w.db.prepare("UPDATE passkeys SET enrolled_at = '2020-01-01T00:00:00.000Z' WHERE credential_id = ?").run(w.bound.credentialId)],
  ] as const)("a device-bound key %s is not counted when the setting is switched on", async (_n, spoil) => {
    const w = await world();
    spoil(w);
    expect(() => proposePolicyChange(w.db, { changes: [{ key: "approval.device_bound", to: "on" }], reason: "strict" }, "human")).toThrow(NO_DEVICE_BOUND_KEY.en);
  });
});
