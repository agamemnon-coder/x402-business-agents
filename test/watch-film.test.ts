// /watch plays the published demo (30 Nov, buyer review on the live site: the page said "The film · 4:43", "Film
// coming" and "Metal" while Home, the README and /proof link the demo, 3:15, on YouTube). The poster first with its
// play button (the player from youtube-nocookie.com only, loaded on click), a short key of what is real and what is
// simulated, the runs behind it with their records, and the next step. The longer walkthrough (src/film/cuts.ts) is not
// published, so its chapters and transcript are not on the page; Watch stays out of the menu (src/config/film.ts).
// The replay of the main run that was at /watch answers at /replay.
import { withSeo } from "../src/redesign/seoHead.js";
import { describe, expect, it } from "vitest";
import { DEMO_URL, PROMO_URL } from "../src/config/brand.js";
import { FILM_YOUTUBE_ID, WATCH_IN_MENU, filmId } from "../src/config/film.js";
import { claimHolds } from "../src/film/cuts.js";
import { CLAIMS } from "../src/film/claims.js";
import { ALTA, LABELS, REPO_BLOB, RUNS_SEEN, runsSeen } from "../src/film/key.js";
import { STILL_SHOTS, filmStills, stillAsset } from "../src/film/stills.js";
import { WATCH_VIDEO, filmFacts, filmWatchCsp, filmWatchPage } from "../src/redesign/filmWatch.js";
import { buildPages } from "../src/relay/assets.js";
import { FILM_WATCH_CSP, FILM_WATCH_PAGE, WATCH_PAGE } from "../src/servers/dashboard.js";
import { header } from "../src/redesign/ui.js";
import { navHtml } from "../src/ui/nav.js";
import { MORE_LINKS } from "../src/ui/more.js";
import { altaWords } from "../src/ui/formerly.js";
import { pageResponse } from "../worker/src/core.js";
import { textOutsideTags, withoutBlocks } from "./support/scriptBlocks.js";

const SITE = "https://x.test";
const ID = "AbCdEfGhIj_";
const demo = filmWatchPage();
const none = filmWatchPage({ id: null });
const withFilm = filmWatchPage({ id: ID });
const text = (html: string) => textOutsideTags(withoutBlocks(html, ["script", "style"], " ")).replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("/watch plays the published demo (30 Nov)", () => {
  it("is the demo Home, the README and /proof link: its id, its length, its title; no \"Film coming\", no 4:43, no Metal as a name", () => {
    expect(DEMO_URL).toBe(`https://youtu.be/${WATCH_VIDEO.id}`);
    expect(WATCH_VIDEO.length).toBe("3:15");
    expect(FILM_WATCH_PAGE).toBe(withSeo(demo, "/watch")); // 21 Dec 2026: the served page carries its search head (src/redesign/seoHead.ts)
    expect(demo).toContain(`<div class="player" id="player" data-id="${WATCH_VIDEO.id}">`);
    expect(demo).toContain('<button class="poster" id="play" type="button" aria-label="Play the demo (3:15)">');
    expect(demo).toContain(`<noscript><a class="poster" href="https://youtu.be/${WATCH_VIDEO.id}">`);
    expect(demo).toContain("<h1>Purser, the demo in 3:15</h1>");
    expect(text(demo)).toContain("the same one Home, /proof and the README link");
    expect(demo).toContain(`href="${PROMO_URL}"`);
    for (const gone of ["Film coming", "4:43", "The film ·", "Kit 11", "What you just saw"]) expect({ gone, on: text(demo).includes(gone) }).toEqual({ gone, on: false });
    // "Metal" only as the former name, or inside a run record's own heading (a quote of the record).
    const own = runsSeen().filter((r) => !RUNS_SEEN.some((x) => x.text === r.text)).map((r) => r.text);
    const rest = own.reduce((t, h) => t.split(h).join(""), text(demo)).split(ALTA).join("");
    expect(rest).not.toMatch(/\bMetal\b/);
    // The poster is a real frame of Purser's film (Home's hero), served from the site's own assets.
    expect(demo).toContain('<img src="assets/film-poster.webp" alt="" width="1600" height="900" fetchpriority="high">');
    expect(demo).not.toMatch(/<iframe/);
  });

  it("its CSP allows its one script and youtube-nocookie.com's frame, nothing more", () => {
    expect(FILM_WATCH_CSP).toMatch(/script-src 'sha256-/);
    expect(FILM_WATCH_CSP).toMatch(/; frame-src https:\/\/www\.youtube-nocookie\.com$/);
    const csp = filmWatchCsp(withFilm, true, () => "default-src 'none'; script-src 'sha256-x'; style-src 'sha256-y'", () => "style-only");
    expect(csp).toBe("default-src 'none'; script-src 'sha256-x'; style-src 'sha256-y'; frame-src https://www.youtube-nocookie.com");
    expect(filmWatchCsp(none, false, () => "x", () => "style-only")).toBe("style-only");
  });

  it("without an id (or with one that is not a YouTube id), the poster is a plain link to the demo, and the page has no script", () => {
    expect(none).toContain(`<a class="poster" href="${DEMO_URL}" target="_blank" rel="noopener" aria-label="Watch the demo on YouTube (3:15, opens in a new tab)">`);
    expect(none.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, "")).not.toMatch(/<script|<iframe|youtube-nocookie/);
    for (const bad of ["", "short", "has spaces!", 'x"><script>', "kCUsFHrxE-o-too-long"]) expect(filmId(bad)).toBeNull();
    expect(filmId("kCUsFHrxE-o")).toBe("kCUsFHrxE-o");
    expect(filmWatchPage({ id: 'x"><script>' })).toBe(none);
    expect(withFilm).toContain(`<div class="player" id="player" data-id="${ID}">`);
  });

  it("the walkthrough's stills stay served (the poster is one), each small, at /assets/film-<name> with its type", () => {
    const facts = filmFacts();
    const stills = filmStills();
    expect(facts.chapters.filter((c) => c.still).length).toBeGreaterThanOrEqual(9);
    const pages = buildPages({} as NodeJS.ProcessEnv);
    for (const [name, s] of Object.entries(stills)) {
      expect(s.body.length).toBeLessThan(name === "film-poster.webp" ? 120_000 : 40_000);
      const r = pageResponse(new Request(`${SITE}/assets/${name}`), pages)!;
      expect({ name, status: r.status, type: r.headers.get("content-type") }).toEqual({ name, status: 200, type: "image/webp" });
    }
    expect(stillAsset("poster.webp") in stills).toBe(true);
    expect(STILL_SHOTS).toContain("T3");
  });

  it("is served at /watch in both builds; the replay answers at /replay, and its old addresses lead there", () => {
    for (const pages of [buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv), buildPages({} as NodeJS.ProcessEnv)]) {
      const r = pageResponse(new Request(`${SITE}/watch`), pages)!;
      expect(r.status).toBe(200);
      expect(r.headers.get("content-security-policy")).toBe(pages.csp.watch);
      expect(pages.watch).toContain("<h1>Purser, the demo in 3:15</h1>");
      const replay = pageResponse(new Request(`${SITE}/replay`), pages)!;
      expect(replay.status).toBe(200);
      // The replay's heading since 12 Nov (home-story): what it is and its day, read from the record.
      expect(pages.replay).toContain("<h1>Replay of the main run, 3 November</h1>");
      expect(replay.headers.get("content-security-policy")).toBe(pages.csp.replay);
      for (const old of ["/live", "/demo"]) expect(pageResponse(new Request(`${SITE}${old}`), pages)?.headers.get("location")).toBe("/replay");
    }
    expect(WATCH_PAGE).toContain("Replay of the main run, 3 November");
  });

  it("keeps Watch out of every menu (one constant: the walkthrough film's id, still empty)", () => {
    expect(FILM_YOUTUBE_ID).toBe("");
    expect(WATCH_IN_MENU).toBe(false);
    expect(MORE_LINKS.map((l): string => l.key)).not.toContain("watch");
    expect(navHtml(null)).not.toMatch(/Watch/);
    expect(header(null)).not.toMatch(/>Watch</);
    const pages = buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv);
    for (const name of ["home", "watch", "replay", "proof", "metal", "airwallex", "visa", "claude"] as const) {
      const nav = /<nav[^>]*aria-label="Main"[^>]*>[\s\S]*?<\/nav>/.exec((pages as unknown as Record<string, string>)[name]!)?.[0] ?? "";
      expect({ name, watch: /Watch/.test(nav) }).toEqual({ name, watch: false });
    }
  });
});

describe("the page says what its records say", () => {
  it("\"The runs behind it\": each run links its own record (said to open on GitHub in a new tab), and rests on claims that hold", () => {
    const shown = runsSeen();
    // The five written entries are always there; a later run's entry only when its record is (Face ID on chain is, 12 Nov).
    expect(shown.map((r) => r.rail).filter((_, i) => !/faceid|tokeni/.test(shown[i]!.file))).toEqual(["Airwallex", ALTA, "Visa via Airi", "Claude", "Moneybird"]);
    for (const r of shown) {
      expect(demo).toContain(`<a href="${r.href}" target="_blank" rel="noopener">`);
      expect(r.href).toBe(REPO_BLOB + r.file);
      // 24 Dec 2026: the site's name for the rail, whatever name the record was written with.
      expect(text(demo).replace(" (formerly Metal)", "")).toContain(altaWords(r.text));
    }
    for (const r of RUNS_SEEN) for (const c of r.claims) {
      expect(CLAIMS.some((x) => x.id === c)).toBe(true);
      expect({ run: r.rail, c, holds: claimHolds(c) }).toEqual({ run: r.rail, c, holds: true });
    }
    for (const l of LABELS) { expect(text(demo)).toContain(l.text); for (const c of l.claims) expect(claimHolds(c)).toBe(true); }
    expect(text(demo)).toMatch(/paid by SWIFT \(settlement simulated\)/);
    expect(demo.split('<span class="vh"> (GitHub, opens in a new tab)</span>').length - 1).toBe(shown.length);
  });

  it("a run recorded later (Face ID on chain, the invoice token) appears once its record is here, in its record's own words", () => {
    const files = ["2026-11-07-awx-1.md", "2026-11-03-main-run.md", "2026-11-12-faceid-onchain.md", "2026-11-12-tokenize.md", "2026-11-12-tokenize.json"];
    const heads: Record<string, string> = { "docs/runs/2026-11-12-faceid-onchain.md": "# The owners' Face ID on chain, 12 November\n", "docs/runs/2026-11-12-tokenize.md": "# An invoice token on Metal, 12 November\n" };
    const shown = runsSeen(files, (p) => heads[p] ?? "# x\n");
    expect(shown.map((r) => [r.rail, r.day, r.text])).toEqual([
      ["Airwallex", "7 Nov", RUNS_SEEN[0]!.text], [ALTA, "3 Nov", RUNS_SEEN[1]!.text],
      [ALTA, "12 Nov", "The owners' Face ID on chain, 12 November"], [ALTA, "12 Nov", "An invoice token on Metal, 12 November"],
      ["Claude", "3 Nov", RUNS_SEEN[5]!.text],
    ]);
    // Not here: not shown.
    expect(runsSeen(["2026-11-07-awx-1.md"], () => "# x\n").map((r) => r.rail)).toEqual(["Airwallex"]);
  });

  it("names no anonymous person by a gendered pronoun and quotes no one", () => {
    expect(text(demo)).not.toMatch(/\b(he|she|his|her|him)\b/i);
    expect(demo).not.toMatch(/<blockquote|<q>/);
  });
});

describe("the next step", () => {
  it("ends in \"Now try it yourself\": /try/sign when the bundle has it, else the full demo", () => {
    // Since 12 Nov (the owner) every Try call to action opens the hands-on demo (TRY_URL); /try/sign keeps its own page.
    expect(buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv).watch).toContain('<a class="btn primary nextstep" href="/try/full" data-next="try">');
    expect(buildPages({} as NodeJS.ProcessEnv).watch).toContain('<a class="btn primary nextstep" href="/try/full" data-next="try">');
  });
});

describe("motion", () => {
  // 21 Dec 2026 (the site's new look): the poster and its button stand still; the film is the motion.
  it("nothing drifts or pulses before the film plays", () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(demo)![1]!;
    for (const gone of ["drift", "ping", "infinite alternate"]) expect(css).not.toContain(gone);
    expect(css).not.toMatch(/\.(poster|playbtn|player)[^{]*\{[^}]*animation: (?!none)/);
  });
});
