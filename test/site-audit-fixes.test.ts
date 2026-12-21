// The outside site audit of 19 Nov (docs/evidence/site-quality.md) and its fixes of 20 Nov, on the built pages and the
// Worker's answers: the sandbox disclosure beside the primary buttons (6.3), the hero's text at full contrast in every
// frame and the phone's badge line inside a landmark (6.5), the /try logo chip's width and height, the Airwallex logo
// served at its shown size, and a year's immutable cache only for versioned static files (6.6). Also the owner's
// pilot and partnership address in the footer (20 Nov).
import { legalRouteFor } from "../src/lib/legalEntity.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTACT_LINE, DESIGN_PARTNER_LABEL, DESIGN_PARTNER_URL } from "../src/config/brand.js";
import { PRIVACY_CONTACT } from "../src/redesign/privacy.js";
import { SITE_URL } from "../src/ui/siteUrl.js";
import { HERO_FLOW_CSS } from "../src/redesign/heroFlow.js";
import { REASSURE, SANDBOX_NOTE, homePage } from "../src/redesign/home.js";
import { AWX_ROW_LABEL, TOKENS, header } from "../src/redesign/ui.js";
import { buildPages } from "../src/relay/assets.js";
import { ASSET_VERSIONS, DAY_CACHE, IMMUTABLE_CACHE } from "../src/ui/assetVersions.js";
import { AIRWALLEX_LOGO_FILE, AIRWALLEX_LOGO_ORIGINAL, AIRWALLEX_LOGO_PATH, AIRWALLEX_LOGO_SIZE, AIRWALLEX_LOGO_SRC, builtOnBadge } from "../src/ui/builtOn.js";
import { LOGOS as SITE_LOGOS } from "../src/servers/dashboard.js";
import { AIRWALLEX_LOGO_DATA_URL } from "../cloud/src/awxLogo.gen.js";
import { LOGOS as TRY_LOGOS, presentExtra } from "../cloud/src/try/presentMode.js";
import { START } from "../cloud/src/tryCopy.js";
import { pageResponse } from "../worker/src/core.js";

const BASE = "https://relay.example.test";
const mainOf = (html: string) => /<main[\s\S]*<\/main>/.exec(html)![0];
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const pngSize = (b: Buffer) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) });

describe("6.3: a short sandbox disclosure beside the primary demo button", () => {
  // Max, 21 Nov: "drop the line under the CTAs": the disclosure moved into the Workflow card beside the buttons.
  it("Home: no Workflow card, no test money in the hero's line; the finalist line under the buttons, no sandbox line", () => {
    expect(SANDBOX_NOTE).toBe("Sandbox demo: test money, no real settlement.");
    for (const html of [homePage(), homePage(undefined, { trySign: true })]) {
      const m = mainOf(html);
      // 21 Nov: the hero's primary button starts the judge tour; the sandbox line, after its shield icon, is right under both.
      // 21 Nov, later (owner: say what competitors advertise): the Workflow label says "Sandbox · no account needed".
      expect(m).not.toContain(SANDBOX_NOTE);
      // 30 Nov (the owner): the finalist line sits under the buttons; since 15 Dec 2026 the award line, linked to /press. 11 Dec 2026 (the owner: "take the example away"):
      // the Workflow card is gone; the line also opens the "What's real?" fold, and the hero's own line says test money.
      expect(m).toMatch(/<div class="ctas"><a class="btn primary big start"[\s\S]*?<\/div>\s*<p class="finalist"><a href="\/press">3× winner · Airwallex Agentic Banking Hackathon<\/a> · <a href="security#not-finished">What is not finished<\/a> · <a href="#real" data-real>What's real\?<\/a><\/p>\s*<p class="pqline">[\s\S]*?<\/p>\s*<\/div>\s*<\/div><\/section>/);
      expect(m).not.toContain('<div class="wf"');
      // 11 Dec 2026, later (the owner): the hero's line no longer says test money; the cent's tile and the fold do.
      expect(m).not.toMatch(/<p class="what">[^<]*[Tt]est money/);
      expect(REASSURE).toEqual({ sign: SANDBOX_NOTE, world: SANDBOX_NOTE });
    }
  });

  it("/try's first screen: its line says test money", () => {
    // 21 Nov (Max, mockup 175): one start for every /try. 13 Dec 2026 (the owner: "remove the sandbox tag below the
    // demo"): the tiny line under the card is gone; the line under the headline says test money.
    expect(START.text).toMatch(/test money/);
  });

  it("names no partner as endorsing, and says no banned word", () => {
    for (const s of [SANDBOX_NOTE, START.text]) expect(s).not.toMatch(/endorse|certified|approved by|partner of|stand-in/i);
  });
});

describe("6.5: accessibility", () => {
  it("the hero's pieces are revealed by a wipe, never by opacity: their words are drawn at full contrast in every frame", () => {
    const frames = [...HERO_FLOW_CSS.matchAll(/@keyframes hf-[^{]+\{([\s\S]*?)\}\s*\}/g)].map((m) => m[1]!);
    expect(frames.length).toBeGreaterThan(10);
    for (const f of frames) expect(f).not.toMatch(/opacity/);
    expect(HERO_FLOW_CSS).toMatch(/@keyframes hf-hfreader \{[^\n]*clip-path: inset\(0 0 100% 0\)/);
  });

  it("with reduced motion nothing in the hero animates: the final frame stands", () => {
    const motion = /@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}/.exec(HERO_FLOW_CSS)![1]!;
    const outside = HERO_FLOW_CSS.replace(motion, "");
    expect(outside).not.toMatch(/^\s*\.hf [^{]*\{[^}]*animation:\s*hf-/m);
    expect(motion).toMatch(/\.hf \.hf-reader \{ animation: hf-hfreader/);
  });

  // 11 Dec 2026 (the owner: "take the Built on Airwallex away"): the phone's line left with the header's badge.
  it("the phone's \"Built on Airwallex\" line is gone from every page, with the header's badge", () => {
    expect(AWX_ROW_LABEL).toBe("Built on Airwallex");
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
    // The badge shows it 87 x 12 CSS px (21 Nov, Max: smaller beside the brand), the file still sharp at 3.5x.
    expect(builtOnBadge()).toContain(`<img src="${AIRWALLEX_LOGO_SRC}" alt="Airwallex" width="87" height="12">`);
  });

  it("each linked version is the content of the file served at that address", () => {
    const pages = buildPages();
    const files: Record<string, Buffer> = {
      "inter.woff2": readFileSync("src/ui/inter.woff2"),
      "logo-airwallex.png": readFileSync(AIRWALLEX_LOGO_FILE),
      "logo-claude-slate.svg": readFileSync("docs/assets/logos/claude-logo-slate.svg"),
    };
    for (const [name, v] of Object.entries(ASSET_VERSIONS)) {
      expect(sha(files[name]!).slice(0, 12), name).toBe(v);
      expect(pages.versions![`/assets/${name}`], name).toBe(v);
    }
    expect(AIRWALLEX_LOGO_SRC).toBe(`${AIRWALLEX_LOGO_PATH}?v=${ASSET_VERSIONS["logo-airwallex.png"]}`);
    expect(TOKENS).toContain(`url(assets/inter.woff2?v=${ASSET_VERSIONS["inter.woff2"]})`);
    // (13 Dec 2026: the integrations band, which showed Claude's mark, left Home; /docs keeps it.)
    expect(pages.docs).toContain(`src="assets/logo-claude-slate.svg?v=${ASSET_VERSIONS["logo-claude-slate.svg"]}"`);
    // 11 Dec 2026: no header shows the Airwallex badge any more; the file is still served at its versioned address.
    expect(pages.images["logo-airwallex.png"]).toBeTruthy();
  });

  it("the Worker caches a versioned static file for a year, immutable; unversioned or stale for a day; pages and JSON never", () => {
    const pages = buildPages();
    const get = (path: string) => pageResponse(new Request(`${BASE}${path}`), pages)!;
    for (const [name, v] of Object.entries(ASSET_VERSIONS)) {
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
  it("is the last line of the footer on every page that shares it, as a Contact link to the pilot's form", () => {
    expect(CONTACT_LINE).toBe("Pilot or partnership?");
    const pages = buildPages();
    for (const html of [pages.home!, pages.proof!, pages.verify!, pages.airwallex!, pages.security!, pages.docs!, pages.privacy!]) {
      const foot = /<footer class="foot">[\s\S]*?<\/footer>/.exec(html)![0];
      expect(foot).toMatch(/<p class="fcontact"><span>Pilot or partnership\? <a href="\/?business#pilot">Contact<\/a><\/span><!--purser:commit--><\/p><\/div><\/footer>$/);
      expect(foot).not.toContain(PRIVACY_CONTACT);
    }
    expect(pages.privacy!).toContain(`href="mailto:${PRIVACY_CONTACT}"`);
  });

  it("is the design-partner link (/try/sign, README) and Home's: the pilot's form on /business (30 Nov)", () => {
    // 30 Nov, the owner: the personal address only on /privacy (was a mailto with it).
    expect(DESIGN_PARTNER_URL).toBe(`${SITE_URL}/business#pilot`);
    expect(mainOf(homePage())).toContain(`<p class="partner"><a href="business#pilot">${DESIGN_PARTNER_LABEL} →</a></p>`);
  });

  // 30 Nov, the owner: the personal address only on /privacy (its controller contact). Every page the site and the
  // relay build, with and without /try/sign, the README, llms.txt and Ask Purser's generated pack: not there.
  it("appears on no built page but /privacy, nor in the README, llms.txt or the Ask Purser pack", () => {
    for (const pages of [buildPages(), buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv)]) {
      // 21 Dec 2026: the privacy contact is a role address (privacy@), which the agreements and policies (pages.legal:
      // the DPA's instructions, the cookie statement, the service levels) name as their contact too; no other page does.
      const found = Object.entries(pages as unknown as Record<string, unknown>).filter(([k, v]) => k !== "privacy" && k !== "legal" && k !== "markdown" && JSON.stringify(v).includes(PRIVACY_CONTACT)).map(([k]) => k);
      expect(found).toEqual([]);
      // 21 Dec 2026: each page's Markdown (for agents) says what its page says: the address only in /privacy's.
      expect(Object.entries(pages.markdown!).filter(([path, md]) => path !== "/privacy" && !legalRouteFor(path, false) && md.includes(PRIVACY_CONTACT)).map(([path]) => path)).toEqual([]);
      expect(pages.privacy!).toContain(PRIVACY_CONTACT);
    }
    for (const f of ["README.md", "llms.txt", "cloud/src/ask/pack.gen.ts"]) expect({ f, has: readFileSync(f, "utf8").includes(PRIVACY_CONTACT) }).toEqual({ f, has: false });
  });
});
