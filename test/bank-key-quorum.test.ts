// The bank-key quorum (docs/security/bank-key-quorum.md): the Airwallex payout key is held by no single party. It is
// split 2 of 3 and each share sealed (X-Wing) to one approval notary; per payment, each notary checks the exact terms,
// the CFO's passkey and the co-signature quorum itself and releases its share sealed to the executor's one-use key,
// bound to that payment, that nonce and a short window. The executor rebuilds the key in memory for one login, wipes
// it, and pays on the token. The notaries run in-process (notary/src) behind a fake transport; Airwallex's login and
// tokens are a stand-in (test/fakes/airwallexAuth.ts) around the in-memory FakeAirwallex. No network.
//
// Refusals first: the deployment alone cannot pay; t-1 shares are not enough; a share bound to other terms or another
// payment is useless; a replayed release is refused; one cent changed and a notary refuses its share; zeroisation and no
// plaintext anywhere; notaries down means wait, never a fallback; a stop or a pause works without the notaries.
import { generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execute, type BankKeyDeps } from "../src/executors/index.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { proposePolicyChange } from "../src/executors/policyChange.js";
import { executePauseChange, type PauseChain } from "../src/policy/pause.js";
import { resumeInterrupted } from "../src/policy/saga.js";
import { notaryTransportOf, useNotaryLinkFromEnv, useNotaryTransport, type NotaryTransport } from "../src/notary/client.js";
import { openDb } from "../src/db/open.js";
import { useDocStore } from "../src/ap/docStore.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { canonicalTerms, termsHash, type Terms } from "../src/lib/terms.js";
import { frozen, loosens, paused, PAYMENT_CONTROL_RULES } from "../src/policy/rules.js";
import { BANK_KEY_QUORUM_KEY } from "../src/bankkey/rule.js";
import { adoptBankKeyManifest, AIRWALLEX_PAYOUT_KINDS, bankKeyQuorumOn, bankKeyRefusal, manifestText, useBankKeyPin } from "../src/bankkey/vault.js";
import { sealBankKey, type SealedShareFile } from "../src/bankkey/ceremony.js";
import { airwallexLogin, BankKeyWaiting, bankKeyReleaseLog, quorumAccessToken, releaseBankKey } from "../src/bankkey/release.js";
import * as wire from "../src/bankkey/wire.js";
import { handler } from "../notary/src/http.js";
import * as nk from "../notary/src/bankKey.js";
import { approveWith, COMPANY, notaryWorld, pinOf, URLS, type NotaryName } from "./support/notaryWorld.js";
import { linkIdentityFromSeed, linkTransport, pinOf as linkPin, type LinkPin } from "../src/notary/link.js";
import { linkKemFromSeed } from "../notary/src/link.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { proposeInvoicePayment } from "../src/agents/euroBill.js";
import { expireDue } from "../src/policy/approvals.js";
import { changeSecuritySettings } from "../src/policy/securitySettings.js";
import { LICENCE_COMMAND, withOrigin } from "../src/provenance/origin.js";
import { fixtureText } from "../src/tokenize/standIn.js";
import { FakeAirwallexAuth, TEST_API_KEY, TEST_CLIENT_ID } from "./fakes/airwallexAuth.js";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import type { DB } from "../src/db/open.js";

const hub = { fetch: () => { throw new Error("no network in tests"); }, log: () => {}, env: {} } as unknown as Parameters<typeof execute>[3];
const NAMES: NotaryName[] = ["N1", "N2", "N3"];
const events = (db: DB, event: string) => db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string; payload_json: string }[];
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const rawEd = (k: KeyObject) => k.export({ format: "jwk" }).x!;

/** The notary world, with a bank key sealed 2 of 3 to N1, N2, N3 and installed on each console; N3 offline (no URL). */
async function world(o: { tiers?: [string, string]; aloneDayMax?: string; installed?: false } = {}) {
  const w = await notaryWorld(o.tiers ? { tiers: o.tiers } : {});
  const logs: Record<string, unknown>[] = [];
  const bk = Object.fromEntries(NAMES.map((n) => [n, { kem: nk.loadOrCreateBankKeyKem(w.notaries[n].dir), store: new nk.BankKeyStore(w.notaries[n].dir) }])) as Record<NotaryName, nk.BankKeyNotary>;
  const handles = Object.fromEntries(NAMES.map((n) => [n, handler(w.notaries[n].deps, { log: (l) => logs.push(l), bankKey: bk[n] })])) as Record<NotaryName, ReturnType<typeof handler>>;
  const calls: { notary: NotaryName; path: string; body: string; answer: string }[] = [];
  const transport = (down: Set<NotaryName> = new Set()): NotaryTransport => async (url, body) => {
    const name = NAMES.find((n) => url.startsWith(URLS[n]));
    if (!name) throw new Error(`no notary at ${url}`);
    if (down.has(name)) throw new Error(`connect ECONNREFUSED (${name} is down)`);
    const path = new URL(url).pathname;
    const a = handles[name]("POST", path, body, "purser-test");
    const answer = JSON.stringify(a.body);
    calls.push({ notary: name, path, body, answer });
    return { status: a.status, text: answer };
  };
  const exec = generateKeyPairSync("ed25519");
  const pqSeed = new Uint8Array(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const pq = ml_dsa65.keygen(pqSeed);
  const executor = { name: "runner", identity: exec.privateKey, mlDsaSeed: pqSeed };
  const sealed = sealBankKey(wire.encodeAirwallexCredential(TEST_CLIENT_ID, TEST_API_KEY), {
    company: COMPANY, currency: "EUR", k: 2,
    notaries: NAMES.map((n) => ({ name: n, key_id: w.notaries[n].keys.keyId, kemPublic: bk[n].kem.publicKey })),
    executors: [{ name: "runner", ed25519: rawEd(exec.publicKey), ml_dsa_65: Buffer.from(pq.publicKey).toString("base64url") }], ...(o.aloneDayMax ? { aloneDayMax: o.aloneDayMax } : {}),
  });
  NAMES.forEach((n, i) => {
    const r = nk.installBankKey(w.notaries[n].deps, bk[n], { manifest: manifestText(sealed.manifest), share: sealed.shares[i] }, { replace: false });
    if (!r.ok) throw new Error(`${n} did not install its share: ${r.reason}`);
  });
  adoptBankKeyManifest(w.db, sealed.manifest, "cli");
  if (o.installed !== false) useNotaryTransport(w.db, transport()); // installed: false, as an entry point that installs nothing
  const auth = new FakeAirwallexAuth();
  const deps = (down?: Set<NotaryName>, extra: Partial<BankKeyDeps> = {}): BankKeyDeps => ({ executor, transport: transport(down), login: airwallexLogin({ fetchImpl: auth.fetchImpl }), railsFor: (a) => auth.guardedRails(w.rail, a), ...extra });
  const run = (down?: Set<NotaryName>, extra?: Partial<BankKeyDeps>) => execute(w.db, w.proposalId, undefined, hub, undefined, deps(down, extra));
  return { ...w, bk, logs, calls, transport, executor, exec, pq, sealed, auth, deps, run };
}
type World = Awaited<ReturnType<typeof world>>;

/** A release request to one notary, made by hand: the test holds the executor's identity and the one-use key. */
function releaseBody(w: World, o: { terms?: string; sha?: string; nonce?: string; identity?: World["executor"]["identity"]; pqSecret?: Uint8Array | null; cosignatures?: unknown[]; badKey?: true } = {}) {
  const kem = o.badKey ? { ...wire.oneUseKem(), publicKey: new Uint8Array(1216).fill(255), kid: wire.kemKid(new Uint8Array(1216).fill(255)) } : wire.oneUseKem();
  const terms = o.terms ?? canonicalTerms(w.terms as unknown as Terms);
  const sha = o.sha ?? wire.sha256Hex(terms);
  const nonce = o.nonce ?? wire.b64u(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const sentAt = new Date().toISOString();
  const rid = w.terms.transfer_request_id;
  const msg = wire.executorKeyMessageV3({ company: COMPANY, manifest_sha256: w.sealed.manifest_sha256, terms_sha256: sha, request_id: rid, nonce, executor: "runner", executor_kid: kem.kid, sent_at: sentAt });
  const pqSecret = o.pqSecret === undefined ? w.pq.secretKey : o.pqSecret;
  const assertions = (w.db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = ?").all(w.proposalId) as { assertion_json: string }[]).map((r) => JSON.parse(r.assertion_json) as unknown);
  const cosignatures = o.cosignatures ?? (w.db.prepare("SELECT cosignature_json FROM notary_cosignatures WHERE proposal_id = ?").all(w.proposalId) as { cosignature_json: string }[]).map((r) => JSON.parse(r.cosignature_json) as unknown);
  // The release request's v3 wire format: both CFO legs and the hybrid flag (v2, PAP-1 D1), and both executor keys' signatures over the same bytes.
  const body: Record<string, unknown> = {
    v: "purser.bank-key.release/v3", company: COMPANY, manifest_sha256: w.sealed.manifest_sha256, terms, terms_sha256: sha, request_id: rid, assertions, hybrid_required: false, cosignatures, nonce, executor: "runner",
    executor_key: wire.b64u(kem.publicKey), executor_sig: sign(null, msg, o.identity ?? w.executor.identity).toString("base64url"),
    ...(pqSecret ? { executor_sig_ml_dsa_65: Buffer.from(ml_dsa65.sign(msg, pqSecret, { context: new TextEncoder().encode(wire.EXECUTOR_CONTEXT) })).toString("base64url") } : {}), sent_at: sentAt,
  };
  return { body, kem, sha, nonce, rid, sentAt, msg };
}
const ask = async (w: World, name: NotaryName, body: unknown) => JSON.parse((await w.transport()(`${URLS[name]}/v1/bank-key/release`, JSON.stringify(body))).text) as { ok: boolean; code?: string; reason?: string; release?: nk.Release };
/** The CFO's co-signature from N1, as askNotaries stores it before any release is asked. */
const cosigned = async (w: World) => { const { askNotaries } = await import("../src/notary/client.js"); await askNotaries(w.db, w.proposalId); };

afterEach(() => { delete process.env.AIRWALLEX_API_KEY; delete process.env.AIRWALLEX_CLIENT_ID; });

describe("the setting in Purser Cloud's Security settings", () => {
  it("\"on\" is allowed once a bank key is sealed to the co-signers, and at once (it only tightens)", async () => {
    const w = await world();
    expect(changeSecuritySettings(w.db, [{ key: "bank_key.quorum", to: "on" }], { by: "Carla CFO", freshPasskey: false })).toMatchObject({ ok: true, proposal: null, applied: [{ key: "bank_key.quorum", to: "on" }] });
    expect(bankKeyQuorumOn(w.db)).toBe(true);
  });
});

describe("refusals: the deployment alone cannot pay", () => {
  it("holding the ledger, its own rails and an API key in its environment, a payout under the quorum is refused before anything is sent", async () => {
    const w = await world();
    process.env.AIRWALLEX_CLIENT_ID = "TEST_ONLY_other_client";
    process.env.AIRWALLEX_API_KEY = "TEST_ONLY_a_key_this_host_holds";
    expect(bankKeyQuorumOn(w.db)).toBe(true);
    // Its own rails, no executor identity: waits.
    await expect(execute(w.db, w.proposalId, undefined, hub, { rail: w.rail, sim: w.rail })).rejects.toThrow(BankKeyWaiting);
    // Past execute(), straight into the executor with its own rail: the execution guard refuses (no release for these terms).
    await expect(executeInvoicePayment(w.db, w.rail, w.rail, w.proposalId)).rejects.toThrow("bank-key quorum: the approval notaries have released no bank key for this payment");
    expect(w.rail.transfers).toEqual([]);
    // A wait, not a block: the same approval pays once the notaries release.
    expect(status(w.db, w.proposalId)).toBe("APPROVED");
    expect(w.auth.logins).toEqual([]);
  }, 60_000);

  it("what the deployment holds opens nothing: no share is in the ledger, and a sealed share does not open with any key but its notary's", async () => {
    const w = await world();
    const tables = (w.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    const dump = tables.map((t) => JSON.stringify(w.db.prepare(`SELECT * FROM "${t}"`).all())).join("\n");
    for (const s of w.sealed.shares) expect(dump).not.toContain(s.sealed.ct.slice(0, 40));
    expect(dump).not.toContain(TEST_API_KEY);
    // Its own X-Wing key (or another notary's) opens no notary's share.
    const mine = wire.oneUseKem();
    const s1 = w.sealed.shares[0]!;
    const b = wire.storeBinding({ company: COMPANY, manifest_sha256: s1.manifest_sha256, notary_key_id: s1.key_id, kem_kid: s1.kem_kid });
    expect(wire.openBound(mine.secretKey, mine.publicKey, s1.sealed, b)).toBeNull();
    expect(nk.openBound(w.bk.N2.kem.secretKey, s1.sealed, b)).toBeNull();
    expect(nk.openBound(w.bk.N1.kem.secretKey, s1.sealed, b)).not.toBeNull(); // only N1's own key
  }, 60_000);

  it("a host that is not a pinned executor, or signs with another identity, is released nothing", async () => {
    const w = await world();
    await cosigned(w);
    const other = generateKeyPairSync("ed25519").privateKey;
    expect(await ask(w, "N1", releaseBody(w, { identity: other }).body)).toMatchObject({ ok: false, code: "executor_signature" });
    expect(await ask(w, "N1", { ...releaseBody(w).body, executor: "cloudflare" })).toMatchObject({ ok: false, code: "unknown_executor" });
    // A release request in the old format (no wire version, no hybrid flag: the CFO's legs could not be checked) is refused.
    const { v: _v, hybrid_required: _h, ...v1 } = releaseBody(w).body as Record<string, unknown>;
    expect(await ask(w, "N1", v1)).toMatchObject({ ok: false });
    // A one-use key of the right length that is no key, signed by the pinned executor: 400, nothing thrown, nothing recorded.
    expect(await ask(w, "N1", releaseBody(w, { badKey: true }).body)).toMatchObject({ ok: false, code: "bad_request" });
    expect(w.bk.N1.store.head().size).toBe(0);
    // And through Purser's client: a host whose identity the manifest does not pin waits.
    await expect(w.run(undefined, { executor: { name: "runner", identity: other } })).rejects.toThrow("not an executor the bank-key manifest pins");
    expect(w.rail.transfers).toEqual([]);
  }, 60_000);

  it("the pinned executor's own identity is not enough: without the CFO's signature over these terms no notary releases", async () => {
    const w = await world();
    await cosigned(w);
    const b = releaseBody(w);
    expect(await ask(w, "N1", { ...b.body, assertions: [] })).toMatchObject({ ok: false, code: "not_approved" });
    // Without the tier's co-signature quorum either.
    expect(await ask(w, "N2", releaseBody(w, { cosignatures: [] }).body)).toMatchObject({ ok: false, code: "quorum_short" });
  }, 60_000);
});

describe("refusals: the executor signs its release request with both pinned keys (Ed25519 and ML-DSA-65)", () => {
  it("an Ed25519-only request is refused: no ML-DSA-65 half, or a v2 request against a manifest that pins one", async () => {
    const w = await world();
    await cosigned(w);
    // v3 without the ML-DSA-65 half.
    expect(await ask(w, "N1", releaseBody(w, { pqSecret: null }).body)).toMatchObject({ ok: false, code: "executor_signature_pq" });
    // An old v2 request, signed the v2 way with the genuine Ed25519 identity: the manifest pins an ML-DSA-65 key, so v2 is refused.
    const b = releaseBody(w, { pqSecret: null });
    const v2msg = wire.executorKeyMessage({ company: COMPANY, manifest_sha256: w.sealed.manifest_sha256, terms_sha256: b.sha, request_id: b.rid, nonce: b.nonce, executor_kid: wire.kemKid(b.kem.publicKey), sent_at: b.sentAt });
    expect(await ask(w, "N1", { ...b.body, v: "purser.bank-key.release/v2", executor_sig: sign(null, v2msg, w.executor.identity).toString("base64url") })).toMatchObject({ ok: false, code: "executor_not_hybrid" });
    // And a v2 request carrying a genuine ML-DSA-65 half too is still v2: refused.
    expect(await ask(w, "N2", { ...releaseBody(w).body, v: "purser.bank-key.release/v2" })).toMatchObject({ ok: false, code: "executor_not_hybrid" });
    // Purser's client on a host without its ML-DSA-65 key waits; nothing is sent.
    await expect(w.run(undefined, { executor: { name: "runner", identity: w.executor.identity } })).rejects.toThrow("holds no ML-DSA-65 identity key");
    expect(w.rail.transfers).toEqual([]);
  }, 60_000);

  it("an ML-DSA-only request is refused: the Ed25519 half is another key's, or missing", async () => {
    const w = await world();
    await cosigned(w);
    const other = generateKeyPairSync("ed25519").privateKey;
    expect(await ask(w, "N1", releaseBody(w, { identity: other }).body)).toMatchObject({ ok: false, code: "executor_signature" });
    const { executor_sig: _e, ...noEd } = releaseBody(w).body;
    expect(await ask(w, "N1", noEd)).toMatchObject({ ok: false, code: "bad_request" });
    expect(w.bk.N1.store.head().size).toBe(0);
  }, 60_000);

  it("a wrong ML-DSA-65 key is refused, at the notary and in Purser's client", async () => {
    const w = await world();
    await cosigned(w);
    const wrong = ml_dsa65.keygen(new Uint8Array(32).fill(7));
    expect(await ask(w, "N1", releaseBody(w, { pqSecret: wrong.secretKey }).body)).toMatchObject({ ok: false, code: "executor_signature_pq" });
    // A genuine ML-DSA-65 signature over other bytes (the v2 message) does not count either.
    const b = releaseBody(w);
    expect(await ask(w, "N1", { ...b.body, executor_sig_ml_dsa_65: Buffer.from(ml_dsa65.sign(new TextEncoder().encode("other bytes"), w.pq.secretKey, { context: new TextEncoder().encode(wire.EXECUTOR_CONTEXT) })).toString("base64url") })).toMatchObject({ ok: false, code: "executor_signature_pq" });
    await expect(w.run(undefined, { executor: { name: "runner", identity: w.executor.identity, mlDsaSeed: new Uint8Array(32).fill(7) } })).rejects.toThrow("is not the one the bank-key manifest pins");
    expect(w.rail.transfers).toEqual([]);
    expect(w.bk.N1.store.head().size).toBe(0);
  }, 60_000);

  it("a manifest without an ML-DSA-65 executor key is neither sealed, installed nor adopted", async () => {
    const w = await world();
    const legacy = { ...w.sealed.manifest, executors: [{ name: "runner", ed25519: rawEd(w.exec.publicKey) }] };
    expect(() => adoptBankKeyManifest(w.db, legacy, "cli")).toThrow("needs an Ed25519 and an ML-DSA-65 identity key");
    expect(nk.installBankKey(w.notaries.N1.deps, w.bk.N1, { manifest: manifestText(legacy as never), share: w.sealed.shares[0] }, { replace: true })).toMatchObject({ ok: false, code: "executor_not_hybrid" });
    const notaries = [0, 1].map((i) => ({ name: `N${i + 1}`, key_id: String(i).repeat(16), kemPublic: wire.oneUseKem().publicKey }));
    expect(() => sealBankKey(wire.encodeAirwallexCredential(TEST_CLIENT_ID, TEST_API_KEY), { company: "co", currency: "EUR", k: 2, notaries, executors: [{ name: "runner", ed25519: rawEd(w.exec.publicKey), ml_dsa_65: "AA" }] })).toThrow("ML-DSA-65 identity key");
  }, 60_000);

  it("over the notary link: a notary that requires it refuses a plaintext release; sealed and signed, the release goes through and pays", async () => {
    const w = await world();
    await cosigned(w);
    const purser = linkIdentityFromSeed(new Uint8Array(randomBytes(32)));
    const purserPin = { ed25519: linkPin(purser).ed25519, ml_dsa_65: linkPin(purser).ml_dsa_65, key_id: purser.keyId };
    const linked = Object.fromEntries(NAMES.map((n) => {
      const kem = linkKemFromSeed(new Uint8Array(randomBytes(32)));
      const handle = handler(w.notaries[n].deps, { log: () => {}, bankKey: w.bk[n], link: { kem, purser: purserPin, required: true } });
      const pin: LinkPin = { ...pinOf(w.notaries[n].keys), kem_public_key: Buffer.from(kem.publicKey).toString("base64url") };
      return [n, { handle, pin }];
    })) as Record<NotaryName, { handle: ReturnType<typeof handler>; pin: LinkPin }>;
    // Plaintext, with every signature genuine: refused before anything is checked or released.
    expect(linked.N1.handle("POST", "/v1/bank-key/release", JSON.stringify(releaseBody(w).body), "purser-test")).toMatchObject({ status: 403, body: { code: "link_required" } });
    await expect(w.run(undefined, { transport: async (url, body) => { const n = NAMES.find((k) => url.startsWith(URLS[k]))!; const a = linked[n].handle("POST", new URL(url).pathname, body, "purser-test"); return { status: a.status, text: JSON.stringify(a.body) }; } })).rejects.toThrow(BankKeyWaiting);
    expect(w.bk.N1.store.head().size).toBe(0);
    expect(w.rail.transfers).toEqual([]);
    // Over the link (src/notary/link.ts linkTransport): the same request, sealed to each notary and signed, is released.
    const raw = async (url: string, body: string) => { const n = NAMES.find((k) => url.startsWith(URLS[k]))!; const a = linked[n].handle("POST", new URL(url).pathname, body, "purser-test"); return { status: a.status, text: JSON.stringify(a.body) }; };
    const pins = (base: string): LinkPin | null => { const n = NAMES.find((k) => URLS[k] === base); return n ? linked[n].pin : null; };
    await w.run(undefined, { transport: linkTransport(raw, purser, pins) });
    expect(w.rail.transfers).toHaveLength(1);
    expect(w.bk.N1.store.head().size).toBe(1);
  }, 120_000);

  it("a legacy vault (installed before executors pinned an ML-DSA-65 key): v2 releases, with a warning; v3, or v2 carrying an ML-DSA half, is refused", async () => {
    const w = await world();
    await cosigned(w);
    // The legacy manifest and N1's share sealed under it, written straight into the store as an older install left it.
    const legacy = { ...w.sealed.manifest, executors: [{ name: "runner", ed25519: rawEd(w.exec.publicKey) }] };
    const text = manifestText(legacy as never);
    const legacySha = wire.sha256Hex(text);
    const s1 = w.sealed.shares[0]!;
    const plain = nk.openBound(w.bk.N1.kem.secretKey, s1.sealed, nk.storeBinding({ company: COMPANY, manifest_sha256: s1.manifest_sha256, notary_key_id: s1.key_id, kem_kid: s1.kem_kid }))!;
    w.bk.N1.store.addVault({ company: COMPANY, manifest: text, manifest_sha256: legacySha, sealed: nk.sealBound(w.bk.N1.kem.publicKey, plain, nk.storeBinding({ company: COMPANY, manifest_sha256: legacySha, notary_key_id: s1.key_id, kem_kid: s1.kem_kid })), installed_at: new Date().toISOString() });
    const legacyBody = (o: { v: "v2" | "v3"; pq?: boolean }) => {
      const b = releaseBody(w, { pqSecret: null });
      const facts = { company: COMPANY, manifest_sha256: legacySha, terms_sha256: b.sha, request_id: b.rid, nonce: b.nonce, executor: "runner", executor_kid: wire.kemKid(b.kem.publicKey), sent_at: b.sentAt };
      const msg = o.v === "v3" ? wire.executorKeyMessageV3(facts) : wire.executorKeyMessage(facts);
      return { ...b.body, v: `purser.bank-key.release/${o.v}`, manifest_sha256: legacySha, executor_sig: sign(null, msg, w.executor.identity).toString("base64url"),
        ...(o.pq || o.v === "v3" ? { executor_sig_ml_dsa_65: Buffer.from(ml_dsa65.sign(msg, w.pq.secretKey, { context: new TextEncoder().encode(wire.EXECUTOR_CONTEXT) })).toString("base64url") } : {}) };
    };
    // v3 against a manifest that pins no ML-DSA-65 key: its half cannot be checked here, refused.
    expect(await ask(w, "N1", legacyBody({ v: "v3" }))).toMatchObject({ ok: false, code: "executor_not_hybrid" });
    // v2 carrying an ML-DSA-65 half: refused (a v2 request carries none).
    expect(await ask(w, "N1", legacyBody({ v: "v2", pq: true }))).toMatchObject({ ok: false, code: "bad_request" });
    expect(w.bk.N1.store.head().size).toBe(0);
    expect(w.logs.filter((l) => l.outcome === "released_legacy_executor_key")).toEqual([]);
    // Plain v2: released, as the docs say, and the notary warns.
    expect(await ask(w, "N1", legacyBody({ v: "v2" }))).toMatchObject({ ok: true });
    expect(w.bk.N1.store.head().size).toBe(1);
    expect(w.logs.filter((l) => l.outcome === "released_legacy_executor_key")).toEqual([expect.objectContaining({ level: "warn", company: COMPANY })]);
    expect(w.logs.filter((l) => l.outcome === "released")).toEqual([expect.objectContaining({ legacy_executor_key: true })]);
  }, 60_000);

  it("the success path: both halves verify, the notary releases, and Purser's client sends v3", async () => {
    const w = await world();
    await cosigned(w);
    expect(await ask(w, "N1", releaseBody(w).body)).toMatchObject({ ok: true });
    expect(w.logs.filter((l) => l.outcome === "released_legacy_executor_key")).toEqual([]);
    const w2 = await world();
    await w2.run();
    expect(w2.rail.transfers).toHaveLength(1);
    const sent = w2.calls.filter((c) => c.path === "/v1/bank-key/release").map((c) => JSON.parse(c.body) as { v: string; executor_sig_ml_dsa_65?: string });
    expect(sent.length).toBeGreaterThan(0);
    for (const b of sent) expect({ v: b.v, pq: typeof b.executor_sig_ml_dsa_65 }).toEqual({ v: "purser.bank-key.release/v3", pq: "string" });
  }, 120_000);
});

describe("refusals: the threshold and the binding", () => {
  it("t-1 shares are not enough: with N2 down (N3 offline) only N1 releases, the payment waits, nothing is rebuilt", async () => {
    const w = await world();
    await expect(w.run(new Set(["N2"]))).rejects.toThrow("2 of N1, N2, N3 must release their share for exactly these terms, and only N1 did");
    expect(w.rail.transfers).toEqual([]);
    expect(events(w.db, "bank_key.rebuilt")).toEqual([]);
    expect(events(w.db, "bank_key.waiting")).toHaveLength(1);
    expect(w.auth.logins).toEqual([]);
    // N1 released once for this request id already: it never releases a second share for the same payout.
    expect(await ask(w, "N1", releaseBody(w).body)).toMatchObject({ ok: false, code: "already_released" });
    // And the arithmetic alone: one share of a 2-of-3 set rebuilds nothing.
    const split = wire.splitCredential(wire.encodeAirwallexCredential(TEST_CLIENT_ID, TEST_API_KEY), 2, 3);
    expect(() => wire.combineShareBytes([split.shares[0]!], { setId: split.setId, commitment: split.commitment, k: 2 })).toThrow("1 share released, 2 needed");
  }, 60_000);

  it("a share bound to other terms, another payment, another nonce, a later window or another key does not open", async () => {
    const w = await world();
    await cosigned(w);
    const { body, kem, sha, nonce, rid } = releaseBody(w);
    const a = await ask(w, "N1", body);
    expect(a.ok).toBe(true);
    const r = a.release!;
    const base = { company: COMPANY, manifest_sha256: w.sealed.manifest_sha256, terms_sha256: sha, request_id: rid, nonce, not_after: r.not_after, notary_key_id: r.key_id, executor_kid: kem.kid };
    const share = wire.openBound(kem.secretKey, kem.publicKey, r.sealed, wire.releaseBinding(base));
    expect(share && wire.shareHeader(share)).toMatchObject({ setId: w.sealed.manifest.set_id, x: 1 });
    const other = "f".repeat(64);
    for (const changed of [{ terms_sha256: other }, { request_id: `${rid}-2` }, { nonce: wire.b64u(new Uint8Array(32)) }, { not_after: new Date(Date.parse(r.not_after) + 60_000).toISOString() }, { executor_kid: other }, { notary_key_id: "0".repeat(16) }]) {
      expect(wire.openBound(kem.secretKey, kem.publicKey, r.sealed, wire.releaseBinding({ ...base, ...changed }))).toBeNull();
    }
    // Another one-use key opens nothing either.
    const thief = wire.oneUseKem();
    expect(wire.openBound(thief.secretKey, thief.publicKey, r.sealed, wire.releaseBinding(base))).toBeNull();
    // A share of another sealed key does not combine with it: the set and commitment are checked.
    const foreign = wire.splitCredential(wire.encodeAirwallexCredential(TEST_CLIENT_ID, "TEST_ONLY_another_key_x"), 2, 3);
    expect(() => wire.combineShareBytes([share!, foreign.shares[1]!], { setId: w.sealed.manifest.set_id, commitment: w.sealed.manifest.commitment, k: 2 })).toThrow("not of the sealed bank key");
  }, 60_000);

  it("a genuine release replayed into another payment's request is refused by Purser's client: the payment waits", async () => {
    const w = await world();
    await cosigned(w);
    const stale = (await w.transport()(`${URLS.N1}/v1/bank-key/release`, JSON.stringify(releaseBody(w).body))).text;
    // A man in the middle answers every release with that recorded answer.
    const replaying: NotaryTransport = async (url, body) => (url.endsWith("/v1/bank-key/release") ? { status: 200, text: stale } : w.transport()(url, body));
    await expect(w.run(undefined, { transport: replaying })).rejects.toThrow(BankKeyWaiting);
    expect(events(w.db, "bank_key.bad_answer").map((e) => JSON.parse(e.payload_json) as { detail: string }).every((p) => p.detail.includes("another nonce"))).toBe(true);
    expect(w.rail.transfers).toEqual([]);
  }, 60_000);

  it("a replayed release request is refused, and a second release for the same payout too", async () => {
    const w = await world();
    await cosigned(w);
    const { body } = releaseBody(w);
    expect((await ask(w, "N1", body)).ok).toBe(true);
    expect(await ask(w, "N1", body)).toMatchObject({ ok: false, code: "replay" });
    expect(await ask(w, "N1", releaseBody(w).body)).toMatchObject({ ok: false, code: "already_released" });
    // The notary's log has the one release, chained, with hashes and ids only.
    expect(w.bk.N1.store.head().size).toBe(1);
  }, 60_000);

  it("a notary that sees one cent changed refuses its share: the hash it recomputes, or the CFO's signature, no longer match", async () => {
    const w = await world();
    await cosigned(w);
    const t = { ...(w.terms as unknown as Terms & { amount: string }) };
    const cent = (BigInt(t.amount.replace(".", "")) + 1n).toString();
    const changed = canonicalTerms({ ...t, amount: `${cent.slice(0, -2)}.${cent.slice(-2)}` } as Terms);
    expect(await ask(w, "N1", releaseBody(w, { terms: changed, sha: termsHash(w.terms as unknown as Terms) }).body)).toMatchObject({ ok: false, code: "hash_mismatch" });
    expect(await ask(w, "N1", releaseBody(w, { terms: changed }).body)).toMatchObject({ ok: false, code: "not_approved" });
    expect(w.bk.N1.store.head().size).toBe(0);
    // And in the ledger: one cent changed after the signature, Purser asks no notary at all.
    w.db.prepare("UPDATE proposals SET terms_json = json_set(terms_json, '$.amount', ?) WHERE proposal_id = ?").run(`${cent.slice(0, -2)}.${cent.slice(-2)}`, w.proposalId);
    const asked = w.calls.length;
    await expect(w.run()).rejects.toThrow();
    expect(w.calls.slice(asked).filter((c) => c.path === "/v1/bank-key/release")).toEqual([]);
    expect(w.rail.transfers).toEqual([]);
  }, 60_000);

  it("below the first tier (code approves within the CFO's limit), each notary releases only up to the manifest's day cap", async () => {
    const capped = await world({ tiers: ["500.00", "1000.00"] });
    await expect(capped.run()).rejects.toThrow("alone_cap");
    expect(capped.rail.transfers).toEqual([]);
    const allowed = await world({ tiers: ["500.00", "1000.00"], aloneDayMax: "300.00" });
    await allowed.run();
    expect(allowed.rail.transfers).toHaveLength(1);
  }, 120_000);
});

describe("refusals: wait, never fall back; zeroise; no plaintext", () => {
  it("notaries down: the payment waits, recorded, never on a stored key; once they answer, the same approval pays", async () => {
    const w = await world();
    process.env.AIRWALLEX_CLIENT_ID = TEST_CLIENT_ID;
    process.env.AIRWALLEX_API_KEY = TEST_API_KEY; // even the real key in the environment is not used
    await expect(w.run(new Set(["N1", "N2"]))).rejects.toThrow(BankKeyWaiting);
    expect(w.rail.transfers).toEqual([]);
    expect(w.auth.logins).toEqual([]);
    expect(status(w.db, w.proposalId)).toBe("APPROVED");
    expect(events(w.db, "bank_key.unreachable").length).toBeGreaterThanOrEqual(2);
    delete process.env.AIRWALLEX_API_KEY;
    await w.run();
    expect(w.rail.transfers).toHaveLength(1);
  }, 60_000);

  it("the rebuilt key is wiped after its one login, cannot be used twice, and the token is forgotten when the payment ends", async () => {
    const w = await world();
    await cosigned(w);
    const held = await releaseBankKey(w.db, w.proposalId, { executor: w.executor, transport: w.transport() });
    expect(held.isWiped()).toBe(false);
    const access = await quorumAccessToken(held, airwallexLogin({ fetchImpl: w.auth.fetchImpl }));
    expect(held.isWiped()).toBe(true);
    await expect(held.useOnce(async () => 1)).rejects.toThrow("used once already");
    expect(w.auth.logins).toEqual([{ ok: true, at: expect.any(Number) as unknown as number }]);
    expect(w.auth.valid(await access.token())).toBe(true);
    access.forget();
    await expect(access.token()).rejects.toThrow(BankKeyWaiting);
    expect(events(w.db, "bank_key.wiped")).toHaveLength(1);
    // Through execute(): the token handed to the rails is forgotten once the payment ends.
    const w2 = await world();
    let seen: { token(): Promise<string> } | null = null;
    await w2.run(undefined, { railsFor: (a) => { seen = a; return w2.auth.guardedRails(w2.rail, a); } });
    expect(w2.rail.transfers).toHaveLength(1);
    await expect(seen!.token()).rejects.toThrow(BankKeyWaiting);
  }, 120_000);

  it("pays once with all valid, and no plaintext key or share is in the ledger, the audit, the notaries' logs or their files", async () => {
    const w = await world();
    await w.run();
    expect(status(w.db, w.proposalId)).toBe("EXECUTED");
    expect(w.rail.transfers).toHaveLength(1);
    expect(w.rail.transfers[0]!.requestId).toBe(w.terms.transfer_request_id);
    expect(events(w.db, "bank_key.released").map((e) => (JSON.parse(e.payload_json) as { notary: string }).notary)).toEqual(["N1", "N2"]);
    expect(events(w.db, "bank_key.release_used")).toHaveLength(1);
    expect(bankKeyReleaseLog(w.db)).toMatchObject({ size: 2, root: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown as string });
    const secrets = [TEST_API_KEY, Buffer.from(TEST_API_KEY).toString("hex"), Buffer.from(TEST_API_KEY).toString("base64")];
    const tables = (w.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    const ledger = tables.map((t) => JSON.stringify(w.db.prepare(`SELECT * FROM "${t}"`).all())).join("\n");
    const files = NAMES.flatMap((n) => readdirSync(w.notaries[n].dir).map((f) => readFileSync(join(w.notaries[n].dir, f), "utf8"))).join("\n");
    for (const s of secrets) {
      expect(ledger).not.toContain(s);
      expect(JSON.stringify(w.logs)).not.toContain(s);
      expect(files).not.toContain(s);
    }
    // The notaries' logs name the hash and request id, never the terms or a sealed share.
    const lines = JSON.stringify(w.logs.filter((l) => l.route === "/v1/bank-key/release"));
    expect(lines).toContain(w.terms.transfer_request_id);
    expect(lines).not.toContain("sealed");
    // Each notary's release log is a hash chain over hashes and ids.
    expect(w.bk.N1.store.head().size).toBe(1);
    expect(w.bk.N2.store.head().size).toBe(1);
  }, 60_000);

  it("invariant 3 still holds: a lost answer is adopted by request id on the same token, never sent twice", async () => {
    const w = await world();
    w.rail.loseNextTransferAnswer = true;
    await w.run().catch(() => undefined);
    expect(w.rail.transfers).toHaveLength(1);
    expect(w.rail.transfers[0]!.requestId).toBe(w.terms.transfer_request_id);
    // A second run is a new execution: it needs a new release, which nobody is asked for once a key was used: no resend.
    await w.run().catch(() => undefined);
    expect(w.rail.transfers).toHaveLength(1);
  }, 60_000);
});

describe("the same payment asks again (outside reading of 24 Dec 2026: one notary off at the wrong moment, and it could never be paid)", () => {
  /** Only the date moves; the notaries, the ledger and the stand-in bank all read it. */
  const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);
  const releases = (w: World, n: NotaryName) => w.calls.filter((c) => c.notary === n && c.path === "/v1/bank-key/release").length;
  const failedLogin: Partial<BankKeyDeps> = { login: airwallexLogin({ fetchImpl: (async () => new Response("{}", { status: 503 })) as typeof fetch }) };
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("N2 was off when N1 released: too soon asks nobody and says when; after the wait the same approval pays, once, under the same request id", async () => {
    const w = await world();
    await expect(w.run(new Set(["N2"]))).rejects.toThrow("only N1 did");
    const asked = releases(w, "N1");
    later(1);
    await expect(w.run()).rejects.toThrow(/N1.* can release again for this payment after \d{4}-/);
    // Nothing was burnt meanwhile: neither notary released.
    expect([releases(w, "N1"), releases(w, "N2")]).toEqual([asked, 0]);
    expect(w.rail.transfers).toEqual([]);
    later(3);
    await w.run();
    expect(status(w.db, w.proposalId)).toBe("EXECUTED");
    expect(w.rail.transfers.map((t) => t.requestId)).toEqual([w.terms.transfer_request_id]);
    expect([w.bk.N1.store.head().size, w.bk.N2.store.head().size]).toEqual([2, 1]);
  }, 120_000);

  it("while N2 stays off, N1 is not asked again: the wait does not use up its releases", async () => {
    const w = await world();
    for (let i = 0; i < 4; i++) { await expect(w.run(new Set(["N2"]))).rejects.toThrow(BankKeyWaiting); later(4); }
    expect(w.bk.N1.store.head().size).toBe(1);
    await w.run();
    expect(w.rail.transfers).toHaveLength(1);
  }, 120_000);

  it("the bank's login failed after the shares came: nothing was sent, and after the wait the same approval pays once", async () => {
    const w = await world();
    await expect(w.run(undefined, failedLogin)).rejects.toThrow("refused the released key's login (HTTP 503)");
    expect(status(w.db, w.proposalId)).toBe("APPROVED");
    await expect(w.run()).rejects.toThrow(BankKeyWaiting); // at once: no
    expect(w.rail.transfers).toEqual([]);
    later(4);
    await w.run();
    expect(w.rail.transfers).toHaveLength(1);
    expect(events(w.db, "bank_key.release_used")).toHaveLength(1);
  }, 120_000);

  it("once a release was used for the payout, no notary is asked again however long it waits: the payout is looked up, never sent twice", async () => {
    const w = await world();
    w.rail.loseNextTransferAnswer = true;
    await w.run().catch(() => undefined);
    expect(w.rail.transfers).toHaveLength(1);
    // The worst case: the ledger says it failed, so a run is let in.
    w.db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(w.proposalId);
    const asked = releases(w, "N1") + releases(w, "N2");
    later(6);
    await expect(w.run()).rejects.toThrow("a released key was used for this payout already");
    expect(releases(w, "N1") + releases(w, "N2")).toBe(asked);
    expect(w.rail.transfers).toHaveLength(1);
    // The execution guard says it itself, even with a second release on record.
    w.db.prepare("INSERT INTO bank_key_releases (nonce_sha256, proposal_id, terms_sha256, request_id, manifest_sha256, notaries, released_at, status) VALUES (?, ?, ?, ?, ?, 'N1,N2', ?, 'RELEASED')")
      .run("a".repeat(64), w.proposalId, termsHash(w.terms as unknown as Terms), w.terms.transfer_request_id, w.sealed.manifest_sha256, new Date().toISOString());
    expect(bankKeyRefusal(w.db, w.proposalId, termsHash(w.terms as unknown as Terms))).toContain("a released key was used for this payout already");
  }, 120_000);

  it("a ledger put back to before the payout forgets that a key was used: it may be released one, and still the bank makes no second transfer", async () => {
    const w = await world();
    await w.run();
    expect(w.rail.transfers).toHaveLength(1);
    w.db.exec("DELETE FROM transfers; DELETE FROM bank_key_releases; DELETE FROM bank_key_release_log; DELETE FROM payout_reservations; DELETE FROM money_steps");
    w.db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(w.proposalId);
    later(4);
    await w.run().catch(() => undefined);
    expect(w.bk.N1.store.head().size).toBe(2); // the notaries did release again: the request id is what holds
    expect(w.rail.transfers).toHaveLength(1);
  }, 120_000);

  it("a run that stopped before the payout row was written sent nothing: it may ask again, and pays once", async () => {
    const w = await world();
    // The bank stops answering once the run has begun on the released key.
    const dead = new Proxy(w.rail, { get: (t, k, r) => { const v = Reflect.get(t, k, r) as unknown; return typeof v !== "function" ? v : async (...a: unknown[]) => { if (events(w.db, "bank_key.release_used").length) throw new Error("the bank does not answer"); return (v as (...a: unknown[]) => unknown).apply(t, a); }; } });
    await expect(w.run(undefined, { railsFor: () => ({ rail: dead, sim: dead }) as never })).rejects.toThrow("the bank does not answer");
    expect(events(w.db, "bank_key.release_used")).toHaveLength(1);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM transfers WHERE request_id = ?").get(w.terms.transfer_request_id)).toEqual({ n: 0 });
    later(4);
    await w.run();
    expect(w.rail.transfers.map((t) => t.requestId)).toEqual([w.terms.transfer_request_id]);
  }, 120_000);

  it("the approval ran out meanwhile: the same bill, signed again, keeps its request id, is released a key, and pays once", async () => {
    const w = await world();
    await expect(w.run(undefined, failedLogin)).rejects.toThrow("HTTP 503");
    later(25);
    await expect(w.run()).rejects.toThrow();
    expect(w.rail.transfers).toEqual([]);
    expect(expireDue(w.db)).toContain(w.proposalId);
    const text = fixtureText();
    const out = await withOrigin(LICENCE_COMMAND, () => proposeInvoicePayment(w.db, w.rail, parseInvoiceFallback(text), text));
    if (out.kind !== "proposed") throw new Error(out.reason);
    const id = out.proposal.proposal_id;
    // A new approval, and the notaries hold it to its own signature: before the CFO signs, nothing is released.
    const [n1, n2] = [w.bk.N1.store.head().size, w.bk.N2.store.head().size];
    await expect(execute(w.db, id, undefined, hub, undefined, w.deps())).rejects.toThrow();
    expect([w.bk.N1.store.head().size, w.bk.N2.store.head().size]).toEqual([n1, n2]);
    await approveWith(w.db, w.cfo, id);
    await execute(w.db, id, undefined, hub, undefined, w.deps());
    expect(w.rail.transfers.map((t) => t.requestId)).toEqual([w.terms.transfer_request_id]);
  }, 120_000);

  it("the notary itself: again only once its last share no longer opens, five times at most, and never a used nonce", async () => {
    const w = await world();
    await cosigned(w);
    const first = releaseBody(w);
    const r = (await ask(w, "N1", first.body)).release!;
    later(1);
    expect(Date.parse(r.not_after)).toBeGreaterThan(Date.now());
    expect(await ask(w, "N1", releaseBody(w).body)).toMatchObject({ ok: false, code: "already_released", reason: expect.stringContaining("again after") as unknown as string });
    later(2);
    // The old nonce gets nothing, however old it is.
    expect(await ask(w, "N1", releaseBody(w, { nonce: first.nonce }).body)).toMatchObject({ ok: false, code: "replay" });
    expect(await ask(w, "N1", releaseBody(w).body)).toMatchObject({ ok: true });
    later(-2);
    expect(await ask(w, "N1", releaseBody(w).body)).toMatchObject({ ok: false, code: "already_released" }); // a clock put back is no wait
    later(2);
    for (let i = 3; i <= 5; i++) { later(3); expect(await ask(w, "N1", releaseBody(w).body), String(i)).toMatchObject({ ok: true }); }
    later(3);
    expect(await ask(w, "N1", releaseBody(w).body)).toMatchObject({ ok: false, code: "already_released", reason: expect.stringContaining("5 times") as unknown as string });
    // It counts from its own file, so a restart forgets nothing.
    const again = new nk.BankKeyStore(w.notaries.N1.dir);
    expect(again.releasesFor(COMPANY, { request_id: first.rid, terms_sha256: first.sha, nonce_sha256: "0".repeat(64) })).toHaveLength(5);
  }, 120_000);

  it("another payment never rides on it: this request id with another payment, or on record without saying which, these terms under another id, another executor: refused after any wait", async () => {
    const w = await world();
    await cosigned(w);
    const b = releaseBody(w);
    const { type: _t, m: _m, ...vault } = w.bk.N1.store.vault(COMPANY)!;
    const past = new Date(Date.now() - 600 * 60_000).toISOString();
    const base = { company: COMPANY, manifest_sha256: w.sealed.manifest_sha256, terms_sha256: b.sha, request_id: b.rid, nonce_sha256: "1".repeat(64), executor: "runner", executor_kid: "2".repeat(64), below_tier_cents: "0", released_at: past, not_after: past, release_sha256: "3".repeat(64) };
    const refused = { ok: false, code: "already_released", reason: expect.stringContaining("another") as unknown as string };
    const cases = [{ terms_sha256: "4".repeat(64), payment_sha256: "5".repeat(64) }, { terms_sha256: "4".repeat(64) }, { request_id: `${b.rid}-2` }, { executor: "other" }];
    for (const [i, other] of cases.entries()) {
      const store = new nk.BankKeyStore(mkdtempSync(join(tmpdir(), "bk-other-")));
      store.addVault(vault);
      store.recordRelease({ ...base, ...other });
      expect(nk.releaseShare(w.notaries.N1.deps, { kem: w.bk.N1.kem, store }, releaseBody(w).body), String(i)).toMatchObject(refused);
      expect(store.head().size).toBe(1);
    }
    // The control: the same record for exactly this payment lets it ask again.
    const store = new nk.BankKeyStore(mkdtempSync(join(tmpdir(), "bk-same-")));
    store.addVault(vault);
    store.recordRelease(base);
    expect(nk.releaseShare(w.notaries.N1.deps, { kem: w.bk.N1.kem, store }, releaseBody(w).body)).toMatchObject({ ok: true });
  }, 120_000);

  it("below the first tier the day's cap counts a payment once, not once per try, and still holds", async () => {
    const w = await world({ tiers: ["500.00", "1000.00"], aloneDayMax: "300.00" });
    await expect(w.run(undefined, failedLogin)).rejects.toThrow("HTTP 503");
    const cents = w.bk.N1.store.releasedBelowTier(COMPANY, new Date());
    later(4);
    await w.run();
    expect(w.rail.transfers).toHaveLength(1);
    expect(w.bk.N1.store.head().size).toBe(2);
    expect(w.bk.N1.store.releasedBelowTier(COMPANY, new Date())).toBe(cents);
  }, 120_000);
});

describe("a restart never resumes a payout on the host's own key", () => {
  it("an Airwallex payout left EXECUTING by a crash is not resumed under the quorum: nothing is sent, the reconciliation adopts it", async () => {
    const w = await world();
    // The crash: the payout had begun (EXECUTING) when the process died. The host still holds a key and its own rail.
    w.db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(w.proposalId);
    process.env.AIRWALLEX_CLIENT_ID = TEST_CLIENT_ID;
    process.env.AIRWALLEX_API_KEY = TEST_API_KEY;
    const out = await resumeInterrupted(w.db, async (d, id) => { await executeInvoicePayment(d, w.rail, w.rail, id); });
    expect(out.find((o) => o.id === w.proposalId)?.outcome).toContain("is not resumed after a restart");
    expect(w.rail.transfers).toEqual([]);
    expect(w.calls.filter((c) => c.path === "/v1/bank-key/release")).toEqual([]);
  }, 60_000);
});

describe("a stop or a pause works without the notaries", () => {
  it("with the quorum on and every notary down, the emergency stop and a pause run (they move no money)", async () => {
    const w = await world();
    const stop = proposePolicyChange(w.db, { changes: [{ key: "freeze", to: "on" }], reason: "incident" }, "human");
    await approveWith(w.db, w.cfo, stop.proposal_id);
    // The stop is applied; only the card sync afterwards says this test world has no Issuing keys.
    const after = await execute(w.db, stop.proposal_id, undefined, hub, undefined, w.deps(new Set(["N1", "N2", "N3"]))).then(() => null, (e: Error) => e);
    expect(after === null || (!(after instanceof BankKeyWaiting) && after.message.includes("card is not updated"))).toBe(true);
    expect(frozen(w.db)).toBe(true);
    expect(status(w.db, stop.proposal_id)).toBe("EXECUTED");
    // A pause (agents on): the chain step is a stand-in that revokes the agent's mandate; no notary and no bank key.
    process.env.KIT11_AGENTS = "on";
    try {
      const pause = proposePolicyChange(w.db, { changes: [{ key: "pause.sourcing", to: "on" }], reason: "incident" }, "human");
      await approveWith(w.db, w.cfo, pause.proposal_id);
      await executePauseChange(w.db, pause.proposal_id, { revoke: async () => ({ tx: `0x${"1".repeat(64)}`, credential_hash: "0xold" }), resume: async () => { throw new Error("not asked"); } } as unknown as PauseChain);
      expect(paused(w.db, "sourcing")).toBe(true);
    } finally {
      delete process.env.KIT11_AGENTS;
    }
    expect(bankKeyRefusal(w.db, stop.proposal_id, "0".repeat(64))).toBeNull();
    expect(w.calls.filter((c) => c.path === "/v1/bank-key/release")).toEqual([]);
  }, 60_000);
});

describe("the setting", () => {
  it("covers the Airwallex payouts only: other rails keep their own credentials", () => {
    expect([...AIRWALLEX_PAYOUT_KINDS].sort()).toEqual(["invoice_payment", "payment_batch", "supplier_payment"]);
  });

  it("off loosens (the CFO signs it); on tightens; unreadable loosens", () => {
    expect(PAYMENT_CONTROL_RULES.find((r) => r.key === BANK_KEY_QUORUM_KEY)).toMatchObject({ kind: "choice", choices: ["off", "auto", "on"], fallback: "auto" });
    for (const [from, to, looser] of [["on", "off", true], ["on", "auto", true], ["auto", "off", true], ["", "off", true], ["off", "on", false], ["auto", "on", false], ["off", "auto", false], ["on", "garbage", true], ["", "on", false]] as const) {
      expect(loosens({ key: BANK_KEY_QUORUM_KEY, from, to })).toBe(looser);
    }
  });

  it("auto: on once notaries and a sealed key exist; off is honoured only without a pin; a pin outside the ledger keeps it on", async () => {
    const w = await world();
    expect(bankKeyQuorumOn(w.db)).toBe(true);
    w.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'off', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(BANK_KEY_QUORUM_KEY, new Date().toISOString());
    expect(bankKeyQuorumOn(w.db)).toBe(false);
    useBankKeyPin(w.db, w.sealed.manifest_sha256);
    expect(bankKeyQuorumOn(w.db)).toBe(true);
    // A database writer that deletes the manifest under a pin gets a wait, not a fallback.
    w.db.exec("DELETE FROM bank_key_manifests");
    await expect(w.run()).rejects.toThrow("no sealed bank key is on record");
    expect(w.rail.transfers).toEqual([]);
    useBankKeyPin(w.db, null);
    // Without notaries (a company that never adopted a policy): auto is off, payments run as before.
    const plain = await notaryWorld({ adopt: false });
    expect(bankKeyQuorumOn(plain.db)).toBe(false);
  }, 120_000);
});

describe("the two sides agree on the bytes", () => {
  it("Purser seals, the notary opens; the notary seals, Purser opens; the framing is the same", () => {
    const w = wire.oneUseKem();
    const seed = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const nkey = ml_kem768_x25519.keygen(seed);
    const b = { company: "c", manifest_sha256: "a".repeat(64), notary_key_id: "b".repeat(16), kem_kid: "c".repeat(64) };
    expect(Buffer.from(wire.storeBinding(b))).toEqual(Buffer.from(nk.storeBinding(b)));
    const rb = { company: "c", manifest_sha256: "a".repeat(64), terms_sha256: "d".repeat(64), request_id: "r-1", nonce: "n", not_after: "2026-12-04T00:00:00.000Z", notary_key_id: "b".repeat(16), executor_kid: "e".repeat(64) };
    expect(Buffer.from(wire.releaseBinding(rb))).toEqual(Buffer.from(nk.releaseBinding(rb)));
    expect(wire.kemKid(nkey.publicKey)).toBe(nk.kemKid(nkey.publicKey));
    const plain = new Uint8Array([1, 2, 3, 4]);
    expect(nk.openBound(nkey.secretKey, wire.sealBound(nkey.publicKey, plain, wire.storeBinding(b)), nk.storeBinding(b))).toEqual(plain);
    expect(wire.openBound(w.secretKey, w.publicKey, nk.sealBound(w.publicKey, plain, nk.releaseBinding(rb)), wire.releaseBinding(rb))).toEqual(plain);
  });

  it("the ceremony wipes the credential it was given, and k shares rebuild exactly it", () => {
    const cred = wire.encodeAirwallexCredential(TEST_CLIENT_ID, TEST_API_KEY);
    const copy = new Uint8Array(cred);
    const split = wire.splitCredential(copy, 3, 5);
    expect(Buffer.from(wire.combineShareBytes([split.shares[4]!, split.shares[0]!, split.shares[2]!], { setId: split.setId, commitment: split.commitment, k: 3 }))).toEqual(Buffer.from(cred));
    const notaries = [0, 1, 2].map((i) => { const k = wire.oneUseKem(); return { name: `N${i + 1}`, key_id: String(i).repeat(16), kemPublic: k.publicKey }; });
    const given = new Uint8Array(cred);
    const out = sealBankKey(given, { company: "co", currency: "EUR", k: 2, notaries, executors: [{ name: "runner", ed25519: "A".repeat(43), ml_dsa_65: "A".repeat(2603) }] });
    expect(given.every((x) => x === 0)).toBe(true);
    expect(out.shares.map((s: SealedShareFile) => s.notary)).toEqual(["N1", "N2", "N3"]);
    expect(JSON.stringify(out)).not.toContain(TEST_API_KEY);
  });
});

describe("in production: the runner's and the engine's notary transport from their environment (src/notary/linkSetup.ts)", () => {
  /** Notaries that each hold a link key and Purser's pinned link keys; `required`: plaintext is refused. */
  function linkedNotaries(w: World, required: boolean) {
    const seed = new Uint8Array(randomBytes(32));
    const purser = linkIdentityFromSeed(seed);
    const purserPin = { ed25519: linkPin(purser).ed25519, ml_dsa_65: linkPin(purser).ml_dsa_65, key_id: purser.keyId };
    const linked = Object.fromEntries(NAMES.map((n) => {
      const kem = linkKemFromSeed(new Uint8Array(randomBytes(32)));
      const handle = handler(w.notaries[n].deps, { log: () => {}, bankKey: w.bk[n], link: { kem, purser: purserPin, required } });
      return [n, { handle, pin: { ...pinOf(w.notaries[n].keys), kem_public_key: Buffer.from(kem.publicKey).toString("base64url") } satisfies LinkPin }];
    })) as Record<NotaryName, { handle: ReturnType<typeof handler>; pin: LinkPin }>;
    const paths: string[] = [];
    const raw: NotaryTransport = async (url, body) => {
      const n = NAMES.find((k) => url.startsWith(URLS[k]))!;
      paths.push(new URL(url).pathname);
      const a = linked[n].handle("POST", new URL(url).pathname, body, "purser-test");
      return { status: a.status, text: JSON.stringify(a.body) };
    };
    const dir = mkdtempSync(join(tmpdir(), "purser-link-"));
    const seedFile = join(dir, "notary-link.seed");
    writeFileSync(seedFile, `${Buffer.from(seed).toString("hex")}\n`, { mode: 0o600 });
    const pinsFile = join(dir, "notary-link-pins.json");
    const pins = Object.fromEntries(NAMES.map((n) => [URLS[n], linked[n].pin]));
    writeFileSync(pinsFile, JSON.stringify(pins));
    return { linked, raw, paths, seedFile, pinsFile, pins, dir, env: { PURSER_NOTARY_LINK_SEED: seedFile, PURSER_NOTARY_LINK_PINS: pinsFile } as NodeJS.ProcessEnv };
  }
  /** The payment as production runs it: no transport handed in, so the ledger's own (notaryTransportOf) carries everything. */
  const runAsProduction = (w: World) => execute(w.db, w.proposalId, undefined, hub, undefined, { executor: w.executor, login: airwallexLogin({ fetchImpl: w.auth.fetchImpl }), railsFor: (a) => w.auth.guardedRails(w.rail, a) });

  it("with a link configured, the co-signature asks and the release go over the link only, and it pays; notaries that require the link", async () => {
    const w = await world();
    const L = linkedNotaries(w, true);
    expect(useNotaryLinkFromEnv(w.db, L.env, L.raw)).toBe("link");
    await runAsProduction(w);
    expect(w.rail.transfers).toHaveLength(1);
    expect(L.paths.length).toBeGreaterThanOrEqual(3); // a co-signature ask and at least two releases
    expect(new Set(L.paths)).toEqual(new Set(["/v1/link"]));
    expect(w.bk.N1.store.head().size).toBe(1);
  }, 120_000);

  it("without one, the release goes as today: plaintext to /v1/bank-key/release, through the ledger's transport, and it pays", async () => {
    const w = await world();
    expect(useNotaryLinkFromEnv(w.db, {}, async () => { throw new Error("must not be used"); })).toBe("plaintext");
    await runAsProduction(w);
    expect(w.rail.transfers).toHaveLength(1);
    expect(w.calls.map((c) => c.path)).toContain("/v1/bank-key/release");
    expect(w.calls.map((c) => c.path)).not.toContain("/v1/link");
  }, 120_000);

  it("fails closed: a seed without pins, a seed readable by others, pins whose key id is not theirs: nothing is sent, the payment waits", async () => {
    const w = await world();
    const L = linkedNotaries(w, true);
    const badPins = join(L.dir, "bad-pins.json");
    writeFileSync(badPins, JSON.stringify({ ...L.pins, [URLS.N1]: { ...L.pins[URLS.N1]!, key_id: "0".repeat(16) } }));
    const openSeed = join(L.dir, "open.seed");
    writeFileSync(openSeed, readFileSync(L.seedFile), { mode: 0o644 });
    chmodSync(openSeed, 0o644);
    const cases: [NodeJS.ProcessEnv, RegExp][] = [
      [{ PURSER_NOTARY_LINK_SEED: L.seedFile }, /needs both/],
      [{ PURSER_NOTARY_LINK_PINS: L.pinsFile }, /needs both/],
      [{ ...L.env, PURSER_NOTARY_LINK_SEED: "" }, /PURSER_NOTARY_LINK_SEED set but empty/],
      [{ ...L.env, PURSER_NOTARY_LINK_PINS: badPins }, /refused \(the key_id is not the SHA-256 of these keys\)/],
      [{ ...L.env, PURSER_NOTARY_LINK_PLAINTEXT: URLS.N1 }, /link key pinned: link only/],
    ];
    if (process.platform !== "win32") cases.push([{ ...L.env, PURSER_NOTARY_LINK_SEED: openSeed }, /readable by others/]);
    for (const [env, why] of cases) {
      expect(useNotaryLinkFromEnv(w.db, env, L.raw)).toBe("link");
      await expect(runAsProduction(w)).rejects.toThrow(BankKeyWaiting);
      expect(L.paths, JSON.stringify(Object.keys(env))).toEqual([]);
      expect(w.rail.transfers).toEqual([]);
      expect(events(w.db, "bank_key.unreachable").map((e) => e.payload_json).join("\n")).toMatch(why);
    }
    // A notary base with no pin gets nothing in plaintext, unless named as not moved to the link yet.
    const onlyN1 = join(L.dir, "n1-pins.json");
    writeFileSync(onlyN1, JSON.stringify({ [URLS.N1]: L.pins[URLS.N1] }));
    const sent: string[] = [];
    const t = notaryTransportOfAfter(w.db, { ...L.env, PURSER_NOTARY_LINK_PINS: onlyN1 }, async (url) => { sent.push(url); return { status: 200, text: "{}" }; });
    await expect(t(`${URLS.N2}/v1/bank-key/release`, "{}")).rejects.toThrow(/no link key is pinned/);
    const t2 = notaryTransportOfAfter(w.db, { ...L.env, PURSER_NOTARY_LINK_PINS: onlyN1, PURSER_NOTARY_LINK_PLAINTEXT: URLS.N2 }, async (url) => { sent.push(url); return { status: 200, text: "{}" }; });
    await t2(`${URLS.N2}/v1/bank-key/release`, "{}");
    expect(sent).toEqual([`${URLS.N2}/v1/bank-key/release`]);
  }, 120_000);

  it("refuses plaintext at the point of use: the link set in the environment and nothing installed (as the autopilot, the approvals page, a switch-on call execute()), it goes over the link or nowhere", async () => {
    // Notaries that would ACCEPT plaintext (not required): a request sent in plaintext would be answered and recorded.
    const w = await world({ installed: false });
    const L = linkedNotaries(w, false);
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      fetched.push(new URL(url).pathname);
      const r = await L.raw(url, init.body);
      return new Response(r.text, { status: r.status });
    });
    try {
      vi.stubEnv("PURSER_NOTARY_LINK_SEED", L.seedFile);
      vi.stubEnv("PURSER_NOTARY_LINK_PINS", L.pinsFile);
      await runAsProduction(w);
      expect(w.rail.transfers).toHaveLength(1);
      expect(fetched.length).toBeGreaterThanOrEqual(3); // the co-signature ask and the releases
      expect(new Set(fetched)).toEqual(new Set(["/v1/link"]));
      // An empty seed (PURSER_NOTARY_LINK_SEED=) is a misconfiguration, not "no link": nothing is sent at all.
      for (const [seed, pins] of [["", L.pinsFile], [L.seedFile, ""], ["", ""]] as const) {
        const w2 = await world({ installed: false });
        const L2 = linkedNotaries(w2, false);
        fetched.length = 0;
        vi.stubGlobal("fetch", async (url: string, init: { body: string }) => { fetched.push(new URL(url).pathname); const r = await L2.raw(url, init.body); return new Response(r.text, { status: r.status }); });
        vi.stubEnv("PURSER_NOTARY_LINK_SEED", seed === "" ? "" : L2.seedFile);
        vi.stubEnv("PURSER_NOTARY_LINK_PINS", pins === "" ? "" : L2.pinsFile);
        await expect(runAsProduction(w2)).rejects.toThrow();
        expect(fetched, `seed=${JSON.stringify(seed)} pins=${JSON.stringify(pins)}`).toEqual([]);
        expect(L2.paths).toEqual([]);
        expect(w2.rail.transfers).toEqual([]);
        expect(events(w2.db, "notary.unreachable").map((e) => e.payload_json).join("\n")).toMatch(/misconfigured, nothing is sent: PURSER_NOTARY_LINK_(SEED|PINS)( and PURSER_NOTARY_LINK_PINS)? set but empty/);
      }
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  }, 120_000);

  it("the engine installs it at start from its environment (an engine that is an executor releases over the link); none configured, it keeps the ledger's transport", async () => {
    const w = await world();
    const L = linkedNotaries(w, true);
    const ledger = (env: NodeJS.ProcessEnv, before?: NotaryTransport) => {
      const db = openDb(":memory:");
      const kept = new Map<string, Buffer>();
      useDocStore(db, { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (path) => kept.get(path)! });
      if (before) useNotaryTransport(db, before);
      const bank = standInBank({ load: () => null, save: () => {} });
      new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Cloud Co", lang: "en" }, vault: null, feed: null, notaryLinkEnv: env });
      return db;
    };
    // Configured: the engine's transport is the link (an unpinned notary gets nothing; nothing touches the network).
    await expect(notaryTransportOf(ledger(L.env))("https://elsewhere.notary.test/v1/bank-key/release", "{}")).rejects.toThrow(/no link key is pinned/);
    await expect(notaryTransportOf(ledger({ PURSER_NOTARY_LINK_SEED: L.seedFile }))(`${URLS.N1}/v1/bank-key/release`, "{}")).rejects.toThrow(/misconfigured.*needs both/);
    // Not configured: the transport the ledger had stays.
    const plain: NotaryTransport = async () => ({ status: 418, text: "plain" });
    expect(await notaryTransportOf(ledger({}, plain))(`${URLS.N1}/v1/bank-key/release`, "{}")).toEqual({ status: 418, text: "plain" });
  });
});

/** The ledger's transport right after the link is set up from `env` over `inner`. */
function notaryTransportOfAfter(db: DB, env: NodeJS.ProcessEnv, inner: NotaryTransport): NotaryTransport {
  useNotaryLinkFromEnv(db, env, inner);
  return notaryTransportOf(db);
}
