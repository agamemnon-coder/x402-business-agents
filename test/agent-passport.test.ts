// Agent passports, spend requests, agent-to-agent receipts and Know Your Agent cards (src/agentpass/passport.ts).
// Every refusal is tested, not only the success: a changed cent, another key, a downgrade, the CFO's signature over
// another passport, a replay, a stale request, another currency, a payee or category not allowed, an expired or
// revoked passport; over a limit the answer is needs_cfo, never within.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { compositeSigner, compositeKeyId } from "../src/crypto/compositeSig.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { checkSpend, issueReceipt, kyaCard, passportSha256, sealPassport, signSpend, verifyKya, verifyPassport, verifyReceipt, type PassportBody, type SpendRequest } from "../src/agentpass/passport.js";

const ORIGIN = "https://app.purser.example", RP = "app.purser.example";
const now = new Date("2026-12-12T12:00:00.000Z");
const company = compositeSigner(new Uint8Array(32).fill(1));
const other = compositeSigner(new Uint8Array(32).fill(9));
const agent = compositeSigner(new Uint8Array(32).fill(2));
const pub = (s: typeof company) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
const cfo = new FakeAuthenticator();
const cose = Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(cfo.publicJwk.x, "base64url")], [-3, Buffer.from(cfo.publicJwk.y, "base64url")]]) as never)).toString("base64url");
let counter = 0;

const body = (over: Partial<PassportBody["mandate"]> = {}): PassportBody => ({
  schema: "purser.agent-passport/v1", passport_id: "ap_sourcing0001",
  company: { name: "Northwind Outdoor B.V. (test)", key: pub(company) },
  agent: { id: "sourcing", name: "Sourcing agent", key: pub(agent) },
  mandate: { currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_from: "2026-12-01T00:00:00.000Z", valid_until: "2027-01-01T00:00:00.000Z", ...over },
  over_mandate: { ask: "cfo", url: "https://app.purser.example/approve" },
  cfo: { name: "CFO", credential_id: cfo.credentialId, public_key: cose, rp_id: RP, origin: ORIGIN },
  issued_at: "2026-12-01T09:00:00.000Z",
});
const cfoSigns = (b: PassportBody) => cfo.sign({ challenge: challengeFor(passportSha256(b)), origin: ORIGIN, rpId: RP, counter: ++counter });
const issue = (b = body()) => sealPassport(b, company, cfoSigns(b));
const req = (p: ReturnType<typeof issue>, over: Partial<SpendRequest> = {}): SpendRequest => ({ schema: "purser.agent-spend/v1", passport_sha256: passportSha256(p.body), nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier_7", amount_cents: 12_000, currency: "EUR", at: now.toISOString(), ...over });
const ctx = (o: Partial<Parameters<typeof checkSpend>[3]> = {}) => ({ now, spentTodayCents: 0, spentMonthCents: 0, seen: () => false, ...o });

describe("an agent passport", () => {
  it("verifies: the company's two signatures, the CFO's passkey over its hash, the window", () => {
    const p = issue();
    expect(verifyPassport(p, { now })).toMatchObject({ ok: true, sha256: passportSha256(p.body) });
    expect(verifyPassport(p, { now, pinnedCompanyKey: pub(company) })).toMatchObject({ ok: true });
  });

  it("refuses one changed cent, another company key, a pinned key that differs, a downgrade", () => {
    const p = issue();
    const cent = structuredClone(p); cent.body.mandate.per_payment_cents += 1;
    expect(verifyPassport(cent, { now })).toMatchObject({ ok: false, code: "company_bad_ed25519" });
    expect(verifyPassport(p, { now, pinnedCompanyKey: pub(other) })).toMatchObject({ ok: false, code: "company_not_pinned" });
    const swapped = structuredClone(p); swapped.body.company.key = pub(other);
    expect(verifyPassport(swapped, { now })).toMatchObject({ ok: false });
    const down = structuredClone(p); down.company_signature.ml_dsa_65 = "";
    expect(verifyPassport(down, { now })).toMatchObject({ ok: false });
  });

  it("refuses the CFO's signature over another passport, or none", () => {
    const a = issue(), b = issue(body({ per_payment_cents: 90_000 }));
    const mixed = { ...a, cfo_signature: b.cfo_signature };
    expect(verifyPassport(mixed, { now })).toMatchObject({ ok: false, code: "cfo_signature" });
    expect(verifyPassport({ ...a, cfo_signature: null }, { now })).toMatchObject({ ok: false, code: "cfo_signature" });
  });

  it("refuses a passport not yet valid, expired or revoked, and a body that does not add up", () => {
    const p = issue();
    expect(verifyPassport(p, { now: new Date("2026-11-30T00:00:00Z") })).toMatchObject({ ok: false, code: "not_yet_valid" });
    expect(verifyPassport(p, { now: new Date("2027-01-01T00:00:00Z") })).toMatchObject({ ok: false, code: "expired" });
    expect(verifyPassport(p, { now, revoked: (id) => id === "ap_sourcing0001" })).toMatchObject({ ok: false, code: "revoked" });
    expect(() => issue(body({ per_payment_cents: 200_000 }))).toThrow(/per_payment_cents is above per_day_cents/);
    expect(verifyPassport({ ...p, body: { ...p.body, extra: 1 } }, { now })).toMatchObject({ ok: false, code: "malformed" });
    expect(verifyPassport("not a passport", { now })).toMatchObject({ ok: false, code: "malformed" });
  });

  it("the company cannot seal a passport that names another company key", () => {
    const b = body();
    expect(() => sealPassport(b, other, cfoSigns(b))).toThrow(/another company key/);
  });
});

describe("a spend request against its passport", () => {
  it("within the limits: within, with what is left", () => {
    const p = issue(), r = signSpend(req(p), agent);
    expect(checkSpend(p, r.request, r.signature, ctx({ spentTodayCents: 30_000, spentMonthCents: 100_000 }))).toEqual({ ok: true, decision: "within", passport_sha256: passportSha256(p.body), left_today_cents: 58_000, left_month_cents: 388_000 });
  });

  it("over a limit: needs_cfo (one payment, the day, the month), never within", () => {
    const p = issue();
    const one = signSpend(req(p, { amount_cents: 50_001 }), agent);
    expect(checkSpend(p, one.request, one.signature, ctx())).toMatchObject({ ok: true, decision: "needs_cfo", why: /one payment/ });
    const day = signSpend(req(p, { amount_cents: 20_000 }), agent);
    expect(checkSpend(p, day.request, day.signature, ctx({ spentTodayCents: 80_001 }))).toMatchObject({ decision: "needs_cfo", why: /daily/ });
    expect(checkSpend(p, day.request, day.signature, ctx({ spentTodayCents: 0, spentMonthCents: 480_001 }))).toMatchObject({ decision: "needs_cfo", why: /monthly/ });
  });

  it("refuses: another agent's key, one changed cent, another passport, a replay, a stale time, another currency", () => {
    const p = issue();
    const fake = signSpend(req(p), other);
    expect(checkSpend(p, fake.request, fake.signature, ctx())).toMatchObject({ ok: false, code: expect.stringMatching(/^request_/) });
    const r = signSpend(req(p), agent);
    expect(checkSpend(p, { ...r.request, amount_cents: r.request.amount_cents + 1 }, r.signature, ctx())).toMatchObject({ ok: false, code: expect.stringMatching(/^request_/) });
    const elsewhere = signSpend(req(p, { passport_sha256: "a".repeat(64) }), agent);
    expect(checkSpend(p, elsewhere.request, elsewhere.signature, ctx())).toMatchObject({ ok: false, code: "other_passport" });
    expect(checkSpend(p, r.request, r.signature, ctx({ seen: () => true }))).toMatchObject({ ok: false, code: "replayed" });
    const old = signSpend(req(p, { at: "2026-12-12T11:50:00.000Z" }), agent);
    expect(checkSpend(p, old.request, old.signature, ctx())).toMatchObject({ ok: false, code: "stale" });
    const usd = signSpend(req(p, { currency: "USD" }), agent);
    expect(checkSpend(p, usd.request, usd.signature, ctx())).toMatchObject({ ok: false, code: "currency" });
  });

  it("refuses a payee or a category the passport does not allow; a passport that fails refuses every request", () => {
    const listed = issue(body({ payees_sha256: ["0".repeat(64)], categories: ["software"] }));
    const r = signSpend(req(listed, { category: "software" }), agent);
    expect(checkSpend(listed, r.request, r.signature, ctx())).toMatchObject({ ok: false, code: "payee_not_allowed" });
    const cat = issue(body({ categories: ["software"] }));
    const c = signSpend(req(cat, { category: "travel" }), agent);
    expect(checkSpend(cat, c.request, c.signature, ctx())).toMatchObject({ ok: false, code: "category_not_allowed" });
    const p = issue(), ok = signSpend(req(p), agent);
    expect(checkSpend(p, ok.request, ok.signature, ctx({ revoked: () => true }))).toMatchObject({ ok: false, code: "revoked" });
    expect(checkSpend(p, ok.request, ok.signature, ctx({ spentTodayCents: -1 }))).toMatchObject({ ok: false, code: "spent_unknown" });
  });
});

describe("agent-to-agent receipts and Know Your Agent", () => {
  it("a receipt verifies for both sides; one changed cent or another key is refused", () => {
    const p = issue();
    const r = issueReceipt({ schema: "purser.agent-receipt/v1", payer_passport_sha256: passportSha256(p.body), payer_agent: "sourcing", payee: "acct_supplier_7", amount_cents: 12_000, currency: "EUR", terms_sha256: "b".repeat(64), payout_id: "po_1", approved_by: "passport", at: now.toISOString() }, company);
    expect(verifyReceipt(r, pub(company))).toMatchObject({ ok: true });
    expect(verifyReceipt({ ...r, body: { ...r.body, amount_cents: 12_001 } })).toMatchObject({ ok: false });
    expect(verifyReceipt(r, pub(other))).toMatchObject({ ok: false, code: "not_pinned" });
  });

  it("a KYA card says who owns the agent, its passport and its record; a changed count is refused", () => {
    const p = issue(), v = verifyPassport(p, { now });
    if (!v.ok) throw new Error(v.reason);
    const card = kyaCard({ body: v.body, sha256: v.sha256 }, "active", { since: "2026-12-01T00:00:00.000Z", payments: 12, within_passport: 10, cfo_approved: 2, refused: 3, disputes: 0 }, now.toISOString(), company);
    expect(verifyKya(card, pub(company))).toMatchObject({ ok: true, body: { owner: { company: "Northwind Outdoor B.V. (test)", company_key_id: compositeKeyId(company) }, passport: { status: "active" } } });
    expect(verifyKya({ ...card, body: { ...card.body, record: { ...card.body.record, disputes: 0, refused: 0 } } })).toMatchObject({ ok: false });
    expect(() => kyaCard({ body: v.body, sha256: v.sha256 }, "active", { since: "2026-12-01T00:00:00.000Z", payments: 1, within_passport: 1, cfo_approved: 1, refused: 0, disputes: 0 }, now.toISOString(), company)).toThrow(/more approved payments/);
  });
});
