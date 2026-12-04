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
