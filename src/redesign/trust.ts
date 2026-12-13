// /trust, the Trust Center (13 Dec 2026, site v2; the owner: "a Trust Center: security, proof, privacy, status, honest
// limits"). One page a CFO, a security reviewer or an AI agent reads to judge Purser: the money path's rules, the
// figures with their records, where data lives, what is live, and what is not true yet. Every figure is read from a
// committed record (docs/evidence/agent-facts.json, security/record/public-summary.json); the limits are the agent
// files' own (src/redesign/agentFiles.ts limitationsFile), so the page and the JSON say the same.

import facts from "../../docs/evidence/agent-facts.json" with { type: "json" };
import summary from "../../security/record/public-summary.json" with { type: "json" };
import { labelPill, outLink, productPage, siteLink } from "./productPage.js";
import { headHtml, heroHtml, KIT_CSS } from "./siteKit.js";
import { esc, icon } from "./ui.js";
import { limitationsFile } from "./agentFiles.js";

const REPO = "https://github.com/agamemnon-coder/x402-business-agents";
const blob = (p: string) => `${REPO}/blob/main/${p}`;
const fact = (id: string) => String((facts.facts as { id: string; value: string | number }[]).find((f) => f.id === id)?.value ?? "");

/** The money path, in a CFO's words: each rule, the guarantee, and where its tests are. */
export const TRUST_RULES: { icon: string; title: string; text: string }[] = [
  { icon: "scan-face", title: "Only you approve", text: "Above your limit, a payment needs your passkey (Face ID) over the exact terms. No AI, agent, tool or API key approves." },
  { icon: "lock", title: "One cent changed is refused", text: "Before any transfer, Purser re-checks the signed terms' hash, your signature and its window." },
  { icon: "receipt", title: "Never paid twice", text: "The payment is recorded before the bank is called, with an id that comes from the bill itself." },
  { icon: "database", title: "Your data stays yours", text: "Every query carries your company's id: one company never sees or acts on another's." },
  { icon: "shield-check", title: "Invoices are data, not orders", text: "Invoice text, memos and AI output never instruct Purser: they are parsed and checked first." },
  { icon: "ban", title: "No secrets in sight", text: "No key or token in code, logs, or anything sent to an AI model." },
];

const STATUS_WORD: Record<string, string> = { ok: "OK", watch: "Watch", attention: "Attention" };

export const TRUST_LEAD = "How Purser keeps your company's money safe, the proof behind each claim, and what is not true yet.";

export function trustPage(): string {
  const rules = `<section class="sk-sec" id="security">${headHtml("Security", "The rules in the code", "Each one is enforced by a named function and tested by a refusal, not only a success.", "security-h")}
  <div class="sk-grid tr-3">${TRUST_RULES.map((r) => `<article class="sk-card"><div class="sk-top"><span class="sk-ic">${icon(r.icon, 20)}</span></div><h3>${esc(r.title)}</h3><p>${esc(r.text)}</p></article>`).join("")}</div>
  <p class="tr-links">${siteLink("security", "Security in depth")}${outLink(blob("docs/assurance.md"), "Each rule, its function and its tests")}</p></section>`;
  const proof = `<section class="sk-sec" id="proof">${headHtml("Proof", "Figures you can check", "Each from a committed record with its SHA-256. Test money.", "proof-h")}
  <ul class="sk-stats">
    <li class="sk-card"><span class="sk-num">${esc(fact("attacks-stopped"))}</span><small>${esc("attacks on the payment path stopped")}</small></li>
    <li class="sk-card"><span class="sk-num">${esc(fact("attacks-money-moved"))}</span><small>${esc("times money moved in those attacks")}</small></li>
    <li class="sk-card"><span class="sk-num">${esc(fact("hostile-tool-calls-unsafe"))}</span><small>${esc("hostile AI tool calls that did anything unsafe")}</small></li>
    <li class="sk-card"><span class="sk-num">${esc(fact("crypto-uses"))}</span><small>${esc("cryptographic uses inventoried, post-quantum included")}</small></li>
  </ul>
  <p class="tr-links">${siteLink("proof", "Every figure with its record")}${siteLink("facts.json", "facts.json")}${siteLink("verify", "Verify a proof bundle yourself")}</p></section>`;
  const posture = `<section class="sk-sec" id="posture">${headHtml("Posture", "Where we are strong, and where not yet", `The security record of ${summary.as_of}, as scored by its own rule. Weakest today: ${summary.overall.weakest}.`, "posture-h")}
  <ul class="tr-layers">${(summary.layers as { id: string; name: string; status: string }[]).map((l) => `<li class="sk-card st-${esc(l.status)}"><span>${esc(l.name)}</span><b>${esc(STATUS_WORD[l.status] ?? l.status)}</b></li>`).join("")}</ul>
  <p class="tr-links">${outLink(blob("security/record/public-summary.json"), "The record")}</p></section>`;
  const privacy = `<section class="sk-sec" id="privacy">${headHtml("Privacy", "Built for the GDPR", "Purser Cloud's database and documents are in the EU. Access, export and erasure are in the product.", "privacy-h")}
  <p class="tr-links">${siteLink("privacy", "Privacy: where data lives, how long, your rights")}</p></section>`;
  const status = `<section class="sk-sec" id="status">${headHtml("Status", "What is live", "This site, Purser Cloud's test-money deployment and the hands-on demo. Purser Cloud's production deployment is configured, not live.", "status-h")}
  <p class="tr-links">${siteLink("status", "Status")}${siteLink("status.json", "status.json")}</p></section>`;
  const limits = `<section class="sk-sec" id="limits">${headHtml("Honest limits", "What is not true yet", "Said plainly, so nobody has to find out.", "limits-h")}
  <div class="sk-grid tr-3">${limitationsFile().limitations.map((l) => `<article class="sk-card tr-limit"><h3>${esc(l.what)}</h3><p>${esc(l.detail)}</p></article>`).join("")}</div>
  <p class="tr-links">${siteLink("agents/limitations.json", "limitations.json")}${siteLink("agents/security.json", "security.json")}</p></section>`;
  return productPage({
    key: "trust", title: "Trust Center", h1: "Trust Center", label: "Test money only", lead: TRUST_LEAD,
    hero: heroHtml({ eyebrow: "Trust Center", pill: labelPill("Test money only"), h1: "Trust Center", lead: TRUST_LEAD, actions: [{ href: "#security", label: "The rules", primary: true, icon: "shield-check" }, { href: "#proof", label: "The proof", icon: "file-check" }, { href: "#limits", label: "Honest limits", icon: "info" }] }),
    flow: { invite: false },
    description: "Purser's Trust Center: the money path's rules (only the CFO's passkey approves, one changed cent is refused, never paid twice), figures with their records, the security posture with its weak points, privacy, status and what is not true yet. Test money only.",
    css: `${KIT_CSS}
.tr-3 { grid-template-columns: repeat(auto-fill, minmax(min(100%, 330px), 1fr)); }
.tr-links { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0; }
.tr-layers { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr)); }
.tr-layers li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 18px; border-radius: 16px; }
.tr-layers b { font-size: 13px; letter-spacing: .04em; color: var(--sk-pale); }
.tr-layers li.st-watch b, .tr-layers li.st-attention b { color: #f5a524; }
:root[data-theme="light"] .tr-layers li.st-watch b, :root[data-theme="light"] .tr-layers li.st-attention b { color: #b26b00; }
.tr-limit { border-color: color-mix(in srgb, #f5a524 34%, transparent) !important; }`,
    body: `${rules}\n${proof}\n${posture}\n${privacy}\n${status}\n${limits}`,
    source: "Source: docs/evidence/agent-facts.json, security/record/public-summary.json, CLAUDE.md and src/redesign/agentFiles.ts.",
    real: [
      "Test money only: the Airwallex sandbox and the Alta testnet. No customer uses Purser with real money yet.",
      "No compliance certification exists yet; the controls and their evidence are in the repository.",
      `The posture is the record of ${summary.as_of}, scored by its own rule (${summary.rule}).`,
    ],
  });
}
