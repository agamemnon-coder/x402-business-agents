// /company (13 Dec 2026, site v2; the owner's menu: Product, Developers, Trust, Company, Try it). Who builds Purser,
// how a change lands, who it works with and how to reach it: no personal address (the owner, 30 Nov: only /privacy
// carries one), no customer or figure that no record shows.

import { CONTACT_LINE } from "../config/brand.js";
import { labelPill, outLink, productPage, siteLink } from "./productPage.js";
import { headHtml, heroHtml, KIT_CSS } from "./siteKit.js";
import { esc, icon } from "./ui.js";
import { FINALIST_LINE } from "./home.js";

const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
const blob = (p: string) => `${REPO}/blob/main/${p}`;

export const COMPANY_LEAD = "Purser is the control layer between AI agents and a company's money. Built in the Netherlands, in the open, on test money until a company is ready for real money.";

export const COMPANY_FACTS: { icon: string; title: string; text: string; link: [string, string, boolean] }[] = [
  { icon: "globe", title: "Built in the EU", text: "In the Netherlands, for the GDPR: Purser Cloud's data in the EU.", link: ["privacy", "Privacy", false] },
  { icon: "users", title: "A person merges, never an AI", text: "AI writes and reviews code here; every change is reviewed and merged by a person, and money-path changes need a refusal test.", link: [blob("GOVERNANCE.md"), "Governance", true] },
  { icon: "file-text", title: "In the open", text: "The code, the tests and every record behind a figure are public.", link: [REPO, "GitHub", true] },
  { icon: "sparkles", title: FINALIST_LINE.replace(" · ", ": "), text: "Built for the Airwallex Agentic Banking Hackathon.", link: ["airwallex", "Built on Airwallex", false] },
];

export const PARTNERS: [string, string][] = [["airwallex", "Airwallex"], ["alta", "Alta"], ["visa", "Visa"], ["claude", "Claude"]];

export function companyPage(): string {
  const facts = `<section class="sk-sec" id="about">${headHtml("Company", "How Purser is built", "", "about-h")}
  <div class="sk-grid">${COMPANY_FACTS.map((f) => `<article class="sk-card"><div class="sk-top"><span class="sk-ic">${icon(f.icon, 20)}</span></div><h3>${esc(f.title)}</h3><p>${esc(f.text)}</p><div class="sk-links">${f.link[2] ? outLink(f.link[0], f.link[1]) : siteLink(f.link[0], f.link[1])}</div></article>`).join("")}</div></section>`;
  const partners = `<section class="sk-sec" id="partners">${headHtml("Works with", "The services Purser uses", "Names only say which services Purser uses; no endorsement implied.", "partners-h")}
  <p class="co-links">${PARTNERS.map(([h, l]) => siteLink(h, l)).join("")}</p></section>`;
  const contact = `<section class="sk-sec" id="contact"><div class="sk-card co-contact"><h3>${esc(CONTACT_LINE)}</h3><p>${esc("A free pilot on test money: a name and a work e-mail, nothing else. A person answers.")}</p><div class="sk-links"><a class="btn primary" href="business#pilot">${esc("Request a free pilot")}${icon("arrow-right", 16)}</a></div></div></section>`;
  return productPage({
    key: "company", title: "Company", h1: "Company", label: "Test money only", lead: COMPANY_LEAD,
    hero: heroHtml({ eyebrow: "Company", pill: labelPill("Test money only"), h1: "Company", lead: COMPANY_LEAD, actions: [{ href: "business#pilot", label: "Free pilot", primary: true, icon: "arrow-right" }, { href: "#about", label: "How it is built", icon: "info" }] }),
    flow: { invite: false },
    description: "Purser, the company: the control layer between AI agents and a company's money, built in the Netherlands (EU), in the open, merged by a person. Free pilot on test money.",
    css: `${KIT_CSS}\n.co-links { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0; } .co-contact { max-width: 640px; }`,
    body: `${facts}\n${partners}\n${contact}`,
    source: "Source: src/redesign/company.ts, GOVERNANCE.md.",
    real: ["Test money only: no customer uses Purser with real money yet.", "Partner names and marks only say which services Purser uses; no endorsement implied."],
  });
}
