// Delegation with attenuation and non-money action scopes (src/agentpass/delegation.ts, 20 Dec 2026).
// Success and refusal: a sub-passport only ever narrower (each widened field refused by name), a broken link, a wrong
// signer, a revoked or expired ancestor, an unregistered link, a chain deeper than the cap; every spend counted against
// every ancestor (a sub-agent never exceeds its parent, nor the CFO's passport); over a limit needs_cfo; no scope ever
// approves a payment; malformed input refused.
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import {
  checkAction, checkChainSpend, checkSpend, chainShas, memoryCounters, passportChallenge, passportSha256, PassportBody as PassportBodySchema, sealPassport,
  signAction, signDelegation, signSpend, subPassportSha256, verifyChain, verifyPassport, widenedField,
  type DelegationStatus, type PassportBody, type SubPassport, type SubPassportBody, type Trust,
} from "../src/agentpass/passport.js";

const ORIGIN = "https://app.purser.example", RP = "app.purser.example";
const now = new Date("2026-12-20T12:00:00.000Z");
const company = compositeSigner(new Uint8Array(32).fill(1));
const root = compositeSigner(new Uint8Array(32).fill(2));
const sub = compositeSigner(new Uint8Array(32).fill(3));
const subsub = compositeSigner(new Uint8Array(32).fill(4));
const rogue = compositeSigner(new Uint8Array(32).fill(5));
const pub = (s: typeof company) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
const coseOf = (a: FakeAuthenticator) => Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(a.publicJwk.x, "base64url")], [-3, Buffer.from(a.publicJwk.y, "base64url")]]) as never)).toString("base64url");
const cfo = new FakeAuthenticator();
const trust: Trust = { companyKeys: [pub(company)], cfoKeys: [{ credential_id: cfo.credentialId, public_key: coseOf(cfo), rp_id: RP, origin: ORIGIN }] };
let counter = 0;
const payeeSha = (p: string) => createHash("sha256").update(p).digest("hex");

const rootBody = (o: Partial<PassportBody> = {}): PassportBody => ({
  schema: "purser.agent-passport/v1", passport_id: "ap_procure00001",
  company: { name: "Northwind Outdoor B.V. (test)", key: pub(company) },
  agent: { id: "procurement", name: "Procurement agent", key: pub(root) },
  mandate: { currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, payees_sha256: [payeeSha("acct_a"), payeeSha("acct_b")], categories: ["office", "travel"], valid_from: "2026-12-01T00:00:00.000Z", valid_until: "2027-01-01T00:00:00.000Z" },
  scopes: ["read:invoices", "propose:payment", "read:suppliers"],
  over_mandate: { ask: "cfo", url: "https://app.purser.example/approve" },
  cfo: { name: "CFO", credential_id: cfo.credentialId },
  issued_at: "2026-12-01T09:00:00.000Z", ...o,
});
const seal = (b: PassportBody) => sealPassport(b, company, cfo.sign({ challenge: passportChallenge(passportSha256(b)), origin: ORIGIN, rpId: RP, counter: ++counter }));
const passport = seal(rootBody());
const rootSha = passportSha256(passport.body);

const subBody = (parentSha: string, depth: number, issuer: typeof root, agent: typeof root, over: Partial<SubPassportBody["mandate"]> = {}, rest: Partial<SubPassportBody> = {}): SubPassportBody => ({
  schema: "purser.agent-delegation/v1", delegation_id: `sp_link${depth}abcdefgh`, root_sha256: rootSha, parent_sha256: parentSha, depth,
  issuer: { agent_id: depth === 1 ? "procurement" : `sub${depth - 1}`, key_id: issuer.key_id },
  agent: { id: `sub${depth}`, name: `Sub-agent ${depth}`, key: pub(agent) },
  mandate: { currency: "EUR", per_payment_cents: 20_000, per_day_cents: 40_000, per_month_cents: 200_000, payees_sha256: [payeeSha("acct_a")], categories: ["office"], valid_from: "2026-12-02T00:00:00.000Z", valid_until: "2026-12-31T00:00:00.000Z", ...over },
  scopes: ["read:invoices"], issued_at: "2026-12-02T00:00:00.000Z", ...rest,
});
const link1 = signDelegation(subBody(rootSha, 1, root, sub), root);
const sha1 = subPassportSha256(link1.body);
const link2 = signDelegation(subBody(sha1, 2, sub, subsub, { per_payment_cents: 15_000, per_day_cents: 30_000, per_month_cents: 100_000 }), sub);
const sha2 = subPassportSha256(link2.body);

const spendBy = (agent: typeof root, passSha: string, amount = 10_000, payee = "acct_a") => signSpend({ schema: "purser.agent-spend/v1", passport_sha256: passSha, nonce: randomBytes(12).toString("base64url"), payee, amount_cents: amount, currency: "EUR", category: "office", at: now.toISOString() }, agent);
const ctx = (s: ReturnType<typeof spendBy>, counters = memoryCounters(), o: Record<string, unknown> = {}) => ({ now, trust, expect: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency }, reserveChain: counters.reserveChain, ...o }) as Parameters<typeof checkChainSpend>[4];

describe("a sub-passport: only ever narrower", () => {
  it("a chain of two links verifies against the CFO's passport", () => {
    const v = verifyChain({ sha256: rootSha, body: passport.body }, [link1, link2], { now });
    expect(v).toMatchObject({ ok: true, root_sha256: rootSha, leaf: { sha256: sha2, agent: { id: "sub2" } } });
    expect(chainShas([link1, link2])).toEqual([sha1, sha2]);
  });

  it("refuses each widened field, by name", () => {
    const parent = { mandate: link1.body.mandate, scopes: link1.body.scopes };
    const cases: [Partial<SubPassportBody["mandate"]>, Partial<SubPassportBody>, string][] = [
      [{ currency: "USD" }, {}, "currency"],
      [{ per_payment_cents: 20_001 }, {}, "per_payment_cents"],
      [{ per_day_cents: 40_001 }, {}, "per_day_cents"],
      [{ per_month_cents: 200_001 }, {}, "per_month_cents"],
      [{ payees_sha256: [payeeSha("acct_a"), payeeSha("acct_b")] }, {}, "payees_sha256"],
      [{ payees_sha256: undefined }, {}, "payees_sha256"],
      [{ categories: ["office", "travel"] }, {}, "categories"],
      [{ categories: undefined }, {}, "categories"],
      [{ valid_from: "2026-12-01T23:59:59.999Z" }, {}, "valid_from"],
      [{ valid_until: "2026-12-31T00:00:00.001Z" }, {}, "valid_until"],
      [{}, { scopes: ["read:invoices", "propose:payment"] }, "scopes"],
    ];
    for (const [m, rest, field] of cases) {
      const b = subBody(sha1, 2, sub, subsub, m, rest);
      if (m.payees_sha256 === undefined && "payees_sha256" in m) delete b.mandate.payees_sha256;
      if (m.categories === undefined && "categories" in m) delete b.mandate.categories;
      expect(widenedField(parent, b), field).toBe(field);
      const l = signDelegation(b, sub);
      expect(verifyChain({ sha256: rootSha, body: passport.body }, [link1, l], { now }), field).toMatchObject({ ok: false, code: "widened", reason: expect.stringContaining(field) });
    }
    // A parent without scopes gives none: a child naming one is wider.
    expect(widenedField({ mandate: link1.body.mandate }, { mandate: link1.body.mandate, scopes: ["read:invoices"] })).toBe("scopes");
    // Equal is not wider.
    expect(widenedField(parent, { mandate: link1.body.mandate, scopes: link1.body.scopes })).toBeNull();
  });

  it("refuses a broken link: another parent, another root, a skipped depth, a link signed by another agent", () => {
    const r = { sha256: rootSha, body: passport.body };
    expect(verifyChain(r, [link2], { now })).toMatchObject({ ok: false, code: "broken_link" });
    expect(verifyChain(r, [link1, signDelegation(subBody(rootSha, 2, sub, subsub), sub)], { now })).toMatchObject({ ok: false, code: "broken_link" });
    expect(verifyChain(r, [link1, signDelegation(subBody(sha1, 2, sub, subsub, {}, { root_sha256: "0".repeat(64) }), sub)], { now })).toMatchObject({ ok: false, code: "broken_link" });
    // Signed by a key that is not the parent agent's (it names the rogue as issuer): refused as not issued by the parent.
    const byRogue = signDelegation(subBody(rootSha, 1, rogue, sub), rogue);
    expect(verifyChain(r, [byRogue], { now })).toMatchObject({ ok: false, code: "broken_link" });
    // Names the parent's key but the rogue signed: the signature is refused.
    const forged = { body: link1.body, parent_signature: rogue.sign("agentDelegation", new TextEncoder().encode("x")) };
    expect(verifyChain(r, [forged], { now })).toMatchObject({ ok: false, code: expect.stringMatching(/^delegation_bad_/) });
    // One cent changed after the parent signed: refused.
    const cent = structuredClone(link1); cent.body.mandate.per_payment_cents -= 1;
    expect(verifyChain(r, [cent], { now })).toMatchObject({ ok: false, code: expect.stringMatching(/^delegation_bad_/) });
    // A spend signature is never a delegation (its own context).
    const spendSig = { body: link1.body, parent_signature: root.sign("agentSpend", new TextEncoder().encode(JSON.stringify(link1.body))) };
    expect(verifyChain(r, [spendSig], { now })).toMatchObject({ ok: false, code: expect.stringMatching(/^delegation_bad_/) });
  });

  it("refuses a chain deeper than the cap, and malformed input", () => {
    const r = { sha256: rootSha, body: passport.body };
    expect(verifyChain(r, [link1, link2, link2, link2], { now })).toMatchObject({ ok: false, code: "too_deep" });
    expect(verifyChain(r, [], { now })).toMatchObject({ ok: false, code: "chain_malformed" });
    expect(verifyChain(r, "nope", { now })).toMatchObject({ ok: false, code: "chain_malformed" });
    expect(verifyChain(r, [{ ...link1, extra: 1 }], { now })).toMatchObject({ ok: false, code: "chain_malformed" });
    expect(verifyChain(r, [link1], { now: new Date(Number.NaN) })).toMatchObject({ ok: false, code: "clock" });
    expect(() => signDelegation({ ...link1.body, depth: 4 } as SubPassportBody, root)).toThrow();
    expect(() => signDelegation(link1.body, sub)).toThrow(/issuer/);
  });

  it("refuses an expired or not yet valid link, a revoked or unregistered one, and fails closed on a throwing callback", () => {
    const r = { sha256: rootSha, body: passport.body };
    expect(verifyChain(r, [link1], { now: new Date("2026-12-31T00:00:00.000Z") })).toMatchObject({ ok: false, code: "expired" });
    expect(verifyChain(r, [link1], { now: new Date("2026-12-01T12:00:00.000Z") })).toMatchObject({ ok: false, code: "not_yet_valid" });
    const status = (m: Record<string, DelegationStatus>) => (sha: string) => m[sha] ?? "unknown";
    expect(verifyChain(r, [link1, link2], { now, delegationStatus: status({ [sha1]: "revoked", [sha2]: "live" }) })).toMatchObject({ ok: false, code: "revoked", reason: expect.stringContaining("link 1") });
    expect(verifyChain(r, [link1, link2], { now, delegationStatus: status({ [sha1]: "live" }) })).toMatchObject({ ok: false, code: "not_registered" });
    expect(verifyChain(r, [link1], { now, delegationStatus: () => { throw new Error("db down"); } })).toMatchObject({ ok: false, code: "revoked" });
    expect(verifyChain(r, [link1, link2], { now, delegationStatus: status({ [sha1]: "live", [sha2]: "live" }) })).toMatchObject({ ok: true });
  });
});

describe("a sub-agent's spend: counted against every ancestor", () => {
  it("within: reserved against the leaf, its parent and the CFO's passport", async () => {
    const counters = memoryCounters();
    const s = spendBy(subsub, sha2, 10_000);
    const a = await checkChainSpend(passport, [link1, link2], s.request, s.signature, ctx(s, counters));
    expect(a).toMatchObject({ ok: true, decision: "within", passport_sha256: sha2, root_sha256: rootSha, chain: [rootSha, sha1, sha2], left_today_cents: 20_000 });
    // A replay of the same request: refused.
    expect(await checkChainSpend(passport, [link1, link2], s.request, s.signature, ctx(s, counters))).toMatchObject({ ok: false, code: "replayed" });
  });

  it("a sub-agent cannot exceed its parent: the parent's own spends and its other sub-agents' share one total", async () => {
    const counters = memoryCounters();
    // The root agent spends 70,000 today on its own passport (checkSpend, the same counters).
    for (const amt of [40_000, 30_000]) {
      const r = spendBy(root, rootSha, amt, "acct_b");
      expect(await checkSpend(passport, r.request, r.signature, { now, trust, expect: { payee: "acct_b", amount_cents: amt, currency: "EUR" }, reserve: counters.reserve })).toMatchObject({ ok: true });
    }
    // The sub-agent's own day (40,000) has room for 20,000, but the root's (100,000) has only 30,000 left after 70,000.
    const s1 = spendBy(sub, sha1, 20_000);
    expect(await checkChainSpend(passport, [link1], s1.request, s1.signature, ctx(s1, counters))).toMatchObject({ ok: true, left_today_cents: 10_000 });
    // 15,000 more fits the sub-agent's own day (20,000 left) but not the root's (10,000 left): needs the CFO.
    const s2 = spendBy(sub, sha1, 15_000);
    expect(await checkChainSpend(passport, [link1], s2.request, s2.signature, ctx(s2, counters))).toMatchObject({ ok: false, code: "needs_cfo", ask: "https://app.purser.example/approve", request_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    // The sub-sub-agent's spends count against sub1 too: after two of 15,000 (sub2 at its 30,000), sub1 has 10,000 left
    // of its 40,000, so sub1's own 15,000 (within its 20,000 per payment) needs the CFO.
    const c2 = memoryCounters();
    const x1 = spendBy(subsub, sha2, 15_000), x2 = spendBy(subsub, sha2, 15_000), x3 = spendBy(sub, sha1, 15_000), x4 = spendBy(subsub, sha2, 1);
    expect(await checkChainSpend(passport, [link1, link2], x1.request, x1.signature, ctx(x1, c2))).toMatchObject({ ok: true });
    expect(await checkChainSpend(passport, [link1, link2], x2.request, x2.signature, ctx(x2, c2))).toMatchObject({ ok: true, left_today_cents: 0 });
    expect(await checkChainSpend(passport, [link1], x3.request, x3.signature, ctx(x3, c2))).toMatchObject({ ok: false, code: "needs_cfo", reason: expect.stringMatching(/daily/) });
    expect(await checkChainSpend(passport, [link1, link2], x4.request, x4.signature, ctx(x4, c2))).toMatchObject({ ok: false, code: "needs_cfo" });
  });

  it("over the leaf's limit for one payment: needs_cfo; approved by the CFO for exactly this request: its nonce under the leaf", async () => {
    const s = spendBy(subsub, sha2, 15_001);
    expect(await checkChainSpend(passport, [link1, link2], s.request, s.signature, ctx(s))).toMatchObject({ ok: false, code: "needs_cfo", reason: expect.stringMatching(/one payment/) });
    const asked: string[] = [], nonces: string[] = [];
    const cfoApproved = { approved: (_r: string, p: string) => { asked.push(p); return true; }, reserveNonce: (r: { passport_sha256: string }) => { nonces.push(r.passport_sha256); return "reserved" as const; } };
    expect(await checkChainSpend(passport, [link1, link2], s.request, s.signature, ctx(s, memoryCounters(), { cfoApproved }))).toMatchObject({ ok: true, decision: "cfo_approved" });
    expect(asked).toEqual([rootSha]);
    expect(nonces).toEqual([sha2]);
  });

  it("refuses: a revoked ancestor, the root's own revocation, another passport, the parent's key signing, a payee or category the leaf lacks, a broken counter", async () => {
    const s = spendBy(subsub, sha2);
    expect(await checkChainSpend(passport, [link1, link2], s.request, s.signature, ctx(s, memoryCounters(), { delegationStatus: (x: string) => (x === sha1 ? "revoked" : "live") }))).toMatchObject({ ok: false, code: "revoked" });
    expect(await checkChainSpend(passport, [link1, link2], s.request, s.signature, ctx(s, memoryCounters(), { revoked: () => true }))).toMatchObject({ ok: false, code: "revoked" });
    const other = spendBy(subsub, sha1);
    expect(await checkChainSpend(passport, [link1, link2], other.request, other.signature, ctx(other))).toMatchObject({ ok: false, code: "other_passport" });
    const byParent = spendBy(sub, sha2);
    expect(await checkChainSpend(passport, [link1, link2], byParent.request, byParent.signature, ctx(byParent))).toMatchObject({ ok: false, code: expect.stringMatching(/^request_bad_/) });
    const payeeB = spendBy(subsub, sha2, 10_000, "acct_b");
    expect(await checkChainSpend(passport, [link1, link2], payeeB.request, payeeB.signature, ctx(payeeB))).toMatchObject({ ok: false, code: "payee_not_allowed" });
    expect(await checkChainSpend(passport, [link1, link2], s.request, s.signature, ctx(s, memoryCounters(), { reserveChain: () => { throw new Error("down"); } }))).toMatchObject({ ok: false, code: "counter_unavailable" });
    expect(await checkChainSpend(passport, undefined, s.request, s.signature, ctx(s))).toMatchObject({ ok: false, code: "chain_malformed" });
    expect(await checkChainSpend(passport, [link1, link2], { junk: 1 }, s.signature, ctx(s))).toMatchObject({ ok: false, code: "request_malformed" });
  });

  it("a delegation, action or status signature by the agent's key is never a spend signature", async () => {
    const { canonicalJson } = await import("../src/lib/canonicalJson.js");
    const s = spendBy(subsub, sha2);
    for (const purpose of ["agentDelegation", "agentAction", "agentStatusList", "agentStatusEntry"] as const) {
      const sig = subsub.sign(purpose, new TextEncoder().encode(canonicalJson(s.request)));
      expect(await checkChainSpend(passport, [link1, link2], s.request, sig, ctx(s)), purpose).toMatchObject({ ok: false, code: expect.stringMatching(/^request_bad_/) });
      const r = spendBy(root, rootSha);
      const rs = root.sign(purpose, new TextEncoder().encode(canonicalJson(r.request)));
      expect(await checkSpend(passport, r.request, rs, { now, trust, expect: { payee: r.request.payee, amount_cents: r.request.amount_cents, currency: "EUR" }, reserve: memoryCounters().reserve }), purpose).toMatchObject({ ok: false, code: expect.stringMatching(/^request_bad_/) });
    }
    // And a spend signature is never an action.
    const a = signAction({ schema: "purser.agent-action/v1", passport_sha256: rootSha, scope: "read:invoices", nonce: randomBytes(12).toString("base64url"), at: now.toISOString() }, root);
    const asSpend = root.sign("agentSpend", new TextEncoder().encode(canonicalJson(a.request)));
    expect(checkAction(passport, undefined, a.request, asSpend, { now, trust, expect: { scope: "read:invoices" } })).toMatchObject({ ok: false, code: expect.stringMatching(/^request_bad_/) });
  });
});

describe("action scopes: non-money permissions, never a payment approval", () => {
  const act = (agent: typeof root, passSha: string, scope: string, resource?: string) => signAction({ schema: "purser.agent-action/v1", passport_sha256: passSha, scope, ...(resource ? { resource } : {}), nonce: randomBytes(12).toString("base64url"), at: now.toISOString() }, agent);

  it("the root agent and a sub-agent hold exactly their scopes", () => {
    const a = act(root, rootSha, "propose:payment");
    expect(checkAction(passport, undefined, a.request, a.signature, { now, trust, expect: { scope: "propose:payment" } })).toMatchObject({ ok: true, decision: "allowed", approves_payment: false, agent: { id: "procurement" } });
    const b = act(subsub, sha2, "read:invoices", "AP-1001");
    expect(checkAction(passport, [link1, link2], b.request, b.signature, { now, trust, expect: { scope: "read:invoices", resource: "AP-1001" } })).toMatchObject({ ok: true, chain: [rootSha, sha1, sha2], resource: "AP-1001" });
    const c = act(subsub, sha2, "propose:payment");
    expect(checkAction(passport, [link1, link2], c.request, c.signature, { now, trust, expect: { scope: "propose:payment" } })).toMatchObject({ ok: false, code: "scope_not_granted" });
  });

  it("refuses: another action than the receiver's, a stale request, another agent's signature, a passport without scopes", () => {
    const a = act(root, rootSha, "read:invoices");
    expect(checkAction(passport, undefined, a.request, a.signature, { now, trust, expect: { scope: "read:suppliers" } })).toMatchObject({ ok: false, code: "not_this_action" });
    expect(checkAction(passport, undefined, a.request, a.signature, { now: new Date(now.getTime() + 6 * 60_000), trust, expect: { scope: "read:invoices" } })).toMatchObject({ ok: false, code: "stale" });
    const bySub = act(sub, rootSha, "read:invoices");
    expect(checkAction(passport, undefined, bySub.request, bySub.signature, { now, trust, expect: { scope: "read:invoices" } })).toMatchObject({ ok: false, code: expect.stringMatching(/^request_bad_/) });
    const bare = rootBody({ passport_id: "ap_noscopes0001" }); delete bare.scopes;
    const p2 = seal(bare), s2 = passportSha256(p2.body);
    const x = act(root, s2, "read:invoices");
    expect(checkAction(p2, undefined, x.request, x.signature, { now, trust, expect: { scope: "read:invoices" } })).toMatchObject({ ok: false, code: "no_scopes" });
  });

  it("no scope names a money verb, and a scope never approves a payment over the passport", async () => {
    // The first version's deny-list let these through (money-path review, 20 Dec, finding 2): an allow-list of verbs and
    // no money word in any part of the object refuse every one.
    for (const scope of ["approve:payment", "pay:invoice", "execute:payout", "transfer:funds", "sign:terms", "spend:card",
      "approve_payment:invoices", "approves:payment", "pay-out:supplier", "payments:approve", "wire:funds", "remit:payment", "disburse:funds", "move:money",
      "read:payment-approve", "propose:payout", "read:funds", "list:wire_transfers", "draft:refund", "read:cash.out", "propose:approval", "authorise:payment", "settle:invoice",
      // Money words inside one word (re-review, 20 Dec): substrings, not only parts split on _ . -.
      "propose:paymentapproval", "notify:wiretransfer", "read:pay1", "read:payouts", "draft:prepay", "read:paymentpay", "list:payeeapprove", "propose:fundsmove",
      // Separators and nouns inside a word (third review, 20 Dec).
      "view:w.i.r.e", "read:p_a_y", "read:trapaymentnsfer", "list:pay-ments", "read:a.p.p.r.o.v.e"]) {
      expect(PassportBodySchema.safeParse({ ...rootBody(), scopes: [scope] }).success, scope).toBe(false);
      expect(() => signAction({ schema: "purser.agent-action/v1", passport_sha256: rootSha, scope, nonce: "n".repeat(16), at: now.toISOString() }, root), scope).toThrow();
    }
    expect(PassportBodySchema.safeParse({ ...rootBody(), scopes: ["read:invoices", "read:invoices"] }).success).toBe(false);
    for (const scope of ["read:invoices", "propose:payment", "list:payments", "draft:invoice-note", "reconcile:bank-statement", "view:suppliers", "read:payees", "list:payables", "read:invoice-payments"]) expect(PassportBodySchema.safeParse({ ...rootBody(), scopes: [scope] }).success, scope).toBe(true);
    // The passport holds propose:payment; a spend over its limit is still needs_cfo, never ok.
    const counters = memoryCounters();
    const r = spendBy(root, rootSha, 50_001, "acct_a");
    expect(await checkSpend(passport, r.request, r.signature, { now, trust, expect: { payee: "acct_a", amount_cents: 50_001, currency: "EUR" }, reserve: counters.reserve })).toMatchObject({ ok: false, code: "needs_cfo" });
    expect(verifyPassport(passport, { now, trust })).toMatchObject({ ok: true });
  });
});

export type { SubPassport };
