// The hands-on page at /try: a visitor starts a test company of their own on Purser's real engine, files an invoice
// and watches the engine work. One page with one script under the console's nonce policy (cloud/src/console.ts): no
// inline handlers, no 'unsafe-inline', every value from the API put on the page as text (textContent through el()),
// never as HTML. English only; every word is in cloud/src/tryCopy.ts.
//
// The script, for whoever adds screens 3 to 6:
// - State lives in one object, S ({tenant, session, visitor_token, expires_at, pool, mode, screen, after}), kept in
//   sessionStorage under one key (try/catch: when storage throws it stays in memory only).
// - Screens are registered with screen(name, {heading, band?, draw(box, arg)}) and shown with show(name, arg), which
//   draws the band (after the start), the heading, then the screen, and moves focus to the heading.
// - api(method, path, body) carries the session and renews it once on a 401; renew() is the one renewal
//   (POST /v1/try/session), single-flight; a 410 shows the "gone" screen.
// - The poller (pollStart, pollDone) reads GET /v1/engine/events every 1,000 ms while a request is in flight and once
//   more 1 s after it returned; never while the page is hidden; it stops at its first 401 and renews once; a 429
//   slow_down waits retry_ms.
// - Timers exist for three things only (a test holds this): pollTimer, renewTimer (two minutes before the session
//   ends) and askTimer (the running time of an open Claude call). A request still out after 30 s is seen by the poller's
//   own tick (pollStart's onSlow), which adds one calm line; no other timer.
// - Screens 3 (approve) and 4 (pay) sign and pay: the pure helpers are SIGN_JS (below, tested in Node). Screen 3 pays
//   as signed in the approval's own tap; screen 4 (after paid, from screen 5's link) lets the visitor change the terms.
//   S also keeps the proposal ({id, challenge, terms_sha256, invoice}) and the approval's credential (cred) for screen
//   4, and the pay route's settled answer for screen 5.
// - Screen 5 (books) draws three blocks, each when its own reads return: the payment, this invoice's journal lines and
//   its files (pure helpers: BOOKS_JS, tested in Node); not fed (settled.fed false), the books say they are not in yet;
//   settled.error shows the engine's words and the retry route on the visitor's button. Files fetched with the session
//   open from blob URLs (BLOBS), revoked on the next screen. Screen 6 (company): the export, start again, the runs.
// - Icons are SVG elements made one by one with createElementNS from shape data (src/ui/icons.ts), never from markup.
// A comment inside a page's script stands as ${/* … */""} (25 Dec 2026): it stays here to read and is in neither the
// page nor the Worker's bundle, which carried 130 KB gzipped of such comments.
import { ICON_LINKS } from "./brand.js";
import { previewTags } from "../../src/ui/meta.js";
import { TRY_FULL_PATH } from "../../src/lib/tryRedirect.js";
import { consoleCsp } from "./console.js";
import { SITE_HEADER_CSS, SITE_ORIGIN, siteHeader } from "./siteHeader.js";
import { SCRIPT as SCRIPT_COPY, TRACE } from "./tryCopy.js";
import { CASH } from "./tryCopy.js";
import { APPROVE, BAND, INBOX, RECEIPT, FX_HOLD, WORK_CHECKS, BOOKS, COMPANY, ENDED, FX_CARD, GONE, GUIDE, PAYOUT_CARD, INVOICE, INVOICE_FIELDS, LIVE, METHOD, OPEN, FINISH_LINKS, PAY, PROOF_BAND, PROPOSAL_FIELDS, RECORDED, RUN, FLOOR_HOLD, SAME_STEP, START, STEPS, TAMPER, WHY, WORK } from "./tryCopy.js";
import { TWO_LOCKS, VERIFY_YOURSELF, AGENTS, CHOOSE, PILOT_INVITE, SECOND } from "./tryCopy.js";
import { TRY_ALONE_LIMIT } from "../../src/config/policy.js";
import { EVENT_LINE_JS } from "./tryEvents.js";
import { AGENT_TRACE_JS } from "./try/agentTrace.js";
import { AMOUNT_JS } from "./try/amount.js";
import { WHY_JS } from "./try/why.js";
import { DID_CSS, DID_KIT_JS, DID_SCREEN_JS, didGlobals } from "./try/books.js";
import SUITE from "../../docs/assets/test-summary.json" with { type: "json" };
import { RUN_JS, RUN_UI_JS, START_CSS, START_JS, STEP_PROOF, TOUR_JS } from "./try/run.js";
import { PROOF_FIGURES } from "./try/proof.gen.js";
import { WORST_CASE_DOC, WORST_CASE_HEADLINE, WORST_CASE_LINE } from "../../src/evals/worstCase.js";
import { TOKENS } from "../../src/redesign/ui.js";
import { ICONS } from "../../src/ui/icons.js";
import { MORE } from "../../src/ui/payablesKit.js";
import type { CloudEnv } from "./app.js";
import { FILM_URL, TRY_VIDEO } from "../../src/config/brand.js";
import { presentExtra, V2_COPY } from "./try/presentMode.js";
import { VIS_CSS, visScript } from "./try/visuals.js";
import { NEG_CSS, NEG_TRY_JS, negKitJs } from "./try/negotiateKit.js";
import { SAMPLES } from "./engine/samples.gen.js";
import { AGENTS_CSS, AGENTS_JS } from "./try/agentsScene.js";
import { ENTRY_CSS, ENTRY_JS } from "./try/entry.js";
import { KEY_STEP_JS } from "./keyStep.js";
import { ONE_SLIP_CSS, oneSlipScript, type SlipExample } from "./try/oneSlip.js";
import { SLIP_COPY, type SlipLang } from "./try/oneSlipCopy.js";
import { SAMPLE_SHA256 } from "../../src/redesign/homeDemo.js";
import { SEAL_CSS, SEAL_JS } from "../../src/ui/seal.js";
import { SITE_LAST_CSS } from "../../src/ui/siteLook.js";
import { PQ_API_JS, PQ_LEG_JS, PQ_WORKER_PATH } from "./pqHybridUi.js";
import { ttDefaultJs } from "../../src/ui/trustedTypes.js";
import { SAY_JS } from "./everyone.js";
import { AGENT_ICON } from "../../src/ui/agentMark.js";
import { DEMO } from "./try/agentsDemo.js";

/**
 * Recorded real runs on the site (kit11, package.json's homepage): its /runs, for when the demo is busy or paused, and
 * screen 6's dated links to single runs (/runs#<key>, keys and dates from src/redesign/runs.ts, held there by a test).
 */
export const RUNS_URL = `${SITE_ORIGIN}/runs`;
/** The site's proof page (src/redesign/proof.ts, served at /proof on the same origin): screen 6's last link. */
export const PROOF_URL = new URL("/proof", RUNS_URL).href;
/** "Verify this payment yourself" (15 Nov): the site's /verify, which checks the proof file in the visitor's browser. */
export const VERIFY_URL = new URL("/verify", RUNS_URL).href;

const CSS = `${TOKENS.replace("url(assets/", "url(/assets/")}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-padding-top: 84px; } /* 14 Nov: a focus that scrolls keeps its control clear of the sticky nav */
body { margin: 0; background: var(--bg); color: var(--text); font: 400 16px/1.5 var(--font); -webkit-font-smoothing: antialiased; overflow-x: hidden; }
main { max-width: 560px; margin: 0 auto; padding: 0 var(--gut); }
${/* 12 Nov: the page's own brand line gave way to the site's header (cloud/src/siteHeader.ts, its style after this one). */""}
main { padding-bottom: 56px; overflow-x: clip; }
${/* Screen 0: cloud/src/try/run.ts START_CSS (14 Nov). */""}
h1 { font-size: 28px; line-height: 1.15; letter-spacing: -.02em; margin: 20px 0 12px; }
h1:focus { outline: none; }
p { margin: 0 0 12px; }
.lede { color: var(--muted); font-size: 16px; }
.muted { color: var(--muted); }
.band { display: flex; flex-wrap: wrap; gap: 2px 8px; margin: 8px 0 0; padding: 8px 12px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); color: var(--muted); font-size: 14px; }
.band .mode { color: var(--text); font-weight: 600; }
.band .mode.live { display: inline-flex; align-items: center; gap: 6px; padding: 0 8px; border: 1px solid var(--border); border-radius: 999px; background: var(--surface); color: var(--text); font-weight: 600; } /* 14 Nov, jury: a neutral pill with an accent dot; the warm colour under "test money" read as an error */
.band .mode.live::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--muted); }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 44px; padding: 0 16px; border-radius: 999px; font: 600 16px/1.2 var(--font); text-decoration: none; border: 1px solid var(--border); background: var(--surface); color: var(--text); cursor: pointer; }
.btn.primary { background: var(--muted); color: var(--btn-ink, var(--text)); border-color: var(--track); } /* 30 Nov audit: dark ink on the light dark-mode accent, as Home's primary button (src/ui/premium.ts --btn-ink); white on #3fd0bf was 1.86:1 */
.btn.big { min-height: 52px; padding: 0 24px; font-size: 16px; margin-top: 8px; }
.btn:disabled, .btn[aria-disabled="true"] { opacity: .55; cursor: progress; }
.btn.skel { min-height: 46px; border-radius: 14px; border-color: transparent; background: var(--card); }
.btn:focus-visible, a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.link { background: none; border: 0; padding: 0; font: inherit; color: var(--text); cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
a { color: var(--text); }
main .tabs { display: flex; gap: 4px; padding: 4px; margin: 4px 0 16px; background: var(--sunken); border-radius: 999px; }
main .tabs button { flex: 1; min-height: 40px; border: 0; border-radius: 999px; background: none; color: var(--muted); font: 600 16px/1.2 var(--font); cursor: pointer; }
main .tabs button[aria-selected="true"] { background: var(--surface); color: var(--text); }
.samples { display: grid; gap: 8px; }
.samples .btn { justify-content: flex-start; text-align: left; border-radius: 14px; padding: 12px 16px; font-weight: 600; }
.samples .btn { display: grid; gap: 2px; justify-items: start; }
.samples .btn .st { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.samples .btn .here { padding: 1px 8px; border-radius: 999px; background: var(--accent-soft); color: var(--text); font-size: 14px; font-weight: 600; }
.samples .btn .sh { color: var(--muted); font-size: 14px; font-weight: 400; }
.payrow { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px; margin-top: 14px; }
.payrow .paynote { margin: 0; flex: 1 1 200px; color: var(--muted); font-size: 14px; }
.payrow .btn.big { margin-left: auto; }
.payrow .btn.big { margin-top: 0; }
${/* 15 Nov polish: in a column the note's 200px basis became 200px of height (a gap above Pay at 390 px). */""}
@media (max-width: 520px) { .payrow { flex-direction: column; align-items: stretch; } .payrow .paynote { flex: none; } .payrow .btn.big { margin-left: 0; } }
.skip { position: absolute; left: 12px; top: -60px; z-index: 100; padding: 10px 14px; border-radius: 10px; background: var(--text); color: var(--bg); font-weight: 600; text-decoration: none; }
.skip:focus { top: 12px; }
.samples .btn[aria-pressed="true"] { border-color: var(--track); background: var(--accent-soft); }
.panel + .panel + .btn.big { margin-top: 16px; }
form { display: grid; gap: 12px; }
.f { display: grid; gap: 4px; min-width: 0; align-content: start; }
.f label { font-size: 14px; font-weight: 600; color: var(--muted); }
.two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.two > .f { min-width: 0; }
${/* The currency beside the amount, one control (15 Nov). */""}
.amtrow { display: flex; gap: 6px; min-width: 0; }
.amtrow select { flex: none; width: 84px; padding: 0 8px; }
.amtrow input { flex: 1; }
.writeh { margin-top: 10px; }
.trick { font-size: 14px; }
input, select { width: 100%; min-width: 0; height: 46px; padding: 0 12px; font: 400 16px/1.2 var(--font); color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: 12px; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.hint { font-size: 14px; color: var(--muted); margin: 0; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r); padding: 16px; }
.live { list-style: none; margin: 0; padding: 0; }
.live li { display: grid; grid-template-columns: 1fr auto; gap: 0 12px; padding: 8px 0; border-top: 1px solid var(--border); font-size: 14px; line-height: 1.4; }
.live li:first-child { border-top: 0; }
.live:not(.open) li.fold, .live:not(.open) li.past { display: none; }
.live .who { font-weight: 600; }
.live .claude .who { color: var(--claude); }
.live .money .who { color: var(--ok); }
.live .sign .who { color: var(--text); }
.live .what { grid-column: 1; color: var(--muted); overflow-wrap: anywhere; }
.live .agent .what { color: var(--text); }
.live .own { color: var(--muted); }
.live .ownw, .live .enf { color: var(--faint); font-size: 14px; }
.live .enf { grid-column: 1; }
.live .t { grid-column: 2; grid-row: 1 / span 2; color: var(--faint); font-variant-numeric: tabular-nums; font-size: 14px; }
.steps { margin-top: 4px; font-size: 14px; }
.result { margin-top: 20px; }
.card[hidden]:first-child + .result { margin-top: 0; }
.result .big { font-size: 18px; font-weight: 600; margin: 0 0 4px; }
${/* 15 Nov: the Checker's own steps (folded, one line each) and the same invoice through the always-pay script. Tokens only. */""}
.agentic { margin-top: 16px; display: grid; gap: 10px; }
${/* 15 Nov (jury, 1440 px): the step bar shown after the answer (cloud/src/try/visuals.ts) kept clear of the script button. */""}
.screen.work > .vflow { margin-top: 24px; }
.agentic details.trace { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); padding: 0 14px; }
.agentic details.trace > summary { min-height: 44px; display: flex; align-items: center; cursor: pointer; font-size: 14px; font-weight: 600; color: var(--muted); }
.agentic ol.trace { list-style: none; margin: 0 0 10px; padding: 0; }
.agentic ol.trace li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 10px; padding: 7px 0; border-top: 1px solid var(--border); font-size: 14px; line-height: 1.4; }
.agentic ol.trace li.claude .tw { color: var(--claude); }
.agentic ol.trace li.decision .tw, .agentic ol.trace li.rails .tw { color: var(--text); font-weight: 600; }
.agentic .tw { overflow-wrap: anywhere; }
.agentic .tsub { display: block; color: var(--faint); font-size: 14px; font-weight: 400; }
.agentic .own { color: var(--muted); font-weight: 400; }
.agentic .rf { margin-left: 6px; color: var(--bad); font-size: 14px; }
.agentic .t { color: var(--faint); font-variant-numeric: tabular-nums; font-size: 14px; white-space: nowrap; }
.agentic .cmpb { justify-self: start; }
.agentic [hidden] { display: none !important; }
.agentic .cmp { outline: none; }
.agentic .sides { display: grid; grid-template-columns: 1fr; gap: 10px; }
@media (min-width: 560px) { .agentic .sides { grid-template-columns: 1fr 1fr; } }
.agentic .side { border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; background: var(--sunken); font-size: 14px; line-height: 1.4; }
.agentic .side p { margin: 0 0 4px; }
.agentic .side .sh { font-weight: 600; }
.agentic .side .rl { font-weight: 600; }
.agentic .side .rule { color: var(--faint); font-size: 14px; margin: 0; }
.agentic .verdict { margin: 10px 0 4px; font-weight: 600; font-size: 14px; }
.agentic .closing { margin: 0; color: var(--muted); font-size: 14px; line-height: 1.45; }
${/* A line aimed at the AI, flagged by the engine (15 Nov): calm, under the answer. */""}
.result .flagged { display: flex; gap: 8px; align-items: flex-start; margin: 10px 0 0; padding: 10px 12px; border-radius: 12px; background: var(--sunken); border: 1px solid var(--border); font-size: 14px; line-height: 1.45; }
.result .flagged .i { flex: none; margin-top: 1px; color: var(--text); }
.result .ok { color: var(--ok); }
.result .bad { color: var(--bad); }
.result ul { margin: 0 0 12px; padding-left: 20px; }
${/* 14 Nov (owner): why Purser holds or refuses, big and first; the evidence side by side, the changed value marked; the
   rule in one line; the details folded. Existing tokens only. */""}
.why { margin: 0 0 14px; }
.why .head { display: flex; gap: 10px; align-items: flex-start; margin: 0 0 12px; font-size: 24px; line-height: 1.25; font-weight: 600; letter-spacing: -.01em; color: var(--bad); }
.why .head .i { margin-top: 3px; }
.why.flag .head { color: var(--text); }
.why .cmp { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; margin: 0 0 12px; }
.why .cmp div { padding: 10px 12px; border-radius: 12px; background: var(--sunken); border: 1px solid var(--border); min-width: 0; }
.why .cmp dt { font-size: 14px; font-weight: 600; color: var(--muted); margin: 0 0 2px; }
.why .cmp dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.why .cmp mark { background: var(--bad-soft); color: var(--bad); border-radius: 4px; padding: 0 3px; }
.why .said { margin: 0 0 12px; font-weight: 600; }
.why .rule { margin: 0; color: var(--muted); }
${/* 17 Nov: the cash check's hold (drawCash): the reason in the text colour, the figures in a calm grid, the one that breaks the floor marked. */""}
.why.cashctx .head { color: var(--text); }
.why.cashctx .head .i { color: var(--bad); }
.why.cashctx .cmp { grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
.why.cashctx .cashnext { margin: 12px 0 0; padding: 12px 14px; border-radius: 12px; border: 1px solid var(--border); background: var(--surface); }
.why.cashctx .cashnext .nh { margin: 0 0 6px; font-weight: 600; }
.why.cashctx .cashnext ul { margin: 0; padding-left: 20px; }
.why.cashctx .cashnext li + li { margin-top: 4px; }
.why.cashctx .cashtest { margin: 10px 0 0; }
.why.cashctx details { margin-top: 12px; }
.why details ul { margin: 8px 0 0; padding-left: 20px; color: var(--muted); font-size: 14px; }
.note { padding: 12px 14px; border-radius: 12px; background: var(--bad-soft); color: var(--text); }
details { margin: 12px 0; }
details summary { cursor: pointer; color: var(--muted); font-size: 14px; }
dl.read { display: grid; grid-template-columns: auto 1fr; gap: 4px 16px; margin: 8px 0 0; font-size: 14px; }
dl.read dt { color: var(--muted); }
dl.read dd { margin: 0; overflow-wrap: anywhere; }
${/* The rail of the seven steps, on top of every screen after the start: a dot per step on one line, the steps done
   filled, the current one lit with a halo and its name beside the rail. */""}
.progw { display: flex; align-items: center; gap: 12px; margin: 6px 0 26px; }
.prog { flex: 1; display: flex; list-style: none; margin: 0; padding: 0; }
.prog li { flex: 1; display: grid; place-items: center; height: 16px; background: var(--card); }
.prog li:first-child { background-size: 50% 2px; background-position: right center; }
.prog li:last-child { background-size: 50% 2px; background-position: left center; }
.prog li::before { content: ""; width: 9px; height: 9px; border-radius: 50%; background: var(--surface); border: 2px solid var(--border); }
.prog li.done { background-image: var(--card); }
.prog li.done::before { background: var(--muted); border-color: var(--track); }
.prog li.on::before { width: 13px; height: 13px; background: var(--muted); border-color: var(--track); }
.prog li { position: relative; }
.prog li .lbl { position: absolute; top: 19px; left: 50%; transform: translateX(-50%); font-size: 14px; line-height: 1; color: var(--muted); white-space: nowrap; }
.prog li.on .lbl { color: var(--text); font-weight: 600; }
.openl { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 12px 0 0; }
.openl .btn { min-height: 44px; }
.openl[hidden] { display: none; }
${/* Screens 1 to 6 in the start's look: the brand's band behind the top of the page, each screen in a soft card that
   slides in; a card inside it is a quiet panel. */""}
body:not(:has(.screen.start)) { background: var(--card); }
.screen:not(.start) { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 20px; }
.screen:not(.start) .card { background: var(--bg); box-shadow: none; border-radius: 14px; }
main > h1 {  }
.screen {  }

${/* Screen 2: the invoice as the engine's answer has it, its rows lit one by one once the answer is in. */""}
.inv { margin: 14px 0 4px; padding: 14px 16px; }
${/* Screen 2 while the request is in flight: who reads (with the open call's running time), and the card's skeleton. */""}
.reading { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--muted); font-size: 16px; }
.reading .n { color: var(--faint); font-variant-numeric: tabular-nums; font-size: 14px; }
.reading .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.inv.skel .rows > div { animation: none; }
.inv.skel .sk { display: inline-block; width: 7.5em; max-width: 100%; height: .9em; border-radius: 6px; vertical-align: middle;
  background: var(--card); }
.inv.skel .rows > div:nth-child(2) .sk { width: 5em; } .inv.skel .rows > div:nth-child(3) .sk { width: 6em; } .inv.skel .rows > div:nth-child(4) .sk { width: 5.5em; }

${/* A calm word under a field or the form: the danger tone, muted, never a red box. */""}
${/* The supplier and the IBAN while the suppliers load: a shimmering field, nothing in it. */""}
.f.loading input, .f.loading select { color: transparent; background: var(--card); }
.hint.calm { margin: 6px 0 0; color: color-mix(in srgb, var(--bad) 70%, var(--muted)); font-size: 14px; }
.inv .ih { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0 0 6px; font-weight: 600; font-size: 16px; }
.inv .ih .i { color: var(--text); }
.inv .rows { margin: 0; }
.inv .rows > div { display: grid; grid-template-columns: auto 1fr; gap: 12px; padding: 7px 8px; margin: 0 -8px; border-radius: 8px; font-size: 14px;  }
.inv .rows dt { color: var(--muted); }
.inv .rows dd { margin: 0; text-align: right; font-weight: 600; overflow-wrap: anywhere; }
.inv .rows > div:nth-child(2) {  } .inv .rows > div:nth-child(3) {  } .inv .rows > div:nth-child(4) {  } .inv .rows > div:nth-child(5) {  }
.chip { display: inline-flex; align-items: center; gap: 5px; margin-left: auto; padding: 2px 10px; border-radius: 999px; font-size: 14px; font-weight: 600; background: var(--claude-soft); color: var(--claude);  }
.chip .mono { font-weight: 400; opacity: .85; }
${/* Screen 3: the terms as a receipt, the hash in a mono pill; a ring round the button while a step runs (the passkey
   prompt, saving it, the approval; screen 4's pay too), a tick as soon as the approval is back. */""}
.receipt { margin: 4px 0 12px; padding: 16px; border-radius: 14px; background: var(--bg); border: 1px solid var(--border); }
.receipt .amount { margin: 0 0 8px; }
.receipt dl.read { gap: 0; margin: 0; }
.receipt dl.read dt, .receipt dl.read dd { padding: 8px 0; border-top: 1px dashed var(--border); }
.receipt dl.read dd { text-align: right; font-weight: 600; }
${/* 14 Nov: the Airwallex card beside the terms: the live sandbox quote they carry, or the recorded rate and why. */""}
.awx { margin: 0 0 12px; padding: 12px 16px; border-radius: 14px; border: 1px solid var(--border); background: var(--surface); }
.awx.live { border-color: var(--track); }
.awx h3 { margin: 0 0 6px; font-size: 16px; }
.awx dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; margin: 0 0 6px; font-size: 14px; }
.awx dt { color: var(--muted); }
.awx dd { margin: 0; text-align: right; font-weight: 600; overflow-wrap: anywhere; }
.awx dd.mono { font-weight: 400; font-size: 14px; user-select: all; -webkit-user-select: all; }
.awx p { margin: 0; font-size: 14px; color: var(--muted); }
.awx details.fxmore { margin: 8px 0 0; }
.awx details.fxmore > summary { cursor: pointer; font-size: 14px; font-weight: 600; color: var(--text); min-height: 44px; display: flex; align-items: center; }
.awx details.fxmore dl { margin: 4px 0 6px; }
.hashpill { display: inline-block; margin: 10px 0 0; padding: 3px 10px; border-radius: 999px; background: var(--accent-soft); color: var(--text); font-size: 14px; }
.tick { display: flex; align-items: center; gap: 8px; color: var(--ok); font-weight: 600; }
.tick .i {  }
${/* Screen 4 (15 Nov, owner: "it glows red when you change something"): a changed field says so in one small word; the
   refusal is a calm, precise diff: what was signed struck through, what was asked marked, one red word "Refused". */""}
.f .fh { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.f .fh label { margin: 0; }
.f .chg { font-size: 14px; font-weight: 600; color: var(--muted); }
.f.changed input { border-color: var(--text); }
.screen.pay .why.refusal .head, .screen.pay .why.once .head { color: var(--text); font-size: 18px; }
.why .head .no { color: var(--bad); }
.why.once .head .i { color: var(--ok); }
ul.diff { list-style: none; margin: 0 0 12px; padding: 0; display: grid; gap: 6px; }
ul.diff li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; padding: 9px 12px; border-radius: 12px; background: var(--sunken); border: 1px solid var(--border); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
ul.diff .dk { flex-basis: 100%; font-size: 14px; font-weight: 600; color: var(--muted); }
ul.diff s.old { color: var(--muted); }
ul.diff .arr { color: var(--faint); }
ul.diff mark.new { background: none; color: var(--text); font-weight: 600; text-decoration: underline 2px var(--accent); text-underline-offset: 3px; }
.why .sigl { margin: 0 0 8px; color: var(--muted); font-size: 14px; line-height: 1.45; }
.attacks { margin-top: 14px; }
.attacks .ah { margin: 0 0 6px; font-size: 14px; color: var(--muted); font-weight: 600; }
.attacks .acts { margin-top: 0; }
.btn.atk { font-size: 14px; min-height: 40px; padding: 0 14px; }
.btn.atk .i { color: var(--muted); }
.acts.end { margin-top: 14px; }
.proof.xfer { margin: 6px 0 4px; font-size: 28px; line-height: 1.2; font-weight: 600; color: var(--text); font-variant-numeric: tabular-nums; }
${/* Screen 5: a calm stamp, the terms' hash, the books' lines sliding in. */""}
.paidstamp { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin: 2px 0 6px; }
.paidstamp .ring { display: inline-grid; place-items: center; width: 60px; height: 60px; border-radius: 50%; border: 2.5px solid var(--ok); background: var(--ok-soft); color: var(--ok);  }
${/* The stamp is the first thing screen 5 shows once the pay answer is in: the screen does not slide, the stamp lands. */""}
.screen:has(> .paidstamp) { animation: none; }
.paidstamp .hashpill { margin: 0; }
table.lines tbody tr {  }
table.lines tbody tr:nth-child(2) {  } table.lines tbody tr:nth-child(3) {  } table.lines tbody tr:nth-child(4) {  }
table.lines tbody tr:nth-child(5) {  } table.lines tbody tr:nth-child(6) {  } table.lines tbody tr:nth-child(n+7) {  }
${/* Screen 6: what the visit did, three icons; the site's proof page. */""}
ul.did { list-style: none; display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 0 0 14px; padding: 0; }
ul.did li { display: grid; justify-items: center; gap: 6px; padding: 14px 6px; border-radius: 14px; background: var(--bg); border: 1px solid var(--border); font-weight: 600; font-size: 14px;  }
ul.did li:nth-child(2) {  } ul.did li:nth-child(3) {  }
ul.did .dic { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 14px; background: var(--ok-soft); color: var(--ok); }
a.proofl { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; text-decoration: none; }
.i { flex: none; vertical-align: -3px; }
.art { display: inline-grid; place-items: center; width: 56px; height: 56px; border-radius: 18px; background: var(--accent-soft); color: var(--text); margin: 4px 0 8px; }
.art.ok { background: var(--ok-soft); color: var(--ok); }
.art.pop {  }

.amount { font-size: 40px; line-height: 1.1; font-weight: 600; letter-spacing: -.02em; font-variant-numeric: tabular-nums; margin: 4px 0 12px; overflow-wrap: anywhere; }
.short { margin: 12px 0 0; font-size: 14px; color: var(--muted); }
pre.terms { margin: 8px 0 0; padding: 12px; border-radius: 12px; background: var(--sunken); font-size: 14px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.f.big input { height: 60px; font-size: 28px; font-weight: 600; font-variant-numeric: tabular-nums; }
.outcome { margin-top: 16px; }
.stamp { display: inline-block; margin: 0 0 10px; padding: 2px 10px; border: 2px solid var(--bad); border-radius: 8px; color: var(--bad); font-weight: 600; font-size: 16px; }
.layer { margin: 0 0 6px; font-size: 16px; }
.why .hashes { margin: 0 0 12px; display: grid; gap: 2px; }
.hash { margin: 0; font-size: 14px; line-height: 1.6; color: var(--faint); overflow-wrap: anywhere; }
.hash .hl { display: inline-block; min-width: 52px; color: var(--muted); font-family: var(--font); font-weight: 600; }
.hash mark { background: none; color: var(--text); font-weight: 600; }
.verdict { margin: 12px 0 8px; font-weight: 600; }
.proof { margin: 0; font-size: 14px; color: var(--muted); }
pre.raw { margin: 8px 0 0; padding: 12px; border-radius: 12px; background: var(--sunken); font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
.slot:empty { display: none; }
.blk { margin: 12px 0 0;  }
.blk .bh { display: flex; align-items: center; gap: 8px; margin: 0 0 4px; font-weight: 600; font-size: 16px; }
.blk .bh.ok .i { color: var(--ok); }
.blk .bh.bad .i { color: var(--bad); }
.blk .amount { margin: 4px 0 6px; }
.pill { display: inline-block; padding: 1px 10px; border-radius: 999px; font-size: 14px; font-weight: 600; background: var(--sunken); color: var(--muted); }
.pill.ok { background: var(--ok-soft); color: var(--ok); }
.pill.bad { background: var(--bad-soft); color: var(--bad); }
.wait { display: flex; align-items: center; gap: 8px; margin: 12px 0 0; color: var(--muted); font-size: 16px; }
.scroll { overflow-x: auto; }
table.lines { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
table.lines th { text-align: left; font-size: 14px; font-weight: 600; color: var(--muted); padding: 4px 0; }
table.lines td { padding: 4px 0; border-top: 1px solid var(--border); white-space: nowrap; }
table.lines td.en { padding-top: 10px; color: var(--muted); font-size: 14px; white-space: normal; overflow-wrap: anywhere; }
table.lines .r { text-align: right; padding-left: 12px; }
.bal { display: flex; align-items: center; gap: 6px; margin: 10px 0 0; font-weight: 600; font-size: 14px; }
.bal.ok { color: var(--ok); }
.bal.bad { color: var(--bad); }
ul.files, ul.runs { list-style: none; margin: 4px 0 0; padding: 0; display: grid; gap: 8px; }
a.file { display: grid; grid-template-columns: auto 1fr; gap: 0 10px; align-items: center; padding: 10px 12px; border: 1px solid var(--border); border-radius: 12px; text-decoration: none; color: var(--text); }
a.file .i { grid-row: 1 / span 2; color: var(--text); }
a.file .fl { font-weight: 600; }
a.file .fn { font-size: 14px; color: var(--muted); overflow-wrap: anywhere; }
.acts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-top: 16px; }
.acts .btn.big { margin-top: 0; }
ul.runs a { display: grid; padding: 8px 0; text-decoration: none; }
ul.runs .rt { color: var(--text); font-weight: 600; }
ul.runs .rd { font-size: 14px; color: var(--muted); }
${/* try-fixes, 13 Nov. Screen 5's blocks while they load: a skeleton each, never an empty space. */""}
.blk.sk-blk { display: grid; gap: 10px; }
.blk.sk-blk .sk { display: block; height: .95em; border-radius: 6px; background: var(--card); }
.blk.sk-blk .w1 { width: 55%; } .blk.sk-blk .w2 { width: 80%; height: 1.8em; } .blk.sk-blk .w3 { width: 40%; }
.cloudl { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--border); }
.cloudl .hint { margin-top: 6px; font-size: 14px; }
.jsonl { margin: 10px 0 0; font-size: 14px; }
${/* 14 Nov (owner): screen 6 as a finish: the result, the three steps ticking in, the way on, then the records. */""}
.done { margin: 0 0 16px; font-size: 18px; line-height: 1.4; font-weight: 600; }
.done .sk-line { display: block; height: 1.4em; width: 85%; border-radius: 8px; background: var(--card); }
ul.did .dic svg {   }
ul.did li:nth-child(2) .dic svg {  } ul.did li:nth-child(3) .dic svg {  }
.acts.next { margin-top: 18px; }
.btn.proofl { gap: 8px; }
.acts.more { margin: 12px 0 0; }
.acts.more .btn { font-size: 14px; min-height: 40px; padding: 0 14px; }
.acts.more .btn .i { color: var(--muted); }
.records { margin-top: 22px; padding-top: 16px; border-top: 1px solid var(--border); }
.records .muted { margin: 0; font-size: 14px; }
.records .acts { margin-top: 10px; }
.records .link.json { font-size: 14px; }
.againl { margin: 16px 0 0; font-size: 14px; }
.confirm { margin-top: 12px; padding: 12px 14px; border-radius: 12px; background: var(--sunken); }
.confirm .acts { margin-top: 8px; }
${/* The ledger: amounts right-aligned in tabular figures; the side's word only on a phone, where each line stacks. */""}
table.lines td.r { text-align: right; font-variant-numeric: tabular-nums; }
table.lines .side { display: none; color: var(--muted); font-size: 14px; font-weight: 600; }
@media (max-width: 560px) {
  table.lines, table.lines tbody { display: block; width: 100%; }
  table.lines thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
  table.lines tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 10px; align-items: baseline; border-top: 1px solid var(--border); }
  table.lines tr:has(> td.en) { border-top: 0; }
  table.lines td { border-top: 0; padding: 5px 0; }
  table.lines td.en { grid-column: 1 / -1; }
  table.lines td.acct { white-space: normal; overflow-wrap: anywhere; }
${/* Recording mode (1080p, no scroll): the receipt's ids and its PDF button stay on the normal page only. */""}
body.present p.ids, body.present .acts.pdfl, body.present .xfer { display: none; }
  table.lines td.r { padding-left: 0; }
  table.lines td.r.none { display: none; }
  table.lines .side { display: inline; }
}
${/* The answer first, then the steps that led to it (try-fixes, 13 Nov: on a phone the button sat under the steps). */""}
.screen.work { display: flex; flex-direction: column; }
.screen.work > .result { order: -1; margin-top: 0; }
.screen.work > .card { margin-top: 16px; }
${/* A wide screen uses its width (try-fixes, 13 Nov): the answer and its button on the left, the steps beside them. */""}
@media (min-width: 1024px) {
  body:has(.screen.work > .card:not([hidden])) main, body:has(.screen.approve > .card:not([hidden])) main, body:has(.screen.pay > .card:not([hidden])) main { max-width: 1000px; }
  .screen.work:has(> .card:not([hidden])), .screen.approve:has(> .card:not([hidden])), .screen.pay:has(> .card:not([hidden])) { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); column-gap: 28px; align-items: start; }
  .screen.work > *, .screen.approve > *, .screen.pay > * { grid-column: 1; }
  .screen.work > .card, .screen.approve > .card, .screen.pay > .card { grid-column: 2; grid-row: 1 / span 6; margin-top: 0; }
  .screen.work > .result { margin-top: 0; }
  .screen.approve > .btn, .screen.pay > .btn { justify-self: start; }
}
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
@media (max-width: 520px) { .btn.big { width: 100%; } h1 { font-size: 28px; } }
${/* try-steps, 14 Nov (owner: "tighter, more enterprise"). The step screens on one scale: spacing 4/8/12/16/24, radius 16
   for the screen and 12 inside it, one hairline border, no shadow inside a card; one H1 per step, one sentence under
   it, secondary text small and muted; amounts in tabular figures, right-aligned; colour only for status. */""}
body:not(:has(.screen.start)) h1 { font-size: 26px; line-height: 1.2; letter-spacing: -.02em; margin: 16px 0 16px; }
.screen:not(.start) { padding: 24px; }
.screen:not(.start) .card, .receipt, .why .cmp div, a.file, .confirm, .note { border-radius: 12px; }
.screen:not(.start) .card { border-color: var(--border); }
.screen:not(.start) p.muted, .screen:not(.start) .hint { font-size: 14px; line-height: 1.5; }
.result .big { font-size: 18px; line-height: 1.3; letter-spacing: -.01em; margin: 0 0 4px; }
.result .sub { margin: 0 0 4px; color: var(--muted); font-size: 16px; }
.meta { margin: 0 0 16px; color: var(--faint); font-size: 14px; font-variant-numeric: tabular-nums; }
.inv .rows dd, .receipt dl.read dd, dl.read dd { font-variant-numeric: tabular-nums; }
.btn.big { border-radius: 12px; }
${/* The band under the rail: one quiet line, not a box. */""}
.band { margin: 0 0 4px; padding: 0; border: 0; border-radius: 0; background: none; font-size: 14px; color: var(--faint); }
.band .mode { color: var(--muted); }
@media (min-width: 521px) { .band .mode:not(.live)::before { content: "· "; color: var(--faint); } }
${/* The rail: done steps ticked, the current one ringed and named in the text colour, the rest quiet; never backward. */""}
.progw { margin: 8px 0 28px; }
.prog li { height: 18px; }
.prog li::before { width: 10px; height: 10px; box-sizing: border-box; }
.prog li.done::before { width: 16px; height: 16px; }
.prog li.done::after { content: ""; position: absolute; top: 50%; left: 50%; width: 6px; height: 3px; margin: -3px 0 0 -3px; border: solid #fff; border-width: 0 0 2px 2px; transform: rotate(-45deg); }
.prog li.on::before { width: 16px; height: 16px; background: var(--surface); border: 1px solid var(--track); }
.prog li .lbl { top: 22px; font-size: 14px; font-weight: 400; }
.prog li.done .lbl { color: var(--muted); }
.prog li:not(.done):not(.on) .lbl { color: var(--faint); }
.prog li.on .lbl { color: var(--text); font-weight: 600; }
@media (max-width: 420px) { .prog li .lbl { font-size: 14px; } .prog li:not(.on) .lbl { letter-spacing: -.01em; } }
${/* The activity panel: a titled list, a status dot per row by who acted, the time right-aligned in tabular figures. */""}
.card.activity { padding: 14px 16px 12px; }
.activity .ah { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; font-size: 14px; font-weight: 600; color: var(--muted); }
.activity .ah .i { color: var(--faint); }
.activity .live li { grid-template-columns: 8px minmax(0, 1fr) auto; column-gap: 10px; padding: 10px 0; border-top: 0; border-bottom: 1px solid var(--border); font-size: 14px; }
${/* 15 Nov polish: the Activity panel at phone width, a step larger and with air between a line and what code enforced. */""}
@media (max-width: 520px) { .activity .live li { font-size: 14px; line-height: 1.45; padding: 12px 0; } .live .ownw, .live .enf { font-size: 14px; } .live .enf { margin-top: 4px; } .activity .live .t { font-size: 14px; } }
.activity .live li:last-child { border-bottom: 0; }
.activity .live li::before { content: ""; grid-column: 1; grid-row: 1; align-self: center; width: 8px; height: 8px; border-radius: 50%; background: var(--faint); }
.activity .live li.claude::before { background: var(--claude); }
.activity .live li.money::before { background: var(--ok); }
.activity .live li.sign::before { background: var(--muted); }
.activity .live .who { grid-column: 2; font-size: 14px; }
.activity .live .what, .activity .live .enf { grid-column: 2; }
.activity .live .t { grid-column: 3; grid-row: 1; font-size: 14px; text-align: right; min-width: 3.5em; }
.activity .steps { margin-top: 8px; font-size: 14px; }
${/* Approve: the receipt's skeleton while the terms are filed (no jump when they come). */""}
.receipt.skel { display: grid; gap: 14px; }
.receipt.skel .sk { display: block; height: 14px; border-radius: 6px; background: var(--card); }
.receipt.skel .sk.amt { width: 60%; height: 40px; margin: 4px 0 6px; }
.receipt.skel .skr { display: flex; justify-content: space-between; gap: 24px; }
.receipt.skel .skr .sk { width: 30%; } .receipt.skel .skr .sk + .sk { width: 40%; }
.receipt .hashpill { margin-top: 12px; }
.screen.approve .limit { margin-top: 16px; }
${/* try-steps 2 (live run on three devices, 14 Nov): every control at least 44 px tall on a phone or a touch screen, the folds too; the receipt's
   skeleton as tall as the receipt and the lines under it. */""}
@media (max-width: 1023px), (pointer: coarse) {
  main .tabs button { min-height: 44px; }
  .screen:not(.start) .link, a.proofl:not(.btn) { display: inline-flex; align-items: center; min-height: 44px; }
  .acts.more .btn, .btn.atk { min-height: 44px; }
  .hint .link, p .link { vertical-align: middle; }
  .screen:not(.start) details > summary { min-height: 44px; padding: 12px 0; box-sizing: border-box; }
}
.screen:not(.start) details > summary:focus-visible { outline-offset: 0; border-radius: 6px; }
.receipt.skel .sk.pill { width: 112px; height: 22px; border-radius: 999px; margin-top: 4px; }
.skl { display: grid; gap: 10px; margin: 16px 0 0; }
.skl .sk { display: block; height: 14px; border-radius: 6px; background: var(--card); }
.skl .sk:nth-child(1) { width: 85%; } .skl .sk:nth-child(2) { width: 40%; height: 20px; } .skl .sk:nth-child(3) { width: 70%; }
${/* Round 2 (14 Nov, jury): the labels of the invoice and the receipt at 4.5:1 or more on their panel (they were 3.5:1); the
   invoice's rows fade in by opacity only, quickly (the highlight dipped the contrast in dark mode mid-animation); the
   checks that passed, in a quiet list; the hash's start in mono. */""}
.inv .rows dt, .receipt dl.read dt { color: color-mix(in srgb, var(--muted) 60%, var(--text)); }
.inv .rows > div {  }
.inv .rows > div:nth-child(2) {  } .inv .rows > div:nth-child(3) {  } .inv .rows > div:nth-child(4) {  } .inv .rows > div:nth-child(5) {  }

ul.checks { list-style: none; margin: 4px 0 16px; padding: 0; display: grid; gap: 6px; font-size: 14px; }
ul.checks li { display: flex; align-items: flex-start; gap: 8px; }
ul.checks li .i { margin-top: 2px; }
ul.checks li.ok .i { color: var(--ok); }
ul.checks li.next { color: var(--muted); }
ul.checks li.next .i { color: var(--text); }
.sha { font-size: 14px; color: var(--muted); }
${/* 14 Nov (enterprise sheet): screen 1's samples as an inbox table (the row is the button), the approval as a sheet, the
   paid screen as a receipt. One 8 px rhythm, hairline borders, tabular figures right-aligned. */""}
.ihead, .samples.inbox .btn.row { display: grid; grid-template-columns: minmax(0, 2.2fr) minmax(0, 1.1fr) minmax(0, 1fr) minmax(0, .9fr) minmax(0, 1.1fr); column-gap: 16px; align-items: center; }
.ihead { padding: 0 16px 8px; font-size: 14px; font-weight: 600; color: var(--muted); border-bottom: 1px solid var(--border); margin-bottom: 8px; }
.samples.inbox { gap: 0; border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
.samples.inbox .btn.row { border: 0; border-radius: 0; border-top: 1px solid var(--border); padding: 12px 16px; min-height: 56px; background: var(--surface); text-align: left; font-weight: 400; }
.samples.inbox .btn.row:first-child { border-top: 0; }
.samples.inbox .btn.row[aria-pressed="true"] { background: var(--accent-soft); border-color: var(--border); }
.samples.inbox .c { min-width: 0; }
.samples.inbox .sup { display: grid; gap: 2px; }
.samples.inbox .vn { font-weight: 600; }
.samples.inbox .st { font-size: 14px; color: var(--muted); font-weight: 400; }
.samples.inbox .sh { font-size: 14px; color: var(--muted); font-weight: 400; }
.samples.inbox .no { font-size: 14px; color: var(--muted); }
.samples.inbox .amt, .ihead .amt { text-align: right; font-variant-numeric: tabular-nums; }
.samples.inbox .amt { font-weight: 600; }
.samples.inbox .due { color: var(--muted); font-size: 14px; }
@media (min-width: 1024px) { body:has(.samples.inbox) main { max-width: 880px; } }
.rchip { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 14px; font-weight: 600; white-space: nowrap; border: 1px solid transparent; }
${/* 16 Nov: the samples Purser holds on purpose, under their own heading; "Start here" never breaks. */""}
.samples.inbox .igroup { padding: 14px 16px 8px; border-top: 1px solid var(--border); background: var(--sunken); color: var(--muted); font-size: 14px; font-weight: 600; }
.samples.inbox .vn .here { white-space: nowrap; margin-left: 8px; vertical-align: 1px; }
${/* 30 Nov (buyer review, 390 x 844): after "Start the live demo" the next main button sat about 1,369 px down, under the
   seven sample rows. On a phone it now stays in reach, held at the bottom of the screen while the rows scroll past. */""}
@media (max-width: 640px) { .screen.invoice > .btn.primary { position: sticky; bottom: max(12px, env(safe-area-inset-bottom)); z-index: 3; } }
.rchip.ok { background: var(--ok-soft); color: var(--ok); }
.rchip.warn { background: var(--sunken); color: var(--text); border-color: var(--border); }
.rchip.bad { background: var(--bad-soft); color: var(--bad); }
@media (max-width: 720px) {
  .ihead { display: none; }
  .samples.inbox .btn.row { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "sup risk" "meta amt"; row-gap: 6px; }
  .samples.inbox .sup { grid-area: sup; } .samples.inbox .risk { grid-area: risk; justify-self: end; } .samples.inbox .amt { grid-area: amt; }
  .samples.inbox .no { grid-area: meta; } .samples.inbox .due { display: none; }
}
.receipt.sheet { padding: 16px; }
.sheet-h { margin: 0 0 8px; font-size: 14px; font-weight: 600; color: var(--muted); }
.receipt.sheet dl.read.payee { margin: 0 0 8px; padding-bottom: 8px; border-bottom: 1px solid var(--border); }
.receipt.sheet dl.read.payee dt, .receipt.sheet dl.read.payee dd { border-top: 0; padding: 4px 0; }
.receipt.sheet .amount { margin: 8px 0 8px; }
.acts.sign { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 16px; }
.acts.sign .btn.big { margin-top: 0; }
${/* Jury, 17 Nov: .btn's display beat the hidden attribute, so "Don't sign" stayed on screen while signing and paying. */""}
.acts.sign .btn[hidden] { display: none !important; }
.btn.quiet { background: none; border-color: var(--border); color: var(--text); }
p.ids { margin: 8px 0 0; font-size: 14px; }
${/* The receipt's journal: account names wrap, so the debit and credit columns always show (a long name pushed Credit out). */""}
body:not(.present) table.lines td.acct { white-space: normal; overflow-wrap: anywhere; }
${/* Recording mode (1080p, no scroll): the receipt's ids and its PDF button stay on the normal page only. */""}
body.present p.ids, body.present .acts.pdfl, body.present .xfer { display: none; }
@media (min-width: 1024px) { body:has(.screen.books) main { max-width: 880px; } }
.acts.pdfl { margin-top: 8px; }
@media (max-width: 520px) { .acts.sign .btn { width: 100%; } }
${/* Slots for what another change adds (a live quote on Approve, the payout on Paid): nothing until filled. */""}
.slot.quote:not(:empty), .slot.payout:not(:empty) { display: block; margin: 12px 0 0; }
@media (max-width: 520px) {
  .screen:not(.start) { padding: 16px; }
  body:not(:has(.screen.start)) h1 { font-size: 24px; margin: 12px 0 12px; }
  .receipt .amount, .blk .amount { font-size: 34px; }
}
${/* 11 Dec: the journey from the demo to a pilot or Purser Cloud (cloud/src/tryPage.ts journey). The path lights stop by
   stop, the cards and the new features rise in; all of it still, at once, under prefers-reduced-motion. */""}
.jn { margin: 22px 0; padding: 22px; border: 1px solid var(--border); border-radius: 18px; background: var(--card); }
.jn-eb { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--text); font-size: 14px; font-weight: 600; }
.jn h2 { margin: 6px 0 18px; font: 600 24px/1.2 var(--font); letter-spacing: -.02em; }
.jn-stops { position: relative; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; list-style: none; margin: 0 0 20px; padding: 0; }
.jn-stops::before { content: ""; position: absolute; top: 21px; left: 16%; right: 16%; height: 2px; background: var(--border); }
.jn-stops::after { content: ""; position: absolute; top: 21px; left: 16%; height: 2px; width: 0; background: var(--muted); transition: width 1.6s cubic-bezier(.4, 0, .2, 1) .2s; }
.jn.play .jn-stops::after { width: 68%; }
.jn-stop { position: relative; display: grid; justify-items: center; gap: 4px; text-align: center; opacity: .35; transform: translateY(6px); transition: opacity .5s ease, transform .5s ease; transition-delay: calc(var(--i) * .6s + .2s); }
.jn.play .jn-stop { opacity: 1; transform: none; }
.jn-dot { position: relative; z-index: 1; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; background: var(--surface); border: 2px solid var(--border); color: var(--muted); transition: border-color .4s ease, color .4s ease, box-shadow .4s ease; transition-delay: calc(var(--i) * .6s + .2s); }
.jn.play .jn-dot { border-color: var(--track); color: var(--text); }
.jn-p { color: var(--muted); font-size: 14px; line-height: 1.4; }
.jn-cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.jn-card { display: grid; gap: 6px; align-content: start; padding: 16px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); opacity: 0; transform: translateY(10px); transition: opacity .5s ease 1.8s, transform .5s ease 1.8s, box-shadow .2s ease; }
.jn-card.jn-cloud { transition-delay: 2s, 2s, 0s; }
.jn.play .jn-card { opacity: 1; transform: none; }
.jn-pilot { border-color: var(--track); }
.jn-cic { color: var(--text); }
.jn-card h3 { margin: 0; font-size: 16px; }
.jn-card p { margin: 0 0 6px; color: var(--muted); font-size: 14px; line-height: 1.45; }
.jn-go { justify-self: start; }
.jn-newh { margin: 22px 0 10px; font-size: 16px; }
.jn-news { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; list-style: none; margin: 0; padding: 0; }
.jn-news li { display: grid; grid-template-columns: 32px minmax(0, 1fr); gap: 10px; align-items: start; padding: 10px; border-radius: 12px; background: var(--sunken); opacity: 0; transform: translateY(8px); transition: opacity .4s ease, transform .4s ease; transition-delay: calc(var(--i) * .08s + 2.3s); }
.jn.play .jn-news li { opacity: 1; transform: none; }
.jn-news li > span:last-child { display: grid; gap: 2px; font-size: 14px; color: var(--muted); line-height: 1.4; }
.jn-news b { color: var(--text); font-size: 14px; }
.jn-nic { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 9px; background: var(--accent-soft); color: var(--text); }
@media (max-width: 620px) { .jn-stops { grid-template-columns: 1fr; } .jn-stops::before, .jn-stops::after { display: none; } .jn-cards { grid-template-columns: 1fr; } }
@media (prefers-reduced-motion: reduce) { .jn-stop, .jn-card, .jn-news li { opacity: 1; transform: none; transition: none; } .jn-stops::after { width: 68%; transition: none; } }
${/* 11 Dec (Max: "smoother, more animated, tighter"): a motion layer over every screen. The current step breathes, the
   lines and checks arrive one after the other, cards lift under the pointer, the main button carries a slow sheen and
   the paid ring draws itself. All of it is CSS on the existing elements, and all of it stops under reduced motion. */""}

.prog li.on::before {  }
.prog li.done::before {  }
.card, .samples .btn, .inv, .receipt { transition: transform .2s ease, box-shadow .2s ease, border-color .2s ease; }
.screen.start .btn.primary { position: relative; overflow: hidden; background-image: var(--card); background-size: 220% 100%; background-repeat: no-repeat;  }
.btn { transition: box-shadow .2s ease, background-color .2s ease; }
.screen.start .card {  }

${/* Screen to screen (11 Dec): the heading sharpens in as the screen slides; the blocks themselves do not move, so what
   a person reads or taps is where it stays. */""}

#main > h1 {  }
${/* The two locks (11 Dec): open on the approval; on the paid screen each shackle drops in turn, the lock turns green and
   rings once; the second (the post-quantum seal) glows in the accent. */""}

.locks { margin: 12px 0 16px; padding: 14px 16px; border: 1px solid var(--border); border-radius: 16px; background: var(--card); }
.lkh { margin: 0 0 10px; font-size: 14px; font-weight: 600; color: var(--muted); }
.locks ol { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; list-style: none; margin: 0; padding: 0; }
.lk { display: grid; grid-template-columns: 44px minmax(0, 1fr); grid-template-rows: auto auto; gap: 2px 10px; align-items: center; padding: 10px; border-radius: 12px; background: var(--surface); border: 1px solid var(--border); }
.lki { grid-row: 1 / span 2; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 12px; background: var(--sunken); color: var(--muted); }
.lki .shackle { transform: translateY(-3px); transform-box: fill-box; transition: transform .3s ease; }
.lkt { display: grid; gap: 1px; font-size: 14px; color: var(--muted); line-height: 1.35; } .lkt b { color: var(--text); font-size: 14px; }
.lks { grid-column: 2; font-size: 14px; font-weight: 600; color: var(--muted); }
.lk2 .lki { color: var(--text); background: var(--accent-soft); }
.locks.shut .lki { color: var(--ok); background: var(--ok-soft);  }
.locks.shut .lki .shackle {  transform: none; }
.locks.shut .lks { color: var(--ok); }
.locks.shut .lk2 .lki, .locks.shut .lk2 .lki .shackle {  }
.locks.shut .lk1 .lki, .locks.shut .lk1 .lki .shackle {  }
@media (max-width: 520px) { .locks ol { grid-template-columns: 1fr; } }
@media (prefers-reduced-motion: reduce) { .locks.shut .lki, .locks.shut .lki .shackle { animation: none; } }
${/* The start's flow strip: four stops on a line, a light running along it, each stop lighting as it passes. */""}

.flowstrip { position: relative; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; list-style: none; max-width: 560px; margin: 18px auto 22px; padding: 0; }
.flowstrip::before { content: ""; position: absolute; top: 20px; left: 12%; right: 12%; height: 2px; background: var(--line); }
.flowstrip::after { content: ""; position: absolute; top: 16px; width: 10px; height: 10px; border-radius: 50%; background: var(--muted); }
.flowstrip li { position: relative; display: grid; justify-items: center; gap: 6px; text-align: center; }
.fsi { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%; background: var(--surface); border: 1.5px solid var(--border); color: var(--muted);  }
.fsl { font-size: 14px; font-weight: 600; color: var(--muted); line-height: 1.25; }
@media (max-width: 420px) { .fsl { font-size: 14px; } .flowstrip { gap: 4px; } }
@media (prefers-reduced-motion: reduce) { .flowstrip::after { display: none; } .fsi { animation: none; } }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; scroll-behavior: auto !important; } }
`;

/**
 * The page's pure helpers for signing and paying (screens 3 and 4), as plain script: the page carries this text as it
 * is, and test/try-page.test.ts runs the same text in Node. No DOM, no clock, no network.
 * - b64u, fromB64u: base64url, as WebAuthn's ArrayBuffers go to the API and come back.
 * - registrationOf, signedOf: a new passkey and a passkey's signature as @simplewebauthn/server reads them (copied from
 *   the console's credOf, registrationOf and signedOf, the same as src/approve/client.ts serializeRegistration and
 *   serializeAssertion).
 * - hashDiff(a, b): each hash as runs of [text, differs], every character where the two differ marked.
 * - normAmount(raw, like?): an amount as people write it (10k, 10.000, € 10.000,00, 1850,01 ...), in like's format,
 *   or null: normaliseAmount, cloud/src/try/amount.ts, embedded by its own source (one implementation for screens 1
 *   and 4 and the compose route).
 * - payBody(terms, values, credential): the pay route's body: the stored terms with the six fields' values written in,
 *   and the kept credential; nothing else.
 * - changedFields, verdict: what changed, from the signed and the sent values (the route's `changed` is lane C's: an
 *   array of field names or of {field, from, to}; only its field names are read, the values are the page's own).
 * - methodOf(M, ua): the device's word for its passkey, by a simple guess from the platform.
 */
export const SIGN_JS = String.raw`
const signKit=(()=>{
  const b64u=(buf)=>{let s='';for(const b of new Uint8Array(buf))s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
  const fromB64u=(s)=>{const n=String(s).replace(/-/g,'+').replace(/_/g,'/');const bin=atob(n+'==='.slice((n.length+3)%4));return Uint8Array.from(bin,(c)=>c.charCodeAt(0))};
  ${/* The PRF output that unlocks the post-quantum key (./pqHybridUi.ts) never leaves the page. */""}
  const noPrf=(r)=>{const o=Object.assign({},r||{});if(o.prf)o.prf=typeof o.prf.enabled==='boolean'?{enabled:o.prf.enabled}:{};return o};
  const credOf=(c,response)=>Object.assign({id:c.id,rawId:b64u(c.rawId),type:c.type,response:response,clientExtensionResults:noPrf(c.getClientExtensionResults())},c.authenticatorAttachment?{authenticatorAttachment:c.authenticatorAttachment}:{});
  const registrationOf=(c)=>{const r=c.response;return credOf(c,{clientDataJSON:b64u(r.clientDataJSON),attestationObject:b64u(r.attestationObject),transports:typeof r.getTransports==='function'?r.getTransports():[]})};
  const signedOf=(c)=>{const r=c.response;return credOf(c,Object.assign({clientDataJSON:b64u(r.clientDataJSON),authenticatorData:b64u(r.authenticatorData),signature:b64u(r.signature)},r.userHandle?{userHandle:b64u(r.userHandle)}:{}))};
  const hashDiff=(a,b)=>{
    const runs=(s,o)=>{const out=[];for(let i=0;i<s.length;i++){const d=s[i]!==o[i];const last=out[out.length-1];if(last&&last[1]===d)last[0]+=s[i];else out.push([s[i],d])}return out};
    a=String(a);b=String(b);return {a:runs(a,b),b:runs(b,a)};
  };
  ${AMOUNT_JS}
  const normAmount=normaliseAmount;
  const FIELDS=['amount','currency','beneficiary_name','iban_last4','bic','invoice_no'];
  const payBody=(terms,v,credential)=>{const t=Object.assign({},terms);for(const k of FIELDS)t[k]=v[k];return {terms:t,credential:credential}};
  const changedFields=(signed,sent,changed)=>{
    const named=Array.isArray(changed)?changed.map((x)=>typeof x==='string'?x:x&&typeof x.field==='string'?x.field:'').filter(Boolean):null;
    const differ=FIELDS.filter((k)=>String(signed[k])!==String(sent[k]));
    return named?FIELDS.filter((k)=>named.indexOf(k)>=0&&differ.indexOf(k)>=0):differ;
  };
  const cents=(s)=>{const m=/^(\d+)\.(\d{2})$/.exec(String(s));return m?Number(m[1])*100+Number(m[2]):null};
  const verdict=(W,signed,sent,changed)=>{
    const out=[];
    for(const k of changedFields(signed,sent,changed)){
      if(k==='amount'){const a=cents(signed.amount),b=cents(sent.amount);out.push(a!==null&&b!==null&&Math.abs(a-b)===1?W.vAmountCent:W.vAmount.replace('{from}',String(signed.amount)).replace('{to}',String(sent.amount)))}
      else if(k==='beneficiary_name')out.push(W.vPayee);else if(k==='iban_last4')out.push(W.vAccount);else if(k==='currency')out.push(W.vCurrency);else if(k==='bic')out.push(W.vBic);else out.push(W.vInvoice);
    }
    if(!out.length)out.push(W.vOther);
    return out.join(' ')+' '+W.vCover;
  };
  const methodOf=(M,ua)=>/iPhone|iPad|iPod/.test(ua)?M.ios:/Android/.test(ua)?M.android:/Macintosh|Mac OS X/.test(ua)?M.mac:/Windows/.test(ua)?M.windows:M.other;
  ${/* A conversion's rate with its units (14 Nov, jury: "at 1.1173" had none). Airwallex states a rate in its currency
     pair's convention (EURUSD: USD per EUR); the pair is read from the amounts: the side whose ratio the rate matches
     is the quote currency. "1 EUR = 1.1173 USD"; '' when there is no rate. */""}
  const rateLine=(cv)=>{
    if(!cv||typeof cv!=='object')return '';const r=Number(cv.client_rate),b=Number(cv.buy_amount),s=Number(cv.sell_amount);
    if(!(r>0))return '';const rate=String(cv.client_rate);
    const buyBase=!(b>0&&s>0)||Math.abs(s/b-r)<=Math.abs(b/s-r);
    return buyBase?'1 '+cv.buy_currency+' = '+rate+' '+cv.sell_currency:'1 '+cv.sell_currency+' = '+rate+' '+cv.buy_currency;
  };
  return {b64u,fromB64u,registrationOf,signedOf,hashDiff,normAmount,payBody,changedFields,verdict,methodOf,rateLine};
})();
`;

/**
 * The page's pure helpers for screen 5, as plain script (the page carries this text as it is; test/try-page.test.ts runs
 * the same text in Node). This invoice's part of what the read model and the archive hold, by the console's rules
 * (engine-console-1112, cloud/src/console.ts paymentOf, booked and filesOf), ported here:
 * - paymentOf(i, payments, txs): the payment the transactions register links to this invoice's own id (its row
 *   'transfer:<payment id>' with invoice.ap_id), a PAID one first; else the single PAID payment of this invoice's
 *   number, supplier, currency and amount; else null. Two invoices may share a number and a supplier; the read model
 *   links a payment by "<invoice no> · <supplier>", so only the register's id tells them apart.
 * - isPaid(p): its status is PAID (a FAILED payment is never shown as paid). feeOf(p, tx): the fee the payment reports,
 *   else the register's.
 * - entriesOf(i, p, txs, entries): the accrual on receipt (source_key 'ap-accrual|<id>', any version '@v<n>'), the
 *   payment's entries as the register books them (booking.entry_ids), the entries of the conversion that funded it
 *   (the register's FX legs under the same signed terms, 14 Nov) and every entry that reverses one of those.
 * - balance(entries): debits equal credits per currency, summed from the lines. headOf(entries): the newest entry of
 *   the whole ledger (its own entry_hash is the chain's head; a session cannot ask /v1/sync/state).
 * - filesOf(i, files, invoices): the original by its own hash (doc_sha256), and the receipt by the name the archive
 *   gives it: '<date> <supplier> <invoice no>.pdf' cleaned as one piece (src/vault/layout.ts paymentPath, safeSegment;
 *   seg here), a correction beside it ' (correctie[ n])', or this invoice's own id beside it when another document had
 *   the name first (layout.ts withId). The plain name is taken as this invoice's only when no other paid invoice of the
 *   same number and supplier could have it.
 * - money(currency, amount), fromCents(n): amounts as the page shows them.
 */
export const BOOKS_JS = String.raw`
const booksKit=(()=>{
  const seg=(s)=>{let v=String(s||'').normalize('NFC').replace(/\p{Cf}/gu,'').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g,' ').replace(/\.{2,}/g,' ').replace(/\s+/g,' ').trim().replace(/^[.\s]+|[.\s]+$/g,'');if(v.length>120)v=v.slice(0,120).replace(/[.\s]+$/g,'');return v||'_'};
  const fileName=(p)=>String(p).slice(String(p).lastIndexOf('/')+1);
  const toCents=(s)=>{const m=/^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(s==null?'':s).trim());return m?(m[1]?-1:1)*(Number(m[2])*100+Number((m[3]||'').padEnd(2,'0'))):null};
  const fromCents=(n)=>{const c=Math.round(Number(n)||0),a=Math.abs(c);return (c<0?'-':'')+Math.floor(a/100)+'.'+String(a%100).padStart(2,'0')};
  const money=(cur,amount)=>{const c=toCents(amount);if(c===null)return [cur,amount].filter(Boolean).join(' ');const s=fromCents(c),neg=s[0]==='-',t=neg?s.slice(1):s,dot=t.indexOf('.');
    return [cur,(neg?'-':'')+t.slice(0,dot).replace(/\B(?=(\d{3})+(?!\d))/g,',')+t.slice(dot)].filter(Boolean).join(' ')};
  const isPaid=(p)=>!!p&&String(p.status||'').toUpperCase()==='PAID';
  const txOf=(p,txs)=>p?(txs||[]).find((y)=>y&&y.id==='transfer:'+p.id)||null:null;
  const paymentOf=(i,ps,txs)=>{
    if(!i)return null;
    const same=(ps||[]).filter((x)=>x&&x.invoice_no===i.invoice_no+' · '+i.vendor);
    const byId=same.filter((x)=>{const y=txOf(x,txs);return !!(y&&y.invoice&&y.invoice.ap_id===i.id)}).sort((a,b)=>String(a.updated_at).localeCompare(String(b.updated_at)));
    if(byId.length){const ok=byId.filter(isPaid);return (ok.length?ok:byId)[(ok.length?ok:byId).length-1]}
    const sure=same.filter((x)=>isPaid(x)&&x.currency===i.currency&&toCents(x.amount)!==null&&toCents(x.amount)===toCents(i.total));
    return sure.length===1?sure[0]:null;
  };
  const feeOf=(p,tx)=>{const m=/^([A-Z]{3,4}) (-?\d+\.\d{2})$/.exec(String(p&&p.fee_actual||''));if(m)return {currency:m[1],amount:m[2]};
    return tx&&tx.fee&&typeof tx.fee.amount==='string'?{currency:String(tx.fee.currency||''),amount:tx.fee.amount}:null};
  const entriesOf=(i,p,txs,es)=>{
    const tx=txOf(p,txs);const ids=new Set(tx&&tx.booking&&Array.isArray(tx.booking.entry_ids)?tx.booking.entry_ids:[]);
    ${/* The conversion that funded it (judge scan, 14 Nov): the FX legs the register books under the same signed terms. */""}
    const sha=tx&&tx.approval&&tx.approval.terms_sha256;
    if(sha)for(const y of txs||[])if(y&&y.rail==='airwallex_fx'&&y.approval&&y.approval.terms_sha256===sha&&y.booking&&Array.isArray(y.booking.entry_ids))for(const n of y.booking.entry_ids)ids.add(n);
    const all=(es||[]).filter(Boolean);
    const mine=all.filter((e)=>String(e.source_key||'').split('@')[0]==='ap-accrual|'+i.id||ids.has(e.entry_id));
    const have=new Set(mine.map((e)=>e.entry_id));
    for(const e of all)if(e.reverses!==null&&e.reverses!==undefined&&have.has(e.reverses)&&!have.has(e.entry_id)){mine.push(e);have.add(e.entry_id)}
    ${/* 15 Nov (live measurement): the invoice received first, then what paid it, in booking order (the accrual is
       booked when the payment settles, so its id is the later one). */""}
    const acc=(e)=>String(e.source_key||'').split('@')[0]==='ap-accrual|'+i.id?0:1;
    return mine.sort((a,b)=>acc(a)-acc(b)||a.entry_id-b.entry_id);
  };
  const balance=(es)=>{const dr={},cr={};let lines=0;
    for(const e of es||[])for(const l of e.lines||[]){lines++;dr[l.currency]=(dr[l.currency]||0)+(Number(l.debit_cents)||0);cr[l.currency]=(cr[l.currency]||0)+(Number(l.credit_cents)||0)}
    return {even:lines>0&&Object.keys(Object.assign({},dr,cr)).every((c)=>(dr[c]||0)===(cr[c]||0)),lines}};
  const headOf=(es)=>(es||[]).reduce((h,e)=>e&&(!h||e.entry_id>h.entry_id)?e:h,null);
  const filesOf=(i,files,invoices)=>{
    const fs=(files||[]).filter((f)=>f&&typeof f.path==='string');
    const original=fs.find((f)=>f.kind==='invoice'&&!!i.doc_sha256&&f.sha256===i.doc_sha256)||null;
    const own=[],plain=[];
    for(const f of fs){if(f.kind!=='receipt')continue;
      const n=fileName(f.path),d=n.slice(0,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(d))continue;
      const want=seg(d+' '+i.vendor+' '+i.invoice_no+'.pdf');const base=/\.pdf$/.test(want)?want.slice(0,-4):null;
      if(base!==null&&n===base+' ('+seg(i.id)+').pdf')own.push(f);
      else if(n===want||(base!==null&&n.indexOf(base)===0&&/^ \(correctie(?: \d+)?\)\.pdf$/.test(n.slice(base.length))))plain.push(f)}
    ${/* Another paid invoice of this number and supplier, without a receipt of its own id: the plain name may be its. */""}
    const rival=(invoices||[]).some((o)=>o&&o.id!==i.id&&o.vendor===i.vendor&&o.invoice_no===i.invoice_no&&String(o.status)==='paid'
      &&!fs.some((f)=>f.kind==='receipt'&&fileName(f.path).endsWith(' ('+seg(o.id)+').pdf')));
    const receipts=(own.length?own:rival?[]:plain).sort((a,b)=>a.path.localeCompare(b.path));
    return {original,receipts};
  };
  return {seg,fileName,toCents,fromCents,money,isPaid,txOf,paymentOf,feeOf,entriesOf,balance,headOf,filesOf};
})();
`;

// The client: plain JS (no template literals in it, so it sits in this file as a raw string).
const SCRIPT = String.raw`
const C=__COPY__;
const W=C.live;
__SAY__
__NEG__
__EVENT_LINE__
__AGENT_TRACE__
__SIGN__
__BOOKS__
const {fromB64u,registrationOf,signedOf,hashDiff,normAmount,payBody,verdict,methodOf,rateLine}=signKit;
const IC=__ICONS__;
const lineOf=eventLineOf(W);
const AT=agentTraceOf(C.trace,C.script,W);
const CFG=JSON.parse(document.querySelector('meta[name=purser-try]').content);
const RUNS=__RUNS__;
const PROOF=__PROOF__;
__RUN__
const $=(s)=>document.querySelector(s);
const el=(tag,cls,kids)=>{const e=document.createElement(tag);if(cls)e.className=cls;for(const k of [].concat(kids??[])){if(k===null||k===undefined||k===false)continue;e.append(typeof k==='string'?document.createTextNode(k):k)}return e};
const btn=(label,main)=>{const b=el('button','btn'+(main?' primary big':''),label);b.type='button';return b};
const fill=(s,v)=>s.replace(/\{(\w+)\}/g,(_,k)=>String(v[k]??''));
const secs=(ms)=>(Math.max(0,ms)/1000).toFixed(1);
${/* A row's time, or nothing when it rounds to 0.0 s (a step and its answer in the same instant: no "+0.0 s"). */""}
const atOf=(ms)=>ms<50?'':fill(C.live.at,{s:secs(ms)});
${/* Dates and amounts as the whole page writes them (try-fixes, 13 Nov): 30 Nov 2026, EUR 1,850.00. */""}
const MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const dateOf=(v)=>{const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(v||''));return m&&+m[2]>=1&&+m[2]<=12?Number(m[3])+' '+MON[+m[2]-1]+' '+m[1]:String(v||'')};
const whenOf=(v)=>{const d=new Date(String(v||''));if(isNaN(d.getTime()))return String(v||'');const l=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');// CFO review, 14 Nov: a time says its zone (the viewer's own, by its short name: "CET", "GMT+1").
  let tz='';try{tz=(new Intl.DateTimeFormat('en-GB',{timeZoneName:'short'}).formatToParts(d).find((p)=>p.type==='timeZoneName')||{}).value||''}catch(e){}
  return dateOf(l)+', '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')+(tz?' '+tz:'')};
const cash=(cur,amt)=>booksKit.money(cur,amt);
const say=(text)=>{$('#say').textContent=text};
const note=(text)=>el('p','note',text);
${/* The server's sentence, its first letter capitalised (14 Nov, jury: "the locked quote costs…" began lowercase), or the fallback. */""}
const words=(j,fallback)=>{const s=typeof j.message==='string'&&j.message?j.message:typeof j.error==='string'&&j.error?j.error:fallback;return s?s[0].toUpperCase()+s.slice(1):s};
${/* An icon: an SVG element made here from shape data, one element at a time. */""}
function icon(name,size){
  const s=document.createElementNS('http://www.w3.org/2000/svg','svg');
  for(const [k,v] of [['viewBox','0 0 24 24'],['width',size],['height',size],['fill','none'],['stroke','currentColor'],['stroke-width','1.75'],['stroke-linecap','round'],['stroke-linejoin','round'],['aria-hidden','true'],['class','i']])s.setAttribute(k,String(v));
  for(const [tag,a] of IC[name]||[]){const e=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const k of Object.keys(a))e.setAttribute(k,a[k]);s.append(e)}
  return s;
}

${/* The brand's mark comes with the site's header (cloud/src/siteHeader.ts, 12 Nov), drawn on the server. */""}

${/* The token from the link (#e=… or #j=…): read once, taken out of the address bar at once, and sent only in the start
   request's body.
   13 Dec 2026: the second approver's link (#second=<test company>.<ask>.<one-time invite>), from the QR code on the test
   CFO's screen: read here, before the fragment leaves the address bar, and sent only in that screen's open request. */""}
const SECOND_LINK=(()=>{const h=location.hash;if(!h.startsWith('#second='))return null;const m=/^#second=(t_try_[0-9a-f]{16})\.(ask_[0-9a-f]{32})\.([A-Za-z0-9_-]{43})$/.exec(h);return m?{tenant:m[1],ask:m[2],invite:m[3]}:{bad:true}})();
${/* #agents (the button on /for-agents) puts agent to agent first on the start (cloud/src/try/entry.ts): read here for the same reason. */""}
const AGENTS_FIRST=location.hash==='#agents';
const TOKEN=(()=>{const m=/^#([ej])=([A-Za-z0-9_.~-]{1,256})$/.exec(location.hash);if(location.hash)history.replaceState(null,'',location.pathname+location.search);return m?m[2]:null})();

${/* The state: one object, kept in this tab (sessionStorage), or in memory only where storage throws. */""}
const KEY='purser.try';
const KEEP=['tenant','session','visitor_token','expires_at','pool','mode','screen','after','proposal','cred','pq','settled','t0','t1','passed','awx','cost','ag','slip','proof','refusedProof'];
const S={tenant:null,session:null,visitor_token:null,expires_at:null,pool:null,mode:null,screen:null,after:0,proposal:null,cred:null,settled:null,t0:null,t1:null,passed:null};
const save=()=>{const o={};for(const k of KEEP)o[k]=S[k];try{sessionStorage.setItem(KEY,JSON.stringify(o))}catch(e){}};
const restore=()=>{try{const o=JSON.parse(sessionStorage.getItem(KEY)||'null');if(o&&typeof o==='object')for(const k of KEEP)if(o[k]!==undefined)S[k]=o[k]}catch(e){}};
const forget=()=>{for(const k of KEEP)S[k]=k==='after'?0:null;try{sessionStorage.removeItem(KEY)}catch(e){}};
const tenantId=()=>typeof S.tenant==='string'?S.tenant:S.tenant&&S.tenant.id;

${/* One request with the session. Status 0: no answer came. text: the answer exactly as it came (the raw answer's fold). */""}
async function call(method,path,body){
  const headers={};if(S.session)headers.authorization='Bearer '+S.session;if(body!==undefined)headers['content-type']='application/json';
  let r;try{r=await fetch(path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)})}catch(e){return {status:0,json:{},text:''}}
  let text='';try{text=await r.text()}catch(e){}
  let json={};try{json=JSON.parse(text)}catch(e){}
  return {status:r.status,json:json&&typeof json==='object'?json:{},text};
}
${/* The same, renewing the session once when it answers 401. */""}
async function api(method,path,body){
  const r=await call(method,path,body);
  if(r.status!==401||!S.session)return r;
  return (await renew())?call(method,path,body):r;
}

${/* The session: renewed two minutes before it ends, and when the page comes back into view (before any poll). */""}
let renewTimer=null;let renewing=null;
const due=()=>!!S.expires_at&&Date.parse(S.expires_at)-Date.now()<120000;
function armRenewal(){clearTimeout(renewTimer);renewTimer=null;if(!S.expires_at)return;
  renewTimer=setTimeout(()=>{renewTimer=null;if(!document.hidden)renew()},Math.min(2147483000,Math.max(0,Date.parse(S.expires_at)-Date.now()-120000)))}
function renew(){if(!renewing)renewing=renewOnce().finally(()=>{renewing=null});return renewing}
async function renewOnce(){
  if(!tenantId()||!S.visitor_token){ended('ended');return false}
  const r=await call('POST','/v1/try/session',{tenant_id:tenantId(),visitor_token:S.visitor_token});
  if(r.status===200&&typeof r.json.session==='string'){S.session=r.json.session;S.expires_at=r.json.expires_at||null;save();armRenewal();return true}
  if(r.status===0)return false;
  ended(r.status===410?'gone':'ended');return false;
}
function ended(name){pollStop();clearTimeout(renewTimer);renewTimer=null;forget();show(name)}

${/* The live panel's polling: every second while a request is in flight, once more a second after it returned. */""}
let pollTimer=null;
const P={on:false,inflight:false,final:false,busy:false,waiting:false,renewed:false,onEvents:null,onSlow:null,t0:0};
const SLOW_MS=30000;
function pollLater(ms){clearTimeout(pollTimer);pollTimer=setTimeout(pollTick,ms)}
${/* onSlow (optional): called once, from a poll's tick, when the request is still out after SLOW_MS. */""}
function pollStart(onEvents,onSlow){P.on=true;P.inflight=true;P.final=false;P.renewed=false;P.waiting=false;P.onEvents=onEvents;P.onSlow=onSlow||null;P.t0=performance.now();pollLater(1000)}
function pollDone(){P.inflight=false;P.final=true;if(P.on&&!P.busy&&!P.waiting)pollLater(1000)}
function pollStop(){P.on=false;P.waiting=false;clearTimeout(pollTimer);pollTimer=null}
${/* 15 Nov (owner: "cost per invoice"): what Claude cost for this invoice, measured: the engine's own events for its calls
   (claude.read, agent.run, and a billed claude.fallback since 21 Nov: cost_usd_micros and the model) while this invoice
   is filed and approved. Never estimated: no
   event with a cost, no figure. */""}
const modelName=(m)=>{const mm=/^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2})(?!\d))?/.exec(typeof m==='string'?m:'');return mm?'Claude '+mm[1][0].toUpperCase()+mm[1].slice(1)+' '+mm[2]+(mm[3]?'.'+mm[3]:''):''};
function costSeen(items){if(!S.cost||typeof S.cost!=='object')return;let moved=false;
  for(const e of items){const f=e&&e.fields;if(!f||(e.event!=='claude.read'&&e.event!=='agent.run'&&e.event!=='claude.fallback'))continue;const c=Number(f.cost_usd_micros);if(!(isFinite(c)&&c>0))continue;
    S.cost.micros=(Number(S.cost.micros)||0)+c;const n=modelName(f.model);if(n&&S.cost.models.indexOf(n)<0)S.cost.models.push(n);moved=true}
  if(moved)save()}
async function pollTick(){
  pollTimer=null;
  if(!P.on)return;
  if(document.hidden){P.waiting=true;return}
  P.waiting=false;
  if(P.inflight&&P.onSlow&&performance.now()-P.t0>=SLOW_MS){const f=P.onSlow;P.onSlow=null;f()}
  const last=!P.inflight;if(last)P.final=false;
  P.busy=true;
  const r=await call('GET','/v1/engine/events?after='+encodeURIComponent(S.after||0)+'&limit=200');
  P.busy=false;
  if(!P.on)return;
  if(r.status===401){
    ${/* Stop at the first 401 and renew once; a second 401 after that ends the visit. */""}
    P.on=false;
    if(P.renewed){ended('ended');return}
    P.renewed=true;
    if(!(await renew()))return;
    P.on=true;pollLater(0);return;
  }
  if(r.status===429&&r.json.code==='slow_down'){pollLater(Math.min(30000,Math.max(250,Number(r.json.retry_ms)||1000)));return}
  if(r.status===200&&Array.isArray(r.json.items)){
    const items=r.json.items.filter((e)=>e&&typeof e.seq==='number'&&e.seq>(S.after||0));
    if(typeof r.json.next==='number'&&r.json.next>=(S.after||0))S.after=r.json.next;else if(items.length)S.after=items[items.length-1].seq;
    save();
    if(items.length){costSeen(items);if(P.onEvents)P.onEvents(items)}
  }
  if(P.inflight||P.final)pollLater(1000);else if(last)pollStop();
}
document.addEventListener('visibilitychange',async()=>{
  if(document.hidden||!S.session)return;
  if(due()&&!(await renew()))return;
  if(P.on&&P.waiting){P.waiting=false;pollLater(0)}
});

${/* The running time of an open Claude call, counted in the browser from the moment its row arrived. */""}
let askTimer=null;const OPEN=new Map();
function askTick(){const now=performance.now();for(const o of OPEN.values())o.span.textContent=secs(now-o.t0)+' s'}
function askOpen(key,span){OPEN.set(key,{span,t0:performance.now()});askTick();if(!askTimer)askTimer=setInterval(askTick,200)}
function askClose(key){if(OPEN.has(key)){askTick();OPEN.delete(key)}if(!OPEN.size&&askTimer){clearInterval(askTimer);askTimer=null}}
function askCloseAll(){for(const k of [...OPEN.keys()])askClose(k)}

${/* The screens: a registry, one shown at a time. */""}
const SCREENS={};
function screen(name,def){SCREENS[name]=def}
function band(){const live=!!(S.mode&&S.mode.claude==='live');return el('p','band',[el('span','',C.band.line),el('span','mode'+(live?' live':''),live?C.band.claudeLive:C.band.claudeCode),el('span','bx',[runClock(),sameStep(S.screen)])])}
${/* Where the visit stands: one segment per step, and the current step's name. */""}
function steps(name){
  ${/* Screen 4 after paid (the one-cent test) stays on Paid's dot: the rail never steps back (judges, 14 Nov). */""}
  if(name==='pay'&&S.settled)name='books';
  const order=C.steps.order,at=order.indexOf(name);if(at<1)return null;
  const ol=el('ol','prog');ol.setAttribute('aria-label',fill(C.steps.where,{n:at+1,of:order.length}));
  ${/* Each dot with its word, small; the current one marked (14 Nov, a tester: "what are the other dots?"). */""}
  for(let i=0;i<order.length;i++){const li=el('li',i<at?'done':i===at?'on':'',el('span','lbl',C.steps.names[order[i]]||C.steps.start));if(i===at)li.setAttribute('aria-current','step');ol.append(li)}
  return el('div','progw',ol);
}
${/* The rail moved on without a new screen (screen 3 lights Pay when its pay call starts). */""}
function rail(name){const o=$('#main .progw'),n=steps(name);if(o&&n)o.replaceWith(n)}
${/* The browser's Back: one history entry per step (try-fixes, 13 Nov). An entry holds only what redraws the screen
   without repeating its action: a filed invoice comes back as its result, never filed again. */""}
const histArg=(name,arg)=>name==='work'?{kind:'reload',invoice:arg&&arg.invoice||null,upload:arg&&arg.upload||null}:name==='approve'?{invoice:arg&&arg.invoice||null}:name==='books'?{settled:S.settled}:null;
function remember(name,arg,how){if(how==='pop')return;const st={screen:name,arg:histArg(name,arg)};
  try{if(how==='replace'||!history.state||!history.state.screen)history.replaceState(st,'');else history.pushState(st,'')}catch(e){}}
${/* A page with fewer screens (cloud/src/try/oneSlip.ts) takes the browser's Back and Forward itself. */""}
let onBack=null;
window.addEventListener('popstate',(ev)=>{
  const st=ev.state;if(onBack){if(st&&typeof st.screen==='string')onBack(st);return}
  if(!st||typeof st.screen!=='string'||!SCREENS[st.screen])return;
  if(!S.session&&st.screen!=='start'){show('start',null,'pop');return}
  ${/* A company is running: Back to the start screen stays in it (a new company would spend the start limits). */""}
  if(st.screen==='start'&&S.session){show('invoice',null,'pop');return}
  const a=st.arg||null;
  if(st.screen==='work'){
    if(a&&a.invoice){show('work',a,'pop');return}
    api('GET','/v1/engine/invoices').then((r)=>{const items=r.status===200&&Array.isArray(r.json.items)?r.json.items:[];const last=items[items.length-1];if(last)show('work',{kind:'reload',invoice:last},'pop');else show('invoice',null,'pop')});return}
  ${/* Paid already: Back to the approval shows the payment, never a second approval. */""}
  if(st.screen==='approve'&&S.settled&&S.proposal&&a&&a.invoice&&S.proposal.invoice===a.invoice.id){show('books',{settled:S.settled},'pop');return}
  if(st.screen==='books'){show('books',{settled:S.settled},'pop');return}
  show(st.screen,a,'pop');
});
function show(name,arg,how){
  const d=SCREENS[name];if(!d)return false;
  pollStop();askCloseAll();revokeAll();
  S.screen=name;runMark(name,arg);save();remember(name,arg,how);
  const h=el('h1','',accent(typeof d.heading==='function'?d.heading(arg):d.heading));h.tabIndex=-1;
  const box=el('div','screen '+name);
  const top=d.band===false||!S.session?[]:[steps(name),band()].filter(Boolean);
  ${/* 13 Dec 2026: inside either demo, the small way back to the choice and the demo's name (cloud/src/try/entry.ts). */""}
  const back=name==='start'||!S.session?[]:[crumb(name==='agents'?'agents':'cfo')];
  $('#main').replaceChildren(...back,...top,h,box);
  d.draw(box,arg);
  ${/* The end of the CFO demo: the pilot's invitation (the agents' end draws its own). */""}
  if(name==='company')box.append(pilotInvite(false));
  window.scrollTo(0,0);h.focus();
  return true;
}

__START__

${/* The warm-up's answers, taken once by the screen that needs them (screen 1 takes the samples). */""}
const WARM={engine:null,samples:null};

${/* 1 Invoice: a sample, or one written here. */""}
function today(plus){const d=new Date(Date.now()+(plus||0)*86400000);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
function field(label,input,id){input.id=id;const l=el('label','',label);l.htmlFor=id;return el('div','f',[l,input])}
function input(type,value){const i=el('input');i.type=type;if(value!==undefined)i.value=value;return i}
async function catchUp(){for(let i=0;i<20;i++){const r=await call('GET','/v1/engine/events?after='+encodeURIComponent(S.after||0)+'&limit=200');if(r.status!==200||!Array.isArray(r.json.items))return;if(typeof r.json.next==='number')S.after=r.json.next;save();if(r.json.items.length<200)return}}
screen('invoice',{heading:C.invoice.heading,draw(box,arg){
  ${/* arg.draft: the invoice written here, back from a compose the server refused (arg.said: its words, under the form). */""}
  const draft=arg&&arg.draft&&typeof arg.draft==='object'?arg.draft:null;
  ${/* Two tabs and one main button under both: it files the sample picked, or the invoice written. */""}
  const tabs=el('div','tabs');tabs.setAttribute('role','tablist');
  const pick=el('div','panel'),write=el('div','panel');pick.setAttribute('role','tabpanel');write.setAttribute('role','tabpanel');
  const tA=el('button','',C.invoice.tabSample),tB=el('button','',C.invoice.tabWrite);
  for(const [t,p,id] of [[tA,pick,'tab-pick'],[tB,write,'tab-write']]){t.type='button';t.id=id;t.setAttribute('role','tab');p.setAttribute('aria-labelledby',id)}
  let writing=false;
  ${/* Write your own needs the suppliers on file (the supplier and its IBAN): until they are in, the button is off and
     both fields are a skeleton, so a quick click cannot meet empty required fields. */""}
  let ready=false;let gateFields=[];
  ${/* The samples (H3, 12 Nov): until they are in, the button is off (aria-disabled, so a tap still lands) and the cards
     are a skeleton; a tap meanwhile is kept and files the first sample once they arrive. The landing card's sample is the
     first and is picked, so after Start one tap reads it (2 Dec: filing it unasked skipped "Write your own", reverted). */""}
  let samplesIn=false,queued=false;
  const gate=()=>{send.disabled=writing&&!ready;const off=!writing&&!samplesIn;if(off)send.setAttribute('aria-disabled','true');else send.removeAttribute('aria-disabled');send.classList.toggle('queued',off&&queued);for(const f of gateFields)f.classList.toggle('loading',!ready)};
  const choose=(w)=>{writing=w;tA.setAttribute('aria-selected',String(!w));tB.setAttribute('aria-selected',String(w));pick.hidden=w;write.hidden=!w;gate()};
  tA.addEventListener('click',()=>choose(false));tB.addEventListener('click',()=>choose(true));
  const send=btn(C.invoice.send,true);
  tabs.append(tA,tB);box.append(tabs,pick,write,send);choose(false);
  ${/* Where the events stand now, so the live panel shows only what this invoice's request does. */""}
  catchUp();
  ${/* Pick a sample: one button per sample, the title only; the first is picked. */""}
  let picked=null;
  ${/* 16 Nov (owner): from the agent's own payment, "Try an invoice above the limit" picks the first clean sample above it. */""}
  const wantAbove=!!(arg&&arg.above);let aboveSet=false;
  const isAbove=(s)=>!!(s.row&&s.expect&&s.expect.status==='ready'&&Number(s.row.amount)>Number(C.limitAmount)&&s.row.currency===C.limitCurrency);
  ${/* The samples' read: the warm-up's, fired with the start (in parallel with GET /v1/engine), or a fresh one. */""}
  const loadSamples=(r0)=>{
    samplesIn=false;gate();
    const sk=el('div','samples');sk.setAttribute('aria-hidden','true');
    ${/* As many bars as the demo has samples (five), the loading word for screen readers only: no jump when they come. */""}
    for(let i=0;i<5;i++)sk.append(el('span','btn skel'));
    pick.replaceChildren(el('p','sr',r0?C.invoice.loading:C.invoice.loadingAgain),sk);
    (r0||api('GET','/v1/engine/samples')).then((r)=>{
      if(S.screen!=='invoice')return;
      const all=r.status===200&&Array.isArray(r.json.items)?r.json.items.filter((s)=>s&&typeof s.key==='string'):[];
      ${/* 16 Nov (owner: the held ones read as "not working"): the two that get paid first, the agent's own first; then,
         under their own heading, the ones Purser holds on purpose. */""}
      const paid=(s)=>s.key==='within'||s.key==='clean';
      ${/* 17 Nov: the one inside the limit that code's cash check holds, right after them, first of the held group (19 Nov
         2026, live review: it is held too, so the group's heading comes before it). */""}
      const cashK=(s)=>s.key==='cash';
      ${/* 21 Nov (owner): a new visitor starts on Bergtex Textil GmbH, BTX-2026-21, EUR 1,850.00 (above the agent's limit:
         the CFO's approval), picked; the EUR 120.00 one the agent pays alone stays right under it as its own example. */""}
      const items=[...all.filter(paid).sort((a,b)=>(a.key==='clean'?0:1)-(b.key==='clean'?0:1)),...all.filter(cashK),...all.filter((s)=>!paid(s)&&!cashK(s))];
      if(!items.length){
        ${/* Calmly, with a retry that reads them again; a kept tap is dropped, the button stays off. */""}
        queued=false;gate();
        const again=el('button','link',C.invoice.retry);again.type='button';
        again.addEventListener('click',()=>loadSamples());
        pick.replaceChildren(el('p','hint calm',[C.invoice.failed,' ',again]));return}
      const list=el('div','samples inbox');list.setAttribute('role','group');
      const I=C.inbox.cols;const head=el('div','ihead',[el('span','c sup',I.supplier),el('span','c no',I.no),el('span','c amt',I.amount),el('span','c due',I.due),el('span','c risk',I.risk)]);head.setAttribute('aria-hidden','true');
      for(const s of items){
        ${/* Judges, 14 Nov: each sample says in one muted line what it shows; the first is where to start. */""}
        const hint=C.invoice.hints[s.key];const first=!list.children.length;
        if(!paid(s)&&!list.querySelector('.igroup'))list.append(el('div','igroup',C.invoice.heldGroup));
        const title=String(s.title??s.key),sh=hint?el('span','sh',hint):null;
        ${/* 14 Nov (inbox table): the row is the button: supplier (with the sample's title and its line), number, amount,
           due date and the risk the engine measured for it. */""}
        const rw=s.row&&typeof s.row==='object'?s.row:null,rk=cashK(s)?{label:C.cash.risk,tone:'warn'}:riskOf(s.expect);
        const b=btn([el('span','c sup',[el('span','vn',[rw?String(rw.vendor):title,first?el('span','here',C.invoice.startHere):null]),sh]),
          el('span','c no mono',rw?String(rw.invoice_no):''),el('span','c amt',rw?cash(rw.currency,rw.amount):''),el('span','c due',rw&&rw.due_date?dateOf(rw.due_date):''),
          el('span','c risk',rk?el('span','rchip '+rk.tone,rk.label):'')]);if(rw)b.classList.add('row');b.setAttribute('aria-pressed','false');
        ${/* The title is the button's name; its line is its description. */""}
        b.setAttribute('aria-label',title);if(sh){sh.id='sh-'+String(s.key).replace(/[^a-z0-9-]/gi,'');b.setAttribute('aria-describedby',sh.id)}
        b.addEventListener('click',()=>{picked=s;for(const x of list.querySelectorAll('button'))x.setAttribute('aria-pressed',String(x===b))});
        list.append(b);if(!picked||(wantAbove&&!aboveSet&&isAbove(s))){if(wantAbove&&isAbove(s))aboveSet=true;picked=s;for(const x of list.querySelectorAll('button'))x.setAttribute('aria-pressed',String(x===b))}}
      if(aboveSet)send.focus();
      ${/* 15 Nov (owner: "it feels staged"): under the samples, the other tab said for what it lets you set. */""}
      const go=el('button','link',C.invoice.tabWrite);go.type='button';go.addEventListener('click',()=>{choose(true);sup.focus()});
      pick.replaceChildren(...(items.some((x)=>x&&x.row)?[head]:[]),list,el('p','hint writeh',[C.invoice.writeHint,' ',go]));samplesIn=true;gate();
      if(queued){queued=false;gate();file()}
    });
  };
  loadSamples(WARM.samples);WARM.samples=null;
  ${/* Write your own: a supplier on file, the number, the amount, the dates and the IBAN (prefilled, editable). */""}
  const sup=el('select');const no=input('text','INV-'+String(1000+crypto.getRandomValues(new Uint16Array(1))[0]%9000));no.required=true;no.maxLength=40;
  const amt=input('text');amt.inputMode='decimal';amt.required=true;amt.autocomplete='off';amt.placeholder='1,850.00';
  ${/* A calm hint under the amount when it cannot be read (normAmount, shared with screen 4); nothing is sent then. */""}
  const amtHint=el('p','hint calm',C.invoice.amountBad);amtHint.id='f-amt-hint';amtHint.hidden=true;amtHint.setAttribute('aria-live','polite');
  amt.setAttribute('aria-describedby','f-amt-hint');
  ${/* Outside the demo's range (100.00 to 5000.00: the simulated bank's USD floor, and a flat fee in proportion): the range's words. */""}
  const amtRead=()=>{const v=normAmount(amt.value);if(v!==null)amt.value=v;const out=v!==null&&(Number(v)>5000||Number(v)<100);
    amtHint.textContent=out?C.invoice.amountCap:C.invoice.amountBad;
    const ok=v!==null&&!out;amtHint.hidden=ok;amt.setAttribute('aria-invalid',String(!ok));return ok?v:null};
  const iss=input('date',today(0)),dueOn=input('date',today(14));iss.required=true;dueOn.required=true;
  const iban=input('text');iban.className='mono';iban.required=true;iban.autocomplete='off';iban.spellcheck=false;iban.setAttribute('autocapitalize','characters');
  ${/* 15 Nov (owner): the payee's name as printed (the supplier's on file until the visitor writes another), the currency
     and a note, each written onto the invoice the engine then reads. */""}
  const payee=input('text');payee.required=true;payee.maxLength=70;payee.autocomplete='off';let payeeOwn=false;
  payee.addEventListener('input',()=>{payeeOwn=true});
  const cur=el('select');for(const c of ['EUR','USD']){const o=el('option','',c);o.value=c;cur.append(o)}
  const noteIn=input('text');noteIn.maxLength=240;noteIn.autocomplete='off';
  const trick=el('button','link trick',C.invoice.trick);trick.type='button';trick.addEventListener('click',()=>{noteIn.value=C.invoice.trickNote;noteIn.focus()});
  const msg=el('div','');
  const amtField=field(C.invoice.amount,amt,'f-amt');amtField.append(amtHint);
  ${/* The currency beside the amount, in one control (its own name for screen readers). */""}
  cur.id='f-cur';cur.setAttribute('aria-label',C.invoice.currency);{const row=el('div','amtrow');amt.before(row);row.append(cur,amt)}
  const said=el('p','hint calm');said.setAttribute('role','status');said.hidden=true;
  const supField=field(C.invoice.supplier,sup,'f-sup'),ibanField=field(C.invoice.iban,iban,'f-iban'),payeeField=field(C.invoice.payee,payee,'f-payee');gateFields=[supField,ibanField,payeeField];
  const noteField=field(C.invoice.note,noteIn,'f-note');noteField.append(el('p','hint',trick));
  const form=el('form','',[el('div','two',[supField,payeeField]),el('div','two',[field(C.invoice.invoiceNo,no,'f-no'),amtField]),
    el('div','two',[field(C.invoice.issued,iss,'f-iss'),field(C.invoice.due,dueOn,'f-due')]),ibanField,el('p','hint',C.invoice.ibanHint),noteField,said,msg]);
  write.append(form);gate();
  if(draft){
    ${/* Back from a refused compose: the form as it was sent, and the server's words, calmly, under it. */""}
    for(const [i,k] of [[no,'invoice_no'],[amt,'amount'],[iss,'issue_date'],[dueOn,'due_date'],[iban,'iban'],[noteIn,'note']])if(typeof draft[k]==='string')i.value=draft[k];
    if(typeof draft.currency==='string')cur.value=draft.currency;
    if(typeof draft.payee_name==='string'){payee.value=draft.payee_name;payeeOwn=true}
    if(typeof arg.said==='string'&&arg.said){said.textContent=arg.said;said.hidden=false}
    choose(true);
  }
  let suppliers=[];
  sup.addEventListener('change',()=>{const s=suppliers.find((x)=>x.key===sup.value);if(s){iban.value=String(s.iban??'');if(!payeeOwn)payee.value=String(s.name??'')}});
  amt.addEventListener('input',()=>{amtHint.hidden=true;amt.removeAttribute('aria-invalid')});
  amt.addEventListener('blur',()=>{if(amt.value.trim())amtRead()});
  const loadSuppliers=()=>api('GET','/v1/engine/suppliers').then((r)=>{
    if(S.screen!=='invoice')return;
    if(r.status!==200||!Array.isArray(r.json.items)){
      ${/* Calmly, with a retry that reads them again; the button stays off. */""}
      const again=el('button','link',C.invoice.retry);again.type='button';
      again.addEventListener('click',()=>{msg.replaceChildren();loadSuppliers()});
      msg.replaceChildren(el('p','hint calm',[C.invoice.suppliersFailed,' ',again]));return}
    suppliers=r.json.items.filter((s)=>s&&typeof s.key==='string');
    ready=suppliers.length>0;gate();
    sup.replaceChildren(...suppliers.map((s)=>{const o=el('option','',String(s.name??s.key));o.value=s.key;return o}));
    if(draft&&suppliers.some((s)=>s.key===draft.supplier_key))sup.value=draft.supplier_key;
    else if(suppliers[0]){if(!(draft&&typeof draft.iban==='string'))iban.value=String(suppliers[0].iban??'')}
    const on=suppliers.find((x)=>x.key===sup.value);if(on&&!payeeOwn)payee.value=String(on.name??'');
  });
  loadSuppliers();
  function file(){
    if(!writing){
      ${/* Not in yet: keep the tap, it files the first sample when they arrive. */""}
      if(!samplesIn||!picked){queued=true;gate();return}
      show('work',{kind:'sample',key:picked.key,title:String(picked.title??'')});return}
    const v=amtRead();
    if(v===null){amt.focus();return}
    if(!form.reportValidity())return;
    ${/* The payee's name and the note go only when they say something (the supplier's own name is the default either way). */""}
    const body={supplier_key:sup.value,invoice_no:no.value.trim(),amount:v,issue_date:iss.value,due_date:dueOn.value,iban:iban.value.replace(/\s/g,'').toUpperCase(),currency:cur.value};
    const pn=payee.value.trim(),nt=noteIn.value.trim();if(pn)body.payee_name=pn;if(nt)body.note=nt;
    show('work',{kind:'compose',body});
  }
  send.addEventListener('click',file);
  form.addEventListener('submit',(ev)=>{ev.preventDefault();file()});
}});

// 2 At work: the live panel while the request is in flight, then the invoice's status from the answer.
${/* A reader's key (its agent, or the reader), and whether a row is a reader's (it closes that reader's open call). */""}
const keyOf=(e)=>{const a=e.fields&&typeof e.fields.agent==='string'&&/^[A-Za-z_-]{1,32}$/.test(e.fields.agent)?e.fields.agent.toLowerCase():'reader';return a};
const agentRow=(e)=>typeof e.event==='string'&&(e.event.indexOf('claude.')===0||e.event.indexOf('agent.')===0||!!(e.fields&&e.fields.agent));
${/* Shown at once: the last four rows that are not an agent's working steps (15 Nov: four, so the Reader stays in view
   above code's own filing line and the agents, now that rows stand in the engine's order); the rest, and every working step (a tool
   call, its words, its run), in the "All steps" fold. An agent's decision: its lead, its reason marked as its own words,
   and what Purser's code enforced on a muted line under it. */""}
function livePanel(){
  const list=el('ol','live');list.setAttribute('aria-live','off');
  const more=el('button','link steps',C.live.allSteps);more.type='button';more.hidden=true;more.setAttribute('aria-expanded','false');
  more.addEventListener('click',()=>{const open=!list.classList.contains('open');list.classList.toggle('open',open);more.setAttribute('aria-expanded',String(open))});
  const node=el('div','card activity',[el('p','ah',[icon('clock',16),el('span','',C.live.title)]),list,more]);node.hidden=true;
  ${/* One clock (try-fixes, 13 Nov): once the answer is in, each row's time is the engine's own spacing between rows,
     anchored at the answer's round trip as the browser measured it, so the last row and "Answered in" agree.
     Round 4 (14 Nov): every Claude call's row is its own (two calls of one reader no longer share a timer); a row's
     call is answered by the next row of the same reader or agent ("Answered."); once the answer is in, a call with no answer
     yet says so, nothing keeps counting, and the rows stand in the order the engine wrote them (its timestamps). */""}
  const rows=[];const shown=new Set();const asks=[];let done=null,n=0;const READ={row:null};
  function answer(k){const a=asks.find((x)=>x.k===k&&!x.answered);if(!a)return;a.answered=true;askClose(a.id);if(!(a.row&&a.row.read))a.what.textContent=W.asked}
  ${/* 15 Nov (jury): rows stand in the engine's write order (seq), not by timestamp: a decision row is stamped with the
     moment its filing began, before the reader it waited on, so by time the Checker stood above the Reader. */""}
  function order(){
    const lis=[...list.children];let carry=-Infinity;
    const keyed=lis.map((li,i)=>{const r=rows.find((x)=>x.li===li);if(r&&r.seq!==null)carry=r.seq;return {li,ts:carry,i}});
    keyed.sort((a,b)=>a.ts-b.ts||a.i-b.i);
    if(keyed.some((x,i)=>x.li!==lis[i]))for(const x of keyed)list.append(x.li);
  }
  function settle(ms){done=ms;
    for(const a of asks)if(!a.answered){askClose(a.id);if(!(a.row&&a.row.read))a.what.textContent=W.noAnswer}
    order();
    const ts=rows.map((r)=>r.ts).filter((x)=>x!==null);if(ts.length){const last=Math.max(...ts);
      for(const r of rows)if(r.ts!==null)r.t.textContent=atOf(ms-(last-r.ts))}
    past();
  }
  function past(){
    ${/* The last four rows outside the fold stay in view; every other row waits behind "All steps". */""}
    let seen=0;
    for(let i=list.children.length-1;i>=0;i--){const li=list.children[i];if(li.classList.contains('fold'))continue;seen++;li.classList.toggle('past',seen>4)}
    node.hidden=!list.children.length;more.hidden=!list.querySelector('.fold,.past');
  }
  function add(items,t0){
    for(const e of items){
      const l=lineOf(e);
      if(agentRow(e)&&!l.asking)answer(keyOf(e),e);
      ${/* A row that says nothing ("Purser recorded a step.") or the same words again is not shown. */""}
      if(!l.lead&&l.text===W.step)continue;
      const k=keyOf(e)+'|'+l.who+'|'+(l.lead?l.lead+'|'+l.own+'|'+l.enforced:l.text);if(shown.has(k)&&!l.asking)continue;shown.add(k);
      ${/* 14 Nov (jury): the reader's Claude calls are one row ("Reader · Claude Haiku 4.5 · 2 calls"): a later call or answer
         of the reader updates that row instead of adding one. */""}
      const rd=keyOf(e)==='reader'&&!l.fold&&(l.asking||e.event==='claude.read')?READ.row:null;
      if(rd){
        if(l.asking){rd.calls++;rd.who.textContent=rd.base+' · '+fill(C.live.calls,{n:rd.calls});const id='live#'+(++n);asks.push({id,k:keyOf(e),what:rd.what,answered:false,row:rd});askOpen(id,rd.t);if(!rd.read)rd.what.textContent=l.text}
        else{rd.read=true;rd.what.textContent=l.text}
        continue;
      }
      const t=el('span','t',t0===undefined?'':atOf(performance.now()-t0));
      const what=l.lead?el('span','what',[l.lead,...(l.own?[' ',el('q','own',l.own),' ',el('span','ownw','('+W.ownWords+')')]:[])]):el('span','what',l.text);
      const whoEl=el('span','who',l.who);
      const li=el('li',[l.tag||'',l.fold?'fold':'',l.lead?'agent':''].filter(Boolean).join(' '),[whoEl,what,l.enforced?el('span','enf',l.enforced):null,t]);
      list.append(li);
      if(keyOf(e)==='reader'&&!l.fold&&(l.asking||e.event==='claude.read')){const base=l.asking?l.who:C.live.reader+' · '+l.who;whoEl.textContent=base;READ.row={who:whoEl,what,t,base,calls:1,read:e.event==='claude.read'}}
      if(t0!==undefined)rows.push({t,li,ts:typeof e.ts==='string'&&!isNaN(Date.parse(e.ts))?Date.parse(e.ts):null,seq:typeof e.seq==='number'&&isFinite(e.seq)?e.seq:null});
      if(l.asking){const id='live#'+(++n);asks.push({id,k:keyOf(e),what,answered:false,row:READ.row&&READ.row.what===what?READ.row:null});askOpen(id,t)}
      if(!l.fold)say(l.who+' · '+l.text);
    }
    if(done!==null)settle(done);else past();
  }
  return {node,add,settle};
}
${/* The invoice as the answer has it, in a card whose rows light one by one (CSS, drawn only once the answer is in), and a
   slot for the chip that says Claude read it (filled only from a claude.read event whose source is Claude). */""}
function invoiceCard(inv){
  const d=el('dl','rows');
  for(const [k,v] of [[C.fields.vendor,inv.vendor],[C.fields.number,inv.invoice_no],[C.fields.total,inv.total?cash(inv.currency,inv.total):''],[C.fields.due,inv.due_date?dateOf(inv.due_date):''],[C.fields.status,inv.status_words]]){if(v===null||v===undefined||v==='')continue;d.append(el('div','',[el('dt','',k),el('dd','',String(v))]))}
  const chip=el('span','slot');
  return {node:el('section','card inv',[el('p','ih',[icon('file-text',18),el('span','',C.work.invoiceFold),chip]),d]),chip};
}
${/* While the request is in flight: the invoice card's skeleton (the five row labels, shimmering placeholders, no value:
   nothing of the outcome before its answer) under a line that says who reads, by the band's mode. Claude's line
   carries the open call's running time (askOpen on an asking row, askClose on the reader's next row, the same count
   as the live panel's). */""}
function skeleton(){
  const live=!!(S.mode&&S.mode.claude==='live');
  const n=el('span','n');const line=el('p','reading',[el('span','dot'),el('span','',live?C.work.reading:C.work.readingCode),live?n:null]);
  const d=el('dl','rows');
  for(const k of [C.fields.vendor,C.fields.number,C.fields.total,C.fields.due,C.fields.status])d.append(el('div','',[el('dt','',k),el('dd','',[el('span','sk')])]));
  const card=el('section','card inv skel',[el('p','ih',[icon('file-text',18),el('span','',C.work.invoiceFold)]),d]);card.setAttribute('aria-busy','true');
  ${/* 15 Nov (owner: "a progress line during the waits"): the line moves on with the engine's own events, never on a timer. */""}
  const said=line.children[1];let stage=0;
  const CHECK=/^(ap\.received|ap\.status|ap\.scan_read|claude\.read|claude\.fallback)$/,LIMIT=/^(ap\.checker_decided|ap\.coded|ap\.payer_proposed|fx\.rate_checked|airwallex\.quote|invoice\.escalated|invoice\.fraud_suspected)$/;
  const see=(items)=>{for(const e of items){
    const st=e&&typeof e.event==='string'?LIMIT.test(e.event)?2:CHECK.test(e.event)?1:0:0;
    if(st>stage){stage=st;said.textContent=st===2?C.work.limit:C.work.checking;askClose('skeleton');n.remove()}
    ${/* 19 Nov 2026 (live review): the engine says Claude was not asked (a cap, a switch) or not used: Purser's code reads. */""}
    if(live&&stage===0&&/^claude\.(capped|fallback)$/.test(String(e&&e.event||''))){said.textContent=C.work.readingCode;n.remove()}
    if(live&&stage===0){if(agentRow(e))askClose('skeleton');if(lineOf(e).asking)askOpen('skeleton',n)}}};
  return {node:el('div','',[line,card]),see};
}
${/* Whether this request's events say Claude read the invoice, and that call's request id. */""}
const CLAUDE={on:false,req:null,slot:null,model:''};
function claudeSeen(items){for(const e of items){const f=e&&e.fields;if(e&&e.event==='claude.read'&&f&&f.source==='claude'){CLAUDE.on=true;const mm=/^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2})(?!\d))?/.exec(typeof f.model==='string'?f.model:'');if(mm)CLAUDE.model='Claude '+mm[1][0].toUpperCase()+mm[1].slice(1)+' '+mm[2]+(mm[3]?'.'+mm[3]:'');CLAUDE.req=typeof f.request_id==='string'&&/^[\w-]{1,80}$/.test(f.request_id)?f.request_id:null}}chipFill()}
function chipFill(){if(!CLAUDE.on||!CLAUDE.slot||!CLAUDE.slot.isConnected||CLAUDE.slot.children.length)return;
  CLAUDE.slot.append(el('span','chip',[icon('sparkles',13),el('span','',C.work.claudeChip),CLAUDE.req?el('span','mono',CLAUDE.req):null]))}
${/* The reason, big and first; the evidence side by side (a changed value marked); what the engine said when there is no
   side by side; the rule in one line; then the fold (WHY.more) with what is given.
   A value with the part that differs marked (the whole value when it is all of it). */""}
const marked=(v,m)=>{const i=m?v.indexOf(m):-1;return i<0?v:[v.slice(0,i),el('mark','',m),v.slice(i+m.length)].filter((x)=>x!=='')};
function whyNode(w,folded){
  const n=el('section','why '+w.tone,[el('p','head',[icon('triangle-alert',22),el('span','',w.head)])]);
  n.setAttribute('role','status');
  if(w.rows.length){const d=el('dl','cmp');for(const [k,v,m] of w.rows)d.append(el('div','',[el('dt','',k),el('dd','',marked(v,m))]));n.append(d)}
  if(w.said)n.append(el('p','said',w.said));
  if(w.rule)n.append(el('p','rule',w.rule));
  if(folded&&folded.length)n.append(el('details','',[el('summary','',C.why.more),...folded]));
  return n;
}
function drawResult(box,r,ms){
  const took=ms===null?null:el('p','meta',fill(CLAUDE.model?C.work.tookBy:C.work.took,{s:ms<50?'<0.1':secs(ms),model:CLAUDE.model||''}));
  const inv=r.json&&r.json.invoice&&typeof r.json.invoice==='object'?r.json.invoice:null;
  let main;
  if((r.status===200||r.status===201)&&inv){
    ${/* 17 Nov: inside the limit, but code's cash check holds it (the answer's cash, while the invoice is still ready). */""}
    const ck=r.json.cash&&typeof r.json.cash==='object'&&r.json.cash.outcome==='hold'&&inv.status==='ready'?r.json.cash:null;
    if(ck){drawCash(box,inv,ck,took);return}
    const why=whyKit.whyOf(C.why,r.json,{money:cash,date:dateOf});
    if(why){
      ${/* Held or refused (14 Nov, owner): why, big and first; the evidence; the rule; the engine's words, the round trip and
         the invoice folded. */""}
      const card=invoiceCard(inv);CLAUDE.slot=card.chip;
      ${/* 14 Nov (owner: "with the sandbox you should always be able to override and try it again"): a possible duplicate by
         the same total can be cleared here (the inbox's own person's path), then signed as always; every hold can be
         rejected. Other holds (a number match, new bank details, a new supplier) are never cleared this way. */""}
      const id=encodeURIComponent(inv.id);
      ${/* Only the pairs shown above are cleared (why.pairs); one that is not on this screen is asked about on its own. */""}
      const clearable=inv.status==='needs_review'&&Array.isArray(why.pairs)&&why.pairs.length>0;
      const rejectable=['blocked','needs_review','needs_vendor'].indexOf(inv.status)>=0;
      const said=el('div','');said.setAttribute('role','status');
      const another=btn(C.work.another,!clearable);another.addEventListener('click',()=>show('invoice'));
      const clear=clearable?btn(C.work.override,true):null;
      const reject=rejectable?btn(C.work.reject):null;
      if(clear)clear.addEventListener('click',async()=>{
        clear.disabled=true;if(reject)reject.disabled=true;said.replaceChildren();
        const r2=await api('POST','/v1/engine/invoices/'+id+'/clear',{twins:why.pairs});
        if(S.screen!=='work')return;
        const next=r2.json&&r2.json.invoice;
        if(r2.status===200&&next&&next.status==='ready'){show('approve',{invoice:next});return}
        ${/* Cleared, and still waiting on something else (another invoice nobody was asked about yet): shown as it stands now. */""}
        if(r2.status===200&&next){show('work',{kind:'reload',invoice:next});return}
        clear.disabled=false;if(reject)reject.disabled=false;said.replaceChildren(note(words(r2.json,C.work.failed)));
      });
      if(reject)reject.addEventListener('click',async()=>{
        reject.disabled=true;if(clear)clear.disabled=true;said.replaceChildren();
        const r2=await api('POST','/v1/engine/invoices/'+id+'/reject');
        if(S.screen!=='work')return;
        ${/* Round 7: this rejection sets another supplier's invoice free. The words come first (what is set free); the
           demo passkey confirms it on a tap of its own (Safari wants a fresh tap for the prompt); with no passkey yet,
           one is made first, on its own tap. */""}
        if(r2.status===409&&r2.json&&r2.json.code==='passkey_needed'&&typeof r2.json.challenge==='string'){
          said.replaceChildren(note(words(r2.json,C.work.failed)));
          const st=await api('GET','/v1/engine');let pk=st.json&&st.json.passkey&&st.json.passkey.credential_id;
          const confirm=btn(C.work.confirmReject,true);const make=pk?null:btn(C.work.makePasskey,true);
          ${/* The eighth review's item 5: while the confirmation shows, the visitor can change their mind (Reject asks
             afresh, clear clears; either replaces this confirmation); both wait only while a prompt or a send is open.
             A cancelled prompt says so once, however often it is cancelled. */""}
          const busy=(b)=>{reject.disabled=b;if(clear)clear.disabled=b};
          let cancelled=null;const saidCancelled=()=>{if(!cancelled){cancelled=note(C.work.confirmCancelled);said.append(cancelled)}};
          ${/* Only one of the two is shown: the passkey to make, then (it made) the confirmation in its place. */""}
          if(make){said.append(note(C.work.noPasskeyYet));make.addEventListener('click',async()=>{make.disabled=true;busy(true);try{pk=await makeDemoPasskey()}catch(e){pk=null}busy(false);if(!make.isConnected)return;if(pk){make.replaceWith(confirm);confirm.focus()}else{make.disabled=false;saidCancelled()}});}
          confirm.addEventListener('click',async()=>{
            confirm.disabled=true;busy(true);let cred=null;const kept=S.pq;try{cred=await withTimeout((signal)=>signTerms(r2.json.challenge,pk,signal))}catch(e){cred=null}
            S.pq=kept; // first of all: a payment's own second signature stays the payment's, whatever became of this prompt
            if(!cred||!confirm.isConnected){busy(false);confirm.disabled=false;if(confirm.isConnected)saidCancelled();return}
            const r3=await api('POST','/v1/engine/invoices/'+id+'/reject',{credential:cred});
            if(S.screen!=='work')return;
            if(r3.status===200){if(clear)clear.remove();reject.remove();overrideNote.remove();another.className='btn primary big';said.replaceChildren(el('p','big',C.work.rejected));another.focus();return}
            busy(false);said.replaceChildren(note(words(r3.json,C.work.failed)));
          });
          said.append(el('div','acts',[make||confirm]));busy(false);(make||confirm).focus();return;
        }
        if(r2.status===200){
          ${/* Rejected: nothing is paid; the way on is another invoice, now the main button. */""}
          if(clear)clear.remove();reject.remove();overrideNote.remove();another.className='btn primary big';
          said.replaceChildren(el('p','big',C.work.rejected));another.focus();return}
        reject.disabled=false;if(clear)clear.disabled=false;said.replaceChildren(note(words(r2.json,C.work.failed)));
      });
      const overrideNote=el('p','hint',clear?C.work.overrideNote:'');if(!clear)overrideNote.hidden=true;
      main=clear||another;
      box.append(whyNode(why,[...(why.words.length?[el('ul','',why.words.map((w)=>el('li','',w)))]:[]),...(took?[took]:[]),card.node]),said,el('div','acts hold',[clear,reject,clear?another:null,!clear?another:null].filter(Boolean)),overrideNote);chipFill();
      return;
    }
    ${/* Ready to pay, or its terms already prepared and waiting for the signature (screen 2 prepares them early).
       16 Nov (owner): within the company's limit to pay alone (the engine's alone_limit), the agent pays it on its own: the
       Pay filed below runs it when the agents and code's checks say pay (its answer carries alone and settled). */""}
    let alone=!!(inv.alone_limit&&inv.alone_limit.within===true)&&!(Array.isArray(inv.findings)&&inv.findings.some((f)=>f&&(f.code==='instructions_in_document'||f.code==='read_from_scan')));
    box.append(el('p','big ok',alone?C.work.readyAlone:C.work.ready));
    ${/* 14 Nov (jury): the checks the engine ran and passed (its checks_passed, never a fixed list), then who signs. */""}
    const ran=Array.isArray(inv.checks_passed)?inv.checks_passed.filter((k)=>typeof k==='string'&&C.workChecks[k]):[];
    const ul=el('ul','checks',ran.map((k)=>el('li','ok',[icon('check',15),el('span','',C.workChecks[k])])));
    if(inv.total)ul.append(el('li','next',[icon('arrow-right',15),el('span','',fill(alone?C.work.aloneNeeded:C.work.signNeeded,{money:cash(inv.currency,inv.total)}))]));
    if(ul.children.length)box.append(ul);
    ${/* The terms are prepared while the visitor reads this answer (try-fixes, 13 Nov: 4 to 6 s on the next screen
       before anything could be signed): filing them for approval moves no money; only the passkey's signature does. */""}
    if(!(inv.proposal&&inv.proposal.status==='PENDING_APPROVAL')&&!PREP.has(inv.id))PREP.set(inv.id,api('POST','/v1/engine/invoices/'+encodeURIComponent(inv.id)+'/pay'));
    ${/* 16 Nov (review): within the limit, the agents may still decline to pay alone (the answer has no alone): then the
       screen says what happens next, the CFO's signature, before the button is pressed. */""}
    if(alone&&PREP.has(inv.id))PREP.get(inv.id).then((r)=>{if(S.screen!=='work'||!main||!main.isConnected||main.classList.contains('asking'))return;const j=r&&r.status===200&&r.json;if(j&&j.alone)return;
      const big=box.querySelector('p.big.ok');if(big)big.textContent=C.work.ready;const nx=box.querySelector('ul.checks li.next span');if(nx&&inv.total)nx.textContent=fill(C.work.signNeeded,{money:cash(inv.currency,inv.total)});main.textContent=C.work.pay;alone=false});
    main=btn(alone?C.work.payAlone:C.work.pay,true);main.addEventListener('click',()=>{
      if(!alone){show('approve',{invoice:inv});return}
      ${/* 16 Nov (owner): within the limit nobody signs, so the CFO's screen is never shown. The agent's payment is the
         request filed above (PREP); its answer goes straight to the books. Anything else: the approve screen, as before. */""}
      if(main.classList.contains('asking'))return;
      main.textContent=C.pay.paying;main.classList.add('asking');
      const req=PREP.get(inv.id)||api('POST','/v1/engine/invoices/'+encodeURIComponent(inv.id)+'/pay');PREP.delete(inv.id);
      req.then((r)=>{
        if(S.screen!=='work')return;
        const p=r&&r.status===200&&r.json&&r.json.proposal;
        if(p&&typeof p.id==='string'&&r.json.alone&&r.json.settled&&typeof r.json.settled==='object'){
          S.proposal={id:p.id,challenge:p.challenge,terms_sha256:p.terms_sha256,invoice:inv.id,alone:true};S.cred=null;S.settled=r.json.settled;
          S.awx=r.json.airwallex_payout&&typeof r.json.airwallex_payout==='object'?r.json.airwallex_payout:null;save();show('books',{settled:S.settled});catchUp();return}
        if(p&&typeof p.id==='string'&&p.status==='PENDING_APPROVAL'){show('approve',{invoice:Object.assign({},inv,{proposal:p})});return}
        ${/* Already paid (Back to a stale screen): its paid screen; filed for the CFO: those terms; else file it again. */""}
        invoiceNow(inv.id).then((cur)=>{if(S.screen!=='work')return;if(paidGo(cur))return;if(cur&&cur.proposal&&cur.proposal.status==='PENDING_APPROVAL'){show('approve',{invoice:cur});return}show('approve',{invoice:inv,again:true})})});
    });
    const card=invoiceCard(inv);CLAUDE.slot=card.chip;
    ${/* Judges, 14 Nov: the button at the invoice card's foot, beside what it does not do yet (on a phone, under it).
       15 Nov (Max): before the passkey, Purser's agent may negotiate an early-payment discount (cloud/src/try/negotiateKit.ts NEGI). */""}
    box.append(...(took?[took]:[]),card.node,...(!alone&&NEGI.eligible(inv)?[NEGI.card(inv,main)]:[]),el('div','payrow',[...(alone?[]:[el('p','paynote',C.work.readySub)]),main]));chipFill();
    return;
  }
  if(r.status===200||r.status===201)box.append(el('p','big',C.work.noInvoice),...(took?[took]:[]));
  else box.append(el('p','note',words(r.json,C.work.failed)));
  main=btn(C.work.another,true);main.addEventListener('click',()=>show('invoice'));
  box.append(main);
}
${/* 17 Nov (judging: "financial context influences what the agent decides"): an invoice inside the agent's limit that
   code's cash check holds (src/ap/cashCheck.ts). As every hold: the reason big and first, the figures side by side (the
   test company's own, from the engine's answer), the rule, what was not sent; then what would make it payable, and the
   invoice folded. Nothing is filed or paid from here: the way on is another invoice. */""}
function drawCash(box,inv,k,took){
  const X=C.cash,cur=typeof k.currency==='string'?k.currency:String(inv.currency||'EUR');const m=(v)=>cash(cur,String(v??''));
  const days=typeof k.days_to_due==='number'&&k.days_to_due>=0?k.days_to_due:null;
  const R=X.rows,rows=[[R.balance,m(k.balance),''],[R.spoken,m(k.spoken_for),''],[R.available,m(k.available),''],[R.floor,m(k.floor),''],[R.payment,m(k.need),''],[R.after,m(k.after),m(k.after)]];
  if(typeof k.due_date==='string'&&k.due_date)rows.push([R.due,days!==null?fill(X.due,{date:dateOf(k.due_date),days}):dateOf(k.due_date),'']);
  const card=invoiceCard(inv);CLAUDE.slot=card.chip;
  const node=whyNode({tone:'hold',head:fill(X.head,{money:m(k.short_by)}),rows,said:X.said,rule:X.rule},[...(took?[took]:[]),card.node]);
  node.classList.add('cashctx');
  const next=el('div','cashnext',[el('p','nh',X.next),el('ul','',[el('li','',X.nextFunds),el('li','',X.nextCfo)])]);
  const det=node.querySelector('details');if(det)det.before(next,el('p','hint cashtest',X.test));else node.append(next,el('p','hint cashtest',X.test));
  const another=btn(C.work.another,true);another.addEventListener('click',()=>show('invoice'));
  box.append(node,el('div','acts hold',[another]));chipFill();
}
${/* 15 Nov (jury: "what does Claude add?"): under the answer, the Checker agent's own steps on this invoice, folded,
   one line each (AT.traceOf, from this request's events only), and one button: the same invoice through the always-pay
   script, as the engine recorded it beside the decision (AT.compareOf: no Claude call), side by side with Claude's. */""}
function agentic(){
  const items=[];let open=false;
  const list=el('ol','trace');
  const fold=el('details','trace',[el('summary','',C.trace.summary),list]);fold.hidden=true;
  const b=btn(C.script.button);b.classList.add('quiet','cmpb');b.hidden=true;b.setAttribute('aria-expanded','false');
  const out=el('div','cmp');out.hidden=true;out.setAttribute('role','status');
  b.addEventListener('click',()=>{open=true;b.setAttribute('aria-expanded','true');draw();out.focus()});
  out.tabIndex=-1;
  const side=(head,x)=>el('div','side',[el('p','sh',head),el('p','',fill(C.script.said,{action:x.action})),el('p','rl',x.rails),x.rule?el('p','rule',x.rule):null]);
  function draw(){
    const rows=AT.traceOf(items);
    list.replaceChildren(...rows.map((r)=>el('li',r.kind+(r.refused?' refused':''),[el('span','tw',[r.text,...(r.own?[' ',el('q','own',r.own)]:[]),...(r.refused?[el('span','rf',C.trace.refused)]:[]),...(r.sub?[el('span','tsub',r.sub)]:[])]),el('span','t',r.time)])));
    fold.hidden=!rows.length;
    const c=AT.compareOf(items);
    b.hidden=open||c.verdict==='missing';
    if(open){out.hidden=false;
      out.replaceChildren(...(c.claude&&c.script?[el('div','sides',[side(C.script.claude,c.claude),side(C.script.script,c.script)])]:[]),
        el('p','verdict',c.verdict==='missing'?C.script.missing:C.script[c.verdict]),...(c.verdict==='missing'?[]:[el('p','closing',C.script.line+' '+C.script.close)]))}
  }
  return {node:el('div','agentic',[fold,b,out]),add(x){if(Array.isArray(x)&&x.length){items.push(...x);draw()}}};
}
screen('work',{heading:C.work.heading,draw(box,arg){
  const live=livePanel();const result=el('div','result');const ag=agentic();
  CLAUDE.on=false;CLAUDE.req=null;CLAUDE.slot=null;
  box.append(live.node,result);
  if(arg&&arg.kind==='reload'){
    ${/* After a reload: the newest invoice as the server has it, and its steps so far (no times: they were not measured here).
       Only this invoice's rows (the company starts with a paid invoice of its own: its rows are not this one's). */""}
    const mine=(e)=>!(typeof e.subject==='string'&&/^AP-\d+$/.test(e.subject)&&arg.invoice&&e.subject!==arg.invoice.id);
    call('GET','/v1/engine/events?after=0&limit=200').then((r)=>{if(r.status===200&&Array.isArray(r.json.items)){const it=r.json.items.filter(mine);live.add(it);claudeSeen(it);ag.add(it)}});
    ${/* A copy caught as the same file comes back as that answer (kept with the page's history), never as its paid original. */""}
    const drawIt=(inv)=>{if(S.screen!=='work'||!box.isConnected)return;result.replaceChildren();
      drawResult(result,{status:200,json:Object.assign({invoice:inv},arg.upload&&typeof arg.upload==='object'?{kind:String(arg.upload.kind||''),sha256:String(arg.upload.sha256||'')}:{},arg.cash&&typeof arg.cash==='object'?{cash:arg.cash}:{})},null);
      result.append(ag.node)};
    ${/* 16 Nov (review): the invoice as the server has it now, not as it was filed: paid since (the agent's payment runs in
       the background) opens its paid screen; filed for the CFO since carries its terms, so Send to CFO opens them. */""}
    const was=arg.invoice;
    if(!was||typeof was.id!=='string'){drawIt(was);return}
    invoiceNow(was.id).then((cur)=>{if(S.screen!=='work'||!box.isConnected)return;if(cur&&was.status!=='paid'&&paidGo(cur,'replace'))return;drawIt(cur||was)});
    return;
  }
  const sk=skeleton();result.append(sk.node);
  ${/* Jury, 17 Nov: the previous invoice's late rows (its Coder agent books it after the payment) are not this one's. */""}
  const earlier=new Set([S.cost&&S.cost.invoice,S.proposal&&S.proposal.invoice].filter((x)=>typeof x==='string'));
  const ours=(items)=>items.filter((e)=>!(e&&typeof e.subject==='string'&&earlier.has(e.subject)));
  S.cost={micros:0,models:[],invoice:null};S.settled=null;S.cred=null;S.awx=null;save();
  const t0=performance.now();
  ${/* A line aimed at the AI that the engine flagged while it filed this invoice (its own event, read by the poller):
     said under the answer once both are in. The answer is the engine's as for any invoice (the line changed nothing). */""}
  let flagged=false,drawn=false;
  const flag=()=>{if(!flagged||!drawn||S.screen!=='work'||result.querySelector('.flagged'))return;
    const p=el('p','flagged',[icon('shield-check',18),el('span','',C.work.injected)]);const at=result.querySelector('.acts');if(at)at.before(p);else result.append(p)};
  pollStart((all)=>{const items=ours(all);live.add(items,t0);claudeSeen(items);sk.see(items);ag.add(items);if(items.some((e)=>e&&e.event==='document.injection_flagged')){flagged=true;flag()}});
  const req=arg.kind==='sample'?api('POST','/v1/engine/samples/'+encodeURIComponent(arg.key)):api('POST','/v1/engine/compose',arg.body);
  req.then((r)=>{
    if(!box.isConnected)return;
    const ms=performance.now()-t0;
    pollDone();askClose('skeleton');live.settle(ms);
    if(S.screen!=='work')return;
    ${/* A compose the server refused (400): back to the form as it was sent, its words calmly under it. */""}
    if(arg.kind==='compose'&&r.status===400){show('invoice',{draft:arg.body,said:words(r.json,C.work.failed)});return}
    result.replaceChildren();drawResult(result,r,ms);if(r.status===200||r.status===201)result.append(ag.node);drawn=r.status===200;flag();
    ${/* Back from the next step returns to this answer, never files the invoice again. */""}
    const filed=r.json&&r.json.invoice&&typeof r.json.invoice==='object'?r.json.invoice:null;if(filed&&S.cost){S.cost.invoice=filed.id;save()}if(filed)remember('work',Object.assign({invoice:filed,upload:{kind:r.json.kind,sha256:r.json.sha256}},r.json.cash&&typeof r.json.cash==='object'?{cash:r.json.cash}:{}),'replace');
    const b=result.querySelector('.btn.primary');if(b)b.focus();
  });
}});

${/* The passkey: whether this device can make one, and its word for it (a guess from the platform, never proven). */""}
const hasPasskeys=()=>!!(window.PublicKeyCredential&&navigator.credentials);
${/* This page's address to copy, for a browser that cannot sign here (opened again in Safari or Chrome). */""}
function openCard(){
  const O=C.open;const said=el('span','hint','');
  const b=el('button','btn',O.copy);b.type='button';
  b.addEventListener('click',async()=>{
    ${/* The clipboard may refuse or never answer: 1.5 s, then the fallback, then the address itself, to copy by hand. */""}
    let done=false;try{await Promise.race([navigator.clipboard.writeText(location.href),new Promise((_,no)=>{const copyTimer=setTimeout(()=>no(new Error('slow')),1500);return copyTimer})]);done=true}catch(e){}
    if(!done){const t=document.createElement('textarea');t.value=location.href;t.setAttribute('readonly','');document.body.append(t);t.select();try{done=document.execCommand('copy')}catch(e){}t.remove()}
    said.textContent=done?O.copied:location.href;
  });
  return el('div','openl',[b,said]);
}
${/* A passkey prompt given up after 2 min: some in-app web views leave it open without ever showing it. Windows Hello
   (where to save the passkey, then face or PIN) can take longer than 30 s (Max, 16 Nov), so the wait is 2 min. */""}
async function withTimeout(fn){
  const ac=new AbortController();let late=false;const passkeyTimer=setTimeout(()=>{late=true;ac.abort()},120000);
  try{return await fn(ac.signal)}catch(e){if(late){const x=new Error('timeout');x.name='PasskeyTimeout';throw x}throw e}finally{clearTimeout(passkeyTimer)}
}
const method=()=>methodOf(C.method,navigator.userAgent||'');
const cap1=(s)=>s?s[0].toUpperCase()+s.slice(1):s;
${/* An answer drawn below the fold is scrolled into view (the sticky nav kept clear by scroll-padding-top), gently unless reduced. */""}
const inView=(n)=>{const r=n.getBoundingClientRect();if(r.top>=0&&r.top<innerHeight*0.6)return;let calm=false;try{calm=matchMedia('(prefers-reduced-motion: reduce)').matches}catch(e){}n.scrollIntoView({block:'start',behavior:calm?'auto':'smooth'})};
${/* The engine's approval passkey signs the proposal's challenge (the SHA-256 of its exact terms).
   With a post-quantum key bound to it (./pqHybridUi.ts), the same confirmation signs with both; the second is kept in S.pq. */""}
async function signTerms(challenge,credentialId,signal){
  const c=await navigator.credentials.get({signal,publicKey:{challenge:fromB64u(challenge),rpId:CFG.rpId,allowCredentials:[{type:'public-key',id:fromB64u(credentialId)}],userVerification:'required',timeout:120000,extensions:pqExt()}});
  const b=await approvalBody(c,{challenge});S.pq=b.pq||null;
  return b.credential;
}
__PQ__
${/* Round 7: the demo company's passkey made from the work screen (a Reject that sets another invoice free asks for it),
   as the approval's own makes it; answers its credential id, or null.
   alone (24 Dec 2026): no second key asked for here; seen: handed the made credential. */""}
async function makeDemoPasskey(alone,seen){
  const s=await api('POST','/v1/engine/passkey/start');if(s.status!==200||!s.json.user)return null;
  const made=await withTimeout((signal)=>navigator.credentials.create({signal,publicKey:{rp:{id:s.json.rp.id,name:s.json.rp.name},user:{id:new TextEncoder().encode(s.json.user.id),name:s.json.user.name,displayName:s.json.user.displayName},
    challenge:fromB64u(s.json.challenge),pubKeyCredParams:[{type:'public-key',alg:-50},{type:'public-key',alg:-49},{type:'public-key',alg:-48},{type:'public-key',alg:-7},{type:'public-key',alg:-257}],excludeCredentials:(s.json.exclude||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),
    authenticatorSelection:{userVerification:'required',residentKey:'discouraged'},attestation:'none',timeout:120000,extensions:pqExt()}}));
  const f=await api('POST','/v1/engine/passkey/finish',{code:s.json.code,credential:registrationOf(made)});
  if(f.status!==200)return null;
  ${/* 22 Dec 2026: and its second key where the passkey can hold one, as the approval's own; else the passkey signs alone. */""}
  if(seen)seen(made);
  if(!alone&&prfReported(made))try{await pqEnrol()}catch(e){}
  if(typeof f.json.credential_id==='string'&&f.json.credential_id)return f.json.credential_id;
  const st=await api('GET','/v1/engine');return (st.json&&st.json.passkey&&st.json.passkey.credential_id)||null;
}
${/* The one pay request (screen 3's pay as signed, screen 4's fields): POST .../pay with payBody's {terms, credential}. */""}
const payCall=(pid,body)=>api('POST','/v1/engine/proposals/'+encodeURIComponent(pid)+'/pay',withPq(body));
const withPq=(b)=>S.pq?Object.assign({},b,{pq:S.pq}):b;
${/* The engine's retry route, on the visitor's button only (screens 3 and 4). */""}
const retryCall=(pid)=>api('POST','/v1/engine/proposals/'+encodeURIComponent(pid)+'/retry');
const cancelled=(e)=>e&&typeof e.name==='string'&&/^(NotAllowedError|AbortError|InvalidStateError|SecurityError|NotSupportedError)$/.test(e.name);
${/* One main button whose label and action change with the step; it is off while a request or a prompt is open. */""}
function mainButton(){
  const b=btn('',true);let act=null;
  ${/* A button that is off loses the focus: given back when the step is done and nothing else took it (24 Dec 2026). */""}
  b.addEventListener('click',async()=>{if(b.disabled||!act)return;const had=document.activeElement===b;b.disabled=true;try{await act()}finally{if(b.isConnected){b.disabled=false;if(had&&!b.hidden&&(!document.activeElement||document.activeElement===document.body))b.focus({preventScroll:true})}}});
  return {node:b,set(label,fn){b.textContent=label;act=fn;b.hidden=false;b.disabled=false},off(label){b.textContent=label;act=null;b.disabled=true}};
}

${/* The suppliers on file, read once (the approval's IBAN row). */""}
let SUPP=null;
const suppliersOnFile=()=>(SUPP||(SUPP=api('GET','/v1/engine/suppliers').then((r)=>r.status===200&&Array.isArray(r.json.items)?r.json.items:[]).catch(()=>[]))).then((x)=>{if(!x.length)SUPP=null;return x});
${/* The terms being prepared for an invoice (started from screen 2's answer), taken once by screen 3. */""}
const PREP=new Map();
${/* 16 Nov (review): an invoice the server says is paid (the agent paid it in the background, or the CFO's signature did)
   opens on its paid screen after Back or a reload, never as a fresh decision. False when it is not paid. */""}
const paidGo=(inv,how)=>{if(!inv||inv.status!=='paid'||!inv.proposal||typeof inv.proposal.id!=='string')return false;if(!(S.proposal&&S.proposal.id===inv.proposal.id)){S.proposal={id:inv.proposal.id,challenge:inv.proposal.challenge,terms_sha256:inv.proposal.terms_sha256,invoice:inv.id,alone:!!(inv.alone_limit&&inv.alone_limit.within)};S.settled={};S.cred=null;S.awx=null;save()}show('books',{settled:S.settled||{}},how);return true};
${/* The server's current view of one invoice (null when it cannot be read). */""}
const invoiceNow=(id)=>api('GET','/v1/engine/invoices').then((r)=>{const items=r.status===200&&Array.isArray(r.json.items)?r.json.items:[];return items.find((x)=>x&&x.id===id)||null}).catch(()=>null);
${/* The terms of GET .../terms, only when they are there to read (an amount, a currency and who is paid) and are the ones
   this proposal's challenge is for: else null, and nothing asks for a passkey. */""}
const termsOf=(r,sha)=>{const j=r.status===200&&r.json||{},t=j.terms;return t&&typeof t==='object'&&j.terms_sha256===sha&&['amount','currency','beneficiary_name'].every((k)=>typeof t[k]==='string'&&t[k].trim())?t:null};
${/* 3 Approve: the proposal's facts, its short hash and the exact terms in a fold; one button in two labelled stages. */""}
function factRows(p,inv,terms,whole){
  const facts=Array.isArray(p.facts)?p.facts.filter(Array.isArray):[]; // the first two are what noSign asks for: the amount, then the payee
  const amount=facts[0]?String(facts[0][1]):'';
  const payee=facts[1];
  const m=payee?/^(.*), IBAN \S*?(\w{2,8})$/.exec(String(payee[1])):null;
  const pairs=[];
  if(payee)pairs.push(m?[String(payee[0]),m[1]]:[String(payee[0]),String(payee[1])]);
  ${/* 14 Nov (approval sheet): the payee's rows (name, IBAN, BIC, invoice number) in their own block, the rest of the terms under the amount. */""}
  const T=terms&&typeof terms==='object'?terms:null;const cv=T&&T.conversion&&typeof T.conversion==='object'?T.conversion:null;
  ${/* A CFO's eye (14 Nov): the payee's whole IBAN in groups of four, its BIC and the invoice number. The terms sign the
     payee on file (beneficiary_id), its IBAN's last four and its BIC; the whole IBAN is that payee's, from the suppliers
     on file, shown once it matches by name and last four (until then, its last four). */""}
  const last4=T&&typeof T.iban_last4==='string'?T.iban_last4:m?m[2]:'';
  let ibanDd=null;
  if(last4){ibanDd=el('dd','mono','…'+last4);pairs.push([C.proposal.iban,ibanDd]);
    const name=T&&T.beneficiary_name?String(T.beneficiary_name):m?m[1]:'';
    suppliersOnFile().then((list)=>{const sup=list.find((x)=>x&&typeof x.iban==='string'&&x.name===name&&x.iban.replace(/\s/g,'').slice(-4)===last4);if(sup&&ibanDd){ibanDd.textContent=sup.iban.replace(/\s/g,'').replace(/(.{4})/g,'$1 ').trim();if(whole)whole(ibanDd.textContent)}})}
  if(T&&typeof T.bic==='string'&&T.bic)pairs.push([C.proposal.bic,T.bic]);
  ${/* The terms' invoice_no is the ledger's key, '<number> · <supplier>': the number alone here (the payee is its own row). */""}
  if(T&&typeof T.invoice_no==='string'&&T.invoice_no)pairs.push([C.proposal.invoiceNo,T.invoice_no.split(' · ')[0]]);
  const nPayee=pairs.length;
  if(inv&&inv.due_date)pairs.push([C.proposal.due,dateOf(inv.due_date)]);
  ${/* Everything else the passkey signs, in words (try-fixes, 13 Nov): the conversion, the fee's cap and the deadline. */""}
  if(cv&&cv.sell_amount&&cv.buy_amount)pairs.push([C.proposal.fx,fill(C.proposal.fxLine,{sell:cash(cv.sell_currency,cv.sell_amount),buy:cash(cv.buy_currency,cv.buy_amount),rate:rateLine(cv)})]);
  if(T&&T.fee_max)pairs.push([C.proposal.feeCap,fill(C.proposal.feeLine,{money:cash(T.currency,T.fee_max)})]);
  if(T&&T.expires_at)pairs.push([C.proposal.expires,whenOf(T.expires_at)]);
  const dl=(ps,cls)=>{const d=el('dl',cls);for(const [k,v] of ps)d.append(el('dt','',k),typeof v==='string'?el('dd','',v):v);return d};
  return {amount,payee:dl(pairs.slice(0,nPayee),'read payee'),list:dl(pairs.slice(nPayee),'read')};
}
${/* 14 Nov: the Airwallex card: the live sandbox quote the terms carry (id, rate, amounts, a countdown to its valid-to),
   or the recorded rate and why. Only for terms that convert; the note comes with GET .../terms as fx_quote.
   17 Nov (jury): the shortfall in the signed terms' own figures, only when they add up to the amount bought to the cent
   (free = available − floor − spoken for; need = amount + fee reserve; bought = need − free); else the rule in words. */""}
function fxWhy(X,t,cv){
  const ct=(v)=>{const m=/^(\d+)\.(\d{2})$/.exec(String(v??''));return m?Number(m[1])*100+Number(m[2]):NaN};const e=(n)=>cash('EUR',(n/100).toFixed(2));
  const b=t.balances_before&&typeof t.balances_before==='object'?t.balances_before:{},f=t.floors&&typeof t.floors==='object'?t.floors:{};
  const av=ct(b.eur_available),fl=ct(f.eur_floor),held=ct(f.eur_obligations),amt=ct(t.amount),fee=ct(t.fee_max),buy=ct(cv.buy_amount);
  const free=av-fl-held,need=amt+fee;
  if(t.currency==='EUR'&&[av,fl,held,amt,fee,buy].every(Number.isFinite)&&free>=0&&need-free===buy)return fill(X.shortFig,{free:e(free),available:e(av),floor:e(fl),held:e(held),need:e(need),fee:e(fee),short:e(buy)});
  return fill(X.short,{fee:cash(String(t.currency||'EUR'),t.fee_max)});
}
function fxCard(note,terms,limitBps){
  ${/* 30 Nov (buyer review): in sight, what it buys and, live, the time left; the quote id, the six-decimal rate, the
     valid-to, the FX limit and the cash-floor arithmetic behind a "Details" fold, closed (they stay in the signed terms). */""}
  const X=C.fxCard;const cv=terms&&terms.conversion&&typeof terms.conversion==='object'?terms.conversion:null;
  if(!cv||!note||typeof note!=='object'||note.quote_id!==cv.quote_id)return null;
  const live=note.source==='airwallex-sandbox';const d=el('dl',''),more=el('dl','');
  const row=(k,v,cls)=>d.append(el('dt','',k),el('dd',cls||'',v));
  const deep=(k,v,cls)=>more.append(el('dt','',k),el('dd',cls||'',v));
  if(live)deep(X.quote,String(cv.quote_id),'mono');
  deep(X.rate,rateLine(cv));
  row(X.amounts,fill(X.amountsLine,{buy:cash(cv.buy_currency,cv.buy_amount),sell:cash(cv.sell_currency,cv.sell_amount)}));
  const fold=el('details','fxmore',[el('summary','',X.details),more]);
  const box=el('section','awx'+(live?' live':''),[el('h3','',live?X.live:X.recorded),d]);
  ${/* 17 Nov (jury): why it buys this amount, from the plan's rule and the terms' own fee reserve (no figure of its own). */""}
  if(cv.buy_currency==='EUR'&&terms&&terms.fee_max)fold.append(el('p','fxwhy',fxWhy(X,terms,cv)));
  if(live){
    const left=el('dd','');d.append(el('dt','',X.valid),left);
    const end=Date.parse(String(cv.valid_to||''));
    const tick=()=>{const ms=end-Date.now();if(!(ms>0)){left.textContent=X.expired;return false}const s=Math.floor(ms/1000);left.textContent=fill(X.left,{left:(Math.floor(s/60)?Math.floor(s/60)+' min ':'')+(s%60)+' s'});return true};
    if(tick()){const quoteTimer=setInterval(()=>{if(!box.isConnected||!tick())clearInterval(quoteTimer)},1000)}
    if(isFinite(end))deep(X.validTo,whenOf(String(cv.valid_to)));
    box.append(el('p','',X.liveNote));
  }else box.append(el('p','',fill(X.recordedNote,{why:(typeof note.reason==='string'&&X.why[note.reason])||X.why.unavailable})));
  if(typeof limitBps==='number'&&limitBps>0)deep(X.limit,fill(X.limitLine,{pct:(limitBps/100).toFixed(2)}));
  box.append(fold);
  box.setAttribute('data-awx',live?'live':'recorded');
  return box;
}
${/* 14 Nov (step 2): the Paid step's Airwallex card: the sandbox transfer of the signed payment (its id selected whole on a
   tap, its status, and the signed hash Airwallex keeps in its metadata), or why the simulated bank alone paid. */""}
function payoutCard(n,sha){
  const X=C.payoutCard;if(!n||typeof n!=='object'||n.terms_sha256!==sha)return null;
  const live=n.source==='airwallex-sandbox';const d=el('dl','');
  const row=(k,v,cls)=>d.append(el('dt','',k),el('dd',cls||'',v));
  ${/* Jury, 17 Nov: within the agent's limit nobody approved it, so the hash is named for the terms it paid. */""}
  const alone=!!(S.proposal&&S.proposal.alone&&S.proposal.terms_sha256===sha);
  if(live){row(X.transfer,String(n.transfer_id),'mono');row(X.status,String(n.status).replace(/_/g,' '));row(X.amount,cash(n.currency,n.amount));row(alone?X.hashAlone:X.hash,String(sha),'mono')}
  const box=el('section','awx'+(live?' live':''),[el('h3','',live?X.live:X.simulated),...(live?[d]:[]),
    el('p','',live?(alone?X.liveNoteAlone:X.liveNote):fill(X.simulatedNote,{why:(typeof n.reason==='string'&&X.why[n.reason])||X.why.unavailable}))]);
  box.setAttribute('data-awx-payout',live?'live':'simulated');
  if(live&&n.status!=='PAID'){
    const said=el('p','hint',X.simulateNote);const b=btn(X.simulate);
    b.addEventListener('click',async()=>{
      b.disabled=true;b.textContent=X.simulating;
      const r=await api('POST','/v1/engine/proposals/'+encodeURIComponent(S.proposal&&S.proposal.id||'')+'/payout/simulate');
      const j=r.status===200?r.json:{};
      if(j.note&&typeof j.note==='object'&&j.note.terms_sha256===sha){S.awx=j.note;save()}
      if(j.ok){const again=payoutCard(S.awx,sha);if(again)box.replaceWith(again);return}
      b.disabled=false;b.textContent=X.simulate;
      said.textContent=((typeof j.reason==='string'&&X.simWhy[j.reason])||X.simWhy.unavailable)+'. '+X.simulateNote;
    });
    box.append(el('p','',b),said);
  }
  return box;
}
${/* The full terms, pretty-printed (the passkey signs the SHA-256 of their canonical JSON, the same fields). */""}
function termsFold(p,terms){
  const pre=el('pre','terms mono');const f=el('details','',[el('summary','',C.approve.terms),el('p','hint',C.approve.termsNote),pre]);
  if(terms&&typeof terms==='object'){pre.textContent=JSON.stringify(terms,null,2);return f}
  let asked=false;
  f.addEventListener('toggle',()=>{if(!f.open||asked)return;asked=true;
    api('GET','/v1/engine/proposals/'+encodeURIComponent(p.id)+'/terms').then((r)=>{
      if(r.status===200&&r.json.terms&&typeof r.json.terms==='object')pre.textContent=JSON.stringify(r.json.terms,null,2);else{asked=false;pre.replaceWith(note(words(r.json,C.approve.failed)))}})});
  return f;
}
${/* 14 Nov (jury): an FX quote held for costing more than the limit over the market rate, from the engine's reason: the
   hold first, the quote beside the market (the quote marked), the rule with the limit; null for any other reason. */""}
function fxHoldOf(why){
  const m=/^The locked quote costs ([A-Z]{3}) ([\d,]+\.\d{2}), ([\d.]+)% above the market's current rate \(([A-Z]{3}) ([\d,]+\.\d{2})\)/.exec(String(why||''));
  if(!m)return null;const F=C.fxHold;const q=m[1]+' '+m[2];
  return {tone:'hold',code:'fx_markup',head:F.head,rows:[[F.quote,q+' · '+fill(F.over,{pct:m[3]}),q],[F.market,m[4]+' '+m[5],'']],said:'',rule:fill(F.rule,{limit:F.limitPct}),words:[why]};
}
${/* 14 Dec 2026 (the owner): a payment the engine would not plan because a currency would drop below its cash floor, from
   the engine's reason (src/policy/treasury.ts): the hold, what the balance would be against the floor, nothing sent; null
   for any other reason. */""}
function floorHoldOf(why){
  const m=/([A-Z]{3}) would (?:now )?drop to (-?[\d,]+\.\d{2}), under its floor of ([\d,]+\.\d{2})/.exec(String(why||''));
  if(!m)return null;const F=C.floorHold;const c=m[1];
  return {tone:'hold',code:'cash_floor',head:fill(F.head,{currency:c}),rows:[[fill(F.after,{currency:c}),cash(c,m[2].replace(/,/g,'')),cash(c,m[2].replace(/,/g,''))],[F.floor,cash(c,m[3].replace(/,/g,'')),'']],said:F.said,rule:'',words:[why]};
}
${/* A sample's risk, from the engine's measured outcome for it (its kind, finding or status): a label and a tone. */""}
function riskOf(x){
  if(!x||typeof x!=='object')return null;const R=C.inbox.risk;
  const k=x.kind==='duplicate_document'?'duplicate_document':typeof x.finding==='string'&&R[x.finding]?x.finding:x.status==='ready'?'clean':null;
  return k?{label:R[k],tone:k==='clean'?'ok':k==='possible_fraud'||k==='duplicate_document'?'bad':'warn'}:null;
}
${/* The receipt's skeleton while the terms are filed: the amount's and three rows' shapes, no value (nothing before its answer).
   Six rows and the hash's pill, as the receipt has them, and the two lines and the fold under it: no jump when they come. */""}
function receiptSkel(){const d=el('div','receipt skel');d.setAttribute('aria-busy','true');d.append(el('span','sk amt'));for(let i=0;i<6;i++)d.append(el('div','skr',[el('span','sk'),el('span','sk')]));d.append(el('span','sk pill'));
  return el('div','',[d,el('div','skl',[el('span','sk'),el('span','sk'),el('span','sk')])])}
${/* 11 Dec (Max): the two locks of a payment, drawn as padlocks: open on the approval, closing one after the other once
   it is paid. An SVG made here (a body and a shackle that drops when shut); the words say what each lock is. */""}
function lockSvg(){const ns='http://www.w3.org/2000/svg';const s=document.createElementNS(ns,'svg');for(const [k,v] of [['viewBox','0 0 24 24'],['width','30'],['height','30'],['fill','none'],['stroke','currentColor'],['stroke-width','1.8'],['stroke-linecap','round'],['aria-hidden','true']])s.setAttribute(k,v);
  const sh=document.createElementNS(ns,'path');sh.setAttribute('d','M7 11V7a5 5 0 0 1 10 0v4');sh.setAttribute('class','shackle');
  const body=document.createElementNS(ns,'rect');for(const [k,v] of [['x','4'],['y','11'],['width','16'],['height','10'],['rx','2.5']])body.setAttribute(k,v);
  const dot=document.createElementNS(ns,'circle');for(const [k,v] of [['cx','12'],['cy','16'],['r','1.4']])dot.setAttribute(k,v);s.append(sh,body,dot);return s}
function twoLocks(shut){
  const L=C.locks;if(!L)return null;
  const one=(n,x)=>el('li','lk lk'+n,[el('span','lki',lockSvg()),el('span','lkt',[el('b','',x.h),el('span','',x.p)]),el('span','lks',shut?L.shut:L.open)]);
  const box=el('section','locks'+(shut?' shut':''),[el('p','lkh',L.heading),el('ol','',[one(1,L.one),one(2,L.two)])]);box.setAttribute('aria-label',L.heading);
  return box;
}
screen('approve',{heading:C.approve.heading,draw(box,arg){
  const A=C.approve;const inv=arg&&arg.invoice||null;
  const top=el('div','');const said=el('div','');said.setAttribute('role','status');
  const filing=fill(A.filing,{method:method()});
  const main=mainButton();main.off(filing);
  const live=livePanel();
  ${/* The way out of a browser that cannot sign: shown without passkeys, or after a refusal that came at once (no prompt
     was shown): open this page in Safari or Chrome, its address to copy. */""}
  const card=openCard();card.hidden=true;let stuck=false;
  ${/* The sheet's two actions: sign (the main button), or go back without signing (nothing is signed or paid).
     Jury, 17 Nov: gone (hidden and disabled) from the tap that signs until the sheet is back (stage), so leaving cannot
     race the approval or the pay call it starts. */""}
  const notNow=btn(A.notNow);notNow.classList.add('quiet');notNow.hidden=true;notNow.disabled=true;notNow.addEventListener('click',()=>{if(notNow.hidden||notNow.disabled)return;show('invoice')});
  const acts=el('div','acts sign',[main.node,notNow]);
  ${/* What the button signs, said with the button (24 Dec 2026): the payment from the terms the passkey signs, the supplier's
     whole account number once it is on the screen, and that it is test money. For a screen reader; the sheet shows the same. */""}
  const said1=el('p','sr');said1.id='sign-says';main.node.setAttribute('aria-describedby','sign-says');
  const saySign=(t,iban)=>{const due=inv&&inv.due_date,lines=sayTerms(Object.assign({test_money:true},t),'en',{due}).map((x)=>x.say),whole=iban?sayAccount(iban,'en'):null;
    if(whole&&t&&t.iban_last4&&iban.replace(/\s/g,'').endsWith(t.iban_last4)){const i=lines.indexOf(sayAccount(t.iban_last4,'en').say);if(i>=0)lines[i]=whole.say}said1.textContent=lines.join(' ')};
  const locks=twoLocks(false);
  box.append(top,...(locks?[locks]:[]),said,said1,acts,card,live.node);
  let p=null,eng=null,terms=null;
  const saves=el('span','',' '+fill(A.saves,{host:CFG.rpId}));
  ${/* A request still out after 30 s: one calm line under the button (from the poller's tick), gone when it returns. */""}
  const slow=el('p','hint',A.slow);
  const track=(req)=>{const t0=performance.now();pollStart((items)=>live.add(items,t0),()=>{if(!slow.isConnected)said.append(slow)});return req.then((r)=>{pollDone();live.settle(performance.now()-t0);slow.remove();return r})};
  ${/* The button while a step runs: its own label, and the ring. */""}
  const busy=(label)=>{main.node.textContent=label;main.node.classList.add('asking')};
  const idle=()=>main.node.classList.remove('asking');
  async function file(){
    said.replaceChildren();main.off(filing);
    if(!top.children.length)top.append(receiptSkel());
    const ready=inv&&inv.proposal&&inv.proposal.status==='PENDING_APPROVAL'&&!arg.again?inv.proposal:null;
    ${/* Terms already being prepared from screen 2: that request's answer, not a second one. */""}
    const pre=!ready&&!arg.again&&inv&&inv.id&&PREP.has(inv.id)?PREP.get(inv.id):null;if(inv&&inv.id)PREP.delete(inv.id);
    ${/* The engine's status (is there a passkey?) is read beside the proposal, not after it. */""}
    const stq=api('GET','/v1/engine');
    let r=ready?{status:200,json:{proposal:ready}}
      :pre?await track(pre)
      :inv&&inv.id?await track(api('POST','/v1/engine/invoices/'+encodeURIComponent(inv.id)+'/pay'))
      :S.proposal?await api('GET','/v1/engine/proposals/'+encodeURIComponent(S.proposal.id)):{status:0,json:{}};
    const st=await stq;
    ${/* 16 Nov (review): already filed (Back, then Send again) or already paid: the server's own state, never a loop of 409s. */""}
    if(r.status===409&&inv&&inv.id){const cur=await invoiceNow(inv.id);if(S.screen!=='approve')return;if(paidGo(cur))return;if(cur&&cur.proposal&&cur.proposal.status==='PENDING_APPROVAL')r={status:200,json:{proposal:cur.proposal}}}
    if(S.screen!=='approve')return;
    if(r.status!==200||!r.json.proposal||typeof r.json.proposal.id!=='string'){said.replaceChildren();const why=words(r.json,A.failed),fxw=fxHoldOf(why);
      if(fxw){top.replaceChildren(whyNode(fxw,[el('p','',why)]));main.set(C.fxHold.button,()=>{arg=Object.assign({},arg,{again:true});return file()});return}
      ${/* A payment that would take a currency below its floor: the hold, and the way on (another invoice), never "file it again". */""}
      const flw=floorHoldOf(why);if(flw){top.replaceChildren(whyNode(flw,[el('p','',C.floorHold.rule),el('p','',why)]));main.set(C.work.another,()=>show('invoice'));return}
      top.replaceChildren(note(why));main.set(A.fileAgain,()=>{arg=Object.assign({},arg,{again:true});return file()});return}
    p=r.json.proposal;eng=st.status===200?st.json:{passkey:null};
    S.proposal={id:p.id,challenge:p.challenge,terms_sha256:p.terms_sha256,invoice:inv&&inv.id||(S.proposal&&S.proposal.invoice)||null};S.cred=null;save();
    ${/* 16 Nov: paid by the agent alone, within the limit (Pay's answer: alone, settled): nothing to sign; on to the books.
       Its Airwallex sandbox transfer (or why the simulated bank alone paid) comes as the pay route's does: airwallex_payout. */""}
    if(r.json.alone&&r.json.settled&&typeof r.json.settled==='object'){S.proposal.alone=true;S.settled=r.json.settled;S.awx=r.json.airwallex_payout&&typeof r.json.airwallex_payout==='object'?r.json.airwallex_payout:null;save();show('books',{settled:S.settled});catchUp();return}
    ${/* The stored terms, for the rows of what is signed and the fold. Not read: nothing to sign yet (stage). */""}
    const tr=await api('GET','/v1/engine/proposals/'+encodeURIComponent(p.id)+'/terms');
    if(S.screen!=='approve')return;
    terms=termsOf(tr,p.terms_sha256);
    saySign(terms);const f=factRows(p,inv,terms,(iban)=>saySign(terms,iban));const awx=fxCard(tr.status===200?tr.json.fx_quote:null,terms,tr.status===200?tr.json.fx_limit_bps:null);
    top.replaceChildren(el('div','receipt sheet',[el('p','sheet-h',A.sheet),f.payee,el('p','amount',f.amount),f.list,el('p','short mono hashpill',String(p.terms_sha256||'').slice(0,12)+'…')]),
      el('div','slot quote',awx?[awx]:[]),el('p','limit muted',A.limit),termsFold(p,terms),el('p','muted',[A.signs,' ',el('span','mono sha',fill(A.signsSha,{sha:String(p.terms_sha256||'').slice(0,8)})),saves]));
    stage();
  }
  ${/* again: after a failure the button says Try again; it is never hidden, so there is always a way on.
     22 Dec 2026: nobody signs what this page does not show. No amount or no payee in the engine's answer
     (./batchCard.ts noSign): no button, and why. The terms not read: no signature either, and Try again reads them again. */""}
  function stage(again){
    notNow.hidden=false;notNow.disabled=false;
    const unseen=noSign({kind:p.kind,facts:p.facts},'en');
    if(unseen){main.off('');main.node.hidden=true;saves.hidden=true;said.replaceChildren(note(unseen));return}
    if(!terms){saves.hidden=true;said.replaceChildren(note(A.noTerms));main.set(A.again,()=>file());return}
    card.hidden=!(stuck||!hasPasskeys());
    if(!hasPasskeys()){said.replaceChildren(note(A.noPasskey));main.set(A.again,()=>stage(true));return}
    saves.hidden=!!(eng&&eng.passkey);
    if(!eng||!eng.passkey){main.set(again?A.again:A.create,createPasskey);return}
    main.set(again?A.again:fill(A.approve,{amount:factRows(p,inv).amount,method:method()}),approve);
  }
  ${/* A failed prompt: a plain line (timed out, cancelled or failed) and Try again; refused at once, before a prompt could
     show: this browser cannot sign here, so open the page in Safari or Chrome (and its address to copy). */""}
  function failedPasskey(e,t0){
    idle();const fast=e&&e.name!=='PasskeyTimeout'&&(/^(NotSupportedError|SecurityError)$/.test(e.name)||(e.name==='NotAllowedError'&&performance.now()-t0<400));if(fast)stuck=true;
    said.replaceChildren(note(e&&e.name==='PasskeyTimeout'?A.timeout:fast?A.noPasskey:cancelled(e)?A.cancelled:A.failed));stage(true);
  }
  ${/* Two taps, each opening its own prompt: create (it uses up the tap's user activation, so Safari would refuse a
     second prompt in the same tap), then approve. Labels say what runs: the start request keeps the button's own label
     (off), "Waiting for your passkey…" only while the browser's prompt is open, "Saving your passkey…" while finish runs. */""}
  async function createPasskey(){
    said.replaceChildren();
    const s=await api('POST','/v1/engine/passkey/start');
    if(s.status!==200||!s.json.user){said.replaceChildren(note(words(s.json,A.failed)));stage();return}
    let made;busy(A.waiting);const t0=performance.now();
    try{made=await withTimeout((signal)=>navigator.credentials.create({signal,publicKey:{rp:{id:s.json.rp.id,name:s.json.rp.name},user:{id:new TextEncoder().encode(s.json.user.id),name:s.json.user.name,displayName:s.json.user.displayName},
      challenge:fromB64u(s.json.challenge),pubKeyCredParams:[{type:'public-key',alg:-50},{type:'public-key',alg:-49},{type:'public-key',alg:-48},{type:'public-key',alg:-7},{type:'public-key',alg:-257}],excludeCredentials:(s.json.exclude||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),
      authenticatorSelection:{userVerification:'required',residentKey:'discouraged'},attestation:'none',timeout:120000,extensions:pqExt()}}))}
    catch(e){failedPasskey(e,t0);return}
    busy(A.saving);saves.hidden=true;
    const f=await track(api('POST','/v1/engine/passkey/finish',{code:s.json.code,credential:registrationOf(made)}));
    idle();
    if(S.screen!=='approve')return;
    if(f.status!==200){said.replaceChildren(note(words(f.json,A.failed)));stage();return}
    if(typeof f.json.credential_id==='string'&&f.json.credential_id){
      ${/* The answer names the passkey: drawn at once. The status is read again in the background, and a later answer
         never takes the passkey away. */""}
      const pk={credential_id:f.json.credential_id};
      ${/* Where the passkey can hold it, the second key is bound at once (one more confirmation); refused or cancelled, the
         passkey signs alone, as it does on a device without it. */""}
      let two=false;if(prfReported(made)){busy(A.second);said.replaceChildren(note(A.secondWhy));try{await pqEnrol();two=true}catch(e){}idle();if(S.screen!=='approve')return;said.replaceChildren(...(two?[note(A.secondDone)]:[]))}
      eng=Object.assign({},eng,{passkey:pk});stage();
      api('GET','/v1/engine').then((st)=>{if(st.status===200&&st.json&&typeof st.json==='object')eng=Object.assign({},st.json,{passkey:st.json.passkey||(eng&&eng.passkey)||pk})});
      return;
    }
    const st=await api('GET','/v1/engine');if(st.status===200)eng=st.json;
    stage();
  }
  ${/* The passkey's prompt opens on the tap itself: nothing is asked of the server before navigator.credentials.get. */""}
  async function approve(){
    said.replaceChildren();notNow.hidden=true;notNow.disabled=true;busy(A.waiting);const t0=performance.now();
    let signed;
    try{signed=await withTimeout((signal)=>signTerms(p.challenge,eng.passkey.credential_id,signal))}catch(e){failedPasskey(e,t0);return}
    ${/* The ring stays while the approval is sent; the tick shows as soon as its answer is in. */""}
    busy(A.approving);
    const r=await track(api('POST','/v1/engine/proposals/'+encodeURIComponent(p.id)+'/approve',withPq({terms_sha256:p.terms_sha256,credential:signed})));
    idle();
    if(S.screen!=='approve')return;
    if(r.status===200&&r.json.status==='approved'&&r.json.held===true){
      ${/* Held: the approval is stored and nothing is paid (drawn from its answer); the signature is kept for screen 4,
         and the pay call starts at once, in the same tap.
         The signature is a step passed on its own, whatever the payment then does (review, 14 Nov). */""}
      S.cred=signed;S.passed=runKit.mark(S.passed,'sign');save();
      said.replaceChildren(el('p','big ok tick',[icon('circle-check',24),el('span','',A.approved)]));
      return pay(signed);
    }
    if(r.status===200&&r.json.status==='approved'){S.passed=runKit.mark(S.passed,'sign');S.settled=r.json.settled||null;save();show('books',{settled:S.settled});return}
    said.replaceChildren(note(words(r.json,A.failed)));
    if(r.json.status==='expired')main.set(A.fileAgain,()=>{arg=Object.assign({},arg,{again:true});return file()});else stage();
  }
  ${/* Pay as signed, in the approval's tap: the terms from GET .../terms unchanged and the kept signature, to the one pay
     route. "Paying…" with the ring and the rail on Pay while it runs; nothing of the outcome before its answer. */""}
  async function pay(cred){
    const Y=C.pay;
    busy(Y.paying);
    const t=await api('GET','/v1/engine/proposals/'+encodeURIComponent(p.id)+'/terms');
    if(S.screen!=='approve')return;
    if(t.status!==200||!t.json.terms||typeof t.json.terms!=='object'){idle();said.append(note(words(t.json,Y.failed)));main.set(A.retry,()=>pay(cred));return}
    const signedBody=payBody(t.json.terms,t.json.terms,cred);
    const r=await track(payCall(p.id,signedBody));
    idle();
    if(S.screen!=='approve')return;
    const j=r.json,o=r.status===200?j.outcome:null;
    if(o==='paid'&&j.proof){S.proof=j.proof;save()}
    if(o==='paid'){S.settled=j.settled||null;S.awx=j.airwallex_payout&&typeof j.airwallex_payout==='object'?j.airwallex_payout:null;save();show('books',{settled:S.settled});return}
    ${/* Any other answer: the engine's words, calmly, with the button for that outcome (as screen 4 has them). */""}
    const sig=j.layers&&j.layers.signature&&typeof j.layers.signature.reason==='string'&&j.layers.signature.reason?j.layers.signature.reason:null;
    if(o==='paid_once'){said.replaceChildren(el('p','big paidonce',C.approve.paidOnce));main.set(C.books.next,()=>show('did'));return}
    if(o==='expired'){said.replaceChildren(note(words(j,Y.failed)));main.set(A.fileAgain,()=>{arg=Object.assign({},arg,{again:true});return file()});return}
    if(o==='failed'){S.settled=j.settled&&typeof j.settled==='object'?j.settled:null;save();show('books',{settled:S.settled});return}
    if(o==='not_signed'||o==='refused'){if(o==='not_signed'){S.cred=null;save()}said.replaceChildren(note(words(j,sig||Y.failed)));stage();return}
    said.replaceChildren(note(words(j,Y.failed)));main.set(A.retry,()=>pay(cred));
  }
  file();
}});

${/* 4 Try to change it (15 Nov, owner: "it feels staged"), reached after paid from screen 5's main button: every signed
   field a person reads on the approval sheet is the visitor's to change (the amount and its currency, the payee, the
   account ending, the BIC, the invoice number), and three attacks to try. Each attempt is the one pay route with the kept
   signature: Purser's real check answers, and only its answer, once back, is drawn. Every end state has a way on. */""}
screen('pay',{heading:C.pay.heading,draw(box){
  const Y=C.pay,X=C.tamper;const pid=S.proposal&&S.proposal.id;
  const top=el('div','',[el('p','muted',Y.loading)]);const out=el('div','outcome');out.setAttribute('role','status');
  const main=mainButton();main.off(Y.button);main.node.classList.add('asking');
  const live=livePanel();
  ${/* Back to screen 5, a quiet link (the payment is already made). */""}
  const back=el('button','link',Y.back);back.type='button';back.addEventListener('click',()=>show('books',{settled:S.settled}));
  const attacks=el('div','attacks');attacks.hidden=true;
  box.append(top,main.node,attacks,out,el('p','',back),live.node);
  if(!pid){top.replaceChildren(note(Y.failed));return}
  let T=null,intro=null,sending=false;const F={};
  const KEYS=['amount','currency','beneficiary_name','iban_last4','bic','invoice_no'];
  const LABELS={amount:C.proposal.amount,currency:C.invoice.currency,beneficiary_name:C.proposal.payee,iban_last4:C.proposal.account,bic:C.proposal.bic,invoice_no:C.proposal.invoiceNo};
  const IDS={amount:'p-amt',currency:'p-cur',beneficiary_name:'p-payee',iban_last4:'p-acct',bic:'p-bic',invoice_no:'p-no'};
  const fieldOf=(key,cls)=>{const i=input('text');i.autocomplete='off';i.spellcheck=false;i.id=IDS[key];F[key]=i;
    const l=el('label','',LABELS[key]);l.htmlFor=i.id;const tag=el('span','chg',Y.changed);tag.hidden=true;
    return el('div','f'+(cls?' '+cls:''),[el('div','fh',[l,tag]),i])};
  const valueOf=(k)=>k==='amount'?normAmount(F.amount.value,T.terms.amount):k==='currency'||k==='bic'?F[k].value.trim().toUpperCase():F[k].value.trim();
  ${/* A field that differs from the signed value says so in one small word (15 Nov, owner: no red glow), compared as the
     pay route would send it. */""}
  const mark=()=>{for(const k of KEYS){const d=String(valueOf(k))!==String(T.terms[k]);const f=F[k].closest('.f');f.classList.toggle('changed',d);f.querySelector('.chg').hidden=!d}};
  const reset=()=>{for(const k of KEYS)F[k].value=String(T.terms[k]??'');F.amount.setCustomValidity('');mark()};
  const values=()=>{const v={};for(const k of KEYS)v[k]=valueOf(k);return v};
  ${/* The way on from every answer: the finish, or another try with the signed terms back in the fields.
     While an answer with its own way on is shown, "See your result" is the one main button and Pay a quiet one. */""}
  const endActs=()=>{const see=btn(Y.seeResult,true);see.classList.add('see');see.addEventListener('click',()=>show('company'));
    const again=btn(Y.another);again.classList.add('again');again.addEventListener('click',()=>{out.replaceChildren();main.node.classList.add('primary');if(intro)intro.hidden=false;reset();F.amount.focus();inView(top)});
    main.node.classList.remove('primary');
    return el('div','acts end',[see,again])};
  api('GET','/v1/engine/proposals/'+encodeURIComponent(pid)+'/terms').then((r)=>{
    if(S.screen!=='pay')return;
    if(!termsOf(r,S.proposal&&S.proposal.terms_sha256)){top.replaceChildren(note(words(r.json,Y.failed)));return}
    T=r.json;
    const form=el('form','tryform',[fieldOf('amount','big'),el('div','two',[fieldOf('currency','cur'),fieldOf('iban_last4')]),fieldOf('beneficiary_name'),el('div','two',[fieldOf('bic'),fieldOf('invoice_no')])]);
    F.amount.inputMode='decimal';for(const k of ['amount','currency','iban_last4','bic','invoice_no'])F[k].classList.add('mono');
    F.amount.addEventListener('input',()=>F.amount.setCustomValidity(''));
    for(const k of KEYS)F[k].addEventListener('input',mark);
    form.addEventListener('submit',(ev)=>{ev.preventDefault();if(!main.node.disabled)main.node.click()});
    ${/* What to do first, then the fields. */""}
    intro=el('div','',[el('p','',Y.line)]);
    top.replaceChildren(intro,form);reset();
    ${/* 15 Nov (judges): the first attempt is the one-cent change, filled in: one cent more than the signed amount. */""}
    const up=(a)=>{const m=/^(\d+)\.(\d{2})$/.exec(String(a));if(!m)return null;const c=Number(m[1])*100+Number(m[2])+1;return Math.floor(c/100)+'.'+String(c%100).padStart(2,'0')};
    const plus=up(T.terms.amount);if(plus){F.amount.value=plus;mark()}
    ${/* Three attacks, each the same pay route (or, for a planted instruction, a new invoice): what Purser did, and why. */""}
    const atk=(label,glyph,run)=>{const b=el('button','btn quiet atk',[icon(glyph,15),el('span','',label)]);b.type='button';b.addEventListener('click',()=>{if(!main.node.disabled&&!sending)run()});return b};
    attacks.replaceChildren(el('p','ah',Y.attacks),el('div','acts',[
      atk(Y.twice,'circle-check',()=>{reset();send()}),
      atk(Y.bank,'landmark',()=>{reset();F.iban_last4.value=String(T.terms.iban_last4)==='4931'?'0000':'4931';mark();send()}),
      atk(Y.inject,'file-text',()=>show('invoice',{draft:{note:C.invoice.trickNote}}))]));
    attacks.hidden=false;
    main.node.classList.remove('asking');main.set(Y.button,()=>send());
  });
  async function send(){if(sending)return;sending=true;try{await attempt()}finally{sending=false}}
  ${/* 22 Dec 2026: no signature kept (a reload, or a payment opened as already paid): the passkey is asked for the terms, so
     while it is asked the fields are the terms, locked, whatever was typed or attacked. Then the change comes back, marked. */""}
  const here=()=>S.screen==='pay'&&!!S.proposal&&S.proposal.id===pid; // still this payment's screen
  async function signFirst(){
    const st=await api('GET','/v1/engine');if(!here())return null;
    const typed={},lock=(on)=>{for(const k of KEYS)F[k].disabled=on};for(const k of KEYS)typed[k]=F[k].value;
    reset();lock(true);out.replaceChildren(note(Y.signFirst));main.node.textContent=C.approve.waiting;
    try{return await signTerms(S.proposal.challenge,st.json.passkey&&st.json.passkey.credential_id)}catch(e){return null}
    finally{lock(false);for(const k of KEYS)F[k].value=typed[k];mark()}
  }
  async function attempt(){
    const v=values();
    if(v.amount===null){F.amount.setCustomValidity(Y.amountBad);F.amount.reportValidity();return}
    let cred=S.cred;
    if(!cred){
      cred=await signFirst();if(!here())return;
      if(!cred){main.set(Y.button,()=>send());out.replaceChildren(note(C.approve.cancelled));return}
      S.cred=cred;save();
    }
    ${/* While the request runs: "Paying…" with the ring; the answer is drawn the moment it is in (paid: screen 5's stamp). */""}
    main.node.textContent=Y.paying;main.node.classList.add('asking');out.replaceChildren();
    const slow=el('p','hint',C.approve.slow);
    const body=payBody(T.terms,v,cred);
    const t0=performance.now();
    pollStart((items)=>live.add(items,t0),()=>{if(!slow.isConnected)out.append(slow)});
    const r=await payCall(pid,body);
    const ms=performance.now()-t0;
    pollDone();live.settle(ms);main.node.classList.remove('asking');slow.remove();
    if(S.screen!=='pay')return;
    main.set(Y.button,()=>send());
    outcome(r,ms,body.terms);
  }
  function outcome(r,ms,sent){
    const j=r.json,o=r.status===200?j.outcome:null;
    if(o==='paid'&&j.proof){S.proof=j.proof;save()}
    if(o==='paid'){S.settled=j.settled||null;S.awx=j.airwallex_payout&&typeof j.airwallex_payout==='object'?j.airwallex_payout:null;save();show('books',{settled:S.settled});return}
    if(o==='not_signed'){S.cred=null;save();show('approve',{});return}
    ${/* 14 Nov (live QA): on a phone the refusal landed under the fold, the visitor saw only the field; it is brought into view.
       The score's "one-cent change refused" only when the amount alone moved by one cent (review, 14 Nov). */""}
    if(o==='refused'){intro.hidden=true;if(runKit.oneCent(T.terms,sent)){S.passed=runKit.mark(S.passed,'refuse');save()}const card=refused(r,ms,sent);out.replaceChildren(card);inView(card);return}
    ${/* Pay it twice: the signed terms again answer paid once, and the transfers made say nothing moved. */""}
    if(o==='paid_once'){const made=Number(j.transfers_after)-Number(j.transfers_before);
      const card=el('section','why card once paidonce',[el('p','head',[icon('circle-check',20),el('span','',Y.twiceHead)]),el('p','rule',Y.twiceRule),isFinite(made)?el('p','proof xfer',fill(Y.transfers,{n:made})):null,endActs()]);
      card.setAttribute('role','status');out.replaceChildren(card);inView(card);return}
    if(o==='expired'){out.replaceChildren(note(words(j,Y.failed)));main.set(Y.fileAgain,()=>show('approve',{invoice:S.proposal.invoice?{id:S.proposal.invoice}:null,again:true}));return}
    ${/* It ran and did not finish, as far as this answer goes: what became of it is asked and said in one place (show('books')). */""}
    if(o==='failed'){S.settled=j.settled&&typeof j.settled==='object'?j.settled:null;save();show('books',{settled:S.settled});return}
    out.replaceChildren(note(words(j,Y.failed)),endActs());
  }
  function refused(r,ms,sent){
    const j=r.json,L=j.layers&&typeof j.layers==='object'?j.layers:{};const sig=L.signature||{},ex=L.executor||{};
    ${/* 15 Nov (owner: "it glows red when you change something"): a calm, precise diff: each changed field, what was
       signed struck through, what was asked marked, one red word "Refused"; the rule that held and the signature line;
       the stamp, each layer's words, the fingerprints, the round trip and the raw answer under "Show the proof". */""}
    const rows=whyKit.tamperRows(T.terms,sent,j.changed,LABELS,{money:cash});
    const diff=el('ul','diff');
    for(const [k,a,b] of rows){const li=el('li','',[el('span','dk',k),el('s','old',a),el('span','arr',' → '),el('mark','new',b)]);li.setAttribute('aria-label',k+': '+X.signed+' '+a+', '+X.asked+' '+b);diff.append(li)}
    ${/* The signature line says what is so for this payment: the hash in the Airwallex sandbox transfer's metadata only when
       this payment made one (its note names the same signed hash), else the simulated bank's own check. */""}
    const awx=!!(S.awx&&S.awx.source==='airwallex-sandbox'&&S.proposal&&S.awx.terms_sha256===S.proposal.terms_sha256);
    const card=el('section','why refuse card refusal',[el('p','head',el('span','',[el('span','no',X.refused),' '+X.head])),diff,el('p','rule',X.rule),el('p','sigl',fill(awx?X.signAwx:X.signSim,{via:method()===C.method.other?'':' ('+method()+')'}))]);
    card.setAttribute('role','status');
    const proof=el('details','',[el('summary','',X.proof),el('p','stamp',Y.stamp)]);
    if(sig.verified===false){const why=typeof sig.reason==='string'&&/\s/.test(sig.reason.trim())?sig.reason.trim():Y.signatureOff;proof.append(el('p','layer',fill(Y.signature,{reason:why})))}
    if(ex.accepted===false){proof.append(el('p','layer',Y.executor));
      if(typeof ex.said==='string'&&ex.said)proof.append(el('details','',[el('summary','',Y.executorFold),el('p','',ex.said),el('p','hint',Y.executorNote)]))}
    ${/* 15 Nov (judges): the two hashes in view, signed above asked, every differing character marked. */""}
    const h=hashDiff(typeof j.signed_sha256==='string'?j.signed_sha256:'',typeof j.sent_sha256==='string'?j.sent_sha256:'');
    const line=(label,runs)=>el('p','hash mono',[el('span','hl',label),...runs.map((x)=>x[1]?el('mark','',x[0]):x[0])]);
    ${/* 15 Nov (Max, plain words): the two fingerprints in the technical proof, not in the visitor's way. */""}
    proof.append(el('div','hashes',[line(Y.signed,h.a),line(Y.sent,h.b)]));
    proof.append(el('p','verdict',verdict(Y,T.terms,sent,j.changed)));
    proof.append(el('p','proof',fill(Y.roundTrip,{n:Math.round(ms)})));
    const made=Number(j.transfers_after)-Number(j.transfers_before);
    if(isFinite(made))card.append(el('p','proof xfer',fill(Y.transfers,{n:made})));
    if(S.mode&&S.mode.rail_awx==='on'&&typeof j.sandbox_calls==='number')proof.append(el('p','proof',fill(Y.sandbox,{n:j.sandbox_calls})));
    const raw=el('pre','raw mono');raw.textContent=r.text;
    proof.append(el('details','',[el('summary','',Y.raw),raw]));
    card.append(proof);
    ${/* 16 Nov (Max): the refusal's proof is kept, so the end screen offers it again beside "Verify this payment yourself". */""}
    if(j.proof&&typeof j.proof==='object'){S.refusedProof=j.proof;save()}
    const pdl=proofDl(j.proof);if(pdl)card.append(el('p','',pdl));
    card.append(endActs());
    return card;
  }
}});

${/* Files fetched with the session are opened from blob URLs; each is revoked when the screen changes or the page goes. */""}
const BLOBS=[];
function revokeAll(){for(const u of BLOBS.splice(0))URL.revokeObjectURL(u)}
window.addEventListener('pagehide',revokeAll);
${/* A file with the session: a 401 renews once. {status, blob, name} (name from the answer's content-disposition). */""}
async function fetchFile(path){
  const once=async()=>{try{const r=await fetch(path,{headers:S.session?{authorization:'Bearer '+S.session}:{}});return r}catch(e){return null}};
  let r=await once();
  if(r&&r.status===401&&S.session&&(await renew()))r=await once();
  if(!r)return {status:0,blob:null,json:{}};
  if(r.status!==200){let json={};try{json=await r.json()}catch(e){}return {status:r.status,blob:null,json:json&&typeof json==='object'?json:{}}}
  const m=/filename="([^"]+)"/.exec(r.headers.get('content-disposition')||'');
  return {status:200,blob:await r.blob(),name:m?m[1].replace(/[^\w. -]+/g,'_'):null,json:{}};
}
const blobUrl=(blob)=>{const u=URL.createObjectURL(blob);BLOBS.push(u);return u};
${/* "Verify it yourself" (15 Nov): the pay route's proof file, as a download made here (no server call); none without one. */""}
const proofDl=(bundle)=>{if(!bundle||typeof bundle!=='object')return null;const V=C.verifyYourself;const b=btn(V.download);b.classList.add('quiet','proofdl');
  b.addEventListener('click',()=>{const a=el('a');a.href=blobUrl(new Blob([JSON.stringify(bundle,null,2)+'\n'],{type:'application/json'}));a.download=V.file;a.hidden=true;document.body.append(a);a.click();a.remove()});return b};
${/* Every page of a list route of the read model (limit 200, its cursor): {status, items}. */""}
async function everyPage(path){let items=[],cursor=null;
  for(let n=0;n<50;n++){const r=await api('GET',path+(path.indexOf('?')>=0?'&':'?')+'limit=200'+(cursor?'&cursor='+encodeURIComponent(cursor):''));
    if(r.status!==200||!Array.isArray(r.json.items))return {status:r.status||0,items:null,json:r.json};
    items=items.concat(r.json.items);cursor=typeof r.json.next_cursor==='string'&&r.json.next_cursor?r.json.next_cursor:null;if(!cursor)break}
  return {status:200,items};
}

${/* 5 Paid, booked, filed: from the pay route's settled answer, then each block from its own reads, drawn when they return. */""}
const {paymentOf,isPaid,txOf,feeOf,entriesOf,balance,headOf,filesOf,money,fromCents,fileName}=booksKit;
${/* Drawn for an invoice the engine has as paid and no other (cloud/src/try/oneSlip.ts, its show()): an error in the answer
   says that a step after the payment failed, so the heading says paid and no more, and nothing here pays or tries again.
   arg.only: the books and their files, with no way on from them; and no word of a signature where the agent paid alone. */""}
screen('books',{heading:(arg)=>arg&&arg.settled&&arg.settled.error?C.books.headingPaid:C.books.heading,draw(box,arg){
  const B=C.books;const s=arg&&arg.settled&&typeof arg.settled==='object'?arg.settled:{};
  const pid=S.proposal&&S.proposal.id,invId=S.proposal&&S.proposal.invoice;
  FIN.p=api('GET','/v1/engine/invoices');
  ${/* The main step on: another invoice in this same test company. Beside it this visit's own record (screen 5b); then
     Purser Cloud's guest dashboard, which is a sample company and not this one, said so under the link (try-fixes,
     13 Nov: it read as if it opened the visitor's own company).
     14 Nov (owner's judges): the one-cent test is the main step on, a primary button; another invoice beside it. */""}
  const above=!!(pid&&S.proposal.alone);const another=btn(above?B.anotherAbove:B.another,!pid||above);another.addEventListener('click',()=>show('invoice',above?{above:true}:undefined));
  const cloud=el('a','btn go-cloud',[el('span','',B.next),icon('external-link',16)]);cloud.href=DIDURL.cloud;cloud.target='_blank';cloud.rel='noopener';
  const what=btn(B.what);what.addEventListener('click',()=>show('did'));
  ${/* Each block shows its skeleton at once and is replaced by what its reads return (never an empty space). */""}
  const skel=(name)=>{const k=el('section','card blk sk-blk '+name,[el('span','sk w1'),el('span','sk w2'),el('span','sk w3')]);k.setAttribute('aria-busy','true');k.setAttribute('aria-label',B.loading);return k};
  const slot=(name)=>el('div','slot',skel(name));
  const paid=slot('paid'),booked=slot('booked'),filed=slot('filed');
  ${/* A calm stamp, and the hash of the terms that were signed and paid (the proposal's own, kept from screen 3). */""}
  const sha=S.proposal&&typeof S.proposal.terms_sha256==='string'?S.proposal.terms_sha256:'';
  ${/* The try-to-cheat story, after paid: a quiet link to screen 4's fields, prefilled with the signed terms. */""}
  const cheat=pid&&!S.proposal.alone?btn(B.cheat,true):null;if(cheat){cheat.classList.add('cheat');cheat.addEventListener('click',()=>{
    ${/* At once, the ring and its words while the signed terms load (live QA: about 3 s with nothing to show). */""}
    cheat.disabled=true;cheat.classList.add('asking');cheat.textContent=C.pay.loading;show('pay')})}
  ${/* The way on comes once the three blocks are drawn (final-polish, 13 Nov: at 390 px "File another invoice" showed
     under three grey skeletons): until then the blocks hold the screen alone.
     14 Nov (receipt): the records as a PDF, the same export as screen 6, here beside the receipt. */""}
  const pdf=btn(C.receipt.download);pdf.classList.add('quiet');const pdfSaid=el('p','hint');pdfSaid.hidden=true;
  pdf.addEventListener('click',async()=>{if(pdf.disabled)return;pdf.disabled=true;pdf.textContent=C.receipt.downloading;
    const g=await fetchFile('/v1/engine/export.pdf');if(S.screen!=='books')return;pdf.disabled=false;pdf.textContent=C.receipt.download;
    if(g.status!==200||!g.blob){pdfSaid.hidden=false;pdfSaid.textContent=words(g.json||{},C.receipt.failed);return}pdfSaid.hidden=true;
    const a=el('a');a.href=blobUrl(g.blob);a.download=g.name||'purser-test-company-records.pdf';a.hidden=true;box.append(a);a.click();a.remove()});
  const only=!!(arg&&arg.only),unsigned=only&&!!(S.proposal&&S.proposal.alone);if(unsigned)box.dataset.flow='off';
  const tail=el('div','tail',[...(only?[]:[el('div','acts',[...(cheat?[cheat]:[]),another,what])]),el('div','acts pdfl',[pdf]),pdfSaid,...(only?[]:[el('div','cloudl',[cloud,el('p','hint',B.cloudNote)])])]);tail.hidden=true;
  {const pdl=proofDl(S.proof);if(pdl)tail.querySelector('.pdfl').append(pdl)}
  ${/* 14 Nov (round 3): the Airwallex line sits under the amount it paid, not above it. */""}
  const awxPaid=payoutCard(S.awx,sha);
  const locks2=unsigned?null:twoLocks(true);
  box.append(el('div',s.error||s.fed===false?'paidstamp partly':'paidstamp',[el('span','ring',icon('circle-check',30)),sha?el('span','hashpill mono',[icon('key-round',13),' '+sha.slice(0,12)+'…']):null]),...(locks2?[locks2]:[]),paid,el('div','slot payout',awxPaid?[awxPaid]:[]),booked,filed,tail);
  const drawn=[];
  ${/* A block whose reads ended without drawing it (a draw threw) says so; none stays a skeleton. Then the way on. Every
     read ends: call() answers status 0 when the network fails, it never throws.
     Jury, 17 Nov: after the agent's own payment the way on (an invoice above the limit, signed with a passkey) is the
     main button, and it takes the focus once shown. */""}
  const reveal=()=>{if(S.screen!=='books'||!tail.hidden)return;for(const k of [paid,booked,filed])if(k.querySelector('.sk-blk'))k.replaceChildren(note(B.failed));tail.hidden=false;if(above&&!only)try{another.focus({preventScroll:true})}catch(e){}};
  ${/* A block: its icon and heading, then what its read returned. */""}
  const block=(name,head,kids,tone)=>el('section','card blk '+name,[el('p','bh'+(tone?' '+tone:''),[icon(name==='paid'?'landmark':name==='booked'?'database':'file-lock-2',20),el('span','',head)]),...kids.filter(Boolean)]);
  const wait=(words)=>el('p','wait',[icon('clock',18),el('span','',words)]);
  const failedOf=(r)=>note(words(r.json||{},B.failed));
  const inv=api('GET','/v1/engine/invoices').then((r)=>{const items=r.status===200&&Array.isArray(r.json.items)?r.json.items:[];return {r,items,i:items.find((x)=>x&&x.id===invId)||null}});
  ${/* A read that failed outright says so; one that came back without this invoice's part is read again a few times
     at once (the read model may be a moment behind the engine; no timer of its own) before the block says it is not there yet. */""}
  const settledReads=(p)=>p.catch(()=>({status:0,items:null,json:{}}));
  if(s.fed===false){
    ${/* The read model is fed by the engine during pay: not fed, nothing of the books is shown. */""}
    paid.replaceChildren(wait(B.notIn));booked.replaceChildren();
  }else{
    const readAll=async()=>{let out=null;
      for(let k=0;k<3;k++){if(S.screen!=='books')break;
        out=await Promise.all([inv,settledReads(everyPage('/v1/payments')),settledReads(everyPage('/v1/transactions')),settledReads(everyPage('/v1/ledger/entries'))]);
        const [v,ps,txs,es]=out;if(ps.status!==200||es.status!==200)break;
        const p=v.i?paymentOf(v.i,ps.items,txs.items||[]):null;if(p&&v.i&&entriesOf(v.i,p,txs.items||[],es.items).length)break}
      return out||[{i:null,items:[]},{status:0,items:null,json:{}},{status:0,items:null,json:{}},{status:0,items:null,json:{}}]};
    const all=readAll();
    const reads=all.then((o)=>o.slice(0,3));
    drawn.push(reads.then(([v,ps,txs])=>{
      if(S.screen!=='books')return;
      if(ps.status!==200){paid.replaceChildren(failedOf(ps));return}
      const p=v.i?paymentOf(v.i,ps.items,txs.items||[]):null;
      if(!p){paid.replaceChildren(wait(B.noPayment));return}
      const tx=txOf(p,txs.items||[]);const fee=feeOf(p,tx);const ok=isPaid(p);
      const d=el('dl','read');d.append(el('dt','',B.fee),el('dd','',fee?[money(fee.currency,fee.amount),' ',el('small','muted',B.feeWhy)]:'—'));
      if(p.id)d.append(el('dt','xfer',C.receipt.transfer),el('dd','mono xfer',String(p.id)));
      paid.replaceChildren(block('paid',ok?B.paid:B.payment,[el('p','amount',money(p.currency,p.amount)),el('p','',el('span','pill'+(ok?' ok':' bad'),String(p.status||''))),d],ok?'ok':'bad'));
    }));
    drawn.push(all.then(([v,ps,txs,es])=>{
      if(S.screen!=='books')return;
      if(es.status!==200){booked.replaceChildren(failedOf(es));return}
      const p=v.i&&ps.items?paymentOf(v.i,ps.items,txs.items||[]):null;
      const mine=v.i?entriesOf(v.i,p,txs.items||[],es.items):[];
      if(!mine.length){booked.replaceChildren(wait(B.noLines));return}
      const bal=balance(mine);const head=headOf(es.items);
      const tb=el('tbody');
      for(const e of mine){const h=el('td','en',String(e.description||''));h.colSpan=3;tb.append(el('tr','',[h]));
        ${/* Each account with its role (expense, VAT, creditors, bank: the chart's, cloud/src/try/books.ts), so the VAT line reads as the invoice's VAT line. */""}
        for(const l of e.lines||[]){const ac=DIDACC[String(l.account||'')]||{};const role=ac.role?DIDC.roles[ac.role]:(ac.name||'');
          ${/* Each amount right-aligned in tabular figures; on a phone each line stacks, its side named (Dr or Cr). */""}
          const amt=(cents,side)=>{const d=el('td','r');if(cents){d.append(el('span','side',side+' '),money(l.currency,fromCents(cents)))}else d.className='r none';return d};
          tb.append(el('tr',ac.role==='vat'?'vatl':'',[el('td','acct',[el('span','mono',String(l.account||'')),role?el('span','role',' · '+role):null]),amt(l.debit_cents,B.dr),amt(l.credit_cents,B.cr)]))}}
      ${/* A conversion through money in transit (src/ap/books.ts paymentEntries): the currency sold in on the debit side, the
         currency bought out on the credit side, one line each; the row under the table says they are one conversion. */""}
      const tr=mine.flatMap((e)=>(e.lines||[]).filter((l)=>String(l.account)==='1590')),sold=tr.find((l)=>l.debit_cents),bought=tr.find((l)=>l.credit_cents);
      if(sold&&bought&&sold.currency!==bought.currency){const c=el('td','en conv',fill(B.conv,{out:sold.currency+' '+fromCents(sold.debit_cents),in:bought.currency+' '+fromCents(bought.credit_cents)}));c.colSpan=3;tb.append(el('tr','',[c]))}
      const table=el('table','lines',[el('thead','',[el('tr','',[el('th','',B.account),el('th','r',B.debit),el('th','r',B.credit)])]),tb]);
      ${/* In posting order (jury run, 15 Nov: "#10, #3, #4"). */""}
      const ids=mine.map((e)=>e&&e.entry_id!==undefined&&e.entry_id!==null?Number(e.entry_id):NaN).filter((n)=>isFinite(n)).sort((a,b)=>a-b).filter((n,i,a)=>a.indexOf(n)===i).map((n)=>'#'+n);
      booked.replaceChildren(block('booked',B.booked,[el('div','scroll',table),ids.length?el('p','ids',[el('span','muted',C.receipt.entries+' '),el('span','mono',ids.join(', '))]):null,el('p','bal '+(bal.even?'ok':'bad'),[icon(bal.even?'check':'triangle-alert',16),el('span','',bal.even?B.even:B.uneven)]),
        head?el('details','',[el('summary','',B.head),el('p','hash mono',[el('span','hl','#'+head.entry_id),' ',String(head.entry_hash||'')])]):null],bal.even?'ok':'bad'));
    }));
  }
  ${/* The archive is the engine's own (not the read model): read whether or not the books are in. */""}
  drawn.push(Promise.all([inv,api('GET','/v1/engine/vault')]).catch(()=>[{i:null,items:[]},{status:0,json:{}}]).then(async ([v,r])=>{
    if(S.screen!=='books')return;
    if(r.status!==200||!Array.isArray(r.json.files)){filed.replaceChildren(failedOf(r));return}
    const fs=v.i?filesOf(v.i,r.json.files,v.items):{original:null,receipts:[]};
    const want=[...(fs.original?[[B.original,fs.original]]:[]),...fs.receipts.map((f)=>[B.receipt,f])];
    if(!want.length){filed.replaceChildren(wait(B.noFiles));return}
    ${/* Each file fetched with the session, then a link to its blob URL that opens it in a new tab. */""}
    const got=await Promise.all(want.map(([,f])=>fetchFile('/v1/engine/vault/file?path='+encodeURIComponent(f.path))));
    if(S.screen!=='books')return;
    const list=el('ul','files');
    want.forEach(([label,f],k)=>{const g=got[k];
      if(g.status!==200||!g.blob){list.append(el('li','',[el('span','fl',label),note(words(g.json||{},B.failed))]));return}
      const a=el('a','file',[icon('file-text',20),el('span','fl',label),el('span','fn',fileName(f.path))]);a.href=blobUrl(g.blob);a.target='_blank';
      list.append(el('li','',a))});
    filed.replaceChildren(block('filed',B.filed,[list],'ok'));
  }));
  Promise.allSettled(drawn).then(reveal);
}});

${/* The invoices as read with the paid screen, for the finish's figures (its paid time and amount), so they never arrive late. */""}
const FIN={p:null};
${/* 6 Your company: the export as a file, start again, and the recorded real runs (links to the site's /runs, dated). */""}
screen('company',{heading:C.company.heading,draw(box){
  const Y=C.company;
  ${/* 14 Nov (owner: "add a CTA, now it just ends"): a real finish. What the run did, from its own record; the three
     steps; one primary way on (the real runs) and three quiet links; then the records; then Start again. No form.
     The line once its figures are in (live QA, 14 Nov): a shimmering placeholder until then; the plain line only when
     the figures cannot be read. The invoices were read when the paid screen was drawn (FIN), so it is usually at once. */""}
  const done=el('p','done',el('span','sk-line'));done.setAttribute('aria-busy','true');
  const plain=()=>{if(done.getAttribute('aria-busy')){done.removeAttribute('aria-busy');done.textContent=Y.donePlain}};
  const fin=FIN.p||api('GET','/v1/engine/invoices');FIN.p=null;
  fin.then((r)=>{
    if(S.screen!=='company')return;
    if(r.status!==200||!Array.isArray(r.json.items)){plain();return}
    const paid=r.json.items.filter((i)=>i&&i.status==='paid'&&i.proposal);
    const want=S.proposal&&S.proposal.invoice;
    const inv=paid.find((i)=>i.id===want)||paid[paid.length-1];
    const ms=inv?Date.parse(inv.paid_at)-Date.parse(inv.received_at):NaN;
    if(inv&&isFinite(ms)&&ms>=0){done.removeAttribute('aria-busy');done.textContent=fill(Y.done,{money:cash(inv.currency,inv.total),time:took(ms)})}else plain();
  });
  ${/* What Claude cost for this invoice, measured from this visit's own events; nothing when none was recorded. */""}
  const want0=S.proposal&&S.proposal.invoice;const cm=S.cost&&S.cost.invoice&&S.cost.invoice===want0?Number(S.cost.micros):0;
  const costLine=cm>0?el('p','muted cost',fill(Y.cost,{usd:(cm/1e6).toFixed(4),models:(S.cost.models||[]).join(', ')||'Claude'})):null;
  const did=el('ul','did',[['file-check',Y.didFiled],['scan-face',Y.didSigned],['circle-check',Y.didPaid]].map(([n,w])=>el('li','',[el('span','dic',icon(n,22)),el('span','',w)])));did.setAttribute('aria-label',Y.did);
  const out=(cls,label,href)=>{const a=el('a',cls,label);a.href=href;a.rel='noopener';a.target='_blank';return a};
  ${/* 15 Nov (owner: "I'm stuck at the end"): one primary way on, the live sandbox runs on /proof; three secondary ones.
     11 Dec (Max): the journey's pilot is the one main way on now; the live sandbox runs stay one tap away, quiet. */""}
  const rails=out(C.journey?'btn quiet proofl':'btn primary big proofl',[el('span','',Y.rails),icon('arrow-right',18)],PROOF);
  const more=el('div','acts more',[out('btn quiet verifyl',[el('span','',C.verifyYourself.verify),icon('external-link',14)],C.verifyYourself.url),out('btn quiet',[icon('play',14),el('span','',Y.film)],C.film),out('btn quiet',[el('span','',Y.cloud),icon('external-link',14)],C.finish.cloud),out('btn quiet',[el('span','',Y.star),icon('external-link',14)],C.finish.repo)]);
  {const n=C.finish.negotiate;if(n){const a=el('a','btn quiet negl',[el('span','',n.label),icon('arrow-right',14)]);a.href=n.href;more.append(a)}}
  ${/* 16 Nov (Max: "after the run we receive an option to download the json and put it in the terminal"): this run's proof
     (the refusal's when the one cent was tried, else the payment's), first among the ways on, with the command beside it. */""}
  {const dl=proofDl(S.refusedProof||S.proof);if(dl){dl.classList.add('finishdl');more.prepend(dl);more.append(el('p','hint mono cmdl',C.verifyYourself.cmd))}}
  ${/* The records: the PDF a person reads, the JSON for developers. */""}
  const dl=btn(Y.download);const line=el('p','muted');line.hidden=true;
  const json=el('button','link json',Y.json);json.type='button';json.addEventListener('click',()=>download(true));
  dl.addEventListener('click',()=>download(false));
  ${/* A new company: this one is forgotten in this tab (the server deletes it after 24 hours), and the start shown.
     Start again asks first (try-fixes, 13 Nov): one tap must not lose the company in this tab. */""}
  const again=el('button','link again',Y.again);again.type='button';
  const ask=el('div','confirm',[el('p','',Y.againAsk)]);ask.hidden=true;ask.setAttribute('role','alertdialog');
  const yes=btn(Y.againYes),no=btn(Y.againNo);ask.append(el('div','acts',[yes,no]));
  again.addEventListener('click',()=>{ask.hidden=false;again.hidden=true;no.focus()});
  no.addEventListener('click',()=>{ask.hidden=true;again.hidden=false;again.focus()});
  yes.addEventListener('click',()=>{clearTimeout(renewTimer);renewTimer=null;forget();show('start')});
  const runs=el('ul','runs');
  for(const r of C.recorded){const a=el('a','',[el('span','rt',r.title),el('span','rd',fill(Y.recorded,{date:r.date}))]);a.href=RUNS+'#'+r.key;a.rel='noopener';a.target='_blank';runs.append(el('li','',a))}
  ${/* 21 Nov (owner, judges on Monday): the product frame's finish (V2_COPY's company.fin): what this run paid and refused,
     each row from the engine's own records with its proof file, then the way into Purser Cloud; the rest folded. */""}
  if(Y.fin){finishV2(box,{fin,rails,more,records:el('div','records',[line,el('div','acts',[dl,json])]),again,ask,runs});return}
  box.append(done,agentsNext(),...(costLine?[costLine]:[]),did,runScore(),journey(C.journey),el('div','acts next',[rails]),more,proofBand(),el('div','records',[line,el('div','acts',[dl,json])]),el('p','againl',again),ask,el('details','',[el('summary','',Y.runs),runs]));
  ${/* Early access (hook, 14 Nov): no such link until the owner names the contact channel; then one more quiet link in
     "more", never a form, and nothing collected on this page. */""}
  async function download(asJson){
    if(dl.disabled||json.disabled)return;
    dl.disabled=true;json.disabled=true;if(!asJson)dl.textContent=Y.downloading;
    const g=await fetchFile(asJson?'/v1/engine/export':'/v1/engine/export.pdf');
    if(S.screen!=='company')return;
    dl.disabled=false;json.disabled=false;dl.textContent=Y.download;
    if(g.status!==200||!g.blob){line.hidden=false;line.replaceChildren(el('span','note',words(g.json||{},Y.failed)));return}
    line.hidden=true;
    const a=el('a');a.href=blobUrl(g.blob);a.download=g.name||(asJson?'purser-test-company.json':'purser-test-company-records.pdf');a.hidden=true;box.append(a);a.click();a.remove();
  }
}});
${/* The product frame's finish (21 Nov): one summary of the run, row by row from the engine's own records (this company's
   invoices, and which payments Purser's code approved within the limit: the engine's proposal.within_limit events), the
   signed payment and the refusal each with its proof file; then Purser Cloud (its demo company, read only); then the
   details, folded. Nothing is assumed: a payment above the limit was signed (the engine pays nothing above it without the
   passkey); one within it is called the agent's only when the engine's own event says so.
   11 Dec (Max): the way on after the run, as a short animation: three stops (this demo, a pilot, Purser Cloud) with the
   path lit stop by stop, then the two ways on, then what is new. Built from elements, no markup strings; the motion is
   CSS only and stops under prefers-reduced-motion. It starts when the section comes into view. */""}
function journey(J,quiet){
  if(!J)return el('div','');
  const stops=el('ol','jn-stops',J.stops.map((x,i)=>{const li=el('li','jn-stop',[el('span','jn-dot',icon(x.icon,20)),el('b','',x.h),el('span','jn-p',x.p)]);li.style.setProperty('--i',String(i));return li}));
  const card=(cls,ic,h,p,label,href)=>{const a=el('a','btn '+(cls==='pilot'&&!quiet?'primary':'quiet')+' jn-go',[el('span','',label),icon('arrow-up-right',16)]);a.href=href;a.target='_blank';a.rel='noopener';
    return el('div','jn-card jn-'+cls,[el('span','jn-cic',icon(ic,22)),el('h3','',h),el('p','',p),a])};
  ${/* On the finish (quiet), the big blue Purser Cloud section follows, so only the pilot's card is here (14 Dec 2026). */""}
  const cards=el('div','jn-cards'+(quiet?' one':''),[card('pilot','users',J.pilotH,J.pilotP,J.pilotGo,C.finish.pilot),...(quiet?[]:[card('cloud','shield-check',J.cloudH,J.cloudP,J.cloudGo,C.finish.cloud)])]);
  const news=el('ul','jn-news',J.news.map((x,i)=>{const li=el('li','',[el('span','jn-nic',icon(x.icon,18)),el('span','',[el('b','',x.h),el('span','',x.p)])]);li.style.setProperty('--i',String(i));return li}));
  const sec=el('section','jn',[el('p','jn-eb',[icon('sparkles',14),el('span','',J.eyebrow)]),el('h2','',J.heading),stops,cards,el('h3','jn-newh',J.newH),news]);
  sec.setAttribute('aria-label',J.heading);
  const play=()=>sec.classList.add('play');
  if('IntersectionObserver' in window){const io=new IntersectionObserver((es)=>{if(es.some((e)=>e.isIntersecting)){play();io.disconnect()}},{threshold:0.25});io.observe(sec)}else play();
  return sec;
}
${/* 13 Dec 2026 (the owner: one demo; "add that it is also possible agent to agent"): the CFO demo's last step, the way
   into agent to agent in this same test company (no new company is made). */""}
function agentsNext(){
  const N=C.choose.agents.next;if(!N)return el('div','');
  const go=el('button','btn big an-go',[el('span','',N.go),icon('arrow-right',18)]);go.type='button';go.addEventListener('click',()=>show('agents'));
  const sec=el('section','an-next',[el('span','an-mk',icon('agent',26)),el('div','an-w',[el('p','an-eb',N.eb),el('h2','',N.h),el('p','an-p',N.p)]),go]);
  sec.setAttribute('aria-label',N.h);return sec;
}
function finishV2(box,P){
  const F=C.company.fin;const B=booksKit;
  const total=el('p','fin-total',el('span','sk-line'));total.setAttribute('aria-busy','true');
  const rows=el('ol','fin-rows');
  const verify=el('a','btn quiet verifyl',[el('span','',C.verifyYourself.verify),icon('external-link',14)]);verify.href=C.verifyYourself.url;verify.target='_blank';verify.rel='noopener';
  const sum=el('section','fin-sum',[el('p','fin-eb',F.eyebrow),total,el('p','fin-sub',F.sub),rows,el('div','fin-acts',[verify])]);
  ${/* 14 Dec 2026 (the owner: "a double Purser Cloud", then "bring you to this big blue screen"): the big blue section is
     the one Purser Cloud on the finish, with the one main button; the journey shows only the pilot's card (journey(..,true)). */""}
  const go=el('a','btn primary big fin-go',[el('span','',F.cloudGo),icon('arrow-up-right',18)]);go.href=C.finish.cloud;go.target='_blank';go.rel='noopener';
  const own=el('a','fin-own',[el('span','',F.cloudOwn),icon('arrow-right',14)]);own.href=C.finish.start;own.target='_blank';own.rel='noopener';
  const cloud=el('section','fin-cloud',[el('p','fc-eb',[icon('sparkles',14),el('span','',F.cloudEb)]),el('h2','',F.cloudH),el('p','fc-p',F.cloudP),
    el('ul','fc-list',F.cloudItems.map((x)=>el('li','',[el('span','fc-ic',icon(x.icon,18)),el('span','fc-t',[el('b','',x.h),el('span','',x.p)])]))),
    el('div','fc-acts',[go,own]),el('p','fc-note',F.cloudNote)]);
  cloud.id='fin-cloud';cloud.tabIndex=-1;
  const hood=el('details','fin-hood',[el('summary','',F.hood),el('div','fin-hood-b',[el('div','acts next',[P.rails]),P.more,proofBand(),P.records,el('details','',[el('summary','',C.company.runs),P.runs])])]);
  const sc=runScore();
  ${/* 14 Dec 2026 (the owner): the ways on first, at the top: Purser Cloud's demo company (the one main button), a pilot, and
     this run's books, which the agents made on their own (shown only when this run has a settled payment to show). */""}
  const tl=(cls,label,ic,href)=>{const a=el('a','btn '+cls+' fin-top-go',[el('span','',label),icon(ic,16)]);a.href=href;a.target='_blank';a.rel='noopener';return a};
  ${/* Purser Cloud: down to the big blue section on this page (its own button opens the demo company). */""}
  const toCloud=el('button','btn quiet fin-top-cloud',[icon('sparkles',16),el('span','',F.top.cloud)]);toCloud.type='button';
  toCloud.addEventListener('click',()=>{const still=matchMedia('(prefers-reduced-motion: reduce)').matches;cloud.scrollIntoView({behavior:still?'auto':'smooth',block:'start'});cloud.focus({preventScroll:true})});
  const toBooks=S.settled?el('button','btn quiet fin-top-books',[icon('book-open',16),el('span','',F.top.books)]):null;
  if(toBooks){toBooks.type='button';toBooks.addEventListener('click',()=>show('books',{settled:S.settled}))}
  const top=el('div','fin-top',[toCloud,tl('quiet',F.top.pilot,'arrow-up-right',C.finish.pilot),...(toBooks?[toBooks]:[])]);
  box.append(top,sum,agentsNext(),...(sc?[sc]:[]),journey(C.journey,true),cloud,hood,el('p','againl',P.again),P.ask);
  const small=(bundle,cls)=>{const b=proofDl(bundle);if(!b)return null;b.replaceChildren(icon('download',14),el('span','',F.proof));b.classList.add('fin-proof');if(cls)b.classList.add(cls);return b};
  const row=(kind,ic,title,who,amount,note,proof)=>{const li=el('li','fin-row '+kind,[el('span','fin-ic',icon(ic,18)),el('div','fin-what',[el('b','',title),el('span','fin-who',who),note?el('span','fin-note',note):null]),el('div','fin-amt',[el('span','fin-money',amount),proof])]);li.style.setProperty('--i',String(rows.childElementCount));return li};
  ${/* Every proposal.within_limit event of this company (a few pages at most); null when the events cannot be read. */""}
  const policy=(async()=>{const ids=new Set();let after=0;for(let n=0;n<10;n++){const r=await api('GET','/v1/engine/events?after='+after+'&limit=200');if(r.status!==200||!Array.isArray(r.json.items))return null;
    for(const e of r.json.items)if(e&&e.event==='proposal.within_limit'&&typeof e.subject==='string')ids.add(e.subject);
    if(r.json.items.length<200||typeof r.json.next!=='number'||r.json.next<=after)return ids;after=r.json.next}return ids})();
  Promise.all([P.fin,policy]).then(([r,pol])=>{
    if(S.screen!=='company')return;
    total.removeAttribute('aria-busy');
    if(r.status!==200||!Array.isArray(r.json.items)){total.textContent=C.company.donePlain;return}
    const items=r.json.items.filter((i)=>i&&typeof i==='object').slice().sort((a,b)=>String(a.received_at||'').localeCompare(String(b.received_at||'')));
    const signedProof=S.proof&&typeof S.proof==='object'?S.proof:null;const ref=S.refusedProof&&typeof S.refusedProof==='object'?S.refusedProof:null;
    const paid={};const add=(o,cur,amt)=>{const c=B.toCents(amt);if(c!==null&&/^[A-Z]{3}$/.test(String(cur)))o[cur]=(o[cur]||0)+c};
    let refShown=false,refusedN=0;
    const refRow=()=>{refShown=true;const t=ref.asked&&typeof ref.asked==='object'&&ref.asked.terms&&typeof ref.asked.terms==='object'?ref.asked.terms:{};const d=ref.decision&&typeof ref.decision==='object'?ref.decision:{};
      refusedN++;const made=Number(d.transfers_after)-Number(d.transfers_before);
      const keys=Array.isArray(d.changed)?d.changed.filter((k)=>/^[a-z_0-9]{1,32}$/.test(k)):[];const ch=keys.map((k)=>k.replace(/_/g,' '));
      const what=ch.join(', ')||F.terms;
      const r=row('bad','ban',fill(F.refused,{what}),fill(F.refusedWho,{what}),t.amount!==undefined?cash(String(t.currency||''),String(t.amount)):'',made===0?F.refusedNote:'',small(ref,'finishdl'));
      if(keys.includes('amount')||!keys.length)r.classList.add('amt-changed');rows.append(r)};
    for(const inv of items){
      const p=inv.proposal&&typeof inv.proposal==='object'?inv.proposal:null;
      ${/* A paid invoice with no payment proposal was not paid in this run: the test company's seeded original, paid before it started. */""}
      if(inv.status==='paid'&&!p)continue;
      const who=[inv.vendor,inv.invoice_no].filter(Boolean).join(' · ');const amt=cash(inv.currency,inv.total);
      if(inv.status==='paid'){add(paid,inv.currency,inv.total);
        const lim=inv.alone_limit&&typeof inv.alone_limit==='object'?inv.alone_limit:null;const mine=!!(signedProof&&p&&signedProof.proposal_id===p.id);
        const signed=mine||!!(p&&lim&&lim.within===false);
        const alone=!signed&&!!(p&&pol&&pol.has(p.id));
        rows.append(signed?row('ok','scan-face',F.signed,who,amt,lim?fill(F.signedNote,{limit:cash(lim.currency,lim.amount)}):'',mine?small(signedProof):null)
          :alone?row('ok','circle-check',F.alone,who,amt,lim?fill(F.aloneNote,{limit:cash(lim.currency,lim.amount)}):'',null)
          :row('ok','circle-check',F.paid,who,amt,'',null));
        if(ref&&p&&ref.proposal_id===p.id)refRow();
      }else rows.append(row('wait','clock',F.notPaid,who,amt,String(inv.status_words||''),null));
    }
    if(ref&&!refShown)refRow();
    const sums=(o)=>Object.keys(o).sort().map((c)=>cash(c,B.fromCents(o[c]))).join(' + ');
    const pt=sums(paid);
    total.replaceChildren(pt?el('span','ok',fill(F.totalPaid,{money:pt})):el('span','',F.nonePaid),...(refusedN?[el('span','sep','·'),el('span','bad',fill(refusedN===1?F.totalRefused:F.totalRefusedMany,{n:String(refusedN)}))]:[]));
  });
}
${/* The time from upload to paid, as people say it: 42 s, 1 min 42 s. */""}
const took=(ms)=>{const s=Math.max(1,Math.round(ms/1000));return s<60?s+' s':Math.floor(s/60)+' min'+(s%60?' '+(s%60)+' s':'')};

${/* 5b What Purser did with it (cloud/src/try/books.ts): filed, booked, matched, then what next. */""}
__DID__

${/* The visit is over: the company is gone, or the session could not be renewed. */""}
for(const [name,words] of [['gone',C.gone],['ended',C.ended]])screen(name,{heading:words.heading,band:false,draw(box){
  const b=btn(words.button,true);b.addEventListener('click',()=>{forget();show('start')});box.append(b);
}});

${/* A reload returns to the screen the server's state calls for. */""}
async function boot(){
  ${/* Judges, 14 Nov: a skip link first in the tab order, to the screen's heading. */""}
  const skip=el('a','skip',C.invoice.skip);skip.href='#main';skip.addEventListener('click',(e)=>{e.preventDefault();const h=$('#main h1');if(h)h.focus()});document.body.prepend(skip);
  ${/* Another device opened the second approver's link: its own screen, with no session of this tab's. */""}
  if(SECOND_LINK){showSecond();return}
  restore();
  if(!S.session){show('start');return}
  if(due()&&!(await renew()))return;
  armRenewal();
  const r=await api('GET','/v1/engine/invoices');
  if(!S.session)return;
  const items=r.status===200&&Array.isArray(r.json.items)?r.json.items:[];
  const last=items[items.length-1];
  ${/* Signing and paying return where they were: the proposal and the kept signature are in this tab's state.
     The button on /for-agents opens agent to agent, also where a demo already runs in this tab. */""}
  if(S.screen==='agents'||AGENTS_FIRST){show('agents');return}
  if(S.screen==='company'){show('company');return}
  if(S.screen==='did'){show('did');return}
  if(S.screen==='books'&&S.settled){show('books',{settled:S.settled});return}
  if(S.screen==='pay'&&S.proposal){show('pay');return}
  if(S.screen==='approve'&&last){show('approve',{invoice:last});return}
  if(S.screen==='invoice'||S.screen==='start'){show('invoice');return}
  ${/* 16 Nov (review): the visitor's own invoice, paid since (the agent pays in the background): its paid screen. */""}
  if(last&&S.cost&&S.cost.invoice===last.id&&paidGo(last))return;
  if(last)show('work',{kind:'reload',invoice:last});else show('invoice');
}
__TOUR__
__SLIP__boot();
`;

const nonce = () => {
  const b = crypto.getRandomValues(new Uint8Array(18));
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};

const escAttr = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** /try's search title (src/lib/seo.ts, 21 Dec 2026: the category first, the brand last). */
export const TRY_TITLE = "The full demo: a test company's payables, with AI agents · Purser";
/** What /try is, for a search engine or a link preview (final jury, 13 Nov: the page had no meta description). */
export const TRY_DESCRIPTION = "Run a test company's payables: AI agents read and check each invoice, and you approve what is above their limit with your passkey. Test money: paid through the Airwallex sandbox when this deployment allows it, else on a simulated bank; deleted after 24 hours.";

/** The suite's count from its last full run (docs/assets/test-summary.json, written by npm run test-count), as words. */
export const testsPassing = (): string => (SUITE as { passed: number }).passed.toLocaleString("en-US");
/**
 * One more line across the proof band, from a record and linked to it: the worst-case AI test (#368), its headline and
 * the line its own record wrote (src/evals/worstCase.ts, docs/worst-case-ai.md). No words of the page's own.
 */
const BAND_LINE: { head: string; line: string; href: string } | null = { head: WORST_CASE_HEADLINE, line: WORST_CASE_LINE, href: `https://github.com/agamemnon-coder/x402-business-agents/blob/main/${WORST_CASE_DOC}` };
/** The suite's record, which the band's test figure links to. */
const TESTS_HREF = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/assets/test-summary.json";

/** The page: one document, its config in a meta tag (the origin and the passkey RP id, for the screens that sign). */
/** slip: the full demo's own path (cloud/src/try/oneSlip.ts, plain /try/full since 24 Dec 2026), in English or Dutch; never with extra. The one older screen it opens (the books) keeps V2_COPY's words. */
/** extra: the app shell and "How Purser works" (cloud/src/try/presentMode.ts); recording mode's too with /try?present=1. */
/** over: the v2 preview's words (cloud/src/try/presentMode.ts V2_COPY), merged over the copy key by key; none on plain /try. */
/** The start's card: the first sample the engine offers, its supplier, number, amount and due day as the page writes them. */
function startSample(): { vendor: string; invoice_no: string; money: string; due: string } | null {
  const r = SAMPLES.find((x) => x.key === "clean")?.row;
  if (!r) return null;
  const n = Number(r.amount);
  const money = `${r.currency} ${new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`;
  const due = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${r.due_date}T12:00:00Z`));
  return { vendor: r.vendor, invoice_no: r.invoice_no, money, due };
}

/**
 * /try without JavaScript (30 Nov, the owner: "so the page is not blank"): served in the page as plain HTML inside a
 * <noscript>, so a reader with script off (or a link preview, a crawler) sees what the demo is, the demo video, and the
 * sample invoice it starts from (the clean sample's own row, as the start card shows it). No figure that is not the
 * sample's, no claim beyond the description.
 */
export const NOSCRIPT_LEAD = "This hands-on demo runs in your browser and needs JavaScript. In it, a test company's AI agents read and check a supplier invoice, and you approve what is above their limit with your passkey. Test money only.";
export function noscriptHtml(sample = startSample()): string {
  const e = (t: string) => escAttr(t);
  const rows = sample ? `<h2>${e("The sample invoice")}</h2><dl class="nojs-inv"><div><dt>${e("Supplier")}</dt><dd>${e(sample.vendor)}</dd></div><div><dt>${e("Invoice")}</dt><dd>${e(sample.invoice_no)}</dd></div><div><dt>${e("Amount")}</dt><dd>${e(sample.money)}</dd></div><div><dt>${e("Due")}</dt><dd>${e(sample.due)}</dd></div></dl>
<p>${e(`Above the ${TRY_ALONE_LIMIT.currency} ${TRY_ALONE_LIMIT.amount} an agent may pay alone, so it waits for your passkey; change one cent after you sign and it is refused.`)}</p>` : "";
  return `<noscript><section class="nojs"><h1>${e("Try Purser")}</h1><p>${e(NOSCRIPT_LEAD)}</p><p><a href="${e(FILM_URL)}" target="_blank" rel="noopener">${e("Watch the demo video")}</a></p>${rows}</section></noscript>`;
}
const NOSCRIPT_CSS = `.nojs { max-width: 640px; margin: 32px auto; padding: 0 16px; display: grid; gap: 12px; } .nojs h1 { margin: 0; font-size: 28px; } .nojs h2 { margin: 8px 0 0; font-size: 18px; }
.nojs p { margin: 0; line-height: 1.5; } .nojs a { color: var(--text); font-weight: 600; }
.nojs-inv { margin: 0; display: grid; gap: 6px; } .nojs-inv div { display: flex; gap: 12px; } .nojs-inv dt { min-width: 7em; color: var(--muted); } .nojs-inv dd { margin: 0; font-weight: 600; }`;

/**
 * The last word on the full demo's look (21 Dec 2026): the site's tokens, one quiet column, the solid button for the way
 * on. The engine's rail (who decided, the live calls and their cost) is a closed drawer under the step, at every width;
 * beside the step in recording mode only (?present=1), which keeps its own sizes, so that a step fits 1080p.
 */
const TRY_RUN_CSS = `
:root body { background: var(--bg) !important; }
:root body:not(.present) main#main { max-width: 760px !important; margin: 0 auto !important; padding: 24px 18px 64px !important; text-align: left; background: none; border: 0; }
:root body:has(.screen.ag2s) main#main { max-width: 1120px !important; }
:root body:not(.present) main#main > h1 { margin: 24px 0 16px !important; max-width: none; font-size: 28px; line-height: 1.2; letter-spacing: -.02em; }
:root body:has(.screen.start) main#main > h1 { margin: 0 !important; font-size: 40px; line-height: 1.06; letter-spacing: -.03em; }
@media (min-width: 760px) { :root body:not(.present) main#main { padding-top: 40px !important; } :root body:has(.screen.start) main#main > h1 { font-size: 60px; } }
body:not(.present) .pv-rail { margin: 0 0 16px; }
:root .btn { border-radius: 12px; border: 0; background: none; color: var(--text); box-shadow: inset 0 0 0 1.5px currentColor; }
:root .btn.primary { background: var(--text); color: var(--bg); box-shadow: none; }
:root .btn.primary:disabled { opacity: .6; }
:root :is(.card, .receipt, .panel) { border-radius: 18px; }
${/* The step's chip and the rail's dots: text on the ground's colour, or the ground on the text's. */""}
:root .pv-cap { border-color: var(--line); background: var(--card); } :root .pv-cap .k { background: var(--raise) !important; color: var(--text) !important; }
:root .pv-stages :is(li.on, li.done) > :first-child { background: var(--text); color: var(--bg); border-color: var(--text); }
${/* The site's headline, and "Your passkey" whole on a phone. Amounts keep their tabular figures here: they stand in columns. */""}
:root body:not(.present) main#main > h1 { font-stretch: 112%; font-weight: 720; letter-spacing: -.045em; text-wrap: balance; }
@media (max-width: 480px) { ol.vflow .vl { letter-spacing: -.02em; overflow-wrap: normal; } }
`;

/** The site's page for a company's own invoices. */
const PILOT_URL = `${SITE_ORIGIN}/pilot`;
/** The invoice on the first screen: the clean sample's own row, written as this language writes it. */
export function slipExample(nl: boolean): SlipExample {
  const r = SAMPLES.find((x) => x.key === "clean")!.row!;
  const n = new Intl.NumberFormat(nl ? "nl-NL" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(r.amount));
  const due = new Intl.DateTimeFormat(nl ? "nl-NL" : "en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${r.due_date}T12:00:00Z`));
  return { sha: SAMPLE_SHA256, payee: r.vendor, amount: nl ? `€\u00a0${n}` : `€${n}`, due, no: r.invoice_no, dueIso: r.due_date, total: r.amount, limit: TRY_ALONE_LIMIT };
}
/** Without JavaScript: what this page is, the film, and the sample invoice it starts from. */
function slipNoscript(lang: SlipLang): string {
  const K = SLIP_COPY[lang], x = slipExample(lang === "nl"), R = K.rows;
  return `<noscript><section class="nojs"><h1>${escAttr(K.startHead)}</h1><p>${escAttr(K.nojs)}</p><p><a href="${escAttr(FILM_URL)}" target="_blank" rel="noopener">${escAttr(K.nojsFilm)}</a></p><dl class="nojs-inv"><div><dt>${escAttr(R.to)}</dt><dd>${escAttr(x.payee)}</dd></div><div><dt>${escAttr(R.invoice)}</dt><dd>${escAttr(x.no)}</dd></div><div><dt>${escAttr(K.sceneTotal)}</dt><dd>${escAttr(x.amount)}</dd></div><div><dt>${escAttr(R.due)}</dt><dd>${escAttr(x.due)}</dd></div></dl></section></noscript>`;
}

export function tryPage(n: string, cfg: { origin: string; rpId: string }, extra?: { css: string; script: string }, over?: Record<string, Record<string, unknown>>, slip?: SlipLang): string {
  const copy = { locks: TWO_LOCKS, journey: V2_COPY.company.fin.journey, limitAmount: TRY_ALONE_LIMIT.amount, limitCurrency: TRY_ALONE_LIMIT.currency, run: RUN, same: SAME_STEP, proofBand: PROOF_BAND, guide: GUIDE, film: FILM_URL, trailer: { url: TRY_VIDEO.url, label: TRY_VIDEO.label }, finish: FINISH_LINKS, band: BAND, steps: STEPS, start: { ...START, sample: startSample() }, invoice: INVOICE, work: WORK, fields: INVOICE_FIELDS, approve: APPROVE, open: OPEN, proposal: PROPOSAL_FIELDS, fxCard: FX_CARD, inbox: INBOX, receipt: RECEIPT, payoutCard: PAYOUT_CARD, workChecks: WORK_CHECKS, fxHold: FX_HOLD, floorHold: FLOOR_HOLD, method: METHOD, pay: PAY, why: WHY, tamper: TAMPER, books: BOOKS, company: COMPANY, recorded: RECORDED, gone: GONE, ended: ENDED, live: LIVE, trace: TRACE, script: SCRIPT_COPY, verifyYourself: { ...VERIFY_YOURSELF, url: VERIFY_URL }, cash: CASH,
    choose: CHOOSE, pilot: PILOT_INVITE, secondApprover: SECOND, agents: { ...AGENTS, cur: DEMO.currency, fig: { per_payment_cents: DEMO.perPaymentCents, per_day_cents: DEMO.perDayCents, per_month_cents: DEMO.perMonthCents, within_cents: DEMO.withinCents, over_cents: DEMO.overCents } } };
  if (over) for (const [k, v] of Object.entries(over)) { const c = copy as unknown as Record<string, Record<string, unknown>>; c[k] = { ...(c[k] ?? {}), ...v }; }
  const icons = { bot: ICONS.bot, agent: AGENT_ICON, lock: ICONS.lock, users: ICONS.users, "key-round": MORE["key-round"], "circle-check": ICONS["circle-check"], landmark: ICONS.landmark, database: ICONS.database, "file-lock-2": ICONS["file-lock-2"],
    clock: ICONS.clock, check: ICONS.check, "triangle-alert": ICONS["triangle-alert"], "file-text": MORE["file-text"], download: MORE.download,
    feather: ICONS.feather, "arrow-right": ICONS["arrow-right"], sparkles: ICONS.sparkles, "scan-face": ICONS["scan-face"], zap: ICONS.zap, "file-check": ICONS["file-check"],
    "external-link": ICONS["external-link"], "shield-check": ICONS["shield-check"], ban: ICONS.ban, play: ICONS.play, "arrow-up-right": MORE["arrow-up-right"], wallet: ICONS.wallet };
  const script = SCRIPT.replace("__COPY__", () => json(copy)).replace("__SAY__", () => SAY_JS).replace("__NEG__", () => `${negKitJs()}\n${NEG_TRY_JS}`).replace("__EVENT_LINE__", () => EVENT_LINE_JS).replace("__AGENT_TRACE__", () => AGENT_TRACE_JS).replace("__SIGN__", () => `${SIGN_JS}\n${WHY_JS}\n${KEY_STEP_JS}`).replace("__BOOKS__", () => BOOKS_JS).replace("__PQ__", () => `${PQ_API_JS}${PQ_LEG_JS}`)
    .replace("__DID__", () => `${didGlobals(json)}\n${DID_KIT_JS}\n${DID_SCREEN_JS}`)
    .replace("__ICONS__", () => json(icons)).replace("__RUNS__", () => json(RUNS_URL)).replace("__PROOF__", () => json(PROOF_URL))
    .replace("__RUN__", () => `${RUN_JS}\nconst STEP_PROOF=${json(STEP_PROOF)};\nconst TESTS_PASSING=${json(testsPassing())};\nconst TESTS_HREF=${json(TESTS_HREF)};\nconst PROOF_FIGS=${json(PROOF_FIGURES)};\nconst BAND_LINE=${json(BAND_LINE)};\n${RUN_UI_JS}`).replace("__START__", () => `${START_JS}\n${AGENTS_JS}\n${ENTRY_JS}`).replace("__TOUR__", () => TOUR_JS).replace("__SLIP__", () => (slip ? oneSlipScript(slip, slipExample(slip === "nl"), PILOT_URL, json) : ""));
  const K = slip ? SLIP_COPY[slip] : null, title = K ? K.title : TRY_TITLE, description = K ? K.description : TRY_DESCRIPTION;
  return `<!doctype html>
<html lang="${slip ?? "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${ICON_LINKS}${TRY_PREVIEW_TAGS}
<meta name="description" content="${escAttr(description)}">
<meta name="purser-try" content="${escAttr(JSON.stringify(cfg))}">
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="${SITE_ORIGIN}${TRY_FULL_PATH}">
<title>${escAttr(title)}</title>
<style nonce="${n}">${CSS}${START_CSS}${DID_CSS}${SITE_HEADER_CSS}${VIS_CSS}${NEG_CSS}${extra ? extra.css : ""}${NOSCRIPT_CSS}${AGENTS_CSS}${ENTRY_CSS}${TRY_RUN_CSS}${slip ? SEAL_CSS + SITE_LAST_CSS + ONE_SLIP_CSS : ""}</style></head><body>
${slip === "nl" ? siteHeader("try").replace("<header", '<header lang="en"') : siteHeader("try")}
<main id="main">${slip ? slipNoscript(slip) : noscriptHtml()}</main>
<p class="sr" id="say" role="status" aria-live="polite"></p>
${extra ? `<script type="module" nonce="${n}">${extra.script}</script>\n` : ""}<script type="module" nonce="${n}">${ttDefaultJs([PQ_WORKER_PATH])}${slip ? SEAL_JS : ""}${script}
${visScript(json)}</script>
</body></html>`;
}

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin", "permissions-policy": "publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains", "x-frame-options": "DENY",
};
/**
 * /try is one page wherever it is served (the site passes it on; purser-try serves it too) and whatever its query (?v=1,
 * ?present=1): its canonical address is the site's /try (the owner, 20 Nov: the public pages are indexable).
 */
export const TRY_CANONICAL_LINK = `<${SITE_ORIGIN}${TRY_FULL_PATH}>; rel="canonical"`;


/** GET /try: the page under the console's policy, with a fresh nonce. */
export function tryPageResponse(_req: Request, url: URL, env: CloudEnv): Response {
  const n = nonce();
  // 16 Nov (Max: "make version 2 permanent"): /try is the product frame and its words (cloud/src/try/presentMode.ts);
  // ?present=1 is recording mode on top. The release's page, its negotiation and the jury tour included, stays at ?v=1
  // (and ?tour=1). 24 Dec 2026 (the owner: "it needs to be clean"): every other address is the one slip
  // (cloud/src/try/oneSlip.ts), Dutch with ?lang=nl; the frame it replaces lives on in recording mode only.
  const q = url.searchParams;
  const cfg = { origin: env.origin, rpId: env.rpId }, present = q.get("present") === "1", release = !present && (q.get("v") === "1" || q.get("tour") === "1");
  const html = present ? tryPage(n, cfg, presentExtra("present"), V2_COPY as unknown as Record<string, Record<string, unknown>>)
    : release ? tryPage(n, cfg) : tryPage(n, cfg, undefined, V2_COPY as unknown as Record<string, Record<string, unknown>>, q.get("lang") === "nl" ? "nl" : "en");
  return new Response(html, { status: 200, headers: { ...PAGE_HEADERS, "content-security-policy": consoleCsp(n), link: TRY_CANONICAL_LINK } });
}

/** /try's own link preview (30 Nov, the owner): its title and description, its canonical address on the site. */
export const TRY_PREVIEW_TAGS = previewTags({ title: "Purser · Try it: a test company's payables, hands-on", description: TRY_DESCRIPTION, url: `${SITE_ORIGIN}${TRY_FULL_PATH}` }).join("");
