// Secure Payment Confirmation (SPC): "what you see is what you sign" (docs/zero-trust.md, open risks). A modified page
// or relay could show the CFO one proposal and have the passkey sign another. Through SPC the browser itself shows the
// payee and the amount and writes them into the clientDataJSON the passkey signs (type "payment.get", payment.payeeName,
// payment.total); the runner then accepts the signature only if they are exactly the signed terms' (src/passkey/spc.ts),
// and a company may require it above an amount (approval.browser_confirmed_eur, src/policy/browserConfirmed.ts), at the
// approval and again in the execution guard. Signatures come from the software authenticator (src/redteam/authenticator.ts)
// playing the browser's SPC dialog.
// Breaks if a browser-confirmed signature is accepted whose payee differs by one character (a homoglyph included), whose
// amount is one cent off, whose currency, top origin, RP id, icon or instrument is not ours, or that names a payee site;
// if one is accepted for terms the browser cannot show; if, with the rule on, a plain passkey signature approves or runs
// a payment above the amount; or if the execution guard runs terms changed after an SPC signature.
import { describe, expect, it } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment, passkeyById } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { checkSpcClientData, isSpcAssertion, SPC_ICON_PATH, spcRequestOf, spcTermsOf, spcValue, type SpcTerms } from "../src/passkey/spc.js";
import { approvalRule, challengeFor, verifyStoredSignature } from "../src/passkey/storedSignature.js";
import { reverifyPasskeyApprovals, verifyApprovalSignature } from "../src/passkey/webauthn.js";
import { beginExecution, createProposal } from "../src/policy/approvals.js";
import { browserConfirmRequired } from "../src/policy/browserConfirmed.js";
import { currentPolicy, loosens, validateChange } from "../src/policy/rules.js";
import { approvalSignatureRefusal } from "../src/policy/signedApproval.js";
import { FakeAuthenticator, type SpcClientPayment } from "../src/redteam/authenticator.js";
import { buildRelayState } from "../src/relay/state.js";
import { consolePage } from "../cloud/src/console.js";
import { scriptCalls } from "./support/consoleScript.js";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const T0 = new Date("2026-12-04T10:00:00Z");
const EXPIRES = "2026-12-04T10:30:00Z";
const PAYEE = "Bergtex Textil GmbH";
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem => ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: T0.toISOString() });
const set = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, T0.toISOString());
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

function invoiceTerms(id: string, amount: string, o: { payee?: string; currency?: string } = {}): Terms {
  return {
    schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: EXPIRES, invoice_no: `BTX-${id}`, vendor: PAYEE, amount, currency: o.currency ?? "EUR",
    fee_max: "0.00", beneficiary_id: "ben_1", beneficiary_name: o.payee ?? PAYEE, iban_last4: "3000", bic: "COBADEFFXXX", method: "LOCAL", clearing: "SEPA",
    reference: `BTX-${id}`, reason: "goods_purchase", transfer_request_id: `req-${id}`, conversion: null,
  };
}

async function world(): Promise<{ db: DB; auth: FakeAuthenticator }> {
  const db = openDb(":memory:");
  // The runner files a payment for a person only with a confirmation channel; these tests have none.
  set(db, "approval.confirmation", "opted_out");
  const auth = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, T0);
  const out = await processRegistration(db, item("registration", { code, credential: auth.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, T0);
  expect(out.status).toBe("pending");
  confirmPasskey(db, fingerprintOf(auth.spkiSha256), T0);
  return { db, auth };
}

function file(db: DB, terms: Terms): { id: string; hash: string; terms: Terms } {
  createProposal(db, { terms, createdBy: "payer" }, T0);
  const row = db.prepare("SELECT terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(terms.proposal_id) as { terms_json: string; terms_sha256: string };
  return { id: terms.proposal_id, hash: row.terms_sha256, terms: JSON.parse(row.terms_json) as Terms };
}

/** What a browser writes into clientDataJSON.payment after showing `shown` in its SPC dialog on Purser's page. */
function browserPayment(shown: SpcTerms, o: Partial<SpcClientPayment> = {}): SpcClientPayment {
  const req = spcRequestOf(shown, ORIGIN);
  return { rpId: RP, topOrigin: ORIGIN, payeeName: req.payeeName, total: { value: req.value, currency: req.currency }, instrument: { icon: req.icon, displayName: req.displayName }, ...o };
}

let counter = 0;
/** The CFO's passkey signs `hash` through the browser's SPC dialog, which showed `payment`. */
const spcSign = (auth: FakeAuthenticator, hash: string, payment: SpcClientPayment, type?: string) =>
  auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter, payment, ...(type ? { type } : {}) });
const plainSign = (auth: FakeAuthenticator, hash: string) => auth.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter });
const submit = (db: DB, p: { id: string; hash: string }, credential: AuthenticationResponseJSON) =>
  processAssertion(db, item("assertion", { proposal_id: p.id, terms_sha256: p.hash, credential }, p.id), T0);

describe("SPC: what the browser must show, from the signed terms", () => {
  it("integer cents as SPC's decimal string, never a float", () => {
    expect(spcValue(185000)).toBe("1850.00");
    expect(spcValue(1)).toBe("0.01");
    expect(spcValue(0)).toBe("0.00");
    expect(spcValue(100)).toBe("1.00");
    expect(() => spcValue(-1)).toThrow();
    expect(() => spcValue(1.5)).toThrow();
  });

  it("a payment: its account holder, its currency and its exact amount, and the proposal's id", () => {
    expect(spcTermsOf("invoice_payment", invoiceTerms("P-0001", "1850.00"))).toEqual({ payeeName: PAYEE, currency: "EUR", value: "1850.00", displayName: "Purser P-0001" });
    expect(spcTermsOf("bank_file_payment", { kind: "bank_file_payment", proposal_id: "P-0002", amount: "12.34", currency: "EUR", creditor: { name: "Stockline Data GmbH" } }))
      .toEqual({ payeeName: "Stockline Data GmbH", currency: "EUR", value: "12.34", displayName: "Purser P-0002" });
    expect(spcRequestOf(spcTermsOf("invoice_payment", invoiceTerms("P-0001", "1850.00"))!, ORIGIN).icon).toBe(`${ORIGIN}${SPC_ICON_PATH}`);
  });

  it("a batch in one currency: its signed total and its payees; in two currencies, or anything that pays no payee: nothing", () => {
    const line = (id: string, amount: string, payee: string, currency = "EUR") => ({ proposal_id: id, kind: "invoice_payment", terms_sha256: "0".repeat(64), terms: invoiceTerms(id, amount, { payee, currency }) });
    const batch = { kind: "payment_batch", proposal_id: "P-0010", count: "2", totals: { EUR: "30.00" }, lines: [line("P-0011", "10.00", "A GmbH"), line("P-0012", "20.00", "B BV")] };
    expect(spcTermsOf("payment_batch", batch)).toEqual({ payeeName: "A GmbH + 1 more (batch of 2)", currency: "EUR", value: "30.00", displayName: "Purser P-0010" });
    expect(spcTermsOf("payment_batch", { ...batch, totals: { EUR: "10.00", USD: "20.00" }, lines: [line("P-0011", "10.00", "A GmbH"), line("P-0012", "20.00", "B BV", "USD")] })).toBeNull();
    expect(spcTermsOf("policy_change", { kind: "policy_change", proposal_id: "P-0020", changes: [] })).toBeNull();
    expect(spcTermsOf("fx_conversion", { kind: "fx_conversion", proposal_id: "P-0021", buy_amount: "10.00", buy_currency: "EUR" })).toBeNull();
    // The kind inside the signed terms decides, not a column beside them.
    expect(spcTermsOf("invoice_payment", { ...invoiceTerms("P-0001", "1.00"), kind: "policy_change" })).toBeNull();
    // Money that is not a two-decimal string is not shown.
    expect(spcTermsOf("invoice_payment", { ...invoiceTerms("P-0001", "1.00"), amount: "1.5" })).toBeNull();
  });
});

describe("SPC: the runner accepts only what the browser showed for the signed terms", () => {
  it("accepts a matching browser-confirmed approval; it is stored, verifies again offline and runs", async () => {
    const { db, auth } = await world();
    const p = file(db, invoiceTerms("P-0001", "1850.00"));
    const signed = spcSign(auth, p.hash, browserPayment(spcTermsOf("invoice_payment", p.terms)!));
    expect(isSpcAssertion(signed)).toBe(true);
    expect(await submit(db, p, signed)).toMatchObject({ status: "approved" });
    expect(approvalSignatureRefusal(db, p.id)).toBeNull();
    expect((await reverifyPasskeyApprovals(db)).every((c) => c.ok)).toBe(true);
    expect(beginExecution(db, p.id, () => {}, T0).amount).toBe("1850.00");
  });

  const cases: [string, (shown: SpcTerms) => SpcClientPayment, RegExp][] = [
    ["a payee one character off", (s) => browserPayment({ ...s, payeeName: "Bergtex Textil GmbH." }), /payee/],
    ["a payee with a Cyrillic homoglyph (е for e)", (s) => browserPayment({ ...s, payeeName: "Bergtеx Textil GmbH" }), /payee/],
    ["a payee in another Unicode form (decomposed)", (s) => browserPayment({ ...s, payeeName: s.payeeName.replace("e", "é") }), /payee/],
    ["an amount one cent more", (s) => browserPayment({ ...s, value: "1850.01" }), /amount 1850\.01/],
    ["an amount one cent less", (s) => browserPayment({ ...s, value: "1849.99" }), /amount 1849\.99/],
    ["the same amount written otherwise (1850.0)", (s) => browserPayment({ ...s, value: "1850.0" }), /amount/],
    ["another currency", (s) => browserPayment({ ...s, currency: "USD" }), /currency USD/],
    ["a lower-case currency", (s) => browserPayment({ ...s, currency: "eur" }), /currency eur/],
    ["another top origin (framed by another site)", (s) => browserPayment(s, { topOrigin: "https://evil.example" }), /evil\.example/],
    ["another RP id in the payment", (s) => browserPayment(s, { rpId: "evil.example" }), /evil\.example/],
    ["an icon from another site", (s) => browserPayment(s, { instrument: { icon: "https://evil.example/i.png", displayName: s.displayName } }), /icon/],
    ["another proposal's instrument name", (s) => browserPayment(s, { instrument: { icon: `${ORIGIN}${SPC_ICON_PATH}`, displayName: "Purser P-0002" } }), /P-0002/],
    ["a payee website Purser never shows", (s) => browserPayment(s, { payeeOrigin: "https://bergtex.example" }), /website/],
    ["no payee name at all", (s) => { const { payeeName: _drop, ...rest } = browserPayment(s); void _drop; return rest; }, /payee/],
  ];
  for (const [what, payment, why] of cases) {
    it(`refuses ${what}; nothing is approved`, async () => {
      const { db, auth } = await world();
      const p = file(db, invoiceTerms("P-0001", "1850.00"));
      const out = await submit(db, p, spcSign(auth, p.hash, payment(spcTermsOf("invoice_payment", p.terms)!)));
      expect(out).toMatchObject({ status: "refused", message: expect.stringMatching(why) });
      expect(status(db, p.id)).toBe("PENDING_APPROVAL");
    });
  }

  it("refuses a page that had the browser show proposal A while the passkey signed proposal B (the open risk)", async () => {
    const { db, auth } = await world();
    const a = file(db, invoiceTerms("P-0001", "120.00", { payee: "Small Supplier BV" }));
    const b = file(db, invoiceTerms("P-0002", "9800.00"));
    // The lying script shows A in the browser's dialog, but asks for B's challenge.
    const out = await submit(db, b, spcSign(auth, b.hash, browserPayment(spcTermsOf("invoice_payment", a.terms)!)));
    expect(out).toMatchObject({ status: "refused", message: expect.stringMatching(/Small Supplier BV/) });
    expect(status(db, b.id)).toBe("PENDING_APPROVAL");
  });

  it("refuses a browser-confirmed signature over terms the browser cannot show (a policy change), and one whose type is neither", async () => {
    const { db, auth } = await world();
    const pol = file(db, { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: "P-0003", expires_at: EXPIRES, total: "0.60" });
    const fake: SpcTerms = { payeeName: PAYEE, currency: "EUR", value: "0.60", displayName: "Purser P-0003" };
    expect(await submit(db, pol, spcSign(auth, pol.hash, browserPayment(fake)))).toMatchObject({ status: "refused", message: expect.stringMatching(/cannot show|not one payee/) });
    const p = file(db, invoiceTerms("P-0004", "10.00"));
    expect(await submit(db, p, spcSign(auth, p.hash, browserPayment(spcTermsOf("invoice_payment", p.terms)!), "payment.create"))).toMatchObject({ status: "refused" });
  });

  it("refuses a browser-confirmed rejection: a rejection is signed with the passkey alone", async () => {
    const { db, auth } = await world();
    const p = file(db, invoiceTerms("P-0001", "10.00"));
    const { rejectionSha256 } = await import("../src/lib/terms.js");
    const r = auth.sign({ challenge: challengeFor(rejectionSha256(p.hash)), origin: ORIGIN, rpId: RP, counter: ++counter, payment: browserPayment(spcTermsOf("invoice_payment", p.terms)!) });
    expect(await processAssertion(db, item("assertion", { proposal_id: p.id, terms_sha256: p.hash, decision: "REJECTED", credential: r }, p.id), T0)).toMatchObject({ status: "refused" });
    expect(status(db, p.id)).toBe("PENDING_APPROVAL");
  });

  it("the synchronous re-check (execution guard) and the WebAuthn verifier give the same answers on SPC signatures", async () => {
    const { db, auth } = await world();
    const p = file(db, invoiceTerms("P-0001", "1850.00"));
    const pk = passkeyById(db, auth.credentialId)!;
    const shown = spcTermsOf("invoice_payment", p.terms)!;
    const rule = approvalRule("invoice_payment", undefined, p.terms);
    for (const [payment, ok] of [[browserPayment(shown), true], [browserPayment({ ...shown, value: "1850.01" }), false], [browserPayment({ ...shown, payeeName: "Bergtеx Textil GmbH" }), false]] as const) {
      const r = spcSign(auth, p.hash, payment);
      expect(verifyStoredSignature(r, p.hash, pk, rule).ok).toBe(ok);
      expect((await verifyApprovalSignature(r, p.hash, pk, 0, rule)).ok).toBe(ok);
      // Without the terms (a caller that cannot say what the browser had to show), never.
      expect(verifyStoredSignature(r, p.hash, pk).ok).toBe(false);
      expect((await verifyApprovalSignature(r, p.hash, pk, 0)).ok).toBe(false);
    }
    expect(checkSpcClientData(plainSign(auth, p.hash).response.clientDataJSON, { terms: shown, rpId: RP, origin: ORIGIN })).toMatchObject({ ok: false, reason: expect.stringMatching(/webauthn\.get/) });
  });
});

describe("approval.browser_confirmed_eur: the CFO's rule above an amount", () => {
  it("is CFO policy: off by default; lower or on tightens, higher or off loosens (Face ID)", () => {
    const db = openDb(":memory:");
    expect(currentPolicy(db).find((e) => e.key === "approval.browser_confirmed_eur")).toMatchObject({ value: "", display: expect.stringMatching(/^off/) });
    expect(loosens({ key: "approval.browser_confirmed_eur", from: "", to: "1000.00" })).toBe(false);
    expect(loosens({ key: "approval.browser_confirmed_eur", from: "1000.00", to: "500.00" })).toBe(false);
    expect(loosens({ key: "approval.browser_confirmed_eur", from: "1000.00", to: "5000.00" })).toBe(true);
    expect(loosens({ key: "approval.browser_confirmed_eur", from: "1000.00", to: "" })).toBe(true);
    expect(validateChange(db, { key: "approval.browser_confirmed_eur", from: "", to: "1000.00" })).toBeNull();
    expect(validateChange(db, { key: "approval.browser_confirmed_eur", from: "", to: "1000" })).not.toBeNull();
  });

  it("covers payments above the amount in euros; anything paid in no euro value counts as above; a policy change is not covered", () => {
    const db = openDb(":memory:");
    const req = (terms: unknown) => browserConfirmRequired(db, { kind: String((terms as { kind: string }).kind), terms_json: JSON.stringify(terms) });
    expect(req(invoiceTerms("P-1", "5000.00"))).toBe(false);
    set(db, "approval.browser_confirmed_eur", "1000.00");
    expect(req(invoiceTerms("P-1", "1000.00"))).toBe(false);
    expect(req(invoiceTerms("P-1", "1000.01"))).toBe(true);
    expect(req({ ...invoiceTerms("P-1", "10.00", { currency: "USD" }), kind: "supplier_payment" })).toBe(true);
    expect(req({ kind: "policy_change", proposal_id: "P-2", changes: [] })).toBe(false);
  });

  it("refuses a plain passkey approval above the amount; the browser-confirmed one approves; below it either does", async () => {
    const { db, auth } = await world();
    set(db, "approval.browser_confirmed_eur", "1000.00");
    const big = file(db, invoiceTerms("P-0001", "1850.00"));
    expect(await submit(db, big, plainSign(auth, big.hash))).toMatchObject({ status: "refused", message: expect.stringMatching(/browser's own payment confirmation/) });
    expect(status(db, big.id)).toBe("PENDING_APPROVAL");
    // A clientDataJSON that says webauthn.get but carries a payment member is a plain passkey signature: refused too.
    const dressed = auth.sign({ challenge: challengeFor(big.hash), origin: ORIGIN, rpId: RP, counter: ++counter, type: "webauthn.get", payment: browserPayment(spcTermsOf("invoice_payment", big.terms)!) });
    expect(await submit(db, big, dressed)).toMatchObject({ status: "refused", message: expect.stringMatching(/browser's own payment confirmation/) });
    expect(await submit(db, big, spcSign(auth, big.hash, browserPayment(spcTermsOf("invoice_payment", big.terms)!)))).toMatchObject({ status: "approved" });
    const small = file(db, invoiceTerms("P-0002", "999.99"));
    expect(await submit(db, small, plainSign(auth, small.hash))).toMatchObject({ status: "approved" });
  });

  it("the execution guard refuses a plain passkey approval above the amount before money moves, if the rule came after it", async () => {
    const { db, auth } = await world();
    const p = file(db, invoiceTerms("P-0001", "1850.00"));
    expect(await submit(db, p, plainSign(auth, p.hash))).toMatchObject({ status: "approved" });
    set(db, "approval.browser_confirmed_eur", "1000.00");
    expect(approvalSignatureRefusal(db, p.id)).toMatch(/Secure Payment Confirmation/);
    expect(() => beginExecution(db, p.id, () => {}, T0)).toThrow(/Secure Payment Confirmation/);
    expect(status(db, p.id)).not.toBe("EXECUTING");
  });

  it("the execution guard still refuses terms changed after a browser-confirmed signature (one cent)", async () => {
    const { db, auth } = await world();
    set(db, "approval.browser_confirmed_eur", "1000.00");
    const p = file(db, invoiceTerms("P-0001", "1850.00"));
    expect(await submit(db, p, spcSign(auth, p.hash, browserPayment(spcTermsOf("invoice_payment", p.terms)!)))).toMatchObject({ status: "approved" });
    // Whoever can write the database changes the amount by one cent and the stored hash with it.
    const changed = { ...p.terms, amount: "1850.01" } as Terms;
    db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = ?").run(JSON.stringify(changed), termsHash(changed), p.id);
    expect(approvalSignatureRefusal(db, p.id)).toMatch(/do not hash to the approved hash/);
    expect(() => beginExecution(db, p.id, () => {}, T0)).toThrow();
    expect(status(db, p.id)).not.toBe("EXECUTING");
  });
});

describe("SPC on the pages: what they are handed and how they ask", () => {
  it("the relay state hands the phone each payment's dialog, from the signed terms, and says when the company requires it", async () => {
    const { db } = await world();
    const p = file(db, invoiceTerms("P-0001", "1850.00"));
    file(db, { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: "P-0002", expires_at: EXPIRES, total: "0.60" });
    const shown = () => buildRelayState(db, { rpId: RP, relayToken: "t".repeat(64) }, T0).approvals.proposals;
    expect(shown().find((x) => x.proposal_id === p.id)!.spc).toEqual(spcTermsOf("invoice_payment", p.terms));
    expect(shown().find((x) => x.proposal_id === "P-0002")!.spc).toBeUndefined();
    set(db, "approval.browser_confirmed_eur", "1000.00");
    expect(shown().find((x) => x.proposal_id === p.id)!.spc).toEqual({ ...spcTermsOf("invoice_payment", p.terms), required: true });
  });

  it("the console asks the browser for SPC with the engine's dialog, keeps the security key out of it, and enrols SPC-capable keys", () => {
    const html = consolePage("n0nce", { origin: ORIGIN, rpId: RP, mailDomain: "example.test", engine: true });
    // The payment card and Pay all ready sign through approvalCredential; a high-risk payment's security key never uses SPC,
    // and neither does a key with a post-quantum worker leg (its PRF comes only through WebAuthn; cloud/src/pqHybridUi.ts).
    expect(scriptCalls(html, "approvalCredential").map((a) => a.join(","))).toEqual(expect.arrayContaining(["p,allow,keyNext||legged,pqExt()", "p,allow,key||legged,pqExt()"]));
    expect(html).toContain("const legged=!keyNext&&allow.some((a)=>!!pqLegOf(b64u(a.id)));");
    expect(html).toContain("const legged=!key&&allow.some((a)=>!!pqLegOf(b64u(a.id)));");
    // A new approval passkey is made through spcCreate with the PRF extension, so it can hold its worker leg.
    expect(html).toMatch(/spcCreate\([\s\S]{0,900}?attestation:'none',timeout:120000,extensions:pqExt\(\)\}\)/);
    expect(html).toContain("supportedMethods:'secure-payment-confirmation'");
    expect(html).toContain("payment:{isPayment:true}");
    // Two places make such a key: the approval key of its own, and a pilot's one passkey (cloud/src/firstKey.ts), which signs payments too.
    expect(scriptCalls(html, "spcCreate").map((a) => a.length)).toEqual([1, 1]); expect(html).toContain("spcCreate({...ask,extensions:pqExt()})");
  }, 30_000); // building the whole console page takes seconds on a busy machine
});
