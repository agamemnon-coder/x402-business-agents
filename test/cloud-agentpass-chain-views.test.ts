// The delegation follow-ups (20 Dec 2026): a sub-agent's spend shows its chain (root to leaf) on its receipt and KYA
// card, a sub-passport as its own VC 2.0 credential (the same signed status entry rules, expect required), the A2A
// skills for the delegation routes, and the console's chains on the passports page. Success and refusal: a receipt or
// card whose chain is changed no longer verifies; another company never sees a sub-agent's receipt, card or credential;
// a sub-passport credential carrying its root's (or no) status entry is refused; a revoked link shows revoked on the
// card, the list and the verifier; the A2A skills answer as their routes and approve nothing; the console page writes
// every value as text and shows the revoke button to an owner or the CFO only.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import {
  ChainView, KyaBody, ReceiptBody, passportChallenge, revokedInList, signAction, signDelegation, signSpend, signStatusEntry, subPassportFromVc, subPassportSha256, subPassportVc,
  verifyKya, verifyReceipt, verifySubPassportVc, type PassportBody, type SpendRequest, type SubPassport, type SubPassportBody,
} from "../src/agentpass/passport.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { addPerson, cloudAssertion, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const agent = compositeSigner(new Uint8Array(32).fill(7));
const subAgent = compositeSigner(new Uint8Array(32).fill(11));
const subSub = compositeSigner(new Uint8Array(32).fill(12));
const pub = (s: typeof agent) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
let c: TestCloud, t: TestTenant, cfo: TestPerson;
type Root = { body: PassportBody; sha256: string };

beforeEach(async () => {
  useCloudPqSecret("agent-chain-views-test-secret-not-a-real-one-0123456789abcdef");
  c = testCloud();
  t = await c.tenant("northwind");
  cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
});
afterEach(() => { vi.restoreAllMocks(); useCloudPqSecret(null); c.close(); });

async function issued(o: Record<string, unknown> = {}): Promise<Root> {
  const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: { agent_id: "procurement", agent_name: "Procurement agent", agent_key: pub(agent), currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, credential_id: cfo.passkey.credential_id, scopes: ["read:invoices", "propose:payment"], ...o } });
  expect(d.status, JSON.stringify(d.json)).toBe(200);
  const body = d.json.body as PassportBody, sha = d.json.sha256 as string;
  const r = await c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body, assertion: cloudAssertion(cfo.passkey, passportChallenge(sha)) } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { body, sha256: sha };
}
/** The CFO's passport → a buyer sub-agent (depth 1) → a clerk sub-sub-agent (depth 2), each narrower. */
function chainOf(p: Root): { l1: SubPassport; l2: SubPassport; sha1: string; sha2: string } {
  const l1 = signDelegation({
    schema: "purser.agent-delegation/v1", delegation_id: "sp_buyer000001", root_sha256: p.sha256, parent_sha256: p.sha256, depth: 1,
    issuer: { agent_id: p.body.agent.id, key_id: agent.key_id }, agent: { id: "buyer", name: "Buyer sub-agent", key: pub(subAgent) },
    mandate: { currency: "EUR", per_payment_cents: 20_000, per_day_cents: 40_000, per_month_cents: 100_000, valid_from: p.body.mandate.valid_from, valid_until: p.body.mandate.valid_until },
    scopes: ["read:invoices"], issued_at: p.body.issued_at,
  } satisfies SubPassportBody, agent);
  const sha1 = subPassportSha256(l1.body);
  const l2 = signDelegation({
    schema: "purser.agent-delegation/v1", delegation_id: "sp_clerk000001", root_sha256: p.sha256, parent_sha256: sha1, depth: 2,
    issuer: { agent_id: "buyer", key_id: subAgent.key_id }, agent: { id: "clerk", name: "Clerk sub-agent", key: pub(subSub) },
    mandate: { currency: "EUR", per_payment_cents: 5_000, per_day_cents: 10_000, per_month_cents: 30_000, valid_from: p.body.mandate.valid_from, valid_until: new Date(Date.parse(p.body.mandate.valid_from) + 2 * 3_600_000).toISOString() },
    scopes: ["read:invoices"], issued_at: p.body.issued_at,
  } satisfies SubPassportBody, subAgent);
  return { l1, l2, sha1, sha2: subPassportSha256(l2.body) };
}
const register = (p: { sha256: string }, chain: unknown[]) => c.req("POST", "/v1/agents/delegations", { body: { company: "northwind", passport_sha256: p.sha256, chain } });
const spendBy = (who: typeof agent, passSha: string, over: Partial<SpendRequest> = {}) => signSpend({ schema: "purser.agent-spend/v1", passport_sha256: passSha, nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier_7", amount_cents: 2_500, currency: "EUR", at: c.clock.now.toISOString(), ...over }, who);
const check = (p: { sha256: string }, s: ReturnType<typeof spendBy>, chain?: unknown[]) => c.req("POST", "/v1/agents/spend-check", { body: { company: "northwind", passport_sha256: p.sha256, request: s.request, signature: s.signature, charge: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency }, ...(chain ? { chain } : {}) } });
const keys = async (company = "northwind") => ((await c.req("GET", `/v1/agents/trust?company=${company}`)).json as { company: { agent_keys: { ed25519: string; ml_dsa_65: string }[] } }).company.agent_keys;
const trustOf = async () => {
  const tr = (await c.req("GET", "/v1/agents/trust?company=northwind")).json as { company: { agent_keys: { ed25519: string; ml_dsa_65: string }[] }; cfo_passkeys: { credential_id: string; public_key: string; rp_id: string; origin: string }[] };
  return { companyKeys: tr.company.agent_keys, cfoKeys: tr.cfo_passkeys };
};
const passportRow = async (sha: string) => {
  const row = await c.env.sql.first<{ body_json: string; company_sig_json: string; cfo_sig_json: string }>("SELECT body_json, company_sig_json, cfo_sig_json FROM agent_passports WHERE sha256 = ?", [sha]);
  return { body: JSON.parse(row!.body_json), company_signature: JSON.parse(row!.company_sig_json), cfo_signature: JSON.parse(row!.cfo_sig_json) };
};
const send = (data: unknown) => c.req("POST", "/v1/agents/a2a", { body: { jsonrpc: "2.0", id: 5, method: "message/send", params: { message: { role: "user", messageId: "m1", parts: [{ kind: "data", data }] } } } });
const dataOf = (r: { json: Record<string, unknown> }) => (r.json as { result?: { parts: { data: Record<string, unknown> }[] } }).result?.parts[0]?.data;

describe("a sub-agent's receipt and KYA card show the chain, root to leaf", () => {
  it("the receipt names the sub-agent as payer and carries the chain inside what the company signs", async () => {
    const p = await issued();
    const { l1, l2, sha1, sha2 } = chainOf(p);
    expect((await register(p, [l1, l2])).status).toBe(200);
    const s = spendBy(subSub, sha2);
    const ok = await check(p, s, [l1, l2]);
    expect(ok.json).toMatchObject({ ok: true, decision: "within", passport_sha256: sha2, chain: [p.sha256, sha1, sha2] });
    const reqSha = (ok.json.charge as { request_sha256: string }).request_sha256;
    const r = await c.req("GET", `/v1/agents/receipts?company=northwind&passport_sha256=${sha2}&request_sha256=${reqSha}`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json).toMatchObject({ body: { payer_passport_sha256: sha2, payer_agent: "clerk", amount_cents: 2_500, approved_by: "passport",
      chain: [{ depth: 0, sha256: p.sha256, agent_id: "procurement" }, { depth: 1, sha256: sha1, agent_id: "buyer" }, { depth: 2, sha256: sha2, agent_id: "clerk" }] } });
    const trusted = await keys();
    expect(verifyReceipt(r.json, trusted)).toMatchObject({ ok: true });
    // The chain is signed: dropping a link, or naming another agent in it, is refused.
    const dropped = structuredClone(r.json) as { body: { chain: unknown[] } }; dropped.body.chain.splice(1, 1);
    expect(verifyReceipt(dropped, trusted)).toMatchObject({ ok: false });
    const renamed = structuredClone(r.json) as { body: { chain: { agent_id: string }[] } }; renamed.body.chain[1]!.agent_id = "someone";
    expect(verifyReceipt(renamed, trusted)).toMatchObject({ ok: false });
    // The root passport's own spends keep their receipt without a chain.
    const own = await check(p, spendBy(agent, p.sha256));
    const ownReq = (own.json.charge as { request_sha256: string }).request_sha256;
    const ownR = await c.req("GET", `/v1/agents/receipts?company=northwind&passport_sha256=${p.sha256}&request_sha256=${ownReq}`);
    expect(ownR.json).toMatchObject({ body: { payer_agent: "procurement" } });
    expect((ownR.json.body as Record<string, unknown>).chain).toBeUndefined();
  });

  it("refuses: another company's receipt, a spend never reserved, a sub-passport with no spend", async () => {
    const p = await issued();
    const { l1, sha1 } = chainOf(p);
    await register(p, [l1]);
    const s = spendBy(subAgent, sha1);
    const reqSha = ((await check(p, s, [l1])).json.charge as { request_sha256: string }).request_sha256;
    await c.tenant("otherco");
    expect((await c.req("GET", `/v1/agents/receipts?company=otherco&passport_sha256=${sha1}&request_sha256=${reqSha}`)).status).toBe(404);
    expect((await c.req("GET", `/v1/agents/receipts?company=northwind&passport_sha256=${sha1}&request_sha256=${"0".repeat(64)}`)).status).toBe(404);
    expect((await c.req("GET", `/v1/agents/receipts?company=northwind&passport_sha256=${"a".repeat(64)}&request_sha256=${reqSha}`)).status).toBe(404);
  });

  it("the KYA card of a sub-passport: its limits, the chain, its record; revoked once a link above it is", async () => {
    const p = await issued();
    const { l1, l2, sha1, sha2 } = chainOf(p);
    await register(p, [l1, l2]);
    expect((await check(p, spendBy(subSub, sha2), [l1, l2])).json).toMatchObject({ ok: true });
    const k = await c.req("GET", `/v1/kya/northwind/${sha2}`);
    expect(k.status, JSON.stringify(k.json)).toBe(200);
    expect(k.json).toMatchObject({ body: { agent: { id: "clerk", name: "Clerk sub-agent", key_id: subSub.key_id }, owner: { company: p.body.company.name },
      passport: { sha256: sha2, status: "active", currency: "EUR", per_payment_cents: 5_000 }, record: { payments: 1, within_passport: 1, cfo_approved: 0 },
      chain: [{ depth: 0, sha256: p.sha256 }, { depth: 1, sha256: sha1, agent_id: "buyer" }, { depth: 2, sha256: sha2, agent_id: "clerk" }] } });
    const trusted = await keys();
    expect(verifyKya(k.json, trusted)).toMatchObject({ ok: true });
    const cut = structuredClone(k.json) as { body: { chain: unknown[] } }; cut.body.chain.pop();
    expect(verifyKya(cut, trusted)).toMatchObject({ ok: false });
    // Revoking the buyer's sub-passport revokes the clerk's below it: the card, the list and the spend all say so.
    expect((await c.req("POST", `/v1/agents/delegations/${sha1}/revoke`, { key: t.session })).status).toBe(200);
    expect((await c.req("GET", `/v1/kya/northwind/${sha2}`)).json).toMatchObject({ body: { passport: { status: "revoked" } } });
    expect((await c.req("GET", "/v1/agents/delegations", { key: t.key })).json.delegations).toMatchObject([{ status: "revoked" }, { status: "revoked" }]);
    expect((await check(p, spendBy(subSub, sha2), [l1, l2])).json).toMatchObject({ ok: false, code: "revoked" });
    // The root passport's card is unchanged and carries no chain.
    const root = await c.req("GET", `/v1/kya/northwind/${p.sha256}`);
    expect(root.json).toMatchObject({ body: { passport: { status: "active" } } });
    expect((root.json.body as Record<string, unknown>).chain).toBeUndefined();
  });

  it("another company never sees a sub-agent's card; an unregistered sub-passport has none", async () => {
    const p = await issued();
    const { l1, sha1, l2, sha2 } = chainOf(p);
    await register(p, [l1]);
    await c.tenant("otherco");
    expect((await c.req("GET", `/v1/kya/otherco/${sha1}`)).status).toBe(404);
    expect((await c.req("GET", `/v1/kya/northwind/${sha2}`)).status).toBe(404);
    void l2;
  });

  it("expired: a link whose window has ended shows expired in the list and on its card", async () => {
    const p = await issued();
    const { l1, l2, sha2 } = chainOf(p);
    await register(p, [l1, l2]);
    c.clock.now = new Date(Date.parse(l2.body.mandate.valid_until) + 1_000);
    const list = (await c.req("GET", "/v1/agents/delegations", { key: t.key })).json.delegations as { sha256: string; status: string }[];
    expect(list.find((d) => d.sha256 === sha2)).toMatchObject({ status: "expired" });
    expect(list.find((d) => d.sha256 !== sha2)).toMatchObject({ status: "live" });
    expect((await c.req("GET", `/v1/kya/northwind/${sha2}`)).json).toMatchObject({ body: { passport: { status: "expired" } } });
  });

  it("the schemas refuse a chain that does not end at its payer or card, or runs out of order", () => {
    const a = "a".repeat(64), b = "b".repeat(64);
    const chain = [{ depth: 0, sha256: a, agent_id: "root" }, { depth: 1, sha256: b, agent_id: "leaf" }];
    expect(ChainView.safeParse(chain).success).toBe(true);
    expect(ChainView.safeParse([chain[1], chain[0]]).success).toBe(false);
    expect(ChainView.safeParse([chain[0]]).success).toBe(false);
    expect(ChainView.safeParse([chain[0], { ...chain[1], sha256: a }]).success).toBe(false);
    const receipt = { schema: "purser.agent-receipt/v1", payer_passport_sha256: b, payer_agent: "leaf", payee: "x", amount_cents: 1, currency: "EUR", terms_sha256: a, payout_id: "spend:x", approved_by: "passport", at: "2026-12-20T12:00:00.000Z" };
    expect(ReceiptBody.safeParse({ ...receipt, chain }).success).toBe(true);
    expect(ReceiptBody.safeParse({ ...receipt, payer_agent: "other", chain }).success).toBe(false);
    expect(ReceiptBody.safeParse({ ...receipt, payer_passport_sha256: a, chain }).success).toBe(false);
    const card = { schema: "purser.agent-kya/v1", agent: { id: "leaf", name: "Leaf", key_id: "0".repeat(16) }, owner: { company: "C", company_key_id: "1".repeat(16) },
      passport: { sha256: b, status: "active", currency: "EUR", per_payment_cents: 1, valid_until: "2027-01-01T00:00:00.000Z" }, record: { since: "2026-12-01T00:00:00.000Z", payments: 0, within_passport: 0, cfo_approved: 0, refused: 0, disputes: 0 },
      approvals: "above the passport, the CFO signs the exact terms with a passkey", at: "2026-12-20T12:00:00.000Z" };
    expect(KyaBody.safeParse({ ...card, chain }).success).toBe(true);
    expect(KyaBody.safeParse({ ...card, chain: [chain[0], { ...chain[1], agent_id: "other" }] }).success).toBe(false);
  });
});

describe("a sub-passport as a VC 2.0 credential", () => {
  it("is given for a registered sub-passport, verifies with its CFO's passport, and its status list says revoked once a link above is", async () => {
    const p = await issued();
    const { l1, l2, sha1, sha2 } = chainOf(p);
    await register(p, [l1, l2]);
    const vc = await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${sha2}`);
    expect(vc.status, JSON.stringify(vc.json)).toBe(200);
    // Issued by the company that registered it (its DID, 20 Dec 2026); the parent agent's signature is Purser's proof, the
    // company's eddsa-jcs-2022 proof follows it.
    const did = `did:web:${new URL(c.env.origin).host.replace(/:/g, "%3A")}:companies:northwind`;
    expect(vc.json).toMatchObject({ type: ["VerifiableCredential", "PurserAgentSubPassport"], id: `urn:purser:agent-sub-passport:${sha2}`, issuer: { id: did, name: "northwind test company" },
      credentialSubject: { agentId: "clerk", depth: 2, root_passport_sha256: p.sha256, delegatedBy: { id: `urn:purser:agent-key:${subAgent.key_id}`, agentId: "buyer" } }, credentialStatus: { type: "BitstringStatusListEntry", statusPurpose: "revocation" },
      evidence: [{ type: ["PurserDelegationChain"], root_passport_sha256: p.sha256, above: [l1] }],
      proof: [{ cryptosuite: "purser-ed25519-mldsa65-2026", verificationMethod: `urn:purser:agent-key:${subAgent.key_id}#${subAgent.key_id}` }, { cryptosuite: "eddsa-jcs-2022", verificationMethod: expect.stringMatching(new RegExp(`^${did}#[0-9a-f]{16}-ed25519$`)) }] });
    const trust = await trustOf(), passport = await passportRow(p.sha256);
    const v = verifySubPassportVc(vc.json, passport, { now: c.clock.now, trust });
    expect(v, JSON.stringify(v)).toMatchObject({ ok: true, sha256: sha2, root_sha256: p.sha256, status: { kind: "delegation", sha256: sha2 }, proofs: { "purser-ed25519-mldsa65-2026": "passed", "eddsa-jcs-2022": "passed" } });
    const entry = (v as { status: unknown }).status;
    const list1 = (await c.req("GET", "/v1/agents/status-list?company=northwind")).json;
    expect(await revokedInList(list1, trust.companyKeys, entry, c.clock.now, { sha256: sha2, kind: "delegation" })).toEqual({ ok: true, revoked: false });
    // The same credential again keeps its index; the registration's entry and the credential's are the same.
    expect((await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${sha2}`)).json).toMatchObject({ credentialStatus: { statusListIndex: (vc.json.credentialStatus as { statusListIndex: string }).statusListIndex } });
    await c.req("POST", `/v1/agents/delegations/${sha1}/revoke`, { key: t.session });
    const list2 = (await c.req("GET", "/v1/agents/status-list?company=northwind")).json;
    expect(await revokedInList(list2, trust.companyKeys, entry, c.clock.now, { sha256: sha2, kind: "delegation" })).toEqual({ ok: true, revoked: true });
    // With Purser's records as the status callback, the chain itself is refused too.
    expect(verifySubPassportVc(vc.json, passport, { now: c.clock.now, trust, delegationStatus: (s) => (s === sha1 ? "revoked" : "live") })).toMatchObject({ ok: false, code: "revoked" });
  });

  it("refuses: the root's status entry on a sub-passport, no status entry, a moved index, a changed cent, another root, a forged parent", async () => {
    const p = await issued();
    const { l1, l2, sha2 } = chainOf(p);
    await register(p, [l1, l2]);
    const vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${sha2}`)).json as Record<string, unknown> & { credentialStatus: Record<string, string> };
    const rootVc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`)).json as { credentialStatus: Record<string, string> };
    const trust = await trustOf(), passport = await passportRow(p.sha256), o = { now: c.clock.now, trust };
    // The root passport's own (live) signed entry, presented on the sub-passport: the company signed it for another
    // credential, so it does not verify as this one's.
    const borrowed = structuredClone(vc); borrowed.credentialStatus = structuredClone(rootVc.credentialStatus);
    expect(verifySubPassportVc(borrowed, passport, o)).toMatchObject({ ok: false, code: "status_unsigned" });
    const { credentialStatus: _d, ...bare } = vc; void _d;
    expect(verifySubPassportVc(bare, passport, o)).toMatchObject({ ok: false, code: "no_status" });
    const moved = structuredClone(vc), to = (Number(vc.credentialStatus.statusListIndex) + 1) % 131_072;
    Object.assign(moved.credentialStatus, { statusListIndex: String(to), id: `${vc.credentialStatus.statusListCredential}#${to}` });
    expect(verifySubPassportVc(moved, passport, o)).toMatchObject({ ok: false, code: "status_unsigned" });
    const cent = structuredClone(vc) as unknown as { credentialSubject: { subPassport: { mandate: { per_payment_cents: number } } } };
    cent.credentialSubject.subPassport.mandate.per_payment_cents += 1;
    expect(verifySubPassportVc(cent, passport, o)).toMatchObject({ ok: false, code: "vc_mismatch" });
    const longer = { ...vc, validUntil: "2099-01-01T00:00:00.000Z" };
    expect(subPassportFromVc(longer)).toMatchObject({ ok: false, code: "vc_mismatch" });
    const noAbove = structuredClone(vc) as unknown as { evidence: { above: unknown[] }[] }; noAbove.evidence[0]!.above = [];
    expect(subPassportFromVc(noAbove)).toMatchObject({ ok: false, code: "vc_mismatch" });
    // Another passport of the same company as the root: the sub-passport is not cut from it.
    const p2 = await issued({ agent_id: "procurement2" });
    expect(verifySubPassportVc(vc, await passportRow(p2.sha256), o)).toMatchObject({ ok: false, code: "other_root" });
    // A rogue key signs a sub-passport that names the buyer as its issuer, with a status entry the company signed for it:
    // the parent's signature does not verify.
    const rogue = compositeSigner(new Uint8Array(32).fill(13));
    const forged = { body: l2.body, parent_signature: rogue.sign("agentDelegation", new TextEncoder().encode("x")) } as SubPassport;
    const status = (vc as unknown as { credentialStatus: { statusListCredential: string; statusListIndex: string; purserEntrySignature: string } }).credentialStatus;
    const issuer = vc.issuer as { id: string; name: string };
    const fvc = subPassportVc(forged, { above: [l1], issuer, status: { sha256: sha2, kind: "delegation", list: status.statusListCredential, index: Number(status.statusListIndex), signature: status.purserEntrySignature } });
    expect(verifySubPassportVc(fvc, passport, o)).toMatchObject({ ok: false, code: expect.stringMatching(/^delegation_bad_/) });
    // The view refuses to build with another credential's entry, or the wrong links above.
    const other = signStatusEntry(rogue, { sha256: p.sha256, kind: "passport", list: status.statusListCredential, index: 3 });
    expect(() => subPassportVc(l2, { above: [l1], issuer, status: other })).toThrow();
    expect(() => subPassportVc(l2, { above: [], issuer, status: { ...other, sha256: sha2, kind: "delegation" } })).toThrow();
  });

  it("another company never gets a sub-passport's credential; the verifier page reads one alone and says revoked once a link is", async () => {
    const p = await issued();
    const { l1, l2, sha1, sha2 } = chainOf(p);
    await register(p, [l1, l2]);
    await c.tenant("otherco");
    expect((await c.req("GET", `/v1/agents/vc?company=otherco&passport_sha256=${sha2}`)).status).toBe(404);
    const vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${sha2}`)).json as Record<string, unknown> & { credentialStatus: Record<string, string> };
    const ok = await c.req("POST", "/v1/agents/verify", { body: { document: vc } });
    expect(ok.json).toMatchObject({ status: "active", passport: { sha256: sha2 }, issued_under: { cfo_passport_sha256: p.sha256 }, chain: [{ depth: 0 }, { depth: 1, agent: "Buyer sub-agent", status: "active" }, { depth: 2, agent: "Clerk sub-agent", status: "active" }] });
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: vc, chain: [l1] } })).json).toMatchObject({ status: "invalid" });
    expect((await c.req("POST", "/v1/agents/verify", { body: { company: "otherco", document: vc } })).json).toMatchObject({ status: "invalid" });
    const rootVc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`)).json as { credentialStatus: Record<string, string> };
    const borrowed = structuredClone(vc); borrowed.credentialStatus = structuredClone(rootVc.credentialStatus);
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: borrowed } })).json).toMatchObject({ status: "invalid", reason: expect.stringMatching(/status entry/) });
    const elsewhere = JSON.parse(JSON.stringify(vc).split(c.env.origin).join("https://evil.example"));
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: elsewhere } })).json).toMatchObject({ status: "invalid" });
    await c.req("POST", `/v1/agents/delegations/${sha1}/revoke`, { key: t.session });
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: vc } })).json).toMatchObject({ status: "revoked" });
  });
});

describe("the verifier given a sub-passport's credential (money-path review, 20 Dec)", () => {
  it("shows the sub-agent's own agent and limits, never the root passport's wider ones, and names the passport it was issued under", async () => {
    const p = await issued();
    const { l1, l2, sha2 } = chainOf(p);
    await register(p, [l1, l2]);
    const vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${sha2}`)).json;
    const r = await c.req("POST", "/v1/agents/verify", { body: { document: vc } });
    expect(r.json).toMatchObject({ status: "active", kind: "sub_passport", issued_under: { cfo_passport_sha256: p.sha256, label: `issued under CFO passport ${p.sha256}` },
      passport: { sha256: sha2, agent: { id: "clerk", name: "Clerk sub-agent", key_id: subSub.key_id }, scopes: ["read:invoices"],
        mandate: { per_payment_cents: 5_000, per_day_cents: 10_000, per_month_cents: 30_000, valid_until: l2.body.mandate.valid_until } } });
    const shown = (r.json.passport as { mandate: { per_payment_cents: number } }).mandate;
    expect(shown.per_payment_cents).not.toBe(p.body.mandate.per_payment_cents);
    // A root passport (or its credential) is shown as before: its own limits, no sub-passport label.
    const root = await c.req("POST", "/v1/agents/verify", { body: { document: (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`)).json } });
    expect(root.json).toMatchObject({ status: "active", passport: { sha256: p.sha256, agent: { id: "procurement" }, mandate: { per_payment_cents: 50_000 } } });
    expect(root.json).not.toHaveProperty("issued_under");
    expect(root.json).not.toHaveProperty("kind");
    // The verifier page draws the label (as text, like every value there).
    const { verifierPage } = await import("../cloud/src/agentPassVerify.js");
    expect(await verifierPage().text()).toContain('["Sub-passport",r.issued_under?r.issued_under.label:""]');
  });

  it("a sub-passport's credential whose root passport is revoked is revoked; whose root passport has expired is expired", async () => {
    const p = await issued();
    const { l1, sha1 } = chainOf(p);
    await register(p, [l1]);
    const vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${sha1}`)).json;
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: vc } })).json).toMatchObject({ status: "active" });
    await c.req("POST", `/v1/agents/passports/${p.body.passport_id}/revoke`, { key: t.session });
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: vc } })).json).toMatchObject({ status: "revoked", passport: { sha256: sha1 }, issued_under: { cfo_passport_sha256: p.sha256 } });

    const p2 = await issued({ agent_id: "procurement2" });
    const { l1: m1, sha1: msha } = chainOf(p2);
    await register(p2, [m1]);
    const vc2 = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${msha}`)).json;
    c.clock.now = new Date(Date.parse(p2.body.mandate.valid_until) + 1_000);
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: vc2 } })).json).toMatchObject({ status: "expired", passport: { sha256: msha }, issued_under: { cfo_passport_sha256: p2.sha256 } });
  });
});

describe("A2A skills for the delegation routes", () => {
  it("agent_permission_check, agent_verify, agent_status_list and agent_spend_check with a chain answer as their routes", async () => {
    const p = await issued();
    const { l1, sha1 } = chainOf(p);
    await register(p, [l1]);
    const act = (scope: string) => signAction({ schema: "purser.agent-action/v1", passport_sha256: sha1, scope, nonce: randomBytes(12).toString("base64url"), at: c.clock.now.toISOString() }, subAgent);
    const a = act("read:invoices");
    expect(dataOf(await send({ skill: "agent_permission_check", company: "northwind", passport_sha256: p.sha256, chain: [l1], request: a.request, signature: a.signature, action: { scope: "read:invoices" } })))
      .toMatchObject({ ok: true, decision: "allowed", approves_payment: false, chain: [p.sha256, sha1] });
    const b = act("propose:payment");
    expect(dataOf(await send({ skill: "agent_permission_check", company: "northwind", passport_sha256: p.sha256, chain: [l1], request: b.request, signature: b.signature, action: { scope: "propose:payment" } })))
      .toMatchObject({ ok: false, code: "scope_not_granted" });
    const vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${sha1}`)).json;
    expect(dataOf(await send({ skill: "agent_verify", document: vc }))).toMatchObject({ status: "active", chain: [{ depth: 0 }, { depth: 1, status: "active" }] });
    expect(dataOf(await send({ skill: "agent_verify", company: "northwind", document: { nope: 1 } }))).toMatchObject({ status: "invalid" });
    expect(dataOf(await send({ skill: "agent_status_list", company: "northwind" }))).toMatchObject({ type: ["VerifiableCredential", "BitstringStatusListCredential"], credentialSubject: { statusPurpose: "revocation" } });
    expect(dataOf(await send({ skill: "agent_status_list", company: "nope-co" }))).toMatchObject({ ok: false, code: "not_found" });
    const s = spendBy(subAgent, sha1);
    expect(dataOf(await send({ skill: "agent_spend_check", company: "northwind", passport_sha256: p.sha256, request: s.request, signature: s.signature, charge: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency }, chain: [l1] })))
      .toMatchObject({ ok: true, decision: "within", passport_sha256: sha1 });
    expect((await check(p, s, [l1])).json).toMatchObject({ ok: false, code: "replayed" });
    // A sub-agent's spend over its own limit is needs_cfo over A2A too: nothing here approves a payment.
    const big = spendBy(subAgent, sha1, { amount_cents: 20_001 });
    expect(dataOf(await send({ skill: "agent_spend_check", company: "northwind", passport_sha256: p.sha256, request: big.request, signature: big.signature, charge: { payee: big.request.payee, amount_cents: big.request.amount_cents, currency: big.request.currency }, chain: [l1] })))
      .toMatchObject({ ok: false, code: "needs_cfo" });
  });

  it("refuses an unknown skill, extra arguments, and names the skills it answers", async () => {
    const bad = await send({ skill: "approve_payment", company: "northwind" });
    expect(bad.json).toMatchObject({ error: { code: -32602, message: expect.stringContaining("agent_permission_check") } });
    expect((bad.json as unknown as { error: { message: string } }).error.message).toMatch(/agent_verify.*agent_status_list/);
    expect((await send({ skill: "agent_status_list", company: "northwind", extra: 1 })).json).toMatchObject({ error: { code: -32602 } });
    expect((await send({ skill: "agent_permission_check", company: "northwind", passport_sha256: "a".repeat(64), request: {}, signature: {}, action: { scope: "read:invoices", pay: true } })).json).toMatchObject({ error: { code: -32602 } });
  });
});

describe("the console's delegation chains (cloud/src/consoleDelegations.ts)", () => {
  /** A minimal DOM of the console's own helpers: enough to run the page's code and read what it shows. */
  type N = { tag: string; className: string; kids: (N | string)[]; attrs: Record<string, string>; style: Record<string, string>; hidden?: boolean; disabled?: boolean; title?: string; onclick?: () => Promise<void> };
  const mk = (tag: string, cls = ""): N => ({ tag, className: cls, kids: [], attrs: {}, style: {} });
  const textOf = (n: N | string): string => (typeof n === "string" ? n : n.kids.map(textOf).join(""));
  const all = (n: N | string, f: (x: N) => boolean): N[] => (typeof n === "string" ? [] : [...(f(n) ? [n] : []), ...n.kids.flatMap((k) => all(k, f))]);
  async function run(delegations: unknown[], can: boolean, ps: unknown[], answers: Record<string, unknown> = {}) {
    const { DELEGATIONS_JS } = await import("../cloud/src/consoleDelegations.js");
    const calls: { path: string; o?: unknown }[] = [];
    const dom = {
      el: (tag: string, cls: string, kids?: unknown) => { const n = mk(tag, cls); for (const k of ([] as unknown[]).concat(kids ?? [])) if (k !== null && k !== undefined && k !== false) n.kids.push(k as N | string); return Object.assign(n, { setAttribute: (a: string, v: string) => { n.attrs[a] = v; }, append: (...k: (N | string)[]) => { n.kids.push(...k); }, replaceChildren: (...k: (N | string)[]) => { n.kids = k; } }); },
      api: async (path: string, o?: unknown) => { calls.push({ path, o }); if (path === "/v1/agents/delegations") return { delegations }; return answers[path] ?? {}; },
    };
    const f = new Function("el", "api", "ic", "btn", "note", "stateBox", "Expired", "agpMoney", "NL", "confirm", `${DELEGATIONS_JS}; return agpChains;`);
    const btnF = (label: string, cls: string) => { const b = dom.el("button", `btn ${cls}`, [label]); return b; };
    const chains = f(dom.el, dom.api, (name: string) => dom.el("i", `ic ${name}`), btnF, (text: string, tone: string) => dom.el("p", `note-${tone}`, text),
      (_k: string, _i: string, title: string, sub: string) => dom.el("div", "empty", [title, sub]), class Expired extends Error {}, (cents: number, cur: string) => `${cur} ${(cents / 100).toFixed(2)}`, false, () => true) as (box: N, ps: unknown[], can: boolean) => Promise<void>;
    const box = dom.el("section", "vx-card");
    await chains(box, ps, can);
    return { box, calls };
  }
  const root = "a".repeat(64), s1 = "b".repeat(64), s2 = "c".repeat(64);
  const mandate = (p: number) => ({ currency: "EUR", per_payment_cents: p, per_day_cents: p * 2, per_month_cents: p * 5, valid_from: "2026-12-01T00:00:00.000Z", valid_until: "2099-01-01T00:00:00.000Z" }); // the page compares it with the reader's clock
  const ds = [
    { sha256: s2, root_sha256: root, parent_sha256: s1, depth: 2, agent_id: "clerk", agent_name: "<img src=x onerror=alert(1)>", mandate: mandate(5_000), scopes: ["read:invoices"], registered_at: "2026-12-20T10:00:00.000Z", revoked_at: null, status: "live" },
    { sha256: s1, root_sha256: root, parent_sha256: root, depth: 1, agent_id: "buyer", agent_name: "Buyer sub-agent", mandate: mandate(20_000), scopes: [], registered_at: "2026-12-20T09:00:00.000Z", revoked_at: null, status: "live" },
  ];
  const ps = [{ passport_id: "ap_x", sha256: root, agent_id: "procurement", mandate: mandate(50_000), revoked_at: null }];

  it("is part of the passports page's script, and writes every value as text", async () => {
    const { PASSPORTS_JS } = await import("../cloud/src/consolePassports.js");
    const { DELEGATIONS_JS } = await import("../cloud/src/consoleDelegations.js");
    expect(PASSPORTS_JS.startsWith(DELEGATIONS_JS)).toBe(true);
    expect(PASSPORTS_JS).toContain("await agpChains(chainsBox,ps,cfo||owner)");
    expect(DELEGATIONS_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setAttribute\('style'|\.on[a-z]+=['"]/);
  });

  it("shows each passport's sub-passports as a tree with the limits of each link; a name is shown as text, never markup", async () => {
    const { box } = await run(ds, true, ps);
    const tree = all(box, (n) => n.attrs.role === "tree");
    expect(tree).toHaveLength(1);
    const items = all(box, (n) => n.attrs.role === "treeitem");
    expect(items.map((n) => n.attrs["aria-level"])).toEqual(["1", "2"]);
    // The clerk (depth 2) sits inside the buyer's item: a tree, not a list.
    expect(all(items[0]!, (n) => n.attrs.role === "treeitem")).toHaveLength(2);
    const text = textOf(box);
    expect(text).toContain("per payment EUR 200.00");
    expect(text).toContain("per payment EUR 50.00");
    expect(text).toContain("<img src=x onerror=alert(1)>"); // a text node: the fake DOM keeps strings as strings
    expect(all(box, (n) => n.tag === "img")).toHaveLength(0);
    expect(all(box, (n) => n.className.includes("pill ok")).length).toBeGreaterThanOrEqual(3);
  });

  it("an owner or the CFO revokes a live sub-passport through its route; others see no button; revoked and expired show as such", async () => {
    const { box, calls } = await run(ds, true, ps);
    const buttons = all(box, (n) => n.tag === "button" && !n.hidden);
    expect(buttons).toHaveLength(2);
    await buttons[0]!.onclick!();
    expect(calls).toContainEqual({ path: `/v1/agents/delegations/${s1}/revoke`, o: { method: "POST" } });
    const viewer = await run(ds, false, ps);
    expect(all(viewer.box, (n) => n.tag === "button" && !n.hidden)).toHaveLength(0);
    expect(textOf(viewer.box)).toContain("An owner or the CFO revokes a sub-passport.");
    const gone = await run([{ ...ds[1], status: "revoked" }, { ...ds[0], status: "expired" }], true, ps);
    expect(all(gone.box, (n) => n.tag === "button" && !n.hidden)).toHaveLength(0);
    expect(all(gone.box, (n) => n.className === "pill warn").map(textOf)).toEqual(["revoked"]);
    expect(textOf(gone.box)).toContain("expired");
    const none = await run([], true, ps);
    // Nothing to show is not on the page (24 Dec 2026).
    expect(none.box.hidden).toBe(true);
    expect(gone.box.hidden).toBe(false);
  });
});
