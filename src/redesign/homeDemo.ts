// Home's live demo (21 Dec 2026, the owner: "a kind of /try on the homepage, but much cleaner"; then his banknote design).
// One payment, drawn as its seal (22 Dec 2026: in relief, written by a pen; src/ui/plate.ts), one signature, one changed cent. It drives the real engine of the
// hands-on demo (cloud/src/try/, passed on by the site's Worker: worker/src/tryEngine.ts), on the same origin, so the passkey belongs to this address:
//
//   Sign      POST /v1/try/start            a test company of the visitor's own (24 hours, made-up data, test money)
//             POST /v1/engine/samples/clean the invoice, through the engine's inbox
//             POST /v1/engine/invoices/…/pay, GET …/terms   the exact terms, stored before anything is signed
//             POST /v1/engine/passkey/…     a passkey made in this browser, for this company only
//             POST /v1/engine/passkey/pq/…  where the passkey can (its PRF), an ML-DSA-87 key bound to it: from then on the
//                                           engine asks for both signatures over the same terms, and refuses one alone
//             POST /v1/engine/proposals/…/approve, …/pay    the signature, or both, over those terms, then the payment
//   Cheat     POST …/pay with one cent more and the same signature: the engine refuses it
//
// What it does not do: no company, no request and no Claude call before the visitor presses Sign. The seal shown before
// that rests on the sample invoice's own row and is faint; once the engine has written the exact terms it is drawn from
// their terms_sha256, and the refusal's right half from the hash of the terms that were asked, as the engine answers it.
// It has one family of lines for each signature the engine has, and the words say the same.
//
// The window under it (windowHtml) shows the limit at work on the engine's own sample invoices. Its slider asks nobody:
// it is the engine's rule (within the limit, from a supplier on file, needs nobody), and nothing is paid by moving it.
//
// Every word from the server goes on the page as text (textContent), never as markup. The state is kept in this tab in the
// shape the full demo reads (sessionStorage "purser.try", cloud/src/tryPage.ts), so its books open on the same payment.

import { createHash } from "node:crypto";
import { PQ_LEG_JS } from "../../cloud/src/pqHybridUi.js";
import { SAMPLES } from "../../cloud/src/engine/samples.gen.js";
import { BOT_SOLVER_JS } from "../../cloud/src/try/botCheck.js";
import { FILM_URL } from "../config/brand.js";
import { TRY_ALONE_LIMIT } from "../config/policy.js";
import { PILOT_LABEL, PILOT_PATH } from "../ui/more.js";
import { PLATE_CSS } from "../ui/plate.js";
import { TRY_FULL_URL, esc } from "./ui.js";

export const DEMO_ID = "demo";
/** The slider: euros. It starts at the engine's own limit for a test company. */
export const DEMO_LIMIT = { min: 0, max: 2500, step: 50, start: Number(TRY_ALONE_LIMIT.amount) } as const;

/** Why an invoice is held whatever the limit is, and what a person does next: by the finding the engine files it with. */
export const HELD_WORDS = {
  new_supplier: { sub: "New supplier", why: "Nobody at your company has checked this supplier's bank account yet, so nothing is paid to it.", next: "Someone confirms the account with the supplier. You add the supplier with Face ID, and the invoice can go on." },
  possible_fraud: { sub: "The bank account is not the one on file", why: "This supplier was always paid on another account. A changed account is a common sign of invoice fraud.", next: "Call the supplier on the number you already have, not the one on the invoice. Only then does anyone sign the new account." },
} as const;
export interface DemoInvoice { key: string; vendor: string; no: string; cents: number; due: string; dueLong: string; held?: { sub: string; why: string; next: string } }
/** The invoices: samples the engine really has (cloud/src/engine/samples.gen.ts), with what it does with each. */
export const DEMO_INVOICES: readonly DemoInvoice[] = (["within", "clean", "unknown", "bank"] as const).map((key) => {
  const s = SAMPLES.find((x) => x.key === key), r = s?.row;
  if (!s || !r || r.currency !== "EUR") throw new Error(`the home demo has no sample ${key}`);
  const due = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC", ...o }).format(new Date(`${r.due_date}T12:00:00Z`));
  const held = s.expect.status === "ready" ? undefined : HELD_WORDS[s.expect.finding as keyof typeof HELD_WORDS];
  if (s.expect.status !== "ready" && !held) throw new Error(`the home demo has no words for ${key}`);
  return { key, vendor: r.vendor, no: r.invoice_no, cents: Math.round(Number(r.amount) * 100), due: due({}), dueLong: due({ year: "numeric" }), ...(held ? { held } : {}) };
});
export const SIGNED = DEMO_INVOICES.find((i) => i.key === "clean")!;
/** The record the sample bills on Home come from. */
const SAMPLES_REC = "cloud/src/engine/samples.gen.ts";
/** What the seal rests on before the engine has written any terms: the sample invoice's own row. */
export const SAMPLE_SHA256 = createHash("sha256").update(JSON.stringify(SAMPLES.find((s) => s.key === "clean")!.row)).digest("hex");

export const euros = (cents: number) => `€${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const euro = (n: number) => `€${n.toLocaleString("en-US")}`;

/**
 * Every word the demo shows, in one place (held to the site's plain-words rules by test/home-demo.test.ts). In the middle
 * of the seal a state has two short lines, so nothing there ever runs into the drawing; the rest stands under it.
 */
export const DEMO_COPY = {
  live: "A live demo on Purser's real engine, with test money. Nothing starts until you press the button.",
  idle: ["Above your {limit} limit.", "Waiting for you."],
  sign: { ios: "Sign with Face ID", mac: "Sign with Touch ID", windows: "Sign with Windows Hello", other: "Sign with passkey" },
  first: "The first time, your browser asks to create a test passkey. It works on this site only.",
  twice: "If your device can, it asks once more to add a second key, built to withstand quantum computers.",
  steps: { start: ["Opening a test company", "for you."], read: ["Reading the invoice", "and checking it."], terms: ["Writing down", "the exact terms."] },
  preparing: "Preparing",
  makeSay: ["First, create", "a test passkey."], make: "Create passkey",
  waitSay: ["Confirm in the window", "your browser opened."], cancel: "Cancel",
  savingSay: ["Saving", "your passkey."], busy: "One moment",
  legSay: ["Now the second key.", "Confirm once more."], leg: "A key built to withstand quantum computers, locked by the same passkey.", legGo: "Add the second key", legSkip: "Sign with the passkey alone",
  signSay: ["To the account ending {iban},", "due {due}."], both: "Both signatures are given at once, with one confirmation.", noLeg: "This device can't add the post-quantum signature yet, so your passkey signs alone.",
  cancelledSay: ["Nothing was signed. The window", "was closed or timed out."],
  // After an earlier signature that Purser may have: this time only (the review of 22 Dec 2026).
  cancelledAgainSay: ["Nothing was signed this time.", "The window was closed or timed out."], brokenAgainSay: ["Nothing was signed this time.", "You can sign again."],
  payingSay: ["Checking your signature", "against the exact terms."], paying: "Paying",
  signedBoth: ["Signed with your passkey", "and a post-quantum key."], signedAlone: ["Signed with your", "passkey alone."], signedNative: ["Signed with a", "post-quantum passkey."],
  noLegYet: "This device can't add the post-quantum signature yet.",
  paidSandbox: "Paid in the Airwallex sandbox, with test money.", sentSandbox: "Paid on a simulated bank and sent to the Airwallex sandbox, with test money.", paidTest: "Paid on a simulated bank, with test money.",
  sandboxFailed: "The Airwallex sandbox answered: the transfer failed.", sandboxCancelled: "The Airwallex sandbox answered: the transfer was cancelled.", sandboxNoStatus: "The Airwallex sandbox was asked too, and gave no status yet.",
  cheat: "Now change one cent", note: "See its note",
  tryingSay: ["Asking for {more}, with the", "signature you gave."], trying: "Asking",
  refusedSay: ["Refused.", "You signed {amount}.", "Nothing more was paid."], sides: ["What you signed", "What was asked"],
  again: "Start again", proof: "Save the proof", check: "Check it", books: "See the books",
  noKeySay: ["This browser can't", "use passkeys."], noKey: "Open this page in Safari, Chrome or Edge to sign, or watch the recording.",
  limitedSay: ["The demo is taking", "a break."], downSay: ["The live demo isn't", "available right now."], down: "Nothing was signed and nothing was paid.",
  film: "Watch the recording", retry: "Try again",
  usedSay: ["This invoice is", "already paid."], used: "Purser pays an invoice once. Start again for a new test company.",
  goneSay: ["Your test company", "was deleted."], gone: "Test companies last 24 hours. Start again for a new one.",
  failedSay: ["That didn't", "go through."],
  // What is said once the signature has been sent (the money-path review of 22 Dec 2026): only what the engine answered.
  unsureSay: ["Purser can't see yet whether", "your signature arrived."], unsure: "The result is not known yet. Check again in a moment.", look: "Check again",
  missedSay: ["Purser has no signature", "from you for this payment."], missed: "Nothing was paid. Sign again when you're ready.",
  notTaken: "Purser did not accept this signature.",
  unseenSay: ["It was signed. Purser can't see", "yet whether it was paid."], unseen: "Check again: Purser asks with the same signature, and pays an invoice only once.",
  notPaidSay: ["It was signed, but Purser", "did not pay it."],
  centLost: "The one-cent check got no answer, so its result isn't known. You can ask again.", centOdd: "The one-cent check did not end in a refusal, so none is shown here.",
  seal: { waiting: "Empty rings: this payment is not signed yet.", signed: "The seal of this payment, written by a pen: it is signed.", unsure: "Empty rings: whether this payment is signed is not known yet.", refused: "The seal in two halves that do not meet: what you signed on the left, what was asked on the right." },
  noscript: "The live demo needs JavaScript, and a person with a passkey: Face ID, a fingerprint or a security key.",
} as const;

/** The window's words: the limit, who decides, and why a held invoice is held. */
export const WINDOW_COPY = {
  limit: "Purser pays alone up to", raise: "Only you can raise it, with Face ID.", alone: "Pays by itself", asks: "Asks you", held: "Held", why: "Why", next: "What happens next",
} as const;

const FACE = "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1M15 9v1M9 15c1.7 1.3 4.3 1.3 6 0";
const faceSvg = `<svg class="i" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${FACE}"/></svg>`;

/** The demo as served: complete and readable before any script runs. */
export function demoHtml(): string {
  const C = DEMO_COPY, idle = C.idle.map((l) => l.replace("{limit}", euro(DEMO_LIMIT.start)));
  return `<div class="demo" id="${DEMO_ID}" data-state="idle" data-rec="${SAMPLES_REC}"><h2 class="vh">Live demo</h2>
<div class="d-stage"><div class="d-seal" id="d-seal" role="img" aria-label="${esc(C.seal.waiting)}"></div>
<div class="pay"><p class="who">${esc(SIGNED.vendor)}</p><p class="am" id="d-am">${esc(euros(SIGNED.cents))}</p><p class="d" id="d-say" role="status" aria-live="polite">${idle.map((l) => `<span>${esc(l)}</span>`).join(" ")}</p></div>
<p class="sides" id="d-sides" hidden><span>${esc(C.sides[0])}</span><span>${esc(C.sides[1])}</span></p></div>
<div class="go"><a class="btn accent" id="d-try" href="${PILOT_PATH}" hidden>${esc(PILOT_LABEL)}</a><button class="btn accent" type="button" id="d-go">${faceSvg}<span>${esc(C.sign.other)}</span></button></div>
<div class="d-note" id="d-note"><p>${esc(C.live)}</p></div>
<noscript><p class="d-no">${esc(C.noscript)} <a href="${esc(FILM_URL)}">${esc(C.film)}</a></p></noscript>
</div>`;
}

const verdict = (i: DemoInvoice, limit: number) => (i.held ? "held" : i.cents <= limit * 100 ? "alone" : "asks");
/** The product window: the limit, and what Purser does with four invoices. */
export function windowHtml(): string {
  const W = WINDOW_COPY, at = DEMO_LIMIT.start;
  const row = (i: DemoInvoice): string => {
    const v = verdict(i, at), cells = `<span class="t"><b>${esc(i.vendor)}</b><small>${esc(i.held ? i.held.sub : `Invoice ${i.no}, due ${i.due}`)}</small></span><span class="n">${esc(euros(i.cents))}</span><span class="v ${v}" data-v>${esc(W[v])}</span>`;
    return i.held ? `<details class="w-row" data-inv="${esc(i.key)}"><summary>${cells}</summary><div class="w-why"><p><b>${esc(W.why)}</b> ${esc(i.held.why)}</p><p><b>${esc(W.next)}</b> ${esc(i.held.next)}</p></div></details>` : `<div class="w-row" data-inv="${esc(i.key)}">${cells}</div>`;
  };
  return `<div class="win" id="window" data-rec="${SAMPLES_REC}"><div class="w-lim"><label for="w-range">${esc(W.limit)}</label><output for="w-range" id="w-out">${esc(euro(at))}</output><input type="range" id="w-range" aria-valuetext="${esc(euro(at))}" min="${DEMO_LIMIT.min}" max="${DEMO_LIMIT.max}" step="${DEMO_LIMIT.step}" value="${at}"><p>${esc(W.raise)}</p></div><div class="w-rows">${DEMO_INVOICES.map(row).join("")}</div></div>`;
}

export const DEMO_CSS = `
/* The live demo: the payment inside its seal. The stage is a square; its sizes follow it (cqw), so it holds at any width.
   The words end, and the button starts, at one fixed height: nothing jumps when a line changes. */
.demo { position: relative; min-width: 0; scroll-margin-top: 16px; container-type: inline-size; }
.d-stage { position: relative; aspect-ratio: 1; }${PLATE_CSS}
.pay { position: absolute; z-index: 2; left: 50%; bottom: 45.3cqw; transform: translateX(-50%); width: 42cqw; text-align: center; }
.pay p { margin: 0; }
.pay .who { font-size: clamp(14px, 2.15cqw, 16px); font-weight: 600; }
.pay .am { font-size: 6.75cqw; font-stretch: 104%; font-weight: 740; letter-spacing: -.045em; line-height: 1.1; margin: 1px 0 3px; white-space: nowrap; font-variant-numeric: lining-nums; }
.pay .am u { text-decoration-thickness: .08em; text-underline-offset: .1em; }
.pay .d { font-size: clamp(13px, 2cqw, 15px); line-height: 1.45; color: var(--muted); } .pay .d span { display: block; white-space: nowrap; }
.go { position: absolute; z-index: 3; left: 50%; top: 56.2cqw; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; } .go [hidden] { display: none; }
.go .btn { height: clamp(44px, 6.7cqw, 50px); padding: 0 clamp(14px, 6cqw - 20px, 24px); font-size: clamp(15px, 2.3cqw, 17px); } .go .btn[aria-disabled="true"] { opacity: .6; cursor: default; }
/* Refused: the way on is the button, the way back a quiet line under it. */
.demo[data-state="refused"] #d-go { height: 30px; padding: 0 12px; background: none; box-shadow: none; color: var(--text); font-size: 15px; text-decoration: underline; text-underline-offset: 3px; }
.demo[data-state="refused"] .pay { bottom: 46.5cqw; } .demo[data-state="refused"] .pay .d span:nth-child(-n+2) { display: inline; } .demo[data-state="refused"] .go { top: 54.7cqw; } .demo[data-state="refused"] .pay :is(.am, .who) { color: var(--bad); }
/* Each name beside its own half, in the free corner under it. */
.sides { position: absolute; z-index: 2; left: 0; right: 0; bottom: 1.5cqw; margin: 0; padding: 0 1.5cqw; display: flex; justify-content: space-between; font-size: 15px; line-height: 1.2; font-weight: 600; white-space: nowrap; }
.sides[hidden] { display: none; } .sides span + span { color: var(--bad); }
.d-note { position: relative; z-index: 2; min-height: 72px; margin: 30px auto 0; max-width: 460px; text-align: center; font-size: 15px; color: var(--muted); transition: opacity .35s; } .demo[data-live][data-state="paying"]:not([data-seal="waiting"]) .d-note { opacity: .28; } /* the pen passes over it */
.d-note p { margin: 0; text-wrap: balance; }
.d-links { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 22px; }
.d-links :is(a, button) { display: inline-flex; align-items: center; min-height: 44px; padding: 0; border: 0; background: none; font: 560 15px/1.4 var(--font); color: var(--text); text-decoration: underline; text-underline-offset: 4px; cursor: pointer; }
.d-no { margin: 0; text-align: center; font-size: 15px; }
/* A narrow window: the button leaves the seal and stands under it, as wide as a thumb needs. */
@media (max-width: 1180px) {
  .pay { width: 60cqw; bottom: auto; top: 48.6cqw; transform: translate(-50%, -50%); } .demo[data-state="refused"] .pay { bottom: auto; } .demo[data-state="refused"] .pay .d span:nth-child(-n+2) { display: block; } .pay .who { font-size: max(14px, 2.9cqw); } .pay .am { font-size: 9.1cqw; margin: 0 0 2px; } .pay .d { font-size: max(12.2px, 2.8cqw); letter-spacing: -.005em; line-height: 1.3; }
  .go, .demo[data-state="refused"] .go { position: relative; left: auto; top: auto; transform: none; flex-direction: row; justify-content: center; gap: 4px; margin-top: 12px; padding: 0 10px; } .go .btn { flex: 0 1 350px; height: 54px; font-size: 17px; }
  .demo[data-state="refused"] #d-try { flex: 0 1 230px; } .demo[data-state="refused"] #d-go { flex: none; height: 54px; font-size: 16px; }
  .sides { bottom: 3px; padding: 0 6px; font-size: 13px; }
  .d-note { box-sizing: border-box; margin-top: 18px; padding: 0 20px; min-height: 113px; } /* room for its longest word: nothing under it moves */
}

/* The product window, on the night band. */
.win { background: #fff; --text: #0b1c2c; --muted: #46596a; --line: #e2e9ec; color: var(--text); border-radius: 20px; overflow: hidden; display: grid; grid-template-columns: 330px minmax(0, 1fr); font-size: 17px; }
.w-lim { background: #f3f6f7; padding: 34px 32px; border-right: 1px solid var(--line); }
.w-lim label { display: block; } .w-lim p { margin: 0; font-size: 16px; color: var(--muted); }
.w-lim output { display: block; font-size: 54px; font-stretch: 104%; font-weight: 740; letter-spacing: -.045em; line-height: 1.1; margin: 4px 0 14px; }
.w-lim input { -webkit-appearance: none; appearance: none; width: 100%; height: 44px; margin: 0 0 10px; padding: 0; background: none; cursor: pointer; --f: ${(DEMO_LIMIT.start / DEMO_LIMIT.max) * 100}%; --rail: #cbd6da; --face: #fff; }
/* The slider's track: two flat colours that meet at the thumb. */
.w-lim input::-webkit-slider-runnable-track { height: 8px; border-radius: 4px; background: linear-gradient(90deg, var(--text) var(--f), var(--rail) var(--f)); }
.w-lim input::-moz-range-track { height: 8px; border-radius: 4px; background: var(--rail); }
.w-lim input::-moz-range-progress { height: 8px; border-radius: 4px; background: var(--text); }
.w-lim input::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 30px; height: 30px; margin-top: -11px; border-radius: 50%; background: var(--text); border: 5px solid var(--face); box-shadow: 0 0 0 1.5px var(--text); }
.w-lim input::-moz-range-thumb { width: 20px; height: 20px; border-radius: 50%; background: var(--text); border: 5px solid var(--face); box-shadow: 0 0 0 1.5px var(--text); }
.w-lim input:focus-visible { outline: 3px solid var(--w-cobalt); outline-offset: 0; border-radius: 12px; }
.win { --w-teal: #007f78; --w-cobalt: #1f3fd6; --w-bad: #c42f08; }
.w-rows > * + * { border-top: 1px solid var(--line); }
div.w-row, .w-row > summary { display: grid; grid-template-columns: minmax(0, 1fr) 130px 150px; gap: 20px; align-items: center; min-height: 86px; padding: 14px 34px; }
.w-row > summary { list-style: none; cursor: pointer; } .w-row > summary::-webkit-details-marker { display: none; }
.w-row > summary:focus-visible { outline-color: var(--w-cobalt); outline-offset: -4px; }
.w-row b { display: block; } .w-row small { display: block; font-size: 15px; font-weight: 450; color: var(--muted); }
.w-row .n { text-align: right; font-weight: 680; font-size: 19px; } .w-row .v { text-align: right; font-weight: 620; }
.w-row .v.alone { color: var(--w-teal); } .w-row .v.asks { color: var(--w-cobalt); } .w-row .v.held { color: var(--w-bad); }
.w-row > summary .v { text-decoration: underline; text-decoration-thickness: 1.5px; text-underline-offset: 5px; }
.w-why { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 40px; padding: 0 34px 26px; font-size: 16px; color: var(--muted); } .w-why p { margin: 0; } .w-why b { color: var(--text); }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .win { background: #07121d; --text: #eef4f6; --muted: #a5b8c5; --line: #20344a; --w-teal: #3fd0bf; --w-cobalt: #8ea2ff; --w-bad: #ff7a52; } :root:not([data-theme="light"]) .w-lim { background: #0b1826; } :root:not([data-theme="light"]) .w-lim input { --rail: #2b4157; --face: #0b1826; } }
:root[data-theme="dark"] .win { background: #07121d; --text: #eef4f6; --muted: #a5b8c5; --line: #20344a; --w-teal: #3fd0bf; --w-cobalt: #8ea2ff; --w-bad: #ff7a52; } :root[data-theme="dark"] .w-lim { background: #0b1826; } :root[data-theme="dark"] .w-lim input { --rail: #2b4157; --face: #0b1826; }
@media (max-width: 820px) {
  .win { grid-template-columns: 1fr; border-radius: 16px; }
  .w-lim { border-right: 0; border-bottom: 1px solid var(--line); padding: 22px 20px 20px; } .w-lim output { font-size: 44px; margin-bottom: 4px; }
  div.w-row, .w-row > summary { grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; padding: 16px 20px; align-items: start; }
  .w-row .v { grid-column: 1 / -1; text-align: left; font-size: 16px; }
  .w-why { grid-template-columns: 1fr; padding: 0 20px 20px; }
}
`;

/** The event Home's note listens for (src/redesign/home.ts): this visitor's own payment, signed. */
export const DEMO_SIGNED_EVENT = "purser-signed";

/** The page's script for the window: the rows follow the limit at once, by the engine's rule. */
export const WINDOW_JS = `(() => {
  const root = document.getElementById("window"); if (!root) return;
  const W = ${JSON.stringify({ alone: WINDOW_COPY.alone, asks: WINDOW_COPY.asks })}, INV = ${JSON.stringify(DEMO_INVOICES.filter((i) => !i.held).map((i) => ({ key: i.key, cents: i.cents })))}, range = document.getElementById("w-range"), out = document.getElementById("w-out");
  const paint = () => {
    const v = Number(range.value), words = "€" + v.toLocaleString("en-US");
    out.textContent = words; range.setAttribute("aria-valuetext", words); range.style.setProperty("--f", v / ${DEMO_LIMIT.max} * 100 + "%");
    for (const i of INV) { const k = i.cents <= v * 100 ? "alone" : "asks", e = root.querySelector('[data-inv="' + i.key + '"] [data-v]'); if (!e.classList.contains(k)) { e.className = "v " + k; e.textContent = W[k]; } }
  };
  range.addEventListener("input", paint); paint();
})();`;

/** The page's script for the demo: plain, no library, one state at a time. The page has PurserSeal (src/ui/seal.ts) first. */
export const DEMO_JS = `(() => {
  const root = document.getElementById(${JSON.stringify(DEMO_ID)});
  if (!root || !window.fetch) return;
  const C = ${JSON.stringify(DEMO_COPY)}, SIGNED = ${JSON.stringify({ vendor: SIGNED.vendor, no: SIGNED.no, cents: SIGNED.cents, due: SIGNED.due, dueLong: SIGNED.dueLong })}, REST = ${JSON.stringify(SAMPLE_SHA256)}, FILM = ${JSON.stringify(FILM_URL)}, FULL = ${JSON.stringify(TRY_FULL_URL)};
  const $ = (s) => root.querySelector(s), am = $("#d-am"), say = $("#d-say"), go = $("#d-go"), sides = $("#d-sides"), note = $("#d-note"), sealBox = $("#d-seal"), go2 = $("#d-try");
  const euros = (c) => "€" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fill = (s, v) => s.replace(/\\{(\\w+)\\}/g, (_, k) => String(v[k] ?? ""));
  const V = { amount: euros(SIGNED.cents), more: euros(SIGNED.cents + 1), vendor: SIGNED.vendor, no: SIGNED.no, due: SIGNED.due, limit: ${JSON.stringify(euro(DEMO_LIMIT.start))} };

  // Links from before the demo moved here (/try): an event's start token, the second approver's invite, agent to agent.
  let token = null;
  { const h = location.hash, m = /^#[ej]=([A-Za-z0-9_.~-]{1,256})$/.exec(h);
    if (/^#second=|^#agents$/.test(h)) { location.replace(FULL + h); return; }
    if (m) { token = m[1]; history.replaceState(null, "", location.pathname + location.search); }
    if (/[?&]from=try(&|$)/.test(location.search)) { history.replaceState(null, "", location.pathname + location.hash); if (innerWidth <= 1180) root.scrollIntoView(); } }

  // --- the device's own word for its passkey ---
  const ua = navigator.userAgent || "", touch = navigator.maxTouchPoints > 1;
  const kind = /iPhone/.test(ua) ? "ios" : /Macintosh/.test(ua) && !touch ? "mac" : /Windows/.test(ua) ? "windows" : "other";

  // --- what the page shows: two lines and one button in the seal, the rest under it ---
  const el = (t, cls, ...kids) => { const e = document.createElement(t); if (cls) e.className = cls; e.append(...kids.filter((k) => k !== null && k !== undefined)); return e; };
  const link = (label, href, ext) => { const a = el("a", "", label); a.href = href; if (ext) { a.target = "_blank"; a.rel = "noopener"; } return a; };
  const press = (label, fn) => { const b = el("button", "", label); b.type = "button"; b.addEventListener("click", fn); return b; };
  const film = () => link(C.film, FILM, true), face = go.querySelector("svg");
  let onGo = null; go.addEventListener("click", () => { if (onGo) onGo(); });
  /** o: say (two lines; the notes may hold an element: the engine's own words), go [label, what it does; none: it is busy], face, quiet (an outline), note, links. */
  function show(state, o) {
    root.dataset.state = state;
    say.replaceChildren(...o.say.flatMap((l, i) => (i ? [" ", el("span", "", fill(l, V))] : [el("span", "", fill(l, V))])));
    onGo = o.go[1] || null; go.setAttribute("aria-disabled", String(!onGo)); go.classList.toggle("accent", !o.quiet);
    go.replaceChildren(...(o.face ? [face] : []), el("span", "", fill(o.go[0], V)));
    note.replaceChildren(...(o.note || []).filter(Boolean).map((l) => (typeof l === "string" ? el("p", "", fill(l, V)) : l)), ...(o.links && o.links.length ? [el("div", "d-links", ...o.links)] : []));
    const no = state === "refused"; sides.hidden = go2.hidden = !no;
    if (no || state === "cheating") { const t = euros(SIGNED.cents + 1); am.replaceChildren(t.slice(0, -1), el("u", "", t.slice(-1))); } else am.textContent = V.amount;
  }

  // --- the seal: from the engine's own hashes once there are any ---
  // The drawing (src/ui/plate.ts) reads root.seal and takes its place (told); until then, and where it cannot run, the still
  // for the state stands there. It is told; it never answers with anything but "my moment has come" (word).
  const seal = root.seal = { now: null, told: null, due: true, word: null };
  const signatures = () => (S.leg === "bound" ? "passkey,pq" : S.leg === "native" ? "pq-passkey" : "passkey");
  /** state: waiting, signing (the pen writes: approve() alone says it, once the engine has checked the signature), signed, refused. */
  function draw(state) {
    const o = { sha: (S.proposal && S.proposal.terms_sha256) || REST, state, asked: S.askedSha };
    o.signatures = state === "waiting" ? (step === "sign" && leg !== "bound" ? "passkey" : "passkey,pq") : signatures();
    sealBox.setAttribute("aria-label", C.seal[state === "signing" ? "signed" : state]); root.dataset.seal = state; root.dataset.keys = o.signatures; seal.now = o; if (seal.told) seal.told(o);
  }
  // "Signed" and "Refused" come with the drawing: the pen lifts, the halves part. At once where nothing is being drawn, and
  // never later than this, whatever the drawing does.
  let late = 0;
  function withDrawing(most, words) {
    clearTimeout(late); seal.word = null; if (!seal.told || seal.due) return words();
    const me = run, say = () => { clearTimeout(late); seal.word = null; if (me === run) words(); };
    seal.word = say; late = setTimeout(say, most);
  }
  function tell() { dispatchEvent(new CustomEvent(${JSON.stringify(DEMO_SIGNED_EVENT)}, { detail: S.settled ? { sha: S.proposal.terms_sha256, signatures: signatures(), account: String(terms.iban_last4 ?? ""), at: S.signedAt || null, proof: S.proof || null } : null })); }

  // --- the state, kept in this tab in the full demo's shape ---
  const KEY = "purser.try";
  let S = {}, step = "idle", run = 0, eng = null, terms = null, making = null, abort = null, proof = null, leg = "none", sent = false; // sent: a signature on this payment went out
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
  const forget = () => { S = {}; eng = terms = making = proof = null; leg = "none"; sent = false; PQ_WRAPS = null; try { sessionStorage.removeItem(KEY); } catch (e) {} };
  function idle() { step = "idle"; show("idle", { say: C.idle, go: [C.sign[kind], begin], face: true, note: [C.live] }); }

  // --- requests: the session renewed once on a 401 ---
  async function call(method, path, body) {
    const headers = {}; if (S.session) headers.authorization = "Bearer " + S.session; if (body !== undefined) headers["content-type"] = "application/json";
    const until = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(45000) : undefined;
    let r; try { r = await fetch(path, { method, headers, signal: until, body: body === undefined ? undefined : JSON.stringify(body) }); } catch (e) { return { status: 0, json: {} }; }
    let json = null; try { json = await r.json(); } catch (e) {}
    if (json === null && r.status < 300) return { status: 0, json: {} }; // cut short: no answer
    return { status: r.status, json: json && typeof json === "object" ? json : {} };
  }
  async function api(method, path, body) {
    const r = await call(method, path, body);
    if (r.status !== 401 || !S.visitor_token) return r;
    const n = await call("POST", "/v1/try/session", { tenant_id: S.tenant, visitor_token: S.visitor_token });
    if (n.status !== 200 || typeof n.json.session !== "string") return n.status === 200 ? r : n;
    S.session = n.json.session; S.expires_at = n.json.expires_at ?? null; save();
    return call(method, path, body);
  }
  class Stop extends Error { constructor(r) { super(r.json && (r.json.message || r.json.error) || "stop"); this.r = r; } }
  const need = (r, ok) => { if (!ok) throw new Stop(r); return r.json; };
  // Status 0 is no answer; a server's error says as little about what was done. And the engine's own words, as text.
  // Nor is an answer that leaves out what was asked for (k).
  const lost = (r, k) => r.status === 0 || r.status >= 500 || (r.status === 200 && typeof r.json[k] !== "string");
  const said = (r) => { const j = r.json || {}; return typeof j.message === "string" && j.message ? j.message : typeof j.error === "string" && /\\s/.test(j.error) ? j.error : ""; };
  const theirs = (words) => (words ? el("p", "", words) : null);
  const P = (id) => "/v1/engine/proposals/" + encodeURIComponent(id);


  // --- 1. Sign pressed: a test company, the invoice, its exact terms ---
  const preparing = (at) => show("prep", { say: C.steps[at], go: [C.preparing], note: [C.first] });
  async function begin() {
    if (step !== "idle") return;
    if (!(window.PublicKeyCredential && navigator.credentials)) { step = "nokey"; show("nokey", { say: C.noKeySay, go: [C.retry, reset], note: [C.noKey], links: [film()] }); return; }
    step = "prep"; const me = ++run;
    try {
      preparing("start");
      await start(); if (me !== run) return;
      preparing("read");
      const filed = await api("POST", "/v1/engine/samples/clean"), inv = need(filed, filed.status === 200 && filed.json.invoice && filed.json.invoice.id).invoice;
      if (me !== run) return;
      preparing("terms");
      const made = await api("POST", "/v1/engine/invoices/" + encodeURIComponent(inv.id) + "/pay"), p = need(made, made.status === 200 && made.json.proposal && made.json.proposal.id).proposal;
      const [t, e, k] = await Promise.all([api("GET", P(p.id) + "/terms"), api("GET", "/v1/engine"), api("POST", "/v1/engine/passkey/start")]);
      terms = need(t, t.status === 200 && t.json.terms).terms; eng = need(e, e.status === 200); making = k.status === 200 && k.json.user ? { at: Date.now(), json: k.json } : null;
      S.proposal = { id: p.id, challenge: p.challenge, terms_sha256: p.terms_sha256, invoice: inv.id }; S.screen = "approve"; save();
      if (me !== run) return;
      draw("waiting"); ready();
    } catch (e) { if (me === run) stopped(e); }
  }
  async function start() {
    const body = token ? { token } : {};
    let r = await call("POST", "/v1/try/start", body);
    if (r.status === 403 && r.json.code === "bot_check") {
      const c = await call("POST", "/v1/try/challenge", {});
      const n = c.status === 200 && c.json.required ? solveProof(c.json.challenge, c.json.difficulty) : null;
      r = await call("POST", "/v1/try/start", Object.assign({}, body, n ? { proof: { challenge: c.json.challenge, nonce: n.nonce } } : {}));
    }
    need(r, (r.status === 201 || r.status === 200) && typeof r.json.session === "string");
    S = { t0: Date.now(), passed: [], after: 0 };
    for (const k of ["tenant", "session", "visitor_token", "expires_at", "pool", "mode"]) S[k] = r.json[k] ?? null;
    if (S.tenant && S.tenant.id) S.tenant = S.tenant.id;
    save();
  }

  // --- 2. The passkey: made once, in its own press, so the browser sees the press ---
  const passkey = () => eng && eng.passkey && eng.passkey.credential_id;
  function ready(first, more) {
    if (!passkey()) { step = "make"; show("make", { say: first || C.makeSay, go: [C.make, make], face: true, note: [C.first, C.twice] }); return; }
    if (leg === "offer") { step = "leg"; show("leg", { say: first || C.legSay, go: [C.legGo, addLeg], face: true, note: [C.leg], links: [press(C.legSkip, () => { leg = "skipped"; ready(); })] }); return; }
    step = "sign"; V.iban = String(terms.iban_last4 ?? "");
    show("sign", { say: first || C.signSay, go: [C.sign[kind], sign], face: true, note: more ? more : leg === "bound" ? [C.both] : leg === "none" ? [C.noLeg] : [] }); draw("waiting");
  }
  const b64u = (buf) => { let s = ""; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""); };
  const bytes = (s) => { const n = String(s).replace(/-/g, "+").replace(/_/g, "/"); return Uint8Array.from(atob(n + "===".slice((n.length + 3) % 4)), (c) => c.charCodeAt(0)); };
  const credOf = (c, response) => Object.assign({ id: c.id, rawId: b64u(c.rawId), type: c.type, response, clientExtensionResults: noPrfResults(c.getClientExtensionResults()) }, c.authenticatorAttachment ? { authenticatorAttachment: c.authenticatorAttachment } : {});
  const signedOf = (c) => { const r = c.response; return credOf(c, Object.assign({ clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature) }, r.userHandle ? { userHandle: b64u(r.userHandle) } : {})); };
  // The post-quantum leg: the console's own helper (cloud/src/pqHybridUi.ts PQ_LEG_JS), given what it asks for.
  const fromB64u = bytes, CFG = { rpId: location.hostname }, Expired = Stop, engineStale = () => {}, t = (k) => k;
  const engineCall = async (path, o = {}) => { const r = await api(o.method || "GET", path, o.body); if (r.status < 200 || r.status > 299) { if (r.status === 0 || r.status === 410 || r.status >= 500) throw new Stop(r); throw new Error(r.json.message || r.json.error || "refused"); } return r.json; };
  ${PQ_LEG_JS}
  async function prompt(fn) {
    abort = new AbortController(); const t = setTimeout(() => abort.abort(), 120000), ac = abort;
    show("prompt", { say: C.waitSay, go: [C.cancel, () => ac.abort()], quiet: true });
    try { return await fn(ac.signal); } finally { clearTimeout(t); abort = null; }
  }
  async function make() {
    if (step !== "make") return; step = "making"; const me = run;
    try {
      // The start was asked for while the terms were written, so the prompt opens on the press; asked again when old.
      if (!making || Date.now() - making.at > 180000) { const k = await api("POST", "/v1/engine/passkey/start"); need(k, k.status === 200 && k.json.user); making = { at: Date.now(), json: k.json }; }
      const s = making.json; making = null; let made;
      try {
        made = await prompt((signal) => navigator.credentials.create({ signal, publicKey: { rp: { id: s.rp.id, name: s.rp.name }, user: { id: new TextEncoder().encode(s.user.id), name: s.user.name, displayName: s.user.displayName }, challenge: bytes(s.challenge),
          pubKeyCredParams: [-50, -49, -48, -7, -257].map((alg) => ({ type: "public-key", alg })), excludeCredentials: (s.exclude || []).map((id) => ({ type: "public-key", id: bytes(id) })),
          authenticatorSelection: { userVerification: "required", residentKey: "discouraged" }, attestation: "none", timeout: 120000, extensions: pqExt() } }));
      } catch (e) { if (me === run) ready(C.cancelledSay); return; }
      show("saving", { say: C.savingSay, go: [C.busy] });
      const r = made.response, f = await api("POST", "/v1/engine/passkey/finish", { code: s.code, credential: credOf(made, { clientDataJSON: b64u(r.clientDataJSON), attestationObject: b64u(r.attestationObject), transports: typeof r.getTransports === "function" ? r.getTransports() : [] }) });
      need(f, f.status === 200 && f.json.credential_id);
      eng = Object.assign({}, eng, { passkey: { credential_id: f.json.credential_id } });
      if (me !== run) return;
      // A device whose passkey is itself post-quantum (ML-DSA) signs with that; the engine binds no second key to it.
      const alg = typeof r.getPublicKeyAlgorithm === "function" ? r.getPublicKeyAlgorithm() : 0;
      leg = alg <= -48 && alg >= -50 ? "native" : prfReported(made) ? "offer" : "none";
      if (leg === "offer") { step = "leg"; return addLeg(true); }
      ready();
    } catch (e) { if (me === run) stopped(e); }
  }
  // The second key, bound to the passkey by one more confirmation. Asked for at once; a browser that wants a press of its
  // own for each prompt (Safari) refuses that, and then the button asks again. What cannot be bound is never claimed.
  async function addLeg(atOnce) {
    if (step !== "leg") return; step = "legging"; const me = run;
    show("prompt", { say: C.legSay, go: [C.busy], note: [C.leg] });
    try { await pqEnrol(); leg = "bound"; if (me === run) ready(); }
    catch (e) {
      if (me !== run) return;
      if (e instanceof Stop) { stopped(e); return; }
      if (e && e.message === "cs.pq.no_prf") leg = "none"; else if (!(e && e.name === "NotAllowedError")) leg = "skipped"; else leg = "offer";
      ready(leg === "offer" && atOnce !== true ? C.cancelledSay : undefined);
    }
  }

  // --- 3. The signature over the exact terms, then the payment ---
  async function sign() {
    if (step !== "sign") return; step = "signing"; const me = run; let c;
    try { c = await prompt((signal) => navigator.credentials.get({ signal, publicKey: { challenge: bytes(S.proposal.challenge), rpId: location.hostname, allowCredentials: [{ type: "public-key", id: bytes(passkey()) }], userVerification: "required", timeout: 120000, extensions: pqExt() } })); }
    catch (e) { if (me === run) ready(sent ? C.cancelledAgainSay : C.cancelledSay); return; }
    show("paying", { say: C.payingSay, go: [C.paying] });
    // One confirmation, both signatures: the passkey's and, where a second key is bound, that key's (approvalBody).
    let body; try { body = await approvalBody(c, { terms_sha256: S.proposal.terms_sha256, challenge: S.proposal.challenge }); } catch (e) { if (me === run) { if (sent && !(e instanceof Stop && gone(e.r))) ready(C.brokenAgainSay); else stopped(e); } return; }
    const at = new Date().toISOString(), before = sent; sent = true;
    await approve(me, before, await api("POST", P(S.proposal.id) + "/approve", body), body, at);
  }
  // From here a signature has been sent. No answer is not "nothing happened": the proposal is read back, and what it does
  // not say is not said here either.
  const gone = (r) => r.status === 410;
  // before: an earlier signature went without an answer. It may have been taken, and this one is then refused as already
  // approved: unless the proposal says so itself, what became of it is not known.
  async function approve(me, before, a, body, at) {
    let yes = !!a && a.status === 200 && a.json.status === "approved", t = null;
    if (!yes) { t = await api("GET", P(S.proposal.id) + "/terms"); yes = t.status === 200 && t.json.approved === true; }
    if (me !== run) return;
    if (yes) {
      // The engine verified the signature over the exact terms: only now is the seal engraved, while the payment is made.
      S.cred = body.credential; S.pq = body.pq ?? null; S.leg = body.pq ? "bound" : leg === "native" || leg === "skipped" ? leg : "none"; S.passed = ["sign"]; S.signedAt = at; save(); draw("signing");
      return pay(me, false);
    }
    if (gone(t) || (a && gone(a))) return stopped(new Stop({ status: 410, json: {} }));
    const read = t && t.status === 200 && typeof t.json.approved === "boolean";
    if (a && !lost(a, "status") && (read || !before)) { step = "error"; return show("error", { say: C.failedSay, go: [C.again, reset], note: [theirs(said(a)) || C.notTaken] }); }
    if (read) return ready(C.missedSay, [C.missed]);
    step = "error"; sealBox.setAttribute("aria-label", C.seal.unsure);
    show("error", { say: C.unsureSay, go: [C.look, () => { show("paying", { say: C.payingSay, go: [C.busy] }); approve(me, true, null, body, at); }], note: [C.unsure], links: [press(C.again, reset)] });
  }
  /** Signed: the payment, with these terms and this signature. Without an answer the same is asked once more: the engine
   *  answers paid_once when it had paid. before: an earlier ask went without an answer. */
  async function pay(me, before) {
    const ask = () => api("POST", P(S.proposal.id) + "/pay", withPq({ terms, credential: S.cred }));
    let y = await ask();
    if (lost(y, "outcome")) { before = true; await new Promise((ok) => setTimeout(ok, 1500)); y = await ask(); }
    if (me !== run) return;
    const o = y.status === 200 ? y.json.outcome : "";
    if (o === "paid" || o === "paid_once") {
      S.settled = y.json.settled ?? {}; S.awx = y.json.airwallex_payout ?? null; if (y.json.proof) S.proof = y.json.proof;
      S.terms = terms; S.screen = "books"; save(); return paid();
    }
    if (gone(y)) return stopped(new Stop(y));
    draw("signed"); // signed it is, whatever became of the payment
    const l = y.json.layers || {}, why = said(y) || (l.signature && l.signature.verified === false ? l.signature.reason : l.executor && l.executor.said) || "";
    step = "error";
    // A definite no to the only ask: signed, not paid. Anything else leaves open what the unanswered ask did.
    if (!before && (o === "refused" || o === "expired" || o === "not_signed" || (y.status >= 400 && y.status < 500))) return show("error", { say: C.notPaidSay, go: [C.again, reset], note: [theirs(String(why))] });
    show("error", { say: C.unseenSay, go: [C.look, () => { show("paying", { say: C.payingSay, go: [C.busy] }); pay(me, true); }], note: [theirs(String(why)), C.unseen], links: [press(C.again, reset)] });
  }
  const withPq = (b) => (S.pq ? Object.assign(b, { pq: S.pq }) : b);
  const signedWords = () => (S.leg === "bound" ? C.signedBoth : S.leg === "native" ? C.signedNative : C.signedAlone);
  // Paid at Airwallex only once its transfer is PAID there; until then the simulated bank paid and the sandbox was asked.
  // A transfer that failed, was cancelled or has no status yet is said as the bank answered it.
  const where = () => {
    if (!S.awx || S.awx.source !== "airwallex-sandbox") return C.paidTest;
    const at = S.awx.status;
    if (at === "PAID") return C.paidSandbox;
    const odd = at === "FAILED" ? C.sandboxFailed : at === "CANCELLED" ? C.sandboxCancelled : typeof at === "string" && at ? "" : C.sandboxNoStatus;
    return odd ? C.paidTest + " " + odd : C.sentSandbox;
  };
  /** more: what the one-cent check answered instead of a refusal. */
  function paid(quiet, more) {
    step = "paid"; draw("signed"); tell();
    withDrawing(6500, () => show("paid", { say: signedWords(), go: [C.cheat, cheat], note: more ? [where(), more] : [where(), ...(S.leg === "none" ? [C.noLegYet] : [])], links: [link(C.note, "#note"), ...(quiet ? [press(C.again, reset)] : [])] }));
  }

  // --- 4. One cent more, with the same signature ---
  async function cheat() {
    if (step !== "paid") return; step = "cheating"; const me = run;
    show("cheating", { say: C.tryingSay, go: [C.trying] });
    const r = await api("POST", P(S.proposal.id) + "/pay", withPq({ terms: Object.assign({}, terms, { amount: ((SIGNED.cents + 1) / 100).toFixed(2) }), credential: S.cred }));
    if (me !== run) return;
    if (r.status === 200 && r.json.outcome === "refused" && Number(r.json.transfers_after) === Number(r.json.transfers_before)) {
      proof = r.json.proof ?? null; S.refusedProof = proof; S.askedSha = r.json.sent_sha256; S.passed = ["sign", "refuse"]; save();
      return refused();
    }
    if (gone(r)) return stopped(new Stop(r));
    // The payment stands as it was; only the check is without its answer.
    paid(true, lost(r, "outcome") ? C.centLost : theirs(said(r)) || C.centOdd);
  }
  const saveFile = (o) => { const a = el("a"), u = URL.createObjectURL(new Blob([JSON.stringify(o, null, 2)], { type: "application/json" })); a.href = u; a.download = "purser-proof.json"; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10000); };
  function refused() {
    step = "refused"; draw("refused");
    withDrawing(3000, () => show("refused", { say: C.refusedSay, go: [C.again, reset], quiet: true, links: [...(proof ? [press(C.proof, () => saveFile(proof)), link(C.check, "/verify")] : []), link(C.books, FULL)] }));
  }

  // --- what can go wrong before the signature is sent, and a test company that is gone ---
  function stopped(e) {
    const r = e instanceof Stop ? e.r : { status: 0, json: {} }, j = r.json || {}, words = theirs(said(r));
    const failed = step, state = (s, note, act, links) => show("error", { say: s, go: [act, reset], note: [note], links }); step = "error";
    if (r.status === 410) state(C.goneSay, C.gone, C.again);
    else if (r.status === 429) state(C.limitedSay, words, C.retry, [film()]);
    else if (j.outcome === "paid_once") state(C.usedSay, C.used, C.again);
    else if (r.status === 409) state(C.failedSay, words || C.down, C.again);
    else if (failed === "prep" || r.status === 0 || r.status >= 500 || r.status === 404) state(C.downSay, r.status === 503 && words ? words : C.down, C.retry, [film()]);
    else state(C.failedSay, words || C.down, C.again, [film()]);
  }
  function reset() { run++; if (abort) abort.abort(); forget(); idle(); draw("waiting"); tell(); }

  // A payment already signed in this tab (a reload, Back): shown as it stands, not offered again.
  idle(); draw("waiting");
  try {
    const o = JSON.parse(sessionStorage.getItem(KEY) || "null");
    if (o && o.settled && o.cred && o.terms && o.proposal && o.terms.reference === SIGNED.no) { S = o; terms = o.terms; proof = o.refusedProof || null; if (proof && o.askedSha) { refused(); tell(); } else paid(true); }
  } catch (e) {}
  ${BOT_SOLVER_JS}
})();`;
