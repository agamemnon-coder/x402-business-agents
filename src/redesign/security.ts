// /security, "Security and trust". Since 21 Nov, later (Max: "security page is still not upgraded"), in /proof's
// design language: the hero (over its own background since 4 Dec 2026, ./securityBackdrop.ts) with one strong line and
// four figures, each a link to its record; how a payment is guarded, the trust boundaries with each control linked to its code (./securityArch.ts);
// six categories (./securityCategories.ts: approval, limits, agents and keys, money, testing, data), each one line, its
// figures as tiles (every item of ./securityEvidence.ts and a few of the evidence wall's tiles, each read from its
// record), its controls as chips and its depth folded; the limits of this build last ("Not yet" and "What is not
// finished", ./notFinished.ts, #not-finished, which /proof links). "If the approver is unavailable" is the approval
// category's fold (#unavailable). Nothing here is typed in: a doc that no longer says a quoted line is an error, never a
// guess.

import { hybridHtml, invariantsHtml } from "./securityInvariants.js";
import { KIT_CSS } from "./siteKit.js";
import { PRODUCT_CSS, existingDoc, foldHtml, outLink, repoHref, repoText } from "./productPage.js";
import { esc, page } from "./ui.js";
import { pageHead, PARTS_CSS, rowsHtml, SEAL_PART_JS } from "./parts.js";
import { SECURITY_LOOK_CSS } from "./securityLook.js";
import { archHtml } from "./securityArch.js";
import { EV_TAG_WORDS, evidenceItems, itemHref, securityEvidence, type EvGroup } from "./securityEvidence.js";
import { categoryHtml, securityCategories, type SecCategory } from "./securityCategories.js";
import { notFinishedHtml } from "./notFinished.js";
import { classicalHtml, defencesHtml, reportHtml } from "./securityDefences.js";
import { sentinelCss, sentinelHtml } from "./securitySentinel.js";
import { supportPeriodsHtml } from "./supportPeriods.js";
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
  const rt = by("e-attacks"), api = by("e-redteam");
  return `No single part of Purser is trusted to pay. We attacked it on purpose, in our own test world: ${rt.fig.toLowerCase()} attacks were stopped before money moved, and ${api.fig.toLowerCase()} on the public API.`;
}

/** The four figures in the hero, each an evidence item of the page (its id), in this order. */
export const HERO_ITEMS: readonly { id: string; label?: string }[] = [
  { id: "e-attacks", label: "attacks stopped before money moved" },
  { id: "c-try-cent", label: "one-cent changes refused after approval" },
  { id: "e-redteam", label: "attacks on the demo's API held" },
  { id: "c-dafny", label: "Dafny proof obligations verified, 0 errors" },
];
export const SECURITY_H1 = "Security and trust";

/** The top: the heading, the lead, the ways on and one example seal. Then four figures. */
export function heroHtml(lead: string, cs: SecCategory[]): string {
  const all = cs.flatMap((c) => c.items);
  const stats = HERO_ITEMS.map((h) => {
    const i = all.find((x) => x.id === h.id);
    if (!i) throw new Error(`/security: no figure ${h.id} for the hero`);
    return { ...h, i };
  });
  const li = ({ label, i }: (typeof stats)[number]) => `<li data-stat="${esc(i.id)}" data-rec="${esc(i.rec)}"><a href="${esc(itemHref(i))}" target="_blank" rel="noopener"><b class="sxs-f">${esc(i.fig)}</b><span class="sxs-l">${esc(label ?? i.label)}</span><span class="sxs-k">${esc(EV_TAG_WORDS[i.tag])}</span></a></li>`;
  return `${pageHead({ h1: SECURITY_H1, line: lead, seal: true, acts: `<a class="btn primary" href="#invariants">${esc("See the seven rules")}</a><a class="btn" href="#not-finished">${esc("What is not finished")}</a><a href="#report">${esc("Report a vulnerability")}</a>` })}
<ul class="sxstats" aria-label="${esc("Four figures from the records")}">${stats.map(li).join("")}</ul>`;
}

/** The limits of this build: what is not in place yet (with its sources), and what is not finished (#not-finished). */
export function limitsHtml(): string {
  return `<section class="two" id="limits" aria-labelledby="h-limits"><div class="two-h"><h2 id="h-limits">${esc("What is not there yet")}</h2><p>${esc("Read this before you trust us with anything real.")}</p></div><div class="sec-lim">
  <article class="notyet-c" id="s-notyet"><h2>${esc("Not yet")}</h2>
    <p>${esc(NOT_YET_LINE)}</p>
    ${foldHtml("Sources", [...NOT_YET_SOURCES.map(quoted), outLink(repoHref(NOT_IN_PLACE.doc, NOT_IN_PLACE.anchor), "What is not in place")])}</article>
  ${notFinishedHtml()}
  ${supportPeriodsHtml()}
</div></section>`;
}

/**
 * 11 Dec 2026 (Max: "we added many new things; show them on the website"): what is new in Purser Security since v1.8.0,
 * each card linked to the document that holds it. Test money only.
 */
export const NEW_SECURITY: readonly { h: string; p: string; doc: string; anchor?: string }[] = [
  { h: "What off leaves open", p: "Each security setting says what switching it off leaves open; owners can ask Ask Purser about the posture.", doc: "docs/cloud.md" },
  { h: "Terms bound tighter", p: "The signed terms bind the company, the policy in force, the fee, the FX quote and the attempt; a dispute pack verifies offline.", doc: "docs/evidence-for-disputes.md" },
  { h: "An auditor key that ends", p: "Read-only, its own company only, at most 30 days; a legal hold keeps records while a court asks.", doc: "docs/security/roles.md" },
  { h: "Signed out on an anomaly", p: "Five failed passkey checks by a person's own session end every session; honeytokens raise their own alarm.", doc: "docs/cloud.md", anchor: "#signed-out-on-an-anomaly" },
  { h: "Hard limits", p: "No list answers more than 200 items; one post-quantum verification per request; WebCrypto keys never extractable.", doc: "docs/security.md", anchor: "#limits-on-every-external-call" },
  { h: "Agentic AI Top 10", p: "OWASP's ten risks for AI agents, each mapped to what stops it and the test that shows it.", doc: "docs/security/SECURITY-MAPPING.md" },
];
/** The day of that list, said on the page: a "this week" that nobody updates is untrue a week later. */
export const NEW_SECURITY_DAY = "11 December 2026";
function newHtml(): string {
  return `<section class="sec-new" aria-labelledby="h-secnew"><h2 id="h-secnew">${esc(`What changed on ${NEW_SECURITY_DAY}`)}</h2>${rowsHtml(NEW_SECURITY.map((x) => ({ title: x.h, text: x.p, href: repoHref(x.doc, x.anchor ?? ""), external: true })))}</section>`;
}

/** A line of the list that opens in place. */
const lineHtml = (title: string, line: string, html: string, id = "") => `<details${id ? ` id="${esc(id)}"` : ""}><summary><span><b>${esc(title)}</b><small>${esc(line)}</small></span></summary><div class="sx-in">${html}</div></details>`;
/** Everything behind the page, one line each: the drawing, the layers, the scores, what is new, and the six subjects. */
const detailHtml = (cats: SecCategory[]) => `<section class="two" id="detail" aria-labelledby="h-detail"><div class="two-h"><h2 id="h-detail">${esc("The detail, with its records")}</h2><p>${esc(LEGEND)}</p><p>${outLink(repoHref(CONTROLS_MATRIX), "Every risk, its control and its test")}</p></div>
<div class="sx-list">${lineHtml("How a payment is guarded", "Five layers, and what stands between every two.", archHtml())}
${lineHtml("Four layers of defence", "In the documents' own words, each with a figure from its record.", defencesHtml())}
${lineHtml("Every defence layer, scored", "Code sets the scores. The weakest layer is the overall score.", sentinelHtml(), "layers-more")}
${lineHtml(`What changed on ${NEW_SECURITY_DAY}`, "Six changes, each with its document.", newHtml())}
${cats.map(categoryHtml).join("\n")}</div></section>`;

export function securityPage(): string {
  const groups = securityEvidence();
  const away = unavailableLines().map((quote) => docLine({ doc: UNAVAILABLE.doc, anchor: UNAVAILABLE.anchor, quote }).quote);
  const cats = securityCategories({ away, awayLink: outLink(repoHref(UNAVAILABLE.doc, UNAVAILABLE.anchor), UNAVAILABLE.doc), groups });
  const body = `<main class="plain secp">
${heroHtml(securityLead(groups), cats)}
${invariantsHtml()}
${hybridHtml()}
${classicalHtml()}
${detailHtml(cats)}
${limitsHtml()}
${reportHtml()}
</main>`;
  return page({
    title: "Security and trust", path: "/security", tab: "security",
    description: "How Purser guards company money: the trust boundaries a payment passes, then approval, limits, agents and keys, money movement, testing and data, each figure linked to its record; and what is not in place yet. Sandbox and testnet only.",
    css: `${PRODUCT_CSS}
${KIT_CSS}
${PARTS_CSS}
${SECURITY_LOOK_CSS}
${sentinelCss()}`,
    body, js: SEAL_PART_JS, stage: false, invite: PILOT_PATH,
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
