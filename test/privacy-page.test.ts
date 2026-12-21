// /privacy (20 Nov; outside audit, finding 3.4): a short public page, under "More" and in the footer, that says what is
// kept, for how long and who processes it, links the engineering inventory and its subprocessor list, gives the contact
// the owner asked to publish, says it is not legal advice, carries no founder bio, and stays within its word budget.
import { withSeo } from "../src/redesign/seoHead.js";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTIVITIES, activityTransfers, CONTROLLER_ACTIVITIES } from "../src/compliance/gdpr.js";
import { loadRegister } from "../src/compliance/thirdParties.js";
import { AP_URL, BROWSER_STORAGE, COMPANY_LEGAL, controllerLine, INVENTORY_DOC, NO_TRACKING_LINE, NOT_LEGAL_ADVICE, PRIVACY_CONTACT, RELAY_COOKIE, TRY_MARK_COOKIE, RETENTION_DOC, SUBPROCESSORS, SUBPROCESSORS_ANCHOR, WEB_ANALYTICS_LINE, privacyPage } from "../src/redesign/privacy.js";
import { esc } from "../src/redesign/ui.js";
import { buildPages } from "../src/relay/assets.js";
import { PRIVACY_PAGE } from "../src/servers/dashboard.js";
import { moreLinks } from "../src/ui/more.js";
import { pageResponse, type Pages } from "../worker/src/core.js";
import { visibleWords } from "./support/visibleWords.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const html = privacyPage();
const text = (/<main[\s\S]*?<\/main>/.exec(html)?.[0] ?? "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** A heading's anchor as GitHub makes it: lower case, punctuation out, spaces to hyphens. */
const anchorOf = (heading: string) => `#${heading.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-")}`;
/** The .ts files under a directory (generated ones left out) whose text matches. */
function grepFiles(dir: string, re: RegExp, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (n !== "node_modules") grepFiles(p, re, out); } else if (/\.ts$/.test(n) && !/\.gen\./.test(n) && re.test(readFileSync(p, "utf8"))) out.push(p);
  }
  return out;
}

describe("/privacy", () => {
  it("is served by the site, listed under More and in the footer, and built once", () => {
    expect(PRIVACY_PAGE).toBe(withSeo(html, "/privacy")); // 21 Dec 2026: the served page carries its search head (src/redesign/seoHead.ts)
    const pages = buildPages() as unknown as Pages;
    const res = pageResponse(new Request("https://x.test/privacy"), pages);
    expect(res?.status).toBe(200);
    // Since 13 Dec 2026 one script, the silk light behind the page (src/ui/siteFlow.ts): one hash, never 'unsafe-inline', and
    // it may ask nothing of the network (no connect-src: default-src 'none' holds).
    expect(res?.headers.get("content-security-policy")).toMatch(/^default-src 'none'; script-src 'sha256-[A-Za-z0-9+/=]+'; style-src 'sha256-[A-Za-z0-9+/=]+'; /);
    expect(res?.headers.get("content-security-policy")).not.toMatch(/unsafe|connect-src/);
    expect(moreLinks().find((l) => l.key === "privacy")).toEqual({ key: "privacy", label: "Privacy", href: "privacy", group: "product" });
    expect(html).toMatch(/<footer class="foot">[\s\S]*<a class="flink" href="\/?privacy">Privacy<\/a>/);
  }, 120_000); // building every page of the site takes a few seconds

  it("links the data inventory, its subprocessor list and the retention rules, and every link resolves in the repository", () => {
    expect(html).toContain(`/${INVENTORY_DOC}"`);
    expect(html).toContain(`/${INVENTORY_DOC}${SUBPROCESSORS_ANCHOR}"`);
    expect(html).toContain(`/${RETENTION_DOC}"`);
    const inventory = read(INVENTORY_DOC);
    expect(inventory.split("\n").filter((l) => l.startsWith("## ")).map((l) => anchorOf(l.slice(3)))).toContain(SUBPROCESSORS_ANCHOR);
    for (const s of SUBPROCESSORS) expect(inventory).toContain(`**${s.name}**`);
    for (const s of SUBPROCESSORS) expect(html).toContain(`<b>${s.name}</b>`);
  });

  // 30 Nov (GDPR layer): the page named 6 services while the record of processing names 17 recipients. The list is now
  // built from the third-party register: every provider that receives personal data in a processing activity.
  it("names every recipient of the record of processing, from the third-party register, with what it receives and where", () => {
    const register = loadRegister();
    const recipients = new Set(ACTIVITIES.flatMap((a) => a.recipients));
    expect(SUBPROCESSORS.map((s) => s.id).sort()).toEqual([...recipients].sort());
    expect(SUBPROCESSORS.length).toBe(18);
    for (const s of SUBPROCESSORS) {
      const p = register.providers.find((x) => x.id === s.id)!;
      expect(p, s.id).toBeDefined();
      expect(html).toContain(`<b>${esc(p.name)}</b>`);
      expect(s.where).toBe(p.location.replace(/\s*\(docs\/[^)]*\)/g, ""));
    }
  });

  it("says what erasure deletes, as the code does, and that suppliers' bank details stay with the books", () => {
    expect(text).toMatch(/e-mail, passkeys, sessions and alert address are deleted at once/);
    expect(text).toMatch(/Suppliers' names and bank details .*sole trader.* seven years/);
  });

  it("gives the published contact, says it is not legal advice, and holds no founder bio", () => {
    expect(html).toContain(`href="mailto:${PRIVACY_CONTACT}"`);
    expect(PRIVACY_CONTACT).toBe("privacy@purseragent.com"); // 21 Dec 2026: a role address, no longer a personal one
    expect(text).toContain(`${NOT_LEGAL_ADVICE}.`);
    for (const doc of [INVENTORY_DOC, RETENTION_DOC]) expect(read(doc)).toContain(`**${NOT_LEGAL_ADVICE}.**`);
    expect(text).not.toMatch(/founder|biography|\bbio\b|Geurtsen is|about me/i);
    expect(text).toMatch(/seven years/);
  });

  // 21 Nov (Max: "It must be better and prettier. Make clear, with GDPR etc., that we are EU compliant"): 340, with where
  // the data lives, the rights and the services' locations in sight (test/site-v4.test.ts holds the same budget).
  // 30 Nov (the owner): +20 for "What this site collects", the pilot request's fields, purpose, basis, period and
  // recipients (357 as built).
  // 30 Nov, review: no company is registered yet. The page claimed "Registered with the KvK" and "A company registered in
  // the Netherlands (KvK)"; it now names the controller as it is, and shows a company only once COMPANY_LEGAL is set.
  it("claims no KvK registration while no company is registered, and names the controller truthfully", () => {
    expect(COMPANY_LEGAL).toBeNull();
    expect(html).not.toMatch(/KvK [0-9]|registered with the KvK|registered in the Netherlands|Chamber of Commerce/i);
    expect(text).toContain("Purser: Run by its maintainer, a private person in the Netherlands (EU). No company is registered yet; its name, address and KvK number will appear here once it is.");
    expect(controllerLine({ name: "Purser B.V.", address: "Example 1, Amsterdam", kvk: "12345678" })).toBe("Purser: Purser B.V., Example 1, Amsterdam, KvK 12345678, the Netherlands (EU).");
    // 30 Nov (compliance review): Claude is on for the public demo's Ask Purser, and /privacy says so.
    expect(text).toContain("United States: Claude on for the public demo's Ask Purser; for your company only when switched on");
  });

  // 30 Nov, review: +30 for the controller said truthfully (no company registered yet; its details once it is) and the
  // Ask Purser line in where the data lives (386 as built).
  // 30 Nov, compliance review item 1: +60 for "When Purser decides" (its heading, one line, the no-tracking line and
  // three fold summaries), the rest folded; the leaving line and lane (item 4); the accessibility statement (448 as built).
  // 13 Dec 2026 (the owner: "upgrade the ... privacy ... page"): +90 for the hero's three buttons, six principles as cards
  // and the table of what is kept, where and how long (in place of the three lanes); the data flow is a drawing (532 as built).
  it("stays within 540 words in sight, the folds closed", () => {
    expect(visibleWords(html)).toBeLessThanOrEqual(540);
    // Four since 30 Nov: what each of the 17 services receives, and where, is folded under their names. Seven since the
    // compliance review: Purser's own purposes and bases, the rights and the complaint, and what the browser keeps.
    expect((html.match(/<details class="fold"/g) ?? []).length).toBe(7);
    expect(html).not.toMatch(/<details class="fold" open/);
  });
});

// 30 Nov (compliance review item 1): /privacy was not a full Art. 13 notice for what Purser itself decides. It now says,
// per activity of the record where Purser is controller, the purpose, the basis and the interest on (f), how long and
// where it goes; the rights (rectification, restriction, objection) and the Autoriteit Persoonsgegevens; and what the
// browser keeps: no tracking cookie, the storage keys the code writes, each one listed. 20 Dec 2026 (the owner): the one
// counter, Cloudflare Web Analytics, cookieless and only when WEB_ANALYTICS_TOKEN is set, said on the page.
describe("/privacy as Purser's own notice (Art. 13)", () => {
  const all = (html.match(/<section class="card pv-sec" id="controller"[\s\S]*?<\/section>/) ?? [""])[0];
  const said = all.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

  it("names each activity Purser controls with its purpose, basis, interests, retention and transfers", () => {
    expect(CONTROLLER_ACTIVITIES.length).toBeGreaterThanOrEqual(6);
    for (const a of CONTROLLER_ACTIVITIES) {
      expect(said, a.id).toContain(a.name);
      expect(said, a.id).toContain(a.purpose);
      if (a.interests) expect(said, a.id).toContain(`Our interest: ${a.interests}`);
      expect(said, a.id).toContain(activityTransfers(a));
    }
    expect(said).toContain("Art. 6(1)(f)");
    expect(said).toMatch(/12 months/);
  });

  it("gives the rights, objection under Art. 21 included, and the Autoriteit Persoonsgegevens", () => {
    for (const s of ["Art. 15", "Art. 16", "Art. 17", "Art. 18", "Objection (Art. 21)", "Autoriteit Persoonsgegevens"]) expect(said, s).toContain(s);
    expect(all).toContain(`href="${AP_URL}"`);
    expect(said).toContain("no Chapter V safeguard recorded yet");
  });

  it("says no tracking cookie, names the one cookieless page count, and the site's pages set no cookie", () => {
    expect(said).toContain(NO_TRACKING_LINE);
    expect(said).toContain(WEB_ANALYTICS_LINE);
    for (const w of ["Cloudflare Web Analytics", "when switched on", "No cookie", "nothing kept in your browser", "without their query or fragment", "/verify", "/pilot-scope"]) expect(WEB_ANALYTICS_LINE, w).toContain(w);
    const pages = buildPages() as unknown as Pages;
    for (const p of ["/", "/privacy", "/business", "/security", "/docs"]) {
      for (const webAnalyticsToken of [null, "0123456789abcdef0123456789abcdef"]) {
        const res = pageResponse(new Request(`https://x.test${p}`), pages, { webAnalyticsToken });
        if (res) expect(res.headers.get("set-cookie"), p).toBeNull();
      }
    }
    // The cookies anywhere: the relay's passkey sign-in, and the hands-on demo's mark on the browser that invited a second
    // approver (cloud/src/try/agentsDemo.ts); the page names both.
    expect(read("worker/src/core.ts")).toContain(`SESSION_COOKIE = "${RELAY_COOKIE}"`);
    expect(said).toContain(RELAY_COOKIE);
    expect(read("cloud/src/try/agentsDemo.ts")).toContain(`CFO_MARK_COOKIE = "${TRY_MARK_COOKIE}"`);
    expect(said).toContain(TRY_MARK_COOKIE);
    for (const f of ["src", "cloud/src", "worker/src"]) expect(grepFiles(f, /document\.cookie|googletagmanager|google-analytics|plausible\.io/)).toEqual([]);
    // Cloudflare Web Analytics' hosts in one module only, the one that adds the beacon when the owner sets its token.
    expect(["src", "cloud/src", "worker/src"].flatMap((f) => grepFiles(f, /cloudflareinsights/))).toEqual(["worker/src/webAnalytics.ts"]);
  }, 120_000);

  it("lists every key the pages' code keeps in the browser's storage", () => {
    const listed = BROWSER_STORAGE.flatMap((s) => s.keys);
    const covered = (k: string) => listed.some((l) => (l.endsWith("*") ? k.startsWith(l.slice(0, -1)) : k === l));
    const found = new Set<string>();
    for (const f of [...grepFiles("src", /localStorage|sessionStorage/), ...grepFiles("cloud/src", /localStorage|sessionStorage/)]) {
      for (const m of read(f).matchAll(/["'`]((?:purser|kit11)[.-][A-Za-z0-9.*_-]*)["'`]/g)) found.add(m[1]!);
    }
    // Strings in these files that name something else than a storage key (a CSS class, an event, a page's id).
    const notKeys = [...found].filter((k) => !covered(k));
    expect(found.size).toBeGreaterThan(15);
    expect(notKeys.filter((k) => /^(purser\.(cloud|ask|try|tour|stage|negotiate|filed|read|present|calls|card-design|awl)|kit11\.(view|runner|seq)|purser-try-)/.test(k)), "storage keys /privacy does not list").toEqual([]);
    expect(said).toContain("approval page's keys");
  });
});
