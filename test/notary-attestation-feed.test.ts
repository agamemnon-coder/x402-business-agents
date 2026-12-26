// The attestation feed (src/notary/deviceFeed.ts, the engine's notaryDevice, notaryAttestNonce and notaryAttest; the
// routes under /v1/engine/notary/devices): a Purser OS laptop's N2 notary key is pinned in the engine with its device
// policy, the engine hands out a one-time nonce, checks the laptop's TPM quote over it itself, and records the verdict
// the payment guard reads (src/notary/guard.ts countedQuorum), so the guard's attestation rule fires in production.
// Breaks if a registered laptop key counts before a passing attestation, after a failing or stale one, or after a
// lost report; if a nonce is taken twice, after it expired, or for another device; if a device's pinned policy can be
// replaced, or a key moved to another device; or if anyone but a signed-in owner with a fresh passkey pins one.
// The quote is the one recorded from swtpm (test/fixtures/tpm2/), so its nonce is put on record as the engine's.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { policyPcrDigest, parsePublic } from "../src/attest/tpm2.js";
import type { DevicePolicy } from "../src/attest/deviceAttestation.js";
import { openDb } from "../src/db/open.js";
import { useDocStore } from "../src/ap/docStore.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { countedQuorum, recordNotaryRevocations, type NotarySetting } from "../src/notary/guard.js";
import { cosign } from "../notary/src/cosign.js";
import { loadOrCreateKeys, type NotaryKeys } from "../notary/src/keys.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pinOf } from "./support/notaryWorld.js";
import { addPasskey, addPerson, aDayOn, signIn, stepUpHeaders, testCloud } from "./support/cloud.js";
import { softEk, softTpm } from "./support/softTpm.js";
import { REENROL_ALONE_MS, REENROL_TTL_MS, withdrawMeasurement } from "../src/notary/deviceFeed.js";
import { linkAttestation } from "../src/attest/linkAttestation.js";
import { linkIdentityFromSeed, pinOf as linkPinOf } from "../src/notary/link.js";
import { cloudTakenBack, listRefusal, nextTrustList, sendTrustList } from "../src/notary/trustList.js";
import { TRUST_LIST_FILE, trustListFrom, trustListHolder } from "../notary/src/trustList.js";
import { paymentChecks } from "../notary/src/notarize.js";
import { handler } from "../notary/src/http.js";
import { NotaryStore } from "../notary/src/store.js";

const fx = (f: string) => readFileSync(new URL(`fixtures/tpm2/${f}`, import.meta.url));
const NONCE = Buffer.from(fx("nonce.hex").toString().trim(), "hex").toString("base64url");
const ZERO = Buffer.alloc(32).toString("hex");
const NOW = new Date("2026-12-04T12:00:00Z");
const DEVICE = "purser-n2-thinkpad";
const EK_NAME = parsePublic(fx("ek.tss")).name.toString("hex");
/** The company's current owners, as the Cloud route hands them to the engine at a confirmation. */
const OWNERS = ["u-ann"];
const policy = (over: Partial<DevicePolicy> = {}): DevicePolicy => ({
  schema: "purser.device-attestation-policy/v1", device: DEVICE, ak_name: parsePublic(fx("ak.pub")).name.toString("hex"), ek_name: EK_NAME,
  pcrs: { 0: [ZERO], 2: [ZERO], 7: [ZERO] }, pcr11_policies: [policyPcrDigest([11], new Map([[11, Buffer.alloc(32)]])).toString("hex")], max_age_seconds: 900, ...over,
});
const evidence = () => ({
  ak_public: fx("ak.pub").toString("base64"), attest: fx("attest.bin").toString("base64"), signature: fx("sig.bin").toString("base64"),
  pcrs: Object.fromEntries([0, 2, 7, 11].map((p, i) => [String(p), fx("pcrs.bin").subarray(i * 32, (i + 1) * 32).toString("hex")])),
});
/** The laptop that is lost and comes back: one chip (its EK), and the new attestation key (AK) it made after its TPM was cleared. */
const CHIP = softEk(), NEW_AK = softTpm();
const backAs = (device: string, ak = NEW_AK, ek = CHIP) => ({ key_id: "cd".repeat(8), policy: policy({ device, ak_name: ak.akName, ek_name: ek.ekName }), ek_public: ek.ekPublic.toString("base64"), ak_public: ak.akPublic.toString("base64") });
const answerOf = (credential: string, ak = NEW_AK, ek = CHIP) => ek.activate(Buffer.from(credential, "base64"), ak.akName);
/** The hosted engine runs on the real clock (cloud/src/engine/node.ts): here that clock is the test cloud's. */
const oneClock = (now: Date) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now); };
afterEach(() => { vi.useRealTimers(); });
const tmp = () => mkdtempSync(join(tmpdir(), "purser-feed-"));

/** A company's engine on an in-memory ledger, its clock in the test's hands; N1 and N2's keys and their co-signatures. */
function engine() {
  const db = openDb(":memory:");
  const kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (path) => kept.get(path)! });
  const bank = standInBank({ load: () => null, save: () => {} });
  const clock = { now: NOW };
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Cloud Co", lang: "en" }, vault: null, feed: null, now: () => clock.now, notaryLinkEnv: {} });
  const n1 = loadOrCreateKeys(tmp()).keys, n2 = loadOrCreateKeys(tmp()).keys;
  const pin = (name: string, k: NotaryKeys) => ({ name, ...pinOf(k), online: "yes" as const });
  const s = { company: "northwind", policySha256: "cd".repeat(32), doc: { policy: { currency: "EUR" }, quorum: { notaries: [pin("N1", n1), pin("N2", n2)], tiers: [] } } } as unknown as NotarySetting;
  const tier = { above: "0.00", k: "2" as const, from: ["N1", "N2"] };
  const expected = { terms_sha256: "ef".repeat(32), request_id: "req-1", expires_at: "2026-12-05T00:00:00Z" };
  const stored = [n1, n2].map((k) => JSON.stringify(cosign(k, expected.terms_sha256, s.policySha256, expected.request_id, "2026-12-04T11:30:00Z")));
  const counted = (at = clock.now) => countedQuorum(db, s, stored, tier, expected, at);
  /** The recorded quote's nonce, on record as if this engine had issued it for the device (its own nonces are random). */
  const issueFixtureNonce = () => db.prepare("INSERT INTO notary_attest_nonces (nonce, device, expires_at) VALUES (?, ?, ?)").run(NONCE, DEVICE, new Date(clock.now.getTime() + 300_000).toISOString());
  return { db, host, clock, n2key: pinOf(n2).key_id, counted, issueFixtureNonce };
}

describe("the attestation feed: the engine's own record the payment guard reads", () => {
  it("a registered laptop key counts only after the engine checked a passing quote over its own nonce, until the max age", async () => {
    const e = engine();
    expect([...e.counted().names].sort()).toEqual(["N1", "N2"]); // not registered: as before
    expect(await e.host.notaryDevice({ key_id: e.n2key, policy: policy() })).toMatchObject({ ok: true, device: DEVICE, key_id: e.n2key });
    expect(e.counted()).toMatchObject({ names: new Set(["N1"]), problem: expect.stringContaining("has not attested") });
    // The engine's own nonce, with a quote made over another: refused, and the failure recorded.
    const n = await e.host.notaryAttestNonce(DEVICE);
    if (!n.ok) throw new Error(n.reason);
    expect(await e.host.notaryAttest({ device: DEVICE, nonce: n.nonce, evidence: evidence() })).toMatchObject({ ok: false });
    expect(e.counted().problem).toMatch(/attestation failed/);
    // The quote over the nonce on record: passes, and N2 counts.
    e.issueFixtureNonce();
    expect(await e.host.notaryAttest({ device: DEVICE, nonce: NONCE, evidence: evidence() })).toMatchObject({ ok: true, device: DEVICE, max_age_seconds: 900 });
    expect([...e.counted().names].sort()).toEqual(["N1", "N2"]);
    // Past the policy's max age it stops counting until the laptop attests again.
    expect(e.counted(new Date(NOW.getTime() + 901_000)).problem).toMatch(/s old, over 900/);
    // A lost report: never again, attested or not.
    recordNotaryRevocations(e.db, [{ key_id: e.n2key, kind: "notary", device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "c".repeat(64) }]);
    expect(e.counted()).toMatchObject({ names: new Set(["N1"]), problem: expect.stringContaining("was revoked") });
    expect(e.db.prepare("SELECT event FROM audit_log WHERE event LIKE 'notary.device%' ORDER BY seq").all()).toEqual([{ event: "notary.device_registered" }, { event: "notary.device_attestation_failed" }, { event: "notary.device_attested" }]);
  });

  it("a nonce is used once, never after it expired, never for another device; a failing quote replaces a passing verdict", async () => {
    const e = engine();
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy() });
    expect(await e.host.notaryAttestNonce("purser-n9-unknown")).toMatchObject({ ok: false, reason: expect.stringMatching(/no attestation policy/) });
    e.issueFixtureNonce();
    expect(await e.host.notaryAttest({ device: DEVICE, nonce: NONCE, evidence: evidence() })).toMatchObject({ ok: true });
    expect(await e.host.notaryAttest({ device: DEVICE, nonce: NONCE, evidence: evidence() })).toMatchObject({ ok: false, reason: expect.stringMatching(/no open nonce/) });
    // Expired.
    e.db.prepare("DELETE FROM notary_attest_nonces").run();
    e.issueFixtureNonce();
    e.clock.now = new Date(NOW.getTime() + 301_000);
    expect(await e.host.notaryAttest({ device: DEVICE, nonce: NONCE, evidence: evidence() })).toMatchObject({ ok: false, reason: expect.stringMatching(/no open nonce/) });
    // Another device's nonce (a second registered laptop).
    e.clock.now = NOW;
    await e.host.notaryDevice({ key_id: "ab".repeat(8), policy: policy({ device: "purser-n4-thinkpad", ek_name: `000b${"4".repeat(64)}` }) });
    const other = await e.host.notaryAttestNonce("purser-n4-thinkpad");
    if (!other.ok) throw new Error(other.reason);
    expect(await e.host.notaryAttest({ device: DEVICE, nonce: other.nonce, evidence: evidence() })).toMatchObject({ ok: false, reason: expect.stringMatching(/no open nonce/) });
    // At most eight open at once.
    for (let i = 0; i < 7; i++) expect(await e.host.notaryAttestNonce("purser-n4-thinkpad")).toMatchObject({ ok: true });
    expect(await e.host.notaryAttestNonce("purser-n4-thinkpad")).toMatchObject({ ok: false, reason: expect.stringMatching(/nonces open/) });
    // Evidence that is not a laptop's: refused, and it takes trust away (the latest verdict is the failure).
    const n = await e.host.notaryAttestNonce(DEVICE);
    if (!n.ok) throw new Error(n.reason);
    expect(await e.host.notaryAttest({ device: DEVICE, nonce: n.nonce, evidence: { not: "a quote" } })).toMatchObject({ ok: false, reason: expect.stringMatching(/not what a Purser OS laptop sends/) });
    expect(e.counted().problem).toMatch(/attestation failed/);
  });

  it("refuses: a lost report that names only vault keys (notary_key_ids: []) still stops the laptop's N2 key, and its nonces and quotes", async () => {
    const e = engine();
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy() });
    e.issueFixtureNonce();
    expect(await e.host.notaryAttest({ device: DEVICE, nonce: NONCE, evidence: evidence() })).toMatchObject({ ok: true });
    expect([...e.counted().names].sort()).toEqual(["N1", "N2"]);
    const open = await e.host.notaryAttestNonce(DEVICE); // a nonce handed out before the report
    if (!open.ok) throw new Error(open.reason);
    // The report as the cloud passes it on: only the laptop's vault keys, no notary key named.
    const report = "d".repeat(64);
    expect(await e.host.notaryRevoke([{ key_id: "0123456789abcdef", kind: "vault", device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: report }], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: report })).toEqual({ recorded: 0 });
    expect(e.counted()).toMatchObject({ names: new Set(["N1"]), problem: expect.stringContaining(`is on ${DEVICE}, which was reported lost`) });
    // No new nonce, and no quote is taken, not even over a nonce issued before the report or one on record.
    expect(await e.host.notaryAttestNonce(DEVICE)).toMatchObject({ ok: false, reason: expect.stringMatching(/was reported lost/) });
    expect(await e.host.notaryAttest({ device: DEVICE, nonce: open.nonce, evidence: evidence() })).toMatchObject({ ok: false, reason: expect.stringMatching(/was reported lost/) });
    e.db.prepare("DELETE FROM notary_attest_nonces").run();
    e.issueFixtureNonce();
    expect(await e.host.notaryAttest({ device: DEVICE, nonce: NONCE, evidence: evidence() })).toMatchObject({ ok: false, reason: expect.stringMatching(/was reported lost/) });
    expect(e.db.prepare("SELECT used_at FROM notary_attest_nonces WHERE nonce = ?").get(NONCE)).toEqual({ used_at: null }); // refused before anything
    expect([...e.counted(new Date(NOW.getTime() + 60_000)).names]).toEqual(["N1"]);
    // A report that names no key at all: the device is revoked from `lost` alone.
    const f = engine();
    await f.host.notaryDevice({ key_id: f.n2key, policy: policy() });
    f.issueFixtureNonce();
    await f.host.notaryAttest({ device: DEVICE, nonce: NONCE, evidence: evidence() });
    await f.host.notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: report });
    expect([...f.counted().names]).toEqual(["N1"]);
    expect(await f.host.notaryAttestNonce(DEVICE)).toMatchObject({ ok: false, reason: expect.stringMatching(/was reported lost/) });
    // Another laptop (its own TPM, so its own EK and AK) is untouched.
    expect(await f.host.notaryDevice({ key_id: "ab".repeat(8), policy: policy({ device: "purser-n4-thinkpad", ak_name: `000b${"4".repeat(64)}`, ek_name: `000b${"6".repeat(64)}` }) })).toMatchObject({ ok: true });
    expect(await f.host.notaryAttestNonce("purser-n4-thinkpad")).toMatchObject({ ok: true });
  });

  it("refuses (P07-020): one owner re-enrolling a lost laptop, under its name, with its old AK, or with its TPM (EK) and a new AK", async () => {
    const e = engine();
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy() });
    await e.host.notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
    // Its own name, with the same or a new notary key: refused (before, the same policy again was accepted).
    expect(await e.host.notaryDevice({ key_id: e.n2key, policy: policy() })).toMatchObject({ ok: false, reason: expect.stringMatching(/was reported lost.*not enrolled again under its name/) });
    expect(await e.host.notaryDevice({ key_id: "cd".repeat(8), policy: policy() })).toMatchObject({ ok: false, reason: expect.stringMatching(/was reported lost/) });
    // A new name, the same AK: refused, nothing pinned.
    expect(await e.host.notaryDevice({ key_id: "cd".repeat(8), policy: policy({ device: "purser-n6-thinkpad" }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/TPM attestation key is purser-n2-thinkpad's, which was reported lost/) });
    // A new name, a new AK on the same TPM (its EK): before, one owner pinned it; now it takes two people.
    expect(await e.host.notaryDevice({ key_id: "cd".repeat(8), policy: policy({ device: "purser-n6-thinkpad", ak_name: `000b${"5".repeat(64)}` }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/this TPM \(its EK\) is purser-n2-thinkpad's.*two people/) });
    // A policy that names no EK is not pinned (it could hide the TPM it is on).
    const { ek_name: _ek, ...noEk } = policy({ device: "purser-n7-thinkpad", ak_name: `000b${"7".repeat(64)}` });
    expect(await e.host.notaryDevice({ key_id: "ef".repeat(8), policy: noEk })).toMatchObject({ ok: false, reason: expect.stringMatching(/pins no EK/) });
    expect(e.db.prepare("SELECT device FROM notary_device_policies ORDER BY device").all()).toEqual([{ device: DEVICE }]);
    expect(await e.host.notaryAttestNonce("purser-n6-thinkpad")).toMatchObject({ ok: false });
    // Another laptop (another TPM: its own EK and AK) under a new name: enrolled as a new device by one owner.
    expect(await e.host.notaryDevice({ key_id: "cd".repeat(8), policy: policy({ device: "purser-n6-thinkpad", ak_name: `000b${"5".repeat(64)}`, ek_name: `000b${"8".repeat(64)}` }) })).toMatchObject({ ok: true });
  });

  it("re-enrols a lost laptop's TPM (a new AK, a new name) only when a second, different person confirms (P07-020)", async () => {
    const e = engine();
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy({ ek_name: CHIP.ekName }) });
    await e.host.notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
    const back = backAs("purser-n6-thinkpad"), oldAk = { ak_public: fx("ak.pub").toString("base64") };
    const ann = { person: "u-ann", name: "Ann" }, bob = { person: "u-bob", name: "Bob" };
    // What two people cannot lift: the lost laptop's name, its old AK; and a TPM that is no lost laptop's is pinned the usual way.
    expect(await e.host.notaryReenrolRequest({ ...back, policy: policy({ ek_name: CHIP.ekName }), ...oldAk, by: ann })).toMatchObject({ ok: false, reason: expect.stringMatching(/not enrolled again under its name/) });
    expect(await e.host.notaryReenrolRequest({ ...back, policy: policy({ device: "purser-n6-thinkpad", ek_name: CHIP.ekName }), ...oldAk, by: ann })).toMatchObject({ ok: false, reason: expect.stringMatching(/TPM attestation key is purser-n2-thinkpad's/) });
    expect(await e.host.notaryReenrolRequest({ ...backAs("purser-n6-thinkpad", NEW_AK, softEk()), by: ann })).toMatchObject({ ok: false, reason: expect.stringMatching(/no lost laptop's/) });
    const asked = await e.host.notaryReenrolRequest({ ...back, by: ann });
    if (!asked.ok) throw new Error(asked.reason);
    expect(asked).toMatchObject({ device: "purser-n6-thinkpad", lost_device: DEVICE });
    // Asked is not pinned.
    expect(await e.host.notaryAttestNonce("purser-n6-thinkpad")).toMatchObject({ ok: false, reason: expect.stringMatching(/no attestation policy/) });
    // The same person (the same account, or another account under the same name) cannot confirm.
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: asked.reenrolment_id, by: ann, owners: OWNERS })).toMatchObject({ ok: false, reason: expect.stringMatching(/two different people/) });
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: asked.reenrolment_id, by: { person: "u-ann-2", name: " ann " }, owners: OWNERS })).toMatchObject({ ok: false, reason: expect.stringMatching(/two different people/) });
    // After its time it has expired.
    e.clock.now = new Date(NOW.getTime() + REENROL_TTL_MS + 1);
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: asked.reenrolment_id, by: bob, owners: OWNERS })).toMatchObject({ ok: false, reason: expect.stringMatching(/no such re-enrolment waiting/) });
    // From here on later: the expired one no longer waits, so another may be asked.
    // Cancelled by an owner: never confirmed.
    const again = await e.host.notaryReenrolRequest({ ...back, by: ann });
    if (!again.ok) throw new Error(again.reason);
    expect(await e.host.notaryReenrolCancel({ reenrolment_id: again.reenrolment_id, by: bob })).toEqual({ ok: true, cancelled: again.reenrolment_id });
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: again.reenrolment_id, by: bob, owners: OWNERS })).toMatchObject({ ok: false, reason: expect.stringMatching(/no such re-enrolment waiting/) });
    // A second person confirms: pinned once; a second confirmation does nothing.
    const third = await e.host.notaryReenrolRequest({ ...back, by: ann });
    if (!third.ok) throw new Error(third.reason);
    expect(await e.host.notaryReenrolProve({ reenrolment_id: third.reenrolment_id, answer: answerOf(third.credential)!, by: ann })).toMatchObject({ ok: true, lost_device: DEVICE });
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: third.reenrolment_id, by: bob, owners: OWNERS })).toMatchObject({ ok: true, device: "purser-n6-thinkpad", key_id: "cd".repeat(8), lost_device: DEVICE, requested_by: "u-ann", confirmed_by: "u-bob" });
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: third.reenrolment_id, by: { person: "u-cat", name: "Cat" }, owners: OWNERS })).toMatchObject({ ok: false, reason: expect.stringMatching(/no such re-enrolment waiting/) });
    expect(await e.host.notaryAttestNonce("purser-n6-thinkpad")).toMatchObject({ ok: true });
    expect(e.db.prepare("SELECT event FROM audit_log WHERE event LIKE 'notary.device_reenrol%' ORDER BY seq").all()).toEqual([
      { event: "notary.device_reenrol_requested" }, { event: "notary.device_reenrol_requested" }, { event: "notary.device_reenrol_cancelled" }, { event: "notary.device_reenrol_requested" }, { event: "notary.device_reenrol_tpm_proved" }, { event: "notary.device_reenrolled" },
    ]);
    // A malformed id is refused before anything is read.
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: "x'; DROP TABLE notary_reenrolments; --", by: bob, owners: OWNERS })).toMatchObject({ ok: false });
  });

  it("re-checks every pinning rule when the second person confirms: a key pinned elsewhere in the meantime is refused (P07-020)", async () => {
    const e = engine();
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy({ ek_name: CHIP.ekName }) });
    await e.host.notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
    const asked = await e.host.notaryReenrolRequest({ ...backAs("purser-n6-thinkpad"), by: { person: "u-ann", name: "Ann" } });
    if (!asked.ok) throw new Error(asked.reason);
    await e.host.notaryReenrolProve({ reenrolment_id: asked.reenrolment_id, answer: answerOf(asked.credential)!, by: { person: "u-ann", name: "Ann" } });
    expect(await e.host.notaryDevice({ key_id: "cd".repeat(8), policy: policy({ device: "purser-n8-thinkpad", ak_name: `000b${"9".repeat(64)}`, ek_name: `000b${"a".repeat(64)}` }) })).toMatchObject({ ok: true });
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: asked.reenrolment_id, by: { person: "u-bob", name: "Bob" }, owners: OWNERS })).toMatchObject({ ok: false, reason: expect.stringMatching(/already pinned to purser-n8-thinkpad/) });
    // Nothing half-done: the re-enrolment still waits, and nothing was pinned for the device.
    expect(e.db.prepare("SELECT confirmed_at FROM notary_reenrolments WHERE id = ?").get(asked.reenrolment_id)).toEqual({ confirmed_at: null });
    expect(e.db.prepare("SELECT device FROM notary_device_policies WHERE device = 'purser-n6-thinkpad'").all()).toEqual([]);
  });

  it("refuses (P05-033): a lost laptop whose TPM was cleared (a new AK) under a new name, when its EK is the same", async () => {
    const e = engine();
    const ek = `000b${"9".repeat(64)}`;
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy({ ek_name: ek }) });
    await e.host.notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
    expect(await e.host.notaryDevice({ key_id: "cd".repeat(8), policy: policy({ device: "purser-n7-thinkpad", ak_name: `000b${"5".repeat(64)}`, ek_name: ek }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/this TPM \(its EK\) is purser-n2-thinkpad's, which was reported lost/) });
    expect(e.db.prepare("SELECT device FROM notary_device_policies ORDER BY device").all()).toEqual([{ device: DEVICE }]);
    // Another chip (another EK) under the new name: a new device.
    expect(await e.host.notaryDevice({ key_id: "cd".repeat(8), policy: policy({ device: "purser-n7-thinkpad", ak_name: `000b${"5".repeat(64)}`, ek_name: `000b${"8".repeat(64)}` }) })).toMatchObject({ ok: true });
  });

  it("refuses (P05-033 review): a new laptop pinned without its EK; a policy pinned before ek_name may only be sent again unchanged", async () => {
    const e = engine();
    const { ek_name: _drop, ...noEk } = policy();
    expect(await e.host.notaryDevice({ key_id: e.n2key, policy: noEk })).toMatchObject({ ok: false, reason: expect.stringMatching(/pins no EK/) });
    expect(await e.host.notaryDeviceView()).toEqual([]); // nothing pinned (and the tables made)
    // A laptop pinned before ek_name existed (its row as an older engine wrote it): the same policy again changes nothing.
    const { policyId } = await import("../src/attest/deviceAttestation.js");
    e.db.prepare("INSERT INTO notary_device_policies (device, policy_json, policy_id, registered_at) VALUES (?, ?, ?, ?)").run(DEVICE, JSON.stringify(noEk), policyId(noEk), NOW.toISOString());
    expect(await e.host.notaryDevice({ key_id: e.n2key, policy: noEk })).toMatchObject({ ok: true, device: DEVICE });
  });

  it("X-591-053: the remote attestation view shows the engine's own verdict, and never a laptop as counting when it does not", async () => {
    const e = engine();
    expect(await e.host.notaryDeviceView()).toEqual([]);
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy() });
    expect(await e.host.notaryDeviceView()).toEqual([expect.objectContaining({ device: DEVICE, key_ids: [e.n2key], latest: null, counts_now: false, why_not: expect.stringMatching(/has not attested/) })]);
    e.issueFixtureNonce();
    await e.host.notaryAttest({ device: DEVICE, nonce: NONCE, evidence: evidence() });
    expect((await e.host.notaryDeviceView())[0]).toMatchObject({ counts_now: true, why_not: null, latest: { ok: true, max_age_seconds: 900 } });
    // Past the max age: no longer counts, and says why.
    e.clock.now = new Date(NOW.getTime() + 901_000);
    expect((await e.host.notaryDeviceView())[0]).toMatchObject({ counts_now: false, why_not: expect.stringMatching(/over 900/) });
    // Reported lost: never counts again, attested or not.
    await e.host.notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
    expect((await e.host.notaryDeviceView())[0]).toMatchObject({ counts_now: false, reported_lost: true, why_not: expect.stringMatching(/reported lost/) });
  });

  it("refuses: a ledger missing one of the device tables (made before it existed) still refuses an unattested pinned key", async () => {
    const e = engine();
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy() });
    expect(e.counted()).toMatchObject({ names: new Set(["N1"]), problem: expect.stringContaining("has not attested") });
    // The newest table gone (an older ledger): before, one try around all four reads skipped the pins and N2 counted.
    e.db.exec("DROP TABLE notary_device_revocations");
    expect(e.counted()).toMatchObject({ names: new Set(["N1"]), problem: expect.stringContaining("has not attested") });
    // So with the attestation and the key revocation tables gone too: the pin alone keeps refusing.
    e.db.exec("DROP TABLE notary_device_attestations; DROP TABLE notary_key_revocations");
    expect(e.counted()).toMatchObject({ names: new Set(["N1"]), problem: expect.stringContaining("has not attested") });
  });

  it("a device's policy is pinned once; a key is never moved to another device; a malformed policy is refused", async () => {
    const e = engine();
    expect(await e.host.notaryDevice({ key_id: e.n2key, policy: policy() })).toMatchObject({ ok: true });
    expect(await e.host.notaryDevice({ key_id: e.n2key, policy: policy() })).toMatchObject({ ok: true }); // the same again changes nothing
    expect(await e.host.notaryDevice({ key_id: e.n2key, policy: policy({ max_age_seconds: 86_400 }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/already has another attestation policy pinned/) });
    expect(await e.host.notaryDevice({ key_id: e.n2key, policy: policy({ device: "purser-n5-thinkpad" }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/already pinned to purser-n2-thinkpad/) });
    expect(await e.host.notaryDevice({ key_id: e.n2key, policy: { ...policy(), extra: true } })).toMatchObject({ ok: false });
    expect(await e.host.notaryDevice({ key_id: "not-hex", policy: policy() })).toMatchObject({ ok: false });
  });
});

describe("the routes: an owner with a fresh passkey pins a laptop; a key cannot", () => {
  it("refuses a key and a session without a fresh passkey assertion; a nonce for an unknown laptop is 409 (its device-attest key)", async () => {
    const c = testCloud({ engine: true });
    try {
      c.clock.now = new Date(NOW);
      const north = await c.tenant("north");
      const body = { key_id: "ab".repeat(8), policy: policy() };
      expect((await c.req("POST", "/v1/engine/notary/devices", { key: north.key, body })).status).toBe(403);
      const plain = await c.req("POST", "/v1/engine/notary/devices", { key: north.session, body });
      expect(plain.status, JSON.stringify(plain.json)).not.toBe(200);
      expect(JSON.stringify(plain.json)).toMatch(/step/i);
      // The nonce routes take the laptop's own device-attest key only (test/cloud-device-attest-key.test.ts).
      expect((await c.req("POST", "/v1/engine/notary/devices/purser-n9-unknown/nonce", { key: north.session })).status).toBe(403);
      const k = await c.req("POST", "/v1/security/device-attest-keys", { key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey), body: { device: "purser-n9-unknown", name: "timer" } });
      expect(k.status, JSON.stringify(k.json)).toBe(201);
      expect((await c.req("POST", "/v1/engine/notary/devices/purser-n9-unknown/nonce", { key: k.json.api_key as string })).status).toBe(409);
      expect((await c.req("POST", "/v1/engine/notary/devices/Not_A_Device/nonce", { key: north.session })).status).toBe(404);
      // X-591-053: the view is the owner's; it lists only the company's own laptops, never one pinned by another company.
      const south = await c.tenant("south");
      const pinned = await c.req("POST", "/v1/engine/notary/devices", { key: south.session, headers: await stepUpHeaders(c, south.session, south.ownerPasskey), body: { key_id: "cd".repeat(8), policy: policy({ device: "purser-s1-thinkpad" }) } });
      expect(pinned.status, JSON.stringify(pinned.json)).toBe(200);
      const theirs = await c.req("GET", "/v1/engine/notary/devices", { key: south.key });
      expect((theirs.json.devices as { device: string }[]).map((d) => d.device)).toEqual(["purser-s1-thinkpad"]);
      const ours = await c.req("GET", "/v1/engine/notary/devices", { key: north.key });
      expect(ours.status, JSON.stringify(ours.json)).toBe(200);
      expect(ours.json).toEqual({ devices: [] });
      expect(JSON.stringify(ours.json)).not.toContain("purser-s1");
    } finally { c.close(); }
  });

  it("re-enrols a lost laptop by two people (P07-020): an owner asks, the CFO confirms; the asker, a viewer, a key or no fresh passkey cannot", async () => {
    const c = testCloud({ engine: true });
    try {
      c.clock.now = new Date(NOW);
      const north = await c.tenant("north");
      const pinned = await c.req("POST", "/v1/engine/notary/devices", { key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey), body: { key_id: "ab".repeat(8), policy: policy({ ek_name: CHIP.ekName }) } });
      expect(pinned.status, JSON.stringify(pinned.json)).toBe(200);
      await c.env.engine!(north.id).notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
      const body = backAs("purser-n6-thinkpad");
      // One owner alone: the usual pin is refused.
      const alone = await c.req("POST", "/v1/engine/notary/devices", { key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey), body: { key_id: body.key_id, policy: body.policy } });
      expect(alone.status).toBe(409);
      expect(alone.json.error).toMatch(/two people/);
      // Asking: an owner with a fresh passkey only.
      expect((await c.req("POST", "/v1/engine/notary/devices/reenrolments", { key: north.key, body })).status).toBe(403);
      const noStep = await c.req("POST", "/v1/engine/notary/devices/reenrolments", { key: north.session, body });
      expect(noStep.status).not.toBe(200);
      const cfo = await addPerson(c, "north", north.session, "cfo", "Carla CFO");
      const viewer = await addPerson(c, "north", north.session, "viewer", "Vic Viewer");
      await aDayOn(c, "north", north, cfo, viewer); oneClock(c.clock.now); // a second person is one who decided here for a day already
      expect((await c.req("POST", "/v1/engine/notary/devices/reenrolments", { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body })).status).toBe(403);
      const asked = await c.req("POST", "/v1/engine/notary/devices/reenrolments", { key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey), body });
      expect(asked.status, JSON.stringify(asked.json)).toBe(200);
      expect(asked.json).toMatchObject({ device: "purser-n6-thinkpad", lost_device: DEVICE });
      const id = asked.json.reenrolment_id as string;
      const confirm = `/v1/engine/notary/devices/reenrolments/${id}/confirm`, proof = `/v1/engine/notary/devices/reenrolments/${id}/proof`;
      // Every owner was told, so the wait of the one who asked runs; the laptop has not answered yet, so nobody confirms.
      expect(asked.json.alone_from).toBe(new Date(c.clock.now.getTime() + REENROL_ALONE_MS).toISOString());
      const early = await c.req("POST", confirm, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey) });
      expect([early.status, early.json.error]).toEqual([409, expect.stringMatching(/has not shown yet that it is the same TPM/)]);
      const answer = answerOf(asked.json.credential as string)!;
      expect((await c.req("POST", proof, { key: north.key, body: { answer } })).status).toBe(403);
      expect((await c.req("POST", proof, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey), body: { answer } })).status).toBe(403);
      expect((await c.req("POST", proof, { key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey), body: { answer: "0".repeat(64) } })).status).toBe(409);
      const proved = await c.req("POST", proof, { key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey), body: { answer } });
      expect(proved.status, JSON.stringify(proved.json)).toBe(200);
      // What each sees: the CFO may confirm, the one who asked waits; a viewer and a key see nothing.
      const seen = async (key: string) => (await c.req("GET", "/v1/engine/notary/devices/reenrolments", { key })).json.reenrolments as { can_confirm: boolean; why_not: string | null; mine: boolean }[];
      expect(await seen(cfo.session)).toEqual([expect.objectContaining({ id, lost_device: DEVICE, proved: true, mine: false, can_confirm: true, why_not: null })]);
      expect(await seen(north.session)).toEqual([expect.objectContaining({ mine: true, can_confirm: false, why_not: "wait" })]);
      expect((await c.req("GET", "/v1/engine/notary/devices/reenrolments", { key: viewer.session })).status).toBe(403);
      expect((await c.req("GET", "/v1/engine/notary/devices/reenrolments", { key: north.key })).status).toBe(403);
      // The asker cannot confirm; a viewer cannot; the CFO without a fresh passkey cannot; a malformed id is 404.
      const self = await c.req("POST", confirm, { key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey) });
      expect(self.status).toBe(409);
      expect(self.json.error).toMatch(/two different people/);
      expect((await c.req("POST", confirm, { key: viewer.session, headers: await stepUpHeaders(c, viewer.session, viewer.passkey) })).status).toBe(403);
      expect((await c.req("POST", confirm, { key: cfo.session })).status).not.toBe(200);
      expect((await c.req("POST", "/v1/engine/notary/devices/reenrolments/nope/confirm", { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey) })).status).toBe(404);
      // The CFO, a second person with their own passkey: pinned.
      const ok = await c.req("POST", confirm, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey) });
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json).toMatchObject({ device: "purser-n6-thinkpad", key_id: "cd".repeat(8), lost_device: DEVICE });
      expect((await c.req("POST", confirm, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey) })).status).toBe(409);
      // Another company never sees or confirms it.
      const south = await c.tenant("south");
      expect((await c.req("POST", confirm, { key: south.session, headers: await stepUpHeaders(c, south.session, south.ownerPasskey) })).status).toBe(409);
    } finally { c.close(); }
  });

  it("refuses (money-path review): one TPM pinned as two devices, two waiting re-enrolments of one laptop, an asker no longer an owner", async () => {
    const e = engine();
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy({ ek_name: CHIP.ekName }) });
    // The same EK under another name while the first laptop is not lost: one laptop is one device.
    expect(await e.host.notaryDevice({ key_id: "cd".repeat(8), policy: policy({ device: "purser-n6-thinkpad", ak_name: `000b${"5".repeat(64)}`, ek_name: CHIP.ekName }) })).toMatchObject({ ok: false, reason: expect.stringMatching(/already pinned as purser-n2-thinkpad/) });
    await e.host.notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
    const ann = { person: "u-ann", name: "Ann" }, bob = { person: "u-bob", name: "Bob" };
    const asked = await e.host.notaryReenrolRequest({ ...backAs("purser-n6-thinkpad"), by: ann });
    if (!asked.ok) throw new Error(asked.reason);
    await e.host.notaryReenrolProve({ reenrolment_id: asked.reenrolment_id, answer: answerOf(asked.credential)!, by: ann });
    // A second re-enrolment of the same lost laptop, another policy: refused while the first waits.
    expect(await e.host.notaryReenrolRequest({ ...backAs("purser-n7-thinkpad", softTpm()), key_id: "ef".repeat(8), by: ann })).toMatchObject({ ok: false, reason: expect.stringMatching(/waiting already/) });
    // The asker removed as owner since: refused, nothing pinned; without the owners' list neither.
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: asked.reenrolment_id, by: bob, owners: ["u-bob"] })).toMatchObject({ ok: false, reason: expect.stringMatching(/no longer an owner/) });
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: asked.reenrolment_id, by: bob, owners: [] })).toMatchObject({ ok: false });
    expect(e.db.prepare("SELECT device FROM notary_device_policies WHERE device = 'purser-n6-thinkpad'").all()).toEqual([]);
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: asked.reenrolment_id, by: bob, owners: ["u-ann", "u-bob"] })).toMatchObject({ ok: true });
  });

  it("refuses (P07-020): another TPM. A made-up EK or AK, a copied EK whose TPM is not there, an AK of another TPM: nobody can confirm", async () => {
    const e = engine(), ann = { person: "u-ann", name: "Ann" }, bob = { person: "u-bob", name: "Bob" };
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy({ ek_name: CHIP.ekName }) });
    await e.host.notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
    const back = backAs("purser-n6-thinkpad"), other = softEk(), theirs = softTpm();
    // The keys sent are not the ones the policy names.
    expect(await e.host.notaryReenrolRequest({ ...back, ek_public: other.ekPublic.toString("base64"), by: ann })).toMatchObject({ ok: false, reason: expect.stringMatching(/this is another TPM/) });
    expect(await e.host.notaryReenrolRequest({ ...back, ak_public: theirs.akPublic.toString("base64"), by: ann })).toMatchObject({ ok: false, reason: expect.stringMatching(/the AK sent is not/) });
    // An AK that is no restricted signing key of a TPM (here: the EK itself) is none.
    expect(await e.host.notaryReenrolRequest({ ...back, policy: { ...back.policy, ak_name: CHIP.ekName }, ak_public: back.ek_public, by: ann })).toMatchObject({ ok: false, reason: expect.stringMatching(/not a restricted signing key/) });
    // The EK is public, so anyone can send it: another TPM does not open the credential, and the right one not for another AK.
    const asked = await e.host.notaryReenrolRequest({ ...back, by: ann });
    if (!asked.ok) throw new Error(asked.reason);
    expect(answerOf(asked.credential, NEW_AK, other)).toBeNull();
    expect(answerOf(asked.credential, theirs)).toBeNull();
    for (const answer of ["0".repeat(64), "f".repeat(63), ""]) expect(await e.host.notaryReenrolProve({ reenrolment_id: asked.reenrolment_id, answer, by: ann })).toMatchObject({ ok: false });
    // Without the answer neither two people nor the wait let it in.
    await e.host.notaryReenrolTold(asked.reenrolment_id);
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: asked.reenrolment_id, by: bob, owners: OWNERS })).toMatchObject({ ok: false, reason: expect.stringMatching(/not shown yet that it is the same TPM/) });
    e.clock.now = new Date(NOW.getTime() + REENROL_ALONE_MS);
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: asked.reenrolment_id, by: ann, owners: OWNERS })).toMatchObject({ ok: false, reason: expect.stringMatching(/not shown yet that it is the same TPM/) });
    // The answer of an earlier request is not the answer of this one.
    await e.host.notaryReenrolCancel({ reenrolment_id: asked.reenrolment_id, by: ann });
    const again = await e.host.notaryReenrolRequest({ ...back, by: ann });
    if (!again.ok) throw new Error(again.reason);
    expect(await e.host.notaryReenrolProve({ reenrolment_id: again.reenrolment_id, answer: answerOf(asked.credential)!, by: ann })).toMatchObject({ ok: false, reason: expect.stringMatching(/not that of the lost laptop's TPM/) });
    expect(e.db.prepare("SELECT device FROM notary_device_policies WHERE device = 'purser-n6-thinkpad'").all()).toEqual([]);
    // Only the secret's hash is kept.
    expect(JSON.stringify(e.db.prepare("SELECT * FROM notary_reenrolments").all())).not.toContain(answerOf(again.credential)!);
  });

  it("one person alone (P07-020): only after three days, counted from when every owner was told; not told, never", async () => {
    const e = engine(), ann = { person: "u-ann", name: "Ann" };
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy({ ek_name: CHIP.ekName }) });
    await e.host.notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
    const ask = async () => { const r = await e.host.notaryReenrolRequest({ ...backAs("purser-n6-thinkpad"), by: ann }); if (!r.ok) throw new Error(r.reason); await e.host.notaryReenrolProve({ reenrolment_id: r.reenrolment_id, answer: answerOf(r.credential)!, by: ann }); return r.reenrolment_id; };
    const alone = (id: string, by = ann) => e.host.notaryReenrolConfirm({ reenrolment_id: id, by, owners: OWNERS });
    const at = (ms: number) => { e.clock.now = new Date(NOW.getTime() + ms); };
    // The owners could not be told: waiting does not help.
    const untold = await ask();
    at(REENROL_ALONE_MS + 1);
    expect(await alone(untold)).toMatchObject({ ok: false, reason: expect.stringMatching(/two different people, and the owners were not told/) });
    await e.host.notaryReenrolCancel({ reenrolment_id: untold, by: ann });
    // Told an hour after it was asked: the three days begin then, and telling again does not move them.
    at(0);
    const id = await ask();
    at(3_600_000);
    const told = await e.host.notaryReenrolTold(id);
    expect(told).toEqual({ ok: true, alone_from: new Date(NOW.getTime() + 3_600_000 + REENROL_ALONE_MS).toISOString() });
    at(7_200_000);
    expect(await e.host.notaryReenrolTold(id)).toEqual(told);
    at(3_600_000 + REENROL_ALONE_MS - 1);
    expect(await alone(id)).toMatchObject({ ok: false, reason: expect.stringMatching(/cannot confirm yet/) });
    // Another account under the same name is no second person, and not the one who asked either.
    at(3_600_000 + REENROL_ALONE_MS);
    expect(await alone(id, { person: "u-ann-2", name: "ANN" })).toMatchObject({ ok: false, reason: expect.stringMatching(/under another account/) });
    // No longer an owner: refused, also after the wait.
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: id, by: ann, owners: ["u-bob"] })).toMatchObject({ ok: false, reason: expect.stringMatching(/no longer an owner/) });
    expect(await alone(id)).toMatchObject({ ok: true, device: "purser-n6-thinkpad", lost_device: DEVICE, alone: true });
    expect(JSON.parse((e.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'notary.device_reenrolled'").get() as { payload_json: string }).payload_json)).toMatchObject({ requested_by: "u-ann", confirmed_by: "u-ann", alone: true });
    // And one an owner stopped is never let in, however long it waits.
    expect(await e.host.notaryReenrolments()).toEqual([]);
  });

  it("a re-enrolment asked before the TPM had to answer (an older ledger's row) is never confirmed", async () => {
    const e = engine();
    await e.host.notaryDevice({ key_id: e.n2key, policy: policy({ ek_name: CHIP.ekName }) });
    await e.host.notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
    e.db.exec("CREATE TABLE notary_reenrolments (id TEXT PRIMARY KEY, device TEXT NOT NULL, key_id TEXT NOT NULL, policy_json TEXT NOT NULL, lost_device TEXT NOT NULL, requested_by TEXT NOT NULL, requested_name TEXT NOT NULL, requested_at TEXT NOT NULL, expires_at TEXT NOT NULL, confirmed_by TEXT, confirmed_at TEXT, cancelled_by TEXT, cancelled_at TEXT)");
    const id = `r${"A".repeat(22)}`, b = backAs("purser-n6-thinkpad");
    e.db.prepare("INSERT INTO notary_reenrolments (id, device, key_id, policy_json, lost_device, requested_by, requested_name, requested_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, b.policy.device, b.key_id, JSON.stringify(b.policy), DEVICE, "u-ann", "Ann", NOW.toISOString(), new Date(NOW.getTime() + 3_600_000).toISOString());
    expect(await e.host.notaryReenrolConfirm({ reenrolment_id: id, by: { person: "u-bob", name: "Bob" }, owners: OWNERS })).toMatchObject({ ok: false, reason: expect.stringMatching(/not shown yet/) });
    expect(await e.host.notaryReenrolProve({ reenrolment_id: id, answer: "0".repeat(64), by: { person: "u-ann", name: "Ann" } })).toMatchObject({ ok: false });
  });

  it("refuses (P07-020): a second person who is new. An account or a passkey the asker made just before confirms nothing; alone it is three days, and every owner and CFO was told", async () => {
    const c = testCloud({ engine: true });
    try {
      c.clock.now = new Date(NOW);
      const north = await c.tenant("north");
      const bea = await addPerson(c, "north", north.session, "owner", "Bea Owner");
      const up = async (p: { session: string; passkey: Parameters<typeof stepUpHeaders>[2] }) => ({ key: p.session, headers: await stepUpHeaders(c, p.session, p.passkey) });
      const own = () => ({ session: north.session, passkey: north.ownerPasskey });
      expect((await c.req("POST", "/v1/engine/notary/devices", { ...(await up(own())), body: { key_id: "ab".repeat(8), policy: policy({ ek_name: CHIP.ekName }) } })).status).toBe(200);
      await c.env.engine!(north.id).notaryRevoke([], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
      await aDayOn(c, "north", north, bea);
      oneClock(c.clock.now);
      const fresh = await addPerson(c, "north", north.session, "cfo", "Finn Fresh");
      const put = await addPasskey(c, "north", north.session, bea.id); // the asker's own passkey, in Bea's account
      const asked = await c.req("POST", "/v1/engine/notary/devices/reenrolments", { ...(await up(own())), body: backAs("purser-n6-thinkpad") });
      expect(asked.status, JSON.stringify(asked.json)).toBe(200);
      const at = `/v1/engine/notary/devices/reenrolments/${asked.json.reenrolment_id as string}`;
      expect((await c.req("POST", `${at}/proof`, { ...(await up(own())), body: { answer: answerOf(asked.json.credential as string)! } })).status).toBe(200);
      for (const p of [fresh, { session: await signIn(c, "north", put), passkey: put }]) {
        const r = await c.req("POST", `${at}/confirm`, await up(p));
        expect([r.status, r.json.error]).toEqual([409, expect.stringMatching(/for a day before it was asked for/)]);
      }
      // Told: the owners and the CFO, by the event every owner reads.
      const events = (await c.req("GET", "/v1/security/events?limit=50", { key: north.session })).json.items as { kind: string; detail: { owners_told?: string } }[];
      const told = events.find((x) => x.kind === "notary.device_reenrol_requested")!;
      for (const id of [bea.id, fresh.id]) expect(told.detail.owners_told).toContain(id);
      // Alone: refused before the time, taken after it.
      expect((await c.req("POST", `${at}/confirm`, await up(own()))).json.error).toMatch(/cannot confirm yet/);
      c.clock.now = new Date(asked.json.alone_from as string);
      oneClock(c.clock.now);
      north.session = await signIn(c, "north", north.ownerPasskey);
      const ok = await c.req("POST", `${at}/confirm`, await up(own()));
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json).toMatchObject({ device: "purser-n6-thinkpad", lost_device: DEVICE });
    } finally { c.close(); }
  });
});

// P05-033: N1 hears at once that a laptop or a release was withdrawn (notary/src/trustList.ts, src/notary/trustList.ts).
describe("the trust list: a notary works only with a recent, signed list of what an owner took back", () => {
  const PURSER = linkIdentityFromSeed(Buffer.alloc(32, 7)), OTHER = linkIdentityFromSeed(Buffer.alloc(32, 8));
  const COMPANY = "acme", MIN = 60_000, T0 = Math.floor(NOW.getTime() / 1000);
  const pin = () => { const p = linkPinOf(PURSER); return { ed25519: p.ed25519, ml_dsa_65: p.ml_dsa_65, key_id: p.key_id }; };
  function world(maxMinutes = 60) {
    const e = engine(), dir = tmp(), clock = { now: NOW };
    const open = () => trustListHolder({ dir, pin: pin(), company: COMPANY, now: () => clock.now, maxMinutes });
    const n1 = open(), keys = loadOrCreateKeys(tmp()).keys;
    const deps = { keys, store: new NotaryStore(tmp()), now: () => clock.now, enrolDelayMs: 0, trust: () => n1.refusal() };
    const http = handler(deps, { log: () => {}, trust: n1 });
    const link = linkAttestation({ policies: { n2: policy() }, company: COMPANY, revocations: () => n1.revocations(), withdrawn: () => n1.withdrawn(), refusal: () => n1.refusal(), now: () => clock.now });
    const next = (me = PURSER, company = COMPANY) => nextTrustList(e.db, company, me, clock.now).text;
    const quote = () => link.check("n2", evidence(), new Uint8Array(Buffer.from(NONCE, "base64url")));
    return { ...e, dir, clock, open, n1, deps, http, link, next, quote, later: (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); } };
  }

  it("no list, or one that is too old: it co-signs nothing and relays nothing to a laptop, and says which", () => {
    const w = world();
    // Checks 1 to 4 of a payment, which the co-signature and the bank-key share both begin with.
    const ask = () => { const r = paymentChecks(w.deps, { company: COMPANY, terms: "{}", terms_sha256: "0".repeat(64), request_id: "r1" }, w.clock.now); return r.ok ? "ok" : r.code; };
    expect(w.quote()).toMatchObject({ ok: true });
    expect(w.n1.refusal()).toMatch(/no trust list from Purser yet/);
    expect(w.link.mayCoSign("n2")).toMatchObject({ ok: false, reason: expect.stringMatching(/no trust list/) as string });
    expect(ask()).toBe("trust_list");
    expect(w.n1.take(w.next())).toEqual({ ok: true, number: T0 });
    expect([w.n1.refusal(), w.link.mayCoSign("n2"), ask()]).toEqual([null, { ok: true }, "not_enrolled"]);
    w.later(61 * MIN);
    expect(w.n1.refusal()).toMatch(/over 60 minutes ago/);
    expect(w.link.mayCoSign("n2")).toMatchObject({ ok: false, reason: expect.stringMatching(/waits for a new one/) as string });
    expect(w.n1.take(w.next()).ok).toBe(true);
    expect(w.n1.refusal()).toBeNull();
  });

  it("a withdrawn release, and a lost laptop, stop at once: with the next list, not with the next quote", () => {
    const w = world();
    w.n1.take(w.next()); w.quote();
    expect(w.link.mayCoSign("n2")).toEqual({ ok: true });
    withdrawMeasurement(w.db, { value: policy().pcr11_policies![0], reason: "a hole in it" }, "u-ann", w.clock.now);
    expect(w.n1.take(w.next())).toMatchObject({ ok: true });
    expect(w.link.mayCoSign("n2")).toMatchObject({ ok: false, reason: expect.stringMatching(/runs something an owner withdrew/) as string });
    expect(w.quote()).toMatchObject({ ok: false, reason: expect.stringMatching(/withdrew/) as string });
    // A laptop reported lost, on a notary that never saw a quote of it fail.
    const x = world();
    x.n1.take(x.next()); x.quote();
    recordNotaryRevocations(x.db, [{ key_id: x.n2key, kind: "notary", device: DEVICE, revoked_at: x.clock.now.toISOString(), report_sha256: "a".repeat(64) }]);
    expect(x.link.mayCoSign("n2")).toEqual({ ok: true });
    x.n1.take(x.next());
    expect(x.link.mayCoSign("n2").ok).toBe(false);
    expect(x.quote()).toMatchObject({ ok: false, reason: expect.stringMatching(/reported lost/) as string });
  });

  it("refuses a list another key signed, one with half a signature, a changed one, another company's and a future one", () => {
    const w = world(), good = JSON.parse(w.next()) as { list: string; sig: string; pq_sig: string }, half = JSON.parse(w.next(OTHER)) as typeof good;
    const code = (t: string) => { const r = w.n1.take(t); return r.ok ? "taken" : r.code; };
    expect(code(w.next(OTHER))).toBe("trust_list_signature");
    expect(code(JSON.stringify({ ...good, pq_sig: half.pq_sig }))).toBe("trust_list_signature");
    expect(code(JSON.stringify({ ...good, sig: half.sig }))).toBe("trust_list_signature");
    expect(code(JSON.stringify({ ...good, list: good.list.replace(`"number":${T0}`, `"number":${T0 + 8}`) }))).toBe("trust_list_signature");
    expect(code(w.next(PURSER, "other"))).toBe("trust_list_company");
    for (const t of ["", "null", "[]", "{}", JSON.stringify({ ...good, more: 1 })]) expect(code(t), t).toBe("trust_list_malformed");
    w.later(10 * MIN); const ahead = w.next(); w.later(-10 * MIN);
    expect(code(ahead)).toBe("trust_list_old");
    expect(w.n1.refusal()).toMatch(/no trust list/);
  });

  it("never goes back: a lower number, another list under the same number, or one that leaves out what was withdrawn; also after a restart", () => {
    const w = world();
    const first = w.next();
    withdrawMeasurement(w.db, { value: "ab".repeat(32), reason: "a hole in it" }, "u-ann", w.clock.now);
    const second = w.next();
    expect(w.n1.take(second)).toEqual({ ok: true, number: T0 + 1 });
    expect(w.n1.take(second)).toEqual({ ok: true, number: T0 + 1 });
    expect(w.n1.take(first)).toMatchObject({ ok: false, code: "trust_list_back" });
    // An engine that lost its record of the withdrawal: a higher number does not bring the trust back.
    w.db.exec("DELETE FROM notary_withdrawn_measurements");
    expect(w.n1.take(w.next())).toMatchObject({ ok: false, code: "trust_list_back", reason: expect.stringMatching(/leaves out 1 line/) as string });
    const again = w.open();
    expect(again.withdrawn()).toEqual(["ab".repeat(32)]);
    expect(again.take(first)).toMatchObject({ ok: false, code: "trust_list_back" });
    // A list on disk that no longer verifies stops the start: it is not "no list yet".
    writeFileSync(join(w.dir, TRUST_LIST_FILE), first.replace('"sig":"', '"sig":"A'));
    expect(() => w.open()).toThrow(/a person checks the file/);
  });

  it("a ledger put back from yesterday's backup goes on: its next list is above the ones the notary took", () => {
    const w = world();
    w.next(); // yesterday's, in the backup
    const backup = w.db.prepare("SELECT number FROM notary_trust_lists").get() as { number: number };
    for (let i = 0; i < 300; i++) { w.later(5 * MIN); if (i % 50 === 49) expect(w.n1.take(w.next()).ok).toBe(true); else w.next(); }
    w.db.prepare("UPDATE notary_trust_lists SET number = ?").run(backup.number);
    w.later(5 * MIN);
    expect(w.n1.take(w.next())).toMatchObject({ ok: true });
  }, 60_000);

  it("a ledger with no laptop on it speaks for none: no list that says nothing was ever taken back", async () => {
    const w = world();
    expect(listRefusal(w.db)).toMatch(/no laptop is enrolled on this ledger/);
    await w.host.notaryDevice({ key_id: w.n2key, policy: policy({ ek_name: CHIP.ekName }) });
    expect(listRefusal(w.db)).toBeNull();
    const cli = readFileSync("src/cli/notary.ts", "utf8");
    expect(cli.indexOf("listRefusal(db)")).toBeGreaterThan(0);
    expect(cli.indexOf("listRefusal(db)")).toBeLessThan(cli.indexOf("nextTrustList(db,"));
  });

  it("a laptop reported lost in the portal reaches the notary: Purser Cloud's engine says what was taken back, this ledger's own lines stay, the link keys sign", async () => {
    oneClock(NOW);
    const w = world(), c = testCloud({ engine: true }), t = await c.tenant("trust-a"), other = await c.tenant("trust-b"), LIST = "/v1/runner/taken-back";
    const target = (key: string) => ({ url: "https://cloud.test", key, fetch: (async (u: string, init?: RequestInit) => c.fetch(new URL(new URL(u).pathname + new URL(u).search, "https://cloud.test").href, init)) as never });
    try {
      // Refusals first: nobody, and a key without the runner's scope; and a Cloud on which no laptop is enrolled speaks for none.
      expect((await c.req("GET", LIST, { key: null })).status).toBe(401);
      const reads = (await c.req("POST", "/v1/keys", { key: t.session, body: { name: "read only", scopes: ["read"] } })).json.api_key as string;
      expect((await c.req("GET", LIST, { key: reads })).status).toBe(403);
      await expect(cloudTakenBack(target(t.key), COMPANY)).rejects.toThrow(/no laptop is enrolled/);
      const e = c.env.engine!(t.id);
      expect(await e.notaryDevice({ key_id: w.n2key, policy: policy({ ek_name: CHIP.ekName }) })).toMatchObject({ ok: true });
      expect(await cloudTakenBack(target(t.key), COMPANY)).toEqual({ revocations: [], withdrawn: [] });
      w.n1.take(w.next()); w.quote();
      expect(w.link.mayCoSign("n2")).toEqual({ ok: true });
      // Reported lost in the portal, and a release withdrawn there; one more withdrawn on this ledger.
      await e.notaryRevoke([{ key_id: w.n2key, kind: "notary", device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "a".repeat(64) }], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "a".repeat(64) });
      expect(await e.notaryWithdraw({ value: "cd".repeat(32), reason: "a fault in it", by: "u-ann" })).toMatchObject({ ok: true });
      withdrawMeasurement(w.db, { value: "ab".repeat(32), reason: "a fault in it" }, "u-ann", w.clock.now);
      const cloud = await cloudTakenBack(target(t.key), COMPANY);
      expect(cloud.revocations.map((r) => [r.kind, r.device, r.company])).toEqual([["device", DEVICE, COMPANY], ["notary", DEVICE, COMPANY]]);
      expect(w.n1.take(nextTrustList(w.db, COMPANY, PURSER, w.clock.now, cloud).text).ok).toBe(true);
      expect(w.link.mayCoSign("n2").ok).toBe(false);
      expect([...w.n1.withdrawn()].sort()).toEqual(["ab".repeat(32), "cd".repeat(32)]);
      // Another company hears nothing of it, and an answer that is not one makes no list.
      await expect(cloudTakenBack(target(other.key), COMPANY)).rejects.toThrow(/no laptop is enrolled/);
      for (const bad of ["{}", '{"enrolled":1,"revocations":[{}],"withdrawn":[]}', '{"enrolled":1,"revocations":[],"withdrawn":["x"]}']) await expect(cloudTakenBack({ url: "https://cloud.test", key: "k", fetch: (async () => new Response(bad, { status: 200, headers: { "content-type": "application/json" } })) as never }, COMPANY)).rejects.toThrow();
      await expect(cloudTakenBack({ url: "https://cloud.test", key: "k", fetch: (async () => { throw new Error("down"); }) as never }, COMPANY)).rejects.toThrow();
    } finally { c.close(); }
  }, 60_000);

  it("over HTTP: taken once, refused with its code; a notary that keeps no list says so; half a configuration does not start", async () => {
    const w = world();
    const one = w.next();
    expect(w.http("POST", "/v1/trust-list", one, "10.0.0.1")).toMatchObject({ status: 200, body: { ok: true, number: T0 } });
    w.http("POST", "/v1/trust-list", w.next(), "10.0.0.1");
    expect(w.http("POST", "/v1/trust-list", one, "10.0.0.1")).toMatchObject({ status: 409, body: { code: "trust_list_back" } });
    expect(handler({ ...w.deps }, { log: () => {} })("POST", "/v1/trust-list", one, "10.0.0.1")).toMatchObject({ status: 404, body: { code: "no_trust_list" } });
    const sent = await sendTrustList(async (url, body) => { if (url.startsWith("https://down")) throw new Error("refused"); const a = w.http("POST", new URL(url).pathname, body, "10.0.0.1"); return { status: a.status, text: JSON.stringify(a.body) }; }, ["https://n1.example.invalid", "https://down.example.invalid"], w.next());
    expect(sent).toMatchObject([{ ok: true, reason: null }, { ok: false, reason: expect.stringMatching(/no answer/) as string }]);
    const env = { NOTARY_TRUST_LIST: "1", NOTARY_COMPANY: COMPANY };
    expect(trustListFrom({}, w.dir, pin(), () => NOW)).toBeUndefined();
    expect(() => trustListFrom(env, w.dir, undefined, () => NOW)).toThrow(/NOTARY_LINK_PURSER_KEYS/);
    expect(() => trustListFrom({ NOTARY_TRUST_LIST: "1" }, w.dir, pin(), () => NOW)).toThrow(/NOTARY_COMPANY/);
    expect(() => trustListFrom({ ...env, NOTARY_TRUST_LIST_MAX_MINUTES: "99999" }, w.dir, pin(), () => NOW)).toThrow(/5 to 1440/);
    expect(() => trustListFrom({ ...env }, w.dir, pin(), () => NOW, "partner")).toThrow(/owner's notary/);
  });
});
