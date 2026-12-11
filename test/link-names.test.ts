// Screen readers (30 Nov, buyer review): links named only "record", "Open run", "View logs", "See code" or "Verify
// yourself" (Home's workflow card, /proof) say which record or stage, in visually hidden words after the visible ones
// (so the name starts with what is seen: label in name), and a link to JSON on GitHub in a new tab says so.
import { describe, expect, it } from "vitest";
import { nameBareRecordLinks, opensSaid, whatItIs } from "../src/redesign/linkNames.js";
import { buildPages } from "../src/relay/assets.js";
import { workflowHtml } from "../src/redesign/heroWave.js";

const pages = buildPages({ TRY_SIGN_ENABLED: "on" } as NodeJS.ProcessEnv);
const GENERIC = /^(record|the record|open run|view logs|see code|verify yourself)$/i;

/** Each link: its visible words (no visually hidden or aria-hidden parts), its full name, its href and target. */
function links(html: string) {
  const out: { seen: string; name: string; href: string; blank: boolean; label: string | null }[] = [];
  for (const m of html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)) {
    const attrs = m[1]!, inner = m[2]!;
    const untag = (s: string) => { let out = s, prev; do { prev = out; out = out.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]*>/g, ""); } while (out !== prev); return out; };
    const strip = (s: string) => untag(s).replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[↗→]/g, "").replace(/\s+/g, " ").trim();
    const seen = strip(inner.replace(/<span class="vh">[\s\S]*?<\/span>/g, "").replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, ""));
    out.push({ seen, name: strip(inner), href: /href="([^"]*)"/.exec(attrs)?.[1] ?? "", blank: /target="_blank"/.test(attrs), label: /aria-label="([^"]*)"/.exec(attrs)?.[1] ?? null });
  }
  return out;
}

describe("links with a generic name say what they open", () => {
  for (const name of ["home", "proof"] as const) {
    it(`${name}: no link is named only "record", "Open run", "View logs", "See code" or "Verify yourself"`, () => {
      const generic = links(pages[name]!).filter((l) => GENERIC.test(l.seen));
      // 11 Dec 2026: Home's Workflow card (its "record" links) left the hero; /proof still has generic names to check.
      if (name === "proof") expect(generic.length).toBeGreaterThan(0);
      for (const l of generic) {
        const full = l.label ?? l.name;
        expect({ href: l.href, full, more: full.length > l.seen.length + 3, starts: full.toLowerCase().startsWith(l.seen.toLowerCase()) }).toEqual({ href: l.href, full, more: true, starts: true });
        if (l.blank && /^https:\/\/github\.com\/.*\.json$/.test(l.href)) expect(full).toContain("(JSON, GitHub, new tab)");
        else if (l.blank && /^https:\/\/github\.com\//.test(l.href)) expect(full).toContain("(GitHub, new tab)");
      }
    });
  }

  it("Home's workflow card: each \"record\" names its step, and the JSON it opens", () => {
    const wf = /<div class="wf"[\s\S]*?<p class="wf-note">/.exec(workflowHtml())![0];
    const recs = links(wf).filter((l) => l.seen === "record");
    expect(recs.length).toBeGreaterThan(2);
    for (const r of recs) expect(r.name).toMatch(/^record: .+ \((JSON, )?GitHub, new tab\)$/);
  });

  it("the helper: visible word first, then which record and where it opens; a link with an aria-label is left alone", () => {
    expect(nameBareRecordLinks('<a class="pf" href="https://github.com/o/r/blob/main/docs/runs/x/summary.json" target="_blank" rel="noopener">record&nbsp;↗</a>'))
      .toBe('<a class="pf" href="https://github.com/o/r/blob/main/docs/runs/x/summary.json" target="_blank" rel="noopener">record<span class="vh">: docs/runs/x/summary.json (JSON, GitHub, new tab)</span>&nbsp;↗</a>');
    expect(nameBareRecordLinks('<a class="pf" href="visa">record</a>')).toBe('<a class="pf" href="visa">record<span class="vh">: /visa</span></a>');
    const labelled = '<a aria-label="x" href="visa">record</a>';
    expect(nameBareRecordLinks(labelled)).toBe(labelled);
    expect(opensSaid("https://github.com/o/r/blob/main/a.md", true)).toBe(" (GitHub, new tab)");
    expect(opensSaid("https://www.bestpractices.dev/projects/1", true)).toBe(" (new tab)");
    expect(opensSaid("visa", false)).toBe("");
    expect(whatItIs("https://www.bestpractices.dev/projects/1")).toBe("www.bestpractices.dev");
  });
});
