// An agent passport as a W3C Verifiable Credential and the company's Bitstring Status List (src/agentpass/vc.ts,
// 20 Dec 2026). Success and refusal: the VC round-trips to the passport and verifies; a copied field that says more
// than the signed passport, a changed cent, another proof suite, a key the company did not publish are refused; the
// status list's bits are where the spec puts them, it is signed, it goes stale, and a forged or other list is refused.
import { describe, expect, it } from "vitest";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import {
  bitAt, decodeStatusList, encodeStatusList, passportChallenge, passportFromVc, passportSha256, passportVc, revokedInList, sealPassport, signStatusEntry, statusListCredential,
  STATUS_LIST_BITS, verifyPassport, verifyPassportVc, verifyStatusEntry, verifyStatusList, type PassportBody, type Trust,
} from "../src/agentpass/passport.js";

const ORIGIN = "https://app.purser.example", RP = "app.purser.example";
const now = new Date("2026-12-20T12:00:00.000Z");
const company = compositeSigner(new Uint8Array(32).fill(1));
const other = compositeSigner(new Uint8Array(32).fill(8));
const agent = compositeSigner(new Uint8Array(32).fill(2));
const pub = (s: typeof company) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
const coseOf = (a: FakeAuthenticator) => Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(a.publicJwk.x, "base64url")], [-3, Buffer.from(a.publicJwk.y, "base64url")]]) as never)).toString("base64url");
const cfo = new FakeAuthenticator();
const trust: Trust = { companyKeys: [pub(company)], cfoKeys: [{ credential_id: cfo.credentialId, public_key: coseOf(cfo), rp_id: RP, origin: ORIGIN }] };
const body: PassportBody = {
  schema: "purser.agent-passport/v1", passport_id: "ap_vcpassport01",
  company: { name: "Northwind Outdoor B.V. (test)", key: pub(company) },
  agent: { id: "sourcing", name: "Sourcing agent", key: pub(agent) },
  mandate: { currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_from: "2026-12-01T00:00:00.000Z", valid_until: "2027-01-01T00:00:00.000Z" },
  scopes: ["read:invoices"],
  over_mandate: { ask: "cfo", url: "https://app.purser.example/approve" },
  cfo: { name: "CFO", credential_id: cfo.credentialId },
  issued_at: "2026-12-01T09:00:00.000Z",
};
const passport = sealPassport(body, company, cfo.sign({ challenge: passportChallenge(passportSha256(body)), origin: ORIGIN, rpId: RP, counter: 1 }));
const sha = passportSha256(body);
const ISSUER = "https://app.purser.example/v1/agents/trust?company=northwind";
const LIST = "https://app.purser.example/v1/agents/status-list?company=northwind";
const entry = (index = 7, signer = company) => signStatusEntry(signer, { sha256: sha, kind: "passport", list: LIST, index });

describe("a passport as a VC 2.0 credential", () => {
  it("names the VC context and types, the validity, the status entry; round-trips to the passport; verifies", () => {
    const vc = passportVc(passport, { issuer: ISSUER, status: entry() });
    expect(vc).toMatchObject({
      "@context": ["https://www.w3.org/ns/credentials/v2"], type: ["VerifiableCredential", "PurserAgentPassport"], id: `urn:purser:agent-passport:${sha}`,
      validFrom: body.mandate.valid_from, validUntil: body.mandate.valid_until,
      credentialStatus: { type: "BitstringStatusListEntry", statusPurpose: "revocation", statusListIndex: "7", statusListCredential: LIST },
      proof: { type: "DataIntegrityProof", cryptosuite: "purser-ed25519-mldsa65-2026", verificationMethod: `${ISSUER}#${company.key_id}` },
    });
    const back = passportFromVc(JSON.parse(JSON.stringify(vc)));
    expect(back).toMatchObject({ ok: true, sha256: sha, status: { list: LIST, index: 7, kind: "passport" } });
    expect(back.ok && back.passport).toEqual(passport);
    expect(verifyPassportVc(vc, { now, trust })).toMatchObject({ ok: true, sha256: sha, issuer: ISSUER });
  });

  it("refuses a copied field that says more than the signed passport, and one changed cent inside it", () => {
    const vc = passportVc(passport, { issuer: ISSUER, status: entry() });
    const longer = { ...vc, validUntil: "2028-01-01T00:00:00.000Z" };
    expect(passportFromVc(longer)).toMatchObject({ ok: false, code: "vc_mismatch" });
    const renamed = { ...vc, issuer: { ...vc.issuer, name: "Someone else" } };
    expect(passportFromVc(renamed)).toMatchObject({ ok: false, code: "vc_mismatch" });
    const otherKey = { ...vc, proof: { ...vc.proof, verificationMethod: `${ISSUER}#${other.key_id}` } };
    expect(passportFromVc(otherKey)).toMatchObject({ ok: false, code: "vc_mismatch" });
    const cent = structuredClone(vc); cent.credentialSubject.passport.mandate.per_payment_cents += 1;
    expect(passportFromVc(cent)).toMatchObject({ ok: false, code: "vc_mismatch" }); // the hash in the id no longer matches
    cent.id = `urn:purser:agent-passport:${passportSha256(cent.credentialSubject.passport)}`;
    cent.credentialSubject.passport_sha256 = passportSha256(cent.credentialSubject.passport);
    expect(verifyPassportVc(cent, { now, trust })).toMatchObject({ ok: false, code: "company_bad_ed25519" });
  });

  it("refuses another proof suite, an unreadable proof, a VC signed by a key the company did not publish, malformed input", () => {
    const vc = passportVc(passport, { issuer: ISSUER, status: entry() });
    expect(passportFromVc({ ...vc, proof: { ...vc.proof, cryptosuite: "eddsa-jcs-2022" } })).toMatchObject({ ok: false, code: "vc_malformed" });
    expect(passportFromVc({ ...vc, proof: { ...vc.proof, proofValue: "uAAAA" } })).toMatchObject({ ok: false, code: "vc_malformed" });
    const forged = passportVc(sealPassport({ ...body, company: { ...body.company, key: pub(other) } }, other, passport.cfo_signature as never), { issuer: ISSUER, status: signStatusEntry(other, { sha256: passportSha256({ ...body, company: { ...body.company, key: pub(other) } }), kind: "passport", list: LIST, index: 1 }) });
    expect(verifyPassportVc(forged, { now, trust })).toMatchObject({ ok: false, code: "company_not_trusted" });
    expect(passportFromVc(null)).toMatchObject({ ok: false, code: "vc_malformed" });
    expect(passportFromVc({ ...vc, extra: "x" })).toMatchObject({ ok: false, code: "vc_malformed" });
    expect(() => signStatusEntry(company, { sha256: sha, kind: "passport", list: LIST, index: STATUS_LIST_BITS })).toThrow();
    expect(() => passportVc(passport, { issuer: ISSUER, status: signStatusEntry(company, { sha256: "0".repeat(64), kind: "passport", list: LIST, index: 1 }) })).toThrow();
  });
});

describe("the status entry is the company's, not the holder's (money-path review, 20 Dec, finding 1)", () => {
  it("a revoked agent cannot move its entry to a bit never set, nor drop it, nor borrow another credential's", async () => {
    const vc = passportVc(passport, { issuer: ISSUER, status: entry(7) });
    const list = await statusListCredential({ url: LIST, issuer: ISSUER, issuerName: body.company.name, revoked: [7], now, signer: company });
    const ok = verifyPassportVc(vc, { now, trust });
    expect(ok).toMatchObject({ ok: true, status: { index: 7 } });
    expect(await revokedInList(list, [pub(company)], (ok as { status: unknown }).status, now, { sha256: sha, kind: "passport" })).toEqual({ ok: true, revoked: true });
    // Moved to 131071 (with a matching id): the company never signed that index for this passport.
    const moved = structuredClone(vc);
    moved.credentialStatus.statusListIndex = String(STATUS_LIST_BITS - 1);
    moved.credentialStatus.id = `${LIST}#${STATUS_LIST_BITS - 1}`;
    expect(verifyPassportVc(moved, { now, trust })).toMatchObject({ ok: false, code: "status_unsigned" });
    const fromMoved = passportFromVc(moved);
    expect(await revokedInList(list, [pub(company)], fromMoved.ok && fromMoved.status, now, { sha256: sha, kind: "passport" })).toMatchObject({ ok: false, code: "status_unsigned" });
    // Dropped: refused.
    const { credentialStatus: _dropped, ...bare } = vc; void _dropped;
    expect(verifyPassportVc(bare, { now, trust })).toMatchObject({ ok: false, code: "no_status" });
    // Another credential's signed entry (another passport's hash, index 8, not revoked): refused as another's.
    const otherEntry = signStatusEntry(company, { sha256: "1".repeat(64), kind: "passport", list: LIST, index: 8 });
    const borrowed = structuredClone(vc);
    Object.assign(borrowed.credentialStatus, { id: `${LIST}#8`, statusListIndex: "8", purserEntrySignature: otherEntry.signature });
    expect(verifyPassportVc(borrowed, { now, trust })).toMatchObject({ ok: false, code: "status_unsigned" });
    expect(await revokedInList(list, [pub(company)], otherEntry, now, { sha256: sha, kind: "passport" })).toMatchObject({ ok: false, code: "status_other" });
    // Signed by a key the company did not publish: refused.
    expect(verifyStatusEntry(entry(7, other), [pub(company)], { sha256: sha, kind: "passport" })).toMatchObject({ ok: false, code: "status_unsigned" });
    expect(verifyStatusEntry({ junk: 1 }, [pub(company)], { sha256: sha, kind: "passport" })).toMatchObject({ ok: false, code: "status_malformed" });
    // Required: no expectation, no answer (a caller cannot forget to say whose entry it wants).
    expect(verifyStatusEntry(entry(7), [pub(company)], undefined as never)).toMatchObject({ ok: false, code: "status_expect" });
    expect(await revokedInList(list, [pub(company)], entry(7), now, undefined as never)).toMatchObject({ ok: false, code: "status_expect" });
  });

  it("a revoked sub-passport cannot present its root's live entry; one company's entry is not read in another's list", async () => {
    const subSha = "2".repeat(64);
    const rootLive = entry(9); // the root passport's own entry, signed by the company, not revoked
    const list = await statusListCredential({ url: LIST, issuer: ISSUER, issuerName: body.company.name, revoked: [21], now, signer: company });
    expect(await revokedInList(list, [pub(company)], rootLive, now, { sha256: subSha, kind: "delegation" })).toMatchObject({ ok: false, code: "status_other" });
    const subEntry = signStatusEntry(company, { sha256: subSha, kind: "delegation", list: LIST, index: 21 });
    expect(await revokedInList(list, [pub(company)], subEntry, now, { sha256: subSha, kind: "delegation" })).toEqual({ ok: true, revoked: true });
    // The same hash under the other kind is another credential's.
    expect(await revokedInList(list, [pub(company)], subEntry, now, { sha256: subSha, kind: "passport" })).toMatchObject({ ok: false, code: "status_other" });
    // Company A's entry checked against company B's list (with B's keys): A's signature is not B's.
    const OTHER_LIST = "https://app.purser.example/v1/agents/status-list?company=otherco";
    const bList = await statusListCredential({ url: OTHER_LIST, issuer: ISSUER.replace("northwind", "otherco"), issuerName: "Other", revoked: [], now, signer: other });
    expect(await revokedInList(bList, [pub(other)], rootLive, now, { sha256: sha, kind: "passport" })).toMatchObject({ ok: false, code: "status_unsigned" });
    // With A's keys, B's list is not trusted.
    expect(await revokedInList(bList, [pub(company)], rootLive, now, { sha256: sha, kind: "passport" })).toMatchObject({ ok: false, code: "company_not_trusted" });
  });

  it("a status-list or status-entry signature is never a passport signature", async () => {
    const enc = new TextEncoder(), { canonicalJson } = await import("../src/lib/canonicalJson.js");
    for (const purpose of ["agentStatusList", "agentStatusEntry", "agentDelegation", "agentAction"] as const) {
      const p = { ...passport, company_signature: company.sign(purpose, enc.encode(canonicalJson(body))) };
      expect(verifyPassport(p, { now, trust }), purpose).toMatchObject({ ok: false, code: expect.stringMatching(/^company_bad_/) });
    }
  });
});

describe("the company's Bitstring Status List", () => {
  it("encodes at least 131,072 bits, GZIP, base64url multibase; index 0 is the first byte's top bit", async () => {
    const enc = await encodeStatusList([0, 9, STATUS_LIST_BITS - 1]);
    expect(enc.startsWith("u")).toBe(true);
    const bits = (await decodeStatusList(enc))!;
    expect(bits.length * 8).toBe(STATUS_LIST_BITS);
    expect(bits[0]).toBe(0x80);
    expect([0, 1, 8, 9, 10, STATUS_LIST_BITS - 1].map((i) => bitAt(bits, i))).toEqual([1, 0, 0, 1, 0, 1]);
    await expect(encodeStatusList([STATUS_LIST_BITS])).rejects.toThrow();
    expect(await decodeStatusList("unot-gzip")).toBeNull();
    expect(await decodeStatusList("zabc")).toBeNull();
  });

  it("is signed by the company, says which index is revoked, and goes stale after ten minutes", async () => {
    const list = await statusListCredential({ url: LIST, issuer: ISSUER, issuerName: body.company.name, revoked: [3], now, signer: company });
    expect(list).toMatchObject({ type: ["VerifiableCredential", "BitstringStatusListCredential"], credentialSubject: { type: "BitstringStatusList", statusPurpose: "revocation" } });
    const keys = [pub(company)];
    expect(await revokedInList(list, keys, entry(3), now, { sha256: sha, kind: "passport" })).toEqual({ ok: true, revoked: true });
    expect(await revokedInList(list, keys, entry(4), now, { sha256: sha, kind: "passport" })).toEqual({ ok: true, revoked: false });
    expect(await revokedInList(list, keys, entry(3), new Date(now.getTime() + 10 * 60_000), { sha256: sha, kind: "passport" })).toMatchObject({ ok: false, code: "list_stale" });
    expect(await revokedInList(list, keys, signStatusEntry(company, { sha256: sha, kind: "passport", list: `${LIST}x`, index: 3 }), now, { sha256: sha, kind: "passport" })).toMatchObject({ ok: false, code: "other_list" });
  });

  it("refuses a list with a bit cleared after signing, one signed by another key, one with nothing trusted", async () => {
    const list = await statusListCredential({ url: LIST, issuer: ISSUER, issuerName: body.company.name, revoked: [3], now, signer: company });
    const cleared = structuredClone(list); cleared.credentialSubject.encodedList = await encodeStatusList([]);
    expect(await verifyStatusList(cleared, [pub(company)], now)).toMatchObject({ ok: false, code: "list_bad_ed25519" });
    const byOther = await statusListCredential({ url: LIST, issuer: ISSUER, issuerName: body.company.name, revoked: [], now, signer: other });
    expect(await verifyStatusList(byOther, [pub(company)], now)).toMatchObject({ ok: false, code: "company_not_trusted" });
    expect(await verifyStatusList(list, [], now)).toMatchObject({ ok: false, code: "no_company_trust" });
    expect(await verifyStatusList({ nope: 1 }, [pub(company)], now)).toMatchObject({ ok: false, code: "malformed" });
  });
});
