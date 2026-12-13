// Purser Cloud's landing: what a visitor sees at the cloud's address before signing in (sign-in, first run, a passkey's
// enrolment). 13 Dec 2026, Max: "make the cloud landing page cinematic". Before: the name alone over a dotted Earth.
// Now one scene in Purser's navy, lit by the site's silk light (src/ui/silk.ts, the renderer Home and the site's pages
// use, unchanged):
//   - a thin, strong headline and one line on what Purser Cloud does, under the name;
//   - three clear choices: sign in with a passkey (the card beside it, its field focused), open the demo company as a
//     guest (#/guest, the console's own guest route) and start a pilot (the pilot's form on the site);
//   - a trust row of four facts, each with its proof: test money only (the site's records), Face ID over the exact
//     terms (docs/assurance.md), the post-quantum hybrid (docs/post-quantum.md), tenant isolation (docs/zero-trust.md);
//   - a live-looking product preview: the Overview as a tilted glass panel with the demo company's own figures, worked
//     out here from the committed guest seed (cloud/src/guest/seed.gen.ts, moneyLoop.gen.ts), never typed, and labelled
//     demo, made-up data and test money.
// Only the look: the card, the passkey, the guest way and the session are cloud/src/console.ts signInView's, unchanged.
// No style attribute and no markup from data: the figures are escaped at build time; the words are set as text in
// Dutch when the person chose Dutch. Under prefers-reduced-motion nothing moves: the silk is one still frame, the
// preview stands still. Under 1024 px the scene stacks: the words, the card, then the trust row and the preview.

import { SILK_CSS, SILK_HTML, silkScript } from "../../src/ui/silk.js";
import { t as tr } from "../../src/ui/i18n.js";
import { DESIGN_PARTNER_URL } from "../../src/config/brand.js";
import { SITE_ORIGIN } from "./siteHeader.js";
import { SEED_BATCHES } from "./guest/seed.gen.js";
import { DEMO_MONEY_LOOP } from "./guest/moneyLoop.gen.js";

const REPO = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";

/** The landing's words, English and Dutch (the English is the page's markup; the script sets the Dutch as text). */
export const LANDING_WORDS = {
  en: {
    h: "Agents pay. The CFO signs the exact terms.",
    sub: "Claude agents propose payments. Purser's code checks each one. Above your limit, the CFO signs the exact terms with Face ID.",
    go_label: "Get started", signin: "Sign in with passkey", demo: "Open the demo company", pilot: "Start a pilot",
    proof_label: "What holds", t1: "Test money only", t1s: "Airwallex sandbox · Alta testnet", t2: "Face ID over exact terms", t2s: "SHA-256 of the terms, by passkey",
    t3: "Post-quantum hybrid", t3s: "Ed25519 + ML-DSA-65", t4: "Tenant isolation", t4s: "The company's id on every query", proof: "Proof",
    p_label: "Preview: the demo company's Overview", p_title: "Overview", p_co: "Northwind Outdoor (demo company)", p_demo: "Demo · made-up data · test money",
    k_cash: "Cash position", k_cash_s: "EUR · from the ledger", k_wait: "Waiting for the CFO", k_paid: "Paid", inv_one: "{n} invoice", inv_many: "{n} invoices",
    f_h: "13-week cash forecast, EUR", c_sup: "Supplier", c_inv: "Invoice", c_amt: "Amount", c_st: "Status",
    s_waiting_cfo: "Waits for Face ID", s_needs_vendor: "New supplier: check", s_paid: "Paid",
    ph_h: "Approve on your phone", ph_s: "Only the CFO approves, with Face ID, over the exact terms.",
  },
  nl: {
    h: "Agents betalen. De CFO tekent de exacte voorwaarden.",
    sub: "Claude-agents stellen betalingen voor. De code van Purser controleert elke betaling. Boven jouw limiet tekent de CFO de exacte voorwaarden met Face ID.",
    go_label: "Aan de slag", signin: "Inloggen met passkey", demo: "Open het demobedrijf", pilot: "Start een pilot",
    proof_label: "Wat standhoudt", t1: "Alleen testgeld", t1s: "Airwallex-sandbox · Alta-testnet", t2: "Face ID over exacte voorwaarden", t2s: "SHA-256 van de voorwaarden, met passkey",
    t3: "Post-quantum hybride", t3s: "Ed25519 + ML-DSA-65", t4: "Gescheiden bedrijven", t4s: "Het id van het bedrijf op elke query", proof: "Bewijs",
    p_label: "Voorbeeld: het overzicht van het demobedrijf", p_title: "Overzicht", p_co: "Northwind Outdoor (demobedrijf)", p_demo: "Demo · verzonnen data · testgeld",
    k_cash: "Kaspositie", k_cash_s: "EUR · uit het grootboek", k_wait: "Wacht op de CFO", k_paid: "Betaald", inv_one: "{n} factuur", inv_many: "{n} facturen",
    f_h: "Kasprognose 13 weken, EUR", c_sup: "Leverancier", c_inv: "Factuur", c_amt: "Bedrag", c_st: "Status",
    s_waiting_cfo: "Wacht op Face ID", s_needs_vendor: "Nieuwe leverancier: controleren", s_paid: "Betaald",
    ph_h: "Keur goed op je telefoon", ph_s: "Alleen de CFO keurt goed, met Face ID, over de exacte voorwaarden.",
  },
} as const;
type WordKey = keyof typeof LANDING_WORDS.en;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** A word of the landing: English in the markup, its key for the Dutch. */
const w = (k: WordKey, tag = "span", cls = "") => `<${tag}${cls ? ` class="${cls}"` : ""} data-si="${k}">${esc(LANDING_WORDS.en[k] ?? k)}</${tag}>`;
/** Integer cents as the console writes them: "EUR 1,234.56" in English, "EUR 1.234,56" in Dutch. */
export const money = (cents: number, cur: string, lang: "en" | "nl"): string => {
  const whole = String(Math.floor(Math.abs(cents) / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, lang === "nl" ? "." : ",");
  return `${cur} ${cents < 0 ? "−" : ""}${whole}${lang === "nl" ? "," : "."}${String(Math.abs(cents) % 100).padStart(2, "0")}`;
};
const amount = (cents: number, cur: string) => `<span class="num" data-sinl="${esc(money(cents, cur, "nl"))}">${esc(money(cents, cur, "en"))}</span>`;
const count = (n: number) => `<span data-sic="${n}">${esc(LANDING_WORDS.en[n === 1 ? "inv_one" : "inv_many"].replace("{n}", String(n)))}</span>`;

interface SeedInvoice { id: string; vendor: string; invoice_no: string; currency: string; total: string; status: string; received_at: string }
const toCents = (s: string) => { const m = /^(\d+)\.(\d{2})$/.exec(s); if (!m) throw new Error(`not an amount: ${s}`); return Number(m[1]) * 100 + Number(m[2]); };

/** The preview's figures, from the committed guest seed: what a guest sees on opening the demo company. */
export function previewFigures() {
  const invoices = SEED_BATCHES.flatMap((b) => (Array.isArray(b.invoices) ? (b.invoices as SeedInvoice[]) : []));
  const of = (st: string) => invoices.filter((i) => i.status === st && i.currency === "EUR");
  const sum = (xs: SeedInvoice[]) => xs.reduce((n, i) => n + toCents(i.total), 0);
  const cash = DEMO_MONEY_LOOP.cash.find((c) => c.currency === "EUR");
  if (!cash) throw new Error("the demo's money loop has no EUR cash");
  const weeks = DEMO_MONEY_LOOP.forecast.weeks.map((wk) => wk.rows.find((r) => r.currency === "EUR")?.closing_cents ?? 0);
  const wait = of("waiting_cfo"), paid = of("paid");
  const rows = [...invoices].sort((a, b) => b.received_at.localeCompare(a.received_at)).slice(0, 4);
  return { cash: cash.cents, forecast: [cash.cents, ...weeks], wait: { n: wait.length, cents: sum(wait), first: wait[0] }, paid: { n: paid.length, cents: sum(paid) }, rows };
}

/** The forecast as one thin line over a soft area (an SVG drawn at build time from the figures; no style attribute). */
function spark(values: number[]): string {
  const W = 300, H = 64, lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, H - 6 - ((v - lo) / span) * (H - 14)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  return `<svg class="sp-chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="si-sp-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sp-s0"/><stop offset="1" class="sp-s1"/></linearGradient></defs><path class="sp-area" d="${line} L${W} ${H} L0 ${H} Z"/><path class="sp-line" d="${line}"/></svg>`;
}

const ICON: Record<string, string> = {
  flask: '<path d="M9 3h6"/><path d="M10 3v6.5L4.5 19a1.5 1.5 0 0 0 1.3 2.2h12.4a1.5 1.5 0 0 0 1.3-2.2L14 9.5V3"/><path d="M7.5 15h9"/>',
  face: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/>',
  atom: '<circle cx="12" cy="12" r="1"/><path d="M20.2 20.2c2-2-.4-7.7-5.4-12.6S3.8 1.8 1.8 3.8s.4 7.7 5.4 12.6 10.6 5.8 13 3.8z"/><path d="M15.7 15.7c4.5-4.5 6.6-9.8 4.5-11.9s-7.4 0-11.9 4.5-6.6 9.8-4.5 11.9 7.4 0 11.9-4.5z"/>',
  layers: '<path d="M12 2 2 7l10 5 10-5-10-5z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  arrow: '<path d="M7 17 17 7"/><path d="M7 7h10v10"/>',
};
const icon = (k: string) => `<svg class="si-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;

function proofRow(): string {
  const item = (ic: string, h: WordKey, s: WordKey, href: string) =>
    `<li><a class="si-pf" href="${esc(href)}" target="_blank" rel="noopener noreferrer"><span class="si-pi">${icon(ic)}</span><span class="si-pt"><b>${w(h)}<span class="si-pl" title="${esc(LANDING_WORDS.en.proof)}">${icon("arrow")}</span></b>${w(s, "span", "si-ps")}</span></a></li>`;
  return `<ul class="si-proof" aria-label="${esc(LANDING_WORDS.en.proof_label)}" data-sial="proof_label">${[
    item("flask", "t1", "t1s", `${SITE_ORIGIN}/proof`),
    item("face", "t2", "t2s", `${REPO}docs/assurance.md`),
    item("atom", "t3", "t3s", `${REPO}docs/post-quantum.md`),
    item("layers", "t4", "t4s", `${REPO}docs/zero-trust.md`),
  ].join("")}</ul>`;
}

function preview(): string {
  const f = previewFigures();
  const kpi = (label: WordKey, value: string, sub: string) => `<div class="sp-k">${w(label, "span", "sp-kl")}<b class="sp-kv">${value}</b><span class="sp-ks">${sub}</span></div>`;
  const row = (i: SeedInvoice) => `<tr><td><b>${esc(i.vendor)}</b></td><td class="mono">${esc(i.invoice_no)}</td><td class="r">${amount(toCents(i.total), i.currency)}</td><td><span class="sp-st st-${esc(i.status)}"><i></i>${w(`s_${i.status}` as WordKey)}</span></td></tr>`;
  const first = f.wait.first;
  return `<figure class="si-prev" aria-label="${esc(LANDING_WORDS.en.p_label)}" data-sial="p_label"><div class="sp-tilt"><div class="sp-win">
<div class="sp-bar"><span class="sp-dots"><i></i><i></i><i></i></span>${w("p_title", "b")}<span class="sp-co">${w("p_co")}</span><span class="sp-demo">${w("p_demo")}</span></div>
<div class="sp-body"><div class="sp-ks3">${kpi("k_cash", amount(f.cash, "EUR"), w("k_cash_s"))}${kpi("k_wait", String(f.wait.n), amount(f.wait.cents, "EUR"))}${kpi("k_paid", amount(f.paid.cents, "EUR"), count(f.paid.n))}</div>
<div class="sp-chartc">${w("f_h", "span", "sp-kl")}${spark(f.forecast)}</div>
<table class="sp-tbl"><thead><tr><th>${w("c_sup")}</th><th>${w("c_inv")}</th><th class="r">${w("c_amt")}</th><th>${w("c_st")}</th></tr></thead><tbody>${f.rows.map(row).join("")}</tbody></table></div></div>
${first ? `<div class="sp-phone"><span class="sp-pi">${icon("face")}</span><div>${w("ph_h", "b")}<span class="sp-pr"><span>${esc(first.vendor)}</span>${amount(toCents(first.total), first.currency)}</span>${w("ph_s", "span", "sp-ps")}</div></div>` : ""}
</div></figure>`;
}

/** The landing's scene: the name, the headline, the choices, the trust row, the preview; the silk behind the page. */
export const SIGNIN_HERO = `${SILK_HTML}<section class="hero" aria-labelledby="si-side-h"><div class="side">
<h2 id="si-side-h" data-t="cs.side.title">${tr("en", "cs.side.title")}</h2>
${w("h", "p", "si-h")}
${w("sub", "p", "si-sub")}
<nav class="si-go" aria-label="${esc(LANDING_WORDS.en.go_label)}" data-sial="go_label"><a class="si-b pri" href="#/sign-in" data-si-signin>${icon("key")}${w("signin")}</a><a class="si-b" href="#/guest">${icon("arrow")}${w("demo")}</a><a class="si-b quiet" href="${esc(DESIGN_PARTNER_URL)}" target="_blank" rel="noopener noreferrer">${w("pilot")}</a></nav>
</div><div class="si-show">${proofRow()}${preview()}</div></section>`;

export const SIGNIN_CSS = SILK_CSS + `
/* The landing (cloud/src/signInLook.ts): navy, the silk light, thin type, the preview as tilted glass. */
.signed-in canvas.silk { display: none; }
:root:has(> body.signed-out) { background: #020814; }
:root[data-theme] body.signed-out { background: transparent; }
.signed-out main { background: transparent; isolation: isolate; }
.signed-out .appbar .test { display: none; }
@media (min-width: 760px) { .signed-out .appbar { display: none; } }
.signed-out .hero { position: relative; isolation: isolate; display: flex; flex-direction: column; gap: 28px; border: 0; background: transparent; align-content: start; justify-items: start; }
.signed-out .hero::before { content: ""; position: absolute; z-index: -1; inset: -10% -40% 0 -10%; pointer-events: none;
  background: radial-gradient(40% 36% at 30% 12%, color-mix(in srgb, #5996f9 14%, transparent), transparent 70%), radial-gradient(50% 40% at 70% 90%, color-mix(in srgb, #6ea0ff 10%, transparent), transparent 75%); }
.signed-out .side { position: relative; z-index: 1; display: grid; justify-items: start; gap: 18px; max-width: 620px; margin: 0; padding: 0; }
.signed-out .side h2 { margin: 0; display: inline-flex; align-items: center; gap: 10px; font: 500 12px/1 Inter, system-ui, sans-serif; letter-spacing: .2em; text-transform: uppercase; color: #a8c6ff; background: none; -webkit-text-fill-color: currentColor; }
.signed-out .side h2::before { content: ""; width: 22px; height: 1px; background: linear-gradient(90deg, transparent, #6ea0ff); }
.signed-out .side p.si-h { margin: 0; max-width: 17ch; font-size: clamp(40px, 4.4vw, 66px); line-height: 1.02; font-weight: 300; letter-spacing: -.045em; color: #f3f7ff; text-wrap: balance;
  background: linear-gradient(180deg, #ffffff 35%, #a8c6ff); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; padding-bottom: .05em; }
.signed-out .side p.si-sub { margin: 0; max-width: 54ch; font-size: clamp(15px, 1.1vw, 17px); line-height: 1.6; font-weight: 400; color: #9fb0cf; }
.signed-out .si-go { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px; }
.signed-out .si-b { display: inline-flex; align-items: center; gap: 9px; min-height: 44px; padding: 0 18px; border-radius: 12px; font-size: 14.5px; font-weight: 500; letter-spacing: -.005em; color: #e6eeff; text-decoration: none;
  border: 1px solid color-mix(in srgb, #6ea0ff 30%, transparent); background: color-mix(in srgb, #0b1a33 60%, transparent); -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px); transition: border-color .2s ease, background-color .2s ease, transform .2s ease; }
.signed-out .si-b:hover { border-color: #6ea0ff; background: color-mix(in srgb, #5996f9 14%, transparent); transform: translateY(-1px); }
.signed-out .si-b:focus-visible { outline: 2px solid #a8c6ff; outline-offset: 3px; }
.signed-out .si-b.pri { color: #04102a; border-color: transparent; background: linear-gradient(180deg, #a8c6ff, #6ea0ff); box-shadow: 0 14px 34px -14px #5996f9; }
.signed-out .si-b.pri:hover { background: linear-gradient(180deg, #bcd3ff, #7eabff); }
.signed-out .si-b.quiet { border-color: transparent; background: none; color: #a8c6ff; padding: 0 8px; }
.signed-out .si-b.quiet:hover { background: none; color: #fff; text-decoration: underline; text-underline-offset: 4px; }
.signed-out .si-ic { width: 16px; height: 16px; flex: none; }
/* The trust row: four facts, each a link to its proof. */
.signed-out .si-show { position: relative; z-index: 1; display: grid; grid-template-columns: minmax(0, 1fr); gap: 28px; min-width: 0; }
.signed-out ul.si-proof { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; max-width: 720px; border-top: 1px solid color-mix(in srgb, #6ea0ff 18%, transparent); }
.signed-out ul.si-proof li { min-width: 0; display: block; }
.signed-out a.si-pf { display: grid; gap: 6px; padding: 16px 14px 0 0; color: inherit; text-decoration: none; }
.signed-out a.si-pf:hover .si-pt b, .signed-out a.si-pf:focus-visible .si-pt b { color: #ffffff; }
.signed-out a.si-pf:hover .si-pl, .signed-out a.si-pf:focus-visible .si-pl { color: #ffffff; transform: translate(1px, -1px); }
.signed-out a.si-pf:focus-visible { outline: 2px solid #a8c6ff; outline-offset: 2px; border-radius: 6px; }
.signed-out .si-pi { display: inline-grid; place-items: center; width: 26px; height: 26px; border-radius: 8px; color: #a8c6ff; box-shadow: inset 0 0 0 1px color-mix(in srgb, #6ea0ff 28%, transparent); }
.signed-out .si-pi .si-ic { width: 14px; height: 14px; }
.signed-out .si-pt { display: grid; gap: 2px; min-width: 0; } .signed-out .si-pt b { font-size: 13px; font-weight: 500; color: #e6eeff; transition: color .2s ease; } .signed-out .si-ps { font-size: 11.5px; line-height: 1.4; color: #8796b5; }
.signed-out .si-pt b { display: inline-flex; align-items: center; gap: 5px; }
.signed-out .si-pl { display: inline-flex; color: #6ea0ff; transition: color .2s ease, transform .2s ease; } .signed-out .si-pl .si-ic { width: 11px; height: 11px; }
/* The preview: the Overview as glass, tilted in perspective, its figures the demo company's own. */
.signed-out figure.si-prev { margin: 0; position: relative; perspective: 1800px; pointer-events: none; user-select: none; }
.signed-out .sp-tilt { position: relative; transform-origin: 30% 0; transform: rotateX(16deg) rotateY(-12deg) rotateZ(2.5deg); transform-style: preserve-3d; animation: si-in 1.6s cubic-bezier(.2, .7, .2, 1) both; }
@keyframes si-in { from { opacity: 0; transform: translateY(40px) rotateX(28deg) rotateY(-18deg) rotateZ(4deg); } to { opacity: 1; transform: rotateX(16deg) rotateY(-12deg) rotateZ(2.5deg); } }
.signed-out .sp-win { width: 760px; border-radius: 18px; overflow: hidden; border: 1px solid color-mix(in srgb, #a8c6ff 22%, transparent);
  background: linear-gradient(160deg, color-mix(in srgb, #12264a 78%, transparent), color-mix(in srgb, #061226 86%, transparent)); -webkit-backdrop-filter: blur(18px) saturate(1.2); backdrop-filter: blur(18px) saturate(1.2);
  box-shadow: 0 60px 120px -40px rgba(2, 8, 20, .9), 0 0 90px -24px rgba(89, 150, 249, .55), 0 0 0 1px rgba(110, 160, 255, .1), inset 0 1px 0 rgba(255, 255, 255, .1); }
.signed-out .sp-k:first-child { border-color: rgba(110, 160, 255, .5); background: radial-gradient(120% 100% at 0% 0%, rgba(89, 150, 249, .28), transparent 65%), rgba(8, 20, 42, .5); box-shadow: 0 18px 40px -22px #5996f9; }
.signed-out .sp-k:first-child .sp-kv { background: linear-gradient(90deg, #dbe8ff, #a8c6ff 45%, #6ea0ff); -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; }
.signed-out .sp-win::after { content: ""; position: absolute; inset: 0; pointer-events: none; background: linear-gradient(115deg, rgba(255, 255, 255, .07), transparent 32%, transparent 70%, rgba(168, 198, 255, .05)); }
.signed-out .sp-bar { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-bottom: 1px solid rgba(110, 160, 255, .12); font-size: 12px; color: #8796b5; }
.signed-out .sp-bar b { font-size: 13px; font-weight: 500; color: #e6eeff; }
.signed-out .sp-dots { display: inline-flex; gap: 6px; } .signed-out .sp-dots i { width: 8px; height: 8px; border-radius: 50%; background: rgba(168, 198, 255, .22); }
.signed-out .sp-co { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.signed-out .sp-demo { padding: 3px 9px; border-radius: 999px; font-size: 11px; color: #a8c6ff; box-shadow: inset 0 0 0 1px rgba(110, 160, 255, .3); white-space: nowrap; }
.signed-out .sp-body { display: grid; gap: 14px; padding: 16px; }
.signed-out .sp-ks3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.signed-out .sp-k { display: grid; gap: 4px; padding: 12px 14px; border-radius: 12px; border: 1px solid rgba(110, 160, 255, .14); background: rgba(8, 20, 42, .5); min-width: 0; }
.signed-out .sp-kl { font-size: 11px; color: #8796b5; letter-spacing: .01em; }
.signed-out .sp-kv { font-size: 22px; font-weight: 300; letter-spacing: -.03em; color: #f3f7ff; font-variant-numeric: tabular-nums; white-space: nowrap; }
.signed-out .sp-ks { font-size: 11px; color: #6f7f9f; white-space: nowrap; }
.signed-out .sp-chartc { display: grid; gap: 6px; padding: 12px 14px; border-radius: 12px; border: 1px solid rgba(110, 160, 255, .14); background: rgba(8, 20, 42, .5); }
.signed-out svg.sp-chart { width: 100%; height: 64px; display: block; }
.signed-out .sp-s0 { stop-color: #6ea0ff; stop-opacity: .35; } .signed-out .sp-s1 { stop-color: #6ea0ff; stop-opacity: 0; }
.signed-out .sp-area { fill: url(#si-sp-g); } .signed-out .sp-line { fill: none; stroke: #a8c6ff; stroke-width: 1.6; vector-effect: non-scaling-stroke; }
.signed-out table.sp-tbl { width: 100%; border-collapse: collapse; font-size: 12px; }
.signed-out .sp-tbl th { text-align: left; padding: 6px 8px; font-size: 10.5px; font-weight: 500; letter-spacing: .1em; text-transform: uppercase; color: #6f7f9f; border-bottom: 1px solid rgba(110, 160, 255, .12); background: none; }
.signed-out .sp-tbl td { padding: 8px; border-bottom: 1px solid rgba(110, 160, 255, .07); color: #c5d2ea; white-space: nowrap; }
.signed-out .sp-tbl td b { font-weight: 500; color: #e6eeff; } .signed-out .sp-tbl .r { text-align: right; } .signed-out .sp-tbl .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: #a8c6ff; }
.signed-out .sp-st { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: #c5d2ea; }
.signed-out .sp-st i { width: 6px; height: 6px; border-radius: 50%; background: #5996f9; } .signed-out .sp-st.st-paid i { background: #a8c6ff; } .signed-out .sp-st.st-waiting_cfo i { background: #6ea0ff; box-shadow: 0 0 0 3px rgba(110, 160, 255, .25); }
.signed-out .num { font-variant-numeric: tabular-nums; }
.signed-out .sp-phone { position: absolute; right: -64px; top: 196px; width: 250px; display: flex; gap: 12px; padding: 14px; border-radius: 16px; transform: translateZ(60px);
  border: 1px solid rgba(168, 198, 255, .3); background: linear-gradient(160deg, rgba(26, 52, 96, .92), rgba(8, 20, 42, .92)); box-shadow: 0 30px 60px -24px rgba(0, 0, 0, .8); }
.signed-out .sp-phone > div { display: grid; gap: 4px; min-width: 0; font-size: 12px; color: #c5d2ea; }
.signed-out .sp-phone b { font-size: 13px; font-weight: 500; color: #f3f7ff; }
.signed-out .sp-pi { flex: none; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; color: #a8c6ff; background: rgba(110, 160, 255, .14); }
.signed-out .sp-pr { display: flex; justify-content: space-between; gap: 8px; color: #e6eeff; } .signed-out .sp-pr .num { font-weight: 500; }
.signed-out .sp-ps { font-size: 11px; color: #8796b5; line-height: 1.4; }
/* The card, as glass, beside the scene: the sign-in itself is the console's (signInView). */
.signed-out main::before { content: ""; position: absolute; z-index: -1; inset: 0; pointer-events: none; background: radial-gradient(46% 46% at 50% 45%, color-mix(in srgb, #5996f9 10%, transparent), transparent 70%); }
.signed-out .auth { position: relative; border-radius: 24px; padding: 38px 38px 28px; border: 1px solid color-mix(in srgb, #6ea0ff 24%, transparent);
  background: linear-gradient(180deg, color-mix(in srgb, #0f2142 82%, transparent), color-mix(in srgb, #071429 76%, transparent));
  -webkit-backdrop-filter: blur(22px) saturate(1.25); backdrop-filter: blur(22px) saturate(1.25);
  box-shadow: 0 40px 90px -40px rgba(2, 6, 20, .8), 0 0 0 1px color-mix(in srgb, #6ea0ff 7%, transparent), inset 0 1px 0 rgba(255, 255, 255, .07); }
.signed-out .auth::before { content: ""; position: absolute; left: 18%; right: 18%; top: -1px; height: 1px; background: linear-gradient(90deg, transparent, color-mix(in srgb, #6ea0ff 75%, #fff), transparent); }
.signed-out .auth h1 { margin: 0 0 22px; font-size: clamp(28px, 2.2vw, 34px); font-weight: 300 !important; letter-spacing: -.035em; }
.signed-out .auth label { font-weight: 500; font-size: 14px; }
.signed-out .auth .addr { min-height: 54px; border-radius: 14px; border-color: color-mix(in srgb, var(--accent) 32%, var(--border)); background: color-mix(in srgb, var(--bg) 55%, var(--surface)); }
.signed-out .auth .addr .field { min-height: 52px; font-size: 16px; background: transparent; }
.signed-out .auth .addr span { align-self: stretch; display: grid; place-items: center; padding: 0 16px; border-left: 1px solid var(--border); font-size: 15.5px; color: var(--text); }
.signed-out .auth .btn.primary.big { width: 100%; min-height: 54px; margin-top: 16px; border-radius: 14px; font-size: 16px; font-weight: 600; border: 0;
  background: var(--btn-bg, var(--accent)); color: var(--btn-ink, #fff); box-shadow: 0 16px 34px -14px color-mix(in srgb, var(--accent) 80%, transparent), inset 0 1px 0 rgba(255, 255, 255, .25); transition: transform .15s ease, box-shadow .15s ease, filter .15s ease; }
.signed-out .auth .btn.primary.big:hover:not(:disabled) { transform: translateY(-1px); filter: brightness(1.05); box-shadow: 0 20px 40px -14px color-mix(in srgb, var(--accent) 90%, transparent); }
.signed-out .auth .btn.primary.big:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 55%, transparent); outline-offset: 3px; }
.signed-out .auth .alt { margin: 16px 0 0; text-align: center; font-size: 14px; color: var(--muted); }
.signed-out .auth .alt a { font-weight: 600; }
.signed-out .auth .guest { margin-top: 16px; gap: 12px; }
.signed-out .auth .guest .btn.ghost { min-height: 50px; border-radius: 14px; font-size: 15px; font-weight: 500; background: color-mix(in srgb, var(--surface) 40%, transparent); border-color: color-mix(in srgb, var(--text) 18%, var(--border)); }
.signed-out .auth .guest .btn.ghost:hover:not(:disabled) { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, transparent); }
.signed-out .auth .guest .gsub { font-size: 12.5px; }
/* Ask Purser floats at the bottom right: signed out it is the round mark only. */
.signed-out #pask-fab { padding: 0 7px; }
.signed-out #pask-fab .pask-t { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
/* A laptop or wider: the scene on the left, the preview running under the card on the right. */
@media (min-width: 1024px) {
  .signed-out .hero { overflow-x: visible; overflow-y: clip; padding: clamp(32px, 7vh, 80px) 48px 0 clamp(32px, 4vw, 72px); gap: 24px; }
  .signed-out .si-show { flex: 1; align-content: start; gap: 30px; }
  /* The preview takes no height of its own: it runs on below the fold of the scene and is cut at the page's foot. */
  .signed-out figure.si-prev { height: 0; margin-top: 4px; }
  .signed-out .auth { max-width: 440px; }
}
@media (min-width: 1024px) and (max-width: 1279px) { .signed-out ul.si-proof { grid-template-columns: repeat(2, minmax(0, 1fr)); } .signed-out .sp-win { width: 640px; } }
@media (min-width: 1024px) and (max-height: 860px) { .signed-out .side p.si-sub { max-width: 60ch; } .signed-out .hero { gap: 22px; } }
/* Under 1024 px: the words, the card, then the trust row and the preview (the hero's parts in the page's own order). */
@media (max-width: 1023px) {
  .signed-out .hero { display: contents; }
  .signed-out .hero::before { display: none; }
  .signed-out .side { order: 0; padding: 28px 22px 22px; max-width: 680px; gap: 12px; }
  .signed-out .si-show { order: 2; padding: 36px 22px 48px; overflow: hidden; }
  .signed-out .side p.si-h { font-size: clamp(30px, 6.4vw, 44px); max-width: 16ch; }
  .signed-out .side p.si-sub { font-size: 15px; }
  .signed-out .sp-win { width: 640px; }
  .signed-out .sp-tilt { transform-origin: 0 0; }
  .signed-out main { order: 1; }
}
@media (max-width: 640px) {
  .signed-out .side { padding: 18px 16px 16px; gap: 10px; }
  .signed-out .side p.si-h { display: block; font-size: 30px; }
  .signed-out .side p.si-sub { display: none; }
  .signed-out figure.si-prev { zoom: .7; }
  .signed-out .si-go { margin-top: 2px; gap: 8px; }
  .signed-out .si-b { min-height: 38px; padding: 0 12px; font-size: 13.5px; }
  .signed-out .si-b.pri { display: none; }
  .signed-out .si-show { padding: 28px 16px 40px; gap: 22px; }
  .signed-out ul.si-proof { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .signed-out .sp-win { width: 560px; }
  .signed-out .sp-phone { display: none; }
  .signed-out .auth { padding: 22px 18px 16px; border-radius: 20px; }
  .signed-out .auth h1 { font-size: 26px; margin-bottom: 10px; }
  .signed-out .auth .addr, .signed-out .auth .addr .field { min-height: 50px; }
  .signed-out .auth .btn.primary.big { min-height: 52px; margin-top: 12px; font-size: 16px; }
  .signed-out .auth .alt { margin-top: 10px; font-size: 14px; } .signed-out .auth .guest { margin-top: 10px; gap: 8px; }
  .signed-out .auth .guest .btn.ghost { min-height: 46px; }
}
/* 4K (Max, 21 Nov: "razor-sharp at 4K"): a larger measure on very wide screens, never a narrow column. */
@media (min-width: 1920px) { .signed-out .side { max-width: 820px; } .signed-out .auth { max-width: 580px; padding: 48px 48px 36px; } .signed-out .sp-win { width: 900px; } .signed-out ul.si-proof { max-width: 900px; } }
@media (min-width: 2400px) { .signed-out .side, .signed-out .auth, .signed-out .si-show { zoom: 1.3; } }
@media (min-width: 3200px) { .signed-out .side, .signed-out .auth, .signed-out .si-show { zoom: 1.65; } }
@media (prefers-reduced-motion: reduce) { .signed-out .sp-tilt { animation: none; } .signed-out .si-b, .signed-out .auth .btn.primary.big, .signed-out .auth .guest .btn.ghost, .signed-out .si-pl { transition: none; } }
`;

/** The landing's script: the silk (moving only while signed out), the Dutch words, and "Sign in" focusing the card. */
export const SIGNIN_JS = silkScript({ selector: "canvas.silk", intensity: 1.1, moveWhile: "body.signed-out" }) + `
(function () {
  var W = ${JSON.stringify(LANDING_WORDS).replace(/</g, "\\u003c")};
  if (L.lang === "nl") {
    var N = W.nl;
    document.querySelectorAll("[data-si]").forEach(function (e) { var k = e.getAttribute("data-si"); if (N[k]) e.textContent = N[k]; });
    document.querySelectorAll("[data-sial]").forEach(function (e) { var k = e.getAttribute("data-sial"); if (N[k]) e.setAttribute("aria-label", N[k]); });
    document.querySelectorAll("[data-sinl]").forEach(function (e) { e.textContent = e.getAttribute("data-sinl"); });
    document.querySelectorAll("[data-sic]").forEach(function (e) { var n = Number(e.getAttribute("data-sic")); e.textContent = (n === 1 ? N.inv_one : N.inv_many).split("{n}").join(String(n)); });
  }
  var s = document.querySelector("[data-si-signin]");
  if (s) s.addEventListener("click", function (ev) { var f = document.getElementById("slug"); if (f && location.hash === "#/sign-in") { ev.preventDefault(); f.focus(); if (f.scrollIntoView) f.scrollIntoView({ block: "center" }); } });
})();`;
