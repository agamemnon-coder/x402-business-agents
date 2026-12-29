// One passkey for a pilot (cloud/src/firstKey.ts, 29 Dec 2026): the first owner of a sandbox company makes one passkey, with one
// ceremony, and it signs in and approves payments. Everybody else's passkey still proves itself by signing, and an approval key
// is still made apart. Each way round it is refused here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type First = { challenge: string; code: string; proof: string };
type Invite = { enrolment_id: string; token: string; first?: First };
let c: TestCloud;
beforeAll(() => { c = testCloud({ engine: true }); });
afterAll(() => c.close());

/** The key's own coordinates, from the registration as the device made it. */
async function xy(reg: ReturnType<FakeAuthenticator["register"]>): Promise<{ x: string; y: string }> {
  const { decodeAttestationObject, decodeCredentialPublicKey, isoBase64URL, parseAuthenticatorData } = await import("@simplewebauthn/server/helpers");
  const a = parseAuthenticatorData(decodeAttestationObject(isoBase64URL.toBuffer(reg.response.attestationObject)).get("authData")), k = decodeCredentialPublicKey(a.credentialPublicKey!) as unknown as Map<number, Uint8Array>;
  return { x: Buffer.from(k.get(-2)!).toString("base64url"), y: Buffer.from(k.get(-3)!).toString("base64url") };
}
const invite = async (t: TestTenant, key = t.key, who = t.owner): Promise<Invite> => (await c.req("POST", `/v1/users/${who}/enrolment`, { key })).json as unknown as Invite;
let n = 0;
const sandbox = async () => { const slug = `first-${++n}`; return { t: await c.tenant(slug, { bare: true, sandbox: true }), slug }; };
/** The page's one request, with what a test puts in its place. */
async function enrol(slug: string, e: Invite, o: { first?: Partial<First>; at?: { challenge?: string; origin?: string; rpId?: string }; body?: Record<string, unknown> } = {}) {
  const f = { ...e.first!, ...o.first }, reg = new FakeAuthenticator().register({ challenge: o.at?.challenge ?? f.challenge, origin: o.at?.origin ?? ORIGIN, rpId: o.at?.rpId ?? RP });
  return c.req("POST", "/v1/auth/enrol", { key: null, body: { tenant: slug, enrolment_id: e.enrolment_id, token: e.token, credential_id: reg.id, ...(await xy(reg)), first: { ...f, registration: reg }, privacy_notice: PRIVACY_NOTICE.version, session: true, ...o.body } });
}
const keysOf = async (t: TestTenant) => (await c.env.engine!(t.id).status()).passkeys ?? [];

describe("one passkey for a pilot", () => {
  it("one ceremony: the owner is signed in, and the same key is the company's approval key, at once", async () => {
    const { t, slug } = await sandbox(), e = await invite(t);
    expect(e.first).toMatchObject({ challenge: expect.any(String) as string, code: expect.any(String) as string, proof: expect.stringMatching(/^[0-9a-f]{64}$/) as string });
    const r = await enrol(slug, e); expect(r.status).toBe(201);
    const session = r.json.session as string, keys = await keysOf(t);
    expect(keys).toHaveLength(1); expect(keys[0]).toMatchObject({ credential_id: r.json.credential_id, person: t.owner, cooling_until: null });
    expect((await c.req("GET", "/v1/engine", { key: session })).json).toMatchObject({ my_passkey: { credential_id: r.json.credential_id } });
    // The starter key is spent, the invite too, and no second key can be made this way.
    expect((await enrol(slug, e)).status).toBe(401); expect((await c.req("POST", `/v1/users/${t.owner}/enrolment`, { key: t.key })).status).toBe(401);
    expect((await c.req("POST", `/v1/users/${t.owner}/enrolment`, { key: session })).json.first).toBeUndefined();
  }, 60_000);

  it("another challenge, another invite's proof, another site, another key beside it, or both proofs at once: refused, and nobody is in", async () => {
    const { t, slug } = await sandbox(), b = await sandbox(), other = await invite(b.t);
    const bad: [string, Parameters<typeof enrol>[2]][] = [["a challenge of its own", { first: { challenge: other.first!.challenge } }], ["a proof of another invite", { first: { proof: other.first!.proof } }],
      ["made for another challenge", { at: { challenge: other.first!.challenge } }], ["made on another site", { at: { origin: "https://evil.test" } }], ["made for another relying party", { at: { rpId: "evil.test" } }],
      ["another key named", { body: { x: "A".repeat(43) } }], ["another id named", { body: { credential_id: "another-credential" } }], ["both proofs", { body: { assertion: { authenticatorData: "a", clientDataJSON: "b", signature: "c" } } }], ["neither", { body: { first: undefined } }]];
    for (const [what, o] of bad) { const e = await invite(t), r = await enrol(slug, e, o); expect([401, 400], what).toContain(r.status); expect(r.json.session, what).toBeUndefined(); expect(await keysOf(t), what).toHaveLength(0); }
    // The company's own invite still works after all of them.
    expect((await enrol(slug, await invite(t))).status).toBe(201);
  }, 60_000);

  it("a real company, a colleague and an owner's later passkey: no such offer, and one made up is refused", async () => {
    const real = await c.tenant("first-real", { bare: true }), e = await invite(real); expect(e.first).toBeUndefined();
    const { t, slug } = await sandbox(), mine = await invite(t), r = await enrol(slug, mine), session = r.json.session as string;
    // The real company's invite, with a sandbox company's offer beside it.
    const again = await sandbox(), offer = (await invite(again.t)).first!; expect((await enrol("first-real", { ...e, first: offer })).status).toBe(401); expect(await keysOf(real)).toHaveLength(0);
    // Once the owner is in: a colleague and the owner's next passkey are made as before, and no offer made up beside them counts.
    const full = await c.tenant("first-full", { sandbox: true }), who = "u_robin_x1";
    await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, ?, 'Robin', 'viewer', ?)", [full.id, who, c.clock.now.toISOString()]);
    const their = await invite(full, full.session, who); expect(their.enrolment_id).toBeTruthy(); expect(their.first).toBeUndefined(); expect((await enrol("first-full", { ...their, first: offer })).status).toBe(401); expect(await keysOf(full)).toHaveLength(0);
    expect(session).toBeTruthy(); expect(await keysOf(t)).toHaveLength(1);
  }, 60_000);

  it("an engine that does not take the key: the person is in all the same, and has no approval key", async () => {
    const { t, slug } = await sandbox(), e = await invite(t), r = await enrol(slug, e, { first: { code: "0000-wrong" } });
    expect(r.status).toBe(201); expect(r.json.session).toBeTruthy(); expect(await keysOf(t)).toHaveLength(0);
  }, 60_000);

  it("a recovery makes its passkey as before: it signs for itself, and a registration in place of that is refused", async () => {
    const { t, slug } = await sandbox(), offer = (await invite(t)).first!, e = await invite(t);
    await c.env.sql.run("UPDATE enrolments SET recovery = 1 WHERE tenant_id = ? AND id = ?", [t.id, e.enrolment_id]);
    const r = await enrol(slug, e); expect(r.status).toBe(401); expect(r.json.session).toBeUndefined(); expect(await keysOf(t)).toHaveLength(0); expect(offer.proof).not.toBe(e.first!.proof);
  }, 60_000);

  it("a stranger gets one answer, whether the company exists or not and whatever its kind", async () => {
    const { slug } = await sandbox(); await c.tenant("first-known", { bare: true });
    const asked = async (tenant: string, body: Record<string, unknown>) => { const r = await enrol(tenant, { enrolment_id: "nMadeUp", token: "t".repeat(43), first: { challenge: "c".repeat(43), code: "0000-0000", proof: "0".repeat(64) } }, { body }); return JSON.stringify([r.status, r.json.error]); };
    for (const body of [{}, { first: undefined }, { first: undefined, assertion: { authenticatorData: "a", clientDataJSON: "b", signature: "c" } }]) {
      const all = [await asked("first-nobody", body), await asked("first-known", body), await asked(slug, body)]; expect(new Set(all).size, all.join(" | ")).toBe(1);
    }
  }, 60_000);

  it("no such offer where a CFO has a passkey already, and one handed out before that counts for signing in alone", async () => {
    const { t, slug } = await sandbox(), before = await invite(t), later = await sandbox(); expect(before.first).toBeTruthy();
    const cfo = async (id: string) => { const at = c.clock.now.toISOString();
      await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, 'u_cfo_x1', 'Robin', 'cfo', ?)", [id, at]);
      await c.env.sql.run("INSERT INTO cfo_old_passkeys (tenant_id, credential_id, user_id, x, y, created_at, removed_at) VALUES (?, 'cred-cfo', 'u_cfo_x1', 'x', 'y', ?, ?)", [id, at, at]); };
    await cfo(later.t.id); const e = await invite(later.t); expect(e.enrolment_id).toBeTruthy(); expect(e.first).toBeUndefined();
    await cfo(t.id);
    expect((await enrol(slug, before)).status).toBe(201); expect(await keysOf(t)).toHaveLength(0);
  }, 60_000);

  it("an iPhone's: its registration carries extension data and Safari then reads no key out of it, so the page names none; the key in the registration counts", async () => {
    const { t, slug } = await sandbox(), e = await invite(t), { decodeAttestationObject, isoBase64URL, isoCBOR } = await import("@simplewebauthn/server/helpers");
    // As the PRF extension leaves it: the ED flag, and a map after the key (WebAuthn 6.1). WebKit's getPublicKey() reads the key and this map as one, and answers null.
    const withPrf = (reg: ReturnType<FakeAuthenticator["register"]>) => { const at = new Uint8Array(decodeAttestationObject(isoBase64URL.toBuffer(reg.response.attestationObject)).get("authData")), more = isoCBOR.encode(new Map([["hmac-secret", true]]) as never), auth = new Uint8Array(at.length + more.length);
      auth.set(at); auth[32]! |= 0x80; auth.set(more, at.length);
      return { ...reg, response: { ...reg.response, attestationObject: isoBase64URL.fromBuffer(isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", auth]]) as never)) } }; };
    const send = (reg: ReturnType<FakeAuthenticator["register"]>, x: Record<string, unknown> = {}) => c.req("POST", "/v1/auth/enrol", { key: null, body: { tenant: slug, enrolment_id: e.enrolment_id, token: e.token, credential_id: reg.id, first: { ...e.first!, registration: reg }, privacy_notice: PRIVACY_NOTICE.version, session: true, ...x } });
    const phone = new FakeAuthenticator(), reg = withPrf(phone.register({ challenge: e.first!.challenge, origin: ORIGIN, rpId: RP }));
    // Half a key, or another one than the registration's, is refused still; and a sign-in proof without its key is no request.
    expect((await send(reg, { x: "A".repeat(43) })).status).toBe(401); expect((await send(reg, { x: "A".repeat(43), y: "A".repeat(43) })).status).toBe(401);
    expect((await send(reg, { first: undefined, assertion: { authenticatorData: "a", clientDataJSON: "b", signature: "c" } })).status).toBe(400); expect(await keysOf(t)).toHaveLength(0);
    const r = await send(reg); expect(r.status, JSON.stringify(r.json)).toBe(201); expect(r.json.session).toBeTruthy(); expect((await keysOf(t)).map((k) => k.credential_id)).toEqual([reg.id]);
    // And it signs in with the key that was read out of the registration.
    const row = await c.env.sql.first<{ x: string; y: string }>("SELECT x, y FROM credentials WHERE tenant_id = ? AND credential_id = ?", [t.id, reg.id]); expect(row).toEqual(await xy(reg));
  }, 60_000);
});
