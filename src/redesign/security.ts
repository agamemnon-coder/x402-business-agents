// /security, "Security and trust". Since 21 Nov, later (Max: "security page is still not upgraded"), in /proof's
// design language: the hero (over its own background since 4 Dec 2026, ./securityBackdrop.ts) with one strong line and
// four figures, each a link to its record; how a payment is guarded, the trust boundaries with each control linked to its code (./securityArch.ts);
// six categories (./securityCategories.ts: approval, limits, agents and keys, money, testing, data), each one line, its
// figures as tiles (every item of ./securityEvidence.ts and a few of the evidence wall's tiles, each read from its
// record), its controls as chips and its depth folded; the limits of this build last ("Not yet" and "What is not
// finished", ./notFinished.ts, #not-finished, which /proof links). "If the approver is unavailable" is the approval
// category's fold (#unavailable). Nothing here is typed in: a doc that no longer says a quoted line is an error, never a
// guess. One script since 11 Dec 2026: the network behind the hero (src/ui/netGlobe.ts).

import { VISUALS_CSS } from "./securityVisuals.js";
import { INVARIANTS_CSS, hybridHtml, invariantsHtml } from "./securityInvariants.js";
import { KIT_CSS } from "./siteKit.js";
import { PRODUCT_CSS, existingDoc, foldHtml, outLink, repoHref, repoText } from "./productPage.js";
import { esc, icon, page } from "./ui.js";
import { ARCH_CSS, archHtml } from "./securityArch.js";
import { EV_TAG_WORDS, evidenceItems, itemHref, securityEvidence, type EvGroup } from "./securityEvidence.js";
import { CATEGORIES_CSS, categoriesHtml, categoryNavHtml, securityCategories, type SecCategory } from "./securityCategories.js";
import { NOT_FINISHED_CSS, notFinishedHtml } from "./notFinished.js";
import { pqFacts } from "./securityHero.js";
import { DEFENCES_CSS, classicalHtml, defencesHtml, reportHtml } from "./securityDefences.js";
import { picon } from "./proofIcons.js";
import { sentinelCss, sentinelHtml } from "./securitySentinel.js";
import { SUPPORT_PERIODS_CSS, supportPeriodsHtml } from "./supportPeriods.js";
import { PILOT_PATH } from "../ui/more.js";

export { existingDoc };

/** A doc as running text: bold and code marks out and line breaks as spaces, so a sentence wrapped over lines reads as one. */
const flat = (path: string) => repoText(path).replace(/\*\*|`/g, "").replace(/\s+/g, " ");

/** A sentence a doc says, word for word; `about`, in our words, says what it is about where the quote alone does not. Throws when the doc no longer says it. */
export interface DocLine { doc: string; anchor: string; quote: string; about?: string }
export function docLine(l: DocLine): DocLine {
  if (!flat(l.doc).includes(l.quote)) throw new Error(`${l.doc} no longer says: ${l.quote}`);
  return l;
}
const quoted = (l: DocLine) => `${l.about ? `${esc(l.about)} ` : ""}“${esc(docLine(l).quote)}” ${outLink(repoHref(l.doc, l.anchor), l.doc)}`;

/** The "Not yet" line, and the docs' own sentences behind each part of it. */
export const NOT_YET_LINE = "No SOC 2 report, no ISO 27001 audit and no third-party penetration test yet; sandbox and testnet only; Purser's independent security review is pending.";
export const NOT_YET_SOURCES: readonly DocLine[] = [
  { doc: "docs/security.md", anchor: "#checks", quote: "No third-party penetration test has been run" },
  { doc: "docs/controls.md", anchor: "", quote: "This is not a SOC 2 report: no auditor has tested these controls, and the build runs on the Airwallex sandbox and Alta testnet only." },
  { doc: "docs/cloud.md", anchor: "#before-real-customer-data", about: "The SME product, still to do before real customer data:", quote: "An independent security review of this code after these fixes, and a red-team run against a deployed staging copy." },
];
export const NOT_IN_PLACE = { doc: "docs/controls.md", anchor: "#not-in-place-summary" };
/** The full matrix behind the page: each risk, its control, who enforces it, its test and its evidence. */
export const CONTROLS_MATRIX = "docs/controls-matrix.md";

/**
 * "If the approver is unavailable" (the panel's review, 12 Nov): what happens when the approver is away or loses the
 * phone, and who may enrol a new passkey. docs/security.md's section of that name, at most five lines, shown in the doc's
 * own words. `id` is the anchor other pages link to (security#unavailable: guarantee 1 on /proof).
 */
export const UNAVAILABLE = { id: "unavailable", doc: "docs/security.md", heading: "If the approver is unavailable", anchor: "#if-the-approver-is-unavailable" } as const;
/**
 * The section's lines, in the doc's order and words: bold and code marks out, and without the files and commands each
 * line names in brackets at its end (the doc keeps them; the page links the doc). Not one to five numbered lines, each
 * ending with what it cites: an error.
 */
export function unavailableLines(text: string = repoText(UNAVAILABLE.doc)): string[] {
  const body = new RegExp(`^## ${UNAVAILABLE.heading}\\n\\n([\\s\\S]*?)\\n(?=## |$(?![\\s\\S]))`, "m").exec(text)?.[1] ?? "";
  const lines = body.split("\n").filter((l) => l.trim());
  if (lines.length < 1 || lines.length > 5 || lines.some((l) => !/^\d\. \S[^\n]*[.!?] \(`[^\n]*\)$/.test(l))) throw new Error(`${UNAVAILABLE.doc}: "${UNAVAILABLE.heading}" must answer in one to five numbered lines, each ending with the files it cites`);
  return lines.map((l) => l.replace(/^\d\. /, "").replace(/ \(`[^\n]*\)$/, "").replace(/\*\*|`/g, "").trim());
}

/** What the attack tests ran on, in the footer's "What's real?". */
export const HARNESS_LINE = "Every attack ran in this repository's test harness: Purser's own code is the real code; Airwallex, Alta, the model and the phones are simulated. Nothing here attacked a live rail.";
/** What the architecture drawing is, in the footer's "What's real?". */
export const ARCH_REAL_LINE = "How a payment is guarded is a schematic: its moving dots illustrate one payment, they are not a recording; the evidence items below it link the runs.";

/**
 * The line under the heading (21 Nov): the three newest attack tests, each figure as its evidence item shows it, read
 * from the same records (./securityEvidence.ts).
 */
export function securityLead(groups: EvGroup[] = securityEvidence()): string {
  const by = (id: string) => {
    const it = evidenceItems(groups).find((x) => x.id === id);
    if (!it) throw new Error(`/security: no evidence item ${id}`);
    return it;
  };
  const zt = by("e-zerotrust"), rt = by("e-redteam");
  return `No single part of Purser is trusted to pay. We attacked it on purpose, in our own test world: ${zt.fig.toLowerCase()} attacks on the payment path were stopped, and ${rt.fig.toLowerCase()} on the public API.`;
}

/** The four figures in the hero, each an evidence item of the page (its id), in this order. */
export const HERO_ITEMS: readonly { id: string; label?: string }[] = [
  { id: "e-zerotrust", label: "attacks on the payment path stopped" },
  { id: "c-try-cent", label: "one-cent changes refused after approval" },
  { id: "e-redteam", label: "attacks on the demo's API held" },
  { id: "c-dafny", label: "Dafny proof obligations verified, 0 errors" },
];
export const SECURITY_H1 = "Security and trust";

/** Beside the heading: what signs an approval, the records and the connections, each read from post-quantum.md and the CBOM. */
export function heroRows(f = pqFacts()): [title: string, line: string][] {
  return [
    ["Two signatures on an approval", `Your passkey (${f.passkey}) and a post-quantum key (${f.leg}), both over the exact terms`],
    ["Two signatures on the records", `${f.schemeWords}, on the audit log's checkpoints`],
    ["Post-quantum connections", `${f.tlsGroup}, measured on ${f.tlsHosts === f.tlsOf ? (f.tlsOf === 2 ? "both" : `all ${f.tlsOf}`) : `${f.tlsHosts} of ${f.tlsOf}`} public hosts`],
    ["Every algorithm, listed", `In a public inventory (${f.cbom})`],
  ];
}

/** The hero: the heading, the lead, two ways on; beside them what signs what. Then four figures. */
export function heroHtml(lead: string, cs: SecCategory[]): string {
  const all = cs.flatMap((c) => c.items);
  const stats = HERO_ITEMS.map((h) => {
    const i = all.find((x) => x.id === h.id);
    if (!i) throw new Error(`/security: no figure ${h.id} for the hero`);
    return { ...h, i };
  });
  const li = ({ label, i }: (typeof stats)[number]) => `<li data-stat="${esc(i.id)}" data-rec="${esc(i.rec)}"><a href="${esc(itemHref(i))}" target="_blank" rel="noopener"><b class="sxs-f">${esc(i.fig)}</b><span class="sxs-l">${esc(label ?? i.label)}</span><span class="sxs-k">${esc(EV_TAG_WORDS[i.tag])}</span></a></li>`;
  return `<section class="sxh" aria-labelledby="sxh-h">
<div class="wrap sxh-g">
<div class="sxh-t"><h1 id="sxh-h">${esc(SECURITY_H1)}</h1>
<p class="lead">${esc(lead)}</p>
<p class="sxh-go"><a class="btn" href="#hybrid">${esc("The two signatures")}</a><a class="btn" href="#report">${esc("Report a vulnerability")}</a></p>
<p class="sxh-more"><a href="#not-finished">${esc("What is not finished")}</a><a href="#classical">${esc("What is not post-quantum yet")}</a>${outLink(repoHref(CONTROLS_MATRIX), "Every risk, its control and its test")}</p></div>
<ul class="card rows sxh-l" aria-label="${esc("How approvals, records and connections are signed")}">${heroRows().map(([title, line]) => `<li class="row"><span class="t"><b>${esc(title)}</b><span>${esc(line)}</span></span></li>`).join("")}</ul>
</div>
<div class="wrap"><ul class="sxstats card" aria-label="${esc("Four figures from the records")}">${stats.map(li).join("")}</ul></div>
</section>`;
}

export const SECURITY_CSS = `main.secp { padding: 0 0 24px; }
.secp > .wrap { display: grid; gap: 24px; }
.secp [id] { scroll-margin-top: 24px; }
.sxh { padding: clamp(32px, 5vw, 72px) 0 56px; }
.sxh-g { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.32fr); gap: 32px 56px; align-items: center; margin-bottom: 32px; }
.sxh .lead { margin: 20px 0 24px; max-width: 30em; }
.sxh-go, .sxh-more { display: flex; flex-wrap: wrap; gap: 12px; margin: 0; }
.sxh-more { gap: 0 20px; margin-top: 12px; font-size: 14px; } .sxh-more a { display: inline-flex; align-items: center; min-height: 44px; color: var(--muted); text-underline-offset: 3px; }
ul.sxh-l { list-style: none; margin: 0; padding: 0; } .sxh-l .t span { overflow-wrap: anywhere; }
@media (max-width: 1080px) { .sxh-g { grid-template-columns: minmax(0, 1fr); } }
ul.sxstats { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
ul.sxstats li + li { border-left: 1px solid var(--line); }
ul.sxstats a { display: flex; flex-direction: column; gap: 2px; height: 100%; padding: 20px 22px; color: inherit; text-decoration: none; }
ul.sxstats a:hover .sxs-l { text-decoration: underline; text-underline-offset: 3px; }
.sxs-f { font-size: 28px; letter-spacing: -.02em; line-height: 1.2; }
.sxs-l { font-size: 14px; line-height: 1.5; } .sxs-k { font-size: 14px; color: var(--muted); }
@media (max-width: 760px) { ul.sxstats { grid-template-columns: repeat(2, minmax(0, 1fr)); } ul.sxstats li:nth-child(3) { border-left: 0; } ul.sxstats li:nth-child(n+3) { border-top: 1px solid var(--line); } ul.sxstats a { padding: 16px; } .sxh-g > * { min-width: 0; } .sxh-l .row { flex-wrap: nowrap; } }
.sc-legend { margin: -6px 0 0; font-size: 14px; line-height: 1.45; color: var(--muted); }
/* The limits of this build, last: what is not in place, and what is not finished. */
.sec-lim { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); align-items: stretch; }
@media (min-width: 1000px) { .sec-lim { grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); } }
.sec-lim > .card { margin: 0; }
.sec-lim .pc p { font-size: 16px; }
.sec-lim .pc.notyet-c, .sec-lim .nf { border-left: 0; }
.sec-lim .nf { padding: 20px; display: flex; flex-direction: column; gap: 6px; }
.sec-lim .nf h2 { font-size: 16px; font-weight: 600; } .sec-lim .nf h2 .ic { width: 36px; height: 36px; border-radius: 11px; display: grid; place-items: center; background: var(--sunken); color: var(--text); flex: none; }
.sec-lim .nf ul { font-size: 16px; line-height: 1.45; }
.sec-lim .nf details.jq { margin-top: auto; }
.sec-lim a.pf, .sec-lim ul.pl a.pf, .sec-lim .nf .links a { display: inline-flex; align-items: center; min-height: 44px; }
.sec-lim details.fold > summary { min-height: 44px; }
.sec-lim .nf .jq details { margin-top: 6px; } .sec-lim .nf .jq summary { min-height: 44px; display: flex; align-items: center; }`;

/** The limits of this build: what is not in place yet (with its sources), and what is not finished (#not-finished). */
export function limitsHtml(): string {
  return `<div class="sec-lim" id="limits">
  <article class="pc card fd notyet-c" id="s-notyet"><h2><span class="ic">${icon("clock", 19)}</span>${esc("Not yet")}</h2>
    <p>${esc(NOT_YET_LINE)}</p>
    ${foldHtml("Sources", [...NOT_YET_SOURCES.map(quoted), outLink(repoHref(NOT_IN_PLACE.doc, NOT_IN_PLACE.anchor), "What is not in place")])}</article>
  ${notFinishedHtml()}
  ${supportPeriodsHtml()}
</div>`;
}

/**
 * 11 Dec 2026 (Max: "we added many new things; show them on the website"): what is new in Purser Security since v1.8.0,
 * each card linked to the document that holds it. Test money only.
 */
export const NEW_SECURITY: readonly { icon: string; h: string; p: string; doc: string; anchor?: string }[] = [
  { icon: "shield-check", h: "What off leaves open", p: "Each security setting says what switching it off leaves open; owners can ask Ask Purser about the posture.", doc: "docs/cloud.md" },
  { icon: "file-check", h: "Terms bound tighter", p: "The signed terms bind the company, the policy in force, the fee, the FX quote and the attempt; a dispute pack verifies offline.", doc: "docs/evidence-for-disputes.md" },
  { icon: "users", h: "An auditor key that ends", p: "Read-only, its own company only, at most 30 days; a legal hold keeps records while a court asks.", doc: "docs/security/roles.md" },
  { icon: "lock", h: "Signed out on an anomaly", p: "Five failed passkey checks by a person's own session end every session; honeytokens raise their own alarm.", doc: "docs/cloud.md", anchor: "#signed-out-on-an-anomaly" },
  { icon: "check", h: "Hard limits", p: "No list answers more than 200 items; one post-quantum verification per request; WebCrypto keys never extractable.", doc: "docs/security.md", anchor: "#limits-on-every-external-call" },
  { icon: "agent", h: "Agentic AI Top 10", p: "OWASP's ten risks for AI agents, each mapped to what stops it and the test that shows it.", doc: "docs/security/SECURITY-MAPPING.md" },
];
export const NEW_CSS = `
/* 11 Dec: what is new, six cards. */
.sec-new { margin: 48px 0; }
.sec-new h2 { margin: 4px 0 18px; }
.sec-newgrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; list-style: none; margin: 0; padding: 0; }
.sec-newgrid a { display: grid; gap: 6px; height: 100%; padding: 18px; border: 1px solid var(--border); border-radius: 16px; background: var(--surface); color: inherit; text-decoration: none; transition: transform .2s ease, border-color .2s ease; }
.sec-newgrid a:hover { border-color: var(--track); }
.sec-newgrid span:last-child { color: var(--muted); font-size: 14px; line-height: 1.45; }
.sec-newic { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 11px; background: var(--accent-soft); color: var(--text); }
@media (prefers-reduced-motion: reduce) { .sec-newgrid a { transition: none; } .sec-newgrid a:hover { transform: none; } }
`;
function newHtml(): string {
  return `<section class="sec-new" aria-labelledby="h-secnew"><h2 id="h-secnew">What changed this week</h2>
<ul class="sec-newgrid">${NEW_SECURITY.map((x) => `<li><a href="${esc(repoHref(x.doc, x.anchor ?? ""))}" target="_blank" rel="noopener"><span class="sec-newic">${icon(x.icon, 20)}</span><b>${esc(x.h)}</b><span>${esc(x.p)}</span></a></li>`).join("")}</ul></section>`;
}

/** The calm hero and the grid under it (13 Dec 2026), in the site kit's thin type and Purser's blues; no orange, no green. */
export const CALM_CSS = `
main.secp { --ok: var(--muted); --ok-soft: rgba(110, 160, 255, .14); --warn: #8494b8; --awx: var(--muted); --metal: var(--muted); }
main.secp .sxh .sxm, main.secp .sxh-grid .sxm-ls { --sxm-copper: #8494b8; --sxa-copper: #8494b8; }
.secp > section.sxh { padding: clamp(36px, 7vw, 96px) 0 clamp(20px, 4vw, 40px); overflow: visible; }
.sxh::before { display: none; }
.secp > section.sxh > .wrap { grid-template-areas: "t" "m"; }
@media (min-width: 1000px) { .secp > section.sxh > .wrap { grid-template-columns: minmax(0, 1fr) 340px; grid-template-areas: "t m"; } }
.sxh h1 {  line-height: 1.02; letter-spacing: -.045em; margin: 14px 0 14px; }
.sxh .lead .sx-strong { display: block; font-size: 24px; font-weight: 400; color: var(--text); }
.sxh .lead .sx-att { display: block; margin-top: 6px; font-size: 16px; color: var(--muted); }
.sxh-go { gap: 12px; } .sxh-go .btn { height: 48px; }
figure.sxm-solo { justify-self: center; margin: 0; }
figure.sxm-solo .sxm-art svg { width: min(300px, 64vw); height: auto; overflow: visible; }
.secp > section.sxh-grid { padding: 8px 0 24px; }
.sxh-grid .wrap { display: grid; gap: 16px; }
.sxh-att { margin: 0; color: var(--muted); font-size: 16px; line-height: 1.5; max-width: 52em; }
.sxh-grid ul.sxm-ls { grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; }
.sxh-grid li.sxm-l { animation: none; }
.sxh-grid li.t-classical { border-color: rgba(132, 148, 184, .45); }
.sxh-more { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 0; }
.sxh-more a { display: inline-flex; align-items: center; min-height: 44px; color: var(--muted); text-decoration: none; font-size: 16px; }
.sxh-more a:hover { text-decoration: underline; }
ul.sxstats a { background: color-mix(in srgb, var(--surface) 62%, transparent); border-color: var(--line); }
.sxs-f { font-weight: 400; letter-spacing: -.04em; }
.sxs-ic { background: var(--card); color: var(--muted); }
.sxs-k { color: var(--muted); }
main.secp > .wrap { grid-template-columns: minmax(0, 1fr); }
/* 13 Dec 2026 (the owner: "cut content hard"): the scored layers and this week's changes behind one disclosure. */
details.sx-more { margin: 28px 0 0; padding: 4px 22px; border-radius: 20px; }
details.sx-more > summary { cursor: pointer; min-height: 60px; display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 16px; color: var(--text); list-style: none; }
details.sx-more > summary::-webkit-details-marker { display: none; } details.sx-more > summary svg { color: var(--muted); flex: none; } details.sx-more[open] > summary svg { transform: rotate(180deg); }
details.sx-more[open] { padding-bottom: 20px; }
`;

export function securityPage(): string {
  const groups = securityEvidence();
  const away = unavailableLines().map((quote) => docLine({ doc: UNAVAILABLE.doc, anchor: UNAVAILABLE.anchor, quote }).quote);
  const cats = securityCategories({ away, awayLink: outLink(repoHref(UNAVAILABLE.doc, UNAVAILABLE.anchor), UNAVAILABLE.doc), groups });
  // 21 Nov (Max: "security page is still not upgraded"): /proof's design language. The hero (its own background) with four
  // figures; how a payment is guarded (the trust boundaries); the six categories, each figure a tile to its record and
  // its depth folded; the limits of this build last.
  // 4 Dec (owner: Purser Security its own place on the site): the trust globe as the first picture, then the hero with
  // the mark, then the seven layers, the six cards and their PDF (src/redesign/securityVisuals.ts).
  const body = `<main class="secp sk">
${heroHtml(securityLead(groups), cats)}
<div class="wrap">
  ${invariantsHtml()}
  <details class="sx-more card" id="layers-more"><summary>${esc("Every defence layer, scored, and what changed this week")}${icon("chevron-down", 16)}</summary>
  ${sentinelHtml()}
  ${newHtml()}
  </details>
  ${defencesHtml()}
  ${hybridHtml()}
  ${classicalHtml()}
  ${archHtml()}
  ${categoryNavHtml(cats)}
  <p class="sc-legend">${esc(LEGEND)}</p>
  ${categoriesHtml(cats)}
  ${limitsHtml()}
  ${reportHtml()}
</div></main>`;
  return page({
    title: "Security and trust", path: "/security", tab: "security",
    description: "How Purser guards company money: the trust boundaries a payment passes, then approval, limits, agents and keys, money movement, testing and data, each figure linked to its record; and what is not in place yet. Sandbox and testnet only.",
    css: `${PRODUCT_CSS}\n${ARCH_CSS}\n${CATEGORIES_CSS}\n${SECURITY_CSS}\n${NOT_FINISHED_CSS}\n${DEFENCES_CSS}\n${VISUALS_CSS}\n${NEW_CSS}\n${sentinelCss()}\n${KIT_CSS}\n${INVARIANTS_CSS}\n${CALM_CSS}\n${SUPPORT_PERIODS_CSS}`,
    body, stage: false, invite: PILOT_PATH,
    source: "Source: docs/evidence/evidence-wall.json and the records each figure links, docs/zero-trust/report.json, docs/policy-opa.md, and the docs each fold names.",
    real: [
      "Sandbox and testnet only: Airwallex's sandbox, Alta's testnet, test money.",
      HARNESS_LINE,
      ARCH_REAL_LINE,
      NOT_YET_LINE,
    ],
  });
}

/** Under the categories' nav: what a tile is and what its tag says. */
export const LEGEND = "Tap a figure for its committed record; its tag says where it ran. Test money only.";
