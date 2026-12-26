// Who may do what, in words (cloud/src/whoMay.ts, consoleMay.ts): every right scopesOf gives has a sentence, no sentence
// stands for a right it refuses, and only a signed-in owner reads them. The access review's fingerprint does not move.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { continuityOf } from "../cloud/src/continuity.js";
import { scopesOf, type Role, type Scope } from "../cloud/src/auth.js";
import { MAY_SAYS, MAY_WORDS } from "../cloud/src/consoleMay.js";
import { MAY, mayNow, mayOf, ROLES, type May } from "../cloud/src/whoMay.js";
import { eraseUser } from "../cloud/src/privacy.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const COMPANIES = [{ companyHasCfo: true }, { companyHasCfo: false }, { companyHasCfo: false, waits: true }, { companyHasCfo: true, waits: true }];
const needs = (k: May, side: "has" | "hasNot") => { const m = MAY[k] as { has?: Scope; hasNot?: Scope } | null; return m?.[side]; };

describe("each sentence and its right", () => {
  it.each(ROLES.flatMap((role) => COMPANIES.map((o) => [role, o] as const)))("%s %o: a sentence for every right, and none for a right it has not", (role: Role, o) => {
    const scopes = scopesOf(role, o), says = mayOf(role, o);
    for (const s of scopes) expect(says.some((k) => needs(k, "has") === s), `${role} has ${s} and no sentence says it`).toBe(true);
    for (const k of says) {
      const has = needs(k, "has"), not = needs(k, "hasNot");
      if (has) expect(scopes.has(has), `${role}: "${MAY_SAYS.en[k]}" promises ${has}`).toBe(true);
      if (not) expect(scopes.has(not), `${role}: "${MAY_SAYS.en[k]}" denies ${not}`).toBe(false);
    }
  });

  it("has every sentence in English and Dutch, and no word left over", () => {
    for (const l of ["en", "nl"] as const) expect(Object.keys(MAY_SAYS[l]).sort()).toEqual(Object.keys(MAY).sort());
    expect(Object.keys(MAY_WORDS.nl).sort()).toEqual(Object.keys(MAY_WORDS.en).sort());
  });

  it("a person who left may do nothing, one who never came nothing yet, one without a passkey only reads", () => {
    const o = { companyHasCfo: false };
    expect(mayNow({ role: "owner", status: "deactivated", passkeys: 2 }, o)).toEqual(["nothing"]);
    expect(mayNow({ role: "owner", status: "erased", passkeys: 0 }, o)).toEqual(["nothing"]);
    expect(mayNow({ role: "cfo", status: "invited", passkeys: 0 }, o)).toEqual(["nothing_yet"]);
    expect(mayNow({ role: "cfo", status: "active", passkeys: 0 }, o)).toEqual(["no_passkey"]);
  });
});

describe("who reads it", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant;
  beforeEach(async () => { c = testCloud(); A = await c.tenant("may-a"); B = await c.tenant("may-b"); });
  afterEach(() => c.close());
  const review = async () => (await c.req("GET", "/v1/access-review", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) })).json as { people: { id: string }[]; may: { people: Record<string, string[]>; no_approver?: unknown }; fingerprint?: string } & Record<string, unknown>;

  it("an owner sees each person's rights; the fingerprint stands for who has access, not for the words", async () => {
    const before = await review();
    const owner = before.people[0]!.id;
    expect(before.may.people[owner]).toContain("approve_no_cfo");
    const cfo = await addPerson(c, "may-a", A.session, "cfo", "Cleo");
    const after = await review();
    expect(after.may.people[cfo.id]).toEqual(["approve", "read"]);
    expect(after.may.people[owner]).toEqual(["manage", "read", "not_approve_cfo"]);
    expect(Object.keys(after.may.people).sort()).toEqual(after.people.map((p: { id: string }) => p.id).sort());
    // Read what the AI gets wrong: the sentences and the date change, who has access does not.
    expect((await c.req("POST", "/v1/me/ai-told", { key: A.session, body: { version: after.ai_told_version } })).status).toBe(200);
    const read = await review();
    expect(read.fingerprint).toBe(after.fingerprint);
    expect((read.ai_told as Record<string, { version: string }>)[owner]!.version).toBe(after.ai_told_version);
  });

  it("with payments on, a person without an approval key that works is not said to approve", async () => {
    c.close(); c = testCloud({ engine: true }); A = await c.tenant("may-a");
    const cfo = await addPerson(c, "may-a", A.session, "cfo", "Cleo");
    const r = await review();
    expect(r.may.no_approver).toBe(true);
    expect(r.may.people[cfo.id]).toEqual(["approve_no_key", "read"]);
    expect(MAY_SAYS.en.approve_no_key).toMatch(/not yet/);
  }, 60_000);

  it("in the 72 hours after a CFO was erased that did not wait first (cloud/src/cfoGone.ts ownersWait) nobody is said to approve, an owner or a new CFO, and the day it ends is named", async () => {
    c.close(); c = testCloud({ engine: true }); A = await c.tenant("may-a");
    const cfo = await addPerson(c, "may-a", A.session, "cfo", "Cleo");
    await eraseUser(c.env.sql, A.id, cfo.id, A.owner, c.clock.now, A.owner);
    const until = new Date(c.clock.now.getTime() + 72 * 3_600_000).toISOString();
    const alone = await review();
    expect(alone.may.people[A.owner]).toEqual(["manage", "read", "not_approve_wait"]);
    expect(alone.may).toMatchObject({ no_approver: true, one_approver: null, approves_from: until });
    const next = await addPerson(c, "may-a", A.session, "cfo", "Dana"), both = await review();
    expect(both.may.people[next.id]).toEqual(["read", "not_approve_wait", "read_only"]);
    expect(both.may.people[A.owner]).toEqual(["manage", "read", "not_approve_cfo"]);
    const rights = (await c.req("GET", `/v1/users/${next.id}/role-rights`, { key: A.session })).json as { roles: Record<string, string[]>; approves_from?: string };
    expect(rights.roles.cfo).toContain("not_approve_wait");
    expect(rights.roles.owner).toContain("not_approve_wait");
    expect(rights.approves_from).toBe(until);
    const eng = (await c.req("GET", "/v1/engine", { key: A.session })).json.continuity as ReturnType<typeof continuityOf>;
    expect(eng.warnings[0]).toMatchObject({ code: "cfo_gone", until });
    expect(eng.ready).toBe(false);
  }, 60_000);

  it("an approver with a key past its cooling-off is not called the one approver while approving waits", () => {
    const people = [{ id: "u1", display_name: "Olga", role: "owner" }], keys = [{ credential_id: "k", label: "Olga", person: "u1", cooling_until: null }];
    expect(continuityOf(people, keys, { hasCfo: false }).warnings.map((w) => w.code)).toEqual(["one_approver", "one_key"]);
    const held = continuityOf(people, keys, { hasCfo: false, waitsUntil: "2026-11-11T12:00:00.000Z" });
    expect(held.warnings.map((w) => w.code)).toEqual(["cfo_gone", "one_key"]);
    expect(held.checks.two_approvers).toBe(false);
  });

  it("before a role is changed, an owner reads what it would allow; a CFO, a key and another company do not", async () => {
    const cfo = await addPerson(c, "may-a", A.session, "cfo", "Cleo");
    const roles = (await c.req("GET", `/v1/users/${cfo.id}/role-rights`, { key: A.session })).json.roles as Record<string, string[]>;
    // The only CFO made owner: then nobody else is CFO, so as an owner they approve.
    expect(roles.owner).toContain("approve_no_cfo");
    expect(roles.cfo).toContain("approve");
    expect(roles.viewer).toEqual(["read", "not_approve", "read_only"]);
    const path = `/v1/users/${cfo.id}/role-rights`;
    expect((await c.req("GET", path, { key: cfo.session })).status).toBe(403);
    expect((await c.req("GET", path, { key: A.key })).status).toBe(403);
    expect((await c.req("GET", path, { key: B.session })).status).toBe(404);
  });
});
