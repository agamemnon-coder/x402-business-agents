// Screen readers (30 Nov, buyer review): a link named only "record" (or "Record ↗") tells a listener nothing when links
// are read as a list. This gives each such link, as served, visually hidden words after its visible word: which record
// (its file, or the page it leads to) and where it opens ("(JSON, GitHub, new tab)"). The visible word stays first, so
// the link's name starts with what is seen (WCAG 2.5.3, label in name). A link that already has an aria-label or more
// words is left alone.

import { esc } from "./ui.js";

const GITHUB_FILE = /^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:blob|tree)\/[^/]+\/(.+)$/;

/** Where a link opens, said for a screen reader: " (JSON, GitHub, new tab)", " (GitHub, new tab)", " (new tab)" or "". */
export function opensSaid(href: string, newTab: boolean): string {
  if (!newTab) return "";
  const json = /\.json(?:$|[?#])/.test(href);
  const gh = /^https:\/\/github\.com\//.test(href);
  return ` (${json ? "JSON, " : ""}${gh ? "GitHub, " : ""}new tab)`;
}

/** What a link leads to, in words: the repository file it opens, the host of another site, or this site's page. */
export function whatItIs(href: string): string {
  const gh = GITHUB_FILE.exec(href);
  if (gh) return decodeURIComponent(gh[1]!.split("#")[0]!);
  if (/^https?:/.test(href)) { try { return new URL(href).host; } catch { return href; } }
  if (href.startsWith("#")) return "on this page";
  return `/${href.replace(/^\.?\//, "")}`;
}

const BARE = /<a ((?:(?!aria-label)[^>])*?)href="([^"]+)"([^>]*)>(record|Record|the record|The record)((?:&nbsp;| )?(?:↗|→))?<\/a>/g;

/** Every bare "record" link in `html`, named in full for a screen reader. */
export function nameBareRecordLinks(html: string): string {
  return html.replace(BARE, (_m, pre: string, href: string, post: string, word: string, arrow: string | undefined) => {
    const raw = href.replace(/&amp;/g, "&");
    const extra = `: ${whatItIs(raw)}${opensSaid(raw, /target="_blank"/.test(pre + post))}`;
    return `<a ${pre}href="${href}"${post}>${word}<span class="vh">${esc(extra)}</span>${arrow ?? ""}</a>`;
  });
}
