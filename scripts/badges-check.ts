// The badge check (30 Nov 2026, the owner asked for the awesome-github-badges and shieldcn badges): every badge and chart
// in the README and docs/badges.md is fetched once, and any that is not an SVG, does not answer, or says it has no
// value ("not found", "unknown", "invalid", "no status", an error) is reported. A failing workflow badge is a true value,
// not a broken badge: it is listed, and does not fail the check. For a shieldcn badge, whose SVG draws its text as
// paths, the check also reads shieldcn's JSON twin of the same URL (the value it drew).
//
// It uses the network, so it is never part of the unit tests (test/badges-page.test.ts checks the URLs offline).
// .github/workflows/badges.yml runs it every night. Plain TypeScript with node: built-ins only, so Node runs it as it is
// (type stripping, Node 22.18 and later):
//   node scripts/badges-check.ts            (behind a proxy: NODE_USE_ENV_PROXY=1 node scripts/badges-check.ts)
// Exit 0: every badge rendered a value, but a chart of GitHub's statistics may only warn (fails, below); exit 1: at
// least one did not. It sends only GET requests with a plain
// User-Agent: no cookie, no key.
import { readFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";

/** The pages whose badges and charts are checked (docs/readme-in-full.md since 13 Dec 2026: the badges the README had). */
export const PAGES = ["README.md", "docs/readme-in-full.md", "docs/badges.md"] as const;
export const REPO_SLUG = "agamemnon-coder/x402-business-agents";

/** One badge or chart image: the page it is on, its alt text, its URL and the link around it, if any. */
export interface Badge { page: string; alt: string; url: string; link: string | null }

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescape(m[1]!) : null;
};

/** The external (http) images in a Markdown page: Markdown images, and <img> and <source> in HTML (a <source>'s alt
 * text is its <picture>'s <img>'s). Local images (the repository's own files) are left out. */
export function badgesIn(page: string, md: string): Badge[] {
  const out: Badge[] = [];
  const body = md.replace(/^(```|~~~)[\s\S]*?^\1/gm, "");
  // Markdown: [![alt](img)](link) or ![alt](img).
  for (const m of body.matchAll(/(\[)?!\[([^\]]*)\]\(\s*(https?:\/\/[^)\s]+)\s*\)(?:\]\(\s*([^)\s]+)\s*\))?/g)) {
    out.push({ page, alt: m[2]!, url: unescape(m[3]!), link: m[1] && m[4] ? m[4] : null });
  }
  // HTML: <a href><picture><source srcset><img alt src></picture></a>, or a bare <img>.
  for (const m of body.matchAll(/(?:<a\s[^>]*>\s*)?(?:<picture>([\s\S]*?)<\/picture>|(<img\s[^>]*>))/g)) {
    const link = /^<a\s/.test(m[0]) ? attr(m[0].slice(0, m[0].indexOf(">") + 1), "href") : null;
    const inner = m[1] ?? m[2]!;
    const img = /<img\s[^>]*>/.exec(inner)?.[0] ?? "";
    const alt = attr(img, "alt") ?? "";
    const urls = [...[...inner.matchAll(/<source\s[^>]*>/g)].map((s) => attr(s[0], "srcset")), attr(img, "src")];
    for (const url of urls) if (url && /^https?:\/\//.test(url)) out.push({ page, alt, url, link });
  }
  return out;
}

/** Every badge and chart on the checked pages. */
export function allBadges(read: (p: string) => string = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8")): Badge[] {
  return PAGES.flatMap((p) => badgesIn(p, read(p)));
}

/** Words a badge or chart shows when it has no value to show. */
export const NO_VALUE = /not found|unknown|invalid|inaccessible|no status|unregistered|no numeric data|could not load|rate limit|\berror\b/i;

/** The text an SVG shows a reader: its <title>, its aria-label and its <text> nodes. */
export function svgText(svg: string): string {
  const parts = [
    ...[...svg.matchAll(/<title>([^<]*)<\/title>/g)].map((m) => m[1]!),
    ...[...svg.matchAll(/\saria-label="([^"]*)"/g)].map((m) => m[1]!),
    ...[...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!),
  ].map((t) => unescape(t).trim()).filter(Boolean);
  return [...new Set(parts)].join(" / ");
}

/** shieldcn's JSON twin of a badge or chart URL: the same path with .json for .svg, the same query. */
export function shieldcnJson(url: string): string | null {
  const u = new URL(url);
  if (u.hostname !== "shieldcn.dev" || !u.pathname.endsWith(".svg")) return null;
  u.pathname = u.pathname.slice(0, -4) + ".json";
  u.searchParams.delete("mode");
  return u.href;
}

export interface Result { url: string; where: string[]; ok: boolean; shows: string; problem: string | null }

/** A chart drawn from GitHub's statistics API (api.github.com/repos/{owner}/{repo}/stats/...), which GitHub computes on
 * request: until it has, the API answers 202 with an empty body and shieldcn draws "no numeric data points". */
export function fromGitHubStats(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.hostname !== "shieldcn.dev") return false;
    const data = new URL(u.searchParams.get("url") ?? "");
    return data.hostname === "api.github.com" && /^\/repos\/[^/]+\/[^/]+\/stats\//.test(data.pathname);
  } catch {
    return false;
  }
}

/** Whether a badge's problem fails the check. Only one does not (3 Dec, badges run 47008501220): a chart from GitHub's
 * statistics API that has no data points yet, because GitHub is still computing them; it is a warning, and the page
 * shows the chart again once GitHub has them. Anything else wrong with that chart (an HTTP error, not an SVG) still
 * fails, and so does every other badge. */
export function fails(r: Result): boolean {
  if (r.ok) return false;
  return !(fromGitHubStats(r.url) && /no numeric data/i.test(`${r.problem ?? ""} ${r.shows}`));
}

async function get(url: string): Promise<{ status: number; type: string; body: string }> {
  const res = await fetch(url, { headers: { "user-agent": "purser-badges-check/1.0", accept: "image/svg+xml,application/json;q=0.9,*/*;q=0.5" }, redirect: "follow", signal: AbortSignal.timeout(45_000) });
  return { status: res.status, type: res.headers.get("content-type") ?? "", body: await res.text() };
}

/** Fetches one badge and says what it shows, or what is wrong with it. */
export async function check(url: string, where: string[]): Promise<Result> {
  try {
    const r = await get(url);
    if (r.status !== 200) return { url, where, ok: false, shows: "", problem: `HTTP ${r.status}` };
    if (!/svg/i.test(r.type) || !/<svg[\s>]/.test(r.body)) return { url, where, ok: false, shows: "", problem: `not an SVG (${r.type || "no content type"})` };
    let shows = svgText(r.body);
    const twin = shieldcnJson(url);
    if (twin) {
      const j = await get(twin);
      let data: Record<string, unknown> = {};
      try { data = JSON.parse(j.body) as Record<string, unknown>; } catch { /* reported below */ }
      if (j.status !== 200 || typeof data.error === "string") return { url, where, ok: false, shows, problem: `shieldcn: ${typeof data.error === "string" ? data.error : `HTTP ${j.status}`}` };
      const value = data.value ?? data.total ?? (Array.isArray(data.points) ? `${data.points.length} points` : undefined);
      if (value === undefined || value === "") return { url, where, ok: false, shows, problem: "shieldcn: no value" };
      shows = [data.label, value].filter((x) => x !== undefined).join(": ") + (shows ? ` (${shows})` : "");
    }
    if (NO_VALUE.test(shows)) return { url, where, ok: false, shows, problem: "shows no value" };
    if (!shows) return { url, where, ok: false, shows, problem: "shows nothing readable" };
    return { url, where, ok: true, shows, problem: null };
  } catch (e) {
    return { url, where, ok: false, shows: "", problem: (e as Error).message };
  }
}

const RETRY_AFTER_MS = 60_000;

async function main(): Promise<void> {
  const byUrl = new Map<string, string[]>();
  for (const b of allBadges()) byUrl.set(b.url, [...(byUrl.get(b.url) ?? []), `${b.page}: ${b.alt}`]);
  const urls = [...byUrl.keys()], results: Result[] = [];
  // Four at a time: polite to the badge services, done in about a minute.
  for (let i = 0; i < urls.length; i += 4) results.push(...await Promise.all(urls.slice(i, i + 4).map((u) => check(u, byUrl.get(u)!))));
  // A badge service answers one bad picture now and then (22 Dec 2026: the Scorecard's, right the day before and after):
  // what failed is asked once more after a minute, and only what fails both times fails the check.
  if (results.some(fails)) {
    await new Promise((r) => setTimeout(r, RETRY_AFTER_MS));
    for (const [i, r] of results.entries()) if (fails(r)) { console.error(`asked again: ${r.problem}: ${r.url}`); results[i] = await check(r.url, r.where); }
  }
  const bad = results.filter(fails), waiting = results.filter((r) => !r.ok && !fails(r));
  console.log(`# Badges and charts: ${results.length - bad.length - waiting.length} of ${results.length} rendered a value` +
    (waiting.length ? `; ${waiting.length} from GitHub's statistics, which GitHub is still computing (a warning)` : "") + "\n");
  console.log("| | Shows | Badge | On |\n|---|---|---|---|");
  // A table cell: backslashes first, then the pipes (CodeQL: escaping only the pipes let a backslash undo one).
  const cell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
  for (const r of results) console.log(`| ${r.ok ? "ok" : fails(r) ? `**${r.problem}**` : `warning: ${r.problem}, GitHub still computing`} | ${cell(r.shows.slice(0, 160))} | <${r.url}> | ${r.where.map(cell).join("; ")} |`);
  for (const r of waiting) console.error(`::warning::${r.problem} (GitHub's statistics API is still computing; not a failure): ${r.url}`);
  if (bad.length) {
    for (const r of bad) console.error(`::error::${r.problem}: ${r.url}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
