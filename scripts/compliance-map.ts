// The DORA and ISO/IEC 27001:2022 readiness pack (4 December 2026, branch dora-iso27001): one machine-readable source,
// docs/compliance/controls.json, and the pages it writes. `npx tsx scripts/compliance-map.ts` writes them;
// `npx tsx scripts/compliance-map.ts --check` writes nothing and fails (exit 1) on drift:
//
//   - every evidence, test and record path in controls.json exists; a `#anchor` is a heading of that page; a quoted
//     phrase (`path :: phrase`) is still in the file, whitespace aside (the approach of the security-visuals branch's
//     status.ts: a statement keeps its source, or the check says which one went);
//   - every audit event the incident helper names is still written by the code (src/, cloud/src/);
//   - the ISO/IEC 27001:2022 Statement of Applicability has the 93 Annex A controls, in order, each with a decision;
//   - nothing is "implemented" without a test or a committed record, and nothing is "implemented" where the control map
//     (src/compliance/controls.ts) or the security programme's rows (docs/security/compliance-map.json) read gap;
//   - every DORA row of the control map and the programme is answered by a row here (extend, do not duplicate);
//   - the generated pages (iso27001-soa.md, dora-register-of-information.md and the generated blocks of dora.md) are
//     what this script writes now.
//
// The rule (CLAUDE.md): never claim a figure that no committed record shows. So a status here is Purser's own reading,
// never an auditor's; "implemented" needs a test or a record in the repository; every number a page states comes from
// a file the check reads.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { blockOf, CONTROLS, HONEST_LINE, replaceBlock, REQUIREMENTS } from "../src/compliance/controls.js";
import { BADGE_INK, badgeColour } from "../src/ui/badgeLook.js";
import { ownBadges } from "../src/ui/ownBadges.js";
import { loadRegister, type Provider, type Register } from "../src/compliance/thirdParties.js";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PACK_FILE = "docs/compliance/controls.json";
export const PACK_FORMAT = "purser.compliance-pack/v1";
export const SOA_DOC = "docs/compliance/iso27001-soa.md";
export const DORA_DOC = "docs/compliance/dora.md";
export const REGISTER_DOC = "docs/compliance/dora-register-of-information.md";
const PROGRAMME_FILE = "docs/security/compliance-map.json";

const STATUS = ["implemented", "partial", "planned", "not-applicable"] as const;
export type PackStatus = (typeof STATUS)[number];

/** `path`, `path#anchor`, `path :: quoted phrase` or `path#anchor :: quoted phrase`, from the repository root. */
const Ref = z.string().min(1);

const Source = z.object({
  id: z.string(), title: z.string(), celex: z.string().optional(), url: z.string().url(), adopted: z.string(),
  published: z.string(), applies: z.string().optional(), retrieved: z.string(), used_for: z.string(),
}).strict();

const DoraRow = z.object({
  id: z.string(), chapter: z.enum(["II", "III", "IV", "V", "VI"]), title: z.string(),
  /** How the article reaches Purser: asked of it by a financial entity's contract, read by analogy (Purser applies it to
   * itself as a provider would be asked to), or a duty of the entity or the authorities alone. */
  reach: z.enum(["provider", "analogy", "entity-only", "authorities"]),
  requires: z.string(), rts: z.array(z.string()).default([]),
  has: z.string(), evidence: z.array(Ref), tests: z.array(Ref), records: z.array(Ref),
  status: z.enum(STATUS), gap: z.string(), owner_action: z.string(),
  controls: z.array(z.string()), map: z.array(z.string()).default([]),
}).strict();

const ProviderClause = z.object({
  clause: z.string(), asks: z.string(), answer: z.string(), evidence: z.array(Ref), status: z.enum(STATUS), owner_action: z.string(),
}).strict();

const IsoRow = z.object({
  id: z.string(), title: z.string(), applicable: z.boolean(), reason: z.string(),
  evidence: z.array(Ref), tests: z.array(Ref), records: z.array(Ref),
  status: z.enum(STATUS), gap: z.string(), owner_action: z.string(), controls: z.array(z.string()),
}).strict();

const RegisterOverlay = z.object({ service_type: z.string(), note: z.string().optional() }).strict();

const Pack = z.object({
  format: z.literal(PACK_FORMAT), as_of: z.string(), owner: z.string(), review_by: z.string(), note: z.string(),
  statuses: z.record(z.enum(STATUS), z.string()),
  sources: z.array(Source),
  dora: z.object({ articles: z.array(DoraRow), provider: z.array(ProviderClause) }).strict(),
  iso27001: z.object({ source: z.string(), titles_note: z.string(), controls: z.array(IsoRow) }).strict(),
  register: z.object({
    purser: z.record(z.string(), z.string()),
    providers: z.record(z.string(), RegisterOverlay),
  }).strict(),
  incident: z.object({ events: z.array(z.string()) }).strict(),
}).strict();
export type PackData = z.infer<typeof Pack>;
export type DoraArticle = z.infer<typeof DoraRow>;
export type IsoControl = z.infer<typeof IsoRow>;

export const loadPack = (text = readFileSync(join(ROOT, PACK_FILE), "utf8")): PackData => Pack.parse(JSON.parse(text));

// ---------- the check ----------

const flat = (s: string) => s.replace(/\s+/g, " ");
const slug = (h: string) => h.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

export interface ParsedRef { path: string; anchor?: string; quote?: string }
export function parseRef(ref: string): ParsedRef {
  const [head, ...rest] = ref.split(" :: ");
  const quote = rest.length ? rest.join(" :: ") : undefined;
  const hash = head!.indexOf("#");
  return hash < 0 ? { path: head!, quote } : { path: head!.slice(0, hash), anchor: head!.slice(hash + 1), quote };
}

/** The ISO/IEC 27001:2022 Annex A numbering: 37 organizational, 8 people, 14 physical, 34 technological controls. */
export const ANNEX_A_THEMES: readonly [number, number][] = [[5, 37], [6, 8], [7, 14], [8, 34]];
export const ANNEX_A_IDS: readonly string[] = ANNEX_A_THEMES.flatMap(([t, n]) => Array.from({ length: n }, (_, i) => `A.${t}.${i + 1}`));

interface ProgrammeRow { framework: string; clause: string; status: string }
function programmeRows(): ProgrammeRow[] {
  const d = JSON.parse(readFileSync(join(ROOT, PROGRAMME_FILE), "utf8")) as { programme: { rows: ProgrammeRow[] }[] };
  return d.programme.flatMap((p) => p.rows);
}

/** Every `"event.name"` string literal in the code that writes audit events. */
function codeStrings(): string {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const n of readdirSync(join(ROOT, dir))) {
      const p = join(dir, n);
      if (statSync(join(ROOT, p)).isDirectory()) walk(p);
      else if (p.endsWith(".ts")) out.push(readFileSync(join(ROOT, p), "utf8"));
    }
  };
  walk("src"); walk("cloud/src");
  return out.join("\n");
}

export function checkPack(pack: PackData = loadPack()): string[] {
  const bad: string[] = [];
  const cache = new Map<string, string>();
  const read = (p: string) => { if (!cache.has(p)) cache.set(p, readFileSync(join(ROOT, p), "utf8")); return cache.get(p)!; };
  const ref = (where: string, r: string, kind: "evidence" | "test" | "record") => {
    const { path, anchor, quote } = parseRef(r);
    const abs = join(ROOT, path);
    if (!existsSync(abs)) { bad.push(`${where}: ${kind} ${path} does not exist`); return; }
    if (kind === "test" && !/\.test\.ts$/.test(path)) bad.push(`${where}: test ${path} is not a test file`);
    if (statSync(abs).isDirectory()) { if (anchor || quote) bad.push(`${where}: ${path} is a directory; no anchor or quote`); return; }
    const text = read(path);
    if (anchor && !text.split("\n").some((ln) => /^#+ /.test(ln) && slug(ln.replace(/^#+ /, "")) === anchor)) bad.push(`${where}: no heading #${anchor} in ${path}`);
    if (quote && !flat(text).includes(flat(quote))) bad.push(`${where}: "${quote}" is no longer in ${path}`);
  };
  const pcs = new Set(CONTROLS.map((c) => c.id));
  const prog = programmeRows();
  const gapIn = (framework: string, clause: string) =>
    REQUIREMENTS.some((r) => r.framework === framework && r.clause === clause && r.status === "gap")
    || prog.some((r) => r.framework === framework && r.clause === clause && r.status === "gap");
  const rowRules = (where: string, r: { status: PackStatus; tests: string[]; records: string[]; gap: string; owner_action: string; controls: string[] }) => {
    if (r.status === "implemented" && !r.tests.length && !r.records.length) bad.push(`${where}: implemented with no test and no record`);
    if ((r.status === "partial" || r.status === "planned") && (!r.gap || !r.owner_action)) bad.push(`${where}: ${r.status} needs its gap and an owner action`);
    for (const c of r.controls) if (!pcs.has(c)) bad.push(`${where}: no control ${c} in src/compliance/controls.ts`);
  };

  // DORA
  const doraIds = new Set<string>();
  for (const a of pack.dora.articles) {
    const where = `DORA ${a.id}`;
    if (doraIds.has(a.id)) bad.push(`${where}: listed twice`);
    doraIds.add(a.id);
    for (const e of a.evidence) ref(where, e, "evidence");
    for (const t of a.tests) ref(where, t, "test");
    for (const r of a.records) ref(where, r, "record");
    rowRules(where, a);
    if (a.status === "implemented") for (const m of a.map) if (gapIn("dora", m)) bad.push(`${where}: implemented, but the control map reads DORA ${m} as a gap`);
  }
  const answered = new Set(pack.dora.articles.flatMap((a) => a.map));
  for (const m of [...REQUIREMENTS.filter((r) => r.framework === "dora").map((r) => r.clause), ...prog.filter((r) => r.framework === "dora").map((r) => r.clause)]) {
    if (!answered.has(m)) bad.push(`DORA ${m}: a row of the control map or the programme that no article here answers`);
  }
  for (const c of pack.dora.provider) {
    for (const e of c.evidence) ref(`DORA provider ${c.clause}`, e, "evidence");
    if (c.status !== "implemented" && !c.owner_action) bad.push(`DORA provider ${c.clause}: needs an owner action`);
  }

  // ISO/IEC 27001:2022
  const ids = pack.iso27001.controls.map((c) => c.id);
  if (ids.join(",") !== ANNEX_A_IDS.join(",")) bad.push(`ISO/IEC 27001: the SoA must list the ${ANNEX_A_IDS.length} Annex A controls in order; it lists ${ids.length}`);
  for (const c of pack.iso27001.controls) {
    const where = `ISO ${c.id}`;
    if (!c.applicable && c.status !== "not-applicable") bad.push(`${where}: not applicable, so its status is not-applicable`);
    if (c.applicable && c.status === "not-applicable") bad.push(`${where}: applicable, so implemented, partial or planned`);
    if (!c.reason) bad.push(`${where}: no reason for the decision`);
    for (const e of c.evidence) ref(where, e, "evidence");
    for (const t of c.tests) ref(where, t, "test");
    for (const r of c.records) ref(where, r, "record");
    rowRules(where, c);
    if (c.status === "implemented" && gapIn("iso-27001", c.id)) bad.push(`${where}: implemented, but the control map or the programme reads it as a gap`);
  }

  // The incident helper's events, and the register's providers.
  const code = codeStrings();
  for (const e of pack.incident.events) if (!code.includes(`"${e}"`)) bad.push(`incident: no code writes the event "${e}" any more`);
  const register = loadRegister(join(ROOT, "docs/compliance/third-parties.json"));
  for (const id of Object.keys(pack.register.providers)) if (!register.providers.some((p) => p.id === id)) bad.push(`register: ${id} is not in third-parties.json`);
  for (const s of pack.sources) if (!/^\d{4}-\d{2}-\d{2}$/.test(s.retrieved)) bad.push(`source ${s.id}: retrieved must be a date`);
  return bad;
}

// ---------- the pages ----------

const cell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");
/** A link from docs/compliance/ to a repository path. */
export function link(r: string): string {
  const { path, anchor } = parseRef(r);
  const rel = path.startsWith("docs/compliance/") ? path.slice("docs/compliance/".length) : `../../${path}`;
  const name = path.replace(/\/$/, "").split("/").pop()!;
  return `[${name}${anchor ? `#${anchor}` : ""}](${rel}${anchor ? `#${anchor}` : ""})`;
}
const links = (rs: string[]) => (rs.length ? [...new Set(rs.map(link))].join(", ") : "none");
const STATUS_WORDS: Record<PackStatus, string> = { implemented: "implemented", partial: "**partial**", planned: "**planned**", "not-applicable": "not applicable" };

export function counts<T extends { status: PackStatus }>(rows: readonly T[]): Record<PackStatus, number> {
  const c = { implemented: 0, partial: 0, planned: 0, "not-applicable": 0 };
  for (const r of rows) c[r.status] += 1;
  return c;
}

function header(title: string, line: string, badges: string[]): string[] {
  return [
    '<div align="center">', "",
    '<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>', "",
    `# ${title}`, "", `**${line}**`, "", badges.join("&nbsp;"), "", "</div>", "",
  ];
}
const badge = (label: string, value: string, colour: string, href: string) =>
  ownBadges(`[![${label}: ${value}](https://img.shields.io/badge/${encodeURIComponent(label.replace(/ /g, "_"))}-${encodeURIComponent(value.replace(/-/g, "--").replace(/ /g, "_"))}-${badgeColour(colour)}?style=flat-square&labelColor=${BADGE_INK})](${href})`, "docs/compliance/README.md");

export function soaMarkdown(pack: PackData = loadPack()): string {
  const rows = pack.iso27001.controls;
  const n = counts(rows);
  const applicable = rows.filter((r) => r.applicable).length;
  const L = header("ISO/IEC 27001:2022 Statement of Applicability", "All 93 Annex A controls: applicable or not and why, the file, test or record that implements each, and an honest status.", [
    badge("controls", String(rows.length), "5996f9", "#the-statement"),
    badge("implemented", String(n.implemented), "10b981", "#the-statement"),
    badge("partial", String(n.partial), "f59e0b", "#the-statement"),
    badge("planned", String(n.planned), "f43f5e", "#the-statement"),
    badge("audited", "no", "475569", "#what-this-is-not"),
    badge("money", "test only", "0ea5e9", "#what-this-is-not"),
  ]);
  L.push("<!-- Generated by npx tsx scripts/compliance-map.ts from docs/compliance/controls.json. Do not edit by hand. -->", "");
  L.push("## Document control", "");
  L.push("| Owner | Version | As of | Review by | Source |", "|---|---|---|---|---|");
  L.push(`| ${pack.owner} | 1.0 | ${pack.as_of} | ${pack.review_by} | [controls.json](controls.json) (machine-readable) |`, "");
  L.push("> [!IMPORTANT]", `> ${HONEST_LINE}`, "");
  L.push("## What this is not", "");
  L.push(`Test money / sandbox. ${pack.note}`, "");
  L.push(`${pack.iso27001.titles_note}`, "");
  L.push("## The count", "");
  L.push(`${rows.length} controls: ${applicable} applicable, ${n["not-applicable"]} not applicable. Of the applicable ones: **${n.implemented} implemented, ${n.partial} partial, ${n.planned} planned.**`, "");
  L.push("| Theme | Controls | Implemented | Partial | Planned | Not applicable |", "|---|---|---|---|---|---|");
  const themes: [string, string][] = [["5", "Organizational (A.5)"], ["6", "People (A.6)"], ["7", "Physical (A.7)"], ["8", "Technological (A.8)"]];
  for (const [t, name] of themes) {
    const tr = rows.filter((r) => r.id.startsWith(`A.${t}.`)), c = counts(tr);
    L.push(`| ${name} | ${tr.length} | ${c.implemented} | ${c.partial} | ${c.planned} | ${c["not-applicable"]} |`);
  }
  L.push("", "How a status is read:", "");
  for (const s of STATUS) L.push(`- **${s}**: ${pack.statuses[s]}`);
  L.push("", "The Purser controls (PC-xx) are those of [controls.md](controls.md); where the control map has a row for the same Annex A control, `scripts/compliance-map.ts --check` refuses an *implemented* here that the map reads as a gap.", "");
  L.push("## The statement", "");
  for (const [t, name] of themes) {
    L.push(`### ${name}`, "");
    L.push("| Control | Title | Applicable | Why | Evidence | Tests | Records | Status | Gap, and the owner's action |", "|---|---|---|---|---|---|---|---|---|");
    for (const r of rows.filter((x) => x.id.startsWith(`A.${t}.`))) {
      const pc = r.controls.length ? ` (${r.controls.join(", ")})` : "";
      const gap = r.status === "implemented" || r.status === "not-applicable" ? (r.gap ? cell(r.gap) : "") : `${cell(r.gap)} **Owner:** ${cell(r.owner_action)}`;
      L.push(`| ${r.id} | ${cell(r.title)} | ${r.applicable ? "yes" : "no"} | ${cell(r.reason)}${pc} | ${links(r.evidence)} | ${links(r.tests)} | ${links(r.records)} | ${STATUS_WORDS[r.status]} | ${gap} |`);
    }
    L.push("");
  }
  L.push("## See also", "");
  L.push("- [dora.md](dora.md): the DORA readiness map, article by article, and what a bank's contract will ask of Purser.");
  L.push("- [controls.md](controls.md): the control map these rows extend (19 ISO/IEC 27001 rows there; all 93 here).");
  L.push("- [../security/compliance-map.md](../security/compliance-map.md): the security programme's rows, with tests and records per control.");
  L.push("- [README.md](README.md#dora-and-isoiec-27001-readiness): what is ready, what needs the owner, and what an auditor would do next.", "");
  return L.join("\n");
}

export function doraArticlesBlock(pack: PackData = loadPack()): string {
  const rows = pack.dora.articles;
  const n = counts(rows);
  const L = ["<!-- dora-articles:start: generated by npx tsx scripts/compliance-map.ts from docs/compliance/controls.json; do not edit by hand -->", ""];
  L.push(`${rows.length} rows over Chapters II to VI: ${n.implemented} implemented, ${n.partial} partial, ${n.planned} planned, ${n["not-applicable"]} not applicable to Purser. *Reach* says how the article gets to Purser: **provider** (a financial entity's contract will ask it of Purser), **analogy** (a duty of the entity that Purser applies to itself, because a bank will ask how it does it), **entity-only** (the entity's own duty; Purser supplies what the entity needs) or **authorities** (between authorities; nothing for Purser to do).`, "");
  const chapters: [string, string][] = [["II", "Chapter II: ICT risk management"], ["III", "Chapter III: ICT-related incident management, classification and reporting"], ["IV", "Chapter IV: digital operational resilience testing"], ["V", "Chapter V: managing of ICT third-party risk"], ["VI", "Chapter VI: information-sharing arrangements"]];
  L.push("| Article | Title | Reach | Status |", "|---|---|---|---|");
  for (const a of rows) L.push(`| [${a.id}](#${slug(`${a.id} ${a.title}`)}) | ${cell(a.title)} | ${a.reach} | ${STATUS_WORDS[a.status]} |`);
  L.push("");
  for (const [ch, name] of chapters) {
    const cr = rows.filter((a) => a.chapter === ch);
    if (!cr.length) continue;
    L.push(`### ${name}`, "");
    for (const a of cr) {
      L.push(`#### ${a.id} ${a.title}`, "");
      L.push(`- **Reach:** ${a.reach}. **Status:** ${STATUS_WORDS[a.status]}.`);
      L.push(`- **What DORA requires:** ${a.requires}${a.rts.length ? ` Further specified in: ${a.rts.join("; ")}.` : ""}`);
      L.push(`- **What Purser has:** ${a.has}${a.controls.length ? ` (${a.controls.join(", ")})` : ""}`);
      L.push(`  Evidence: ${links(a.evidence)}. Tests: ${links(a.tests)}. Records: ${links(a.records)}.`);
      L.push(`- **The gap:** ${a.gap || "none named for Purser's scope today."}`);
      L.push(`- **Owner action:** ${a.owner_action || "none."}`);
      if (a.map.length) L.push(`- **Rows it answers in the control map:** DORA ${a.map.join(", ")}.`);
      L.push("");
    }
  }
  L.push("<!-- dora-articles:end -->");
  return L.join("\n");
}

export function doraProviderBlock(pack: PackData = loadPack()): string {
  const rows = pack.dora.provider;
  const n = counts(rows);
  const L = ["<!-- dora-provider:start: generated by npx tsx scripts/compliance-map.ts from docs/compliance/controls.json; do not edit by hand -->", ""];
  L.push(`${rows.length} clauses a bank's contract with Purser would carry: Purser can answer ${n.implemented} today from the repository, ${n.partial} in part, and ${n.planned} not until the owner acts.`, "");
  L.push("| Clause | What the bank will ask of Purser | What Purser can answer today | Evidence | Status | Owner action |", "|---|---|---|---|---|---|");
  for (const c of rows) L.push(`| ${c.clause} | ${cell(c.asks)} | ${cell(c.answer)} | ${links(c.evidence)} | ${STATUS_WORDS[c.status]} | ${cell(c.owner_action)} |`);
  L.push("", "<!-- dora-provider:end -->");
  return L.join("\n");
}

export function sourcesBlock(pack: PackData = loadPack()): string {
  const L = ["<!-- dora-sources:start: generated by npx tsx scripts/compliance-map.ts from docs/compliance/controls.json; do not edit by hand -->", ""];
  L.push("| Text | Adopted | Published | Applies from | Read on | Used for |", "|---|---|---|---|---|---|");
  for (const s of pack.sources) L.push(`| [${cell(s.title)}](${s.url})${s.celex ? ` (CELEX ${s.celex})` : ""} | ${s.adopted} | ${cell(s.published)} | ${s.applies ? cell(s.applies) : s.celex ? "entry into force, the twentieth day after publication" : "a standard, not a law"} | ${s.retrieved} | ${cell(s.used_for)} |`);
  L.push("", "<!-- dora-sources:end -->");
  return L.join("\n");
}

const TODO = "TODO(owner)";
const recorded = (v: string | undefined) => (v && !/^(not recorded|not checked|none recorded|not documented)/.test(v) ? v : undefined);

export function registerOfInformationMarkdown(pack: PackData = loadPack(), reg: Register = loadRegister(join(ROOT, "docs/compliance/third-parties.json"))): string {
  const inScope = reg.providers.filter((p) => p.criticality !== "not-in-product");
  const filled = (v: string | undefined, why = "") => v ?? `${TODO}${why ? `: ${why}` : ""}`;
  const L = header("DORA register of information: Purser's template", "The register a financial entity keeps under DORA Art. 28(3), in the templates of Implementing Regulation (EU) 2024/2956, filled with what this repository shows about Purser and its ICT third parties, and TODO(owner) everywhere else.", [
    badge("providers", String(inScope.length), "5996f9", "#b_0501-pursers-ict-third-party-service-providers"),
    badge("contracts", "none yet", "475569", "#what-it-is"),
    badge("fields to fill", "TODO(owner)", "f59e0b", "#what-the-owner-fills-in"),
    badge("money", "test only", "0ea5e9", "#what-it-is"),
  ]);
  L.push("<!-- Generated by npx tsx scripts/compliance-map.ts from docs/compliance/third-parties.json and docs/compliance/controls.json. Do not edit by hand. -->", "");
  L.push("## Document control", "");
  L.push("| Owner | Version | As of | Review by | Sources |", "|---|---|---|---|---|");
  L.push(`| ${pack.owner} | 1.0 | ${pack.as_of} | ${pack.review_by} | [third-parties.json](third-parties.json) (the register, ${reg.as_of}), [controls.json](controls.json) (\`register\`) |`, "");
  L.push("> [!IMPORTANT]", `> ${HONEST_LINE}`, "");
  L.push("## What it is", "");
  L.push("Test money / sandbox. The register of information is the **financial entity's** duty (DORA Art. 28(3)), kept in the templates of Commission Implementing Regulation (EU) 2024/2956 of 29 November 2024 (OJ L, 2.12.2024; text read from the Publications Office on 4 December 2026). Purser is not a financial entity. It would be one entity's ICT third-party service provider, so this page does two things:", "");
  L.push("1. **What a bank records about Purser** ([B_05.01](#b_0501-purser-as-a-bank-would-record-it) for Purser itself, [B_05.02](#b_0502-the-supply-chain-behind-purser) for Purser's own providers, ranked behind it). A bank asks for these fields before it signs.");
  L.push("2. **Purser's own register in the same shape** ([B_05.01](#b_0501-pursers-ict-third-party-service-providers), [B_02.02 and B_07.01](#b_0202-and-b_0701-arrangements-and-assessments)), so that the day Purser contracts, the fields are already where a bank's register needs them.", "");
  L.push(`Only fields this repository evidences are filled, each from [third-parties.json](third-parties.json); everything else reads **${TODO}**. A *proposed* value (the type of ICT service, from the ITS's Annex III list S01 to S19) is Purser's reading of the register's description of the service, also marked ${TODO} until the owner confirms it. No contractual arrangement exists: every account is a test or developer account on the provider's standard terms, so every contract field reads *none*.`, "");
  L.push("## B_05.01 Purser, as a bank would record it", "");
  L.push("| Field | Code | Value |", "|---|---|---|");
  const P = pack.register.purser;
  const purserFields: [string, string][] = [
    ["B_05.01.0010", "Identification code of ICT third-party service provider"], ["B_05.01.0020", "Type of code to identify the ICT third-party service provider"],
    ["B_05.01.0050", "Legal name of the ICT third-party service provider"], ["B_05.01.0070", "Type of person of the ICT third-party service provider"],
    ["B_05.01.0080", "Country of the ICT third-party service provider's headquarters"], ["B_05.01.0100", "Total annual expense or estimated cost of the ICT third-party service provider"],
    ["B_05.01.0110", "Identification code of the ICT third-party service provider's ultimate parent undertaking"], ["B_02.02.0060", "Type of ICT services"],
    ["B_02.02.0130", "Country of provision of the ICT services"], ["B_02.02.0150", "Location of the data at rest (storage)"], ["B_02.02.0160", "Location of management of the data (processing)"],
    ["B_07.01.0080", "Existence of an exit plan"], ["B_07.01.0050", "Substitutability of the ICT third-party service provider"],
  ];
  for (const [code, name] of purserFields) L.push(`| ${name} | ${code} | ${cell(filled(P[code]))} |`);
  L.push("");
  L.push("## B_05.02 The supply chain behind Purser", "");
  L.push("A bank lists, for each ICT service Purser provides, the providers Purser relies on to provide it, ranked (Purser is rank 1). Purser's critical and important providers, from the register, are rank 2. Reached through another provider (Visa, through Airwallex Airi) is rank 3.", "");
  L.push("| Rank | Provider | Criticality for Purser | Function for Purser | Recipient of the sub-contracted service | Type of ICT services |", "|---|---|---|---|---|---|");
  for (const p of reg.providers.filter((x) => x.criticality === "critical" || x.criticality === "important")) {
    const through = p.reached_through ? reg.providers.find((x) => x.id === p.reached_through)?.name : undefined;
    L.push(`| ${through ? 3 : 2} | ${cell(p.name)} | ${p.criticality} | ${cell(p.functions.join("; "))} | ${through ? cell(through) : "Purser"} | ${cell(filled(pack.register.providers[p.id]?.service_type))} |`);
  }
  L.push("");
  L.push("## B_05.01 Purser's ICT third-party service providers", "");
  L.push(`${inScope.length} providers the product's code calls (the register's ${reg.providers.length} less those not in the product). The register holds no identification code, legal entity, headquarters country, parent or annual cost for any of them.`, "");
  L.push("| Provider (name in the register) | Identification code (LEI) | Legal name | HQ country | Ultimate parent | Annual expense |", "|---|---|---|---|---|---|");
  const entity = (p: Provider) => recorded(p.transfer?.contracting_entity);
  for (const p of inScope) L.push(`| ${cell(p.name)} | ${TODO} | ${cell(filled(entity(p), "not recorded"))} | ${cell(filled(recorded(p.transfer?.entity_country), "not recorded"))} | ${TODO} | ${TODO} |`);
  L.push("");
  L.push("## B_02.02 and B_07.01 Arrangements and assessments", "");
  L.push("| Provider | Type of ICT services | Function it supports (B_06.01) | Purser's criticality | Contractual arrangement | Storage of data | Data location (storage, processing) | Exit plan (B_07.01.0080) | Substitutability, alternatives | Last audit (B_07.01.0070) |", "|---|---|---|---|---|---|---|---|---|---|");
  for (const p of inScope) {
    const loc = recorded(p.transfer?.data_country);
    const where = [loc ? `data country: ${loc}` : "", recorded(p.location) ? p.location : ""].filter(Boolean).join("; ");
    L.push(`| ${cell(p.name)} | ${cell(filled(pack.register.providers[p.id]?.service_type))} | ${cell(p.functions.join("; "))} | ${p.criticality} | none: ${cell(p.contract.replace(/^none:?\s*/, ""))} | ${p.data_shared.length ? `yes (${[...new Set(p.data_shared.map((d) => d.level))].join(", ")})` : TODO} | ${cell(where || `${TODO}: not documented`)} | ${p.exit_plan ? `yes: [${p.exit_plan}](${p.exit_plan})` : "no"} | ${cell(`${TODO}: the register names a kind of substitute, not a provider (${p.substitutes})`)} | none: no provider has been audited by Purser |`);
  }
  L.push("");
  L.push("## What the owner fills in", "");
  L.push(`Every ${TODO} above, in this order: Purser's name as registered (the company's papers are in [docs/compliance](README.md)) or the BV's once there is one, and its LEI (it has none yet); each provider's contracting entity, LEI, headquarters and parent, from the contract when there is one; the annual expense; the data locations the register lacks; the type of ICT service for each (confirm or change the proposal); the alternatives for each critical provider by name; and the date of each assessment. Then put the fields into [third-parties.json](third-parties.json), not here: this page is generated from it.`, "");
  L.push("The templates this page does not fill: B_01.01 to B_01.03 (the entity keeping the register, its group and branches), B_02.01 and B_02.03 (arrangement-level and intra-group data), B_03.01 to B_03.03 (who signs), B_04.01 (which entities use each service), B_06.01 in full (the entity's own functions and their recovery objectives) and B_99.01 (the entity's definitions). They are the financial entity's own data.", "");
  L.push("## See also", "");
  L.push("- [third-parties.md](third-parties.md): the register in Purser's own form, generated from the same file.");
  L.push("- [exit-plans.md](exit-plans.md): one exit plan per critical or important provider.");
  L.push("- [dora.md](dora.md#purser-as-a-provider-to-financial-entities): what a bank's DORA Art. 30 clauses will ask of Purser.", "");
  return L.join("\n");
}

/** Every generated page or block, as this script writes it now: [file, block name or null for the whole file, text]. */
export function generated(pack: PackData = loadPack()): [string, string | null, string][] {
  return [
    [SOA_DOC, null, soaMarkdown(pack)],
    [REGISTER_DOC, null, registerOfInformationMarkdown(pack)],
    [DORA_DOC, "dora-articles", doraArticlesBlock(pack)],
    [DORA_DOC, "dora-provider", doraProviderBlock(pack)],
    [DORA_DOC, "dora-sources", sourcesBlock(pack)],
    [README_DOC, "readiness", readinessBlock(pack)],
  ];
}

export const README_DOC = "docs/compliance/README.md";

/** The counts on docs/compliance/README.md, from controls.json. */
export function readinessBlock(pack: PackData = loadPack()): string {
  const iso = counts(pack.iso27001.controls), dora = counts(pack.dora.articles), prov = counts(pack.dora.provider);
  const L = ["<!-- readiness:start: generated by npx tsx scripts/compliance-map.ts from docs/compliance/controls.json; do not edit by hand -->", ""];
  L.push(`As of ${pack.as_of}, Purser's own reading:`, "");
  L.push("| Map | Rows | Implemented | Partial | Planned | Not applicable |", "|---|---|---|---|---|---|");
  L.push(`| [ISO/IEC 27001:2022, Annex A](iso27001-soa.md) | ${pack.iso27001.controls.length} | ${iso.implemented} | ${iso.partial} | ${iso.planned} | ${iso["not-applicable"]} |`);
  L.push(`| [DORA, Chapters II to VI](dora.md#the-articles) | ${pack.dora.articles.length} | ${dora.implemented} | ${dora.partial} | ${dora.planned} | ${dora["not-applicable"]} |`);
  L.push(`| [What a bank's contract will ask](dora.md#purser-as-a-provider-to-financial-entities) | ${pack.dora.provider.length} | ${prov.implemented} | ${prov.partial} | ${prov.planned} | ${prov["not-applicable"]} |`);
  L.push("", "<!-- readiness:end -->");
  return L.join("\n");
}

/** The generated pages that differ from what is committed. */
export function drift(pack: PackData = loadPack()): string[] {
  const out: string[] = [];
  for (const [file, block, text] of generated(pack)) {
    const abs = join(ROOT, file);
    const now = existsSync(abs) ? readFileSync(abs, "utf8") : "";
    if (block ? blockOf(now, block) !== text : now !== text) out.push(`${file}${block ? ` (${block})` : ""} is not what scripts/compliance-map.ts writes: run it`);
  }
  return out;
}

export function summary(pack: PackData = loadPack()): string {
  const iso = counts(pack.iso27001.controls), dora = counts(pack.dora.articles), prov = counts(pack.dora.provider);
  return `ISO/IEC 27001:2022: ${pack.iso27001.controls.length} controls, ${iso.implemented} implemented, ${iso.partial} partial, ${iso.planned} planned, ${iso["not-applicable"]} not applicable. `
    + `DORA: ${pack.dora.articles.length} rows, ${dora.implemented} implemented, ${dora.partial} partial, ${dora.planned} planned, ${dora["not-applicable"]} not applicable; `
    + `${pack.dora.provider.length} contract clauses, ${prov.implemented} answerable, ${prov.partial} in part, ${prov.planned} not yet.`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const pack = loadPack();
  const bad = checkPack(pack);
  const check = process.argv.includes("--check");
  if (check) bad.push(...drift(pack));
  else {
    for (const [file, block, text] of generated(pack)) {
      const abs = join(ROOT, file);
      writeFileSync(abs, block ? replaceBlock(readFileSync(abs, "utf8"), block, text) : text);
    }
  }
  for (const b of bad) console.error(`✗ ${b}`);
  console.log(`${summary(pack)} ${bad.length} problem(s)${check ? "" : "; pages written"}.`);
  if (bad.length) process.exit(1);
}
