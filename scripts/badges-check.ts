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
// Exit 0: every badge rendered a value; exit 1: at least one did not. It sends only GET requests with a plain
// User-Agent: no cookie, no key.
import { readFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";

/** The pages whose badges and charts are checked. */
export const PAGES = ["README.md", "docs/badges.md"] as const;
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

async function main(): Promise<void> {
  const byUrl = new Map<string, string[]>();
  for (const b of allBadges()) byUrl.set(b.url, [...(byUrl.get(b.url) ?? []), `${b.page}: ${b.alt}`]);
  const urls = [...byUrl.keys()], results: Result[] = [];
  // Four at a time: polite to the badge services, done in about a minute.
  for (let i = 0; i < urls.length; i += 4) results.push(...await Promise.all(urls.slice(i, i + 4).map((u) => check(u, byUrl.get(u)!))));
  const bad = results.filter((r) => !r.ok);
  console.log(`# Badges and charts: ${results.length - bad.length} of ${results.length} rendered a value\n`);
  console.log("| | Shows | Badge | On |\n|---|---|---|---|");
  // A table cell: backslashes first, then the pipes (CodeQL: escaping only the pipes let a backslash undo one).
  const cell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
  for (const r of results) console.log(`| ${r.ok ? "ok" : `**${r.problem}**`} | ${cell(r.shows.slice(0, 160))} | <${r.url}> | ${r.where.map(cell).join("; ")} |`);
  if (bad.length) {
    for (const r of bad) console.error(`::error::${r.problem}: ${r.url}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
