// Purser OS follow-ups (docs/security/purser-os-hardening.md, "Follow-ups"): the vault's passkey enrolled through the
// vault, base64url credential ids, N2 inside the vault's image, the lost-laptop report in Purser Cloud and over N1's
// link, attestation on the link and in the Cloud's posture, the DisposableVM PDF reader, the SELinux module, the GDM
// background and the agents hub's side panel. Every item with its refusals. Test money only; no network but loopback.
import { createHash, generateKeyPairSync, sign as cryptoSign, type KeyObject } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { afterAll, describe, expect, it } from "vitest";
import { credentialIdB64u, PromptRequest, VAULT_RP, type PromptRequest as PromptRequestT } from "../appliance/workstation/src/prompt.js";
import { createVault, enrolmentHash, mlDsa65Cose, mlDsa65Spki } from "../appliance/workstation/src/vault.js";
import { API_OPS, parseRequest } from "../appliance/workstation/src/vaultApi.js";
import { handleMessage } from "../appliance/workstation/src/vaultNm.js";
import { n2KeyFiles, writeN2Keys } from "../appliance/workstation/src/vaultN2.js";
import { loadOrCreateKeys, type NotaryKeys } from "../notary/src/keys.js";
import { keySha256 } from "../notary/src/dialout.js";
import { startLinkClient } from "../notary/src/dialoutClient.js";
import { startLinkHub, type PeerAttestation } from "../notary/src/dialoutHub.js";
import { linkCert } from "../notary/src/selfCert.js";
import { linkAttestation } from "../src/attest/linkAttestation.js";
import { linkAttestationFrom } from "../notary/src/linkAttestConfig.js";
import { cosign } from "../notary/src/cosign.js";
import { countedQuorum, recordDeviceAttestation, recordNotaryRevocations, registerDeviceKey, type NotarySetting } from "../src/notary/guard.js";
import { openDb } from "../src/db/open.js";
import { pinOf } from "./support/notaryWorld.js";
import { cloudAssertion, ORIGIN as CLOUD_ORIGIN, RP as CLOUD_RP, stepUpHeaders, testCloud } from "./support/cloud.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { parsePublic, policyPcrDigest } from "../src/attest/tpm2.js";
import type { DevicePolicy } from "../src/attest/deviceAttestation.js";
import { lostChallengeOf, lostReportHash, type LostReport, type Revocation } from "../src/notary/revocation.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { sqliteSql } from "../cloud/src/node.js";
import { deviceRevocations, LOST_REPORT_MAX_AGE_MS, recordLostReport, startLostReport, type OwnerCredential } from "../cloud/src/deviceLost.js";
import { dispvmPdfReader } from "../appliance/hardening/src/dispvmPdfReader.js";
import { pdfText, usePdfReader } from "../src/ap/pdfText.js";
import { LIMITS } from "../appliance/hardening/src/dispvm.js";

const ROOT = process.cwd();
const WS = join(ROOT, "appliance/workstation");
const NOW = Date.parse("2026-12-04T14:08:00Z");
const dirs: string[] = [];
const closers: (() => Promise<void>)[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "purser-osf-")); dirs.push(d); return d; };
afterAll(async () => { for (const c of closers) await c(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 20));
const until = async (f: () => boolean, ms = 8000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 20)); } };

// ---------------------------------------------------------------------------------------------------------------
// 1. Vault enrolment, and base64url credential ids
interface Fido { pem: string; priv: KeyObject; credential_id: string }
function fidoKey(): Fido {
  const k = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return { pem: k.publicKey.export({ type: "spki", format: "pem" }).toString(), priv: k.privateKey, credential_id: Buffer.from("test-credential-0001??>").toString("base64url") };
}
function touchOf(f: Fido, cdhB64: string, o: { rp?: string } = {}) {
  const auth = Buffer.concat([createHash("sha256").update(o.rp ?? VAULT_RP).digest(), Buffer.from([0x01]), Buffer.from([0, 0, 0, 7])]);
  const sig = cryptoSign("sha256", Buffer.concat([auth, Buffer.from(cdhB64, "base64")]), { key: f.priv, dsaEncoding: "der" });
  return { client_data_hash: cdhB64, authenticator_data: auth.toString("base64"), signature: sig.toString("base64") };
}
const pq = ml_dsa65.keygen(new Uint8Array(32).fill(9));
const RP = "cloud.purser.test";
function vaultWith(answer: (r: PromptRequestT, f: Fido) => unknown, o: { publicKey?: Uint8Array | null; sealed?: boolean } = {}) {
  const fido = fidoKey();
  const prompts: PromptRequestT[] = [];
  const vault = createVault({
    config: { rp_id: RP, origin: `https://${RP}`, credential_id: "dmF1bHQtY3JlZGVudGlhbC0wMDE", phrase: ["harbour", "lantern", "cedar"] },
    secretKey: o.sealed ? null : pq.secretKey, publicKey: o.publicKey === undefined ? pq.publicKey : o.publicKey,
    touchKey: { rp_id: VAULT_RP, credential_id: fido.credential_id, public_key_pem: fido.pem },
    prompt: async (r) => { prompts.push(r); return answer(r, fido); },
    base: () => ({ measured: true, image: "0123456789abcdef", n2: "authenticated" }),
    now: () => NOW,
  });
  return { vault, prompts };
}
const ask = async (v: { handle: (l: string) => Promise<string> }, msg: unknown) => JSON.parse(await v.handle(JSON.stringify(msg))) as Record<string, unknown> & { ok: boolean; code?: string; enrolment?: { state: string; reason?: string; enrolment?: Record<string, unknown> } };
const confirm = (r: PromptRequestT, f: Fido) => ({ request: r.request, decision: "confirm", fido2: touchOf(f, r.confirm_challenge) });

describe("1. the vault's passkey is enrolled in Purser Cloud through the vault", () => {
  it("shows the relying party, the account and the key's hash on the trusted prompt, then hands out the PUBLIC key only", async () => {
    const { vault, prompts } = vaultWith(confirm);
    const first = await ask(vault, { op: "enrol.request", id: "e-00000001", rp_id: RP, user_name: "Ada CFO" });
    expect(first).toMatchObject({ ok: true, enrolment: { state: "waiting" } });
    await flush();
    const spki = createHash("sha256").update(mlDsa65Spki(pq.publicKey)).digest("hex");
    expect(prompts[0]).toMatchObject({ kind: "passkey_enrolment", terms_sha256: enrolmentHash({ rp_id: RP, user_name: "Ada CFO", credential_id: "dmF1bHQtY3JlZGVudGlhbC0wMDE", spki_sha256: spki }).toString("hex") });
    expect(PromptRequest.safeParse(prompts[0]).success).toBe(true);
    expect(prompts[0]!.fields).toEqual(expect.arrayContaining([["relying_party", RP], ["account", "Ada CFO"], ["key_sha256", spki]]));
    const r = await ask(vault, { op: "enrol.result", id: "r-00000001", request: "e-00000001" });
    expect(r.enrolment).toMatchObject({ state: "created", enrolment: { rp_id: RP, alg: -49, spki_sha256: spki, public_key: Buffer.from(pq.publicKey).toString("base64url"), public_key_cose: mlDsa65Cose(pq.publicKey).toString("base64url") } });
    expect(JSON.stringify(r)).not.toContain(Buffer.from(pq.secretKey).toString("base64url").slice(0, 64));
    expect(mlDsa65Cose(pq.publicKey).subarray(0, 10).toString("hex")).toBe("a30107033830205907a0");
  });
  it("refuses another relying party, a sealed vault, a vault without its public key, a refusal on the prompt, a touch over another request", async () => {
    const req = { op: "enrol.request", id: "e-00000002", rp_id: RP, user_name: "Ada" };
    expect(await ask(vaultWith(confirm).vault, { ...req, rp_id: "evil.example" })).toMatchObject({ ok: false, code: "wrong_rp" });
    expect(await ask(vaultWith(confirm, { sealed: true }).vault, req)).toMatchObject({ ok: false, code: "sealed" });
    expect(await ask(vaultWith(confirm, { publicKey: null }).vault, req)).toMatchObject({ ok: false, code: "sealed" });
    for (const answer of [(r: PromptRequestT) => ({ request: r.request, decision: "refuse" }), (r: PromptRequestT, f: Fido) => ({ request: r.request, decision: "confirm", fido2: touchOf(f, Buffer.alloc(32, 7).toString("base64")) }), () => "junk"]) {
      const { vault } = vaultWith(answer);
      await ask(vault, req); await flush();
      const r = await ask(vault, { op: "enrol.result", id: "r-00000002", request: req.id });
      expect(r.enrolment?.state).toBe("refused");
      expect(JSON.stringify(r)).not.toContain("public_key");
    }
    expect(parseRequest(JSON.stringify({ ...req, secret: true })).ok).toBe(false);
    expect([...API_OPS]).toContain("enrol.request");
  });
  it("an approval can never look like an enrolment: its kind is refused, and neither touch confirms the other", async () => {
    const t = { schema: "kit11.approval-terms/v1", kind: "passkey_enrolment", proposal_id: "P-9", expires_at: "2026-12-04T15:00:00Z", payee: "x", amount: "1.00", currency: "EUR" };
    expect(parseRequest(JSON.stringify({ op: "approval.request", id: "a-00000009", terms: t, expect_terms_sha256: termsHash(t as unknown as Terms) }))).toMatchObject({ ok: false, code: "bad_terms" });
    // An enrolment's touch handed to an approval, and an approval's to an enrolment: each is over its own challenge.
    let saved: unknown = null;
    const record = vaultWith((r, f) => { saved = confirm(r, f); return { request: r.request, decision: "refuse" }; });
    await ask(record.vault, { op: "enrol.request", id: "e-00000009", rp_id: RP, user_name: "Ada" }); await flush();
    const pay = { ...t, kind: "supplier_payment" };
    const replay = vaultWith(() => ({ ...(saved as object), request: "a-00000009" }));
    await ask(replay.vault, { op: "approval.request", id: "a-00000009", terms: pay, expect_terms_sha256: termsHash(pay as unknown as Terms) }); await flush();
    expect((await ask(replay.vault, { op: "approval.result", id: "r-00000009", request: "a-00000009" })).approval).toMatchObject({ state: "refused" });
    let approvalTouch: unknown = null;
    const a = vaultWith((r, f) => { approvalTouch = confirm(r, f); return { request: r.request, decision: "refuse" }; });
    await ask(a.vault, { op: "approval.request", id: "a-0000000a", terms: pay, expect_terms_sha256: termsHash(pay as unknown as Terms) }); await flush();
    const e = vaultWith(() => ({ ...(approvalTouch as object), request: "e-0000000a" }));
    await ask(e.vault, { op: "enrol.request", id: "e-0000000a", rp_id: RP, user_name: "Ada" }); await flush();
    const r = await ask(e.vault, { op: "enrol.result", id: "r-0000000a", request: "e-0000000a" });
    expect(r.enrolment?.state).toBe("refused");
  });
  it("purser-vault-nm answers the extension's create with the vault's public key; refuses a malformed create", async () => {
    const { vault } = vaultWith(confirm);
    const bridge = async (m: unknown) => JSON.parse(await vault.handle(JSON.stringify(m))) as unknown;
    const r = await handleMessage({ protocol: "purser.pq-key-host/v1", id: "c1", op: "create", rpId: RP, userName: "Ada CFO" }, async (m) => { const x = await bridge(m); await flush(); return x; }, { sleep: flush });
    expect(r).toMatchObject({ ok: true, rpId: RP, alg: -49, credentialId: "dmF1bHQtY3JlZGVudGlhbC0wMDE", publicKey: Buffer.from(pq.publicKey).toString("base64url") });
    const asked: unknown[] = [];
    expect(await handleMessage({ protocol: "p", id: "1", op: "create", rpId: "UPPER.case", userName: "x" }, async (m) => { asked.push(m); return null; })).toMatchObject({ ok: false, error: "refused" });
    expect(await handleMessage({ protocol: "p", id: "1", op: "create", rpId: RP, userName: "x", privateKey: "x" }, async (m) => { asked.push(m); return null; })).toMatchObject({ ok: false, error: "refused" });
    expect(asked).toHaveLength(0);
    const wrong = await handleMessage({ protocol: "p", id: "1", op: "create", rpId: "other.test", userName: "x" }, bridge, { sleep: flush });
    expect(wrong).toMatchObject({ ok: false, error: "wrong_rp" });
  });
  it("credential ids are base64url everywhere: the prompt refuses base64's + / =, fido2-cred's ids are converted", () => {
    const base = { request: "a-00000001", kind: "supplier_payment", proposal_id: "P-1", expires_at: "2026-12-04T15:00:00Z", fields: [], terms_sha256: "a".repeat(64), phrase: ["harbour", "lantern", "cedar"], confirm_challenge: `${"A".repeat(43)}=` };
    expect(PromptRequest.safeParse({ ...base, credential_id: "ab-_cdefghijklmnop" }).success).toBe(true);
    expect(PromptRequest.safeParse({ ...base, credential_id: "ab+/cdefghijklmnop==" }).success).toBe(false);
    expect(credentialIdB64u("ab+/cdefghijklmnop==")).toBe("ab-_cdefghijklmnop");
    expect(credentialIdB64u("ab-_cdefghijklmnop")).toBe("ab-_cdefghijklmnop");
    expect(() => credentialIdB64u("ab+_mixed")).toThrow();
    expect(() => credentialIdB64u("not base64!")).toThrow();
    const gjs = readFileSync(join(WS, "rootfs/usr/libexec/purser/purser-vault-prompt"), "utf8");
    expect(gjs).toContain("CRED = /^[A-Za-z0-9_-]{16,512}$/");
    expect(gjs).toContain("b64OfB64u(credentialId)");
    expect(readFileSync(join(WS, "rootfs/usr/libexec/purser/purser-vault-setup"), "utf8")).toContain(`cred_id=$(sed -n 5p "$work/cred" | tr '+/' '-_' | tr -d '=')`);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("2. notary N2 inside the vault's image: keys made on the device", () => {
  it("derives N2's two keys from the unsealed seed: the notary's own format, independent of the passkey, other per seed", () => {
    const seed = Buffer.alloc(32, 5);
    const d = tmp();
    writeN2Keys(seed, join(d, "keys"));
    expect(statSync(join(d, "keys")).mode & 0o777).toBe(0o700);
    expect(statSync(join(d, "keys", "notary-ml-dsa-65.seed")).mode & 0o777).toBe(0o600);
    const { keys, created } = loadOrCreateKeys(join(d, "keys"));
    expect(created).toBe(false);
    expect(n2KeyFiles(seed)).toEqual(n2KeyFiles(seed));
    expect(n2KeyFiles(Buffer.alloc(32, 6)).mlDsaSeedHex).not.toBe(n2KeyFiles(seed).mlDsaSeedHex);
    expect(n2KeyFiles(seed).mlDsaSeedHex).not.toBe(seed.toString("hex"));
    expect(keys.mlDsaPublic).not.toBe(Buffer.from(ml_dsa65.keygen(seed).publicKey).toString("base64url"));
    expect(() => n2KeyFiles(Buffer.alloc(16))).toThrow();
  });
  it("the build puts N2's bundle in, never a key; vault-init starts it once the agent wrote its keys", () => {
    const build = readFileSync(join(WS, "vault/build-vault.sh"), "utf8"), init = readFileSync(join(WS, "vault/vault-init"), "utf8");
    expect(build).toContain("install -D -m 0644 ../dist/notary-n2.mjs mkosi.output/vault-root/usr/lib/purser/notary-n2/notary-n2.mjs");
    expect(build).toMatch(/notary-\*\.pem.*refused/s);
    expect(init).toContain("NOTARY_KEYS_DIR=/run/purser-notary/keys");
    expect(init).toContain("exec node /usr/lib/purser/notary-n2/notary-n2.mjs run");
    expect(init).not.toContain("--hub");
    expect(readFileSync(join(WS, "bin/purser-vault-agent.ts"), "utf8")).toContain("writeN2Keys(");
    expect(readFileSync(join(WS, "scripts/bundle.ts"), "utf8")).toContain('"notary", "src", "n2.ts"');
    const walk = (p: string): string[] => readdirSync(p, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(p, e.name)) : [join(p, e.name)]));
    for (const f of walk(join(WS, "vault"))) expect(f).not.toMatch(/\.(pem|seed)$/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 3 and 4: the lost laptop and attestation
const fx = (f: string) => readFileSync(new URL(`fixtures/tpm2/${f}`, import.meta.url));
const NONCE = Buffer.from(fx("nonce.hex").toString().trim(), "hex");
const ZERO = Buffer.alloc(32).toString("hex");
const evidence = () => ({ ak_public: fx("ak.pub").toString("base64"), attest: fx("attest.bin").toString("base64"), signature: fx("sig.bin").toString("base64"), pcrs: Object.fromEntries([0, 2, 7, 11].map((p, i) => [String(p), fx("pcrs.bin").subarray(i * 32, (i + 1) * 32).toString("hex")])) });
const POLICY: DevicePolicy = { schema: "purser.device-attestation-policy/v1", device: "purser-n2-thinkpad", ak_name: parsePublic(fx("ak.pub")).name.toString("hex"), ek_name: `000b${"6".repeat(64)}`, pcrs: { 0: [ZERO], 2: [ZERO], 7: [ZERO] }, pcr11_policies: [policyPcrDigest([11], new Map([[11, Buffer.alloc(32)]])).toString("hex")], max_age_seconds: 900 };
const ATT_NOW = new Date("2026-12-04T12:00:00Z");
const lostRow = (o: Partial<Revocation> = {}): Revocation => ({ key_id: "ab".repeat(8), kind: "notary", device: "purser-n2-thinkpad", company: "t-north", revoked_at: "2026-12-04T11:00:00.000Z", report_sha256: "c".repeat(64), ...o });

describe("4. attestation: N1's link and the payment guard refuse a revoked or unattested N2", () => {
  it("passes the recorded quote; refuses no evidence, another nonce, an unknown peer and a device reported lost (this company's only)", () => {
    let log: Revocation[] = [];
    const a = linkAttestation({ policies: { n2: POLICY }, company: "t-north", revocations: () => log, now: () => ATT_NOW });
    expect(a.required("n2")).toBe(true);
    expect(a.required("n3")).toBe(false);
    expect(a.mayCoSign("n2")).toMatchObject({ ok: false });
    expect(a.check("n2", evidence(), NONCE)).toEqual({ ok: true });
    expect(a.mayCoSign("n2")).toEqual({ ok: true });
    expect(a.check("n2", evidence(), Buffer.alloc(32, 1))).toMatchObject({ ok: false });
    expect(a.mayCoSign("n2")).toMatchObject({ ok: false });
    expect(a.check("n2", null, NONCE)).toMatchObject({ ok: false });
    expect(a.check("n3", evidence(), NONCE)).toMatchObject({ ok: false, reason: expect.stringContaining("no attestation policy") });
    expect(a.mayCoSign("constructor")).toMatchObject({ ok: false });
    expect(a.check("n2", evidence(), NONCE)).toEqual({ ok: true });
    log = [lostRow({ company: "t-south" })];
    expect(a.mayCoSign("n2")).toEqual({ ok: true });
    log = [lostRow()];
    expect(a.mayCoSign("n2")).toMatchObject({ ok: false, reason: expect.stringContaining("reported lost") });
    expect(a.check("n2", evidence(), NONCE)).toMatchObject({ ok: false });
    expect(() => linkAttestation({ policies: { n2: { ...POLICY, max_age_seconds: 1 } }, company: "t-north", revocations: () => [] })).toThrow();
  });

  it("the payment guard: a quorum counting a revoked or unattested N2 key is refused", () => {
    const db = openDb(join(tmp(), "ledger.db"));
    const n1 = loadOrCreateKeys(tmp()).keys, n2 = loadOrCreateKeys(tmp()).keys;
    const pin = (name: string, k: NotaryKeys) => ({ name, ...pinOf(k), online: "yes" as const });
    const s = { company: "northwind", policySha256: "cd".repeat(32), doc: { policy: { currency: "EUR" }, quorum: { notaries: [pin("N1", n1), pin("N2", n2)], tiers: [] } } } as unknown as NotarySetting;
    const tier = { above: "0.00", k: "2" as const, from: ["N1", "N2"] };
    const expected = { terms_sha256: "ef".repeat(32), request_id: "req-1", expires_at: "2026-12-05T00:00:00Z" };
    const stored = [n1, n2].map((k) => JSON.stringify(cosign(k, expected.terms_sha256, s.policySha256, expected.request_id, "2026-12-04T11:30:00Z")));
    const count = () => countedQuorum(db, s, stored, tier, expected, ATT_NOW);
    recordNotaryRevocations(db, []);
    expect([...count().names].sort()).toEqual(["N1", "N2"]);
    // N2's key lives on the laptop: it counts only while the laptop's latest attestation passed, recently.
    registerDeviceKey(db, pinOf(n2).key_id, "purser-n2-thinkpad", ATT_NOW);
    expect(count()).toMatchObject({ names: new Set(["N1"]), problem: expect.stringContaining("has not attested") });
    recordDeviceAttestation(db, { device: "purser-n2-thinkpad", ok: false, at: ATT_NOW.toISOString(), max_age_seconds: 900, reason: "pcr_not_allowed" });
    expect(count().problem).toMatch(/attestation failed/);
    recordDeviceAttestation(db, { device: "purser-n2-thinkpad", ok: true, at: new Date(ATT_NOW.getTime() - 901_000).toISOString(), max_age_seconds: 900 });
    expect(count().problem).toMatch(/s old, over 900/);
    recordDeviceAttestation(db, { device: "purser-n2-thinkpad", ok: true, at: ATT_NOW.toISOString(), max_age_seconds: 900 });
    expect([...count().names].sort()).toEqual(["N1", "N2"]);
    // A lost-laptop report revokes the key: never counted again, attested or not.
    expect(recordNotaryRevocations(db, [{ key_id: pinOf(n2).key_id, kind: "notary", device: "purser-n2-thinkpad", revoked_at: ATT_NOW.toISOString(), report_sha256: "c".repeat(64) }, { key_id: "ab".repeat(8), kind: "vault", device: "purser-n2-thinkpad", revoked_at: ATT_NOW.toISOString(), report_sha256: "c".repeat(64) }])).toBe(1);
    expect(count()).toMatchObject({ names: new Set(["N1"]), problem: expect.stringContaining("was revoked") });
    db.close();
  });

  it("N1 refuses to start a hub with a laptop peer and no policy, policies without a verifier, or a malformed revocation list", async () => {
    const d = tmp();
    const policies = join(d, "policies.json"), revs = join(d, "revocations.json"), verifier = join(d, "verifier.mjs");
    writeFileSync(policies, JSON.stringify({ n2: POLICY })); writeFileSync(revs, "[]"); writeFileSync(verifier, "export {}");
    const load = async () => import("../src/attest/linkAttestation.js");
    const peers = { n2: "a".repeat(64), n3: "b".repeat(64) };
    const base = { NOTARY_DIALOUT_DEVICE_PEERS: "n2", NOTARY_DIALOUT_DEVICE_POLICIES: policies, NOTARY_ATTEST_VERIFIER: verifier, NOTARY_COMPANY: "t-north", NOTARY_REVOCATIONS_FILE: revs };
    const quiet = () => undefined;
    await expect(linkAttestationFrom({ NOTARY_DIALOUT_DEVICE_PEERS: "n2" }, peers, quiet, load)).rejects.toThrow(/no NOTARY_DIALOUT_DEVICE_POLICIES/);
    await expect(linkAttestationFrom({ ...base, NOTARY_DIALOUT_DEVICE_PEERS: "n2,n3" }, peers, quiet, load)).rejects.toThrow(/n3 has no attestation policy/);
    await expect(linkAttestationFrom({ ...base, NOTARY_ATTEST_VERIFIER: join(d, "missing.mjs") }, peers, quiet, load)).rejects.toThrow(/no verifier, no start/);
    await expect(linkAttestationFrom({ ...base, NOTARY_COMPANY: "" }, peers, quiet, load)).rejects.toThrow(/NOTARY_COMPANY/);
    await expect(linkAttestationFrom(base, { n3: "b".repeat(64) }, quiet, load)).rejects.toThrow(/not a link peer/);
    await expect(linkAttestationFrom(base, peers, quiet, async () => ({}))).rejects.toThrow(/does not export linkAttestation/);
    const ok = await linkAttestationFrom(base, peers, quiet, load);
    expect(ok.attestation?.required("n2")).toBe(true);
    expect(ok.attestation?.required("n3")).toBe(false);
    // A revocation list that stops parsing revokes every laptop, rather than trusting one.
    writeFileSync(revs, "{not json"); const t = new Date(Date.now() + 5000); utimesSync(revs, t, t);
    expect(ok.attestation?.mayCoSign("n2")).toMatchObject({ ok: false, reason: expect.stringContaining("reported lost") });
    expect(await linkAttestationFrom({}, peers, quiet, load)).toEqual({});
  });

  const keysOf = (): NotaryKeys => loadOrCreateKeys(tmp()).keys;
  const sha = (k: NotaryKeys) => keySha256({ ed25519: k.ed25519Public, ml_dsa_65: k.mlDsaPublic });
  async function link(attestation: PeerAttestation | undefined, client: { attest?: (n: Buffer) => Promise<Record<string, unknown> | null>; onLost?: (n: Record<string, unknown>) => void }, lostNotices?: (p: string) => Record<string, unknown>[]) {
    const [kHub, kN2] = [keysOf(), keysOf()];
    const h = await startLinkHub({ keys: kHub, listen: { host: "127.0.0.1", port: 0 }, peers: { n2: sha(kN2) }, log: () => undefined, tls: linkCert(tmp()), handshakeMs: 3000, ...(attestation ? { attestation } : {}), ...(lostNotices ? { lostNotices } : {}) });
    closers.push(() => h.close());
    const served: string[] = [];
    const c = startLinkClient({ keys: kN2, hub: { host: "127.0.0.1", port: h.port(), keySha256: sha(kHub), cert: h.cert() }, log: () => undefined, handle: (m, p) => { served.push(`${m} ${p}`); return { status: 200, body: { ok: true } }; }, backoff: { minMs: 5000, maxMs: 5000 }, ...client });
    closers.push(() => c.stop());
    return { h, c, served };
  }
  it("on the link: a peer without a device policy (a server notary) is not asked to attest", async () => {
    const att: PeerAttestation = { required: () => false, check: () => ({ ok: false, reason: "never asked" }), mayCoSign: () => ({ ok: false, reason: "never asked" }) };
    const { h } = await link(att, {});
    await until(() => h.connected("n2"));
    expect((await h.relay("n2", "POST", "/v1/notarize", "{}", "1.2.3.4")).status).toBe(200);
  });
  it("on the link: an attested N2 is relayed to; a co-signature request waits for mayCoSign", async () => {
    const nonces: Buffer[] = [];
    let may = true;
    const att: PeerAttestation = { required: () => true, check: (_p, ev, n) => (nonces.push(Buffer.from(n)), ev && (ev as { quote?: string }).quote === "good" ? { ok: true } : { ok: false, reason: "bad quote" }), mayCoSign: () => (may ? { ok: true } : { ok: false, reason: "attestation too old" }) };
    const { h, served } = await link(att, { attest: async () => ({ quote: "good" }) });
    await until(() => h.connected("n2"));
    expect(nonces[0]).toHaveLength(32);
    expect((await h.relay("n2", "POST", "/v1/notarize", "{}", "1.2.3.4")).status).toBe(200);
    may = false;
    expect(await h.relay("n2", "POST", "/v1/notarize", "{}", "1.2.3.4")).toMatchObject({ status: 403, body: { code: "not_attested" } });
    expect(served).toEqual(["POST /v1/notarize"]);
  });
  it("on the link: an N2 without evidence, or with failing evidence, is never connected and relayed nothing", async () => {
    const att: PeerAttestation = { required: () => true, check: (_p, ev) => (ev ? { ok: false, reason: "PCR 7 changed" } : { ok: false, reason: "no evidence" }), mayCoSign: () => ({ ok: true }) };
    for (const client of [{}, { attest: async () => ({ quote: "tampered" }) }]) {
      const { h, c, served } = await link(att, client);
      await until(() => c.status().last_error !== undefined || c.status().state === "down");
      expect(h.connected("n2")).toBe(false);
      expect(await h.relay("n2", "POST", "/v1/notarize", "{}", "1.2.3.4")).toMatchObject({ status: expect.any(Number), body: { ok: false } });
      expect(served).toEqual([]);
    }
  });
  it("N1 forwards a lost-laptop report to the laptop, before attestation (a tampered laptop still receives it)", async () => {
    const got: Record<string, unknown>[] = [];
    const notice = { report: { schema: "purser/device-lost/v1", device: "purser-n2-thinkpad" }, assertion: { id: "x" } };
    const att: PeerAttestation = { required: () => true, check: () => ({ ok: false, reason: "tampered" }), mayCoSign: () => ({ ok: false, reason: "lost" }) };
    await link(att, { onLost: (n) => got.push(n) }, (p) => (p === "n2" ? [notice] : []));
    await until(() => got.length === 1);
    expect(got[0]).toEqual(notice);
    const plain = await link(undefined, { onLost: (n) => got.push(n) });
    await until(() => plain.h.connected("n2"));
    expect(plain.h.forwardLost("n2", notice)).toBe(true);
    expect(plain.h.forwardLost("n9", notice)).toBe(false);
    await until(() => got.length === 2);
  });
});

describe("3. the lost-laptop report in Purser Cloud's key log: one time, the owner's passkey, this company only", () => {
  const ORIGIN = "https://cloud.purser.test";
  const AT = new Date(NOW);
  const report = (o: Partial<LostReport> = {}): LostReport => ({ schema: "purser/device-lost/v1", company: "t-north", device: "purser-n2-thinkpad", reported_at: "2026-12-04T14:00:00Z", revoke: { notary_key_ids: ["ab".repeat(8)], vault_key_ids: ["cd".repeat(8)] }, wipe: true, ...o });
  const owner = new FakeAuthenticator("platform", { deviceBound: true });
  const cred = (o: Partial<OwnerCredential> = {}): OwnerCredential => ({ user_id: "u-owner", x: owner.publicJwk.x, y: owner.publicJwk.y, counter: 0, role: "owner", erased_at: null, ...o });
  const signWith = (challenge: string, a = owner) => { const s = a.sign({ challenge, origin: ORIGIN, rpId: "cloud.purser.test" }); return { authenticatorData: s.response.authenticatorData, clientDataJSON: s.response.clientDataJSON, signature: s.response.signature }; };
  async function begin(sql: ReturnType<typeof sqliteSql>, r: LostReport = report(), user = "u-owner") {
    const ch = await startLostReport(sql, { tenantId: "t-north", user, report: r, now: AT });
    if (!ch.ok) throw new Error(ch.reason);
    return ch;
  }
  const record = (sql: ReturnType<typeof sqliteSql>, o: { challengeId: string; assertion: ReturnType<typeof signWith>; report?: unknown; user?: string; credential?: OwnerCredential | null; now?: Date; bump?: () => Promise<boolean> }) =>
    recordLostReport(sql, { tenantId: "t-north", user: o.user ?? "u-owner", challengeId: o.challengeId, report: o.report ?? report(), assertion: o.assertion, credential: o.credential === undefined ? cred() : o.credential, bump: o.bump ?? (async () => true), origin: ORIGIN, rpId: "cloud.purser.test", now: o.now ?? AT });
  const freshSql = async () => { const sql = sqliteSql(); await sql.exec("CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, challenge TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT)"); await sql.exec("CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, purpose TEXT, revoked_at TEXT)"); return sql; };

  it("records the revocations after the owner's passkey over the report's one-time challenge; a replay is refused; the other company sees none", async () => {
    const sql = await freshSql();
    const ch = await begin(sql);
    expect(ch).not.toHaveProperty("challenge");
    expect(ch.report_sha256).toBe(lostReportHash(report()));
    const a = signWith(lostChallengeOf(ch.report_sha256, ch.nonce));
    const out = await record(sql, { challengeId: ch.challenge_id, assertion: a });
    expect(out).toMatchObject({ ok: true, revocations: [{ key_id: "ab".repeat(8), kind: "notary", company: "t-north" }, { key_id: "cd".repeat(8), kind: "vault" }] });
    expect(await record(sql, { challengeId: ch.challenge_id, assertion: a })).toMatchObject({ ok: false, status: 403, reason: expect.stringContaining("unknown, used or expired") });
    // The notary key, the vault key and the device itself (a device row for every report).
    expect((await deviceRevocations(sql, "t-north")).map((r) => r.kind).sort()).toEqual(["device", "notary", "vault"]);
    expect(await deviceRevocations(sql, "t-south")).toEqual([]);
  });
  it("refuses when the counter is no longer free (another signature by the same key moved it): nothing is revoked", async () => {
    const sql = await freshSql(), ch = await begin(sql);
    const out = await record(sql, { challengeId: ch.challenge_id, assertion: signWith(lostChallengeOf(ch.report_sha256, ch.nonce)), bump: async () => false });
    expect(out).toMatchObject({ ok: false, status: 403, reason: expect.stringContaining("(counter)") });
    expect(await deviceRevocations(sql, "t-north")).toEqual([]);
  });
  it("refuses a stale or future report, an expired challenge, another company's report, another report or person on the challenge, a stranger's passkey, a synced passkey, an approval-domain signature", async () => {
    const sql = await freshSql();
    const st = (r: LostReport) => startLostReport(sql, { tenantId: "t-north", user: "u-owner", report: r, now: AT });
    expect(await st(report({ reported_at: new Date(NOW - LOST_REPORT_MAX_AGE_MS - 60_000).toISOString() }))).toMatchObject({ ok: false, status: 403, reason: expect.stringContaining("too old") });
    expect(await st(report({ reported_at: new Date(NOW + 3_600_000).toISOString() }))).toMatchObject({ ok: false, status: 403 });
    expect(await st(report({ company: "t-south" }))).toMatchObject({ ok: false, status: 403 });
    expect(await st({ ...report(), approve: true } as unknown as LostReport)).toMatchObject({ ok: false, status: 400 });
    const ch = await begin(sql);
    const good = signWith(lostChallengeOf(ch.report_sha256, ch.nonce));
    expect(await record(sql, { challengeId: ch.challenge_id, assertion: good, now: new Date(NOW + 6 * 60_000) })).toMatchObject({ ok: false, status: 403, reason: expect.stringContaining("expired") });
    expect(await record(sql, { challengeId: ch.challenge_id, assertion: good, report: report({ wipe: false }) })).toMatchObject({ ok: false, status: 403, reason: expect.stringContaining("another report") });
    expect(await record(sql, { challengeId: ch.challenge_id, assertion: good, user: "u-other", credential: cred({ user_id: "u-other" }) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { challengeId: ch.challenge_id, assertion: signWith(lostChallengeOf(ch.report_sha256, ch.nonce), new FakeAuthenticator("platform", { deviceBound: true })) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { challengeId: ch.challenge_id, assertion: good, credential: cred({ erased_at: "2026-12-01T00:00:00Z" }) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { challengeId: ch.challenge_id, assertion: good, credential: cred({ role: "member" }) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { challengeId: ch.challenge_id, assertion: good, credential: null })).toMatchObject({ ok: false, status: 403 });
    // Cross-domain: the approval's challenge over the report's hash is no report.
    expect(await record(sql, { challengeId: ch.challenge_id, assertion: signWith(createHash("sha256").update("purser/approve/v1").update(Buffer.from(ch.report_sha256, "hex")).digest("base64url")) })).toMatchObject({ ok: false, status: 403 });
    // A synced (backup-eligible) passkey is not taken for a revocation.
    const synced = new FakeAuthenticator();
    const syncedSig = synced.sign({ challenge: lostChallengeOf(ch.report_sha256, ch.nonce), origin: ORIGIN, rpId: "cloud.purser.test" });
    expect(Buffer.from(syncedSig.response.authenticatorData, "base64url")[32]! & 0x08).toBe(0x08);
    const refusedSynced = await record(sql, { challengeId: ch.challenge_id, assertion: { authenticatorData: syncedSig.response.authenticatorData, clientDataJSON: syncedSig.response.clientDataJSON, signature: syncedSig.response.signature }, credential: cred({ x: synced.publicJwk.x, y: synced.publicJwk.y }) });
    // Still device-bound only, and the refusal says how to add a device-bound passkey (the owner's own enrolment).
    expect(refusedSynced).toMatchObject({ ok: false, status: 403, code: "device_bound_passkey_required" });
    expect(!refusedSynced.ok && refusedSynced.reason).toContain("POST /v1/users/u-owner/enrolment");
    expect(!refusedSynced.ok && refusedSynced.reason).toMatch(/security key/);
    expect(await deviceRevocations(sql, "t-north")).toEqual([]);
    // Still unused after every refusal: the owner's own signature takes it.
    expect(await record(sql, { challengeId: ch.challenge_id, assertion: good })).toMatchObject({ ok: true });
  });
  it("the routes: a key is refused; another company's passkey is not found; the engine's guard gets the revocations", async () => {
    const c = testCloud({ engine: true });
    try {
      c.clock.now = new Date(NOW);
      const north = await c.tenant("north"), south = await c.tenant("south");
      const r = report({ company: north.id, reported_at: c.clock.now.toISOString() });
      expect((await c.req("POST", "/v1/security/devices/lost/challenge", { key: north.key, body: { report: r } })).status).toBe(403);
      const ch = await c.req("POST", "/v1/security/devices/lost/challenge", { key: north.session, body: { report: r } });
      expect(ch.status).toBe(200);
      expect(ch.json).not.toHaveProperty("challenge");
      const challenge = lostChallengeOf(ch.json.report_sha256 as string, ch.json.nonce as string);
      const body = (p: typeof north.ownerPasskey) => ({ challenge_id: ch.json.challenge_id, report: r, credential_id: p.credential_id, assertion: cloudAssertion(p, challenge) });
      expect((await c.req("POST", "/v1/security/devices/lost", { key: north.key, body: body(north.ownerPasskey) })).status).toBe(403);
      expect(await c.req("POST", "/v1/security/devices/lost", { key: north.session, body: body(south.ownerPasskey) })).toMatchObject({ status: 403 });
      // The owner's synced (backup-eligible) passkey: refused with a code and how to add a device-bound one; nothing is
      // recorded and the challenge stays usable for the device-bound signature below.
      const s = north.ownerPasskey.pk.assert("0x00", { challenge, origin: CLOUD_ORIGIN, rpId: CLOUD_RP, backupEligible: true });
      const syncedBody = { ...body(north.ownerPasskey), assertion: { authenticatorData: Buffer.from(s.authenticatorData).toString("base64url"), clientDataJSON: Buffer.from(s.clientDataJSON).toString("base64url"), signature: Buffer.from(s.signature).toString("base64url") } };
      const synced = await c.req("POST", "/v1/security/devices/lost", { key: north.session, body: syncedBody });
      expect(synced.status).toBe(403);
      expect(synced.json).toMatchObject({ code: "device_bound_passkey_required", error: expect.stringContaining("/enrolment") });
      expect((await c.req("GET", "/v1/security/devices/revocations", { key: north.session })).json.revocations).toEqual([]);
      const ok = await c.req("POST", "/v1/security/devices/lost", { key: north.session, body: body(north.ownerPasskey) });
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json).toMatchObject({ engine: "revoked" });
      expect((await c.req("POST", "/v1/security/devices/lost", { key: north.session, body: body(north.ownerPasskey) })).status).toBe(403);
      expect((await c.req("GET", "/v1/security/devices/revocations", { key: north.session })).json.revocations).toHaveLength(3); // two keys and the device
      expect((await c.req("GET", "/v1/security/devices/revocations", { key: south.session })).json.revocations).toEqual([]);
    } finally { c.close(); }
  });
  it("refuses: a report naming only vault keys (notary_key_ids: []) revokes the laptop in the engine; its attestation feed is refused", async () => {
    const c = testCloud({ engine: true });
    try {
      c.clock.now = new Date(NOW);
      const north = await c.tenant("north");
      const made = await c.req("POST", "/v1/security/device-attest-keys", { key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey), body: { device: "purser-n2-thinkpad", name: "timer" } });
      const attestKey = made.json.api_key as string;
      const nonceOf = async () => c.req("POST", "/v1/engine/notary/devices/purser-n2-thinkpad/nonce", { key: attestKey });
      expect(await nonceOf()).toMatchObject({ status: 409, json: { error: expect.stringMatching(/no attestation policy/) } });
      const r = report({ company: north.id, reported_at: c.clock.now.toISOString(), revoke: { notary_key_ids: [], vault_key_ids: ["cd".repeat(8)] } });
      const ch = await c.req("POST", "/v1/security/devices/lost/challenge", { key: north.session, body: { report: r } });
      const challenge = lostChallengeOf(ch.json.report_sha256 as string, ch.json.nonce as string);
      const ok = await c.req("POST", "/v1/security/devices/lost", { key: north.session, body: { challenge_id: ch.json.challenge_id, report: r, credential_id: north.ownerPasskey.credential_id, assertion: cloudAssertion(north.ownerPasskey, challenge) } });
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json).toMatchObject({ engine: "revoked", revocations: [{ kind: "vault" }] });
      // The laptop's device-attest key went with the report; the engine refuses the laptop whoever asks.
      expect((await nonceOf()).status).toBe(401);
      expect(await c.env.engine!(north.id).notaryAttestNonce("purser-n2-thinkpad")).toMatchObject({ ok: false, reason: expect.stringMatching(/purser-n2-thinkpad was reported lost/) });
      expect(await c.env.engine!(north.id).notaryAttest({ device: "purser-n2-thinkpad", nonce: "A".repeat(43), evidence: {} })).toMatchObject({ ok: false, reason: expect.stringMatching(/was reported lost/) });
    } finally { c.close(); }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("5. the DisposableVM PDF reader, installed with usePdfReader", () => {
  const fakeEnv = (guest: (jail: string) => void | false) => ({
    run: () => ({ status: 0, stdout: "", stderr: "" }),
    bootAndWait: (_id: string, jail: string) => (guest(jail) === false ? { ok: false, reason: "the DispVM unit failed" } : { ok: true }),
    now: () => NOW, log: () => undefined,
  });
  const output = (text: string) => {
    const head = Buffer.alloc(LIMITS.header); head.write(`PURSER-DISPVM-OUT1\n${JSON.stringify({ v: 1, pages: 1, text_bytes: Buffer.byteLength(text) })}\n`);
    const page = Buffer.alloc(8 + 2 * 2 * 3, 255); page.writeUInt32BE(2, 0); page.writeUInt32BE(2, 4);
    return Buffer.concat([head, Buffer.from(text), page]);
  };
  const setup = () => { const root = tmp(); mkdirSync(join(root, "run/purser-dispvm/inbox"), { recursive: true }); return root; };
  const PDF = Buffer.from("%PDF-1.7\n1 0 obj<</OpenAction<</S/JavaScript/JS(app.alert(1))>>>>endobj\n%%EOF");

  it("the appliance's invoice reader installs it before it reads any PDF", () => {
    const cli = readFileSync(join(ROOT, "appliance/hardening/bin/purser-hardening.ts"), "utf8");
    expect(cli.indexOf("installDispvmPdfReader({")).toBeGreaterThan(0);
    expect(cli.indexOf("installDispvmPdfReader({")).toBeLessThan(cli.indexOf("await pdfText("));
  });
  it("pdfText reads through the DispVM: the text it rendered, sanitized; the inbox copy is gone", async () => {
    const root = setup();
    usePdfReader(dispvmPdfReader(fakeEnv((jail) => writeFileSync(join(jail, "output.img"), output("INVOICE 42\u202E total 10.00"))), { root }));
    try {
      const r = await pdfText(PDF);
      expect(r).toEqual({ text: expect.stringContaining("INVOICE 42"), pages: 1 });
      expect(r.text).not.toContain("\u202E");
      expect(readdirSync(join(root, "run/purser-dispvm/inbox"))).toEqual([]);
    } finally { usePdfReader(null); }
  });
  it("fails closed: not a PDF, a VM that failed, a VM that wrote nothing: an error, never an in-process parse", async () => {
    const root = setup();
    const read = (guest: (j: string) => void | false) => dispvmPdfReader(fakeEnv(guest), { root })(PDF, 200);
    await expect(dispvmPdfReader(fakeEnv(() => undefined), { root })(Buffer.from("MZ\x90\x00 not a pdf"), 200)).rejects.toThrow(/not a PDF/);
    await expect(read(() => false)).rejects.toThrow(/vm_failed/);
    await expect(read(() => undefined)).rejects.toThrow(/bad_magic/);
    await expect(read((j) => writeFileSync(join(j, "output.img"), output("x")))).resolves.toMatchObject({ pages: 1 });
    await expect(dispvmPdfReader(fakeEnv((j) => writeFileSync(join(j, "output.img"), output("x"))), { root })(PDF, 0)).rejects.toThrow(/over 0/);
    expect(readdirSync(join(root, "run/purser-dispvm/inbox"))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("6. SELinux: an enforcing module for Purser's services", () => {
  const SE = join(ROOT, "appliance/hardening/selinux");
  const te = readFileSync(join(SE, "purser.te"), "utf8"), fc = readFileSync(join(SE, "purser.fc"), "utf8");
  it("parses: one module, balanced, each service a domain entered from systemd, every exec type labelled", () => {
    const body = te.replace(/#.*$/gm, "");
    expect(body.match(/policy_module\(purser, \d+\.\d+\.\d+\)/g)).toHaveLength(1);
    for (const [o, c] of [["(", ")"], ["{", "}"]] as const) expect(body.split(o).length).toBe(body.split(c).length);
    const types = [...body.matchAll(/^type (\w+);/gm)].map((m) => m[1]!);
    const domains = [...body.matchAll(/init_daemon_domain\((\w+), (\w+)\)/g)].map((m) => [m[1]!, m[2]!] as const);
    expect(domains.map(([d]) => d).sort()).toEqual(["purser_fetchd_t", "purser_notary_t", "purser_settingsd_t", "purser_shell_t"]);
    for (const [d, e] of domains) { expect(types).toContain(d); expect(types).toContain(e); expect(fc).toContain(`:${e},s0)`); }
    for (const m of fc.matchAll(/object_r:(\w+),s0/g)) expect(types).toContain(m[1]);
    for (const s of ["purser-settingsd", "purser-shell", "purser-fetchd"]) expect(existsSync(join(ROOT, "appliance/mkosi.extra/usr/libexec/purser", s))).toBe(true);
    for (const line of body.split("\n").filter((l) => /^\s*allow /.test(l))) expect(line).toMatch(/^\s*allow \w+ [\w]+:\w+ (\{[^}]+\}|\w+);$/);
  });
  it("enforces: no permissive or unconfined domain, no user namespace, nothing on the vault's state; the systemd layer stays", () => {
    expect(te.replace(/#.*$/gm, "")).not.toMatch(/permissive|unconfined_domain|user_namespace|cap_userns/);
    expect(te.replace(/#.*$/gm, "").split("\n").filter((l) => /purser_vault_var_t/.test(l) && !/^(type|files_type)/.test(l.trim()))).toEqual([]);
    const conf = readFileSync(join(ROOT, "appliance/mkosi.conf.d/53-selinux.conf"), "utf8");
    for (const w of ["SELinuxRelabel=yes", "selinux-policy-targeted", "enforcing=1", "selinux=1"]) expect(conf).toContain(w);
    expect(readFileSync(join(SE, "mkosi.postinst.selinux.chroot"), "utf8")).toContain("SELINUX=enforcing");
    expect(readFileSync(join(ROOT, "appliance/hardening/mkosi.extra/usr/lib/systemd/system/service.d/50-purser-userns.conf"), "utf8")).toContain("RestrictNamespaces=~user");
  });
  const devel = existsSync("/usr/share/selinux/devel/Makefile") && spawnSync("sh", ["-c", "command -v checkmodule && command -v make"]).status === 0;
  it.skipIf(!devel)("compiles with checkmodule (selinux-policy-devel)", () => {
    const d = tmp();
    for (const f of ["purser.te", "purser.fc", "purser.if"]) writeFileSync(join(d, f), readFileSync(join(SE, f)));
    const r = spawnSync("sh", ["-c", 'make -C "$1" -f /usr/share/selinux/devel/Makefile purser.pp', "sh", d], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("7. small fixes: the GDM background, the agents hub's side panel", () => {
  const hasGlib = spawnSync("sh", ["-c", "command -v glib-compile-resources && command -v gresource"]).status === 0;
  const script = join(WS, "rootfs/usr/libexec/purser/purser-gdm-background");
  it.skipIf(!hasGlib)("rebuilds GNOME Shell's theme resource with the globe behind the login; refuses when the resource is missing", () => {
    const root = tmp(), src = tmp();
    mkdirSync(join(root, "usr/share/gnome-shell"), { recursive: true });
    mkdirSync(join(root, "usr/share/backgrounds/purser"), { recursive: true });
    writeFileSync(join(root, "usr/share/backgrounds/purser/purser-login.jpg"), "jpg");
    writeFileSync(join(src, "gnome-shell-dark.css"), "#lockDialogGroup { background: #222; }\n");
    writeFileSync(join(src, "gnome-shell-light.css"), "stage { color: black; }\n");
    writeFileSync(join(src, "theme.xml"), '<?xml version="1.0"?><gresources><gresource prefix="/org/gnome/shell/theme"><file>gnome-shell-dark.css</file><file>gnome-shell-light.css</file></gresource></gresources>');
    expect(spawnSync("bash", [script, root], { encoding: "utf8" }).status).toBe(1);
    expect(spawnSync("sh", ["-c", 'glib-compile-resources --sourcedir="$1" --target="$2" "$3"', "sh", src, join(root, "usr/share/gnome-shell/gnome-shell-theme.gresource"), join(src, "theme.xml")]).status).toBe(0);
    const r = spawnSync("bash", [script, root], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const css = spawnSync("sh", ["-c", 'gresource extract "$1" /org/gnome/shell/theme/gnome-shell-dark.css', "sh", join(root, "usr/share/gnome-shell/gnome-shell-theme.gresource")], { encoding: "utf8" }).stdout;
    expect(css).toContain('#lockDialogGroup { background: #07121d url("file:///usr/share/backgrounds/purser/purser-login.jpg")');
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toContain("/usr/libexec/purser/purser-gdm-background;");
  });
  it("the full profile installs the tools the script runs (gresource, glib-compile-resources: glib2-devel); without them the build fails", () => {
    const cf = readFileSync(join(WS, "Containerfile"), "utf8");
    const full = cf.split("\n").find((l) => /dnf -y install .*chromium/.test(l)) ?? "";
    for (const p of ["glib2-devel", "plymouth-scripts", "plymouth-plugin-script", "plymouth-plugin-label"]) expect(full.replace(/;/g, " ").split(/\s+/)).toContain(p);
    expect(readFileSync(script, "utf8")).toMatch(/for t in gresource glib-compile-resources; do/);
    // Neither tool on PATH: refused, saying which, before anything else.
    const bash = spawnSync("sh", ["-c", "command -v bash"], { encoding: "utf8" }).stdout.trim();
    const r = spawnSync(bash, [script, tmp()], { encoding: "utf8", env: { PATH: tmp() } });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/gresource is not in the image \(glib2-devel\): refused/);
  });
  it("the hub's side-panel buttons wrap inside their column", () => {
    const css = readFileSync(join(WS, "ui/desk.css"), "utf8");
    expect(css).toContain(".hub > * { min-width: 0; }");
    expect(css).toMatch(/\.hub \.btn \{[^}]*max-width: 100%;[^}]*white-space: normal;/);
  });
});
