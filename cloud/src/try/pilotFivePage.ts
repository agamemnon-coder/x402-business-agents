// The pilot in 5 minutes' pages (21 Dec 2026; ./pilotFive.ts): /pilot, five steps with a side list (on a phone "Step 3 of
// 5: Your invoices"), and /pilot/r/<link>, a shared report, read-only and printable. The owner's design (21 Dec 2026):
// a row is a label and a plain line left with its value right, one solid button a screen, the accent only on what can be
// changed or signed, the refusal's red only for held or refused (always with an icon and words). The look is the site's
// shared layer (22 Dec 2026): its colours, typeface, buttons and focus ring (src/ui/siteLook.ts), its header and footer
// (src/redesign/ui.ts), its seal and note (src/ui/seal.ts). Only the layout of the steps is here.
//
// Words: a TRIAL (sandbox, test money, 7 days, erased; a real pilot runs under a written agreement: /business). "Would
// pay" wherever nothing was paid; a real IBAN is never paid; the signed one is a "test copy". Before any upload the page
// says who reads the invoices (Claude, by Anthropic in the United States, reads their text) and offers Purser's parser
// alone instead. The page's script talks to this deployment's routes and to the site's sign-in (/api/pilot-signin,
// /auth/pilot/<provider>/start?to=pilot) on the same host; it holds the trial's visitor token in sessionStorage only.
import { SAMPLE_SHA256, SIGNED } from "../../../src/redesign/homeDemo.js";
import { ICON_LINKS } from "../brand.js";
import { consoleCsp } from "../console.js";
import { MARKS } from "../consoleSignIn.js";
import { SITE_HEADER_CSS, SITE_ORIGIN, SITE_HEADER_LINKS } from "../siteHeader.js";
import { footer, header } from "../../../src/redesign/ui.js";
import { PORTAL_ORIGIN } from "../../../src/business/pilotRequest.js";
import { FOOTER_NAV_CSS } from "../../../src/ui/footerNav.js";
import { SITE_BASE_CSS, SITE_LAST_CSS, SITE_TOKENS, siteFontFace, tickCss } from "../../../src/ui/siteLook.js";
import { SIGN_JS } from "../tryPage.js";
import { KEY_STEP_JS } from "../keyStep.js";
import { PQ_HYBRID_JS, PQ_WORKER_PATH } from "../pqHybridUi.js";
import { ttDefaultJs } from "../../../src/ui/trustedTypes.js";
import { SEAL_CSS, SEAL_JS } from "../../../src/ui/seal.js";
import { PILOT_FIVE_DAYS, PILOT_FIVE_DOCUMENTS, PILOT_FIVE_LIMIT, PILOT_FIVE_READS } from "./pilotFiveCompany.js";
import { COPY_NL, NL_TRY_EXACT, NL_TRY_JS, NL_TRY_PATTERNS, nlText, STEPS_NL } from "./pilotFiveNl.js";
import { KEPT_WORDS, PILOT_FIVE_REPORT_DAYS, VERDICT_WORDS, type ReportBody } from "./pilotFive.js";

export const PILOT_PATH = "/pilot";
export const REPORT_PATH = /^\/pilot\/r\/([A-Za-z0-9_.-]{20,200})$/;
export const STEPS = ["Sign in", "Your limit", "Your invoices", "Sign one", "Report"] as const;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

/** The words the page says, in one place (the browser walk and the tests read them from here). */
export const COPY = {
  title: "Try Purser on your own invoices",
  lede: `A ${PILOT_FIVE_DAYS}-day trial in a sandbox. Test money only: nothing is ever paid to a real account, and everything is deleted after ${PILOT_FIVE_DAYS} days.`,
  whatIs: "What this is",
  whatIsLine: `A trial, not a pilot: a sandbox company of your own, no bank connection, no contract. Deleted after ${PILOT_FIVE_DAYS} days, or now if you ask.`,
  realPilot: "What a real pilot adds",
  realPilotLine: "Your own bank account in Airwallex's sandbox, your team, 30 days with us, under a written agreement.",
  signIn: "Sign in to start",
  signInLine: "We use your sign-in only to keep one trial per account. Purser keeps a keyed hash of your account's id at Google, Microsoft or GitHub, never your e-mail.",
  signinFailed: "That sign-in didn't finish. Please try again.",
  noProviders: "Sign-in isn't available here. Open purseragent.com/pilot.",
  closedLine: "For your own invoices you need a pilot key. Ask for one, and we send it to you.",
  closedKey: "I have a pilot key",
  closedDemo: "Try the live demo",
  askLine: "30 days, free, with test money",
  keyLine: "Make your passkey and start",
  demoLine: "No account. Sign one yourself",
  sceneInvoice: "Example invoice", sceneTotal: "Total", sceneDue: "Due", sceneRead: "Read", sceneChecked: "Checked", sceneSigned: "Face ID", scenePaid: "Paid",
  sceneSays: "An example: an invoice is read, checked, signed with Face ID and paid in test money.",
  limitHead: "Your limit",
  limitLine: "Purser's agents pay invoices up to this amount alone. Anything above waits for your Face ID.",
  limitOnce: "You set it once. Raising it later needs your Face ID, as in every Purser company.",
  company: "Company name",
  companyHint: "Shown on your report. Nothing else about you is.",
  readerHead: "Who reads your invoices",
  readerClaude: "Read with Claude",
  readerClaudeLine: `Claude, by Anthropic in the United States, reads each invoice's text to find the supplier, amount, due date and bank account. Up to ${PILOT_FIVE_READS} invoices, and the test copies you make of them.`,
  readerParser: "Read without AI",
  readerParserLine: "Purser's own parser reads the text. Nothing leaves Purser. It reads plain invoices well and holds what it can't read.",
  create: "Create my sandbox",
  exists: "You already have a trial running.",
  resume: "Continue it",
  invoicesHead: `Drop up to ${PILOT_FIVE_DOCUMENTS} invoices`,
  invoicesLine: `PDF, up to 15 MB each. They're deleted after ${PILOT_FIVE_DAYS} days.`,
  choose: "Choose PDFs",
  dropHere: "or drop them here",
  reading: "Reading the invoice",
  readingTime: "About 10 seconds",
  readNow: "Read just now",
  parserNote: "Read by Purser's parser: the checks ran as always. What the parser can't read, Purser holds for a person.",
  next: "Next: sign one",
  signHead: "Sign one with Face ID",
  signLine: "A real bank account is never paid in the sandbox. So Purser makes a test copy: the same amount, currency and due date, your invoice's number marked T-, to a test supplier with a test account.",
  pick: "Make a test copy",
  heldNoCopy: "Held invoices aren't signed: a person looks at them first.",
  noneAbove: "Everything you dropped is under your limit, so Purser would pay it alone. Drop one above your limit to sign it.",
  allHeld: "Purser holds everything you dropped for a person first, so there's nothing to sign yet. Drop one that isn't held to sign it.",
  noneToSign: "Nothing here needs your signature: Purser would pay what's under your limit alone, and what's held waits for a person first. Drop one above your limit to sign it.",
  setUp: "Set up Face ID",
  sign: "Sign with Face ID",
  signing: "Waiting for your Face ID",
  signedLine: "You signed exactly these terms.",
  signLineNow: "You sign exactly these terms.",
  // The copy asked for again after a reload: signed, not paid. The page no longer holds that signature, so it asks once more.
  signedBefore: "You signed these terms. Nothing is paid yet.",
  signedBeforeLine: "The page was closed before the payment. One more Face ID over the same terms pays them, once.",
  finish: "Finish with Face ID",
  cheat: "Now someone changes one cent",
  refused: "Refused. Nothing was paid.",
  notRefused: "The change wasn't refused as expected.",
  oneUnknown: "Purser couldn't confirm the one-cent test.",
  paid: "Paid in sandbox",
  paidOnce: "Already paid. Not paid again.",
  paidOnceLine: "These exact terms were paid once on the simulated bank, and are never paid twice.",
  notPaid: "Not paid",
  payUnknown: "Purser can't say yet if it was paid.",
  payUnknownLine: "Reload this page: it shows what the simulated bank recorded. It's never paid twice.",
  aloneOpen: "Approved within your limit. Not paid yet.",
  aloneOpenLine: "The simulated bank didn't finish this payment. It needs no Face ID from you.",
  late: "These terms are past their time, so nothing was paid. Make the test copy again to sign it.",
  copyStands: "This test copy can't be signed now.",
  paidLine: "Then your exact terms were paid on the simulated bank: test money.",
  signHow: "Your Face ID signs a fingerprint of exactly these terms. Where your device allows it, a post-quantum key (ML-DSA-87) signs the same fingerprint in the same tap.",
  pqMade: "Your passkey and a post-quantum key are set up on this device. Both sign every approval.",
  pqNone: "This device's passkey can't hold a post-quantum key, so your passkey signs alone.",
  signedBoth: "You signed exactly these terms with your passkey and a post-quantum key.",
  signedPasskey: "You signed exactly these terms with your passkey (no post-quantum key on this device).",
  likedIt: "Liked it? A real pilot runs on your own sandbox account at Airwallex, with your team, for 30 days, under a written agreement.",
  askPilot: "Ask for a pilot",
  aloneLine: "This test copy is under your limit, so the agent paid it alone on the simulated bank: test money, no Face ID needed.",
  toReport: "See your report",
  reportHead: "What Purser would have done",
  share: "Copy link for your CFO",
  copied: "Link copied",
  linkEnds: `The link works until your trial is deleted, after ${PILOT_FIVE_DAYS} days or when you delete it.`,
  print: "Print",
  dataHead: "Your data",
  deleteNow: "Delete now",
  deleted: "Your trial is deleted. Thank you for trying Purser.",
  // Re-review, 22 Dec 2026: "Delete now" when its data is kept (./pilotFive.ts KEPT_WORDS, the same keys): a legal hold, a
  // hold that could not be checked, or either landing after the engine's part was already erased.
  keptHead: { legal_hold: "Your trial is closed. Its data is kept because of a legal hold.", hold_unreadable: "Your trial is closed. Its data is kept for now.", legal_hold_after_wipe: "Your trial is closed. Part of its data is kept because of a legal hold.", hold_unreadable_after_wipe: "Your trial is closed. Part of its data is kept for now." },
  kept: KEPT_WORDS,
  deleteSure: "Delete everything now? Your PDFs, the results and the report link.",
  sandbox: "Purser. Sandbox and test money only.",
  // On the note, in place of "check it with its proof file": the trial gives no proof file (22 Dec 2026).
  noteCheck: "Its full fingerprint is in the words under this note.",
} as const;

/**
 * What the page says when there is nothing to sign (a key of COPY), or null when there is something to sign or signed.
 * Plain script inside: the page embeds these three functions' own source (as ./amount.ts AMOUNT_JS).
 */
export function nothingToSign(verdicts: string[]): "noneAbove" | "allHeld" | "noneToSign" | null {
  if (!verdicts.length || verdicts.includes("needs_you") || verdicts.includes("signed") || verdicts.includes("paid_sandbox")) return null;
  if (!verdicts.includes("held")) return "noneAbove";
  return verdicts.includes("would_pay") ? "noneToSign" : "allHeld";
}
/**
 * What the pay route's answer means: its status, its outcome, and whether the trial's own record says the copy is paid.
 * No answer (0) or an error page (5xx) is "unknown", never "not paid" and never "paid", unless that record says paid.
 * A failed payment is "not paid" only when the bank holds nothing open for it (settled.transfer_status, null: never sent).
 */
export function payResult(status: number, outcome: string | undefined, recordedPaid: boolean, settled?: { transfer_status?: string | null } | null): "paid" | "paid_once" | "not_paid" | "unknown" {
  if (status === 200 && outcome === "paid") return "paid";
  if (status === 200 && outcome === "paid_once") return "paid_once";
  if (recordedPaid) return "paid";
  if (status === 200 && outcome === "failed") {
    const t = settled ? settled.transfer_status : undefined;
    return t === null || t === "FAILED" || t === "CANCELLED" ? "not_paid" : "unknown";
  }
  return status === 0 || status >= 500 ? "unknown" : "not_paid";
}
/**
 * What the pay route's answer to the one-cent change means. "late": the terms ran out first, so the change was refused and
 * the signed terms are not paid either. "not_refused" only for an answer that let it through; anything else is "unknown".
 */
export function oneCentResult(status: number, outcome: string | undefined): "refused" | "late" | "not_refused" | "unknown" {
  if (status !== 200) return "unknown";
  if (outcome === "refused") return "refused";
  if (outcome === "expired") return "late";
  return outcome === "paid" || outcome === "paid_once" || outcome === "failed" ? "not_refused" : "unknown";
}
const STEP_JS = `const nothingToSign=${nothingToSign.toString()};const payResult=${payResult.toString()};const oneCentResult=${oneCentResult.toString()};`;

export const PILOT_CSS = `${siteFontFace("/")}
${SITE_TOKENS}
${SITE_BASE_CSS}
:root{--face:var(--font);--thumb:var(--text)}
*{box-sizing:border-box}a{color:inherit}h1,h2,h3,p{margin:0}
.pilot h1{font-size:50px;line-height:1.02;max-width:14em}
/* The payment's seal (src/ui/seal.ts): drawn into this slot from the exact terms' SHA-256; the
   page writes only the slot and its words. */
.seal-slot{width:96px;height:96px;flex:none}.row>div.seal-slot:first-child{flex:0 0 96px}.row>.seal-slot+div{flex:1;min-width:0}
.m{color:var(--muted)}.s{font-size:15px}.w,footer.foot>.wrap{max-width:1200px;margin:0 auto;padding:0 32px}
.b{font:640 16px/1 var(--font);min-height:46px;padding:0 20px;border-radius:12px;border:0;box-shadow:inset 0 0 0 1.5px currentColor;background:none;color:var(--text);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:9px;text-decoration:none;white-space:nowrap}.b.p{background:var(--btn-bg);color:var(--btn-ink);box-shadow:none}.b.big{min-height:54px;padding:0 26px;font-size:17px}.b:disabled{opacity:.55;cursor:default}
/* The payment note (the site's seal-and-note module draws it into this slot); until then its words, plainly. */
.note-card{padding:18px 18px 0}.note-card>.x{margin:18px -18px 0}.note-card .purser-note{width:100%}.note-card details{margin-top:12px;font-size:14px;color:var(--muted)}.note-card summary{cursor:pointer;width:fit-content}.note-card dl{margin:10px 0 0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 18px}.note-card dt{color:var(--muted)}.note-card dd{margin:0;color:var(--text);overflow-wrap:anywhere}
h1:focus,input[type=range]:focus{outline:none}input[type=range]:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 3px var(--bg),0 0 0 5px var(--accent)}input[type=range]:focus-visible::-moz-range-thumb{box-shadow:0 0 0 3px var(--bg),0 0 0 5px var(--accent)}
@media(pointer:coarse){.drop-hint{display:none}}
.card{overflow:hidden}details.fp{margin-top:4px;font-size:14px;color:var(--muted)}details.fp summary{cursor:pointer;width:fit-content}.lab{color:var(--muted);font-size:14px;margin:24px 4px 8px;display:flex;justify-content:space-between;gap:12px}
.row{display:flex;gap:20px;align-items:center;padding:18px 22px;min-height:76px}.row+.row,.row+.x,.x+.row,.x+.x{border-top:1px solid var(--line)}.row>div:first-child{flex:1;min-width:0}.row b{font-weight:600;display:block;overflow-wrap:anywhere}.row .s,.opt .s,.x .s{display:block;line-height:1.45}
.amt{font-weight:600;font-size:17px;white-space:nowrap}.st{min-width:150px;display:flex;justify-content:flex-end;font-size:14px;color:var(--muted);white-space:nowrap;align-items:center;gap:7px}.st.w1{color:var(--warn)}
.ic{width:17px;height:17px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}
.lim{display:grid;grid-template-columns:1fr auto;gap:4px 20px;padding:20px 22px}.lim output{font-size:24px;font-weight:600;letter-spacing:-.02em}.lim input{grid-column:1/-1;margin:14px 0 2px}
input[type=range]{appearance:none;-webkit-appearance:none;width:100%;height:28px;background:none;cursor:pointer}input[type=range]::-webkit-slider-runnable-track{height:6px;border-radius:3px;background:linear-gradient(90deg,var(--accent) var(--f,10%),var(--track) var(--f,10%))}input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:26px;height:26px;margin-top:-10px;border-radius:50%;background:var(--thumb);border:1px solid var(--line)}
input[type=range]::-moz-range-track{height:6px;border-radius:3px;background:var(--track)}input[type=range]::-moz-range-progress{height:6px;border-radius:3px;background:var(--accent)}input[type=range]::-moz-range-thumb{width:26px;height:26px;border-radius:50%;background:var(--thumb);border:1px solid var(--line)}
input[type=text]{font:400 16px/1.4 var(--face);width:100%;min-height:44px;padding:10px 14px;border-radius:12px;border:1px solid var(--line);background:var(--bg);color:var(--text)}
label.opt{display:flex;gap:14px;align-items:flex-start;padding:18px 22px;cursor:pointer}label.opt+label.opt{border-top:1px solid var(--line)}label.opt input{margin:4px 0 0;width:18px;height:18px;accent-color:var(--accent);flex:none}label.opt b{font-weight:600;display:block}
label.tick{display:flex;gap:12px;align-items:flex-start;margin:18px 4px 0;font-size:14px;color:var(--muted)}${tickCss("label.tick input","--bg")}label.tick input{margin:1px 0 0;flex:none}
.x{padding:18px 22px;background:color-mix(in srgb,var(--raise) 45%,transparent);display:flex;gap:18px;align-items:center;justify-content:space-between}.x b{font-weight:600}.x>div:not(.seal-slot){flex:1;min-width:0}.x.w1 b{color:var(--warn)}
.pilot{display:grid;grid-template-columns:250px minmax(0,1fr);gap:56px;padding:36px 0 90px;min-height:70vh}
.side button{display:flex;width:100%;gap:12px;align-items:center;height:48px;padding:0 14px;border-radius:12px;border:0;background:none;font:400 16px var(--face);color:var(--muted);text-align:left;cursor:default}.side button.on{background:var(--raise);color:var(--text);font-weight:600}.side button.done{color:var(--text);cursor:pointer}.side .n{width:20px;text-align:center;font-size:14px;display:inline-flex;justify-content:center}.side p{display:none}
.pt{display:flex;justify-content:space-between;align-items:end;margin-bottom:22px;gap:20px}.pt p{margin-top:12px;max-width:38em}
.sum{display:grid;grid-template-columns:repeat(3,1fr)}.sum div{padding:22px}.sum div+div{border-left:1px solid var(--line)}.sum b{display:block;font-size:26px;letter-spacing:-.02em;font-weight:600}
.drop{border-style:dashed;padding:34px;text-align:center;position:relative}.drop.over{border-color:var(--accent)}.drop input{position:absolute;inset:0;opacity:0;cursor:pointer;width:100%}
.acts{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:22px}.acts:has(.pv){flex-direction:column;align-items:stretch;max-width:400px}.pv{gap:12px;flex:none;min-height:54px;justify-content:flex-start;padding:0 22px}.pv svg{flex:none;width:20px;height:20px}.note{margin-top:12px;font-size:14px;color:var(--muted)}.note.w1{color:var(--warn)}
.lang{display:flex;justify-content:flex-end;margin:0;padding-top:14px;font-size:14px;color:var(--muted)}.lang a{display:inline-flex;align-items:center;min-height:44px;padding:0 4px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
/* The first step: the words and the way in on one side, one invoice going through on the other. */
.pilot.shut{grid-template-columns:minmax(0,1fr);padding:8px 0 64px;align-items:center;min-height:0}.shut .side{display:none}
.first{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:40px;align-items:center}.shut .first{gap:72px;min-height:520px}.first .pt{margin-bottom:28px}.first .pt p{font-size:18px;line-height:1.5}.shut .pt h1{font-size:60px;max-width:9em}.pilot:not(.shut) .first h1{font-size:38px}
.ways{display:grid;gap:10px;max-width:480px}.way{display:grid;grid-template-columns:44px minmax(0,1fr) 20px;gap:16px;align-items:center;min-height:78px;padding:14px 20px 14px 16px;border:1px solid var(--line);border-radius:14px;background:var(--card);color:var(--text);text-decoration:none}
.way b{display:block;font-size:17px;font-weight:680}.way span>span{color:var(--muted);font-size:15px}.wi{display:grid;place-items:center;width:44px;height:44px;border-radius:11px;background:var(--raise)}.wi .ic{width:21px;height:21px}.way>.ic{transition:transform .2s var(--ease)}.way:hover{border-color:var(--muted)}.way:hover>.ic{transform:translateX(4px)}
.way.p{background:var(--text);border-color:var(--text);color:var(--bg)}.way.p span>span{color:inherit;opacity:.82}.way.p .wi{background:color-mix(in srgb,var(--bg) 16%,transparent)}
.scene{--rx:0;--ry:0;position:relative;margin:0;perspective:1400px}
.sc-room{position:relative;height:500px;transform-style:preserve-3d;transform:rotateX(calc(8deg - var(--ry)*5deg)) rotateY(calc(-14deg + var(--rx)*8deg));transition:transform .5s var(--ease)}
.sc-paper,.sc-card{position:absolute;border:1px solid var(--line);border-radius:16px;background:var(--card);box-shadow:0 40px 60px -40px rgba(4,14,24,.6)}
.sc-paper{left:0;top:0;width:76%;padding:26px 26px 24px;transform:translateZ(-110px) rotateZ(-3deg)}.sc-top{display:flex;flex-direction:column-reverse;gap:2px}.sc-top b{font-size:18px;font-weight:700}.sc-top span{color:var(--muted);font-size:15px}
.sc-lines{display:grid;gap:12px;margin:26px 0 30px}.sc-lines i{height:8px;border-radius:4px;background:var(--raise)}.sc-lines i:nth-child(2){width:82%}.sc-lines i:nth-child(3){width:58%}
.sc-paper dl{margin:0;padding-top:16px;border-top:1px solid var(--line);display:flex;justify-content:space-between}.sc-paper dl>div+div{text-align:right}.sc-paper dt{font-size:14px;color:var(--muted)}.sc-paper dd{margin:0;font-weight:640;font-size:16px}.sc-paper dd.big{font-size:24px;font-weight:700;letter-spacing:-.02em}
.sc-card{right:0;bottom:0;width:80%;padding:24px;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:22px;align-items:center;transform:translateZ(0)}.sc-seal{position:relative;aspect-ratio:1;width:100%}
.sc-card ol{list-style:none;margin:0;padding:0;display:grid;gap:18px}.sc-card li{display:grid;grid-template-columns:26px minmax(0,1fr);gap:12px;align-items:center;font-size:17px;font-weight:600;line-height:1.25;color:var(--muted);transition:color .4s}
.sc-card li .ic{width:26px;height:26px;padding:4px;border-radius:50%;border:1.5px solid var(--line);color:transparent;transition:background-color .4s,color .4s,border-color .4s}.sc-card li.on{color:var(--text)}.sc-card li.on .ic{background:var(--accent);border-color:var(--accent);color:var(--bg)}
@media(max-width:1080px){.pilot:not(.shut) .first{grid-template-columns:minmax(0,1fr)}.shut .first{gap:40px}.shut .pt h1{font-size:46px}.sc-card{width:84%}}
@media(max-width:860px){.shut .first{grid-template-columns:minmax(0,1fr);min-height:0}.ways{max-width:none}.scene{max-width:480px}.sc-room{height:auto;display:grid;transform:none}.sc-paper,.sc-card{position:relative;width:100%;transform:none}.sc-paper{width:90%}.sc-card{justify-self:end;width:94%;margin-top:-18px;padding:18px;gap:16px}}
.pilot:not(.shut) .sc-room{height:520px}.pilot:not(.shut) .sc-paper b{font-size:16px}.pilot:not(.shut) .sc-card{width:88%}@media(max-width:860px){.pilot .first .sc-room{height:auto}}
@media (prefers-reduced-motion:reduce){.sc-room,.way>.ic,.sc-card li,.sc-card li .ic{transition:none}}
@media (prefers-reduced-motion:no-preference){.row{transition:background-color .18s}}
@media(max-width:760px){.w,footer.foot>.wrap{padding:0 18px}.pilot h1,.shut .pt h1,.pilot:not(.shut) .first h1{font-size:36px}.pilot.shut{padding:4px 0 56px}.pilot{grid-template-columns:minmax(0,1fr);gap:16px;padding-top:12px}.side button{display:none}.side p{display:block;color:var(--muted);font-size:14px}
.row{padding:16px;gap:8px 12px;flex-wrap:wrap}.row>div:first-child{flex:1 1 55%}.row>.seal-slot+div{flex:1 1 60%}.st{width:100%;justify-content:flex-start;min-width:0}.lim{padding:16px}.x{padding:16px;flex-direction:column;align-items:stretch}.x .b{justify-content:center}.sum b{font-size:19px}.sum div{padding:16px 12px}.pt{flex-direction:column;align-items:flex-start}.acts .b{flex:1 1 auto}}
@media print{header.top,footer.foot,.side,.acts,.lang,.noprint{display:none!important}.pilot{display:block;padding:0}:root:root:root{--bg:#fff;--card:#fff;--raise:#fff;--line:#ccc;--text:#000;--muted:#333;color-scheme:light}}
`;

const site = (p: string) => `${SITE_ORIGIN}${p}`;
// The site's own header (src/redesign/ui.ts header, the shared layer): the same links and main button as every page.
const HEADER = { en: header(null, SITE_HEADER_LINKS), nl: header(null, SITE_HEADER_LINKS, "nl") } as const;
// The site's own footer too, its links absolute as the header's are (this page is also served on purser-try's address).
const footerIn = (nl: boolean) => { const c = nl ? COPY_NL : COPY; return footer(nl ? "Wat deze pagina toont zijn de antwoorden van je eigen testomgeving." : "What this page shows are your own sandbox's answers.",
  [c.lede, c.signLine, nl ? "De handtekening is echt: de passkey van je eigen apparaat zet hem. De bank die de testkopie betaalt is nagebootst." : "The signature is real: your device's own passkey makes it. The bank that pays the test copy is simulated."], [], "", c.sandbox, nl ? "nl" : "en").replace(/href="\//g, `href="${SITE_ORIGIN}/`); };
const FOOTER = { en: footerIn(false), nl: footerIn(true) } as const;
export type TrialLang = keyof typeof FOOTER;
/** The page's other language, one tap away, at its top. */
const otherLanguage = (path: string, lang: TrialLang) => `<p class="lang">${lang === "nl" ? `<a href="${path}" lang="en" hreflang="en">English</a>` : `<a href="${path}?lang=nl" lang="nl" hreflang="nl">Nederlands</a>`}</p>`;

const I = {
  ok: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>',
  hold: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8v5M12 16.5v.01"/><circle cx="12" cy="12" r="9"/></svg>',
  face: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1M15 9v1M9 15c1.7 1.3 4.3 1.3 6 0"/></svg>',
};

/** The same icons as node specs for the page's script. */
const I_NODES = {
  ok: [["path", { d: "m5 12 5 5L20 7" }]],
  hold: [["path", { d: "M12 8v5M12 16.5v.01" }], ["circle", { cx: "12", cy: "12", r: "9" }]],
  go: [["path", { d: "M5 12h14M13 6l6 6-6 6" }]],
  send: [["path", { d: "M3 6h18v12H3zM3 7l9 7 9-7" }]],
  key: [["circle", { cx: "8", cy: "15", r: "4" }], ["path", { d: "m11 12 8-8M16 7l3 3M19 4l2 2" }]],
  play: [["path", { d: "M7 4.5v15l12-7.5z" }]],
  face: [["path", { d: "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1M15 9v1M9 15c1.7 1.3 4.3 1.3 6 0" }]],
} as const;

/** The page's script: the five steps, drawn from the routes' answers. Every answer's text goes in as text, never markup. */
const SCRIPT = String.raw`
__SIGN__
__STEP__
const C=__COPY__,CFG=__CFG__,I=__ICONS__,NL=CFG.nl;
// The page's own short words and the server's sentences in the reader's language (./pilotFiveNl.ts): what is not there
// stays as it came. {n} is filled in after.
__NLX__
const X=(s,v)=>{let o=NL?nlx(s):s;for(const k in v||{})o=o.replace('{'+k+'}',()=>String(v[k]));return o};
const LOC=NL?'nl-NL':'en-US',DAYS=NL?'nl-NL':'en-GB',CUR={EUR:NL?'€\u00a0':'€',USD:NL?'$\u00a0':'$'};
const {fromB64u,b64u}=signKit;
__FACTS__
// Face ID and a post-quantum key (the console's own helper, ./pqHybridUi.ts, unchanged): the passkey (ES256, as the
// owner set it: the device's passkey and an ML-DSA-87 leg beside it, not an ML-DSA passkey) asks for its PRF
// output in each ceremony; a dedicated worker holds the ML-DSA-87 key wrapped under it and signs the same challenge.
// What the helper needs of its page: the engine's call (its JSON, or an Error with the refusal's code), its words.
class Expired extends Error{}
const T=__PQWORDS__;const t=(k)=>T[k]||k;const engineStale=()=>{};
async function engineCall(path,o){const r=await api((o&&o.method)||'GET',path,o&&o.body);if(r.status>=200&&r.status<300)return r.json;const e=new Error(words(r.json,'That didn\'t work.'));e.code=r.json.code;e.body=r.json;throw e}
__PQ__
// What a passkey made or signed, as the engine reads it; never the PRF output (noPrfResults keeps prf.enabled only).
const credOf=(c,response)=>Object.assign({id:c.id,rawId:b64u(c.rawId),type:c.type,response,clientExtensionResults:noPrfResults(c.getClientExtensionResults())},c.authenticatorAttachment?{authenticatorAttachment:c.authenticatorAttachment}:{});
const registrationOf=(c)=>{const r=c.response;return credOf(c,{clientDataJSON:b64u(r.clientDataJSON),attestationObject:b64u(r.attestationObject),transports:typeof r.getTransports==='function'?r.getTransports():[]})};
const signedOf=(c)=>{const r=c.response;return credOf(c,Object.assign({clientDataJSON:b64u(r.clientDataJSON),authenticatorData:b64u(r.authenticatorData),signature:b64u(r.signature)},r.userHandle?{userHandle:b64u(r.userHandle)}:{}))};
const $=(s)=>document.querySelector(s);
const el=(tag,cls,kids)=>{const n=document.createElement(tag);if(cls)n.className=cls;for(const k of [].concat(kids==null?[]:kids)){if(k==null)continue;n.append(typeof k==='string'?document.createTextNode(k):k)}return n};
// Icons built as SVG nodes (the page's Trusted Types policy allows no HTML from strings).
const icon=(k)=>{const NS='http://www.w3.org/2000/svg',svg=document.createElementNS(NS,'svg');svg.setAttribute('class','ic');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  for(const [tag,attrs] of I[k]){const n=document.createElementNS(NS,tag);for(const [a,v] of Object.entries(attrs))n.setAttribute(a,v);svg.append(n)}return svg};
const btn=(cls,text,fn,ic)=>{const b=el('button','b '+cls,ic?[icon(ic),text]:text);b.type='button';if(fn)b.addEventListener('click',fn);return b};
const money=(cur,amt)=>{if(!amt)return X('Total not read');const n=Number(amt);if(!isFinite(n))return cur+' '+amt;const s=n.toLocaleString(LOC,{minimumFractionDigits:2,maximumFractionDigits:2});return CUR[cur]?CUR[cur]+s:cur+' '+s};
const eur0=(c)=>CUR.EUR+(c/100).toLocaleString(LOC,{minimumFractionDigits:c%100?2:0});
const day=(iso)=>{if(!iso)return '';const d=new Date(String(iso).length===10?iso+'T00:00:00Z':iso);return isNaN(d)?'':d.toLocaleDateString(DAYS,{day:'numeric',month:'long',timeZone:'UTC'})};
const KEY='purser.trial',PKEY='purser.trial-profile';
const read=(k)=>{try{return JSON.parse(sessionStorage.getItem(k)||'null')}catch(e){return null}};
const write=(k,v)=>{try{v===null?sessionStorage.removeItem(k):sessionStorage.setItem(k,JSON.stringify(v))}catch(e){}};
let S=read(KEY)||{},P=read(PKEY),view=null,state=null,busy=false,providers=null,failed=/[?&]signin=failed(?:&|$)/.test(location.search);
const main=$('#step'),side=$('#side'),say=$('#say');
const tell=(t)=>{say.textContent=t};

async function call(method,path,body){
  const h={'accept':'application/json'};if(S.session)h.authorization='Bearer '+S.session;if(body!==undefined)h['content-type']='application/json';
  let r;try{r=await fetch(path,{method,headers:h,credentials:'same-origin',body:body===undefined?undefined:JSON.stringify(body)})}catch(e){return {status:0,json:{message:'The network did not answer. Please try again.'}}}
  let j={};try{j=await r.json()}catch(e){}return {status:r.status,json:j||{}};
}
async function api(method,path,body){
  let r=await call(method,path,body);
  if(r.status===401&&S.tenant&&S.visitor_token){const n=await call('POST','/v1/try/session',{tenant_id:S.tenant,visitor_token:S.visitor_token});
    if(n.status===200){S.session=n.json.session;write(KEY,S);r=await call(method,path,body)}else if(n.status===410||n.status===401){gone();}}
  if(r.status===410)gone();
  return r;
}
const words=(j,fb)=>X(j&&typeof j.message==='string'&&j.message?j.message:j&&typeof j.error==='string'&&j.error?j.error:fb);
function gone(){S={};write(KEY,null);write(PKEY,null)}

function drawSide(k){
  side.replaceChildren(el('p','',X('Step {n} of 5: ',{n:k+1})+CFG.steps[k]));
  CFG.steps.forEach((s,i)=>{const done=i<k&&i>=1&&!!S.tenant,b=el('button',i===k?'on':i<k?'done':'',[el('span','n',i<k?icon('ok'):String(i+1)),s]);b.type='button';
    if(i===k)b.setAttribute('aria-current','step');
    if(done||(i>2&&S.tenant&&state&&state.invoices.length)){b.className=i===k?'on':'done';b.addEventListener('click',()=>go(i))}else b.disabled=i!==k;
    side.append(b)});
}
// The payment's seal (the site's seal module draws it): a named slot with the exact terms' SHA-256, the signatures it
// really carried and its state; the state is always in words beside it.
function sealSlot(sha,state,sigs,asked){const d=el('div','seal-slot');d.dataset.purserSeal='payment';d.dataset.termsSha256=sha;d.dataset.state=state;d.dataset.signatures=sigs;if(asked)d.dataset.askedSha256=asked;d.setAttribute('role','img');d.setAttribute('aria-label',X(state==='refused'?'Seal: the change does not match what you signed':'Seal of the exact terms you signed'));return d}
// The payment note: the reward of the five minutes. The site's module draws the note and its seal into this slot from
// the data it carries (src/ui/seal.ts); with the same facts as plain words under it.
const atWords=(iso)=>{const d=new Date(iso);return isNaN(d)?'':d.toLocaleString(DAYS,{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'})+' UTC'};
function noteCard(n){const card=el('div','card note-card'),paper=el('div','purser-note');paper.dataset.purserNote='payment';
  const ask=el('a','b p',C.askPilot);ask.href=CFG.site+'/business#pilot';
  const row=(k,v)=>[el('dt','',X(k)),el('dd','',v)];
  card.append(paper,el('details','',[el('summary','',X('The note in words')),el('dl','',[].concat(row('Amount',money(n.currency,n.amount)),row('Payee',n.payee),row('Invoice',n.invoice),n.account?row('Account',X('ending {n}',{n:n.account})):[],row('Signed with',X(n.sigs==='passkey,pq'?'Your passkey and a post-quantum key':'Your passkey')),n.at?row('Signed',atWords(n.at)):[],row('Fingerprint',n.sha),row('Money',X('Sandbox. Test money, not legal tender.'))))]),
    el('div','x',[el('div','',[el('b','',C.askPilot),el('div','m s',C.likedIt)]),ask]));
  // The site's module draws the note (src/ui/seal.ts): what a proof file shows, always marked test money.
  try{PurserSeal.note(paper,{sha:n.sha,signatures:n.sigs,amount:money(n.currency,n.amount),payee:n.payee,invoice:n.invoice,...(n.account?{account:n.account}:{}),at:atWords(n.at),check:C.noteCheck})}catch(e){paper.remove()}
  return card}
// The engine's own word on which signatures a paid test copy carried (pq_leg.signed for that payment), never the page's.
const sigsOf=(sg)=>sg&&sg.signatures==='passkey_and_pq'?'passkey,pq':'passkey';
function head(h,p,extra){const d=el('div','pt',[el('div','',[el('h1','',h),p?el('p','m',p):null])]);if(extra)d.append(extra);return d}
function note(t,warn){return el('p','note'+(warn?' w1':''),t)}

async function go(k){view=k;drawSide(k);main.replaceChildren();
  if(k>=2&&S.tenant){const r=await api('GET','/v1/pilot/state');if(r.status===200)state=r.json;else if(!S.tenant){return go(0)}}
  drawSide(k);
  [step1,step2,step3,step4,step5][k]();
  const h=main.querySelector('h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}
}

// The picture beside the first step: one sample invoice (the site's own, src/redesign/homeDemo.ts) that is read, checked,
// signed and paid, in relief. An example, and called one: it asks no server and signs nothing. It plays once, in four
// seconds; for someone who asked for less motion it stands finished.
let sceneRun=0,sceneSeal=null;
function scene(){
  const E=CFG.example,ring=el('div','sc-seal'),step=(w)=>el('li','',[icon('ok'),w]);
  const paper=el('div','sc-paper',[el('div','sc-top',[el('b','',E.payee),el('span','',C.sceneInvoice)]),el('div','sc-lines',[el('i'),el('i'),el('i')]),el('dl','',[el('div','',[el('dt','',C.sceneDue),el('dd','',E.due)]),el('div','',[el('dt','',C.sceneTotal),el('dd','big',E.amount)])])]);
  const f=el('figure','scene',[el('div','sc-room',[paper,el('div','sc-card',[ring,el('ol','',[step(C.sceneRead),step(C.sceneChecked),step(C.sceneSigned),step(C.scenePaid)])])])]);
  f.setAttribute('role','img');f.setAttribute('aria-label',C.sceneSays);return f}
function runScene(){
  const f=main.querySelector('.scene'),run=++sceneRun;if(!f)return;const li=[...f.querySelectorAll('li')],still=matchMedia('(prefers-reduced-motion: reduce)').matches,o={sha:CFG.example.sha,signatures:'passkey'};
  try{sceneSeal=PurserSeal.seal(f.querySelector('.sc-seal'),{...o,state:still?'signed':'waiting'})}catch(e){sceneSeal=null}
  li.forEach((x,i)=>{const on=()=>{if(run!==sceneRun||!f.isConnected)return;x.className='on';if(i===2&&!still&&sceneSeal)sceneSeal.print({...o,state:'signed'})};if(still)on();else setTimeout(on,700+i*800+(i>2?700:0))});
  // The papers turn a little toward the pointer: only with a mouse, and never for someone who asked for less motion.
  if(!still&&matchMedia('(hover: hover)').matches)f.addEventListener('pointermove',(e)=>{const b=f.getBoundingClientRect();f.style.setProperty('--rx',((e.clientX-b.left)/b.width-.5).toFixed(3));f.style.setProperty('--ry',((e.clientY-b.top)/b.height-.5).toFixed(3))});
}

// 1. Sign in.
// Nobody signs in for nothing: while the trial is closed (its switch, or its ticket secret) the page says so instead.
function step1(){
  const words=el('div','',[head(C.title,CFG.open?C.lede:C.closedLine)]),acts=el('div','acts');if(CFG.open)acts.style.marginTop='0';
  main.append(el('div','first',[words,scene()]));runScene();
  if(!CFG.open){side.replaceChildren();
    const way=(ic,h,p,to,cls)=>{const a=el('a','way'+cls,[el('span','wi',icon(ic)),el('span','',[el('b','',h),el('span','',p)]),icon('go')]);a.href=to;return a};
    words.append(el('div','ways',[way('send',C.askPilot,C.askLine,CFG.site+'/business#pilot',' p'),way('key',C.closedKey,C.keyLine,CFG.cloud+'/#/start',''),way('play',C.closedDemo,C.demoLine,CFG.site+'/try/full','')]));return}
  if(providers&&providers.length){for(const p of providers){const a=el('a','b big pv',[document.getElementById('pv-'+p).content.cloneNode(true),X('Continue with {n}',{n:CFG.labels[p]})]);a.href='/auth/pilot/'+p+'/start?to=pilot'+(NL?'&lang=nl':'');acts.append(a)}}
  else acts.append(el('p','m',providers?C.noProviders:'…'));
  words.append(acts);if(failed)words.append(note(C.signinFailed,true));words.append(note(C.signInLine));
  const card=el('div','card',[el('div','row',[el('div','',[el('b','',C.whatIs),el('span','m s',C.whatIsLine)])]),el('div','row',[el('div','',[el('b','',C.realPilot),el('span','m s',C.realPilotLine)]),(()=>{const a=el('a','b',X('For companies'));a.href=CFG.site+'/business#pilot';return a})()])]);
  main.append(el('div','lab'),card);
}

// 2. Your limit (and who reads), once.
function step2(){
  main.append(head(C.limitHead,C.limitLine));
  const L=CFG.limit;let cents=L.def;
  const out=el('output','',eur0(cents)),range=el('input');range.type='range';range.min=String(L.min/100);range.max=String(L.max/100);range.step=String(L.step/100);range.value=String(cents/100);range.setAttribute('aria-label',X('Limit in euro'));
  const fill=()=>{range.style.setProperty('--f',((cents-L.min)*100/(L.max-L.min))+'%');out.textContent=eur0(cents)};
  range.addEventListener('input',()=>{cents=Math.round(Number(range.value))*100;fill()});fill();
  main.append(el('div','card lim',[el('div','',[el('b','',X('Agents pay alone up to')),el('div','m s',C.limitOnce)]),out,range]));
  const name=el('input');name.type='text';name.id='company';name.maxLength=60;name.autocomplete='organization';name.required=true;
  main.append(el('div','lab',[el('label','',C.company)]),name,note(C.companyHint));
  main.querySelector('.lab label').htmlFor='company';
  const opt=(val,b,line,checked)=>{const i=el('input');i.type='radio';i.name='reader';i.value=val;i.checked=checked;return el('label','opt',[i,el('div','',[el('b','',b),el('span','m s',line)])])};
  main.append(el('div','lab',[el('span','',C.readerHead)]),el('div','card',[opt('claude',C.readerClaude,C.readerClaudeLine,true),opt('parser',C.readerParser,C.readerParserLine,false)]));
  let tick=null;
  if(P&&P.terms){tick=el('input');tick.type='checkbox';const a=el('a','',X('terms of service'));a.href=CFG.site+'/terms';a.target='_blank';a.rel='noopener';
    main.append(el('label','tick',[tick,el('span','',[X('I accept Purser\'s '),a,X(' (version {n}) for this trial.',{n:P.terms.version})])]))}
  if(P&&CFG.labels[P.provider])main.append(note(X('Signed in with {n}.',{n:CFG.labels[P.provider]})));
  const msg=el('div','');const create=btn('p big',C.create,()=>start(false));
  main.append(el('div','acts',[create]),msg);
  async function start(resume){
    if(busy)return;const company=name.value.trim();
    if(!resume&&company.length<2){msg.replaceChildren(note(X('Type your company\'s name first.'),true));name.focus();return}
    if(tick&&!tick.checked){msg.replaceChildren(note(X('Please accept the terms first.'),true));return}
    if(!P||!P.ticket){msg.replaceChildren(note(C.signinFailed,true));return}
    busy=true;create.disabled=true;
    const r=await call('POST','/v1/pilot/start',{ticket:P.ticket,company:company||'x',limit_cents:cents,claude:main.querySelector('input[name=reader]:checked').value==='claude',...(tick?{terms_accepted:P.terms.sha256}:{}),...(resume?{resume:true}:{})});
    busy=false;create.disabled=false;
    if(r.status===201){S={tenant:r.json.tenant,session:r.json.session,visitor_token:r.json.visitor_token,expires_at:r.json.expires_at,company:r.json.company.name,limit:r.json.limit.cents};write(KEY,S);if(P.name||P.email)write('purser.pilot-prefill',{name:P.name||'',email:P.email||''});
      // The ticket is spent: the sign-in's profile leaves this tab's storage at once.
      P=null;write(PKEY,null);return go(2)}
    if(r.json.code==='pilot_exists'){msg.replaceChildren(el('div','x',[el('div','',[el('b','',C.exists),el('div','m s',words(r.json,''))]),btn('',C.resume,()=>start(true))]));return}
    if(r.json.code==='ticket'||r.json.code==='ticket_used'){P=null;write(PKEY,null);msg.replaceChildren(note(words(r.json,C.signinFailed),true),btn('',C.signIn,()=>go(0)));return}
    msg.replaceChildren(note(words(r.json,'That didn\'t work. Please try again.'),true));
  }
}

// 3. Your invoices.
const verdictStatus=(v,wds)=>{const warn=v==='held';const s=el('span','st'+(warn?' w1':''),[v==='needs_you'?null:icon(warn?'hold':'ok'),wds]);return s};
const subOf=(i)=>[i.due_date?X('Due {n}',{n:day(i.due_date)}):'',i.account_ending?X('account ending {n}',{n:i.account_ending}):''].filter(Boolean).join(', ');
function invoiceRow(i,sub){return el('div','row',[el('div','',[el('b','',i.vendor||i.label),el('span','m s',sub)]),el('span','amt',money(i.currency,i.total)),verdictStatus(i.verdict,X(i.verdict_words))])}
function step3(){
  const st=state;main.append(head(C.invoicesHead,C.invoicesLine));
  if(st){const parser=st.reader.mode==='parser';
    const line=parser?C.readerParserLine:C.readerClaudeLine;
    const row=el('div','row',[el('div','',[el('b','',parser?C.readerParser:C.readerClaude),el('span','m s',line)])]);
    if(!st.invoices.length)row.append(btn('',parser?C.readerClaude:C.readerParser,async()=>{const r=await api('POST','/v1/pilot/reader',{claude:parser});if(r.status===200)go(2);else tell(words(r.json,''))}));
    main.append(el('div','card',row),el('div','lab'))}
  const input=el('input');input.type='file';input.accept='application/pdf,.pdf';input.multiple=true;input.setAttribute('aria-label',C.choose);
  const drop=el('div','card drop',[input,el('span','b p',C.choose),el('p','m s drop-hint',C.dropHere)]);drop.querySelector('p').style.marginTop='12px';
  ['dragenter','dragover'].forEach((t)=>input.addEventListener(t,()=>drop.classList.add('over')));['dragleave','drop'].forEach((t)=>input.addEventListener(t,()=>drop.classList.remove('over')));
  const msg=el('div','');
  const list=el('div','card');const lab=el('div','lab',[el('span','',C.readNow),el('span','',st?X('{n} of {m}',{n:st.documents.own,m:st.documents.max}):'')]);
  const draw=()=>{list.replaceChildren();for(const i of (state?state.invoices:[])){const sub=i.verdict==='would_pay'||i.verdict==='needs_you'?subOf(i):X(i.why);
      const r=invoiceRow(i,sub);list.append(r);if(i.verdict==='held'||i.verdict==='needs_you'){}}
    lab.hidden=list.hidden=!list.children.length};
  draw();
  main.append(drop,msg,lab,list);
  if(state&&state.invoices.some((i)=>i.read_by!=='claude'))main.append(note(C.parserNote));
  const next=btn('p big',C.next,()=>go(3));next.hidden=!(state&&state.invoices.length);main.append(el('div','acts',[next]));
  input.addEventListener('change',async()=>{
    const room=state?state.documents.max-state.documents.own:CFG.docs;const all=[...input.files];const files=all.slice(0,Math.max(0,room));input.value='';msg.replaceChildren();
    if(all.length>files.length)msg.append(note(X('Your trial takes {n} invoices. The first {m} were taken.',{n:CFG.docs,m:files.length}),true));
    for(const f of files){
      const row=el('div','row',[el('div','',[el('b','',f.name.slice(0,80)),el('span','m s',C.reading)]),el('span','st',C.readingTime)]);list.hidden=lab.hidden=false;list.append(row);
      const fail=(t)=>{row.replaceChildren(el('div','',[el('b','',f.name.slice(0,80)),el('span','m s',t)]),el('span','st w1',[icon('hold'),X('Not read')]))};
      if(f.size>15*1024*1024){fail(X('Larger than 15 MB.'));continue}
      const buf=new Uint8Array(await f.arrayBuffer());
      if(String.fromCharCode(...buf.subarray(0,5))!=='%PDF-'){fail(X('Not a PDF.'));continue}
      let s='';for(let i=0;i<buf.length;i+=32768)s+=String.fromCharCode(...buf.subarray(i,i+32768));
      const r=await api('POST','/v1/engine/documents',{filename:f.name.slice(0,200),mime:'application/pdf',base64:btoa(s)});
      if(r.status!==200){fail(words(r.json,'It couldn\'t be read.'));continue}
      const sr=await api('GET','/v1/pilot/state');if(sr.status===200){state=sr.json}
      const inv=r.json.invoice&&state?state.invoices.find((x)=>x.id===r.json.invoice.id):null;
      if(inv){const sub=inv.verdict==='would_pay'||inv.verdict==='needs_you'?subOf(inv):X(inv.why);row.replaceWith(invoiceRow(inv,sub));tell(inv.vendor+': '+X(inv.verdict_words))}
      else if(r.json.kind==='duplicate_document')fail(X('You dropped this one already.'));else fail(X('No invoice found in it.'));
      lab.lastChild.textContent=state?X('{n} of {m}',{n:state.documents.own,m:state.documents.max}):'';
      next.hidden=!(state&&state.invoices.length);
    }
  });
}

// 4. Sign one: a test copy, Face ID, one cent changed, the exact terms paid.
function step4(){
  const st=state;main.append(head(C.signHead,C.signLine));
  if(!st||!st.invoices.length){main.append(note(X('Drop an invoice first.')));return}
  const done=st.standins.find((s)=>s.paid)||st.standins.find((s)=>s.status==='paid');
  // A copy that waits, or that was signed and not paid yet (the page was reloaded in between): shown again, to go on with.
  const open=st.standins.filter((s)=>s.status==='waiting_cfo').pop();
  const doneBox=el('div',''),box=el('div','');
  const pickList=el('div','card');
  for(const i of st.invoices){
    if(i.verdict==='held'){pickList.append(invoiceRow(i,X(i.why)+'. '+X(i.next||'')));continue}
    const r=invoiceRow(i,X(i.why));if(i.verdict==='needs_you'||i.verdict==='would_pay')r.append(btn('',C.pick,()=>copy(i)));pickList.append(r)}
  const none=nothingToSign(st.invoices.map((i)=>i.verdict));if(none)main.append(note(C[none]));
  main.append(pickList,doneBox,box);
  if(done)showDone(done);
  if(open){const orig=st.invoices.find((i)=>i.id===open.original_id);if(orig)copy(orig,true)}
  function said(card,b,line,warn){card.append(el('div','x'+(warn?' w1':''),[el('div','',[el('b','',b),el('div','m s',line)])]));tell(b+' '+line)}
  async function refresh(){const now=await api('GET','/v1/pilot/state');if(now.status===200)state=now.json;return now.status===200}
  // The copy of an invoice, made once and shown as it stands: to sign, to finish, or done. shown: on opening the step, so
  // nothing is filed then.
  async function copy(i,shown){
    if(busy)return;busy=true;box.replaceChildren(note(X(shown?'Reading your test copy…':'Making the test copy…')));
    try{
      const r=await api('POST','/v1/pilot/standin',{invoice_id:i.id});
      if(r.status!==200){box.replaceChildren(note(words(r.json,'The test copy couldn\'t be made.'),true));return}
      const s=r.json.standin;let prop=s.proposal;
      if(shown&&s.status!=='waiting_cfo'){box.replaceChildren();return}
      if(s.status==='paid'){box.replaceChildren();await refresh();const d=state.standins.find((z)=>z.id===s.id);if(d)showDone(d);return}
      const row=el('div','row',[el('div','',[el('b','',X('Test copy of {n}',{n:i.vendor||i.label})),el('span','m s',X('To {n} (test supplier)',{n:s.vendor})+(s.account_ending?', '+X('account ending {n}',{n:s.account_ending}):'')+(r.json.due_date_moved?X(', due date moved into the sandbox\'s 60 days'):''))]),el('span','amt',money(s.currency,s.total))]);
      const card=el('div','card',row);box.replaceChildren(el('div','lab',[el('span','',X('Your test copy'))]),card);
      if(s.status==='ready'){
        const p=await api('POST','/v1/engine/invoices/'+encodeURIComponent(s.id)+'/pay');
        if(p.status!==200){said(card,X('Not proposed'),words(p.json,''),true);return}
        if(p.json.alone){const paid=p.json.settled&&p.json.settled.invoice_status==='paid';said(card,paid?X('Paid by the agent'):C.aloneOpen,paid?C.aloneLine:C.aloneOpenLine,!paid);await refresh();if(paid)finish();return}
        prop=p.json.proposal}
      else if(prop&&prop.status==='APPROVED'&&!prop.signed_note){said(card,C.aloneOpen,C.aloneOpenLine,true);return}
      if(!prop||(prop.status!=='PENDING_APPROVAL'&&prop.status!=='APPROVED')){said(card,C.copyStands,X(s.status_words||''),true);return}
      await signBox(i,s,prop,card,prop.status==='APPROVED');
    }finally{busy=false}
  }
  // One payment to sign (before: false) or, signed before a reload, to finish (before: true). Every line below comes from
  // the engine's answer to that very call.
  async function signBox(i,s,prop,card,before){
    // The amount and the payee as the engine reads them in the terms that are signed, never the copy's own row above; without both, no button.
    const unseen=noSign(prop),fs=factsIn(prop).facts||[];
    if(unseen){card.append(el('div','x w1',el('div','m s',unseen)));return}
    const at='/v1/engine/proposals/'+encodeURIComponent(prop.id);
    const eng=await api('GET','/v1/engine');let pk=eng.status===200&&eng.json.passkey?eng.json.passkey.credential_id:null;
    const x=el('div','x',[el('div','',[el('b','',before?C.signedBefore:C.signLineNow),el('div','m s',(before?C.signedBeforeLine+' ':'')+X('{n} to {m}. ',{n:fs[0][1],m:fs[1][1]})+(before?'':C.signHow))])]);
    const signWord=before?C.finish:C.sign;
    const act=btn('p',pk?signWord:C.setUp,null,'face');x.append(act);const kind=el('div','');card.append(x,kind);
    act.addEventListener('click',async()=>{
      if(busy)return;busy=true;act.disabled=true;
      try{
        if(!pk){const q=await api('POST','/v1/engine/passkey/start');
          const made=await navigator.credentials.create({publicKey:{rp:{id:q.json.rp.id,name:q.json.rp.name},user:{id:new TextEncoder().encode(q.json.user.id),name:q.json.user.name,displayName:q.json.user.displayName},challenge:fromB64u(q.json.challenge),
            pubKeyCredParams:[{type:'public-key',alg:-7},{type:'public-key',alg:-257}],excludeCredentials:(q.json.exclude||[]).map((id)=>({type:'public-key',id:fromB64u(id)})),
            authenticatorSelection:{userVerification:'required',residentKey:'discouraged'},attestation:'none',timeout:120000,extensions:pqExt()}});
          const f=await api('POST','/v1/engine/passkey/finish',{code:q.json.code,credential:registrationOf(made)});
          if(f.status!==200)throw new Error(words(f.json,'Face ID couldn\'t be set up.'));
          pk=f.json.credential_id;
          // A passkey with a PRF gets its post-quantum key now (one more Face ID); one without stays Face ID alone, said so.
          const k=await pqAfterCreate(pk,made);
          const hyb=k.kind==='hybrid';kind.className='x'+(hyb?'':' w1');
          kind.replaceChildren(el('div','',[el('b','',X(hyb?'Your passkey and a post-quantum key':'Your passkey alone')),el('div','m s',hyb?C.pqMade:C.pqNone)]));
          act.replaceChildren(icon('face'),signWord);busy=false;act.disabled=false;tell(k.kind==='hybrid'?C.pqMade:C.pqNone);return}
        tell(C.signing);
        // One Face ID: the passkey signs the unchanged challenge and, where it holds one, unlocks the post-quantum key,
        // which signs the same challenge (approvalBody, ./pqHybridUi.ts).
        const c=await pqCeremony(pk,prop.challenge);
        const body=await approvalBody(c,prop);const cred=body.credential,pq=body.pq;
        if(!before){const a=await api('POST',at+'/approve',body);
          // No answer, or a refusal: signed only when the trial's record says the visitor signed these very terms.
          if(a.status!==200||a.json.status!=='approved'){const z=await refresh()&&state.standins.find((y)=>y.proposal_id===prop.id);if(!z||z.approved_by!=='you')throw new Error(a.json.status==='too_late'?C.late:words(a.json,'The signature was refused.'))}
          before=true}
        const t=await api('GET',at+'/terms');
        if(t.status!==200||!t.json.terms)throw new Error(words(t.json,C.payUnknown));
        kind.remove();
        const fp=el('details','fp',[el('summary','',X('Details')),el('div','',X('Fingerprint of the exact terms: ')+prop.terms_sha256)]);
        const line=el('b','',C.signedLine);
        x.replaceChildren(sealSlot(prop.terms_sha256,'signed','passkey'),el('div','',[line,fp]),el('span','st',[icon('ok'),X('Signed')]));
        const signed=t.json.terms,changed=Object.assign({},signed,{amount:(Math.round(Number(signed.amount)*100)+1)/100+''});
        changed.amount=Number(changed.amount).toFixed(2);
        const one=await api('POST',at+'/pay',Object.assign({terms:changed,credential:cred},pq?{pq}:{}));
        const cent=oneCentResult(one.status,one.json.outcome),refused=cent==='refused';
        // Past their time (signed, then left open for a quarter of an hour): nothing was paid, and the copy is made again.
        if(cent==='late'){said(card,C.notPaid,C.late,true);card.lastChild.append(btn('',C.pick,()=>copy(i)));try{PurserSeal.slots(card)}catch(e){}return}
        const oneWord=refused?C.refused:cent==='unknown'?C.oneUnknown:C.notRefused;
        card.append(el('div','x w1',[refused&&one.json.sent_sha256?sealSlot(prop.terms_sha256,'refused','passkey',one.json.sent_sha256):null,el('div','',[el('b','',oneWord),el('div','m s',X('You signed {n}. Someone asked for {m}.',{n:money(signed.currency,signed.amount),m:money(changed.currency,changed.amount)}))]),refused?el('span','st w1',[icon('hold'),X('Refused')]):null]));
        const paid=await api('POST',at+'/pay',Object.assign({terms:signed,credential:cred},pq?{pq}:{}));
        // The trial's own record of this payment: what it says is paid, and which signatures it carried.
        const read=await refresh();const sg=state&&state.standins.find((z)=>z.id===s.id);
        const res=payResult(paid.status,paid.json.outcome,read&&!!sg&&sg.status==='paid',paid.json.settled);
        const why=paid.json.layers&&paid.json.layers.signature&&paid.json.layers.signature.verified===false?X(paid.json.layers.signature.reason):paid.json.outcome==='expired'?C.late:words(paid.json,'The simulated bank recorded no payment for these terms.');
        const payWord=res==='paid'?C.paid:res==='paid_once'?C.paidOnce:res==='unknown'?C.payUnknown:C.notPaid;
        card.append(el('div','x'+(res==='paid'||res==='paid_once'?'':' w1'),[el('div','',[el('b','',payWord),el('div','m s',res==='paid'?C.paidLine:res==='paid_once'?C.paidOnceLine:res==='unknown'?C.payUnknownLine:why)])]));
        const sigs=sigsOf(sg);
        if(sg&&sg.signatures)line.textContent=sigs==='passkey,pq'?C.signedBoth:C.signedPasskey;
        for(const d of card.querySelectorAll('[data-purser-seal]'))d.dataset.signatures=sigs;
        try{PurserSeal.slots(card)}catch(e){}
        if(res==='paid')box.append(el('div','lab',[el('span','',X('Your payment note: a test copy of {n}\'s invoice',{n:i.vendor||i.label}))]),noteCard({sha:prop.terms_sha256,amount:signed.amount,currency:signed.currency,payee:X('{n} (test supplier)',{n:s.vendor}),invoice:s.invoice_no,account:s.account_ending,sigs,at:sg&&sg.paid?sg.paid.at:new Date().toISOString()}));
        tell(oneWord+' '+(res==='paid'?C.paidLine:payWord));finish();
      }catch(e){act.disabled=false;if(before)act.replaceChildren(icon('face'),C.finish);tell(X(e&&e.message?e.message:'Face ID didn\'t finish.'));box.append(note(X(e&&e.name==='NotAllowedError'?'The passkey window was closed. Try again when you\'re ready.':(e&&e.message)||'Face ID didn\'t finish.'),true))}
      finally{busy=false}
    });
  }
  function showDone(s){const orig=st.invoices.find((i)=>i.id===s.original_id);doneBox.replaceChildren(el('div','lab',[el('span','',X('Your test copy'))]),el('div','card',[el('div','row',[el('div','',[el('b','',X('Test copy of {n}',{n:orig?orig.vendor||orig.label:X('your invoice')})),el('span','m s',s.alone?C.aloneLine:X(s.signatures==='passkey_and_pq'?'Signed with your passkey and a post-quantum key. ':s.signatures==='passkey'?'Signed with your passkey alone. ':'')+(s.one_cent&&s.one_cent.outcome==='refused'?X('The one-cent change was refused. '):'')+C.paidLine)]),el('span','amt',money(s.currency,s.total)),el('span','st',[icon('ok'),X(s.alone?'Paid alone':'Signed')])])]));finish()}
  function finish(){if(view===3&&!main.querySelector('#toReport'))main.append(el('div','acts',[Object.assign(btn('p big',C.toReport,()=>go(4)),{id:'toReport'})]))}
}

// 5. Report.
function step5(){
  const st=state;if(!st){main.append(note(X('Nothing to report yet.')));return}
  const share=btn('p',C.share,async()=>{const r=await api('POST','/v1/pilot/share');if(r.status!==200){msg.replaceChildren(note(words(r.json,'The link couldn\'t be made.'),true));return}
    const url=location.origin+r.json.path+(NL?'?lang=nl':'');try{await navigator.clipboard.writeText(url);share.replaceChildren(icon('ok'),C.copied);tell(C.copied+'. '+C.linkEnds);setTimeout(()=>share.replaceChildren(C.share),4000)}catch(e){const i=el('input');i.type='text';i.value=url;i.readOnly=true;msg.replaceChildren(note(X('Copy this link. ')+C.linkEnds),i);i.select()}});
  main.append(head(C.reportHead,X(st.invoices.length===1?'One invoice from {n}, ':'{m} invoices from {n}, ',{m:st.invoices.length,n:st.company})+day(new Date().toISOString()),share));
  const msg=el('div','noprint');msg.style.marginBottom='16px';main.append(msg);
  const T=st.totals;main.append(el('div','card sum',[el('div','',[el('span','m s',X('Would pay itself')),el('b','',money('EUR',(T.would_pay.cents/100).toFixed(2)))]),el('div','',[el('span','m s',X('Needs your signature')),el('b','',money('EUR',(T.needs_you.cents/100).toFixed(2)))]),el('div','',[el('span','m s',X('Held')),el('b','',money('EUR',(T.held.cents/100).toFixed(2)))])]));
  main.append(el('div','lab',[el('span','',X('Why'))]));const why=el('div','card');for(const i of st.invoices)why.append(invoiceRow(i,X(i.why)));main.append(why);
  const sg=st.standins.find((x)=>x.paid);
  const so=sg?st.invoices.find((i)=>i.id===sg.original_id):null;
  if(sg&&sg.paid&&sg.paid.signed_sha256)main.append(el('div','lab',[el('span','',so?X('Your payment note: a test copy of {n}\'s invoice',{n:so.vendor||so.label}):X('Your payment note'))]),noteCard({sha:sg.paid.signed_sha256,amount:sg.total,currency:sg.currency,payee:X('{n} (test supplier)',{n:sg.vendor}),invoice:sg.invoice_no,account:sg.account_ending,sigs:sigsOf(sg),at:sg.paid.at}));
  if(sg)main.append(el('div','lab',[el('span','',X('The signature'))]),el('div','card',el('div','row',[sg.paid&&sg.paid.signed_sha256?sealSlot(sg.paid.signed_sha256,'signed',sigsOf(sg),sg.one_cent&&sg.one_cent.sent_sha256):null,el('div','',[el('b','',sg.signatures==='passkey_and_pq'?C.signedBoth:C.signedPasskey),el('span','m s',(sg.one_cent&&sg.one_cent.outcome==='refused'?X('One cent changed after signing: refused, nothing paid. '):'')+X('The test copy, {n}, was paid on the simulated bank: test money.',{n:money(sg.currency,sg.total)}))]),el('span','st',[icon('ok'),X('Signed')])])));
  main.append(note(X('Nothing was paid to a real account. Amounts in euros; other currencies are listed but not added up. Your limit: {n}.',{n:eur0(st.limit.cents)})));
  main.append(el('div','lab',[el('span','',C.dataHead)]));
  const del=btn('',C.deleteNow,async()=>{if(!confirm(C.deleteSure))return;const r=await api('POST','/v1/pilot/delete',{confirm:'delete'});if(r.status===200){gone();state=null;main.replaceChildren(r.json&&r.json.deleted===false?head(C.keptHead[r.json.kept]||C.keptHead.hold_unreadable,C.kept[r.json.kept]||C.kept.hold_unreadable):head(C.deleted,''));drawSide(0)}else msg.replaceChildren(note(words(r.json,'It couldn\'t be deleted. Please try again.'),true))});
  main.append(el('div','card',el('div','row',[el('div','',[el('b','',X('Deleted on {n}',{n:day(st.expires_at)})),el('span','m s',X('PDFs, results and the report link. ')+C.linkEnds)]),del])));
  // One way to a pilot: the note's own "Ask for a pilot"; without a note (nothing signed yet), here.
  const ask=el('a','b big',C.askPilot);ask.href=CFG.site+'/business#pilot';
  main.append(el('div','acts',[sg&&sg.paid?null:ask,btn('',C.print,()=>print())]));
  try{PurserSeal.slots(main)}catch(e){}
}

(async()=>{
  try{const r=await fetch('/api/pilot-signin',{credentials:'same-origin'});const j=r.ok?await r.json():null;providers=j&&Array.isArray(j.providers)?['google','microsoft','github'].filter((p)=>j.providers.includes(p)&&CFG.labels[p]):[];
    // Back from a sign-in with no ticket to show for it: that is said, never a page that looks as if nothing happened.
    if(location.hash==='#signed-in'){failed=!P&&!(j&&j.profile&&j.profile.pilot_ticket)&&!S.tenant;history.replaceState(null,'',location.pathname+location.search)}
    if(j&&j.profile&&typeof j.profile.pilot_ticket==='string'){P={ticket:j.profile.pilot_ticket,provider:j.profile.provider,email:j.profile.email,name:j.profile.name,terms:j.profile.terms||null};write(PKEY,P)}}catch(e){providers=[]}
  if(S.tenant){const r=await api('GET','/v1/pilot/state');if(r.status===200){state=r.json;return go(state.standins.some((s)=>s.status==='paid')?4:state.standins.some((s)=>s.status==='waiting_cfo')?3:2)}gone()}
  go(P&&P.ticket?1:0);
})();
`;

/** open: whether a trial can be started now; the page offers a sign-in only then (its switch and its ticket secret). */
export interface PilotPageCfg { rpId: string; open: boolean }

/** The console helper's words (./pqHybridUi.ts asks t() for these), in the trial's plain English. */
const PQ_WORDS: Record<string, string> = {
  "cs.pq.no_worker": "This browser can't run the post-quantum key here.",
  "cs.pq.needs_vouch": "Another post-quantum key must vouch for this one first.",
  "cs.pq.no_prf": "This device's passkey gave no key material for a post-quantum key.",
  "cs.pq.no_prf_here": "Your post-quantum key needs Face ID on the device that made it.",
  "cs.pq.none": "No post-quantum key on this passkey.",
  "cs.eng.cancelled": "The passkey window was closed.",
};

const exampleAmount = (nl: boolean) => `€${nl ? "\u00a0" : ""}${(SIGNED.cents / 100).toLocaleString(nl ? "nl-NL" : "en-US", { minimumFractionDigits: 2 })}`;
const exampleDue = (nl: boolean) => new Date(`${SIGNED.dueIso}T12:00:00Z`).toLocaleDateString(nl ? "nl-NL" : "en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

export function pilotPage(n: string, cfg: PilotPageCfg, lang: TrialLang = "en"): string {
  const nl = lang === "nl", copy = nl ? COPY_NL : COPY, steps = nl ? STEPS_NL : STEPS;
  const pqWords = nl ? Object.fromEntries(Object.entries(PQ_WORDS).map(([k, v]) => [k, nlText(v)])) : PQ_WORDS;
  const config = { docs: PILOT_FIVE_DOCUMENTS, nl, steps, site: SITE_ORIGIN, cloud: PORTAL_ORIGIN, rpId: cfg.rpId, open: cfg.open, example: { sha: SAMPLE_SHA256, payee: SIGNED.vendor, amount: exampleAmount(nl), due: exampleDue(nl) }, labels: { google: "Google", microsoft: "Microsoft", github: "GitHub" }, limit: { min: PILOT_FIVE_LIMIT.min_cents, max: PILOT_FIVE_LIMIT.max_cents, def: PILOT_FIVE_LIMIT.default_cents, step: PILOT_FIVE_LIMIT.step_cents } };
  // The page's one Trusted Types policy first: no HTML or script from text; the only script URL is the post-quantum worker.
  const script = ttDefaultJs([PQ_WORKER_PATH]) + SEAL_JS + SCRIPT.replace("__SIGN__", () => SIGN_JS).replace("__STEP__", () => STEP_JS).replace("__FACTS__", () => KEY_STEP_JS).replace("__PQ__", () => PQ_HYBRID_JS).replace("__PQWORDS__", () => json(pqWords)).replace("__COPY__", () => json(copy)).replace("__NLX__", () => (nl ? NL_TRY_JS.replace("__EXACT__", () => json(NL_TRY_EXACT)).replace("__PATTERNS__", () => json(NL_TRY_PATTERNS)) : "")).replace("__CFG__", () => json(config)).replace("__ICONS__", () => json(I_NODES));
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${ICON_LINKS}
<meta name="color-scheme" content="light dark"><meta name="description" content="${esc(copy.lede)}"><meta name="robots" content="noindex">
<title>${esc(nl ? "Probeer Purser met je facturen" : "Try Purser on your invoices")}</title>
<style nonce="${n}">${PILOT_CSS}${SEAL_CSS}${SITE_HEADER_CSS}${FOOTER_NAV_CSS}${SITE_LAST_CSS}</style></head><body>${HEADER[lang]}<div class="w">${otherLanguage(PILOT_PATH, lang)}
${(["google", "microsoft", "github"] as const).map((p) => `<template id="pv-${p}">${MARKS[p]}</template>`).join("")}<main class="pilot${cfg.open ? "" : " shut"}" id="main"><nav class="side" id="side" aria-label="${nl ? "Stappen van de proef" : "Trial steps"}"><p>${nl ? "Stap 1 van 5" : "Step 1 of 5"}: ${esc(steps[0])}</p></nav><section id="step" aria-live="polite"><div class="pt"><div><h1>${esc(copy.title)}</h1><p class="m">${esc(cfg.open ? copy.lede : copy.closedLine)}</p></div></div><noscript><p class="m">${nl ? "Deze pagina heeft JavaScript nodig." : "This page needs JavaScript."}</p></noscript></section></main>
</div>${FOOTER[lang]}<p class="sr" id="say" role="status" aria-live="polite"></p>
<script type="module" nonce="${n}">${script}</script>
</body></html>`;
}

const reportWords = (nl: boolean) => {
  const x = nl ? nlText : (t: string) => t, loc = nl ? "nl-NL" : "en-US", days = nl ? "nl-NL" : "en-GB", sign: Record<string, string> = nl ? { EUR: "€\u00a0", USD: "$\u00a0" } : { EUR: "€", USD: "$" };
  const fill = (t: string, v: Record<string, string>) => x(t).replace(/\{(\w)\}/g, (m, k: string) => v[k] ?? m);
  const money = (cur: string, amt: string) => { if (!amt) return x("Total not read"); const v = Number(amt); const s = Number.isFinite(v) ? v.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : amt; return sign[cur] ? `${sign[cur]}${s}` : `${cur} ${s}`; };
  const eur0 = (c: number) => `${sign.EUR}${(c / 100).toLocaleString(loc, { minimumFractionDigits: c % 100 ? 2 : 0 })}`;
  const longDay = (iso: string) => { const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(days, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }); };
  const at = (iso: string | null | undefined) => (iso ? `${new Date(iso).toLocaleString(days, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC` : "");
  return { x, fill, money, eur0, longDay, at };
};

/** The shared report: server-drawn, read-only, printable; its script only prints. */
export function reportPage(n: string, r: { body: ReportBody; expires_at: string }, lang: TrialLang = "en", path = ""): string {
  const b = r.body, nl = lang === "nl", copy = nl ? COPY_NL : COPY, { x, fill, money, eur0, longDay, at: atWords } = reportWords(nl);
  const rows = b.invoices.map((i) => {
    const warn = i.verdict === "held";
    const st = `<span class="st${warn ? " w1" : ""}">${i.verdict === "needs_you" ? "" : warn ? I.hold : I.ok}${esc(x(VERDICT_WORDS[i.verdict]))}</span>`;
    return `<div class="row"><div><b>${esc(x(i.label))}</b><span class="m s">${esc(x(i.why))}</span></div><span class="amt">${esc(money(i.currency, i.total))}</span>${st}</div>`;
  }).join("");
  const s = b.signed;
  const seal = s ? `<div class="seal-slot" data-purser-seal="payment" data-terms-sha256="${esc(s.terms_sha256)}" data-state="signed" data-signatures="${s.signatures === "passkey_and_pq" ? "passkey,pq" : "passkey"}"${s.asked_sha256 ? ` data-asked-sha256="${esc(s.asked_sha256)}"` : ""} role="img" aria-label="${esc(x("Seal of the exact terms signed"))}"></div>` : "";
  const dl = (rows: [string, string][]) => `<dl>${rows.map(([k, v]) => `<dt>${esc(x(k))}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
  const at = atWords(s?.signed_at), of = s ? x(s.of) : "", supplier = nl ? "Een testleverancier" : "A test supplier", copyOf = (t: string) => (nl ? `${t}, een testkopie` : `${t}, a test copy`);
  const noteFields = s ? { sha: s.terms_sha256, signatures: s.signatures === "passkey_and_pq" ? "passkey,pq" : "passkey", amount: money(s.currency, s.total), payee: supplier, invoice: copyOf(s.of.replace(/^Invoice /, "")), ...(s.account_ending ? { account: s.account_ending } : {}), at, check: copy.noteCheck } : null;
  const paperNote = s ? `<div class="lab"><span>${nl ? `Het betaalbewijs: een testkopie van ${esc(of)}` : `The payment note: a test copy of ${esc(of)}`}</span></div><div class="card note-card"><div class="purser-note" id="note" data-purser-note="payment"></div><details><summary>${esc(x("The note in words"))}</summary>${dl([["Amount", money(s.currency, s.total)], ["Payee", supplier], ["Invoice", copyOf(of)], ...(s.account_ending ? [["Account", fill("ending {n}", { n: s.account_ending })] as [string, string]] : []), ["Signed with", x(s.signatures === "passkey_and_pq" ? "A passkey and a post-quantum key" : "A passkey")], ...(at ? [["Signed", at] as [string, string]] : []), ["Fingerprint", s.terms_sha256], ["Money", x("Sandbox. Test money, not legal tender.")]])}</details><div class="x"><div><b>${esc(copy.askPilot)}</b><div class="m s">${esc(copy.likedIt)}</div></div><a class="b p" href="${site("/business#pilot")}">${esc(copy.askPilot)}</a></div></div>` : "";
  const how = !s ? "" : s.signatures === "passkey_and_pq" ? (nl ? "Getekend met een passkey en een post-quantumsleutel (ML-DSA-87), allebei gecontroleerd." : "Signed with a passkey and a post-quantum key (ML-DSA-87), both verified.") : s.signatures === "passkey" ? (nl ? "Getekend met alleen een passkey: die van dat apparaat kan geen post-quantumsleutel bewaren." : "Signed with a passkey alone: that device's passkey can't hold a post-quantum key.") : "";
  const signed = s ? `${paperNote}<div class="lab"><span>${esc(x("The signature"))}</span></div><div class="card"><div class="row">${seal}<div><b>${nl ? `Een testkopie van ${esc(of)}, getekend met een passkey` : `A test copy of ${esc(of)}, signed with a passkey`}</b><span class="m s">${esc(x("Fingerprint of the exact terms: "))}${esc(s.terms_sha256.slice(0, 12))}…${s.one_cent_refused ? ` ${esc(x("One cent changed after signing: refused, nothing paid. ").trim())}` : ""}${s.paid_sandbox ? (nl ? " Precies deze betaling is gedaan bij de nagebootste bank: testgeld." : " The exact terms were paid on the simulated bank: test money.") : ""} ${how}</span></div><span class="amt">${esc(money(s.currency, s.total))}</span><span class="st">${I.ok}${esc(x("Signed"))}</span></div></div>` : "";
  const from = `${b.invoices.length === 1 ? (nl ? "Eén factuur" : "One invoice") : nl ? `${b.invoices.length} facturen` : `${b.invoices.length} invoices`} ${nl ? "van" : "from"} ${esc(b.company)}, ${esc(longDay(b.made_at))}.`;
  const reader = b.reader === "claude" ? (nl ? "Claude (Anthropic) en de controles van Purser" : "Claude (Anthropic) and Purser's checks") : nl ? "de code en de controles van Purser, zonder AI" : "Purser's parser and checks, without AI";
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${ICON_LINKS}
<meta name="color-scheme" content="light dark"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<title>${esc(copy.reportHead)}</title>
<style nonce="${n}">${PILOT_CSS}${SEAL_CSS}${SITE_HEADER_CSS}${FOOTER_NAV_CSS}${SITE_LAST_CSS}.pilot{grid-template-columns:minmax(0,1fr)}</style></head><body>${HEADER[lang]}<div class="w">${path ? otherLanguage(path, lang) : ""}
<main class="pilot" id="main"><section>
<div class="pt"><div><h1>${esc(copy.reportHead)}</h1><p class="m">${from} ${nl ? `${PILOT_FIVE_DAYS} dagen proberen in een testomgeving: er is niets betaald naar een echte rekening.` : `A ${PILOT_FIVE_DAYS}-day trial in a sandbox: nothing was paid to a real account.`}</p></div><button class="b p" type="button" id="print">${esc(copy.print)}</button></div>
<div class="card sum"><div><span class="m s">${esc(x("Would pay itself"))}</span><b>${esc(money("EUR", (b.totals.would_pay / 100).toFixed(2)))}</b></div><div><span class="m s">${esc(x("Needs your signature"))}</span><b>${esc(money("EUR", (b.totals.needs_you / 100).toFixed(2)))}</b></div><div><span class="m s">${esc(x("Held"))}</span><b>${esc(money("EUR", (b.totals.held / 100).toFixed(2)))}</b></div></div>
<div class="lab"><span>${esc(x("Why"))}</span><span>${nl ? "Zelf betalen tot" : "Limit to pay alone"} ${esc(eur0(Math.round(Number(b.limit) * 100)))}</span></div><div class="card">${rows}</div>
${signed}
<p class="note">${nl ? `Gelezen door ${reader}. Op deze pagina staat geen leverancier, factuurnummer, bankrekening of bestand. Hij werkt tot ${esc(longDay(r.expires_at))}, dan wordt de proef gewist, of eerder als de proef eerder gewist wordt.` : `Read by ${reader}. This page shows no supplier, invoice number, bank account or file. It works until ${esc(longDay(r.expires_at))}, when the trial is deleted, or sooner if it is deleted before.`}</p>
<div class="acts">${s ? "" : `<a class="b big" href="${site("/business#pilot")}">${esc(copy.askPilot)}</a>`}<a class="b big" href="${site("/pilot")}${nl ? "?lang=nl" : ""}">${nl ? "Probeer het met je eigen facturen" : "Try it on your own invoices"}</a></div>
</section></main></div>${FOOTER[lang]}
<script nonce="${n}">${ttDefaultJs()}${SEAL_JS}
document.getElementById('print').addEventListener('click',function(){print()});
try{PurserSeal.slots(document);const n=document.getElementById('note'),f=${json(noteFields)};if(n&&f)PurserSeal.note(n,f)}catch(e){}</script>
</body></html>`;
}

/** The report link that does not open: one plain page, no detail of why. */
export function reportGonePage(lang: TrialLang = "en"): string {
  if (lang === "nl") return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Rapport niet gevonden</title></head><body style="font:16px/1.5 system-ui,sans-serif;max-width:40em;margin:64px auto;padding:0 18px"><h1 style="font-size:24px">Dit rapport is er niet meer</h1><p>De link is verlopen of gewijzigd, of de proef is gewist. De link naar een rapport stopt met de proef (na ${PILOT_FIVE_REPORT_DAYS} dagen, of eerder).</p><p><a href="${site("/pilot")}?lang=nl">Probeer Purser met je eigen facturen</a></p></body></html>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Report not found</title></head><body style="font:16px/1.5 system-ui,sans-serif;max-width:40em;margin:64px auto;padding:0 18px"><h1 style="font-size:24px">This report isn't available</h1><p>The link has expired, was changed, or its trial was deleted. A report's link ends with its trial (${PILOT_FIVE_REPORT_DAYS} days at most).</p><p><a href="${site("/pilot")}">Try Purser on your own invoices</a></p></body></html>`;
}

const PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin", "permissions-policy": "publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "strict-transport-security": "max-age=31536000; includeSubDomains", "x-frame-options": "DENY",
};
const nonce = (): string => { let s = ""; for (const x of crypto.getRandomValues(new Uint8Array(18))) s += String.fromCharCode(x); return btoa(s); };

/** GET /pilot and GET /pilot/r/<link> on the hands-on deployment; null for any other path. */
export async function pilotFivePageResponse(url: URL, env: { rpId: string; tryIt?: { pilotShareKey?: string } | undefined; sql: import("../store.js").Sql }, open: () => Promise<boolean>, shared: (token: string) => Promise<{ body: ReportBody; expires_at: string } | null>): Promise<Response | null> {
  if (!env.tryIt) return null;
  const n = nonce(), lang: TrialLang = url.searchParams.get("lang") === "nl" ? "nl" : "en";
  if (url.pathname === PILOT_PATH) return new Response(pilotPage(n, { rpId: env.rpId, open: await open() }, lang), { status: 200, headers: { ...PAGE_HEADERS, "content-security-policy": consoleCsp(n) } });
  const m = REPORT_PATH.exec(url.pathname);
  if (!m) return null;
  const r = await shared(m[1]!);
  if (!r) return new Response(reportGonePage(lang), { status: 404, headers: { ...PAGE_HEADERS, "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } });
  return new Response(reportPage(n, r, lang, url.pathname), { status: 200, headers: { ...PAGE_HEADERS, "x-robots-tag": "noindex", "content-security-policy": consoleCsp(n) } });
}
