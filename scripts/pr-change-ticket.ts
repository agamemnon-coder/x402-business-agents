// The change-ticket gate (ASVS 4.0.3 V1.10.1, traceability of every change to a ticket; .github/workflows/
// change-ticket.yml): a pull request's description names the issue it is for, as "Closes #12", "Fixes #12",
// "Resolves #12", "Refs #12", "Part of #12" or the issue's full address in this repository, and that number is an issue
// of this repository (not a pull request, and not closed as "not planned"). Dependabot's pull requests are their own
// ticket (the advisory or the version they name). The description is untrusted text from PR_BODY, never run.
//
//   PR_BODY=... npx tsx scripts/pr-change-ticket.ts refs                 the issue numbers named, one per line
//   PR_BODY=... ISSUES_JSON=issues.json npx tsx scripts/pr-change-ticket.ts check
//     (ISSUES_JSON: a JSON array of the GitHub API's answers for those numbers; exit 1 with each problem)
import { readFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";

export const REPO = "agamemnon-coder/x402-business-agents";
const VERB = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?|part of|towards)\s*:?\s+#(\d{1,7})\b/gi;
const URL_RE = new RegExp(`https://github\\.com/${REPO.replace("/", "\\/")}/issues/(\\d{1,7})\\b`, "g");
const BOT = new Set(["dependabot[bot]"]);
/** A run of this repository's own workflows (X-591-003): a bot's pull request may name the run that made it as its ticket. */
const RUN_URL = new RegExp(`https://github\\.com/${REPO.replace("/", "\\/")}/actions/runs/\\d{1,15}\\b`);

/** The issue numbers a description names with a linking word or this repository's issue address. */
export function ticketRefs(body: string): number[] {
  // Comments out, repeated until none is left (an unclosed one runs to the end), so "<!-<!---->-" leaves no "<!--".
  let text = body, was;
  do { was = text; text = text.replace(/<!--[\s\S]*?(?:-->|$)/g, ""); } while (text !== was);
  return [...new Set([...text.matchAll(VERB), ...text.matchAll(URL_RE)].map((m) => Number(m[1])))].filter((n) => n > 0).sort((a, b) => a - b);
}

export interface IssueAnswer { number?: number; pull_request?: unknown; state?: string; state_reason?: string | null; message?: string }

/** What is wrong with a pull request's ticket; empty when it passes. */
export function ticketProblems(body: string, author: string, issues: IssueAnswer[]): string[] {
  if (BOT.has(author)) return [];
  // Another bot (an app's "[bot]" account) passes by naming the workflow run that opened it; a tracking issue works as for anyone.
  if (author.endsWith("[bot]") && RUN_URL.test(body.replace(/<!--[\s\S]*?(?:-->|$)/g, ""))) return [];
  const refs = ticketRefs(body);
  if (!refs.length) return [`The description names no issue: add "Closes #<n>" (or Fixes, Resolves, Refs, Part of) for the issue this change is for (ASVS V1.10.1).`];
  const real = issues.filter((i) => typeof i.number === "number" && refs.includes(i.number) && i.pull_request === undefined && !(i.state === "closed" && i.state_reason === "not_planned"));
  return real.length ? [] : [`None of ${refs.map((n) => `#${n}`).join(", ")} is an open or completed issue of ${REPO} (a pull request, or an issue closed as not planned, is not a ticket).`];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const body = process.env.PR_BODY ?? "";
  if (process.argv[2] === "refs") {
    for (const n of ticketRefs(body).slice(0, 10)) console.log(n);
  } else {
    const issues = process.env.ISSUES_JSON ? (JSON.parse(readFileSync(process.env.ISSUES_JSON, "utf8")) as IssueAnswer[]) : [];
    const problems = ticketProblems(body, process.env.PR_AUTHOR ?? "", Array.isArray(issues) ? issues : []);
    for (const p of problems) console.log(`::error::${p}`);
    if (problems.length) process.exit(1);
    console.log("change ticket: named");
  }
}
