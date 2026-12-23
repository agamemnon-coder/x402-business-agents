// The week's drafts for Purser's own channels (21 Dec 2026): one LinkedIn post, one short article outline and one idea
// for an answer page (docs/growth/answers/). Every line about Purser is one of the list's (./claims.ts) and stands beside
// its record; what was built comes from merged pull requests by their own titles (CHANGELOG.md). The agent, when it is
// on, only picks the theme and writes questions. Drafts only: the owner reads, copies and posts by hand.
import { claimById, MONEY_FACT, NO_CUSTOMERS_LINE, recordUrl, SANDBOX_LINE } from "./claims.js";
import type { WeekWords } from "./agents.js";
import { wordRefusals, type Refusal } from "./rules.js";
import { THEMES, type Theme } from "./themes.js";

export interface Source { claim: string; record: string; url: string }
export type ContentKind = "post" | "article" | "answer";
export interface ContentDraft { kind: ContentKind; title: string; text: string; sources: Source[] }
/** One merged pull request: its number, title and day, as CHANGELOG.md has them. */
export interface MergedWork { number: number; title: string; day: string; url: string }

const DAY_MS = 86_400_000;
/** The Monday (UTC) of a time's week, as YYYY-MM-DD: the week's name on the desk. */
export function mondayOf(ms: number): string {
  const day = Math.floor(ms / DAY_MS);
  return new Date((day - ((day + 3) % 7)) * DAY_MS).toISOString().slice(0, 10);
}

/** The merged pull requests a changelog names, newest first; a branch's name instead of a title is left out. */
export function mergedWork(changelog: string, max = 3): MergedWork[] {
  return [...changelog.matchAll(/^- (\d{4}-\d{2}-\d{2}) · \[#(\d+)\]\((https:\/\/github\.com\/[^)\s]+)\) (.+)$/gm)]
    .map((m) => ({ day: m[1]!, number: Number(m[2]), url: m[3]!, title: m[4]!.trim() }))
    .filter((w) => w.title.includes(" ") && !/^\w+\/[\w-]+$/.test(w.title))
    .sort((a, b) => b.day.localeCompare(a.day) || b.number - a.number).slice(0, max);
}

/** The outline's own heading for the lines of the list. */
const HOW = "How does Purser do it?";
const claimSource = (id: string): Source => { const c = claimById(id)!; return { claim: c.en, record: c.record, url: recordUrl(c.record) }; };
const MONEY: Source = { claim: `${SANDBOX_LINE.en} ${NO_CUSTOMERS_LINE}`, record: MONEY_FACT.record, url: recordUrl(MONEY_FACT.record) };

/** The theme of a week when no agent chose: in turn, skipping the last weeks' ones. */
export const themeOfWeek = (monday: string, recent: readonly string[]): Theme => {
  const open = THEMES.filter((t) => !recent.includes(t.id));
  return open[Math.floor(Date.parse(monday) / (7 * DAY_MS)) % open.length]!;
};

/** The week's three drafts. `words`: the agent's, already checked; null: the theme's own. */
export function weekDrafts(theme: Theme, words: WeekWords | null, work: readonly MergedWork[]): ContentDraft[] {
  const [a, b] = theme.claims.map((id) => claimById(id)!) as [NonNullable<ReturnType<typeof claimById>>, NonNullable<ReturnType<typeof claimById>>];
  const sources = [...theme.claims.map(claimSource), MONEY];
  const headings = words?.headings ?? theme.headings;
  return [
    { kind: "post", title: "LinkedIn post", sources,
      text: [words?.hook ?? theme.question, a.en, b.en, `${SANDBOX_LINE.en} ${NO_CUSTOMERS_LINE}`, "How does your company handle this today?", "https://purseragent.com/try"].join("\n\n") },
    { kind: "article", title: "Article outline", sources: [...sources, ...work.map((w) => ({ claim: `Merged ${w.day}: ${w.title}`, record: `pull request #${w.number}`, url: w.url }))],
      text: [theme.question, "", ...headings.map((h, i) => `${i + 1}. ${h}`), `${headings.length + 1}. ${HOW}`, `   - ${a.en}`, `   - ${b.en}`, `${headings.length + 2}. What is not finished?`, `   - ${SANDBOX_LINE.en}`, `   - ${NO_CUSTOMERS_LINE}`].join("\n") },
    { kind: "answer", title: "Answer page idea", sources,
      text: [theme.answer, "", "Short answer:", a.en, b.en, SANDBOX_LINE.en].join("\n") },
  ];
}

/** Why a content draft may not be shown: a figure or a line without a record (the same check a message gets), or no sources. */
export function contentRefusals(d: ContentDraft): Refusal[] {
  const lines = d.text.split("\n").map((l) => l.replace(/^\s*(?:-|\d+\.)\s+/, "")).filter((l) => l !== "Short answer:" && !/^https:\/\/purseragent\.com\/\S*$/.test(l)).join("\n");
  const out = wordRefusals(lines, { known: "", fixed: [HOW] });
  if (!d.sources.length) out.push({ rule: "Do 7", why: "No record stands behind this draft." });
  if (!/\btest money\b/i.test(d.text)) out.push({ rule: "Do 7", why: "Say that Purser runs on test money only." });
  return out;
}
