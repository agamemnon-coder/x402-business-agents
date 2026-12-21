// /partners/airwallex (30 Nov): one page for Airwallex's partnerships team (src/redesign/partnersAirwallex.ts), in the
// site's house style, one script (the silk light). What Purser adds on top of Airwallex; what is built and was run live in the sandbox,
// every figure from the run records (src/airwallex/apiTrail.ts, the same list /airwallex/calls shows); and the concrete
// asks, each from docs/real-customers.md or docs/airwallex-platform.md, which the page checks still say them. No logo
// beyond the site's own header, and no claim of a partnership. Served by the site Worker, the local dashboard and the
// offline judge.
import { withSeo } from "../src/redesign/seoHead.js";
import { describe, expect, it } from "vitest";
import { apiTrail } from "../src/airwallex/apiTrail.js";
import { PARTNERS_AWX_ASKS, PARTNERS_AWX_PATH, partnersAirwallexPage } from "../src/redesign/partnersAirwallex.js";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";
import { PARTNERS_AWX_CSP, PARTNERS_AWX_PAGE } from "../src/servers/dashboard.js";

const html = partnersAirwallexPage();
const text = html.replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("/partners/airwallex", () => {
  it("says what Purser adds on top of Airwallex", () => {
    expect(PARTNERS_AWX_PATH).toBe("/partners/airwallex");
    for (const s of ["approval over the exact signed terms", "checks the invoice before any payment", "books"]) expect(text.toLowerCase()).toContain(s);
  });

  it("states what was run live in the sandbox from the records only", () => {
    const t = apiTrail();
    expect(text).toContain(`${t.calls} calls`);
    expect(text).toContain(`${t.checks.transfers.match} of ${t.checks.transfers.total} transfers`);
    for (const r of t.runs) expect(text).toContain(r.title);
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
  });

  // 13 Dec 2026 (the owner: "upgrade the ... partners page"): one script, the silk light behind the page (src/ui/siteFlow.ts),
  // under its hash only: no 'unsafe-inline', and nothing it may ask of the network (no connect-src).
  it("is served by the site Worker and the local dashboard, its one script under a hash-based CSP", async () => {
    expect(PARTNERS_AWX_PAGE).toBe(withSeo(html, "/partners/airwallex")); // 21 Dec 2026: the served page carries its search head (src/redesign/seoHead.ts)
    expect(PARTNERS_AWX_CSP).toContain("default-src 'none'");
    expect(PARTNERS_AWX_CSP).toMatch(/script-src 'sha256-[A-Za-z0-9+/=]+'; style-src 'sha256-[A-Za-z0-9+/=]+';/);
    expect(PARTNERS_AWX_CSP).not.toMatch(/unsafe|connect-src/);
    // Code only: a JSON-LD data block is never run.
    expect((html.match(/<script\b(?![^>]*application\/ld\+json)[^>]*>/gi) ?? []).length).toBe(1);
    const pages = buildPages();
    const res = pageResponse(new Request(`https://kit11.example${PARTNERS_AWX_PATH}`), pages)!;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toBe(PARTNERS_AWX_CSP);
    expect(await res.text()).toContain("Purser has no partnership with Airwallex");
  });
});
