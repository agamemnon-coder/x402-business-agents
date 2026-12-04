// Purser OS follow-ups (docs/security/purser-os-hardening.md, "Follow-ups"): the vault's passkey enrolled through the
// vault, base64url credential ids, N2 inside the vault's image, the lost-laptop report in Purser Cloud and over N1's
// link, attestation on the link and in the Cloud's posture, the DisposableVM PDF reader, the SELinux module, the GDM
// background and the agents hub's side panel. Every item with its refusals. Test money only; no network but loopback.
import { createHash, generateKeyPairSync, sign as cryptoSign, type KeyObject } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
import { countsTowardQuorum, devicePosture, linkAttestation } from "../src/attest/linkAttestation.js";
import { parsePublic, policyPcrDigest } from "../src/attest/tpm2.js";
import type { DevicePolicy } from "../src/attest/deviceAttestation.js";
import { lostReportHash, type LostReport, type Revocation } from "../src/notary/revocation.js";
import { approvalChallengeOf } from "../src/lib/challengeDomain.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { sqliteSql } from "../cloud/src/node.js";
import { deviceRevocations, lostChallenge, recordLostReport, type OwnerCredential } from "../cloud/src/deviceLost.js";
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
const POLICY: DevicePolicy = { schema: "purser.device-attestation-policy/v1", device: "purser-n2-thinkpad", ak_name: parsePublic(fx("ak.pub")).name.toString("hex"), pcrs: { 0: [ZERO], 2: [ZERO], 7: [ZERO] }, pcr11_policies: [policyPcrDigest([11], new Map([[11, Buffer.alloc(32)]])).toString("hex")], max_age_seconds: 900 };
const ATT_NOW = new Date("2026-12-04T12:00:00Z");
const lostRow = (o: Partial<Revocation> = {}): Revocation => ({ key_id: "ab".repeat(8), kind: "notary", device: "purser-n2-thinkpad", company: "t-north", revoked_at: "2026-12-04T11:00:00.000Z", report_sha256: "c".repeat(64), ...o });

describe("4. attestation: N1's link and Purser Cloud's posture refuse a revoked or unattested N2", () => {
  it("passes the recorded quote; refuses no evidence, another nonce, an unknown peer and a device reported lost", () => {
    let log: Revocation[] = [];
    const a = linkAttestation({ policies: { n2: POLICY }, revocations: () => log, now: () => ATT_NOW });
    expect(a.mayCoSign("n2")).toMatchObject({ ok: false });
    expect(a.check("n2", evidence(), NONCE)).toEqual({ ok: true });
    expect(a.mayCoSign("n2")).toEqual({ ok: true });
    expect(a.check("n2", evidence(), Buffer.alloc(32, 1))).toMatchObject({ ok: false });
    expect(a.mayCoSign("n2")).toMatchObject({ ok: false });
    expect(a.check("n2", null, NONCE)).toMatchObject({ ok: false });
    expect(a.check("n3", evidence(), NONCE)).toMatchObject({ ok: false, reason: expect.stringContaining("no attestation policy") });
    expect(a.mayCoSign("constructor")).toMatchObject({ ok: false });
    expect(a.check("n2", evidence(), NONCE)).toEqual({ ok: true });
    log = [lostRow()];
    expect(a.mayCoSign("n2")).toMatchObject({ ok: false, reason: expect.stringContaining("reported lost") });
    expect(a.check("n2", evidence(), NONCE)).toMatchObject({ ok: false });
    expect(devicePosture(a, { n2: POLICY }, log)).toEqual([expect.objectContaining({ device: "purser-n2-thinkpad", may_cosign: false, reported_lost: true })]);
  });
  it("the quorum: a revoked key never counts; an attested device's key counts only while it may co-sign; a server notary's is not refused here", () => {
    const a = linkAttestation({ policies: { n2: POLICY }, revocations: () => [], now: () => ATT_NOW });
    expect(countsTowardQuorum("n2key0000000000a", { n2key0000000000a: "n2" }, a, [])).toMatchObject({ ok: false });
    a.check("n2", evidence(), NONCE);
    expect(countsTowardQuorum("n2key0000000000a", { n2key0000000000a: "n2" }, a, [])).toEqual({ ok: true });
    expect(countsTowardQuorum("n2key0000000000a", { n2key0000000000a: "n2" }, a, [lostRow({ key_id: "n2key0000000000a" })])).toMatchObject({ ok: false });
    expect(countsTowardQuorum("n1key0000000000b", { n2key0000000000a: "n2" }, a, [])).toEqual({ ok: true });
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
  it("on the link: an attested N2 is relayed to; a co-signature request waits for mayCoSign", async () => {
    const nonces: Buffer[] = [];
    let may = true;
    const att: PeerAttestation = { check: (_p, ev, n) => (nonces.push(Buffer.from(n)), ev && (ev as { quote?: string }).quote === "good" ? { ok: true } : { ok: false, reason: "bad quote" }), mayCoSign: () => (may ? { ok: true } : { ok: false, reason: "attestation too old" }) };
    const { h, served } = await link(att, { attest: async () => ({ quote: "good" }) });
    await until(() => h.connected("n2"));
    expect(nonces[0]).toHaveLength(32);
    expect((await h.relay("n2", "POST", "/v1/notarize", "{}", "1.2.3.4")).status).toBe(200);
    may = false;
    expect(await h.relay("n2", "POST", "/v1/notarize", "{}", "1.2.3.4")).toMatchObject({ status: 403, body: { code: "not_attested" } });
    expect(served).toEqual(["POST /v1/notarize"]);
  });
  it("on the link: an N2 without evidence, or with failing evidence, is never connected and relayed nothing", async () => {
    const att: PeerAttestation = { check: (_p, ev) => (ev ? { ok: false, reason: "PCR 7 changed" } : { ok: false, reason: "no evidence" }), mayCoSign: () => ({ ok: true }) };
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
    const att: PeerAttestation = { check: () => ({ ok: false, reason: "tampered" }), mayCoSign: () => ({ ok: false, reason: "lost" }) };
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

describe("3. the lost-laptop report in Purser Cloud's key log: the owner's passkey, this company only", () => {
  const ORIGIN = "https://cloud.purser.test";
  const report = (o: Partial<LostReport> = {}): LostReport => ({ schema: "purser/device-lost/v1", company: "t-north", device: "purser-n2-thinkpad", reported_at: "2026-12-04T11:00:00Z", revoke: { notary_key_ids: ["ab".repeat(8)], vault_key_ids: ["cd".repeat(8)] }, wipe: true, ...o });
  const owner = new FakeAuthenticator();
  const cred = (o: Partial<OwnerCredential> = {}): OwnerCredential => ({ user_id: "u-owner", x: owner.publicJwk.x, y: owner.publicJwk.y, counter: 0, role: "owner", erased_at: null, ...o });
  const signOver = async (r: LostReport, a = owner) => { const s = a.sign({ challenge: await approvalChallengeOf(lostReportHash(r)), origin: ORIGIN, rpId: "cloud.purser.test" }); return { authenticatorData: s.response.authenticatorData, clientDataJSON: s.response.clientDataJSON, signature: s.response.signature }; };
  const record = async (sql: ReturnType<typeof sqliteSql>, o: { tenantId?: string; user?: string; report?: unknown; credential?: OwnerCredential | null; assertion: Awaited<ReturnType<typeof signOver>> }) =>
    recordLostReport(sql, { tenantId: o.tenantId ?? "t-north", user: o.user ?? "u-owner", report: o.report ?? report(), assertion: o.assertion, credential: o.credential === undefined ? cred() : o.credential, bump: async () => undefined, origin: ORIGIN, rpId: "cloud.purser.test", now: new Date(NOW) });

  it("records the revocations after the owner's passkey over the exact report; the other company sees none", async () => {
    const sql = sqliteSql();
    const ch = await lostChallenge(report(), "t-north");
    expect(ch).toMatchObject({ ok: true, report_sha256: lostReportHash(report()) });
    const out = await record(sql, { assertion: await signOver(report()) });
    expect(out).toMatchObject({ ok: true, revocations: [{ key_id: "ab".repeat(8), kind: "notary", company: "t-north" }, { key_id: "cd".repeat(8), kind: "vault" }] });
    expect(await deviceRevocations(sql, "t-north")).toHaveLength(2);
    expect(await deviceRevocations(sql, "t-south")).toEqual([]);
  });
  it("refuses another company's report, a changed report, a stranger's passkey, another person, an erased or non-owner signer, junk", async () => {
    const sql = sqliteSql();
    expect(await lostChallenge(report({ company: "t-south" }), "t-north")).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { report: report({ company: "t-south" }), assertion: await signOver(report({ company: "t-south" })) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { report: report({ wipe: false }), assertion: await signOver(report()) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { assertion: await signOver(report(), new FakeAuthenticator()) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { user: "u-other", assertion: await signOver(report()) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { credential: cred({ erased_at: "2026-12-01T00:00:00Z" }), assertion: await signOver(report()) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { credential: cred({ role: "member" }), assertion: await signOver(report()) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { credential: null, assertion: await signOver(report()) })).toMatchObject({ ok: false, status: 403 });
    expect(await record(sql, { report: { ...report(), approve: true }, assertion: await signOver(report()) })).toMatchObject({ ok: false, status: 400 });
    expect(await deviceRevocations(sql, "t-north")).toEqual([]);
  });
  it("the routes are in the Cloud's table, for owners (admin), on a session", () => {
    const app = readFileSync(join(ROOT, "cloud/src/app.ts"), "utf8");
    for (const p of ["/v1/security/devices/lost/challenge", "/v1/security/devices/lost\"", "/v1/security/devices/revocations"]) expect(app).toContain(`path: "${p.replace(/"$/, "")}"`);
    expect(app).toContain("only a signed-in owner reports a lost laptop");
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
    usePdfReader(dispvmPdfReader(fakeEnv((jail) => writeFileSync(join(jail, "output.img"), output("INVOICE 42‮ total 10.00"))), { root }));
    try {
      const r = await pdfText(PDF);
      expect(r).toEqual({ text: expect.stringContaining("INVOICE 42"), pages: 1 });
      expect(r.text).not.toContain("‮");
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
    writeFileSync(join(root, "usr/share/backgrounds/purser/purser-globe-night.jpg"), "jpg");
    writeFileSync(join(src, "gnome-shell-dark.css"), "#lockDialogGroup { background: #222; }\n");
    writeFileSync(join(src, "gnome-shell-light.css"), "stage { color: black; }\n");
    writeFileSync(join(src, "theme.xml"), '<?xml version="1.0"?><gresources><gresource prefix="/org/gnome/shell/theme"><file>gnome-shell-dark.css</file><file>gnome-shell-light.css</file></gresource></gresources>');
    expect(spawnSync("bash", [script, root], { encoding: "utf8" }).status).toBe(1);
    expect(spawnSync("sh", ["-c", 'glib-compile-resources --sourcedir="$1" --target="$2" "$3"', "sh", src, join(root, "usr/share/gnome-shell/gnome-shell-theme.gresource"), join(src, "theme.xml")]).status).toBe(0);
    const r = spawnSync("bash", [script, root], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const css = spawnSync("sh", ["-c", 'gresource extract "$1" /org/gnome/shell/theme/gnome-shell-dark.css', "sh", join(root, "usr/share/gnome-shell/gnome-shell-theme.gresource")], { encoding: "utf8" }).stdout;
    expect(css).toContain('#lockDialogGroup { background: #05070d url("file:///usr/share/backgrounds/purser/purser-globe-night.jpg")');
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toContain("/usr/libexec/purser/purser-gdm-background;");
  });
  it("the hub's side-panel buttons wrap inside their column", () => {
    const css = readFileSync(join(WS, "ui/desk.css"), "utf8");
    expect(css).toContain(".hub > * { min-width: 0; }");
    expect(css).toMatch(/\.hub \.btn \{[^}]*max-width: 100%;[^}]*white-space: normal;/);
  });
});
