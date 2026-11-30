// /partners/airwallex (30 Nov): one page for Airwallex's partnerships team. Three parts:
//   - what Purser adds on top of Airwallex: approval over the exact signed terms, checks on the invoice before any
//     payment, and the books;
//   - what is built and was run live in Airwallex's sandbox: every figure from the committed run records, read by
//     src/airwallex/apiTrail.ts (the list /airwallex/calls shows); nothing typed in by hand;
//   - the concrete asks, each from the repository's own docs (docs/real-customers.md, docs/airwallex-platform.md,
//     docs/after-the-kit.md): the page is not built when a doc no longer says what its ask quotes.
// The site's house style (src/redesign/ui.ts page), no script, no logo beyond the site's own header (no partner mark),
// and no claim of a partnership: it says there is none. Served one level down, so its relative links are made absolute.

import { apiTrail, FAMILIES, FAMILY_LABEL, type Trail } from "../airwallex/apiTrail.js";
import { batchLine, transferLine } from "./awxTrailPage.js";
import { repoHref, repoText } from "./productPage.js";
import { esc, icon, page } from "./ui.js";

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
.pa-adds { display: grid; gap: 12px; margin: 0 0 26px; }
.pa-add { display: grid; grid-template-columns: 22px 1fr; gap: 10px; align-items: start; }
.pa-add h3 { margin: 0 0 2px; font-size: 16px; }
.pa-add p { margin: 0; }
.pa-sum { display: flex; flex-wrap: wrap; gap: 6px 14px; padding: 0; margin: 8px 0 14px; list-style: none; }
.pa-runs { padding-left: 1.2em; }
.pa-runs li { margin: 4px 0; }
.pa-asks { counter-reset: ask; padding: 0; list-style: none; display: grid; gap: 14px; }
.pa-ask h3 { margin: 0 0 4px; font-size: 16px; }
.pa-ask p { margin: 0 0 4px; }
.pa-why, .pa-src { color: var(--faint); font-size: 14px; }
.pa-not { margin-top: 26px; }
@media (min-width: 900px) { .pa-adds { grid-template-columns: repeat(3, 1fr); } }
`;

export function partnersAirwallexBody(t: Trail = apiTrail()): string {
  checkAsks();
  return `<main class="pp pa"><div class="wrap">
<p class="pill">For Airwallex's partnerships team · sandbox · test money</p>
<h1>Purser on Airwallex</h1>
<p class="lead">Purser lets a company's AI agents pay its suppliers through Airwallex, under the CFO's control. This page says what Purser adds, what is built and has run in Airwallex's sandbox, and what we would need from Airwallex next.</p>
<h2>What Purser adds on top of Airwallex</h2>
<div class="pa-adds">${ADDS.map((a) => `<div class="pa-add card">${icon(a.icon, 18)}<div><h3>${esc(a.title)}</h3><p>${esc(a.text)}</p></div></div>`).join("")}</div>
<h2>Built, and run live in the sandbox</h2>
<p>From the committed run records only: <b>${t.calls} calls</b> to the Airwallex sandbox in ${t.runs.length} run records, test money, settlement simulated where the sandbox simulates it.</p>
<ul class="pa-sum" aria-label="Calls per endpoint family">${FAMILIES.filter((f) => t.byFamily[f]).map((f) => `<li>${esc(FAMILY_LABEL[f])} <b>${t.byFamily[f]}</b></li>`).join("")}</ul>
<p><b>${esc(transferLine(t))}</b>; ${esc(batchLine(t))}, each checked again from the records.</p>
<ol class="pa-runs">${t.runs.map((r) => { const n = r.calls.reduce((s, c) => s + c.count, 0); return `<li>${esc(day(r.iso))}: ${esc(r.title)} (${n} call${n === 1 ? "" : "s"})</li>`; }).join("")}</ol>
<p>Every call, its outcome and its record: <a href="airwallex/calls">the Airwallex API calls</a>. Offline, no keys: <code>npm run airwallex-trail</code>.</p>
<h2>What we would ask Airwallex</h2>
<ol class="pa-asks">${PARTNERS_AWX_ASKS.map((a) => `<li class="pa-ask card" id="${esc(a.id)}"><h3>${esc(a.title)}</h3><p>${esc(a.ask)}</p><p class="pa-why">${esc(a.why)}</p><p class="pa-src">From <a href="${esc(repoHref(a.source))}" target="_blank" rel="noopener">${esc(a.source)} ↗</a></p></li>`).join("")}</ol>
<p class="pa-not">Purser has no partnership with Airwallex. It uses Airwallex's public APIs, in the sandbox, with test money; nothing here says Airwallex has reviewed it. No company pays a supplier through Purser with real money yet.</p>
</div></main>`;
}

export function partnersAirwallexPage(t: Trail = apiTrail()): string {
  const html = page({ title: "Purser on Airwallex", description: "For Airwallex's partnerships team: what Purser adds on top of Airwallex, what is built and has run in Airwallex's sandbox (from the records), and what we would ask Airwallex. Sandbox and test money only.", path: PARTNERS_AWX_PATH, tab: "airwallex", css: CSS, body: partnersAirwallexBody(t),
    source: "Source: the run records read by src/airwallex/apiTrail.ts; the asks from docs/real-customers.md, docs/airwallex-platform.md and docs/after-the-kit.md." });
  // Served one level down (/partners/airwallex): the page's own relative links and assets made absolute.
  return html.replace(/(href|src)="(?!https?:|#|\/|data:|mailto:)/g, '$1="/').replace(/url\(assets\//g, "url(/assets/");
}
