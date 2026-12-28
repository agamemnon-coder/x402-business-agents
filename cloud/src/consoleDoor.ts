// How the platform owner's page looks (27 Dec 2026; the owner: "make the screen a bit nicer too"): one glass card in the
// middle under a soft light, Purser's mark, one large button and two smaller ways in; behind it the same calm width. Its
// own part, last in the page's styles, under body.pf: the console's own look (./consoleLook.ts) sets every button and card.
// Behind the card turns the site's Earth (../../src/ui/globe.ts), with the day and night of now; it stands still under
// reduced motion. Its places are ones the repository states: Amsterdam, where Purser is made, and San Francisco, where it won.
import { globeScript } from "../../src/ui/globe.js";

const P = "html body.signed-out.pf", V = `${P} #view#view`, D = `${V} .pfdoor`;

export const DOOR_JS = `function pfGlobe(){${globeScript({ selector: "canvas.pfsky", places: [[4.9, 52.37, "", true], [-122.4, 37.8, "", false]], view: [-48, 20, 10], horizon: [[900, 0.5, 0.3, 0.46, 1000, 0.16], [0, 0.5, 0.56, 0.86, 560, 0.16]], labels: false, stars: [160, ".pfdoor"] })}}`;

export const DOOR_CSS = `
${P} { display: block; min-height: 100vh; min-height: 100svh; background: radial-gradient(54rem 30rem at 50% -6rem, color-mix(in srgb, var(--accent) 24%, transparent), transparent 72%), radial-gradient(38rem 28rem at 92% 108%, color-mix(in srgb, var(--accent) 14%, transparent), transparent 72%), var(--bg) !important; background-attachment: fixed !important; }
${P} main { display: block; width: auto; max-width: 1120px; margin: 0 auto; padding: clamp(20px, 5vh, 48px) 20px 56px; background: none; } ${V} { max-width: none; margin: 0; padding: 0; }
${V} .pfsky { position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 0; pointer-events: none; opacity: .85; }
${D} { position: relative; z-index: 1; max-width: 440px; margin: clamp(0px, 8vh, 96px) auto 0; padding: 40px 36px 24px !important; text-align: center; border: 1px solid color-mix(in srgb, var(--accent) 24%, var(--border)) !important; border-radius: 26px !important; background: color-mix(in srgb, var(--surface) 82%, transparent) !important; -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px); box-shadow: 0 34px 90px -34px color-mix(in srgb, var(--accent) 55%, transparent), 0 20px 50px -28px rgba(6, 16, 32, .55) !important; }
${D} .pfmark { display: grid; place-items: center; width: 64px; height: 64px; margin: 0 auto 22px; border-radius: 20px; color: #fff; background: linear-gradient(145deg, #14aaa4, #075e63); box-shadow: 0 16px 32px -12px rgba(7, 126, 128, .75), inset 0 1px 0 rgba(255, 255, 255, .3); } .pfmark .ic, .pfmark .ic svg { display: block; width: 30px; height: 30px; }
${D} h1 { margin: 0 0 8px; font-size: 30px; } ${D} > p { margin: 0 0 26px; text-wrap: balance; }
${D} > .btn { width: 100%; height: 56px; justify-content: center; margin: 0; border-radius: 16px; font-size: 16.5px; }
${D} .btn { transition: transform .15s ease, box-shadow .15s ease; } ${D} :is(#pf-face, .pfways .btn):hover:not(:disabled) { transform: translateY(-1px); } ${D} .pfways .btn:hover:not(:disabled) { box-shadow: inset 0 0 0 1.5px var(--accent) !important; }
${D} .pfways { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; } ${D} .pfways .btn { width: 100%; height: 88px; margin: 0; padding: 0 8px; flex-direction: column; justify-content: center; gap: 9px; border-radius: 16px; background: color-mix(in srgb, var(--text) 4%, transparent); } .pfways .ic { color: var(--accent); } .pfways .ic svg { width: 22px; height: 22px; }
${D} .pfcode { margin-top: 14px; padding: 18px; border-radius: 16px; background: var(--sunken); } ${D} .pfcode[hidden] { display: none; } ${D} .pfcode p { margin: 0; font-size: 14px; text-wrap: balance; } ${D} .pfin { gap: 10px; margin-top: 14px; }
${D} .pfcode .field { flex: 1 1 auto; width: 100%; min-width: 0; height: 52px; font-size: 22px; font-weight: 600; letter-spacing: .1em; text-align: center; } ${D} .pfcode .btn { height: 52px; margin: 0; width: auto; border-radius: 12px; }
${D} > [role="status"]:not(:empty) { margin-top: 14px; } ${D} > [role="status"] .btn { width: 100%; height: 48px; margin: 10px 0 0; justify-content: center; border-radius: 14px; }
${D} .pffirst { margin-top: 26px; padding-top: 16px; border-top: 1px solid var(--border); } ${D} .pffirst summary { display: inline-block; padding: 4px 8px; cursor: pointer; color: var(--muted); font-size: 14px; } ${D} .pffirst p { margin: 10px 0 0; } ${D} .pffirst .pfin { flex-wrap: wrap; } ${D} .pffirst .field { flex: 1 1 100%; width: 100%; } ${D} .pffirst .btn { width: 100%; height: 48px; margin: 0; justify-content: center; border-radius: 12px; }
${V} .card:not(.pfdoor) { background: color-mix(in srgb, var(--surface) 90%, transparent) !important; } ${V} .pk-tabs { margin-top: 24px; }
${V} #pf-alarms.calm { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px; } ${V} #pf-alarms.calm .note-ok { margin: 0; padding: 5px 14px; border-radius: 999px; background: color-mix(in srgb, var(--ok) 16%, transparent) !important; color: var(--ok) !important; }
@media (hover: none) and (pointer: coarse) { ${D} #pf-phone { display: none; } ${D} .pfways { grid-template-columns: 1fr; } ${D} .pfways .btn { height: 54px; flex-direction: row; } }
@media (max-width: 640px) { ${D} { margin-top: 2vh; padding: 32px 22px 18px !important; } ${D} .pfcode .pfin { flex-wrap: wrap; } ${D} .pfcode .btn { width: 100%; justify-content: center; } }
@media (prefers-reduced-motion: no-preference) { ${D} { animation: pfin .4s ease-out both; } } @keyframes pfin { from { opacity: 0; transform: translateY(10px); } }
`;
