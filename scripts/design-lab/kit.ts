// The design lab's shared shell (24 Dec 2026): the site's own header, tokens and typeface round a first screen and two
// sections. Nothing here is served by the live site; `npx tsx scripts/design-lab/serve.ts` shows it.
import { readFileSync } from "node:fs";
import { header, HEADER_CSS } from "../../src/redesign/ui.js";
import { MENU_CSS } from "../../src/ui/more.js";
import { SITE_BASE_CSS, SITE_TOKENS } from "../../src/ui/siteLook.js";

export type Lang = "en" | "nl";
export interface Direction { name: "paper" | "bar" | "line"; css: string; main: (lang: Lang) => string; scripts: string[]; data?: () => string }

export const read = (file: string): string => readFileSync(new URL(file, import.meta.url), "utf8");
/** Cents to the page's own way of writing money. */
export const eur = (cents: number, lang: Lang): string => `€${(cents / 100).toLocaleString(lang === "nl" ? "nl-NL" : "en-US", { minimumFractionDigits: 2 })}`;
export const BIG = 185000, LIMIT = 50000;
/** An example month at a small firm: what each bill is for, never a made-up company. */
export const BILLS: readonly (readonly [en: string, nl: string, cents: number])[] = [
  ["Coffee", "Koffie", 3650], ["Phone", "Telefoon", 4800], ["Internet", "Internet", 5900], ["Software", "Software", 8400], ["Packaging", "Verpakking", 12000], ["Insurance", "Verzekering", 18950],
  ["Fuel", "Brandstof", 22875], ["Cleaning", "Schoonmaak", 26500], ["Electricity", "Stroom", 31240], ["Accountant", "Boekhouder", 65000], ["Rent", "Huur", 145000], ["Van repair", "Reparatie bus", BIG],
];
export const T = {
  h1: ["AI pays your invoices. Your Face&nbsp;ID signs the big&nbsp;ones.", "AI betaalt je facturen. Jouw Face&nbsp;ID tekent de&nbsp;grote."],
  pilot: ["Book a pilot", "Boek een pilot"], test: ["Test money only, for now", "Voorlopig alleen testgeld"],
  real: ["Now with your real Face ID", "Nu met je echte Face ID"],
  one: ["You set one number.", "Jij kiest één bedrag."], cent: ["One cent more? Not paid.", "Eén cent meer? Niet betaald."],
  more: ["Add one cent", "Tel er één cent bij"], back: ["Put it back", "Zet het terug"],
} as const;
export const tr = (lang: Lang) => (pair: readonly [string, string] | readonly string[]): string => pair[lang === "nl" ? 1 : 0]!;

const BASE = `
:root { --gut: 40px; --amber: #a35c00; } :root[data-theme="dark"] { --amber: #f0b04a; }
@media (max-width: 820px) { :root { --gut: 20px; } }
*, *::before, *::after { box-sizing: border-box; }
.wrap { max-width: 1320px; margin: 0 auto; padding: 0 var(--gut); }
a { color: inherit; } :focus-visible { outline: 3px solid var(--teal); outline-offset: 3px; border-radius: 6px; }
main { overflow-x: clip; }
.hero { position: relative; } .hero h1 { font-size: min(76px, 5.4vw); }
.test { display: inline-flex; align-items: center; gap: 9px; margin: 0; font-size: 16px; font-weight: 560; color: var(--amber); } .test::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
.acts { display: flex; align-items: center; flex-wrap: wrap; gap: 18px 26px; margin-top: 36px; }
.sec { position: relative; padding: 150px 0; } .sec h2 { font-size: min(68px, 5vw); }
.big { margin: 0; font-weight: 720; font-stretch: 112%; letter-spacing: -.045em; line-height: 1; }
.vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.btn { transition: transform .16s var(--ease); } .btn:active { transform: scale(.98); }
.roll { display: inline-flex; } .roll i { position: relative; display: inline-block; font-style: normal; } .roll i b { display: block; font: inherit; } :root .roll i b { font-weight: inherit !important; } .roll i b + b { position: absolute; inset: 0; } .roll i b:only-child { position: static; }
[hidden] { display: none !important; }
@media (max-width: 820px) { .hero h1 { font-size: min(50px, 11.6vw); } .sec { padding: 92px 0; } .sec h2 { font-size: min(44px, 10.6vw); } .acts { margin-top: 26px; } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation: none !important; } }`;

/** The whole page. The words are in the HTML, so the first paint never waits for a script. */
export function page(d: Direction, lang: Lang, theme: "light" | "dark" | "auto"): string {
  const t = tr(lang);
  return `<!DOCTYPE html><html lang="${lang}"${theme === "dark" ? ' data-theme="dark"' : theme === "light" ? ' data-theme="light"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Purser: ${d.name}</title>
<link rel="icon" href="data:,"><link rel="preload" href="/font.woff2" as="font" type="font/woff2" crossorigin>
<style>@font-face { font-family: "Mona Sans"; src: url(/font.woff2) format("woff2"); font-weight: 200 900; font-stretch: 75% 125%; font-display: swap; }
${SITE_TOKENS}${SITE_BASE_CSS}${HEADER_CSS}${MENU_CSS}${BASE}${d.css}</style></head><body>
${header("home", undefined, lang)}<main id="main">${d.main(lang)}</main>
<script type="application/json" id="words">${JSON.stringify({ lang, limit: LIMIT, big: BIG, bills: BILLS.map((b) => [t(b as unknown as readonly string[]), b[2]]) })}</script>
${d.scripts.map((s) => `<script src="/${d.name}/${s}" defer></script>`).join("")}</body></html>`;
}
