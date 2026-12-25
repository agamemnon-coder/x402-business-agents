// Home's first screen and the two sections under it (24 Dec 2026, chosen from the design lab, scripts/design-lab/):
//   1. Paper: bills on a desk. Small ones leave by themselves, paid. The big one waits until you take the pen.
//   2. One limit on an example month: "Purser pays 21. You sign 3." The line moves by hand; what is held whatever the limit is
//      stands under it, in the words of ./homeDemo.ts.
//   3. One cent more: the signature no longer fits. A real signature, by a key this browser makes for it and forgets. It is
//      never called the visitor's passkey.
// What moves: src/ui/paper.ts, one cached file. Without it everything here stands and reads: the sheets, the pen, the month
// with its limit at €500. No inline style anywhere (the page's policy allows none), so the bars' heights are rules.
// English for Home, Dutch for /nl. Bills are named by what they are for, never by a made-up firm; the figures are an example.
import { readFileSync } from "node:fs";
import { DESK, PAPER_HAND, PEN_STILL } from "../ui/paper.js";
import { versioned } from "../ui/assetVersions.js";
import { THREAD_CSS, threadDefs, threadHtml } from "../ui/thread.js";
import { HELD_WORDS } from "./homeDemo.js";
import { TRY_FULL_URL, esc } from "./ui.js";

export type PaperLang = "en" | "nl";
/** The example's record: every bill and the limit, and that it is made up. The page's figures come from here only. */
export const PAPER_REC = "docs/demo/example-month.json";
const REC = JSON.parse(readFileSync(new URL(`../../${PAPER_REC}`, import.meta.url), "utf8")) as { limit: string; bills: { en: string; nl: string; amount: string }[]; more_amounts: string[] };
const toCents = (amount: string): number => Math.round(Number(amount) * 100);
/** What each bill on the desk is for, in cents, small to large; the last is the big one. */
export const PAPER_BILLS: readonly { en: string; nl: string; cents: number }[] = REC.bills.map((b) => ({ en: b.en, nl: b.nl, cents: toCents(b.amount) }));
export const PAPER_BIG = PAPER_BILLS[PAPER_BILLS.length - 1]!.cents, PAPER_LIMIT = toCents(REC.limit);
/** The example month: those twelve and twelve more small ones. */
export const PAPER_MONTH: readonly number[] = [...PAPER_BILLS.map((b) => b.cents), ...REC.more_amounts.map(toCents)].sort((a, b) => a - b);

/** Every word, in one place. */
export const PAPER_COPY = {
  en: {
    full: "Open the full demo", real: "Now with your real Face ID", short: "Use your Face ID", sign: "Sign here", label: "Sign the example bill of {big}", waits: "Waits for you", paid: "Paid", alone: "Purser pays this", signed: "Signed", pause: "Pause the example", play: "Play the example",
    stage: "An example. Small bills leave a pile, paid. The bill of {big} stays until you sign it.",
    pays: "Purser pays {n}.", signs: "You sign {n}.", limit: "Your limit", month: "An example month. Each bar is one bill.",
    held: "Held", rows: [
      { name: "A new supplier", why: HELD_WORDS.new_supplier.why, next: HELD_WORDS.new_supplier.next },
      { name: "A changed bank account", why: HELD_WORDS.possible_fraud.why, next: HELD_WORDS.possible_fraud.next }],
    wrong: "Something wrong? You can stop all payments at once.", more: "How that holds",
    cent: ["One cent more?", "Not paid."], yours: "What you signed", bank: "What the bank gets", same: "The same. Paid.", off: "Not what you signed. Not paid.", add: "Add one cent", back: "Put it back", key: "Checked just now with a throwaway key, not your passkey.",
  },
  nl: {
    full: "Probeer de demo", real: "Nu met je echte Face ID", short: "Nu met Face ID", sign: "Teken hier", label: "Teken de voorbeeldrekening van {big}", waits: "Wacht op jou", paid: "Betaald", alone: "Purser betaalt dit", signed: "Getekend", pause: "Zet het voorbeeld stil", play: "Speel het voorbeeld af",
    stage: "Een voorbeeld. Kleine rekeningen gaan betaald van de stapel. De rekening van {big} blijft liggen tot jij tekent.",
    pays: "Purser betaalt er {n}.", signs: "Jij tekent er {n}.", limit: "Jouw limiet", month: "Een voorbeeldmaand. Elke balk is één rekening.",
    held: "Vastgehouden", rows: [
      { name: "Een nieuwe leverancier", why: "Niemand in je bedrijf heeft de bankrekening van deze leverancier nog gecontroleerd. Daarom wordt er niets aan betaald.", next: "Iemand vraagt het rekeningnummer na bij de leverancier. Jij voegt de leverancier toe met Face ID, en de factuur kan door." },
      { name: "Een gewijzigde bankrekening", why: "Deze leverancier werd altijd op een andere rekening betaald. Een gewijzigde rekening is een bekend teken van factuurfraude.", next: "Bel de leverancier op het nummer dat je al had, niet op het nummer van de factuur. Pas daarna tekent iemand voor de nieuwe rekening." }],
    wrong: "Gaat er iets mis? Je stopt alle betalingen in één keer.", more: "Hoe dat werkt",
    cent: ["Eén cent meer?", "Niet betaald."], yours: "Wat jij tekende", bank: "Wat de bank krijgt", same: "Hetzelfde. Betaald.", off: "Niet wat jij tekende. Niet betaald.", add: "Tel er één cent bij", back: "Zet het terug", key: "Net gecontroleerd met een wegwerpsleutel, niet met je passkey.",
  },
} as const;
const ASK: Record<PaperLang, { why: string; next: string }> = { en: { why: "Why", next: "What happens next" }, nl: { why: "Waarom", next: "Wat er dan gebeurt" } };

/** Cents in the page's own way of writing money. */
export const paperEuros = (cents: number, lang: PaperLang): string => `€${(cents / 100).toLocaleString(lang === "nl" ? "nl-NL" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** How high a bill stands in the month, in percent: the same rule in src/ui/paper.ts (test/home-paper.test.ts holds the two together). */
export const paperHeight = (cents: number): number => 1.5 + 98.5 * Math.pow(Math.min(1.09, cents / PAPER_BIG), .72) / 1.09;

/** The first screen's desk: complete before any script. `id="demo"` is the place the example always had. */
export function paperHtml(lang: PaperLang = "en"): string {
  const C = PAPER_COPY[lang], big = paperEuros(PAPER_BIG, lang), last = PAPER_BILLS[PAPER_BILLS.length - 1]!, fill = (s: string) => s.replace("{big}", big);
  const words = { lang, big: PAPER_BIG, real: C.short, bills: PAPER_BILLS.map((b) => [b[lang], b.cents]), sign: C.sign, waits: C.waits, paid: C.paid, alone: C.alone, signed: C.signed, pause: C.pause, play: C.play, pays: C.pays, signs: C.signs, same: C.same, off: C.off, more: C.add, back: C.back };
  const slip = (i: number) => { const b = PAPER_BILLS[i]!; return `<div class="p-slip" data-paid="${esc(C.paid)}"><b>${esc(b[lang])}</b><em>${esc(C.alone)}</em><span>${paperEuros(b.cents, lang)}</span></div>`; };
  return `${threadDefs()}<div class="demo pp" id="demo" data-rec="${PAPER_REC}" data-paper="${esc(JSON.stringify(words))}"><canvas id="p-desk" aria-hidden="true"></canvas>
<div class="p-stage" id="p-stage"><p class="vh">${esc(fill(C.stage))}</p><div class="p-flat" id="p-flat" aria-hidden="true">${[2, 1, 4].map(slip).join("")}<div class="p-big" id="p-big"><b>${esc(last[lang])}</b>${threadHtml("th-bill")}<strong>${big}</strong><em>${esc(C.waits)}</em><i><svg class="p-tick" viewBox="0 0 24 20" aria-hidden="true"><path pathLength="1" d="M2 11l7 7L22 2"/></svg><span id="p-line">${esc(C.sign)}</span></i></div></div><div class="p-pen" id="p-pen" aria-hidden="true"></div>
<button type="button" class="p-sign" id="p-sign" aria-label="${esc(fill(C.label))}" hidden></button><button type="button" class="d-pause" id="d-pause" aria-label="${esc(C.pause)}" hidden></button><a class="btn primary p-real" id="p-real" href="${TRY_FULL_URL}" hidden>${esc(C.real)}</a></div></div>`;
}
/** The way into the full demo, among the first screen's buttons. */
export const paperGoHtml = (lang: PaperLang = "en"): string => `<a class="btn" id="d-go" href="${TRY_FULL_URL}">${esc(PAPER_COPY[lang].full)}</a>`;

/** "Purser pays 21. You sign 3.": one limit, a month of bills, and what is held whatever the limit is. */
export function monthHtml(lang: PaperLang = "en", security = "security"): string {
  const C = PAPER_COPY[lang], A = ASK[lang], signs = PAPER_MONTH.filter((c) => c > PAPER_LIMIT).length, n = (s: string, v: number) => esc(s.replace("{n}", String(v))), at = `€${PAPER_LIMIT / 100}`;
  return `<section class="part" id="how" aria-labelledby="h-how" data-rec="${PAPER_REC}"><div class="wrap"><h2 id="h-how">${n(C.pays, PAPER_MONTH.length - signs)}<br>${n(C.signs, signs)}</h2>
<div class="p-month" id="p-month"><label class="vh" for="p-range">${esc(C.limit)}</label><input type="range" id="p-range" min="0" max="2000" step="50" value="${PAPER_LIMIT / 100}" aria-valuetext="${at}"><div class="p-bars" aria-hidden="true">${PAPER_MONTH.map((c) => `<i data-c="${c}"${c > PAPER_LIMIT ? ' class="me"' : ""}></i>`).join("")}</div><div class="p-cut" id="p-cut" aria-hidden="true"><span class="p-grip" id="p-grip"><svg viewBox="0 0 12 20"><path d="M2 7l4-4 4 4M2 13l4 4 4-4"/></svg><span class="p-lim">${esc(C.limit)}</span><span id="p-cutn">${at}</span></span></div></div><div class="p-under"><p>${esc(C.month)}</p><p>${esc(C.wrong)} <a href="${esc(security)}">${esc(C.more)}</a></p></div>
<div class="p-rows">${C.rows.map((r) => `<details><summary><b>${esc(r.name)}</b><span>${esc(C.held)}</span></summary><p><b>${esc(A.why)}</b> ${esc(r.why)}</p><p><b>${esc(A.next)}</b> ${esc(r.next)}</p></details>`).join("")}</div></div></section>`;
}

/** One cent more: two sheets against the light. As served it shows the refusal; the script starts from the bill that fits. */
export function centHtml(lang: PaperLang = "en"): string {
  const C = PAPER_COPY[lang], big = paperEuros(PAPER_BIG, lang), who = PAPER_BILLS[PAPER_BILLS.length - 1]![lang];
  const sheet = (cls: string, head: string, id: string, extra = "", last = big.slice(-1)) => `<div class="p-sheet ${cls}"><p>${esc(head)}</p><b>${esc(who)}</b><strong${id}>${big.slice(0, -1)}<i>${last}</i></strong>${extra}</div>`;
  return `<section class="part" id="cent" aria-labelledby="h-cent" data-rec="${PAPER_REC}"><div class="wrap p-cent"><div><h2 id="h-cent">${C.cent.map(esc).join("<br>")}</h2><p class="p-say no" id="p-fits" role="status">${esc(C.off)}</p><button type="button" class="btn" id="p-add" hidden>${esc(C.add)}</button><p class="p-key" id="p-key" hidden>${esc(C.key)}</p></div>
<div class="p-light on" id="p-light" data-fits="0">${sheet("under", C.yours, "", '<svg viewBox="0 0 100 38" aria-hidden="true"><path id="p-mine" d="' + PAPER_HAND + '"/></svg>')}${sheet("over", C.bank, ' id="p-over"', "", "1")}</div></div></section>`;
}

const pen = (theme: "light" | "dark") => `--p-pen: url("/assets/${versioned(PEN_STILL[theme])}");`, R = (v: number) => `calc(var(--R) * ${Number(v.toFixed(4))})`;
// Where the nib waits, seen by the desk's camera (src/ui/paper.ts see()), for the first paint.
const NIB = { x: .0834, y: .409 };
export const PAPER_CSS = `${THREAD_CSS}.pp { --p-ink: #0b1c2c; --p-teal: #007f78; } .pp, .th-end { ${pen("light")} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) :is(.pp, .th-end) { ${pen("dark")} } } :root[data-theme="dark"] :is(.pp, .th-end) { ${pen("dark")} }
/* The end of the thread: the same pen, its nib where the lines have become one. */
.th-end { --R: 270px; } .th-end i { position: absolute; left: calc(75% - ${R(PEN_STILL.x)}); top: calc(135px - ${R(PEN_STILL.y - .062)}); width: ${R(PEN_STILL.w)}; height: ${R(PEN_STILL.h)}; background: var(--p-pen) 0 0 / 100% 100% no-repeat; } @media (max-width: 820px) { .th-end { --R: 200px; } .th-end i { left: calc(50% - ${R(PEN_STILL.x)}); } .th-end svg { width: 66.67%; top: 85px; height: 100px; } }
.hero .pp { width: auto; margin: 0; container-type: normal; position: static; justify-self: stretch; align-self: stretch; }
.hero.hero .wrap { min-height: min(812px, 100vh - 88px); }
#p-desk { position: absolute; left: 0; top: -88px; width: 100%; height: calc(100% + 88px); pointer-events: none; opacity: 0; } .pp[data-live="full"] #p-desk { opacity: 1; }
.p-stage { position: relative; height: 100%; min-height: 640px; --R: 306px; --up: 12px; left: 26px; }
/* The desk, in the drawing's own camera: ${DESK.cam} units away, leaning ${DESK.tilt} degrees, turned ${DESK.turn}. */
.p-flat { position: absolute; left: 50%; top: calc(50% - var(--up)); width: 0; height: 0; transform-style: preserve-3d; transform: perspective(${R(DESK.cam)}) rotateX(${DESK.tilt}deg) rotateZ(-${DESK.turn}deg); } .pp[data-live="full"] :is(.p-flat, .p-pen) { visibility: hidden; }
.p-big, .p-slip { position: absolute; background: #fbfdfd; color: var(--p-ink); user-select: none; -webkit-user-select: none; }
.p-big { left: ${R(-DESK.bigW / 2)}; top: ${R(-DESK.bigH / 2)}; width: ${R(DESK.bigW)}; height: ${R(DESK.bigH)}; padding: ${R(.11)}; box-shadow: 0 1px 0 #c3d0d4, -4px 26px 44px -8px rgb(9 40 52 / .32); }
.p-big b { display: block; font-size: ${R(.094)}; font-weight: 640; line-height: 1.5; } .p-big .th-bill { position: absolute; left: 0; top: ${R(.256)}; height: ${R(.17)}; }
.p-tick { display: none; width: ${R(.075)}; height: ${R(.062)}; margin-right: ${R(.03)}; overflow: visible; vertical-align: -.02em; fill: none; stroke: var(--p-ink); stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; } .p-tick path { stroke-dasharray: 1; } i:has(> .done) .p-tick { display: inline-block; } @media (prefers-reduced-motion: no-preference) { i:has(> .done) .p-tick path { animation: p-tick .45s .15s cubic-bezier(.5, 0, .3, 1) both; } } @keyframes p-tick { from { stroke-dashoffset: 1; opacity: 0; } 8% { opacity: 1; } to { stroke-dashoffset: 0; } }
.p-big strong { display: block; margin: ${R(.26)} 0 0 ${R(-.01)}; font-size: ${R(.245)}; font-stretch: 112%; font-weight: 720 !important; letter-spacing: -.045em; line-height: 1.15; white-space: nowrap; } .p-big em { display: block; font-style: normal; font-weight: 640; color: var(--p-teal); font-size: ${R(.07)}; }
.p-big > i { position: absolute; left: 8%; right: 8%; bottom: ${R(.13)}; border-top: 2px solid var(--p-ink); padding-top: ${R(.02)}; font-style: normal; font-weight: 640; font-size: ${R(.061)}; line-height: 1.4; color: var(--p-teal); text-align: right; } .p-big .p-dry { position: absolute; left: 7%; bottom: ${R(.06)}; width: 86%; height: ${R(.64)}; }
.p-slip { left: ${R(-1.13 - DESK.slipW / 2)}; top: ${R(.66 - DESK.slipH / 2)}; width: ${R(DESK.slipW)}; height: ${R(DESK.slipH)}; padding: ${R(.05)} ${R(.066)}; box-shadow: 0 1px 0 #c3d0d4, -2px 9px 16px -4px rgb(9 40 52 / .26); transform: translateZ(calc(var(--z, 1) * var(--R) * .014)) rotateZ(var(--t, -9deg)); }
.p-slip:nth-child(1) { --t: -6deg; --z: 3; } .p-slip:nth-child(2) { --t: -11deg; --z: 2; } .p-slip:nth-child(3) { --t: -8deg; }
.p-slip b { display: block; font-size: ${R(.075)}; font-weight: 640; line-height: 1.3; } .p-slip em { display: block; font-style: normal; font-weight: 640; font-size: ${R(.064)}; line-height: 1.35; color: var(--p-teal); } .p-slip span { position: absolute; left: ${R(.063)}; bottom: ${R(.05)}; font-size: ${R(.15)}; font-stretch: 112%; font-weight: 720; letter-spacing: -.045em; line-height: 1.2; } .p-slip.paid::after { content: attr(data-paid); position: absolute; right: ${R(.066)}; top: ${R(.03)}; font-size: ${R(.105)}; font-stretch: 112%; font-weight: 720; letter-spacing: -.04em; line-height: 1.3; color: var(--p-teal); }
:root[data-theme="dark"] :is(.p-big, .p-slip) { background: #dfe9ed; box-shadow: 0 0 0 1px #b9c8d0; } @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) :is(.p-big, .p-slip) { background: #dfe9ed; box-shadow: 0 0 0 1px #b9c8d0; } }
.p-pen { position: absolute; z-index: 1; left: calc(50% + var(--R) * ${(NIB.x - PEN_STILL.x).toFixed(4)}); top: calc(50% - var(--up) + var(--R) * ${(NIB.y - PEN_STILL.y).toFixed(4)}); width: ${R(PEN_STILL.w)}; height: ${R(PEN_STILL.h)}; background: var(--p-pen) 0 0 / 100% 100% no-repeat; pointer-events: none; }
.p-pen.away { transition: transform .5s cubic-bezier(.3, .8, .2, 1); }
.p-sign { position: absolute; z-index: 2; left: 0; top: 0; width: 300px; height: 140px; transform-origin: 0 0; margin: 0; padding: 0; border: 0; background: none; cursor: none; touch-action: none; border-radius: 10px; -webkit-tap-highlight-color: transparent; } .p-sign:focus-visible { outline: 3px solid var(--p-teal); outline-offset: 2px; }
.p-dry { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; } .p-dry path { fill: none; stroke: var(--p-ink); stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; }
.p-real { position: absolute; z-index: 3; left: 50%; bottom: 26px; transform: translateX(-50%); } .p-stage [hidden], .p-cent [hidden] { display: none; }
.d-pause { position: absolute; z-index: 4; right: 0; bottom: 30px; width: 44px; height: 44px; padding: 0; border: 0; border-radius: 12px; background: none; color: var(--muted); cursor: pointer; display: grid; place-items: center; }
.d-pause::before { content: ""; box-sizing: border-box; width: 12px; height: 14px; border: solid currentColor; border-width: 0 4px; } .d-pause[data-stopped]::before { width: 0; height: 0; border-width: 7px 0 7px 12px; border-color: transparent transparent transparent currentColor; } .d-pause:hover { color: var(--text); }

.p-month { position: relative; height: 360px; --mh: 360px; margin-top: 44px; touch-action: pan-y; cursor: ns-resize; user-select: none; -webkit-user-select: none; } .p-month input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; margin: 0; pointer-events: none; } .p-month:has(input:focus-visible) { outline: 3px solid var(--teal); outline-offset: 10px; border-radius: 12px; }
.p-bars { position: absolute; inset: 0; display: flex; align-items: flex-end; gap: 1.1%; border-bottom: 2px solid var(--text); } .p-bars i { flex: 1; background: var(--teal); transition: background-color .25s; } .p-bars i.me { background: var(--text); }
${PAPER_MONTH.map((c, i) => `.p-bars i:nth-child(${i + 1}) { height: ${paperHeight(c).toFixed(2)}%; }`).join(" ")}
.p-cut { position: absolute; left: 0; right: 0; bottom: 0; height: 0; border-top: 2px solid var(--text); transform: translateY(calc(var(--mh) * -${(paperHeight(PAPER_LIMIT) / 100).toFixed(4)})); }
.p-grip { position: absolute; left: 0; bottom: -2px; display: flex; align-items: center; gap: 12px; height: 60px; padding: 0 22px 0 18px; border-radius: 12px 12px 12px 0; background: var(--text); color: var(--bg); font-size: 32px; font-weight: 720; font-stretch: 112%; letter-spacing: -.04em; line-height: 1; white-space: nowrap; cursor: grab; touch-action: none; } .p-grip:active { cursor: grabbing; } .p-lim { font-size: 17px; font-weight: 600; font-stretch: 100%; letter-spacing: -.01em; } .p-grip svg { width: 13px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.p-under { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 40px; margin-top: 18px; } .p-under p { margin: 0; } .p-under a { color: inherit; text-underline-offset: 4px; white-space: nowrap; }
/* What is held whatever the limit is: two folds beside each other. */
.p-rows { margin-top: 34px; display: grid; grid-template-columns: 1fr 1fr; gap: 0 60px; align-items: start; } .p-rows details { border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); } .p-rows summary { display: flex; align-items: center; gap: 20px; min-height: 68px; font-size: 21px; cursor: pointer; list-style: none; } .p-rows summary::-webkit-details-marker { display: none; } .p-rows summary b { flex: 1; font-weight: 600; } .p-rows summary span { font-weight: 640; text-decoration: underline; text-decoration-thickness: 1.5px; text-underline-offset: 5px; }
.p-rows p { margin: 0; padding: 0 0 20px; max-width: 42em; }

.home #h-cent, #h-cent { font-size: min(68px, 5vw); } .p-cent { display: grid; grid-template-columns: minmax(0, 6fr) minmax(0, 6fr); gap: 60px; align-items: center; } .p-say { margin: 30px 0 28px; font-size: 24px; font-weight: 600; line-height: 1.35; color: var(--ok); } .p-say.no { color: var(--bad); } .p-key { margin: 22px 0 0; max-width: 24em; }
.p-light { position: relative; height: 580px; perspective: 2200px; } .p-sheet { position: absolute; left: 50%; top: 50%; width: 440px; height: 540px; margin: -270px 0 0 -220px; padding: 40px 38px; outline: 1px solid transparent; color: #0b1c2c; background: #fbfdfd; transform: rotateX(8deg) rotateY(-16deg) rotateZ(2deg); box-shadow: 0 40px 70px -24px rgb(9 40 52 / .28); }
.p-sheet p { margin: 0 0 108px; font-size: 18px; font-weight: 600; } .p-sheet b { display: block; font-size: 24px; } .p-sheet strong { display: block; font-size: 68px; font-weight: 720 !important; font-stretch: 112%; letter-spacing: -.045em; line-height: 1.2; white-space: nowrap; } .p-sheet strong i { display: inline-block; font-style: normal; }
.p-sheet.over { transform: rotateX(8deg) rotateY(-16deg) rotateZ(7deg) translate3d(110px, 46px, 120px); } .p-sheet.over p { text-align: right; } .p-light.on .under { transform: rotateX(4deg) rotateY(-9deg); } .p-light.on .over { transform: rotateX(4deg) rotateY(-9deg) translate3d(0, 0, 3px); background: transparent; box-shadow: none; }
.p-light[data-fits="0"] .over strong i { color: #c42f08; } .p-light[data-fits="0"] .under strong i { opacity: .22; } .p-sheet svg { position: absolute; left: 38px; bottom: 46px; width: 290px; overflow: visible; } .p-sheet path { fill: none; stroke: #0b1c2c; stroke-width: 1.1; stroke-linecap: round; stroke-linejoin: round; }
:root[data-theme="dark"] .p-sheet { box-shadow: none; } :root[data-theme="dark"] .p-sheet.under { background: #dfe9ed; } @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .p-sheet { box-shadow: none; } :root:not([data-theme="light"]) .p-sheet.under { background: #dfe9ed; } }
@media (prefers-reduced-motion: no-preference) { .p-sheet { transition: transform 1s cubic-bezier(.3, .8, .2, 1), background-color .5s; } }
/* Between a phone and a wide window: still side by side, the desk as large as its half. */
@media (min-width: 821px) and (max-width: 1180px) {
  .hero.hero .wrap { grid-template-columns: minmax(0, 43fr) minmax(0, 57fr); gap: 20px; min-height: 620px; } .hero.hero .hero-t { padding-top: 56px; } .hero.hero .hero-t h1 { font-size: 5.1vw; } .hero.hero .hero-t .l { font-size: 18px; margin: 24px 0 28px; max-width: 30vw; } .p-stage { min-height: 600px; --R: 226px; --up: 34px; left: 18px; }
}
@media (min-width: 821px) and (max-width: 999px) { .p-stage { --R: 186px; } .hero.hero .acts { flex-direction: column; align-items: flex-start; } }
@media (max-width: 820px) {
  /* Named rows: the desk has its room before its part of the page has come in, so nothing moves while it loads. */
  .hero.hero .wrap { min-height: 0; grid-template-rows: auto 500px; } .hero.hero h1 { grid-row: 1; } .hero.hero .pp { grid-row: 2; } .hero.hero .acts { grid-row: 3; } .hero.hero .hero-t .l { grid-row: 4; } .hero.hero .award { grid-row: 5; } .hero.hero .ww { grid-row: 6; } .hero .pp { margin: 0; } .p-stage { height: 500px; min-height: 0; --R: 216px; --up: 30px; left: 0; } .hero.hero .hero-t .l { margin: 24px 0 0; } .hero.hero .hero-t h1 { max-width: none; }
}
@media (max-width: 820px) {
  .hero.hero .wrap { grid-template-rows: auto 444px; } .p-stage { height: 444px; --R: 168px; --up: 44px; } .p-slip { left: ${R(-.58 - DESK.slipW / 2)}; top: ${R(1.06 - DESK.slipH / 2)}; } .hero.hero .hero-t h1 { font-size: min(50px, 11vw); } .d-pause { bottom: 0; } .hero.hero .acts { flex-wrap: nowrap; } .hero.hero .acts .btn { flex: 1; padding: 0 8px; }
  .p-month { height: 300px; --mh: 300px; margin-top: 32px; } .p-bars { gap: .8%; } .p-lim { font-size: 16px; } .p-grip { height: 50px; font-size: 25px; padding: 0 16px 0 13px; gap: 9px; } .p-rows { margin-top: 26px; grid-template-columns: minmax(0, 1fr); } .p-rows details + details { border-top: 0; } .p-rows summary { font-size: 18px; min-height: 64px; }
  .home #h-cent, #h-cent { font-size: min(43px, 11.4vw); } .p-cent { grid-template-columns: minmax(0, 1fr); gap: 16px; } .p-say { font-size: 21px; margin: 18px 0 20px; min-height: 1.35em; } .p-light { height: 400px; } .p-sheet { zoom: .64; }
}
@media (max-width: 360px) { .p-light { height: 330px; } .p-sheet { zoom: .5; } }
@media (max-width: 820px) and (max-height: 760px) { .hero.hero .wrap { grid-template-rows: auto 350px; } .p-stage { height: 350px; --R: 138px; --up: 24px; } .hero.hero .hero-t h1 { font-size: min(38px, 9.6vw); } }
`;

/** What a page that is not Home needs round these parts (/nl): Home has the same rules in its own style (./home.ts HOME_CSS). */
export const PAPER_PAGE_CSS = `
.hero { position: relative; overflow-x: clip; } .hero .wrap { display: grid; grid-template-columns: minmax(0, 560px) minmax(0, 1fr); gap: 40px; align-items: start; } .hero ~ section { position: relative; z-index: 2; }
.hero-t { position: relative; z-index: 3; padding-top: 84px; } .hero-t h1 { font-size: min(72px, 5vw); line-height: .98; margin: 0; text-wrap: balance; } .hero-t .l { font-size: 21px; line-height: 1.45; color: var(--muted); margin: 30px 0 34px; max-width: 21em; } .hero .acts { display: flex; gap: 14px; flex-wrap: wrap; }
.part { padding: 136px 0 0; } .part h2 { font-size: 68px; line-height: .96; max-width: 13em; margin: 0; }
@media (max-width: 820px) { .hero .wrap { grid-template-columns: minmax(0, 1fr); gap: 0; } .hero-t { display: contents; } .hero-t > * { position: relative; z-index: 3; } .hero-t h1 { order: 1; padding-top: 6px; font-size: min(54px, 11.6vw); } .hero .demo { order: 2; } .hero-t .l { order: 4; font-size: 18px; } .hero .acts { order: 3; gap: 10px; } }
@media (max-width: 820px) { .part { padding-top: 76px; } .part h2 { font-size: 43px; } }
`;
