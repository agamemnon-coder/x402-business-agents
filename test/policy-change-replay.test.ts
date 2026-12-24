// Money-path review, 24 Dec 2026: a change of the CFO policy runs once, so the CFO's signature stands behind one row of
// the audit log. Whoever can write the ledger's file, and holds no key, could write the row of an old signed change into
// the log again (a true copy: the proposal, its terms and its signature are all still there) and set the settings row, and
// every reader of "the last change on record" gave back what the CFO had since taken away: a higher limit to pay alone, a
// revoked task mandate, an entity closed to the agent, a card's old limit. Now a signed change counts at its first row
// only (src/lib/policyRows.ts), for each of them. Each reader here: the copy is refused, a newly signed change still
// works, and what tightens still works at once. Test money, software passkeys, no network.
import { afterEach, describe, expect, it } from "vitest";
import { audit, verifyAuditChain } from "../src/audit/log.js";
import { checkpointRefusal, writeCheckpoint } from "../src/audit/checkpointer.js";
import { openDb, type DB } from "../src/db/open.js";
import { executePolicyChange, proposePolicyChange } from "../src/executors/policyChange.js";
import { TRIAL_DEFAULT_LABEL } from "../src/lib/aloneRule.js";
import { repeatsEarlierChange } from "../src/lib/policyRows.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { approvalMethodChecks } from "../src/passkey/webauthn.js";
import { ALONE_KEY, aloneLimitInForce, setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, beginExecution, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { allowedCardLimits, cardControlRefusal, cardRaiseRefusal } from "../src/policy/cardRaise.js";
import { stopState } from "../src/policy/emergencyStop.js";
import { mayPayFrom, payFromKey, registerEntity } from "../src/policy/entities.js";
import { PRACTICE_LIMIT_ON, practiceLimit, practiceLimitInForce, switchPracticeLimitOn } from "../src/policy/practiceAlone.js";
import { changeSecuritySettings } from "../src/policy/securitySettings.js";
import { policyApprovalCheck } from "../src/policy/signedApproval.js";
import { mandateKey, type TaskMandate } from "../src/policy/taskMandateCore.js";
import { grantChange, mandateInForce, narrowTaskMandate, revokeTaskMandate } from "../src/policy/taskMandates.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";
import { forger } from "./support/forgedApproval.js";
import { approveSigned } from "./support/signedApproval.js";
import { withTestDefaults } from "./support/testDefaults.js";

const NOW = new Date("2026-11-20T10:00:00Z");
const { forgeApproval, forgeRow } = forger(NOW);
const ledger = () => withTestDefaults(openDb(":memory:"));
const set = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, NOW.toISOString());

/** A policy change the CFO signs with the passkey, run as the product runs it. */
function signs(db: DB, key: string, to: string): string {
  const id = proposePolicyChange(db, { changes: [{ key, to }], reason: "test" }, "human", NOW).proposal_id;
  approveSigned(db, id, NOW);
  executePolicyChange(db, id, NOW);
  return id;
}
/** The audit row of change `id`, word for word, at the end of the log again, hashed right, and the settings row it once wrote. */
function writeAgain(db: DB, id: string, key: string): void {
  const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'policy.changed' AND subject = ? AND json_extract(payload_json, '$.proposal_id') = ? ORDER BY seq LIMIT 1").get(key, id) as { payload_json: string };
  const payload = JSON.parse(row.payload_json) as { to: string };
  forgeRow(db, key, "policy.changed", payload);
  set(db, key, payload.to);
  expect(verifyAuditChain(db).ok).toBe(true);
}
function invoice(db: DB, amount: string, vendor = "Bergtex Textil GmbH"): { id: string; sha: string } {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-11-20T11:00:00Z", amount, currency: "EUR", vendor, beneficiary_name: vendor } as Terms;
  return { id, sha: createProposal(db, { terms, createdBy: "treasury" }, NOW).terms_sha256 };
}
const alone = (db: DB, id: string, limit: string) =>
  approveWithinLimit(db, { proposalId: id, limit: { currency: "EUR", amount: limit }, rule: `within the EUR ${limit} limit`, agent: "payer", invoice: { issueDate: "2026-11-12" } }, NOW);
/** Code's approval written straight into the ledger, with the record it needs. */
function forgeAlone(db: DB, p: { id: string; sha: string }, said: Record<string, unknown>): void {
  forgeApproval(db, p.id, p.sha, "policy");
  db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(p.id);
  forgeRow(db, p.id, "proposal.within_limit", { terms_sha256: p.sha, agent: "payer", ...said });
}
const runs = (db: DB, id: string) => { try { return beginExecution<Terms & { amount: string }>(db, id, () => {}, NOW).amount; } catch (e) { return (e as Error).message; } };

let fx: CheckpointFixture | null = null;
afterEach(() => { fx?.restore(); fx = null; });

describe.each([["no checkpoint key", false], ["a checkpoint key configured", true]])("the limit an agent pays alone up to, with %s", (_name, keyed) => {
  it("an old, higher signed limit written into the log again is no limit: nothing is approved by code, and nothing so approved runs", () => {
    if (keyed) fx = useCheckpointKey();
    const db = ledger();
    const high = signs(db, ALONE_KEY, "2000.00");
    const low = signs(db, ALONE_KEY, "100.00");
    if (keyed) expect(writeCheckpoint(db)).toMatchObject({ ok: true });
    expect(alone(db, invoice(db, "1500.00").id, "100.00")).toMatchObject({ ok: false });
    writeAgain(db, high, ALONE_KEY);
    if (keyed) expect(checkpointRefusal(db, "payment", NOW)).toBeNull(); // the checkpoint does not see it: the row is a true one
    const p = invoice(db, "1500.00");
    const byCode = alone(db, p.id, "2000.00");
    // The execution guard on its own too: code's approval written into the ledger beside it.
    if (!byCode.ok) forgeAlone(db, p, { limit: "EUR 2000.00", limit_source: `signed by the CFO with the passkey (${high})` });
    expect({ byCode, ran: runs(db, p.id) }).toEqual({
      byCode: { ok: false, reason: expect.stringMatching(/no limit to pay alone is in force/) as string },
      ran: expect.stringMatching(/no limit to pay alone was in force then/) as string,
    });
    expect(aloneLimitInForce(db)).toBeNull();
    expect(approvalMethodChecks(db).find((c) => c.what === `approval ${p.id}`)).toMatchObject({ ok: false });
    // The limit the CFO did sign last, written again, is a copy too: the CFO signs every payment until a new one.
    writeAgain(db, low, ALONE_KEY);
    expect(aloneLimitInForce(db)).toBeNull();
    // A newly signed change of the same amount works, for the approval and for the guard.
    const again = signs(db, ALONE_KEY, "2000.00");
    expect(aloneLimitInForce(db)).toMatchObject({ amount: "2000.00", source: { kind: "signed", proposal_id: again } });
    const q = invoice(db, "1500.00", "Alpenwolle AG");
    expect(alone(db, q.id, "2000.00")).toEqual({ ok: true });
    expect(runs(db, q.id)).toBe("1500.00");
    // And lowering it, or taking it away, always does.
    signs(db, ALONE_KEY, "50.00");
    expect(aloneLimitInForce(db)?.amount).toBe("50.00");
    signs(db, ALONE_KEY, "");
    expect(aloneLimitInForce(db)).toBeNull();
  });

  it("a payment approved while the first row stood still stands once a copy is written after it", () => {
    if (keyed) fx = useCheckpointKey();
    const db = ledger();
    const high = signs(db, ALONE_KEY, "2000.00");
    const p = invoice(db, "1500.00");
    expect(alone(db, p.id, "2000.00")).toEqual({ ok: true });
    signs(db, ALONE_KEY, "100.00");
    writeAgain(db, high, ALONE_KEY);
    expect(policyApprovalCheck(db, p.id, { signature: true })).toMatchObject({ ok: true, limit: { source: { proposal_id: high } } });
    expect(runs(db, p.id)).toBe("1500.00");
  });
});

describe("a default nobody signed never comes back over what the CFO decided", () => {
  it("a test company's labelled default counts until the CFO's first change of the limit, never after it", () => {
    const db = ledger();
    expect(setSystemDefaultAloneLimit(db, "700.00", NOW, TRIAL_DEFAULT_LABEL)).toBe(true);
    expect(aloneLimitInForce(db)?.amount).toBe("700.00");
    signs(db, ALONE_KEY, "100.00");
    forgeRow(db, ALONE_KEY, "policy.system_default", { key: ALONE_KEY, value: "700.00", label: TRIAL_DEFAULT_LABEL });
    set(db, ALONE_KEY, "700.00");
    expect(aloneLimitInForce(db)).toBeNull();
    const p = invoice(db, "600.00");
    expect(alone(db, p.id, "700.00")).toMatchObject({ ok: false });
    forgeAlone(db, p, { limit: "EUR 700.00", limit_source: TRIAL_DEFAULT_LABEL });
    expect(runs(db, p.id)).toMatch(/no limit to pay alone was in force then/);
  });

  it("nor does the practice limit, switched on again in the log after the CFO's own", () => {
    const db = ledger();
    expect(switchPracticeLimitOn(db, "max", NOW)).toBe("on");
    expect(practiceLimitInForce(db)).not.toBeNull();
    signs(db, ALONE_KEY, "100.00");
    signs(db, ALONE_KEY, "");
    audit(db, "human", PRACTICE_LIMIT_ON, "practice", { by: "max", amount: "500.00", currency: "EUR" }, NOW);
    expect(practiceLimit(db)).toBeNull();
    expect(practiceLimitInForce(db)).toBeNull();
  });
});

describe("a task mandate", () => {
  const NOVEMBER: TaskMandate = {
    agent: "treasury", purpose: "pay November supplier invoices", kinds: ["invoice_payment"], invoice_month: "2026-11",
    currency: "EUR", total: "5000.00", payees: ["Alpenwolle AG", "Bergtex Textil GmbH"], from: "2026-11-01", until: "2026-11-30", status: "active",
  };
  const KEY = mandateKey("nov")!;
  const grant = (db: DB) => { const g = grantChange("nov", NOVEMBER); return signs(db, g.key, g.to); };

  it("revoked, then its grant written into the log again: still revoked for approval and execution; only a new signed grant brings it back, and narrowing works at once", () => {
    const db = ledger();
    signs(db, ALONE_KEY, "2000.00");
    const first = grant(db);
    revokeTaskMandate(db, "nov", "task done", "max", NOW);
    const revoked = (db.prepare("SELECT value FROM settings WHERE key = ?").get(KEY) as { value: string }).value;
    writeAgain(db, first, KEY);
    expect(mandateInForce(db, "nov")).toBeNull();
    const p = invoice(db, "100.00");
    expect(alone(db, p.id, "2000.00")).toMatchObject({ ok: false, code: "mandate" });
    forgeAlone(db, p, { amount: "100.00", limit: "EUR 2000.00", mandate: "nov" });
    expect(runs(db, p.id)).toMatch(/approved by the policy, but .*mandate/);
    set(db, KEY, revoked);
    const second = grant(db);
    expect(mandateInForce(db, "nov")).toMatchObject({ granted_by: second });
    const q = invoice(db, "100.00", "Alpenwolle AG");
    expect(alone(db, q.id, "2000.00")).toEqual({ ok: true });
    expect(runs(db, q.id)).toBe("100.00");
    narrowTaskMandate(db, "nov", { ...NOVEMBER, total: "500.00" }, "max", NOW);
    expect(mandateInForce(db, "nov")?.mandate.total).toBe("500.00");
    // Narrowed, then the wider grant again: not in force.
    writeAgain(db, second, KEY);
    expect(mandateInForce(db, "nov")).toBeNull();
  });
});

describe("the legal entity an agent may pay from", () => {
  it("closed by the CFO, then the old 'allowed' written into the log again: still closed; newly signed, open; closing always works", () => {
    const db = ledger(), key = payFromKey("uk-ltd", "treasury");
    registerEntity(db, "system", { id: "uk-ltd", name: "Northwind Outdoor Ltd", country: "GB", currency: "GBP", funding_account: "acct_nwltd_0001" });
    const open = signs(db, key, "allowed");
    expect(mayPayFrom(db, "treasury", "uk-ltd")).toBe(true);
    signs(db, key, "blocked");
    writeAgain(db, open, key);
    expect(mayPayFrom(db, "treasury", "uk-ltd")).toBe(false);
    set(db, key, "blocked");
    signs(db, key, "allowed");
    expect(mayPayFrom(db, "treasury", "uk-ltd")).toBe(true);
    signs(db, key, "blocked");
    expect(mayPayFrom(db, "treasury", "uk-ltd")).toBe(false);
  });
});

describe("a card's limit and its other controls", () => {
  it("lowered, then the old raise written into the log again: the raise is refused; newly signed, it passes; lowering is never asked about", async () => {
    const db = ledger(), key = "card.sourcing.per_tx";
    const raise = signs(db, key, "50.00");
    expect(await cardRaiseRefusal(db, "sourcing", "per_tx", 5000)).toBeNull();
    signs(db, key, "20.00");
    writeAgain(db, raise, key);
    expect(await cardRaiseRefusal(db, "sourcing", "per_tx", 5000)).toMatch(new RegExp(`the last change of ${key} is a copy of ${raise}`));
    set(db, key, "20.00");
    signs(db, key, "50.00");
    expect(await cardRaiseRefusal(db, "sourcing", "per_tx", 5000)).toBeNull();
    // The Security area's lower limit, at once and unsigned: from then on the old raise counts for nothing.
    expect(changeSecuritySettings(db, [{ key, to: "10.00" }], { by: "max", freshPasskey: false }, NOW)).toMatchObject({ ok: true, applied: [{ key, to: "10.00" }] });
    expect(await cardRaiseRefusal(db, "sourcing", "per_tx", 5000)).not.toBeNull();
    const hours = "card.sourcing.hours", WIDE = "Mon-Sun 06:00-22:00 Europe/Amsterdam";
    const wide = signs(db, hours, WIDE);
    signs(db, hours, "Mon-Fri 08:00-18:00 Europe/Amsterdam");
    writeAgain(db, wide, hours);
    expect(await cardControlRefusal(db, hours, WIDE, true, (to) => to === WIDE)).toMatch(/is a copy of/);
  });

  // The review of 24 Dec: the value was read from the signed terms and never compared with the row, so a row naming the old
  // raise with its value left out, or written another way, was not seen as a copy and gave the old limit back.
  const WIDE = "Mon-Sun 06:00-22:00 Europe/Amsterdam", NARROW = "Mon-Fri 08:00-18:00 Europe/Amsterdam";
  it.each([
    ["the value written another way", (id: string, to: string) => ({ to: `${to} `, proposal_id: id })],
    ["one digit less", (id: string, to: string) => ({ to: to.slice(0, -1), proposal_id: id })],
    ["no value", (id: string) => ({ proposal_id: id })],
    ["a value that is no text", (id: string, to: string) => ({ to: [to], proposal_id: id })],
    ["the proposal's id in a list", (id: string, to: string) => ({ to, proposal_id: [id] })],
    ["no proposal", (_id: string, to: string) => ({ to })],
  ])("lowered, then a row naming the old signed raise with %s: refused, for a limit, the hours, the merchant categories and the currencies", async (_what, said) => {
    const db = ledger();
    const cases: [string, string, string, () => Promise<string | null>][] = [
      ["card.sourcing.per_tx", "50.00", "20.00", () => cardRaiseRefusal(db, "sourcing", "per_tx", 5000)],
      ["card.sourcing.hours", WIDE, NARROW, () => cardControlRefusal(db, "card.sourcing.hours", WIDE, true, (to) => to === WIDE)],
      ["card.sourcing.mccs", "5734,5817", "5734", () => cardControlRefusal(db, "card.sourcing.mccs", "5734,5817", false, (to) => to === "5734,5817")],
      ["card.sourcing.currencies", "EUR,USD", "EUR", () => cardControlRefusal(db, "card.sourcing.currencies", "EUR,USD", false, (to) => to === "EUR,USD")],
    ];
    for (const [key, wide, narrow, refusal] of cases) {
      const old = signs(db, key, wide);
      expect(await refusal(), key).toBeNull();
      signs(db, key, narrow);
      forgeRow(db, key, "policy.changed", { key, ...said(old, wide) });
      set(db, key, wide);
      expect(verifyAuditChain(db).ok).toBe(true);
      expect(await refusal(), key).toMatch(/is a copy of|does not say|names no policy change/);
    }
    // What the card is given: it keeps the lower limit.
    const has = { perTxCents: 2000, monthlyCents: 10000, currency: "EUR" as const };
    expect((await allowedCardLimits(db, "sourcing", has, { ...has, perTxCents: 5000 })).limits).toEqual(has);
    set(db, "card.sourcing.per_tx", "20.00");
    signs(db, "card.sourcing.per_tx", "50.00");
    expect((await allowedCardLimits(db, "sourcing", has, { ...has, perTxCents: 5000 })).limits.perTxCents).toBe(5000);
  });

  // The second review of 24 Dec. Each of the card's controls, and how a wider value of it is asked for.
  const CONTROLS: [string, string, string, (db: DB) => Promise<string | null>][] = [
    ["card.sourcing.per_tx", "50.00", "20.00", (db) => cardRaiseRefusal(db, "sourcing", "per_tx", 5000)],
    ["card.sourcing.hours", WIDE, NARROW, (db) => cardControlRefusal(db, "card.sourcing.hours", WIDE, true, (to) => to === WIDE)],
    ["card.sourcing.mccs", "5734,5817", "5817", (db) => cardControlRefusal(db, "card.sourcing.mccs", "5734,5817", false, (to) => to === "5734,5817")],
    ["card.sourcing.currencies", "EUR,USD", "USD", (db) => cardControlRefusal(db, "card.sourcing.currencies", "EUR,USD", false, (to) => to === "EUR,USD")],
  ];
  /** A change the CFO signs that never runs: the value it replaces moved to `narrow` meanwhile. */
  function signedNeverRan(db: DB, key: string, wide: string, narrow: string): string {
    const id = proposePolicyChange(db, { changes: [{ key, to: wide }], reason: "test" }, "human", NOW).proposal_id;
    approveSigned(db, id, NOW);
    signs(db, key, narrow);
    expect(() => executePolicyChange(db, id, NOW)).toThrow();
    return id;
  }

  it.each(CONTROLS)("%s: a raise the CFO signed that never ran, with the first row naming it written into the log: refused; signed anew and run, it passes", async (key, wide, narrow, refusal) => {
    const db = ledger(), id = signedNeverRan(db, key, wide, narrow);
    expect(db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id)).toEqual({ status: "APPROVED" });
    forgeRow(db, key, "policy.changed", { key, from: narrow, to: wide, proposal_id: id });
    set(db, key, wide);
    expect(verifyAuditChain(db).ok).toBe(true);
    expect(await refusal(db)).toBe(`the last change of ${key} names ${id}, which never ran: it is APPROVED, not EXECUTED`);
    if (key === "card.sourcing.per_tx") {
      const has = { perTxCents: 2000, monthlyCents: 10000, currency: "EUR" as const };
      expect((await allowedCardLimits(db, "sourcing", has, { ...has, perTxCents: 5000 })).limits).toEqual(has);
    }
    set(db, key, narrow);
    signs(db, key, wide);
    expect(await refusal(db)).toBeNull();
  });

  // The status is written EXECUTED here, so that what refuses is the row's own value alone: no copy, a change of this key,
  // its signature genuine.
  it.each([["another value", { to: "50.0" }], ["no value", {}]])("the only row naming a signed change of the same limit says %s: refused", async (_what, said) => {
    const db = ledger(), key = "card.sourcing.per_tx", id = signedNeverRan(db, key, "50.00", "20.00");
    db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(id);
    forgeRow(db, key, "policy.changed", { key, ...said, proposal_id: id });
    set(db, key, "50.00");
    expect(await cardRaiseRefusal(db, "sourcing", "per_tx", 5000)).toBe(`the last change of ${key} does not say what ${id} signed: 50.00`);
  });

  it("a row naming a signed change of another limit is refused, also the first time it is named", async () => {
    const db = ledger(), key = "card.sourcing.per_tx";
    const other = signs(db, "card.sourcing.monthly", "90.00");
    forgeRow(db, key, "policy.changed", { key, to: "50.00", proposal_id: other });
    expect(await cardRaiseRefusal(db, "sourcing", "per_tx", 5000)).toMatch(/sets nothing, not 50\.00/);
  });
});

describe("a repeated change is known by the change it names, whatever value the row says", () => {
  const row = (seq: number, p: object) => ({ seq, payload_json: JSON.stringify(p) });
  it("the same proposal a second time is a copy; another one, or the first row, is not", () => {
    const first = row(1, { proposal_id: "P-1", to: "50.00" });
    for (const to of [{ to: "50.00" }, { to: "50.0" }, { to: null }, {}]) expect(repeatsEarlierChange([first, row(2, { proposal_id: "P-1", ...to })], row(2, { proposal_id: "P-1", ...to }))).toBe(true);
    expect(repeatsEarlierChange([first, row(2, { proposal_id: "P-2", to: "50.00" })], row(2, { proposal_id: "P-2", to: "50.00" }))).toBe(false);
    expect(repeatsEarlierChange([first, row(2, { proposal_id: "P-1" })], first)).toBe(false);
  });
});

describe("the emergency stop", () => {
  it("is pulled at once, and a copy of an old change is never named as the one that set it", () => {
    const db = ledger();
    signs(db, "freeze", "on");
    const off = signs(db, "freeze", "off");
    const on = signs(db, "freeze", "on");
    expect(stopState(db)).toMatchObject({ on: true, proposal_id: on });
    writeAgain(db, off, "freeze");
    expect(stopState(db).proposal_id).toBeNull();
    const last = signs(db, "freeze", "on");
    expect(stopState(db)).toMatchObject({ on: true, proposal_id: last });
  });
});
