// One probe per scheme of the crypto-agility switch (src/config/cryptoAgility.ts) and per verifier that reads it: each
// makes a genuine record of that scheme (or, for the anchor seal, a record shaped to reach the suite check) and asks the
// product's own verifier about it. test/crypto-agility.test.ts runs every probe with the list as committed and with
// its scheme switched off; test/crypto-drill.test.ts runs them under the override npm run crypto-drill sets.
// No network, no secret: every key is made here and thrown away.
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { CHECKPOINT_SCHEMA, checkpointId, INTENT_SCHEMA, keyIdOf, rawPublicKey, signCheckpoint, signIntent, verifyCheckpointedLedger } from "../../src/audit/checkpoint.js";
import { pqSignerFor, type PqLevel } from "../../src/audit/pq.js";
import { ICC_MLE_CLASSICAL, ICC_MLE_HYBRID, iccMleRefusal } from "../../src/icc/pqTransport.js";
import { SEAL_CONTEXT, SEAL_SCHEMA, SUITE_FALCON_R3, SUITE_FN_DSA, SUITE_FULL, SUITE_FULL_87, SUITE_NO_LATTICE, verifySeal, ZOO_SEAL_SUITES } from "../../src/anchor/rootSeal.js";
import { extraLegKeyFromSeed, signExtraLeg, verifyExtraLegs } from "../../src/crypto/pqzoo/artifactLeg.js";
import { ZOO_SIG_IDS, type ZooSigId } from "../../src/crypto/pqzoo/families.js";
import { artifactSignatureRefusal } from "../../src/crypto/artifactSignature.js";
import { formatSignatureFile, generateHssKey, HSS_CONTEXTS, signAtReservedIndex, verifySignatureFile } from "../../src/crypto/lms/signer.js";
import { ANCHOR_SCHEMA } from "../../src/anchor/head.js";
import { FHE_PROTOTYPE_ENV, MPC_TLS_PROTOTYPE_ENV, type SchemeKind } from "../../src/config/cryptoAgility.js";
import { MPC_TLS_SCHEME, verifyTransferReceipt } from "../../src/proof/mpcTls.js";
import { fheRefusal } from "../../src/fhe/gate.js";
import { FHE_SCHEME } from "../../src/fhe/params.js";
import type { PasskeyRow } from "../../src/passkey/ledger.js";
import { loadPasskeyMlDsa } from "../../src/passkey/mlDsa.js";
import { challengeFor, rawChallengeFor, verifyStoredSignature, type ChallengeRule } from "../../src/passkey/storedSignature.js";
import { verifyApprovalSignature } from "../../src/passkey/webauthn.js";
import type { ProofBundle } from "../../src/proof/bundle.js";
import { verifyProofBundleNode } from "../../src/proof/bundleNode.js";
import { pqProofVerify, signProofBundle } from "../../src/proof/bundleSignature.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { sha256Hex } from "../../src/lib/terms.js";
import { seal, sealKeyring, sealWith, unsealWith } from "../../cloud/src/sealed.js";
import { sqliteSql } from "../../cloud/src/node.js";
import { openUnderDek, sealUnderDek } from "../../cloud/src/tenantDek.js";
import { parseTrace, verdict } from "../../scripts/pq-tls-check.js";
import { kekRefId, openEnvelope, sealEnvelope, type TenantKek } from "../../cloud/src/envelope.js";
import type { Kek, KekContext } from "../../src/crypto/kek/kek.js";
import { generateRecipient } from "../../src/crypto/pqenc/keys.js";
import { openWithLocalKey, openWithRecipient, sealToRecipient, sealWithLocalKey } from "../../src/crypto/pqenc/envelope.js";
import { SUITE_LOCAL, SUITE_TWO_FAMILY, SUITE_X_WING, SUITE_X_WING_FRODO, SUITE_X_WING_HQC_V51, SUITE_X_WING_MCELIECE, resolveSuite, SUITE_ML_KEM_1024 } from "../../src/crypto/pqenc/suites.js";
import { issueAttestation, verifyAttestation } from "../../src/ap2/attestation.js";
import { publicKeyOf } from "../../src/ap2/sign.js";
import { newHybridKeyText } from "../../src/policy/agentIdentity.js";
import { SUITE_ED25519, SUITE_HYBRID_65, SUITE_HYBRID_87, type AgentSuite } from "../../src/crypto/agentIdentitySuite.js";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { PqAuthenticator, type PqAlg } from "./pqAuthenticator.js";
import { PSI_SUITE } from "../../src/fraudintel/suite.js";
import { checkProposal, contributeCase } from "../../src/fraudintel/ledger.js";
import { addPayee, confirmedFraud, FRAUD_IBAN, fraudIntelWorld, NOW as PSI_NOW, pendingPayment } from "../fakes/fraudIntel.js";
import { dealerKeygen, THRESHOLD_SCHEME_IDS, type Level } from "../../src/crypto/threshold/mlDsa.js";
import { accept, CHANNEL_SUITE, channelServerKey, initiate, open as channelOpen, seal as channelSeal } from "../../src/approve/pqchannel/ratchet.js";
import { MemoryNonceStore, PQ_CHANNEL_SCHEME, signerFromSeed, signRequest, verifyRequest } from "../../src/crypto/pqChannelAuth.js";
import { LINK_SCHEME, linkIdentityFromSeed, openRequest, openResponse, pinOf, sealRequest, sealResponse } from "../../src/notary/link.js";

/** What a verifier said: accepted, or refused with its reason. */
export interface ProbeResult { ok: boolean; reason: string }
export interface Probe {
  /** The scheme it exercises, as the switch names it. */
  scheme: `${SchemeKind}:${string}`;
  /** Which verifier. */
  where: string;
  /** True when the record is genuine (accepted while the scheme is on); false when it only reaches the suite check. */
  genuine: boolean;
  /** Other schemes the record also rests on (a passkey signature on its challenge version). */
  needs?: string[];
  /** A scheme the code knows and the committed list leaves off (HQC-256, no implementation yet): refused, naming the switch, as committed. */
  committedOff?: true;
  run(): Promise<ProbeResult>;
}

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const HASH = sha256Hex("the exact terms of the drill");
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const row = (credentialId: string, cose: Uint8Array): PasskeyRow => ({ credential_id: credentialId, public_key: b64(cose), counter: 0, transports: null, rp_id: RP, origin: ORIGIN, label: "cfo", aaguid: null, registration_json: "{}", enrolled_at: "2026-11-20T10:00:00Z", status: "ACTIVE" });

/** The COSE key in a registration's authenticator data. */
function coseOf(attestationObject: string): Uint8Array {
  const att = isoCBOR.decodeFirst<Map<string, Uint8Array>>(new Uint8Array(Buffer.from(attestationObject, "base64url")));
  const auth = Buffer.from(att.get("authData")!);
  return auth.subarray(55 + auth.readUInt16BE(53));
}

interface Phone { pk: PasskeyRow; signWith(challenge: string): AuthenticationResponseJSON }
function es256(): Phone {
  const p = new FakeAuthenticator();
  return { pk: row(p.credentialId, coseOf(p.register({ challenge: "x", origin: ORIGIN, rpId: RP }).response.attestationObject)), signWith: (challenge) => p.sign({ challenge, origin: ORIGIN, rpId: RP, counter: 1 }) };
}
function rs256(): Phone {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = publicKey.export({ format: "jwk" });
  const id = b64(Buffer.from("rsa-drill-credential"));
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 3], [3, -257], [-1, Buffer.from(jwk.n!, "base64url")], [-2, Buffer.from(jwk.e!, "base64url")]]));
  return {
    pk: row(id, cose),
    signWith: (challenge) => {
      const authData = Buffer.concat([createHash("sha256").update(RP).digest(), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
      const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: ORIGIN, crossOrigin: false }));
      const signature = sign("sha256", Buffer.concat([authData, createHash("sha256").update(client).digest()]), privateKey);
      return { id, rawId: id, type: "public-key", response: { clientDataJSON: b64(client), authenticatorData: b64(authData), signature: b64(signature) }, clientExtensionResults: {} };
    },
  };
}
function mlDsa(alg: PqAlg): Phone {
  const p = new PqAuthenticator(alg);
  return { pk: row(p.credentialId, coseOf(p.register({ challenge: "x", origin: ORIGIN, rpId: RP }).response.attestationObject)), signWith: (challenge) => p.sign({ challenge, origin: ORIGIN, rpId: RP, counter: 1 }) };
}

const stored = (phone: () => Phone, challenge: (h: string) => string, rule: ChallengeRule = {}) => async (): Promise<ProbeResult> => {
  await loadPasskeyMlDsa();
  const ph = phone();
  const v = verifyStoredSignature(ph.signWith(challenge(HASH)), HASH, ph.pk, rule);
  return v.ok ? { ok: true, reason: "verified" } : { ok: false, reason: v.reason };
};
const live = (phone: () => Phone) => async (): Promise<ProbeResult> => {
  await loadPasskeyMlDsa();
  const ph = phone();
  const v = await verifyApprovalSignature(ph.signWith(challengeFor(HASH)), HASH, ph.pk, 0);
  return v.ok ? { ok: true, reason: "verified" } : { ok: false, reason: v.reason };
};

/** A chain of two checkpoints over an empty ledger, signed in `suite`, through the product's ledger verifier. */
const chain = (level: PqLevel | null) => async (): Promise<ProbeResult> => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pub = rawPublicKey(privateKey);
  const pq = level ? pqSignerFor(privateKey, level) : undefined;
  const genesis = "0".repeat(64);
  const one = signCheckpoint({ v: CHECKPOINT_SCHEMA, n: 1, entries: 0, head: genesis, ts: "2026-12-04T09:00:00.000Z", key_id: keyIdOf(pub), public_key: pub, prev: genesis }, privateKey, pq);
  const two = signCheckpoint({ v: CHECKPOINT_SCHEMA, n: 2, entries: 0, head: genesis, ts: "2026-12-04T09:05:00.000Z", key_id: keyIdOf(pub), public_key: pub, prev: checkpointId(one) }, privateKey, pq);
  const r = verifyCheckpointedLedger({ rows: [], checkpoints: `${JSON.stringify(one)}\n${JSON.stringify(two)}\n`, trusted: [pub] });
  return r.ok ? { ok: true, reason: "verified" } : { ok: false, reason: r.problems.map((p) => `${p.code}: ${p.detail}`).join("; ") };
};

/** A checkpoint, then a money row's intent after it (the row not committed: it excuses nothing), both in `level`'s suite. */
const intent = (level: PqLevel | null) => async (): Promise<ProbeResult> => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pub = rawPublicKey(privateKey);
  const pq = level ? pqSignerFor(privateKey, level) : undefined;
  const genesis = "0".repeat(64);
  const one = signCheckpoint({ v: CHECKPOINT_SCHEMA, n: 1, entries: 0, head: genesis, ts: "2026-12-04T09:00:00.000Z", key_id: keyIdOf(pub), public_key: pub, prev: genesis }, privateKey, pq);
  const i = signIntent({ v: INTENT_SCHEMA, seq: 1, row_hash: "b".repeat(64), ts: "2026-12-04T09:01:00.000Z", key_id: keyIdOf(pub), public_key: pub }, privateKey, pq);
  const r = verifyCheckpointedLedger({ rows: [], checkpoints: `${JSON.stringify(one)}\n${JSON.stringify(i)}\n`, trusted: [pub] });
  return r.ok ? { ok: true, reason: "verified" } : { ok: false, reason: r.problems.map((p) => `${p.code}: ${p.detail}`).join("; ") };
};

/** The committed sample bundle, countersigned at `level`, through the Node verifier. */
const bundle = (level: PqLevel) => async (): Promise<ProbeResult> => {
  const sample = JSON.parse(readFileSync(new URL("../../docs/proof/try-paid.json", import.meta.url), "utf8")) as ProofBundle;
  const { privateKey } = generateKeyPairSync("ed25519");
  const pub = rawPublicKey(privateKey);
  const signed = signProofBundle({ ...sample, purser_signature: undefined }, { key: privateKey, publicKey: pub, keyId: keyIdOf(pub), pq: pqSignerFor(privateKey, level) });
  const r = await verifyProofBundleNode(signed, { pqVerify: pqProofVerify, trusted: [pub, pqSignerFor(privateKey, level).publicKey] });
  const c = r.checks.find((x) => x.check === "purser signature");
  return r.purser.state === "verified" ? { ok: true, reason: "verified" } : { ok: false, reason: c?.detail ?? r.purser.words };
};

/** A seal record shaped to reach the suite check (its legs are missing: never a genuine seal). */
const sealRecord = (suite: string) => async (): Promise<ProbeResult> => {
  const subject = { schema: ANCHOR_SCHEMA, root: "a".repeat(64), count: 1 } as const;
  const r = await verifySeal({ schema: SEAL_SCHEMA, suite, context: SEAL_CONTEXT, subject, sealed_at: "2026-12-04T09:00:00.000Z", legs: [] }, subject, { ed25519: "", "slh-dsa-sha2-192s": "" });
  return r.ok ? { ok: true, reason: "verified" } : { ok: false, reason: `${r.reason}: ${r.detail}` };
};

const sealed = (format: "v1" | "v2") => async (): Promise<ProbeResult> => {
  const ring = await sealKeyring(Buffer.alloc(32, 7).toString("base64"));
  const aad = "purser-oauth|t_drill|xero|access_token";
  const value = format === "v1" ? await seal(ring.current.v1, "drill", aad) : await sealWith(ring, "oauth", "drill", aad);
  try {
    return { ok: (await unsealWith(ring, "oauth", value, aad)) === "drill", reason: "opened" };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
};

/** A value under a company's data key (cloud/src/tenantDek.ts), the data key kept in an in-memory database. */
const v4 = async (): Promise<ProbeResult> => {
  const sql = sqliteSql(":memory:");
  try {
    await sql.exec(readFileSync("cloud/migrations/0024_tenant_deks.sql", "utf8"));
    const ring = await sealKeyring(Buffer.alloc(32, 7).toString("base64"));
    const aad = "purser-field|alert_targets|target|t_probeAAAAAAAA|at_1";
    const value = await sealUnderDek(sql, ring, "t_probeAAAAAAAA", "fields", "drill", aad);
    return { ok: (await openUnderDek(sql, ring, "t_probeAAAAAAAA", "fields", value, aad)) === "drill", reason: "opened" };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  } finally {
    sql.close();
  }
};

const tls = async (): Promise<ProbeResult> => {
  const v = verdict({ host: "purser-try.max-31b.workers.dev", direct: true, verified: true, issuer: "Let's Encrypt / YE2", handshake: "ok", protocol: "TLSv1.3", trace: parseTrace("kex=X25519MLKEM768\n"), error: null });
  return { ok: v.result === "pq-hybrid", reason: v.why };
};

/** A company's own key, in memory (AES-256-GCM wrapping bound to the context): only to reach cloud/src/envelope.ts. */
function memoryKek(): Kek {
  const kek = randomBytes(32);
  const bind = (ctx: KekContext) => Buffer.from(`${ctx.tenantId}|${ctx.purpose}`);
  return {
    provider: "fake", keyRef: "memory/probe",
    async generateDataKey(ctx) {
      const plaintext = new Uint8Array(randomBytes(32)), iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", kek, iv).setAAD(bind(ctx));
      const ct = Buffer.concat([c.update(plaintext), c.final()]);
      return { plaintext: new Uint8Array(plaintext), wrapped: new Uint8Array(Buffer.concat([iv, ct, c.getAuthTag()])) };
    },
    async unwrap(wrapped, ctx) {
      const w = Buffer.from(wrapped), d = createDecipheriv("aes-256-gcm", kek, w.subarray(0, 12)).setAAD(bind(ctx));
      d.setAuthTag(w.subarray(w.length - 16));
      return new Uint8Array(Buffer.concat([d.update(w.subarray(12, w.length - 16)), d.final()]));
    },
  };
}
const v3 = async (): Promise<ProbeResult> => {
  try {
    const kek = memoryKek();
    const k: TenantKek = { kek, kref: await kekRefId(kek.provider, kek.keyRef), ctx: { tenantId: "t_probeAAAAAAAA", purpose: "fields" }, cache: null };
    const sealed = await sealEnvelope(k, "drill", "aad");
    return { ok: (await openEnvelope(k, sealed, "aad")) === "drill", reason: "opened" };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
};
const threshold = (level: Level) => async (): Promise<ProbeResult> => {
  try {
    dealerKeygen({ level, t: 2, n: 2 });
    return { ok: true, reason: "made a key" };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
};
const pqenc = (suite: string) => async (): Promise<ProbeResult> => {
  const input = { plaintext: new TextEncoder().encode("drill"), tenant: "co_probe", purpose: "audit-pack" as const, contentType: "text/plain", now: new Date("2026-12-04T09:00:00.000Z") };
  const want = { tenant: "co_probe", purpose: "audit-pack" } as const;
  try {
    if (suite === SUITE_LOCAL) {
      const key = new Uint8Array(randomBytes(32));
      return { ok: new TextDecoder().decode(openWithLocalKey(sealWithLocalKey(input, key), key, want).plaintext) === "drill", reason: "opened" };
    }
    if (suite === SUITE_X_WING) {
      const r = generateRecipient(SUITE_X_WING);
      return { ok: new TextDecoder().decode(openWithRecipient(sealToRecipient(input, r), r, want).plaintext) === "drill", reason: "opened" };
    }
    resolveSuite(suite);
    return { ok: true, reason: "resolved" };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
};

/** Shared fraud intelligence (src/fraudintel/): one company reports an account, another's payment to it is checked. */
const psi = async (): Promise<ProbeResult> => {
  try {
    const w = fraudIntelWorld({ storeLimits: { minEntries: 1, minContributors: 1 } });
    const a = w.company("acme-gmbh"), b = w.company("brightwater-bv");
    addPayee(a, "ben-mule", "Mule", { iban: FRAUD_IBAN });
    await contributeCase(a, w.client("acme-gmbh"), confirmedFraud(a, "ben-mule", "Mule").id, { account: { iban: FRAUD_IBAN } }, "invoice_redirect", PSI_NOW);
    addPayee(b, "ben-bergtex", "Bergtex", { iban: FRAUD_IBAN });
    const r = await checkProposal(b, w.client("brightwater-bv"), pendingPayment(b, "ben-bergtex", "Bergtex").id, { account: { iban: FRAUD_IBAN } }, PSI_NOW);
    return r.status === "match" ? { ok: true, reason: "matched" } : { ok: false, reason: "reason" in r ? r.reason : r.status };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
};

/** An agent's capability statement (src/ap2/attestation.ts), its issuer's key and its agent's key both of `suite`. */
const attestation = (suite: AgentSuite) => async (): Promise<ProbeResult> => {
  const tenant = "ten_probe";
  const keyOf = (agent: string) => suite === SUITE_ED25519
    ? generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString()
    : newHybridKeyText({ tenant, agent, level: suite === SUITE_HYBRID_87 ? "ml-dsa-87" : "ml-dsa-65" });
  const issuerText = keyOf("company:issuer"), agentText = keyOf("ap:payer");
  const now = new Date("2026-12-04T09:00:00Z");
  const signed = issueAttestation({ issuerKeyText: issuerText, tenant, agent: "payer", agentKey: publicKeyOf(agentText, { tenant, agent: "ap:payer" }), codeDigest: `sha256:${"a".repeat(64)}`, now, ttlMs: 3600_000, nonce: "probe-nonce-0123456789" });
  const v = verifyAttestation(signed, { tenant, issuers: [publicKeyOf(issuerText, { tenant, agent: "company:issuer" })], requireHybrid: false, now });
  return v.ok ? { ok: true, reason: "verified" } : { ok: false, reason: v.why };
};

/** The approval channel (src/approve/pqchannel/ratchet.ts): opened, a message to the app and its answer. */
const pqChannel = async (): Promise<ProbeResult> => {
  try {
    const server = channelServerKey(new Uint8Array(randomBytes(32)));
    const app = initiate(server.publicKey, "leg-probe", () => new TextEncoder().encode("hello"));
    const purser = accept(server, app.wire);
    const out = channelSeal(purser.state, new TextEncoder().encode("drill"));
    return { ok: new TextDecoder().decode(channelOpen(app.state, out.wire).plaintext) === "drill", reason: "opened" };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
};

/** The notary link (src/notary/link.ts): a request sealed and signed by Purser, opened by the notary, answered, opened. */
const notaryLink = async (): Promise<ProbeResult> => {
  try {
    const purser = linkIdentityFromSeed(new Uint8Array(randomBytes(32))), notary = linkIdentityFromSeed(new Uint8Array(randomBytes(32)));
    const { wire, pending } = sealRequest(purser, pinOf(notary), "/v1/notarize", "{}");
    const req = openRequest(notary, pinOf(purser), wire, new Map());
    const a = openResponse(purser, pinOf(notary), sealResponse(notary, req, 200, "{\"ok\":true}"), pending, new Map());
    return { ok: a.status === 200, reason: "opened" };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
};

/** Our own channels' hybrid proof (src/crypto/pqChannelAuth.ts): a sync request signed by the runner, checked by the cloud. */
const pqChannelAuthProbe = async (): Promise<ProbeResult> => {
  try {
    const runner = signerFromSeed(new Uint8Array(randomBytes(32)));
    const request = { method: "POST", path: "/v1/sync", body: "{}" };
    const header = signRequest({ channel: "cloud-sync", role: "runner", signer: runner, request });
    await verifyRequest({ channel: "cloud-sync", role: "runner", header, request, pinned: runner, nonces: new MemoryNonceStore() });
    return { ok: true, reason: "verified" };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
};

/** An HSS signature file under a throwaway key (index 0, made once: building the key's trees takes seconds). */
let hssMade: { file: string; publicKey: Uint8Array; message: Uint8Array } | null = null;
const hss = async (): Promise<ProbeResult> => {
  if (!hssMade) {
    const k = generateHssKey(new Uint8Array(48).fill(5));
    const message = new TextEncoder().encode("drill image SHA256SUMS\n");
    const signature = signAtReservedIndex(k.secret, 0, HSS_CONTEXTS.applianceImage, message); // a throwaway key: index 0 signs this one message only
    hssMade = { file: formatSignatureFile({ context: HSS_CONTEXTS.applianceImage, publicKey: k.publicKey, index: 0, message, signature }), publicKey: k.publicKey, message };
  }
  const v = verifySignatureFile(hssMade.message, hssMade.file, hssMade.publicKey, HSS_CONTEXTS.applianceImage);
  return v.ok ? { ok: true, reason: v.summary } : { ok: false, reason: v.reason };
};
/** An experimental family's genuine extra leg on a release (made once with the family named for the test), then asked as committed. */
const zooMade = new Map<ZooSigId, { file: string; publicKey: Uint8Array }>();
const zooMessage = new TextEncoder().encode("drill release SHA256SUMS\n");
const zooLeg = (id: ZooSigId) => async (): Promise<ProbeResult> => {
  if (!zooMade.has(id)) {
    const seed = new Uint8Array(48).fill(ZOO_SIG_IDS.indexOf(id) + 11);
    zooMade.set(id, { file: signExtraLeg(id, seed, "purser.release-sha256sums/v1", zooMessage, { allowed: [id] }), publicKey: extraLegKeyFromSeed(id, seed).publicKey });
  }
  const m = zooMade.get(id)!;
  const v = verifyExtraLegs(zooMessage, [m.file], { [id]: m.publicKey }, "purser.release-sha256sums/v1");
  return v.ok ? { ok: true, reason: "verified" } : { ok: false, reason: v.detail };
};
const artifact = (id: string) => async (): Promise<ProbeResult> => {
  const off = artifactSignatureRefusal(id);
  return off ? { ok: false, reason: off } : { ok: true, reason: "available" };
};

async function mpcTls(): Promise<{ ok: boolean; reason: string }> {
  const fix = new URL("../../mpctls/fixtures/", import.meta.url);
  const f = JSON.parse(readFileSync(new URL("fixtures.json", fix), "utf8")) as { server_name: string; transfer_id: string; notary_key: { alg: string; hex: string }; answer: Record<string, string> };
  const v = await verifyTransferReceipt(readFileSync(new URL("transfer.presentation.tlsn", fix)), { notaryKeys: [f.notary_key], serverName: f.server_name, rootDer: readFileSync(new URL("test-ca.der", fix)) }, { transferId: f.transfer_id, fields: f.answer }, { [MPC_TLS_PROTOTYPE_ENV]: "1" });
  return { ok: v.ok, reason: v.ok ? "" : v.reason };
}

/** ASVS V6.2.4: a genuine session token through cloud/src/auth.ts's format gate (callerOf asks it before any check). */
const sessionMac = (prefix: "pcs" | "pca") => async (): Promise<ProbeResult> => {
  const { sessionFormatRefusal, sessionToken } = await import("../../cloud/src/auth.js");
  const token = prefix === "pcs" ? await sessionToken("probe-secret-not-a-real-one", { tenantId: "t_probe", userId: "u_probe", role: "owner", gen: 0 }, new Date()) : `pca.${"e30"}.sig`;
  const no = sessionFormatRefusal(token);
  return no ? { ok: false, reason: no } : { ok: true, reason: "accepted" };
};
/** ASVS V6.2.4: the terms hash every approval and payment rests on (src/lib/terms.ts termsHash). */
const termsHashProbe = async (): Promise<ProbeResult> => {
  const { termsHash } = await import("../../src/lib/terms.js");
  try {
    termsHash({ schema: "kit11.approval-terms/v1", kind: "payout", proposal_id: "P-probe", expires_at: "2026-12-06T00:00:00Z", amount: "1.00" });
    return { ok: true, reason: "hashed" };
  } catch (e) { return { ok: false, reason: (e as Error).message }; }
};

export const PROBES: Probe[] = [
  { scheme: "session-mac:pcs/hmac-sha256", where: "cloud/src/auth.ts (a session token, before it is checked)", genuine: true, run: sessionMac("pcs") },
  { scheme: "session-mac:pca/hmac-sha256", where: "cloud/src/auth.ts (an access token, before it is checked)", genuine: true, run: sessionMac("pca") },
  { scheme: "terms-hash:sha256", where: "src/lib/terms.ts (termsHash: every proposal, approval and payment)", genuine: true, run: termsHashProbe },
  ...([-50, -49, -48] as const).flatMap((alg): Probe[] => [
    { scheme: `passkey-alg:${alg}`, where: "src/passkey/storedSignature.ts (the execution guard's re-check)", genuine: true, needs: ["challenge-version:v1"], run: stored(() => mlDsa(alg), challengeFor) },
    { scheme: `passkey-alg:${alg}`, where: "src/passkey/webauthn.ts (approval)", genuine: true, needs: ["challenge-version:v1"], run: live(() => mlDsa(alg)) },
  ]),
  { scheme: "passkey-alg:-7", where: "src/passkey/storedSignature.ts (the execution guard's re-check)", genuine: true, needs: ["challenge-version:v1"], run: stored(es256, challengeFor) },
  { scheme: "passkey-alg:-7", where: "src/passkey/webauthn.ts (approval)", genuine: true, needs: ["challenge-version:v1"], run: live(es256) },
  { scheme: "passkey-alg:-257", where: "src/passkey/storedSignature.ts (the execution guard's re-check)", genuine: true, needs: ["challenge-version:v1"], run: stored(rs256, challengeFor) },
  { scheme: "passkey-alg:-257", where: "src/passkey/webauthn.ts (approval)", genuine: true, needs: ["challenge-version:v1"], run: live(rs256) },
  { scheme: "challenge-version:v1", where: "src/passkey/storedSignature.ts (an approval made now)", genuine: true, needs: ["passkey-alg:-7"], run: stored(es256, challengeFor) },
  { scheme: "challenge-version:v1", where: "src/passkey/webauthn.ts (an approval made now)", genuine: true, needs: ["passkey-alg:-7"], run: live(es256) },
  { scheme: "challenge-version:v0", where: "src/passkey/storedSignature.ts (an approval signed before 1 Dec 2026)", genuine: true, needs: ["passkey-alg:-7"], run: stored(es256, rawChallengeFor, { signedAt: "2026-11-20T10:00:00.000Z" }) },
  { scheme: "record-suite:ed25519", where: "src/audit/checkpoint.ts (audit checkpoints)", genuine: true, run: chain(null) },
  { scheme: "record-suite:ed25519+ml-dsa-65", where: "src/audit/checkpoint.ts (audit checkpoints)", genuine: true, run: chain(65) },
  { scheme: "record-suite:ed25519+ml-dsa-87", where: "src/audit/checkpoint.ts (audit checkpoints)", genuine: true, run: chain(87) },
  { scheme: "record-suite:ed25519", where: "src/audit/checkpoint.ts (money rows' intents)", genuine: true, run: intent(null) },
  { scheme: "record-suite:ed25519+ml-dsa-65", where: "src/audit/checkpoint.ts (money rows' intents)", genuine: true, run: intent(65) },
  { scheme: "record-suite:ed25519+ml-dsa-87", where: "src/audit/checkpoint.ts (money rows' intents)", genuine: true, run: intent(87) },
  { scheme: "record-suite:ed25519+ml-dsa-65", where: "src/proof/bundleNode.ts (Purser's signature on a proof bundle)", genuine: true, run: bundle(65) },
  { scheme: "record-suite:ed25519+ml-dsa-87", where: "src/proof/bundleNode.ts (Purser's signature on a proof bundle)", genuine: true, run: bundle(87) },
  { scheme: `anchor-seal-suite:${SUITE_FULL_87}`, where: "src/anchor/rootSeal.ts (the anchor seal at ML-DSA-87)", genuine: false, run: sealRecord(SUITE_FULL_87) },
  { scheme: `anchor-seal-suite:${SUITE_FULL}`, where: "src/anchor/rootSeal.ts (the anchor seal)", genuine: false, run: sealRecord(SUITE_FULL) },
  { scheme: `anchor-seal-suite:${SUITE_NO_LATTICE}`, where: "src/anchor/rootSeal.ts (the anchor seal)", genuine: false, run: sealRecord(SUITE_NO_LATTICE) },
  { scheme: `anchor-seal-suite:${SUITE_FN_DSA}`, where: "src/anchor/rootSeal.ts (the anchor seal with an FN-DSA leg)", genuine: false, committedOff: true, run: sealRecord(SUITE_FN_DSA) },
  // Pre-standard (Falcon round 3, not FIPS 206): known, off as committed, refused naming the switch.
  { scheme: `anchor-seal-suite:${SUITE_FALCON_R3}`, where: "src/anchor/rootSeal.ts (the anchor seal with a Falcon-512 round 3 leg)", genuine: false, committedOff: true, run: sealRecord(SUITE_FALCON_R3) },
  { scheme: "sealed-format:v1", where: "cloud/src/sealed.ts (a value sealed before 30 Nov)", genuine: true, run: sealed("v1") },
  { scheme: "sealed-format:v2", where: "cloud/src/sealed.ts (a value sealed now)", genuine: true, run: sealed("v2") },
  { scheme: "sealed-format:v3", where: "cloud/src/envelope.ts (a value under a company's own key, BYOK/HYOK)", genuine: true, run: v3 },
  { scheme: "sealed-format:v4", where: "cloud/src/tenantDek.ts (a value under a company's data key, wrapped by Purser's key)", genuine: true, run: v4 },
  { scheme: "tls-group:X25519MLKEM768", where: "scripts/pq-tls-check.ts (our hosts' key exchange)", genuine: true, run: tls },
  { scheme: `pq-encryption-suite:${SUITE_X_WING}`, where: "src/crypto/pqenc/ (a sealed export, sealed and opened)", genuine: true, run: pqenc(SUITE_X_WING) },
  { scheme: `pq-encryption-suite:${SUITE_LOCAL}`, where: "src/crypto/pqenc/ (a ledger backup under the owner's key)", genuine: true, run: pqenc(SUITE_LOCAL) },
  { scheme: `pq-encryption-suite:${SUITE_ML_KEM_1024}`, where: "src/crypto/pqenc/ (the CNSA 2.0 suite: ML-KEM-1024, HKDF-SHA384)", genuine: false, committedOff: true, run: pqenc(SUITE_ML_KEM_1024) },
  { scheme: `pq-encryption-suite:${SUITE_TWO_FAMILY}`, where: "src/crypto/pqenc/ (the two-family archive suite)", genuine: false, committedOff: true, run: pqenc(SUITE_TWO_FAMILY) },
  { scheme: `psi-suite:${PSI_SUITE}`, where: "src/fraudintel/ (a contribution and a check, client, evaluator and store)", genuine: true, needs: [`pq-encryption-suite:${SUITE_X_WING}`], run: psi },
  { scheme: `agent-suite:${SUITE_HYBRID_65}`, where: "src/ap2/attestation.ts (an agent's capability statement)", genuine: true, run: attestation(SUITE_HYBRID_65) },
  { scheme: `agent-suite:${SUITE_HYBRID_87}`, where: "src/ap2/attestation.ts (an agent's capability statement)", genuine: true, run: attestation(SUITE_HYBRID_87) },
  { scheme: `agent-suite:${SUITE_ED25519}`, where: "src/ap2/attestation.ts (an agent's capability statement, classical only)", genuine: true, run: attestation(SUITE_ED25519) },
  // Threshold ML-DSA (src/crypto/threshold/mlDsa.ts): a research prototype, known and left off the committed list.
  ...([44, 65, 87] as const).map((level) => ({ scheme: `threshold-signature:${THRESHOLD_SCHEME_IDS[level]}` as const, where: "src/crypto/threshold/mlDsa.ts (threshold ML-DSA key generation, without the prototype's acknowledgement)", genuine: false, committedOff: true as const, run: threshold(level) })),
  { scheme: `pq-channel-suite:${CHANNEL_SUITE}`, where: "src/approve/pqchannel/ratchet.ts (the approval channel to the app, opened and used)", genuine: true, run: pqChannel },
  // Experimental (FrodoKEM, ISO not NIST): known, off as committed, refused naming the switch.
  { scheme: `pq-encryption-suite:${SUITE_X_WING_FRODO}`, where: "src/crypto/pqenc/ (the experimental X-Wing + FrodoKEM-976 suite)", genuine: false, committedOff: true, run: pqenc(SUITE_X_WING_FRODO) },
  // Pre-standard (HQC specification v5.1, not FIPS 207): known, off as committed, refused naming the switch.
  { scheme: `pq-encryption-suite:${SUITE_X_WING_HQC_V51}`, where: "src/crypto/pqenc/ (the pre-standard X-Wing + HQC-5 v5.1 suite)", genuine: false, committedOff: true, run: pqenc(SUITE_X_WING_HQC_V51) },
  // The FHE prototype's gate (src/fhe/gate.ts), which every client and evaluator entry asks first; opted in here, so the
  // switch is what decides. Off by default otherwise (PURSER_FHE_PROTOTYPE): test/fhe.test.ts.
  { scheme: `fhe-scheme:${FHE_SCHEME}`, where: "src/fhe/gate.ts (the FHE prototype, client and evaluator)", genuine: true, run: async () => { const r = fheRefusal({ [FHE_PROTOTYPE_ENV]: "1" }); return { ok: r === null, reason: r ?? "" }; } },
  // The MPC-TLS prototype (src/proof/mpcTls.ts): the committed bank receipt, verified end to end (the WebAssembly
  // verifier, then Purser's policy); opted in here, so the switch is what decides. Off by default otherwise.
  { scheme: `mpc-tls-proof:${MPC_TLS_SCHEME}`, where: "src/proof/mpcTls.ts (a bank receipt made by MPC-TLS, verified)", genuine: true, run: mpcTls },
  { scheme: `notary-link:${LINK_SCHEME}`, where: "src/notary/link.ts (a notary request and its answer, end to end)", genuine: true, needs: ["pq-encryption-suite:purser.pqenc/x-wing-aes256gcm/v1"], run: notaryLink },
  { scheme: `pq-channel-auth:${PQ_CHANNEL_SCHEME}`, where: "src/crypto/pqChannelAuth.ts (a hybrid proof on Purser's own channels)", genuine: true, run: pqChannelAuthProbe },
  { scheme: "artifact-signature:hss-lms-sha256", where: "src/crypto/lms/signer.ts (an appliance image's or firmware's HSS/LMS signature)", genuine: true, run: hss },
  ...([ICC_MLE_HYBRID, ICC_MLE_CLASSICAL] as const).map((id): Probe => ({ scheme: `icc-mle:${id}`, where: "src/icc/pqTransport.ts (the ICC exchange's transport, asked when its client is made)", genuine: true, run: async () => { const r = iccMleRefusal(id); return { ok: r === null, reason: r ?? "" }; } })),
  { scheme: "artifact-signature:fn-dsa-512", where: "src/crypto/artifactSignature.ts (a release's FN-DSA third leg)", genuine: false, committedOff: true, run: artifact("fn-dsa-512") },
  { scheme: "artifact-signature:falcon-512-round3", where: "src/crypto/falcon.ts (a release's pre-standard Falcon-512 round 3 leg)", genuine: false, committedOff: true, run: artifact("falcon-512-round3") },
  // The experimental families (src/crypto/pqzoo/): known, off as committed, refused naming the switch. The artifact leg
  // is a genuine signature (made with the family named for the probe); the seal reaches the suite check.
  ...ZOO_SIG_IDS.flatMap((id): Probe[] => [
    { scheme: `anchor-seal-suite:${ZOO_SEAL_SUITES[id]}`, where: `src/anchor/rootSeal.ts (the anchor seal with a ${id} leg)`, genuine: false, committedOff: true, run: sealRecord(ZOO_SEAL_SUITES[id]) },
    { scheme: `artifact-signature:${id}`, where: `src/crypto/pqzoo/artifactLeg.ts (a release's ${id} extra leg)`, genuine: false, committedOff: true, run: zooLeg(id) },
  ]),
  { scheme: `pq-encryption-suite:${SUITE_X_WING_MCELIECE}`, where: "src/crypto/pqenc/ (the experimental X-Wing + Classic McEliece suite)", genuine: false, committedOff: true, run: pqenc(SUITE_X_WING_MCELIECE) },
];

/** Whether a refusal names the switch and this scheme (`kind:id`). */
export const namesSwitch = (reason: string, scheme: string): boolean => reason.includes("crypto-agility switch") && reason.includes(scheme);
