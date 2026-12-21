// A company's AAGUID allowlist for its approval keys in Purser Cloud (P08-006; cloud/src/passkeyAaguid.ts): off until an
// owner sets it; set, a new approval passkey or security key whose registration states another AAGUID, the all-zero one,
// or none readable is refused before the engine sees it, nothing is enrolled, and every owner is told. Only a signed-in
// owner with a fresh passkey assertion sets it; one company's list never touches another's; every query of the table
// carries the tenant id. Each refusal is tested beside the success.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalAaguid, passkeyAaguids, registrationAaguid, requirePasskeyAaguid, ZERO_AAGUID } from "../cloud/src/passkeyAaguid.js";
import type { Sql } from "../cloud/src/store.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const YUBIKEY = "cb69481e-8ff7-4039-93ec-0a2729a154a8";
const PHONE = "fbfc3007-154e-4ecc-8c0b-6e020557d7bd";
const OTHER = "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4";

let c: TestCloud, t: TestTenant;
beforeEach(async () => { c = testCloud({ engine: true }); t = await c.tenant("acme"); });
afterEach(() => c.close());
const up = () => stepUpHeaders(c, t.session, t.ownerPasskey);
const setList = async (aaguids: string[]) => c.req("POST", "/v1/security/passkey-aaguids", { key: t.session, headers: await up(), body: { aaguids } });

/** The signed-in owner enrols an approval passkey from `device` (start, then finish with the registration). */
async function enrol(device: FakeAuthenticator, mangle: (cred: Record<string, unknown>) => unknown = (x) => x, session = t.session) {
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: session });
  expect(s.status).toBe(200);
  const credential = device.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) as unknown as Record<string, unknown>;
  return c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential: mangle(credential) } });
}
const events = async () => ((await c.req("GET", "/v1/security/events", { key: t.session })).json.items as { kind: string; detail_json?: string }[]);

describe("the AAGUID of a registration", () => {
  it("is read from the authenticator data, and a registration without a readable one gives null", async () => {
    const yubi = new FakeAuthenticator("cross-platform", { aaguid: YUBIKEY });
    expect(await registrationAaguid(yubi.register({ challenge: "AAAA", origin: ORIGIN, rpId: RP }))).toBe(YUBIKEY);
    expect(await registrationAaguid(new FakeAuthenticator().register({ challenge: "AAAA", origin: ORIGIN, rpId: RP }))).toBe(ZERO_AAGUID);
    for (const bad of [null, {}, { response: {} }, { response: { attestationObject: "not-cbor" } }, { response: { attestationObject: 7 } }]) expect(await registrationAaguid(bad)).toBeNull();
  });

  it("a listed AAGUID is a UUID in lower case; the all-zero one is never listed", () => {
    expect(normalAaguid(` ${YUBIKEY.toUpperCase()} `)).toBe(YUBIKEY);
    expect(() => normalAaguid("yubikey")).toThrow(/not an AAGUID/);
    expect(() => normalAaguid(ZERO_AAGUID)).toThrow(/names no model/);
  });
});

describe("off until an owner sets it", () => {
  it("any authenticator enrols while no list is set", async () => {
    expect((await c.req("GET", "/v1/security/passkey-aaguids", { key: t.session })).json).toMatchObject({ aaguids: [], enforced: false });
    expect((await enrol(new FakeAuthenticator("platform", { aaguid: OTHER }))).status).toBe(200);
  });
});

describe("set: only listed models enrol", () => {
  it("refuses an unlisted AAGUID (403 aaguid_not_allowed, nothing enrolled, the owners told) and enrols a listed one", async () => {
    expect((await setList([YUBIKEY, PHONE.toUpperCase()])).json).toEqual({ aaguids: [YUBIKEY, PHONE], enforced: true });
    const refused = await enrol(new FakeAuthenticator("platform", { aaguid: OTHER }));
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe("aaguid_not_allowed");
    expect(refused.json.error).toContain(OTHER);
    // Nothing reached the engine: the company still has no approval key.
    expect(await c.env.sql.first("SELECT 1 AS x FROM security_events WHERE tenant_id = ? AND kind = 'approval_key.added'", [t.id])).toBeNull();
    expect((await events()).map((e) => e.kind)).toEqual(expect.arrayContaining(["security.passkey_aaguids_set", "approval_key.refused"]));
    expect((await enrol(new FakeAuthenticator("platform", { aaguid: PHONE }))).status).toBe(200);
  });

  it("refuses the all-zero AAGUID (a passkey that names no model) and a registration whose AAGUID cannot be read", async () => {
    await setList([YUBIKEY]);
    const zero = await enrol(new FakeAuthenticator());
    expect([zero.status, zero.json.code]).toEqual([403, "aaguid_not_allowed"]);
    expect(zero.json.error).toMatch(/no model/);
    const garbled = await enrol(new FakeAuthenticator("platform", { aaguid: YUBIKEY }), (cred) => ({ ...cred, response: { ...(cred.response as object), attestationObject: "AAAA" } }));
    expect([garbled.status, garbled.json.code]).toEqual([403, "aaguid_not_allowed"]);
  });

  it("holds the security key of high-risk payments to the same list", async () => {
    expect((await enrol(new FakeAuthenticator("platform", { aaguid: PHONE }))).status).toBe(200);
    await setList([PHONE]);
    const s = await c.req("POST", "/v1/engine/security-key/start", { key: t.session });
    expect(s.status).toBe(200);
    const other = new FakeAuthenticator("cross-platform", { aaguid: OTHER });
    const r = await c.req("POST", "/v1/engine/security-key/finish", { key: t.session, body: { credential: other.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    expect([r.status, r.json.code]).toEqual([403, "aaguid_not_allowed"]);
    await setList([PHONE, YUBIKEY]);
    const s2 = await c.req("POST", "/v1/engine/security-key/start", { key: t.session });
    const yubi = new FakeAuthenticator("cross-platform", { aaguid: YUBIKEY });
    expect((await c.req("POST", "/v1/engine/security-key/finish", { key: t.session, body: { credential: yubi.register({ challenge: s2.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  });

  it("fails closed when the stored list cannot be read", async () => {
    await setList([YUBIKEY]);
    await c.env.sql.run("UPDATE passkey_aaguid_policy SET aaguids = 'not json' WHERE tenant_id = ?", [t.id]);
    const r = await enrol(new FakeAuthenticator("cross-platform", { aaguid: YUBIKEY }));
    expect([r.status, r.json.code]).toEqual([403, "aaguid_allowlist_unreadable"]);
    await c.env.sql.run("UPDATE passkey_aaguid_policy SET aaguids = ? WHERE tenant_id = ?", [JSON.stringify([ZERO_AAGUID]), t.id]);
    expect((await enrol(new FakeAuthenticator())).json.code).toBe("aaguid_allowlist_unreadable");
  });

  it("cleared, any authenticator enrols again", async () => {
    await setList([YUBIKEY]);
    expect((await setList([])).json).toEqual({ aaguids: [], enforced: false });
    expect((await enrol(new FakeAuthenticator("platform", { aaguid: OTHER }))).status).toBe(200);
    expect((await events()).map((e) => e.kind)).toContain("security.passkey_aaguids_cleared");
  });
});

describe("who sets it", () => {
  it("only a signed-in owner with a fresh passkey assertion; never a key; never a bad or all-zero AAGUID", async () => {
    expect((await c.req("POST", "/v1/security/passkey-aaguids", { key: t.key, body: { aaguids: [] } })).status).toBe(403);
    expect((await c.req("POST", "/v1/security/passkey-aaguids", { key: t.session, body: { aaguids: [YUBIKEY] } })).json.code).toBe("step_up_required");
    const zero = await setList([ZERO_AAGUID]);
    expect([zero.status, zero.json.code]).toEqual([400, "zero_aaguid"]);
    expect((await setList(["not-a-uuid"])).json.code).toBe("bad_aaguid");
    expect((await c.req("GET", "/v1/security/passkey-aaguids", { key: t.session })).json).toMatchObject({ aaguids: [], enforced: false });
  });
});

describe("one company, its own list (tenant id on every query)", () => {
  it("one company's list never applies to another's enrolments, nor can it be read through another's", async () => {
    const B = await c.tenant("bravo");
    await setList([YUBIKEY]);
    expect(await passkeyAaguids(c.env.sql, B.id)).toMatchObject({ aaguids: [] });
    expect((await c.req("GET", "/v1/security/passkey-aaguids", { key: B.session })).json).toMatchObject({ aaguids: [], enforced: false });
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: B.session });
    const cred = new FakeAuthenticator("platform", { aaguid: OTHER }).register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: B.session, body: { code: s.json.code, credential: cred } })).status).toBe(200);
    // And the other way round: B's list does not hold acme.
    await c.req("POST", "/v1/security/passkey-aaguids", { key: B.session, headers: await stepUpHeaders(c, B.session, B.ownerPasskey), body: { aaguids: [PHONE] } });
    expect((await passkeyAaguids(c.env.sql, t.id)).aaguids).toEqual([YUBIKEY]);
  });

  it("every statement that reads or writes passkey_aaguid_policy is scoped by tenant_id with the caller's tenant", async () => {
    const seen: { sql: string; params: unknown[] }[] = [];
    const spy = (sql: Sql): Sql => {
      // Making the table (the schema, sent as one batch) reads and writes no company's row.
      const note = (s: string, p: unknown[] | undefined) => { if (/passkey_aaguid_policy/.test(s) && !/^\s*CREATE (TABLE|INDEX) /.test(s)) seen.push({ sql: s, params: p ?? [] }); };
      return {
        all: (s, p) => { note(s, p); return sql.all(s, p); }, first: (s, p) => { note(s, p); return sql.first(s, p); },
        run: (s, p) => { note(s, p); return sql.run(s, p); }, exec: (s) => sql.exec(s),
        batch: (st) => { for (const x of st) note(x.sql, x.params); return sql.batch(st); },
      };
    };
    const real = c.env.sql;
    c.env.sql = spy(real);
    try {
      await setList([YUBIKEY]);
      await enrol(new FakeAuthenticator("platform", { aaguid: OTHER }));
      await c.req("GET", "/v1/security/passkey-aaguids", { key: t.session });
      await requirePasskeyAaguid(c.env.sql, t.id, null).catch(() => undefined);
    } finally { c.env.sql = real; }
    expect(seen.length).toBeGreaterThanOrEqual(4);
    for (const s of seen) {
      expect(s.sql).toMatch(/tenant_id/);
      expect(s.params).toContain(t.id);
    }
  });
});
