// The outside site audit of 19 Nov (docs/evidence/site-quality.md) and its fixes of 20 Nov, on the built pages and the
// Worker's answers: the sandbox disclosure beside the primary buttons (6.3), the hero's text at full contrast in every
// frame and the phone's badge line inside a landmark (6.5), the /try logo chip's width and height, the Airwallex logo
// served at its shown size, and a year's immutable cache only for versioned static files (6.6). Also the owner's
// pilot and partnership address in the footer (20 Nov).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DESIGN_PARTNER_URL } from "../src/config/brand.js";
import { PRIVACY_CONTACT } from "../src/redesign/privacy.js";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { PLATE_SERVED, PLATE_STILLS } from "../src/ui/plate.js";
import { homePage } from "../src/redesign/home.js";
import { TOKENS, header } from "../src/redesign/ui.js";
import { buildPages } from "../src/relay/assets.js";
import { GLOBE_STILLS, LAND_FILE } from "../src/ui/engravedGlobe.js";
import { MOTION_FILE } from "../src/ui/sealMotion.js";
import { ASSET_VERSIONS, DAY_CACHE, IMMUTABLE_CACHE } from "../src/ui/assetVersions.js";
import { AIRWALLEX_LOGO_FILE, AIRWALLEX_LOGO_ORIGINAL, AIRWALLEX_LOGO_PATH, AIRWALLEX_LOGO_SIZE, AIRWALLEX_LOGO_SRC } from "../src/ui/builtOn.js";
import { LOGOS as SITE_LOGOS } from "../src/servers/dashboard.js";
import { AIRWALLEX_LOGO_DATA_URL } from "../cloud/src/awxLogo.gen.js";
import { LOGOS as TRY_LOGOS, presentExtra } from "../cloud/src/try/presentMode.js";
import { START } from "../cloud/src/tryCopy.js";
import { pageResponse } from "../worker/src/core.js";

const BASE = "https://relay.example.test";
const mainOf = (html: string) => /<main[\s\S]*<\/main>/.exec(html)![0];
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const pngSize = (b: Buffer) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) });

/** Every versioned file the site serves: all but the seal's pictures that Home never shows (src/ui/plate.ts PLATE_SERVED). */
const NOT_SERVED = new Set<string>(PLATE_STILLS.filter((x) => !PLATE_SERVED.includes(x)).map((x) => x.file)), SERVED_VERSIONS = Object.entries(ASSET_VERSIONS).filter(([n]) => !NOT_SERVED.has(n));

describe("6.3: a short sandbox disclosure beside the primary demo button", () => {
  /** The words of Home's first screen. */
  const hero = () => /<section class="hero">[\s\S]*?<\/section>/.exec(mainOf(homePage()))![0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  // 23 Dec 2026 (the owner: "remove the text below", "dont add this small grey text"): said once in the first screen, and by
  // the FAQ's first answer; what plays there by itself is named an example to a screen reader.
  it("Home: test money is said in the first screen, before anything can be pressed", () => {
    expect(hero()).toContain("Test money only, for now.");
    expect(homePage()).toMatch(/<summary>Is this real money\?<\/summary><p>No\. Everything runs on test money/);
  });

  it("/try's first screen: its line says test money", () => {
    // 21 Nov (Max, mockup 175): one start for every /try. 13 Dec 2026 (the owner: "remove the sandbox tag below the
    // demo"): the tiny line under the card is gone; the line under the headline says test money.
    expect(START.text).toMatch(/test money/i);
  });

  it("names no partner as endorsing, and says no banned word", () => {
    for (const s of [START.text, hero()]) expect(s).not.toMatch(/endorse|certified|approved by|partner of|stand-in/i);
  });
});

describe("6.5: accessibility", () => {
  // (21 Dec 2026: the old hero's wipe is gone; the seal keeps still under reduced motion, test/motion-seal.test.ts.)
  // 11 Dec 2026 (the owner: "take the Built on Airwallex away"): the phone's line left with the header's badge.
  it("the phone's \"Built on Airwallex\" line is gone from every page, with the header's badge", () => {
    expect(header("home")).not.toContain("awx-row");
    const pages = buildPages();
    for (const html of [pages.home!, pages.proof!, pages.verify!, pages.airwallex!]) expect(html).not.toContain('<aside class="awx-row"');
  });
});

describe("6.6: images and caching", () => {
  it("/try's logo chips set each image's own width and height", () => {
    const { script } = presentExtra("public");
    expect(script).toContain("i.width=PC.logos[k].w;i.height=PC.logos[k].h;");
    expect(TRY_LOGOS.airwallex).toMatchObject({ w: 306, h: 42 });
    for (const l of Object.values(TRY_LOGOS)) expect(l.w > 0 && l.h > 0).toBe(true);
  });

  it("serves the Airwallex wordmark scaled to 3x the badge (306 x 42), the original kept byte for byte", () => {
    const original = readFileSync(AIRWALLEX_LOGO_ORIGINAL), scaled = readFileSync(AIRWALLEX_LOGO_FILE);
    expect(sha(original)).toBe("58f3984f584548271144122c7d139e9a6a8a1ad37d683263e74104ac65cd390e");
    expect(pngSize(original)).toEqual({ width: 2435, height: 334 });
    expect(pngSize(scaled)).toEqual({ width: 306, height: 42 });
    expect(AIRWALLEX_LOGO_SIZE).toEqual({ width: 306, height: 42 });
    expect(scaled.length).toBeLessThan(12_000);
    expect(SITE_LOGOS["logo-airwallex.png"]!.body.equals(scaled)).toBe(true);
    expect(AIRWALLEX_LOGO_DATA_URL).toBe(`data:image/png;base64,${scaled.toString("base64")}`);
  });

  it("each linked version is the content of the file served at that address", () => {
    const pages = buildPages();
    const files: Record<string, Buffer> = {
      "inter.woff2": readFileSync("src/ui/inter.woff2"),
      "mona-sans.woff2": readFileSync("src/ui/mona-sans.woff2"),
      "logo-airwallex.png": readFileSync(AIRWALLEX_LOGO_FILE),
      "logo-claude-slate.svg": readFileSync("docs/assets/logos/claude-logo-slate.svg"),
    };
    // 21 Dec 2026: Home's globe (its land and its two stills) and its motion, as the site serves them (test/engraved-globe.test.ts, test/motion-seal.test.ts).
    for (const name of [LAND_FILE, ...Object.values(GLOBE_STILLS), MOTION_FILE, ...SERVED_VERSIONS.map(([n]) => n).filter((n) => ["purser-rails.js", "purser-plate.js", "purser-paper.js"].includes(n) || /^(rail|plate|paper)-/.test(n))]) files[name] = Buffer.from(SITE_LOGOS[name]!.body);
    for (const [name, v] of SERVED_VERSIONS) {
      expect(sha(files[name]!).slice(0, 12), name).toBe(v);
      expect(pages.versions![`/assets/${name}`], name).toBe(v);
    }
    expect(AIRWALLEX_LOGO_SRC).toBe(`${AIRWALLEX_LOGO_PATH}?v=${ASSET_VERSIONS["logo-airwallex.png"]}`);
    expect(TOKENS).toContain(`url(assets/mona-sans.woff2?v=${ASSET_VERSIONS["mona-sans.woff2"]})`);
    // (13 Dec 2026: the integrations band, which showed Claude's mark, left Home; /docs keeps it.)
    expect(pages.docs).toContain(`src="assets/logo-claude-slate.svg?v=${ASSET_VERSIONS["logo-claude-slate.svg"]}"`);
    // 11 Dec 2026: no header shows the Airwallex badge any more; the file is still served at its versioned address.
    expect(pages.images["logo-airwallex.png"]).toBeTruthy();
  });

  it("the Worker caches a versioned static file for a year, immutable; unversioned or stale for a day; pages and JSON never", () => {
    const pages = buildPages();
    const get = (path: string) => pageResponse(new Request(`${BASE}${path}`), pages)!;
    for (const [name, v] of SERVED_VERSIONS) {
      expect(get(`/assets/${name}?v=${v}`).headers.get("cache-control"), name).toBe(IMMUTABLE_CACHE);
      expect(get(`/assets/${name}`).headers.get("cache-control"), name).toBe(DAY_CACHE);
      expect(get(`/assets/${name}?v=000000000000`).headers.get("cache-control"), name).toBe(DAY_CACHE);
    }
    expect(IMMUTABLE_CACHE).toBe("public, max-age=31536000, immutable");
    for (const path of ["/", "/home", "/proof", "/approve/P-0001", "/proof.json", "/robots.txt", "/sitemap.xml"]) expect(get(path).headers.get("cache-control"), path).toBe("no-store");
  });
});

describe("the pilot and partnership address (the owner, 20 Nov)", () => {
  // 30 Nov (the owner): the footer of every page no longer shows the personal address; "Contact" opens the pilot's form
  // (/business#pilot), and the commit's slot follows it (filled by the Worker). /privacy keeps the controller's address.
  it("is in the first row of every page's footer, as a Contact link to the pilot's form (21 Dec 2026: the owner's second design)", () => {
    const pages = buildPages();
    for (const html of [pages.home!, pages.proof!, pages.verify!, pages.airwallex!, pages.security!, pages.docs!, pages.privacy!]) {
      const foot = /<footer class="foot">[\s\S]*?<\/footer>/.exec(html)![0];
      expect(foot).toMatch(/<div class="frow">(?:(?!<\/div>)[\s\S])*<a class="flink" href="\/?business#pilot">Contact<\/a>/);
      expect(foot).toContain("<!--purser:commit-->");
      expect(foot).not.toContain(PRIVACY_CONTACT);
    }
    expect(pages.privacy!).toContain(`href="mailto:${PRIVACY_CONTACT}"`);
  });

  it("is the design-partner link (/try/sign, README): the pilot's form on /business (30 Nov); Home's way there is For companies, first in its header", () => {
    // 30 Nov, the owner: the personal address only on /privacy (was a mailto with it).
    expect(DESIGN_PARTNER_URL).toBe(`${SITE_URL}/business#pilot`);
    expect(homePage()).toMatch(/<nav class="tabs"[^>]*><a href="business">For companies<\/a>/);
  });

  // 30 Nov, the owner: the personal address only on /privacy (its controller contact). 21 Dec 2026: /privacy's contact
  // is the role address privacy@purseragent.com, so the owner's personal mailbox is on no page at all, nor in the
  // README, llms.txt or Ask Purser's generated pack; the role address may appear where a page needs it.
  it("keeps the owner's personal mailbox off every built page, the README, llms.txt and the Ask Purser pack", () => {
    const personal = /@outlook\.com/i;
    for (const pages of [buildPages(), buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv)]) {
      const found = Object.entries(pages as unknown as Record<string, unknown>).filter(([, v]) => personal.test(JSON.stringify(v))).map(([k]) => k);
      expect(found).toEqual([]);
      // 21 Dec 2026: each page's Markdown (for agents) says what its page says: no personal mailbox in any of them.
      expect(Object.entries(pages.markdown!).filter(([, md]) => personal.test(md)).map(([path]) => path)).toEqual([]);
      expect(pages.privacy!).toContain(PRIVACY_CONTACT);
    }
    expect(PRIVACY_CONTACT).toBe("privacy@purseragent.com");
    for (const f of ["README.md", "llms.txt", "cloud/src/ask/pack.gen.ts"]) expect({ f, has: personal.test(readFileSync(f, "utf8")) }).toEqual({ f, has: false });
  }, 120_000);
});
