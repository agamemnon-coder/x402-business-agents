// Did the model service refuse a workflow's Claude run before it began? Read from claude-code-action's execution file by
// .github/workflows/claude-security-review.yml and claude-security-audit.yml when their Claude step failed. Either way
// nothing was reviewed, so either way the job fails: this only says which of the two it was, and for a refusal what kind.
// The service's own words are never printed: a run's log is public.
//   EXECUTION_FILE=… node scripts/ai-refused.ts "<what did not happen>"   (always exits 1)
import { readFileSync } from "node:fs";
import process from "node:process";

export type Refusal = "credit" | "limit" | "key" | "unnamed";
const WORDS: Record<Refusal, string> = {
  credit: "the account's credit is used up",
  limit: "a rate or spend limit was reached",
  key: "the key was not accepted",
  unnamed: "the service gave no reason this script knows",
};

/** The kind of refusal, or null when the run began (tokens used, or no result to read): then it ran and broke. */
export function refusalOf(executionFile: string | null): Refusal | null {
  let messages: unknown;
  try { messages = JSON.parse(executionFile ?? ""); } catch { return null; }
  const r = ([] as unknown[]).concat(messages).reverse().find((m) => (m as { type?: string } | null)?.type === "result") as
    { is_error?: boolean; total_cost_usd?: number; modelUsage?: object; result?: unknown } | undefined;
  if (!r || r.is_error !== true || Number(r.total_cost_usd ?? 0) !== 0 || Object.keys(r.modelUsage ?? {}).length) return null;
  const said = typeof r.result === "string" ? r.result : "";
  if (/credit|billing|payment/i.test(said)) return "credit";
  if (/limit|quota|\b429\b/i.test(said)) return "limit";
  if (/api key|authenticat|authoriz|permission|\b40[13]\b/i.test(said)) return "key";
  return "unnamed";
}

/** The one line the run shows. */
export function refusedLine(what: string, why: Refusal | null): string {
  return why
    ? `::error title=${what}::the model service refused before any work was done (no tokens used): ${WORDS[why]}. Only the owner can fix it, in the Anthropic console; then run this again.`
    : `::error title=${what}::the run began and then failed; see the step above.`;
}

if (process.argv[1]?.endsWith("ai-refused.ts")) {
  let text: string | null = null;
  try { text = readFileSync(process.env.EXECUTION_FILE ?? "", "utf8"); } catch { /* no file: it broke before it wrote one */ }
  console.log(refusedLine(process.argv[2] ?? "Nothing was reviewed", refusalOf(text)));
  process.exit(1);
}
