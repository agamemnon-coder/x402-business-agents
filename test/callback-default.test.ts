// The call-back's default by kind of company (owner's decision, 10 Dec 2026, X-PLAN-062): ON for a real company, OFF
// for the public demo. A real company's engine writes Purser Cloud's defaults where it has no value yet
// (src/policy/companyDefaults.ts CLOUD_COMPANY_DEFAULTS), among them payee.callback_verify "on"; a /try visitor's test
// company gets the demo's own values (TRY_DEMO_DEFAULTS), the call-back "off"; which a company gets is decided by
// companyDefaultsFor alone. The hold itself is the execution guard's (src/policy/approvals.ts beginExecution through
// src/policy/callbackVerify.ts callbackRefusal).
// Refusals first: a real company's first payment to a changed account is refused by the guard, at any amount, until a
// person's passkey recorded a CONFIRMED call-back; turning the default off is a loosening (Face ID), whether the value
// was written or is still unset; the phone's tighten-only path cannot carry it. Then: the same payment in a /try test
// company runs as before; a CFO's own "off" is never overwritten by the default and is respected.
// Breaks if a real company starts without the hold, if a demo company starts with it, if the default overwrites a value
// the company set, or if leaving "on" (or an unset value) for "off" stops counting as a loosening.
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal, nextProposalId, onlyTightens } from "../src/policy/approvals.js";
import { addSupplierContact, CALLBACK_KEY, changeOfPayeeChange, openCallbackTask, recordCallbackOutcome, statementToSign, type CallbackOutcome } from "../src/policy/callbackVerify.js";
import { applyCompanyDefaults, CLOUD_COMPANY_DEFAULTS, companyDefaultsFor, isDemoCompany, SYSTEM_DEFAULT_EVENT, TEST_RUN_DEFAULTS, TRY_DEMO_DEFAULTS } from "../src/policy/companyDefaults.js";
import { FRAUD_DEFENSE_DEFAULTS } from "../src/policy/fraudDefenseRule.js";
import { loosens } from "../src/policy/loosens.js";
import { checkThenProposePayeeChange, executePayeeChange, recordVerification, requestPayeeChange } from "../src/policy/payeeChange.js";
import { currentPolicy, policyValue, validateChange } from "../src/policy/rules.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { standInBank } from "./support/standInBank.js";
import { approveSigned, TEST_ORIGIN, TEST_RP, testPasskey } from "./support/signedApproval.js";

const T0 = new Date("2026-12-10T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const BEFORE = new Date("2026-11-01T09:00:00Z");
const OLD = "DE89370400440532013000";
const NEW = "DE02100100100006820101";
const VENDOR = "Bergtex Textil GmbH";
const INVOICE = "BTX-2026-12";
const KNOWN_PHONE = "+49 7121 555 0199";
/** After a real company's 10-minute cancel window (also one of Purser Cloud's defaults), so only the call-back holds. */
const RUN_AT = at(20);
let counter = 0;

function set(db: DB, key: string, value: string): void {
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, T0.toISOString());
}

/** A company as its engine's seed starts it: `tenantId` decides whose defaults, as in Purser Cloud. */
function company(tenantId: string, own: Record<string, string> = {}): DB {
  const db = openDb(":memory:");
  for (const [k, v] of Object.entries(own)) set(db, k, v);
  applyCompanyDefaults(db, companyDefaultsFor(tenantId), T0);
  return db;
}

/** The supplier's bank details change at T0 (the three steps of a payee change); answers the new account's payee. */
async function changed(db: DB): Promise<{ ben: string; changeId: string }> {
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_old', ?, ?, ?, 'COBADEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, OLD.slice(-4), ibanSha(OLD));
  db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, extracted_json, status) VALUES (?, ?, '1850.00', 'EUR', '2026-12-20', ?, 'PBNKDEFFXXX', 'd', ?, 'BLOCKED')")
    .run(INVOICE, VENDOR, ibanSha(NEW), JSON.stringify({ note: "Our bank details changed." }));
  const c = requestPayeeChange(db, { vendor: VENDOR, iban: NEW, bic: "PBNKDEFFXXX", source: INVOICE }, "treasury", T0);
  recordVerification(db, c.change_id, { by: "max", how: "called the number on our 2025 contract; confirmed the new account", actor: "human" }, T0);
  const p = await checkThenProposePayeeChange(db, standInBank(), c.change_id, "treasury", T0);
  // A real company has four eyes on (Purser Cloud's default), and a payee change takes two people at any amount.
  if (approveSigned(db, p.proposal_id, T0) === "PENDING_APPROVAL") approveSigned(db, p.proposal_id, T0, "controller");
  await executePayeeChange(db, new FakeAirwallex(), p.proposal_id, T0);
  const ben = (db.prepare("SELECT beneficiary_id FROM beneficiaries WHERE name = ? AND status = 'ACTIVE'").get(VENDOR) as { beneficiary_id: string }).beneficiary_id;
  return { ben, changeId: c.change_id };
}

/** The first payment to the new account, approved with the CFO's passkey. */
function pay(db: DB, ben: string, amount = "1850.00"): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(600).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: "EUR", vendor: VENDOR, invoice_no: `BTX-${id}`, beneficiary_id: ben, iban_last4: NEW.slice(-4), bic: "PBNKDEFFXXX" } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, at(1));
  approveSigned(db, id, at(1));
  return id;
}
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

function signed(db: DB, taskId: string, outcome: CallbackOutcome, auth: FakeAuthenticator, now: Date) {
  const s = statementToSign(db, taskId, outcome, now);
  return { taskId, outcome, recordedAt: now.toISOString(), response: auth.sign({ challenge: s.challenge, origin: TEST_ORIGIN, rpId: TEST_RP, counter: ++counter }) };
}

describe("which defaults a company starts with (companyDefaultsFor, the one place)", () => {
  it("a /try visitor's test company is the demo's; every other company is a real company with Purser Cloud's", () => {
    expect(isDemoCompany("t_try_ab12cd34ef567890")).toBe(true);
    expect(isDemoCompany("t_northwind1")).toBe(false);
    expect(companyDefaultsFor("t_try_ab12cd34ef567890")).toBe(TRY_DEMO_DEFAULTS);
    expect(companyDefaultsFor("t_northwind1")).toBe(CLOUD_COMPANY_DEFAULTS);
    // A test run's own values (ENGINE_TEST_DEFAULTS=on) replace a real company's only; a /try company stays the demo's.
    expect(companyDefaultsFor("t_northwind1", TEST_RUN_DEFAULTS)).toBe(TEST_RUN_DEFAULTS);
    expect(companyDefaultsFor("t_try_ab12cd34ef567890", TEST_RUN_DEFAULTS)).toBe(TRY_DEMO_DEFAULTS);
    expect(CLOUD_COMPANY_DEFAULTS.values[CALLBACK_KEY]).toBe("on");
    expect(TRY_DEMO_DEFAULTS.values[CALLBACK_KEY]).toBe("off");
    expect(TEST_RUN_DEFAULTS.values[CALLBACK_KEY]).toBe("off");
    // The rule's own fallback, for a ledger no engine seeded (the runner's demo ledger): off, as before.
    expect(FRAUD_DEFENSE_DEFAULTS[CALLBACK_KEY]).toBe("off");
  });

  it("a real company starts with the call-back on, labelled as Purser Cloud's default and shown in its policy; a demo company with it off, labelled as the demo's", () => {
    const real = company("t_northwind1");
    expect(policyValue(real, CALLBACK_KEY)).toBe("on");
    const rec = JSON.parse((real.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ?").get(SYSTEM_DEFAULT_EVENT, CALLBACK_KEY) as { payload_json: string }).payload_json) as { value: string; label: string };
    expect(rec).toEqual({ key: CALLBACK_KEY, value: "on", label: expect.stringMatching(/Purser Cloud's secure default/) });
    expect(currentPolicy(real).find((e) => e.key === CALLBACK_KEY)).toMatchObject({ value: "on" });
    const demo = company("t_try_ab12cd34ef567890");
    expect(policyValue(demo, CALLBACK_KEY)).toBe("off");
    const drec = JSON.parse((demo.prepare("SELECT payload_json FROM audit_log WHERE event = ? AND subject = ?").get(SYSTEM_DEFAULT_EVENT, CALLBACK_KEY) as { payload_json: string }).payload_json) as { label: string };
    expect(drec.label).toMatch(/hands-on demo's own value/);
  });
});

describe("a real company's first payment to a new or changed account", () => {
  it("is refused by the execution guard (at any amount) until a person's passkey recorded a CONFIRMED call-back; then it runs", async () => {
    const db = company("t_northwind1");
    const { ben, changeId } = await changed(db);
    addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "contract", sourceRef: "Rahmenvertrag 2025" }, "human", BEFORE);
    const small = pay(db, ben, "10.00");
    expect(() => beginExecution(db, small, () => {}, RUN_AT)).toThrow(`${small}: call-back: ${VENDOR}'s account …0101 is new or changed and has no call-back confirmed on a known contact`);
    const id = pay(db, ben);
    expect(() => beginExecution(db, id, () => {}, RUN_AT)).toThrow(/call-back: .* has no call-back confirmed on a known contact/);
    expect([status(db, small), status(db, id)]).toEqual(["APPROVED", "APPROVED"]);
    // An open task and a NO_ANSWER attempt do not lift it.
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(21));
    const max = testPasskey(db, "max", at(21));
    recordCallbackOutcome(db, signed(db, t.task_id, "NO_ANSWER", max, at(22)), "human", at(22));
    expect(() => beginExecution(db, id, () => {}, at(23))).toThrow(/call-back/);
    // A person's passkey over CONFIRMED_ON_KNOWN_CONTACT: the payment runs.
    recordCallbackOutcome(db, signed(db, t.task_id, "CONFIRMED_ON_KNOWN_CONTACT", max, at(24)), "human", at(24));
    beginExecution(db, id, () => {}, at(25));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("in a demo (/try test-money) company runs as before: no call-back is asked", async () => {
    const db = company("t_try_ab12cd34ef567890");
    const { ben } = await changed(db);
    const id = pay(db, ben);
    beginExecution(db, id, () => {}, RUN_AT);
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("an explicit off the company already has is never overwritten by the default, and is respected", async () => {
    const db = company("t_northwind1", { [CALLBACK_KEY]: "off" });
    expect(policyValue(db, CALLBACK_KEY)).toBe("off");
    expect(db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ?").get(SYSTEM_DEFAULT_EVENT, CALLBACK_KEY)).toBeUndefined();
    // A second start writes nothing over it either.
    expect(applyCompanyDefaults(db, CLOUD_COMPANY_DEFAULTS, at(1))).toEqual([]);
    const { ben } = await changed(db);
    const id = pay(db, ben);
    beginExecution(db, id, () => {}, RUN_AT);
    expect(status(db, id)).toBe("EXECUTING");
  });
});

/** A person erased in Purser Cloud (src/engine/host.ts forgetPasskey): their key revoked and its label rewritten, so its seal no longer matches. */
const erase = (db: DB, auth: FakeAuthenticator) => db.prepare("UPDATE passkeys SET status = 'REVOKED', label = '[erased]' WHERE credential_id = ?").run(auth.credentialId);

describe("a recorded denial holds the account, fail closed (review of 5a5ae14d, item 4)", () => {
  it("every denial counts, not only the first FAILED task: a later valid DENIED holds even when an earlier denial's key no longer verifies", async () => {
    // The policy off, so only the denial can hold (it holds whatever the policy says).
    const db = company("t_northwind1", { [CALLBACK_KEY]: "off" });
    const { ben, changeId } = await changed(db);
    addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "contract" }, "human", BEFORE);
    const olga = testPasskey(db, "olga", at(21));
    const max = testPasskey(db, "max", at(21));
    const t1 = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(21));
    recordCallbackOutcome(db, signed(db, t1.task_id, "DETAILS_DIFFER", olga, at(22)), "human", at(22));
    const t2 = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(23));
    recordCallbackOutcome(db, signed(db, t2.task_id, "DENIED_BY_SUPPLIER", max, at(23)), "human", at(23));
    erase(db, olga);
    const id = pay(db, ben);
    expect(() => beginExecution(db, id, () => {}, RUN_AT)).toThrow(/call-back: .* answered (DETAILS_DIFFER|DENIED_BY_SUPPLIER) on its known contact/);
    expect(status(db, id)).toBe("APPROVED");
  });

  it("a denial whose recorder was erased since (the key revoked, the seal broken) still holds", async () => {
    const db = company("t_northwind1", { [CALLBACK_KEY]: "off" });
    const { ben, changeId } = await changed(db);
    addSupplierContact(db, { vendor: VENDOR, kind: "phone", value: KNOWN_PHONE, source: "contract" }, "human", BEFORE);
    const olga = testPasskey(db, "olga", at(21));
    const t = openCallbackTask(db, changeOfPayeeChange(db, changeId), "treasury", at(21));
    recordCallbackOutcome(db, signed(db, t.task_id, "DENIED_BY_SUPPLIER", olga, at(22)), "human", at(22));
    erase(db, olga);
    const id = pay(db, ben);
    expect(() => beginExecution(db, id, () => {}, RUN_AT)).toThrow(`${id}: call-back: ${VENDOR} answered DENIED_BY_SUPPLIER on its known contact (${t.task_id})`);
    expect(status(db, id)).toBe("APPROVED");
  });
});

describe("turning a real company's default off", () => {
  it("is a loosening (the CFO's passkey), from the written default and from an unset value alike", () => {
    const db = company("t_northwind1");
    const change = { key: CALLBACK_KEY, from: policyValue(db, CALLBACK_KEY), to: "off" };
    expect(change.from).toBe("on");
    expect(validateChange(db, change)).toBeNull();
    expect(loosens(change)).toBe(true);
    // Unset (a real company's default before its engine wrote it): leaving it for off, or for anything but on, loosens.
    expect(loosens({ key: CALLBACK_KEY, from: "", to: "off" })).toBe(true);
    expect(loosens({ key: CALLBACK_KEY, from: "", to: "" })).toBe(true);
    expect(loosens({ key: CALLBACK_KEY, from: "", to: "on" })).toBe(false);
    expect(loosens({ key: CALLBACK_KEY, from: "off", to: "on" })).toBe(false);
  });

  it("cannot ride the phone's tighten-only path: a policy change that carries it is not only tightening", () => {
    const terms = { schema: TERMS_SCHEMA, kind: "policy_change", changes: [{ key: CALLBACK_KEY, from: "on", to: "off" }] };
    expect(onlyTightens(JSON.stringify(terms))).toBe(false);
    // Turning it back on only tightens.
    expect(onlyTightens(JSON.stringify({ ...terms, changes: [{ key: CALLBACK_KEY, from: "off", to: "on" }] }))).toBe(true);
  });
});
