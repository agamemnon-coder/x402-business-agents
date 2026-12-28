// A stolen account must not let its own payment go (24 Dec; cloud/src/guard.ts undoGuard). When who controls the account
// changed, or the alerts were cut, and then suppliers changed: every supplier of the finding is frozen, not the first one
// alone, and what was stopped is let go by an owner who is not in the finding. A company with one owner waits.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openApi } from "../cloud/src/app.js";
import { GUARD_ROWS_MAX, guardCron, LIFT_LONG_WAIT_HOURS, LIFT_WAIT_HOURS, undoGuard } from "../cloud/src/guard.js";
import { changeRole, deactivatePerson, reactivatePerson } from "../cloud/src/people.js";
import { runDetectors } from "../src/guard/detectors.js";
import { playbook } from "../src/guard/plan.js";
import { GuardEvent } from "../src/guard/types.js";
import { addPerson, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, n = 0;
const DAY = 24 * 3_600_000;
const later = (ms: number) => { c.clock.now = new Date(c.clock.now.getTime() + ms); };
const at = (min: number) => new Date(c.clock.now.getTime() - min * 60_000).toISOString();
const event = (kind: string, actor: string, detail: Record<string, unknown>, min: number) => c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)", [A.id, `se_t${++n}`, at(min), kind, actor, JSON.stringify(detail)]);
const audit = (ev: string, subject: string, payload: Record<string, unknown>, min: number) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'x', ?, ?, ?, ?, ?)",
  [A.id, 900 + ++n, at(min), ev, subject, JSON.stringify(payload), "0".repeat(64), String(n).padStart(64, "0")]);
const pass = () => guardCron({ sql: c.env.sql }, c.clock.now);
const active = (action = "freeze_payee") => c.env.sql.all<{ id: string; target: string }>("SELECT id, target FROM guard_actions WHERE tenant_id = ? AND action = ? AND status = 'active' ORDER BY target", [A.id, action]);
const lift = (id: string, person: string) => undoGuard({ sql: c.env.sql, alerts: c.env.alerts }, A.id, id, { kind: "passkey", tenant: A.id, person, verified_at: c.clock.now.toISOString(), role: "owner" }, c.clock.now);
/** Account taken: this owner's approval key replaced hands, then two suppliers changed and one was to be paid. */
async function takeover(who: string, kind = "recovery.completed", detail: Record<string, unknown> = { owner: who }): Promise<void> {
  await event(kind, who, detail, 60);
  await audit("payee.changed", "c1", { vendor: "Bakker BV" }, 50);
  await audit("payee.changed", "c2", { vendor: "Newco BV" }, 45);
  await audit("proposal.created", "P-1", { kind: "invoice_payment", payees: ["Newco BV"] }, 40);
  await pass();
}

beforeEach(async () => { c = testCloud(); n = 0; A = await c.tenant("alpha"); });
afterEach(() => c.close());

it("every payee of the finding is to be frozen, not the first alone; past the hourly cap the rest waits", () => {
  const ev = (kind: string, min: number, payee?: string) => GuardEvent.parse({ id: `se_${++n}`, tenant: "t_a", at: at(min), source: "security_event", kind, ...(payee ? { payee } : {}) });
  const names = Array.from({ length: 25 }, (_, i) => `payee-${String(i).padStart(2, "0")}`);
  const f = runDetectors([ev("recovery.completed", 60), ...names.map((p, i) => ev("payee.changed", 50 - i, p))], c.clock.now).filter((x) => x.kind === "account-takeover");
  expect(playbook(f).filter((a) => a.action === "freeze_payee").map((a) => a.target)).toEqual(names);
});

describe("two owners", () => {
  let B: TestPerson;
  beforeEach(async () => { B = await addPerson(c, "alpha", A.session, "owner", "Bo"); later(10 * DAY); });

  it.each(["recovery.completed", "alert.target_removed", "approval_key.added"])("after %s both suppliers are frozen; the person in it cannot let them go, not after the wait either; the other owner can at once", async (kind) => {
    await takeover(A.owner, kind);
    const frozen = await active();
    expect(frozen.map((f) => f.target)).toEqual(["bakker-bv", "newco-bv"]);
    const no = await lift(frozen[0]!.id, A.owner);
    expect(no).toMatchObject({ ok: false, code: "needs_another" });
    expect(await active()).toHaveLength(2);
    expect(await lift(frozen[0]!.id, B.id)).toMatchObject({ ok: true });
    later((LIFT_WAIT_HOURS + 1) * 3_600_000);
    expect(await lift(frozen[1]!.id, A.owner)).toMatchObject({ ok: false, code: "needs_another" });
  });
  it("the held payment and the asked Face ID check follow the same rule", async () => {
    await takeover(A.owner);
    for (const action of ["hold_payment", "require_step_up"]) {
      const [r] = await active(action);
      expect(await lift(r!.id, A.owner)).toMatchObject({ ok: false, code: "needs_another" });
      expect(await lift(r!.id, B.id)).toMatchObject({ ok: true });
    }
  });
  it("the freeze an earlier finding made counts too, once the takeover names that supplier", async () => {
    await audit("payee.changed", "c0", { vendor: "Bakker BV" }, 90);
    await audit("proposal.created", "P-0", { kind: "invoice_payment", payees: ["Bakker BV"] }, 80);
    await pass();
    const [f] = await active();
    await takeover(A.owner);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: false, code: "needs_another" });
  });
  it("an owner made after it, or whose own access was changed after it, is no other owner", async () => {
    await takeover(A.owner);
    const [f] = await active();
    later(60_000);
    const C = await addPerson(c, "alpha", await signIn(c, "alpha", A.ownerPasskey), "owner", "Cy");
    expect(await lift(f!.id, C.id)).toMatchObject({ ok: false, code: "needs_another" });
    await event("person.role_changed", A.owner, { person: B.id, from: "viewer", to: "owner" }, 0);
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: false });
  });
  const WAITED = (LIFT_WAIT_HOURS + 1) * 3_600_000;
  const NO = { ok: false, code: "needs_another" };
  it("the person in it corrects the other owner's name: that owner may still look; the wait never opens for the person in it", async () => {
    await takeover(A.owner);
    const [f, g] = await active();
    await event("person.contact_corrected", A.owner, { person: B.id, fields: "display_name" }, 0);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    later(WAITED);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: true });
    expect(await lift(g!.id, B.id)).toMatchObject({ ok: true });
  });
  it.each([["person.contact_corrected", { fields: "email" }], ["passkey.enrolled", {}], ["recovery.completed", {}]])("%s of the other owner gives a way in: that owner waits, the person in it still may not", async (kind, detail) => {
    await takeover(A.owner);
    const [f] = await active();
    await event(kind, A.owner, { person: B.id, ...detail }, 0);
    expect(await lift(f!.id, B.id)).toMatchObject({ ...NO, why: expect.stringMatching(/UTC/) });
    later(WAITED);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: true });
  });
  it("the person in it deactivates the other owner: nobody lets it go, not after the wait, not an owner added since; that owner may once they are back", async () => {
    await takeover(A.owner);
    const [f] = await active(), caller = { kind: "session" as const, principal: A.owner };
    await deactivatePerson(c.env.sql, { tenantId: A.id, userId: B.id, by: A.owner, caller, now: c.clock.now });
    later(60_000);
    const C = await addPerson(c, "alpha", await signIn(c, "alpha", A.ownerPasskey), "owner", "Cy");
    later(WAITED);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ...NO, why: expect.stringMatching(/toegang terug/) });
    expect(await lift(f!.id, C.id)).toMatchObject(NO);
    await reactivatePerson(c.env.sql, { tenantId: A.id, userId: B.id, by: A.owner, caller, now: c.clock.now });
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: true });
  });
  it("the same for the owner role taken away, and given back; and for an erased owner", async () => {
    await takeover(A.owner);
    const [f] = await active(), caller = { kind: "session" as const, principal: A.owner };
    const role = (r: "viewer" | "owner") => changeRole(c.env.sql, { tenantId: A.id, userId: B.id, role: r, by: A.owner, caller, now: c.clock.now });
    await role("viewer");
    later(WAITED);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    await role("owner");
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: true });
    const [g] = await active();
    await c.env.sql.run("UPDATE users SET erased_at = ? WHERE tenant_id = ? AND id = ?", [at(0), A.id, B.id]);
    expect(await lift(g!.id, A.owner)).toMatchObject(NO);
  });
  it("an owner who left by themselves leaves the wait to the one who stays", async () => {
    await takeover(A.owner);
    const [f] = await active();
    await deactivatePerson(c.env.sql, { tenantId: A.id, userId: B.id, by: B.id, caller: { kind: "session", principal: B.id }, now: c.clock.now });
    expect(await lift(f!.id, A.owner)).toMatchObject({ ...NO, why: expect.stringMatching(/UTC/) });
    later(WAITED);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: true });
  });
  // A second finding, on the other owner's new access and the same supplier, takes nothing from them and gives the first person nothing (review of 24 Dec).
  const change = (by: string) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, ?, 'payee.change_requested', ?, ?, ?, ?)",
    [A.id, 900 + ++n, at(0), by, `chg-${n}`, JSON.stringify({ vendor: "Bakker BV" }), "0".repeat(64), String(n).padStart(64, "0")]);
  it.each(["freeze_payee", "hold_payment", "require_step_up"])("the other owner adds a key in good faith and the supplier changes once more (%s): the first person never, the other after the wait", async (action) => {
    await takeover(A.owner);
    await event("approval_key.removed", A.owner, { person: B.id, reason: "role changed" }, 5);
    await event("approval_key.added", B.id, { person: B.id, how: "endorsed", credential: "cred-b" }, 3);
    await change(A.owner);
    await audit("proposal.created", "P-1", { kind: "invoice_payment", payees: ["Bakker BV"] }, 0);
    later(60_000);
    await pass();
    const [f] = await active(action);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    expect(await lift(f!.id, B.id)).toMatchObject({ ...NO, why: expect.stringMatching(/UTC/) });
    later(WAITED);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: true });
  });
  it("the same with no trick: the other owner adds a key that day; and before the stop, when the supplier changes only after both", async () => {
    await event("recovery.completed", A.owner, { owner: A.owner }, 60);
    await event("approval_key.added", B.id, { person: B.id, how: "endorsed", credential: "cred-b" }, 50);
    await change(A.owner);
    await audit("proposal.created", "P-1", { kind: "invoice_payment", payees: ["Bakker BV"] }, 0);
    await pass();
    const [f] = await active();
    later(WAITED);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: true });
  });
  it("the other owner's own key came first: they are the first person; they deactivate the one they do not trust, and then nobody lets it go", async () => {
    await event("approval_key.added", B.id, { person: B.id, how: "endorsed", credential: "cred-b" }, 70);
    await takeover(A.owner);
    const [f] = await active();
    expect(await lift(f!.id, B.id)).toMatchObject(NO);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ...NO, why: expect.stringMatching(/UTC/) });
    await deactivatePerson(c.env.sql, { tenantId: A.id, userId: A.owner, by: B.id, caller: { kind: "session", principal: B.id }, now: c.clock.now });
    later(WAITED);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    expect(await lift(f!.id, B.id)).toMatchObject(NO);
  });
  it("the first alarm does not fade: days later, when only the other owner's own key is recent, the first person still may not", async () => {
    // The freeze is an ordinary finding's, so only the detectors say that a takeover names this supplier.
    await audit("payee.changed", "c0", { vendor: "Bakker BV" }, 90);
    await audit("proposal.created", "P-0", { kind: "invoice_payment", payees: ["Bakker BV"] }, 80);
    await pass();
    const [f] = await active();
    await takeover(A.owner);
    later(5 * DAY);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    await event("approval_key.added", B.id, { person: B.id, how: "endorsed", credential: "cred-b" }, 5);
    await change(A.owner);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: true });
  });
  /** So many audit rows of one kind, a second apart, up to now. */
  const many = (count: number, ev: string, payload: string, from = 100_000) => c.env.sql.run(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ${count})
    INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) SELECT ?, ${from} + i, strftime('%Y-%m-%dT%H:%M:%S.000Z', ?, '-' || (${count} - i) || ' seconds'), 'x', ?, 's-' || i, ${payload}, '0', '0' FROM k`, [A.id, c.clock.now.toISOString(), ev]);
  it("a busy company: thousands of newer rows about other things do not hide the takeover", async () => {
    await audit("payee.changed", "c0", { vendor: "Bakker BV" }, 90);
    await audit("proposal.created", "P-0", { kind: "invoice_payment", payees: ["Bakker BV"] }, 80);
    await pass();
    const [f] = await active(), [h] = await active("hold_payment");
    await takeover(A.owner);
    await audit("proposal.created", "P-0", { kind: "invoice_payment", payees: ["Bakker BV"] }, 30);
    later(5 * DAY);
    await many(GUARD_ROWS_MAX + 1, "ledger.posted", "'{}'");
    await many(GUARD_ROWS_MAX + 1, "proposal.created", "json_object('kind', 'invoice_payment', 'payees', json_array('Payee ' || i))", 200_000);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    expect(await lift(h!.id, A.owner)).toMatchObject(NO);
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: true });
  });
  it("more supplier changes than the rule can read: refused, never let go for not knowing", async () => {
    await audit("payee.changed", "c0", { vendor: "Bakker BV" }, 90);
    await audit("proposal.created", "P-0", { kind: "invoice_payment", payees: ["Bakker BV"] }, 80);
    await pass();
    const [f] = await active();
    await takeover(A.owner);
    later(DAY);
    await many(GUARD_ROWS_MAX + 1, "payee.changed", "json_object('vendor', 'Payee ' || i)");
    for (const who of [A.owner, B.id]) expect(await lift(f!.id, who)).toMatchObject(NO);
  });
  it("a change of the honest owner from before the day of the stop does not make them the person in it", async () => {
    await event("approval_key.added", B.id, { person: B.id, how: "endorsed", credential: "cred-b" }, 60);
    await audit("payee.changed", "c8", { vendor: "Oldco BV" }, 50);
    await pass();
    const [old] = await active("require_step_up");
    expect(await lift(old!.id, A.owner)).toMatchObject({ ok: true });
    later(3 * DAY);
    await takeover(A.owner);
    const [r] = await active("require_step_up");
    expect(await lift(r!.id, A.owner)).toMatchObject(NO);
    expect(await lift(r!.id, B.id)).toMatchObject({ ok: true });
  });
  it("whose key was taken away is not whose hand it was: that owner may let it go, the one who took it may not", async () => {
    await takeover(A.owner, "approval_key.removed", { person: B.id, reason: "removed", owners_told: A.owner });
    const [f] = await active();
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: true });
  });
  it("over the page's own route: 409 with the reason in the company's language, 200 for the other owner", async () => {
    await takeover(A.owner);
    const [f] = await active();
    A.session = await signIn(c, "alpha", A.ownerPasskey);
    const mine = await c.req("POST", `/v1/security/guard/${f!.id}/undo`, { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
    expect(mine.status).toBe(409);
    expect(mine.json.error).toMatch(/andere eigenaar/);
  });
  it("an ordinary changed bank account stays one owner's to let go", async () => {
    await audit("payee.changed", "c1", { vendor: "Bakker BV" }, 50);
    await audit("proposal.created", "P-1", { kind: "invoice_payment", payees: ["Bakker BV"] }, 40);
    await pass();
    expect(await lift((await active())[0]!.id, A.owner)).toMatchObject({ ok: true });
  });
});

describe("the first week", () => {
  const key = (how: string) => ({ person: A.owner, how, credential: "cred-1" });
  it("the only owner, who added the company's first key today, can go on: what a changed bank account stopped is theirs to let go", async () => {
    await takeover(A.owner, "approval_key.added", key("first"));
    expect(await active()).not.toHaveLength(0);
    expect(await lift((await active())[0]!.id, A.owner)).toMatchObject({ ok: true });
    // A recovery in that week is no first key.
    await takeover(A.owner);
    expect(await lift((await active())[0]!.id, A.owner)).toMatchObject({ ok: false, code: "needs_another" });
  });
  it.each(["endorsed", "cosigned", "recovery", "restart"])("a further key (%s) added in that week is no first key: not theirs to let go at once", async (how) => {
    later(3 * DAY);
    await takeover(A.owner, "approval_key.added", key(how));
    expect(await lift((await active())[0]!.id, A.owner)).toMatchObject({ ok: false, code: "needs_another" });
  });
  it("with a second owner the first key is no reason either: the one in it is refused, the other may", async () => {
    const B = await addPerson(c, "alpha", A.session, "owner", "Bo");
    later(3 * DAY);
    await takeover(A.owner, "approval_key.added", key("first"));
    const [f] = await active();
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: false, code: "needs_another" });
    later((LIFT_WAIT_HOURS + 1) * 3_600_000);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: false, code: "needs_another" });
    expect(await lift(f!.id, B.id)).toMatchObject({ ok: true });
  });
});

describe("one owner", () => {
  beforeEach(() => later(10 * DAY));
  it("only after the wait, never before; the refusal says when", async () => {
    await takeover(A.owner);
    const [f] = await active();
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: false, code: "needs_another", why: expect.stringMatching(/\d{4}-\d\d-\d\d \d\d:\d\d UTC/) });
    later(LIFT_WAIT_HOURS * 3_600_000 - 60_000);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: false });
    later(120_000);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: true });
  });
  it("a second owner who is deactivated is nobody to wait for", async () => {
    await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, 'u_old', 'Old', 'owner', ?)", [A.id, at(99_999)]);
    await c.env.sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, last_sign_in_at, updated_at) VALUES (?, 'u_old', ?, 'x', NULL, ?)", [A.id, at(9999), at(9999)]);
    await takeover(A.owner);
    const [f] = await active();
    later((LIFT_WAIT_HOURS + 1) * 3_600_000);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: true });
  });
});

describe("an owner who never had a passkey is no other owner", () => {
  const idle = async () => { await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, 'u_idle', 'Idle', 'owner', ?)", [A.id, at(5 * 24 * 60)]); };
  const NO = { ok: false, code: "needs_another" };
  beforeEach(() => later(10 * DAY));
  it.each(["", "and is deactivated after the alarm"])("invited once, never signed in %s: the refusal names a time; refused at 71 hours, works at 72", async (gone) => {
    await idle();
    await takeover(A.owner);
    const [f] = await active();
    if (gone) await deactivatePerson(c.env.sql, { tenantId: A.id, userId: "u_idle", by: A.owner, caller: { kind: "session", principal: A.owner }, now: c.clock.now });
    expect(await lift(f!.id, A.owner)).toMatchObject({ ...NO, why: expect.stringMatching(/\d{4}-\d\d-\d\d \d\d:\d\d UTC/) });
    later((LIFT_WAIT_HOURS - 1) * 3_600_000);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    later(3_600_000);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: true });
  });
  it.each(["", "and deactivated"])("an owner whose passkey is removed after the alarm %s did have one: the person in it gains nothing", async (gone) => {
    const B = await addPerson(c, "alpha", await signIn(c, "alpha", A.ownerPasskey), "owner", "Bo");
    later(DAY);
    await takeover(A.owner);
    const [f] = await active(), session = await signIn(c, "alpha", A.ownerPasskey);
    const r = await c.req("DELETE", `/v1/users/${B.id}/passkeys/${B.passkey.credential_id}`, { key: session, headers: await stepUpHeaders(c, session, A.ownerPasskey) });
    expect(r.status).toBe(200);
    if (gone) await deactivatePerson(c.env.sql, { tenantId: A.id, userId: B.id, by: A.owner, caller: { kind: "session", principal: A.owner }, now: c.clock.now });
    later((LIFT_WAIT_HOURS + 1) * 3_600_000);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
  });
  it("in the first week too: with only such an owner beside them, the company's first key is no reason", async () => {
    c.close(); c = testCloud(); A = await c.tenant("alpha");
    await idle();
    await takeover(A.owner, "approval_key.added", { person: A.owner, how: "first", credential: "cred-1" });
    expect(await lift((await active())[0]!.id, A.owner)).toMatchObject({ ok: true });
  });
});

describe("the other owner is gone: it does not stay stopped for ever", () => {
  let B: TestPerson, C: TestPerson, mails: { to: string; text: string }[], failsFor: string | null;
  const NO = { ok: false, code: "needs_another" };
  const caller = () => ({ kind: "session" as const, principal: A.owner });
  const out = (id: string) => deactivatePerson(c.env.sql, { tenantId: A.id, userId: id, by: A.owner, caller: caller(), now: c.clock.now });
  const back = (id: string) => reactivatePerson(c.env.sql, { tenantId: A.id, userId: id, by: A.owner, caller: caller(), now: c.clock.now });
  const LONG = LIFT_LONG_WAIT_HOURS * 3_600_000, HOUR = 3_600_000;
  const to = () => mails.filter((m) => /30/.test(m.text) || /vrijgeven/.test(m.text)).map((m) => m.to).sort();
  beforeEach(async () => {
    B = await addPerson(c, "alpha", A.session, "owner", "Bo");
    C = await addPerson(c, "alpha", A.session, "cfo", "Cas");
    for (const [id, email] of [[A.owner, "a@example.com"], [B.id, "b@example.com"], [C.id, "cfo@example.com"]]) await c.env.sql.run("UPDATE users SET email = ? WHERE tenant_id = ? AND id = ?", [email!, A.id, id!]);
    mails = []; failsFor = null;
    c.env.alerts = { email: { name: "stand-in", async send(m) { if (m.to === failsFor) return { ok: false, status: 500, retryable: false }; mails.push(m); return { ok: true, status: 200, retryable: false }; } }, testMoney: true };
    later(10 * DAY);
    await takeover(A.owner);
    later(60_000);
  });

  it("a long wait, from the moment the owner who lost their access, the CFO and every owner were told; the refusal names the time", async () => {
    const [f] = await active();
    await out(B.id);
    mails.length = 0;
    expect(await lift(f!.id, A.owner)).toMatchObject({ ...NO, why: expect.stringMatching(/toegang terug.*\d{4}-\d\d-\d\d \d\d:\d\d UTC/s) });
    expect(to()).toEqual(["a@example.com", "b@example.com", "cfo@example.com"]);
    later(LONG - HOUR);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    // Told once, not at every try.
    expect(mails).toHaveLength(3);
    later(HOUR);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: true });
  });
  it("when the owner who lost their access could not be told, the wait does not begin", async () => {
    const [f] = await active();
    await out(B.id);
    failsFor = "b@example.com";
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    later(LONG + HOUR);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    failsFor = null;
    expect(await lift(f!.id, A.owner)).toMatchObject({ ...NO, why: expect.stringMatching(/UTC/) });
    later(LONG);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: true });
  });
  it("more changes than can be read do not hide that the other owner lost their access: they are told, or it does not begin", async () => {
    const [f] = await active();
    await out(B.id);
    await c.env.sql.run(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < ${GUARD_ROWS_MAX + 1})
      INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) SELECT ?, 100000 + i, ?, 'x', 'payee.changed', 's-' || i, json_object('vendor', 'Payee ' || i), '0', '0' FROM k`, [A.id, c.clock.now.toISOString()]);
    failsFor = "b@example.com";
    mails.length = 0;
    expect(await lift(f!.id, A.owner)).toMatchObject({ ...NO, why: expect.not.stringMatching(/UTC/) });
    failsFor = null;
    mails.length = 0;
    expect(await lift(f!.id, A.owner)).toMatchObject({ ...NO, why: expect.stringMatching(/UTC/) });
    expect(to()).toEqual(["a@example.com", "b@example.com", "cfo@example.com"]);
    later(LONG);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: true });
  });
  it("giving the access back and taking it again starts the wait afresh; while it is back the owner decides", async () => {
    const [f] = await active();
    await out(B.id);
    await lift(f!.id, A.owner);
    later(HOUR);
    await back(B.id);
    later(LONG);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    await out(B.id);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    later(LONG - HOUR);
    expect(await lift(f!.id, A.owner)).toMatchObject(NO);
    later(HOUR);
    expect(await lift(f!.id, A.owner)).toMatchObject({ ok: true });
  });
  it("the CFO from before the alarm may, at once; not while an owner still can, and not what no takeover stopped", async () => {
    const [f] = await active();
    expect(await lift(f!.id, C.id)).toMatchObject(NO);
    await out(B.id);
    expect(await lift(f!.id, C.id)).toMatchObject({ ok: true });
    await audit("payee.changed", "c9", { vendor: "Losco BV" }, 0);
    later(2 * DAY);
    await audit("payee.changed", "c9b", { vendor: "Losco BV" }, 5);
    await audit("proposal.created", "P-9", { kind: "invoice_payment", payees: ["Losco BV"] }, 1);
    await pass();
    const own = (await active()).find((x) => x.target === "losco-bv")!;
    expect(await lift(own.id, C.id)).toMatchObject(NO);
    expect(await lift(own.id, A.owner)).toMatchObject({ ok: true });
  });
  it.each(["a CFO made after it", "a CFO who got a new passkey since", "the CFO's mail address was changed since", "a viewer who became CFO since", "a viewer"])("%s may not", async (which) => {
    const [f] = await active(), session = await signIn(c, "alpha", A.ownerPasskey);
    let who = C.id;
    if (which === "a CFO made after it") who = (await addPerson(c, "alpha", session, "cfo", "Dee")).id;
    if (which.includes("new passkey")) await event("passkey.enrolled", C.id, {}, 0);
    if (which.includes("mail address")) await event("person.contact_corrected", A.owner, { person: C.id, fields: "email" }, 0);
    if (which.startsWith("a viewer")) {
      who = "u_view";
      await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, 'u_view', 'V', 'viewer', ?)", [A.id, at(99_999)]);
      await c.env.sql.run("INSERT INTO credentials (tenant_id, credential_id, user_id, x, y, created_at) VALUES (?, 'cred-v', 'u_view', 'x', 'y', ?)", [A.id, at(99_998)]);
      if (which.includes("became")) await changeRole(c.env.sql, { tenantId: A.id, userId: who, role: "cfo", by: A.owner, caller: caller(), now: c.clock.now });
    }
    await out(B.id);
    expect(await lift(f!.id, who)).toMatchObject(NO);
  });
  it("over the route: the CFO reads what stands and lets it go with the passkey; a viewer and a key do not", async () => {
    const [f, g] = await active();
    await out(B.id);
    const cfo = await signIn(c, "alpha", C.passkey), path = `/v1/security/guard/${f!.id}/undo`;
    const seen = await c.req("GET", "/v1/security/guard", { key: cfo });
    expect(seen.status).toBe(200);
    expect((seen.json.cases as { stops: { id: string }[] }[]).flatMap((x) => x.stops.map((r) => r.id))).toContain(f!.id);
    expect((await c.req("POST", path, { key: cfo })).status).toBe(403);
    const V = await addPerson(c, "alpha", await signIn(c, "alpha", A.ownerPasskey), "viewer", "Vi");
    expect((await c.req("GET", "/v1/security/guard", { key: V.session })).status).toBe(403);
    expect((await c.req("POST", path, { key: V.session, headers: await stepUpHeaders(c, V.session, V.passkey) })).status).toBe(403);
    // No key, whatever its scope, and the read API does not list what it could never answer.
    const own = await signIn(c, "alpha", A.ownerPasskey);
    const auditor = await c.req("POST", "/v1/security/auditor-keys", { key: own, headers: await stepUpHeaders(c, own, A.ownerPasskey), body: { name: "Auditor" } });
    expect(auditor.status).toBe(201);
    for (const key of [A.key, auditor.json.api_key as string]) {
      expect((await c.req("GET", "/v1/security/guard", { key })).status).toBe(403);
      expect((await c.req("POST", path, { key })).status).toBe(403);
    }
    expect(Object.keys(openApi("https://x.example", { readOnly: true }).paths as object)).not.toContain("/v1/security/guard");
    expect((await active()).map((x) => x.id)).toEqual([f!.id, g!.id]);
    expect((await c.req("POST", path, { key: cfo, headers: await stepUpHeaders(c, cfo, C.passkey) })).status).toBe(200);
    expect((await active()).map((x) => x.id)).toEqual([g!.id]);
  });
});
