// One kill-switch for every scheme (4 Dec; src/config/cryptoAgility.ts, docs/security/post-quantum.md "Crypto agility"):
// passkey COSE algorithms, record signature suites, the anchor seal's suites, sealed-data formats, challenge versions and
// the TLS group the PQ check counts. Each verifier asks it and refuses, fail closed, naming the switch; the list can
// never name a scheme the code does not know; and its overrides only narrow it. Breaks if a verifier stops asking, if a
// scheme can be enabled that no code implements, or if a malformed override is read as "allow".
import { afterEach, describe, expect, it } from "vitest";
import { HYBRID_SCHEMES } from "../src/audit/pq.js";
import { SUITE_FN_DSA, SUITES } from "../src/anchor/rootSeal.js";
import { ARTIFACT_SIGNATURES } from "../src/crypto/artifactSignature.js";
import {
  ANCHOR_SEAL_ALLOWED_SUITES, CRYPTO_ALLOW_LIST, CRYPTO_DISABLE_ENV, CRYPTO_POLICY_FILE_ENV, cryptoAllowList, cryptoAllowed, cryptoRefusal, KNOWN_SCHEMES,
  parseDisable, parsePolicyFile, PQ_ENCRYPTION_ALLOWED_SUITES, RECORD_SUITE_ENV, recordSuiteForNewChains, SCHEME_KINDS, setCryptoOverride, unknownSchemes,
} from "../src/config/cryptoAgility.js";
import { ML_DSA_COSE } from "../src/passkey/mlDsa.js";
import { CHALLENGE_SCHEME } from "../src/lib/challengeDomain.js";
import { PQ_GROUP } from "../scripts/pq-tls-check.js";
import { SUITES as PQENC_SUITES } from "../src/crypto/pqenc/suites.js";
import { PSI_SUITE } from "../src/fraudintel/suite.js";
import { FHE_SCHEME } from "../src/fhe/params.js";
import { MPC_TLS_SCHEME } from "../src/proof/mpcTls.js";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SUITES as AGENT_SUITES } from "../src/crypto/agentIdentitySuite.js";
import { namesSwitch, PROBES } from "./support/cryptoProbes.js";
import { CHANNEL_SUITE } from "../src/approve/pqchannel/ratchet.js";
import { PQ_CHANNEL_SCHEME } from "../src/crypto/pqChannelAuth.js";

const SLOW = 120_000;
afterEach(() => {
  setCryptoOverride(null);
  delete process.env[CRYPTO_DISABLE_ENV];
  delete process.env[CRYPTO_POLICY_FILE_ENV];
  delete process.env[RECORD_SUITE_ENV];
});

describe("what the switch can name is what the code implements", () => {
  it("knows exactly the schemes each verifier implements", () => {
    // Passkeys: ES256 and RS256 (@simplewebauthn) and the three ML-DSA sets (src/passkey/mlDsa.ts).
    expect([...KNOWN_SCHEMES["passkey-alg"]].sort()).toEqual(["-7", "-257", ...Object.keys(ML_DSA_COSE)].sort());
    expect([...KNOWN_SCHEMES["record-suite"]].sort()).toEqual(["ed25519", ...Object.values(HYBRID_SCHEMES)].sort());
    expect([...KNOWN_SCHEMES["anchor-seal-suite"]].sort()).toEqual(Object.keys(SUITES).sort());
    expect(KNOWN_SCHEMES["challenge-version"]).toContain(CHALLENGE_SCHEME);
    expect(KNOWN_SCHEMES["tls-group"]).toContain(PQ_GROUP);
    // 4 Dec (integration): post-quantum encryption's suites and the v3 format of a company's own key are on the one switch.
    expect([...KNOWN_SCHEMES["pq-encryption-suite"]].sort()).toEqual(Object.keys(PQENC_SUITES).sort());
    expect(CRYPTO_ALLOW_LIST["pq-encryption-suite"]).toEqual(PQ_ENCRYPTION_ALLOWED_SUITES);
    // 10 Dec (P04-003): v4, a value under a company's data key (cloud/src/tenantDek.ts), is on it too.
    expect(KNOWN_SCHEMES["sealed-format"]).toEqual(["v4", "v3", "v2", "v1"]);
    // 4 Dec: shared fraud intelligence's one suite (src/fraudintel/suite.ts).
    expect(KNOWN_SCHEMES["psi-suite"]).toEqual([PSI_SUITE]);
    // 4 Dec (AP2): the agent identity suites a capability statement or a mandate is signed under (src/ap2/sign.ts).
    expect([...KNOWN_SCHEMES["agent-suite"]].sort()).toEqual(Object.keys(AGENT_SUITES).sort());
    // 4 Dec: the approval channel to Purser's app (src/approve/pqchannel/ratchet.ts).
    expect(KNOWN_SCHEMES["pq-channel-suite"]).toEqual([CHANNEL_SUITE]);
    // 4 Dec: our own channels' hybrid proof over the TLS exporter or the request (src/crypto/pqChannelAuth.ts).
    expect(KNOWN_SCHEMES["pq-channel-auth"]).toEqual([PQ_CHANNEL_SCHEME]);
    // The FHE prototype (src/fhe/params.ts): one parameter set, listed so the switch can take it out; off by default all
    // the same (PURSER_FHE_PROTOTYPE, src/fhe/gate.ts).
    expect(KNOWN_SCHEMES["fhe-scheme"]).toEqual([FHE_SCHEME]);
    expect(CRYPTO_ALLOW_LIST["fhe-scheme"]).toEqual([FHE_SCHEME]);
    // The MPC-TLS prototype (src/proof/mpcTls.ts): one scheme, listed so the switch can take it out; off by default all
    // the same (PURSER_MPC_TLS_PROTOTYPE).
    expect(KNOWN_SCHEMES["mpc-tls-proof"]).toEqual([MPC_TLS_SCHEME]);
    expect(CRYPTO_ALLOW_LIST["mpc-tls-proof"]).toEqual([MPC_TLS_SCHEME]);
    // 4 Dec (families): HSS/LMS and FN-DSA artifact signatures; FN-DSA is known, left off, and has no implementation.
    expect([...KNOWN_SCHEMES["artifact-signature"]].sort()).toEqual(Object.keys(ARTIFACT_SIGNATURES).sort());
    expect(CRYPTO_ALLOW_LIST["artifact-signature"]).not.toContain("fn-dsa-512");
    expect(CRYPTO_ALLOW_LIST["anchor-seal-suite"]).not.toContain(SUITE_FN_DSA);
    expect(unknownSchemes(CRYPTO_ALLOW_LIST)).toBeNull();
    expect(ANCHOR_SEAL_ALLOWED_SUITES).toEqual(CRYPTO_ALLOW_LIST["anchor-seal-suite"]);
    // Every probe exercises a scheme the switch knows, and every scheme it knows has a probe.
    const probed = new Set(PROBES.map((p) => p.scheme));
    for (const k of SCHEME_KINDS) for (const id of KNOWN_SCHEMES[k]) expect({ s: `${k}:${id}`, probed: probed.has(`${k}:${id}`) }).toEqual({ s: `${k}:${id}`, probed: true });
  });

  it("cannot enable a scheme the code does not know: not in the list, not by an override, not by asking", () => {
    expect(unknownSchemes({ "passkey-alg": ["-8"] })).toMatch(/passkey-alg:-8 is not a scheme this code knows/);
    expect(unknownSchemes({ "record-suite": ["ed25519+ml-dsa-44"] })).toMatch(/not a scheme this code knows/);
    expect(unknownSchemes({ "quantum-magic": ["on"] })).toMatch(/unknown scheme kind/);
    expect(() => parseDisable("passkey-alg:-8")).toThrow(/not a scheme this code knows/);
    expect(() => parseDisable("nonsense")).toThrow(/kind:id/);
    expect(() => parsePolicyFile({ allow: { "record-suite": ["ed25519+falcon-512"] } })).toThrow(/not a scheme this code knows/);
    expect(() => parsePolicyFile({ allow: {}, extra: true })).toThrow(/one field/);
    expect(() => setCryptoOverride({ allow: { "sealed-format": ["v9"] } })).toThrow(/not a scheme this code knows/);
    // Asking about an unknown id is a refusal, never a pass.
    expect(cryptoAllowed("passkey-alg", "-8")).toBe(false);
    expect(cryptoRefusal("record-suite", "ed25519+ml-dsa-44")).toMatch(/not a scheme this code knows/);
    expect(cryptoRefusal("sealed-format", "v9")).toMatch(/crypto-agility switch/);
  });

  it("an override only narrows: a policy file cannot add what the committed list left out", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-agility-"));
    const file = join(dir, "policy.json");
    writeFileSync(file, JSON.stringify({ allow: { "sealed-format": ["v2"] } }));
    process.env[CRYPTO_POLICY_FILE_ENV] = file;
    expect(cryptoAllowList("sealed-format")).toEqual(["v2"]);
    expect(cryptoRefusal("sealed-format", "v1")).toMatch(/sealed-format:v1 is disabled by the crypto-agility switch/);
    expect(cryptoAllowList("passkey-alg")).toEqual(CRYPTO_ALLOW_LIST["passkey-alg"]);
    // Intersected with the committed list: naming every known id allows no more than the list.
    setCryptoOverride({ allow: { "record-suite": [...KNOWN_SCHEMES["record-suite"]] } });
    expect(cryptoAllowList("record-suite")).toEqual(CRYPTO_ALLOW_LIST["record-suite"]);
  });

  it("a malformed override refuses every scheme, with the reason, rather than guess", () => {
    process.env[CRYPTO_DISABLE_ENV] = "passkey-alg:-257,ml-kem:everything";
    for (const k of SCHEME_KINDS) {
      expect(cryptoAllowed(k, CRYPTO_ALLOW_LIST[k][0]!)).toBe(false);
      expect(cryptoRefusal(k, CRYPTO_ALLOW_LIST[k][0]!)).toMatch(/misconfigured, so every .* is refused/);
    }
    expect(recordSuiteForNewChains()).toBeNull();
    delete process.env[CRYPTO_DISABLE_ENV];
    const dir = mkdtempSync(join(tmpdir(), "purser-agility-"));
    writeFileSync(join(dir, "bad.json"), "{ not json");
    process.env[CRYPTO_POLICY_FILE_ENV] = join(dir, "bad.json");
    expect(cryptoRefusal("sealed-format", "v2")).toMatch(/misconfigured/);
  });

  it("a new chain's suite: PURSER_RECORD_SUITE when it names one in force, else the first hybrid one; none is a refusal", () => {
    expect(recordSuiteForNewChains()).toBe(CRYPTO_ALLOW_LIST["record-suite"].find((s) => s !== "ed25519"));
    process.env[RECORD_SUITE_ENV] = "ed25519+ml-dsa-87";
    expect(recordSuiteForNewChains()).toBe("ed25519+ml-dsa-87");
    process.env[RECORD_SUITE_ENV] = "ed25519";
    expect(recordSuiteForNewChains()).toBeNull();
    process.env[RECORD_SUITE_ENV] = "ed25519+ml-dsa-87";
    setCryptoOverride({ disable: "record-suite:ed25519+ml-dsa-87" });
    expect(recordSuiteForNewChains()).toBeNull();
    delete process.env[RECORD_SUITE_ENV];
    setCryptoOverride({ disable: "record-suite:ed25519+ml-dsa-65,record-suite:ed25519+ml-dsa-87" });
    expect(recordSuiteForNewChains()).toBeNull();
  });
});

describe("every verifier asks the switch", () => {
  it.each(PROBES.map((p) => [`${p.scheme} at ${p.where}`, p] as const))("%s: accepted as committed, refused naming the switch when taken off", async (_n, p) => {
    const before = await p.run();
    if (p.genuine) expect(before).toMatchObject({ ok: true });
    // Known and left off the committed list (HQC-256, FN-DSA-512: no implementation yet): refused as committed, naming the switch.
    else if (p.committedOff) expect({ ok: before.ok, names: namesSwitch(before.reason, p.scheme) }).toEqual({ ok: false, names: true });
    else expect(namesSwitch(before.reason, p.scheme)).toBe(false);
    process.env[CRYPTO_DISABLE_ENV] = p.scheme;
    const after = await p.run();
    expect(after.ok).toBe(false);
    expect({ reason: after.reason, names: namesSwitch(after.reason, p.scheme) }).toMatchObject({ names: true });
  }, SLOW);
});

describe("ASVS V6.2.4: sessions and the terms hash are on the switch too", () => {
  it("terms-hash: taken out, no terms are hashed (nothing can be approved or paid), named by the switch", async () => {
    const { termsHash } = await import("../src/lib/terms.js");
    const terms = { schema: "kit11.approval-terms/v1", kind: "payout", proposal_id: "P-1", expires_at: "2026-12-06T00:00:00Z", amount: "123.45", currency: "EUR" } as Parameters<typeof termsHash>[0];
    const before = termsHash(terms);
    try {
      setCryptoOverride({ disable: "terms-hash:sha256" });
      expect(() => termsHash(terms)).toThrow(/terms-hash:sha256 is disabled by the crypto-agility switch/);
    } finally { setCryptoOverride(null); }
    expect(termsHash(terms)).toBe(before);
  });

  it("session-mac: a valid session of a format taken out is refused (401); listed again, it works", async () => {
    const { testCloud } = await import("./support/cloud.js");
    const c = testCloud();
    try {
      const t = await c.tenant("acme");
      expect((await c.req("GET", "/v1/users", { key: t.session })).status).toBe(200);
      setCryptoOverride({ disable: "session-mac:pcs/hmac-sha256" });
      expect((await c.req("GET", "/v1/users", { key: t.session })).status).toBe(401);
      setCryptoOverride(null);
      expect((await c.req("GET", "/v1/users", { key: t.session })).status).toBe(200);
    } finally { setCryptoOverride(null); c.close(); }
  });
});
