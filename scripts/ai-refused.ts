// Did the model service refuse a workflow's Claude run before it began? Read from claude-code-action's execution file by
// .github/workflows/claude-security-review.yml and claude-security-audit.yml when their Claude step failed. Either way
// nothing was reviewed, so either way the job fails: this only says which of the two it was. Why the service refused is
// never printed, nor its own words: a run's log is public, and the owner reads the reason in the service's own console.
//   EXECUTION_FILE=… node scripts/ai-refused.ts "<what did not happen>"   (always exits 1)
import { readFileSync } from "node:fs";
import process from "node:process";

/** Whether the service refused before the run began; false when it began (tokens used, or no result to read): then it ran and broke. */
export function wasRefused(executionFile: string | null): boolean {
  let messages: unknown;
  try { messages = JSON.parse(executionFile ?? ""); } catch { return false; }
  const r = ([] as unknown[]).concat(messages).reverse().find((m) => (m as { type?: string } | null)?.type === "result") as
    { is_error?: boolean; total_cost_usd?: number; modelUsage?: object } | undefined;
  return !!r && r.is_error === true && Number(r.total_cost_usd ?? 0) === 0 && Object.keys(r.modelUsage ?? {}).length === 0;
}

/** The one line the run shows. */
export function refusedLine(what: string, refused: boolean): string {
  return refused
    ? `::error title=${what}::the model service refused before any work was done (no tokens used). The owner finds the reason in that service's own console; then run this again.`
    : `::error title=${what}::the run began and then failed; see the step above.`;
}

if (process.argv[1]?.endsWith("ai-refused.ts")) {
  let text: string | null = null;
  try { text = readFileSync(process.env.EXECUTION_FILE ?? "", "utf8"); } catch { /* no file: it broke before it wrote one */ }
  console.log(refusedLine(process.argv[2] ?? "Nothing was reviewed", wasRefused(text)));
  process.exit(1);
}
