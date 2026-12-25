// Approver-key transparency in the engine (src/keylog, docs/security/key-transparency.md): every approval key enrolled,
// replaced or revoked is an entry of the company's append-only key log, under a hybrid-signed tree head (Ed25519 +
// ML-DSA-65), and the execution guard (src/policy/signedApproval.ts) counts a passkey's signature only as the log holds
// its key. The refusals, each with the success beside it:
//   - a key written straight into the database, without a log entry: its approval is refused, and the alarm raised;
//   - a key swapped in the database under an enrolled key's id: refused;
//   - a key the log revoked (even if the database row is set ACTIVE again): refused;
//   - an enrolment no active approval key signed for, beyond the first: refused, and the key is not enrolled;
//   - a key enrolled on an operator's word, before its cooling-off ends (even with the engine's own record of it gone);
//   - a log that forks (rewritten, even re-signed with the log key) or is cut back: refused and alarmed;
//   - a tampered entry: refused, and its proof fails;
//   - another company's log, entry or proof: refused, and never in this company's answer.
// Test money only: the stand-in bank; software authenticators; no network.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, endorsementChallenge, endorsementHash as hostEndorsementHash, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { endorsementHash, KeyLogEntry, canonicalJson } from "../src/keylog/entry.js";
import { headRefusal, keyLogSignerFromSeed, signTreeHead, TreeHead, type KeyLogSigner } from "../src/keylog/head.js";
import { adoptActiveKeys, appendKeyEvent, dropKeyLog, keyLogLastSeen, keyLogProofs, keyLogView, useKeyLog, type KeyLogAlarm } from "../src/keylog/log.js";
import { entryBytes } from "../src/keylog/entry.js";
import { leafHashOf, rootOf, verifyInclusion } from "../src/keylog/merkle.js";
import { beginExecution } from "../src/policy/approvals.js";
import { approvalSignatureRefusal } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { sealPasskey } from "../src/passkey/seal.js";
import { assertionOf } from "../src/keylog/hooks.js";
import { checkInclusion, checkKeyLog, type KeyLogAnswer, type KeyLogEntry as SdkEntry, type KeyLogHead } from "../sdk/typescript/src/keylog.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { PqAuthenticator } from "./support/pqAuthenticator.js";
import { bareEnv, PYTHON, runText } from "./support/commands.js";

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

interface World { db: DB; host: EngineHost; clock: { now: Date }; counters: Map<string, number>; signer: KeyLogSigner; alarms: KeyLogAlarm[]; tenant: string }

/** A company's engine with its key log on (log key from a fixed test seed per company). */
function world(o: { tenant?: string; log?: boolean } = {}): World {
  const db = openDb(":memory:");
  useDocStore(db, memoryDocs());
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store);
  const clock = { now: new Date("2026-11-10T09:00:00Z") };
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Keylog Co", lang: "en" }, vault: null, feed: null, now: () => clock.now });
  const tenant = o.tenant ?? "t_acme";
  const seed = Buffer.alloc(32, tenant.length + tenant.charCodeAt(tenant.length - 1));
  const signer = keyLogSignerFromSeed(seed, Buffer.from(tenant.padEnd(16, "-")).subarray(0, 16).toString("hex"));
  const w: World = { db, host, clock, counters: new Map(), signer, alarms: [], tenant };
  if (o.log !== false) logOn(w);
  return w;
}
const logOn = (w: World, lastSeen: { size: number; root: string } | null = null) =>
  useKeyLog(w.db, { tenantId: w.tenant, logId: w.signer.logId, pinned: w.signer, signer: w.signer, lastSeen, onAlarm: (a) => w.alarms.push(a) });

function sign(w: World, phone: FakeAuthenticator | PqAuthenticator, challenge: string) {
  const n = (w.counters.get(phone.credentialId) ?? 0) + 1;
  w.counters.set(phone.credentialId, n);
  return phone.sign({ challenge, origin: ORIGIN, rpId: RP, counter: n });
}

async function enrol(w: World, phone: FakeAuthenticator | PqAuthenticator, who: { label: string; person: string }, more: { add?: boolean; by?: FakeAuthenticator; cosigned?: string; coolingOffMs?: number } = {}) {
  const s = await w.host.passkeyStart(undefined, more.add ? { person: who.person } : undefined);
  const credential = phone.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP });
  return w.host.passkeyFinish({ code: s.code, credential, label: who.label, person: who.person,
    ...(more.by ? { endorsement: sign(w, more.by, endorsementChallenge(phone.credentialId, phone.spkiSha256)) } : {}),
    ...(more.cosigned ? { cosigned: { by: more.cosigned } } : {}), ...(more.coolingOffMs !== undefined ? { coolingOffMs: more.coolingOffMs } : {}) });
}

async function waiting(w: World, text = EN) {
  await w.host.seed();
  const up = await w.host.upload({ bytes: await pdfOf(text), filename: text === EN ? "bergtex.pdf" : "lagerhaus.pdf" });
  const p = await w.host.propose(up.invoice!.id);
  if (!p.ok) throw new Error(p.reason);
  return p.proposal;
}
/** Approved with `phone`'s signature over the exact terms, held before it is paid (the guard is then asked on its own). */
const held = async (w: World, phone: FakeAuthenticator | PqAuthenticator, p: { id: string; terms_sha256: string; challenge: string }) =>
  w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: sign(w, phone, p.challenge), hold: true });
const paid = (w: World) => (w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'proposal.executed'").get() as { n: number }).n;
const entries = (w: World) => (w.db.prepare("SELECT entry_json FROM keylog_entries WHERE tenant_id = ? ORDER BY seq").all(w.tenant) as { entry_json: string }[]).map((r) => KeyLogEntry.parse(JSON.parse(r.entry_json)));
const pins = (w: World) => ({ logId: w.signer.logId, ed25519: w.signer.publicKey, mlDsa65: w.signer.pqPublicKey });
const mlDsa65 = (pub: Uint8Array, msg: Uint8Array, sig: Uint8Array, ctx: Uint8Array) => ml_dsa65.verify(sig, msg, pub, { context: ctx });
const answer = (w: World, q: { from?: number; credential?: string } = {}) => keyLogProofs(w.db, q) as unknown as KeyLogAnswer;

/** A key the attacker made on their own (its COSE key as a ledger would pin it), never enrolled through this company. */
async function outsideKey(evil: FakeAuthenticator): Promise<string> {
  const o = world({ tenant: "t_elsewhere", log: false });
  await enrol(o, evil, { label: "Mallory", person: "u_mallory" });
  return (o.db.prepare("SELECT public_key FROM passkeys WHERE credential_id = ?").get(evil.credentialId) as { public_key: string }).public_key;
}
/**
 * A key written straight into the database, and sealed as the ceremony would seal it: the attacker holds the seal key
 * too (a cloud compromise), or sealing is off. The enrolment seal (src/passkey/seal.ts) then stops nothing; the log does.
 */
function writeKeyStraightIn(w: World, credentialId: string, cose: string, label: string) {
  const at = w.clock.now.toISOString();
  w.db.prepare(`INSERT INTO passkeys (credential_id, public_key, counter, transports, rp_id, origin, label, aaguid, registration_json, enrolled_at, status)
    VALUES (?, ?, 0, NULL, ?, ?, ?, NULL, '{}', ?, 'ACTIVE')`).run(credentialId, cose, RP, ORIGIN, label, at);
  sealPasskey(w.db, { credential_id: credentialId, public_key: cose, rp_id: RP, origin: ORIGIN, label, enrolled_at: at });
}
/** A key's public key swapped in its database row, and sealed again (as above). */
function swapKeyInDatabase(w: World, credentialId: string, cose: string) {
  w.db.prepare("UPDATE passkeys SET public_key = ? WHERE credential_id = ?").run(cose, credentialId);
  const r = w.db.prepare("SELECT credential_id, public_key, rp_id, origin, label, enrolled_at FROM passkeys WHERE credential_id = ?").get(credentialId) as Parameters<typeof sealPasskey>[1];
  sealPasskey(w.db, r);
}
const trimmed = (a: unknown) => assertionOf(a)!;

const CARLA = { label: "Carla CFO", person: "u_carla" }, DIRK = { label: "Dirk Owner", person: "u_dirk" };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

describe("the key log records every key event, signed", () => {
  it("the first key (first_key), a key vouched for by it (approver_key, with the signature itself), and a revocation; their approvals stand", { timeout: 30_000 }, async () => {
    const w = world();
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator(), safe = new FakeAuthenticator("cross-platform");
    expect(await enrol(w, carla, CARLA)).toMatchObject({ ok: true, how: "first" });
    expect(await enrol(w, dirk, DIRK, { by: carla, coolingOffMs: 0 })).toMatchObject({ ok: true, how: "endorsed" });
    expect(await enrol(w, safe, CARLA, { add: true, by: carla, coolingOffMs: 0 })).toMatchObject({ ok: true });
    expect(await w.host.revokeKey({ credential_id: safe.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true });
    const log = entries(w);
    expect(log.map((e) => [e.seq, e.event, e.credential_id, e.authorised_by.kind])).toEqual([
      [0, "enrol", carla.credentialId, "first_key"], [1, "enrol", dirk.credentialId, "approver_key"], [2, "enrol", safe.credentialId, "approver_key"], [3, "revoke", safe.credentialId, "operator"]]);
    expect(log[1]!.fingerprint).toBe(dirk.spkiSha256);
    expect(log[1]!.algorithm).toBe("ES256");
    expect(log[1]!.authorised_by).toMatchObject({ kind: "approver_key", credential_id: carla.credentialId, fingerprint: carla.spkiSha256 });
    // The engine asks for the same endorsement the log keeps.
    expect(endorsementHash(dirk.credentialId, dirk.spkiSha256)).toBe(hostEndorsementHash(dirk.credentialId, dirk.spkiSha256));
    // Each event signed a new head; the latest covers all four, signed with both keys.
    const head = TreeHead.parse(JSON.parse((w.db.prepare("SELECT head_json FROM keylog_heads WHERE tenant_id = ? ORDER BY size DESC LIMIT 1").get(w.tenant) as { head_json: string }).head_json));
    expect(head).toMatchObject({ size: 4, root: rootOf(log.map((e) => leafHashOf(entryBytes(e)))), sig_scheme: "ed25519+ml-dsa-65", log: w.signer.logId });
    expect(headRefusal(head, w.signer, w.signer.logId)).toBeNull();
    // Approvals by both active keys stand; the view lists exactly the keys that can approve.
    const p = await waiting(w);
    expect((await held(w, dirk, p)).held).toBe(true);
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
    const view = keyLogView(w.db, w.clock.now);
    expect(view.state).toBe("ok");
    expect(view.keys.filter((k) => k.can_approve).map((k) => k.credential_id)).toEqual([carla.credentialId, dirk.credentialId]);
    expect(view.keys.find((k) => k.credential_id === safe.credentialId)).toMatchObject({ status: "revoked", can_approve: false, database: "revoked" });
    expect(view.unlogged).toEqual([]);
    expect(w.alarms).toEqual([]);
    // The SDK's verifier, with the pins alone, reaches the same list.
    const r = checkKeyLog(answer(w), { pins: pins(w), mlDsa65, now: w.clock.now });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.pq).toBe("verified");
      expect(r.keys.filter((k) => k.can_approve).map((k) => k.credential_id)).toEqual([carla.credentialId, dirk.credentialId]);
      expect(r.problems).toEqual([]);
    }
  });

  it("logs a post-quantum (ML-DSA-65) passkey with its algorithm and fingerprint; it vouches for the next key, and both approve", { timeout: 30_000 }, async () => {
    const w = world();
    const pq = new PqAuthenticator(-49), dirk = new FakeAuthenticator();
    expect(await enrol(w, pq, CARLA)).toMatchObject({ ok: true, how: "first" });
    const s = await w.host.passkeyStart();
    const out = await w.host.passkeyFinish({ code: s.code, credential: dirk.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), label: DIRK.label, person: DIRK.person,
      endorsement: sign(w, pq, endorsementChallenge(dirk.credentialId, dirk.spkiSha256)), coolingOffMs: 0 });
    expect(out).toMatchObject({ ok: true, how: "endorsed" });
    expect(entries(w).map((e) => [e.algorithm, e.fingerprint])).toEqual([["ML-DSA-65", pq.spkiSha256], ["ES256", dirk.spkiSha256]]);
    const p = await waiting(w);
    expect((await held(w, pq, p)).held).toBe(true);
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
    // The SDK checks an ML-DSA endorsement with the verifier it is handed, and refuses to guess without one.
    const ok = checkKeyLog(answer(w), { pins: pins(w), mlDsa65, mlDsaAssertion: (_alg, pub, data, sig) => ml_dsa65.verify(sig, data, pub) });
    expect(ok.ok && ok.keys.every((k) => k.can_approve)).toBe(true);
    const unchecked = checkKeyLog(answer(w), { pins: pins(w), mlDsa65 });
    expect(unchecked.ok && unchecked.keys.find((k) => k.credential_id === dirk.credentialId)).toMatchObject({ can_approve: false, problem: expect.stringMatching(/not checked here/) as string });
  });

  it("switched on for a company that already has keys: the oldest is its first key, each other adopted (trust on first use); both approve", { timeout: 30_000 }, async () => {
    const w = world({ log: false });
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    await enrol(w, dirk, DIRK, { by: carla, coolingOffMs: 0 });
    logOn(w);
    expect(adoptActiveKeys(w.db, w.clock.now)).toBe(2);
    expect(adoptActiveKeys(w.db, w.clock.now)).toBe(0);
    expect(entries(w).map((e) => e.authorised_by)).toEqual([{ kind: "first_key" }, { kind: "operator", how: "adopted", by: "the key log was switched on" }]);
    const p = await waiting(w);
    expect((await held(w, dirk, p)).held).toBe(true);
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
  });
});

describe("the execution guard refuses a key the log does not hold as it signed", () => {
  it("a key written straight into the database, without a log entry: refused, nothing paid, the alarm raised and the key listed as unlogged", { timeout: 30_000 }, async () => {
    const w = world();
    const carla = new FakeAuthenticator(), evil = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    writeKeyStraightIn(w, evil.credentialId, await outsideKey(evil), "Carla CFO (key 2)");
    const p = await waiting(w);
    // The approval ceremony reads the database, so it takes the signature; the guard, before money moves, does not.
    expect((await held(w, evil, p)).held).toBe(true);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/is not in the company's key log/);
    expect(() => beginExecution(w.db, p.id, () => {}, w.clock.now)).toThrow(/execution_refused_unsigned: .*not in the company's key log/);
    expect(paid(w)).toBe(0);
    expect(w.alarms.map((a) => a.kind)).toContain("unlogged_key");
    expect(keyLogView(w.db, w.clock.now).unlogged.map((u) => u.credential_id)).toEqual([evil.credentialId]);
    // The same approval by a logged key stands.
    const w2 = world({ tenant: "t_acme2" });
    await enrol(w2, carla, CARLA);
    const p2 = await waiting(w2);
    expect((await held(w2, carla, p2)).held).toBe(true);
    expect(approvalSignatureRefusal(w2.db, p2.id)).toBeNull();
  });

  it("a key swapped in the database under an enrolled key's id: refused (the log holds the enrolled key's fingerprint)", { timeout: 30_000 }, async () => {
    const w = world();
    const carla = new FakeAuthenticator(), evil = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    const cose = await outsideKey(evil);
    swapKeyInDatabase(w, carla.credentialId, cose);
    Object.defineProperty(evil, "credentialId", { value: carla.credentialId });
    const p = await waiting(w);
    expect((await held(w, evil, p)).held).toBe(true);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/public key for it is not the one the key log enrolled/);
    expect(w.alarms.map((a) => a.kind)).toContain("unlogged_key");
  });

  it("a key the log revoked: refused, even with its database row set ACTIVE again; a payment it signed and that ran stays signed", { timeout: 30_000 }, async () => {
    const phone = new FakeAuthenticator(), safe = new FakeAuthenticator("cross-platform");
    const twoKeys = async () => {
      const w = world();
      await enrol(w, phone, CARLA);
      await enrol(w, safe, CARLA, { add: true, by: phone, coolingOffMs: 0 });
      return w;
    };
    const revokeSafe = async (w: World) => {
      w.clock.now = new Date(w.clock.now.getTime() + 60_000);
      expect(await w.host.revokeKey({ credential_id: safe.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true });
      expect(entries(w).at(-1)).toMatchObject({ event: "revoke", credential_id: safe.credentialId, authorised_by: { kind: "operator", how: "own", by: "u_carla" } });
      // Whoever writes the database sets the row back.
      w.db.prepare("UPDATE passkeys SET status = 'ACTIVE' WHERE credential_id = ?").run(safe.credentialId);
    };
    // Signed and held, then the key revoked: refused by the log alone.
    const w = await twoKeys();
    const p = await waiting(w);
    expect((await held(w, safe, p)).held).toBe(true);
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
    await revokeSafe(w);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/was revoked in the key log/);
    // The revocation sent the payment back; the database writer puts it back to APPROVED as well.
    w.db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(p.id);
    expect(() => beginExecution(w.db, p.id, () => {}, w.clock.now)).toThrow(/revoked in the key log/);
    expect(paid(w)).toBe(0);
    // Signed and paid before the key was revoked: what ran stays on record as signed.
    const v = await twoKeys();
    const ran = await waiting(v);
    expect((await v.host.approve({ proposal_id: ran.id, terms_sha256: ran.terms_sha256, credential: sign(v, safe, ran.challenge) })).status).toBe("approved");
    expect(paid(v)).toBe(1);
    await revokeSafe(v);
    expect(approvalSignatureRefusal(v.db, ran.id)).toBeNull();
  });

  it("a key enrolled on an operator's word (a second owner's co-signature): refused before its cooling-off ends, even with the engine's record of it deleted", { timeout: 30_000 }, async () => {
    const w = world();
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    expect(await enrol(w, dirk, DIRK, { cosigned: "u_carla" })).toMatchObject({ ok: true, how: "cosigned" });
    expect(entries(w)[1]).toMatchObject({ authorised_by: { kind: "operator", how: "cosigned", by: "u_carla" }, not_before: new Date(w.clock.now.getTime() + 72 * HOUR).toISOString() });
    w.db.prepare("DELETE FROM engine_passkey_trust WHERE credential_id = ?").run(dirk.credentialId);
    const p = await waiting(w);
    expect((await held(w, dirk, p)).held).toBe(true);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/operator's word and approves nothing before/);
  });
});

describe("an enrolment no active approval key signed for (beyond the first) is refused", () => {
  it("an endorsement by a key the log does not hold: the engine's ceremony would take it, the log does not, and the new key is not enrolled", { timeout: 30_000 }, async () => {
    const w = world();
    const carla = new FakeAuthenticator(), evil = new FakeAuthenticator(), next = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    writeKeyStraightIn(w, evil.credentialId, await outsideKey(evil), "Mallory");
    const out = await enrol(w, next, DIRK, { by: evil, coolingOffMs: 0 });
    expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/the key log refuses this enrol: .*not in the log/) as string });
    expect(w.db.prepare("SELECT status FROM passkeys WHERE credential_id = ?").get(next.credentialId)).toBeUndefined();
    expect(entries(w)).toHaveLength(1);
    expect(w.alarms.map((a) => a.kind)).toContain("refused_entry");
    // Vouched for by Carla, whose key the log holds, a new key enrols.
    expect(await enrol(w, new FakeAuthenticator(), DIRK, { by: carla, coolingOffMs: 0 })).toMatchObject({ ok: true, how: "endorsed" });
  });

  it("a key revoked while its signature for the new one was being checked vouches for nothing (24 Dec 2026)", { timeout: 30_000 }, async () => {
    const w = world();
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    const prepare = w.db.prepare.bind(w.db);
    let revoked = 0;
    // The revocation lands after the signature verified, just before the engine counts it.
    w.db.prepare = ((sql: string) => {
      if (!revoked && sql.startsWith("UPDATE passkeys SET counter")) { revoked++; prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ?").run(carla.credentialId); }
      return prepare(sql);
    }) as typeof w.db.prepare;
    expect(await enrol(w, dirk, DIRK, { by: carla, coolingOffMs: 0 })).toMatchObject({ ok: false, reason: expect.stringMatching(/revoked or used again meanwhile/) as string });
    expect(revoked).toBe(1);
    expect(prepare("SELECT status FROM passkeys WHERE credential_id = ?").get(dirk.credentialId)).toBeUndefined();
  });

  it("first_key after the first entry, a forged or self-made endorsement, an operator word that enrols nothing: each refused, nothing written", { timeout: 30_000 }, async () => {
    const w = world();
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    const otherCose = await outsideKey(dirk);
    const key = { cose: otherCose, rp_id: RP, origin: ORIGIN };
    const now = w.clock.now;
    expect(() => appendKeyEvent(w.db, { event: "enrol", credential_id: dirk.credentialId, key, authorised_by: { kind: "first_key" } }, now)).toThrow(/first_key is valid only as the log's first entry/);
    // Signed by the new key itself, over the right hash.
    const self = sign(w, dirk, endorsementChallenge(dirk.credentialId, dirk.spkiSha256));
    expect(() => appendKeyEvent(w.db, { event: "enrol", credential_id: dirk.credentialId, key, authorised_by: { kind: "approver_key", credential_id: dirk.credentialId, fingerprint: dirk.spkiSha256, assertion: trimmed(self) } }, now)).toThrow(/not in the log|cannot vouch/);
    // Carla's signature over something else (the hash of another key).
    const other = sign(w, carla, endorsementChallenge(carla.credentialId, carla.spkiSha256));
    expect(() => appendKeyEvent(w.db, { event: "enrol", credential_id: dirk.credentialId, key, authorised_by: { kind: "approver_key", credential_id: carla.credentialId, fingerprint: carla.spkiSha256, assertion: trimmed(other) } }, now)).toThrow(/does not verify/);
    expect(() => appendKeyEvent(w.db, { event: "enrol", credential_id: dirk.credentialId, key, authorised_by: { kind: "operator", how: "own" } }, now)).toThrow(/does not enrol a key/);
    expect(entries(w)).toHaveLength(1);
    // Carla's real endorsement enrols it.
    const real = sign(w, carla, endorsementChallenge(dirk.credentialId, dirk.spkiSha256));
    expect(appendKeyEvent(w.db, { event: "enrol", credential_id: dirk.credentialId, key, authorised_by: { kind: "approver_key", credential_id: carla.credentialId, fingerprint: carla.spkiSha256, assertion: trimmed(real) } }, now)).toMatchObject({ seq: 1 });
  });
});

describe("a log that forks, is cut back or is tampered with", () => {
  async function twoKeys() {
    const w = world();
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    await enrol(w, dirk, DIRK, { by: carla, coolingOffMs: 0 });
    const p = await waiting(w);
    expect((await held(w, carla, p)).held).toBe(true);
    expect(approvalSignatureRefusal(w.db, p.id)).toBeNull();
    expect(keyLogLastSeen(w.db)?.size).toBe(2);
    return { w, carla, dirk, p };
  }

  it("rewritten and re-signed with the log key itself (a fork): refused, and the alarm raised; the SDK holding the earlier head refuses it too", { timeout: 30_000 }, async () => {
    const { w, p } = await twoKeys();
    const before = { size: 2, root: keyLogLastSeen(w.db)!.root };
    // Whoever holds the log key rewrites entry 1 (its time) and signs a head over the new history.
    const log = entries(w);
    const changed = { ...log[1]!, at: new Date(w.clock.now.getTime() - HOUR).toISOString() };
    const leaves = [log[0]!, changed].map((e) => leafHashOf(entryBytes(e)));
    w.db.prepare("UPDATE keylog_entries SET entry_json = ? WHERE tenant_id = ? AND seq = 1").run(canonicalJson(changed), w.tenant);
    w.db.prepare("UPDATE keylog_heads SET head_json = ? WHERE tenant_id = ? AND size = 2").run(JSON.stringify(signTreeHead(w.signer, 2, rootOf(leaves), w.clock.now.toISOString())), w.tenant);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/key log does not verify \(its tree head of 2 entries is not consistent with the one of 2 last seen/);
    expect(() => beginExecution(w.db, p.id, () => {}, w.clock.now)).toThrow(/execution_refused_unsigned/);
    expect(w.alarms.map((a) => a.kind)).toEqual(["fork"]);
    // No key event is logged onto a forked log either.
    expect(() => appendKeyEvent(w.db, { event: "revoke", credential_id: log[1]!.credential_id, authorised_by: { kind: "operator", how: "own" } }, w.clock.now)).toThrow(/does not verify/);
    // The SDK (pins and the head it saw) says the same, from the answer alone.
    dropKeyLog(w.db);
    useKeyLog(w.db, { tenantId: w.tenant, logId: w.signer.logId, pinned: w.signer, signer: null, lastSeen: null });
    const r = checkKeyLog(answer(w), { pins: pins(w), mlDsa65, previous: before });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/not consistent with the one of 2 you saw: the log forked/) as string });
  });

  it("cut back to an earlier state (a database restored from before Dirk): refused as a rollback, and alarmed", { timeout: 30_000 }, async () => {
    const { w, p } = await twoKeys();
    w.db.prepare("DELETE FROM keylog_entries WHERE tenant_id = ? AND seq = 1").run(w.tenant);
    w.db.prepare("DELETE FROM keylog_heads WHERE tenant_id = ? AND size = 2").run(w.tenant);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/cut back to 1 entries, below the 2 of the tree head last seen/);
    expect(w.alarms.map((a) => a.kind)).toEqual(["rollback"]);
  });

  it("an entry changed in the database (a tampered leaf): refused; its inclusion proof fails; an entry no signed head covers counts for nothing", { timeout: 30_000 }, async () => {
    const { w, p, carla } = await twoKeys();
    const good = answer(w, { credential: carla.credentialId });
    const log = entries(w);
    const changed = { ...log[0]!, not_before: "2030-01-01T00:00:00.000Z" };
    w.db.prepare("UPDATE keylog_entries SET entry_json = ? WHERE tenant_id = ? AND seq = 0").run(canonicalJson(changed), w.tenant);
    expect(approvalSignatureRefusal(w.db, p.id)).toMatch(/entries no longer hash to the root its signed tree head names/);
    expect(w.alarms.map((a) => a.kind)).toEqual(["tampered"]);
    const inc = (good as unknown as { inclusion: { proof: string[] } }).inclusion;
    expect(checkInclusion(good.head!, log[0] as unknown as SdkEntry, inc.proof, pins(w))).toBe(true);
    expect(checkInclusion(good.head!, changed as unknown as SdkEntry, inc.proof, pins(w))).toBe(false);
    expect(verifyInclusion(0, 2, leafHashOf(entryBytes(changed)), inc.proof, good.head!.root)).toBe(false);
    expect(checkKeyLog({ head: good.head, entries: [changed, log[1]] } as unknown as KeyLogAnswer, { pins: pins(w), mlDsa65 })).toMatchObject({ ok: false, reason: expect.stringMatching(/do not hash to the tree head's root/) as string });

    // Put back, then an entry appended with no head over it (the database writer cannot sign one): refused, alarmed.
    const w2 = (await twoKeys()).w;
    const extra = { ...entries(w2)[1]!, seq: 2, credential_id: "AAAAAAAAAAAAAAAAAAAAAA" };
    w2.db.prepare("INSERT INTO keylog_entries (tenant_id, seq, entry_json) VALUES (?, 2, ?)").run(w2.tenant, canonicalJson(extra));
    expect(keyLogView(w2.db, w2.clock.now)).toMatchObject({ state: "tampered", reason: "it holds 1 entry no signed tree head covers" });
  });
});

describe("one company's log is never another's", () => {
  it("another company's head, entry or inclusion proof is refused; rows of another tenant in the same tables are never read, answered or counted", { timeout: 30_000 }, async () => {
    const a = world({ tenant: "t_alpha" }), b = world({ tenant: "t_bravo" });
    const ca = new FakeAuthenticator(), cb = new FakeAuthenticator();
    await enrol(a, ca, CARLA);
    await enrol(b, cb, CARLA);
    const A = answer(a), B = answer(b, { credential: cb.credentialId });
    expect(a.signer.logId).not.toBe(b.signer.logId);
    // B's head under A's pins: another log's (and another key's).
    expect(headRefusal(B.head, a.signer, a.signer.logId)).toBe("the tree head is another log's");
    expect(checkKeyLog(B, { pins: pins(a), mlDsa65 })).toMatchObject({ ok: false, reason: "the tree head is another log's" });
    // B's entry with B's own valid inclusion proof, presented as A's: refused.
    const inc = (B as unknown as { inclusion: { proof: string[] } }).inclusion;
    expect(checkInclusion(B.head as KeyLogHead, B.entries[0]!, inc.proof, pins(b))).toBe(true);
    expect(checkInclusion(A.head as KeyLogHead, B.entries[0]!, inc.proof, pins(a))).toBe(false);
    expect(checkInclusion(B.head as KeyLogHead, B.entries[0]!, inc.proof, pins(a))).toBe(false);
    // B's rows copied into A's tables (one SQLite shared by both): A's log, guard and view never read them.
    for (const r of b.db.prepare("SELECT seq, entry_json FROM keylog_entries").all() as { seq: number; entry_json: string }[]) a.db.prepare("INSERT INTO keylog_entries (tenant_id, seq, entry_json) VALUES ('t_bravo', ?, ?)").run(r.seq, r.entry_json);
    for (const r of b.db.prepare("SELECT size, head_json FROM keylog_heads").all() as { size: number; head_json: string }[]) a.db.prepare("INSERT INTO keylog_heads (tenant_id, size, head_json) VALUES ('t_bravo', ?, ?)").run(r.size, r.head_json);
    const after = answer(a);
    expect(after.entries.map((e) => [e.log, e.credential_id])).toEqual([[a.signer.logId, ca.credentialId]]);
    expect(after.head).toEqual(A.head);
    expect(keyLogView(a.db, a.clock.now).keys.map((k) => k.credential_id)).toEqual([ca.credentialId]);
    const p = await waiting(a);
    expect((await held(a, ca, p)).held).toBe(true);
    expect(approvalSignatureRefusal(a.db, p.id)).toBeNull();
    expect(a.alarms).toEqual([]);
  });
});

describe("the Python client's verifier (sdk/python/purser_client/keylog.py, standard library only)", () => {
  it("accepts the log as it is; refuses a changed entry, a fork from the head it saw, another company's log, unchecked signatures and another log's inclusion", { timeout: 120_000 }, async () => {
    const w = world();
    const carla = new FakeAuthenticator(), dirk = new FakeAuthenticator();
    await enrol(w, carla, CARLA);
    const seen = { size: 1, root: answer(w).head!.root };
    await enrol(w, dirk, DIRK, { by: carla, coolingOffMs: 0 });
    const good = answer(w, { from: 1, credential: dirk.credentialId });
    const rewritten = [{ ...good.entries[0]!, at: "2026-01-01T00:00:00.000Z" }, good.entries[1]!];
    const forked = { ...good, entries: rewritten, head: { ...good.head!, root: rootOf(rewritten.map((e) => leafHashOf(entryBytes(e as unknown as KeyLogEntry)))) }, consistency: null };
    const changed = { ...good, entries: [good.entries[0], { ...good.entries[1]!, not_before: "2030-01-01T00:00:00.000Z" }] };
    const dir = mkdtempSync(join(tmpdir(), "keylog-py-"));
    const file = join(dir, "cases.json");
    writeFileSync(file, JSON.stringify({ log_id: w.signer.logId, seen, good, changed, forked, inc: (good as unknown as { inclusion: { proof: string[] } }).inclusion.proof }));
    const script = [
      "import sys, json; sys.path.insert(0, 'sdk/python')",
      "from purser_client.keylog import check_key_log, check_inclusion",
      "c = json.load(open(sys.argv[1]))",
      "r = lambda a, **k: check_key_log(a, c['log_id'], allow_unchecked_signatures=True, **k)",
      "print(json.dumps([r(c['good']).get('ok'), r(c['good'], previous=c['seen']).get('ok'), r(c['changed']).get('reason'), r(c['forked'], previous=c['seen']).get('reason'),",
      "  check_key_log(c['good'], '0' * 32, allow_unchecked_signatures=True).get('reason'), check_key_log(c['good'], c['log_id']).get('reason'),",
      "  check_inclusion(c['good']['head'], c['good']['entries'][1], c['inc'], c['log_id']), check_inclusion(c['good']['head'], c['good']['entries'][1], c['inc'], '0' * 32)]))",
    ].join("\n");
    const out = await runText(PYTHON, ["-B", "-c", script, file], { env: bareEnv(), timeout: 60_000 });
    rmSync(dir, { recursive: true, force: true });
    expect(JSON.parse(out.stdout)).toEqual([
      true, true,
      "the entries do not hash to the tree head's root: an entry was changed",
      "the tree head of 2 entries is not consistent with the one of 1 you saw: the log forked",
      "the tree head is another log's",
      "the tree head's signatures were not checked: hand in verify_head",
      true, false,
    ]);
  });
});
