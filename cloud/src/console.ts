// Purser Cloud's console: the pages a company uses in the browser, served by the same Worker as the API. One page with
// one script (the response's nonce, no inline handlers, no 'unsafe-inline'), which talks to /v1 with the person's
// passkey session as a bearer token kept in the tab (sessionStorage): no cookie, so another site cannot ride on it,
// and the Worker refuses a state change whose Origin is not this one (app.ts). Every value from the API is put on the
// page as text (textContent), never as HTML; account numbers come masked from the runner. The console reads and
// manages; it never pays: a payment is approved on the CFO's phone with Face ID, through the runner's approval flow.

import { INVOICES_PAGE_JS } from "./consoleInvoices.js";
import { INVOICE_PAGE_JS } from "./consoleInvoice.js";
import { BOOKS_PAGES_JS } from "./consoleBooksPages.js";
import { SETTINGS_PAGE_JS } from "./consoleSettingsPage.js";
import { CONNECTIONS_PAGE_JS } from "./consoleConnectionsPage.js";
import { PLATFORM_PAGE_JS } from "./consolePlatform.js";
import { CLOUD_CSS, EXTRA_CSS, ONBOARD_CSS } from "./consoleCss.js";
import { OVERVIEW_PLUS_CSS, OVERVIEW_PLUS_JS } from "./consoleOverviewPlus.js";
import { connectPiece, named } from "./aiReader.js";
import { CONSOLE_LOOK, flatten } from "./consoleLook.js";
import { ASK_BUTTON_JS } from "./ask/page.js";
import { SIGNIN_JS } from "./consoleSignIn.js";
import { TODAY_JS } from "./consoleToday.js";
import { NEWS_CSS, NEWS_JS } from "./consoleNews.js";
import { SECURITY_TOP_JS } from "./consoleSecurity.js";
import { DOOR_CSS, DOOR_JS } from "./consoleDoor.js";
import { STILL_CSS, STILL_JS } from "./consoleStill.js";
import { SEAL_CSS, SEAL_JS } from "../../src/ui/seal.js";
import { NOTE_JS } from "./consoleNote.js";
import { PAYMENT_JS } from "./consolePayment.js";
import { PREVIEW_TAGS } from "./brand.js";
import { EVENT_LINE_JS } from "../../src/ui/engineEvents.js";
import { FINDING_SENTENCES } from "../../src/ui/findingsNl.js";
import { consoleKeys, DATA_NL, I18N_JS, keysUsedIn, MESSAGES, t as tr } from "../../src/ui/i18n.js";
import { escAttr, ICON_SET, PAYABLES_CSS, svg } from "../../src/ui/payablesKit.js";

/** Purser Cloud's mark (11 Dec 2026): Purser's feather, small, inside
 * a cloud (Lucide's cloud, ISC, src/ui/lucide-LICENSE.txt), as Purser Security's is the feather inside a shield. */
const CLOUD_MARK = `<svg class="i" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/><g transform="translate(7.6 8.6) scale(.42)" stroke-width="3.4"><path d="M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z"/><path d="M16 8 2 22"/><path d="M17.5 15H9M20.2 10.5h-6.7"/></g></svg>`;
import { fromB64 } from "./crypto.js";
import { localAsset } from "./localAssets.js";
import { ACCOUNT_NAMES_NL, LEDGER_ACCOUNTS } from "../../src/ledger/accounts.js";
import { NL_DATA_PATHS, NL_EXACT, NL_JS, NL_PATTERNS } from "./consoleNl.js";
import { AIRWALLEX_LOGO_PATH } from "../../src/ui/builtOn.js";
import { AIRWALLEX_LOGO_DATA_URL } from "./awxLogo.gen.js";
import { ASSET_VERSIONS, DAY_CACHE, IMMUTABLE_CACHE, type VersionedAsset } from "../../src/ui/assetVersions.js";
import { tryPageResponse, VERIFY_URL } from "./tryPage.js";
import { TRY_FULL_PATH, tryRedirect } from "../../src/lib/tryRedirect.js";
import { pilotFivePageResponse } from "./try/pilotFivePage.js";
import { on, readSwitches } from "./try/switches.js";
import { sharedReport } from "./try/pilotFive.js";
import { usableTicketKey } from "../../src/business/pilotTicket.js";
import { LOGO_FILES } from "./try/logos.gen.js";
import { stagePageResponse } from "./try/stagePage.js";
import { NEGOTIATE_PATH, negotiatePageResponse } from "./try/negotiatePage.js";
import { UI_CSS, UI_JS } from "./consoleUi.js";
import { COLOR_CSS } from "./consoleColor.js";
import { RATIONALE_WORDS_JS } from "../../src/servers/rationaleWords.js";
import { FAQ_CSS, FAQ_JS, helpResponse } from "./consoleFaq.js";
import { NAV_GROUPS, SHELL_CSS, SHELL_JS, SHELL_WORDS, TAB_KEYS } from "./consoleShell.js";
import { CHARTS_CSS, CHARTS_JS } from "./consoleCharts.js";
import { COMPANY_CSS, COMPANY_JS } from "./consoleCompany.js";
import { MONEY_CSS, MONEY_JS } from "./consoleMoney.js";
import { PILOT_CSS, PILOT_JS } from "./consolePilot.js";
import { SHADOW_JS, VALUE_CSS } from "./consoleShadow.js";
import { PASSPORTS_JS } from "./consolePassports.js";
import { EXIT_CSS, EXIT_JS } from "./consoleExit.js";
import { REGISTER_JS } from "./consoleRegister.js";
import { PQ_JS } from "./consolePq.js";
import { AGREEMENT_CSS, AGREEMENT_JS } from "./consoleAgreement.js";
import { EVENTS_CSS, EVENTS_JS, eventsJs, type EventWords } from "./consoleEvents.js";
import { KYB_CSS, KYB_JS } from "./consoleKyb.js";
import { FIX_CSS, FIX_JS } from "./consoleFix.js";
import { OPS_CSS, OPS_JS } from "./consolePilotOps.js";
import { PILOT_ASKS_CSS, PILOT_ASKS_JS } from "./consolePilotAsks.js";
import { PILOT_KEYS_CSS, PILOT_KEYS_JS } from "./consolePilotKeys.js";
import { START_CSS, START_JS } from "./consoleStart.js";
import { WELCOME_CSS, WELCOME_JS } from "./consoleWelcome.js";
import { FOUNDER_CSS, FOUNDER_JS } from "./consoleFounder.js";
import { LIVE_CSS, LIVE_JS } from "./consoleLive.js";
import { OPENING_CSS, OPENING_JS } from "./consoleOpening.js";
import { CLOSING_CSS, CLOSING_JS } from "./consoleClosing.js";
import { FOOL_CSS, FOOL_JS } from "./consoleFool.js";
import { REPORT_CSS, REPORT_JS } from "./consoleReport.js";
import { TRACE_CSS, TRACE_JS } from "./consoleTrace.js";
import { HELD_JS } from "./consoleHeld.js";
import { SIGN_CARD_JS } from "./consoleSignCard.js";
import { BATCH_CARD_CSS } from "./batchCard.js";
import { HOLDS_CSS, HOLDS_JS } from "./consoleHolds.js";
import { MAIL_LEFT_CSS, MAIL_LEFT_JS } from "./consoleMailLeft.js";
import { RECON_CSS, RECON_JS } from "./consoleRecon.js";
import { OUTSIDE_CSS, OUTSIDE_JS } from "./consolePaidElsewhere.js";
import { OWN_BANK_CSS, OWN_BANK_JS } from "./consoleOwnBank.js";
import { PEOPLE_JS } from "./consolePeople.js";
import { WAYS_CSS, WAYS_JS } from "./consoleWays.js";
import { CASE_CSS, CASE_JS } from "./consoleCase.js";
import { BILL_CALL_CSS, BILL_CALL_JS } from "./consoleBillCall.js";
import { FINDER_CSS, FINDER_JS } from "./consoleFinder.js";
import { PAYDAY_CSS, PAYDAY_JS } from "./consolePayday.js";
import { MONTH_END_CSS, MONTH_END_JS } from "./consoleMonthEnd.js";
import { STATEMENT_CSS, STATEMENT_JS } from "./consoleStatement.js";
import { SUPPLIERS_CSS, SUPPLIERS_JS } from "./consoleSuppliers.js";
import { ORDERS_JS } from "./consoleOrders.js";
import { BOOK_CODES_CSS, BOOK_CODES_JS } from "./consoleBookCodes.js";
import { BOOK_FILES_CSS, BOOK_FILES_JS } from "./consoleBookFiles.js";
import { CREDIT_CSS, CREDIT_JS } from "./consoleCredit.js";
import { BATCH_OUT_JS } from "./consoleBatchOut.js";
import { STOPPED_JS, STOPPED_LINE_JS } from "./consoleStopped.js";
import { WALLET_CSS, WALLET_JS } from "./agentWallet.js";
import { REGISTRY_CSS, REGISTRY_JS } from "./consoleRegistry.js";
import { TABLE_CSS, TABLE_JS } from "./consoleTable.js";
import { CARD_ART_DEFS, CARD_LIVE_CSS } from "./agentCardArt.js";
import { TOKEN_LIFE_CSS, TOKEN_LIFE_JS } from "./tokenLife.js";
import { AWX_CSS, AWX_JS } from "./awxActUi.js";
import { BATCH_STEP_JS } from "./batchStep.js";
import { CHANGE_STEP_JS } from "./changeStep.js";
import { PROPOSED_CHANGE_CSS, PROPOSED_CHANGE_JS } from "./proposedChange.js";
import { AWX_UI_CSS, AWX_UI_JS } from "./awxUi.js";
import { CONNECTIONS_LOGOS_JS, CONNECTIONS_VIEW_JS } from "./connectionsView.js";
import { DOSSIER_JS } from "./consoleDossier.js";
import { RECORDS_CSS, RECORDS_JS } from "./consoleRecords.js";
import { GOV_CSS, GOV_JS } from "./consoleGov.js";
import { MAY_CSS, MAY_JS } from "./consoleMay.js";
import { PROOF_CSS, PROOF_JS } from "./consoleProof.js";
import { WAIT_CSS, WAIT_JS } from "./consoleWait.js";
import { LAPTOPS_CSS, LAPTOPS_JS } from "./consoleLaptops.js";
import { OFFBOARDING_VIEW_JS } from "./offboardingView.js";
import { APPROVAL_ANSWER_JS } from "./approvalAnswer.js";
import { SPC_JS } from "./consoleSpc.js";
import { PERMISSIONS_POLICY } from "./baseHeaders.js";
import { VOICE_CSS, VOICE_JS } from "./consoleVoice.js";
import { CONTINUITY_VIEW_JS } from "./continuityView.js";
import { APPROVAL_LOG_VIEW_JS } from "./approvalLogView.js";
import { KEYLOG_VIEW_JS } from "./keyLogView.js";
import { PQ_HYBRID_JS, PQ_WORKER_PATH } from "./pqHybridUi.js";
import { TT_CSP, ttDefaultJs } from "../../src/ui/trustedTypes.js";
import { PQ_WORKER_JS, PQ_WORKER_SHA256 } from "./pqWorker.gen.js";
import { PARTNER_VIEW_CSS, PARTNER_VIEW_JS } from "./partnerView.js";
import { SECURITY_CENTRE_CSS, SECURITY_CENTRE_JS } from "./securityCentreView.js";
import { ENCRYPTED_CSS, ENCRYPTED_JS } from "./consoleEncrypted.js";
import { SECURITY_SETTINGS_CSS, SECURITY_SETTINGS_JS } from "./securitySettingsView.js";
import { SETTINGS_CSS, SETTINGS_JS } from "./consoleSettings.js";
import { READING_CSS, READING_JS } from "./consoleReading.js";
import { COMPANY_MARK_JS } from "./companyMark.js";
import { HUB_CSS, HUB_JS } from "./consolePilotHub.js";
import { FAST_CSS, FAST_JS } from "./consoleFast.js";
import { STAGE_CSS, STAGE_JS } from "./consoleStage.js";
import { scriptJson } from "../../src/lib/scriptJson.js";
import { SANDBOX_MORE_CSS, SANDBOX_MORE_JS } from "./consoleSandboxMore.js";
import { OWN_INVOICE_CSS, OWN_INVOICE_JS } from "./consoleOwn.js";
import { OWN_MARKS_CSS, OWN_MARKS_JS, ownReaderJs, PDF_HIDDEN_PATH, pdfHiddenModule, READ_LIMIT_MS } from "./ownRead.js";
import { GUARD_VIEW_JS } from "./guardView.js";
import { t0CloseLine } from "./t0Close.js";
import { SITE_ORIGIN } from "./siteHeader.js";
import { PRIVACY_NOTICE } from "./privacy.js";
import { PILOT_TERMS } from "./pilotAgreement.js";
import type { CloudEnv } from "./app.js";
import { offered } from "./oidc.js";
import { portalFile, portalPage } from "./parts/page.js";
import { APP_ICON_LINKS, cloudAppResponse } from "./pwa.js";
import { BROWSER_MARK_JS } from "./sameBrowser.js";
import { approveViewCsp, approveViewId, approveViewPage } from "./approveView.js";
import { INCIDENT_BAR, INCIDENT_CSS, INCIDENT_JS } from "./breach/consoleIncident.js";
import { BREACH_DESK_PATH, breachDeskCsp, breachDeskPage } from "./breach/page.js";
import { BREACH_CARD_PATH, breachCard, breachCardCsp } from "./breach/card.js";
import { keyPage, keyPageCsp, keyPageOf } from "./askKeyPage.js";
import { CFO_STOP_PATH, cfoStopCsp, cfoStopPage } from "./cfoStop.js";
import { ADMIN_PASSKEY_PATH, adminPasskeyCsp, adminPasskeyPage } from "./adminPasskeyPage.js";
import { SESSION_JS } from "./sessionWarn.js";
import { INVOICE_LIST_JS } from "./invoiceList.js";
import { PRINT_CHECKS_CSS, PRINT_CHECKS_JS } from "./printChecks.js";
import { EASY_JS, EVERYONE_CONSOLE_CSS, EVERYONE_WORDS, KEEPER_JS, READ_JS, SAY_JS, SIGN_SAY_JS } from "./everyone.js";
import { DESIGN_PARTNER_URL } from "../../src/config/brand.js";

const ICONS = ["database", "wallet", "calendar-range", "clock", "inbox", "octagon-x", "chevron-right", "circle-check", "triangle-alert", "circle-minus", "file-text",
  "feather", "smartphone", "download", "mail", "scan-face", "users", "key-round", "log-out", "arrow-left", "flask", "x", "arrow-down-left", "arrow-up-right", "shield-check", "copy",
  "bot", "credit-card", "link-2", "external-link", "receipt", "ban", "snowflake", "landmark", "check", "lock", "circle-dot", "chevron-down", "sparkles", "arrow-right", "zap", "info", "layout-dashboard", "arrow-left-right", "file-check", "settings-2", "play", "search", "coins",
  "house", "plug", "flag", "menu", "book-open", "circle-user", "chevrons-up-down", "sliders-horizontal"];

// The menu's pages in their groups (consoleShell.ts NAV_GROUPS and TAB_KEYS): each group's name over its pages (none over
// Home), each page's name from the catalogue (data-t, so Dutch re-words it). Hidden until the company has them: Claude
// (once connected), a pilot company's own pages.
const HIDDEN_TABS = new Set(["claude", "pilot", "sandbox", "onboarding", "exit"]);
const MENU_HTML = NAV_GROUPS.map(([g, pages]) => (g === "overview" ? "" : `<span class="ng" data-sg="${g}">${escAttr((SHELL_WORDS.en as Record<string, string>)[`g_${g}`] ?? g)}</span>`)
  + pages.map((k) => { const key = TAB_KEYS[k]; return `<a href="#/${k}" data-tab="${k}"${key ? ` data-t="${key}"` : ""}${HIDDEN_TABS.has(k) ? " hidden" : ""}>${key ? tr("en", key as Parameters<typeof tr>[1]) : "Claude"}</a>`; }).join("")).join("");

// The page's frame in English (the default); the script re-words it in Dutch when the person chose Dutch: the menu, the
// line on top (where you are, Ask Purser, Help, Stop all payments, your account), what every page must say, the page.
const BODY = `
<a class="skip" id="skip" href="#view">${EVERYONE_WORDS.en.skip}</a>
<div class="appbar" role="region" aria-label="${escAttr(tr("en", "cs.appbar_label"))}"><div class="wrap">
<div class="cosw" id="cosw"><a class="abrand" href="#/overview" aria-label="Purser Cloud"><span class="mk">${CLOUD_MARK}</span></a><a class="co" id="co" href="#/company"></a><button type="button" class="co-more" id="co-more" aria-haspopup="menu" aria-expanded="false" aria-controls="co-menu" aria-label="Switch company" hidden>${svg("chevrons-up-down", 17)}</button><span class="co-menu" id="co-menu" role="menu" aria-label="Switch company" hidden></span></div>
<button type="button" class="kbtn" id="kbtn" aria-haspopup="dialog">${svg("search", 17)}<span class="kt">Search</span> <kbd>⌘K</kbd></button>
<nav class="apptabs" id="tabs" aria-label="${tr("en", "app.pages")}">${MENU_HTML}</nav>
<a class="rqp" id="rqp" href="${SITE_ORIGIN}/pilot" hidden></a></div></div>
<main id="main"><div class="ctop"><button type="button" class="sbx" id="sbx" aria-pressed="false">${svg("panel-left", 17)}</button><nav class="crumbs" id="crumbs" aria-label="Breadcrumb"></nav><span id="top-slot"></span>
<span class="tm-w"><button type="button" class="tb tb-i" id="helpbtn" aria-haspopup="true" aria-controls="helpmenu" aria-label="Help" title="Help">${svg("circle-help", 19)}</button><span class="tmenu" id="helpmenu" hidden></span></span>
<button type="button" class="tb stop-all" id="stopbtn" aria-haspopup="dialog" hidden>${svg("octagon-x", 17)}<span class="tw">Stop all payments</span></button>
<span class="tm-w"><button type="button" class="tb tb-i" id="acctbtn" aria-haspopup="true" aria-controls="acct">${svg("circle-user", 20)}</button><span class="tmenu" id="acct" hidden><span id="who"></span><button type="button" id="out" title="${tr("en", "cs.sign_out")}" aria-label="${tr("en", "cs.sign_out")}">${svg("log-out", 16)}<span class="ol">Sign out</span></button></span></span></div>
<div class="demo-ribbon" id="demo" hidden><p class="dr">${svg("flask", 14)}<span class="dr-full" data-t="cs.demo.ribbon">${tr("en", "cs.demo.ribbon")}</span><span class="dr-short">${SHELL_WORDS.en.demo_short}</span><a href="#/sign-in" id="demo-out"><span class="lw" data-t="cs.demo.leave">${tr("en", "cs.demo.leave")}</span><span class="lv">${SHELL_WORDS.en.demo_leave}</span></a></p></div>
<div class="sandboxbar" id="sandboxbar" role="note" hidden><p data-t="cs.sandbox.bar">${tr("en", "cs.sandbox.bar")}</p></div>
<div class="stopbar" id="stopbar" role="status" hidden><p>${svg("octagon-x", 16)}<span data-t="cs.stop.bar">${tr("en", "cs.stop.bar")}</span><a href="#/settings?at=estop" data-t="cs.stop.bar_link">${tr("en", "cs.stop.bar_link")}</a></p></div>
<div class="stopbar frzbar" id="frzbar" role="status" hidden><p>${svg("octagon-x", 16)}<span></span></p></div>
${INCIDENT_BAR}
<div class="wrap subnav-wrap"><nav class="subnav" id="subnav" hidden></nav></div><div class="wrap" id="view"></div></main>
<footer class="cfoot">
<p class="foot wrap" id="foot">${tr("en", "cs.foot")}</p>
</footer>
<nav class="btabs" id="btabs" aria-label="${SHELL_WORDS.en.sections}">${NAV_GROUPS.map(([g, pages, icon]) => { const more = g === "connect"; return `<a href="#/${more ? "more" : pages[0]}" data-group="${more ? "more" : g}">${svg(icon, 22)}<span class="bl">${more ? SHELL_WORDS.en.b_more : (SHELL_WORDS.en as Record<string, string>)[`g_${g}`]}</span></a>`; }).join("")}</nav>`;

// The client: plain JS (no template literals in it, so it can sit in a file as a raw string). Here: the start, the sign-in, the
// calls to /v1 and the router; each page's own part stands in its own file and comes in at its place.
const SCRIPT = String.raw`
const LS=__CATALOGUES__;
${/* The chart's account names, beside each number in a journal (the CFO review, 14 Nov): "2100 Accounts payable"; in
   Dutch, "2100 Crediteuren" (27 Nov). Picked once the page's language is known, below. */""}
const ACCOUNTS=__ACCOUNTS__;
${/* English unless Dutch was chosen on purpose: the person's own language (on their account), else a choice made in this
   page (kept in this browser). The company's language is not a reason: the cloud stores Dutch for every new company
   by default, so it cannot tell a choice from the default. The key older pages wrote (on their own, not on a
   choice) is not read: this page keeps its own. */""}
const langOf=(saved,person)=>person==='nl'||person==='en'?person:saved==='nl'?'nl':'en';
const PREF=(()=>{try{return localStorage.getItem('purser.cloud.language')}catch(e){return null}})();
const L=LS[langOf(PREF,null)];
const ACCT=ACCOUNTS[L.lang]||ACCOUNTS.en;
__I18N__
__EVENT_LINE__
${/* Face ID is Apple's name. Elsewhere the page says what the device asks for: a table of words is put right once, as it comes in (29 Dec 2026). No word a supplier wrote goes through here. */""}
const UA=navigator.userAgent,fid=(m)=>{if(/Android|Windows/.test(UA))for(const k in m)if(typeof m[k]==='object')fid(m[k]);else if(typeof m[k]==='string')m[k]=m[k].replace(/([.!?] )?Face ID/g,(x,a,at)=>{const w=NL?'vingerafdruk of pincode':'fingerprint or PIN';return a||!at?(a||'')+w[0].toUpperCase()+w.slice(1):w});return m};fid(L.m);
document.documentElement.lang=L.lang;
for(const a of document.querySelectorAll('[data-t]'))a.textContent=(a.classList.contains('tl')?' ':'')+t(a.dataset.t);
${/* The footer is written by footLine once the shell knows the session (jury round 2: a guest saw the sandbox line for
   ~1.5 s before the demo line); nothing until then. */""}
document.querySelector('#foot').textContent='';
document.querySelector('.appbar').setAttribute('aria-label',t('cs.appbar_label'));
for(const b of [document.querySelector('#out')]){b.title=t('cs.sign_out');b.setAttribute('aria-label',t('cs.sign_out'))}
const IC=__ICONS__;
const CFG=JSON.parse(document.querySelector('meta[name=purser-cloud]').content);
const NL_DATA_PATHS=__NL_PATHS__;
const $=(s)=>document.querySelector(s);
const el=(tag,cls,kids)=>{const e=document.createElement(tag);if(cls)e.className=cls;for(const k of [].concat(kids??[])){if(k===null||k===undefined||k===false)continue;e.append(typeof k==='string'?document.createTextNode(k):k)}return e};
const ic=(name)=>{const s=document.createElement('span');s.className='ic';s.innerHTML=IC[name]||'';return s};
const btn=(label,cls,icon)=>{const b=el('button','btn'+(cls?' '+cls:''),[icon?ic(icon):null,label]);b.type='button';return b};
${/* The day the figures stand at: today, or the demo company's own last day (me() sets it, and back to today once the
   person leaves the demo without a reload: review 153), so nothing reads as overdue against a clock the demo never
   reached (v1.5.2 sweep: due 17 and 23 Nov read late on 27 Nov). */""}
let today=new Date().toISOString().slice(0,10);
const view=()=>$('#view');keepFocus(view());
${/* Which opening of a page this is (route() counts them). A page that waited for its reads asks live() before it draws:
   another page may have been opened meanwhile, and a slow one is never drawn over it (22 Dec 2026). */""}
let RUN=0;const running=()=>{const n=RUN;return()=>n===RUN};
const note=(text,tone)=>el('p','note-'+(tone||'info'),srvMark(text));
${/* 11 Dec 2026 (X-591-101, empty and error states): one shape for "nothing here yet" and "this did not load": an icon, a
   title, one line, and the way on (a button or a link). Kept the class "empty" so the views' own checks still find it. */""}
const stateBox=(kind,icon,title,sub,actions)=>el('div','empty state '+kind,[el('span','st-i',[ic(icon)]),el('b','',title),el('span','st-s',srvMark(sub)),actions&&actions.length?el('div','st-a',actions):null]);
const ST_IC={paid:'circle-check',paid_elsewhere:'circle-check',ready:'circle-check',waiting_cfo:'scan-face',needs_vendor:'clock',needs_review:'triangle-alert',blocked:'octagon-x',rejected:'circle-minus',bank_file:'landmark'};
const chip=(status,words)=>el('span','st '+String(status||'').replace(/[^a-z_]/g,''),[ST_IC[status]?ic(ST_IC[status]):null,stWord(status,words)]);
${/* Who decided, without the key's id. The demo's payments were signed with a key made for its recording: its CFO (an export keeps the recorded name). */""}
const whoSaid=(by)=>/virtual test passkey/.test(by)?t('cs.demo_cfo'):String(by||'').replace(/ \((?:passkey|signed) .*$/,'').replace(/ \([^)]*\)$/,'');
${/* One name for one state, in the list, its filters, Home and Welcome: stopped by a check, or waiting for a signature. */""}
const stWord=(s,words)=>['needs_review','needs_vendor','blocked'].includes(s)?td('f_held'):s==='waiting_cfo'?t('filter.waiting_cfo'):statusWords(s,words);
const cnChip=(i)=>cnIn(i)?el('span','st paid',[ic('circle-check'),td('f_credit')]):null;
const newChip=(i)=>newSup(i)?el('span','st needs_vendor',[ic('users'),td('f_new')]):null;
${/* A form field with its label tied to it (axe select-name, production walkthrough, 3 Dec: the filters' selects had none). */""}
let FLD=0;const fld=(text,ctrl)=>{if(!ctrl.id)ctrl.id='fld-'+(++FLD);const l=el('label','',text);l.htmlFor=ctrl.id;return el('div','',[l,ctrl])};
const dl=(pairs)=>{const d=el('dl','read');for(const [k,v,cls] of pairs){if(v===null||v===undefined||v==='')continue;d.append(el('dt','',k));const dd=el('dd',cls||'');if(v instanceof Node)dd.append(v);else dd.append(...evEnds(String(v)));d.append(dd)}return d};

${/* Base64url and the passkey: WebAuthn hands out ArrayBuffers; the API takes base64url. */""}
` + BROWSER_MARK_JS + String.raw`
const b64u=(buf)=>{let s='';for(const b of new Uint8Array(buf))s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const fromB64u=(s)=>{const n=s.replace(/-/g,'+').replace(/_/g,'/');const bin=atob(n+'==='.slice((n.length+3)%4));return Uint8Array.from(bin,(c)=>c.charCodeAt(0))};
${/* What a passkey signs to sign in, step up or prove a new key (30 Nov): SHA-256("purser/signin/v1" followed by the
   server's challenge bytes), derived here, never the server's bytes as is; an approval's carries the approval tag. */""}
const signInCh=async(s)=>{const t=new TextEncoder().encode('purser/signin/v1'),n=fromB64u(s),u=new Uint8Array(t.length+n.length);u.set(t,0);u.set(n,t.length);return new Uint8Array(await crypto.subtle.digest('SHA-256',u))};
const assertionOf=(cred)=>({authenticatorData:b64u(cred.response.authenticatorData),clientDataJSON:b64u(cred.response.clientDataJSON),signature:b64u(cred.response.signature)});
const hasPasskeys=()=>!!(window.PublicKeyCredential&&navigator.credentials);
${/* A link tapped in another app (LinkedIn, Instagram, some mail apps) opens in that app's own browser, where a passkey often cannot be made (29 Dec 2026): known by its
   name, or on an iPhone by the "Safari" it leaves out. Such a browser, and one without passkeys, is told once where to go; the link is on the button. It still works there: only the
   first passkey uses it up. startLink: the link this page was opened with, in memory only; without it (after a reload) there is no button. */""}
const IN_APP=/FBA[NV]|Instagram|LinkedInApp|Snapchat|TikTok|GSA\/|; wv\)/.test(UA)||/iP(?:hone|ad|od).*AppleWebKit(?!.*Safari)/.test(UA)&&!navigator.standalone;
let startLink='';
function otherBrowser(){if(!IN_APP&&hasPasskeys())return null;
  const said=el('span','',[el('b','',inLang(['Open this link in Safari or Chrome.','Open deze link in Safari of Chrome.'])),' '+si('oth')]),b=startLink?btn(inLang(['Copy the link','Kopieer de link'])):null,box=el('div','oth',[said,b]);box.id='other-browser';said.setAttribute('role','status');
  if(b)b.onclick=async()=>{const link=startLink;try{await navigator.clipboard.writeText(link);said.textContent=inLang(['Copied. Paste it in Safari or Chrome.','Gekopieerd. Plak hem in Safari of Chrome.'])}
    catch(e){${/* No clipboard here: the link itself, chosen, to copy by hand. */""}const f=el('input','field');f.readOnly=true;f.value=link;f.setAttribute('aria-label',b.textContent);b.replaceWith(f);f.focus();f.select()}};
  return box}

${/* The session: in this tab only, gone when it closes, or once it sat idle too long (15 minutes for an owner or CFO, 30
   for the other roles) or reached 8 hours (cloud/src/auth.ts SESSION_IDLE_MS). Each answer says what is left. */""}
const KEY='purser.cloud.session';
__SESSION__
const load=()=>{try{const s=JSON.parse(sessionStorage.getItem(KEY)||'null');return s&&s.exp>Date.now()?s:null}catch(e){return null}};
const save=(s)=>{sessionEnded=false;try{sessionStorage.setItem(KEY,JSON.stringify(s))}catch(e){}};
${/* The Overview's last live Airwallex read (awxUi.ts) is kept beside it in this tab (ASVS V8.2.2) and goes with it (V8.2.3). */""}
const AWL_OV_KEY='purser.awl.ov';
const forget=()=>{fastForget();try{sessionStorage.removeItem(KEY);sessionStorage.removeItem(AWL_OV_KEY)}catch(e){}};
${/* An older page kept that read in localStorage, past sign-out: it is removed. */""}
const dropOldCopies=()=>{try{localStorage.removeItem(AWL_OV_KEY)}catch(e){}};
dropOldCopies();
let S=load();let ME=null;let notice=null;let connNote=null;let idNote=null;let sessionEnded=false;
${/* The page a session ended on, kept in this tab, so signing in again opens it (./sessionWarn.ts returnAfterSignIn: the
   same company, within half an hour, one of the console's own pages). A guest's demo keeps none. */""}
const RETURN_KEY='purser.cloud.return';
const keepPage=()=>{try{if(S&&!S.guest&&S.slug)sessionStorage.setItem(RETURN_KEY,JSON.stringify({hash:location.hash,slug:S.slug,at:Date.now()}))}catch(e){}};
${/* A sign-out on purpose, or a sign-in some other way (Google and the like, the demo): no page is kept for later. */""}
const dropPage=()=>{try{sessionStorage.removeItem(RETURN_KEY)}catch(e){}};
const takePage=(slug)=>{let v=null;try{v=JSON.parse(sessionStorage.getItem(RETURN_KEY)||'null');sessionStorage.removeItem(RETURN_KEY)}catch(e){}return returnAfterSignIn(v,slug,Date.now(),RETURN_KEEP_MS)};
${/* What a failed sign-in says to a person: plain words, never the API's (production walkthrough, 3 Dec). */""}
function signInWords(e){const st=e&&e.status;if(st===429)return t('cs.signin_busy');if(st===400||st===401||st===403||st===404)return t('cs.signin_failed');return t('cs.signin_error')}
${/* Where a company without a starter key goes: the pilot's form on the public site (src/config/brand.ts DESIGN_PARTNER_URL). */""}
const pilotLink=(words)=>{if(!/^https:\/\/[^\s"'<>]+$/.test(CFG.pilot||''))return null;const a=el('a','',words);a.href=CFG.pilot;a.rel='noopener';return a};

class Expired extends Error{}
async function api(path,o){
  o=o||{};const gets=!o.method||o.method==='GET',has=gets&&fastHas(path,o);if(has)return has;
  const token=o.token||(S&&S.token),slug=S&&S.slug;
  const headers={};if(token)headers.authorization='Bearer '+token;if(o.body!==undefined)headers['content-type']='application/json';if(o.xml!==undefined)headers['content-type']='application/xml';
  ${/* A sensitive setting needs a fresh passkey check (cloud/src/stepUp.ts): the step-up token of this session, while it lasts. */""}
  if(!o.token&&S&&S.up&&S.up.exp>Date.now())headers['x-purser-step-up']=S.up.token;
  ${/* The page's own poll in the background (o.bg) is not the person acting: it does not keep the session open. */""}
  if(o.bg)headers['x-purser-background']='1';if(path.endsWith('/approve'))headers['x-purser-browser']=brMark();
  ${/* No answer at all (offline, or lost on the way): said in the page's words, never the browser's "Failed to fetch".
     Still a TypeError: an approval whose answer was lost is told by that name (./approvalAnswer.ts answerLost). */""}
  ${/* How many that change something are on their way (renewed() below waits for them). */""}
  const does=gets?0:1;api.busy=(api.busy||0)+does;if(does)fastForget();const asked=FAST.n;
  const r=await fetch(path,{method:o.method||'GET',headers,body:o.xml!==undefined?o.xml:o.body===undefined?undefined:JSON.stringify(o.body)}).catch(()=>{throw new TypeError(t('cs.no_answer'))}).finally(()=>{api.busy-=does;if(does)fastForget()});
  ${/* How long the session has left if the person does nothing more (its idle end, moved on by this request): the warning
     two minutes before it (./sessionWarn.ts) follows it. */""}
  const left=Number(r.headers.get('x-purser-session-left'));if(!o.token&&S&&token===S.token&&r.headers.has('x-purser-session-left')&&Number.isFinite(left)){S.exp=Date.now()+left*1000-5000;save(S)}
  ${/* A 401 ends the session once; a request that was in flight beside it gets the same answer (Expired), so no page
     paints an error over the sign-in. */""}
  ${/* The passkey was made while this one was under way: the key's own session is over and the person's stands in its place
     (28 Dec 2026: on a slow line the look at the events came back with that 401 and logged out who had just made a passkey). */""}
  if(r.status===401&&!o.token&&token&&api.swap)await api.swap.then(()=>{},()=>{});
  if(r.status===401&&!o.token&&token&&S&&S.token!==token){if(gets&&S.slug===slug)return api(path,o);throw new TypeError(t('cs.no_answer'))}
  if(r.status===401&&!o.token&&(S||sessionEnded)){if(S){notice=endedWords();keepPage();sessBarOff();forget();S=null;ME=null;sessionEnded=true;go('#/sign-in')}throw new Expired('signed out')}
  if(o.raw){if(!r.ok){const j=await r.json().catch(()=>({error:r.statusText}));
    ${/* A download the server asks the passkey for (the company's export): one Face ID prompt, then the same download once more. */""}
    if(r.status===403&&j.code==='step_up_required'&&!o.token&&!o.stepped&&S){await stepUp();return api(path,Object.assign({},o,{stepped:true}))}
    throw new Error(j.error||r.statusText)}return r}
  let j=await r.json().catch(()=>({error:r.statusText}));
  ${/* A Dutch page reads Purser's own English in Dutch (cloud/src/consoleNl.ts): the sentence fields of a few read-only
     answers (NL_DATA_FIELDS), as they arrive, and an error's words always. Nothing it sends back or signs is translated. */""}
  if(NL)await nlReady();
  if(NL&&j&&typeof j==='object'){if(r.ok&&(!o.method||o.method==='GET')&&NL_DATA_PATHS.test(path))j=nxAll(j,nlFields(path));else if(typeof j.error==='string')j.error=nx(j.error)}
  ${/* The server asks for the passkey again: one Face ID prompt, then the same request once more. */""}
  if(r.status===403&&j.code==='step_up_required'&&!o.token&&!o.stepped&&S){await stepUp();return api(path,Object.assign({},o,{stepped:true}))}
  ${/* Signed in with an account, something to change (cloud/src/auth.ts PasskeyRequired): the person's passkey once, which
     makes this a passkey session, then the same request. A read that needs it never prompts: the page offers it instead. */""}
  if(r.status===403&&j.code==='passkey_required'&&!o.token&&!o.stepped&&S){if(o.method&&o.method!=='GET'){const first=S.via==='starter';await stepUp();return api(path,Object.assign({},o,{stepped:!first}))}if(!o.bg&&!o.ahead)setTimeout(()=>{if(S&&S.via&&!(S.via==='starter'&&/^#\/welcome/.test(location.hash)))askPasskeyBar()},400)}
  ${/* The answer's code, body and status go with the error (a new approval key's endorsement asks for a second step; a
     gateway's 5xx is an answer that did not arrive, cloud/src/approvalAnswer.ts). */""}
  if(r.status===503&&j.code==='platform_frozen')frozenNow();
  if(r.ok&&o.method&&!o.bg)navCountSoon();
  if(!r.ok){if(gets&&(r.status===403||r.status===404))fastKeep(path,j,asked,token);const x=new Error(plainly(j.error||r.statusText));x.code=j.code;x.body=j;x.status=r.status;throw x}
  if(gets)fastKeep(path,j,asked,token,1);
  return j}
// The passkey check before a sensitive setting (alert targets, keys, people, connector tokens): the person's own passkey
${/* signs a fresh challenge; the step-up token lasts five minutes and works with this session only. */""}
${/* A refusal written for whoever runs Purser (src/audit/checkpointer.ts), in words for the person at the button; the whole of it stays in the audit log. */""}
const plainly=(x)=>/audit_checkpoint_mismatch/.test(String(x))?t('cs.eng.locked'):srvSaid(x);
async function stepUp(){
  ${/* Looking around with the pilot key (./consoleWelcome.ts): the passkey is made now, and that proof signs the person in. */""}
  if(S&&S.via==='starter')return firstPasskey();
  if(!hasPasskeys())throw new Error(t('cs.no_passkeys'));
  let ch;try{ch=await api('/v1/auth/step-up/start',{method:'POST',stepped:true})}
  ${/* No passkey made yet, after an invite accepted with an account: made now, with what the invite left (consoleSignIn.ts). */""}
  catch(e){if(e.code!=='no_passkey')throw e;if(!pkWaiting())throw new Error(si('no_passkey'));await makeMyPasskey();ch=await api('/v1/auth/step-up/start',{method:'POST',stepped:true})}
  let cred;try{cred=await navigator.credentials.get({publicKey:{challenge:await signInCh(ch.challenge),rpId:CFG.rpId,userVerification:'required',timeout:60000}})}
  catch(e){throw new Error(e&&e.name==='NotAllowedError'?t('cs.stepup.cancelled'):(e&&e.message)||String(e))}
  const r=await api('/v1/auth/step-up',{method:'POST',stepped:true,body:{challenge_id:ch.challenge_id,credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}});
  ${/* Signed in with an account until now: the answer carries a passkey session in its place. */""}
  if(r.session){S={token:r.session,exp:Date.now()+r.session_expires_in*1000-5000,slug:S.slug};ME=null}
  S.up={token:r.step_up,exp:Date.now()+r.expires_in*1000-5000};save(S);if(r.session)await me();
}
function saveFile(blob,name){const url=URL.createObjectURL(blob);const a=el('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000)}
async function download(path,name){const r=await api(path,{raw:true});saveFile(await r.blob(),name);return r}
const idsOf=(ids,n)=>({n,ids:ids.slice(0,20).join(', ')+(n>Math.min(20,ids.length)?' …':'')});
${/* A page of the console; or the approval page a session ended on (./sessionWarn.ts returnAfterSignIn), on this origin only. */""}
const go=(h)=>{if(APPROVE_PATH.test(h))location.assign(h);else if(location.hash===h)route();else location.hash=h};

function shell(){
  document.body.className=S?'signed-in':'signed-out';pageMarks();
  ${/* 21 Nov: the company block (its page and the switcher), one session block. 26 Nov: no test-money pill; the switcher's
     workspace line says it (the demo, or the engine's test money). */""}
  if(S){sessionBlock();companyBlock();if(ME){rememberCompany(ME);menuTabs();connState().catch(()=>{})}}
  ${/* The demo company (Try as guest): one ribbon on every page says what it is, and offers the way out.
     Demo from the first paint: a guest session says so when it is stored (S.guest), before /v1/me answers. */""}
  const dm=$('#demo');if(dm){const on=!!(S&&(ME?ME.demo:S.guest));dm.hidden=!on;document.body.classList.toggle('demo',on);footLine()}
  ${/* The tester portal (cloud/src/consoleCompany.ts feedbackFab): a pilot company's Feedback button on every page. */""}
  feedbackFab();
  navSync();
}
${/* The menu for this company (12 Dec 2026; cloud/src/consolePages.ts): a pilot company's own pages (Your pilot and its
   tabs; Sandbox for any sandbox company), and the pages outside accounts payable (Receivables, Tokenisation) only
   while the company shows them (GET /v1/me pages.non_ap: hidden by default for a pilot company). Only the menu: a hidden
   page's route stays, the search finds it, and a link to it still opens it. */""}
const NON_AP_TABS=['receivables','tokenisation'];
function menuTabs(){if(!ME)return;const sb=ME.sandbox||null,pilot=!!(sb&&sb.pilot),nonAp=!(ME.pages&&ME.pages.non_ap===false);
  const show=(k,on)=>{const a=document.querySelector('#tabs a[data-tab='+k+']');if(a)a.hidden=!on};
  show('pilot',!!sb&&!!CFG.engine);show('sandbox',!!sb&&!!CFG.engine);show('airwallex',!sb||ME.demo);show('onboarding',pilot);show('exit',pilot);
  for(const k of NON_AP_TABS)show(k,nonAp)}
${/* A language chosen in the page (the person's own, or the company's for an owner who follows it): remember it in this
   browser and load the page again when it is not the page's. Signed in, the person's own language decides (langOf). */""}
function useLanguage(lang){if(lang!=='nl'&&lang!=='en')return;try{localStorage.setItem('purser.cloud.language',lang)}catch(e){}if(lang!==L.lang)location.reload()}
${/* me(): the demo company's name in the page's language ("Northwind Outdoor (demobedrijf)"), a company's own name stays. */""}
${/** What removing a passkey did to the person's API keys, by name (DELETE /v1/users/{id}/passkeys/{credential}); '' when it touched none. */""}
const keysEnded=(d)=>[['cs.keys_ended',d.keys_ended],['cs.keys_kept',d.keys_kept]].filter(([,l])=>l&&l.length).map(([k,l])=>t(k,{list:l.map((x)=>data('key',x.name)).join(', ')})).join(' ');
async function me(){if(!ME){ME=await api('/v1/me');easyFor(ME.user&&ME.user.id);
  ${/* An account's session: the page shows what the person's role may do, and the server asks their passkey when they do it. */""}
  if(ME.raises_to){ME.scopes=ME.raises_to.scopes;ME.approves=ME.raises_to.approves}
  if(NL&&ME.demo&&ME.tenant&&ME.tenant.name)ME.tenant.name=nx(ME.tenant.name);today=ME.demo&&ME.demo.as_of?String(ME.demo.as_of).slice(0,10):new Date().toISOString().slice(0,10);const want=langOf(PREF,ME.user&&ME.user.language);if(want!==L.lang)useLanguage(want);if(S)shell()}return ME}
const title=(t)=>{document.title=t?'Purser Cloud · '+t:'Purser Cloud'};
const head=(h,sub,tools)=>{return el('div','head',[el('div','',[el('h1','',h),sub?el('p','lede',sub):null]),tools?el('div','tools',tools):null])};

${/* --- Signing in -------------------------------------------------------------------------------------------------
   slug: the company, or null to let the passkey say which one it was made for (cloud/src/auth.ts companyOfPasskey). */""}
async function signIn(slug,status){
  status.replaceChildren(note(t('cs.waiting_passkey')));
  const ch=await api('/v1/auth/challenge',{method:'POST',body:slug?{tenant:slug}:{},token:'-'});
  const cred=await navigator.credentials.get({publicKey:{challenge:await signInCh(ch.challenge),rpId:CFG.rpId,userVerification:'required',timeout:60000}});
  const r=await api('/v1/auth/login',{method:'POST',token:'-',body:{...(slug?{tenant:slug}:{}),challenge_id:ch.challenge_id,credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}});
  S={token:r.session,exp:Date.now()+r.expires_in*1000-5000,slug:r.tenant||slug};save(S);ME=null;
}
${/* Lost a passkey, or a new phone (production walkthrough, 3 Dec): what exists, in plain words, and no new way in: a synced
   passkey, an owner's new invite, and that nobody should count on
   Purser's own recovery (cloud/src/recovery.ts) instead of a second way in. */""}
function lostPasskey(){
  const contact=pilotLink(t('cs.lost.contact'));
  return el('details','lost',[el('summary','',t('cs.lost.short')),el('p','lq',t('cs.lost.q')),el('p','',t('cs.lost.sync')),el('p','',t('cs.lost.owner')),
    el('p','',[t('cs.lost.platform'),contact?' ':null,contact]),el('p','',t('cs.lost.second'))]);
}

${/* ASVS V8.3.3: the person's own opt-in to the privacy notice before their passkey is made; unticked by default, and
   the button stays off until it is ticked. The version ticked is sent with the enrolment (cloud/src/privacy.ts). */""}
${/* Purser's own pages about the law, on the site, in the language of this page. */""}
const LAW={privacy:[CFG.privacyUrl,CFG.privacyUrlNl],terms:[CFG.site+'/terms',CFG.site+'/nl/voorwaarden'],use:[CFG.site+'/acceptable-use',CFG.site+'/nl/aanvaardbaar-gebruik'],cookies:[CFG.site+'/cookies',CFG.site+'/nl/cookies']};
function lawLink(k,words){const a=el('a','',words);a.href=LAW[k][NL?1:0];a.target='_blank';a.rel='noopener noreferrer';return a}
${/* A pilot key opens the company at once, so this is where the terms are accepted (Art. 6:234 BW): unticked, and the button waits for it. */""}
function termsBox(b){
  const box=el('input','');box.type='checkbox';box.id='terms-ok';
  const lb=el('label','consent',[box,el('span','',[t('cs.terms_accept'),lawLink('terms',t('cs.terms')),t('cs.terms_and'),lawLink('use',t('cs.terms_use')),t('cs.terms_read'),lawLink('privacy',t('cs.privacy_notice')),'.'])]);lb.htmlFor='terms-ok';
  lb.lastChild.append(el('span','consent-n',t('cs.terms_count')));b.disabled=true;box.onchange=()=>{b.disabled=!box.checked};return {lb,box};
}
function consentBox(b){
  const box=el('input','');box.type='checkbox';box.id='privacy-ok';
  const a=lawLink('privacy',t('cs.privacy_notice'));
  const lb=el('label','consent',[box,el('span','',[t('cs.privacy_accept'),a,' (',nb(day(CFG.privacyNotice)),').'])]);lb.htmlFor='privacy-ok';
  const was=b.disabled;b.disabled=true;box.onchange=()=>{b.disabled=!box.checked||was};
  return lb;
}

${/* --- A passkey made and enrolled: two prompts, one to make it, one to prove it by signing the enrolment's secret ----
   The sign-in passkey is P-256 (ES256) and nothing else: the server checks no other key. Some Windows PCs make no such
   key ("There was a problem saving your passkey", 16 Dec 2026), so after a save that fails the page offers the phone:
   the same request, with a hint that puts the phone's QR code first. What is asked of the key never changes. */""}
const pkPhone=(on)=>on?{hints:['hybrid']}:{};
function phoneRetry(b,o){const ph=el('button','linkish',t('cs.passkey_use_phone'));ph.type='button';ph.onclick=()=>{o.phone=true;b.click()};return el('p','',[ic('scan-face'),' ',ph])}
${/* What a failed enrolment shows: its reason, and under a passkey that was not saved the way to the phone. */""}
function passkeyFail(e,b,how){${/* On a phone "use your phone" helps nobody. */""}if(e.name==='NotAllowedError'&&/Android|iP(?:hone|ad|od)/.test(UA))return [note(t('cs.face_not_on'),'bad'),IN_APP?otherBrowser():null].filter(Boolean);const out=[note(e.name==='NotAllowedError'?t('cs.passkey_not_saved'):e.message,'bad')];if(e.name==='NotAllowedError')out.push(phoneRetry(b,how));return out}
${/* The passkey was saved, and only the log-in after it was cancelled or failed: one button, which logs in and does nothing
   else. The starter key or invite is used up, so the address and the language button open the log-in page from here. */""}
function savedLogIn(e,slug,status,put,then){siKeep=null;history.replaceState(null,'','#/sign-in');
  const b=btn(t('cs.log_in'),'primary big','scan-face');const say=(x)=>status.replaceChildren(...(x.name==='NotAllowedError'?[]:[note(signInWords(x),'bad')]));
  b.onclick=async()=>{b.disabled=true;try{await signIn(slug,status);await then()}catch(x){b.disabled=false;if(!(x instanceof Expired))say(x)}};
  put([note(t('cs.saved_log_in'),'ok'),b]);say(e)}
async function enrolPasskey(o){
  const userId=crypto.getRandomValues(new Uint8Array(16));
  ${/* Made, and only the try after it was cancelled: the next press tries that one again, and makes no second passkey on the device. */""}
  const ask={rp:{id:CFG.rpId,name:'Purser Cloud'},user:{id:userId,name:o.name,displayName:o.name},challenge:o.first?fromB64u(o.first.challenge):crypto.getRandomValues(new Uint8Array(32)),
    pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{userVerification:'required',residentKey:'required'},attestation:'none',timeout:120000,...pkPhone(o.phone)};
  ${/* A pilot's one passkey (./firstKey.ts): it signs in and signs payments, so it is made as an approval key is, for the challenge the engine drew, and its registration is its proof: one Face ID, not two. */""}
  if(o.first){const one=await (o.phone?navigator.credentials.create({publicKey:{...ask,extensions:pqExt()}}):spcCreate({...ask,extensions:pqExt()}));
    ${/* No key beside it: the server reads it out of the registration. Safari answers null here (WebKit reads the key and the PRF extension's data after it as one; seen on an iPhone, 29 Dec 2026). */""}
    return api('/v1/auth/enrol',{method:'POST',token:'-',body:{tenant:o.slug,enrolment_id:o.enrolment_id,token:o.token,credential_id:b64u(one.rawId),first:{challenge:o.first.challenge,code:o.first.code,proof:o.first.proof,registration:registrationOf(one)},privacy_notice:CFG.privacyNotice,...(o.session?{session:true}:{})}})}
  const made=o.kept&&o.kept.made||await navigator.credentials.create({publicKey:ask});
  if(o.kept)o.kept.made=made;
  const spki=new Uint8Array(made.response.getPublicKey());
  ${/* A P-256 key in SPKI ends with 0x04, x (32 bytes), y (32 bytes). */""}
  const pt=spki.slice(spki.length-65);if(pt[0]!==4)throw new Error(t('cs.not_p256'));
  const signed=await navigator.credentials.get({publicKey:{challenge:await signInCh(o.token),rpId:CFG.rpId,allowCredentials:[{type:'public-key',id:made.rawId}],userVerification:'required',timeout:120000}}).catch((e)=>{if(e&&e.name==='NotAllowedError')throw new Error(inLang(['Your passkey is made. It only has to be tried once: press the button again.','Je passkey is gemaakt. Hij moet alleen nog één keer worden geprobeerd: druk nog eens op de knop.']));throw e});
  if(o.kept)o.kept.made=null;
  return api('/v1/auth/enrol',{method:'POST',token:'-',body:{tenant:o.slug,enrolment_id:o.enrolment_id,token:o.token,credential_id:b64u(made.rawId),x:b64u(pt.slice(1,33)),y:b64u(pt.slice(33,65)),assertion:assertionOf(signed),privacy_notice:CFG.privacyNotice,...(o.session?{session:true}:{})}});
}

${/* --- First run: a new company, with the owner key Purser handed over ------------------------------------------------ */""}
function startView(q){
  title(t('cs.setup'));
  let key='',slug='',info=null,sync=null;
  ${/* An invite link (16 Dec 2026): the company's address and the starter key in the fragment, never sent to a server. They
     leave the address bar and the history as soon as this page runs, as the enrolment link's secret does; the page keeps
     them in memory. Until its file is in they stay in the address, so "Try again" opens the same invite. */""}
  const inv=q&&q.get('c')&&q.get('k')?{c:String(q.get('c')).toLowerCase(),k:String(q.get('k'))}:null;
  ${/* Until the passkey is made, changing the page's language opens the same invite again (siLang, ./consoleSignIn.ts). */""}
  if(inv){history.replaceState(null,'','#/start');siKeep='#/start?c='+encodeURIComponent(inv.c)+'&k='+encodeURIComponent(inv.k)}
  if(inv&&inviteLang(q.get('l')))return;
  ${/* Tapped again by somebody who is in: on they go. */""}
  if(inv&&S&&S.slug===inv.c&&S.via!=='starter'){history.replaceState(null,'','#/overview');return route()}
  if(inv)startLink=location.origin+'/'+siKeep+'&l='+L.lang;
  const box=el('div','card auth start'),pass=companyPass();
  ${/* The three steps in one row: numbered, the current one marked, done ones ticked; the current one's line below. */""}
  const steps=el('ol','stepper');const sub=el('p','stepsub');const status=el('div','');status.setAttribute('role','status');
  function stepItem(n,label,state){const li=el('li',state||'',[el('span','n',state==='done'?ic('circle-check'):String(n)),el('span','sl',label)]);if(state==='now')li.setAttribute('aria-current','step');return li}
  function draw(stage){
    steps.replaceChildren(
      stepItem(1,t('cs.step1'),stage>1?'done':'now'),
      stepItem(2,t('cs.step2'),stage>2?'done':stage===2?'now':''),
      stepItem(3,t('cs.step3'),stage===3?'now':''));
    pass.stage(stage);
    sub.textContent=[t('cs.step1_sub'),t('cs.step2_sub'),t('cs.step3_sub')][stage-1];
  }
  ${/* Each stage in a fresh block, so it fades in (CSS only, off for those who ask for less motion). */""}
  const body=el('div','');const stageOf=(kids)=>body.replaceChildren(el('div','stage',kids));
  ${/* Set up already, and here again by the same link: the way to the log-in page. */""}
  let way=null;const login=()=>way=el('p','hint keep',[t('cs.have_passkey')+' ',siLink(t('cs.log_in'),'#/sign-in')]);
  ${/* A key that opens nothing (28 Dec 2026): most often one that was used, by the very person who has the passkey now. So the way in stands under it. */""}
  ${/* Somebody who comes in with the link of their invite (28 Dec 2026) has nothing to set up: a welcome, the terms, one button. The key's
     field and the three steps come back only when the key does not open. */""}
  const h=el('h1','',t('cs.setup')),l=el('p','',t('cs.setup_lede'));
  const invited=()=>{const g=$('#start-go');box.classList.add('given');const st=box.querySelector('.st-state');if(st)st.textContent=inLang(['Ready','Klaar']);h.textContent=inLang(['Welcome to your pilot','Welkom bij je pilot']);l.textContent=inLang(['A company of your own to try Purser with. Test money only: nothing you do here pays anyone.','Een eigen bedrijf om Purser mee te proberen. Alleen testgeld: niets wat je hier doet betaalt iemand.']);if(g)g.textContent=inLang(['Open my pilot','Open mijn pilot']);
    const other=otherBrowser();if(other)l.after(other);
    ${/* Which company the link opens, and what it ends: said before the press to somebody who is logged in to another one, for a link that somebody else sent. */""}
    if(S&&S.via!=='starter'&&S.slug!==inv.c&&!$('#start-for')){const f=el('p','hint',[inLang(['This link opens the company ','Deze link opent het bedrijf ']),el('b','',inv.c),'.',inLang([' You are logged in to ',' Je bent hier ingelogd bij '])+S.slug+inLang([' here: opening it logs you out there.',': openen logt je daar uit.'])]);f.id='start-for';l.after(f)}};
  ${/* The link of an invite that opens nothing (29 Dec 2026): somebody who comes back the next day saw the whole welcome again, and the answer under the screen. Now the answer takes its
     place. A key that was ended was used by the passkey made with it, or a newer link was sent (./starterLink.ts): the page cannot tell which, so it says both, and the one button logs in. Any
     other reason: a new link is needed. The address is the log-in page's from here on, for a reload; the language button opens the link again, which gives the same answer (siKeep). */""}
  const deadLink=(e)=>{const used=/revoked/.test(String(e&&e.message)),said=el('div','si-st'),a=btn(si('passkey'),'primary big wide','scan-face');const in_=(w)=>{const x=siLink(w,'#/sign-in');x.onclick=(e)=>{e.preventDefault();go('#/sign-in')};return x};said.setAttribute('role','status');a.id='start-login';startLink='';history.replaceState(null,'','#/sign-in');
    h.tabIndex=-1;h.textContent=inLang(['This link does not work any more.','Deze link werkt niet meer.']);l.textContent=used?si('used'):inLang(['A link works for 7 days. Ask Purser for a new one.','Een link werkt 7 dagen. Vraag Purser om een nieuwe.']);
    ${/* Logged in at another company in this tab: out there first, or the page would show that one. */""}
    a.onclick=()=>S?switchTo('#/sign-in',inv.c):siPasskey(a,said,inv.c,null,true);
    body.replaceChildren();for(const x of [$('#start-for'),$('#other-browser'),box.querySelector('.st-state')])if(x)x.remove();
    status.replaceChildren(...(used?[a,said,el('p','hint',[si('used_p')+' ',in_(si('more'))])]:[el('p','hint',in_(t('cs.log_in')))]));(used?a:h).focus()};
  const deadKey=(e)=>{if(inv&&key===inv.k)return deadLink(e);const a=siLink(t('cs.log_in'),'#/sign-in');a.className='btn primary';a.id='start-login';if(way)way.remove();${/* Logged in at another company in this tab: out there first, or the page would show that one. */""}if(S)a.onclick=(e)=>{e.preventDefault();switchTo('#/sign-in',null)};status.replaceChildren(note(t('cs.starter_bad'),'bad'),a)};
  function stage1(){
    draw(1);
    const k=el('input','field');k.type='password';k.placeholder='pck_…';k.autocomplete='off';k.id='start-key';
    const b=btn(t('cs.continue'),'primary big');b.id='start-go';
    const lk=el('label','',t('cs.starter_key'));lk.htmlFor='start-key';
    ${/* No starter key yet: the way to one (the pilot), under the field that asks for it. */""}
    const apply=pilotLink(t('cs.apply_pilot'));
    const ok=termsBox(b);
    stageOf([lk,k,ok.lb,
      el('p','hint',t('cs.starter_note')),apply?el('p','hint nokey',[t('cs.no_starter'),' ',apply]):null,b,login()]);
    ${/* Plain words for what went wrong; the API's own reason ("not a Purser API key") stays out of the page. */""}
    k.onkeydown=(e)=>{if(e.key==='Enter'){if(ok.box.checked)b.click();else ok.box.focus()}};
    ${/* 23 Dec 2026: the key alone says which company it is for (GET /v1/me); a whole start link pasted here works too. */""}
    b.onclick=async()=>{key=keyOf(k.value);
      if(!key){status.replaceChildren(note(t('cs.starter_missing'),'bad'));return}
      if(!/^pck_/.test(key))return deadKey();
      let got;try{got=await api('/v1/me',{token:key})}catch(e){if(e.status===401||e.status===403)deadKey(e);else status.replaceChildren(note(signInWords(e),'bad'));return}
      info=got;if(!info||!info.tenant||(inv&&key===inv.k&&info.tenant.slug!==inv.c)){status.replaceChildren(note(t('cs.other_company_key'),'bad'));return}
      if(!info.user){status.replaceChildren(note(t('cs.not_owner_key'),'bad'));return}
      ${/* A pilot key opens the company at once (23 Dec 2026). */""}
      if(info.sandbox&&info.sandbox.on&&!info.owner_has_passkey){b.disabled=true;status.replaceChildren();if(S&&S.via!=='starter'&&S.slug!==info.tenant.slug){await logOff();notice=null}
        try{await lookAround(key,info)}catch(e){b.disabled=false;if(e.status===401||e.status===403)deadKey(e);else status.replaceChildren(note(signInWords(e),'bad'))}return}
      slug=info.tenant.slug;stage2()};
  }
  function stage2(){
    draw(2);status.replaceChildren();
    const name=el('input','field');name.value=info.tenant.name||'';name.id='start-name';name.oninput=()=>pass.name(name.value);pass.name(name.value);
    const b=btn(t('cs.make_passkey'),'primary big','scan-face');
    const ln=el('label','',t('cs.company_name'));ln.htmlFor='start-name';
    if(info.owner_has_passkey)b.disabled=true;
    if(!hasPasskeys()){b.disabled=true;status.append(note(t('cs.no_passkeys_short'),'bad'))}
    const how={phone:false};
    ${/* The company's language becomes the page's (16 Dec 2026): the cloud stores Dutch for a new company, and a payment's
       terms are worded in the company's language, so an English page showed them in Dutch. An owner changes it in Settings. */""}
    const nameIt=()=>api('/v1/company',{method:'POST',token:key,body:{language:L.lang,...(name.value.trim()&&name.value.trim()!==info.tenant.name?{name:name.value.trim()}:{})}});
    const inviteOf=()=>api('/v1/users/'+encodeURIComponent(info.user.id)+'/enrolment',{method:'POST',token:key});
    ${/* Or with an account first (cloud/src/consoleSignIn.ts): the owner looks around at once, and makes the passkey next. */""}
    const idps=info.owner_has_passkey?[]:idpsOn().map((p)=>idpBtn(p,si('with',{p:provName(p)}),async()=>{await nameIt();const e=await inviteOf();await idpGo(p,{invite:{enrolment_id:e.enrolment_id,token:e.token},privacy_notice:CFG.privacyNotice},{purpose:'invite'})},status));
    const pkOff=b.disabled;const c=consentBox({set disabled(v){b.disabled=v||pkOff;for(const x of idps)x.disabled=v},get disabled(){return false}});
    stageOf([ln,name,info.owner_has_passkey?note(t('cs.owner_has_passkey'),'bad'):null,c,b,...(idps.length?[el('div','or',si('or')),...idps]:[]),login(),el('p','alt',t('cs.steps_seen'))]);
    let saved=false;
    b.onclick=async()=>{b.disabled=true;try{
      await nameIt();
      status.replaceChildren(note(t('cs.follow_device')));
      const e=await inviteOf();
      await enrolPasskey({slug,name:(info.user.display_name||t('cs.owner'))+' · '+slug,enrolment_id:e.enrolment_id,token:e.token,first:e.first,phone:how.phone,kept:how});saved=true;
      status.replaceChildren(note(t('cs.passkey_saved'),'ok'));
      await signIn(slug,status);
      stage3()}catch(e){b.disabled=false;if(e instanceof Expired)return;
      if(saved)savedLogIn(e,slug,status,stageOf,stage3);else status.replaceChildren(...passkeyFail(e,b,how))}};
  }
  async function stage3(){
    draw(3);status.replaceChildren();siKeep=null;const lb=$('.si-lang');if(lb)lb.remove();
    ME=null;const m=await me();
    ${/* 22 Dec 2026: a second way in, asked for here, while the owner can still sign in (cs.lost.platform says why). */""}
    const sa=el('a','btn',t('cs.second.go'));sa.href='#/settings?at=people';const second=el('div','w5',[el('h3','',t('cs.second.h')),el('p','sub',t('cs.second.p')),sa]);second.id='second-way';
    const inbox=m.inbox?agMail(m):note(agClosed(m)?agGate(m,'g_page'):t('cs.inbox_later'));
    ${/* A sandbox company cannot sync a runner (POST /v1/sync answers sandbox_live_refused): its next step is the Sandbox page. */""}
    if(m.sandbox&&m.sandbox.on){const go=el('a','btn primary',t('cs.sbx.start'));go.href='#/sandbox';
      ${/* What to do first (16 Dec 2026; four short lines and one button since the pilot walk of 22 Dec): nothing is done for them. */""}
      const w5link=(n)=>el('li','',t('cs.w5.'+n));
      const w5=el('div','w5',[el('h3','',t('cs.w5.h')),el('ol','steps',[1,2,3,4].map((n)=>w5link(n)))]);w5.id='first-5';
      stageOf([note(t('cs.starter_gone'),'ok'),m.inbox?inbox:null,w5,go,second,el('p','alt',[(()=>{const a=el('a','',t('cs.open_console'));a.href='#/overview';return a})()])]);key='';return}
    const make=btn(t('cs.make_runner_key'),'primary','key-round');
    const out=el('div','');
    stageOf([note(t('cs.starter_gone'),'ok'),inbox,el('p','',[t('cs.connect_runner')]),make,out,el('p','sub',t('cs.runner_optional')),second,
      el('p','alt',[(()=>{const a=el('a','',t('cs.open_console'));a.href='#/overview';return a})()])]);
    make.onclick=async()=>{make.disabled=true;try{sync=await api('/v1/keys',{method:'POST',body:{name:t('cs.runner_key_name'),scopes:['sync'],expires_in_days:90}});
      out.replaceChildren(el('div','once',[el('b','',t('cs.shown_once')),t('cs.run_this'),
        el('code','cmd','PURSER_CLOUD_URL='+CFG.origin+' PURSER_CLOUD_KEY='+sync.api_key+' npm run cloud -- push')]))}catch(e){out.replaceChildren(note(e.message,'bad'));make.disabled=false}};
    key='';
  }
  ${/* The company's pass on the left (./consoleStart.ts: it says test money), the three steps on the right. */""}
  box.append(pass.el,el('div','st-main',[h,l,steps,sub,body,status]));
  siFrame(box);pass.show();stage1();
  ${/* From an invite link, or the key typed on the log-in page: filled and checked as if typed here; a link that is not well formed fills nothing. */""}
  const typed=keyIn;keyIn='';const give=!inv?typed:/^[a-z0-9][a-z0-9-]{1,40}$/.test(inv.c)&&/^pck_[A-Za-z0-9_-]{10,200}$/.test(inv.k)?inv.k:'';
  if(/^pck_[A-Za-z0-9_-]{10,200}$/.test(give)){const k=$('#start-key'),o=$('#terms-ok');if(k&&o){k.value=give;sub.textContent=t('cs.step1_given');if(inv){invited();${/* A link that was used says so at once, not after the tick. Asking uses nothing up: the key stays good. That it was asked is on record (last_used_at, ./auth.ts). */""}api('/v1/me',{token:give}).catch((e)=>{if(e.status===401||e.status===403)deadLink(e)})}for(const h of body.querySelectorAll('.hint:not(.keep)'))h.remove();o.focus({preventScroll:true})}}
  ${/* A reload, or "Open in Safari": the key left the address on purpose and is kept nowhere, so the page says where it is. */""}
  else if(!inv&&!typed)status.replaceChildren(note(inLang(['Open the link in your mail once more, or paste it here.','Open de link in je mail nog een keer, of plak hem hier.']),'info'))
}

${/* --- Overview ------------------------------------------------------------------------------------------------------ */""}
const byCur=(m)=>Object.entries(m||{}).filter(([,v])=>v!==0).sort(([a],[b])=>a.localeCompare(b));
function money(m,emptyWord){const e=byCur(m);if(!e.length)return emptyWord||t('none');const s=el('span','');s.append(el('small','',cur(e[0][0])),gap(e[0][0])+cents(e[0][1]));return s}
function others(m){const e=byCur(m).slice(1);return e.length?e.map(([c,v])=>mc(c,v)).join(' · '):''}
function tile(label,icon,value,extra,tone){const t=el('div','card tile'+(tone?' '+tone:''));const v=el('div','v num');if(value instanceof Node)v.append(value);else v.textContent=value;t.append(el('div','l',[ic(icon),label]),v);if(extra)t.append(el('div','x',extra));return t}
const initials=(n)=>{const w=String(n||'?').replace(/\([^)]*\)/g,' ').replace(/[^\p{L}\p{N} ]/gu,' ').trim().split(/\s+/).filter(Boolean);return (((w[0]||'?')[0]||'?')+((w[1]||'')[0]||'')).toUpperCase()};
${/* A name's own hue, one of eight (cloud/src/consoleColor.ts), the same name always the same colour. */""}
const hue=(n)=>{let h=0;for(const c of String(n||''))h=(h*31+c.charCodeAt(0))>>>0;return h%8};
${/* No name to take letters from (an incoming payment whose payer the rail did not say): a neutral mark, never "?". */""}
const av=(n)=>{const i=initials(n);const a=i==='?'?el('span','av2 avn',ic('users')):el('span','av2 m'+hue(n),i);a.setAttribute('aria-hidden','true');return a};
${/* A labelled bar in one hue (dataviz rule: one hue, light to dark, every part named with its value, never colour alone). */""}
function segbar(parts,label,href){const tot=parts.reduce((n,p)=>n+Math.max(0,p.v),0);const bar=el('div','seg');bar.setAttribute('role','img');bar.setAttribute('aria-label',label+': '+parts.map(p=>p.l+' '+p.t).join(', '));
  const at=[];parts.forEach((p,i)=>{if(p.v<=0||!tot)return;const s=el('span','s'+i);s.style.width=(p.v/tot*100).toFixed(2)+'%';bar.append(s);at.push([i,s])});
  if(!tot)bar.classList.add('empty');
  const items=parts.map((p,i)=>el('li',p.v>0?'':'zero',[el('i','s'+i),el('span','',p.l),el('b','num',p.t)]));
  ${/* The bar answers along its whole length and a band above and below it; each legend entry lights its part. */""}
  const hit=el('div','seghit',[bar]);
  if(at.length)chartPoint({root:hit,n:parts.length,start:at[0][0],at:(x)=>{let k=at[0][0];for(const [i,s] of at)if(x>=s.getBoundingClientRect().left-1)k=i;return k},
    anchor:(i)=>{const s=(at.find((a)=>a[0]===i)||at[0])[1].getBoundingClientRect(),b=bar.getBoundingClientRect();return at.some((a)=>a[0]===i)?{x:s.left+s.width/2,y:b.top}:{x:b.left,y:b.top}},
    mark:(i)=>{for(const [k,s] of at){s.classList.toggle('hot',k===i);s.classList.toggle('dim',i>=0&&k!==i)}},legend:items,
    tip:(i)=>({h:parts[i].l,rows:[{k:'s'+i,l:t('cs.ch.amount'),v:parts[i].t},{l:t('cs.ch.share'),v:tot?Math.round(Math.max(0,parts[i].v)/tot*100)+'%':'0%'}]}),
    href:href?(i)=>href(i):null});
  return el('div','segwrap',[hit,el('ul','legend',items)])}
const meter=(v,max)=>{const m=el('span','meter');const f=el('span','');f.style.width=(max>0&&v>0?Math.max(2,v/max*100):0).toFixed(1)+'%';m.append(f);m.setAttribute('aria-hidden','true');return m};
const toCents=(v)=>{const m=/^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(v||''));if(!m)return 0;const c=Number(m[2])*100+Number((m[3]||'').padEnd(2,'0'));return m[1]?-c:c};
${/* --- The start screen's dashboard (GET /v1/dashboard): every figure counted by the cloud from the company's own rows.
   Charts are SVG and DOM built here (no library, no inline style markup: the page's nonce policy), drawn at the card's
   own width so their words stay legible on a phone. Numbers stand at their final value; parts rise in once in view; with
   reduced motion everything simply stands. */""}
const SVGNS='http://www.w3.org/2000/svg';
const sv=(tag,attrs,kids)=>{const e=document.createElementNS(SVGNS,tag);for(const k in attrs||{})e.setAttribute(k,String(attrs[k]));for(const c of [].concat(kids??[]))if(c)e.append(c);return e};
const RM=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
${/* Jury review, 13 Nov: the count-up showed totals that were not yet the real ones (a hidden tab holds the animation for
   seconds). Every figure is written once, final, at once; only the cards' rise moves. */""}
function countUp(node,target,fmt){node.textContent=fmt(target)}
const dday=(iso)=>new Date(String(iso).slice(0,10)+'T12:00:00Z').toLocaleDateString(L.lang==='nl'?'nl-NL':'en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const kfmt=(c)=>{const a=Math.abs(c)/100;return (c<0?'-':'')+(a>=1000?(a/1000).toFixed(a>=10000?0:1).replace('.',L.lang==='nl'?',':'.')+'k':String(Math.round(a)))};
const amt=(D,c)=>mc(D.currency,Math.round(c));
function dcard(cls,title,sub,body){return el('section','card dcard rise '+cls,[el('div','dh',[el('h2','',title),sub?el('p','',sub):null]),body])}
function kpi(D,label,icon,c,sub,tone,plain){const v=el('b','num');countUp(v,c,plain?(x)=>String(Math.round(x)):(x)=>amt(D,x));return el('div','card kpi rise'+(tone?' '+tone:''),[el('span','kl',[ic(icon),label]),v,sub?el('span','ks',sub):null])}
${/* Net cash, day by day: one line, its area to zero, three gridlines, the first, middle and last day, the end value. */""}
function cashChart(D,W,tall){
  const pts=D.cash.map(p=>({d:p.day,v:toCents(p.net),i:toCents(p.in),o:toCents(p.out)}));const H=tall||Math.max(190,Math.min(300,Math.round(W*0.46))),l=48,r=14,tp=14,b=26;
  const min=Math.min(0,...pts.map(p=>p.v)),max=Math.max(1,...pts.map(p=>p.v));const X=(k)=>l+(pts.length<2?0:k/(pts.length-1))*(W-l-r),Y=(v)=>tp+(max-v)/(max-min||1)*(H-tp-b);
  const g=sv('svg',{viewBox:'0 0 '+W+' '+H,width:W,height:H,class:'chart',role:'img','aria-label':t('cs.dash.cash_title')+': '+amt(D,pts.length?pts[pts.length-1].v:0)});
  ${/* In colour (consoleColor.ts): cash above zero in sky, below zero in rose, the area fading to the zero line; the hard
     stop sits at zero (the line's just under it, so a line along zero stays sky), so a colour never says more than the figure. */""}
  const zf=(dy)=>Math.max(0,Math.min(1,(Y(0)+dy-tp)/Math.max(1,H-b-tp))).toFixed(4),z=zf(0),zl=zf(2),U={gradientUnits:'userSpaceOnUse',x1:0,x2:0,y1:tp,y2:H-b};
  const stop=(o,c,a)=>sv('stop',{offset:o,'stop-color':'var(--'+c+')','stop-opacity':a});
  g.append(sv('defs',{},[sv('linearGradient',Object.assign({id:'cashfill'},U),[stop(0,'sky',.36),stop(z,'sky',.03),stop(z,'bad',.03),stop(1,'bad',.3)]),
    sv('linearGradient',Object.assign({id:'cashline'},U),[stop(0,'sky',1),stop(zl,'sky',1),stop(zl,'bad',1),stop(1,'bad',1)])]));
  g.classList.add('chcash');
  ${/* Gridlines at zero, half the top and the top; the lowest point only when cash went clearly below zero. */""}
  const ticks=[0,max/2,max].concat(min<-max*0.08?[min]:[]);
  for(const v of ticks){const y=Y(v);g.append(sv('line',{x1:l,x2:W-r,y1:y,y2:y,class:v===0?'zero':'grid'}),sv('text',{x:l-8,y:y+4,class:'ax','text-anchor':'end'},[document.createTextNode(v===0?'0':kfmt(v))]))}
  const line=pts.map((p,k)=>(k?'L':'M')+X(k).toFixed(1)+' '+Y(p.v).toFixed(1)).join(' ');
  g.append(sv('path',{d:line+' L'+X(pts.length-1).toFixed(1)+' '+Y(0).toFixed(1)+' L'+X(0).toFixed(1)+' '+Y(0).toFixed(1)+' Z',class:'area',fill:'url(#cashfill)'}),sv('path',{d:line,class:'line',pathLength:1}));
  for(const k of [0,Math.floor((pts.length-1)/2),pts.length-1])if(pts[k])g.append(sv('text',{x:X(k),y:H-6,class:'ax','text-anchor':k===0?'start':k===pts.length-1?'end':'middle'},[document.createTextNode(dday(pts[k].d))]));
  ${/* The whole plot answers the pointer: a crosshair snaps to the nearest day, its figures in the chart's tooltip. */""}
  const e=pts[pts.length-1];if(e)g.append(sv('circle',{cx:X(pts.length-1),cy:Y(e.v),r:4.5,class:'end'}));
  const xh=sv('line',{x1:0,x2:0,y1:tp,y2:H-b,class:'xh'}),xd=sv('circle',{cx:0,cy:0,r:4.5,class:'xd'});g.append(xh,xd);
  chartPoint({root:g,n:pts.length,start:pts.length-1,
    at:(cx)=>Math.max(0,Math.min(pts.length-1,Math.round((svgX(g,W,cx)-l)/Math.max(1,W-l-r)*(pts.length-1)))),
    anchor:(i)=>svgAt(g,W,H,X(i),Y(pts[i].v)),
    mark:(i)=>{g.classList.toggle('xon',i>=0);if(i<0)return;for(const a of ['x1','x2'])xh.setAttribute(a,X(i).toFixed(1));xd.setAttribute('cx',X(i).toFixed(1));xd.setAttribute('cy',Y(pts[i].v).toFixed(1))},
    tip:(i)=>{const p=pts[i];return {h:dday(p.d),rows:[{k:'cash',l:cw('net_so_far'),v:amt(D,p.v)},{k:'fin',l:t('cs.dash.in'),v:amt(D,p.i)},{k:'fout',l:t('cs.dash.out'),v:amt(D,p.o)}]}},
    href:(i)=>pts[i].i||pts[i].o?txDay(pts[i].d):null});
  return g}
${/* Spend by who started it: one bar each, its amount and how many payments; Airwallex's declines said, never counted.
   The demo company's declines are its demo data's, so a guest reads "declined (simulated)" (judge run, 13 Nov). */""}
function spendBars(D){
  const max=Math.max(1,...D.spend.map(s=>toCents(s.amount)));const tot=D.spend.reduce((n,s)=>n+toCents(s.amount),0)||1;
  const rows=D.spend.map((s,i)=>{const f=el('span','sf');f.style.width=Math.max(1.5,toCents(s.amount)/max*100).toFixed(1)+'%';
    return el('li',s.parts?'gi':s.key==='other'?'':'g'+passHue({id:s.key}),[el('div','sl',[el('span','',tk('cs.dash.spend.'+s.key,s.label)),el('b','num',amt(D,toCents(s.amount)))]),el('span','strk',[f]),el('span','ss',[t(s.count===1?'cs.dash.n_payments_1':'cs.dash.n_payments',{n:s.count}),s.declined?el('span','dec',' · '+t(S&&S.guest?'cs.dash.declined_sim':'cs.dash.declined',{n:s.declined})):null]),s.parts?el('span','ss sp',t('cs.dash.spend_parts',{inbox:s.parts.inbox.count,inbox_amt:amt(D,toCents(s.parts.inbox.amount)),outside:s.parts.outside.count,outside_amt:amt(D,toCents(s.parts.outside.amount)),fees:amt(D,toCents(s.parts.fees))})):null])});
  const ul=el('ul','sbars',rows);
  ${/* Every row answers the pointer across its whole height; supplier invoices open the paid invoices, an agent its record. */""}
  if(rows.length)chartPoint({root:ul,n:rows.length,at:(x,y)=>{let k=0;rows.forEach((r,j)=>{if(y>=r.getBoundingClientRect().top-7)k=j});return k},
    anchor:(i)=>{const r=rows[i].querySelector('.sf').getBoundingClientRect();return {x:r.right,y:r.top}},mark:(i)=>rows.forEach((r,k)=>{r.classList.toggle('hot',k===i);r.classList.toggle('dim',i>=0&&k!==i)}),
    tip:(i)=>{const s=D.spend[i];return {h:tk('cs.dash.spend.'+s.key,s.label),rows:[{k:'bar',l:t('cs.ch.amount'),v:amt(D,toCents(s.amount))},{l:t('cs.ch.share'),v:Math.round(toCents(s.amount)/tot*100)+'%'},{l:t('cs.ch.payments'),v:String(s.count)}].concat(s.declined?[{l:t(S&&S.guest?'cs.dash.declined_sim':'cs.dash.declined',{n:s.declined}),v:''}]:[])}},
    href:(i)=>{const k=D.spend[i].key;return D.spend[i].parts?'#/invoices?f=paid':k==='other'?'#/transactions':'#/agents?a='+encodeURIComponent(k)}});
  return ul}

${/* --- The engine (test money, on its stand-in bank) -----------------------------------------------------------------
   Only a page whose config says engine true asks /v1/engine: a cloud with no engine answers 404 there, so its page never
   asks and looks as it always did. The answer is kept for the signed-in session; engineStale() has it asked again.
   No answer (the network, a 5xx) is not "no engine": it is never kept, ENG.down says it, and ENG.last holds the last answer
   of this session, so the stop button and its banner stay where they were (stopKnown). */""}
const ENG={token:null,p:null,down:false,last:null,t:0,n:0};
function engineStatus(){
  ${/* The demo company has no engine (its guests only read): it is never asked, so no 404 lands in the browser's console.
     What it knew of the company signed in before goes with it: no banner of that company's stop over the demo. */""}
  if(!CFG.engine||!S||S.guest){Object.assign(ENG,{token:null,p:null,down:false,last:null,n:0});return Promise.resolve(null)}
  if(ENG.token!==S.token)Object.assign(ENG,{token:S.token,p:null,down:false,last:null,n:0});
  if(!ENG.p){const token=S.token,mine=()=>ENG.token===token;
    const p=ENG.p=api('/v1/engine',{bg:ENG.n>0}).then((st)=>{if(mine()){ENG.down=false;ENG.last=st}return st},(e)=>{if(e instanceof Expired)throw e;
      if(mine()){ENG.down=!(e&&e.status>=400&&e.status<500&&e.status!==408&&e.status!==429);if(ENG.down){if(ENG.p===p)ENG.p=null}else ENG.last=null}return null})}
  return ENG.p}
const engineStale=()=>{ENG.p=null};
${/** What the page knows of the emergency stop: this answer, or the last one of this session while the engine does not answer. */""}
const stopKnown=(st)=>st||(ENG.down?ENG.last:null);
${/** Asks the engine for the frame of the page (its chip, the stop button, the banner); without an answer it asks again by
 *  itself, after 5 seconds, then 10, up to a minute (in the background: that does not keep the session open). */""}
function engineLook(){clearTimeout(ENG.t);if(ENG.down&&document.hidden){ENG.t=setTimeout(engineLook,5000);return}engineStatus().then((st)=>{if(!S)return;stopBar(st);
  if(ENG.down){ENG.t=setTimeout(engineLook,Math.min(60000,5000*2**ENG.n));ENG.n++}else{ENG.n=0;engineChip(!!st)}},()=>{})}
// The company switcher's workspace line says the engine is there (test money), and in its title what that means.
${/* The footer's one line: the engine's own when it runs (it pays, on a stand-in bank), else the demo company's (jury review,
   13 Nov), else the console's. */""}
var ENG_ON=false;
function footLine(){$('#foot').textContent=ENG_ON?t('cs.eng.foot'):document.body.classList.contains('demo')?t('cs.demo.line'):t('cs.foot')}
function engineChip(on){ENG_ON=!!on;if(S)companyBlock();footLine();if(ENG_ON)mailWatch()}
${/* 18 Dec 2026: an invoice that comes in by e-mail pops up on
   whatever page is open, a card with its amount that opens it. A quiet look at the engine's events every 20 s while the
   page is visible and signed in; the first look only notes where the events stand, so nothing old pops up.
   22 Dec 2026: only once this session's engine answered (engineStatus), not on ENG_ON, which a view assumes while it opens:
   a guest of the demo company has no engine, and the look got a 404. Another company starts from the beginning; a renewed session of the same one goes on. */""}
const MAILW={of:null,seq:null,timer:null,wait:[]};
${/* 22 Dec 2026 (the pilot walk): a practice invoice was made here, on purpose, so no card says it came; and no card covers a payment while someone
   reads or signs it: it waits until they are on another page. */""}
const mailNew=(e)=>e.event==='ap.received'&&!!e.fields&&e.fields.source==='email'&&!e.fields.practice&&/^AP-\d{1,8}$/.test(String(e.subject||''));
const mailQuiet=()=>/^#\/(?:invoices\/AP-|approvals)/.test(location.hash);
function mailWatch(){if(MAILW.timer)return;
  const look=async()=>{const token=S.token;if(!await engineStatus()||!S||S.token!==token)return;const of=S.slug||token;if(MAILW.of!==of){MAILW.of=of;MAILW.seq=null;MAILW.wait=[]}
    let seq=MAILW.seq??0;const fresh=[];
    for(let i=0;i<20;i++){const r=await api('/v1/engine/events?after='+seq+'&limit=200',{bg:true});const items=r.items||[];const next=Number(r.next)||0;fresh.push(...items);const moved=next>seq;if(moved)seq=next;if(items.length<200||!moved)break}
    if(!S||S.token!==token)return;const first=MAILW.seq===null;MAILW.seq=seq;if(first)return;
    MAILW.wait.push(...fresh.filter(mailNew));if(MAILW.wait.length&&!mailQuiet())MAILW.wait.splice(0).slice(-3).forEach(mailPop)};
  const tick=async()=>{MAILW.timer=setTimeout(tick,20000);if(!S||!ENG_ON||document.visibilityState==='hidden')return;try{await look()}catch(e){/* asked again on the next tick */}};
  MAILW.timer=setTimeout(tick,1500)}
function mailPop(e){const box=document.getElementById('mailpops')||document.body.appendChild(Object.assign(el('div','mailpops'),{id:'mailpops'}));
  const f=e.fields||{};const amt=f.amount&&f.currency?String(f.currency)+' '+String(f.amount):'';
  const a=el('a','mailpop',[el('span','mp-ic',[ic('mail')]),el('span','mp-t',[el('b','',t('cs.mailpop.h')),el('span','sub',[String(e.subject),amt?' · '+amt:''])]),el('span','mp-go',[ic('arrow-right')])]);
  a.href='#/invoices/'+encodeURIComponent(String(e.subject));a.setAttribute('role','status');a.onclick=()=>a.remove();
  box.prepend(a);while(box.children.length>3)box.lastElementChild.remove();setTimeout(()=>a.remove(),15000)}

${/* The panel "At work": the engine's events as lines (src/ui/engineEvents.ts), newest first, six in view and the rest
   folded. Its state belongs to the page, not to a view, so any view can mount it (workPanel()): the seq read up to, the
   lines so far, and one timer. It asks GET /v1/engine/events once when mounted, then every 800 ms while one of this
   page's engine requests is under way (engineCall) and for 10 s after the last one ended; never while the page is hidden,
   after the session ended, or once its view is gone. */""}
const lineOf=eventLineOf(L.m,ma);
const WORK={token:null,seq:0,lines:[],busy:0,until:0,timer:null,polling:null,box:null,ui:null,caught:false,onEvents:null,only:null};
const WORK_SHOWN=6,WORK_KEPT=200,WORK_EVERY=800,WORK_AFTER=10000;
function workStop(){clearTimeout(WORK.timer);WORK.timer=null;WORK.box=null;WORK.ui=null;WORK.onEvents=null}
const workOn=()=>!!(S&&WORK.box&&WORK.box.isConnected&&document.visibilityState!=='hidden');
function workNext(ms){clearTimeout(WORK.timer);WORK.timer=null;if(workOn()&&(WORK.busy>0||Date.now()<WORK.until))WORK.timer=setTimeout(workTick,ms)}
async function workTick(){WORK.timer=null;await workPoll();workNext(WORK_EVERY)}
function workPoll(){
  if(WORK.polling||!S||!WORK.box)return WORK.polling||Promise.resolve();
  const token=S.token;
  WORK.polling=(async()=>{const fresh=[];
    try{for(;;){const r=await api('/v1/engine/events?after='+WORK.seq+'&limit=200',{bg:WORK.busy===0});if(WORK.token!==token)return;const items=r.items||[];const next=Number(r.next)||0;
      fresh.push(...items);const moved=next>WORK.seq;if(moved)WORK.seq=next;if(items.length<200||!moved)break}}
    catch(e){/* an ended session has gone to sign-in; anything else is asked again on the next tick */}
    finally{WORK.polling=null}
    if(WORK.token!==token)return;
    if(fresh.length){const add=fresh.map((e)=>({n:Number(e.seq)||0,ts:e.ts,l:awxLine(lineOf(e)),s:e.subject||null}));WORK.lines=WORK.lines.concat(add).slice(-WORK_KEPT);workAdd(add);if(WORK.caught&&WORK.onEvents)WORK.onEvents(fresh)}
    WORK.caught=true})();
  return WORK.polling}
const workItem=(x)=>{const d=new Date(x.ts);const tm=el('time','',isNaN(d)?'':d.toLocaleTimeString(NL?'nl-NL':'en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit'}));tm.dateTime=String(x.ts||'');tm.title=stamp(x.ts);
  const li=el('li','',[tm,el('b',x.l.tag||'',cap(x.l.who)),el('span','',x.l.text)]);li.dataset.n=String(x.n);return li};
${/* New lines go on top of the live list; a line pushed out of the newest six moves into the fold, newest first there too.
   A step with no words of its own (the neutral line) goes straight into the fold: in view, every line says something. */""}
const foldIn=(older,li)=>{const n=Number(li.dataset.n);let at=older.firstElementChild;while(at&&Number(at.dataset.n)>n)at=at.nextElementSibling;older.insertBefore(li,at)};
function workAdd(add){const u=WORK.ui;if(!u)return;
  for(const x of add){if(WORK.only&&/^AP-\d+$/.test(String(x.s||''))&&x.s!==WORK.only)continue;if(x.l.text===L.m['cs.eng.step']){foldIn(u.older,workItem(x));continue}
    u.live.prepend(workItem(x));if(u.live.children.length>WORK_SHOWN)foldIn(u.older,u.live.lastElementChild)}
  const n=u.older.children.length;u.empty.hidden=!!u.live.children.length;u.live.hidden=!u.live.children.length;u.fold.hidden=!n;u.sum.textContent=t('cs.eng.work_earlier',{n})}
${/* 18 Dec 2026 (role review: an AP clerk on AP-0008 read other invoices' events): on an invoice's page the panel shows that
   invoice's own steps and the payment and system steps, never another invoice's. */""}
function workPanel(only){
  const box=el('section','card panel work');box.id='work';WORK.only=only||null;
  if(!S)return box;
  if(WORK.token!==S.token){clearTimeout(WORK.timer);WORK.timer=null;WORK.token=S.token;WORK.seq=0;WORK.lines=[];WORK.busy=0;WORK.until=0}
  const live=el('ol','');const older=el('ol','');const sum=el('summary','');const fold=el('details','',[sum,older]);const empty=el('p','we',t('cs.eng.work_empty'));
  box.append(el('h2','',t('cs.eng.work')),empty,live,fold);
  WORK.box=box;WORK.ui={live,older,sum,fold,empty};WORK.caught=false;WORK.onEvents=null;
  workAdd(WORK.lines);
  ${/* Catch up once; the view is in the page by then. */""}
  setTimeout(()=>{workPoll().then(()=>workNext(WORK_EVERY))},0);
  return box}
${/* A request of this page to the engine: polling runs while it is under way and for a while after. */""}
async function engineCall(path,o){WORK.busy++;workNext(0);
  try{return await api(path,o)}finally{WORK.busy=Math.max(0,WORK.busy-1);WORK.until=Date.now()+WORK_AFTER;workNext(WORK_EVERY)}}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'){clearTimeout(WORK.timer);WORK.timer=null}else workNext(0)});

${INVOICES_PAGE_JS}
${INVOICE_PAGE_JS}
${BOOKS_PAGES_JS}
${SETTINGS_PAGE_JS}
${CONNECTIONS_PAGE_JS}
// --- The router
${/* --- The platform's companies: for Purser's operator, with the platform admin token (kept in this page only) --------- */""}
${DOOR_JS}
${PLATFORM_PAGE_JS}
${/** 21 Nov: opening Purser Cloud lands on the Overview, for a guest (the demo company) as for a signed-in owner; what
 * waits for the CFO's Face ID is one click away from it. Deep links (#/invoices?f=waiting_cfo …) still open where they point. */""}
const GUEST_LANDING='#/overview';
${/** Try as guest: a read-only session for the demo company (POST /v1/auth/guest), then its pending approvals. From a link, a failure is said on the sign-in. */""}
async function guestIn(fromButton){
  try{const r=await api('/v1/auth/guest',{method:'POST',token:'-'});S={token:r.session,exp:Date.now()+r.expires_in*1000-5000,slug:r.tenant,guest:true};save(S);dropPage();ME=null;go(GUEST_LANDING)}
  catch(e){if(fromButton)throw e;notice=t('cs.guest.failed',{error:e.message});go('#/sign-in')}
}
__UI__
${/* Ask Purser in context (cloud/src/ask/context.ts): the page and the record the person views, as data on <body> that the
   button reads when it opens (a kind and a record's id, never a token); in the demo company (a guest) the agent may read it. */""}
const ASK_KINDS={'/overview':'overview','/invoices':'invoices','/transactions':'transactions','/agents':'agents','/books':'books','/archive':'audit','/settings':'policy','/tokenisation':'proof'};
function askContext(path){const b=document.body.dataset,m=/^\/invoices\/([^/]+)$/.exec(path),k=S?(m?'invoice':ASK_KINDS[path]||'overview'):'';
  if(k)b.askKind=k;else delete b.askKind;
  let id='';try{id=m?decodeURIComponent(m[1]):''}catch(e){}
  if(k&&id&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(id))b.askId=id;else delete b.askId;
  if(k&&(S.guest||(ME&&ME.demo)))b.askDemo='1';else delete b.askDemo}
${/* The last word of the page's path in the header, where a screen has a page under it: the screen says it (it loads late). */""}
let CRUMB='';const crumbSay=(run)=>{const b=$('#crumbs b');if(b&&CRUMB&&run===RUN)b.textContent=CRUMB};
${/* A page or an answer that opens with the person's passkey (403 passkey_required): what it is, and the one button (27 Dec 2026: before
   the first passkey such a page said it had failed, and trying again never helped). */""}
function keyCard(){const say=el('div',''),b=btn(S.via==='starter'?wlw('pk_b'):t('cs.sess.stay'),'primary','scan-face');say.setAttribute('role','status');b.id='key-open';
  b.onclick=async()=>{b.disabled=true;say.replaceChildren();try{await stepUp();ME=null;await route()}catch(e){if(e instanceof Expired)return;b.disabled=false;say.replaceChildren(note(e.message,'bad'))}};
  const home=el('a','btn',[t('cs.state.home')]);home.href='#/overview';
  const c=still('key',inLang(['This opens with your passkey','Dit gaat open met je passkey']),inLang(['It shows or changes how this company is protected, so Purser checks that it is you.','Hier staat hoe dit bedrijf is beveiligd. Daarom kijkt Purser eerst of jij het bent.']),[b,home]);c.append(say);return c}
const KEY_PAGES=['/security-settings','/callbacks'];
${/* anew: the same page once more, because what it was drawn from is no longer so (./consoleFast.ts). */""}
async function route(anew){
  const run=++RUN;CRUMB='';
  const h=location.hash||'#/';const [path,qs]=h.slice(1).split('?');const q=new URLSearchParams(qs||'');
  S=load();shell();askContext(path);
  ${/* The person and the demo's day first, so every page counts due and overdue from the same day (cached after once). */""}
  if(S&&!ME){try{await me()}catch(e){}if(run!==RUN)return}
  fastOpen(h,anew);sandboxBar();
  ${/* No timer of the panel "At work" outlives the view it was mounted in. */""}
  workStop();
  ${/* The emergency stop's banner is asked afresh on every page: another person's Face ID may have pulled it meanwhile. */""}
  if(S&&ME&&!frzAt){frzAt=Date.now();freezeShow(ME.frozen||null);incShow(ME.incident)}else freezeAsk().catch(()=>{});
  if(CFG.engine){engineChip(true);if(S){engineStale();engineLook()}else{clearTimeout(ENG.t);stopBar(null)}}
  const open={'/sign-in':signInView,'/sign-up':signUpView,'/start':startView,'/platform':platformView};
  try{
    if(path==='/enrol')return enrolView(q);
    if(path==='/oidc')return oidcBack(q);
    if(path==='/passkey'&&S)return passkeyNextView();
    if(path==='/deleted')return deletedView(q);
    ${/* Back from the first page: somebody who is in does not see the log-in card again (28 Dec 2026). A guest may log in, and a new link still opens. */""}
    if(S&&!S.guest&&!notice&&!keyIn&&(path==='/sign-in'||(path==='/start'&&!q.get('k')))){history.replaceState(null,'',S.via==='starter'?'#/welcome':'#/overview');return route()}
    if(open[path])return open[path](q);
    ${/* Try as guest from a link (the hands-on demo's last step, 13 Nov): the demo company opens read only, as the sign-in's
       button does; a session already open is kept. */""}
    if(path==='/guest'){if(S)return go(S.guest?GUEST_LANDING:'#/overview');view().replaceChildren(el('p','lede',t('cs.guest.opening')));return guestIn()}
    ${/* A provider's code in the address is spent or useless without a session: it leaves the browser's history at once. */""}
    if(path==='/connect'&&!S){history.replaceState(null,'','#/connections');return go('#/sign-in')}
    ${/* The phone ping's link to an agent ask: kept in this tab, so Face ID's sign-in opens the ask (./sessionWarn.ts). */""}
    if(!S&&path==='/passports'&&/^ask_[0-9a-f]{32}$/.test(q.get('ask')||'')){try{sessionStorage.setItem(RETURN_KEY,JSON.stringify({hash:'#/passports?ask='+q.get('ask'),slug:'*',at:Date.now()}))}catch(e){}}
    if(!S)return go('#/sign-in');
    ${/* Not when somebody went on meanwhile: that page's own event is on its way. */""}
    if(path==='/'||path===''){if((location.hash||'#/')===h)go('#/overview');return}
    ${/* 11 Dec: which pages this person opens, counted in this browser only (consoleOverviewPlus.ts wgUse): the Overview's quick links. */""}
    if(ME&&typeof wgUse==='function'&&/^\/[a-z-]{2,20}$/.test(path))wgUse(ME,'p:'+path);
    ${/* Back from Airwallex's or Moneybird's consent screen (GET /v1/connect/{provider}/callback put the code here, in the
       fragment, which no server sees): the signed-in owner who started it finishes the connection. */""}
    if(path==='/connect'){const p=q.get('provider');if(!['airwallex','moneybird','xero','quickbooks','exact'].includes(p))return go('#/connections');
      if(q.get('error')||!q.get('code')){connNote=[t('cs.conn.declined'),'bad'];return go('#/connections/connect')}
      history.replaceState(null,'','#/connections/connect');
      try{await api('/v1/connect/'+p+'/finish',{method:'POST',body:Object.assign({code:q.get('code'),state:q.get('state')},q.get('realm_id')?{realm_id:q.get('realm_id')}:{})});connNote=[t('cs.conn.done'),'ok']}catch(e){if(e instanceof Expired)return;connNote=[e.message,'bad']}
      return route()}
    ${/* Jury review, 13 Nov: a skeleton of the page while it loads, never a blank "Loading …" (still said to a screen reader). */""}
    if(!anew)fastLeave(run);
    ${/* The first minute's film is asked for as the first steps open, where it has not been played (./consoleOpening.ts). */""}
    if(path==='/welcome'&&S.via==='starter'&&!wlMarks().opened)pwFilm('openingView').catch(()=>{});
    ${/* The stage where Purser is seen at work (./consoleLive.ts): there before somebody presses. */""}
    if(['/fool','/sandbox','/own'].includes(path)&&inSandbox(ME))pwFilm('liveView').catch(()=>{});
    ${/* What stands on an invoice's page after it is there: who said what, and with a link to its card the question to its supplier too. */""}
    if(/^\/invoices\/[^/]/.test(path))for(const v of ['saidView',...q.has('at')?['askView']:[],...q.has('case')?['caseView']:[]])pwFilm(v).catch(()=>{});
    const stm=/^\/invoices\/([^/]+)\/statement$/.exec(path);
    if(stm){await statementView(decodeURIComponent(stm[1]));return navCountOnce()}
    const m=/^\/invoices\/([^/]+)(?:\/([a-z]{1,12}))?$/.exec(path);
    if(m){await invoiceView(decodeURIComponent(m[1]),m[2]);FAST.near.clear();return navCountOnce()}
    const sp=/^\/suppliers\/([^/]+)$/.exec(path);
    if(sp)return await payeeView(decodeURIComponent(sp[1]));
    const bo=/^\/batch\/(P-\d{4,12})(?:\/(P-\d{4,12}))?$/.exec(path);
    if(bo&&CFG.engine){await batchOutView(bo[1],bo[2]);shell();return}
    if(path==='/books/codes'){await codesView();shell();crumbSay(run);return}
    if(path==='/books/files'){await bookFilesView(q);shell();crumbSay(run);return}
    const cxf=/^\/connections\/([a-z-]{2,20})$/.exec(path);
    if(cxf){await connectionsView(q,cxf[1]);shell();crumbSay(run);return}
    ${/* Records (./consoleRecords.ts): its pages by their tab. */""}
    const rcf=/^\/records(?:\/([a-z]{2,20}))?$/.exec(path);
    if(rcf){await recordsView(q,rcf[1]||'access');shell();navCountOnce();
      ${/* The line on top names the tab in words, not its address. */""}
      if(rcf[1])crumbSay(run);return}
    ${/* 14 Nov: Invoices has its tab back (the invoices only); Books holds the ledger, the VAT overview and the exports. */""}
    const pages={'/welcome':welcomeView,'/fool':foolView,'/company':companyView,'/claude':claudeView,'/overview':overviewView,'/agents':agentsView,'/invoices':invoicesView,'/books':booksView,'/transactions':transactionsView,'/cash':cashView,'/receivables':receivablesView,'/tokenisation':tokensView,'/airwallex':airwallexView,'/connections':connectionsView,'/settings':settingsView,'/security':securityView,'/security-settings':securitySettingsView,'/encrypted':encryptedView,'/laptops':laptopsView,'/shadow':shadowView,'/passports':passportsView,'/register':registerView,'/approval-log':logsView,'/pq':pqView,'/suppliers':suppliersView,'/finder':finderView,'/exit':exitView,'/closing':closingView,'/report':reportView,'/incident':incidentView,'/onboarding':onboardingView,'/more':moreView,'/whats-new':newsView,'/key':async()=>{location.replace('/key')},...(CFG.engine?{'/month-end':monthEndView,'/payday':paydayView,'/orders':ordersView,'/stopped':stoppedView,'/archive':archiveView,'/callbacks':callbacksView,'/sandbox':sandboxView,'/own':ownView,'/pilot':pilotView}:{})};
    ${/* An address the console has no page for: its own title (the top bar read the last page's: production walkthrough, 3 Dec). */""}
    if(!pages[path]){title(t('cs.not_here'));view().replaceChildren(el('div','expired',[el('h1','',t('cs.not_here')),(()=>{const a=el('a','btn',t('cs.back_overview'));a.href='#/overview';return a})()]));shell();return}
    if(S.via==='starter'&&KEY_PAGES.includes(path)){view().replaceChildren(keyCard());shell();return}
    await pages[path](q);shell();navCountOnce();fastAfter(run).catch(()=>{});
  ${/* A session that ended while the page loaded (another request met the 401 first) has gone to the sign-in already:
     its page is not overwritten by this one's failure.
     Nor is the page opened after it. */""}
  }catch(e){if(e instanceof Expired||!S||run!==RUN)return;
    if(e.code==='passkey_required'){view().replaceChildren(keyCard());return}
    const again=btn(t('cs.state.retry'),'primary r','arrow-right');again.onclick=()=>route();
    const home=el('a','btn',[t('cs.state.home')]);home.href='#/overview';
    const box=still('broken',t('cs.state.err_h'),t('cs.load_failed',{error:e.message}),[again,home]);box.classList.add('bad');box.setAttribute('role','alert');view().replaceChildren(box)}
}
${/* A session at its end: the page is kept for the next sign-in (keepPage), then the sign-in opens. */""}
${/* What the sign-in says when a session ended: a pilot who has no passkey yet is sent to the link they came with, never to a passkey they do not have. */""}
let keyAgain=false;
function endedWords(){keyAgain=!!(S&&S.via==='starter');return keyAgain?inLang(['Your visit ended. Made a passkey? Log in with it. If not, open your pilot link again, or paste its key here.','Je bezoek is afgelopen. Heb je een passkey gemaakt? Log daarmee in. Zo niet, open je pilotlink opnieuw of plak de sleutel hier.']):t('cs.session_ended')}
function endSession(){notice=endedWords();keepPage();sessBarOff();forget();S=null;ME=null;go('#/sign-in')}
${/* Two minutes before a session ends (./sessionWarn.ts): a warning, whose "Stay signed in" signs in again with the
   person's passkey (the same ceremony as the sign-in, never a silent renewal); the page stays as it is. A guest opens the
   demo again. Said once to a screen reader (role=alert); the countdown beside it is for the eye. */""}
let sessBar=null;
function sessBarOff(){if(sessBar){sessBar.remove();sessBar=null}}
const mmss=(ms)=>{const x=Math.ceil(ms/1000);return Math.floor(x/60)+':'+String(x%60).padStart(2,'0')};
function sessionTick(){
  const p=sessionPhase(S?S.exp:null,Date.now(),SESSION_WARN_MS);
  if(p.phase==='ended'){endSession();return}
  if(p.phase!=='warn'){sessBarOff();return}
  if(!sessBar){
    const st=el('div','');st.setAttribute('role','status');
    const stay=btn(S.via==='starter'?wlp('line_b'):t(S.guest?'cs.sess.stay_guest':'cs.sess.stay'),'primary r',S.guest||S.via==='starter'?'arrow-right':'scan-face');stay.id='sess-stay';
    ${/* Any passkey of the company may answer: when it is another person's, the page is drawn again for them (route), never
       left showing what the previous person had open. */""}
    stay.onclick=async()=>{stay.disabled=true;const was=S;const who=ME&&ME.user?ME.user.id:null;
      try{if(!was)return;if(was.guest){const r=await api('/v1/auth/guest',{method:'POST',token:'-'});S={token:r.session,exp:Date.now()+r.expires_in*1000-5000,slug:r.tenant,guest:true};save(S)}
        ${/* Looking around with a key: no passkey yet, so being here is enough to go on (the request itself moves the end). */""}
        else if(was.via==='starter')await api('/v1/me');
        else{if(!hasPasskeys())throw new Error(t('cs.no_passkeys_short'));await signIn(was.slug,st);
          const m=await me();if(!who||!m||!m.user||m.user.id!==who){sessBarOff();dropPage();route();return}}
        sessBarOff();shell()}
      catch(e){if(!(e instanceof Expired)&&sessBar){st.replaceChildren(note(e.name==='NotAllowedError'?t('cs.passkey_cancelled'):e.status?signInWords(e):e.message||t('cs.signin_error'),'bad'));stay.disabled=false}}};
    const left=el('span','sb-left num','');left.setAttribute('aria-hidden','true');
    sessBar=el('div','sessbar',[el('div','sb-m',[ic('clock'),el('p','',S.via==='starter'?inLang(['Your visit ends in under two minutes. Press the button to go on.','Je bezoek eindigt binnen twee minuten. Druk op de knop om door te gaan.']):t('cs.sess.ends_soon')),left]),el('div','sb-a',[stay]),st]);sessBar.id='sessbar';
    sessBar.querySelector('p').setAttribute('role','alert');
    const m=$('#main');if(m)m.prepend(sessBar);else document.body.append(sessBar);
  }
  const l=sessBar.querySelector('.sb-left');if(l)l.textContent=t('cs.sess.left',{time:mmss(p.left)});
}
$('#demo-out').onclick=(e)=>{e.preventDefault();$('#out').click()};
${/* Logged out on the server too, tried three times; when it cannot be reached that is said, since a session it still knows ends by itself only later (28 Dec 2026). */""}
async function logOff(){for(let n=0;n<3;n++){try{await api('/v1/auth/logout',{method:'POST'});return}catch(e){if(e instanceof Expired||e.status===401)return;await new Promise((ok)=>setTimeout(ok,300*(n+1)))}}
  notice=inLang(['You are logged out on this computer. Purser could not be reached to end the session there too: it ends by itself after a while. On a computer of somebody else, close the browser.','Je bent uitgelogd op deze computer. Purser was niet bereikbaar om de sessie daar ook te beëindigen: die stopt vanzelf na een tijdje. Op een computer van iemand anders: sluit de browser.'])}
$('#out').onclick=async()=>{workStop();sessBarOff();await logOff();forget();dropPage();S=null;ME=null;go('#/sign-in')};
${/* A tab that stood open while Purser was renewed goes on with yesterday's page: a link put in it only changes the part behind
   the "#", and the browser loads nothing (28 Dec 2026: the owner tested a film that was gone for an hour). So a tab of more
   than five minutes old asks which version is served when somebody goes to another page, at most once in five minutes, and
   opens itself again when it is another one. The session lives in the tab, so nobody is logged out; not while something is
   typed, a window is open, something is being sent or a message waits. A link with a key waits for the answer: its page takes the key out of the address. */""}
let LOOKED=Date.now();
const inUse=()=>WORK.busy>0||api.busy>0||!!fbDraft||!!notice||!!document.querySelector('dialog[open]')||[...document.querySelectorAll('#view input:not([type=checkbox]):not([type=radio]),:is(#view,#fbpanel) textarea')].some((x)=>x.value&&x.value!==x.defaultValue);
async function renewed(){if(!CFG.version||Date.now()-LOOKED<3e5||inUse())return false;LOOKED=Date.now();
  try{const v=(await(await fetch('/v1/health',{cache:'no-store',signal:AbortSignal.timeout(2500)})).json()).version;if(!v||v===CFG.version||inUse())return false}catch(e){return false}location.reload();return true}
window.addEventListener('hashchange',async()=>{const r=renewed();if(/^#\/(?:start|enrol)\?/.test(location.hash)&&await r)return;route()});
${/* The installed app's service worker (cloud/src/pwa.ts, src/pwa/sw.ts): the shell and the offline page only; /v1/ (the
   engine, sign-in, the passkey ceremony) never meets its cache. */""}
if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
setInterval(()=>{if(S&&S.exp<=Date.now())endSession();else shell()},30000);
setInterval(sessionTick,1000);
route();
`;

const nonce = () => {
  const b = crypto.getRandomValues(new Uint8Array(18));
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};

/** The independent ledger check the Books screen shows (cloud/src/t0Close.ts), computed once. */
const T0_CLOSE = t0CloseLine();

/** The keys the console's script and HTML ask for by name: always in its catalogue, whatever the prefix rules say. */
const USED = keysUsedIn(SCRIPT + SIGNIN_JS + TODAY_JS + SECURITY_TOP_JS + NOTE_JS + PAYMENT_JS + HELD_JS + SIGN_CARD_JS + KYB_JS + AGREEMENT_JS + EVENTS_JS + OPS_JS + PILOT_KEYS_JS + PILOT_ASKS_JS + START_JS + WELCOME_JS + CLOSING_JS + FOOL_JS + REPORT_JS + FOUNDER_JS + OWN_INVOICE_JS + OPENING_JS + LIVE_JS + TRACE_JS + HOLDS_JS + OUTSIDE_JS + MAIL_LEFT_JS + RECON_JS + WAYS_JS + CASE_JS + BILL_CALL_JS + OWN_BANK_JS + FIX_JS + SHELL_JS + UI_JS + CHARTS_JS + OVERVIEW_PLUS_JS + COMPANY_JS + MONEY_JS + PILOT_JS + SHADOW_JS + STILL_JS + PASSPORTS_JS + EXIT_JS + REGISTER_JS + PQ_JS + SUPPLIERS_JS + ORDERS_JS + FINDER_JS + PAYDAY_JS + MONTH_END_JS + STATEMENT_JS + INCIDENT_JS + BOOK_CODES_JS + BOOK_FILES_JS + CREDIT_JS + STOPPED_JS + BATCH_OUT_JS + STOPPED_LINE_JS + WALLET_JS + REGISTRY_JS + TOKEN_LIFE_JS + AWX_UI_JS + AWX_JS + BATCH_STEP_JS + CHANGE_STEP_JS + PROPOSED_CHANGE_JS + SPC_JS + DOSSIER_JS + RECORDS_JS + PEOPLE_JS + GOV_JS + WAIT_JS + LAPTOPS_JS + MAY_JS + PROOF_JS + PRINT_CHECKS_JS + BODY);

/** The page's one stylesheet: each view's own rules on the look's scale (consoleLook.ts flatten), then the look. Made once per isolate. */
let css = "";
const pageCss = (): string => (css ||= flatten(PAYABLES_CSS + EXTRA_CSS + BATCH_CARD_CSS + CLOUD_CSS + UI_CSS + CHARTS_CSS + COMPANY_CSS + WALLET_CSS + REGISTRY_CSS + TABLE_CSS + TOKEN_LIFE_CSS + AWX_UI_CSS + AWX_CSS + PROPOSED_CHANGE_CSS + PARTNER_VIEW_CSS + SHELL_CSS + VOICE_CSS + OVERVIEW_PLUS_CSS + COLOR_CSS + MONEY_CSS + PILOT_CSS + VALUE_CSS + EXIT_CSS + SUPPLIERS_CSS + FINDER_CSS + STATEMENT_CSS + INCIDENT_CSS + BOOK_CODES_CSS + BOOK_FILES_CSS + CREDIT_CSS + ONBOARD_CSS + SECURITY_CENTRE_CSS + KYB_CSS + AGREEMENT_CSS + EVENTS_CSS + OPS_CSS + PILOT_KEYS_CSS + PILOT_ASKS_CSS + HOLDS_CSS + OUTSIDE_CSS + MAIL_LEFT_CSS + RECON_CSS + WAYS_CSS + BILL_CALL_CSS + OWN_BANK_CSS + FIX_CSS + SECURITY_SETTINGS_CSS + ENCRYPTED_CSS + SETTINGS_CSS + READING_CSS + SANDBOX_MORE_CSS) + CONSOLE_LOOK + RECORDS_CSS + GOV_CSS + WAIT_CSS + LAPTOPS_CSS + MAY_CSS + PROOF_CSS + NEWS_CSS + START_CSS + WELCOME_CSS + STAGE_CSS + PAYDAY_CSS + MONTH_END_CSS + CASE_CSS + OWN_INVOICE_CSS + FAST_CSS + HUB_CSS + CLOSING_CSS + FOOL_CSS + REPORT_CSS + FOUNDER_CSS + OPENING_CSS + LIVE_CSS + TRACE_CSS + FAQ_CSS + SEAL_CSS + EVERYONE_CONSOLE_CSS + PRINT_CHECKS_CSS + CARD_LIVE_CSS + STILL_CSS + DOOR_CSS);

/**
 * What the page is told about this cloud, in its config tag: which accounts one may log in with, whether it holds the
 * demo company, and which ways of telling people are set up (never a secret: names and yes or no).
 */
export interface ConsoleConfig { /** The version this page came with: a tab left open sees that a newer one is served. */ version?: string; origin: string; rpId: string; mailDomain: string; engine?: boolean; trial?: boolean; idps?: string[]; guest?: boolean; tells?: { email: boolean; push: boolean } }

/**
 * What a host of its own puts under the Connections page: the script of a function moreConnections(m,q) that gives one card
 * (cloud/node-host/azure/m365Card.ts). Set before the first page is asked for. The Worker sets none, and its page is as it was.
 */
export const MORE_IN_CONSOLE: { connections: string; /** On an invoice's page: the script of a function moreInvoice(i,at), given the invoice and the card its paper stands in. */ invoice: string; /** On the platform's page: the script of a function moreWatch(ask) that gives one card for under the alarms, given how that page asks (cloud/node-host/azure/defenceCard.ts). */ watch: string; /** What those parts want in the page's stylesheet. */ css: string; /** The words of what those parts write among the security events. */ events: EventWords } = { connections: "", invoice: "", watch: "", css: "", events: {} };

/** The console's page: one document, its config in a meta tag (the origin, the passkey RP id, the mail domain, whether the cloud runs an engine). */
export function consolePage(n: string, cfg: ConsoleConfig): string {
  // Both languages' words (the console's only) as JSON: the script picks English unless the person chose Dutch.
  const keep = (k: string) => consoleKeys(k as keyof typeof MESSAGES.en) || USED.has(k);
  const cat = (lang: "nl" | "en") => ({ lang, m: Object.fromEntries(Object.entries(MESSAGES[lang]).filter(([k]) => keep(k))), ...(lang === "nl" ? { data: DATA_NL, f: FINDING_SENTENCES, x: NL_EXACT, p: NL_PATTERNS } : { data: {} }) });
  const catalogues = JSON.stringify({ nl: cat("nl"), en: cat("en") }).replace(/</g, "\\u003c");
  const names = (lang: "nl" | "en") => Object.fromEntries(Object.entries(LEDGER_ACCOUNTS).map(([k, v]) => [k, (lang === "nl" ? ACCOUNT_NAMES_NL[k] ?? v : v).replace(/\s*\(.*\)$/, "")]));
  const accounts = JSON.stringify({ en: names("en"), nl: names("nl") }).replace(/</g, "\\u003c");
  const script = SCRIPT.replace("__SESSION__", () => SESSION_JS).replace("__CATALOGUES__", () => catalogues).replace("__ACCOUNTS__", () => accounts).replace("__I18N__", () => I18N_JS + NL_JS + SAY_JS + EASY_JS + KEEPER_JS + READ_JS + SIGN_SAY_JS).replace("__EVENT_LINE__", () => EVENT_LINE_JS).replace("__NL_PATHS__", () => NL_DATA_PATHS.toString()).replace("__ICONS__", ICON_SET(ICONS)).replace("__MORE_CONNECTIONS__", () => (MORE_IN_CONSOLE.connections ? "{const more=await moreConnections(m,q);if(!onPage())return;view().append(more)}" : "")).replace("__CONNECT_CARD__", () => connectPiece("card")).replace("__CONNECT_TOKEN__", () => connectPiece("token")).replace("__UI__", () => FAST_JS + SEAL_JS + SIGNIN_JS + TODAY_JS + NEWS_JS + SECURITY_TOP_JS + NOTE_JS + PAYMENT_JS + HELD_JS + SIGN_CARD_JS + KYB_JS + AGREEMENT_JS + eventsJs(MORE_IN_CONSOLE.events) + OPS_JS + PILOT_KEYS_JS + PILOT_ASKS_JS + START_JS + WELCOME_JS + FOUNDER_JS + OPENING_JS + LIVE_JS + CLOSING_JS + FOOL_JS + REPORT_JS + TRACE_JS + HOLDS_JS + OUTSIDE_JS + MAIL_LEFT_JS + RECON_JS + WAYS_JS + CASE_JS + BILL_CALL_JS + OWN_BANK_JS + FIX_JS + SHELL_JS + FAQ_JS + TABLE_JS + RATIONALE_WORDS_JS + "\n" + INVOICE_LIST_JS + "\n" + UI_JS + CHARTS_JS + OVERVIEW_PLUS_JS + COMPANY_JS + MONEY_JS + PILOT_JS + SHADOW_JS + STILL_JS + PASSPORTS_JS + EXIT_JS + REGISTER_JS + PQ_JS + SUPPLIERS_JS + ORDERS_JS + FINDER_JS + PAYDAY_JS + MONTH_END_JS + STATEMENT_JS + INCIDENT_JS + BOOK_CODES_JS + BOOK_FILES_JS + CREDIT_JS + STOPPED_JS + BATCH_OUT_JS + STOPPED_LINE_JS + WALLET_JS + REGISTRY_JS + TOKEN_LIFE_JS + AWX_UI_JS + AWX_JS + BATCH_STEP_JS + CHANGE_STEP_JS + PROPOSED_CHANGE_JS + CONNECTIONS_LOGOS_JS + CONNECTIONS_VIEW_JS + MORE_IN_CONSOLE.connections + MORE_IN_CONSOLE.invoice + MORE_IN_CONSOLE.watch + DOSSIER_JS + RECORDS_JS + GOV_JS + WAIT_JS + LAPTOPS_JS + MAY_JS + PROOF_JS + OFFBOARDING_VIEW_JS + CONTINUITY_VIEW_JS + PQ_HYBRID_JS + KEYLOG_VIEW_JS + APPROVAL_LOG_VIEW_JS + APPROVAL_ANSWER_JS + PARTNER_VIEW_JS + SPC_JS + SECURITY_CENTRE_JS + SECURITY_SETTINGS_JS + ENCRYPTED_JS + SETTINGS_JS + READING_JS + COMPANY_MARK_JS + STAGE_JS + HUB_JS + SANDBOX_MORE_JS + OWN_INVOICE_JS + GUARD_VIEW_JS + VOICE_JS + PRINT_CHECKS_JS + PEOPLE_JS)
    .replace("__MORE_INVOICE__", () => (MORE_IN_CONSOLE.invoice ? "moreInvoice(i,doc,split);" : "")).replace("__MORE_WATCH__", () => (MORE_IN_CONSOLE.watch ? "moreWatch(opsCall)," : ""))
    // The tables of words of the first file that say Face ID go through fid() above, each right after it stands. One's own invoice loads later and asks for itself (./consoleOwn.ts owi).
    .replace(/^const (WL_W|WLP_W|SI_W|SG_W|TD_W|PP_W|HU_W|HO_W|BLC_W|BO_W)=.*$/gm, "$&\nfid($1[L.lang]);").replace(/^const aw=/m, "fid(AWX_W[L.lang]);\n$&");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${APP_ICON_LINKS}${PREVIEW_TAGS}
<meta name="color-scheme" content="light dark"><meta name="robots" content="noindex, follow">
<meta name="purser-cloud" content="${escAttr(JSON.stringify({ ...cfg, t0Close: T0_CLOSE, pilot: DESIGN_PARTNER_URL, privacyNotice: PRIVACY_NOTICE.version, privacyUrl: `${SITE_ORIGIN}${PRIVACY_NOTICE.path}`, privacyUrlNl: `${SITE_ORIGIN}${PRIVACY_NOTICE.pathNl}`, terms: PILOT_TERMS.version, site: SITE_ORIGIN }))}">
<title>Purser Cloud</title><meta name="description" content="${escAttr(tr("en", "cs.what_cloud"))}">
<style nonce="${n}">${pageCss()}${MORE_IN_CONSOLE.css}</style></head><body class="signed-out">
${BODY}
${CARD_ART_DEFS}
<script type="module" nonce="${n}">${ttDefaultJs(["/sw.js", PQ_WORKER_PATH])}${named(script)}${connectPiece("page")}
${ASK_BUTTON_JS}</script>
</body></html>`;
}

/**
 * The frame an invoice's PDF is drawn in (red team round 5): served sandboxed (opaque origin, by its own policy too, so
 * even opened on its own it reaches nothing of this origin), it takes the bytes from the console by postMessage, parses
 * them with pdf.js in a worker (a blob worker that imports this origin's pdf.js; a module worker does not start in an
 * opaque origin), draws up to six pages, and stops
 * after 15 seconds. It has no session and no network but pdf.js itself.
 */
export function pdfViewPage(n: string, origin: string): string {
  const lib = JSON.stringify(`${origin}/assets/pdfjs.mjs`);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style nonce="${n}">html,body{margin:0;background:#fff}canvas{display:block;width:100%;height:auto}p{font:14px system-ui,sans-serif;color:#555;margin:8px}${OWN_MARKS_CSS}</style></head><body>
<script type="module" nonce="${n}">
import {getDocument,GlobalWorkerOptions} from ${lib};
const LIMIT_MS=15000,MAX_PAGES=6,MAX_DOTS=12000000;
let worker=null,task=null,timer=null,done=false,taken=false,made='',reader=null,readTimer=null,readSaid=false;
${/* A frame below the edge of the screen gets no animation frames from the browser, and pdf.js draws in those: the drawing stood still
   and was given up after LIMIT_MS (27 Dec 2026). Timers do run there. */""}
window.requestAnimationFrame=(f)=>setTimeout(()=>f(performance.now()),0);window.cancelAnimationFrame=(n)=>clearTimeout(n);
${/* Trusted Types: this frame's one policy lets through the one worker address it made itself, nothing else. */""}
const urls=window.trustedTypes?trustedTypes.createPolicy('purser-pdf',{createScriptURL:(u)=>u===made?u:null}):null;
const size=()=>parent.postMessage({type:'size',h:document.documentElement.scrollHeight,w:document.documentElement.clientWidth,own:Math.ceil(document.body.getBoundingClientRect().height)},'*');
${/* A worker from a script this page holds itself; the policy above knows only the address made last. */""}
const start=(js)=>{made=URL.createObjectURL(new Blob([js],{type:'text/javascript'}));return new Worker(urls?urls.createScriptURL(made):made)};
function fail(){if(done)return;done=true;try{task&&task.destroy()}catch(e){}try{worker&&worker.terminate()}catch(e){}document.body.textContent='';parent.postMessage({type:'failed'},'*')}
${/* pdf.js in the worker says it is ready once its import has run; anything sent before that would be lost. */""}
let up=null;const draws=()=>up||(up=new Promise((ok,no)=>{worker=start('import('+JSON.stringify(${lib})+');');worker.addEventListener('message',ok,{once:true});worker.addEventListener('error',no,{once:true})}));
${/* The other worker reads the words, for a person's own invoice (./ownRead.ts), and is ended when it takes too long. */""}
const READER=${scriptJson(ownReaderJs(origin))};
const reads=()=>{if(!reader){reader=start(READER);reader.addEventListener('message',(ev)=>{if(ev.data&&ev.data.own)readDone(ev.data.own)});reader.addEventListener('error',()=>readDone({failed:'read'}))}return reader};
${OWN_MARKS_JS}
${/* A picture of a document's first page and where on it the asked values stand (./consoleLive.ts practiceDoc): one after another, in one frame. What
   goes back is the picture and numbers between 0 and 1, never a word of the document. */""}
let shots=Promise.resolve();
async function shot(d){let one=null;const say=(m,x)=>parent.postMessage({type:'shot',id:d.id,...m},'*',x||[]);
  try{await draws();GlobalWorkerOptions.workerPort=worker;one=getDocument({data:new Uint8Array(d.data),isEvalSupported:false,enableXfa:false,useSystemFonts:false,stopAtErrors:false,verbosity:0});
    const work=(async()=>{const page=await (await one.promise).getPage(1),v=page.getViewport({scale:1}),vp=page.getViewport({scale:Math.min(4,Math.max(.1,Number(d.w)/v.width||1),Math.sqrt(MAX_DOTS/Math.max(1,v.width*v.height)))}),c=document.createElement('canvas');c.width=vp.width;c.height=vp.height;
      const words=page.getTextContent();await page.render({canvasContext:c.getContext('2d'),viewport:vp,canvas:c}).promise;const at={},I=(await words).items.filter((x)=>x.str&&x.str.trim());
      for(const [k,f] of Object.entries(d.find||{}).slice(0,12)){if(!Array.isArray(f)||!f[1])continue;const [how,...want]=f.map(String),hit=(x,whole)=>{const s=x.str.trim();return how==='d'?want.includes(s.replace(/\\D/g,'')):how==='e'?/^(IBAN:?)?[A-Z]{2}\\d{2}/.test(s.replace(/\\s/g,''))&&s.replace(/\\s/g,'').endsWith(want[0]):whole?s===want[0]:s.includes(want[0])};
        ${/* The total is the last of its amount: above it the same figures can be the net amount. */""}
        const x=k==='total'?I.findLast((i)=>hit(i,true)):I.find((i)=>hit(i,true))||I.find((i)=>hit(i,false));if(!x)continue;const [a,b]=v.convertToViewportPoint(x.transform[4],x.transform[5]),h=x.height*1.3;at[k]=[a/v.width,(b-x.height)/v.height,x.width/v.width,h/v.height].map((n)=>Math.min(1,Math.max(0,n)))}
      return {bit:await createImageBitmap(c),at}})(),late=new Promise((_,no)=>setTimeout(()=>no(new Error('late')),LIMIT_MS)),r=await Promise.race([work,late]);say(r,[r.bit])}
  catch(e){say({failed:true})}finally{try{one&&await one.destroy()}catch(e){}}}
addEventListener('message',async(ev)=>{
  if(ev.source!==parent)return;const d=ev.data||{};
  ${/* Before a file is chosen: both workers load what they need, so the file is on the page in a moment. */""}
  if(d.type==='warm'){draws().catch(()=>{});if(!d.draw)reads();return}
  if(d.type==='shot'&&Number.isInteger(d.id)&&d.data instanceof ArrayBuffer){shots=shots.then(()=>shot(d));return}
  if(d.type==='mark'){if(typeof d.k==='string')mark(d.k,typeof d.label==='string'?d.label.slice(0,40):'');return}
  if(done||taken||d.type!=='pdf'||!(d.data instanceof ArrayBuffer))return;taken=true;
  timer=setTimeout(fail,LIMIT_MS);
  try{
    if(d.read===true){const copy=d.data.slice(0);readTimer=setTimeout(()=>readDone({failed:'read'}),${String(READ_LIMIT_MS)});reads().postMessage({own:'read',data:copy},[copy])}
    await draws();
    GlobalWorkerOptions.workerPort=worker;
    task=getDocument({data:new Uint8Array(d.data),isEvalSupported:false,enableXfa:false,useSystemFonts:false,stopAtErrors:false,verbosity:0});
    const doc=await task.promise;
    for(let i=1;i<=Math.min(doc.numPages,MAX_PAGES)&&!done;i++){const page=await doc.getPage(i);${/* A page may say it is as large as a street: never more dots than a screen shows. */""}const v1=page.getViewport({scale:1}),vp=page.getViewport({scale:Math.min(2,Math.sqrt(MAX_DOTS/Math.max(1,v1.width*v1.height)))});const c=document.createElement('canvas'),pg=document.createElement('div');pg.className='pg';c.width=vp.width;c.height=vp.height;c.setAttribute('aria-label','Page '+i+' of the invoice');pg.append(c);document.body.append(pg);await page.render({canvasContext:c.getContext('2d'),viewport:vp,canvas:c}).promise;size()}
    if(doc.numPages>MAX_PAGES){const p=document.createElement('p');p.textContent=(doc.numPages-MAX_PAGES)+' more page(s): download the PDF to see them';document.body.append(p)}
    clearTimeout(timer);done=true;size();
  }catch(e){clearTimeout(timer);fail()}
});
parent.postMessage({type:'ready'},'*');
</script></body></html>`;
}

export const pdfViewCsp = (n: string, origin: string) =>
  `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${n}' ${origin}/assets/pdfjs.mjs ${origin}${PDF_HIDDEN_PATH}; worker-src blob:; style-src 'nonce-${n}'; img-src blob: data:; font-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; require-trusted-types-for 'script'; trusted-types purser-pdf`;

/** The worker's own policy (a worker runs under the CSP of its own response): no fetch, no import, no eval, nothing framed. */
export const PQ_WORKER_CSP = "default-src 'none'; script-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// manifest-src and worker-src: the console installs as an app (./pwa.ts), its manifest and service worker from this origin only.
export const consoleCsp = (n: string) =>
  `default-src 'none'; script-src 'nonce-${n}' 'self'; style-src 'nonce-${n}'; img-src 'self' data: blob: ${SITE_ORIGIN}; font-src 'self'; connect-src 'self'; frame-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; ${TT_CSP}`;

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
  // payment=(self): the Payment Request API for this site only, for Secure Payment Confirmation (cloud/src/consoleSpc.ts).
  // microphone=(self): talk to Purser by voice (cloud/src/consoleVoice.ts), this site only; the browser still asks first.
  "cross-origin-opener-policy": "same-origin", "permissions-policy": "publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), microphone=(self), geolocation=(), payment=(self), usb=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains", "x-frame-options": "DENY",
};

/** The console's font files (SIL OFL 1.1, their licences beside them in src/ui). */
const FONTS: Readonly<Record<string, VersionedAsset>> = { "/assets/inter.woff2": "inter.woff2", "/assets/mona-sans.woff2": "mona-sans.woff2" };

/** Paths people type for the console, and the console route each one opens. */
const LAW_PATHS: Record<string, string> = { "/privacy": PRIVACY_NOTICE.path, "/privacy-statement": PRIVACY_NOTICE.path, "/nl/privacy": PRIVACY_NOTICE.pathNl, "/terms": "/terms", "/nl/voorwaarden": "/nl/voorwaarden", "/cookies": "/cookies", "/legal": "/legal", "/disclaimer": "/disclaimer", "/ai": "/ai" };
export const CONSOLE_PATHS: Record<string, string> = { "/sign-in": "#/sign-in", "/signin": "#/sign-in", "/login": "#/sign-in", "/console": "#/sign-in", "/start": "#/start", "/signup": "#/sign-up", "/sign-up": "#/sign-up", "/overview": "#/overview" };


/** Whether the trial on somebody's own invoices is open now: its one switch (./try/switches.ts pilot_five) and the secret its
 *  start needs, as POST /v1/pilot/start asks for both; unreadable, no. */
const trialOpen = async (env: CloudEnv): Promise<boolean> => { try { return !!env.tryIt && usableTicketKey(env.tryIt.pilotTicketKey) && on(await readSwitches(env.sql), "pilot_five"); } catch { return false; } };

/** Everything outside /v1: the console page at /, its font, pdf.js from the bundle's assets, and a plain 404. Only GET and HEAD. */
export async function consoleResponse(req: Request, url: URL, env: CloudEnv): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405, headers: { "content-type": "text/plain; charset=utf-8", allow: "GET, HEAD" } });
  if (url.pathname === "/") {
    const n = nonce();
    // The page in parts (./parts/page.ts, docs/portal-parts.md): consolePage cut into a shell and a file per screen.
    const cfg: ConsoleConfig = { origin: env.origin, rpId: env.rpId, mailDomain: env.mailDomain ?? "", engine: !!env.engine, trial: await trialOpen(env), idps: offered(env.oidc), guest: !env.noSamples, tells: { email: !!env.alerts?.email, push: !!env.headless?.vapid }, version: env.version ?? "dev" };
    return new Response(await portalPage(n, JSON.stringify(cfg), (x) => consolePage(x, cfg)), { status: 200, headers: { ...PAGE_HEADERS, "content-security-policy": consoleCsp(n) } });
  }
  const part = await portalFile(url, (x) => consolePage(x, { origin: env.origin, rpId: env.rpId, mailDomain: "" }));
  if (part) return part;
  // /try is the full demo's old address (src/lib/tryRedirect.ts). The site
  // answers /try itself; this is Purser Cloud's own host.
  if (url.pathname === "/try") return new Response(null, { status: 302, headers: { location: `${SITE_ORIGIN}${tryRedirect(url.search)}`, "cache-control": "no-store", "x-content-type-options": "nosniff", "strict-transport-security": "max-age=31536000; includeSubDomains" } });
  if (url.pathname === TRY_FULL_PATH) return tryPageResponse(req, url, env);
  // The pilot in 5 minutes (cloud/src/try/pilotFive.ts): /pilot, and a shared report at /pilot/r/<link>.
  const trial = await pilotFivePageResponse(url, env, () => trialOpen(env), (token) => sharedReport(env.sql, env.tryIt?.pilotShareKey, token, env.now?.() ?? new Date()));
  if (trial) return trial;
  // The breach desk for the platform admin (./breach/page.ts) and the page to print beside it: each its own strict CSP.
  if (url.pathname === BREACH_DESK_PATH || url.pathname === `${BREACH_DESK_PATH}/`) {
    const n = nonce();
    return new Response(breachDeskPage(n, { rpId: env.rpId }), { status: 200, headers: { ...PAGE_HEADERS, "content-security-policy": breachDeskCsp(n) } });
  }
  if (url.pathname === BREACH_CARD_PATH) {
    const n = nonce();
    return new Response(breachCard(url.searchParams.get("lang") === "en" ? "en" : "nl", n), { status: 200, headers: { ...PAGE_HEADERS, "content-security-policy": breachCardCsp(n) } });
  }
  // A named platform admin's passkey registration (./adminPasskeyPage.ts): a page of its own, its own strict CSP.
  // 11 Dec 2026 ("not found" on an iPhone): with a trailing slash too, as a phone or a chat app may add one.
  if (url.pathname === ADMIN_PASSKEY_PATH || url.pathname === `${ADMIN_PASSKEY_PATH}/`) {
    const n = nonce();
    return new Response(adminPasskeyPage(n, { rpId: env.rpId }), { status: 200, headers: { ...PAGE_HEADERS, "content-security-policy": adminPasskeyCsp(n) } });
  }
  // Where a CFO says no to their own removal, with their passkey and no sign-in (./cfoStop.ts): its own strict CSP.
  if (url.pathname === CFO_STOP_PATH || url.pathname === `${CFO_STOP_PATH}/`) {
    const n = nonce(), nl = /^nl\b/i.test(req.headers.get("accept-language") ?? "");
    return new Response(cfoStopPage(n, { rpId: env.rpId, nl }), { status: 200, headers: { ...PAGE_HEADERS, vary: "accept-language", "content-security-policy": cfoStopCsp(n) } });
  }
  // "Ask for the key" (./askKeyPage.ts): whoever asks, whoever is asked, and the page for the meeting; each its own strict CSP.
  const key = keyPageOf(url.pathname);
  if (key) {
    const n = nonce(), nl = /^nl\b/i.test(req.headers.get("accept-language") ?? "");
    return new Response(keyPage(n, { rpId: env.rpId, nl, ...key }), { status: 200, headers: { ...PAGE_HEADERS, vary: "accept-language", "content-security-policy": keyPageCsp(n) } });
  }
  // The CFO's dedicated approval screen (./approveView.ts): a page of its own, nothing else on it, its own strict CSP.
  const approveId = env.engine ? approveViewId(url.pathname) : null;
  if (approveId !== null) {
    const n = nonce();
    return new Response(approveViewPage(n, { origin: env.origin, rpId: env.rpId }), { status: 200, headers: { ...PAGE_HEADERS, "content-security-policy": approveViewCsp(n) } });
  }
  // The hybrid post-quantum approval's dedicated worker (./pqHybridUi.ts, src/passkey/pqWorker.ts), from this origin
  // only. Its own CSP: no network, no other script, no eval; it answers the page by postMessage alone.
  if (url.pathname === PQ_WORKER_PATH) return new Response(PQ_WORKER_JS, { status: 200, headers: { "content-type": "text/javascript; charset=utf-8",
    "cache-control": url.searchParams.get("v") === PQ_WORKER_SHA256.slice(0, 12) ? IMMUTABLE_CACHE : "no-cache", "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin", "content-security-policy": PQ_WORKER_CSP, "referrer-policy": "no-referrer" } });
  // The answers of the "?" (./consoleFaq.ts), asked for when it is used.
  const help = helpResponse(url);
  if (help) return help;
  // The installed app's files (./pwa.ts): the manifest, the service worker, the offline page and the icons.
  const app = cloudAppResponse(url.pathname, PAGE_HEADERS, url.searchParams.get("v"));
  if (app) return app;
  // Stage mode for the finals (cloud/src/try/stagePage.ts): the hands-on deployment only.
  if (url.pathname === "/try/stage" && env.tryIt) return stagePageResponse(req);
  // /try/negotiate (cloud/src/try/negotiatePage.ts): the agents' negotiation, a page of its own beside /try.
  if (url.pathname === NEGOTIATE_PATH && env.tryIt) return negotiatePageResponse(env, VERIFY_URL);
  // The console's pages are routes after "#" (#/sign-in, #/start); a typed or bookmarked path (/sign-in, /login,
  // /console) went to a plain 404 (13 Nov). It goes to the console's own route instead.
  const route = CONSOLE_PATHS[url.pathname.replace(/\/+$/, "") || "/"];
  // The pages about the law are the site's: somebody who types /privacy or /terms here is led there, never to a 404.
  const law = LAW_PATHS[url.pathname.replace(/\/+$/, "")];
  if (law) return new Response(null, { status: 302, headers: { location: `${SITE_ORIGIN}${law}`, "cache-control": "no-store", "x-content-type-options": "nosniff", "strict-transport-security": "max-age=31536000; includeSubDomains" } });
  if (route !== undefined) return new Response(null, { status: 302, headers: { location: `/${route}`, "cache-control": "no-store", "x-content-type-options": "nosniff", "strict-transport-security": "max-age=31536000; includeSubDomains" } });
  if (url.pathname === "/pdfview") {
    const n = nonce();
    // The PDF frame asks for no payment: the Payment Request API (SPC) is the console's own page's, not this frame's.
    return new Response(pdfViewPage(n, env.origin), { status: 200, headers: { ...PAGE_HEADERS, "permissions-policy": PERMISSIONS_POLICY, "x-frame-options": "SAMEORIGIN", "content-security-policy": pdfViewCsp(n, env.origin) } });
  }
  // Site audit, 19 Nov: a file asked for with its content version (src/ui/assetVersions.ts) is cached for a year; else a day.
  const cacheFor = (name: VersionedAsset) => (url.searchParams.get("v") === ASSET_VERSIONS[name] ? IMMUTABLE_CACHE : DAY_CACHE);
  // The console's fonts, never base64 in the Worker (26 Nov: the bundle reached Cloudflare's 3 MiB compressed limit): Inter
  // for its rows and Mona Sans for headings and amounts (21 Dec 2026, the site's own), from the Worker's assets
  // (cloud/scripts/pdfjs.ts copies them there before a deploy) or, for Inter, the site Worker (the SITE binding).
  const font = FONTS[url.pathname];
  if (font) {
    const r = env.asset ? await env.asset(url.pathname) : null;
    const file = r?.ok ? r.body : localAsset(url.pathname);
    if (file) return new Response(file as BodyInit, { status: 200, headers: { "content-type": "font/woff2", "cache-control": cacheFor(font), "access-control-allow-origin": "*", "x-content-type-options": "nosniff" } });
  }
  // The partners' official logos for /try's start screen (cloud/src/try/logos.gen.ts, the files unaltered): the paths and
  // bytes the site serves, so the page shows them on kit11 (the site's own /assets) and on purser-try alike.
  // The Airwallex logo of the "Built on" badge, from this origin (17 Nov: from the live site, it made every page's load wait
  // on another host, and the judge job's /try load timed out on it). The site's file, the official one scaled (awxLogo.gen.ts).
  if (url.pathname === AIRWALLEX_LOGO_PATH) return new Response(fromB64(AIRWALLEX_LOGO_DATA_URL.slice(AIRWALLEX_LOGO_DATA_URL.indexOf(",") + 1)), { status: 200, headers: { "content-type": "image/png", "cache-control": cacheFor("logo-airwallex.png"), "x-content-type-options": "nosniff" } });
  const logo = LOGO_FILES[url.pathname];
  if (logo) return new Response(fromB64(logo.b64), { status: 200, headers: { "content-type": logo.type, "cache-control": url.pathname === "/assets/logo-claude-slate.svg" ? cacheFor("logo-claude-slate.svg") : DAY_CACHE, "x-content-type-options": "nosniff" } });
  // pdf.js, to draw a supplier's PDF on a canvas in the invoice's page (eval off; the PDF is data, never a page). Only this
  // one path is asked of the assets, whatever the bundle holds.
  if (url.pathname === "/assets/pdfjs.mjs" && env.asset) {
    const r = await env.asset("/assets/pdfjs.mjs");
    if (r && r.ok) return new Response(r.body, { status: 200, headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff",
      // Loaded by the sandboxed PDF frame (an opaque origin) and its worker, so it is a CORS fetch: the library is public.
      "access-control-allow-origin": "*", "cross-origin-resource-policy": "cross-origin" } });
  }
  // The walk for text a person does not see, for the reader in the PDF frame (./ownRead.ts): the engine's own function, by its source.
  if (url.pathname === PDF_HIDDEN_PATH) return new Response(pdfHiddenModule(), { status: 200, headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600", "x-content-type-options": "nosniff",
    "access-control-allow-origin": "*", "cross-origin-resource-policy": "cross-origin" } });
  return new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", "strict-transport-security": "max-age=31536000; includeSubDomains" } });
}
