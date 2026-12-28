// /privacy, "Privacy" (20 Nov; outside audit, finding 3.4). Redesigned 21 Nov (the owner: "it must be better and prettier.
// Make clear, with GDPR etc., that we are EU compliant"): who we are, where the data lives, the data-subject rights as the
// product implements them, how long things are kept, who processes what, and whom to ask.
// Every fact is read from where it is true, where the page is built; a source that no longer says it is an error:
//   - where data lives: the Workers' own configs (cloud/wrangler.jsonc, cloud/wrangler.try.jsonc), nothing more is claimed;
//   - the rights: the routes in cloud/src/app.ts (access and export, erasure, leaving);
//   - retention: docs/privacy/retention.md;
//   - the services (30 Nov): every recipient of the record of processing (src/compliance/gdpr.ts), as the third-party
//     register (docs/compliance/third-parties.json) describes it, its location verbatim; each also named in the inventory.
// "Compliant" is not said: nobody has audited it, and the inventory records no data processing agreement yet (the footer
// says so). 30 Nov, review: no company was registered yet, so the page named the maintainer. 21 Dec 2026: Purser is an
// eenmanszaak (sole proprietorship) registered with the KvK, number 99470160 (COMPANY_LEGAL); an eenmanszaak has no
// separate legal personality, so its owner is the controller in person, and the page says so. The contact is the role
// address privacy@purseragent.com (Cloudflare Email Routing to the owner's mailbox), no longer a personal address.
// No founder bio. No script.

import { ACTIVITIES, activityTransfers, CONTROLLER_ACTIVITIES } from "../compliance/gdpr.js";
import { PILOT_FIELDS_WORDS, PILOT_RETENTION_WORDS } from "../business/pilotRequest.js";
import { REGISTER_FILE, type Register } from "../compliance/thirdParties.js";
import { foldHtml, labelPill, outLink, productPage, repoHref, repoText } from "./productPage.js";
import { KIT_CSS, column, diagramHtml, headHtml, heroHtml, type DNode, type Layout } from "./siteKit.js";
import { esc, icon } from "./ui.js";
import { BASELINE_DAYS, MIN_SPAN_DAYS } from "../guard/behaviour.js";
import { legalRegion } from "../lib/legalEntity.js";
import { CLOUD_RUNS_LINE } from "../ui/more.js";

/** What Anthropic itself says about how long it keeps what the API receives (read 22 Dec 2026). */
export const ANTHROPIC_KEPT_URL = "https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data";
export const INVENTORY_DOC = "docs/privacy/data-inventory.md";
export const RETENTION_DOC = "docs/privacy/retention.md";
/** The accessibility statement (30 Nov, compliance review item 12), linked beside the contact. */
export const ACCESSIBILITY_STATEMENT = "docs/accessibility-statement.md";
/** The inventory's section listing the services the code calls. */
export const SUBPROCESSORS_ANCHOR = "#subprocessors-the-code-calls";
/** The inventory's section with each table's legal basis ("## Legal bases (GDPR Article 6(1))"). */
export const LEGAL_BASES_ANCHOR = "#legal-bases-gdpr-article-61";
/** The privacy contact (21 Dec 2026): a role address on Purser's own domain, routed by Cloudflare Email Routing to the owner. */
export const PRIVACY_CONTACT = "privacy@purseragent.com";
/** The security contact (security.txt), named on the page for vulnerability reports (R16 of the record). */
export const SECURITY_CONTACT = "security@purseragent.com";
/** Said on the page and at the top of both docs. */
export const NOT_LEGAL_ADVICE = "An engineering inventory, not legal advice";
/** How long Purser takes to answer a request about a person's data (Art. 12(3)): one month, extendable by two with notice. */
export const ANSWER_WITHIN = "within one month";
/**
 * Who runs Purser. 30 Nov, review: no company was registered yet, so the page named its maintainer. 21 Dec 2026: Purser
 * is an eenmanszaak (sole proprietorship) registered with the Dutch Chamber of Commerce (KvK) under 99470160. No visiting
 * address is published here (an eenmanszaak's registered address can be the owner's home; whether one must be published
 * on the site is the legal pages' question, Counsel: open); `address` stays null until the owner sets one.
 */
export const COMPANY_LINE = "Run by its maintainer, a private person in the Netherlands (EU)";
export const COMPANY_PENDING = "No company is registered yet; its name, address and KvK number will appear here once it is.";
export const COMPANY_LEGAL: { name: string; address: string | null; kvk: string } | null = { name: "Purser, an eenmanszaak (sole proprietorship)", address: null, kvk: "99470160" };
/** The controller in one line, as the page says it: the company once it is set, else the maintainer, truthfully. */
export function controllerLine(legal: typeof COMPANY_LEGAL = COMPANY_LEGAL): string {
  return legal ? `Purser: ${legal.name}${legal.address ? `, ${legal.address}` : ""}, KvK ${legal.kvk}, the Netherlands (EU).` : `Purser: ${COMPANY_LINE}. ${COMPANY_PENDING}`;
}

/** One service that receives personal data: its register id, its short name (bold in the inventory), its register name, what it receives, where. */
export interface Subprocessor { id: string; name: string; full: string; optional: boolean; receives: string; where: string }

/**
 * The services that receive personal data (30 Nov): every recipient of the record of processing (src/compliance/gdpr.ts
 * ACTIVITIES), as the third-party register (docs/compliance/third-parties.json) describes it, in the register's order.
 * The page used to name 6 by hand while the record names 17; now it cannot name fewer. A location's pointer to the
 * inventory ("(docs/…)") is left out on the page.
 */
export function subprocessors(register: Register = JSON.parse(repoText(REGISTER_FILE)) as Register): Subprocessor[] {
  const used = new Set(ACTIVITIES.flatMap((a) => a.recipients));
  for (const id of used) if (!register.providers.some((p) => p.id === id)) throw new Error(`${REGISTER_FILE} has no provider ${id}, a recipient in src/compliance/gdpr.ts`);
  return register.providers.filter((p) => used.has(p.id)).map((p) => ({
    id: p.id, name: p.name.split(" (")[0]!.split(",")[0]!, full: p.name, optional: p.criticality === "optional",
    receives: p.data_shared.map((d) => d.what).join("; "), where: p.location.replace(/\s*\(docs\/[^)]*\)/g, ""),
  }));
}
export const SUBPROCESSORS: readonly Subprocessor[] = subprocessors();

/**
 * Suppliers' names and bank details are bookkeeping, and for a sole trader they are personal data too: kept with the
 * books, not erased (docs/privacy/retention.md, "What is not minimised"). 30 Nov (compliance review item 4): after a
 * company leaves, the books go 30 days after its export unless the company asks Purser to archive them seven years.
 */
export const SUPPLIERS_KEPT = "Suppliers' names and bank details are bookkeeping; for a sole trader they are personal data too, and they are kept with the books: deleted with them, or archived the seven years if the company asks.";

/** After a company leaves (cloud/src/privacy.ts OFFBOARD_GRACE_DAYS): its books go after this many days, unless it instructs an archive. */
export const LEAVE_GRACE_DAYS = 30;

/**
 * What the pages keep in the visitor's browser (30 Nov, compliance review item 1): no tracking cookie, nothing kept for
 * a count unless they ask not to be counted (VISITS_LINE).
 * Each entry: the keys (a trailing "*" is a prefix), where, and why. test/privacy-page.test.ts holds every storage key
 * written in the pages' code to one of these, and holds the site's pages to no Set-Cookie.
 */
export const BROWSER_STORAGE: readonly { keys: readonly string[]; store: string; what: string }[] = [
  { keys: ["purser.cloud.session", "purser.awl.ov"], store: "sessionStorage", what: "your Purser Cloud sign-in, for this tab only (15 minutes)" },
  { keys: ["purser.cloud.return"], store: "sessionStorage", what: "the Purser Cloud page you were on when your sign-in ended, to open it again after you sign in (this tab only, same company, 30 minutes; removed when you sign out)" },
  { keys: ["purser.cloud.language", "purser.cloud.slug", "purser.cloud.sb", "purser.cloud.companies", "purser.card-design.*", "purser.ask.panel", "purser.look"], store: "localStorage", what: "your settings: language, last company, sidebar, card design, light or dark and the size of the words" },
  // 26 Dec 2026 (cloud/src/sameBrowser.ts): made once, and sent only with a signature under a payment.
  { keys: ["purser.browser"], store: "localStorage", what: "a random mark of this browser, sent only when you sign a payment, so your company hears it when two people sign one payment on the same browser" },
  { keys: ["purser.oidc"], store: "sessionStorage", what: "a sign-in or a link with Google, Microsoft or GitHub that is under way (this tab only, ten minutes at most, removed when you come back)" },
  { keys: ["purser.cloud.wg.*", "purser.cloud.rest"], store: "localStorage", what: "how your Home page is laid out, on this device only" },
  { keys: ["purser.cloud.steps.*"], store: "localStorage", what: "the first steps you took in a test company, on this device only" },
  { keys: ["purser.cloud.news.*"], store: "localStorage", what: "the day of the newest update you were told about, on this device only" },
  { keys: ["purser.cloud.answered.*"], store: "localStorage", what: "when the last answer to a note of yours that you opened was written, on this device only" },
  { keys: ["kit11.view", "kit11.runner", "kit11.runner.offer", "kit11.seq"], store: "localStorage", what: "the approval page's keys on the approver's phone" },
  { keys: ["purser.try", "purser.negotiate*", "purser.filed", "purser.read", "purser.present*", "purser.calls", "purser.stage.*", "purser.tour", "purser-try-tour-seen", "purser-try-ops", "purser.try.second"], store: "sessionStorage and localStorage", what: "the demo's progress and its tour" },
  // 27 Dec 2026: "Do not count my visits" on /cookies (src/business/pilotRequest.ts NO_COUNT_KEY).
  { keys: ["purser.count.no"], store: "localStorage", what: "that you do not want your visits counted, only when you say so, and never sent" },
  { keys: ["purser.ask*"], store: "sessionStorage and localStorage", what: "Ask Purser's conversations, on your device only" },
  // 21 Dec 2026 (surface review): the pilot form's sign-in sends the request only when this tab started it.
  { keys: ["purser.pilot-signin"], store: "sessionStorage", what: "which sign-in button you pressed on the pilot form, and when, so the form sends your request only for a sign-in this tab started (this tab only, read once, ten minutes)" },
  // 21 Dec 2026: the trial (/pilot, cloud/src/try/pilotFivePage.ts): its session and visitor token, its one-time ticket,
  // and the name and e-mail the sign-in gave, handed once to the pilot form on /business.
  { keys: ["purser.trial", "purser.trial-profile", "purser.pilot-prefill"], store: "sessionStorage", what: "your trial's session, your sign-in's one-time ticket, and your name and e-mail for the pilot form if you go on to book a pilot (this tab only)" },
];
/** The approval relay's sign-in cookie (worker/src/core.ts SESSION_COOKIE), set only when an operator signs in with a passkey. */
export const RELAY_COOKIE = "__Host-kit11_session";
/**
 * The hands-on demo's mark (13 Dec 2026, cloud/src/try/agentsDemo.ts CFO_MARK_COOKIE, held equal by
 * test/privacy-page.test.ts): set only when a visitor, as the test CFO, invites a second approver; that browser cannot
 * then be the second approver. A random value, kept by the server as its SHA-256 only.
 */
export const TRY_MARK_COOKIE = "__Host-purser_try_cfo";
/**
 * Every cookie any of Purser's code sets (21 Dec 2026, Telecommunicatiewet Art. 11.7a and GDPR Art. 13): each one only
 * after the visitor's own action, each strictly necessary for what that action asked for (the exemption of Art. 11.7a(3)(b)),
 * none for analytics, advertising or tracking. `source` is the file that names it, as `constant` = "name"; the test
 * (test/privacy-page.test.ts) holds every __Host- cookie set in worker/src and cloud/src to one of these, and the page names each.
 */
export const COOKIES: readonly { name: string; source: string; constant: string; when: string; why: string; lasts: string }[] = [
  { name: "__Host-pilot_oauth", source: "worker/src/pilotSignin.ts", constant: "FLOW_COOKIE", when: "you click Continue with GitHub, Google or Microsoft on the pilot form", why: "holds the sign-in's state and PKCE check, signed, so that only the sign-in you started can come back", lasts: "10 minutes, removed when you come back" },
  { name: "__Host-pilot_id", source: "worker/src/pilotSignin.ts", constant: "IDENTITY_COOKIE", when: "the provider sent you back after that sign-in", why: "carries the name and e-mail address the provider gave, signed, to the form once", lasts: "10 minutes, removed when the form reads it" },
  { name: RELAY_COOKIE, source: "worker/src/core.ts", constant: "SESSION_COOKIE", when: "an operator signs in with a passkey to their own approval relay", why: "keeps that sign-in", lasts: "12 hours" },
  { name: "__Host-purser-inbox", source: "worker/src/inboxSession.ts", constant: "INBOX_SESSION_COOKIE", when: "Purser's owner opens the pilot inbox behind Cloudflare Access", why: "keeps the owner's inbox session", lasts: "8 hours" },
  { name: TRY_MARK_COOKIE, source: "cloud/src/try/agentsDemo.ts", constant: "CFO_MARK_COOKIE", when: "you invite a second approver in the hands-on demo", why: "a random mark so that this browser cannot also be the second approver", lasts: "3 hours" },
];
export const NO_TRACKING_LINE = "No tracking cookies, no cross-site tracking: browser storage only for your sign-in, your settings, the demo's progress and Ask Purser's conversations.";
/**
 * How visits are counted (27 Dec 2026; before it Cloudflare's own script could count them): by the site itself, on two pages
 * (src/business/pilotRequest.ts PILOT_VIEW_PAGES), and no page loads a script of another company (src/lib/pageAsMade.ts).
 */
export const VISITS_LINE = "Counting visitors: this site counts how often Home and Try your invoices are opened, by itself: the page's name and the day, nothing about you. No cookie, no id, and no script of another company on any page. You can say no on the cookie page; a browser that asks not to be tracked is not counted.";

/** Markdown in a record's cell ("[Cloud](../privacy/retention.md)") as plain text for the page. */
const plain = (s: string) => s.replace(/\s*\(\[[^\]]+\]\([^)]+\)\)/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
/** The Dutch supervisory authority, where a person may complain (Art. 77). */
export const AP_URL = "https://autoriteitpersoonsgegevens.nl/";

/** Where Purser Cloud's data lives, as its configs set it; a config that no longer says so is an error. */
export interface Residency { id: string; icon: string; what: string; where: string; zone: "eu" | "open" | "out"; src: string }
export function residency(cloud = repoText("cloud/wrangler.jsonc"), demo = repoText("cloud/wrangler.try.jsonc")): Residency[] {
  const must = (ok: boolean, what: string) => { if (!ok) throw new Error(`/privacy: ${what}`); };
  // 10 Dec 2026: Purser Cloud's D1 is created in the EU jurisdiction, and with no R2 bucket its documents live in that
  // same database; a bucket, when one is bound again, must be in the EU jurisdiction too.
  must(cloud.includes("--jurisdiction eu"), "cloud/wrangler.jsonc no longer creates its D1 database in the EU jurisdiction (--jurisdiction eu)");
  must(!/"r2_buckets"/.test(cloud) || /"jurisdiction":\s*"eu"/.test(cloud), "cloud/wrangler.jsonc binds a documents bucket outside the EU jurisdiction");
  // cloud/src/engine/placement.ts: a new company's engine is made in the EU jurisdiction unless this var says otherwise.
  must(!/"ENGINE_JURISDICTION"/.test(cloud), "cloud/wrangler.jsonc sets where a new company's engine is made: read it before saying the EU");
  must(demo.includes("--location weur"), "the demo's D1 database is no longer created in western Europe (--location weur)");
  // 22 Dec 2026: a location hint is no promise. A demo database made in the EU jurisdiction would make the page's caution untrue.
  must(!demo.includes("--jurisdiction eu"), "the demo's database is in the EU jurisdiction now: say so on the page");
  must(/"region":\s*"aws:eu-central-1"/.test(demo), "cloud/wrangler.try.jsonc no longer places the demo's Worker in eu-central-1");
  return [
    { id: "db", icon: "database", what: "A company's database", where: "EU jurisdiction", zone: "eu", src: "cloud/wrangler.jsonc" },
    { id: "docs", icon: "folder", what: "Its documents", where: "In the same database", zone: "eu", src: "cloud/wrangler.jsonc" },
    { id: "engine_eu", icon: "settings-2", what: "Its engine, since 30 November", where: "EU jurisdiction", zone: "eu", src: "cloud/src/engine/placement.ts" },
    { id: "run", icon: "zap", what: "Demo's code runs", where: "Next to its database (eu-central-1)", zone: "eu", src: "cloud/wrangler.try.jsonc" },
    // 22 Dec 2026: the demo and the trial share a database made with a location hint only (cloud/wrangler.try.jsonc).
    { id: "try", icon: "play", what: "The demo and the trial", where: "Western Europe asked for, not guaranteed", zone: "open", src: "cloud/wrangler.try.jsonc" },
    { id: "engine", icon: "settings-2", what: "Older engines, and logs", where: "Not pinned yet", zone: "open", src: "cloud/wrangler.jsonc" },
    // 22 Dec 2026: Claude is on for a pilot and preselected in the trial, until the company says no (cloud/src/pilotReads.ts
    // companyClaudeOff); the page had it opt-in. The alerts are opt-in.
    { id: "ai", icon: "sparkles", what: "Claude", where: "United States: reads the invoices of a pilot and the trial, unless switched off; answers Ask Purser", zone: "out", src: INVENTORY_DOC },
    { id: "alerts", icon: "mail", what: "E-mail and WhatsApp alerts", where: "United States: only when switched on", zone: "out", src: INVENTORY_DOC },
  ];
}

/** The data-subject rights as Purser Cloud implements them: the route that does it (checked against cloud/src/app.ts). */
export const RIGHTS: readonly { id: string; icon: string; right: string; art: string; line: string; route: string }[] = [
  { id: "access", icon: "download", right: "Access and portability", art: "GDPR Art. 15, 20", line: "An owner exports everything held for the company, documents included, as one download.", route: "GET /v1/export" },
  // Since 30 Nov true of the session rows and of an alert target that is the person's own address (cloud/src/privacy.ts).
  { id: "erase", icon: "trash-2", right: "Erasure", art: "GDPR Art. 17", line: "A person's name becomes a pseudonym; e-mail, passkeys, sessions and alert address are deleted at once.", route: "POST /v1/users/{id}/erase" },
  { id: "leave", icon: "log-out", right: "Leaving", art: "Offboarding", line: "After the export, the owner's passkey ends it; the books go 30 days later, or are archived seven years if you ask.", route: "POST /v1/offboarding" },
];

export const PRIVACY_CSS = `.pv-trust { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
.pv-trust li { display: flex; gap: 12px; align-items: center; padding: 14px 16px; border-radius: 16px; background: var(--surface); border: 1px solid var(--border); font-size: 16px; line-height: 1.35; }
.pv-trust li b { display: block; font-size: 16px; } .pv-trust li span.t { color: var(--muted); font-size: 14px; }
.pv-trust .ic, .pv-sec .ic { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: var(--accent-soft); color: var(--text); flex: none; }
.pv-sec { padding: 20px; display: grid; gap: 14px; min-width: 0; }
.pv-sec h2 { margin: 0; display: flex; align-items: center; gap: 10px; font-size: 18px; letter-spacing: -.01em; }
.pv-sec .sub { margin: 0; color: var(--muted); font-size: 16px; line-height: 1.45; }
/* Where data lives: three zones. */
.pv-map { display: grid; gap: 10px; grid-template-columns: 1.6fr 1fr 1fr; }
.pv-zone { border-radius: 16px; padding: 14px; display: grid; gap: 8px; align-content: start; border: 1.5px dashed var(--border); }
.pv-zone.eu { border-style: solid; border-color: var(--track); background: var(--raise); }
.pv-zone h3 { margin: 0; font-size: 14px; font-weight: 600; color: var(--muted); }
.pv-zone.eu h3 { color: var(--text); }
.pv-zone ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.pv-zone li { display: flex; gap: 10px; align-items: center; padding: 10px 12px; border-radius: 12px; background: var(--surface); border: 1px solid var(--border); font-size: 14px; line-height: 1.3; }
.pv-zone li .i { flex: none; color: var(--text); } .pv-zone.open li .i, .pv-zone.out li .i { color: var(--muted); }
.pv-zone li small { display: block; color: var(--muted); font-size: 14px; }
@media (max-width: 800px) { .pv-map { grid-template-columns: minmax(0, 1fr); } }
/* Rights. */
.pv-rights { display: grid; gap: 10px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.pv-rights article { display: grid; gap: 8px; align-content: start; padding: 16px; border-radius: 16px; background: var(--sunken); }
.pv-rights h3 { margin: 0; display: flex; align-items: center; gap: 10px; font-size: 16px; }
.pv-rights h3 .i { color: var(--text); }
.pv-rights small.art { color: var(--muted); font-size: 14px; font-weight: 600; margin-top: -4px; }
.pv-rights p { margin: 0; font-size: 16px; line-height: 1.45; }
.pv-rights code { justify-self: start; font: 600 14px/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; padding: 4px 8px; border-radius: 8px; background: var(--surface); border: 1px solid var(--border); overflow-wrap: anywhere; }
@media (max-width: 800px) { .pv-rights { grid-template-columns: minmax(0, 1fr); } }
/* Retention: three lanes on one time axis. */
.pv-time { display: grid; gap: 10px; }
.pv-lane { display: grid; grid-template-columns: minmax(150px, 34%) minmax(0, 1fr); gap: 12px; align-items: center; font-size: 14px; }
.pv-lane b { display: block; font-size: 16px; } .pv-lane small { color: var(--muted); font-size: 14px; }
.pv-bar { position: relative; height: 14px; border-radius: 7px; background: var(--sunken); overflow: hidden; }
.pv-bar i { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 7px; background: var(--muted); transform-origin: left; }
.pv-bar i.now { width: 3%; background: var(--ok); } .pv-bar i.short { width: 8%; background: var(--raise); } .pv-bar i.seven { width: 100%; }

.pv-axis { display: grid; grid-template-columns: minmax(150px, 34%) minmax(0, 1fr); gap: 12px; font-size: 14px; color: var(--muted); }
.pv-axis span:last-child { display: flex; justify-content: space-between; }
@media (max-width: 560px) { .pv-lane, .pv-axis { grid-template-columns: minmax(0, 1fr); gap: 4px; } .pv-axis span:first-child { display: none; } }
/* Services. */
table.pv-sp { width: 100%; border-collapse: collapse; font-size: 14px; }
table.pv-sp th, table.pv-sp td { text-align: left; padding: 9px 10px 9px 0; border-top: 1px solid var(--border); vertical-align: top; }
table.pv-sp thead th { font-size: 14px; color: var(--muted); font-weight: 600; border-top: 0; }
table.pv-sp td.w { color: var(--muted); }
.pv-names { margin: 0; font-size: 16px; line-height: 1.6; } .pv-names span { color: var(--muted); }
.pv-sec details.fold { min-width: 0; overflow-x: auto; }
@media (max-width: 640px) { table.pv-sp thead { display: none; } table.pv-sp tr { display: grid; padding: 8px 0; border-top: 1px solid var(--border); } table.pv-sp th, table.pv-sp td { border: 0; padding: 2px 0; } }
.pv-contact { display: flex; flex-wrap: wrap; gap: 10px 20px; align-items: center; justify-content: space-between; }
.pv-contact p { margin: 0; font-size: 16px; }`;

/**
 * What this site itself collects (30 Nov, the owner): a pilot request from /business, its fields, purpose, basis,
 * period and recipients as src/business/pilotRequest.ts and the record of processing (R10) hold them.
 * 10 Dec (the owner): only the name and the work e-mail, and the team is told of each at once (worker/src/pilotDesk.ts).
 */
export const PILOT_PRIVACY_LINE = `A pilot request from For companies: your ${PILOT_FIELDS_WORDS}. We use it only to answer you (the steps before a contract, GDPR Art. 6(1)(b)), keep it ${PILOT_RETENTION_WORDS}, then delete it. Stored with Cloudflare and sent at once to the team, its only reader.`;
/**
 * Signing in to fill in the pilot form (20 Dec 2026, worker/src/pilotSignin.ts; 21 Dec 2026 GDPR review: Art. 13 and
 * Art. 14, the provider as the source). What the provider shares, that the sign-in sends the request, what is kept.
 */
export const PILOT_SIGNIN_LINES: readonly string[] = [
  "Signing in is optional: you can type your name and work e-mail instead.",
  "When you click Continue with GitHub, Google or Microsoft, that provider asks you to agree and then sends us your account's name and verified e-mail address (GitHub: your primary verified address). We ask for nothing else: no contacts, no files, no repositories.",
  "Signing in sends your request at once, with that name and e-mail address, once the form's own checks pass; the line under the buttons says so before you click.",
  "We keep the request and which provider you used, never a token of the provider: the access token is used once to read your name and address, then dropped.",
  "The provider learns that you signed in to Purser, as with any sign-in; what it does with that is in its own privacy notice.",
  "No AI model reads your request: a person does. An automatic guess at a request's kind ran for one day (15 December 2026) and was removed with everything it had stored.",
  `A copy of your request, or its erasure before the ${PILOT_RETENTION_WORDS}: write to the privacy address under Contact; we answer ${ANSWER_WITHIN}, to the e-mail address on the request.`,
];
/** When Purser wrote to you (22 Dec 2026; worker/src/growthDesk.ts and crmDesk.ts, docs/compliance/marketing-outreach.md "How long"). */
export const WRITTEN_TO_LINES: readonly string[] = [
  "We may write to your company once about a pilot, and follow up twice at most. The message says where we found the address and how to stop.",
  "Before we write, Claude may read a public page of your company's website, without the e-mail addresses and phone numbers on it, to see whether Purser fits.",
  "What you answer is searched once, by code and not by AI, for a request to stop and for questions, and not kept; if we do keep a message, it is sealed and deleted with the rest.",
  "Kept 90 days if we never wrote, else 12 months after the last contact. Say stop, and we erase what we hold. What stays is a sealed fingerprint of the address and of your company's website, so that we never write again. A pilot request you sent yourself stays for its own term, unless you ask us to erase it.",
];
/** What Purser's servers log (21 Dec 2026, worker/src/requestLine.ts; every Worker's invocation logs off). */
export const LOGS_LINE = "Our servers log one line per request: the method, the page's path without its query, the status and the time taken; no network address, no browser, no location. Kept at most 7 days at Cloudflare. Attacks are logged with the network address cut short, a year (security).";
/**
 * The trial (/pilot, cloud/src/try/pilotFive.ts; 22 Dec 2026): its days and its most invoices, held equal to the code by
 * test/claims-true.test.ts, and what the notice says of the invoices a visitor uploads there.
 */
export const TRIAL_DAYS = 7, TRIAL_INVOICES = 10;
/** Whose data Purser holds today, in one sentence (/privacy and the legal pages; the DPIA and the interests' assessments repeat it). */
export const HELD_LINE = `No customer's books are held yet. The trial keeps the invoices a visitor uploads for ${TRIAL_DAYS} days.`;
export const TRIAL_PRIVACY_LINES: readonly string[] = [
  `What we keep: at most ${TRIAL_INVOICES} invoices (PDF) you add, what Purser reads in them, the company name you type, your limit and your signatures. Of your sign-in only a sealed fingerprint of the account's number, never your e-mail address.`,
  `How long: ${TRIAL_DAYS} days, or until you press Delete now. A legal hold can keep it longer. Cloudflare's own backups of the database last up to 30 days more.`,
  "Who reads them: Claude (Anthropic, United States), unless you choose Read without AI; then no invoice text goes to Anthropic.",
  "Where: in the demo's database (western Europe is asked for, not guaranteed) and in the trial's own engine, a separate store made in the EU.",
  "Once the nightly off-site copy is switched on, a sealed copy is kept at a second place too. Purser's code never deletes that copy, and how long it stays is not fixed yet.",
];
/**
 * The Dutch summary (21 Dec 2026, the owner's request: a Dutch section). Plain words, the same facts as the page; the
 * English page and the record (docs/compliance/gdpr.md) are the full text.
 */
export const DUTCH_SUMMARY: readonly string[] = [
  "Wie: Purser, een eenmanszaak in Nederland (KvK 99470160). De eigenaar is verwerkingsverantwoordelijke. Vragen: privacy@purseragent.com.",
  "Pilotaanvraag: je naam en zakelijke e-mailadres, en wat je zelf toevoegt (telefoon, plaats, opmerking, een voorbeeldfactuur). Alleen om je aanvraag te beantwoorden (AVG art. 6 lid 1 sub b). Bewaard 12 maanden, een voorbeeldfactuur hoogstens 90 dagen. Geen AI leest je aanvraag.",
  "Hebben wij je bedrijf geschreven? Claude kan vooraf een openbare pagina van je website lezen, zonder de e-mailadressen en telefoonnummers. Je antwoord doorzoekt code één keer op een verzoek om te stoppen en op vragen, en we bewaren het niet; bewaren we een bericht wel, dan versleuteld en tot de rest wordt verwijderd: 12 maanden na het laatste contact. Zeg stop en we wissen het; alleen een versleutelde vingerafdruk van het adres en de website blijft over, en een pilotaanvraag die je zelf stuurde.",
  `De proef (/pilot): we bewaren hoogstens ${TRIAL_INVOICES} facturen (pdf), wat Purser erin leest, de bedrijfsnaam, je limiet en je handtekeningen. Weg na ${TRIAL_DAYS} dagen, of zodra je op Nu wissen drukt; back-ups van de database blijven tot 30 dagen langer staan. Staat de nachtelijke kopie op een tweede plek aan, dan blijft die versleuteld bewaard; daarvoor is nog geen einddatum. De database van de proef is aangevraagd in West-Europa, zonder garantie; de eigen engine van de proef, een aparte opslag, staat in de EU.`,
  "Met een pilotsleutel krijg je een testbedrijf. Purser telt welke stappen daar zijn gezet: hoeveel, wanneer en op hoeveel dagen, en je antwoord op één vraag. Zonder leverancier, bedrag of naam, en zonder cookie.",
  "Claude (Anthropic, Verenigde Staten) leest de facturen van een pilot en van de proef, tenzij je dat uitzet; dan gaat er geen factuurtekst naar Anthropic.",
  "Inloggen met GitHub, Google of Microsoft is optioneel: de dienst stuurt ons alleen je naam en geverifieerde e-mailadres, en inloggen verstuurt je aanvraag meteen. We bewaren geen token.",
  "Geen trackingcookies en geen advertenties. Alleen cookies die nodig zijn voor wat je zelf doet (inloggen, de demo), elk hooguit 12 uur. We tellen zelf hoe vaak twee pagina's worden geopend, zonder cookies en zonder iets over jou. Op geen enkele pagina draait een script van een ander bedrijf.",
  "Serverlogs: per verzoek de methode, het pad, de status en de duur; geen IP-adres, geen browser, geen locatie; hooguit 7 dagen. Aanvallen leggen we wel vast met een ingekort IP-adres, een jaar lang (beveiliging).",
  `Beveiliging in Purser Cloud telt hoe een persoon, sleutel of agent normaal werkt: uren, land, soort handeling en de hoogte van het hoogste bedrag. Alleen aantallen, over ${BASELINE_DAYS} dagen, elke dag opnieuw; geen beoordeling van iemands werk, nooit naar een AI-model.`,
  "Ask Purser in de demo stuurt je vraag naar Anthropic (Claude) in de Verenigde Staten; voor die doorgifte noemen de voorwaarden van Anthropic de modelcontractbepalingen van de EU, en onze eigen beoordeling daarvan is nog een concept. Zet er geen echte persoonsgegevens in.",
  "Je rechten: inzage, correctie, verwijdering, beperking, bezwaar en overdraagbaarheid. Mail privacy@purseragent.com; we antwoorden binnen een maand, op het e-mailadres dat we al van je hebben. In Purser Cloud download je je eigen gegevens zelf (GET /v1/me/data) en pas je je naam zelf aan.",
  "Klacht? Bij de Autoriteit Persoonsgegevens (autoriteitpersoonsgegevens.nl).",
];

export const PILOT_PRIVACY_ANCHOR = "#pilot-requests-the-sites-worker";

const sec = (id: string, ic: string, title: string, inner: string) => `<section class="card pv-sec" id="${id}" aria-labelledby="${id}-h"><h2 id="${id}-h"><span class="ic">${icon(ic, 20)}</span>${esc(title)}</h2>${inner}</section>`;

// The site kit (13 Dec 2026, the owner: "upgrade the ... privacy ... page"): a hero, what data goes where as a drawing
// (what is never sent too), the principles as cards and what is kept as a table. Every word from the same sources as
// the rest of the page: the third-party register (what each service receives, where), the retention rules and the code.

/** What goes where, as the register and the inventory say it; the drawing's own label repeats it for a screen reader. */
const FLOW_LABEL = "What data goes where: your browser keeps your sign-in and settings, no tracking cookie, and talks to Purser Cloud. Purser Cloud keeps a company's books and documents in its database in the EU jurisdiction. Claude (Anthropic, United States) reads the invoice text of a pilot and the trial, unless the company switches it off, and Ask Purser's questions. The Airwallex sandbox receives payees, amounts and the hash of the terms the CFO signed. The Alta testnet receives agents' addresses and amounts, public for good. Never sent in the clear: keys and secrets, held as hashes or sealed and never in an export. Purser asks for no card number; a supplier's document is read as it was sent.";
const FLOW: Record<string, Omit<DNode, "x" | "y" | "w" | "h">> = {
  browser: { id: "browser", icon: "globe", title: "Your browser", sub: ["Sign-in, settings;", "no tracking cookie"] },
  cloud: { id: "cloud", icon: "database", title: "Purser Cloud", sub: ["A company's books:", "EU jurisdiction"], tone: "key" },
  claude: { id: "claude", icon: "sparkles", title: "Claude, United States", sub: ["Invoice text, Ask Purser;", "you can switch it off"], tone: "quiet" },
  awx: { id: "awx", icon: "landmark", title: "Airwallex sandbox", sub: ["Payees, amounts,", "the signed terms' hash"], tone: "rail" },
  alta: { id: "alta", icon: "link-2", title: "Alta testnet", sub: ["Addresses, amounts:", "public, for good"], tone: "rail" },
  keys: { id: "keys", icon: "lock", title: "Keys and secrets", sub: ["Hashes or sealed;", "never in an export"], tone: "never" },
  card: { id: "card", icon: "credit-card", title: "Card numbers", sub: "None asked; invoices read as sent", tone: "never" },
};
const fat = (id: string, x: number, y: number, w = 250, h = 74): DNode => ({ ...FLOW[id]!, x, y, w, h });
export function dataFlowLayouts(): { wide: Layout; narrow: Layout } {
  const wide: Layout = {
    w: 1100, h: 420,
    zones: [{ x: 360, y: 92, w: 300, h: 150, label: "European Union" }],
    nodes: [fat("browser", 0, 136), fat("cloud", 385, 136), fat("claude", 850, 10), fat("awx", 850, 136), fat("alta", 850, 262), fat("keys", 250, 320), fat("card", 590, 320)],
    links: [
      { a: "browser", b: "cloud", label: "you sign in" },
      { a: "cloud", b: "claude", from: "r", to: "l", dash: true }, { a: "cloud", b: "awx", from: "r", to: "l" }, { a: "cloud", b: "alta", from: "r", to: "l" },
      { a: "keys", b: "cloud", from: "t", to: "b", cut: true }, { a: "card", b: "cloud", from: "t", to: "b", cut: true },
    ],
  };
  const nodes = column(["browser", "cloud", "claude", "awx", "alta", "keys", "card"].map((id) => FLOW[id]!), { w: 290, h: 70, gap: 30, x: 20, y: 8 });
  const narrow: Layout = {
    w: 330, h: nodes.at(-1)!.y + 78, nodes,
    links: [{ a: "browser", b: "cloud" }, { a: "cloud", b: "claude", dash: true }, { a: "cloud", b: "awx", from: "r", to: "r" }, { a: "cloud", b: "alta", from: "l", to: "l" }, { a: "keys", b: "alta", cut: true }],
  };
  return { wide, narrow };
}

/** The principles, each a card: a fact the page states further down, from its source. */
export const PRINCIPLES: readonly { icon: string; title: string; line: string }[] = [
  { icon: "globe", title: "Built in the Netherlands (EU)", line: "" },
  { icon: "database", title: "Data placed in the EU", line: "A company's database and documents" },
  { icon: "shield-check", title: "GDPR rights in the product", line: "Access, export and erasure, each a route" },
  { icon: "ban", title: "No tracking", line: "No tracking cookies, cookieless counting" },
  { icon: "lock", title: "Secrets never in the clear", line: "Hashes or sealed; never in an export" },
  { icon: "credit-card", title: "No card numbers", line: "None asked; documents read as sent" },
];

/** How people normally act, counted for security (25 Dec 2026, src/guard/behaviour.ts): the same as "Your data" in Purser Cloud says (cloud/src/yourData.ts). It misses some, by its own measurement (docs/security/behaviour-eval.json), and judges nobody who is new: the line says both. */
export const USUAL_WAY_LINE = `Security in Purser Cloud counts how a person, an API key or an agent normally works: on how many days at which hour, from which country, with which kinds of act, and roughly how high the highest amount was. So it can notice when somebody else acts in your name, but not always, and only after about ${MIN_SPAN_DAYS / 7} weeks of use. Then the owners are told, or an approval asks one more passkey check. Only counts, over ${BASELINE_DAYS} days, made anew every day; no judgement of anybody's work, never sent to an AI model, in your own data copy, and gone on erasure or leaving.`;

/** What is kept, where and for how long: the retention rules in one table. */
export function keptRows(): { icon: string; what: string; where: string; how: string }[] {
  const signin = BROWSER_STORAGE[0]!, minutes = /\((?:[^)]*?)(\d+ minutes)\)/.exec(signin.what)?.[1];
  if (!minutes) throw new Error("/privacy: the sign-in's storage no longer says how many minutes it lasts");
  return [
    { icon: "users", what: "Personal data: name, e-mail, passkeys, sessions", where: "Purser Cloud", how: "Gone at once on erasure or leaving; the name becomes a pseudonym" },
    { icon: "clock", what: "Sessions, links, exports", where: "Purser Cloud", how: "Expire on their own" },
    { icon: "file-text", what: "Books and audit chain", where: "Purser Cloud, EU", how: `After leaving: ${LEAVE_GRACE_DAYS} days, or seven years if you ask` },
    { icon: "mail", what: "A pilot request", where: "Cloudflare", how: PILOT_RETENTION_WORDS },
    { icon: "globe", what: "Your sign-in in this tab", where: `Your browser (${signin.store})`, how: minutes },
  ];
}
export const PRIVACY_KIT_CSS = `.pv-pr { list-style: none; margin: 0; padding: 0; }
.pv-pr .sk-card { gap: 6px; }
.pv-pr .sk-card h3 { font-size: 16px; }
main.sk .pv-sec { border-radius: 22px; padding: clamp(18px, 2.4vw, 28px); }
main.sk .pv-sec h2 { font-size: 24px; letter-spacing: -.02em; }
main.sk .pv-sec .ic, main.sk .pv-trust .ic { background: var(--card); color: var(--muted); }
main.sk .pv-zone.eu { border-color: var(--line); background: var(--raise); }
main.sk .pv-zone li, main.sk .pv-rights article { background: var(--raise); border-color: var(--line); }
main.sk .pv-zone h3, main.sk .pv-zone.eu h3 { color: var(--muted); }
.pv-kept .sk-ic { color: var(--muted); }`;

export function privacyPage(): string {
  const inventory = repoText(INVENTORY_DOC), retention = repoText(RETENTION_DOC), app = repoText("cloud/src/app.ts");
  for (const [doc, text] of [[INVENTORY_DOC, inventory], [RETENTION_DOC, retention]] as const) {
    if (!text.includes(NOT_LEGAL_ADVICE)) throw new Error(`${doc} no longer says it is ${NOT_LEGAL_ADVICE.toLowerCase()}`);
  }
  if (!inventory.includes("## Subprocessors the code calls")) throw new Error(`${INVENTORY_DOC} no longer lists the subprocessors`);
  if (!inventory.includes("## Pilot requests (the site's Worker)")) throw new Error(`${INVENTORY_DOC} no longer lists the pilot requests /privacy names`);
  for (const s of SUBPROCESSORS) if (!inventory.includes(`**${s.name}`)) throw new Error(`${INVENTORY_DOC} does not list ${s.name}`);
  for (const r of RIGHTS) {
    const [method, path] = r.route.split(" ");
    if (!app.includes(`{ method: "${method}", path: "${path}"`)) throw new Error(`cloud/src/app.ts no longer serves ${r.route}`);
  }
  if (!/seven years \(Article 2:10 BW, Article 52 AWR\)/.test(retention.replace(/\s+/g, " "))) throw new Error(`${RETENTION_DOC} no longer keeps the books seven years under Article 2:10 BW and Article 52 AWR`);
  const company = COMPANY_LEGAL ? `Purser, KvK ${COMPANY_LEGAL.kvk}` : "By its maintainer; no company registered yet";
  // The principles (13 Dec 2026), the first the controller as it is (COMPANY_LEGAL, else the maintainer). 21 Dec 2026:
  // the controller's line and the first principle stay legal regions with COMPANY_LEGAL set too, so a deployment with
  // PURSER_LEGAL_ENTITY names that one entity here as on /terms, /dpa and the footer's imprint, never two different ones.
  const principles = PRINCIPLES.map((p, i) => ({ ...p, line: i === 0 ? company : p.line }));
  // 21 Dec 2026: the controller's line and card are regions the site's Worker fills from PURSER_LEGAL_ENTITY (src/lib/legalEntity.ts).
  const trust = `<section class="sk-sec" id="principles" aria-labelledby="principles-h">${headHtml("What holds, by design", "", "principles-h")}<ul class="sk-grid pv-pr">${principles.map((p, i) => `<li class="sk-card"><div class="sk-top"><span class="sk-ic">${icon(p.icon, 20)}</span><h3>${esc(p.title)}</h3></div><p>${i === 0 ? legalRegion("company", esc(p.line)) : esc(p.line)}</p></li>`).join("")}</ul></section>
<section class="sk-sec" id="flow" aria-labelledby="flow-h">${headHtml("What goes where", "", "flow-h")}${(() => { const { wide, narrow } = dataFlowLayouts(); return diagramHtml({ id: "data-flow", label: FLOW_LABEL, wide, narrow }); })()}</section>`;
  const zones = residency();
  const zone = (z: Residency["zone"], title: string) => `<div class="pv-zone ${z}"><h3>${esc(title)}</h3><ul>${zones.filter((x) => x.zone === z).map((x) => `<li>${icon(x.icon, 18)}<span>${esc(x.what)}<small>${esc(x.where)}</small></span></li>`).join("")}</ul></div>`;
  const where = sec("where", "globe", "Where the data lives", `<div class="pv-map">${zone("eu", "European Union")}${zone("open", "Not pinned yet")}${zone("out", "Outside the EU")}</div>
    ${foldHtml("Where this is set", [`${esc("Database and documents:")} ${outLink(repoHref("cloud/wrangler.jsonc"), "cloud/wrangler.jsonc")}`, `${esc("The demo's placement, where the demo and the trial are asked to be in western Europe, which is no guarantee:")} ${outLink(repoHref("cloud/wrangler.try.jsonc"), "cloud/wrangler.try.jsonc")}`, `${esc("Every service and its location:")} ${outLink(repoHref(INVENTORY_DOC, SUBPROCESSORS_ANCHOR), "the data inventory")}`])}`);
  const rights = sec("rights", "users", "Your rights, built in", `<div class="pv-rights">${RIGHTS.map((r) => `<article id="r-${r.id}"><h3>${icon(r.icon, 20)}${esc(r.right)}</h3><small class="art">${esc(r.art)}</small><p>${esc(r.line)}</p><code>${esc(r.route)}</code></article>`).join("")}</div>
    ${foldHtml("The legal basis of every table (GDPR Art. 6(1))", [outLink(repoHref(INVENTORY_DOC, LEGAL_BASES_ANCHOR), "Legal bases, in the data inventory")])}`);
  // 30 Nov (compliance review item 4): the books are the company's; Purser keeps them seven years only on its instruction.
  const howLong = sec("how-long", "clock", "What is kept, and for how long", `<table class="sk-table pv-kept"><thead><tr><th scope="col">${esc("What")}</th><th scope="col">${esc("Where")}</th><th scope="col">${esc("How long")}</th></tr></thead><tbody>${keptRows().map((r) => `<tr><th scope="row"><span class="sk-ic">${icon(r.icon, 17)}</span>${esc(r.what)}</th><td class="m">${esc(r.where)}</td><td>${esc(r.how)}</td></tr>`).join("")}</tbody></table>
    ${foldHtml("The rules", ["The books and the audit chain stay unchanged while kept, then are deleted whole: hash chains are never edited.", `When a company leaves, it takes its export; ${LEAVE_GRACE_DAYS} days later Purser deletes its books, unless the company instructs Purser to archive them for the seven years Dutch bookkeeping law asks of it. The instruction is recorded.`, SUPPLIERS_KEPT, USUAL_WAY_LINE, "Every deletion touches one company only.", outLink(repoHref(RETENTION_DOC), "Retention and deletion")])}`);
  const group = (optional: boolean, title: string) => `<p class="pv-names"><span>${esc(title)}</span> ${SUBPROCESSORS.filter((s) => s.optional === optional).map((s) => `<b>${esc(s.name)}</b>`).join(", ")}</p>`;
  // The page names Alta (formerly Metal) once, at its first mention (src/ui/formerly.ts), so the table uses the short name.
  const table = `<details class="fold"><summary>${esc("What each receives, and where")}</summary><table class="pv-sp"><thead><tr><th scope="col">${esc("Service")}</th><th scope="col">${esc("Receives")}</th><th scope="col">${esc("Where")}</th></tr></thead><tbody>${SUBPROCESSORS.map((s) => `<tr><th scope="row"><b>${esc(s.full.replace(" (formerly Metal)", ""))}</b></th><td>${esc(s.receives)}</td><td class="w">${esc(s.where)}</td></tr>`).join("")}</tbody></table></details>`;
  const services = sec("processors", "building-2", "Who processes it", `${group(false, "Critical or important to Purser:")}${group(true, "Optional, switched on per company:")}
    ${foldHtml("What Claude's maker keeps", [
      esc("Purser reads invoices with Claude, through Anthropic's API in the United States. Anthropic deletes what goes in and what comes out within 30 days, and does not train its models on it without permission."),
      esc("Exceptions: content its safety systems flag is kept for up to two years, its safety scores for up to seven, and the law can require longer. Purser has no zero data retention agreement with Anthropic today."),
      esc("Switch Claude off, and Purser's own code reads your invoices: no invoice text goes to Anthropic."),
      outLink(ANTHROPIC_KEPT_URL, "Anthropic: how long it keeps data"),
    ])}
    ${table}
    <div class="links">${outLink(repoHref(REGISTER_FILE), "The register")}${outLink(repoHref(INVENTORY_DOC, SUBPROCESSORS_ANCHOR), "The full list")}${outLink(repoHref(INVENTORY_DOC), "Every table and file")}</div>`);
  const collected = sec("collected", "mail", "What this site collects", `<p>${esc(PILOT_PRIVACY_LINE)}</p>
    ${foldHtml("Signing in to the pilot form", PILOT_SIGNIN_LINES.map((l) => esc(l)))}
    ${foldHtml("The trial", [...TRIAL_PRIVACY_LINES.map((l) => esc(l)), esc("With a pilot key you get a test company in Purser Cloud. Purser counts how far it got, to help you and to see whether the pilot works: which steps were taken, how many, when and on how many days, and your answer to one question (yes, maybe or no)."), esc("That count never holds an amount of yours, a supplier or a person, and sets no cookie. The records behind it are the company's own and go when the company goes.")])}
    ${foldHtml("When we wrote to you", WRITTEN_TO_LINES.map((l) => esc(l)))}
    <div class="links">${outLink(repoHref(INVENTORY_DOC, PILOT_PRIVACY_ANCHOR), "Pilot requests, in the data inventory")}</div>`);
  // 30 Nov (compliance review item 1): the Art. 13 notice for what Purser itself decides, from the record of processing
  // (src/compliance/gdpr.ts CONTROLLER_ACTIVITIES): per activity its purpose, basis, the interests on (f), how long and
  // where it goes; the rights, objection included, and the authority; what the browser keeps. Folded, so the page stays short.
  const own = CONTROLLER_ACTIVITIES.map((a) => `<tr><th scope="row"><b>${esc(a.name)}</b></th><td>${esc(a.purpose)}</td><td>${esc(plain(a.basis))}${a.interests ? `<br><small>${esc(`Our interest: ${a.interests}`)}</small>` : ""}</td><td>${esc(plain(a.retention))}</td><td class="w">${esc(activityTransfers(a))}</td></tr>`).join("");
  const ownTable = `<details class="fold"><summary>${esc("Purposes, bases, retention, transfers")}</summary><table class="pv-sp"><thead><tr><th scope="col">${esc("What")}</th><th scope="col">${esc("Why")}</th><th scope="col">${esc("Legal basis")}</th><th scope="col">${esc("Kept")}</th><th scope="col">${esc("Outside the EEA")}</th></tr></thead><tbody>${own}</tbody></table></details>`;
  const controller = sec("controller", "file-text", "When Purser decides", `<p class="sub">${esc("For this site, the demo, Ask Purser, pilot requests and security, Purser itself decides.")}</p>
    <p>${esc(NO_TRACKING_LINE)}</p>
    ${ownTable}
    ${foldHtml("Your rights and complaints", [
      esc("A copy of what we hold about you (Art. 15) and its correction (Art. 16)."),
      esc("Erasure (Art. 17), and restriction while a question about it is checked (Art. 18)."),
      esc("Objection (Art. 21): to anything we do on our legitimate interest, at any time. We then stop, unless our grounds override yours or we need it for a legal claim."),
      esc(`Portability (Art. 20): your data in a common, machine-readable form (JSON).`),
      esc(`Write to the address under Contact; we answer ${ANSWER_WITHIN} (Art. 12(3)), or tell you within that month why we need two more. We check that it is you against what we already hold (the e-mail address on your request or account), never with an ID document.`),
      esc("In Purser Cloud you do it yourself: download your own data (GET /v1/me/data) and correct your name (POST /v1/me/name); an owner of your company corrects your e-mail address or erases you. For your company's books, your company decides: Purser processes them for it."),
      esc(`A vulnerability: ${SECURITY_CONTACT} (security.txt).`),
      `${esc("A complaint: to the Dutch supervisory authority, the Autoriteit Persoonsgegevens.")} ${outLink(AP_URL, "autoriteitpersoonsgegevens.nl")}`,
      esc("Outside the EEA: Ask Purser's questions, and the invoices Claude reads for a pilot or the trial, go to Anthropic in the United States, on the standard contractual clauses in Anthropic's own terms; our assessment of that transfer is a draft no lawyer has read yet. Where a service's country is not recorded, the table says so."),
      `${outLink(repoHref("docs/compliance/gdpr.md", "#purser-as-controller-art-301-and-art-13"), "The record")} ${outLink(repoHref("docs/compliance/legitimate-interest.md"), "How each interest was weighed")}`,
    ])}
    ${foldHtml("Cookies, browser storage and logs", [
      ...BROWSER_STORAGE.map((s) => esc(`${s.what[0]!.toUpperCase()}${s.what.slice(1)} (${s.store}).`)),
      ...COOKIES.map((c) => esc(`A cookie, ${c.name}, only when ${c.when}: it ${c.why}; ${c.lasts}.`)),
      esc("No other cookie: none for analytics, advertising or tracking, and each one above only after your own action, for what that action asked for."),
      esc(VISITS_LINE),
      esc(LOGS_LINE),
    ])}`);
  // 21 Dec 2026 (the owner: a Dutch section): the page's facts in Dutch, folded; the English text is the full notice.
  const dutch = `<section class="card pv-sec" id="nederlands" lang="nl" aria-labelledby="nederlands-h"><h2 id="nederlands-h"><span class="ic">${icon("globe", 20)}</span>${esc("In het Nederlands")}</h2><p><a class="pf" href="/nl/privacy" hreflang="nl">De hele verklaring</a></p><details class="fold"><summary>${esc("Samenvatting van deze privacyverklaring")}</summary><ul class="pl">${DUTCH_SUMMARY.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></details></section>`;
  const contact = `<section class="card pv-sec" id="contact" aria-labelledby="contact-h"><h2 id="contact-h"><span class="ic">${icon("mail", 20)}</span>${esc("Contact")}</h2><div class="pv-contact"><p>${legalRegion("controller", esc(controllerLine()))}<br>${esc("A question, or a request about your data:")}</p><a class="btn primary" href="mailto:${esc(PRIVACY_CONTACT)}">${icon("mail", 18)}${esc(PRIVACY_CONTACT)}</a></div><div class="links">${outLink(repoHref(ACCESSIBILITY_STATEMENT), "Accessibility statement")}</div></section>`;
  const lead = `Built for GDPR: what Purser keeps, where, for how long, and your rights as the product implements them. ${NOT_LEGAL_ADVICE}.`;
  return productPage({
    key: "privacy", title: "Privacy", h1: "Privacy", label: "Test money only", lead,
    hero: heroHtml({ pill: labelPill("Test money only"), h1: "Privacy", lead, actions: [{ href: "/privacy-statement", label: "In plain words", primary: true, icon: "file-text" }, { href: "#flow", label: "What goes where", icon: "route" }, { href: "#how-long", label: "How long", icon: "clock" }, { href: "#contact", label: "Contact", icon: "mail" }] }),
    description: "Where your data lives, who processes it, how long it is kept and how to have it deleted. Built in the Netherlands for the GDPR.",
    css: `${PRIVACY_CSS}\n${KIT_CSS}\n${PRIVACY_KIT_CSS}`,
    body: `${trust}\n${where}\n${rights}\n${howLong}\n${services}\n${collected}\n${controller}\n${dutch}\n${contact}`,
    source: `Source: ${INVENTORY_DOC}, ${RETENTION_DOC}, cloud/wrangler.jsonc, cloud/wrangler.try.jsonc and cloud/src/app.ts.`,
    real: [
      `Test money only. ${HELD_LINE}`,
      `${NOT_LEGAL_ADVICE}: the retention periods are to be confirmed with an adviser. Anthropic's and Cloudflare's own terms carry their data processing agreement, with the European Union's clauses or framework for the United States.`,
      CLOUD_RUNS_LINE,
    ],
  });
}
