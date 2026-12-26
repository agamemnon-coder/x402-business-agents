// Partner notaries in the money path (docs/security/partner-notaries.md): notaries run by independent organisations,
// registered only through a CFO-signed policy change on the chain from the genesis pin, counted by DISTINCT OPERATOR
// above the partner threshold, on top of the CFO and an owner notary. Refusals first: each one is a payment that does
// not move (no transfer at the in-memory Airwallex). The notaries run in-process through a fake transport: no network.
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { execute } from "../src/executors/index.js";
import { askNotaries, useNotaryTransport } from "../src/notary/client.js";
import { notaryEnrolmentBundle, proposeNotaryEnrolment, proposePartnerEnrolment } from "../src/notary/enrolment.js";
import { adoptNotaryPolicy, cosignatureSha256, notaryRefusal, notaryRefusalDetail, notaryRequirement, NOTARY_TABLES, PARTNER_LIVENESS } from "../src/notary/guard.js";
import { notaryKeyProof, partnerMessage as purserPartnerMessage, PARTNER_CONTEXT, type PartnerCosignature } from "../src/notary/partners.js";
import { readPolicyDoc } from "../src/notary/policyChain.js";
import { verifyInclusion } from "../src/keylog/merkle.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import type { DB } from "../src/db/open.js";
import { both } from "../notary/src/cosign.js";
import { canonical } from "../notary/src/canonical.js";
import { passkeysApprove, readEnrolment } from "../notary/src/enrolment.js";
import { partnerCosign, partnerMessage, readPartnerEnrolment, type PartnerCosignature as NotaryPartnerCosignature } from "../notary/src/partner.js";
import { approveChallenge } from "../notary/src/webauthn.js";
import { approveWith, COMPANY, enrolPasskey, inProcessNotary, pinOf, URLS } from "./support/notaryWorld.js";
import { changePolicy, inProcessPartner, partnerWorld, routedAll, type PartnerWorld } from "./support/partnerWorld.js";

const hub = { fetch: () => { throw new Error("no network in tests"); }, log: () => {}, env: {} } as unknown as Parameters<typeof execute>[3];
const run = (w: PartnerWorld) => execute(w.db, w.proposalId, undefined, hub, { rail: w.rail, sim: w.rail });
const shaOf = (w: PartnerWorld) => termsHash(w.terms as unknown as Terms);
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const PARTNER = "partner operator";
const BAND = "EUR>200.00";

/** A genuine co-signature by partner `name`'s key, over the fields given (the payment's own by default). */
function partnerSig(w: PartnerWorld, name: string, o: Partial<Pick<PartnerCosignature, "tenant" | "terms_sha256" | "band" | "request_id" | "notarized_at" | "enrolment_sha256">> = {}): NotaryPartnerCosignature {
  const p = w.partners[name]!;
  const entry = w.section.notaries.find((n) => n.name === name)!;
  const fields = {
    tenant: o.tenant ?? entry.tenant, terms_sha256: o.terms_sha256 ?? shaOf(w), enrolment_sha256: o.enrolment_sha256 ?? entry.enrolment_sha256, band: o.band ?? BAND,
    request_id: o.request_id ?? w.terms.transfer_request_id, expires_at: w.terms.expires_at, notarized_at: o.notarized_at ?? new Date().toISOString(),
  };
  return { scheme: "ed25519+ml-dsa-65", key_id: p.keys.keyId, ...fields, ...both(p.keys, partnerMessage(fields), PARTNER_CONTEXT) };
}
/** Stores a partner co-signature as askNotaries would after verifying it: the guard must verify it again (a database writer). */
function storePartner(w: PartnerWorld, c: object): void {
  w.db.exec(NOTARY_TABLES);
  const json = JSON.stringify(c);
  w.db.prepare("INSERT OR REPLACE INTO notary_partner_cosignatures VALUES (?, ?, ?, ?, ?, ?, ?)").run(cosignatureSha256(json), w.proposalId, shaOf(w), w.terms.transfer_request_id, (c as { key_id: string }).key_id, json, new Date().toISOString());
}
/** The owner notaries' tier on record (N1 co-signs for real), so only the partner tier is left to decide. */
async function ownersOnly(w: PartnerWorld): Promise<void> {
  useNotaryTransport(w.db, routedAll(w, new Set(Object.keys(w.partners))));
  await askNotaries(w.db, w.proposalId);
  expect(notaryRefusal(w.db, w.proposalId)).toContain(PARTNER);
}

describe("a partner enters only through a policy change the CFO signed", () => {
  it("a partner key written into the database is refused: the chain no longer stands, every payment out stops", async () => {
    const w = await partnerWorld();
    const attacker = inProcessPartner({ now: () => new Date() });
    // The writer swaps P1's key for its own in the stored version 2 (and its hash, to match).
    const row = w.db.prepare("SELECT policy_terms FROM notary_policy_links WHERE version = 2").get() as { policy_terms: string };
    const doc = JSON.parse(row.policy_terms) as { quorum: { partners: { notaries: Record<string, string>[] } } };
    Object.assign(doc.quorum.partners.notaries[0]!, pinOf(attacker.keys));
    const forged = JSON.stringify(doc);
    w.db.prepare("UPDATE notary_policy_links SET policy_terms = ?, policy_sha256 = ? WHERE version = 2").run(forged, cosignatureSha256(forged));
    useNotaryTransport(w.db, routedAll(w));
    await expect(run(w)).rejects.toThrow("not approved by the CFO");
    expect(w.rail.transfers).toEqual([]);
    expect(notaryRefusal(w.db, w.proposalId)).toContain("no payment out runs until it stands");
  }, 90_000);

  it("a co-signature row from a key no policy registers counts for nothing", async () => {
    const w = await partnerWorld();
    await ownersOnly(w);
    const attacker = inProcessPartner({ now: () => new Date() });
    const fields = { tenant: w.section.notaries[0]!.tenant, terms_sha256: shaOf(w), enrolment_sha256: w.section.notaries[0]!.enrolment_sha256, band: BAND, request_id: w.terms.transfer_request_id, expires_at: w.terms.expires_at, notarized_at: new Date().toISOString() };
    storePartner(w, { scheme: "ed25519+ml-dsa-65", key_id: attacker.keys.keyId, ...fields, ...both(attacker.keys, partnerMessage(fields), PARTNER_CONTEXT) });
    expect(notaryRefusal(w.db, w.proposalId)).toContain("does not register as an active partner");
    await expect(run(w)).rejects.toThrow(PARTNER);
    expect(w.rail.transfers).toEqual([]);
  }, 90_000);

  it("a policy change without the CFO's signature is refused: none, a database insert, or a passkey the version before does not pin", async () => {
    const w = await partnerWorld();
    const extra = inProcessPartner({ now: () => new Date() });
    const filed = proposePartnerEnrolment(w.db, { partner: { name: "P9", key_id: extra.keys.keyId }, version: "1", currency: "EUR", thresholds: ["200.00"], min_people: "1", max_window_hours: "24" });
    const doc = readPolicyDoc(w.v2.bundle.terms);
    const withP9 = { ...doc.quorum, partners: { ...doc.quorum.partners!, notaries: [...doc.quorum.partners!.notaries, { name: "P9", operator: "psp-x", ...pinOf(extra.keys), tenant: "f".repeat(32), enrolment_sha256: filed.terms_sha256, status: "active" as const }] } };
    const terms = JSON.stringify({ ...doc, version: "3", quorum: withP9 });
    // No signature at all.
    expect(() => adoptNotaryPolicy(w.db, { terms, assertions: [], receipts: w.v2.receipts, urls: {} }, "cli")).toThrow("not approved by the CFO");
    // A version 3 a database writer inserts directly: every payment out stops.
    w.db.prepare("INSERT INTO notary_policy_links VALUES (3, ?, ?, '[]', '[]', ?, 'db')").run(terms, cosignatureSha256(terms), new Date().toISOString());
    useNotaryTransport(w.db, routedAll(w));
    await expect(run(w)).rejects.toThrow("version 3 is not approved by the CFO");
    expect(w.rail.transfers).toEqual([]);
    expect(w.partners.P1!.calls).toEqual([]);
    w.db.prepare("DELETE FROM notary_policy_links WHERE version = 3").run();
    // A passkey swapped in on the database's side files and signs version 3 itself: the version before pins the CFO's.
    const intruder = await enrolPasskey(w.db, "intruder", new Date(), { replace: true });
    const v3 = proposeNotaryEnrolment(w.db, { company: COMPANY, version: "3", policy: { currency: "EUR", max_amount: "100000.00", min_people: "1", payees: [w.terms.beneficiary_id], max_window_hours: "24" }, quorum: withP9 });
    await approveWith(w.db, intruder, v3.proposal_id);
    const bundle = notaryEnrolmentBundle(w.db, v3.proposal_id);
    expect(() => adoptNotaryPolicy(w.db, { terms: bundle.terms, assertions: bundle.assertions, receipts: w.v2.receipts, urls: {} }, "cli")).toThrow("a CFO signature is from a passkey the previous version does not pin");
    expect(notaryRequirement(w.db)!.doc.version).toBe("2");
  }, 90_000);

  it("a partner the CFO registered counts only with its own receipt of its enrolment, by the key pinned for it", async () => {
    const w = await partnerWorld();
    const extra = inProcessPartner({ now: () => new Date() });
    const filed = proposePartnerEnrolment(w.db, { partner: { name: "P9", key_id: extra.keys.keyId }, version: "1", currency: "EUR", thresholds: ["200.00"], min_people: "1", max_window_hours: "24" });
    const doc = readPolicyDoc(w.v2.bundle.terms);
    const withP9 = { ...doc.quorum, partners: { ...doc.quorum.partners!, notaries: [...doc.quorum.partners!.notaries, { name: "P9", operator: "psp-x", ...pinOf(extra.keys), tenant: "e".repeat(32), enrolment_sha256: filed.terms_sha256, status: "active" as const }] } };
    // P1's receipt is given (it is still active); P9's is missing, then is P1's own relabelled as P9's.
    await expect(changePolicy(w, withP9, "3", w.partnerReceipts, new Date())).rejects.toThrow("P9 has not recorded its enrolment (no receipt of it is given)");
    const forged = { ...w.partnerReceipts[0]!, key_id: extra.keys.keyId, tenant: "e".repeat(32), enrolment_sha256: filed.terms_sha256 };
    await expect(changePolicy(w, withP9, "4", [...w.partnerReceipts, forged], new Date())).rejects.toThrow("no receipt of it verifies with the key pinned for it");
    expect(notaryRequirement(w.db)!.doc.version).toBe("2");
  }, 90_000);

  it("a database writer cannot remove a partner: without the newest version Purser asks under a policy the owner's notaries left", async () => {
    const w = await partnerWorld();
    w.db.prepare("DELETE FROM notary_policy_links WHERE version = 2").run();
    expect(notaryRequirement(w.db)!.doc.quorum.partners).toBeUndefined();
    useNotaryTransport(w.db, routedAll(w));
    await expect(run(w)).rejects.toThrow("must co-sign these exact terms");
    expect(w.rail.transfers).toEqual([]);
    expect(w.notaries.N1.logs.some((l) => l.code === undefined && l.outcome === "cosigned")).toBe(true); // N1 co-signed, under version 2
  }, 90_000);
});

describe("two people at a partner notary are two passkeys of two people", () => {
  const ORIGIN = "https://partner.invalid", RP_ID = "partner.invalid";
  const sha = (x: Uint8Array | string) => createHash("sha256").update(x).digest();
  const b64 = (x: Uint8Array | string) => Buffer.from(x).toString("base64url");
  /** One person's passkey (a real P-256 key), as an enrolment pins it, and its signature over a hash. */
  function passkey(person: string, id: string) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pin = { credential_id: b64(id), alg: "ES256" as const, spki: publicKey.export({ type: "spki", format: "der" }).toString("base64url"), rp_id: RP_ID, origin: ORIGIN, person };
    const signs = (hash: string) => {
      const client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: approveChallenge(hash), origin: ORIGIN, crossOrigin: false }));
      const auth = Buffer.concat([sha(RP_ID), Buffer.from([5, 0, 0, 0, 1])]);
      return { id: pin.credential_id, rawId: pin.credential_id, type: "public-key" as const, response: { clientDataJSON: b64(client), authenticatorData: b64(auth), signature: b64(sign("sha256", Buffer.concat([auth, sha(client)]), privateKey)) } };
    };
    return { pin, signs };
  }
  const enrolment = (passkeys: object[]) => canonical({
    schema: "kit11.approval-terms/v3", kind: "partner_notary_enrolment", proposal_id: "P-1", expires_at: "2026-12-31T00:00:00.000Z", tenant: "a".repeat(32), version: "1",
    partner: { name: "P1", key_id: "0123456789abcdef" }, passkeys, min_people: "2", bands: ["EUR>200.00"], max_window_hours: "24",
  } as never);
  const anna = passkey("person-1", "credential-one"), bob = passkey("person-2", "credential-two");

  it("reads an enrolment of two keys of two people", () => {
    expect(readPartnerEnrolment(enrolment([anna.pin, bob.pin])).enrolment.passkeys).toHaveLength(2);
  });

  it("refuses one key pinned for two people under two ids, and one credential id written in two ways", () => {
    expect(() => readPartnerEnrolment(enrolment([anna.pin, { ...anna.pin, person: "person-2", credential_id: bob.pin.credential_id }]))).toThrow("the same passkey public key twice");
    // 13 bytes leave spare bits in the last character: another character there decodes to the same id.
    const id = b64("credential-13"), last = id.at(-1)!, other = String.fromCharCode(last.charCodeAt(0) + 1);
    expect(Buffer.from(id.slice(0, -1) + other, "base64url").equals(Buffer.from(id, "base64url"))).toBe(true);
    expect(() => readPartnerEnrolment(enrolment([{ ...anna.pin, credential_id: id }, { ...bob.pin, credential_id: id.slice(0, -1) + other }]))).toThrow("names a passkey twice");
  });

  it("one person's two passkeys are one person, however the name is written", () => {
    const again = passkey(" PERSON-1  (phone)", "credential-three"), hash = "b".repeat(64);
    expect(() => readPartnerEnrolment(enrolment([anna.pin, again.pin]))).toThrow("keys of fewer");
    const pins = [anna.pin, again.pin, bob.pin];
    expect(passkeysApprove(pins, "2", hash, [anna.signs(hash), again.signs(hash)])).toEqual({ ok: false, reason: "needs 2 different people's passkeys, and 1 signed" });
    expect(passkeysApprove(pins, "2", hash, [anna.signs(hash), bob.signs(hash)])).toEqual({ ok: true, people: ["person-1", "person-2"] });
  });
});

describe("the quorum with partners: the CFO, an owner notary and a partner", () => {
  it("pays when the CFO, N1 and P1 sign; the partner is sent only the hash, the band and opaque ids", async () => {
    const w = await partnerWorld();
    useNotaryTransport(w.db, routedAll(w));
    await run(w);
    expect(status(w.db, w.proposalId)).toBe("EXECUTED");
    expect(w.rail.transfers).toHaveLength(1);
    expect(w.partners.P1!.calls.map((c) => c.path)).toEqual(["/v1/partner/cosign"]);
    // Data minimisation: exactly these fields, and nothing of the invoice, the payee, an IBAN, the amount or the company.
    const raw = w.partners.P1!.calls[0]!.body;
    const sent = JSON.parse(raw) as Record<string, unknown> & { assertions: Record<string, unknown>[] };
    expect(Object.keys(sent).sort()).toEqual(["assertions", "band", "expires_at", "hybrid_required", "request_id", "sent_at", "tenant", "terms_sha256", "v"]);
    expect(sent).toMatchObject({ tenant: w.section.notaries[0]!.tenant, terms_sha256: shaOf(w), band: BAND, request_id: w.terms.transfer_request_id });
    for (const a of sent.assertions) { expect(Object.keys(a).sort()).toEqual(["id", "rawId", "response", "type"]); expect(Object.keys(a.response as object).sort()).toEqual(["authenticatorData", "clientDataJSON", "signature"]); }
    const invoice = w.terms as unknown as Record<string, unknown>;
    for (const secret of [w.terms.beneficiary_id, w.terms.amount, "northwind", "Stockline", ...Object.values(invoice).filter((v): v is string => typeof v === "string" && /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(v))]) expect(raw.toLowerCase()).not.toContain(String(secret).toLowerCase());
    expect(raw).not.toMatch(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}\b/); // no IBAN-shaped string
    // The partner's own enrolment holds no payee, no company, no owner notary and no person's name.
    const enrolment = w.enrolments.P1!.terms;
    // The words a person reads, not the key material: a passkey's spki, its credential id and a key id are random encodings
    // that can hold any three letters ("cfo" once did, 14 Dec 2026), so they are left out of the word check.
    const KEY_MATERIAL = new Set(["spki", "credential_id", "key_id"]);
    const readable = JSON.stringify(JSON.parse(enrolment), (k, v) => (KEY_MATERIAL.has(k) ? undefined : v)).toLowerCase();
    expect(readable).toContain("partner_notary_enrolment");
    for (const word of [w.terms.beneficiary_id, "northwind", "payees", "quorum", "cfo"]) expect(readable).not.toContain(word.toLowerCase());
    expect(JSON.stringify(w.partners.P1!.logs)).not.toContain(w.terms.beneficiary_id);
  }, 90_000);

  it("one operator with two keys counts once: bank-a's P1 and P2 are one operator, and the tier needs two", async () => {
    const w = await partnerWorld({ partners: [{ name: "P1", operator: "bank-a" }, { name: "P2", operator: "bank-a" }, { name: "P3", operator: "psp-b" }], tier: { above: "200.00", k: "2" } });
    await ownersOnly(w);
    storePartner(w, partnerSig(w, "P1"));
    storePartner(w, partnerSig(w, "P2"));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("only bank-a did");
    useNotaryTransport(w.db, routedAll(w, new Set(["P3"])));
    await expect(run(w)).rejects.toThrow("only bank-a did");
    expect(w.rail.transfers).toEqual([]);
    useNotaryTransport(w.db, routedAll(w));
    await run(w);
    expect(w.rail.transfers).toHaveLength(1);
    expect(w.partners.P3!.calls).toHaveLength(1);
  }, 120_000);

  it("a partner co-signature over other terms, another band or another tenant does not count; the partner refuses one cent itself", async () => {
    const w = await partnerWorld();
    await ownersOnly(w);
    const oneCent = termsHash({ ...(w.terms as unknown as Terms), amount: "240.01" });
    storePartner(w, partnerSig(w, "P1", { terms_sha256: oneCent }));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("the partner co-signed other terms");
    w.db.exec("DELETE FROM notary_partner_cosignatures");
    storePartner(w, partnerSig(w, "P1", { band: "EUR>5000.00" }));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("this amount is in EUR>200.00");
    w.db.exec("DELETE FROM notary_partner_cosignatures");
    storePartner(w, partnerSig(w, "P1", { tenant: "0".repeat(32) })); // the same partner key, for another company
    expect(notaryRefusal(w.db, w.proposalId)).toContain("for another tenant");
    // The partner's own check: the CFO signed 240.00, the request names the hash of 240.01.
    const assertions = (w.db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = ? AND outcome = 'APPROVED'").all(w.proposalId) as { assertion_json: string }[]).map((r) => JSON.parse(r.assertion_json) as { id: string; rawId: string; type: string; response: Record<string, string> });
    const minimal = assertions.map((a) => ({ id: a.id, rawId: a.rawId, type: a.type, response: { clientDataJSON: a.response.clientDataJSON!, authenticatorData: a.response.authenticatorData!, signature: a.response.signature! } }));
    const r = partnerCosign(w.partners.P1!.deps, { v: "purser.notary.partner-cosign/v2", hybrid_required: false, tenant: w.section.notaries[0]!.tenant, terms_sha256: oneCent, request_id: w.terms.transfer_request_id, band: BAND, expires_at: w.terms.expires_at, sent_at: new Date().toISOString(), assertions: minimal });
    expect(r).toMatchObject({ ok: false, code: "not_approved" });
    expect(w.rail.transfers).toEqual([]);
  }, 90_000);

  it("after the partner threshold moved, a co-signature under the band an earlier verified version pinned is old, not forged; a band no version pinned, or a broken signature, is forged (sentinel-notary)", async () => {
    const w = await partnerWorld();
    const doc = readPolicyDoc(w.v2.bundle.terms);
    const moved = { ...doc.quorum, partners: { ...doc.quorum.partners!, tiers: doc.quorum.partners!.tiers.map((t) => ({ ...t, above: "150.00" })) } };
    await changePolicy(w, moved, "3", w.partnerReceipts, new Date(Date.now() - 3_600_000));
    await ownersOnly(w);
    const old = partnerSig(w, "P1"); // under version 2's band, EUR>200.00
    storePartner(w, old);
    expect(notaryRefusalDetail(w.db, w.proposalId)).toMatchObject({ check: "notary_unsigned", reason: expect.stringContaining("an earlier version of the notary policy") });
    w.db.exec("DELETE FROM notary_partner_cosignatures");
    storePartner(w, partnerSig(w, "P1", { band: "EUR>999.00" }));
    expect(notaryRefusalDetail(w.db, w.proposalId)?.check).toBe("notary_tampered");
    w.db.exec("DELETE FROM notary_partner_cosignatures");
    storePartner(w, { ...old, ed25519: old.ed25519.slice(0, -4) + (old.ed25519.endsWith("AAAA") ? "BBBB" : "AAAA") });
    expect(notaryRefusalDetail(w.db, w.proposalId)?.check).toBe("notary_tampered");
  }, 90_000);

  it("a revoked partner counts for nothing, and can never come back", async () => {
    const w = await partnerWorld();
    const doc = readPolicyDoc(w.v2.bundle.terms);
    const revoked = { ...doc.quorum, partners: { ...doc.quorum.partners!, notaries: doc.quorum.partners!.notaries.map((n) => ({ ...n, status: "revoked" as const })) } };
    await changePolicy(w, revoked, "3", [], new Date(Date.now() - 3_600_000));
    expect(notaryRequirement(w.db)!.partners).toEqual([]);
    await ownersOnly(w);
    const old = partnerSig(w, "P1");
    storePartner(w, old);
    // Refused, but a since revoked partner's own valid co-signature is old, not forged (sentinel-notary): no tamper alarm.
    expect(notaryRefusalDetail(w.db, w.proposalId)).toMatchObject({ check: "notary_unsigned", reason: expect.stringContaining("P1 is no longer an active partner (revoked since)") });
    // One whose signature does not verify, from that revoked key: forged.
    w.db.exec("DELETE FROM notary_partner_cosignatures");
    storePartner(w, { ...old, ed25519: old.ed25519.slice(0, -4) + (old.ed25519.endsWith("AAAA") ? "BBBB" : "AAAA") });
    expect(notaryRefusalDetail(w.db, w.proposalId)).toMatchObject({ check: "notary_tampered", reason: expect.stringContaining("does not register as an active partner (unknown or revoked)") });
    w.db.exec("DELETE FROM notary_partner_cosignatures");
    storePartner(w, old);
    useNotaryTransport(w.db, routedAll(w));
    await expect(run(w)).rejects.toThrow(PARTNER_LIVENESS);
    expect(w.rail.transfers).toEqual([]);
    expect(w.partners.P1!.calls).toEqual([]); // a revoked partner is not even asked
    // Version 4 lists P1 active again, signed by the CFO and recorded by the owner's notaries: refused at adoption.
    await expect(changePolicy(w, { ...doc.quorum }, "4", w.partnerReceipts, new Date())).rejects.toThrow("was revoked in an earlier version and can never come back");
    // The key log shows the registration and the revocation.
    const log = notaryRequirement(w.db)!.keyLog!;
    expect(log.entries.filter((e) => e.role === "partner").map((e) => e.event)).toEqual(["register", "revoke"]);
  }, 120_000);

  it("a key in its cooling-off counts for nothing, and neither does what it co-signed then", async () => {
    const w = await partnerWorld({ registeredHoursAgo: 1 });
    const p = notaryRequirement(w.db)!.partners[0]!;
    expect(Date.parse(p.counts_from) - Date.now()).toBeGreaterThan(70 * 3_600_000);
    await ownersOnly(w);
    storePartner(w, partnerSig(w, "P1"));
    expect(notaryRefusal(w.db, w.proposalId)).toContain("in its cooling-off until");
    useNotaryTransport(w.db, routedAll(w));
    await expect(run(w)).rejects.toThrow("cooling-off");
    expect(w.partners.P1!.calls).toEqual([]);
    expect(w.rail.transfers).toEqual([]);
    // After the cooling-off, a co-signature made during it still does not count.
    const later = new Date(Date.parse(p.counts_from) + 60_000);
    expect(notaryRefusal(w.db, w.proposalId, later)).toContain("co-signed during its cooling-off");
  }, 90_000);

  it("partners down: the payment waits, the owner's notaries alone never pay it; the same approval pays once a partner answers", async () => {
    const w = await partnerWorld();
    useNotaryTransport(w.db, routedAll(w, new Set(["P1"])));
    await expect(run(w)).rejects.toThrow(PARTNER_LIVENESS);
    expect(w.rail.transfers).toEqual([]);
    expect(status(w.db, w.proposalId)).toBe("APPROVED");
    expect(w.notaries.N1.calls).toHaveLength(1);
    useNotaryTransport(w.db, routedAll(w));
    await run(w);
    expect(w.rail.transfers).toHaveLength(1);
  }, 90_000);

  it("below the partner threshold nothing changes: CFO and N1 pay, no partner is asked", async () => {
    const w = await partnerWorld({ tier: { above: "1000.00", k: "1" } });
    useNotaryTransport(w.db, routedAll(w));
    await run(w);
    expect(w.rail.transfers).toHaveLength(1);
    expect(w.partners.P1!.calls).toEqual([]);
  }, 90_000);
});

describe("strict documents and roles", () => {
  it("a partner section is refused when a tier asks more operators than it names, starts below the owners, or a partner is the owner's", async () => {
    const w = await partnerWorld({ partners: [{ name: "P1", operator: "bank-a" }, { name: "P2", operator: "bank-a" }] });
    const doc = readPolicyDoc(w.v2.bundle.terms);
    const bad = (partners: object) => JSON.stringify({ ...doc, quorum: { ...doc.quorum, partners: { ...doc.quorum.partners!, ...partners } } });
    expect(() => readPolicyDoc(bad({ tiers: [{ above: "200.00", k: "2", from: ["P1", "P2"] }] }))).toThrow("more distinct operators");
    expect(() => readPolicyDoc(bad({ tiers: [{ above: "50.00", k: "1", from: ["P1"] }] }))).toThrow("below the owner notaries' first tier");
    expect(() => readPolicyDoc(bad({ notaries: doc.quorum.partners!.notaries.map((n) => ({ ...n, operator: "owner" })) }))).toThrow("someone other than the owner");
    expect(() => readPolicyDoc(bad({ cooling_off_hours: "12" }))).toThrow("24 to 720");
    // The owner's notaries read the same document (canonical form), and refuse the same.
    const canon = (o: unknown): string => (o === null || typeof o !== "object" ? JSON.stringify(o) : Array.isArray(o) ? `[${o.map(canon).join(",")}]` : `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon((o as Record<string, unknown>)[k])}`).join(",")}}`);
    expect(() => readEnrolment(canon(JSON.parse(bad({ tiers: [{ above: "200.00", k: "2", from: ["P1", "P2"] }] }))))).toThrow("more distinct operators");
    expect(readEnrolment(w.v2.bundle.terms).enrolment.quorum.partners!.notaries).toHaveLength(2);
  }, 90_000);

  it("a partner notary serves the partner routes only, and an owner notary never the partner's", async () => {
    const owner = inProcessNotary();
    const partner = inProcessPartner({ now: () => new Date() });
    expect(partner.handle("POST", "/v1/notarize", "{}", "t").status).toBe(404);
    expect(partner.handle("POST", "/v1/enrol", "{}", "t").status).toBe(404);
    expect(owner.handle("POST", "/v1/partner/cosign", "{}", "t").status).toBe(404);
    expect(partner.handle("GET", "/healthz", null, "t").body).toMatchObject({ ok: true, role: "partner" });
  });
});

describe("the notary-key log (RFC 9162, from the verified chain)", () => {
  it("logs every notary key registered, a partner checks its own with an inclusion proof, and the log is the chain's", async () => {
    const w = await partnerWorld();
    const s = notaryRequirement(w.db)!;
    const log = s.keyLog!;
    expect(log.entries.map((e) => `${e.event} ${e.name} ${e.role} v${e.policy_version}`)).toEqual(["register N1 owner v1", "register N2 owner v1", "register N3 owner v1", "register P1 partner v2"]);
    expect(log.entries[3]).toMatchObject({ operator: "bank-a", key_id: w.partners.P1!.keys.keyId, counts_from: s.partners[0]!.counts_from, policy_sha256: s.policySha256 });
    expect(JSON.stringify(log.entries)).not.toContain(w.section.notaries[0]!.tenant); // a tenant reference is that partner's alone
    const proof = notaryKeyProof(log, w.partners.P1!.keys.keyId)!;
    expect(verifyInclusion(proof.seq, proof.size, proof.leaf, proof.proof, proof.root)).toBe(true);
    expect(verifyInclusion(proof.seq, proof.size, proof.leaf, proof.proof, "0".repeat(64))).toBe(false);
    expect(URLS.N1).toBeTruthy();
    // Purser's own partner message is the notary's, byte for byte.
    const c = partnerSig(w, "P1");
    expect(Buffer.from(purserPartnerMessage(c)).equals(Buffer.from(partnerMessage(c)))).toBe(true);
  }, 90_000);
});
