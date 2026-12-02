// The text helpers of npm run verify-all (src/cli/verifyAll.ts), kept apart so the tests can import them without
// running the report.

/** A page's visible words: no scripts or styles, no tags, the few entities the site writes decoded, `&amp;` last. */
export const pageText = (html: string) =>
  html.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

/** A Markdown table cell: backslashes first, then pipes; a newline becomes a space. */
export const mdCell = (s: string) => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");

/**
 * The evidence-wall tiles a page shows, by key: each tile's figure (its `<b class="ew-f">`), read inside the tile's own
 * `<li … data-wall="key">…</li>`, whatever comes between its link and its figure (outside audit, 22 November: /proof's
 * tiles put a visual, `<span class="ew-v …">`, before the figure since 19bddc1d8, and a regex that wanted the figure
 * right after the link read none of them: 58 false FAILs). An element with data-wall but no figure is no tile; the
 * first tile of a key counts. `&amp;` is decoded.
 */
export function wallFigures(html: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of html.matchAll(/<li\b[^>]*\bdata-wall="([^"]+)"[^>]*>/g)) {
    const from = m.index! + m[0].length;
    const end = html.indexOf("</li>", from);
    // 22 Nov: a figure may carry spans ("14 → 0", the blind run in amber, the rerun in green); its text is the figure.
    const fig = /<b class="ew-f">([\s\S]*?)<\/b>/.exec(html.slice(from, end < 0 ? undefined : end));
    // Strip tags until none is left, then any stray angle bracket, so no "<script" can survive (CodeQL, 22 Nov).
    let text = fig?.[1] ?? "";
    for (let prev = ""; prev !== text; ) { prev = text; text = text.replace(/<[^<>]*>/g, ""); }
    text = text.replace(/[<>]/g, "").replace(/&amp;/g, "&");
    if (text && !out.has(m[1]!)) out.set(m[1]!, text);
  }
  return out;
}

/**
 * The main run's fallbacks in all, as /proof says them ("24 decisions by Claude in the main run of 3 Nov (0 fallbacks)").
 * 2 Dec: the old pattern wanted "(n fallbacks)" right after "decisions by Claude" and read nothing.
 */
export function mainRunFallbacks(text: string): string | undefined {
  return /decisions by Claude in the main run of \d{1,2} \w+ \((\d+) fallbacks?\)/.exec(text)?.[1];
}

/**
 * One agent's line of the main run on /proof ("Sourcing agent on Haiku: all 11 decisions by Claude in the main run, 0
 * fallbacks, 26 calls, USD 0.0088"; "3 of 4" when not all were Claude's). 2 Dec: the old pattern lacked "in the main run".
 */
export function mainRunAgentLine(text: string, agent: string): { by_claude: string; fallbacks: string; calls: string; usd: string } | undefined {
  const name = agent[0]!.toUpperCase() + agent.slice(1);
  const m = new RegExp(`${name} agent on \\w+: (?:all (\\d+)|(\\d+) of \\d+) decisions by Claude in the main run, (\\d+) fallbacks?, (\\d+) calls, USD ([0-9.]+)`).exec(text);
  return m ? { by_claude: (m[1] ?? m[2])!, fallbacks: m[3]!, calls: m[4]!, usd: m[5]! } : undefined;
}
