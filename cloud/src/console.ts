// Purser Cloud's console: the pages a company uses in the browser, served by the same Worker as the API. One page with
// one script (the response's nonce, no inline handlers, no 'unsafe-inline'), which talks to /v1 with the person's
// passkey session as a bearer token kept in the tab (sessionStorage): no cookie, so another site cannot ride on it,
// and the Worker refuses a state change whose Origin is not this one (app.ts). Every value from the API is put on the
// page as text (textContent), never as HTML; account numbers come masked from the runner. The console reads and
// manages; it never pays: a payment is approved on the CFO's phone with Face ID, through the runner's approval flow.

import { OVERVIEW_PLUS_CSS, OVERVIEW_PLUS_JS } from "./consoleOverviewPlus.js";
import { named } from "./aiReader.js";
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

/** Purser Cloud's mark (11 Dec 2026, the owner: "Purser Cloud: the pen with a cloud"): Purser's feather, small, inside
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
import { EVENTS_CSS, EVENTS_JS } from "./consoleEvents.js";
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
import { BILL_CALL_CSS, BILL_CALL_JS } from "./consoleBillCall.js";
import { FINDER_CSS, FINDER_JS } from "./consoleFinder.js";
import { SUPPLIERS_CSS, SUPPLIERS_JS } from "./consoleSuppliers.js";
import { ORDERS_JS } from "./consoleOrders.js";
import { BOOK_CODES_CSS, BOOK_CODES_JS } from "./consoleBookCodes.js";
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

const EXTRA_CSS = `
${/* Search, sort and filters on Invoices (12 Dec 2026): the same calm. */""}
.ilist-tools { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; margin: 0 0 10px; }
.ilist-tools input[type=search] { flex: 1 1 220px; min-width: 0; }
.ilist-tools .field { font-weight: 400; } .ilist-d { display: grid; gap: 2px; } .ilist-d .sub { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; }
.ilist-tot { margin: 0 0 12px; } .ilist-tot p { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 16px; margin: 4px 0; }
.ilist-tot b.num { font-weight: 300; font-size: 17px; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
.ilist-cv { color: var(--muted); font-weight: 300; padding-left: 10px; border-left: 1px solid var(--border); }
${/* Pay selected on Invoices (12 Dec 2026): calm, as the pilot page: hairlines, light weights, no coloured fills. */""}
.card.list.selectable > .selrow { display: grid; grid-template-columns: 36px minmax(0, 1fr); align-items: center; border-top: 1px solid var(--border); }
.card.list.selectable > .selrow:first-child { border-top: 0; }
.card.list.selectable > .selrow > .row { border-top: 0; }
.card.list.selectable > .selrow.th { position: sticky; top: var(--top, 0); z-index: 3; background: color-mix(in srgb, var(--sunken) 70%, var(--surface)); }
.selcb { display: flex; justify-content: center; } 
.selbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 0 0 12px; padding: 10px 14px; border: 1px solid var(--border); border-radius: 10px; }
.selbar .sub { font-weight: 400; letter-spacing: .01em; margin-right: auto; }
${/* 12 Dec 2026: hidden means hidden (its display: flex showed an empty bar above every company's invoices). */""}
.selbar[hidden] { display: none; }
.signed-in #view :is(.selpanel, .awx) dl.read dd.mono { white-space: normal; word-break: break-all; min-width: 0; }
.selpanel { margin-bottom: 20px; } .selpanel h2 { font-weight: 400; font-size: 13px; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
.seltbl td.num { font-variant-numeric: tabular-nums; font-weight: 300; white-space: nowrap; } .seltbl .pill { font-weight: 400; }
.pdfframe { display: block; flex: none; width: 100%; max-width: 820px; height: 600px; border: 0; background: #fff; border-radius: 6px; box-shadow: 0 1px 2px rgba(16,24,40,.08), 0 8px 24px -8px rgba(16,24,40,.18); }
.idps { display: grid; gap: 8px; margin-top: 10px; }
ul.plain { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; }
ul.plain li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.offboarding .btn { height: auto; min-height: 40px; padding: 9px 16px; line-height: 1.3; white-space: normal; text-align: left; max-width: 100%; }
.offboarding p { overflow-wrap: anywhere; }
.appbar { border-bottom: 1px solid color-mix(in srgb, var(--border) 70%, transparent); background: color-mix(in srgb, var(--bg) 84%, transparent); }
@media (min-width: 901px) { .appbar { position: sticky; top: 64px; z-index: 30; backdrop-filter: saturate(1.4) blur(14px); -webkit-backdrop-filter: saturate(1.4) blur(14px); } }
.appbar .wrap { display: flex; align-items: center; gap: 12px; }
.who-am-i { display: none; align-items: center; gap: 8px; color: var(--muted); font-size: 13px; white-space: nowrap; }
.who-am-i { min-width: 0; flex: 1 1 auto; justify-content: flex-end; }
.who-am-i #who { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.who-am-i #who .wn { color: var(--text); font-weight: 600; }
.who-am-i #who .we { display: none; }
@media (min-width: 1500px) { .who-am-i #who .we { display: inline; } }
.signed-in .who-am-i { display: inline-flex; }
.who-am-i button { border: 0; background: none; color: var(--muted); cursor: pointer; padding: 6px; border-radius: 8px; display: inline-flex; }
.who-am-i button:hover { color: var(--text); background: var(--sunken); }
.signed-out .who-am-i { display: none; }
.signed-out .appbar .wrap { height: 44px; padding-top: 0; align-content: center; }
.appbar .test { margin-left: 12px; padding: 5px 9px; font-size: 12px; background: var(--warn-soft); border: 1px solid color-mix(in srgb, var(--warn) 30%, var(--surface)); }
@media (max-width: 640px) { .appbar .test .tl { display: none; } }
label.check { display: flex; gap: 8px; align-items: flex-start; margin: 12px 0; font-size: 14px; line-height: 1.45; }
label.check input { margin-top: 3px; } .form-row label.check { display: flex; font-weight: 460; }
.appbar .spacer { margin-left: auto; }
.auth { max-width: 460px; margin: 7vh auto 40px; padding: 28px; }
.auth h1 { font-size: 26px; letter-spacing: -.02em; margin: 0 0 6px; }
.auth p { color: var(--muted); margin: 0 0 18px; }
.auth label { display: block; font-weight: 650; font-size: 14px; margin: 14px 0 6px; }
.field { width: 100%; font: inherit; padding: 11px 13px; border-radius: 12px; border: 1px solid var(--border); background: var(--surface); color: var(--text); }
.field:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
.addr { display: flex; align-items: center; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow: hidden; }
.addr .field { border: 0; border-radius: 0; min-width: 0; }
.addr span { padding: 0 12px; color: var(--text); font-size: 14px; white-space: nowrap; }
.auth .btn.primary { width: 100%; justify-content: center; margin-top: 18px; }
.auth .alt { margin-top: 14px; font-size: 14px; text-align: center; }
.note-ok, .note-bad, .note-info { padding: 10px 13px; border-radius: 12px; font-size: 14px; font-weight: 550; margin: 12px 0 0; }
.note-ok { background: var(--ok-soft); color: var(--ok); }
.note-bad { background: var(--bad-soft); color: var(--bad); }
.note-info { background: var(--sunken); color: var(--muted); }
.auth .inbox { margin: 0 0 12px; }
.auth .btn + .btn, .auth .note-ok + .btn { margin-left: 8px; }
.auth p + .btn, .auth .once + p { margin-top: 12px; }
.cmd { display: block; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; line-height: 1.55; background: var(--sunken); padding: 12px 14px; border-radius: 12px; white-space: pre-wrap; overflow-wrap: anywhere; margin: 10px 0 0; }
.waits { margin-top: 22px; }
.form-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; margin-top: 12px; }
.form-row > div { flex: 1 1 180px; min-width: 0; }
.form-row label { display: block; font-size: 13px; font-weight: 650; color: var(--muted); margin-bottom: 5px; }
.table { width: 100%; border-collapse: collapse; font-size: 14px; }
.table th { text-align: left; color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .05em; font-weight: 650; padding: 10px 14px; background: var(--sunken); }
.table td { padding: 11px 14px; border-top: 1px solid var(--border); vertical-align: top; overflow-wrap: anywhere; }
.table td.r, .table th.r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.scroll { overflow-x: auto; }
.pill { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 12.5px; font-weight: 650; background: var(--sunken); color: var(--muted); white-space: nowrap; }
.table td.r.acts { white-space: normal; text-align: right; }
.table td.r.acts .btn { margin: 2px 0; }
.panel h2.sub-h { margin-top: 22px; }
.panel > .row2 { margin-top: 14px; }
.pill.ok { background: var(--ok-soft); color: var(--ok); } .pill.bad { background: var(--bad-soft); color: var(--bad); } .pill.warn { background: var(--warn-soft); color: var(--warn); }
.split2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; margin-top: 16px; }
@media (max-width: 900px) { .split2 { grid-template-columns: minmax(0, 1fr); } }
.panel h2 { margin: 0 0 12px; font-size: 17px; }
.findings { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.findings li { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; }
.findings li .ic { flex: none; margin-top: 2px; }
.findings li.block { color: var(--bad); } .findings li.review, .findings li.wait { color: var(--warn); } .findings li.ok { color: var(--ok); }
.timeline { list-style: none; margin: 0; padding: 0 0 0 4px; display: grid; gap: 12px; }
.timeline li { padding-left: 16px; border-left: 2px solid var(--border); font-size: 14px; }
.timeline li b { display: block; }
.timeline li span { color: var(--muted); }
.once { border: 1px dashed var(--warn); background: var(--warn-soft); color: var(--text); padding: 12px 14px; border-radius: 12px; margin-top: 12px; font-size: 14px; }
.once code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
.once.invite { display: flex; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.once.invite > div { flex: 1 1 220px; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.once.invite p { margin: 0; }
.once.invite .row2 { display: flex; gap: 8px; }
img.qr { width: 180px; height: 180px; background: #fff; border-radius: 8px; padding: 6px; flex: none; }
.docv .bar2 .btn { margin-left: auto; }
.expired { max-width: 460px; margin: 10vh auto; text-align: center; }

.co { display: inline-flex; align-items: center; gap: 8px; min-width: 0; max-width: 460px; flex: 0 1 auto; padding: 3px 11px 3px 3px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); text-decoration: none; color: var(--text); font: 600 13px/1.2 Inter, system-ui, sans-serif; }
.co:empty { display: none; }
.co:hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); }
.co .av { flex: none; width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; background: var(--accent); color: #fff; font-weight: 700; font-size: 12px; }
.co .cn { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.co .aw { flex: none; display: inline-flex; align-items: center; gap: 5px; color: var(--muted); font-weight: 600; font-size: 12px; white-space: nowrap; padding-left: 8px; border-left: 1px solid var(--border); }
.co .aw i { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); }
.co .aw.active i { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-soft); }
.co .aw.demo i { background: var(--warn); }
.co .aw.created i, .co .aw.pending i, .co .aw.action_required i, .co .aw.opening i { background: var(--warn); }
.co .aw.refused i, .co .aw.closed i, .co .aw.dormant i { background: var(--bad); }
.who-am-i { gap: 10px; }
.btn[hidden] { display: none; }
@media (max-width: 1499px) { .co .awl { display: none; } }
@media (max-width: 1499px) { .who-am-i #who { display: none; } }
code.idc { font: 500 12px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--sunken); color: var(--muted); padding: 1px 6px; border-radius: 6px; white-space: nowrap; }
@media (min-width: 861px) { .row { grid-template-columns: minmax(0, 2fr) minmax(0, 1.3fr) 104px 138px 248px minmax(0, 2fr) 18px; } .row .st { white-space: nowrap; } }
.tile { transition: border-color .15s; }
.card.list { border-radius: var(--r); }
.pft td .sub { display: block; color: var(--muted); font-size: 12.5px; margin-top: 3px; }
.pft td .pill + .sub { margin-top: 5px; }
@media (max-width: 900px) { .co .aw .aww { display: none; } .co .aw { padding-left: 6px; } }
@media (max-width: 640px) { .co { max-width: 50vw; padding-left: 10px; } .co .av { display: none; } .tiles.pf .tile:last-child { grid-column: auto; } }
@media (max-width: 419px) { .co .cn .cx { display: none; } .co { max-width: 62vw; } }
.trow > .rail { white-space: normal; overflow-wrap: anywhere; line-height: 1.35; }
@media (max-width: 640px) {
  .pfl .scroll { overflow: visible; }
  .pft thead { display: none; }
  .pft, .pft tbody { display: block; }
  .pft tr { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 16px; border-top: 1px solid var(--border); }
  .pft tr:first-child { border-top: 0; }
  .pft td, .pft td.r { border: 0; padding: 0; text-align: left; white-space: normal; overflow-wrap: normal; }
  .pft td[data-l] { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
  .pft td[data-l]::before { content: attr(data-l); color: var(--muted); font-size: 12px; font-weight: 650; text-transform: uppercase; letter-spacing: .04em; min-width: 9em; }
  .pft td[data-l] .sub { display: inline; margin: 0; }
  .pft td.pay[data-l] .pv { display: inline-flex; gap: 8px; align-items: baseline; }
  .pft td.pay[data-l] .meter { flex-basis: 100%; max-width: none; margin-top: 2px; }
  .trow > .what { white-space: normal; overflow-wrap: anywhere; }
}
.tile .l { align-items: flex-start; } .tile .l .ic { margin-top: 1px; }

.appbar .wrap { height: 48px; }
.av2 { flex: none; width: 28px; height: 28px; border-radius: 50%; display: inline-grid; place-items: center; background: var(--accent-soft); color: var(--accent); font: 700 11px/1 Inter, system-ui, sans-serif; letter-spacing: .02em; }
.row > .sup { display: flex; align-items: center; gap: 10px; }
.row .sup .sn { min-width: 0; }
.row > .why { display: flex; align-items: center; gap: 6px; }
.row > .why .ic { flex: none; display: inline-flex; color: var(--faint); }
.trow > .what { display: flex; align-items: center; gap: 10px; }
.trow > .what .wt { min-width: 0; }
.seg { display: flex; gap: 2px; height: 10px; border-radius: 999px; overflow: hidden; background: var(--sunken); }
.seg span { height: 100%; }
.seg.empty { opacity: .6; }
.s0 { background: var(--accent); } .s1 { background: color-mix(in srgb, var(--accent) 64%, var(--surface)); } .s2 { background: color-mix(in srgb, var(--accent) 38%, var(--surface)); } .s3 { background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
ul.legend { list-style: none; margin: 10px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 13px; }
ul.legend li { display: inline-flex; align-items: center; gap: 6px; }
ul.legend li i { width: 10px; height: 10px; border-radius: 3px; }
ul.legend li span { color: var(--muted); }
ul.legend li.zero { opacity: .55; }
.meter { display: block; width: 100%; max-width: 220px; height: 6px; border-radius: 999px; background: var(--sunken); overflow: hidden; margin-top: 6px; }
.meter > span { display: block; height: 100%; background: var(--accent); border-radius: 999px; }
@media (max-width: 900px) { .ovtop { grid-template-columns: minmax(0, 1fr); } }
.panel.due h2 { margin: 0 0 12px; }
p.fine { color: var(--muted); font-size: 12.5px; margin: 8px 0 0; }
details.about-sign > :is(p, ul) { margin: 8px 0 0; font-size: 15px; line-height: 1.5; color: var(--muted); } details.about-sign ul { padding-left: 18px; } details.about-sign li + li { margin-top: 4px; }
details.about-sign h3 { margin: 18px 0 0; font-size: 15px; }
.waits { margin-top: 18px; }
.inbox { margin: 14px 0 0; }
.mailpops { position: fixed; top: 76px; right: max(16px, env(safe-area-inset-right)); z-index: 60; display: grid; gap: 10px; width: min(360px, calc(100vw - 32px)); }
.mailpop { display: grid; grid-template-columns: 40px 1fr 20px; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 14px; background: #0e1830; border: 1px solid rgba(240, 179, 84, .55); color: #e8edf6; text-decoration: none; box-shadow: 0 12px 32px rgba(0, 0, 0, .45); animation: mpIn .45s cubic-bezier(.2, .8, .2, 1); }
.mailpop .mp-ic { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 12px; background: rgba(240, 179, 84, .14); color: #f0b354; animation: mpRing 1.6s ease-in-out 2; }
.mailpop .mp-t { display: grid; gap: 2px; } .mailpop .mp-t .sub { color: rgba(214, 222, 236, .7); font-size: 12.5px; }
@keyframes mpIn { from { opacity: 0; transform: translateY(-10px) scale(.98); } to { opacity: 1; transform: none; } }
@keyframes mpRing { 0%, 100% { transform: none; } 20% { transform: rotate(-12deg); } 40% { transform: rotate(10deg); } 60% { transform: rotate(-6deg); } }
@media (prefers-reduced-motion: reduce) { .mailpop, .mailpop .mp-ic { animation: none; } }
.tile.quiet .v { color: var(--muted); font-size: clamp(18px, 1.8vw, 22px); }
.tiles.pf { grid-template-columns: minmax(0, 1fr) minmax(0, 1.9fr) minmax(0, 1.1fr) minmax(0, 1fr); }
@media (max-width: 900px) { .tiles.pf { grid-template-columns: repeat(2, minmax(0, 1fr)); } .tiles.pf .tile.wide { grid-column: 1 / -1; } }
.pfgate { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.pfin { display: flex; gap: 8px; align-items: center; }
.pfin .field { width: 260px; padding: 9px 12px; }
.pfin .btn { white-space: nowrap; }
.pfchip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); font-size: 13px; font-weight: 600; color: var(--ok); }
.pfchip .dot { color: var(--faint); }
.pfnew { padding: 18px 22px; display: grid; gap: 12px; } .pfnew .l { display: flex; align-items: center; gap: 8px; font-weight: 600; } .pfnew .pfin { flex-wrap: wrap; } .pfnew .pfin .field { flex: 1 1 200px; width: auto; }
.pfnew code.idc { overflow-wrap: anywhere; word-break: break-all; } .pfnew p { margin: 0; } .pfnew .row2 { flex-wrap: wrap; }
.pfpk { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; margin: 26px 0 0; padding: 20px 24px; border: 1px solid var(--border); border-radius: 22px; background: color-mix(in srgb, var(--surface) 72%, transparent); }
.pfpk-pic { flex: 0 0 auto; display: grid; place-items: center; width: 52px; height: 52px; border-radius: 50%; border: 1px solid var(--border); color: var(--accent); }
.pfpk-pic .ic svg { width: 24px; height: 24px; }
.pfpk-t { flex: 1 1 240px; } .pfpk-t h3 { margin: 0 0 2px; font-size: 18px; font-weight: 600; } .pfpk-t p { margin: 0; color: var(--muted); font-size: 14px; }
.pfpk-a { display: flex; align-items: center; gap: 16px; }
button.linkish { border: 0; background: none; padding: 0; font: inherit; color: var(--accent); cursor: pointer; }
.pft td.pco { display: flex; align-items: center; gap: 10px; }
.pft td.pay .pv { display: block; }
.table.vat th.sh, .table.vat td.sh { width: 22%; }
.table.vat td:first-child { min-width: 10em; }
.table.vat td.sh .meter { margin-top: 7px; max-width: none; }
.table.vat tr.tot td { background: color-mix(in srgb, var(--sunken) 55%, var(--surface)); }
.table tr.ln td { padding-top: 3px; padding-bottom: 3px; border-top: 0; font-size: 13.5px; color: var(--muted); }
.table tr.ln:last-child td, .table tr.ln + tr.en td { }
.table tr.en td { padding-top: 12px; padding-bottom: 4px; }
.table tr.ln td.r { color: var(--text); font-variant-numeric: tabular-nums; }
.table td.pn { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
@media (max-width: 640px) {
  .pfgate { align-items: stretch; width: 100%; } .pfin { flex-wrap: wrap; } .pfin .field { width: 100%; flex: 1 1 100%; }
  .table.vat th.sh, .table.vat td.sh { display: none; }
}
@media (max-width: 900px) {
  .appbar .wrap { height: auto; flex-wrap: wrap; row-gap: 0; padding-top: 8px; }
  .who-am-i #who { max-width: 46vw; overflow: hidden; text-overflow: ellipsis; }
}
@media (max-width: 640px) {
  .who-am-i #who { max-width: 52vw; }
  .who-am-i #who .wc { display: none; }
  .auth { margin-top: 3vh; padding: 20px; }
}
.drop.eng { position: relative; margin-top: 18px; padding: 12px 14px; }
.drop.eng .ic { width: 36px; height: 36px; border-radius: 10px; }
.work { margin-top: 14px; }
.work h2 { margin-bottom: 10px; }
.work ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.work li { display: grid; grid-template-columns: 4.6em minmax(0, 8.5em) minmax(0, 1fr); gap: 2px 12px; align-items: baseline; font-size: 14px; }
.work li time { color: var(--muted); font-size: 12.5px; font-variant-numeric: tabular-nums; }
.work li b { font-weight: 650; overflow-wrap: anywhere; }
.work li b.claude { color: var(--accent); }
.work .we { color: var(--muted); font-size: 14px; margin: 0; }
.work details { margin-top: 10px; }
.work summary { cursor: pointer; color: var(--muted); font-size: 13px; font-weight: 600; }
.work details ol { margin-top: 8px; }
@media (max-width: 860px) { .drop.eng > .ic { display: none; } .drop.eng { gap: 10px; } }
@media (max-width: 640px) { .work li { display: block; line-height: 1.45; } .work li time, .work li b { margin-right: 8px; } }
.note-warn { padding: 10px 13px; border-radius: 12px; font-size: 14px; font-weight: 550; margin: 12px 0 0; background: var(--warn-soft); color: var(--warn); }
.pay p.lead { margin: 0; font-size: 14px; }
.pay p { overflow-wrap: anywhere; }
.pay dl.read { margin-top: 14px; }
.pay .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.pay details { margin-top: 12px; } .pay > details + [class^=note-], .pay > .acts + [role=status]:not(:empty) { margin-top: 14px; }
.pay summary { cursor: pointer; color: var(--muted); font-size: 13px; font-weight: 600; }
.pay details dl.read { margin-top: 10px; }
.stack > .work { margin-top: 0; }
.proof .pb { padding: 14px 0 0; margin-top: 14px; border-top: 1px solid var(--border); }
.proof .pb:first-of-type { padding-top: 0; margin-top: 0; border-top: 0; }
.proof p.pr { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; margin: 0; font-size: 14px; }
.proof p.pr > .ic { flex: none; color: var(--ok); }
.proof .pb.wait p.pr > .ic { color: var(--faint); }
.proof p.pr > b { font-weight: 650; }
.proof p.wt { margin: 6px 0 0; color: var(--muted); font-size: 14px; }
.proof details, .archive details { margin-top: 10px; }
.proof summary, .archive summary { cursor: pointer; color: var(--muted); font-size: 13px; font-weight: 600; }
.proof details dl.read, .proof details .table { margin-top: 10px; }
.proof .table th, .proof .table td { padding: 6px 8px; }
.proof .table tr.en td { padding-top: 10px; font-size: 13px; color: var(--muted); }
ul.files { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 8px; }
ul.files li { min-width: 0; font-size: 14px; }
ul.files button.linkish { text-align: left; font-weight: 600; overflow-wrap: anywhere; }
ul.files button.linkish[aria-pressed="true"] { color: var(--text); }
ul.files .fd { display: block; color: var(--muted); font-size: 12.5px; overflow-wrap: anywhere; margin-top: 2px; }
.pages:focus-visible { outline-offset: -3px; }
.proof .pages { margin-top: 12px; }
.proof .pages:empty { display: none; }
.proof a.arch { margin-left: auto; font-size: 14px; font-weight: 600; color: var(--accent); text-decoration: none; white-space: nowrap; }
.proof .pb.wait a.arch { display: inline-block; margin: 8px 0 0; }
.archive details { margin: 4px 0 0 0; }
.archive details details { margin-left: 14px; }
.archive summary { color: var(--text); font-size: 14px; }
.archive ul.files { margin: 6px 0 4px 14px; }
.split.inv { reading-flow: grid-order; } .split.inv > .stack { order: 1; }
@media (max-width: 980px) { .split.inv > .stack { order: -1; } }

.auth { max-width: 480px; margin: 9vh auto 48px; padding: 40px 40px 36px; border-radius: 22px; }
.auth h1 { font-size: 28px; line-height: 1.2; margin: 0 0 10px; }
.auth p { line-height: 1.6; margin: 0 0 22px; }
.auth label { font-weight: 600; margin: 18px 0 8px; }
.auth .btn.primary { margin-top: 24px; }
.auth p.hint { font-size: 13px; color: var(--muted); margin: 8px 2px 0; line-height: 1.5; }
.auth .alt { margin: 18px 0 0; color: var(--muted); }
.auth .alt a { color: var(--accent); font-weight: 600; text-decoration: none; }
.auth .alt a:hover { text-decoration: underline; }
.auth .note-ok, .auth .note-bad, .auth .note-info { font-weight: 500; line-height: 1.5; margin: 12px 0 0; }
.auth .stage > .note-ok:first-child { margin: 0 0 4px; }
.auth .stage > p { margin: 16px 0 0; }
ol.stepper { list-style: none; margin: 4px 0 0; padding: 0; display: grid; grid-template-columns: auto auto auto; justify-content: space-between; gap: 8px; counter-reset: none; }
ol.stepper li { position: relative; display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--muted); font-size: 13.5px; font-weight: 600; }
ol.stepper li .n { flex: none; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; line-height: 1; background: var(--sunken); color: var(--muted); font-size: 12.5px; font-weight: 700; }
ol.stepper li .sl { white-space: nowrap; }
ol.stepper li.now { color: var(--text); }
ol.stepper li.now .n { background: var(--accent); color: #fff; box-shadow: 0 0 0 4px var(--accent-soft); }
ol.stepper li.done .n { background: var(--ok-soft); color: var(--ok); }
ol.stepper li.done .n .ic { display: inline-flex; }
.auth p.stepsub { margin: 14px 0 6px; padding-top: 14px; border-top: 1px solid var(--border); font-size: 14px; }
.addr:focus-within { outline: 2px solid var(--accent); outline-offset: 1px; }
.addr .field:focus { outline: none; }
.auth .stage { animation: rise .28s ease-out both; }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { .auth .stage { animation: none; } }
@media (max-width: 640px) { .auth { margin-top: 4vh; padding: 28px 22px 24px; } .auth h1 { font-size: 24px; } }
.hero, .trust { display: none; }
.signed-out .hero { display: grid; flex: 1 0 auto; min-height: 34vh; min-height: 34svh; padding: 16px 12px 44px; }
.signed-out #foot, .signed-out .foot-awx { display: none; }
.awx-app { display: none; }
@media (max-width: 759px) { body .awx-row { display: none; } .signed-out .awx-app { display: inline-flex; } }
.signed-out { display: flex; flex-direction: column; min-height: 100vh; min-height: 100svh; }
.signed-out main { position: relative; z-index: 1; margin-top: -28px; padding: 0; }
.signed-out .auth { margin: 0 auto; border-radius: 16px; }
.signed-out .trust { display: grid; gap: 2px; margin: auto 0 0; padding: 10px var(--gut, 16px) 12px; text-align: center; color: var(--faint); font-size: 12.5px; line-height: 1.4; }
.signed-out > #pask-space { display: none; }
@media (min-width: 1024px) {
  .signed-out { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: auto auto 1fr auto auto 1fr; }
  .signed-out header.top { grid-column: 1 / -1; grid-row: 1; }
  .signed-out .appbar { grid-column: 1 / -1; grid-row: 2; }
  .signed-out .hero { grid-column: 1; grid-row: 3 / -1; min-height: 0; padding: 40px 48px; }
  .signed-out main { grid-column: 2; grid-row: 4; margin: 0; padding: 0 40px; }
  .signed-out .auth { max-width: 460px; }
  .signed-out .trust { grid-column: 2; grid-row: 5; margin: 0; padding: 18px 40px 0; }
}
#view > .panel + .panel, #view > .panel + .split2, #view > .split2 + .panel, #view > .note-info + .panel, #view > .panel + .cx-setup-h { margin-top: 16px; }
#view > .head + .panel { margin-top: 4px; }
@keyframes cxflash { from { box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 45%, transparent); } to { box-shadow: var(--shadow); } }
.flash { animation: cxflash 1.6s ease-out; }
@media (prefers-reduced-motion: reduce) { .flash { animation: none; outline: 2px solid var(--accent); outline-offset: 2px; } }
.cx-sum { display: grid; grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); gap: 10px; margin: 14px 0 6px; }
.cx-stat { border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; background: var(--surface); display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.cx-stat b { font-size: 22px; letter-spacing: -.01em; line-height: 1.15; }
.cx-stat span { color: var(--muted); font-size: 12.5px; line-height: 1.3; }
.cx-stat.here { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 30%, var(--border)); }
.cx-stat.here b { color: var(--accent); }
.cx-stat.ok b { color: var(--ok); } .cx-stat.tmoney b { color: var(--accent); } .cx-stat.warn b { color: var(--warn); } .cx-stat.plan b { color: var(--muted); }
@media (min-width: 901px) and (max-width: 1599px) { .co .aw .aww { display: none; } .co .aw { padding-left: 6px; } }
.cx-links { margin: 10px 0 0; }
.cx-jump { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.cx-jump button { border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 12px; padding: 5px 11px; text-align: left; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.cx-jump button:hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); color: var(--accent); }
.connections h2.sub-h, #view > .panel[id] { scroll-margin-top: 16px; }
@media (min-width: 901px) { .connections h2.sub-h, #view > .panel[id] { scroll-margin-top: 124px; } }
ul.cx-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 258px), 1fr)); gap: 10px; margin-top: 2px; }
ul.cx-grid > li.cx-card { display: flex; flex-direction: column; align-items: stretch; gap: 7px; padding: 12px 13px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); min-width: 0; transition: border-color .15s, box-shadow .15s; }
ul.cx-grid > li.cx-card:hover { border-color: color-mix(in srgb, var(--accent) 28%, var(--border)); box-shadow: 0 1px 2px rgba(16,24,40,.05), 0 6px 16px -10px rgba(16,24,40,.22); }
li.cx-card.on { border-color: color-mix(in srgb, var(--ok) 45%, var(--border)); box-shadow: inset 3px 0 0 var(--ok); }
li.cx-card.planned { border-style: dashed; background: transparent; }
.cx-top { display: flex; gap: 11px; align-items: flex-start; }
.cx-mark { flex: none; width: 40px; height: 40px; border-radius: 10px; display: grid; place-items: center; font-weight: 750; font-size: 12.5px; letter-spacing: -.01em; background: var(--sunken); color: var(--text); border: 1px solid color-mix(in srgb, var(--border) 70%, transparent); }
.cx-mark.cx-logos { display: flex; align-items: center; justify-content: center; gap: 4px; padding: 0 7px; background: #fff; border-color: rgba(16,24,40,.10); }
.cx-logos img { display: block; width: 24px; height: 24px; object-fit: contain; }
.cx-logos.n2 { width: 56px; } .cx-logos.n2 img { width: 19px; height: 19px; }
.cx-logos.n3 { width: 72px; } .cx-logos.n3 img { width: 17px; height: 17px; }
.cx-logos.wide { width: 84px; padding: 0 9px; } .cx-logos.wide img { width: 100%; height: 24px; }
.cx-logos img.k-visa { width: 60px; height: 38px; object-fit: cover; }
@media (max-width: 640px) { .cx-sum { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; } .cx-stat { padding: 8px 9px; border-radius: 10px; } .cx-stat b { font-size: 18px; } .cx-stat span { font-size: 11.5px; } }
.cx-mark.ic-mark { background: var(--accent-soft); color: var(--accent); border-color: transparent; }
.cx-mark.cx-letters { background: var(--sunken); color: var(--muted); }
h2.sub-h .cx-n { display: inline-block; margin-left: 8px; padding: 1px 8px; border-radius: 999px; background: var(--sunken); color: var(--muted); font-size: 12px; font-weight: 650; vertical-align: 2px; letter-spacing: 0; }
.connections h2.sub-h { font-size: 15px; letter-spacing: -.005em; margin: 22px 0 10px; padding-top: 14px; border-top: 1px solid var(--border); }
.cx-jump button .num { margin-left: 6px; color: var(--muted); font-weight: 600; }
.cx-mark.g-rails { background: var(--awx-soft); color: var(--awx); } .cx-mark.g-ai { background: var(--claude-soft); color: var(--claude); }
.cx-mark.g-api, .cx-mark.g-no_code { background: var(--accent-soft); color: var(--accent); } .cx-mark.g-accounting { background: var(--ok-soft); color: var(--ok); }
.cx-nm { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; }
.cx-nm b { font-size: 14.5px; line-height: 1.3; overflow-wrap: anywhere; }
.pill.tmoney { background: var(--accent-soft); color: var(--accent); } .pill.plan { background: transparent; border: 1px dashed var(--border); color: var(--muted); }
.cx-what { margin: 0; font-size: 13px; line-height: 1.45; color: var(--muted); }
.cx-more { font-size: 13px; color: var(--muted); }
.cx-more summary { cursor: pointer; color: var(--accent); font-weight: 600; width: max-content; }
.cx-more p { margin: 6px 0 0; line-height: 1.45; }
.cx-here { margin: 0; display: flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 600; flex-wrap: wrap; }
.cx-here i { width: 8px; height: 8px; border-radius: 50%; background: var(--faint); flex: none; }
.cx-here.connected { color: var(--ok); } .cx-here.connected i { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-soft); }
.cx-here.not_connected { color: var(--text); } .cx-here.not_connected i { background: var(--accent); }
.cx-here.not_available { color: var(--muted); }
.cx-needs { margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--muted); }
.cx-needs b { color: var(--text); font-weight: 650; }
.cx-acts { margin-top: auto; padding-top: 4px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; font-size: 13.5px; }
.cx-acts .btn { height: 34px; padding: 0 13px; font-size: 13.5px; }
.cx-setup-h { margin: 28px 0 10px; }
.cx-setup-h h2 { margin: 0 0 4px; font-size: 20px; letter-spacing: -.01em; }
.cx-setup-h p { margin: 0; }
a.cx-pointer { display: flex; align-items: center; gap: 14px; text-decoration: none; color: var(--text); }
a.cx-pointer > div { flex: 1; min-width: 0; } a.cx-pointer p { margin: 2px 0 0; }
a.cx-pointer:hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); }
.startc { padding: 18px 20px; margin: 16px 0; }
.startc .dh h2 { margin: 0; font-size: 17px; } .startc .dh p { margin: 2px 0 0; }
.st-steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 10px; margin-top: 14px; }
a.st-step { display: flex; align-items: center; gap: 10px; padding: 12px; border: 1px solid var(--border); border-radius: 12px; text-decoration: none; color: var(--text); min-width: 0; }
a.st-step:hover { border-color: color-mix(in srgb, var(--accent) 40%, var(--border)); background: color-mix(in srgb, var(--accent-soft) 40%, transparent); }
.st-n { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 750; background: var(--accent); color: #fff; }
.st-ic { flex: none; color: var(--accent); display: inline-flex; }
.st-b { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; } .st-b b { font-size: 14px; } .st-b .sub { font-size: 12.5px; line-height: 1.35; overflow-wrap: anywhere; }
.awpill.down { background: var(--sunken); color: var(--muted); } .awpill.down i { background: var(--faint); } .awpill.down i::after { display: none; }
.awov:has(.awpill.down) { border-color: var(--border); }
@media (max-width: 640px) {
  ul.cx-grid > li.cx-card { padding: 13px; }
}`;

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

// The client: plain JS (no template literals in it, so it can sit in this file as a raw string).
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
${/* What an accounting file does not hold (x-purser-not-in-file, cloud/src/connections.ts), said under its button: never a file that looks whole and is not. */""}
const idsOf=(ids,n)=>({n,ids:ids.slice(0,20).join(', ')+(n>Math.min(20,ids.length)?' …':'')});
const leftOut=(r)=>{let o={};try{o=JSON.parse(r.headers.get('x-purser-not-in-file')||'{}')}catch(e){}const v=(k)=>idsOf(o[k].ids,o[k].n);return [o.held&&t('cs.csv.left_held',v('held')),o.currency&&t('cs.csv.left_currency',v('currency'))].filter(Boolean).map((x)=>note(x,'bad'))};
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
   tabs; Sandbox for any sandbox company), and the pages outside accounts payable (Receivables, Agents, Tokenisation) only
   while the company shows them (GET /v1/me pages.non_ap: hidden by default for a pilot company). Only the menu: a hidden
   page's route stays, the search finds it, and a link to it still opens it. */""}
const NON_AP_TABS=['receivables','agents','tokenisation'];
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
      ${/* A pilot key opens the company at once (23 Dec 2026, the owner: "first just get into the sandbox after putting in the key"). */""}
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
${/* 18 Dec 2026 (the owner: "send something to the e-mail and it pops up"): an invoice that comes in by e-mail pops up on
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

${/* An upload: PDF, JPEG or PNG, one file, at most 15 MB, refused here in words before anything is sent. */""}
const ENG_MAX=15*1024*1024;
${/* 18 Dec 2026: a UBL / Peppol invoice too (the XML an accounting package exports; the engine reads it as structured data). */""}
const ENG_TYPES={'application/pdf':/\.pdf$/i,'image/jpeg':/\.jpe?g$/i,'image/png':/\.png$/i,'application/xml':/\.xml$/i,'text/xml':/\.xml$/i};
const ENG_BATCH=20;
const fileType=(f)=>{if(f.type)return ENG_TYPES[f.type]?f.type:'';for(const k in ENG_TYPES)if(ENG_TYPES[k].test(f.name||''))return k;return ''};
const readBase64=(f)=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>{const s=String(r.result||'');ok(s.slice(s.indexOf(',')+1))};r.onerror=()=>no(r.error);r.readAsDataURL(f)});
function uploadRow(o){
  const said=el('div','');said.setAttribute('role','status');
  const file=el('input','');file.type='file';file.id='eng-file';file.accept='application/pdf,image/jpeg,image/png,application/xml,text/xml,.pdf,.jpg,.jpeg,.png,.xml';file.multiple=true;file.tabIndex=-1;file.setAttribute('aria-hidden','true');
  const up=btn(t('cs.eng.upload'),'primary');
  const drop=el('div','drop eng',[ic('file-text'),el('span','sub',t('cs.eng.upload_sub')),up,file]);
  ${/* After it is filed: the lists read the cloud's copy, which a sync feeds. The clerk may not ask for one, and the upload's
     own answer did it (r). Filed stays filed: a sync that fails is said beside it. */""}
  const fed=async(r)=>{if(!(ME&&ME.scopes||[]).includes('admin'))return r;try{return await engineCall('/v1/engine/sync',{method:'POST'})}catch(e){if(e instanceof Expired)throw e;return {error:e.message}}};
  const busy=(on)=>{up.disabled=on;up.textContent=on?t('cs.eng.uploading'):t('cs.eng.upload')};
  async function send(fs){
    if(!fs.length||up.disabled)return;
    if(fs.length>ENG_BATCH){said.replaceChildren(note(t('cs.eng.one_file'),'bad'));return}
    ${/* 18 Dec 2026: several files at once (a month of invoices, or an accounting package's export), one after the other. */""}
    if(fs.length>1)return sendMany(fs);
    const f=fs[0],mime=fileType(f);
    const no=!mime?t('cs.eng.wrong_type'):f.size>ENG_MAX?t('cs.eng.too_big'):!f.size?t('cs.eng.unreadable'):'';
    if(no){said.replaceChildren(note(no,'bad'));return}
    busy(true);said.replaceChildren();
    try{
      let base64;try{base64=await readBase64(f)}catch(e){said.replaceChildren(note(t('cs.eng.unreadable'),'bad'));return}
      const name=String(f.name||'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,200)||'upload';
      const r=await engineCall('/v1/engine/documents',{method:'POST',body:{filename:name,mime,base64}});
      const inv=r.invoice&&r.invoice.id?r.invoice:null;
      const open=()=>{const a=el('a','',t('cs.eng.open_invoice'));a.href='#/invoices/'+encodeURIComponent(inv.id);return a};
      if(r.kind==='duplicate_document'){said.replaceChildren(el('p','note-info',[t('cs.eng.duplicate'),inv?' ':null,inv?open():null]));return}
      const s=await fed(r);engineStale();
      await o.filed(inv);
      said.replaceChildren(note(inv?t('cs.eng.filed',{id:inv.id}):t('cs.eng.filed_other'),'ok'));
      if(s&&s.error)said.append(note(s.error,'bad'));if(r.hidden)said.append(note(r.hidden[L.lang],'info'));
    }catch(e){if(!(e instanceof Expired)){said.replaceChildren(note(e.message,'bad'));if(e.status===422)said.append(stoppedLink())}}
    finally{busy(false)}
  }
  async function sendMany(fs){
    busy(true);said.replaceChildren();let filed=0,dup=0,last=null,held=false;const bad=[],hid=[];
    try{
      for(const [n,f] of fs.entries()){up.textContent=t('cs.eng.batch_busy',{n:n+1,of:fs.length});
        const name=String(f.name||'').replace(/[\u0000-\u001f\u007f]/g,'').slice(0,200)||'upload',mime=fileType(f);
        if(!mime||f.size>ENG_MAX||!f.size){bad.push(name+': '+(!mime?t('cs.eng.wrong_type'):f.size>ENG_MAX?t('cs.eng.too_big'):t('cs.eng.unreadable')));continue}
        try{const base64=await readBase64(f);const r=await engineCall('/v1/engine/documents',{method:'POST',body:{filename:name,mime,base64}});if(r.kind==='duplicate_document')dup++;else{filed++;last=r;if(r.hidden)hid.push(name+': '+r.hidden[L.lang])}}
        catch(e){if(e instanceof Expired)throw e;if(e&&e.status===422)held=true;bad.push(name+': '+(e&&e.message?e.message:''))}}
      if(filed){const s=await fed(last);engineStale();await o.filed();if(s&&s.error)bad.push(s.error)}
      said.replaceChildren(note(t('cs.eng.batch_done',{n:filed,d:dup,b:bad.length}),filed?'ok':'info'),...bad.slice(0,10).map((x)=>note(x,'bad')),...hid.slice(0,10).map((x)=>note(x,'info')),...(held?[stoppedLink()]:[]));
    }catch(e){if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))}
    finally{busy(false)}
  }
  up.onclick=()=>{if(!up.disabled)file.click()};
  file.onchange=()=>{const fs=[...(file.files||[])];file.value='';send(fs)};
  drop.ondragover=(e)=>{e.preventDefault();if(!up.disabled)drop.classList.add('over')};
  drop.ondragleave=()=>drop.classList.remove('over');
  drop.ondrop=(e)=>{e.preventDefault();drop.classList.remove('over');send([...((e.dataTransfer&&e.dataTransfer.files)||[])])};
  return el('div','',[drop,said])}

${/* --- Invoices ------------------------------------------------------------------------------------------------------
   Why, in two or three words with an icon; the whole finding stays in the row's title and on the invoice's page. */""}
function rowWhy(i){const fs=i.findings||[];const f=fs.filter(x=>x.level!=='warn')[0]||fs[0];const full=f?cap(finding(f)):'';
  if(i.status==='paid')return ['circle-check',i.paid_at?t('cs.w.paid',{date:day(i.paid_at)}):t('paid'),''];if(i.status==='ready')return ['circle-check',t('cs.w.ready'),t('all_checks_passed')];
  if(i.status==='paid_elsewhere')return ['circle-check',statusWords(i.status,i.status_words),''];if(ownPay(i))return ['circle-check',ouw('n_pay'),oww('pay')];
  if(i.own_bank)return [OB_IC[i.own_bank.state]||'file-text',obState(i.own_bank),obSays(i.own_bank)[0][0]];
  if(i.status==='waiting_cfo')return ['scan-face',t('cs.w.phone'),t('cs.why_on_phone')];if(i.status==='rejected')return ['circle-minus',t('cs.w.rejected'),full];
  if(i.status==='needs_vendor')return ['clock',t('cs.w.vendor'),full];if(i.status==='blocked')return ['octagon-x',f?tk('cs.w.f.'+f.code,t('cs.w.blocked')):t('cs.w.blocked'),full];
  return ['triangle-alert',f?tk('cs.w.f.'+f.code,t('cs.w.review')):t('cs.w.review'),full]}
const rowHead=()=>el('div','row th',[el('span','',t('supplier')),el('span','',t('invoice')),el('span','',t('due')),el('span','amt',t('amount')),el('span','',t('status')),el('span','',t('why')),el('span','')]);
${/* Where a payment somebody decided on stands (GET /v1/home stands): the list calls those waiting_cfo too, and a signed one
   does not wait for a signature. Read with the list; an invoice not in it waits, as its status says.
   Not in it, and no terms there that ask for a signature (or an engine that does not answer): nobody here knows. */""}
let HOME_AT={stands:{},terms:{},half:[]};
const readStands=async(items)=>{const h=items.some((i)=>i.status==='waiting_cfo')?await api('/v1/home').catch((e)=>{if(e instanceof Expired)throw e;return null}):null;HOME_AT={stands:h&&h.stands||{},terms:h&&h.terms||{},half:h&&h.half||[]}};
const goesOn=(i)=>(i.unsettled||[]).length>0&&i.unsettled.every((q)=>q.why==='out'&&q.proposal_id===i.proposal_id)&&['signed','alone','running'].includes(HOME_AT.stands[i.id]);
const waitsAt=(i)=>billOpen(i)&&!goesOn(i)?'unknown':HOME_AT.stands[i.id]||(ENG.down||!HOME_AT.terms[i.id]?'unknown':HOME_AT.half.includes(i.id)?'half':'');
const standChip=(s)=>el('span','st',[ic(['blocked','unfinished','refused_there'].includes(s)?'triangle-alert':'clock'),td('ls_'+s)]);
const waitChip=(i)=>{const s=waitsAt(i);return !s?chip(i.status,i.status_words):s==='unknown'||s==='half'?el('span','st',[ic('clock'),thw()[s]]):standChip(s)};
function invoiceRow(i){
  const a=el('a','row s-'+String(i.status||'').replace(/[^a-z_]/g,''));a.href='#/invoices/'+encodeURIComponent(i.id);
  const sup=el('span','sup',[av(i.vendor),el('span','sn',i.vendor||t('unknown_supplier'))]);sup.title=i.vendor||'';
  const no=el('span','no',[i.invoice_no||t('no_number'),el('span','sub',[el('code','idc',i.id)])]);no.title=i.invoice_no||'';
  const late=i.due_date&&i.due_date<today&&!['paid','paid_elsewhere','rejected'].includes(i.status)&&!obDone(i.own_bank);
  ${/* Why it is not paid, and what a person does about it; nothing where nothing is left to do. */""}
  const w=rowWhy(i);const st=i.status,open=!['paid','rejected'].includes(st)&&billOpen(i),[y,nxt]=open?['','']:st==='ready'?[readyWhy(i),td('n_pay')]:st==='waiting_cfo'?['',i.own_bank||!['','half'].includes(waitsAt(i))||!(ME&&ME.scopes||[]).includes('approve')?'':td('n_sign')]:['paid','paid_elsewhere','bank_file'].includes(st)?['','']:ownPay(i)?['',ouw('n_pay')]:newSup(i)?['',td('new_b')]:['needs_review','needs_vendor','blocked'].includes(st)?[heldWhy(i),heldNext(i)]:[w[1],''];const wy=el('span','why',[y?el('span','',y):null,nxt?el('b','',nxt):null]);wy.title=w[2]||w[1];
  if(ownChip(i))a.classList.add('own');a.append(sup,no,el('span','due num'+(late?' late':''),i.due_date?day(i.due_date):'–'),el('span','amt',[isCn(i)&&i.total?'-':null,el('span','c',cur(i.currency)),gap(i.currency)+(amount(i.total)||'–')]),el('span','stc',[open||i.status==='waiting_cfo'&&!i.own_bank?waitChip(i):ownChip(i)||newChip(i)||chip(i.status,i.own_bank?obState(i.own_bank):i.status_words)]),wy);
  const g=ic('chevron-right');g.className='go';a.append(g);return a}
${/* Which invoices the ledger books (GET /v1/books/bookings), for the Booked filter; read with the list. */""}
let BOOKED={};
const FILTERS=[['all',t('filter.all'),()=>true],['open',t('cs.filter.open'),(i)=>!['paid','paid_elsewhere','rejected','blocked'].includes(i.status)||ownPay(i)],['act',t('filter.act'),(i)=>['ready','needs_review','needs_vendor'].includes(i.status)],['waiting_cfo',t('filter.waiting_cfo'),(i)=>i.status==='waiting_cfo'],['held','',(i)=>['needs_review','needs_vendor','blocked'].includes(i.status)&&!ownPay(i)&&!newSup(i)],['own','',(i)=>ownPay(i)],['ready','',(i)=>i.status==='ready'],['bank_file','',(i)=>i.status==='bank_file'],['paid',t('filter.paid'),(i)=>i.status==='paid'],['paid_elsewhere','',(i)=>i.status==='paid_elsewhere'],['booked',t('cs.filter.booked'),(i)=>!!(BOOKED[i.id]&&BOOKED[i.id].length)],['blocked',t('filter.blocked'),(i)=>i.status==='blocked'&&!ownPay(i)],['rejected',t('filter.rejected'),(i)=>i.status==='rejected']];
async function invoicesView(q,embed){
  const live=running();if(!embed)title(t('nav.invoices'));
  ${/* Which invoices the ledger books, for the Booked filter (read with the list since Invoices is its own tab again, 14 Nov). */""}
  try{BOOKED=(await api('/v1/books/bookings')).bookings||{}}catch(e){if(e instanceof Expired)throw e;BOOKED={}}
  ${/* With an engine: the panel "At work" for everyone, the upload for who may upload (an owner, the AP clerk). */""}
  const eng=await engineStatus();const mine=await me();const may=eng?mine.scopes:[],write=may.includes('admin'),files=write||may.includes('ap');if(!live())return;
  ${/* Pay selected (12 Dec 2026): who files payments (an owner) ticks ready invoices, and one batch over them goes to the
     same route as Pay all ready (POST /v1/engine/batch). It bypasses nothing: each invoice is planned as on its own, the
     batch waits for one passkey signature over every line's exact terms (the CFO's), and the panel says what the batch
     did with each invoice it was given. */""}
  const SEL=new Set(),canSel=write,BATCH_MAX=20;const selBar=el('div','selbar');selBar.hidden=true;const selOut=el('div','selout');selOut.setAttribute('role','status');
  const wrap=el('section','section ilist');let all=[];let cursor=null;let filter=q&&FILTERS.some(f=>f[0]===q.get('f'))?q.get('f'):'all';
  ${/* Search, sort and filters (12 Dec 2026; ./invoiceList.ts): over the invoices read so far ("Load more" reads on).
     The status filter is the chips; totals per currency of what is shown, and a converted total only at a rate Purser
     recorded (GET /v1/treasury, the FX advisor's conversions), named with its time; never a rate of its own. */""}
  const Q={text:'',supplier:'',from:'',to:'',sort:'',dir:'desc'};let FXR=null;
  const qText=el('input','field');qText.type='search';qText.placeholder=t('cs.il.search');qText.setAttribute('aria-label',t('cs.il.search'));qText.oninput=()=>{Q.text=qText.value;draw()};
  const qSup=el('select','field');qSup.setAttribute('aria-label',t('supplier'));qSup.onchange=()=>{Q.supplier=qSup.value;draw()};
  const qFrom=el('input','field');qFrom.type='date';qFrom.setAttribute('aria-label',t('cs.il.from'));qFrom.onchange=()=>{Q.from=qFrom.value;draw()};
  const qTo=el('input','field');qTo.type='date';qTo.setAttribute('aria-label',t('cs.il.to'));qTo.onchange=()=>{Q.to=qTo.value;draw()};
  const qSort=el('select','field');qSort.setAttribute('aria-label',t('cs.il.sort'));
  for(const v of ['filed','date_desc','date_asc','amount_desc','amount_asc','due_asc','due_desc']){const o=el('option','',t('cs.il.sort.'+v));o.value=v;qSort.append(o)}
  qSort.onchange=()=>{const v=qSort.value;if(v==='filed'){Q.sort='';Q.dir='desc'}else{const [k,d]=v.split('_');Q.sort=k;Q.dir=d}draw()};
  const qClear=btn(t('cs.il.clear'),'','x');qClear.onclick=()=>{Object.assign(Q,{text:'',supplier:'',from:'',to:'',sort:'',dir:'desc'});qText.value='';qSup.value='';qFrom.value='';qTo.value='';qSort.value='filed';draw()};
  ${/* On a phone the list comes first: the filters stand behind one button, which says how many are on. */""}
  const qMore=btn(t('cs.il.filter'),'il-more','sliders-horizontal');qMore.setAttribute('aria-expanded','false');qMore.onclick=()=>qMore.setAttribute('aria-expanded',String(wrap.classList.toggle('il-open')));
  const filterCount=()=>{const n=[filter!=='all',Q.supplier,Q.from,Q.to,Q.sort].filter(Boolean).length;qClear.hidden=!(Q.text||Q.supplier||Q.from||Q.to||Q.sort);qMore.lastChild.textContent=n?t('cs.il.filter_n',{n}):t('cs.il.filter')};
  const tools=el('div','ilist-tools',[qText,qMore,qSup,el('label','ilist-d',[el('span','sub',t('cs.il.from')),qFrom]),el('label','ilist-d',[el('span','sub',t('cs.il.to')),qTo]),qSort,qClear]);
  const totals=el('div','ilist-tot');totals.setAttribute('aria-live','polite');
  function drawSuppliers(){const want=qSup.value;const names=invoiceSuppliers(all);qSup.replaceChildren(el('option','',t('cs.il.supplier_all')),...names.map((n)=>{const o=el('option','',n);o.value=n;return o}));qSup.firstChild.value='';qSup.value=names.includes(want)?want:'';Q.supplier=qSup.value}
  async function rates(){if(FXR)return FXR;try{const tr=await api('/v1/treasury');FXR=(tr&&tr.treasury&&tr.treasury.fx&&tr.treasury.fx.proposals)||[]}catch(e){if(e instanceof Expired)throw e;FXR=[]}return FXR}
  function drawTotals(shown){const ct=currencyTotals(shown);if(!ct.rows.length){totals.replaceChildren();return}
    const line=el('p','',[el('span','sub',t('cs.il.totals',{n:shown.length})),...ct.rows.map((r)=>el('b','num',mc(r[0],r[1])))]);
    totals.replaceChildren(line,...(ct.copies?[el('p','sub',t(ct.copies===1?'cs.il.copy':'cs.il.copies',{n:ct.copies}))]:[]),...(ct.skipped?[el('p','sub',t('cs.il.skipped',{n:ct.skipped}))]:[]));
    if(ct.rows.length<2)return;
    rates().then((fx)=>{if(!totals.isConnected||totals.firstChild!==line)return;const cv=convertedTotal(ct.rows,fx);if(!cv)return;
      totals.append(cv.ok?el('p','ilist-cv',[el('b','num',mc(cv.target,cv.cents)),' ',t('cs.il.converted',{rates:cv.used.map((u)=>t('cs.il.rate',{from:u.from,per:u.per_unit,to:u.to,at:stamp(u.at),proposal:u.proposal_id})).join('; ')})])
        :el('p','sub',t('cs.il.no_rate',{missing:cv.missing.join(', '),target:cv.target})))},()=>undefined)}
  const list=el('div','card list');const bar=el('div','bar'+(embed?'':' chipsbar'),embed?[el('h2','',t('nav.invoices'))]:[]);const more=btn(t('cs.load_more'));more.hidden=true;
  ${/* Where the money stands (26 Nov, Max: "more colours ... more details"): waiting for Face ID (violet), to act on
     (amber), paid (green), stopped (rose), each its total and count, and one bar of their shares; a cell filters the list.
     Amounts only when every invoice is in one currency; counts otherwise. */""}
  const sum=el('div','isum');
  function drawSum(){const C=(all[0]||{}).currency,same=all.every((i)=>i.currency===C);
    const g=[['waiting_cfo','v'],['act','a'],['paid','p'],['blocked','r']].map(([k,c])=>{const xs=all.filter(k==='blocked'?(i)=>['blocked','rejected'].includes(i.status)&&!ownPay(i):FILTERS.find((f)=>f[0]===k)[2]);return {k,c,n:xs.length,v:xs.reduce((n,i)=>n+inC(i),0)}}).filter((x)=>x.c!=='r'||x.n);
    const tot=same?g.reduce((n,x)=>n+Math.max(0,x.v),0):0,sb=el('div','isb');sb.setAttribute('aria-hidden','true');
    for(const x of g)if(x.v>0&&tot){const s=el('span',x.c);s.style.width=(x.v/tot*100).toFixed(2)+'%';sb.append(s)}
    sum.replaceChildren(...g.map((x)=>{const b=el('button','isc '+x.c,[el('span','isl',[el('i',''),x.c==='r'?t('cs.dash.inv_stopped'):FILTERS.find((f)=>f[0]===x.k)[1],el('span','isn',String(x.n))]),el('b','num',same?mc(C,x.v):String(x.n))]);b.type='button';
      b.setAttribute('aria-pressed',String(filter===x.k));b.onclick=()=>{filter=x.c==='r'&&!all.some((i)=>i.status==='blocked')?'rejected':x.k;draw()};return b}),sb)}
  function draw(){
    bar.querySelectorAll('.chip').forEach(c=>c.remove());
    for(const [k,label,fn] of FILTERS){const n=all.filter(fn).length;// To sign, held, ready, paid and rejected add up to all; the older groups open where a link names them.
      if(k!=='all'&&!n||['act','blocked','open'].includes(k)&&filter!==k)continue;const b=el('button','chip',[label||(k==='own'||k==='paid_elsewhere'?ouw('f_'+k):td('f_'+k)),' ',el('b','',String(n))]);b.type='button';b.setAttribute('aria-pressed',String(filter===k));b.onclick=()=>{filter=k;draw()};bar.append(b)}
    list.replaceChildren();
    if(!all.length){sum.replaceChildren();list.append(stateBox('none','inbox',t('no_invoices_yet'),agClosed(mine)&&!(files&&agTick(mine))?agw('g_after'):files?t('cs.eng.empty_sub'):t('cs.invoices_empty_sub')));return}
    if(!embed)drawSum();
    const byStatus=all.filter(FILTERS.find(f=>f[0]===filter)[2]);
    const shown=invoiceQuery(Q.sort?byStatus:byStatus.slice().reverse(),Q);
    ${/* A tick on an invoice the search or a filter now hides is taken off: Pay selected pays only what is in view. */""}
    if(SEL.size){const seen=new Set(shown.map((i)=>i.id));for(const id of [...SEL])if(!seen.has(id))SEL.delete(id)}
    drawTotals(shown);filterCount();
    list.classList.toggle('selectable',canSel);
    list.append(canSel?selHead(shown):rowHead());if(!shown.length)list.append(stateBox('none','inbox',t('nothing_here'),t('no_invoice_in_state')));
    longRows(list,shown,canSel?selRow:invoiceRow);
    drawSel();
  }
  ${/* A ready invoice's tick box beside its row (the row stays the link to the invoice); other rows keep the space. */""}
  function selRow(i){const box=el('span','selcb');
    if(i.status==='ready'){const cb=el('input','');cb.type='checkbox';cb.checked=SEL.has(i.id);cb.setAttribute('aria-label',t('cs.sel.select',{id:i.invoice_no||i.id}));
      cb.onchange=()=>{if(cb.checked){if(SEL.size>=BATCH_MAX){cb.checked=false;selOut.replaceChildren(note(t('cs.sel.max',{n:BATCH_MAX}),'warn'));return}SEL.add(i.id)}else SEL.delete(i.id);drawSel()};box.append(cb)}
    return el('div','selrow',[box,invoiceRow(i)])}
  function selHead(shown){const ready=shown.filter((i)=>i.status==='ready').slice(0,BATCH_MAX);const box=el('span','selcb');
    if(ready.length){const cb=el('input','');cb.type='checkbox';cb.checked=ready.every((i)=>SEL.has(i.id));cb.setAttribute('aria-label',t('cs.sel.all'));
      cb.onchange=()=>{SEL.clear();if(cb.checked)for(const i of ready)SEL.add(i.id);draw()};box.append(cb)}
    return el('div','selrow th',[box,rowHead()])}
  function drawSel(){if(!canSel)return;const n=SEL.size;selBar.hidden=!n;if(!n){selBar.replaceChildren();return}
    const pay=btn(t('cs.sel.pay',{n}),'primary','wallet');pay.onclick=()=>paySelected(pay);const clr=btn(t('cs.sel.clear'),'','x');clr.onclick=()=>{SEL.clear();draw()};
    const sum={};for(const i of all)if(SEL.has(i.id))sum[i.currency]=(sum[i.currency]||0)+toCents(i.total);
    selBar.replaceChildren(el('b','num',Object.keys(sum).map((c)=>mc(c,sum[c])).join(' + ')),el('span','sub',t('cs.sel.count',{n,max:BATCH_MAX})),pay,clr)}
  ${/* What the batch did with each invoice it was given: in it (its line's proposal, then its status once signed), or
     not, with the engine's reason.
     Who is paid and how much: from the batch's signed lines; the list's own figures only for an invoice that is not in it. */""}
  function batchTable(ids,r,st){const by=new Map(all.map((i)=>[i.id,i])),cd=r.proposal&&factsIn(r.proposal).batch_card,line=new Map(((cd&&cd.lines)||[]).map((l)=>[l.id,l])),plan=new Map((r.planned||[]).map((x)=>[x.id,x])),why=new Map((r.not_planned||[]).map((x)=>[x.id,x.reason]));
    const tb=el('tbody','');
    for(const id of ids){const i=by.get(id)||{},x=plan.get(id),l=x&&line.get(x.proposal_id);
      tb.append(el('tr','',[el('td','',[el('b','',l?l.payee:i.vendor||id),el('span','sub',' '+((l&&l.invoice_no)||i.invoice_no||id))]),el('td','num',l?l.amount:!x&&i.total?maI(i):'–'),
        el('td','',x?[el('span','pill',t('cs.sel.in_batch')),' ',el('code','idc',x.proposal_id)]:[el('span','pill warn',t('cs.sel.not_in'))]),
        el('td','',x?(st?st[id]?tk('cs.sel.st.'+st[id],st[id]):'–':t('cs.sel.waits_short')):(why.get(id)||''))]))}
    return el('div','scroll',[el('table','table seltbl',[el('thead','',[el('tr','',[el('th','',t('supplier')),el('th','',t('amount')),el('th','',t('cs.sel.batch')),el('th','',t('status'))])]),tb])])}
  async function paySelected(b){const ids=[...SEL];b.disabled=true;selOut.replaceChildren();let r;
    try{r=await engineCall('/v1/engine/batch',{method:'POST',body:{invoice_ids:ids}})}
    catch(e){if(e instanceof Expired)return;b.disabled=false;selOut.replaceChildren(el('div','card panel selpanel',[el('h2','',t('cs.sel.result')),note(e.message,'bad'),batchTable(ids,{planned:[],not_planned:(e.body&&e.body.not_planned)||[]},null)]));return}
    SEL.clear();draw();reload().catch(()=>{});
    ${/* Only who approves signs (the CFO, or an owner of a company with no CFO), with their own approval key. */""}
    const signer=((await me()).scopes||[]).includes('approve');
    const panel=el('div','card panel selpanel'),said=el('div',''),out=ids.filter((x)=>!(r.planned||[]).some((y)=>y.id===x));said.setAttribute('role','status');
    const show=(kids,st)=>panel.replaceChildren(el('h2','',t('cs.sel.result')),el('p','sub',t('cs.sel.lede')),...kids,...(st?[batchTable(ids,r,st)]:[]),said);
    ${/* The card, with the next button for this person; a press goes on from what the engine answers (./batchStep.ts). */""}
    const card=(p,more,mine,words)=>{const sign=more?batchBtn(p,mine,t('cs.sel.sign')):null;said.replaceChildren(...words);
      if(sign)sign.onclick=()=>batchPress(p,sign,{draw:card,say:(n)=>said.replaceChildren(n),signed:(kids)=>{said.replaceChildren();show([dl([[t('cs.eng.terms_hash'),p.terms_sha256,'mono']]),...kids])},more:(n)=>panel.append(n),done:(a)=>done(p,a)});
      show(batchAbove(p,{sign,over:()=>{selOut.replaceChildren();return reload()},ids:mine,wait:signer?null:el('div','',[note(t('cs.sel.waits'),'info'),el('div','acts',[batchLink(p.id)])]),more:out.length?[batchTable(out,r,null)]:[]}))};
    const done=async(p,a)=>{const st={};
      for(const x of r.planned||[]){try{st[x.id]=(await engineCall('/v1/engine/proposals/'+encodeURIComponent(x.proposal_id))).proposal.status}catch(e){if(e instanceof Expired)return}}
      try{const held=await decidedBox(p.id,reload);said.replaceChildren();show([dl([[t('cs.eng.terms_hash'),p.terms_sha256,'mono']]),...(held?[]:[note(a.message,'ok')])],st);if(held)panel.append(held)}finally{await reload()}};
    card(r.proposal,signer,signer?myKeyIds(await engineStatus()):[],[]);selOut.replaceChildren(panel)}
  let gen=0;
  async function page(){const g=gen;const p=await api('/v1/invoices?limit=200'+(cursor?'&cursor='+encodeURIComponent(cursor):''));if(g!==gen)return;await readStands(all.concat(p.items));if(g!==gen)return;all=all.concat(p.items);cursor=p.next_cursor;more.hidden=!cursor;drawSuppliers();draw()}
  more.onclick=()=>page();
  ${/* The first page again, drawn once it has come (no empty list in between); one reload at a time, and one more if asked meanwhile. */""}
  let reloading=null,again=false;
  function reload(){if(reloading){again=true;return reloading}
    reloading=(async()=>{try{do{again=false;gen++;const p=await api('/v1/invoices?limit=200');await readStands(p.items);all=p.items;cursor=p.next_cursor;more.hidden=!cursor;drawSuppliers();draw()}while(again)}
      catch(e){if(!(e instanceof Expired))list.before(note(e.message,'bad'))}finally{reloading=null}})();
    return reloading}
  ${/* The call-backs of new or changed supplier accounts (X-PLAN-062): one link away, for who works them. */""}
  const cbLink=eng&&!(ME&&ME.demo)&&((ME&&ME.scopes)||[]).some((s)=>CB_WORK.includes(s))?(()=>{const a=el('a','btn',[ic('shield-check'),t('cs.cb.open_link')]);a.href='#/callbacks';return a})():null;
  wrap.append(tools,bar,sum,totals,selBar,selOut,list,more);
  ${/* The mails that brought no invoice (./consoleMailLeft.ts), above the list: they are not in it. */""}
  const mails=files&&mlMay(mine)?mailCard(mine,{filed:reload}):null;
  const nodes=[embed?null:head(t('nav.invoices'),files?agClosed(mine)?t('cs.eng.invoices_lede0'):t('cs.eng.invoices_lede'):ME&&ME.demo?t('cs.demo.invoices_lede'):t('cs.invoices_lede'),cbLink?[cbLink]:null),agClosed(mine)?note(agGate(mine,'g_page'),agTick(mine)?'info':'warn'):null,files&&agClosed(mine)&&agTick(mine)?agHand():null,files&&!agClosed(mine)?uploadRow({filed:reload}):null,mails?mails.el:null,files&&eng&&!embed?stoppedLine():null,wrap,
    ${/* The company's test bank and what the engine is doing, after the invoices: the list is what someone opens this page for. */""}
    write?awxBar({reload}):null,eng?workPanel():null].filter(Boolean);
  if(embed)embed.replaceChildren(...nodes);else view().replaceChildren(...nodes);
  if(mails)mails.draw().then(()=>{if(live()&&q&&q.get('at')==='mail'&&!mails.el.hidden)mails.el.scrollIntoView({block:'start'})});
  ${/* An invoice that arrived, was paid or was filed in the archive: the list is read again. */""}
  if(eng)WORK.onEvents=(evs)=>{if(evs.some((e)=>e.event==='ap.received'||e.event==='vault.filed'||(e.event==='ap.status'&&e.fields&&e.fields.status==='paid')))reload()};
  await page();
  ${/* A request nobody signed in its time frees its invoices again (./everyone.ts ranOut): asked for by whoever may. */""}
  if(eng&&mayFree()&&all.some((i)=>i.status==='waiting_cfo'))api('/v1/engine/invoices',{bg:true}).then((r)=>ranOut((r.items||[]).filter((i)=>i.status==='waiting_cfo').map((i)=>i.proposal),live,reload)).catch(()=>{});
}
const RES={block:['octagon-x',t('res.block')],review:['triangle-alert',t('res.review')],wait:['clock',t('res.wait')],warn:['triangle-alert',t('res.warn')]};
${/* --- The proof on a paid invoice (engine only): paid, booked, archived, each from what the read model and the archive say --
   Every page of a list route (limit 200, its cursor), so nothing is missed on a busy company. */""}
async function everyPage(path){let out=[],cursor=null;for(let n=0;n<50;n++){const r=await api(path+(path.includes('?')?'&':'?')+'limit=200'+(cursor?'&cursor='+encodeURIComponent(cursor):''));out=out.concat(r.items||[]);cursor=r.next_cursor;if(!cursor)break}return out}
${/* A path segment as the archive names it (src/vault/layout.ts safeSegment), to find this invoice's receipt by its name. */""}
const seg=(s)=>{let v=String(s||'').normalize('NFC').replace(/\p{Cf}/gu,'').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g,' ').replace(/\.{2,}/g,' ').replace(/\s+/g,' ').trim().replace(/^[.\s]+|[.\s]+$/g,'');if(v.length>120)v=v.slice(0,120).replace(/[.\s]+$/g,'');return v||'_'};
const fileName=(p)=>String(p).slice(String(p).lastIndexOf('/')+1);
${/* A file's folder as a person reads it: below the company's own root folder, the steps spaced so it wraps between them. */""}
const folderWords=(p)=>String(p).split('/').slice(1,-1).join(' / ');
const kb=(n)=>t('cs.eng.kb',{n:(Math.max(0,Number(n)||0)/1024).toFixed(1)});
${/* This invoice's files: the original by its own hash (the invoice's doc_sha256), the receipt by the name the archive gives it
   (Betalingen/ or, for an English company, Payments/<date> <supplier> <invoice no>.pdf, or that name with a correction or id beside it).
   The archive cleans the receipt's whole name as one piece (src/vault/layout.ts paymentPath and safeSegment), so it is
   cleaned here the same way, from the file's own date; a correction or an id stands in brackets before .pdf. */""}
function filesOf(i,files){
  const ours=files.filter((f)=>{if(f.kind==='invoice')return !!i.doc_sha256&&f.sha256===i.doc_sha256;if(f.kind!=='receipt')return false;
    const n=fileName(f.path),d=n.slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(d))return false;
    const want=seg(d+' '+i.vendor+' '+i.invoice_no+'.pdf');return n===want||n.replace(/ \([^()]*\)(\.pdf)$/i,'$1')===want});
  return ours.sort((a,b)=>(a.kind===b.kind?a.path.localeCompare(b.path):a.kind==='invoice'?-1:1))}
${/* A file's name to open it in the viewer, its folder small beneath. */""}
function fileItem(f,open){const b=el('button','linkish',fileName(f.path));b.type='button';b.setAttribute('aria-pressed','false');b.onclick=()=>open(f,b);
  return el('li','',[b,el('span','fd',folderWords(f.path))])}
${/* One file of the archive in the sandboxed frame; the button that opened it is marked. */""}
function vaultOpener(box,list){return (f,b)=>{for(const x of list.querySelectorAll('button[aria-pressed]'))x.setAttribute('aria-pressed','false');b.setAttribute('aria-pressed','true');
  box.replaceChildren(el('p','wait',t('drawing_document')));drawPdf('/v1/engine/vault/file?path='+encodeURIComponent(f.path),box,fileName(f.path))}}
function proofCard(i0){
  const box=el('section','card panel proof');box.id='proof';
  box.append(el('h2','',t('cs.eng.proof_h')),el('p','lede',t('loading')));
  const block=(name,icon,head,line,kids)=>el('div','pb '+name,[el('p','pr',[ic(icon),el('b','',head),line?el('span','',line):null]),...kids.filter(Boolean)]);
  const waiting=(name,head,words)=>{const b=block(name+' wait','clock',head,'',[el('p','wt',words)]);return b};
  const failed=(e)=>e&&e.message?note(e.message,'bad'):null;
  ${/* Each source on its own: one that fails leaves the others standing. */""}
  const get=(p)=>p.then((v)=>({v}),(e)=>{if(e instanceof Expired)throw e;return {e}});
  ${/* This invoice's payment. The read model links a payment to its invoice by "<invoice no> · <supplier>" (src/cloudsync/client.ts
     batchesFor), which two invoices can share; the transactions register names the invoice's own id (invoice.ap_id), so that
     decides first. Without it only a single PAID payment of this invoice's amount counts; anything less certain waits. */""}
  function paymentOf(i,ps,txs){
    const same=(ps.v||[]).filter((x)=>x.invoice_no===i.invoice_no+' · '+i.vendor);
    const tx=(x)=>txs.v?txs.v.find((y)=>y.id==='transfer:'+x.id):null;
    const byId=same.filter((x)=>{const y=tx(x);return y&&y.invoice&&y.invoice.ap_id===i.id}).sort((a,b)=>String(a.updated_at).localeCompare(String(b.updated_at)));
    if(byId.length)return byId.pop();
    const sure=same.filter((x)=>x.status==='PAID'&&x.currency===i.currency&&toCents(x.amount)===toCents(i.total));
    return sure.length===1?sure[0]:null}
  function paid(i,ps,txs,bank){
    if(ps.e)return block('paid wait','clock',t('cs.eng.paid_h'),'',[failed(ps.e)]);
    const p=paymentOf(i,ps,txs);
    if(!p)return waiting('paid',t('cs.eng.paid_h'),t('cs.eng.paid_wait'));
    const tx=txs.v?txs.v.find((x)=>x.id==='transfer:'+p.id):null;
    const fm=/^([A-Z]{3,4}) (\d+\.\d{2})$/.exec(String(p.fee_actual||''));const fee=fm?ma(fm[1],fm[2]):tx&&tx.fee?ma(tx.fee.currency,tx.fee.amount):'';
    ${/* "Paid" is said once; another answer from the bank is said in its own words. */""}
    const b=block('paid','circle-check',t('cs.eng.paid_h'),pmw('pf_paid',{money:ma(p.currency,p.amount),date:day(p.updated_at),where:pmw(bank==='airwallex'?'pf_awx':bank==='simulated'?'pf_bank':'pf_test')})+(p.status&&p.status!=='PAID'?' '+pmw('pf_state',{status:p.status}):''),[]);
    b.append(el('details','',[el('summary','',t('cs.eng.paid_fold')),dl([[t('status'),String(p.status||'')],[t('amount'),ma(p.currency,p.amount)],[bank==='simulated'?t('cs.eng.fee_sim'):t('cs.eng.fee'),fee],[t('cs.eng.method'),p.method],
      [t('cs.eng.transfer_ref'),p.transfer_id||(tx&&tx.proof)||'','mono'],[t('cs.eng.payment_id'),p.id,'mono']])]));
    if(txs.e)b.append(failed(txs.e));
    return b}
  function booked(i,ps,txs,es){
    if(es.e)return block('booked wait','clock',t('cs.eng.booked_h'),'',[failed(es.e)]);
    const p=ps.v?paymentOf(i,ps,txs):null;
    const tx=p&&txs.v?txs.v.find((x)=>x.id==='transfer:'+p.id):null;
    ${/* This invoice's entries: its accrual on receipt (source ap-accrual|<id>, any version), the payment's entries as the
       transactions register books them, and any entry that reverses one of these. */""}
    const ids=new Set(tx&&tx.booking?tx.booking.entry_ids:[]);
    const mine=es.v.filter((e)=>String(e.source_key||'').split('@')[0]==='ap-accrual|'+i.id||ids.has(e.entry_id));
    const have=new Set(mine.map((e)=>e.entry_id));
    for(const e of es.v)if(e.reverses!==null&&e.reverses!==undefined&&have.has(e.reverses)&&!have.has(e.entry_id)){mine.push(e);have.add(e.entry_id)}
    mine.sort((a,b)=>a.entry_id-b.entry_id);
    if(!mine.length)return waiting('booked',t('cs.eng.booked_h'),t('cs.eng.booked_wait'));
    const dr={},cr={};for(const e of mine)for(const l of e.lines||[]){dr[l.currency]=(dr[l.currency]||0)+(Number(l.debit_cents)||0);cr[l.currency]=(cr[l.currency]||0)+(Number(l.credit_cents)||0)}
    const even=Object.keys({...dr,...cr}).every((c)=>(dr[c]||0)===(cr[c]||0));
    const tb=el('tbody','');
    for(const e of mine){const h=el('td','','#'+e.entry_id+' · '+day(e.posting_date)+' · '+data('journal',e.description||''));h.colSpan=3;tb.append(el('tr','en',[h]));
      for(const l of e.lines||[])tb.append(el('tr','ln',[el('td','',l.account+(ACCT[l.account]?' '+ACCT[l.account]:'')+(l.vat_code?' · '+vatWord(l.vat_code):'')),el('td','r',l.debit_cents?mc(l.currency,l.debit_cents):''),el('td','r',l.credit_cents?mc(l.currency,l.credit_cents):'')]))}
    const tbl=el('table','table',[el('thead','',[el('tr','',[el('th','',t('cs.eng.account')),el('th','r',t('cs.debit')),el('th','r',t('cs.credit'))])]),tb]);
    ${/* The head of the ledger chain: the newest entry's own hash, as the read model holds it (a session may not ask /v1/sync/state). */""}
    const head=es.v[es.v.length-1];
    return block('booked',even?'circle-check':'triangle-alert',t('cs.eng.booked_h'),even?t('cs.eng.booked_line',{n:mine.length}):t('cs.eng.booked_uneven',{n:mine.length}),
      [el('details','',[el('summary','',t('cs.eng.booked_fold')),el('div','scroll',tbl),head?dl([[t('cs.eng.chain_head',{n:head.entry_id}),head.entry_hash,'mono']]):null])])}
  function archived(i,vs){
    if(vs.e)return block('archived wait','clock',t('cs.eng.archived_h'),'',[failed(vs.e)]);
    const fs=filesOf(i,vs.v.files||[]);
    const arch=el('a','arch',t('cs.eng.open_archive'));arch.href='#/archive';
    if(!fs.length)return block('archived wait','clock',t('cs.eng.archived_h'),'',[el('p','wt',t('cs.eng.archived_wait')),arch]);
    const list=el('ul','files');const viewer=el('div','pages');const open=vaultOpener(viewer,list);
    for(const f of fs)list.append(fileItem(f,open));
    const b=block('archived','circle-check',t('cs.eng.archived_h'),t('cs.eng.archived_line',{n:fs.length}),
      [list,viewer,el('details','',[el('summary','',t('cs.eng.archived_fold')),dl(fs.map((f)=>[fileName(f.path),f.sha256,'mono']))])]);
    b.firstChild.append(arch);return b}
  ${/* One read at a time; one more if asked meanwhile. */""}
  let busy=null,more=false,inv=i0,seen='';
  async function load(){
    const [bank,ps,txs,es,vs]=await Promise.all([awxView(true).then((v)=>bankOf(v,inv.id)),get(everyPage('/v1/payments')),get(everyPage('/v1/transactions?rail=airwallex_transfer')),get(everyPage('/v1/ledger/entries')),get(api('/v1/engine/vault'))]);
    if(seen&&!box.isConnected)return;
    ${/* Drawn again only when an answer changed, so an open fold or file stays open while the engine carries on. */""}
    const sig=JSON.stringify([inv.status,inv.invoice_no,inv.vendor,inv.doc_sha256,bank,ps,txs,es,vs]);if(sig===seen)return;seen=sig;
    box.replaceChildren(el('h2','',t('cs.eng.proof_h')),paid(inv,ps,txs,bank),booked(inv,ps,txs,es),archived(inv,vs))}
  box.refresh=(j)=>{if(j)inv=j;if(busy){more=true;return busy}
    busy=(async()=>{try{do{more=false;await load()}while(more)}catch(e){if(!(e instanceof Expired))box.append(note(e.message,'bad'))}finally{busy=null}})();return busy};
  box.refresh();
  return box}

${/* --- The payment card (engine only): pay, set up the approval passkey on this device, approve the exact terms ------------
   What a passkey made or signed, as @simplewebauthn/server reads it (src/approve/client.ts serializeRegistration and
   serializeAssertion, in this page's form).
   The PRF output (hybrid post-quantum approval, ./pqHybridUi.ts) never leaves the page: noPrfResults keeps only prf.enabled. */""}
const credOf=(c,response)=>({id:c.id,rawId:b64u(c.rawId),type:c.type,response,clientExtensionResults:noPrfResults(c.getClientExtensionResults()),...(c.authenticatorAttachment?{authenticatorAttachment:c.authenticatorAttachment}:{})});
const registrationOf=(c)=>{const r=c.response;return credOf(c,{clientDataJSON:b64u(r.clientDataJSON),attestationObject:b64u(r.attestationObject),transports:typeof r.getTransports==='function'?r.getTransports():[]})};
const signedOf=(c)=>{const r=c.response;return credOf(c,{clientDataJSON:b64u(r.clientDataJSON),authenticatorData:b64u(r.authenticatorData),signature:b64u(r.signature),...(r.userHandle?{userHandle:b64u(r.userHandle)}:{})})};
${/* A passkey over the challenge the server made for one act (a call-back said, a bill's call recorded), with the keys it allows. */""}
const passkeyFor=(st)=>navigator.credentials.get({publicKey:{challenge:fromB64u(st.challenge),rpId:CFG.rpId,allowCredentials:(st.allow||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),userVerification:'required',timeout:120000}});
${/* The approval passkey of the signed-in person, made on this device for the engine's enrolment window; the engine checks it.
   While another approval key is active (review finding 2), the new one counts only when an active approval key signs
   for it (the engine names the challenge), or else when a second owner confirms it with their own passkey; it then waits
   its cooling-off before it approves. Answers the engine's { how, cooling_until }.
   The algorithms in order of preference: ML-DSA-87, -65, -44 (post-quantum, RFC 9964; the highest level first) first, then ES256 and RS256; a
   device skips any it does not support, so today's pick ES256 (src/passkey/mlDsa.ts PASSKEY_ALGORITHMS). */""}
async function approvalPasskey(add){
  const s=await engineCall('/v1/engine/passkey/start',add?{method:'POST',body:{add:true}}:{method:'POST'});
  ${/* SPC (cloud/src/consoleSpc.ts): where the browser can confirm payments itself, a passkey it can use for that; with the
     PRF extension (./pqHybridUi.ts), so the key can hold its post-quantum leg. */""}
  const made=await spcCreate({rp:{id:s.rp.id,name:s.rp.name},user:{id:new TextEncoder().encode(s.user.id),name:s.user.name,displayName:s.user.displayName},challenge:fromB64u(s.challenge),
    pubKeyCredParams:[{type:'public-key',alg:-50},{type:'public-key',alg:-49},{type:'public-key',alg:-48},{type:'public-key',alg:-7},{type:'public-key',alg:-257}],excludeCredentials:(s.exclude||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),
    authenticatorSelection:{userVerification:'required',residentKey:'discouraged'},attestation:'none',timeout:120000,extensions:pqExt()})
    .catch((e)=>{throw e&&e.name==='InvalidStateError'?new Error(t('cs.eng.key_here')):e});
  const body={code:s.code,credential:registrationOf(made)};
  let r;
  try{r=await engineCall('/v1/engine/passkey/finish',{method:'POST',body})}
  catch(e){
    if(!e||e.code!=='endorsement_required'||!e.body||!e.body.endorse)throw e;
    const en=e.body.endorse;
    ${/* While a CFO's key approves, only a CFO's own key confirms this one (./keyVouch.ts): no owner is asked then. */""}
    const cfoKey=en.needs==='cfo_key';
    ${/* No key to sign with: the CFO's new key itself still waits. An empty list would let the browser offer any passkey. */""}
    if(cfoKey&&!(en.keys||[]).length)throw new Error(t('cs.eng.cfo_key_waits'));
    ${/* First an active approval key (this person's old one, or another approver's, on this or a nearby device). */""}
    let c=null;
    if(confirm(cfoKey?t('cs.eng.cfo_key_q'):t('cs.eng.endorse_q'))){try{c=await navigator.credentials.get({publicKey:{challenge:fromB64u(en.challenge),rpId:CFG.rpId,allowCredentials:(en.keys||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),userVerification:'required',timeout:120000}})}catch(x){c=null}}
    ${/* A key that may not vouch (a synced one, where device-bound keys are required): why, and the second owner, in this step. */""}
    let why='';
    if(c)try{r=await engineCall('/v1/engine/passkey/finish',{method:'POST',body:Object.assign({},body,{endorsement:signedOf(c)})})}
    catch(x){if(!x||x.code!=='endorsement_refused')throw x;why=x.message+'\n\n'}
    if(!r&&cfoKey)throw new Error(why+t('cs.eng.cfo_key_needed'));
    if(!r){
      ${/* Else a second owner signs in-place with their own Purser passkey. */""}
      if(!confirm(why+t('cs.eng.cosign_q')))throw new Error(t('cs.eng.endorse_needed'));
      const o=await navigator.credentials.get({publicKey:{challenge:fromB64u(en.challenge),rpId:CFG.rpId,userVerification:'required',timeout:120000}});
      r=await engineCall('/v1/engine/passkey/finish',{method:'POST',body:Object.assign({},body,{cosign:{credential_id:b64u(o.rawId),assertion:assertionOf(o)}})})
        .catch((x)=>{throw x&&(x.code==='endorsement_refused'||x.status===403)?new Error(t('cs.eng.endorse_needed')):x});
    }
  }
  engineStale();
  ${/* Hybrid by default (./pqHybridUi.ts): a key whose passkey reports a PRF gets its ML-DSA-87 key now (one more Face ID);
     one without stays classical (no post-quantum leg), labelled, and is offered the upgrade when its PRF next shows. */""}
  const pq=r&&r.credential_id?await pqAfterCreate(r.credential_id,made):{kind:'classical'};
  return Object.assign({},r||{},{pq})}
// What the person is told once their new approval key is in: at once, or after its cooling-off (a /try test company: none, labelled).
const keyNote=(r)=>el('div','',[r&&r.cooling_until?note(t('cs.eng.cooling',{when:stamp(r.cooling_until)}),'warn'):r&&r.cooling_note?note(r.cooling_note,'warn'):note(t('cs.eng.set_up'),'ok'),
  ${/* A key without the second signature is said under "About this signature" (./consoleSignCard.ts). */""}
  r&&r.pq&&r.pq.kind==='hybrid'?note(t('cs.pq.made_hybrid'),'ok'):null,pqOffer()].filter(Boolean));
${/* The engine's own view of the invoice (o.inv, from GET /v1/engine/invoices) decides what the card offers; o.write: an owner;
   o.moved(): the read model is read again. Nothing shows as done before its answer is in: the one button is off and says
   it is working while a request or a passkey prompt is open; a cancelled prompt leaves the card as it was. */""}
function payCard(o){
  const i=o.inv;let eng=o.eng,made=false;// made: the passkey was made on this card, so signing is step 2
  ${/* The approver's own key (GET /v1/engine my_passkey), not whoever set one up first: each approver signs with their own. */""}
  const myKey=()=>eng&&(eng.my_passkey||null);
  ${/* A paid or rejected invoice has nothing to act on here. */""}
  if(['paid','paid_elsewhere','rejected'].includes(i.status)||ownSays(i))return null;
  const box=el('section','card panel pay');box.id='pay';
  const said=el('div','');said.setAttribute('role','status');
  ${/* The payment's seal (cloud/src/consolePayment.ts), driven by where the signature stands; null when there is nothing to sign. */""}
  let seal=null;const sealOf=(p)=>{if(!seal||seal.dataset.sha!==p.terms_sha256){seal=paySeal(p.terms_sha256,o.approve&&p.status==='PENDING_APPROVAL'?payKeys(eng,p.pq_large,p.practice_now):null);seal.dataset.sha=p.terms_sha256;seal.to(sealStateOf(p,myIds()))}
    const by=p.cosigned_by||[];seal.so(by.length>0,by.some((k)=>myIds().includes(k)));return seal};
  const myIds=()=>((eng&&eng.my_passkeys)||[]).map((k)=>k.credential_id);
  ${/* A payment on the bank's statement that may be this bill (./consoleOwnBank.ts): before any button. While it waits for a signature the terms say it. */""}
  o.strays=obStrays().fill(i.unmatched_lines);
  let head=t('cs.eng.pay_h'),supplies=false;const draw=(kids,tools)=>box.replaceChildren(tools?el('div','ev-head',[el('h2','',head),tools]):el('h2','',head),o.strays,...kids.filter(Boolean));
  ${/* A payment from the company's own bank (./consoleOwnBank.ts): the same card and signature; its bank is a file, and what became of it stands first. */""}
  const own=(p)=>p.kind===OB_KIND,bankLine=(p)=>own(p)?obHow():awxBankNote(i.id),fileOf=(p)=>own(p)&&p.status==='EXECUTED'?obFile(o,p):null;
  ${/* The Face ID window was closed: that nothing was paid, in one line; what may help is one tap away. In view, wherever the page stood. */""}
  const notSigned=()=>{const k=myKey(),n=el('div','',[note(t('cs.eng.not_signed'),'bad'),el('details','',[el('summary','',t('cs.eng.help_q')),el('p','',t('cs.eng.help')+(k?' '+t('cs.eng.other_device',{name:k.label}):''))])]);setTimeout(()=>n.scrollIntoView({block:'center'}),0);return n};
  const act=(b,run)=>{const kids=[...b.childNodes];b.onclick=async()=>{if(b.disabled)return;b.disabled=true;b.textContent=t('cs.eng.working');said.replaceChildren();
    try{await run()}catch(e){if(!(e instanceof Expired))said.replaceChildren(e&&(e.name==='NotAllowedError'||e.name==='AbortError')?notSigned():answerLost(e)?note(t('cs.eng.no_answer'),'warn'):note(e.message,'bad'))}
    finally{if(b.isConnected){b.disabled=false;b.replaceChildren(...kids)}}}};
  ${/* The terms as the engine gives them (the phone page's facts): the first four in view and the rest in a fold, as the
     phone page shows first and details; the stand-in bank beside them; the fingerprint (hash and request id) last. */""}
  const factsDl=(fs)=>{const d=dl(fs);d.classList.add('facts');return d};
  const terms=(p)=>{const f=factsIn(p),fs=f.facts||[];return [p.read_by_ai?aiLine(t('av.ai')):null,p.one_browser?note(pmw('one_browser'),'warn'):null,...warningsOf(p).map((w)=>note(w,'warn')),p.second_key?note(keyWords(p,myIds()),'warn'):null,...(f.batch_card?[batchView(p)]:[factsDl(fs.slice(0,4)),
    fs.length>4?el('details','',[el('summary','',t('cs.eng.more_terms',{n:fs.length-4})),factsDl(fs.slice(4))]):null])]};
  const print=(p)=>el('details','',[el('summary','',t('cs.eng.terms_fold')),dl([[t('cs.eng.terms_hash'),p.terms_sha256,'mono'],[t('cs.eng.proposal_id'),p.id,'mono']])]);
  ${/* Decided already, and not on its way by itself: told, held or stopped (cloud/src/consoleHeld.ts). A line of a signed batch shows its batch. */""}
  const admin=()=>((ME&&ME.scopes)||[]).includes('admin');
  const decided=(q,batch)=>({draw,said,foot:()=>[bankLine(q)],file:fileOf,approve:o.approve,admin:admin(),batch,above:!batch,moved:o.moved});
  const cancelBtn=(p)=>decidedParts(p,decided(p)).cancel();
  const signedBefore=async(p)=>{const q=p.batch?(await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.batch))).proposal:p,ran=q.status!=='APPROVED';
    ${/* A batch that ran and left this line unpaid: the line stands alone, is not run again by itself, and is cancelled here. */""}
    return ran?{q:p,held:decidedCard(p,eng,decided(p))}:{q,held:decidedCard(q,eng,decided(q,!!p.batch))}};
  ${/* The engine says it (src/policy/practiceNow.ts): this one goes out at once, so no word here about a wait it does not have. */""}
  const noChannel=(p)=>p.practice_now?note(t('cs.eng.practice_now'),'info'):WAITS_KINDS.includes(p.kind)&&((eng&&eng.cancel_window)||{}).minutes>0&&eng.alert_channels===0?el('p','note-info',[t('cs.eng.no_channel')+' ',channelLink()]):null;
  ${/* An earlier payment of the same invoice (./billState.ts): out, not known, or ''. From the invoice's own list, and from the engine's routes. */""}
  const earlier=(p)=>{if(p&&MOVES_NOTHING.includes(p.kind))return '';const xs=[earlierIn(o.unsettled&&o.unsettled(),p&&p.id),earlierOn(p)];return xs.includes('out')?'out':xs.find(Boolean)||''};
  function proposal(p){
    o.strays.hidden=['PENDING_APPROVAL','APPROVED'].includes(p.status);
    if(p.status==='APPROVED'&&p.kind!=='policy_change'){draw([...terms(p),said,bankLine(p),print(p)]);
      signedBefore(p).then(({q,held})=>{if(held||!o.approve)return;const w=windowFor(eng,q.id);draw([w?goesNote(eng,w.not_before,goesAt(q,w.not_before)):null,...terms(p),decidedParts(q,decided(q)).cancel(),said,bankLine(p),print(p)])},(e)=>{if(!(e instanceof Expired))said.replaceChildren(note(e.message,'bad'))});return}
    ${/* In a batch that waits: signed or cancelled as that batch, never here on its own (./batchStep.ts). */""}
    if(p.status==='PENDING_APPROVAL'&&p.in_batch){draw([...terms(p),...inBatch(p,{approve:o.approve,act,moved:o.moved}),said,bankLine(p),print(p)]);return}
    ${/* Who approves (docs/security/roles.md): the CFO; an owner only in a company with no CFO, and then the card says so. */""}
    if(!o.approve||p.status!=='PENDING_APPROVAL'){draw([p.status==='PENDING_APPROVAL'?sealOf(p):null,fileOf(p),...terms(p),p.status==='PENDING_APPROVAL'?cfoWait()||note(t('cs.eng.cfo_approves')):null,p.status==='PENDING_APPROVAL'&&o.owner?el('p','fine',[t('cs.eng.cfo_away')+' ',(()=>{const a=el('a','',t('cs.eng.cfo_add'));a.href='#/settings?at=people';return a})()]):null,bankLine(p),print(p)]);return}
    if(!hasPasskeys()){draw([...terms(p),note(t('cs.no_passkeys'),'bad'),bankLine(p),print(p)]);return}
    ${/* What this page cannot show (no amount, no payee, a line of a batch) it does not ask anyone to sign (./batchCard.ts). */""}
    const unseen=noSign(p);if(unseen){draw([...terms(p),note(unseen,'bad'),bankLine(p),print(p)]);return}
    const mine=myKey();
    ${/* A high-risk payment (src/policy/secondKey.ts) whose Face ID is in, and is this person's: their security key is next. */""}
    const keyNext=keyStep(p,myIds())==='mine';
    const b=mine?(keyNext?btn(t('cs.eng.touch_key'),'sign','key-round'):btn(t('cs.eng.approve'),'sign','scan-face')):btn(t('cs.eng.setup'),'sign','key-round');
    if(mine)act(b,async()=>{const z=sealOf(p),was=z.dataset.state;z.to('signing');
      ${/* Only a prompt or a request that failed before anything was stored leaves it signing: then it stands as it stood. */""}
      try{await approve(p,say)}finally{if(z.dataset.state==='signing')z.to(was)}});
    else act(b,async()=>{const r=await approvalPasskey();eng=await engineStatus();made=true;proposal(p);said.replaceChildren(keyNote(r));const n=box.querySelector('.acts .btn');if(n)n.focus()});
    ${/* Whatever a signer should know first stands above the button: what Purser warns about, a key that still cools off, the
       terms and the fold with the rest of them. What only explains is in one fold after it (./consoleSignCard.ts).
       Held as a possible copy (./consoleHolds.ts): the engine takes no signature on it (409 copy_held), so nobody is asked.
       The same for a bill its supplier collects itself (409 supplier_collects), and for an account that is not the one on file now (409 account_differs). */""}
    const twin=!!(p.copy_held||(i.same_invoice&&i.same_invoice.held)),held=twin||!!p.supplier_collects||!!p.account_differs;if(held)b.disabled=true;
    ${/* It takes two people and only one can sign here: said before the signature, with the way to the second one (27 Dec 2026: a pilot signed, and stood still). */""}
    const one=eng&&eng.continuity&&eng.continuity.checks&&eng.continuity.checks.two_approvers===false&&p.needs_two,lone=()=>{if(!one)return null;const a=el('a','btn',[ic('users'),pmw('two_add')]);a.href='#/settings?at=people';a.id='two-add';return el('div','two-lone',[note(pmw('two_lone'),'warn'),el('div','acts',[a])])};
    ${/* This person signed already and a second one signs next (four eyes): nothing more to press here. */""}
    if(sealStateOf(p,myIds())==='cosigned'){draw([sealOf(p),lone(),...terms(p),said,bankLine(p),print(p)]);return}
    ${/* Signing it could pay the invoice twice: nothing to press. */""}
    const was=earlier(p);if(was==='out'){draw([...terms(p),earlierNote(p,was),said,bankLine(p),print(p)]);return}
    ${/* The supplier's account on file beside the payee, each payment of a batch its own; what a voice says of it all is in signSay (./everyone.ts). */""}
    const shown=terms(p),at=shown.filter(Boolean).flatMap((n)=>[...n.querySelectorAll('.bt-line')]),payee=shown.filter((n)=>n&&n.matches('dl.facts')).map((n)=>n.querySelectorAll('dd')[1])[0];
    const say=mine?signSay(signTerms(p),b,{due:i.due_date,again:()=>signTerms(p),frees:mayFree,apart:true,slots:fileSlots(at.length?at:payee&&/\u2026[0-9A-Z]{1,4}/.test(payee.textContent)?[payee]:[])}):null;
    const needs=el('div',''),two=(n)=>el('p','sg-two',[el('b','',t('cs.eng.sign_step',{n})),' '+(n===1?t('cs.eng.step1'):t('cs.eng.step2'))]);
    draw([sealOf(p),lone(),twin?note(pmw('twin_btn'),'warn'):null,p.supplier_collects?note(pmw('debit'),'warn'):null,p.account_differs?note(t('av.account_differs'),'warn'):null,mine&&mine.cooling_until?note(t('cs.eng.cooling',{when:stamp(mine.cooling_until)}),'warn'):null,...shown,noChannel(p),needs,p.spc&&mine&&!keyNext?el('p','sub',t('cs.spc.check')):null,
      say,earlierNote(p,was),mine?made?two(2):null:two(1),el('div','acts',[b]),mine?otherWay():null,said,bankLine(p),signFold({p,key:mine,owner:o.ownerApproves,link:mine&&!held?trustedLink(p):null,spc:mine&&!keyNext?spcLine(p,myAllow(eng,mine),needs):null}),held?null:signBar(p,b,!!mine)],say&&say.tools)}
  ${/* The dedicated approval screen (cloud/src/approveView.ts): the same approval on a page with nothing else on it, which
     hashes the exact terms itself and shows the amount, the payee and every signed field first. */""}
  function trustedLink(p){const a=el('a','btn',[ic('shield-check'),t('cs.eng.trusted_open')]);a.href='/approve/'+encodeURIComponent(p.id);a.id='open-approve-view';return a}
  async function approve(p,say){
    let c;
    ${/* Face ID first; on a high-risk payment whose Face ID is in, the person's security key (USB or NFC) signs the same terms. */""}
    const keyNext=keyStep(p,myIds())==='mine';
    const mine=myKey();
    if(keyNext&&!keyIds(p,eng).length){engineStale();eng=await engineStatus()}
    const allow=keyNext?keyIds(p,eng).map((id)=>({type:'public-key',id:fromB64u(id)})):myAllow(eng,mine);
    if(keyNext&&!allow.length)throw new Error(t('cs.sec.no_key'));
    ${/* Changed or cancelled while this page stood open (./consoleSignCard.ts): the card says how it is now, and only a new press signs. */""}
    ${/* The three reads before Face ID go beside each other (28 Dec 2026), all of them after the press; what they say counts in the same order as before, and no prompt opens until each has answered. */""}
    const seen=say.again(),wraps=pqWraps();for(const x of [seen,wraps])x.catch(()=>{});
    const other=await timingChanged(p,async()=>(await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id))).proposal);
    if(other){engineStale();eng=await engineStatus().catch(()=>eng);proposal(other);if(!said.isConnected)box.append(said);said.replaceChildren(note(changedWords(p,other,eng),'warn'));if(movedOn(p,other))await o.moved();return}
    ${/* The account on file is read again too: what the page showed of it may no longer be so (./everyone.ts signSay). */""}
    const moved=await seen;if(moved){said.replaceChildren(note(moved,'warn'));return}
    ${/* SPC (cloud/src/consoleSpc.ts) and the post-quantum leg (./pqHybridUi.ts) exclude each other: SPC's payment dialog
       returns no PRF output, which the worker leg needs. A key with a worker leg signs through WebAuthn with PRF; SPC
       stays for keys without one; the security key as before. */""}
    await wraps;
    const legged=!keyNext&&allow.some((a)=>!!pqLegOf(b64u(a.id)));
    c=await approvalCredential(p,allow,keyNext||legged,pqExt());
    ${/* A hybrid key's ML-DSA leg, from the same ceremony (./pqHybridUi.ts); a classical key's body is as before. */""}
    const body=await approvalBody(c,p);
    ${/* An answer that did not arrive, or a second tap's "already": the proposal is read again (a few times, bounded) and the
       card says where the payment stands, calmly; never the browser's "Failed to fetch" (cloud/src/approvalAnswer.ts). */""}
    const x=await sendApproval({send:()=>engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)+'/approve',{method:'POST',body}),
      read:async()=>(await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id))).proposal,wait:(ms)=>new Promise((ok)=>setTimeout(ok,ms)),quiet:(e)=>e instanceof Expired,
      checking:(why)=>said.replaceChildren(note(why==='lost'?t('cs.eng.lost_check'):t('cs.eng.already_check'),'info'))});
    const z=sealOf(p),st=sealAfter(x,p,myIds());if(st!=='signed')z.to(st,x.answer&&x.answer.terms_sha256);
    if(!x.answer&&['cosigned','key'].includes(st)){said.replaceChildren();proposal(x.proposal);return}
    if(!x.answer){const w=whereWords(x,t);said.replaceChildren();if(!w.settled){said.replaceChildren(note(w.text,w.tone));return}
      draw([note(w.text,w.tone),['approved','executing','paid','failed'].includes(x.state)?el('details','',[el('summary','',t('cs.eng.approved_terms')),...terms(p),print(p)]):print(p),said]);await o.moved();if(x.state==='paid')scrollTo({top:0});return}
    const r=x.answer;
    ${/* One key of a high-risk payment: the page says why and asks for the other one. */""}
    if(r.status==='second_key'){const q=await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id));sealOf(q.proposal).to(sealStateOf(q.proposal,myIds()));proposal(q.proposal);said.replaceChildren(note(r.message,'warn'));return}
    ${/* The first of two people: their signature is stored, and the card says who is next, not that it was refused. */""}
    if(st==='cosigned'){proposal(Object.assign({},p,{cosigned_by:(p.cosigned_by||[]).concat(mine.credential_id)}));said.replaceChildren(note(r.message,'info'));return}
    ${/* The engine's own words, for a refusal as for an approval. */""}
    if(r.status!=='approved'){said.replaceChildren(note(r.code==='pq_key_missing'?t('cs.pq.lost_here'):r.message,'bad'));return}
    ${/* Which signatures the seal draws is the engine's to say: the post-quantum rings only when that leg is bound to this payment. */""}
    engineStale();const [nt,now]=await Promise.all([engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)).then((q)=>q.proposal&&q.proposal.signed_note,(e)=>{if(e instanceof Expired)throw e;return null}),engineStatus()]);
    sealOf(p).to('signed',null,noteSigs(nt));eng=now;
    if(r.cooldown_until&&decidedCard(Object.assign({},p,{status:'APPROVED'}),eng,decided(p))){await o.moved();return}
    o.strays.hidden=false;
    if(r.cooldown_until){draw([goesNote(eng,r.cooldown_until,goesAt(p,r.cooldown_until,true),'warn'),cancelBtn(p),el('details','',[el('summary','',t('cs.eng.approved_terms')),...terms(p),print(p)]),said]);await o.moved();return}
    ${/* The answer is to this person's own passkey: it says so, and the key's id and the engine's own words are in the fold. */""}
    const s=r.settled||{};
    draw([sealOf(p),note(t('cs.eng.you_signed',{when:stamp(new Date().toISOString())}),'ok'),s.error?note(plainly(s.error)+' '+t('cs.eng.approval_stays'),'warn'):null,s.transfer_status==='FILED'?fileOf({...p,status:'EXECUTED'}):null,pqOffer(),el('details','',[el('summary','',t('cs.eng.approved_terms')),...terms(p),print(p),el('p','fine',r.message)]),said]);
    await o.moved();${/* The answer stands at the top of the page, whatever the payment was; a file for the bank is still to be taken from this card. */""}
    if(s.error||s.transfer_status==='FILED'||p.kind==='payee_add'&&!supplies)return;if(p.kind==='payee_add')await paysNext();else scrollTo({top:0})}
  ${/* The card's own button for these terms, as soon as it may be pressed (what is on file is read first); a passkey to sign with is
     made on the way when there is none. Anything in between, a prompt turned down or a word to read, leaves the card as it stands. */""}
  async function signOn(p){if(p.needs_two||p.read_first)return;for(let n=0;n<2;n++){let b=null;for(let k=0;k<60;k++){b=box.querySelector('.acts .btn.sign');if(!b||!b.isConnected)return;if(!b.disabled)break;await new Promise((ok)=>setTimeout(ok,100))}
    if(!b||b.disabled||said.querySelector('.note-bad,.note-warn'))return;const had=!!myKey();await b.onclick();if(had||!myKey())return}}
  ${/* The supplier is on file: the same card goes on with the invoice it was for. With a test account its payment is put on the card at
     once, to be read and signed: nothing of it is paid by that. Any other, and one that Purser may pay alone, is the page's own next step. */""}
  async function paysNext(on){const x=await api('/v1/engine/invoices').then((r)=>(r.items||[]).find((y)=>y.id===i.id));if(!x||!x.payable||x.status!=='ready'||!box.isConnected)return;engineStale();eng=await engineStatus();
    if(!(i.new_supplier&&i.new_supplier.test_account)||askWhy(x,eng&&eng.practice_limit).alone)return route();
    const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/pay',{method:'POST'});said.replaceChildren();proposal(r.proposal);box.insertBefore(note(aw('sup_done'),'ok'),box.children[1]);await engineCall('/v1/engine/sync',{method:'POST'}).catch(()=>null);await o.moved();${/* From its first line: what is signed is read before the button. */""}box.tabIndex=-1;box.focus({preventScroll:true});box.scrollIntoView({block:'start'});if(on&&o.approve)await signOn(r.proposal)}
  if(i.status==='waiting_cfo'&&i.proposal)proposal(i.proposal);
  else if(i.payable&&earlier(null)==='out')draw([earlierNote(null,'out'),said]);
  else if(i.payable&&inSandbox(ME)&&ME.sandbox.max_cents&&i.currency==='EUR'&&toCents(i.total)>ME.sandbox.max_cents)draw([note(pmw('over_cap',{max:mc('EUR',ME.sandbox.max_cents)}),'info'),said]);
  else if(i.payable){
    const why=askWhy(i,eng&&eng.practice_limit),b=o.write?btn(why.alone?pmw('n_pay'):o.approve?t('cs.eng.pay'):pmw('n_send'),'primary',why.alone?null:'scan-face'):null;box.classList.add('next');head=pmw(why.alone?'n_alone_h':'n_h');
    ${/* Filed: the proposal shows; the engine then feeds the read model, so the head says what the engine says.
       The limit may have been switched on or off since this was drawn: a button that asks to sign never pays, and
       the other way round. The page is drawn again then; with no answer nothing is asked. */""}
    ${/* With the pilot key alone nothing is sent before there is a passkey: its window opens on the press itself, not after two answers. */""}
    if(b)act(b,async()=>{if(S.via==='starter')await stepUp();engineStale();const now=await engineStatus();if(!now)throw new Error(t('cs.no_answer'));if(askWhy(i,now.practice_limit).alone!==why.alone){await route();return}
      const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/pay',{method:'POST'});head=t('cs.eng.pay_h');box.classList.remove('next');proposal(r.proposal);await engineCall('/v1/engine/sync',{method:'POST'});await o.moved()});
    ${/* Or as a file for the company's own bank: the same request with from, the same card after it. */""}
    const other=o.write?obOffer(i,act,async()=>{const r=await engineCall('/v1/engine/invoices/'+encodeURIComponent(i.id)+'/pay',{method:'POST',body:{from:'own_bank'}});head=t('cs.eng.pay_h');box.classList.remove('next');proposal(r.proposal);await engineCall('/v1/engine/sync',{method:'POST'});await o.moved()}):null;
    draw([el('p','lead',why.why+(why.alone?'':' '+t('cs.eng.ready'))),earlier(null)&&(b||other)?note(bcw().pay_unknown,'warn'):null,b?el('div','acts',[b]):why.alone?null:el('p','note-info',o.approve?t('cs.eng.sent_to_you'):t('cs.eng.owner_sends')),other,said])}
  ${/* Not ready: the checks further down say why (the pay route's 409 is never asked just to learn it); where the reason is
     not a check, the rule the engine's payable comes from (src/ap/detail.ts actionsFor) says it. */""}
  else{const why=i.status==='needs_vendor'?t('action.needs_vendor'):i.status==='ready'?t('action.currency_not_paid',{currency:i.currency||''}):'';
    ${/* A new supplier (14 Nov): the owner's check, the payee's bank through Airwallex, then the CFO's passkey (cloud/src/awxActUi.ts).
       A request that waits already is the card, for whoever signs next. on: go on to the passkey on this same press: the card's own
       button is pressed, once it is awake, so what it reads and shows before a signature is the same. */""}
    const N=i.new_supplier,lone=!!(eng&&eng.continuity&&eng.continuity.checks&&eng.continuity.checks.two_approvers===false);
    const sup=o.write&&i.status==='needs_vendor'?awxSupplier(i,async(p,checked,on)=>{head=t('cs.eng.pay_h');box.classList.remove('next');proposal(p);if(checked)box.insertBefore(checked,box.children[1]);if(on&&o.approve)await signOn(p)},{lone,signs:!!o.approve,pay:()=>paysNext(true)}):null;
    if(N&&N.proposal){supplies=true;proposal(N.proposal);return box}
    if(sup&&newSup(i)){supplies=true;head=aw('sup_h');box.classList.add('next');box.told=()=>{box.dataset.idle='false'};box.told();draw([sup]);return box}supplies=!!sup;
    ${/* Money that came back is the thread's to know (./consoleTrace.ts); told() says it again once the thread was read. */""}
    const lead=el('p','lead','');box.told=()=>{const th=threadOfHead(i,i.proposal||null,false),back=!!th&&th.steps[3]==='back';box.dataset.idle=String(!sup&&!why&&!back);if(back)box.hidden=false;lead.textContent=back?pmw('card_back'):why?t('cs.eng.not_yet_why',{why}):t('cs.eng.not_yet')};box.told();draw([lead,sup])}
  return box}
${/* The supplier's PDF is drawn in a sandboxed frame with an opaque origin (red team round 5): pdf.js parses it there, in
   a worker, under its own policy and time limit; the frame cannot reach this page, its session or the API. This page
   fetches the bytes (it holds the session) and hands them over; if the frame cannot draw them, the download stays.
   src: this origin's API path that answers the PDF (an invoice's document, a file of the archive); name: the frame's title. */""}
const PDF_MAX_BYTES=16*1024*1024;
async function drawPdf(src,box,name){
  ${/* The box's latest request only: a slow answer for a file opened earlier never replaces the one opened since. */""}
  const mine={};box._pdf=mine;
  try{
    const r=await api(src,{raw:true});
    const buf=await r.arrayBuffer();
    if(box._pdf!==mine)return;
    if(buf.byteLength>PDF_MAX_BYTES){box.replaceChildren(el('p','wait',t('cs.too_large')));return}
    const f=document.createElement('iframe');f.setAttribute('sandbox','allow-scripts');f.src='/pdfview';f.className='pdfframe';f.tabIndex=-1;f.title=name||t('cs.invoice_drawn');f.setAttribute('referrerpolicy','no-referrer');
    ${/* The frame gets the file once it is on screen: a browser stops the drawing of a frame nobody sees, and the frame
       gives up after 15 seconds, so a person who scrolled down later found "could not be drawn" (21 Dec 2026). Until it is
       drawn, and when it can't be, one short line stands here, never an empty box. Nothing in the drawing takes a key, so
       Tab goes past it: a stop there showed no focus. The box around it takes the keys that scroll, when it has to. */""}
    const wait=el('p','wait',t('drawing_document'));let ready=false,seen=false,sent=false;f.style.height='1px';
    const send=()=>{if(!ready||!seen||sent||!f.contentWindow)return;sent=true;f.contentWindow.postMessage({type:'pdf',data:buf},'*',[buf])};
    const onMsg=(ev)=>{if(!f.isConnected){window.removeEventListener('message',onMsg);return}if(ev.source!==f.contentWindow||ev.origin!=='null')return;const d=ev.data||{};
      if(d.type==='ready'){ready=true;send()}
      else if(d.type==='size'&&typeof d.h==='number'){wait.remove();f.style.height=Math.max(120,Math.min(20000,Math.round(d.h)))+'px';if(box.scrollHeight>box.clientHeight){box.tabIndex=0;box.setAttribute('role','group');box.setAttribute('aria-label',f.title)}}
      else if(d.type==='failed'){window.removeEventListener('message',onMsg);box.replaceChildren(el('p','wait',t('cs.not_drawn')))}};
    window.addEventListener('message',onMsg);
    if(typeof IntersectionObserver==='function'){const io=new IntersectionObserver((es)=>{if(es.some((x)=>x.isIntersecting)){io.disconnect();seen=true;send()}});io.observe(wait)}else seen=true;
    box.replaceChildren(wait,f);
  }catch(e){if(e instanceof Expired||box._pdf!==mine)return;box.replaceChildren(el('p','wait',t('cs.not_drawn')))}
}

${/* --- Transactions -------------------------------------------------------------------------------------------------- */""}
const RAILS=[['',t('cs.every_rail')],...['airwallex_transfer','airwallex_fx','airwallex_card','airwallex_airi','airwallex_receipt','metal','metal_clearing','bank_file'].map(k=>[k,t('tx.rail.'+k)])];
const RECS=[['',t('tx.every_state')],['matched',t('rec.matched')],['missing_booking',t('rec.missing_booking')],['missing_rail_record',t('cs.no_rail_record')],['amount_mismatch',t('cs.amounts_differ')]];
${/* What a payment is now, in one or two words. Money in that belongs to no invoice yet is never called matched: a person has to look. */""}
const TX_IN={review:['No invoice for this yet','Hoort nog bij geen factuur'],partial:['Part of the invoice','Deel van de factuur'],overpaid:['More than the invoice','Meer dan de factuur']};
function txState(r){
  const rec=r.reconciliation;if(r.moved&&rec!=='matched'&&rec!=='not_applicable')return ['look',tk('rec.'+rec,r.reconciliation_words||rec)];
  const how=r.flow==='in'&&TX_IN[String(r.status||'').toLowerCase()];if(how)return ['look',inLang(how)];
  if(r.moved&&r.flow==='in')return ['',inLang(['Received','Ontvangen'])];
  ${/* "declined by Airwallex: LIMIT_EXCEEDED": the word here, the rail's own code inside the row. */""}
  return [r.moved?'':'bad',cap(String(data('status',r.status_words||r.status)).split(':')[0])]}
function txRow(r,mark){const [tone,said]=txState(r);
  const amt=el('b','',[r.flow==='in'?'+':'\u2212',el('span','c',cur(r.currency)),gap(r.currency)+amount(r.amount)]);if(!r.moved)amt.classList.add('not');
  const words=[[t('status'),data('status',r.status_words||r.status)],[t('rail'),railSaid(r)],[t('tx.proof'),r.proof?el('code','',r.proof):t('tx.no_proof_short')],[t('books'),tk('rec.'+r.reconciliation,r.reconciliation_words||r.reconciliation)]];
  const inv=r.invoice&&r.invoice.ap_id?el('a','',tcw('inv')):null;if(inv){inv.href='#/invoices/'+encodeURIComponent(r.invoice.ap_id);words.push(['',inv])}
  const d=el('details','',[el('summary','',[av(r.counterparty||''),el('span','rw',[el('b','',r.counterparty?data('counterparty',r.counterparty):cw(r.flow==='in'?'payer_unknown':'payee_unknown')),el('span','',day(r.at)+(r.description?' · '+data('description',r.description):''))]),
    el('span','re',[amt,el('span',tone,tone==='look'?[ic('triangle-alert'),said]:said)]),ic('chevron-down')]),el('dl','',words.flatMap(([k,v])=>[el('dt','',k),el('dd','',v)]))]);
  if(mark)d.open=true;return el('li',mark?'tc-on':'',d)}
async function transactionsView(q0){const onPage=running();
  title(t('cs.nav.payments'));
  ${/* A chart's link opens this list already filtered (a week, a day, a rail): the filters below show what is applied. */""}
  const q=new URLSearchParams();const iso=/^\d{4}-\d{2}-\d{2}$/;
  if(q0&&q0.get){const r=q0.get('rail'),f=q0.get('from'),to=q0.get('to');if(r&&RAILS.some(([k])=>k&&k===r))q.set('rail',r);if(f&&iso.test(f))q.set('from',f);if(to&&iso.test(to))q.set('to',to)}
  const sel=(opts,key)=>{const s=el('select','field');for(const [v,l] of opts){const o=el('option','',l);o.value=v;s.append(o)}s.onchange=()=>{if(s.value)q.set(key,s.value);else q.delete(key);load()};return s};
  const curIn=el('input','field');curIn.placeholder='EUR';curIn.maxLength=4;curIn.onchange=()=>{const v=curIn.value.trim().toUpperCase();if(/^[A-Z]{3,4}$/.test(v))q.set('currency',v);else q.delete('currency');load()};
  const from=el('input','field');from.type='date';from.setAttribute('aria-label',t('cs.tx.from_date'));from.onchange=()=>{if(from.value)q.set('from',from.value);else q.delete('from');load()};
  const to=el('input','field');to.type='date';to.setAttribute('aria-label',t('cs.tx.to_date'));to.onchange=()=>{if(to.value)q.set('to',to.value);else q.delete('to');load()};
  const csv=btn('CSV','','download');csv.onclick=()=>download('/v1/transactions/export.csv?'+q.toString(),'transactions.csv').catch(e=>{if(!(e instanceof Expired))list.before(note(e.message,'bad'))});
  const tiles=el('div','tiles figs'),allSaid=el('p','tx-all',''),feeNote=el('p','fine','');const list=el('ul','rows tx');
  const railSel=sel(RAILS,'rail');railSel.value=q.get('rail')||'';from.value=q.get('from')||'';to.value=q.get('to')||'';
  ${/* Looking for one payment is the exception: the filters fold out, and stand open when a link already set one. */""}
  const filters=el('details','tx-filter',[el('summary','',[ic('search'),inLang(['Find a payment','Een betaling zoeken'])]),el('div','form-row',[fld(t('rail'),railSel),fld(t('tx.state'),sel(RECS,'reconciliation')),fld(t('tx.currency'),curIn),fld(t('cs.from'),from),fld(t('cs.to'),to)])]);filters.open=!!q.toString();
  if(!onPage())return;view().replaceChildren(head(t('cs.nav.payments'),t('cs.tx_lede'),[csv]),reconCard(),tiles,allSaid,filters,list,feeNote);
  async function load(){
    const [s,p]=await Promise.all([api('/v1/transactions/summary?'+q.toString()),api('/v1/transactions?limit=200&'+q.toString())]);
    const tot=s.totals||[];const inn={},out={},fee={};for(const t of tot){inn[t.currency]=Math.round(Number(t.in||0)*100);out[t.currency]=Math.round(Number(t.out||0)*100);if(t.fees)fee[t.currency]=Math.round(Number(t.fees)*100)}
    ${/* Two figures; and what is wrong only when something is. All in order is one sentence. */""}
    const bad=s.check.unreconciled,free=s.check.without_approval.length;
    tiles.replaceChildren(...[tile(t('cs.tile.in'),'arrow-down-left',money(inn),others(inn)||null,'k-in'),tile(t('cs.tile.out'),'arrow-up-right',money(out),others(out)||null,'k-out'),
      bad?tile(t('tx.tile.unreconciled'),'shield-check',String(bad),t('cs.x.look'),'alert'):null,free?tile(t('tx.tile.no_approval'),'octagon-x',String(free),t('cs.x.look'),'alert'):null].filter(Boolean));
    const looks=p.items.filter((r)=>txState(r)[0]==='look').length;
    allSaid.textContent=!p.items.length||q.toString()?'':looks?(looks===1?inLang(['1 payment needs a look.','1 betaling vraagt een blik.']):inLang([looks+' payments need a look.',looks+' betalingen vragen een blik.'])):!bad&&!free?inLang(['Every payment was allowed and is in your books.','Elke betaling was toegestaan en staat in je boeken.']):'';
    list.replaceChildren();
    ${/* Nothing paid at all: no figures, no filters and no table's head over nothing, only what comes first. */""}
    const none=!p.items.length&&!q.toString();tiles.hidden=filters.hidden=csv.hidden=none;
    if(none){const go=el('a','btn primary',t('cs.tx_none_b'));go.href='#/invoices';list.replaceChildren(el('li','',still('coin',t('cs.tx_none_h'),t('cs.tx_none'),[go])))}
    else if(!p.items.length)list.append(el('li','',stateBox('none','arrow-left-right',t('cs.no_movements'),t('cs.nothing_matches'))));
    if(ME&&ME.demo&&p.items.length)feeNote.textContent=t('cs.x.rails_demo');
    ${/* From an invoice's own trail (./consoleTrace.ts): the payment it names is the one marked. */""}
    const from1=q0&&q0.get?q0.get('invoice'):null;
    for(const r of p.items)list.append(txRow(r,!!(from1&&r.invoice&&r.invoice.ap_id===from1)));
    if(p.next_cursor)list.append(el('li','',el('p','sub',t('cs.newest_200'))));
  }
  await load();
}

${/* --- The archive (engine only): the vault's folder tree as its indexes list it, each file in the same sandboxed frame ----- */""}
async function archiveView(){const onPage=running();
  title(t('cs.eng.archive'));
  ${/* Review, 13 Nov: without an engine (a guest, a cloud with none) /v1/engine/vault answers 404, which showed "Could not
     load this page" and an error in the browser's console. The page asks the engine first, as its links do, and says why. */""}
  if(!(await engineStatus())){const back=el('a','btn',t('cs.eng.archive_back'));back.href='#/overview';if(!onPage())return;view().replaceChildren(head(t('cs.eng.archive')),el('div','card panel',[note(t('cs.eng.archive_off')),back]));return}
  const v=await api('/v1/engine/vault');const files=v.files||[];
  ${/* The tree from the paths: the product's own (Dutch) folder names, as they are. */""}
  const root={dirs:new Map(),files:[]};
  for(const f of files){let n=root;const parts=String(f.path).split('/');for(const p of parts.slice(0,-1)){if(!n.dirs.has(p))n.dirs.set(p,{dirs:new Map(),files:[]});n=n.dirs.get(p)}n.files.push(f)}
  const count=(n)=>n.files.length+[...n.dirs.values()].reduce((s,d)=>s+count(d),0);
  const pages=el('div','pages',[el('p','wait',t('cs.eng.archive_pick'))]);const fn=el('span','fn',t('cs.eng.archive'));
  const viewer=el('div','card docv',[el('div','bar2',[ic('file-text'),fn]),pages]);
  const tree=el('div','card panel archive');
  const draw=vaultOpener(pages,tree);
  const open=(f,b)=>{fn.textContent=fileName(f.path);draw(f,b);viewer.scrollIntoView({block:'nearest'})};
  const items=(fs)=>{const u=el('ul','files');for(const f of fs.slice().sort((a,b)=>a.path.localeCompare(b.path))){const li=fileItem(f,open);li.querySelector('.fd').textContent=kb(f.bytes)+' · '+day(f.added_at);u.append(li)}return u};
  ${/* Folders as native folds: the company and its years open, everything below the year folded. */""}
  const folder=(name,n,depth)=>{const d=el('details','',[el('summary','',name+' ('+count(n)+')'),...[...n.dirs.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([k,c])=>folder(k,c,depth+1)),n.files.length?items(n.files):null]);d.open=depth<2;return d};
  if(!files.length)tree.append(el('p','lede',t('cs.eng.archive_empty')));
  for(const [k,c] of [...root.dirs.entries()].sort((a,b)=>a[0].localeCompare(b[0])))tree.append(folder(k,c,0));
  if(root.files.length)tree.append(items(root.files));
  if(!onPage())return;view().replaceChildren(head(t('cs.eng.archive'),t('cs.eng.archive_lede')),el('div','split',[tree,viewer]));
}

${/* --- Call-backs (engine only; X-PLAN-062, docs/security/fraud-defense.md) --------------------------------------------
   A new or changed supplier account is paid nothing until a person calls the supplier on a contact from before the
   change (GET /v1/engine/callbacks names it) and records what was said: one of the fixed codes, no free text, signed with
   the person's own approval passkey over the statement's challenge (SHA-256("purser/callback/v1" || outcome_sha256), as
   the engine hands it out). The engine verifies it; nothing here approves or pays. Contacts come from the company's own
   records, added by an owner with a fresh passkey check (the api() helper asks for it). */""}
const CB_WORK=['ap','approve','admin'];
const cbWhen=(iso)=>iso?stamp(iso):'';
const cbTel=(c)=>{if(c.kind!=='phone')return el('span','mono',c.value);const a=el('a','mono',c.value);a.href='tel:'+String(c.value).replace(/[^+0-9]/g,'');return a};
const cbContact=(c)=>c?el('p','',[el('b','',t('cs.cb.call')+': '),cbTel(c),' ',el('span','sub',t('cs.cb.contact_from',{source:tk('cs.cb.src.'+c.source,c.source),at:cbWhen(c.added_at)})),c.printed_on?note(t('cs.cb.printed_on',{id:c.printed_on}),'warn'):c.added_after?note(t('cs.cb.added_after',{id:c.added_after}),'warn'):null,c.other_person?note(t('cs.cb.other_person'),'warn'):null]):null;
async function callbacksView(_q,flash){const onPage=running();
  title(t('cs.cb.title'));
  const eng=await engineStatus();
  if(!eng){const back=el('a','btn',t('cs.eng.archive_back'));back.href='#/overview';if(!onPage())return;view().replaceChildren(head(t('cs.cb.title')),el('div','card panel',[note(t('cs.eng.archive_off')),back]));return}
  const m=await me();const scopes=(m&&m.scopes)||[];
  if(!scopes.some((s)=>CB_WORK.includes(s))){if(!onPage())return;view().replaceChildren(head(t('cs.cb.title'),t('cs.cb.lede')),el('div','card panel',[note(t('cs.cb.not_yours'))]));return}
  const [q,held]=await Promise.all([engineCall('/v1/engine/callbacks'),engineCall('/v1/engine/bill-calls')]);
  const msg=el('div','');msg.setAttribute('role','status');msg.setAttribute('aria-live','polite');
  const say=(text,tone)=>{msg.replaceChildren(note(text,tone))};if(flash)say(flash[0],flash[1]);
  const fail=(e)=>{if(!(e instanceof Expired))say(e&&e.name==='NotAllowedError'?t('cs.cb.cancelled'):e.message,'bad')};
  ${/* Waiting: the accounts a change made with no call-back open or confirmed; the contact a call-back would use. */""}
  const waiting=el('section','flat',[el('h2','',t('cs.cb.waiting_h'))]);
  ${/* No number from before the change: an owner puts one on file that they found themselves, with where. The engine
     asks again about one the bill or its mail prints, and refuses the bill or a mail as the place. */""}
  const owner=scopes.includes('admin')&&m.kind==='session';
  const found=(w)=>{if(!owner)return el('p','sub',t('cs.cb.find_owner'));
    const value=el('input','field');value.type='tel';value.maxLength=40;value.autocomplete='off';const where=el('input','field');where.maxLength=120;where.autocomplete='off';
    const put=btn(t('cs.cb.found_add'),'primary','check');const ask=el('div','');ask.setAttribute('role','status');ask.setAttribute('aria-live','polite');
    const send=async(printed)=>{put.disabled=true;ask.replaceChildren();
      try{const r=await engineCall('/v1/engine/callbacks/accounts/'+encodeURIComponent(w.account_id)+'/phone',{method:'POST',body:Object.assign({value:value.value.trim(),where:where.value.trim()},printed?{printed:true}:{})});return callbacksView(null,[t('cs.cb.found_done',{id:r.contact.contact_id}),'ok'])}
      catch(e){put.disabled=false;
        ${/* A number that the supplier's own bill prints: said first, and taken only when the owner says it again. */""}
        if(e&&e.code==='printed_on_bill'){const yes=btn(t('cs.cb.found_elsewhere'),'','check');yes.onclick=()=>send(true);ask.replaceChildren(note(t(e.body&&e.body.how==='unread'?'cs.cb.unread_ask':e.body&&e.body.how==='unknown'?'cs.cb.long_ask':'cs.cb.printed_ask',{id:(e.body&&e.body.printed_on)||''}),'warn'),el('div','row2',[yes]));return}
        fail(e)}};
    put.onclick=()=>send(false);
    return el('div','',[el('div','form2',[fld(t('cs.cb.found_value'),value),fld(t('cs.cb.found_where'),where)]),el('div','row2',[put]),ask])};
  ${/* The numbers a call could not reach: each may be tried again, by name. */""}
  const again=(w)=>(w.unreachable||[]).map((c)=>{const b=btn(t('cs.cb.again'),'','arrow-right');b.onclick=async()=>{b.disabled=true;try{const r=await engineCall('/v1/engine/callbacks/open',{method:'POST',body:{account:w.account_id,contact_id:c.contact_id}});return callbacksView(null,[t('cs.cb.started',{task:r.task.task_id}),'ok'])}catch(e){b.disabled=false;fail(e)}};
    return el('div','',[el('p','',[t('cs.cb.not_reached')+' ',cbTel(c)]),el('div','row2',[b])])});
  if(!q.waiting.length)waiting.append(el('p','sub',t('cs.cb.waiting_none')));
  for(const w of q.waiting){
    const start=btn(t('cs.cb.start'),'primary','arrow-right');start.disabled=!w.contact;
    start.onclick=async()=>{start.disabled=true;try{const r=await engineCall('/v1/engine/callbacks/open',{method:'POST',body:{account:w.account_id}});return callbacksView(null,[t('cs.cb.started',{task:r.task.task_id}),'ok'])}catch(e){start.disabled=false;fail(e)}};
    waiting.append(el('div','cbrow',[el('h3','',w.vendor),dl([[t('cs.cb.account'),w.account,'mono'],[t('cs.cb.change'),(w.reason==='new_payee'?t('cs.cb.reason_new_payee'):t('cs.cb.reason_account_change'))+' · '+w.change_ref],[t('cs.cb.requested'),cbWhen(w.requested_at)]]),
      w.denied?note(t('cs.cb.denied',{task:w.denied}),'bad'):null,w.by_email?note(t('cs.cb.by_email'),'warn'):null,
      el('p','',[el('b','',t('cs.cb.call_them'))]),...(w.contact?[cbContact(w.contact),el('div','row2',[start])]:w.denied?[]:[note(t(w.unreachable&&w.unreachable.length?'cs.cb.find_other':'cs.cb.find'),'warn'),...again(w),found(w)])]))}
  ${/* Open: the call to make, then the outcome, recorded with Face ID over the statement the engine hands out. */""}
  const tasks=el('section','flat',[el('h2','',t('cs.cb.tasks_h'))]);
  if(!q.tasks.length)tasks.append(el('p','sub',t('cs.cb.tasks_none')));
  for(const k of q.tasks){
    const fs=el('fieldset','cbout',[el('legend','',t('cs.cb.outcome'))]);const name='cb-'+k.task_id;
    for(const code of k.outcomes){const r=el('input','');r.type='radio';r.name=name;r.value=code;r.id=name+'-'+code;const l=el('label','',tk('cs.cb.o.'+code,code));l.htmlFor=r.id;fs.append(el('div','radio',[r,l]))}
    const rec=btn(t('cs.cb.record'),'primary','scan-face');
    rec.onclick=async()=>{const pick=fs.querySelector('input:checked');if(!pick){fs.querySelector('input').focus();return}
      rec.disabled=true;
      try{const st=await engineCall('/v1/engine/callbacks/'+encodeURIComponent(k.task_id)+'/statement?outcome='+encodeURIComponent(pick.value));
        const c=await passkeyFor(st);
        const r=await engineCall('/v1/engine/callbacks/'+encodeURIComponent(k.task_id)+'/outcome',{method:'POST',body:{outcome:st.outcome,recorded_at:st.recorded_at,credential:signedOf(c)}});
        engineStale();return callbacksView(null,[r.lifted?t('cs.cb.lifted'):t('cs.cb.recorded',{outcome:tk('cs.cb.o.'+st.outcome,st.outcome)}),r.lifted?'ok':'info'])}
      catch(e){rec.disabled=false;fail(e)}};
    tasks.append(el('div','cbrow',[el('h3','',k.vendor+' · '+k.task_id),dl([[t('cs.cb.account'),k.account,'mono'],[t('cs.cb.change'),k.change_ref],[t('cs.cb.requested'),cbWhen(k.requested_at)]]),k.contact&&k.contact.kind==='email'?note(t('cs.cb.email_only'),'warn'):null,cbContact(k.contact),fs,el('div','row2',[rec])]))}
  ${/* Recorded: the latest outcomes, who and when. */""}
  const done=q.done.length?el('section','flat',[el('h2','',t('cs.cb.done_h')),el('ul','cbdone',q.done.map((d)=>el('li','',[el('b','',d.task_id+' · '+d.vendor),' ',d.account,' · ',tk('cs.cb.o.'+d.outcome,d.outcome),' · ',cbWhen(d.recorded_at),d.person?' · '+t('cs.cb.by',{person:d.person}):''])))]):null;
  ${/* The master data: what is on file, and (an owner) a contact added from the company's own records. */""}
  const contacts=el('section','flat',[el('h2','',t('cs.cb.contacts_h')),el('p','sub',q.contacts.length?t('cs.cb.need_phone'):t('cs.cb.contacts_none')+' '+t('cs.cb.need_phone')),el('p','sub',t('cs.cb.contacts_lede'))]);
  if(q.contacts.length)contacts.append(el('ul','cbcontacts',q.contacts.map((c)=>el('li','',[el('b','',c.vendor+' · '+c.contact_id),' ',cbTel(c),' ',el('span','sub',t('cs.cb.contact_from',{source:tk('cs.cb.src.'+c.source,c.source),at:cbWhen(c.added_at)}))]))));
  if(owner){
    const vendor=el('input','field');vendor.maxLength=200;vendor.autocomplete='off';
    const kind=el('select','field');for(const [v,k] of [['phone','cs.cb.kind_phone'],['email','cs.cb.kind_email']]){const o=el('option','',t(k));o.value=v;kind.append(o)}
    const value=el('input','field');value.maxLength=200;value.autocomplete='off';
    const source=el('select','field');for(const v of ['contract','master_data','onboarding_call','prior_correspondence']){const o=el('option','',tk('cs.cb.src.'+v,v));o.value=v;source.append(o)}
    const ref=el('input','field');ref.maxLength=120;ref.autocomplete='off';
    const add=btn(t('cs.cb.add'),'primary','check');
    add.onclick=async()=>{add.disabled=true;
      try{const r=await engineCall('/v1/engine/supplier-contacts',{method:'POST',body:Object.assign({vendor:vendor.value.trim(),kind:kind.value,value:value.value.trim(),source:source.value},ref.value.trim()?{source_ref:ref.value.trim()}:{})});
        return callbacksView(null,[t('cs.cb.added',{id:r.contact.contact_id}),'ok'])}
      catch(e){add.disabled=false;fail(e)}};
    contacts.append(el('details','cb-add',[el('summary','',t('cs.cb.add_h')),el('div','form2',[fld(t('cs.cb.vendor'),vendor),fld(t('cs.cb.kind'),kind),fld(t('cs.cb.value'),value),fld(t('cs.cb.source'),source),fld(t('cs.cb.source_ref'),ref)]),el('div','row2',[add])]))}
  if(!onPage())return;view().replaceChildren(...[head(t('cs.cb.title'),t('cs.cb.lede')),q.on?null:note(t('cs.cb.off'),'warn'),msg,held.bills.length?billCallList(held,{owner,key:!!eng.my_passkey,may:owner||scopes.includes('approve')}):null,q.tasks.length?tasks:null,q.waiting.length?waiting:null,held.bills.length||q.tasks.length||q.waiting.length?null:still('people',t('cs.cb.none_h'),t('cs.cb.waiting_none')),done,contacts].filter(Boolean));
}

// --- Books
const RUBRIC=(k)=>tk('cs.rubric.'+k,k);

${/* --- Shared pieces of the enterprise pass (13 Nov) -------------------------------------------------------------------
   A VAT code in words where Purser knows it (cloud/src/tryCopy.ts vat), else the code itself. */""}
const vatWord=(code)=>tk('cs.vat.'+code,t('cs.vat_code',{code}));
${/* A ledger entry's lines as a table (date, entry, account, debit, credit), oldest first. */""}
function journalTable(items,empty,newest){
  const jl=(td,l)=>{td.dataset.l=l;return td};
  const tbl=el('table','table jt',[el('thead','',[el('tr','',[el('th','',t('date')),el('th','',t('cs.entry')),el('th','r',t('cs.debit')),el('th','r',t('cs.credit'))])])]);const tb=el('tbody','');
  const es=items.slice().sort((a,b)=>String(a.posting_date).localeCompare(String(b.posting_date))||a.entry_id-b.entry_id);if(newest)es.reverse();
  for(const e of es){tb.append(el('tr','en',[el('td','',day(e.posting_date)),el('td','',[el('b','','#'+e.entry_id+' '),data('journal',e.description||'')]),el('td',''),el('td','')]));
    ${/* The account's number in its kind's colour (1 assets, 2 liabilities, 3 equity, 4 revenue, 5 to 9 costs). */""}
    for(const l of e.lines||[])tb.append(el('tr','ln',[el('td',''),el('td','',[el('span','acn k'+String(l.account).charAt(0),String(l.account)),(ACCT[l.account]?' '+ACCT[l.account]:'')+(l.vat_code?' · '+vatWord(l.vat_code):'')]),jl(el('td','r',l.debit_cents?mc(l.currency,l.debit_cents):''),t('cs.debit')),jl(el('td','r',l.credit_cents?mc(l.currency,l.credit_cents):''),t('cs.credit'))]))}
  if(!es.length)tb.append(el('tr','',[el('td','',empty),el('td',''),el('td',''),el('td','')]));
  tbl.append(tb);return el('div','scroll',tbl)}
${/* The accounting exports (GET /v1/export/csv/{format}/{kind}): files, labelled format exports. */""}
function exportsCard(){
  const box=el('section','flat exports');const out=el('div','');out.setAttribute('role','status');
  const files=[['xero','bills',NL?'Xero · inkoopfacturen':'Xero · bills'],['xero','journals',NL?'Xero · memoriaal':'Xero · journals'],['quickbooks','bills',NL?'QuickBooks Online · inkoopfacturen':'QuickBooks Online · bills'],['exact','bills','Exact Online · inkoop'],['exact','journals','Exact Online · memoriaal'],['lines','bills',bkw('lines_file')]];
  const row=el('div','row2 wrap-row');
  for(const [f,k,label] of files){const b=btn(label,'','download');b.onclick=async()=>{b.disabled=true;try{out.replaceChildren(...leftOut(await download('/v1/export/csv/'+f+'/'+k,'purser-'+k+'-'+f+'.csv')))}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};row.append(b)}
  box.append(el('h2','',t('cs.books.exports')),el('p','sub',t('cs.books.exports_sub')),row,codesLine(),out);return box}
const ext=(href,label)=>{const a=el('a','ext',[label,' ',ic('external-link')]);a.href=href;a.target='_blank';a.rel='noopener noreferrer';return a};
const shortHash=(h)=>String(h||'').slice(0,10)+'…'+String(h||'').slice(-6);

${/* --- Agents (13 Nov) ------------------------------------------------------------------------------------------------- */""}

${/* --- Tokenisation (13 Nov) ------------------------------------------------------------------------------------------- */""}

${/* --- Settings ------------------------------------------------------------------------------------------------------
   Connect Claude (docs/connect-claude.md): the company's own Claude account reads its books through /mcp and, with a
   token that allows it, proposes an invoice's payment; it never approves or pays. Owners make and revoke tokens here
   (each shown once); the demo company shows its public read-only token; anyone else sees the steps. */""}
async function claudeCard(m,owner){
  const card=el('div','card panel claude');card.id='claude';
  const url=location.origin+'/mcp';
  const copyBtn=(text)=>{const b=btn(t('cs.claude.copy'),'','copy');b.onclick=async()=>{try{await navigator.clipboard.writeText(text);b.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(x){}};return b};
  const codeCmd=(token)=>'claude mcp add --transport http purser '+url+' --header "Authorization: Bearer '+token+'"';
  const steps=el('ol','steps',[el('li','',t('cs.claude.step1')),el('li','',t('cs.claude.step2')),el('li','',t('cs.claude.step3'))]);
  const urlRow=el('div','once',[el('b','',t('cs.claude.url')),el('code','cmd',url),el('div','row2',[copyBtn(url)])]);
  const guide=el('a','',t('cs.claude.guide')+' ↗');guide.href='/connect-ai';guide.target='_blank';guide.rel='noopener';
  ${/* The Airwallex sandbox as a second, read-only MCP server (docs/codemode.md): the same token; never the demo's. */""}
  const awxMcp=m.demo?null:el('p','sub others',[t('cs.claude.awx_mcp'),' ',el('code','mono',location.origin+'/mcp/airwallex')]);
  const kids=[el('h2','',t('cs.claude.title')),el('p','',t('cs.claude.lede')),urlRow,steps,el('p','sub others',[t('cs.claude.others'),' ',guide]),awxMcp].filter(Boolean);
  if(m.demo){
    const tok='purser-demo-read-only';
    kids.push(note(t('cs.claude.demo')),el('div','once',[el('b','',t('cs.claude.demo_token')),el('code','cmd',tok),el('b','',t('cs.claude.code')),el('code','cmd',codeCmd(tok)),el('div','row2',[copyBtn(codeCmd(tok))])]));
    card.replaceChildren(...kids);return card;
  }
  if(!owner){kids.push(note(t('cs.claude.owner_only',{name:m.tenant.name})));card.replaceChildren(...kids);return card}
  const list=el('div','');const out=el('div','');
  async function draw(){
    const r=await api('/v1/claude/connectors');
    const live=r.items.filter(x=>!x.revoked_at&&x.expires_at>new Date().toISOString());
    if(!live.length){list.replaceChildren(el('p','sub',t('cs.claude.none')));return}
    const ul=el('ul','plain tokens');
    for(const x of live){const rv=btn(t('cs.revoke'),'danger','x');
      rv.onclick=async()=>{if(!confirm(t('cs.claude.revoke_q',{name:x.name})))return;rv.disabled=true;try{await api('/v1/claude/connectors/'+encodeURIComponent(x.id),{method:'DELETE'});out.replaceChildren();await draw();connState(true).catch(()=>{})}catch(e){if(!(e instanceof Expired)){rv.disabled=false;out.replaceChildren(note(e.message,'bad'))}}};
      ul.append(el('li','',[el('b','',data('key',x.name)),' ',el('span','pill'+(x.can_propose?' warn':''),x.can_propose?t('cs.claude.proposes'):x.can_submit?t('cs.claude.submits'):t('cs.claude.reads')),el('span','sub',' '+t('cs.expires')+' '+day(x.expires_at)+(x.last_used_at?' · '+t('cs.claude.last_used',{when:stamp(x.last_used_at)}):'')),' ',rv]))}
    list.replaceChildren(ul);
  }
  const name=el('input','field');name.placeholder=t('cs.claude.name_placeholder');name.maxLength=60;name.id='claude-name';
  const prop=el('input','');prop.type='checkbox';prop.id='claude-propose';
  const lab=el('label','check',[prop,' ',t('cs.claude.propose')]);lab.htmlFor='claude-propose';
  ${/* The pilot sandbox: a submit-only token for the company's own AI (submit_invoice, POST /v1/ai/invoices); never with propose. */""}
  const sub=el('input','');sub.type='checkbox';sub.id='claude-submit';const subLab=el('label','check',[sub,' ',t('cs.claude.submit')]);subLab.htmlFor='claude-submit';subLab.hidden=!(ME&&ME.sandbox&&ME.sandbox.on);
  ${/* A laptop's reading key (POST /v1/security/device-read-keys): Purser OS reads with it; it never proposes or approves, and a lost report ends it. */""}
  const lap=el('input','');lap.type='checkbox';lap.id='claude-laptop';const lapLab=el('label','check',[lap,' ',t('cs.claude.laptop')]);lapLab.htmlFor='claude-laptop';
  const only=[prop,sub,lap];for(const x of only)x.onchange=()=>{if(x.checked)for(const y of only)if(y!==x)y.checked=false};
  const mk=btn(t('cs.claude.make'),'primary','key-round');mk.id='claude-make';
  mk.onclick=async()=>{if(!name.value.trim())return;mk.disabled=true;
    try{if(lap.checked){const n=name.value.trim(),k=await api('/v1/security/device-read-keys',{method:'POST',body:{name:n,device:n.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,64)}});name.value='';lap.checked=false;
        out.replaceChildren(el('div','once',[el('b','',t('cs.shown_once')),t('cs.copy_now'),el('code','cmd',k.api_key),el('div','row2',[copyBtn(k.api_key)]),el('p','sub',t('cs.claude.laptop_next',{device:k.device}))]));return}
      const r=await api('/v1/claude/connectors',{method:'POST',body:{name:name.value.trim(),propose:prop.checked,...(sub.checked?{submit:true}:{})}});name.value='';prop.checked=false;sub.checked=false;await draw();connState(true).catch(()=>{});
      out.replaceChildren(el('div','once',[el('b','',t('cs.shown_once')),t('cs.copy_now'),el('code','cmd',r.token),el('div','row2',[copyBtn(r.token)]),el('b','',t('cs.claude.code')),el('code','cmd',codeCmd(r.token)),el('div','row2',[copyBtn(codeCmd(r.token))]),...(r.openapi_url?[el('b','',t('cs.claude.openapi')),el('code','cmd',r.openapi_url)]:[])]))}
    catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{mk.disabled=false}};
  kids.push(el('h2','sub-h',t('cs.claude.tokens')),list,el('div','form-row',[fld(t('cs.name'),name),el('div','',[mk])]),lab,subLab,lapLab,out,note(t('cs.claude.keeps')));
  card.replaceChildren(...kids);
  try{await draw()}catch(e){if(!(e instanceof Expired))list.replaceChildren(note(e.message,'bad'))}
  return card;
}

${/* Approval alerts (cloud/src/alerts.ts): who hears that a payment waits for the CFO's Face ID. Owners add e-mail
   addresses, Slack and Teams webhooks (after a fresh passkey check); every target is shown masked. An
   alert only tells: it carries the amount, the payee, why, and a link here; it never approves. */""}
async function alertsCard(){
  const card=el('div','card panel alerts');card.id='alerts';
  const list=el('div','');const out=el('div','');const log=el('div','');const mail=el('div','');let mailOn=true;
  async function draw(){
    const r=await api('/v1/alerts');mailOn=!!r.channels.email;
    mail.replaceChildren(...(r.channels.email?[]:[note(t('cs.alerts.no_mail'),'bad')]));
    const ul=el('ul','plain tokens');
    for(const x of r.targets){const rm=btn(t('cs.remove'),'danger','x');
      rm.onclick=async()=>{rm.disabled=true;try{await api('/v1/alerts/targets/'+encodeURIComponent(x.id),{method:'DELETE'});out.replaceChildren();await draw()}catch(e){if(!(e instanceof Expired)){rm.disabled=false;out.replaceChildren(note(e.message,'bad'))}}};
      ul.append(el('li','',[el('span','pill',tk('cs.alerts.ch.'+x.channel,x.channel)),' ',el('b','mono',x.target),r.channels[x.channel]?null:el('span','sub',' '+t('cs.alerts.no_provider')),' ',rm]))}
    if(r.channels.webhook)ul.append(el('li','',[el('span','pill',t('cs.alerts.ch.webhook')),' ',el('span','sub',t('cs.alerts.webhook_on'))]));
    list.replaceChildren(ul.children.length?ul:el('p','sub',t('cs.alerts.none')));
    const d=r.deliveries||[];
    log.replaceChildren(...(d.length?[el('h2','sub-h',t('cs.alerts.latest')),el('ul','plain',d.slice(0,8).map(x=>el('li','',[el('span','pill'+(x.status==='sent'?' ok':' warn'),tk('cs.alerts.st.'+x.status,x.status)),' ',tk('cs.alerts.ch.'+x.channel,x.channel),' · ',el('span','mono',x.target_mask),' · '+x.invoice_id+' · '+stamp(x.updated_at)])))]:[]));
  }
  const ch=el('select','field');ch.id='alert-channel';for(const c of ['email','slack','teams','ntfy']){const o=el('option','',t('cs.alerts.ch.'+c));o.value=c;ch.append(o)}
  const val=el('input','field');val.id='alert-target';val.maxLength=500;val.autocomplete='off';
  const hint=()=>{val.placeholder=t('cs.alerts.ph.'+ch.value);val.type=ch.value==='email'?'email':'url'};hint();ch.onchange=hint;
  const addB=btn(t('cs.alerts.add'),'primary','scan-face');addB.id='alert-add';
  addB.onclick=async()=>{if(!val.value.trim())return;addB.disabled=true;
    try{await api('/v1/alerts/targets',{method:'POST',body:{channel:ch.value,target:val.value.trim()}});val.value='';out.replaceChildren(note(t(ch.value==='email'&&!mailOn?'cs.alerts.added_no_mail':'cs.alerts.added'),ch.value==='email'&&!mailOn?'bad':'ok'));await draw()}
    catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{addB.disabled=false}};
  card.replaceChildren(el('h2','',t('cs.alerts.title')),el('p','',t('cs.alerts.lede')),mail,list,
    el('div','form-row',[fld(t('cs.alerts.channel'),ch),fld(t('cs.alerts.target'),val),el('div','',[addB])]),
    out,note(t('cs.alerts.keeps')),log);
  try{await draw()}catch(e){if(!(e instanceof Expired))list.replaceChildren(note(e.message,'bad'))}
  return card;
}

${/* The signed-in approver's own security key (USB or NFC): the second key of high-risk payments. Its button and its status line. */""}
function securityKeyButton(){
  const keyMsg=el('div','');keyMsg.setAttribute('role','status');
  const add=btn(t('cs.sec.add_key'),'','key-round');add.id='add-key';
  add.onclick=async()=>{add.disabled=true;keyMsg.replaceChildren(note(t('cs.sec.touch_new')));
      try{const s=await engineCall('/v1/engine/security-key/start',{method:'POST'});
        const made=await navigator.credentials.create({publicKey:{rp:{id:s.rp.id,name:s.rp.name},user:{id:new TextEncoder().encode(s.user.id),name:s.user.name,displayName:s.user.displayName},challenge:fromB64u(s.challenge),
          pubKeyCredParams:[{type:'public-key',alg:-50},{type:'public-key',alg:-49},{type:'public-key',alg:-48},{type:'public-key',alg:-7},{type:'public-key',alg:-257}],excludeCredentials:(s.exclude||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),
          authenticatorSelection:{authenticatorAttachment:'cross-platform',userVerification:'required',residentKey:'discouraged'},attestation:'none',timeout:120000}});
        await engineCall('/v1/engine/security-key/finish',{method:'POST',body:{credential:registrationOf(made)}});engineStale();keyMsg.replaceChildren(note(t('cs.sec.key_added'),'ok'))}
      catch(e){if(!(e instanceof Expired))keyMsg.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message,'bad'))}finally{add.disabled=false}};
  return [add,keyMsg]}
${/* The approver's security key on its own card: for a CFO, who has no settings of the company to manage. */""}
function securityKeyCard(){const [add,keyMsg]=securityKeyButton();return settingsCard([settingsRow(t('cs.sec.key_h'),t('cs.sec.key_lede'),add),keyMsg],{cls:'security'})}
${/* Stop all payments (POST /v1/engine/payment-stop, src/policy/personStop.ts): an owner, or whoever may sign, stops at once
   with their session; starting again is one policy change that names exactly this stop, signed here with the approval
   passkey. The CFO's signed stop (the policy setting "freeze", POST /v1/engine/emergency-stop) shows here too, and is
   lifted here the same way once no person's stop stands. */""}
const stopOn=(e)=>!!(e&&((e.emergency_stop&&e.emergency_stop.on)||e.person_stop));
${/** The card while the engine does not answer: it says so, never "running" or "stopped", with a button that asks again.
 *  said: what was signed just now and ran; then the card says that, and that the state now is not read yet. */""}
function stopLost(said){const card=el('div','card panel set-card estop');card.id='estop';card.lost=true;
  const again=btn(sw('stop_again'),'primary');again.id='estop-again';
  again.onclick=async()=>{again.disabled=true;engineStale();const next=await stopSoon(said);stopBar(ENG.last);
    if(next){card.replaceWith(next);const f=next.querySelector('button');if(f)f.focus()}else{const d=card.closest('dialog');if(d)d.close();else card.remove()}};
  const say=el('span','',said?said+' '+sw('stop_unread'):sw('stop_lost'));say.setAttribute('role','status');card.append(settingsRow(t('cs.stop.h'),say,again));return card}
${/** The card, or after 8 seconds without an answer the one that says so: nobody waits for a browser to give up. */""}
function stopSoon(said){let open=true;
  return Promise.race([stopCard().then((c)=>{open=false;return c&&c.lost?stopLost(said):c},(e)=>{open=false;if(e instanceof Expired)throw e;return stopLost(said)}),
    new Promise((r)=>setTimeout(()=>{if(open){ENG.down=true;r(stopLost(said))}},8000))])}
async function stopCard(){
  const eng=await engineStatus();if(!eng&&ENG.down)return stopLost();const st=eng&&eng.emergency_stop;if(!st)return null;
  const m=await me();const ps=eng.person_stop||null,on=stopOn(eng);
  const sess=m.kind==='session',signs=sess&&m.scopes.includes('approve'),stops=signs||(sess&&m.role==='owner');
  const card=el('div','card panel set-card estop');card.id='estop';
  const msg=el('div','');msg.setAttribute('role','status');
  const state=el('span','pill '+(on?'bad':'ok'),t(on?'cs.stop.is_on':'cs.stop.is_off'));
  const when=ps?(ps.by?t('cs.stop.by',{name:ps.by,when:stamp(ps.at)}):t('cs.stop.since',{when:stamp(ps.at)})):on&&st.since?t('cs.stop.since',{when:stamp(st.since)}):'';
  const count=(k,n)=>n?el('p','sub',t('cs.stop.'+k+(n===1?'_1':'_n'),{n})):null;
  const facts=ps?[count('sent',ps.sent),count('file',ps.files)].filter(Boolean):[];
  if(ps&&stops){const out=el('a','',t('cs.stop.others'));out.href='#/settings?at=sessions';facts.push(el('p','sub',[t('cs.stop.not_you')+' ',out]))}
  const desc=[t('cs.stop.lede'),when?' '+when:''],row=(end)=>settingsRow(t('cs.stop.h'),desc,end);
  if(on?!signs:!stops){card.replaceChildren(row(state),...facts,note(t(on?'cs.stop.cfo_only':'cs.stop.may_not')),msg);return card}
  if(on&&!eng.my_passkey){const make=el('a','btn primary',t('cs.stop.make_key'));make.href='#/settings?at=people';make.id='estop-key';card.replaceChildren(row(state),...facts,note(t('cs.stop.no_key')),el('div','acts',make),msg);return card}
  const ask=btn(t(on?'cs.stop.lift':'cs.stop.pull'),on?'':'danger solid','octagon-x');ask.id='estop-ask';
  const yes=btn(t(on?'cs.stop.lift_yes':'cs.stop.pull_yes'),on?'primary':'danger solid',on?'scan-face':'octagon-x');yes.id='estop-yes';
  const no=btn(t('cancel'),'','x');no.id='estop-no';
  const confirmBox=el('div','estop-confirm',[note(t(on?'cs.stop.lift_confirm':'cs.stop.pull_confirm'),'warn'),el('div','row2',[yes,no])]);confirmBox.hidden=true;
  const flip=(c)=>{confirmBox.hidden=!c;ask.hidden=c;if(c)yes.focus()};
  ask.onclick=()=>{msg.replaceChildren();flip(true)};no.onclick=()=>flip(false);
  yes.onclick=async()=>{yes.disabled=no.disabled=true;
    try{let a=null,why='';
      if(on){const p=(await engineCall(ps?'/v1/engine/payment-stop':'/v1/engine/emergency-stop',{method:'POST',body:{on:false}})).proposal;
        const c=await navigator.credentials.get({publicKey:{challenge:fromB64u(p.challenge),rpId:CFG.rpId,allowCredentials:myAllow(eng,eng.my_passkey),userVerification:'required',timeout:120000,extensions:pqExt()}});
        const body=await approvalBody(c,p);
        ${/* No answer (the network, a 5xx) is not a no: the signature may have arrived, so the engine's own state decides below. */""}
        try{a=await engineCall('/v1/engine/proposals/'+encodeURIComponent(p.id)+'/approve',{method:'POST',body})}catch(e){if(e instanceof Expired||(e.status>=400&&e.status<500))throw e;why=e.message}
        if(a&&a.status!=='approved'){msg.replaceChildren(note(a.message,'bad'));return}
        if(a&&a.settled&&a.settled.error)why=a.settled.error}
      else{try{a=await engineCall('/v1/engine/payment-stop',{method:'POST',body:{on:true}})}catch(e){if(e instanceof Expired||(e.status>=400&&e.status<500))throw e;why=e.message}}
      ${/* Done only when the engine reads so; without its answer, only when it said it also ran (then that is the last known state). */""}
      engineStale();const words=t(on?'cs.stop.done_off':'cs.stop.done_on');let next=await stopSoon();
      const done=ENG.down?!!(a&&!why&&(on?a.settled:true)):!!ENG.last&&stopOn(ENG.last)!==on;
      if(done&&ENG.down)ENG.last=on?{...eng,person_stop:null,emergency_stop:{on:false}}:{...eng,person_stop:{by:null,at:new Date().toISOString(),sent:0,files:0}};
      stopBar(ENG.last);if(!next)return;
      if(done&&next.lost)next=stopLost(words);else if(done)next.append(note(words,'ok'));else if(why&&(a||!next.lost))next.append(note(why,'bad'));
      card.replaceWith(next)}
    catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.eng.cancelled'):e.message,'bad'))}finally{yes.disabled=no.disabled=false}};
  card.replaceChildren(row([state,ask]),...facts,confirmBox,msg);
  return card}
// The platform freeze (./platformFreeze.ts): one line on every page while it stands, from GET /v1/me's frozen { since },
${/* asked again a minute later at the earliest and at once when a write was refused for it. The buttons that sign, pay or
   save are off meanwhile, with that line as their reason; what only reads (.r) and the emergency stop stay on. This only
   spares people a refusal: the server refuses every write by itself, whatever the page shows. */""}
let FRZ=null,frzAt=0,frzTimer=null,frzEye=null;
function freezeSweep(){for(const b of document.querySelectorAll('#view :is(.btn.sign,.btn.primary,.td-go.sign):not(.r):not(:disabled)')){b.disabled=true;b.dataset.frz='';b.title=t('cs.frz.why');b.setAttribute('aria-describedby','frzbar')}}
function freezeShow(f){FRZ=f;clearTimeout(frzTimer);const b=$('#frzbar');if(b){b.hidden=!(S&&f);b.querySelector('span').textContent=f?(f.since?t('cs.frz.bar',{when:stamp(f.since)}):t('cs.frz.bar_now')):''}
  if(S&&f){freezeSweep();if(!frzEye){frzEye=new MutationObserver(freezeSweep);frzEye.observe($('#view'),{childList:true,subtree:true})}frzTimer=setTimeout(()=>freezeAsk(true),60000)}
  else{if(frzEye){frzEye.disconnect();frzEye=null}for(const x of document.querySelectorAll('[data-frz]')){x.disabled=false;delete x.dataset.frz;x.removeAttribute('title');x.removeAttribute('aria-describedby')}}}
function frozenNow(){if(!FRZ)freezeShow({since:null});frzAt=0;freezeAsk()}
async function freezeAsk(now){if(!S){frzAt=0;freezeShow(null);incShow(false);return}if(!now&&Date.now()-frzAt<60000)return;frzAt=Date.now();try{const m=await api('/v1/me',{bg:true});freezeShow(m.frozen||null);incShow(m.incident)}catch(e){if(FRZ)freezeShow(FRZ)}}
${/* The banner on every page while either stop is on (GET /v1/engine's person_stop and emergency_stop), with the way to the card. */""}
function stopBar(st0){const st=stopKnown(st0),b=$('#stopbar');if(b)b.hidden=!(S&&stopOn(st));stopSync(st)}
// The pilot sandbox's page (./sandboxRoutes.ts): scenario packs, an invoice typed in (test IBANs only) or one's own PDF,
${/* all into the same inbox, the month's count, and the reset (an owner, with the passkey). A sandbox company only. */""}
async function sandboxView(){
  const live=running();title(t('cs.sbx.h'));
  const sb=await api('/v1/sandbox');if(!live())return;
  if(!sb.sandbox){view().replaceChildren(head(t('cs.sbx.h'),t('cs.sbx.not')));return}
  const inv=sb.invoices||{},money=sb.money;
  ${/* The limits before a payment meets one (pilot audit, 11 Dec): this month's invoices, the test money, today's and this month's use. */""}
  const part=(a,b)=>b?a/b:null,eur=(c)=>mc('EUR',c),lt=[],meter=limitTile('receipt',stw('m_inv'));lt.push(meter);
  const used=(v)=>meter.set(v.quota==null?stw('no_end',{a:v.used||0}):stw('of',{a:v.used||0,b:v.quota}),v.quota==null?null:part(v.used||0,v.quota));used(inv);
  ${/* What moves at Airwallex's sandbox, only for a company that pays there (a pilot by agreement); the others pay at the made-up bank, and read of Airwallex figures that never moved. */""}
  if(money&&sb.pilot){const left=limitTile('wallet',stw('m_left'));left.el.classList.add('left');left.set(stw('of',{a:eur(money.balance_cents),b:eur(money.budget_cents)}),part(money.balance_cents,money.budget_cents));lt.push(left);
    if(money.caps&&money.used)for(const [k,u,cap] of [['m_day',money.used.day_cents,money.caps.day_cents],['m_month',money.used.month_cents,money.caps.month_cents]]){const x=limitTile('calendar-range',stw(k));x.set(stw('of',{a:eur(u),b:eur(cap)}),part(u,cap));lt.push(x)}}
  ${/* The count again after invoices went in, and the way to them (16 Dec 2026): the page said 0 of 100 after ten. */""}
  ${/* The board of things to try follows what was made (28 Dec 2026); it is drawn further down. */""}
  let boardAgain=()=>{};const recount=()=>{boardAgain();return api('/v1/sandbox').then((s)=>{used(s.invoices||{})}).catch(()=>{})};
  const seeLink=(id)=>{const a=el('a','btn',[ic('file-text'),t('cs.sbx.see')]);a.href=id?'#/invoices/'+encodeURIComponent(id):'#/invoices';return el('div','row2',[a])};
  const firstLink=(id)=>{const a=el('a','btn primary',t('cs.sbx.first'));a.href='#/invoices/'+encodeURIComponent(id);a.id='sbx-first';const r=seeLink();r.prepend(a);return r};
  const capsP=money&&money.caps&&sb.pilot?el('p','',stw('each',{each:eur(money.caps.invoice_max_cents)})):null;
  const nearQuota=inv.quota!=null&&(inv.used||0)>=0.75*inv.quota?note(t('cs.sbx.quota_near',{used:String(inv.used||0),quota:String(inv.quota)})):null;
  ${/* Scenario packs. */""}
  const genSaid=el('div','sb-out');genSaid.setAttribute('role','status');
  const pack=pickOne(stw('pick'),'cards',['mixed','fraud_week','month_end'].map((v)=>({v,art:sheetArt(v),h:stw(v),p:stw(v+'_p')})),'mixed');
  const n=pickOne(stw('many'),'gp-n',['5','10','25'].map((v)=>({v,h:v})),'10');
  const gen=btn(t('cs.sbx.generate'),'primary','sparkles');gen.id='sb-gen';
  gen.onclick=async()=>{gen.disabled=true;genSaid.replaceChildren();
    try{let r={filed:[],not_filed:[]};await liveMake({pack:pack.value(),n:Number(n.value())},{stay:true,done:async(rs)=>{r={filed:rs.filter((x)=>x.answer).map((x)=>x.answer),not_filed:rs.filter((x)=>x.error).map((x)=>({reason:x.error.message}))};if(r.filed.length)wlMark('pack');engineStale();recount();readClaude()},go:{to:'#/invoices'}});if(!live())return;
      const held=r.filed.filter((f)=>f.invoice&&!f.invoice.payable).length;
      const first=await engineStatus().then((x)=>x&&x.practice_first,()=>null);
      genSaid.replaceChildren(note(t('cs.sbx.generated',{n:String(r.filed.length),held:String(held)}),'ok'),first?firstLink(first):seeLink(),...[filedRows(r.filed)].filter(Boolean),...(r.not_filed.length?[note(r.not_filed[0].reason,'bad')]:[]))}
    catch(e){if(!(e instanceof Expired))genSaid.replaceChildren(note(e.message,'bad'))}finally{gen.disabled=false}};
  const program=sb.pilot?(()=>{const a=el('a','btn',[ic('flag'),stw('pilot')]);a.href='#/pilot';return a})():null;
  ${/* The first thing to do first and large; what is asked for less often is folded under it. */""}
  const fold=(icon,h,p,kids)=>el('details','card fold',[el('summary','',[el('span','gp-ic',ic(icon)),el('div','',[el('b','',h),p?el('span','m',p):null]),ic('chevron-down')]),el('div','in',kids)]);
  ${/* Claude's own work beside it (./consoleWelcome.ts), read again after each pack; the way back to the first steps on top. */""}
  const cc=claudeWork();cc.el.hidden=true;const readClaude=()=>api('/v1/sandbox/claude').then((c)=>cc.set(c,(inv.used||0)>0)).catch(()=>{});readClaude();
  const board=el('div','');boardAgain=()=>tryBoard().then((b)=>{if(live())board.replaceChildren(b)}).catch(()=>{});boardAgain();const plAt=el('div','');practiceRow().then((c)=>{if(c&&live())plAt.replaceChildren(c)}).catch(()=>{});
  const steps=el('a','btn',[ic('flag'),wlw('line_h')]);steps.href='#/welcome';const closed=agClosed(ME);
  view().replaceChildren(el('div','hu-top',[coMark(ME.tenant.name,'hu-mark'),el('div','',[el('h1','',t('cs.sbx.h')),el('p','lede',t('cs.sbx.lede'))]),el('div','sb-tools',[steps,program])]),el('div','sb',[ownInvoiceCard(),board,
    el('div','sb-top',[el('section','card',[pack,el('div','sb-go',[n,gen]),genSaid]),cc.el]),
    trapCard(()=>{recount();readClaude()}),
    ${/* Its own documents come in once the agreement is on record (./pilotAgreement.ts); a test with the values of an own PDF that stays on the device (./consoleOwn.ts), and made-up ones, at any time. */""}
    closed?null:fold('file-text',stw('up_h'),null,[uploadRow({filed:async()=>{}})]),...madeUp(sb,recount,seeLink,fold),
    ${/* What there is to spend, last: nobody comes here for it, and it says so before somebody meets it. */""}
    ...(sb.pilot||nearQuota?[el('h2','',smw('l_h')),el('section','card lts',[...lt.map((x)=>x.el),capsP,nearQuota])]:[]),plAt,
]));
}
${/* The pilot sandbox (./pilot.ts): "Test money only" on every page of a sandbox company (GET /v1/me's sandbox), never hidden
   by it: under the company's name in the menu on a laptop, a line under the page's name on a phone or a closed menu. */""}
function sandboxBar(){const b=$('#sandboxbar');if(b)b.hidden=!(S&&ME&&ME.sandbox&&ME.sandbox.on)}
${/* "Your own key" (4 Dec, ./tenantKeys.ts, docs/security/byok.md): a key in the company's own AWS KMS or Cloud KMS seals
   every secret Purser keeps for it. Owners only; setting it asks for the passkey; there is no way back to Purser's key
   (revoking the key in the KMS is how it ends, and then those secrets are unreadable). */""}
async function ownKeyBox(){
  const r=await api('/v1/security/customer-key');
  const box=el('div','');box.id='own-key';
  const msg=el('div','');msg.setAttribute('role','status');
  const pname=(p)=>p==='aws-kms'?'AWS KMS':'Google Cloud KMS';
  const kids=[el('h2','sub-h',t('cs.ok.h')),el('p','',t('cs.ok.lede'))];
  if(r.mode==='platform')kids.push(el('p','sub',t('cs.ok.platform')));
  else kids.push(el('p','',t('cs.ok.state',{mode:r.mode.toUpperCase(),provider:pname(r.provider),id:r.key_id,state:t(r.state==='enforced'?'cs.ok.enforced':'cs.ok.migrating')})),el('code','cmd',r.key));
  if(r.unavailable_since)kids.push(note(t('cs.ok.unavailable',{since:stamp(r.unavailable_since)}),'bad'));
  if(r.mode==='platform'&&r.offered.length){
    const prov=el('select','field');for(const p of r.offered){const o=el('option','',pname(p));o.value=p;prov.append(o)}
    const mode=el('select','field');for(const [m,k] of [['byok','cs.ok.mode_byok'],['hyok','cs.ok.mode_hyok']]){const o=el('option','',t(k));o.value=m;mode.append(o)}
    const keyIn=el('input','field');keyIn.id='own-key-name';keyIn.placeholder='arn:aws:kms:eu-central-1:…:key/…';keyIn.maxLength=600;keyIn.spellcheck=false;
    const save=btn(t('cs.ok.save'),'primary','key-round');save.id='own-key-save';
    save.onclick=async()=>{if(!confirm(t('cs.ok.confirm')))return;save.disabled=true;
      try{await api('/v1/security/customer-key',{method:'POST',body:{mode:mode.value,provider:prov.value,key:keyIn.value.trim()}});box.replaceWith(await ownKeyBox())}
      catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
    kids.push(el('div','form-row',[fld(t('cs.ok.provider'),prov),fld(t('cs.ok.mode'),mode),fld(t('cs.ok.key'),keyIn)]),el('div','row2',[save]),note(t('cs.ok.no_way_back')));
  }else if(r.mode!=='platform'){
    const chk=btn(t('cs.ok.check'),'','shield-check');chk.id='own-key-check';
    chk.onclick=async()=>{chk.disabled=true;try{await api('/v1/security/customer-key/check',{method:'POST'});box.replaceWith(await ownKeyBox())}catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}finally{chk.disabled=false}};
    kids.push(el('div','row2',[chk]));
  }
  kids.push(msg);box.replaceChildren(...kids);return box}
${/* Security (13 Nov): "Ask again before sensitive changes" (on by default since 5 Dec; switching it asks for the passkey), and with
   the engine, a security key as a second key and the CFO's rule for high-risk payments, a policy change signed with Face ID.
   parts: what signs nothing and so may come with its screen (cloud/src/parts/split.ts): the forms of the CFO's rules, and what a confirmed change answered. */""}
async function securityCard(m,parts){
  const card=el('div','card panel set-card security');card.id='security';
  const msg=el('div','');msg.setAttribute('role','status');
  const r=await api('/v1/security/settings');
  const box=settingsToggle('step-up',!!r.step_up);
  box.onchange=async()=>{const want=box.checked;box.disabled=true;
    try{const o=await api('/v1/security/settings',{method:'POST',body:{step_up:want}});box.checked=!!o.step_up;msg.replaceChildren(o.waiting?note(wtw('set',{at:wtAt(o.waiting.starts_at)}),'info'):note(t(o.step_up?'cs.sec.step_up_on':'cs.sec.step_up_off'),'ok'));const w=o.waiting&&$('#waiting'),n=w&&await waitCard(m);if(n)w.replaceWith(n)}
    catch(e){box.checked=!want;if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}finally{box.disabled=false}};
  const kids=[settingsRow(t('cs.sec.step_up'),inLang(['Your passkey is asked again before a sensitive change.','Je passkey wordt opnieuw gevraagd vóór een gevoelige wijziging.']),box,{for:'step-up',cls:'set-sw-row'}),msg];
  ${/* How the company's files are kept (22 Dec 2026, ./sealedFilesView.ts): the state the server read, never a fixed claim. */""}
  const fr=r.files,know=[el('p','',t('cs.sec.step_up_sub'))];
  if(fr){const line=el('p','',t(fr.state==='partly'&&fr.waiting===null?'cs.fe.partly_uncounted':'cs.fe.'+fr.state,{n:fr.state==='partly'?fr.waiting:fr.unopenable}));line.id='files-at-rest';line.dataset.state=fr.state;
    const lines=[line];if(fr.state==='encrypted'||fr.state==='partly')lines.push(el('p','sub',t('cs.fe.note')));
    if(fr.state==='unopenable'||fr.state==='key_missing'){line.className='note-bad';kids.push(...lines)}else know.push(...lines)}
  ${/* Four eyes on by default (A2, 5 Dec): with one approver, a payment above the threshold waits for a second person. */""}
  if(CFG.engine)know.push(el('p','',t('cs.sec.four_eyes_default')));
  ${/* Changes an API key proposed (A4f, cloud/src/pendingChanges.ts): nothing changed yet; an owner confirms each with the
     passkey (the route asks a fresh assertion, and api() asks for it) or refuses it. */""}
  const changes=await api('/v1/changes').catch(()=>({items:[]}));
  const waiting=(changes.items||[]).filter(x=>x.status==='pending');
  if(waiting.length){
    ${/* Whom each is about, and every field of it, whole (./proposedChange.ts); what a confirmed one answers once stands under the list. */""}
    const about=await chgPeople(waiting),box2=el('div',''),once=el('div','');box2.id='pending-changes';once.setAttribute('role','status');
    const draw=()=>{box2.replaceChildren(el('h3','',t('cs.chg.title')),el('p','sub',t('cs.chg.sub')),...waiting.map(ch=>{
      const ok=btn(t('cs.chg.confirm'),'','shield-check'),no=btn(t('cs.chg.reject'),'');
      const unread=chgUnread(ch,about),line=el('div','chg-one',[el('b','',chgw(ch.route)),dl([...chgFacts(ch,about),[t('cs.chg.by'),ch.proposed_by,'mono']]),unread?note(chgw('unread'),'warn'):null,el('div','row2',unread?[no]:[ok,no])].filter(Boolean));
      const base='/v1/changes/'+encodeURIComponent(ch.id)+'/';
      ${/* Confirming signs this change's own challenge with the passkey: one assertion confirms one change. */""}
      const confirm=async()=>{const c2=await api(base+'challenge',{method:'POST',stepped:true});
        let cred;try{cred=await navigator.credentials.get({publicKey:{challenge:await signInCh(c2.challenge),rpId:CFG.rpId,userVerification:'required',timeout:60000}})}
        catch(e){throw new Error(e&&e.name==='NotAllowedError'?t('cs.stepup.cancelled'):(e&&e.message)||String(e))}
        return api(base+'confirm',{method:'POST',stepped:true,body:{challenge_id:c2.challenge_id,credential_id:b64u(cred.rawId),assertion:assertionOf(cred)}})};
      const act=async(path)=>{ok.disabled=no.disabled=true;try{if(path==='confirm')once.append(parts.answered(ch,about,await confirm()));else await api(base+path,{method:'POST'});waiting.splice(waiting.indexOf(ch),1);draw()}catch(e){ok.disabled=no.disabled=false;if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}};
      ok.onclick=()=>act('confirm');no.onclick=()=>act('reject');return line}))};
    draw();kids.push(box2,once);
  }
  if(CFG.engine){
    ${/* The security key is the approver's own second key: only who approves registers one (docs/security/roles.md). */""}
    const mayApprove=(await me()).scopes.includes('approve');
    const [add,keyMsg]=securityKeyButton();
    ${/* The CFO's rules, drawn as they stand (GET /v1/engine). Only what the person changed is filed, as one policy change; then
       the change itself is shown, and a second press asks for Face ID (./changeStep.ts). Nothing changes before that. */""}
    const eng0=await engineStatus().catch((e)=>{if(e instanceof Expired)throw e;return null}),rule=eng0&&eng0.second_key_rule,win=eng0&&eng0.cancel_window;
    ${/* Files a change: route and body, then the change where the form speaks. Who approves needs an approval key first. */""}
    const file=async(b,out,path,body,saved)=>{b.disabled=true;out.replaceChildren();
      try{const eng=await engineStatus(),may=(await me()).scopes.includes('approve');if(!eng||(may&&!eng.my_passkey))throw new Error(t('cs.sec.passkey_first'));
        changeStep(out,(await engineCall(path,{method:'POST',body})).proposal,may,saved)}
      catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{b.disabled=false}};
    const h2=(k)=>el('h2','',t(k)),keyH=h2('cs.sec.key_h');keyH.id='own-security-key';
    if(mayApprove)kids.push(settingsFold(keyH,null,[el('p','',t('cs.sec.key_lede')),el('div','row2',[add]),keyMsg]));
    kids.push(...parts.forms(file,rule,win));
  }
  ${/* The company's own key: an owner's setting (the API refuses everyone else too). */""}
  if((await me()).role==='owner'){const ok=await ownKeyBox().catch((e)=>{if(e instanceof Expired)throw e;return null});if(ok){const h=ok.querySelector('h2');kids.push(settingsFold(h,null,[ok]))}}
  kids.push(settingsFold(el('h2','',inLang(['Good to know','Goed om te weten'])),null,know));
  card.replaceChildren(...kids);
  return card;
}

${/* The CFO's rules on the Security page, drawn as they stand: when a second key is asked, and the time to cancel. A save files
   only what the person changed (file, above); what they sign is shown first (./changeStep.ts). */""}
function secRuleForms(file,rule,win){const h2=(k)=>el('h2','',t(k));
  const ruleKids=[el('p','',t('cs.sec.rule_lede'))];
  if(!rule)ruleKids.push(note(cgs('unread'),'warn'));
  else{
    const amount=el('input','field');amount.id='second-key-eur';amount.inputMode='decimal';amount.placeholder='10000.00';amount.maxLength=12;amount.value=rule['approval.second_key_eur']||'';
    ${/* Each trigger: its setting, what the form says now, and what is in force. */""}
    const trig=[{key:'approval.second_key_eur',to:()=>amount.value.trim(),was:amount.value}];
    const box=(id,key,word)=>{const b=el('input','');b.type='checkbox';b.id=id;b.checked=rule[key]==='on';const l=el('label','check',[b,' ',t(word)]);l.htmlFor=id;trig.push({key,to:()=>b.checked?'on':'off',was:rule[key]==='on'?'on':'off'});return l};
    const boxes=[box('second-key-new-payee','approval.second_key_new_payee','cs.sec.t_new_payee'),box('second-key-bank','approval.second_key_bank_changed','cs.sec.t_bank'),box('second-key-country','approval.second_key_new_country','cs.sec.t_country')];
    const ruleMsg=el('div','');ruleMsg.setAttribute('role','status');
    const save=btn(t('cs.sec.rule_save'),'primary');save.id='second-key-save';
    save.onclick=async()=>{const now=trig.filter((x)=>x.to()!==x.was).map((x)=>({x,key:x.key,to:x.to()}));
      if(!now.length){ruleMsg.replaceChildren(note(cgs('none'),'info'));return}
      if(now.some((c)=>c.key==='approval.second_key_eur'&&c.to&&!/^\d{1,9}\.\d{2}$/.test(c.to))){ruleMsg.replaceChildren(note(t('cs.sec.amount_rule'),'bad'));return}
      await file(save,ruleMsg,'/v1/engine/policy/second-key',{changes:now.map((c)=>({key:c.key,to:c.to}))},()=>{for(const c of now)c.x.was=c.to})};
    ruleKids.push(el('div','form-row',[fld(t('cs.sec.t_amount'),amount)]),...boxes,el('div','row2',[save]),ruleMsg)}
  const kids=[settingsFold(h2('cs.sec.rule_h'),null,[...ruleKids,el('p','',t('cs.sec.tested'))])];
  ${/* 30 Nov (layer 4): the cancel window (approval.cooldown_minutes, off by default), a policy change shown and signed the same way. */""}
  const winKids=[el('p','',t('cs.sec.window_lede'))];
  if(!win)winKids.push(note(cgs('unread'),'warn'));
  else{
    let was=win.minutes;const pick=el('select','field');pick.id='cancel-window';
    for(const m of [...new Set([0,5,10,15,30,was])].sort((a,b)=>a-b)){const op=el('option','',m?t('cs.sec.window_min',{n:m}):t('cs.sec.window_off'));op.value=String(m);op.selected=m===was;pick.append(op)}
    const winMsg=el('div','');winMsg.setAttribute('role','status');
    const winSave=btn(t('cs.sec.rule_save'),'primary');winSave.id='cancel-window-save';
    winSave.onclick=async()=>{const to=Number(pick.value);if(to===was){winMsg.replaceChildren(note(cgs('none'),'info'));return}
      await file(winSave,winMsg,'/v1/engine/policy/cooldown',{minutes:to},()=>{was=to})};
    winKids.push(el('div','form-row',[fld(t('cs.sec.window_label'),pick)]),el('div','row2',[winSave]),winMsg)}
  kids.push(settingsFold(h2('cs.sec.window_h'),!win?null:win.minutes?t('cs.sec.window_min',{n:win.minutes}):t('cs.sec.window_off'),winKids));
  return kids}

${/* The signed webhook (GET, POST and DELETE /v1/webhook, cloud/src/monitor.ts): an owner's own https address. Purser
   POSTs its business events and alerts there, signed (x-purser-signature); the secret is shown once. Only its host is
   shown here. 21 Nov: "Your connections" listed it with no way to set it in the console. */""}
async function webhookCard(){
  const card=el('div','card panel hook');card.id='webhook';const body=el('div','');const out=el('div','');out.setAttribute('role','status');
  async function draw(){
    const h=await api('/v1/webhook');
    const url=el('input','field');url.type='url';url.maxLength=500;url.autocomplete='off';url.placeholder='https://…';url.id='hook-url';
    const save=btn(h.url?t('cs.hook.replace'):t('cs.hook.save'),'primary','zap');save.id='hook-save';
    save.onclick=async()=>{const v=url.value.trim();if(!v)return;save.disabled=true;
      try{const r=await api('/v1/webhook',{method:'POST',body:{url:v}});await draw();out.replaceChildren(el('div','once',[el('b','',t('cs.shown_once')),' '+t('cs.hook.secret'),el('code','cmd',r.secret)]))}
      catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
    let host='';try{host=h.url?new URL(h.url).host:''}catch(e){host=''}
    const st=!h.url?['',t('cs.hook.st.none')]:h.disabled_at?['warn',t('cs.hook.st.off')]:['ok',t('cs.hook.st.on')];
    const acts=[];
    if(h.url){const rm=btn(t('cs.remove'),'danger','x');rm.onclick=async()=>{rm.disabled=true;try{await api('/v1/webhook',{method:'DELETE'});out.replaceChildren();await draw()}catch(e){if(!(e instanceof Expired)){rm.disabled=false;out.replaceChildren(note(e.message,'bad'))}}};acts.push(el('div','',[rm]))}
    body.replaceChildren(el('p','',[el('span','pill'+(st[0]?' '+st[0]:''),st[1]),host?el('span','mono',' · '+host):null,h.last_status?el('span','sub',' · '+t('cs.hook.last',{status:String(h.last_status)})):null]),
      el('div','form-row',[fld(t('cs.hook.url'),url),el('div','',[save]),...acts]));
    url.setAttribute('aria-label',t('cs.hook.url'));
  }
  card.replaceChildren(el('h2','',t('cs.hook.title')),el('p','',t('cs.hook.lede')),body,out,note(t('cs.hook.keeps')));
  try{await draw()}catch(e){if(!(e instanceof Expired))body.replaceChildren(note(e.message,'bad'))}
  return card;
}

${/* Slack and Teams (cloud/src/chatHooks.ts): the company's own incoming-webhook URL per product, pasted by an owner, and
   a test post. Purser posts its three business events there (cloud/src/connections.ts); a message links here, never approves. */""}
async function chatCard(){
  const card=el('div','card panel chat');card.id='chat';
  const rows=el('div','');const out=el('div','');
  async function draw(){
    const r=await api('/v1/chat-hooks');
    const kids=[];
    for(const p of ['slack','teams']){const h=r.hooks[p];
      const val=el('input','field');val.id='chat-'+p;val.type='url';val.maxLength=500;val.autocomplete='off';val.placeholder=t('cs.chat.ph.'+p);
      const save=btn(h?t('cs.chat.replace'):t('cs.chat.save'),'primary','scan-face');
      save.onclick=async()=>{if(!val.value.trim())return;save.disabled=true;try{await api('/v1/chat-hooks/'+p,{method:'POST',body:{url:val.value.trim()}});out.replaceChildren(note(t('cs.chat.saved'),'ok'));await draw()}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{save.disabled=false}};
      ${/* 22 Dec 2026: the name first, then its state ("Slack: not set"). */""}
      const line=[el('b','',t('cs.chat.name.'+p)+':'),' ',el('span','pill'+(h?(h.status==='on'?' ok':' warn'):''),h?tk('cs.chat.st.'+h.status,h.status):t('cs.chat.st.none')),h?el('span','mono',' · '+h.host):null];
      const acts=[];
      if(h){const test=btn(t('cs.chat.test'),'','zap');test.onclick=async()=>{test.disabled=true;try{const o=await api('/v1/chat-hooks/'+p+'/test',{method:'POST'});out.replaceChildren(note(o.delivered?t('cs.chat.test_ok'):t('cs.chat.test_failed',{status:o.status}),o.delivered?'ok':'bad'));await draw()}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'))}finally{test.disabled=false}};
        const rm=btn(t('cs.remove'),'danger','x');rm.onclick=async()=>{rm.disabled=true;try{await api('/v1/chat-hooks/'+p,{method:'DELETE'});out.replaceChildren();await draw()}catch(e){if(!(e instanceof Expired)){rm.disabled=false;out.replaceChildren(note(e.message,'bad'))}}};acts.push(test,rm)}
      kids.push(el('p','',line),el('div','form-row',[fld(t('cs.chat.url'),val),el('div','',[save]),...acts.map(a=>el('div','',[a]))]));
    }
    rows.replaceChildren(...kids);
  }
  card.replaceChildren(el('h2','',t('cs.chat.title')),el('p','',t('cs.chat.lede')),rows,out,note(t('cs.chat.keeps')));
  try{await draw()}catch(e){if(!(e instanceof Expired))rows.replaceChildren(note(e.message,'bad'))}
  return card;
}

${/* Sign-in accounts (cloud/src/oidc.ts): the signed-in person links their own Google, Microsoft, GitHub or Apple account (a fresh
   passkey check), or unlinks it. A linked account signs them in to read only; settings and approving need the passkey. */""}
async function identitiesCard(m){
  const r=await api('/v1/me/identities');
  if(!r.offered.length&&!r.linked.length)return null;
  const card=el('div','card panel set-card');card.id='identities';const out=el('div','');const kids=[settingsRow(t('cs.oidc.title'),t('cs.oidc.lede'),null,{cls:'set-lead'})];
  for(const p of r.offered){const l=r.linked.find(x=>x.provider===p);
    let act;
    if(l){act=btn(t('cs.oidc.unlink'),'danger','x');act.onclick=async()=>{act.disabled=true;try{await api('/v1/me/identities/'+p,{method:'DELETE'});go('#/settings');route()}catch(e){if(!(e instanceof Expired)){out.replaceChildren(note(e.message,'bad'));act.disabled=false}}}}
    else{act=btn(t('cs.oidc.link'),'','scan-face');act.onclick=async()=>{act.disabled=true;try{const o=await api('/v1/me/identities/'+p+'/start',{method:'POST'});oidcPending({purpose:'link',provider:p,browser_secret:o.browser_secret});location.assign(o.url)}catch(e){if(!(e instanceof Expired))out.replaceChildren(note(e.message,'bad'));act.disabled=false}}}
    kids.push(settingsRow(provName(p),l&&(l.email||l.account)?String(l.email||l.account):null,[el('span','pill'+(l?' ok':''),l?t('cs.oidc.st.linked'):t('cs.oidc.st.not_linked')),act]))}
  if(idNote){out.replaceChildren(note(idNote[0],idNote[1]));idNote=null}
  card.replaceChildren(...kids,out);return card;
}

${/* A user agent in words ("Chrome on macOS"); the raw string stays in the title. Unknown parts keep the raw string. */""}
function uaWords(u){u=String(u||'');const b=/Edg\//.test(u)?'Edge':/Firefox\//.test(u)?'Firefox':/(Chrome|CriOS)\//.test(u)?'Chrome':/Safari\//.test(u)?'Safari':'';
  const o=/iPhone|iPad/.test(u)?'iOS':/Android/.test(u)?'Android':/Mac OS X/.test(u)?'macOS':/Windows/.test(u)?'Windows':/Linux/.test(u)?'Linux':'';
  return b&&o?t('cs.ses.on',{browser:b,os:o}):u.slice(0,80)}
${/* Where the person is signed in (ASVS V3.3.4; cloud/src/sessions.ts): each passkey or Google, Microsoft, GitHub or Apple
   session, ended one by one. */""}
async function sessionsCard(){
  const card=el('div','card panel set-card');card.id='sessions';const msg=el('div','');msg.setAttribute('role','status');
  async function draw(){
    const r=await api('/v1/sessions');const list=[];
    for(const s of r.items){const end=btn(t('cs.ses.end'),'');end.disabled=!!s.current;
      end.onclick=async()=>{end.disabled=true;try{await api('/v1/sessions/'+encodeURIComponent(s.id),{method:'DELETE'});await draw();msg.replaceChildren(note(t('cs.ses.ended'),'ok'))}catch(e){end.disabled=false;if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}};
      const ua=el('span','',(s.current?t('cs.ses.this')+' · ':'')+uaWords(s.user_agent)+' · '+s.ip+' · '+stamp(s.created_at));ua.title=String(s.user_agent||'');
      list.push(settingsRow(ua,null,end,{cls:s.current?'set-cur':''}))}
    ${/* Every session but this one, ended one by one: what a person does when someone else acted as them. */""}
    const rest=r.items.filter((s)=>!s.current),all=rest.length?btn(t('cs.stop.others'),'','log-out'):null;
    if(all){all.id='sessions-others';all.onclick=async()=>{all.disabled=true;try{for(const s of rest)await api('/v1/sessions/'+encodeURIComponent(s.id),{method:'DELETE'});await draw();msg.replaceChildren(note(t('cs.ses.others_done'),'ok'))}catch(e){all.disabled=false;if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}}}
    card.replaceChildren(settingsRow(t('cs.ses.title'),t('cs.ses.lede'),all,{cls:'set-lead'}),...list,msg)}
  await draw();return card}

${/* Close and offboard (cloud/src/offboardingView.ts): the steps POST /v1/offboarding asks for, an owner's passkey session only.
   The export: POST /v1/export/staged, then its manifest and every part by their signed links (this origin, no key),
   each part checked against the SHA-256 the manifest gives, saved to this device as one file. Fetching the manifest is
   what the API records as the download. A company has one open export a day: when one is open already, the API's
   refusal names it, and its state (GET /v1/export/staged/{id}) gives a fresh link to download it again. */""}
const thisOrigin=(u)=>{const x=new URL(u,location.href);return x.pathname+x.search};
const hexOf=(buf)=>Array.from(new Uint8Array(buf),(b)=>b.toString(16).padStart(2,'0')).join('');
async function signedGet(u){const r=await fetch(thisOrigin(u));const bytes=await r.arrayBuffer();
  if(!r.ok){let j={};try{j=JSON.parse(new TextDecoder().decode(bytes))}catch(e){}throw new Error(j.error||r.statusText)}return bytes}
async function exportForOffboarding(){
  let x,reused=false;
  try{x=await api('/v1/export/staged',{method:'POST'})}
  catch(e){const open=e&&e.code==='conflict'&&/\((x_[A-Za-z0-9]+):/.exec(e.message||'');if(!open)throw e;
    x=await api('/v1/export/staged/'+encodeURIComponent(open[1]));if(x.status!=='ready'||!x.manifest_url)throw e;reused=true}
  const mbytes=await signedGet(x.manifest_url);const manifest=JSON.parse(new TextDecoder().decode(mbytes));
  const parts={};
  for(const p of manifest.parts||[]){const name=p.table+'-'+p.n;const b=await signedGet(p.url);
    if(hexOf(await crypto.subtle.digest('SHA-256',b))!==p.sha256)throw new Error(t('cs.off.part_bad',{part:name}));
    parts[name]=JSON.parse(new TextDecoder().decode(b))}
  for(const p of manifest.parts||[]){delete p.url;delete p.link}
  saveFile(new Blob([JSON.stringify({format:manifest.format,export_id:x.id,manifest,parts})],{type:'application/json'}),'purser-export-'+x.id+'.json');
  return {id:x.id,parts:(manifest.parts||[]).length,bytes:x.bytes,expires_at:x.expires_at,reused}}
const OFF_ACTS={
  exportNow:exportForOffboarding,
  ${/* Always a fresh check here (the route asks whatever the company's setting): the step-up token lasts five minutes. */""}
  passkey:async()=>{await stepUp();return {until:new Date(S.up.exp).toISOString()}},
  offboard:(confirm,exportId,archiveYears)=>api('/v1/offboarding',{method:'POST',body:{confirm,export_id:exportId,...(archiveYears?{archive_years:archiveYears}:{})}}),
  quiet:(e)=>e instanceof Expired,
  ${/* Offboarding ended every session, this one too: the page forgets it and shows the result signed out. */""}
  signedOut:()=>{forget();S=null;ME=null;shell()},
};
function offboardingCard(m){
  const kids=offboardingViewOf(m,t,el,btn,OFF_ACTS,{stamp,day});
  if(!kids)return null;
  const card=el('div','card panel offboarding');card.id='offboarding';card.replaceChildren(...kids);return card}

async function settingsView(q){
  const live=running();title(t('cs.nav.settings'));
  const m=await me();
  ${/* Before the first passkey (./consoleWelcome.ts lookAround) most of these ask for it, and the whole page failed on the first
     that did (27 Dec 2026). What is this person's own and this browser's stands here; the rest says what opens it. */""}
  if(S.via==='starter'){const more=keyCard();
    view().replaceChildren(head(t('cs.nav.settings')),settingsPage(settingsOf({profile:youCard(m),reading:readingCard(),'sign-out':dangerCard(m)},m)),more);if(q&&q.get('at')&&!document.getElementById(q.get('at')))more.scrollIntoView({block:'center'});else settingsLand(q);return}
  const owner=m.scopes.includes('admin');
  ${/* The cards that ask the server ask it together, and each is waited for in its place below (docs/portal-speed.md): one
     after another, this page waited nine times for the line. A card nobody waits for any more fails without a word. */""}
  const ask=(on,card)=>{if(!on)return null;const p=(async()=>card())();p.catch(()=>{});return p},mineToo=m.kind==='session'&&!m.demo;
  const asked={ids:ask(mineToo,()=>identitiesCard(m)),sessions:ask(mineToo,()=>sessionsCard()),policy:ask(true,()=>policyCard()),notify:ask(true,()=>notifyCard(m)),ownBank:ask(true,()=>ownAccountCard(m)),cont:ask(true,()=>continuityCard()),kt:ask(true,()=>logsOn(m)),security:ask(owner&&mineToo,()=>securityCard(m,{forms:secRuleForms,answered:chgDone})),menu:ask(owner&&!m.demo,()=>menuPagesCard())};
  ${/* The pages' language: an owner sets the company's; a signed-in person may choose their own (or follow the company).
     Each is a row with its label right before its select: the company's under Company details, one's own under Profile. */""}
  const langSel=(opts,value,id)=>{const s=el('select','field');s.id=id;for(const [v,l] of opts){const o=el('option','',l);o.value=v;if(v===value)o.selected=true;s.append(o)}return s};
  const langNames=[['nl','Nederlands'],['en','English']];
  const langCoMsg=el('div','');langCoMsg.setAttribute('role','status');const langMeMsg=el('div','');langMeMsg.setAttribute('role','status');
  let langCo=null,langMe=null;
  if(owner){const c=langSel(langNames,m.tenant.language||'nl','set-lang-co');c.onchange=async()=>{try{await api('/v1/company',{method:'POST',body:{language:c.value}});ME=null;langCoMsg.replaceChildren(note(t('cs.language_saved'),'ok'));if(!m.user||!m.user.language)useLanguage(c.value)}catch(e){if(!(e instanceof Expired))langCoMsg.replaceChildren(note(e.message,'bad'))}};langCo=settingsRow(t('cs.language_company'),t('cs.set.lang_company_d'),c,{for:c.id,id:'company-language'})}
  if(m.kind==='session'&&m.user){const p=langSel([['',t('cs.language_follow')],...langNames],m.user.language||'','set-lang-me');p.onchange=async()=>{try{const r=await api('/v1/me/language',{method:'POST',body:{language:p.value||null}});ME=null;langMeMsg.replaceChildren(note(t('cs.language_saved'),'ok'));useLanguage(r.language||m.tenant.language||'en')}catch(e){if(!(e instanceof Expired))langMeMsg.replaceChildren(note(e.message,'bad'))}};langMe=settingsRow(t('cs.language_mine'),t('cs.set.lang_mine_d'),p,{for:p.id,id:'my-language'})}
  ${/* Gmail's forwarding confirmation code, when one reached the company's address (docs/integrations/email-forwarding.md). */""}
  let fwd=null;if(m.inbox&&m.scopes.includes('admin')){try{const f=await api('/v1/mail/forwarding-confirmations');if(f.items.length)fwd=note(t('cs.inbox.gmail_code',{code:f.items[0].code,gmail:f.items[0].gmail}),'ok')}catch(e){if(e instanceof Expired)throw e}}
  const held=m.sandbox&&m.sandbox.pilot?ppWaiting(await ppUsage()):null;
  const company=settingsCard([settingsRow(t('cs.name'),null,el('span','set-val',m.tenant.name)),settingsRow(t('cs.address'),null,el('span','set-val mono',m.tenant.slug)),
    settingsRow(t('cs.inbox'),m.inbox?agClosed(m)?agGate(m,'g_mail'):t('cs.inbox.forward'):null,el('span','set-val mono',m.inbox||t('cs.not_routed')),{id:'invoice-address'}),ownReadRow(m),held,fwd,langCo,langCoMsg]);
  const ids=m.kind==='session'&&!m.demo?await asked.ids.catch(()=>null):null;
  const sessions=m.kind==='session'&&!m.demo?await asked.sessions.catch(()=>null):null;
  ${/* 21 Nov (the owner): Connections has its own tab, so Settings no longer repeats it. Settings holds you, the company,
     the approval policy in short, notifications, API and MCP access, then people and keys, and the danger zone.
     20 Dec (the owner: "veel strakker"): the same cards, arranged by ./consoleSettings.ts: a sub-navigation with a search,
     sections in four groups (You, Company, Safety, Advanced), simple settings as rows. Who sees and may change what is
     as before: each card decides, and the API checks again. */""}
  const [policy,notify]=await Promise.all([asked.policy.catch((e)=>{if(e instanceof Expired)throw e;return null}),asked.notify.catch((e)=>{if(e instanceof Expired)throw e;return null})]);
  const you=youCard(m),access=accessCard(m),fb=feedbackCard(m),danger=dangerCard(m);
  if(you&&langMe)you.append(langMe,langMeMsg);
  const ownBank=await asked.ownBank;
  const estop=await stopSoon();
  ${/* If a passkey or a person is lost (./continuityView.ts): the continuity check, one's own approval keys, the veto, recoveries. */""}
  const cont=await asked.cont.catch((e)=>{if(e instanceof Expired)throw e;return null});
  ${/* The keys that can approve for you stand on the page of the two logs, checked on this device (./approvalLogView.ts). */""}
  const kt=(await asked.kt.catch((e)=>{if(e instanceof Expired)throw e;return false}))?el('div','card panel',[el('h2','',t('cs.kt.title')),(()=>{const a=el('a','btn',t('cs.al.open'));a.href='#/approval-log';return a})()]):null;
  ${/* The approver's own security key: its own card for a CFO, inside Security for an owner (securityCard). */""}
  if(!live())return;
  const cards={profile:you,reading:readingCard(),identities:ids,'security-key':null,continuity:cont,keylog:kt,sessions,'company-details':company,'own-bank':ownBank,policy,access,estop,waiting:await waitCard(m),laptops:laptopsCard(m),'security-settings':securitySettingsCard(m),encrypted:encryptedCard(),'shadow-mode':shadowCard(),'negotiation-agent':betaCard(),feedback:fb,'sign-out':danger};
  if(!owner){if(CFG.engine&&m.kind==='session'&&m.scopes.includes('approve'))cards['security-key']=securityKeyCard();cards['owner-only']=note(t('cs.only_owner',{name:m.tenant.name}));
    view().replaceChildren(head(t('cs.nav.settings')),settingsPage(settingsOf(cards,m)));settingsLand(q);return}
  const people=el('div','card panel');people.id='people';const keys=el('div','card panel');keys.id='keys';const dataCard=el('div','card panel');dataCard.id='data';
  const security=mineToo?await asked.security:null;
  ${/* Purser Security's command centre (./securityCentreView.ts): a signed-in owner's link to #/security. */""}
  const centre=securityCentreCard(m);
  ${/* Which pages the menu shows (./consolePages.ts): an owner's choice; the demo company keeps its menu. */""}
  const menuCard=m.demo?null:await asked.menu.catch((e)=>{if(e instanceof Expired)throw e;return null});if(!live())return;
  Object.assign(cards,{notify,people,keys,'menu-pages':menuCard,security,'security-events':securityEventsCard(m),'security-centre':centre,data:dataCard,offboarding:offboardingCard(m)});
  view().replaceChildren(head(t('cs.nav.settings'),t('cs.settings_lede')),settingsPage(settingsOf(cards,m)));
  const invites=el('div','');
  async function invite(p){
    invites.replaceChildren(inviteBox(p,await api('/v1/users/'+encodeURIComponent(p.id)+'/enrolment',{method:'POST'})));
    invites.dataset.for=p.id;invites.scrollIntoView({block:'nearest'});
  }
  ${/* A person's passkeys, each removable by an owner (red team round 5: a passkey planted with a leaked starter key was
     invisible). Removing one ends that person's sessions; the company's last owner passkey cannot go. */""}
  const keysOf=el('div','');keysOf.id='passkeys';
  async function passkeys(p){
    const r=await api('/v1/users/'+encodeURIComponent(p.id)+'/passkeys');
    const list=el('ul','plain');
    for(const k of r.items){const rm=btn(t('cs.remove'),'danger','x');
      rm.onclick=async()=>{if(!confirm(t('cs.remove_passkey_q',{name:p.display_name})))return;rm.disabled=true;
        ${/* The person's API keys end with it, unless the owner says of one that it is really theirs: asked by name, no is the safe answer. */""}
        try{const mine=[];for(let cur='';;){const l=await api('/v1/keys?limit=200'+(cur?'&cursor='+encodeURIComponent(cur):''));mine.push(...l.items.filter((x)=>(x.created_by_user===p.id||x.created_by===p.id)&&!x.revoked_at&&x.expires_at>new Date().toISOString()));cur=l.next_cursor;if(!cur)break}
          ${/* Whoever had the passkey may have made hundreds: past ten it is one question, all of them or none. */""}
          const many=mine.length>10;if(many&&!confirm(t('cs.many_keys_q',{n:mine.length,name:p.display_name}))){rm.disabled=false;return}
          const keep=new Set((many?[]:mine).filter((x)=>confirm(t('cs.keep_key_q',{key:data('key',x.name),when:stamp(x.created_at),name:p.display_name}))).map((x)=>x.id));
          for(let n=-1;n!==keep.size;){n=keep.size;for(const x of mine)if(x.parent_key&&mine.some((y)=>y.id===x.parent_key)&&!keep.has(x.parent_key))keep.delete(x.id)}
          await api('/v1/users/'+encodeURIComponent(p.id)+'/passkeys/'+encodeURIComponent(k.credential_id)+(keep.size?'?keep_keys='+[...keep].map(encodeURIComponent).join(','):''),{method:'DELETE'}).then(async(d)=>{await drawKeys();await passkeys(p);const said=keysEnded(d);if(said)keysOf.append(note(said,'warn'))})}catch(e){if(!(e instanceof Expired)){rm.disabled=false;keysOf.append(note(e.message,'bad'))}}};
      list.append(el('li','',[el('span','mono',k.credential_id.slice(0,10)+'…'),' '+t('cs.enrolled',{when:stamp(k.created_at)})+' ',rm]))}
    ${/* The Google, Microsoft, GitHub and Apple accounts that sign in as this person: one that is not theirs goes here. */""}
    const accts=el('ul','plain');
    for(const pr of p.linked_accounts||[]){const rm=btn(t('cs.remove'),'danger','x');
      rm.onclick=async()=>{if(!confirm(t('cs.remove_account_q',{name:p.display_name,provider:provName(pr)})))return;rm.disabled=true;
        try{await api('/v1/users/'+encodeURIComponent(p.id)+'/identities/'+pr,{method:'DELETE'});p.linked_accounts=p.linked_accounts.filter((x)=>x!==pr);await passkeys(p)}catch(e){if(!(e instanceof Expired)){rm.disabled=false;keysOf.append(note(e.message,'bad'))}}};
      accts.append(el('li','',[el('span','',provName(pr)),' ',rm]))}
    keysOf.replaceChildren(el('div','once',[el('b','',t('cs.passkeys_of',{name:p.display_name})),r.items.length?list:el('p','',t('cs.no_passkey_yet')),...(accts.childElementCount?[el('b','',t('cs.accounts_of',{name:p.display_name})),accts]:[])]));
    keysOf.scrollIntoView({block:'nearest'});
  }
  async function drawPeople(){
    const u=await api('/v1/users?limit=200'),mayBox=el('div','');mayBox.setAttribute('role','status');
    const tbl=el('table','table ppl',[el('thead','',[el('tr','',[el('th','',t('cs.person')),el('th','',t('cs.role')),el('th','',t('cs.last_sign_in')),el('th','',t('cs.status')),el('th','',el('span','vh',evw('acts')))])])]);const tb=el('tbody','');
    ${/* A person's lifecycle (cloud/src/people.ts): deactivate or reactivate, and the role; each asks for the owner's
       passkey (api() runs the step-up when the server asks for it), and the table is drawn again from the server.
       What becomes of the role shown and of an open invite: ./consolePeople.ts.
       Whose role is being changed: a refusal is said in that box, with the name. */""}
    let roleAt=null;const inBox=async(box,name,go)=>{roleAt={box,name};await go();roleAt=null};
    const change=peopleActs({api,draw:drawPeople,say:(w)=>{const r=roleAt;roleAt=null;if(r)r.box.replaceChildren(note(r.name+': '+w,'bad'));else people.append(note(w,'bad'))},shown:()=>invites.dataset.for||'',clear:()=>{delete invites.dataset.for;invites.replaceChildren()},invite,after:(r,p)=>{
      ${/* Who still hears of payments after someone left: a phone or a chat names no person, so the owner looks. */""}
      if(r&&r.waits_until){people.append(note(t('cs.eng.cfo_leaves',{name:p.display_name,at:myAt(r.waits_until)}),'warn'));if(r.cfo_told[0]!=='s')people.append(note(t('cs.eng.cfo_untold',{name:p.display_name}),'warn'))}
      if(r&&r.alert_targets_left){const left=r.alert_targets_left;if(left.length)people.append(note(t('cs.leaver_hears',{list:left.map((x)=>x.to).join(', ')}),'warn'));else if(r.alert_targets_removed)people.append(note(t('cs.leaver_none'),'warn'))}
      const named=[...((r&&r.key_names_to_check)||[]),...((r&&r.changes_to_check)||[])];if(named.length)people.append(note(t('cs.erase_left',{ids:named.join(', ')}),'warn'));people.append(...copiesLink(r,t,el,p.display_name))}});
    for(const p of u.items){const acts=el('td','r acts');const off=!!p.deactivated_at;
      const st=p.erased_at?null:off?'deactivated':p.passkeys>0||(p.linked_accounts||[]).length?'active':'invited';
      if(!p.erased_at){const tog=btn(t(off?'cs.reactivate':'cs.deactivate'),off?'':'danger',off?'circle-check':'ban');
        tog.onclick=async()=>{if(!off&&!confirm(t('cs.deactivate_q',{name:p.display_name})))return;await change.act(tog,p,'/v1/users/'+encodeURIComponent(p.id)+(off?'/reactivate':'/deactivate'),{})};
        acts.append(tog,' ')}
      if(!p.erased_at&&!off){const inv=btn(t('cs.invite'),'','key-round');inv.onclick=async()=>{inv.disabled=true;try{await invite(p)}catch(e){if(!(e instanceof Expired))people.append(note(e.message,'bad'))}finally{inv.disabled=false}};
        const er=btn(t('cs.erase'),'danger','x');er.onclick=async()=>{const typed=prompt(t('cs.erase_prompt',{name:p.display_name}));if(typed===null)return;if(typed.trim()!==p.display_name){people.append(note(t('cs.name_mismatch'),'bad'));return}
          await change.act(er,p,'/v1/users/'+encodeURIComponent(p.id)+'/erase')};
        const pks=btn(t('cs.passkeys'),'','scan-face');pks.onclick=async()=>{pks.disabled=true;try{await passkeys(p)}catch(e){if(!(e instanceof Expired))people.append(note(e.message,'bad'))}finally{pks.disabled=false}};
        acts.append(inv,' ',pks,' ',er)}
      if(m.kind==='session'&&m.role==='owner'&&!m.demo&&!m.via)acts.append(' ',gvPersonData(p,p.erased_at?t('cs.erased'):p.display_name,people));
      let roleCell=el('span','pill'+(p.role==='owner'?' warn':''),tk('cs.role.'+p.role,p.role));
      if(!p.erased_at&&!off){const rs=el('select','field');rs.setAttribute('aria-label',t('cs.role')+': '+p.display_name);
        for(const r of ['owner','cfo','accountant','clerk','viewer']){const o=el('option','',tk('cs.role.'+r,r));o.value=r;o.selected=r===p.role;rs.append(o)}
        ${/* What the role may do is shown first (./consoleMay.ts); the button under it changes it. */""}
        rs.onchange=()=>{const to=rs.value;if(to===p.role){mayBox.replaceChildren();return}return myRole(p,to,mayBox,()=>inBox(mayBox,p.display_name,()=>change.role(rs,p,true)),()=>{rs.value=p.role})};roleCell=rs}
      tb.append(el('tr','',[el('td','pn',[p.erased_at?null:av(p.display_name),el('b','',p.erased_at?t('cs.erased'):p.display_name),p.email?el('span','sub',' '+p.email):null]),el('td','',[roleCell]),
        el('td','num',p.erased_at?'':p.last_sign_in_at?stamp(p.last_sign_in_at):t('cs.never')),el('td','',st?[el('span','pill'+(st==='deactivated'||st==='invited'?' warn':''),t('cs.pstatus.'+st))]:''),acts]))}
    tbl.append(tb);
    ${/* The access review (GET /v1/access-review.csv): a download, so the passkey is asked first (a raw answer is not retried). */""}
    const review=btn(t('cs.access_review'),'','download');review.onclick=async()=>{review.disabled=true;try{if(!(S.up&&S.up.exp>Date.now()))await stepUp();const r=await api('/v1/access-review.csv',{raw:true});saveFile(await r.blob(),'purser-access-review.csv')}catch(e){if(!(e instanceof Expired))people.append(note(e.message,'bad'))}finally{review.disabled=false}};
    const name=el('input','field');name.placeholder=t('cs.name');const role=el('select','field');for(const r of ['cfo','accountant','clerk','viewer','owner']){const o=el('option','',tk('cs.role.'+r,r));o.value=r;role.append(o)}
    const add=btn(t('cs.add_invite'),'primary');add.onclick=async()=>{const n=name.value.trim();if(!n)return;add.disabled=true;try{const u=await api('/v1/users',{method:'POST',body:{display_name:n,role:role.value}});await drawPeople();await invite({id:u.id,display_name:n})}catch(e){if(!(e instanceof Expired))people.append(note(e.message,'bad'))}finally{add.disabled=false}};
    people.replaceChildren(el('h2','',t('cs.people')),el('div','scroll',tbl),mayBox,el('div','form-row',[fld(t('cs.name'),name),fld(t('cs.role'),role),el('div','',[add])]),
      note(t('cs.people_note')),el('div','row2',[review]),el('p','sub',t('cs.access_review_note')),invites,keysOf);
    return u.items;
  }
  async function drawKeys(){
    const k=await api('/v1/keys?limit=200');
    const tbl=el('table','table',[el('thead','',[el('tr','',[el('th','',t('cs.key')),el('th','',t('cs.may')),el('th','',t('cs.expires')),el('th','',el('span','vh',evw('acts')))])])]);const tb=el('tbody','');
    for(const x of k.items.filter(y=>!/^claude/.test(y.purpose||''))){const live=!x.revoked_at&&x.expires_at>new Date().toISOString();const acts=el('td','r acts');
      if(live){const rv=btn(t('cs.revoke'),'danger','x');rv.onclick=async()=>{if(!confirm(t('cs.revoke_confirm',{name:data('key',x.name)})))return;try{await api('/v1/keys/'+encodeURIComponent(x.id),{method:'DELETE'});await drawKeys()}catch(e){if(!(e instanceof Expired))keys.append(note(e.message,'bad'))}};acts.append(rv)}
      tb.append(el('tr','',[el('td','',[el('b','',data('key',x.name)),el('span','sub',' '+x.id)]),el('td','',String(x.scopes||'').split(/[ ,]+/).filter(Boolean).map(sc=>tk('cs.scope.'+sc,sc)).join(', ')),el('td','',live?day(x.expires_at):[el('span','pill bad',x.revoked_at?t('cs.revoked'):t('cs.expired'))]),acts]))}
    tbl.append(tb);
    const name=el('input','field');name.placeholder=t('cs.key_placeholder');const scope=el('select','field');for(const [v,l] of [['read',t('cs.scope.read')],['sync',t('cs.scope.sync')],['read sync',t('cs.scope.read_sync')],['read propose',t('cs.scope.read_propose')]]){const o=el('option','',l);o.value=v;scope.append(o)}
    const days=el('input','field');days.type='number';days.min='1';days.max='365';days.value='90';
    const out=el('div','');
    const mk=btn(t('cs.make_key'),'primary','key-round');mk.onclick=async()=>{if(!name.value.trim())return;mk.disabled=true;try{const r=await api('/v1/keys',{method:'POST',body:{name:name.value.trim(),scopes:scope.value.split(' '),expires_in_days:Math.max(1,Math.min(365,Number(days.value)||90))}});
        await drawKeys();keys.append(el('div','once',[el('b','',t('cs.shown_once')),t('cs.copy_now'),el('code','cmd',r.api_key)]))}catch(e){if(!(e instanceof Expired))keys.append(note(e.message,'bad'))}finally{mk.disabled=false}};
    keys.replaceChildren(el('h2','',t('cs.api_keys')),el('div','scroll',tbl),el('div','form-row',[fld(t('cs.name'),name),fld(t('cs.may'),scope),fld(t('cs.days'),days),el('div','',[mk])]),out,
      note(t('cs.keys_note')));
  }
  const exp=btn(t('cs.download_all'),'','download');exp.onclick=()=>download('/v1/export','purser-cloud-export.json').catch(e=>{if(!(e instanceof Expired))dataCard.append(note(e.message,'bad'))});
  dataCard.classList.add('set-card');dataCard.replaceChildren(settingsRow(t('cs.your_data'),t('cs.data_lede',{name:m.tenant.name}),exp));
  await Promise.all([drawPeople(),drawKeys()]);
  settingsLand(q);
}


// --- Connections (21 Nov): its own page. The catalogue as cards (cloud/src/connectionsView.ts), each with where it
${/* stands for this company and a button only where the console really connects it; below them the cards that do the
   connecting: your AI (MCP), the signed webhook, Slack and Teams, approval alerts, accounts by OAuth (when the cloud
   offers them), Moneybird on the runner, and the company's own Airwallex account (when the cloud offers it). */""}
const scrollToAt=(q)=>{const at=q&&q.get&&q.get('at');if(!at||!/^[a-z-]{1,30}$/.test(at))return;const n=document.getElementById(at);if(n){n.scrollIntoView({block:'start'});n.classList.add('flash');setTimeout(()=>n.classList.remove('flash'),1600)}};
${/* 22 Dec 2026 (the owner: the overview fits two screens): each form opens from its own row, in its own view
   (#/connections/<form>, a link back on top); the overview holds none. An old link to a form (?at=) lands on it. */""}
${/* A day in words. Its own, small: the one other screens share would bring their file along. */""}
const cxDay=(d)=>new Intl.DateTimeFormat(NL?'nl-NL':'en-GB',{day:'numeric',month:'long',year:'numeric'}).format(new Date(d));
const CX_FORMS=['claude','webhook','chat','alerts','connect','integrations','awx','own-bank'];
async function connectionsView(q,one){const onPage=running();
  const at0=q&&q.get&&q.get('at');
  if(!one&&CX_FORMS.includes(at0)){history.replaceState(null,'','#/connections/'+at0);one=at0}
  if(one&&!CX_FORMS.includes(one))one=null;
  title(t('cs.nav.connections'));
  const m=await me();
  const owner=m.scopes.includes('admin');const session=m.kind==='session';
  const mine=owner&&!m.demo?(await api('/v1/connections/mine').catch((e)=>{if(e instanceof Expired)throw e;return null})):null;
  const offered=owner?(await api('/v1/connect').catch((e)=>{if(e instanceof Expired)throw e;return {switched_on:false,connections:[]}})):{switched_on:false,connections:[]};
  const offers=(p)=>!!(offered.switched_on&&(offered.connections||[]).find((x)=>x.provider===p&&x.offered));
  const awx=el('div','card panel');awx.id='awx';awx.hidden=true;
  const ints=el('div','card panel');ints.id='integrations';const conn=el('div','card panel');conn.id='connect';conn.hidden=true;
  const may=owner&&session;
  const claude=one==='claude'?await claudeCard(m,owner):null;
  const hook=one==='webhook'&&may?await webhookCard():null;
  const alerts=one==='alerts'&&may?await alertsCard():null;
  const chat=one==='chat'&&may?await chatCard():null;
  ${/* The company's own bank account: the same card as Settings, for its own row under Your bank. */""}
  const ownCard=one==='own-bank'?await ownAccountCard(m):null;
  ${/* A card's button: only where this console really does it, for someone who may. */""}
  const go=(label,icon,fn,cls)=>{const b=btn(label,cls||'',icon);b.onclick=fn;return b};
  const to=(id,label)=>go(label||t('cs.cx.set_up'),'arrow-right',()=>{location.hash=CX_FORMS.includes(id)?'#/connections/'+id:'#/settings?at='+id});
  const nav=(hash,label)=>{const a=el('a','btn',[label,' ',ic('arrow-right')]);a.href=hash;return a};
  const csv=(f,k,label)=>{let said=[];const say=(b,ns)=>{for(const n of said)n.remove();said=ns;b.after(...ns)};return go(label,'download',async(e)=>{const b=e.currentTarget;b.disabled=true;try{say(b,leftOut(await download('/v1/export/csv/'+f+'/'+k,'purser-'+k+'-'+f+'.csv')))}catch(x){if(!(x instanceof Expired))say(b,[note(x.message,'bad')])}finally{b.disabled=false}})};
  const copyText=(text,label)=>go(label,'copy',async(e)=>{const b=e.currentTarget;try{await navigator.clipboard.writeText(text);b.replaceChildren(ic('circle-check'),t('cs.copied'))}catch(x){}});
  const ACT={
    airwallex:()=>offers('airwallex')&&owner?to('connect',t('cs.cx.connect')):nav('#/airwallex',t('cs.cx.see_awx')),
    alta:()=>nav('#/tokenisation',t('cs.cx.see_alta')),'visa-airi':()=>nav('#/agents',t('cs.cx.see_visa')),t0:()=>nav('#/books',t('cs.cx.see_t0')),
    ${/* 21 Nov: a connection the company has opens its own page (the menu's Connected tab); else its set-up below. */""}
    mcp:()=>CONN.claude?nav('#/claude',cw('open_tab')):to('claude'),claude:()=>CONN.claude?nav('#/claude',cw('open_tab')):to('claude'),'awx-codemode':()=>to('claude'),
    chatgpt:()=>null,cursor:()=>null,vscode:()=>null,gemini:()=>null,windsurf:()=>null,
    rest:()=>owner&&session?to('keys',t('cs.cx.make_key')):null,sdks:()=>null,'zapier-make':()=>null,n8n:()=>null,
    webhook:()=>may?to('webhook'):null,
    'xero-csv':()=>csv('xero','bills',t('cs.cx.csv')),'quickbooks-csv':()=>csv('quickbooks','bills',t('cs.cx.csv')),'exact-csv':()=>csv('exact','bills',t('cs.cx.csv')),
    xero:()=>offers('xero')&&owner?to('connect',t('cs.cx.connect')):null,exact:()=>offers('exact')&&owner?to('connect',t('cs.cx.connect')):null,
    moneybird:()=>owner?to(offers('moneybird')?'connect':'integrations',t('cs.cx.see_status')):null,
    'slack-teams':()=>may?to('chat'):null,alerts:()=>may?to('alerts'):null,
    inbox:()=>m.inbox?copyText(m.inbox,t('cs.cx.copy_inbox')):null,
    'sign-in':()=>session&&!m.demo&&mine&&mine.items.some((x)=>/^sign_in_/.test(x.id)&&x.status!=='not_available')?to('identities',t('cs.cx.link_account')):null,
    export:()=>owner&&session?to('data',t('cs.cx.download')):null,
  };
  ${/* One form, in its own view. */""}
  if(one){
    const back=el('a','cx-back',[ic('arrow-left'),' ',t('cs.cx.back')]);back.href='#/connections';
    const card={claude,webhook:hook,chat,alerts,connect:conn,integrations:owner?ints:null,awx:owner?awx:null,'own-bank':ownCard}[one];
    if(!card){if(!onPage())return;view().replaceChildren(back,note(t('cs.cxp.setup_sub_reader',{name:m.tenant.name})));return}
    if(!onPage())return;view().replaceChildren(back,card);
    try{if(one==='connect')await drawConn();if(one==='integrations')await drawInts();if(one==='awx')await drawAwx()}catch(e){if(e instanceof Expired)throw e;card.hidden=false;card.replaceChildren(note(e.message,'bad'))}
    if(card.hidden){card.hidden=false;card.replaceChildren(el('h2','',t('cs.nav.connections')),note(t('cs.cx.here.not_available')))}
    const h=card.querySelector('h2');if(h)CRUMB=h.textContent;
    return;
  }
  const cat=await api('/v1/connections');await connState().catch((e)=>{if(e instanceof Expired)throw e});
  ${/* Which bank this company's payments really run on (the footer says the same): the engine's own test bank, the
     Airwallex sandbox beside it while its Airwallex actions are on, or, without the engine, the Airwallex sandbox. */""}
  let bank='awx';if(ENG_ON){const v=await awxView();bank=v&&v.airwallex&&v.airwallex.on?'both':'test'}
  let own=null;if(CFG.engine&&!m.demo){try{const a=(await api('/v1/engine/own-account')).account;own={set:a.set,last4:a.iban_last4,action:may?to('own-bank',t(a.set?'cs.cx.own_change':'cs.cx.own_do')):null}}catch(e){if(e instanceof Expired)throw e}}
  const grid=el('div','card panel connections');grid.id='connections';
  grid.replaceChildren(...connectionsViewOf(cat,t,tk,el,{mine:mine&&mine.items,bank,own,icon:ic,logos:BRAND_LOGOS,day:cxDay,action:(x)=>{const f=ACT[x.id];return f?f():null}}));
  if(!onPage())return;view().replaceChildren(head(t('cs.nav.connections'),t('cs.cxp.lede')),grid);__MORE_CONNECTIONS__
  scrollToAt(q);
  ${/* Accounts the company already has, connected by OAuth (docs/real-customers.md): only when the cloud offers it. The
     owner signs in at Airwallex or Moneybird and agrees there; Purser keeps the tokens sealed and never shows them. */""}
  async function drawConn(){
    const r=await api('/v1/connect');
    const offered=(r.connections||[]).filter(x=>x.offered||x.status==='connected'||x.at_provider);
    if(!r.switched_on||!offered.length){conn.hidden=true;return}
    conn.hidden=false;const msg=el('div','');const kids=[el('h2','',t('cs.conn.title')),el('p','',t('cs.conn.lede'))];
    ${/* What works or is connected first; each says the same as on the overview (cxFacts), the account's own page adds the button. */""}
    const cat=await api('/v1/connections'),of=(p)=>[...cat.money,...cat.connections].find((c)=>c.id===p),kind=(p)=>CX_STATUS[cxSlug((of(p)||{}).kind)]||'built';
    const rank=(x)=>(x.status==='connected'?0:10)+(x.offered?0:5)+CX_RANK[kind(x.provider)];
    for(const x of offered.sort((a,b)=>rank(a)-rank(b))){
      const rows=[[t('cs.conn.status'),el('span','pill'+(x.status==='connected'?' ok':x.ended_reason==='refused'?' warn':''),tk('cs.conn.status.'+x.status,x.status))]];
      if(x.account)rows.push([t('cs.awx.account'),x.account,'mono']);
      if(x.connected_at&&x.status==='connected')rows.push([t('cs.awx.since'),stamp(x.connected_at)]);
      kids.push(el('h2','sub-h',tk('cs.conn.name.'+x.provider,x.provider)),dl(rows));
      if(x.status!=='connected'&&of(x.provider))kids.push(...cxFacts(of(x.provider),kind(x.provider),t,tk,el,{day:cxDay,how:t('cs.conn.how',{name:tk('cs.conn.name.'+x.provider,x.provider)})}),of(x.provider).technical?el('p','',t('cs.conn.own')):null);
      ${/* The provider ends what nobody uses: said some days before, and after it, with the way to go on. */""}
      const ends=x.lapses_at?Date.parse(x.lapses_at)-Date.now():Infinity;let again=false;
      if(ends<864e6){again=true;kids.push(note(t(ends>0?'cs.conn.lapses':'cs.conn.lapsed',{name:tk('cs.conn.name.'+x.provider,x.provider),day:cxDay(x.lapses_at)}),'warn'))}
      ${/* Xero: the company's supplier invoices as draft bills in its own organisation; a person approves them in Xero. */""}
      if(x.status==='connected'&&x.provider==='xero'){const px=btn(t('cs.conn.xero_push'),'primary','arrow-up-right');px.onclick=async()=>{px.disabled=true;try{const o=await api('/v1/connect/xero/bills',{method:'POST',body:{}});msg.replaceChildren(note(t('cs.conn.xero_pushed',{n:o.pushed.length,already:o.already,failed:o.failed.length,remaining:o.remaining}),o.failed.length?'bad':(o.other_amount||[]).length?'warn':'ok'),...(o.needs_code?[codesLine()]:[]),...o.failed.slice(0,5).map(f=>note(f.invoice_id+': '+tk('cs.conn.xero_why.'+f.why,f.reason),'bad')),...(o.other_amount||[]).map(f=>note(t('cs.conn.xero_other',{id:f.invoice_id,ours:f.in_purser,theirs:f.in_xero}),'warn')),...(o.held&&o.held.length?[note(t('cs.conn.xero_held',idsOf(o.held,o.held.length)),'bad')]:[]))}catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}finally{px.disabled=false}};kids.push(el('div','row2',[px]),note(t('cs.conn.xero_drafts')))}
      ${/* Ended here and not confirmed by the provider: what Purser still does, and what a person can do there. */""}
      if(x.at_provider){const a=x.at_provider,say={name:tk('cs.conn.name.'+x.provider,x.provider),since:cxDay(a.since),until:a.until?cxDay(a.until):''};kids.push(el('div','row2',[note(t('cs.conn.left.'+a.state,say)+' '+t('cs.conn.do.'+x.provider),a.state==='trying'?'info':'warn')]))}
      if(!x.offered&&tk('cs.conn.unused.'+x.provider,''))kids.push(note(t('cs.conn.unused.'+x.provider)));
      if(x.status==='connected'){const d=btn(t('cs.conn.disconnect'),'','x');d.onclick=async()=>{d.disabled=true;try{await api('/v1/connect/'+x.provider,{method:'DELETE'});await drawConn()}catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'));d.disabled=false}};kids.push(el('div','row2',[d]))}
      if(x.offered&&(again||x.status!=='connected')){const g=btn(again?t('cs.conn.again'):tk('cs.conn.connect.'+x.provider,x.provider),'primary','shield-check');g.onclick=async()=>{g.disabled=true;try{const o=await api('/v1/connect/'+x.provider+'/start',{method:'POST'});location.assign(o.url)}catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'));g.disabled=false}};kids.push(el('div','row2',[g]))}
    }
    if(connNote){msg.replaceChildren(note(connNote[0],connNote[1]));connNote=null}
    kids.push(el('div','row2',[note(t('cs.conn.keeps'))]),msg);conn.replaceChildren(...kids.filter(Boolean));
  }
  ${/* Koppelingen: where the accounting link stands (GET /v1/integrations), from the results the runner's ERP sync wrote
     in the audit log. The cloud holds no Moneybird token and calls no ERP; a person connects it on the runner. */""}
  async function drawInts(){
    const r=await api('/v1/integrations');
    const kids=[el('h2','',t('cs.int.title')),el('p','',t('cs.int.lede'))];
    for(const x of r.connectors){
      const tone={connected:'ok',attention:'warn'}[x.status]||'';
      const rows=[[tk('cs.int.'+x.connector,x.connector),el('span','pill'+(tone?' '+tone:''),tk('cs.int.status.'+x.status,x.status))]];
      if(x.last_sync_at)rows.push([t('cs.int.last_sync'),stamp(x.last_sync_at)]);
      if(x.status!=='not_connected')rows.push([t('cs.int.sent'),String(x.sent)],[t('cs.int.failed'),String(x.failed)],[t('cs.int.to_check'),String(x.to_check)]);
      if(x.last_error)rows.push([t('cs.int.last_error'),x.last_error,'mono']);
      kids.push(dl(rows));
      if(x.status==='not_connected')kids.push(note(t('cs.int.how')));
    }
    ints.replaceChildren(...kids);
  }
  ${/* The company's own Airwallex account, opened through Purser as a platform (docs/airwallex-platform.md): only when the
     cloud offers it. The owner agrees to Airwallex's terms before anything is sent; Airwallex checks the company in its
     own hosted pages; the status follows Airwallex's messages. Payments are still approved on the CFO's phone. */""}
  async function drawAwx(){
    const r=await api('/v1/airwallex/account');
    if(!r.switched_on){awx.hidden=true;return}
    awx.hidden=false;
    const msg=el('div','');
    const a=r.account;
    if(a){
      const tone={active:'ok',refused:'bad',closed:'warn',action_required:'warn',dormant:'warn'}[a.status]||'';
      const kids=[el('h2','',t('cs.awx.title')),dl([[t('cs.awx.business'),a.business_name],[t('cs.awx.account'),a.account_id||'…','mono'],[t('cs.awx.status'),el('span','pill'+(tone?' '+tone:''),tk('cs.awx.status.'+a.status,a.status))],[t('cs.awx.since'),stamp(a.updated_at)]])];
      if(a.account_id&&!['active','refused','closed'].includes(a.status)){
        const go=btn(t('cs.awx.verify'),'primary','shield-check');
        go.onclick=async()=>{go.disabled=true;try{const l=await api('/v1/airwallex/onboarding-link',{method:'POST'});location.assign(l.url)}catch(e){if(!(e instanceof Expired))msg.replaceChildren(note(e.message,'bad'))}finally{go.disabled=false}};
        kids.push(el('div','row2',[go]));
      }
      kids.push(note(t(a.status==='active'?'cs.awx.active_note':'cs.awx.status_note')),msg);
      awx.replaceChildren(...kids);return;
    }
    const name=el('input','field');name.value=m.tenant.name||'';name.maxLength=200;
    const country=el('select','field');for(const c of ['NL','DE','BE','FR','GB','US']){const o=el('option','',tk('cs.awx.country.'+c,c));o.value=c;country.append(o)}
    const email=el('input','field');email.type='email';email.maxLength=200;email.placeholder='finance@…';
    const agree=el('input','');agree.type='checkbox';agree.id='awx-agree';
    const lab=el('label','check',[agree,' ',t('cs.awx.agree')]);lab.htmlFor='awx-agree';
    const open=btn(t('cs.awx.open'),'primary','wallet');open.disabled=true;agree.onchange=()=>{open.disabled=!agree.checked};
    open.onclick=async()=>{if(!agree.checked||!name.value.trim()||!email.value.trim())return;open.disabled=true;
      try{await api('/v1/airwallex/account',{method:'POST',body:{business_name:name.value.trim(),country_code:country.value,email:email.value.trim(),agreed:true}});await drawAwx()}catch(e){if(!(e instanceof Expired)){msg.replaceChildren(note(e.message,'bad'));open.disabled=false}}};
    awx.replaceChildren(el('h2','',t('cs.awx.title')),el('p','',t('cs.awx.lede')),
      el('div','form-row',[fld(t('cs.awx.business'),name),fld(t('cs.awx.country'),country),fld(t('cs.awx.email'),email)]),
      lab,el('div','row2',[open]),note(t('cs.awx.keeps')),msg);
  }
}

// --- The router
${/* --- The platform's companies: for Purser's operator, with the platform admin token (kept in this page only) --------- */""}
${DOOR_JS}
function platformView(q){
  ${/* From the notice of a new request (src/business/pilotRequest.ts PILOT_ASKS_URL): the page opens on them. */""}
  if(q&&q.get('tab')==='asks')PK_TAB='asks';
  title(t('cs.pf.title'));
  const tok=el('input','field');tok.type='password';tok.autocomplete='off';tok.id='pf-token';tok.placeholder=t('cs.pf.token');tok.setAttribute('aria-label',t('cs.pf.token'));
  const b=btn(t('cs.pf.show'),'primary','users');const out=el('div','');const status=el('div','');status.setAttribute('role','status');
  const sum=(m)=>{const e=Object.entries(m||{});return e.length?e.map(([c,v])=>ma(c,v)).join(' · '):''};
  const lab=(td,l)=>{td.dataset.l=l;return td};
  ${/* The token lives in this closure only: never in storage, gone when the page is left or the person signs out here. */""}
  let token='',keys=pkStore();
  ${/* 18 Dec 2026 (the owner: "I am getting tired of this admin key stuff"): Face ID first. The admin key is pasted once,
     to set up the admin's passkey; after that the passkey alone signs in (POST /v1/admin/signin, cloud/src/adminPasskeys.ts). */""}
  const face=btn(t('cs.pf.face'),'primary','scan-face');face.id='pf-face';let faceIn=false;
  ${/* 27 Dec 2026 (the owner could not get in, and called the page what it was): one card in the middle, Face ID on this
     device or on the phone, and the admin key's field folded away, for the first time only. A pilot key pasted there is
     shown the way to where it does work. */""}
  const phone=btn(t('cs.pf.phone'),'','smartphone');phone.id='pf-phone';
  ${/* A one-time code to the owner's own mailbox (./adminMail.ts): it opens an hour of looking and making pilot keys. */""}
  const mail=btn(t('cs.pf.mail'),'','mail');mail.id='pf-mail';let asked='';
  const code=el('input','field');code.id='pf-code';code.inputMode='numeric';code.autocomplete='one-time-code';code.maxLength=9;code.placeholder='0000 0000';code.setAttribute('aria-label',t('cs.pf.code'));
  const codeGo=btn(t('cs.pf.code_go'),'primary','');codeGo.id='pf-code-go';const codeBox=el('div','pfcode',[el('p','',t('cs.pf.code_s')),el('div','pfin',[code,codeGo])]);codeBox.hidden=true;
  const post=async(path,body)=>{const r=await fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.code==='admin_code'?t('cs.pf.code_bad'):(j.error||r.statusText));return j};
  mail.onclick=async()=>{mail.disabled=true;status.replaceChildren();try{asked=(await post('/v1/admin/signin/mail',{})).challenge_id;code.value='';codeBox.hidden=false;first.open=false;code.focus();setTimeout(()=>{mail.disabled=false},30000)}catch(e){mail.disabled=false;status.replaceChildren(note(e.message,'bad'))}};
  codeGo.onclick=async()=>{codeGo.disabled=true;status.replaceChildren();try{token=(await post('/v1/admin/signin/code',{challenge_id:asked,code:code.value})).session;up=null;faceIn=true;await b.onclick()}catch(e){status.replaceChildren(note(e.message,'bad'));code.select()}finally{codeGo.disabled=false}};
  code.onkeydown=(e)=>{if(e.key==='Enter')codeGo.click()};
  const first=el('details','pffirst',[el('summary','',t('cs.pf.first')),el('p','fine',t('cs.pf.face_or')),el('div','pfin',[tok,b]),el('p','fine',t('cs.pf.token_note'))]);first.id='pf-first';
  const door=el('div','card auth pfdoor',[el('span','pfmark',[ic('feather')]),el('h1','',t('cs.pf.door_h')),el('p','',t('cs.pf.door_s')),face,el('div','pfways',[phone,mail]),codeBox,status,first]);
  const gate=el('div','pfgate');
  document.body.classList.add('pf');
  const sky=el('canvas','pfsky');sky.setAttribute('aria-hidden','true');let turns=false;
  const show=(inside)=>{view().replaceChildren(...(inside?[el('div','head',[el('div','',[el('h1','',t('cs.pf.title')),el('p','lede',t('cs.pf.lede'))]),el('div','tools',[gate])]),out]:[sky,door,out]));if(!inside&&!turns){turns=true;pfGlobe()}};
  function signOut(){keys.gone=true;keys=pkStore();token='';tok.value='';up=null;code.value='';codeBox.hidden=true;out.replaceChildren();show(false);face.focus()}
  ${/* Each named admin's own passkey (cloud/src/adminPasskeys.ts): registered once, then a fresh step-up with it for this
     key, kept in this closure only, like the key. A 403 that asks for one starts its ceremony, once, then asks again. */""}
  let up=null;
  const adminCall=async(path,body)=>{const h={authorization:'Bearer '+token};if(body)h['content-type']='application/json';if(up&&up.exp>Date.now())h['x-purser-admin-step-up']=up.token;
    const r=await fetch(path,body?{method:'POST',headers:h,body:JSON.stringify(body)}:{headers:h});const j=await r.json().catch(()=>({}));return {r,j}};
  ${/* The first passkey is asked for in the page's own card (16 Dec 2026), not the browser's pop-up: yes makes it, no
     shows nothing. A device that cannot save one (a private window on Windows) is told why, and nothing is registered. */""}
  const askPasskey=()=>new Promise((res)=>{const mk=btn(t('cs.pf.pk_make'),'primary','scan-face');mk.id='pf-pk-make';const ph=btn(t('cs.passkey_use_phone'),'','');ph.id='pf-pk-phone';const no=el('button','linkish',t('cs.pf.pk_later'));no.type='button';
    const card=el('div','pfpk',[el('span','pfpk-pic',[ic('scan-face')]),el('div','pfpk-t',[el('h3','',t('cs.pf.pk_h')),el('p','',t('cs.pf.pk_s'))]),el('div','pfpk-a',[mk,ph,no])]);card.id='pf-pk';
    out.replaceChildren(card);mk.focus();mk.onclick=()=>{mk.disabled=ph.disabled=no.disabled=true;res('here')};
    ph.onclick=()=>{mk.disabled=ph.disabled=no.disabled=true;res('phone')};no.onclick=()=>{out.replaceChildren();res(false)}});
  async function adminPasskey(register){
    if(register){const where=await askPasskey();if(!where)throw new Error(t('cs.pf.passkey_needed'));const phone=where==='phone';
      const ch=(await adminCall('/v1/admin/passkey/challenge',{purpose:'register'})).j;if(!ch.challenge)throw new Error(ch.error||t('cs.pf.passkey_needed'));
      let made;try{made=await navigator.credentials.create({publicKey:{rp:{id:CFG.rpId,name:'Purser Cloud'},user:{id:crypto.getRandomValues(new Uint8Array(16)),name:'platform admin',displayName:'Purser platform admin'},challenge:crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{userVerification:'required',residentKey:'preferred'},attestation:'none',timeout:120000,...pkPhone(phone)}})}
      catch(e){out.replaceChildren();throw new Error(t('cs.pf.passkey_save_failed'))}
      const spki=new Uint8Array(made.response.getPublicKey());const pt=spki.slice(spki.length-65);if(pt[0]!==4)throw new Error(t('cs.not_p256'));
      const signed=await navigator.credentials.get({publicKey:{challenge:await signInCh(ch.challenge),rpId:CFG.rpId,allowCredentials:[{type:'public-key',id:made.rawId}],userVerification:'required',timeout:120000}});
      const reg=await adminCall('/v1/admin/passkey',{challenge_id:ch.challenge_id,credential_id:b64u(made.rawId),x:b64u(pt.slice(1,33)),y:b64u(pt.slice(33,65)),assertion:assertionOf(signed)});if(!reg.r.ok)throw new Error(reg.j.error||reg.r.statusText);
      out.replaceChildren();status.replaceChildren(note(t('cs.pf.passkey_done'),'ok'))}
    const ch=(await adminCall('/v1/admin/passkey/challenge',{purpose:'step-up'})).j;if(!ch.challenge)throw new Error(ch.error||t('cs.pf.passkey_needed'));
    const c=await navigator.credentials.get({publicKey:{challenge:await signInCh(ch.challenge),rpId:CFG.rpId,userVerification:'required',timeout:120000}});
    const s=await adminCall('/v1/admin/step-up',{challenge_id:ch.challenge_id,credential_id:b64u(c.rawId),assertion:assertionOf(c)});if(!s.r.ok)throw new Error(s.j.error||s.r.statusText);
    up={token:s.j.step_up,exp:Date.now()+s.j.expires_in*1000-5000}}
  const faceToken=async(byPhone)=>{const cr0=await fetch('/v1/admin/signin/challenge',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});const ch=await cr0.json().catch(()=>({}));if(!cr0.ok||!ch.challenge)throw new Error(ch.error||cr0.statusText);
      const cr=await navigator.credentials.get({publicKey:{challenge:await signInCh(ch.challenge),rpId:CFG.rpId,userVerification:'required',timeout:120000,...pkPhone(byPhone)}});
      const r=await fetch('/v1/admin/signin',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({challenge_id:ch.challenge_id,credential_id:b64u(cr.rawId),assertion:assertionOf(cr)})});const j=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(j.code==='admin_passkey_unknown'?t('cs.pf.face_unknown'):(j.error||r.statusText));
      token=j.session;up={token:j.step_up,exp:Date.now()+j.expires_in*1000-5000}};
  const faceSign=(byPhone)=>async()=>{face.disabled=phone.disabled=true;status.replaceChildren();
    try{await faceToken(byPhone);faceIn=true;await b.onclick()}
    catch(e){status.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.face_stop'):e.message,'bad'))}finally{face.disabled=phone.disabled=false}};
  face.onclick=faceSign(false);phone.onclick=faceSign(true);
  b.onclick=async()=>{b.disabled=true;status.replaceChildren();if(faceIn)faceIn=false;else{token=tok.value.trim();up=null;
      if(/^pck_/.test(token)){token=tok.value='';const go=el('a','btn',t('cs.pf.pilot_open'));go.href='#/sign-in';status.replaceChildren(note(t('cs.pf.err_starter'),'warn'),go);b.disabled=false;return}}
    try{let {r,j}=await adminCall('/v1/admin/companies');
      if(r.status===403&&(j.code==='admin_passkey_required'||j.code==='admin_step_up_required')){await adminPasskey(j.code==='admin_passkey_required');({r,j}=await adminCall('/v1/admin/companies'))}
      ${/* A key the cloud does not know (16 Dec 2026): say what is missing and the next step, not only the API's words. */""}
      if(r.status===401)throw new Error(/^pak_/.test(token)?t('cs.pf.err_unknown'):t('cs.pf.err_shape'));
      if(!r.ok)throw new Error(j.error||r.statusText);
      tok.value='';const so=el('button','linkish',t('cs.pf.sign_out'));so.type='button';so.onclick=signOut;
      show(true);gate.replaceChildren(el('span','pfchip',[ic('shield-check'),el('span','',t('cs.pf.admin')),el('span','dot','·'),so]));
      ${/* The list, drawn again after a company is made (16 Dec 2026: it still said "No companies yet"); made is what the
         new-company card says then (the invite link), kept as it was.
         18 Dec 2026: a pilot's window (30 days, 100 own invoices) and, once it ends or nears it, the owner extends it
         (POST /v1/admin/tenants/{id}/pilot/window, 30 more days and 100 more invoices) with a reason: opsPilot (./consolePilotOps.ts).
         One platform action, with this admin's passkey step-up when the API asks for it; its answer, or its words as an error. */""}
      const opsCall=async(path,body)=>{let {r,j}=await adminCall(path,body);
        if(r.status===403&&(j.code==='admin_passkey_required'||j.code==='admin_step_up_required')){await adminPasskey(j.code==='admin_passkey_required');({r,j}=await adminCall(path,body))}
        ${/* In with a code by e-mail, and this needs the passkey: asked for here, once, and the page goes on with it. */""}
        if(r.status===403&&j.code==='admin_face_needed'){await faceToken(false);({r,j}=await adminCall(path,body))}
        if(!r.ok)throw Object.assign(new Error(j.code==='admin_face_needed'?t('cs.pf.face_needed'):(j.error||r.statusText)),{code:j.code});return j};
      const draw=async(j,made)=>{
      const tt=j.totals,all=j.companies,cs=all.filter((c)=>!c.closed),gone=all.filter((c)=>c.closed);const act=cs.filter(c=>c.airwallex&&c.airwallex.status==='active').length,none=cs.filter(c=>!c.airwallex).length,chk=cs.length-act-none;
      const fees=sum(tt.fees);
      const split=el('div','card tile wide',[el('div','l',[ic('shield-check'),t('cs.pf.split')]),segbar([{l:t('cs.pf.s.active'),v:act,t:String(act)},{l:t('cs.pf.s.checking'),v:chk,t:String(chk)},{l:t('cs.pf.s.none'),v:none,t:String(none)}],t('cs.pf.split'))]);
      const tiles=el('div','tiles pf'+(cs.length?'':' none'),[tile(t('cs.pf.companies'),'users',String(cs.length),null),split,tile(t('cs.pf.payouts'),'arrow-up-right',sum(tt.payouts)||t('none'),null),tile(t('cs.pf.fees'),'wallet',fees||t('cs.pf.no_fees'),null,fees?null:'quiet')]);
      ${/* Each company's bar is its payouts in the cloud's main currency, against the largest: one hue, the amount beside it. */""}
      const mainCur=Object.entries(tt.payouts||{}).sort((x,y)=>toCents(y[1])-toCents(x[1]))[0];const maxP=mainCur?Math.max(...cs.map(c=>toCents((c.payouts.totals||{})[mainCur[0]]))):0;
      const tbl=el('table','table pft',[el('thead','',[el('tr','',[el('th','',t('cs.pf.company')),el('th','',t('cs.pf.account')),el('th','',t('cs.pf.payouts')),el('th','r',t('cs.pf.fees')),el('th','',t('cs.pf.last_push'))])])]);const tb=el('tbody','');
      for(const c of [...cs,...gone]){const aw=c.airwallex;const pc=mainCur?toCents((c.payouts.totals||{})[mainCur[0]]):0;
        tb.append(el('tr',c.closed?'gone':'',[el('td','pco',[av(c.name),el('span','',[el('b','',c.name),el('span','sub',[el('code','idc',c.slug),c.closed?' · '+t('cs.pf.closed'):'']),c.pilot?opsPilot(c,opsCall):null,agreementCell(c,opsCall)])]),
          el('td','',aw?[el('span','pill '+(aw.status==='active'?'ok':['refused','closed'].includes(aw.status)?'bad':'warn'),tk('cs.awx.status.'+aw.status,aw.status)),aw.account_id?el('span','sub',[el('code','idc',aw.account_id)]):null]:el('span','pill',t('cs.awx.none'))),
          lab(el('td','pay',[el('span','pv',[el('b','num',sum(c.payouts.totals)||'–'),el('span','sub',[t('cs.pf.paid',{n:c.payouts.count}),c.waiting?' · '+t('cs.pf.waiting',{n:c.waiting}):''])]),mainCur?meter(pc,maxP):null]),t('cs.pf.payouts')),
          lab(el('td','r',sum(c.fees)||t('cs.pf.no_fees')),t('cs.pf.fees')),lab(el('td','',c.last_push?stamp(c.last_push):t('cs.pf.never')),t('cs.pf.last_push'))]));
        ${/* Its start link while nobody started it, and a pilot's limits (./consolePilotOps.ts). */""}
        const more=opsRow(c,opsCall);if(more)tb.append(more)}
      if(!cs.length)tb.prepend(el('tr','',[el('td','',t('cs.pf.none')),el('td',''),el('td',''),el('td',''),el('td','')]));
      tbl.append(tb);${/* Closed companies step aside until asked for: a clean page to start on. */""}
      const old=gone.length?el('button','linkish pf-gone',t('cs.pf.gone',{n:gone.length})):null;if(old){old.type='button';const hide=(h)=>{tbl.classList.toggle('open-only',h);old.setAttribute('aria-expanded',String(!h))};hide(true);old.onclick=()=>hide(!tbl.classList.contains('open-only'))}
      ${/* A new company and its first owner (POST /v1/admin/tenants), with this admin's passkey step-up like every platform
         action: the starter key is shown once, here only, for the owner's first passkey (#/start); never stored. */""}
      const nf=(id,ph)=>{const i=el('input','field');i.id=id;i.placeholder=t(ph);i.setAttribute('aria-label',t(ph));i.autocomplete='off';return i};
      const nSlug=nf('pf-new-slug','cs.pf.new.slug'),nName=nf('pf-new-name','cs.pf.new.name'),nOwner=nf('pf-new-owner','cs.pf.new.owner');
      const nPilot=el('input','');nPilot.type='checkbox';nPilot.id='pf-new-pilot';nPilot.checked=true;
      ${/* The company's language: its pages', and the invite's, which opens in it (the owner can still switch there). */""}
      const nLang=el('select','field');nLang.id='pf-new-language';for(const [v,l] of [['nl','Nederlands'],['en','English']]){const o=el('option','',l);o.value=v;if(v===L.lang)o.selected=true;nLang.append(o)}
      const nBtn=btn(t('cs.pf.new.make'),'primary','users');const nOut=el('div','');nOut.setAttribute('role','status');
      ${/* A pilot is made only with its business identity check (./consoleKyb.ts): asked here, judged by the API. */""}
      const kyb=kybForm(nName,()=>nOut.replaceChildren());nPilot.onchange=()=>{kyb.box.hidden=!nPilot.checked};
      nBtn.onclick=async()=>{const k=nPilot.checked?kyb.read():null;if(k&&k.error){nOut.replaceChildren(note(k.error,'bad'));return}nBtn.disabled=true;nOut.replaceChildren();
        const body={slug:nSlug.value.trim().toLowerCase(),name:nName.value.trim(),owner:{display_name:nOwner.value.trim()},language:nLang.value,sandbox:true,pilot:nPilot.checked,...(k?{kyb:k.body}:{})};
        try{const j=await opsCall('/v1/admin/tenants',body).catch((e)=>{kyb.refused(e.code);throw e});
          const key=el('code','idc',j.api_key);const cp=btn(t('cs.pf.new.copy'),'','copy');cp.onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(j.api_key)};
          ${/* The invite link (16 Dec 2026): one click for the owner. The address and the key ride in the fragment, which a
             browser never sends; made here from this answer and kept nowhere. */""}
          const link=CFG.origin+'/#/start?c='+encodeURIComponent(j.tenant.slug)+'&k='+encodeURIComponent(j.api_key)+'&l='+body.language;
          const lk=el('code','idc',link);lk.id='pf-invite-link';const lcp=btn(t('cs.pf.new.copy_link'),'primary r','copy');lcp.id='pf-invite-copy';lcp.onclick=()=>{navigator.clipboard&&navigator.clipboard.writeText(link)};
          const said=[note(t('cs.pf.new.done',{slug:j.tenant.slug}),'ok'),el('p','',t('cs.pf.new.link_h')),el('div','row2',[lk,lcp]),el('p','fine',t('cs.pf.new.link_next')),j.mail?(j.mail.routed?note([ic('mail'),' ',t('cs.pf.new.mail_ok'),' ',el('b','mono',j.mail.address)],'ok'):note(t('cs.pf.new.mail_no',{why:j.mail.why}),'warn')):null,el('details','',[el('summary','',t('cs.pf.new.key_h')),el('div','row2',[key,cp]),el('p','fine',t('cs.pf.new.next'))])];
          const again=await adminCall('/v1/admin/companies');if(again.r.ok)draw(again.j,said);else nOut.replaceChildren(...said)}
        catch(e){nOut.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'))}finally{nBtn.disabled=false}};
      ${/* 27 Dec 2026: why /v1/health says that security is not ok (GET /v1/admin/security-log): each alarm of the last day and
         each finding that stands, with its company. The log's own words, never the event's address or person. */""}
      const alarms=el('div','card pfnew',[el('div','l',[ic('shield-check'),t('cs.pf.al.h')])]);alarms.id='pf-alarms';
      (async()=>{const from=new Date(Date.now()-864e5).toISOString(),log=async(k)=>opsCall('/v1/admin/security-log?limit=100&kind='+k+'&since='+encodeURIComponent(from)),who=(id)=>(cs.find((c)=>c.id===id)||{}).name||id||t('cs.pf.al.all'),said=(x)=>String(x||'').replace(/_/g,' ');
        const raised=await log('alarm.raised'),seen=[...(await log('integrity.alarm')).items,...(await log('tamper.alarm')).items].filter((x)=>!x.standing&&x.detail.no_channel_yet!=='yes'&&!String(x.detail.alarm||'').startsWith('no:')),stand=raised.standing.filter((x)=>x.last_seen_at>from);
        const rows=[...stand.map((x)=>[said(x.what),who(x.tenant_id),x.first_at,x.seen]),...seen.filter((x)=>!stand.some((y)=>y.what===x.detail.what&&y.tenant_id===x.tenant_id)).map((x)=>[said(x.detail.what||x.kind),who(x.tenant_id),x.at,1]),...raised.items.filter((x)=>!['integrity','tamper'].includes(x.detail.rule)).map((x)=>[said(x.detail.rule),who(null),x.at,1])];
        ${/* The same alarm of the same company again is one line with its count, so a noisy one never pushes another off the page. */""}
        const once=new Map();for(const [w,c,at,k] of rows){const o=once.get(w+'\u0001'+c);if(o){o[3]+=k;if(at<o[2])o[2]=at}else once.set(w+'\u0001'+c,[w,c,at,k])}
        alarms.classList.toggle('calm',!rows.length);alarms.append(rows.length?el('ul','plain',[...once.values()].slice(0,40).map(([w,c,at,k])=>el('li','',[el('b','',w),el('span','sub',c+' \u00B7 '+t('cs.pf.al.since',{when:stamp(at)})+(k>1?' \u00B7 '+k+'\u00D7':''))]))):note(t('cs.pf.al.none'),'ok'))
      })().catch((e)=>{if(!(e instanceof Expired))alarms.append(note(e.message,'warn'))});
      const make=el('details','card pfnew pf-make',[el('summary','l',[ic('users'),t('cs.pf.new.title'),ic('chevron-down')]),el('div','pfin',[nSlug,nName,nOwner]),fld(t('cs.pf.new.language'),nLang),el('label','fine',[nPilot,' ',t('cs.pf.new.pilot')]),kyb.box,el('div','row2',[nBtn]),nOut]);
      make.id='pf-make';if(made){make.open=true;nOut.replaceChildren(...made)}
      ${/* The testers' notes (18 Dec 2026, the tester portal): the operator reads them here, by company name. */""}
      ${/* An answer to a note that waited for one takes it off the list of what to do: read again then. */""}
      let ends=null,fb=null;try{const f=await adminCall('/v1/admin/feedback');if(f.r.ok){fb=el('section','section',[notesCard(f.j.items,opsCall,(id)=>(ends||[]).some((x)=>x.requests.some((r)=>r.id===id&&!r.handled_at))?redraw():null)]);fb.n=f.j.items.length}else fb=el('section','section',[note(f.j.error||t('cs.load_failed',{error:'HTTP '+f.r.status}),'bad')])}catch(e){}
      ${/* 23 Dec 2026 (./consolePilotKeys.ts): the pilot keys and how far each got come first; the companies and the notes are a tab away. */""}
      let far=[],bud=null,kpi=null;try{const g=await opsCall('/v1/admin/progress');far=g.companies;bud=g.claude;kpi=g.kpis}catch(e){}
      ${/* 24 Dec 2026 (./consoleClosing.ts): the pilots at their end, above it all while there are any: somebody may be waiting for an answer. */""}
      try{const e=await adminCall('/v1/admin/pilot/ends');if(e.r.ok)ends=e.j.items}catch(e){}
      ${/* 28 Dec 2026 (./consolePilotAsks.ts): who asked for a pilot, read from the website's desk; not there: said in its own tab. */""}
      let asks=null;try{const a=await adminCall('/v1/admin/pilot-requests');asks=a.r.ok?a.j:{error:a.j.error||'HTTP '+a.r.status}}catch(e){asks={error:e.message}}
      const redraw=async()=>{const again=await adminCall('/v1/admin/companies');if(!again.r.ok)throw new Error(again.r.status===401?inLang(['Your login ended. Log in again above.','Je login is afgelopen. Log hierboven opnieuw in.']):again.j.error||'HTTP '+again.r.status);await draw(again.j,null)};
      const notes=el('div','',fb?[fb]:[]);
      const wts=opsWaits(j,opsCall,redraw);
      out.replaceChildren(...(wts?[wts]:[]),alarms,...pkTabs([{k:'asks',n:asks&&asks.requests?asks.requests.filter((r)=>r.status==='new'&&!r.unconfirmed).length:0,box:el('div','',asksCard(asks,opsCall,cs.map((c)=>c.slug),keys,redraw))},{k:'keys',box:el('div','',[...[pilotEndsCard(opsCall,ends,redraw)].filter(Boolean),pkTiles(far),...[pkKpis(kpi,far),pkBudget(bud)].filter(Boolean),pilotKeysCard(opsCall,cs.map((c)=>c.slug),redraw,keys),progressCard(opsCall,far,redraw,keys,kpi)])},
        {k:'companies',n:cs.length,box:el('div','',[tiles,el('section','section',[el('div','card list pfl',[el('div','scroll',tbl)]),old]),el('section','section',[make]),el('section','section pf-more',[leakContactsBox(opsCall),copiesBox(opsCall),subprocessorsBox(opsCall)])])},...(fb?[{k:'notes',n:fb.n,box:notes}]:[])]))};
      draw(j,null)}
    catch(e){token='';up=null;status.replaceChildren(note(e&&e.name==='NotAllowedError'?t('cs.pf.passkey_needed'):e.message,'bad'))}finally{b.disabled=false}};
  tok.onkeydown=(e)=>{if(e.key==='Enter')b.click()};
  show(false);
}

${/** 21 Nov (Max): opening Purser Cloud lands on the Overview, for a guest (the demo company) as for a signed-in owner; what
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
    const m=/^\/invoices\/([^/]+)(?:\/([a-z]{1,12}))?$/.exec(path);
    if(m){await invoiceView(decodeURIComponent(m[1]),m[2]);FAST.near.clear();return navCountOnce()}
    const sp=/^\/suppliers\/([^/]+)$/.exec(path);
    if(sp)return await payeeView(decodeURIComponent(sp[1]));
    const bo=/^\/batch\/(P-\d{4,12})(?:\/(P-\d{4,12}))?$/.exec(path);
    if(bo&&CFG.engine){await batchOutView(bo[1],bo[2]);shell();return}
    if(path==='/books/codes'){await codesView();shell();crumbSay(run);return}
    const cxf=/^\/connections\/([a-z-]{2,20})$/.exec(path);
    if(cxf){await connectionsView(q,cxf[1]);shell();crumbSay(run);return}
    ${/* Records (./consoleRecords.ts): its pages by their tab. */""}
    const rcf=/^\/records(?:\/([a-z]{2,20}))?$/.exec(path);
    if(rcf){await recordsView(q,rcf[1]||'access');shell();navCountOnce();
      ${/* The line on top names the tab in words, not its address. */""}
      if(rcf[1])crumbSay(run);return}
    ${/* 14 Nov: Invoices has its tab back (the invoices only); Books holds the ledger, the VAT overview and the exports. */""}
    const pages={'/welcome':welcomeView,'/fool':foolView,'/company':companyView,'/claude':claudeView,'/overview':overviewView,'/agents':agentsView,'/invoices':invoicesView,'/books':booksView,'/transactions':transactionsView,'/cash':cashView,'/receivables':receivablesView,'/tokenisation':tokensView,'/airwallex':airwallexView,'/connections':connectionsView,'/settings':settingsView,'/security':securityView,'/security-settings':securitySettingsView,'/encrypted':encryptedView,'/laptops':laptopsView,'/shadow':shadowView,'/passports':passportsView,'/register':registerView,'/approval-log':logsView,'/pq':pqView,'/suppliers':suppliersView,'/finder':finderView,'/exit':exitView,'/closing':closingView,'/report':reportView,'/incident':incidentView,'/onboarding':onboardingView,'/more':moreView,'/whats-new':newsView,...(CFG.engine?{'/orders':ordersView,'/stopped':stoppedView,'/archive':archiveView,'/callbacks':callbacksView,'/sandbox':sandboxView,'/own':ownView,'/pilot':pilotView}:{})};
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

/**
 * Purser Cloud's own look (13 Nov, owner: "white and enterprise, clearly not the /try demo"): white surfaces with
 * hairline borders in light; since 15 Nov (live measurement) it follows a dark colour scheme as /try does (the shared
 * tokens' dark block, :root:not([data-theme="light"]), wins over the light values below), a neutral
 * page, calmer type and spacing, square-ish corners. Last in the one style, so it settles what the shared kit leaves.
 */
const CLOUD_CSS = `
.skel { display: grid; gap: 14px; padding-top: 4px; } .skel[hidden] { display: none; }
.cbrow { border-top: 1px solid var(--border); padding: 14px 0 4px; display: grid; gap: 8px; } .cbrow:first-of-type { border-top: 0; }
.cbrow h3 { margin: 0; font-size: 15px; } .cbout { border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; margin: 0; display: grid; gap: 6px; }
.cbout legend { color: var(--muted); font-size: 13px; padding: 0 4px; } .cbout .radio { display: flex; gap: 8px; align-items: center; }
.cbdone, .cbcontacts { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; } .form2 { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
.skel .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.skel i { display: block; border-radius: 10px; background: var(--sunken); }
.skel .sk-h { height: 30px; width: 40%; } .skel .sk-l { height: 16px; width: 65%; } .skel .sk-b { height: 220px; }
.skel .sk-cards { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); } .skel .sk-cards i { height: 96px; }
@media (prefers-reduced-motion: no-preference) { .skel i { animation: skp 1.4s ease-in-out infinite; } }
@keyframes skp { 50% { opacity: .55; } }
:root { --bg: #ffffff; --surface: #ffffff; --sunken: #f4f5f7; --border: #e4e7ec; --muted: #5b6472; --faint: #667085; --r: 12px; }
body { background: var(--bg); font-size: 15px; letter-spacing: -.005em; }
header.top, .appbar { background: var(--surface); border-bottom: 1px solid var(--border); backdrop-filter: none; -webkit-backdrop-filter: none; }
.appbar .wrap { min-height: 52px; }
main { padding: 32px 0 72px; }
#view h1 { font-size: 28px; font-weight: 700; letter-spacing: -.02em; margin-bottom: 4px; }
#view h2 { font-weight: 650; letter-spacing: -.01em; }
.card, .auth { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); box-shadow: 0 1px 2px rgba(16, 24, 40, .04); }
table thead th, .tbl thead th { background: var(--sunken); color: var(--muted); font-weight: 600; letter-spacing: .02em; }
#foot { color: var(--faint); border-top: 1px solid var(--border); padding-top: 18px; }
.foot-awx { margin-top: 0; padding-bottom: 28px; }
.signed-out { background: var(--bg); }
.signed-out .hero { background: var(--sunken); border-right: 1px solid var(--border); align-content: center; justify-items: center; }
.side { max-width: 420px; margin: 0 auto; padding: 8px 4px; }
.side h2 { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -.02em; color: var(--text); }
.side p { margin: 8px 0 20px; color: var(--muted); font-size: 16px; line-height: 1.5; }
.side ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
.side li { display: flex; gap: 10px; align-items: flex-start; color: var(--text); font-size: 15px; line-height: 1.45; }
.side li .i { color: var(--accent); margin-top: 1px; }
.signed-out main { margin-top: 0; padding: 24px 0; }
.signed-out .auth { box-shadow: 0 1px 2px rgba(16, 24, 40, .04), 0 12px 32px -16px rgba(16, 24, 40, .12); }
.auth h1 { font-weight: 700; }
@media (max-width: 1023px) { .signed-out .hero { flex: none; min-height: 0; padding: 20px; border-right: 0; border-bottom: 1px solid var(--border); justify-items: start; } .side { margin: 0; } .side h2 { font-size: 22px; } .side p { margin: 4px 0 0; font-size: 15px; } }
@media (max-width: 640px) { .side ul, .side p { display: none; } .auth .guest { margin-top: 14px; } .auth .guest .gsub { font-size: 12.5px; }
  .auth p.what { font-size: 14.5px; line-height: 1.45; margin-bottom: 12px; } .card.auth { padding-top: 20px; padding-bottom: 18px; } .auth h1 { margin-bottom: 6px; } }
.auth .guest { margin-top: 18px; display: grid; gap: 8px; }
.auth .guest .or { display: flex; align-items: center; gap: 12px; color: var(--faint); font-size: 13px; }
.auth .guest .or::before, .auth .guest .or::after { content: ""; flex: 1; height: 1px; background: var(--border); }
.btn.ghost { background: var(--surface); border-color: var(--border); width: 100%; }
.btn.ghost:hover { border-color: var(--text); }
.auth .guest .gsub { margin: 0; font-size: 13px; color: var(--muted); text-align: center; }
.claude ol.steps { margin: 12px 0 4px; padding-left: 22px; color: var(--text); font-size: 14px; }
.w5 { margin: 14px 0 16px; padding: 14px 18px; border: 1px solid var(--border); border-radius: 14px; } .w5 h3 { margin: 0 0 6px; font-size: 15px; }
.w5 ol.steps { margin: 6px 0 0; padding-left: 20px; font-size: 14px; line-height: 1.5; } .w5 ol.steps li { margin: 6px 0; } .w5 ol.steps a { text-decoration: none; font-weight: 600; }
.claude ol.steps li { margin: 6px 0; }
.claude .once.url, .claude .once { display: flex; flex-direction: column; gap: 8px; }
.claude .once b { font-size: 13px; }
.claude code.cmd { display: block; white-space: pre-wrap; overflow-wrap: anywhere; }
.claude ul.tokens li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; padding: 10px 0; border-bottom: 1px solid var(--line, #e5e7eb); }
.claude ul.tokens li .btn { margin-left: auto; }
.claude p.others { margin-top: 10px; } .claude p.others a { display: inline-block; padding: 12px 0; font-weight: 600; }
.signed-out .demo-ribbon { display: none; }
.stopbar { background: var(--bad); color: #fff; font-size: 14px; font-weight: 600; }
.stopbar[hidden], .signed-out .stopbar { display: none; }
.stopbar p { display: flex; align-items: center; gap: 10px; margin: 0; min-height: 44px; padding: 6px 0; line-height: 1.4; }
.stopbar span { flex: 1; } .stopbar a { color: #fff; font-weight: 700; white-space: nowrap; display: inline-flex; align-items: center; min-height: 44px; }
.sandboxbar { background: transparent; color: rgba(222, 226, 236, .62); font-size: 11.5px; font-weight: 400; letter-spacing: .04em; border-bottom: 1px solid rgba(186, 198, 220, .1); }
.sandboxbar svg { width: 12px; height: 12px; color: rgba(240, 179, 84, .8); }
.sandboxbar[hidden], .signed-out .sandboxbar { display: none; }
.sandboxbar p { display: flex; align-items: center; gap: 10px; margin: 0; min-height: 26px; padding: 3px 0; line-height: 1.3; }
.sandboxbar a { color: rgba(222, 226, 236, .75); font-weight: 400; text-decoration: none; border-bottom: 1px solid rgba(222, 226, 236, .2); }
.sandboxbar span { flex: 1; } .sandboxbar b { border: 1px solid rgba(222, 226, 236, .25); border-radius: 4px; padding: 0 8px; font-size: 10.5px; font-weight: 400; letter-spacing: .1em; text-transform: uppercase; }
.sandboxbar b[hidden] { display: none; } .sandboxbar a { color: #fff; font-weight: 700; white-space: nowrap; display: inline-flex; align-items: center; min-height: 40px; }
.estop .btn.danger.solid { background: var(--bad); border-color: var(--bad); color: #fff; }
.dash { display: grid; gap: 16px; margin: 4px 0 32px; }
.kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 980px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; } }
.kpi { padding: 16px 18px; display: grid; gap: 6px; align-content: start; }
.kpi .kl { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: var(--muted); }
.kpi .kl .ic { width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; background: var(--sunken); color: var(--muted); }
.kpi b { font-size: 26px; line-height: 1.15; font-weight: 700; letter-spacing: -.02em; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi.pos .kl .ic { background: var(--ok-soft); color: var(--ok); } .kpi.neg .kl .ic { background: var(--bad-soft); color: var(--bad); }
.kpi .ks { font-size: 12.5px; color: var(--faint); line-height: 1.35; }
@media (max-width: 520px) { .kpi { padding: 14px; } .kpi b { font-size: 20px; } }
@media (max-width: 400px) { .kpis .kpi { padding: 12px; } .kpis .kpi b { font-size: 17px; letter-spacing: -.025em; } }
.dgrid { display: grid; gap: 16px; }
@media (min-width: 980px) { .dgrid.g1 { grid-template-columns: minmax(0, 1.8fr) minmax(0, 1fr); } .dgrid.g2 { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
.dcard { padding: 18px 20px 16px; min-width: 0; }
.dcard .dh h2 { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: -.01em; }
.dcard .dh p { margin: 2px 0 14px; font-size: 13px; color: var(--muted); }
.cv { overflow: hidden; }
svg.chart { display: block; max-width: 100%; height: auto; overflow: visible; }
svg.chart .grid { stroke: var(--border); stroke-width: 1; }
svg.chart .zero { stroke: #c9ced6; stroke-width: 1; stroke-dasharray: 3 3; }
svg.chart .ax { font: 500 12px Inter, system-ui, sans-serif; fill: var(--faint); }
svg.chart .val { font: 650 12px Inter, system-ui, sans-serif; fill: var(--text); }
svg.chart .line { fill: none; stroke: var(--accent); stroke-width: 2.25; stroke-linejoin: round; stroke-linecap: round; }
svg.chart .end { fill: var(--surface); stroke: var(--accent); stroke-width: 2.5; }
svg.chart .hit { fill: transparent; }
svg.chart .b.cfo { fill: var(--accent); } svg.chart .b.alone { fill: color-mix(in srgb, var(--accent) 30%, var(--surface)); }
.klegend { list-style: none; display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 10px 0 0; padding: 0; font-size: 12.5px; color: var(--muted); }
.klegend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
.klegend i.cfo { background: var(--accent); } .klegend i.alone { background: color-mix(in srgb, var(--accent) 30%, var(--surface)); }
.ringwrap { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; }
svg.ring { flex: none; }
svg.ring .track, svg.ring .seg { fill: none; stroke-width: 13; }
svg.ring .track { stroke: var(--sunken); }
svg.ring .rt { font: 700 26px Inter, system-ui, sans-serif; fill: var(--text); }
svg.ring .rs { font: 500 10.5px Inter, system-ui, sans-serif; fill: var(--faint); }
.r0 { stroke: var(--ok); } .r1 { stroke: var(--accent); } .r2 { stroke: #d08a1c; } .r3 { stroke: #98a1ae; } .r4 { stroke: var(--bad); }
.rlegend { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; min-width: 0; }
.rlegend li { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto; column-gap: 8px; align-items: baseline; font-size: 13.5px; }
.rlegend li i { width: 10px; height: 10px; border-radius: 3px; align-self: center; }
.rlegend li i.r0 { background: var(--ok); } .rlegend li i.r1 { background: var(--accent); } .rlegend li i.r2 { background: #d08a1c; } .rlegend li i.r3 { background: #98a1ae; } .rlegend li i.r4 { background: var(--bad); }
.rlegend li small { grid-column: 2 / -1; color: var(--faint); font-size: 12.5px; }
.dcard .fine { margin: 10px 0 0; font-size: 12.5px; color: var(--muted); }
.sbars { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; }
.sbars .sl { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; }
.sbars .sl b { font-variant-numeric: tabular-nums; }
.sbars .strk { display: block; height: 10px; margin: 6px 0 4px; border-radius: 999px; background: var(--sunken); overflow: hidden; }
.sbars .sf { display: block; height: 100%; border-radius: 999px; background: var(--accent); transform-origin: left center; }
.sbars li:first-child .sf { background: var(--text); }
.sbars .ss { font-size: 12.5px; color: var(--faint); } .sbars .dec { color: var(--bad); }
.sbars .ss.sp { display: block; margin-top: 2px; }
.feed { list-style: none; margin: 0; padding: 0; display: grid; gap: 0 28px; }
@media (min-width: 980px) { .feed { grid-template-columns: 1fr 1fr; } }
.feed li { display: grid; grid-template-columns: 12px minmax(0, 1fr); column-gap: 10px; padding: 10px 0; border-top: 1px solid var(--border); }
.feed .fd { width: 8px; height: 8px; border-radius: 50%; margin-top: 6px; background: #98a1ae; }
.feed .f-ok .fd { background: var(--ok); } .feed .f-bad .fd { background: var(--bad); } .feed .f-wait .fd { background: #d08a1c; } .feed .f-info .fd { background: var(--accent); }
.feed .fw { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; }
.feed .fw time { color: var(--faint); white-space: nowrap; }
.feed p { margin: 2px 0 0; font-size: 14px; line-height: 1.45; color: var(--text); overflow-wrap: anywhere; }
@media (max-width: 979px) { .feed li:nth-child(n+9) { display: none; } }
@media (prefers-reduced-motion: no-preference) {
  .rise { opacity: 0; transform: translateY(8px); transition: opacity .35s ease, transform .35s ease; }
  .rise.in { opacity: 1; transform: none; }
  .kpis .kpi:nth-child(2) { transition-delay: .04s; } .kpis .kpi:nth-child(3) { transition-delay: .08s; } .kpis .kpi:nth-child(4) { transition-delay: .12s; }
  .rise .sf { transform: scaleX(0); transition: transform .5s cubic-bezier(.2, .7, .2, 1) .1s; }
  .rise.in .sf { transform: scaleX(1); }
  .rise svg.chart .line { stroke-dasharray: 1; stroke-dashoffset: 1; }
  .rise.in svg.chart .line { animation: drawline .6s ease-out .1s forwards; }
  .rise svg.chart .area, .rise svg.chart .end { opacity: 0; transition: opacity .3s ease .45s; }
  .rise.in svg.chart .area, .rise.in svg.chart .end { opacity: 1; }
  .rise svg.chart .b { transform-box: fill-box; transform-origin: center bottom; transform: scaleY(0); transition: transform .5s cubic-bezier(.2, .7, .2, 1) .1s; }
  .rise.in svg.chart .b { transform: scaleY(1); }
  .rise svg.ring .seg { opacity: 0; transition: opacity .4s ease .1s; }
  .rise.in svg.ring .seg { opacity: 1; }
  @keyframes drawline { to { stroke-dashoffset: 0; } }
}
.auth p.what { color: var(--text); }
.agents { display: grid; gap: 16px; margin: 0 0 16px; }
.card.agent { padding: 20px; }
.agent .ah { display: grid; grid-template-columns: 40px 1fr auto; gap: 12px; align-items: start; margin-bottom: 14px; }
.agent .ah h2 { margin: 0; font-size: 18px; }
.agent .ah p.sub { margin: 2px 0 0; }
.agent .av { width: 40px; height: 40px; border-radius: 10px; background: var(--sunken); display: grid; place-items: center; color: var(--text); }
.ast { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border-radius: 999px; font-weight: 650; font-size: 13px; border: 1px solid var(--border); }
.ast.active { color: var(--ok); background: var(--ok-soft); border-color: transparent; }
.ast.paused { color: var(--warn); background: var(--warn-soft); border-color: transparent; }
.ast.revoked { color: var(--bad); background: var(--bad-soft); border-color: transparent; }
.agrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px 20px; padding: 14px 0; border-top: 1px solid var(--border); }
.agrid h3, .adec h3 { font-size: 12.5px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 0 0 6px; font-weight: 650; }
.agrid p, .agrid ul { margin: 0; }
.agrid ul.can, .agrid ul.cannot, .agrid ul.pl { list-style: none; padding: 0; display: grid; gap: 6px; }
.agrid ul.can li, .agrid ul.cannot li { display: grid; grid-template-columns: 18px 1fr; gap: 6px; }
.agrid ul.can .ic { color: var(--ok); } .agrid ul.cannot .ic { color: var(--bad); }
.adec { border-top: 1px solid var(--border); padding-top: 14px; }
.adec ul.feed { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; }
.adec ul.feed li { display: grid; grid-template-columns: 96px 1fr; gap: 10px; }
.adec .when { color: var(--muted); } .adec small.by { color: var(--muted); }
.tok { margin: 0 0 16px; }
.tok .th { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.tok .th h2 { margin: 0; display: flex; align-items: center; gap: 6px; }
.rlabel { display: inline-block; padding: 3px 10px; border-radius: 999px; background: var(--warn-soft); color: var(--warn); font-weight: 650; font-size: 12.5px; }
.tok .ok { color: var(--ok); } .tok .bad { color: var(--bad); }
.tok code { font-size: 13px; word-break: break-all; } .tokdet dl { grid-template-columns: minmax(0, 1fr); } .tokdet dd { min-width: 0; white-space: normal !important; }
.tok .links { display: flex; flex-wrap: wrap; gap: 12px; margin: 10px 0 0; }
a.ext { display: inline-flex; align-items: center; gap: 4px; }
a.ext .ic svg { width: 13px; height: 13px; }
h2.section-h { margin: 28px 0 12px; font-size: 20px; }
.exports { margin-top: 16px; }
.exports .wrap-row { display: flex; flex-wrap: wrap; gap: 8px; }
.journal-for table td.r, .journal-for table th.r { white-space: nowrap; }
a:focus-visible, button:focus-visible, select:focus-visible, input:focus-visible, [tabindex]:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
h1[tabindex="-1"]:focus-visible { outline: 0 !important; }
@media (max-width: 760px) {
  .agrid { grid-template-columns: 1fr; }
  .agent .ah { grid-template-columns: 40px 1fr; }
  .adec ul.feed li { grid-template-columns: 1fr; gap: 0; }
}
`;

/**
 * The production walkthrough's fixes (3 Dec), last in the page's one style: the sign-in's lost-passkey disclosure and the
 * first run's way to a starter key, a neutral mark for a payment with no name, the session's two-minute warning, and on a
 * phone, room under the first run's card so the floating Ask Purser button covers none of its words.
 */
const ONBOARD_CSS = `
footer.cfoot { display: contents; }
.auth .alt-row { display: flex; flex-wrap: wrap; justify-content: center; align-items: baseline; column-gap: 6px; }
.signed-out .auth .alt-row { margin-top: 16px; } .signed-out .auth .alt-row .alt { margin: 0; }
@media (max-width: 759px) { .signed-out .auth .alt-row { margin-top: 10px; } }
.auth details.lost { font-size: 14px; line-height: 1.5; color: var(--muted); }
.auth details.lost summary { cursor: pointer; color: var(--accent-ink); font-weight: 650; list-style: none; }
.auth details.lost summary::-webkit-details-marker { display: none; }
.auth details.lost:not([open]) summary::before { content: "·"; color: var(--muted); font-weight: 400; margin-right: 6px; }
.auth details.lost[open] { flex-basis: 100%; margin-top: 10px; text-align: left; font-size: 13.5px; }
.auth details.lost p { margin: 8px 0 0; } .auth details.lost p.lq { color: var(--text); font-weight: 650; }
.auth details.lost a, .auth p.hint.nokey a { color: var(--accent-ink); font-weight: 650; }
.auth p.hint.nokey { margin-top: 6px; }
.av2.avn, .signed-in .av2.avn { background: var(--sunken); color: var(--muted); box-shadow: inset 0 0 0 1px var(--border); }
.av2.avn .ic { display: inline-grid; place-items: center; } .av2.avn svg { width: 14px; height: 14px; }
.sessbar { position: fixed; z-index: 60; left: 50%; top: 12px; transform: translateX(-50%); width: min(660px, calc(100% - 24px)); display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; padding: 12px 14px; border-radius: 12px; background: var(--surface); color: var(--text); border: 1px solid color-mix(in srgb, var(--warn) 45%, var(--border)); box-shadow: 0 18px 44px -16px rgba(0, 0, 0, .45); }
.sessbar .sb-m { display: flex; align-items: flex-start; gap: 10px; flex: 1 1 300px; min-width: 0; }
.sessbar .sb-m > .ic { flex: none; color: var(--warn); margin-top: 2px; }
.sessbar p { margin: 0; font-size: 13.5px; line-height: 1.45; }
.sessbar .sb-left { flex: none; font-weight: 700; font-size: 13px; color: var(--warn); white-space: nowrap; }
.sessbar .sb-a { flex: none; }
.sessbar > [role="status"] { flex-basis: 100%; } .sessbar > [role="status"]:empty { display: none; }
@media print { .sessbar { display: none; } }
@media (max-width: 1023px) { .signed-out .auth.start { margin-bottom: calc(76px + env(safe-area-inset-bottom)); } }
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
const USED = keysUsedIn(SCRIPT + SIGNIN_JS + TODAY_JS + SECURITY_TOP_JS + NOTE_JS + PAYMENT_JS + HELD_JS + SIGN_CARD_JS + KYB_JS + AGREEMENT_JS + EVENTS_JS + OPS_JS + PILOT_KEYS_JS + PILOT_ASKS_JS + START_JS + WELCOME_JS + CLOSING_JS + FOOL_JS + REPORT_JS + FOUNDER_JS + OWN_INVOICE_JS + OPENING_JS + LIVE_JS + TRACE_JS + HOLDS_JS + OUTSIDE_JS + MAIL_LEFT_JS + RECON_JS + WAYS_JS + BILL_CALL_JS + OWN_BANK_JS + FIX_JS + SHELL_JS + UI_JS + CHARTS_JS + OVERVIEW_PLUS_JS + COMPANY_JS + MONEY_JS + PILOT_JS + SHADOW_JS + STILL_JS + PASSPORTS_JS + EXIT_JS + REGISTER_JS + PQ_JS + SUPPLIERS_JS + ORDERS_JS + FINDER_JS + INCIDENT_JS + BOOK_CODES_JS + STOPPED_JS + BATCH_OUT_JS + STOPPED_LINE_JS + WALLET_JS + REGISTRY_JS + TOKEN_LIFE_JS + AWX_UI_JS + AWX_JS + BATCH_STEP_JS + CHANGE_STEP_JS + PROPOSED_CHANGE_JS + SPC_JS + DOSSIER_JS + RECORDS_JS + PEOPLE_JS + GOV_JS + WAIT_JS + LAPTOPS_JS + MAY_JS + PROOF_JS + PRINT_CHECKS_JS + BODY);

/** The page's one stylesheet: each view's own rules on the look's scale (consoleLook.ts flatten), then the look. Made once per isolate. */
let css = "";
const pageCss = (): string => (css ||= flatten(PAYABLES_CSS + EXTRA_CSS + BATCH_CARD_CSS + CLOUD_CSS + UI_CSS + CHARTS_CSS + COMPANY_CSS + WALLET_CSS + REGISTRY_CSS + TABLE_CSS + TOKEN_LIFE_CSS + AWX_UI_CSS + AWX_CSS + PROPOSED_CHANGE_CSS + PARTNER_VIEW_CSS + SHELL_CSS + VOICE_CSS + OVERVIEW_PLUS_CSS + COLOR_CSS + MONEY_CSS + PILOT_CSS + VALUE_CSS + EXIT_CSS + SUPPLIERS_CSS + FINDER_CSS + INCIDENT_CSS + BOOK_CODES_CSS + ONBOARD_CSS + SECURITY_CENTRE_CSS + KYB_CSS + AGREEMENT_CSS + EVENTS_CSS + OPS_CSS + PILOT_KEYS_CSS + PILOT_ASKS_CSS + HOLDS_CSS + OUTSIDE_CSS + MAIL_LEFT_CSS + RECON_CSS + WAYS_CSS + BILL_CALL_CSS + OWN_BANK_CSS + FIX_CSS + SECURITY_SETTINGS_CSS + ENCRYPTED_CSS + SETTINGS_CSS + READING_CSS + SANDBOX_MORE_CSS) + CONSOLE_LOOK + RECORDS_CSS + GOV_CSS + WAIT_CSS + LAPTOPS_CSS + MAY_CSS + PROOF_CSS + NEWS_CSS + START_CSS + WELCOME_CSS + STAGE_CSS + OWN_INVOICE_CSS + FAST_CSS + HUB_CSS + CLOSING_CSS + FOOL_CSS + REPORT_CSS + FOUNDER_CSS + OPENING_CSS + LIVE_CSS + TRACE_CSS + FAQ_CSS + SEAL_CSS + EVERYONE_CONSOLE_CSS + PRINT_CHECKS_CSS + CARD_LIVE_CSS + STILL_CSS + DOOR_CSS);

/**
 * What the page is told about this cloud, in its config tag: which accounts one may log in with, whether it holds the
 * demo company, and which ways of telling people are set up (never a secret: names and yes or no).
 */
export interface ConsoleConfig { /** The version this page came with: a tab left open sees that a newer one is served. */ version?: string; origin: string; rpId: string; mailDomain: string; engine?: boolean; trial?: boolean; idps?: string[]; guest?: boolean; tells?: { email: boolean; push: boolean } }

/**
 * What a host of its own puts under the Connections page: the script of a function moreConnections(m,q) that gives one card
 * (cloud/node-host/azure/m365Card.ts). Set before the first page is asked for. The Worker sets none, and its page is as it was.
 */
export const MORE_IN_CONSOLE = { connections: "" };

/** The console's page: one document, its config in a meta tag (the origin, the passkey RP id, the mail domain, whether the cloud runs an engine). */
export function consolePage(n: string, cfg: ConsoleConfig): string {
  // Both languages' words (the console's only) as JSON: the script picks English unless the person chose Dutch.
  const keep = (k: string) => consoleKeys(k as keyof typeof MESSAGES.en) || USED.has(k);
  const cat = (lang: "nl" | "en") => ({ lang, m: Object.fromEntries(Object.entries(MESSAGES[lang]).filter(([k]) => keep(k))), ...(lang === "nl" ? { data: DATA_NL, f: FINDING_SENTENCES, x: NL_EXACT, p: NL_PATTERNS } : { data: {} }) });
  const catalogues = JSON.stringify({ nl: cat("nl"), en: cat("en") }).replace(/</g, "\\u003c");
  const names = (lang: "nl" | "en") => Object.fromEntries(Object.entries(LEDGER_ACCOUNTS).map(([k, v]) => [k, (lang === "nl" ? ACCOUNT_NAMES_NL[k] ?? v : v).replace(/\s*\(.*\)$/, "")]));
  const accounts = JSON.stringify({ en: names("en"), nl: names("nl") }).replace(/</g, "\\u003c");
  const script = SCRIPT.replace("__SESSION__", () => SESSION_JS).replace("__CATALOGUES__", () => catalogues).replace("__ACCOUNTS__", () => accounts).replace("__I18N__", () => I18N_JS + NL_JS + SAY_JS + EASY_JS + KEEPER_JS + READ_JS + SIGN_SAY_JS).replace("__EVENT_LINE__", () => EVENT_LINE_JS).replace("__NL_PATHS__", () => NL_DATA_PATHS.toString()).replace("__ICONS__", ICON_SET(ICONS)).replace("__MORE_CONNECTIONS__", () => (MORE_IN_CONSOLE.connections ? "{const more=await moreConnections(m,q);if(!onPage())return;view().append(more)}" : "")).replace("__UI__", () => FAST_JS + SEAL_JS + SIGNIN_JS + TODAY_JS + NEWS_JS + SECURITY_TOP_JS + NOTE_JS + PAYMENT_JS + HELD_JS + SIGN_CARD_JS + KYB_JS + AGREEMENT_JS + EVENTS_JS + OPS_JS + PILOT_KEYS_JS + PILOT_ASKS_JS + START_JS + WELCOME_JS + FOUNDER_JS + OPENING_JS + LIVE_JS + CLOSING_JS + FOOL_JS + REPORT_JS + TRACE_JS + HOLDS_JS + OUTSIDE_JS + MAIL_LEFT_JS + RECON_JS + WAYS_JS + BILL_CALL_JS + OWN_BANK_JS + FIX_JS + SHELL_JS + FAQ_JS + TABLE_JS + RATIONALE_WORDS_JS + "\n" + INVOICE_LIST_JS + "\n" + UI_JS + CHARTS_JS + OVERVIEW_PLUS_JS + COMPANY_JS + MONEY_JS + PILOT_JS + SHADOW_JS + STILL_JS + PASSPORTS_JS + EXIT_JS + REGISTER_JS + PQ_JS + SUPPLIERS_JS + ORDERS_JS + FINDER_JS + INCIDENT_JS + BOOK_CODES_JS + STOPPED_JS + BATCH_OUT_JS + STOPPED_LINE_JS + WALLET_JS + REGISTRY_JS + TOKEN_LIFE_JS + AWX_UI_JS + AWX_JS + BATCH_STEP_JS + CHANGE_STEP_JS + PROPOSED_CHANGE_JS + CONNECTIONS_LOGOS_JS + CONNECTIONS_VIEW_JS + MORE_IN_CONSOLE.connections + DOSSIER_JS + RECORDS_JS + GOV_JS + WAIT_JS + LAPTOPS_JS + MAY_JS + PROOF_JS + OFFBOARDING_VIEW_JS + CONTINUITY_VIEW_JS + PQ_HYBRID_JS + KEYLOG_VIEW_JS + APPROVAL_LOG_VIEW_JS + APPROVAL_ANSWER_JS + PARTNER_VIEW_JS + SPC_JS + SECURITY_CENTRE_JS + SECURITY_SETTINGS_JS + ENCRYPTED_JS + SETTINGS_JS + READING_JS + COMPANY_MARK_JS + STAGE_JS + HUB_JS + SANDBOX_MORE_JS + OWN_INVOICE_JS + GUARD_VIEW_JS + VOICE_JS + PRINT_CHECKS_JS + PEOPLE_JS)
    // The tables of words of the first file that say Face ID go through fid() above, each right after it stands. One's own invoice loads later and asks for itself (./consoleOwn.ts owi).
    .replace(/^const (WL_W|WLP_W|SI_W|SG_W|TD_W|PP_W|HU_W|HO_W|BLC_W|BO_W)=.*$/gm, "$&\nfid($1[L.lang]);").replace(/^const aw=/m, "fid(AWX_W[L.lang]);\n$&");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${APP_ICON_LINKS}${PREVIEW_TAGS}
<meta name="color-scheme" content="light dark"><meta name="robots" content="noindex, follow">
<meta name="purser-cloud" content="${escAttr(JSON.stringify({ ...cfg, t0Close: T0_CLOSE, pilot: DESIGN_PARTNER_URL, privacyNotice: PRIVACY_NOTICE.version, privacyUrl: `${SITE_ORIGIN}${PRIVACY_NOTICE.path}`, privacyUrlNl: `${SITE_ORIGIN}${PRIVACY_NOTICE.pathNl}`, terms: PILOT_TERMS.version, site: SITE_ORIGIN }))}">
<title>Purser Cloud</title><meta name="description" content="${escAttr(tr("en", "cs.what_cloud"))}">
<style nonce="${n}">${pageCss()}</style></head><body class="signed-out">
${BODY}
${CARD_ART_DEFS}
<script type="module" nonce="${n}">${ttDefaultJs(["/sw.js", PQ_WORKER_PATH])}${named(script)}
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
  // 11 Dec 2026 (the owner, on an iPhone: "not found"): with a trailing slash too, as a phone or a chat app may add one.
  if (url.pathname === ADMIN_PASSKEY_PATH || url.pathname === `${ADMIN_PASSKEY_PATH}/`) {
    const n = nonce();
    return new Response(adminPasskeyPage(n, { rpId: env.rpId }), { status: 200, headers: { ...PAGE_HEADERS, "content-security-policy": adminPasskeyCsp(n) } });
  }
  // Where a CFO says no to their own removal, with their passkey and no sign-in (./cfoStop.ts): its own strict CSP.
  if (url.pathname === CFO_STOP_PATH || url.pathname === `${CFO_STOP_PATH}/`) {
    const n = nonce(), nl = /^nl\b/i.test(req.headers.get("accept-language") ?? "");
    return new Response(cfoStopPage(n, { rpId: env.rpId, nl }), { status: 200, headers: { ...PAGE_HEADERS, vary: "accept-language", "content-security-policy": cfoStopCsp(n) } });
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
