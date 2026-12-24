// Home's demo: one payment, drawn as its seal (22 Dec 2026: in relief, written by a pen; src/ui/plate.ts), that plays by
// itself (23 Dec 2026, the owner: "it should just go", and no passkey here: "it's quite a barrier, just send them to the
// full demo"). Above the limit, Face ID signs, one cent is changed, refused. It is an example: it asks no server, makes no
// key and signs nothing, and a screen reader hears it called one. The button opens the full demo (/try/full,
// cloud/src/tryPage.ts), where a visitor signs with a passkey on the real engine.
//
// The seal rests on the sample invoice's own row; its right half, when refused, on the same row with one cent more.
//
// The window under it (windowHtml) shows the limit at work on the engine's own sample invoices. Its slider asks nobody:
// it is the engine's rule (within the limit, from a supplier on file, needs nobody), and nothing is paid by moving it.

import { createHash } from "node:crypto";
import { SAMPLES } from "../../cloud/src/engine/samples.gen.js";
import { TRY_ALONE_LIMIT } from "../config/policy.js";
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
export interface DemoInvoice { key: string; vendor: string; no: string; cents: number; due: string; dueLong: string; dueIso: string; held?: { sub: string; why: string; next: string } }
/** The invoices: samples the engine really has (cloud/src/engine/samples.gen.ts), with what it does with each. */
export const DEMO_INVOICES: readonly DemoInvoice[] = (["within", "clean", "unknown", "bank"] as const).map((key) => {
  const s = SAMPLES.find((x) => x.key === key), r = s?.row;
  if (!s || !r || r.currency !== "EUR") throw new Error(`the home demo has no sample ${key}`);
  const due = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC", ...o }).format(new Date(`${r.due_date}T12:00:00Z`));
  const held = s.expect.status === "ready" ? undefined : HELD_WORDS[s.expect.finding as keyof typeof HELD_WORDS];
  if (s.expect.status !== "ready" && !held) throw new Error(`the home demo has no words for ${key}`);
  return { key, vendor: r.vendor, no: r.invoice_no, cents: Math.round(Number(r.amount) * 100), due: due({}), dueLong: due({ year: "numeric" }), dueIso: r.due_date, ...(held ? { held } : {}) };
});
export const SIGNED = DEMO_INVOICES.find((i) => i.key === "clean")!;
/** The record the sample bills on Home come from. */
const SAMPLES_REC = "cloud/src/engine/samples.gen.ts";
/** What the seal rests on before the engine has written any terms: the sample invoice's own row. */
export const SAMPLE_SHA256 = createHash("sha256").update(JSON.stringify(SAMPLES.find((s) => s.key === "clean")!.row)).digest("hex");

/** The example's changed cent: the same row with one cent more. Its half of the seal is drawn from this. */
export const SAMPLE_ASKED_SHA256 = createHash("sha256").update(JSON.stringify({ ...SAMPLES.find((s) => s.key === "clean")!.row, amount: ((SIGNED.cents + 1) / 100).toFixed(2) })).digest("hex");

export const euros = (cents: number) => `€${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const euro = (n: number) => `€${n.toLocaleString("en-US")}`;

/** Every word the demo shows, in one place (held to the site's plain-words rules by test/home-demo.test.ts). */
export const DEMO_COPY = {
  example: "Example", full: "Open the full demo", pause: "Pause the example", play: "Play the example",
  idle: "Above your {limit} limit", shows: { sign: "Face ID signs", pay: "Signed", cent: "One cent changed", refuse: "Refused" },
  seal: { waiting: "An example: empty rings, before the payment is signed.", signing: "An example: the seal of a payment once it is signed.", refused: "An example: the seal in two halves, because one cent was changed." },
} as const;

/** The window's words: the limit, who decides, and why a held invoice is held. */
export const WINDOW_COPY = {
  limit: "Purser pays alone up to", raise: "Only you can raise it, with Face ID.", alone: "Pays by itself", asks: "Asks you", held: "Held", why: "Why", next: "What happens next",
} as const;

const FACE = "M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1M15 9v1M9 15c1.7 1.3 4.3 1.3 6 0";

/** The demo as served: complete and readable before any script runs. */
export function demoHtml(): string {
  const C = DEMO_COPY, svg = (d: string) => `<svg viewBox="0 0 24 24"><path pathLength="1" d="${d}"/></svg>`;
  return `<div class="demo" id="${DEMO_ID}" data-rec="${SAMPLES_REC}"><h2 class="vh">Demo</h2>
<div class="d-stage"><button type="button" class="d-pause" id="d-pause" aria-label="${esc(C.pause)}" hidden></button><div class="d-seal" id="d-seal" role="img" aria-label="${esc(C.seal.waiting)}"></div>
<div class="pay"><p class="ex">${esc(C.example)}</p><p class="who">${esc(SIGNED.vendor)}</p><p class="am" id="d-am">${esc(euros(SIGNED.cents))}</p><p class="d"><span class="d-mk" aria-hidden="true">${svg(FACE)}${svg("M20 6 9 17l-5-5")}${svg("M18 6 6 18M6 6l12 12")}</span><span id="d-say">${esc(C.idle.replace("{limit}", euro(DEMO_LIMIT.start)))}</span></p></div></div>
<div class="go"><a class="btn accent" id="d-go" href="${TRY_FULL_URL}">${esc(C.full)}</a></div>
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
/* "Example" is for a screen reader; the eye has the button that says Try it yourself (23 Dec 2026, the owner: no small grey text). */
.pay .ex { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
/* The example's one control: what moves by itself can be stopped. */
.d-pause { position: absolute; z-index: 4; right: 1%; bottom: 1%; width: 44px; height: 44px; padding: 0; border: 0; border-radius: 12px; background: none; color: var(--muted); cursor: pointer; display: grid; place-items: center; } .d-pause[hidden] { display: none; }
.d-pause::before { content: ""; box-sizing: border-box; width: 12px; height: 14px; border: solid currentColor; border-width: 0 4px; } .d-pause[data-stopped]::before { width: 0; height: 0; border-width: 7px 0 7px 12px; border-color: transparent transparent transparent currentColor; }
.d-pause:hover { color: var(--text); } .d-pause:focus-visible { outline: 3px solid var(--text); outline-offset: -2px; }
.pay .who { font-size: clamp(14px, 2.15cqw, 16px); font-weight: 600; }
.pay .am { font-size: 6.75cqw; font-stretch: 104%; font-weight: 740; letter-spacing: -.045em; line-height: 1.1; margin: 1px 0 3px; white-space: nowrap; font-variant-numeric: lining-nums; }
.pay .am u { text-decoration-thickness: .08em; text-underline-offset: .1em; }
.pay .d { display: flex; align-items: center; justify-content: center; gap: 8px; font-size: clamp(17px, 2.75cqw, 21px); font-weight: 640; letter-spacing: -.015em; line-height: 1.6; white-space: nowrap; }
/* The sign of what happens, beside its words. */
.d-mk { display: none; } .d-mk svg { display: none; width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
.demo[data-show="sign"] .d-mk, .demo[data-show="pay"] .d-mk, .demo[data-show="refuse"] .d-mk { display: block; line-height: 0; } .demo[data-show="sign"] .d-mk svg:nth-child(1), .demo[data-show="pay"] .d-mk svg:nth-child(2), .demo[data-show="refuse"] .d-mk svg:nth-child(3) { display: block; }
.demo[data-show="pay"] .pay .d { color: var(--ok); } .demo:is([data-show="refuse"], [data-show="cent"]) .pay :is(.d, .am) { color: var(--bad); }
@media (prefers-reduced-motion: no-preference) {
  .demo[data-show] .d { animation: d-in .45s cubic-bezier(.2, .8, .2, 1) both; } .demo[data-show="sign"] .d-mk svg { animation: d-look 1.1s ease-in-out 4 alternate; } .demo:is([data-show="pay"], [data-show="refuse"]) .d-mk path { stroke-dasharray: 1; animation: d-draw .5s .15s ease-out both; }
  .demo[data-show="cent"] .pay .am { animation: d-nudge .5s ease-out both; }
}
@keyframes d-in { from { opacity: 0; transform: translateY(8px); } } @keyframes d-look { to { opacity: .35; transform: scale(.88); } } @keyframes d-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } } @keyframes d-nudge { 25% { transform: translateX(-5px); } 50% { transform: translateX(4px); } 75% { transform: translateX(-2px); } }
.go { position: absolute; z-index: 3; left: 50%; top: 56.2cqw; transform: translateX(-50%); }
.go .btn { height: clamp(44px, 6.7cqw, 50px); padding: 0 clamp(14px, 6cqw - 20px, 24px); font-size: clamp(15px, 2.3cqw, 17px); white-space: nowrap; }
/* A narrow window: the button leaves the seal and stands under it, as wide as a thumb needs. */
@media (max-width: 1180px) {
  .pay { width: 60cqw; bottom: auto; top: 48.6cqw; transform: translate(-50%, -50%); } .pay .who { font-size: max(14px, 2.9cqw); } .pay .am { font-size: 9.1cqw; margin: 0 0 2px; } .pay .d { font-size: max(16px, 4.2cqw); }
  .go { position: relative; left: auto; top: auto; transform: none; display: flex; justify-content: center; margin-top: 12px; padding: 0 10px; } .go .btn { flex: 0 1 350px; height: 54px; font-size: 17px; }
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

/**
 * The page's script for the demo: it plays the example. The drawing (src/ui/plate.ts) reads root.seal and takes its place
 * (told); where it cannot run, the still for the state stands there. It asks no server and keeps nothing.
 */
export const DEMO_JS = `(() => {
  const root = document.getElementById(${JSON.stringify(DEMO_ID)}); if (!root) return;
  const C = ${JSON.stringify(DEMO_COPY)}, NOW = ${JSON.stringify(euros(SIGNED.cents))}, MORE = ${JSON.stringify(euros(SIGNED.cents + 1))}, SHA = ${JSON.stringify(SAMPLE_SHA256)}, ASKED = ${JSON.stringify(SAMPLE_ASKED_SHA256)};
  const by = (id) => document.getElementById(id), am = by("d-am"), say = by("d-say"), halt = by("d-pause"), box = by("d-seal");
  const seal = root.seal = { now: null, told: null, due: true, word: null };
  const paint = (state) => {
    root.dataset.seal = state; root.dataset.keys = "passkey,pq"; box.setAttribute("aria-label", C.seal[state]);
    seal.now = { sha: SHA, asked: ASKED, state, signatures: "passkey,pq" }; if (seal.told) seal.told(seal.now);
  };
  paint("waiting");
  if (typeof IntersectionObserver !== "function" || typeof matchMedia !== "function") return;
  // The step, its words, what the drawing shows (none: as it was), how long it stands, and whether a cent was changed.
  const X = C.shows, story = [["wait", ${JSON.stringify(DEMO_COPY.idle.replace("{limit}", euro(DEMO_LIMIT.start)))}, "waiting", 2600], ["sign", X.sign, "signing", 5400], ["pay", X.pay, "", 2600], ["cent", X.cent, "", 1900, true], ["refuse", X.refuse, "refused", 5200, true]];
  let i = 0, timer = 0, stopped = true;
  const turn = () => {
    if (stopped) return; if (document.hidden || (i === 1 && !("ahead" in root.dataset))) { timer = setTimeout(turn, document.hidden ? 1200 : 300); return; }
    const [what, words, state, ms, cent] = story[i]; i = (i + 1) % story.length;
    root.dataset.show = what; say.textContent = words; if (state) paint(state);
    if (cent) { const u = document.createElement("u"); u.textContent = MORE.slice(-1); am.replaceChildren(MORE.slice(0, -1), u); } else am.textContent = NOW;
    timer = setTimeout(turn, ms);
  };
  const face = () => { halt.setAttribute("aria-label", stopped ? C.play : C.pause); halt.toggleAttribute("data-stopped", stopped); };
  // The later pictures wait for the page: asked for (data-ahead, src/ui/plate.ts) a moment after it has loaded, by when a
  // drawing has mostly taken their place, and nothing is signed before that.
  const ahead = () => { root.dataset.ahead = ""; }, loading = document.readyState === "loading" || document.readyState === "interactive";
  let asked = false;
  const play = () => { stopped = false; face(); turn(); if (asked) return; asked = true;
    if (loading && document.readyState !== "complete") addEventListener("load", () => setTimeout(ahead, 900), { once: true }); else ahead();
  };
  // The names under the buttons stop with it.
  halt.addEventListener("click", () => { if (stopped) play(); else { stopped = true; clearTimeout(timer); face(); } document.documentElement.toggleAttribute("data-still", stopped); });
  halt.hidden = false; face();
  // By itself once it is in view, but never for a person who asked for less motion: they have the button.
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); if (stopped) play(); } }, { threshold: .4 }); o.observe(root);
})();`;
