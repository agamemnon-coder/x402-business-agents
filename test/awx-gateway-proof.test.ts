// The bank gateway's own look at a money call (worker/src/awxProof.ts, src/airwallex/gatewayProof.ts): it holds the key,
// so it checks the signed terms and the passkey signature itself and refuses what the Cloud's engine should never have
// sent: one cent, one letter of the payee or one bill more than was signed.
import { describe, expect, it } from "vitest";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { replacementRequestId } from "../src/payouts/requestId.js";
import type { PaymentProof } from "../src/airwallex/gatewayProof.js";
import { unitsOf, UNPROVEN_PREFIX } from "../src/airwallex/gatewayProof.js";
import { ALONE_DAY } from "../src/policy/withinLimit.js";
import { AwxGatewayDesk } from "../worker/src/awxGateway.js";
import { hashOf, ProofLedger, proofRefusal, remote, replacementId, withOld, type ProofMemory } from "../worker/src/awxProof.js";
import { sqlOf } from "./support/gatewayProof.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { createHash, generateKeyPairSync, sign as nodeSign } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { PqAuthenticator } from "./support/pqAuthenticator.js";
import { cosePublicKeyOf, TEST_ORIGIN, TEST_RP } from "./support/signedApproval.js";

const NOW = new Date("2026-12-25T10:00:00Z"), hosts = [TEST_RP];
const terms = (over: Record<string, unknown> = {}): Terms => ({
  schema: "kit11.approval-terms/v1", proposal_id: "P-0001", kind: "supplier_payment", expires_at: "2026-12-25T12:00:00Z", invoice_no: "BTX-2026-21", vendor: "Bergtex Textil GmbH",
  amount: "4850.00", currency: "EUR", method: "LOCAL", beneficiary_id: "ben_bergtex", reference: "BTX-2026-21", reason: "goods_purchased", transfer_request_id: "11111111-1111-5111-8111-111111111111", conversion: null, ...over,
}) as unknown as Terms;
const memory = () => {
  return withOld(new ProofLedger(sqlOf()), undefined);
};
const call = (t: Terms, over: Record<string, unknown> = {}) => ({ method: "POST" as const, path: "/transfers/create", body: {
  request_id: t.transfer_request_id, beneficiary_id: t.beneficiary_id, transfer_amount: t.amount, transfer_currency: t.currency, source_currency: t.currency, transfer_method: t.method,
  reference: t.reference, reason: t.reason, metadata: { approval_sha256: termsHash(t) }, ...over } });
function signed(t: Terms, o: { by?: FakeAuthenticator; over?: Terms; batch?: Terms; origin?: string } = {}): PaymentProof {
  const by = o.by ?? new FakeAuthenticator(), over = o.over ?? o.batch ?? t, sha = termsHash(over);
  const r = by.sign({ challenge: challengeFor(sha), origin: o.origin ?? TEST_ORIGIN, rpId: TEST_RP, counter: 1 }).response;
  return { company: "t_northwind", terms: t, signature: { terms_sha256: sha, ...(o.batch ? { batch: o.batch } : {}), assertion: { authenticatorData: r.authenticatorData, clientDataJSON: r.clientDataJSON, signature: r.signature },
    key: { credential_id: by.credentialId, public_key: cosePublicKeyOf(by), rp_id: TEST_RP, origin: o.origin ?? TEST_ORIGIN } } };
}
const judge = (r: { path: string; body?: unknown }, proof: PaymentProof, m = memory(), at?: unknown) =>
  proofRefusal(r, proof, { memory: m, now: NOW, hosts, batchAtBank: async () => at as never });

describe("the gateway's own hashes are the engine's", () => {
  it("terms and a replacement's id come out the same without Node", async () => {
    const t = terms();
    expect(await hashOf(t)).toBe(termsHash(t));
    expect(await replacementId(String(t.transfer_request_id))).toBe(replacementRequestId(String(t.transfer_request_id)));
  });
  it("money is compared in the currency's smallest units", () => {
    expect([unitsOf("4850.00", "EUR"), unitsOf(4850, "EUR"), unitsOf("100", "JPY"), unitsOf("1.234", "EUR"), unitsOf("-1", "EUR"), unitsOf("1e3", "EUR")]).toEqual([485000, 485000, 100, null, null, null]);
  });
});

describe("a payout the CFO signed", () => {
  it("passes as signed, again under the same request_id, and as the one replacement of a failed payout", async () => {
    const t = terms(), p = signed(t), m = memory();
    expect(await judge(call(t), p, m)).toBeNull();
    expect(await judge(call(t), p, m)).toBeNull();
    expect(await judge(call(t, { request_id: replacementRequestId(String(t.transfer_request_id)) }), p, m)).toBeNull();
  });
  it.each([
    ["one cent more", { transfer_amount: "4850.01" }, /another amount/],
    ["another currency", { transfer_currency: "USD" }, /another amount/],
    ["another payee", { beneficiary_id: "ben_other" }, /another payee/],
    ["another request_id", { request_id: "22222222-2222-5222-8222-222222222222" }, /another payment/],
    ["another balance", { source_currency: "USD" }, /another balance/],
    ["another reference", { reference: "GIFT" }, /another reference/],
    ["a field of its own", { payment_date: "2027-01-01" }, /does not send/],
    ["a fee nobody signed", { application_fee_options: [{ amount: "10.00", currency: "EUR" }] }, /fee/],
  ])("%s than signed is refused", async (_n, over, why) => {
    const t = terms();
    expect(await judge(call(t, over), signed(t))).toMatch(why);
  });
  it("refuses other terms under the signed hash, a signature over other terms, by another key, or made on another address", async () => {
    const t = terms(), dearer = terms({ amount: "9850.00" });
    expect(await judge({ ...call(dearer), body: { ...call(dearer).body, metadata: { approval_sha256: termsHash(t) } } }, { ...signed(t), terms: dearer })).toMatch(/do not hash/);
    expect(await judge(call(dearer), { ...signed(t), terms: dearer })).toMatch(/other terms/);
    const forged = signed(t); forged.signature!.key.public_key = cosePublicKeyOf(new FakeAuthenticator());
    expect(await judge(call(t), forged)).toMatch(/does not hold/);
    const lied = signed(dearer); lied.terms = t; lied.signature!.terms_sha256 = termsHash(t);
    expect(await judge(call(t), lied)).toMatch(/does not hold \(challenge\)/);
    const p = signed(t); p.signature!.key.rp_id = "evil.example"; p.signature!.key.origin = "https://evil.example";
    expect(await judge(call(t), p)).toMatch(/another address/);
  });
  it("a request_id speaks for one approval, and a passkey's id for one public key", async () => {
    const m = memory(), by = new FakeAuthenticator(), t = terms(), other = terms({ amount: "4900.00" });
    expect(await judge(call(t), signed(t, { by }), m)).toBeNull();
    expect(await judge(call(other), signed(other, { by }), m)).toMatch(/used for another approval/);
    const next = terms({ transfer_request_id: "33333333-3333-5333-8333-333333333333" }), swapped = signed(next);
    swapped.signature!.key.credential_id = by.credentialId;
    expect(await judge(call(next), swapped, m)).toMatch(/another public key/);
  });
});

describe("every kind of passkey the engine enrols", () => {
  /** A Windows Hello key (RS256): the same bytes signed, another algorithm. */
  const rsa = () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 }), jwk = publicKey.export({ format: "jwk" }), bytes = (v: string) => new Uint8Array(Buffer.from(v, "base64url"));
    const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 3], [3, -257], [-1, bytes(jwk.n!)], [-2, bytes(jwk.e!)]]) as never);
    return { id: "cnNhLWtleQ", cose, sign: (challenge: string) => {
      const sha = (d: Uint8Array | string) => createHash("sha256").update(d).digest(), client = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: TEST_ORIGIN, crossOrigin: false }));
      const auth = Buffer.concat([sha(TEST_RP), Buffer.from([0x05, 0, 0, 0, 1])]);
      return { authenticatorData: auth.toString("base64url"), clientDataJSON: client.toString("base64url"), signature: nodeSign("sha256", Buffer.concat([auth, sha(client)]), privateKey).toString("base64url") };
    } };
  };
  const pq = (alg: -48 | -49 | -50) => () => {
    const k = new PqAuthenticator(alg);
    return { id: k.credentialId, cose: k.coseKey(), sign: (challenge: string) => { const { authenticatorData, clientDataJSON, signature } = k.sign({ challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: 1 }).response; return { authenticatorData, clientDataJSON, signature }; } };
  };
  const proofBy = (k: { id: string; cose: Uint8Array; sign(challenge: string): NonNullable<PaymentProof["signature"]>["assertion"] }, t: Terms, over: Terms = t): PaymentProof => ({ company: "t_northwind", terms: t, signature: { terms_sha256: termsHash(t), assertion: k.sign(challengeFor(termsHash(over))), key: { credential_id: k.id, public_key: Buffer.from(k.cose).toString("base64url"), rp_id: TEST_RP, origin: TEST_ORIGIN } } });
  it.each([["RS256", rsa], ["ML-DSA-44", pq(-48)], ["ML-DSA-65", pq(-49)], ["ML-DSA-87", pq(-50)]] as const)("%s: a good signature passes; other terms, a changed signature and another key are refused", async (_n, make) => {
    const k = make(), t = terms(), good = proofBy(k, t);
    expect(await judge(call(t), good)).toBeNull();
    expect(await judge(call(t), proofBy(k, t, terms({ amount: "4850.01" })))).toMatch(/does not hold \(challenge\)/);
    const bent = structuredClone(good), raw = Buffer.from(bent.signature!.assertion.signature, "base64url"); raw[40]! ^= 1; bent.signature!.assertion.signature = raw.toString("base64url");
    expect(await judge(call(t), bent)).toMatch(/does not hold \(signature\)/);
    const other = structuredClone(good); other.signature!.key.public_key = Buffer.from(make().cose).toString("base64url");
    expect(await judge(call(t), other)).toMatch(/does not hold \(signature\)/);
  });
  it("a kind nobody enrols is refused", async () => {
    const k = rsa(), t = terms(), p = proofBy(k, t);
    p.signature!.key.public_key = Buffer.from(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 1], [3, -8], [-1, 6], [-2, new Uint8Array(32)]]) as never)).toString("base64url");
    expect(await judge(call(t), p)).toMatch(/cannot check this kind/);
  });
});

describe("a payment made alone", () => {
  const small = (n: number, amount: string) => terms({ amount, transfer_request_id: `4444444${n}-4444-5444-8444-444444444444` });
  it("passes under the gateway's own limit, and never above it", async () => {
    const t = small(1, "499.00"), big = small(2, "2500.01");
    expect(await judge(call(t), { company: "t_northwind", terms: t })).toBeNull();
    expect(await judge(call(big), { company: "t_northwind", terms: big })).toMatch(/needs the passkey signature/);
  });
  it("stops at the day's sum for one company; a repeat counts once", async () => {
    const m = memory();
    for (let n = 1; n <= ALONE_DAY / 2_500_00; n++) for (let twice = 0; twice < 2; twice++) expect(await judge(call(small(n, "2500.00")), { company: "t_northwind", terms: small(n, "2500.00") }, m)).toBeNull();
    const t = small(9, "1.00");
    expect(await judge(call(t), { company: "t_northwind", terms: t }, m)).toMatch(/day limit/);
    expect(await judge(call(t), { company: "t_other", terms: t }, m)).toBeNull();
  });
});

describe("a conversion", () => {
  const conversion = { request_id: "55555555-5555-5555-8555-555555555555", quote_id: "q_1", client_rate: "1.08", valid_to: "2026-12-25T11:00:00Z", buy_currency: "EUR", buy_amount: "1000.00", sell_currency: "USD", sell_amount: "1080.00" };
  const t = terms({ conversion });
  const convert = (over: Record<string, unknown> = {}) => ({ path: "/fx/conversions/create", body: { request_id: conversion.request_id, quote_id: "q_1", buy_currency: "EUR", sell_currency: "USD", buy_amount: "1000.00", metadata: { approval_sha256: termsHash(t) }, ...over } });
  it("passes as signed; another quote, amount or bill without one is refused", async () => {
    expect(await judge(convert(), signed(t))).toBeNull();
    expect(await judge(convert({ quote_id: "q_2" }), signed(t))).toMatch(/another conversion/);
    expect(await judge(convert({ buy_amount: "1000.01" }), signed(t))).toMatch(/another conversion/);
    const none = terms();
    expect(await judge({ ...convert(), body: { ...convert().body, metadata: { approval_sha256: termsHash(none) } } }, signed(none))).toMatch(/hold no conversion/);
  });
});

describe("a conversion without a signature", () => {
  const line = (amount: string, buy: string, id = "55555555-5555-5555-8555-555555555555") => {
    const conversion = { request_id: id, quote_id: "q_1", client_rate: "1.08", valid_to: "2026-12-25T11:00:00Z", buy_currency: "EUR", buy_amount: buy, sell_currency: "USD", sell_amount: "1.00" };
    const t = terms({ amount, conversion });
    return { t, r: { path: "/fx/conversions/create", body: { request_id: id, quote_id: "q_1", buy_currency: "EUR", sell_currency: "USD", buy_amount: buy, metadata: { approval_sha256: termsHash(t) } } } };
  };
  it("is judged by what it buys, not by the bill beside it, and never above the gateway's own limit", async () => {
    const small = line("900.00", "400.00"), hidden = line("1.00", "900000.00"), cent = line("1.00", "2500.01");
    expect(await judge(small.r, { company: "t_northwind", terms: small.t })).toBeNull();
    for (const x of [hidden, cent]) expect(await judge(x.r, { company: "t_northwind", terms: x.t })).toMatch(/conversion needs the passkey signature/);
  });
  it("counts toward its own day, beside the payments of that day", async () => {
    const m = memory(), id = (n: number) => `5555555${n}-5555-5555-8555-555555555555`;
    for (let n = 1; n <= 4; n++) { const x = line("2500.00", "2500.00", id(n)); expect(await judge(x.r, { company: "t_northwind", terms: x.t }, m)).toBeNull(); }
    const over = line("1.00", "1.00", id(5)), pay = terms({ amount: "10.00" });
    expect(await judge(over.r, { company: "t_northwind", terms: over.t }, m)).toMatch(/day limit/);
    expect(await judge(call(pay), { company: "t_northwind", terms: pay }, m)).toBeNull();
  });
  it("one on its own always needs the signature, whatever amount its terms add", async () => {
    const t = { schema: "kit11.approval-terms/v1", proposal_id: "P-0009", kind: "fx_conversion", expires_at: "2026-12-25T12:00:00Z", conversion_request_id: "77777777-7777-5777-8777-777777777777", sell_currency: "USD", buy_currency: "EUR", buy_amount: "10.00", amount: "1.00", currency: "EUR" } as unknown as Terms;
    const r = { path: "/fx/conversions/create", body: { request_id: "77777777-7777-5777-8777-777777777777", quote_id: "q_2", sell_currency: "USD", buy_currency: "EUR", buy_amount: "10.00", metadata: { approval_sha256: termsHash(t) } } };
    expect(await judge(r, { company: "t_northwind", terms: t })).toMatch(/on its own needs the passkey signature/);
    expect(await judge(r, signed(t))).toBeNull();
  });
});

describe("a batch, read at the bank before it is submitted", () => {
  const a = terms(), b = terms({ proposal_id: "P-0002", amount: "120.00", beneficiary_id: "ben_zeeland", invoice_no: "ZV-0412", reference: "ZV-0412", transfer_request_id: "66666666-6666-5666-8666-666666666666" });
  const batch = { schema: "kit11.approval-terms/v1", proposal_id: "B-0001", kind: "payment_batch", expires_at: "2026-12-25T12:00:00Z", count: "2", totals: { EUR: "4970.00" }, lines: [a, b].map((t) => ({ proposal_id: t.proposal_id, kind: "supplier_payment", terms_sha256: termsHash(t), terms: t })) } as unknown as Terms;
  const item = (t: Terms, over: Record<string, unknown> = {}) => ({ id: "it", request_id: t.transfer_request_id, status: "VALID", transfer_draft: { beneficiary_id: t.beneficiary_id, transfer_amount: Number(t.amount), transfer_currency: t.currency, source_currency: t.currency, transfer_method: t.method, reference: t.reference, reason: null, ...over } });
  const at = (items: unknown[], sha = termsHash(batch)) => ({ metadata: { approval_sha256: sha }, items });
  const submit = { path: "/batch_transfers/bat_1/submit" };
  it("passes when it holds exactly the signed payments; a line paid on its own shows the batch's signature", async () => {
    expect(await judge(submit, signed(batch), memory(), at([item(b), item(a)]))).toBeNull();
    expect(await judge(call(a), signed(a, { batch }))).toBeNull();
  });
  it("refuses one more, one less, one changed, another hash, no signature, and a line the signed batch does not hold", async () => {
    const p = signed(batch), c = terms({ transfer_request_id: "77777777-7777-5777-8777-777777777777" });
    expect(await judge(submit, p, memory(), at([item(a), item(b), item(c)]))).toMatch(/other payments/);
    expect(await judge(submit, p, memory(), at([item(a)]))).toMatch(/other payments/);
    expect(await judge(submit, p, memory(), at([item(a), item(a)]))).toMatch(/not signed/);
    expect(await judge(submit, p, memory(), at([item(a, { beneficiary_id: "ben_other" }), item(b)]))).toMatch(/another payee/);
    expect(await judge(submit, p, memory(), at([item(a), item(b)], termsHash(a)))).toMatch(/does not carry/);
    expect(await judge(submit, { company: "t_northwind", terms: batch }, memory(), at([item(a), item(b)]))).toMatch(/batch needs/);
    expect(await judge(call(c), signed(c, { batch }))).toMatch(/does not hold this payment/);
  });
});

describe("the desk that holds the key", () => {
  const desk = (env: Record<string, string>, sent: string[]) => new AwxGatewayDesk({ AWX_ACT_CLIENT_ID: "id", AWX_ACT_API_KEY: "key", AWX_GATEWAY_WRITE: "on", ...env }, { now: () => NOW.getTime(), hosts, memory: memory(),
    fetchImpl: (async (url: string, init: RequestInit) => { sent.push(`${url} ${String(init.body ?? "")}`); return url.endsWith("/login") ? Response.json({ token: "t" }) : Response.json({ id: "tr_1" }); }) as unknown as typeof fetch });
  it("sends the signed payment without the proof, and never a changed one, whatever the switch", async () => {
    const t = terms(), sent: string[] = [];
    expect(await desk({}, sent).call({ ...call(t), proof: signed(t) })).toMatchObject({ ok: true });
    expect(sent.join("\n")).not.toMatch(/authenticatorData|public_key|t_northwind/);
    const n = sent.length;
    for (const env of [{}, { AWX_GATEWAY_PROOF: "on" }]) expect(await desk(env as Record<string, string>, sent).call({ ...call(t, { transfer_amount: "4850.01" }), proof: signed(t) })).toMatchObject({ ok: false, code: "gateway_unproven", refused: expect.stringMatching(/another amount/) });
    expect(sent.length).toBe(n);
  });
  it("with the switch on, a money call without a proof is refused; before that it still goes", async () => {
    const t = terms(), sent: string[] = [];
    expect(await desk({ AWX_GATEWAY_PROOF: "on" }, sent).call(call(t))).toMatchObject({ ok: false, code: "gateway_unproven", refused: expect.stringContaining(UNPROVEN_PREFIX) });
    expect(sent).toEqual([]);
    expect(await desk({}, sent).call(call(t))).toMatchObject({ ok: true });
  });
});

// 27 December 2026: a deploy runs two versions side by side, a Worker and its memory object either way round.
describe("the gateway's memory while a deploy is under way", () => {
  const desk = (env: Record<string, string>, mem: ProofMemory, sent: string[]) => new AwxGatewayDesk({ AWX_ACT_CLIENT_ID: "id", AWX_ACT_API_KEY: "key", AWX_GATEWAY_WRITE: "on", ...env }, { now: () => NOW.getTime(), hosts, memory: mem,
    fetchImpl: (async (url: string) => { sent.push(url); return url.endsWith("/login") ? Response.json({ token: "t" }) : Response.json({ id: "tr_1" }); }) as unknown as typeof fetch });
  const missing = (m: string) => async () => { throw new TypeError(`The RPC receiver does not implement the method "${m}".`); };
  it("a new Worker asks the older object by its older name, and every rule holds there", async () => {
    const t = terms(), m = memory(), sent: string[] = [], older = remote(() => ({ awxProof: missing("awxProof") as never, awxProofSeen: (a) => m.seen(a) }));
    expect(await desk({}, older, sent).call({ ...call(t), proof: signed(t) })).toMatchObject({ ok: true });
    const other = terms({ amount: "10.00" });
    expect(await desk({}, older, sent).call({ ...call(other), proof: signed(other) })).toMatchObject({ ok: false, code: "gateway_unproven", refused: expect.stringMatching(/another approval/) });
  });
  it("a memory that fails closes no signed payment: it goes on where no proof is asked for yet, and is nobody's refusal where one is", async () => {
    const t = terms(), broken = { ...memory(), seen: async () => { throw new Error("the object was reset"); } } as ProofMemory, sent: string[] = [];
    const strict = await desk({ AWX_GATEWAY_PROOF: "on" }, broken, sent).call({ ...call(t), proof: signed(t) });
    expect(strict).toMatchObject({ ok: false, status: 503, code: "gateway_memory_down" });
    expect(JSON.stringify(strict)).not.toContain(UNPROVEN_PREFIX);
    expect(sent).toEqual([]);
    expect(await desk({}, broken, sent).call({ ...call(t), proof: signed(t) })).toMatchObject({ ok: true });
    // What is wrong with the proof itself is refused all the same, with the memory gone.
    expect(await desk({}, broken, sent).call({ ...call(t, { transfer_amount: "4850.01" }), proof: signed(t) })).toMatchObject({ ok: false, code: "gateway_unproven", refused: expect.stringMatching(/another amount/) });
  });
});
