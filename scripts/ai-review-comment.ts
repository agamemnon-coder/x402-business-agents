// The AI security review's one comment on a pull request (.github/workflows/claude-security-review.yml;
// docs/security/ai-security-review.md). Claude (claude-opus-5-5, read-only tools) reads the pull request's diff, applies
// .github/claude-security/false-positives.txt itself and returns its findings as structured output that fits
// REVIEW_SCHEMA; this script reads that output from the action's execution file (never from an env value, which a run's
// log prints) and writes the comment a second job, which holds no model key, posts or updates on the pull request.
// Claude's text is data: it is bounded, no HTML comment survives in it (so it cannot fake or hide the marker), and an
// @mention in it is broken so that it notifies nobody. Each finding's file and line are held to the checkout.
// The workflow copies this file out of the checkout before Claude runs, and runs that copy: it imports nothing, so the
// copy runs on its own under node (which strips the types).
//   EXECUTION_FILE=… REPO=owner/name SHA=… HEAD_SHA=… RUN_URL=… node ai-review-comment.ts <out-dir>
// writes <out-dir>/comment.md and <out-dir>/count.txt.
//   EXECUTION_FILE=… HEAD_SHA=… RUN_URL=… node ai-review-comment.ts --refused <out-dir>
// (24 Dec 2026) when the review's step failed: if the API refused it before any token was used, writes a comment that
// says "Not reviewed by AI" with the API's error type and nothing else of its answer; any other failure exits 1.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

/** The first line of the comment: the second job finds the comment to update by it. */
export const MARKER = "<!-- purser-ai-security-review -->";
export const MODEL = "claude-opus-5-5";
export const WORKFLOW = ".github/workflows/claude-security-review.yml";
export const SCAN = ".github/claude-security/scan-instructions.txt";
export const FALSE_POSITIVES = ".github/claude-security/false-positives.txt";
export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export const AREAS = ["money-path", "tenant-isolation", "approvals", "webhooks", "untrusted-text", "secrets", "other"] as const;
/** GitHub refuses a comment over 65,536 characters; the comment stays under this. */
export const MAX_COMMENT = 60_000;
const MAX_FIELD = 2_000;

/** The structured output the workflow asks Claude for (claude_args --json-schema holds the same, test-checked). */
export const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    false_positives_dropped: { type: "integer" },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: { type: "string", enum: [...SEVERITIES] },
          area: { type: "string", enum: [...AREAS] },
          title: { type: "string" },
          file: { type: "string" },
          line: { type: "integer" },
          trigger: { type: "string" },
          impact: { type: "string" },
          fix: { type: "string" },
        },
        required: ["severity", "area", "title", "file", "line", "impact", "fix"],
      },
    },
  },
  required: ["summary", "false_positives_dropped", "findings"],
} as const;

/** The error types a refusal may be named by: the Anthropic API's and Claude Code's. Anything else is "unknown". */
export const API_ERRORS = ["authentication_error", "authentication_failed", "permission_error", "billing_error", "rate_limit_error", "rate_limit", "invalid_request_error", "invalid_request", "not_found_error", "request_too_large", "overloaded_error", "timeout_error", "api_error", "server_error"] as const;

type Severity = (typeof SEVERITIES)[number];
export interface Finding { severity: Severity; area: (typeof AREAS)[number]; title: string; file: string; line: number; trigger?: string; impact: string; fix: string }
export interface Review { summary: string; dropped: number; findings: Finding[] }
export interface Repo { lines(file: string): number | null }
export interface Ctx { repo: string; sha: string; headSha: string; runUrl: string }

/** The checkout on disk: a file's line count, or null when the path is not a file inside it. */
export const diskRepo = (root = "."): Repo => ({
  lines(file) {
    if (!/^[\w@.+-]+(?:\/[\w@.+-]+)*$/.test(file) || file.split("/").some((p) => p === ".." || p === ".")) return null;
    const p = join(root, file);
    if (!existsSync(p) || !statSync(p).isFile()) return null;
    return readFileSync(p, "utf8").split("\n").length;
  },
});

/** Claude's text, bounded, with no HTML comment to hide text in and no @mention that would notify anyone. */
export function clean(s: unknown, max = MAX_FIELD): string {
  let t = String(s ?? "").replace(/\r/g, "");
  // Until none is left: removing one marker can join the halves of another ("<!-<!---->-" leaves "<!--").
  for (let prev = ""; prev !== t; ) { prev = t; t = t.replace(/<!--|--!?>/g, ""); }
  // A zero-width space after the @ keeps the text readable and stops GitHub from notifying the name.
  t = t.replace(/@(?=[A-Za-z0-9_])/g, "@​").trim();
  return t.length > max ? `${t.slice(0, max)} …(cut)` : t;
}
const oneLine = (s: unknown, max = 200) => clean(s, max).replace(/\s+/g, " ");
const code = (s: string) => `\`${s.replace(/`/g, "'")}\``;

/** Parses and checks Claude's structured output; throws on anything that does not fit the schema. */
export function parseReview(json: string): Review {
  const o = JSON.parse(json) as { summary?: unknown; false_positives_dropped?: unknown; findings?: unknown };
  if (typeof o !== "object" || o === null || typeof o.summary !== "string" || !Array.isArray(o.findings)) throw new Error("review: not {summary, false_positives_dropped, findings[]}");
  if (!Number.isInteger(o.false_positives_dropped) || (o.false_positives_dropped as number) < 0) throw new Error(`review: false_positives_dropped ${String(o.false_positives_dropped)}`);
  const findings = o.findings.map((f: Partial<Finding>, i: number) => {
    for (const k of ["title", "file", "impact", "fix"] as const) if (typeof f[k] !== "string" || !f[k]) throw new Error(`review: finding ${i + 1} has no ${k}`);
    if (!SEVERITIES.includes(f.severity as Severity)) throw new Error(`review: finding ${i + 1}: severity ${String(f.severity)}`);
    if (!AREAS.includes(f.area as Finding["area"])) throw new Error(`review: finding ${i + 1}: area ${String(f.area)}`);
    if (!Number.isInteger(f.line) || (f.line as number) < 1) throw new Error(`review: finding ${i + 1}: line ${String(f.line)}`);
    return f as Finding;
  });
  return { summary: o.summary, dropped: o.false_positives_dropped as number, findings };
}

/** The structured output from claude-code-action's execution file: the last result message's, as JSON text. */
export function structuredOutput(executionFile: string): string {
  const messages = JSON.parse(executionFile) as { type?: string; structured_output?: unknown }[];
  const result = Array.isArray(messages) ? [...messages].reverse().find((m) => m?.type === "result") : undefined;
  if (!result || result.structured_output === undefined || result.structured_output === null) throw new Error("review: no structured output in the execution file (the run failed or ran out of turns)");
  return JSON.stringify(result.structured_output);
}

/**
 * The API's error type when the model API refused the review before it began (an error result, no cost, no model used),
 * or null when this was no refusal (the review ran and broke, or there is no result). Only a name from API_ERRORS or
 * "unknown" comes out, never the API's own words: they are its to choose, and the comment is public.
 */
export function refusedType(executionFile: string): string | null {
  type Message = { type?: string; is_error?: unknown; total_cost_usd?: unknown; modelUsage?: object; error?: unknown; result?: unknown };
  let messages: Message[];
  try { messages = [JSON.parse(executionFile) as Message | Message[]].flat(); } catch { return null; }
  const last = [...messages].reverse().find((m) => m?.type === "result");
  if (!last || last.is_error !== true || Number(last.total_cost_usd ?? 0) !== 0 || Object.keys(last.modelUsage ?? {}).length > 0) return null;
  const named = messages.map((m) => m?.error).find((e) => (API_ERRORS as readonly unknown[]).includes(e));
  if (named) return String(named);
  const said = String(last.result ?? "");
  const type = [...said.matchAll(/"type"\s*:\s*"([a-z_]+)"/g)].map((m) => m[1]!).find((t) => (API_ERRORS as readonly string[]).includes(t));
  return type ?? (/credit balance is too low/i.test(said) ? "billing_error" : "unknown");
}

const atHead = (ctx: Pick<Ctx, "headSha">) => (/^[0-9a-f]{40}$/.test(ctx.headSha) ? ` at ${code(ctx.headSha.slice(0, 12))}` : "");
const runLink = (ctx: Pick<Ctx, "runUrl">) => (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/.test(ctx.runUrl) ? ` [The run](${ctx.runUrl}).` : "");

/** The comment of a review the API refused. It takes the place of the one before it, so no older "no findings" stands. */
export function notReviewedComment(type: string, ctx: Pick<Ctx, "headSha" | "runUrl">): string {
  const known = (API_ERRORS as readonly string[]).includes(type) ? type : "unknown";
  return `${MARKER}
### Not reviewed by AI

The model API refused the review before it began, so Claude read nothing of this change${atHead(ctx)}. The API's error type: ${code(known)}.

A person reads this change without the AI's help, or mends the key and runs the review again. Findings on an earlier push are in this comment's edit history.

---
A warning, not a required check: it does not block the merge.${runLink(ctx)}
`;
}

/** The comment: a header, the summary, each finding (most severe first) placed in the checkout, then what it is not. */
export function reviewComment(json: string, ctx: Ctx, repo: Repo = diskRepo()): { body: string; count: number; unplaced: number } {
  const { summary, dropped, findings } = parseReview(json);
  const okRepo = /^[\w.-]+\/[\w.-]+$/.test(ctx.repo), okSha = /^[0-9a-f]{40}$/.test(ctx.sha);
  const blob = (path: string) => (okRepo && okSha ? `https://github.com/${ctx.repo}/blob/${ctx.sha}/${path}` : "");
  const link = (label: string, path: string) => (blob(path) ? `[${label}](${blob(path)})` : code(label));
  const head = atHead(ctx);
  const sorted = [...findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  let unplaced = 0;
  const items = sorted.map((f, i) => {
    const n = repo.lines(f.file);
    let where: string;
    if (n === null) { unplaced++; where = `${code(`${oneLine(f.file, 300)}:${f.line}`)} (not a file in this checkout: check this finding first)`; }
    else if (f.line > n) { unplaced++; where = `${link(f.file, f.file)}, line ${f.line} (the file has ${n} lines: check this finding first)`; }
    else where = blob(f.file) ? `[${f.file}:${f.line}](${blob(f.file)}#L${f.line})` : code(`${f.file}:${f.line}`);
    return [
      `#### ${i + 1}. [${f.severity}] ${oneLine(f.title)} (${f.area})`, "",
      `${where}`, "",
      ...(f.trigger ? [`- **What triggers it:** ${oneLine(f.trigger, MAX_FIELD)}`] : []),
      `- **What it reaches:** ${oneLine(f.impact, MAX_FIELD)}`,
      `- **Proposed fix:** ${oneLine(f.fix, MAX_FIELD)}`,
    ].join("\n");
  });
  const title = findings.length ? `### AI security review: ${findings.length} finding${findings.length === 1 ? "" : "s"}` : "### AI security review: no findings";
  const run = runLink(ctx);
  const parts = [
    MARKER,
    title, "",
    `Claude (${code(MODEL)}, read-only tools) read this pull request's diff${head} with ${link("Purser's scan instructions", SCAN)} and applied ${link("the false-positive rules", FALSE_POSITIVES)} itself: ${dropped} candidate finding${dropped === 1 ? "" : "s"} dropped under them.`, "",
    ...(clean(summary) ? [`**Summary:** ${oneLine(summary, MAX_FIELD)}`, ""] : []),
    ...(items.length ? [items.join("\n\n"), ""] : ["No security issue found in this change.", ""]),
    "---",
    `Advisory: a claim to verify, as from any reviewer, human or not; not a required check, and nothing merges or deploys on its say-so. This comment is replaced on each push.${run}`,
  ];
  let body = parts.join("\n");
  if (body.length > MAX_COMMENT) body = `${body.slice(0, MAX_COMMENT)}\n\n…(cut at ${MAX_COMMENT.toLocaleString("en-US")} characters; the run has the rest)`;
  return { body: `${body}\n`, count: findings.length, unplaced };
}

if (process.argv[1]?.endsWith("ai-review-comment.ts")) {
  const refused = process.argv[2] === "--refused", out = process.argv[refused ? 3 : 2];
  if (!out) throw new Error("usage: node ai-review-comment.ts [--refused] <out-dir> (EXECUTION_FILE, REPO, SHA, HEAD_SHA, RUN_URL in the environment)");
  const file = process.env.EXECUTION_FILE ?? "";
  if (!file || !existsSync(file)) { console.error("::error::the review left no execution file (it failed before it ran)"); process.exit(1); }
  if (refused) {
    const type = refusedType(readFileSync(file, "utf8"));
    if (type === null) { console.error("::error::the review ran and failed; see the step above"); process.exit(1); }
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "comment.md"), notReviewedComment(type, { headSha: process.env.HEAD_SHA ?? "", runUrl: process.env.RUN_URL ?? "" }));
    console.log(`::warning::Not reviewed by AI: the model API refused the review before it began (${type}); docs/security/ai-security-review.md`);
    process.exit(0);
  }
  let json: string;
  try { json = structuredOutput(readFileSync(file, "utf8")); } catch { console.error("::error::the review returned no structured output (it failed or ran out of turns)"); process.exit(1); }
  let r: ReturnType<typeof reviewComment>;
  try {
    r = reviewComment(json, { repo: process.env.REPO ?? "", sha: process.env.SHA ?? "", headSha: process.env.HEAD_SHA ?? "", runUrl: process.env.RUN_URL ?? "" });
  } catch { console.error("::error::the review's structured output does not fit its schema"); process.exit(1); }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "comment.md"), r.body);
  writeFileSync(join(out, "count.txt"), String(r.count));
  // A count only in the log: the findings are in the comment.
  console.log(`${r.count} finding(s), ${r.unplaced} not placed in the checkout`);
}
