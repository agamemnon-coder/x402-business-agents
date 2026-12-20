// Standard interop for agent passport credentials (20 Dec 2026; src/crypto/dataIntegrity.ts, src/agentpass/vc.ts
// withStandardProof and checkStandardProof, src/agentpass/did.ts): a W3C Data Integrity eddsa-jcs-2022 proof beside
// Purser's own composite proof, by the Ed25519 half of the company's existing key, naming the company's did:web method.
// Success and refusal: the spec's published vector verifies (its hashes, its signature); a passport, a sub-passport and a
// status list credential carry both proofs and Purser's verifiers say both passed; a changed field, another key, another
// company's DID, a swapped proof and a proof moved to another document are refused; and the two proofs' signatures never
// verify as each other (the signer refuses to sign 64 bytes that begin "purser.", as every composite message does).
import { describe, expect, it } from "vitest";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { ed25519 } from "@noble/curves/ed25519.js";
import { COMPOSITE_CONTEXT, compositeSigner, verifyComposite } from "../src/crypto/compositeSig.js";
import { base58btc, ed25519FromMultikey, ed25519Multikey, eddsaJcsHashData, fromBase58btc, verifyEddsaJcsProof } from "../src/crypto/dataIntegrity.js";
import { canonicalJson } from "../src/lib/canonicalJson.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import {
  checkStandardProof, passportChallenge, passportSha256, passportVc, sealPassport, signDelegation, signStatusEntry, statusListCredential, subPassportSha256, subPassportVc,
  verifyPassportVc, verifyStatusList, verifySubPassportVc, withStandardProof, type PassportBody, type SubPassportBody, type Trust,
} from "../src/agentpass/passport.js";
import { companyDid, companyDidDocument, companyOfDid, compositeMethod, didDocumentUrl, ed25519Method } from "../src/agentpass/did.js";

// W3C "Data Integrity EdDSA Cryptosuites v1.0", Appendix B.3 (Representation: eddsa-jcs-2022): the credential, its
// proof options, the two hashes and the signature exactly as published. Only the public key is used here.
const SPEC = {
  publicKeyMultibase: "z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2",
  credential: {
    "@context": ["https://www.w3.org/ns/credentials/v2", "https://www.w3.org/ns/credentials/examples/v2"],
    id: "urn:uuid:58172aac-d8ba-11ed-83dd-0b3aef56cc33", type: ["VerifiableCredential", "AlumniCredential"], name: "Alumni Credential",
    description: "A minimum viable example of an Alumni Credential.", issuer: "https://vc.example/issuers/5678", validFrom: "2023-01-01T00:00:00Z",
    credentialSubject: { id: "did:example:abcdefgh", alumniOf: "The School of Examples" },
  },
  proofOptions: {
    type: "DataIntegrityProof", cryptosuite: "eddsa-jcs-2022", created: "2023-02-24T23:36:38Z",
    verificationMethod: "did:key:z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2#z6MkrJVnaZkeFzdQyMZu1cgjg7k1pZZ6pvBQ7XJPt4swbTQ2", proofPurpose: "assertionMethod",
    "@context": ["https://www.w3.org/ns/credentials/v2", "https://www.w3.org/ns/credentials/examples/v2"],
  },
  canonicalCredential: '{"@context":["https://www.w3.org/ns/credentials/v2","https://www.w3.org/ns/credentials/examples/v2"],"credentialSubject":{"alumniOf":"The School of Examples","id":"did:example:abcdefgh"},"description":"A minimum viable example of an Alumni Credential.","id":"urn:uuid:58172aac-d8ba-11ed-83dd-0b3aef56cc33","issuer":"https://vc.example/issuers/5678","name":"Alumni Credential","type":["VerifiableCredential","AlumniCredential"],"validFrom":"2023-01-01T00:00:00Z"}',
  hashData: "66ab154f5c2890a140cb8388a22a160454f80575f6eae09e5a097cabe539a1db59b7cb6251b8991add1ce0bc83107e3db9dbbab5bd2c28f687db1a03abc92f19",
  signatureHex: "407cd12654b33d718ecbb99179a1506daaa849450bf3fc523cce3e1c96f8b80351da3f253d725c6f00b07c9e5448d50b3ef78012b9ab54255116d069c6dd2808",
  proofValue: "z2HnFSSPPBzR36zdDgK8PbEHeXbR56YF24jwMpt3R1eHXQzJDMWS93FCzpvJpwTWd3GAVFuUfjoJdcnTMuVor51aX",
};

describe("eddsa-jcs-2022 against the spec's published vector", () => {
  it("canonicalises, hashes and verifies exactly as Appendix B.3 shows", () => {
    expect(canonicalJson(SPEC.credential)).toBe(SPEC.canonicalCredential);
    expect(Buffer.from(eddsaJcsHashData(SPEC.credential, SPEC.proofOptions)).toString("hex")).toBe(SPEC.hashData);
    expect(Buffer.from(fromBase58btc(SPEC.proofValue.slice(1))!).toString("hex")).toBe(SPEC.signatureHex);
    expect(`z${base58btc(Buffer.from(SPEC.signatureHex, "hex"))}`).toBe(SPEC.proofValue);
    const key = ed25519FromMultikey(SPEC.publicKeyMultibase)!;
    expect(ed25519Multikey(key)).toBe(SPEC.publicKeyMultibase);
    const signed = { ...SPEC.credential, proof: { ...SPEC.proofOptions, proofValue: SPEC.proofValue } };
    expect(verifyEddsaJcsProof(signed, signed.proof, key)).toBe(true);
  });

  it("refuses the vector with one field changed, its context reordered, or another key; never throws", () => {
    const key = ed25519FromMultikey(SPEC.publicKeyMultibase)!;
    const proof = { ...SPEC.proofOptions, proofValue: SPEC.proofValue };
    expect(verifyEddsaJcsProof({ ...SPEC.credential, name: "Alumni Credentia1", proof }, proof, key)).toBe(false);
    expect(verifyEddsaJcsProof({ ...SPEC.credential, "@context": [...SPEC.credential["@context"]].reverse(), proof }, proof, key)).toBe(false);
    expect(verifyEddsaJcsProof({ ...SPEC.credential, proof }, { ...proof, created: "2023-02-24T23:36:39Z" }, key)).toBe(false);
    expect(verifyEddsaJcsProof({ ...SPEC.credential, proof }, proof, new Uint8Array(32).fill(3))).toBe(false);
    for (const bad of [null, [], "x", { ...proof, proofValue: "u" + "A".repeat(86) }, { ...proof, proofValue: "z0OIl" }]) expect(verifyEddsaJcsProof({ ...SPEC.credential, proof }, bad, key)).toBe(false);
    expect(fromBase58btc("0")).toBeNull();
    expect(ed25519FromMultikey("zQ3s")).toBeNull();
  });
});

const ORIGIN = "https://app.purser.example", RP = "app.purser.example";
const now = new Date("2026-12-20T12:00:00.000Z");
const company = compositeSigner(new Uint8Array(32).fill(1));
const other = compositeSigner(new Uint8Array(32).fill(8));
const agent = compositeSigner(new Uint8Array(32).fill(2));
const subAgent = compositeSigner(new Uint8Array(32).fill(4));
const pub = (s: typeof company) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
const coseOf = (a: FakeAuthenticator) => Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(a.publicJwk.x, "base64url")], [-3, Buffer.from(a.publicJwk.y, "base64url")]]) as never)).toString("base64url");
const cfo = new FakeAuthenticator();
const trust: Trust = { companyKeys: [pub(company)], cfoKeys: [{ credential_id: cfo.credentialId, public_key: coseOf(cfo), rp_id: RP, origin: ORIGIN }] };
const body: PassportBody = {
  schema: "purser.agent-passport/v1", passport_id: "ap_stdproof0001",
  company: { name: "Northwind Outdoor B.V. (test)", key: pub(company) },
  agent: { id: "sourcing", name: "Sourcing agent", key: pub(agent) },
  mandate: { currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_from: "2026-12-01T00:00:00.000Z", valid_until: "2027-01-01T00:00:00.000Z" },
  over_mandate: { ask: "cfo", url: "https://app.purser.example/approve" },
  cfo: { name: "CFO", credential_id: cfo.credentialId },
  issued_at: "2026-12-01T09:00:00.000Z",
};
const passport = sealPassport(body, company, cfo.sign({ challenge: passportChallenge(passportSha256(body)), origin: ORIGIN, rpId: RP, counter: 1 }));
const sha = passportSha256(body);
const DID = companyDid(ORIGIN, "northwind"), OTHER_DID = companyDid(ORIGIN, "otherco");
const LIST = "https://app.purser.example/v1/agents/status-list?company=northwind";
const vcOf = (signer = company, issuer = DID) => withStandardProof(passportVc(passport, { issuer, status: signStatusEntry(company, { sha256: sha, kind: "passport", list: LIST, index: 7 }) }), signer, now);
type Proofs = [Record<string, unknown>, Record<string, unknown>];

describe("a company's did:web identifier and document", () => {
  it("resolves by did:web's path rule, a port written %3A; lists both halves, the Ed25519 one as a Multikey under assertionMethod", () => {
    expect(DID).toBe("did:web:app.purser.example:companies:northwind");
    expect(didDocumentUrl(DID)).toBe("https://app.purser.example/companies/northwind/did.json");
    expect(companyDid("http://localhost:8787", "t_try_0123456789abcdef")).toBe("did:web:localhost%3A8787:companies:t_try_0123456789abcdef");
    expect(didDocumentUrl("did:web:localhost%3A8787:companies:acme")).toBe("https://localhost:8787/companies/acme/did.json");
    expect(companyOfDid(DID, ORIGIN)).toBe("northwind");
    for (const bad of [DID.replace("app.purser", "evil"), `${DID}:x`, `${DID}#k`, "did:key:z6Mk", 7, "did:web:app.purser.example:companies:Bad_Slug"]) expect(companyOfDid(bad, ORIGIN)).toBeNull();
    expect(() => companyDid(ORIGIN, "../x")).toThrow();
    const doc = companyDidDocument(DID, [pub(company)]);
    expect(doc).toMatchObject({ id: DID, assertionMethod: [ed25519Method(DID, company.key_id), compositeMethod(DID, company.key_id)], verificationMethod: [
      { id: `${DID}#${company.key_id}-ed25519`, type: "Multikey", controller: DID, publicKeyMultibase: ed25519Multikey(company.ed25519) },
      { id: `${DID}#${company.key_id}-ml-dsa-65`, type: "JsonWebKey", controller: DID, publicKeyJwk: { kty: "AKP", alg: "ML-DSA-65", pub: company.ml_dsa_65 } },
      // Purser's composite: no key material of its own, not a Multikey or JWK (no standard verifier takes it for Ed25519).
      { id: `${DID}#${company.key_id}`, type: "PurserCompositeKey2026", controller: DID, compositeOf: [`${DID}#${company.key_id}-ed25519`, `${DID}#${company.key_id}-ml-dsa-65`] },
    ] });
    expect(doc.verificationMethod[2]).not.toHaveProperty("publicKeyMultibase");
    expect(doc.verificationMethod[2]).not.toHaveProperty("publicKeyJwk");
    // The ML-DSA-65 half is never an assertion method a standard verifier would try; the composite's type is defined.
    expect(doc.assertionMethod).not.toContain(`${DID}#${company.key_id}-ml-dsa-65`);
    expect(JSON.stringify(doc["@context"])).toContain("PurserCompositeKey2026");
    expect(JSON.stringify(doc)).not.toMatch(/secret|seed|private|"d"/i);
  });
});

describe("a passport credential with both proofs", () => {
  it("carries Purser's proof then eddsa-jcs-2022; Purser's verifier says both passed; a generic check with the DID document's key passes", () => {
    const vc = vcOf();
    const [purser, std] = vc.proof as Proofs;
    expect(purser).toMatchObject({ cryptosuite: "purser-ed25519-mldsa65-2026", verificationMethod: `${DID}#${company.key_id}` });
    expect(std).toMatchObject({ type: "DataIntegrityProof", cryptosuite: "eddsa-jcs-2022", proofPurpose: "assertionMethod", verificationMethod: `${DID}#${company.key_id}-ed25519`, "@context": ["https://www.w3.org/ns/credentials/v2"], created: now.toISOString() });
    expect(std.proofValue).toMatch(/^z[1-9A-HJ-NP-Za-km-z]+$/);
    expect(verifyPassportVc(JSON.parse(JSON.stringify(vc)), { now, trust })).toMatchObject({ ok: true, sha256: sha, issuer: DID, proofs: { "purser-ed25519-mldsa65-2026": "passed", "eddsa-jcs-2022": "passed" } });
    // What an off-the-shelf verifier does: resolve the method in the DID document, decode its Multikey, verify.
    const method = companyDidDocument(DID, [pub(company)]).verificationMethod.find((m) => m.id === std.verificationMethod) as { publicKeyMultibase: string };
    expect(verifyEddsaJcsProof(vc, std, ed25519FromMultikey(method.publicKeyMultibase)!)).toBe(true);
    // Every proof of the set names a method the DID document lists, under assertionMethod (the proofs' purpose).
    const doc = companyDidDocument(DID, [pub(company)]);
    for (const p of vc.proof as Proofs) {
      expect(doc.verificationMethod.map((m) => m.id), String(p.cryptosuite)).toContain(p.verificationMethod);
      expect(doc.assertionMethod, String(p.cryptosuite)).toContain(p.verificationMethod);
    }
    // Purser's proof alone is still accepted (the standard proof is additive), and said to be absent.
    const { proof: _p, ...rest } = vc; void _p;
    expect(verifyPassportVc({ ...rest, proof: purser }, { now, trust })).toMatchObject({ ok: true, proofs: { "eddsa-jcs-2022": "absent" } });
  });

  it("refuses a present standard proof that fails (a field outside the passport changed, another key, another company's DID, moved or swapped), and Purser's proof dropped; a holder may drop the standard proof, and then Purser's proof alone decides", async () => {
    const vc = vcOf();
    const [purser, std] = vc.proof as Proofs;
    // evidence[0].signs is not inside Purser's proof (it covers the passport): the standard proof covers it.
    const altered = structuredClone(vc) as unknown as { evidence: { signs: string }[] };
    altered.evidence[0]!.signs = "anything";
    expect(verifyPassportVc(altered, { now, trust })).toMatchObject({ ok: false, code: "standard_bad_signature" });
    expect(checkStandardProof(altered, [pub(company)])).toMatchObject({ result: "failed", code: "standard_bad_signature" });
    // Honest limit: the standard proof is optional to Purser's verifier. The same changed field with the standard proof
    // dropped passes (Purser's proof covers the passport, not the evidence's text), reported as absent.
    const dropped = { ...(altered as unknown as Record<string, unknown>), proof: purser };
    expect(verifyPassportVc(dropped, { now, trust })).toMatchObject({ ok: true, proofs: { "eddsa-jcs-2022": "absent" } });
    // Signed by another company's key (named under this DID): not a key this company published.
    expect(verifyPassportVc(vcOf(other), { now, trust })).toMatchObject({ ok: false, code: "standard_not_trusted" });
    // The same key's proof but naming another company's DID as the method: refused (the method is not under the issuer).
    const elsewhere = structuredClone(vc) as unknown as { proof: Proofs };
    elsewhere.proof[1].verificationMethod = `${OTHER_DID}#${company.key_id}-ed25519`;
    expect(checkStandardProof(elsewhere, [pub(company)])).toMatchObject({ result: "failed", code: "standard_not_trusted" });
    // A credential re-issued under another company's DID: the DID's own proof verifies only with keys that DID lists.
    const otherIssuer = withStandardProof(passportVc(passport, { issuer: OTHER_DID, status: signStatusEntry(company, { sha256: sha, kind: "passport", list: LIST, index: 7 }) }), other, now);
    expect(checkStandardProof(otherIssuer, [pub(company)])).toMatchObject({ result: "failed", code: "standard_not_trusted" });
    // The status list's standard proof moved onto the passport credential: it is another document's.
    const moved = structuredClone(vc) as unknown as { proof: Proofs };
    const list = withStandardProof(await statusListCredential({ url: LIST, issuer: DID, issuerName: body.company.name, revoked: [], now, signer: company }), company, now);
    moved.proof[1] = { ...std, proofValue: (list.proof as Proofs)[1].proofValue };
    expect(verifyPassportVc(moved, { now, trust })).toMatchObject({ ok: false, code: "standard_bad_signature" });
    // The two proofs swapped in the set, or the standard proof alone: Purser's verifier requires its own proof first.
    expect(verifyPassportVc({ ...vc, proof: [std, purser] }, { now, trust })).toMatchObject({ ok: false, code: "vc_malformed" });
    expect(verifyPassportVc({ ...vc, proof: std }, { now, trust })).toMatchObject({ ok: false, code: "vc_malformed" });
    expect(verifyPassportVc({ ...vc, proof: [purser, std, std] }, { now, trust })).toMatchObject({ ok: false, code: "vc_malformed" });
    // No proof or credential approves a payment: nothing here carries or returns an approval.
    expect(Object.keys(verifyPassportVc(vc, { now, trust })).sort()).toEqual(["body", "issuer", "ok", "proofs", "sha256", "status"]);
  });
});

describe("the status list and a sub-passport credential with both proofs", () => {
  it("the company's status list: both proofs pass; a cleared bit fails both; another key's standard proof is refused", async () => {
    const list = withStandardProof(await statusListCredential({ url: LIST, issuer: DID, issuerName: body.company.name, revoked: [3], now, signer: company }), company, now);
    expect(await verifyStatusList(list, [pub(company)], now)).toMatchObject({ ok: true, proofs: { "purser-ed25519-mldsa65-2026": "passed", "eddsa-jcs-2022": "passed" } });
    const doc = companyDidDocument(DID, [pub(company)]);
    for (const p of list.proof as Proofs) expect(doc.assertionMethod, String(p.cryptosuite)).toContain(p.verificationMethod);
    const cleared = structuredClone(list) as unknown as { credentialSubject: { encodedList: string } };
    cleared.credentialSubject.encodedList = (await statusListCredential({ url: LIST, issuer: DID, issuerName: body.company.name, revoked: [], now, signer: company })).credentialSubject.encodedList;
    expect(await verifyStatusList(cleared, [pub(company)], now)).toMatchObject({ ok: false, code: "list_bad_ed25519" });
    const theirs = withStandardProof(await statusListCredential({ url: LIST, issuer: DID, issuerName: body.company.name, revoked: [3], now, signer: company }), other, now);
    expect(await verifyStatusList(theirs, [pub(company)], now)).toMatchObject({ ok: false, code: "standard_not_trusted" });
    // The standard proof alone (Purser's dropped), as an object or a one-proof set: Purser's verifier requires its own.
    const std = (list.proof as Proofs)[1];
    expect(await verifyStatusList({ ...list, proof: std }, [pub(company)], now)).toMatchObject({ ok: false, code: "malformed" });
    expect(await verifyStatusList({ ...list, proof: [std] }, [pub(company)], now)).toMatchObject({ ok: false, code: "malformed" });
    expect(await verifyStatusList({ ...list, proof: [std, (list.proof as Proofs)[0]] }, [pub(company)], now)).toMatchObject({ ok: false, code: "malformed" });
  });

  it("a sub-passport credential is issued by the company (its DID), names its parent agent, and verifies with both proofs", () => {
    const link = signDelegation({
      schema: "purser.agent-delegation/v1", delegation_id: "sp_stdproof001", root_sha256: sha, parent_sha256: sha, depth: 1,
      issuer: { agent_id: body.agent.id, key_id: agent.key_id }, agent: { id: "buyer", name: "Buyer sub-agent", key: pub(subAgent) },
      mandate: { currency: "EUR", per_payment_cents: 10_000, per_day_cents: 20_000, per_month_cents: 50_000, valid_from: body.mandate.valid_from, valid_until: body.mandate.valid_until },
      issued_at: body.issued_at,
    } satisfies SubPassportBody, agent);
    const lsha = subPassportSha256(link.body);
    const status = signStatusEntry(company, { sha256: lsha, kind: "delegation", list: LIST, index: 9 });
    const vc = withStandardProof(subPassportVc(link, { above: [], issuer: { id: DID, name: body.company.name }, status }), company, now);
    expect(vc).toMatchObject({ issuer: { id: DID }, credentialSubject: { delegatedBy: { id: `urn:purser:agent-key:${agent.key_id}`, agentId: "sourcing" } } });
    expect(verifySubPassportVc(vc, passport, { now, trust })).toMatchObject({ ok: true, sha256: lsha, proofs: { "purser-ed25519-mldsa65-2026": "passed", "eddsa-jcs-2022": "passed" } });
    // Another company's name as the issuer: not the company of the passport above it.
    const renamed = withStandardProof(subPassportVc(link, { above: [], issuer: { id: DID, name: "Other Co" }, status }), company, now);
    expect(verifySubPassportVc(renamed, passport, { now, trust })).toMatchObject({ ok: false, code: "vc_mismatch" });
    // The parent agent named differently from the signed body.
    const spoofed = structuredClone(vc) as unknown as { credentialSubject: { delegatedBy: { agentId: string } } };
    spoofed.credentialSubject.delegatedBy.agentId = "cfo";
    expect(verifySubPassportVc(spoofed, passport, { now, trust })).toMatchObject({ ok: false, code: "vc_mismatch" });
    // The standard proof alone (the parent agent's signature dropped): Purser's verifier requires its own proof.
    const [parentProof, std] = vc.proof as Proofs;
    expect(verifySubPassportVc({ ...vc, proof: std }, passport, { now, trust })).toMatchObject({ ok: false, code: "vc_malformed" });
    expect(verifySubPassportVc({ ...vc, proof: [std] }, passport, { now, trust })).toMatchObject({ ok: false, code: "vc_malformed" });
    expect(verifySubPassportVc({ ...vc, proof: [std, parentProof] }, passport, { now, trust })).toMatchObject({ ok: false, code: "vc_malformed" });
  });
});

describe("domain separation: one proof's signature never verifies as the other", () => {
  it("every composite context begins \"purser.\", and the signer refuses to sign such bytes, or anything but 64 bytes, as a Data Integrity hash", () => {
    for (const ctx of Object.values(COMPOSITE_CONTEXT)) expect(ctx.startsWith("purser.")).toBe(true);
    const looksComposite = new Uint8Array(64); looksComposite.set(new TextEncoder().encode(`${COMPOSITE_CONTEXT.agentPassport}\n`));
    expect(() => company.signDataIntegrity(looksComposite)).toThrow();
    expect(() => company.signDataIntegrity(new Uint8Array(63))).toThrow();
    expect(() => company.signDataIntegrity(new Uint8Array(65))).toThrow();
    expect(company.signDataIntegrity(new Uint8Array(64)).length).toBe(64);
  });

  it("Purser's Ed25519 signature placed in the standard proof fails, and the standard proof's signature placed in Purser's fails", () => {
    const vc = vcOf();
    const [purser, std] = vc.proof as Proofs;
    const composite = JSON.parse(Buffer.from(String(purser.proofValue).slice(1), "base64url").toString("utf8")) as { ed25519: string; ml_dsa_65: string };
    const stdSig = fromBase58btc(String(std.proofValue).slice(1))!;
    // Purser's Ed25519 half as the eddsa-jcs-2022 proofValue.
    const asStandard = { ...vc, proof: [purser, { ...std, proofValue: `z${base58btc(Buffer.from(composite.ed25519, "base64url"))}` }] };
    expect(verifyPassportVc(asStandard, { now, trust })).toMatchObject({ ok: false, code: "standard_bad_signature" });
    // The standard signature as the Ed25519 half of Purser's composite signature over the passport.
    const swapped = { ...composite, ed25519: Buffer.from(stdSig).toString("base64url") };
    const msg = new TextEncoder().encode(canonicalJson(body));
    expect(verifyComposite("agentPassport", msg, pub(company), swapped, pub(company))).toMatchObject({ ok: false, code: "bad_ed25519" });
    expect(verifyPassportVc({ ...vc, proof: [{ ...purser, proofValue: `u${Buffer.from(canonicalJson(swapped)).toString("base64url")}` }, std] }, { now, trust })).toMatchObject({ ok: false, code: "company_bad_ed25519" });
    // Raw: the standard signature is over the 64-byte hash, never over a context-prefixed Purser message.
    const { proof: _x, ...unsigned } = vc; void _x;
    const { proofValue: _v, ...options } = std; void _v;
    const hash = eddsaJcsHashData(unsigned, options);
    const edPub = Buffer.from(company.ed25519, "base64url");
    expect(ed25519.verify(stdSig, hash, edPub)).toBe(true);
    for (const purpose of Object.keys(COMPOSITE_CONTEXT) as (keyof typeof COMPOSITE_CONTEXT)[]) {
      const m = Buffer.concat([Buffer.from(`${COMPOSITE_CONTEXT[purpose]}\n`), msg]);
      expect(ed25519.verify(stdSig, m, edPub)).toBe(false);
      expect(ed25519.verify(Buffer.from(composite.ed25519, "base64url"), hash, edPub)).toBe(false);
    }
  });
});
