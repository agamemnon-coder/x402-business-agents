// The relay between Max's phone and the runner (tier 2 item 5), as plain logic over a SQL handle so it runs in a
// Cloudflare Durable Object and in Node tests alike. It stores the last state the runner pushed, queues what the
// phone submits, and shows the runner's verdict. It holds no key and approves nothing: the runner verifies every
// signature itself. Its own checks (origin, hash, queue and rate limits, the enrolment code) only refuse early.

import { cappedText } from "../../src/lib/cappedBody.js";
import type { MergedWork } from "../../src/growth/content.js";
import type { Deadline } from "../../src/company/api.js";
import { SECURITY_TXT } from "../../src/lib/securityTxt.js";
import { answerKeyOf } from "../../src/lib/answerPaths.js";
import { secureRandomB64u } from "../../src/crypto/random.js";
import { isFramed, readClientData } from "../../src/lib/clientData.js";
import { stampCommit, stampYear } from "../../src/ui/buildStamp.js";
import { OG_FILE } from "../../src/ui/siteUrl.js";
import { LEGAL_GATED_PATHS, ROBOTS_TXT, canonicalUrl, isIndexable, onlyTracking, sitemapXml } from "../../src/lib/siteIndex.js";
import { fillLegal, legalRouteFor, parseLegalEntity, type LegalEntity, type LegalTermsStamp } from "../../src/lib/legalEntity.js";
import { AI_CATALOG_PATH, AI_CATALOG_TYPE } from "../../src/lib/aiCatalog.js";
import { AGENT_LINKS, API_CATALOG_JSON, API_CATALOG_PATH, API_CATALOG_SELF_LINK, API_CATALOG_TYPE, AUTH_MD, AUTH_MD_PATH, AUTH_MD_TYPE } from "../../src/lib/agentReadiness.js";
import { fitFromQuery } from "../../src/lib/agentFit.js";
import { simulateFromQuery } from "../../src/lib/policySimulator.js";
import { SITE_URL } from "../../src/ui/siteUrl.js";
/** The Worker's workers.dev host, whose owner pages (/inbox, /tools/admin-key) redirect to the domain behind Access. */
const OWNER_PAGES_OLD_HOST = "kit11.max-31b.workers.dev";
import { DAY_CACHE, IMMUTABLE_CACHE } from "../../src/ui/assetVersions.js";
import { verifyAssertion, type PublicKeyXY } from "./webauthn.js";
import { normalizeCode } from "../../src/passkey/code.js";
import { AI_GENERATED_HEADER } from "../../src/lib/aiMark.js";
import { approvalChallengeOf, signInChallengeOf } from "../../src/lib/challengeDomain.js";
import { publicHealth, publicStatus, retiredHealth, type Health } from "../../src/ops/publicHealth.js";
import type { RecordedAgents } from "../../src/try/recorded.js";
import { tryRedirect } from "../../src/lib/tryRedirect.js";
import type { MetalRecorded } from "./metalInspector.js";
import type { AltaTxTarget } from "./altaTx.js";
import { AWX_EVENTS_PATH, AwxEventFeed } from "./awxEvents.js";
import { askedEvent, CARD_ASK_MAX_BYTES, CARD_ASK_PATH, CardAnswer, CardAsks, MAX_WAITING, RUNNER_CARD_PATH } from "./cardAsk.js";
import { appResponse, type AppFiles } from "./pwa.js";
import { readSubscription, type PushSend } from "./webPush.js";
import { pushPayloadRefusal } from "../../src/lib/pushPayload.js";
import { alarmRules, cleanDetail, STRANGER_KINDS, STRANGER_NETWORK_ROWS_PER_HOUR, STRANGER_RESERVED_PER_HOUR, STRANGER_SHARED_PER_DAY, STRANGER_SHARED_PER_HOUR, truncatedIp, windowStart, type AlarmRule, type SecurityKind } from "../../src/lib/securityEvents.js";
import { secretsInForce } from "../../src/lib/secretOverlap.js";
import { BY_TOKEN, checkRelaySignature, checkRunnerKeyProof, readStamp, checkRunnerSignature, RELAY_NONCE_TTL_MS, RELAY_SIG_HEADER, RUNNER_KEY, RUNNER_SIG_HEADER, runnerKeyId } from "./relaySig.js";
import { prefersMarkdown } from "../../src/lib/acceptMarkdown.js";
import { resourcePolicyOf } from "../../src/lib/resourcePolicy.js";
import { withTrustedTypes } from "../../src/ui/trustedTypes.js";

/** A Durable Object's SQL values: text, numbers, null, and since 15 Dec 2026 a blob (the pilot desk's sample invoice). */
export type SqlValue = string | number | null | ArrayBuffer;
export interface Sql {
  exec(query: string, ...bindings: SqlValue[]): { toArray(): unknown[] };
}

export interface Pages {
  dashboard: string;
  /** 1.1: the one EUR/USD rate the main run recorded (src/policy/exposureSources.ts), for /try/sign's worst case; null: none. */
  exposureRate?: { usdPerEur: string; date: string; source: string } | null;
  /** Spec 6b: /try/sign's recorded agents (docs/demo/try-agents-recorded.json, read by src/try/recorded.ts); null: none. */
  tryAgentsRecorded?: RecordedAgents | null;
  /** The month replay (simulated, its data inside the page). */
  month: string;
  /** The public demo: a recorded live run played back (K5), its data inside the page. */
  demo: string;
  /** "Purser live": the animated day, its timeline inside the page. */
  live: string;
  /** The film (about three minutes), its facts inside the page. */
  film: string;
  /** Try Purser: anyone types a task; its requests go to POST /api/try. */
  try: string;
  /** The Scenario Lab's recorded results (docs/lab/results.json), its data inside the page. */
  lab: string;
  /** How Purser uses Alta: features, mandates and the Dispute desk case, its data inside the page. */
  metal: string;
  /** The recorded case's evidence report (no script); empty when no case was recorded. */
  metalReport: string;
  visa: string;
  /** /llms.txt: the submission in plain text for tools that read it (the repository's llms.txt); absent in older bundles. */
  llms?: string;
  /** /metal's mandate inspector: the record's read of 12 November, its answer without a chain call; absent: the inspector answers 503. */
  metalRecorded?: MetalRecorded | null;
  /** /proof's "Check it on chain" (./altaTx.ts): the Alta testnet transactions named in the committed records, the only ones it reads; absent: none. */
  altaTxTargets?: AltaTxTarget[];
  /**
   * The content version of each static file, by its path (/assets/<name>): the first 12 hex digits of its bytes' SHA-256,
   * computed at build (src/relay/assets.ts). An answer to "<path>?v=<that version>" is cached for a year; absent in older bundles.
   */
  versions?: Record<string, string>;
  /** /proof.json: the runs, guarantees and agents' limits as data (src/redesign/agentData.ts); absent in older bundles. */
  proofJson?: string;
  /** For AI assistants and buying agents (12 Dec 2026; src/redesign/forAgents.ts). */
  agentGuide?: { page: string; csp: string; card: string; pilot: string; facts: string; llmsFull?: string; /** /.well-known/mcp.json (13 Dec 2026, src/redesign/agentDiscovery.ts mcpCard). */ mcp?: string; /** /agents/<name>.json (13 Dec 2026, site v2: src/redesign/agentFiles.ts), each built from a record. */ files?: Record<string, string>; /** /.well-known/mcp/server-card.json (21 Dec 2026, SEP-2127; src/redesign/agentDiscovery.ts serverCard). */ serverCard?: string; /** /.well-known/agent-skills/ (21 Dec 2026, src/redesign/agentSkills.ts): the index and each SKILL.md by name. */ skills?: { index: string; files: Record<string, string> }; /** /.well-known/ai-catalog.json (21 Dec 2026, src/lib/aiCatalog.ts): every surface above in one AI Catalog (ARD). */ aiCatalog?: string };
  /** /receipt-sample.json: one signed receipt, byte for byte, to verify offline; absent in older bundles. */
  receiptSample?: string;
  /** /t0-readback.json: T:0's read-back of Purser's journal entries, byte for byte (docs/runs/2026-11-14-t0-readback.json); absent in older bundles. */
  t0Readback?: string;
  /** The partner pages (src/partners/), no script; absent in a bundle built before them. */
  airwallex?: string;
  claude?: string;
  /** /security, the product page under "More" (src/redesign/security.ts), no script; absent in a bundle built before it. */
  security?: string;
  /** /docs, "Docs and API", under "More" too (src/redesign/docs.ts), no script; absent in a bundle built before it. */
  docs?: string;
  /** /privacy, under "More" too (src/redesign/privacy.ts), no script; absent in a bundle built before it. */
  privacy?: string;
  /** /business, "For companies", under "More" (src/redesign/business.ts): its one script is the calculator; absent in a bundle built before it. */
  business?: string;
  /** /one-pager, the printable sales sheet linked from /business (src/redesign/business.ts): its one script is the print button. */
  onePager?: string;
  /** /connections (22 Dec 2026, src/redesign/connectionsPage.ts): every connection with how far it is. */
  connections?: string;
  /** /faq and /nl/faq (24 Dec 2026, src/redesign/faqPage.ts): what people ask before they use Purser. */
  faq?: string;
  faqNl?: string;
  /** /pilot-scope, the pilot's Annex A drafted in the browser (src/redesign/pilotScope.ts): it can send nothing. */
  pilotScope?: string;
  /** /press, the award and the press contact (src/redesign/press.ts); absent in older bundles. */
  press?: string;
  /** /bank-check, the bank's own check by hand (src/redesign/bankCheck.ts); absent in older bundles. */
  bankCheck?: string;
  /** /fraud-test, the blind rounds with their mistakes (src/redesign/fraudTest.ts); absent in older bundles. */
  fraudTest?: string;
  /** /nl/pers, the press page in Dutch (src/redesign/press.ts); absent in older bundles. */
  nlPress?: string;
  /** /about and /nl/over-ons, who makes Purser and why (src/redesign/about.ts); absent in older bundles. */
  about?: string;
  aboutNl?: string;
  /** /trust, a buyer's privacy and security questions (src/redesign/trust.ts); absent in older bundles. */
  trust?: string;
  /**
   * The legal pages (src/redesign/legal.ts, 21 Dec 2026), each with its own CSP, by their key in LEGAL_ROUTES
   * (src/lib/legalEntity.ts). The binding agreements (/terms, /dpa, /pilot-agreement, /service-levels and their Dutch
   * texts) are bundled always but served only while PURSER_LEGAL_ENTITY parses; absent in older bundles.
   */
  legal?: Record<string, { page: string; csp: string }>;
  /** What the pilot form accepts while the terms are live (src/redesign/legal.ts legalTermsStamp); absent in older bundles. */
  legalTerms?: LegalTermsStamp;
  /** /nl, Purser in Dutch, Home's hreflang pair (src/redesign/nl.ts); absent in older bundles. */
  nl?: string;
  /** The IndexNow key (src/lib/indexNow.ts; public by design, not a secret), served at /<key>.txt; absent in older bundles. */
  indexNowKey?: string;
  /**
   * Each public page as Markdown, by its canonical path (/home, /proof, …; src/lib/htmlMarkdown.ts, built with the
   * bundle): answered at <path>.md, and at the page's own address to an Accept header that prefers text/markdown.
   */
  markdown?: Record<string, string>;
  /** The answer pages (src/redesign/answers.ts, 21 Dec 2026): "index" is /answers, "nl" its Dutch overview /nl/antwoorden, each other key the slug at /answers/<slug>; absent in older bundles. */
  answers?: Record<string, { page: string; csp: string }>;
  /** /status, under "More" too (src/redesign/status.ts): its one script reads this Worker's own /health; absent in a bundle built before it. */
  status?: string;
  /** /t0 (owner, 12 Nov): Purser's books in T:0's ledger. */
  t0?: string;
  /** /airwallex/calls (15 Nov): every Airwallex sandbox API call in the run records; absent in a bundle built before it. */
  awxCalls?: string;
  /** /partners/airwallex (30 Nov, src/redesign/partnersAirwallex.ts), no script; absent in a bundle built before it. */
  partnersAirwallex?: string;
  /** /books (owner, 12 Nov): the bookkeeping with AI agents, from the run records. */
  books?: string;
  /** The redesign's public pages (Home, Watch, Proof), no key needed; absent in a bundle built before them. */
  home?: string;
  watch?: string;
  /** /replay: the main run of 3 November replayed step by step (it was /watch until the film came). */
  replay?: string;
  proof?: string;
  /** /verify: a /try proof bundle checked in the browser (src/proof/verifyPage.ts). */
  verify?: string;
  /** /rob, "Try to rob Purser" (src/redesign/rob.ts), and the built checks its Web Worker runs (src/rob/workerBundle.gen.ts); absent in older bundles. */
  rob?: string;
  robWorker?: { path: string; js: string };
  /** /tools/admin-key: a Purser Cloud platform admin key made in the browser (src/ops/adminKeyPage.ts); absent in older bundles. */
  adminKey?: string;
  /** /inbox: the owner's pilot inbox (src/ops/inboxPage.ts); absent in older bundles. */
  inbox?: string;
  /** The latest merged pull requests by title (CHANGELOG.md), for the Growth desk's outlines; absent in older bundles. */
  growthWork?: MergedWork[];
  /** The company's dated list (docs/evidence/company-deadlines.json), for Today; absent in older bundles. */
  deadlines?: Deadline[];
  /** /verify/samples/<file>: the committed sample proof bundles, byte for byte (docs/proof/), as downloads. */
  proofSamples?: Record<string, string>;
  /** /trace: any payment of the main run, step by step (no script); absent in a bundle built before it. */
  trace?: string;
  /** /runs: every live run, newest first (no script); absent in a bundle built before it. */
  runs?: string;
  /** /agents/<id>: one page per Kit 11 agent, each with its own CSP (no script); absent in a bundle built before them. */
  agents?: Record<string, { page: string; csp: string }>;
  /** The clean 404 page (no script); absent in a bundle built before it. */
  notFound?: string;
  /** Purser as an installed app (src/pwa/, ./pwa.ts): the manifest, the service worker, the offline page and /app; absent in a bundle built before them. */
  app?: AppFiles;
  /** /try/sign: a visitor signs with their own passkey in a test world (worker/src/trySign.ts). Present only in a bundle
   * built with TRY_SIGN_ENABLED on; without it the page and its API answer 404. */
  trySign?: string;
  /** /try/verify: a receipt.json checked in the browser (src/try/verify.ts); with /try/sign only. */
  tryVerify?: string;
  /** Old public addresses folded into the four tabs, and where they now go (302). */
  redirects?: Record<string, string>;
  /** Addresses retired for good (301, query kept): /judge → /home. */
  moved?: Record<string, string>;
  approve: string;
  enrol: string;
  /** The CFO policy editor. */
  policy: string;
  /** The approval and enrolment pages' script and stylesheet, served as /assets/approve.js and .css. */
  client: string;
  css: string;
  /** Inter (woff2, base64), served as /assets/inter.woff2. */
  font: string;
  /** The sponsors' logos (base64), served as /assets/<name>. */
  images: Record<string, { type: string; data: string }>;
  csp: { dashboard: string; month: string; demo: string; live: string; film: string; try: string; lab: string; metal: string; metalReport: string; visa: string; airwallex?: string; awxCalls?: string; partnersAirwallex?: string; claude?: string; security?: string; docs?: string; privacy?: string; business?: string; onePager?: string; connections?: string; faq?: string; faqNl?: string; pilotScope?: string; press?: string; about?: string; aboutNl?: string; bankCheck?: string; fraudTest?: string; nlPress?: string; trust?: string; nl?: string; status?: string; t0?: string; books?: string; home?: string; watch?: string; replay?: string; proof?: string; verify?: string; rob?: string; adminKey?: string; inbox?: string; trace?: string; runs?: string; notFound?: string; trySign?: string; tryVerify?: string; approve: string; enrol: string; policy: string };
}

const MAX_STATE_BYTES = 1_500_000;
const MAX_SUBMISSION_BYTES = 16_384;
const MAX_QUEUED_PER_PROPOSAL = 3;
const MAX_QUEUED = 20;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 10;
/** Failed viewer-key and webhook-signature attempts per address in the same window, before it is refused (HF1). */
const FAILS_MAX = 20;
const ENROL_ATTEMPTS = 5;
const ANSWERED_KEEP_MS = 60 * 60 * 1000;
const QUEUED_KEEP_MS = 30 * 60 * 1000;
const PROPOSAL_ID = /^P-\d{4,}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const TICKET = /^[A-Za-z0-9_-]{22}$/;
const MAX_HOOK_BYTES = 65_536;
const MAX_HOOKS = 500;
const HOOKS_PER_SYNC = 50;
const HOOK_KEEP_MS = 24 * 60 * 60 * 1000;
/** The security log keeps a row 90 days at least (a trigger refuses to delete a younger one), and writes at most 30 rows a minute per kind and network. */
const SEC_LOG_KEEP_DAYS = 90;
const SEC_LOG_ROWS_PER_MINUTE = 30;
/** The relay's own addresses under /api/, besides a ticket's: any other is not found, and in the security log one fixed word. */
const API_PATHS = ["/api/runner/sync", RUNNER_CARD_PATH, "/api/snapshot", "/api/approvals", "/api/assertions", "/api/policy", "/api/policy-text", "/api/ask", "/api/enrol/options", "/api/enrol", "/api/push/key", "/api/push/subscribe", "/api/push/unsubscribe"];
/** Where Airwallex itself comes in, each with its own signature: a webhook, and a question about a card charge (./cardAsk.ts). */
const HOOK_PATHS: readonly string[] = ["/hooks/airwallex", CARD_ASK_PATH];
const SESSION_PATHS = ["/api/session/options", "/api/session"];
/** A path as the security log keeps it: never longer than the relay's own. */
const loggedPath = (path: string): string => /^\/api\/tickets\//.test(path) ? "/api/tickets/{id}" : [...API_PATHS, ...SESSION_PATHS, "/api/security", ...HOOK_PATHS].includes(path) ? path : "/api/{unknown}";
/**
 * Set at the first signed sync (P11-034): from then on the bearer token is refused for the runner's sync. It is bound
 * to the relay token in force (its SHA-256): rotating RELAY_TOKEN is the owner's way back for a runner from before
 * signing (docs/security/key-management.md), and the next signed sync sets it again. A value without that binding
 * (or one that does not parse) counts as set: fail closed.
 */
const SIGNED_SYNC_SINCE = "signed_sync_since";
/**
 * The runner's own public key (X-PLAN-003; ./relaySig.ts): pinned at the first sync, signed under the token, that offers
 * one; from then on a sync needs this key's signature and nothing of the token, and only this key introduces the next. Bound to
 * the relay tokens it was used under, as SIGNED_SYNC_SINCE is: a RELAY_TOKEN never seen before lifts the pin, the owner's
 * way back for a runner whose key file is gone. A value that does not read refuses every sync: fail closed.
 */
const RUNNER_KEY_PIN = "runner_key";
interface RunnerPin { key: string; since: string; token_sha256s: string[] }

/** Whether a signature is the one made with one of these secrets: every one is tried, in constant time each. */
async function signedByOne(secrets: readonly string[], given: string, make: (secret: string) => Promise<string>): Promise<boolean> {
  const held = await Promise.all(secrets.map(async (s) => sameSecret(given, await make(s))));
  return held.includes(true);
}

/** The runner's alarm codes that are tamper alarms (src/passkey/failures.ts passkey_terms_tampered, a broken chain). */
const TAMPER_CODE = /tamper|chain_broken|chain_invalid/;
/** How far Airwallex's x-timestamp may be from our clock (a replay of an old event is refused). */
const HOOK_TOLERANCE_MS = 5 * 60 * 1000;
const ACK_STATUSES = new Set(["approved", "rejected", "pending", "executed", "failed", "refused", "too_late", "already", "enrolled", "drafted", "cosigned", "second_key", "answered", "removed"]);
/** The CFO's policy in plain words (P2): Opus drafts rules from it on the runner. */
const MAX_POLICY_TEXT = 2000;
/** A chat message to Purser (Ask Purser): the runner reads it and proposes a task card for Face ID. */
const MAX_ASK_TEXT = 500;
/** Web Push: the phones the relay tells (the newest ones). */
const MAX_PUSH_SUBS = 5;

/** The push message for a proposal waiting for the CFO: its kind in words, its id, and the passkey page; never its terms. */
export function pushMessage(p: { proposal_id: string; kind?: string }): { title: string; body: string; url: string } {
  const title = p.kind === "policy_change" ? "A policy change needs your signature" : p.kind === "mandate_replace" ? "A mandate change needs your signature" : "Payment needs your signature";
  return { title, body: `${p.proposal_id} waits above the agents' limit. Open it to check the exact terms, then sign with your passkey.`, url: `/approve/${p.proposal_id}` };
}

/**
 * The CSP of every answer that is not a page (JSON, a redirect, the script, the stylesheet, the font, the logos): it
 * may load nothing, run nothing and be framed by nothing. A page replaces it with its own (src/relay/assets.ts).
 */
export const NON_PAGE_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const COMMON_HEADERS: Record<string, string> = {
  "cache-control": "no-store",
  // P11-011: the baseline on every answer, JSON included; pages that need a capability (the approval page) set their own.
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
  // On every answer, JSON included (HF2). The whole .dev zone is on the browsers' HSTS preload list, so on workers.dev
  // this is defence in depth. includeSubDomains covers only names under this Worker's own host (on workers.dev there
  // are none); behind a custom domain it would also bind that domain's subdomains to HTTPS, so serve the Worker on a
  // name of its own, never on an apex with plain-HTTP subdomains. No "preload": that is for a registrable domain.
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  // frame-ancestors 'none' is in every CSP; X-Frame-Options says the same to browsers that predate it.
  "x-frame-options": "DENY",
  "content-security-policy": NON_PAGE_CSP,
};

/** What a browser may do on our pages: passkeys for this site only; no camera, microphone, location, payment sheet or USB. */
export const PERMISSIONS_POLICY = "publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), microphone=(), geolocation=(), payment=(), usb=()";
/**
 * The approval and enrolment pages only: the same, with the Payment Request API for this site (payment=(self)), which
 * Secure Payment Confirmation needs (src/passkey/spc.ts): the browser's own dialog shows the payee and amount the passkey
 * signs. Never for a frame from elsewhere (every page is frame-ancestors 'none').
 */
export const APPROVAL_PERMISSIONS_POLICY = PERMISSIONS_POLICY.replace("payment=()", "payment=(self)");

/** Every HTML document (each page and the 404): the common headers, the permissions policy and its own window. Its CSP is the page's own. */
export const PAGE_HEADERS: Record<string, string> = {
  ...COMMON_HEADERS, "content-type": "text/html; charset=utf-8", "permissions-policy": PERMISSIONS_POLICY, "cross-origin-opener-policy": "same-origin",
};

/**
 * The baseline on every answer of the site, in one place (as cloud/src/baseHeaders.ts for the cloud): each route's
 * answer, a redirect, an error and what the engine or a Durable Object sent gets the headers it lacks; one it set
 * itself wins. Then two that follow from the answer:
 *   - a page requires Trusted Types (P11-007; src/ui/trustedTypes.ts): one that names no policy of its own may make none;
 *   - Cross-Origin-Resource-Policy, by the one rule in src/lib/resourcePolicy.ts.
 */
export function withSiteBaseline(res: Response): Response {
  if (res.status === 101) return res;
  const h = new Headers(res.headers), type = (h.get("content-type") ?? "").toLowerCase(), html = type.startsWith("text/html");
  const base = html ? PAGE_HEADERS : COMMON_HEADERS;
  for (const k of ["strict-transport-security", "x-content-type-options", "referrer-policy", "x-frame-options", "permissions-policy", ...(html ? ["cross-origin-opener-policy"] : [])]) if (!h.has(k)) h.set(k, base[k]!);
  // A script from the engine keeps none, as the cloud sent it: a worker runs under its own answer's policy.
  if (!h.has("content-security-policy") && !type.includes("javascript")) h.set("content-security-policy", NON_PAGE_CSP);
  if (html) h.set("content-security-policy", withTrustedTypes(h.get("content-security-policy")!));
  if (res.status >= 400 && !h.has("cache-control")) h.set("cache-control", "no-store");
  if (!h.has("cross-origin-resource-policy")) h.set("cross-origin-resource-policy", resourcePolicyOf(h, res.status));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

/** A page that may ask the browser for Secure Payment Confirmation: the approval permissions policy in place of the common one. */
function spcPage(res: Response): Response {
  res.headers.set("permissions-policy", APPROVAL_PERMISSIONS_POLICY);
  return res;
}

/** Every JSON answer is data, never a page (ASVS V14.4.2): a browser that opens one saves it. */
/** Whether any proposal the relay hands the phone carries text a model wrote: a review or an agent's advice with a model. */
export function approvalsHoldAiText(approvals: unknown): boolean {
  const list = (approvals as { proposals?: { review?: { model?: unknown } | null; agent_advice?: { model?: unknown } | null }[] } | null)?.proposals ?? [];
  return list.some((p) => !!p.review?.model || !!p.agent_advice?.model);
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="api.json"' } });
}
const error = (status: number, message: string, extra: Record<string, unknown> = {}) => json(status, { error: message, ...extra });

/** The icons a browser or a home screen asks for at the root (src/ui/brand/mark.ts). */
const ROOT_ICONS = ["/favicon.ico", "/favicon.svg", "/apple-touch-icon.png", "/icon.png"];

/** The logo and the link-preview picture that the pages' structured data name: search engines may show these two (24 Dec 2026). */
const INDEXABLE_IMAGES: ReadonlySet<string> = new Set(["/icon.png", `/assets/${OG_FILE}`]);

/**
 * The pages; anything else is not ours. Ids in paths are checked, so nothing odd reaches the page script. A public page
 * (src/lib/siteIndex.ts, the owner's choice of 20 Nov) is answered without the common noindex and names its canonical
 * address in a Link header; every other answer keeps `x-robots-tag: noindex, nofollow`.
 */
/**
 * `build.sha`: the commit this Worker runs (its GIT_SHA var, stamped by scripts/deploy.ts): each page's footer slot shows
 * "Running commit <sha>" with it, and nothing without it (src/ui/buildStamp.ts; 30 Nov, the owner).
 * `build.legalEntity`: the PURSER_LEGAL_ENTITY var (src/lib/legalEntity.ts). Parsed, each page's legal regions are filled
 * (the footer's imprint line, /legal's imprint, the agreements' party) and /terms and /dpa are served, indexed and in
 * the sitemap; unset or malformed, every page is sent as built and /terms and /dpa answer 404.
 * `build.now`: the Worker's clock, for the footer's year (src/ui/buildStamp.ts stampYear); without it, no year.
 */
export function pageResponse(req: Request, pages: Pages, build: { sha?: string | null; legalEntity?: string | null; now?: Date | null } = {}): Response | null {
  const entity = parseLegalEntity(build.legalEntity);
  const md = markdownResponse(req, pages);
  if (md) return md;
  const res = routePage(req, pages, build.sha ?? null, entity, build.now ?? null);
  const url = new URL(req.url);
  const indexable = isIndexable(url.pathname, url.search) || (!!entity && LEGAL_GATED_PATHS.includes(url.pathname) && !url.search);
  if (!res || res.status !== 200 || !indexable || !(res.headers.get("content-type") ?? "").startsWith("text/html")) return res;
  res.headers.delete("x-robots-tag");
  // Its canonical address, then where an agent goes next (RFC 8288; src/lib/agentReadiness.ts AGENT_LINKS).
  // The same address answers Markdown to an agent that asks for it (markdownResponse): caches keep the two apart, and
  // the Link header names the Markdown twin at <path>.md.
  const mdKey = new URL(canonicalUrl(url.pathname)).pathname;
  const hasMd = !!pages.markdown && Object.hasOwn(pages.markdown, mdKey);
  const mdLink = hasMd ? `, <${mdKey === "/" ? "/index" : mdKey}.md>; rel="alternate"; type="text/markdown"` : "";
  res.headers.set("link", `<${canonicalUrl(url.pathname)}>; rel="canonical"${mdLink}, ${AGENT_LINKS}`);
  if (hasMd) res.headers.set("vary", "Accept");
  return res;
}

/** Markdown has no script, style or image: a policy that allows nothing. */
const MARKDOWN_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * Markdown for agents (21 Dec 2026; Cloudflare offers it on the Pro plan, the site is on Free): a public page's content
 * as Markdown (Pages.markdown, built with the bundle), at <canonical path>.md, or at the page's own address when the
 * Accept header prefers text/markdown to text/html (src/lib/acceptMarkdown.ts; a browser keeps the HTML). The page's
 * security headers, Vary: Accept, and the HTML page as the canonical address; never indexed itself (the HTML is).
 * Called first by pageResponse, and by the Worker's entry before /try goes to purser-try (worker/src/index.ts).
 */
export function markdownResponse(req: Request, pages: Pages): Response | null {
  if ((req.method !== "GET" && req.method !== "HEAD") || !pages.markdown) return null;
  const url = new URL(req.url), path = url.pathname;
  let key: string | null = null;
  if (path.endsWith(".md")) key = path.slice(0, -3);
  else if (onlyTracking(url.search) && isIndexable(path) && prefersMarkdown(req.headers.get("accept"))) key = new URL(canonicalUrl(path)).pathname;
  if (!key || !Object.hasOwn(pages.markdown, key)) return null;
  return new Response(pages.markdown[key]!, { headers: { ...PAGE_HEADERS, "content-type": "text/markdown; charset=utf-8", "content-security-policy": MARKDOWN_CSP, vary: "Accept", link: `<${canonicalUrl(key)}>; rel="canonical"` } });
}

function routePage(req: Request, pages: Pages, sha: string | null, entity: LegalEntity | null, now: Date | null): Response | null {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const url = new URL(req.url);
  const path = url.pathname;
  const page = (body: string, csp: string) => new Response(stampYear(fillLegal(stampCommit(body, sha), entity, pages.legalTerms ?? null), now), { headers: { ...PAGE_HEADERS, "content-security-policy": csp } });
  // A static file asked for with its content version (?v=, src/ui/assetVersions.ts; Pages.versions, from the bytes at
  // build) is cached for a year, immutable (site audit, 19 Nov, finding 6); without it, or with an old one, for a day.
  const cacheFor = (assetPath: string) => {
    const v = url.searchParams.get("v");
    return v && pages.versions && Object.hasOwn(pages.versions, assetPath) && pages.versions[assetPath] === v ? IMMUTABLE_CACHE : DAY_CACHE;
  };
  // How to report a vulnerability (RFC 9116; src/lib/securityTxt.ts).
  if (path === "/.well-known/security.txt") return new Response(SECURITY_TXT, { headers: { ...COMMON_HEADERS, "content-type": "text/plain; charset=utf-8" } });
  // What crawlers may read, and the public pages' canonical addresses (src/lib/siteIndex.ts; the owner, 20 Nov).
  if (path === "/robots.txt") return new Response(ROBOTS_TXT, { headers: { ...COMMON_HEADERS, "content-type": "text/plain; charset=utf-8" } });
  if (path === "/sitemap.xml") return new Response(sitemapXml(!!entity), { headers: { ...COMMON_HEADERS, "content-type": "application/xml; charset=utf-8" } });
  // For agents (src/lib/agentReadiness.ts): the API catalog (RFC 9727; its own Link header, which RFC 9727 asks for on
  // HEAD) and how an agent authenticates (/auth.md). Anyone may read both, from any origin.
  if (path === API_CATALOG_PATH) return new Response(API_CATALOG_JSON, { headers: { ...COMMON_HEADERS, "content-type": API_CATALOG_TYPE, ...ANY_ORIGIN, link: API_CATALOG_SELF_LINK } });
  if (path === AUTH_MD_PATH) return new Response(AUTH_MD, { headers: { ...COMMON_HEADERS, "content-type": AUTH_MD_TYPE, ...ANY_ORIGIN } });
  // "/" is Home itself, so a reader without script (a link preview, a fetch) sees it too. With a query (?recorded,
  // ?autonomy, ?signin, ?dashboard…) other than a link's tracking tags (utm_source, fbclid…) it is the CFO dashboard's page. The CFO's viewer link keeps its key after the "#",
  // which never reaches a server: Home's script hands a device with a key to ?dashboard (src/redesign/home.ts).
  if (path === "/") return onlyTracking(url.search) && pages.home && pages.csp.home ? page(pages.home, pages.csp.home) : page(pages.dashboard, pages.csp.dashboard);
  if (path === "/home" && pages.home && pages.csp.home) return page(pages.home, pages.csp.home);
  if (path === "/watch" && pages.watch && pages.csp.watch) return page(pages.watch, pages.csp.watch);
  if (path === "/replay" && pages.replay && pages.csp.replay) return page(pages.replay, pages.csp.replay);
  if (path === "/proof" && pages.proof && pages.csp.proof) return page(pages.proof, pages.csp.proof);
  if (path === "/verify" && pages.verify && pages.csp.verify) return page(pages.verify, pages.csp.verify);
  if (path === "/rob" && pages.rob && pages.csp.rob) return page(pages.rob, pages.csp.rob);
  // Its checks, run in a Web Worker: a worker keeps its own policy, and this one may load and call nothing. The hash is in the name.
  if (pages.robWorker && path === pages.robWorker.path) return new Response(pages.robWorker.js, { headers: { ...COMMON_HEADERS, "content-type": "text/javascript; charset=utf-8", "content-security-policy": "default-src 'none'", "cache-control": IMMUTABLE_CACHE } });
  // The owner's pages on the workers.dev address go to the domain (15 Dec 2026), where Cloudflare Access asks for the
  // owner's e-mail first: the page has one address to guard. Only that exact host; any other (a local relay) serves it.
  if ((path === "/inbox" || path === "/tools/admin-key") && new URL(req.url).hostname === OWNER_PAGES_OLD_HOST) {
    return new Response(null, { status: 302, headers: { ...COMMON_HEADERS, location: `${SITE_URL}${path}` } });
  }
  if (path === "/tools/admin-key" && pages.adminKey && pages.csp.adminKey) return page(pages.adminKey, pages.csp.adminKey);
  if (path === "/inbox" && pages.inbox && pages.csp.inbox) { const r = page(pages.inbox, pages.csp.inbox); r.headers.set("x-robots-tag", "noindex, nofollow"); return r; }
  if (path === "/trace" && pages.trace && pages.csp.trace) return page(pages.trace, pages.csp.trace);
  if (path === "/runs" && pages.runs && pages.csp.runs) return page(pages.runs, pages.csp.runs);
  // The installed app's files: /manifest.webmanifest, /sw.js, /offline, /app and its script (./pwa.ts).
  const app = pages.app ? appResponse(path, pages.app) : null;
  if (app) return app;
  const agent = /^\/agents\/([a-z]{1,20})$/.exec(path)?.[1];
  if (agent && pages.agents && Object.hasOwn(pages.agents, agent)) return page(pages.agents[agent]!.page, pages.agents[agent]!.csp);
  const moved = pages.redirects && Object.hasOwn(pages.redirects, path) ? pages.redirects[path] : undefined;
  if (moved) return new Response(null, { status: 302, headers: { ...COMMON_HEADERS, location: moved } });
  const gone = pages.moved && Object.hasOwn(pages.moved, path) ? pages.moved[path] : undefined;
  // A target with its own query or fragment (/judge: the tour on Home) keeps it; else the request's query goes with it.
  if (gone) return new Response(null, { status: 301, headers: { ...COMMON_HEADERS, location: /[?#]/.test(gone) ? gone : gone + new URL(req.url).search } });
  if (path === "/month") return page(pages.month, pages.csp.month);
  if (path === "/demo") return page(pages.demo, pages.csp.demo);
  if (path === "/live") return page(pages.live, pages.csp.live);
  if (path === "/film") return page(pages.film, pages.csp.film);
  // The hands-on demo is the full demo, /try/full (23 Dec 2026); old links and their queries keep working (src/lib/tryRedirect.ts).
  if (path === "/try" || path === "/try.md") return new Response(null, { status: 302, headers: { ...COMMON_HEADERS, location: path === "/try" ? tryRedirect(url.search) : "/home.md" } });
  if (path === "/try/sign" && pages.trySign && pages.csp.trySign) return page(pages.trySign, pages.csp.trySign);
  if (path === "/try/verify" && pages.tryVerify && pages.csp.tryVerify) return page(pages.tryVerify, pages.csp.tryVerify);
  if (path === "/lab") return page(pages.lab, pages.csp.lab);
  // Metal is now Alta (14 Nov): the page is at /alta; /metal answers 301 to it (pages.moved, above).
  if (path === "/alta") return page(pages.metal, pages.csp.metal);
  if (path === "/visa" && pages.visa) return page(pages.visa, pages.csp.visa);
  if (path === "/airwallex" && pages.airwallex && pages.csp.airwallex) return page(pages.airwallex, pages.csp.airwallex);
  if (path === "/airwallex/calls" && pages.awxCalls && pages.csp.awxCalls) return page(pages.awxCalls, pages.csp.awxCalls);
  if (path === "/partners/airwallex" && pages.partnersAirwallex && pages.csp.partnersAirwallex) return page(pages.partnersAirwallex, pages.csp.partnersAirwallex);
  if (path === "/claude" && pages.claude && pages.csp.claude) return page(pages.claude, pages.csp.claude);
  if (path === "/security" && pages.security && pages.csp.security) return page(pages.security, pages.csp.security);
  if (path === "/docs" && pages.docs && pages.csp.docs) return page(pages.docs, pages.csp.docs);
  if (path === "/privacy" && pages.privacy && pages.csp.privacy) return page(pages.privacy, pages.csp.privacy);
  if (path === "/business" && pages.business && pages.csp.business) return page(pages.business, pages.csp.business);
  if (path === "/one-pager" && pages.onePager && pages.csp.onePager) return page(pages.onePager, pages.csp.onePager);
  if (path === "/connections" && pages.connections && pages.csp.connections) return page(pages.connections, pages.csp.connections);
  if (path === "/faq" && pages.faq && pages.csp.faq) return page(pages.faq, pages.csp.faq);
  if (path === "/nl/faq" && pages.faqNl && pages.csp.faqNl) return page(pages.faqNl, pages.csp.faqNl);
  if (path === "/pilot-scope" && pages.pilotScope && pages.csp.pilotScope) return page(pages.pilotScope, pages.csp.pilotScope);
  if (path === "/press" && pages.press && pages.csp.press) return page(pages.press, pages.csp.press);
  if (path === "/bank-check" && pages.bankCheck && pages.csp.bankCheck) return page(pages.bankCheck, pages.csp.bankCheck);
  if (path === "/nl/pers" && pages.nlPress && pages.csp.nlPress) return page(pages.nlPress, pages.csp.nlPress);
  if (path === "/fraud-test" && pages.fraudTest && pages.csp.fraudTest) return page(pages.fraudTest, pages.csp.fraudTest);
  if (path === "/about" && pages.about && pages.csp.about) return page(pages.about, pages.csp.about);
  if (path === "/nl/over-ons" && pages.aboutNl && pages.csp.aboutNl) return page(pages.aboutNl, pages.csp.aboutNl);
  if (path === "/trust" && pages.trust && pages.csp.trust) return page(pages.trust, pages.csp.trust);
  // The legal pages (src/redesign/legal.ts, src/lib/legalEntity.ts LEGAL_ROUTES): the agreements only with a legal
  // entity; without one, not ours (404).
  const legalRoute = pages.legal ? legalRouteFor(path, !!entity) : null;
  const legalEntry = legalRoute && pages.legal && Object.hasOwn(pages.legal, legalRoute.key) ? pages.legal[legalRoute.key] : undefined;
  if (legalEntry) return page(legalEntry.page, legalEntry.csp);
  if (path === "/nl" && pages.nl && pages.csp.nl) return page(pages.nl, pages.csp.nl);
  // IndexNow's key file (src/lib/indexNow.ts): the key, public by design, at the host's root; only its exact shape.
  if (pages.indexNowKey && /^[0-9a-f]{32}$/.test(pages.indexNowKey) && path === `/${pages.indexNowKey}.txt`) return new Response(pages.indexNowKey, { headers: { ...COMMON_HEADERS, "content-type": "text/plain; charset=utf-8" } });
  // The answer pages (src/redesign/answers.ts): only the slugs the build carries.
  const answer = answerKeyOf(path);
  if (answer && pages.answers && Object.hasOwn(pages.answers, answer)) return page(pages.answers[answer]!.page, pages.answers[answer]!.csp);
  if (path === "/status" && pages.status && pages.csp.status) return page(pages.status, pages.csp.status);
  if (path === "/t0" && pages.t0 && pages.csp.t0) return page(pages.t0, pages.csp.t0);
  if (path === "/books" && pages.books && pages.csp.books) return page(pages.books, pages.csp.books);
  if (path === "/metal/report" && pages.metalReport) return page(pages.metalReport, pages.csp.metalReport);
  // The approval and enrolment pages may use Secure Payment Confirmation (APPROVAL_PERMISSIONS_POLICY); their CSP is unchanged.
  if (path.startsWith("/approve/") && PROPOSAL_ID.test(path.slice("/approve/".length))) return spcPage(page(pages.approve, pages.csp.approve));
  if (path === "/enrol") return spcPage(page(pages.enrol, pages.csp.enrol));
  if (path === "/policy") return page(pages.policy, pages.csp.policy);
  if (path === "/llms.txt" && pages.llms) return new Response(pages.llms, { headers: { ...COMMON_HEADERS, "content-type": "text/plain; charset=utf-8" } });
  // For AI assistants and buying agents (12 Dec 2026): the guide, the A2A card, the pilot offer, the checkable facts,
  // llms-full.txt, and the fit check (fixed rules on the query, parsed with zod; nothing stored).
  const ag = pages.agentGuide;
  if (ag) {
    // Public files any origin may read (no credentials): JSON by default; the server card and the SKILL.md files name their own type.
    const json = (b: string, status = 200, type = "application/json; charset=utf-8") => new Response(b, { status, headers: { ...COMMON_HEADERS, "content-type": type, ...ANY_ORIGIN } });
    if (path === "/for-agents") return page(ag.page, ag.csp);
    if (path === "/.well-known/agent-card.json" || path === "/.well-known/agent.json") return json(ag.card);
    if (path === "/.well-known/mcp.json" && ag.mcp) return json(ag.mcp);
    // 21 Dec 2026 (Cloudflare Agent Readiness): the MCP Server Card (SEP-2127) and the Agent Skills index (v0.2.0) with its SKILL.md files.
    if (path === "/.well-known/mcp/server-card.json" && ag.serverCard) return json(ag.serverCard, 200, "application/mcp-server-card+json");
    if (path === "/.well-known/agent-skills/index.json" && ag.skills) return json(ag.skills.index);
    // The AI Catalog (ARD 1.0, AI Catalog 0.9; src/lib/aiCatalog.ts): the cards, the skills, the API catalog, /auth.md and x402's OpenAPI in one list.
    if (path === AI_CATALOG_PATH && ag.aiCatalog) return json(ag.aiCatalog, 200, AI_CATALOG_TYPE);
    const skill = /^\/\.well-known\/agent-skills\/([a-z0-9-]{1,64})\/SKILL\.md$/.exec(path)?.[1];
    if (skill && ag.skills && Object.hasOwn(ag.skills.files, skill)) return json(ag.skills.files[skill]!, 200, "text/markdown; charset=utf-8");
    if (path === "/pilot.json") return json(ag.pilot);
    if (path === "/facts.json") return json(ag.facts);
    if (path === "/llms-full.txt" && ag.llmsFull) return new Response(ag.llmsFull, { headers: { ...COMMON_HEADERS, "content-type": "text/plain; charset=utf-8" } });
    if (path === "/for-agents/fit") { const r = fitFromQuery(url.searchParams, SITE_URL); return json(JSON.stringify(r.body, null, 2), r.status); }
    // The dry run (site v2): would this payment pass under Purser Cloud's default rules, who acts first and why. Nothing is paid.
    if (path === "/for-agents/simulate") { const r = simulateFromQuery(url.searchParams); return json(JSON.stringify(r.body, null, 2), r.status); }
    const file = /^\/agents\/([a-z]+)\.json$/.exec(path)?.[1];
    if (file && ag.files && Object.hasOwn(ag.files, file)) return json(ag.files[file]!);
  }
  if (path === "/proof.json" && pages.proofJson) return new Response(pages.proofJson, { headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8" } });
  if (path === "/receipt-sample.json" && pages.receiptSample) return new Response(pages.receiptSample, { headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8" } });
  // The sample proof bundles, for a visitor with no file of their own to drop on /verify. Only the names the build carries.
  const sample = path.startsWith("/verify/samples/") ? path.slice("/verify/samples/".length) : "";
  if (sample && pages.proofSamples && Object.hasOwn(pages.proofSamples, sample)) return new Response(pages.proofSamples[sample]!, { headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="${sample}"` } });
  if (path === "/t0-readback.json" && pages.t0Readback) return new Response(pages.t0Readback, { headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="t0-readback.json"' } });
  if (path === "/assets/approve.js") return new Response(pages.client, { headers: { ...COMMON_HEADERS, "content-type": "text/javascript; charset=utf-8" } });
  if (path === "/assets/inter.woff2") {
    return new Response(Uint8Array.from(atob(pages.font), (c) => c.charCodeAt(0)), {
      headers: { ...COMMON_HEADERS, "content-type": "font/woff2", "cache-control": cacheFor(path) },
    });
  }
  // Purser's icons at the root too (/favicon.ico, /favicon.svg, /apple-touch-icon.png, /icon.png): a page with no icon
  // link, a home-screen shortcut, and /try (Purser Cloud's page, served here through the binding, which links them at the
  // root) all get the header's mark.
  const imageName = ROOT_ICONS.includes(path) ? path.slice(1) : path.startsWith("/assets/") ? path.slice("/assets/".length) : "";
  if (imageName && Object.hasOwn(pages.images, imageName)) {
    const img = pages.images[imageName]!;
    const r = new Response(Uint8Array.from(atob(img.data), (c) => c.charCodeAt(0)), {
      headers: { ...COMMON_HEADERS, "content-type": img.type, "cache-control": cacheFor(path) },
    });
    if (INDEXABLE_IMAGES.has(path)) r.headers.delete("x-robots-tag");
    return r;
  }
  if (path === "/assets/approve.css") return new Response(pages.css, { headers: { ...COMMON_HEADERS, "content-type": "text/css; charset=utf-8" } });
  // /mcp and /connect are Purser Cloud's (the MCP server and the connect settings), not this site's: someone who tries
  // them here is sent to the docs' "Connect your AI" card, which names the server's address (review, 13 Nov).
  if (CONNECT_PATHS.has(path)) return new Response(null, { status: 302, headers: { ...COMMON_HEADERS, location: CONNECT_DOCS } });
  // A link pasted with the sentence's full stop or comma on it ("…/judge." in a form, jury review, 7 Nov, #18) goes to
  // the same path without it, its query kept. A trailing slash too (24 Dec 2026: /home/ was a 404), answered 301 so a
  // search engine keeps one address. The page itself is then answered as usual.
  // Never off the site (code review, 13 Nov): "//evil.com." trimmed is "//evil.com", which a browser reads as another
  // host; the new address must be this site's own path. A machine's address (/api, however it is written) is never moved.
  const trimmed = path.replace(/[.,/]+$/, "") || "/";
  if (trimmed !== path && !/^\/+api(?:\/|$)/i.test(path) && trimmed.startsWith("/") && !/^[/\\]{2}/.test(trimmed)) {
    const here = new URL(req.url), to = new URL(trimmed + here.search, here);
    if (to.origin === here.origin && to.pathname === trimmed) return new Response(null, { status: path.endsWith("/") ? 301 : 302, headers: { ...COMMON_HEADERS, location: trimmed + here.search } });
  }
  return null;
}

/**
 * The one place core.ts allows any origin (test/zap-rules.test.ts pins it): the public files for AI agents, the same for
 * every visitor, no session, never with credentials allowed. The agent guide's JSON (the AI Catalog too), the API catalog, /auth.md.
 */
const ANY_ORIGIN = { "access-control-allow-origin": "*" } as const;

/** Paths someone may try on this site for Purser Cloud's MCP server or its connect page, and where they go. */
export const CONNECT_PATHS: ReadonlySet<string> = new Set(["/mcp", "/connect"]);
export const CONNECT_DOCS = "/docs#connect-ai";

/** Any other address: the clean 404 page when the bundle has one, else plain text. */
export function notFoundResponse(pages: Pages, build: { sha?: string | null; legalEntity?: string | null; now?: Date | null } = {}): Response {
  if (pages.notFound && pages.csp.notFound) return new Response(stampYear(fillLegal(stampCommit(pages.notFound, build.sha ?? null), parseLegalEntity(build.legalEntity)), build.now ?? null), { status: 404, headers: { ...PAGE_HEADERS, "content-security-policy": pages.csp.notFound } });
  return new Response("not found", { status: 404, headers: { ...COMMON_HEADERS, "content-type": "text/plain; charset=utf-8" } });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The viewer key the runner derives in src/relay/config.ts viewKey(): HMAC-SHA256(relay token, "kit11 view v1"), 32 hex. */
async function viewKeyOf(token: string): Promise<string> {
  return (await hmacHex(token, "kit11 view v1")).slice(0, 32);
}

/** D20: the Monday (UTC) that starts d's ISO week, as YYYY-MM-DD. */
export function isoWeekStart(d: Date): string {
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}

/** D20: with MFA on, the viewer key expires: HMAC-SHA256(relay token, "kit11 view v2 <week>"), 32 hex; the runner prints this week's. */
export async function viewKeyForWeek(token: string, d: Date): Promise<string> {
  return (await hmacHex(token, `kit11 view v2 ${isoWeekStart(d)}`)).slice(0, 32);
}

const SESSION_MS = 12 * 3600 * 1000;
/**
 * The passkey session's cookie (ASVS V3.4.4): the __Host- prefix makes a browser take it only when it is Secure, has
 * Path=/ and no Domain, so no other host (a sibling under workers.dev included) can set or shadow it. Until 19 Nov it was
 * kit11_session with Path=/api; a browser still holding that one is simply asked to sign in again.
 */
export const SESSION_COOKIE = "__Host-kit11_session";
const SESSION_CHALLENGE_MS = 2 * 60 * 1000;
const randomB64u = secureRandomB64u;

/** Compares secrets through their digests, in constant time. */
export async function sameSecret(given: string, expected: string): Promise<boolean> {
  if (!expected) return false;
  const [a, b] = await Promise.all([sha256Hex(given), sha256Hex(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function ticketId(): string {
  return secureRandomB64u(16);
}


/** application/json, with any parameters (a charset), in any case: the only type a JSON body is taken with (ASVS V13.1.5). */
export const isJsonType = (v: string | null): boolean => /^application\/json\s*(?:;|$)/i.test((v ?? "").trim());
/** Every JSON post (the runner's sync and the phone's posts) without that type: 415, after the token or origin check and before a byte is read. The webhook is Airwallex's own, checked by its signature. */
const UNSUPPORTED = "send the body as JSON with Content-Type: application/json";

/** Reads a body up to a limit. Null means too large; undefined means not JSON. */
async function readJson(req: Request, limit: number): Promise<{ text: string; value: unknown } | null | undefined> {
  const text = await cappedText(req, limit);
  if (text === null) return null;
  try {
    return { text, value: JSON.parse(text) as unknown };
  } catch {
    return undefined;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function b64urlToBytes(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function hexToB64url(hex: string): string {
  const bytes = hex.match(/../g)!.map((h) => parseInt(h, 16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Whether the browser said it signed exactly this challenge on this site (WebAuthn clientDataJSON): the approval
 * challenge of a hash (SHA-256("purser/approve/v1" ‖ hash), 30 Nov), or an owners_execute's raw on-chain digest. Not a
 * signature check (the runner does that); it keeps junk made from public data out of the queue. `payment`: an approval may
 * also be one the browser confirmed through Secure Payment Confirmation (type "payment.get"; the runner checks that the
 * browser showed the signed terms' payee and amount, src/passkey/spc.ts); a rejection, a removal or a policy change never.
 */
function signedFor(clientDataJSON: unknown, challenge: string, origin: string, payment = false): boolean {
  if (typeof clientDataJSON !== "string") return false;
  const sent = b64urlToBytes(clientDataJSON);
  const c = sent && readClientData(sent);
  return c !== null && (c.type === "webauthn.get" || (payment && c.type === "payment.get")) && c.challenge === challenge && c.origin === origin && !isFramed(c);
}

/**
 * What an approval signs: the approval challenge of the terms hash, or for an owners_execute the on-chain digest in its
 * terms as is (the contract checks it so; null if none).
 */
async function approvalChallenge(p: { kind?: string; canonical?: string; terms_sha256: string }): Promise<string | null> {
  if (p.kind !== "owners_execute") return approvalChallengeOf(p.terms_sha256);
  try {
    const d = (JSON.parse(p.canonical ?? "") as Record<string, unknown>).onchain_digest;
    return typeof d === "string" && /^0x[0-9a-f]{64}$/.test(d) ? hexToB64url(d.slice(2)) : null;
  } catch {
    return null;
  }
}

/** The rate-limit key: an IPv4 address as is, an IPv6 address by its /64 (one subscriber gets a whole /64). */
export function rateKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

interface StoredState {
  generated_at: string;
  snapshot: Record<string, unknown>;
  approvals: {
    proposals: { proposal_id: string; terms_sha256: string; expires_at: string; kind?: string; canonical?: string }[];
    names: Record<string, string>;
    passkey: { rp_id: string; credentials: { id: string; label: string; enrolled_at: string; public_key?: PublicKeyXY; synced?: true }[]; device_bound?: true };
    /** How far the runner's audit log was when it made this state. */
    ledger_seq?: number;
  };
  enrolment: null | { window_id: string; challenge: string; user_id: string; user_name: string; code_mac: string; rp_id: string; expires_at: string; es256_only?: boolean };
}

/** What /try/sign's live agents spent, of the budget of the day and of the calendar month (./trySign.ts spentToday). */
export interface LiveAgentsSpend { usd: number; budget_usd: number; month_usd: number; month_budget_usd: number }

export class Relay {
  private readonly now: () => Date;
  /** The live Airwallex events feed (./awxEvents.ts): four fields of each verified webhook, the last 50. */
  private readonly events: AwxEventFeed;

  /** liveRun: a live run is declared (the Worker's LIVE_RUN variable), so /health keeps the alarm however long the runner is silent. */
  /**
   * runnerExpected: whether a runner is expected to sync at all (the Worker's RUNNER_EXPECTED variable, off there by
   * default since the demo runner retired on 14 Nov 2026). Absent here it is true, the relay's behaviour before. False,
   * and no live run declared: /health and /health/live answer retiredHealth (src/ops/publicHealth.ts), where the
   * runner's silence is no alarm and security.ok decides.
   */
  /**
   * liveAgents: /try/sign's spend on live agents today, read from its own instance ("try-sign", worker/src/index.ts),
   * where its table is; absent, /health says nothing about it.
   */
  /** The security log's alarm rules (src/lib/securityEvents.ts), from the Worker's SECURITY_ALARMS var or the defaults. */
  private readonly alarmRules: AlarmRule[];
  /** Requests whose sync carried a newly reported tamper alarm (their security event is tamper.alarm). */
  private readonly tampered = new WeakSet<Request>();
  /** Requests that carried the viewer key: their refusals are never under the cap on what strangers can write. */
  private readonly viewers = new WeakSet<Request>();

  /**
   * push: Web Push to the CFO's phone (./webPush.ts), when the Worker has its VAPID secrets: the public key, and a sender
   * that holds the private key (the relay never does). Absent, the push routes answer 404 and nothing is sent.
   */
  constructor(private readonly sql: Sql, private readonly opts: { relayToken: string; /** P04-022: the next token while it is being rotated in: a sync under either is taken. */ relayTokenNext?: string; webhookSecret?: string; /** P04-022: the next one while a new subscription takes over: an event signed with either is taken. */ webhookSecretNext?: string; cardAskSecretNext?: string; /** Airwallex's own shared secret for card questions (./cardAsk.ts); absent, each is answered 503 and Airwallex declines. */ cardAskSecret?: string; cardAskWaitMs?: number; now?: () => Date; mfa?: boolean; liveRun?: boolean; runnerExpected?: boolean; liveAgents?: () => Promise<LiveAgentsSpend | null>; securityAlarms?: string; push?: { publicKey: string; send: PushSend }; build?: { sha: string | null; built_at: string | null } }) {
    this.now = opts.now ?? (() => new Date());
    this.asks = new CardAsks(opts.cardAskWaitMs);
    this.alarmRules = alarmRules(opts.securityAlarms);
    this.sql.exec("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS inbox (
      ticket TEXT PRIMARY KEY, kind TEXT NOT NULL, proposal_id TEXT, window_id TEXT, body TEXT NOT NULL,
      received_at TEXT NOT NULL, status TEXT NOT NULL, message TEXT, updated_at TEXT NOT NULL)`);
    this.sql.exec("CREATE TABLE IF NOT EXISTS hits (ip TEXT NOT NULL, at INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS relay_nonces (nonce TEXT PRIMARY KEY, at INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS hooks (id TEXT PRIMARY KEY, ts TEXT NOT NULL, signature TEXT NOT NULL, body TEXT NOT NULL, received_at TEXT NOT NULL)");
    // D20: passkey sessions (stored hashed), their one-time challenges, and each credential's last signature counter.
    this.sql.exec("CREATE TABLE IF NOT EXISTS sessions (id_hash TEXT PRIMARY KEY, credential TEXT NOT NULL, expires INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS session_challenges (challenge TEXT PRIMARY KEY, expires INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS cred_counters (credential TEXT PRIMARY KEY, counter INTEGER NOT NULL)");
    // Web Push: the phones that asked to be told (at most MAX_PUSH_SUBS), and the proposals they were already told about.
    this.sql.exec("CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS push_told (proposal_id TEXT PRIMARY KEY, at TEXT NOT NULL)");
    this.events = new AwxEventFeed(this.sql);
    // The security event log (ASVS V7.1.3, V7.2.1, V7.2.2): append-only in the database itself, kept 90 days at least.
    this.sql.exec("CREATE TABLE IF NOT EXISTS sec_log (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, ip TEXT NOT NULL, route TEXT NOT NULL, status INTEGER NOT NULL, detail_json TEXT NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS sec_log_by_kind ON sec_log (kind, at)");
    this.sql.exec("CREATE TRIGGER IF NOT EXISTS sec_log_no_update BEFORE UPDATE ON sec_log BEGIN SELECT RAISE(ABORT, 'sec_log is append-only'); END");
    this.sql.exec(`CREATE TRIGGER IF NOT EXISTS sec_log_keep BEFORE DELETE ON sec_log WHEN OLD.at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${SEC_LOG_KEEP_DAYS} days') BEGIN SELECT RAISE(ABORT, 'sec_log rows are kept 90 days'); END`);
    this.sql.exec("CREATE TABLE IF NOT EXISTS sec_counts (rule TEXT NOT NULL, win INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (rule, win))");
  }

  /**
   * One security event: a row in sec_log (at most SEC_LOG_ROWS_PER_MINUTE per kind and network a minute; past it only
   * counted) and a JSON log line; an alarm when it brings a rule to its threshold in the rule's window. The address is
   * cut to its network; the detail keeps short plain values and never a secret (src/lib/securityEvents.ts).
   */
  private securityEvent(kind: SecurityKind, req: Request, route: string, status: number, detail: Record<string, unknown> = {}): void {
    const now = this.now();
    const iso = now.toISOString();
    const ip = truncatedIp(req.headers.get("cf-connecting-ip"));
    const d = cleanDetail(detail);
    const warn = kind.endsWith("failure") || kind === "access.denied" || kind === "rate.limited";
    (kind === "tamper.alarm" ? console.error : warn ? console.warn : console.log)(JSON.stringify({ ts: iso, level: kind === "tamper.alarm" ? "error" : warn ? "warn" : "info", event: `security.${kind}`, ip, route, status, ...d }));
    // The first event of a day tells what the day before left out and prunes: no runner need sync for it.
    try { if (this.countRow("pruned", windowStart(now, 86_400)) === 1) this.pruneSecurityLog(); } catch (e) {
      console.error(JSON.stringify({ ts: iso, level: "error", event: "security_log_prune_failed", error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
    }
    try {
      const stranger = STRANGER_KINDS.has(kind) && !this.viewers.has(req);
      if (stranger ? this.strangerRow(kind, ip, route, now) : this.countRow(`rows-minute:${kind}:${ip}`, windowStart(now, 60)) <= SEC_LOG_ROWS_PER_MINUTE) this.sql.exec("INSERT INTO sec_log (at, kind, ip, route, status, detail_json) VALUES (?, ?, ?, ?, ?, ?)", iso, kind, ip, route, status, JSON.stringify(d));
      this.countAlarms(kind, now, route);
    } catch (e) {
      console.error(JSON.stringify({ ts: iso, level: "error", event: "security_log_failed", kind, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
    }
  }

  /** An event that no request to this instance brought (./decoyDesk.ts): `ip` an address or its network's first. */
  note(kind: SecurityKind, ip: string, route: string, status: number, detail: Record<string, unknown>): void {
    this.securityEvent(kind, new Request("https://relay.internal/", { headers: { "cf-connecting-ip": ip } }), route, status, detail);
  }

  /** Whether an event anyone can cause still gets its row (src/lib/securityEvents.ts STRANGER_KINDS); past the cap it is counted. */
  private strangerRow(kind: SecurityKind, ip: string, route: string, now: Date): boolean {
    const hour = windowStart(now, 3600), day = windowStart(now, 86_400), seen = `rows-seen:${kind}:${ip}`;
    const used = (rule: string, win: number) => (this.sql.exec("SELECT n FROM sec_counts WHERE rule = ? AND win = ?", rule, win).toArray() as { n: number }[])[0]?.n ?? 0;
    let row: boolean;
    if (used(`rows:${kind}`, hour) < STRANGER_SHARED_PER_HOUR && used(`rows-day:${kind}`, day) < STRANGER_SHARED_PER_DAY) {
      // Its network's count goes first, so one network cannot use up what is shared.
      row = this.countRow(`rows:${kind}:${ip}`, hour) <= STRANGER_NETWORK_ROWS_PER_HOUR;
      if (row) { this.countRow(`rows:${kind}`, hour); this.countRow(`rows-day:${kind}`, day); }
    } else {
      // The shared rows are used up: an alarm says so, and a network without a row that day still gets one of those kept.
      row = !used(seen, day) && this.countRow(`rows-kept:${kind}`, hour) <= STRANGER_RESERVED_PER_HOUR;
      this.countAlarms("log.suppressed", now, route, kind);
    }
    if (row) { this.countRow(seen, day); return true; }
    if (this.countRow(`dropped:${kind}`, day + 86_400) === 1) this.suppressedRow(now, { of: kind, from: now.toISOString() });
    return false;
  }

  /** Counts an event toward its alarms; `of`: the kind whose rows are left out, counted apart from the others. */
  private countAlarms(kind: SecurityKind, now: Date, route: string, of = ""): void {
    const iso = now.toISOString();
    for (const rule of this.alarmRules.filter((r) => r.kinds.includes(kind))) {
      const win = windowStart(now, rule.windowSec);
      if (this.countRow(`${rule.name}${of && `:${of}`}`, win) !== rule.threshold) continue;
      const alarm = { rule: rule.name, threshold: rule.threshold, window_sec: rule.windowSec, window_start: new Date(win * 1000).toISOString(), ...(of ? { of } : {}) };
      console.error(JSON.stringify({ ts: iso, level: "error", event: "security.alarm", ...alarm }));
      this.sql.exec("INSERT INTO sec_log (at, kind, ip, route, status, detail_json) VALUES (?, 'alarm.raised', 'unknown', ?, 0, ?)", iso, route, JSON.stringify(alarm));
    }
  }

  private countRow(rule: string, win: number): number {
    return (this.sql.exec("INSERT INTO sec_counts (rule, win, n) VALUES (?, ?, 1) ON CONFLICT(rule, win) DO UPDATE SET n = n + 1 RETURNING n", rule, win).toArray() as [{ n: number }])[0].n;
  }

  private suppressedRow(now: Date, detail: Record<string, string | number>): void {
    this.sql.exec("INSERT INTO sec_log (at, kind, ip, route, status, detail_json) VALUES (?, 'log.suppressed', 'unknown', '', 0, ?)", now.toISOString(), JSON.stringify(detail));
  }

  /** Alarms raised in the last 24 hours, in all and per rule: /api/security (viewer key); /health says only none or some. */
  private securityAlarms(): { alarms_24h: number; rules: Record<string, number> } {
    const since = new Date(this.now().getTime() - 86_400_000).toISOString();
    const rows = this.sql.exec("SELECT detail_json FROM sec_log WHERE kind = 'alarm.raised' AND at > ? ORDER BY seq", since).toArray() as { detail_json: string }[];
    const rules: Record<string, number> = {};
    for (const r of rows) { const name = String((JSON.parse(r.detail_json) as { rule?: string }).rule ?? "unknown"); rules[name] = (rules[name] ?? 0) + 1; }
    return { alarms_24h: rows.length, rules };
  }

  /** Rows past their 90 days go, and the counters of old windows (on the day's first event and each sync; the trigger refuses younger rows). */
  private pruneSecurityLog(): void {
    const now = this.now().getTime();
    // How many rows were left out on a day that is over: one row for each kind.
    for (const r of this.sql.exec("DELETE FROM sec_counts WHERE rule LIKE 'dropped:%' AND win <= ? RETURNING rule, win, n", Math.floor(now / 1000)).toArray() as { rule: string; win: number; n: number }[]) {
      this.suppressedRow(new Date(now), { of: r.rule.slice("dropped:".length), day: new Date((r.win - 86_400) * 1000).toISOString().slice(0, 10), suppressed: r.n });
    }
    this.sql.exec("DELETE FROM sec_log WHERE at < ?", new Date(now - (SEC_LOG_KEEP_DAYS + 1) * 86_400_000).toISOString());
    this.sql.exec("DELETE FROM sec_counts WHERE win < ?", Math.floor(now / 1000) - 2 * 86_400);
  }

  /** The viewer key: the fixed one, or with MFA on this week's or last week's (it expires). */
  private async viewerOk(given: string): Promise<boolean> {
    if (!this.opts.mfa) return sameSecret(given, await viewKeyOf(this.opts.relayToken));
    const now = this.now();
    return (await sameSecret(given, await viewKeyForWeek(this.opts.relayToken, now)))
      || sameSecret(given, await viewKeyForWeek(this.opts.relayToken, new Date(now.getTime() - 7 * 864e5)));
  }

  /** A live passkey session: the cookie's hash is stored, unexpired, and its passkey is still enrolled. */
  private async sessionOk(req: Request): Promise<boolean> {
    const m = /(?:^|;\s*)__Host-kit11_session=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.get("cookie") ?? "");
    if (!m) return false;
    const rows = this.sql.exec("SELECT credential, expires FROM sessions WHERE id_hash = ?", await sha256Hex(m[1]!)).toArray() as { credential: string; expires: number }[];
    const row = rows[0];
    if (!row || row.expires <= this.now().getTime()) return false;
    return (this.state()?.approvals.passkey.credentials ?? []).some((c) => c.id === row.credential);
  }

  private sessionOptions(): Response {
    const now = this.now().getTime();
    this.sql.exec("DELETE FROM session_challenges WHERE expires <= ?", now);
    const challenge = randomB64u(32);
    this.sql.exec("INSERT INTO session_challenges (challenge, expires) VALUES (?, ?)", challenge, now + SESSION_CHALLENGE_MS);
    const s = this.state();
    return json(200, { challenge, rp_id: s?.approvals.passkey.rp_id ?? null, allow: (s?.approvals.passkey.credentials ?? []).map((c) => c.id), timeout_ms: SESSION_CHALLENGE_MS });
  }

  private async openSession(req: Request, origin: string): Promise<Response> {
    const body = await readJson(req, 16_384);
    if (!body || !isObject(body.value)) return error(400, "malformed sign-in");
    const { challenge, credential } = body.value as { challenge?: unknown; credential?: unknown };
    if (typeof challenge !== "string" || !isObject(credential) || typeof credential.id !== "string" || !isObject(credential.response)) return error(400, "malformed sign-in");
    const now = this.now().getTime();
    // One use only, whatever happens next: a replayed sign-in finds no challenge.
    const known = this.sql.exec("SELECT expires FROM session_challenges WHERE challenge = ?", challenge).toArray() as { expires: number }[];
    this.sql.exec("DELETE FROM session_challenges WHERE challenge = ?", challenge);
    if (!known[0] || known[0].expires <= now) { this.countFailure(req); return error(401, "this sign-in has expired or was used; start again"); }
    const s = this.state();
    const cred = s?.approvals.passkey.credentials.find((c) => c.id === credential.id);
    if (!s || !cred) return error(403, "this passkey is not enrolled");
    if (!cred.public_key) return error(403, "this relay has no public key for that passkey: the runner needs KIT11_MFA=on, and sign-in takes an ES256 passkey (phones and most security keys; enrol one if this is an RSA key)");
    const r = credential.response as Record<string, unknown>;
    const last = (this.sql.exec("SELECT counter FROM cred_counters WHERE credential = ?", cred.id).toArray() as { counter: number }[])[0]?.counter ?? 0;
    // The passkey signed SHA-256("purser/signin/v1" ‖ nonce), which the page derives itself (30 Nov): never the nonce
    // as is, so no sign-in is an approval, and no approval (whose challenge carries the approval tag) is a sign-in.
    let expected: string;
    try { expected = await signInChallengeOf(challenge); } catch { this.countFailure(req); return error(400, "malformed sign-in"); }
    const v = await verifyAssertion({ authenticatorData: String(r.authenticatorData ?? ""), clientDataJSON: String(r.clientDataJSON ?? ""), signature: String(r.signature ?? "") }, cred.public_key, { challenge: expected, origin, rpId: s.approvals.passkey.rp_id, lastCounter: last, deviceBound: s.approvals.passkey.device_bound === true });
    if (!v.ok) { this.countFailure(req); return error(401, `the passkey sign-in did not verify (${v.why})`); }
    // A key enrolled as synced stays one, whatever its flag says now (src/policy/deviceBound.ts).
    if (s.approvals.passkey.device_bound === true && cred.synced) { this.countFailure(req); return error(401, "the passkey sign-in did not verify (backup eligible)"); }
    // Read the counter again after the awaits above: another sign-in may have stored a higher one meanwhile. The read
    // and the write below run with no await between them, so nothing interleaves (security review, 1 Nov).
    const latest = (this.sql.exec("SELECT counter FROM cred_counters WHERE credential = ?", cred.id).toArray() as { counter: number }[])[0]?.counter ?? 0;
    if ((v.counter !== 0 || latest !== 0) && v.counter <= latest) { this.countFailure(req); return error(401, "the passkey sign-in did not verify (counter)"); }
    this.sql.exec("INSERT INTO cred_counters (credential, counter) VALUES (?, ?) ON CONFLICT(credential) DO UPDATE SET counter = excluded.counter", cred.id, v.counter);
    this.sql.exec("DELETE FROM sessions WHERE expires <= ?", now);
    const id = randomB64u(32);
    this.sql.exec("INSERT INTO sessions (id_hash, credential, expires) VALUES (?, ?, ?)", await sha256Hex(id), cred.id, now + SESSION_MS);
    return new Response(JSON.stringify({ signed_in: true, label: cred.label, expires_at: new Date(now + SESSION_MS).toISOString() }), {
      status: 200,
      headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="api.json"', "set-cookie": `${SESSION_COOKIE}=${id}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}` },
    });
  }

  private get(k: string): string | null {
    const rows = this.sql.exec("SELECT v FROM kv WHERE k = ?", k).toArray() as { v: string }[];
    return rows[0]?.v ?? null;
  }

  private put(k: string, v: string): void {
    this.sql.exec("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, v);
  }

  private state(): StoredState | null {
    const s = this.get("state");
    return s ? (JSON.parse(s) as StoredState) : null;
  }

  /**
   * /try/sign's live agents: USD spent of the budget of the day and of the month, from its own instance (code review, 13 Nov: its table
   * is in the "try-sign" instance, never in the relay's), or null when it cannot say.
   */
  private async liveAgentsToday(): Promise<LiveAgentsSpend | null> {
    try {
      return (await this.opts.liveAgents?.()) ?? null;
    } catch {
      return null;
    }
  }

  private relayInfo(state: StoredState) {
    const synced = this.get("synced_at") ?? state.generated_at;
    return { synced_at: synced, generated_at: state.generated_at, age_ms: Math.max(0, this.now().getTime() - Date.parse(synced)) };
  }

  /** Counts this request against its address (in its own bucket: D20 sign-ins have theirs); true while under the limit. */
  private underRateLimit(req: Request, bucket = ""): boolean {
    const ip = bucket + rateKey(req.headers.get("cf-connecting-ip") ?? "unknown");
    const now = this.now().getTime();
    this.sql.exec("DELETE FROM hits WHERE at <= ?", now - RATE_WINDOW_MS);
    const [{ n }] = this.sql.exec("SELECT COUNT(*) AS n FROM hits WHERE ip = ?", ip).toArray() as [{ n: number }];
    if (n >= RATE_MAX) return false;
    this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", ip, now);
    return true;
  }

  private failKey(req: Request): string {
    return `fail:${rateKey(req.headers.get("cf-connecting-ip") ?? "unknown")}`;
  }

  /** True once this address has failed the viewer key or a webhook signature FAILS_MAX times in the window (HF1). */
  private failedTooOften(req: Request): boolean {
    this.sql.exec("DELETE FROM hits WHERE at <= ?", this.now().getTime() - RATE_WINDOW_MS);
    const [{ n }] = this.sql.exec("SELECT COUNT(*) AS n FROM hits WHERE ip = ?", this.failKey(req)).toArray() as [{ n: number }];
    return n >= FAILS_MAX;
  }

  private countFailure(req: Request): void {
    this.sql.exec("INSERT INTO hits (ip, at) VALUES (?, ?)", this.failKey(req), this.now().getTime());
  }

  /**
   * Every request, then its security event when it is one (ASVS V7.2.1, V7.2.2): decided here from the path and the
   * status, so no refusal deep in a handler goes unlogged. 401: auth.failure (a passkey route: passkey.failure; the
   * webhook: webhook.signature_failure). 403: access.denied (a passkey route: passkey.failure). 429: rate.limited. A
   * signature refused as not for these terms (400 on a passkey route): passkey.failure. Successes: a passkey sign-in
   * (passkey.success), a policy change or policy text queued (policy.change), an enrolment queued (access.change), a
   * sync that newly reports tampered terms (tamper.alarm).
   */
  async fetch(req: Request): Promise<Response> {
    const res = await this.route(req);
    const path = new URL(req.url).pathname;
    if (!path.startsWith("/api/") && !HOOK_PATHS.includes(path)) return res;
    const kind = this.securityKindOf(req, path, res);
    if (!kind) return res;
    const detail: Record<string, unknown> = { method: req.method };
    if (res.status >= 400) { try { const b = await res.clone().json() as { error?: unknown }; if (typeof b.error === "string") detail.reason = b.error; } catch { /* not JSON */ } }
    if (kind === "passkey.failure" && res.status === 400 && !/signature|passkey/.test(String(detail.reason ?? ""))) return res;
    this.securityEvent(kind, req, `${req.method} ${loggedPath(path)}`.slice(0, 120), res.status, detail);
    return res;
  }

  private securityKindOf(req: Request, path: string, res: Response): SecurityKind | null {
    const passkeyRoute = path === "/api/session" || path === "/api/assertions" || path === "/api/policy" || path === "/api/enrol";
    if (this.tampered.has(req)) return "tamper.alarm";
    if (res.status === 401) return HOOK_PATHS.includes(path) ? "webhook.signature_failure" : path === "/api/session" ? "passkey.failure" : "auth.failure";
    if (res.status === 403) return passkeyRoute && path !== "/api/enrol" ? "passkey.failure" : "access.denied";
    if (res.status === 429) return "rate.limited";
    if (res.status === 400 && passkeyRoute) return "passkey.failure";
    if (res.status >= 200 && res.status < 300 && req.method === "POST") {
      if (path === "/api/session") return "passkey.success";
      if (path === "/api/policy" || path === "/api/policy-text") return "policy.change";
      if (path === "/api/enrol") return "access.change";
    }
    return null;
  }

  private async route(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const route = (method: string, p: string | RegExp) => (typeof p === "string" ? path === p : p.test(path)) && (req.method === method || (method === "GET" && req.method === "HEAD"));
    const known = [...API_PATHS, ...(this.opts.mfa ? SESSION_PATHS : [])];

    if (route("POST", "/api/runner/sync")) return this.sync(req);
    if (route("POST", RUNNER_CARD_PATH)) return this.cardTurn(req);
    // Monitoring (B7), alarm codes only; no amounts, names or ids (the details stay behind the viewer key).
    // /health/live is the alarm, for an uptime monitor and the CFO: 503 while anything is wrong or the runner has stopped
    // syncing. /health is what anyone sees: the same while a live run is expected (the runner synced in the last 30
    // minutes, or LIVE_RUN declares one); between live runs, 200 and "Recorded demo · the live runner runs during live runs".
    // With no runner expected at all (RUNNER_EXPECTED off: the demo runner retired on 14 Nov 2026), both say so and
    // answer 503 only on a security alarm (retiredHealth).
    if (route("GET", "/health") || route("GET", "/health/live")) {
      const state = this.state();
      const raw = state?.snapshot.health as Health | undefined;
      // A runner too old to send health is "unknown", never "ok".
      const ok = raw && typeof raw.at === "string" && Array.isArray(raw.alerts) ? raw : null;
      const info = state ? this.relayInfo(state) : null;
      const securityOk = this.securityAlarms().alarms_24h === 0;
      // No runner expected (RUNNER_EXPECTED off, no live run declared): its silence is no alarm, security.ok decides.
      const h = this.opts.runnerExpected === false && this.opts.liveRun !== true
        ? retiredHealth(ok, securityOk, info?.synced_at ?? null)
        : path === "/health/live" ? publicHealth(ok, info?.age_ms ?? null) : publicStatus(ok, info?.age_ms ?? null, { liveRun: this.opts.liveRun, lastSync: info?.synced_at ?? null });
      // Section 6 (Max, 7 Nov): today's spend on /try/sign's live agents, against its daily budget, on /health.
      const live = path === "/health" ? await this.liveAgentsToday() : null;
      // Whether a security alarm was raised in the last 24 hours, as one boolean (v1.7.0): counts per rule told anyone
      // how near a threshold their own attempts were. The counts are behind the viewer key (/api/security).
      // Which commit runs here and when it was built (scripts/deploy.ts stamps them; ASVS V1.14.4).
      const build = { sha: this.opts.build?.sha ?? null, built_at: this.opts.build?.built_at ?? null };
      return json(h.status, { ...h.body, ...(live ? { live_agents_today: live } : {}), build, security: { ok: securityOk } });
    }
    // The live Airwallex events feed: public, read-only, four fields of each verified webhook (./awxEvents.ts).
    if (path === AWX_EVENTS_PATH) {
      if (req.method !== "GET" && req.method !== "HEAD") return error(405, "method not allowed");
      const r = json(200, this.events.list(this.now(), !!this.opts.webhookSecret));
      r.headers.set("cache-control", "public, max-age=10");
      return r;
    }
    // Sent by another site's page from the browser of somebody here (28 Dec 2026): refused before a key or a signature is
    // read, and counted for nobody, or a stranger's page could use up this address's tries. No bank and no runner says so
    // of itself, and a tool that does is refused all the same.
    if ((HOOK_PATHS.includes(path) || path.startsWith("/api/")) && req.headers.get("sec-fetch-site") === "cross-site") return error(403, "this request came from another site");
    // An address that keeps failing the viewer key or the webhook signature is refused before either is checked,
    // so guessing is slowed and shows up (HF1). The runner's route has its own token and is not counted.
    if ((HOOK_PATHS.includes(path) || path.startsWith("/api/")) && this.failedTooOften(req)) {
      return error(429, "too many failed attempts from this address; wait ten minutes");
    }
    // Airwallex's webhooks: no viewer key (Airwallex has none), its own signature instead.
    if (path === "/hooks/airwallex") return req.method === "POST" ? this.hook(req) : error(405, "method not allowed");
    if (path === CARD_ASK_PATH) return req.method === "POST" ? this.cardAsk(req) : error(405, "method not allowed");
    // Everything else under /api/ is the CFO's: the dashboard data, the pending terms, the phone's submissions.
    // Without the viewer key (from the link the runner prints) it answers nothing (security review M2).
    if (path.startsWith("/api/") && !(await this.viewerOk(req.headers.get("x-kit11-view") ?? ""))) {
      if (req.headers.get("x-kit11-view")) this.countFailure(req); // none given: nothing was guessed
      return error(401, "this relay needs its viewer link: open the link from the runner once on this device");
    }
    if (path.startsWith("/api/")) this.viewers.add(req);
    if (route("GET", "/api/snapshot")) return this.snapshot();
    // The security alarms of the last 24 hours, in all and per rule (no address): the CFO's, behind the viewer key.
    if (route("GET", "/api/security")) return json(200, this.securityAlarms());
    if (route("GET", "/api/approvals")) return this.approvals(req);
    if (route("GET", /^\/api\/tickets\/[^/]+$/)) return this.ticket(path.slice("/api/tickets/".length));
    // Web Push: the public key the phone subscribes with; 404 when this relay has none (no VAPID secrets).
    if (route("GET", "/api/push/key")) return this.opts.push ? json(200, { public_key: this.opts.push.publicKey }) : error(404, "push is not set up on this relay");
    // Everything the phone posts must come from the relay's own pages.
    const sessionPath = this.opts.mfa && (path === "/api/session/options" || path === "/api/session");
    if (req.method === "POST" && (path === "/api/assertions" || path === "/api/policy" || path === "/api/policy-text" || path === "/api/ask" || path.startsWith("/api/enrol") || path.startsWith("/api/push/") || sessionPath)) {
      if (req.headers.get("origin") !== url.origin) return error(403, "requests must come from this site's own pages");
      // A JSON post that does not say it is JSON is refused before it is read (ASVS V13.1.5, V13.2.5).
      if (!isJsonType(req.headers.get("content-type"))) return error(415, UNSUPPORTED);
      // D20: signing in (two posts) counts in its own bucket of the same size, so it never uses up the approvals'.
      // Push subscriptions count in a bucket of their own too.
      if (!this.underRateLimit(req, sessionPath ? "session:" : path.startsWith("/api/push/") ? "push:" : "")) return error(429, "too many requests from this address; wait ten minutes");
      if (path === "/api/session/options") return this.sessionOptions();
      if (path === "/api/session") return this.openSession(req, url.origin);
      // D20: the CFO's endpoints need a passkey session; the viewer link alone only reads. Approvals keep their own
      // per-terms passkey signature (step-up), enrolment its code and the runner's confirmation.
      if (this.opts.mfa && (path === "/api/policy" || path === "/api/policy-text" || path === "/api/ask") && !(await this.sessionOk(req))) {
        return error(401, "sign in with your passkey first (a session for the CFO's actions)");
      }
      if (path === "/api/assertions") return this.assertion(req);
      if (path === "/api/policy") return this.policyChange(req);
      if (path === "/api/policy-text") return this.policyText(req);
      if (path === "/api/ask") return this.ask(req);
      if (path === "/api/enrol/options") return this.enrolOptions(req);
      if (path === "/api/enrol") return this.enrol(req);
      if (path === "/api/push/subscribe") return this.pushSubscribe(req);
      if (path === "/api/push/unsubscribe") return this.pushUnsubscribe(req);
    }
    if (known.includes(path) || path.startsWith("/api/tickets/")) return error(405, "method not allowed");
    return error(404, "not found");
  }

  /** The tokens SIGNED_SYNC_SINCE is bound to (SHA-256 of each), or null when a value does not read (it counts as set). */
  private boundTokens(): string[] | null {
    const v = this.get(SIGNED_SYNC_SINCE);
    if (v === null) return [];
    let o: { token_sha256?: unknown; token_sha256s?: unknown };
    try { o = JSON.parse(v) as typeof o; } catch { return null; }
    if (Array.isArray(o.token_sha256s) && o.token_sha256s.every((x) => typeof x === "string")) return o.token_sha256s as string[];
    if (typeof o.token_sha256 === "string") return [o.token_sha256];
    return null;
  }

  /** Whether this relay takes signed syncs only, under the relay token in force (SIGNED_SYNC_SINCE). */
  private async signedOnly(): Promise<boolean> {
    if (this.get(SIGNED_SYNC_SINCE) === null) return false;
    const bound = this.boundTokens();
    return bound === null || bound.includes(await sha256Hex(this.opts.relayToken));
  }

  /** After a good signature: bind signed-only to the current token and, during a rotation (P04-022), the next one too,
   *  so promoting the next token never reopens the bearer; rotating to a token never bound stays the owner's way back. */
  private async bindSignedOnly(now: number): Promise<void> {
    const want = await this.tokensNow();
    const bound = this.boundTokens();
    if (bound !== null && bound.length > 0 && want.every((h) => bound.includes(h))) return;
    let at = new Date(now).toISOString();
    if (await this.signedOnly()) try { const o = JSON.parse(this.get(SIGNED_SYNC_SINCE) ?? "null") as { at?: unknown } | null; if (typeof o?.at === "string") at = o.at; } catch { /* a fresh time */ }
    this.put(SIGNED_SYNC_SINCE, JSON.stringify({ at, token_sha256s: want }));
  }

  /**
   * Why a request is not the runner's own, or when it signed it, over this path and body, used once (./relaySig.ts): by the
   * runner's own key where one is pinned, else under the relay token. Its syncs and its card answers alike.
   */
  private async runnerSigned(req: Request, pin: RunnerPin | null, path: string, text: string, now: number): Promise<{ why: string } | { why: null; ts: number }> {
    const sig = req.headers.get(RELAY_SIG_HEADER);
    this.sql.exec("DELETE FROM relay_nonces WHERE at < ?", now - RELAY_NONCE_TTL_MS);
    const seen = (n: string) => this.sql.exec("SELECT 1 FROM relay_nonces WHERE nonce = ?", n).toArray().length > 0;
    // With a key of the runner's own pinned, that key alone says who asks: the token was needed once, to introduce it.
    if (pin) {
      const stamp = readStamp(sig, now, seen);
      if (!stamp.ok) return { why: stamp.why };
      const r = await checkRunnerSignature(pin.key, req.headers.get(RUNNER_SIG_HEADER), sig!, "POST", path, text);
      if (!r.ok) return { why: r.why };
      // Another request with the same nonce may have been taken while the signature was checked.
      if (seen(stamp.nonce)) return { why: "this request was already received (replay)" };
      this.sql.exec("INSERT INTO relay_nonces (nonce, at) VALUES (?, ?)", stamp.nonce, now);
      return { why: null, ts: stamp.ts };
    }
    // P04-022: during a rotation the next token signs too; outside one, only the current token does.
    let c = await checkRelaySignature(this.opts.relayToken, sig, "POST", path, text, now, seen);
    if (!c.ok && this.opts.relayTokenNext && /does not match/.test(c.why)) c = await checkRelaySignature(this.opts.relayTokenNext, sig, "POST", path, text, now, seen);
    if (!c.ok) return { why: c.why };
    this.sql.exec("INSERT INTO relay_nonces (nonce, at) VALUES (?, ?)", c.nonce, now);
    return { why: null, ts: c.ts };
  }

  private readonly asks: CardAsks;
  /**
   * Airwallex asks whether a card charge may go through (./cardAsk.ts): x-signature is HMAC-SHA256 of x-nonce in base64,
   * and the nonce begins with the time. The runner checks both again, and that a nonce is used once.
   */
  private async cardAsk(req: Request): Promise<Response> {
    const secrets = secretsInForce(this.opts.cardAskSecret, this.opts.cardAskSecretNext);
    if (!this.opts.cardAskSecret) return error(503, "card questions are not set up on this relay");
    const text = await cappedText(req, CARD_ASK_MAX_BYTES);
    if (text === null) return error(413, "question too large");
    const nonce = req.headers.get("x-nonce") ?? "", signature = req.headers.get("x-signature") ?? "", ts = /^(\d{13})\.[\x21-\x7e]{8,200}$/.exec(nonce)?.[1];
    const want = async (s: string) => btoa((await hmacHex(s, nonce)).replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))));
    if (!ts || !(Math.abs(this.now().getTime() - Number(ts)) <= HOOK_TOLERANCE_MS) || signature.length !== 44 || !(await signedByOne(secrets, signature, want))) {
      this.countFailure(req);
      return error(401, "bad or missing signature");
    }
    const event = askedEvent(text);
    return event ? json(200, await this.asks.ask({ event_id: event, nonce, signature, body: text })) : error(400, "malformed question");
  }

  /** The runner's side of it: its answers, and the next questions. Signed as its sync is; a bearer token is refused. */
  private async cardTurn(req: Request): Promise<Response> {
    if (!isJsonType(req.headers.get("content-type"))) return error(415, UNSUPPORTED);
    const body = await readJson(req, CARD_ASK_MAX_BYTES);
    if (body === null) return error(413, "too large");
    let pin: RunnerPin | null;
    try { pin = await this.runnerPin(); } catch { return error(401, "the runner key this relay holds does not read: no answer is taken"); }
    const { why } = await this.runnerSigned(req, pin, RUNNER_CARD_PATH, body?.text ?? "", this.now().getTime());
    if (why) return error(401, `the signature is refused: ${why}`);
    const answers = body !== undefined && isObject(body.value) && Array.isArray(body.value.answers) && body.value.answers.length <= MAX_WAITING ? body.value.answers.map((a) => CardAnswer.safeParse(a)) : null;
    if (!answers || answers.some((a) => !a.success)) return error(400, "malformed answers");
    return json(200, await this.asks.turn(answers.flatMap((a) => (a.success ? [a.data] : []))));
  }

  /** The tokens a binding is made to: the one in force and, during a rotation (P04-022), the next one. */
  private async tokensNow(): Promise<string[]> {
    return [await sha256Hex(this.opts.relayToken), ...(this.opts.relayTokenNext ? [await sha256Hex(this.opts.relayTokenNext)] : [])];
  }

  /** The runner key in force; null when none is, or when RELAY_TOKEN is one it was never used under. Throws when the value does not read. */
  private async runnerPin(): Promise<RunnerPin | null> {
    const v = this.get(RUNNER_KEY_PIN);
    if (v === null) return null;
    const o = JSON.parse(v) as RunnerPin;
    if (!RUNNER_KEY.test(o.key) || typeof o.since !== "string" || !Array.isArray(o.token_sha256s)) throw new Error("not a runner key");
    return o.token_sha256s.includes(await sha256Hex(this.opts.relayToken)) ? o : null;
  }

  /** After a good sync: a key it offers takes the pin's place when the offer is this one's, and the pin follows the tokens of now. */
  private async takeRunnerKey(req: Request, pin: RunnerPin | null, offer: { key: string; proof: string; from: string } | null, now: Date): Promise<RunnerPin | null> {
    const from = pin ? await runnerKeyId(pin.key) : BY_TOKEN;
    const tokens = await this.tokensNow();
    // An offer made for another state than this one (an answer that got lost, a token changed since) is left: the answer
    // says which key is held, and the runner offers again from there.
    const taken = offer && offer.from === from && offer.key !== pin?.key ? offer : null;
    const keyId = taken ? await runnerKeyId(taken.key) : "";
    const stored = this.get(RUNNER_KEY_PIN);
    // From here to the write nothing waits: another sync that changed the key meanwhile is never overwritten.
    const held = stored === null ? null : JSON.parse(stored) as RunnerPin;
    if (pin ? held?.key !== pin.key : held?.token_sha256s.includes(tokens[0]!)) return held;
    if (taken) {
      const next: RunnerPin = { key: taken.key, since: now.toISOString(), token_sha256s: tokens };
      this.put(RUNNER_KEY_PIN, JSON.stringify(next));
      this.securityEvent("key.created", req, "POST /api/runner/sync", 200, { what: "runner_key", key_id: keyId, introduced_by: from, ...(pin ? {} : { after_a_new_relay_secret: held !== null }) });
      return next;
    }
    if (pin && tokens.some((t) => !pin.token_sha256s.includes(t))) this.put(RUNNER_KEY_PIN, JSON.stringify({ ...pin, token_sha256s: tokens }));
    return pin;
  }

  private async sync(req: Request): Promise<Response> {
    // P11-034: a signed sync (./relaySig.ts) is checked by its signature, its time and its nonce, and the token never
    // travels; a runner from before sends the token as a bearer, accepted only until this relay has taken its first
    // signed sync: from then on the bearer is refused for good (the runner was upgraded; a bearer now is a replayed or
    // stolen token, not an old runner). A signature that is present but wrong is refused, never retried as a bearer.
    const sig = req.headers.get(RELAY_SIG_HEADER);
    let pin: RunnerPin | null;
    try { pin = await this.runnerPin(); } catch { return error(401, "the runner key this relay holds does not read: no sync is taken"); }
    if (sig === null) {
      if (pin) return error(401, "this relay takes syncs signed by the runner's own key only: the bearer token is refused");
      if (await this.signedOnly()) return error(401, "this relay takes signed syncs only (since the runner first signed one): the bearer token is refused");
      const auth = req.headers.get("authorization") ?? "";
      const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!given || !((await sameSecret(given, this.opts.relayToken)) || (this.opts.relayTokenNext ? await sameSecret(given, this.opts.relayTokenNext) : false))) return error(401, "the relay token is missing or wrong");
    }
    if (!isJsonType(req.headers.get("content-type"))) return error(415, UNSUPPORTED);
    const body = await readJson(req, MAX_STATE_BYTES);
    if (body === null) return error(413, "state too large");
    // A sync that was signed before the last one taken here (25 Dec 2026, P09-029): held up on the way, by the network or by
    // somebody who sits on it. Its nonce is new, so the replay check lets it in.
    let late = false;
    if (sig !== null) {
      const now = this.now().getTime(), c = await this.runnerSigned(req, pin, "/api/runner/sync", body?.text ?? "", now);
      if (c.why !== null) return error(401, `the sync's signature is refused: ${c.why}`);
      await this.bindSignedOnly(now);
      late = c.ts < Number(this.get("sync_ts") ?? 0);
      if (!late) this.put("sync_ts", String(c.ts));
    }
    if (body === undefined || !isObject(body.value) || typeof body.value.state_hash !== "string") return error(400, "malformed sync");
    const { state_hash, state, acks, hook_acks, runner_key } = body.value;
    const now = this.now();
    // Only a signed sync introduces a key, and only one whose holder shows it has it.
    let offer: { key: string; proof: string; from: string } | null = null;
    if (runner_key !== undefined && sig !== null) {
      if (!isObject(runner_key) || typeof runner_key.key !== "string" || typeof runner_key.proof !== "string" || typeof runner_key.from !== "string") return error(400, "malformed runner key");
      offer = { key: runner_key.key, proof: runner_key.proof, from: runner_key.from };
      if (!(await checkRunnerKeyProof(offer.from, offer.key, offer.proof))) return error(400, "the new runner key did not sign for itself: refused");
    }
    if (sig !== null) pin = await this.takeRunnerKey(req, pin, offer, now);
    if (state !== undefined && (!isObject(state) || !isObject(state.snapshot) || !isObject(state.approvals))) return error(400, "malformed state");
    // The state of a late sync takes nothing back: a passkey that was revoked, a payment that is done. It counts only when
    // its ledger went on since (the runner's clock was set back): the answer below asks for the state again otherwise.
    const stale = late && !(isObject(state) && isObject(state.approvals) && Number(state.approvals.ledger_seq) > Number(this.state()?.approvals.ledger_seq ?? 0));
    if (isObject(state) && isObject(state.snapshot) && !stale) {
      // A tamper alarm the runner reports for the first time is a security event (once, not on every sync).
      const codes = (h: unknown): string[] => (isObject(h) && Array.isArray(h.alerts) ? h.alerts.map((a) => (isObject(a) && typeof a.code === "string" ? a.code : "")).filter((c) => TAMPER_CODE.test(c)) : []);
      const before = codes(this.state()?.snapshot.health);
      if (codes(state.snapshot.health).some((c) => !before.includes(c))) this.tampered.add(req);
      this.put("state", JSON.stringify(state));
      this.put("state_hash", state_hash);
      // A proposal newly waiting for the CFO (above an agent's limit): tell the phones that asked. Never the terms.
      try { await this.pushNew(state as unknown as StoredState); } catch { /* a failed notice never fails the sync */ }
    }
    if (!stale) this.put("synced_at", now.toISOString()); // a late one says nothing of a runner that is there now
    this.pruneSecurityLog();
    if (Array.isArray(acks)) {
      for (const a of acks) {
        if (!isObject(a) || typeof a.ticket !== "string" || typeof a.status !== "string" || !ACK_STATUSES.has(a.status)) continue;
        const message = typeof a.message === "string" ? a.message.slice(0, 500) : null;
        // What was paid or stopped stays said: an earlier verdict that arrives after it does not take it back.
        this.sql.exec("UPDATE inbox SET status = ?, message = ?, updated_at = ? WHERE ticket = ? AND NOT (status IN ('executed', 'failed') AND ? NOT IN ('executed', 'failed'))", a.status, message, now.toISOString(), a.ticket, a.status);
      }
    }
    // Answered tickets are kept an hour for the phone to read; unanswered ones are dropped after thirty minutes.
    this.sql.exec("DELETE FROM inbox WHERE status != 'queued' AND updated_at <= ?", new Date(now.getTime() - ANSWERED_KEEP_MS).toISOString());
    this.sql.exec("DELETE FROM inbox WHERE status = 'queued' AND received_at <= ?", new Date(now.getTime() - QUEUED_KEEP_MS).toISOString());
    const inbox = (this.sql.exec("SELECT ticket, kind, proposal_id, body, received_at FROM inbox WHERE status = 'queued' ORDER BY received_at, ticket LIMIT ?", MAX_QUEUED).toArray());
    // Webhook events the runner has recorded are dropped; the rest go out again (at most a day).
    if (Array.isArray(hook_acks)) for (const id of hook_acks.slice(0, 200)) if (typeof id === "string") this.sql.exec("DELETE FROM hooks WHERE id = ?", id);
    this.sql.exec("DELETE FROM hooks WHERE received_at <= ?", new Date(now.getTime() - HOOK_KEEP_MS).toISOString());
    const hooks = this.sql.exec("SELECT id, ts, signature, body FROM hooks ORDER BY received_at, id LIMIT ?", HOOKS_PER_SYNC).toArray();
    return json(200, { need_state: this.get("state_hash") !== state_hash, inbox, hooks,
      // Only to a runner that signs with a key of its own: which one this relay holds (null: none, so it offers one).
      ...(req.headers.get(RUNNER_SIG_HEADER) !== null ? { runner_key: pin ? { key_id: await runnerKeyId(pin.key), since: pin.since } : null } : {}) });
  }

  /**
   * An Airwallex webhook: x-signature must be HMAC-SHA256(secret, x-timestamp + raw body) and the timestamp recent.
   * The event is kept for the runner, which checks the signature again; the answer to Airwallex does not wait for it.
   */
  private async hook(req: Request): Promise<Response> {
    const secrets = secretsInForce(this.opts.webhookSecret, this.opts.webhookSecretNext);
    if (!this.opts.webhookSecret) return error(503, "webhooks are not set up on this relay");
    const text = await cappedText(req, MAX_HOOK_BYTES);
    if (text === null) return error(413, "event too large");
    const ts = req.headers.get("x-timestamp") ?? "";
    const signature = (req.headers.get("x-signature") ?? "").toLowerCase();
    const age = Math.abs(this.now().getTime() - Number(ts));
    // The body is checked exactly as received, before anything parses it (HF10: also when it is not JSON).
    if (!/^\d{10,16}$/.test(ts) || !(age <= HOOK_TOLERANCE_MS) || !/^[0-9a-f]{64}$/.test(signature) || !(await signedByOne(secrets, signature, (s) => hmacHex(s, ts + text)))) {
      this.countFailure(req);
      return error(401, "bad or missing webhook signature");
    }
    let v: unknown;
    try { v = JSON.parse(text); } catch { return error(400, "malformed event"); }
    if (!isObject(v) || typeof v.id !== "string" || v.id.length > 128) return error(400, "malformed event");
    this.sql.exec("INSERT INTO hooks (id, ts, signature, body, received_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING", v.id, ts, signature, text, this.now().toISOString());
    // The public feed keeps four fields of it (type, object id, times), never the body (./awxEvents.ts).
    this.events.record(v, this.now());
    // A flood cannot grow the store: the oldest events go first (the runner's poll still finds their transactions).
    this.sql.exec("DELETE FROM hooks WHERE id IN (SELECT id FROM hooks ORDER BY received_at DESC, id DESC LIMIT -1 OFFSET ?)", MAX_HOOKS);
    return json(200, { received: true });
  }

  /** A phone's push subscription ({endpoint, keys}), from the dashboard's "Notify me"; only a known push service's address. */
  private async pushSubscribe(req: Request): Promise<Response> {
    if (!this.opts.push) return error(404, "push is not set up on this relay");
    const body = await readJson(req, 4096);
    const sub = body ? readSubscription(body.value) : null;
    if (!sub) return error(400, "malformed subscription (a browser push subscription from a known push service)");
    this.sql.exec("INSERT INTO push_subs (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth",
      sub.endpoint, sub.p256dh, sub.auth, this.now().toISOString());
    // The newest few only: an old phone's subscription goes first.
    this.sql.exec("DELETE FROM push_subs WHERE endpoint IN (SELECT endpoint FROM push_subs ORDER BY created_at DESC, endpoint DESC LIMIT -1 OFFSET ?)", MAX_PUSH_SUBS);
    return json(201, { subscribed: true });
  }

  private async pushUnsubscribe(req: Request): Promise<Response> {
    const body = await readJson(req, 4096);
    const endpoint = body && isObject(body.value) && typeof body.value.endpoint === "string" ? body.value.endpoint : null;
    if (!endpoint) return error(400, "malformed request");
    this.sql.exec("DELETE FROM push_subs WHERE endpoint = ?", endpoint);
    return json(200, { subscribed: false });
  }

  /**
   * "Payment needs your signature", once per proposal, to every subscribed phone: the proposal's id and the passkey page
   * to open, nothing of its terms (a lock screen shows it). A push service that says the subscription is gone (404, 410)
   * loses it. Sending never holds up or fails the runner's sync.
   */
  private async pushNew(state: StoredState): Promise<void> {
    const push = this.opts.push;
    const proposals = Array.isArray(state.approvals?.proposals) ? state.approvals.proposals : [];
    if (!push) return;
    const now = this.now();
    const fresh = proposals.filter((p) => typeof p.proposal_id === "string" && PROPOSAL_ID.test(p.proposal_id) && !(Date.parse(p.expires_at) <= now.getTime())
      && !(this.sql.exec("SELECT 1 FROM push_told WHERE proposal_id = ?", p.proposal_id).toArray().length));
    if (!fresh.length) return;
    for (const p of fresh) this.sql.exec("INSERT INTO push_told (proposal_id, at) VALUES (?, ?) ON CONFLICT(proposal_id) DO NOTHING", p.proposal_id, now.toISOString());
    this.sql.exec("DELETE FROM push_told WHERE at <= ?", new Date(now.getTime() - 30 * 864e5).toISOString());
    const subs = this.sql.exec("SELECT endpoint, p256dh, auth FROM push_subs").toArray() as { endpoint: string; p256dh: string; auth: string }[];
    const sends: Promise<void>[] = [];
    for (const p of fresh.slice(0, 5)) {
      const payload = JSON.stringify(pushMessage(p));
      // Web Push is ECDH P-256 (RFC 8291), classical: a push says that something waits and where, never its terms
      // (src/lib/pushPayload.ts). The proposal's own amount and payee, whatever fields the runner synced, are checked
      // against it; a payload that would carry one is not sent.
      let t: Record<string, unknown> = {};
      try { const c: unknown = typeof p.canonical === "string" ? JSON.parse(p.canonical) : null; if (c && typeof c === "object") t = c as Record<string, unknown>; } catch { /* no terms text: nothing of them to look for */ }
      const own = ["amount", "total", "buy_amount", "vendor", "payee", "beneficiary_name", "iban", "iban_last4", "account"].map((k) => (typeof t[k] === "string" ? t[k] as string : null));
      if (pushPayloadRefusal(payload, own)) continue;
      for (const sub of subs) {
        sends.push(push.send(sub, payload).then((status) => {
          if (status === 404 || status === 410) this.sql.exec("DELETE FROM push_subs WHERE endpoint = ?", sub.endpoint);
        }, () => undefined));
      }
    }
    await Promise.all(sends);
  }

  private snapshot(): Response {
    const s = this.state();
    if (!s) return error(503, "the runner has not connected yet");
    return json(200, { ...s.snapshot, relay: this.relayInfo(s) });
  }

  private async approvals(req: Request): Promise<Response> {
    const s = this.state();
    if (!s) return error(503, "the runner has not connected yet");
    const open = s.enrolment !== null && Date.parse(s.enrolment.expires_at) > this.now().getTime();
    // D20: whether this device has a live passkey session, so the page signs in before the CFO's actions.
    const session = this.opts.mfa ? { session_active: await this.sessionOk(req) } : {};
    const res = json(200, { ...s.approvals, generated_at: s.generated_at, relay: this.relayInfo(s), enrolment_open: open, ...session });
    // EU AI Act Art. 50(2) (v1.7.0): the header says whether the answer holds a model's text (a review or an agent's
    // advice on a proposal), as Ask Purser's answers do (src/lib/aiMark.ts).
    res.headers.set(AI_GENERATED_HEADER, approvalsHoldAiText(s.approvals) ? "true" : "false");
    return res;
  }

  private ticket(id: string): Response {
    if (!TICKET.test(id)) return error(404, "no such ticket");
    const rows = this.sql.exec("SELECT ticket, kind, proposal_id, status, message, received_at, updated_at FROM inbox WHERE ticket = ?", id).toArray();
    return rows[0] ? json(200, rows[0]) : error(404, "no such ticket");
  }

  private queue(kind: "assertion" | "registration" | "policy" | "policy_text" | "ask", proposalId: string | null, windowId: string | null, text: string): string {
    const ticket = ticketId();
    const at = this.now().toISOString();
    this.sql.exec("INSERT INTO inbox (ticket, kind, proposal_id, window_id, body, received_at, status, message, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'queued', NULL, ?)",
      ticket, kind, proposalId, windowId, text, at, at);
    return ticket;
  }

  private queued(where: string, ...bindings: SqlValue[]): number {
    const [{ n }] = this.sql.exec(`SELECT COUNT(*) AS n FROM inbox WHERE status = 'queued' AND ${where}`, ...bindings).toArray() as [{ n: number }];
    return n;
  }

  private async assertion(req: Request): Promise<Response> {
    const body = await readJson(req, MAX_SUBMISSION_BYTES);
    if (body === null) return error(413, "submission too large");
    const v = body?.value;
    if (!isObject(v) || typeof v.proposal_id !== "string" || !PROPOSAL_ID.test(v.proposal_id) || typeof v.terms_sha256 !== "string" || !HEX64.test(v.terms_sha256)
      || !isObject(v.credential) || typeof v.credential.id !== "string" || !isObject(v.credential.response)
      || (v.decision !== undefined && v.decision !== "APPROVED" && v.decision !== "REJECTED" && v.decision !== "REMOVE_LINE")
      || (v.decision === "REMOVE_LINE" && (typeof v.line !== "string" || !/^P-\d{4,}$/.test(v.line)))) return error(400, "malformed submission");
    const rejecting = v.decision === "REJECTED";
    // Taking one line out of a waiting batch (src/policy/batch.ts batchRemovalSha256): its own signed hash.
    const removing = v.decision === "REMOVE_LINE" ? (v.line as string) : null;
    const s = this.state();
    if (!s) return error(503, "the runner has not connected yet");
    const p = s.approvals.proposals.find((x) => x.proposal_id === v.proposal_id);
    if (!p || p.terms_sha256 !== v.terms_sha256 || Date.parse(p.expires_at) <= this.now().getTime()) {
      return error(409, `${v.proposal_id} with these terms is not waiting for approval (expired, decided or changed)`);
    }
    const credentialId = v.credential.id;
    if (!s.approvals.passkey.credentials.some((c) => c.id === credentialId)) return error(403, "this passkey is not the enrolled one");
    // To reject, the passkey signs the hash derived from the terms hash (src/lib/terms.ts rejectionSha256).
    // Block 1: an owners_execute approval signs the account's Execute digest carried in the hashed terms.
    const challenge = removing ? await approvalChallengeOf(await sha256Hex(`kit11 batch-remove v1 ${p.terms_sha256} ${removing}`))
      : rejecting ? await approvalChallengeOf(await sha256Hex(`kit11 reject v1 ${p.terms_sha256}`)) : await approvalChallenge(p);
    if (challenge === null) return error(400, "these terms carry no valid on-chain digest");
    if (!signedFor((v.credential.response as Record<string, unknown>).clientDataJSON, challenge, new URL(req.url).origin, !removing && !rejecting)) {
      return error(400, `this signature is not ${removing ? "a removal from" : rejecting ? "a rejection of" : "for"} these terms on this site`);
    }
    if (this.queued("proposal_id = ?", p.proposal_id) >= MAX_QUEUED_PER_PROPOSAL || this.queued("1 = 1") >= MAX_QUEUED) {
      return error(429, "too many approvals are waiting for the runner; wait a moment");
    }
    return json(202, { ticket: this.queue("assertion", p.proposal_id, null, body!.text) });
  }

  /**
   * A policy change the phone wrote and signed itself. The relay checks that the canonical terms hash to the signed
   * hash, that they are a policy change with a phone id, the enrolled passkey and the browser's own statement; the
   * runner checks the change and the signature again before it becomes a proposal.
   */
  private async policyChange(req: Request): Promise<Response> {
    const body = await readJson(req, MAX_SUBMISSION_BYTES);
    if (body === null) return error(413, "submission too large");
    const v = body?.value;
    if (!isObject(v) || typeof v.canonical !== "string" || v.canonical.length > 8192 || typeof v.terms_sha256 !== "string" || !HEX64.test(v.terms_sha256)
      || !isObject(v.credential) || typeof v.credential.id !== "string" || !isObject(v.credential.response)) return error(400, "malformed submission");
    const s = this.state();
    if (!s) return error(503, "the runner has not connected yet");
    const credentialId = v.credential.id;
    if (!s.approvals.passkey.credentials.some((c) => c.id === credentialId)) return error(403, "this passkey is not the enrolled one");
    if ((await sha256Hex(v.canonical)) !== v.terms_sha256) return error(400, "the terms do not hash to the signed hash");
    let terms: unknown;
    try {
      terms = JSON.parse(v.canonical);
    } catch {
      return error(400, "malformed terms");
    }
    if (!isObject(terms) || terms.kind !== "policy_change" || typeof terms.proposal_id !== "string" || !/^C-[0-9a-f]{8}$/.test(terms.proposal_id)) {
      return error(400, "not a policy change made on the phone");
    }
    if (!signedFor((v.credential.response as Record<string, unknown>).clientDataJSON, await approvalChallengeOf(v.terms_sha256), new URL(req.url).origin)) {
      return error(400, "this signature is not for these terms on this site");
    }
    if (this.queued("kind = 'policy'") >= MAX_QUEUED_PER_PROPOSAL) return error(429, "too many policy changes are waiting for the runner");
    return json(202, { ticket: this.queue("policy", terms.proposal_id, null, body!.text) });
  }

  /**
   * The CFO's policy in their own words, for Opus to draft rules from on the runner (P2). It signs nothing and changes
   * nothing: the runner checks every drafted rule, refuses any that would loosen the policy (it came from the phone),
   * and the rest becomes a proposal that still needs Face ID. One at a time.
   */
  private async policyText(req: Request): Promise<Response> {
    const body = await readJson(req, MAX_SUBMISSION_BYTES);
    if (body === null) return error(413, "submission too large");
    const v = body?.value;
    if (!isObject(v) || typeof v.text !== "string" || v.text.trim() === "" || v.text.length > MAX_POLICY_TEXT) {
      return error(400, `write the policy in at most ${MAX_POLICY_TEXT} characters`);
    }
    if (!this.state()) return error(503, "the runner has not connected yet");
    if (this.queued("kind = 'policy_text'") >= 1) return error(429, "the runner is still reading your last text; wait for it");
    return json(202, { ticket: this.queue("policy_text", null, null, JSON.stringify({ text: v.text })) });
  }

  private async ask(req: Request): Promise<Response> {
    const body = await readJson(req, MAX_SUBMISSION_BYTES);
    if (body === null) return error(413, "submission too large");
    const v = body?.value;
    if (!isObject(v) || typeof v.text !== "string" || v.text.trim() === "" || v.text.length > MAX_ASK_TEXT) {
      return error(400, `write your request in at most ${MAX_ASK_TEXT} characters`);
    }
    if (!this.state()) return error(503, "the runner has not connected yet");
    if (this.queued("kind = 'ask'") >= 1) return error(429, "Purser is still answering your last message; wait for it");
    return json(202, { ticket: this.queue("ask", null, null, JSON.stringify({ text: v.text })) });
  }

  /** The open enrolment, after checking the code; counts wrong codes and closes the window after five. */
  private async checkCode(code: unknown): Promise<{ ok: true; e: NonNullable<StoredState["enrolment"]>; s: StoredState } | { ok: false; res: Response }> {
    const s = this.state();
    const e = s?.enrolment;
    if (!s || !e || Date.parse(e.expires_at) <= this.now().getTime()) return { ok: false, res: error(409, "no enrolment is open; ask for a new code") };
    // Every try is counted before the first await, so tries that arrive together cannot share one count.
    const tries = `enrol_tries:${e.window_id}`;
    const rights = `enrol_rights:${e.window_id}`;
    const tried = Number(this.get(tries) ?? "0");
    const wrongSoFar = tried - Number(this.get(rights) ?? "0");
    if (wrongSoFar >= ENROL_ATTEMPTS) return { ok: false, res: error(403, "too many wrong codes; ask for a new code") };
    this.put(tries, String(tried + 1));
    const normal = typeof code === "string" ? normalizeCode(code) : null;
    if (normal === null || !(await sameSecret(await hmacHex(this.opts.relayToken, await sha256Hex(normal)), e.code_mac))) {
      const wrong = Number(this.get(tries) ?? "0") - Number(this.get(rights) ?? "0");
      return { ok: false, res: error(403, "wrong code", { attempts_left: Math.max(0, ENROL_ATTEMPTS - wrong) }) };
    }
    this.put(rights, String(Number(this.get(rights) ?? "0") + 1));
    return { ok: true, e, s };
  }

  private async enrolOptions(req: Request): Promise<Response> {
    const body = await readJson(req, 1024);
    if (body === null) return error(413, "too large");
    if (!isObject(body?.value)) return error(400, "malformed request");
    const c = await this.checkCode(body.value.code);
    if (!c.ok) return c.res;
    return json(200, {
      challenge: c.e.challenge,
      rp: { id: c.e.rp_id, name: "Purser for Northwind Outdoor" },
      user: { id: c.e.user_id, name: c.e.user_name, displayName: c.e.user_name },
      // D20: under MFA only ES256, the one kind the Worker verifies at sign-in (security review, 1 Nov). Otherwise in
      // order of preference: ML-DSA-87, -65, -44 (post-quantum, RFC 9964; the runner verifies them; the highest level first), then ES256 and
      // RS256; a phone skips any it does not support (src/passkey/mlDsa.ts PASSKEY_ALGORITHMS).
      // #578: with on-chain owner signing on, every passkey is an owner of the smart account, which takes ES256 only.
      pubKeyCredParams: this.opts.mfa || c.e.es256_only === true ? [{ type: "public-key", alg: -7 }] : [-50, -49, -48, -7, -257].map((alg) => ({ type: "public-key", alg })),
      timeout: 120_000,
      attestation: "none",
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
      // Empty on purpose: a replacement passkey may be made on the same phone, which then overwrites the old one.
      excludeCredentials: [],
      expires_at: c.e.expires_at,
    });
  }

  private async enrol(req: Request): Promise<Response> {
    const body = await readJson(req, MAX_SUBMISSION_BYTES);
    if (body === null) return error(413, "submission too large");
    const v = body?.value;
    if (!isObject(v) || !isObject(v.credential) || typeof v.credential.id !== "string") return error(400, "malformed submission");
    const c = await this.checkCode(v.code);
    if (!c.ok) return c.res;
    if (this.queued("window_id = ?", c.e.window_id) >= 2) return error(429, "a passkey for this code is already waiting for the runner");
    return json(202, { ticket: this.queue("registration", null, c.e.window_id, body!.text) });
  }
}
