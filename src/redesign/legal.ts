// The legal pages (21 Dec 2026, the owner: terms and conditions, data retention, privacy, data breaches and compliance
// on the site, for a pilot company to read). Each page is built from the record that holds it, where the page is built;
// a record that no longer says what the page says is an error, so no page is built on a guess:
//   - /subprocessors: the third-party register (docs/compliance/third-parties.json), the recipients of the record of
//     processing (src/compliance/gdpr.ts), each with its Chapter V class (src/compliance/thirdParties.ts chapterV);
//   - /retention: Purser Cloud's rules (docs/privacy/retention.md, "Rules per category"), the runner's periods
//     (src/compliance/retention.ts RETENTION, which docs/compliance/retention.md is held to) and the backups' window;
//   - /incidents: docs/compliance/incident-response.md, the breach register (docs/compliance/breach-register.md, never an
//     invented entry) and DORA's time limits (docs/compliance/dora-incident-classification.md);
//   - /terms and /dpa: the templates in docs/compliance/templates/, rendered as written. They are bundled always but
//     served only while the site's Worker has PURSER_LEGAL_ENTITY (src/lib/legalEntity.ts): without a legal entity they
//     are not terms anyone can accept, so their addresses answer 404 and no page links to them;
//   - /legal: the index of all of these, with the imprint once the entity is set (never an address: the owner's choice).
// Plain words; no cookie; no script beyond the site's flow; test money only, no customers, said where it matters.

import { personalDataRecipients } from "../compliance/templates.js";
import { chapterV, REGISTER_FILE, type ChapterV, type Register } from "../compliance/thirdParties.js";
import { periodWords, RETENTION } from "../compliance/retention.js";
import { legalRegion } from "../lib/legalEntity.js";
import { SECURITY_CONTACT } from "../lib/securityTxt.js";
import { mdInline, mdToHtml, section, sectionTable } from "./legalMarkdown.js";
import { AP_URL, LEAVE_GRACE_DAYS } from "./privacy.js";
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
.lg .sk-card a.lg-go { font-size: 18px; color: var(--text); text-decoration: none; }
.lg .sk-card a.lg-go:hover { text-decoration: underline; }
.lg .sk-card a.lg-go::after { content: " →"; color: var(--sk-pale); }
.lg-grid { list-style: none; margin: 0; padding: 0; }
.lg-tw { overflow-x: auto; min-width: 0; }
.lg-t td, .lg-t th { font-size: 14.5px; line-height: 1.45; }
.lg-t td code, .lg-t th code, .lg-doc code { font: 400 13.5px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
.lg-doc { padding: clamp(18px, 3vw, 36px); border-radius: 22px; display: grid; gap: 12px; min-width: 0; max-width: 860px; }
.lg-doc h2 { margin: 18px 0 0; font-size: clamp(21px, 2vw, 26px); letter-spacing: -.02em; }
.lg-doc h2:first-child { margin-top: 0; }
.lg-doc h3 { margin: 10px 0 0; font-size: 18px; }
.lg-doc p, .lg-doc li { margin: 0; font-size: 16px; line-height: 1.6; overflow-wrap: anywhere; }
.lg-doc ol, .lg-doc ul { margin: 0; padding-left: 22px; display: grid; gap: 6px; }
.lg-doc a.pf, .lg-open a.pf, .lg-t a.pf { display: inline; font-size: inherit; }
.lg-note { margin: 0; padding: 12px 16px; border-left: 3px solid var(--sk-blue); border-radius: 0 12px 12px 0; background: rgba(30, 58, 110, .22); }
.lg-note p { margin: 0; font-size: 15.5px; line-height: 1.55; }
.lg-pre { margin: 0; padding: 14px 16px; border-radius: 14px; background: rgba(2, 8, 20, .72); border: 1px solid var(--sk-line); overflow-x: auto; font: 400 13.5px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #dbe7ff; }
.lg-meta { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0; color: var(--muted); font-size: 15px; }
.lg-meta b { color: var(--text); }
.lg-steps { list-style: none; margin: 0; padding: 0; }
.lg-steps .sk-card h3 { display: flex; align-items: center; gap: 10px; }
.lg-steps .sk-card h3 .i { color: var(--sk-pale); flex: none; }
.lg-open { margin: 0; padding: 16px 20px 16px 38px; border-radius: 18px; line-height: 1.55; }
.lg-open li + li { margin-top: 6px; }
dl.lg-imprint { display: grid; gap: 0; margin: 0; padding: 6px 20px; border-radius: 18px; background: var(--sk-glass); border: 1px solid var(--sk-line); max-width: 720px; }
dl.lg-imprint > div { display: grid; grid-template-columns: minmax(120px, 30%) minmax(0, 1fr); gap: 12px; padding: 10px 0; border-top: 1px solid var(--sk-line); }
dl.lg-imprint > div:first-child { border-top: 0; }
dl.lg-imprint dt { color: var(--muted); font-size: 14.5px; }
dl.lg-imprint dd { margin: 0; font-size: 15.5px; overflow-wrap: anywhere; }
@media (max-width: 560px) { dl.lg-imprint > div { grid-template-columns: minmax(0, 1fr); gap: 2px; } }
`;

/** The lines under "What's real?" on every legal page. */
const REAL = ["Test money only: Purser runs in sandboxes and on a testnet, and holds no real company's data yet.", "Built from the compliance records in the repository; not legal advice, and not reviewed by a lawyer."];

function legalPage(o: { path: string; title: string; description: string; eyebrow: string; h1: string; lead: string; body: string; source: string; actions?: { href: string; label: string; primary?: boolean; icon?: string }[]; real?: string[] }): string {
  const hero = heroHtml({ eyebrow: o.eyebrow, pill: labelPill("Test money only"), h1: o.h1, lead: o.lead, ...(o.actions ? { actions: o.actions } : {}) });
  const body = `<main class="sp sk lg"><div class="wrap">
  ${hero}
  ${o.body}
</div></main>`;
  return page({ title: o.title, description: o.description, path: o.path, tab: null, css: LEGAL_CSS, body, source: o.source, real: o.real ?? REAL, flow: { invite: false } });
}

const sec = (id: string, kicker: string, title: string, sub: string, inner: string) => `<section class="sk-sec" id="${esc(id)}" aria-labelledby="${esc(id)}-h">${headHtml(kicker, title, sub, `${id}-h`)}${inner}</section>`;
const must = (ok: boolean, what: string) => { if (!ok) throw new Error(`legal pages: ${what}`); };
const flat = (s: string) => s.replace(/\n>[ \t]?/g, " ").replace(/\s+/g, " ");
/** A date "2026-11-26" in words, as the pages write dates. */
export const dateWords = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const loadReg = () => JSON.parse(repoText(REGISTER_FILE)) as Register;

// ---------------------------------------------------------------------------------------------------------- subprocessors

/** What a provider's Chapter V class means for the data it receives, in a reader's words. */
export const TRANSFER_WORDS: Record<ChapterV, string> = {
  eea: "In the EEA: no transfer.",
  adequate: "Adequate country (GDPR Art. 45).",
  "third-country": "Outside the EEA, no adequacy decision: needs a transfer mechanism. None is recorded yet.",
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
  const table = (optional: boolean) => `<div class="lg-tw"><table class="sk-table lg-t"><thead><tr><th scope="col">Service</th><th scope="col">What it does</th><th scope="col">Personal data it receives</th><th scope="col">Where</th><th scope="col">Leaving the EU</th></tr></thead><tbody>${rows.filter((r) => r.optional === optional).map((r) => `<tr id="sp-${esc(r.id)}"><th scope="row">${esc(r.name)}</th><td>${esc(r.service)}</td><td>${esc(r.data)}</td><td class="m">${esc(r.where)}</td><td>${esc(TRANSFER_WORDS[r.transfer])}${r.mechanism !== "none recorded" ? ` ${esc(`Mechanism: ${r.mechanism}.`)}` : ""}</td></tr>`).join("")}</tbody></table></div>`;
  const nCore = rows.filter((r) => !r.optional).length, nOpt = rows.length - nCore;
  const stamp = `<p class="lg-meta"><span>${esc("Register version")} <b>${esc(register.version)}</b></span><span>${esc("As of")} <b>${esc(dateWords(register.as_of))}</b></span><span>${esc("Review by")} <b>${esc(dateWords(register.review_by))}</b></span></p>`;
  const body = `${stamp}
${sec("core", "Always", "Used by Purser itself", `${nCore} services that Purser's code calls for every company.`, table(false))}
${sec("optional", "Opt-in", "Switched on per company", `${nOpt} services a company switches on itself, such as its bookkeeping package or chat alerts. Off until then.`, table(true))}
${sec("contracts", "Contracts", "What is signed, and what is not", "", `<ul class="lg-open sk-card"><li>${esc("Every service is used on its standard terms, with test or developer accounts. No data processing agreement with any of them is recorded yet.")}</li><li>${esc("No transfer mechanism (such as Standard Contractual Clauses) is recorded yet for the services outside the EEA.")}</li><li>${esc("Each must be in place before Purser holds a real company's data.")}</li></ul>
<div class="links">${outLink(repoHref("docs/compliance/third-parties.md"), "The full register")}${outLink(repoHref(REGISTER_FILE), "The register as JSON")}${outLink(repoHref("docs/compliance/transfers.md"), "Transfers (GDPR Chapter V)")}</div>`)}`;
  return legalPage({
    path: SUBPROCESSORS_PATH, title: "Subprocessors", eyebrow: "Legal", h1: "Subprocessors",
    lead: `Every outside service that receives personal data through Purser: what it receives, where, and on what basis it would leave the EU. From the third-party register, as of ${dateWords(register.as_of)}.`,
    description: `Purser's subprocessors: the ${rows.length} services that receive personal data, what each receives, where it is processed and the GDPR Chapter V position. From the third-party register.`,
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
    path: RETENTION_PATH, title: "Data retention", eyebrow: "Legal", h1: "Data retention",
    lead: "What Purser keeps, for how long, and how it is deleted. Personal data goes at once on erasure; the books follow the company's choice.",
    description: `Purser's data retention: what Purser Cloud keeps, for how long and how it is deleted; the ${LEAVE_GRACE_DAYS}-day grace period after a company leaves; backups; the runner's default periods.`,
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
    path: INCIDENTS_PATH, title: "Incidents and data breaches", eyebrow: "Legal", h1: "Incidents and data breaches",
    lead: "How Purser handles a security incident or a personal data breach: who is told, how fast, and what is recorded. GDPR Arts. 33 and 34, and DORA for a financial entity.",
    description: "How Purser handles a security incident or personal data breach: detection, telling each affected company within 48 hours, the 72-hour notification to the Autoriteit Persoonsgegevens (GDPR Art. 33), telling people at high risk (Art. 34), DORA, and the breach register.",
    body, source: `Source: ${INCIDENT_DOC}, ${BREACH_REGISTER_DOC} and ${DORA_DOC}, rendered by src/redesign/legal.ts.`,
    actions: [{ href: "#steps", label: "In short", primary: true, icon: "shield-check" }, { href: "#register", label: "The register", icon: "file-text" }],
  });
}

// -------------------------------------------------------------------------------------------------- the templates, gated

/** A template's document control: its version, when it was written, and whether counsel reviewed it. */
export function docControl(md: string): { version: string; written: string; counsel: string } {
  const t = sectionTable(md, "Document control");
  const col = (name: string) => { const i = t.head.indexOf(name); must(i >= 0, `a template's document control has no "${name}" column`); return t.rows[0]![i]!; };
  return { version: col("Version"), written: col("Written"), counsel: col("Reviewed by counsel") };
}

/** The placeholder each template has for Purser's own details, filled by the Worker (src/lib/legalEntity.ts). */
export const TERMS_PARTY = "**[Purser's legal name, address, registration number]**";
export const DPA_PROCESSOR = "**[Purser Cloud's operator: legal name, registered address, registration number, contact]**";
/** The DPA's line that is true only while no entity is set; the page is served only once one is, so it is left out. */
const DPA_BLANK = /\. Blank\s+today: there is no company behind Purser yet\./;

/** A template's agreement text for the site: from its first clause to "See also", the lawyer's and owner's notes left out. */
export function templateBody(md: string, from: string): string {
  const start = md.indexOf(`\n## ${from}`), end = md.indexOf("\n## See also");
  must(start >= 0 && end > start, `a template no longer has "## ${from}" before "## See also"`);
  return md.slice(start, end).replace(/\s*\*(?:Lawyer|Owner to confirm)[^*]*\*/g, "");
}

const SLOT = "PURSERLEGALSLOT";
function agreementPage(o: { md: string; doc: string; from: string; slot: string; region: "party" | "processor"; path: string; title: string; description: string; lead: string }): string {
  const ctl = docControl(o.md);
  must(o.md.includes(o.slot), `${o.doc} no longer has the placeholder for Purser's details`);
  const html = mdToHtml(templateBody(o.md.replace(o.slot, SLOT).replace(DPA_BLANK, "."), o.from), o.doc, SITE_LINKS);
  must(html.includes(SLOT), `${o.doc}: the placeholder for Purser's details is not in the text the page shows`);
  const filled = html.replace(SLOT, `<strong>${legalRegion(o.region, esc(o.slot.replace(/\*\*/g, "")))}</strong>`);
  const meta = `<p class="lg-meta"><span>${esc("Version")} <b>${esc(ctl.version)}</b></span><span>${esc("Dated")} <b>${esc(ctl.written)}</b></span><span>${esc("Reviewed by counsel")} <b>${esc(ctl.counsel)}</b></span></p>`;
  return legalPage({
    path: o.path, title: o.title, eyebrow: "Legal", h1: o.title, lead: o.lead, description: o.description,
    body: `${meta}\n<article class="card lg-doc">${filled}</article>`,
    source: `Source: ${o.doc} (version ${ctl.version}), rendered by src/redesign/legal.ts.`,
    real: ["Test money only: Purser runs in sandboxes and on a testnet.", `Version ${ctl.version}, ${ctl.written}. Reviewed by counsel: ${ctl.counsel.toLowerCase()}.`],
  });
}

export function termsPage(md = repoText(TERMS_DOC)): string {
  return agreementPage({ md, doc: TERMS_DOC, from: "1. Who we are", slot: TERMS_PARTY, region: "party", path: TERMS_PATH, title: "Terms of service",
    lead: "The terms for Purser Cloud and its public demo, for business users, on test money.",
    description: "Purser's terms of service for Purser Cloud and its demo: what Purser is and is not, who authorises payments, AI output as advice, liability, data protection and ending the service." });
}

export function dpaPage(md = repoText(DPA_DOC)): string {
  return agreementPage({ md, doc: DPA_DOC, from: "1. Parties", slot: DPA_PROCESSOR, region: "processor", path: DPA_PATH, title: "Data processing agreement",
    lead: "The agreement between a company that uses Purser Cloud (the controller) and Purser (the processor), with each item GDPR Art. 28(3) lists.",
    description: "Purser's data processing agreement (GDPR Art. 28) for Purser Cloud: instructions, security, subprocessors, breaches within 48 hours, deletion or return, audits and transfers." });
}

// -------------------------------------------------------------------------------------------------------------- the index

/** The legal index's pages, always served. */
export const LEGAL_LINKS: readonly { href: string; label: string; line: string; icon: string }[] = [
  { href: "/privacy", label: "Privacy", line: "What Purser keeps, where, and your GDPR rights as the product implements them.", icon: "lock" },
  { href: SUBPROCESSORS_PATH, label: "Subprocessors", line: "Every outside service that receives personal data, and where.", icon: "building-2" },
  { href: RETENTION_PATH, label: "Data retention", line: "What is kept, for how long, and how it is deleted.", icon: "clock" },
  { href: INCIDENTS_PATH, label: "Incidents and data breaches", line: "Who is told, how fast, and the breach register.", icon: "shield-check" },
  { href: "/trust", label: "Trust", line: "The questions a privacy and security team asks first.", icon: "file-check" },
  { href: "/security", label: "Security", line: "How approvals, keys and companies are kept apart.", icon: "scan-face" },
  { href: "/.well-known/security.txt", label: "security.txt", line: "How to report a vulnerability (RFC 9116).", icon: "mail" },
];

export function legalIndexPage(): string {
  const cards = `<ul class="sk-grid lg-grid">${LEGAL_LINKS.map((l) => `<li class="sk-card"><div class="sk-top"><span class="sk-ic">${icon(l.icon, 20)}</span><a class="lg-go" href="${esc(l.href)}">${esc(l.label)}</a></div><p>${esc(l.line)}</p></li>`).join("")}${legalRegion("links")}</ul>`;
  const drafts = `<ul class="lg-open sk-card"><li>${esc("Templates, not reviewed by counsel: the pilot agreement, the data processing agreement and the terms of service. A pilot is agreed in writing, on test money.")}</li></ul><div class="links">${outLink(repoHref(PILOT_AGREEMENT_DOC), "Pilot agreement")}${outLink(repoHref(DPA_DOC), "Data processing agreement")}${outLink(repoHref(TERMS_DOC), "Terms of service")}${outLink(repoHref("docs/compliance/README.md"), "All compliance records")}</div>`;
  const body = `${sec("pages", "Legal", "Everything in one place", "", cards)}
${legalRegion("imprint")}
${sec("drafts", "Agreements", "What a pilot signs", "", drafts)}`;
  return legalPage({
    path: LEGAL_PATH, title: "Legal", eyebrow: "Legal and compliance", h1: "Legal",
    lead: "Privacy, subprocessors, data retention, incidents and data breaches, and how to report a problem. Each page is built from Purser's compliance records.",
    description: "Purser's legal and compliance pages: privacy, subprocessors, data retention, incidents and data breaches (GDPR Arts. 33 and 34), trust, security and security.txt.",
    body, source: "Source: src/redesign/legal.ts, linking the pages built from docs/compliance and docs/privacy.",
  });
}
