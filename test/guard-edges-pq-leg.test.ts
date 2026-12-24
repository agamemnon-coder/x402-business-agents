// The edges of the post-quantum half of the execution guard (src/passkey/pqLegGuard.ts), 24 Dec 2026: cases found by
// breaking the guard on purpose. A payment whose passkey signature is gone from the ledger is refused; a PIN counts only
// while the CFO's signed change and the setting both say so, for any authenticator that says "PIN"; a PRF output is seen
// wherever it is; and the console's words follow the last signed change, never a forged row. Test money, no network.
import { describe, expect, it } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { checkPqLeg, finishPqLeg, hybridPolicyOf, pqBindHash, recordPqAssertion, startPqLeg } from "../src/passkey/pqLeg.js";
import { carriesPrfOutput, markDemoLedger, markNewCompanyHybrid, pinFallbackAllowed, pqLegRefusal, pqPolicyOn, uvRefusal } from "../src/passkey/pqLegGuard.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { createProposal } from "../src/policy/approvals.js";
import { SYSTEM_DEFAULT_EVENT } from "../src/policy/companyDefaults.js";
import { PQ_PIN_FALLBACK_KEY, PQ_REQUIRED_KEY } from "../src/policy/pqPolicyRule.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { SoftLeg } from "./support/pqLeg.js";

const RP = "kit11.example.workers.dev", ORIGIN = `https://${RP}`, C = { origin: ORIGIN, rpId: RP };
const t0 = new Date("2026-12-04T10:00:00Z");
/** An authenticator of nobody Purser knows. */
const FOREIGN = "11111111-2222-4333-8444-555555555555";
type Co = { db: DB; hw: FakeAuthenticator; counter: number };
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem => ({ ticket: `pqe-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
const set = (db: DB, key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, t0.toISOString());

/** A company with the CFO's passkey. `existing`: it had a key before hybrid approvals were a new company's default. */
async function company(existing = false): Promise<Co> {
  const db = openDb(":memory:"), hw = new FakeAuthenticator();
  if (existing) db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, transports, rp_id, origin, label, aaguid, registration_json, enrolled_at, status) VALUES ('old-key-0001', 'AA', 0, NULL, ?, ?, 'max', NULL, '{}', ?, 'REVOKED')").run(RP, ORIGIN, t0.toISOString());
  const { window, code } = openEnrolment(db, C, t0);
  await processRegistration(db, item("registration", { code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  return { db, hw, counter: 0 };
}

async function bind(c: Co, leg: SoftLeg): Promise<void> {
  const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
  const credential = await leg.register({ challenge: w.challenge, ...C });
  const ch = challengeFor(pqBindHash(c.hw.credentialId, leg.id, leg.spkiSha256));
  expect(await finishPqLeg(c.db, { partner: c.hw.credentialId, credential, partner_binding: c.hw.sign({ challenge: ch, ...C, counter: ++c.counter }), pq_binding: await leg.sign({ challenge: ch, ...C }) }, t0)).toMatchObject({ ok: true });
}

async function approve(c: Co, id: string, hash: string, leg?: SoftLeg): Promise<void> {
  const ch = { challenge: challengeFor(hash), ...C };
  const hw = c.hw.sign({ ...ch, counter: ++c.counter }), pq: AuthenticationResponseJSON | undefined = leg ? await leg.sign(ch) : undefined;
  const checked = await checkPqLeg(c.db, { keyId: hw.id, termsSha256: hash, pq });
  if (!checked.ok) throw new Error(checked.reason);
  expect(await processAssertion(c.db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: hw }, id), t0)).toMatchObject({ status: "approved" });
  if (checked.leg) recordPqAssertion(c.db, { proposalId: id, termsSha256: hash, leg: checked.leg, pq, counter: checked.counter }, t0);
}

async function signedChange(c: Co, key: string, to: string, leg?: SoftLeg): Promise<void> {
  const p = proposePolicyChange(c.db, { changes: [{ key, to }], reason: `the CFO sets ${key} to ${to}` }, "human", t0);
  await approve(c, p.proposal_id, p.terms_sha256, leg);
  executePolicyChange(c.db, p.proposal_id, t0);
}

describe("the execution guard's post-quantum half", () => {
  it("an approved payment whose passkey signature is not in the ledger is refused, not let through as nothing to check", async () => {
    const c = await company(), leg = new SoftLeg();
    await bind(c, leg);
    const terms: Terms = { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: "P-0009", expires_at: "2026-12-04T10:10:00Z", total: "0.60" };
    createProposal(c.db, { terms, createdBy: "support" }, t0);
    const hash = termsHash(terms);
    await approve(c, "P-0009", hash, leg);
    expect(pqLegRefusal(c.db, "P-0009", hash, true)).toBeNull();
    // The same proposal asked about under other terms: no signature is stored for those either.
    expect(pqLegRefusal(c.db, "P-0009", "0".repeat(64), true)).toMatch(/no passkey signature is stored for its terms/);
    c.db.prepare("DELETE FROM passkey_assertions").run();
    expect(pqLegRefusal(c.db, "P-0009", hash, true)).toMatch(/no passkey signature is stored for its terms/);
  });

  it("a PIN counts for no authenticator unless the CFO's signed change and the setting both allow it", async () => {
    const c = await company();
    const pin = (await new SoftLeg(-49, { uv: "pin" }).sign({ challenge: challengeFor("0".repeat(64)), ...C })).response.authenticatorData;
    const refused = /unlocked with a PIN, which this company does not accept/;
    expect(uvRefusal(c.db, pin, FOREIGN)).toMatch(refused);
    expect(uvRefusal(c.db, pin, null)).toMatch(refused);
    set(c.db, PQ_PIN_FALLBACK_KEY, "on"); // a row nobody signed
    expect(pinFallbackAllowed(c.db)).toBe(false);
    set(c.db, PQ_PIN_FALLBACK_KEY, "off");
    await signedChange(c, PQ_PIN_FALLBACK_KEY, "on");
    expect(pinFallbackAllowed(c.db)).toBe(true);
    expect(uvRefusal(c.db, pin, FOREIGN)).toBeNull();
    set(c.db, PQ_PIN_FALLBACK_KEY, "off"); // switched off in the settings: the older signature does not keep it on
    expect(pinFallbackAllowed(c.db)).toBe(false);
    expect(uvRefusal(c.db, pin, FOREIGN)).toMatch(refused);
  });
});

describe("a passkey's PRF output that was sent along is seen, and nothing else is taken for one", () => {
  it.each([
    [{ clientExtensionResults: { prf: { results: { first: "secret" } } } }, true],
    [{ clientExtensionResults: { prf: { results: null } } }, true],
    [{ clientExtensionResults: { prf: { enabled: true } } }, false],
    [{ clientExtensionResults: { prf: null } }, false],
    [{ clientExtensionResults: { prf: "yes" } }, false],
    [{ clientExtensionResults: {} }, false],
    [{ clientExtensionResults: null }, false],
    [{ clientExtensionResults: "prf" }, false],
    [{}, false],
    [null, false],
  ])("%j: %s", (credential, seen) => { expect(carriesPrfOutput(credential)).toBe(seen); });
});

describe("whether hybrid approvals are required, and in whose words", () => {
  const cloudDefault = (db: DB, key = PQ_REQUIRED_KEY, value: string | string[] = "on") => audit(db, "system", SYSTEM_DEFAULT_EVENT, PQ_REQUIRED_KEY, { key, value, label: "Purser Cloud's secure default" }, t0);

  it("Purser Cloud's default counts only as its own row about this key, set to \"on\"", async () => {
    const c = await company(true);
    expect(pqPolicyOn(c.db)).toBe(false);
    cloudDefault(c.db, "another.key");
    cloudDefault(c.db, PQ_REQUIRED_KEY, "off");
    cloudDefault(c.db, PQ_REQUIRED_KEY, ["on"]);
    expect(pqPolicyOn(c.db)).toBe(false);
    cloudDefault(c.db);
    expect(pqPolicyOn(c.db)).toBe(true);
    expect(hybridPolicyOf(c.db).how).toMatch(/^on by Purser Cloud's default/);
  });

  it("the CFO's later signed change is named instead of the default; a forged row is not", async () => {
    const c = await company(true);
    cloudDefault(c.db);
    audit(c.db, "human", "policy.changed", PQ_REQUIRED_KEY, { key: PQ_REQUIRED_KEY, from: "", to: "on", proposal_id: "P-9999" }, t0);
    expect(hybridPolicyOf(c.db).how).toMatch(/^on by Purser Cloud's default/);
    await signedChange(c, PQ_REQUIRED_KEY, "on");
    expect(hybridPolicyOf(c.db).how).toBe("required by the CFO's signed policy: in force from the company's first post-quantum leg");
    cloudDefault(c.db); // a default written after it
    expect(hybridPolicyOf(c.db).how).toMatch(/^on by Purser Cloud's default/);
  });

  it("an older ledger's own row keeps the requirement on until a signed change lifts it, never an unsigned one", async () => {
    const c = await company(true);
    c.db.exec("CREATE TABLE IF NOT EXISTS pq_policy (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL)");
    c.db.prepare("INSERT INTO pq_policy (key, value, at) VALUES ('required_since', ?, ?)").run(t0.toISOString(), t0.toISOString());
    expect(pqPolicyOn(c.db)).toBe(true);
    audit(c.db, "human", "policy.changed", PQ_REQUIRED_KEY, { key: PQ_REQUIRED_KEY, from: "on", to: "off", proposal_id: "P-9999" }, t0);
    expect(pqPolicyOn(c.db)).toBe(true);
    set(c.db, PQ_REQUIRED_KEY, "on");
    await signedChange(c, PQ_REQUIRED_KEY, "off");
    expect(pqPolicyOn(c.db)).toBe(false);
    set(c.db, PQ_REQUIRED_KEY, "on"); // on again after it, by whatever way: it only tightens, so it counts
    expect(pqPolicyOn(c.db)).toBe(true);
  });

  it("a new company starts with it on; the public demo's ledger and one that had a key are left as they are", async () => {
    const fresh = openDb(":memory:"), demo = openDb(":memory:");
    markDemoLedger(demo);
    expect(markNewCompanyHybrid(demo, t0)).toBe(false);
    expect(pqPolicyOn(demo)).toBe(false);
    expect(markNewCompanyHybrid(fresh, t0)).toBe(true);
    expect(pqPolicyOn(fresh)).toBe(true);
    expect(markNewCompanyHybrid((await company(true)).db, t0)).toBe(false);
  });
});
