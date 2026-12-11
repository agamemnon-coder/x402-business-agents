// "Built on Airwallex" (the owner, 14 Nov: the product is built on Airwallex, and that should show everywhere). One
// badge (src/ui/builtOn.ts) in the header of every page that carries the site's header (Home, /proof, /docs, /try on
// both of its screens, Purser Cloud's console and landing) and in the console's footer; the official logo file,
// unaltered, smaller than Purser's mark; "Built on" only, never a word that implies a partnership or an endorsement.
// The link preview says it too (test/site-meta.test.ts holds the card and the tags).
import { createHash } from "node:crypto";
import { START_LOGOS } from "../cloud/src/try/run.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { AIRWALLEX_LOGO_FILE, AIRWALLEX_LOGO_PATH, AIRWALLEX_LOGO_SRC, BUILT_ON_CSS, LOGO_HEIGHT, builtOnBadge } from "../src/ui/builtOn.js";
import { HEADER_CSS, header } from "../src/redesign/ui.js";
import { tryPage } from "../cloud/src/tryPage.js";
import { consoleCsp, consolePage } from "../cloud/src/console.js";
import { SITE_ORIGIN } from "../cloud/src/siteHeader.js";
import * as COPY from "../cloud/src/tryCopy.js";
import { t } from "../src/ui/i18n.js";
import { OG_DESCRIPTION, OG_IMAGE, OG_TITLE } from "../src/ui/meta.js";
import { pageResponse, type Pages } from "../worker/src/core.js";

const pages = buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv);
const n = "bm9uY2U=";
const cloudTry = tryPage(n, { origin: "https://x.test", rpId: "x.test" });
const cloudConsole = consolePage(n, { origin: "https://x.test", rpId: "x.test", mailDomain: "x.test" });
const badges = (html: string) => [...html.matchAll(/<a class="awx-badge[^"]*"[\s\S]*?<\/a>/g)].map((m) => m[0]);

describe("the Built on Airwallex badge", () => {
  it("is one component: the words, the official logo at a fixed height below Purser's 30 px mark, no endorsement words", () => {
    const b = builtOnBadge({ href: "airwallex" });
    expect(b).toBe(`<a class="awx-badge" href="airwallex" title="Built on Airwallex"><span class="awx-l">Built on</span><img src="${AIRWALLEX_LOGO_SRC}" alt="Airwallex" width="87" height="12"></a>`);
    expect(LOGO_HEIGHT).toBeLessThan(30);
    expect(b).not.toMatch(/partner|endorse|certified|official|approved|powered/i);
    // The same look in light and dark: a white pill (the file is a dark wordmark with no light version), never a filter.
    expect(BUILT_ON_CSS).toContain("background: #ffffff");
    expect(BUILT_ON_CSS).not.toMatch(/filter|opacity|invert|mix-blend/);
    expect(HEADER_CSS).toContain(BUILT_ON_CSS);
  });

  // 11 Dec 2026 (the owner: "take the Built on Airwallex away"): no page's header carries the badge any more; the
  // footer's "Built on" list and the link preview still say it.
  it("is in no page's header (Home, /proof, /docs, /try, Purser Cloud) and not in the console's app bar", () => {
    const headerOnly = (html: string) => /<header class="top">[\s\S]*?<\/header>/.exec(html)?.[0] ?? "";
    for (const [name, html] of [["home", pages.home as string], ["proof", pages.proof as string], ["docs", pages.docs as string], ["/try", cloudTry], ["console", cloudConsole]] as const) {
      expect({ name, inHeader: badges(headerOnly(html)).length }).toEqual({ name, inHeader: 0 });
      expect(html).not.toContain('<aside class="awx-row"');
    }
    expect(cloudConsole).not.toContain('<span class="awx-app">');
    expect(header("try", { base: SITE_ORIGIN, here: { try: "/try" } })).not.toContain("awx-badge");
    // The cloud's pages may still load images from the site; nothing else in the policy moved.
    expect(consoleCsp("N")).toContain(`img-src 'self' data: blob: ${SITE_ORIGIN};`);
  });

  // Site audit, 19 Nov (finding 4): the site serves the official file scaled to 306 x 42 (src/ui/logos/README.md); the
  // official file stays byte for byte.
  it("keeps the official file byte for byte (src/ui/logos/airwallex.png, docs/assets/logos/SOURCES.md) and serves its scaled copy", () => {
    const file = readFileSync(new URL("../src/ui/logos/airwallex.png", import.meta.url));
    const sources = readFileSync(new URL("../docs/assets/logos/SOURCES.md", import.meta.url), "utf8");
    expect(sources).toContain("`58f3984f584548271144122c7d139e9a6a8a1ad37d683263e74104ac65cd390e`");
    expect(createHash("sha256").update(file).digest("hex")).toBe("58f3984f584548271144122c7d139e9a6a8a1ad37d683263e74104ac65cd390e");
    const res = pageResponse(new Request(`https://x.test${AIRWALLEX_LOGO_PATH}`), pages as Pages);
    expect(res?.status).toBe(200);
    expect(res?.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(Buffer.from(pages.images["logo-airwallex.png"]!.data, "base64")).equals(readFileSync(AIRWALLEX_LOGO_FILE))).toBe(true);
  });

  it("leaves the others on the \"Works with\" line: Airwallex is the platform", () => {
    // /try's start (cloud/src/try/run.ts): "Works with", then Alta's and Claude's logos, Visa in text; no Airwallex logo.
    expect(COPY.START.worksWith).toBe("Works with");
    expect(START_LOGOS.map((l) => l.alt)).toEqual(["Alta (formerly Metal)", "Claude"]);
    expect(t("en", "cs.trust_works").startsWith("Works with Alta")).toBe(true);
    expect(t("nl", "cs.trust_works").startsWith("Werkt met Alta")).toBe(true);
  });

  it("is in the link preview: the title, the description, the alt text and a new image address", () => {
    expect(OG_TITLE).toBe("Purser · AI agents spend. You sign off. Built on Airwallex.");
    expect(OG_DESCRIPTION).toMatch(/Built on Airwallex\.$/);
    expect(OG_IMAGE).toMatch(/\/assets\/og-\d{4}\.png$/);
    const res = pageResponse(new Request(OG_IMAGE.replace(/^https:\/\/[^/]+/, "https://x.test")), pages as Pages);
    expect(res?.status).toBe(200);
  });
});
