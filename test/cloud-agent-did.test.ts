// A company's did:web document in Purser Cloud and the standard proofs on its agents' credentials (20 Dec 2026;
// GET /companies/{company}/did.json, cloud/src/agentPassRoutes.ts; src/agentpass/did.ts, src/crypto/dataIntegrity.ts).
// Success and refusal: the DID document is public, cacheable and lists the company's own agent keys only (no secret);
// another company's document lists its own; an unknown company is 404, a deployment without keys 503, a flood 429.
// The passport and sub-passport credentials and the status list name the company's DID as issuer and carry an
// eddsa-jcs-2022 proof a generic verifier checks with the DID document's key; the verifier page checks both proofs and
// says which passed; a changed field, another company's DID or a proof from another company's credential is refused.
// Nothing here approves a payment.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { ed25519FromMultikey, verifyEddsaJcsProof } from "../src/crypto/dataIntegrity.js";
import { passportChallenge, signDelegation, subPassportSha256, verifySubPassportVc, type PassportBody, type SubPassportBody } from "../src/agentpass/passport.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { DID_MAX_AGE_SEC, RECEIPTS_PER_MINUTE } from "../cloud/src/agentPassRoutes.js";
import { addPerson, cloudAssertion, gavePassport, testCloud, type TestCloud, type TestPerson } from "./support/cloud.js";

const agent = compositeSigner(new Uint8Array(32).fill(7));
const subAgent = compositeSigner(new Uint8Array(32).fill(11));
const pub = (s: typeof agent) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
type Doc = { id: string; verificationMethod: { id: string; type: string; controller: string; publicKeyMultibase?: string; publicKeyJwk?: { kty: string; alg: string; pub: string }; compositeOf?: string[] }[]; assertionMethod: string[] };
type Proof = Record<string, unknown> & { verificationMethod: string; cryptosuite: string };
let c: TestCloud, cfo: TestPerson, tenantId: string;

beforeEach(async () => {
  useCloudPqSecret("agent-did-test-secret-not-a-real-one-0123456789abcdef0123");
  c = testCloud();
  const t = await c.tenant("northwind");
  tenantId = t.id;
  cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
});
afterEach(() => { useCloudPqSecret(null); c.close(); });

const didOf = (slug: string) => `did:web:${new URL(c.env.origin).host.replace(/:/g, "%3A")}:companies:${slug}`;
const trustKeys = async (slug: string) => ((await c.req("GET", `/v1/agents/trust?company=${slug}`)).json as { company: { agent_keys: { key_id: string; ed25519: string; ml_dsa_65: string }[] } }).company.agent_keys;
async function issued(): Promise<{ body: PassportBody; sha256: string }> {
  const d = await c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: { agent_id: "procurement", agent_name: "Procurement agent", agent_key: pub(agent), currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, credential_id: cfo.passkey.credential_id } });
  expect(d.status, JSON.stringify(d.json)).toBe(200);
  const body = d.json.body as PassportBody, sha = d.json.sha256 as string;
  const r = await c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body, assertion: cloudAssertion(cfo.passkey, passportChallenge(sha)) } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { body, sha256: sha };
}
/** What an off-the-shelf verifier does with a credential's eddsa-jcs-2022 proof: resolve the DID, find the method, verify. */
async function genericCheck(vc: Record<string, unknown>): Promise<boolean> {
  const std = (vc.proof as Proof[]).find((p) => p.cryptosuite === "eddsa-jcs-2022")!;
  const did = std.verificationMethod.split("#")[0]!;
  if ((vc.issuer as { id: string }).id !== did) return false;
  const slug = did.split(":").pop()!;
  const doc = (await c.req("GET", `/companies/${slug}/did.json`)).json as unknown as Doc;
  if (!doc.assertionMethod.includes(std.verificationMethod)) return false;
  const m = doc.verificationMethod.find((x) => x.id === std.verificationMethod);
  return !!m?.publicKeyMultibase && verifyEddsaJcsProof(vc, std, ed25519FromMultikey(m.publicKeyMultibase)!);
}

describe("GET /companies/{company}/did.json", () => {
  beforeEach(() => gavePassport(c, "northwind"));
  it("is public and cacheable, names the company's DID, and lists both halves of its agent keys only", async () => {
    const r = await c.req("GET", "/companies/northwind/did.json");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.res.headers.get("content-type")).toBe("application/did+ld+json");
    expect(r.res.headers.get("cache-control")).toBe(`public, max-age=${DID_MAX_AGE_SEC}`);
    expect(r.res.headers.get("access-control-allow-origin")).toBe("*");
    const doc = r.json as unknown as Doc, did = didOf("northwind");
    const [key] = await trustKeys("northwind");
    expect(doc).toMatchObject({ id: did, assertionMethod: [`${did}#${key!.key_id}-ed25519`, `${did}#${key!.key_id}`] });
    expect(doc.verificationMethod).toEqual([
      { id: `${did}#${key!.key_id}-ed25519`, type: "Multikey", controller: did, publicKeyMultibase: expect.stringMatching(/^z6Mk/) },
      { id: `${did}#${key!.key_id}-ml-dsa-65`, type: "JsonWebKey", controller: did, publicKeyJwk: { kty: "AKP", alg: "ML-DSA-65", pub: key!.ml_dsa_65, kid: key!.key_id, use: "sig" } },
      { id: `${did}#${key!.key_id}`, type: "PurserCompositeKey2026", controller: did, compositeOf: [`${did}#${key!.key_id}-ed25519`, `${did}#${key!.key_id}-ml-dsa-65`] },
    ]);
    expect(Buffer.from(ed25519FromMultikey(doc.verificationMethod[0]!.publicKeyMultibase!)!).toString("base64url")).toBe(key!.ed25519);
    // Public keys only: no secret, no private key member ("d"), not the company's internal id.
    const text = JSON.stringify(doc);
    expect(text).not.toMatch(/secret|seed|private|"d":/i);
    expect(text).not.toContain(tenantId);
  });

  it("another company's document lists its own keys, never this one's; unknown or malformed is 404; no keys is 503", async () => {
    await c.tenant("otherco"); await gavePassport(c, "otherco");
    const mine = (await c.req("GET", "/companies/northwind/did.json")).json as unknown as Doc;
    const theirs = (await c.req("GET", "/companies/otherco/did.json")).json as unknown as Doc;
    expect(theirs.id).toBe(didOf("otherco"));
    const keysOf = (d: Doc) => d.verificationMethod.flatMap((m) => m.publicKeyMultibase ?? m.publicKeyJwk?.pub ?? []);
    expect(keysOf(theirs).some((k) => keysOf(mine).includes(k))).toBe(false);
    expect((await c.req("GET", "/companies/nosuchco/did.json")).status).toBe(404);
    expect((await c.req("GET", "/companies/Bad_Slug/did.json")).status).toBe(404);
    expect((await c.req("POST", "/companies/northwind/did.json", { body: {} })).status).toBe(405);
    useCloudPqSecret(null);
    const none = await c.req("GET", "/companies/northwind/did.json");
    expect(none.status).toBe(503);
    expect(none.res.headers.get("cache-control")).toBe("no-store");
  });

  it("is limited per caller as the status list is", async () => {
    const h = { headers: { "cf-connecting-ip": "203.0.113.9" } };
    for (let i = 0; i < RECEIPTS_PER_MINUTE; i++) expect((await c.req("GET", "/companies/northwind/did.json", h)).status).toBe(200);
    const over = await c.req("GET", "/companies/northwind/did.json", h);
    expect(over.status).toBe(429);
    expect(over.json).toMatchObject({ code: "rate_limited" });
    expect((await c.req("GET", "/companies/northwind/did.json", { headers: { "cf-connecting-ip": "203.0.113.10" } })).status).toBe(200);
  });
});

describe("credentials issued by the company's DID, with both proofs", () => {
  it("a passport credential, a sub-passport credential and the status list name the DID and pass a generic eddsa-jcs-2022 check", async () => {
    const p = await issued();
    const did = didOf("northwind");
    const vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`)).json;
    expect(vc).toMatchObject({ issuer: { id: did }, proof: [{ cryptosuite: "purser-ed25519-mldsa65-2026" }, { cryptosuite: "eddsa-jcs-2022", proofPurpose: "assertionMethod" }] });
    expect(await genericCheck(vc)).toBe(true);
    const list = (await c.req("GET", "/v1/agents/status-list?company=northwind")).json;
    expect(list).toMatchObject({ issuer: { id: did }, proof: [{ cryptosuite: "purser-ed25519-mldsa65-2026" }, { cryptosuite: "eddsa-jcs-2022" }] });
    expect(await genericCheck(list)).toBe(true);
    const l1 = signDelegation({
      schema: "purser.agent-delegation/v1", delegation_id: "sp_didbuyer001", root_sha256: p.sha256, parent_sha256: p.sha256, depth: 1,
      issuer: { agent_id: p.body.agent.id, key_id: agent.key_id }, agent: { id: "buyer", name: "Buyer sub-agent", key: pub(subAgent) },
      mandate: { currency: "EUR", per_payment_cents: 20_000, per_day_cents: 40_000, per_month_cents: 100_000, valid_from: p.body.mandate.valid_from, valid_until: p.body.mandate.valid_until },
      issued_at: p.body.issued_at,
    } satisfies SubPassportBody, agent);
    expect((await c.req("POST", "/v1/agents/delegations", { body: { company: "northwind", passport_sha256: p.sha256, chain: [l1] } })).status).toBe(200);
    const sub = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${subPassportSha256(l1.body)}`)).json;
    expect(sub).toMatchObject({ issuer: { id: did }, credentialSubject: { delegatedBy: { agentId: "procurement" } } });
    expect(await genericCheck(sub)).toBe(true);
    // Every company proof's verificationMethod resolves in the served DID document, under assertionMethod. (A sub-passport
    // credential's first proof is its parent agent's signature: it names that agent's key, credentialSubject.delegatedBy.)
    const served = (await c.req("GET", "/companies/northwind/did.json")).json as unknown as Doc;
    for (const proof of [...(vc.proof as Proof[]), ...(list.proof as Proof[]), (sub.proof as Proof[])[1]!]) {
      expect(served.verificationMethod.map((m) => m.id), proof.cryptosuite).toContain(proof.verificationMethod);
      expect(served.assertionMethod, proof.cryptosuite).toContain(proof.verificationMethod);
    }
    expect((sub.proof as Proof[])[0]!.verificationMethod).toBe(`urn:purser:agent-key:${agent.key_id}#${agent.key_id}`);
    // The verifier page checks both and says which passed.
    for (const doc of [vc, sub]) {
      const r = await c.req("POST", "/v1/agents/verify", { body: { document: doc } });
      expect(r.json, JSON.stringify(r.json)).toMatchObject({ status: "active", proofs: [{ cryptosuite: "purser-ed25519-mldsa65-2026", result: "passed" }, { cryptosuite: "eddsa-jcs-2022", result: "passed" }] });
      expect(r.json).not.toHaveProperty("approved");
    }
    // A bare passport is not a credential: no proof set, nothing said about proofs.
    const row = await c.env.sql.first<{ body_json: string; company_sig_json: string; cfo_sig_json: string }>("SELECT body_json, company_sig_json, cfo_sig_json FROM agent_passports WHERE sha256 = ?", [p.sha256]);
    const bare = await c.req("POST", "/v1/agents/verify", { body: { company: "northwind", document: { body: JSON.parse(row!.body_json), company_signature: JSON.parse(row!.company_sig_json), cfo_signature: JSON.parse(row!.cfo_sig_json) } } });
    expect(bare.json).toMatchObject({ status: "active" });
    expect(bare.json).not.toHaveProperty("proofs");
  });

  it("the verifier refuses: a field only the standard proof covers, another company's DID as issuer, another company's proof", async () => {
    const p = await issued();
    const vc = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${p.sha256}`)).json as Record<string, unknown> & { evidence: { signs: string }[]; proof: Proof[]; issuer: { id: string; name: string } };
    const verify = async (doc: unknown) => (await c.req("POST", "/v1/agents/verify", { body: { document: doc } })).json;
    // evidence[0].signs is outside Purser's proof: Purser's proof passes, the standard proof fails, the credential is not valid.
    const altered = structuredClone(vc); altered.evidence[0]!.signs = "SHA-256(anything)";
    expect(await verify(altered)).toMatchObject({ status: "invalid", reason: expect.stringMatching(/eddsa-jcs-2022/), proofs: [{ result: "passed" }, { cryptosuite: "eddsa-jcs-2022", result: "failed" }] });
    expect(await genericCheck(altered)).toBe(false);
    // Re-issued under another company's DID: refused, whichever company is named.
    await c.tenant("otherco"); await gavePassport(c, "otherco");
    const otherDid = didOf("otherco");
    const moved = JSON.parse(JSON.stringify(vc).split(didOf("northwind")).join(otherDid)) as typeof vc;
    expect(await verify(moved)).toMatchObject({ status: "invalid" });
    expect((await c.req("POST", "/v1/agents/verify", { body: { company: "otherco", document: vc } })).json).toMatchObject({ status: "invalid", reason: expect.stringMatching(/another company/) });
    // Another company's eddsa-jcs-2022 proof (its own status list's) on this credential: not this company's key.
    const theirList = (await c.req("GET", "/v1/agents/status-list?company=otherco")).json as { proof: Proof[] };
    const swapped = structuredClone(vc); swapped.proof[1] = theirList.proof[1]!;
    expect(await verify(swapped)).toMatchObject({ status: "invalid", proofs: [{ result: "passed" }, { result: "failed" }] });
    // Purser's proof dropped, the standard one kept alone: Purser's verifier requires its own.
    expect(await verify({ ...vc, proof: vc.proof[1] })).toMatchObject({ status: "invalid" });
    // The credential as issued still verifies, untouched by the refusals above.
    expect(await verify(vc)).toMatchObject({ status: "active" });
  });

  it("a renamed company's sub-passport credential still verifies: its issuer name is the one the CFO's passport signed", async () => {
    const p = await issued();
    const l1 = signDelegation({
      schema: "purser.agent-delegation/v1", delegation_id: "sp_didrename01", root_sha256: p.sha256, parent_sha256: p.sha256, depth: 1,
      issuer: { agent_id: p.body.agent.id, key_id: agent.key_id }, agent: { id: "buyer", name: "Buyer sub-agent", key: pub(subAgent) },
      mandate: { currency: "EUR", per_payment_cents: 20_000, per_day_cents: 40_000, per_month_cents: 100_000, valid_from: p.body.mandate.valid_from, valid_until: p.body.mandate.valid_until },
      issued_at: p.body.issued_at,
    } satisfies SubPassportBody, agent);
    expect((await c.req("POST", "/v1/agents/delegations", { body: { company: "northwind", passport_sha256: p.sha256, chain: [l1] } })).status).toBe(200);
    await c.env.sql.run("UPDATE tenants SET name = ? WHERE id = ?", ["Northwind Renamed B.V.", tenantId]);
    const sub = (await c.req("GET", `/v1/agents/vc?company=northwind&passport_sha256=${subPassportSha256(l1.body)}`)).json as { issuer: { name: string } };
    expect(sub.issuer.name).toBe(p.body.company.name);
    expect(sub.issuer.name).not.toBe("Northwind Renamed B.V.");
    const row = await c.env.sql.first<{ body_json: string; company_sig_json: string; cfo_sig_json: string }>("SELECT body_json, company_sig_json, cfo_sig_json FROM agent_passports WHERE sha256 = ?", [p.sha256]);
    const passport = { body: JSON.parse(row!.body_json), company_signature: JSON.parse(row!.company_sig_json), cfo_signature: JSON.parse(row!.cfo_sig_json) };
    const tr = (await c.req("GET", "/v1/agents/trust?company=northwind")).json as { company: { agent_keys: { ed25519: string; ml_dsa_65: string }[] }; cfo_passkeys: { credential_id: string; public_key: string; rp_id: string; origin: string }[] };
    expect(verifySubPassportVc(sub, passport, { now: c.clock.now, trust: { companyKeys: tr.company.agent_keys, cfoKeys: tr.cfo_passkeys } })).toMatchObject({ ok: true, proofs: { "eddsa-jcs-2022": "passed" } });
    expect((await c.req("POST", "/v1/agents/verify", { body: { document: sub } })).json).toMatchObject({ status: "active" });
  });

  it("the verifier page draws each proof's result as text, before the passport block (a refused credential shows them too)", async () => {
    const { verifierPage } = await import("../cloud/src/agentPassVerify.js");
    const html = await verifierPage().text();
    expect(html).toContain('"eddsa-jcs-2022":"W3C Data Integrity (eddsa-jcs-2022)"');
    expect(html.indexOf("if(r.proofs&&r.proofs.length)")).toBeGreaterThan(0);
    expect(html.indexOf("if(r.proofs&&r.proofs.length)")).toBeLessThan(html.indexOf("if(!r.passport)return;"));
    expect(html).not.toMatch(/innerHTML/);
  });
});
