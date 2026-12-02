// /watch scrolled sideways on a phone (site audit, 2 Dec: the document 1,950 px wide at 390): the runs rail is its own
// scroller, but each card's visually hidden "(GitHub, opens in a new tab)" is position: absolute, and an absolutely
// positioned box whose containing block lies outside a scroller is not clipped by it. Every phone rail (overflow-x:
// auto) must therefore be the containing block of what it holds: position: relative on the same rule.
import { describe, expect, it } from "vitest";
import { filmWatchPage } from "../src/redesign/filmWatch.js";

/** The CSS rules (selector, declarations) of a page's style block that scroll sideways. */
function sidewaysRules(html: string): { sel: string; body: string }[] {
  const css = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
  const out: { sel: string; body: string }[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (/overflow-x:\s*auto/.test(m[2]!)) out.push({ sel: m[1]!.trim(), body: m[2]! });
  return out;
}

describe("/watch on a phone", () => {
  const html = filmWatchPage();
  it("the runs and labels rails clip what they hold: each is a scroller and a containing block", () => {
    const rails = sidewaysRules(html).filter((r) => /ul\.(runs|labels)/.test(r.sel));
    expect(rails.length).toBeGreaterThan(0);
    for (const r of rails) expect({ sel: r.sel, relative: /position:\s*relative/.test(r.body) }).toEqual({ sel: r.sel, relative: true });
  });
  it("the cards still carry their hidden 'opens in a new tab' for a screen reader", () => {
    expect(html).toContain('<span class="vh"> (GitHub, opens in a new tab)</span>');
  });
});
