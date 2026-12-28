// The files the relay Worker serves, gathered from src/ at deploy time: the dashboard page (the same page the
// local dashboard serves, under the same CSP), the phone's approval and enrolment pages, their stylesheet, the
// phone script with its TypeScript types stripped, and the Inter font. npm run relay:deploy writes them to worker/src/pages.gen.ts.

import { ROB_WORKER_JS, ROB_WORKER_PATH } from "../rob/workerBundle.gen.js";
import { mergedWork } from "../growth/content.js";
import type { Deadline } from "../company/api.js";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";

/** What /policy is, for a link preview: the CFO changes an agent's limits there, signed with a passkey. */
const POLICY_DESCRIPTION = "Purser's policy page: the CFO changes an agent's limits there, and every change is signed with a passkey.";
import { recordedRate, type RecordForExposure } from "../policy/exposureSources.js";
import { loadRecord } from "../redesign/run.js";
import { proofData, RECEIPT_SAMPLE_FILE } from "../redesign/agentData.js";
import { T0_READBACK_FILE } from "../accounting/t0Readback.js";
import ts from "typescript";
import { answerKeyOf } from "../lib/answerPaths.js";
import { ABOUT_CSP, ABOUT_NL_CSP, ABOUT_NL_PAGE, ABOUT_PAGE, BANK_CHECK_CSP, BANK_CHECK_PAGE, FRAUD_TEST_CSP, FRAUD_TEST_PAGE, NL_PRESS_CSP, NL_PRESS_PAGE, PARTNERS_AWX_CSP, PARTNERS_AWX_PAGE, ROB_CSP, ROB_PAGE, AWX_CALLS_CSP, AWX_CALLS_PAGE, AIRWALLEX_CSP, AIRWALLEX_PAGE, CLAUDE_CSP, CLAUDE_PAGE, HOME_CSP, HOME_PAGE, MOVED, NOT_FOUND_CSP, NOT_FOUND_PAGE, PROOF_CSP, PROOF_PAGE, REDIRECTS, TRACE_CSP, TRACE_PAGE, RUNS_CSP, RUNS_PAGE, AGENT_PAGES, AGENT_CSPS, WATCH_CSP, WATCH_PAGE, FILM_WATCH_CSP, FILM_WATCH_PAGE, CSP as DASHBOARD_CSP, DEMO_CSP, FILM_CSP, FONT, LAB_CSP, LIVE_CSP, LOGOS, FILM_STILLS, DOWNLOADS, METAL_CSP, METAL_PAGE, METAL_REPORT, METAL_REPORT_CSP, MONTH_CSP, VISA_CSP, VISA_PAGE, PAGE as DASHBOARD_PAGE, TRY_CSP, TRY_PAGE, TRY_SIGN_CSP, TRY_SIGN_PAGE, TRY_VERIFY_CSP, TRY_VERIFY_PAGE, VERIFY_BUNDLE_CSP, VERIFY_BUNDLE_PAGE, ADMIN_KEY_CSP, ADMIN_KEY_PAGE, INBOX_CSP, INBOX_PAGE, PROOF_SAMPLE_TEXT, demoPage, filmPage, labPage, livePage, monthPage, BOOKS_CSP, BOOKS_PAGE,  SECURITY_CSP, SECURITY_PAGE, DOCS_CSP, DOCS_PAGE, PRIVACY_CSP, PRIVACY_PAGE, BUSINESS_CSP, BUSINESS_PAGE, ONE_PAGER_CSP, ONE_PAGER_PAGE, PRESS_CSP, PRESS_PAGE, TRUST_CSP, TRUST_PAGE, NL_CSP, NL_PAGE, CONNECTIONS_CSP, CONNECTIONS_PAGE, FAQ_CSP, FAQ_NL_CSP, FAQ_NL_PAGE, FAQ_PAGE, PILOT_SCOPE_CSP, PILOT_SCOPE_PAGE, FOR_AGENTS_CSP, FOR_AGENTS_PAGE, STATUS_CSP, STATUS_PAGE, ALTA_TX_TARGETS, LEGAL_PAGES, ANSWER_PAGES, LEGAL_TERMS } from "../servers/dashboard.js";
import { legalRouteFor } from "../lib/legalEntity.js";
import { agentCard, llmsFull, pilotOffer } from "../redesign/forAgents.js";
import { mcpCard, serverCard } from "../redesign/agentDiscovery.js";
import { agentSkills } from "../redesign/agentSkills.js";
import { aiCatalog } from "../lib/aiCatalog.js";
import { agentFiles } from "../redesign/agentFiles.js";
import type { Pages } from "../../worker/src/core.js";
import { trySignOn } from "../try/sign.js";
import { ttDefaultJs } from "../ui/trustedTypes.js";
import { phonePhrases } from "../ui/i18n.js";
import { RECORDED_PATH, readRecorded } from "../try/recorded.js";
import { metalRecordedOf } from "../../worker/src/metalInspector.js";
import { METAL_INSPECTOR_RECORD } from "../redesign/metalMandates.js";
import { appManifestText, offlineCsp, offlinePage, SPLASH, withAppHead } from "../pwa/manifest.js";
import { SHELL, SW_CSP, swSource } from "../pwa/sw.js";
import { APP_START_SCRIPT, appStartPage } from "../pwa/appPage.js";
import { APP_ICON_PNGS } from "../pwa/icons.gen.js";
import { ICON_VERSION } from "../ui/brand/mark.js";
import type { AppFiles } from "../../worker/src/pwa.js";
import { scheduledDeadlines } from "../compliance/fresh.js";
import { inlinePhonePage } from "../approve/integrity.js";
import { readIndexNowKey } from "../lib/indexNow.js";
import { htmlToMarkdown } from "../lib/htmlMarkdown.js";
import { INDEXABLE_PATHS, canonicalUrl } from "../lib/siteIndex.js";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
/** The Agent Skills discovery index and the SKILL.md files it names (src/redesign/agentSkills.ts), from the repository. */
const SKILLS_BUILT = (() => { const k = agentSkills((p) => read(`../../${p}`)); return { index: JSON.stringify(k.index, null, 2), files: k.files, list: k.index.skills }; })();
const AGENT_SKILLS = { index: SKILLS_BUILT.index, files: SKILLS_BUILT.files };
/** /.well-known/ai-catalog.json (src/lib/aiCatalog.ts): every agent surface, each skill with the index's own digest. */
const AI_CATALOG = JSON.stringify(aiCatalog(SKILLS_BUILT.list), null, 2);

/**
 * The installed app's start page loads its script and stylesheet from the Worker itself; nothing inline, nothing else.
 * Images from here only, for the favicon: with img-src 'none' Firefox logged a CSP error for the icon it fetches by
 * itself (QA). The approval, enrolment and policy pages have their own CSP of hashes (src/approve/integrity.ts).
 */
const PHONE_CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'", "font-src 'self'", "img-src 'self'",
  // The installed app (src/pwa/): its manifest and its service worker, both from this origin only.
  "manifest-src 'self'", "worker-src 'self'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  // Trusted Types (P11-007): /assets/app.js starts with the default policy, which lets only "/sw.js" through.
  "require-trusted-types-for 'script'", "trusted-types default",
].join("; ");

/** The Android app's Digital Asset Links, once the owner made the file from docs/app/assetlinks.template.jsonc (docs/app/android-twa.md). */
const ASSET_LINKS = new URL("../../docs/app/assetlinks.json", import.meta.url);

/**
 * The installed app's files (src/pwa/, docs/app/README.md) and its images. The service worker's version is the hash of
 * the shell it stores (the offline page, the stylesheet, the font, the icons) and of its own code, so any change to
 * them is a new worker, which drops the old cache.
 */
function appFiles(css: string, images: Record<string, { type: string; data: string }>): AppFiles {
  const offline = offlinePage("site");
  const h = createHash("sha256").update(swSource("site", "00000000")).update(offline).update(css).update(FONT);
  for (const path of SHELL.site) {
    const img = images[path.slice("/assets/".length)];
    if (img) h.update(img.data);
  }
  const version = h.digest("hex").slice(0, 16);
  return {
    manifest: appManifestText("site"),
    sw: swSource("site", version), swCsp: SW_CSP,
    offline, offlineCsp: offlineCsp(),
    start: appStartPage(ICON_VERSION), startScript: APP_START_SCRIPT, startCsp: PHONE_CSP,
    ...(existsSync(ASSET_LINKS) ? { assetLinks: readFileSync(ASSET_LINKS, "utf8") } : {}),
  };
}

/** The app's icons (src/pwa/icons.gen.ts) and iPhone launch screens (docs/assets/brand/app/), served at /assets/<name>. */
const APP_IMAGES: Record<string, { type: string; data: string }> = {
  ...Object.fromEntries(Object.entries(APP_ICON_PNGS).map(([name, data]) => [name, { type: "image/png", data }])),
  ...Object.fromEntries(SPLASH.map((s) => [s.name, { type: "image/png", data: readFileSync(new URL(`../../docs/assets/brand/app/${s.name}`, import.meta.url)).toString("base64") }])),
};

/**
 * TRY_SIGN_ENABLED is read here, once, where the bundle is built: on, the bundle carries /try/sign (whose presence
 * turns its API on in the Worker) and the landing's button to it; off, neither, so no page can link to a 404.
 */
/** 1.1: the main run's recorded rate, for /try/sign's worst case (the Worker cannot read the record itself). */
/**
 * Spec 6b: the recorded agents' real outputs, for /try/sign's fallback when a live agent is unavailable (the Worker
 * cannot read the repository itself). Missing or not in its shape: none, and the page falls back to code, labelled.
 */
const TRY_AGENTS_RECORDED = (() => { try { return readRecorded(JSON.parse(read(`../../${RECORDED_PATH}`)) as unknown); } catch { return null; } })();
/** The repository's llms.txt, served at /llms.txt; missing: not served. */
const LLMS = (() => { try { return read("../../llms.txt"); } catch { return undefined; } })();
/** The signed receipt served at /receipt-sample.json (src/redesign/agentData.ts names it), byte for byte. proofData()
 * reads it too, so a missing file fails the build rather than quietly dropping the proof. */
const RECEIPT_SAMPLE = read(`../../${RECEIPT_SAMPLE_FILE}`);
/** T:0's read-back, served at /t0-readback.json byte for byte (src/accounting/t0Readback.ts); /books links it. Missing: not served. */
const T0_READBACK = (() => { try { return read(`../../${T0_READBACK_FILE}`); } catch { return undefined; } })();
const EXPOSURE_RATE = (() => { try { return recordedRate(loadRecord().record as unknown as RecordForExposure); } catch { return null; } })();
/** /metal's mandate inspector: the record's read of 12 November (its answer when it makes no chain call); missing or not in its shape: none. */
export const METAL_RECORDED = (() => { try { return metalRecordedOf(JSON.parse(read(`../../${METAL_INSPECTOR_RECORD}`)) as unknown); } catch { return null; } })();

/**
 * The site's one way through (Home, try it yourself, see the proof; the replay at /watch left the menu on 12 Nov). The
 * live demo is the full demo in either bundle (src/redesign/ui.ts TRY_URL). Without /try/sign in the bundle, a link to
 * /try/sign leads to /try, which leads to that demo, so no page links to a 404.
 */
export function flowLinks(html: string, trySign: boolean): string {
  return trySign ? html : html.replace(/href="(\/?)try\/sign"/g, 'href="$1try"');
}

/** The phone's script as the relay serves it: TypeScript types stripped, its words (src/ui/i18n.ts, ph.*) in front. */
export function phoneScript(source = read("../approve/client.ts")): string {
  const clientCode = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: false },
    reportDiagnostics: false,
  }).outputText;
  // The phone's payables words ride in front of the script: it has no imports (see client.ts).
  // Trusted Types (P11-007): the default policy first (src/ui/trustedTypes.ts): only the service worker's URL passes.
  return `${ttDefaultJs(["/sw.js"])}globalThis.PURSER_PHRASES = ${JSON.stringify(phonePhrases()).replace(/</g, "\\u003c")};\n${clientCode}`;
}

/**
 * The three phone pages (approval, enrolment, policy), each with the installed app's head tags, its script and
 * stylesheet inline and its build id, and the CSP of their hashes (src/approve/integrity.ts). The approval page integrity
 * record (docs/evidence/approval-page.json) is made from exactly these.
 */
export function phonePages(client = phoneScript(), css = read("../approve/style.css")): Record<"approve" | "enrol" | "policy", { page: string; csp: string; build: string }> {
  return {
    approve: inlinePhonePage(withAppHead(read("../approve/page.html"), "site"), client, css),
    enrol: inlinePhonePage(withAppHead(read("../approve/enrol.html"), "site"), client, css),
    // Jury scan, 14 Nov: a link to /policy previews with its own title and words.
    // Phone pages carry no absolute address (test/relay-assets.test.ts), so no og:image or og:url: the title and words.
    policy: inlinePhonePage(withAppHead(read("../approve/policy.html"), "site").replace("</title>", () => `</title><meta name="description" content="${POLICY_DESCRIPTION}"><meta property="og:type" content="website"><meta property="og:site_name" content="Purser"><meta property="og:title" content="Policy · Purser"><meta property="og:description" content="${POLICY_DESCRIPTION}">`), client, css),
  };
}

export function buildPages(env: NodeJS.ProcessEnv = process.env): Pages {
  const trySign = trySignOn(env);
  const flow = (html: string) => flowLinks(html, trySign);
  const client = phoneScript();
  const css = read("../approve/style.css");
  const phone = phonePages(client, css);
  // The month-end pack (DOWNLOADS) rides with the images: served the same way, at /assets/<name>, under its own type.
  const images = { ...Object.fromEntries(Object.entries({ ...LOGOS, ...FILM_STILLS, ...DOWNLOADS }).map(([name, l]) => [name, { type: l.type, data: l.body.toString("base64") }])), ...APP_IMAGES };
  const pages: Pages = {
    // Every public page carries the same link-preview tags and favicon (jury QA, 6 Nov, Q5): the pages built in
    // src/servers/dashboard.ts carry them already (src/ui/meta.ts withMeta), the redesign's write their own.
    // The installed app's tags (src/pwa/manifest.ts) on the relay's dashboard only: the runner's local page has no manifest.
    dashboard: withAppHead(DASHBOARD_PAGE, "site"),
    exposureRate: EXPOSURE_RATE,
    metalRecorded: METAL_RECORDED,
    // /proof's "Check it on chain": the only transactions the Worker reads (worker/src/altaTx.ts).
    altaTxTargets: ALTA_TX_TARGETS,
    ...(LLMS ? { llms: LLMS } : {}),
    // The proof as data for a tool that fetches the site, and one receipt it can verify itself (agent-surface, 12 Nov).
    proofJson: JSON.stringify(proofData(), null, 2),
    // For AI assistants and buying agents (12 Dec 2026; src/redesign/forAgents.ts): the guide, the A2A card, the pilot
    // offer, the checkable facts and llms-full.txt.
    agentGuide: { page: flow(FOR_AGENTS_PAGE), csp: FOR_AGENTS_CSP, card: JSON.stringify(agentCard(), null, 2), pilot: JSON.stringify(pilotOffer(), null, 2), facts: read("../../docs/evidence/agent-facts.json"), mcp: JSON.stringify(mcpCard(), null, 2), serverCard: JSON.stringify(serverCard(), null, 2), skills: AGENT_SKILLS, aiCatalog: AI_CATALOG, files: agentFiles(), ...(LLMS ? { llmsFull: llmsFull(LLMS) } : {}) },
    receiptSample: RECEIPT_SAMPLE,
    // IndexNow (src/lib/indexNow.ts): the site's key, public by design, served at /<key>.txt.
    indexNowKey: readIndexNowKey(),
    ...(T0_READBACK ? { t0Readback: T0_READBACK } : {}),
    tryAgentsRecorded: TRY_AGENTS_RECORDED,
    month: monthPage(),
    demo: demoPage(),
    live: livePage(),
    film: filmPage(),
    try: flow(TRY_PAGE),
    lab: labPage(),
    metal: flow(METAL_PAGE),
    metalReport: METAL_REPORT ?? "",
    visa: flow(VISA_PAGE),
    airwallex: flow(AIRWALLEX_PAGE),
    awxCalls: flow(AWX_CALLS_PAGE),
    partnersAirwallex: flow(PARTNERS_AWX_PAGE),
    claude: flow(CLAUDE_PAGE),
    security: flow(SECURITY_PAGE),
    docs: flow(DOCS_PAGE),
    privacy: flow(PRIVACY_PAGE),
    business: flow(BUSINESS_PAGE),
    onePager: flow(ONE_PAGER_PAGE),
    pilotScope: flow(PILOT_SCOPE_PAGE),
    connections: flow(CONNECTIONS_PAGE),
    // /faq and /nl/faq (24 Dec 2026, src/redesign/faqPage.ts): what people ask first, from src/lib/faq.ts.
    faq: flow(FAQ_PAGE),
    faqNl: flow(FAQ_NL_PAGE),
    // /press (15 Dec 2026, src/redesign/press.ts): the award and the press contact.
    press: flow(PRESS_PAGE),
    // /bank-check (24 Dec 2026, src/redesign/bankCheck.ts): the bank's own check, by hand.
    bankCheck: flow(BANK_CHECK_PAGE),
    // /fraud-test (24 Dec 2026, src/redesign/fraudTest.ts): the blind rounds with their mistakes.
    fraudTest: flow(FRAUD_TEST_PAGE),
    // /nl/pers (24 Dec 2026): /press in Dutch.
    nlPress: flow(NL_PRESS_PAGE),
    // /about and /nl/over-ons (24 Dec 2026, src/redesign/about.ts): who makes Purser and why.
    about: flow(ABOUT_PAGE),
    aboutNl: flow(ABOUT_NL_PAGE),
    // /trust (16 Dec 2026, src/redesign/trust.ts): a buyer's privacy and security questions, each routed to its record.
    trust: flow(TRUST_PAGE),
    // The legal pages (21 Dec 2026, src/redesign/legal.ts): /terms and /dpa ride along; the Worker serves them only with
    // PURSER_LEGAL_ENTITY (src/lib/legalEntity.ts).
    legal: Object.fromEntries(Object.entries(LEGAL_PAGES).map(([k, v]) => [k, { page: flow(v.page), csp: v.csp }])) as NonNullable<Pages["legal"]>,
    // /nl (21 Dec 2026, src/redesign/nl.ts): Purser in Dutch, Home's hreflang pair.
    nl: flow(NL_PAGE),
    // The answer pages (21 Dec 2026, src/redesign/answers.ts): /answers and /answers/<slug>, each from docs/growth/answers/.
    answers: Object.fromEntries(Object.entries(ANSWER_PAGES).map(([k, v]) => [k, { page: flow(v.page), csp: v.csp }])),
    legalTerms: LEGAL_TERMS,
    status: flow(STATUS_PAGE),
    books: flow(BOOKS_PAGE),
    home: flow(HOME_PAGE),
    watch: flow(FILM_WATCH_PAGE),
    replay: flow(WATCH_PAGE),
    proof: flow(PROOF_PAGE),
    verify: flow(VERIFY_BUNDLE_PAGE),
    // /rob (24 Dec 2026, src/redesign/rob.ts) and the built checks its Web Worker runs.
    rob: flow(ROB_PAGE),
    robWorker: { path: ROB_WORKER_PATH, js: ROB_WORKER_JS },
    // /tools/admin-key: a platform admin key made in the browser (src/ops/adminKeyPage.ts).
    adminKey: flow(ADMIN_KEY_PAGE),
    // /inbox: the owner's pilot inbox (src/ops/inboxPage.ts).
    inbox: INBOX_PAGE,
    growthWork: mergedWork(read("../../CHANGELOG.md")),
    // The dated list, and the records a workflow makes again, read at build (src/compliance/fresh.ts scheduledDeadlines).
    deadlines: [...(JSON.parse(read("../../docs/evidence/company-deadlines.json")) as { deadlines: Deadline[] }).deadlines,
      ...scheduledDeadlines({ read: (f) => read(`../../${f}`), list: (d) => readdirSync(new URL(`../../${d}`, import.meta.url)) })],
    proofSamples: PROOF_SAMPLE_TEXT,
    trace: flow(TRACE_PAGE),
    runs: flow(RUNS_PAGE),
    agents: Object.fromEntries(Object.entries(AGENT_PAGES).map(([id, html]) => [id, { page: flow(html), csp: AGENT_CSPS[id]! }])),
    notFound: flow(NOT_FOUND_PAGE),
    ...(trySign ? { trySign: flow(TRY_SIGN_PAGE), tryVerify: flow(TRY_VERIFY_PAGE) } : {}),
    redirects: REDIRECTS,
    // Without /try/sign in the bundle (the deployed site), its address answers 301 to the hands-on demo at /try, so the
    // README's badge, old screenshots and the film's links never land on a 404 (judge panel, 13 Nov).
    moved: trySign ? MOVED : { ...MOVED, "/try/sign": "/try", "/try/sign/": "/try" },
    // The CFO's own pages are private and reference nothing outside the relay (test/relay-assets.test.ts): no
    // link-preview tags with an absolute image there.
    // Each phone page is one document: its script and stylesheet inline, under a CSP of their hashes, so the served HTML
    // is all that runs and its SHA-256 is published (src/approve/integrity.ts, docs/evidence/approval-page.json).
    approve: phone.approve.page,
    enrol: phone.enrol.page,
    policy: phone.policy.page,
    client,
    css,
    font: FONT.toString("base64"),
    images,
    versions: assetVersions(FONT, images),
    app: appFiles(css, images),
    csp: { dashboard: DASHBOARD_CSP, month: MONTH_CSP, demo: DEMO_CSP, live: LIVE_CSP, film: FILM_CSP, try: TRY_CSP, lab: LAB_CSP, metal: METAL_CSP, rob: ROB_CSP, metalReport: METAL_REPORT_CSP, visa: VISA_CSP, airwallex: AIRWALLEX_CSP, awxCalls: AWX_CALLS_CSP, partnersAirwallex: PARTNERS_AWX_CSP, claude: CLAUDE_CSP, security: SECURITY_CSP, docs: DOCS_CSP, privacy: PRIVACY_CSP, business: BUSINESS_CSP, onePager: ONE_PAGER_CSP, pilotScope: PILOT_SCOPE_CSP, connections: CONNECTIONS_CSP, faq: FAQ_CSP, faqNl: FAQ_NL_CSP, press: PRESS_CSP, about: ABOUT_CSP, aboutNl: ABOUT_NL_CSP, bankCheck: BANK_CHECK_CSP, fraudTest: FRAUD_TEST_CSP, nlPress: NL_PRESS_CSP, trust: TRUST_CSP, nl: NL_CSP, status: STATUS_CSP, books: BOOKS_CSP, home: HOME_CSP, watch: FILM_WATCH_CSP, replay: WATCH_CSP, proof: PROOF_CSP, verify: VERIFY_BUNDLE_CSP, adminKey: ADMIN_KEY_CSP, inbox: INBOX_CSP, trace: TRACE_CSP, runs: RUNS_CSP, notFound: NOT_FOUND_CSP, ...(trySign ? { trySign: TRY_SIGN_CSP, tryVerify: TRY_VERIFY_CSP } : {}), approve: phone.approve.csp, enrol: phone.enrol.csp, policy: phone.policy.csp },
  };
  // 21 Dec 2026 (Markdown for agents): each public page as Markdown, from the page the site serves (src/lib/htmlMarkdown.ts).
  pages.markdown = publicMarkdown(pages);
  return pages;
}

/** The Pages key of each public page that is one of the bundle's own strings (the rest: below). */
const PUBLIC_KEYS: Readonly<Record<string, keyof Pages>> = {
  "/home": "home", "/watch": "watch", "/proof": "proof", "/verify": "verify", "/rob": "rob", "/runs": "runs", "/trace": "trace", "/security": "security", "/docs": "docs",
  "/books": "books", "/status": "status", "/airwallex": "airwallex", "/airwallex/calls": "awxCalls", "/alta": "metal", "/visa": "visa", "/claude": "claude",
  "/business": "business", "/one-pager": "onePager", "/privacy": "privacy", "/partners/airwallex": "partnersAirwallex", "/pilot-scope": "pilotScope", "/connections": "connections", "/faq": "faq", "/nl/faq": "faqNl",
  "/press": "press", "/about": "about", "/nl/over-ons": "aboutNl", "/bank-check": "bankCheck", "/fraud-test": "fraudTest", "/nl/pers": "nlPress", "/trust": "trust", "/nl": "nl",
};

/**
 * Each public page as Markdown, by canonical path (Markdown for agents; worker/src/core.ts markdownResponse): from the
 * HTML the site serves for it.
 */
export function publicMarkdown(p: Pages): Record<string, string> {
  const out: Record<string, string> = {};
  for (const path of new Set(INDEXABLE_PATHS.map((x) => new URL(canonicalUrl(x)).pathname))) {
    const agent = /^\/agents\/([a-z]+)$/.exec(path)?.[1];
    // The always-public legal pages (src/redesign/legal.ts) are their own entries; /terms and /dpa are not indexed here.
    // The always-public legal pages and policies (src/lib/legalEntity.ts LEGAL_ROUTES); the gated agreements are not indexed here.
    const legalKey = legalRouteFor(path, false)?.key;
    const answerKey = answerKeyOf(path);
    const html = legalKey ? p.legal?.[legalKey]?.page
      : answerKey ? p.answers?.[answerKey]?.page
      : path === "/for-agents" ? p.agentGuide?.page
      : agent ? p.agents?.[agent]?.page
      : (p[PUBLIC_KEYS[path]!] as string | undefined);
    if (!html) throw new Error(`${path}: no page in the bundle for its Markdown`);
    out[path] = htmlToMarkdown(html, { url: canonicalUrl(path) });
  }
  return out;
}

/**
 * The content version of the font and of each image, by the path the Worker serves it at: the first 12 hex digits of the
 * SHA-256 of its bytes (the same rule as src/ui/assetVersions.ts, whose constants the pages link with). The Worker
 * caches "<path>?v=<version>" for a year (site audit, 19 Nov, finding 6).
 */
export function assetVersions(font: Buffer, images: Record<string, { data: string }>): Record<string, string> {
  const v = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  return {
    "/assets/inter.woff2": v(font),
    ...Object.fromEntries(Object.entries(images).map(([name, img]) => [`/assets/${name}`, v(Buffer.from(img.data, "base64"))])),
  };
}

export function pagesModule(pages: Pages): string {
  // A picture served under two names is stored once (24 Dec 2026: og.png and og-1221.png are the same 295 KB).
  const seen = new Set<string>(), twice: string[] = [];
  for (const { data } of Object.values(pages.images ?? {})) { if (data.length > 1000 && seen.has(data) && !twice.includes(data)) twice.push(data); seen.add(data); }
  const body = twice.reduce((s, data, i) => s.replaceAll(JSON.stringify(data), () => `SAME[${i}]!`), JSON.stringify(pages));
  return `// Generated by npm run relay:deploy from src/ (src/relay/assets.ts). Do not edit; not in git.\nimport type { Pages } from "./core.js";\nconst SAME: readonly string[] = ${JSON.stringify(twice)};\nexport const PAGES: Pages = ${body};\n`;
}
