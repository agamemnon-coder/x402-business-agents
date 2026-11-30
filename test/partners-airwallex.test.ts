// /partners/airwallex (30 Nov): one page for Airwallex's partnerships team (src/redesign/partnersAirwallex.ts), in the
// site's house style, no script. What Purser adds on top of Airwallex; what is built and was run live in the sandbox,
// every figure from the run records (src/airwallex/apiTrail.ts, the same list /airwallex/calls shows); and the concrete
// asks, each from docs/real-customers.md or docs/airwallex-platform.md, which the page checks still say them. No logo
// beyond the site's own header, and no claim of a partnership. Served by the site Worker, the local dashboard and the
// offline judge.
import { describe, expect, it } from "vitest";
import { apiTrail } from "../src/airwallex/apiTrail.js";
import { PARTNERS_AWX_ASKS, PARTNERS_AWX_PATH, partnersAirwallexPage } from "../src/redesign/partnersAirwallex.js";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";
import { PARTNERS_AWX_CSP, PARTNERS_AWX_PAGE } from "../src/servers/dashboard.js";

const html = partnersAirwallexPage();
const text = html.replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/\s+/g, " ");

describe("/partners/airwallex", () => {
  it("says what Purser adds on top of Airwallex", () => {
    expect(PARTNERS_AWX_PATH).toBe("/partners/airwallex");
    for (const s of ["approval over the exact signed terms", "checks the invoice before any payment", "books"]) expect(text.toLowerCase()).toContain(s);
  });

  it("states what was run live in the sandbox from the records only", () => {
    const t = apiTrail();
    expect(text).toContain(`${t.calls} calls`);
    expect(text).toContain(`${t.checks.transfers.match} of ${t.checks.transfers.total} transfers`);
    for (const r of t.runs) expect(text).toContain(r.title.replace(/&/g, "&"));
    expect(text).toMatch(/test money/);
  });

  it("lists the five asks, each from the repository's own docs", () => {
    expect(PARTNERS_AWX_ASKS.map((a) => a.id)).toEqual(["oauth-app", "onboarding-template", "fx-scope", "fx-on-behalf-of", "sole-trader"]);
    for (const a of PARTNERS_AWX_ASKS) {
      expect(text).toContain(a.ask);
      expect(a.source).toMatch(/^docs\/(real-customers|airwallex-platform|after-the-kit)\.md$/);
    }
    expect(text).toMatch(/OAuth application/);
    expect(text).toMatch(/template open ID/);
    expect(text).toMatch(/fx\/quotes\/create/);
    expect(text).toMatch(/x-on-behalf-of/);
    expect(text).toMatch(/sole trader/);
  });

  it("claims no partnership, and shows no logo of its own", () => {
    expect(text).toMatch(/Purser has no partnership with Airwallex/);
    expect(text).not.toMatch(/in partnership with|official partner|endorsed by|certified by|approved by Airwallex|Airwallex partner\b/i);
    const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
    expect(main).not.toMatch(/<img|logo/i);
    expect(html).not.toContain("<script>");
  });

  it("is served by the site Worker and the local dashboard, under a CSP without script", async () => {
    expect(PARTNERS_AWX_PAGE).toBe(html);
    expect(PARTNERS_AWX_CSP).toContain("default-src 'none'");
    expect(PARTNERS_AWX_CSP).not.toContain("script-src");
    const pages = buildPages();
    const res = pageResponse(new Request(`https://kit11.example${PARTNERS_AWX_PATH}`), pages)!;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toBe(PARTNERS_AWX_CSP);
    expect(await res.text()).toContain("Purser has no partnership with Airwallex");
  });
});
