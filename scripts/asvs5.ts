// docs/security/asvs-5.md from its record (docs/security/asvs5.json): OWASP ASVS 5.0.0, every requirement once, each with a
// verdict and what it rests on. The page is written, never typed; test/asvs5.test.ts holds it to the record, the record to
// the standard's own list of ids and levels, and every file a verdict names to the repository.
//
//   npm run asvs5
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Verdict = "Pass" | "Fail" | "N/A";
export interface Row { id: string; level: 1 | 2 | 3; verdict: Verdict; topic: string; evidence: string }
export interface Asvs5 { standard: string; csv_sha256: string; as_of: string; chapters: Record<string, string>; rows: Row[] }
export const RECORD = "docs/security/asvs5.json", PAGE = "docs/security/asvs-5.md";

const count = (rows: readonly Row[], v: Verdict) => rows.filter((r) => r.verdict === v).length;
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
export const ofApplying = (rows: readonly Row[]) => ({ pass: count(rows, "Pass"), of: rows.length - count(rows, "N/A") });

export function asvs5Page(d: Asvs5): string {
  const upTo = (l: number) => d.rows.filter((r) => r.level <= l), score = (l: number) => { const s = ofApplying(upTo(l)); return `${s.pass} of ${s.of}`; };
  const fails = d.rows.filter((r) => r.verdict === "Fail");
  const chapters = Object.entries(d.chapters), of = (c: string) => d.rows.filter((r) => r.id.startsWith(`${c}.`));
  const table = (rows: readonly Row[]) => ["| Requirement | Level | What it is about | Verdict | What it rests on |", "|---|---|---|---|---|", ...rows.map((r) => `| ${r.id} | ${r.level} | ${r.topic} | ${r.verdict === "Fail" ? "**Fail**" : r.verdict} | ${r.evidence} |`)];
  return `${[
    '<div align="center">', "",
    '<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>', "",
    "# OWASP ASVS 5.0: a self-assessment of Purser", "",
    `**All ${d.rows.length} requirements of ASVS 5.0.0 against Purser's code: pass, fail, or not applicable.**`, "",
    "[Summary](#summary) · [What fails](#what-fails) · [Every requirement](#every-requirement) · [ASVS 4.0.3, Level 2](asvs-l2.md) · [Level 3](asvs-l3.md) · [How this was made](#how-this-was-made)", "",
    "</div>", "",
    "**A self-assessment, not a certification and not an audit.** Nobody independent has checked Purser against the ASVS. Where a requirement is met only in part, or not shown to be met, it is a **Fail**. Purser moves test money only.", "",
    `Of the requirements that apply, Purser meets **${score(1)}** at Level 1, **${score(2)}** at Levels 1 and 2, and **${score(3)}** at all three (${day(d.as_of)}).`, "",
    "## Summary", "",
    "| Chapter | Pass | Fail | N/A | Requirements |", "|---|---|---|---|---|",
    ...chapters.map(([c, name]) => { const r = of(c); return `| ${c} ${name} | ${count(r, "Pass")} | ${count(r, "Fail")} | ${count(r, "N/A")} | ${r.length} |`; }),
    `| **Total** | **${count(d.rows, "Pass")}** | **${count(d.rows, "Fail")}** | **${count(d.rows, "N/A")}** | **${d.rows.length}** |`, "",
    "Not applicable is a thing Purser does not have: passwords, one-time codes, WebRTC, GraphQL, WebSockets in its Workers, SAML, refresh tokens.", "",
    "## What fails", "", ...table([...fails].sort((a, b) => a.level - b.level)), "",
    "## Every requirement", "", ...chapters.flatMap(([c, name]) => [`### ${c} ${name}`, "", ...table(of(c)), ""]),
    "## How this was made", "",
    `The ${d.rows.length} ids and their levels are those of OWASP's own list (\`OWASP_Application_Security_Verification_Standard_5.0.0_en.csv\`, SHA-256 \`${d.csv_sha256}\`). The requirement texts are OWASP's (CC BY-SA 4.0) and are not copied: each row says in our words what it is about; read the full text in the standard. Claude (an AI model) decided each verdict on ${day(d.as_of)} by reading this repository, with no penetration test. The page is written by \`npm run asvs5\` from [asvs5.json](asvs5.json); \`test/asvs5.test.ts\` checks that every id is there once at its level, that the counts add up and that every file named exists. Have it checked by someone independent before relying on it.`,
  ].join("\n")}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(PAGE, asvs5Page(JSON.parse(readFileSync(RECORD, "utf8")) as Asvs5));
  console.log(`${PAGE} written.`);
}
