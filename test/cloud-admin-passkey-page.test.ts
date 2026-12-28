// The page a named platform admin registers their passkey on (app.purseragent.com/tools/admin-passkey): the admin key
// is typed in, used for two calls to this origin and never stored; the passkey is made on the device (Face ID) and
// proves itself over the cloud's register challenge (cloud/src/adminPasskeys.ts). Breaks if the page is missing, has
// no strict CSP of its own, stores or sends the key anywhere else, or drops the sign-in challenge domain.
import { describe, expect, it } from "vitest";
import { ADMIN_PASSKEY_PATH } from "../cloud/src/adminPasskeyPage.js";
import { handle } from "../cloud/src/app.js";
import { testCloud } from "./support/cloud.js";

describe("the admin passkey page", () => {
  it("is served with its own nonce CSP and the cloud's page headers", async () => {
    const c = testCloud();
    const r = await handle(new Request(`${c.env.origin}${ADMIN_PASSKEY_PATH}`), c.env);
    expect(r.status).toBe(200);
    const csp = r.headers.get("content-security-policy") ?? "";
    expect(csp).toMatch(/default-src 'none'/);
    expect(csp).toMatch(/script-src 'nonce-[A-Za-z0-9+/=_-]+'/);
    expect(csp).toMatch(/connect-src 'self'/);
    expect(csp).toMatch(/frame-ancestors 'none'/);
    expect(r.headers.get("permissions-policy")).toMatch(/publickey-credentials-create=\(self\)/);
    const html = await r.text();
    expect(html).toContain("/v1/admin/passkey/challenge");
    expect(html).toContain("'purser/signin/v1'");
    expect(html).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|innerHTML|on(click|load)=/);
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    // Every deployment serves this page: an unknown key is said of the address it is on, never of a Worker by name.
    expect(html).toContain("the ADMIN_KEYS secret of the deployment at '+location.host+'");
    expect(html).not.toMatch(/purser-(cloud|try)/);
  });

  // 11 Dec 2026 (the owner on an iPhone: "not found"): the address with a trailing slash serves the same page; nothing
  // else under it does.
  it("answers with a trailing slash too, and nothing else under its path", async () => {
    const c = testCloud();
    const r = await handle(new Request(`${c.env.origin}${ADMIN_PASSKEY_PATH}/`), c.env);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toMatch(/script-src 'nonce-/);
    expect(await r.text()).toContain("Register your admin passkey");
    expect((await handle(new Request(`${c.env.origin}${ADMIN_PASSKEY_PATH}/x`), c.env)).status).not.toBe(200);
  });
});
