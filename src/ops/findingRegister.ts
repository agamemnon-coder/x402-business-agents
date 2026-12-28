// The register of security findings (P20-037): when each was found, when a person's record judged it and what it said, and
// when it was closed, with the proof. docs/security/findings.json holds them; the times to fix are the ones of
// docs/security/policies/vulnerability-management.md. This module checks the register and never decides anything itself:
// - a date without a record is not taken: every entry quotes the file that says it, word for word;
// - "fixed" without a proof in the repository (a test, a lockfile) is not taken;
// - past its day to be fixed, or past the day an accepted one was to be looked at again, is a problem;
// - the repository is public: a finding that is still open stands here with its severity and dates only, never with what it
//   is. The words come with the fix;
// - an advisory that the VEX document calls "affected" or "under_investigation" must be in the register.
import { z } from "zod";

/** Days to fix or mitigate, by severity. */
export const FIX_DAYS = { critical: 7, high: 30, medium: 60, low: 90 } as const;
/** The only title an open finding may have. */
export const WITHHELD = "Withheld until it is fixed";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d, "not a day of the calendar");
const text = z.string().min(3).max(300);
const repoPath = z.string().regex(/^[A-Za-z0-9_.][A-Za-z0-9_./-]*$/).refine((p) => !p.includes(".."), "outside the repository");

export const findingSchema = z.object({
  id: z.string().regex(/^SF-\d{4}-\d{3}$/),
  severity: z.enum(["critical", "high", "medium", "low"]),
  title: text,
  /** Who or what found it. */
  source: text,
  found: day,
  /** The scanner advisory, when it is one. */
  advisory: z.string().regex(/^(GHSA|CVE|RUSTSEC)-[A-Za-z0-9-]+$/).optional(),
  /** Where it is written down, and words of that file that say so. Left out while it is open. */
  record: z.object({ file: repoPath, says: z.string().min(8).max(300) }).strict().optional(),
  judged: z.object({ on: day, verdict: z.enum(["fix", "accept", "not_affected"]), why: text, review_by: day.optional() }).strict().optional(),
  closed: z.object({ on: day, by: text, proof: z.array(repoPath).min(1).max(8) }).strict().optional(),
}).strict();
export const registerSchema = z.object({ $comment: z.string().optional(), schema: z.literal("purser.finding-register/v1"), findings: z.array(findingSchema) }).strict();
export type SecurityFinding = z.infer<typeof findingSchema>;

export type State = "open" | "fixed" | "accepted" | "not_affected";
export const stateOf = (f: SecurityFinding): State => (f.closed ? "fixed" : f.judged?.verdict === "accept" ? "accepted" : f.judged?.verdict === "not_affected" ? "not_affected" : "open");

const DAY_MS = 86_400_000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
const plus = (d: string, days: number) => new Date(at(d) + days * DAY_MS).toISOString().slice(0, 10);
/** The last day it may still be open, or an accepted one may go without being looked at again; null once it is closed or does not touch us. */
export function dueOf(f: SecurityFinding): string | null {
  const s = stateOf(f);
  return s === "open" ? plus(f.found, FIX_DAYS[f.severity]) : s === "accepted" ? (f.judged!.review_by ?? null) : null;
}

export interface RegisterDeps { /** A repository file's text, or null when there is none. */ read(path: string): string | null; now: Date }

/** Everything wrong with the register today; [] when there is nothing. */
export function registerProblems(raw: unknown, vex: { statements: { vulnerability: { name: string }; status: string }[] }, d: RegisterDeps): string[] {
  const parsed = registerSchema.safeParse(raw);
  if (!parsed.success) return parsed.error.issues.map((i) => `the register: ${i.path.join(".")}: ${i.message}`);
  const list = parsed.data.findings, out: string[] = [], today = d.now.toISOString().slice(0, 10);
  const ids = list.map((f) => f.id);
  if (new Set(ids).size !== ids.length) out.push("two findings have the same id");
  if (ids.join() !== [...ids].sort().join()) out.push("the findings are not in the order of their ids");
  for (const f of list) {
    const say = (s: string) => out.push(`${f.id}: ${s}`);
    const dates = [f.found, f.judged?.on, f.closed?.on].filter((x): x is string => !!x);
    if (dates.join() !== [...dates].sort().join()) say("its dates are not in order: found, judged, closed");
    if (dates.some((x) => x > today)) say("it has a date that has not come yet");
    if (f.closed && f.judged?.verdict !== "fix") say("it is closed without a judgement to fix it");
    const state = stateOf(f), due = dueOf(f);
    if (state === "open") {
      // Public: what is not fixed yet is not told here, in any field.
      if (f.title !== WITHHELD || f.record || f.advisory) say(`it is open, so it may say only "${WITHHELD}", its severity, its source and its dates`);
      if (f.judged && f.judged.why !== WITHHELD) say("it is open, so why it was judged so is withheld too");
    } else if (!f.record) say("no record says it");
    else {
      const file = d.read(f.record.file);
      if (file === null) say(`its record ${f.record.file} is not in the repository`);
      else if (!file.includes(f.record.says)) say(`its record ${f.record.file} does not say "${f.record.says}"`);
      if (f.title === WITHHELD) say("it is judged or closed, so its title may be told now");
    }
    for (const p of f.closed?.proof ?? []) if (d.read(p) === null) say(`its proof ${p} is not in the repository`);
    if (state === "accepted" && !due) say("it is accepted without a day to look at it again");
    if (due && due < today) say(state === "open" ? `it had to be fixed by ${due}` : `it had to be looked at again by ${due}`);
  }
  const advisories = new Set(list.map((f) => f.advisory).filter(Boolean));
  const named = [...new Set(vex.statements.filter((s) => s.status === "affected" || s.status === "under_investigation").map((s) => s.vulnerability.name))];
  for (const n of named) if (!advisories.has(n)) out.push(`${n}: the VEX document says it touches us, and the register does not have it`);
  return out;
}

const md = (s: string) => s.replace(/[|\\]/g, "\\$&").replace(/</g, "&lt;");

/** docs/security/findings.md: the same entries as a page, without a judgement of its own and without today's date. */
export function registerPage(raw: unknown, vex: { statements: { status: string }[] }): string {
  const list = registerSchema.parse(raw).findings;
  const count = (s: State) => list.filter((f) => stateOf(f) === s).length;
  const link = (p: string) => (p.startsWith("docs/security/") ? p.slice("docs/security/".length) : p.startsWith("docs/") ? `../${p.slice(5)}` : `../../${p}`);
  return `# Security findings: found, judged, closed (P20-037)

Written by \`npm run findings -- --write\` from [findings.json](findings.json); do not edit it by hand. The times to fix are in
[vulnerability-management.md](policies/vulnerability-management.md). Each date is the date of the record that says so, not
of the hour the work was done. A finding that is still open stands here with its severity and dates only: what it is, is
told with its fix. To report one: [SECURITY.md](../../SECURITY.md).

**${list.length} findings: ${count("fixed")} fixed, ${count("accepted")} accepted with a day to look again, ${count("open")} open.** Most of
the older records name a finding and its fix together, so the same date twice does not say how long the fix took. Beside
them, [the VEX document](vex/purser.openvex.json) judges the scanners' advisories one by one: ${vex.statements.length} statements,
${vex.statements.filter((s) => s.status === "not_affected").length} that do not touch Purser and ${vex.statements.filter((s) => s.status === "fixed").length} fixed.

This is not every weakness ever repaired: it holds what a dated record in this repository names as a finding.

| Id | Severity | What | Found | Judged | Closed, or next look | Proof |
|---|---|---|---|---|---|---|
${list.map((f) => {
    const s = stateOf(f), due = dueOf(f);
    const last = s === "fixed" ? `${f.closed!.on}: ${md(f.closed!.by)}` : s === "accepted" ? `accepted, look again by ${due}` : s === "open" ? `open, to be fixed by ${due}` : "does not touch Purser";
    const proof = [...(f.closed?.proof ?? []), ...(f.record ? [f.record.file] : [])].map((p) => `[${p.split("/").at(-1)}](${link(p)})`).join(", ");
    return `| ${f.id} | ${f.severity} | ${md(f.title)}${f.advisory && !f.title.includes(f.advisory) ? ` (${f.advisory})` : ""} | ${f.found}, ${md(f.source)} | ${f.judged ? `${f.judged.on}: ${md(f.judged.why)}` : "not yet"} | ${last} | ${proof || "with its fix"} |`;
  }).join("\n")}
`;
}
