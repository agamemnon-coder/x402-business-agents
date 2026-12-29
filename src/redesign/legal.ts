// The legal pages (21 Dec 2026, the owner: terms and conditions, data retention, privacy, data breaches and compliance
// on the site, for a pilot company to read). Each page is built from the record that holds it, where the page is built;
// a record that no longer says what the page says is an error, so no page is built on a guess:
//   - /subprocessors: the third-party register (docs/compliance/third-parties.json), the recipients of the record of
//     processing (src/compliance/gdpr.ts), each with its Chapter V class (src/compliance/thirdParties.ts chapterV);
//   - /retention: Purser Cloud's rules (docs/privacy/retention.md, "Rules per category"), the runner's periods
//     (src/compliance/retention.ts RETENTION, which docs/compliance/retention.md is held to) and the backups' window;
//   - /incidents: docs/compliance/incident-response.md, the breach register (docs/compliance/breach-register.md, never an
//     invented entry) and DORA's time limits (docs/compliance/dora-incident-classification.md);
//   - the contract set (21 Dec 2026, docs/compliance/templates/README.md), in English and Dutch, rendered as written with
//     the shared settings filled in (src/lib/legalSettings.ts): the terms, the DPA, the pilot agreement and the service
//     levels are bundled always but served only while the site's Worker has PURSER_LEGAL_ENTITY (src/lib/legalEntity.ts
//     LEGAL_ROUTES, `gated`): without a legal entity they are not terms anyone can accept, so their addresses answer 404
//     and no page links to them. The acceptable use policy, the responsible disclosure policy, the cookie statement and
//     the subprocessor change log are public always;
//   - /legal: the index of all of these, with the imprint once the entity is set (never an address: the owner's choice).
// Plain words; no cookie; no script beyond the site's flow; test money only, no customers, said where it matters.

import { absoluteLinks } from "../ui/absoluteLinks.js";
import { createHash } from "node:crypto";
import { personalDataRecipients } from "../compliance/templates.js";
import { chapterV, REGISTER_FILE, type ChapterV, type Register } from "../compliance/thirdParties.js";
import { periodWords, RETENTION } from "../compliance/retention.js";
import { LEGAL_ROUTES, legalRegion, type LegalRoute, type LegalTermsStamp } from "../lib/legalEntity.js";
import { LEGAL_SETTINGS, fillSettings } from "../lib/legalSettings.js";
import { SECURITY_CONTACT } from "../lib/securityTxt.js";
import { NO_COUNT_KEY } from "../business/pilotRequest.js";
import { mdInline, mdToHtml, section, sectionTable } from "./legalMarkdown.js";
import { AP_URL, HELD_LINE, LEAVE_GRACE_DAYS } from "./privacy.js";
import { labelPill, outLink, PRODUCT_CSS, repoHref, repoText } from "./productPage.js";
import { KIT_CSS, headHtml, heroHtml } from "./siteKit.js";
import { esc, icon, page } from "./ui.js";

export const LEGAL_PATH = "/legal";
export const SUBPROCESSORS_PATH = "/subprocessors";
export const RETENTION_PATH = "/retention";
export const INCIDENTS_PATH = "/incidents";
export const TERMS_PATH = "/terms";
export const DPA_PATH = "/dpa";

export const CLOUD_RETENTION_DOC = "docs/privacy/retention.md";
export const RUNNER_RETENTION_DOC = "docs/compliance/retention.md";
export const INCIDENT_DOC = "docs/compliance/incident-response.md";
export const BREACH_REGISTER_DOC = "docs/compliance/breach-register.md";
export const DORA_DOC = "docs/compliance/dora-incident-classification.md";
export const TERMS_DOC = "docs/compliance/templates/terms-of-service.md";
export const DPA_DOC = "docs/compliance/templates/dpa.md";
export const PILOT_AGREEMENT_DOC = "docs/compliance/templates/pilot-agreement.md";

/** Files the legal pages link to as pages of this site, not as files on GitHub. */
const SITE_LINKS: Readonly<Record<string, string>> = {
  [DPA_DOC]: DPA_PATH, [TERMS_DOC]: TERMS_PATH, [INCIDENT_DOC]: INCIDENTS_PATH, [BREACH_REGISTER_DOC]: `${INCIDENTS_PATH}#register`,
  [CLOUD_RETENTION_DOC]: RETENTION_PATH, [RUNNER_RETENTION_DOC]: RETENTION_PATH,
};

const LEGAL_CSS = `${PRODUCT_CSS}
${KIT_CSS}
main.sk.lg { padding-bottom: 64px; }
@media (max-width: 640px) { .lg-doc td:first-child { font-weight: 640; color: var(--text); } }
.lg-count { display: grid; gap: 4px; margin: 0 0 24px; padding: 20px 24px; } .lg-count label { display: inline-flex; align-items: center; gap: 12px; min-height: 44px; font-size: 18px; color: var(--text); cursor: pointer; } .lg-count input { width: 22px; height: 22px; accent-color: var(--text); } .lg-count p { margin: 0; color: var(--muted); }
.lg .sk-card a.lg-go { font-size: 18px; color: var(--text); text-decoration: none; }
.lg .sk-card a.lg-go:hover { text-decoration: underline; }
.lg .sk-card a.lg-go::after { content: " →"; color: var(--muted); }
.lg-grid { list-style: none; margin: 0; padding: 0; }
.lg-tw { overflow-x: auto; min-width: 0; }
.lg-t td, .lg-t th { font-size: 14px; line-height: 1.45; }
.lg-t td code, .lg-t th code, .lg-doc code { font: 400 14px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
.lg-doc { padding: clamp(18px, 3vw, 36px); border-radius: 22px; display: grid; gap: 12px; min-width: 0; max-width: 860px; }
.lg-doc h2 { margin: 18px 0 0; font-size: 24px; letter-spacing: -.02em; }
.lg-doc h2:first-child { margin-top: 0; }
.lg-doc h3 { margin: 10px 0 0; font-size: 18px; }
.lg-doc p, .lg-doc li { margin: 0; font-size: 16px; line-height: 1.6; overflow-wrap: anywhere; }
.lg-doc ol, .lg-doc ul { margin: 0; padding-left: 22px; display: grid; gap: 6px; }
.lg-doc a.pf, .lg-open a.pf, .lg-t a.pf { display: inline; font-size: inherit; }
.lg-note { margin: 0; padding: 12px 16px; border-left: 1px solid var(--line); border-radius: 0 12px 12px 0; background: var(--raise); }
.lg-note p { margin: 0; font-size: 16px; line-height: 1.55; }
.lg-pre { margin: 0; padding: 14px 16px; border-radius: 14px; background: var(--raise); border: 1px solid var(--line); overflow-x: auto; font: 400 14px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--muted); }
.lg-meta { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0; color: var(--muted); font-size: 16px; }
.lg-meta b { color: var(--text); }
.lg-steps { list-style: none; margin: 0; padding: 0; }
.lg-steps .sk-card h3 { display: flex; align-items: center; gap: 10px; }
.lg-steps .sk-card h3 .i { color: var(--muted); flex: none; }
.lg-open { margin: 0; padding: 16px 20px 16px 38px; border-radius: 18px; line-height: 1.55; }
.lg-open li + li { margin-top: 6px; }
dl.lg-imprint { display: grid; gap: 0; margin: 0; padding: 6px 20px; border-radius: 18px; background: var(--card); border: 1px solid var(--line); max-width: 720px; }
dl.lg-imprint > div { display: grid; grid-template-columns: minmax(120px, 30%) minmax(0, 1fr); gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); }
dl.lg-imprint > div:first-child { border-top: 0; }
dl.lg-imprint dt { color: var(--muted); font-size: 14px; }
dl.lg-imprint dd { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
@media (max-width: 560px) { dl.lg-imprint > div { grid-template-columns: minmax(0, 1fr); gap: 2px; } }
`;

/** The lines under "What's real?" on every legal page. */
const REAL = [`Test money only: Purser runs in sandboxes and on a testnet. ${HELD_LINE}`, "Built from the compliance records in the repository; not legal advice, and not reviewed by a lawyer."];

function legalPage(o: { path: string; lang?: "en" | "nl"; title: string; description: string; h1: string; lead: string; body: string; source: string; actions?: { href: string; label: string; primary?: boolean; icon?: string }[]; real?: string[] }): string {
  const hero = heroHtml({ pill: labelPill(o.lang === "nl" ? "Alleen testgeld" : "Test money only"), h1: o.h1, lead: o.lead, ...(o.actions ? { actions: o.actions } : {}) });
  const body = `<main class="sp sk lg"><div class="wrap">
  ${hero}
  ${o.body}
</div></main>`;
  return page({ title: o.title, description: o.description, path: o.path, lang: o.lang ?? "en", tab: null, css: LEGAL_CSS, body, source: o.source, real: o.real ?? REAL });
}

const sec = (id: string, kicker: string, title: string, sub: string, inner: string) => `<section class="sk-sec" id="${esc(id)}" aria-labelledby="${esc(id)}-h">${headHtml(title, sub, `${id}-h`)}${inner}</section>`;
const must = (ok: boolean, what: string) => { if (!ok) throw new Error(`legal pages: ${what}`); };
const flat = (s: string) => s.replace(/\n>[ \t]?/g, " ").replace(/\s+/g, " ");
/** A date "2026-11-26" in words, as the pages write dates. */
export const dateWords = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const loadReg = () => JSON.parse(repoText(REGISTER_FILE)) as Register;

// ---------------------------------------------------------------------------------------------------------- subprocessors

/** What a provider's Chapter V class means for the data it receives, in a reader's words. */
export const TRANSFER_WORDS: Record<ChapterV, string> = {
  eea: "In the EEA: no transfer.",
  adequate: "Outside the EEA, under an adequacy decision (GDPR Art. 45). For the United States that is the Data Privacy Framework, and only for a company on its list.",
  "third-country": "Outside the EEA, no adequacy decision: needs a transfer mechanism.",
  "public-chain": "A public chain, copied wherever its nodes run: no mechanism can cover it, so personal data is kept off it.",
  "not-recorded": "Not known yet: the provider's entity or data location is not recorded.",
};

export interface SubprocessorRow { id: string; name: string; service: string; data: string; where: string; transfer: ChapterV; mechanism: string; optional: boolean }

/** The subprocessors as the register and the record of processing hold them, in the register's order. */
export function subprocessorRows(register: Register = loadReg()): SubprocessorRow[] {
  return personalDataRecipients(register).map((p) => {
    const personal = p.data_shared.filter((d) => d.level === "Restricted" || d.level === "Secret");
    return {
      id: p.id, name: p.name, service: p.service,
      data: (personal.length ? personal : p.data_shared).map((d) => d.what).join("; "),
      where: p.location.replace(/\s*\(docs\/[^)]*\)/g, ""),
      transfer: chapterV(p), mechanism: p.transfer?.mechanism ?? "none recorded", optional: p.criticality === "optional",
    };
  });
}

export function subprocessorsPage(register: Register = loadReg()): string {
  must(/No provider is under a negotiated contract/.test(register.note), `${REGISTER_FILE} no longer says no provider is under a negotiated contract`);
  const rows = subprocessorRows(register);
  must(rows.length > 0, "the record of processing names no recipient");
  const table = (optional: boolean) => `<div class="lg-tw"><table class="sk-table lg-t"><thead><tr><th scope="col">Service</th><th scope="col">What it does</th><th scope="col">Personal data it receives</th><th scope="col">Where</th><th scope="col">Leaving the EU</th></tr></thead><tbody>${rows.filter((r) => r.optional === optional).map((r) => `<tr id="sp-${esc(r.id)}"><th scope="row">${esc(r.name)}</th><td>${esc(r.service)}</td><td>${esc(r.data)}</td><td class="m">${esc(r.where)}</td><td>${esc(TRANSFER_WORDS[r.transfer])}${r.mechanism !== "none recorded" ? ` ${esc(`Recorded from its own terms: ${r.mechanism.replace(/\s*\(templates\/[^)]*\)/, "")}.`)}` : r.transfer === "third-country" ? ` ${esc("None is recorded yet.")}` : ""}</td></tr>`).join("")}</tbody></table></div>`;
  const nCore = rows.filter((r) => !r.optional).length, nOpt = rows.length - nCore;
  const stamp = `<p class="lg-meta"><span>${esc("Register version")} <b>${esc(register.version)}</b></span><span>${esc("As of")} <b>${esc(dateWords(register.as_of))}</b></span><span>${esc("Review by")} <b>${esc(dateWords(register.review_by))}</b></span></p>`;
  const body = `${stamp}
${sec("core", "Always", "Used by Purser itself", `${nCore} services that Purser's code calls for every company.`, table(false))}
${sec("optional", "Opt-in", "Switched on per company", `${nOpt} services a company switches on itself, such as its bookkeeping package or chat alerts. Off until then.`, table(true))}
${sec("contracts", "Contracts", "What is signed, and what is not", "", `<ul class="lg-open sk-card"><li>${esc("Every service is used on its standard terms, with test or developer accounts. No data processing agreement that Purser signed with any of them is recorded yet.")}</li><li>${esc(`For ${rows.filter((r) => r.mechanism !== "none recorded").map((r) => r.name.split(" (")[0]).join(", ")} the transfer basis that their own standard terms name is recorded, with the day it was read. That is a record, not a lawyer's opinion. For the others none is recorded yet.`)}</li><li>${esc("A company's own invoices are refused until its signed agreement is recorded, and the transfer basis of every service that would touch them. One exception: a test company's owner can tick that Purser and Claude may read an invoice it uploads. That is a permission, not a signed agreement.")}</li><li>${esc("Not covered by that: the public trial and the pilot in 5 minutes. Where they are switched on, they take a visitor's own files with no recorded agreement, and erase them after 24 hours (the trial) or 7 days (the pilot in 5 minutes), unless the law requires us to keep them.")}</li><li>${esc(`A new or replaced subprocessor is announced ${LEGAL_SETTINGS.subprocessorNoticeDays} days before it applies, in the`)} <a class="pf" href="/subprocessor-changes">${esc("subprocessor change log")}</a> ${esc("and by e-mail to each customer.")}</li></ul>
<div class="links">${outLink(repoHref("docs/compliance/third-parties.md"), "The full register")}${outLink(repoHref(REGISTER_FILE), "The register as JSON")}${outLink(repoHref("docs/compliance/transfers.md"), "Transfers (GDPR Chapter V)")}</div>`)}`;
  return legalPage({
    path: SUBPROCESSORS_PATH, title: "Subprocessors", h1: "Subprocessors",
    lead: `Every outside service that receives personal data through Purser: what it receives, where, and on what basis it would leave the EU. From the third-party register, as of ${dateWords(register.as_of)}.`,
    description: `Purser's subprocessors: the ${rows.length} services that receive personal data, what each one receives, and where it is processed.`,
    body, source: `Source: ${REGISTER_FILE} and src/compliance/gdpr.ts (the record of processing), rendered by src/redesign/legal.ts.`,
  });
}

// -------------------------------------------------------------------------------------------------------------- retention

/** Purser Cloud's rules, as docs/privacy/retention.md's table holds them: category, examples, kept for, then. */
export function cloudRetentionRows(md = repoText(CLOUD_RETENTION_DOC)): string[][] {
  const t = sectionTable(md, "Rules per category");
  must(t.head.join("|") === "Category|Examples|Kept for|Then", `${CLOUD_RETENTION_DOC}'s table no longer has the columns the page shows`);
  return t.rows;
}

export const ACTION_WORDS = { keep: "Kept whole, then archived by procedure", delete: "Deleted", shred: "Crypto-shredded: key and text destroyed; the chain still verifies" } as const;

export function retentionPage(cloudMd = repoText(CLOUD_RETENTION_DOC), runnerMd = repoText(RUNNER_RETENTION_DOC)): string {
  const flatCloud = flat(cloudMd);
  must(flatCloud.includes("An engineering inventory, not legal advice"), `${CLOUD_RETENTION_DOC} no longer says it is not legal advice`);
  must(flatCloud.includes(`**${LEAVE_GRACE_DAYS} days** later (the grace period)`), `${CLOUD_RETENTION_DOC} no longer gives a ${LEAVE_GRACE_DAYS}-day grace period`);
  for (const r of RETENTION) must(runnerMd.includes(`\`${r.table}\``), `${RUNNER_RETENTION_DOC} no longer lists ${r.table}`);
  const cloud = cloudRetentionRows(cloudMd);
  const inl = (s: string) => mdInline(s, CLOUD_RETENTION_DOC, SITE_LINKS);
  const cloudTable = `<div class="lg-tw"><table class="sk-table lg-t"><thead><tr><th scope="col">What</th><th scope="col">For example</th><th scope="col">Kept for</th><th scope="col">Then</th></tr></thead><tbody>${cloud.map(([c, ex, kept, then]) => `<tr><th scope="row">${inl(c ?? "")}</th><td class="m">${inl(ex ?? "")}</td><td>${inl(kept ?? "")}</td><td>${inl(then ?? "")}</td></tr>`).join("")}</tbody></table></div>`;
  const principles = mdToHtml(section(cloudMd, "Principles"), CLOUD_RETENTION_DOC, SITE_LINKS);
  const runnerTable = `<div class="lg-tw"><table class="sk-table lg-t"><thead><tr><th scope="col">Record</th><th scope="col">Kept for</th><th scope="col">Then</th><th scope="col">Why</th></tr></thead><tbody>${RETENTION.map((r) => `<tr><th scope="row">${esc(r.kind)}<br><code>${esc(r.table)}</code></th><td>${esc(periodWords(r.keep))}</td><td>${esc(ACTION_WORDS[r.action])}</td><td class="m">${esc(r.basis)}</td></tr>`).join("")}</tbody></table></div>`;
  const backups = mdToHtml(section(runnerMd, "Erased data in backups (P15-019)"), RUNNER_RETENTION_DOC, SITE_LINKS);
  const body = `${sec("principles", "Principles", "How Purser decides what to keep", "", `<div class="card lg-doc">${principles}</div>`)}
${sec("cloud", "Purser Cloud", "What is kept, and for how long", "The rules Purser Cloud's code applies, by its daily and hourly jobs.", cloudTable)}
${sec("leaving", "Leaving", "When a company leaves", "", `<div class="card lg-doc"><p>${esc(`An owner downloads the company's export, then offboards with a fresh passkey check. Names become pseudonyms; contact details, passkeys and sessions go at once. The books stay unchanged for ${LEAVE_GRACE_DAYS} days, then are deleted whole. Only on the company's recorded instruction does Purser archive them for the seven years Dutch bookkeeping law asks of the company.`)}</p></div>`)}
${sec("backups", "Backups", "Erased data in backups", "", `<div class="card lg-doc">${backups}</div>`)}
${sec("runner", "Self-hosted", "The runner's ledger", "For a company that runs Purser's runner itself: the default periods, which the company confirms with its adviser.", runnerTable)}
${sec("sources", "Sources", "Where this is held", "", `<ul class="lg-open sk-card"><li>${esc("The periods are the engineering team's reading of Dutch law and the GDPR, to be confirmed with a qualified adviser. Not legal advice.")}</li></ul><div class="links">${outLink(repoHref(CLOUD_RETENTION_DOC), "Purser Cloud: retention and deletion")}${outLink(repoHref(RUNNER_RETENTION_DOC), "The runner: log retention")}${outLink(repoHref("cloud/src/privacy.ts"), "The code that deletes")}</div>`)}`;
  return legalPage({
    path: RETENTION_PATH, title: "Data retention", h1: "Data retention",
    lead: "What Purser keeps, for how long, and how it is deleted. Personal data goes at once on erasure; the books follow the company's choice.",
    description: `What Purser Cloud keeps, for how long, and how it is deleted; the ${LEAVE_GRACE_DAYS} days after a company leaves; and the backups.`,
    body, source: `Source: ${CLOUD_RETENTION_DOC}, ${RUNNER_RETENTION_DOC} and src/compliance/retention.ts, rendered by src/redesign/legal.ts.`,
    actions: [{ href: "#cloud", label: "How long", primary: true, icon: "clock" }, { href: "#leaving", label: "Leaving", icon: "log-out" }],
  });
}

// -------------------------------------------------------------------------------------------------------------- incidents

/** The breach register's entries (never invented: the rows of its table, the placeholder row left out). */
export function breachEntries(md = repoText(BREACH_REGISTER_DOC)): { head: string[]; rows: string[][] } {
  const t = sectionTable(md, "The register");
  return { head: t.head, rows: t.rows.filter((r) => !/^\*none yet\*$/.test(r[0] ?? "") && r.some((c) => c)) };
}

/** What the incident record says that the page repeats; each must still be in it. */
export const INCIDENT_FACTS = {
  processorHours: "within **48 hours** of becoming aware of the breach",
  authorityHours: "notifies the **Autoriteit Persoonsgegevens** within 72 hours of becoming aware of it",
  people: "tells the **people affected**, in plain words, without undue delay, when the breach is likely to result in a high risk",
  register: "Every one, notified or not, goes in the",
  never: "No incident in this repository has ever been reported to an authority",
} as const;

export const NO_BREACH_LINE = "No personal data breach has been recorded. No incident has ever been reported to an authority: nothing runs outside the sandbox.";

export function incidentsPage(ir = repoText(INCIDENT_DOC), br = repoText(BREACH_REGISTER_DOC), dora = repoText(DORA_DOC)): string {
  const flatIr = flat(ir);
  for (const [k, v] of Object.entries(INCIDENT_FACTS)) must(flatIr.includes(v), `${INCIDENT_DOC} no longer says (${k}): ${v}`);
  const entries = breachEntries(br);
  const columns = sectionTable(br, "How to fill it in").rows;
  const classes = sectionTable(ir, "Severity classes");
  must(classes.head[0] === "Class" && classes.head[1] === "Criteria" && classes.head[3] === "Evaluate within", `${INCIDENT_DOC}'s severity table no longer has the columns the page shows`);
  const limits = sectionTable(dora, "The reporting time limits");
  const inl = (s: string, doc: string) => mdInline(s, doc, SITE_LINKS);
  const steps: [string, string, string][] = [
    ["scan-face", "Detect", "Purser writes an audit event for every refusal and anomaly; a person evaluates each within the time its class sets."],
    ["lock", "Contain", "The emergency stop, pausing or revoking an agent, rotating a key. Then investigate from the signed audit pack."],
    ["mail", "Tell your company", "Your data in Purser Cloud: Purser tells each affected company without undue delay, within 48 hours of becoming aware (GDPR Art. 33(2); the draft DPA, clause 8). You decide whether to notify."],
    ["landmark", "Tell the authority", "Purser's own activities (this site, the demo, pilot requests): Purser notifies the Autoriteit Persoonsgegevens within 72 hours where feasible, unless the breach is unlikely to put people at risk (GDPR Art. 33)."],
    ["users", "Tell the people", "When a breach is likely to put people at high risk, they are told in plain words without undue delay (GDPR Art. 34)."],
    ["file-check", "Record it", "Every personal data breach goes in the breach register, notified or not, with the reasoning (GDPR Art. 33(5))."],
  ];
  const stepsHtml = `<ul class="sk-grid lg-steps">${steps.map(([ic, h, p]) => `<li class="sk-card"><h3>${icon(ic, 18)}${esc(h)}</h3><p>${esc(p)}</p></li>`).join("")}</ul>`;
  const classTable = `<div class="lg-tw"><table class="sk-table lg-t"><thead><tr><th scope="col">Class</th><th scope="col">When</th><th scope="col">Evaluated within</th></tr></thead><tbody>${classes.rows.map((r) => `<tr><th scope="row">${inl(r[0] ?? "", INCIDENT_DOC)}</th><td>${inl(r[1] ?? "", INCIDENT_DOC)}</td><td>${inl(r[3] ?? "", INCIDENT_DOC)}</td></tr>`).join("")}</tbody></table></div>`;
  const limitsTable = `<div class="lg-tw"><table class="sk-table lg-t"><thead><tr><th scope="col">Report</th><th scope="col">Due</th></tr></thead><tbody>${limits.rows.map((r) => `<tr><th scope="row">${inl(r[0] ?? "", DORA_DOC)}</th><td>${inl(r[1] ?? "", DORA_DOC)}</td></tr>`).join("")}</tbody></table></div>`;
  const registerState = entries.rows.length === 0
    ? `<p class="notyet">${esc(NO_BREACH_LINE)}</p>`
    : `<div class="lg-tw"><table class="sk-table lg-t"><thead><tr>${entries.head.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${entries.rows.map((r) => `<tr>${r.map((c) => `<td>${inl(c, BREACH_REGISTER_DOC)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const columnsHtml = `<details class="fold"><summary>${esc("What each entry records")}</summary><div class="lg-tw"><table class="sk-table lg-t"><tbody>${columns.map(([c, what]) => `<tr><th scope="row">${inl(c ?? "", BREACH_REGISTER_DOC)}</th><td>${inl(what ?? "", BREACH_REGISTER_DOC)}</td></tr>`).join("")}</tbody></table></div></details>`;
  const body = `${sec("steps", "In short", "What happens when something goes wrong", "", stepsHtml)}
${sec("classes", "Severity", "How serious it is", "Each class starts from an event Purser records. A person decides whether it is an incident, and which class.", classTable)}
${sec("register", "Breach register", "Breaches on record", "The public part of the register: how many, and what each entry records. It holds no personal data of the people affected.", `${registerState}${columnsHtml}`)}
${sec("dora", "DORA", "If you are a financial entity", "Purser is not a financial entity. If you are one, you classify a major ICT-related incident and report it to your authority (DORA Arts. 18 and 19). Purser hands you what it knows early enough for these limits.", limitsTable)}
${sec("contact", "Contact", "Report a problem", "", `<ul class="lg-open sk-card"><li>${esc("A security vulnerability, a suspected personal data breach or an incident:")} <a class="pf" href="mailto:${esc(SECURITY_CONTACT)}">${esc(SECURITY_CONTACT)}</a>${esc(", or privately as a GitHub security advisory, as")} <a class="pf" href="/.well-known/security.txt">security.txt</a> ${esc("says.")}</li><li>${esc("A question about your data, or a data-subject request: the privacy contact.")} <a class="pf" href="/privacy#contact">${esc("Privacy contact")}</a></li><li>${esc("A complaint about how Purser handles personal data: the Dutch supervisory authority, the Autoriteit Persoonsgegevens.")} ${outLink(AP_URL, "autoriteitpersoonsgegevens.nl")}</li></ul>
<div class="links">${outLink(repoHref(INCIDENT_DOC), "Incident response")}${outLink(repoHref(BREACH_REGISTER_DOC), "The breach register")}${outLink(repoHref(DORA_DOC), "DORA classification")}${outLink(repoHref("docs/runbook.md"), "The runbook")}</div>`)}`;
  return legalPage({
    path: INCIDENTS_PATH, title: "Incidents and data breaches", h1: "Incidents and data breaches",
    lead: "How Purser handles a security incident or a personal data breach: who is told, how fast, and what is recorded. GDPR Arts. 33 and 34, and DORA for a financial entity.",
    description: "What Purser does after a security incident or data breach: who is told, within how many hours, and the breach register.",
    body, source: `Source: ${INCIDENT_DOC}, ${BREACH_REGISTER_DOC} and ${DORA_DOC}, rendered by src/redesign/legal.ts.`,
    actions: [{ href: "#steps", label: "In short", primary: true, icon: "shield-check" }, { href: "#register", label: "The register", icon: "file-text" }],
  });
}

// --------------------------------------------------------------------------------------- the contract set and policies

/** A template's document control: its version, when it was written, and whether counsel reviewed it. */
export function docControl(md: string): { version: string; written: string; counsel: string } {
  const t = sectionTable(md, "Document control");
  const col = (name: string) => { const i = t.head.indexOf(name); must(i >= 0, `a template's document control has no "${name}" column`); return t.rows[0]![i]!; };
  return { version: col("Version"), written: col("Written"), counsel: col("Reviewed by counsel") };
}

/** The placeholder each agreement has for Purser's own details, filled by the Worker (src/lib/legalEntity.ts). */
export const TERMS_PARTY = "**[Purser's legal name, trade name, legal form and KvK number]**";
export const DPA_PROCESSOR = "**[Purser Cloud's operator: legal name, trade name, legal form, KvK number, contact]**";
export const VOORWAARDEN_PARTY = "**[Gegevens van Purser: naam, handelsnaam, rechtsvorm en KvK-nummer]**";
export const VERWERKER_PARTY = "**[Gegevens van de verwerker: naam, handelsnaam, rechtsvorm, KvK-nummer, contact]**";

/** The notes for the lawyer that a template carries in italics; left out of the page, counted on it. */
const COUNSEL_NOTE = /\s*\*(?:Lawyer|Owner to confirm|Counsel: open)[^*]*\*/g;
/** How many points a template leaves open: every note the page leaves out counts, whatever it is called. */
export const counselOpen = (md: string) => (md.match(/\*(?:Lawyer|Owner to confirm|Counsel: open)\b/g) ?? []).length;

/** A template's text for the site: from its first clause to "See also", the lawyer's notes left out. */
export function templateBody(md: string, from: string): string {
  const start = md.indexOf(`\n## ${from}`), end = md.indexOf("\n## See also");
  must(start >= 0 && end > start, `a template no longer has "## ${from}" before "## See also"`);
  return md.slice(start, end).replace(COUNSEL_NOTE, "");
}

/** One template the site renders: where it is, its first clause, Purser's details in it (if any), and its words. */
export interface LegalDoc { key: string; doc: string; from: string; slot?: { text: string; region: "party" | "processor" | "partij" | "verwerker" }; title: string; lead: string; description: string }
const T = "docs/compliance/templates/";
export const LEGAL_DOCS: readonly LegalDoc[] = [
  { key: "privacyStatement", doc: `${T}privacy-statement.md`, from: "1. Who we are", title: "Privacy statement",
    lead: "What Purser keeps about you, why, how long and who gets it, and how to see it or have it deleted.",
    description: "Purser's privacy statement in plain English: what is kept about you, why, how long, who gets it, and your rights under the GDPR." },
  { key: "privacyverklaring", doc: `${T}privacyverklaring.md`, from: "1. Wie wij zijn", title: "Privacyverklaring",
    lead: "Wat Purser over je bewaart, waarom, hoe lang en wie het krijgt, en hoe je het inziet of laat wissen.",
    description: "De privacyverklaring van Purser in gewone taal: wat we over je bewaren, waarom, hoe lang, wie het krijgt en je rechten volgens de AVG." },
  { key: "ai", doc: `${T}ai-statement.md`, from: "1. In short", title: "How Purser uses AI",
    lead: "What AI does at Purser, what it may never do, where you see it and how to switch it off.",
    description: "What AI does at Purser and what it may never do: it reads invoices and proposes, code checks, a person signs. Where you see it and how to switch it off." },
  { key: "aiVerklaring", doc: `${T}ai-verklaring.md`, from: "1. In het kort", title: "Hoe Purser AI gebruikt",
    lead: "Wat AI bij Purser doet, wat het nooit mag, waar je het ziet en hoe je het uitzet.",
    description: "Wat AI bij Purser doet en wat het nooit mag: het leest facturen en stelt voor, code controleert, een mens tekent. Waar je het ziet en hoe je het uitzet." },
  { key: "disclaimer", doc: `${T}disclaimer.md`, from: "1. Software, not a bank", title: "Disclaimer and trademarks",
    lead: "Purser is software and not a bank. What that means, whose the trademarks are, and where to report something that is wrong.",
    description: "Purser is software, not a bank, on test money only. The examples are made up, the trademarks are their owners', and where to report something that is wrong." },
  { key: "disclaimerNl", doc: `${T}disclaimer-nl.md`, from: "1. Software, geen bank", title: "Disclaimer en merken",
    lead: "Purser is software en geen bank. Wat dat betekent, van wie de merken zijn, en waar je iets meldt dat niet klopt.",
    description: "Purser is software en geen bank, alleen met testgeld. De voorbeelden zijn verzonnen, de merken zijn van hun eigenaren, en waar je iets meldt dat niet klopt." },
  { key: "terms", doc: TERMS_DOC, from: "1. Who we are and what these terms cover", slot: { text: TERMS_PARTY, region: "party" }, title: "Terms of service",
    lead: "The general terms for Purser Cloud, its pilot and its public demo, for business customers, on test money.",
    description: "Purser's general terms of service for business customers: what Purser is and is not, who authorises payments, AI output as advice, your duties, liability, force majeure, suspension, ending the service and Dutch law." },
  { key: "dpa", doc: DPA_DOC, from: "1. Parties", slot: { text: DPA_PROCESSOR, region: "processor" }, title: "Data processing agreement",
    lead: "The agreement between a company that uses Purser Cloud (the controller) and Purser (the processor), with each item GDPR Art. 28(3) lists.",
    description: "Purser's data processing agreement (GDPR Art. 28) for Purser Cloud: instructions, security, subprocessors announced 30 days ahead, breaches within 48 hours, deletion or return, audits and transfers." },
  { key: "pilotAgreement", doc: PILOT_AGREEMENT_DOC, from: "1. Parties", slot: { text: TERMS_PARTY, region: "party" }, title: "Pilot agreement",
    lead: "The short agreement for a 30-day pilot on test money, up to 100 invoices, free of charge.",
    description: "Purser's pilot agreement: a free 30-day pilot for up to 100 invoices on test money, the CFO authorising every payment, AI output as advice, confidentiality, no warranty and a liability cap." },
  { key: "serviceLevels", doc: `${T}service-levels.md`, from: "1. Best effort", title: "Service levels",
    lead: "Best effort during the pilot, no service level agreement, the objectives watched, the status page and support.",
    description: "Purser's service level statement: best effort during the pilot, no SLA or service credits, the objectives the owner watches, status, maintenance, incidents and support." },
  { key: "acceptableUse", doc: `${T}acceptable-use.md`, from: "1. Where it applies", title: "Acceptable use policy",
    lead: "What you may and may not do with Purser: test money only, nothing unlawful, no attacks, and automated access within robots.txt.",
    description: "What you may and may not do with Purser: test money only, no fraud, no attacks, and automated access within robots.txt." },
  { key: "disclosure", doc: `${T}responsible-disclosure.md`, from: "1. We want to hear from you", title: "Responsible disclosure",
    lead: "How to report a vulnerability in Purser, the rules, and what we promise: an answer within 3 working days and no legal action when you follow the rules.",
    description: "How to report a vulnerability in Purser, after the Dutch NCSC's guideline: the scope, the rules, and what we promise you." },
  { key: "cookies", doc: `${T}cookie-statement.md`, from: "1. In short", title: "Cookie statement",
    lead: "No tracking cookies and no cookie banner: the few cookies Purser sets are strictly necessary, each named here with its lifetime.",
    description: "No tracking, analytics or advertising cookies. The few cookies Purser needs, each with its lifetime, and how visitors are counted without them." },
  { key: "subprocessorChanges", doc: `${T}subprocessor-changes.md`, from: "How changes are announced", title: "Subprocessor changes",
    lead: "Each subprocessor Purser adds or replaces, announced here and by e-mail before it applies, so a customer can object.",
    description: "Purser's subprocessor change log: how a new or replaced subprocessor is announced 30 days ahead, the right to object, and every change announced so far." },
  { key: "voorwaarden", doc: `${T}algemene-voorwaarden.md`, from: "1. Wie wij zijn en waarop deze voorwaarden van toepassing zijn", slot: { text: VOORWAARDEN_PARTY, region: "partij" }, title: "Algemene voorwaarden",
    lead: "De algemene voorwaarden voor Purser Cloud, de pilot en de openbare demo, voor zakelijke klanten, met testgeld.",
    description: "De algemene voorwaarden van Purser voor zakelijke klanten: wat Purser is en niet is, wie betalingen goedkeurt, AI-uitvoer als advies, aansprakelijkheid, overmacht, opschorting, beëindiging en Nederlands recht." },
  { key: "verwerkersovereenkomst", doc: `${T}verwerkersovereenkomst.md`, from: "1. Partijen", slot: { text: VERWERKER_PARTY, region: "verwerker" }, title: "Verwerkersovereenkomst",
    lead: "De overeenkomst tussen een onderneming die Purser Cloud gebruikt (de verwerkingsverantwoordelijke) en Purser (de verwerker), volgens art. 28 AVG.",
    description: "De verwerkersovereenkomst van Purser (art. 28 AVG): instructies, beveiliging, subverwerkers 30 dagen vooraf aangekondigd, datalekken binnen 48 uur, audits, doorgifte en verwijdering." },
  { key: "pilotovereenkomst", doc: `${T}pilotovereenkomst.md`, from: "1. Partijen", slot: { text: VOORWAARDEN_PARTY, region: "partij" }, title: "Pilotovereenkomst",
    lead: "De korte overeenkomst voor een pilot van 30 dagen met testgeld, voor ten hoogste 100 facturen, kosteloos.",
    description: "De pilotovereenkomst van Purser: een kosteloze pilot van 30 dagen voor ten hoogste 100 facturen met testgeld, de CFO die iedere betaling boven de limiet goedkeurt, geheimhouding en een aansprakelijkheidsbeperking." },
  { key: "serviceniveau", doc: `${T}serviceniveau.md`, from: "1. Naar beste vermogen", title: "Serviceniveau",
    lead: "Naar beste vermogen tijdens de pilot, geen service level agreement, de doelen die wij volgen, de statuspagina en ondersteuning.",
    description: "De verklaring over het serviceniveau van Purser: naar beste vermogen tijdens de pilot, geen SLA, de doelen die de eigenaar volgt, status, onderhoud en ondersteuning." },
  { key: "aanvaardbaarGebruik", doc: `${T}aanvaardbaar-gebruik.md`, from: "1. Waar het geldt", title: "Aanvaardbaar gebruik",
    lead: "Wat u wel en niet mag met Purser: alleen testgeld, niets onrechtmatigs, geen aanvallen, en geautomatiseerde toegang binnen robots.txt.",
    description: "Het beleid voor aanvaardbaar gebruik van Purser: alleen testgeld, geen fraude of sanctieontwijking, geen aanvallen, en crawlers en AI-agents binnen robots.txt." },
  { key: "kwetsbaarheidMelden", doc: `${T}kwetsbaarheid-melden.md`, from: "1. Wij horen het graag", title: "Kwetsbaarheid melden",
    lead: "Hoe u een kwetsbaarheid in Purser meldt, de regels, en wat wij beloven: antwoord binnen 3 werkdagen en geen juridische stappen als u de regels volgt.",
    description: "Een kwetsbaarheid in Purser melden, volgens de leidraad van het NCSC: hoe u meldt, wat eronder valt, de regels en wat wij beloven." },
  { key: "cookieverklaring", doc: `${T}cookieverklaring.md`, from: "1. In het kort", title: "Cookieverklaring",
    lead: "Geen trackingcookies en geen cookiebanner: de paar cookies van Purser zijn strikt noodzakelijk, hier ieder met naam en levensduur.",
    description: "De cookieverklaring van Purser: geen tracking-, analyse- of advertentiecookies; de strikt noodzakelijke cookies met hun levensduur; bezoekers tellen zonder cookies." },
];

const routeOf = (key: string): LegalRoute => { const r = LEGAL_ROUTES.find((x) => x.key === key); must(!!r, `no route for the legal page "${key}"`); return r!; };
const docOf = (key: string): LegalDoc => { const d = LEGAL_DOCS.find((x) => x.key === key); must(!!d, `no template for the legal page "${key}"`); return d!; };

/**
 * Where a link in a template goes: a page of this site when the file is rendered and served beside the page that links
 * it (a public page never links an agreement that is served only with the entity: that goes to the file on GitHub).
 */
function templateLinks(fromGated: boolean): Record<string, string> {
  const out: Record<string, string> = { ...SITE_LINKS };
  for (const d of LEGAL_DOCS) { const r = routeOf(d.key); if (fromGated || !r.gated) out[d.doc] = r.path; else delete out[d.doc]; }
  return out;
}

/** The words a template's page uses around it, in its language. */
const PAGE_WORDS = {
  en: { version: "Version", dated: "Dated", counsel: "Reviewed by counsel", open: "Open points for counsel", other: "Nederlands", set: "Terms set SHA-256", real: ["Test money only: Purser runs in sandboxes and on a testnet.", "A template for a lawyer to review; not legal advice."] },
  nl: { version: "Versie", dated: "Datum", counsel: "Beoordeeld door een advocaat", open: "Open punten voor de advocaat", other: "English", set: "SHA-256 van de voorwaarden", real: ["Alleen testgeld: Purser draait in sandboxes en op een testnet.", "Een sjabloon dat een advocaat nog moet beoordelen; geen juridisch advies."] },
} as const;
const YES_NO_NL: Record<string, string> = { No: "Nee", Yes: "Ja" };
const MONTHS_NL: Record<string, string> = { January: "januari", February: "februari", March: "maart", April: "april", May: "mei", June: "juni", July: "juli", August: "augustus", September: "september", October: "oktober", November: "november", December: "december" };

/** The text a template's page shows (before Purser's details are filled in): what is hashed when the terms are accepted. */
export function acceptedText(key: string, md = repoText(docOf(key).doc)): string {
  const d = docOf(key);
  return fillSettings(templateBody(md, d.from), routeOf(d.key).lang);
}

/** What a pilot request accepts while the terms are live: the general terms in both languages and the acceptable use policy. */
export const ACCEPTED_KEYS = ["terms", "voorwaarden", "acceptableUse", "aanvaardbaarGebruik"] as const;
const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
/** The stamp the pilot form's box carries and the desk stores: the terms' version and the SHA-256 of each accepted text, then of that list. */
export function legalTermsStamp(read: (doc: string) => string = repoText): LegalTermsStamp {
  const docs = ACCEPTED_KEYS.map((k) => ({ path: routeOf(k).path, sha256: sha256Hex(acceptedText(k, read(docOf(k).doc))) }));
  return { version: docControl(read(TERMS_DOC)).version, sha256: sha256Hex(docs.map((d) => `${d.path} ${d.sha256}\n`).join("")), docs };
}

/**
 * The texts a pilot company accepts with its agreement, per language: the agreement, its Annex B (the data processing
 * agreement), and what clause 1 and the terms name: the terms, the acceptable use policy, the service level statement.
 */
export const BINDING_KEYS = {
  en: ["pilotAgreement", "dpa", "terms", "acceptableUse", "serviceLevels"],
  nl: ["pilotovereenkomst", "verwerkersovereenkomst", "voorwaarden", "aanvaardbaarGebruik", "serviceniveau"],
} as const;
/** The number in a document control's version: "0.2 (draft)" is 0.2. */
const versionNumber = (md: string) => /^\d{1,3}\.\d{1,3}(?= |$)/.exec(docControl(md).version)?.[0] ?? "";
/**
 * The pilot agreement's version and, of each text accepted with it, the version and the SHA-256 of the text its page
 * shows, whether its document control calls it a draft and how many of its notes for a lawyer are open, worked out from the committed files. docs/compliance/binding-texts.json holds these per version of the
 * agreement; test/binding-texts.test.ts holds the two together, so a text cannot change under a number someone signed.
 */
export function bindingTexts(language: keyof typeof BINDING_KEYS, read: (doc: string) => string = repoText): { version: string; texts: { doc: string; version: string; sha256: string; draft: boolean; counsel_open: number }[] } {
  const texts = BINDING_KEYS[language].map((k) => { const doc = docOf(k).doc, md = read(doc); return { doc, version: versionNumber(md), sha256: sha256Hex(acceptedText(k, md)), draft: /draft|concept/i.test(docControl(md).version), counsel_open: counselOpen(md) }; });
  return { version: texts[0]!.version, texts };
}

/**
 * "Do not count my visits" on the cookie pages (src/business/pilotRequest.ts pageViewJs reads the mark): one mark in the
 * visitor's own browser, set and taken away here, never sent. A browser that already asks not to be tracked is told so.
 */
const countSwitch = (lang: "en" | "nl"): string => {
  const w = lang === "nl" ? { h: "Tel mijn bezoek niet mee", on: "Je bezoek telt niet mee.", off: "Je bezoek telt mee: alleen de pagina en de dag, niets over jou.", gpc: "Je browser vraagt al om je niet te volgen. Je bezoek telt niet mee.", no: "Je browser bewaart hier niets, dus dit kan niet worden onthouden." }
    : { h: "Do not count my visits", on: "Your visits are not counted.", off: "Your visits are counted: only the page and the day, nothing about you.", gpc: "Your browser already asks not to be tracked. Your visits are not counted.", no: "Your browser keeps nothing here, so this cannot be remembered." };
  return `<section class="card lg-count" id="count"><label><input type="checkbox" id="count-no"><span>${esc(w.h)}</span></label><p id="count-say" role="status">${esc(w.off)}</p></section>
<script>(function(){var k=${JSON.stringify(NO_COUNT_KEY)},b=document.getElementById("count-no"),s=document.getElementById("count-say"),w=${JSON.stringify(w)};if(navigator.globalPrivacyControl||navigator.doNotTrack==="1"){b.checked=true;b.disabled=true;s.textContent=w.gpc;return}function say(){s.textContent=b.checked?w.on:w.off}try{b.checked=!!localStorage.getItem(k);say();b.onchange=function(){try{if(b.checked)localStorage.setItem(k,"1");else localStorage.removeItem(k);say()}catch(e){s.textContent=w.no}}}catch(e){b.disabled=true;s.textContent=w.no}})();</script>
`;
};

const SLOT = "PURSERLEGALSLOT";
/** One template as a page of the site: its version, date, counsel status and open points, the language switch, and its text. */
export function legalDocPage(key: string, md = repoText(docOf(key).doc)): string {
  const d = docOf(key), r = routeOf(key), w = PAGE_WORDS[r.lang];
  const ctl = docControl(md);
  must(/^No$/.test(ctl.counsel), `${d.doc}: its document control must say whether counsel reviewed it (No until a lawyer has)`);
  let body = acceptedText(key, md);
  must(!/\{\{/.test(body), `${d.doc}: a placeholder is left after the settings are filled in`);
  if (d.slot) { must(body.includes(d.slot.text), `${d.doc} no longer has the placeholder for Purser's details`); body = body.replace(d.slot.text, SLOT); }
  let html = mdToHtml(body, d.doc, templateLinks(r.gated));
  if (d.slot) {
    must(html.includes(SLOT), `${d.doc}: the placeholder for Purser's details is not in the text the page shows`);
    html = html.replace(SLOT, `<strong>${legalRegion(d.slot.region, esc(d.slot.text.replace(/\*\*/g, "")))}</strong>`);
  }
  const written = r.lang === "nl" ? ctl.written.replace(/[A-Z][a-z]+/g, (m) => MONTHS_NL[m] ?? m) : ctl.written;
  const open = counselOpen(md.slice(md.indexOf(`\n## ${d.from}`), md.indexOf("\n## See also")));
  const counsel = r.lang === "nl" ? YES_NO_NL[ctl.counsel] ?? ctl.counsel : ctl.counsel;
  const stamp = (ACCEPTED_KEYS as readonly string[]).includes(key) && r.gated ? legalTermsStamp() : null;
  const meta = `<p class="lg-meta"><span>${esc(w.version)} <b>${esc(ctl.version)}</b></span><span>${esc(w.dated)} <b>${esc(written)}</b></span><span>${esc(w.counsel)} <b>${esc(counsel)}</b></span>${open ? `<span>${esc(w.open)} <b>${open}</b></span>` : ""}${r.pair ? `<span><a class="pf" href="${esc(r.pair)}" hreflang="${r.lang === "en" ? "nl" : "en"}" lang="${r.lang === "en" ? "nl" : "en"}">${esc(w.other)}</a></span>` : ""}</p>${stamp ? `\n<p class="lg-meta lg-hash"><span>${esc(w.set)} <code>${esc(stamp.sha256)}</code></span></p>` : ""}`;
  // Served at any depth (/nl/...): the page's own links and assets made absolute.
  const out = absoluteLinks(legalPage({
    path: r.path, lang: r.lang, title: d.title, h1: d.title, lead: d.lead, description: d.description,
    body: `${meta}\n${/cookie/.test(d.doc) ? countSwitch(r.lang) : ""}<article class="card lg-doc"${r.lang === "nl" ? ' lang="nl"' : ""}>${html}</article>`,
    source: r.lang === "nl" ? `Bron: ${d.doc} (versie ${ctl.version}), getoond door src/redesign/legal.ts met de instellingen van src/lib/legalSettings.ts.` : `Source: ${d.doc} (version ${ctl.version}), rendered by src/redesign/legal.ts with the settings of src/lib/legalSettings.ts.`,
    real: [w.real[0], `${w.version} ${ctl.version}, ${written}. ${w.counsel}: ${counsel.toLowerCase()}.`, w.real[1]],
  }));
  // A binding page's footer also has room for the VAT id, once the entity has one.
  return r.gated ? out.replace(legalRegion("footer"), () => legalRegion("footer") + legalRegion(r.lang === "nl" ? "vatnl" : "vat")) : out;
}

export const termsPage = (md?: string) => legalDocPage("terms", md);

// -------------------------------------------------------------------------------------------------------------- the index

/** The legal index's pages, always served. */
export const LEGAL_LINKS: readonly { href: string; label: string; line: string; icon: string }[] = [
  { href: "/privacy-statement", label: "Privacy statement", line: "What Purser keeps about you, why, how long and who gets it.", icon: "lock" },
  { href: "/privacy", label: "Privacy in detail", line: "Where each piece of data lives, and your rights as the product builds them.", icon: "globe" },
  { href: "/ai", label: "How Purser uses AI", line: "What AI does here, what it may never do, and how to switch it off.", icon: "agent" },
  { href: "/disclaimer", label: "Disclaimer and trademarks", line: "Software, not a bank; made-up examples; whose the trademarks are.", icon: "file-text" },
  { href: SUBPROCESSORS_PATH, label: "Subprocessors", line: "Every outside service that receives personal data, and where.", icon: "building-2" },
  { href: "/subprocessor-changes", label: "Subprocessor changes", line: "Each subprocessor added or replaced, announced before it applies.", icon: "file-text" },
  { href: RETENTION_PATH, label: "Data retention", line: "What is kept, for how long, and how it is deleted.", icon: "clock" },
  { href: INCIDENTS_PATH, label: "Incidents and data breaches", line: "Who is told, how fast, and the breach register.", icon: "shield-check" },
  { href: "/acceptable-use", label: "Acceptable use policy", line: "Test money only, nothing unlawful, no attacks, automated access within robots.txt.", icon: "ban" },
  { href: "/responsible-disclosure", label: "Responsible disclosure", line: "How to report a vulnerability, the rules and the safe harbour.", icon: "mail" },
  { href: "/cookies", label: "Cookie statement", line: "No tracking cookies; the few strictly necessary ones, each named.", icon: "file-check" },
  { href: "/trust", label: "Trust", line: "The questions a privacy and security team asks first.", icon: "file-check" },
  { href: "/security", label: "Security", line: "How approvals, keys and companies are kept apart.", icon: "scan-face" },
  { href: "/.well-known/security.txt", label: "security.txt", line: "How to report a vulnerability (RFC 9116).", icon: "mail" },
];

export function legalIndexPage(): string {
  const cards = `<ul class="sk-grid lg-grid">${LEGAL_LINKS.map((l) => `<li class="sk-card"><div class="sk-top"><span class="sk-ic">${icon(l.icon, 20)}</span><a class="lg-go" href="${esc(l.href)}">${esc(l.label)}</a></div><p>${esc(l.line)}</p></li>`).join("")}${legalRegion("links")}</ul>`;
  const nl = LEGAL_ROUTES.filter((r) => r.lang === "nl" && !r.gated);
  const dutch = `<ul class="lg-open sk-card" lang="nl">${nl.map((r) => `<li><a class="pf" href="${esc(r.path)}" hreflang="nl">${esc(r.label)}</a>: ${esc(r.line)}</li>`).join("")}</ul>`;
  const drafts = `<ul class="lg-open sk-card"><li>${esc("Templates, not reviewed by counsel: the terms of service, the data processing agreement, the pilot agreement and the service level statement, in English and Dutch. No lawyer has reviewed them yet. A pilot is agreed in writing, on test money.")}</li></ul><div class="links">${outLink(repoHref("docs/compliance/templates/README.md"), "The contract templates")}${outLink(repoHref(PILOT_AGREEMENT_DOC), "Pilot agreement")}${outLink(repoHref(DPA_DOC), "Data processing agreement")}${outLink(repoHref(TERMS_DOC), "Terms of service")}${outLink(repoHref("docs/compliance/README.md"), "All compliance records")}</div>`;
  const body = `${sec("pages", "Legal", "Everything in one place", "", cards)}
${sec("nederlands", "Nederlands", "In het Nederlands", "", dutch)}
${legalRegion("imprint")}
${sec("drafts", "Agreements", "What a pilot signs", "", drafts)}`;
  return legalPage({
    path: LEGAL_PATH, title: "Legal", h1: "Legal",
    lead: "Privacy, subprocessors, data retention, incidents and data breaches, acceptable use, responsible disclosure and cookies. Each page is built from Purser's compliance records.",
    description: "Purser's legal pages in one place: privacy, subprocessors, data retention, incidents, acceptable use, responsible disclosure and cookies.",
    body, source: "Source: src/redesign/legal.ts, linking the pages built from docs/compliance and docs/privacy.",
  });
}

/** Every legal page by its key (src/lib/legalEntity.ts LEGAL_ROUTES), as the servers bundle them. */
export function legalPages(): Record<string, string> {
  return {
    index: legalIndexPage(), subprocessors: subprocessorsPage(), retention: retentionPage(), incidents: incidentsPage(),
    ...Object.fromEntries(LEGAL_DOCS.map((d) => [d.key, legalDocPage(d.key)])),
  };
}
