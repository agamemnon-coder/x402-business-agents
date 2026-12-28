// Approver continuity in Purser Cloud's engine host (docs/security/approver-continuity.md, 2 Dec 2026). The phishing-
// resistant stand-in for a recovery code is a second passkey of the same person (a security key kept in the company
// safe, or a second device): it signs the same exact terms. So a person may hold more than one approval key here; a
// new one is vouched for by an active key and cools off like any other. A key in its cooling-off can be stopped by
// someone else (never its own person); a person can drop a lost key while keeping a trusted one. And when a key stops
// (its person erased, the key replaced or stopped), what it signed that has not run yet goes back for a new signature:
// nothing it signed is paid afterwards, nothing is deleted.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, endorsementChallenge, MAX_APPROVAL_KEYS_PER_PERSON, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { assertionSha256 } from "../src/passkey/storedSignature.js";
import { beginExecution } from "../src/policy/approvals.js";
import { approvalSignatureRefusal } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { SoftLeg } from "./support/pqLeg.js";
import { finishPqLeg, pqBindHash, startPqLeg } from "../src/passkey/pqLeg.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { confirmLegRecovery } from "../src/passkey/pqLegRecovery.js";
import { pdfOf } from "./fakes/pdf.js";

const RP = "engine.test";
const ORIGIN = `https://${RP}`;
const HOUR = 3_600_000;

function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return {
    put: (sha, bytes) => { if (!kept.has(`mem:${sha}`)) kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; },
    get: (path) => { const b = kept.get(path); if (!b) throw new Error(`no document at ${path}`); return b; },
  };
}

interface World { db: DB; host: EngineHost; clock: { now: Date }; counters: Map<string, number> }

function world(): World {
  const db = openDb(":memory:");
  useDocStore(db, memoryDocs());
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store);
  const clock = { now: new Date("2026-11-10T09:00:00Z") };
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Continuity Co", lang: "en" }, vault: null, feed: null, now: () => clock.now });
  return { db, host, clock, counters: new Map() };
}

const keyStatus = (db: DB, id: string) => (db.prepare("SELECT status FROM passkeys WHERE credential_id = ?").get(id) as { status: string } | undefined)?.status ?? null;
const proposalStatus = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const audits = (db: DB, event: string) => db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string | null; payload_json: string }[];
const setting = (w: World, key: string, value: string) => w.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, w.clock.now.toISOString());

function sign(w: World, phone: FakeAuthenticator, challenge: string) {
  const n = (w.counters.get(phone.credentialId) ?? 0) + 1;
  w.counters.set(phone.credentialId, n);
  return phone.sign({ challenge, origin: ORIGIN, rpId: RP, counter: n });
}

/** One approval key for `person` (labelled `label`); `add`: beside the person's own, vouched for by `by`. */
async function enrol(w: World, phone: FakeAuthenticator, who: { label: string; person: string }, more: { add?: boolean; by?: FakeAuthenticator; cosigned?: string; coolingOffMs?: number } = {}) {
  const s = await w.host.passkeyStart(undefined, more.add ? { person: who.person } : undefined);
  const credential = phone.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP });
  return w.host.passkeyFinish({ code: s.code, credential, label: who.label, person: who.person,
    ...(more.by ? { endorsement: sign(w, more.by, endorsementChallenge(phone.credentialId, phone.spkiSha256)) } : {}),
    ...(more.cosigned ? { cosigned: { by: more.cosigned } } : {}), ...(more.coolingOffMs !== undefined ? { coolingOffMs: more.coolingOffMs } : {}) });
}

async function waiting(w: World) {
  await w.host.seed();
  const up = await w.host.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
  const p = await w.host.propose(up.invoice!.id);
  if (!p.ok) throw new Error(p.reason);
  return p.proposal;
}
const approveWith = (w: World, phone: FakeAuthenticator, p: { id: string; terms_sha256: string; challenge: string }) =>
  w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: sign(w, phone, p.challenge) });

const CARLA = { label: "Carla CFO", person: "u_carla" }, DIRK = { label: "Dirk Owner", person: "u_dirk" };

describe("a second approval key of the same person", () => {
  it("is added beside the first (not in its place): vouched for by the first, cooling off, and both are listed as hers", async () => {
    const w = world();
    const phone = new FakeAuthenticator("platform"), safe = new FakeAuthenticator("cross-platform");
    expect(await enrol(w, phone, CARLA)).toMatchObject({ ok: true, how: "first" });
    // Without a vouching key it is not enrolled: the same rule as any key added while one is active.
    expect(await enrol(w, new FakeAuthenticator(), CARLA, { add: true })).toMatchObject({ ok: false, code: "endorsement_required" });
    w.clock.now = new Date(w.clock.now.getTime() + 60_000);
    const t0 = w.clock.now.getTime();
    const out = await enrol(w, safe, CARLA, { add: true, by: phone });
    expect(out).toMatchObject({ ok: true, how: "endorsed", cooling_until: new Date(t0 + 72 * HOUR).toISOString() });
    if (!out.ok) throw new Error("not enrolled");
    expect(out.replaced).toBeUndefined();
    expect(keyStatus(w.db, phone.credentialId)).toBe("ACTIVE");
    expect(keyStatus(w.db, safe.credentialId)).toBe("ACTIVE");
    const mine = (await w.host.status()).passkeys.filter((k) => k.person === "u_carla");
    expect(mine.map((k) => k.credential_id)).toEqual([phone.credentialId, safe.credentialId]);
    // One active passkey per label in the ledger: the added key is labelled on her name, which four eyes reads as hers.
    expect(mine.map((k) => k.label)).toEqual(["Carla CFO", "Carla CFO (key 2)"]);
    // The first keeps approving while the second cools off; once it is over, the second signs exact terms too.
    const p = await waiting(w);
    expect((await approveWith(w, safe, p)).code).toBe("cooling_off");
    expect((await approveWith(w, phone, p)).status).toBe("approved");
    w.clock.now = new Date(t0 + 72 * HOUR + 1000);
    // (A policy change someone else proposed: the payment was approved already.)
    const q = await w.host.proposeCooldown(5, "Dirk Owner", "u_dirk");
    if (!q.ok) throw new Error(q.reason);
    expect((await approveWith(w, safe, q.proposal)).status).toBe("approved");
  });

  it("at most MAX_APPROVAL_KEYS_PER_PERSON per person: one more is refused before any ceremony", async () => {
    const w = world();
    const keys = Array.from({ length: MAX_APPROVAL_KEYS_PER_PERSON }, () => new FakeAuthenticator());
    expect(await enrol(w, keys[0]!, CARLA)).toMatchObject({ ok: true });
    for (const k of keys.slice(1)) expect(await enrol(w, k, CARLA, { add: true, by: keys[0]!, coolingOffMs: 0 })).toMatchObject({ ok: true });
    await expect(w.host.passkeyStart(undefined, { person: "u_carla" })).rejects.toThrow(/already holds 3 approval keys/);
    // Nor past it by a "replacement" under a name none of her keys carries (her display name changed, say).
    const renamed = await enrol(w, new FakeAuthenticator(), { label: "Carla Lindqvist", person: "u_carla" }, { by: keys[0]!, coolingOffMs: 0 });
    expect(renamed).toMatchObject({ ok: false, reason: expect.stringMatching(/already holds 3 approval keys/) as string });
  });

  it("a lost phone is replaced with the help of the key in the safe: the replacement takes the phone's place, the safe's key stays", async () => {
    const w = world();
    const phone = new FakeAuthenticator(), safe = new FakeAuthenticator(), dirk = new FakeAuthenticator(), next = new FakeAuthenticator();
    await enrol(w, phone, CARLA);
    await enrol(w, safe, CARLA, { add: true, by: phone, coolingOffMs: 0 });
    await enrol(w, dirk, DIRK, { cosigned: "u_carla", coolingOffMs: 0 });
    const out = await enrol(w, next, CARLA, { by: safe });
    expect(out).toMatchObject({ ok: true, how: "endorsed", replaced: phone.credentialId });
    expect([phone, safe, dirk, next].map((k) => keyStatus(w.db, k.credentialId))).toEqual(["REVOKED", "ACTIVE", "ACTIVE", "ACTIVE"]);
  });

  it("four eyes still counts one person once, whichever of her keys signs", async () => {
    const w = world();
    const phone = new FakeAuthenticator(), safe = new FakeAuthenticator();
    await enrol(w, phone, CARLA);
    await enrol(w, safe, CARLA, { add: true, by: phone, coolingOffMs: 0 });
    setting(w, "approval.four_eyes_eur", "1.00");
    const p = await waiting(w);
    expect((await approveWith(w, phone, p)).status).toBe("cosigned");
    const again = await approveWith(w, safe, p);
    expect(again.status).toBe("refused");
    expect(again.message).toMatch(/already approved/);
    expect(proposalStatus(w.db, p.id)).toBe("PENDING_APPROVAL");
    // The execution guard reads her two keys as one person too: her other key's genuine signature over the same terms,
    // written straight into the ledger as the second person's, pays nothing.
    const sig = sign(w, safe, p.challenge);
    const at = w.clock.now.toISOString();
    w.db.prepare("INSERT INTO passkey_assertions (assertion_sha256, proposal_id, credential_id, terms_sha256, assertion_json, counter, outcome, verified_at) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED', ?)")
      .run(assertionSha256(sig), p.id, safe.credentialId, p.terms_sha256, JSON.stringify(sig), 9, at);
    w.db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, ?, 'passkey', ?, ?)")
      .run(p.id, p.terms_sha256, "Carla CFO (passkey a) + Carla CFO (key 2) (passkey b)", p.terms_sha256.slice(0, 8), at);
    w.db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(p.id);
    expect(() => beginExecution(w.db, p.id, () => {}, w.clock.now)).toThrow(/needs the passkey signatures of 2 different people, and 1 verifies/);
  });
});

describe("a key enrolled after every earlier key was revoked", () => {
  it("cools off like any new key (how restart): it is not the company's first key, so nobody approves on it at once", async () => {
    const w = world();
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    await w.host.forgetPasskey("u_carla");
    const t0 = w.clock.now.getTime();
    const out = await enrol(w, dirk, DIRK);
    expect(out).toMatchObject({ ok: true, how: "restart", cooling_until: new Date(t0 + 72 * HOUR).toISOString() });
    const p = await waiting(w);
    const refused = await approveWith(w, dirk, p);
    expect(refused.code).toBe("cooling_off");
    expect(refused.message).toMatch(/after every earlier approval key was removed/);
  });
});

describe("stopping an approval key", () => {
  it("in its cooling-off, by another person (a veto): revoked and audited; never by its own person; a key not cooling off is not vetoed", async () => {
    const w = world();
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    await enrol(w, dirk, DIRK, { cosigned: "u_carla" });
    expect(await w.host.revokeKey({ credential_id: dirk.credentialId, by: "u_dirk", mode: "veto" })).toMatchObject({ ok: false, reason: expect.stringMatching(/never by its own person/) as string });
    expect(await w.host.revokeKey({ credential_id: carla.credentialId, by: "u_dirk", mode: "veto" })).toMatchObject({ ok: false, reason: expect.stringMatching(/not in its cooling-off/) as string });
    const out = await w.host.revokeKey({ credential_id: dirk.credentialId, by: "u_carla", mode: "veto" });
    expect(out).toMatchObject({ ok: true, credential_id: dirk.credentialId, person: "u_dirk", how: "cosigned", voided: [] });
    expect(keyStatus(w.db, dirk.credentialId)).toBe("REVOKED");
    expect(JSON.parse(audits(w.db, "passkey.revoked").at(-1)!.payload_json)).toMatchObject({ by: "u_carla", reason: expect.stringMatching(/cooling-off/) as string });
    // Asked again: nothing more to stop.
    expect(await w.host.revokeKey({ credential_id: dirk.credentialId, by: "u_carla", mode: "veto" })).toMatchObject({ ok: false });
  });

  it("by its own person (a lost phone), only while they keep another trusted key; never their last one; one still cooling off too", async () => {
    const w = world();
    const phone = new FakeAuthenticator(), safe = new FakeAuthenticator(), fresh = new FakeAuthenticator();
    await enrol(w, phone, CARLA);
    expect(await w.host.revokeKey({ credential_id: phone.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: false, reason: expect.stringMatching(/last approval key/) as string });
    await enrol(w, safe, CARLA, { add: true, by: phone, coolingOffMs: 0 });
    // One still cooling off that they did not want (24 Dec 2026): stopped, while the trusted ones stay.
    const planted = new FakeAuthenticator();
    await enrol(w, planted, CARLA, { add: true, by: phone });
    expect(await w.host.revokeKey({ credential_id: planted.credentialId, by: "u_dirk", mode: "own" })).toMatchObject({ ok: false });
    expect(await w.host.revokeKey({ credential_id: planted.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true });
    await enrol(w, fresh, CARLA, { add: true, by: phone });
    expect(await w.host.revokeKey({ credential_id: phone.credentialId, by: "u_dirk", mode: "own" })).toMatchObject({ ok: false });
    expect(await w.host.revokeKey({ credential_id: phone.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true });
    expect([phone, safe, fresh].map((k) => keyStatus(w.db, k.credentialId))).toEqual(["REVOKED", "ACTIVE", "ACTIVE"]);
    // Her one trusted key left (the other still cools off) is not dropped.
    expect(await w.host.revokeKey({ credential_id: safe.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: false, reason: expect.stringMatching(/last approval key/) as string });
    // And a key cooling off is not stopped by its own person when it is all they have (a sock puppet decides nothing).
    const dirk = new FakeAuthenticator();
    await enrol(w, dirk, DIRK, { cosigned: "u_carla" });
    expect(await w.host.revokeKey({ credential_id: dirk.credentialId, by: "u_dirk", mode: "own" })).toMatchObject({ ok: false, reason: expect.stringMatching(/cooling-off/) as string });
  });
});

describe("what a key signed that has not run, once the key stops", () => {
  it("its person erased: an approved payment waiting in the cancel window goes back (NEEDS_REAPPROVAL, with the reason) and is never paid", async () => {
    const w = world();
    const carla = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    setting(w, "approval.cooldown_minutes", "10");
    const p = await waiting(w);
    expect((await approveWith(w, carla, p)).status).toBe("approved");
    expect(proposalStatus(w.db, p.id)).toBe("APPROVED");
    const gone = await w.host.forgetPasskey("u_carla");
    expect(gone).toEqual({ revoked: 1, voided: [p.id] });
    expect(proposalStatus(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
    expect(JSON.parse(audits(w.db, "proposal.needs_reapproval").at(-1)!.payload_json)).toMatchObject({ from: "APPROVED", key_stopped: "the person was erased", error: expect.stringMatching(/signed by an approval key that stopped/) as string });
    w.clock.now = new Date(w.clock.now.getTime() + 11 * 60_000);
    expect((await w.host.retry(p.id)).status).toBe("nothing_to_retry");
    expect(audits(w.db, "proposal.executed")).toHaveLength(0);
  });

  it("its person erased: their first signature of a four-eyes payment no longer counts; the proposal goes back", async () => {
    const w = world();
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    await enrol(w, dirk, DIRK, { cosigned: "u_carla", coolingOffMs: 0 });
    setting(w, "approval.four_eyes_eur", "1.00");
    const p = await waiting(w);
    expect((await approveWith(w, carla, p)).status).toBe("cosigned");
    expect(await w.host.forgetPasskey("u_carla")).toEqual({ revoked: 1, voided: [p.id] });
    expect(proposalStatus(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
    // Dirk's signature alone approves nothing.
    expect((await approveWith(w, dirk, p)).status).not.toBe("approved");
    expect(proposalStatus(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
  });

  it("replaced: an approval the old key signed that still waits goes back too", async () => {
    const w = world();
    const old = new FakeAuthenticator(), next = new FakeAuthenticator();
    await enrol(w, old, CARLA);
    setting(w, "approval.cooldown_minutes", "10");
    const p = await waiting(w);
    expect((await approveWith(w, old, p)).status).toBe("approved");
    const out = await enrol(w, next, CARLA, { by: old });
    expect(out).toMatchObject({ ok: true, replaced: old.credentialId, voided: [p.id] });
    expect(proposalStatus(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
  });

  it("a person who is not erased keeps what they signed when someone else's key stops", async () => {
    const w = world();
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    await enrol(w, dirk, DIRK, { cosigned: "u_carla", coolingOffMs: 0 });
    setting(w, "approval.cooldown_minutes", "10");
    const p = await waiting(w);
    expect((await approveWith(w, carla, p)).status).toBe("approved");
    expect(await w.host.forgetPasskey("u_dirk")).toEqual({ revoked: 1 });
    expect(proposalStatus(w.db, p.id)).toBe("APPROVED");
  });
});

// 2 Dec (money-path review, refused finding): the first key of a high-risk payment (src/policy/secondKey.ts) is kept in
// second_factors while the proposal still waits. A key that stops after giving it must take it back: otherwise the
// person's security key alone completes the pair with a revoked key's signature, and the guard paid it.
async function securityKey(w: World, key: FakeAuthenticator, who: { label: string; person: string }) {
  const s = await w.host.securityKeyStart(who);
  if (!s.ok) throw new Error(s.reason);
  const out = await w.host.securityKeyFinish({ ...who, credential: key.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }) });
  if (!out.ok) throw new Error(out.reason);
}
const paid = (w: World) => audits(w.db, "proposal.executed").length;
/** The executor reads the system clock: held at the world's (before the sample invoice is due), so what is approved is paid. */
function worldClock() {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
  afterEach(() => { vi.useRealTimers(); });
}

describe("the first key of a high-risk payment, once that key stops", () => {
  worldClock();
  /** Carla: her phone, a second approval key in the safe (past its cooling-off) and a security key; the new-payee trigger on. */
  async function carlaHighRisk() {
    const w = world();
    const phone = new FakeAuthenticator(), safe = new FakeAuthenticator(), yubi = new FakeAuthenticator("cross-platform");
    await enrol(w, phone, CARLA);
    await enrol(w, safe, CARLA, { add: true, by: phone, coolingOffMs: 0 });
    await securityKey(w, yubi, CARLA);
    setting(w, "approval.second_key_new_payee", "on");
    const p = await waiting(w);
    expect((await approveWith(w, phone, p)).status).toBe("second_key");
    return { w, phone, safe, yubi, p };
  }

  it("removed by its own person (a lost phone): the payment goes back (NEEDS_REAPPROVAL, audited); her security key then approves and pays nothing", async () => {
    const { w, phone, yubi, p } = await carlaHighRisk();
    const out = await w.host.revokeKey({ credential_id: phone.credentialId, by: "u_carla", mode: "own" });
    expect(out).toMatchObject({ ok: true, voided: [p.id] });
    expect(proposalStatus(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
    expect(JSON.parse(audits(w.db, "proposal.needs_reapproval").at(-1)!.payload_json)).toMatchObject({ from: "PENDING_APPROVAL", key_stopped: "removed by its own person" });
    // Nothing is deleted: the factor it gave stays on record, it just no longer counts.
    expect(w.db.prepare("SELECT credential_id FROM second_factors WHERE proposal_id = ?").all(p.id)).toEqual([{ credential_id: phone.credentialId }]);
    expect((await approveWith(w, yubi, p)).status).not.toBe("approved");
    expect(proposalStatus(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
    expect(paid(w)).toBe(0);
  });

  it("replaced (passkey/finish): the payment goes back; her security key then approves and pays nothing", async () => {
    const { w, phone, safe, yubi, p } = await carlaHighRisk();
    const out = await enrol(w, new FakeAuthenticator(), CARLA, { by: safe });
    expect(out).toMatchObject({ ok: true, replaced: phone.credentialId, voided: [p.id] });
    expect(proposalStatus(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
    expect((await approveWith(w, yubi, p)).status).not.toBe("approved");
    expect(proposalStatus(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
    expect(paid(w)).toBe(0);
  });

  it("its person erased: the payment goes back", async () => {
    const { w, p } = await carlaHighRisk();
    expect(await w.host.forgetPasskey("u_carla")).toEqual({ revoked: 2, security_keys: 1, voided: [p.id] });
    expect(proposalStatus(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
  });

  it("with four eyes too: her security key and both of Dirk's keys afterwards approve and pay nothing", async () => {
    const w = world();
    const phone = new FakeAuthenticator(), safe = new FakeAuthenticator(), yubi = new FakeAuthenticator("cross-platform");
    const dirk = new FakeAuthenticator(), dirkYubi = new FakeAuthenticator("cross-platform");
    await enrol(w, phone, CARLA);
    await enrol(w, safe, CARLA, { add: true, by: phone, coolingOffMs: 0 });
    await enrol(w, dirk, DIRK, { cosigned: "u_carla", coolingOffMs: 0 });
    await securityKey(w, yubi, CARLA);
    await securityKey(w, dirkYubi, DIRK);
    setting(w, "approval.second_key_new_payee", "on");
    setting(w, "approval.four_eyes_eur", "1.00");
    const p = await waiting(w);
    expect((await approveWith(w, phone, p)).status).toBe("second_key");
    expect(await w.host.revokeKey({ credential_id: phone.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true, voided: [p.id] });
    for (const k of [yubi, dirk, dirkYubi]) expect((await approveWith(w, k, p)).status).not.toBe("approved");
    expect(proposalStatus(w.db, p.id)).toBe("NEEDS_REAPPROVAL");
    expect(paid(w)).toBe(0);
  });

  it("a factor whose key is no longer active does not count, even if nothing sent the payment back (the key revoked straight in the ledger)", async () => {
    const { w, phone, yubi, p } = await carlaHighRisk();
    w.db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(phone.credentialId);
    expect((await approveWith(w, yubi, p)).status).toBe("second_key");
    expect(proposalStatus(w.db, p.id)).toBe("PENDING_APPROVAL");
    expect(paid(w)).toBe(0);
  });
});

describe("the execution guard and a key that is no longer active (even if voidSignedBy were skipped)", () => {
  worldClock();
  it("refuses an approved payment whose passkey was revoked before it began", async () => {
    const w = world();
    const carla = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    const p = await waiting(w);
    expect((await w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: sign(w, carla, p.challenge), hold: true })).held).toBe(true);
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
    w.db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(carla.credentialId);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/revoked/);
    expect(() => beginExecution(w.db, p.id, () => {}, w.clock.now)).toThrow(/execution_refused_unsigned: .*revoked/);
    expect(proposalStatus(w.db, p.id)).toBe("APPROVED");
    expect(paid(w)).toBe(0);
  });

  it("refuses a high-risk payment whose first key (the passkey) or second (the security key) was revoked before it began", async () => {
    for (const which of ["passkey", "security key"] as const) {
      const w = world();
      const phone = new FakeAuthenticator(), yubi = new FakeAuthenticator("cross-platform");
      await enrol(w, phone, CARLA);
      await securityKey(w, yubi, CARLA);
      setting(w, "approval.second_key_new_payee", "on");
      const p = await waiting(w);
      expect((await approveWith(w, phone, p)).status).toBe("second_key");
      expect((await w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: sign(w, yubi, p.challenge), hold: true })).held).toBe(true);
      expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
      if (which === "passkey") w.db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(phone.credentialId);
      else w.db.prepare("UPDATE security_keys SET status = 'REVOKED' WHERE credential_id = ?").run(yubi.credentialId);
      expect(() => beginExecution(w.db, p.id, () => {}, w.clock.now), which).toThrow(/execution_refused_unsigned: .*revoked/);
      expect(paid(w)).toBe(0);
    }
  });

  it("a payment paid before its key was revoked still verifies: what ran stays on record as signed", async () => {
    const w = world();
    const carla = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    const p = await waiting(w);
    expect((await approveWith(w, carla, p)).status).toBe("approved");
    expect(proposalStatus(w.db, p.id)).toBe("EXECUTED");
    w.db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(carla.credentialId);
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
  });
});

// 4 Dec review (M1): an approval key that stops takes its post-quantum legs with it, so none of them vouches again.
describe("a stopped approval key's post-quantum legs stop with it", () => {
  async function bindLeg(w: World, phone: FakeAuthenticator): Promise<SoftLeg> {
    const leg = new SoftLeg();
    const c = { origin: ORIGIN, rpId: RP };
    const win = startPqLeg(w.db, { partner: phone.credentialId, ...c }, w.clock.now);
    const ch = challengeFor(pqBindHash(phone.credentialId, leg.id, leg.spkiSha256));
    const out = await finishPqLeg(w.db, { partner: phone.credentialId, credential: await leg.register({ challenge: win.challenge, ...c }), partner_binding: sign(w, phone, ch), pq_binding: await leg.sign({ challenge: ch, ...c }) }, w.clock.now);
    expect(out).toMatchObject({ ok: true });
    return leg;
  }
  const legStatus = (db: DB, id: string) => (db.prepare("SELECT status FROM pq_legs WHERE credential_id = ?").get(id) as { status: string }).status;

  it("removed by its own person (revokeKey own): its leg is revoked and audited", async () => {
    const w = world();
    const phone = new FakeAuthenticator(), safe = new FakeAuthenticator();
    await enrol(w, phone, CARLA);
    await enrol(w, safe, CARLA, { add: true, by: phone, coolingOffMs: 0 });
    const leg = await bindLeg(w, phone);
    expect(await w.host.revokeKey({ credential_id: phone.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true });
    expect(legStatus(w.db, leg.id)).toBe("REVOKED");
    expect(JSON.parse(audits(w.db, "pq_leg.revoked").at(-1)!.payload_json)).toMatchObject({ partner: phone.credentialId, passkey_how: "own" });
  });

  it("its person erased (forgetPasskey): every leg of their keys is revoked", async () => {
    const w = world();
    const phone = new FakeAuthenticator();
    await enrol(w, phone, CARLA);
    const leg = await bindLeg(w, phone);
    await w.host.forgetPasskey("u_carla");
    expect(legStatus(w.db, leg.id)).toBe("REVOKED");
    expect(JSON.parse(audits(w.db, "pq_leg.revoked").at(-1)!.payload_json)).toMatchObject({ passkey_how: "erasure" });
  });
});

describe("a lost post-quantum key's recovery: confirmed only with the caller's own active approval key (4 Dec verification)", () => {
  const recoveryRow = (w: World, id: string) => w.db.prepare("SELECT status, confirmations_json FROM pq_leg_recoveries WHERE recovery_id = ?").get(id) as { status: string; confirmations_json: string };

  it("refuses another account's active passkey, the caller's own revoked passkey and an assertion with no id: nothing changes, nothing is recorded as confirmed", async () => {
    const w = world();
    const carla = new FakeAuthenticator("platform"), carlaSafe = new FakeAuthenticator("cross-platform"), dirk = new FakeAuthenticator("platform");
    expect(await enrol(w, carla, CARLA)).toMatchObject({ ok: true });
    w.clock.now = new Date(w.clock.now.getTime() + 60_000);
    expect(await enrol(w, carlaSafe, CARLA, { add: true, by: carla })).toMatchObject({ ok: true });
    w.clock.now = new Date(w.clock.now.getTime() + 60_000);
    expect(await enrol(w, dirk, DIRK, { by: carla })).toMatchObject({ ok: true });
    // Carla's second key stops, in its cooling-off: stopped by another person (the veto).
    expect(await w.host.revokeKey({ credential_id: carlaSafe.credentialId, by: DIRK.person, mode: "veto" })).toMatchObject({ ok: true });
    expect(keyStatus(w.db, carlaSafe.credentialId)).not.toBe("ACTIVE");

    const r = await w.host.pqLegRecoveryRequest({ by: "Carla CFO", partner: carla.credentialId, reason: "the laptop holding the post-quantum key was stolen" });
    if (!r.ok) throw new Error(r.reason);
    const before = recoveryRow(w, r.recovery_id);
    const refusals = [
      // (a) another account's active passkey, a genuine signature over the challenge: Dirk's, not Carla's.
      await w.host.pqLegRecoveryConfirm({ person: CARLA.person, recovery_id: r.recovery_id, response: sign(w, dirk, r.challenge) }),
      // (b) Carla's own key, revoked.
      await w.host.pqLegRecoveryConfirm({ person: CARLA.person, recovery_id: r.recovery_id, response: sign(w, carlaSafe, r.challenge) }),
      // (c) an assertion with no id.
      await w.host.pqLegRecoveryConfirm({ person: CARLA.person, recovery_id: r.recovery_id, response: { ...sign(w, carla, r.challenge), id: undefined } }),
      await w.host.pqLegRecoveryConfirm({ person: CARLA.person, recovery_id: r.recovery_id, response: null }),
    ];
    for (const out of refusals) expect(out).toEqual({ ok: false, reason: "a recovery is confirmed with your own approval passkey only: this one is not yours, or not active" });
    expect(recoveryRow(w, r.recovery_id)).toEqual(before);
    expect(before).toEqual({ status: "REQUESTED", confirmations_json: "[]" });
    expect(audits(w.db, "pq_leg.recovery_confirmed")).toEqual([]);
    // Her own active key is taken: the refusals above were for whose key it is, nothing else.
    expect(await w.host.pqLegRecoveryConfirm({ person: CARLA.person, recovery_id: r.recovery_id, response: sign(w, carla, r.challenge) })).toMatchObject({ ok: true, confirmed_by: ["Carla CFO"] });
    // Dirk's key approves nothing yet, so it confirms nothing either (26 Dec 2026): one passkey does not make two people in a minute.
    expect(await w.host.pqLegRecoveryConfirm({ person: DIRK.person, recovery_id: r.recovery_id, response: sign(w, dirk, r.challenge) })).toMatchObject({ ok: false, reason: expect.stringMatching(/in its waiting time until 2026-11-13/) });
    w.db.prepare("UPDATE engine_passkey_trust SET cooling_until = NULL WHERE credential_id = ?").run(dirk.credentialId);
    // Past it, signed in as Dirk.
    expect(await w.host.pqLegRecoveryConfirm({ person: DIRK.person, recovery_id: r.recovery_id, response: sign(w, dirk, r.challenge) })).toMatchObject({ ok: true, confirmed_by: ["Carla CFO", "Dirk Owner"], not_before: expect.any(String) });
    expect(audits(w.db, "pq_leg.recovery_confirmed")).toHaveLength(2);
  });

  it("mixed: one key with an account and one without, of the same name, are one person (the name decides where an account is missing)", async () => {
    for (const unmapped of ["second", "first"] as const) {
      const w = world();
      const carla = new FakeAuthenticator("platform"), carlaSafe = new FakeAuthenticator("cross-platform");
      expect(await enrol(w, carla, CARLA)).toMatchObject({ ok: true });
      w.clock.now = new Date(w.clock.now.getTime() + 60_000);
      expect(await enrol(w, carlaSafe, CARLA, { add: true, by: carla, coolingOffMs: 0 })).toMatchObject({ ok: true });
      // One of her two keys ("Carla CFO", "Carla CFO (key 2)") loses its account row: the ledger names no account for it.
      w.db.prepare("DELETE FROM engine_passkey_people WHERE credential_id = ?").run((unmapped === "second" ? carlaSafe : carla).credentialId);
      const r = await w.host.pqLegRecoveryRequest({ by: "Carla CFO", partner: carla.credentialId, reason: "the laptop holding the post-quantum key was stolen" });
      if (!r.ok) throw new Error(r.reason);
      confirmLegRecovery(w.db, { recoveryId: r.recovery_id, response: sign(w, carla, r.challenge) }, "human", w.clock.now);
      expect(() => confirmLegRecovery(w.db, { recoveryId: r.recovery_id, response: sign(w, carlaSafe, r.challenge) }, "human", w.clock.now)).toThrow(/Carla CFO already confirmed this recovery: it takes two different people \(another key of the same person counts once\)/);
      expect(recoveryRow(w, r.recovery_id).status).toBe("REQUESTED");
      expect(audits(w.db, "pq_leg.recovery_confirmed")).toHaveLength(1);
    }
  });
});
