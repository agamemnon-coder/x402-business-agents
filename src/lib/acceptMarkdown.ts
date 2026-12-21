// Markdown for agents (21 Dec 2026, the owner: Cloudflare's "Markdown for Agents" is a Pro-plan feature; the site is on
// Free, so the Worker does it itself). An agent that asks for text/markdown in its Accept header gets a public page's
// content as Markdown; a browser (text/html first, or */*) keeps the HTML. No imports: the site's Worker reads it.

interface Range { type: string; sub: string; q: number }

/**
 * The longest Accept header read, and the most ranges (surface review, 21 Dec 2026). A browser's is under 300 characters
 * and 10 ranges; a longer one is not a browser's and gets the HTML, so no header makes this parse work hard. Every
 * pattern below is anchored with no nested quantifier (linear time), and the split is bounded by these two.
 */
export const ACCEPT_MAX_LENGTH = 1024;
export const ACCEPT_MAX_RANGES = 32;

/** The Accept header's media ranges with their q-values (RFC 9110 12.5.1); a malformed q counts as 0. */
export function acceptRanges(accept: string | null | undefined): Range[] {
  if (!accept || accept.length > ACCEPT_MAX_LENGTH) return [];
  const parts = accept.split(",", ACCEPT_MAX_RANGES + 1);
  if (parts.length > ACCEPT_MAX_RANGES) return [];
  return parts.flatMap((part) => {
    const [range, ...params] = part.trim().split(";").map((s) => s.trim());
    const m = /^([a-z0-9!#$%&'*+.^_`|~-]+)\/([a-z0-9!#$%&'*+.^_`|~-]+)$/i.exec(range ?? "");
    if (!m) return [];
    let q = 1;
    for (const p of params) {
      const qm = /^q=(.*)$/i.exec(p);
      if (qm) { const v = /^[0-9.]+$/.test(qm[1]!) ? Number(qm[1]) : NaN; q = Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0; }
    }
    return [{ type: m[1]!.toLowerCase(), sub: m[2]!.toLowerCase(), q }];
  });
}

/** The q-value the header gives a media type, and how specific the range that gave it was (3 exact, 2 type/*, 1 *\/*, 0 none). */
function weigh(ranges: Range[], type: string, sub: string): { q: number; spec: number } {
  let best = { q: 0, spec: 0 };
  for (const r of ranges) {
    const spec = r.type === type && r.sub === sub ? 3 : r.type === type && r.sub === "*" ? 2 : r.type === "*" && r.sub === "*" ? 1 : 0;
    if (spec > best.spec) best = { q: r.q, spec };
  }
  return best;
}

/**
 * Does this request prefer Markdown to HTML? Only when text/markdown is acceptable (q > 0) and ranks above text/html:
 * a higher q, or the same q from a more specific range (text/markdown named, HTML only through a wildcard). A tie between
 * two named types keeps HTML (a browser's text/html first), and the any-type wildcard alone keeps HTML.
 */
export function prefersMarkdown(accept: string | null | undefined): boolean {
  const ranges = acceptRanges(accept);
  const md = weigh(ranges, "text", "markdown"), html = weigh(ranges, "text", "html");
  if (md.q <= 0 || md.spec < 2) return false;
  return md.q > html.q || (md.q === html.q && md.spec > html.spec);
}

/** A public page's Markdown address: its canonical path with ".md" (Home's is /home.md). */
export const markdownPath = (canonicalPath: string): string => `${canonicalPath === "/" ? "/home" : canonicalPath}.md`;
