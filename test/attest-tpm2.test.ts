// Remote attestation of a Purser OS laptop (src/attest/tpm2.ts, src/attest/deviceAttestation.ts) and a lost laptop's
// revocation (src/notary/revocation.ts; docs/security/purser-os-hardening.md, 7 and 10). A quote recorded from a
// software TPM (swtpm 0.8, test/fixtures/tpm2/: an RSA EK, a restricted RSA AK, a quote over sha256:0,2,7,11 with a
// random nonce) is checked offline; with swtpm installed, credential activation runs against a live software TPM too.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { afterAll, describe, expect, it } from "vitest";
import { attestDevice, checkActivation, ekBindingRefusal, enrolChallenge, enrolledPolicy, mayCoSign, policyId, reenrolChallenge, type DevicePolicy } from "../src/attest/deviceAttestation.js";
import { makeCredential, parsePublic, pcrValuesFromRead, policyPcrDigest, replayIma, Tpm2Error, TPM_ALG, verifyQuote } from "../src/attest/tpm2.js";
import { certDer, ephemeralCert } from "../notary/src/selfCert.js";
import type { NotarySetting } from "../src/notary/guard.js";
import { acceptLostReport, countedWithRevocations, lostChallengeOf, lostReportHash, refusedDevice, revokedSets, verifyLostNotice, type LostReport } from "../src/notary/revocation.js";
import type { PasskeyRow } from "../src/passkey/ledger.js";
import { challengeFor, verifyStoredSignature } from "../src/passkey/storedSignature.js";
import { verifyApprovalSignature } from "../src/passkey/webauthn.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { cosign } from "../notary/src/cosign.js";
import { loadOrCreateKeys } from "../notary/src/keys.js";
import { pinOf } from "./support/notaryWorld.js";

const fx = (f: string) => readFileSync(new URL(`fixtures/tpm2/${f}`, import.meta.url));
const NONCE = Buffer.from(fx("nonce.hex").toString().trim(), "hex");
const ZERO = Buffer.alloc(32);
const NOW = new Date("2026-12-04T12:00:00Z");
const temps: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), "purser-attest-")); temps.push(d); return d; };
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
const code = (f: () => unknown) => { try { f(); return "accepted"; } catch (e) { return e instanceof Tpm2Error ? e.code : `threw ${String(e)}`; } };

const ak = parsePublic(fx("ak.pub"));
const values = (pcrs: Buffer = fx("pcrs.bin")) => new Map([[TPM_ALG.SHA256, new Map([0, 2, 7, 11].map((p, i) => [p, pcrs.subarray(i * 32, (i + 1) * 32)] as const))]]);
const evidence = (o: Partial<Record<"attest" | "signature" | "ak_public", Buffer>> & { pcrs?: Record<string, string> } = {}) => ({
  ak_public: (o.ak_public ?? fx("ak.pub")).toString("base64"), attest: (o.attest ?? fx("attest.bin")).toString("base64"), signature: (o.signature ?? fx("sig.bin")).toString("base64"),
  pcrs: o.pcrs ?? Object.fromEntries([0, 2, 7, 11].map((p, i) => [String(p), fx("pcrs.bin").subarray(i * 32, (i + 1) * 32).toString("hex")])),
});
const policy = (over: Partial<DevicePolicy> = {}): DevicePolicy => ({
  schema: "purser.device-attestation-policy/v1", device: "purser-n2-thinkpad", ak_name: ak.name.toString("hex"),
  pcrs: { 0: [ZERO.toString("hex")], 2: [ZERO.toString("hex")], 7: [ZERO.toString("hex")] },
  pcr11_policies: [policyPcrDigest([11], new Map([[11, ZERO]])).toString("hex")], max_age_seconds: 900, ...over,
});

describe("the TPM2 quote verifier (a quote recorded from swtpm)", () => {
  it("parses the AK: a restricted RSA-2048 signing key made in the TPM, with its Name", () => {
    expect(ak).toMatchObject({ type: "rsa", rsaBits: 2048, nameAlg: TPM_ALG.SHA256 });
    expect(ak.name.toString("hex")).toBe(fx("ak.name").toString("hex"));
  });
  it("verifies: the signature, the nonce, and the PCR values hashed to the signed digest", () => {
    const q = verifyQuote({ attest: fx("attest.bin"), signature: fx("sig.bin"), ak, nonce: NONCE, pcrValues: values() });
    expect(q.attest.selection).toEqual([{ hash: TPM_ALG.SHA256, pcrs: [0, 2, 7, 11] }]);
  });
  it("refuses another nonce (a replay), a changed PCR value, a changed signature or quote byte, and a non-AK key", () => {
    expect(code(() => verifyQuote({ attest: fx("attest.bin"), signature: fx("sig.bin"), ak, nonce: Buffer.alloc(32, 1), pcrValues: values() }))).toBe("nonce_mismatch");
    const pcrs = Buffer.from(fx("pcrs.bin")); pcrs[40]! ^= 1;
    expect(code(() => verifyQuote({ attest: fx("attest.bin"), signature: fx("sig.bin"), ak, nonce: NONCE, pcrValues: values(pcrs) }))).toBe("pcr_digest_mismatch");
    const sig = Buffer.from(fx("sig.bin")); sig[20]! ^= 1;
    expect(code(() => verifyQuote({ attest: fx("attest.bin"), signature: sig, ak, nonce: NONCE, pcrValues: values() }))).toBe("bad_signature");
    const att = Buffer.from(fx("attest.bin")); att[att.length - 5]! ^= 1;
    expect(code(() => verifyQuote({ attest: att, signature: fx("sig.bin"), ak, nonce: NONCE, pcrValues: values() }))).toBe("bad_signature");
    const notQuote = Buffer.from(fx("attest.bin")); notQuote.writeUInt32BE(0x12345678, 0);
    expect(code(() => verifyQuote({ attest: notQuote, signature: fx("sig.bin"), ak, nonce: NONCE, pcrValues: values() }))).toBe("not_a_quote");
    expect(code(() => verifyQuote({ attest: fx("attest.bin"), signature: fx("sig.bin"), ak: parsePublic(fx("ek.tss")), nonce: NONCE, pcrValues: values() }))).toBe("weak_key");
  });
});

describe("the device policy's boot event log (P05-009, src/attest/eventLog.ts)", () => {
  const app = "ab".repeat(32);
  it("a required log that is not sent is refused; a sent log that does not replay to the quoted PCRs is refused", () => {
    expect(attestDevice(evidence(), policy({ boot_log: { required: true, applications: [app] } }), NONCE, NOW)).toMatchObject({ ok: false, code: "boot_log_missing" });
    // The swtpm quote holds PCR 0, 2 and 7 at zero: no event log replays to that, and PCR 4 is not even quoted.
    const someLog = Buffer.concat([Buffer.alloc(8), Buffer.alloc(20), Buffer.from([16, 0, 0, 0]), Buffer.from("Spec ID Event03\0", "latin1")]).toString("base64");
    expect(attestDevice({ ...evidence(), boot_log: someLog }, policy({ boot_log: { required: true, applications: [app] } }), NONCE, NOW)).toMatchObject({ ok: false, code: "boot_log_mismatch" });
    // Without a boot_log policy the evidence is as before.
    expect(attestDevice(evidence(), policy(), NONCE, NOW)).toMatchObject({ ok: true });
  });
});

describe("the device policy N1 and Purser Cloud pin", () => {
  it("accepts the laptop whose quote matches: firmware PCRs, and PCR 11 by a blessed release's signed policy digest", () => {
    expect(attestDevice(evidence(), policy(), NONCE, NOW)).toMatchObject({ ok: true, device: "purser-n2-thinkpad", ima_files: 0 });
  });
  it("refuses a changed firmware PCR, an unblessed PCR 11, another AK, a PCR left out, and evidence that is not evidence", () => {
    expect(attestDevice(evidence(), policy({ pcrs: { 0: [ZERO.toString("hex")], 2: [ZERO.toString("hex")], 7: ["11".repeat(32)] } }), NONCE, NOW)).toMatchObject({ ok: false, code: "pcr_not_allowed" });
    expect(attestDevice(evidence(), policy({ pcr11_policies: ["22".repeat(32)] }), NONCE, NOW)).toMatchObject({ ok: false, code: "pcr11_not_blessed" });
    expect(attestDevice(evidence(), policy({ ak_name: `000b${"33".repeat(32)}` }), NONCE, NOW)).toMatchObject({ ok: false, code: "unknown_ak" });
    expect(attestDevice(evidence(), policy({ pcrs: { 0: [ZERO.toString("hex")], 1: [ZERO.toString("hex")], 2: [ZERO.toString("hex")], 7: [ZERO.toString("hex")] } }), NONCE, NOW)).toMatchObject({ ok: false, code: "pcr_missing" });
    expect(attestDevice(evidence(), policy(), Buffer.alloc(32, 9), NOW)).toMatchObject({ ok: false, code: "quote" });
    expect(attestDevice({ ...evidence(), approve: true }, policy(), NONCE, NOW)).toMatchObject({ ok: false, code: "bad_evidence" });
  });
  it("IMA: the list is replayed into PCR 10 (a violation extends all-ones), and every file must be on the allowlist", () => {
    const th = (s: string) => createHash("sha256").update(s).digest("hex");
    const list = [`10 ${th("a")} ima-ng sha256:${th("boot")} boot_aggregate`, `10 ${th("b")} ima-ng sha256:${th("node")} /usr/bin/node`, `10 ${"0".repeat(64)} ima-ng sha256:${th("x")} /tmp/x`].join("\n");
    let pcr = Buffer.alloc(32);
    for (const t of [th("a"), th("b")]) pcr = createHash("sha256").update(pcr).update(Buffer.from(t, "hex")).digest();
    pcr = createHash("sha256").update(pcr).update(Buffer.alloc(32, 0xff)).digest();
    expect(replayIma(list).pcr10.equals(pcr)).toBe(true);
    expect(code(() => replayIma("10 zz ima-ng"))).toBe("malformed");
  });
  it("N1 co-signs only for a recent, passing attestation of a laptop not reported lost", () => {
    const ok = attestDevice(evidence(), policy(), NONCE, NOW);
    expect(mayCoSign(ok, policy(), new Date(NOW.getTime() + 60_000))).toEqual({ ok: true });
    expect(mayCoSign(ok, policy(), new Date(NOW.getTime() + 901_000))).toMatchObject({ ok: false });
    expect(mayCoSign(null, policy(), NOW)).toMatchObject({ ok: false });
    expect(mayCoSign({ ok: false, code: "pcr_not_allowed", reason: "x" }, policy(), NOW)).toMatchObject({ ok: false });
    expect(mayCoSign(ok, policy(), NOW, { reportedLost: true })).toMatchObject({ ok: false, reason: expect.stringContaining("reported lost") });
  });
});

const hasSwtpm = spawnSync("sh", ["-c", "command -v swtpm && command -v tpm2_activatecredential"]).status === 0;
describe.skipIf(!hasSwtpm)("credential activation against a live software TPM: the AK is bound to the EK", () => {
  it("only the TPM holding the EK recovers the secret, and only for that AK", () => {
    const dir = temp();
    const port = 26000 + Math.floor(Math.random() * 2000);
    execFileSync("swtpm", ["socket", "--tpm2", "--tpmstate", `dir=${dir}`, "--server", `type=tcp,port=${port}`, "--ctrl", `type=tcp,port=${port + 1}`, "--flags", "not-need-init,startup-clear", "--daemon", "--pid", `file=${dir}/pid`]);
    const env = { ...process.env, TPM2TOOLS_TCTI: `swtpm:port=${port}` };
    const t = (...a: string[]) => { const r = spawnSync(a[0]!, a.slice(1), { cwd: dir, env, encoding: "utf8" }); spawnSync("tpm2_flushcontext", ["-t"], { env }); spawnSync("tpm2_flushcontext", ["-s"], { env }); if (r.status !== 0) throw new Error(`${a.join(" ")}: ${r.stderr}`); return r.stdout; };
    try {
      t("tpm2_createek", "-c", "ek.ctx", "-G", "rsa", "-u", "ek.pub");
      t("tpm2_readpublic", "-c", "ek.ctx", "-f", "tss", "-o", "ek.tss");
      t("tpm2_createak", "-C", "ek.ctx", "-c", "ak.ctx", "-G", "rsa", "-g", "sha256", "-s", "rsassa", "-u", "ak.pub", "-n", "ak.name", "-f", "tss");
      const ek = parsePublic(readFileSync(join(dir, "ek.tss")));
      const akLive = parsePublic(readFileSync(join(dir, "ak.pub")));
      const secret = Buffer.from("purser attestation enrolment 32b");
      writeFileSync(join(dir, "cred.bin"), makeCredential(ek, akLive.name, secret).tpm2toolsFile);
      const r = spawnSync("bash", ["-c", "tpm2_startauthsession --policy-session -S s.ctx && tpm2_policysecret -S s.ctx -c e >/dev/null && tpm2_activatecredential -c ak.ctx -C ek.ctx -i cred.bin -o secret.out -P session:s.ctx && tpm2_flushcontext s.ctx"], { cwd: dir, env, encoding: "utf8" });
      expect(r.status, r.stderr).toBe(0);
      expect(checkActivation(secret, readFileSync(join(dir, "secret.out")))).toBe(true);
      // The same credential made for another AK's Name does not activate.
      spawnSync("tpm2_flushcontext", ["-t"], { env }); spawnSync("tpm2_flushcontext", ["-s"], { env });
      writeFileSync(join(dir, "cred2.bin"), makeCredential(ek, Buffer.concat([Buffer.from([0, 0x0b]), Buffer.alloc(32, 7)]), secret).tpm2toolsFile);
      const bad = spawnSync("bash", ["-c", "tpm2_startauthsession --policy-session -S s2.ctx && tpm2_policysecret -S s2.ctx -c e >/dev/null && tpm2_activatecredential -c ak.ctx -C ek.ctx -i cred2.bin -o secret2.out -P session:s2.ctx"], { cwd: dir, env, encoding: "utf8" });
      expect(bad.status).not.toBe(0);
    } finally {
      try { process.kill(Number(readFileSync(join(dir, "pid"), "utf8"))); } catch { /* gone */ }
    }
  });
});

// =====================================================================================================================
const RP = "purser.example", ORIGIN = `https://${RP}`;
function pinned(a: FakeAuthenticator): PasskeyRow {
  const reg = a.register({ challenge: "x", origin: ORIGIN, rpId: RP });
  const att = isoCBOR.decodeFirst<Map<string, Uint8Array>>(new Uint8Array(Buffer.from(reg.response.attestationObject, "base64url")));
  const auth = Buffer.from(att.get("authData")!);
  return { credential_id: a.credentialId, public_key: Buffer.from(auth.subarray(55 + auth.readUInt16BE(53))).toString("base64url"), counter: 0, transports: null, rp_id: RP, origin: ORIGIN, label: "owner", aaguid: null, registration_json: "{}", enrolled_at: "2026-11-01T10:00:00Z", status: "ACTIVE" };
}

describe("a lost or stolen laptop", () => {
  const owner = new FakeAuthenticator(), thief = new FakeAuthenticator();
  const ownerKey = pinned(owner);
  const n1 = loadOrCreateKeys(temp()).keys, n2 = loadOrCreateKeys(temp()).keys, n3 = loadOrCreateKeys(temp()).keys;
  const report: LostReport = { schema: "purser/device-lost/v1", company: "northwind", device: "purser-n2-thinkpad", reported_at: "2026-12-04T11:00:00Z", revoke: { notary_key_ids: [pinOf(n2).key_id], vault_key_ids: ["ab".repeat(8)] }, wipe: true };
  const NONCE_L = Buffer.alloc(32, 4).toString("base64url");
  const sign = (a: FakeAuthenticator, r: LostReport) => a.sign({ challenge: lostChallengeOf(lostReportHash(r), NONCE_L), origin: ORIGIN, rpId: RP, counter: 3 });

  it("revocation needs the owner's passkey over the exact report", async () => {
    const ok = await acceptLostReport(report, sign(owner, report), [ownerKey], NONCE_L);
    expect(ok).toMatchObject({ ok: true, revocations: [{ key_id: pinOf(n2).key_id, kind: "notary" }, { kind: "vault" }] });
    expect(await acceptLostReport(report, sign(thief, report), [ownerKey], NONCE_L)).toMatchObject({ ok: false, reason: expect.stringContaining("not signed by an enrolled owner passkey") });
    const other = { ...report, revoke: { ...report.revoke, notary_key_ids: [pinOf(n1).key_id] } };
    expect(await acceptLostReport(other, sign(owner, report), [ownerKey], NONCE_L)).toMatchObject({ ok: false });
    expect(await acceptLostReport({ ...report, extra: 1 }, sign(owner, report), [ownerKey], NONCE_L)).toMatchObject({ ok: false });
    expect(await acceptLostReport(report, sign(owner, report), [{ ...ownerKey, status: "REVOKED" }], NONCE_L)).toMatchObject({ ok: false });
    // Its own domain, both ways: an approval-domain signature over the report's hash is no report, and a report's
    // signature is no approval of terms that would hash the same.
    const approvalSig = owner.sign({ challenge: challengeFor(lostReportHash(report)), origin: ORIGIN, rpId: RP, counter: 4 });
    expect(await acceptLostReport(report, approvalSig, [ownerKey], NONCE_L)).toMatchObject({ ok: false });
    expect(verifyLostNotice(report, approvalSig, [ownerKey], "purser-n2-thinkpad", NONCE_L)).toMatchObject({ ok: false });
    expect(await verifyApprovalSignature(sign(owner, report), lostReportHash(report), ownerKey, 0)).toMatchObject({ ok: false });
    expect(verifyStoredSignature(sign(owner, report), lostReportHash(report), ownerKey)).toMatchObject({ ok: false });
    expect(lostChallengeOf(lostReportHash(report), NONCE_L)).not.toBe(challengeFor(lostReportHash(report)));
    // A report's hash is never a payment's: the domain tag comes first.
    expect(lostReportHash(report)).not.toBe(createHash("sha256").update(JSON.stringify(report)).digest("hex"));
  });

  it("a revoked N2 is refused by the quorum, and its laptop's attestation from then on", async () => {
    const ok = await acceptLostReport(report, sign(owner, report), [ownerKey], NONCE_L);
    if (!ok.ok) throw new Error("setup");
    const pin = (name: string, k: typeof n1) => ({ name, ...pinOf(k), online: "yes" as const });
    const s = { company: "northwind", policySha256: "cd".repeat(32), doc: { policy: { currency: "EUR" }, quorum: { notaries: [pin("N1", n1), pin("N2", n2), pin("N3", n3)], tiers: [] } } } as unknown as NotarySetting;
    const tier = { above: "0.00", k: "2" as const, from: ["N1", "N2", "N3"] };
    const expected = { terms_sha256: "ef".repeat(32), request_id: "req-1", expires_at: "2026-12-05T00:00:00Z" };
    const at = "2026-12-04T11:30:00Z";
    const stored = [n1, n2].map((k) => JSON.stringify(cosign(k, expected.terms_sha256, s.policySha256, expected.request_id, at)));
    // The key log's view (src/notary/revocation.ts revokedSets): the revoked key ids, and the device reported lost.
    const { keys: revoked, devices } = revokedSets(ok.revocations);
    expect([...devices]).toEqual(["purser-n2-thinkpad"]);
    expect(revoked.has(pinOf(n2).key_id) && !revoked.has(pinOf(n1).key_id)).toBe(true);
    const before = countedWithRevocations(s, stored, tier, expected, NOW, new Set());
    expect([...before.names].sort()).toEqual(["N1", "N2"]);
    const after = countedWithRevocations(s, stored, tier, expected, NOW, revoked);
    expect([...after.names]).toEqual(["N1"]);
    expect(after.problem).toMatch(/N2's key .* was revoked/);
    expect(refusedDevice("purser-n2-thinkpad", ok.revocations)).toBe(true);
    expect(refusedDevice("another-laptop", ok.revocations)).toBe(false);
  });

  it("the laptop, back online, checks the report itself and wipes its sealed vault keys", () => {
    const a = sign(owner, report);
    expect(verifyLostNotice(report, a, [ownerKey], "purser-n2-thinkpad", NONCE_L)).toMatchObject({ ok: true });
    expect(verifyLostNotice(report, a, [ownerKey], "purser-n2-thinkpad", Buffer.alloc(32, 5).toString("base64url"))).toMatchObject({ ok: false });
    expect(verifyLostNotice(report, a, [ownerKey], "another-laptop", NONCE_L)).toMatchObject({ ok: false });
    expect(verifyLostNotice(report, sign(thief, report), [ownerKey], "purser-n2-thinkpad", NONCE_L)).toMatchObject({ ok: false });
    const root = temp(), bin = temp(), log = join(temp(), "calls");
    mkdirSync(join(root, "usr/lib/purser/duress"), { recursive: true }); mkdirSync(join(root, "var/lib/purser/vault"), { recursive: true });
    writeFileSync(join(root, "usr/lib/purser/duress/targets.conf"), readFileSync("appliance/hardening/mkosi.extra/usr/lib/purser/duress/targets.conf"));
    writeFileSync(join(root, "var/lib/purser/vault/approval.sealed"), "sealed");
    writeFileSync(join(bin, "tpm2_clear"), `#!/bin/sh\necho "tpm2_clear $*" >> ${log}\n`); chmodSync(join(bin, "tpm2_clear"), 0o755);
    const r = spawnSync("bash", ["appliance/hardening/mkosi.extra/usr/libexec/purser/purser-lost-wipe"], { encoding: "utf8", env: { ...process.env, PURSER_DURESS_ROOT: root, PURSER_DURESS_PATH: `${bin}:/usr/bin:/bin` } });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(log, "utf8")).toBe("tpm2_clear -c l\n");
    expect(existsSync(join(root, "var/lib/purser/vault/approval.sealed"))).toBe(false);
  });
});

describe("enrolment and the policy's id", () => {
  it("reads tpm2_pcrread -o's values in index order, and refuses the wrong length", () => {
    expect(pcrValuesFromRead(fx("pcrs.bin"), TPM_ALG.SHA256, [11, 0, 7, 2])).toEqual(values());
    expect(code(() => pcrValuesFromRead(fx("pcrs.bin").subarray(1), TPM_ALG.SHA256, [0, 2, 7, 11]))).toBe("malformed");
  });

  it("gives no enrolment challenge to an EK whose certificate is for another key", () => {
    const other = certDer(ephemeralCert().cert);
    expect(code(() => enrolChallenge({ ekPublic: fx("ek.tss"), ekCertDer: other, ekChainPem: [], ekRootSpkiSha256: [], akPublic: fx("ak.pub"), now: NOW }))).toBe("ek_untrusted");
  });

  it("refuses (P05-033) a re-enrolment from another TPM's EK, without a pinned EK, or of a lost laptop", () => {
    const ekName = parsePublic(fx("ek.tss")).name.toString("hex");
    const other = certDer(ephemeralCert().cert);
    const input = { ekPublic: fx("ek.tss"), ekCertDer: other, ekChainPem: [], ekRootSpkiSha256: [], akPublic: fx("ak.pub"), now: NOW };
    expect(ekBindingRefusal(fx("ek.tss"), policy({ ek_name: `000b${"7".repeat(64)}` }))).toMatch(/not the TPM .* enrolled with/);
    expect(ekBindingRefusal(fx("ek.tss"), policy())).toMatch(/pins no EK/);
    expect(ekBindingRefusal(fx("ek.tss"), policy({ ek_name: ekName }), { reportedLost: true })).toMatch(/reported lost/);
    expect(ekBindingRefusal(fx("ak.pub").subarray(0, 4), policy({ ek_name: ekName }))).toMatch(/^the EK: /);
    expect(code(() => reenrolChallenge({ ...input, pinned: policy({ ek_name: `000b${"7".repeat(64)}` }) }))).toBe("ek_untrusted");
    expect(() => reenrolChallenge({ ...input, pinned: policy({ ek_name: `000b${"7".repeat(64)}` }) })).toThrow(/not the TPM/);
    // The same EK passes the binding and reaches the certificate check (here: a certificate for another key).
    expect(ekBindingRefusal(fx("ek.tss"), policy({ ek_name: ekName }))).toBeNull();
    expect(() => reenrolChallenge({ ...input, pinned: policy({ ek_name: ekName }) })).toThrow(/certificate is for another key/);
  });

  it("the enrolment's policy carries the verifier's own AK and EK names; a policy that does not hold is refused", () => {
    const ch = { akName: parsePublic(fx("ak.pub")).name.toString("hex"), ekName: parsePublic(fx("ek.tss")).name.toString("hex") };
    const rest = { device: "purser-n2-thinkpad", pcrs: { 0: [ZERO.toString("hex")] }, pcr11_policies: ["ab".repeat(32)], max_age_seconds: 900 };
    expect(enrolledPolicy(ch, rest)).toMatchObject({ ak_name: ch.akName, ek_name: ch.ekName, schema: "purser.device-attestation-policy/v1" });
    expect(() => enrolledPolicy({ ...ch, ekName: "not-a-name" }, rest)).toThrow();
    expect(() => enrolledPolicy(ch, { ...rest, max_age_seconds: 5 })).toThrow();
  });

  it("names a policy version by its content: the same policy, the same id; one PCR value changed, another", () => {
    expect(policyId(policy())).toBe(policyId(policy()));
    expect(policyId(policy())).toMatch(/^[0-9a-f]{16}$/);
    expect(policyId(policy({ pcrs: { 0: ["11".repeat(32)], 2: [ZERO.toString("hex")], 7: [ZERO.toString("hex")] } }))).not.toBe(policyId(policy()));
  });
});
