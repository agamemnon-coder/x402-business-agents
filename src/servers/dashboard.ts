// The live dashboard: one static page that polls GET api/snapshot. It reads the ledger and nothing else,
// so it holds no key and cannot approve or move money. "Review: approve or reject" hands over to the approval page.
// The page uses relative URLs only, so the same file can later be served by another host unchanged.

import { absoluteLinks } from "../ui/absoluteLinks.js";
import { TESTNET_NOTE, TESTNET_READ } from "../ui/testnetNote.js";
import { GLOBE_STILLS, LAND_FILE } from "../ui/engravedGlobe.js";
import { MOTION_BODY, MOTION_FILE, MOTION_SRI } from "../ui/sealMotion.js";
import { PLATE_BODY, PLATE_FILE, PLATE_SERVED, PLATE_SRI } from "../ui/plate.js";
import { RAIL_STILLS, RAILS_BODY, RAILS_FILE, RAILS_SRI } from "../ui/railScenes.js";
import { connectionsPage } from "../redesign/connectionsPage.js";
import { faqPage } from "../redesign/faqPage.js";
import { SECURITY_VISUALS } from "../redesign/securityVisuals.js";
import { OG_FILE, withMeta } from "../ui/meta.js";
import { T0_READBACK_FILE, T0_READBACK_PATH } from "../accounting/t0Readback.js";
import { airwallexPage, booksPage, claudePage, metalPage, notFoundPage, visaPage } from "../redesign/partners.js";
import { awxCallsPage } from "../redesign/awxTrailPage.js";
import { partnersAirwallexPage } from "../redesign/partnersAirwallex.js";
import { inspectorRecord } from "../redesign/metalMandates.js";
import { METAL_INSPECTOR_PATH, localInspector } from "../../worker/src/metalInspector.js";
import { ALTA_TX_PATH, localAltaTx } from "../../worker/src/altaTx.js";
import { altaTxTargets, chainChecks } from "../redesign/chainCheck.js";
import { AGENT_CARDS_PATH } from "../../worker/src/agentCardsLive.js";
import { WORLD_CHANGES } from "../try/world.js";
import { localTryAnswer } from "../try/local.js";
import { buildFilm } from "../film/film.js";
import { filmTimeline } from "../film/script.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import express from "express";
import type { Response } from "express";
import type { DB } from "../db/open.js";
import { buildSnapshot } from "../dashboard/snapshot.js";
import { treasuryView } from "../treasury/view.js";
import { systemHealth, systemHealthPage, SYSTEM_HEALTH_CSP } from "../dashboard/health.js";
import { agentTraces } from "../dashboard/trace.js";
import { simulateMonth, type MonthReport } from "../sim/month.js";
import { runAll, runScenario, SCENARIOS, type ScenarioResult } from "../lab/scenarios.js";
import type { Story } from "../demo/story.js";
import type { Recorded } from "../demo/recorded.js";
import { ICONS } from "../ui/icons.js";
import { AGENT_DISPLAY, CFO_VIEW_LINE, CORE_SENTENCE, SECOND_APPROVER, WORLD_SETUP } from "../config/brand.js";
import { EXPOSURE_HOW, exposureOf, exposureWords } from "../policy/exposure.js";
import { exposurePolicyFromRecord, recordedRate, type RecordForExposure } from "../policy/exposureSources.js";
import { loadRecord, replayRecord, runLabel } from "../redesign/run.js";
import { homePage } from "../redesign/home.js";
import { tryRedirect } from "../lib/tryRedirect.js";
import { a2aTryHtml } from "../redesign/agentToAgent.js";
import { bandLogoFiles } from "../redesign/integrations.js";
import { trySignPage } from "../try/sign.js";
import { tryVerifyPage } from "../try/verify.js";
import { verifyBundlePage } from "../proof/verifyPage.js";
import { ROB_PATH, robPage } from "../redesign/rob.js";
import { adminKeyPage } from "../ops/adminKeyPage.js";
import { inboxPage } from "../ops/inboxPage.js";
import { PROOF_SAMPLES } from "../proof/bundle.js";
import { watchPage } from "../redesign/watch.js";
import { WATCH_VIDEO, filmWatchCsp, filmWatchPage } from "../redesign/filmWatch.js";
import { filmId } from "../config/film.js";
import { filmStills } from "../film/stills.js";
import { proofPage } from "../redesign/proof.js";
import { ICON_ICO, ICON_PNG_180, ICON_PNG_512 } from "../ui/brand/icons.gen.js";
import { loadTrace, TRACE_LINK, tracePage } from "../redesign/trace.js";
import { runsPage } from "../redesign/runs.js";
import { securityPage } from "../redesign/security.js";
import { docsPage } from "../redesign/docs.js";
import { privacyPage } from "../redesign/privacy.js";
import { businessPage, onePagerPage } from "../redesign/business.js";
import { statusPage } from "../redesign/status.js";
import { agentPages } from "../redesign/agents.js";
import { monthEndPack, PACK_LINK, PACK_NAME } from "../accounting/monthPack.js";
import { restyle } from "../redesign/ui.js";
import { withNav } from "../ui/nav.js";
import { buildLiveTimeline } from "../live/timeline.js";
import { health, prometheus } from "../ops/health.js";
import type { DisputeCase } from "../seller/desk.js";
import { disputeReportHtml } from "../seller/report.js";
import { TT_CSP, TT_NONE_CSP, ttDefaultJs } from "../ui/trustedTypes.js";
import { localBaseline, localEnd } from "./localHeaders.js";
import { pilotScopePage } from "../redesign/pilotScope.js";
import { PRESS_PICTURES, pressPage } from "../redesign/press.js";
import { bankCheckPage } from "../redesign/bankCheck.js";
import { fraudTestPage } from "../redesign/fraudTest.js";
import { aboutPage } from "../redesign/about.js";
import { trustPage } from "../redesign/trust.js";
import { legalPages, legalTermsStamp } from "../redesign/legal.js";
import { LEGAL_ROUTES, fillLegal, legalEntityProblem, legalRouteFor, parseLegalEntity } from "../lib/legalEntity.js";
import { answerPathOf } from "../lib/answerPaths.js";
import { answerPages } from "../redesign/answers.js";
import { nlPage } from "../redesign/nl.js";
import { withSeo } from "../redesign/seoHead.js";
import { forAgentsPage } from "../redesign/forAgents.js";

/** What each agent is called on the pages (docs/decisions.md D2), as a data block: no markup, not part of any hash. */
const AGENTS_JSON = JSON.stringify(Object.fromEntries(Object.entries(AGENT_DISPLAY).map(([id, a]) => [id, a.name])));

/** The red team's latest summary (npm run redteam writes docs/redteam/report.json); "null" before the first run. */
const REDTEAM_FILE = new URL("../../docs/redteam/report.json", import.meta.url);
const REDTEAM_JSON = (() => {
  try {
    const r = JSON.parse(readFileSync(REDTEAM_FILE, "utf8")) as { ran_at: string; attempts: number; blocked: number; inconclusive?: number; caught_after?: number; model: string | null; results: { id: string }[] };
    const documents = r.results.filter((x) => x.id === "document").length;
    return JSON.stringify({ ran_at: r.ran_at, attempts: r.attempts, blocked: r.blocked, inconclusive: r.inconclusive ?? 0, caught_after: r.caught_after ?? 0, model: r.model, documents }).replace(/</g, "\\u003c");
  } catch {
    return "null";
  }
})();

// Trusted Types (X-PLAN-042): the policy is the script's first statement; the page registers its service worker.
const PAGE_TEMPLATE = withNav(readFileSync(new URL("../dashboard/page.html", import.meta.url), "utf8").replace("<script>\n", () => `<script>\n${ttDefaultJs(["/sw.js"])}`), "overview");
const RECORDED_FILE = new URL("../../docs/demo/snapshot.json", import.meta.url);
// The agent run (the main run, 3 Nov; src/redesign/run.ts), recorded with npm run autonomy-record, for /?autonomy, with
// its label, the world set-up and who the second approver was. Replayed with its figures counted as Home, Watch and
// Proof count them, and its lines worded as they word them (replayRecord; final review, 4 Nov).
const AUTONOMY_JSON = (() => {
  try {
    const { record, standIn } = loadRecord();
    return JSON.stringify({ ...replayRecord(record), label: runLabel(record), about: standIn ? "" : `${WORLD_SETUP} ${SECOND_APPROVER}` });
  } catch { return "null"; }
})();
/** Inter (OFL, src/ui/inter-LICENSE.txt), served as /assets/inter.woff2 by every host of the pages. */
export const FONT = readFileSync(new URL("../ui/inter.woff2", import.meta.url));
/**
 * Files to download, served as /assets/<name> beside the images: the main run's month-end pack (Max's last round, 1.3),
 * built here from the record and its companion (src/accounting/monthPack.ts), the same bytes on every build.
 */
export const DOWNLOADS: Record<string, { type: string; body: Buffer }> = (() => {
  const pack = monthEndPack(loadRecord().record, loadTrace());
  return { [pack.name]: { type: "application/zip", body: pack.zip } };
})();
/** The sponsors' official logos (src/ui/logos/README.md), served as /assets/<name> for the landing's "Built on". */
export const LOGOS: Record<string, { type: string; body: Buffer }> = {
  // The public pages' typeface (21 Dec 2026): Mona Sans, weight and width axes, latin (OFL, src/ui/mona-sans-LICENSE.txt).
  "mona-sans.woff2": { type: "font/woff2", body: readFileSync(new URL("../ui/mona-sans.woff2", import.meta.url)) },
  // Home's globe (21 Dec 2026, src/ui/engravedGlobe.ts): the world's land (Natural Earth, public domain) as run lengths,
  // and one still picture per theme for a browser that cannot draw it (npx tsx scripts/engraved-globe-still.ts).
  [LAND_FILE]: { type: "text/plain; charset=utf-8", body: Buffer.from((JSON.parse(readFileSync(new URL("../../scripts/security-visuals/land-mask.json", import.meta.url), "utf8")) as { rle: string }).rle) },
  ...Object.fromEntries(Object.values(GLOBE_STILLS).map((f) => [f, { type: "image/webp", body: readFileSync(new URL(`../ui/${f}`, import.meta.url)) }])),
  // Home's motion (21 Dec 2026, src/ui/sealMotion.ts): the page loads it by its hash.
  [MOTION_FILE]: { type: "text/javascript; charset=utf-8", body: MOTION_BODY },
  // The seal of Home's live demo, in relief, and the pen (22 Dec 2026, src/ui/plate.ts), with its stills (npx tsx scripts/plate-stills.ts).
  [PLATE_FILE]: { type: "text/javascript; charset=utf-8", body: PLATE_BODY },
  ...Object.fromEntries(PLATE_SERVED.map(({ file }) => [file, { type: "image/webp", body: readFileSync(new URL(`../ui/${file}`, import.meta.url)) }])),
  // The four scenes of "Built on" (22 Dec 2026, src/ui/railScenes.ts): the script, by its hash, and each scene's still picture
  // per theme (npx tsx scripts/rail-stills.ts).
  [RAILS_FILE]: { type: "text/javascript; charset=utf-8", body: RAILS_BODY },
  ...Object.fromEntries(Object.values(RAIL_STILLS).flatMap((s) => [s.light, s.dark]).map((f) => [f, { type: "image/webp", body: readFileSync(new URL(`../ui/${f}`, import.meta.url)) }])),
  // Site audit, 19 Nov: the official wordmark scaled to 306 x 42 (3x the badge), resized only; the original stays in src/ui/logos/.
  "logo-airwallex.png": { type: "image/png", body: readFileSync(new URL("../ui/logos/airwallex-306x42.png", import.meta.url)) },
  "logo-metal.svg": { type: "image/svg+xml", body: readFileSync(new URL("../ui/logos/metal.svg", import.meta.url)) },
  "logo-claude.png": { type: "image/png", body: readFileSync(new URL("../ui/logos/claude.png", import.meta.url)) },
  // Claude's own variant for light grounds (Anthropic press kit, docs/assets/logos/SOURCES.md): Home's white tiles.
  "logo-claude-slate.svg": { type: "image/svg+xml", body: readFileSync(new URL("../../docs/assets/logos/claude-logo-slate.svg", import.meta.url)) },
  // Added 12 Nov on the owner's stated permission (docs/evidence/logo-permissions.md); sources in src/ui/logos/README.md.
  "logo-visa.png": { type: "image/png", body: readFileSync(new URL("../ui/logos/visa.png", import.meta.url)) },
  // Alta (formerly Metal), 14 Nov: shown with the Alta team's OK in the hackathon Slack (docs/evidence/logo-permissions.md).
  "logo-alta.svg": { type: "image/svg+xml", body: readFileSync(new URL("../ui/logos/alta.svg", import.meta.url)) },
  "logo-cloudflare.png": { type: "image/png", body: readFileSync(new URL("../ui/logos/cloudflare.png", import.meta.url)) },
  // 21 Nov (Max: "logos of the companies you can integrate with, as a moving band"): the marks of Purser Cloud's
  // Connections page, the same drawings (cloud/src/brandLogos.gen.ts), as /assets/brand-<name>.svg (src/redesign/integrations.ts).
  ...bandLogoFiles(),
  // Home's "Works with" row (home-polish, 12 Nov): the partners' official logos on white tiles, rendered by npm run visuals.
  "built-with.png": { type: "image/png", body: readFileSync(new URL("../../docs/assets/logos/built-with.png", import.meta.url)) },
  // Home's hero walkthrough (src/redesign/walk.ts): the hands-on demo's own screens, captured by test/browser/try.check.ts.
  ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`try-walk-${n}.webp`, { type: "image/webp", body: readFileSync(new URL(`../../docs/assets/try-walk/walk-${n}.webp`, import.meta.url)) }])),
  // /press's four pictures, small (24 Dec 2026): copies at 960 x 600 of the files the page links (src/redesign/press.ts).
  ...Object.fromEntries(PRESS_PICTURES.map(({ thumb }) => [thumb, { type: "image/webp", body: readFileSync(new URL(`../../docs/assets/press/${thumb.slice("press-".length)}`, import.meta.url)) }])),
  // Purser's own mark and its link preview (src/ui/brand/), for every public page's favicon and Open Graph image.
  // 13 Nov (owner): every icon is the header's mark (src/ui/brand/mark.ts), the same bytes Purser Cloud serves.
  "favicon.svg": { type: "image/svg+xml", body: readFileSync(new URL("../ui/brand/favicon.svg", import.meta.url)) },
  "favicon.ico": { type: "image/x-icon", body: Buffer.from(ICON_ICO, "base64") },
  "apple-touch-icon.png": { type: "image/png", body: Buffer.from(ICON_PNG_180, "base64") },
  "icon.png": { type: "image/png", body: Buffer.from(ICON_PNG_512, "base64") },
  "og.png": { type: "image/png", body: readFileSync(new URL("../ui/brand/og.png", import.meta.url)) },
  // The same file under its versioned name, the one the preview tags name (src/ui/meta.ts OG_FILE): a new address, so chat apps fetch it again.
  [OG_FILE]: { type: "image/png", body: readFileSync(new URL("../ui/brand/og.png", import.meta.url)) },
  // /security's visuals (4 Dec, src/redesign/securityVisuals.ts): the trust globe, the seven-layer architecture, the six
  // layer cards and their PDF, the site's own copies (scripts/security-visuals/web.ts), at /assets/security-<name>.
  ...Object.fromEntries(Object.entries(SECURITY_VISUALS).map(([name, v]) => [name, { type: v.type, body: readFileSync(new URL(`../../${v.file}`, import.meta.url)) }])),
  // The vault's folder tree on /proof (docs/media, computed from src/vault/layout.ts by npm run vault:tree).
  "vault-tree-light.svg": { type: "image/svg+xml", body: readFileSync(new URL("../../docs/media/vault-tree-light.svg", import.meta.url)) },
  "vault-tree-dark.svg": { type: "image/svg+xml", body: readFileSync(new URL("../../docs/media/vault-tree-dark.svg", import.meta.url)) },
  // /books' "Download PDF": the test company's balance sheet and P&L, the vault's own year report (npm run books:statement).
  "books-balance-sheet-2026-11-12.pdf": { type: "application/pdf", body: readFileSync(new URL("../../docs/assets/books/books-balance-sheet-2026-11-12.pdf", import.meta.url)) },
  // /books' month (npm run books:month): the test company's statement from docs/runs/2026-11-13-books-month.json.
  "books-month-2026-11-13.pdf": { type: "application/pdf", body: readFileSync(new URL("../../docs/assets/books/books-month-2026-11-13.pdf", import.meta.url)) },
};
/** /watch's stills (src/film/stills/: the poster and the chapter thumbnails, real frames of the film's shots), as /assets/film-<name>. */
export const FILM_STILLS = filmStills();
const MONTH_TEMPLATE = withNav(readFileSync(new URL("../dashboard/month.html", import.meta.url), "utf8"), "month");
const DEMO_TEMPLATE = withNav(readFileSync(new URL("../demo/demo.html", import.meta.url), "utf8"), "demo");
const LAB_TEMPLATE = withNav(readFileSync(new URL("../dashboard/lab.html", import.meta.url), "utf8"), "lab");
const LAB_FILE = new URL("../../docs/lab/results.json", import.meta.url);
const STORY_FILE = new URL("../../docs/demo/story.json", import.meta.url);

/** The hash of a page's one inline script or style (a data block, <script type=…>, is not a script and not hashed). */
const inlineHash = (page: string, tag: "script" | "style") => {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(page);
  if (!m) throw new Error(`the page has no inline ${tag}`);
  return `'sha256-${createHash("sha256").update(m[1]!, "utf8").digest("base64")}'`;
};
/** Trusted Types for a page with a script: the one default policy where that script makes it, else no policy at all, so
 *  the name is never left free for another script to take. */
const ttFor = (page: string) => (page.includes("trustedTypes.createPolicy('default'") ? TT_CSP : TT_NONE_CSP);
/** `app`: the page may be installed (src/pwa/): its manifest and its service worker, from this origin only. */
const cspFor = (page: string, app = false) => [
  "default-src 'none'", `script-src ${inlineHash(page, "script")}`, `style-src ${inlineHash(page, "style")}`, "connect-src 'self'",
  "font-src 'self'", "img-src 'self'", ...(app ? ["manifest-src 'self'", "worker-src 'self'"] : []), "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ttFor(page),
].join("; ");

/** "30 October": a recording's day, in words (UTC), the same on every device. */
const dayLong = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(iso));
/**
 * /?recorded's label line: which run it is (final review, 4 Nov: it read "Recorded run · Oct 30, 2026", which a juror
 * could take for the main run of 3 November).
 */
export const recordedLabel = (recorded: Pick<Recorded, "recorded_at">) => `Recorded run · the ${dayLong(recorded.recorded_at)} run, an earlier recording · test money · nothing here is live`;
/**
 * The dashboard page: the icon set goes into its script (so before the CSP hash), and the recorded run a guest sees
 * (docs/demo/snapshot.json unless one is given) into its data block with its label line, "<" escaped.
 */
export function dashboardPage(recorded: Recorded = JSON.parse(readFileSync(RECORDED_FILE, "utf8")) as Recorded): string {
  return PAGE_TEMPLATE
    .replace("__ICONS_JSON__", () => JSON.stringify(ICONS))
    .replace("__RECORDED_JSON__", () => JSON.stringify({ ...recorded, label: recordedLabel(recorded) }).replace(/</g, "\\u003c"))
    .replace("__AUTONOMY_JSON__", () => AUTONOMY_JSON.replace(/</g, "\\u003c"))
    .replace("__AGENTS_JSON__", AGENTS_JSON)
    .replace("__REDTEAM_JSON__", () => REDTEAM_JSON)
    // The Overview's line: the core sentence, word for word (who holds which limit; never "every limit").
    .replace("__CORE_SENTENCE__", () => CORE_SENTENCE.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"))
    // A recording's Alta links are to a testnet that began again (src/ui/testnetNote.ts); shown on the recordings only.
    .replace("__TESTNET_READ__", () => TESTNET_READ).replace("__TESTNET_NOTE__", () => TESTNET_NOTE)
    // The CFO's view (/?autonomy) opens with this line (Max's last round, item 4); the page shows it on that view only.
    .replace("__CFO_VIEW_LINE__", () => CFO_VIEW_LINE.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"))
    // Under it, on that view only: "Trace any payment" (Max's last round, 1.2), to /trace.
    .replace("__TRACE_LINK__", () => TRACE_LINK)
    // And the month-end pack (1.3): one download, built from the record (DOWNLOADS).
    .replace("__PACK_NAME__", () => PACK_NAME).replace("__PACK_LINK__", () => PACK_LINK)
    // 1.1: under that line, the worst case the main run's policy allows (src/policy/exposure.ts), one block.
    .replace("__CFO_EXPOSURE__", () => CFO_EXPOSURE);
}
/** The CFO's view's worst case: from the policy the main run ended with and the one rate it recorded (none: no block). */
const CFO_EXPOSURE = (() => {
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  try {
    const { record } = loadRecord();
    const r = record as unknown as RecordForExposure;
    const p = exposurePolicyFromRecord(r);
    const w = exposureWords(exposureOf(p), p, recordedRate(r));
    return `<p class="hl">${esc(w.headline)}</p><p>${esc(w.tasks)}</p><p>${esc(w.above)}</p><details class="how"><summary>${esc(EXPOSURE_HOW)}</summary><ul>${w.how.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></details>`;
  } catch { return ""; }
})();
/**
 * Words the public pages no longer use (Max, v4): older records and Lab results still carry them in their text, so the
 * pages that show those records say them in today's words. Display only; the records stay as they were written.
 */
const PUBLIC_WORDS: [RegExp, string][] = [
  [/warehouse software/g, "warehouse data"], [/\bare stand-ins\b/g, "are simulated"], [/\bis a stand-in\b/g, "is simulated"],
  [/\ba stand-in passkey\b/g, "a test passkey"], [/\bstand-ins\b/g, "simulations"], [/\bstand-in\b/g, "simulated"],
];
export const publicWords = (text: string) => PUBLIC_WORDS.reduce((t, [re, to]) => t.replace(re, to), text);
// Every page carries the same link-preview tags and favicon (jury QA, 6 Nov, Q5; src/ui/meta.ts): tags only, so no CSP
// hash below changes. The local server, npm run judge and the relay serve the same pages.
export const PAGE = withMeta(publicWords(dashboardPage()), { description: "The CFO's dashboard: each agent's card and mandate, what it paid and what was stopped, the books and the audit log." });
// Only the page's own script and style may run; data arrives over fetch from this origin only.
export const CSP = cspFor(PAGE, true);
/** The month replay carries its data inside the page, so it needs no request at all once loaded. */
export const MONTH_CSP = cspFor(MONTH_TEMPLATE);

/** The Scenario Lab (E) carries its results inside the page, like the month replay. */
export const LAB_CSP = cspFor(LAB_TEMPLATE);
export interface LabData { mode: "live" | "recorded"; at: string; results: ScenarioResult[] }
/** The Lab page: results run now (on the runner) or the ones recorded by npm run lab (docs/lab/results.json). */
export function labPage(data: LabData = { mode: "recorded", ...(JSON.parse(readFileSync(LAB_FILE, "utf8")) as Omit<LabData, "mode">) }): string {
  return withMeta(LAB_TEMPLATE.replace("__LAB_JSON__", () => publicWords(JSON.stringify(data)).replace(/</g, "\\u003c")), { description: "The Scenario Lab: stories run against Purser's rules on stand-ins, each with its expected outcome." });
}

/** "Purser live": the animated day, its timeline inside the page (src/live/timeline.ts), built from the recordings. */
const LIVE_TEMPLATE = withNav(readFileSync(new URL("../live/live.html", import.meta.url), "utf8"), "live");
export const LIVE_CSP = cspFor(LIVE_TEMPLATE);
export function livePage(story: Story = JSON.parse(readFileSync(STORY_FILE, "utf8")) as Story, recorded: Recorded = JSON.parse(readFileSync(RECORDED_FILE, "utf8")) as Recorded): string {
  return withMeta(LIVE_TEMPLATE.replace("__LIVE_JSON__", () => JSON.stringify(buildLiveTimeline(story, recorded)).replace(/</g, "\\u003c")));
}

const FILM_TEMPLATE = readFileSync(new URL("../film/film.html", import.meta.url), "utf8");
export const FILM_CSP = cspFor(FILM_TEMPLATE);
/** The film (src/film/): its facts from the recordings and the latest red team and Lab reports, its scenes timed. */
export function filmPage(story: Story = JSON.parse(readFileSync(STORY_FILE, "utf8")) as Story, recorded: Recorded = JSON.parse(readFileSync(RECORDED_FILE, "utf8")) as Recorded): string {
  const redteam = JSON.parse(readFileSync(REDTEAM_FILE, "utf8")) as { attempts: number; blocked: number };
  const lab = JSON.parse(readFileSync(LAB_FILE, "utf8")) as { results: { passed: boolean }[] };
  const data = buildFilm(story, recorded, { redteam, lab: { total: lab.results.length, passed: lab.results.filter((r) => r.passed).length } });
  return withMeta(FILM_TEMPLATE.replace("__FILM_JSON__", () => JSON.stringify({ data, scenes: filmTimeline() }).replace(/</g, "\\u003c")), { description: "The earlier animation of 30 October. The film is on YouTube: https://youtu.be/PNLuqhRzVfE" });
}

/**
 * What each copy of Try says about who reads a request (final review, 4 Nov): the hosted page asks Claude; the offline
 * copy (npm run judge, the local server) asks no model and says so in its own words. Each copy carries only its own
 * words, so the hosted page never says "offline copy" (it did, in spans only a stylesheet hid).
 */
const TRY_WORDS: Record<string, Record<"hosted" | "offline", string>> = {
  __TRY_MODELS__: { hosted: "The models are real: Claude Haiku sorts your request and Claude Sonnet reads it, and you see what each call cost.", offline: "In this offline copy no model is asked: code alone reads your request. The hosted page asks Claude Haiku to sort it and Claude Sonnet to read it, and shows what each call cost." },
  __TRY_FAIR_WHERE__: { hosted: "", offline: " on the hosted page" },
  __TRY_LEAD__: { hosted: "A separate demo world: Claude reads your task, and code applies the CFO's limits. No money moves.", offline: "A separate demo world: in this offline copy code reads your task (the hosted page asks Claude), and code applies the CFO's limits. No money moves." },
  __TRY_IDLE__: { hosted: "Pick an example or type your own: Claude Haiku sorts it and Claude Sonnet reads it. Northwind's limits apply either way.", offline: "Pick an example or type your own: in this offline copy, code alone reads it. Northwind's limits apply either way." },
  // Offline, neutral: the recorded example (a real Claude call, labelled) fills this node's line when the page opens.
  __TRY_NODE__: { hosted: "Purser: Claude reads, the rails enforce", offline: "Purser reads, the rails enforce" },
  __TRY_NODE_SUB__: { hosted: "Haiku sorts · Sonnet reads · the CFO policy decides", offline: "No model in this offline copy · the CFO policy decides" },
  __TRY_WORLD_LEAD__: { hosted: "Change the market; the Sourcing agent decides with Claude Haiku, inside its limits.", offline: "Change the market; the Sourcing agent decides inside its limits (with Claude Haiku on the hosted page)." },
  __TRY_WORLD_IDLE__: { hosted: "Pick a change: the Sourcing agent decides with Claude Haiku.", offline: "Pick a change: in this offline copy no model is asked, so the Sourcing agent's fallback in code answers, labelled as such." },
};
/** Try Purser (src/try/): the page; its requests go to POST /api/try. */
// It carries the recorded run's rails and AI tricks, so each answer can show the same flow as it ran live, and names
// that run by its day.
function tryPage(mode: "hosted" | "offline"): string {
  const rec = JSON.parse(readFileSync(RECORDED_FILE, "utf8")) as { recorded_at: string; snapshot?: { rails?: unknown }; proof?: { ai_tricks?: number } };
  // The example shown before a visitor runs a try: one real Claude call, recorded once and labelled (src/try/example.json).
  const example = JSON.parse(readFileSync(new URL("../try/example.json", import.meta.url), "utf8")) as unknown;
  const data = { rails: rec.snapshot?.rails ?? null, ai_tricks: rec.proof?.ai_tricks ?? null, worlds: WORLD_CHANGES.map(({ id, label, detail }) => ({ id, label, detail })), example,
    // The offline copy's own words for what its script writes; none on the hosted page.
    offline: mode === "offline" ? { thinking: "Code checks the words and reads the request…", example: ". Press Run it to try it here: in this offline copy code alone reads it." } : false };
  const text = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  let html = restyle(withNav(readFileSync(new URL("../try/try.html", import.meta.url), "utf8"), "try"));
  for (const [key, words] of Object.entries(TRY_WORDS)) html = html.replace(key, () => text(words[mode]));
  // 12 Dec 2026 (the owner): agent to agent, under "Or change the world" (src/redesign/agentToAgent.ts): markup built here, never from data.
  html = html.replace("__TRY_A2A__", () => a2aTryHtml());
  return withMeta(html.replace("__TRY_PROOF_RUN__", () => text(`the run recorded on ${dayLong(rec.recorded_at)}`)).replace("__TRY_JSON__", () => JSON.stringify(data).replace(/</g, "\\u003c")), { description: "Give an agent a task of yours: Claude reads it, code applies the CFO's limits, no money moves." });
}
/** The hosted page (the relay): Claude reads each request. */
export const TRY_PAGE = tryPage("hosted");
/** The offline copy (npm run judge, the local dashboard server): no model is asked, and the page says so. */
export const TRY_PAGE_OFFLINE = tryPage("offline");
// Both copies carry the same script and style, so one CSP answers for both.
export const TRY_CSP = cspFor(TRY_PAGE);

/** The recorded Dispute desk case of 30 October (docs/demo/metal.json), for its evidence report in the Archive. */
const METAL_FILE = new URL("../../docs/demo/metal.json", import.meta.url);
const metalData = () => JSON.parse(readFileSync(METAL_FILE, "utf8")) as { dispute: DisputeCase | null };
// The partner pages (src/redesign/partners.ts): short, picture first, the details folded; no script (but /airwallex's one,
// below), so a style-only policy.
const styleOnlyCsp = (page: string) => ["default-src 'none'", `style-src ${inlineHash(page, "style")}`, "font-src 'self'", "img-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", TT_NONE_CSP].join("; ");
export const METAL_PAGE = withSeo(metalPage(), "/alta");
/** /metal's inspector on a local server (this dashboard, the judge's): the record's read of 12 November, no chain call. */
const METAL_DESK = localInspector(inspectorRecord().recorded);
export async function sendInspector(res: Response): Promise<void> {
  const r = await METAL_DESK.fetch(new globalThis.Request(`http://localhost${METAL_INSPECTOR_PATH}`));
  res.status(r.status);
  r.headers.forEach((v, k) => { res.setHeader(k, v); });
  res.send(await r.text());
}
/**
 * /proof's "Check it on chain" (src/redesign/chainCheck.ts): the Alta testnet transactions the committed records name,
 * the only ones the site's Worker reads (worker/src/altaTx.ts). A local server reads none: it says so.
 */
export const ALTA_TX_TARGETS = (() => { const { record, file } = loadRecord(); return altaTxTargets(chainChecks(record, file)); })();
const ALTA_TX_DESK = localAltaTx(ALTA_TX_TARGETS);
export async function sendAltaTx(path: string, res: Response): Promise<void> {
  const r = await ALTA_TX_DESK.fetch(new globalThis.Request(`http://localhost${path}`));
  res.status(r.status);
  r.headers.forEach((v, k) => { res.setHeader(k, v); });
  res.send(await r.text());
}
export const ALTA_TX_ROUTE = `${ALTA_TX_PATH}/:hash`;
// /metal has one script (jury panel, 12 Nov): it asks this origin's read-only inspector (GET /api/metal/mandates) for
// the mandates' spend; so its hash and connect-src 'self', nothing else.
/** A page with a scene of its own (src/ui/railScenes.ts) also runs the two drawing files, each by its hash. */
const withRails = (csp: string) => { if (!/script-src/.test(csp)) throw new Error("a page with a scene has a script policy"); return csp.replace(/script-src [^;]+/, (s) => `${s} '${MOTION_SRI}' '${RAILS_SRI}'`); };
export const METAL_CSP = withRails(cspFor(METAL_PAGE));
export const VISA_PAGE = withSeo(visaPage(), "/visa");
export const AIRWALLEX_PAGE = withSeo(airwallexPage(), "/airwallex");
export const CLAUDE_PAGE = withSeo(claudePage(), "/claude");
// /airwallex has one inline script (OPEN_TARGET_JS: a link into its cards' fold opens it), hashed like its style. Since
// 15 Nov it also reads the agents' cards live from this origin (GET /api/awx/agent-cards, src/redesign/cardCent.ts), so
// its policy allows requests to the site itself only (connect-src 'self'), as /metal's and /status's do.
const styleAndScriptCsp = (page: string) => ["default-src 'none'", `script-src ${inlineHash(page, "script")}`, `style-src ${inlineHash(page, "style")}`, "font-src 'self'", "img-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", ttFor(page)].join("; ");
export const VISA_CSP = withRails(styleAndScriptCsp(VISA_PAGE));
export const AIRWALLEX_CSP = withRails(cspFor(AIRWALLEX_PAGE));
// Since 13 Dec 2026 one script, the silk light behind the page (src/ui/siteFlow.ts): its hash and the style's.
export const CLAUDE_CSP = CLAUDE_PAGE.includes("<script>") ? styleAndScriptCsp(CLAUDE_PAGE) : styleOnlyCsp(CLAUDE_PAGE);
/** /airwallex/calls (15 Nov): every Airwallex sandbox API call in the run records (src/redesign/awxTrailPage.ts); no script, a style-only policy. */
export const AWX_CALLS_PAGE = withSeo(awxCallsPage(), "/airwallex/calls");
// Since 13 Dec 2026 one script, the silk light behind the page (src/ui/siteFlow.ts): its hash and the style's.
export const AWX_CALLS_CSP = AWX_CALLS_PAGE.includes("<script>") ? styleAndScriptCsp(AWX_CALLS_PAGE) : styleOnlyCsp(AWX_CALLS_PAGE);
/** /partners/airwallex (30 Nov): for Airwallex's partnerships team (src/redesign/partnersAirwallex.ts). */
export const PARTNERS_AWX_PAGE = withSeo(partnersAirwallexPage(), "/partners/airwallex");
// Since 13 Dec 2026 one script, the silk light behind the page (src/ui/siteFlow.ts): its hash and the style's.
export const PARTNERS_AWX_CSP = PARTNERS_AWX_PAGE.includes("<script>") ? styleAndScriptCsp(PARTNERS_AWX_PAGE) : styleOnlyCsp(PARTNERS_AWX_PAGE);
/**
 * /security (12 Nov), the product page under "More" (src/ui/more.ts). Since 21 Nov (Max: "security page is still not
 * upgraded") one inline script, the wave behind its heading (src/ui/wave.ts), so its hash and the style's; nothing
 * else. /pricing went on 13 Nov (owner).
 */
export const SECURITY_PAGE = withSeo(securityPage(), "/security");
export const SECURITY_CSP = SECURITY_PAGE.includes("<script>") ? styleAndScriptCsp(SECURITY_PAGE) : styleOnlyCsp(SECURITY_PAGE);
/** /docs, "Docs and API" (12 Nov), under "More" too (src/redesign/docs.ts): no script, so a style-only policy. */
export const DOCS_PAGE = withSeo(docsPage(), "/docs");
// /docs carries one small script since 14 Nov: the copy buttons (src/redesign/runs.ts COPY_JS).
export const DOCS_CSP = DOCS_PAGE.includes("<script>") ? styleAndScriptCsp(DOCS_PAGE) : styleOnlyCsp(DOCS_PAGE);
/** /privacy (20 Nov), under "More" too (src/redesign/privacy.ts): no script, so a style-only policy. */
export const PRIVACY_PAGE = withSeo(privacyPage(), "/privacy");
// Since 13 Dec 2026 one script, the silk light behind the page (src/ui/siteFlow.ts), so its hash and the style's.
export const PRIVACY_CSP = PRIVACY_PAGE.includes("<script>") ? styleAndScriptCsp(PRIVACY_PAGE) : styleOnlyCsp(PRIVACY_PAGE);
/** /business, "For companies" (21 Nov), under "More" (src/redesign/business.ts): one script, the calculator, so its hash and the style's. */
export const BUSINESS_PAGE = withSeo(businessPage(), "/business");
// 30 Nov (the owner: a pilot request that arrives): the form posts to this site's own Worker (POST /api/pilot-request,
// worker/src/pilotDesk.ts): from its script (connect-src 'self') or, without script, as a plain form (form-action
// 'self'). Only this page's policy opens either; every other page keeps 'none'.
export const businessCsp = (page: string) => styleAndScriptCsp(page).replace("font-src 'self'", "connect-src 'self'; font-src 'self'").replace("form-action 'none'", "form-action 'self'");
export const BUSINESS_CSP = businessCsp(BUSINESS_PAGE);
/** /one-pager, the printable sales sheet linked from /business: one script, the print button. */
export const ONE_PAGER_PAGE = withSeo(onePagerPage(), "/one-pager");
export const ONE_PAGER_CSP = styleAndScriptCsp(ONE_PAGER_PAGE);
/** /pilot-scope (P25-034): the pilot's Annex A drafted in the browser; it can send nothing (connect-src 'none'). */
export const PILOT_SCOPE_PAGE = withSeo(pilotScopePage(), "/pilot-scope");
export const PILOT_SCOPE_CSP = styleAndScriptCsp(PILOT_SCOPE_PAGE).replace("img-src 'self'", "img-src 'self'; connect-src 'none'");
/** /connections (22 Dec 2026): every connection with how far it is, from Purser Cloud's own list (src/redesign/connectionsPage.ts). */
export const CONNECTIONS_PAGE = withSeo(connectionsPage(), "/connections");
export const CONNECTIONS_CSP = styleOnlyCsp(CONNECTIONS_PAGE);

/** /faq and /nl/faq (24 Dec 2026): what people ask before they use Purser, from the one file of questions (src/redesign/faqPage.ts). */
export const FAQ_PAGE = withSeo(faqPage("en"), "/faq");
export const FAQ_CSP = styleAndScriptCsp(FAQ_PAGE);
export const FAQ_NL_PAGE = withSeo(faqPage("nl"), "/nl/faq");
export const FAQ_NL_CSP = styleAndScriptCsp(FAQ_NL_PAGE);
/** /nl/pers (24 Dec 2026): /press in Dutch, without the founder's name. */
export const NL_PRESS_PAGE = withSeo(pressPage("nl"), "/nl/pers");
export const NL_PRESS_CSP = styleAndScriptCsp(NL_PRESS_PAGE);
/** /press (15 Dec 2026): the award, its facts and quotes from the committed record, and the press contact (src/redesign/press.ts). */
export const PRESS_PAGE = withSeo(pressPage(), "/press");
export const PRESS_CSP = PRESS_PAGE.includes("<script>") ? styleAndScriptCsp(PRESS_PAGE) : styleOnlyCsp(PRESS_PAGE);
/** /bank-check (24 Dec 2026): the bank's own check, by hand, in the browser; it can send nothing (connect-src 'none'). */
export const BANK_CHECK_PAGE = withSeo(bankCheckPage(), "/bank-check");
export const BANK_CHECK_CSP = cspFor(BANK_CHECK_PAGE).replace("connect-src 'self'", "connect-src 'none'");
/** /fraud-test (24 Dec 2026): the sixteen blind rounds with their mistakes, from docs/evals/series.json. */
export const FRAUD_TEST_PAGE = withSeo(fraudTestPage(), "/fraud-test");
export const FRAUD_TEST_CSP = styleAndScriptCsp(FRAUD_TEST_PAGE);
/** /about and /nl/over-ons (24 Dec 2026): who makes Purser and why (src/redesign/about.ts); no script. */
export const ABOUT_PAGE = withSeo(aboutPage("en"), "/about");
export const ABOUT_CSP = styleOnlyCsp(ABOUT_PAGE);
export const ABOUT_NL_PAGE = withSeo(aboutPage("nl"), "/nl/over-ons");
export const ABOUT_NL_CSP = styleOnlyCsp(ABOUT_NL_PAGE);
/** /trust (16 Dec 2026): the questions a buyer's privacy and security team asks, each routed to where it is held (src/redesign/trust.ts). */
export const TRUST_PAGE = withSeo(trustPage(), "/trust");
export const TRUST_CSP = TRUST_PAGE.includes("<script>") ? styleAndScriptCsp(TRUST_PAGE) : styleOnlyCsp(TRUST_PAGE);
/**
 * The legal pages (21 Dec 2026, src/redesign/legal.ts), each with its own CSP. /terms and /dpa are served only with a
 * legal entity (PURSER_LEGAL_ENTITY, src/lib/legalEntity.ts): the site's Worker decides per request; here, at start.
 */
const legalEntry = (html: string) => ({ page: html, csp: html.includes("<script>") ? styleAndScriptCsp(html) : styleOnlyCsp(html) });
/** Every legal page by its key (src/lib/legalEntity.ts LEGAL_ROUTES): the records' pages, the policies and the contract set in EN and NL. */
export const LEGAL_PAGES: Record<string, { page: string; csp: string }> = Object.fromEntries(Object.entries(legalPages()).map(([k, v]) => [k, legalEntry(withSeo(v, LEGAL_ROUTES.find((r) => r.key === k)!.path))]));
/** What the pilot form accepts while the terms are live: their version and the SHA-256 of the accepted set (src/redesign/legal.ts). */
export const LEGAL_TERMS = legalTermsStamp();
/** /nl (21 Dec 2026): Purser's core message in Dutch, Home's language alternate (src/redesign/nl.ts). */
export const NL_PAGE = withSeo(nlPage(), "/nl");
export const NL_CSP = NL_PAGE.includes("<script>") ? styleAndScriptCsp(NL_PAGE) : styleOnlyCsp(NL_PAGE);
/** /answers, /nl/antwoorden and /answers/<slug> (21 Dec 2026, src/redesign/answers.ts): each from docs/growth/answers/, each with its own CSP. */
export const ANSWER_PAGES: Record<string, { page: string; csp: string }> = Object.fromEntries(Object.entries(answerPages()).map(([k, html]) => [k, legalEntry(withSeo(html, answerPathOf(k)))]));
/** /for-agents (12 Dec 2026): the guide for AI assistants and buying agents (src/redesign/forAgents.ts). */
export const FOR_AGENTS_PAGE = withSeo(forAgentsPage(), "/for-agents");
export const FOR_AGENTS_CSP = FOR_AGENTS_PAGE.includes("<script>") ? styleAndScriptCsp(FOR_AGENTS_PAGE) : styleOnlyCsp(FOR_AGENTS_PAGE);
/**
 * /status (12 Nov), under "More" too (src/redesign/status.ts). Its one small script reads the site's own /health, so its
 * policy names that script and the style by hash and allows requests to the site itself only (connect-src 'self').
 * The offline copy (`npm run judge`, which has no /health) carries no script: a style-only policy.
 */
export const STATUS_PAGE = withSeo(statusPage(), "/status");
export const STATUS_CSP = cspFor(STATUS_PAGE);
export const STATUS_PAGE_OFFLINE = withSeo(statusPage("offline"), "/status");
export const STATUS_OFFLINE_CSP = styleOnlyCsp(STATUS_PAGE_OFFLINE);
/** The read-back /books offers and its close check fetches, byte for byte (the Worker serves the same file). */
export const T0_READBACK_TEXT = readFileSync(new URL(`../../${T0_READBACK_FILE}`, import.meta.url), "utf8");
/**
 * /books (owner, 12 Nov; with T:0 in it since 21 Nov, when /t0 became a 301 to it): the books, the one-cent demo and
 * T:0's close check, which runs in the browser on /t0-readback.json (same origin): its script, its style, connect-src 'self'.
 */
export const BOOKS_PAGE = withSeo(booksPage(), "/books");
export const BOOKS_CSP = cspFor(BOOKS_PAGE);
/** /trace: any payment of the main run, step by step (src/redesign/trace.ts); no script, so a style-only policy. */
export const TRACE_PAGE = withSeo(tracePage(), "/trace");
export const TRACE_CSP = styleOnlyCsp(TRACE_PAGE);
/** /runs: every live run, newest first (src/redesign/runs.ts); one inline script (copy an id), its own hash only, no connect. */
export const RUNS_PAGE = withSeo(runsPage(), "/runs");
export const RUNS_CSP = styleAndScriptCsp(RUNS_PAGE);
/** /agents/<id>: one page per Kit 11 agent from the main run (src/redesign/agents.ts); no script. */
export const AGENT_PAGES: Record<string, string> = Object.fromEntries(Object.entries(agentPages()).map(([id, html]) => [id, withSeo(html, `/agents/${id}`)]));
export const AGENT_CSPS: Record<string, string> = Object.fromEntries(Object.entries(AGENT_PAGES).map(([id, html]) => [id, styleOnlyCsp(html)]));
/** The clean 404, for any address that is not a page; its links and assets absolute, since it answers at any depth. */
export const NOT_FOUND_PAGE = absoluteLinks(notFoundPage());
export const NOT_FOUND_CSP = styleOnlyCsp(NOT_FOUND_PAGE);
/** The public pages of the redesign (src/redesign/): Home, Watch and Proof, from the recorded agent run. */
export const HOME_PAGE = withSeo(homePage(), "/home");
export const WATCH_PAGE = watchPage();
export const PROOF_PAGE = withSeo(proofPage(), "/proof");
/** Home's hero checks a signature in the browser and Home calls no server: its CSP allows no connection at all. */
// 21 Dec 2026: Home may call this site (connect-src 'self') and nothing else. Since 23 Dec its demo is an example that asks
// nobody (src/redesign/homeDemo.ts); the globe and the note load their own files.
// worker-src 'self': the post-quantum signature's worker (cloud/src/pqHybridUi.ts), the one script URL its policy names.
// Home's motion file is allowed by its hash (the tag's integrity), never by an address or 'self': only those bytes run.
const homeCsp = (html: string) => { const csp = withRails(cspFor(html)).replace(/script-src [^;]+/, (s) => `${s} '${PLATE_SRI}'`); return csp.includes("worker-src") ? csp : `${csp}; worker-src 'self'`; };
export const HOME_CSP = homeCsp(HOME_PAGE);
/** /try/sign (TRY_SIGN_ENABLED): the page, under the same kind of hash-based CSP; the bundle carries it only when on. */
export const TRY_SIGN_PAGE = trySignPage();
export const TRY_SIGN_CSP = cspFor(TRY_SIGN_PAGE);
/** /try/verify checks a receipt in the browser and calls no server: its CSP allows no connection at all. */
export const TRY_VERIFY_PAGE = tryVerifyPage();
export const TRY_VERIFY_CSP = cspFor(TRY_VERIFY_PAGE).replace("connect-src 'self'", "connect-src 'none'");
/** /verify checks a /try proof bundle in the browser and calls no server; its two samples (docs/proof/, from a /try run) are in the page. */
/** The samples' own text, byte for byte: in the page, and served as downloads at /verify/samples/<file> (one source). */
export const PROOF_SAMPLE_TEXT: Record<string, string> = Object.fromEntries(Object.values(PROOF_SAMPLES).map((f) => [f, readFileSync(new URL(`../../docs/proof/${f}`, import.meta.url), "utf8")]));
export const VERIFY_BUNDLE_PAGE = withSeo(verifyBundlePage({ paid: JSON.parse(PROOF_SAMPLE_TEXT[PROOF_SAMPLES.paid]!), refused: JSON.parse(PROOF_SAMPLE_TEXT[PROOF_SAMPLES.refused]!) }), "/verify");
// worker-src 'self': the ML-DSA check runs in the site's own worker (src/proof/verifyPage.ts VERIFY_PQ_JS).
export const VERIFY_BUNDLE_CSP = cspFor(VERIFY_BUNDLE_PAGE).replace("connect-src 'self'", "connect-src 'none'").replace(/(; worker-src [^;]+)?$/, "; worker-src 'self'");
/** /rob, "Try to rob Purser" (24 Dec 2026): the checks run in the page's own Worker, and the page may open no connection. */
export const ROB_PAGE = withSeo(robPage(), ROB_PATH);
export const ROB_CSP = cspFor(ROB_PAGE).replace("connect-src 'self'", "connect-src 'none'").replace(/(; worker-src [^;]+)?$/, "; worker-src 'self'");
// /tools/admin-key: a Purser Cloud platform admin key made in the owner's browser (src/ops/adminKeyPage.ts), with the
// code of npm run cloud:admin-key. No server call at all: connect-src 'none', as /verify.
export const ADMIN_KEY_PAGE = adminKeyPage();
export const ADMIN_KEY_CSP = cspFor(ADMIN_KEY_PAGE).replace("connect-src 'self'", "connect-src 'none'");
// /inbox: the owner's pilot inbox (src/ops/inboxPage.ts); it reads /api/pilot-requests on this origin only.
export const INBOX_PAGE = inboxPage();
export const INBOX_CSP = cspFor(INBOX_PAGE);
export const WATCH_CSP = cspFor(WATCH_PAGE);
/**
 * /watch: the published demo (src/redesign/filmWatch.ts WATCH_VIDEO, 30 Nov): its few lines of script and
 * youtube-nocookie.com's player only. The replay of the main run (WATCH_PAGE above) moved to /replay.
 */
export const FILM_WATCH_PAGE = withSeo(filmWatchPage(), "/watch");
export const FILM_WATCH_CSP = filmWatchCsp(FILM_WATCH_PAGE, filmId(WATCH_VIDEO.id) !== null, cspFor, styleOnlyCsp);
export const PROOF_CSP = cspFor(PROOF_PAGE);
/** Old addresses of pages folded into the four tabs: they redirect, so no link a juror has ends in a 404. */
/** 21 Nov (Max): /pricing (gone since 13 Nov) lands on /business, the 30-day pilot. */
// Max, 21 Nov: keep the 302. Since 22 Nov /business is only the pilot's sign-up (the plans are on /one-pager, from
// src/config/pricing.ts), so /pricing lands on /business itself, no anchor.
export const PRICING_HOME = "/business";
export const REDIRECTS: Record<string, string> = { "/live": "/replay", "/demo": "/replay", "/overview": "/home", "/tour": "/home", "/pricing": PRICING_HOME };
/** Addresses retired for good, answered 301 so old links keep working: /judge (it became the product tour, then went with it, 13 Nov). */
// 14 Nov: Metal is now Alta; /metal answers 301 to /alta (old links, the README, the form and the walkthrough point there).
// 21 Nov (the owner: "merge them: the books page, with T:0 in it"): /t0 answers 301 to /books, where T:0 now lives.
// Review, 21 Nov: /judge opens the judge tour on Home (src/redesign/tour.ts TOUR_START_HREF), not Home's top.
// /pilot is the trial (22 Dec 2026, cloud/src/try/pilotFivePage.ts): the Worker passes it to purser-try before this list is
// read (worker/src/tryEngine.ts). This line answers only where no engine is bound: the pilot form on /business.
// 24 Dec 2026: /contact and /faq, which people type and assistants guess, go to the part that answers them; /about is a
// page of its own (src/redesign/about.ts), and its other likely addresses lead to it.
// 28 Dec 2026: /join is the short link for everybody (LinkedIn, X): the request form, open at once. Personal pilot links stay personal.
export const MOVED: Record<string, string> = { "/judge": "/home?tour=1#tour", "/metal": "/alta", "/t0": "/books", "/pilot": "/business#pilot", "/contact": "/business#pilot", "/join": "/business#pilot", "/about-us": "/about", "/over-ons": "/nl/over-ons" };
/** The label on the public evidence report: the customer in the 30 October case is simulated. */
export const SIMULATED_CUSTOMER = "Summit Outfitters is a simulated customer run by us; we filed this claim on its behalf (30 October recorded run).";
/** The evidence report the seller sends for the recorded case: no script at all, only its own style. */
export const METAL_REPORT = (() => {
  const c = metalData().dispute;
  // On the public page the report says who the customer is: simulated, its claim filed by us (the report a customer
  // receives is built by disputeReportHtml alone).
  // Its CSP allows Purser's own icon (img-src 'self'): with none, Firefox fetched /favicon.ico by itself and logged a
  // CSP error (QA). withMeta adds the tags and the favicon link.
  return c ? withMeta(disputeReportHtml(c).replace(/(<\/h1>)/, `$1\n<p><strong>${SIMULATED_CUSTOMER}</strong></p>\n<p>${TESTNET_NOTE}</p>`)) : null;
})();
export const METAL_REPORT_CSP = METAL_REPORT ? [
  "default-src 'none'", `style-src ${inlineHash(METAL_REPORT, "style")}`, "img-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", TT_NONE_CSP,
].join("; ") : "";

/** The public demo page (K5 replay) plays a recorded run; no request, no key, nothing live. */
export const DEMO_CSP = cspFor(DEMO_TEMPLATE);

/** The demo page with the recorded story in it (docs/demo/story.json unless one is given), "<" escaped. */
export function demoPage(story: Story = JSON.parse(readFileSync(STORY_FILE, "utf8")) as Story): string {
  return withMeta(DEMO_TEMPLATE.replace("__STORY_JSON__", () => JSON.stringify(story).replace(/</g, "\\u003c")));
}

/** The month replay page with the simulated month in it (JSON, with "<" escaped so it cannot close the block). */
export function monthPage(report: MonthReport = simulateMonth()): string {
  return withMeta(MONTH_TEMPLATE.replace("__MONTH_JSON__", () => JSON.stringify(report).replace(/</g, "\\u003c")).replace("__AGENTS_JSON__", AGENTS_JSON), { description: "A month of Northwind Outdoor's agents in 90 seconds, simulated: what they paid inside their limits and what the CFO signed." });
}

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface DashboardOptions {
  /** Where "Review: approve or reject" goes: the approval page that records decisions. */
  approvalsUrl: string;
  now?: () => Date;
}

export function dashboardApp(db: DB, opts: DashboardOptions) {
  const app = express();
  app.disable("x-powered-by");
  app.use(localBaseline);
  app.disable("etag");

  // The ledger shows payments and addresses: answer loopback hosts only (DNS rebinding).
  app.use((req, res, next) => {
    const host = (req.headers.host ?? "").replace(/:\d+$/, "");
    if (!LOCAL_HOSTS.has(host)) {
      res.status(403).type("text/plain").send("forbidden host");
      return;
    }
    next();
  });

  app.get("/", (_req, res) => {
    res.setHeader("Content-Security-Policy", CSP);
    // Here the snapshot needs no viewer key (loopback only).
    res.type("html").send(PAGE.replace('<body data-mode="relay">', '<body data-mode="local">'));
  });

  app.get("/assets/inter.woff2", (_req, res) => {
    res.type("font/woff2").send(FONT);
  });
  app.get("/assets/:name", (req, res, next) => {
    const logo = LOGOS[String(req.params.name)] ?? DOWNLOADS[String(req.params.name)];
    if (!logo) return next();
    res.type(logo.type).send(logo.body);
  });

  app.get("/demo", (_req, res) => {
    res.setHeader("Content-Security-Policy", DEMO_CSP);
    res.type("html").send(demoPage());
  });

  app.get("/try", (req, res) => { res.redirect(302, tryRedirect(new URL(req.originalUrl, "http://dashboard.local").search)); });
  app.get("/tasks", (_req, res) => {
    res.setHeader("Content-Security-Policy", TRY_CSP);
    res.type("html").send(TRY_PAGE_OFFLINE);
  });
  // Locally Try Purser reads with code alone: no model is asked from this server (the relay asks Claude, with limits).
  app.post("/api/try", express.json({ limit: "2kb" }), async (req, res) => {
    const a = await localTryAnswer(req.body, "this local server asks no model; the hosted page does");
    res.status(a.status).json(a.json);
  });

  app.get("/metal", (_req, res) => { res.redirect(301, "/alta"); });
  app.get("/alta", (_req, res) => {
    res.setHeader("Content-Security-Policy", METAL_CSP);
    res.type("html").send(METAL_PAGE);
  });
  // /metal's inspector, as a local copy answers it: the record's read of 12 November, no chain call.
  app.get(METAL_INSPECTOR_PATH, (_req, res) => { void sendInspector(res); });
  app.get(ALTA_TX_ROUTE, (req, res) => { void sendAltaTx(req.path, res); });
  // /airwallex's live cards: this machine holds no sandbox key, so the answer says so (worker/src/agentCardsLive.ts).
  app.get(AGENT_CARDS_PATH, (_req, res) => { res.json({ source: "unavailable", reason: "no sandbox key on this machine", checked_at: new Date().toISOString() }); });
  app.get("/visa", (_req, res) => {
    res.setHeader("Content-Security-Policy", VISA_CSP);
    res.type("html").send(VISA_PAGE);
  });
  app.get("/airwallex", (_req, res) => {
    res.setHeader("Content-Security-Policy", AIRWALLEX_CSP);
    res.type("html").send(AIRWALLEX_PAGE);
  });
  app.get("/airwallex/calls", (_req, res) => {
    res.setHeader("Content-Security-Policy", AWX_CALLS_CSP);
    res.type("html").send(AWX_CALLS_PAGE);
  });
  app.get("/partners/airwallex", (_req, res) => {
    res.setHeader("Content-Security-Policy", PARTNERS_AWX_CSP);
    res.type("html").send(PARTNERS_AWX_PAGE);
  });
  app.get("/trace", (_req, res) => {
    res.setHeader("Content-Security-Policy", TRACE_CSP);
    res.type("html").send(TRACE_PAGE);
  });
  app.get("/runs", (_req, res) => {
    res.setHeader("Content-Security-Policy", RUNS_CSP);
    res.type("html").send(RUNS_PAGE);
  });
  app.get("/agents/:id", (req, res, next) => {
    const id = req.params.id;
    if (!Object.hasOwn(AGENT_PAGES, id)) return next();
    res.setHeader("Content-Security-Policy", AGENT_CSPS[id]!);
    res.type("html").send(AGENT_PAGES[id]);
  });
  app.get("/claude", (_req, res) => {
    res.setHeader("Content-Security-Policy", CLAUDE_CSP);
    res.type("html").send(CLAUDE_PAGE);
  });
  // 13 Nov (owner): /tour is gone and lands on Home; /pricing lands on /business since 21 Nov (Max; no anchor since 22 Nov).
  app.get("/tour", (_req, res) => { res.redirect(302, "/home"); });
  app.get("/pricing", (_req, res) => { res.redirect(302, PRICING_HOME); });
  app.get("/security", (_req, res) => {
    res.setHeader("Content-Security-Policy", SECURITY_CSP);
    res.type("html").send(SECURITY_PAGE);
  });
  app.get("/docs", (_req, res) => {
    res.setHeader("Content-Security-Policy", DOCS_CSP);
    res.type("html").send(DOCS_PAGE);
  });
  app.get("/privacy", (_req, res) => {
    res.setHeader("Content-Security-Policy", PRIVACY_CSP);
    res.type("html").send(PRIVACY_PAGE);
  });
  app.get("/business", (_req, res) => {
    res.setHeader("Content-Security-Policy", BUSINESS_CSP);
    res.type("html").send(BUSINESS_PAGE);
  });
  // 12 Dec 2026: Home's and /try's "Agent to agent" link here (src/redesign/agentToAgent.ts), so this server serves it too.
  app.get("/for-agents", (_req, res) => {
    res.setHeader("Content-Security-Policy", FOR_AGENTS_CSP);
    res.type("html").send(FOR_AGENTS_PAGE);
  });
  app.get("/press", (_req, res) => {
    res.setHeader("Content-Security-Policy", PRESS_CSP);
    res.type("html").send(PRESS_PAGE);
  });
  app.get("/bank-check", (_req, res) => {
    res.setHeader("Content-Security-Policy", BANK_CHECK_CSP);
    res.type("html").send(BANK_CHECK_PAGE);
  });
  app.get("/nl/pers", (_req, res) => {
    res.setHeader("Content-Security-Policy", NL_PRESS_CSP);
    res.type("html").send(NL_PRESS_PAGE);
  });
  app.get("/fraud-test", (_req, res) => {
    res.setHeader("Content-Security-Policy", FRAUD_TEST_CSP);
    res.type("html").send(FRAUD_TEST_PAGE);
  });
  for (const [path, html, csp] of [["/about", ABOUT_PAGE, ABOUT_CSP], ["/nl/over-ons", ABOUT_NL_PAGE, ABOUT_NL_CSP]] as const) app.get(path, (_req, res) => {
    res.setHeader("Content-Security-Policy", csp);
    res.type("html").send(html);
  });
  app.get("/trust", (_req, res) => {
    res.setHeader("Content-Security-Policy", TRUST_CSP);
    res.type("html").send(TRUST_PAGE);
  });
  const entity = parseLegalEntity(process.env.PURSER_LEGAL_ENTITY), refused = legalEntityProblem(process.env.PURSER_LEGAL_ENTITY);
  if (refused) console.warn(refused);
  for (const { path, key } of LEGAL_ROUTES.filter((r) => legalRouteFor(r.path, !!entity))) {
    const entry = LEGAL_PAGES[key]!;
    app.get(path, (_req, res) => {
      res.setHeader("Content-Security-Policy", entry.csp);
      res.type("html").send(fillLegal(entry.page, entity, LEGAL_TERMS));
    });
  }
  app.get("/nl", (_req, res) => {
    res.setHeader("Content-Security-Policy", NL_CSP);
    res.type("html").send(NL_PAGE);
  });
  for (const [key, entry] of Object.entries(ANSWER_PAGES)) {
    app.get(answerPathOf(key), (_req, res) => {
      res.setHeader("Content-Security-Policy", entry.csp);
      res.type("html").send(entry.page);
    });
  }
  app.get("/pilot-scope", (_req, res) => {
    res.setHeader("Content-Security-Policy", PILOT_SCOPE_CSP);
    res.type("html").send(PILOT_SCOPE_PAGE);
  });
  app.get("/connections", (_req, res) => {
    res.setHeader("Content-Security-Policy", CONNECTIONS_CSP);
    res.type("html").send(CONNECTIONS_PAGE);
  });
  app.get("/faq", (_req, res) => {
    res.setHeader("Content-Security-Policy", FAQ_CSP);
    res.type("html").send(FAQ_PAGE);
  });
  app.get("/nl/faq", (_req, res) => {
    res.setHeader("Content-Security-Policy", FAQ_NL_CSP);
    res.type("html").send(FAQ_NL_PAGE);
  });
  app.get("/one-pager", (_req, res) => {
    res.setHeader("Content-Security-Policy", ONE_PAGER_CSP);
    res.type("html").send(ONE_PAGER_PAGE);
  });
  // /status as the relay serves it. This server's own /health (below) has the runner's shape, not the relay's, so here
  // the page says the status could not be read and links to /health: it never reads another shape as good.
  app.get("/status", (_req, res) => {
    res.setHeader("Content-Security-Policy", STATUS_CSP);
    res.type("html").send(STATUS_PAGE);
  });
  app.get("/books", (_req, res) => {
    res.setHeader("Content-Security-Policy", BOOKS_CSP);
    res.type("html").send(BOOKS_PAGE);
  });
  // 21 Nov (the owner: "merge them"): T:0 lives on /books; old links land there.
  app.get("/t0", (_req, res) => { res.redirect(301, "/books"); });
  app.get(T0_READBACK_PATH, (_req, res) => { res.type("json").setHeader("Content-Disposition", 'attachment; filename="t0-readback.json"'); res.send(T0_READBACK_TEXT); });
  app.get("/metal/report", (_req, res, next) => {
    if (!METAL_REPORT) return next();
    res.setHeader("Content-Security-Policy", METAL_REPORT_CSP);
    res.type("html").send(METAL_REPORT);
  });

  app.get("/film", (_req, res) => {
    res.setHeader("Content-Security-Policy", FILM_CSP);
    res.type("html").send(filmPage());
  });

  app.get("/live", (_req, res) => {
    res.setHeader("Content-Security-Policy", LIVE_CSP);
    res.type("html").send(livePage());
  });

  app.get("/month", (_req, res) => {
    res.setHeader("Content-Security-Policy", MONTH_CSP);
    res.type("html").send(monthPage());
  });

  // The Scenario Lab, run on click: each scenario in a fresh throwaway world (no money, nothing outside), so a run
  // is also the reset. ?run=<id> runs one, ?run=all or nothing runs them all.
  app.get("/lab", async (req, res) => {
    const id = String(req.query.run ?? "all");
    const one = SCENARIOS.find((s) => s.id === id);
    const results = one ? [await runScenario(one)] : await runAll();
    res.setHeader("Content-Security-Policy", LAB_CSP);
    res.type("html").send(labPage({ mode: "live", at: new Date().toISOString(), results }));
  });

  app.get("/api/snapshot", (_req, res) => {
    res.json(buildSnapshot(db, opts.now?.() ?? new Date()));
  });
  // The money loop (src/treasury/view.ts): the 13-week forecast, FX exposure and the receivables; read-only.
  app.get("/api/treasury", (_req, res) => {
    res.set("cache-control", "no-store").json(treasuryView(db, opts.now?.() ?? new Date()));
  });

  // Monitoring (B7): the alarms and numbers, as JSON (503 while an alarm stands) and as Prometheus metrics.
  app.get("/health", (_req, res) => {
    const h = health(db, opts.now?.() ?? new Date());
    res.status(h.status === "ok" ? 200 : 503).set("cache-control", "no-store").json(h);
  });
  app.get("/metrics", (_req, res) => {
    res.type("text/plain; version=0.0.4").set("cache-control", "no-store").send(prometheus(health(db, opts.now?.() ?? new Date())));
  });

  // System health (src/dashboard/health.ts): runs, agents, SLOs and a trace per run, read from the ledger; loopback only.
  app.get("/system-health", (_req, res) => {
    res.setHeader("Content-Security-Policy", SYSTEM_HEALTH_CSP);
    res.type("html").send(systemHealthPage(systemHealth(db, opts.now?.() ?? new Date())));
  });
  app.get("/api/system-health", (_req, res) => {
    res.json(systemHealth(db, opts.now?.() ?? new Date()));
  });
  app.get("/api/trace/:seq", (req, res) => {
    const seq = String(req.params.seq);
    if (!/^\d{1,12}$/.test(seq)) {
      res.status(400).type("text/plain").send("bad run");
      return;
    }
    const trace = agentTraces(db).find((t) => t.run_seq === Number(seq));
    if (!trace) {
      res.status(404).type("text/plain").send("no such run");
      return;
    }
    res.json(trace);
  });

  app.get("/approve/:id", (req, res) => {
    const id = String(req.params.id);
    if (!/^P-\d{4,}$/.test(id)) {
      res.status(400).type("text/plain").send("bad proposal id");
      return;
    }
    res.redirect(302, `${opts.approvalsUrl.replace(/\/$/, "")}/#${id}`);
  });

  localEnd(app);

  return app;
}
