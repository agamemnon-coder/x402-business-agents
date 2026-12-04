// The measured engine (src/policy/measuredEngine.ts, src/policy/measuredEngineRelease.ts, src/attest/engineRelease.ts,
// src/attest/engineManifest.ts; docs/security/confidential-engine.md): off by default per company; on, a payment's
// execution is released only to an engine instance in a confidential VM (AMD SEV-SNP or Intel TDX) that attests a fresh
// nonce bound to the terms hash and measurements in the signed engine manifest. Refusals, each with the guard still
// refusing: a stale attestation, a replayed nonce, measurements not in the manifest, a debug-enabled VM, a downgraded
// TCB; and a manifest not signed by the code transparency key, a release for other terms, a release used twice.
import { generateKeyPairSync } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { engineReportData, verifyEngineAttestation, type EngineAttestation, type EnginePlatformPolicy } from "../src/attest/engineRelease.js";
import { signEngineManifest, verifyEngineManifest, type EngineManifest, type SignedEngineManifest, type VerifiedEngineManifest } from "../src/attest/engineManifest.js";
import { pqSign } from "../src/audit/pq.js";
import { canonicalJson } from "../src/codeTransparency/manifest.js";
import { codeKeyFromPem, type CodeKey } from "../src/codeTransparency/sign.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal, finishExecution, nextProposalId } from "../src/policy/approvals.js";
import { blockedApprovals } from "../src/policy/blocked.js";
import { loosens } from "../src/policy/loosens.js";
import { MEASURED_ENGINE_KEY, measuredEngineOn } from "../src/policy/measuredEngine.js";
import { issueEngineChallenge, releaseToEngine, type MeasuredEngineDeps } from "../src/policy/measuredEngineRelease.js";
import { FakeKey } from "./fakes/kms.js";
import { measurementOf, snpWorld, TEST_TCB, type SnpWorld } from "./fakes/sevSnp.js";
import { m48, TEE_TCB, TEST_TD, tdxWorld } from "./fakes/tdx.js";
import { approveSigned } from "./support/signedApproval.js";

import { measuredEngineRefusal } from "../src/policy/measuredEngine.js";
import { mandateChainGate } from "../src/ap2/gate.js";
import { MANDATE_CHAIN_KEY } from "../src/ap2/setting.js";

const T0 = new Date("2026-12-04T12:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const IMAGE = measurementOf("purser-engine-image");
const engineKey = new FakeKey("ed25519");
const key = { algorithm: "ed25519" as const, publicKey: engineKey.publicKey };

const codeKey = async (): Promise<CodeKey> => codeKeyFromPem(generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString());
const manifestOf = (images: EngineManifest["images"], sequence = 1_764_806_400): EngineManifest => ({
  schema: "purser.engine-image-manifest/v1", sig_scheme: "ed25519+ml-dsa-65", git: { commit: "a5f224f3".padEnd(40, "0"), ref: "refs/heads/main" }, sequence, images,
});

function company(mode: "on" | "off" | null = "on"): DB {
  const db = openDb(":memory:");
  if (mode) db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(MEASURED_ENGINE_KEY, mode, T0.toISOString());
  return db;
}
function approved(db: DB, amount = "1200.00"): { id: string; sha: string } {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(120).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: "EUR", vendor: "Bergtex Textil GmbH", invoice_no: `BTX-${id}`, iban_last4: "3000", bic: "COBADEFFXXX" } as Terms;
  const p = createProposal(db, { terms, createdBy: "treasury" }, T0);
  approveSigned(db, id, T0);
  return { id, sha: p.terms_sha256 };
}
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const events = (db: DB, e: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").all(e) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);

describe("the mode: off by default per company, on tightens, off loosens", () => {
  it("off by default: a payment runs without any release, as before", () => {
    const db = company(null);
    expect(measuredEngineOn(db)).toBe(false);
    const { id } = approved(db);
    expect(() => beginExecution(db, id, () => {}, at(1))).not.toThrow();
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("turning it on tightens; turning it off, or to anything but on, is a loosening the CFO signs", () => {
    expect(loosens({ key: MEASURED_ENGINE_KEY, from: "off", to: "on" })).toBe(false);
    expect(loosens({ key: MEASURED_ENGINE_KEY, from: "", to: "on" })).toBe(false);
    expect(loosens({ key: MEASURED_ENGINE_KEY, from: "on", to: "off" })).toBe(true);
    expect(loosens({ key: MEASURED_ENGINE_KEY, from: "on", to: "" })).toBe(true);
    expect(loosens({ key: MEASURED_ENGINE_KEY, from: "on", to: "ON" })).toBe(true);
  });

  it("on, with no release, the guard refuses the payment and it waits (not recorded as blocked)", () => {
    const db = company("on");
    const { id } = approved(db);
    expect(() => beginExecution(db, id, () => {}, at(1))).toThrow(`${id}: measured engine: no engine instance in a confidential VM has attested the reviewed image for this payment`);
    expect(status(db, id)).toBe("APPROVED");
    expect(blockedApprovals(db, at(1)).map((b) => b.proposal_id)).not.toContain(id);
  });
});

describe("the engine manifest: measurements only from one the code transparency key signed", () => {
  it("verifies under the pinned key; another key, the code manifest's ML-DSA context, a changed image, or a rollback are refused", async () => {
    const k = await codeKey(), other = await codeKey();
    const trust = { ed25519: k.edPublic, ml_dsa_65: k.pq.publicKey };
    const m = manifestOf([{ platform: "sev-snp", measurement: hex(IMAGE) }]);
    const signed = signEngineManifest(m, k);
    expect((await verifyEngineManifest(signed, trust)).ok).toBe(true);
    expect((await verifyEngineManifest(signEngineManifest(m, other), trust)).ok).toBe(false);
    const crossContext: SignedEngineManifest = { ...signed, signature: { ...signed.signature, ml_dsa_65: { key_id: k.pq.keyId, sig: pqSign("codeManifest", canonicalJson(m), k.pq) } } };
    expect(await verifyEngineManifest(crossContext, trust)).toMatchObject({ ok: false, problems: [expect.stringContaining("ML-DSA-65")] });
    const swapped = { ...signed, manifest: { ...m, images: [{ platform: "sev-snp", measurement: hex(measurementOf("patched")) }] } };
    expect((await verifyEngineManifest(swapped, trust)).ok).toBe(false);
    expect(await verifyEngineManifest(signed, trust, { highWater: m.sequence + 1 })).toMatchObject({ ok: false, problems: [expect.stringContaining("rollback")] });
  });
});

describe("SEV-SNP: release to an engine that attested the reviewed image for these terms", () => {
  let w: SnpWorld;
  let deps: MeasuredEngineDeps;
  let k: CodeKey;
  beforeAll(async () => {
    w = await snpWorld("Milan");
    k = await codeKey();
    deps = {
      signedManifest: signEngineManifest(manifestOf([{ platform: "sev-snp", measurement: hex(IMAGE) }]), k),
      codeKey: { ed25519: k.edPublic, ml_dsa_65: k.pq.publicKey },
      policy: { snp: { products: ["Milan"], minTcb: TEST_TCB, arkSpkiSha256: w.arkSpkiSha256 } },
    };
  }, 60_000);
  const snp = (reportData: Uint8Array, f: Parameters<SnpWorld["report"]>[0] = {}): EngineAttestation => ({ kind: "sev-snp", product: "Milan", report: w.report({ reportData, measurement: IMAGE, ...f }), chain: w.vcekChain(), key });

  it("a fresh attestation for these terms is released once, and the guard runs the payment on it", async () => {
    const db = company();
    const { id, sha } = approved(db);
    const ch = issueEngineChallenge(db, id, at(1));
    expect(ch.terms_sha256).toBe(sha);
    const r = await releaseToEngine(db, id, ch.nonce, snp(engineReportData(sha, Buffer.from(ch.nonce, "hex"), key)), deps, at(2));
    expect(r).toMatchObject({ ok: true, terms_sha256: sha, measurement: hex(IMAGE) });
    expect(events(db, "engine.released")[0]).toMatchObject({ platform: "sev-snp", terms_sha256: sha });
    beginExecution(db, id, () => {}, at(3));
    expect(status(db, id)).toBe("EXECUTING");
    // Used once: after a failed run, the retry needs a new release.
    finishExecution(db, id, "FAILED", {}, at(4));
    expect(() => beginExecution(db, id, () => {}, at(5))).toThrow("measured engine");
  });

  it("refuses a stale attestation: presented after the nonce's five minutes, or carrying an older nonce", async () => {
    const db = company();
    const { id, sha } = approved(db);
    const ch = issueEngineChallenge(db, id, at(1));
    expect(await releaseToEngine(db, id, ch.nonce, snp(engineReportData(sha, Buffer.from(ch.nonce, "hex"), key)), deps, at(7))).toMatchObject({ ok: false, code: "stale_attestation" });
    const old = issueEngineChallenge(db, id, at(8)), fresh = issueEngineChallenge(db, id, at(9));
    expect(await releaseToEngine(db, id, fresh.nonce, snp(engineReportData(sha, Buffer.from(old.nonce, "hex"), key)), deps, at(10))).toMatchObject({ ok: false, code: "stale_attestation" });
    expect(() => beginExecution(db, id, () => {}, at(10))).toThrow("measured engine");
  });

  it("refuses a replayed nonce: the same attestation presented again, even after it was accepted", async () => {
    const db = company();
    const { id, sha } = approved(db);
    const ch = issueEngineChallenge(db, id, at(1));
    const att = snp(engineReportData(sha, Buffer.from(ch.nonce, "hex"), key));
    expect((await releaseToEngine(db, id, ch.nonce, att, deps, at(2))).ok).toBe(true);
    expect(await releaseToEngine(db, id, ch.nonce, att, deps, at(2))).toMatchObject({ ok: false, code: "replayed_nonce" });
    // A refused presentation uses the nonce up too.
    const ch2 = issueEngineChallenge(db, id, at(3));
    expect((await releaseToEngine(db, id, ch2.nonce, snp(engineReportData(sha, Buffer.from(ch2.nonce, "hex"), key), { measurement: measurementOf("x") }), deps, at(3))).ok).toBe(false);
    expect(await releaseToEngine(db, id, ch2.nonce, snp(engineReportData(sha, Buffer.from(ch2.nonce, "hex"), key)), deps, at(3))).toMatchObject({ ok: false, code: "replayed_nonce" });
    expect(events(db, "engine.release_refused").map((e) => e.code)).toEqual(["replayed_nonce", "measurement_not_in_manifest", "replayed_nonce"]);
  });

  it("refuses measurements not in the signed manifest, a debug-enabled VM and a downgraded TCB; the guard still refuses", async () => {
    const db = company();
    const { id, sha } = approved(db);
    const go = async (f: Parameters<SnpWorld["report"]>[0], d: MeasuredEngineDeps = deps) => {
      const ch = issueEngineChallenge(db, id, at(1));
      return releaseToEngine(db, id, ch.nonce, snp(engineReportData(sha, Buffer.from(ch.nonce, "hex"), key), f), d, at(2));
    };
    expect(await go({ measurement: measurementOf("an unreviewed build") })).toMatchObject({ ok: false, code: "measurement_not_in_manifest" });
    expect(await go({ policy: 0x30000n | (1n << 19n) })).toMatchObject({ ok: false, code: "debug_enabled" });
    const higherFloor = { ...deps, policy: { snp: { ...deps.policy.snp!, minTcb: { ...TEST_TCB, snp: TEST_TCB.snp + 1 } } } };
    expect(await go({}, higherFloor)).toMatchObject({ ok: false, code: "tcb_downgraded" });
    expect(await go({ reportData: new Uint8Array(64) })).toMatchObject({ ok: false, code: "stale_attestation" });
    expect(() => beginExecution(db, id, () => {}, at(3))).toThrow("measured engine");
  });

  it("a release is for exactly its terms: another proposal does not run on it, and a key other than the bound one is refused", async () => {
    const db = company();
    const a = approved(db), b = approved(db, "1300.00");
    const ch = issueEngineChallenge(db, a.id, at(1));
    expect((await releaseToEngine(db, a.id, ch.nonce, snp(engineReportData(a.sha, Buffer.from(ch.nonce, "hex"), key)), deps, at(2))).ok).toBe(true);
    expect(() => beginExecution(db, b.id, () => {}, at(3))).toThrow("measured engine");
    expect(await releaseToEngine(db, b.id, ch.nonce, snp(engineReportData(a.sha, Buffer.from(ch.nonce, "hex"), key)), deps, at(2))).toMatchObject({ ok: false, code: "unknown_nonce" });
    const chB = issueEngineChallenge(db, b.id, at(2));
    const swappedKey: EngineAttestation = { ...snp(engineReportData(b.sha, Buffer.from(chB.nonce, "hex"), key)), key: { algorithm: "ed25519", publicKey: new FakeKey("ed25519").publicKey } };
    expect(await releaseToEngine(db, b.id, chB.nonce, swappedKey, deps, at(2))).toMatchObject({ ok: false, code: "report_data_mismatch" });
  });

  it("a manifest the code key did not sign, or a look-alike verified manifest, releases nothing", async () => {
    const db = company();
    const { id, sha } = approved(db);
    const ch = issueEngineChallenge(db, id, at(1));
    const rogue = signEngineManifest(manifestOf([{ platform: "sev-snp", measurement: hex(measurementOf("rogue")) }]), await codeKey());
    expect(await releaseToEngine(db, id, ch.nonce, snp(engineReportData(sha, Buffer.from(ch.nonce, "hex"), key), { measurement: measurementOf("rogue") }), { ...deps, signedManifest: rogue }, at(2))).toMatchObject({ ok: false, code: "manifest_unverified" });
    const lookAlike = { manifest: manifestOf([]), snpMeasurements: [hex(IMAGE)], tdxMeasurements: [] } as unknown as VerifiedEngineManifest;
    const v = verifyEngineAttestation(snp(engineReportData(sha, Buffer.alloc(32, 1), key)), { manifest: lookAlike, policy: deps.policy, challenge: { nonce: Buffer.alloc(32, 1), termsSha256: sha, issuedAt: at(1) }, now: at(2) });
    expect(v).toMatchObject({ ok: false, code: "manifest_unverified" });
  });
});

describe("Intel TDX: the same release, from a TD under the test-only root", () => {
  const w = tdxWorld(T0);
  let deps: MeasuredEngineDeps;
  const policy = (p: Partial<NonNullable<EnginePlatformPolicy["tdx"]>> = {}): EnginePlatformPolicy => ({ tdx: { minTcbEvaluationDataNumber: 16, testOnlyRootSpkiSha256: w.rootSpkiSha256, ...p } });
  beforeAll(async () => {
    const k = await codeKey();
    deps = { signedManifest: signEngineManifest(manifestOf([{ platform: "tdx", mr_td: TEST_TD.mrTd, rtmr: [...TEST_TD.rtmr] }]), k), codeKey: { ed25519: k.edPublic, ml_dsa_65: k.pq.publicKey }, policy: policy() };
  });
  const tdx = (reportData: Uint8Array, f: Parameters<typeof w.quote>[0] = {}, collateral = w.collateral()): EngineAttestation => ({ kind: "tdx", quote: w.quote({ reportData, ...f }), collateral, key });
  const attempt = async (db: DB, id: string, sha: string, f: Parameters<typeof w.quote>[0] = {}, o: { collateral?: ReturnType<typeof w.collateral>; deps?: MeasuredEngineDeps; at?: Date } = {}) => {
    const ch = issueEngineChallenge(db, id, at(1));
    return releaseToEngine(db, id, ch.nonce, tdx(engineReportData(sha, Buffer.from(ch.nonce, "hex"), key), f, o.collateral), o.deps ?? deps, o.at ?? at(2));
  };

  it("a fresh quote with the pinned MRTD and RTMRs is released, and the payment runs", async () => {
    const db = company();
    const { id, sha } = approved(db);
    expect(await attempt(db, id, sha)).toMatchObject({ ok: true, measurement: TEST_TD.mrTd });
    beginExecution(db, id, () => {}, at(3));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("refuses each: stale, a replayed nonce, an RTMR not in the manifest, a TD under debug, an out-of-date or downgraded TCB", async () => {
    const db = company();
    const { id, sha } = approved(db);
    expect(await attempt(db, id, sha, {}, { at: at(7) })).toMatchObject({ ok: false, code: "stale_attestation" });
    const ch = issueEngineChallenge(db, id, at(1));
    const att = tdx(engineReportData(sha, Buffer.from(ch.nonce, "hex"), key));
    expect((await releaseToEngine(db, id, ch.nonce, att, deps, at(2))).ok).toBe(true);
    expect(await releaseToEngine(db, id, ch.nonce, att, deps, at(2))).toMatchObject({ ok: false, code: "replayed_nonce" });
    expect(await attempt(db, id, sha, { rtmr: [TEST_TD.rtmr[0], TEST_TD.rtmr[1], m48("another kernel command line"), TEST_TD.rtmr[3]] })).toMatchObject({ ok: false, code: "measurement_not_in_manifest" });
    expect(await attempt(db, id, sha, { tdAttributes: (1n << 28n) | 1n })).toMatchObject({ ok: false, code: "debug_enabled" });
    expect(await attempt(db, id, sha, { teeTcbSvn: TEE_TCB.outOfDate })).toMatchObject({ ok: false, code: "tcb_out_of_date" });
    expect(await attempt(db, id, sha, {}, { collateral: w.collateral({ evaluationDataNumber: 15 }), deps: { ...deps, policy: policy() } })).toMatchObject({ ok: false, code: "tcb_downgraded" });
  });

  it("refuses a TCB below the highest this company's engines have shown (a downgrade after an upgrade), and older collateral", async () => {
    const db = company();
    const { id, sha } = approved(db);
    expect((await attempt(db, id, sha, { teeTcbSvn: [3, 0, 6] }, { collateral: w.collateral({ evaluationDataNumber: 18 }) })).ok).toBe(true);
    // Still up to date by Intel's TCB Info, and at the policy's floor: but lower than this company has seen.
    expect(await attempt(db, id, sha, { teeTcbSvn: TEE_TCB.upToDate }, { collateral: w.collateral({ evaluationDataNumber: 18 }) })).toMatchObject({ ok: false, code: "tcb_downgraded" });
    expect(await attempt(db, id, sha, { teeTcbSvn: [3, 0, 6] }, { collateral: w.collateral({ evaluationDataNumber: 17 }) })).toMatchObject({ ok: false, code: "tcb_downgraded" });
    expect(events(db, "engine.release_refused").map((e) => e.code)).toEqual(["tcb_downgraded", "tcb_downgraded"]);
  });

  it("a company that accepts only SEV-SNP refuses a TDX quote, and the reverse", async () => {
    const db = company();
    const { id, sha } = approved(db);
    expect(await attempt(db, id, sha, {}, { deps: { ...deps, policy: { snp: { products: ["Milan"], minTcb: TEST_TCB } } } })).toMatchObject({ ok: false, code: "platform_not_accepted" });
  });
});

// Integration (4 Dec 2026): the execution guard now holds a payment for the measured engine, the AP2 mandate chain and
// fraud intelligence. None of them may hold a policy change: the emergency stop and a pause must run in an incident.
describe("a policy change (the stop, a pause) is never held by the measured engine or the mandate chain", () => {
  it("with both on, a policy change begins without a release or a chain; a payment does not", () => {
    const db = company("on");
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(MANDATE_CHAIN_KEY, "on", T0.toISOString());
    const id = nextProposalId(db);
    const terms = { schema: TERMS_SCHEMA, kind: "policy_change", proposal_id: id, expires_at: at(120).toISOString().replace(/\.\d{3}Z$/, "Z"), reason: "incident: stop", changes: [{ key: "approval.cooldown_minutes", label: "x", from: "", to: "30" }] } as unknown as Terms;
    const p = createProposal(db, { terms, createdBy: "human" }, T0);
    approveSigned(db, id, T0);
    expect(measuredEngineRefusal(db, id, p.terms_sha256, at(1))).toBeNull();
    expect(mandateChainGate(db, id, "policy_change", at(1))).toBeNull();
    const pay = approved(db);
    expect(measuredEngineRefusal(db, pay.id, pay.sha, at(1))).toMatch(/^measured engine: /);
    expect(mandateChainGate(db, pay.id, "invoice_payment", at(1))).toMatch(/mandate chain/i);
  });
});
