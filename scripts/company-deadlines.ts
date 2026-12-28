// npm run deadlines: the company's dated list (docs/evidence/company-deadlines.json), made from the pages that keep each
// date (src/company/deadlines.ts). `-- --check` compares and fails when a page changed and the list did not.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEADLINES_FILE, deadlinesFrom, EXCEPTIONS_FILE, SANCTIONS_RECORD } from "../src/company/deadlines.js";
import type { Deadline } from "../src/company/api.js";
import { proofDeadlines, type Repo } from "../src/compliance/fresh.js";
import { MODEL_RETIREMENTS } from "../src/claude/deprecations.js";
import { SECURITY_TXT_EXPIRES } from "../src/lib/securityTxt.js";

function markdown(dir: string, out: Map<string, string>): Map<string, string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name).replaceAll("\\", "/");
    if (e.isDirectory()) markdown(p, out); else if (e.name.endsWith(".md")) out.set(p, readFileSync(p, "utf8").replaceAll("\r\n", "\n"));
  }
  return out;
}
export const REPO: Repo = { read: (f) => readFileSync(f, "utf8").replaceAll("\r\n", "\n"), list: (d) => readdirSync(d) };
export function companyDeadlines(): Deadline[] {
  const json = (f: string) => JSON.parse(readFileSync(f, "utf8")) as never;
  return deadlinesFrom({ pages: markdown("docs", new Map()), sanctions: json(SANCTIONS_RECORD), exceptions: (json(EXCEPTIONS_FILE) as { exceptions: never[] }).exceptions, retirements: MODEL_RETIREMENTS, securityTxtExpires: SECURITY_TXT_EXPIRES, proofs: proofDeadlines(REPO) });
}
export const deadlinesText = (): string => `${JSON.stringify({ format: "purser-company-deadlines/v1", note: "Made by npm run deadlines from the page each date stands on. Never edit it: change the page.", deadlines: companyDeadlines() }, null, 2)}\n`;

if (process.argv[1]?.endsWith("company-deadlines.ts")) {
  const text = deadlinesText();
  if (process.argv.includes("--check")) { if (readFileSync(DEADLINES_FILE, "utf8") !== text) { console.error(`${DEADLINES_FILE} is behind its pages: npm run deadlines`); process.exit(1); } console.log("The list matches its pages."); }
  else { writeFileSync(DEADLINES_FILE, text); console.log(`${DEADLINES_FILE} written.`); }
}
