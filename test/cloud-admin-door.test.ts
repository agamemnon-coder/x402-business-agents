// The login in front of the platform's own routes (cloud/src/adminDoor.ts; P09-005): with one set up, no assertion, another
// app's, one that expired, one by another key and a door whose settings are wrong are refused before the admin key is even
// read; a right one still needs the admin key and its passkey. Unset it is as before, and health says so.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ACCESS_ASSERTION, adminDoorOf } from "../cloud/src/adminDoor.js";
import { ROUTES } from "../cloud/src/app.js";
import type { KeySource } from "../src/lib/accessJwt.js";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";

const TEAM = "example-team.cloudflareaccess.com", AUD = "a".repeat(64), b64u = (b: Uint8Array | string) => Buffer.from(b).toString("base64url");
let c: TestCloud, mine: CryptoKeyPair, jwk: JsonWebKey & { kid?: string };
const pair = () => crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;
async function assertion(over: Record<string, unknown> = {}, k = mine.privateKey): Promise<string> {
  const now = Math.floor(c.clock.now.getTime() / 1000), signed = [{ alg: "RS256", kid: "k1" }, { aud: [AUD], iss: `https://${TEAM}`, exp: now + 3600, iat: now, email: "admin@example.com", ...over }].map((x) => b64u(JSON.stringify(x))).join(".");
  return `${signed}.${b64u(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", k, new TextEncoder().encode(signed))))}`;
}
const ask = (headers: Record<string, string>, key: string | undefined = ADMIN_TOKEN, path = "/v1/admin/companies", method = "GET") => c.req(method, path, { ...(key ? { key } : {}), headers, ...(method === "GET" ? {} : { body: {} }) });
const shut = (r: { status: number; json: Record<string, unknown> }) => [r.status, r.json.code];

beforeEach(async () => {
  c = testCloud(); mine = await pair();
  jwk = { ...await crypto.subtle.exportKey("jwk", mine.publicKey), kid: "k1" };
  c.env.adminDoor = { state: "access", app: { teamDomain: TEAM, aud: AUD }, keys: (async () => [jwk]) as KeySource };
});
afterEach(() => c.close());

describe("the platform's door", () => {
  it("a right login opens it, and the admin key is still asked for behind it", async () => {
    const headers = { [ACCESS_ASSERTION]: await assertion() };
    expect((await ask(headers)).status).toBe(200);
    const wrongKey = await ask(headers, "pak_max_wrong");
    expect(wrongKey.status).toBe(401);
    expect(wrongKey.json.code).not.toBe("admin_door");
  });

  it("without one, with another app's, another team's, an expired one, another key's or a changed one, it is refused before the admin key is read", async () => {
    const other = await pair(), good = await assertion(), [h, , s] = good.split(".");
    const forged = `${h!}.${b64u(JSON.stringify({ aud: [AUD], iss: `https://${TEAM}`, exp: 9_999_999_999, email: "thief@example.com" }))}.${s!}`;
    for (const [why, token] of [["none", ""], ["another app", await assertion({ aud: ["b".repeat(64)] })], ["another team", await assertion({ iss: "https://evil.cloudflareaccess.com" })],
      ["expired", await assertion({ exp: Math.floor(c.clock.now.getTime() / 1000) - 1 })], ["another key", await assertion({}, other.privateKey)], ["changed", forged], ["nonsense", "a.b.c"]] as const) {
      const headers: Record<string, string> = token ? { [ACCESS_ASSERTION]: token } : {};
      // The right admin key and no key at all get the very same answer: nothing says which it was.
      const [withKey, without] = [await ask(headers), await ask(headers, "")];
      expect([shut(withKey), withKey.json.error], why).toEqual([[401, "admin_door"], without.json.error]);
      expect(shut(without), why).toEqual([401, "admin_door"]);
    }
    const seen = await c.env.sql.all("SELECT 1 FROM security_log WHERE kind = 'admin.auth_failure'");
    expect(seen.length).toBe(14);
    expect(await c.env.sql.all("SELECT 1 FROM security_log WHERE kind = 'admin.action'")).toEqual([]);
  });

  it("stands before every platform route and the admin's own sign-in, and before nothing of a company", async () => {
    for (const r of ROUTES.filter((x) => x.need === "platform" || x.path.startsWith("/v1/admin/"))) expect(shut(await ask({}, ADMIN_TOKEN, r.path.replace(/\{[^}]+\}/g, "x1"), r.method)), `${r.method} ${r.path}`).toEqual([401, "admin_door"]);
    const t = await (async () => { const door = c.env.adminDoor!; delete c.env.adminDoor; const made = await c.tenant("acme"); c.env.adminDoor = door; return made; })();
    expect((await c.req("GET", "/v1/me", { key: t.session })).status).toBe(200);
    expect((await c.req("GET", "/v1/health", {})).json.admin_door).toBe("access");
  });

  it("the team's keys not to be read keeps it shut", async () => {
    c.env.adminDoor = { ...c.env.adminDoor as Extract<typeof c.env.adminDoor, { state: "access" }>, keys: async () => { throw new Error("no network"); } };
    expect(shut(await ask({ [ACCESS_ASSERTION]: await assertion() }))).toEqual([401, "admin_door"]);
  });
});

describe("its settings", () => {
  it("both unset: as before, and health says so; one of two, or a value that is no such thing: shut for everybody, never open", async () => {
    expect(adminDoorOf({})).toEqual({ state: "none" });
    expect(adminDoorOf({ ADMIN_ACCESS_TEAM_DOMAIN: " ", ADMIN_ACCESS_AUD: "" })).toEqual({ state: "none" });
    expect(adminDoorOf({ ADMIN_ACCESS_TEAM_DOMAIN: TEAM, ADMIN_ACCESS_AUD: AUD })).toMatchObject({ state: "access", app: { teamDomain: TEAM, aud: AUD } });
    delete c.env.adminDoor;
    expect((await ask({})).status).toBe(200);
    expect((await c.req("GET", "/v1/health", {})).json.admin_door).toBe("none");
    for (const wrong of [{ ADMIN_ACCESS_TEAM_DOMAIN: TEAM }, { ADMIN_ACCESS_AUD: AUD }, { ADMIN_ACCESS_TEAM_DOMAIN: "evil.example.com", ADMIN_ACCESS_AUD: AUD }, { ADMIN_ACCESS_TEAM_DOMAIN: TEAM, ADMIN_ACCESS_AUD: "short" }]) {
      c.env.adminDoor = adminDoorOf(wrong);
      expect(c.env.adminDoor.state).toBe("misconfigured");
      expect(shut(await ask({ [ACCESS_ASSERTION]: await assertion() }))).toEqual([401, "admin_door"]);
    }
    expect((await c.req("GET", "/v1/health", {})).json.admin_door).toBe("misconfigured");
  });
});
