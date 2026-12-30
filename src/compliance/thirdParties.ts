// The ICT third-party register (26 Nov; DORA Art. 28(3)): docs/compliance/third-parties.json is the source, machine-
// readable, and docs/compliance/third-parties.md is rendered from it (npm run compliance:controls). Every provider the
// code calls, with the function it supports, the data it receives (by the levels of docs/security/data-classification.md),
// its criticality, its location where the repository records one, the contract (none yet: test accounts) and how it
// would be replaced. test/compliance-third-parties.test.ts holds every outside host the code calls to a provider here,
// and every host here to the code.

import { ownBadges } from "../ui/ownBadges.js";
import { readFileSync } from "node:fs";
import { HONEST_LINE } from "./controls.js";
import { readBySoftware, type TransferRow } from "./transferRecord.js";

export const REGISTER_FILE = "docs/compliance/third-parties.json";
export const REGISTER_FORMAT = "purser.ict-third-parties/v1";
export const CRITICALITY = ["critical", "important", "optional", "not-in-product"] as const;
export type Criticality = typeof CRITICALITY[number];
export const LEVELS = ["Secret", "Restricted", "Internal", "Public"] as const;

export interface Provider {
  id: string;
  name: string;
  service: string;
  functions: string[];
  criticality: Criticality;
  /** Hosts the code calls (literal in the code); a provider reached through another one has none. */
  hosts: string[];
  /** Hosts set by configuration, not written in the code (an RPC URL, a company's own address). */
  configured_hosts?: string;
  /** For a provider reached through another provider's hosts: that provider's id. */
  reached_through?: string;
  data_shared: { level: typeof LEVELS[number]; what: string }[];
  location: string;
  contract: string;
  substitutes: string;
  /** Required for a critical or important provider: the section of exit-plans.md. */
  exit_plan?: string;
  /** GDPR Chapter V, per provider (30 Nov, compliance review item 5): what the repository records, "not recorded" or "not checked" where it does not. */
  transfer?: Transfer;
  /**
   * v1.7.0 (AI-governance review): facts only the provider can confirm, each "to confirm by owner" with the exact question
   * to ask; rendered in their own section, never as a fact.
   */
  open_questions?: OpenQuestion[];
  code: string[];
}

export interface OpenQuestion { topic: string; status: "to confirm by owner"; question: string; why: string }

/**
 * Who Purser would contract with and where the data goes: the contracting entity and its country (an ISO 3166 code, or
 * "not recorded"), where the data is processed (a code, "public chain" or "not recorded"), the day the entity's listing
 * under the EU-US Data Privacy Framework was checked ("not checked", or "YYYY-MM-DD: listed" / "YYYY-MM-DD: not listed")
 * and the Chapter V mechanism the provider's own terms name ("none recorded" until they were read). Since 22 Dec 2026
 * a row also carries the pages it was read from, the day, who read them, and what those pages could not show (./transferRecord.ts).
 */
export type Transfer = TransferRow;

/** The EEA: the 27 Member States, Iceland, Liechtenstein and Norway. */
export const EEA: readonly string[] = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO"];
/**
 * Countries with a Commission adequacy decision (Art. 45), as the maintainer recorded the list on 30 November 2026; to be
 * checked against the Commission's list before relying on it. Canada's covers commercial organisations under PIPEDA. The
 * United States is not here: its decision (the Data Privacy Framework) covers only organisations listed under it, so a
 * US recipient counts as adequate only once its listing is checked and found (`dpf_checked`).
 */
export const ADEQUATE: readonly string[] = ["AD", "AR", "CA", "FO", "GG", "IL", "IM", "JP", "JE", "NZ", "KR", "CH", "GB", "UY"];

/** Where a provider sits under Chapter V: in the EEA, adequate, a transfer that needs a mechanism, a public chain, or not known. */
export type ChapterV = "eea" | "adequate" | "third-country" | "public-chain" | "not-recorded";
const countryClass = (c: string, dpf: string): ChapterV | null =>
  c === "public chain" ? "public-chain" : !/^[A-Z]{2}$/.test(c) ? null : EEA.includes(c) ? "eea" : ADEQUATE.includes(c) ? "adequate" : c === "US" && /: listed$/.test(dpf) ? "adequate" : "third-country";

/**
 * A provider's Chapter V class: outside the EEA and not adequate is a transfer that needs a mechanism ("third-country").
 * Both where the data is processed and the contracting entity's country count (an entity elsewhere reaching data in
 * the EEA is a transfer too); an unrecorded country makes the answer "not-recorded" unless the other is already a transfer.
 */
export function chapterV(p: Provider): ChapterV {
  const t = p.transfer;
  if (!t) return "not-recorded";
  const data = countryClass(t.data_country, t.dpf_checked);
  if (data === "public-chain") return "public-chain";
  const entity = countryClass(t.entity_country, t.dpf_checked);
  if (data === "third-country" || entity === "third-country") return "third-country";
  if (data === null || entity === null) return "not-recorded";
  return data === "adequate" || entity === "adequate" ? "adequate" : "eea";
}

export interface Register { format: string; as_of: string; version: string; owner: string; review_by: string; note: string; providers: Provider[] }

export const loadRegister = (file = REGISTER_FILE): Register => JSON.parse(readFileSync(file, "utf8")) as Register;

// A Markdown table cell: pipes escaped, newlines folded (split/join, as in controls.ts, so no regex half-escapes).
const cell = (s: string) => s.split("|").join("\\|").split("\n").join(" ");
const code = (s: string) => `\`${s}\``;
const CRIT_WORDS: Record<Criticality, string> = { critical: "**critical**", important: "important", optional: "optional (opt-in)", "not-in-product": "not in the product" };

/** docs/compliance/third-parties.md, rendered from the register (npm run compliance:controls). */
export function registerMarkdown(r: Register = loadRegister()): string {
  const n = (c: Criticality) => r.providers.filter((p) => p.criticality === c).length;
  const L: string[] = [];
  L.push('<div align="center">', "");
  L.push('<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>', "");
  L.push("# ICT third-party register", "");
  L.push("**Every outside service Purser's code calls: what it does for Purser, what it receives, how critical it is, and how it would be replaced.**", "");
  L.push(`[![Providers: ${r.providers.length}](https://img.shields.io/badge/providers-${r.providers.length}-007f78?style=flat-square&labelColor=0b1c2c)](#the-register)&nbsp;`
    + `[![Critical: ${n("critical")}](https://img.shields.io/badge/critical-${n("critical")}-46596a?style=flat-square&labelColor=0b1c2c)](exit-plans.md)&nbsp;`
    + "[![Contracts: none yet](https://img.shields.io/badge/contracts-none_yet-46596a?style=flat-square&labelColor=0b1c2c)](exit-plans.md#contracts-what-a-production-contract-must-include)&nbsp;"
    + "[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../../README.md)", "");
  L.push("</div>", "");
  L.push("<!-- Generated by npm run compliance:controls from docs/compliance/third-parties.json. Do not edit by hand. -->", "");
  L.push(`| Owner | Version | As of | Review by | Source |`, "|---|---|---|---|---|");
  L.push(`| ${r.owner} | ${r.version} | ${r.as_of} | ${r.review_by} | [third-parties.json](third-parties.json) (machine-readable) |`, "");
  L.push(`> [!IMPORTANT]`, `> ${r.note}`, "");
  L.push(`> [!NOTE]`, `> ${HONEST_LINE}`, "");
  L.push("## Who depends on whom", "");
  L.push("```mermaid", "flowchart LR");
  L.push('  P["Purser<br/>runner, relay, Cloud"]');
  for (const p of r.providers.filter((x) => x.criticality === "critical" || x.criticality === "important")) {
    const id = p.id.replace(/[^a-z0-9]/g, "");
    L.push(`  ${id}["${p.name.replace(/"/g, "'")}<br/>${p.criticality}"]`);
    L.push(p.reached_through ? `  ${p.reached_through.replace(/[^a-z0-9]/g, "")} -.->|"through"| ${id}` : `  P --> ${id}`);
  }
  L.push(`  OPT["${n("optional")} optional integrations<br/>opt-in, per company"]`, "  P -.-> OPT", "```", "");
  L.push("## The register", "");
  L.push(`${r.providers.length} providers: ${n("critical")} critical, ${n("important")} important, ${n("optional")} optional (switched on per company), ${n("not-in-product")} not in the product. Critical or important means the function it supports stops or degrades without it (DORA Art. 3(22)); each has an [exit plan](exit-plans.md).`, "");
  L.push("| Provider | Function for Purser | Data it receives (level) | Criticality | Hosts the code calls | Location | Contract | Exit and substitution |", "|---|---|---|---|---|---|---|---|");
  for (const p of r.providers) {
    const hosts = p.hosts.length ? p.hosts.map(code).join(", ") : p.reached_through ? `through ${r.providers.find((x) => x.id === p.reached_through)?.name ?? p.reached_through}` : "none";
    const conf = p.configured_hosts ? ` (${p.configured_hosts})` : "";
    const exit = p.exit_plan ? `${p.substitutes}. [Exit plan](${p.exit_plan})` : p.substitutes;
    L.push(`| **${cell(p.name)}** | ${cell(p.functions.join("; "))} | ${cell(p.data_shared.map((d) => `${d.what} (${d.level})`).join("; "))} | ${CRIT_WORDS[p.criticality]} | ${cell(hosts + conf)} | ${cell(p.location)} | ${cell(p.contract)} | ${cell(exit)} |`);
  }
  L.push("");
  L.push("## Transfers (GDPR Chapter V)", "");
  L.push("Per provider: who Purser would contract with, that entity's country, where the data is processed, when its listing under the EU-US Data Privacy Framework (DPF) was checked, and the mechanism in place. A transfer is a recipient outside the EEA in a country without an adequacy decision; a United States recipient counts as adequate only once its DPF listing is checked and found. \"Not recorded\" and \"not checked\" mean exactly that: the repository holds no such fact yet. The transfer impact assessment template is [templates/tia.md](templates/tia.md).", "");
  L.push("| Provider | Contracting entity | Entity's country | Data processed in | DPF listing checked | Mechanism | Chapter V |", "|---|---|---|---|---|---|---|");
  const CH5: Record<ChapterV, string> = { eea: "in the EEA", adequate: "adequate", "third-country": "**transfer: needs a mechanism**", "public-chain": "public chain: keep personal data off", "not-recorded": "not known: a country is not recorded" };
  for (const p of r.providers) {
    const t = p.transfer;
    L.push(t ? `| **${cell(p.name)}** | ${cell(t.contracting_entity)} | ${cell(t.entity_country)} | ${cell(t.data_country)} | ${cell(t.dpf_checked)} | ${cell(t.mechanism)} | ${chapterV(p) === "third-country" && t.mechanism !== "none recorded" ? "**transfer**: a mechanism is recorded" : CH5[chapterV(p)]} |` : `| **${cell(p.name)}** | not recorded | not recorded | not recorded | not checked | none recorded | ${CH5["not-recorded"]} |`);
  }
  L.push("");
  const read = r.providers.filter((p) => p.transfer?.checked);
  if (read.length) {
    L.push("### Where each recorded row was read", "");
    L.push("Recorded means that it was read on the provider's own page on that day, by whom the column Read by names. Where that is software, no person read those pages: the owner told it to, and accepted the points under Not verified without reading the pages. Recorded does not say that a transfer is lawful, that Purser's own account is under those terms, or that a lawyer agreed. Purser Cloud takes in no invoice of a company's own while the row of a service that would touch it is incomplete, also not with an owner's tick ([agreement-gate.md](../pilot/agreement-gate.md)).", "");
    L.push("| Provider | Checked | Read by | Read from | Not verified |", "|---|---|---|---|---|");
    for (const p of read) {
      const t = p.transfer!;
      L.push(`| **${cell(p.name)}** | ${t.checked} | ${readBySoftware(t) ? `**${cell(t.read_by!)}**` : cell(t.read_by ?? "not said")} | ${(t.links ?? []).map((l) => `<${l}>`).join("<br>")} | ${(t.not_verified ?? []).map((x) => cell(`${x[0]!.toUpperCase()}${x.slice(1)}.`)).join("<br>") || "nothing noted"} |`);
    }
    L.push("");
  }
  const open = r.providers.flatMap((p) => (p.open_questions ?? []).map((q) => ({ p, q })));
  if (open.length) {
    L.push("## To confirm by the owner", "");
    L.push("Facts the repository cannot know: each is to be asked of the provider by the owner, and stays here, not in the register above, until answered. Nothing in the tables above assumes an answer.", "");
    L.push("| Provider | Topic | Status | The question to ask | Why it matters |", "|---|---|---|---|---|");
    for (const { p, q } of open) L.push(`| **${cell(p.name)}** | ${cell(q.topic)} | ${q.status} | ${cell(q.question)} | ${cell(q.why)} |`);
    L.push("");
  }
  L.push("## How it is kept true", "");
  L.push("- `test/compliance-third-parties.test.ts` reads every `https://` host written in `src/`, `cloud/src/` and `worker/src/`. Each is either a provider's host here, or listed in the test as not called (a documentation link, an explorer link, Purser's own deployments, a placeholder in a test case), with the reason. A new outside host fails the test until it is registered; a host here that the code no longer names fails it too.");
  L.push("- Each provider's data levels are the levels of [data-classification.md](../security/data-classification.md); a critical or important provider has an exit plan in [exit-plans.md](exit-plans.md).");
  L.push("- The register is reviewed with the AI policy ([ai-policy.md](ai-policy.md)), at the latest on its review date, and whenever a provider is added.", "");
  L.push("## What it is not", "");
  L.push("- Not DORA's register of information in the form of its implementing technical standards: Purser is not a financial entity and has no contractual arrangements to report. A financial entity that deploys Purser enters these providers in its own register.");
  L.push("- No due diligence on a provider beyond what its public documents say; no provider has been audited by Purser.", "");
  L.push("## See also", "");
  L.push("- [exit-plans.md](exit-plans.md): exit plans per critical provider, and what a production contract must include.");
  L.push("- [../privacy/data-inventory.md](../privacy/data-inventory.md#subprocessors-the-code-calls): the same providers as subprocessors of company data.");
  L.push("- [controls.md](controls.md): the control map (PC-30).", "");
  return ownBadges(L.join("\n"), "docs/compliance/third-parties.md");
}
