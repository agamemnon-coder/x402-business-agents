// /partners/airwallex (30 Nov): one page for Airwallex's partnerships team. Three parts:
//   - what Purser adds on top of Airwallex: approval over the exact signed terms, checks on the invoice before any
//     payment, and the books;
//   - what is built and was run live in Airwallex's sandbox: every figure from the committed run records, read by
//     src/airwallex/apiTrail.ts (the list /airwallex/calls shows); nothing typed in by hand;
//   - the concrete asks, each from the repository's own docs (docs/real-customers.md, docs/airwallex-platform.md,
//     docs/after-the-kit.md): the page is not built when a doc no longer says what its ask quotes.
// The site's house style (src/redesign/ui.ts page), one hashed script (the silk light, since 13 Dec 2026), no logo beyond the site's own header (no partner mark),
// and no claim of a partnership: it says there is none. Served one level down, so its relative links are made absolute.

import { apiTrail, FAMILIES, FAMILY_LABEL, type Trail } from "../airwallex/apiTrail.js";
import { batchLine, transferLine } from "./awxTrailPage.js";
import { PRODUCT_CSS, outLink, repoHref, repoText } from "./productPage.js";
import { MARKS_NOTE, esc, icon, page } from "./ui.js";
import { builtOnItems } from "./partners.js";
import { KIT_CSS, column, diagramHtml, headHtml, heroHtml, type DNode, type Layout } from "./siteKit.js";
import { PILOT_PATH } from "../ui/more.js";

export const PARTNERS_AWX_PATH = "/partners/airwallex";

/** One ask: what we need from Airwallex, the doc it comes from, and the words that doc must still hold. */
export interface Ask { id: string; title: string; ask: string; why: string; source: string; needles: string[] }

export const PARTNERS_AWX_ASKS: readonly Ask[] = [
  {
    id: "oauth-app", title: "OAuth app credentials, through the partner programme",
    ask: "An OAuth application through the partner programme: a sandbox client id and secret, our redirect URI whitelisted, and the scopes pre-registered.",
    why: "An existing Airwallex customer connects their own account to Purser by OAuth. The connect flow is built and tested; it stops at Airwallex's token endpoint, which answers invalid_client without an app.",
    source: "docs/real-customers.md", needles: ["an OAuth application** through the partner program", "invalid_client"],
  },
  {
    id: "onboarding-template", title: "The hosted onboarding template id",
    ask: "Hosted flow onboarding enabled on our platform account, and its template open ID.",
    why: "A new company opens its Airwallex account from Purser and is checked on Airwallex's own pages. Without the template, hosted_flows/create answers 400 in the sandbox.",
    source: "docs/real-customers.md", needles: ["template open ID", "hosted_flows/create"],
  },
  {
    id: "fx-scope", title: "Which scope covers fx/quotes/create",
    ask: "Which OAuth scope covers fx/quotes/create: Purser's FX path calls it, and it is not listed on the scopes page.",
    why: "Purser converts only the shortfall of a payment, on a live quote the CFO's signature covers.",
    source: "docs/real-customers.md", needles: ["fx/quotes/create", "not listed on the scopes page"],
  },
  {
    id: "fx-on-behalf-of", title: "Whether FX calls accept x-on-behalf-of",
    ask: "Whether the FX calls (rates, quotes, conversions) accept x-on-behalf-of for a connected account, as transfers and beneficiaries do.",
    why: "As a platform, Purser pays a connected company's suppliers from that company's own wallet; a shortfall in another currency needs its FX on the same account.",
    source: "docs/airwallex-platform.md", needles: ["x-on-behalf-of", "rates, quotes"],
  },
  {
    id: "sole-trader", title: "The sole-trader registration question",
    ask: "How a sole trader is opened so that it can pay out: two sandbox accounts opened as non-registered sole traders were refused for a missing registration number.",
    why: "Purser opens small companies as connected accounts; a sole trader opened as non-registered cannot pay its suppliers.",
    source: "docs/after-the-kit.md", needles: ["non-registered sole traders", "registration number"],
  },
];

/** Each ask's source still says what the ask quotes: else the page is not built. */
export function checkAsks(read: (path: string) => string = repoText): void {
  for (const a of PARTNERS_AWX_ASKS) {
    const doc = read(a.source);
    for (const n of a.needles) if (!doc.includes(n)) throw new Error(`${a.source} no longer says "${n}", which the ask "${a.title}" on ${PARTNERS_AWX_PATH} quotes`);
  }
}

const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(iso));

/** What Purser adds on top of Airwallex. */
const ADDS: { icon: string; title: string; text: string }[] = [
  { icon: "shield-check", title: "Approval over the exact signed terms", text: "Above an agent's limit, the CFO signs the payment's exact terms (payee, account, amount, currency, FX) with a passkey. The transfer carries that hash in Airwallex's metadata (approval_sha256): one changed cent no longer matches, and Purser refuses it." },
  { icon: "file-text", title: "Checks the invoice before any payment", text: "Purser checks the invoice before any payment: duplicates, changed bank details, the payee's name against the account (Airwallex's own check), split invoices, the reserve floors and the agents' limits. Anything off goes to a person, with nothing moved." },
  { icon: "receipt", title: "Books", text: "Each payment is booked in the company's ledger (accrual, payment, FX and fees) and reconciled against Airwallex's financial transactions." },
];

const CSS = `
.pa-hero-s { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.pa-hero-s li { display: grid; gap: 4px; align-content: start; padding: 18px; border-radius: 18px; }
.pa-hero-s li.w { grid-column: 1 / -1; }
.pa-adds { list-style: none; margin: 0; padding: 0; }
.pa-bars { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
.pa-bars li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; align-items: baseline; font-size: 15px; }
.pa-bars b { font-variant-numeric: tabular-nums; }
.pa-bars svg { grid-column: 1 / -1; display: block; width: 100%; height: 8px; border-radius: 4px; background: rgba(110, 160, 255, .1); overflow: hidden; }
.pa-bars rect { fill: url(#pa-g); transform-box: fill-box; transform-origin: left center; }
@media (prefers-reduced-motion: no-preference) { .pa-bars rect { animation: pa-grow 1s cubic-bezier(.2, .7, .2, 1) both; } }
@keyframes pa-grow { from { transform: scaleX(0); } }
.pa-two { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: start; }
@media (max-width: 860px) { .pa-two { grid-template-columns: minmax(0, 1fr); } }
.pa-box { padding: 22px; border-radius: 20px; display: grid; gap: 14px; min-width: 0; }
.pa-box h3 { margin: 0; font-size: 18px; }
.pa-box p { margin: 0; color: var(--muted); font-size: 15.5px; line-height: 1.55; overflow-wrap: anywhere; }
.pa-box p b { color: var(--text); }
ol.pa-runs { list-style: none; margin: 0; padding: 0 0 0 18px; display: grid; gap: 12px; border-left: 1px solid rgba(110, 160, 255, .3); }
ol.pa-runs li { position: relative; display: grid; gap: 2px; font-size: 15px; line-height: 1.45; overflow-wrap: anywhere; }
ol.pa-runs li::before { content: ""; position: absolute; left: -23px; top: 7px; width: 9px; height: 9px; border-radius: 50%; background: #6ea0ff; box-shadow: 0 0 0 4px rgba(110, 160, 255, .16); }
ol.pa-runs small { color: var(--muted); font-size: 13.5px; }
.pa-asks { list-style: none; margin: 0; padding: 0; counter-reset: ask; }
.pa-asks li { counter-increment: ask; }
.pa-asks .sk-ic::before { content: counter(ask); font-size: 16px; color: var(--sk-pale); }
.pa-why, .pa-src { font-size: 14px !important; }
.pa-partners { list-style: none; margin: 0; padding: 0; }
.pa-partners .fig { font-size: 15px; color: var(--text) !important; }
.pa-not { margin: 26px 0 0; padding: 18px 20px; border-radius: 18px; color: var(--muted); font-size: 15.5px; line-height: 1.55; }
.pa code { font: 400 14px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
@media (max-width: 560px) { .pa-hero-s { grid-template-columns: minmax(0, 1fr); } }
`;

/** What Purser uses from each service it is built on (no partnership is claimed; MARKS_NOTE says what a name means). */
export const USES: Readonly<Record<string, { icon: string; uses: string }>> = {
  Airwallex: { icon: "landmark", uses: "Transfers to suppliers, FX quotes and agents' cards, in its sandbox; each transfer carries the hash of the terms the CFO signed." },
  Alta: { icon: "link-2", uses: "Agents' payments on its testnet, inside on-chain mandates the CFO set." },
  "Visa (VIC through Airwallex's Airi)": { icon: "credit-card", uses: "An agent pays a merchant with an Airi credential in Airwallex's sandbox; Purser never sees a card number." },
  Claude: { icon: "agent", uses: "The agents that read invoices and propose payments; they never approve or pay." },
  "T:0": { icon: "file-text", uses: "An outside general ledger: Purser posts its books there, never twice, and reads them back." },
  x402: { icon: "zap", uses: "Agents pay each other per request, on Alta's testnet." },
};

const INTEG_LABEL = "How Purser sits on Airwallex: a company's AI agents propose a payment; Purser checks it and, above the limit, the CFO signs the exact terms with a passkey; Purser then calls Airwallex's sandbox for transfers (the signed terms' hash in the transfer's metadata), FX quotes and agents' cards; Airwallex's webhooks come back to Purser, which checks each signature and reads the object from Airwallex; every payment is booked in the ledger and reconciled against Airwallex's financial transactions.";
const INTEG: Record<string, Omit<DNode, "x" | "y" | "w" | "h">> = {
  agents: { id: "agents", icon: "agent", title: "Company's AI agents", sub: "Propose a payment" },
  purser: { id: "purser", icon: "file-check", title: "Purser", sub: ["Checks, then the CFO's", "passkey over the terms"], tone: "key" },
  tr: { id: "tr", icon: "arrow-left-right", title: "Transfers", sub: ["approval_sha256", "in the metadata"], tone: "rail" },
  fx: { id: "fx", icon: "coins", title: "FX quotes", sub: "Only the shortfall", tone: "rail" },
  cards: { id: "cards", icon: "credit-card", title: "Agents' cards", sub: "Issuing, Airi", tone: "rail" },
  hooks: { id: "hooks", icon: "zap", title: "Webhooks", sub: ["Signature checked,", "then the object read"], tone: "quiet" },
  books: { id: "books", icon: "receipt", title: "Books", sub: ["Booked, reconciled", "against Airwallex"] },
};
const ig = (id: string, x: number, y: number, w = 236, h = 72): DNode => ({ ...INTEG[id]!, x, y, w, h });
export function integrationLayouts(): { wide: Layout; narrow: Layout } {
  const wide: Layout = {
    w: 1100, h: 330,
    zones: [{ x: 596, y: 0, w: 268, h: 300, label: "Airwallex sandbox" }],
    nodes: [ig("agents", 0, 128, 230), ig("purser", 296, 128, 240), ig("tr", 614, 32, 232), ig("fx", 614, 124, 232), ig("cards", 614, 216, 232), ig("hooks", 890, 32, 210), ig("books", 890, 216, 210)],
    links: [
      { a: "agents", b: "purser" }, { a: "purser", b: "tr", from: "r", to: "l" }, { a: "purser", b: "fx", from: "r", to: "l" }, { a: "purser", b: "cards", from: "r", to: "l" },
      { a: "tr", b: "hooks", from: "r", to: "l", dash: true }, { a: "hooks", b: "books", from: "b", to: "t" },
    ],
  };
  const nodes = column(["agents", "purser", "tr", "fx", "cards", "hooks", "books"].map((id) => INTEG[id]!), { w: 290, h: 70, gap: 30, x: 20, y: 8 });
  const narrow: Layout = {
    w: 330, h: nodes.at(-1)!.y + 78, nodes,
    zones: [{ x: 8, y: nodes[2]!.y - 30, w: 314, h: 3 * 100 + 10, label: "Airwallex sandbox" }],
    links: [{ a: "agents", b: "purser" }, { a: "purser", b: "tr" }, { a: "purser", b: "fx", from: "r", to: "r" }, { a: "purser", b: "cards", from: "l", to: "l" }, { a: "tr", b: "hooks", from: "r", to: "r", dash: true }, { a: "hooks", b: "books" }],
  };
  return { wide, narrow };
}

/** The calls per endpoint family as bars: each count a figure from the trail, each bar drawn to the largest. */
function familyBars(t: Trail): string {
  const rows = FAMILIES.filter((f) => t.byFamily[f]).map((f) => ({ f, n: t.byFamily[f] })).sort((a, b) => b.n - a.n);
  const max = Math.max(1, ...rows.map((r) => r.n));
  return `<svg width="0" height="0" aria-hidden="true" focusable="false"><defs><linearGradient id="pa-g" x1="0" x2="1"><stop offset="0" stop-color="#5996f9"/><stop offset="1" stop-color="#a8c6ff"/></linearGradient></defs></svg><ul class="pa-sum pa-bars" aria-label="Calls per endpoint family">${rows.map((r) => `<li>${esc(FAMILY_LABEL[r.f])} <b>${r.n}</b><svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect x="0" y="0" width="${Math.max(1.5, (100 * r.n) / max).toFixed(2)}" height="8" rx="2"/></svg></li>`).join("")}</ul>`;
}

/** The other services Purser is built on: each a card with what Purser uses from it and its proof, from the records. */
function partnerCards(): string {
  const items = builtOnItems();
  for (const i of items) if (!USES[i.name]) throw new Error(`partnersAirwallex.ts: no words for what Purser uses from ${i.name}`);
  return `<ul class="sk-grid pa-partners">${items.map((i) => `<li class="sk-card lift"><div class="sk-top"><span class="sk-ic">${icon(USES[i.name]!.icon, 20)}</span><h3>${esc(i.name)}</h3></div><p>${esc(USES[i.name]!.uses)}</p><p class="fig">${esc(i.proof)}</p><div class="sk-links">${/^https?:/.test(i.href) ? outLink(i.href, "The record") : `<a class="pf" href="${esc(i.href)}">${esc("The proof")}</a>`}</div></li>`).join("")}</ul>
<p class="sk-sub">${esc(MARKS_NOTE)}</p>`;
}

export function partnersAirwallexBody(t: Trail = apiTrail()): string {
  checkAsks();
  const runs = `<ol class="pa-runs">${t.runs.map((r) => { const n = r.calls.reduce((s, c) => s + c.count, 0); return `<li><span>${esc(r.title)}</span><small>${esc(`${day(r.iso)} · ${n} call${n === 1 ? "" : "s"}`)}</small></li>`; }).join("")}</ol>`;
  const side = `<ul class="pa-hero-s"><li class="card"><span class="sk-num">${t.calls}</span><small>${esc("calls to the Airwallex sandbox, from the records")}</small></li><li class="card"><span class="sk-num">${t.runs.length}</span><small>${esc("run records")}</small></li><li class="card w"><small>${esc(transferLine(t))}</small></li></ul>`;
  const { wide, narrow } = integrationLayouts();
  return `<main class="pp pa sk"><div class="wrap">
${heroHtml({ eyebrow: "For Airwallex's partnerships team · sandbox · test money", h1: "Purser on Airwallex", lead: "Purser lets a company's AI agents pay its suppliers through Airwallex, under the CFO's control. This page says what Purser adds, what is built and has run in Airwallex's sandbox, and what we would need from Airwallex next.",
    actions: [{ href: "#built", label: "What has run", primary: true, icon: "play" }, { href: "#asks", label: "What we would ask", icon: "mail" }], side })}
<section class="sk-sec" id="how" aria-labelledby="how-h">${headHtml("Integration", "Where Purser sits on Airwallex", "", "how-h")}
${diagramHtml({ id: "pa-integ", label: INTEG_LABEL, wide, narrow })}</section>
<section class="sk-sec" id="adds" aria-labelledby="adds-h">${headHtml("On top of Airwallex", "What Purser adds on top of Airwallex", "", "adds-h")}
<ul class="sk-grid pa-adds">${ADDS.map((a) => `<li class="pa-add sk-card"><div class="sk-top"><span class="sk-ic">${icon(a.icon, 20)}</span><h3>${esc(a.title)}</h3></div><p>${esc(a.text)}</p></li>`).join("")}</ul></section>
<section class="sk-sec" id="built" aria-labelledby="built-h">${headHtml("Sandbox", "Built, and run live in the sandbox", "", "built-h")}
<div class="pa-two"><div class="pa-box card"><p>From the committed run records only: <b>${t.calls} calls</b> to the Airwallex sandbox in ${t.runs.length} run records, test money, settlement simulated where the sandbox simulates it.</p>
${familyBars(t)}
<p><b>${esc(transferLine(t))}</b>; ${esc(batchLine(t))}, each checked again from the records.</p>
<p>Every call, its outcome and its record: <a class="pf" href="airwallex/calls">the Airwallex API calls</a>. Offline, no keys: <code>npm run airwallex-trail</code>.</p></div>
<div class="pa-box card"><h3>${esc("The runs, oldest first")}</h3>${runs}</div></div></section>
<section class="sk-sec" id="asks" aria-labelledby="asks-h">${headHtml("Next", "What we would ask Airwallex", "", "asks-h")}
<ol class="sk-grid g2 pa-asks">${PARTNERS_AWX_ASKS.map((a) => `<li class="pa-ask sk-card" id="${esc(a.id)}"><div class="sk-top"><span class="sk-ic" aria-hidden="true"></span><h3>${esc(a.title)}</h3></div><p>${esc(a.ask)}</p><p class="pa-why">${esc(a.why)}</p><p class="pa-src">From <a class="pf" href="${esc(repoHref(a.source))}" target="_blank" rel="noopener">${esc(a.source)} ↗</a></p></li>`).join("")}</ol></section>
<section class="sk-sec" id="stack" aria-labelledby="stack-h">${headHtml("The stack", "What else Purser is built on", "", "stack-h")}
${partnerCards()}</section>
<p class="pa-not card">Purser has no partnership with Airwallex. It uses Airwallex's public APIs, in the sandbox, with test money; nothing here says Airwallex has reviewed it. No company pays a supplier through Purser with real money yet.</p>
</div></main>`;
}

export function partnersAirwallexPage(t: Trail = apiTrail()): string {
  const html = page({ title: "Purser on Airwallex", description: "For Airwallex's partnerships team: what Purser adds on top of Airwallex, what is built and has run in Airwallex's sandbox (from the records), and what we would ask Airwallex. Sandbox and test money only.", path: PARTNERS_AWX_PATH, tab: "airwallex", css: `${PRODUCT_CSS}\n${KIT_CSS}\n${CSS}`, body: partnersAirwallexBody(t), invite: PILOT_PATH, stage: false,
    source: "Source: the run records read by src/airwallex/apiTrail.ts; the asks from docs/real-customers.md, docs/airwallex-platform.md and docs/after-the-kit.md." });
  // Served one level down (/partners/airwallex): the page's own relative links and assets made absolute.
  return html.replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
}
