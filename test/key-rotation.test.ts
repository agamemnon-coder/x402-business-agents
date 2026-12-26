// Automatic key rotation with witness co-signature (src/crypto/rotation/, docs/security/key-rotation.md). Breaks if a
// rotation lowers the algorithm (a post-quantum key replaced by a classical-only one, or by a lower ML-DSA set); if a
// new key counts before the witnesses cosigned the log; if an old key keeps signing after its overlap window; if a retry
// or a crash makes a second key for one rotation, or adopts a key made for another; if a rotation the policy gives the
// CFO counts without the CFO's passkey over the rotation's own challenge (an approval's challenge is not one); if a
// company sees another's keys; if a changed log entry still reads as witnessed. Test money only; no network.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { derivedHybridAdapter, derivedHybridKey, kmsDataKeyAdapter } from "../src/crypto/rotation/adapters.js";
import { completeRotation, dueKeys, dueKeysIn, keyInventory, keyRefusal, prepareRotation, registerKey, resumeRotations, rotate, runSchedule, sweep, type ClassAdapter } from "../src/crypto/rotation/engine.js";
import { hybridKeyFromSeed, hybridProof, rotationChallenge, rotationHash, RotationEvent, type HybridKey } from "../src/crypto/rotation/event.js";
import { entriesOf, headRefusal, latestHead, witnessedRefusal } from "../src/crypto/rotation/log.js";
import { algorithmRefusal, POLICIES, type KeyClass } from "../src/crypto/rotation/policy.js";
import { KEY_RULES } from "../src/crypto/steward/policy.js";
import { openDb, type DB } from "../src/db/open.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { applyModelList } from "../src/passkey/pqSecurityKeyLeg.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { memoryKek, rotationContext } from "./support/rotation.js";

const DAY = 86_400_000;
const t0 = new Date("2026-12-04T10:00:00.000Z");
const at = (days: number) => new Date(t0.getTime() + days * DAY);
const RP = "purser.example";
const ORIGIN = `https://${RP}`;

/** A company with a checkpoint key (hybrid ML-DSA-65, derived from a root secret) registered and both witnesses up. */
async function checkpointCompany(o: { witnesses?: ("ed25519" | "ml-dsa-44")[]; tenant?: string; db?: DB } = {}) {
  const db = o.db ?? openDb(":memory:");
  let clock = t0;
  const { ctx, witnesses } = rotationContext(db, o.tenant ?? "t_acme", () => clock, o);
  const root = new Uint8Array(randomBytes(32));
  const first = hybridKeyFromSeed(new Uint8Array(randomBytes(32)), "ed25519+ml-dsa-65");
  const held = new Map<string, HybridKey>([[first.descriptor.key_id, first]]);
  const signing: HybridKey[] = [];
  ctx.adapters.checkpoint = derivedHybridAdapter("checkpoint", root, held, (k) => signing.push(k));
  expect(await registerKey(ctx, { cls: "checkpoint", key: first.descriptor, now: t0 })).toEqual({ ok: true });
  return { db, ctx, witnesses, root, first, held, signing, setClock: (d: Date) => { clock = d; } };
}

describe("the rule: rotation never lowers the algorithm", () => {
  it("ML-DSA-65 may be replaced by ML-DSA-65 or ML-DSA-87, never by classical-only, never by ML-DSA-44", () => {
    expect(algorithmRefusal("approver-pq-leg", "ml-dsa-65", "ml-dsa-65")).toBeNull();
    expect(algorithmRefusal("approver-pq-leg", "ml-dsa-65", "ml-dsa-87")).toBeNull();
    expect(algorithmRefusal("approver-pq-leg", "ml-dsa-65", "es256")).toMatch(/^downgrade: a post-quantum ml-dsa-65 key is replaced only by a post-quantum key of the same level or higher, never by classical-only es256$/);
    expect(algorithmRefusal("approver-pq-leg", "ml-dsa-65", "ml-dsa-44")).toMatch(/^downgrade: ml-dsa-44 \(NIST category 2\) is below ml-dsa-65/);
    expect(algorithmRefusal("approver-pq-leg", "ml-dsa-87", "ml-dsa-65")).toMatch(/^downgrade/);
    expect(algorithmRefusal("checkpoint", "ed25519+ml-dsa-65", "ed25519")).toMatch(/never by classical-only ed25519/);
    expect(algorithmRefusal("checkpoint", "ed25519+ml-dsa-65", "ed25519+ml-dsa-87")).toBeNull();
    expect(algorithmRefusal("byok-data-key", "aes-256-gcm", "ed25519+ml-dsa-87")).toMatch(/symmetric key is not replaced by a signature key/);
    expect(algorithmRefusal("notary", "ed25519+ml-dsa-65", "falcon-512")).toMatch(/not one rotation knows/);
  });

  it("a checkpoint key (Ed25519 + ML-DSA-65) asked to rotate to Ed25519 alone is REFUSED before any key is made, and the old key keeps signing", async () => {
    const c = await checkpointCompany();
    let made = 0;
    const real = c.ctx.adapters.checkpoint!;
    c.ctx.adapters.checkpoint = { ...real, make: async (r) => { made++; return real.make!(r); } };
    const r = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, algorithm: "ed25519", now: at(1) });
    expect(r.status).toBe("REFUSED");
    expect(r.detail).toMatch(/^downgrade: a post-quantum ed25519\+ml-dsa-65 key is replaced only by a post-quantum key of the same level or higher, never by classical-only ed25519$/);
    expect(made).toBe(0);
    expect(entriesOf(c.db, "t_acme").entries).toHaveLength(1); // only the registration: nothing logged
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.first.descriptor.key_id, { now: at(400) })).toBeNull();
    expect((c.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'key.rotation_refused'").get() as { payload_json: string }).payload_json).toMatch(/never by classical-only/);
  });

  it("a key maker that hands back a classical key anyway is refused after the fact, never logged", async () => {
    const c = await checkpointCompany();
    const ed = hybridKeyFromSeed(new Uint8Array(randomBytes(32)), "ed25519+ml-dsa-65");
    c.ctx.adapters.checkpoint = { ...c.ctx.adapters.checkpoint!, find: async () => null, make: async ({ rotationId }) => ({ descriptor: { ...ed.descriptor, algorithm: "ed25519" }, label: rotationId }) };
    const r = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) });
    expect(r).toMatchObject({ status: "REFUSED" });
    expect(r.detail).toMatch(/never by classical-only ed25519/);
    expect(entriesOf(c.db, "t_acme").entries).toHaveLength(1);
  });

  it("ML-DSA-65 -> ML-DSA-87 rotates; ML-DSA-87 -> ML-DSA-65 afterwards is a downgrade", async () => {
    const c = await checkpointCompany();
    const up = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, algorithm: "ed25519+ml-dsa-87", now: at(1) });
    expect(up.status).toBe("ACTIVE");
    const down = await rotate(c.ctx, { cls: "checkpoint", keyId: up.new_key_id!, algorithm: "ed25519+ml-dsa-65", now: at(2) });
    expect(down.status).toBe("REFUSED");
    expect(down.detail).toMatch(/^downgrade: ed25519\+ml-dsa-65 \(NIST category 3\) is below ed25519\+ml-dsa-87/);
  });

  it("the steward's crypto-periods are the rotation policy's", () => {
    expect(KEY_RULES.checkpoint.maxAgeDays).toBe(POLICIES.checkpoint.maxAgeDays);
  });
});

describe("a rotation: introduced by the old key, logged, witnessed, overlapping for a bounded window", () => {
  it("the new key counts only once witnessed; the old one overlaps, then is revoked and refused", async () => {
    const c = await checkpointCompany();
    const r = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(10) });
    expect(r.status).toBe("ACTIVE");
    expect(c.signing.map((k) => k.descriptor.key_id)).toEqual([r.new_key_id]);
    const { entries } = entriesOf(c.db, "t_acme");
    expect(entries.map((e) => e.type)).toEqual(["register", "rotate"]);
    const ev = entries[1]!.type === "rotate" ? entries[1]!.event : null;
    expect(ev).toMatchObject({ key_class: "checkpoint", generation: 1, old: { key_id: c.first.descriptor.key_id }, new: { key_id: r.new_key_id, algorithm: "ed25519+ml-dsa-65" } });
    // Both witnesses cosigned, one post-quantum; the hybrid head verifies with the pinned keys.
    expect(witnessedRefusal(c.db, "t_acme", 1, c.ctx.trust, { quorum: 2, pqWitness: true, now: at(10) })).toBeNull();
    expect(headRefusal(latestHead(c.db, "t_acme")!.head, c.ctx.trust)).toBeNull();
    // The window: the old key verifies for overlapDays, then not.
    const until = at(10 + POLICIES.checkpoint.overlapDays);
    expect(keyRefusal(c.db, "t_acme", "checkpoint", r.new_key_id!, { now: at(11) })).toBeNull();
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.first.descriptor.key_id, { now: at(11) })).toBeNull();
    expect(sweep(c.ctx, at(11))).toEqual([]);
    expect(sweep(c.ctx, until)).toEqual([c.first.descriptor.key_id]);
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.first.descriptor.key_id, { now: at(41) })).toMatch(/is revoked: its overlap window ended/);
    // A record it signed in its time still verifies as archive; one dated after its window does not.
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.first.descriptor.key_id, { now: at(400), signedAt: at(5).toISOString() })).toBeNull();
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.first.descriptor.key_id, { now: at(400), signedAt: at(41).toISOString() })).toMatch(/rotated out/);
    expect((c.db.prepare("SELECT event FROM audit_log WHERE event LIKE 'key.%' ORDER BY seq").all() as { event: string }[]).map((x) => x.event))
      .toEqual(["key.registered", "key.rotation_prepared", "key.rotation_logged", "key.rotation_active", "key.revoked"]);
  });

  it("no witness reachable: logged, the new key PENDING (counts for nothing), the old one still the key; witnessed later on resume", async () => {
    const c = await checkpointCompany();
    for (const w of c.witnesses) w.up = false;
    const r = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) });
    expect(r.status).toBe("LOGGED");
    expect(r.detail).toMatch(/not yet witnessed/);
    expect(keyRefusal(c.db, "t_acme", "checkpoint", r.new_key_id!, { now: at(1) })).toMatch(/not yet witnessed: it signs nothing yet/);
    expect(keyRefusal(c.db, "t_acme", "checkpoint", c.first.descriptor.key_id, { now: at(100) })).toBeNull();
    for (const w of c.witnesses) w.up = true;
    const [again] = await resumeRotations(c.ctx, at(2));
    expect(again).toMatchObject({ rotation_id: r.rotation_id, status: "ACTIVE" });
  });

  it("the policy asks for a post-quantum witness: an Ed25519 cosignature alone does not activate the key", async () => {
    const c = await checkpointCompany({ witnesses: ["ed25519"] });
    const r = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) });
    expect(r.status).toBe("LOGGED");
    expect(r.detail).toMatch(/no post-quantum \(ML-DSA-44\) witness cosigned it/);
  });

  it("a witness that holds a size this log never had (a fork) is said so, and does not count", async () => {
    const c = await checkpointCompany({ witnesses: ["ml-dsa-44"] });
    c.witnesses[0]!.state[c.ctx.log.origin] = { size: 9, root: "00".repeat(32) };
    const r = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) });
    expect(r.status).toBe("LOGGED");
    expect(r.detail).toMatch(/holds size 9, which this log never had/);
  });

  it("an entry changed in the database is no longer witnessed (the stored rows no longer hash to the cosigned root)", async () => {
    const c = await checkpointCompany();
    const r = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) });
    expect(r.status).toBe("ACTIVE");
    const row = c.db.prepare("SELECT entry_json FROM key_rotation_log WHERE tenant_id = 't_acme' AND seq = 1").get() as { entry_json: string };
    c.db.prepare("UPDATE key_rotation_log SET entry_json = ? WHERE tenant_id = 't_acme' AND seq = 1").run(row.entry_json.replace(/"reason":"on_demand"/, '"reason":"schedule"'));
    expect(() => witnessedRefusal(c.db, "t_acme", 1, c.ctx.trust, { quorum: 1, pqWitness: true, now: at(1) })).toThrow(/was changed at 1/);
  });

  it("a forged old-key proof is refused: the rotation stays PREPARED, nothing logged", async () => {
    const c = await checkpointCompany();
    const p = await prepareRotation(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) });
    const other = hybridKeyFromSeed(new Uint8Array(randomBytes(32)), "ed25519+ml-dsa-65");
    const r = await completeRotation(c.ctx, { rotationId: p.rotation_id, proofs: { old: hybridProof(other, p.rotation_hash!) }, now: at(1) });
    expect(r.status).toBe("PREPARED");
    expect(r.detail).toMatch(/the old key's proof: its Ed25519 signature does not verify/);
    // An Ed25519 half that verifies with an ML-DSA half from another key is refused too (both must verify).
    const real = hybridProof(c.first, p.rotation_hash!);
    const mixed = { ...real, pq_sig: (hybridProof(other, p.rotation_hash!) as { pq_sig: string }).pq_sig };
    expect((await completeRotation(c.ctx, { rotationId: p.rotation_id, proofs: { old: mixed }, now: at(1) })).detail).toMatch(/ML-DSA-65 signature does not verify/);
    expect(entriesOf(c.db, "t_acme").entries).toHaveLength(1);
  });
});

describe("idempotent and crash-safe (SUBMITTING before the key is asked for)", () => {
  it("rotating the same key twice is one rotation, one new key, one log entry", async () => {
    const c = await checkpointCompany();
    const a = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) });
    const b = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) });
    expect(b).toEqual(a);
    expect(entriesOf(c.db, "t_acme").entries).toHaveLength(2);
    expect(keyInventory(c.db, "t_acme")).toHaveLength(2);
  });

  it("a crash after the KMS made the key and before PREPARED: the resume adopts exactly that key (found by its label), never a second one", async () => {
    const c = await checkpointCompany();
    // A KMS-like maker: each key is random and labelled with the rotation id it was made for.
    const store = new Map<string, HybridKey>();
    let crash = true, makes = 0;
    c.ctx.adapters.checkpoint = {
      ...c.ctx.adapters.checkpoint!,
      async make({ rotationId }) {
        makes++;
        const k = hybridKeyFromSeed(new Uint8Array(randomBytes(32)), "ed25519+ml-dsa-65");
        store.set(rotationId, k);
        c.held.set(k.descriptor.key_id, k);
        if (crash) throw new Error("killed after the key was made");
        return { descriptor: k.descriptor, label: rotationId };
      },
      async find({ rotationId }) { const k = store.get(rotationId); return k ? { descriptor: k.descriptor, label: rotationId } : null; },
    };
    await expect(rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) })).rejects.toThrow(/killed/);
    const row = c.db.prepare("SELECT rotation_id, status FROM rotations WHERE tenant_id = 't_acme'").get() as { rotation_id: string; status: string };
    expect(row.status).toBe("SUBMITTING");
    crash = false;
    const [r] = await resumeRotations(c.ctx, at(1));
    expect(r).toMatchObject({ rotation_id: row.rotation_id, status: "ACTIVE" });
    expect(r!.new_key_id).toBe(store.get(row.rotation_id)!.descriptor.key_id);
    expect(makes).toBe(1);
    expect(entriesOf(c.db, "t_acme").entries).toHaveLength(2);
  });

  it("a derived key is recomputed on resume: the key a retry finds is the key the first attempt made", async () => {
    const c = await checkpointCompany();
    const real = c.ctx.adapters.checkpoint!;
    let crash = true;
    c.ctx.adapters.checkpoint = { ...real, find: async (r) => (crash ? null : real.find!(r)), make: async (r) => { const k = await real.make!(r); if (crash) throw new Error("killed"); return k; } };
    await expect(rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) })).rejects.toThrow(/killed/);
    crash = false;
    const id = (c.db.prepare("SELECT rotation_id FROM rotations").get() as { rotation_id: string }).rotation_id;
    const [r] = await resumeRotations(c.ctx, at(1));
    expect(r!.new_key_id).toBe(derivedHybridKey(c.root, "checkpoint", id, "ed25519+ml-dsa-65").descriptor.key_id);
  });

  it("a key found for this rotation that was made for another one is not adopted", async () => {
    const c = await checkpointCompany();
    const real = c.ctx.adapters.checkpoint!;
    c.ctx.adapters.checkpoint = { ...real, find: async (r) => ({ ...(await real.find!(r))!, label: "f".repeat(64) }) };
    const r = await rotate(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) });
    expect(r).toMatchObject({ status: "REFUSED", detail: "the key found for this rotation was made for another one: not adopted" });
  });

  it("the schedule rotates a key before its crypto-period ends, and only then", async () => {
    const c = await checkpointCompany();
    expect(dueKeys(c.ctx, at(300))).toEqual([]);
    // npm run keys:due reads the same, with no signer: due inside the lead time, not before.
    expect(dueKeysIn(c.db, "t_acme", at(300))).toEqual([]);
    expect(dueKeysIn(c.db, "t_acme", at(340))).toEqual(dueKeys(c.ctx, at(340)));
    expect(dueKeysIn(c.db, "t_acme", at(340))).toHaveLength(1);
    expect(dueKeysIn(c.db, "t_other", at(340))).toEqual([]);
    const s = await runSchedule(c.ctx, at(340));
    expect(s.rotated).toHaveLength(1);
    expect(s.rotated[0]!.status).toBe("ACTIVE");
    const e = RotationEvent.parse(JSON.parse((c.db.prepare("SELECT event_json FROM rotations WHERE tenant_id = 't_acme'").get() as { event_json: string }).event_json));
    expect(e.reason).toBe("schedule");
    expect(dueKeys(c.ctx, at(341))).toEqual([]);
    expect((await runSchedule(c.ctx, at(340 + 31))).revoked).toEqual([c.first.descriptor.key_id]);
  });
});

describe("one company never sees another's keys", () => {
  it("a key of one company is not a key of another, and the logs are apart", async () => {
    const db = openDb(":memory:");
    const a = await checkpointCompany({ db, tenant: "t_a" });
    const b = await checkpointCompany({ db, tenant: "t_b" });
    expect(keyRefusal(db, "t_b", "checkpoint", a.first.descriptor.key_id, { now: at(1) })).toMatch(/not a key of this company/);
    expect(keyInventory(db, "t_a").map((k) => k.key_id)).toEqual([a.first.descriptor.key_id]);
    expect(entriesOf(db, "t_b").entries).toHaveLength(1);
    await expect(prepareRotation(b.ctx, { cls: "checkpoint", keyId: a.first.descriptor.key_id, now: at(1) })).rejects.toThrow(/no checkpoint key/);
  });
});

// --- Notary keys: the CFO signs the rotation ---------------------------------------------------------------------------

let tickets = 0;
const item = (body: unknown): InboxItem => ({ ticket: `kr-${++tickets}`, kind: "registration", proposal_id: null, body: JSON.stringify(body), received_at: t0.toISOString() });

async function withCfo(db: DB): Promise<FakeAuthenticator> {
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { origin: ORIGIN, rpId: RP }, t0);
  await processRegistration(db, item({ code, credential: hw.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  return hw;
}

describe("a notary key: the CFO's passkey over the rotation's own challenge", () => {
  async function notaryCompany() {
    const db = openDb(":memory:");
    const hw = await withCfo(db);
    const { ctx } = rotationContext(db, "t_acme", () => t0);
    const first = hybridKeyFromSeed(new Uint8Array(randomBytes(32)), "ed25519+ml-dsa-65");
    ctx.adapters.notary = derivedHybridAdapter("notary", new Uint8Array(randomBytes(32)), new Map([[first.descriptor.key_id, first]]));
    await registerKey(ctx, { cls: "notary", key: first.descriptor, now: t0 });
    return { db, ctx, hw, first };
  }

  it("without the CFO it waits; with the CFO's Face ID over SHA-256(\"purser/key-rotation/v1\" || hash) it rotates", async () => {
    const n = await notaryCompany();
    const p = await rotate(n.ctx, { cls: "notary", keyId: n.first.descriptor.key_id, now: at(1) });
    expect(p.status).toBe("PREPARED");
    expect(p.detail).toMatch(/needs the CFO's passkey/);
    const assertion = n.hw.sign({ challenge: rotationChallenge(p.rotation_hash!), origin: ORIGIN, rpId: RP, counter: 1 });
    const r = await completeRotation(n.ctx, { rotationId: p.rotation_id, cfo: { credential_id: n.hw.credentialId, assertion }, now: at(1) });
    expect(r.status).toBe("ACTIVE");
    const e = entriesOf(n.db, "t_acme").entries[1]!;
    expect(e.type === "rotate" && e.proofs.cfo?.credential_id).toBe(n.hw.credentialId);
  });

  it("the CFO's signature over the approval challenge of the same hash is not a rotation's (domain separation)", async () => {
    const n = await notaryCompany();
    const p = await rotate(n.ctx, { cls: "notary", keyId: n.first.descriptor.key_id, now: at(1) });
    const approval = n.hw.sign({ challenge: challengeFor(p.rotation_hash!), origin: ORIGIN, rpId: RP, counter: 1 });
    const r = await completeRotation(n.ctx, { rotationId: p.rotation_id, cfo: { credential_id: n.hw.credentialId, assertion: approval }, now: at(1) });
    expect(r.status).toBe("PREPARED");
    expect(r.detail).toMatch(/CFO's passkey signature over the rotation does not verify/);
  });

  it("a passkey that is not this company's active approval key does not count as the CFO", async () => {
    const n = await notaryCompany();
    const p = await rotate(n.ctx, { cls: "notary", keyId: n.first.descriptor.key_id, now: at(1) });
    const stranger = new FakeAuthenticator();
    const r = await completeRotation(n.ctx, { rotationId: p.rotation_id, cfo: { credential_id: stranger.credentialId, assertion: stranger.sign({ challenge: rotationChallenge(p.rotation_hash!), origin: ORIGIN, rpId: RP }) }, now: at(1) });
    expect(r.detail).toMatch(/not an active approval passkey of this company/);
  });

  it("nor does the CFO's key once its kind is reported unsafe (src/passkey/modelStatus.ts): the rotation goes on waiting", async () => {
    const n = await notaryCompany(), MODEL = "6a5f1c3e-1111-4222-8333-444455556666";
    const p = await rotate(n.ctx, { cls: "notary", keyId: n.first.descriptor.key_id, now: at(1) });
    n.db.prepare("UPDATE passkeys SET aaguid = ?").run(MODEL);
    applyModelList(n.db, { no: 1, nextUpdate: "2027-02-01", models: [{ aaguid: MODEL, status: "REVOKED", description: null }] }, at(1));
    const r = await completeRotation(n.ctx, { rotationId: p.rotation_id, cfo: { credential_id: n.hw.credentialId, assertion: n.hw.sign({ challenge: rotationChallenge(p.rotation_hash!), origin: ORIGIN, rpId: RP, counter: 1 }) }, now: at(1) });
    expect(r.status).not.toBe("ACTIVE");
    expect(r.detail).toMatch(/kind of key as unsafe/);
  });
});

// --- BYOK data keys: the company's KMS proves both keys ----------------------------------------------------------------

describe("a company's data key under its own KMS (BYOK)", () => {
  async function byokCompany() {
    const db = openDb(":memory:");
    const { ctx } = rotationContext(db, "t_acme", () => t0);
    const kek = memoryKek();
    const adapter = kmsDataKeyAdapter(kek, "kref0001", { tenantId: "t_acme", purpose: "key-rotation" });
    ctx.adapters["byok-data-key"] = adapter;
    const first = await adapter.make!({ rotationId: "0".repeat(64), generation: 0, algorithm: "aes-256-gcm" });
    expect(await registerKey(ctx, { cls: "byok-data-key", key: first.descriptor, now: t0 })).toEqual({ ok: true });
    return { db, ctx, kek, first, adapter };
  }

  it("rotates every 90 days with no person: the old data key's MAC introduces the new one", async () => {
    const b = await byokCompany();
    expect(dueKeys(b.ctx, at(70))).toEqual([]);
    const s = await runSchedule(b.ctx, at(80));
    expect(s.rotated.map((r) => r.status)).toEqual(["ACTIVE"]);
    const e = entriesOf(b.db, "t_acme").entries[1]!;
    expect(e.type === "rotate" && e.proofs.old.kind).toBe("kms-mac");
  });

  it("a company that disabled its KMS key: no rotation can be proved (the MAC needs the KMS), nothing logged", async () => {
    const b = await byokCompany();
    const p = await prepareRotation(b.ctx, { cls: "byok-data-key", keyId: b.first.descriptor.key_id, now: at(1) });
    b.kek.revoked = true;
    await expect(completeRotation(b.ctx, { rotationId: p.rotation_id, now: at(1) })).rejects.toThrow(/disabled/);
    expect(entriesOf(b.db, "t_acme").entries).toHaveLength(1);
  });

  it("a MAC made with another data key is refused", async () => {
    const b = await byokCompany();
    const p = await prepareRotation(b.ctx, { cls: "byok-data-key", keyId: b.first.descriptor.key_id, now: at(1) });
    const r = await completeRotation(b.ctx, { rotationId: p.rotation_id, proofs: { old: { kind: "kms-mac", mac: "ab".repeat(32) } }, now: at(1) });
    expect(r.detail).toMatch(/the old key's proof: its MAC does not verify/);
  });
});

describe("the event's hash covers everything it says", () => {
  it("changing the overlap window changes the hash every proof is over", async () => {
    const c = await checkpointCompany();
    const p = await prepareRotation(c.ctx, { cls: "checkpoint", keyId: c.first.descriptor.key_id, now: at(1) });
    const e = RotationEvent.parse(JSON.parse((c.db.prepare("SELECT event_json FROM rotations").get() as { event_json: string }).event_json));
    expect(rotationHash(e)).toBe(p.rotation_hash);
    expect(rotationHash({ ...e, overlap_until: at(9999).toISOString() })).not.toBe(p.rotation_hash);
    // Audit rows name hashes and ids only.
    audit(c.db, "system", "probe", null, {}, at(1));
    const payloads = (c.db.prepare("SELECT payload_json FROM audit_log WHERE event LIKE 'key.%'").all() as { payload_json: string }[]).map((r) => r.payload_json).join("\n");
    expect(payloads).not.toMatch(/public_key|pq_sig|"sig"/);
  });

  it("every class has a policy, an overlap shorter than its period, and at least one witness", () => {
    for (const cls of Object.keys(POLICIES) as KeyClass[]) {
      const p = POLICIES[cls];
      expect(p.overlapDays).toBeLessThan(p.maxAgeDays);
      expect(p.witnessQuorum).toBeGreaterThanOrEqual(1);
      expect(p.algorithms.length).toBeGreaterThan(0);
    }
    const leg: ClassAdapter = {};
    expect(leg.make).toBeUndefined();
  });
});
