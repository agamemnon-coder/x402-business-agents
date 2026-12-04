// Hybrid agent identity (4 Dec; docs/security/agent-identity.md#hybrid-keys): an agent's key is Ed25519 + ML-DSA-65
// (or -87), each half its own secret; a request carries both signatures over a domain-separated message naming the suite
// and the company; the agent API requires both. Refusals first: a stripped ML-DSA leg, a leg signed under another
// context, an Ed25519-only proof from an agent that has a hybrid key (downgrade), a key rotated out, a revoked key and
// another company's key are each refused with their own code; then what passes, the migration path and the policy.
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { ed25519Seed, mlDsaFromSeed } from "../src/audit/pq.js";
import { openDb, type DB } from "../src/db/open.js";
import {
  acceptKeyRotation, allowClassicalAgents, currentIdentityKey, hybridLegs, hybridRequired, identityKeyHistory, identityTenant, isHybridAgent, issueIdentityKey,
  newHybridKeyText, parseHybridKey, proofFromHeader, proofHeader, requireHybridAgents, revokeIdentityKey, setIdentityTenant, signAgentRequest, signKeyRotation,
  verifyAgentIdentity, type HybridProof, type IdentityProof,
} from "../src/policy/agentIdentity.js";
import { hybridMessage, SUITE_ED25519, SUITE_HYBRID_65, SUITE_HYBRID_87, simulateAgentPqMissing } from "../src/crypto/agentIdentitySuite.js";
import { principal } from "../src/policy/principals.js";

const NOW = new Date("2026-12-04T10:00:00.000Z");
const BODY = { amount_eur: "19.00", merchant: "TrailData Reports" };
const req = (agent: string, proof: unknown, o: { target?: string; body?: unknown } = {}) => ({ agent, method: "tools/call", target: o.target ?? "pay_with_card", body: o.body ?? BODY, proof });
const check = (db: DB, agent: string, proof: unknown, o: { target?: string; body?: unknown; mode?: "required" | "optional" } = {}) =>
  verifyAgentIdentity(db, req(agent, proof, o), { mode: o.mode ?? "required", via: "test", now: NOW });
const codeOf = (v: ReturnType<typeof check>) => (v.ok ? "ok" : v.code);
const signed = (key: string, agent: string, o: { target?: string; now?: Date; keyId?: string } = {}) =>
  signAgentRequest(key, { agent, method: "tools/call", target: o.target ?? "pay_with_card", body: BODY, now: o.now ?? NOW, ...(o.keyId ? { keyId: o.keyId } : {}) });
const audits = (db: DB, event: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);

/** A company's ledger with a hybrid agent (made with the principal, as every new agent is). */
function company(tenant: string, agent = "treasury") {
  const db = openDb(":memory:");
  setIdentityTenant(db, tenant, "max", NOW);
  principal(db, agent, NOW);
  const key = issueIdentityKey(db, agent, NOW)!;
  return { db, agent, key: key.private_pem, keyId: key.key_id };
}

/** An agent as it was before 4 December: an Ed25519 key alone (its principal row written as an older ledger has it). */
function legacyAgent(db: DB, agent: string) {
  db.prepare("INSERT INTO principals (principal_id, kind, capabilities_json, status, created_at, updated_at) VALUES (?, 'outside', '{\"tools\":[],\"rails\":[],\"currencies\":[],\"payees\":[]}', 'ACTIVE', ?, ?)").run(agent, NOW.toISOString(), NOW.toISOString());
  return issueIdentityKey(db, agent, NOW, { suite: SUITE_ED25519 })!;
}

afterEach(() => simulateAgentPqMissing(false));

describe("hybrid agent requests: the refusals", () => {
  it("refuses a proof whose ML-DSA leg was stripped, and a v2 proof relabelled as v1", () => {
    const c = company("ten_alpha");
    const p = signed(c.key, c.agent) as HybridProof;
    const { pq_sig: _gone, ...stripped } = p;
    expect(codeOf(check(c.db, c.agent, stripped))).toBe("identity_pq_leg_missing");
    expect(codeOf(check(c.db, c.agent, { ...p, pq_sig: "" }))).toBe("identity_pq_leg_missing");
    // Relabelled as a v1 proof (no suite, no tenant, no ML-DSA leg): its key id is not a v1 key id, and the agent is hybrid.
    const { suite: _s, tenant: _t, pq_sig: _q, ...rest } = p;
    expect(codeOf(check(c.db, c.agent, { ...rest, v: 1 }))).toBe("identity_malformed");
    expect(audits(c.db, "principal.identity_refused").map((a) => a.code)).toEqual(["identity_pq_leg_missing", "identity_pq_leg_missing", "identity_malformed"]);
  });

  it("refuses a leg signed under another context (an offer's or a rotation's), and an ML-DSA leg from another key", () => {
    const c = company("ten_alpha");
    const k = parseHybridKey(c.key);
    const p = signed(c.key, c.agent) as HybridProof;
    const { sig: _a, pq_sig: _b, ...env } = p;
    // The ML-DSA leg made under the offer context, the Ed25519 leg under the request's: the ML-DSA half fails.
    const offerLegs = hybridLegs(k, "offer", env), rotationLegs = hybridLegs(k, "rotation", env);
    expect(codeOf(check(c.db, c.agent, { ...p, pq_sig: offerLegs.pq_sig }))).toBe("identity_bad_pq_signature");
    expect(codeOf(check(c.db, c.agent, { ...p, pq_sig: rotationLegs.pq_sig }))).toBe("identity_bad_pq_signature");
    // Both legs under the offer context: the Ed25519 half fails first (the context is inside what it signs too).
    expect(codeOf(check(c.db, c.agent, { ...p, ...offerLegs }))).toBe("identity_bad_signature");
    // The ML-DSA leg of another key of the same company and agent.
    const other = newHybridKeyText({ tenant: "ten_alpha", agent: c.agent });
    expect(codeOf(check(c.db, c.agent, { ...p, pq_sig: (signed(other, c.agent, { keyId: c.keyId }) as HybridProof).pq_sig }))).toBe("identity_bad_pq_signature");
    // The envelope changed after signing (its suite claimed as ML-DSA-87): refused before any signature is trusted.
    expect(codeOf(check(c.db, c.agent, { ...p, suite: SUITE_HYBRID_87 }))).toBe("identity_suite_mismatch");
    // The same proof, both legs intact, passes.
    expect(check(c.db, c.agent, p)).toMatchObject({ ok: true, key_id: c.keyId, suite: SUITE_HYBRID_65 });
  });

  it("refuses an Ed25519-only request from an agent that has a hybrid key: a downgrade, whichever key it names", () => {
    const db = openDb(":memory:");
    const old = legacyAgent(db, "ext:acme");
    expect(old.key_id).toMatch(/^aik_[0-9a-f]{16}$/);
    // Before its migration, its Ed25519 proof passes, labelled classical only.
    expect(check(db, "ext:acme", signed(old.private_pem, "ext:acme"))).toMatchObject({ ok: true, suite: SUITE_ED25519 });
    expect(audits(db, "principal.identity_verified").at(-1)).toMatchObject({ classical_only: true, suite: SUITE_ED25519 });
    // The owner rotates it: the next key is hybrid (the migration path), signed by the old one this process holds.
    const fresh = issueIdentityKey(db, "ext:acme", NOW)!;
    expect(fresh.suite).toBe(SUITE_HYBRID_65);
    expect(audits(db, "principal.identity_migrated").at(-1)).toMatchObject({ from: old.key_id, to: fresh.key_id, signed_by_previous: true });
    // Its old Ed25519 key, or any Ed25519 key at all, is refused as a downgrade (not merely as a rotated-out key).
    expect(codeOf(check(db, "ext:acme", signed(old.private_pem, "ext:acme")))).toBe("identity_downgrade");
    const stranger = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    expect(codeOf(check(db, "ext:acme", signed(stranger, "ext:acme")))).toBe("identity_downgrade");
    // And it is never issued an Ed25519-only key again, nor an ML-DSA-65 key once it has held -87.
    expect(() => issueIdentityKey(db, "ext:acme", NOW, { suite: SUITE_ED25519 })).toThrow(/downgrade/);
    issueIdentityKey(db, "ext:acme", NOW, { suite: SUITE_HYBRID_87 });
    expect(() => issueIdentityKey(db, "ext:acme", NOW, { suite: SUITE_HYBRID_65 })).toThrow(/downgrade/);
    expect(check(db, "ext:acme", signed(fresh.private_pem, "ext:acme"))).toMatchObject({ ok: false, code: "identity_key_rotated" });
  });

  it("refuses a key rotated out by the agent's own rotation, which the old key and the new one both sign", () => {
    const c = company("ten_alpha");
    const next = newHybridKeyText({ tenant: "ten_alpha", agent: c.agent, level: "ml-dsa-87" });
    const rotation = signKeyRotation(c.key, next, { agent: c.agent, tenant: "ten_alpha", now: NOW });
    // Refusals of the rotation itself: not signed by the old key, a downgrade, another company, a stripped leg.
    const stranger = newHybridKeyText({ tenant: "ten_alpha", agent: c.agent });
    const forged = signKeyRotation(stranger, next, { agent: c.agent, tenant: "ten_alpha", now: NOW });
    expect(acceptKeyRotation(c.db, { ...forged, old_key_id: c.keyId }, { via: "test", now: NOW })).toMatchObject({ ok: false, code: "identity_bad_signature" });
    expect(acceptKeyRotation(c.db, { ...rotation, old_pq_sig: null }, { via: "test", now: NOW })).toMatchObject({ ok: false, code: "identity_pq_leg_missing" });
    expect(acceptKeyRotation(c.db, { ...rotation, new_key: { ...rotation.new_key, suite: SUITE_ED25519 } }, { via: "test", now: NOW })).toMatchObject({ ok: false, code: "identity_downgrade" });
    expect(acceptKeyRotation(c.db, { ...rotation, tenant: "ten_bravo" }, { via: "test", now: NOW })).toMatchObject({ ok: false, code: "identity_wrong_tenant" });
    expect(acceptKeyRotation(c.db, { ...rotation, extra: 1 }, { via: "test", now: NOW })).toMatchObject({ ok: false, code: "identity_malformed" });
    expect(currentIdentityKey(c.db, c.agent)!.key_id).toBe(c.keyId);
    // The real one is accepted: the new ML-DSA-87 key is current, the old key is refused from now on.
    const ok = acceptKeyRotation(c.db, rotation, { via: "test", now: NOW });
    expect(ok).toEqual({ ok: true, key_id: parseHybridKey(next).key_id });
    expect(codeOf(check(c.db, c.agent, signed(c.key, c.agent)))).toBe("identity_key_rotated");
    expect(check(c.db, c.agent, signed(next, c.agent))).toMatchObject({ ok: true, suite: SUITE_HYBRID_87 });
    // Presented again, and a move back down to ML-DSA-65: refused.
    expect(acceptKeyRotation(c.db, rotation, { via: "test", now: NOW })).toMatchObject({ ok: false, code: "identity_key_rotated" });
    const down = signKeyRotation(next, newHybridKeyText({ tenant: "ten_alpha", agent: c.agent }), { agent: c.agent, tenant: "ten_alpha", now: NOW });
    expect(acceptKeyRotation(c.db, down, { via: "test", now: NOW })).toMatchObject({ ok: false, code: "identity_downgrade" });
    const h = identityKeyHistory(c.db, c.agent);
    expect(h.at(-1)).toMatchObject({ key_id: ok.ok ? ok.key_id : "", suite: SUITE_HYBRID_87, status: "current", rotated_from: c.keyId, signed_by_previous: true });
  });

  it("refuses a revoked key, for requests and for introducing a successor", () => {
    const c = company("ten_alpha");
    const proof = signed(c.key, c.agent);
    revokeIdentityKey(c.db, c.agent, c.keyId, "the key file leaked", "max", NOW);
    expect(check(c.db, c.agent, proof)).toMatchObject({ ok: false, code: "identity_key_revoked" });
    const rotation = signKeyRotation(c.key, newHybridKeyText({ tenant: "ten_alpha", agent: c.agent }), { agent: c.agent, tenant: "ten_alpha", now: NOW });
    expect(acceptKeyRotation(c.db, rotation, { via: "test", now: NOW })).toMatchObject({ ok: false, code: "identity_key_revoked" });
    expect(audits(c.db, "principal.identity_key_revoked").at(-1)).toMatchObject({ key_id: c.keyId, by: "max" });
    // The owner issues a new key: that one works, the revoked one stays refused.
    const fresh = issueIdentityKey(c.db, c.agent, NOW)!;
    expect(check(c.db, c.agent, signed(fresh.private_pem, c.agent))).toMatchObject({ ok: true });
    expect(codeOf(check(c.db, c.agent, signed(c.key, c.agent)))).toBe("identity_key_revoked");
  });

  it("refuses another company's agent key: by its company, by its key id, and when its rows are copied in", () => {
    const a = company("ten_alpha"), b = company("ten_bravo");
    const fromA = signed(a.key, a.agent);
    expect(check(b.db, b.agent, fromA)).toMatchObject({ ok: false, code: "identity_wrong_tenant" });
    // The proof relabelled with B's company: both legs sign the company, and B does not know A's key.
    expect(codeOf(check(b.db, b.agent, { ...fromA, tenant: "ten_bravo" }))).toBe("identity_unknown_key");
    // A's key rows copied into B's ledger (as a current key of B's treasury agent): still A's company.
    const keyRow = a.db.prepare("SELECT * FROM principal_identity_keys WHERE key_id = ?").get(a.keyId) as Record<string, string>;
    const pqRow = a.db.prepare("SELECT * FROM principal_identity_pq WHERE key_id = ?").get(a.keyId) as Record<string, string>;
    b.db.prepare("UPDATE principal_identity_keys SET status = 'retired' WHERE principal_id = ?").run(b.agent);
    b.db.prepare("INSERT INTO principal_identity_keys (key_id, principal_id, public_key, status, created_at) VALUES (?, ?, ?, 'current', ?)").run(keyRow.key_id, b.agent, keyRow.public_key, keyRow.created_at);
    b.db.prepare("INSERT INTO principal_identity_pq (key_id, principal_id, tenant, suite, pq_public_key, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(pqRow.key_id, b.agent, pqRow.tenant, pqRow.suite, pqRow.pq_public_key, pqRow.created_at);
    expect(check(b.db, b.agent, { ...signed(a.key, a.agent), tenant: "ten_bravo" })).toMatchObject({ ok: false, code: "identity_wrong_tenant" });
    // A ledger's company is pinned once.
    expect(() => setIdentityTenant(a.db, "ten_bravo", "max")).toThrow(/belong to tenant ten_alpha/);
  });

  it("refuses a hybrid proof whose ML-DSA half cannot be checked here: never passed on the Ed25519 half alone", () => {
    const c = company("ten_alpha");
    const p = signed(c.key, c.agent);
    simulateAgentPqMissing(true);
    expect(check(c.db, c.agent, p)).toMatchObject({ ok: false, code: "identity_pq_unavailable" });
    // Nor does a hybrid agent get an Ed25519 key because ML-DSA is missing; a new agent does, labelled and audited.
    expect(() => issueIdentityKey(c.db, c.agent, NOW)).toThrow(/downgrade/);
    principal(c.db, "support", NOW);
    expect(currentIdentityKey(c.db, "support")!.suite).toBe(SUITE_ED25519);
    expect(audits(c.db, "principal.identity_key_classical").at(-1)!.why).toMatch(/ML-DSA is not available/);
  });
});

describe("the company's policy: hybrid agents required", () => {
  it("refuses an Ed25519-only proof from every agent, and an unsigned request even in optional mode", () => {
    const db = openDb(":memory:");
    const old = legacyAgent(db, "ext:legacy");
    expect(check(db, "ext:legacy", signed(old.private_pem, "ext:legacy"))).toMatchObject({ ok: true });
    requireHybridAgents(db, "max", NOW);
    expect(hybridRequired(db)).toBe(true);
    expect(audits(db, "principal.identity_hybrid_required").at(-1)).toMatchObject({ by: "max", classical_agents: "ext:legacy" });
    expect(check(db, "ext:legacy", signed(old.private_pem, "ext:legacy", { now: new Date(NOW.getTime() + 1000) }))).toMatchObject({ ok: false, code: "identity_hybrid_required" });
    expect(check(db, "ext:legacy", undefined, { mode: "optional" })).toMatchObject({ ok: false, code: "identity_hybrid_required" });
    expect(() => issueIdentityKey(db, "ext:legacy", NOW, { suite: SUITE_ED25519 })).toThrow(/requires hybrid agents/);
    // The migration: the owner rotates it to a hybrid key, which passes.
    const fresh = issueIdentityKey(db, "ext:legacy", NOW)!;
    expect(isHybridAgent(db, "ext:legacy")).toBe(true);
    expect(check(db, "ext:legacy", signed(fresh.private_pem, "ext:legacy"))).toMatchObject({ ok: true, suite: SUITE_HYBRID_65 });
    // Relaxing it is a loosening: it names the CFO's approval.
    expect(() => allowClassicalAgents(db, "max", "because")).toThrow(/loosening/);
    allowClassicalAgents(db, "max", "P-0042", NOW);
    expect(hybridRequired(db)).toBe(false);
  });

  it("an agent may migrate itself: its Ed25519 key signs its new hybrid key, which signs too", () => {
    const db = openDb(":memory:");
    const old = legacyAgent(db, "ext:self");
    const tenant = identityTenant(db);
    const next = newHybridKeyText({ tenant, agent: "ext:self" });
    const r = signKeyRotation(old.private_pem, next, { agent: "ext:self", tenant, now: NOW });
    expect(r.old_pq_sig).toBeNull();
    // The new key's legs (proof of possession) are required too.
    expect(acceptKeyRotation(db, { ...r, new_pq_sig: r.old_sig }, { via: "test", now: NOW })).toMatchObject({ ok: false, code: "identity_bad_pq_signature" });
    expect(acceptKeyRotation(db, r, { via: "test", now: NOW })).toMatchObject({ ok: true });
    expect(audits(db, "principal.identity_key_rotated_by_agent").at(-1)).toMatchObject({ from: old.key_id, migrated_from_classical: true });
    expect(codeOf(check(db, "ext:self", signed(old.private_pem, "ext:self")))).toBe("identity_downgrade");
  });
});

describe("the keys", () => {
  it("each half has its own secret: the ML-DSA key is not derived from the Ed25519 seed, and a key file whose seeds match is refused", () => {
    const text = newHybridKeyText({ tenant: "ten_alpha", agent: "treasury" });
    const k = parseHybridKey(text);
    // src/audit/pq.ts derives its ML-DSA-65 key from the Ed25519 seed; an agent key does not.
    expect(mlDsaFromSeed(ed25519Seed(k.ed)).publicKey).not.toBe(k.pqPublic);
    const body = JSON.parse(Buffer.from(text.split("\n").slice(1, -2).join(""), "base64").toString("utf8")) as Record<string, string>;
    const reuse = { ...body, ml_dsa_seed: body.ed25519_seed };
    const armored = `-----BEGIN PURSER AGENT KEY-----\n${Buffer.from(JSON.stringify(reuse)).toString("base64")}\n-----END PURSER AGENT KEY-----\n`;
    expect(() => parseHybridKey(armored)).toThrow(/share their seed/);
    // The key id binds both halves, the company and the agent.
    expect(() => parseHybridKey(armored.replace(body.key_id!, "aik2_" + "0".repeat(32)))).toThrow();
    expect(k.key_id).toMatch(/^aik2_[0-9a-f]{32}$/);
  });

  it("a hybrid proof goes in one HTTP header and back; the ledger and the audit log hold no private half", () => {
    const c = company("ten_alpha");
    const p = signed(c.key, c.agent);
    expect(proofFromHeader(proofHeader(p))).toEqual(p);
    const v1: IdentityProof = { v: 1, agent: "x", key_id: "aik_0000000000000000", method: "m", target: "t", body_sha256: "0".repeat(64), ts: NOW.toISOString(), nonce: "n".repeat(16), sig: "s".repeat(86) };
    expect(proofFromHeader(proofHeader(v1))).toEqual(v1);
    const dump = JSON.stringify(c.db.prepare("SELECT * FROM principal_identity_keys").all()) + JSON.stringify(c.db.prepare("SELECT * FROM principal_identity_pq").all()) + JSON.stringify(c.db.prepare("SELECT * FROM audit_log").all());
    expect(dump).not.toContain("PURSER AGENT KEY");
    for (const line of c.key.split("\n").slice(1, -2)) expect(dump).not.toContain(line);
  });

  it("both legs sign context ‖ 0x00 ‖ JCS(envelope), and the ML-DSA level is a parameter (ML-DSA-87 its own suite)", () => {
    const k = parseHybridKey(newHybridKeyText({ tenant: "ten_alpha", agent: "treasury", level: "ml-dsa-87" }));
    expect(k.suite).toBe(SUITE_HYBRID_87);
    expect(Buffer.from(k.pqPublic, "base64url")).toHaveLength(2592);
    const m = hybridMessage("request", { v: 2 });
    expect(Buffer.from(m).toString("utf8")).toBe("purser.agent-request/v2\u0000{\"v\":2}");
  });
});
