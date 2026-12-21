// The security support period of each Purser product (Cyber Resilience Act, Art. 13(8): at least five years for a
// product placed on the market, unless it is expected to be used for less; 21 Dec 2026). One list, read by the /security
// page (./security.ts) and held word for word to docs/security/support-periods.md, which SECURITY.md (the Policy that
// /.well-known/security.txt names) links. Nothing is on the market yet: every product says so, and what it gets at its
// first release.

import { esc, icon } from "./ui.js";
import { outLink, repoHref, repoText } from "./productPage.js";

export const SUPPORT_PERIODS_DOC = "docs/security/support-periods.md";
/** The CRA's floor for a product placed on the market (Art. 13(8)). */
export const SUPPORT_YEARS = 5;

export interface SupportPeriod { product: string; status: string; period: string }

export const SUPPORT_PERIODS: readonly SupportPeriod[] = [
  { product: "Purser OS (the appliance and the Workstation images)", status: "pre-release", period: "pre-release, no support period yet; at first release: 5 years of security updates from that release" },
  { product: "Purser Key firmware", status: "pre-release (prototype)", period: "pre-release, no support period yet; at first release (the first device offered): 5 years of security updates from that release" },
  { product: "npm packages (purser-client, n8n-nodes-purser, purser-pq-webauthn, purser-pq-scan)", status: "free downloads, before the first paid offer", period: "pre-release, no support period yet; at first release (the first paid offer, when they count as placed on the market): 5 years of security updates for the major version then current" },
  { product: "Purser Cloud", status: "pilot, test money only", period: "pre-release, no support period yet; at first release: security updates for as long as the service runs, and at least 5 years for anything it is the remote data processing of" },
];

/** The doc's words must be the page's: throws when docs/security/support-periods.md no longer says a period. */
export function checkedSupportPeriods(): readonly SupportPeriod[] {
  const doc = repoText(SUPPORT_PERIODS_DOC).replace(/\*\*|`/g, "").replace(/\s+/g, " ");
  for (const p of SUPPORT_PERIODS) if (!doc.includes(`| ${p.product} | ${p.status} | ${p.period} |`)) throw new Error(`${SUPPORT_PERIODS_DOC} no longer says the support period of ${p.product}`);
  return SUPPORT_PERIODS;
}

/** The card on /security, beside "Not yet": each product, where it stands and its support period. */
export function supportPeriodsHtml(): string {
  const rows = checkedSupportPeriods().map((p) => `<li><b>${esc(p.product)}</b> <span class="sp-st">${esc(p.status)}</span><span>${esc(p.period)}</span></li>`).join("");
  return `<article class="pc card fd sp-c" id="s-support"><h2><span class="ic">${icon("shield-check", 19)}</span>${esc("Security support periods")}</h2>
    <p>${esc(`The Cyber Resilience Act asks at least ${SUPPORT_YEARS} years of security updates for a product on the market. Nothing of Purser is on the market yet; each product's period starts at its first release.`)}</p>
    <ul class="sp-list">${rows}</ul>
    <p>${outLink(repoHref(SUPPORT_PERIODS_DOC, ""), SUPPORT_PERIODS_DOC)}</p></article>`;
}

export const SUPPORT_PERIODS_CSS = `
/* 21 Dec 2026: the CRA support period of each product. */
.sec-lim .sp-c { padding: 20px; }
.sp-list { list-style: none; margin: 8px 0; padding: 0; display: grid; gap: 10px; font-size: 15px; line-height: 1.45; }
.sp-list li { display: grid; gap: 2px; }
.sp-st { color: var(--muted); font-size: 13.5px; }
`;
