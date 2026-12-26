// The post-quantum signature on large payments (25 Dec 2026; src/policy/pqLarge.ts): approval.pq_large_eur, EUR 10,000.00
// by default for a real company. Above it the passkey alone is refused, at the approval and at the execution guard, also
// where the CFO switched the requirement on every approval off; a bill cut into parts is one bill; nobody loosens the
// amount without both signatures; a company that never set a post-quantum key up is offered it and never locked out.
// Test money; ML-DSA from @noble/post-quantum; no network.
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { checkPqLeg, finishPqLeg, hybridPolicyOf, pqAsked, pqBindHash, pqLargeOffer, pqRequired, recordPqAssertion, startPqLeg } from "../src/passkey/pqLeg.js";
import { pqAskedFor, pqLegRefusal } from "../src/passkey/pqLegGuard.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { policyLoosens } from "../src/approve/client.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { BROWSER_CONFIRMED_KEY, browserConfirmedRefusal } from "../src/policy/browserConfirmed.js";
import { applyCompanyDefaults, CLOUD_COMPANY_DEFAULTS, SYSTEM_DEFAULT_EVENT } from "../src/policy/companyDefaults.js";
import { loosens } from "../src/policy/loosens.js";
import { isLarge } from "../src/policy/pqLarge.js";
import { PQ_LARGE_KEY, PQ_REQUIRED_KEY } from "../src/policy/pqPolicyRule.js";
import { policyValue } from "../src/policy/rules.js";
import { changeSecuritySettings } from "../src/policy/securitySettings.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { SoftLeg } from "./support/pqLeg.js";

const C = { origin: "https://kit11.example.workers.dev", rpId: "kit11.example.workers.dev" };
const t0 = new Date("2026-12-25T09:00:00Z");
const RUN_AT = new Date(t0.getTime() + 20 * 60_000);
/** Purser Cloud's defaults without the rules that are not what is tested here (two people, the call-back, the wait). */
const DEFAULTS = { ...CLOUD_COMPANY_DEFAULTS, values: { [PQ_REQUIRED_KEY]: "on", [PQ_LARGE_KEY]: CLOUD_COMPANY_DEFAULTS.values[PQ_LARGE_KEY]! } };

let n = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem => ({ ticket: `pql-${++n}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
type Co = { db: DB; hw: FakeAuthenticator; counter: number };

async function company(): Promise<Co> {
  const db = openDb(":memory:");
  applyCompanyDefaults(db, DEFAULTS, t0);
  const hw = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, C, t0);
  await processRegistration(db, item("registration", { code, credential: hw.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  return { db, hw, counter: 0 };
}
async function bind(c: Co, leg: SoftLeg) {
  const w = startPqLeg(c.db, { partner: c.hw.credentialId, ...C }, t0);
  const credential = await leg.register({ challenge: w.challenge, ...C });
  const ch = challengeFor(pqBindHash(c.hw.credentialId, leg.id, leg.spkiSha256));
  return finishPqLeg(c.db, { partner: c.hw.credentialId, credential, partner_binding: c.hw.sign({ challenge: ch, ...C, counter: ++c.counter }), pq_binding: await leg.sign({ challenge: ch, ...C }) }, t0);
}
const row = (db: DB, id: string) => db.prepare("SELECT kind, terms_json, terms_sha256, status FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string; terms_sha256: string; status: string };
const payTerms = (id: string, amount: string, ben = "ben_kiel", more: Record<string, unknown> = {}): Terms => ({ schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2026-12-25T12:00:00Z", amount, currency: "EUR", vendor: ben, beneficiary_name: ben, beneficiary_id: ben, iban_last4: ben.slice(-4), bic: "COBADEFFXXX", invoice_no: `INV-${id}`, transfer_request_id: `rq-${id}`, ...more }) as Terms;
function pay(c: Co, amount: string, ben?: string): string {
  const id = `P-${String(1000 + ++n)}`;
  createProposal(c.db, { terms: payTerms(id, amount, ben), createdBy: "treasury" }, t0);
  return id;
}
/** The engine's approval (src/engine/host.ts approve). `skipCheck`: as a writer of the database would, past it. */
async function approve(c: Co, id: string, leg?: SoftLeg, o: { skipCheck?: boolean } = {}) {
  const p = row(c.db, id), ch = { challenge: challengeFor(p.terms_sha256), ...C };
  const hw: AuthenticationResponseJSON = c.hw.sign({ ...ch, counter: ++c.counter }), pq = leg ? await leg.sign(ch) : undefined;
  const checked = o.skipCheck ? { ok: true as const, leg: null, counter: 0 } : await checkPqLeg(c.db, { keyId: hw.id, termsSha256: p.terms_sha256, pq, proposal: p, now: t0 });
  if (!checked.ok) return { status: "refused", message: checked.reason };
  const out = await processAssertion(c.db, item("assertion", { proposal_id: id, terms_sha256: p.terms_sha256, credential: hw }, id), t0);
  if (out.status === "approved" && checked.leg) recordPqAssertion(c.db, { proposalId: id, termsSha256: p.terms_sha256, leg: checked.leg, pq, counter: checked.counter }, t0);
  return out;
}
const run = (c: Co, id: string) => { try { beginExecution(c.db, id, undefined, RUN_AT); return "runs"; } catch (e) { return (e as Error).message; } };
async function change(c: Co, key: string, to: string, leg?: SoftLeg, o: { skipCheck?: boolean } = {}) {
  const p = proposePolicyChange(c.db, { changes: [{ key, to }], reason: `the CFO sets ${key} to ${to || "off"}`, ttlMs: 3_600_000 }, "human", t0);
  const out = await approve(c, p.proposal_id, leg, o);
  if (out.status !== "approved") return out;
  try { executePolicyChange(c.db, p.proposal_id, RUN_AT); } catch (e) { return { status: "not run", message: (e as Error).message }; }
  return { ...out, id: p.proposal_id };
}
/** A company with a leg whose CFO signed the requirement on every approval off: only the large payments' rule is left. */
async function onlyLarge(): Promise<Co & { leg: SoftLeg }> {
  const c = await company(), leg = new SoftLeg();
  expect(await bind(c, leg)).toMatchObject({ ok: true });
  expect(await change(c, PQ_REQUIRED_KEY, "off", leg)).toMatchObject({ status: "approved" });
  expect(pqRequired(c.db)).toBe(false);
  return Object.assign(c, { leg });
}

describe("a company that never set a post-quantum key up", () => {
  it("is offered it above the amount and is never locked out: the passkey alone approves and the guard runs it", async () => {
    const c = await company();
    const big = pay(c, "25000.00"), small = pay(c, "99.00", "ben_other");
    expect(pqLargeOffer(c.db, row(c.db, big), t0)).toBe("10000.00");
    expect(pqLargeOffer(c.db, row(c.db, small), t0)).toBeNull();
    expect(pqAsked(c.db, row(c.db, big), t0)).toBeNull();
    expect(hybridPolicyOf(c.db).large_above).toBeNull();
    expect(await approve(c, big)).toMatchObject({ status: "approved" });
    expect(run(c, big)).toBe("runs");
  });
});

describe("a company with a post-quantum key and the requirement on every approval off", () => {
  it("above the amount the passkey alone is refused, at the approval and at the guard; with both it runs; at the amount the passkey is enough", async () => {
    const c = await onlyLarge();
    expect(hybridPolicyOf(c.db)).toMatchObject({ on: false, enforced: false, large_above: "10000.00" });
    const big = pay(c, "10000.01"), at = pay(c, "10000.00", "ben_edge");
    expect(await approve(c, big)).toMatchObject({ status: "refused", message: expect.stringMatching(/above EUR 10000\.00 .*the post-quantum one is missing/) });
    expect(row(c.db, big).status).toBe("PENDING_APPROVAL");
    expect(await approve(c, at)).toMatchObject({ status: "approved" });
    expect(run(c, at)).toBe("runs");
    expect(await approve(c, big, c.leg)).toMatchObject({ status: "approved" });
    expect([pqAskedFor(c.db, big, RUN_AT), pqAskedFor(c.db, at, RUN_AT)]).toEqual([true, false]);
    expect(run(c, big)).toBe("runs");

    // The approval stored past the engine's check: the execution guard asks for the second signature itself.
    const past = pay(c, "10000.01", "ben_past");
    expect(await approve(c, past, undefined, { skipCheck: true })).toMatchObject({ status: "approved" });
    expect(run(c, past)).toMatch(/no post-quantum signature of the key bound to passkey/);
    expect(row(c.db, past).status).toBe("APPROVED");
  });
  it("one cent changed after both signed is refused", async () => {
    const c = await onlyLarge(), big = pay(c, "20000.00");
    await approve(c, big, c.leg);
    const sha = termsHash(payTerms(big, "20000.01"));
    expect(pqLegRefusal(c.db, big, sha, true)).not.toBeNull();
  });
  it("one bill cut into parts is one bill: the part that takes the payee above the amount needs both, and parts that had both do not count", async () => {
    const c = await onlyLarge();
    const [a, b, d] = [pay(c, "6000.00"), pay(c, "6000.00"), pay(c, "3000.00")];
    expect(await approve(c, a)).toMatchObject({ status: "approved" });
    expect(await approve(c, b)).toMatchObject({ status: "refused" });
    expect(await approve(c, b, c.leg)).toMatchObject({ status: "approved" });
    expect(await approve(c, d)).toMatchObject({ status: "approved" });
    for (const id of [a, b, d]) expect(run(c, id)).toBe("runs");
  });
  it("a batch is weighed whole, and terms with no euro value count as large", async () => {
    const c = await onlyLarge(), L = 1_000_000;
    const line = (amount: string, ben: string, more = {}) => ({ kind: "supplier_payment", terms: payTerms("P-1", amount, ben, more) });
    const batch = (...lines: unknown[]) => ({ kind: "payment_batch", terms_json: JSON.stringify({ kind: "payment_batch", proposal_id: "P-b", lines }) });
    expect(isLarge(c.db, batch(line("6000.00", "ben_a"), line("4000.00", "ben_b")), L, t0)).toBe(false);
    expect(isLarge(c.db, batch(line("6000.00", "ben_a"), line("4000.01", "ben_b")), L, t0)).toBe(true);
    expect(isLarge(c.db, batch(line("1.00", "ben_a", { currency: "USD" })), L, t0)).toBe(true);
    expect(isLarge(c.db, { kind: "supplier_payment", terms_json: "{" }, L, t0)).toBe(true);
    const fx = (sell: string) => ({ kind: "fx_conversion", terms_json: JSON.stringify({ kind: "fx_conversion", buy_currency: "USD", buy_amount: "1.00", sell_currency: "EUR", sell_max: sell }) });
    expect([isLarge(c.db, fx("10000.00"), L, t0), isLarge(c.db, fx("10000.01"), L, t0)]).toEqual([false, true]);
    expect(isLarge(c.db, { kind: "payee_add", terms_json: "{}" }, L, t0)).toBe(false);
  });
});

describe("nobody loosens it without both signatures", () => {
  it("off or higher loosens, on the runner and on the phone; on or lower tightens", () => {
    for (const [from, to, is] of [["10000.00", "", true], ["10000.00", "20000.00", true], ["", "10000.00", false], ["10000.00", "5000.00", false]] as const) {
      expect(loosens({ key: PQ_LARGE_KEY, from, to })).toBe(is);
      expect(policyLoosens({ key: PQ_LARGE_KEY, from, to })).toBe(is);
    }
  });
  it("the passkey alone cannot raise it, switch it off, or let code pay alone above it; with both it is the CFO's to change", async () => {
    const c = await onlyLarge();
    for (const [key, to] of [[PQ_LARGE_KEY, ""], [PQ_LARGE_KEY, "50000.00"]] as const) {
      expect(await change(c, key, to)).toMatchObject({ status: "refused", message: expect.stringMatching(/post-quantum/) });
      // Past the engine's check, the guard refuses to run the change.
      expect(await change(c, key, to, undefined, { skipCheck: true })).toMatchObject({ status: "not run", message: expect.stringMatching(/no post-quantum signature/) });
    }
    expect(hybridPolicyOf(c.db).large_above).toBe("10000.00");
    const alone = (to: string) => ({ kind: "policy_change", terms_json: JSON.stringify({ kind: "policy_change", changes: [{ key: "ap.alone_eur", from: "", to }] }) });
    expect([pqAsked(c.db, alone("500.00"), t0), pqAsked(c.db, alone("10000.01"), t0)]).toEqual([null, "large"]);
    expect(await change(c, PQ_LARGE_KEY, "50000.00", c.leg)).toMatchObject({ status: "approved" });
    expect(hybridPolicyOf(c.db).large_above).toBe("50000.00");
    expect(await change(c, PQ_LARGE_KEY, "", c.leg)).toMatchObject({ status: "approved" });
    expect(await approve(c, pay(c, "90000.00"))).toMatchObject({ status: "approved" });
  });
  it("a writer of the database lifts nothing: the row, a forged change, a forged default, or a change marked run that only the passkey signed", async () => {
    const c = await onlyLarge(), big = pay(c, "25000.00");
    const still = async () => expect(await approve(c, big)).toMatchObject({ status: "refused" });
    c.db.prepare("UPDATE settings SET value = '' WHERE key = ?").run(PQ_LARGE_KEY);
    await still();
    audit(c.db, "human", "policy.changed", PQ_LARGE_KEY, { key: PQ_LARGE_KEY, from: "10000.00", to: "", proposal_id: "P-9999" }, t0);
    audit(c.db, "system", SYSTEM_DEFAULT_EVENT, PQ_LARGE_KEY, { key: PQ_LARGE_KEY, value: "900000.00", label: "x" }, t0);
    await still();
    for (const key of [PQ_LARGE_KEY, PQ_REQUIRED_KEY]) {
      if (key === PQ_REQUIRED_KEY) { expect(await change(c, key, "on")).toMatchObject({ status: "approved" }); expect(pqRequired(c.db)).toBe(true); }
      c.db.prepare("UPDATE settings SET value = ? WHERE key = ?").run(key === PQ_LARGE_KEY ? "10000.00" : "on", key);
      const to = key === PQ_LARGE_KEY ? "" : "off";
      const p = proposePolicyChange(c.db, { changes: [{ key, to }], reason: "a change the passkey alone signed" }, "human", t0);
      expect(await approve(c, p.proposal_id, undefined, { skipCheck: true })).toMatchObject({ status: "approved" });
      c.db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(p.proposal_id);
      audit(c.db, "human", "policy.changed", key, { key, from: policyValue(c.db, key), to, proposal_id: p.proposal_id }, t0);
      c.db.prepare("UPDATE settings SET value = ? WHERE key = ?").run(to, key);
      await still();
    }
    expect(pqRequired(c.db)).toBe(true);
  });
  it("nor by another kind beside the signed terms: the kind inside them is what is weighed", async () => {
    const c = await onlyLarge(), big = pay(c, "90000.00");
    expect(await approve(c, big, undefined, { skipCheck: true })).toMatchObject({ status: "approved" });
    c.db.prepare("UPDATE proposals SET kind = 'payee_add' WHERE proposal_id = ?").run(big);
    expect(run(c, big)).toMatch(/no post-quantum signature of the key bound to passkey/);
  });
  it("an unsigned lower amount counts at once: that only tightens", async () => {
    const c = await onlyLarge();
    c.db.prepare("UPDATE settings SET value = '100.00' WHERE key = ?").run(PQ_LARGE_KEY);
    expect(await approve(c, pay(c, "100.01"))).toMatchObject({ status: "refused" });
    // Put back in the row by hand after a change set it lower: the lower one still counts.
    audit(c.db, "human", "policy.changed", PQ_LARGE_KEY, { key: PQ_LARGE_KEY, from: "10000.00", to: "100.00" }, t0);
    c.db.prepare("UPDATE settings SET value = '10000.00' WHERE key = ?").run(PQ_LARGE_KEY);
    expect(await approve(c, pay(c, "100.01", "ben_other"))).toMatchObject({ status: "refused" });
  });
});

describe("the default", () => {
  it("is written for a real company, and not over a CFO who had already signed the requirement off", async () => {
    const db = openDb(":memory:");
    expect(applyCompanyDefaults(db, CLOUD_COMPANY_DEFAULTS, t0)).toContain(PQ_LARGE_KEY);
    const c = await company(), leg = new SoftLeg();
    await bind(c, leg);
    await change(c, PQ_LARGE_KEY, "", leg);
    await change(c, PQ_REQUIRED_KEY, "off", leg);
    c.db.prepare("DELETE FROM settings WHERE key = ?").run(PQ_LARGE_KEY); // as a company from before this setting
    expect(applyCompanyDefaults(c.db, DEFAULTS, RUN_AT)).not.toContain(PQ_LARGE_KEY);
    expect(await approve(c, pay(c, "25000.00"))).toMatchObject({ status: "approved" });
  });
  it("shuts out the browser's own payment dialog above an amount, which cannot carry the second signature", async () => {
    const c = await onlyLarge();
    expect(browserConfirmedRefusal(c.db, "20000.00")).toMatch(/^browser_confirmed_with_pq_leg:/);
    const none = await company();
    expect(browserConfirmedRefusal(none.db, "20000.00")).toBeNull();
  });
  it("nor the other way round: with that dialog asked, neither post-quantum rule is switched on, so nothing is left that nobody can sign", async () => {
    const c = await onlyLarge();
    await change(c, PQ_LARGE_KEY, "", c.leg);
    expect(await change(c, BROWSER_CONFIRMED_KEY, "20000.00")).toMatchObject({ status: "approved" });
    for (const [key, to] of [[PQ_LARGE_KEY, "10000.00"], [PQ_REQUIRED_KEY, "on"]] as const) {
      await expect(change(c, key, to, c.leg)).rejects.toThrow(/^browser_confirmed_with_pq_leg:/);
      expect(changeSecuritySettings(c.db, [{ key, to }], { by: "max", freshPasskey: true }, t0)).toMatchObject({ ok: false, code: "refused", reason: expect.stringMatching(/^browser_confirmed_with_pq_leg:/) });
    }
    expect([policyValue(c.db, PQ_LARGE_KEY), policyValue(c.db, PQ_REQUIRED_KEY)]).toEqual(["", "off"]);
    // Both in one change, the dialog off and the rule on, is what it asks for.
    expect(() => proposePolicyChange(c.db, { changes: [{ key: BROWSER_CONFIRMED_KEY, to: "" }, { key: PQ_LARGE_KEY, to: "10000.00" }], reason: "the second key instead", ttlMs: 3_600_000 }, "human", t0)).not.toThrow();
  });
});
