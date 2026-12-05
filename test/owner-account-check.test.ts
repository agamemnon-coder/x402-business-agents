// The read-only owner-account checks (src/ops/ownerAccounts.ts), with a fake fetch: no network. Refusals first: a personal
// GitHub account's 2FA is "not possible" without its own token, and with someone else's token; an organisation that does
// not require 2FA, a package another account can publish, and one published from a person's token are "attention"; the
// token goes to api.github.com only. Then what passes.
import { describe, expect, it } from "vitest";
import { githubChecks, npmChecks, ownerAccountChecks, type Fetch } from "../src/ops/ownerAccounts.js";

function fake(routes: Record<string, [number, unknown]>, seen: { url: string; auth: string | undefined }[] = []): Fetch {
  return async (url, init) => {
    seen.push({ url, auth: init?.headers?.authorization });
    const [status, body] = routes[url] ?? [404, { message: "Not Found" }];
    return { status, json: async () => body };
  };
}
const REPO = "https://api.github.com/repos/acme/purser";

describe("GitHub", () => {
  it("a personal account: 2FA is not possible to read without its own token, and someone else's token does not count", async () => {
    const f = fake({ [REPO]: [200, { owner: { login: "acme", type: "User" } }], "https://api.github.com/user": [200, { login: "mallory", two_factor_authentication: true }] });
    expect((await githubChecks(f, "acme/purser")).find((r) => r.check === "2fa")).toMatchObject({ verdict: "not_possible" });
    expect((await githubChecks(f, "acme/purser", "t0k")).find((r) => r.check === "2fa")).toMatchObject({ verdict: "not_possible", detail: expect.stringMatching(/the token is mallory's, not acme's/) });
  });

  it("the owner's own token: 2FA on is ok, off needs attention; the token goes to api.github.com only", async () => {
    const seen: { url: string; auth: string | undefined }[] = [];
    const on = fake({ [REPO]: [200, { owner: { login: "acme", type: "User" } }], "https://api.github.com/user": [200, { login: "acme", two_factor_authentication: true }] }, seen);
    expect((await githubChecks(on, "acme/purser", "t0k")).find((r) => r.check === "2fa")).toMatchObject({ verdict: "ok" });
    expect(seen.filter((s) => s.auth).every((s) => s.url.startsWith("https://api.github.com/"))).toBe(true);
    expect(seen.find((s) => s.url === REPO)!.auth).toBeUndefined();
    const off = fake({ [REPO]: [200, { owner: { login: "acme", type: "User" } }], "https://api.github.com/user": [200, { login: "acme", two_factor_authentication: false }] });
    expect((await githubChecks(off, "acme/purser", "t0k")).find((r) => r.check === "2fa")).toMatchObject({ verdict: "attention" });
  });

  it("an organisation: required is ok, not required needs attention, hidden (no owner token) is not possible", async () => {
    const org = (body: unknown) => fake({ [REPO]: [200, { owner: { login: "acme", type: "Organization" } }], "https://api.github.com/orgs/acme": [200, body] });
    expect((await githubChecks(org({ two_factor_requirement_enabled: true }), "acme/purser")).find((r) => r.check === "2fa_required")!.verdict).toBe("ok");
    expect((await githubChecks(org({ two_factor_requirement_enabled: false }), "acme/purser")).find((r) => r.check === "2fa_required")!.verdict).toBe("attention");
    expect((await githubChecks(org({ login: "acme" }), "acme/purser")).find((r) => r.check === "2fa_required")!.verdict).toBe("not_possible");
  });
});

describe("npm", () => {
  const reg = (p: string, rest: string) => `https://registry.npmjs.org/-/package/${p}/${rest}`;
  it("another publisher, or a version published from a person's token, needs attention; trusted publishing with provenance is ok", async () => {
    const f = fake({
      [reg("good", "visibility")]: [200, { public: true }], [reg("good", "collaborators")]: [200, { purseragent: "write" }],
      "https://registry.npmjs.org/good": [200, { "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": { _npmUser: { id: "github", oidcConfigId: "x" }, dist: { attestations: { url: "u" } } } } }],
      [reg("bad", "visibility")]: [200, { public: true }], [reg("bad", "collaborators")]: [200, { purseragent: "write", stranger: "write" }],
      "https://registry.npmjs.org/bad": [200, { "dist-tags": { latest: "0.1.0" }, versions: { "0.1.0": { _npmUser: { name: "purseragent" }, dist: {} } } }],
    });
    const r = await npmChecks(f, ["good", "bad"]);
    expect(r.filter((x) => x.check.startsWith("good")).map((x) => x.verdict)).toEqual(["ok", "ok", "ok"]);
    expect(r.find((x) => x.check === "bad: who can publish")).toMatchObject({ verdict: "attention", detail: "purseragent (write), stranger (write)" });
    expect(r.find((x) => x.check === "bad: how 0.1.0 was published")).toMatchObject({ verdict: "attention", detail: expect.stringMatching(/token, without provenance/) });
    expect(r.find((x) => x.check === "2fa for publishing")!.verdict).toBe("not_possible");
  });
});

describe("everything else", () => {
  it("is listed as not possible by API (manual), and a failing host is an error, not a pass", async () => {
    const r = await ownerAccountChecks(async () => { throw new Error("offline"); }, { repo: "acme/purser", packages: [] });
    expect(r.find((x) => x.account === "GitHub")).toMatchObject({ verdict: "error" });
    expect(r.filter((x) => x.verdict === "not_possible").map((x) => x.account)).toEqual(expect.arrayContaining(["Cloudflare", "the email provider", "Airwallex", "Anthropic", "the domain registrar", "the VPS provider"]));
    expect(r.some((x) => x.verdict === "ok")).toBe(false);
  });
});

describe("every account where an API allows it, for passkey-only sign-in (5 Dec 2026)", () => {
  const CF = "https://api.cloudflare.com/client/v4";
  it("Cloudflare: a user without 2FA, an account that does not enforce it, a member without it need attention; the token goes to Cloudflare only", async () => {
    const { cloudflareChecks } = await import("../src/ops/ownerAccounts.js");
    const seen: { url: string; auth: string | undefined }[] = [];
    const f = fake({ [`${CF}/user`]: [200, { result: { two_factor_authentication_enabled: false } }], [`${CF}/accounts`]: [200, { result: [{ id: "a1", name: "Purser", settings: { enforce_twofactor: false } }] }],
      [`${CF}/accounts/a1/members?per_page=50`]: [200, { result: [{ user: { email: "o@x", two_factor_authentication_enabled: true } }, { user: { email: "m@x", two_factor_authentication_enabled: false } }] }] }, seen);
    const r = await cloudflareChecks(f, "cf-t0k");
    expect(r.map((x) => [x.check, x.verdict])).toEqual([["2fa", "attention"], ["Purser: 2FA enforced", "attention"], ["Purser: members' 2FA", "attention"], ["2fa_kind", "not_possible"]]);
    expect(seen.every((s) => s.url.startsWith(CF) && s.auth === "Bearer cf-t0k")).toBe(true);
    expect(JSON.stringify(r)).not.toContain("cf-t0k");
    const good = fake({ [`${CF}/user`]: [200, { result: { two_factor_authentication_enabled: true } }], [`${CF}/accounts`]: [200, { result: [{ id: "a1", name: "Purser", settings: { enforce_twofactor: true } }] }],
      [`${CF}/accounts/a1/members?per_page=50`]: [200, { result: [{ user: { two_factor_authentication_enabled: true } }] }] });
    expect((await cloudflareChecks(good, "t")).filter((x) => x.verdict !== "not_possible").every((x) => x.verdict === "ok")).toBe(true);
    expect(await cloudflareChecks(good)).toMatchObject([{ verdict: "not_possible" }]);
  });

  it("npm: 2FA for sign-in only, or none, needs attention; for sign-in and writes is ok", async () => {
    const { npmAccountChecks } = await import("../src/ops/ownerAccounts.js");
    const U = "https://registry.npmjs.org/-/npm/v1/user";
    expect((await npmAccountChecks(fake({ [U]: [200, { name: "purseragent", tfa: { mode: "auth-only" } }] }), "t"))[0]).toMatchObject({ verdict: "attention" });
    expect((await npmAccountChecks(fake({ [U]: [200, { name: "purseragent", tfa: false }] }), "t"))[0]).toMatchObject({ verdict: "attention", detail: expect.stringMatching(/mode off/) });
    expect((await npmAccountChecks(fake({ [U]: [200, { name: "purseragent", tfa: { mode: "auth-and-writes" } }] }), "t"))[0]).toMatchObject({ verdict: "ok" });
  });

  it("Microsoft Entra: passkey-only is two passkeys and nothing weaker; a phone or an app code needs attention", async () => {
    const { microsoftChecks } = await import("../src/ops/ownerAccounts.js");
    const M = "https://graph.microsoft.com/v1.0/me/authentication/methods";
    const m = (...t: string[]) => fake({ [M]: [200, { value: t.map((x) => ({ "@odata.type": `#microsoft.graph.${x}AuthenticationMethod` })) }] });
    expect((await microsoftChecks(m("password", "fido2", "phone"), "t"))[0]).toMatchObject({ verdict: "attention", detail: expect.stringMatching(/keep two.*remove the weaker method\(s\): phone/) });
    expect((await microsoftChecks(m("password", "fido2", "fido2", "softwareOath"), "t"))[0]).toMatchObject({ verdict: "attention", detail: expect.stringMatching(/softwareOath/) });
    expect((await microsoftChecks(m("password", "fido2", "fido2"), "t"))[0]).toMatchObject({ verdict: "ok" });
  });
});
