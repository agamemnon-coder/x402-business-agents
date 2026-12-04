// The post-quantum leg (4 Dec, src/passkey/pqLeg.ts): an ML-DSA credential bound to the hardware passkey, never an
// approval key on its own. Owner's rule: stronger than the chip passkey, never weaker. Breaks if, once a company bound a
// leg, ES256 alone or ML-DSA alone approves or pays; if the execution guard runs a payment without a stored leg
// signature that verifies over the exact terms; if deleting the policy row lifts the requirement; if a leg binds
// without both keys' signatures over the binding, or a second leg without an active leg's vouch; if a leg is removed
// without its own signature; if a PIN-unlocked leg counts where the company does not allow it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { activeLegs, checkPqLeg, finishPqLeg, legLabel, pqBindHash, pqRequired, pqRevokeHash, PQ_AUTHENTICATOR_AAGUID, PQ_KEY_HOST_AAGUID, PQ_LEG_LABEL, recordPqAssertion, revokePqLeg, startPqLeg } from "../src/passkey/pqLeg.js";
import { pqLegRefusal } from "../src/passkey/pqLegGuard.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ADMIN_TOKEN, ORIGIN as CLOUD_ORIGIN, RP as CLOUD_RP, testCloud, type TestCloud } from "./support/cloud.js";
import { SoftLeg } from "./support/pqLeg.js";
import { proposePolicyChange } from "../src/executors/policyChange.js";
import { BROWSER_CONFIRMED_KEY, BROWSER_CONFIRMED_WITH_PQ_LEG, browserConfirmedRefusal } from "../src/policy/browserConfirmed.js";
/** A policy value written straight into the ledger, as an older ledger may already hold it. */
const setPolicy = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, t0.toISOString());

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const t0 = new Date("2026-12-04T10:00:00Z");
const C = { origin: ORIGIN, rpId: RP };
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `pql-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
const refundTerms = (id: string, total: string): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2026-12-04T10:10:00Z", total });
function propose(db: DB, id: string, total = "0.60"): string {
  const terms = refundTerms(id, total);
  createProposal(db, { terms, createdBy: "support" }, t0);
  return termsHash(terms);
}

/** A runner ledger with an ES256 hardware passkey as its approval key. */
async function company() {
  const db = openDb(":memory:");
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, C, t0);
  await processRegistration(db, item("registration", { code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  return { db, hw, counter: 0 };
}

/** Binds `leg` to `hw`: the window, the new credential, both keys over the binding (and a vouch when given). */
async function bind(c: { db: DB; hw: FakeAuthenticator; counter: number }, leg: SoftLeg, o: { vouch?: SoftLeg; skipHw?: boolean; skipPq?: boolean; hwSignsOther?: boolean } = {}) {
  const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
  const credential = await leg.register({ challenge: w.challenge, ...C });
  const ch = challengeFor(pqBindHash(c.hw.credentialId, leg.id, leg.spkiSha256));
  const other = challengeFor(pqBindHash(c.hw.credentialId, "another-leg-0001", leg.spkiSha256));
  return finishPqLeg(c.db, {
    partner: c.hw.credentialId, credential,
    partner_binding: o.skipHw ? { id: c.hw.credentialId } : c.hw.sign({ challenge: o.hwSignsOther ? other : ch, ...C, counter: ++c.counter }),
    pq_binding: o.skipPq ? { id: leg.id } : await leg.sign({ challenge: ch, ...C }),
    ...(o.vouch ? { vouch: await o.vouch.sign({ challenge: ch, ...C }) } : {}),
  }, t0);
}

/** The engine's approval (src/engine/host.ts approve): the leg checked, the passkey's approval, the leg's signature stored. */
async function approve(c: { db: DB; hw: FakeAuthenticator; counter: number }, id: string, hash: string, signers: { hw?: AuthenticationResponseJSON; pq?: AuthenticationResponseJSON }) {
  const keyId = signers.hw?.id ?? signers.pq?.id ?? null;
  const leg = await checkPqLeg(c.db, { keyId, termsSha256: hash, pq: signers.pq });
  if (!leg.ok) return { status: "refused", message: leg.reason };
  const out = await processAssertion(c.db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: signers.hw ?? signers.pq }, id), t0);
  if (out.status === "approved" && leg.leg) recordPqAssertion(c.db, { proposalId: id, termsSha256: hash, leg: leg.leg, pq: signers.pq, counter: leg.counter }, t0);
  return out;
}

describe("binding the leg: both keys sign one hash naming both", () => {
  it("binds an ML-DSA-65 leg made by the Purser PQ Authenticator's own bytes, labelled, and from then on required", async () => {
    const c = await company();
    expect(pqRequired(c.db)).toBe(false);
    const leg = new SoftLeg(-49);
    expect(await bind(c, leg)).toMatchObject({ ok: true, credential_id: leg.id, partner_credential_id: c.hw.credentialId, label: PQ_LEG_LABEL });
    expect(pqRequired(c.db)).toBe(true);
    expect(activeLegs(c.db)).toEqual([expect.objectContaining({ credential_id: leg.id, alg: "ML-DSA-65", aaguid: PQ_AUTHENTICATOR_AAGUID, label: PQ_LEG_LABEL })]);
    expect(legLabel({ alg: -50, aaguid: PQ_AUTHENTICATOR_AAGUID })).toBe("post-quantum passkey (ML-DSA-87, Purser PQ Authenticator)");
    expect(legLabel({ alg: -49, aaguid: PQ_KEY_HOST_AAGUID })).toBe("post-quantum passkey (ML-DSA-65, hardware-sealed (TPM), Purser PQ key host)");
    expect(legLabel({ alg: -50, aaguid: "00000000-0000-0000-0000-000000000000" })).toBe("post-quantum passkey (ML-DSA-87)");
  });

  it("refuses a binding without the hardware key's signature, without the leg's, or with the hardware key over another binding", async () => {
    for (const o of [{ skipHw: true }, { skipPq: true }, { hwSignsOther: true }]) {
      const c = await company();
      const r = await bind(c, new SoftLeg(), o);
      expect(r, JSON.stringify(o)).toMatchObject({ ok: false, reason: expect.stringMatching(/binding|signature/) });
      expect(pqRequired(c.db)).toBe(false);
    }
  });

  it("refuses an ES256 key as the leg: the second leg must be post-quantum", async () => {
    const c = await company();
    const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
    const es = new FakeAuthenticator();
    const r = await finishPqLeg(c.db, { partner: c.hw.credentialId, credential: es.register({ challenge: w.challenge, ...C }), partner_binding: {}, pq_binding: {} }, t0);
    expect(r).toEqual({ ok: false, reason: "the second leg must be a post-quantum (ML-DSA) key: this one is not" });
  });

  it("a second leg needs an active leg's vouch; replacing a passkey's own leg needs that leg's own signature", async () => {
    const c = await company();
    const first = new SoftLeg();
    expect(await bind(c, first)).toMatchObject({ ok: true });
    expect(await bind(c, new SoftLeg())).toEqual({ ok: false, reason: "this passkey already has a post-quantum key: it is replaced only with that key's own signature (vouch)" });
    const stranger = new SoftLeg();
    expect(await bind(c, new SoftLeg(), { vouch: stranger })).toMatchObject({ ok: false });
    const next = new SoftLeg(-50);
    expect(await bind(c, next, { vouch: first })).toMatchObject({ ok: true, replaced: first.id, label: "post-quantum passkey (ML-DSA-87, Purser PQ Authenticator)" });
    expect(activeLegs(c.db).map((l) => l.credential_id)).toEqual([next.id]);
  });

  it("a leg unlocked by a PIN binds only where the company allows the weaker fallback; another authenticator's UV flag is enough", async () => {
    const c = await company();
    expect(await bind(c, new SoftLeg(-49, { uv: "pin" }))).toMatchObject({ ok: false, reason: expect.stringMatching(/unlocked with a PIN, which this company does not accept/) });
    expect(await bind(c, new SoftLeg(-49, { uv: null }))).toMatchObject({ ok: false, reason: expect.stringMatching(/does not say how it verified you/) });
    c.db.prepare("INSERT INTO pq_policy (key, value, at) VALUES ('pin_fallback', 'allowed', ?)").run(t0.toISOString());
    expect(await bind(c, new SoftLeg(-49, { uv: "pin" }))).toMatchObject({ ok: true });
    const d = await company();
    expect(await bind(d, new SoftLeg(-49, { uv: null, aaguid: "11111111-2222-4333-8444-555555555555" }))).toMatchObject({ ok: true, label: "post-quantum passkey (ML-DSA-65)" });
    const e = await company();
    expect(await bind(e, new SoftLeg(-50, { uv: "tpm", aaguid: PQ_KEY_HOST_AAGUID }))).toMatchObject({ ok: true, label: "post-quantum passkey (ML-DSA-87, hardware-sealed (TPM), Purser PQ key host)" });
  });
});

describe("approving once a leg is bound: both signatures, or nothing", () => {
  it("ES256 alone is refused, ML-DSA alone is refused, both approve and the guard runs it", async () => {
    const c = await company();
    const leg = new SoftLeg();
    await bind(c, leg);
    const hash = propose(c.db, "P-0001");
    const ch = { challenge: challengeFor(hash), ...C };
    const hw = c.hw.sign({ ...ch, counter: ++c.counter });
    const pq = await leg.sign(ch);
    expect(await approve(c, "P-0001", hash, { hw })).toMatchObject({ status: "refused", message: expect.stringMatching(/the post-quantum one is missing/) });
    expect(await approve(c, "P-0001", hash, { pq })).toMatchObject({ status: "refused", message: expect.stringMatching(/alone approves nothing/) });
    expect(await approve(c, "P-0001", hash, { hw, pq })).toMatchObject({ status: "approved" });
    expect(beginExecution(c.db, "P-0001", undefined, t0)).toEqual(refundTerms("P-0001", "0.60"));
  });

  it("the leg's signature over other terms, or by another ML-DSA key, is refused", async () => {
    const c = await company();
    const leg = new SoftLeg();
    await bind(c, leg);
    const hash = propose(c.db, "P-0001");
    const hw = c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter });
    const cent = await leg.sign({ challenge: challengeFor(termsHash(refundTerms("P-0001", "0.61"))), ...C });
    expect(await approve(c, "P-0001", hash, { hw, pq: cent })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify over these terms/) });
    const other = new SoftLeg();
    const forged = { ...(await other.sign({ challenge: challengeFor(hash), ...C })), id: leg.id, rawId: leg.id };
    expect(await approve(c, "P-0001", hash, { hw, pq: forged })).toMatchObject({ status: "refused" });
  });

  it("the execution guard re-verifies the stored leg signature: deleted or altered, nothing runs; deleting the policy row lifts nothing", async () => {
    const c = await company();
    const leg = new SoftLeg();
    await bind(c, leg);
    const hash = propose(c.db, "P-0001");
    const ch = { challenge: challengeFor(hash), ...C };
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ ...ch, counter: ++c.counter }), pq: await leg.sign(ch) })).toMatchObject({ status: "approved" });
    expect(pqLegRefusal(c.db, "P-0001", hash, true)).toBeNull();
    const row = c.db.prepare("SELECT assertion_json FROM pq_leg_assertions").get() as { assertion_json: string };
    const altered = JSON.parse(row.assertion_json) as AuthenticationResponseJSON;
    const sig = Buffer.from(altered.response.signature, "base64url");
    sig[40] = sig[40]! ^ 1;
    c.db.prepare("UPDATE pq_leg_assertions SET assertion_json = ?").run(JSON.stringify({ ...altered, response: { ...altered.response, signature: sig.toString("base64url") } }));
    expect(pqLegRefusal(c.db, "P-0001", hash, true)).toMatch(/does not verify over the exact terms/);
    c.db.prepare("DELETE FROM pq_leg_assertions").run();
    c.db.prepare("DELETE FROM pq_policy").run();
    expect(pqRequired(c.db)).toBe(true);
    expect(() => beginExecution(c.db, "P-0001", undefined, t0)).toThrow(/no post-quantum signature of the key bound to passkey/);
    expect(c.db.prepare("SELECT status FROM proposals WHERE proposal_id = 'P-0001'").get()).toEqual({ status: "APPROVED" });
  });

  it("a company without a leg is unchanged: ES256 alone approves and runs, and a stray leg signature is refused", async () => {
    const c = await company();
    const hash = propose(c.db, "P-0001");
    const hw = c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter });
    expect(await checkPqLeg(c.db, { keyId: c.hw.credentialId, termsSha256: hash, pq: await new SoftLeg().sign({ challenge: challengeFor(hash), ...C }) })).toMatchObject({ ok: false });
    expect(await approve(c, "P-0001", hash, { hw })).toMatchObject({ status: "approved" });
    expect(beginExecution(c.db, "P-0001", undefined, t0)).toEqual(refundTerms("P-0001", "0.60"));
  });
});

describe("removing a leg: only with its own signature, and the requirement stays", () => {
  it("refuses another key's signature, takes its own, and then the passkey alone still approves nothing", async () => {
    const c = await company();
    const leg = new SoftLeg();
    await bind(c, leg);
    const ch = { challenge: challengeFor(pqRevokeHash(leg.id)), ...C };
    expect(await revokePqLeg(c.db, { credential_id: leg.id, assertion: c.hw.sign({ ...ch, counter: ++c.counter }) }, t0)).toEqual({ ok: false, reason: "a post-quantum key is removed only with its own signature" });
    expect(await revokePqLeg(c.db, { credential_id: leg.id, assertion: await leg.sign({ challenge: challengeFor(termsHash(refundTerms("X", "1.00"))), ...C }) }, t0)).toMatchObject({ ok: false });
    expect(await revokePqLeg(c.db, { credential_id: leg.id, assertion: await leg.sign(ch) }, t0)).toEqual({ ok: true, revoked: leg.id });
    expect(pqRequired(c.db)).toBe(true);
    const hash = propose(c.db, "P-0001");
    expect(await approve(c, "P-0001", hash, { hw: c.hw.sign({ challenge: challengeFor(hash), ...C, counter: ++c.counter }) })).toMatchObject({ status: "refused", message: expect.stringMatching(/has no post-quantum key bound/) });
    // A new leg binds again with the hardware key alone (no leg is active to vouch), and approvals need both again.
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: true });
  });
});

describe("Purser Cloud's routes: bind, approve with both, pay with both", () => {
  let c: TestCloud;
  beforeAll(() => { c = testCloud({ engine: true, tryIt: {} }); });
  afterAll(() => c.close());

  it("binds over the routes, refuses ES256 alone and ML-DSA alone at approve, and pays the exact terms with both", { timeout: 60_000 }, async () => {
    expect((await c.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key: "starts", value: "on" } })).status).toBe(200);
    const s = (await c.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": "203.0.113.79" } })).json.session as string;
    const invoice = ((await c.req("POST", "/v1/engine/samples/clean", { key: s })).json.invoice as { id: string }).id;
    const hw = new FakeAuthenticator();
    const cc = { origin: CLOUD_ORIGIN, rpId: CLOUD_RP };
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: s });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential: hw.register({ challenge: st.json.challenge as string, ...cc }) } })).status).toBe(200);
    const leg = new SoftLeg(-50);
    const ps = await c.req("POST", "/v1/engine/passkey/pq/start", { key: s });
    expect(ps.json).toMatchObject({ partner: hw.credentialId, vouch_keys: [] });
    const credential = await leg.register({ challenge: ps.json.challenge as string, ...cc });
    const ch = challengeFor(pqBindHash(hw.credentialId, leg.id, leg.spkiSha256));
    const fin = await c.req("POST", "/v1/engine/passkey/pq/finish", { key: s, body: { credential, partner_binding: hw.sign({ challenge: ch, ...cc, counter: 1 }), pq_binding: await leg.sign({ challenge: ch, ...cc }) } });
    expect(fin.status, JSON.stringify(fin.json)).toBe(200);
    expect(fin.json.label).toBe("post-quantum passkey (ML-DSA-87, Purser PQ Authenticator)");
    expect((await c.req("GET", "/v1/engine", { key: s })).json.pq).toMatchObject({ required: true, legs: [expect.objectContaining({ credential_id: leg.id })] });

    const p = (await c.req("POST", `/v1/engine/invoices/${invoice}/pay`, { key: s })).json.proposal as { id: string; challenge: string; terms_sha256: string };
    const hwSig = hw.sign({ challenge: p.challenge, ...cc, counter: 2 });
    const pqSig = await leg.sign({ challenge: p.challenge, ...cc });
    const ap = (body: Record<string, unknown>) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.terms_sha256, ...body } });
    expect((await ap({ credential: hwSig })).json).toMatchObject({ status: "refused" });
    expect((await ap({ credential: pqSig })).json).toMatchObject({ status: "refused" });
    expect((await ap({ credential: hwSig, pq: pqSig })).json).toMatchObject({ status: "approved" });
    const terms = (await c.req("GET", `/v1/engine/proposals/${p.id}/terms`, { key: s })).json.terms as Record<string, unknown>;
    const noLeg = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, credential: hwSig } });
    expect(noLeg.json.outcome, JSON.stringify(noLeg.json).slice(0, 400)).toBe("refused");
    const cent = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms: { ...terms, amount: "1850.01" }, credential: hwSig, pq: pqSig } });
    expect(cent.json.outcome).toBe("refused");
    const paid = await c.req("POST", `/v1/engine/proposals/${p.id}/pay`, { key: s, body: { terms, credential: hwSig, pq: pqSig } });
    expect(paid.json.outcome, JSON.stringify(paid.json).slice(0, 400)).toBe("paid");
  });
});

// Integration (4 Dec 2026): the browser's payment dialog (SPC, approval.browser_confirmed_eur) returns no PRF output, so it
// cannot carry a post-quantum leg's signature. Both required would leave nothing able to approve above the amount: the
// combination is refused where either is written, with its failure code, and neither check is skipped at the guard.
describe("the browser's payment confirmation and a post-quantum leg exclude each other", () => {
  it("refuses requiring the browser's confirmation in a company with a leg, by policy change (the phone's included)", async () => {
    const c = await company();
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: true });
    expect(pqRequired(c.db)).toBe(true);
    expect(() => proposePolicyChange(c.db, { changes: [{ key: BROWSER_CONFIRMED_KEY, to: "1000.00" }], reason: "SPC above 1000" }, "human", t0)).toThrow(new RegExp(`^${BROWSER_CONFIRMED_WITH_PQ_LEG}:`));
    // Off stays possible, and nothing else is refused for it.
    expect(browserConfirmedRefusal(c.db, "")).toBeNull();
  });

  it("refuses binding a first leg while the company requires the browser's confirmation; without it the same leg binds", async () => {
    const c = await company();
    setPolicy(c.db, BROWSER_CONFIRMED_KEY, "1000.00");
    const r = await bind(c, new SoftLeg());
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(new RegExp(`^${BROWSER_CONFIRMED_WITH_PQ_LEG}:`)) });
    expect(pqRequired(c.db)).toBe(false);
    setPolicy(c.db, BROWSER_CONFIRMED_KEY, "");
    expect(await bind(c, new SoftLeg())).toMatchObject({ ok: true });
    expect(browserConfirmedRefusal(c.db, "1000.00")).toMatch(new RegExp(`^${BROWSER_CONFIRMED_WITH_PQ_LEG}:`));
  });
});
