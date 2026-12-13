// Agent passports, spend requests, agent-to-agent receipts and Know Your Agent cards (src/agentpass/passport.ts).
// Every refusal is tested, not only the success (money-path review, 12 Dec: a self-signed passport, receipt or card;
// a passkey the company did not enrol; the approval tag; expiry by a millisecond; another payee or amount; a second
// claim; equality at each limit; an invalid clock; callbacks that throw).
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { challengeFor, verifyStoredSignature } from "../src/passkey/storedSignature.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { checkSpend, memoryReserver, issueReceipt, kyaCard, passportChallenge, passportSha256, sealPassport, signSpend, verifyKya, verifyPassport, verifyReceipt, type PassportBody, type SpendRequest, type Trust } from "../src/agentpass/passport.js";

const ORIGIN = "https://app.purser.example", RP = "app.purser.example";
const now = new Date("2026-12-12T12:00:00.000Z");
const company = compositeSigner(new Uint8Array(32).fill(1));
const other = compositeSigner(new Uint8Array(32).fill(9));
const agent = compositeSigner(new Uint8Array(32).fill(2));
const pub = (s: typeof company) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
const coseOf = (a: FakeAuthenticator) => Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(a.publicJwk.x, "base64url")], [-3, Buffer.from(a.publicJwk.y, "base64url")]]) as never)).toString("base64url");
const cfo = new FakeAuthenticator(), rogue = new FakeAuthenticator();
const pinned = (a: FakeAuthenticator) => ({ credential_id: a.credentialId, public_key: coseOf(a), rp_id: RP, origin: ORIGIN });
const trust: Trust = { companyKeys: [pub(company)], cfoKeys: [pinned(cfo)] };
let counter = 0;

const body = (over: Partial<PassportBody["mandate"]> = {}, who: FakeAuthenticator = cfo, key = company): PassportBody => ({
  schema: "purser.agent-passport/v1", passport_id: "ap_sourcing0001",
  company: { name: "Northwind Outdoor B.V. (test)", key: pub(key) },
  agent: { id: "sourcing", name: "Sourcing agent", key: pub(agent) },
  mandate: { currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_from: "2026-12-01T00:00:00.000Z", valid_until: "2027-01-01T00:00:00.000Z", ...over },
  over_mandate: { ask: "cfo", url: "https://app.purser.example/approve" },
  cfo: { name: "CFO", credential_id: who.credentialId },
  issued_at: "2026-12-01T09:00:00.000Z",
});
const signs = (b: PassportBody, who = cfo, challenge = passportChallenge(passportSha256(b))) => who.sign({ challenge, origin: ORIGIN, rpId: RP, counter: ++counter });
const issue = (b = body(), who = cfo, key = company) => sealPassport(b, key, signs(b, who));
const req = (p: { body: PassportBody }, over: Partial<SpendRequest> = {}): SpendRequest => ({ schema: "purser.agent-spend/v1", passport_sha256: passportSha256(p.body), nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier_7", amount_cents: 12_000, currency: "EUR", at: now.toISOString(), ...over });
const ctx = (r: SpendRequest, o: Record<string, unknown> = {}) => ({ now, trust, expect: { payee: r.payee, amount_cents: r.amount_cents, currency: r.currency }, reserve: memoryReserver(), ...o }) as Parameters<typeof checkSpend>[3];

describe("an agent passport", () => {
  it("verifies against the company's published keys and its enrolled CFO passkey", async () => {
    const p = issue();
    expect(verifyPassport(p, { now, trust })).toMatchObject({ ok: true, sha256: passportSha256(p.body) });
  });

  it("refuses with nothing trusted given, and a fully self-signed passport (own company key, own passkey)", async () => {
    const p = issue();
    expect(verifyPassport(p, { now, trust: { companyKeys: [], cfoKeys: [pinned(cfo)] } })).toMatchObject({ ok: false, code: "no_company_trust" });
    expect(verifyPassport(p, { now, trust: { companyKeys: [pub(company)], cfoKeys: [] } })).toMatchObject({ ok: false, code: "no_cfo_trust" });
    const forged = issue(body({}, rogue, other), rogue, other);
    expect(verifyPassport(forged, { now, trust })).toMatchObject({ ok: false, code: "company_not_trusted" });
  });

  it("refuses a passport sealed by the real company key that names a passkey the company did not enrol, or a revoked one", async () => {
    const own = issue(body({}, rogue), rogue);
    expect(verifyPassport(own, { now, trust })).toMatchObject({ ok: false, code: "cfo_not_trusted" });
    const p = issue();
    expect(verifyPassport(p, { now, trust: { companyKeys: [pub(company)], cfoKeys: [pinned(rogue)] } })).toMatchObject({ ok: false, code: "cfo_not_trusted" });
  });

  it("refuses one changed cent, a downgrade, the CFO's signature over another passport", async () => {
    const p = issue();
    const cent = structuredClone(p); cent.body.mandate.per_payment_cents += 1;
    expect(verifyPassport(cent, { now, trust })).toMatchObject({ ok: false, code: "company_bad_ed25519" });
    const down = structuredClone(p); down.company_signature.ml_dsa_65 = "";
    expect(verifyPassport(down, { now, trust })).toMatchObject({ ok: false });
    const b2 = body({ per_payment_cents: 90_000 }), other2 = issue(b2);
    expect(verifyPassport({ ...p, cfo_signature: other2.cfo_signature }, { now, trust })).toMatchObject({ ok: false, code: "cfo_signature" });
  });

  it("the passport tag is its own: an approval-tag assertion over the passport is refused, and a passport assertion is no approval", async () => {
    const b = body();
    const approvalTag = sealPassport(b, company, signs(b, cfo, challengeFor(passportSha256(b))));
    expect(verifyPassport(approvalTag, { now, trust })).toMatchObject({ ok: false, code: "cfo_signature" });
    const p = issue();
    expect(verifyStoredSignature(p.cfo_signature as unknown as Parameters<typeof verifyStoredSignature>[0], passportSha256(p.body), pinned(cfo))).toMatchObject({ ok: false });
  });

  it("refuses a trusted CFO key bound to another site, and a browser-confirmed (SPC, payment.get) assertion", async () => {
    const p = issue();
    expect(verifyPassport(p, { now, trust: { companyKeys: [pub(company)], cfoKeys: [{ ...pinned(cfo), rp_id: "evil.example" }] } })).toMatchObject({ ok: false, code: "cfo_signature" });
    expect(verifyPassport(p, { now, trust: { companyKeys: [pub(company)], cfoKeys: [{ ...pinned(cfo), origin: "https://evil.example" }] } })).toMatchObject({ ok: false, code: "cfo_signature" });
    const b = body(), spc = sealPassport(b, company, cfo.sign({ challenge: passportChallenge(passportSha256(b)), origin: ORIGIN, rpId: RP, counter: ++counter, type: "payment.get" }));
    expect(verifyPassport(spc, { now, trust })).toMatchObject({ ok: false, code: "cfo_signature" });
    expect(() => passportChallenge("nothex")).toThrow();
  });

  it("refuses every passport when the approval challenge v1 is switched off (crypto-agility, fail closed)", async () => {
    const p = issue(), was = process.env.PURSER_CRYPTO_DISABLE;
    process.env.PURSER_CRYPTO_DISABLE = "challenge-version:v1";
    try { expect(verifyPassport(p, { now, trust })).toMatchObject({ ok: false, code: "challenge_off" }); }
    finally { if (was === undefined) delete process.env.PURSER_CRYPTO_DISABLE; else process.env.PURSER_CRYPTO_DISABLE = was; }
    expect(verifyPassport(p, { now, trust })).toMatchObject({ ok: true });
  });

  it("refuses not yet valid, expired (to the millisecond), revoked, a revocation list that throws, an invalid clock", async () => {
    const p = issue();
    expect(verifyPassport(p, { now: new Date("2026-11-30T23:59:59.999Z"), trust })).toMatchObject({ ok: false, code: "not_yet_valid" });
    expect(verifyPassport(p, { now: new Date("2027-01-01T00:00:00.000Z"), trust })).toMatchObject({ ok: false, code: "expired" });
    expect(verifyPassport(p, { now: new Date("2027-01-01T00:00:00.001Z"), trust })).toMatchObject({ ok: false, code: "expired" });
    expect(verifyPassport(p, { now, trust, revoked: (id) => id === "ap_sourcing0001" })).toMatchObject({ ok: false, code: "revoked" });
    expect(verifyPassport(p, { now, trust, revoked: () => { throw new Error("down"); } })).toMatchObject({ ok: false, code: "revoked" });
    expect(verifyPassport(p, { now: new Date("nope"), trust })).toMatchObject({ ok: false, code: "clock" });
  });

  it("refuses a body that does not add up or cannot be read: second-precision or impossible times, extra fields, limits out of order", async () => {
    expect(() => issue(body({ per_payment_cents: 200_000 }))).toThrow(/per_payment_cents is above per_day_cents/);
    expect(() => issue(body({ valid_until: "2027-01-01T00:00:00Z" }))).toThrow();
    expect(() => issue(body({ valid_until: "2027-02-30T00:00:00.000Z" }))).toThrow(/not a real time/);
    const p = issue();
    expect(verifyPassport({ ...p, body: { ...p.body, extra: 1 } }, { now, trust })).toMatchObject({ ok: false, code: "malformed" });
    expect(verifyPassport({ ...p, cfo_signature: { id: "x" } }, { now, trust })).toMatchObject({ ok: false, code: "malformed" });
    expect(verifyPassport("not a passport", { now, trust })).toMatchObject({ ok: false, code: "malformed" });
    expect(() => sealPassport(body(), other, signs(body()))).toThrow(/another company key/);
  });
});

describe("a spend request against its passport", () => {
  const pre = (reserve: ReturnType<typeof memoryReserver>, sha: string, cents: number, at = now) => reserve({ passport_sha256: sha, nonce: randomBytes(12).toString("base64url"), amount_cents: cents, at, per_day_cents: 10_000_000, per_month_cents: 10_000_000 });

  it("within the limits, the payee and amount the receiver charges: ok, with the checked charge and what is left", async () => {
    const p = issue(), r = signSpend(req(p), agent), reserve = memoryReserver();
    pre(reserve, passportSha256(p.body), 30_000); pre(reserve, passportSha256(p.body), 70_000, new Date("2026-12-05T10:00:00.000Z"));
    expect(await checkSpend(p, r.request, r.signature, ctx(r.request, { reserve }))).toMatchObject({ ok: true, decision: "within", passport_sha256: passportSha256(p.body), charge: { payee: "acct_supplier_7", amount_cents: 12_000, currency: "EUR", nonce: r.request.nonce }, left_today_cents: 58_000, left_month_cents: 388_000 });
  });

  it("equal to each limit is within; one cent over is needs_cfo, never ok", async () => {
    const p = issue(), sha = passportSha256(p.body);
    const at = signSpend(req(p, { amount_cents: 50_000 }), agent), reserve = memoryReserver();
    pre(reserve, sha, 50_000);
    expect(await checkSpend(p, at.request, at.signature, ctx(at.request, { reserve }))).toMatchObject({ ok: true, left_today_cents: 0 });
    const one = signSpend(req(p, { amount_cents: 50_001 }), agent);
    expect(await checkSpend(p, one.request, one.signature, ctx(one.request))).toMatchObject({ ok: false, code: "needs_cfo", ask: "https://app.purser.example/approve" });
    const r = signSpend(req(p, { amount_cents: 20_000 }), agent), day = memoryReserver();
    pre(day, sha, 80_001);
    expect(await checkSpend(p, r.request, r.signature, ctx(r.request, { reserve: day }))).toMatchObject({ ok: false, code: "needs_cfo", reason: expect.stringMatching(/daily/) });
    const month = memoryReserver();
    for (const d of ["02", "03", "04", "05", "06"]) pre(month, sha, 96_001, new Date(`2026-12-${d}T10:00:00.000Z`));
    expect(await checkSpend(p, r.request, r.signature, ctx(r.request, { reserve: month }))).toMatchObject({ ok: false, code: "needs_cfo", reason: expect.stringMatching(/monthly/) });
  });

  it("one count across receivers and concurrent requests: two that each fit but together do not, the second is needs_cfo", async () => {
    const p = issue(), reserve = memoryReserver();
    const a = signSpend(req(p, { amount_cents: 50_000, payee: "acct_a" }), agent), b = signSpend(req(p, { amount_cents: 50_000, payee: "acct_b" }), agent), c = signSpend(req(p, { amount_cents: 1, payee: "acct_c" }), agent);
    expect(await checkSpend(p, a.request, a.signature, ctx(a.request, { reserve }))).toMatchObject({ ok: true, left_today_cents: 50_000 });
    expect(await checkSpend(p, b.request, b.signature, ctx(b.request, { reserve }))).toMatchObject({ ok: true, left_today_cents: 0 });
    expect(await checkSpend(p, c.request, c.signature, ctx(c.request, { reserve }))).toMatchObject({ ok: false, code: "needs_cfo", reason: expect.stringMatching(/daily/) });
  });

  it("refuses a request that is not this receiver's charge: another payee, amount or currency", async () => {
    const p = issue(), r = signSpend(req(p), agent);
    for (const e of [{ payee: "acct_other", amount_cents: 12_000, currency: "EUR" }, { payee: "acct_supplier_7", amount_cents: 11_999, currency: "EUR" }, { payee: "acct_supplier_7", amount_cents: 12_000, currency: "USD" }])
      expect(await checkSpend(p, r.request, r.signature, ctx(r.request, { expect: e }))).toMatchObject({ ok: false, code: "not_this_charge" });
  });

  it("reserves the nonce once: a second request with it is refused; a counter that throws or answers nonsense refuses", async () => {
    const p = issue(), r = signSpend(req(p), agent), reserve = memoryReserver();
    expect(await checkSpend(p, r.request, r.signature, ctx(r.request, { reserve }))).toMatchObject({ ok: true });
    expect(await checkSpend(p, r.request, r.signature, ctx(r.request, { reserve }))).toMatchObject({ ok: false, code: "replayed" });
    expect(await checkSpend(p, r.request, r.signature, ctx(r.request, { reserve: () => { throw new Error("db"); } }))).toMatchObject({ ok: false, code: "counter_unavailable" });
    for (const bad of [null, { result: "reserved", left_today_cents: -1, left_month_cents: 0 }, { result: "maybe" }])
      expect(await checkSpend(p, r.request, r.signature, ctx(r.request, { reserve: () => bad as never }))).toMatchObject({ ok: false, code: "counter_unavailable" });
  });

  it("refuses: another agent's key, one changed cent, another passport, a stale or future time (the window capped), another currency, unreadable input", async () => {
    const p = issue();
    const fake = signSpend(req(p), other);
    expect(await checkSpend(p, fake.request, fake.signature, ctx(fake.request))).toMatchObject({ ok: false, code: expect.stringMatching(/^request_/) });
    const r = signSpend(req(p), agent);
    const cent = { ...r.request, amount_cents: r.request.amount_cents + 1 };
    expect(await checkSpend(p, cent, r.signature, ctx(cent))).toMatchObject({ ok: false, code: expect.stringMatching(/^request_/) });
    const elsewhere = signSpend(req(p, { passport_sha256: "a".repeat(64) }), agent);
    expect(await checkSpend(p, elsewhere.request, elsewhere.signature, ctx(elsewhere.request))).toMatchObject({ ok: false, code: "other_passport" });
    const old = signSpend(req(p, { at: "2026-12-12T11:54:59.999Z" }), agent), ahead = signSpend(req(p, { at: "2026-12-12T12:05:00.001Z" }), agent);
    expect(await checkSpend(p, old.request, old.signature, ctx(old.request))).toMatchObject({ ok: false, code: "stale" });
    expect(await checkSpend(p, ahead.request, ahead.signature, ctx(ahead.request))).toMatchObject({ ok: false, code: "stale" });
    const hour = signSpend(req(p, { at: "2026-12-12T11:30:00.000Z" }), agent);
    expect(await checkSpend(p, hour.request, hour.signature, ctx(hour.request, { windowMs: 3_600_000 }))).toMatchObject({ ok: false, code: "stale" });
    const usd = signSpend(req(p, { currency: "USD" }), agent);
    expect(await checkSpend(p, usd.request, usd.signature, ctx(usd.request))).toMatchObject({ ok: false, code: "currency" });
    expect(await checkSpend(p, { nope: 1 }, r.signature, ctx(r.request))).toMatchObject({ ok: false, code: "request_malformed" });
    expect(await checkSpend(p, r.request, "sig", ctx(r.request))).toMatchObject({ ok: false, code: "request_signature" });
  });

  it("refuses a payee or category not allowed, a missing category, a revoked passport", async () => {
    const listed = issue(body({ payees_sha256: ["0".repeat(64)] }));
    const r = signSpend(req(listed), agent);
    expect(await checkSpend(listed, r.request, r.signature, ctx(r.request))).toMatchObject({ ok: false, code: "payee_not_allowed" });
    const cat = issue(body({ categories: ["software"] }));
    const c = signSpend(req(cat, { category: "travel" }), agent), none = signSpend(req(cat), agent);
    expect(await checkSpend(cat, c.request, c.signature, ctx(c.request))).toMatchObject({ ok: false, code: "category_not_allowed" });
    expect(await checkSpend(cat, none.request, none.signature, ctx(none.request))).toMatchObject({ ok: false, code: "category_not_allowed" });
    const p = issue(), ok = signSpend(req(p), agent);
    expect(await checkSpend(p, ok.request, ok.signature, ctx(ok.request, { revoked: () => true }))).toMatchObject({ ok: false, code: "revoked" });
  });
});

describe("agent-to-agent receipts and Know Your Agent", () => {
  const receipt = (key = company) => issueReceipt({ schema: "purser.agent-receipt/v1", payer_passport_sha256: "c".repeat(64), payer_agent: "sourcing", payee: "acct_supplier_7", amount_cents: 12_000, currency: "EUR", terms_sha256: "b".repeat(64), payout_id: "po_1", approved_by: "passport", at: now.toISOString() }, key);

  it("a receipt verifies against the paying company's keys; self-signed, one changed cent or no trust is refused", async () => {
    expect(verifyReceipt(receipt(), [pub(company)])).toMatchObject({ ok: true });
    expect(verifyReceipt(receipt(other), [pub(company)])).toMatchObject({ ok: false, code: "company_not_trusted" });
    const r = receipt();
    expect(verifyReceipt({ ...r, body: { ...r.body, amount_cents: 12_001 } }, [pub(company)])).toMatchObject({ ok: false });
    expect(verifyReceipt(r, [])).toMatchObject({ ok: false, code: "no_company_trust" });
  });

  it("a KYA card says who owns the agent, its passport and its record; self-signed, a changed count or a foreign owner is refused", async () => {
    const p = issue();
    const card = kyaCard(p.body, "active", { since: "2026-12-01T00:00:00.000Z", payments: 12, within_passport: 10, cfo_approved: 2, refused: 3, disputes: 0 }, now.toISOString(), company);
    expect(verifyKya(card, [pub(company)])).toMatchObject({ ok: true, body: { owner: { company: "Northwind Outdoor B.V. (test)", company_key_id: company.key_id }, passport: { status: "active", sha256: passportSha256(p.body) } } });
    expect(verifyKya({ ...card, body: { ...card.body, record: { ...card.body.record, refused: 0 } } }, [pub(company)])).toMatchObject({ ok: false });
    const forged = kyaCard(body({}, cfo, other), "active", { since: "2026-12-01T00:00:00.000Z", payments: 0, within_passport: 0, cfo_approved: 0, refused: 0, disputes: 0 }, now.toISOString(), other);
    expect(verifyKya(forged, [pub(company)])).toMatchObject({ ok: false, code: "company_not_trusted" });
    expect(verifyKya({ ...card, body: { ...card.body, owner: { ...card.body.owner, company_key_id: other.key_id } } }, [pub(company)])).toMatchObject({ ok: false, code: "owner_key" });
    expect(verifyKya(card, [])).toMatchObject({ ok: false, code: "no_company_trust" });
    expect(() => kyaCard(p.body, "active", { since: "2026-12-01T00:00:00.000Z", payments: 1, within_passport: 1, cfo_approved: 1, refused: 0, disputes: 0 }, now.toISOString(), company)).toThrow();
  });
});

describe("the Agentic Commerce Protocol allowance (src/agentpass/interop.ts)", () => {
  const session = { checkout_session_id: "csn_test_1", merchant_id: "acct_supplier_7" };
  const acp = (r: SpendRequest) => ({ now, trust, reserve: memoryReserver(), amount_cents: r.amount_cents, currency: r.currency });

  it("checks, reserves and builds in one step, from the checked charge alone: amount, currency, merchant, session; in time", async () => {
    const { acpSpend } = await import("../src/agentpass/interop.js");
    const p = issue(), r = signSpend(req(p, { checkout_session_id: "csn_test_1" }), agent);
    expect(await acpSpend(p, r.request, r.signature, acp(r.request), session)).toEqual({ ok: true, allowance: { reason: "one_time", max_amount: 12_000, currency: "eur", checkout_session_id: "csn_test_1", merchant_id: "acct_supplier_7", expires_at: "2026-12-12T12:15:00.000Z" } });
    const short = issue(body({ valid_until: "2026-12-12T12:05:00.000Z" })), s2 = signSpend(req(short, { checkout_session_id: "csn_test_1" }), agent);
    expect(await acpSpend(short, s2.request, s2.signature, acp(s2.request), session)).toMatchObject({ ok: true, allowance: { expires_at: "2026-12-12T12:05:00.000Z" } });
  });

  it("one reservation, one allowance: the same request again, for another session, or with none signed is refused", async () => {
    const { acpSpend } = await import("../src/agentpass/interop.js");
    const p = issue(), r = signSpend(req(p, { checkout_session_id: "csn_test_1" }), agent), o = acp(r.request);
    expect(await acpSpend(p, r.request, r.signature, o, session)).toMatchObject({ ok: true });
    expect(await acpSpend(p, r.request, r.signature, o, session)).toMatchObject({ ok: false, code: "replayed" });
    expect(await acpSpend(p, r.request, r.signature, o, { ...session, checkout_session_id: "csn_test_2" })).toMatchObject({ ok: false, code: "not_this_charge" });
    const none = signSpend(req(p), agent);
    expect(await acpSpend(p, none.request, none.signature, acp(none.request), session)).toMatchObject({ ok: false, code: "not_this_charge" });
    expect(await acpSpend(p, r.request, r.signature, acp(r.request), { ...session, merchant_id: "acme" })).toMatchObject({ ok: false, code: "not_this_charge" });
    expect(await acpSpend(p, r.request, r.signature, acp(r.request), { nope: 1 })).toMatchObject({ ok: false, code: "session_malformed" });
    // No answer can be handed in, so none can be reused or forged: the old answer-taking function is gone.
    expect((await import("../src/agentpass/interop.js") as Record<string, unknown>).acpAllowance).toBeUndefined();
  });

  it("over the passport there is no allowance: needs_cfo, with where to ask", async () => {
    const { acpSpend } = await import("../src/agentpass/interop.js");
    const p = issue(), big = signSpend(req(p, { amount_cents: 50_001, checkout_session_id: "csn_test_1" }), agent);
    expect(await acpSpend(p, big.request, big.signature, acp(big.request), session)).toMatchObject({ ok: false, code: "needs_cfo", ask: "https://app.purser.example/approve" });
  });
});

describe("AP2's open mandate, in Purser's view (src/agentpass/interop.ts)", () => {
  it("names the passport's limits as constraints, the agent's key as cnf, the CFO's passkey as the user's authorization", async () => {
    const { ap2OpenMandateView } = await import("../src/agentpass/ap2View.js");
    const p = issue();
    const v = ap2OpenMandateView(p);
    expect(v).toMatchObject({ mandate: "open", mode: "human_not_present", cnf: { key_id: agent.key_id }, constraints: { currency: "EUR", per_payment_minor: 50_000, per_day_minor: 100_000, per_month_minor: 500_000 }, user_authorization: { kind: "passkey", credential_id: cfo.credentialId }, iat: p.body.mandate.valid_from, exp: p.body.mandate.valid_until });
  });
});

