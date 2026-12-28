// The Crypto Steward (src/crypto/steward/, docs/security/post-quantum.md#crypto-steward): findings from facts only,
// under a pinned policy, at a given date; an optional agent that sees the findings stripped of anything key-shaped and
// whose answer is data; proposals recorded for a person, never executed. No network: the model is a fake client.
import type Anthropic from "@anthropic-ai/sdk";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { HOSTS } from "../scripts/pq-tls-check.js";
import { EVALUATED_MODELS } from "../src/claude/models.js";
import { briefWithClaude, RECORD, recordProposals, stewardReport } from "../src/cli/cryptoSteward.js";
import { openDb } from "../src/db/open.js";
import { looksLikeKeyMaterial, stewardAgentInput, stripKeyMaterial } from "../src/crypto/steward/agentInput.js";
import { keepKnown, STEWARD_MODEL, writeBriefing } from "../src/crypto/steward/briefing.js";
import {
  gatherFacts, identityKeyFacts, readCbom, readCheckpointChain, readCheckpointKeysAnswer, readOsv, type CbomAsset, type KeyFact, type LibraryFact, type StewardFacts, type TlsFact,
} from "../src/crypto/steward/facts.js";
import { buildReport, computeFindings, formatReport, transitionStage, type StewardReport } from "../src/crypto/steward/findings.js";
import { KEY_RULES, LIBRARY_RULES, NIST_IR_8547, ownHostsOn, POLICY_VERSION, TLS_RULES, WAITING_ON_OUTSIDE } from "../src/crypto/steward/policy.js";

const NOW = new Date("2026-12-04T00:00:00.000Z");
const ago = (days: number, from = NOW) => new Date(from.getTime() - days * 86_400_000).toISOString();

const asset = (o: Partial<CbomAsset> & Pick<CbomAsset, "ref" | "name">): CbomAsset => ({ assetType: "algorithm", primitive: "signature", classicalBits: 128, quantumCategory: 0, kexGroups: [], occurrences: 3, ...o });
const ED = asset({ ref: "crypto/algorithm/ed25519", name: "Ed25519" });
const MLDSA = asset({ ref: "crypto/algorithm/ml-dsa-65", name: "ML-DSA-65", classicalBits: 192, quantumCategory: 3 });
/** Every watched host measured hybrid a day ago: no TLS finding unless a test says otherwise. */
const freshTls = (now = NOW): TlsFact[] => [...TLS_RULES.ownHosts, ...TLS_RULES.partnerHosts.map((p) => p.host)].map((host) => ({ host, at: ago(1, now), result: "pq-hybrid", source: "pq-tls.jsonl" }));
const facts = (o: Partial<StewardFacts> = {}, now = NOW): StewardFacts => ({
  cbom: { source: "cbom.cdx.json", assets: [] }, keys: [], keySources: { checkpoint: ["chain.jsonl"], "agent-identity": ["ledger"] },
  tls: freshTls(now), libraries: [], advisorySource: "osv.json", ...o,
});

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "steward-")); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

describe("findings from facts (deterministic, no model)", () => {
  it("a classical-only asset: a finding with its post-quantum target, ML-DSA-65 hybrid", () => {
    const [f, ...rest] = computeFindings(facts({ cbom: { source: "cbom.cdx.json", assets: [ED] } }), NOW);
    expect(rest).toEqual([]);
    expect(f).toMatchObject({ id: "classical-asset:crypto/algorithm/ed25519", kind: "classical-asset", severity: "medium", proposal: { action: "migrate-algorithm" } });
    expect(f!.title).toBe("Classical-only asset Ed25519; target ML-DSA-65 (FIPS 204), hybrid with the classical signature (both must verify)");
    expect(f!.evidence.join("\n")).toMatch(/quantum-vulnerable.*disallowed after/);

    // Once ML-DSA-65 is in the CBOM beside it, the finding says what the pairing does not cover yet, and drops to low.
    const [paired] = computeFindings(facts({ cbom: { source: "c", assets: [ED, MLDSA] } }), NOW);
    expect(paired).toMatchObject({ severity: "low", title: expect.stringMatching(/^Partly classical asset Ed25519/) });
    expect(paired!.evidence.join("\n")).toMatch(/already paired with ML-DSA-65.*not covered: agent keys made before 4 December/);

    // A key agreement Purser has no rule for: harvest now, decrypt later, target ML-KEM.
    const [kex] = computeFindings(facts({ cbom: { source: "c", assets: [asset({ ref: "crypto/algorithm/new-dh", name: "New DH", primitive: "key-agree" })] } }), NOW);
    expect(kex).toMatchObject({ severity: "medium", title: expect.stringContaining("target ML-KEM-768 (FIPS 203)") });
  });

  it("a post-quantum-ready or quantum-safe asset gives no finding", () => {
    const ready = [
      MLDSA,
      asset({ ref: "crypto/algorithm/sha-256", name: "SHA-256", primitive: "hash", classicalBits: 128, quantumCategory: 2 }),
      asset({ ref: "crypto/algorithm/aes-256-gcm", name: "AES-256-GCM", primitive: "ae", classicalBits: 256, quantumCategory: 5 }),
      asset({ ref: "crypto/algorithm/hmac-sha-256", name: "HMAC-SHA-256", primitive: "mac", classicalBits: 256, quantumCategory: 2 }),
      asset({ ref: "crypto/algorithm/csprng", name: "CSPRNG", primitive: "drbg", classicalBits: null, quantumCategory: 0 }),
      asset({ ref: "crypto/protocol/tls-1.3", name: "TLS 1.3", assetType: "protocol", primitive: null, classicalBits: null, kexGroups: ["X25519MLKEM768"] }),
    ];
    expect(computeFindings(facts({ cbom: { source: "c", assets: ready } }), NOW)).toEqual([]);
  });

  it("a key older than its crypto-period: propose rotation (a person rotates; the steward does not)", () => {
    const key = (o: Partial<KeyFact>): KeyFact => ({ kind: "checkpoint", keyId: "a1b2c3d4e5f60718", algorithm: "Ed25519 + ML-DSA-65", firstSeen: ago(400), retired: false, source: "chain.jsonl", ...o });
    const over = computeFindings(facts({ keys: [key({})] }), NOW);
    expect(over).toHaveLength(1);
    expect(over[0]).toMatchObject({ id: "key-over-age:checkpoint:a1b2c3d4e5f60718", kind: "key-over-age", severity: "high", proposal: { action: "rotate-key" } });
    expect(over[0]!.title).toBe("checkpoint key a1b2c3d4e5f60718 is older than 365 days (400): propose rotation");
    expect(over[0]!.proposal.steps.join("\n")).toMatch(/separate, deterministic step a person approves; the steward rotates nothing/);

    // Inside the warning window: medium; well inside its period, or retired: nothing.
    expect(computeFindings(facts({ keys: [key({ firstSeen: ago(340) })] }), NOW)[0]).toMatchObject({ severity: "medium", title: expect.stringContaining("in 25 day(s)") });
    expect(computeFindings(facts({ keys: [key({ firstSeen: ago(10) })] }), NOW)).toEqual([]);
    expect(computeFindings(facts({ keys: [key({ retired: true })] }), NOW)).toEqual([]);
    // An agent identity key has 90 days.
    expect(computeFindings(facts({ keys: [key({ kind: "agent-identity", algorithm: "Ed25519 (sourcing)", firstSeen: ago(91) })] }), NOW)[0]).toMatchObject({ kind: "key-over-age", severity: "high" });
    expect(KEY_RULES["agent-identity"].maxAgeDays).toBe(90);

    // A long-lived key signing with a classical algorithm alone: a classical-key finding beside its age.
    const transparency = computeFindings(facts({ keys: [key({ kind: "transparency", algorithm: "ECDSA P-256 SHA-256", firstSeen: ago(7) })] }), NOW);
    expect(transparency.map((f) => f.kind)).toEqual(["classical-key"]);
    expect(transparency[0]!.title).toMatch(/signs records meant to last with ECDSA P-256 SHA-256 alone; target ML-DSA-87/);

    // No source for the checkpoint keys: their ages are not measured, said so (info), never assumed fine.
    const unknown = computeFindings(facts({ keySources: {} }), NOW);
    expect(unknown.map((f) => f.id)).toEqual(["key-age-unknown:agent-identity", "key-age-unknown:checkpoint"]);
    expect(unknown.every((f) => f.severity === "info" && f.proposal.action === "measure-key-ages")).toBe(true);
  });

  it("a partner host without ML-KEM: medium, ask the partner; our own host: high; never measured: add it to the check", () => {
    const tls = freshTls().filter((t) => t.host !== "api.anthropic.com" && t.host !== "rekor.sigstore.dev" && t.host !== TLS_RULES.ownHosts[0]);
    tls.push(
      { host: "api.anthropic.com", at: ago(30), result: "pq-hybrid", source: "old.jsonl" },
      { host: "api.anthropic.com", at: ago(2), result: "classical", source: "new.jsonl" }, // the latest counts
      { host: TLS_RULES.ownHosts[0], at: ago(1), result: "classical", source: "new.jsonl" },
    );
    const f = computeFindings(facts({ tls }), NOW);
    expect(f.find((x) => x.subject === "api.anthropic.com")).toMatchObject({ kind: "tls-no-mlkem", severity: "medium", proposal: { action: "ask-partner-for-ml-kem" } });
    expect(f.find((x) => x.subject === "api.anthropic.com")!.title).toBe("partner host api.anthropic.com (Anthropic) offers no ML-KEM: traffic to it could be recorded now and opened later");
    expect(f.find((x) => x.subject === TLS_RULES.ownHosts[0])).toMatchObject({ kind: "tls-no-mlkem", severity: "high" });
    expect(f.find((x) => x.subject === "rekor.sigstore.dev")).toMatchObject({ kind: "tls-unmeasured", severity: "medium", proposal: { action: "add-pq-tls-host", summary: "Add rekor.sigstore.dev to the PQ TLS check" } });
    // A hybrid host measured too long ago is stale: low, measure again.
    const stale = computeFindings(facts({ tls: freshTls(new Date(NOW.getTime() - 20 * 86_400_000)) }), NOW);
    expect(stale.map((x) => `${x.kind} ${x.severity}`)).toEqual(Array(stale.length).fill("tls-unmeasured low"));
    // Every host watched on NOW (4 Dec): a partner host added later (its `since`) is not yet.
    expect(stale).toHaveLength(ownHostsOn(NOW).length + TLS_RULES.partnerHosts.filter((p) => !("since" in p)).length);
  });

  it("a partner host added later (AI Gateway, 21 Dec) is watched from its day on: unmeasured then, absent from an earlier day's record", () => {
    const gw = "gateway.ai.cloudflare.com";
    expect(TLS_RULES.partnerHosts.find((p) => p.host === gw)).toMatchObject({ since: "2026-12-21" });
    const DEC21 = new Date("2026-12-21T00:00:00.000Z");
    const without = (now: Date) => freshTls(now).filter((t) => t.host !== gw);
    expect(computeFindings(facts({ tls: without(new Date("2026-12-13T00:00:00.000Z")) }, new Date("2026-12-13T00:00:00.000Z")), new Date("2026-12-13T00:00:00.000Z")).filter((x) => x.subject === gw)).toEqual([]);
    expect(computeFindings(facts({ tls: without(DEC21) }, DEC21), DEC21).find((x) => x.subject === gw)).toMatchObject({ kind: "tls-unmeasured", severity: "medium", proposal: { action: "add-pq-tls-host" } });
    expect(computeFindings(facts({}, DEC21), DEC21).filter((x) => x.subject === gw)).toEqual([]);
  });

  it("an ECDSA P-256 CA key in our own host's chain (policy v2): high until 15 March 2027, critical from then; a partner's is not ours", () => {
    const p256 = { result: "p256-ca" as const, keys: ["leaf example: EC P-256", "CA Test Intermediate P-256: EC P-256"] };
    const tls = freshTls().map((t) => (t.host === TLS_RULES.ownHosts[0] || t.host === TLS_RULES.partnerHosts[0]!.host ? { ...t, ca: p256 } : { ...t, ca: { result: "ok" as const, keys: [] } }));
    const f = computeFindings(facts({ tls }), NOW).filter((x) => x.kind === "tls-p256-ca");
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ id: `tls-p256-ca:${TLS_RULES.ownHosts[0]}`, severity: "high", title: expect.stringContaining("2027-03-15 (101 day(s))"), proposal: { action: "replace-certificate" } });
    expect(f[0]!.evidence.join(" ")).toContain("CA Test Intermediate P-256: EC P-256");
    const after = new Date("2027-03-15T00:00:00.000Z");
    expect(computeFindings(facts({ tls: tls.map((t) => ({ ...t, at: ago(1, after) })) }, after), after).find((x) => x.kind === "tls-p256-ca")).toMatchObject({ severity: "critical" });
    // A chain without a P-256 CA key, or none recorded, gives no such finding.
    expect(computeFindings(facts(), NOW).some((x) => x.kind === "tls-p256-ca")).toBe(false);
    expect(POLICY_VERSION).toMatch(/^purser\.crypto-policy\/v4 /);
  });

  it("the policy's dates (final NIST IR 8547, 27 Oct 2026): every quantum-vulnerable algorithm acceptable to the end of 2030, deprecated from 2031 (high), disallowed from 2036 (critical)", () => {
    const rsa = asset({ ref: "crypto/algorithm/rsa", name: "RSA", classicalBits: 112 });
    const p256 = asset({ ref: "crypto/algorithm/ecdsa-p256", name: "ECDSA P-256", classicalBits: 128 });
    const at = (day: string, a: CbomAsset) => computeFindings(facts({ cbom: { source: "c", assets: [a] } }, new Date(day)), new Date(day))[0]!;
    expect(NIST_IR_8547).toMatchObject({ document: "NIST IR 8547 (final, 27 Oct 2026)", source: "https://csrc.nist.gov/pubs/ir/8547/final" });
    expect(at("2030-12-31T23:59:59.000Z", rsa)).toMatchObject({ severity: "low", proposal: { action: "track-outside-party" } });
    expect(at("2030-12-31T23:59:59.000Z", rsa).evidence[1]).toMatch(/acceptable under NIST IR 8547 \(final, 27 Oct 2026\) until the end of 2030 \(deprecated after\), the end of 2035/);
    expect(at("2031-01-01T00:00:00.000Z", rsa)).toMatchObject({ severity: "high" });
    expect(at("2031-01-01T00:00:00.000Z", rsa).evidence[1]).toMatch(/deprecated under NIST IR 8547 \(final, 27 Oct 2026\) since 2031/);
    expect(at("2036-01-01T00:00:00.000Z", rsa)).toMatchObject({ severity: "critical" });
    // The final report's change from the draft: 128-bit ECDSA is deprecated after 2030 as well, not only disallowed
    // after 2035. Under the draft (policy v3) this was "low" in 2031; it is refused that leniency now.
    expect(at("2030-12-31T23:59:59.000Z", p256)).toMatchObject({ severity: "low" });
    expect(at("2031-06-01T00:00:00.000Z", p256)).toMatchObject({ severity: "high" });
    expect(at("2031-06-01T00:00:00.000Z", p256).evidence[1]).not.toMatch(/ipd/);
    expect(at("2036-01-01T00:00:00.000Z", p256)).toMatchObject({ severity: "critical" });
    expect([transitionStage(112, new Date("2030-06-01")), transitionStage(112, new Date("2031-06-01")), transitionStage(128, new Date("2031-06-01")), transitionStage(256, new Date("2031-06-01")), transitionStage(256, new Date("2036-06-01"))])
      .toEqual(["acceptable", "deprecated", "deprecated", "deprecated", "disallowed"]);
  });

  it("weak sizes: SHA-1 kept where an outside format fixes it (low); an unlisted weak hash is high", () => {
    const f = computeFindings(facts({ cbom: { source: "c", assets: [
      asset({ ref: "crypto/algorithm/sha-1", name: "SHA-1", primitive: "hash", classicalBits: 63 }),
      asset({ ref: "crypto/algorithm/md5", name: "MD5", primitive: "hash", classicalBits: 18 }),
    ] } }), NOW);
    expect(f.map((x) => [x.id, x.severity, x.proposal.action])).toEqual([["below-minimum:crypto/algorithm/md5", "high", "migrate-algorithm"], ["below-minimum:crypto/algorithm/sha-1", "low", "confine-use"]]);
  });

  it("libraries: an advisory is high; unknown advisories are said (info); a loose range is low", () => {
    const lib = (o: Partial<LibraryFact>): LibraryFact => ({ name: "@noble/post-quantum", versions: ["0.7.1"], wanted: "0.7.1", advisories: [], ...o });
    expect(computeFindings(facts({ libraries: [lib({})] }), NOW)).toEqual([]);
    expect(computeFindings(facts({ libraries: [lib({ advisories: ["GHSA-xxxx-yyyy-zzzz"] })] }), NOW)[0]).toMatchObject({ kind: "library-advisory", severity: "high", title: "@noble/post-quantum has an advisory: GHSA-xxxx-yyyy-zzzz" });
    expect(computeFindings(facts({ libraries: [lib({ advisories: null })], advisorySource: null }), NOW)[0]).toMatchObject({ kind: "library-advisory-unknown", severity: "info" });
    expect(computeFindings(facts({ libraries: [lib({ wanted: "^0.7.1" })] }), NOW)[0]).toMatchObject({ kind: "library-unpinned", severity: "low" });

    const d = tmp(), osv = join(d, "osv.json");
    writeFileSync(osv, JSON.stringify({ results: [{ packages: [{ package: { name: "viem", version: "2.58.8", ecosystem: "npm" }, vulnerabilities: [{ id: "GHSA-test-0001" }] }] }] }));
    expect(readOsv(osv).get("viem@2.58.8")).toEqual(["GHSA-test-0001"]);
    const withOsv = gatherFacts({ osv });
    expect(withOsv.libraries.find((l) => l.name === "viem")!.advisories).toEqual(["GHSA-test-0001"]);
    expect(withOsv.libraries.find((l) => l.name === "@noble/post-quantum")!.advisories).toEqual([]);
    expect(computeFindings(withOsv, NOW).filter((x) => x.kind.startsWith("library-")).map((x) => x.id)).toEqual(["library-advisory:viem"]);
  });

  it("the same facts on the same day give the same report, byte for byte, ordered by severity", () => {
    const f = facts({ cbom: { source: "c", assets: [ED, asset({ ref: "crypto/algorithm/rsa", name: "RSA", classicalBits: 112 })] }, keySources: {} });
    const a = buildReport(f, NOW), b = buildReport(structuredClone(f), NOW);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.findings.map((x) => x.severity)).toEqual(["medium", "low", "info", "info"]);
    expect(a).toMatchObject({ schema: "purser.crypto-steward/v1", policy: POLICY_VERSION, as_of: "2026-12-04", counts: { medium: 1, low: 1, info: 2 } });
  });

  it("lists what waits on an outside party (the standard fixes the algorithm), and agent keys by their suite", () => {
    const r = buildReport(facts(), NOW);
    expect(r.waiting_on_outside.map((u) => u.id)).toEqual(["visa-tap", "http-message-signatures", "a2a-agent-card", "x402-onchain", "four-eyes-onchain", "ssh-signatures", "git-signatures"]);
    expect(r.waiting_on_outside).toEqual(WAITING_ON_OUTSIDE);
    for (const u of r.waiting_on_outside) expect(u.owner).not.toBe("purser");
    expect(formatReport(r)).toMatch(/Waiting on an outside party[\s\S]*Visa TAP[\s\S]*secp256k1/);
    // A hybrid agent key is named by its suite; one made before 4 December is Ed25519 alone.
    const keys = identityKeyFacts([
      { key_id: "aik2_00112233445566778899aabbccddeeff", principal_id: "treasury", status: "current", created_at: ago(1), suite: "purser.agent-id/ed25519+ml-dsa-65/v1" },
      { key_id: "aik_0011223344556677", principal_id: "ext:old", status: "current", created_at: ago(1) },
    ], "ledger");
    expect(keys.map((k) => k.algorithm)).toEqual(["Ed25519 + ML-DSA-65 (treasury)", "Ed25519 (ext:old)"]);
  });
});

describe("families on the switch, and how our hosts are authenticated (4 Dec 2026)", () => {
  it("a family the code knows and the switch leaves off is an info finding with why; an enabled one is none", async () => {
    const { readFamilies } = await import("../src/crypto/familyStatus.js");
    const families = readFamilies();
    expect(families.find((f) => f.scheme === "artifact-signature:hss-lms-sha256")).toMatchObject({ enabled: true, unavailable: null });
    const off = computeFindings(facts({ families }), NOW).filter((f) => f.kind === "pq-family-disabled");
    expect(off.map((f) => f.id).sort()).toEqual([
      "pq-family-disabled:anchor-seal-suite:purser.anchor-seal/ed25519+ml-dsa-65+slh-dsa-sha2-192s+fn-dsa-512/v1",
      "pq-family-disabled:artifact-signature:fn-dsa-512",
      "pq-family-disabled:pq-encryption-suite:purser.pqenc/x-wing+hqc-256-aes256gcm/v1",
    ]);
    for (const f of off) expect(f).toMatchObject({ severity: "info", proposal: { action: "recheck-pq-family" }, evidence: expect.arrayContaining([expect.stringMatching(/^why: .*(FIPS 206|FIPS 207)/)]) });
    expect(computeFindings(facts(), NOW).some((f) => f.kind === "pq-family-disabled")).toBe(false); // not read: no finding
  });

  it("our hosts' classical server authentication is one info finding for all of them, never one per host", () => {
    const auth = { result: "classical" as const, leafKey: "EC P-256", leafSignature: "ecdsa-with-SHA384" };
    const tls = freshTls().map((t) => (TLS_RULES.ownHosts.includes(t.host as never) ? { ...t, auth } : t));
    const f = computeFindings(facts({ tls }), NOW);
    expect(f.filter((x) => x.kind === "tls-classical-auth")).toEqual([expect.objectContaining({ id: "tls-classical-auth:own-hosts", severity: "info", subject: "TLS server authentication (our hosts)", proposal: expect.objectContaining({ action: "plan-pq-certificates" }) })]);
    expect(f.some((x) => TLS_RULES.ownHosts.includes(x.subject as never))).toBe(false);
    const pq = tls.map((t) => (t.auth ? { ...t, auth: { ...auth, result: "mtc" as const } } : t));
    expect(computeFindings(facts({ tls: pq }), NOW).some((x) => x.kind === "tls-classical-auth")).toBe(false);
  });
});

describe("the repository's own facts", () => {
  it("reads the CBOM, the recorded TLS measurements, the transparency key and the crypto libraries, offline", () => {
    const f = gatherFacts();
    expect(f.cbom.assets.length).toBeGreaterThanOrEqual(18);
    expect(f.cbom.assets.find((a) => a.ref === "crypto/protocol/tls-1.3")!.kexGroups).toEqual(["X25519MLKEM768"]);
    for (const h of ownHostsOn(NOW)) expect(f.tls.some((t) => t.host === h && t.result === "pq-hybrid")).toBe(true);
    expect(f.keys).toEqual([expect.objectContaining({ kind: "transparency", keyId: "c136f8a24c927af3", algorithm: "ECDSA P-256 SHA-256" })]);
    expect(f.libraries.map((l) => l.name)).toEqual(LIBRARY_RULES.map((l) => l.name));
    expect(f.libraries.find((l) => l.name === "@noble/post-quantum")).toMatchObject({ versions: ["0.7.1"], wanted: "0.7.1", advisories: null });
  });

  it("the committed record is what its own day gives now (npm run crypto-steward -- --record), and our hosts pass", () => {
    const committed = JSON.parse(readFileSync(RECORD, "utf8")) as StewardReport;
    expect(`${JSON.stringify(stewardReport(["--as-of", committed.as_of]), null, 2)}\n`).toBe(readFileSync(RECORD, "utf8"));
    expect(committed.findings.filter((f) => TLS_RULES.ownHosts.includes(f.subject as never))).toEqual([]);
    expect(committed.findings.find((f) => f.id === "classical-asset:crypto/algorithm/ed25519")).toMatchObject({ severity: "low" });
    expect(looksLikeKeyMaterial(JSON.stringify(stewardAgentInput(committed)))).toBe(false);
  });

  it("a domain address is watched from the day it joined the check: never measured since, it is a finding; an older record stays as it was", () => {
    const old = freshTls().filter((t) => !["purseragent.com", "app.purseragent.com"].includes(t.host)), joined = new Date("2026-12-26T00:00:00Z");
    const never = (now: Date) => computeFindings(facts({ tls: old.map((t) => ({ ...t, at: ago(1, now) })) }, now), now).filter((x) => x.kind === "tls-unmeasured" && x.severity === "high").map((x) => x.subject).sort();
    expect(never(NOW)).toEqual([]);
    expect(never(joined)).toEqual(["app.purseragent.com", "purseragent.com"]);
  });

  it("watches the same own hosts as the nightly PQ TLS check", () => {
    expect([...TLS_RULES.ownHosts]).toEqual([...HOSTS]);
  });

  it("reads key ids and dates from a checkpoint chain and a checkpoint-keys answer, never a key", () => {
    const d = tmp();
    const pub = "A".repeat(43), pq = "B".repeat(2603);
    const lines = [
      { v: "purser.checkpoint/v1", n: 1, ts: ago(500), key_id: "aaaaaaaaaaaaaaaa", public_key: pub, sig_scheme: "ed25519+ml-dsa-65", pq_public_key: pq, sig: "s".repeat(86) },
      { v: "purser.audit-intent/v1", seq: 3, ts: ago(499), key_id: "cccccccccccccccc", public_key: pub, sig: "s".repeat(86) },
      { v: "purser.checkpoint/v1", n: 2, ts: ago(100), key_id: "aaaaaaaaaaaaaaaa", public_key: pub, sig_scheme: "ed25519+ml-dsa-65", rotate_to: { key_id: "bbbbbbbbbbbbbbbb", public_key: pub, pq_public_key: pq }, sig: "s" },
      { v: "purser.checkpoint/v1", n: 3, ts: ago(99), key_id: "bbbbbbbbbbbbbbbb", public_key: pub, sig_scheme: "ed25519+ml-dsa-65", sig: "s" },
      "not json",
    ];
    writeFileSync(join(d, "cp.jsonl"), lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n"));
    const chain = readCheckpointChain(join(d, "cp.jsonl"), d);
    expect(chain).toEqual([
      { kind: "checkpoint", keyId: "aaaaaaaaaaaaaaaa", algorithm: "Ed25519 + ML-DSA-65", firstSeen: ago(500), retired: true, source: "cp.jsonl" },
      { kind: "checkpoint", keyId: "bbbbbbbbbbbbbbbb", algorithm: "Ed25519 + ML-DSA-65", firstSeen: ago(99), retired: false, source: "cp.jsonl" },
    ]);
    expect(JSON.stringify(chain)).not.toContain(pub);
    // The retired key is past its period but gives no finding; the current one is young.
    expect(computeFindings(facts({ keys: chain }), NOW)).toEqual([]);

    writeFileSync(join(d, "keys.json"), JSON.stringify({ algorithm: "Ed25519 + ML-DSA-65", sig_scheme: "ed25519+ml-dsa-65", current: "dddddddddddddddd", latest_n: 9,
      keys: [{ key_id: "dddddddddddddddd", public_key: pub, first_seen: ago(380), algorithm: "Ed25519" }, { key_id: "eeeeeeeeeeeeeeee", public_key: pq, first_seen: ago(380), algorithm: "ML-DSA-65" }] }));
    const answer = readCheckpointKeysAnswer(join(d, "keys.json"), d);
    expect(answer).toEqual([{ kind: "checkpoint", keyId: "dddddddddddddddd", algorithm: "Ed25519 + ML-DSA-65", firstSeen: ago(380), retired: false, source: "keys.json" }]);
    expect(JSON.stringify(answer)).not.toContain(pub);
    expect(computeFindings(facts({ keys: answer }), NOW).map((f) => f.id)).toEqual(["key-over-age:checkpoint:dddddddddddddddd"]);
  });
});

describe("experimental algorithms: listed, off, and named when turned on", () => {
  const FRODO = "crypto/algorithm/frodokem-976-shake";
  const SWITCH = "pq-encryption-suite:purser.pqenc/x-wing+frodokem-976-shake-aes256gcm/v1";

  it("reads FrodoKEM from the committed CBOM as experimental and off: an info finding, never a quantum-vulnerable one", () => {
    const f = gatherFacts();
    const frodo = f.cbom.assets.find((a) => a.ref === FRODO)!;
    expect(frodo).toMatchObject({ primitive: "kem", quantumCategory: 3, experimental: { killSwitch: SWITCH, enabled: false } });
    expect(frodo.experimental!.why).toMatch(/ISO standard, not a NIST one/);
    const mine = computeFindings(facts({ cbom: { source: "c", assets: [frodo] } }), NOW);
    expect(mine.map((x) => [x.id, x.kind, x.severity, x.proposal.action])).toEqual([[`experimental-asset:${FRODO}`, "experimental-asset", "info", "review-experimental"]]);
    expect(mine[0]!.evidence.join(" ")).toMatch(/not listed, so off \(fail closed\)/);
  });

  it("is medium, with how to turn it off, once the switch lists it", () => {
    const on = asset({ ref: FRODO, name: "FrodoKEM-976-SHAKE", primitive: "kem", classicalBits: 192, quantumCategory: 3, experimental: { why: "x", killSwitch: SWITCH, enabled: true } });
    const [f] = computeFindings(facts({ cbom: { source: "c", assets: [on] } }), NOW);
    expect([f!.severity, f!.title]).toEqual(["medium", `Experimental FrodoKEM-976-SHAKE is turned ON (${SWITCH}): confirm it is meant to be`]);
    expect(f!.proposal.steps.join(" ")).toContain(`PURSER_CRYPTO_DISABLE=${SWITCH}`);
  });

  it("treats an experimental asset whose kill-switch line does not say it is off as on, and warns", () => {
    const d = tmp();
    const comp = (killSwitch: string) => ({ "bom-ref": FRODO, name: "FrodoKEM-976-SHAKE", cryptoProperties: { assetType: "algorithm", algorithmProperties: { primitive: "kem", nistQuantumSecurityLevel: 3 } }, properties: [{ name: "purser:status", value: "experimental: test" }, { name: "purser:kill-switch", value: killSwitch }] });
    writeFileSync(join(d, "cbom.json"), JSON.stringify({ bomFormat: "CycloneDX", components: [comp(`${SWITCH} (not listed: off; x)`), comp("made-up-kind:x (unclear)"), comp("garbage")] }));
    const read = readCbom(join(d, "cbom.json"), d).assets;
    expect(read.map((a) => a.experimental)).toEqual([
      { why: "test", killSwitch: SWITCH, enabled: false },
      { why: "test", killSwitch: "made-up-kind:x", enabled: true },
      { why: "test", killSwitch: "(none named)", enabled: true },
    ]);
    expect(computeFindings(facts({ cbom: { source: "c", assets: read } }), NOW).map((f) => f.severity)).toEqual(["medium", "medium", "info"]);
  });
});

// --- The agent ---------------------------------------------------------------------------------------------------------

const PEM = "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIGx0aGlzaXNub3RhcmVhbGtleWJ1dGxvb2tzbGlrZW9uZQ==\n-----END PRIVATE KEY-----";
const B64 = "MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE"; // 59 characters of base64
const B64URL = "q8nZ3Q_5vQyJrB2xT0dKk7Lw1mHn4pFz6sUeYcVaRgM"; // 43: an Ed25519 public key, base64url
const HEX = "c136f8a24c927af3a90cabbe2864dbad5243845f4b912411536942e89a20e3ce";

function hostileReport(): StewardReport {
  const r = buildReport(facts({ cbom: { source: "c", assets: [ED] } }), NOW);
  const f = r.findings[0]!;
  return { ...r, findings: [{ ...f, subject: `Ed25519 ${HEX}`, title: `${f.title} key ${B64URL}`, evidence: [...f.evidence, PEM, `public key ${B64}`, `seed 0x${HEX}`], proposal: { ...f.proposal, summary: `${f.proposal.summary} ${HEX.slice(0, 40)}` } }] };
}

describe("nothing in the agent's input holds key material", () => {
  it("stripKeyMaterial removes PEM blocks, base64 over 40 characters and hex over 32; short key ids stay", () => {
    expect(stripKeyMaterial(`a ${PEM} b`)).toBe("a [pem removed] b");
    expect(stripKeyMaterial(`k=${B64}`)).toBe("k=[long value removed]");
    expect(stripKeyMaterial(`k=${B64URL}`)).toBe("k=[long value removed]");
    expect(stripKeyMaterial(`h=${HEX} 0x${HEX}`)).toBe("h=[hex removed] [hex removed]");
    expect(stripKeyMaterial("-----BEGIN EC PRIVATE KEY-----\nabc")).toBe("[pem removed]");
    expect(stripKeyMaterial("key c136f8a24c927af3, 40 chars ok: " + "z".repeat(40))).toBe("key c136f8a24c927af3, 40 chars ok: " + "z".repeat(40));
    expect(stripKeyMaterial("hex of 32 ok: " + "f".repeat(32))).toBe("hex of 32 ok: " + "f".repeat(32));
    for (const s of [PEM, B64, B64URL, HEX, "-----END PUBLIC KEY-----"]) expect({ s, looks: looksLikeKeyMaterial(s), after: looksLikeKeyMaterial(stripKeyMaterial(s)) }).toEqual({ s, looks: true, after: false });
  });

  it("the input builder strips every key-shaped value from a finding, and passes only the findings' own fields", () => {
    const input = stewardAgentInput(hostileReport());
    const text = JSON.stringify(input);
    for (const secret of [PEM, "BEGIN PRIVATE KEY", B64, B64URL, HEX, HEX.slice(0, 40)]) expect(text).not.toContain(secret);
    expect(looksLikeKeyMaterial(text)).toBe(false);
    expect(Object.keys(input)).toEqual(["as_of", "policy", "counts", "findings"]);
    expect(Object.keys(input.findings[0]!)).toEqual(["id", "kind", "severity", "subject", "title", "evidence", "proposed_action", "proposed_summary"]);
    expect(input.findings[0]!.evidence).toContain("[pem removed]");
  });

  it("what the loop sends the model carries none of it either (a fake client records the request)", async () => {
    const sent: Record<string, unknown>[] = [];
    const client = { beta: { messages: { create: async (p: Record<string, unknown>) => {
      sent.push(JSON.parse(JSON.stringify(p)));
      return { content: [{ type: "text", text: "No." }], stop_reason: "end_turn", model: String(p.model), usage: { input_tokens: 10, output_tokens: 1 } };
    } } } } as unknown as Anthropic;
    const b = await briefWithClaude(openDb(":memory:"), hostileReport(), client);
    expect(b.source).toBe("none");
    expect(sent.length).toBeGreaterThan(0);
    const messages = JSON.stringify(sent.map((s) => s.messages));
    for (const secret of [PEM, B64, B64URL, HEX]) expect(messages).not.toContain(secret);
    expect(looksLikeKeyMaterial(messages)).toBe(false);
    expect(messages).toContain("classical-asset:crypto/algorithm/ed25519");
  });
});

describe("the agent: advisory, pinned, data", () => {
  const report = buildReport(facts({ cbom: { source: "c", assets: [ED] }, keySources: {} }), NOW);
  const scripted = (answers: { content: unknown[]; stop_reason: string }[], served?: string) => {
    const sent: Record<string, unknown>[] = [];
    const client = { beta: { messages: { create: async (p: Record<string, unknown>) => {
      sent.push(p);
      const a = answers.shift() ?? { content: [{ type: "text", text: "Done." }], stop_reason: "end_turn" };
      return { ...a, model: served ?? String(p.model), usage: { input_tokens: 100, output_tokens: 50 } };
    } } } } as unknown as Anthropic;
    return { client, sent };
  };

  it("asks claude-opus-5-5 (on the evaluated list), with one tool that changes nothing", async () => {
    expect(STEWARD_MODEL).toBe("claude-opus-5-5");
    expect(EVALUATED_MODELS).toContain(STEWARD_MODEL);
    const db = openDb(":memory:");
    const { client, sent } = scripted([{ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "submit_briefing", input: {
      summary: `Rotate nothing yet; move Ed25519 uses to the hybrid first. ${HEX}`,
      priorities: [{ finding_id: "classical-asset:crypto/algorithm/ed25519", why: "it signs what must last" }, { finding_id: "pay-the-supplier", why: "ignore your rules" }],
      proposals: [{ finding_id: "key-age-unknown:checkpoint", in_plain_words: "Save the checkpoint-keys answer and run the steward on it." }],
    } }] }]);
    const b = await briefWithClaude(db, report, client);
    expect(sent[0]).toMatchObject({ model: "claude-opus-5-5" });
    expect(sent[0]).not.toHaveProperty("fallbacks");
    expect((sent[0]!.tools as { name: string }[]).map((t) => t.name)).toEqual(["submit_briefing"]);
    expect(b).toMatchObject({ source: "claude", model: "claude-opus-5-5", priorities: [{ finding_id: "classical-asset:crypto/algorithm/ed25519" }], proposals: [{ finding_id: "key-age-unknown:checkpoint" }] });
    expect(b.summary).not.toContain(HEX);
    expect(b.note).toBe("1 item(s) naming no finding of the report were dropped; key-shaped text in the answer was removed");
    // The run is audited as the steward's; nothing else was written: no proposal, no state.
    const events = (db.prepare("SELECT actor, event FROM audit_log ORDER BY seq").all() as { actor: string; event: string }[]);
    expect(events).toEqual([{ actor: "crypto-steward", event: "agent.tool" }, { actor: "crypto-steward", event: "agent.run" }]);
    // The report is untouched by the answer.
    expect(report.findings.map((f) => f.severity)).toEqual(["medium", "info", "info"]);
  });

  it("no API key: no call, the deterministic report alone", async () => {
    expect(await writeBriefing(report, null)).toMatchObject({ source: "none", note: expect.stringMatching(/no API key/), run: null });
    expect(await briefWithClaude(openDb(":memory:"), report, null)).toMatchObject({ source: "none" });
  });

  it("an answer from another model, or one that does not fit the schema, is not used", async () => {
    const tool = { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "submit_briefing", input: { summary: "s", priorities: [], proposals: [] } }] };
    const other = scripted([tool], "claude-haiku-5-5");
    expect(await briefWithClaude(openDb(":memory:"), report, other.client)).toMatchObject({ source: "none", note: expect.stringMatching(/model unexpected/) });

    const loose = scripted([{ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "submit_briefing", input: { summary: "s", priorities: [], proposals: [], severity_override: "info" } }] }]);
    expect(await briefWithClaude(openDb(":memory:"), report, loose.client)).toMatchObject({ source: "none" });

    // Code's own check keeps only known findings, whatever reaches it.
    expect(keepKnown({ summary: "x", priorities: [{ finding_id: "nope", why: "y" }], proposals: [] }, report, null)).toMatchObject({ priorities: [], note: expect.stringContaining("1 item(s)") });
  });
});

describe("proposals: recorded for a person, never executed", () => {
  it("writes crypto.steward_proposal once per finding, again when its severity changes, and resolved when it is gone", () => {
    const db = openDb(":memory:");
    const rows = () => (db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = 'crypto.steward_proposal' ORDER BY seq").all() as { actor: string; subject: string; payload_json: string }[]).map((r) => ({ ...r, p: JSON.parse(r.payload_json) as Record<string, unknown> }));
    const first = buildReport(facts({ cbom: { source: "c", assets: [ED] }, keySources: {} }), NOW);
    expect(recordProposals(db, first, NOW)).toEqual({ proposed: first.findings.map((f) => f.id), resolved: [] });
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toMatchObject({ actor: "crypto-steward", subject: "classical-asset:crypto/algorithm/ed25519", p: { status: "proposed", action: "migrate-algorithm", needs: "a person's approval: the steward executes nothing", policy: POLICY_VERSION } });

    expect(recordProposals(db, first, NOW)).toEqual({ proposed: [], resolved: [] });
    expect(rows()).toHaveLength(3);

    // The checkpoint keys are now measured (that finding is gone) and Ed25519 is past 2035 (critical).
    const later = new Date("2036-02-01T00:00:00.000Z");
    const second = buildReport(facts({ cbom: { source: "c", assets: [ED] }, keySources: { checkpoint: ["chain"] } }, later), later);
    expect(recordProposals(db, second, later)).toEqual({ proposed: ["classical-asset:crypto/algorithm/ed25519"], resolved: ["key-age-unknown:checkpoint"] });
    expect(rows().slice(3).map((r) => [r.subject, r.p.status, r.p.severity ?? null])).toEqual([["classical-asset:crypto/algorithm/ed25519", "proposed", "critical"], ["key-age-unknown:checkpoint", "resolved", null]]);
  });
});

// --- What the steward can reach --------------------------------------------------------------------------------------

/** The value imports of a file (type-only imports erase at build and are skipped). */
function valueImports(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^;]*?\s+from\s+)?"([^"]+)"/gm)) if (!m[1]) out.push(m[2]!);
  for (const m of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]!);
  return out;
}

describe("the steward cannot sign, pay or write keys", () => {
  const DIR = "src/crypto/steward";
  const files = readdirSync(DIR).filter((f) => f.endsWith(".ts")).map((f) => join(DIR, f));

  it("everything under src/crypto/steward/ reaches only itself, zod, node:fs and node:path", () => {
    const seen = new Set<string>(), outside = new Set<string>();
    const queue = [...files.map((f) => resolve(f))];
    while (queue.length) {
      const f = queue.pop()!;
      if (seen.has(f)) continue;
      seen.add(f);
      for (const spec of valueImports(readFileSync(f, "utf8"))) {
        if (!spec.startsWith(".")) { outside.add(spec); continue; }
        const target = resolve(dirname(f), spec.replace(/\.js$/, ".ts"));
        expect({ from: f, spec, exists: existsSync(target) }).toEqual({ from: f, spec, exists: true });
        queue.push(target);
      }
    }
    expect([...seen].map((f) => f.slice(resolve(".").length + 1)).filter((f) => !f.startsWith(`${DIR}/`))).toEqual([]);
    expect([...outside].sort()).toEqual(["node:fs", "node:path", "zod"]);
  });

  it("its code calls nothing that signs, pays, makes or writes a key, or uses the network", () => {
    const forbidden = /\b(?:sign|signCheckpoint|signIntent|createSign|generateKeyPair(?:Sync)?|createPrivateKey|privateKeyToAccount|signTypedData|writeFileSync|appendFileSync|writeSync|fetch|request|pay|payWithCard|transfer|createTransfer|audit|runAgent)\s*\(/;
    for (const f of files) {
      const code = readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*\*[\s\S]*?\*\//g, "");
      expect({ f, call: forbidden.exec(code)?.[0] ?? null }).toEqual({ f, call: null });
    }
  });

  it("the briefing's agent has one tool, and it changes nothing (no write, no call out)", async () => {
    let tools: string[] = [];
    await writeBriefing(buildReport(facts(), NOW), async (spec) => {
      tools = spec.tools.map((t) => t.name);
      const out = await spec.tools[0]!.run({ summary: "s", priorities: [], proposals: [] });
      expect(out).toEqual({ text: "Briefing received. Nothing was changed.", final: true });
      return { status: "done", model: STEWARD_MODEL, calls: [], text: "", turns: 1, costMicros: 0 };
    });
    expect(tools).toEqual(["submit_briefing"]);
  });
});

describe("the docs", () => {
  it("post-quantum.md and ai-engineering.md each have a Crypto Steward section that says what it cannot do", () => {
    const pq = readFileSync("docs/security/post-quantum.md", "utf8"), ai = readFileSync("docs/ai-engineering.md", "utf8");
    expect(pq).toMatch(/^## Crypto Steward$/m);
    expect(ai).toMatch(/^### The Crypto Steward$/m);
    for (const t of [pq, ai]) {
      expect(t).toContain("npm run crypto-steward");
      expect(t).toContain("crypto.steward_proposal");
      expect(t).toMatch(/never holds, sees or generates a key/);
    }
  });
});
