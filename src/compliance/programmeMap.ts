// The security programme's compliance view (docs/security/compliance-map.md, npm run compliance-map): Purser's controls
// against SOC 2, ISO/IEC 27001:2022 Annex A, DORA, NIS2, the EU AI Act and the PSD2 RTS on strong customer
// authentication, each row with the code that enforces it, the tests that check it and the records that show it ran, and
// a status in three words: met, partly, gap.
//
// It does not keep a second mapping. The requirements and which controls address them are the control map's
// (./controls.ts, rendered to docs/compliance/controls.md); docs/security/compliance-map.json adds, per control, its tests
// and records, plus the rows of the programme of 4 December 2026 (disclosure, game days, recovery keys, the domain kit)
// that the control map does not hold yet. How a status is read from those:
//   gap     the control map says gap, or a programme row does
//   met     the control map gives evidence or a document and names no missing part, and at least one control on the row is
//           enforced by code that a listed test checks
//   partly  everything else: a missing part named, or only documents (a test that a document exists is not enforcement)
// "Met" is Purser's own reading of the requirement as written, never an auditor's opinion.

import { readFileSync } from "node:fs";
import { z } from "zod";
import { CONTROLS, FRAMEWORKS, HONEST_LINE, REQUIREMENTS, type FrameworkId } from "./controls.js";

export const MAP_DATA = "docs/security/compliance-map.json";
export const MAP_DOC = "docs/security/compliance-map.md";

/** A path from the repository root: no "..", nothing but plain characters. */
const Path = z.string().min(1).max(300).regex(/^[A-Za-z0-9._/-]+$/).refine((p) => !p.split("/").includes("..") && !p.startsWith("/"), "a path inside the repository");
const Row = z.strictObject({ framework: z.string(), clause: z.string().max(40), scope: z.string().max(60).optional(), requirement: z.string().max(300), status: z.enum(["partly", "gap"]), why: z.string().max(300) });
const Data = z.strictObject({
  schema: z.literal("purser.compliance-map/v1"),
  _about: z.string(),
  frameworks: z.array(z.string()).min(1),
  controls: z.record(z.string().regex(/^PC-\d{2}$/), z.strictObject({ tests: z.array(Path), evidence: z.array(Path), documentation_only: z.boolean().optional() })),
  programme: z.array(z.strictObject({
    id: z.string().regex(/^SP-\d+$/), name: z.string(), does: z.string(), code: z.array(Path), docs: z.array(Path), tests: z.array(Path), evidence: z.array(Path), rows: z.array(Row).min(1),
  })),
});
export type MapData = z.infer<typeof Data>;

export const STATUS3 = ["met", "partly", "gap"] as const;
export type Status3 = (typeof STATUS3)[number];

export interface MapRow {
  framework: FrameworkId;
  clause: string;
  scope: string | null;
  requirement: string;
  status: Status3;
  why: string | null;
  controls: string[];
  code: string[];
  tests: string[];
  evidence: string[];
  /** The control map's own row, or the programme's. */
  source: "control-map" | "programme";
}

export function loadMap(text = readFileSync(MAP_DATA, "utf8")): MapData {
  return Data.parse(JSON.parse(text));
}

const uniq = (xs: string[]) => [...new Set(xs)];

/** Every row of the view, the control map's first, then the programme's, by framework in the data's order. */
export function mapRows(data: MapData): MapRow[] {
  const fws = data.frameworks as FrameworkId[];
  const byId = new Map(CONTROLS.map((c) => [c.id, c]));
  const rows: MapRow[] = [];
  for (const r of REQUIREMENTS.filter((x) => fws.includes(x.framework))) {
    const extra = r.controls.map((id) => data.controls[id]);
    const enforced = r.controls.some((id) => {
      const c = byId.get(id), x = data.controls[id];
      return Boolean(c && x && !x.documentation_only && c.code.some((p) => p.startsWith("src/") || p.startsWith("cloud/src/")) && x.tests.length);
    });
    const status: Status3 = r.status === "gap" ? "gap" : !r.gap && enforced ? "met" : "partly";
    rows.push({
      framework: r.framework, clause: r.clause, scope: r.scope ?? null, requirement: r.requirement, status,
      why: r.gap ?? (status === "partly" ? "addressed by documents only: no control on this row is enforced by tested code" : null),
      controls: r.controls,
      code: uniq(r.controls.flatMap((id) => byId.get(id)?.code ?? [])),
      tests: uniq(extra.flatMap((x) => x?.tests ?? [])),
      evidence: uniq(extra.flatMap((x) => x?.evidence ?? [])),
      source: "control-map",
    });
  }
  for (const p of data.programme) {
    for (const r of p.rows) {
      rows.push({ framework: r.framework as FrameworkId, clause: r.clause, scope: r.scope ?? null, requirement: r.requirement, status: r.status, why: r.why, controls: [p.id], code: p.code, tests: p.tests, evidence: p.evidence, source: "programme" });
    }
  }
  const order = (f: string) => fws.indexOf(f as FrameworkId);
  return rows.sort((a, b) => order(a.framework) - order(b.framework));
}

/** Every repository path the view links to: what the test checks exists. */
export function linkedPaths(data: MapData): string[] {
  const rows = mapRows(data);
  return uniq([...rows.flatMap((r) => [...r.code, ...r.tests, ...r.evidence]), ...data.programme.flatMap((p) => p.docs), ...CONTROLS.flatMap((c) => c.docs)]).sort();
}

const link = (p: string) => `[${p.split("/").pop()}](../../${p})`;
// A Markdown table cell: backslashes first (so an escape the text holds cannot undo ours), then pipes and line breaks.
const cell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");
const list = (ps: string[], max: number) => (ps.length ? `${ps.slice(0, max).map(link).join(", ")}${ps.length > max ? ` and ${ps.length - max} more` : ""}` : "none");

/** The page, generated: npm run compliance-map writes it, and a test holds the committed file to it. */
export function renderMap(data: MapData): string {
  const rows = mapRows(data);
  const fws = data.frameworks as FrameworkId[];
  const name = (f: FrameworkId) => FRAMEWORKS.find((x) => x.id === f)?.name ?? f;
  const count = (f: FrameworkId | null, s: Status3) => rows.filter((r) => (f === null || r.framework === f) && r.status === s).length;
  const L: string[] = [];
  L.push("# Compliance map: the security programme", "");
  L.push("**Purser's controls against SOC 2, ISO/IEC 27001:2022 Annex A, DORA, NIS2, the EU AI Act and the PSD2 RTS on strong customer authentication: each row with the code that enforces it, the tests that check it, the records that show it ran, and an honest status. Mapped, not certified.**", "");
  L.push(`> [!IMPORTANT]\n> ${HONEST_LINE}`, "");
  L.push("Generated by `npm run compliance-map` from the control map ([src/compliance/controls.ts](../../src/compliance/controls.ts), the requirements and which Purser controls address them; its full view with the ledger evidence is [docs/compliance/controls.md](../compliance/controls.md)) and [compliance-map.json](compliance-map.json) (each control's tests and records, and the programme rows of 4 December 2026). `test/security-program-compliance.test.ts` keeps every link pointing at a file that exists and this page equal to what the generator writes.", "");
  L.push("**How a status is read.** *gap*: the requirement is not addressed (the row says what is missing). *met*: addressed as written, with no missing part named, and at least one control on the row is enforced by code that a listed test checks. *partly*: everything else: a part is missing (the row says which), or only documents address it. *Met* is Purser's own reading, not an auditor's opinion.", "");
  L.push("| Framework | Rows | Met | Partly | Gap |", "|---|---|---|---|---|");
  for (const f of fws) L.push(`| ${cell(name(f))} | ${rows.filter((r) => r.framework === f).length} | ${count(f, "met")} | ${count(f, "partly")} | ${count(f, "gap")} |`);
  L.push(`| **All** | ${rows.length} | ${count(null, "met")} | ${count(null, "partly")} | ${count(null, "gap")} |`, "");
  L.push("## The EU AI Act: which tier, and why", "");
  L.push("Purser's own reading of Regulation (EU) 2024/1689 as amended by Regulation (EU) 2026/1744 (the Digital Omnibus on AI, in force 27 July 2026), not legal advice and not reviewed by a lawyer; the full classification, agent by agent, with the dates that apply and the questions open for counsel, is [docs/compliance/ai-act-classification.md](../compliance/ai-act-classification.md).", "");
  L.push("- **Not prohibited (Art. 5(1)).** None of the listed practices is a use of Purser.");
  L.push("- **Not high-risk (Art. 6(2), Annex III).** The agents read supplier invoices and propose payments of a business's own money to its suppliers. The nearest Annex III entry, point 5(b), covers systems that evaluate the creditworthiness of natural persons or establish their credit score, and excludes systems used to detect financial fraud; Purser scores no person's credit, and its fraud checks are code. No other Annex III area (biometrics, critical infrastructure, education, employment, essential services, law enforcement, migration, justice) is a use of Purser as built. A deployer who used the agents to assess people would have to redo this.");
  L.push("- **Transparency (Art. 50), the tier often called \"limited risk\".** \"Limited risk\" is not a term of the Act; it names the systems that carry only Art. 50's duties. Art. 50(1): a system that interacts with people must let them know it is AI: Ask Purser and the /try talk round, the features a person types to, say \"an AI\" before the first message and label every answer by who wrote it. Art. 50(2): synthetic text is marked in a machine-readable way: Ask Purser's answers, the approval page's review, the payables page's review note and the talk round's reply carry a header, a JSON field or an HTML attribute (`src/lib/aiMark.ts`); an alert's AI sentence carries a visible label. The payables agents talk to no person: the CFO reads their proposals, labelled as the agents', and decides.");
  L.push("- **Not high-risk, and if it were: 2 December 2027.** Regulation (EU) 2026/1744 moved the high-risk duties for Annex III systems to that date (Annex I: 2 August 2028).");
  L.push("- **Whatever the tier: AI literacy (Art. 4).** Since 27 July 2026, measures to support AI literacy. Rated a gap in the control map: material written, no training recorded.", "");
  for (const f of fws) {
    L.push(`## ${name(f)}`, "");
    L.push("| Clause | Requirement | Status | Purser controls | Code | Tests | Records | What is missing |", "|---|---|---|---|---|---|---|---|");
    for (const r of rows.filter((x) => x.framework === f)) {
      L.push(`| ${cell(r.clause)}${r.scope ? ` (${cell(r.scope)})` : ""} | ${cell(r.requirement)} | **${r.status}** | ${r.controls.join(", ")} | ${list(r.code, 2)} | ${list(r.tests, 2)} | ${list(r.evidence, 2)} | ${cell(r.why ?? "")} |`);
    }
    L.push("");
  }
  L.push("## The programme's own controls (4 December 2026)", "");
  L.push("Not yet in the control map ([src/compliance/controls.ts](../../src/compliance/controls.ts)): adding them there changes the counts that other pages state, a separate change. Until then they live here, each row marked partly or gap.", "");
  L.push("| Id | Control | What it does | Code | Documents | Tests | Records |", "|---|---|---|---|---|---|---|");
  for (const p of data.programme) L.push(`| ${p.id} | ${cell(p.name)} | ${cell(p.does)} | ${list(p.code, 4)} | ${list(p.docs, 3)} | ${list(p.tests, 3)} | ${list(p.evidence, 5)} |`);
  L.push("");
  return `${L.join("\n")}`;
}
