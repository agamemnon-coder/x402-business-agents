// A native ML-DSA-65 passkey (RFC 9964, COSE alg -49, AKP) as the post-quantum leg, straight from a standard
// authenticator (a security key or a password manager that supports ML-DSA itself), with no Purser extension: the
// binding window advertises -49 first, the credential is verified exactly as the extension's leg is (attestation
// "none", the UV flag required, an AKP key as RFC 9964 has it), bound to the hardware passkey with the same pqBindHash,
// and re-checked by the same execution guard. No "purser-uv" is asked of it: its UV flag is its word for user
// verification. Nothing is loosened: a leg that says it can be synced (BE) is refused as before, and an authenticator
// claiming one of Purser's own AAGUIDs is still held to purser-uv.
// Refusals beside the success: ES256 alone; the leg over other terms; the leg bound to another person's passkey (at the
// binding and at the approval); no UV flag; synced; a Purser AAGUID without purser-uv. Keys: the repository's NIST ACVP
// ML-DSA-65 key-generation vectors. Test money; no network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { activeLegs, checkPqLeg, finishPqLeg, pqBindHash, pqRequired, PQ_AUTHENTICATOR_AAGUID, PQ_LEG_ALGORITHMS, recordPqAssertion, startPqLeg } from "../src/passkey/pqLeg.js";
import { pqLegRefusal } from "../src/passkey/pqLegGuard.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { mlDsa65KeyGenVectors, NATIVE_AAGUID, NativeMlDsaLeg } from "./support/nativeMlDsaLeg.js";
import { ORIGIN as CLOUD_ORIGIN, RP as CLOUD_RP, testCloud, type TestCloud } from "./support/cloud.js";

const RP = "kit11.example.workers.dev";
const ORIGIN = `https://${RP}`;
const C = { origin: ORIGIN, rpId: RP };
const t0 = new Date("2026-12-10T09:00:00Z");
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `nat-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
const refundTerms = (id: string, total: string): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2026-12-10T09:10:00Z", total });
function propose(db: DB, id: string, total = "0.60"): string {
  const terms = refundTerms(id, total);
  createProposal(db, { terms, createdBy: "support" }, t0);
  return termsHash(terms);
}
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
type Co = { db: DB; hw: FakeAuthenticator; counter: number };

async function enrol(db: DB, label = "max"): Promise<Co> {
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, label === "max" ? C : { ...C, addPerson: label }, t0);
  await processRegistration(db, item("registration", { code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  return { db, hw, counter: 0 };
}
/** A new company (the requirement on from its first leg) with the CFO's ES256 hardware passkey. */
const company = async () => enrol(openDb(":memory:"));

/** Binds `leg` to `c`'s passkey; `signedFor`: the passkey whose id the binding hash names (another's, to forge). */
async function bind(c: Co, leg: NativeMlDsaLeg, o: { signedFor?: Co; vouch?: NativeMlDsaLeg } = {}) {
  const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
  const credential = await leg.register({ challenge: w.challenge, ...C });
  const named = (o.signedFor ?? c).hw.credentialId;
  const ch = challengeFor(pqBindHash(named, leg.id, leg.spkiSha256));
  return finishPqLeg(c.db, {
    partner: c.hw.credentialId, credential,
    partner_binding: (o.signedFor ?? c).hw.sign({ challenge: ch, ...C, counter: ++(o.signedFor ?? c).counter }),
    pq_binding: await leg.sign({ challenge: ch, ...C }),
    ...(o.vouch ? { vouch: await o.vouch.sign({ challenge: ch, ...C }) } : {}),
  }, t0);
}

async function approve(c: Co, id: string, hash: string, s: { hw?: AuthenticationResponseJSON; pq?: AuthenticationResponseJSON }) {
  const keyId = s.hw?.id ?? s.pq?.id ?? null;
  const leg = await checkPqLeg(c.db, { keyId, termsSha256: hash, pq: s.pq });
  if (!leg.ok) return { status: "refused", message: leg.reason };
  const out = await processAssertion(c.db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: s.hw ?? s.pq }, id), t0);
  if (out.status === "approved" && leg.leg) recordPqAssertion(c.db, { proposalId: id, termsSha256: hash, leg: leg.leg, pq: s.pq, counter: leg.counter }, t0);
  return out;
}

describe("the binding window advertises ML-DSA-65 (-49) for a native authenticator", () => {
  it("startPqLeg names -49 first, then -50, and nothing classical", async () => {
    const c = await company();
    expect(PQ_LEG_ALGORITHMS).toEqual([-49, -50]);
    expect(startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0).pub_key_cred_params).toEqual([{ type: "public-key", alg: -49 }, { type: "public-key", alg: -50 }]);
  });

  it("the test key is the repository's ACVP vector", () => {
    const v = mlDsa65KeyGenVectors()[1]!;
    expect(Buffer.from(new NativeMlDsaLeg(1).publicKey).toString("hex").toUpperCase()).toBe(v.pk.toUpperCase());
  });
});

describe("a native ML-DSA-65 passkey as the leg: accepted, bound, both signatures or nothing", () => {
  it("binds (no purser-uv; its UV flag is its user verification), labelled by its algorithm, and the requirement is in force", async () => {
    const c = await company();
    const leg = new NativeMlDsaLeg();
    expect(await bind(c, leg)).toMatchObject({ ok: true, credential_id: leg.id, partner_credential_id: c.hw.credentialId, label: "post-quantum passkey (ML-DSA-65)" });
    expect(activeLegs(c.db)).toEqual([expect.objectContaining({ credential_id: leg.id, alg: "ML-DSA-65", aaguid: NATIVE_AAGUID })]);
    expect(pqRequired(c.db)).toBe(true);
  });

  it("ES256 alone is refused at the approval and at the guard; the leg over other terms is refused; both pay once", async () => {
    const c = await company();
    const leg = new NativeMlDsaLeg();
    await bind(c, leg);
    const hash = propose(c.db, "P-0001");
    const ch = { challenge: challengeFor(hash), ...C };
    const hw = c.hw.sign({ ...ch, counter: ++c.counter });
    expect(await approve(c, "P-0001", hash, { hw })).toMatchObject({ status: "refused", message: expect.stringMatching(/the post-quantum one is missing/) });
    const cent = await leg.sign({ challenge: challengeFor(termsHash(refundTerms("P-0001", "0.61"))), ...C });
    expect(await approve(c, "P-0001", hash, { hw, pq: cent })).toMatchObject({ status: "refused", message: expect.stringMatching(/does not verify over these terms/) });
    expect(await approve(c, "P-0001", hash, { pq: await leg.sign(ch) })).toMatchObject({ status: "refused", message: expect.stringMatching(/alone approves nothing/) });
    // The passkey's approval stored without the engine's check: the guard refuses it before any transfer.
    expect(await processAssertion(c.db, item("assertion", { proposal_id: "P-0001", terms_sha256: hash, credential: hw }, "P-0001"), t0)).toMatchObject({ status: "approved" });
    expect(() => beginExecution(c.db, "P-0001", undefined, t0)).toThrow(/no post-quantum signature of the key bound to passkey/);
    // Both over the exact terms: runs, once.
    const p2 = propose(c.db, "P-0002");
    const ch2 = { challenge: challengeFor(p2), ...C };
    expect(await approve(c, "P-0002", p2, { hw: c.hw.sign({ ...ch2, counter: ++c.counter }), pq: await leg.sign(ch2) })).toMatchObject({ status: "approved" });
    expect(pqLegRefusal(c.db, "P-0002", p2, true)).toBeNull();
    expect(beginExecution(c.db, "P-0002", undefined, t0)).toEqual(refundTerms("P-0002", "0.60"));
    expect(() => beginExecution(c.db, "P-0002", undefined, t0)).toThrow();
    expect(status(c.db, "P-0002")).toBe("EXECUTING");
  });

  it("a native leg bound to another passkey is refused: at the binding (the hash names the other passkey) and at the approval", async () => {
    const c = await company();
    const ann = await enrol(c.db, "ann");
    // The binding signed for Max's passkey, offered for Ann's: refused.
    const stolen = new NativeMlDsaLeg(0);
    expect(await bind(ann, stolen, { signedFor: c })).toMatchObject({ ok: false });
    // Max's own native leg binds; Ann (no leg of her own) cannot approve with her passkey and Max's leg.
    const maxLeg = new NativeMlDsaLeg(1);
    expect(await bind(c, maxLeg)).toMatchObject({ ok: true });
    const hash = propose(c.db, "P-0003");
    const ch = { challenge: challengeFor(hash), ...C };
    expect(await approve(ann, "P-0003", hash, { hw: ann.hw.sign({ ...ch, counter: ++ann.counter }), pq: await maxLeg.sign(ch) }))
      .toMatchObject({ status: "refused", message: expect.stringMatching(/this passkey has no post-quantum key bound/) });
    expect(status(c.db, "P-0003")).toBe("PENDING_APPROVAL");
  });

  it("refused, not loosened: no UV flag; a leg that says it can be synced (BE); a Purser AAGUID without purser-uv", async () => {
    const c = await company();
    expect(await bind(c, new NativeMlDsaLeg(0, { uv: false }))).toMatchObject({ ok: false, reason: expect.stringMatching(/did not verify/) });
    expect(await bind(c, new NativeMlDsaLeg(0, { synced: true }))).toMatchObject({ ok: false, reason: "the post-quantum leg must stay on this device (it says it can be synced)" });
    expect(await bind(c, new NativeMlDsaLeg(0, { aaguid: PQ_AUTHENTICATOR_AAGUID }))).toMatchObject({ ok: false, reason: expect.stringMatching(/does not say how it verified you/) });
    expect(pqRequired(c.db)).toBe(false);
  });
});

describe("through Purser Cloud's route: the window's answer advertises -49", () => {
  let c: TestCloud;
  beforeAll(() => { c = testCloud({ engine: true }); });
  afterAll(() => c.close());

  it("POST /v1/engine/passkey/pq/start answers pub_key_cred_params with ML-DSA-65 first", async () => {
    const A = await c.tenant("northwind");
    const hw = new FakeAuthenticator();
    const cc = { origin: CLOUD_ORIGIN, rpId: CLOUD_RP };
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: st.json.code, credential: hw.register({ challenge: st.json.challenge as string, ...cc }) } })).status).toBe(200);
    const ps = await c.req("POST", "/v1/engine/passkey/pq/start", { key: A.session });
    expect(ps.status, JSON.stringify(ps.json)).toBe(200);
    expect(ps.json.pub_key_cred_params).toEqual([{ type: "public-key", alg: -49 }, { type: "public-key", alg: -50 }]);
  });
});
