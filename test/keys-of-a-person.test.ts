// Whose key is it (22 Dec 2026): in Purser Cloud every approval key, security key and post-quantum key belongs to a
// person by the cloud's id for them, never by a display name, which is free text and changes. Through the engine host,
// on the stand-in bank, with software keys; nothing reaches the network.
// Breaks if: an approval is taken with a key of someone other than the signed-in person; a colleague with the same
// name completes "one person's two keys", or replaces another person's key; a person who changed their name can no
// longer use their own two keys; a lost, erased or deactivated person's security key keeps counting; or if a payment
// that needs two people, two keys each and post-quantum signatures cannot be signed to the end, or runs with one of
// those signatures missing; or if a key that is active already becomes somebody else's by being sent in again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, endorsementChallenge, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { pqBindHash } from "../src/passkey/pqLeg.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { approvalSignatureRefusal } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { SoftLeg } from "./support/pqLeg.js";

const RP = "engine.test";
const ORIGIN = `https://${RP}`;
const C = { origin: ORIGIN, rpId: RP };
interface World { db: DB; host: EngineHost; clock: { now: Date }; counters: Map<string, number>; reopen: () => void }
interface Person { label: string; person: string }

// The executor reads the system clock: held at the world's, before the sample invoice is due, so what is approved is paid.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });
interface Waiting { id: string; terms_sha256: string; challenge: string }

function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return {
    put: (sha, bytes) => { if (!kept.has(`mem:${sha}`)) kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; },
    get: (path) => { const b = kept.get(path); if (!b) throw new Error(`no document at ${path}`); return b; },
  };
}
function world(): World {
  const db = openDb(":memory:");
  useDocStore(db, memoryDocs());
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store);
  const clock = { now: new Date("2026-11-10T09:00:00Z") };
  const open = () => new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Keys Co", lang: "en" }, vault: null, feed: null, now: () => clock.now });
  const w: World = { db, host: open(), clock, counters: new Map(), reopen: () => { w.host = open(); } };
  return w;
}
const setting = (w: World, key: string, value: string) => w.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, w.clock.now.toISOString());
const status = (w: World, id: string) => (w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const count = (w: World, table: string, id: string) => (w.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE proposal_id = ?`).get(id) as { n: number }).n;
const transfers = (w: World) => (w.db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;
const passkeyIds = (w: World) => (w.db.prepare("SELECT credential_id FROM passkeys ORDER BY rowid").all() as { credential_id: string }[]).map((r) => r.credential_id);
const keyRow = (w: World, table: "passkeys" | "security_keys", id: string) => w.db.prepare(`SELECT status, label FROM ${table} WHERE credential_id = ?`).get(id) as { status: string; label: string };

function sign(w: World, key: FakeAuthenticator, challenge: string): AuthenticationResponseJSON {
  const n = (w.counters.get(key.credentialId) ?? 0) + 1;
  w.counters.set(key.credentialId, n);
  return key.sign({ challenge, ...C, counter: n });
}
/** An approval key for `who`; the first of the company, or vouched for by `by` (no wait, so the test need not move the clock). */
async function enrol(w: World, key: FakeAuthenticator, who: Person, o: { by?: FakeAuthenticator; add?: boolean } = {}) {
  const s = await w.host.passkeyStart(undefined, o.add ? { person: who.person } : undefined);
  const out = await w.host.passkeyFinish({ code: s.code, credential: key.register({ challenge: s.challenge, ...C }), label: who.label, person: who.person, coolingOffMs: 0,
    ...(o.by ? { endorsement: sign(w, o.by, endorsementChallenge(key.credentialId, key.spkiSha256)) } : {}) });
  if (!out.ok) throw new Error(out.reason);
  return out;
}
async function securityKey(w: World, key: FakeAuthenticator, who: Person) {
  const s = await w.host.securityKeyStart(who);
  if (!s.ok) throw new Error(s.reason);
  const out = await w.host.securityKeyFinish({ ...who, credential: key.register({ challenge: s.challenge, ...C }) });
  if (!out.ok) throw new Error(out.reason);
}
/** A post-quantum key bound to the person's approval passkey; `vouch`: a post-quantum key already active in the company. */
async function bindLeg(w: World, leg: SoftLeg, hw: FakeAuthenticator, who: Person, vouch?: SoftLeg) {
  const s = await w.host.pqLegStart({ person: who.person, rpId: RP, origin: ORIGIN });
  if (!s.ok) throw new Error(s.reason);
  const credential = await leg.register({ challenge: s.challenge, ...C });
  const challenge = challengeFor(pqBindHash(hw.credentialId, leg.id, leg.spkiSha256));
  const out = await w.host.pqLegFinish({ person: who.person, credential, partner_binding: sign(w, hw, challenge), pq_binding: await leg.sign({ challenge, ...C }), ...(vouch ? { vouch: await vouch.sign({ challenge, ...C }) } : {}) });
  if (!out.ok) throw new Error(out.reason);
}
async function waiting(w: World): Promise<Waiting> {
  await w.host.seed();
  const up = await w.host.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" });
  const p = await w.host.propose(up.invoice!.id);
  if (!p.ok) throw new Error(p.reason);
  return p.proposal;
}
const approve = async (w: World, p: Waiting, key: FakeAuthenticator, who: Person, leg?: SoftLeg) =>
  w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: sign(w, key, p.challenge), person: who.person, ...(leg ? { pq: await leg.sign({ challenge: p.challenge, ...C }) } : {}) });

const CARLA = { label: "Carla CFO", person: "u_carla" }, DIRK = { label: "Dirk Owner", person: "u_dirk" };
/** Another account under Carla's name, and Carla after she corrected her own. */
const NAMESAKE = { label: "Carla CFO", person: "u_other" }, RENAMED = { label: "Carla de Vries", person: "u_carla" };
const face = () => new FakeAuthenticator("platform");
const usb = () => new FakeAuthenticator("cross-platform");

describe("two people, two keys each, and post-quantum signatures (findings 3 and 30)", () => {
  async function four() {
    const w = world();
    const carla = { hw: face(), usb: usb(), leg: new SoftLeg() }, dirk = { hw: face(), usb: usb(), leg: new SoftLeg() };
    await enrol(w, carla.hw, CARLA);
    await enrol(w, dirk.hw, DIRK, { by: carla.hw });
    await securityKey(w, carla.usb, CARLA);
    await securityKey(w, dirk.usb, DIRK);
    await bindLeg(w, carla.leg, carla.hw, CARLA);
    await bindLeg(w, dirk.leg, dirk.hw, DIRK, carla.leg);
    setting(w, "approval.four_eyes_eur", "1.00");
    setting(w, "approval.second_key_eur", "1.00");
    return { w, carla, dirk, p: await waiting(w) };
  }

  it("walks to EXECUTED on the bank: each signature is kept as it is given, in either order of a person's keys, and it is paid once", async () => {
    const { w, carla, dirk, p } = await four();
    // Without her post-quantum signature nothing of hers is taken.
    expect(await approve(w, p, carla.hw, CARLA)).toMatchObject({ status: "refused", message: expect.stringMatching(/post-quantum one is missing/) as string });
    expect(count(w, "passkey_assertions", p.id)).toBe(0);
    expect(await approve(w, p, carla.hw, CARLA, carla.leg)).toMatchObject({ status: "second_key" });
    expect(count(w, "pq_leg_assertions", p.id)).toBe(1);
    // The security key signs alone: it has no post-quantum key of its own and needs none.
    expect(await approve(w, p, carla.usb, CARLA)).toMatchObject({ status: "cosigned" });
    // Dirk the other way round: the security key first.
    expect(await approve(w, p, dirk.usb, DIRK)).toMatchObject({ status: "second_key" });
    expect(status(w, p.id)).toBe("PENDING_APPROVAL");
    const last = await approve(w, p, dirk.hw, DIRK, dirk.leg);
    expect(last, JSON.stringify(last)).toMatchObject({ status: "approved" });
    expect(count(w, "pq_leg_assertions", p.id)).toBe(2);
    expect(status(w, p.id)).toBe("EXECUTED");
    expect(transfers(w)).toBe(1);
    // And what ran reads back as signed by both, with all six signatures.
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
    expect(await approve(w, p, dirk.hw, DIRK, dirk.leg)).toMatchObject({ status: "already" });
    expect(transfers(w)).toBe(1);
  });

  it.each([["carla", "deleted"], ["carla", "altered"], ["dirk", "deleted"]] as const)("nothing runs when %s's stored post-quantum signature is %s before it is paid", async (whose, what) => {
    const { w, carla, dirk, p } = await four();
    // The cancel window holds it APPROVED, so the guard is asked before anything ran.
    setting(w, "approval.cooldown_minutes", "5");
    await approve(w, p, carla.hw, CARLA, carla.leg);
    await approve(w, p, carla.usb, CARLA);
    await approve(w, p, dirk.usb, DIRK);
    expect(await approve(w, p, dirk.hw, DIRK, dirk.leg)).toMatchObject({ status: "approved", settled: null });
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
    const partner = (whose === "carla" ? carla : dirk).hw.credentialId;
    if (what === "deleted") w.db.prepare("DELETE FROM pq_leg_assertions WHERE partner_credential_id = ?").run(partner);
    else w.db.prepare("UPDATE pq_leg_assertions SET assertion_json = (SELECT assertion_json FROM pq_leg_assertions WHERE partner_credential_id <> ?) WHERE partner_credential_id = ?").run(partner, partner);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/post-quantum signature/);
  });

  it("two people without a second key: the first person's post-quantum signature is kept, and the second's completes it", async () => {
    const { w, carla, dirk, p } = await four();
    setting(w, "approval.second_key_eur", "");
    expect(await approve(w, p, carla.hw, CARLA, carla.leg)).toMatchObject({ status: "cosigned" });
    expect(await approve(w, p, dirk.hw, DIRK, dirk.leg)).toMatchObject({ status: "approved" });
    expect(status(w, p.id)).toBe("EXECUTED");
  });

  it("a security key alone still approves nothing, with post-quantum signatures required too", async () => {
    const { w, carla, p } = await four();
    setting(w, "approval.second_key_eur", "");
    expect(await approve(w, p, carla.usb, CARLA)).toMatchObject({ status: "refused", message: expect.stringMatching(/security key alone never approves/) as string });
    expect(count(w, "security_key_assertions", p.id)).toBe(0);
  });
});

describe("only your own key signs in your name (finding 4)", () => {
  it("refuses an approval with a colleague's key, and a colleague's security key: nothing is stored, nothing is paid", async () => {
    const w = world();
    const old = face(), mine = face(), oldUsb = usb();
    await enrol(w, old, DIRK);
    await enrol(w, mine, CARLA, { by: old });
    await securityKey(w, oldUsb, DIRK);
    const p = await waiting(w);
    const out = await approve(w, p, old, CARLA);
    expect(out).toMatchObject({ status: "refused", code: "not_your_key", settled: null });
    expect(out.message).toMatch(/not your approval key/);
    setting(w, "approval.second_key_eur", "1.00");
    expect(await approve(w, p, oldUsb, CARLA)).toMatchObject({ status: "refused", code: "not_your_key" });
    for (const t of ["passkey_assertions", "security_key_assertions", "second_factors", "cosignatures", "approvals"]) expect(count(w, t, p.id), t).toBe(0);
    expect(status(w, p.id)).toBe("PENDING_APPROVAL");
    // The person whose key it is, and Carla with her own, are not held up.
    setting(w, "approval.second_key_eur", "");
    expect(await approve(w, p, mine, CARLA)).toMatchObject({ status: "approved" });
  });

  it("a key with no person on record signs for nobody: the person adds a new one, vouched for by an active key", async () => {
    const w = world();
    const first = face(), next = face();
    await enrol(w, first, CARLA);
    w.db.prepare("DELETE FROM engine_passkey_people").run();
    const p = await waiting(w);
    expect(await approve(w, p, first, CARLA)).toMatchObject({ status: "refused", code: "not_your_key", message: expect.stringMatching(/add your approval key again/i) as string });
    // On the same device too: the browser is not told to refuse it.
    expect((await w.host.passkeyStart()).exclude).toEqual([]);
    // Not locked out: her new key takes the old one's place, vouched for by it, as any replacement does.
    expect(await enrol(w, next, CARLA, { by: first })).toMatchObject({ replaced: first.credentialId });
    expect(await approve(w, p, next, CARLA)).toMatchObject({ status: "approved" });
  });
});

describe("nobody makes another person's key their own by enrolling it again (findings 4 and 32)", () => {
  /** What a claim sends: the id of a key that is active already (GET /v1/engine lists them), and nothing it proves. */
  const claimed = (id: string) => ({ id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: "AA", attestationObject: "AA" } });
  const claim = (w: World, id: string, who: Person, more: { endorsement?: unknown; cosigned?: { by: string } } = {}) =>
    w.host.passkeyFinish({ code: "x", credential: claimed(id), label: who.label, person: who.person, coolingOffMs: 0, ...more });
  const whose = (w: World) => w.db.prepare("SELECT credential_id, person FROM engine_passkey_people ORDER BY rowid").all();

  it("another person's active key: refused, it stays theirs, and it signs for nobody else", async () => {
    const w = world();
    const old = face(), mine = face();
    await enrol(w, old, DIRK);
    await enrol(w, mine, CARLA, { by: old });
    const p = await waiting(w);
    const before = whose(w);
    // As it is, vouched for, with a second owner's word, and while a window of the caller's own is open.
    const vouch = () => sign(w, mine, endorsementChallenge(old.credentialId, old.spkiSha256));
    for (const more of [{}, { endorsement: vouch() }, { cosigned: { by: "u_dirk" } }]) expect(await claim(w, old.credentialId, CARLA, more)).toMatchObject({ ok: false });
    const s = await w.host.passkeyStart(undefined, undefined, { person: CARLA.person });
    expect(await w.host.passkeyFinish({ code: s.code, credential: old.register({ challenge: s.challenge, ...C }), label: CARLA.label, person: CARLA.person, endorsement: vouch() }))
      .toMatchObject({ ok: false, reason: expect.stringMatching(/already an approval key .* not yours/) as string });
    expect(whose(w)).toEqual(before);
    expect(await approve(w, p, old, CARLA)).toMatchObject({ status: "refused", code: "not_your_key" });
    // Not locked out of it either: it still signs for the person whose it is.
    expect(await approve(w, p, old, DIRK)).toMatchObject({ status: "approved" });
  });

  it("a key with nobody on record: refused, whoever asks, and it stays nobody's", async () => {
    const w = world();
    const first = face();
    await enrol(w, first, CARLA);
    w.db.prepare("DELETE FROM engine_passkey_people").run();
    const p = await waiting(w);
    for (const who of [DIRK, CARLA]) {
      expect(await claim(w, first.credentialId, who)).toMatchObject({ ok: false });
      expect(await approve(w, p, first, who)).toMatchObject({ status: "refused", code: "not_your_key" });
    }
    expect(whose(w)).toEqual([]);
  });

  it("one person's Face ID and a colleague's security key stay waiting after the colleague claimed that Face ID", async () => {
    const w = world();
    const anna = face(), bob = face(), bobUsb = usb();
    await enrol(w, anna, CARLA);
    await enrol(w, bob, DIRK, { by: anna });
    await securityKey(w, bobUsb, DIRK);
    setting(w, "approval.second_key_eur", "1.00");
    const p = await waiting(w);
    expect(await approve(w, p, anna, CARLA)).toMatchObject({ status: "second_key" });
    await claim(w, anna.credentialId, DIRK);
    expect(await approve(w, p, bobUsb, DIRK)).toMatchObject({ status: "second_key" });
    expect(status(w, p.id)).toBe("PENDING_APPROVAL");
    expect(transfers(w)).toBe(0);
  });

  it("the same person's own answer sent again is still answered, and changes nothing", async () => {
    const w = world();
    const key = face();
    const s = await w.host.passkeyStart(undefined, undefined, { person: CARLA.person });
    const sent = { code: s.code, credential: key.register({ challenge: s.challenge, ...C }), label: CARLA.label, person: CARLA.person };
    const first = await w.host.passkeyFinish(sent);
    expect(first).toMatchObject({ ok: true, credential_id: key.credentialId, how: "first" });
    expect(await w.host.passkeyFinish(sent)).toEqual(first);
    expect(whose(w)).toEqual([{ credential_id: key.credentialId, person: CARLA.person }]);
  });

  it("a registration is finished by the person who started it: another's new key, waiting or not, is not taken over", async () => {
    const w = world();
    const carla = face(), next = face();
    await enrol(w, carla, CARLA);
    const s = await w.host.passkeyStart(undefined, undefined, { person: DIRK.person });
    const sent = { code: s.code, credential: next.register({ challenge: s.challenge, ...C }) };
    const vouched = () => sign(w, carla, endorsementChallenge(next.credentialId, next.spkiSha256));
    const other = () => w.host.passkeyFinish({ ...sent, label: CARLA.label, person: CARLA.person, endorsement: vouched() });
    expect(await other()).toMatchObject({ ok: false, reason: expect.stringMatching(/started by someone else/) as string });
    // Waiting for its vouch now: the same answer, also to one who knows only its id.
    expect(await w.host.passkeyFinish({ ...sent, label: DIRK.label, person: DIRK.person })).toMatchObject({ ok: false, code: "endorsement_required" });
    expect(await other()).toMatchObject({ ok: false });
    expect(await claim(w, next.credentialId, CARLA, { endorsement: vouched() })).toMatchObject({ ok: false });
    expect(passkeyIds(w)).toEqual([carla.credentialId]);
    expect(await w.host.passkeyFinish({ ...sent, label: DIRK.label, person: DIRK.person, endorsement: vouched() })).toMatchObject({ ok: true, how: "endorsed" });
    expect(whose(w)).toEqual([{ credential_id: carla.credentialId, person: CARLA.person }, { credential_id: next.credentialId, person: DIRK.person }]);
  });

  it("whose a new key is, and how long it waits, is written with the key or the key is not enrolled", async () => {
    const w = world();
    const first = face(), next = face();
    await enrol(w, first, CARLA);
    const s = await w.host.passkeyStart(undefined, undefined, { person: DIRK.person });
    w.db.exec("CREATE TRIGGER no_person BEFORE INSERT ON engine_passkey_people BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    const out = await w.host.passkeyFinish({ code: s.code, credential: next.register({ challenge: s.challenge, ...C }), label: DIRK.label, person: DIRK.person, endorsement: sign(w, first, endorsementChallenge(next.credentialId, next.spkiSha256)) });
    expect(out).toMatchObject({ ok: false });
    expect(passkeyIds(w)).toEqual([first.credentialId]);
  });

  it("each registration has a user handle of its own: a device keeps the key it has beside the new one", async () => {
    const w = world();
    const [a, b] = [await w.host.passkeyStart(undefined, undefined, { person: CARLA.person }), await w.host.passkeyStart(undefined, undefined, { person: CARLA.person })];
    expect(a.user_id).toMatch(/^[\w-]{22}$/);
    expect(b.user_id).not.toBe(a.user_id);
  });
});

describe("a new key replaces only its own person's (finding 31)", () => {
  it("a second account under the same name enrols: the first person's key stays active, and so does what it signed", async () => {
    const w = world();
    const anna = face(), dirk = face(), other = face();
    await enrol(w, anna, CARLA);
    await enrol(w, dirk, DIRK, { by: anna });
    setting(w, "approval.four_eyes_eur", "1.00");
    const p = await waiting(w);
    expect(await approve(w, p, anna, CARLA)).toMatchObject({ status: "cosigned" });
    const out = await enrol(w, other, NAMESAKE, { by: dirk });
    expect(out.replaced).toBeUndefined();
    expect(keyRow(w, "passkeys", anna.credentialId)).toEqual({ status: "ACTIVE", label: "Carla CFO" });
    expect(keyRow(w, "passkeys", other.credentialId)).toEqual({ status: "ACTIVE", label: "Carla CFO (key 2)" });
    expect(status(w, p.id)).toBe("PENDING_APPROVAL");
    // Same name, so still not a second pair of eyes (src/policy/samePeople.ts); another person completes it.
    expect((await approve(w, p, other, NAMESAKE)).status).toBe("refused");
    expect(await approve(w, p, dirk, DIRK)).toMatchObject({ status: "approved" });
    // Each replaces their own key afterwards, never the other's.
    const again = face();
    expect(await enrol(w, again, NAMESAKE, { by: dirk })).toMatchObject({ replaced: other.credentialId });
    expect(keyRow(w, "passkeys", anna.credentialId).status).toBe("ACTIVE");
  });
});

describe("the two keys of one person (findings 32 and 34)", () => {
  it("one person's Face ID and a namesake's security key stay waiting, and the guard refuses them stored as an approval", async () => {
    const w = world();
    const anna = face(), bob = face(), bobUsb = usb();
    await enrol(w, anna, CARLA);
    await enrol(w, bob, NAMESAKE, { by: anna });
    await securityKey(w, bobUsb, NAMESAKE);
    setting(w, "approval.second_key_eur", "1.00");
    const p = await waiting(w);
    expect(await approve(w, p, anna, CARLA)).toMatchObject({ status: "second_key" });
    expect(await approve(w, p, bobUsb, NAMESAKE)).toMatchObject({ status: "second_key", message: expect.stringMatching(/Approve with Face ID too/) as string });
    expect(status(w, p.id)).toBe("PENDING_APPROVAL");
    expect((await w.host.proposal(p.id))!.second_key!.people).toMatchObject([{ passkey: anna.credentialId, security_key: false, passkeys: [anna.credentialId] }, { passkey: null, security_key: true, passkeys: [bob.credentialId] }]);
    // The same two genuine signatures written in as one person's approval: the execution guard tells the people apart.
    w.db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'Carla CFO (passkey and security key)', 'passkey', ?, ?)").run(p.id, p.terms_sha256, p.terms_sha256.slice(0, 8), w.clock.now.toISOString());
    w.db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(p.id);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/no stored security key signature of the same person/);
  });

  it("registering a security key asks for your own approval key, whoever carries your name", async () => {
    const w = world();
    await enrol(w, face(), CARLA);
    expect(await w.host.securityKeyStart(NAMESAKE)).toMatchObject({ ok: false, reason: expect.stringMatching(/add your passkey \(Face ID\) first/) as string });
  });

  it("a name changed between the passkey and the security key: both still count as one person's", async () => {
    const w = world();
    const phone = face(), key = usb();
    await enrol(w, phone, CARLA);
    await securityKey(w, key, RENAMED);
    setting(w, "approval.second_key_eur", "1.00");
    const p = await waiting(w);
    expect(await approve(w, p, phone, RENAMED)).toMatchObject({ status: "second_key" });
    expect((await w.host.proposal(p.id))!.second_key!.people).toMatchObject([{ passkey: phone.credentialId, security_key: false, passkeys: [phone.credentialId] }]);
    expect(await approve(w, p, key, RENAMED)).toMatchObject({ status: "approved" });
    expect(status(w, p.id)).toBe("EXECUTED");
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
  });

  it("a name changed between two passkeys: the security key still completes the new one", async () => {
    const w = world();
    const old = face(), next = face(), key = usb();
    await enrol(w, old, CARLA);
    await securityKey(w, key, CARLA);
    await enrol(w, next, RENAMED, { by: old });
    expect(await w.host.revokeKey({ credential_id: old.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true });
    setting(w, "approval.second_key_eur", "1.00");
    const p = await waiting(w);
    expect(await approve(w, p, key, RENAMED)).toMatchObject({ status: "second_key" });
    expect(await approve(w, p, next, RENAMED)).toMatchObject({ status: "approved" });
    expect(status(w, p.id)).toBe("EXECUTED");
  });

  it("a company from before: its security keys get the person whose passkey alone has that name; one that could be two people's is nobody's until it is added again", async () => {
    const w = world();
    const phone = face(), key = usb();
    await enrol(w, phone, CARLA);
    await securityKey(w, key, CARLA);
    const before = () => { w.db.exec("ALTER TABLE security_keys DROP COLUMN person"); w.db.exec("ALTER TABLE security_key_windows DROP COLUMN person"); };
    before();
    setting(w, "approval.second_key_eur", "1.00");
    const p = await waiting(w);
    expect(await approve(w, p, phone, CARLA)).toMatchObject({ status: "second_key" });
    expect(await approve(w, p, key, CARLA)).toMatchObject({ status: "approved" });
    // Two accounts under one name: whose it was cannot be told from a name.
    await enrol(w, face(), NAMESAKE, { by: phone });
    before();
    const s = await w.host.securityKeyStart(CARLA);
    if (!s.ok) throw new Error(s.reason);
    expect(s.exclude).not.toContain(key.credentialId);
    expect(w.db.prepare("SELECT person FROM security_keys").get()).toEqual({ person: null });
  });
});

describe("a company from before 22 December: whose a security key is was known by name only", () => {
  /** The ledger as it was: no person on a security key or its registration. */
  const before = (w: World) => { w.db.exec("ALTER TABLE security_keys DROP COLUMN person"); w.db.exec("ALTER TABLE security_key_windows DROP COLUMN person"); };
  const later = (w: World, minutes: number) => { w.clock.now = new Date(w.clock.now.getTime() + minutes * 60_000); vi.setSystemTime(w.clock.now); };
  const refusals = (w: World) => (w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event IN ('execution.refused_unsigned', 'execution.blocked')").get() as { n: number }).n;
  const kept = (w: World) => w.db.prepare("SELECT person, status, label FROM security_keys ORDER BY rowid").all();
  /** The old code revoked a person's passkeys and left their security key as it was. */
  const asOldCodeLeftIt = (w: World, key: FakeAuthenticator) => w.db.prepare("UPDATE security_keys SET status = 'ACTIVE', label = 'Carla CFO' WHERE credential_id = ?").run(key.credentialId);
  /** A payment signed with both keys, waiting in its cancel window. */
  async function signed() {
    const w = world();
    const phone = face(), key = usb();
    await enrol(w, phone, CARLA);
    await securityKey(w, key, CARLA);
    setting(w, "approval.second_key_eur", "1.00");
    setting(w, "approval.cooldown_minutes", "5");
    const p = await waiting(w);
    await approve(w, p, phone, CARLA);
    expect(await approve(w, p, key, CARLA)).toMatchObject({ status: "approved", settled: null });
    await w.host.confirmation({ proposal_id: p.id, delivered: true });
    return { w, phone, key, p };
  }

  it.each(["after a restart", "on a ledger nothing has opened since"])("a payment signed with both keys is paid when its window ends, %s", async (how) => {
    const { w, p } = await signed();
    before(w);
    if (how === "after a restart") w.reopen();
    later(w, 6);
    // The alarm's own call: no page was opened in between.
    expect(await w.host.retry(p.id)).toMatchObject({ status: "retried" });
    expect(status(w, p.id)).toBe("EXECUTED");
    expect(transfers(w)).toBe(1);
    expect(refusals(w)).toBe(0);
  });

  it("two accounts under the name: it is not paid; it goes back to be signed again, and the key is no longer active", async () => {
    const { w, phone, key, p } = await signed();
    await enrol(w, face(), NAMESAKE, { by: phone });
    before(w);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/no stored security key signature of the same person/);
    w.reopen();
    expect(status(w, p.id)).toBe("NEEDS_REAPPROVAL");
    // What the cloud tells every owner (cloud/src/keylog/revocations.ts).
    expect(w.host.stoppedAtOpen).toEqual({ keys: [key.credentialId], voided: [p.id] });
    // Not told yet (the open failed after this): the next open still names them, until the owners were told.
    w.reopen();
    expect(w.host.stoppedAtOpen).toEqual({ keys: [key.credentialId], voided: [p.id] });
    w.host.stoppedAtOpenTold();
    w.reopen();
    expect(w.host.stoppedAtOpen).toEqual({ keys: [], voided: [] });
    later(w, 6);
    expect(await w.host.retry(p.id)).toMatchObject({ status: "nothing_to_retry" });
    expect(transfers(w)).toBe(0);
    expect(refusals(w)).toBe(0);
    expect(kept(w)).toEqual([{ person: null, status: "REVOKED", label: "Carla CFO" }]);
    // Not locked out: she registers it again.
    const s = await w.host.securityKeyStart(CARLA);
    if (!s.ok) throw new Error(s.reason);
    expect(s.exclude).not.toContain(key.credentialId);
  });

  it("a copy that is only read says the same of a payment that ran: signed with both keys", async () => {
    const { w, p } = await signed();
    later(w, 6);
    await w.host.retry(p.id);
    expect(status(w, p.id)).toBe("EXECUTED");
    before(w);
    w.db.pragma("query_only = ON");
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
  });

  it("an erased person's key never becomes a later colleague's with the same name; it stops, and the name goes from it", async () => {
    const w = world();
    const gone = usb();
    await enrol(w, face(), CARLA);
    await securityKey(w, gone, CARLA);
    await w.host.forgetPasskey("u_carla");
    asOldCodeLeftIt(w, gone);
    later(w, 60);
    await enrol(w, face(), NAMESAKE);
    before(w);
    w.reopen();
    expect(kept(w)).toEqual([{ person: null, status: "REVOKED", label: "[erased]" }]);
    expect((await w.host.status()).security_keys).toEqual([]);
  });

  it("someone erased before the key was registered takes it from nobody", async () => {
    const w = world();
    await enrol(w, face(), DIRK);
    later(w, 60);
    await w.host.forgetPasskey("u_dirk");
    later(w, 60);
    await enrol(w, face(), CARLA);
    await securityKey(w, usb(), CARLA);
    before(w);
    w.reopen();
    expect(kept(w)).toEqual([{ person: "u_carla", status: "ACTIVE", label: "Carla CFO" }]);
  });

  it("a key older than the first passkey of the only person with its name is not theirs", async () => {
    const { w, phone } = await signed();
    w.db.prepare("UPDATE passkeys SET enrolled_at = '2026-11-11T09:00:00.000Z' WHERE credential_id = ?").run(phone.credentialId);
    before(w);
    w.reopen();
    expect(kept(w)).toMatchObject([{ person: null, status: "REVOKED" }]);
  });

  it.each(["deactivation", "recovery"] as const)("a key from before its person's %s stops; one registered since stays theirs", async (why) => {
    const w = world();
    const old = usb(), next = usb();
    await enrol(w, face(), CARLA);
    await securityKey(w, old, CARLA);
    later(w, 60);
    await w.host.forgetPasskey("u_carla", why === "recovery" ? { why, enrolledBefore: w.clock.now.toISOString() } : { why });
    if (why !== "recovery") await w.host.admitPasskey("u_carla"); // reactivated
    asOldCodeLeftIt(w, old);
    later(w, 60);
    await enrol(w, face(), CARLA);
    await securityKey(w, next, CARLA);
    before(w);
    w.reopen();
    expect(kept(w)).toEqual([{ person: "u_carla", status: "REVOKED", label: "Carla CFO" }, { person: "u_carla", status: "ACTIVE", label: "Carla CFO" }]);
  });

  it("a ledger that knows no person ids at all keeps its keys", async () => {
    const { w, p } = await signed();
    w.db.prepare("DELETE FROM engine_passkey_people").run();
    before(w);
    w.reopen();
    expect(kept(w)).toEqual([{ person: null, status: "ACTIVE", label: "Carla CFO" }]);
    later(w, 6);
    await w.host.retry(p.id);
    expect(status(w, p.id)).toBe("EXECUTED");
  });
});

describe("a security key stops with its person, or when it is lost (finding 33)", () => {
  async function half(order: "key first" | "both") {
    const w = world();
    const phone = face(), dirk = face(), key = usb();
    await enrol(w, phone, CARLA);
    await enrol(w, dirk, DIRK, { by: phone });
    await securityKey(w, key, CARLA);
    setting(w, "approval.second_key_eur", "1.00");
    setting(w, "approval.cooldown_minutes", "5");
    const p = await waiting(w);
    expect(await approve(w, p, key, CARLA)).toMatchObject({ status: "second_key" });
    if (order === "both") expect(await approve(w, p, phone, CARLA)).toMatchObject({ status: "approved", settled: null });
    return { w, phone, dirk, key, p };
  }

  it.each([["erasure", "[erased]"], ["deactivation", "Carla CFO (revoked: access removed)"], ["recovery", "Carla CFO (revoked: owner recovery)"]] as const)("%s: the security key is revoked with the passkey, and the payment it half signed goes back", async (why, label) => {
    const { w, key, p } = await half("key first");
    const out = await w.host.forgetPasskey("u_carla", why === "recovery" ? { why, enrolledBefore: w.clock.now.toISOString() } : { why });
    expect(out).toMatchObject({ revoked: 1, security_keys: 1, voided: [p.id] });
    expect(keyRow(w, "security_keys", key.credentialId)).toEqual({ status: "REVOKED", label });
    expect(status(w, p.id)).toBe("NEEDS_REAPPROVAL");
  });

  it("a lost one is removed by its own person: never by another, what it signed goes back, and the passkey stays", async () => {
    const { w, phone, key, p } = await half("both");
    expect(await w.host.revokeKey({ credential_id: key.credentialId, by: "u_dirk", mode: "own" })).toMatchObject({ ok: false });
    expect(await w.host.revokeKey({ credential_id: key.credentialId, by: "u_dirk", mode: "veto" })).toMatchObject({ ok: false });
    expect((await w.host.status()).security_keys).toEqual([{ credential_id: key.credentialId, label: "Carla CFO", person: "u_carla" }]);
    expect(await w.host.revokeKey({ credential_id: key.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true, person: "u_carla", kind: "security_key", voided: [p.id] });
    expect(status(w, p.id)).toBe("NEEDS_REAPPROVAL");
    expect(keyRow(w, "passkeys", phone.credentialId).status).toBe("ACTIVE");
    expect((await w.host.status()).security_keys).toEqual([]);
    expect(await approve(w, p, key, CARLA)).toMatchObject({ status: expect.stringMatching(/refused|already/) as string });
  });

  it("a restore brings none back: a security key revoked after the copy was made is revoked again", async () => {
    const { w, key, p } = await half("both");
    expect(await w.host.reapplyRevocations([key.credentialId], "revoked before a restore")).toEqual({ revoked: [key.credentialId], voided: [p.id] });
    expect(keyRow(w, "security_keys", key.credentialId).status).toBe("REVOKED");
  });
});

describe("who signed, on a payment that needs two people and two keys (finding 51)", () => {
  it("names the first person by their approval passkey, also when the security key signed last, and for a row from before", async () => {
    const w = world();
    const phone = face(), key = usb(), dirk = face();
    await enrol(w, phone, CARLA);
    await enrol(w, dirk, DIRK, { by: phone });
    await securityKey(w, key, CARLA);
    setting(w, "approval.second_key_eur", "1.00");
    setting(w, "approval.four_eyes_eur", "1.00");
    const p = await waiting(w);
    await approve(w, p, phone, CARLA);
    expect(await approve(w, p, key, CARLA)).toMatchObject({ status: "cosigned" });
    expect((await w.host.proposal(p.id))!.cosigned_by).toEqual([phone.credentialId]);
    w.db.prepare("UPDATE cosignatures SET credential_id = ?").run(key.credentialId);
    expect((await w.host.proposal(p.id))!.cosigned_by).toEqual([phone.credentialId]);
  });
});
